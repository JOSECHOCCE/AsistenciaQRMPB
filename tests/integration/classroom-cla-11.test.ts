import { seedClassroomTestWindows, clearClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { OperationService } from '../../src/server/operations/operation_service.js';
import { OutboxService } from '../../src/server/operations/outbox_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';
import { randomUUID } from 'node:crypto';

const pool = getAppPool();

describe('T-CLA-11: Recuperación de sesión incompleta y reconexión (RF-CLA-11, TC-CLA-11-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000061';
  const adminEmail = 'admin.cla11@colegio-test.edu.pe';
  const teacherAEmail = 'docenteA.cla11@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.cla11@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;
  let sectionBId: string;
  let sectionCId: string;

  let student1Id: string;
  let student2Id: string;
  let student3Id: string;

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
    await clearClassroomTestWindows(schoolId);
    // Fecha actual simulada: 2026-03-02 (lunes)
    clock = new ControlledTestClock('2026-03-02T13:00:00.000Z');
    authService = new AuthService(pool, clock);
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    operationService = new OperationService(pool, clock, authService);
    outboxService = new OutboxService(pool);
    classroomService = new ClassroomService(
      pool,
      clock,
      authService,
      structureService,
      studentService,
      operationService,
      outboxService
    );

    // 0. Limpieza previa
    await pool.query(`DELETE FROM app.job_runs WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_overrides WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});

    // 1. Institución educativa
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Recuperación CLA-11', 'America/Lima', 'ACTIVE', 'soporte@cla11.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Usuarios
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'Sistema');
    adminAccountId = admin.id;

    const teacherA = await createAccount(teacherAEmail, 'DocPass123!', 'TEACHER', 'Docente', 'Titular');
    teacherAAccountId = teacherA.id;

    const guardian = await createAccount(guardianEmail, 'ApodPass123!', 'GUARDIAN', 'Apoderado', 'Familia');
    guardianAccountId = guardian.id;

    // 3. Año académico
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    // 4. Nivel, Turno, Grado
    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Secundaria', 'SEC11', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Mañana', 'TM11', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '3ro Secundaria', '3SEC11', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    // 5. Secciones
    const secARes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3A-11', '3A11', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secARes.rows[0].id;

    const secBRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3B-11', '3B11', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionBId = secBRes.rows[0].id;

    const secCRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3C-11', '3C11', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionCId = secCRes.rows[0].id;

    // 6. Asignar docente titular
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, assigned_by, status)
       VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacherAAccountId, adminAccountId]
    );

    // Horarios
    await pool.query(
      `INSERT INTO app.schedules (
        school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
      ) VALUES (
        $1, 'CLASS', 'SECTION', $2, '2026-01-01', '07:30:00', '08:00:00', '13:30:00', 'ROLL_CALL', 'ACTIVE', 1
      )`,
      [schoolId, sectionAId]
    );

    // 7. Estudiantes
    const s1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA11-01',
      givenNames: 'Mateo',
      familyNames: 'García',
    });
    student1Id = s1.id;

    const s2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA11-02',
      givenNames: 'Sofía',
      familyNames: 'Ramírez',
    });
    student2Id = s2.id;

    const s3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA11-03',
      givenNames: 'Lucas',
      familyNames: 'Fernández',
    });
    student3Id = s3.id;

    // 8. Matricular en Sección A
    for (const sid of [student1Id, student2Id, student3Id]) {
      await pool.query(
        `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
         VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
        [schoolId, academicYearId, sectionAId, sid]
      );
    }
  });

  describe('TC-CLA-11-P: Reconexión tras desconexión y auditoría de sesiones pendientes', () => {
    it('debe permitir retomar y recuperar todos los registros comprometidos tras pérdida de conexión', async () => {
      // 1. Docente inicia sesión de aula hoy
      const listA = await classroomService.listClassSessions(teacherAAccountId, schoolId, {
        schoolDay: '2026-03-02',
        sectionId: sectionAId,
      });
      const sPlanned = listA.items[0];
      const session = await classroomService.startClassSession(teacherAAccountId, schoolId, sPlanned.id, {
        expectedVersion: sPlanned.version,
      });
      expect(session.state).toBe('OPEN');

      const scanCtx = await classroomService.createScanContext(teacherAAccountId, schoolId, {
        classSessionId: session.id,
      });

      // 2. Docente registra manualmente presencia del Estudiante 1
      const rec1 = await classroomService.registerManualClassPresence(teacherAAccountId, schoolId, {
        scanContextId: scanCtx.id,
        studentId: student1Id,
        identityVerified: true,
        reason: 'Alumno presente en aula comprobado en lista',
      });
      expect(rec1.state).toBe('PRESENT');

      // 3. Simular corte de red y desconexión del cliente (instanciar nuevo servicio/nuevo cliente)
      const freshClassroomService = new ClassroomService(
        pool,
        clock,
        authService,
        structureService,
        studentService,
        operationService,
        outboxService
      );

      // 4. Reconexión: el cliente consulta la sesión y el estado de los alumnos
      const recoveredSession = await freshClassroomService.getClassSession(
        teacherAAccountId,
        schoolId,
        session.id
      );
      expect(recoveredSession.id).toBe(session.id);
      expect(recoveredSession.state).toBe('OPEN');
      expect(recoveredSession.ownerId).toBe(teacherAAccountId);

      // Los resultados comprometidos antes del corte están intactos
      const committedResults = await freshClassroomService.getClassResults(
        teacherAAccountId,
        schoolId,
        session.id
      );
      expect(committedResults.items).toHaveLength(1);
      expect(committedResults.items[0].studentId).toBe(student1Id);
      expect(committedResults.items[0].state).toBe('PRESENT');

      // El padrón muestra que Estudiante 2 y 3 continúan disponibles/pendientes
      const roster = await freshClassroomService.getClassRoster(
        teacherAAccountId,
        schoolId,
        session.id
      );
      expect(roster.items).toHaveLength(3);

      // 5. El docente continúa registrando al Estudiante 2 sin fallos ni duplicaciones
      const rec2 = await freshClassroomService.registerManualClassPresence(teacherAAccountId, schoolId, {
        scanContextId: scanCtx.id,
        studentId: student2Id,
        identityVerified: true,
        reason: 'Alumno presente verificado tras reconexión',
      });
      expect(rec2.state).toBe('PRESENT');

      // 6. Verificar que la sesión contiene ambos presentes recuperados y confirmados
      const finalResults = await freshClassroomService.getClassResults(
        teacherAAccountId,
        schoolId,
        session.id
      );
      expect(finalResults.items).toHaveLength(2);
      const studentIdsPresent = finalResults.items.map((r) => r.studentId);
      expect(studentIdsPresent).toContain(student1Id);
      expect(studentIdsPresent).toContain(student2Id);
    });

    it('debe inspeccionar y marcar con quality_status = REQUIRES_REVIEW las sesiones históricas abiertas o planificadas vía runInternalJob', async () => {
      // Crear 3 sesiones históricas en fecha pasada (2026-03-01):
      // Sesión 1: Abandonada en estado OPEN
      const openHistRes = await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status, owner_id, version, created_at, updated_at
         ) VALUES ($1, $2, '2026-03-01', 'OPEN', 'NORMAL', $3, 1, NOW(), NOW())
         RETURNING id`,
        [schoolId, sectionAId, teacherAAccountId]
      );
      const openHistId = openHistRes.rows[0].id;

      // Sesión 2: No iniciada en estado PLANNED
      const plannedHistRes = await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status, version, created_at, updated_at
         ) VALUES ($1, $2, '2026-03-01', 'PLANNED', 'NORMAL', 1, NOW(), NOW())
         RETURNING id`,
        [schoolId, sectionBId]
      );
      const plannedHistId = plannedHistRes.rows[0].id;

      // Sesión 3: Cerrada oportunamente en estado CLOSED
      const closedHistRes = await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status, version, created_at, updated_at
         ) VALUES ($1, $2, '2026-03-01', 'CLOSED', 'NORMAL', 1, NOW(), NOW())
         RETURNING id`,
        [schoolId, sectionCId]
      );
      const closedHistId = closedHistRes.rows[0].id;

      // Sesión 4: Sesión abierta de hoy (2026-03-02), no debe ser señalada
      const listToday = await classroomService.listClassSessions(teacherAAccountId, schoolId, {
        schoolDay: '2026-03-02',
        sectionId: sectionAId,
      });
      const sTodayPlanned = listToday.items[0];
      const todaySession = await classroomService.startClassSession(
        teacherAAccountId,
        schoolId,
        sTodayPlanned.id,
        { expectedVersion: sTodayPlanned.version }
      );

      // Ejecutar trabajo interno class-pending-check por un ADMIN
      const jobResult = await classroomService.runInternalJob(
        adminAccountId,
        'class-pending-check',
        { schoolId }
      );

      expect(jobResult.kind).toBe('class-pending-check');
      expect(jobResult.status).toBe('SUCCEEDED');
      expect(jobResult.processed).toBe(2);
      expect(jobResult.total).toBe(2);

      // Verificar estados de calidad
      const checkOpen = await pool.query(`SELECT quality_status, state, version FROM app.class_sessions WHERE id = $1`, [openHistId]);
      expect(checkOpen.rows[0].quality_status).toBe('REQUIRES_REVIEW');
      expect(checkOpen.rows[0].state).toBe('OPEN'); // NO debe haberse cerrado

      const checkPlanned = await pool.query(`SELECT quality_status, state, version FROM app.class_sessions WHERE id = $1`, [plannedHistId]);
      expect(checkPlanned.rows[0].quality_status).toBe('REQUIRES_REVIEW');
      expect(checkPlanned.rows[0].state).toBe('PLANNED'); // NO debe haberse cerrado

      const checkClosed = await pool.query(`SELECT quality_status, state FROM app.class_sessions WHERE id = $1`, [closedHistId]);
      expect(checkClosed.rows[0].quality_status).toBe('NORMAL'); // Cerrada ordinaria no se altera

      const checkToday = await pool.query(`SELECT quality_status, state FROM app.class_sessions WHERE id = $1`, [todaySession.id]);
      expect(checkToday.rows[0].quality_status).toBe('NORMAL'); // Sesión de hoy no se altera

      // Verificar que se registró auditoría inmutable para las sesiones señaladas
      const auditRes = await pool.query(
        `SELECT action, object_id, details FROM app.audit_events 
         WHERE action = 'CLASSROOM_SESSION_FLAGGED_INCOMPLETE' AND object_id IN ($1, $2)`,
        [openHistId, plannedHistId]
      );
      expect(auditRes.rows.length).toBe(2);
      const flaggedIds = auditRes.rows.map((r) => r.object_id);
      expect(flaggedIds).toContain(openHistId);
      expect(flaggedIds).toContain(plannedHistId);
    });
  });

  describe('TC-CLA-11-N: Invariantes negativos obligatorios', () => {
    it('debe dejar como histórica una lista sin iniciar cuando cambia la fecha escolar', async () => {
      const schoolDay = clock.todaySchoolDay();
      const list = await classroomService.listClassSessions(teacherAAccountId, schoolId, {
        schoolDay, sectionId: sectionAId,
      });
      const planned = list.items[0];
      expect(planned.state).toBe('PLANNED');

      clock.advance(24 * 60 * 60 * 1000);
      const history = await classroomService.getClassroomBoard(teacherAAccountId, schoolId, { schoolDay, mode: 'teacher' });
      expect(history.lockedSections.find((item) => item.sessionId === planned.id)).toMatchObject({ state: 'PLANNED', canStart: false, windowStatus: 'EXPIRED' });

      await expect(classroomService.startClassSession(teacherAAccountId, schoolId, planned.id, {
        expectedVersion: planned.version,
      })).rejects.toMatchObject({ code: 'CLASS_SESSION_DATE_MISMATCH' });

      const unchanged = await classroomService.getClassSession(teacherAAccountId, schoolId, planned.id);
      expect(unchanged).toMatchObject({ state: 'PLANNED', ownerId: null, version: planned.version });
      const results = await pool.query('SELECT id FROM app.class_results WHERE session_id = $1 AND school_id = $2', [planned.id, schoolId]);
      expect(results.rowCount).toBe(0);
    });

    it('el job nocturno NO debe marcar ausencias automáticas por abandono ni por no iniciar', async () => {
      // Sesión histórica abierta sin registros
      const openHistRes = await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status, owner_id, version, created_at, updated_at
         ) VALUES ($1, $2, '2026-03-01', 'OPEN', 'NORMAL', $3, 1, NOW(), NOW())
         RETURNING id`,
        [schoolId, sectionAId, teacherAAccountId]
      );
      const openHistId = openHistRes.rows[0].id;

      // Sesión histórica planificada sin abrir
      const plannedHistRes = await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status, version, created_at, updated_at
         ) VALUES ($1, $2, '2026-03-01', 'PLANNED', 'NORMAL', 1, NOW(), NOW())
         RETURNING id`,
        [schoolId, sectionBId]
      );
      const plannedHistId = plannedHistRes.rows[0].id;

      // Ejecutar el job de auditoría
      await classroomService.runInternalJob(adminAccountId, 'class-pending-check', { schoolId });

      // INVARIANTE CRÍTICO: Cero ausencias generadas en class_results
      const resultsHist = await pool.query(
        `SELECT * FROM app.class_results WHERE session_id IN ($1, $2)`,
        [openHistId, plannedHistId]
      );
      expect(resultsHist.rows).toHaveLength(0);

      // INVARIANTE CRÍTICO: Estados de sesión intactos (siguen OPEN y PLANNED, NUNCA CLOSED)
      const sessionsRes = await pool.query(
        `SELECT id, state FROM app.class_sessions WHERE id IN ($1, $2)`,
        [openHistId, plannedHistId]
      );
      const stateMap = Object.fromEntries(sessionsRes.rows.map((r) => [r.id, r.state]));
      expect(stateMap[openHistId]).toBe('OPEN');
      expect(stateMap[plannedHistId]).toBe('PLANNED');
    });

    it('debe rechazar invocación de runInternalJob y auditIncompleteSessions por usuarios sin rol ADMIN', async () => {
      // Docente intentando ejecutar job
      await expect(
        classroomService.runInternalJob(teacherAAccountId, 'class-pending-check', { schoolId })
      ).rejects.toThrow(ForbiddenError);

      // Apoderado intentando ejecutar job
      await expect(
        classroomService.runInternalJob(guardianAccountId, 'class-pending-check', { schoolId })
      ).rejects.toThrow(ForbiddenError);

      // Docente intentando auditoría directa
      await expect(
        classroomService.auditIncompleteSessions(teacherAAccountId, { schoolId })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar trabajos internos no incluidos en el allowlist del sistema', async () => {
      await expect(
        classroomService.runInternalJob(adminAccountId, 'unsupported-arbitrary-job', { schoolId })
      ).rejects.toThrow(NotFoundError);
    });
  });
});
