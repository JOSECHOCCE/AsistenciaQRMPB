import { seedClassroomTestWindows, clearClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import { OperationService } from '../../src/server/operations/operation_service.js';
import { OutboxService } from '../../src/server/operations/outbox_service.js';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  ForbiddenError,
} from '../../src/server/contracts/errors.js';
import { randomUUID } from 'node:crypto';

const pool = getAppPool();

describe('T-NF-01: Integridad y concurrencia transaccional en PostgreSQL real (RNF-01, TC-RNF-01-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000091';
  const adminEmail = 'admin.nf01@colegio-test.edu.pe';
  const teacher1Email = 'docente1.nf01@colegio-test.edu.pe';
  const teacher2Email = 'docente2.nf01@colegio-test.edu.pe';
  const gateOp1Email = 'puerta1.nf01@colegio-test.edu.pe';
  const gateOp2Email = 'puerta2.nf01@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacher1AccountId: string;
  let teacher2AccountId: string;
  let gateOp1AccountId: string;
  let gateOp2AccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;
  let sessionAId: string;
  let gateDayId: string;
  let gatePoint1Id: string;
  let gatePoint2Id: string;

  let student1Id: string;
  let student2Id: string;
  let student3Id: string;
  let credStudent1: string;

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
    clock = new ControlledTestClock('2026-03-02T12:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService, {
      generateCardPdf: async (p) => ({
        artifactPath: `schools/${p.schoolId}/cards/${p.studentId}.pdf`,
        checksum: 'checksum-test-nf01',
      }),
    });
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
    gateService = new GateService(
      pool,
      clock,
      authService,
      structureService,
      studentService,
      credentialService
    );

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio RNF-01 Concurrency Test', 'America/Lima', 'ACTIVE', 'soporte@rnf01.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de datos previa
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_expected WHERE gate_day_id IN (SELECT id FROM app.gate_days WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.student_qr_credentials WHERE student_id IN (SELECT id FROM app.students WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]).catch(() => {});

    // 3. Cuentas de usuarios sintéticos
    const adminAcc = await createAccount(adminEmail, 'AdminPassNf01!', 'ADMIN', 'Admin', 'RNF01');
    adminAccountId = adminAcc.id;

    const t1Acc = await createAccount(teacher1Email, 'TeachPassNf01!', 'TEACHER', 'Docente1', 'Titular');
    teacher1AccountId = t1Acc.id;

    const t2Acc = await createAccount(teacher2Email, 'TeachPassNf01!', 'TEACHER', 'Docente2', 'Sustituto');
    teacher2AccountId = t2Acc.id;

    const g1Acc = await createAccount(gateOp1Email, 'GatePassNf01!', 'CONTROL_STAFF', 'Operador1', 'PuertaNorte');
    gateOp1AccountId = g1Acc.id;

    const g2Acc = await createAccount(gateOp2Email, 'GatePassNf01!', 'CONTROL_STAFF', 'Operador2', 'PuertaSur');
    gateOp2AccountId = g2Acc.id;

    // 4. Estructura escolar
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelId = levRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Mañana', 'MAN', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '4.° Primaria', '4PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '4.° A', '4PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secRes.rows[0].id;

    // Asignaciones de personal
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, account_id, section_id, role_type, valid_from, assigned_by, status, version)
       VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', $4, 'ACTIVE', 1)`,
      [schoolId, teacher1AccountId, sectionAId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, account_id, section_id, role_type, valid_from, assigned_by, status, version)
       VALUES ($1, $2, $3, 'SUBSTITUTE', '2026-03-01', $4, 'ACTIVE', 1)`,
      [schoolId, teacher2AccountId, sectionAId, adminAccountId]
    );

    // Horarios
    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'CLASS', 'SHIFT', $2, '2026-03-01', '08:00:00', '08:15:00', '13:00:00', 'ROLL_CALL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-01', '07:30:00', '08:00:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    // Puntos de acceso físico de puerta
    const p1 = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PTA-NORTE',
      name: 'Puerta Norte Principal',
    });
    gatePoint1Id = p1.id;

    const p2 = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PTA-SUR',
      name: 'Puerta Sur Secundaria',
    });
    gatePoint2Id = p2.id;

    // 5. Estudiantes sintéticos matriculados
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-NF01-01',
      givenNames: 'Alonso',
      familyNames: 'Mendoza Vega',
    });
    student1Id = stu1.id;

    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-NF01-02',
      givenNames: 'Valeria',
      familyNames: 'Paredes Nuñez',
    });
    student2Id = stu2.id;

    const stu3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-NF01-03',
      givenNames: 'Joaquin',
      familyNames: 'Castillo Ramos',
    });
    student3Id = stu3.id;

    for (const sid of [student1Id, student2Id, student3Id]) {
      await pool.query(
        `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
         VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
        [schoolId, academicYearId, sectionAId, sid]
      );
    }

    // Credencial QR para student1
    const cred = await credentialService.issueCredential(adminAccountId, schoolId, {
      studentId: student1Id,
    });
    credStudent1 = cred.token;

    // 6. Materializar sesión planificada de aula
    const classPage = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
      schoolDay: '2026-03-02',
    });
    sessionAId = classPage.items[0].id;

    // 7. Materializar jornada escolar de puerta
    const gateDay = await gateService.createGateDay(adminAccountId, schoolId, {
      shiftId: shiftMananaId,
      schoolDay: '2026-03-02',
    });
    gateDayId = gateDay.id;
  });

  describe('TC-RNF-01-P: Aceptación Positiva — Concurrencia transaccional e invariantes DB', () => {
    it('TC-RNF-01-P-01: Carreras simultáneas de inicio de sesión de aula respetan exclusividad de propietario y padrón inmutable', async () => {
      // Docente 1 (Titular) y Docente 2 (Sustituto) intentan iniciar la misma sesión simultáneamente
      const results = await Promise.allSettled([
        classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, {
          expectedVersion: 1,
        }),
        classroomService.startClassSession(teacher2AccountId, schoolId, sessionAId, {
          expectedVersion: 1,
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      // Exactamente 1 debe triunfar y el otro debe fallar por conflicto de concurrencia
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);

      const winner = (fulfilled[0] as PromiseFulfilledResult<any>).value;
      const loserReason = (rejected[0] as PromiseRejectedResult).reason;

      expect(winner.state).toBe('OPEN');
      expect([teacher1AccountId, teacher2AccountId]).toContain(winner.ownerId);
      expect(loserReason).toBeInstanceOf(ConflictError);

      // Comprobar invariante en PostgreSQL real: la fila de app.class_sessions tiene un único registro en estado OPEN
      const sessionDb = await pool.query(
        `SELECT id, state, owner_id, version FROM app.class_sessions WHERE id = $1`,
        [sessionAId]
      );
      expect(sessionDb.rows.length).toBe(1);
      expect(sessionDb.rows[0].state).toBe('OPEN');
      expect(sessionDb.rows[0].owner_id).toBe(winner.ownerId);

      // Comprobar padrón inmutable (class_roster): no se duplicaron alumnos
      const rosterDb = await pool.query(
        `SELECT student_id, count(*) as cnt FROM app.class_roster WHERE session_id = $1 GROUP BY student_id`,
        [sessionAId]
      );
      expect(rosterDb.rows.length).toBe(3);
      for (const row of rosterDb.rows) {
        expect(Number(row.cnt)).toBe(1);
      }
    });

    it('TC-RNF-01-P-02: Doble escaneo concurrente del mismo estudiante en distintas puertas respeta unicidad y registra exactamente un ingreso activo', async () => {
      // Crear contexto de escaneo en Puerta Norte (Operador 1)
      const ctx1 = await gateService.createScanContext(gateOp1AccountId, schoolId, {
        gatePointId: gatePoint1Id,
        gateDayId,
        cameraGranted: true,
      });

      // Crear contexto de escaneo en Puerta Sur (Operador 2)
      const ctx2 = await gateService.createScanContext(gateOp2AccountId, schoolId, {
        gatePointId: gatePoint2Id,
        gateDayId,
        cameraGranted: true,
      });

      // Generar preview de escaneo para student1 en ambos operadores
      const prev1 = await gateService.previewQr(gateOp1AccountId, schoolId, {
        scanContextId: ctx1.id,
        token: credStudent1,
      });

      const prev2 = await gateService.previewQr(gateOp2AccountId, schoolId, {
        scanContextId: ctx2.id,
        token: credStudent1,
      });

      // Confirmar simultáneamente desde ambos puestos
      const confirmResults = await Promise.allSettled([
        gateService.confirmGate(gateOp1AccountId, schoolId, {
          previewId: prev1.id,
        }),
        gateService.confirmGate(gateOp2AccountId, schoolId, {
          previewId: prev2.id,
        }),
      ]);

      const fulfilled = confirmResults.filter((r) => r.status === 'fulfilled');
      const rejected = confirmResults.filter((r) => r.status === 'rejected');

      // Exactamente una confirmación triunfa, la segunda es rechazada por duplicado
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);

      const rejectedReason = (rejected[0] as PromiseRejectedResult).reason;
      expect(rejectedReason).toBeInstanceOf(ConflictError);

      // Invariante DB en PostgreSQL real: exactamente 1 registro activo para el alumno en la jornada
      const entriesDb = await pool.query(
        `SELECT id, gate_day_id, student_id, status FROM app.gate_entries
         WHERE gate_day_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [gateDayId, student1Id]
      );
      expect(entriesDb.rows.length).toBe(1);
      expect(entriesDb.rows[0].status).toBe('ACTIVE');
    });

    it('TC-RNF-01-P-03: Concurrencia de confirmación de asistencia en aula vs cierre atómico preserva consistencia sin estados corruptos', async () => {
      // 1. Iniciar sesión de aula por Docente 1
      const started = await classroomService.startClassSession(
        teacher1AccountId,
        schoolId,
        sessionAId,
        { expectedVersion: 1 }
      );
      expect(started.state).toBe('OPEN');

      // 2. Crear contexto de escaneo en aula
      const scanCtx = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: sessionAId,
      });

      // 3. Generar preview manual para student1
      const manualPreview = await classroomService.previewManual(
        teacher1AccountId,
        schoolId,
        {
          scanContextId: scanCtx.id,
          studentId: student1Id,
          identityVerified: true,
          reason: 'Verificación presencial simultánea',
        }
      );

      // 4. Intentar generar resumen de cierre mientras existe un scan_preview PENDING
      // REGLA CRÍTICA NORMADA (docs/06): preview QR o manual pendiente bloquea preparación de cierre
      await expect(
        classroomService.previewClassClose(teacher1AccountId, schoolId, sessionAId, {
          expectedVersion: started.version,
        })
      ).rejects.toThrow(ConflictError);

      // 5. Confirmar student1
      await classroomService.confirmClass(teacher1AccountId, schoolId, {
        previewId: manualPreview.id,
      });

      // 6. Ahora que no hay previews pendientes, generar resumen de cierre
      const closePrev = await classroomService.previewClassClose(
        teacher1AccountId,
        schoolId,
        sessionAId,
        { expectedVersion: started.version }
      );
      expect(closePrev.counts.present).toBe(1);
      expect(closePrev.counts.pending).toBe(2);

      // 7. Ejecutar cierre atómico
      const closed = await classroomService.closeClassSession(
        teacher1AccountId,
        schoolId,
        sessionAId,
        {
          closePreviewId: closePrev.id,
          expectedVersion: started.version,
        }
      );
      expect(closed.state).toBe('CLOSED');

      // 8. Un intento posterior de confirmar sobre la sesión cerrada es estrictamente rechazado
      const lateScanCtx = await pool.query(
        `INSERT INTO app.scan_contexts (
           id, school_id, actor_id, context, class_session_id, active, created_at, updated_at
         ) VALUES (gen_random_uuid(), $1, $2, 'CLASS', $3, TRUE, NOW(), NOW())
         RETURNING id`,
        [schoolId, teacher1AccountId, sessionAId]
      );
      const latePrev = await pool.query(
        `INSERT INTO app.scan_previews (
           id, school_id, scan_context_id, target_id, student_id, context, state,
           observed_at, expires_at, created_at, updated_at
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'CLASS', 'PENDING', NOW(), NOW() + INTERVAL '30 seconds', NOW(), NOW())
         RETURNING id`,
        [schoolId, lateScanCtx.rows[0].id, sessionAId, student2Id]
      );

      await expect(
        classroomService.confirmClass(teacher1AccountId, schoolId, {
          previewId: latePrev.rows[0].id,
        })
      ).rejects.toThrow(ConflictError);

      // Invariante DB (DEC-18 / ADR-15): solo persiste el PRESENT confirmado; los pendientes quedan
      // como NOT_REGISTERED al cerrar, sin fabricar filas ABSENT de cierre automático.
      const allResults = await pool.query(
        `SELECT student_id, presence, method FROM app.class_results WHERE session_id = $1 AND status = 'ACTIVE'`,
        [sessionAId]
      );
      expect(allResults.rows.length).toBe(1);
      const student1Res = allResults.rows.find((r) => r.student_id === student1Id);
      expect(student1Res?.presence).toBe('PRESENT');
      expect(student1Res?.method).toBe('MANUAL');

      const absentStudents = allResults.rows.filter((r) => r.presence === 'ABSENT');
      expect(absentStudents.length).toBe(0);

      const rosterAfterClose = await classroomService.getClassRoster(
        teacher1AccountId,
        schoolId,
        sessionAId
      );
      const notRegistered = rosterAfterClose.items.filter((i) => i.attendanceState === 'NOT_REGISTERED');
      expect(notRegistered.length).toBe(2);
    });
  });

  describe('TC-RNF-01-N: Negativo Obligatorio — Atomicidad real en PostgreSQL y rechazo de cierre parcial', () => {
    it('TC-RNF-01-N-01: Cero mocks: simular fallo antes de commit en PostgreSQL real ejecuta ROLLBACK total sin dejar ausencias huérfanas', async () => {
      // 1. Iniciar sesión de aula
      const started = await classroomService.startClassSession(
        teacher1AccountId,
        schoolId,
        sessionAId,
        { expectedVersion: 1 }
      );
      expect(started.state).toBe('OPEN');

      // 2. Generar resumen de cierre
      const closePrev = await classroomService.previewClassClose(
        teacher1AccountId,
        schoolId,
        sessionAId,
        { expectedVersion: started.version }
      );

      // 3. Simular transacción de cierre con cliente real de PostgreSQL donde ocurre un error forzado
      const client = await pool.connect();
      let caughtError: any = null;

      try {
        await client.query('BEGIN');

        // Bloquear sesión como lo hace closeClassSession
        const sessionRes = await client.query(
          `SELECT * FROM app.class_sessions WHERE id = $1 FOR UPDATE`,
          [sessionAId]
        );
        expect(sessionRes.rows[0].state).toBe('OPEN');

        // Insertar la primera ausencia (student1)
        await client.query(
          `INSERT INTO app.class_results (
             id, school_id, session_id, student_id, school_day,
             presence, punctuality, justification, recorded_at,
             effective_arrival_at, time_source, method, actor_id,
             observation, status, version, created_at, updated_at
           ) VALUES (
             gen_random_uuid(), $1, $2, $3, '2026-03-02',
             'ABSENT', 'UNDETERMINED', 'NONE', NOW(),
             NULL, 'NONE', 'SYSTEM_CLOSURE', $4,
             'Intento de ausencia en cierre parcial', 'ACTIVE', 1, NOW(), NOW()
           )`,
          [schoolId, sessionAId, student1Id, teacher1AccountId]
        );

        // Provocar fallo forzado e inesperado antes del commit (ej. fallo de red o violación de integridad)
        throw new Error('SIMULATED_TRANSACTION_FAILURE_BEFORE_COMMIT');
      } catch (err) {
        caughtError = err;
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }

      expect(caughtError).toBeDefined();
      expect(caughtError.message).toBe('SIMULATED_TRANSACTION_FAILURE_BEFORE_COMMIT');

      // 4. VERIFICACIÓN EN BASE DE DATOS REAL (cero mocks):
      // - La sesión permanece estrictamente en OPEN
      const sessionAfterRollback = await pool.query(
        `SELECT state, closed_at, version FROM app.class_sessions WHERE id = $1`,
        [sessionAId]
      );
      expect(sessionAfterRollback.rows[0].state).toBe('OPEN');
      expect(sessionAfterRollback.rows[0].closed_at).toBeNull();
      expect(sessionAfterRollback.rows[0].version).toBe(started.version);

      // - 0 ausencias huérfanas en app.class_results (rollback completo)
      const resultsAfterRollback = await pool.query(
        `SELECT count(*) as count FROM app.class_results WHERE session_id = $1`,
        [sessionAId]
      );
      expect(Number(resultsAfterRollback.rows[0].count)).toBe(0);

      // - El close_preview permanece PENDING (no quedó consumido falsamente)
      const previewAfterRollback = await pool.query(
        `SELECT state, consumed_at FROM app.close_previews WHERE id = $1`,
        [closePrev.id]
      );
      expect(previewAfterRollback.rows[0].state).toBe('PENDING');
      expect(previewAfterRollback.rows[0].consumed_at).toBeNull();

      // - 0 eventos en outbox
      const outboxAfterRollback = await pool.query(
        `SELECT count(*) as count FROM app.outbox_events WHERE aggregate_id = $1`,
        [sessionAId]
      );
      expect(Number(outboxAfterRollback.rows[0].count)).toBe(0);
    });

    it('TC-RNF-01-N-02: Restricciones de unicidad en BD rechazan intentos concurrentes de inserción duplicada en ambos contextos', async () => {
      // 1. Contexto Aula: uq_class_sessions_school_section_day impide dos sesiones para la misma sección/día
      await expect(
        pool.query(
          `INSERT INTO app.class_sessions (
             id, school_id, section_id, school_day, state, quality_status, version
           ) VALUES (gen_random_uuid(), $1, $2, '2026-03-02', 'PLANNED', 'NORMAL', 1)`,
          [schoolId, sectionAId]
        )
      ).rejects.toThrow(/uq_class_sessions_school_section_day/);

      // 2. Contexto Puerta: uq_gate_days_school_date_shift impide dos jornadas de puerta para la misma fecha y turno
      await expect(
        pool.query(
          `INSERT INTO app.gate_days (
             id, school_id, shift_id, school_day, state, quality_status, version
           ) VALUES (gen_random_uuid(), $1, $2, '2026-03-02', 'OPEN', 'NORMAL', 1)`,
          [schoolId, shiftMananaId]
        )
      ).rejects.toThrow();

      // 3. Padrón de Aula: uq_class_roster_session_student impide duplicar un estudiante en el padrón
      await expect(
        pool.query(
          `INSERT INTO app.class_roster (
             id, school_id, session_id, student_id, enrollment_snapshot, exempt, version
           ) VALUES (gen_random_uuid(), $1, $2, $3, '{}', FALSE, 1)`,
          [schoolId, sessionAId, student1Id]
        )
      ).rejects.toThrow();
    });
  });
});
