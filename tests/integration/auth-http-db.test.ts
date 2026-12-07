import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { createAuthHandlers, consumeLoginAttempt } from '../../src/server/auth/auth_http.js';
import { getAppPool } from '../../src/server/db/pool.js';
import { SystemClock } from '../../src/server/utils/clock.js';

const pool = getAppPool();
const secret = 'synthetic-http-integration-secret-at-least-32-characters';
const email = `http-${randomUUID()}@example.test`;
const rateEmail = `rate-${randomUUID()}@example.test`;
const password = 'SyntheticPasswordForHttp!2026';
const key = (identity: string) => createHmac('sha256', secret).update(identity).digest('hex');
const service = new AuthService(pool, new SystemClock(), secret);
const handlers = createAuthHandlers({ service: () => service, allowLogin: consumeLoginAttempt, secure: true });
function post(path: string, input: unknown, cookie = '') {
  return new Request('https://school.example.test/api/v1/' + path, {
    method: 'POST', headers: { Origin: 'https://school.example.test', 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(input),
  });
}

beforeAll(async () => {
  vi.stubEnv('SESSION_SECRET', secret);
  await pool.query(`INSERT INTO app.accounts
    (auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash)
    VALUES ('LOCAL', $1, $1, 'Synthetic', 'HTTP Test', TRUE, 1, $2)`, [email, service.hashPassword(password)]);
});
afterAll(async () => {
  await pool.query('DELETE FROM app.accounts WHERE email = $1', [email]);
  await pool.query('DELETE FROM app.auth_login_limits WHERE key_hash = ANY($1::text[])', [[key(email), key(rateEmail)]]);
  vi.unstubAllEnvs();
});

describe('ST01 real PostgreSQL HTTP flow', () => {
  it('opens a cookie session, revalidates it and revokes it through public handlers', async () => {
    const login = await handlers.login(post('auth/login', { email, password }));
    expect(login.status).toBe(200);
    const body = await login.json();
    expect(body.accountId).toBeTruthy();
    expect(body.roles).toEqual([]);
    expect(body).not.toHaveProperty('sessionToken');
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const request = new Request('https://school.example.test/api/v1/me', { headers: { Cookie: cookie } });
    const me = await handlers.me(request);
    expect(me.status).toBe(200);
    expect((await me.json()).accountId).toBe(body.accountId);
    const logout = await handlers.logout(post('auth/logout', {}, cookie));
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await handlers.me(request)).status).toBe(401);
  });

  it('bounds concurrent attempts across workers and reopens only an expired server window', async () => {
    const attempts = await Promise.all(Array.from({ length: 20 }, () => consumeLoginAttempt(rateEmail)));
    expect(attempts.filter((value) => value === 0)).toHaveLength(10);
    expect(attempts.filter((value) => value > 0)).toHaveLength(10);
    const persisted = await pool.query('SELECT attempts FROM app.auth_login_limits WHERE key_hash = $1', [key(rateEmail)]);
    expect(persisted.rows[0].attempts).toBe(10);
    const rejection = await handlers.login(post('auth/login', { email: rateEmail, password }));
    expect(rejection.status).toBe(429);
    expect(rejection.headers.get('set-cookie')).toBeNull();
    await pool.query("UPDATE app.auth_login_limits SET expires_at = clock_timestamp() - interval '1 second' WHERE key_hash = $1", [key(rateEmail)]);
    expect(await consumeLoginAttempt(rateEmail)).toBe(0);
    const reset = await pool.query('SELECT attempts FROM app.auth_login_limits WHERE key_hash = $1', [key(rateEmail)]);
    expect(reset.rows[0].attempts).toBe(1);
  });
});
