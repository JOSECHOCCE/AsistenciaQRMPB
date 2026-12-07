import { describe, expect, it, vi } from 'vitest';
import { createSupervisionHandlers } from '../../src/server/supervision/supervision_http.js';
import { ForbiddenError } from '../../src/server/contracts/errors.js';
import { generateAttendancePdf } from '../../src/server/reports/pdf_export.js';
import { generateAttendanceCsv } from '../../src/server/reports/csv_export.js';

const schoolId = 'd91a3080-9d26-42a0-ad04-4369cecc0045';
const sectionId = '9a651ca2-3a70-467b-b0dd-59dbe6fd1924';
const caseId = '3c8e598d-0c1a-4279-b68e-6cb8818d6000';
const actorId = '8cb518a9-a152-4cd6-9c33-d7665e409c08';
const operationKey = '16d96694-ff87-4ee3-8d64-71c27776ffc5';
const day = '2026-11-25';
const origin = 'http://localhost:3000';

function setup(flags = { gateEnabled: true, classEnabled: true }) {
  const scope = { schoolId, actorId, schoolDay: day, timezone: 'America/Lima', token: 'synthetic', ...flags };
  const dependencies = {
    authorize: vi.fn(async () => scope),
    board: vi.fn(async () => ({ sections: [], levels: [], requests: [], previous: [] })),
    gateOverview: vi.fn(async () => ({ schoolDay: day, shifts: [], openClassroomLists: 0 })),
    pending: vi.fn(async () => ({ students: [] })),
    incident: vi.fn(async () => ({ incidents: [] })),
    decide: vi.fn(async () => ({ id: caseId, status: 'APPROVED', version: 2 })),
    exportReport: vi.fn(async () => ({ exportId: caseId, fileName: 'attendance.csv', format: 'CSV' })),
    download: vi.fn(async () => ({ fileName: 'attendance.csv', mimeType: 'text/csv; charset=utf-8', fileContent: 'Nivel,Sección' })),
    gateSeries: vi.fn(async () => ({ from: '2026-11-11', to: day, today: day, days: [] })),
    reportCalendar: vi.fn(async () => ({ period: '2026-11', sections: [] })),
    reportDay: vi.fn(async () => ({ schoolDay: day, students: [] })),
    exportOptions: vi.fn(async () => ({ sections: [] })),
    previewReport: vi.fn(async () => ({ students: 0, records: 0, rows: [] })),
  };
  return { ...dependencies, handlers: createSupervisionHandlers(dependencies) };
}

describe('ST-23 HTTP boundary', () => {
  it('exporta el grado completo con Puerta y Aula y exige ambos controles habilitados', async () => {
    const active = setup();
    const inactive = setup({ gateEnabled: false, classEnabled: true });
    const body = { format: 'PDF', context: 'BOTH', from: day, to: day, gradeId: caseId, periodPreset: 'DAY' };
    const request = () => new Request(`${origin}/api/v1/exports?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Idempotency-Key': operationKey },
      body: JSON.stringify(body),
    });
    expect((await active.handlers.exportReport(request())).status).toBe(201);
    expect(active.exportReport).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), body, operationKey);
    expect((await inactive.handlers.exportReport(request())).status).toBe(403);
    expect(inactive.exportReport).not.toHaveBeenCalled();
  });

  it('requiere una sección para las fichas ZIP y descarga sus bytes de forma privada', async () => {
    const { handlers, download, exportReport } = setup();
    const create = (scope: Record<string, string>) => handlers.exportReport(new Request(`${origin}/api/v1/exports?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Idempotency-Key': operationKey },
      body: JSON.stringify({ from: day, to: day, format: 'ZIP', context: 'BOTH', ...scope }),
    }));
    expect((await create({})).status).toBe(422);
    expect((await create({ sectionId, studentId: actorId })).status).toBe(422);
    expect(exportReport).not.toHaveBeenCalled();
    expect((await create({ sectionId })).status).toBe(201);
    const archive = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]);
    download.mockResolvedValueOnce({ fileName: 'fichas.zip', mimeType: 'application/zip', fileContent: archive.toString('base64') });
    const response = await handlers.file(new Request(`${origin}/api/v1/exports/${caseId}/file?schoolId=${schoolId}`), caseId);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/zip');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(archive);
  });

  it.each([
    ['colegio', {}],
    ['turno', { shiftId: caseId }],
    ['sección', { sectionId }],
    ['estudiante', { studentId: actorId }],
  ])('autoriza Excel por %s y conserva su archivo privado', async (_label, filters) => {
    const { exportReport, download, handlers } = setup();
    const input = { ...filters, format: 'XLSX', context: 'GATE', from: day, to: day };
    const created = await handlers.exportReport(new Request(`${origin}/api/v1/exports?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Idempotency-Key': operationKey },
      body: JSON.stringify(input),
    }));
    expect(created.status).toBe(201);
    expect(exportReport).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), input, operationKey);
    const workbook = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]);
    const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    download.mockResolvedValueOnce({ fileName: 'asistencia.xlsx', mimeType, fileContent: Buffer.from(workbook).toString('base64') });
    const response = await handlers.file(new Request(`${origin}/api/v1/exports/${caseId}/file?schoolId=${schoolId}`), caseId);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(mimeType);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(workbook);
  });

  it('autoriza la vista previa de exportación con las mismas fechas, colegio y control', async () => {
    const { handlers, previewReport, exportOptions, exportReport } = setup({ gateEnabled: false, classEnabled: true });
    const base = `${origin}/api/v1/exports`;
    const fields = { from: day, to: day, context: 'CLASSROOM', format: 'PDF', sectionId };
    const preview = (input = fields, requestOrigin = origin) => handlers.previewReport(new Request(`${base}/preview?schoolId=${schoolId}`, {
      method: 'POST', headers: { Origin: requestOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    }));
    expect((await preview({ ...fields, context: 'GATE' })).status).toBe(403);
    expect((await preview({ ...fields, to: '2026-11-26' })).status).toBe(422);
    expect((await preview(fields, 'https://other.example')).status).toBe(403);
    expect(previewReport).not.toHaveBeenCalled();
    const response = await preview();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(previewReport).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), fields);
    const options = new Request(`${base}/options?schoolId=${schoolId}&from=${day}&to=${day}&context=CLASSROOM`);
    expect((await handlers.exportOptions(options)).status).toBe(200);
    expect(exportOptions).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), { from: day, to: day });
    expect(exportReport).not.toHaveBeenCalled();
  });

  it('keeps reporting reads private and rejects invalid dates, missing Aula scope and disabled channels', async () => {
    const { authorize, reportCalendar, reportDay, handlers } = setup({ gateEnabled: false, classEnabled: true });
    const report = (query: string) => new Request(`${origin}/api/v1/supervision/report-data?schoolId=${schoolId}&${query}`);
    expect((await handlers.reportData(report('channel=GATE'))).status).toBe(403);
    expect((await handlers.reportData(report('channel=CLASS&schoolDay=2026-11-26'))).status).toBe(422);
    expect((await handlers.reportData(report(`channel=CLASS&schoolDay=${day}`))).status).toBe(422);
    expect((await handlers.reportData(report('channel=CLASS&period=2026-12'))).status).toBe(422);
    expect(reportCalendar).not.toHaveBeenCalled();
    expect(reportDay).not.toHaveBeenCalled();

    const calendar = await handlers.reportData(report('channel=CLASS&period=2026'));
    expect(calendar.status).toBe(200);
    expect(calendar.headers.get('Cache-Control')).toBe('private, no-store');
    expect(reportCalendar).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), { channel: 'CLASS', period: '2026' });
    const roster = report(`channel=CLASS&schoolDay=${day}&sectionId=${sectionId}`);
    authorize.mockRejectedValueOnce(new ForbiddenError());
    expect((await handlers.reportData(roster)).status).toBe(403);
    expect(reportDay).not.toHaveBeenCalled();
    expect((await handlers.reportData(roster)).status).toBe(200);
    expect(reportDay).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), { channel: 'CLASS', schoolDay: day, sectionId });
  });

  it('reads the authorized Gate scope with Aula disabled and keeps an empty result private', async () => {
    const { board, handlers } = setup({ gateEnabled: true, classEnabled: false });
    const response = await handlers.dashboard(new Request(`${origin}/api/v1/supervision/dashboard?schoolId=${schoolId}&channel=GATE`));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(board).toHaveBeenCalledWith(expect.objectContaining({ schoolId, actorId }), {
      channel: 'GATE', schoolDay: day,
    });
    expect(await response.json()).toMatchObject({ sections: [] });
  });

  it('reads the gate overview in the authorized school and retains the private section detail contract', async () => {
    const { authorize, board, gateOverview, pending, handlers } = setup({ gateEnabled: true, classEnabled: false });
    const base = `${origin}/api/v1/supervision/dashboard?schoolId=${schoolId}`;
    const overview = new Request(`${base}&channel=GATE&view=day`);
    const response = await handlers.dashboard(overview);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(authorize).toHaveBeenCalledWith(overview, schoolId);
    expect(gateOverview).toHaveBeenCalledWith(expect.objectContaining({ schoolId, actorId }), day);
    expect(await response.json()).toEqual({ schoolDay: day, shifts: [], openClassroomLists: 0 });
    expect(board).not.toHaveBeenCalled();
    expect((await handlers.dashboard(new Request(`${base}&channel=GATE&view=day&detail=pending&sectionId=${sectionId}`))).status).toBe(422);
    expect(pending).not.toHaveBeenCalled();
    authorize.mockRejectedValueOnce(new ForbiddenError());
    expect((await handlers.dashboard(overview)).status).toBe(403);
    expect(gateOverview).toHaveBeenCalledTimes(1);
    const disabled = setup({ gateEnabled: false, classEnabled: true });
    expect((await disabled.handlers.dashboard(overview)).status).toBe(403);
    expect(disabled.gateOverview).not.toHaveBeenCalled();
  });

  it('rejects requests for an inactive control and preserves authorization failures', async () => {
    const { authorize, board, handlers } = setup({ gateEnabled: false, classEnabled: true });
    const gate = new Request(`${origin}/api/v1/supervision/dashboard?schoolId=${schoolId}&channel=GATE`);
    expect((await handlers.dashboard(gate)).status).toBe(403);
    expect(board).not.toHaveBeenCalled();
    authorize.mockRejectedValueOnce(new ForbiddenError());
    expect((await handlers.dashboard(new Request(gate.url.replace('GATE', 'CLASS')))).status).toBe(403);
    expect(board).not.toHaveBeenCalled();
  });

  it('validates the date and requires a specific section for pending student details', async () => {
    const { board, pending, handlers } = setup();
    const base = `${origin}/api/v1/supervision/dashboard?schoolId=${schoolId}&channel=GATE`;
    expect((await handlers.dashboard(new Request(`${base}&schoolDay=2026-11-99`))).status).toBe(422);
    expect((await handlers.dashboard(new Request(`${base}&detail=pending`))).status).toBe(422);
    expect(board).not.toHaveBeenCalled();
    expect(pending).not.toHaveBeenCalled();
    expect((await handlers.dashboard(new Request(`${base}&detail=pending&sectionId=${sectionId}`))).status).toBe(200);
    expect(pending).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), day, sectionId);
  });

  it('requires same-origin idempotent decisions and forwards the reviewed version', async () => {
    const { decide, handlers } = setup();
    const url = `${origin}/api/v1/corrections/${caseId}/decision?schoolId=${schoolId}`;
    const review = { decision: 'APPROVED', expectedVersion: 1, reason: 'Revisión del registro de aula' };
    const request = (requestOrigin: string, key?: string) => new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: requestOrigin, ...(key ? { 'Idempotency-Key': key } : {}) },
      body: JSON.stringify(review),
    });
    expect((await handlers.decide(request('https://other.invalid', operationKey), caseId)).status).toBeGreaterThanOrEqual(400);
    expect((await handlers.decide(request(origin), caseId)).status).toBe(422);
    expect((await handlers.decide(request(origin, 'review-01'), caseId)).status).toBe(422);
    expect(decide).not.toHaveBeenCalled();
    const response = await handlers.decide(request(origin, operationKey), caseId);
    expect(response.status).toBe(200);
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), caseId, review, operationKey);
  });

  it('returns export files as private attachments after school authorization', async () => {
    const { authorize, handlers, download } = setup();
    const request = new Request(`${origin}/api/v1/exports/${caseId}/file?schoolId=${schoolId}`);
    authorize.mockRejectedValueOnce(new ForbiddenError());
    expect((await handlers.file(request, caseId)).status).toBe(403);
    expect(download).not.toHaveBeenCalled();
    const response = await handlers.file(request, caseId);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="attendance.csv"');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
  });

  it.each([
    ['colegio', {}],
    ['turno', { shiftId: caseId }],
    ['sección', { sectionId }],
    ['estudiante', { studentId: actorId }],
    ['nivel existente', { levelId: caseId }],
  ])('acepta el alcance de PDF por %s', async (_label, filters) => {
    const { handlers, exportReport } = setup();
    const input = { format: 'PDF', context: 'CLASSROOM', from: day, to: day, ...filters };
    const response = await handlers.exportReport(new Request(`${origin}/api/v1/exports?schoolId=${schoolId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'Idempotency-Key': operationKey },
      body: JSON.stringify(input),
    }));

    expect(response.status).toBe(201);
    expect(exportReport).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), input, operationKey);
  });

  it('incluye una sola fila de Lista no tomada por sección y día en el PDF de Aula', () => {
    const file = generateAttendancePdf({
      schoolName: 'Colegio Sintético', period: { from: '2026-11-23', to: day }, generatedAt: day,
      scope: { context: 'CLASSROOM' },
      untakenClassroomLists: [{ schoolDay: '2026-11-23', sectionId, sectionName: '2.º · B', expectedCount: 28 }],
      records: [{
        studentId: actorId, studentCode: 'ST-1', studentLabel: 'Estudiante sintético',
        schoolDay: '2026-11-23', sectionId, sectionName: '2.º · B', isSchoolDay: true,
        gate: null, gateMissingState: null, classroom: null, classSessionState: 'PLANNED',
      }],
    });
    expect(file).toContain('Listas no tomadas: 1');
    expect(file).toContain('2026-11-23 · 2.º · B · 28 esperados · Lista no tomada');
    expect(file).not.toContain('Aula: Pendiente');
    expect(file).not.toContain('Estudiante sintético');
  });

  it('builds a readable PDF with byte-accurate page references and only the selected control', () => {
    const file = generateAttendancePdf({
      schoolName: 'Colegio Sintético', period: { from: day, to: day }, generatedAt: day,
      scope: { context: 'GATE' },
      records: [{
        studentId: actorId, studentCode: 'ST-1', studentLabel: 'Estudiante (prueba)',
        schoolDay: day, sectionId, sectionName: '2.º B', isSchoolDay: true,
        gate: { state: 'ENTRY', punctuality: 'ON_TIME' }, gateMissingState: null,
        classroom: { presence: 'SECRET_CLASS_CONTEXT', punctuality: 'UNDETERMINED', justification: 'NONE' },
        classSessionState: 'OPEN',
      }],
    });
    const start = Number(/startxref\n(\d+)/.exec(file)?.[1]);
    expect(file.slice(start)).toMatch(/^xref\n/);
    const offsets = file.slice(start).split('\n').slice(3).filter((line) => /^\d{10} 00000 n /.test(line));
    expect(offsets.length).toBeGreaterThan(4);
    for (const [index, line] of offsets.entries()) {
      expect(file.slice(Number(line.slice(0, 10)))).toMatch(new RegExp(`^${index + 1} 0 obj\\n`));
    }
    expect(file).toContain('Colegio Sintético');
    expect(file).toContain('/BaseFont /Helvetica');
    expect(file).toContain('Puerta: ENTRY');
    expect(file).not.toContain('SECRET_CLASS_CONTEXT');
  });

  it('writes only the selected control columns in a CSV', () => {
    const file = generateAttendanceCsv({
      schoolName: 'Colegio Sintético', period: { from: day, to: day }, generatedAt: day,
      scope: { context: 'CLASSROOM' },
      records: [{
        studentId: actorId, studentCode: 'ST-1', studentLabel: 'Estudiante de prueba',
        schoolDay: day, sectionId, sectionName: '2.º B', isSchoolDay: true,
        gate: { state: 'OTHER_GATE_CONTEXT', punctuality: 'ON_TIME' }, gateMissingState: null,
        classroom: null, classSessionState: 'CLOSED',
      }],
    });
    expect(file).toContain('Aula Presencia');
    expect(file).toContain('No registrado');
    expect(file).not.toContain('Puerta Estado');
    expect(file).not.toContain('OTHER_GATE_CONTEXT');
  });

  it('serves authorized Gate daily series within 95 days and rejects disabled Gate or invalid ranges', async () => {
    const { gateSeries, handlers } = setup({ gateEnabled: true, classEnabled: false });
    const base = `${origin}/api/v1/supervision/gate-series?schoolId=${schoolId}`;
    const ok = await handlers.gateSeries(new Request(`${base}&from=2026-11-11&to=${day}`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Cache-Control')).toContain('no-store');
    expect(gateSeries).toHaveBeenCalledWith(expect.objectContaining({ schoolId }), { from: '2026-11-11', to: day });

    // Future date or reversed range -> 422
    expect((await handlers.gateSeries(new Request(`${base}&from=${day}&to=2026-11-26`))).status).toBe(422);
    expect((await handlers.gateSeries(new Request(`${base}&from=2026-11-25&to=2026-11-10`))).status).toBe(422);
    // Range > 95 days -> 422
    expect((await handlers.gateSeries(new Request(`${base}&from=2026-07-01&to=${day}`))).status).toBe(422);

    // Gate disabled -> 403
    const disabled = setup({ gateEnabled: false, classEnabled: true });
    expect((await disabled.handlers.gateSeries(new Request(`${base}&from=2026-11-11&to=${day}`))).status).toBe(403);
    expect(disabled.gateSeries).not.toHaveBeenCalled();
  });
});
