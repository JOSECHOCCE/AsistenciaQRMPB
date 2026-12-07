import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { getAppPool } from '../src/server/db/pool.js';
import { buildGateService } from '../src/server/gate/gate_http.js';

async function main() {
  const { values } = parseArgs({
    options: { help: { type: 'boolean' }, once: { type: 'boolean' }, 'school-id': { type: 'string' } },
  });
  if (values.help) {
    console.log('Uso: npm run gate:closure:worker -- [--once] [--school-id UUID]. Revisa cada 5 segundos por defecto.');
    return;
  }
  const schoolId = values['school-id'];
  if (schoolId !== undefined && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(schoolId)) {
    throw new Error('Identificador de colegio inválido.');
  }
  const service = buildGateService();
  const scope = schoolId === undefined ? {} : { schoolIds: [schoolId] };
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  let firstPass = true;
  try {
    while (!stop.signal.aborted) {
      try {
        const result = await service.closeDueGateDays(scope);
        if (firstPass || result.closed > 0) console.log(JSON.stringify({ worker: 'gate-closure', ...result }));
        firstPass = false;
      } catch {
        console.error('El proceso de cierre de Puerta no pudo completar el lote.');
        if (values.once) process.exitCode = 1;
      }
      if (values.once) break;
      await delay(5_000, undefined, { signal: stop.signal }).catch((error) => {
        if (!stop.signal.aborted) throw error;
      });
    }
  } finally {
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
  }
}

void main().catch(() => {
  console.error('No se pudo iniciar el proceso de cierre de Puerta. Revisa las opciones y la configuración del servidor.');
  process.exitCode = 1;
}).finally(() => getAppPool().end());
