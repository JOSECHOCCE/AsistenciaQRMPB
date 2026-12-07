import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ReportService } from '../../src/server/reports/report_service.js';
import {
  calculateClassroomIndicators,
  calculateGateIndicators,
  calculatePunctualityIndicators,
  DEFAULT_REPORT_METHODOLOGY,
} from '../../src/server/reports/indicators.js';
import { ForbiddenError, ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-REP-01: Cálculo de indicadores (RF-REP-01, TC-REP-01-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let reportService: ReportService;

  let schoolId: string;
  let adminAccountId: string;
  let tutorAccountId: string;
  let regularTeacherAccountId: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let shiftMananaId: string;
  let grade1Id: string;
  let section1Id: string;
  let section2Id: string;

  let student1Id: string;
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
    return id;
  }

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-06-15T10:00:00.000Z'));
    authService = new AuthService(pool, clock);
    reportService = new ReportService(pool, clock);

    // 1. Colegio y directivo
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    adminAccountId = await createAccount(
      `admin-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'Pass1234!',
      'ADMIN',
      'Director',
      'Institucional'
    );

    tutorAccountId = await createAccount(
      `tutor-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'Pass1234!',
      'TEACHER',
      'Profesor',
      'Tutor'
    );

    regularTeacherAccountId = await createAccount(
      `teacher-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'Pass1234!',
      'TEACHER',
      'Profesor',
      'Regular'
    );

    // 2. Estructura escolar
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, 'Año Lectivo 2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Primaria', 'PRI') RETURNING id`,
      [schoolId]
    );
    levelPrimariaId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    shiftMananaId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1° Grado') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    grade1Id = gradeRes.rows[0].id;

    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1° Primaria A') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1Id = sec1Res.rows[0].id;

    const sec2Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1° Primaria B') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section2Id = sec2Res.rows[0].id;

    // Asignación de tutor a sección 1
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, status, assigned_by
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', 'ACTIVE', $4)`,
      [schoolId, section1Id, tutorAccountId, adminAccountId]
    );

    // Punto de acceso para puerta
    const gateRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, code, name)
       VALUES ($1, 'PT-01', 'Puerta Principal') RETURNING id`,
      [schoolId]
    );
    gatePointId = gateRes.rows[0].id;

    // Estudiante matriculado en sección 1
    const stuRes = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-001', 'Juanito', 'Pérez', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student1Id = stuRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, academicYearId, student1Id, section1Id]
    );
  });

  // =========================================================================
  // TC-REP-01-P: ESCENARIOS POSITIVOS DE FÓRMULAS Y CÁLCULO NORMATIVO
  // =========================================================================
  describe('TC-REP-01-P: Escenarios positivos de fórmulas e indicadores', () => {
    it('TC-REP-01-P-01: Invariante normativo exacto de aula: P=8, A=2 (1 justificada), Q=1, X=1 produce 80% asistencia y 90.91% cobertura (S1)', () => {
      // Caso normativo exacto estipulado en docs/07 sección 4 y backlog/11_reportes.md:
      // P = 8 (presentes)
      // A = 2 (ausentes: 1 justificada, 1 injustificada)
      // Q = 1 (pendientes/en revisión)
      // X = 1 (exento)
      // Concluidos = P + A = 8 + 2 = 10
      // Tasa asistencia = 100 * 8 / 10 = 80.00%
      // Denominador cobertura = P + A + Q = 8 + 2 + 1 = 11
      // Cobertura = 100 * 10 / 11 = 90.91%
      const res = calculateClassroomIndicators({
        present: 8,
        absentJustified: 1,
        absentUnjustified: 1,
        exempt: 1,
        pending: 1,
        onTime: 7,
        late: 1,
        undetermined: 0,
      });

      expect(res.present).toBe(8);
      expect(res.absent).toBe(2);
      expect(res.absentJustified).toBe(1);
      expect(res.absentUnjustified).toBe(1);
      expect(res.concludedTotal).toBe(10);
      expect(res.exempt).toBe(1);
      expect(res.pending).toBe(1);

      // Verificación matemática estricta:
      expect(res.attendanceRate).toBe(80.0);
      expect(res.coverageRate).toBe(90.91);
      expect(res.punctuality.lateRate).toBe(12.5); // 1 / (7 + 1) * 100
    });

    it('TC-REP-01-P-02: Invariante normativo de puerta: E=10, N=2, Q=1, X=1 produce 83.33% días con ingreso registrado', () => {
      // E = 10 (ingresos registrados)
      // N = 2 (sin ingreso en días concluidos)
      // Q = 1 (jornada en curso / abierta)
      // X = 1 (exención médica/deportiva en puerta)
      // Concluidos = E + N = 10 + 2 = 12
      // Tasa de ingreso = 100 * 10 / 12 = 83.33%
      const res = calculateGateIndicators({
        entries: 10,
        noEntry: 2,
        exempt: 1,
        pending: 1,
        onTime: 9,
        late: 1,
        undetermined: 0,
      });

      expect(res.entries).toBe(10);
      expect(res.noEntry).toBe(2);
      expect(res.concludedTotal).toBe(12);
      expect(res.exempt).toBe(1);
      expect(res.pending).toBe(1);
      expect(res.entryRate).toBe(83.33);
      expect(res.punctuality.lateRate).toBe(10.0); // 1 / (9 + 1) * 100
    });

    it('TC-REP-01-P-03: Puntualidad con registros indeterminados: O=5, T=1, U=2 produce 16.67% de tardanza sobre clasificables (S3)', () => {
      // O = 5 (puntuales)
      // T = 1 (tarde)
      // U = 2 (indeterminados: sin clasificar / null)
      // Clasificables = O + T = 6
      // Tasa de tardanza = 100 * 1 / 6 = 16.67%
      // Invariante: U se expone con transparencia y NUNCA se suma a O (si se sumara a O sería 1/8=12.5%)
      const res = calculatePunctualityIndicators(5, 1, 2);

      expect(res.onTime).toBe(5);
      expect(res.late).toBe(1);
      expect(res.undetermined).toBe(2);
      expect(res.classifiableTotal).toBe(6);
      expect(res.lateRate).toBe(16.67);
    });

    it('TC-REP-01-P-04: Consulta getReportSummary con PostgreSQL real calcula indicadores institucionales exactos', async () => {
      // Crear sesiones de aula simulando el caso normativo P=8, A=2 (1 justificada), Q=1, X=1 para student1
      // Días escolares del 2026-05-01 al 2026-05-12
      const days = [
        '2026-05-01', '2026-05-04', '2026-05-05', '2026-05-06',
        '2026-05-07', '2026-05-08', '2026-05-11', '2026-05-12',
        '2026-05-13', '2026-05-14', '2026-05-15', '2026-05-18'
      ];

      // 8 PRESENTES (días 0..7)
      for (let i = 0; i < 8; i++) {
        const sRes = await pool.query(
          `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_by)
           VALUES ($1, $2, $3, 'CLOSED', $4) RETURNING id`,
          [schoolId, section1Id, days[i], tutorAccountId]
        );
        const sId = sRes.rows[0].id;
        await pool.query(
          `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, status)
           VALUES ($1, $2, $3, $4, 'PRESENT', 'ON_TIME', 'NONE', 'ACTIVE')`,
          [schoolId, sId, student1Id, days[i]]
        );
      }

      // 2 AUSENTES: día 8 justificada, día 9 injustificada
      const s8Res = await pool.query(
        `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_by)
         VALUES ($1, $2, $3, 'CLOSED', $4) RETURNING id`,
        [schoolId, section1Id, days[8], tutorAccountId]
      );
      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, status)
         VALUES ($1, $2, $3, $4, 'ABSENT', 'UNDETERMINED', 'JUSTIFIED', 'ACTIVE')`,
        [schoolId, s8Res.rows[0].id, student1Id, days[8]]
      );

      const s9Res = await pool.query(
        `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_by)
         VALUES ($1, $2, $3, 'CLOSED', $4) RETURNING id`,
        [schoolId, section1Id, days[9], tutorAccountId]
      );
      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, status)
         VALUES ($1, $2, $3, $4, 'ABSENT', 'UNDETERMINED', 'NONE', 'ACTIVE')`,
        [schoolId, s9Res.rows[0].id, student1Id, days[9]]
      );

      // 1 EXENTO: día 10 con exención médica aprobada
      const s10Res = await pool.query(
        `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_by)
         VALUES ($1, $2, $3, 'CLOSED', $4) RETURNING id`,
        [schoolId, section1Id, days[10], tutorAccountId]
      );
      await pool.query(
        `INSERT INTO app.exemptions (school_id, student_id, context, reason, start_date, end_date, status, approved_by)
         VALUES ($1, $2, 'CLASS', 'Exención médica deportiva', $3, $3, 'APPROVED', $4)`,
        [schoolId, student1Id, days[10], adminAccountId]
      );
      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, status)
         VALUES ($1, $2, $3, $4, 'EXEMPT', 'UNDETERMINED', 'NONE', 'ACTIVE')`,
        [schoolId, s10Res.rows[0].id, student1Id, days[10]]
      );

      // 1 PENDIENTE: día 11 con sesión abierta en curso (OPEN)
      await pool.query(
        `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_by)
         VALUES ($1, $2, $3, 'OPEN', $4)`,
        [schoolId, section1Id, days[11], tutorAccountId]
      );

      // Consulta del reporte por el administrador
      const report = await reportService.getReportSummary(schoolId, adminAccountId, {
        from: '2026-05-01',
        to: '2026-05-18',
        sectionId: section1Id,
        studentId: student1Id,
        context: 'CLASSROOM',
      });

      expect(report.schoolId).toBe(schoolId);
      expect(report.period.from).toBe('2026-05-01');
      expect(report.period.to).toBe('2026-05-18');
      expect(report.classroom).not.toBeNull();
      expect(report.classroom!.present).toBe(8);
      expect(report.classroom!.absent).toBe(2);
      expect(report.classroom!.absentJustified).toBe(1);
      expect(report.classroom!.absentUnjustified).toBe(1);
      expect(report.classroom!.concludedTotal).toBe(10);
      expect(report.classroom!.exempt).toBe(1);
      expect(report.classroom!.pending).toBe(1);
      expect(report.classroom!.attendanceRate).toBe(80.0);
      expect(report.classroom!.coverageRate).toBe(90.91);
      expect(report.methodology.classroomFormula).toContain('100 * P / (P + A)');
      expect(report.methodology.justifiedAbsenceRule).toContain('no se descuenta silenciosamente');
    });

    it('TC-REP-01-P-05: Tutor de sección consulta getReportSummary de su sección y obtiene indicadores autorizados', async () => {
      const report = await reportService.getReportSummary(schoolId, tutorAccountId, {
        sectionId: section1Id,
        context: 'BOTH',
      });

      expect(report.schoolId).toBe(schoolId);
      expect(report.scope.sectionId).toBe(section1Id);
      expect(report.classroom).not.toBeNull();
      expect(report.gate).not.toBeNull();
    });
  });

  // =========================================================================
  // TC-REP-01-N: ESCENARIOS NEGATIVOS Y DE FALLO OBLIGATORIO
  // =========================================================================
  describe('TC-REP-01-N: Escenarios negativos y de fallo obligatorio', () => {
    it('TC-REP-01-N-01: Invariante negativo obligatorio: Denominador cero muestra null (N/A) sin división por cero (S2)', () => {
      // 0 presentes y 0 ausentes -> P + A = 0
      const aulaRes = calculateClassroomIndicators({
        present: 0,
        absentJustified: 0,
        absentUnjustified: 0,
        exempt: 2,
        pending: 3,
      });

      expect(aulaRes.concludedTotal).toBe(0);
      expect(aulaRes.attendanceRate).toBeNull(); // N/A
      expect(aulaRes.coverageRate).toBe(0.0); // 0 / (0 + 3) * 100 = 0.0

      // Puntualidad sin registros clasificables (0 puntuales, 0 tardes, 2 indeterminados)
      const puntRes = calculatePunctualityIndicators(0, 0, 2);
      expect(puntRes.classifiableTotal).toBe(0);
      expect(puntRes.lateRate).toBeNull(); // N/A
      expect(puntRes.undetermined).toBe(2);

      // Puerta sin registros concluidos
      const puertaRes = calculateGateIndicators({
        entries: 0,
        noEntry: 0,
        exempt: 1,
        pending: 2,
      });
      expect(puertaRes.concludedTotal).toBe(0);
      expect(puertaRes.entryRate).toBeNull(); // N/A
    });

    it('TC-REP-01-N-02: Invariante negativo obligatorio: Falta justificada NO se descuenta silenciosamente ni infla asistencia (S2)', () => {
      // Si de 10 sesiones hay 8 presentes y 2 ausentes, y una ausencia fue justificada médica o administrativamente,
      // la asistencia sobre concluidos DEBE SER 80.00%, JAMÁS 90.00%.
      const res = calculateClassroomIndicators({
        present: 8,
        absentJustified: 1,
        absentUnjustified: 1,
        exempt: 0,
        pending: 0,
      });

      expect(res.absent).toBe(2);
      expect(res.absentJustified).toBe(1);
      expect(res.concludedTotal).toBe(10);
      expect(res.attendanceRate).toBe(80.0);
      expect(res.attendanceRate).not.toBe(90.0);
    });

    it('TC-REP-01-N-03: Días de fin de semana o feriados no inflan ausencias ni generan registros falsos', async () => {
      // Feriado o domingo no debe alterar el total de concluidos si no hubo sesión
      const report = await reportService.getReportSummary(schoolId, adminAccountId, {
        from: '2026-05-16', // Sábado
        to: '2026-05-17',   // Domingo
        sectionId: section1Id,
        context: 'CLASSROOM',
      });

      expect(report.classroom!.concludedTotal).toBe(0);
      expect(report.classroom!.attendanceRate).toBeNull();
      expect(report.classroom!.absent).toBe(0);
    });

    it('TC-REP-01-N-04: Docente sin rol de tutor recibe ForbiddenError al consultar reportes', async () => {
      await expect(
        reportService.getReportSummary(schoolId, regularTeacherAccountId, {
          sectionId: section1Id,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-REP-01-N-05: Tutor intentando consultar una sección ajena recibe ForbiddenError', async () => {
      // tutorAccountId solo es tutor de section1Id, intentar consultar section2Id debe ser rechazado
      await expect(
        reportService.getReportSummary(schoolId, tutorAccountId, {
          sectionId: section2Id,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-REP-01-N-06: Rango de fechas con from > to es rechazado con ValidationError', async () => {
      await expect(
        reportService.getReportSummary(schoolId, adminAccountId, {
          from: '2026-06-20',
          to: '2026-06-10',
        })
      ).rejects.toThrow(ValidationError);
    });
  });
});
