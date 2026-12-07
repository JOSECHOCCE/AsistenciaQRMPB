import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { migrationPool } from './pool';

export interface MigrationStatus {
  version: string;
  applied: boolean;
  appliedAt?: Date;
}

export class Migrator {
  private migrationsDir: string;

  constructor(migrationsDir?: string) {
    this.migrationsDir = migrationsDir || path.resolve(process.cwd(), 'db/migrations');
  }

  private computeChecksum(content: string): string {
    return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  }

  async initMigrationTable(): Promise<void> {
    const client = await migrationPool.connect();
    try {
      await client.query(`
        CREATE SCHEMA IF NOT EXISTS app;
        CREATE TABLE IF NOT EXISTS app.schema_migrations (
          version VARCHAR(50) PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          checksum VARCHAR(64) NOT NULL
        );
      `);
    } finally {
      client.release();
    }
  }

  async getAppliedMigrations(): Promise<Map<string, { appliedAt: Date; checksum: string }>> {
    await this.initMigrationTable();
    const client = await migrationPool.connect();
    try {
      const res = await client.query('SELECT version, applied_at, checksum FROM app.schema_migrations ORDER BY version ASC');
      const map = new Map<string, { appliedAt: Date; checksum: string }>();
      for (const row of res.rows) {
        map.set(row.version, { appliedAt: row.applied_at, checksum: row.checksum });
      }
      return map;
    } finally {
      client.release();
    }
  }

  getAvailableMigrations(): string[] {
    if (!fs.existsSync(this.migrationsDir)) {
      return [];
    }
    const files = fs.readdirSync(this.migrationsDir);
    return files
      .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
      .sort();
  }

  async up(): Promise<string[]> {
    await this.initMigrationTable();
    const applied = await this.getAppliedMigrations();
    const available = this.getAvailableMigrations();
    const newlyApplied: string[] = [];

    const client = await migrationPool.connect();
    try {
      for (const file of available) {
        const version = path.basename(file, '.sql');
        if (applied.has(version)) {
          continue;
        }

        const filePath = path.join(this.migrationsDir, file);
        const content = fs.readFileSync(filePath, 'utf8');
        const checksum = this.computeChecksum(content);

        await client.query('BEGIN');
        try {
          await client.query(content);
          await client.query(
            'INSERT INTO app.schema_migrations (version, checksum) VALUES ($1, $2)',
            [version, checksum]
          );
          await client.query('COMMIT');
          newlyApplied.push(version);
        } catch (err) {
          await client.query('ROLLBACK');
          throw new Error(`Fallo aplicando migración ${version}: ${(err as Error).message}`);
        }
      }
    } finally {
      client.release();
    }

    return newlyApplied;
  }

  async down(version: string): Promise<boolean> {
    const downFile = `${version}.down.sql`;
    const filePath = path.join(this.migrationsDir, downFile);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Archivo de rollback no encontrado: ${downFile}`);
    }

    const content = fs.readFileSync(filePath, 'utf8');
    const client = await migrationPool.connect();
    try {
      await client.query('BEGIN');
      try {
        await client.query('DELETE FROM app.schema_migrations WHERE version = $1', [version]);
        await client.query(content);
        await client.query('COMMIT');
        return true;
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Fallo ejecutando rollback de ${version}: ${(err as Error).message}`);
      }
    } finally {
      client.release();
    }
  }

  async status(): Promise<MigrationStatus[]> {
    const applied = await this.getAppliedMigrations();
    const available = this.getAvailableMigrations();

    return available.map((file) => {
      const version = path.basename(file, '.sql');
      const isApplied = applied.has(version);
      return {
        version,
        applied: isApplied,
        appliedAt: isApplied ? applied.get(version)?.appliedAt : undefined,
      };
    });
  }
}
