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

const pool = getAppPool();

describe('T-CLA-06: Registro manual de aula (RF-CLA-06, TC-CLA-06-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000056';
  const adminEmail = 'admin.cla06@colegio-test.edu.pe';
  const teacherAEmail = 'docenteA.cla06@colegio-test.edu.pe';
  const teacherBEmail = 'docenteB.cla06@colegio-test.edu.pe';
  const teacherForeignEmail = 'docente.ajeno.cla06@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAAccountId: string;
  let teacherBAccountId: string;
  let teacherForeignAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;
  let sectionBId: string;

  let sessionAId: string;
  let scanContextAId: string;

  let studentA1Id: string;
  let studentA2Id: string;
  let studentBId: string;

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
    clock = new ControlledTestClock('2026-03-02T13:00:00.000Z'); // 08:00 AM Lima
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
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

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Manual Classroom Test', 'America/Lima', 'ACTIVE', 'soporte@cla06.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.event_deliveries WHERE event_id IN (SELECT event_id FROM app.outbox_events WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cla06%')`).catch(() => {});
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.student_qr_credentials WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 3. Cuentas
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'CLA06');
    const teacherA = await createAccount(teacherAEmail, 'TeacherAPass123!', 'TEACHER', 'DocenteA', 'Titular');
    const teacherB = await createAccount(teacherBEmail, 'TeacherBPass123!', 'TEACHER', 'DocenteB', 'Titular');
    const teacherFor = await createAccount(teacherForeignEmail, 'TeacherForPass123!', 'TEACHER', 'Docente', 'Ajeno');

    adminAccountId = admin.id;
    teacherAAccountId = teacherA.id;
    teacherBAccountId = teacherB.id;
    teacherForeignAccountId = teacherFor.id;

    // 4. Estructura escolar
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Secundaria', 'SEC', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Tarde', 'TT', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '2do Grado Secundaria', '2SEC', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    // Sección A
    const secARes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '2A', '2A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secARes.rows[0].id;

    // Sección B
    const secBRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '2B', '2B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionBId = secBRes.rows[0].id;

    // Asignaciones
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacherAAccountId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionBId, teacherBAccountId, adminAccountId]
    );

    // Horarios
    await pool.query(
      `INSERT INTO app.schedules (
        school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
      ) VALUES (
        $1, 'CLASS', 'SECTION', $2, '2026-01-01', '12:30:00', '13:00:00', '18:30:00', 'ROLL_CALL', 'ACTIVE', 1
      )`,
      [schoolId, sectionAId]
    );

    // Estudiantes Sección A
    const stuA1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA06-A1',
      givenNames: 'Diego',
      familyNames: 'Santillan',
    });
    studentA1Id = stuA1.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, studentA1Id]
    );

    const stuA2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA06-A2',
      givenNames: 'Gabriela',
      familyNames: 'Vega',
    });
    studentA2Id = stuA2.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, studentA2Id]
    );

    // Estudiante Sección B (para prueba de WRONG_SECTION)
    const stuB = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA06-B1',
      givenNames: 'Renato',
      familyNames: 'Paredes',
    });
    studentBId = stuB.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionBId, studentBId]
    );

    // Iniciar sesión Sección A
    const sessionsA = await classroomService.listClassSessions(teacherAAccountId, schoolId, {
      schoolDay: '2026-03-02',
      sectionId: sectionAId,
    });
    const sA = sessionsA.items[0];
    const startedA = await classroomService.startClassSession(
      teacherAAccountId,
      schoolId,
      sA.id,
      { expectedVersion: sA.version }
    );
    sessionAId = startedA.id;

    const scanCtxA = await classroomService.createScanContext(teacherAAccountId, schoolId, {
      classSessionId: sessionAId,
    });
    scanContextAId = scanCtxA.id;
  });

  describe('TC-CLA-06-P: Aceptación Positiva de Registro Manual en Aula', () => {
    it('genera previewManual de alumno del padrón sin carnet y confirma presencia exitosamente (method = MANUAL)', async () => {
      // 1. Generar preview manual
      const preview = await classroomService.previewManual(teacherAAccountId, schoolId, {
        scanContextId: scanContextAId,
        studentId: studentA1Id,
        identityVerified: true,
        reason: 'Alumno olvidó carnet físico en casa, identidad verificada visualmente',
      });

      expect(preview.id).toBeDefined();
      expect(preview.context).toBe('CLASS');
      expect(preview.student.id).toBe(studentA1Id);
      expect(preview.student.code).toBe('STU-CLA06-A1');
      const previewDb = await pool.query(`SELECT state FROM app.scan_previews WHERE id = $1`, [preview.id]);
      expect(previewDb.rows[0].state).toBe('PENDING');

      // 2. Confirmar asistencia
      const confirmed = await classroomService.confirmClass(teacherAAccountId, schoolId, {
        previewId: preview.id,
      });

      expect(confirmed.studentId).toBe(studentA1Id);
      expect(confirmed.state).toBe('PRESENT');
      expect(confirmed.context).toBe('CLASS');

      // 3. Verificar que en BD se guardó method = MANUAL, actor y motivo
      const resultRes = await pool.query(
        `SELECT method, actor_id, observation, student_id, presence 
         FROM app.class_results WHERE id = $1`,
        [confirmed.id]
      );
      expect(resultRes.rows.length).toBe(1);
      const row = resultRes.rows[0];
      expect(row.method).toBe('MANUAL');
      expect(row.actor_id).toBe(teacherAAccountId);
      expect(row.observation).toBe('Alumno olvidó carnet físico en casa, identidad verificada visualmente');
      expect(row.presence).toBe('PRESENT');

      // 4. Verificar que no se alteró la nómina ni la pertenencia del alumno
      const enrollRes = await pool.query(
        `SELECT section_id FROM app.enrollments WHERE student_id = $1`,
        [studentA1Id]
      );
      expect(enrollRes.rows[0].section_id).toBe(sectionAId);
    });

    it('operación combinada registerManualClassPresence registra y confirma atómicamente', async () => {
      const record = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA2Id,
          identityVerified: true,
          reason: 'Carnet deteriorado ilegible por escáner óptico',
        }
      );

      expect(record.studentId).toBe(studentA2Id);
      expect(record.state).toBe('PRESENT');
      expect(record.punctuality).toBe('UNDETERMINED');
      expect(record.timeSource).toBe('NONE');

      // Verificación en class_results
      const res = await classroomService.getClassResult(teacherAAccountId, schoolId, record.id);
      expect(res.state).toBe('PRESENT');
      expect(res.punctuality).toBe('UNDETERMINED');
    });

    it('independencia absoluta de puerta: registro manual en aula sin ingreso previo de puerta', async () => {
      // Verificar que el estudiante no tiene ingresos en puerta
      const gateEntries = await pool.query(
        `SELECT id FROM app.gate_entries WHERE student_id = $1`,
        [studentA1Id]
      );
      expect(gateEntries.rows.length).toBe(0);

      // Registrar presencia manual en aula
      const record = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Ingreso directo al aula sin paso por torniquete de puerta',
        }
      );

      expect(record.state).toBe('PRESENT');

      // Verificar que app.gate_entries sigue teniendo 0 registros
      const gateEntriesAfter = await pool.query(
        `SELECT id FROM app.gate_entries WHERE student_id = $1`,
        [studentA1Id]
      );
      expect(gateEntriesAfter.rows.length).toBe(0);
    });

    it('soporta Idempotency-Key en registerManualClassPresence con replay idempotente', async () => {
      const idempotencyKey = '33333333-3333-4000-8000-000000000003';

      const firstCall = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro manual con idempotencia garantizada',
        },
        { idempotencyKey }
      );

      // Replay idempotente con la misma clave
      const secondCall = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro manual con idempotencia garantizada',
        },
        { idempotencyKey }
      );

      expect(secondCall.id).toBe(firstCall.id);
      expect(secondCall.studentId).toBe(studentA1Id);

      // Solo 1 registro en base de datos
      const totalResults = await pool.query(
        `SELECT count(*) FROM app.class_results WHERE session_id = $1 AND student_id = $2`,
        [sessionAId, studentA1Id]
      );
      expect(Number(totalResults.rows[0].count)).toBe(1);
    });
  });

  describe('TC-CLA-06-N: Fallos Obligatorios y Restricciones de Registro Manual', () => {
    it('rechaza estudiante de otra sección fuera del padrón snapshot esperado (WRONG_SECTION)', async () => {
      // studentBId pertenece a Sección B, no a Sección A
      await expect(
        classroomService.previewManual(teacherAAccountId, schoolId, {
          scanContextId: scanContextAId,
          studentId: studentBId,
          identityVerified: true,
          reason: 'Intento de registrar alumno ajeno a la sección',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza estudiante inexistente en la institución (NotFoundError)', async () => {
      await expect(
        classroomService.previewManual(teacherAAccountId, schoolId, {
          scanContextId: scanContextAId,
          studentId: '00000000-0000-4000-8000-000000000099',
          identityVerified: true,
          reason: 'Identificador sintético no enrolado',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('rechaza si no se valida explícitamente la identidad (identityVerified !== true)', async () => {
      await expect(
        classroomService.previewManual(teacherAAccountId, schoolId, {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: false as any,
          reason: 'No se verificó identidad fehacientemente',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza motivo ausente o menor a 5 caracteres (ValidationError)', async () => {
      await expect(
        classroomService.previewManual(teacherAAccountId, schoolId, {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'abc', // Menor a 5 caracteres
        })
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza previewManual si la sesión se encuentra en estado CLOSED (ConflictError)', async () => {
      // Cerrar forzosamente la sesión
      await pool.query(`UPDATE app.class_sessions SET state = 'CLOSED' WHERE id = $1`, [sessionAId]);

      await expect(
        classroomService.previewManual(teacherAAccountId, schoolId, {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Intento de registro manual posterior al cierre',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza si el docente no es el propietario actual de la sesión (ForbiddenError)', async () => {
      // Docente B (tutor de otra sección) intenta generar preview en Sección A
      await expect(
        classroomService.previewManual(teacherBAccountId, schoolId, {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Docente no asignado intenta operar la sección',
        })
      ).rejects.toThrow(ForbiddenError);

      // Docente ajeno a la institución
      await expect(
        classroomService.previewManual(teacherForeignAccountId, schoolId, {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Docente externo sin permisos',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza segundo registro manual si el alumno ya cuenta con asistencia confirmada (ALREADY_REGISTERED)', async () => {
      // Primer registro exitoso
      await classroomService.registerManualClassPresence(teacherAAccountId, schoolId, {
        scanContextId: scanContextAId,
        studentId: studentA1Id,
        identityVerified: true,
        reason: 'Primer registro manual ordinario',
      });

      // Intento de generar un segundo preview manual para el mismo alumno
      await expect(
        classroomService.previewManual(teacherAAccountId, schoolId, {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Segundo intento para el mismo alumno en la misma jornada',
        })
      ).rejects.toThrow(ConflictError);
    });
  });
});
