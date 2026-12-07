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

describe('T-SUP-02: Supervisión del tutor (RF-SUP-02, TC-SUP-02-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let classroomService: ClassroomService;
  let gateService: GateService;
  let supervisionService: SupervisionService;

  const schoolId = '00000000-0000-4000-8000-000000000092';
  const adminEmail = 'admin.sup02@colegio-test.edu.pe';
  const tutorEmail = 'tutor.sup02@colegio-test.edu.pe';
  const teacher2Email = 'docente2.sup02@colegio-test.edu.pe';

  let adminAccountId: string;
  let tutorAccountId: string;
  let teacher2AccountId: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let levelSecundariaId: string;
  let shiftMananaId: string;
  let shiftTardeId: string;
  let grade1Id: string;
  let grade2Id: string;
  let section1Id: string; // Primaria Mañana (asignada a tutor)
  let section2Id: string; // Secundaria Tarde (ajena)

  let student1Id: string;
  let student2Id: string;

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

    const levSRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Secundaria', 'SEC') RETURNING id`,
      [schoolId]
    );
    levelSecundariaId = levSRes.rows[0].id;

    const shMRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    shiftMananaId = shMRes.rows[0].id;

    const shTRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'TAR', 'Tarde') RETURNING id`,
      [schoolId, levelSecundariaId]
    );
    shiftTardeId = shTRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const g1Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1° Grado') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    grade1Id = g1Res.rows[0].id;

    const g2Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1A', '1° Año') RETURNING id`,
      [schoolId, levelSecundariaId]
    );
    grade2Id = g2Res.rows[0].id;

    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1A') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1Id = sec1Res.rows[0].id;

    const sec2Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1B') RETURNING id`,
      [schoolId, grade2Id, academicYearId, shiftTardeId]
    );
    section2Id = sec2Res.rows[0].id;

    // 4. Estudiantes
    const st1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-101', 'Diego', 'Paredes', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student1Id = st1Res.rows[0].id;

    const st2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-102', 'Sofía', 'Vega', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student2Id = st2Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, academic_year_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE'),
              ($1, $5, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, student1Id, academicYearId, section1Id, student2Id]
    );

    await pool.query(
      `INSERT INTO app.schedules (school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status)
       VALUES ($1, 'CLASS', 'SHIFT', $2, '2026-01-01', '07:45:00', '08:00:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE'),
              ($1, 'CLASS', 'SHIFT', $3, '2026-01-01', '13:30:00', '13:45:00', '14:15:00', 'AT_ARRIVAL', 'ACTIVE')`,
      [schoolId, shiftMananaId, shiftTardeId]
    );

    // Asignación de tutor a sección 1
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
       VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', 'ACTIVE', $4)`,
      [schoolId, section1Id, tutorAccountId, adminAccountId]
    );
  });

  describe('TC-SUP-02-P: Escenarios positivos de supervisión del tutor', () => {
    it('Tutor consulta ambos controles (puerta y aula) de su sección y ve quién inició y cerró la sesión', async () => {
      // 1. Docente 2 abre la sesión de aula
      await pool.query(
        `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
         VALUES ($1, $2, $3, 'FIRST_REGISTRAR', '2026-01-01', 'ACTIVE', $4)`,
        [schoolId, section1Id, teacher2AccountId, adminAccountId]
      );

      const sessions = await classroomService.listClassSessions(teacher2AccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });
      const sessionId = sessions.items[0].id;

      const session1 = await classroomService.startClassSession(
        teacher2AccountId,
        schoolId,
        sessionId,
        { expectedVersion: 1 }
      );

      const openDetail = await supervisionService.getSectionSupervisionDetail(
        tutorAccountId, schoolId, section1Id, schoolDay
      );
      expect(openDetail.students.find((s) => s.studentId === student2Id)?.classroom.presence).toBe('PENDING');
      expect(openDetail.session.counts.pending).toBe(2);

      // 2. Registrar asistencia en aula de student1 como PRESENT por teacher2
      await pool.query(
        `INSERT INTO app.class_results (
           school_id, session_id, student_id, school_day, presence, punctuality, justification,
           recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'PRESENT', 'ON_TIME', 'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW())`,
        [schoolId, session1.id, student1Id, schoolDay, teacher2AccountId]
      );

      // 3. Registrar ingreso en puerta de student1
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
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW(), NOW(), 'SERVER_OBSERVED', 'QR', $5, 'ACTIVE', NOW())`,
        [schoolId, gateDayId, gatePointId, student1Id, adminAccountId]
      );

      // 4. Docente 2 cierra la sesión de aula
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
        {
          closePreviewId: preview.id,
          expectedVersion: 2,
        }
      );

      // 5. El Tutor consulta el detalle de supervisión de su sección
      const detail = await supervisionService.getSectionSupervisionDetail(
        tutorAccountId,
        schoolId,
        section1Id,
        schoolDay
      );

      // Verificación de sesión: quién inició y quién cerró
      expect(detail.session.state).toBe('CLOSED');
      expect(detail.session.openedByName).toContain('Laura Guzmán');
      expect(detail.session.closedByName).toContain('Laura Guzmán');
      expect(detail.session.openedAt).not.toBeNull();
      expect(detail.session.closedAt).not.toBeNull();

      // Verificación de ambos controles por alumno
      expect(detail.students.length).toBe(2);

      // Student 1: Ingresó por puerta Y presente en aula
      const stu1 = detail.students.find((s) => s.studentId === student1Id);
      expect(stu1).toBeDefined();
      expect(stu1!.gate.entered).toBe(true);
      expect(stu1!.gate.gatePointName).toBe('Puerta Principal');
      expect(stu1!.classroom.presence).toBe('PRESENT');
      expect(stu1!.classroom.punctuality).toBe('ON_TIME');
      expect(stu1!.classroom.recordedByName).toContain('Laura Guzmán');

      // Student 2: sin ingreso en puerta y sin registro de aula después del cierre.
      const stu2 = detail.students.find((s) => s.studentId === student2Id);
      expect(stu2).toBeDefined();
      expect(stu2!.gate.entered).toBe(false);
      expect(stu2!.classroom.presence).toBe('NOT_REGISTERED');
      expect(detail.session.counts).toMatchObject({ present: 1, absent: 0, pending: 0, notRegistered: 1 });
    });

    it('Tutor consulta panel general (getSupervision) y solo ve sus secciones asignadas', async () => {
      const page = await supervisionService.getSupervision(tutorAccountId, schoolId, {
        schoolDay,
      });

      expect(page.total).toBe(1);
      expect(page.items.length).toBe(1);
      expect(page.items[0].sectionId).toBe(section1Id);
      expect(page.items[0].sectionName).toBe('1A');
    });
  });

  describe('TC-SUP-02-N: Escenarios negativos y de fallo obligatorio', () => {
    it('Invariante negativo obligatorio: Asignación revocada elimina acceso a secciones aunque sesión web siga abierta', async () => {
      // 1. Revocar la asignación de tutor (desactivar o colocar fecha vencida)
      await pool.query(
        `UPDATE app.section_staff_assignments
         SET status = 'REVOKED', revoked_at = NOW()
         WHERE school_id = $1 AND section_id = $2 AND account_id = $3`,
        [schoolId, section1Id, tutorAccountId]
      );

      // 2. La siguiente consulta debe fallar inmediatamente con ForbiddenError
      await expect(
        supervisionService.getSectionSupervisionDetail(
          tutorAccountId,
          schoolId,
          section1Id,
          schoolDay
        )
      ).rejects.toThrow(ForbiddenError);

      await expect(
        supervisionService.getSupervision(tutorAccountId, schoolId, {
          schoolDay,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('Tutor intentando consultar una sección ajena es rechazado con ForbiddenError', async () => {
      // section2Id es de Secundaria y no está asignada al tutor
      await expect(
        supervisionService.getSectionSupervisionDetail(
          tutorAccountId,
          schoolId,
          section2Id,
          schoolDay
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante normativo: Tutor ve quién inició/cerró sin poder editar registros de puerta', async () => {
      // El tutor intenta usar operaciones de confirmación de GateService
      await expect(
        gateService.confirmGate(tutorAccountId, schoolId, {
          previewId: randomUUID(),
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('Rechaza consulta para sección inexistente con NotFoundError', async () => {
      const nonExistentSectionId = randomUUID();
      await expect(
        supervisionService.getSectionSupervisionDetail(
          adminAccountId,
          schoolId,
          nonExistentSectionId,
          schoolDay
        )
      ).rejects.toThrow(NotFoundError);
    });
  });
});
