import { seedClassroomTestWindows, clearClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { computeCanonicalRequestHash, OperationService } from '../../src/server/operations/operation_service.js';
import { OutboxService } from '../../src/server/operations/outbox_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
  IdempotencyMismatchError,
  OperationInProgressError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-CLA-05: Puntualidad por procedimiento en aula (RF-CLA-05, TC-CLA-05-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000055';
  const adminEmail = 'admin.cla05@colegio-test.edu.pe';
  const teacherRollCallEmail = 'docente.rollcall.cla05@colegio-test.edu.pe';
  const teacherArrivalEmail = 'docente.arrival.cla05@colegio-test.edu.pe';
  const teacherForeignEmail = 'docente.ajeno.cla05@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherRollCallAccountId: string;
  let teacherArrivalAccountId: string;
  let teacherForeignAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionRollCallId: string;
  let sectionArrivalId: string;

  let sessionRollCallId: string;
  let sessionArrivalId: string;
  let scanContextRollCallId: string;
  let scanContextArrivalId: string;

  let student1Id: string;
  let student2Id: string;
  let studentArrival1Id: string;
  let studentArrival2Id: string;

  let token1: string;
  let token2: string;
  let tokenArrival1: string;
  let tokenArrival2: string;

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
    // Reloj base a las 09:30 AM (después del umbral de tardanza de 08:15 AM)
    clock = new ControlledTestClock('2026-03-02T14:30:00.000Z'); // 14:30 UTC = 09:30 Lima (UTC-5)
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
       VALUES ($1, 'Colegio Punctuality Test', 'America/Lima', 'ACTIVE', 'soporte@cla05.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.event_deliveries WHERE event_id IN (SELECT event_id FROM app.outbox_events WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cla05%')`).catch(() => {});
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
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'CLA05');
    const teacherRC = await createAccount(teacherRollCallEmail, 'TeacherRCPass123!', 'TEACHER', 'Docente', 'RollCall');
    const teacherArr = await createAccount(teacherArrivalEmail, 'TeacherArrPass123!', 'TEACHER', 'Docente', 'Arrival');
    const teacherFor = await createAccount(teacherForeignEmail, 'TeacherForPass123!', 'TEACHER', 'Docente', 'Ajeno');

    adminAccountId = admin.id;
    teacherRollCallAccountId = teacherRC.id;
    teacherArrivalAccountId = teacherArr.id;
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
       VALUES ($1, $2, '5to Grado Primaria', '5PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    // Sección 1: ROLL_CALL
    const secRCRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '5A (ROLL_CALL)', '5A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionRollCallId = secRCRes.rows[0].id;

    // Sección 2: AT_ARRIVAL
    const secArrRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '5B (AT_ARRIVAL)', '5B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionArrivalId = secArrRes.rows[0].id;

    // Asignaciones docentes
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionRollCallId, teacherRollCallAccountId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionArrivalId, teacherArrivalAccountId, adminAccountId]
    );

    // Horario para Sección ROLL_CALL (late_from: 08:15:00)
    await pool.query(
      `INSERT INTO app.schedules (
        school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
      ) VALUES (
        $1, 'CLASS', 'SECTION', $2, '2026-01-01', '07:45:00', '08:15:00', '13:30:00', 'ROLL_CALL', 'ACTIVE', 1
      )`,
      [schoolId, sectionRollCallId]
    );

    // Horario para Sección AT_ARRIVAL (late_from: 08:15:00)
    await pool.query(
      `INSERT INTO app.schedules (
        school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
      ) VALUES (
        $1, 'CLASS', 'SECTION', $2, '2026-01-01', '07:45:00', '08:15:00', '13:30:00', 'AT_ARRIVAL', 'ACTIVE', 1
      )`,
      [schoolId, sectionArrivalId]
    );

    // Estudiantes ROLL_CALL
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA05-01',
      givenNames: 'Mateo',
      familyNames: 'Castillo',
    });
    student1Id = stu1.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionRollCallId, student1Id]
    );

    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA05-02',
      givenNames: 'Valeria',
      familyNames: 'Mendoza',
    });
    student2Id = stu2.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionRollCallId, student2Id]
    );

    // Estudiantes AT_ARRIVAL
    const stuArr1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA05-ARR1',
      givenNames: 'Joaquin',
      familyNames: 'Rios',
    });
    studentArrival1Id = stuArr1.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionArrivalId, studentArrival1Id]
    );

    const stuArr2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA05-ARR2',
      givenNames: 'Camila',
      familyNames: 'Flores',
    });
    studentArrival2Id = stuArr2.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionArrivalId, studentArrival2Id]
    );

    // Credenciales QR
    const card1 = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: student1Id });
    token1 = card1.token;

    const card2 = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: student2Id });
    token2 = card2.token;

    const cardArr1 = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: studentArrival1Id });
    tokenArrival1 = cardArr1.token;

    const cardArr2 = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: studentArrival2Id });
    tokenArrival2 = cardArr2.token;

    // Iniciar sesión ROLL_CALL
    const sessionsRC = await classroomService.listClassSessions(teacherRollCallAccountId, schoolId, {
      schoolDay: '2026-03-02',
      sectionId: sectionRollCallId,
    });
    const sRC = sessionsRC.items[0];
    const startedRC = await classroomService.startClassSession(
      teacherRollCallAccountId,
      schoolId,
      sRC.id,
      { expectedVersion: sRC.version }
    );
    sessionRollCallId = startedRC.id;

    const scanCtxRC = await classroomService.createScanContext(teacherRollCallAccountId, schoolId, {
      classSessionId: sessionRollCallId,
    });
    scanContextRollCallId = scanCtxRC.id;

    // Iniciar sesión AT_ARRIVAL
    const sessionsArr = await classroomService.listClassSessions(teacherArrivalAccountId, schoolId, {
      schoolDay: '2026-03-02',
      sectionId: sectionArrivalId,
    });
    const sArr = sessionsArr.items[0];
    const startedArr = await classroomService.startClassSession(
      teacherArrivalAccountId,
      schoolId,
      sArr.id,
      { expectedVersion: sArr.version }
    );
    sessionArrivalId = startedArr.id;

    const scanCtxArr = await classroomService.createScanContext(teacherArrivalAccountId, schoolId, {
      classSessionId: sessionArrivalId,
    });
    scanContextArrivalId = scanCtxArr.id;
  });

  describe('DEC-18: presencia de aula sin puntualidad', () => {
    it('no calcula puntualidad en QR ni registro manual aunque exista un horario histórico', async () => {
      const legacy = await pool.query(
        `SELECT id FROM app.schedules WHERE school_id = $1 AND scope_id = $2 AND context = 'CLASS'`,
        [schoolId, sectionArrivalId]
      );
      await pool.query(`UPDATE app.class_sessions SET schedule_version_id = $1 WHERE id = $2`, [
        legacy.rows[0].id,
        sessionArrivalId,
      ]);

      const qr = await classroomService.previewQr(teacherArrivalAccountId, schoolId, {
        scanContextId: scanContextArrivalId,
        token: tokenArrival1,
      });
      expect(qr.suggestedPunctuality).toBe('UNDETERMINED');
      const qrRecord = await classroomService.confirmClass(teacherArrivalAccountId, schoolId, {
        previewId: qr.id,
      });

      const manual = await classroomService.previewManual(teacherArrivalAccountId, schoolId, {
        scanContextId: scanContextArrivalId,
        studentId: studentArrival2Id,
        identityVerified: true,
        reason: 'Identidad verificada sin carnet',
      });
      expect(manual.suggestedPunctuality).toBe('UNDETERMINED');
      const manualRecord = await classroomService.confirmClass(teacherArrivalAccountId, schoolId, {
        previewId: manual.id,
      });

      for (const record of [qrRecord, manualRecord]) {
        expect(record.state).toBe('PRESENT');
        expect(record.punctuality).toBe('UNDETERMINED');
        expect(record.effectiveArrivalAt).toBeNull();
        expect(record.timeSource).toBe('NONE');
      }
      const persisted = await pool.query(
        `SELECT punctuality, time_source, effective_arrival_at FROM app.class_results WHERE session_id = $1`,
        [sessionArrivalId]
      );
      expect(persisted.rows).toHaveLength(2);
      expect(persisted.rows.every((row) => row.punctuality === 'UNDETERMINED' && row.time_source === 'NONE' && row.effective_arrival_at === null)).toBe(true);
      const session = await pool.query(`SELECT schedule_version_id FROM app.class_sessions WHERE id = $1`, [sessionArrivalId]);
      expect(session.rows[0].schedule_version_id).toBe(legacy.rows[0].id);
    });

    it('rechaza declarar puntualidad sin registrar ni modificar resultados', async () => {
      const preview = await classroomService.previewQr(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        token: token1,
      });
      await expect(classroomService.confirmClass(teacherRollCallAccountId, schoolId, {
        previewId: preview.id,
        declaredPunctuality: 'LATE',
        observation: 'Ejemplo de declaración anterior',
      })).rejects.toThrow();
      const before = await pool.query(`SELECT id FROM app.class_results WHERE session_id = $1`, [sessionRollCallId]);
      expect(before.rows).toHaveLength(0);

      const record = await classroomService.confirmClass(teacherRollCallAccountId, schoolId, { previewId: preview.id });
      await expect(classroomService.declarePunctuality(teacherRollCallAccountId, schoolId, record.id, {
        punctuality: 'LATE',
        observation: 'Ejemplo de declaración anterior',
      })).rejects.toThrow();
      const after = await classroomService.getClassResult(teacherRollCallAccountId, schoolId, record.id);
      expect(after.punctuality).toBe('UNDETERMINED');
      expect(after.version).toBe(record.version);
    });

    it('rechaza la puntualidad en el registro manual antes de crear una vista previa o reservar la operación', async () => {
      const key = '00000000-0000-4000-8000-000000000505';
      await expect(classroomService.registerManualClassPresence(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        studentId: student1Id,
        identityVerified: true,
        reason: 'Identidad verificada sin carnet',
        declaredPunctuality: 'LATE',
      }, { idempotencyKey: key })).rejects.toThrow(ValidationError);
      const previews = await pool.query(`SELECT id FROM app.scan_previews WHERE scan_context_id = $1`, [scanContextRollCallId]);
      const operations = await pool.query(`SELECT id FROM app.idempotency_records WHERE idempotency_key = $1`, [key]);
      expect(previews.rows).toHaveLength(0);
      expect(operations.rows).toHaveLength(0);
    });

    it('conserva la puntualidad histórica sin permitir una nueva declaración', async () => {
      const preview = await classroomService.previewQr(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        token: token1,
      });
      const record = await classroomService.confirmClass(teacherRollCallAccountId, schoolId, { previewId: preview.id });
      await pool.query(`UPDATE app.class_results SET punctuality = 'LATE', time_source = 'DECLARED' WHERE id = $1`, [record.id]);
      await expect(classroomService.declarePunctuality(teacherRollCallAccountId, schoolId, record.id, {
        punctuality: 'ON_TIME',
      })).rejects.toThrow(ConflictError);
      const historic = await classroomService.getClassResult(teacherRollCallAccountId, schoolId, record.id);
      expect(historic.punctuality).toBe('LATE');
      expect(historic.timeSource).toBe('DECLARED');
      expect(historic.version).toBe(record.version);
    });

    it('recupera operaciones históricas confirmadas sin crear nuevas tardanzas', async () => {
      const key = '00000000-0000-4000-8000-000000000506';
      const preview = await classroomService.previewQr(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        token: token1,
      });
      const record = await classroomService.confirmClass(
        teacherRollCallAccountId, schoolId, { previewId: preview.id }, { idempotencyKey: key }
      );
      const legacyInput = { previewId: preview.id, declaredPunctuality: 'LATE' as const, observation: 'Registro anterior', declaredArrivalAt: undefined };
      const legacyRecord = { ...record, punctuality: 'LATE', timeSource: 'DECLARED' };
      await pool.query(
        `UPDATE app.idempotency_records SET request_hash = $1, response_body = $2::jsonb WHERE actor_id = $3 AND operation_name = 'confirmClass' AND idempotency_key = $4`,
        [computeCanonicalRequestHash(legacyInput), JSON.stringify(legacyRecord), teacherRollCallAccountId, key]
      );
      const replay = await classroomService.confirmClass(teacherRollCallAccountId, schoolId, legacyInput, { idempotencyKey: key });
      expect(replay).toEqual(legacyRecord);
      await expect(classroomService.confirmClass(teacherRollCallAccountId, schoolId, {
        ...legacyInput, observation: 'Otra solicitud',
      }, { idempotencyKey: key })).rejects.toThrow(IdempotencyMismatchError);
      await pool.query(`UPDATE app.idempotency_records SET state = 'PENDING' WHERE actor_id = $1 AND operation_name = 'confirmClass' AND idempotency_key = $2`, [teacherRollCallAccountId, key]);
      await expect(classroomService.confirmClass(teacherRollCallAccountId, schoolId, legacyInput, {
        idempotencyKey: key,
      })).rejects.toThrow(OperationInProgressError);
      const results = await pool.query(`SELECT id FROM app.class_results WHERE session_id = $1`, [sessionRollCallId]);
      expect(results.rows).toHaveLength(1);
    });

    it('recupera operaciones históricas manuales con la misma clave', async () => {
      const key = '00000000-0000-4000-8000-000000000507';
      const input = {
        scanContextId: scanContextRollCallId,
        studentId: student1Id,
        identityVerified: true as const,
        reason: 'Identidad verificada sin carnet',
      };
      const record = await classroomService.registerManualClassPresence(teacherRollCallAccountId, schoolId, input, { idempotencyKey: key });
      const legacyInput = { ...input, declaredPunctuality: 'ON_TIME' as const, observation: undefined, declaredArrivalAt: undefined };
      const legacyRecord = { ...record, punctuality: 'ON_TIME', timeSource: 'DECLARED' };
      await pool.query(
        `UPDATE app.idempotency_records SET request_hash = $1, response_body = $2::jsonb WHERE actor_id = $3 AND operation_name = 'registerManualClassPresence' AND idempotency_key = $4`,
        [computeCanonicalRequestHash({ schoolId, ...legacyInput }), JSON.stringify(legacyRecord), teacherRollCallAccountId, key]
      );
      const replay = await classroomService.registerManualClassPresence(teacherRollCallAccountId, schoolId, legacyInput, { idempotencyKey: key });
      expect(replay).toEqual(legacyRecord);
      const results = await pool.query(`SELECT id FROM app.class_results WHERE session_id = $1`, [sessionRollCallId]);
      expect(results.rows).toHaveLength(1);
    });
  });

  describe('TC-CLA-05-N: Fallos Obligatorios y Restricciones de Puntualidad', () => {
    it('ROLL_CALL sin declaración suficiente queda estrictamente UNDETERMINED (nunca infiere tardanza por reloj)', async () => {
      // Escaneo tardío a las 09:30 AM
      const preview = await classroomService.previewQr(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        token: token1,
      });

      // Confirmación sin declaredPunctuality
      const record = await classroomService.confirmClass(teacherRollCallAccountId, schoolId, {
        previewId: preview.id,
      });

      // Sin observación suficiente no debe asignar tarde ni puntual automáticamente
      expect(record.punctuality).toBe('UNDETERMINED');
      expect(record.timeSource).toBe('NONE');
    });

    it('rechaza declarar LATE en confirmClass (ValidationError)', async () => {
      const preview = await classroomService.previewQr(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        token: token1,
      });

      await expect(
        classroomService.confirmClass(teacherRollCallAccountId, schoolId, {
          previewId: preview.id,
          declaredPunctuality: 'LATE',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza declarar puntualidad en aula mediante declarePunctuality (ConflictError)', async () => {
      const preview = await classroomService.previewQr(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        token: token1,
      });
      const record = await classroomService.confirmClass(teacherRollCallAccountId, schoolId, {
        previewId: preview.id,
      });

      await expect(
        classroomService.declarePunctuality(teacherRollCallAccountId, schoolId, record.id, {
          punctuality: 'LATE',
          observation: '   ',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza modificar puntualidad si la sesión de aula se encuentra cerrada (ConflictError)', async () => {
      const preview = await classroomService.previewQr(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        token: token1,
      });
      const record = await classroomService.confirmClass(teacherRollCallAccountId, schoolId, {
        previewId: preview.id,
      });

      // Cerrar forzosamente la sesión para simular fin de jornada
      await pool.query(`UPDATE app.class_sessions SET state = 'CLOSED' WHERE id = $1`, [sessionRollCallId]);

      await expect(
        classroomService.declarePunctuality(teacherRollCallAccountId, schoolId, record.id, {
          punctuality: 'ON_TIME',
          observation: 'Intento de rectificación posterior al cierre',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('docente ajeno o no propietario no puede declarar ni modificar la puntualidad (ForbiddenError)', async () => {
      const preview = await classroomService.previewQr(teacherRollCallAccountId, schoolId, {
        scanContextId: scanContextRollCallId,
        token: token1,
      });
      const record = await classroomService.confirmClass(teacherRollCallAccountId, schoolId, {
        previewId: preview.id,
      });

      // Docente de la sección AT_ARRIVAL intenta modificar registro de la sección ROLL_CALL
      await expect(
        classroomService.declarePunctuality(teacherArrivalAccountId, schoolId, record.id, {
          punctuality: 'ON_TIME',
        })
      ).rejects.toThrow(ForbiddenError);

      // Docente ajeno a la institución
      await expect(
        classroomService.declarePunctuality(teacherForeignAccountId, schoolId, record.id, {
          punctuality: 'ON_TIME',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza declarar puntualidad sobre un resultado inexistente (NotFoundError)', async () => {
      await expect(
        classroomService.declarePunctuality(
          teacherRollCallAccountId,
          schoolId,
          '00000000-0000-4000-8000-000000000099',
          {
            punctuality: 'ON_TIME',
          }
        )
      ).rejects.toThrow(NotFoundError);
    });
  });
});
