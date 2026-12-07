import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { getAppPool } from '../../src/server/db/pool.js';
import { ReportService } from '../../src/server/reports/report_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { DashboardService } from '../../src/server/supervision/dashboard_service.js';

const pool = getAppPool();
const schoolId = randomUUID();
const adminAccountId = randomUUID();
const year = randomUUID();
const levelPrimariaId = randomUUID();
const secondary = randomUUID();
const grade = randomUUID();
const upperGrade = randomUUID();
const shiftMananaId = randomUUID();
const upperShift = randomUUID();
const section1Id = randomUUID();
const upperSection = randomUUID();
const student1Id = randomUUID();
const student2Id = randomUUID();
const schoolDay = '2026-10-15';
const clock = new ControlledTestClock('2026-10-15T14:00:00Z');
const classroomService = { getClassroomBoard: async (): Promise<never> => { throw new Error('Unexpected Aula query'); } };
let seeded = false;

function workbookParts(content: string) {
  const archive = Buffer.from(content, 'base64');
  const parts = new Map<string, string>();
  for (let offset = 0; archive.readUInt32LE(offset) === 0x04034b50;) {
    const length = archive.readUInt32LE(offset + 18);
    const nameStart = offset + 30;
    const nameEnd = nameStart + archive.readUInt16LE(offset + 26);
    const dataStart = nameEnd + archive.readUInt16LE(offset + 28);
    offset = dataStart + length;
    parts.set(archive.toString('utf8', nameStart, nameEnd), inflateRawSync(archive.subarray(dataStart, offset)).toString());
  }
  return parts;
}

describe('ST-23 isolated PostgreSQL supervision', () => {
  beforeEach(async () => {
    const connection = pool.options.connectionString;
    if (connection && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(connection).hostname)) {
      throw new Error('Requires local PostgreSQL for synthetic fixtures');
    }
    await pool.query(`INSERT INTO app.schools (id, name, timezone, status) VALUES ($1, 'Colegio sintético ST23', 'America/Lima', 'ACTIVE')`, [schoolId]);
    seeded = true;
    await pool.query(`INSERT INTO app.accounts (id, auth_provider, auth_subject, email, given_names, family_names, active)
      VALUES ($1, 'LOCAL', $2, $2, 'Administrador', 'Sintético', true)`, [adminAccountId, `st23-${schoolId}@example.test`]);
    await pool.query(`INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
      VALUES ($1, $2, 'ADMIN', '2026-01-01')`, [adminAccountId, schoolId]);
    await pool.query(`INSERT INTO app.academic_years (id, school_id, name, start_date, end_date, status)
      VALUES ($1, $2, '2026', '2026-03-01', '2026-12-20', 'ACTIVE')`, [year, schoolId]);
    await pool.query(`INSERT INTO app.levels (id, school_id, name, code)
      VALUES ($1, $3, 'Primaria', 'PRI'), ($2, $3, 'Secundaria', 'SEC')`, [levelPrimariaId, secondary, schoolId]);
    await pool.query(`INSERT INTO app.shifts (id, school_id, level_id, code, name)
      VALUES ($1, $5, $3, 'MAN', 'Mañana'), ($2, $5, $4, 'TAR', 'Tarde')`, [shiftMananaId, upperShift, levelPrimariaId, secondary, schoolId]);
    await pool.query(`INSERT INTO app.grades (id, school_id, level_id, code, name)
      VALUES ($1, $5, $3, 'P2', '2.º'), ($2, $5, $4, 'S1', '1.º')`, [grade, upperGrade, levelPrimariaId, secondary, schoolId]);
    await pool.query(`INSERT INTO app.sections (id, school_id, grade_id, academic_year_id, shift_id, name)
      VALUES ($1, $7, $3, $8, $5, 'B'), ($2, $7, $4, $8, $6, 'A')`,
      [section1Id, upperSection, grade, upperGrade, shiftMananaId, upperShift, schoolId, year]);
    await pool.query(`INSERT INTO app.students (id, school_id, code, given_names, family_names, status)
      VALUES ($1, $3, 'STU-001', 'Estudiante', 'Uno', 'ACTIVE'), ($2, $3, 'STU-002', 'Estudiante', 'Dos', 'ACTIVE')`,
      [student1Id, student2Id, schoolId]);
    await pool.query(`INSERT INTO app.enrollments (school_id, student_id, academic_year_id, section_id, valid_from, status)
      VALUES ($1, $4, $2, $3, '2026-03-01', 'ACTIVE'), ($1, $5, $2, $3, '2026-03-01', 'ACTIVE')`,
      [schoolId, year, section1Id, student1Id, student2Id]);
  });

  afterEach(async () => {
    if (!seeded) return;
    await pool.query('DELETE FROM app.idempotency_records WHERE actor_id = $1', [adminAccountId]);
    for (const table of ['exports', 'corrections', 'class_results', 'class_sessions', 'gate_entries', 'gate_days',
      'gate_points', 'schedules', 'enrollments', 'students', 'sections', 'grades', 'shifts', 'levels', 'academic_years', 'account_roles']) {
      await pool.query(`DELETE FROM app.${table} WHERE school_id = $1`, [schoolId]);
    }
    await pool.query('DELETE FROM app.accounts WHERE id = $1', [adminAccountId]);
    await pool.query('DELETE FROM app.schools WHERE id = $1', [schoolId]);
    seeded = false;
  });

  it('ST-23 reads Gate by level with Aula disabled, including zero, snapshots and unresolved quality', async () => {
    const dashboard = new DashboardService(pool, clock, classroomService);
    const scope = {
      actorId: adminAccountId, schoolId, schoolDay, timezone: 'America/Lima', token: 'synthetic',
      gateEnabled: true, classEnabled: false,
    };
    const filters = { channel: 'GATE' as const, schoolDay, levelId: levelPrimariaId };
    await pool.query('UPDATE app.schools SET class_enabled = false WHERE id = $1', [schoolId]);
    try {
      const planned = await dashboard.board(scope, filters);
      expect(planned.sections).toMatchObject([{ sectionId: section1Id, state: 'NOT_STARTED', expected: 2, entries: 0, pending: 2 }]);
      expect(planned.sectionOptions.map((row) => row.sectionId)).toEqual([section1Id]);
      const day = await pool.query(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
         VALUES ($1, $2, $3, 'OPEN') RETURNING id`, [schoolId, schoolDay, shiftMananaId],
      );
      const gateDayId = day.rows[0].id;
      await pool.query(
        `INSERT INTO app.gate_expected (gate_day_id, school_id, student_id, section_id, enrollment_snapshot)
         VALUES ($1, $2, $3, $5, '{}'), ($1, $2, $4, $5, '{}')`,
        [gateDayId, schoolId, student1Id, student2Id, section1Id],
      );
      const point = await pool.query(
        `INSERT INTO app.gate_points (school_id, code, name, active) VALUES ($1, 'ST23', 'Control sintético', true) RETURNING id`, [schoolId],
      );
      await pool.query(
        `INSERT INTO app.gate_entries
           (school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at, method, actor_id)
         VALUES ($1, $2, $3, $4, $5, $5, 'QR', $6)`,
        [schoolId, gateDayId, point.rows[0].id, student1Id, clock.nowUtc(), adminAccountId],
      );
      const current = await dashboard.board(scope, filters);
      expect(current.sections).toMatchObject([{ sectionId: section1Id, state: 'OPEN', expected: 2, entries: 1, pending: 1 }]);
      expect(current.recent).toHaveLength(1);
      const dailyReport = await dashboard.reportDay(scope, { channel: 'GATE', schoolDay, sectionId: section1Id });
      expect(dailyReport).toMatchObject({
        channel: 'GATE',
        sections: [{ sectionId: section1Id, onTime: 0, late: 0, undetermined: 1, withoutEntry: 1 }],
        students: expect.arrayContaining([
          { id: student1Id, name: 'Estudiante Uno', status: 'UNDETERMINED', recordedAt: clock.nowUtc() },
          { id: student2Id, name: 'Estudiante Dos', status: 'WITHOUT_ENTRY', recordedAt: null },
        ]),
      });
      const totals = await dashboard.reportDay(scope, { channel: 'GATE', schoolDay });
      expect(totals).not.toHaveProperty('students');
      const pending = await dashboard.pending(scope, schoolDay, section1Id);
      expect(pending.students).toMatchObject([{ code: 'STU-002' }]);
      const exportRequest = { context: 'GATE' as const, format: 'CSV' as const, from: schoolDay, to: schoolDay, levelId: levelPrimariaId };
      const reportScope = await dashboard.reportScope(pool, scope, exportRequest);
      expect(reportScope.sections).toEqual([section1Id]);
      const records = await dashboard.gateReport(pool, scope, exportRequest, reportScope.sections);
      expect(records).toHaveLength(2);
      expect(records.every((item) => item.classroom === null && item.sectionId === section1Id)).toBe(true);
      const classroomRows = await pool.query('SELECT id FROM app.class_sessions WHERE school_id = $1', [schoolId]);
      expect(classroomRows.rowCount).toBe(0);
      const individual = { ...exportRequest, studentId: student2Id };
      expect(await dashboard.gateReport(pool, scope, individual, reportScope.sections)).toMatchObject([
        { studentId: student2Id, sectionId: section1Id },
      ]);
      await pool.query(`UPDATE app.gate_days SET quality_status = 'REQUIRES_REVIEW' WHERE id = $1`, [gateDayId]);
      expect((await dashboard.board(scope, filters)).sections[0]).toMatchObject({ pending: null });
      expect(await dashboard.reportDay(scope, { channel: 'GATE', schoolDay, sectionId: section1Id })).toMatchObject({
        sections: [{ withoutEntry: null, state: 'REVIEW' }],
        students: [{ id: student1Id }],
      });
      await expect(dashboard.gateReport(pool, scope, exportRequest, reportScope.sections)).rejects.toThrow('en revisión');
    } finally {
      await pool.query('UPDATE app.schools SET class_enabled = true WHERE id = $1', [schoolId]);
    }
  });

  it('reads all Gate shifts for Inicio and keeps a started shift bound to its published schedule', async () => {
    const dashboard = new DashboardService(pool, clock, classroomService);
    const scope = {
      actorId: adminAccountId, schoolId, schoolDay, timezone: 'America/Lima', token: 'synthetic',
      gateEnabled: true, classEnabled: true,
    };
    const schedule = async (from: string, opens: string, closes: string, version: number) => {
      const result = await pool.query<{ id: string }>(
        `INSERT INTO app.schedules
           (school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version)
         VALUES ($1, 'GATE', 'SHIFT', $2, $3, $4, '08:00', $5, 'AT_ARRIVAL', 'ACTIVE', $6) RETURNING id`,
        [schoolId, shiftMananaId, from, opens, closes, version],
      );
      return result.rows[0].id;
    };
    const frozenId = await schedule('2026-03-01', '07:30', '08:30', 1);
    const planned = await dashboard.gateOverview(scope, schoolDay);
    expect(planned).toMatchObject({
      schoolDay, openClassroomLists: 0,
      shifts: [
        { id: shiftMananaId, state: 'NOT_STARTED', schedule: { openTime: '07:30', closeTime: '08:30' },
          sections: [{ sectionId: section1Id, gradeId: grade, sectionName: 'B', expected: 2, pending: 2 }] },
        { id: upperShift, state: 'NOT_STARTED', schedule: null, sections: [{ sectionId: upperSection }] },
      ],
    });
    const closure = await dashboard.gateOverview(scope, '2026-10-10');
    expect(closure.shifts.every(shift => shift.state === 'NON_SCHOOL_DAY')).toBe(true);
    await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state, schedule_version_id, quality_status)
       VALUES ($1, $2, $3, 'OPEN', $4, 'REQUIRES_REVIEW')`,
      [schoolId, schoolDay, shiftMananaId, frozenId],
    );
    await pool.query(`UPDATE app.schedules SET effective_to = '2026-10-14' WHERE id = $1`, [frozenId]);
    await schedule(schoolDay, '07:45', '08:45', 2);
    await pool.query(`INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_at)
      VALUES ($1, $2, $3, 'OPEN', $4)`, [schoolId, section1Id, schoolDay, clock.nowUtc()]);

    const current = await dashboard.gateOverview(scope, schoolDay);
    expect(current).toMatchObject({ openClassroomLists: 1, shifts: [
      { id: shiftMananaId, state: 'OPEN', quality: 'REQUIRES_REVIEW',
        schedule: { openTime: '07:30', closeTime: '08:30' }, sections: [{ pending: null }] },
      { id: upperShift },
    ] });
    const gateOnly = await dashboard.gateOverview({ ...scope, classEnabled: false }, schoolDay);
    expect(gateOnly.openClassroomLists).toBe(0);
    expect(gateOnly.shifts).toEqual(current.shifts);
  });

  it('reports Aula by school weekday without creating sessions or assuming absences', async () => {
    const dashboard = new DashboardService(pool, clock, classroomService);
    const scope = {
      actorId: adminAccountId, schoolId, schoolDay, timezone: 'America/Lima', token: 'synthetic',
      gateEnabled: false, classEnabled: true,
    };
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_at)
       VALUES ($1, $2, '2026-10-13', 'OPEN', $3), ($1, $2, $4, 'CLOSED', $3) RETURNING id`,
      [schoolId, section1Id, clock.nowUtc(), schoolDay],
    );
    await pool.query(
      `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot)
       VALUES ($1, $2, $3, '{}'), ($1, $2, $4, '{}')`,
      [rows[1].id, schoolId, student1Id, student2Id],
    );
    await pool.query(
      `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, recorded_at, presence)
       VALUES ($1, $2, $3, $4, $5, 'PRESENT')`,
      [schoolId, rows[1].id, student1Id, schoolDay, clock.nowUtc()],
    );

    const calendar = await dashboard.reportCalendar(scope, { channel: 'CLASS', period: '2026-10' });
    expect(calendar.sections.find((section) => section.id === section1Id)).toMatchObject({
      levelId: levelPrimariaId,
      days: {
        '2026-10-12': 'NOT_TAKEN',
        '2026-10-13': 'UNCLOSED',
        '2026-10-14': 'NOT_TAKEN',
        [schoolDay]: 'CLOSED',
      },
    });
    expect(calendar.sections.every((section) => !('2026-10-11' in section.days))).toBe(true);
    expect(await dashboard.reportDay(scope, { channel: 'CLASS', schoolDay, sectionId: section1Id })).toMatchObject({
      status: 'CLOSED',
      students: expect.arrayContaining([
        { id: student1Id, name: 'Estudiante Uno', status: 'PRESENT', recordedAt: clock.nowUtc() },
        { id: student2Id, name: 'Estudiante Dos', status: 'NOT_REGISTERED', recordedAt: null },
      ]),
    });
    expect(await dashboard.reportDay(scope, { channel: 'CLASS', schoolDay: '2026-10-14', sectionId: section1Id }))
      .toMatchObject({ status: 'NOT_TAKEN', students: [] });
    await expect(dashboard.reportDay(scope, { channel: 'CLASS', schoolDay, sectionId: randomUUID() }))
      .rejects.toMatchObject({ statusCode: 404 });
    expect((await pool.query('SELECT id FROM app.class_sessions WHERE school_id = $1', [schoolId])).rowCount).toBe(2);
  });

  it('exporta listas no tomadas aunque no exista la sesión y acota colegio, turno, sección y estudiante', async () => {
    const dashboard = new DashboardService(pool, clock, classroomService);
    const reports = new ReportService(pool, clock);
    const scope = {
      actorId: adminAccountId, schoolId, schoolDay, timezone: 'America/Lima', token: 'synthetic',
      gateEnabled: true, classEnabled: true,
    };
    const input = { context: 'CLASSROOM' as const, format: 'PDF' as const, from: '2026-10-11', to: schoolDay };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE app.enrollments SET section_id = $1 WHERE school_id = $2 AND student_id = $3',
        [upperSection, schoolId, student2Id]);
      await client.query(`INSERT INTO app.class_sessions (school_id, section_id, school_day, state, owner_id, opened_by, opened_at)
        VALUES ($1, $2, '2026-10-13', 'OPEN', $3, $3, '2026-10-13T14:00:00Z')`, [schoolId, section1Id, adminAccountId]);
      await client.query(`INSERT INTO app.class_sessions (school_id, section_id, school_day, state)
        VALUES ($1, $2, '2026-10-14', 'PLANNED')`, [schoolId, section1Id]);

      const school = await dashboard.reportScope(client, scope, input);
      expect(school.sections).toEqual([section1Id, upperSection]);
      expect(school.untakenClassroomLists.filter((row) => row.sectionId === section1Id)).toMatchObject([
        { schoolDay: '2026-10-14', expectedCount: 1 }, { schoolDay: '2026-10-12', expectedCount: 1 },
      ]);
      expect(school.untakenClassroomLists.every((row) => row.schoolDay > '2026-10-11' && row.schoolDay < schoolDay)).toBe(true);
      expect((await dashboard.reportScope(client, scope, { ...input, shiftId: upperShift })).sections).toEqual([upperSection]);
      expect((await dashboard.reportScope(client, scope, { ...input, sectionId: section1Id })).sections).toEqual([section1Id]);
      await expect(dashboard.reportScope(client, scope, { ...input, studentId: randomUUID() })).rejects.toThrow('No hay secciones');

      const individual = { ...input, from: '2026-10-12', to: '2026-10-12', studentId: student2Id };
      const selection = await dashboard.reportScope(client, scope, individual);
      expect(selection.untakenClassroomLists).toMatchObject([{ sectionId: upperSection, expectedCount: 1 }]);
      expect(selection.untakenClassroomLists).toHaveLength(1);
      const receipt = await reports.createExport(schoolId, adminAccountId, individual, {
        transaction: client, sectionIds: selection.sections, scopeLabel: selection.label,
        untakenClassroomLists: selection.untakenClassroomLists,
      });
      const file = await reports.downloadExport(schoolId, adminAccountId, receipt.downloadToken, receipt.exportId, client);
      expect(file.mimeType).toBe('application/pdf');
      expect(file.fileContent).toContain('Alumno: Estudiante Dos');
      expect(file.fileContent).toContain('Listas no tomadas: 1');
      expect(file.fileContent).not.toContain('Estudiante Uno');

      const excel = { ...individual, format: 'XLSX' as const };
      const excelSelection = await dashboard.reportScope(client, scope, excel);
      const source = {
        transaction: client, sectionIds: excelSelection.sections, scopeLabel: excelSelection.label,
        untakenClassroomLists: excelSelection.untakenClassroomLists,
      };
      const preview = await reports.previewExport(schoolId, adminAccountId, excel, source, excelSelection.catalog);
      expect(preview).toMatchObject({
        scopeLabel: 'Estudiante Dos', records: 0, untakenLists: 1,
        rows: [{ label: '12/10 · Lista no tomada', value: '—' }],
      });
      const excelReceipt = await reports.createExport(schoolId, adminAccountId, excel, source);
      expect(excelReceipt).toMatchObject({ format: 'XLSX', fileName: expect.stringMatching(/\.xlsx$/) });
      const workbook = await reports.downloadExport(schoolId, adminAccountId, excelReceipt.downloadToken, excelReceipt.exportId, client);
      expect(workbook.mimeType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      const parts = workbookParts(workbook.fileContent);
      expect(parts.get('xl/workbook.xml')).toContain('name="Listas no tomadas"');
      expect(parts.get('xl/worksheets/sheet1.xml')).toContain('Estudiante Dos');
      expect(parts.get('xl/worksheets/sheet2.xml')).toContain('Hora de registro');
      expect(parts.get('xl/worksheets/sheet3.xml')).toContain('2026-10-12');
      expect([...parts.values()].join('')).not.toContain('Estudiante Uno');
      expect((await client.query('SELECT id FROM app.class_sessions WHERE school_id = $1', [schoolId])).rowCount).toBe(2);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('genera PDF combinado y fichas ZIP de Dirección con alcance y descarga privada', async () => {
    const secret = randomUUID() + randomUUID();
    vi.stubEnv('SESSION_SECRET', secret);
    try {
      const { supervisionHttp } = await import('../../src/server/supervision/supervision_runtime.js');
      const auth = new AuthService(pool, clock, secret);
      const account = await pool.query('SELECT session_epoch FROM app.accounts WHERE id = $1', [adminAccountId]);
      const token = auth.createSessionToken({ accountId: adminAccountId, epoch: Number(account.rows[0].session_epoch),
        expiresAt: Date.now() + 60_000, mfaVerified: true });
      await pool.query("INSERT INTO app.account_mfa (account_id, secret) VALUES ($1, 'FAKEST23')", [adminAccountId]);
      const gd = await pool.query("INSERT INTO app.gate_days (school_id, school_day, shift_id, state) VALUES ($1, $2, $3, 'OPEN') RETURNING id",
        [schoolId, schoolDay, shiftMananaId]);
      await pool.query(
        `INSERT INTO app.gate_expected (gate_day_id, school_id, student_id, section_id, enrollment_snapshot)
         VALUES ($1, $2, $3, $4, '{}')`, [gd.rows[0].id, schoolId, student1Id, section1Id],
      );
      const classroomDay = '2026-10-13';
      const session = await pool.query(
        `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_at)
         VALUES ($1, $2, $3, 'CLOSED', $4) RETURNING id`, [schoolId, section1Id, classroomDay, clock.nowUtc()],
      );
      await pool.query(
        `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot)
         VALUES ($1, $2, $3, '{}')`, [session.rows[0].id, schoolId, student1Id],
      );
      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, recorded_at, presence)
         VALUES ($1, $2, $3, $4, $5, 'PRESENT')`, [schoolId, session.rows[0].id, student1Id, classroomDay, clock.nowUtc()],
      );

      const url = 'http://localhost:3000/api/v1/exports';
      const cookie = 'school_session=' + encodeURIComponent(token);
      const post = (body: object, key: string) => new Request(url + '?schoolId=' + schoolId, {
        method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost:3000',
          'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body),
      });
      const read = (id: string) => supervisionHttp.file(new Request(url + '/' + id + '/file?schoolId=' + schoolId,
        { headers: { Cookie: cookie } }), id);
      const filters = { from: classroomDay, to: schoolDay, context: 'BOTH' };
      const combined = await supervisionHttp.exportReport(post({ ...filters, studentId: student1Id, format: 'PDF' }, randomUUID()));
      expect(combined.status, combined.status === 201 ? '' : await combined.clone().text()).toBe(201);
      const { exportId: pdfId } = await combined.json();
      const pdf = Buffer.from(await (await read(pdfId)).arrayBuffer()).toString('latin1');
      expect(pdf).toContain('/MediaBox [0 0 595.28 841.89]');
      expect(pdf).toContain('(13/10/2026)');
      expect(pdf).toContain('(15/10/2026)');
      expect(pdf).toContain('Presente');
      expect(pdf).toContain('Por ingresar');
      expect(pdf).toContain('Lista no tomada');
      expect(pdf).not.toContain('Estudiante Dos');

      const batch = { ...filters, sectionId: section1Id, format: 'ZIP', periodPreset: 'WEEK' };
      const batchKey = randomUUID();
      const zip = await supervisionHttp.exportReport(post(batch, batchKey));
      expect(zip.status).toBe(201);
      const { exportId } = await zip.json();
      expect(await (await supervisionHttp.exportReport(post(batch, batchKey))).json()).toMatchObject({ exportId });
      expect((await supervisionHttp.exportReport(post({ ...batch, context: 'GATE' }, batchKey))).status).toBe(409);
      const zipDownload = await read(exportId);
      expect(zipDownload.headers.get('Content-Type')).toBe('application/zip');
      expect(zipDownload.headers.get('Cache-Control')).toBe('private, no-store');
      const entries = workbookParts(Buffer.from(await zipDownload.arrayBuffer()).toString('base64'));
      expect(entries.size).toBe(2);
      const uno = [...entries].find(([name]) => name.endsWith('-STU-001.pdf'))?.[1];
      const dos = [...entries].find(([name]) => name.endsWith('-STU-002.pdf'))?.[1];
      expect(uno).toContain('Uno, Estudiante');
      expect(uno).not.toContain('Dos, Estudiante');
      expect(dos).toContain('Dos, Estudiante');
      expect(dos).not.toContain('Uno, Estudiante');
      await pool.query('UPDATE app.schools SET class_enabled = false WHERE id = $1', [schoolId]);
      expect((await read(exportId)).status).toBe(403);
      expect((await supervisionHttp.exportReport(post(batch, batchKey))).status).toBe(403);
      await pool.query('UPDATE app.schools SET class_enabled = true WHERE id = $1', [schoolId]);
      await pool.query("UPDATE app.account_roles SET role = 'TEACHER' WHERE account_id = $1 AND school_id = $2", [adminAccountId, schoolId]);
      expect((await supervisionHttp.exportReport(post(batch, randomUUID()))).status).toBe(403);
      expect((await read(exportId)).status).toBe(403);
      const files = await pool.query('SELECT id FROM app.exports WHERE school_id = $1', [schoolId]);
      expect(files.rowCount).toBe(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('ST-23 resolves targetless class requests and returns the disclosed replacement from the same roster', async () => {
    const auth = new AuthService(pool, clock, 'synthetic-st23-test-secret-0123456789abcdef');
    const dashboard = new DashboardService(pool, clock, new ClassroomService(pool, clock, auth));
    const scope = {
      actorId: adminAccountId, schoolId, schoolDay, timezone: 'America/Lima', token: 'synthetic',
      gateEnabled: false, classEnabled: true,
    };
    await pool.query('UPDATE app.schools SET gate_enabled = false WHERE id = $1', [schoolId]);
    const session = await pool.query(
      `INSERT INTO app.class_sessions (school_id, section_id, school_day, state)
       VALUES ($1, $2, $3, 'CLOSED') RETURNING id`, [schoolId, section1Id, schoolDay],
    );
    const sessionId = session.rows[0].id;
    await pool.query(
      `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot)
       VALUES ($1, $2, $3, '{}'), ($1, $2, $4, '{}')`,
      [sessionId, schoolId, student1Id, student2Id],
    );
    await pool.query(
      `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, justification)
       VALUES ($1, $2, $3, $4, 'PRESENT', 'JUSTIFIED')`, [schoolId, sessionId, student1Id, schoolDay],
    );
    await pool.query(
      `INSERT INTO app.corrections
         (school_id, context, student_id, school_day, type, requested_change, reason, requested_by)
       VALUES ($1, 'CLASS', $2, $3, 'JUSTIFICATION', '{"justification":"JUSTIFIED"}', 'Solicitud sintética', $4),
              ($1, 'CLASS', $2, $3, 'WRONG_STUDENT', $5, 'Reemplazo sintético', $4)`,
      [schoolId, student1Id, schoolDay, adminAccountId, JSON.stringify({ replacementStudentId: student2Id })],
    );
    const result = await dashboard.board(scope, { channel: 'CLASS', schoolDay, levelId: levelPrimariaId });
    expect(result.requests).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'JUSTIFICATION', sectionId: section1Id, sessionState: 'CLOSED',
        currentPresence: 'PRESENT', currentJustification: 'JUSTIFIED',
      }),
      expect.objectContaining({
        type: 'WRONG_STUDENT', studentName: 'Estudiante Uno', replacementName: 'Estudiante Dos',
        replacementPresence: null, currentPresence: 'PRESENT',
      }),
    ]));
  });
});
