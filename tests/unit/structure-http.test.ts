import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createStructureHandlers } from '../../src/server/structure/structure_http.js';
import type { StructureService } from '../../src/server/structure/structure_service.js';
import { AuthenticationError, ForbiddenError } from '../../src/server/contracts/errors.js';
import { SchoolConfigInputSchema, StructurePatchSchema, YearPatchSchema } from '../../src/server/contracts/dtos/structure.js';

it.each([
  [SchoolConfigInputSchema, { name: 'Colegio de prueba', supportContact: '', expectedVersion: 1 }],
  [YearPatchSchema, { name: 'Año de prueba', expectedVersion: 1 }],
  [StructurePatchSchema, { name: 'Sección C', expectedVersion: 1 }],
] as const)('accepts an ordinary configuration change without a typed reason', (schema, input) => {
  expect(schema.parse(input)).toEqual(input);
});

describe('ST03 HTTP request boundary', () => {
  const schoolId = randomUUID(), actorId = randomUUID();
  const identify = vi.fn(), authorize = vi.fn(), listStructure = vi.fn(), createStructure = vi.fn();
  const handlers = createStructureHandlers({ identify,authorize,service: () => ({ listStructure,createStructure } as unknown as StructureService) });
  const request = (method = 'GET', body?: unknown, headers: Record<string,string> = {}) => new Request(`http://localhost/api/v1/structure?schoolId=${schoolId}&kind=ROOM`, {
    method,headers: { cookie: 'school_session=signed-cookie',origin: 'http://localhost','content-type': 'application/json','Idempotency-Key': randomUUID(),...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  beforeEach(() => {
    vi.resetAllMocks();
    identify.mockResolvedValue({ accountId: actorId,roles: ['ADMIN'],mfaRequired: true,mfaVerified: true,expiresAt: '2099-01-01T00:00:00.000Z' });
    authorize.mockResolvedValue(undefined);
    listStructure.mockResolvedValue({ items: [],nextCursor: null });
    createStructure.mockResolvedValue({ id: randomUUID(),kind: 'ROOM',name: 'Synthetic room',parentId: null,version: 1 });
  });

  it('uses only the live cookie identity and reauthorizes the requested school', async () => {
    const response = await handlers.structure(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [],nextCursor: null });
    expect(identify).toHaveBeenCalledWith('signed-cookie');
    expect(authorize).toHaveBeenCalledWith(actorId,schoolId,false);
    expect(listStructure).toHaveBeenCalledWith(actorId,schoolId,expect.objectContaining({ kind: 'ROOM' }));
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rejects cross-origin writes before any service call', async () => {
    const response = await handlers.structure(request('POST',{ kind: 'ROOM',name: 'Synthetic room' },{ origin: 'https://untrusted.invalid' }));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('FORBIDDEN');
    expect(createStructure).not.toHaveBeenCalled();
  });

  it.each(['','not-a-uuid'])('rejects invalid idempotency key %s', async key => {
    const response = await handlers.structure(request('POST',{ kind: 'ROOM',name: 'Synthetic room' },{ 'Idempotency-Key': key }));
    expect(response.status).toBe(422);
    expect(createStructure).not.toHaveBeenCalled();
  });

  it('binds canonical body, method, path, school and actor to the transaction context', async () => {
    const response = await handlers.structure(request('POST',{ kind: 'ROOM',name: 'Synthetic room' }));
    expect(response.status).toBe(201);
    expect(createStructure).toHaveBeenCalledWith(actorId,schoolId,{ kind: 'ROOM',name: 'Synthetic room' },expect.any(String),expect.objectContaining({
      sessionToken: 'signed-cookie',requestHash: expect.stringMatching(/^[a-f0-9]{64}$/),operationName: 'structure.structure.post',httpStatus: 201,
    }));
  });

  it('returns session and authorization failures without exposing data', async () => {
    identify.mockRejectedValueOnce(new AuthenticationError());
    expect((await handlers.structure(request())).status).toBe(401);
    authorize.mockRejectedValueOnce(new ForbiddenError());
    expect((await handlers.structure(request())).status).toBe(403);
    expect(listStructure).not.toHaveBeenCalled();
  });

  it('requires administrative MFA before loading protected catalogs', async () => {
    identify.mockResolvedValueOnce({ accountId: actorId,roles: ['ADMIN'],mfaRequired: true,mfaVerified: false });
    expect((await handlers.structure(request())).status).toBe(403);
    expect(listStructure).not.toHaveBeenCalled();
  });

  it('keeps dependency failure distinct from an empty result and masks database details', async () => {
    listStructure.mockRejectedValueOnce(new Error('private SQL connection details'));
    const response = await handlers.structure(request());
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(JSON.stringify(body)).not.toContain('private SQL');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rejects duplicate context parameters rather than choosing an ambiguous school', async () => {
    const req = new Request(`http://localhost/api/v1/structure?schoolId=${schoolId}&schoolId=${randomUUID()}`, { headers: { cookie: 'school_session=signed-cookie' } });
    expect((await handlers.structure(req)).status).toBe(422);
    expect(listStructure).not.toHaveBeenCalled();
  });
});
