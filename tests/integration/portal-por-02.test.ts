import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { FamilyPortalService } from '../../src/server/families/family_portal_service.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-POR-02: Resumen familiar separado (RF-POR-02, TC-POR-02-P/N)', () => {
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

  let student1Id: string; // Hijo 1 de guardian1
  let student2Id: string; // Hijo 2 de guardian1
  let student3Id: string; // Hijo de guardian2 (ajeno a guardian1)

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
    clock = new ControlledTestClock(new Date('2026-03-20T08:00:00Z'));
    authService = new AuthService(pool, clock);
    studentService = new StudentService(pool, clock, authService);
    portalService = new FamilyPortalService(pool, clock, authService);

    // 1. Institución única
    schoolId = randomUUID();
    const adminEmail = `admin-por02-${randomUUID()}@colegio.edu.pe`;
    const guardian1Email = `papa-por02-${randomUUID()}@gmail.com`;
    const guardian2Email = `otro-por02-${randomUUID()}@gmail.com`;
    const teacherEmail = `docente-por02-${randomUUID()}@colegio.edu.pe`;

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Familiar 02', 'America/Lima', 'ACTIVE', 'soporte@portal.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de datos en cascada para aislamiento estricto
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

    // 5. Estructura escolar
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

    // 6. Estudiantes: student1 de guardian1; student3 de guardian2
    const st1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR02-01',
      givenNames: 'Mateo',
      familyNames: 'Benitez Castro',
    });
    student1Id = st1.id;

    const st2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR02-02',
      givenNames: 'Sofia',
      familyNames: 'Benitez Castro',
    });
    student2Id = st2.id;

    const st3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-POR02-03',
      givenNames: 'Alvaro',
      familyNames: 'Navarro Soto',
    });
    student3Id = st3.id;

    // Matricular a student1 y student2 en 1A desde el 2026-03-01
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, status, valid_from)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01'),
              ($1, $5, $3, $4, 'ACTIVE', '2026-03-01'),
              ($1, $6, $3, $4, 'ACTIVE', '2026-03-01')`,
      [schoolId, student1Id, section1Id, academicYearId, student2Id, student3Id]
    );

    // Vínculos familiares
    await pool.query(
      `INSERT INTO app.guardian_student_links (
         school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by
       ) VALUES
       ($1, $2, $3, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $6),
       ($1, $2, $4, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $6),
       ($1, $5, $7, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $6)`,
      [schoolId, guardian1Id, student1Id, student2Id, guardian2Id, adminAccountId, student3Id]
    );

    // Gate Point
    const gpRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, name, code, active)
       VALUES ($1, 'Puerta Principal', 'PTA-PRIN', TRUE)
       ON CONFLICT (school_id, code) DO UPDATE SET active = TRUE
       RETURNING id`,
      [schoolId]
    );
    gatePointId = gpRes.rows[0].id;
  });

    async function seedNormativeHistoricalData() {
    const days = [
      '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06',
      '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13',
      '2026-03-16', '2026-03-17'
    ];

    // Exención formal en el día 2026-03-16 para ambos contextos
    await pool.query(
      `INSERT INTO app.exemptions (
         school_id, student_id, context, status, start_date, end_date, reason, approved_by, version, created_at, updated_at
       ) VALUES ($1, $2, 'ALL', 'APPROVED', '2026-03-16', '2026-03-16', 'Permiso médico', $3, 1, NOW(), NOW())`,
      [schoolId, student1Id, adminAccountId]
    );

    for (let i = 0; i < days.length; i++) {
      const day = days[i];
      const isExemptDay = day === '2026-03-16';
      const isPendingDay = day === '2026-03-17'; // Sesión en curso OPEN
      const isClosedDay = !isPendingDay;

      // Crear Gate Day
      const gdRes = await pool.query(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [schoolId, day, shiftMananaId, isClosedDay ? 'CLOSED' : 'OPEN']
      );
      const gdId = gdRes.rows[0].id;

      // Crear Sesión de Aula
      const sRes = await pool.query(
        `INSERT INTO app.class_sessions (
           id, school_id, section_id, school_day, state, quality_status, version, owner_id,
           opened_by, opened_at, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, 'NORMAL', 1, $6,
           $6, NOW(), NOW(), NOW()
         ) RETURNING id`,
        [randomUUID(), schoolId, section1Id, day, isClosedDay ? 'CLOSED' : 'OPEN', teacherAccountId]
      );
      const sId = sRes.rows[0].id;

      await pool.query(
        `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot, exempt, version)
         VALUES ($1, $2, $3, '{"code":"EST-POR02-01"}'::jsonb, $4, 1)`,
        [sId, schoolId, student1Id, isExemptDay]
      );

      // Control Puerta:
      // i < 8: ingreso registrado (i < 7 ON_TIME, i=7 LATE)
      if (i < 8) {
        const punct = i === 7 ? 'LATE' : 'ON_TIME';
        await pool.query(
          `INSERT INTO app.gate_entries (
             id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
             time_source, punctuality, justification, method, actor_id, status, version, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, NOW(), NOW(),
             'SERVER_OBSERVED', $6, 'NONE', 'QR', $7, 'ACTIVE', 1, NOW(), NOW()
           )`,
          [randomUUID(), schoolId, gdId, gatePointId, student1Id, punct, teacherAccountId]
        );
      }

      // Control Aula:
      // i < 8: PRESENT (i < 6 ON_TIME, i=6,7 LATE)
      // i = 8: ABSENT JUSTIFIED
      // i = 9: ABSENT UNJUSTIFIED
      // i = 10 (2026-03-16): EXEMPT
      // i = 11 (2026-03-17): PENDING (sin registrar aún en sesión OPEN)
      if (i < 8) {
        const punct = i >= 6 ? 'LATE' : 'ON_TIME';
        await pool.query(
          `INSERT INTO app.class_results (
             id, school_id, session_id, student_id, school_day, presence, punctuality,
             justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, 'PRESENT', $6,
             'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $7, 'ACTIVE', 1, NOW(), NOW()
           )`,
          [randomUUID(), schoolId, sId, student1Id, day, punct, teacherAccountId]
        );
      } else if (i === 8) {
        await pool.query(
          `INSERT INTO app.class_results (
             id, school_id, session_id, student_id, school_day, presence, punctuality,
             justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, 'ABSENT', 'UNDETERMINED',
             'JUSTIFIED', NOW(), 'SERVER_OBSERVED', 'MANUAL', $6, 'ACTIVE', 1, NOW(), NOW()
           )`,
          [randomUUID(), schoolId, sId, student1Id, day, teacherAccountId]
        );
      } else if (i === 9) {
        await pool.query(
          `INSERT INTO app.class_results (
             id, school_id, session_id, student_id, school_day, presence, punctuality,
             justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, 'ABSENT', 'UNDETERMINED',
             'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $6, 'ACTIVE', 1, NOW(), NOW()
           )`,
          [randomUUID(), schoolId, sId, student1Id, day, teacherAccountId]
        );
      }
    }
  }

  describe('TC-POR-02-P: Escenarios positivos de resumen familiar por contexto', () => {
    it('Aceptación positiva 1: Apoderado consulta resumen familiar y obtiene conteos y porcentajes exactos por contexto', async () => {
      await seedNormativeHistoricalData();

      // Consultar resumen como apoderado
      const summary = await portalService.getFamilySummary(guardian1AccountId, schoolId, student1Id, {
        startDate: '2026-03-01',
        endDate: '2026-03-20',
      });

      expect(summary.studentId).toBe(student1Id);
      expect(summary.studentLabel).toBe('Mateo Benitez Castro');
      expect(summary.sectionLabel).toBe('1A');

      // 1. Verificación del Bloque Aula:
      // Concluidos: 8 P + 2 A = 10 sesiones evaluadas
      expect(summary.classroom.totalEvaluatedSessions).toBe(10);
      expect(summary.classroom.present).toBe(8);
      expect(summary.classroom.absent).toBe(2);
      expect(summary.classroom.absentJustified).toBe(1);
      expect(summary.classroom.absentUnjustified).toBe(1);
      expect(summary.classroom.exempt).toBe(1);
      expect(summary.classroom.pending).toBe(1);

      // Tasa asistencia sobre concluidos: 100 * 8 / 10 = 80.00 %
      expect(summary.classroom.attendanceRate).toBe(80);
      // Cobertura: 100 * 10 / (10 + 1) = 90.91 %
      expect(summary.classroom.coverageRate).toBe(90.91);

      // Puntualidad aula: 6 onTime, 2 late, 0 undetermined -> lateRate = 100 * 2 / 8 = 25.00 %
      expect(summary.classroom.punctuality.onTime).toBe(6);
      expect(summary.classroom.punctuality.late).toBe(2);
      expect(summary.classroom.punctuality.lateRate).toBe(25);

      // 2. Verificación del Bloque Puerta:
      // Concluidos: 8 E + 2 N = 10 días lectivos evaluados
      expect(summary.gate.totalEvaluatedDays).toBe(10);
      expect(summary.gate.entries).toBe(8);
      expect(summary.gate.noEntry).toBe(2);
      expect(summary.gate.exempt).toBe(1);
      expect(summary.gate.pending).toBe(1);

      // Tasa días con ingreso registrado: 100 * 8 / 10 = 80.00 %
      expect(summary.gate.entryRate).toBe(80);

      // Puntualidad puerta: 7 onTime, 1 late -> lateRate = 100 * 1 / 8 = 12.50 %
      expect(summary.gate.punctuality.onTime).toBe(7);
      expect(summary.gate.punctuality.late).toBe(1);
      expect(summary.gate.punctuality.lateRate).toBe(12.5);
    });

    it('Aceptación positiva 2: Filtro por rango de fechas delimita el resumen exactamente al período solicitado', async () => {
      await seedNormativeHistoricalData();
      // Consultar un sub-rango específico (ej. los primeros 5 días: 2026-03-02 a 2026-03-06)
      // Debe contener exactamente 5 asistencias presentes
      const summary = await portalService.getFamilySummary(guardian1AccountId, schoolId, student1Id, {
        startDate: '2026-03-02',
        endDate: '2026-03-06',
      });

      expect(summary.classroom.totalEvaluatedSessions).toBe(5);
      expect(summary.classroom.present).toBe(5);
      expect(summary.classroom.absent).toBe(0);
      expect(summary.classroom.attendanceRate).toBe(100);
      expect(summary.classroom.coverageRate).toBe(100);
    });

    it('Aceptación positiva 3: Si no hay sesiones concluidas en el período, retorna tasas null sin error ni división por cero', async () => {
      const summary = await portalService.getFamilySummary(guardian1AccountId, schoolId, student1Id, {
        startDate: '2026-01-01',
        endDate: '2026-01-15',
      });

      expect(summary.classroom.totalEvaluatedSessions).toBe(0);
      expect(summary.classroom.present).toBe(0);
      expect(summary.classroom.absent).toBe(0);
      expect(summary.classroom.attendanceRate).toBeNull();
      expect(summary.classroom.coverageRate).toBeNull();
      expect(summary.gate.entryRate).toBeNull();
    });
  });

  describe('TC-POR-02-N: Escenarios negativos y de fallo obligatorio', () => {
    it('Invariante negativo obligatorio 1: Días futuros, fines de semana y feriados NO inflan ausencias ni faltas', async () => {
      await seedNormativeHistoricalData();
      // El rango consultado abarca fines de semana (07 y 08 de marzo, 14 y 15 de marzo) y días futuros.
      const summary = await portalService.getFamilySummary(guardian1AccountId, schoolId, student1Id, {
        startDate: '2026-03-01',
        endDate: '2026-03-31',
      });

      // Total de ausencias debe permanecer exactamente en 2 (no incluye sábados ni domingos como faltas)
      expect(summary.classroom.absent).toBe(2);
      expect(summary.gate.noEntry).toBe(2);
    });

    it('Invariante negativo obligatorio 2: Exenciones formales no reducen el porcentaje de asistencia de resultados concluidos', async () => {
      await seedNormativeHistoricalData();
      const summary = await portalService.getFamilySummary(guardian1AccountId, schoolId, student1Id, {
        startDate: '2026-03-01',
        endDate: '2026-03-20',
      });

      // La exención X=1 está en summary.classroom.exempt, pero el porcentaje sobre concluidos P/(P+A) = 8/(8+2) = 80%
      expect(summary.classroom.exempt).toBe(1);
      expect(summary.classroom.attendanceRate).toBe(80);
    });

    it('Invariante negativo obligatorio 3: Cambiar ID a un estudiante que no es hijo es rechazado con ForbiddenError', async () => {
      await expect(
        portalService.getFamilySummary(guardian1AccountId, schoolId, student3Id)
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 4: Vínculo familiar revocado elimina acceso al resumen con ForbiddenError', async () => {
      await pool.query(
        `UPDATE app.guardian_student_links
         SET status = 'REVOKED', revocation_reason = 'Orden judicial'
         WHERE school_id = $1 AND guardian_id = $2 AND student_id = $3`,
        [schoolId, guardian1Id, student1Id]
      );

      await expect(
        portalService.getFamilySummary(guardian1AccountId, schoolId, student1Id)
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 5: Parámetros de fecha con formato inválido son rechazados con ValidationError', async () => {
      await expect(
        portalService.getFamilySummary(guardian1AccountId, schoolId, student1Id, {
          startDate: '01/03/2026', // Formato no YYYY-MM-DD
        })
      ).rejects.toThrow(ValidationError);
    });
  });
});
