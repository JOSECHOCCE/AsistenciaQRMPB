import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createCalendarHandlers } from '../../src/server/structure/calendar_http.js';

const school = randomUUID(), actor = randomUUID();
const session = { accountId: actor, roles: ['ADMIN' as const], mfaRequired: true, mfaVerified: true, expiresAt: '2099-01-01T00:00:00Z' };
function setup() {
  const preview = vi.fn().mockResolvedValue({ id: randomUUID(), state: 'PREVIEW' });
  const commit = vi.fn().mockResolvedValue({ status: 'OK', revision: 1 });
  const read = vi.fn().mockResolvedValue({ revision: 0 });
  const authorize = vi.fn();
  const identify = vi.fn().mockResolvedValue(session);
  const handlers = createCalendarHandlers({ identify, authorize, service: () => ({ preview, commit, read } as any) });
  const request = (body: unknown, extra = {}) => new Request(`http://localhost/api/v1/calendar/reconciliation-preview?schoolId=${school}`, { method: 'POST', headers: { cookie: 'school_session=verified', origin: 'http://localhost', 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...extra }, body: JSON.stringify(body) });
  return { handlers, preview, commit, read, identify, authorize, request };
}
describe('ST04 authenticated boundary', () => {
  it('binds session, school, canonical body and idempotency without a human reason', async () => {
    const { handlers, request, preview, authorize } = setup();
    const body = { kind: 'DATE', date: '2026-11-09', scopeType: 'SCHOOL', isSchoolDay: false, expectedRevision: 0 };
    const response = await handlers.preview(request(body));
    expect(response.status).toBe(201);
    expect(authorize).toHaveBeenCalledWith(actor, school);
    expect(preview).toHaveBeenCalledWith(actor, school, body, expect.any(String), expect.objectContaining({ sessionToken: 'verified', requestHash: expect.stringMatching(/^[a-f0-9]{64}$/) }));
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
  it('rejects unsafe origin, missing key, removed options and duplicate query before service writes', async () => {
    const { handlers, request, preview } = setup();
    const body = { kind: 'DATE', date: '2026-11-09', scopeType: 'SCHOOL', isSchoolDay: false, expectedRevision: 0 };
    expect((await handlers.preview(request(body, { origin: 'https://untrusted.invalid' }))).status).toBe(403);
    expect((await handlers.preview(request(body, { 'Idempotency-Key': '' }))).status).toBe(422);
    expect((await handlers.preview(request({ ...body, reason: 'Invented user reason' }))).status).toBe(422);
    expect((await handlers.preview(request({ ...body, scopeType: 'SECTION' }))).status).toBe(422);
    const duplicate = request(body);
    expect((await handlers.preview(new Request(`${duplicate.url}&schoolId=${school}`, duplicate))).status).toBe(422);
    expect(preview).not.toHaveBeenCalled();
  });
  it('requires an authenticated school administrator with MFA before reading or writing', async () => {
    const { handlers, identify, authorize, request, read, preview } = setup();
    identify.mockResolvedValueOnce({ ...session, mfaVerified: false });
    expect((await handlers.calendar(new Request(`http://localhost/api/v1/calendar?schoolId=${school}`, { headers: { cookie: 'school_session=verified' } }))).status).toBe(403);
    identify.mockResolvedValueOnce({ ...session, roles: ['TEACHER'] });
    expect((await handlers.preview(request({}))).status).toBe(403);
    expect(authorize).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled(); expect(preview).not.toHaveBeenCalled();
  });
  it('validates month and schedule ordering and accepts only an explicit confirmed proposal', async () => {
    const { handlers, request, read, preview, commit } = setup();
    expect((await handlers.calendar(new Request(`http://localhost/api/v1/calendar?schoolId=${school}&month=2026-13`, { headers: { cookie: 'school_session=verified' } }))).status).toBe(422);
    expect((await handlers.preview(request({ kind: 'SCHEDULE', shiftId: randomUUID(), effectiveFrom: '2026-11-09', openTime: '09:00', lateFrom: '08:00', closeTime: '10:00', expectedRevision: 0 }))).status).toBe(422);
    const body = { proposalId: randomUUID(), expectedRevision: 0, confirmed: true };
    expect((await handlers.commit(request({ ...body, confirmed: false }))).status).toBe(422);
    expect(commit).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled(); expect(preview).not.toHaveBeenCalled();
    expect((await handlers.commit(request(body))).status).toBe(200);
    expect(commit).toHaveBeenCalledWith(actor, school, body, expect.any(String), expect.objectContaining({ operationName: 'calendar.commit', httpStatus: 200 }));
  });
});
