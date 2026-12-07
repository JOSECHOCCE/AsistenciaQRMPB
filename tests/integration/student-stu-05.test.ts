import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { ImportService } from '../../src/server/students/import_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

describe('T-STU-05: Commit de importación masiva (RF-STU-05, TC-STU-05-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let importService: ImportService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000015';
  const otherSchoolId = '00000000-0000-4000-8000-000000000016';

  const adminEmail = 'admin.stu05@colegio.edu.pe';
  const adminPassword = 'AdminPasswordStu05!';
  let adminAccountId: string;

  const teacherEmail = 'docente.stu05@colegio.edu.pe';
  let teacherAccountId: string;

  let existingStudentId: string;
  let academicYearId: string;
  let shiftId: string;
  let section1AId: string;
  let section1BId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    importService = new ImportService(pool, clock, authService);
    gateService = new GateService(pool, clock, authService, structureService);

    // 1. Preparar escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Commit Import Test', 'America/Lima', 'ACTIVE', 'soporte@commit.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Commit Test', 'America/Lima', 'ACTIVE', 'soporte@otrocommit.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpiar datos de importación, padrón y estructura en estas escuelas
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.import_jobs WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const emails = [adminEmail, teacherEmail];
    await pool.query(
      `DELETE FROM app.account_roles WHERE account_id IN (
        SELECT id FROM app.accounts WHERE email = ANY($1)
      )`,
      [emails]
    );
    await pool.query(`DELETE FROM app.accounts WHERE email = ANY($1)`, [emails]);

    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Stu05', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
      [adminAccountId, schoolId]
    );

    const teacherHashed = authService.hashPassword(adminPassword);
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Stu05', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-01-01')`,
      [teacherAccountId, schoolId]
    );

    // 4. Sembrar estructura escolar 2026 y estudiante preexistente
    const year = await structureService.createYear(adminAccountId, schoolId, {
      name: 'Año Lectivo 2026',
      startDate: '2026-03-01',
      endDate: '2026-12-20',
    });
    academicYearId = year.id;
    const level = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'LEVEL',
      name: 'Primaria',
      code: 'PRIMARIA',
    });
    const shift = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SHIFT',
      name: 'Mañana',
      code: 'MANANA',
      levelId: level.id,
    });
    shiftId = shift.id;
    const grade = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'GRADE',
      name: '1.° Grado',
      code: '1G',
      levelId: level.id,
    });
    const sec1A = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SECTION',
      name: '1.° A',
      code: '1A',
      academicYearId,
      gradeId: grade.id,
      shiftId: shift.id,
    });
    section1AId = sec1A.id;
    const sec1B = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SECTION',
      name: '1.° B',
      code: '1B',
      academicYearId,
      gradeId: grade.id,
      shiftId: shift.id,
    });
    section1BId = sec1B.id;

    const existing = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-PRE-01',
      givenNames: 'EstudianteBase',
      familyNames: 'SinteticoPre',
      documentType: 'DNI',
      documentNumber: '71112233',
    });
    existingStudentId = existing.id;
  });

  describe('TC-STU-05-P: Escenario Positivo — Commit atómico, idempotencia y selección explícita', () => {
    it('debe ejecutar commitImport aplicando altas y modificaciones, conservando rechazados e idempotencia total en reintentos', async () => {
      // 1. Preparar CSV con 1 actualización (EST-PRE-01), 2 altas nuevas, y 1 fila inválida (REJECT)
      const csvContent = [
        'student_code,given_names,family_names,document_type,document_number',
        'EST-PRE-01,Mario Alberto,Vargas Llosa Actualizado,DNI,71112233',
        'EST-NEW-01,Rosa,Montero Perez,DNI,82223344',
        'EST-NEW-02,Gabriel,Garcia Marquez,DNI,83334455',
        'X,Invalido,Sin Codigo Suficiente,DNI,99999999', // Debe ser REJECT
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'STUDENTS',
        fileName: 'nomina_alumnos_2026.csv',
        content: csvContent,
      });

      expect(preview.status).toBe('PREVIEWED');
      expect(preview.createdRows).toBe(2);
      expect(preview.updatedRows).toBe(1);
      expect(preview.rejectedRows).toBe(1);

      // 2. Ejecutar commitImport
      const commitResult = await importService.commitImport(adminAccountId, schoolId, {
        jobId: preview.id,
      });

      expect(commitResult.status).toBe('COMMITTED');
      expect(commitResult.createdCount).toBe(2);
      expect(commitResult.updatedCount).toBe(1);
      expect(commitResult.rejectedCount).toBe(1);
      expect(commitResult.skippedCount).toBe(0);

      // 3. Verificar mutación real en app.students
      const rowNew1 = commitResult.rows.find((r) => r.rowKey === 'EST-NEW-01')!;
      expect(rowNew1.status).toBe('COMMITTED');
      const student1 = await studentService.getStudent(adminAccountId, schoolId, rowNew1.studentId!);
      expect(student1.givenNames).toBe('Rosa');
      expect(student1.status).toBe('ACTIVE');
      expect(student1.version).toBe(1);

      const rowNew2 = commitResult.rows.find((r) => r.rowKey === 'EST-NEW-02')!;
      expect(rowNew2.status).toBe('COMMITTED');
      const student2 = await studentService.getStudent(adminAccountId, schoolId, rowNew2.studentId!);
      expect(student2.givenNames).toBe('Gabriel');
      expect(student2.status).toBe('ACTIVE');

      const updatedExisting = await studentService.getStudent(adminAccountId, schoolId, existingStudentId);
      expect(updatedExisting.givenNames).toBe('Mario Alberto');
      expect(updatedExisting.familyNames).toBe('Vargas Llosa Actualizado');
      expect(updatedExisting.version).toBe(2);

      // La fila rechazada no debe existir en app.students
      const rejectedStudent = await pool.query(
        `SELECT id FROM app.students WHERE school_id = $1 AND code = 'X'`,
        [schoolId]
      );
      expect(rejectedStudent.rows.length).toBe(0);

      // 4. Verificar estado del job en app.import_jobs
      const jobInDb = await importService.getImport(adminAccountId, schoolId, preview.id);
      expect(jobInDb.status).toBe('COMMITTED');
      expect(jobInDb.committedAt).not.toBeNull();

      // 5. Verificar auditoría append-only
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events 
         WHERE school_id = $1 AND object_id = $2 AND action = 'IMPORT_COMMITTED'`,
        [schoolId, preview.id]
      );
      expect(auditRes.rows.length).toBe(1);

      // 6. IDEMPOTENCIA: Reintentar el commit debe devolver el mismo informe reproducible sin duplicar alumnos
      const retryResult = await importService.commitImport(adminAccountId, schoolId, {
        jobId: preview.id,
      });

      expect(retryResult.status).toBe('COMMITTED');
      expect(retryResult.createdCount).toBe(2);
      expect(retryResult.updatedCount).toBe(1);
      expect(retryResult.rejectedCount).toBe(1);

      // Comprobar que no hay duplicación en la base de datos
      const allStudents = await pool.query(
        `SELECT COUNT(*) as cnt FROM app.students WHERE school_id = $1`,
        [schoolId]
      );
      expect(Number(allStudents.rows[0].cnt)).toBe(3); // EST-PRE-01, EST-NEW-01, EST-NEW-02
    });

    it('debe permitir selección explícita de filas marcando las no seleccionadas como SKIPPED', async () => {
      const csvContent = [
        'student_code,given_names,family_names',
        'EST-SEL-01,Alumno,Seleccionado Uno',
        'EST-SEL-02,Alumno,Omitido Dos',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'STUDENTS',
        fileName: 'seleccion_parcial.csv',
        content: csvContent,
      });

      // Commit seleccionando solo EST-SEL-01
      const commitResult = await importService.commitImport(adminAccountId, schoolId, {
        jobId: preview.id,
        selectedRowKeys: ['EST-SEL-01'],
      });

      expect(commitResult.createdCount).toBe(1);
      expect(commitResult.skippedCount).toBe(1);

      const rowSel1 = commitResult.rows.find((r) => r.rowKey === 'EST-SEL-01')!;
      expect(rowSel1.status).toBe('COMMITTED');
      const s1 = await studentService.getStudent(adminAccountId, schoolId, rowSel1.studentId!);
      expect(s1.givenNames).toBe('Alumno');

      const skippedStudent = await pool.query(
        `SELECT id FROM app.students WHERE school_id = $1 AND code = 'EST-SEL-02'`,
        [schoolId]
      );
      expect(skippedStudent.rows.length).toBe(0);
    });
  });

  describe('TC-STU-05-N: Escenario Negativo — Concurrencia, roles, estado y aislamiento', () => {
    it('debe detectar desfasaje concurrente si los datos del estudiante cambiaron desde el preview y rechazar con ConflictError', async () => {
      const csvContent = [
        'student_code,given_names,family_names',
        'EST-PRE-01,Mario Modificado,Vargas Llosa',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'STUDENTS',
        fileName: 'concurrencia.csv',
        content: csvContent,
      });

      // Modificación concurrente antes del commit: otro admin altera a EST-PRE-01 incrementando su versión a 2
      await studentService.updateStudent(adminAccountId, schoolId, existingStudentId, {
        expectedVersion: 1,
        givenNames: 'Mario Concurrente',
        reason: 'Actualización concurrente de prueba para verificación',
      });

      // Al intentar hacer commit, la versión del preview (1) ya no coincide con la de la BD (2)
      await expect(
        importService.commitImport(adminAccountId, schoolId, { jobId: preview.id })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar commit con NotFoundError si el job no existe', async () => {
      await expect(
        importService.commitImport(adminAccountId, schoolId, {
          jobId: '00000000-0000-0000-0000-999999999999',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar commit con ValidationError si el job ya está en estado CANCELLED', async () => {
      const csvContent = [
        'student_code,given_names,family_names',
        'EST-CANCEL-01,Alumno,Cancelado',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'STUDENTS',
        fileName: 'para_cancelar.csv',
        content: csvContent,
      });

      await pool.query(`UPDATE app.import_jobs SET status = 'CANCELLED' WHERE id = $1`, [preview.id]);

      await expect(
        importService.commitImport(adminAccountId, schoolId, { jobId: preview.id })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar commit si el job pertenece a otra escuela (aislamiento multitenant)', async () => {
      // Crear cuenta admin para otherSchoolId
      const otherAdminRes = await pool.query(
        `INSERT INTO app.accounts (
          auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
        ) VALUES ('LOCAL', 'admin.other.tenant@colegio.edu.pe', 'admin.other.tenant@colegio.edu.pe', 'Admin', 'Other', TRUE, 1, 'hash')
        ON CONFLICT (email) DO UPDATE SET active = TRUE
        RETURNING id`
      );
      const otherAdminId = otherAdminRes.rows[0].id;
      await pool.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
         VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
        [otherAdminId, otherSchoolId]
      );

      const csvContent = [
        'student_code,given_names,family_names',
        'EST-OTHER-01,Alumno,Otra Escuela',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'STUDENTS',
        fileName: 'otra_escuela.csv',
        content: csvContent,
      });

      // Intento de commit desde otherSchoolId por el admin de otherSchoolId
      await expect(
        importService.commitImport(otherAdminId, otherSchoolId, { jobId: preview.id })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar commit con ForbiddenError si el usuario no tiene rol ADMIN vigente', async () => {
      const csvContent = [
        'student_code,given_names,family_names',
        'EST-PERM-01,Alumno,Permiso',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'STUDENTS',
        fileName: 'permisos.csv',
        content: csvContent,
      });

      await expect(
        importService.commitImport(teacherAccountId, schoolId, { jobId: preview.id })
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe('DEC-19: Confirmación atómica e idempotente del padrón integrado (ROSTER)', () => {
    it('aplica identidad y sección juntos (CREATE, MATCH, DIFF de sección e identidad, REJECT) y conserva ausentes del archivo', async () => {
      // Asignar EST-PRE-01 a 1A y crear EST-KEEP-01 (ausente del archivo) y EST-MATCH-01 (coincidirá)
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: existingStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación inicial 1A antes de cambio de sección',
      });

      const matchStu = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-MATCH-01',
        givenNames: 'EstudianteIgual',
        familyNames: 'SinteticoUno',
        documentNumber: '72000001',
      });
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: matchStu.id,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación inicial 1A para coincidencia exacta',
      });

      const absentStu = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-ABSENT-01',
        givenNames: 'EstudianteAusente',
        familyNames: 'SinteticoConservado',
        documentNumber: '72000002',
      });
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: absentStu.id,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Debe conservarse activo aunque no figure en el archivo',
      });

      // Fijar puerta el 2026-03-20 (anterior a vigencia 2026-04-01) -> debe quedar intacta en 1A
      const priorGate = await gateService.createGateDay(adminAccountId, schoolId, {
        schoolDay: '2026-03-20',
        shiftId,
      });

      const csv = [
        'student_code,given_names,family_names,level,grade,section,document_number',
        'EST-ROSTER-NEW,AlumnoNuevo,SinteticoAlta,Primaria,1G,1A,73000001',
        'EST-MATCH-01,EstudianteIgual,SinteticoUno,Primaria,1G,1A,72000001',
        'EST-PRE-01,EstudianteBaseEdit,SinteticoPre,Primaria,1G,1B,71112233',
        'EST-BAD-SEC,AlumnoErr,SinteticoErr,Primaria,1G,9Z,73000099',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'padron_2026.csv',
        content: csv,
        academicYearId,
        effectiveDate: '2026-04-01',
      });

      expect(preview.createdRows).toBe(1);
      expect(preview.matchedRows).toBe(1);
      expect(preview.diffRows).toBe(1);
      expect(preview.rejectedRows).toBe(1);

      const commit = await importService.commitImport(adminAccountId, schoolId, {
        jobId: preview.id,
      });

      expect(commit.status).toBe('COMMITTED');
      expect(commit.createdCount).toBe(1);
      expect(commit.matchedCount).toBe(1);
      expect(commit.updatedCount).toBe(1);
      expect(commit.rejectedCount).toBe(1);
      expect(commit.skippedCount).toBe(0);

      // 1. Alta nueva tiene alumno + asignación activa en 1A desde 2026-04-01
      const rosterNew = await studentService.listRoster(adminAccountId, schoolId, {
        academicYearId,
        asOfDate: '2026-04-01',
        search: 'EST-ROSTER-NEW',
      });
      expect(rosterNew.items).toHaveLength(1);
      expect(rosterNew.items[0].sectionId).toBe(section1AId);

      // 2. Coincidencia conservó versión y sin duplicar asignación
      const matchAfter = await studentService.getStudent(adminAccountId, schoolId, matchStu.id);
      expect(matchAfter.version).toBe(1);
      const matchEnrs = await pool.query(`SELECT id FROM app.enrollments WHERE school_id = $1 AND student_id = $2`, [schoolId, matchStu.id]);
      expect(matchEnrs.rows).toHaveLength(1);

      // 3. Diferencia (BOTH: nombre + 1A -> 1B) actualizó identidad, cerró 1A el 2026-03-31 como TRANSFERRED y creó 1B ACTIVE desde 2026-04-01
      const preAfter = await studentService.getStudent(adminAccountId, schoolId, existingStudentId);
      expect(preAfter.givenNames).toBe('EstudianteBaseEdit');
      expect(preAfter.version).toBe(2);
      const preEnrs = await pool.query(
        `SELECT section_id, status, valid_from::text AS valid_from, valid_to::text AS valid_to
         FROM app.enrollments WHERE school_id = $1 AND student_id = $2 ORDER BY valid_from ASC`,
        [schoolId, existingStudentId]
      );
      expect(preEnrs.rows).toEqual([
        { section_id: section1AId, status: 'TRANSFERRED', valid_from: '2026-03-01', valid_to: '2026-03-31' },
        { section_id: section1BId, status: 'ACTIVE', valid_from: '2026-04-01', valid_to: null },
      ]);

      // Padrón fijado del 2026-03-20 conserva intacta a EST-PRE-01 en 1A
      const gateRow = await pool.query(
        `SELECT section_id FROM app.gate_expected WHERE gate_day_id = $1 AND student_id = $2`,
        [priorGate.id, existingStudentId]
      );
      expect(gateRow.rows[0].section_id).toBe(section1AId);

      // 4. Estudiante ausente del archivo sigue ACTIVE en 1A
      const absentAfter = await studentService.getStudent(adminAccountId, schoolId, absentStu.id);
      expect(absentAfter.status).toBe('ACTIVE');
      const absentRoster = await studentService.listRoster(adminAccountId, schoolId, {
        academicYearId,
        search: 'EST-ABSENT-01',
      });
      expect(absentRoster.items).toHaveLength(1);

      // 5. Reimportar el mismo padrón (solo válidas) produce 100% MATCH sin duplicar asignaciones
      const reimportPreview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'padron_2026_reimport.csv',
        content: [
          'student_code,given_names,family_names,level,grade,section,document_number',
          'EST-ROSTER-NEW,AlumnoNuevo,SinteticoAlta,Primaria,1G,1A,73000001',
          'EST-MATCH-01,EstudianteIgual,SinteticoUno,Primaria,1G,1A,72000001',
          'EST-PRE-01,EstudianteBaseEdit,SinteticoPre,Primaria,1G,1B,71112233',
        ].join('\n'),
        academicYearId,
        effectiveDate: '2026-04-05',
      });
      expect(reimportPreview.matchedRows).toBe(3);
      expect(reimportPreview.createdRows).toBe(0);
      expect(reimportPreview.diffRows).toBe(0);

      const reimportCommit = await importService.commitImport(adminAccountId, schoolId, { jobId: reimportPreview.id });
      expect(reimportCommit.matchedCount).toBe(3);
      expect(reimportCommit.createdCount).toBe(0);
      expect(reimportCommit.updatedCount).toBe(0);
    });

    it('es idempotente ante doble confirmación concurrente y soporta selección explícita parcial en ROSTER', async () => {
      const csv = [
        'student_code,given_names,family_names,level,grade,section',
        'EST-CONC-01,AlumnoUno,SinteticoConc,Primaria,1G,1A',
        'EST-CONC-02,AlumnoDos,SinteticoConc,Primaria,1G,1B',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'concurrente.csv',
        content: csv,
        academicYearId,
      });

      const [r1, r2] = await Promise.all([
        importService.commitImport(adminAccountId, schoolId, {
          jobId: preview.id,
          selectedRowKeys: ['EST-CONC-01'],
        }),
        importService.commitImport(adminAccountId, schoolId, {
          jobId: preview.id,
          selectedRowKeys: ['EST-CONC-01'],
        }),
      ]);

      expect(r1.status).toBe('COMMITTED');
      expect(r2.status).toBe('COMMITTED');
      expect(r1.createdCount).toBe(1);
      expect(r1.skippedCount).toBe(1);
      expect(r2.createdCount).toBe(1);
      expect(r2.skippedCount).toBe(1);

      const enrs = await pool.query(
        `SELECT s.code FROM app.enrollments e JOIN app.students s ON s.id = e.student_id WHERE e.school_id = $1`,
        [schoolId]
      );
      expect(enrs.rows.map((r) => r.code)).toEqual(['EST-CONC-01']);
    });

    it('bloquea con ConflictError y revierte atómicamente si se fijó un padrón o se cerró el año entre preview y commit', async () => {
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: existingStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación inicial 1A antes de preview',
      });

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'conflicto_post_preview.csv',
        content: [
          'student_code,given_names,family_names,level,grade,section',
          'EST-ROLLBACK-01,AlumnoRollback,SinteticoRb,Primaria,1G,1A',
          'EST-PRE-01,EstudianteBase,SinteticoPre,Primaria,1G,1B',
        ].join('\n'),
        academicYearId,
        effectiveDate: '2026-04-05',
      });

      // Entre preview y commit se fija la puerta el 2026-04-10
      await gateService.createGateDay(adminAccountId, schoolId, {
        schoolDay: '2026-04-10',
        shiftId,
      });

      await expect(
        importService.commitImport(adminAccountId, schoolId, { jobId: preview.id })
      ).rejects.toThrow(ConflictError);

      // Atomicidad: EST-ROLLBACK-01 NO debe haberse creado y el job sigue PREVIEWED
      const rbStu = await pool.query(`SELECT id FROM app.students WHERE school_id = $1 AND code = 'EST-ROLLBACK-01'`, [schoolId]);
      expect(rbStu.rows).toHaveLength(0);
      const jobAfter = await importService.getImport(adminAccountId, schoolId, preview.id);
      expect(jobAfter.status).toBe('PREVIEWED');

      // También debe bloquear si el año lectivo se cerró entre preview y commit
      const previewYear = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'cierre_post_preview.csv',
        content: 'student_code,given_names,family_names,level,grade,section\nEST-YEAR-01,Nombre,Apellido,Primaria,1G,1A',
        academicYearId,
      });
      await pool.query(`UPDATE app.academic_years SET status = 'CLOSED', version = version + 1 WHERE id = $1`, [academicYearId]);

      await expect(
        importService.commitImport(adminAccountId, schoolId, { jobId: previewYear.id })
      ).rejects.toThrow(ConflictError);
    });

    it('conserva document_type existente si el archivo lo omite y rechaza selecciones inválidas o contradictorias en reintento', async () => {
      const ceStu = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-CE-01',
        givenNames: 'EstudianteCE',
        familyNames: 'SinteticoDoc',
        documentType: 'CE',
        documentNumber: '001234567',
      });
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: ceStu.id,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación inicial 1A para verificar conservación de CE',
      });

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'sin_doctype.csv',
        content: [
          'student_code,given_names,family_names,level,grade,section',
          'EST-CE-01,EstudianteCEActualizado,SinteticoDoc,Primaria,1G,1A',
          'EST-BAD-01,Error,Seccion,Primaria,1G,9Z',
        ].join('\n'),
        academicYearId,
      });

      // Selección de fila rechazada o inexistente debe fallar con ValidationError
      await expect(
        importService.commitImport(adminAccountId, schoolId, {
          jobId: preview.id,
          selectedRowKeys: ['EST-BAD-01'],
        })
      ).rejects.toThrow(ValidationError);

      await importService.commitImport(adminAccountId, schoolId, {
        jobId: preview.id,
        selectedRowKeys: ['EST-CE-01'],
      });

      const updated = await studentService.getStudent(adminAccountId, schoolId, ceStu.id);
      expect(updated.givenNames).toBe('EstudianteCEActualizado');
      expect(updated.documentType).toBe('CE');
      expect(updated.documentNumber).toBe('001234567');

      // Reintentar con distinta selección (ej. lote completo en vez de parcial) debe fallar con ConflictError
      await expect(
        importService.commitImport(adminAccountId, schoolId, {
          jobId: preview.id,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('crea automáticamente grados y secciones nuevas normalizadas al confirmar y omite secciones de filas no seleccionadas', async () => {
      const csv = [
        'student_code,given_names,family_names,level,grade,section,shift',
        'EST-AUTO-01,Camila,Torres,Primaria,3ro,A,Mañana',
        'EST-AUTO-02,Diego,Vargas,Prim.,3°,Sección A,AM',
        'EST-AUTO-03,Valeria,Flores,Educ. Primaria,Tercero,3A,',
        'EST-SKIP-01,Omitido,OtroSalon,Primaria,5to,B,Mañana',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'autocreacion_secciones.csv',
        content: csv,
        academicYearId,
      });

      expect(preview.createdRows).toBe(4);
      expect(preview.sectionTotals).toHaveLength(2);
      expect(preview.sectionTotals?.every((s) => s.willCreate)).toBe(true);

      // Confirmar solo las 3 filas de 3.° A (omitir 5.° B)
      const committed = await importService.commitImport(adminAccountId, schoolId, {
        jobId: preview.id,
        selectedRowKeys: ['EST-AUTO-01', 'EST-AUTO-02', 'EST-AUTO-03'],
      });

      expect(committed.status).toBe('COMMITTED');
      expect(committed.createdCount).toBe(3);
      expect(committed.skippedCount).toBe(1);
      expect(committed.createdSectionsCount).toBe(1);

      // Debe existir exactamente 1 sección nueva (3.° A) y NO debe haberse creado 5.° B
      const newSecs = await pool.query(
        `SELECT s.id, s.name, s.code, g.name AS grade_name
         FROM app.sections s
         JOIN app.grades g ON g.id = s.grade_id
         WHERE s.school_id = $1 AND s.academic_year_id = $2
         ORDER BY s.code ASC`,
        [schoolId, academicYearId]
      );
      expect(newSecs.rows.map((r) => r.code)).toEqual(['1A', '1B', '3A']);
      const sec3A = newSecs.rows.find((r) => r.code === '3A')!;
      expect(sec3A.name).toBe('3.° A');
      expect(sec3A.grade_name).toBe('3.° Grado');

      // Los 3 alumnos deben quedar matriculados en la misma sección 3.° A
      const enrRes = await pool.query(
        `SELECT s.code, e.section_id
         FROM app.enrollments e
         JOIN app.students s ON s.id = e.student_id
         WHERE e.school_id = $1 AND s.code LIKE 'EST-AUTO-%'
         ORDER BY s.code ASC`,
        [schoolId]
      );
      expect(enrRes.rows).toHaveLength(3);
      expect(enrRes.rows.every((r) => r.section_id === sec3A.id)).toBe(true);
    });

    it('bloquea con ConflictError y revierte grados/secciones si el turno se desactiva o la sección se crea en otro turno antes de confirmar', async () => {
      const levelRes = await pool.query(`SELECT id FROM app.levels WHERE school_id = $1 AND code = 'PRIMARIA'`, [schoolId]);
      const levelId = levelRes.rows[0].id;
      const tardeShift = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SHIFT',
        name: 'Tarde',
        code: 'TARDE',
        levelId,
      });

      // Caso 1: preview planea 4.° A en Mañana, pero antes de commit alguien crea 4.° A en Tarde
      const prevShiftRace = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'race_turno.csv',
        content: 'student_code,given_names,family_names,level,grade,section,shift\nEST-RACE-SH,Uno,Race,Primaria,4to,A,Mañana',
        academicYearId,
      });
      expect(prevShiftRace.createdRows).toBe(1);

      const g4 = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'GRADE',
        name: '4.° Grado',
        code: '4G',
        levelId,
      });
      await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SECTION',
        name: '4.° A',
        code: '4A',
        academicYearId,
        gradeId: g4.id,
        shiftId: tardeShift.id,
      });

      await expect(
        importService.commitImport(adminAccountId, schoolId, { jobId: prevShiftRace.id })
      ).rejects.toThrow(ConflictError);

      // Caso 2: preview planea 5.° A en Tarde, pero Tarde se desactiva antes de commit -> bloquea y revierte sin crear 5G ni 5A
      const prevDeact = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'deact_turno.csv',
        content: 'student_code,given_names,family_names,level,grade,section,shift\nEST-DEACT-SH,Dos,Deact,Primaria,5to,A,Tarde',
        academicYearId,
      });
      await pool.query(`UPDATE app.shifts SET active = FALSE WHERE id = $1`, [tardeShift.id]);

      await expect(
        importService.commitImport(adminAccountId, schoolId, { jobId: prevDeact.id })
      ).rejects.toThrow(ConflictError);

      const g5Check = await pool.query(`SELECT id FROM app.grades WHERE school_id = $1 AND code = '5G'`, [schoolId]);
      expect(g5Check.rows).toHaveLength(0);
    });
  });
});
