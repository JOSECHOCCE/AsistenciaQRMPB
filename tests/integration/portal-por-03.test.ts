import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { FamilyPortalService } from '../../src/server/families/family_portal_service.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-POR-03: Calendario familiar (RF-POR-03, TC-POR-03-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let portalService: FamilyPortalService;

  let schoolId: string;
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

  let student1Id: string; // Hijo de guardian1
  let student2Id: string; // Hijo de guardian2 (ajeno a guardian1)

  let gatePointId: string;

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
    // Reloj fijado en 2026-03-20
    clock = new ControlledTestClock(new Date('2026-03-20T08:00:00Z'));
    authService = new AuthService(pool, clock);
    studentService = new StudentService(pool, clock, authService);
    portalService = new FamilyPortalService(pool, clock, authService);

    schoolId = randomUUID();
    const adminEmail = `admin-por03-${randomUUID()}@colegio.edu.pe`;
    const guardian1Email = `papa-por03-${randomUUID()}@gmail.com`;
    const guardian2Email = `otro-por03-${randomUUID()}@gmail.com`;
    const teacherEmail = `docente-por03-${randomUUID()}@colegio.edu.pe`;

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Familiar 03', 'America/Lima', 'ACTIVE', 'soporte@portal.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // Limpieza previa para aislamiento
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
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_overrides WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});

    // Crear cuentas
    const accAdmin = await createAccount(adminEmail, 'PassAdmin123!', 'ADMIN', 'Valeria', 'Mendoza');
    adminAccountId = accAdmin.id;

    const accGuardian1 = await createAccount(guardian1Email, 'PassPapa123!', 'GUARDIAN', 'Carlos', 'Benitez');
    guardian1AccountId = accGuardian1.id;

    const accGuardian2 = await createAccount(guardian2Email, 'PassOtro123!', 'GUARDIAN', 'Jorge', 'Navarro');
    guardian2AccountId = accGuardian2.id;

    const accTeacher = await createAccount(teacherEmail, 'PassDocente123!', 'TEACHER', 'Marcos', 'Paredes');
    teacherAccountId = accTeacher.id;

    // Crear apoderados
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

    // Estructura escolar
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

    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, status, valid_from, assigned_by
       ) VALUES ($1, $2, $3, 'FIRST_REGISTRAR', 'ACTIVE', '2026-01-01', $4)`,
      [schoolId, section1Id, teacherAccountId, adminAccountId]
    );

    // Estudiantes
    const st1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR03-01',
      givenNames: 'Mateo',
      familyNames: 'Benitez Castro',
    });
    student1Id = st1.id;

    const st2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR03-02',
      givenNames: 'Alvaro',
      familyNames: 'Navarro Soto',
    });
    student2Id = st2.id;

    // Matrícula desde el 2026-03-01
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, status, valid_from)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01'),
              ($1, $5, $3, $4, 'ACTIVE', '2026-03-01')`,
      [schoolId, student1Id, section1Id, academicYearId, student2Id]
    );

    // Vínculos familiares: guardian1 -> student1; guardian2 -> student2
    await pool.query(
      `INSERT INTO app.guardian_student_links (
         school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by
       ) VALUES
       ($1, $2, $3, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $5),
       ($1, $4, $6, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $5)`,
      [schoolId, guardian1Id, student1Id, guardian2Id, adminAccountId, student2Id]
    );

    // Punto de control de puerta
    const gpRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, name, code, active)
       VALUES ($1, 'Puerta Principal', 'PTA-PRIN', TRUE)
       ON CONFLICT (school_id, code) DO UPDATE SET active = TRUE
       RETURNING id`,
      [schoolId]
    );
    gatePointId = gpRes.rows[0].id;
  });

  async function seedCalendarFixtures() {
    // 1. Día 2026-03-02 (Lunes): Ingreso puntual (07:45) + Aula puntual
    const gd1 = await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-03-02', $2, 'CLOSED') RETURNING id`,
      [schoolId, shiftMananaId]
    );
    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
         time_source, punctuality, justification, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, '2026-03-02T07:45:00Z', '2026-03-02T07:45:00Z',
         'SERVER_OBSERVED', 'ON_TIME', 'NONE', 'QR', $6, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, gd1.rows[0].id, gatePointId, student1Id, teacherAccountId]
    );
    const s1 = await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, closed_by, closed_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-03-02', 'CLOSED', 'NORMAL', 1, $4,
         $4, NOW(), $4, NOW(), NOW(), NOW()
       ) RETURNING id`,
      [randomUUID(), schoolId, section1Id, teacherAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (
         id, school_id, session_id, student_id, school_day, presence, punctuality,
         justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, '2026-03-02', 'PRESENT', 'ON_TIME',
         'NONE', NOW(), 'SERVER_OBSERVED', 'QR', $5, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, s1.rows[0].id, student1Id, teacherAccountId]
    );

    // 2. Día 2026-03-03 (Martes): Ingreso tarde (08:05) + Aula presente tarde
    const gd2 = await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-03-03', $2, 'CLOSED') RETURNING id`,
      [schoolId, shiftMananaId]
    );
    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
         time_source, punctuality, justification, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, '2026-03-03T08:05:00Z', '2026-03-03T08:05:00Z',
         'SERVER_OBSERVED', 'LATE', 'NONE', 'MANUAL', $6, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, gd2.rows[0].id, gatePointId, student1Id, teacherAccountId]
    );
    const s2 = await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, closed_by, closed_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-03-03', 'CLOSED', 'NORMAL', 1, $4,
         $4, NOW(), $4, NOW(), NOW(), NOW()
       ) RETURNING id`,
      [randomUUID(), schoolId, section1Id, teacherAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (
         id, school_id, session_id, student_id, school_day, presence, punctuality,
         justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, '2026-03-03', 'PRESENT', 'LATE',
         'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, s2.rows[0].id, student1Id, teacherAccountId]
    );

    // 3. Día 2026-03-04 (Miércoles): Sin ingreso en puerta (NO_ENTRY) + Falta justificada en aula (ABSENT JUSTIFIED)
    await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-03-04', $2, 'CLOSED')`,
      [schoolId, shiftMananaId]
    );
    const s3 = await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, closed_by, closed_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-03-04', 'CLOSED', 'NORMAL', 1, $4,
         $4, NOW(), $4, NOW(), NOW(), NOW()
       ) RETURNING id`,
      [randomUUID(), schoolId, section1Id, teacherAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (
         id, school_id, session_id, student_id, school_day, presence, punctuality,
         justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, '2026-03-04', 'ABSENT', 'UNDETERMINED',
         'JUSTIFIED', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, s3.rows[0].id, student1Id, teacherAccountId]
    );

    // 4. Día 2026-03-05 (Jueves): Exención formal médica (ALL) -> EXEMPT en ambos contextos
    await pool.query(
      `INSERT INTO app.exemptions (
         school_id, student_id, context, status, start_date, end_date, reason, approved_by, version, created_at, updated_at
       ) VALUES ($1, $2, 'ALL', 'APPROVED', '2026-03-05', '2026-03-05', 'Exención de salud', $3, 1, NOW(), NOW())`,
      [schoolId, student1Id, adminAccountId]
    );
    await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-03-05', $2, 'CLOSED')`,
      [schoolId, shiftMananaId]
    );
    const s4 = await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, closed_by, closed_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-03-05', 'CLOSED', 'NORMAL', 1, $4,
         $4, NOW(), $4, NOW(), NOW(), NOW()
       ) RETURNING id`,
      [randomUUID(), schoolId, section1Id, teacherAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (
         id, school_id, session_id, student_id, school_day, presence, punctuality,
         justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, '2026-03-05', 'EXEMPT', 'UNDETERMINED',
         'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, s4.rows[0].id, student1Id, teacherAccountId]
    );

    // 5. Día 2026-03-06 (Viernes): Sesión en curso OPEN + Puerta OPEN -> Ambos PENDING (nunca falta)
    await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-03-06', $2, 'OPEN')`,
      [schoolId, shiftMananaId]
    );
    await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-03-06', 'OPEN', 'NORMAL', 1, $4,
         $4, NOW(), NOW(), NOW()
       )`,
      [randomUUID(), schoolId, section1Id, teacherAccountId]
    );
  }

  // --- ESCENARIOS POSITIVOS (TC-POR-03-P) ---

  it('TC-POR-03-P-01: Un día muestra ingreso y aula con su estado independiente y puntualidad correcta', async () => {
    await seedCalendarFixtures();

    const cal = await portalService.getFamilyCalendar(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    expect(cal).toBeDefined();
    expect(cal.studentId).toBe(student1Id);
    expect(cal.startDate).toBe('2026-03-01');
    expect(cal.endDate).toBe('2026-03-31');

    // Buscar día 2026-03-02
    const day2 = cal.days.find((d) => d.date === '2026-03-02');
    expect(day2).toBeDefined();
    expect(day2?.isSchoolDay).toBe(true);
    expect(day2?.dayType).toBe('REGULAR');
    expect(day2?.isFuture).toBe(false);

    // Puerta: ENTRY, ON_TIME, con texto e icono descriptivo
    expect(day2?.gate.state).toBe('ENTRY');
    expect(day2?.gate.punctuality).toBe('ON_TIME');
    expect(day2?.gate.label).toMatch(/ingreso puntual/i);
    expect(day2?.gate.icon).toBeDefined();

    // Aula: PRESENT, ON_TIME, con texto e icono descriptivo
    expect(day2?.classroom.state).toBe('PRESENT');
    expect(day2?.classroom.punctuality).toBe('ON_TIME');
    expect(day2?.classroom.label).toMatch(/presente en aula.*puntual/i);
    expect(day2?.classroom.icon).toBeDefined();
  });

  it('TC-POR-03-P-02: Muestra independencia de tardanzas entre puerta y aula', async () => {
    await seedCalendarFixtures();

    const cal = await portalService.getFamilyCalendar(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    // Día 2026-03-03 (Martes): LATE en puerta y LATE en aula
    const day3 = cal.days.find((d) => d.date === '2026-03-03');
    expect(day3?.gate.state).toBe('ENTRY');
    expect(day3?.gate.punctuality).toBe('LATE');
    expect(day3?.gate.label).toMatch(/ingreso tarde/i);

    expect(day3?.classroom.state).toBe('PRESENT');
    expect(day3?.classroom.punctuality).toBe('LATE');
    expect(day3?.classroom.label).toMatch(/presente en aula.*tarde/i);
  });

  it('TC-POR-03-P-03: Muestra sin ingreso en puerta y falta justificada en aula con detalle accesible', async () => {
    await seedCalendarFixtures();

    const cal = await portalService.getFamilyCalendar(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    const day4 = cal.days.find((d) => d.date === '2026-03-04');
    expect(day4?.gate.state).toBe('NO_ENTRY');
    expect(day4?.gate.label).toMatch(/sin ingreso/i);

    expect(day4?.classroom.state).toBe('ABSENT');
    expect(day4?.classroom.justification).toBe('JUSTIFIED');
    expect(day4?.classroom.label).toMatch(/falta justificada/i);
  });

  it('TC-POR-03-P-04: Muestra exención formal en ambos controles sin inflar faltas', async () => {
    await seedCalendarFixtures();

    const cal = await portalService.getFamilyCalendar(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    const day5 = cal.days.find((d) => d.date === '2026-03-05');
    expect(day5?.gate.state).toBe('EXEMPT');
    expect(day5?.gate.label).toMatch(/exonerado/i);

    expect(day5?.classroom.state).toBe('EXEMPT');
    expect(day5?.classroom.label).toMatch(/exonerado/i);
  });

  it('TC-POR-03-P-05: Jornada en curso muestra PENDING y jamás ausencia prematura', async () => {
    await seedCalendarFixtures();

    const cal = await portalService.getFamilyCalendar(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    const day6 = cal.days.find((d) => d.date === '2026-03-06');
    expect(day6?.gate.state).toBe('PENDING');
    expect(day6?.gate.label).toMatch(/pendiente|en curso/i);

    expect(day6?.classroom.state).toBe('PENDING');
    expect(day6?.classroom.label).toMatch(/pendiente|en curso/i);
  });

  it('TC-POR-03-P-06: Retorna leyenda accesible completa con textos descriptivos e iconografía', async () => {
    await seedCalendarFixtures();

    const cal = await portalService.getFamilyCalendar(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    expect(cal.legend).toBeDefined();
    expect(cal.legend.length).toBeGreaterThanOrEqual(8);

    // Debe contener leyendas textuales con descripción e icono
    const itemEntry = cal.legend.find((i) => i.code === 'GATE_ENTRY_ON_TIME');
    expect(itemEntry).toBeDefined();
    expect(itemEntry?.label).toBeDefined();
    expect(itemEntry?.description).toBeDefined();
    expect(itemEntry?.icon).toBeDefined();

    const itemAbsent = cal.legend.find((i) => i.code === 'CLASS_ABSENT_JUSTIFIED');
    expect(itemAbsent).toBeDefined();
    expect(itemAbsent?.label).toBeDefined();
  });

  // --- ESCENARIOS NEGATIVOS (TC-POR-03-N) ---

  it('TC-POR-03-N-01: Día escolar sin sesión registrada reporta PENDING y no convierte datos faltantes en ausencia', async () => {
    await seedCalendarFixtures();

    // 2026-03-09 es lunes (día escolar), pero no hay sesión creada ni puerta cerrada
    const cal = await portalService.getFamilyCalendar(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    const day9 = cal.days.find((d) => d.date === '2026-03-09');
    expect(day9?.isSchoolDay).toBe(true);
    expect(day9?.classroom.state).not.toBe('ABSENT');
    expect(day9?.classroom.state).toBe('PENDING');
    expect(day9?.gate.state).not.toBe('NO_ENTRY');
    expect(day9?.gate.state).toBe('PENDING');
  });

  it('TC-POR-03-N-02: Fines de semana y días futuros se identifican sin generar faltas', async () => {
    await seedCalendarFixtures();

    const cal = await portalService.getFamilyCalendar(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    // 2026-03-07 es sábado (fin de semana)
    const day7 = cal.days.find((d) => d.date === '2026-03-07');
    expect(day7?.isSchoolDay).toBe(false);
    expect(day7?.dayType).toBe('WEEKEND');
    expect(day7?.classroom.state).toBe('NOT_APPLICABLE');
    expect(day7?.gate.state).toBe('NOT_APPLICABLE');

    // 2026-03-25 es fecha futura respecto al reloj (2026-03-20)
    const day25 = cal.days.find((d) => d.date === '2026-03-25');
    expect(day25?.isFuture).toBe(true);
    expect(day25?.classroom.state).toBe('FUTURE');
    expect(day25?.gate.state).toBe('FUTURE');
  });

  it('TC-POR-03-N-03: Intentar consultar estudiante ajeno con ID cambiado lanza ForbiddenError', async () => {
    await seedCalendarFixtures();

    // guardian1 intenta consultar a student2 (que pertenece a guardian2)
    await expect(
      portalService.getFamilyCalendar(guardian1AccountId, schoolId, student2Id, {
        month: '2026-03',
      })
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-POR-03-N-04: Consultar con estudiante inexistente lanza NotFoundError', async () => {
    const fakeStudentId = randomUUID();
    await expect(
      portalService.getFamilyCalendar(guardian1AccountId, schoolId, fakeStudentId, {
        month: '2026-03',
      })
    ).rejects.toThrow(NotFoundError);
  });

  it('TC-POR-03-N-05: Consultar con cuenta no autorizada o docente sin rol familiar lanza ForbiddenError', async () => {
    await expect(
      portalService.getFamilyCalendar(teacherAccountId, schoolId, student1Id, {
        month: '2026-03',
      })
    ).rejects.toThrow(ForbiddenError);
  });
});
