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
  PreviewExpiredError,
  IdempotencyMismatchError,
} from '../../src/server/contracts/errors.js';
import { randomUUID } from 'node:crypto';

const pool = getAppPool();

describe('T-CLA-09: Cierre atómico del aula (RF-CLA-09, TC-CLA-09-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000059';
  const adminEmail = 'admin.cla09@colegio-test.edu.pe';
  const teacherAEmail = 'docenteA.cla09@colegio-test.edu.pe';
  const teacherForeignEmail = 'docente.ajeno.cla09@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAAccountId: string;
  let teacherForeignAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;

  let sessionAId: string;
  let sessionAVersion: number;
  let scanContextAId: string;

  let studentA1Id: string; // Presente manual
  let studentA2Id: string; // Pendiente -> Futuro ausente
  let studentA3Id: string; // Exento en padrón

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
       VALUES ($1, 'Colegio Close Atomic Test', 'America/Lima', 'ACTIVE', 'soporte@cla09.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.operational_incidents WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.event_deliveries WHERE event_id IN (SELECT event_id FROM app.outbox_events WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cla09%')`).catch(() => {});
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
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'CLA09');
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
      code: 'STU-CLA09-001',
      givenNames: 'Diego',
      familyNames: 'Santillan Pérez',
    });
    studentA1Id = stu1.id;

    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA09-002',
      givenNames: 'Lucía',
      familyNames: 'Fernández Morales',
    });
    studentA2Id = stu2.id;

    const stu3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA09-003',
      givenNames: 'Carlos',
      familyNames: 'García Exento',
    });
    studentA3Id = stu3.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1),
              ($1, $2, $3, $5, 'ACTIVE', '2026-03-01', 1),
              ($1, $2, $3, $6, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, studentA1Id, studentA2Id, studentA3Id]
    );

    // 5. Iniciar sesión de aula para Sección A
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
    sessionAVersion = startedA.version;

    // 6. Crear contexto de escaneo
    const scanCtx = await classroomService.createScanContext(teacherAAccountId, schoolId, {
      classSessionId: sessionAId,
    });
    scanContextAId = scanCtx.id;

    // 7. Marcar studentA3 como EXEMPT en el padrón
    await pool.query(
      `UPDATE app.class_roster
       SET exempt = TRUE, exemption_reason = 'Dispensado médico oficial'
       WHERE session_id = $1 AND student_id = $2`,
      [sessionAId, studentA3Id]
    );
  });

  describe('TC-CLA-09-P: Aceptación Positiva de Cierre Atómico de Aula', () => {
    it('cierra atómicamente sin convertir estudiantes no registrados en faltas', async () => {
      // 1. Confirmar presencia manual de Diego (studentA1)
      await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Presente verificado por docente',
        }
      );

      // 2. Generar resumen de cierre previo
      const preview = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );
      expect(preview.id).toBeDefined();

      // 3. Ejecutar cierre atómico de la sesión de aula
      const closedSession = await classroomService.closeClassSession(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          closePreviewId: preview.id,
          expectedVersion: sessionAVersion,
        }
      );

      // 4. Validar estado de la sesión
      expect(closedSession.state).toBe('CLOSED');
      expect(closedSession.closedAt).toBeDefined();
      expect(closedSession.version).toBe(sessionAVersion + 1);

      // 5. Validar que la presencia se conserva y que no se crean faltas.
      const resA1 = await pool.query(
        `SELECT presence, effective_arrival_at, method, status FROM app.class_results 
         WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [sessionAId, studentA1Id]
      );
      expect(resA1.rows.length).toBe(1);
      expect(resA1.rows[0].presence).toBe('PRESENT');
      expect(resA1.rows[0].method).toBe('MANUAL');

      // - Lucía (studentA2): sin registro de presencia.
      const resA2 = await pool.query(
        `SELECT presence, effective_arrival_at, method, status FROM app.class_results 
         WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [sessionAId, studentA2Id]
      );
      expect(resA2.rows.length).toBe(0);

      // - Carlos (studentA3): EXEMPT, no se genera falta automática
      const resA3 = await pool.query(
        `SELECT presence FROM app.class_results 
         WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [sessionAId, studentA3Id]
      );
      expect(resA3.rows.length).toBe(0); // Permanece exento en class_roster

      // 6. Validar que close_preview quedó en estado CONSUMED
      const previewDb = await pool.query(
        `SELECT state, consumed_at FROM app.close_previews WHERE id = $1`,
        [preview.id]
      );
      expect(previewDb.rows[0].state).toBe('CONSUMED');
      expect(previewDb.rows[0].consumed_at).toBeDefined();

      // 7. Validar evento outbox ClassroomSessionClosed.v1
      const outboxClosed = await pool.query(
        `SELECT * FROM app.outbox_events 
         WHERE aggregate_id = $1 AND event_type = 'ClassroomSessionClosed.v1'`,
        [sessionAId]
      );
      expect(outboxClosed.rows.length).toBe(1);
      expect(outboxClosed.rows[0].aggregate_version).toBe(sessionAVersion + 1);

      // 8. No se genera un evento de asistencia para quien no fue registrado.
      const outboxAbsence = await pool.query(
        `SELECT * FROM app.outbox_events 
         WHERE event_type = 'ClassroomAttendanceRecorded.v1' 
           AND payload->>'studentId' = $1`,
        [studentA2Id]
      );
      expect(outboxAbsence.rows.length).toBe(0);
      const absenceAudit = await pool.query(
        `SELECT id FROM app.audit_events WHERE school_id = $1 AND action = 'CLASSROOM_ABSENCE_RECORDED' AND details->>'sessionId' = $2`,
        [schoolId, sessionAId]
      );
      expect(absenceAudit.rows.length).toBe(0);

      // 9. Validar auditoría append-only
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events 
         WHERE object_id = $1 AND action = 'CLASSROOM_SESSION_CLOSED'`,
        [sessionAId]
      );
      expect(auditRes.rows.length).toBe(1);
      expect(auditRes.rows[0].actor_id).toBe(teacherAAccountId);
    });

    it('soporta Idempotency-Key con replay exacto y detección de conflicto ante cambio de payload', async () => {
      const preview = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      const idempotencyKey = randomUUID();
      const payload = {
        closePreviewId: preview.id,
        expectedVersion: sessionAVersion,
      };

      // Primer llamado
      const closed1 = await classroomService.closeClassSession(
        teacherAAccountId,
        schoolId,
        sessionAId,
        payload,
        { idempotencyKey }
      );
      expect(closed1.state).toBe('CLOSED');

      // Replay idempotente con la misma clave y payload
      const closed2 = await classroomService.closeClassSession(
        teacherAAccountId,
        schoolId,
        sessionAId,
        payload,
        { idempotencyKey }
      );
      expect(closed2).toEqual(closed1);

      // Replay con clave idéntica pero payload diferente (mismatch)
      await expect(
        classroomService.closeClassSession(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            closePreviewId: randomUUID(),
            expectedVersion: sessionAVersion,
          },
          { idempotencyKey }
        )
      ).rejects.toThrow(IdempotencyMismatchError);
    });

    it('permite a un usuario con rol ADMIN cerrar la sesión de cualquier docente', async () => {
      const preview = await classroomService.previewClassClose(
        adminAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      const closed = await classroomService.closeClassSession(
        adminAccountId,
        schoolId,
        sessionAId,
        {
          closePreviewId: preview.id,
          expectedVersion: sessionAVersion,
        }
      );
      expect(closed.state).toBe('CLOSED');
    });
  });

  describe('TC-CLA-09-N: Fallos Obligatorios y Restricciones de Cierre Atómico', () => {
    it('rechaza el cierre si una presencia cambia después del resumen', async () => {
      const preview = await classroomService.previewClassClose(
        teacherAAccountId, schoolId, sessionAId, { expectedVersion: sessionAVersion }
      );
      await classroomService.registerManualClassPresence(teacherAAccountId, schoolId, {
        scanContextId: scanContextAId,
        studentId: studentA1Id,
        identityVerified: true,
        reason: 'Presente verificado por docente',
      });
      await expect(classroomService.closeClassSession(teacherAAccountId, schoolId, sessionAId, {
        closePreviewId: preview.id,
        expectedVersion: sessionAVersion,
      })).rejects.toMatchObject({ code: 'CLOSE_PREVIEW_STALE' });
      const session = await pool.query(`SELECT state FROM app.class_sessions WHERE id = $1`, [sessionAId]);
      expect(session.rows[0].state).toBe('OPEN');
      const results = await pool.query(`SELECT presence FROM app.class_results WHERE session_id = $1 AND status = 'ACTIVE'`, [sessionAId]);
      expect(results.rows.map((row) => row.presence)).toEqual(['PRESENT']);
    });

    it('rechaza un resumen creado con la regla histórica de faltas', async () => {
      const preview = await classroomService.previewClassClose(
        teacherAAccountId, schoolId, sessionAId, { expectedVersion: sessionAVersion }
      );
      await pool.query(`UPDATE app.close_previews SET counts = counts - 'closurePolicy' WHERE id = $1`, [preview.id]);
      await expect(classroomService.closeClassSession(teacherAAccountId, schoolId, sessionAId, {
        closePreviewId: preview.id,
        expectedVersion: sessionAVersion,
      })).rejects.toMatchObject({ code: 'CLOSE_PREVIEW_STALE' });
      const session = await pool.query(`SELECT state FROM app.class_sessions WHERE id = $1`, [sessionAId]);
      expect(session.rows[0].state).toBe('OPEN');
    });

    it('no cancela una vista previa de asistencia creada después del resumen', async () => {
      const preview = await classroomService.previewClassClose(
        teacherAAccountId, schoolId, sessionAId, { expectedVersion: sessionAVersion }
      );
      const scan = await classroomService.previewManual(teacherAAccountId, schoolId, {
        scanContextId: scanContextAId,
        studentId: studentA1Id,
        identityVerified: true,
        reason: 'Identidad verificada sin carnet',
      });
      await expect(classroomService.closeClassSession(teacherAAccountId, schoolId, sessionAId, {
        closePreviewId: preview.id,
        expectedVersion: sessionAVersion,
      })).rejects.toMatchObject({ code: 'PENDING_SCAN_PREVIEW' });
      const pending = await pool.query(`SELECT state FROM app.scan_previews WHERE id = $1`, [scan.id]);
      expect(pending.rows[0].state).toBe('PENDING');
    });

    it('rechaza el cierre si surge una incidencia de aula después del resumen', async () => {
      const preview = await classroomService.previewClassClose(
        teacherAAccountId, schoolId, sessionAId, { expectedVersion: sessionAVersion }
      );
      await pool.query(
        `INSERT INTO app.operational_incidents (school_id, context, scope_id, kind, started_at, reason, status)
         VALUES ($1, 'CLASS', $2, 'SYSTEM_OUTAGE', NOW(), 'Incidencia de prueba posterior', 'ACTIVE')`,
        [schoolId, sessionAId]
      );
      await expect(classroomService.closeClassSession(teacherAAccountId, schoolId, sessionAId, {
        closePreviewId: preview.id,
        expectedVersion: sessionAVersion,
      })).rejects.toMatchObject({ code: 'REVIEW_REQUIRED' });
      const session = await pool.query(`SELECT state FROM app.class_sessions WHERE id = $1`, [sessionAId]);
      expect(session.rows[0].state).toBe('OPEN');
    });

    it('rechaza si un nuevo registro ocurrió tras emitir el resumen (CLOSE_PREVIEW_STALE por desfasaje de versión)', async () => {
      // 1. Generar resumen inicial con sesión en version 1
      const preview = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      // 2. Ocurre una rectificación o cambio que altera la sesión en BD
      await pool.query(
        `UPDATE app.class_sessions SET version = version + 1 WHERE id = $1`,
        [sessionAId]
      );

      // 3. Intentar cerrar con la versión desfasada debe ser rechazado
      await expect(
        classroomService.closeClassSession(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            closePreviewId: preview.id,
            expectedVersion: sessionAVersion,
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza si el resumen de cierre ha caducado tras 60 segundos (PreviewExpiredError, PREVIEW_EXPIRED)', async () => {
      const preview = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      // Avanzar el reloj del servidor 65 segundos (caduca TTL de 60s)
      clock.advance(65 * 1000);

      await expect(
        classroomService.closeClassSession(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            closePreviewId: preview.id,
            expectedVersion: sessionAVersion,
          }
        )
      ).rejects.toThrow(PreviewExpiredError);
    });

    it('rechaza si el resumen de cierre ya fue consumido previamente (ConflictError, CLOSE_PREVIEW_STALE)', async () => {
      const preview = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      // Primer cierre exitoso
      await classroomService.closeClassSession(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          closePreviewId: preview.id,
          expectedVersion: sessionAVersion,
        }
      );

      // Segundo intento con el mismo preview consumido
      await expect(
        classroomService.closeClassSession(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            closePreviewId: preview.id,
            expectedVersion: sessionAVersion + 1,
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza si el docente actor no es el propietario ni administrador (ForbiddenError)', async () => {
      const preview = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      await expect(
        classroomService.closeClassSession(
          teacherForeignAccountId,
          schoolId,
          sessionAId,
          {
            closePreviewId: preview.id,
            expectedVersion: sessionAVersion,
          }
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza si el closePreviewId no existe (NotFoundError)', async () => {
      await expect(
        classroomService.closeClassSession(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            closePreviewId: randomUUID(),
            expectedVersion: sessionAVersion,
          }
        )
      ).rejects.toThrow(NotFoundError);
    });

    it('rechaza si la sesión no existe (NotFoundError)', async () => {
      await expect(
        classroomService.closeClassSession(
          teacherAAccountId,
          schoolId,
          randomUUID(),
          {
            closePreviewId: randomUUID(),
            expectedVersion: 1,
          }
        )
      ).rejects.toThrow(NotFoundError);
    });
  });
});
