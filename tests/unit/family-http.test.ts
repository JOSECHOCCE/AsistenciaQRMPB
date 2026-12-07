import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { GET as getAccessPage } from '../../src/app/access/route.js';
import { createFamilyHandlers } from '../../src/server/families/family_http.js';
import { createAccessHandlers } from '../../src/server/auth/access_http.js';
import { ConflictError, ForbiddenError } from '../../src/server/contracts/errors.js';
import type { FamilyService } from '../../src/server/families/family_service.js';

const schoolId = randomUUID();
const adminId = randomUUID();
const studentId = randomUUID();
const guardianId = randomUUID();
const linkId = randomUUID();
const batchId = randomUUID();
const mockPdf = Buffer.from('%PDF-1.4\n%mock-secret-MPB-ABCD-EFGH-9K\n%%EOF', 'latin1');

function buildFamilyDeps(overrides?: { mfaVerified?: boolean; adminAllowed?: boolean }) {
  const mfaVerified = overrides?.mfaVerified ?? true;
  const adminAllowed = overrides?.adminAllowed ?? true;
  const persistedStore = new Map<string, unknown>();
  const transactionRevalidations = new Set<string>();

  const mockFamily = {
    getFamilyDirectory: vi.fn(async () => ({
      schoolDay: '2026-03-02',
      schoolName: 'I.E.P. María Parado de Bellido',
      academicYearName: '2026',
      mfaVerified,
      sections: [],
      students: [],
      guardians: [],
      links: [],
    })),
    registerManualGuardianWithLinks: vi.fn(async () => ({
      guardianId,
      linkedCount: 1,
      linkIds: [linkId],
    })),
    revokeGuardianLink: vi.fn(async () => ({
      id: linkId,
      schoolId,
      guardianId,
      studentId,
      relationship: 'Madre',
      isPrimaryContact: true,
      validFrom: '2026-03-02',
      validTo: null,
      status: 'REVOKED',
      revocationReason: 'Solicitud documentada en secretaría',
      version: 2,
      createdAt: '2026-03-02T12:00:00.000Z',
      updatedAt: '2026-03-02T12:05:00.000Z',
    })),
    editGuardianContact: vi.fn(async () => ({ status: 'OK', resourceId: guardianId })),
    revokeFamilyCode: vi.fn(async () => ({ status: 'OK', resourceId: linkId })),
    issueFamilyFlyers: vi.fn(async () => ({
      batch: { id: batchId, fileName: 'volantes-familiares.pdf' },
      generatedCount: 1,
      expiresAt: '2026-04-01T12:00:00.000Z',
      items: [{ studentId, studentCode: 'EST-2026-0101', codeHint: 'MPB-••••-9K' }],
      pdfBuffer: mockPdf,
    })),
    readFamilyFlyerBatch: vi.fn(async () => ({ fileName: 'volantes-familiares.pdf', pdfBuffer: mockPdf })),
    inspectGuardianImport: vi.fn(async () => ({ headers: ['Matrícula'] })),
    previewGuardianImport: vi.fn(async () => ({
      fileName: 'apoderados.csv',
      summary: { totalRows: 2, validLinks: 2, groupedGuardians: 1, siblingsDetected: 1, rejectedRows: 0 },
      rows: [],
      fingerprint: 'a'.repeat(64),
    })),
    commitGuardianImport: vi.fn(async () => ({
      status: 'COMMITTED',
      fileName: 'apoderados.csv',
      importedLinks: 2,
      createdGuardians: 1,
      updatedGuardians: 0,
      rejectedRows: 0,
    })),
  } as unknown as FamilyService;

  const handlers = createFamilyHandlers({
    identify: async (token) => {
      if (!token) {
        const { AuthenticationError } = await import('../../src/server/contracts/errors.js');
        throw new AuthenticationError();
      }
      return {
        accountId: adminId,
        roles: ['ADMIN'],
        mfaRequired: true,
        mfaVerified,
        expiresAt: '2099-01-01T00:00:00Z',
      };
    },
    authorizeAdmin: async () => {
      if (!adminAllowed) throw new ForbiddenError('Solo administradores');
    },
    familyService: () => mockFamily,
    runIdempotent: async (ctx, work) => {
      if (ctx.revalidateAccess) transactionRevalidations.add(ctx.operationName);
      const key = `${ctx.actorId}:${ctx.operationName}:${ctx.idempotencyKey}`;
      if (persistedStore.has(key)) return persistedStore.get(key) as never;
      const result = await work();
      persistedStore.set(key, result);
      return result;
    },
  });

  return { handlers, mockFamily, persistedStore, transactionRevalidations };
}

describe('ST-10 Family HTTP boundary & /access/family-code (DEC-23)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the configured public origin for flyers behind a proxy', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://school.example');
    vi.stubEnv('FAMILY_FLYER_QR_ORIGIN', undefined);
    const { handlers, mockFamily } = buildFamilyDeps();
    const response = await handlers.issueFlyers(new Request(`http://localhost:3000/api/v1/families/flyers?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { cookie: 'school_session=tok', origin: 'https://school.example', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ mode: 'PENDING_ONLY' }),
    }));
    expect(response.status).toBe(201);
    expect(mockFamily.issueFamilyFlyers).toHaveBeenCalledWith(adminId, schoolId, { mode: 'PENDING_ONLY' }, 'https://school.example', expect.any(String), undefined);
  });

  it('uses the configured scanner-compatible origin for new family QR codes', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://school.example');
    vi.stubEnv('FAMILY_FLYER_QR_ORIGIN', 'https://families.example/');
    const { handlers, mockFamily } = buildFamilyDeps();
    const response = await handlers.issueFlyers(new Request(`http://localhost:3000/api/v1/families/flyers?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { cookie: 'school_session=tok', origin: 'https://school.example', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ mode: 'PENDING_ONLY' }),
    }));
    expect(response.status).toBe(201);
    expect(mockFamily.issueFamilyFlyers).toHaveBeenCalledWith(adminId, schoolId, { mode: 'PENDING_ONLY' }, 'https://families.example', expect.any(String), undefined);
  });

  it('redirects the alternate family QR to the canonical form and lets the browser retain the fragment', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://school.example');
    vi.stubEnv('FAMILY_FLYER_QR_ORIGIN', 'https://families.example');
    const response = await getAccessPage(new Request('http://localhost:3000/access?flow=family&ref=flyer', {
      headers: { host: 'families.example' },
    }));
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://school.example/access?flow=family');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it.each([
    { flow: 'family', host: 'school.example' },
    { flow: 'invitation', host: 'families.example' },
    { flow: 'reset', host: 'families.example' },
  ])('still serves the access page for $flow on $host', async ({ flow, host }) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://school.example');
    vi.stubEnv('FAMILY_FLYER_QR_ORIGIN', 'https://families.example');
    const response = await getAccessPage(new Request(`http://localhost:3000/access?flow=${flow}`, { headers: { host } }));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  });

  it('fails before issuance when the configured production QR origin is unusable', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://school.example');
    vi.stubEnv('FAMILY_FLYER_QR_ORIGIN', 'https://localhost:3000');
    const { handlers, mockFamily } = buildFamilyDeps();
    const response = await handlers.issueFlyers(new Request(`http://localhost:3000/api/v1/families/flyers?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { cookie: 'school_session=tok', origin: 'https://school.example', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ mode: 'PENDING_ONLY' }),
    }));
    expect(response.status).toBe(503);
    expect(mockFamily.issueFamilyFlyers).not.toHaveBeenCalled();
  });

  it('does not issue production flyers with a localhost public URL', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://localhost:3000');
    const { handlers, mockFamily } = buildFamilyDeps();
    const response = await handlers.issueFlyers(new Request(`http://localhost:3000/api/v1/families/flyers?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { cookie: 'school_session=tok', origin: 'https://localhost:3000', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ mode: 'PENDING_ONLY' }),
    }));
    expect(response.status).toBe(503);
    expect(mockFamily.issueFamilyFlyers).not.toHaveBeenCalled();
  });

  it.each([
    { appUrl: undefined, origin: 'http://localhost:3000' },
    { appUrl: 'http://school.example', origin: 'http://school.example' },
    { appUrl: 'https://user:pass@school.example', origin: 'https://school.example' },
    { appUrl: 'https://school.example/path', origin: 'https://school.example' },
  ])('rejects an unsafe production flyer origin ($appUrl)', async ({ appUrl, origin }) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', appUrl);
    const { handlers, mockFamily } = buildFamilyDeps();
    const response = await handlers.issueFlyers(new Request(`http://localhost:3000/api/v1/families/flyers?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { cookie: 'school_session=tok', origin, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ mode: 'PENDING_ONLY' }),
    }));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(mockFamily.issueFamilyFlyers).not.toHaveBeenCalled();
  });
  it('blocks anonymous (401) and non-admin (403) callers on GET /api/v1/families', async () => {
    const { handlers } = buildFamilyDeps({ adminAllowed: false });
    const anon = await handlers.list(new Request(`http://localhost:3000/api/v1/families?schoolId=${schoolId}`));
    expect(anon.status).toBe(401);

    const forbidden = await handlers.list(
      new Request(`http://localhost:3000/api/v1/families?schoolId=${schoolId}`, {
        headers: { cookie: 'school_session=tok' },
      })
    );
    expect(forbidden.status).toBe(403);
  });

  it('requires CSRF Origin, Idempotency-Key and MFA verified on admin mutations', async () => {
    const noMfa = buildFamilyDeps({ mfaVerified: false });
    const mfaBlocked = await noMfa.handlers.createManualLinks(
      new Request(`http://localhost:3000/api/v1/families/links?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=tok',
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({
          givenNames: 'Carmen',
          familyNames: 'Rojas',
          relationship: 'Madre',
          phone: '+51 987 412 309',
          studentIds: [studentId],
        }),
      })
    );
    expect(mfaBlocked.status).toBe(403);

    const { handlers } = buildFamilyDeps();
    const noOrigin = await handlers.issueFlyers(
      new Request(`http://localhost:3000/api/v1/families/flyers?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=tok',
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ mode: 'PENDING_ONLY' }),
      })
    );
    expect(noOrigin.status).toBe(403);

    const noIdem = await handlers.revokeLink(
      new Request(`http://localhost:3000/api/v1/families/links/${linkId}/revoke?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=tok',
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: 1, reason: 'Motivo suficientemente largo' }),
      })
    );
    expect(noIdem.status).toBe(422);
  });

  it('returns the original PDF on flyer retry and keeps PDF and raw codes out of idempotency records', async () => {
    const { handlers, mockFamily, persistedStore, transactionRevalidations } = buildFamilyDeps();
    const idem = randomUUID();
    const init = {
      method: 'POST',
      headers: {
        cookie: 'school_session=tok',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        'idempotency-key': idem,
      },
      body: JSON.stringify({ mode: 'PENDING_ONLY' }),
    };

    const first = await handlers.issueFlyers(
      new Request(`http://localhost:3000/api/v1/families/flyers?schoolId=${schoolId}`, init)
    );
    expect(first.status).toBe(201);
    expect(mockFamily.issueFamilyFlyers).toHaveBeenCalledWith(adminId, schoolId, { mode: 'PENDING_ONLY' }, 'http://localhost:3000', expect.any(String), undefined);
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    expect(first.headers.get('vary')).toBe('Cookie');
    expect(first.headers.get('x-content-type-options')).toBe('nosniff');
    expect(first.headers.get('referrer-policy')).toBe('no-referrer');

    const body1 = await first.json();
    expect(body1.replayed).toBe(false);
    expect(typeof body1.pdfBase64).toBe('string');
    expect(Buffer.from(body1.pdfBase64, 'base64').toString('latin1')).toContain('%PDF-1.4');

    const persistedRaw = JSON.stringify(Array.from(persistedStore.values()));
    expect(persistedRaw).not.toContain('pdfBase64');
    expect(persistedRaw).not.toContain('MPB-ABCD-EFGH-9K');

    const replay = await handlers.issueFlyers(
      new Request(`http://localhost:3000/api/v1/families/flyers?schoolId=${schoolId}`, init)
    );
    expect(replay.status).toBe(201);
    const body2 = await replay.json();
    expect(body2.replayed).toBe(true);
    expect(body2.pdfBase64).toBe(body1.pdfBase64);
    expect(body2.batch.id).toBe(batchId);
    expect(transactionRevalidations.has('families.issueFlyers')).toBe(true);
  });

  it('requires verified administration for batch PDF downloads and returns a private attachment', async () => {
    const url = 'http://localhost:3000/api/v1/families/flyers/' + batchId + '/pdf?schoolId=' + schoolId;
    const init = { headers: { cookie: 'school_session=tok' } };
    const { handlers } = buildFamilyDeps();
    const response = await handlers.downloadFlyerBatch(new Request(url, init));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="volantes-familiares.pdf"');
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(mockPdf);

    const unverified = buildFamilyDeps({ mfaVerified: false });
    expect((await unverified.handlers.downloadFlyerBatch(new Request(url, init))).status).toBe(403);
    const otherRole = buildFamilyDeps({ adminAllowed: false });
    expect((await otherRole.handlers.downloadFlyerBatch(new Request(url, init))).status).toBe(403);
  });

  it('returns a saved family ZIP as a private attachment', async () => {
    const { handlers, mockFamily: service } = buildFamilyDeps();
    const archive = Buffer.from('504b030400', 'hex');
    vi.mocked(service.readFamilyFlyerBatch).mockResolvedValueOnce({
      fileName: 'volantes-familiares-colegio.zip', pdfBuffer: archive,
    });
    const response = await handlers.downloadFlyerBatch(new Request(
      'http://localhost:3000/api/v1/families/flyers/' + batchId + '/pdf?schoolId=' + schoolId,
      { headers: { cookie: 'school_session=tok' } },
    ));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(archive);
  });

  it('enforces origin, rate-limit and conflict semantics on POST /api/v1/access/family-code', async () => {
    let rateRetry = 0;
    let shouldConflict = false;
    const access = createAccessHandlers({
      service: () =>
        ({
          acceptInvite: vi.fn(),
          completeRecovery: vi.fn(),
          getMe: vi.fn(),
          setupMfa: vi.fn(),
        }) as never,
      familyService: () => ({
        redeemFamilyCode: vi.fn(async () => {
          if (shouldConflict) throw new ConflictError('Código usado');
          return { status: 'OK' as const, resourceId: linkId };
        }),
      }),
      allowAttempt: async () => rateRetry,
    });

    const payload = {
      code: 'MPB-2345-6789-AB',
      givenNames: 'Carmen',
      familyNames: 'Rojas Quispe',
      relationship: 'Madre',
      phone: '+51 987 412 309',
      email: 'carmen.rojas@ejemplo.pe',
      password: 'ClaveFamiliarSegura2026!',
    };

    const okRes = await access.redeemFamilyCode(
      new Request('http://localhost:3000/api/v1/access/family-code', {
        method: 'POST',
        headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ status: 'OK', resourceId: linkId });

    shouldConflict = true;
    const conflictRes = await access.redeemFamilyCode(
      new Request('http://localhost:3000/api/v1/access/family-code', {
        method: 'POST',
        headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    );
    expect(conflictRes.status).toBe(409);

    rateRetry = 45;
    const limitedRes = await access.redeemFamilyCode(
      new Request('http://localhost:3000/api/v1/access/family-code', {
        method: 'POST',
        headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    );
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get('retry-after')).toBe('45');
  });

  it('requires MFA on editing contacts and revoking codes, and replays a successful revocation', async () => {
    const blocked = buildFamilyDeps({ mfaVerified: false });
    const request = (path: string, method: string, body: object, key = randomUUID()) => new Request(
      `http://localhost:3000/api/v1/families/${path}?schoolId=${schoolId}`,
      {
        method, body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', cookie: 'school_session=tok', 'idempotency-key': key },
      }
    );
    const edit = { expectedVersion: 1, phone: '900123456', verified: true, reason: 'Verificación presencial' };
    const revoke = { reason: 'Volante reportado extraviado' };
    const contact = `guardians/${guardianId}/contact`;
    const code = `codes/${linkId}/revoke`;
    expect((await blocked.handlers.editContact(request(contact, 'PATCH', edit))).status).toBe(403);
    expect((await blocked.handlers.revokeCode(request(code, 'POST', revoke))).status).toBe(403);

    const { handlers, mockFamily, transactionRevalidations } = buildFamilyDeps();
    expect((await handlers.editContact(request(contact, 'PATCH', { ...edit, verified: false }))).status).toBe(422);
    expect((await handlers.editContact(request(contact, 'PATCH', edit))).status).toBe(200);
    const key = randomUUID();
    expect((await handlers.revokeCode(request(code, 'POST', revoke, key))).status).toBe(200);
    expect((await handlers.revokeCode(request(code, 'POST', revoke, key))).status).toBe(200);
    expect(mockFamily.revokeFamilyCode).toHaveBeenCalledTimes(1);
    expect((await handlers.revokeLink(request(`links/${linkId}/revoke`, 'POST', { expectedVersion: 1, ...revoke }))).status).toBe(200);
    expect(transactionRevalidations).toEqual(new Set(['families.editContact', 'families.revokeCode', 'families.revokeLink']));
  });

  it.each([
    ['createManualLinks', 'links'],
    ['inspectImport', 'imports/inspect'],
    ['previewImport', 'imports/preview'],
    ['commitImport', 'imports/commit'],
  ] as const)('requires a family flyer instead of %s, including stale retries', async (handler, path) => {
    const { handlers, mockFamily, persistedStore, transactionRevalidations } = buildFamilyDeps();
    const key = randomUUID();
    const priorResult = { status: 'OK', resourceId: linkId };
    const priorManualKey = `${adminId}:families.createManualLinks:${key}`;
    const priorImportKey = `${adminId}:families.commitImport:${key}`;
    persistedStore.set(priorManualKey, priorResult);
    persistedStore.set(priorImportKey, priorResult);

    const manualBody = { givenNames: 'Ana', familyNames: 'Prueba', relationship: 'Madre', phone: '987412309', studentIds: [studentId] };
    const importBody = { fileName: 'familias.csv', fileBase64: 'YWJjZA==' };
    const request = new Request(`http://localhost:3000/api/v1/families/${path}?schoolId=${schoolId}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
        cookie: 'school_session=tok',
        'idempotency-key': key,
      },
      body: JSON.stringify(handler === 'createManualLinks' ? manualBody : {
        ...importBody,
        ...(handler === 'commitImport' ? { previewToken: 'previous-preview' } : {}),
      }),
    });
    const response = await handlers[handler](request);

    expect(response.status).toBe(410);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'FAMILY_FLYER_REQUIRED' } });
    expect(request.bodyUsed).toBe(false);
    expect(mockFamily.registerManualGuardianWithLinks).not.toHaveBeenCalled();
    expect(mockFamily.inspectGuardianImport).not.toHaveBeenCalled();
    expect(mockFamily.previewGuardianImport).not.toHaveBeenCalled();
    expect(mockFamily.commitGuardianImport).not.toHaveBeenCalled();
    expect(transactionRevalidations.size).toBe(0);
    expect([...persistedStore]).toEqual([[priorManualKey, priorResult], [priorImportKey, priorResult]]);
  });
});
