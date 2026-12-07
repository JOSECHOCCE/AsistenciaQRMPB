import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { FamilyPortalService } from '../../src/server/families/family_portal_service.js';
import { ForbiddenError } from '../../src/server/contracts/errors.js';
import { AnnualRosterDeletionService } from '../../src/server/students/roster_deletion_service.js';

const pool = getAppPool();

describe('T-UX-26-I: Portal familiar ST-26 integrado (DEC-20 + DEC-23)', () => {
  const schoolId = '00000000-0000-4000-8000-000000000626';
  const todayStr = '2026-11-25';

  let clock: ControlledTestClock;
  let authService: AuthService;
  let portalService: FamilyPortalService;

  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;
  let otherGuardianAccountId: string;

  let guardianId: string;
  let otherGuardianId: string;
  let link1Id: string;

  let academicYearId: string;
  let levelId: string;
  let shiftId: string;
  let gradeId: string;
  let sectionAId: string;
  let sectionBId: string;
  let gatePointId: string;

  let studentLinkedId: string;
  let studentForeignId: string;

  async function upsertAccount(email: string, role: string, givenNames: string, familyNames: string) {
    const hash = authService.hashPassword('ClaveSegura2026!');
    const res = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
       ) VALUES ('LOCAL', $1, $1, $2, $3, TRUE, 1, $4)
       ON CONFLICT (auth_provider, auth_subject) DO UPDATE
         SET email = EXCLUDED.email, given_names = EXCLUDED.given_names, family_names = EXCLUDED.family_names,
             active = TRUE, password_hash = EXCLUDED.password_hash
       RETURNING id`,
      [email, givenNames, familyNames, hash]
    );
    const id = String(res.rows[0].id);
    await pool.query(`DELETE FROM app.account_roles WHERE account_id = $1 AND school_id = $2`, [id, schoolId]);
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, $3, '2026-01-01')`,
      [id, schoolId, role]
    );
    return id;
  }

  beforeEach(async () => {
    // 2026-11-25 08:15 America/Lima = 13:15 UTC
    clock = new ControlledTestClock(new Date('2026-11-25T13:15:00.000Z'));
    authService = new AuthService(pool, clock);
    portalService = new FamilyPortalService(pool, clock, authService);

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, gate_enabled, class_enabled, version)
       VALUES ($1, 'Colegio Sintético ST26', 'America/Lima', 'ACTIVE', 'secretaria@colegio-st26.test', TRUE, TRUE, 1)
       ON CONFLICT (id) DO UPDATE
         SET status = 'ACTIVE', gate_enabled = TRUE, class_enabled = TRUE, support_contact = 'secretaria@colegio-st26.test'`,
      [schoolId]
    );

    // Limpieza ordenada de datos de esta escuela sintética
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.discrepancies WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.exemptions WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.class_roster WHERE session_id IN (SELECT id FROM app.class_sessions WHERE school_id = $1)`, [schoolId]);
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.calendar_overrides WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.family_activation_codes WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    adminAccountId = await upsertAccount('admin.st26@colegio-st26.test', 'ADMIN', 'Admin', 'Sintético');
    teacherAccountId = await upsertAccount('docente.st26@colegio-st26.test', 'TEACHER', 'Docente', 'Sintético');
    guardianAccountId = await upsertAccount('apoderado.st26@colegio-st26.test', 'GUARDIAN', 'Elena', 'Ejemplo');
    otherGuardianAccountId = await upsertAccount('ajeno.st26@colegio-st26.test', 'GUARDIAN', 'Carlos', 'Ajeno');

    academicYearId = randomUUID();
    await pool.query(
      `INSERT INTO app.academic_years (id, school_id, name, start_date, end_date, status)
       VALUES ($1, $2, '2026', '2026-03-01', '2026-12-31', 'ACTIVE')`,
      [academicYearId, schoolId]
    );

    levelId = randomUUID();
    await pool.query(
      `INSERT INTO app.levels (id, school_id, name, code)
       VALUES ($1, $2, 'Primaria', 'PRI')`,
      [levelId, schoolId]
    );

    shiftId = randomUUID();
    await pool.query(
      `INSERT INTO app.shifts (id, school_id, level_id, code, name)
       VALUES ($1, $2, $3, 'MAN', 'Mañana')`,
      [shiftId, schoolId, levelId]
    );

    gradeId = randomUUID();
    await pool.query(
      `INSERT INTO app.grades (id, school_id, level_id, code, name)
       VALUES ($1, $2, $3, '2G', '2.º')`,
      [gradeId, schoolId, levelId]
    );

    sectionAId = randomUUID();
    sectionBId = randomUUID();
    await pool.query(
      `INSERT INTO app.sections (id, school_id, academic_year_id, grade_id, shift_id, name, active)
       VALUES ($1, $3, $4, $5, $6, 'A', TRUE), ($2, $3, $4, $5, $6, 'B', TRUE)`,
      [sectionAId, sectionBId, schoolId, academicYearId, gradeId, shiftId]
    );

    gatePointId = randomUUID();
    await pool.query(
      `INSERT INTO app.gate_points (id, school_id, code, name, active)
       VALUES ($1, $2, 'P-NORTE', 'Puerta Principal', TRUE)`,
      [gatePointId, schoolId]
    );

    studentLinkedId = randomUUID();
    studentForeignId = randomUUID();
    await pool.query(
      `INSERT INTO app.students (id, school_id, code, given_names, family_names, status)
       VALUES ($1, $3, 'EST-ST26-01', 'Estudiante Uno', 'Sintético', 'ACTIVE'),
              ($2, $3, 'EST-ST26-02', 'Estudiante Dos', 'Ajeno', 'ACTIVE')`,
      [studentLinkedId, studentForeignId, schoolId]
    );

    // Matrícula histórica en 2.º A hasta el 17 nov, cambio a 2.º B el 18 nov
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, academic_year_id, section_id, valid_from, valid_to, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', '2026-11-17', 'TRANSFERRED'),
              ($1, $2, $3, $5, '2026-11-18', NULL, 'ACTIVE'),
              ($1, $6, $3, $5, '2026-03-01', NULL, 'ACTIVE')`,
      [schoolId, studentLinkedId, academicYearId, sectionAId, sectionBId, studentForeignId]
    );

    guardianId = randomUUID();
    otherGuardianId = randomUUID();
    await pool.query(
      `INSERT INTO app.guardians (id, school_id, account_id, given_names, family_names, phone, email, status)
       VALUES ($1, $3, $4, 'Elena', 'Ejemplo', '+51 900 111 222', 'apoderado.st26@colegio-st26.test', 'ACTIVE'),
              ($2, $3, $5, 'Carlos', 'Ajeno', '+51 900 333 444', 'ajeno.st26@colegio-st26.test', 'ACTIVE')`,
      [guardianId, otherGuardianId, schoolId, guardianAccountId, otherGuardianAccountId]
    );

    link1Id = randomUUID();
    await pool.query(
      `INSERT INTO app.guardian_student_links (id, school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status)
       VALUES ($1, $2, $3, $4, 'MOTHER', TRUE, '2026-03-01', 'ACTIVE'),
              ($5, $2, $6, $7, 'FATHER', TRUE, '2026-03-01', 'ACTIVE')`,
      [link1Id, schoolId, guardianId, studentLinkedId, randomUUID(), otherGuardianId, studentForeignId]
    );
  });

  async function addAnnualRoster(name: string, startDate: string, endDate: string, student = studentLinkedId) {
    const yearId = randomUUID();
    const sectionId = randomUUID();
    await pool.query(`INSERT INTO app.academic_years (id, school_id, name, start_date, end_date, status)
       VALUES ($1, $2, $3, $4, $5, 'CLOSED')`, [yearId, schoolId, name, startDate, endDate]);
    await pool.query(`INSERT INTO app.sections (id, school_id, academic_year_id, grade_id, shift_id, name)
       VALUES ($1, $2, $3, $4, $5, 'A')`, [sectionId, schoolId, yearId, gradeId, shiftId]);
    await pool.query(`INSERT INTO app.enrollments (school_id, student_id, academic_year_id, section_id, valid_from)
       VALUES ($1, $2, $3, $4, $5)`, [schoolId, student, yearId, sectionId, startDate]);
    return { yearId, sectionId };
  }

  async function addHistoryAttendance(date: string, sectionId: string, expectedSnapshot = true) {
    const gateDayId = randomUUID();
    const sessionId = randomUUID();
    const recordedAt = date + 'T12:42:00.000Z';
    await pool.query(`INSERT INTO app.gate_days (id, school_id, school_day, shift_id, state)
       VALUES ($1, $2, $3, $4, 'CLOSED')`, [gateDayId, schoolId, date, shiftId]);
    if (expectedSnapshot) {
      await pool.query(`INSERT INTO app.gate_expected (school_id, gate_day_id, student_id, section_id, enrollment_snapshot)
         VALUES ($1, $2, $3, $4, '{}')`, [schoolId, gateDayId, studentLinkedId, sectionId]);
    }
    await pool.query(`INSERT INTO app.gate_entries (school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at, actor_id)
       VALUES ($1, $2, $3, $4, $5, $5, $6)`, [schoolId, gateDayId, gatePointId, studentLinkedId, recordedAt, adminAccountId]);
    await pool.query(`INSERT INTO app.class_sessions (id, school_id, section_id, school_day, state)
       VALUES ($1, $2, $3, $4, 'CLOSED')`, [sessionId, schoolId, sectionId, date]);
    await pool.query(`INSERT INTO app.class_results (school_id, session_id, student_id, school_day, recorded_at)
       VALUES ($1, $2, $3, $4, $5)`, [schoolId, sessionId, studentLinkedId, date, recordedAt]);
    return sessionId;
  }

  it('elige el año vigente, cambia de padrón y conserva el acceso después de borrar el año histórico', async () => {
    const prior = await addAnnualRoster('2025', '2025-03-01', '2025-12-18');
    const foreign = await addAnnualRoster('2024', '2024-03-01', '2024-12-31', studentForeignId);
    await addHistoryAttendance('2025-11-20', prior.sectionId);
    await addHistoryAttendance('2026-11-24', sectionBId, false);
    await pool.query(`INSERT INTO app.corrections(school_id, context, student_id, school_day, type, status, reason, requested_by)
       VALUES ($1, 'CLASS', $2, '2025-12-22', 'JUSTIFICATION', 'APPROVED', 'Nota sintética', $3)`,
      [schoolId, studentLinkedId, adminAccountId]);
    const history = (month?: string, academicYearId?: string) =>
      portalService.getFamilyOverview(guardianAccountId, schoolId, studentLinkedId, month, { academicYearId });

    const current = await history();
    expect(current.history).toEqual({
      selectedYearId: academicYearId,
      years: [{ id: academicYearId, name: '2026' }, { id: prior.yearId, name: '2025' }],
    });
    expect(current.month).toBe('2026-11');
    expect(current.monthSummary).toMatchObject({ gate: { entries: 1 }, classroom: { present: 1 } });
    const previous = await history('2025-11', prior.yearId);
    expect(previous.history?.selectedYearId).toBe(prior.yearId);
    expect(previous.availableMonths.map(option => option.year)).toEqual(Array(10).fill(2025));
    expect(previous.calendarDays.find(day => day.date === '2025-11-20')).toMatchObject({
      gate: { state: 'ENTRY' }, classroom: { state: 'PRESENT' },
    });
    const fallbackMonth = await history('2026-11', prior.yearId);
    expect(fallbackMonth.month).toBe('2025-12');
    expect(fallbackMonth.calendarDays.find(day => day.date === '2025-12-22')?.publicNotices).toEqual([]);
    expect((await history('2024-11', foreign.yearId)).history?.selectedYearId).toBe(academicYearId);

    const deletion = new AnnualRosterDeletionService(pool, clock, authService, 'synthetic-portal-roster-test-only');
    const preview = await deletion.preview(adminAccountId, schoolId, prior.yearId);
    await pool.query(`INSERT INTO app.account_mfa(account_id, secret) VALUES($1, 'SYNTHETIC') ON CONFLICT DO NOTHING`, [adminAccountId]);
    const sessionToken = authService.createSessionToken({
      accountId: adminAccountId, epoch: 1, expiresAt: clock.now().getTime() + 600_000, mfaVerified: true,
    });
    await deletion.remove(adminAccountId, schoolId, prior.yearId,
      { yearName: '2025', reason: 'Retirar padrón sintético', previewToken: preview.previewToken },
      undefined, { sessionToken, idempotencyKey: randomUUID(), requestHash: 'a'.repeat(64), operationName: 'roster.deletion.post', httpStatus: 200 });

    const after = await history('2025-11', prior.yearId);
    expect(after.history).toEqual({ selectedYearId: academicYearId, years: [{ id: academicYearId, name: '2026' }] });
    expect(after.month).toBe('2026-11');
    expect(after.monthSummary).toMatchObject({ gate: { entries: 1 }, classroom: { present: 1 } });
    expect((await portalService.getFamilyProfile(guardianAccountId, schoolId)).students.map(student => student.id)).toEqual([studentLinkedId]);
  });

  it('separa Puerta, Aula y avisos cuando dos años coinciden en el mismo mes', async () => {
    const prior = await addAnnualRoster('2025', '2025-03-01', '2026-12-15');
    const currentDate = '2026-11-24';
    const sessionId = await addHistoryAttendance(currentDate, sectionBId);
    await addHistoryAttendance('2026-11-23', sectionBId, false);
    await pool.query(`INSERT INTO app.corrections(school_id, context, target_id, student_id, school_day, type, status, reason, requested_by)
       VALUES ($1, 'CLASS', $2, $3, $4, 'JUSTIFICATION', 'APPROVED', 'Nota sintética', $5)`,
      [schoolId, sessionId, studentLinkedId, currentDate, adminAccountId]);

    const previous = await portalService.getFamilyOverview(guardianAccountId, schoolId, studentLinkedId, '2026-11', { academicYearId: prior.yearId });
    expect(previous.calendarDays.find(day => day.date === currentDate)).toMatchObject({ gate: { recordedAt: null }, classroom: { recordedAt: null } });
    expect(previous.monthSummary).toMatchObject({ gate: { entries: 0 }, classroom: { present: 0 }, noticesCount: 0 });

    const selected = await portalService.getFamilyOverview(guardianAccountId, schoolId, studentLinkedId, '2026-11', {});
    expect(selected.history?.selectedYearId).toBe(academicYearId);
    expect(selected.calendarDays.find(day => day.date === currentDate)).toMatchObject({
      gate: { state: 'ENTRY' }, classroom: { state: 'PRESENT' },
    });
    expect(selected.monthSummary).toMatchObject({ gate: { entries: 1 }, classroom: { present: 2 }, noticesCount: 1 });
    await expect(
      portalService.getFamilyOverview(otherGuardianAccountId, schoolId, studentLinkedId, '2026-11', { academicYearId: prior.yearId })
    ).rejects.toThrow(ForbiddenError);
  });

  it('devuelve el perfil propio con datos reales y rechaza roles no apoderados', async () => {
    const profile = await portalService.getFamilyProfile(guardianAccountId, schoolId);
    expect(profile.guardian.email).toBe('apoderado.st26@colegio-st26.test');
    expect(profile.guardian.phone).toBe('+51 900 111 222');
    expect(profile.guardian.isPrimaryContactAny).toBe(true);
    expect(profile.school.gateEnabled).toBe(true);
    expect(profile.school.classEnabled).toBe(true);
    expect(profile.school.today).toBe(todayStr);
    expect(profile.students).toHaveLength(1);
    expect(profile.students[0].id).toBe(studentLinkedId);
    expect(profile.students[0].sectionLabel).toContain('2.º B');

    await expect(portalService.getFamilyProfile(teacherAccountId, schoolId)).rejects.toThrow(ForbiddenError);
    await expect(portalService.getFamilyProfile(adminAccountId, schoolId)).rejects.toThrow(ForbiddenError);
  });

  it('bloquea IDOR sin revelar existencia de estudiantes ajenos y corta acceso al revocar vínculo', async () => {
    await expect(
      portalService.getFamilyOverview(guardianAccountId, schoolId, studentForeignId, '2026-11')
    ).rejects.toThrow(ForbiddenError);

    await expect(
      portalService.getFamilyOverview(guardianAccountId, schoolId, randomUUID(), '2026-11')
    ).rejects.toThrow(ForbiddenError);

    // Revocar vínculo corta acceso de inmediato
    await pool.query(
      `UPDATE app.guardian_student_links SET status = 'REVOKED', revocation_reason = 'Prueba' WHERE id = $1`,
      [link1Id]
    );
    await expect(
      portalService.getFamilyOverview(guardianAccountId, schoolId, studentLinkedId, '2026-11')
    ).rejects.toThrow(ForbiddenError);
  });

  it('preserva sección histórica, feriados, notas públicas saneadas, resumen mensual y no infiere falta en lista abierta', async () => {
    // Feriado 2026-11-01
    await pool.query(
      `INSERT INTO app.calendar_days (school_id, academic_year_id, date, is_school_day, day_type, description)
       VALUES ($1, $2, '2026-11-01', FALSE, 'HOLIDAY', 'Todos los Santos')`,
      [schoolId, academicYearId]
    );

    // Sesión cerrada histórica en 2.º A el 2026-11-17 (PRESENT)
    const histSessionId = randomUUID();
    await pool.query(
      `INSERT INTO app.class_sessions (id, school_id, section_id, school_day, state, quality_status, owner_id, closed_at)
       VALUES ($1, $2, $3, '2026-11-17', 'CLOSED', 'NORMAL', $4, '2026-11-17T14:00:00Z')`,
      [histSessionId, schoolId, sectionAId, teacherAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status, recorded_at, actor_id)
       VALUES ($1, $2, $3, '2026-11-17', 'PRESENT', 'ON_TIME', 'NONE', 'QR', 'ACTIVE', '2026-11-17T13:05:00Z', $4)`,
      [schoolId, histSessionId, studentLinkedId, teacherAccountId]
    );

    // Sesión abierta HOY (2026-11-25) en 2.º B con ausencia provisional SYSTEM_CLOSURE -> debe mostrarse PENDING
    const openSessionId = randomUUID();
    await pool.query(
      `INSERT INTO app.class_sessions (id, school_id, section_id, school_day, state, quality_status, owner_id)
       VALUES ($1, $2, $3, '2026-11-25', 'OPEN', 'NORMAL', $4)`,
      [openSessionId, schoolId, sectionBId, teacherAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status, recorded_at, actor_id)
       VALUES ($1, $2, $3, '2026-11-25', 'ABSENT', 'UNDETERMINED', 'NONE', 'SYSTEM_CLOSURE', 'ACTIVE', '2026-11-25T13:10:00Z', $4)`,
      [schoolId, openSessionId, studentLinkedId, teacherAccountId]
    );

    // Ingreso en Puerta HOY (2026-11-25) puntual a las 07:42 Lima (12:42 UTC)
    const gateDayId = randomUUID();
    await pool.query(
      `INSERT INTO app.gate_days (id, school_id, shift_id, school_day, state, opened_by)
       VALUES ($1, $2, $3, '2026-11-25', 'OPEN', $4)`,
      [gateDayId, schoolId, shiftId, adminAccountId]
    );
    await pool.query(
      `INSERT INTO app.gate_entries (school_id, gate_day_id, gate_point_id, student_id, punctuality, method, status, observed_at, recorded_at, effective_arrival_at, actor_id)
       VALUES ($1, $2, $3, $4, 'ON_TIME', 'QR', 'ACTIVE', '2026-11-25T12:42:00Z', '2026-11-25T12:42:00Z', '2026-11-25T12:42:00Z', $5)`,
      [schoolId, gateDayId, gatePointId, studentLinkedId, adminAccountId]
    );

    // Justificación aprobada el 2026-11-12 con motivo interno confidencial que NO debe filtrarse
    await pool.query(
      `INSERT INTO app.corrections (school_id, context, student_id, school_day, type, status, reason, decision_reason, requested_by, decided_by, decided_at)
       VALUES ($1, 'CLASS', $2, '2026-11-12', 'JUSTIFICATION', 'APPROVED',
               'MOTIVO INTERNO CONFIDENCIAL DOCENTE', 'NOTA INTERNA ADMIN PRIVADA',
               $3, $4, '2026-11-13T15:00:00Z')`,
      [schoolId, studentLinkedId, teacherAccountId, adminAccountId]
    );

    // Suspensión exclusiva de la sección ajena (2.º A) el 2026-11-25 cuando el estudiante ya está en 2.º B:
    // NO debe ocultar su jornada ni filtrar el motivo de la otra sección.
    await pool.query(
      `INSERT INTO app.calendar_overrides (school_id, academic_year_id, start_date, end_date, scope_type, scope_id, kind, precedence, reason, is_school_day, status)
       VALUES ($1, $2, '2026-11-25', '2026-11-25', 'SECTION', $3, 'SUSPENSION', 4, 'SUSPENSION PRIVADA OTRA SECCION', FALSE, 'ACTIVE'),
              ($1, $2, '2026-11-21', '2026-11-21', 'SCHOOL', NULL, 'MAKEUP_DAY', 1, 'Jornada de recuperación sábado', TRUE, 'ACTIVE')`,
      [schoolId, academicYearId, sectionAId]
    );

    const overview = await portalService.getFamilyOverview(guardianAccountId, schoolId, studentLinkedId, '2026-11');

    // Meses dinámicos del año escolar 2026 (marzo a diciembre = 10 meses)
    expect(overview.availableMonths).toHaveLength(10);
    expect(overview.availableMonths[0].ym).toBe('2026-03');
    expect(overview.availableMonths[9].ym).toBe('2026-12');

    // Hoy: Puerta registrada y Aula en curso (jamás falta), sin contaminación del override de 2.º A
    expect(overview.todayRecord.isSchoolDay).toBe(true);
    expect(overview.todayRecord.gate.state).toBe('ENTRY');
    expect(overview.todayRecord.gate.localTime).toContain('7:42');
    expect(overview.todayRecord.classroom.state).toBe('PENDING');

    // MAKEUP_DAY sábado 2026-11-21 se clasifica como REGULAR y día lectivo
    const nov21 = overview.calendarDays.find((d) => d.date === '2026-11-21')!;
    expect(nov21.isSchoolDay).toBe(true);
    expect(nov21.dayType).toBe('REGULAR');

    // Sección histórica 2.º A preservada el 17 nov
    const nov17 = overview.calendarDays.find((d) => d.date === '2026-11-17')!;
    expect(nov17.isHistoricalSection).toBe(true);
    expect(nov17.sectionLabel).toContain('2.º A');
    expect(nov17.classroom.state).toBe('PRESENT');

    // Feriado reflejado
    const nov01 = overview.calendarDays.find((d) => d.date === '2026-11-01')!;
    expect(nov01.holidayName).toBe('Todos los Santos');
    expect(nov01.isSchoolDay).toBe(false);
    expect(overview.monthSummary.holidaysCount).toBe(1);

    // Justificación pública saneada (sin fugas de notas internas ni motivos de overrides ajenos)
    const nov12 = overview.calendarDays.find((d) => d.date === '2026-11-12')!;
    expect(nov12.publicNotices).toHaveLength(1);
    expect(nov12.publicNotices[0].title).toBe('Justificación aprobada por el colegio');
    const serialized = JSON.stringify(overview);
    expect(serialized).not.toContain('MOTIVO INTERNO CONFIDENCIAL DOCENTE');
    expect(serialized).not.toContain('NOTA INTERNA ADMIN PRIVADA');
    expect(serialized).not.toContain('SUSPENSION PRIVADA OTRA SECCION');

    // Resumen numérico del mes + hito de cambio de sección
    expect(overview.monthSummary.gate?.entries).toBe(1);
    expect(overview.monthSummary.classroom?.present).toBe(1);
    expect(overview.milestones.some((m) => m.kind === 'SECTION_CHANGE')).toBe(true);
  });

  it('respeta los interruptores independientes de Puerta y Aula del colegio (DEC-20)', async () => {
    const gateDayId = randomUUID();
    await pool.query(
      `INSERT INTO app.gate_days (id, school_id, shift_id, school_day, state, opened_by)
       VALUES ($1, $2, $3, '2026-11-25', 'OPEN', $4)`,
      [gateDayId, schoolId, shiftId, adminAccountId]
    );
    await pool.query(
      `INSERT INTO app.gate_entries (school_id, gate_day_id, gate_point_id, student_id, punctuality, method, status, observed_at, recorded_at, effective_arrival_at, actor_id)
       VALUES ($1, $2, $3, $4, 'ON_TIME', 'QR', 'ACTIVE', '2026-11-25T12:40:00Z', '2026-11-25T12:40:00Z', '2026-11-25T12:40:00Z', $5)`,
      [schoolId, gateDayId, gatePointId, studentLinkedId, adminAccountId]
    );

    // Modo Solo Puerta
    await pool.query(`UPDATE app.schools SET gate_enabled = TRUE, class_enabled = FALSE WHERE id = $1`, [schoolId]);
    const onlyGate = await portalService.getFamilyOverview(guardianAccountId, schoolId, studentLinkedId, '2026-11');
    expect(onlyGate.school.gateEnabled).toBe(true);
    expect(onlyGate.school.classEnabled).toBe(false);
    expect(onlyGate.todayRecord.gate.state).toBe('ENTRY');
    expect(onlyGate.todayRecord.classroom.state).toBe('DISABLED');
    expect(onlyGate.monthSummary.classroom).toBeNull();
    expect(onlyGate.monthSummary.gate?.entries).toBe(1);

    // Modo Solo Aula
    await pool.query(`UPDATE app.schools SET gate_enabled = FALSE, class_enabled = TRUE WHERE id = $1`, [schoolId]);
    const onlyClass = await portalService.getFamilyOverview(guardianAccountId, schoolId, studentLinkedId, '2026-11');
    expect(onlyClass.school.gateEnabled).toBe(false);
    expect(onlyClass.school.classEnabled).toBe(true);
    expect(onlyClass.todayRecord.gate.state).toBe('DISABLED');
    expect(onlyClass.todayRecord.classroom.state).toBe('PENDING');
    expect(onlyClass.monthSummary.gate).toBeNull();
  });
});
