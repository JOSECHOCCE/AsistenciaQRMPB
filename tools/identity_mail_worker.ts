import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getAppPool } from '../src/server/db/pool.js';
import { readIdentityMailConfig } from '../src/server/auth/identity_mail_config.js';
import { RecoveryMailQueue } from '../src/server/auth/identity_mail_queue.js';
import { createSmtpSender, deliverRecoveryOnce } from '../src/server/auth/identity_mail_sender.js';

export function parseMailWorkerArgs(args: string[]) {
  const result = {help:false,once:false,limit:20,pollMs:5000};
  for (let i=0;i<args.length;i++) {
    if (args[i]==='--help') result.help=true;
    else if (args[i]==='--once') result.once=true;
    else if (args[i]==='--limit' || args[i]==='--poll-ms') {
      const flag=args[i],value=args[++i];
      if (!value || !/^\d+$/.test(value)) throw new Error('Opciones inválidas. Usa --help.');
      const number=Number(value);
      if (!Number.isSafeInteger(number) || (flag==='--limit' ? number<1 || number>100 : number<1000 || number>60000)) throw new Error('Opciones inválidas. Usa --help.');
      if (flag==='--limit') result.limit=number; else result.pollMs=number;
    } else throw new Error('Opciones inválidas. Usa --help.');
  }
  return result;
}
async function main() {
  let stop=false, wake: (()=>void)|undefined;
  const shutdown=() => { stop=true; wake?.(); };
  try {
    const options=parseMailWorkerArgs(process.argv.slice(2));
    if (options.help) { console.log('Uso: npm run identity:mail:worker -- [--once] [--limit 1..100] [--poll-ms 1000..60000]\n--once: procesa un lote y termina. Por defecto consulta cada 5000 ms; límite 20.\nRequiere configuración SMTP y clave de cola. Envía recuperación de identidad e invitaciones de personal cuando se habilitan. No imprime destinatarios ni enlaces.'); return; }
    const config=readIdentityMailConfig();
    if (!config) throw new Error('MAIL_DISABLED');
    const queue=new RecoveryMailQueue(getAppPool(),config,process.env.STAFF_INVITATION_MAIL_ENABLED === 'true'),send=createSmtpSender(config),owner=randomUUID();
    process.on('SIGINT',shutdown); process.on('SIGTERM',shutdown);
    do {
      const outcomes: Record<string,number>={};
      for (let i=0;i<options.limit && !stop;i++) {
        const outcome=await deliverRecoveryOnce(queue,send,owner);
        if (outcome==='idle') break;
        outcomes[outcome]=(outcomes[outcome]||0)+1;
      }
      if (Object.keys(outcomes).length || options.once) console.log(JSON.stringify({worker:'identity-recovery',outcomes}));
      if (!options.once && !stop) await new Promise<void>(resolveWait => {
        const timer=setTimeout(() => { wake=undefined; resolveWait(); },options.pollMs);
        wake=() => {clearTimeout(timer);wake=undefined;resolveWait();};
      });
    } while (!options.once && !stop);
  } catch { console.error('No se pudo ejecutar el worker de correo. Revisa opciones, configuración y disponibilidad; no se imprimen datos privados.'); process.exitCode=1; }
  finally { process.removeListener('SIGINT',shutdown);process.removeListener('SIGTERM',shutdown);await getAppPool().end(); }
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) void main();
