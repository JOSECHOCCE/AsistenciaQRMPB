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
} from '../../src/server/contracts/errors.js';
import { randomUUID } from 'node:crypto';

const pool = getAppPool();

describe('T-CLA-12: Reapertura administrativa de aula (RF-CLA-12, TC-CLA-12-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000062';
  const adminEmail = 'admin.cla12@colegio-test.edu.pe';
  const teacherAEmail = 'docenteA.cla12@colegio-test.edu.pe';
  const teacherBEmail = 'docenteB.cla12@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.cla12@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAAccountId: string;
  let teacherBAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;

  let student1Id: string; // Diego (presente)
  let student2Id: string; // Lucía (ausente automático)
  let student3Id: string; // Carlos (ausente automático)

  let closedSessionId: string;
  let closedSessionVersion: number;
  let diegoResultId: string;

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

    // 0. Limpieza previa
    await pool.query(`DELETE FROM app.reopen_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.job_runs WHERE school_id = $1`, [schoolId]).catch(() => {});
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
       VALUES ($1, 'Colegio Reapertura CLA-12', 'America/Lima', 'ACTIVE', 'soporte@cla12.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Usuarios
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'Reapertura');
    adminAccountId = admin.id;

    const teacherA = await createAccount(teacherAEmail, 'DocPass123!', 'TEACHER', 'DocenteA', 'Titular');
    teacherAAccountId = teacherA.id;

    const teacherB = await createAccount(teacherBEmail, 'DocPass123!', 'TEACHER', 'DocenteB', 'Receptor');
    teacherBAccountId = teacherB.id;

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
       VALUES ($1, 'Secundaria', 'SEC12', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Mañana', 'TM12', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '3ro Secundaria', '3SEC12', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    // 5. Sección A
    const secARes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3A-12', '3A12', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secARes.rows[0].id;

    // Asignar docente titular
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

    // 6. Estudiantes
    const s1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA12-01',
      givenNames: 'Diego',
      familyNames: 'Santillán',
    });
    student1Id = s1.id;

    const s2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA12-02',
      givenNames: 'Lucía',
      familyNames: 'Mendoza',
    });
    student2Id = s2.id;

    const s3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-CLA12-03',
      givenNames: 'Carlos',
      familyNames: 'Pérez',
    });
    student3Id = s3.id;

    for (const sid of [student1Id, student2Id, student3Id]) {
      await pool.query(
        `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
         VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
        [schoolId, academicYearId, sectionAId, sid]
      );
    }

    // 7. Preparar sesión CERRADA:
    // Iniciar sesión
    const listA = await classroomService.listClassSessions(teacherAAccountId, schoolId, {
      schoolDay: '2026-03-02',
      sectionId: sectionAId,
    });
    const sPlanned = listA.items[0];
    const session = await classroomService.startClassSession(teacherAAccountId, schoolId, sPlanned.id, {
      expectedVersion: sPlanned.version,
    });

    const scanCtx = await classroomService.createScanContext(teacherAAccountId, schoolId, {
      classSessionId: session.id,
    });

    // Registrar presencia manual de Diego (PRESENT)
    const recDiego = await classroomService.registerManualClassPresence(teacherAAccountId, schoolId, {
      scanContextId: scanCtx.id,
      studentId: student1Id,
      identityVerified: true,
      reason: 'Diego presente en aula comprobado en lista',
    });
    diegoResultId = recDiego.id;

    // Resumen de cierre
    const currentSession = await classroomService.getClassSession(teacherAAccountId, schoolId, session.id);
    const closePrev = await classroomService.previewClassClose(teacherAAccountId, schoolId, session.id, {
      expectedVersion: currentSession.version,
    });

    // Cerrar sesión
    const closedSession = await classroomService.closeClassSession(teacherAAccountId, schoolId, session.id, {
      closePreviewId: closePrev.id,
      expectedVersion: closePrev.sessionVersion,
    });

    closedSessionId = closedSession.id;
    closedSessionVersion = closedSession.version;
    expect(closedSession.state).toBe('CLOSED');
  });

  describe('TC-CLA-12-P: Aceptación Positiva de Reapertura Administrativa', () => {
    it('previsualiza el impacto de la reapertura: identifica ausencias automáticas a revertir y preserva presentes', async () => {
      // 1. Admin previsualiza reapertura asignando a Teacher B como nuevo responsable
      const preview = await classroomService.previewClassReopen(
        adminAccountId,
        schoolId,
        closedSessionId,
        {
          expectedVersion: closedSessionVersion,
          reason: 'Error en lista de asistencia: dos alumnos llegaron con retraso justificado y fueron cerrados como ausentes',
          newOwnerId: teacherBAccountId,
        }
      );

      expect(preview.id).toBeDefined();
      expect(preview.sessionId).toBe(closedSessionId);
      expect(preview.sessionVersion).toBe(closedSessionVersion);
      expect(preview.newOwnerId).toBe(teacherBAccountId);
      expect(preview.expiresAt).toBeDefined();

      // Alumnos que retornarán a PENDING: Lucía y Carlos (ausencias automáticas por SYSTEM_CLOSURE)
      expect(preview.returnToPending).toHaveLength(2);
      const pendingIds = preview.returnToPending.map((s) => s.id);
      expect(pendingIds).toContain(student2Id);
      expect(pendingIds).toContain(student3Id);

      // Registros preservados: Diego (PRESENT, registrado manualmente antes del cierre)
      expect(preview.preservedRecordIds).toHaveLength(1);
      expect(preview.preservedRecordIds).toContain(diegoResultId);

      // Verificación en BD de preview
      const previewDb = await pool.query(`SELECT state FROM app.reopen_previews WHERE id = $1`, [preview.id]);
      expect(previewDb.rows[0].state).toBe('PENDING');
    });

    it('ejecuta la reapertura administrativa: transiciona a OPEN, quality_status a REQUIRES_REVIEW, revierte ausencias automáticas a PENDING, conserva presentes y emite outbox y auditoría', async () => {
      // 1. Generar preview
      const preview = await classroomService.previewClassReopen(
        adminAccountId,
        schoolId,
        closedSessionId,
        {
          expectedVersion: closedSessionVersion,
          reason: 'Reapertura autorizada por dirección: subsanación de ausencias involuntarias',
          newOwnerId: teacherBAccountId,
        }
      );

      // 2. Ejecutar reapertura
      const reopened = await classroomService.reopenClassSession(
        adminAccountId,
        schoolId,
        closedSessionId,
        {
          reopenPreviewId: preview.id,
          expectedVersion: closedSessionVersion,
        }
      );

      // Verificación de estado de la sesión
      expect(reopened.state).toBe('OPEN');
      expect(reopened.qualityStatus).toBe('REQUIRES_REVIEW');
      expect(reopened.ownerId).toBe(teacherBAccountId);
      expect(reopened.ownershipVersion).toBe(2);
      expect(reopened.version).toBe(closedSessionVersion + 1);

      // Verificación de ciclo y closure_history en BD
      const sessionDb = await pool.query(
        `SELECT closure_cycle, closure_history, state, quality_status FROM app.class_sessions WHERE id = $1`,
        [closedSessionId]
      );
      expect(sessionDb.rows[0].closure_cycle).toBe(2);
      expect(sessionDb.rows[0].closure_history).toHaveLength(2);
      expect(sessionDb.rows[0].closure_history[0].closedBy).toBe(teacherAAccountId);
      expect(sessionDb.rows[0].closure_history[1].reopenedBy).toBe(adminAccountId);
      expect(sessionDb.rows[0].closure_history[1].reason).toContain('Reapertura autorizada');

      // Verificación de alumnos:
      // Diego sigue PRESENT activo
      const results = await classroomService.getClassResults(
        teacherBAccountId,
        schoolId,
        closedSessionId
      );
      expect(results.items).toHaveLength(1);
      expect(results.items[0].studentId).toBe(student1Id);
      expect(results.items[0].state).toBe('PRESENT');

      // DEC-18: al cerrar no se crean filas ABSENT; al reabrir, los 2 alumnos no registrados vuelven a PENDING en el padrón
      const roster = await classroomService.getClassRoster(
        teacherBAccountId,
        schoolId,
        closedSessionId
      );
      expect(roster.items).toHaveLength(3);
      const pendingRoster = roster.items.filter((r) => r.attendanceState === 'PENDING');
      expect(pendingRoster.map((r) => r.studentId)).toEqual(expect.arrayContaining([student2Id, student3Id]));

      // Evento outbox ClassroomSessionReopened.v1
      const outboxRes = await pool.query(
        `SELECT * FROM app.outbox_events 
         WHERE event_type = 'ClassroomSessionReopened.v1' AND aggregate_id = $1`,
        [closedSessionId]
      );
      expect(outboxRes.rows).toHaveLength(1);
      const payload = typeof outboxRes.rows[0].payload === 'string'
        ? JSON.parse(outboxRes.rows[0].payload)
        : outboxRes.rows[0].payload;
      expect(payload.sessionId).toBe(closedSessionId);
      expect(payload.closureCycle).toBe(2);

      // Evento de auditoría append-only
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events 
         WHERE action = 'CLASSROOM_SESSION_REOPENED' AND object_id = $1`,
        [closedSessionId]
      );
      expect(auditRes.rows).toHaveLength(1);
      expect(auditRes.rows[0].actor_id).toBe(adminAccountId);
    });

    it('soporta Idempotency-Key con replay exacto en previewClassReopen y reopenClassSession', async () => {
      const idemKeyPreview = randomUUID();
      const inputPrev = {
        expectedVersion: closedSessionVersion,
        reason: 'Reapertura para verificación de Idempotency-Key',
        newOwnerId: teacherBAccountId,
      };

      const prev1 = await classroomService.previewClassReopen(
        adminAccountId,
        schoolId,
        closedSessionId,
        inputPrev,
        { idempotencyKey: idemKeyPreview }
      );
      const prev2 = await classroomService.previewClassReopen(
        adminAccountId,
        schoolId,
        closedSessionId,
        inputPrev,
        { idempotencyKey: idemKeyPreview }
      );
      expect(prev2.id).toBe(prev1.id);

      const idemKeyReopen = randomUUID();
      const inputReopen = {
        reopenPreviewId: prev1.id,
        expectedVersion: closedSessionVersion,
      };

      const reopened1 = await classroomService.reopenClassSession(
        adminAccountId,
        schoolId,
        closedSessionId,
        inputReopen,
        { idempotencyKey: idemKeyReopen }
      );
      const reopened2 = await classroomService.reopenClassSession(
        adminAccountId,
        schoolId,
        closedSessionId,
        inputReopen,
        { idempotencyKey: idemKeyReopen }
      );
      expect(reopened2.id).toBe(reopened1.id);
      expect(reopened2.version).toBe(reopened1.version);
    });
  });

  describe('TC-CLA-12-N: Fallos Obligatorios y Restricciones de Reapertura', () => {
    it('un docente o tutor ordinario NO puede previsualizar ni reabrir una sesión cerrada ni borrar evidencia', async () => {
      // Teacher A intentando preview
      await expect(
        classroomService.previewClassReopen(teacherAAccountId, schoolId, closedSessionId, {
          expectedVersion: closedSessionVersion,
          reason: 'Intento de reapertura por docente titular no autorizado',
          newOwnerId: teacherBAccountId,
        })
      ).rejects.toThrow(ForbiddenError);

      // Teacher A intentando reapertura directa
      await expect(
        classroomService.reopenClassSession(teacherAAccountId, schoolId, closedSessionId, {
          reopenPreviewId: randomUUID(),
          expectedVersion: closedSessionVersion,
        })
      ).rejects.toThrow(ForbiddenError);

      // Apoderado intentando reapertura
      await expect(
        classroomService.previewClassReopen(guardianAccountId, schoolId, closedSessionId, {
          expectedVersion: closedSessionVersion,
          reason: 'Intento de reapertura por apoderado',
          newOwnerId: teacherBAccountId,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar solicitud de reapertura si la sesión NO está cerrada (SESSION_NOT_CLOSED)', async () => {
      // Iniciar una sesión de aula hoy para otra sección o fecha que esté OPEN
      const openSessionRes = await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status, owner_id, version, created_at, updated_at
         ) VALUES ($1, $2, '2026-03-03', 'OPEN', 'NORMAL', $3, 1, NOW(), NOW())
         RETURNING id`,
        [schoolId, sectionAId, teacherAAccountId]
      );
      const openId = openSessionRes.rows[0].id;

      await expect(
        classroomService.previewClassReopen(adminAccountId, schoolId, openId, {
          expectedVersion: 1,
          reason: 'Intento de previsualizar reapertura en sesión no cerrada',
          newOwnerId: teacherBAccountId,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar previsualización si el receptor propuesto no es un docente o administrador elegible', async () => {
      await expect(
        classroomService.previewClassReopen(adminAccountId, schoolId, closedSessionId, {
          expectedVersion: closedSessionVersion,
          reason: 'Intento de asignar responsable a un apoderado',
          newOwnerId: guardianAccountId, // Apoderado
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar reapertura si la vista previa expiró (TTL > 60s, PreviewExpiredError)', async () => {
      const preview = await classroomService.previewClassReopen(
        adminAccountId,
        schoolId,
        closedSessionId,
        {
          expectedVersion: closedSessionVersion,
          reason: 'Reapertura para prueba de expiración TTL',
          newOwnerId: teacherBAccountId,
        }
      );

      // Forzar expiración adelantando el reloj 61 segundos (TTL = 60s)
      clock.advance(61 * 1000);

      await expect(
        classroomService.reopenClassSession(adminAccountId, schoolId, closedSessionId, {
          reopenPreviewId: preview.id,
          expectedVersion: closedSessionVersion,
        })
      ).rejects.toThrow(PreviewExpiredError);

      const checkDb = await pool.query(`SELECT state FROM app.reopen_previews WHERE id = $1`, [preview.id]);
      expect(checkDb.rows[0].state).toBe('EXPIRED');
    });

    it('debe rechazar reapertura si hay desfasaje de versión optimista (VERSION_CONFLICT)', async () => {
      const preview = await classroomService.previewClassReopen(
        adminAccountId,
        schoolId,
        closedSessionId,
        {
          expectedVersion: closedSessionVersion,
          reason: 'Reapertura para prueba de versión incorrecta',
          newOwnerId: teacherBAccountId,
        }
      );

      await expect(
        classroomService.reopenClassSession(adminAccountId, schoolId, closedSessionId, {
          reopenPreviewId: preview.id,
          expectedVersion: 999, // Versión desfasada
        })
      ).rejects.toThrow(ConflictError);
    });
  });
});
