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

describe('T-CLA-08: Resumen de cierre de aula (RF-CLA-08, TC-CLA-08-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000058';
  const adminEmail = 'admin.cla08@colegio-test.edu.pe';
  const teacherAEmail = 'docenteA.cla08@colegio-test.edu.pe';
  const teacherForeignEmail = 'docente.ajeno.cla08@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAAccountId: string;
  let teacherForeignAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;

  let sessionAId: string;
  let sessionAVersion: number;
  let scanContextAId: string;

  let studentA1Id: string; // Presente
  let studentA2Id: string; // Futuro ausente (pending)
  let studentA3Id: string; // Exento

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
       VALUES ($1, 'Colegio Close Preview Test', 'America/Lima', 'ACTIVE', 'soporte@cla08.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.operational_incidents WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.event_deliveries WHERE event_id IN (SELECT event_id FROM app.outbox_events WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cla08%')`).catch(() => {});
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
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'CLA08');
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
      code: 'STU-CLA08-001',
      givenNames: 'Diego',
      familyNames: 'Santillan Pérez',
    });
    studentA1Id = stu1.id;

    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA08-002',
      givenNames: 'Lucía',
      familyNames: 'Fernández Morales',
    });
    studentA2Id = stu2.id;

    const stu3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA08-003',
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

    // 7. Marcar a studentA3 como EXEMPT en el padrón
    await pool.query(
      `UPDATE app.class_roster
       SET exempt = TRUE, exemption_reason = 'Dispensado médico oficial'
       WHERE session_id = $1 AND student_id = $2`,
      [sessionAId, studentA3Id]
    );
  });

  describe('TC-CLA-08-P: Aceptación Positiva de Resumen de Cierre de Aula', () => {
    it('produce un resumen con la lista nominativa de estudiantes no registrados', async () => {
      // 1. Confirmar presencia manual de Diego (studentA1)
      await classroomService.registerManualClassPresence(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContextAId,
          studentId: studentA1Id,
          identityVerified: true,
          reason: 'Presente en aula verificado',
        }
      );

      // 2. Generar preview de cierre
      const preview = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      // 3. Validar estructura ClosePreview
      expect(preview.id).toBeDefined();
      expect(preview.sessionId).toBe(sessionAId);
      expect(preview.sessionVersion).toBe(sessionAVersion);
      expect(preview.rosterVersion).toBe(1);

      // 4. Validar conteos
      // - Diego (studentA1): presente (1)
      // - Lucía (studentA2): sin registrar (1)
      // - Carlos (studentA3): exento (1)
      // - absent: 0 antes del cierre
      expect(preview.counts.present).toBe(1);
      expect(preview.counts.absent).toBe(0);
      expect(preview.counts.pending).toBe(1);
      expect(preview.counts.exempt).toBe(1);

      // 5. Validar lista de estudiantes sin registro, sin presentarlos como faltas.
      expect(preview.notRegistered).toHaveLength(1);
      expect(preview.notRegistered?.[0].id).toBe(studentA2Id);
      expect(preview.notRegistered?.[0].displayName).toContain('Fernández Morales, Lucía');
      expect(preview.notRegistered?.[0].sectionLabel).toContain('3ro Grado Secundaria "3A"');
      expect(preview).not.toHaveProperty('wouldBeAbsent');

      // 6. Validar TTL de 60 segundos
      const expectedExpiresAt = new Date(clock.now().getTime() + 60 * 1000).toISOString();
      expect(preview.expiresAt).toBe(expectedExpiresAt);

      // 7. Validar persistencia en base de datos (app.close_previews)
      const dbRes = await pool.query(
        `SELECT * FROM app.close_previews WHERE id = $1`,
        [preview.id]
      );
      expect(dbRes.rows.length).toBe(1);
      const row = dbRes.rows[0];
      expect(row.state).toBe('PENDING');
      expect(row.session_version).toBe(sessionAVersion);
      expect(row.absent_ids_hash).toBeDefined();
      const countsInDb = typeof row.counts === 'string' ? JSON.parse(row.counts) : row.counts;
      expect(countsInDb.present).toBe(1);
      expect(countsInDb.pending).toBe(1);
      expect(countsInDb.exempt).toBe(1);
    });

    it('soporta Idempotency-Key con replay exacto y detección de conflicto ante cambio de payload', async () => {
      const idempotencyKey = randomUUID();
      const payload = { expectedVersion: sessionAVersion };

      // Primer llamado
      const preview1 = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        payload,
        { idempotencyKey }
      );
      expect(preview1.id).toBeDefined();

      // Replay idempotente con exactamente la misma clave y payload
      const preview2 = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        payload,
        { idempotencyKey }
      );
      expect(preview2).toEqual(preview1);

      // Replay con clave idéntica pero payload diferente (mismatch)
      await expect(
        classroomService.previewClassClose(
          teacherAAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: sessionAVersion + 10 },
          { idempotencyKey }
        )
      ).rejects.toThrow(IdempotencyMismatchError);
    });

    it('recupera intacto un resumen histórico con la misma clave', async () => {
      const idempotencyKey = randomUUID();
      const payload = { expectedVersion: sessionAVersion };
      const current = await classroomService.previewClassClose(
        teacherAAccountId, schoolId, sessionAId, payload, { idempotencyKey }
      );
      const { notRegistered, ...base } = current;
      const historic = { ...base, wouldBeAbsent: notRegistered };
      await pool.query(
        `UPDATE app.idempotency_records SET response_body = $1::jsonb WHERE actor_id = $2 AND operation_name = 'previewClassClose' AND idempotency_key = $3`,
        [JSON.stringify(historic), teacherAAccountId, idempotencyKey]
      );
      const replay = await classroomService.previewClassClose(
        teacherAAccountId, schoolId, sessionAId, payload, { idempotencyKey }
      );
      expect(replay).toEqual(historic);
      const previews = await pool.query(`SELECT id FROM app.close_previews WHERE session_id = $1`, [sessionAId]);
      expect(previews.rows).toHaveLength(1);
    });

    it('permite a un usuario con rol ADMIN solicitar el resumen de cierre de la sesión', async () => {
      const preview = await classroomService.previewClassClose(
        adminAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      expect(preview.id).toBeDefined();
      expect(preview.sessionId).toBe(sessionAId);
    });

    it('funciona a través del alias previewClassClosure', async () => {
      const preview = await classroomService.previewClassClosure(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );

      expect(preview.id).toBeDefined();
      expect(preview.sessionId).toBe(sessionAId);
    });
  });

  describe('TC-CLA-08-N: Fallos Obligatorios y Restricciones de Resumen de Cierre', () => {
    it('bloquea la preparación del cierre si existe un preview QR pendiente de confirmación (ConflictError, PENDING_SCAN_PREVIEW)', async () => {
      // 1. Generar un preview manual/QR pendiente
      await classroomService.previewManual(teacherAAccountId, schoolId, {
        scanContextId: scanContextAId,
        studentId: studentA1Id,
        identityVerified: true,
        reason: 'Preview generado pero aún no confirmado',
      });

      // 2. Intentar solicitar el resumen de cierre -> debe ser rechazado
      await expect(
        classroomService.previewClassClose(
          teacherAAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: sessionAVersion }
        )
      ).rejects.toThrow(ConflictError);

      try {
        await classroomService.previewClassClose(
          teacherAAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: sessionAVersion }
        );
      } catch (err: any) {
        expect(err.code || err.message).toContain('PENDING_SCAN_PREVIEW');
      }
    });

    it('bloquea el resumen si existe una incidencia operativa activa en aula (ConflictError, REVIEW_REQUIRED)', async () => {
      // 1. Registrar una incidencia operativa activa en contexto CLASS
      await pool.query(
        `INSERT INTO app.operational_incidents (
           school_id, context, scope_id, kind, started_at, reason, status
         ) VALUES ($1, 'CLASS', $2, 'SYSTEM_OUTAGE', NOW(), 'Falla de conectividad local en aula', 'ACTIVE')`,
        [schoolId, sessionAId]
      );

      // 2. Intentar solicitar el resumen de cierre -> debe ser rechazado
      await expect(
        classroomService.previewClassClose(
          teacherAAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: sessionAVersion }
        )
      ).rejects.toThrow(ConflictError);

      try {
        await classroomService.previewClassClose(
          teacherAAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: sessionAVersion }
        );
      } catch (err: any) {
        expect(err.code || err.message).toContain('REVIEW_REQUIRED');
      }
    });

    it('una incidencia exclusiva de puerta (GATE) NO bloquea la preparación del cierre de aula', async () => {
      // 1. Registrar una incidencia en contexto GATE (puerta independiente)
      await pool.query(
        `INSERT INTO app.operational_incidents (
           school_id, context, scope_id, kind, started_at, reason, status
         ) VALUES ($1, 'GATE', $2, 'GATE_SCANNER_FAIL', NOW(), 'Torniquete de puerta bloqueado', 'ACTIVE')`,
        [schoolId, randomUUID()]
      );

      // 2. El resumen de aula debe proceder sin ser bloqueado por la incidencia de puerta
      const preview = await classroomService.previewClassClose(
        teacherAAccountId,
        schoolId,
        sessionAId,
        { expectedVersion: sessionAVersion }
      );
      expect(preview.id).toBeDefined();
    });

    it('rechaza si la sesión no se encuentra en estado OPEN (ConflictError, SESSION_NOT_OPEN)', async () => {
      // Simular sesión cerrada en BD
      await pool.query(
        `UPDATE app.class_sessions SET state = 'CLOSED', closed_at = NOW() WHERE id = $1`,
        [sessionAId]
      );

      await expect(
        classroomService.previewClassClose(
          teacherAAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: sessionAVersion }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza desfasaje de versión optimista de la sesión (ConflictError, VERSION_CONFLICT)', async () => {
      await expect(
        classroomService.previewClassClose(
          teacherAAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: sessionAVersion + 99 } // Versión no coincidente
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza si el docente no es el titular de la sesión ni administrador (ForbiddenError)', async () => {
      await expect(
        classroomService.previewClassClose(
          teacherForeignAccountId,
          schoolId,
          sessionAId,
          { expectedVersion: sessionAVersion }
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza si la sesión no existe (NotFoundError)', async () => {
      await expect(
        classroomService.previewClassClose(
          teacherAAccountId,
          schoolId,
          randomUUID(),
          { expectedVersion: 1 }
        )
      ).rejects.toThrow(NotFoundError);
    });
  });
});
