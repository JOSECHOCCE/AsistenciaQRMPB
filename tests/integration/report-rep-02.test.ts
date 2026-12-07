import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ReportService } from '../../src/server/reports/report_service.js';
import { ForbiddenError, ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-REP-02: Reportes autorizados (RF-REP-02, TC-REP-02-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let reportService: ReportService;

  let schoolId: string;
  let adminAccountId: string;
  let tutorAccountId: string;
  let otherTutorAccountId: string;
  let regularTeacherAccountId: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let shiftMananaId: string;
  let grade1Id: string;
  let section1Id: string; // Sección del tutor
  let section2Id: string; // Sección ajena al tutor

  let student1Id: string; // Matriculado en section1
  let student2Id: string; // Matriculado en section2 (ajeno a tutor)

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

    // 1. Colegio y usuarios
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
      `tutor1-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'Pass1234!',
      'TEACHER',
      'Profesor',
      'TutorUno'
    );

    otherTutorAccountId = await createAccount(
      `tutor2-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'Pass1234!',
      'TEACHER',
      'Profesor',
      'TutorDos'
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

    // Asignación: tutorAccountId es tutor de section1Id
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, status, assigned_by
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', 'ACTIVE', $4)`,
      [schoolId, section1Id, tutorAccountId, adminAccountId]
    );

    // Asignación: otherTutorAccountId es tutor de section2Id
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, status, assigned_by
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', 'ACTIVE', $4)`,
      [schoolId, section2Id, otherTutorAccountId, adminAccountId]
    );

    // Estudiantes
    const stu1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-001', 'Juanito', 'Pérez', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student1Id = stu1Res.rows[0].id;

    const stu2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-002', 'Pepito', 'Gómez', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student2Id = stu2Res.rows[0].id;

    // Matrículas
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, academicYearId, student1Id, section1Id]
    );

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, academicYearId, student2Id, section2Id]
    );

    // Crear sesión y resultados de aula para section1 y student1
    const s1Res = await pool.query(
      `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_by, closed_by)
       VALUES ($1, $2, '2026-05-10', 'CLOSED', $3, $3) RETURNING id`,
      [schoolId, section1Id, tutorAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status)
       VALUES ($1, $2, $3, '2026-05-10', 'PRESENT', 'ON_TIME', 'NONE', 'QR', 'ACTIVE')`,
      [schoolId, s1Res.rows[0].id, student1Id]
    );

    // Crear sesión y resultados de aula para section2 y student2
    const s2Res = await pool.query(
      `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, opened_by, closed_by)
       VALUES ($1, $2, '2026-05-10', 'CLOSED', $3, $3) RETURNING id`,
      [schoolId, section2Id, otherTutorAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status)
       VALUES ($1, $2, $3, '2026-05-10', 'ABSENT', 'UNDETERMINED', 'NONE', 'MANUAL', 'ACTIVE')`,
      [schoolId, s2Res.rows[0].id, student2Id]
    );
  });

  // =========================================================================
  // TC-REP-02-P: ESCENARIOS POSITIVOS DE REPORTES AUTORIZADOS
  // =========================================================================
  describe('TC-REP-02-P: Escenarios positivos de reportes autorizados', () => {
    it('TC-REP-02-P-01: Invariante positivo: Tutor consulta getReportSummary sin filtro de sección y su alcance se acota solo a su sección asignada (S4)', async () => {
      // Tutor1 es tutor de section1Id, no de section2Id.
      // Cuando no envía sectionId, el backend DEBE acotar automáticamente a section1Id (1 estudiante presente, 0 ausentes).
      // Si incluyera section2Id, el conteo total de estudiantes sería 2 y habría 1 ausente.
      const report = await reportService.getReportSummary(schoolId, tutorAccountId, {
        from: '2026-05-01',
        to: '2026-05-20',
      });

      expect(report.schoolId).toBe(schoolId);
      expect(report.totalStudents).toBe(1); // Solo student1 de section1
      expect(report.classroom!.present).toBe(1);
      expect(report.classroom!.absent).toBe(0); // El ausente de section2 NO aparece
      expect(report.staffSnapshots).toBeDefined();
      expect(report.staffSnapshots!.length).toBe(1);
      expect(report.staffSnapshots![0].sectionId).toBe(section1Id);
    });

    it('TC-REP-02-P-02: Tutor consulta getReportDetail de su sección y obtiene desglose paginado con snapshots de responsables (S4)', async () => {
      const detail = await reportService.getReportDetail(schoolId, tutorAccountId, {
        sectionId: section1Id,
        from: '2026-05-01',
        to: '2026-05-20',
      });

      expect(detail.items.length).toBe(1);
      const item = detail.items[0];
      expect(item.studentId).toBe(student1Id);
      expect(item.studentCode).toBe('STU-001');
      expect(item.sectionId).toBe(section1Id);
      expect(item.classroom).not.toBeNull();
      expect(item.classroom!.presence).toBe('PRESENT');
      expect(item.classroom!.punctuality).toBe('ON_TIME');
      expect(item.staffSnapshot).toBeDefined();
      expect(item.staffSnapshot!.openedBy).toBe(tutorAccountId);
      expect(item.staffSnapshot!.openedByName).toContain('TutorUno');
    });

    it('TC-REP-02-P-03: Administrador consulta getReportDetail institucional y obtiene datos de todas las secciones', async () => {
      const detail = await reportService.getReportDetail(schoolId, adminAccountId, {
        from: '2026-05-01',
        to: '2026-05-20',
      });

      expect(detail.items.length).toBe(2); // student1 de section1 y student2 de section2
      const sectionIds = detail.items.map((i) => i.sectionId);
      expect(sectionIds).toContain(section1Id);
      expect(sectionIds).toContain(section2Id);
    });

    it('TC-REP-02-P-04: Filtrado por estudiante específico dentro de sección autorizada retorna únicamente registros de ese estudiante', async () => {
      const detail = await reportService.getReportDetail(schoolId, tutorAccountId, {
        sectionId: section1Id,
        studentId: student1Id,
      });

      expect(detail.items.length).toBe(1);
      expect(detail.items[0].studentId).toBe(student1Id);
    });
  });

  // =========================================================================
  // TC-REP-02-N: ESCENARIOS NEGATIVOS Y DE FALLO OBLIGATORIO
  // =========================================================================
  describe('TC-REP-02-N: Escenarios negativos y de fallo obligatorio', () => {
    it('TC-REP-02-N-01: Invariante negativo obligatorio: Tutor intentando consultar sección ajena es rechazado con ForbiddenError (S5)', async () => {
      // tutorAccountId solo es tutor de section1, intentar consultar section2 debe fallar
      await expect(
        reportService.getReportDetail(schoolId, tutorAccountId, {
          sectionId: section2Id,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-REP-02-N-02: Invariante negativo obligatorio: Filtro manipulado con studentId ajeno no expande alcance y lanza ForbiddenError (S5)', async () => {
      // student2Id está en section2; tutor1 no tiene tutela sobre él
      await expect(
        reportService.getReportDetail(schoolId, tutorAccountId, {
          studentId: student2Id,
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        reportService.getReportSummary(schoolId, tutorAccountId, {
          studentId: student2Id,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-REP-02-N-03: Tutor con asignación revocada pierde acceso inmediatamente y recibe ForbiddenError (S5)', async () => {
      // Revocar asignación de tutor
      await pool.query(
        `UPDATE app.section_staff_assignments
         SET status = 'REVOKED', revoked_at = NOW(), revoked_reason = 'Fin de designación'
         WHERE school_id = $1 AND account_id = $2`,
        [schoolId, tutorAccountId]
      );

      await expect(
        reportService.getReportSummary(schoolId, tutorAccountId, {})
      ).rejects.toThrow(ForbiddenError);

      await expect(
        reportService.getReportDetail(schoolId, tutorAccountId, {})
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-REP-02-N-04: Docente sin rol de tutor recibe ForbiddenError al consultar getReportDetail', async () => {
      await expect(
        reportService.getReportDetail(schoolId, regularTeacherAccountId, {})
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-REP-02-N-05: Parámetros de fecha con from > to lanzan ValidationError', async () => {
      await expect(
        reportService.getReportDetail(schoolId, adminAccountId, {
          from: '2026-06-25',
          to: '2026-06-10',
        })
      ).rejects.toThrow(ValidationError);
    });
  });
});
