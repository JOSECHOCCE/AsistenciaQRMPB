import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { AuditService } from '../../src/server/audit/audit_service.js';
import { AuditEventPageSchema } from '../../src/server/contracts/dtos/audit.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthenticationError, DependencyUnavailableError, ForbiddenError, ValidationError } from '../../src/server/contracts/errors.js';

describe('T-OPS-01: listAudit contract and school authorization', () => {
  const pool = getAppPool();
  const clock = new ControlledTestClock('2026-05-15T15:00:00Z');
  const auth = new AuthService(pool, clock, 'synthetic-ops01-session-signing-key-only');
  const audit = new AuditService(pool, clock, auth);
  const schoolId = randomUUID();
  const otherSchoolId = randomUUID();
  const objectId = randomUUID();
  const ids: string[] = [];
  let actorId: string;
  let token: string;
  let unverified: string;
  let teacherToken: string;

  beforeAll(async () => {
    for (const id of [schoolId, otherSchoolId]) {
      await pool.query(`INSERT INTO app.schools (id, name) VALUES ($1, 'OPS01 synthetic query school')`, [id]);
    }
    for (const role of ['ADMIN', 'TEACHER']) {
      const id = randomUUID();
      const email = `${id}@ops01.example.test`;
      await pool.query(`INSERT INTO app.accounts (id, auth_subject, email, given_names, family_names, password_hash)
        VALUES ($1, $2, $2, 'Synthetic', 'OPS01', $3)`, [id, email, auth.hashPassword('SyntheticOPS01Password!')]);
      await pool.query(`INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
        VALUES ($1, $2, $3, '2026-01-01')`, [id, schoolId, role]);
      const login = await auth.login({ email, password: 'SyntheticOPS01Password!' });
      if (role === 'ADMIN') {
        actorId = id;
        unverified = login.sessionToken;
        const enrollment = await auth.setupMfa(unverified);
        const code = await auth.generateTotpCodeForEnrollment(enrollment.enrollmentId);
        token = (await auth.verifyMfa(unverified, { code })).sessionToken;
      } else teacherToken = login.sessionToken;
    }
    for (let i = 0; i < 55; i++) {
      const id = randomUUID();
      ids.push(id);
      await pool.query(`INSERT INTO app.audit_events
        (id, school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at)
        VALUES ($1,$2,$3,$4,'TEST_OBJECT',$5,$6,'Verified synthetic action','{"internal":"hidden"}',
          '2026-05-15T12:00:00Z'::timestamptz + $7::integer * interval '1 microsecond')`,
      [id, schoolId, actorId, ['CORRECTION_APPLIED', 'QR_REVOKED', 'REPORT_EXPORTED'][i % 3], objectId, randomUUID(), Math.floor(i / 2)]);
    }
    for (const school of [otherSchoolId, null]) {
      await pool.query(`INSERT INTO app.audit_events (school_id, action, object_type, object_id, correlation_id)
        VALUES ($1, 'UNSCOPED_OR_FOREIGN', 'ACCOUNT', $2, $3)`, [school, actorId, randomUUID()]);
    }
  });

  it('TC-OPS-01-P: ADMIN+MFA can investigate corrections, revocations and exports with the exact DTO', async () => {
    const result = await audit.listAudit(token, schoolId);
    expect(AuditEventPageSchema.safeParse(result).success).toBe(true);
    expect(result.items).toHaveLength(50);
    expect(result.nextCursor).toEqual(expect.any(String));
    expect(new Set(result.items.map((row) => row.action))).toEqual(new Set(['CORRECTION_APPLIED', 'QR_REVOKED', 'REPORT_EXPORTED']));
    for (const row of result.items) {
      expect(Object.keys(row).sort()).toEqual(['action', 'actorId', 'correlationId', 'id', 'objectId', 'occurredAt', 'reason']);
      expect(row.actorId).toBe(actorId);
      expect(row.objectId).toBe(objectId);
    }
  });

  it('paginates equal timestamps at full DB precision without duplicates or omissions', async () => {
    const received: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await audit.listAudit(token, schoolId, { objectId, limit: 7, cursor });
      received.push(...page.items.map((event) => event.id));
      cursor = page.nextCursor ?? undefined;
      expect(received.length).toBeLessThanOrEqual(55);
    } while (cursor);
    const expected = ids.map((id, i) => ({ id, microsecond: Math.floor(i / 2) }))
      .sort((a, b) => b.microsecond - a.microsecond || b.id.localeCompare(a.id)).map((row) => row.id);
    expect(received).toEqual(expected);
  });

  it('filters inclusive school dates and objectId, preserving an empty result for unknown objects', async () => {
    const datedObject = randomUUID();
    const moments = ['2026-05-15T04:59:59.999999Z', '2026-05-15T05:00:00Z', '2026-05-16T04:59:59.999999Z', '2026-05-16T05:00:00Z'];
    const expected: string[] = [];
    for (let i = 0; i < moments.length; i++) {
      const res = await pool.query(`INSERT INTO app.audit_events
        (school_id, action, object_type, object_id, correlation_id, occurred_at)
        VALUES ($1,'DATE_BOUNDARY','TEST_OBJECT',$2,$3,$4) RETURNING id`, [schoolId, datedObject, randomUUID(), moments[i]]);
      if (i === 1 || i === 2) expected.unshift(res.rows[0].id);
    }
    const page = await audit.listAudit(token, schoolId, { from: '2026-05-15', to: '2026-05-15', objectId: datedObject });
    expect(page.items.map((event) => event.id)).toEqual(expected);
    expect(await audit.listAudit(token, schoolId, { objectId: randomUUID() })).toEqual({ items: [], nextCursor: null });
  });

  it('TC-OPS-01-N: rejects absent/tampered sessions, missing MFA and non-ADMIN roles', async () => {
    for (const invalid of ['', 'tampered-session']) await expect(audit.listAudit(invalid, schoolId)).rejects.toBeInstanceOf(AuthenticationError);
    for (const unauthorized of [unverified, teacherToken]) await expect(audit.listAudit(unauthorized, schoolId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(audit.listAudit(unverified, schoolId)).rejects.toThrow('MFA verification is required to read audit events');
  });

  it('does not infer global-event visibility from current membership or reveal another school', async () => {
    expect((await audit.listAudit(token, schoolId, { limit: 100 })).items.some((row) => row.action === 'UNSCOPED_OR_FOREIGN')).toBe(false);
    await expect(audit.listAudit(token, otherSchoolId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('revalidates role dates, revocation, active account and session epoch on every call', async () => {
    try {
      await pool.query(`UPDATE app.account_roles SET valid_to = '2026-05-14' WHERE account_id = $1`, [actorId]);
      await expect(audit.listAudit(token, schoolId)).rejects.toBeInstanceOf(ForbiddenError);
      await pool.query('UPDATE app.account_roles SET valid_to = NULL WHERE account_id = $1', [actorId]);
      await pool.query('UPDATE app.accounts SET active = FALSE WHERE id = $1', [actorId]);
      await expect(audit.listAudit(token, schoolId)).rejects.toBeInstanceOf(ForbiddenError);
      await pool.query('UPDATE app.accounts SET active = TRUE, session_epoch = 2 WHERE id = $1', [actorId]);
      await expect(audit.listAudit(token, schoolId)).rejects.toBeInstanceOf(AuthenticationError);
    } finally {
      await pool.query('UPDATE app.accounts SET active = TRUE, session_epoch = 1 WHERE id = $1', [actorId]);
      await pool.query('UPDATE app.account_roles SET valid_to = NULL WHERE account_id = $1', [actorId]);
    }
  });

  it('rejects invalid limits/dates/IDs/cursors and binds cursors to school and filters', async () => {
    const snapshot = () => pool.query('SELECT * FROM app.audit_events WHERE school_id = $1 ORDER BY id', [schoolId]);
    const before = (await snapshot()).rows;
    for (const input of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { from: '2026-02-30' },
      { from: '2026-05-16', to: '2026-05-15' }, { objectId: 'invalid' }, { cursor: 'invalid' }, { extra: true }]) {
      await expect(audit.listAudit(token, schoolId, input)).rejects.toBeInstanceOf(ValidationError);
    }
    const first = await audit.listAudit(token, schoolId, { limit: 1 });
    await expect(audit.listAudit(token, schoolId, { objectId, cursor: first.nextCursor! })).rejects.toBeInstanceOf(ValidationError);
    expect((await snapshot()).rows).toEqual(before);
  });

  it('does not invent IDs or silently omit stored evidence incompatible with the DTO', async () => {
    const legacySchool = randomUUID();
    await pool.query(`INSERT INTO app.schools (id, name) VALUES ($1, 'Synthetic legacy audit school')`, [legacySchool]);
    await pool.query(`INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
      VALUES ($1,$2,'ADMIN','2026-01-01')`, [actorId, legacySchool]);
    const inserted = await pool.query(`INSERT INTO app.audit_events (school_id, action, object_type, object_id)
      VALUES ($1,'SYNTHETIC_LEGACY','TEST_OBJECT','non-uuid-object') RETURNING id`, [legacySchool]);
    await expect(audit.listAudit(token, legacySchool)).rejects.toBeInstanceOf(DependencyUnavailableError);
    expect((await pool.query('SELECT object_id FROM app.audit_events WHERE id = $1', [inserted.rows[0].id])).rows)
      .toEqual([{ object_id: 'non-uuid-object' }]);
  });
});
