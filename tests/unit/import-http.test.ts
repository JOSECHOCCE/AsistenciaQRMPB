import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createImportHandlers } from '../../src/server/students/import_http.js';
import { ConflictError, ForbiddenError } from '../../src/server/contracts/errors.js';

const schoolId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const yearId = '00000000-0000-4000-8000-000000000003';
const jobId = '00000000-0000-4000-8000-000000000004';
const idemKey = '00000000-0000-4000-8000-000000000005';

describe('ST-07 authenticated import HTTP boundary', () => {
  let service: any;
  let identify: any;
  let authorize: any;
  let handlers: ReturnType<typeof createImportHandlers>;

  beforeEach(() => {
    service = {
      previewImport: vi.fn().mockResolvedValue({
        id: jobId,
        schoolId,
        kind: 'ROSTER',
        fileName: 'padron.csv',
        fileFingerprint: 'abc',
        academicYearId: yearId,
        effectiveDate: '2026-03-01',
        columnMapping: { student_code: 'Codigo' },
        totalRows: 1,
        createdRows: 1,
        matchedRows: 0,
        diffRows: 0,
        updatedRows: 0,
        rejectedRows: 0,
        sectionTotals: [],
        status: 'PREVIEWED',
        createdAt: '2026-03-01T08:00:00.000Z',
        rows: [],
      }),
      getImport: vi.fn().mockResolvedValue({
        id: jobId,
        schoolId,
        kind: 'ROSTER',
        status: 'PREVIEWED',
        rows: [],
      }),
      commitImport: vi.fn().mockResolvedValue({
        jobId,
        schoolId,
        status: 'COMMITTED',
        committedAt: '2026-03-01T08:01:00.000Z',
        totalProcessed: 1,
        createdCount: 1,
        matchedCount: 0,
        updatedCount: 0,
        skippedCount: 0,
        rejectedCount: 0,
        rows: [],
      }),
    };
    identify = vi.fn().mockResolvedValue({ accountId: actorId, roles: ['ADMIN'], mfaRequired: true, mfaVerified: true });
    authorize = vi.fn().mockResolvedValue(undefined);
    handlers = createImportHandlers({ identify, authorize, service: () => service });
  });

  function multipartRequest(path: string, form: FormData, headers: Record<string, string> = {}) {
    return new Request(`http://school.test/api/v1/imports${path}?schoolId=${schoolId}`, {
      method: 'POST',
      headers: {
        cookie: 'school_session=opaque-session',
        origin: 'http://school.test',
        ...headers,
      },
      body: form,
    });
  }

  it('inspect detects CSV headers without mutating and blocks macros/formulas, cross-origin, and non-ADMIN', async () => {
    const form = new FormData();
    form.append('file', new File(['Codigo;Nombres;Apellidos\nEST-001;Ana;Prueba'], 'padron.csv', { type: 'text/csv' }));

    const ok = await handlers.inspect(multipartRequest('/inspect', form));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('no-store');
    expect(await ok.json()).toEqual({
      fileName: 'padron.csv',
      headers: ['Codigo', 'Nombres', 'Apellidos'],
      rowCount: 1,
      samples: {
        Codigo: ['EST-001'],
        Nombres: ['Ana'],
        Apellidos: ['Prueba'],
      },
    });

    const macroForm = new FormData();
    macroForm.append('file', new File(['dummy'], 'padron.xlsm'));
    expect((await handlers.inspect(multipartRequest('/inspect', macroForm))).status).toBe(422);

    const crossOriginForm = new FormData();
    crossOriginForm.append('file', new File(['a,b\n1,2'], 'padron.csv'));
    expect((await handlers.inspect(multipartRequest('/inspect', crossOriginForm, { origin: 'http://evil.test' }))).status).toBe(403);

    authorize.mockRejectedValueOnce(new ForbiddenError());
    const unauthForm = new FormData();
    unauthForm.append('file', new File(['a,b\n1,2'], 'padron.csv'));
    expect((await handlers.inspect(multipartRequest('/inspect', unauthForm))).status).toBe(403);
  });

  it('preview forwards multipart file, academicYearId, effectiveDate, and columnMapping with strict validation', async () => {
    const form = new FormData();
    form.append('file', new File(['Codigo,Nombres,Apellidos,Nivel,Grado,Seccion\nEST-001,A,B,Primaria,1G,1A'], 'padron.csv'));
    form.append('academicYearId', yearId);
    form.append('effectiveDate', '2026-04-01');
    form.append('columnMapping', JSON.stringify({ student_code: 'Codigo', given_names: 'Nombres' }));

    const res = await handlers.preview(multipartRequest('/preview', form));
    expect(res.status).toBe(201);
    expect(service.previewImport).toHaveBeenCalledTimes(1);
    expect(service.previewImport.mock.calls[0][2]).toMatchObject({
      kind: 'ROSTER',
      fileName: 'padron.csv',
      academicYearId: yearId,
      effectiveDate: '2026-04-01',
      columnMapping: { student_code: 'Codigo', given_names: 'Nombres' },
    });

    // Reject unknown multipart field
    const badForm = new FormData();
    badForm.append('file', new File(['a\n1'], 'padron.csv'));
    badForm.append('academicYearId', yearId);
    badForm.append('evilField', '1');
    expect((await handlers.preview(multipartRequest('/preview', badForm))).status).toBe(422);
  });

  it('detail requires GET, session, MFA, valid UUID and forwards to getImport', async () => {
    expect((await handlers.detail(new Request(`http://school.test/api/v1/imports/${jobId}?schoolId=${schoolId}`))).status).toBe(401);
    expect(
      (
        await handlers.detail(
          new Request(`http://school.test/api/v1/imports/${jobId}?schoolId=${schoolId}`, {
            method: 'POST',
            headers: { cookie: 'school_session=opaque-session' },
          })
        )
      ).status
    ).toBe(405);

    identify.mockResolvedValueOnce({ accountId: actorId, roles: ['ADMIN'], mfaRequired: true, mfaVerified: false });
    expect(
      (
        await handlers.detail(
          new Request(`http://school.test/api/v1/imports/${jobId}?schoolId=${schoolId}`, {
            headers: { cookie: 'school_session=opaque-session' },
          })
        )
      ).status
    ).toBe(403);

    const ok = await handlers.detail(
      new Request(`http://school.test/api/v1/imports/${jobId}?schoolId=${schoolId}`, {
        headers: { cookie: 'school_session=opaque-session' },
      })
    );
    expect(ok.status).toBe(200);
    expect(service.getImport).toHaveBeenCalledWith(actorId, schoolId, jobId);
  });

  it('commit enforces origin, Idempotency-Key UUID, strict body, and maps ConflictError to 409', async () => {
    const commitReq = (body: unknown, headers: Record<string, string> = {}) =>
      new Request(`http://school.test/api/v1/imports/${jobId}/commit?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=opaque-session',
          origin: 'http://school.test',
          'content-type': 'application/json',
          'Idempotency-Key': idemKey,
          ...headers,
        },
        body: JSON.stringify(body),
      });

    // Missing Idempotency-Key -> 422
    expect((await handlers.commit(commitReq({}, { 'Idempotency-Key': '' }))).status).toBe(422);
    // Cross-origin -> 403
    expect((await handlers.commit(commitReq({}, { origin: 'http://other.test' }))).status).toBe(403);
    // Valid partial selection -> 200
    const ok = await handlers.commit(commitReq({ selectedRowKeys: ['EST-001'] }));
    expect(ok.status).toBe(200);
    expect(service.commitImport).toHaveBeenCalledWith(
      actorId,
      schoolId,
      { jobId, selectedRowKeys: ['EST-001'] },
      expect.any(String)
    );

    // Large partial selection (>4 KB, e.g., 500 keys) must succeed cleanly
    const manyKeys = Array.from({ length: 500 }, (_, i) => `EST-2026-${String(i + 1).padStart(4, '0')}`);
    const largeOk = await handlers.commit(commitReq({ selectedRowKeys: manyKeys }));
    expect(largeOk.status).toBe(200);
    expect(service.commitImport).toHaveBeenLastCalledWith(
      actorId,
      schoolId,
      { jobId, selectedRowKeys: manyKeys },
      expect.any(String)
    );

    // Conflict from preview drift -> 409
    service.commitImport.mockRejectedValueOnce(new ConflictError('El padrón cambió desde la vista previa'));
    const conflict = await handlers.commit(commitReq({}));
    expect(conflict.status).toBe(409);
  });
});
