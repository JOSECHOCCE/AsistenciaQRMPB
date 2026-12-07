import { seedClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool, getMigrationPool } from '../../src/server/db/pool.js';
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

describe('T-CLA-02: Inicio exclusivo de sesión en aula (RF-CLA-02, TC-CLA-02-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000052';
  const adminEmail = 'admin.cla02@colegio-test.edu.pe';
  const teacher1Email = 'docente1.cla02@colegio-test.edu.pe';
  const teacher2Email = 'docente2.cla02@colegio-test.edu.pe';
  const teacherForeignEmail = 'docente.ajeno.cla02@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.cla02@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacher1AccountId: string;
  let teacher2AccountId: string;
  let teacherForeignAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;
  let sectionEmptyId: string;

  let sessionAId: string;
  let sessionEmptyId: string;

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
       VALUES ($1, 'Colegio Classroom Exclusive Start Test', 'America/Lima', 'ACTIVE', 'soporte@cla02.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cla02%')`).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.session_transfers WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_overrides WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.exemptions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await getMigrationPool().query(`DELETE FROM app.classroom_windows WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 3. Cuentas
    const adminAcc = await createAccount(adminEmail, 'AdminPassCla02!', 'ADMIN', 'Admin', 'Cla02');
    adminAccountId = adminAcc.id;

    const t1Acc = await createAccount(teacher1Email, 'TeachPassCla02!', 'TEACHER', 'Docente1', 'Cla02');
    teacher1AccountId = t1Acc.id;

    const t2Acc = await createAccount(teacher2Email, 'TeachPassCla02!', 'TEACHER', 'Docente2', 'Cla02');
    teacher2AccountId = t2Acc.id;

    const tForeignAcc = await createAccount(teacherForeignEmail, 'TeachPassCla02!', 'TEACHER', 'DocenteAjeno', 'Cla02');
    teacherForeignAccountId = tForeignAcc.id;

    const guardAcc = await createAccount(guardianEmail, 'GuardPassCla02!', 'GUARDIAN', 'Apoderado', 'Cla02');
    guardianAccountId = guardAcc.id;

    // 4. Estructura Escolar
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Mañana', 'TM', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '1er Grado Primaria', '1PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    // Sección A (con estudiantes)
    const secARes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Sección 1A', '1A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secARes.rows[0].id;

    // Sección Vacía (sin estudiantes)
    const secEmptyRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Sección Vacía', '1VAC', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionEmptyId = secEmptyRes.rows[0].id;

    // 5. Horario activo de aula
    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from,
         open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'CLASS', 'SHIFT', $2, '2026-03-01', '07:45', '08:00', '13:00', 'ROLL_CALL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    // 6. Asignaciones de personal (T1 es TUTOR de Sección A, T2 es SUBSTITUTE de Sección A)
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, valid_from, valid_to, assigned_by, status
       ) VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', NULL, $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacher1AccountId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, valid_from, valid_to, assigned_by, status
       ) VALUES ($1, $2, $3, 'SUBSTITUTE', '2026-03-01', NULL, $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacher2AccountId, adminAccountId]
    );

    // 7. Estudiantes sintéticos en Sección A
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA02-01',
      givenNames: 'Mateo',
      familyNames: 'Vargas Silva',
    });
    const student1Id = stu1.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, student1Id]
    );

    // 8. Materializar sesiones planificadas
    const pageA = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
      schoolDay: '2026-03-02',
    });
    sessionAId = pageA.items[0].id;

    const pageAll = await classroomService.listClassSessions(adminAccountId, schoolId, {
      schoolDay: '2026-03-02',
    });
    const emptyItem = pageAll.items.find((item) => item.sectionId === sectionEmptyId);
    sessionEmptyId = emptyItem!.id;
  });

  describe('TC-CLA-02-P: Escenario Positivo — Inicio exclusivo de sesión y fijación de dueño', () => {
    it('requires an effective Aula window without changing the planned list or its roster', async () => {
      await getMigrationPool().query(`DELETE FROM app.classroom_windows WHERE school_id=$1`, [schoolId]);
      const before = (await pool.query(`SELECT state,version,owner_id,attendance_ends_at FROM app.class_sessions WHERE id=$1`, [sessionAId])).rows[0];
      const roster = (await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_roster WHERE session_id=$1`, [sessionAId])).rows[0];
      const teacher = await classroomService.getClassroomBoard(teacher1AccountId, schoolId, { mode: 'teacher' });
      expect(teacher.availableSections).toEqual([]);
      expect(teacher.lockedSections).toEqual([]);
      const board = await classroomService.getClassroomBoard(adminAccountId, schoolId, { mode: 'admin' });
      expect(board.availableSections.find(item => item.sessionId === sessionAId))
        .toMatchObject({ canStart: false, windowStatus: 'UNCONFIGURED' });
      await expect(classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, { expectedVersion: before.version }))
        .rejects.toMatchObject({ code: 'AULA_WINDOW_NOT_CONFIGURED' });
      expect((await pool.query(`SELECT state,version,owner_id,attendance_ends_at FROM app.class_sessions WHERE id=$1`, [sessionAId])).rows[0]).toEqual(before);
      expect((await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_roster WHERE session_id=$1`, [sessionAId])).rows[0]).toEqual(roster);
      expect((await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_results WHERE session_id=$1`, [sessionAId])).rows[0].count).toBe(0);
    });

    it('offers the section only within its Aula shift window and pins the end when opened', async () => {
      await pool.query(
        `INSERT INTO app.classroom_windows (school_id, shift_id, effective_from, open_time, close_time, version)
         VALUES ($1,$2,'2026-03-02','07:20','07:50',1)`, [schoolId, shiftMananaId]
      );
      const before = await classroomService.getClassroomBoard(teacher1AccountId, schoolId);
      expect(before.availableSections).toEqual([]);
      expect(before.lockedSections).toEqual([]);
      expect(before.nextOpeningAt).toBe('2026-03-02T12:20:00.000Z');
      await expect(classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, { expectedVersion: 1 }))
        .rejects.toMatchObject({ code: 'AULA_OUTSIDE_WINDOW' });

      clock.set('2026-03-02T12:20:00.000Z');
      const opened = await classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, { expectedVersion: 1 });
      expect(opened.state).toBe('OPEN');
      const { rows } = await pool.query('SELECT attendance_ends_at FROM app.class_sessions WHERE id=$1', [sessionAId]);
      expect(rows[0].attendance_ends_at.toISOString()).toBe('2026-03-02T12:50:00.000Z');
    });

    it('hides previous-year lists and rejects starting them after the academic year changes', async () => {
      await pool.query(
        `INSERT INTO app.calendar_days (school_id, academic_year_id, date, is_school_day, day_type)
         VALUES ($1, $2, '2026-03-02', TRUE, 'REGULAR') ON CONFLICT DO NOTHING`,
        [schoolId, academicYearId]
      );
      await pool.query(
        `UPDATE app.academic_years SET start_date='2026-02-01', end_date='2026-03-01' WHERE id=$1`,
        [academicYearId]
      );
      const currentYear = await pool.query(
        `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
         VALUES ($1, 'Current year', '2026-03-02', '2026-12-20', 'OPEN') RETURNING id`, [schoolId]
      );
      const currentSection = await pool.query(
        `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code)
         SELECT school_id, $2, grade_id, shift_id, name, 'CURRENT-A'
         FROM app.sections WHERE id=$1 RETURNING id`, [sectionAId, currentYear.rows[0].id]
      );
      const currentStudent = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-CLA02-CURRENT', givenNames: 'Elena', familyNames: 'Paz Ríos',
      });
      await pool.query(
        `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from)
         VALUES ($1,$2,$3,$4,'ACTIVE','2026-03-02')`,
        [schoolId, currentYear.rows[0].id, currentSection.rows[0].id, currentStudent.id]
      );

      const board = await classroomService.getClassroomBoard(teacher1AccountId, schoolId);
      expect(board.availableSections.map((item) => item.sectionId)).toEqual([currentSection.rows[0].id]);
      const list = await classroomService.listClassSessions(adminAccountId, schoolId);
      expect(list.items.map((item) => item.sectionId)).toEqual([currentSection.rows[0].id]);
      await expect(classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, {
        expectedVersion: 1,
      })).rejects.toMatchObject({ code: 'ATTENDANCE_YEAR_MISMATCH' });

      const opened = await classroomService.startClassSession(teacher1AccountId, schoolId, board.availableSections[0].sessionId, {
        expectedVersion: 1,
      });
      expect(opened.state).toBe('OPEN');
      const oldSession = await pool.query('SELECT state FROM app.class_sessions WHERE id=$1', [sessionAId]);
      expect(oldSession.rows[0].state).toBe('PLANNED');
    });

    it('DEC-17 inicia la lista fuera del horario histórico sin vincularlo', async () => {
      clock.advance(12 * 60 * 60 * 1000);
      const opened = await classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, { expectedVersion: 1 });
      expect(opened.state).toBe('OPEN');
      expect(opened.ownerId).toBe(teacher1AccountId);
      expect(opened.scheduleVersionId).toBeNull();
      const result = await pool.query('SELECT state, schedule_version_id FROM app.class_sessions WHERE id = $1', [sessionAId]);
      expect(result.rows[0]).toMatchObject({ state: 'OPEN', schedule_version_id: null });
    });

    it('DEC-17 conserva la referencia histórica de una sesión ya planificada', async () => {
      const schedule = await pool.query("SELECT id FROM app.schedules WHERE school_id = $1 AND context = 'CLASS'", [schoolId]);
      const historicalId = schedule.rows[0].id;
      await pool.query('UPDATE app.class_sessions SET schedule_version_id = $1 WHERE id = $2', [historicalId, sessionAId]);
      const opened = await classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, { expectedVersion: 1 });
      expect(opened.state).toBe('OPEN');
      expect(opened.scheduleVersionId).toBe(historicalId);
    });

    it('debe permitir que el primer responsable autorizado inicie la sesión, obteniendo estado OPEN y ownershipVersion = 1', async () => {
      const openedSession = await classroomService.startClassSession(
        teacher1AccountId,
        schoolId,
        sessionAId,
        { expectedVersion: 1 }
      );

      expect(openedSession).toBeDefined();
      expect(openedSession.id).toBe(sessionAId);
      expect(openedSession.state).toBe('OPEN');
      expect(openedSession.ownerId).toBe(teacher1AccountId);
      expect(openedSession.ownershipVersion).toBe(1);
      expect(openedSession.openedAt).toBe('2026-03-02T12:00:00.000Z');
      expect(openedSession.version).toBe(2);

      // Verificar persistencia en base de datos
      const dbRes = await pool.query(
        `SELECT state, owner_id, ownership_version, opened_by, opened_at, version
         FROM app.class_sessions WHERE id = $1`,
        [sessionAId]
      );
      expect(dbRes.rows[0].state).toBe('OPEN');
      expect(dbRes.rows[0].owner_id).toBe(teacher1AccountId);
      expect(dbRes.rows[0].ownership_version).toBe(1);
      expect(dbRes.rows[0].opened_by).toBe(teacher1AccountId);
      expect(dbRes.rows[0].version).toBe(2);

      // Verificar evento de auditoría
      const auditRes = await pool.query(
        `SELECT action, actor_id, object_type, object_id
         FROM app.audit_events
         WHERE school_id = $1 AND action = 'CLASS_SESSION_STARTED' AND object_id = $2
         ORDER BY occurred_at DESC
         LIMIT 1`,
        [schoolId, sessionAId]
      );
      expect(auditRes.rows.length).toBe(1);
      expect(auditRes.rows[0].actor_id).toBe(teacher1AccountId);
      expect(auditRes.rows[0].object_id).toBe(sessionAId);
    });

    it('debe responder idempotentemente si el mismo docente vuelve a llamar con la sesión ya abierta', async () => {
      const session1 = await classroomService.startClassSession(
        teacher1AccountId,
        schoolId,
        sessionAId,
        { expectedVersion: 1 }
      );
      expect(session1.state).toBe('OPEN');

      // Segundo intento por el mismo docente
      const session2 = await classroomService.startClassSession(
        teacher1AccountId,
        schoolId,
        sessionAId,
        { expectedVersion: 1 }
      );

      expect(session2.id).toBe(sessionAId);
      expect(session2.state).toBe('OPEN');
      expect(session2.ownerId).toBe(teacher1AccountId);
      expect(session2.ownershipVersion).toBe(1);
    });

    it('debe permitir que un ADMIN inicie la sesión de aula directamente', async () => {
      const openedSession = await classroomService.startClassSession(
        adminAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: 1 }
      );

      expect(openedSession.state).toBe('OPEN');
      expect(openedSession.ownerId).toBe(adminAccountId);
      expect(openedSession.ownershipVersion).toBe(1);
    });
  });

  describe('TC-CLA-02-N: Escenario Negativo — Concurrencia, autorizaciones y bloqueos', () => {
    it('REGLA CRÍTICA NORMADA: Dos inicios concurrentes no crean dueños duplicados; rechaza al segundo responsable con ConflictError', async () => {
      // T1 inicia primero
      await classroomService.startClassSession(
        teacher1AccountId,
        schoolId,
        sessionAId,
        { expectedVersion: 1 }
      );

      // T2 (sustituto) intenta iniciar la misma sesión ya en curso
      await expect(
        classroomService.startClassSession(
          teacher2AccountId,
          schoolId,
          sessionAId,
          { expectedVersion: 1 }
        )
      ).rejects.toThrow(ConflictError);

      // Verificar que el dueño sigue siendo exclusivamente T1
      const dbRes = await pool.query(
        `SELECT owner_id, ownership_version FROM app.class_sessions WHERE id = $1`,
        [sessionAId]
      );
      expect(dbRes.rows[0].owner_id).toBe(teacher1AccountId);
      expect(dbRes.rows[0].ownership_version).toBe(1);
    });

    it('DEC-21: rechaza con ForbiddenError a un docente de otra institución, pero permite a un docente del mismo colegio iniciar una sección PLANNED sin asignación previa', async () => {
      // Docente de otra institución no puede iniciar sesión en schoolId
      const otherSchoolId = '00000000-0000-4000-8000-000000000099';
      await pool.query(
        `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
         VALUES ($1, 'Otra Institucion Test', 'America/Lima', 'ACTIVE', 'soporte@otra.edu.pe', 1)
         ON CONFLICT (id) DO NOTHING`,
        [otherSchoolId]
      );
      const extPass = authService.hashPassword('ExtPassCla02!');
      const extRes = await pool.query(
        `INSERT INTO app.accounts (auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash)
         VALUES ('LOCAL', 'docente.externo.cla02@otra.edu.pe', 'docente.externo.cla02@otra.edu.pe', 'Docente', 'Externo', TRUE, 1, $1)
         ON CONFLICT (email) DO UPDATE SET active = TRUE
         RETURNING id`,
        [extPass]
      );
      const externalTeacherId = extRes.rows[0].id;
      await pool.query(`DELETE FROM app.account_roles WHERE account_id = $1`, [externalTeacherId]);
      await pool.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from) VALUES ($1, $2, 'TEACHER', '2026-01-01')`,
        [externalTeacherId, otherSchoolId]
      );

      await expect(
        classroomService.startClassSession(
          externalTeacherId,
          schoolId,
          sessionAId,
          { expectedVersion: 1 }
        )
      ).rejects.toThrow(ForbiddenError);

      // DEC-21: docente vigente del MISMO colegio (sin section_staff_assignments previa) sí puede tomar la sección PLANNED
      const claimed = await classroomService.startClassSession(
        teacherForeignAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: 1 }
      );
      expect(claimed.state).toBe('OPEN');
      expect(claimed.ownerId).toBe(teacherForeignAccountId);
    });

    it('DEC-21: impone máximo 1 lista abierta simultánea por docente (incluso en concurrencia) y permite liberar con 0 registros pero bloquea si ya hay confirmados', async () => {
      // Crear Sección B con 1 estudiante matriculado
      const secBRes = await pool.query(
        `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
         VALUES ($1, $2, (SELECT grade_id FROM app.sections WHERE id = $3), $4, 'Sección B', '1B', 1)
         RETURNING id`,
        [schoolId, academicYearId, sectionAId, shiftMananaId]
      );
      const sectionBId = secBRes.rows[0].id;
      const stuB = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-CLA02-02',
        givenNames: 'Estudiante',
        familyNames: 'Sintético B',
      });
      await pool.query(
        `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
         VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
        [schoolId, academicYearId, sectionBId, stuB.id]
      );

      // Materializar tablero gradual (DEC-21)
      const boardBefore = await classroomService.getClassroomBoard(teacher1AccountId, schoolId, {
        schoolDay: '2026-03-02',
      });
      expect(boardBefore.role).toBe('TEACHER');
      expect(boardBefore.classEnabled).toBe(true);
      expect(boardBefore.availableSections.length).toBeGreaterThanOrEqual(2);
      // La tutoría de teacher1 (Sección A) debe aparecer primero
      expect(boardBefore.availableSections[0].sectionId).toBe(sectionAId);
      expect(boardBefore.availableSections[0].isTutor).toBe(true);

      const sessionBItem = boardBefore.availableSections.find((s) => s.sectionId === sectionBId)!;
      expect(sessionBItem).toBeDefined();

      // Concurrencia: el mismo docente intenta abrir A y B al mismo tiempo → solo 1 debe pasar
      const [resA, resB] = await Promise.allSettled([
        classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, { expectedVersion: 1 }),
        classroomService.startClassSession(teacher1AccountId, schoolId, sessionBItem.sessionId, { expectedVersion: 1 }),
      ]);
      const fulfilled = [resA, resB].filter((r) => r.status === 'fulfilled');
      const rejected = [resA, resB].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictError);
      expect(rejected[0].reason.code).toBe('TEACHER_ALREADY_HAS_OPEN_SESSION');

      const openedSession = (fulfilled[0] as PromiseFulfilledResult<any>).value;

      // Otro docente ve el tablero gradual: la sesión abierta permanece visible en lockedSections (no desaparece)
      const otherTeacherBoard = await classroomService.getClassroomBoard(teacher2AccountId, schoolId, {
        schoolDay: '2026-03-02',
      });
      const lockedCard = otherTeacherBoard.lockedSections.find((s) => s.sessionId === openedSession.id);
      expect(lockedCard).toBeDefined();
      expect(lockedCard?.state).toBe('OPEN');
      expect(lockedCard?.ownerId).toBe(teacher1AccountId);

      // ALTA-2: otro docente (incluso con asignación SUBSTITUTE) NO puede leer PII/detalle de sesión abierta por teacher1
      await expect(
        classroomService.getSessionDetail(teacher2AccountId, schoolId, openedSession.id)
      ).rejects.toThrow(ForbiddenError);

      // ADMIN sí puede inspeccionar en vivo en modo solo lectura sin interrumpir
      const adminInspect = await classroomService.getSessionDetail(adminAccountId, schoolId, openedSession.id);
      expect(adminInspect.isReadOnly).toBe(true);
      expect(adminInspect.session.id).toBe(openedSession.id);

      // DEC-21: Con 0 registros confirmados, el docente puede cancelar apertura (liberar sección -> PLANNED)
      const released = await classroomService.releaseEmptySession(
        teacher1AccountId,
        schoolId,
        openedSession.id,
        { expectedVersion: openedSession.version }
      );
      expect(released.state).toBe('PLANNED');
      expect(released.ownerId).toBeNull();

      // Verificar auditoría de liberación
      const auditRel = await pool.query(
        `SELECT action FROM app.audit_events WHERE object_id = $1 AND action = 'CLASS_SESSION_RELEASED_EMPTY'`,
        [openedSession.id]
      );
      expect(auditRel.rows).toHaveLength(1);

      // Volver a abrir, registrar 1 presencia manual y verificar que releaseEmptySession ahora se bloquea
      const reopened = await classroomService.startClassSession(teacher1AccountId, schoolId, openedSession.id, {
        expectedVersion: released.version,
      });
      const roster = await classroomService.getClassRoster(teacher1AccountId, schoolId, reopened.id);
      const scanCtx = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: reopened.id,
      });
      const manualPrev = await classroomService.previewManual(teacher1AccountId, schoolId, {
        scanContextId: scanCtx.id,
        studentId: roster.items[0].studentId,
        identityVerified: true,
        reason: 'Estudiante sin carnet físico en prueba sintética',
      });
      await classroomService.confirmClass(teacher1AccountId, schoolId, { previewId: manualPrev.id });

      await expect(
        classroomService.releaseEmptySession(teacher1AccountId, schoolId, reopened.id, {
          expectedVersion: reopened.version,
        })
      ).rejects.toMatchObject({ code: 'SESSION_HAS_CONFIRMED_RECORDS' });

      // Vista Administrador (Torre de control en tiempo real)
      const adminBoard = await classroomService.getClassroomBoard(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
        mode: 'admin',
      });
      expect(adminBoard.role).toBe('ADMIN');
      expect(adminBoard.kpis.open).toBe(1);
      expect(adminBoard.sessions.find((s) => s.sessionId === reopened.id)?.presentCount).toBe(1);
      expect(adminBoard.staffOptions.length).toBeGreaterThanOrEqual(2);
    });

    it('DEC-20: deshabilitar class_enabled bloquea escrituras operativas de aula pero conserva consulta de tablero', async () => {
      await pool.query(`UPDATE app.schools SET class_enabled = FALSE WHERE id = $1`, [schoolId]);
      try {
        await expect(
          classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, { expectedVersion: 1 })
        ).rejects.toMatchObject({ code: 'CLASS_CHANNEL_DISABLED' });

        const board = await classroomService.getClassroomBoard(adminAccountId, schoolId, {
          schoolDay: '2026-03-02',
          mode: 'admin',
        });
        expect(board.classEnabled).toBe(false);
        expect(board.sessions.length).toBeGreaterThanOrEqual(1);
      } finally {
        await pool.query(`UPDATE app.schools SET class_enabled = TRUE WHERE id = $1`, [schoolId]);
      }
    });

    it('debe rechazar con ForbiddenError si un apoderado intenta iniciar la sesión de aula', async () => {
      await expect(
        classroomService.startClassSession(
          guardianAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: 1 }
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar con ConflictError si hay desfasaje de expectedVersion', async () => {
      await expect(
        classroomService.startClassSession(
          teacher1AccountId,
          schoolId,
          sessionAId,
          { expectedVersion: 99 }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar con ConflictError si la sesión ya se encuentra cerrada (CLOSED)', async () => {
      await pool.query(
        `UPDATE app.class_sessions SET state = 'CLOSED', closed_at = NOW() WHERE id = $1`,
        [sessionAId]
      );

      await expect(
        classroomService.startClassSession(
          teacher1AccountId,
          schoolId,
          sessionAId,
          { expectedVersion: 1 }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('REGLA CRÍTICA NORMADA: Debe bloquear el inicio si no existe padrón de estudiantes matriculados activos (no abrir lista vacía)', async () => {
      await expect(
        classroomService.startClassSession(
          adminAccountId,
          schoolId,
          sessionEmptyId,
          { expectedVersion: 1 }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('ST04 blocks a shift override even when the base calendar is a school day', async () => {
      await pool.query(`INSERT INTO app.calendar_overrides(school_id,academic_year_id,start_date,end_date,scope_type,scope_id,kind,precedence,reason,is_school_day)
        VALUES($1,$2,'2026-03-02','2026-03-02','SHIFT',$3,'NON_SCHOOL_DAY',3,'Synthetic shift suspension',false)`, [schoolId,academicYearId,shiftMananaId]);
      await expect(classroomService.startClassSession(teacher1AccountId,schoolId,sessionAId,{expectedVersion:1})).rejects.toThrow(/no lectivo|suspendido/);
      expect((await pool.query(`SELECT state FROM app.class_sessions WHERE id=$1`,[sessionAId])).rows[0].state).toBe('PLANNED');
      await pool.query(`DELETE FROM app.calendar_overrides WHERE school_id=$1`,[schoolId]);
    });

    it('debe bloquear el inicio con ConflictError si la fecha está marcada como no lectiva en el calendario', async () => {
      // Marcar 2026-03-02 como no lectivo en app.calendar_days
      await pool.query(
        `INSERT INTO app.calendar_days (
           school_id, academic_year_id, date, day_type, is_school_day, version
         ) VALUES ($1, $2, '2026-03-02', 'HOLIDAY', FALSE, 1)`,
        [schoolId, academicYearId]
      );

      await expect(
        classroomService.startClassSession(
          teacher1AccountId,
          schoolId,
          sessionAId,
          { expectedVersion: 1 }
        )
      ).rejects.toThrow(ConflictError);
    });
  });
});
