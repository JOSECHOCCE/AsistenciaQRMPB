import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStudentHandlers } from '../../src/server/students/student_http.js';
import { ForbiddenError } from '../../src/server/contracts/errors.js';

const schoolId = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';
const key = '00000000-0000-4000-8000-000000000003';
const student = { id, code: 'ST-001', givenNames: 'Synthetic', familyNames: 'Fixture', status: 'ACTIVE', version: 1, documentType: 'DNI', documentNumber: null };
describe('ST-05 authenticated student boundary', () => {
  let service: any, identify: any, authorize: any, handlers: ReturnType<typeof createStudentHandlers>;
  const request = (path = '', method = 'GET', body?: unknown, headers = {}) => new Request(`http://school.test/api/v1/students${path}?schoolId=${schoolId}`, {
    method, headers: { cookie: 'school_session=opaque-session', origin: 'http://school.test', 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  beforeEach(() => {
    service = { listStudents: vi.fn().mockResolvedValue({ items: [student], nextCursor: null }), listRoster: vi.fn().mockResolvedValue({
      academicYear: { id: key, name: '2026', status: 'OPEN', startDate: '2026-03-01', endDate: '2026-12-20' },
      effectiveDate: '2026-04-01',
      items: [{
        enrollmentId: id, studentId: id, schoolId, academicYearId: key, studentCode: 'ST-001',
        givenNames: 'Synthetic', familyNames: 'Fixture', studentStatus: 'ACTIVE',
        levelId: id, levelCode: 'PRIMARIA', levelName: 'Primaria',
        gradeId: id, gradeCode: '1G', gradeName: '1.° Grado',
        sectionId: id, sectionCode: '1A', sectionName: '1.° A',
        shiftId: id, shiftCode: 'MANANA', shiftName: 'Mañana',
        validFrom: '2026-03-01', validTo: null, assignmentStatus: 'ACTIVE', version: 1, photoAvailable: false,
      }],
      nextCursor: null,
      totalCount: 1,
    }), createStudent: vi.fn().mockResolvedValue(student),
      incorporateStudent: vi.fn().mockResolvedValue({ student, enrollment: { id } }),
      transferRosterEnrollment: vi.fn().mockResolvedValue({ newEnrollment: { id } }),
      updateStudent: vi.fn().mockResolvedValue(student), deactivateStudent: vi.fn().mockResolvedValue(student), uploadPhoto: vi.fn(), getPhotoMetadata: vi.fn().mockResolvedValue({ id }), getPrivatePhoto: vi.fn() };
    identify = vi.fn().mockResolvedValue({ accountId: id, roles: ['ADMIN'], mfaRequired: true, mfaVerified: true });
    authorize = vi.fn().mockResolvedValue(undefined);
    handlers = createStudentHandlers({ identify, authorize, service: () => service });
  });
  it('requires the authenticated session and ADMIN boundary on every read', async () => {
    expect((await handlers.students(new Request(`http://school.test/api/v1/students?schoolId=${schoolId}`))).status).toBe(401);
    authorize.mockRejectedValue(new ForbiddenError());
    expect((await handlers.students(request())).status).toBe(403);
    expect(service.listStudents).not.toHaveBeenCalled();
  });
  it('returns canonical active records and forwards independent filters', async () => {
    const req = new Request(request().url + '&q=Syn&dni=12345678&shift=morning&status=ACTIVE', { headers: request().headers });
    const response = await handlers.students(req);
    expect(response.status).toBe(200);
    expect((await response.json()).items[0]).toMatchObject({ active: true, documentType: 'DNI', photoAvailable: false });
    expect(service.listStudents.mock.calls[0][2]).toMatchObject({ search: 'Syn', dni: '12345678', shift: 'morning', status: 'ACTIVE' });
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
  it('rejects cross-origin writes and missing keys; binds a valid key to session and body', async () => {
    expect((await handlers.students(request('', 'POST', student, { origin: 'http://other.test', 'Idempotency-Key': key }))).status).toBe(403);
    expect((await handlers.students(request('', 'POST', student))).status).toBe(422);
    const body = { code: 'ST-001', givenNames: 'Synthetic', familyNames: 'Fixture' };
    expect((await handlers.students(request('', 'POST', body, { 'Idempotency-Key': key }))).status).toBe(201);
    expect(service.createStudent.mock.calls[0][4]).toMatchObject({ sessionToken: 'opaque-session', idempotencyKey: key, requestHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  });
  it('validates object IDs and duplicate query fields without touching data', async () => {
    expect((await handlers.student(request('/invalid'))).status).toBe(422);
    const req = new Request(request().url + '&schoolId=' + schoolId, { headers: request().headers });
    expect((await handlers.students(req)).status).toBe(422);
  });
  it('routes roster incorporation and transfer through the protected write boundary', async () => {
    const placement = { academicYearId: key, sectionId: id, validFrom: '2026-04-06' };
    const transfer = { newSectionId: key, effectiveDate: '2026-04-06', expectedVersion: 1 };
    expect((await handlers.enrollments(request('/enrollments', 'POST', { ...placement, studentId: id }))).status).toBe(422);
    expect((await handlers.enrollments(request('/enrollments', 'POST', { ...placement, studentId: id }, { 'Idempotency-Key': key }))).status).toBe(201);
    expect(service.incorporateStudent).toHaveBeenCalledWith(id, schoolId, { ...placement, studentId: id },
      expect.any(String), expect.objectContaining({ idempotencyKey: key, sessionToken: 'opaque-session' }));
    identify.mockResolvedValueOnce({ accountId: id, mfaRequired: true, mfaVerified: false });
    expect((await handlers.enrollment(request(`/enrollments/${id}`, 'PATCH', transfer, { 'Idempotency-Key': key }))).status).toBe(403);
    expect(service.transferRosterEnrollment).not.toHaveBeenCalled();
    expect((await handlers.enrollment(request(`/enrollments/${id}`, 'PATCH', transfer, { 'Idempotency-Key': key }))).status).toBe(200);
    expect(service.transferRosterEnrollment).toHaveBeenCalledWith(id, schoolId, id, transfer,
      expect.any(String), expect.objectContaining({ idempotencyKey: key, sessionToken: 'opaque-session' }));
  });
  it('returns a token-free authorized PhotoView and closes the binary response to caching', async () => {
    const response = await handlers.photo(request(`/${id}/photo`));
    expect(response.status).toBe(200);
    const view = await response.json();
    expect(view.photoId).toBe(id);
    expect(view.url).toContain(`/api/v1/students/${id}/photo/content?schoolId=`);
    expect(view.url).not.toContain('token');
    service.getPrivatePhoto.mockResolvedValue({ buffer: Buffer.from('pixels'), mimeType: 'image/jpeg' });
    const content = await handlers.content(new Request(view.url, { headers: request().headers }));
    expect(content.headers.get('x-content-type-options')).toBe('nosniff');
    expect(content.headers.get('cache-control')).toContain('no-store');
  });

  it('ST-06 roster boundary enforces auth, ADMIN role, method, query allow-list, and forwards filters', async () => {
    const rosterUrl = `http://school.test/api/v1/roster?schoolId=${schoolId}&academicYearId=${key}&levelCode=primary&shift=morning&q=Fix&limit=25`;
    expect((await handlers.roster(new Request(rosterUrl))).status).toBe(401);
    expect((await handlers.roster(new Request(rosterUrl, { method: 'POST', headers: { cookie: 'school_session=opaque-session' } }))).status).toBe(405);

    const ok = await handlers.roster(new Request(rosterUrl, { headers: { cookie: 'school_session=opaque-session' } }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('no-store');
    const body = await ok.json();
    expect(body.totalCount).toBe(1);
    expect(body.items[0].studentCode).toBe('ST-001');
    expect(service.listRoster.mock.calls[0][2]).toMatchObject({ academicYearId: key, levelCode: 'primary', shift: 'morning', search: 'Fix', limit: 25 });

    const unknownParam = await handlers.roster(new Request(`${rosterUrl}&extra=1`, { headers: { cookie: 'school_session=opaque-session' } }));
    expect(unknownParam.status).toBe(422);

    authorize.mockRejectedValue(new ForbiddenError());
    expect((await handlers.roster(new Request(rosterUrl, { headers: { cookie: 'school_session=opaque-session' } }))).status).toBe(403);
  });
});
