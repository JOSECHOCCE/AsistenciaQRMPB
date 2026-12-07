import { randomUUID } from 'node:crypto';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { cp, mkdir, mkdtemp, symlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { SystemClock } from '../../src/server/utils/clock.js';
import { AuditEventPageSchema } from '../../src/server/contracts/dtos/audit.js';

describe('T-OPS-01: actual Next HTTP audit endpoint', () => {
  const pool = getAppPool();
  const secret = 'synthetic-ops01-http-signing-secret-only';
  const auth = new AuthService(pool, new SystemClock(), secret);
  const schoolId = randomUUID(), objectId = randomUUID();
  let server: ChildProcess | undefined;
  let endpoint: string, token: string, unverified: string, teacherToken: string, actorId: string;

  beforeAll(async () => {
    await pool.query(`INSERT INTO app.schools (id,name) VALUES ($1,'Synthetic OPS01 HTTP school')`, [schoolId]);
    for (const role of ['ADMIN', 'TEACHER']) {
      const id = randomUUID(), email = `${id}@ops01-http.example.test`;
      await pool.query(`INSERT INTO app.accounts (id,auth_subject,email,given_names,family_names,password_hash)
        VALUES ($1,$2,$2,'Synthetic','HTTP',$3)`, [id, email, auth.hashPassword('SyntheticHTTPPassword!')]);
      await pool.query(`INSERT INTO app.account_roles (account_id,school_id,role,valid_from)
        VALUES ($1,$2,$3,'2026-01-01')`, [id, schoolId, role]);
      const login = await auth.login({ email, password: 'SyntheticHTTPPassword!' });
      if (role === 'ADMIN') {
        actorId = id;
        unverified = login.sessionToken;
        const enrollment = await auth.setupMfa(unverified);
        token = (await auth.verifyMfa(unverified, { code: await auth.generateTotpCodeForEnrollment(enrollment.enrollmentId) })).sessionToken;
      } else teacherToken = login.sessionToken;
    }
    for (let i = 0; i < 3; i++) await pool.query(`INSERT INTO app.audit_events
      (school_id,actor_id,action,object_type,object_id,correlation_id,reason)
      VALUES ($1,$2,'HTTP_AUDIT_FIXTURE','SYNTHETIC',$3,$4,'Verified synthetic HTTP fixture')`,
    [schoolId, actorId, objectId, randomUUID()]);
    // An isolated application copy prevents Next from changing the workspace's build files.
    const root = process.cwd(), scratch = await mkdtemp(join(tmpdir(), 'ops01-http-'));
    await cp(join(root, 'src'), join(scratch, 'src'), { recursive: true });
    await mkdir(join(scratch, 'src/app'), { recursive: true });
    for (const file of ['package.json', 'tsconfig.json', 'next.config.ts']) await cp(join(root, file), join(scratch, file));
    await symlink(join(root, 'node_modules'), join(scratch, 'node_modules'), 'junction');
    const socket = createServer();
    await new Promise<void>((done) => socket.listen(0, '127.0.0.1', done));
    const port = (socket.address() as { port: number }).port;
    await new Promise<void>((done, fail) => socket.close((error) => error ? fail(error) : done()));
    endpoint = `http://127.0.0.1:${port}/api/v1/audit-events`;
    server = spawn(process.execPath, [resolve('node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: scratch, windowsHide: true, stdio: 'ignore',
      env: { ...process.env, NODE_ENV: 'development', SESSION_SECRET: secret, NEXT_TELEMETRY_DISABLED: '1' },
    });
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (server.exitCode !== null) throw new Error('Synthetic HTTP test server exited before readiness');
      try { if ((await fetch(endpoint)).status !== 503) return; } catch { /* The local listener is not ready yet. */ }
      await new Promise((done) => setTimeout(done, 200));
    }
    throw new Error('Synthetic HTTP test server readiness timeout');
  }, 120000);

  afterAll(() => {
    if (!server?.pid || server.exitCode !== null) return;
    if (process.platform === 'win32') {
      try { execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { server.kill(); }
    } else server.kill('SIGTERM');
  });

  const request = (query = '', session = token, headers: Record<string, string> = {}) => fetch(`${endpoint}${query}`, {
    headers: { ...(session ? { Cookie: `school_session=${session}` } : {}), ...headers },
  });
  async function error(response: Response, status: number, code: string) {
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = await response.json();
    expect(body.error.code).toBe(code);
    if (code === 'FORBIDDEN') expect(body.error.message).toBe('No cuenta con autorización para consultar la auditoría');
    if (code === 'VALIDATION_ERROR') expect(body.error.message).toBe('Filtros de auditoría inválidos');
    if (code === 'DEPENDENCY_UNAVAILABLE') expect(body.error.message).toBe('La auditoría no está disponible temporalmente');
    expect(body.error.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers.get('x-correlation-id')).toBe(body.error.correlationId);
    expect(JSON.stringify(body)).not.toMatch(/SELECT |postgresql:|password_hash|stack|synthetic-ops01-http-signing/);
    return body;
  }

  it('serves the exact contract and pagination over HTTP with private caching', async () => {
    const first = await request(`?objectId=${objectId}&limit=1`, token, { 'x-correlation-id': 'invalid-correlation' });
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    expect(first.headers.get('x-correlation-id')).toMatch(/^[0-9a-f-]{36}$/);
    const page = AuditEventPageSchema.parse(await first.json());
    expect(page.items).toHaveLength(1);
    expect(page.items[0].actorId).toBe(actorId);
    const next = await request(`?objectId=${objectId}&limit=100&cursor=${encodeURIComponent(page.nextCursor!)}`);
    const second = AuditEventPageSchema.parse(await next.json());
    expect(second.items).toHaveLength(2);
    expect(second.items.some((row) => row.id === page.items[0].id)).toBe(false);
    expect(second.nextCursor).toBeNull();
  });

  it('requires the contractual cookie, a valid session, MFA and a current ADMIN role', async () => {
    for (const invalid of ['', 'tampered-session']) await error(await request('', invalid), 401, 'UNAUTHORIZED');
    for (const invalid of [unverified, teacherToken]) await error(await request('', invalid), 403, 'FORBIDDEN');
    await error(await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } }), 401, 'UNAUTHORIZED');
  });

  it('rejects unexpected/duplicate filters and preserves persisted audit state', async () => {
    const snapshot = () => pool.query('SELECT * FROM app.audit_events WHERE school_id = $1 ORDER BY id', [schoolId]);
    const before = (await snapshot()).rows;
    for (const query of ['?limit=1.5', '?limit=0', '?limit=101', '?limit=1&limit=2', '?from=2026-02-30',
      '?from=2026-05-16&to=2026-05-15', '?objectId=invalid', '?cursor=invalid', '?schoolId=' + randomUUID()]) {
      await error(await request(query), 422, 'VALIDATION_ERROR');
    }
    const page = await (await request(`?objectId=${objectId}&limit=1`)).json();
    await error(await request(`?cursor=${encodeURIComponent(page.nextCursor)}`), 422, 'VALIDATION_ERROR');
    expect((await snapshot()).rows).toEqual(before);
  });

  it('revalidates account activity, role removal and session epoch over HTTP', async () => {
    try {
      await pool.query('UPDATE app.account_roles SET valid_to = valid_from WHERE account_id = $1', [actorId]);
      await error(await request(), 403, 'FORBIDDEN');
      await pool.query('UPDATE app.account_roles SET valid_to = NULL WHERE account_id = $1', [actorId]);
      await pool.query('UPDATE app.account_roles SET valid_from = CURRENT_DATE + 1 WHERE account_id = $1', [actorId]);
      await error(await request(), 403, 'FORBIDDEN');
      await pool.query(`UPDATE app.account_roles SET valid_from = '2026-01-01' WHERE account_id = $1`, [actorId]);
      await pool.query('UPDATE app.accounts SET active = FALSE WHERE id = $1', [actorId]);
      await error(await request(), 403, 'FORBIDDEN');
      await pool.query('UPDATE app.accounts SET active = TRUE, session_epoch = 2 WHERE id = $1', [actorId]);
      await error(await request(), 401, 'UNAUTHORIZED');
    } finally {
      await pool.query('UPDATE app.accounts SET active = TRUE, session_epoch = 1 WHERE id = $1', [actorId]);
      await pool.query(`UPDATE app.account_roles SET valid_from = '2026-01-01', valid_to = NULL WHERE account_id = $1`, [actorId]);
    }
  });

  it('fails closed when the validated account has multiple ADMIN school contexts', async () => {
    const otherSchool = randomUUID();
    await pool.query(`INSERT INTO app.schools (id,name) VALUES ($1,'Other synthetic HTTP school')`, [otherSchool]);
    await pool.query(`INSERT INTO app.audit_events (school_id,action,object_type,object_id,correlation_id)
      VALUES ($1,'FOREIGN_HTTP_EVIDENCE','SYNTHETIC',$2,$3)`, [otherSchool, randomUUID(), randomUUID()]);
    const role = await pool.query(`INSERT INTO app.account_roles (account_id,school_id,role,valid_from)
      VALUES ($1,$2,'ADMIN','2026-01-01') RETURNING id`, [actorId, otherSchool]);
    try { await error(await request(), 409, 'SCHOOL_CONTEXT_REQUIRED'); }
    finally { await pool.query('DELETE FROM app.account_roles WHERE id = $1', [role.rows[0].id]); }
    const page = AuditEventPageSchema.parse(await (await request('', token, { 'x-school-id': otherSchool })).json());
    expect(page.items.every((row) => row.objectId === objectId)).toBe(true);
  });

  it('returns a sanitized canonical 503 for evidence incompatible with the contract', async () => {
    await pool.query(`INSERT INTO app.audit_events (school_id,action,object_type,object_id)
      VALUES ($1,'SYNTHETIC_LEGACY','SYNTHETIC','non-uuid-object')`, [schoolId]);
    const correlationId = randomUUID();
    const body = await error(await request('', token, { 'x-correlation-id': correlationId }), 503, 'DEPENDENCY_UNAVAILABLE');
    expect(body.error.correlationId).toBe(correlationId);
  });
});
