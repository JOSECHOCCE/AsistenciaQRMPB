import { Migrator } from '../src/server/db/migrator';
import { appPool, migrationPool } from '../src/server/db/pool';

async function main() {
  const command = process.argv[2] || 'status';
  const migrator = new Migrator();

  try {
    if (command === 'up') {
      const applied = await migrator.up();
      console.log(`[Migrator] Migraciones aplicadas: ${applied.length > 0 ? applied.join(', ') : 'Ninguna (al día)'}`);
    } else if (command === 'down') {
      const version = process.argv[3];
      if (!version) {
        console.error('[Migrator] Debe especificar la versión a revertir (ej: 001_initial_foundation)');
        process.exit(1);
      }
      await migrator.down(version);
      console.log(`[Migrator] Revertida migración: ${version}`);
    } else if (command === 'status') {
      const statuses = await migrator.status();
      console.log('[Migrator] Estado de migraciones:');
      for (const s of statuses) {
        console.log(`  - ${s.version}: ${s.applied ? `APLICADA (${s.appliedAt?.toISOString()})` : 'PENDIENTE'}`);
      }
    } else {
      console.error(`[Migrator] Comando desconocido: ${command}. Use up, down, o status.`);
      process.exit(1);
    }
  } finally {
    await migrationPool.end();
    await appPool.end();
  }
}

main().catch((err) => {
  console.error('[Migrator] Error:', err);
  process.exit(1);
});
