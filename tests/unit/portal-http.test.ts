import { describe, expect, it, vi } from 'vitest';
import type { SessionView } from '../../src/server/contracts/dtos/auth.js';
import { createPortalHandlers } from '../../src/server/families/family_portal_http.js';
import { AuthenticationError, ForbiddenError } from '../../src/server/contracts/errors.js';

const schoolId = '00000000-0000-4000-8000-000000000101';
const studentId = '00000000-0000-4000-8000-000000000202';
const accountId = '00000000-0000-4000-8000-000000000303';

const validSession: SessionView = {
  accountId,
  roles: ['GUARDIAN'],
  mfaRequired: false,
  mfaVerified: false,
  expiresAt: '2099-01-01T00:00:00.000Z',
};

function makeReq(path: string, cookie = 'school_session=valid-token') {
  return new Request(`https://colegio.example.test${path}`, {
    method: 'GET',
    headers: cookie ? { cookie } : {},
  });
}

describe('ST-26 Portal familiar HTTP boundary (family_portal_http)', () => {
  it('rechaza peticiones sin cookie de sesión o con MFA pendiente antes de consultar el servicio', async () => {
    const getProfile = vi.fn();
    const getOverview = vi.fn();
    const handlers = createPortalHandlers({
      identify: async (token) => {
        if (token === 'mfa-pending') return { ...validSession, mfaRequired: true, mfaVerified: false };
        throw new AuthenticationError('Sesión inválida');
      },
      getProfile,
      getOverview,
    });

    const noCookie = await handlers.profile(makeReq(`/api/v1/portal/profile?schoolId=${schoolId}`, ''));
    expect(noCookie.status).toBe(401);
    expect(noCookie.headers.get('cache-control')).toBe('private, no-store');
    expect(noCookie.headers.get('vary')).toBe('Cookie');
    expect(noCookie.headers.get('x-content-type-options')).toBe('nosniff');
    expect(noCookie.headers.get('referrer-policy')).toBe('no-referrer');

    const mfaPending = await handlers.overview(
      makeReq(`/api/v1/portal/students/${studentId}/overview?schoolId=${schoolId}`, 'school_session=mfa-pending'),
      studentId
    );
    expect(mfaPending.status).toBe(403);
    expect(getProfile).not.toHaveBeenCalled();
    expect(getOverview).not.toHaveBeenCalled();
  });

  it('valida UUIDs, mes YYYY-MM y rechaza parámetros duplicados con 422', async () => {
    const getProfile = vi.fn();
    const getOverview = vi.fn();
    const handlers = createPortalHandlers({
      identify: async () => validSession,
      getProfile,
      getOverview,
    });

    const dupSchool = await handlers.profile(
      makeReq(`/api/v1/portal/profile?schoolId=${schoolId}&schoolId=${schoolId}`)
    );
    expect(dupSchool.status).toBe(422);

    const badStudent = await handlers.overview(
      makeReq(`/api/v1/portal/students/not-a-uuid/overview?schoolId=${schoolId}`),
      'not-a-uuid'
    );
    expect(badStudent.status).toBe(422);

    const badMonth = await handlers.overview(
      makeReq(`/api/v1/portal/students/${studentId}/overview?schoolId=${schoolId}&month=2026-13`),
      studentId
    );
    expect(badMonth.status).toBe(422);
    expect(getProfile).not.toHaveBeenCalled();
    expect(getOverview).not.toHaveBeenCalled();
  });

  it('delega correctamente con sesión válida y envía encabezados defensivos', async () => {
    const getProfile = vi.fn().mockResolvedValue({ school: { id: schoolId }, students: [] });
    const getOverview = vi.fn().mockResolvedValue({ month: '2026-11', student: { id: studentId } });
    const handlers = createPortalHandlers({
      identify: async () => validSession,
      getProfile,
      getOverview,
    });

    const profRes = await handlers.profile(makeReq(`/api/v1/portal/profile?schoolId=${schoolId}`));
    expect(profRes.status).toBe(200);
    expect(await profRes.json()).toEqual({ school: { id: schoolId }, students: [] });
    expect(getProfile).toHaveBeenCalledWith(accountId, schoolId);

    const ovRes = await handlers.overview(
      makeReq(`/api/v1/portal/students/${studentId}/overview?schoolId=${schoolId}&month=2026-11`),
      studentId
    );
    expect(ovRes.status).toBe(200);
    expect(ovRes.headers.get('cache-control')).toBe('private, no-store');
    expect(ovRes.headers.get('x-correlation-id')).toBeTruthy();
    expect(getOverview).toHaveBeenCalledWith(accountId, schoolId, studentId, '2026-11');
  });

  it('valida y delega el año de Historial dentro del ámbito autenticado', async () => {
    const yearId = '00000000-0000-4000-8000-000000000404';
    const getOverview = vi.fn().mockResolvedValue({ month: '2025-11' });
    const handlers = createPortalHandlers({ identify: async () => validSession, getProfile: vi.fn(), getOverview });
    const path = `/api/v1/portal/students/${studentId}/overview?schoolId=${schoolId}`;

    expect((await handlers.overview(makeReq(path + '&view=history&academicYearId=invalid'), studentId)).status).toBe(422);
    expect((await handlers.overview(makeReq(path + '&academicYearId=' + yearId), studentId)).status).toBe(422);
    expect(getOverview).not.toHaveBeenCalled();
    expect((await handlers.overview(makeReq(path + '&view=history&month=2025-11&academicYearId=' + yearId), studentId)).status).toBe(200);
    expect(getOverview).toHaveBeenCalledWith(accountId, schoolId, studentId, '2025-11', { academicYearId: yearId });
  });

  it('propaga 403 en vínculo revocado/ajeno y sanea errores internos 500 sin filtrar detalles SQL', async () => {
    const handlers = createPortalHandlers({
      identify: async () => validSession,
      getProfile: async () => {
        throw new Error('relation app.secret_table failed at pg_internal');
      },
      getOverview: async () => {
        throw new ForbiddenError('Sin vínculo activo');
      },
    });

    const forbidden = await handlers.overview(
      makeReq(`/api/v1/portal/students/${studentId}/overview?schoolId=${schoolId}`),
      studentId
    );
    expect(forbidden.status).toBe(403);

    const internal = await handlers.profile(makeReq(`/api/v1/portal/profile?schoolId=${schoolId}`));
    expect(internal.status).toBe(500);
    const bodyText = await internal.text();
    expect(bodyText).not.toContain('secret_table');
    expect(bodyText).not.toContain('pg_internal');
  });
});
