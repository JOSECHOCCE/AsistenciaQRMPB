import { Pool, PoolConfig } from 'pg';

const appConfig: PoolConfig = {
  connectionString: process.env.DATABASE_URL || 'postgresql://asistencia_app:app_pass_local_dev@127.0.0.1:5432/asistencia_escolar_v3',
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
};

const migrationConfig: PoolConfig = {
  connectionString: process.env.DATABASE_MIGRATION_URL || 'postgresql://asistencia_migrator:migrator_pass_local_dev@127.0.0.1:5432/asistencia_escolar_v3',
  max: 2,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 5000,
};

export const appPool = new Pool(appConfig);
export const migrationPool = new Pool(migrationConfig);

export function getAppPool(): Pool {
  return appPool;
}

export function getMigrationPool(): Pool {
  return migrationPool;
}

export async function checkConnection(pool: Pool = appPool): Promise<boolean> {
  const client = await pool.connect();
  try {
    const res = await client.query('SELECT 1 as connected');
    return res.rows[0]?.connected === 1;
  } finally {
    client.release();
  }
}
