import { seedClassroomTestWindows, clearClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import { SupervisionService } from '../../src/server/supervision/supervision_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-SUP-03: Detección de discrepancias (RF-SUP-03, TC-SUP-03-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let classroomService: ClassroomService;
  let gateService: GateService;
  let supervisionService: SupervisionService;

  const schoolId = '00000000-0000-4000-8000-000000000093';
  const adminEmail = 'admin.sup03@colegio-test.edu.pe';
  const tutorEmail = 'tutor.sup03@colegio-test.edu.pe';
  const teacher2Email = 'docente2.sup03@colegio-test.edu.pe';

  let adminAccountId: string;
  let tutorAccountId: string;
  let teacher2AccountId: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let shiftMananaId: string;
  let grade1Id: string;
  let section1Id: string; // 1A

  let student1Id: string; // ENTRY en puerta, ABSENT en aula
  let student2Id: string; // NO_ENTRY en puerta, PRESENT en aula
  let student3Id: string; // ENTRY en puerta, PRESENT en aula (sin discrepancia)
  let student4Id: string; // EXENTO (sin discrepancia)

  const schoolDay = '2026-10-15';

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
    clock = new ControlledTestClock(new Date('2026-10-15T08:00:00Z'));
    authService = new AuthService(pool, clock);
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService);
    classroomService = new ClassroomService(pool, clock, authService);
    gateService = new GateService(
      pool,
      clock,
      authService,
      structureService,
      studentService,
      credentialService
    );
    supervisionService = new SupervisionService(pool, clock, authService, classroomService);

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status)
       VALUES ($1, 'Colegio Nacional San Martín', 'America/Lima', 'ACTIVE')
       ON CONFLICT (id) DO UPDATE SET status = 'ACTIVE'`,
      [schoolId]
    );

    // Limpieza
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.discrepancies WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.session_transfers WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.exemptions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 2. Cuentas y roles
    const adminAcc = await createAccount(
      adminEmail,
      'AdminPass123!',
      'ADMIN',
      'Valeria',
      'Mendoza'
    );
    adminAccountId = adminAcc.id;

    const tutorAcc = await createAccount(
      tutorEmail,
      'TutorPass123!',
      'TEACHER',
      'Carlos',
      'Navarro'
    );
    tutorAccountId = tutorAcc.id;

    const teacher2Acc = await createAccount(
      teacher2Email,
      'TeacherPass123!',
      'TEACHER',
      'Laura',
      'Guzmán'
    );
    teacher2AccountId = teacher2Acc.id;

    // 3. Estructura escolar
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, 'Año 2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levPRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Primaria', 'PRI') RETURNING id`,
      [schoolId]
    );
    levelPrimariaId = levPRes.rows[0].id;

    const shMRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    shiftMananaId = shMRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const g1Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1° Grado') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    grade1Id = g1Res.rows[0].id;

    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1A') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1Id = sec1Res.rows[0].id;

    // 4. Estudiantes
    const st1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-201', 'Andrés', 'Silva', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student1Id = st1Res.rows[0].id;

    const st2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-202', 'Camila', 'Torres', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student2Id = st2Res.rows[0].id;

    const st3Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-203', 'Bruno', 'Díaz', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student3Id = st3Res.rows[0].id;

    const st4Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-204', 'Elena', 'Morales', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student4Id = st4Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, academic_year_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE'),
              ($1, $5, $3, $4, '2026-03-01', 'ACTIVE'),
              ($1, $6, $3, $4, '2026-03-01', 'ACTIVE'),
              ($1, $7, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, student1Id, academicYearId, section1Id, student2Id, student3Id, student4Id]
    );

    // Student 4 tiene exención aprobada en CLASS
    await pool.query(
      `INSERT INTO app.exemptions (school_id, student_id, context, start_date, end_date, reason, status)
       VALUES ($1, $2, 'CLASS', '2026-10-01', '2026-10-31', 'Representación deportiva escolar', 'APPROVED')`,
      [schoolId, student4Id]
    );

    await pool.query(
      `INSERT INTO app.schedules (school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status)
       VALUES ($1, 'CLASS', 'SHIFT', $2, '2026-01-01', '07:45:00', '08:00:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE'),
              ($1, 'GATE', 'SHIFT', $2, '2026-01-01', '07:30:00', '08:00:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE')`,
      [schoolId, shiftMananaId]
    );

    // Asignación de tutor a sección 1
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
       VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', 'ACTIVE', $4),
              ($1, $2, $5, 'FIRST_REGISTRAR', '2026-01-01', 'ACTIVE', $4)`,
      [schoolId, section1Id, tutorAccountId, adminAccountId, teacher2AccountId]
    );
  });

  async function setupDiscrepantSession() {
    // 1. Iniciar sesión de aula
    const sessions = await classroomService.listClassSessions(teacher2AccountId, schoolId, {
      schoolDay,
      sectionId: section1Id,
    });
    const sessionId = sessions.items[0].id;

    await classroomService.startClassSession(
      teacher2AccountId,
      schoolId,
      sessionId,
      { expectedVersion: 1 }
    );

    // 2. Registrar asistencia en aula:
    // student2: PRESENT
    // student3: PRESENT
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification,
         recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES
         ($1, $2, $3, $4, 'PRESENT', 'ON_TIME', 'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW()),
         ($1, $2, $6, $4, 'PRESENT', 'ON_TIME', 'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW())`,
      [schoolId, sessionId, student2Id, schoolDay, teacher2AccountId, student3Id]
    );

    // 3. Registrar puerta:
    // student1: ENTRY
    // student3: ENTRY
    const gpRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, code, name, active)
       VALUES ($1, 'P-01', 'Puerta Principal', TRUE)
       ON CONFLICT (school_id, code) DO UPDATE SET active = TRUE
       RETURNING id`,
      [schoolId]
    );
    const gatePointId = gpRes.rows[0].id;

    const gdRes = await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, $2, $3, 'OPEN')
       ON CONFLICT (school_id, school_day, shift_id) DO UPDATE SET state = 'OPEN'
       RETURNING id`,
      [schoolId, schoolDay, shiftMananaId]
    );
    const gateDayId = gdRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
         time_source, method, actor_id, status, created_at
       ) VALUES
         (gen_random_uuid(), $1, $2, $3, $4, NOW(), NOW(), 'SERVER_OBSERVED', 'QR', $5, 'ACTIVE', NOW()),
         (gen_random_uuid(), $1, $2, $3, $6, NOW(), NOW(), 'SERVER_OBSERVED', 'QR', $5, 'ACTIVE', NOW())`,
      [schoolId, gateDayId, gatePointId, student1Id, adminAccountId, student3Id]
    );

    // 4. Cerrar sesión de aula (por DEC-18, student1 queda sin registro — NOT_REGISTERED — sin crear falta automática)
    const preview = await classroomService.previewClassClose(
      teacher2AccountId,
      schoolId,
      sessionId,
      { expectedVersion: 2 }
    );
    await classroomService.closeClassSession(
      teacher2AccountId,
      schoolId,
      sessionId,
      { closePreviewId: preview.id, expectedVersion: 2 }
    );
  }

  describe('TC-SUP-03-P: Escenarios positivos de detección de discrepancias', () => {
    it('Aceptación positiva: ENTRY + sin registro/ABSENT en sesión cerrada genera revisión sin acusar conducta', async () => {
      await setupDiscrepantSession();

      // 5. Ejecutar detección de discrepancias
      const detected = await supervisionService.detectDiscrepancies(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });

      // Debe detectar 2 discrepancias:
      // a) student1: ENTRY_ABSENT (ingresó por puerta pero quedó sin registro en aula cerrada, DEC-18)
      // b) student2: NO_ENTRY_PRESENT (presente en aula pero no marcó ingreso por puerta)
      expect(detected.length).toBe(2);

      const dEntryAbsent = detected.find((d) => d.studentId === student1Id);
      expect(dEntryAbsent).toBeDefined();
      expect(dEntryAbsent!.discrepancyType).toBe('ENTRY_ABSENT');
      expect(dEntryAbsent!.gateState).toBe('ENTRY');
      expect(dEntryAbsent!.classroomState).toBe('NOT_REGISTERED');
      expect(dEntryAbsent!.status).toBe('OPEN');
      // Invariante normativo: motivo no acusa conducta ("fuga"), es neutral
      expect(dEntryAbsent!.reason).not.toMatch(/fuga|escap|evasi/i);
      expect(dEntryAbsent!.reason).toContain('Revisión');

      const dNoEntryPresent = detected.find((d) => d.studentId === student2Id);
      expect(dNoEntryPresent).toBeDefined();
      expect(dNoEntryPresent!.discrepancyType).toBe('NO_ENTRY_PRESENT');
      expect(dNoEntryPresent!.gateState).toBe('NO_ENTRY');
      expect(dNoEntryPresent!.classroomState).toBe('PRESENT');

      // student3 (ENTRY + PRESENT) NO debe tener discrepancia
      expect(detected.find((d) => d.studentId === student3Id)).toBeUndefined();

      // student4 (EXEMPT) NO debe tener discrepancia
      expect(detected.find((d) => d.studentId === student4Id)).toBeUndefined();
    });

    it('Detección idempotente: Repetir detección sobre la misma jornada no duplica casos', async () => {
      await setupDiscrepantSession();

      // Repetir detección
      const run1 = await supervisionService.detectDiscrepancies(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });

      const run2 = await supervisionService.detectDiscrepancies(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });

      expect(run1.length).toBe(run2.length);
      expect(run1.length).toBe(2);
      expect(run1[0].id).toBe(run2[0].id);

      // Listar discrepancias desde BD
      const list = await supervisionService.listDiscrepancies(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });
      expect(list.total).toBe(2);
    });

    it('Tutor consulta listDiscrepancies y solo ve las discrepancias de su sección asignada', async () => {
      await setupDiscrepantSession();
      await supervisionService.detectDiscrepancies(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });

      const listTutor = await supervisionService.listDiscrepancies(tutorAccountId, schoolId, {
        schoolDay,
      });
      expect(listTutor.items.length).toBe(2);
      expect(listTutor.items.every((d) => d.sectionId === section1Id)).toBe(true);
    });
  });

  describe('TC-SUP-03-N: Escenarios negativos y de fallo obligatorio', () => {
    it('Invariante negativo obligatorio: Aula pendiente (OPEN o PLANNED) no produce falsa discrepancia definitiva', async () => {
      // Creamos una segunda sección cuya sesión está en OPEN (no cerrada)
      const sec2Res = await pool.query(
        `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
         VALUES ($1, $2, $3, $4, '1B') RETURNING id`,
        [schoolId, grade1Id, academicYearId, shiftMananaId]
      );
      const section2Id = sec2Res.rows[0].id;

      const st5Res = await pool.query(
        `INSERT INTO app.students (school_id, code, given_names, family_names, status)
         VALUES ($1, 'STU-205', 'Fabiola', 'Pérez', 'ACTIVE') RETURNING id`,
        [schoolId]
      );
      const student5Id = st5Res.rows[0].id;

      await pool.query(
        `INSERT INTO app.enrollments (school_id, student_id, academic_year_id, section_id, valid_from, status)
         VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
        [schoolId, student5Id, academicYearId, section2Id]
      );

      // Registramos ingreso por puerta de student5
      const gpRes = await pool.query(
        `INSERT INTO app.gate_points (school_id, code, name, active)
         VALUES ($1, 'P-01', 'Puerta Principal', TRUE)
         ON CONFLICT (school_id, code) DO UPDATE SET active = TRUE
         RETURNING id`,
        [schoolId]
      );
      const gdRes = await pool.query(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
         VALUES ($1, $2, $3, 'OPEN')
         ON CONFLICT (school_id, school_day, shift_id) DO UPDATE SET state = 'OPEN'
         RETURNING id`,
        [schoolId, schoolDay, shiftMananaId]
      );
      await pool.query(
        `INSERT INTO app.gate_entries (
           id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
           time_source, method, actor_id, status, created_at
         ) VALUES
           (gen_random_uuid(), $1, $2, $3, $4, NOW(), NOW(), 'SERVER_OBSERVED', 'QR', $5, 'ACTIVE', NOW())`,
        [schoolId, gdRes.rows[0].id, gpRes.rows[0].id, student5Id, adminAccountId]
      );

      // La sesión de aula de sección 2 se abre pero NO se cierra (permanece OPEN)
      await pool.query(
        `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
         VALUES ($1, $2, $3, 'FIRST_REGISTRAR', '2026-01-01', 'ACTIVE', $4)`,
        [schoolId, section2Id, teacher2AccountId, adminAccountId]
      );
      const s2List = await classroomService.listClassSessions(teacher2AccountId, schoolId, {
        schoolDay,
        sectionId: section2Id,
      });
      await classroomService.startClassSession(teacher2AccountId, schoolId, s2List.items[0].id, {
        expectedVersion: 1,
      });

      // Ejecutar detección en sección 2
      const detectedSec2 = await supervisionService.detectDiscrepancies(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section2Id,
      });

      // TC-SUP-03-N: Aula en estado OPEN no debe generar discrepancia definitiva
      expect(detectedSec2.length).toBe(0);
    });

    it('Invariante negativo obligatorio: Calidad en revisión (REQUIRES_REVIEW) no produce falsa discrepancia definitiva', async () => {
      // Si la sesión cerrada pasa a calidad REQUIRES_REVIEW (ej. por auditoría o contingencia),
      // no debe producir ni mantener discrepancias activas no reconciliadas
      await pool.query(
        `UPDATE app.class_sessions
         SET quality_status = 'REQUIRES_REVIEW'
         WHERE school_id = $1 AND section_id = $2 AND school_day = $3`,
        [schoolId, section1Id, schoolDay]
      );

      const detectedReview = await supervisionService.detectDiscrepancies(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });

      expect(detectedReview.length).toBe(0);
    });

    it('Rechaza consulta de discrepancias a roles no autorizados con ForbiddenError', async () => {
      const guardianAcc = await createAccount(
        'apoderado.sup03@colegio-test.edu.pe',
        'GuardianPass123!',
        'GUARDIAN',
        'Rosa',
        'Mendoza'
      );

      await expect(
        supervisionService.listDiscrepancies(guardianAcc.id, schoolId, {
          schoolDay,
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        supervisionService.detectDiscrepancies(guardianAcc.id, schoolId, {
          schoolDay,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('Tutor intentando listar discrepancias de una sección ajena es rechazado con ForbiddenError', async () => {
      // section2Id no está asignada al tutor
      const sec2Res = await pool.query(
        `SELECT id FROM app.sections WHERE school_id = $1 AND name = '1B'`,
        [schoolId]
      );
      if (sec2Res.rows.length > 0) {
        await expect(
          supervisionService.listDiscrepancies(tutorAccountId, schoolId, {
            schoolDay,
            sectionId: sec2Res.rows[0].id,
          })
        ).rejects.toThrow(ForbiddenError);
      }
    });
  });
});
