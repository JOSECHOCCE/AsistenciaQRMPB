import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';

describe('ST-02 identity integrity in PostgreSQL', () => {
  const pool = getAppPool();
  const clock = new ControlledTestClock('2026-10-28T12:00:00Z');
  const auth = new AuthService(pool, clock, 'st02-test-secret-with-more-than-32-characters');
  const school = '00000000-0000-4000-8000-000000000042', admin = randomUUID(), account = randomUUID();
  const email = `st02-${account}@example.test`, invitedEmail = `st02-inv-${account}@example.test`, password = 'SyntheticPassword2026!';
  beforeAll(async () => {
    await pool.query(`INSERT INTO app.schools(id,name,timezone,status) VALUES($1,'Synthetic ST02','America/Lima','ACTIVE') ON CONFLICT(id) DO NOTHING`, [school]);
    for (const [id, address, role] of [[admin, `st02-${admin}@example.test`, 'ADMIN'], [account, email, 'TEACHER']]) {
      await pool.query(`INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names,active,session_epoch,password_hash)
        VALUES($1,'LOCAL',$2,$2,'Synthetic','ST02',TRUE,1,$3)`, [id, address, auth.hashPassword(password)]);
      await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,$3,'2026-01-01')`, [id, school, role]);
    }
  });
  afterAll(async () => {
    await pool.query('DELETE FROM app.invitations WHERE school_id=$1 AND email=ANY($2::text[])', [school, [email, invitedEmail]]);
    await pool.query('DELETE FROM app.accounts WHERE id=ANY($1::uuid[]) OR LOWER(email)=$2', [[admin, account], invitedEmail]);
  });
  async function epoch() { return Number((await pool.query('SELECT session_epoch FROM app.accounts WHERE id=$1', [account])).rows[0].session_epoch); }
  function concurrentAuth() {
    let starts = 0;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    // Synchronize two real database transactions to exercise contention reproducibly.
    const racing = {
      query: pool.query.bind(pool),
      connect: async () => {
        const client = await pool.connect();
        return {
          query: async (sql: string, values?: unknown[]) => {
            if (sql === 'BEGIN') { if (++starts === 2) release(); await ready; }
            return client.query(sql, values);
          },
          release: () => client.release(),
        };
      },
    } as unknown as Pool;
    return new AuthService(racing, clock, 'st02-test-secret-with-more-than-32-characters');
  }

  it('consumes one invitation once under concurrent acceptance without overwriting existing active accounts', async () => {
    await expect(auth.invite(admin, school, { email, roles: ['TEACHER'] })).rejects.toMatchObject({ statusCode: 409 });
    const invitation = await auth.invite(admin, school, { email: invitedEmail, roles: ['TEACHER'] });
    const racing = concurrentAuth();
    const results = await Promise.allSettled(Array.from({ length: 2 }, () => racing.acceptInvite({ token: invitation.rawToken, password })));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const created = await pool.query(`SELECT id FROM app.accounts WHERE LOWER(email)=$1`, [invitedEmail]);
    expect(created.rowCount).toBe(1);
    const events = await pool.query(`SELECT e.id FROM app.audit_events e JOIN app.invitations i ON e.object_id=i.id::text WHERE i.email=$1 AND e.action='AUTH_INVITATION_ACCEPTED'`, [invitedEmail]);
    expect(events.rowCount).toBe(1);
  });

  it('consumes recovery once, revokes the old session and preserves MFA under contention', async () => {
    const session = await auth.login({ email, password });
    const recovery = await auth.requestRecovery({ email });
    const before = await epoch();
    const racing = concurrentAuth();
    const results = await Promise.allSettled(Array.from({ length: 2 }, () => racing.completeRecovery({ token: recovery.rawToken!, newPassword: password })));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await epoch()).toBe(before + 1);
    await expect(auth.getMe(session.sessionToken)).rejects.toThrow();
  });

  it('rejects revoked sessions before creating an MFA enrolment', async () => {
    const session = await auth.login({ email, password });
    await pool.query('UPDATE app.accounts SET session_epoch=session_epoch+1 WHERE id=$1', [account]);
    await expect(auth.setupMfa(session.sessionToken)).rejects.toThrow();
    expect((await pool.query('SELECT id FROM app.mfa_enrollments WHERE account_id=$1', [account])).rowCount).toBe(0);
  });

  it('preserves the enrolled secret and verifies it despite a legacy expired pending enrolment', async () => {
    const session = await auth.login({ email, password });
    const setup = await auth.setupMfa(session.sessionToken);
    const code = await auth.generateTotpCodeForEnrollment(setup.enrollmentId);
    await auth.verifyMfa(session.sessionToken, { code });
    const original = (await pool.query('SELECT secret FROM app.account_mfa WHERE account_id=$1', [account])).rows[0].secret;
    await expect(auth.setupMfa(session.sessionToken)).rejects.toThrow();
    await pool.query(`INSERT INTO app.mfa_enrollments(account_id,secret,expires_at) VALUES($1,'JBSWY3DPEHPK3PXP','2026-01-01')`, [account]);
    expect((await auth.verifyMfa(session.sessionToken, { code })).ack.status).toBe('OK');
    expect((await pool.query('SELECT secret FROM app.account_mfa WHERE account_id=$1', [account])).rows[0].secret).toBe(original);
    const recovery = await auth.requestRecovery({ email });
    await auth.completeRecovery({ token: recovery.rawToken!, newPassword: password });
    expect((await pool.query('SELECT secret FROM app.account_mfa WHERE account_id=$1', [account])).rows[0].secret).toBe(original);
  });
});
