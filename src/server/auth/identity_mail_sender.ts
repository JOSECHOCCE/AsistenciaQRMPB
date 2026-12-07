import nodemailer from 'nodemailer';
import { createConnection, type Socket } from 'node:net';
import type { IdentityMailConfig } from './identity_mail_config.js';
import { MailExpired, MailLeaseLost, MailPayloadInvalid, type RecoveryMail, type RecoveryMailQueue } from './identity_mail_queue.js';
import { staffInvitationMail } from './staff_invitation_email.js';

export type RecoverySender = (message: RecoveryMail) => Promise<void>;

function mailContent(message: RecoveryMail, origin: string) {
  if (message.invitation) return staffInvitationMail(message, origin);
  return {
    subject: 'Recupera tu acceso institucional',
    text: `Recibimos una solicitud para recuperar tu acceso.\n\nAbre este enlace para elegir una nueva contraseña:\n${message.link}\n\nEl enlace se utiliza una sola vez y vence el ${message.expiresAt}.\nSi no solicitaste este cambio, ignora el mensaje. Tu contraseña no cambia hasta confirmar la recuperación.\nLa verificación MFA se conserva; si no tienes tu autenticador, solicita ayuda a la institución.`,
  };
}

export function createSmtpSender(config: IdentityMailConfig): RecoverySender {
  return async message => {
    let socket: Socket | undefined;
    const transport = nodemailer.createTransport({
      host:config.host,port:config.port,secure:config.tlsMode==='implicit',requireTLS:config.tlsMode==='starttls',ignoreTLS:config.tlsMode==='local',
      auth:config.user ? {user:config.user,pass:config.password!} : undefined,
      tls:{rejectUnauthorized:true,minVersion:'TLSv1.2',servername:config.host},
      logger:false,debug:false,transactionLog:false,disableFileAccess:true,disableUrlAccess:true,maxRecipients:1,
      name:'asistencia.local',connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,dnsTimeout:5000,maxResponseSize:16384,
      // Keep an owned socket so the total deadline also aborts a server that trickles responses.
      getSocket(_options,callback) {
        let connected = false;
        socket = createConnection({host:config.host,port:config.port});
        socket.once('connect',() => { connected = true; callback(null,{connection:socket!}); });
        socket.once('error',error => { if (!connected) callback(error); });
      },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_,reject) => { timer=setTimeout(() => { socket?.destroy(); reject(new Error('SMTP_TIMEOUT')); },25000); });
      const result = await Promise.race([transport.sendMail({
        from:{name:'Asistencia escolar',address:config.from},to:{address:message.to,name:''},
        envelope:{from:config.from,to:[message.to]},messageId:message.messageId,
        ...mailContent(message, config.origin),textEncoding:'base64',
        disableFileAccess:true,disableUrlAccess:true,
      }),deadline]);
      if (result.accepted.length!==1 || result.accepted[0]!==message.to || result.rejected.length) throw new Error('SMTP_NOT_ACCEPTED');
    } catch { throw new Error('SMTP_UNAVAILABLE'); }
    finally { clearTimeout(timer); socket?.destroy(); transport.close(); }
  };
}
export async function deliverRecoveryOnce(queue: RecoveryMailQueue, send: RecoverySender, owner: string): Promise<'idle'|'ignored'|'sent'|'retry'|'failed'|'lease-lost'> {
  const claim = await queue.claim(owner);
  if (!claim) return 'idle';
  let phase: 'prepare'|'send' = 'prepare';
  try {
    const message = await queue.prepare(claim);
    if (!message) return 'ignored';
    phase = 'send'; await send(message);
    return await queue.acknowledge(claim) ? 'sent' : 'lease-lost';
  } catch (error) {
    if (error instanceof MailLeaseLost) return 'lease-lost';
    const reason = error instanceof MailExpired ? 'EXPIRED' : error instanceof MailPayloadInvalid ? 'PAYLOAD_INVALID' : phase==='send' ? 'SMTP_UNAVAILABLE' : 'PROCESSING_UNAVAILABLE';
    if (!await queue.fail(claim,reason)) return 'lease-lost';
    return error instanceof MailExpired || claim.attempts>=6 ? 'failed' : 'retry';
  }
}
