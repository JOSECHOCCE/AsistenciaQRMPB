import { describe, it, expect, vi } from 'vitest';
import { createAuthHandlers } from '../../src/server/auth/auth_http.js';
import { AuthenticationError } from '../../src/server/contracts/errors.js';
import type { SessionView } from '../../src/server/contracts/dtos/auth.js';
const pending: SessionView = { accountId: '00000000-0000-4000-8000-000000000099', roles: ['ADMIN'], mfaRequired: true, mfaVerified: false, expiresAt: '2099-01-01T00:00:00Z' };
function fixture() { const service = { login: vi.fn(), logout: vi.fn(), getMe: vi.fn(async (token: string) => ({ ...pending, mfaVerified: token === 'verified' })), verifyMfa: vi.fn(async () => ({ ack: { status: 'OK' as const }, sessionToken: 'verified' })) }; const allowMfa = vi.fn(async () => 0), claimMfa = vi.fn(async () => true); return { service, allowMfa, claimMfa, handler: createAuthHandlers({ service: () => service, allowLogin: async () => 0, allowMfa, claimMfa, secure: true }) }; }
function req(body: any = { code: '123456' }, origin: string | null = 'https://school.example.test') { return new Request('https://school.example.test/api/v1/auth/mfa/verify', { method: 'POST', headers: { ...(origin ? { Origin: origin } : {}), 'Content-Type': 'application/json', Cookie: 'school_session=pending' }, body: JSON.stringify(body) }); }
describe('independent MFA security invariants', () => {
    it('fails closed for missing origin, strict non-six-digit bodies and extra fields', async () => { const f = fixture(); expect((await f.handler.verifyMfa(req(undefined, null))).status).toBe(403); for (const code of ['12345', '1234567', '１２３４５６', ' 123456', 123456, null])
        expect((await f.handler.verifyMfa(req({ code }))).status).toBe(422); expect(f.service.verifyMfa).not.toHaveBeenCalled(); });
    it('emits no cookie on limiter failure or invalid limiter values', async () => { for (const value of [NaN, -1, Infinity]) {
        const f = fixture();
        f.allowMfa.mockResolvedValue(value);
        const r = await f.handler.verifyMfa(req());
        expect(r.status).toBe(503);
        expect(r.headers.get('set-cookie')).toBeNull();
        expect(f.service.verifyMfa).not.toHaveBeenCalled();
    } const f = fixture(); f.allowMfa.mockRejectedValue(Error('private')); expect((await f.handler.verifyMfa(req())).status).toBe(503); });
    it('rejects revoked identity and malformed acknowledgement before claiming a code', async () => { const f = fixture(); f.service.getMe.mockRejectedValueOnce(new AuthenticationError()); const denied = await f.handler.verifyMfa(req()); expect(denied.status).toBe(401); expect(denied.headers.get('set-cookie')).toBeNull(); expect(f.service.verifyMfa).not.toHaveBeenCalled(); const g = fixture(); g.service.verifyMfa.mockResolvedValueOnce({ ack: { status: 'wrong' }, sessionToken: 'verified' } as any); const invalid = await g.handler.verifyMfa(req()); expect(invalid.status).toBe(503); expect(invalid.headers.get('set-cookie')).toBeNull(); expect(g.claimMfa).not.toHaveBeenCalled(); });
    it('wrong MFA fails without cookie and is recoverable with correct input', async () => { const f = fixture(); f.service.verifyMfa.mockRejectedValueOnce(new AuthenticationError()); const wrong = await f.handler.verifyMfa(req()); expect(wrong.status).toBe(401); expect(wrong.headers.get('set-cookie')).toBeNull(); expect((await f.handler.verifyMfa(req())).status).toBe(200); });
    it('unverified or changed-account rotated sessions cannot emit a cookie', async () => { for (const override of [{ mfaVerified: false }, { accountId: '00000000-0000-4000-8000-000000000098' }]) {
        const f = fixture();
        f.service.getMe.mockResolvedValueOnce(pending).mockResolvedValueOnce({ ...pending, mfaVerified: true, ...override });
        const r = await f.handler.verifyMfa(req());
        expect(r.status).toBe(503);
        expect(r.headers.get('set-cookie')).toBeNull();
    } });
});
