import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRosterDeletionHandlers } from '../../src/server/students/roster_deletion_http.js';
import { ForbiddenError } from '../../src/server/contracts/errors.js';

const school = '00000000-0000-4000-8000-000000000001';
const year = '00000000-0000-4000-8000-000000000002';
const actor = '00000000-0000-4000-8000-000000000003';
const key = '00000000-0000-4000-8000-000000000004';
const body = { academicYearId: year, yearName: '2025', reason: 'Retirar padrón de prueba', previewToken: 'signed-preview' };

describe('roster deletion HTTP boundary', () => {
  let service: any, identify: any, authorize: any, handlers: ReturnType<typeof createRosterDeletionHandlers>;
  const request = (method = 'GET', input?: unknown, extra: Record<string, string> = {}) => new Request(
    `http://school.test/api/v1/roster/deletion?schoolId=${school}${method === 'GET' ? '&academicYearId=' + year : ''}`,
    { method, headers: { cookie: 'school_session=opaque', origin: 'http://school.test', 'content-type': 'application/json', ...extra },
      ...(input ? { body: JSON.stringify(input) } : {}) },
  );
  beforeEach(() => {
    service = { preview: vi.fn().mockResolvedValue({ year: { id: year, name: '2025' }, counts: {}, previewToken: 'signed-preview' }), remove: vi.fn().mockResolvedValue({ id: year }) };
    identify = vi.fn().mockResolvedValue({ accountId: actor, mfaVerified: true });
    authorize = vi.fn().mockResolvedValue(undefined);
    handlers = createRosterDeletionHandlers({ identify, authorize, service: () => service });
  });
  it('permits only a verified administrator to preview, with no caching', async () => {
    expect((await handlers.GET(new Request(request().url))).status).toBe(401);
    identify.mockResolvedValueOnce({ accountId: actor, mfaVerified: false });
    expect((await handlers.GET(request())).status).toBe(403);
    authorize.mockRejectedValueOnce(new ForbiddenError());
    expect((await handlers.GET(request())).status).toBe(403);
    const response = await handlers.GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(service.preview).toHaveBeenCalledWith(actor, school, year);
  });
  it('rejects cross-origin writes, missing keys and invalid input before invoking the service', async () => {
    expect((await handlers.POST(request('POST', body, { origin: 'http://evil.test', 'Idempotency-Key': key }))).status).toBe(403);
    expect((await handlers.POST(request('POST', body))).status).toBe(422);
    expect((await handlers.POST(request('POST', { ...body, extra: true }, { 'Idempotency-Key': key }))).status).toBe(422);
    expect(service.remove).not.toHaveBeenCalled();
    const response = await handlers.POST(request('POST', body, { 'Idempotency-Key': key }));
    expect(response.status).toBe(200);
    expect(service.remove).toHaveBeenCalledWith(actor, school, year,
      { yearName: body.yearName, reason: body.reason, previewToken: body.previewToken }, expect.any(String),
      expect.objectContaining({ sessionToken: 'opaque', idempotencyKey: key, requestHash: expect.stringMatching(/^[a-f0-9]{64}$/) }));
  });
});
