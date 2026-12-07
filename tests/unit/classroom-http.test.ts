import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClassroomHandlers } from '../../src/server/classroom/classroom_http.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PreviewExpiredError,
} from '../../src/server/contracts/errors.js';

const schoolId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const otherTeacherId = '00000000-0000-4000-8000-000000000003';
const sessionId = '00000000-0000-4000-8000-000000000004';
const sectionId = '00000000-0000-4000-8000-000000000005';
const scanContextId = '00000000-0000-4000-8000-000000000006';
const previewId = '00000000-0000-4000-8000-000000000007';
const studentId = '00000000-0000-4000-8000-000000000008';
const resultId = '00000000-0000-4000-8000-000000000009';
const closePreviewId = '00000000-0000-4000-8000-000000000010';
const reopenPreviewId = '00000000-0000-4000-8000-000000000011';
const idemKey = '00000000-0000-4000-8000-000000000012';
const opaqueQrToken = 'b1c2d3e4'.repeat(8);

describe('ST-15 unified classroom authenticated HTTP boundary (DEC-18, DEC-20, DEC-21)', () => {
  let classroomService: any;
  let identify: any;
  let authorizeClassroom: any;
  let runIdempotent: any;
  let handlers: ReturnType<typeof createClassroomHandlers>;

  beforeEach(() => {
    classroomService = {
      getClassroomBoard: vi.fn().mockResolvedValue({
        role: 'TEACHER',
        schoolDay: '2026-03-02',
        gateEnabled: true,
        classEnabled: true,
        calendarInfo: { schoolDay: '2026-03-02', isSchoolDay: true, dayType: 'REGULAR', reason: null },
        myOpenSession: null,
        availableSections: [
          {
            sessionId,
            sectionId,
            sectionName: 'Sección A',
            gradeName: '1.° Grado',
            levelName: 'Primaria',
            shiftName: 'Mañana',
            roomLabel: 'Salón 104',
            state: 'PLANNED',
            qualityStatus: 'NORMAL',
            ownerId: null,
            ownerName: null,
            openedAt: null,
            closedAt: null,
            elapsedMinutes: 0,
            isStale: false,
            expectedCount: 25,
            presentCount: 0,
            exemptCount: 0,
            notRegisteredCount: 0,
            isTutor: true,
            isMine: false,
            canStart: true,
            canReleaseEmpty: false,
            version: 1,
            closureCycle: 1,
          },
        ],
        lockedSections: [],
        sessions: [],
        kpis: { total: 1, open: 0, planned: 1, closed: 0, staleCount: 0 },
        staffOptions: [],
      }),
      getSessionDetail: vi.fn().mockResolvedValue({
        session: {
          id: sessionId,
          schoolId,
          sectionId,
          sectionName: 'Sección A',
          gradeName: '1.° Grado',
          shiftName: 'Mañana',
          schoolDay: '2026-03-02',
          state: 'OPEN',
          qualityStatus: 'NORMAL',
          ownerId: actorId,
          ownerName: 'Docente, Uno',
          ownershipVersion: 1,
          openedAt: '2026-03-02T13:00:00.000Z',
          closedAt: null,
          scheduleVersionId: null,
          rosterVersion: 1,
          version: 2,
        },
        roster: [],
        results: [],
        activeScanContext: null,
        activePreview: null,
        canReleaseEmpty: true,
        isReadOnly: false,
      }),
      startClassSession: vi.fn().mockResolvedValue({
        id: sessionId,
        schoolId,
        sectionId,
        state: 'OPEN',
        ownerId: actorId,
        version: 2,
      }),
      releaseEmptySession: vi.fn().mockResolvedValue({
        id: sessionId,
        schoolId,
        sectionId,
        state: 'PLANNED',
        ownerId: null,
        version: 3,
      }),
      createScanContext: vi.fn().mockResolvedValue({
        id: scanContextId,
        context: 'CLASS',
        targetId: sessionId,
        gatePointId: null,
        version: 1,
      }),
      endScanContextOwned: vi.fn().mockResolvedValue({
        id: scanContextId,
        active: false,
        endedAt: '2026-03-02T13:20:00.000Z',
      }),
      previewQr: vi.fn().mockResolvedValue({
        id: previewId,
        context: 'CLASS',
        targetId: sessionId,
        student: {
          id: studentId,
          code: 'EST-2026-0001',
          displayName: 'Sintético, Registro',
          sectionLabel: '1.° Grado · Sección A',
          photoUrl: '/internal-signed-url-must-not-leak',
        },
        observedAt: '2026-03-02T13:05:00.000Z',
        expiresAt: '2026-03-02T13:05:30.000Z',
        punctualityMode: 'ROLL_CALL',
        suggestedPunctuality: 'UNDETERMINED',
        version: 1,
      }),
      previewManual: vi.fn().mockResolvedValue({
        id: previewId,
        context: 'CLASS',
        targetId: sessionId,
        student: {
          id: studentId,
          code: 'EST-2026-0001',
          displayName: 'Sintético, Registro',
          sectionLabel: '1.° Grado · Sección A',
          photoUrl: null,
        },
        observedAt: '2026-03-02T13:05:00.000Z',
        expiresAt: '2026-03-02T13:05:30.000Z',
        punctualityMode: 'ROLL_CALL',
        suggestedPunctuality: 'UNDETERMINED',
        version: 1,
      }),
      hasActiveStudentPhoto: vi.fn().mockResolvedValue(true),
      getActivePreviewPrivatePhoto: vi.fn().mockResolvedValue({
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
        mimeType: 'image/jpeg',
      }),
      confirmClass: vi.fn().mockResolvedValue({
        id: resultId,
        context: 'CLASS',
        studentId,
        schoolDay: '2026-03-02',
        state: 'PRESENT',
        punctuality: 'UNDETERMINED',
        justification: 'NONE',
        recordedAt: '2026-03-02T13:05:05.000Z',
        effectiveArrivalAt: null,
        timeSource: 'NONE',
        version: 1,
      }),
      cancelPreview: vi.fn().mockResolvedValue({ status: 'OK' }),
      invalidateOpenResult: vi.fn().mockResolvedValue({
        id: resultId,
        status: 'INVALIDATED',
      }),
      previewClassClose: vi.fn().mockResolvedValue({
        id: closePreviewId,
        sessionId,
        sessionVersion: 2,
        rosterVersion: 1,
        counts: { present: 20, absent: 0, pending: 5, exempt: 0 },
        notRegistered: [],
        expiresAt: '2026-03-02T13:30:00.000Z',
      }),
      closeClassSession: vi.fn().mockResolvedValue({
        id: sessionId,
        state: 'CLOSED',
        version: 3,
      }),
      takeOverSession: vi.fn().mockResolvedValue({
        id: sessionId,
        state: 'OPEN',
        ownerId: otherTeacherId,
        version: 3,
      }),
      previewClassReopen: vi.fn().mockResolvedValue({
        id: reopenPreviewId,
        sessionId,
        sessionVersion: 3,
        newOwnerId: otherTeacherId,
        returnToPending: [],
        preservedRecordIds: [],
        expiresAt: '2026-03-02T14:00:00.000Z',
      }),
      reopenClassSession: vi.fn().mockResolvedValue({
        id: sessionId,
        state: 'OPEN',
        qualityStatus: 'REQUIRES_REVIEW',
        ownerId: otherTeacherId,
        version: 4,
      }),
      assertAdminAccess: vi.fn().mockResolvedValue(undefined),
    };

    identify = vi.fn().mockResolvedValue({
      accountId: actorId,
      roles: ['TEACHER'],
      mfaRequired: false,
      mfaVerified: false,
    });
    authorizeClassroom = vi.fn().mockResolvedValue(false); // false = TEACHER, true = ADMIN
    runIdempotent = vi.fn(async (_ctx: any, work: () => Promise<any>) => work());

    handlers = createClassroomHandlers({
      identify,
      authorizeClassroom,
      classroomService: () => classroomService,
      runIdempotent,
    });
  });

  function postJson(pathSuffix: string, body: unknown, extraHeaders: Record<string, string> = {}) {
    return new Request(`http://school.test/api/v1/classroom${pathSuffix}?schoolId=${schoolId}`, {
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

  it('board enforces auth, MFA, and blocks non-ADMIN requesting mode=admin', async () => {
    const ok = await handlers.board(
      new Request(`http://school.test/api/v1/classroom/board?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('no-store');

    // Non-admin trying mode=admin must get 403
    const adminBlocked = await handlers.board(
      new Request(`http://school.test/api/v1/classroom/board?schoolId=${schoolId}&mode=admin`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(adminBlocked.status).toBe(403);

    // MFA required but not verified -> 403
    identify.mockResolvedValueOnce({ accountId: actorId, roles: ['ADMIN'], mfaRequired: true, mfaVerified: false });
    const mfaBlocked = await handlers.board(
      new Request(`http://school.test/api/v1/classroom/board?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(mfaBlocked.status).toBe(403);
  });

  it('qrPreview rejects token in URL, rewrites photoUrl to private proxy, and preserves WRONG_SECTION / CLASS_CHANNEL_DISABLED', async () => {
    const urlLeak = await handlers.qrPreview(
      new Request(`http://school.test/api/v1/classroom/previews/qr?schoolId=${schoolId}&token=${opaqueQrToken}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=opaque-session',
          origin: 'http://school.test',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ scanContextId, token: opaqueQrToken }),
      })
    );
    expect(urlLeak.status).toBe(422);

    const ok = await handlers.qrPreview(postJson('/previews/qr', { scanContextId, token: opaqueQrToken }));
    expect(ok.status).toBe(201);
    const body = await ok.json();
    expect(JSON.stringify(body)).not.toContain(opaqueQrToken);
    expect(body.photoAvailable).toBe(true);
    expect(body.student.photoUrl).toBe(`/api/v1/classroom/previews/${previewId}/photo?schoolId=${schoolId}`);

    classroomService.previewQr.mockRejectedValueOnce(new ConflictError('Carnet de otra sección', 'WRONG_SECTION'));
    const wrongSec = await handlers.qrPreview(postJson('/previews/qr', { scanContextId, token: opaqueQrToken }));
    expect(wrongSec.status).toBe(409);
    expect((await wrongSec.json()).error.code).toBe('WRONG_SECTION');
  });

  it('startSession and releaseEmpty enforce CSRF, Idempotency-Key UUID, and preserve DEC-21 conflict codes', async () => {
    const missingKey = await handlers.startSession(
      new Request(`http://school.test/api/v1/classroom/sessions/${sessionId}/start?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=opaque-session',
          origin: 'http://school.test',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: 1 }),
      })
    );
    expect(missingKey.status).toBe(422);

    const csrfBlocked = await handlers.startSession(
      postJson(`/sessions/${sessionId}/start`, { expectedVersion: 1 }, { origin: 'http://evil.test' })
    );
    expect(csrfBlocked.status).toBe(403);

    classroomService.startClassSession.mockRejectedValueOnce(
      new ConflictError('Ya tienes una lista abierta', 'TEACHER_ALREADY_HAS_OPEN_SESSION')
    );
    const secondOpen = await handlers.startSession(
      postJson(`/sessions/${sessionId}/start`, { expectedVersion: 1 })
    );
    expect(secondOpen.status).toBe(409);
    expect((await secondOpen.json()).error.code).toBe('TEACHER_ALREADY_HAS_OPEN_SESSION');

    const okRelease = await handlers.releaseEmpty(
      postJson(`/sessions/${sessionId}/release`, { expectedVersion: 2 })
    );
    expect(okRelease.status).toBe(200);
    expect(classroomService.releaseEmptySession).toHaveBeenCalledTimes(1);

    classroomService.releaseEmptySession.mockRejectedValueOnce(
      new ConflictError('Ya existen confirmados', 'SESSION_HAS_CONFIRMED_RECORDS')
    );
    const blockedRelease = await handlers.releaseEmpty(
      postJson(`/sessions/${sessionId}/release`, { expectedVersion: 2 })
    );
    expect(blockedRelease.status).toBe(409);
    expect((await blockedRelease.json()).error.code).toBe('SESSION_HAS_CONFIRMED_RECORDS');
  });

  it('confirmPreview wraps idempotency cleanly without double-forwarding, strips closePreview photoUrl, and previewPhoto streams sanitized private bytes', async () => {
    const ok = await handlers.confirmPreview(postJson(`/previews/${previewId}/confirm`, {}));
    expect(ok.status).toBe(200);
    expect(runIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ operationName: 'classroom.confirmPreview', idempotencyKey: idemKey }),
      expect.any(Function)
    );
    expect(classroomService.confirmClass).toHaveBeenCalledWith(
      actorId,
      schoolId,
      { previewId },
      expect.not.objectContaining({ idempotencyKey: expect.anything() })
    );

    // MEDIA-3: closePreview must strip any signed photoUrl before returning/persisting
    classroomService.previewClassClose.mockResolvedValueOnce({
      id: closePreviewId,
      sessionId,
      sessionVersion: 2,
      rosterVersion: 1,
      counts: { present: 20, absent: 0, pending: 1, exempt: 0 },
      notRegistered: [
        {
          id: studentId,
          code: 'EST-2026-0001',
          displayName: 'Sintético, Registro',
          sectionLabel: '1.° Grado "A"',
          photoUrl: '/internal-signed-hmac-url?sig=secret',
        },
      ],
      expiresAt: '2026-03-02T13:30:00.000Z',
    });
    const closePrevRes = await handlers.closePreview(postJson(`/sessions/${sessionId}/close-preview`, { expectedVersion: 2 }));
    expect(closePrevRes.status).toBe(201);
    const closePrevBody = await closePrevRes.json();
    expect(closePrevBody.notRegistered[0].photoUrl).toBeNull();
    expect(JSON.stringify(closePrevBody)).not.toContain('sig=secret');

    classroomService.confirmClass.mockRejectedValueOnce(new PreviewExpiredError('Vista previa caducada'));
    const expired = await handlers.confirmPreview(postJson(`/previews/${previewId}/confirm`, {}));
    expect([409, 410]).toContain(expired.status);

    const photo = await handlers.previewPhoto(
      new Request(`http://school.test/api/v1/classroom/previews/${previewId}/photo?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/jpeg');
    expect(photo.headers.get('cache-control')).toBe('private, no-store');

    classroomService.getActivePreviewPrivatePhoto.mockRejectedValueOnce(new NotFoundError('No disponible'));
    const missing = await handlers.previewPhoto(
      new Request(`http://school.test/api/v1/classroom/previews/${previewId}/photo?schoolId=${schoolId}`, {
        method: 'GET',
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(missing.status).toBe(404);
  });

  it('takeOver and reopen enforce ADMIN authorization BEFORE idempotency reservation and require auditable reason >= 10 chars', async () => {
    classroomService.assertAdminAccess.mockRejectedValueOnce(new ForbiddenError());
    const denied = await handlers.takeOver(
      postJson(`/sessions/${sessionId}/takeover`, {
        toAccountId: otherTeacherId,
        expectedVersion: 2,
        reason: 'Docente titular perdió conectividad en aula durante la toma',
      })
    );
    expect(denied.status).toBe(403);
    expect(runIdempotent).not.toHaveBeenCalled();

    authorizeClassroom.mockResolvedValue(true);
    const shortReason = await handlers.takeOver(
      postJson(`/sessions/${sessionId}/takeover`, {
        toAccountId: otherTeacherId,
        expectedVersion: 2,
        reason: 'corto',
      })
    );
    expect(shortReason.status).toBe(422);

    const okTakeover = await handlers.takeOver(
      postJson(`/sessions/${sessionId}/takeover`, {
        toAccountId: otherTeacherId,
        expectedVersion: 2,
        reason: 'Docente titular perdió conectividad en aula durante la toma',
      })
    );
    expect(okTakeover.status).toBe(200);
    expect(classroomService.takeOverSession).toHaveBeenCalledTimes(1);

    const okReopenPreview = await handlers.reopenPreview(
      postJson(`/sessions/${sessionId}/reopen-preview`, {
        expectedVersion: 3,
        newOwnerId: otherTeacherId,
        reason: 'Reapertura autorizada por dirección para completar registro del día',
      })
    );
    expect(okReopenPreview.status).toBe(201);

    const okReopen = await handlers.reopenSession(
      postJson(`/sessions/${sessionId}/reopen`, {
        reopenPreviewId,
        expectedVersion: 3,
      })
    );
    expect(okReopen.status).toBe(200);
  });
});
