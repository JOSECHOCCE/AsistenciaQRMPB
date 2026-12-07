import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGateHandlers } from '../../src/server/gate/gate_http.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PreviewExpiredError,
} from '../../src/server/contracts/errors.js';

const schoolId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const gatePointId = '00000000-0000-4000-8000-000000000003';
const shiftId = '00000000-0000-4000-8000-000000000004';
const gateDayId = '00000000-0000-4000-8000-000000000005';
const scanContextId = '00000000-0000-4000-8000-000000000006';
const previewId = '00000000-0000-4000-8000-000000000007';
const studentId = '00000000-0000-4000-8000-000000000008';
const idemKey = '00000000-0000-4000-8000-000000000009';
const opaqueQrToken = 'a1b2c3d4'.repeat(8);

describe('ST-12 unified gate authenticated HTTP boundary', () => {
  let gateService: any;
  let correctionService: any;
  let identify: any;
  let authorizeScanner: any;
  let runIdempotent: any;
  let handlers: ReturnType<typeof createGateHandlers>;

  beforeEach(() => {
    gateService = {
      getGateConsoleState: vi.fn().mockResolvedValue({
        schoolDay: '2026-03-02',
        isAdmin: true,
        gatePoints: [{ id: gatePointId, code: 'P1', name: 'Puerta Principal', active: true }],
        shifts: [
          {
            id: shiftId,
            name: 'Mañana',
            levelName: 'Primaria',
            isSchoolDay: true,
            dayType: 'REGULAR',
            dayReason: null,
            schedule: { openTime: '07:15:00', lateFrom: '08:00:00', closeTime: '08:45:00' },
            gateDay: {
              id: gateDayId,
              state: 'OPEN',
              qualityStatus: 'NORMAL',
              totalExpected: 120,
              openedAt: '2026-03-02T12:00:00.000Z',
              closedAt: null,
            },
          },
        ],
        activeContext: null,
        activePreview: null,
      }),
      createGateDay: vi.fn().mockResolvedValue({
        id: gateDayId,
        schoolId,
        schoolDay: '2026-03-02',
        shiftId,
        state: 'OPEN',
        qualityStatus: 'NORMAL',
        totalExpected: 120,
      }),
      closeGateDay: vi.fn().mockResolvedValue({
        gateDayId,
        state: 'CLOSED',
        totalExpected: 120,
        entriesCount: 117,
        noEntryCount: 3,
      }),
      createScanContext: vi.fn().mockResolvedValue({
        id: scanContextId,
        schoolId,
        actorId,
        context: 'GATE',
        gatePointId,
        gatePointName: 'Puerta Principal',
        gateDayId,
        shiftName: 'Mañana',
        schoolDay: '2026-03-02',
        deviceInfo: {},
        active: true,
        startedAt: '2026-03-02T12:15:00.000Z',
        endedAt: null,
      }),
      endScanContextOwned: vi.fn().mockResolvedValue({
        id: scanContextId,
        active: false,
        endedAt: '2026-03-02T13:45:00.000Z',
      }),
      previewQr: vi.fn().mockResolvedValue({
        id: previewId,
        context: 'GATE',
        targetId: gateDayId,
        student: {
          id: studentId,
          code: 'EST-2026-0001',
          displayName: 'Sintético, Registro',
          sectionLabel: '1.° Grado "A"',
          photoUrl: '/internal-legacy-url-must-be-rewritten',
        },
        observedAt: '2026-03-02T12:24:18.000Z',
        expiresAt: '2026-03-02T12:24:48.000Z',
        punctualityMode: 'AT_ARRIVAL',
        suggestedPunctuality: 'ON_TIME',
        version: 1,
      }),
      hasActiveStudentPhoto: vi.fn().mockResolvedValue(true),
      searchExpectedStudents: vi.fn().mockResolvedValue([
        {
          studentId,
          code: 'EST-2026-0001',
          displayName: 'Sintético, Registro',
          sectionLabel: '1.° Grado "A"',
          hasEntry: false,
        },
      ]),
      previewManual: vi.fn().mockResolvedValue({
        id: previewId,
        context: 'GATE',
        targetId: gateDayId,
        student: {
          id: studentId,
          code: 'EST-2026-0001',
          displayName: 'Sintético, Registro',
          sectionLabel: '1.° Grado "A"',
          photoUrl: null,
        },
        observedAt: '2026-03-02T12:26:10.000Z',
        expiresAt: '2026-03-02T12:26:40.000Z',
        punctualityMode: 'AT_ARRIVAL',
        suggestedPunctuality: 'ON_TIME',
        version: 1,
      }),
      getActivePreviewPrivatePhoto: vi.fn().mockResolvedValue({
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
        mimeType: 'image/jpeg',
      }),
      confirmGate: vi.fn().mockResolvedValue({
        id: '00000000-0000-4000-8000-000000000015',
        context: 'GATE',
        studentId,
        schoolDay: '2026-03-02',
        state: 'ENTRY',
        punctuality: 'ON_TIME',
        justification: 'NONE',
        recordedAt: '2026-03-02T12:24:21.000Z',
        effectiveArrivalAt: '2026-03-02T12:24:18.000Z',
        timeSource: 'SERVER_OBSERVED',
        version: 1,
      }),
      cancelPreview: vi.fn().mockResolvedValue({ status: 'OK' }),
      getGateDay: vi.fn().mockResolvedValue({
        id: gateDayId,
        schoolId,
        schoolDay: '2026-03-02',
        shiftId,
        state: 'CLOSED',
        qualityStatus: 'NORMAL',
        totalExpected: 1,
        totalExempt: 0,
        openedAt: '2026-03-02T12:00:00.000Z',
        closedAt: '2026-03-02T13:45:00.000Z',
        version: 2,
      }),
      getGateExpectedWithStatus: vi.fn().mockResolvedValue([
        {
          studentId,
          code: 'EST-2026-0001',
          displayName: 'Sintético, Registro',
          sectionLabel: '1.° Grado "A"',
          status: 'NO_ENTRY',
          punctuality: null,
          method: null,
          arrivalTime: null,
          exempt: false,
          exemptionReason: null,
        },
      ]),
      resolveStudentIdByCode: vi.fn().mockResolvedValue(studentId),
      assertAdminAccess: vi.fn().mockResolvedValue(undefined),
      assertGateOperational: vi.fn().mockResolvedValue(undefined),
      updateAttendanceChannels: vi.fn().mockResolvedValue({
        gateEnabled: true,
        classEnabled: false,
        version: 2,
      }),
    };

    correctionService = {
      requestCorrection: vi.fn().mockResolvedValue({
        id: '00000000-0000-4000-8000-000000000020',
        status: 'SUBMITTED',
        context: 'GATE',
        version: 1,
      }),
    };

    identify = vi.fn().mockResolvedValue({
      accountId: actorId,
      roles: ['CONTROL_STAFF'],
      mfaRequired: false,
      mfaVerified: false,
    });
    authorizeScanner = vi.fn().mockResolvedValue(undefined);
    runIdempotent = vi.fn(async (_ctx: any, work: () => Promise<any>) => work());

    handlers = createGateHandlers({
      identify,
      authorizeScanner,
      gateService: () => gateService,
      correctionService: () => correctionService,
      runIdempotent,
    });
  });

  function postJson(pathSuffix: string, body: unknown, extraHeaders: Record<string, string> = {}) {
    return new Request(`http://school.test/api/v1/gate${pathSuffix}?schoolId=${schoolId}`, {
      method: 'POST',
      headers: {
        cookie: 'school_session=opaque-session',
        origin: 'http://school.test',
        'content-type': 'application/json',
        'Idempotency-Key': idemKey,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });
  }

  it('context allows CONTROL_STAFF without MFA, enforces MFA when required for ADMIN, and rejects unauthorized roles', async () => {
    const ok = await handlers.context(
      new Request(`http://school.test/api/v1/gate/context?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('no-store');

    identify.mockResolvedValueOnce({ accountId: actorId, roles: ['ADMIN'], mfaRequired: true, mfaVerified: false });
    const mfaBlocked = await handlers.context(
      new Request(`http://school.test/api/v1/gate/context?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(mfaBlocked.status).toBe(403);

    authorizeScanner.mockRejectedValueOnce(new ForbiddenError());
    const roleBlocked = await handlers.context(
      new Request(`http://school.test/api/v1/gate/context?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(roleBlocked.status).toBe(403);
  });

  it('qrPreview accepts token ONLY in POST body, blocks token in URL, rewrites photoUrl safely, and preserves domain conflict codes', async () => {
    // Reject token in query string
    const urlLeakAttempt = await handlers.qrPreview(
      new Request(`http://school.test/api/v1/gate/qr-previews?schoolId=${schoolId}&token=${opaqueQrToken}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=opaque-session',
          origin: 'http://school.test',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ scanContextId, token: opaqueQrToken }),
      })
    );
    expect(urlLeakAttempt.status).toBe(422);

    // Valid POST
    const ok = await handlers.qrPreview(postJson('/qr-previews', { scanContextId, token: opaqueQrToken }));
    expect(ok.status).toBe(201);
    const body = await ok.json();
    expect(JSON.stringify(body)).not.toContain(opaqueQrToken);
    expect(body.photoAvailable).toBe(true);
    expect(body.student.photoUrl).toBe(`/api/v1/gate/previews/${previewId}/photo?schoolId=${schoolId}`);

    // Domain conflict code preserved (e.g. QR_REVOKED / WRONG_SHIFT / ALREADY_REGISTERED)
    gateService.previewQr.mockRejectedValueOnce(new ConflictError('Carnet revocado', 'QR_REVOKED'));
    const revoked = await handlers.qrPreview(postJson('/qr-previews', { scanContextId, token: opaqueQrToken }));
    expect(revoked.status).toBe(409);
    expect((await revoked.json()).error.code).toBe('QR_REVOKED');
  });

  it('confirm enforces Idempotency-Key + CSRF and maps PreviewExpiredError cleanly', async () => {
    const ok = await handlers.confirmPreview(postJson(`/previews/${previewId}/confirm`, {}));
    expect(ok.status).toBe(200);
    expect(gateService.confirmGate).toHaveBeenCalledWith(
      actorId,
      schoolId,
      { previewId },
      expect.objectContaining({ idempotencyKey: idemKey })
    );

    const csrfBlocked = await handlers.confirmPreview(
      postJson(`/previews/${previewId}/confirm`, {}, { origin: 'http://evil.test' })
    );
    expect(csrfBlocked.status).toBe(403);

    gateService.confirmGate.mockRejectedValueOnce(new PreviewExpiredError('Vista previa vencida'));
    const expired = await handlers.confirmPreview(postJson(`/previews/${previewId}/confirm`, {}));
    expect([409, 410]).toContain(expired.status);
  });

  it('previewPhoto streams private sanitized image only for active owned preview and blocks expired previews', async () => {
    const photoRes = await handlers.previewPhoto(
      new Request(`http://school.test/api/v1/gate/previews/${previewId}/photo?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(photoRes.status).toBe(200);
    expect(photoRes.headers.get('content-type')).toBe('image/jpeg');
    expect(photoRes.headers.get('cache-control')).toBe('private, no-store');
    expect(photoRes.headers.get('x-content-type-options')).toBe('nosniff');

    gateService.getActivePreviewPrivatePhoto.mockRejectedValueOnce(new NotFoundError('Preview expirado'));
    const expiredPhoto = await handlers.previewPhoto(
      new Request(`http://school.test/api/v1/gate/previews/${previewId}/photo?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(expiredPhoto.status).toBe(404);
  });

  it('entries returns consolidated roster status with metrics and exceptions enforces auditable reason >= 10 chars', async () => {
    const entriesRes = await handlers.entries(
      new Request(`http://school.test/api/v1/gate/entries?schoolId=${schoolId}&gateDayId=${gateDayId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(entriesRes.status).toBe(200);
    const entriesBody = await entriesRes.json();
    expect(entriesBody.metrics.noEntry).toBe(1);
    expect(entriesBody.items).toHaveLength(1);

    const shortExc = await handlers.createException(
      postJson('/exceptions', {
        gateDayId,
        studentCode: 'EST-2026-0001',
        declaredTime: '08:52',
        reason: 'corto',
      })
    );
    expect(shortExc.status).toBe(422);

    const okExc = await handlers.createException(
      postJson('/exceptions', {
        gateDayId,
        studentCode: 'EST-2026-0001',
        declaredTime: '08:52',
        reason: 'Cita médica acreditada con constancia física en portería',
      })
    );
    expect(okExc.status).toBe(201);
    expect(correctionService.requestCorrection).toHaveBeenCalledTimes(1);

    // DEC-20: block exceptions when gate channel is disabled
    gateService.assertGateOperational.mockRejectedValueOnce(
      new ConflictError('Control de puerta desactivado', 'GATE_CHANNEL_DISABLED')
    );
    const disabledExc = await handlers.createException(
      postJson('/exceptions', {
        gateDayId,
        studentCode: 'EST-2026-0001',
        declaredTime: '08:52',
        reason: 'Cita médica acreditada con constancia física en portería',
      })
    );
    expect(disabledExc.status).toBe(409);
    expect((await disabledExc.json()).error.code).toBe('GATE_CHANNEL_DISABLED');
  });

  it('registro directo tras el cierre usa la transacción idempotente y devuelve el ingreso, no una solicitud', async () => {
    const transaction = { query: vi.fn() };
    const entry = { id: studentId, gateDayId, punctuality: 'LATE' };
    gateService.recordClosedArrival = vi.fn().mockResolvedValue(entry);
    runIdempotent.mockImplementationOnce(async (_context: unknown, work: (tx: unknown) => Promise<unknown>) => work(transaction));
    const body = { gateDayId, gatePointId, studentCode: 'EST-2026-0001', declaredTime: '08:52', reason: 'Ingreso asentado en portería.' };
    const response = await handlers.recordClosedArrival(postJson('/closed-arrivals', body));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(entry);
    expect(runIdempotent).toHaveBeenCalledWith(expect.objectContaining({ operationName: 'gate.recordClosedArrival', atomic: true }), expect.any(Function));
    expect(gateService.recordClosedArrival).toHaveBeenCalledWith(expect.any(String), schoolId, body, transaction, expect.any(String));
    expect(correctionService.requestCorrection).not.toHaveBeenCalled();
  });

  it('updateChannels allows independent Gate/Classroom activation (DEC-20) and blocks non-ADMIN before idempotency reservation', async () => {
    const okToggle = await handlers.updateChannels(
      postJson('/channels', { gateEnabled: true, classEnabled: false, expectedVersion: 1 })
    );
    expect(okToggle.status).toBe(200);
    const body = await okToggle.json();
    expect(body.gateEnabled).toBe(true);
    expect(body.classEnabled).toBe(false);

    runIdempotent.mockClear();
    gateService.assertAdminAccess.mockRejectedValueOnce(new ForbiddenError());
    const staffDenied = await handlers.updateChannels(
      postJson('/channels', { gateEnabled: false, classEnabled: true })
    );
    expect(staffDenied.status).toBe(403);
    expect(runIdempotent).not.toHaveBeenCalled();
  });
});
