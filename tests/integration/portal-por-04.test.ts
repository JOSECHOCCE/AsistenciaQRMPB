import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { FamilyPortalService } from '../../src/server/families/family_portal_service.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-POR-04: Historial y constancia familiar (RF-POR-04, TC-POR-04-P/N)', () => {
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
  let section1AId: string;
  let section1BId: string;

  let student1Id: string; // Hijo de guardian1 (transferido de 1A a 1B)
  let student2Id: string; // Hijo de guardian2 (ajeno)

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
    // Reloj fijado en 2026-03-25
    clock = new ControlledTestClock(new Date('2026-03-25T08:00:00Z'));
    authService = new AuthService(pool, clock);
    studentService = new StudentService(pool, clock, authService);
    portalService = new FamilyPortalService(pool, clock, authService);

    schoolId = randomUUID();
    const adminEmail = `admin-por04-${randomUUID()}@colegio.edu.pe`;
    const guardian1Email = `papa-por04-${randomUUID()}@gmail.com`;
    const guardian2Email = `otro-por04-${randomUUID()}@gmail.com`;
    const teacherEmail = `docente-por04-${randomUUID()}@colegio.edu.pe`;

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Familiar 04', 'America/Lima', 'ACTIVE', 'soporte@portal.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // Limpieza
    await pool.query(`DELETE FROM app.exports WHERE school_id = $1`, [schoolId]).catch(() => {});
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

    // Dos secciones: 1A y 1B
    const sec1ARes = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1A') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1AId = sec1ARes.rows[0].id;

    const sec1BRes = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1B') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1BId = sec1BRes.rows[0].id;

    // Estudiantes
    const st1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR04-01',
      givenNames: 'Mateo',
      familyNames: 'Benitez Castro',
    });
    student1Id = st1.id;

    const st2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR04-02',
      givenNames: 'Alvaro',
      familyNames: 'Navarro Soto',
    });
    student2Id = st2.id;

    // Matrícula histórica de student1:
    // Periodo 1: en 1A del 2026-03-01 al 2026-03-15
    // Periodo 2: en 1B del 2026-03-16 en adelante
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, status, valid_from, valid_to)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', '2026-03-15'),
              ($1, $2, $5, $4, 'ACTIVE', '2026-03-16', NULL),
              ($1, $6, $3, $4, 'ACTIVE', '2026-03-01', NULL)`,
      [schoolId, student1Id, section1AId, academicYearId, section1BId, student2Id]
    );

    // Vínculos familiares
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

  async function seedHistoricalData() {
    // 1. Día 2026-03-05 (estaba en 1A): Ingreso 07:45 + Presencia en 1A
    const gd1 = await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-03-05', $2, 'CLOSED') RETURNING id`,
      [schoolId, shiftMananaId]
    );
    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
         time_source, punctuality, justification, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, '2026-03-05T07:45:00Z', '2026-03-05T07:45:00Z',
         'SERVER_OBSERVED', 'ON_TIME', 'NONE', 'QR', $6, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, gd1.rows[0].id, gatePointId, student1Id, teacherAccountId]
    );
    const s1 = await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, closed_by, closed_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-03-05', 'CLOSED', 'NORMAL', 1, $4,
         $4, NOW(), $4, NOW(), NOW(), NOW()
       ) RETURNING id`,
      [randomUUID(), schoolId, section1AId, teacherAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (
         id, school_id, session_id, student_id, school_day, presence, punctuality,
         justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, '2026-03-05', 'PRESENT', 'ON_TIME',
         'NONE', '2026-03-05T08:15:00Z', 'SERVER_OBSERVED', 'QR', $5, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, s1.rows[0].id, student1Id, teacherAccountId]
    );

    // 2. Día 2026-03-18 (tras transferirse a 1B): Ingreso 08:10 + Presencia en 1B
    const gd2 = await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-03-18', $2, 'CLOSED') RETURNING id`,
      [schoolId, shiftMananaId]
    );
    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
         time_source, punctuality, justification, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, '2026-03-18T08:10:00Z', '2026-03-18T08:10:00Z',
         'SERVER_OBSERVED', 'LATE', 'NONE', 'MANUAL', $6, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, gd2.rows[0].id, gatePointId, student1Id, teacherAccountId]
    );
    const s2 = await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, closed_by, closed_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-03-18', 'CLOSED', 'NORMAL', 1, $4,
         $4, NOW(), $4, NOW(), NOW(), NOW()
       ) RETURNING id`,
      [randomUUID(), schoolId, section1BId, teacherAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (
         id, school_id, session_id, student_id, school_day, presence, punctuality,
         justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, '2026-03-18', 'PRESENT', 'LATE',
         'NONE', '2026-03-18T08:20:00Z', 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, s2.rows[0].id, student1Id, teacherAccountId]
    );
  }

  // --- ESCENARIOS POSITIVOS (TC-POR-04-P) ---

  it('TC-POR-04-P-01: Apoderado consulta historial paginado con filtros y obtiene registros limpios', async () => {
    await seedHistoricalData();

    const history = await portalService.getFamilyHistory(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
      limit: 10,
    });

    expect(history).toBeDefined();
    expect(history.studentId).toBe(student1Id);
    expect(history.items.length).toBeGreaterThanOrEqual(2);
    expect(history.totalCount).toBeGreaterThanOrEqual(2);
  });

  it('TC-POR-04-P-02: Invariante positivo: Cambio de sección conserva información histórica correcta (S11)', async () => {
    await seedHistoricalData();

    const history = await portalService.getFamilyHistory(guardian1AccountId, schoolId, student1Id, {
      month: '2026-03',
    });

    // En 2026-03-05 el alumno estaba en sección 1A
    const itemDay5 = history.items.find((i) => i.schoolDay === '2026-03-05');
    expect(itemDay5).toBeDefined();
    expect(itemDay5?.sectionId).toBe(section1AId);
    expect(itemDay5?.sectionName).toBe('1A');

    // En 2026-03-18 el alumno fue transferido a sección 1B
    const itemDay18 = history.items.find((i) => i.schoolDay === '2026-03-18');
    expect(itemDay18).toBeDefined();
    expect(itemDay18?.sectionId).toBe(section1BId);
    expect(itemDay18?.sectionName).toBe('1B');
  });

  it('TC-POR-04-P-03: Historial expone ambos controles independientes con puntualidad y estados de cierre', async () => {
    await seedHistoricalData();

    const history = await portalService.getFamilyHistory(guardian1AccountId, schoolId, student1Id, {
      startDate: '2026-03-05',
      endDate: '2026-03-05',
    });

    const item = history.items[0];
    expect(item.gate?.state).toBe('ENTRY');
    expect(item.gate?.punctuality).toBe('ON_TIME');
    expect(item.classroom?.state).toBe('PRESENT');
    expect(item.classroom?.punctuality).toBe('ON_TIME');
    expect(item.classSessionState).toBe('CLOSED');
  });

  it('TC-POR-04-P-04: Generación y descarga autorizada de constancia individual propia (createExport/downloadExport)', async () => {
    await seedHistoricalData();

    // 1. Crear export
    const receipt = await portalService.createExport(guardian1AccountId, schoolId, student1Id, {
      format: 'CSV',
      startDate: '2026-03-01',
      endDate: '2026-03-25',
    });

    expect(receipt).toBeDefined();
    expect(receipt.exportId).toBeDefined();
    expect(receipt.downloadToken).toBeDefined();
    expect(receipt.format).toBe('CSV');
    expect(receipt.status).toBe('READY');

    // 2. Descargar export con token válido
    const download = await portalService.downloadExport(
      guardian1AccountId,
      schoolId,
      receipt.exportId,
      receipt.downloadToken
    );

    expect(download).toBeDefined();
    expect(download.fileName).toMatch(/\.csv$/i);
    expect(download.mimeType).toBe('text/csv');
    expect(download.fileContent).toContain('EST-POR04-01');
    expect(download.fileContent).toContain('Mateo');
  });

  // --- ESCENARIOS NEGATIVOS (TC-POR-04-N) ---

  it('TC-POR-04-N-01: Invariante negativo obligatorio: Vínculo revocado bloquea nueva descarga aunque export esté preparado (S12)', async () => {
    await seedHistoricalData();

    // 1. Crear export estando vinculado
    const receipt = await portalService.createExport(guardian1AccountId, schoolId, student1Id, {
      format: 'CSV',
    });
    expect(receipt.downloadToken).toBeDefined();

    // 2. Revocar vínculo familiar del apoderado
    await pool.query(
      `UPDATE app.guardian_student_links
       SET status = 'REVOKED', valid_to = '2026-03-10'
       WHERE school_id = $1 AND guardian_id = $2 AND student_id = $3`,
      [schoolId, guardian1Id, student1Id]
    );

    // 3. Intentar descargar la constancia preparada debe ser bloqueado inmediatamente
    await expect(
      portalService.downloadExport(guardian1AccountId, schoolId, receipt.exportId, receipt.downloadToken)
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-POR-04-N-02: Intentar consultar historial o exportar de estudiante ajeno con ID manipulado lanza ForbiddenError', async () => {
    await seedHistoricalData();

    // guardian1 intenta acceder a student2 (hijo de guardian2)
    await expect(
      portalService.getFamilyHistory(guardian1AccountId, schoolId, student2Id)
    ).rejects.toThrow(ForbiddenError);

    await expect(
      portalService.createExport(guardian1AccountId, schoolId, student2Id)
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-POR-04-N-03: Descargar export con token expirado lanza ValidationError', async () => {
    await seedHistoricalData();

    const receipt = await portalService.createExport(guardian1AccountId, schoolId, student1Id, {
      format: 'CSV',
    });

    // Simular vencimiento en DB
    await pool.query(
      `UPDATE app.exports
       SET expires_at = '2026-03-01T00:00:00Z', status = 'EXPIRED'
       WHERE id = $1`,
      [receipt.exportId]
    );

    await expect(
      portalService.downloadExport(guardian1AccountId, schoolId, receipt.exportId, receipt.downloadToken)
    ).rejects.toThrow(ValidationError);
  });

  it('TC-POR-04-N-04: Descargar export con ID inexistente lanza NotFoundError', async () => {
    const fakeExportId = randomUUID();
    await expect(
      portalService.downloadExport(guardian1AccountId, schoolId, fakeExportId, 'some-token')
    ).rejects.toThrow(NotFoundError);
  });

  it('TC-POR-04-N-05: Usuario docente o cuenta inactiva es rechazado con ForbiddenError', async () => {
    await expect(
      portalService.getFamilyHistory(teacherAccountId, schoolId, student1Id)
    ).rejects.toThrow(ForbiddenError);

    await expect(
      portalService.createExport(teacherAccountId, schoolId, student1Id)
    ).rejects.toThrow(ForbiddenError);
  });
});
