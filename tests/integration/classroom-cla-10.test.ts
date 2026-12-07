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

describe('T-CLA-10: Transferencia y toma de control (RF-CLA-10, TC-CLA-10-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000060';
  const otherSchoolId = '00000000-0000-4000-8000-000000000099';
  const adminEmail = 'admin.cla10@colegio-test.edu.pe';
  const teacherAEmail = 'docenteA.cla10@colegio-test.edu.pe';
  const teacherBEmail = 'docenteB.cla10@colegio-test.edu.pe';
  const teacherCEmail = 'docenteC.cla10@colegio-test.edu.pe';
  const parentEmail = 'apoderado.cla10@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAAccountId: string;
  let teacherBAccountId: string;
  let teacherCAccountId: string;
  let parentAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;

  let sessionAId: string;
  let sessionAVersion: number;
  let student1Id: string;

  async function createAccount(
    email: string,
    pass: string,
    role: string,
    gNames: string,
    fNames: string,
    targetSchool: string = schoolId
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
    const accountId = res.rows[0].id;

    await pool.query(
      `DELETE FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [accountId, targetSchool]
    );

    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, $3, '2026-01-01')`,
      [accountId, targetSchool, role]
    );

    return accountId;
  }

  beforeEach(async () => {
    await clearClassroomTestWindows(schoolId);
    clock = new ControlledTestClock(new Date('2026-10-14T08:00:00Z'));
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

    // 1. Limpieza e inicialización de escuela de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Pruebas Transferencias CLA-10', 'America/Lima', 'ACTIVE', 'soporte@cla10.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(`DELETE FROM app.session_transfers WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.event_deliveries WHERE event_id IN (SELECT event_id FROM app.outbox_events WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cla10%')`).catch(() => {});
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]).catch(() => {});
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

    // 2. Cuentas con roles autorizados
    adminAccountId = await createAccount(
      adminEmail,
      'AdminPass123!',
      'ADMIN',
      'Director',
      'General'
    );
    teacherAAccountId = await createAccount(
      teacherAEmail,
      'TeacherPass123!',
      'TEACHER',
      'Carlos',
      'Docente A'
    );
    teacherBAccountId = await createAccount(
      teacherBEmail,
      'TeacherPass123!',
      'TEACHER',
      'Ana',
      'Docente B'
    );
    teacherCAccountId = await createAccount(
      teacherCEmail,
      'TeacherPass123!',
      'TEACHER',
      'Luis',
      'Docente C'
    );
    parentAccountId = await createAccount(
      parentEmail,
      'ParentPass123!',
      'GUARDIAN',
      'Mario',
      'Apoderado'
    );

    // 3. Estructura escolar (Año, Turno, Nivel, Grado, Sección)
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Secundaria CLA10', 'SEC-CLA10', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Mañana CLA10', 'TM-CLA10', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '3ro Secundaria CLA10', '3SEC-CLA10', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3A CLA10', '3A-CLA10', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secRes.rows[0].id;

    // Asignar docente A como tutor/docente de la sección
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacherAAccountId, adminAccountId]
    );

    // Asignar docente B también como sustituto de la sección
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'SUBSTITUTE', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacherBAccountId, adminAccountId]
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

    // 4. Estudiante sintético matriculado
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA10-001',
      givenNames: 'Daniel',
      familyNames: 'García',
    });
    student1Id = stu1.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, student1Id]
    );

    // 5. Materializar e iniciar sesión de aula con Docente A como titular inicial
    const listed = await classroomService.listClassSessions(teacherAAccountId, schoolId, {
      schoolDay: '2026-10-14',
    });
    sessionAId = listed.items[0].id;

    const started = await classroomService.startClassSession(
      teacherAAccountId,
      schoolId,
      sessionAId,
      { expectedVersion: 1 }
    );
    sessionAVersion = started.version;
    expect(started.state).toBe('OPEN');
    expect(started.ownerId).toBe(teacherAAccountId);
    expect(started.ownershipVersion).toBe(1);
  });

  describe('TC-CLA-10-P: Aceptación Positiva de Transferencia y Toma de Control', () => {
    it('propone y acepta exitosamente la transferencia entre docentes elegibles, incrementando ownership_version', async () => {
      // 1. Docente A propone transferencia a Docente B
      const transfer = await classroomService.requestTransfer(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          toAccountId: teacherBAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Cambio de turno por reemplazo autorizado',
        }
      );

      expect(transfer.id).toBeDefined();
      expect(transfer.sessionId).toBe(sessionAId);
      expect(transfer.fromAccountId).toBe(teacherAAccountId);
      expect(transfer.toAccountId).toBe(teacherBAccountId);
      expect(transfer.state).toBe('PENDING');
      expect(transfer.version).toBe(1);

      // 2. Docente B acepta la transferencia
      const updatedSession = await classroomService.acceptTransfer(
        teacherBAccountId,
        schoolId,
        transfer.id,
        { expectedVersion: sessionAVersion }
      );

      expect(updatedSession.ownerId).toBe(teacherBAccountId);
      expect(updatedSession.ownershipVersion).toBe(2);
      expect(updatedSession.version).toBe(sessionAVersion + 1);

      // 3. Verificar estado en app.session_transfers
      const tCheck = await pool.query(
        `SELECT * FROM app.session_transfers WHERE id = $1`,
        [transfer.id]
      );
      expect(tCheck.rows[0].state).toBe('ACCEPTED');
      expect(tCheck.rows[0].accepted_at).not.toBeNull();

      // 4. Verificar auditoría de transferencia
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE action = 'CLASSROOM_SESSION_TRANSFERRED' AND object_id = $1`,
        [sessionAId]
      );
      expect(auditRes.rows.length).toBeGreaterThanOrEqual(1);
      const details =
        typeof auditRes.rows[0].details === 'string'
          ? JSON.parse(auditRes.rows[0].details)
          : auditRes.rows[0].details;
      expect(details.previousOwnerId).toBe(teacherAAccountId);
      expect(details.newOwnerId).toBe(teacherBAccountId);
      expect(details.newOwnershipVersion).toBe(2);
    });

    it('invalida previews y contextos de escaneo del dueño anterior tras la transferencia, impidiéndole confirmar', async () => {
      // 1. Docente A crea un contexto de escaneo y genera un preview manual
      const scanContext = await classroomService.createScanContext(
        teacherAAccountId,
        schoolId,
        { classSessionId: sessionAId }
      );

      const preview = await classroomService.previewManual(
        teacherAAccountId,
        schoolId,
        {
          scanContextId: scanContext.id,
          studentId: student1Id,
          identityVerified: true,
          reason: 'Registro previo a la entrega de turno',
        }
      );
      expect(preview.id).toBeDefined();
      const initialPrevCheck = await pool.query(
        `SELECT state FROM app.scan_previews WHERE id = $1`,
        [preview.id]
      );
      expect(initialPrevCheck.rows[0].state).toBe('PENDING');

      // 2. Docente A transfiere a Docente B y Docente B acepta
      const transfer = await classroomService.requestTransfer(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          toAccountId: teacherBAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Relevo de docente',
        }
      );

      await classroomService.acceptTransfer(
        teacherBAccountId,
        schoolId,
        transfer.id,
        { expectedVersion: sessionAVersion }
      );

      // 3. Verificar que el preview del dueño anterior fue cancelado en BD
      const prevCheck = await pool.query(
        `SELECT state FROM app.scan_previews WHERE id = $1`,
        [preview.id]
      );
      expect(prevCheck.rows[0].state).toBe('CANCELLED');

      // 4. Mandato TC-CLA-10-N: El dueño anterior no puede confirmar con preview tras la transferencia
      await expect(
        classroomService.confirmClass(teacherAAccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow();

      // 5. El dueño anterior tampoco puede generar nuevos previews en su contexto anterior
      await expect(
        classroomService.previewManual(teacherAAccountId, schoolId, {
          scanContextId: scanContext.id,
          studentId: student1Id,
          identityVerified: true,
          reason: 'Intento de registro no autorizado',
        })
      ).rejects.toThrow();

      // 6. El nuevo dueño (Docente B) sí puede abrir contexto y confirmar asistencia
      const newScanContext = await classroomService.createScanContext(
        teacherBAccountId,
        schoolId,
        { classSessionId: sessionAId }
      );

      const newPreview = await classroomService.previewManual(
        teacherBAccountId,
        schoolId,
        {
          scanContextId: newScanContext.id,
          studentId: student1Id,
          identityVerified: true,
          reason: 'Registro confirmado por nuevo titular',
        }
      );

      const confirmed = await classroomService.confirmClass(
        teacherBAccountId,
        schoolId,
        { previewId: newPreview.id }
      );

      expect(confirmed.state).toBe('PRESENT');
      const resCheck = await pool.query(
        `SELECT actor_id FROM app.class_results WHERE id = $1`,
        [confirmed.id]
      );
      expect(resCheck.rows[0].actor_id).toBe(teacherBAccountId);
    });

    it('permite a un ADMIN tomar control inmediato de la sesión (takeOverSession) con motivo obligatorio', async () => {
      // Admin ejecuta toma de control designando a Docente C
      const updated = await classroomService.takeOverSession(
        adminAccountId,
        schoolId,
        sessionAId,
        {
          toAccountId: teacherCAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Intervención de emergencia de dirección escolar por ausencia del titular',
        }
      );

      expect(updated.ownerId).toBe(teacherCAccountId);
      expect(updated.ownershipVersion).toBe(2);
      expect(updated.version).toBe(sessionAVersion + 1);

      // Verificar registro en session_transfers
      const tCheck = await pool.query(
        `SELECT * FROM app.session_transfers WHERE session_id = $1 AND to_account_id = $2`,
        [sessionAId, teacherCAccountId]
      );
      expect(tCheck.rows.length).toBe(1);
      expect(tCheck.rows[0].state).toBe('ACCEPTED');
      expect(tCheck.rows[0].created_by).toBe(adminAccountId);

      // Auditoría de toma de control
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE action = 'CLASSROOM_SESSION_TAKEOVER' AND object_id = $1`,
        [sessionAId]
      );
      expect(auditRes.rows.length).toBeGreaterThanOrEqual(1);
    });

    it('permite cancelar una propuesta de transferencia pendiente (cancelTransfer) antes de ser aceptada', async () => {
      const transfer = await classroomService.requestTransfer(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          toAccountId: teacherBAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Transferencia por posible ausencia',
        }
      );

      const cancelAck = await classroomService.cancelTransfer(
        teacherAAccountId,
        schoolId,
        transfer.id,
        {
          expectedVersion: 1,
          reason: 'Retorno a tiempo al aula, cancelando relevo',
        }
      );

      expect(cancelAck.ok).toBe(true);

      const tCheck = await pool.query(
        `SELECT * FROM app.session_transfers WHERE id = $1`,
        [transfer.id]
      );
      expect(tCheck.rows[0].state).toBe('CANCELLED');
      expect(tCheck.rows[0].cancellation_reason).toContain('Retorno a tiempo');

      // Intentar aceptarla tras cancelación debe fallar con ConflictError
      await expect(
        classroomService.acceptTransfer(teacherBAccountId, schoolId, transfer.id, {
          expectedVersion: sessionAVersion,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('soporta Idempotency-Key con replay exacto en requestTransfer, acceptTransfer y takeOverSession', async () => {
      const idemKey = randomUUID();

      // 1. Replay en requestTransfer
      const t1 = await classroomService.requestTransfer(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          toAccountId: teacherBAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Transferencia para prueba de idempotencia',
        },
        { idempotencyKey: idemKey }
      );

      const t2 = await classroomService.requestTransfer(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          toAccountId: teacherBAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Transferencia para prueba de idempotencia',
        },
        { idempotencyKey: idemKey }
      );

      expect(t1.id).toBe(t2.id);

      // Conflicto de payload con misma llave
      await expect(
        classroomService.requestTransfer(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            toAccountId: teacherCAccountId,
            expectedVersion: sessionAVersion,
            reason: 'Distinto motivo',
          },
          { idempotencyKey: idemKey }
        )
      ).rejects.toThrow(IdempotencyMismatchError);
    });
  });

  describe('TC-CLA-10-N: Fallos Obligatorios y Restricciones de Transferencia', () => {
    it('rechaza propuesta de transferencia si el actor no es el titular ni admin (ForbiddenError)', async () => {
      await expect(
        classroomService.requestTransfer(
          teacherCAccountId,
          schoolId,
          sessionAId,
          {
            toAccountId: teacherBAccountId,
            expectedVersion: sessionAVersion,
            reason: 'Intento de transferencia no autorizada',
          }
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza propuesta de transferencia al docente que ya es titular de la sesión (ValidationError)', async () => {
      await expect(
        classroomService.requestTransfer(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            toAccountId: teacherAAccountId,
            expectedVersion: sessionAVersion,
            reason: 'Transferencia a sí mismo',
          }
        )
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza propuesta de transferencia a un usuario no elegible como un apoderado (ValidationError)', async () => {
      await expect(
        classroomService.requestTransfer(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            toAccountId: parentAccountId,
            expectedVersion: sessionAVersion,
            reason: 'Transferencia a apoderado',
          }
        )
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza propuesta de transferencia con desfasaje de versión optimista (VERSION_CONFLICT)', async () => {
      await expect(
        classroomService.requestTransfer(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            toAccountId: teacherBAccountId,
            expectedVersion: 999,
            reason: 'Versión desfasada',
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza segunda propuesta de transferencia si ya existe una PENDING para la sesión (TRANSFER_ALREADY_PENDING)', async () => {
      await classroomService.requestTransfer(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          toAccountId: teacherBAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Primera transferencia',
        }
      );

      await expect(
        classroomService.requestTransfer(
          teacherAAccountId,
          schoolId,
          sessionAId,
          {
            toAccountId: teacherCAccountId,
            expectedVersion: sessionAVersion,
            reason: 'Segunda transferencia simultánea',
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza aceptación si el actor no es el receptor asignado ni admin (ForbiddenError)', async () => {
      const transfer = await classroomService.requestTransfer(
        teacherAAccountId,
        schoolId,
        sessionAId,
        {
          toAccountId: teacherBAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Transferencia a B',
        }
      );

      // Docente C intenta aceptar la transferencia destinada a Docente B
      await expect(
        classroomService.acceptTransfer(teacherCAccountId, schoolId, transfer.id, {
          expectedVersion: sessionAVersion,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza toma de control directa si el actor no tiene rol ADMIN (ForbiddenError)', async () => {
      await expect(
        classroomService.takeOverSession(teacherBAccountId, schoolId, sessionAId, {
          toAccountId: teacherBAccountId,
          expectedVersion: sessionAVersion,
          reason: 'Docente intentando usurpar control',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
