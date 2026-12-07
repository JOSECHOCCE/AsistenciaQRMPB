import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
async function client(fetcher: ReturnType<typeof vi.fn>) {
  const context: Record<string, any> = { document: undefined, URL, URLSearchParams };
  runInNewContext(await readFile('public/access/access.js', 'utf8'), context);
  return context.SchoolAccess.createClient(fetcher);
}
describe('ST-02 real access client', () => {
  it('removes transient token fragments before requests and never accepts tokens from the query', async () => {
    const context: Record<string, any> = { document: undefined, URL, URLSearchParams };
    runInNewContext(await readFile('public/access/access.js', 'utf8'), context);
    const history = { replaceState: vi.fn() };
    const token = 't'.repeat(32);
    expect(context.SchoolAccess.readEntry({ location: { href: `https://school.example.test/access?flow=reset#token=${token}` }, history })).toEqual({ flow: 'reset', token });
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/access?flow=reset');
    expect(context.SchoolAccess.readEntry({ location: { href: `https://school.example.test/access?flow=reset&token=${token}` }, history }).token).toBe('');
  });
  it('sends tokens in the POST body and requires the expected status and Ack before success', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status: 'OK' })).mockResolvedValueOnce(Response.json({}));
    const api = await client(fetcher);
    expect((await api.acceptInvite('transient-token', 'SyntheticPassword2026!')).state).toBe('success');
    expect(fetcher.mock.calls[0][0]).toBe('/api/v1/invitations/accept');
    expect(JSON.parse(fetcher.mock.calls[0][1].body).token).toBe('transient-token');
    expect((await api.completeRecovery('transient-token', 'SyntheticPassword2026!')).state).toBe('unavailable');
  });
  it('never reports a recovery email sent when the service is unavailable or the response is unknown', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ error: {} }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ status: 'ACCEPTED' }, { status: 202 }));
    const api = await client(fetcher);
    expect((await api.requestRecovery('synthetic@example.test')).state).toBe('unavailable');
    expect((await api.requestRecovery('synthetic@example.test')).state).toBe('accepted');
  });
  it('refreshes canonical session after MFA and refuses an unverified response', async () => {
    const pending = { accountId: '00000000-0000-4000-8000-000000000001', roles: ['ADMIN'], mfaRequired: true, mfaVerified: false, expiresAt: '2099-01-01T00:00:00Z' };
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status: 'OK' })).mockResolvedValueOnce(Response.json(pending))
      .mockResolvedValueOnce(Response.json({ status: 'OK' })).mockResolvedValueOnce(Response.json({ ...pending, mfaVerified: true }));
    const api = await client(fetcher);
    expect((await api.verifyMfa('123456')).state).toBe('unavailable');
    expect((await api.verifyMfa('123456')).state).toBe('authenticated');
  });
  it('preserves expired, invalid, rate limited and offline recovery states', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ error: {} }, { status: 410 }))
      .mockResolvedValueOnce(Response.json({ error: {} }, { status: 422 }))
      .mockResolvedValueOnce(Response.json({ error: {} }, { status: 429, headers: { 'Retry-After': '30' } }))
      .mockRejectedValueOnce(new Error('offline'));
    const api = await client(fetcher);
    for (const state of ['expired', 'invalid', 'rate-limited', 'offline']) expect((await api.acceptInvite('t', 'p')).state).toBe(state);
  });
});
