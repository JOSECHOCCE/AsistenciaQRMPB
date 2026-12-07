import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { SystemClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { createAccessHandlers } from '../../src/server/auth/access_http.js';
import { RecoveryMailQueue } from '../../src/server/auth/identity_mail_queue.js';
import { createSmtpSender, deliverRecoveryOnce } from '../../src/server/auth/identity_mail_sender.js';
import { readIdentityMailConfig } from '../../src/server/auth/identity_mail_config.js';
import { localSmtp, mailText } from '../helpers/local_smtp.js';

describe('ST-02 durable recovery through real loopback SMTP', () => {
  const pool = getAppPool(), auth = new AuthService(pool, new SystemClock(), 'identity-mail-synthetic-session-secret-32-characters');
  const school = '00000000-0000-4000-8000-000000000043', jobs: string[] = [];
  let smtp: Awaited<ReturnType<typeof localSmtp>>, queue: RecoveryMailQueue, suiteLock: PoolClient;
  let account: string, email: string;
  const password = 'SyntheticPassword2026!';
  beforeAll(async () => {
    suiteLock=await pool.connect(); await suiteLock.query('SELECT pg_advisory_lock(440902::bigint)');
    smtp = await localSmtp(); await pool.query(`INSERT INTO app.schools(id,name,timezone,status) VALUES($1,'Synthetic Mail','America/Lima','ACTIVE') ON CONFLICT(id) DO NOTHING`, [school]);
  });
  beforeEach(async () => {
    smtp.messages.length = 0; smtp.commands.length = 0; account = randomUUID(); email = `mail-${account}@example.test`;
    await pool.query(`INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names,active,session_epoch,password_hash) VALUES($1,'LOCAL',$2,$2,'Synthetic','Mail',TRUE,1,$3)`, [account, email, auth.hashPassword(password)]);
    await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'TEACHER',CURRENT_DATE)`, [account, school]);
    queue = new RecoveryMailQueue(pool, readIdentityMailConfig({ NODE_ENV: 'test', APP_URL: 'http://localhost:3000', IDENTITY_MAIL_ENABLED: 'true', IDENTITY_MAIL_KEY: Buffer.alloc(32, 9).toString('base64'), SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_TLS_MODE: 'local', SMTP_FROM: 'access@example.test' })!);
  });
  afterEach(async () => { await pool.query('DELETE FROM app.identity_recovery_deliveries WHERE id=ANY($1::uuid[])', [jobs.splice(0)]); await pool.query('DELETE FROM app.accounts WHERE id=$1', [account]); });
  afterAll(async () => { try { await smtp?.close(); } finally { if(suiteLock){await suiteLock.query('SELECT pg_advisory_unlock(440902::bigint)');suiteLock.release();} } });
  async function enqueue(address = email) { const id = await queue.enqueue(address, randomUUID()); jobs.push(id); return id; }
  const post = (body: unknown) => new Request('http://localhost:3000/api/v1/auth/recovery', { method: 'POST', headers: { Origin: 'http://localhost:3000', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  function tokenFrom(message: string) { const match = mailText(message).match(/#token=([a-f0-9]{64})/); expect(match).not.toBeNull(); return match![1]; }

  it('queues identical generic acknowledgements, encrypts recipients and sends a usable one-use recovery link', async () => {
    const session = await auth.login({ email, password });
    await pool.query(`INSERT INTO app.account_mfa(account_id,secret,enrolled_at) VALUES($1,'JBSWY3DPEHPK3PXP',NOW())`, [account]);
    const handlers = createAccessHandlers({ service: () => auth, allowAttempt: async () => 0, queueRecovery: async (address, correlation) => { jobs.push(await queue.enqueue(address, correlation)); } });
    for (const address of [email, `unknown-${randomUUID()}@example.test`]) {
      const response = await handlers.requestRecovery(post({ email: address }));
      expect(response.status).toBe(202); expect(await response.json()).toEqual({ status: 'ACCEPTED' });
    }
    const stored = (await pool.query('SELECT payload FROM app.identity_recovery_deliveries WHERE id=$1', [jobs[0]])).rows[0];
    expect(stored.payload.toString()).not.toContain(email);
    expect(await deliverRecoveryOnce(queue, createSmtpSender(queue.config), randomUUID())).toBe('sent');
    expect(await deliverRecoveryOnce(queue, createSmtpSender(queue.config), randomUUID())).toBe('ignored');
    expect(smtp.messages).toHaveLength(1);
    const token = tokenFrom(smtp.messages[0]);
    const terminal = (await pool.query('SELECT state,payload FROM app.identity_recovery_deliveries WHERE id=$1', [jobs[0]])).rows[0];
    expect(terminal).toEqual({ state: 'SENT', payload: null });
    const completed = await handlers.completeRecovery(post({ token, newPassword: 'RecoveredSynthetic2026!' }));
    expect(completed.status).toBe(200); expect((await completed.json()).status).toBe('OK');
    await expect(auth.getMe(session.sessionToken)).rejects.toThrow();
    await expect(auth.completeRecovery({ token, newPassword: password })).rejects.toThrow();
    expect((await auth.login({ email, password: 'RecoveredSynthetic2026!' })).sessionView.accountId).toBe(account);
    expect((await pool.query('SELECT secret FROM app.account_mfa WHERE account_id=$1', [account])).rows[0].secret).toBe('JBSWY3DPEHPK3PXP');
  });

  it('reuses the exact token and Message-ID after SMTP failure and a worker restart', async () => {
    const id = await enqueue(); smtp.rejectNext();
    expect(await deliverRecoveryOnce(queue, createSmtpSender(queue.config), randomUUID())).toBe('retry');
    await pool.query('UPDATE app.identity_recovery_deliveries SET available_at=clock_timestamp() WHERE id=$1', [id]);
    const restarted = new RecoveryMailQueue(pool, queue.config);
    expect(await deliverRecoveryOnce(restarted, createSmtpSender(queue.config), randomUUID())).toBe('sent');
    expect(smtp.messages).toHaveLength(2); expect(tokenFrom(smtp.messages[0])).toBe(tokenFrom(smtp.messages[1]));
    expect(smtp.messages[0].match(/^Message-ID: (.+)$/mi)?.[1]).toBe(smtp.messages[1].match(/^Message-ID: (.+)$/mi)?.[1]);
    expect((await pool.query('SELECT id FROM app.account_recovery_tokens WHERE account_id=$1', [account])).rowCount).toBe(1);
    expect((await pool.query(`SELECT id FROM app.audit_events WHERE actor_id=$1 AND action='AUTH_RECOVERY_REQUESTED'`, [account])).rowCount).toBe(1);
  });

  it('runs the real worker CLI once and reports only sanitized delivery counts', async () => {
    await enqueue();
    const result = await promisify(execFile)(process.execPath, ['--import','tsx','tools/identity_mail_worker.ts','--once','--limit','1'], {
      timeout:10000, maxBuffer:4096,
      env:{...process.env,NODE_ENV:'test',APP_URL:'http://localhost:3000',IDENTITY_MAIL_ENABLED:'true',
        IDENTITY_MAIL_KEY:Buffer.alloc(32,9).toString('base64'),SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.port),
        SMTP_TLS_MODE:'local',SMTP_FROM:'access@example.test',SMTP_USER:'',SMTP_PASSWORD:''},
    });
    expect(JSON.parse(result.stdout)).toEqual({worker:'identity-recovery',outcomes:{sent:1}});
    expect(result.stdout+result.stderr).not.toContain(email); expect(result.stdout+result.stderr).not.toContain('#token=');
    expect(smtp.messages).toHaveLength(1); expect(tokenFrom(smtp.messages[0])).toMatch(/^[a-f0-9]{64}$/);
  });

  it('requires STARTTLS before credentials or a recovery message can leave the transport', async () => {
    const send=createSmtpSender({...queue.config,tlsMode:'starttls',user:'synthetic-smtp-user',password:'synthetic-smtp-password'});
    await expect(send({id:randomUUID(),to:email,token:'a'.repeat(64),link:'https://school.example.test/access?flow=reset#token='+'a'.repeat(64),expiresAt:new Date(Date.now()+60000).toISOString(),messageId:'<synthetic@example.test>'})).rejects.toThrow('SMTP_UNAVAILABLE');
    expect(smtp.commands).toContain('STARTTLS'); expect(smtp.commands.some(command=>/^AUTH/.test(command))).toBe(false);
    expect(smtp.messages).toHaveLength(0);
  });

  it('atomically elects one worker and fences stale/expired owners before preparing or acknowledging', async () => {
    const id = await enqueue();
    const claims = await Promise.all([queue.claim(randomUUID()), queue.claim(randomUUID())]);
    const old = claims.find(Boolean)!; expect(claims.filter(Boolean)).toHaveLength(1);
    await pool.query(`UPDATE app.identity_recovery_deliveries SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1`, [id]);
    await expect(queue.prepare(old)).rejects.toThrow(); expect(await queue.acknowledge(old)).toBe(false);
    expect(await queue.fail(old, 'SMTP_UNAVAILABLE')).toBe(false);
    const current = (await queue.claim(randomUUID()))!; expect(current.fence).not.toBe(old.fence);
    const prepared = await queue.prepare(current); expect(prepared?.token).toMatch(/^[a-f0-9]{64}$/);
    expect(await queue.acknowledge(old)).toBe(false); expect(await queue.acknowledge(current)).toBe(true);
  });

  it('never sends expired or tampered requests and bounds failed delivery attempts with payload scrubbing', async () => {
    const expired = await enqueue();
    await pool.query(`UPDATE app.identity_recovery_deliveries SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1`, [expired]);
    expect(await deliverRecoveryOnce(queue, createSmtpSender(queue.config), randomUUID())).toBe('idle');
    expect((await pool.query('SELECT payload FROM app.identity_recovery_deliveries WHERE id=$1', [expired])).rows[0].payload).toBeNull();
    const invalid = await enqueue();
    await pool.query(`UPDATE app.identity_recovery_deliveries SET payload=$2,attempts=5 WHERE id=$1`, [invalid, Buffer.from('invalid encrypted payload')]);
    expect(await deliverRecoveryOnce(queue, createSmtpSender(queue.config), randomUUID())).toBe('failed');
    const row = (await pool.query('SELECT state,payload,last_error FROM app.identity_recovery_deliveries WHERE id=$1', [invalid])).rows[0];
    expect(row).toEqual({ state: 'FAILED', payload: null, last_error: 'PAYLOAD_INVALID' });
    expect(smtp.messages).toHaveLength(0); expect((await pool.query('SELECT id FROM app.account_recovery_tokens WHERE account_id=$1', [account])).rowCount).toBe(0);
  });
});
