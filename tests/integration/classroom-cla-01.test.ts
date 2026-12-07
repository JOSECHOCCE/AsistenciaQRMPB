import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-CLA-01: Sesiones diarias esperadas en aula (RF-CLA-01, TC-CLA-01-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000051';
  const adminEmail = 'admin.cla01@colegio-test.edu.pe';
  const teacher1Email = 'docente1.cla01@colegio-test.edu.pe';
  const teacher2Email = 'docente2.cla01@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.cla01@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacher1AccountId: string;
  let teacher2AccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftMananaId: string;
  let sectionAId: string;
  let sectionBId: string;

  let studentA1Id: string;
  let studentA2ExemptId: string;
  let studentB1Id: string;

  async function createAccount(
    email: string,
    pass: string,
    role: string,
    gNames: string,
    fNames: string
  ) {
    const passwordHash = authService.hashPassword(pass);
    const res = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, $2, $3, TRUE, 1, $4)
      ON CONFLICT (email) DO UPDATE SET password_hash = $4, active = TRUE
      RETURNING id`,
      [email, gNames, fNames, passwordHash]
    );
    const id = res.rows[0].id;
    await pool.query(`DELETE FROM app.account_roles WHERE account_id = $1`, [id]);
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, $3, '2026-01-01')`,
      [id, schoolId, role]
    );
    return { id, email };
  }

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-02T12:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    classroomService = new ClassroomService(pool, clock, authService, structureService, studentService);

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Classroom Foundation Test', 'America/Lima', 'ACTIVE', 'soporte@cla01.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.exemptions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 3. Cuentas
    const adminAcc = await createAccount(adminEmail, 'AdminPassCla01!', 'ADMIN', 'Admin', 'Classroom01');
    adminAccountId = adminAcc.id;

    const t1Acc = await createAccount(teacher1Email, 'TeachPassCla01!', 'TEACHER', 'Docente1', 'Classroom01');
    teacher1AccountId = t1Acc.id;

    const t2Acc = await createAccount(teacher2Email, 'TeachPassCla01!', 'TEACHER', 'Docente2', 'Classroom01');
    teacher2AccountId = t2Acc.id;

    const guardAcc = await createAccount(guardianEmail, 'GuardPassCla01!', 'GUARDIAN', 'Apoderado', 'Classroom01');
    guardianAccountId = guardAcc.id;

    // 4. Estructura Escolar
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levPri = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    levelId = levPri.rows[0].id;

    const shiftM = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Mañana', 'MAN', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftM.rows[0].id;

    const gradePri = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '3.° Primaria', '3PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradePri.rows[0].id;

    // Sección A (Asignada a Docente 1 como Tutor)
    const secA = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3.° A', '3PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secA.rows[0].id;

    // Sección B (Asignada a Docente 2 como Tutor)
    const secB = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3.° B', '3PRI-B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionBId = secB.rows[0].id;

    // Asignaciones de personal (Tutor de sección)
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, account_id, section_id, role_type, valid_from, assigned_by, status, version)
       VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', $4, 'ACTIVE', 1)`,
      [schoolId, teacher1AccountId, sectionAId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, account_id, section_id, role_type, valid_from, assigned_by, status, version)
       VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', $4, 'ACTIVE', 1)`,
      [schoolId, teacher2AccountId, sectionBId, adminAccountId]
    );

    // 5. Horario versionado de aula para el turno
    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'CLASS', 'SHIFT', $2, '2026-03-01', '08:00:00', '08:15:00', '13:00:00', 'ROLL_CALL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    // 6. Alumnos matriculados
    // Sección A: Alumno 1
    const stuA1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA01-A1',
      givenNames: 'Lucia',
      familyNames: 'Benitez Castro',
    });
    studentA1Id = stuA1.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, studentA1Id, sectionAId, academicYearId]
    );

    // Sección A: Alumno 2 (Exento de asistencia en aula)
    const stuA2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA01-A2',
      givenNames: 'Gabriel',
      familyNames: 'Salas Rojas',
    });
    studentA2ExemptId = stuA2.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, studentA2ExemptId, sectionAId, academicYearId]
    );
    await pool.query(
      `INSERT INTO app.exemptions (
         school_id, student_id, context, start_date, end_date, reason, status, version
       ) VALUES ($1, $2, 'CLASS', '2026-03-01', '2026-03-31', 'Dispensa médica temporal de aula', 'APPROVED', 1)`,
      [schoolId, studentA2ExemptId]
    );

    // Sección B: Alumno 1
    const stuB1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA01-B1',
      givenNames: 'Pedro',
      familyNames: 'Ramirez Ortiz',
    });
    studentB1Id = stuB1.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, studentB1Id, sectionBId, academicYearId]
    );
  });

  describe('TC-CLA-01-P: Escenario Positivo — Materialización y consulta de sesiones esperadas', () => {
    it('DEC-17 crea una sola lista sin adjuntar el horario histórico de aula', async () => {
      const first = await classroomService.listClassSessions(teacher1AccountId, schoolId, { schoolDay: '2026-03-02' });
      const again = await classroomService.listClassSessions(teacher1AccountId, schoolId, { schoolDay: '2026-03-02' });
      expect(first.items).toHaveLength(1);
      expect(again.items[0].id).toBe(first.items[0].id);
      expect(first.items[0].scheduleVersionId).toBeNull();
      const rows = await pool.query('SELECT schedule_version_id FROM app.class_sessions WHERE school_id = $1 AND section_id = $2 AND school_day = $3', [schoolId, sectionAId, '2026-03-02']);
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].schedule_version_id).toBeNull();
    });

    it('debe permitir que un docente liste exclusivamente sus secciones asignadas en estado PLANNED y que un ADMIN liste todas las secciones', async () => {
      // 1. Docente 1 lista sesiones diarias para la fecha lectiva
      const t1Sessions = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
        schoolDay: '2026-03-02',
      });

      expect(t1Sessions.items.length).toBe(1);
      const sessionA = t1Sessions.items[0];
      expect(sessionA.sectionId).toBe(sectionAId);
      expect(sessionA.state).toBe('PLANNED');
      expect(sessionA.qualityStatus).toBe('NORMAL');
      expect(sessionA.ownerId).toBeNull();
      expect(sessionA.schoolDay).toBe('2026-03-02');

      // 2. Administrador lista sesiones diarias: ve ambas secciones (A y B)
      const adminSessions = await classroomService.listClassSessions(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
      });

      expect(adminSessions.items.length).toBe(2);
      const ids = adminSessions.items.map((s) => s.sectionId);
      expect(ids).toContain(sectionAId);
      expect(ids).toContain(sectionBId);

      // 3. Filtrar por estado:
      // Filtrar por PLANNED debe retornar las sesiones
      const plannedList = await classroomService.listClassSessions(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
        state: 'PLANNED',
      });
      expect(plannedList.items.length).toBe(2);

      // Filtrar por OPEN o CLOSED debe retornar lista vacía
      const openList = await classroomService.listClassSessions(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
        state: 'OPEN',
      });
      expect(openList.items.length).toBe(0);

      const closedList = await classroomService.listClassSessions(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
        state: 'CLOSED',
      });
      expect(closedList.items.length).toBe(0);
    });

    it('debe consultar el padrón esperado inmutable (class_roster) identificando estudiantes activos y exentos', async () => {
      // Materializar sesiones
      const sessions = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
        schoolDay: '2026-03-02',
      });
      const sessionId = sessions.items[0].id;

      // Consultar padrón esperado de la sesión de aula
      const roster = await classroomService.getClassRoster(teacher1AccountId, schoolId, sessionId);

      expect(roster.items.length).toBe(2);

      const a1 = roster.items.find((s) => s.studentId === studentA1Id);
      expect(a1).toBeDefined();
      expect(a1?.code).toBe('EST-CLA01-A1');
      expect(a1?.exempt).toBe(false);

      const a2 = roster.items.find((s) => s.studentId === studentA2ExemptId);
      expect(a2).toBeDefined();
      expect(a2?.code).toBe('EST-CLA01-A2');
      expect(a2?.exempt).toBe(true);
      expect(a2?.exemptionReason).toBe('Dispensa médica temporal de aula');
    });

    it('distingue una lista pendiente de estudiantes no registrados al cerrar y conserva resultados históricos', async () => {
      const sessions = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
        schoolDay: '2026-03-02',
        sectionId: sectionAId,
      });
      const sessionId = sessions.items[0].id;
      const planned = await classroomService.getClassRoster(teacher1AccountId, schoolId, sessionId);
      expect(planned.items.find((item) => item.studentId === studentA1Id)?.attendanceState).toBe('PENDING');
      expect(planned.items.find((item) => item.studentId === studentA2ExemptId)?.attendanceState).toBe('EXEMPT');

      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, time_source, method)
         VALUES ($1, $2, $3, '2026-03-02', 'PRESENT', 'UNDETERMINED', 'NONE', 'MANUAL')`,
        [schoolId, sessionId, studentA2ExemptId]
      );
      const exemptPresent = await classroomService.getClassRoster(teacher1AccountId, schoolId, sessionId);
      expect(exemptPresent.items.find((item) => item.studentId === studentA2ExemptId)?.attendanceState).toBe('PRESENT');
      await pool.query(`UPDATE app.class_results SET presence = 'PENDING_REVIEW' WHERE session_id = $1 AND student_id = $2`, [sessionId, studentA2ExemptId]);
      const exemptReview = await classroomService.getClassRoster(teacher1AccountId, schoolId, sessionId);
      expect(exemptReview.items.find((item) => item.studentId === studentA2ExemptId)?.attendanceState).toBe('REQUIRES_REVIEW');

      await pool.query(`UPDATE app.class_sessions SET state = 'CLOSED' WHERE id = $1`, [sessionId]);
      const closed = await classroomService.getClassRoster(teacher1AccountId, schoolId, sessionId);
      expect(closed.items.find((item) => item.studentId === studentA1Id)?.attendanceState).toBe('NOT_REGISTERED');

      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, time_source, method)
         VALUES ($1, $2, $3, '2026-03-02', 'PRESENT', 'UNDETERMINED', 'NONE', 'MANUAL')`,
        [schoolId, sessionId, studentA1Id]
      );
      const present = await classroomService.getClassRoster(teacher1AccountId, schoolId, sessionId);
      expect(present.items.find((item) => item.studentId === studentA1Id)?.attendanceState).toBe('PRESENT');

      await pool.query(`UPDATE app.class_results SET presence = 'ABSENT' WHERE session_id = $1 AND student_id = $2`, [sessionId, studentA1Id]);
      const historic = await classroomService.getClassRoster(teacher1AccountId, schoolId, sessionId);
      expect(historic.items.find((item) => item.studentId === studentA1Id)?.attendanceState).toBe('HISTORICAL');
      const stored = await pool.query(`SELECT presence FROM app.class_results WHERE session_id = $1 AND student_id = $2`, [sessionId, studentA1Id]);
      expect(stored.rows[0].presence).toBe('ABSENT');
    });

    it('debe obtener el detalle de una sesión por su ID (getClassSession)', async () => {
      const sessions = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
        schoolDay: '2026-03-02',
      });
      const sessionId = sessions.items[0].id;

      const session = await classroomService.getClassSession(teacher1AccountId, schoolId, sessionId);
      expect(session.id).toBe(sessionId);
      expect(session.sectionId).toBe(sectionAId);
      expect(session.state).toBe('PLANNED');
      expect(session.ownershipVersion).toBe(0);
    });
  });

  describe('TC-CLA-01-N: Escenario Negativo y Reglas Obligatorias', () => {
    it('REGLA CRÍTICA NORMADA: Sesión no iniciada (PLANNED) jamás crea registros de ausencias', async () => {
      // Materializar sesión en PLANNED
      await classroomService.listClassSessions(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
      });

      // Comprobar que en la base de datos NO existen ausencias ni registros de asistencia de aula generados
      const tableCheck = await pool.query(`SELECT to_regclass('app.class_results') as tbl`);
      if (tableCheck.rows[0].tbl) {
        const resultsCount = await pool.query(
          `SELECT count(*) FROM app.class_results WHERE school_id = $1`,
          [schoolId]
        );
        expect(Number(resultsCount.rows[0].count)).toBe(0);
      } else {
        expect(tableCheck.rows[0].tbl).toBeNull();
      }
    });

    it('debe rechazar con ForbiddenError si un docente ajeno intenta consultar el padrón de una sección no asignada', async () => {
      // Materializar sesión A
      const sessions = await classroomService.listClassSessions(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
      });
      const sessionA = sessions.items.find((s) => s.sectionId === sectionAId)!;

      // Docente 2 (tutor de sección B) intenta acceder al padrón de la Sección A
      await expect(
        classroomService.getClassRoster(teacher2AccountId, schoolId, sessionA.id)
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar con ForbiddenError si un rol no autorizado (apoderado) intenta listar o consultar sesiones de aula', async () => {
      await expect(
        classroomService.listClassSessions(guardianAccountId, schoolId, {
          schoolDay: '2026-03-02',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar con NotFoundError si se solicita una sesión inexistente', async () => {
      await expect(
        classroomService.getClassSession(adminAccountId, schoolId, '00000000-0000-0000-0000-000000000999')
      ).rejects.toThrow(NotFoundError);
    });
  });
});
