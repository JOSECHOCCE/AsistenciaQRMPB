import { seedClassroomTestWindows, clearClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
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

const pool = getAppPool();

describe('T-CLA-04: Presencia confirmada en aula (RF-CLA-04, TC-CLA-04-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000054';
  const adminEmail = 'admin.cla04@colegio-test.edu.pe';
  const teacher1Email = 'docente1.cla04@colegio-test.edu.pe';
  const teacher2Email = 'docente2.cla04@colegio-test.edu.pe';
  const teacherForeignEmail = 'docente.ajeno.cla04@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacher1AccountId: string;
  let teacher2AccountId: string;
  let teacherForeignAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;
  let sectionBId: string;

  let sessionAId: string;
  let scanContextAId: string;

  let studentAId: string;
  let studentA2Id: string;
  let studentBId: string;
  let tokenA: string;
  let tokenA2: string;
  let tokenB: string;

  const mockPdfGenerator = {
    async generateCardPdf(params: {
      schoolId: string;
      studentId: string;
      credentialId: string;
      token: string;
    }) {
      return {
        artifactPath: `/storage/schools/${params.schoolId}/cards/${params.credentialId}.pdf`,
        checksum: 'mock-sha256-checksum',
      };
    },
  };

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
    credentialService = new CredentialService(pool, clock, authService, mockPdfGenerator);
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
       VALUES ($1, 'Colegio Classroom Confirm Test', 'America/Lima', 'ACTIVE', 'soporte@cla04.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.event_deliveries WHERE event_id IN (SELECT event_id FROM app.outbox_events WHERE school_id = $1)`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cla04%')`).catch(() => { });
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.student_qr_credentials WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]).catch(() => { });
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 3. Usuarios
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'CLA04');
    const teacher1 = await createAccount(teacher1Email, 'Teacher1Pass123!', 'TEACHER', 'Docente1', 'Titular');
    const teacher2 = await createAccount(teacher2Email, 'Teacher2Pass123!', 'TEACHER', 'Docente2', 'Cotutor');
    const teacherForeign = await createAccount(teacherForeignEmail, 'TeacherForeign123!', 'TEACHER', 'Docente', 'Ajeno');

    adminAccountId = admin.id;
    teacher1AccountId = teacher1.id;
    teacher2AccountId = teacher2.id;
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

    // Sección A (alumnos A y A2)
    const secARes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'A', '1A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secARes.rows[0].id;

    // Sección B (alumno B)
    const secBRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'B', '1B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionBId = secBRes.rows[0].id;

    // Asignación de docentes
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacher1AccountId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'SUBSTITUTE', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacher2AccountId, adminAccountId]
    );

    // Horario
    await pool.query(
      `INSERT INTO app.schedules (
        school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
      ) VALUES (
        $1, 'CLASS', 'SHIFT', $2, '2026-01-01', '07:45:00', '08:15:00', '13:30:00', 'ROLL_CALL', 'ACTIVE', 1
      )`,
      [schoolId, shiftMananaId]
    );

    // 5. Estudiantes y matrículas
    const stuA = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA04-A',
      givenNames: 'Carlos',
      familyNames: 'Ramirez',
    });
    studentAId = stuA.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, studentAId]
    );

    const stuA2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA04-A2',
      givenNames: 'Mateo',
      familyNames: 'Perez',
    });
    studentA2Id = stuA2.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, studentA2Id]
    );

    const stuB = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA04-B',
      givenNames: 'Lucia',
      familyNames: 'Mendoza',
    });
    studentBId = stuB.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionBId, studentBId]
    );

    // 6. Credenciales QR
    const credA = await credentialService.issueCredential(adminAccountId, schoolId, {
      studentId: studentAId,
    });
    tokenA = credA.token;

    const credA2 = await credentialService.issueCredential(adminAccountId, schoolId, {
      studentId: studentA2Id,
    });
    tokenA2 = credA2.token;

    const credB = await credentialService.issueCredential(adminAccountId, schoolId, {
      studentId: studentBId,
    });
    tokenB = credB.token;

    // 7. Iniciar sesión de aula por Docente 1
    const sessions = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
      schoolDay: '2026-03-02',
    });
    const sA = sessions.items.find((s) => s.sectionId === sectionAId);
    sessionAId = sA!.id;

    await classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, {
      expectedVersion: sA!.version,
    });

    // 8. Crear contexto de escaneo de aula para Docente 1
    const scanCtx = await classroomService.createScanContext(teacher1AccountId, schoolId, {
      classSessionId: sessionAId,
      deviceLabel: 'Tablet Docente 1',
    });
    scanContextAId = scanCtx.id;
  });

  describe('TC-CLA-04-P: Aceptación Positiva', () => {
    it('keeps confirmed Aula marks and blocks a pending preview at the exact cutoff', async () => {
      const endsAt = new Date(clock.now().getTime() + 20_000);
      await pool.query('UPDATE app.class_sessions SET attendance_ends_at=$1 WHERE id=$2', [endsAt, sessionAId]);
      const first = await classroomService.previewQr(teacher1AccountId, schoolId, { scanContextId: scanContextAId, token: tokenA });
      const operation = { idempotencyKey: '22222222-2222-4000-8000-000000000002' };
      const saved = await classroomService.confirmClass(teacher1AccountId, schoolId, { previewId: first.id }, operation);
      const pending = await classroomService.previewQr(teacher1AccountId, schoolId, { scanContextId: scanContextAId, token: tokenA2 });
      clock.set(endsAt);

      await expect(classroomService.confirmClass(teacher1AccountId, schoolId, { previewId: pending.id }))
        .rejects.toMatchObject({ code: 'AULA_WINDOW_ENDED' });
      expect(await classroomService.confirmClass(teacher1AccountId, schoolId, { previewId: first.id }, operation)).toEqual(saved);
      const board = await classroomService.getClassroomBoard(teacher1AccountId, schoolId);
      expect(board.myOpenSession).toBeNull();
      expect(board.lockedSections.find(item => item.sessionId === sessionAId)).toBeUndefined();
      const monitor = await classroomService.getClassroomBoard(adminAccountId, schoolId, { mode: 'admin' });
      expect(monitor.sessions.find(item => item.sessionId === sessionAId)).toMatchObject({ windowStatus: 'EXPIRED', presentCount: 1 });
      const result = await pool.query('SELECT student_id, presence FROM app.class_results WHERE session_id=$1', [sessionAId]);
      expect(result.rows).toEqual([{ student_id: studentAId, presence: 'PRESENT' }]);
    });

    it('confirma presencia en aula, consume preview y persiste registro recuperable sin exigir puerta', async () => {
      // 1. Verificar que NO hay ingresos en puerta para Carlos
      const gateEntriesBefore = await pool.query(
        `SELECT COUNT(*) FROM app.gate_entries WHERE student_id = $1`,
        [studentAId]
      );
      expect(Number(gateEntriesBefore.rows[0].count)).toBe(0);

      // 2. Generar preview de aula mediante escaneo QR
      const preview = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContextAId,
        token: tokenA,
      });
      expect(preview.student.id).toBe(studentAId);

      // 3. Confirmar presencia en aula
      const confirmed = await classroomService.confirmClass(
        teacher1AccountId,
        schoolId,
        {
          previewId: preview.id,
          observation: 'Asistencia confirmada puntualmente',
        },
        { idempotencyKey: '11111111-1111-4000-8000-000000000001' }
      );

      expect(confirmed).toBeDefined();
      expect(confirmed.context).toBe('CLASS');
      expect(confirmed.studentId).toBe(studentAId);
      expect(confirmed.schoolDay).toBe('2026-03-02');
      expect(confirmed.state).toBe('PRESENT');
      expect(confirmed.justification).toBe('NONE');
      expect(confirmed.timeSource).toBe('NONE');
      expect(confirmed.version).toBe(1);

      // 4. Regla crítica de independencia: confirmar en aula NO crea ningún registro en app.gate_entries
      const gateEntriesAfter = await pool.query(
        `SELECT COUNT(*) FROM app.gate_entries WHERE student_id = $1`,
        [studentAId]
      );
      expect(Number(gateEntriesAfter.rows[0].count)).toBe(0);

      // 5. El preview fue marcado como CONSUMED con el result_id
      const prevCheck = await pool.query(
        `SELECT state, result_id, version FROM app.scan_previews WHERE id = $1`,
        [preview.id]
      );
      expect(prevCheck.rows[0].state).toBe('CONSUMED');
      expect(prevCheck.rows[0].result_id).toBe(confirmed.id);

      // 6. Se recupera al recargar mediante getClassResults y getClassResult
      const resultsPage = await classroomService.getClassResults(
        teacher1AccountId,
        schoolId,
        sessionAId
      );
      expect(resultsPage.total).toBe(1);
      expect(resultsPage.items[0].id).toBe(confirmed.id);
      expect(resultsPage.items[0].studentId).toBe(studentAId);
      expect(resultsPage.items[0].state).toBe('PRESENT');

      const singleResult = await classroomService.getClassResult(
        teacher1AccountId,
        schoolId,
        confirmed.id
      );
      expect(singleResult.id).toBe(confirmed.id);
      expect(singleResult.studentId).toBe(studentAId);
      expect(singleResult.state).toBe('PRESENT');

      // 7. Replay idempotente con la misma clave devuelve el resultado sin duplicar registros
      const replay = await classroomService.confirmClass(
        teacher1AccountId,
        schoolId,
        {
          previewId: preview.id,
          observation: 'Asistencia confirmada puntualmente',
        },
        { idempotencyKey: '11111111-1111-4000-8000-000000000001' }
      );
      expect(replay.id).toBe(confirmed.id);

      const countCheck = await pool.query(
        `SELECT COUNT(*) FROM app.class_results WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [sessionAId, studentAId]
      );
      expect(Number(countCheck.rows[0].count)).toBe(1);

      // 8. Evento Outbox ClassroomAttendanceRecorded.v1 y entrega interna
      const outboxRes = await pool.query(
        `SELECT * FROM app.outbox_events 
         WHERE school_id = $1 AND event_type = 'ClassroomAttendanceRecorded.v1' AND aggregate_id = $2`,
        [schoolId, confirmed.id]
      );
      expect(outboxRes.rows.length).toBe(1);
      const outboxEvent = outboxRes.rows[0];
      expect(outboxEvent.aggregate_type).toBe('CLASS_RESULT');
      const payload = typeof outboxEvent.payload === 'string' ? JSON.parse(outboxEvent.payload) : outboxEvent.payload;
      expect(payload.studentId).toBe(studentAId);
      expect(payload.schoolDay).toBe('2026-03-02');
      expect(payload.context).toBe('CLASS');

      // Entrega de eventos en app.event_deliveries
      const deliveryRes = await pool.query(
        `SELECT * FROM app.event_deliveries WHERE event_id = $1`,
        [outboxEvent.event_id]
      );
      expect(deliveryRes.rows.length).toBeGreaterThan(0);

      // 9. Auditoría inmutable en app.audit_events
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events 
         WHERE school_id = $1 AND object_id = $2 AND action = 'CLASSROOM_ATTENDANCE_CONFIRMED'`,
        [schoolId, confirmed.id]
      );
      expect(auditRes.rows.length).toBe(1);
      expect(auditRes.rows[0].actor_id).toBe(teacher1AccountId);
    });

    it('confirma presencia con observación sin clasificar puntualidad ni declarar hora de llegada', async () => {
      const preview2 = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContextAId,
        token: tokenA2,
      });

      const confirmed = await classroomService.confirmClassPresence(
        teacher1AccountId,
        schoolId,
        {
          previewId: preview2.id,
          observation: 'Llegó en movilidad escolar con aviso previo',
        }
      );

      expect(confirmed.studentId).toBe(studentA2Id);
      expect(confirmed.state).toBe('PRESENT');
      expect(confirmed.punctuality).toBe('UNDETERMINED');
      expect(confirmed.timeSource).toBe('NONE');
      expect(confirmed.effectiveArrivalAt).toBeNull();
    });
  });

  describe('TC-CLA-04-N: Fallos Obligatorios y Restricciones', () => {
    it('doble clic o segundo escaneo del mismo alumno no suma otro registro asistido (ALREADY_REGISTERED)', async () => {
      // Primer escaneo y confirmación
      const preview1 = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContextAId,
        token: tokenA,
      });
      await classroomService.confirmClass(teacher1AccountId, schoolId, {
        previewId: preview1.id,
      });

      // Segundo escaneo del mismo alumno en la misma sesión: rechazado de inmediato con ALREADY_REGISTERED
      await expect(
        classroomService.previewQr(teacher1AccountId, schoolId, {
          scanContextId: scanContextAId,
          token: tokenA,
        })
      ).rejects.toMatchObject({ code: 'ALREADY_REGISTERED' });

      // Comprobar que en la base de datos sigue existiendo exactamente 1 registro activo
      const countRes = await pool.query(
        `SELECT COUNT(*) FROM app.class_results WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [sessionAId, studentAId]
      );
      expect(Number(countRes.rows[0].count)).toBe(1);
    });

    it('rechaza confirmación si transcurrió el TTL de 30s (PreviewExpiredError)', async () => {
      const preview = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContextAId,
        token: tokenA,
      });

      // Avanzar el reloj 31 segundos (superando el TTL estricto)
      clock.advance(31000);

      await expect(
        classroomService.confirmClass(teacher1AccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(PreviewExpiredError);

      const check = await pool.query(`SELECT state FROM app.scan_previews WHERE id = $1`, [preview.id]);
      expect(check.rows[0].state).toBe('EXPIRED');
    });

    it('docente ajeno o no propietario no puede confirmar asistencia (ForbiddenError)', async () => {
      const preview = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContextAId,
        token: tokenA,
      });

      // Docente ajeno intenta confirmar
      await expect(
        classroomService.confirmClass(teacherForeignAccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(ForbiddenError);

      // Docente 2 (asignado pero no propietario de la sesión) intenta confirmar
      await expect(
        classroomService.confirmClass(teacher2AccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza confirmación de preview previamente cancelado (ConflictError)', async () => {
      const preview = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContextAId,
        token: tokenA,
      });

      await classroomService.cancelPreview(teacher1AccountId, schoolId, preview.id);

      await expect(
        classroomService.confirmClass(teacher1AccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza reutilización de Idempotency-Key con parámetros diferentes (IdempotencyMismatchError)', async () => {
      const preview1 = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContextAId,
        token: tokenA,
      });

      await classroomService.confirmClass(
        teacher1AccountId,
        schoolId,
        { previewId: preview1.id },
        { idempotencyKey: '22222222-2222-4000-8000-000000000002' }
      );

      // Intentar reutilizar la misma clave con otro previewId
      await expect(
        classroomService.confirmClass(
          teacher1AccountId,
          schoolId,
          { previewId: '00000000-0000-4000-8000-000000000099' },
          { idempotencyKey: '22222222-2222-4000-8000-000000000002' }
        )
      ).rejects.toThrow(IdempotencyMismatchError);
    });

    it('rechaza confirmación si la sesión de aula no se encuentra en estado OPEN', async () => {
      const preview = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContextAId,
        token: tokenA,
      });

      // Cerrar forzosamente la sesión para probar la validación de estado
      await pool.query(`UPDATE app.class_sessions SET state = 'CLOSED' WHERE id = $1`, [sessionAId]);

      await expect(
        classroomService.confirmClass(teacher1AccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza confirmación si el estudiante no pertenece a la sección de la sesión (WRONG_SECTION)', async () => {
      // Iniciar sesión en Sección B
      const sessions = await classroomService.listClassSessions(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
      });
      const sB = sessions.items.find((s) => s.sectionId === sectionBId);
      await classroomService.startClassSession(adminAccountId, schoolId, sB!.id, {
        expectedVersion: sB!.version,
      });

      const scanCtxB = await classroomService.createScanContext(adminAccountId, schoolId, {
        classSessionId: sB!.id,
      });

      // Generar preview en Sección B para Alumna B
      const previewB = await classroomService.previewQr(adminAccountId, schoolId, {
        scanContextId: scanCtxB.id,
        token: tokenB,
      });

      // Intentar manipular el preview para apuntar a la sesión A (donde Alumna B no pertenece al roster snapshot)
      await pool.query(`UPDATE app.scan_previews SET target_id = $1 WHERE id = $2`, [
        sessionAId,
        previewB.id,
      ]);

      await expect(
        classroomService.confirmClass(adminAccountId, schoolId, {
          previewId: previewB.id,
        })
      ).rejects.toThrow(ConflictError);
    });
  });
});
