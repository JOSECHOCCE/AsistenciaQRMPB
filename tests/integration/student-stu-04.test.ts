import { describe, it, expect, beforeEach } from 'vitest';
import { deflateRawSync } from 'node:zlib';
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
  ConflictError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

describe('T-STU-04: Preview de importación masiva (RF-STU-04, DEC-19, TC-STU-04-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let importService: ImportService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000013';
  const otherSchoolId = '00000000-0000-4000-8000-000000000014';

  const adminEmail = 'admin.stu04@colegio.edu.pe';
  const adminPassword = 'AdminPasswordStu04!';
  let adminAccountId: string;

  const teacherEmail = 'docente.stu04@colegio.edu.pe';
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
       VALUES ($1, 'Colegio Importación Test', 'America/Lima', 'ACTIVE', 'soporte@import.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Test', 'America/Lima', 'ACTIVE', 'soporte@otro.edu.pe', 1)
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
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Stu04', TRUE, 1, $2)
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
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Stu04', TRUE, 1, $2)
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
      code: 'EST-EXIST-01',
      givenNames: 'EstudianteUno',
      familyNames: 'SinteticoBase',
      documentNumber: '70112233',
    });
    existingStudentId = existing.id;
  });

  describe('TC-STU-04-P: Escenario Positivo — Ticket de carga, validación por fila y reporte reproducible', () => {
    it('debe generar ticket de carga, procesar preview clasificando altas, modificaciones y rechazos sin mutar el padrón', async () => {
      // 1. Crear ticket de carga previa
      const ticket = await importService.createUploadTicket(adminAccountId, schoolId, {
        kind: 'STUDENTS',
        fileName: 'nomina_alumnos_2026.csv',
        byteSize: 1024 * 50, // 50 KB
      });

      expect(ticket.ticketId).toBeDefined();
      expect(ticket.uploadUrl).toContain(`/api/imports/upload?ticket=`);
      expect(new Date(ticket.expiresAt).getTime()).toBeGreaterThan(clock.now().getTime());

      // 2. CSV de prueba con variedad de casos:
      // Fila 1: Alta nueva válida (CREATE)
      // Fila 2: Alta nueva válida (CREATE)
      // Fila 3: Código ya existente en la BD (UPDATE)
      // Fila 4: Primer código EST-DUP (CREATE)
      // Fila 5: Segundo código EST-DUP duplicado en el mismo archivo (REJECT)
      // Fila 6: Código demasiado corto (REJECT)
      // Fila 7: Nombres vacíos (REJECT)
      const csvContent = [
        'student_code,given_names,family_names,document_type,document_number',
        'EST-NEW-001,Lucía,Paredes Soto,DNI,71223344',
        'EST-NEW-002,Mateo,Alvarado Paz,DNI,72334455',
        'EST-EXIST-01,Carlos Daniel,Mendoza Rojas,DNI,70112233',
        'EST-DUP,Estudiante Uno,Torres Ramos,DNI,73445566',
        'EST-DUP,Estudiante Dos,Torres Ramos,DNI,73445567',
        'AB,Corto,Invalido,DNI,74556677',
        'EST-NONAME,,Solo Apellidos,DNI,75667788',
      ].join('\n');

      // 3. Ejecutar previewImport
      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'STUDENTS',
        fileName: 'nomina_alumnos_2026.csv',
        content: csvContent,
      });

      expect(preview.id).toBeDefined();
      expect(preview.status).toBe('PREVIEWED');
      expect(preview.totalRows).toBe(7);
      expect(preview.createdRows).toBe(3); // EST-NEW-001, EST-NEW-002, primer EST-DUP
      expect(preview.updatedRows).toBe(1); // EST-EXIST-01
      expect(preview.rejectedRows).toBe(3); // segundo EST-DUP, AB, EST-NONAME

      // Verificar fila por fila
      const rows = preview.rows;
      expect(rows[0].action).toBe('CREATE');
      expect(rows[0].rowKey).toBe('EST-NEW-001');

      expect(rows[1].action).toBe('CREATE');
      expect(rows[1].rowKey).toBe('EST-NEW-002');

      expect(rows[2].action).toBe('UPDATE');
      expect(rows[2].rowKey).toBe('EST-EXIST-01');
      expect(rows[2].details?.existingStudentId).toBe(existingStudentId);

      expect(rows[3].action).toBe('CREATE');
      expect(rows[3].rowKey).toBe('EST-DUP');

      expect(rows[4].action).toBe('REJECT');
      expect(rows[4].validationError).toContain('duplicado dentro del mismo archivo');

      expect(rows[5].action).toBe('REJECT');
      expect(rows[5].validationError).toContain('Código de estudiante inválido');

      expect(rows[6].action).toBe('REJECT');
      expect(rows[6].validationError).toContain('Nombres y apellidos son campos obligatorios');

      // 4. DEMOSTRACIÓN DE LA REGLA DE NO-MUTACIÓN:
      // En la base de datos `app.students` solo debe seguir existiendo el estudiante original preexistente
      const dbStudentsRes = await pool.query(
        `SELECT COUNT(*)::int AS count FROM app.students WHERE school_id = $1`,
        [schoolId]
      );
      expect(dbStudentsRes.rows[0].count).toBe(1);

      // 5. Consulta idempotente y reproducible con getImport
      const fetchedJob = await importService.getImport(adminAccountId, schoolId, preview.id);
      expect(fetchedJob.id).toBe(preview.id);
      expect(fetchedJob.totalRows).toBe(7);
      expect(fetchedJob.rows.length).toBe(7);
    });
  });

  describe('TC-STU-04-N: Escenario Negativo — Sanitización contra fórmulas, encabezados incompatibles y seguridad', () => {
    it('debe rechazar archivo con inyección de fórmulas de hoja de cálculo (=, +, @, |) con ValidationError', async () => {
      // Inyección de comando estilo Excel / DDE
      const maliciousCsv = [
        'student_code,given_names,family_names,document_type,document_number',
        '=cmd|\' /C calc\'!A0,Hacker,Prueba,DNI,12345678',
      ].join('\n');

      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'STUDENTS',
          fileName: 'malicioso.csv',
          content: maliciousCsv,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar archivo con fórmula que comience con @ o + con ValidationError', async () => {
      const maliciousCsv = [
        'student_code,given_names,family_names,document_type,document_number',
        'EST-001,@SUM(1+1),Prueba,DNI,12345678',
      ].join('\n');

      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'STUDENTS',
          fileName: 'malicioso_suma.csv',
          content: maliciousCsv,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar plantilla con encabezados obligatorios faltantes con ValidationError', async () => {
      const invalidHeaderCsv = [
        'codigo,nombre,apellido', // No corresponden a student_code, given_names, family_names
        'EST-001,Juan,Perez',
      ].join('\n');

      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'STUDENTS',
          fileName: 'encabezados_incorrectos.csv',
          content: invalidHeaderCsv,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar archivo vacío o sin filas de datos con ValidationError', async () => {
      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'STUDENTS',
          fileName: 'vacio.csv',
          content: 'student_code,given_names,family_names\n',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar archivo que supere el tamaño máximo de 10 MB con ValidationError', async () => {
      const oversizedBuffer = Buffer.alloc(11 * 1024 * 1024, 'a');

      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'STUDENTS',
          fileName: 'pesado.csv',
          content: oversizedBuffer,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar operaciones de importación a usuarios sin rol ADMIN con ForbiddenError', async () => {
      await expect(
        importService.createUploadTicket(teacherAccountId, schoolId, {
          kind: 'STUDENTS',
          fileName: 'test.csv',
          byteSize: 1024,
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        importService.previewImport(teacherAccountId, schoolId, {
          kind: 'STUDENTS',
          fileName: 'test.csv',
          content: 'student_code,given_names,family_names\nEST-01,A,B',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar getImport de un trabajo inexistente con NotFoundError', async () => {
      const nonExistentId = '00000000-0000-4000-8000-000000000999';

      await expect(
        importService.getImport(adminAccountId, schoolId, nonExistentId)
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('DEC-19: Vista previa del padrón integrado por año y sección (ROSTER)', () => {
    it('clasifica altas, coincidencias, diferencias de sección y rechazos con totales por sección y mapeo de columnas sin mutar el padrón', async () => {
      // Asignar estudiante existente a 1A y crear otro ya en 1A que coincidirá sin cambios
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: existingStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación previa 1A para detectar diferencia de sección',
      });

      const matchedStudent = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-MATCH-01',
        givenNames: 'EstudianteDos',
        familyNames: 'SinteticoIgual',
        documentNumber: '71112222',
      });
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: matchedStudent.id,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación previa 1A para coincidencia exacta',
      });

      const inactiveStudent = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-INACT-01',
        givenNames: 'EstudianteTres',
        familyNames: 'SinteticoInactivo',
      });
      await studentService.deactivateStudent(adminAccountId, schoolId, inactiveStudent.id, {
        expectedVersion: 1,
        reason: 'Desactivación local verificada antes de carga de padrón',
      });

      // CSV con delimitador punto y coma (estilo Excel LATAM) y encabezados propios del colegio
      const csvRoster = [
        'Codigo;Nombres;Apellidos;Nivel;Grado;Seccion;Turno;DNI',
        'EST-NEW-101;AlumnoNuevoA;ApellidoSinteticoA;Primaria;1G;1A;Mañana;72000001',
        'EST-MATCH-01;EstudianteDos;SinteticoIgual;Primaria;1G;1A;Mañana;71112222',
        'EST-EXIST-01;EstudianteUno;SinteticoBase;Primaria;1G;1B;Mañana;70112233',
        'EST-NEW-101;DuplicadoArchivo;ApellidoDup;Primaria;1G;1A;Mañana;72000002',
        'EST-UNK-SEC;AlumnoSeccionErr;ApellidoErr;Primaria;1G;9Z;Mañana;72000003',
        'EST-BAD-SHF;AlumnoTurnoErr;ApellidoErr;Primaria;1G;1A;Tarde;72000004',
        'EST-INACT-01;EstudianteTres;SinteticoInactivo;Primaria;1G;1A;Mañana;',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'padron_2026.csv',
        content: csvRoster,
        academicYearId,
        effectiveDate: '2026-04-01',
        columnMapping: {
          student_code: 'Codigo',
          given_names: 'Nombres',
          family_names: 'Apellidos',
          level: 'Nivel',
          grade: 'Grado',
          section: 'Seccion',
          shift: 'Turno',
          document_number: 'DNI',
        },
      });

      expect(preview.kind).toBe('ROSTER');
      expect(preview.academicYearId).toBe(academicYearId);
      expect(preview.effectiveDate).toBe('2026-04-01');
      expect(preview.totalRows).toBe(7);
      expect(preview.createdRows).toBe(1);   // EST-NEW-101
      expect(preview.matchedRows).toBe(1);   // EST-MATCH-01
      expect(preview.diffRows).toBe(1);      // EST-EXIST-01 (1A -> 1B)
      expect(preview.rejectedRows).toBe(4);  // duplicado, sección 9Z, turno Tarde, inactivo

      expect(preview.rows[0].action).toBe('CREATE');
      expect(preview.rows[0].details?.sectionId).toBe(section1AId);
      expect(preview.rows[1].action).toBe('MATCH');
      expect(preview.rows[2].action).toBe('DIFF');
      expect(preview.rows[2].details?.changeKind).toBe('SECTION_DIFF');
      expect(preview.rows[2].details?.previousSectionId).toBe(section1AId);
      expect(preview.rows[2].details?.sectionId).toBe(section1BId);
      expect(preview.rows[3].action).toBe('REJECT');
      expect(preview.rows[4].action).toBe('REJECT');
      expect(preview.rows[5].action).toBe('REJECT');
      expect(preview.rows[6].action).toBe('REJECT');

      expect(preview.sectionTotals).toEqual([
        expect.objectContaining({ sectionId: section1AId, total: 2, createCount: 1, matchCount: 1, diffCount: 0 }),
        expect.objectContaining({ sectionId: section1BId, total: 1, createCount: 0, matchCount: 0, diffCount: 1 }),
      ]);

      // Confirmar NO mutación de alumnos ni asignaciones
      const stuCount = await pool.query(`SELECT COUNT(*)::int AS count FROM app.students WHERE school_id = $1`, [schoolId]);
      const enrCount = await pool.query(`SELECT COUNT(*)::int AS count FROM app.enrollments WHERE school_id = $1`, [schoolId]);
      expect(stuCount.rows[0].count).toBe(3);
      expect(enrCount.rows[0].count).toBe(2);

      // Reproducible vía getImport
      const reloaded = await importService.getImport(adminAccountId, schoolId, preview.id);
      expect(reloaded.academicYearId).toBe(academicYearId);
      expect(reloaded.matchedRows).toBe(1);
      expect(reloaded.diffRows).toBe(1);
      expect(reloaded.sectionTotals).toHaveLength(2);
    });

    it('rechaza archivo con macros (.xlsm), año lectivo de otro colegio y año lectivo cerrado', async () => {
      await expect(
        importService.createUploadTicket(adminAccountId, schoolId, {
          kind: 'ROSTER',
          fileName: 'padron_macros.xlsm',
          byteSize: 2048,
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'ROSTER',
          fileName: 'padron.csv',
          content: 'student_code,given_names,family_names,level,grade,section\nEST-001,A,B,Primaria,1G,1A',
          academicYearId: '00000000-0000-4000-8000-000000000888',
        })
      ).rejects.toThrow(NotFoundError);

      await pool.query(`UPDATE app.academic_years SET status = 'CLOSED', version = version + 1 WHERE id = $1`, [academicYearId]);
      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'ROSTER',
          fileName: 'padron.csv',
          content: 'student_code,given_names,family_names,level,grade,section\nEST-001,A,B,Primaria,1G,1A',
          academicYearId,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('procesa archivo XLSX real sin macros y rechaza XLSX con vbaProject.bin o fórmulas XML', async () => {
      function buildMinimalZip(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
        const localParts: Buffer[] = [];
        const centralParts: Buffer[] = [];
        let offset = 0;

        for (const entry of entries) {
          const nameBuf = Buffer.from(entry.name, 'utf8');
          const dataBuf = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8');
          const compressed = deflateRawSync(dataBuf);

          const local = Buffer.alloc(30 + nameBuf.length);
          local.writeUInt32LE(0x04034b50, 0);
          local.writeUInt16LE(20, 4);
          local.writeUInt16LE(0, 6);
          local.writeUInt16LE(8, 8); // deflate
          local.writeUInt16LE(0, 10);
          local.writeUInt16LE(0, 12);
          local.writeUInt32LE(0, 14);
          local.writeUInt32LE(compressed.length, 18);
          local.writeUInt32LE(dataBuf.length, 22);
          local.writeUInt16LE(nameBuf.length, 26);
          local.writeUInt16LE(0, 28);
          nameBuf.copy(local, 30);

          const central = Buffer.alloc(46 + nameBuf.length);
          central.writeUInt32LE(0x02014b50, 0);
          central.writeUInt16LE(20, 4);
          central.writeUInt16LE(20, 6);
          central.writeUInt16LE(0, 8);
          central.writeUInt16LE(8, 10);
          central.writeUInt16LE(0, 12);
          central.writeUInt16LE(0, 14);
          central.writeUInt32LE(0, 16);
          central.writeUInt32LE(compressed.length, 20);
          central.writeUInt32LE(dataBuf.length, 24);
          central.writeUInt16LE(nameBuf.length, 28);
          central.writeUInt16LE(0, 30);
          central.writeUInt16LE(0, 32);
          central.writeUInt16LE(0, 34);
          central.writeUInt16LE(0, 36);
          central.writeUInt32LE(0, 38);
          central.writeUInt32LE(offset, 42);
          nameBuf.copy(central, 46);

          localParts.push(local, compressed);
          centralParts.push(central);
          offset += local.length + compressed.length;
        }

        const centralDir = Buffer.concat(centralParts);
        const eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054b50, 0);
        eocd.writeUInt16LE(0, 4);
        eocd.writeUInt16LE(0, 6);
        eocd.writeUInt16LE(entries.length, 8);
        eocd.writeUInt16LE(entries.length, 10);
        eocd.writeUInt32LE(centralDir.length, 12);
        eocd.writeUInt32LE(offset, 16);
        eocd.writeUInt16LE(0, 20);

        return Buffer.concat([...localParts, centralDir, eocd]);
      }

      const validXlsx = buildMinimalZip([
        {
          name: 'xl/workbook.xml',
          content: '<workbook><sheets><sheet name="Padron" sheetId="1" r:id="rId1"/></sheets></workbook>',
        },
        {
          name: 'xl/_rels/workbook.xml.rels',
          content: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          name: 'xl/sharedStrings.xml',
          content:
            '<sst>' +
            ['student_code', 'given_names', 'family_names', 'level', 'grade', 'section', 'EST-XLSX-01', 'AlumnoXlsx', 'ApellidoXlsx', 'Primaria', '1G', '1A']
              .map((s) => `<si><t>${s}</t></si>`)
              .join('') +
            '</sst>',
        },
        {
          name: 'xl/worksheets/sheet1.xml',
          content:
            '<worksheet><sheetData>' +
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c></row>' +
            '<row r="2"><c r="A2" t="s"><v>6</v></c><c r="B2" t="s"><v>7</v></c><c r="C2" t="s"><v>8</v></c><c r="D2" t="s"><v>9</v></c><c r="E2" t="s"><v>10</v></c><c r="F2" t="s"><v>11</v></c></row>' +
            '</sheetData></worksheet>',
        },
      ]);

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'padron_oficial.xlsx',
        content: validXlsx,
        academicYearId,
      });

      expect(preview.createdRows).toBe(1);
      expect(preview.rejectedRows).toBe(0);
      expect(preview.rows[0].rowKey).toBe('EST-XLSX-01');
      expect(preview.rows[0].details?.sectionId).toBe(section1AId);

      // XLSX con vbaProject.bin disfrazado de .xlsx debe ser rechazado
      const macroXlsx = buildMinimalZip([
        { name: 'xl/vbaProject.bin', content: 'FAKE_MACRO' },
        { name: 'xl/worksheets/sheet1.xml', content: '<worksheet><sheetData/></worksheet>' },
      ]);
      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'ROSTER',
          fileName: 'disfrazado.xlsx',
          content: macroXlsx,
          academicYearId,
        })
      ).rejects.toThrow(ValidationError);

      // XLSX con fórmula XML <f> debe ser rechazado
      const formulaXlsx = buildMinimalZip([
        {
          name: 'xl/worksheets/sheet1.xml',
          content:
            '<worksheet><sheetData>' +
            '<row r="1"><c r="A1" t="inlineStr"><is><t>student_code</t></is></c></row>' +
            '<row r="2"><c r="A2"><f>HYPERLINK("http://evil")</f><v>EST-1</v></c></row>' +
            '</sheetData></worksheet>',
        },
      ]);
      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'ROSTER',
          fileName: 'formulas.xlsx',
          content: formulaXlsx,
          academicYearId,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza diferencia de sección cuando ya existe un padrón fijado en gate_expected para la fecha de vigencia', async () => {
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: existingStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación inicial 1A antes de fijar padrón',
      });

      await gateService.createGateDay(adminAccountId, schoolId, {
        schoolDay: '2026-04-10',
        shiftId,
      });

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'cambio_conflicto.csv',
        content: [
          'student_code,given_names,family_names,level,grade,section',
          'EST-EXIST-01,EstudianteUno,SinteticoBase,Primaria,1G,1B',
        ].join('\n'),
        academicYearId,
        effectiveDate: '2026-04-05',
      });

      expect(preview.rejectedRows).toBe(1);
      expect(preview.diffRows).toBe(0);
      expect(preview.rows[0].action).toBe('REJECT');
      expect(preview.rows[0].validationError).toContain('padrón fijado');
    });

    it('protege contra fórmulas con guión (-), fechas de calendario inválidas, DNI duplicado, códigos >100 caracteres y celdas XLSX vacías autocerradas', async () => {
      // 1. Inyección de fórmula con guión inicial
      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'ROSTER',
          fileName: 'formula_guion.csv',
          content: 'student_code,given_names,family_names,level,grade,section\nEST-001,-HYPERLINK("https://evil.test","x"),Apellido,Primaria,1G,1A',
          academicYearId,
        })
      ).rejects.toThrow(ValidationError);

      // 2. Fecha calendario inexistente (2026-02-30)
      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'ROSTER',
          fileName: 'fecha_invalida.csv',
          content: 'student_code,given_names,family_names,level,grade,section\nEST-001,Nombre,Apellido,Primaria,1G,1A',
          academicYearId,
          effectiveDate: '2026-02-30',
        })
      ).rejects.toThrow(ValidationError);

      // 3. Código >100 caracteres (no debe romper VARCHAR(100) de row_key) y DNI duplicado contra existente
      const longCode = 'C'.repeat(120);
      const edgePreview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'bordes.csv',
        content: [
          'student_code,given_names,family_names,level,grade,section,document_number',
          `${longCode},NombreLargo,ApellidoLargo,Primaria,1G,1A,79000001`,
          'EST-DUP-DNI,AlumnoOtro,ApellidoOtro,Primaria,1G,1A,70112233',
        ].join('\n'),
        academicYearId,
      });
      expect(edgePreview.rejectedRows).toBe(2);
      expect(edgePreview.rows[0].rowKey).toBe('ROW-1');
      expect(edgePreview.rows[1].validationError).toContain('ya está asignado');
    });

    it('unifica variantes peruanas (3ro, 3°, Tercero) en una sola sección nueva sin mutar BD y rechaza errores tipográficos', async () => {
      const csv = [
        'student_code,given_names,family_names,level,grade,section,shift',
        'EST-UNI-01,Lucia,Paredes,Primaria,3ro,A,Mañana',
        'EST-UNI-02,Mateo,Quispe,Prim.,3°,Sección A,AM',
        'EST-UNI-03,Sofia,Rojas,Educación Primaria,Tercero,3A,',
        'EST-TYPO-01,Error,Grado,Primaria,Tercro,A,Mañana',
        'EST-TYPO-02,Error,Rango,Primaria,7°,A,Mañana',
        'EST-TYPO-03,Error,DobleLetra,Primaria,3ro,AA,Mañana',
      ].join('\n');

      const preview = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'variantes_peruanas.csv',
        content: csv,
        academicYearId,
      });

      expect(preview.createdRows).toBe(3);
      expect(preview.rejectedRows).toBe(3);
      expect(preview.sectionTotals).toHaveLength(1);
      expect(preview.sectionTotals?.[0]).toEqual(
        expect.objectContaining({
          levelName: 'Primaria',
          gradeName: '3.° Grado',
          sectionName: '3.° A',
          shiftName: 'Mañana',
          total: 3,
          createCount: 3,
          willCreate: true,
        })
      );

      // Todas las 3 filas válidas apuntan a la misma sección planeada
      const plannedIds = new Set(preview.rows.slice(0, 3).map((r) => r.details?.sectionId));
      expect(plannedIds.size).toBe(1);

      // Rechazos claros por error tipográfico / rango / doble letra
      expect(preview.rows[3].action).toBe('REJECT');
      expect(preview.rows[3].validationError).toContain('Grado no reconocido');
      expect(preview.rows[4].action).toBe('REJECT');
      expect(preview.rows[4].validationError).toContain('Grado no reconocido');
      expect(preview.rows[5].action).toBe('REJECT');
      expect(preview.rows[5].validationError).toContain('Sección inválida');

      // Cero mutación en grados ni secciones durante el preview
      const gradesAfter = await pool.query(`SELECT COUNT(*)::int AS cnt FROM app.grades WHERE school_id = $1`, [schoolId]);
      const secsAfter = await pool.query(`SELECT COUNT(*)::int AS cnt FROM app.sections WHERE school_id = $1`, [schoolId]);
      expect(gradesAfter.rows[0].cnt).toBe(1); // Solo 1G inicial
      expect(secsAfter.rows[0].cnt).toBe(2);   // Solo 1A y 1B iniciales
    });

    it('rechaza choque de turnos sobre una misma sección nueva en el mismo archivo y catálogos desactivados', async () => {
      const levelRes = await pool.query(`SELECT id FROM app.levels WHERE school_id = $1 AND code = 'PRIMARIA'`, [schoolId]);
      const levelId = levelRes.rows[0].id;
      await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SHIFT',
        name: 'Tarde',
        code: 'TARDE',
        levelId,
      });

      const csvConflict = [
        'student_code,given_names,family_names,level,grade,section,shift',
        'EST-SHF-01,Uno,Mañana,Primaria,4to,A,Mañana',
        'EST-SHF-02,Dos,Tarde,Primaria,4to,A,Tarde',
      ].join('\n');

      const conflictPrev = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'choque_turnos.csv',
        content: csvConflict,
        academicYearId,
      });
      expect(conflictPrev.createdRows).toBe(1);
      expect(conflictPrev.rejectedRows).toBe(1);
      expect(conflictPrev.rows[1].action).toBe('REJECT');
      expect(conflictPrev.rows[1].validationError).toContain('Conflicto de turno');

      // Desactivar turno Tarde -> no puede planificar secciones nuevas en ese turno
      await pool.query(`UPDATE app.shifts SET active = FALSE WHERE school_id = $1 AND code = 'TARDE'`, [schoolId]);
      const inactivePrev = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'turno_inactivo.csv',
        content: 'student_code,given_names,family_names,level,grade,section,shift\nEST-INACT-SH,Uno,Test,Primaria,4to,B,Tarde',
        academicYearId,
      });
      expect(inactivePrev.rejectedRows).toBe(1);
      expect(inactivePrev.createdRows).toBe(0);
    });
  });
});
