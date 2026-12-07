import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAccessHandlers } from '../../src/server/auth/access_http.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { readIdentityMailConfig } from '../../src/server/auth/identity_mail_config.js';
import { RecoveryMailQueue } from '../../src/server/auth/identity_mail_queue.js';
import { createSmtpSender, deliverRecoveryOnce } from '../../src/server/auth/identity_mail_sender.js';
import { createStaffHandlers } from '../../src/server/auth/staff_http.js';
import { getAppPool } from '../../src/server/db/pool.js';
import { SystemClock } from '../../src/server/utils/clock.js';
import { localSmtp, mailText } from '../helpers/local_smtp.js';

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(databaseUrl).hostname)) {
  throw new Error('An isolated loopback database is required.');
}

describe('staff invitations delivered by the identity worker', () => {
  const pool = getAppPool();
  const school = randomUUID(), admin = randomUUID();
  const addresses: string[] = [];
  const origin = 'https://school.example.test';
  const auth = new AuthService(pool, new SystemClock(), 'synthetic-staff-mail-session-secret');
  let smtp: Awaited<ReturnType<typeof localSmtp>>, queue: RecoveryMailQueue;

  beforeAll(async () => {
    smtp = await localSmtp();
    queue = new RecoveryMailQueue(pool, readIdentityMailConfig({
      NODE_ENV: 'test', APP_URL: origin, IDENTITY_MAIL_ENABLED: 'true',
      IDENTITY_MAIL_KEY: Buffer.alloc(32, 8).toString('base64'),
      SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_TLS_MODE: 'local',
      SMTP_FROM: 'access@example.test',
    })!, true);
    await pool.query("INSERT INTO app.schools(id,name,timezone,status) VALUES($1,'Synthetic Staff','America/Lima','ACTIVE')", [school]);
    await pool.query(
      "INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names) VALUES($1,'LOCAL',$2,$2,'Synthetic','Admin')",
      [admin, admin + '@example.test'],
    );
    await pool.query("INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'ADMIN','2020-01-01')", [admin, school]);
    vi.stubEnv('APP_URL', origin);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    try {
      await pool.query('DELETE FROM app.invitations WHERE school_id=$1', [school]);
      await pool.query('DELETE FROM app.accounts WHERE id=$1 OR email=ANY($2::text[])', [admin, addresses]);
    } finally {
      await smtp?.close();
    }
  });

  const newAddress = () => {
    const address = `teacher-${randomUUID()}@example.test`;
    addresses.push(address);
    return address;
  };
  const headers = { origin, 'content-type': 'application/json', cookie: 'school_session=synthetic' };

  it('queues one encrypted email, sends the same public link, and activates the chosen role once', async () => {
    const email = newAddress(), key = randomUUID();
    const stored = new Map<string, unknown>();
    const handlers = createStaffHandlers({
      identify: async () => ({ accountId: admin, roles: ['ADMIN'], mfaVerified: true, mfaRequired: true, expiresAt: '2030-01-01T00:00:00Z' }),
      authorizeAdmin: (actor, scope) => auth.assertAdminAccess(actor, scope),
      authService: () => auth,
      resolveInvitationEnqueue: () => (client, job) => queue.enqueueInvitation(client, job),
      runIdempotent: async (ctx, work) => {
        if (stored.has(ctx.idempotencyKey)) return stored.get(ctx.idempotencyKey) as never;
        const result = await work();
        stored.set(ctx.idempotencyKey, result);
        return result;
      },
    });
    const issue = () => handlers.invite(new Request(`${origin}/api/v1/staff/invitations?schoolId=${school}`, {
      method: 'POST', headers: { ...headers, 'idempotency-key': key },
      body: JSON.stringify({ email, givenNames: 'Synthetic', familyNames: 'Teacher', roles: ['TEACHER'] }),
    }));
    const first = await issue();
    expect(first.status).toBe(201);
    const { resourceId, activationUrl } = await first.json();
    expect(await (await issue()).json()).toMatchObject({ replayed: true, activationUrl: null });
    const jobs = await pool.query('SELECT state,payload FROM app.identity_recovery_deliveries WHERE invitation_id=$1', [resourceId]);
    expect(jobs.rowCount).toBe(1);
    expect(jobs.rows[0].state).toBe('PENDING');
    expect(jobs.rows[0].payload.toString()).not.toContain(email);
    expect(smtp.messages).toHaveLength(0);

    const owner = randomUUID(), send = createSmtpSender(queue.config);
    smtp.rejectNext();
    expect(await deliverRecoveryOnce(queue, send, owner)).toBe('retry');
    await pool.query('UPDATE app.identity_recovery_deliveries SET available_at=clock_timestamp() WHERE invitation_id=$1', [resourceId]);
    expect(await deliverRecoveryOnce(queue, send, owner)).toBe('sent');
    expect(smtp.messages).toHaveLength(2);
    const textParts = smtp.messages.map(message => mailText(message.split(/\r\n--[^\r\n]+\r\nContent-Type: text\/html/i)[0].replace(/^[\s\S]+?\r\n(?=Content-Type: text\/plain)/i, '')));
    expect(textParts.every(body => body.includes(activationUrl))).toBe(true);
    expect(textParts.every(body => body.includes('Hola, Synthetic.') && body.includes('Synthetic Staff te invita'))).toBe(true);
    expect(smtp.messages[0].match(/^Message-ID: (.+)$/mi)?.[1]).toBe(smtp.messages[1].match(/^Message-ID: (.+)$/mi)?.[1]);
    expect((await pool.query('SELECT state,payload FROM app.identity_recovery_deliveries WHERE invitation_id=$1', [resourceId])).rows[0])
      .toEqual({ state: 'SENT', payload: null });

    const token = new URLSearchParams(new URL(activationUrl).hash.slice(1)).get('token');
    const access = createAccessHandlers({ service: () => auth, allowAttempt: async () => 0 });
    const accept = () => access.acceptInvite(new Request(`${origin}/api/v1/invitations/accept`, {
      method: 'POST', headers, body: JSON.stringify({ token, password: 'SyntheticPass2026!' }),
    }));
    expect((await accept()).status).toBe(200);
    expect((await accept()).status).toBe(422);
    const { sessionView } = await auth.login({ email, password: 'SyntheticPass2026!' });
    expect(sessionView.roles).toContain('TEACHER');
  });

  it('does not issue the invitation if durable enqueue fails', async () => {
    const email = newAddress();
    const fail = async () => { throw new Error('synthetic queue write failure'); };
    await expect(auth.invite(admin, school, { email, roles: ['TEACHER'] }, randomUUID(), fail)).rejects.toThrow('synthetic queue write failure');
    expect((await pool.query('SELECT id FROM app.invitations WHERE school_id=$1 AND email=$2', [school, email])).rowCount).toBe(0);
  });

  it('discards a revoked invitation before SMTP and clears its encrypted payload', async () => {
    const created = await auth.invite(admin, school, { email: newAddress(), roles: ['TEACHER'] }, randomUUID(),
      (client, job) => queue.enqueueInvitation(client, job));
    await auth.cancelInvitation(admin, school, created.ack.resourceId!);
    smtp.messages.length = 0;
    expect(await deliverRecoveryOnce(queue, createSmtpSender(queue.config), randomUUID())).toBe('ignored');
    expect(smtp.messages).toHaveLength(0);
    expect((await pool.query('SELECT state,payload FROM app.identity_recovery_deliveries WHERE invitation_id=$1', [created.ack.resourceId])).rows[0])
      .toEqual({ state: 'IGNORED', payload: null });
  });
});
