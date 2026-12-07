import { describe, expect, it, vi } from 'vitest';
import { createAuthHandlers } from '../../src/server/auth/auth_http.js';
import { AuthenticationError, ForbiddenError } from '../../src/server/contracts/errors.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { SystemClock } from '../../src/server/utils/clock.js';
import type { Pool } from 'pg';

const view = {
  accountId: '00000000-0000-4000-8000-000000000001', roles: ['TEACHER'],
  mfaRequired: false, mfaVerified: false, expiresAt: '2099-10-17T23:00:00.000Z',
};
const credentials = { email: 'teacher@example.test', password: 'SyntheticPassword!2026' };
function fixture() {
  const service = {
    login: vi.fn().mockResolvedValue({ sessionView: view, sessionToken: 'private.signed-token' }),
    getMe: vi.fn().mockResolvedValue(view), logout: vi.fn().mockResolvedValue({ status: 'OK' }),
  };
  const limit = vi.fn().mockResolvedValue(0);
  const handlers = createAuthHandlers({ service: () => service, allowLogin: limit, secure: true });
  return { service, limit, handlers };
}
function post(path: string, body: unknown = credentials, extra: Record<string, string> = {}) {
  return new Request('https://school.example.test/api/v1/' + path, {
    method: 'POST', headers: { Origin: 'https://school.example.test', 'Content-Type': 'application/json', ...extra },
    body: JSON.stringify(body),
  });
}

describe('ST01 auth HTTP boundary', () => {
  it('performs password work for unknown accounts instead of exposing an immediate lookup failure', async () => {
    const pool = { query: vi.fn().mockResolvedValue({ rows: [] }) } as unknown as Pool;
    const service = new AuthService(pool, new SystemClock(), 'synthetic-test-secret-with-at-least-32-characters');
    const verify = vi.spyOn(service, 'verifyPassword');
    await expect(service.login(credentials)).rejects.toBeInstanceOf(AuthenticationError);
    expect(verify).toHaveBeenCalledOnce();
    expect(verify.mock.calls[0][0]).toBe(credentials.password);
  });
  it('sets a protected session cookie and returns only the canonical session view', async () => {
    const { handlers, service, limit } = fixture();
    const response = await handlers.login(post('auth/login'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(view);
    expect(service.login).toHaveBeenCalledWith(credentials);
    expect(limit).toHaveBeenCalledWith(credentials.email);
    expect(response.headers.get('set-cookie')).toMatch(/school_session=private.signed-token/);
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) {
      expect(response.headers.get('set-cookie')).toContain(attribute);
    }
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rejects foreign or missing origins, non-JSON and oversized input before authentication', async () => {
    const { handlers, service, limit } = fixture();
    const rejectedHeaders: Record<string, string>[] = [
      { Origin: 'https://evil.example.test' }, { Origin: 'null' }, { Origin: '' }, { 'Content-Type': 'text/plain' },
    ];
    for (const headers of rejectedHeaders) {
      const response = await handlers.login(post('auth/login', credentials, headers));
      expect(response.status).toBe(403);
      expect(response.headers.get('set-cookie')).toBeNull();
    }
    const oversized = await handlers.login(post('auth/login', { ...credentials, password: 'x'.repeat(9000) }));
    expect(oversized.status).toBe(422);
    expect(service.login).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
  });

  it('checks the configured public origin for requests behind the production proxy', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://school.example.test');
    try {
      const { handlers, service } = fixture();
      const login = (origin: string, contentType = 'application/json') => handlers.login(new Request('http://localhost:3000/api/v1/auth/login', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': contentType }, body: JSON.stringify(credentials),
      }));
      for (const origin of ['https://foreign.example.test', 'http://localhost:3000']) {
        expect((await login(origin)).status).toBe(403);
      }
      expect((await login('https://school.example.test', 'text/plain')).status).toBe(403);
      expect(service.login).not.toHaveBeenCalled();
      expect((await login('https://school.example.test')).status).toBe(200);
      expect(service.login).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('validates the strict input and does not echo submitted credentials', async () => {
    const { handlers, service } = fixture();
    const response = await handlers.login(post('auth/login', { ...credentials, role: 'ADMIN' }));
    expect(response.status).toBe(422);
    expect(await response.text()).not.toContain(credentials.password);
    expect(service.login).not.toHaveBeenCalled();
  });

  it('makes wrong credentials and inactive accounts indistinguishable in public responses', async () => {
    const { handlers, service } = fixture();
    for (const error of [new AuthenticationError('internal email hint'), new ForbiddenError('inactive account')]) {
      service.login.mockRejectedValueOnce(error);
      const response = await handlers.login(post('auth/login'));
      expect(response.status).toBe(401);
      const body = await response.json();
      expect(body.error).toMatchObject({ code: 'UNAUTHORIZED', message: 'No pudimos iniciar sesión. Revisa tus datos e inténtalo de nuevo.' });
      expect(JSON.stringify(body)).not.toMatch(/internal email|inactive account/);
    }
  });

  it('enforces distributed attempt limits before password verification', async () => {
    const { handlers, service, limit } = fixture();
    limit.mockResolvedValueOnce(120);
    const response = await handlers.login(post('auth/login'));
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(service.login).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('verifies the server cookie on me and logout, without accepting client roles or bearer tokens', async () => {
    const { handlers, service } = fixture();
    expect((await handlers.me(new Request('https://school.example.test/api/v1/me'))).status).toBe(401);
    const request = new Request('https://school.example.test/api/v1/me', { headers: { Cookie: 'school_session=private.signed-token' } });
    expect(await (await handlers.me(request)).json()).toEqual(view);
    expect(service.getMe).toHaveBeenCalledWith('private.signed-token');
    const logout = await handlers.logout(post('auth/logout', {}, { Cookie: 'school_session=private.signed-token' }));
    expect(logout.status).toBe(200);
    expect(service.logout).toHaveBeenCalledWith('private.signed-token');
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    const before = service.logout.mock.calls.length;
    expect((await handlers.logout(post('auth/logout', {}, { Origin: 'https://evil.example.test' }))).status).toBe(403);
    expect(service.logout.mock.calls.length).toBe(before);
  });

  it('fails closed on unavailable identity configuration or database and hides internal failures', async () => {
    const { handlers, service } = fixture();
    service.login.mockRejectedValueOnce(new Error('postgresql://private-secret@internal'));
    const response = await handlers.login(post('auth/login'));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private-secret');
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});
