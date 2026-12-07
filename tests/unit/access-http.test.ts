import { describe, expect, it, vi } from 'vitest';
import { createAccessHandlers } from '../../src/server/auth/access_http.js';
import { AuthenticationError, ValidationError } from '../../src/server/contracts/errors.js';

const session = { accountId: '00000000-0000-4000-8000-000000000001', roles: ['ADMIN'], mfaRequired: true, mfaVerified: false, expiresAt: '2099-01-01T00:00:00Z' };
function fixture(delivery = false) {
  const service = {
    acceptInvite: vi.fn().mockResolvedValue({ status: 'OK' }), completeRecovery: vi.fn().mockResolvedValue({ status: 'OK' }),
    requestRecovery: vi.fn().mockResolvedValue({ ack: { status: 'ACCEPTED', resourceId: session.accountId }, rawToken: 'secret-recovery-token' }),
    getMe: vi.fn().mockResolvedValue(session),
    setupMfa: vi.fn().mockResolvedValue({ enrollmentId: session.accountId, provisioningUri: 'otpauth://totp/School?secret=JBSWY3DPEHPK3PXP', expiresAt: '2099-01-01T00:00:00Z' }),
  };
  const allowAttempt = vi.fn().mockResolvedValue(0), queueRecovery = vi.fn().mockResolvedValue(undefined);
  const handlers = createAccessHandlers({ service: () => service, allowAttempt, ...(delivery ? { queueRecovery } : {}) });
  return { service, allowAttempt, queueRecovery, handlers };
}
function request(body: unknown = {}, origin = 'https://school.example.test', cookie = 'school_session=current') {
  return new Request('https://school.example.test/api/v1/access', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
}

describe('ST-02 HTTP boundaries', () => {
  it('accepts an empty setup body as specified by the public contract', async () => {
    const { handlers } = fixture();
    const response = await handlers.setupMfa(new Request('https://school.example.test/api/v1/auth/mfa/setup', {
      method: 'POST', headers: { Origin: 'https://school.example.test', Cookie: 'school_session=current' },
    }));
    expect(response.status).toBe(200);
  });
  it('accepts empty MFA setup from the configured public origin behind a proxy', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://school.example.test');
    try {
      const { handlers, service } = fixture();
      const setup = (origin: string) => handlers.setupMfa(new Request('http://localhost:3000/api/v1/auth/mfa/setup', {
        method: 'POST', headers: { Origin: origin, Cookie: 'school_session=current' },
      }));
      expect((await setup('http://localhost:3000')).status).toBe(403);
      expect(service.setupMfa).not.toHaveBeenCalled();
      expect((await setup('https://school.example.test')).status).toBe(200);
      expect(service.setupMfa).toHaveBeenCalledWith('current');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('requires same origin and strict fields before accepting an invitation; success uses a real Ack', async () => {
    const { handlers, service } = fixture();
    expect((await handlers.acceptInvite(request({}, 'https://foreign.test'))).status).toBe(403);
    expect((await handlers.acceptInvite(request({ token: 't'.repeat(32), password: 'SyntheticPassword2026!', roles: ['ADMIN'] }))).status).toBe(422);
    expect(service.acceptInvite).not.toHaveBeenCalled();
    const response = await handlers.acceptInvite(request({ token: 't'.repeat(32), password: 'SyntheticPassword2026!' }));
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ status: 'OK' });
    expect(response.headers.get('cache-control')).toContain('no-store');
    service.acceptInvite.mockRejectedValueOnce(new ValidationError('Internal token detail'));
    const invalid = await handlers.acceptInvite(request({ token: 't'.repeat(32), password: 'SyntheticPassword2026!' }));
    expect(invalid.status).toBe(422); expect(await invalid.text()).not.toContain('Internal token detail');
  });
  it('does not generate recovery tokens or claim acceptance without delivery', async () => {
    const { handlers, service } = fixture();
    const response = await handlers.requestRecovery(request({ email: 'synthetic@example.test' }));
    expect(response.status).toBe(503); expect(service.requestRecovery).not.toHaveBeenCalled();
  });
  it('returns an identical generic response only after durable queue acceptance without looking up accounts', async () => {
    const { handlers, service, queueRecovery } = fixture(true);
    const known = await handlers.requestRecovery(request({ email: 'synthetic@example.test' }));
    expect(known.status).toBe(202); expect(await known.json()).toEqual({ status: 'ACCEPTED' });
    expect(queueRecovery).toHaveBeenCalledWith('synthetic@example.test', expect.any(String));
    const unknown = await handlers.requestRecovery(request({ email: 'unknown@example.test' }));
    expect(unknown.status).toBe(202); expect(await unknown.json()).toEqual({ status: 'ACCEPTED' });
    expect(queueRecovery).toHaveBeenCalledTimes(2);
    expect(service.requestRecovery).not.toHaveBeenCalled();
  });
  it('fails closed on a failed delivery and enforces recovery rate limits', async () => {
    const { handlers, service, queueRecovery, allowAttempt } = fixture(true);
    queueRecovery.mockRejectedValueOnce(new Error('Private provider detail'));
    const unavailable = await handlers.requestRecovery(request({ email: 'synthetic@example.test' }));
    expect(unavailable.status).toBe(503); expect(await unavailable.text()).not.toContain('Private provider detail');
    allowAttempt.mockResolvedValueOnce(60);
    const limited = await handlers.completeRecovery(request({ token: 't'.repeat(32), newPassword: 'SyntheticPassword2026!' }));
    expect(limited.status).toBe(429); expect(limited.headers.get('retry-after')).toBe('60');
    expect(service.completeRecovery).not.toHaveBeenCalled();
  });
  it('revalidates canonical sessions for setup and never exposes secrets on a rejected session', async () => {
    const { handlers, service } = fixture();
    expect((await handlers.setupMfa(request({}, undefined, ''))).status).toBe(401);
    service.getMe.mockRejectedValueOnce(new AuthenticationError());
    expect((await handlers.setupMfa(request())).status).toBe(401);
    expect(service.setupMfa).not.toHaveBeenCalled();
    expect((await handlers.setupMfa(request())).status).toBe(200);
    expect(service.setupMfa).toHaveBeenCalledWith('current');
    expect((await handlers.setupMfa(request({ accountId: session.accountId }))).status).toBe(422);
  });
});
