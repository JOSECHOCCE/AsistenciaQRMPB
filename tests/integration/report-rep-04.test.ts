import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ReportService } from '../../src/server/reports/report_service.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-REP-04: Exportación PDF y privacidad de descarga (RF-REP-04, TC-REP-04-P/N)', () => {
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
  let section1Id: string; // Sección asignada al tutor
  let section2Id: string; // Sección ajena al tutor

  let student1Id: string; // En sección 1
  let student2Id: string; // En sección 2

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
      `tutor-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'Pass1234!',
      'TEACHER',
      'Profesor',
      'Tutor Sección 1'
    );

    otherTutorAccountId = await createAccount(
      `othertutor-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'Pass1234!',
      'TEACHER',
      'Profesor',
      'Tutor Sección 2'
    );

    regularTeacherAccountId = await createAccount(
      `docente-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'Pass1234!',
      'TEACHER',
      'Docente',
      'Sin Tutoría'
    );

    // 2. Estructura académica
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, 'Año 2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Primaria', 'PRI')
       RETURNING id`,
      [schoolId]
    );
    levelPrimariaId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana')
       RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    shiftMananaId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1° Grado')
       RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    grade1Id = gradeRes.rows[0].id;

    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1° Primaria A')
       RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1Id = sec1Res.rows[0].id;

    const sec2Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1° Primaria B')
       RETURNING id`,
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

    // Asignación de otro tutor a sección 2
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, valid_from, status, assigned_by
       ) VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', 'ACTIVE', $4)`,
      [schoolId, section2Id, otherTutorAccountId, adminAccountId]
    );

    // 3. Estudiantes
    const s1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'EST-001', 'José María', 'Arguedas', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    student1Id = s1Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, academicYearId, student1Id, section1Id]
    );

    const s2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'EST-002', 'César', 'Vallejo', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    student2Id = s2Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, academicYearId, student2Id, section2Id]
    );

    // 4. Sesión de aula y registros
    const sessionRes = await pool.query(
      `INSERT INTO app.class_sessions (
         school_id, section_id, school_day, state, opened_by, closed_by
       ) VALUES ($1, $2, '2026-06-15', 'CLOSED', $3, $3)
       RETURNING id`,
      [schoolId, section1Id, tutorAccountId]
    );
    const sessionId = sessionRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status
       ) VALUES ($1, $2, $3, '2026-06-15', 'PRESENT', 'ON_TIME', 'NONE', 'QR', 'ACTIVE')`,
      [schoolId, sessionId, student1Id]
    );

    const session2Res = await pool.query(
      `INSERT INTO app.class_sessions (
         school_id, section_id, school_day, state, opened_by, closed_by
       ) VALUES ($1, $2, '2026-06-15', 'CLOSED', $3, $3)
       RETURNING id`,
      [schoolId, section2Id, otherTutorAccountId]
    );
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status
       ) VALUES ($1, $2, $3, '2026-06-15', 'ABSENT', 'UNDETERMINED', 'NONE', 'MANUAL', 'ACTIVE')`,
      [schoolId, session2Res.rows[0].id, student2Id]
    );
  });

  it('TC-REP-04-P-01: Generar y descargar reporte PDF institucional completo (ADMIN, S8)', async () => {
    // 1. Crear exportación institucional en PDF
    const receipt = await reportService.createExport(schoolId, adminAccountId, {
      format: 'PDF',
      from: '2026-06-15',
      to: '2026-06-15',
      context: 'BOTH',
    });

    expect(receipt).toBeDefined();
    expect(receipt.exportId).toBeDefined();
    expect(receipt.status).toBe('READY');
    expect(receipt.format).toBe('PDF');
    expect(receipt.downloadToken).toBeDefined();
    expect(receipt.fileName).toMatch(/\.pdf$/);

    // 2. Descargar PDF
    const download = await reportService.downloadExport(
      schoolId,
      adminAccountId,
      receipt.downloadToken,
      receipt.exportId
    );

    expect(download).toBeDefined();
    expect(download.mimeType).toBe('application/pdf');
    expect(download.fileName).toBe(receipt.fileName);

    // S8: PDF legible declara filtros/fecha y funciona independientemente del CSV
    expect(download.fileContent.startsWith('%PDF-1.4')).toBe(true);
    expect(download.fileContent).toContain('REPORTE INSTITUCIONAL DE ASISTENCIA ESCOLAR');
    expect(download.fileContent).toContain('Colegio República del Perú');
    expect(download.fileContent).toContain('Período: 2026-06-15 a 2026-06-15');
    expect(download.fileContent).toContain('Director Institucional');
    expect(download.fileContent).toContain('José María Arguedas');
    expect(download.fileContent).toContain('César Vallejo');
    expect(download.fileContent).toContain('%%EOF');
  });

  it('TC-REP-04-P-02: Tutor exporta en PDF únicamente su sección asignada (S8)', async () => {
    const receipt = await reportService.createExport(schoolId, tutorAccountId, {
      format: 'PDF',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    const download = await reportService.downloadExport(
      schoolId,
      tutorAccountId,
      receipt.downloadToken,
      receipt.exportId
    );

    // Contiene a su alumno de sección 1
    expect(download.fileContent).toContain('José María Arguedas');
    // NO contiene a alumnos de sección 2 (ajena)
    expect(download.fileContent).not.toContain('César Vallejo');
  });

  it('TC-REP-04-P-03: 0 resultados produce PDF legible declarando filtros y 0 registros sin error (S8)', async () => {
    const receipt = await reportService.createExport(schoolId, adminAccountId, {
      format: 'PDF',
      from: '2026-01-01',
      to: '2026-01-02',
    });

    const download = await reportService.downloadExport(
      schoolId,
      adminAccountId,
      receipt.downloadToken,
      receipt.exportId
    );

    expect(download.fileContent.startsWith('%PDF-1.4')).toBe(true);
    expect(download.fileContent).toContain('Período: 2026-01-01 a 2026-01-02');
    expect(download.fileContent).toContain('Total registros: 0');
    expect(download.fileContent).toContain('%%EOF');
  });

  it('TC-REP-04-N-01: Job o URL ajena con token manipulado no permite descargar datos privados (S9, invariante obligatorio)', async () => {
    const receipt = await reportService.createExport(schoolId, tutorAccountId, {
      format: 'PDF',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    // 1. Token manipulado o inexistente
    await expect(
      reportService.downloadExport(
        schoolId,
        adminAccountId,
        'token-falso-manipulado-9999',
        receipt.exportId
      )
    ).rejects.toThrow(NotFoundError);

    // 2. Token válido pero solicitado por docente ajeno no autorizado (S9)
    await expect(
      reportService.downloadExport(
        schoolId,
        regularTeacherAccountId,
        receipt.downloadToken,
        receipt.exportId
      )
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-REP-04-N-02: Tutor intentando exportar PDF de sección ajena es rechazado con ForbiddenError', async () => {
    await expect(
      reportService.createExport(schoolId, tutorAccountId, {
        format: 'PDF',
        from: '2026-06-15',
        to: '2026-06-15',
        sectionId: section2Id, // Sección ajena
      })
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-REP-04-N-03: Tutor con asignación revocada entre creación y descarga es bloqueado con ForbiddenError (S9)', async () => {
    const receipt = await reportService.createExport(schoolId, tutorAccountId, {
      format: 'PDF',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    // Administrador revoca tutoría
    await pool.query(
      `UPDATE app.section_staff_assignments
       SET status = 'REVOKED'
       WHERE school_id = $1 AND account_id = $2`,
      [schoolId, tutorAccountId]
    );

    await expect(
      reportService.downloadExport(
        schoolId,
        tutorAccountId,
        receipt.downloadToken,
        receipt.exportId
      )
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-REP-04-N-04: Descargar PDF con enlace expirado (> 24h) lanza ValidationError', async () => {
    const receipt = await reportService.createExport(schoolId, adminAccountId, {
      format: 'PDF',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    clock.advance(25 * 60 * 60 * 1000);

    await expect(
      reportService.downloadExport(
        schoolId,
        adminAccountId,
        receipt.downloadToken,
        receipt.exportId
      )
    ).rejects.toThrow(ValidationError);
  });

  it('TC-REP-04-N-05: Descarga de exportación con estado PENDING o FAILED lanza ValidationError', async () => {
    const receipt = await reportService.createExport(schoolId, adminAccountId, {
      format: 'PDF',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    // Simular que el job aún está procesando (PENDING)
    await pool.query(
      `UPDATE app.exports SET status = 'PENDING' WHERE id = $1`,
      [receipt.exportId]
    );

    await expect(
      reportService.downloadExport(
        schoolId,
        adminAccountId,
        receipt.downloadToken,
        receipt.exportId
      )
    ).rejects.toThrow(ValidationError);

    // Simular que el job falló (FAILED)
    await pool.query(
      `UPDATE app.exports SET status = 'FAILED' WHERE id = $1`,
      [receipt.exportId]
    );

    await expect(
      reportService.downloadExport(
        schoolId,
        adminAccountId,
        receipt.downloadToken,
        receipt.exportId
      )
    ).rejects.toThrow(ValidationError);
  });

  it('TC-REP-04-N-06: Consulta de metadatos getExport de PDF por usuario ajeno lanza ForbiddenError', async () => {
    const receipt = await reportService.createExport(schoolId, tutorAccountId, {
      format: 'PDF',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    await expect(
      reportService.getExport(schoolId, regularTeacherAccountId, receipt.exportId)
    ).rejects.toThrow(ForbiddenError);
  });
});
