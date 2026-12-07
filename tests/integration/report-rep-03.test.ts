import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ReportService } from '../../src/server/reports/report_service.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-REP-03: Exportación CSV y neutralización de fórmulas (RF-REP-03, TC-REP-03-P/N)', () => {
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
  let student2Id: string; // En sección 2 (ajena)
  let studentMaliciousId: string; // En sección 1 con campos que intentan inyección de fórmulas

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

    // 3. Estudiantes
    // Alumno 1 en sección 1 con caracteres especiales en español
    const s1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'EST-001', 'José María', 'Ñandú Quispe', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    student1Id = s1Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, academicYearId, student1Id, section1Id]
    );

    // Alumno malicioso en sección 1 con fórmulas CSV en apellido, nombre y código
    const sMalRes = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, $2, $3, $4, 'ACTIVE')
       RETURNING id`,
      [schoolId, '-1337', '+2+5', "=cmd|' /C calc'!A0"]
    );
    studentMaliciousId = sMalRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, academicYearId, studentMaliciousId, section1Id]
    );

    // Alumno 2 en sección 2 (ajeno a tutorAccountId)
    const s2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'EST-002', 'Beatriz', 'Gómez Castro', 'ACTIVE')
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

    // Asistencia de estudiante 1: PRESENT, ON_TIME
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status
       ) VALUES ($1, $2, $3, '2026-06-15', 'PRESENT', 'ON_TIME', 'NONE', 'QR', 'ACTIVE')`,
      [schoolId, sessionId, student1Id]
    );

    // Asistencia de estudiante malicioso: PRESENT, LATE, justificación JUSTIFIED con formula @SUM(...) en notas
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status
       ) VALUES ($1, $2, $3, '2026-06-15', 'PRESENT', 'LATE', 'JUSTIFIED', 'MANUAL', 'ACTIVE')`,
      [schoolId, sessionId, studentMaliciousId]
    );

    // Sesión de aula en sección 2 para estudiante 2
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

  it('TC-REP-03-P-01: Generar y descargar exportación CSV institucional completa (ADMIN, S6)', async () => {
    // 1. Crear exportación institucional
    const receipt = await reportService.createExport(schoolId, adminAccountId, {
      format: 'CSV',
      from: '2026-06-15',
      to: '2026-06-15',
      context: 'BOTH',
    });

    expect(receipt).toBeDefined();
    expect(receipt.exportId).toBeDefined();
    expect(receipt.status).toBe('READY');
    expect(receipt.format).toBe('CSV');
    expect(receipt.downloadToken).toBeDefined();
    expect(receipt.fileName).toMatch(/\.csv$/);

    // 2. Descargar exportación
    const download = await reportService.downloadExport(
      schoolId,
      adminAccountId,
      receipt.downloadToken,
      receipt.exportId
    );

    expect(download).toBeDefined();
    expect(download.mimeType).toBe('text/csv; charset=utf-8');
    expect(download.fileName).toBe(receipt.fileName);

    // S6: CSV conserva caracteres UTF-8 (BOM, tildes, eñes)
    expect(download.fileContent.charCodeAt(0)).toBe(0xfeff); // BOM UTF-8
    expect(download.fileContent).toContain('José María');
    expect(download.fileContent).toContain('Ñandú Quispe');
    expect(download.fileContent).toContain('1° Primaria A');

    // Metadatos de contexto presentes en el CSV
    expect(download.fileContent).toContain('# REPORTE DE ASISTENCIA ESCOLAR');
    expect(download.fileContent).toContain('2026-06-15');
    expect(download.fileContent).toContain('Colegio República del Perú');
  });

  it('TC-REP-03-P-02: Tutor exporta únicamente su sección asignada en CSV (S6)', async () => {
    // El tutor no especifica sección en el query: se debe acotar automáticamente a su sección asignada (sección 1)
    const receipt = await reportService.createExport(schoolId, tutorAccountId, {
      format: 'CSV',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    const download = await reportService.downloadExport(
      schoolId,
      tutorAccountId,
      receipt.downloadToken,
      receipt.exportId
    );

    // Debe contener a los estudiantes de la sección 1
    expect(download.fileContent).toContain('José María');
    // NO debe contener a los estudiantes de la sección 2 (ajena)
    expect(download.fileContent).not.toContain('Beatriz');
    expect(download.fileContent).not.toContain('Gómez Castro');
  });

  it('TC-REP-03-N-01: Neutralización estricta de inyección de fórmulas CSV (S7, invariante de seguridad)', async () => {
    // Generar exportación con el alumno que tiene fórmulas en sus datos
    const receipt = await reportService.createExport(schoolId, adminAccountId, {
      format: 'CSV',
      from: '2026-06-15',
      to: '2026-06-15',
      sectionId: section1Id,
    });

    const download = await reportService.downloadExport(
      schoolId,
      adminAccountId,
      receipt.downloadToken,
      receipt.exportId
    );

    const csvLines = download.fileContent.split('\r\n');

    // S7: Ninguna celda con fórmula (=, +, -, @) debe ser ejecutable
    // Las celdas maliciosas deben estar neutralizadas anteponiendo la comilla simple `'`
    // Ejemplo: "=cmd|' /C calc'!A0" -> "'=cmd|' /C calc'!A0"
    // Ejemplo: "+2+5" -> "'+2+5"
    // Ejemplo: "-1337" -> "'-1337"

    expect(download.fileContent).toContain("'=cmd|' /C calc'!A0");
    expect(download.fileContent).toContain("'+2+5");
    expect(download.fileContent).toContain("'-1337");

    // Verificar línea por línea que ninguna celda comience con fórmulas ejecutables
    for (const line of csvLines) {
      if (line.startsWith('#') || line.trim().length === 0) continue;
      // Descomponer celdas respetando comillas
      const cells = line.split(',');
      for (const cell of cells) {
        const cleanCell = cell.replace(/^"/, '').replace(/"$/, '');
        // Si no está vacía, no debe comenzar con caracter de fórmula sin neutralizar
        if (cleanCell.length > 0) {
          expect(cleanCell.startsWith('=')).toBe(false);
          expect(cleanCell.startsWith('+')).toBe(false);
          expect(cleanCell.startsWith('-')).toBe(false);
          expect(cleanCell.startsWith('@')).toBe(false);
        }
      }
    }
  });

  it('TC-REP-03-N-02: Tutor intentando exportar sección ajena es rechazado con ForbiddenError (S5)', async () => {
    await expect(
      reportService.createExport(schoolId, tutorAccountId, {
        format: 'CSV',
        from: '2026-06-15',
        to: '2026-06-15',
        sectionId: section2Id, // Sección ajena
      })
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-REP-03-N-03: Tutor intentando exportar alumno de sección ajena es rechazado con ForbiddenError (S5)', async () => {
    await expect(
      reportService.createExport(schoolId, tutorAccountId, {
        format: 'CSV',
        from: '2026-06-15',
        to: '2026-06-15',
        studentId: student2Id, // Alumno de sección ajena
      })
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-REP-03-N-04: Descargar con token inexistente lanza NotFoundError', async () => {
    await expect(
      reportService.downloadExport(
        schoolId,
        adminAccountId,
        'token-falso-inexistente-1234567890'
      )
    ).rejects.toThrow(NotFoundError);
  });

  it('TC-REP-03-N-05: Descargar con enlace expirado (> 24h) lanza ValidationError', async () => {
    const receipt = await reportService.createExport(schoolId, adminAccountId, {
      format: 'CSV',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    // Avanzar reloj 25 horas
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

  it('TC-REP-03-N-06: Tutor con asignación revocada entre creación y descarga es bloqueado con ForbiddenError', async () => {
    // 1. Crear exportación válida siendo tutor activo
    const receipt = await reportService.createExport(schoolId, tutorAccountId, {
      format: 'CSV',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    // 2. Administrador revoca asignación de tutoría
    await pool.query(
      `UPDATE app.section_staff_assignments
       SET status = 'REVOKED'
       WHERE school_id = $1 AND account_id = $2`,
      [schoolId, tutorAccountId]
    );

    // 3. Tutor intenta descargar el archivo generado
    await expect(
      reportService.downloadExport(
        schoolId,
        tutorAccountId,
        receipt.downloadToken,
        receipt.exportId
      )
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-REP-03-P-03: Consulta de metadatos de exportación con getExport', async () => {
    const receipt = await reportService.createExport(schoolId, tutorAccountId, {
      format: 'CSV',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    const meta = await reportService.getExport(schoolId, tutorAccountId, receipt.exportId);

    expect(meta).toBeDefined();
    expect(meta.exportId).toBe(receipt.exportId);
    expect(meta.fileName).toBe(receipt.fileName);
    expect(meta.format).toBe('CSV');
    expect(meta.status).toBe('READY');
  });

  it('TC-REP-03-N-07: Usuario ajeno intentando consultar o descargar exportación recibe ForbiddenError', async () => {
    const receipt = await reportService.createExport(schoolId, tutorAccountId, {
      format: 'CSV',
      from: '2026-06-15',
      to: '2026-06-15',
    });

    // Docente sin tutoría ni relación con la exportación
    await expect(
      reportService.getExport(schoolId, regularTeacherAccountId, receipt.exportId)
    ).rejects.toThrow(ForbiddenError);

    await expect(
      reportService.downloadExport(
        schoolId,
        regularTeacherAccountId,
        receipt.downloadToken,
        receipt.exportId
      )
    ).rejects.toThrow(ForbiddenError);
  });

  it('TC-REP-03-P-04: 0 resultados produce CSV con encabezados y contexto preservado sin error', async () => {
    // Exportación para un rango sin asistencias
    const receipt = await reportService.createExport(schoolId, adminAccountId, {
      format: 'CSV',
      from: '2026-01-01',
      to: '2026-01-02',
    });

    const download = await reportService.downloadExport(
      schoolId,
      adminAccountId,
      receipt.downloadToken,
      receipt.exportId
    );

    expect(download.fileContent).toContain('# REPORTE DE ASISTENCIA ESCOLAR');
    expect(download.fileContent).toContain('# Total registros: 0');
    expect(download.fileContent).toContain('Fecha,Código Alumno,Apellidos,Nombres,Estudiante');
  });
});
