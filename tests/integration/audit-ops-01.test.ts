import { randomUUID, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { getAppPool, getMigrationPool } from '../../src/server/db/pool.js';
import { runInTransaction } from '../../src/server/db/unit_of_work.js';

describe('T-OPS-01: append-only, sanitized business and security audit', () => {
  const pool = getAppPool();
  const schoolId = randomUUID();
  const objectId = randomUUID();
  const correlationId = randomUUID();

  beforeAll(async () => {
    await pool.query(`INSERT INTO app.schools (id, name) VALUES ($1, 'OPS-01 synthetic school')`, [schoolId]);
  });

  async function insert(reason: string, details: unknown = {}) {
    const result = await pool.query(
      `INSERT INTO app.audit_events (school_id, action, object_type, object_id, correlation_id, reason, details)
       VALUES ($1, 'CORRECTION_APPLIED', 'TEST_OBJECT', $2, $3, $4, $5) RETURNING *`,
      [schoolId, objectId, correlationId, reason, JSON.stringify(details)],
    );
    return result.rows[0];
  }

  it('TC-OPS-01-N: sanitizes direct SQL inserts, nested secrets and free text without losing safe references', async () => {
    const qr = randomBytes(32).toString('base64url');
    const jwt = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from('{"sub":"synthetic-account"}').toString('base64url')}.${randomBytes(32).toString('base64url')}`;
    const photo = 'data:image/png;base64,c3ludGhldGljLXBob3Rv';
    const tokenHash = 'a'.repeat(64);
    const row = await insert(`Correction verified; QR ${qr}; JWT ${jwt}; photo ${photo}`, {
      tokenHash,
      objectKey: 'private/synthetic-card.pdf',
      identifiers: [objectId], count: 7, flags: [true, null, false],
      nested: [{ qrToken: qr, jwt, photo, password: 'synthetic-password', note: `Bearer ${jwt}` }],
    });
    const serialized = JSON.stringify(row);
    for (const secret of [qr, jwt, photo, 'synthetic-password']) expect(serialized).not.toContain(secret);
    expect(row.reason).toContain('Correction verified');
    expect(row.details.tokenHash).toBe(tokenHash);
    expect(row.details.objectKey).toBe('private/synthetic-card.pdf');
    expect(row.details.identifiers).toEqual([objectId]);
    expect(row.details.flags).toEqual([true, null, false]);
    expect(row.details.count).toBe(7);
    expect(row.object_id).toBe(objectId);
    expect(row.correlation_id).toBe(correlationId);
  });

  it('TC-OPS-01-N: app cannot change audit rows or acquire table-owner privileges', async () => {
    const row = await insert('Immutable audit evidence');
    for (const statement of [
      `UPDATE app.audit_events SET reason = 'changed' WHERE id = '${row.id}'`,
      `DELETE FROM app.audit_events WHERE id = '${row.id}'`,
    ]) await expect(pool.query(statement)).rejects.toMatchObject({ code: '42501' });
    const privileges = await pool.query(`SELECT
      has_table_privilege(current_user, 'app.audit_events', 'TRUNCATE') AS can_truncate,
      pg_has_role(current_user, c.relowner, 'USAGE') AS is_owner
      FROM pg_class c WHERE c.oid = 'app.audit_events'::regclass`);
    expect(privileges.rows).toEqual([{ can_truncate: false, is_owner: false }]);
    const persisted = await pool.query('SELECT reason FROM app.audit_events WHERE id = $1', [row.id]);
    expect(persisted.rows).toEqual([{ reason: 'Immutable audit evidence' }]);
  });

  it('preserves the UnitOfWork commit/rollback contract and sanitizes its audit payload', async () => {
    const action = `OPS01_${randomUUID()}`;
    await runInTransaction(pool, async (uow) => {
      await uow.emitAuditEvent({ schoolId, objectId, correlationId, action, objectType: 'TEST_OBJECT',
        reason: 'Committed audit', details: { accessToken: 'synthetic-access-secret' } });
    });
    const committed = await pool.query('SELECT details FROM app.audit_events WHERE action = $1', [action]);
    expect(committed.rows).toEqual([{ details: { accessToken: '[REDACTED]' } }]);
    const snapshot = () => pool.query('SELECT * FROM app.audit_events WHERE school_id = $1 ORDER BY id', [schoolId]);
    const before = (await snapshot()).rows;
    await expect(runInTransaction(pool, async (uow) => {
      await uow.emitAuditEvent({ schoolId, objectId, correlationId, action: `${action}_ROLLBACK`, objectType: 'TEST_OBJECT' });
      throw new Error('synthetic rollback');
    })).rejects.toThrow('synthetic rollback');
    expect((await snapshot()).rows).toEqual(before);
  });

  it('verifies migration up/down inside an isolated schema and always rolls it back', async () => {
    const client = await getMigrationPool().connect();
    const schema = `ops01_probe_${randomUUID().replaceAll('-', '')}`;
    const migration = (suffix: string) => readFileSync(
      new URL(`../../db/migrations/029_audit_protection${suffix}.sql`, import.meta.url), 'utf8',
    ).replaceAll('app.', `${schema}.`);
    try {
      await client.query('BEGIN');
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`CREATE TABLE ${schema}.audit_events (LIKE app.audit_events INCLUDING ALL)`);
      await client.query(migration(''));
      const result = await client.query(`INSERT INTO ${schema}.audit_events (action, object_type, details)
        VALUES ('PROBE', 'SYNTHETIC', '{"token":"synthetic-secret"}') RETURNING details, correlation_id`);
      expect(result.rows[0].details).toEqual({ token: '[REDACTED]' });
      expect(result.rows[0].correlation_id).toMatch(/^[0-9a-f-]{36}$/);
      await client.query(migration('.down'));
      expect((await client.query('SELECT to_regprocedure($1) AS function', [`${schema}.sanitize_audit_text(text)`])).rows)
        .toEqual([{ function: null }]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
