import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getAppPool } from '../src/server/db/pool.js';
import { readTelegramWorkerConfig } from '../src/server/families/telegram_config.js';
import {
  createTelegramFetchTransport,
  TelegramGateNotificationRunner,
} from '../src/server/operations/telegram_gate_worker.js';

export function parseTelegramWorkerArgs(args: string[]) {
  const result = { help: false, once: false, limit: 20, pollMs: 3000 };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--help') {
      result.help = true;
    } else if (args[i] === '--once') {
      result.once = true;
    } else if (args[i] === '--limit' || args[i] === '--poll-ms') {
      const flag = args[i];
      const value = args[++i];
      if (!value || !/^\d+$/.test(value)) {
        throw new Error('Opciones inválidas. Usa --help.');
      }
      const num = Number(value);
      if (
        !Number.isSafeInteger(num) ||
        (flag === '--limit' ? num < 1 || num > 100 : num < 1000 || num > 60000)
      ) {
        throw new Error('Opciones inválidas. Usa --help.');
      }
      if (flag === '--limit') result.limit = num;
      else result.pollMs = num;
    } else {
      throw new Error('Opciones inválidas. Usa --help.');
    }
  }
  return result;
}

async function main() {
  let stop = false;
  let wake: (() => void) | undefined;
  const shutdown = () => {
    stop = true;
    wake?.();
  };

  try {
    const options = parseTelegramWorkerArgs(process.argv.slice(2));
    if (options.help) {
      console.log(
        'Uso: npm run telegram:notify:worker -- [--once] [--limit 1..100] [--poll-ms 1000..60000]\n' +
          '--once: procesa actualizaciones /start y un lote de eventos de Puerta y termina.\n' +
          'Requiere TELEGRAM_NOTIFICATIONS_ENABLED=true, TELEGRAM_BOT_TOKEN y TELEGRAM_DELIVERY_ENABLED_FROM. No imprime destinatarios ni tokens.'
      );
      return;
    }

    const config = readTelegramWorkerConfig();
    if (!config) {
      throw new Error('TELEGRAM_DISABLED');
    }

    const pool = getAppPool();
    const transport = createTelegramFetchTransport(config);
    const runner = new TelegramGateNotificationRunner(pool, config, transport);
    const workerId = `tg-${randomUUID()}`;

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    let firstPass = true;
    do {
      const stats = await runner.runOnce({
        workerId,
        limit: options.limit,
        updateTimeoutSeconds: options.once ? 0 : 2,
      });

      if (
        firstPass ||
        options.once ||
        stats.updatesLinked > 0 ||
        stats.updatesStopped > 0 ||
        stats.messagesAccepted > 0 ||
        stats.messagesRejected > 0 ||
        stats.messagesFailed > 0
      ) {
        console.log(JSON.stringify({ worker: 'telegram-notify', ...stats }));
      }
      firstPass = false;

      if (!options.once && !stop) {
        await new Promise<void>((resolveWait) => {
          const timer = setTimeout(() => {
            wake = undefined;
            resolveWait();
          }, options.pollMs);
          wake = () => {
            clearTimeout(timer);
            wake = undefined;
            resolveWait();
          };
        });
      }
    } while (!options.once && !stop);
  } catch {
    console.error(
      'No se pudo ejecutar el worker de Telegram. Revisa opciones, configuración y disponibilidad; no se imprimen datos privados.'
    );
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
    await getAppPool().end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main();
}
