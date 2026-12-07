import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { FamilyService } from '../../src/server/families/family_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import { FamilyPortalService } from '../../src/server/families/family_portal_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-POR-01: Portal familiar hoy (RF-POR-01, TC-POR-01-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let portalService: FamilyPortalService;

  const schoolId = '00000000-0000-4000-8000-000000000101';
  const schoolDay = '2026-10-15';

  const adminEmail = 'admin.por01@colegio-test.edu.pe';
  const guardian1Email = 'papa.por01@colegio-test.edu.pe';
  const guardian2Email = 'otroapoderado.por01@colegio-test.edu.pe';
  const teacherEmail = 'docente.por01@colegio-test.edu.pe';

  let adminAccountId: string;
  let guardian1AccountId: string;
  let guardian2AccountId: string;
  let teacherAccountId: string;

  let guardian1Id: string;
  let guardian2Id: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let shiftMananaId: string;
  let grade1Id: string;
  let section1Id: string;

  let student1Id: string; // Hijo 1 de guardian1
  let student2Id: string; // Hijo 2 de guardian1
  let student3Id: string; // Hijo de guardian2 (ajeno a guardian1)

  let sessionId: string;
  let gatePointId: string;
  let gateDayId: string;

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
      ON CONFLICT (auth_provider, auth_subject) DO UPDATE
        SET email = EXCLUDED.email, given_names = EXCLUDED.given_names, family_names = EXCLUDED.family_names,
            password_hash = EXCLUDED.password_hash, active = TRUE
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
    clock = new ControlledTestClock(new Date('2026-10-15T08:00:00Z'));
    authService = new AuthService(pool, clock);
    studentService = new StudentService(pool, clock, authService);
    portalService = new FamilyPortalService(pool, clock, authService);

    // 1. Institución educativa
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Portal Test', 'America/Lima', 'ACTIVE', 'soporte@portal.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de tablas dependientes
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.discrepancies WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.exemptions WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.qr_credentials WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});

    // 3. Crear cuentas
    const accAdmin = await createAccount(adminEmail, 'PassAdmin123!', 'ADMIN', 'Valeria', 'Mendoza');
    adminAccountId = accAdmin.id;

    const accGuardian1 = await createAccount(guardian1Email, 'PassPapa123!', 'GUARDIAN', 'Carlos', 'Benitez');
    guardian1AccountId = accGuardian1.id;

    const accGuardian2 = await createAccount(guardian2Email, 'PassOtro123!', 'GUARDIAN', 'Jorge', 'Navarro');
    guardian2AccountId = accGuardian2.id;

    const accTeacher = await createAccount(teacherEmail, 'PassDocente123!', 'TEACHER', 'Marcos', 'Paredes');
    teacherAccountId = accTeacher.id;

    // 4. Crear apoderados en app.guardians asociados a sus cuentas
    const g1Res = await pool.query(
      `INSERT INTO app.guardians (
         school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_by
       ) VALUES ($1, $2, 'Carlos', 'Benitez', 'DNI', '08123456', '999111222', $3, 'ACTIVE', 1, $4)
       RETURNING id`,
      [schoolId, guardian1AccountId, guardian1Email, adminAccountId]
    );
    guardian1Id = g1Res.rows[0].id;

    const g2Res = await pool.query(
      `INSERT INTO app.guardians (
         school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_by
       ) VALUES ($1, $2, 'Jorge', 'Navarro', 'DNI', '09876543', '999333444', $3, 'ACTIVE', 1, $4)
       RETURNING id`,
      [schoolId, guardian2AccountId, guardian2Email, adminAccountId]
    );
    guardian2Id = g2Res.rows[0].id;

    // 5. Estructura escolar (Año, Nivel, Turno, Grado, Sección)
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

    const grd1Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1er Grado') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    grade1Id = grd1Res.rows[0].id;

    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1A') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1Id = sec1Res.rows[0].id;

    // Asignar docente de aula a la sección 1A
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, status, valid_from, assigned_by
       ) VALUES ($1, $2, $3, 'FIRST_REGISTRAR', 'ACTIVE', '2026-01-01', $4)`,
      [schoolId, section1Id, teacherAccountId, adminAccountId]
    );

    // 6. Estudiantes: student1 y student2 para guardian1; student3 para guardian2
    const st1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR-01',
      givenNames: 'Mateo',
      familyNames: 'Benitez Castro',
    });
    student1Id = st1.id;

    const st2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR-02',
      givenNames: 'Sofia',
      familyNames: 'Benitez Castro',
    });
    student2Id = st2.id;

    const st3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR-03',
      givenNames: 'Alvaro',
      familyNames: 'Navarro Soto',
    });
    student3Id = st3.id;

    // Matricular a los 3 en sección 1A
    for (const stId of [student1Id, student2Id, student3Id]) {
      await pool.query(
        `INSERT INTO app.enrollments (
           school_id, student_id, section_id, academic_year_id, status, valid_from
         ) VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01')`,
        [schoolId, stId, section1Id, academicYearId]
      );
    }

    // 7. Vínculos familiares formales en app.guardian_student_links
    await pool.query(
      `INSERT INTO app.guardian_student_links (
         school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by
       ) VALUES
       ($1, $2, $3, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $6),
       ($1, $2, $4, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $6),
       ($1, $5, $7, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $6)`,
      [schoolId, guardian1Id, student1Id, student2Id, guardian2Id, adminAccountId, student3Id]
    );

    // 8. Crear sesión de aula para hoy (2026-10-15)
    sessionId = randomUUID();
    await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, 'OPEN', 'NORMAL', 1, $5,
         $5, '2026-10-15T07:45:00Z', NOW(), NOW()
       )`,
      [sessionId, schoolId, section1Id, schoolDay, teacherAccountId]
    );

    // Sembrar padrón esperado de aula
    await pool.query(
      `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot, exempt, version)
       VALUES ($1, $2, $3, '{"code":"EST-POR-01"}'::jsonb, FALSE, 1),
              ($1, $2, $4, '{"code":"EST-POR-02"}'::jsonb, FALSE, 1),
              ($1, $2, $5, '{"code":"EST-POR-03"}'::jsonb, FALSE, 1)`,
      [sessionId, schoolId, student1Id, student2Id, student3Id]
    );

    // 9. Crear Gate Point y Gate Day, y registrar evento de entrada por puerta para student1 (07:40:00, ON_TIME)
    const gpRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, name, code, active)
       VALUES ($1, 'Puerta Principal', 'PTA-PRIN', TRUE)
       ON CONFLICT (school_id, code) DO UPDATE SET active = TRUE
       RETURNING id`,
      [schoolId]
    );
    gatePointId = gpRes.rows[0].id;

    const gdRes = await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, $2, $3, 'OPEN')
       ON CONFLICT (school_id, school_day, shift_id) DO UPDATE SET state = 'OPEN'
       RETURNING id`,
      [schoolId, schoolDay, shiftMananaId]
    );
    gateDayId = gdRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
         time_source, punctuality, justification, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, '2026-10-15T07:40:00Z', '2026-10-15T07:40:00Z',
         'SERVER_OBSERVED', 'ON_TIME', 'NONE', 'QR', $6, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, gateDayId, gatePointId, student1Id, teacherAccountId]
    );

    // 10. Registrar asistencia de aula para student1 (PRESENT, ON_TIME)
    await pool.query(
      `INSERT INTO app.class_results (
         id, school_id, session_id, student_id, school_day, presence, punctuality,
         justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, 'PRESENT', 'ON_TIME',
         'NONE', '2026-10-15T07:50:00Z', 'SERVER_OBSERVED', 'MANUAL', $6, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, sessionId, student1Id, schoolDay, teacherAccountId]
    );
  });

  describe('TC-POR-01-P: Escenarios positivos de portal familiar hoy', () => {
    it('Aceptación positiva 1: Apoderado lista a sus hijos vinculados con datos limpios y selector disponible', async () => {
      const page = await portalService.listFamilyStudents(guardian1AccountId, schoolId);

      expect(page.items.length).toBe(2);
      const studentIds = page.items.map((st) => st.id);
      expect(studentIds).toContain(student1Id);
      expect(studentIds).toContain(student2Id);
      expect(studentIds).not.toContain(student3Id); // No contiene al hijo ajeno

      const s1 = page.items.find((st) => st.id === student1Id)!;
      expect(s1.code).toBe('EST-POR-01');
      expect(s1.givenNames).toBe('Mateo');
      expect(s1.familyNames).toBe('Benitez Castro');
    });

    it('Aceptación positiva 2: Seleccionar un hijo muestra sus estados independientes de puerta y aula', async () => {
      const today = await portalService.getFamilyToday(guardian1AccountId, schoolId, student1Id);

      expect(today.studentId).toBe(student1Id);
      expect(today.studentLabel).toBe('Mateo Benitez Castro');
      expect(today.sectionLabel).toBe('1A');
      expect(today.schoolDay).toBe(schoolDay);
      expect(today.isSchoolDay).toBe(true);

      // Control Puerta: registrado ENTRY, puntual
      expect(today.gate).toBeDefined();
      expect(today.gate!.state).toBe('ENTRY');
      expect(today.gate!.punctuality).toBe('ON_TIME');
      expect(today.gateMissingState).toBeNull();

      // Control Aula: registrado PRESENT
      expect(today.classroom).toBeDefined();
      expect(today.classroom!.state).toBe('PRESENT');
      expect(today.classroom!.punctuality).toBe('ON_TIME');
      expect(today.classSessionState).toBe('OPEN');
    });

    it('Aceptación positiva 3: Sesión en curso o sin registrar no imputa falta definitiva al apoderado', async () => {
      // student2 no tiene registro de aula aún y no ha marcado puerta
      const today = await portalService.getFamilyToday(guardian1AccountId, schoolId, student2Id);

      expect(today.studentId).toBe(student2Id);
      // Puerta: sin marcación pero jornada de hoy en curso -> PENDING
      expect(today.gate).toBeNull();
      expect(today.gateMissingState).toBe('PENDING');

      // Aula: sesión OPEN sin resultado definitivo aún -> classroom es null y estado es OPEN (nunca se le dice falta)
      expect(today.classroom).toBeNull();
      expect(today.classSessionState).toBe('OPEN');
    });

    it('Aceptación positiva 4: Estudiante con exención formal muestra exención en puerta', async () => {
      // Exención formal aprobada en app.exemptions para student2 en contexto GATE
      await pool.query(
        `INSERT INTO app.exemptions (
           school_id, student_id, context, status, start_date, end_date, reason, approved_by, version, created_at, updated_at
         ) VALUES ($1, $2, 'GATE', 'APPROVED', '2026-10-01', '2026-10-31', 'Tratamiento kinesiológico matutino', $3, 1, NOW(), NOW())`,
        [schoolId, student2Id, adminAccountId]
      );

      const today = await portalService.getFamilyToday(guardian1AccountId, schoolId, student2Id);

      expect(today.gate).toBeNull();
      expect(today.gateMissingState).toBe('EXEMPT');
    });
  });

  describe('TC-POR-01-N: Escenarios negativos y de fallo obligatorio', () => {
    it('Invariante negativo obligatorio 1: Cambiar ID a un estudiante que no es hijo es rechazado con ForbiddenError', async () => {
      // guardian1 intenta consultar student3 (hijo de guardian2)
      await expect(
        portalService.getFamilyToday(guardian1AccountId, schoolId, student3Id)
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 2: Vínculo familiar revocado elimina acceso de inmediato con ForbiddenError', async () => {
      // Revocar el vínculo entre guardian1 y student1
      await pool.query(
        `UPDATE app.guardian_student_links
         SET status = 'REVOKED', revocation_reason = 'Disolución legal de tutela'
         WHERE school_id = $1 AND guardian_id = $2 AND student_id = $3`,
        [schoolId, guardian1Id, student1Id]
      );

      await expect(
        portalService.getFamilyToday(guardian1AccountId, schoolId, student1Id)
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 3: Usuario con rol docente o sin apoderado asociado es rechazado con ForbiddenError', async () => {
      // teacherAccountId intenta acceder a portal familiar
      await expect(
        portalService.getFamilyToday(teacherAccountId, schoolId, student1Id)
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 4: Consulta de estudiante inexistente por ADMIN es rechazada con NotFoundError', async () => {
      const nonExistentStudentId = randomUUID();
      await expect(
        portalService.getFamilyToday(adminAccountId, schoolId, nonExistentStudentId)
      ).rejects.toThrow(NotFoundError);
    });

    it('Invariante negativo obligatorio 5: Apoderado con cuenta inactiva es rechazado con ForbiddenError', async () => {
      await pool.query(`UPDATE app.accounts SET active = FALSE WHERE id = $1`, [guardian1AccountId]);

      await expect(
        portalService.getFamilyToday(guardian1AccountId, schoolId, student1Id)
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
