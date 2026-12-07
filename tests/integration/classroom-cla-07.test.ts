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
  IdempotencyMismatchError,
} from '../../src/server/contracts/errors.js';
import { randomUUID } from 'node:crypto';

const pool = getAppPool();

describe('T-CLA-07: Rectificación antes de cierre (RF-CLA-07, TC-CLA-07-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000057';
  const adminEmail = 'admin.cla07@colegio-test.edu.pe';
  const teacherAEmail = 'docenteA.cla07@colegio-test.edu.pe';
  const teacherForeignEmail = 'docente.ajeno.cla07@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAAccountId: string;
  let teacherForeignAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;

  let sessionAId: string;
  let scanContextAId: string;

  let studentA1Id: string;
  let studentA2Id: string;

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

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Rectification Classroom Test', 'America/Lima', 'ACTIVE', 'soporte@cla07.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.event_deliveries WHERE event_id IN (SELECT event_id FROM app.outbox_events WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cla07%')`).catch(() => {});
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
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});

    // 3. Cuentas
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'CLA07');
    const teacherA = await createAccount(
      teacherAEmail,
      'DocenteA123!',
      'TEACHER',
      'ProfesorA',
      'Titular'
    );
    const teacherForeign = await createAccount(
      teacherForeignEmail,
      'DocenteX123!',
      'TEACHER',
      'ProfesorAjeno',
      'SinAcceso'
    );

    adminAccountId = admin.id;
    teacherAAccountId = teacherA.id;
    teacherForeignAccountId = teacherForeign.id;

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
       VALUES ($1, $2, 'Turno Mañana', 'TM', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '3ro Grado Secundaria', '3SEC', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    // Sección A
    const secARes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3A', '3A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secARes.rows[0].id;

    // Asignaciones
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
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

    // Estudiantes Sección A
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA07-001',
      givenNames: 'Juan',
      familyNames: 'Pérez Ramos',
    });
    studentA1Id = stu1.id;

    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA07-002',
      givenNames: 'María',
      familyNames: 'López Vega',
    });
    studentA2Id = stu2.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1),
              ($1, $2, $3, $5, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, studentA1Id, studentA2Id]
    );

    // 6. Iniciar sesión de aula para Sección A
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

    // 7. Crear contexto de escaneo
    const scanCtx = await classroomService.createScanContext(teacherAAccountId, schoolId, {
      classSessionId: sessionAId,
    });
    scanContextAId = scanCtx.id;
  });

  describe('TC-CLA-07-P: Aceptación Positiva de Rectificación en Sesión Abierta', () => {
    it('invalida exitosamente un registro activo en sesión OPEN, incrementa versión y persiste motivo', async () => {
      // 1. Registrar presencia manual para Juan
      const result = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Alumno presente sin credencial',
        }
      );
      expect(result.id).toBeDefined();
      expect(result.version).toBe(1);
      expect(result.state).toBe('PRESENT');

      // 2. Invalidar registro (rectificación)
      const ack = await classroomService.invalidateOpenResult(
        teacherAAccountId,
        schoolId,
        result.id,
        {
          expectedVersion: 1,
          reason: 'Se marcó presencia por error; el estudiante no se encontraba en el aula',
        }
      );

      expect(ack.status).toBe('OK');
      expect(ack.resourceId).toBe(result.id);
      expect(ack.version).toBe(2);

      // 3. Verificar estado en base de datos
      const dbRes = await pool.query(`SELECT * FROM app.class_results WHERE id = $1`, [result.id]);
      expect(dbRes.rows.length).toBe(1);
      const row = dbRes.rows[0];
      expect(row.status).toBe('INVALIDATED');
      expect(row.presence).toBe('INVALIDATED');
      expect(row.version).toBe(2);
      expect(row.observation).toBe(
        'Se marcó presencia por error; el estudiante no se encontraba en el aula'
      );

      // 4. Verificar evento de auditoría append-only
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events 
         WHERE object_id = $1 AND action = 'CLASSROOM_RESULT_INVALIDATED'`,
        [result.id]
      );
      expect(auditRes.rows.length).toBe(1);
      expect(auditRes.rows[0].actor_id).toBe(teacherAAccountId);
      expect(auditRes.rows[0].reason).toContain('Se marcó presencia por error');

      // 5. Verificar evento outbox ClassroomAttendanceCorrected.v1
      const outboxRes = await pool.query(
        `SELECT * FROM app.outbox_events 
         WHERE aggregate_id = $1 AND event_type = 'ClassroomAttendanceCorrected.v1'`,
        [result.id]
      );
      expect(outboxRes.rows.length).toBe(1);
      expect(outboxRes.rows[0].aggregate_version).toBe(2);
      const payload = outboxRes.rows[0].payload;
      expect(payload.studentId).toBe(studentA1Id);
      expect(payload.schoolDay).toBe('2026-03-02');
      expect(payload.context).toBe('CLASS');
    });

    it('libera el índice único activo permitiendo registrar nuevamente al alumno que vuelve a PENDING', async () => {
      // 1. Registrar presencia manual inicial
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro inicial por verificar',
        }
      );

      // 2. Rectificar / invalidar el registro inicial
      await classroomService.invalidateOpenResult(
        teacherAAccountId,
        schoolId,
        initial.id,
        {
          expectedVersion: 1,
          reason: 'Rectificación autorizada: homónimo confundido en lista',
        }
      );

      // 3. Comprobar que getClassResults ya no incluye el registro invalidado
      const activeResults = await classroomService.getClassResults(
        teacherAAccountId,
        schoolId,
        sessionAId
      );
      expect(activeResults.items.some((item) => item.id === initial.id)).toBe(false);

      // 4. Volver a registrar presencia manual para el mismo estudiante en la misma sesión
      const reRegistered = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Ingreso tardío debidamente comprobado y verificado',
        }
      );

      expect(reRegistered.id).toBeDefined();
      expect(reRegistered.id).not.toBe(initial.id);
      expect(reRegistered.state).toBe('PRESENT');
      expect(reRegistered.studentId).toBe(studentA1Id);

      // 5. El registro previo invalidado permanece intacto en BD (append-only histórico)
      const prevRes = await pool.query(
        `SELECT status, presence FROM app.class_results WHERE id = $1`,
        [initial.id]
      );
      expect(prevRes.rows[0].status).toBe('INVALIDATED');
      expect(prevRes.rows[0].presence).toBe('INVALIDATED');
    });

    it('soporta Idempotency-Key con replay exacto y detección de conflicto ante cambio de payload', async () => {
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA2Id,
          identityVerified: true,
          reason: 'Registro para prueba de idempotencia',
        }
      );

      const idempotencyKey = randomUUID();
      const payload = {
        expectedVersion: 1,
        reason: 'Motivo de invalidación para prueba de idempotencia de clave única',
      };

      // Primer llamado
      const ack1 = await classroomService.invalidateOpenResult(
        teacherAAccountId,
        schoolId,
        initial.id,
        payload,
        { idempotencyKey }
      );
      expect(ack1.status).toBe('OK');
      expect(ack1.version).toBe(2);

      // Replay idempotente con exactamente la misma clave y payload
      const ack2 = await classroomService.invalidateOpenResult(
        teacherAAccountId,
        schoolId,
        initial.id,
        payload,
        { idempotencyKey }
      );
      expect(ack2).toEqual(ack1);

      // Replay con misma clave pero payload modificado debe lanzar IdempotencyMismatchError
      await expect(
        classroomService.invalidateOpenResult(
          teacherAAccountId,
          schoolId,
          initial.id,
          {
            expectedVersion: 1,
            reason: 'Motivo diferente que debe causar mismatch con la clave previa',
          },
          { idempotencyKey }
        )
      ).rejects.toThrow(IdempotencyMismatchError);
    });

    it('permite a un usuario con rol ADMIN rectificar registros de cualquier docente', async () => {
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro para anulación por parte de administrador',
        }
      );

      const ack = await classroomService.invalidateOpenResult(
        adminAccountId,
        schoolId,
        initial.id,
        {
          expectedVersion: 1,
          reason: 'Anulación administrativa autorizada por reclamo de tutor legal',
        }
      );

      expect(ack.status).toBe('OK');
      expect(ack.version).toBe(2);
    });

    it('funciona a través del alias rectifyClassPresence', async () => {
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro para probar el alias de contrato',
        }
      );

      const ack = await classroomService.rectifyClassPresence(
        teacherAAccountId,
        schoolId,
        initial.id,
        {
          expectedVersion: 1,
          reason: 'Rectificación ejecutada mediante alias de contrato RF-CLA-07',
        }
      );

      expect(ack.status).toBe('OK');
      expect(ack.version).toBe(2);
    });
  });

  describe('TC-CLA-07-N: Fallos Obligatorios y Restricciones de Rectificación', () => {
    it('rechaza si la sesión de aula se encuentra en estado CLOSED (ConflictError)', async () => {
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro previo a cierre',
        }
      );

      // Simular sesión cerrada en BD
      await pool.query(
        `UPDATE app.class_sessions SET state = 'CLOSED', closed_at = NOW() WHERE id = $1`,
        [sessionAId]
      );

      await expect(
        classroomService.invalidateOpenResult(
          teacherAAccountId,
          schoolId,
          initial.id,
          {
            expectedVersion: 1,
            reason: 'Intento de rectificación en sesión cerrada no permitido',
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza si la versión esperada no coincide con la versión actual (ConflictError de concurrencia)', async () => {
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro con versión 1',
        }
      );

      await expect(
        classroomService.invalidateOpenResult(
          teacherAAccountId,
          schoolId,
          initial.id,
          {
            expectedVersion: 99, // Versión obsoleta o inexistente
            reason: 'Intento de anulación con versión concurrente desfasada',
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza si el docente actor no es el propietario de la sesión ni administrador (ForbiddenError)', async () => {
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro del docente A',
        }
      );

      await expect(
        classroomService.invalidateOpenResult(
          teacherForeignAccountId,
          schoolId,
          initial.id,
          {
            expectedVersion: 1,
            reason: 'Docente no titular intentando anular registro ajeno',
          }
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza si el registro de asistencia no existe (NotFoundError)', async () => {
      await expect(
        classroomService.invalidateOpenResult(
          teacherAAccountId,
          schoolId,
          randomUUID(),
          {
            expectedVersion: 1,
            reason: 'Registro inexistente en la base de datos institucional',
          }
        )
      ).rejects.toThrow(NotFoundError);
    });

    it('rechaza si el registro ya fue invalidado previamente (ConflictError)', async () => {
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro para doble anulación',
        }
      );

      // Primera anulación
      await classroomService.invalidateOpenResult(
        teacherAAccountId,
        schoolId,
        initial.id,
        {
          expectedVersion: 1,
          reason: 'Primera anulación debidamente procesada',
        }
      );

      // Segunda anulación (debe fallar)
      await expect(
        classroomService.invalidateOpenResult(
          teacherAAccountId,
          schoolId,
          initial.id,
          {
            expectedVersion: 2,
            reason: 'Segunda anulación redundante debe ser rechazada',
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza motivo vacío o menor a 10 caracteres (ValidationError)', async () => {
      const initial = await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Registro para validar longitud de motivo',
        }
      );

      await expect(
        classroomService.invalidateOpenResult(
          teacherAAccountId,
          schoolId,
          initial.id,
          {
            expectedVersion: 1,
            reason: 'Corto', // Menor a 10 caracteres
          }
        )
      ).rejects.toThrow(ValidationError);
    });
  });
});
