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
import { FamilyPortalService } from '../../src/server/families/family_portal_service.js';
import { CorrectionService } from '../../src/server/corrections/correction_service.js';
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

describe('T-NF-02: Seguridad por objeto, matriz rol×acción×ámbito×vigencia y prevención de IDOR (RNF-02, TC-RNF-02-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let operationService: OperationService;
  let outboxService: OutboxService;
  let classroomService: ClassroomService;
  let gateService: GateService;
  let portalService: FamilyPortalService;
  let correctionService: CorrectionService;

  const schoolId = '00000000-0000-4000-8000-000000000092';
  const adminEmail = 'admin.nf02@colegio-test.edu.pe';
  const teacherAEmail = 'docenteA.nf02@colegio-test.edu.pe';
  const teacherBEmail = 'docenteB.nf02@colegio-test.edu.pe';
  const gateOpEmail = 'puerta.nf02@colegio-test.edu.pe';
  const guardian1Email = 'papa1.nf02@colegio-test.edu.pe';
  const guardian2Email = 'papa2.nf02@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAAccountId: string;
  let teacherBAccountId: string;
  let gateOpAccountId: string;
  let guardian1AccountId: string;
  let guardian2AccountId: string;

  let guardian1Id: string;
  let guardian2Id: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;
  let sectionBId: string;

  let sessionAId: string;
  let sessionBId: string;
  let gateDayId: string;
  let gatePointId: string;

  let studentAId: string; // Alumno de Sección A, hijo de Guardian 1
  let studentBId: string; // Alumno de Sección B, hijo de Guardian 2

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
      ON CONFLICT (email) DO UPDATE SET password_hash = $4, active = TRUE, session_epoch = 1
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
        checksum: 'checksum-test-nf02',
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
    portalService = new FamilyPortalService(pool, clock, authService);
    correctionService = new CorrectionService(pool, clock, authService);

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio RNF-02 Security Test', 'America/Lima', 'ACTIVE', 'soporte@rnf02.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de datos
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.guardians WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_expected WHERE gate_day_id IN (SELECT id FROM app.gate_days WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]).catch(() => {});

    // 3. Cuentas y roles
    const adminAcc = await createAccount(adminEmail, 'AdminPassNf02!', 'ADMIN', 'Admin', 'Seguridad');
    adminAccountId = adminAcc.id;

    const tAAcc = await createAccount(teacherAEmail, 'TeachPassNf02!', 'TEACHER', 'DocenteA', 'TutorSeccionA');
    teacherAAccountId = tAAcc.id;

    const tBAcc = await createAccount(teacherBEmail, 'TeachPassNf02!', 'TEACHER', 'DocenteB', 'TutorSeccionB');
    teacherBAccountId = tBAcc.id;

    const gateAcc = await createAccount(gateOpEmail, 'GatePassNf02!', 'CONTROL_STAFF', 'Operador', 'Puerta');
    gateOpAccountId = gateAcc.id;

    const g1Acc = await createAccount(guardian1Email, 'GuardPassNf02!', 'GUARDIAN', 'Padre1', 'FamiliaA');
    guardian1AccountId = g1Acc.id;

    const g2Acc = await createAccount(guardian2Email, 'GuardPassNf02!', 'GUARDIAN', 'Padre2', 'FamiliaB');
    guardian2AccountId = g2Acc.id;

    // Registros en app.guardians
    const g1Res = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, phone, email, status, version)
       VALUES ($1, $2, 'Padre1', 'FamiliaA', '+51987654321', $3, 'ACTIVE', 1)
       RETURNING id`,
      [schoolId, guardian1AccountId, guardian1Email]
    );
    guardian1Id = g1Res.rows[0].id;

    const g2Res = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, phone, email, status, version)
       VALUES ($1, $2, 'Padre2', 'FamiliaB', '+51987654322', $3, 'ACTIVE', 1)
       RETURNING id`,
      [schoolId, guardian2AccountId, guardian2Email]
    );
    guardian2Id = g2Res.rows[0].id;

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
       VALUES ($1, $2, '5.° Primaria', '5PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    // Sección A (asignada a Docente A)
    const secARes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '5.° A', '5PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secARes.rows[0].id;

    // Sección B (asignada a Docente B)
    const secBRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '5.° B', '5PRI-B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionBId = secBRes.rows[0].id;

    // Asignaciones de tutoría
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, account_id, section_id, role_type, valid_from, assigned_by, status, version)
       VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', $4, 'ACTIVE', 1)`,
      [schoolId, teacherAAccountId, sectionAId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, account_id, section_id, role_type, valid_from, assigned_by, status, version)
       VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', $4, 'ACTIVE', 1)`,
      [schoolId, teacherBAccountId, sectionBId, adminAccountId]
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

    // Puerta
    const p1 = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PTA-PRIN',
      name: 'Puerta Principal',
    });
    gatePointId = p1.id;

    // 5. Estudiantes y matrículas
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-NF02-A',
      givenNames: 'Mateo',
      familyNames: 'FamiliaA',
    });
    studentAId = stu1.id;

    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-NF02-B',
      givenNames: 'Camila',
      familyNames: 'FamiliaB',
    });
    studentBId = stu2.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, studentAId]
    );

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionBId, studentBId]
    );

    // Vínculos familiares
    await pool.query(
      `INSERT INTO app.guardian_student_links (
         school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by
       ) VALUES
       ($1, $2, $3, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $5),
       ($1, $4, $6, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $5)`,
      [schoolId, guardian1Id, studentAId, guardian2Id, adminAccountId, studentBId]
    );

    // Materializar sesiones de aula
    const classPage = await classroomService.listClassSessions(adminAccountId, schoolId, {
      schoolDay: '2026-03-02',
    });
    const sA = classPage.items.find((s) => s.sectionId === sectionAId);
    const sB = classPage.items.find((s) => s.sectionId === sectionBId);
    sessionAId = sA!.id;
    sessionBId = sB!.id;

    // Jornada de puerta
    const gDay = await gateService.createGateDay(adminAccountId, schoolId, {
      shiftId: shiftMananaId,
      schoolDay: '2026-03-02',
    });
    gateDayId = gDay.id;
  });

  describe('TC-RNF-02-P: Aceptación Positiva — Recurso propio autorizado y ajeno denegado (IDOR guard)', () => {
    it('TC-RNF-02-P-01: Docente opera exclusivamente su sección asignada y es denegado al acceder a sección ajena bajo mismo endpoint', async () => {
      // 1. Docente A consulta su propia sección (Sección A): AUTORIZADO
      const sessionAView = await classroomService.getClassSession(teacherAAccountId, schoolId, sessionAId);
      expect(sessionAView.sectionId).toBe(sectionAId);

      const rosterA = await classroomService.getClassRoster(teacherAAccountId, schoolId, sessionAId);
      expect(rosterA.items.some((st) => st.studentId === studentAId)).toBe(true);

      // Docente A inicia su sección: AUTORIZADO
      const startedA = await classroomService.startClassSession(teacherAAccountId, schoolId, sessionAId, {
        expectedVersion: 1,
      });
      expect(startedA.state).toBe('OPEN');
      expect(startedA.ownerId).toBe(teacherAAccountId);

      // 2. Docente A intenta consultar la Sección B ajena (DENEGADO con ForbiddenError)
      //    y al intentar abrir una segunda sesión simultánea es rechazado por DEC-21 (ConflictError).
      await expect(
        classroomService.getClassSession(teacherAAccountId, schoolId, sessionBId)
      ).rejects.toThrow(ForbiddenError);

      await expect(
        classroomService.getClassRoster(teacherAAccountId, schoolId, sessionBId)
      ).rejects.toThrow(ForbiddenError);

      await expect(
        classroomService.startClassSession(teacherAAccountId, schoolId, sessionBId, {
          expectedVersion: 1,
        })
      ).rejects.toThrow(ConflictError);

      // Si Docente B abre la Sección B, Docente A tampoco puede operar su contexto de escaneo (ForbiddenError)
      await classroomService.startClassSession(teacherBAccountId, schoolId, sessionBId, {
        expectedVersion: 1,
      });
      await expect(
        classroomService.createScanContext(teacherAAccountId, schoolId, {
          classSessionId: sessionBId,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-RNF-02-P-02: Apoderado consulta exclusivamente su hijo vinculado y es denegado al cambiar ID a estudiante ajeno (IDOR guard)', async () => {
      // 1. Apoderado 1 consulta hoy a su hijo Mateo (studentA): AUTORIZADO
      const familyToday1 = await portalService.getFamilyToday(guardian1AccountId, schoolId, studentAId);
      expect(familyToday1.studentId).toBe(studentAId);
      expect(familyToday1.studentLabel).toBe('Mateo FamiliaA');

      // 2. Apoderado 1 intenta consultar bajo el mismo endpoint a Camila (studentB, hija de Apoderado 2): DENEGADO con ForbiddenError
      await expect(
        portalService.getFamilyToday(guardian1AccountId, schoolId, studentBId)
      ).rejects.toThrow(ForbiddenError);

      // 3. Apoderado 1 intenta consultar el historial de Camila: DENEGADO con ForbiddenError
      await expect(
        portalService.getFamilyHistory(guardian1AccountId, schoolId, studentBId, {
          startDate: '2026-03-01',
          endDate: '2026-03-31',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-RNF-02-P-03: Tutor de sección decide correcciones de su aula pero es denegado ante otra sección y ante puerta', async () => {
      // Iniciar sesión A y B para habilitar contexto de corrección
      await classroomService.startClassSession(teacherAAccountId, schoolId, sessionAId, { expectedVersion: 1 });
      await classroomService.startClassSession(teacherBAccountId, schoolId, sessionBId, { expectedVersion: 1 });

      // Registrar solicitudes de corrección para estudiante A y estudiante B
      const corrARes = await pool.query(
        `INSERT INTO app.corrections (
           school_id, context, target_id, student_id, school_day,
           type, requested_change, reason, requested_by, status, version
         ) VALUES ($1, 'CLASS', $2, $3, '2026-03-02', 'JUSTIFICATION', '{"presence":"PRESENT"}'::jsonb, 'Error involuntario', $4, 'SUBMITTED', 1)
         RETURNING id`,
        [schoolId, sessionAId, studentAId, adminAccountId]
      );
      const corrAId = corrARes.rows[0].id;

      const corrBRes = await pool.query(
        `INSERT INTO app.corrections (
           school_id, context, target_id, student_id, school_day,
           type, requested_change, reason, requested_by, status, version
         ) VALUES ($1, 'CLASS', $2, $3, '2026-03-02', 'JUSTIFICATION', '{"presence":"PRESENT"}'::jsonb, 'Error involuntario', $4, 'SUBMITTED', 1)
         RETURNING id`,
        [schoolId, sessionBId, studentBId, adminAccountId]
      );
      const corrBId = corrBRes.rows[0].id;

      const corrGateRes = await pool.query(
        `INSERT INTO app.corrections (
           school_id, context, target_id, student_id, school_day,
           type, requested_change, reason, requested_by, status, version
         ) VALUES ($1, 'GATE', $2, $3, '2026-03-02', 'JUSTIFICATION', '{"presence":"PRESENT"}'::jsonb, 'Error en torniquete', $4, 'SUBMITTED', 1)
         RETURNING id`,
        [schoolId, gateDayId, studentAId, adminAccountId]
      );
      const corrGateId = corrGateRes.rows[0].id;

      // 1. Docente A (Tutor Sección A) decide corrección de su alumno (studentA): AUTORIZADO
      const decisionA = await correctionService.decideCorrection(teacherAAccountId, schoolId, corrAId, {
        decision: 'APPROVED',
        reason: 'Corrección procedente verificada en registro auxiliar físico',
        expectedVersion: 1,
      });
      expect(decisionA.status).toBe('APPROVED');

      // 2. Docente A intenta decidir corrección de Sección B: DENEGADO con ForbiddenError
      await expect(
        correctionService.decideCorrection(teacherAAccountId, schoolId, corrBId, {
          decision: 'APPROVED',
          reason: 'Intento de resolución de sección ajena',
          expectedVersion: 1,
        })
      ).rejects.toThrow(ForbiddenError);

      // 3. Docente A (tutor) intenta decidir corrección de puerta: DENEGADO con ForbiddenError (tutor no edita puerta)
      await expect(
        correctionService.decideCorrection(teacherAAccountId, schoolId, corrGateId, {
          decision: 'APPROVED',
          reason: 'Intento de resolución en puerta por docente',
          expectedVersion: 1,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-RNF-02-P-04: Operador de puerta opera puerta pero es denegado al intentar acceder o iniciar sesiones de aula', async () => {
      // 1. Operador de puerta crea contexto en puerta asignada: AUTORIZADO
      const gateCtx = await gateService.createScanContext(gateOpAccountId, schoolId, {
        gatePointId,
        gateDayId,
        cameraGranted: true,
      });
      expect(gateCtx.id).toBeDefined();

      // 2. Operador de puerta intenta iniciar una sesión de aula: DENEGADO con ForbiddenError
      await expect(
        classroomService.startClassSession(gateOpAccountId, schoolId, sessionAId, {
          expectedVersion: 1,
        })
      ).rejects.toThrow(ForbiddenError);

      // 3. Operador de puerta intenta listar sesiones de aula: DENEGADO con ForbiddenError
      await expect(
        classroomService.listClassSessions(gateOpAccountId, schoolId, {
          schoolDay: '2026-03-02',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe('TC-RNF-02-N: Negativo Obligatorio — Vigencias temporales, revocación y no filtrado de secretos', () => {
    it('TC-RNF-02-N-01: Vigencia temporal expirada o revocada deniega acceso de inmediato en escrituras y lecturas', async () => {
      // 1. Docente cuyo rol institucional (DEC-22) y asignación expiraron ayer (valid_to = '2026-03-01', hoy es '2026-03-02')
      const expiredTeacherEmail = 'docente.vencido@colegio-test.edu.pe';
      const expTeacherAcc = await createAccount(expiredTeacherEmail, 'ExpPass2026!', 'TEACHER', 'Docente', 'Vencido');
      await pool.query(
        `UPDATE app.account_roles
         SET valid_to = '2026-03-01'
         WHERE account_id = $1 AND school_id = $2 AND role = 'TEACHER'`,
        [expTeacherAcc.id, schoolId]
      );
      await pool.query(
        `INSERT INTO app.section_staff_assignments (school_id, account_id, section_id, role_type, valid_from, valid_to, assigned_by, status, version)
         VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', '2026-03-01', $4, 'ACTIVE', 1)`,
        [schoolId, expTeacherAcc.id, sectionAId, adminAccountId]
      );

      await expect(
        classroomService.startClassSession(expTeacherAcc.id, schoolId, sessionAId, {
          expectedVersion: 1,
        })
      ).rejects.toThrow(ForbiddenError);

      // 2. Apoderado cuyo vínculo familiar fue revocado: acceso eliminado de inmediato
      await pool.query(
        `UPDATE app.guardian_student_links
         SET status = 'REVOKED', revocation_reason = 'Orden judicial de alejamiento', updated_at = NOW()
         WHERE school_id = $1 AND guardian_id = $2 AND student_id = $3`,
        [schoolId, guardian1Id, studentAId]
      );

      await expect(
        portalService.getFamilyToday(guardian1AccountId, schoolId, studentAId)
      ).rejects.toThrow(ForbiddenError);

      // 3. Cuenta desactivada por administración (active = false)
      await pool.query(`UPDATE app.accounts SET active = FALSE WHERE id = $1`, [guardian2AccountId]);

      await expect(
        portalService.getFamilyToday(guardian2AccountId, schoolId, studentBId)
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-RNF-02-N-02: Secretos y password_hash nunca se exponen al cliente, y el rol app no tiene privilegios destructivos DDL', async () => {
      // 1. En login, el objeto sessionView devuelto nunca contiene password_hash ni campos sensibles
      const loginRes = await authService.login({
        email: adminEmail,
        password: 'AdminPassNf02!',
      });
      expect(loginRes.sessionToken).toBeDefined();
      expect(loginRes.sessionView).toBeDefined();
      expect((loginRes.sessionView as any).password_hash).toBeUndefined();
      expect((loginRes.sessionView as any).passwordHash).toBeUndefined();

      // 2. Segregación estricta de base de datos: el rol asistencia_app no puede ejecutar DDL destructivo
      // Intentar ejecutar un DROP TABLE con la conexión ordinaria de aplicación
      // (La conexión de pool opera bajo los permisos definidos para la aplicación)
      await expect(
        pool.query(`DROP TABLE app.schools CASCADE`)
      ).rejects.toThrow(/permission denied|must be owner|debe ser dueño/i);
    });
  });
});
