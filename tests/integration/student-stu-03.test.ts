import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { FamilyService } from '../../src/server/families/family_service.js';
import {
  ForbiddenError,
  ValidationError,
  ConflictError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

describe('T-STU-03: Asignación histórica del padrón de asistencia (RF-STU-03, DEC-19, TC-STU-03-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let structureService: StructureService;
  let gateService: GateService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000011';
  const otherSchoolId = '00000000-0000-4000-8000-000000000012';

  const adminEmail = 'admin.stu03@colegio.edu.pe';
  const adminPassword = 'AdminPasswordStu03!';
  let adminAccountId: string;

  const teacherEmail = 'docente.stu03@colegio.edu.pe';
  let teacherAccountId: string;

  const guardianEmail = 'apoderado.stu03@colegio.edu.pe';
  let guardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftId: string;
  let gradeId: string;
  let section1AId: string;
  let section1BId: string;
  let activeStudentId: string;
  let secondStudentId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    studentService = new StudentService(pool, clock, authService);
    structureService = new StructureService(pool, clock, authService);
    gateService = new GateService(pool, clock, authService, structureService, studentService);
    classroomService = new ClassroomService(pool, clock, authService, structureService, studentService);

    // 1. Preparar escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Matrícula Test', 'America/Lima', 'ACTIVE', 'soporte@matricula.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Test', 'America/Lima', 'ACTIVE', 'soporte@otro.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpiar datos previos respetando FKs
    await pool.query(`DELETE FROM app.class_roster WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.schedules WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const emails = [adminEmail, teacherEmail, guardianEmail];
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
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Stu03', TRUE, 1, $2)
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
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Stu03', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-01-01')`,
      [teacherAccountId, schoolId]
    );

    const guardianRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Apoderado', 'Stu03', TRUE, 1, $2)
      RETURNING id`,
      [guardianEmail, adminHashed]
    );
    guardianAccountId = guardianRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'GUARDIAN', '2026-01-01')`,
      [guardianAccountId, schoolId]
    );

    // 4. Crear estructura escolar para la prueba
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
    levelId = level.id;
    const shift = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SHIFT',
      name: 'Turno Mañana',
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
    gradeId = grade.id;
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

    // 5. Crear estudiantes activos sintéticos
    const student = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-MAT-001',
      givenNames: 'EstudianteUno',
      familyNames: 'SinteticoA',
    });
    activeStudentId = student.id;

    const second = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-MAT-002',
      givenNames: 'EstudianteDos',
      familyNames: 'SinteticoB',
    });
    secondStudentId = second.id;
  });

  it('incorpora de forma atómica después de importar y corrige la sección inicial sin alterar una jornada fijada', async () => {
    const placement = { academicYearId, sectionId: section1AId, validFrom: '2026-03-01' };
    const identity = { code: 'STU-ROSTER-NEW', givenNames: 'Estudiante', familyNames: 'Sintético' };
    const correlationId = '00000000-0000-4000-8000-000000000100';
    const active = await studentService.createEnrollment(adminAccountId, schoolId, {
      ...placement, studentId: activeStudentId, reason: 'Matrícula inicial del fixture',
    });
    await expect(studentService.incorporateStudent(adminAccountId, schoolId, {
      ...placement, student: identity,
    }, correlationId)).rejects.toMatchObject({ code: 'ROSTER_IMPORT_REQUIRED' });

    const job = await pool.query(
      `INSERT INTO app.import_jobs
       (school_id, academic_year_id, kind, file_name, file_fingerprint, status, commit_summary)
       VALUES ($1, $2, 'ROSTER', 'fixture.xlsx', $3, 'COMMITTED', $4) RETURNING id`,
      [schoolId, academicYearId, '0'.repeat(64), JSON.stringify({ rows: [{ status: 'COMMITTED', enrollmentId: active.id }] })],
    );
    try {
      await expect(studentService.incorporateStudent(adminAccountId, schoolId, {
        ...placement, validFrom: '2025-12-01', student: identity,
      }, correlationId)).rejects.toBeInstanceOf(ValidationError);
      const afterFailure = await pool.query('SELECT id FROM app.students WHERE school_id = $1 AND code = $2', [schoolId, identity.code]);
      expect(afterFailure.rowCount).toBe(0);

      const created = await studentService.incorporateStudent(adminAccountId, schoolId, {
        ...placement, student: identity,
      }, correlationId);
      expect(created.enrollment).toMatchObject({ studentId: created.student.id, sectionId: section1AId });
      const roster = await studentService.listRoster(adminAccountId, schoolId, { academicYearId, shiftId, sectionId: section1AId });
      expect(roster.items).toContainEqual(expect.objectContaining({
        studentId: created.student.id, academicYearId, shiftId, sectionId: section1AId,
      }));
      const cards = await new CredentialService(pool, clock, authService).listCredentials(adminAccountId, schoolId, {
        academicYearId, sectionId: section1AId, search: identity.code,
      });
      expect(cards.items).toContainEqual(expect.objectContaining({
        studentId: created.student.id, sectionId: section1AId, credential: null,
      }));
      const families = await new FamilyService(pool, clock, authService).getFamilyDirectory(adminAccountId, schoolId);
      expect(families.students).toContainEqual(expect.objectContaining({
        id: created.student.id, sectionId: section1AId, pendingCodeId: null,
      }));
      const search = await studentService.listStudents(adminAccountId, schoolId, { search: 'Estudiante Sintético' });
      expect(search.items.some(item => item.id === created.student.id)).toBe(true);
      const reused = await studentService.incorporateStudent(adminAccountId, schoolId, {
        ...placement, studentId: secondStudentId,
      }, correlationId);
      expect(reused.student.id).toBe(secondStudentId);
      expect(reused.enrollment.studentId).toBe(secondStudentId);

      const changed = await studentService.transferRosterEnrollment(adminAccountId, schoolId, created.enrollment.id, {
        newSectionId: section1BId, effectiveDate: placement.validFrom, expectedVersion: 1,
      }, correlationId);
      expect(changed.previousEnrollment.sectionId).toBe(section1AId);
      expect(changed.newEnrollment).toMatchObject({ id: created.enrollment.id, sectionId: section1BId, version: 2 });

      const gateDay = await gateService.createGateDay(adminAccountId, schoolId, { schoolDay: '2026-04-10', shiftId });
      const gateRoster = await pool.query('SELECT section_id FROM app.gate_expected WHERE gate_day_id = $1 AND student_id = $2',
        [gateDay.id, created.student.id]);
      expect(gateRoster.rows).toEqual([{ section_id: section1BId }]);
      const sessions = await classroomService.listClassSessions(adminAccountId, schoolId, { schoolDay: '2026-04-10', sectionId: section1BId });
      const classroomRoster = await pool.query('SELECT student_id FROM app.class_roster WHERE session_id = $1 AND student_id = $2',
        [sessions.items[0].id, created.student.id]);
      expect(classroomRoster.rows).toEqual([{ student_id: created.student.id }]);
      await expect(studentService.transferRosterEnrollment(adminAccountId, schoolId, active.id, {
        newSectionId: section1BId, effectiveDate: '2026-04-10', expectedVersion: 1,
      }, correlationId)).rejects.toMatchObject({ code: 'FIXED_ROSTER_CONFLICT' });
      const fixed = await pool.query(
        'SELECT section_id FROM app.gate_expected WHERE gate_day_id = $1 AND student_id = $2',
        [gateDay.id, activeStudentId],
      );
      expect(fixed.rows[0].section_id).toBe(section1AId);
    } finally {
      await pool.query('DELETE FROM app.import_jobs WHERE id = $1', [job.rows[0].id]);
    }
  });

  describe('TC-STU-03-P: Escenario Positivo — Matrícula inicial, cambio de sección futuro e inmutabilidad histórica', () => {
    it('debe matricular estudiante en sección 1.° A, transferirlo a 1.° B con fecha efectiva y verificar que las fechas pasadas conservan la sección original', async () => {
      // 1. Matrícula inicial en 1.° A a partir del 2026-03-01
      const enrollment1 = await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Matrícula regular 2026 al inicio del año escolar',
      });

      expect(enrollment1.id).toBeDefined();
      expect(enrollment1.schoolId).toBe(schoolId);
      expect(enrollment1.academicYearId).toBe(academicYearId);
      expect(enrollment1.studentId).toBe(activeStudentId);
      expect(enrollment1.sectionId).toBe(section1AId);
      expect(enrollment1.validFrom).toBe('2026-03-01');
      expect(enrollment1.validTo).toBeNull();
      expect(enrollment1.status).toBe('ACTIVE');
      expect(enrollment1.version).toBe(1);

      // 2. Consulta de pertenencia en fecha pasada (ej. 2026-03-15)
      const sectionAtMarch = await studentService.getEnrollmentAtDate(adminAccountId, schoolId, activeStudentId, '2026-03-15');
      expect(sectionAtMarch).not.toBeNull();
      expect(sectionAtMarch?.sectionId).toBe(section1AId);

      // 3. Cambio de sección: traslado a 1.° B efectivo a partir del 2026-05-01
      const transferRes = await studentService.changeEnrollment(adminAccountId, schoolId, enrollment1.id, {
        newSectionId: section1BId,
        effectiveDate: '2026-05-01',
        expectedVersion: 1,
        reason: 'Reubicación pedagógica de grupo acordada con dirección y tutores',
      });

      // La matrícula anterior se cierra el día previo (2026-04-30) con estado TRANSFERRED y versión 2
      expect(transferRes.previousEnrollment.id).toBe(enrollment1.id);
      expect(transferRes.previousEnrollment.status).toBe('TRANSFERRED');
      expect(transferRes.previousEnrollment.validTo).toBe('2026-04-30');
      expect(transferRes.previousEnrollment.version).toBe(2);

      // La nueva matrícula inicia el 2026-05-01 con estado ACTIVE y versión 1
      expect(transferRes.newEnrollment.id).not.toBe(enrollment1.id);
      expect(transferRes.newEnrollment.sectionId).toBe(section1BId);
      expect(transferRes.newEnrollment.validFrom).toBe('2026-05-01');
      expect(transferRes.newEnrollment.validTo).toBeNull();
      expect(transferRes.newEnrollment.status).toBe('ACTIVE');
      expect(transferRes.newEnrollment.version).toBe(1);

      // 4. DEMOSTRACIÓN DE LA REGLA CRÍTICA:
      // "Cambio de sección futuro no mueve asistencias pasadas"
      // En una fecha pasada (ej. 2026-04-10), el alumno pertenece formalmente a 1.° A
      const pastResolution = await studentService.getEnrollmentAtDate(adminAccountId, schoolId, activeStudentId, '2026-04-10');
      expect(pastResolution?.sectionId).toBe(section1AId);

      // En una fecha posterior al traslado (ej. 2026-05-10), el alumno pertenece formalmente a 1.° B
      const futureResolution = await studentService.getEnrollmentAtDate(adminAccountId, schoolId, activeStudentId, '2026-05-10');
      expect(futureResolution?.sectionId).toBe(section1BId);

      // 5. Historial completo de matrículas ordenado cronológicamente
      const history = await studentService.listEnrollmentHistory(adminAccountId, schoolId, activeStudentId);
      expect(history.length).toBe(2);
      expect(history[0].id).toBe(transferRes.previousEnrollment.id);
      expect(history[0].status).toBe('TRANSFERRED');
      expect(history[1].id).toBe(transferRes.newEnrollment.id);
      expect(history[1].status).toBe('ACTIVE');
    });
  });

  describe('TC-STU-03-N: Escenario Negativo — Solapamientos, inconsistencias, versiones y permisos', () => {
    it('debe rechazar matrícula con rango de fechas solapado para el mismo estudiante con ConflictError', async () => {
      // Matrícula inicial del 2026-03-01 al 2026-06-30
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        validTo: '2026-06-30',
        reason: 'Primera matrícula regular',
      });

      // Intento de segunda matrícula que se solapa (2026-05-01 al 2026-10-31)
      await expect(
        studentService.createEnrollment(adminAccountId, schoolId, {
          studentId: activeStudentId,
          academicYearId,
          sectionId: section1BId,
          validFrom: '2026-05-01',
          validTo: '2026-10-31',
          reason: 'Intento de doble matrícula solapada en mismo año',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar rango de fechas inválido (validFrom > validTo) con ValidationError', async () => {
      await expect(
        studentService.createEnrollment(adminAccountId, schoolId, {
          studentId: activeStudentId,
          academicYearId,
          sectionId: section1AId,
          validFrom: '2026-08-01',
          validTo: '2026-03-01', // Fecha fin anterior a fecha inicio
          reason: 'Rango de fechas temporalmente invertido',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar changeEnrollment si la fecha efectiva es anterior o igual al inicio actual con ValidationError', async () => {
      const enrollment = await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-04-01',
        reason: 'Matrícula desde abril',
      });

      // Intento de trasladar con fecha anterior al inicio de la matrícula
      await expect(
        studentService.changeEnrollment(adminAccountId, schoolId, enrollment.id, {
          newSectionId: section1BId,
          effectiveDate: '2026-03-15', // Anterior a validFrom (2026-04-01)
          expectedVersion: 1,
          reason: 'Fecha de traslado retroactiva e inconsistente',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar changeEnrollment si hay desfasaje de expectedVersion con ConflictError', async () => {
      const enrollment = await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Matrícula para prueba de versión',
      });

      await expect(
        studentService.changeEnrollment(adminAccountId, schoolId, enrollment.id, {
          newSectionId: section1BId,
          effectiveDate: '2026-05-01',
          expectedVersion: 99, // Versión obsoleta
          reason: 'Intento de traslado con versión desactualizada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar changeEnrollment hacia la misma sección actual con ValidationError', async () => {
      const enrollment = await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Matrícula en 1.° A',
      });

      await expect(
        studentService.changeEnrollment(adminAccountId, schoolId, enrollment.id, {
          newSectionId: section1AId, // Misma sección
          effectiveDate: '2026-05-01',
          expectedVersion: 1,
          reason: 'Traslado a la misma sección sin cambio real',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar matricular a un estudiante inactivo con ConflictError', async () => {
      // Desactivar estudiante primero
      await studentService.deactivateStudent(adminAccountId, schoolId, activeStudentId, {
        expectedVersion: 1,
        reason: 'Estudiante retirado temporalmente por viaje',
      });

      await expect(
        studentService.createEnrollment(adminAccountId, schoolId, {
          studentId: activeStudentId,
          academicYearId,
          sectionId: section1AId,
          validFrom: '2026-03-01',
          reason: 'Intento de matricular estudiante inactivo',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar matricular en una sección de otro colegio con NotFoundError', async () => {
      const nonExistentSectionId = '00000000-0000-4000-8000-000000000999';

      await expect(
        studentService.createEnrollment(adminAccountId, schoolId, {
          studentId: activeStudentId,
          academicYearId,
          sectionId: nonExistentSectionId,
          validFrom: '2026-03-01',
          reason: 'Matrícula en sección ajena o inexistente',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar operaciones de matrícula a usuarios sin rol ADMIN con ForbiddenError', async () => {
      await expect(
        studentService.createEnrollment(teacherAccountId, schoolId, {
          studentId: activeStudentId,
          academicYearId,
          sectionId: section1AId,
          validFrom: '2026-03-01',
          reason: 'Docente intentando crear matrícula sin rol admin',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe('DEC-19: Padrón consultable por año/sección, exclusión de desactivados, protección de padrones fijados y concurrencia', () => {
    it('permite consultar el padrón por año, nivel, grado, sección, turno y búsqueda; conserva consulta histórica en año cerrado', async () => {
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Carga de padrón 2026 sección 1A',
      });
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: secondStudentId,
        academicYearId,
        sectionId: section1BId,
        validFrom: '2026-03-01',
        reason: 'Carga de padrón 2026 sección 1B',
      });

      const bySection = await studentService.listRoster(adminAccountId, schoolId, {
        academicYearId,
        levelId,
        gradeId,
        sectionId: section1AId,
        shiftId,
      });
      expect(bySection.totalCount).toBe(1);
      expect(bySection.items).toHaveLength(1);
      expect(bySection.items[0].studentCode).toBe('EST-MAT-001');
      expect(bySection.items[0].sectionName).toBe('1.° A');
      expect(bySection.items[0].shiftCode).toBe('MANANA');

      const bySearch = await studentService.listRoster(adminAccountId, schoolId, {
        academicYearId,
        search: 'SinteticoB',
      });
      expect(bySearch.items.map((item) => item.studentCode)).toEqual(['EST-MAT-002']);

      // Desactivar a student 2: desaparece del padrón operativo del año abierto
      await studentService.deactivateStudent(adminAccountId, schoolId, secondStudentId, {
        expectedVersion: 1,
        reason: 'Baja del padrón local de asistencia solicitada por dirección',
      });

      const openYearRoster = await studentService.listRoster(adminAccountId, schoolId, {
        academicYearId,
      });
      expect(openYearRoster.items.map((item) => item.studentCode)).toEqual(['EST-MAT-001']);

      // Cerrar año: consulta histórica sigue disponible conservando a ambos estudiantes
      await pool.query(`UPDATE app.academic_years SET status = 'CLOSED', version = version + 1 WHERE id = $1`, [academicYearId]);
      const closedYearRoster = await studentService.listRoster(adminAccountId, schoolId, {
        academicYearId,
      });
      expect(closedYearRoster.academicYear.status).toBe('CLOSED');
      expect(closedYearRoster.items.map((item) => item.studentCode)).toEqual(['EST-MAT-001', 'EST-MAT-002']);
    });

    it('excluye estudiantes desactivados de los padrones nuevos de puerta y aula, conservando los padrones ya fijados', async () => {
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Padrón inicial 2026 estudiante 1',
      });
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: secondStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Padrón inicial 2026 estudiante 2',
      });

      // Día 1 (2026-03-02, lunes): ambos activos -> ambos quedan en los padrones fijados de puerta y aula
      const day1Gate = await gateService.createGateDay(adminAccountId, schoolId, {
        schoolDay: '2026-03-02',
        shiftId,
      });
      const day1GateExpected = await pool.query(
        `SELECT student_id FROM app.gate_expected WHERE gate_day_id = $1 ORDER BY student_id`,
        [day1Gate.id]
      );
      expect(day1GateExpected.rows.map((r) => r.student_id).sort()).toEqual([activeStudentId, secondStudentId].sort());

      const day1Sessions = await classroomService.listClassSessions(adminAccountId, schoolId, { schoolDay: '2026-03-02', sectionId: section1AId });
      const day1Class1A = day1Sessions.items.find((s) => s.sectionId === section1AId)!;
      const day1ClassRoster = await pool.query(
        `SELECT student_id FROM app.class_roster WHERE session_id = $1 ORDER BY student_id`,
        [day1Class1A.id]
      );
      expect(day1ClassRoster.rows.map((r) => r.student_id).sort()).toEqual([activeStudentId, secondStudentId].sort());

      // Desactivar estudiante 2
      await studentService.deactivateStudent(adminAccountId, schoolId, secondStudentId, {
        expectedVersion: 1,
        reason: 'Desactivación local verificada antes de la siguiente jornada',
      });

      // Día 2 (2026-03-03, martes): el desactivado NO entra en nuevos padrones de puerta ni aula
      const day2Gate = await gateService.createGateDay(adminAccountId, schoolId, {
        schoolDay: '2026-03-03',
        shiftId,
      });
      const day2GateExpected = await pool.query(
        `SELECT student_id FROM app.gate_expected WHERE gate_day_id = $1`,
        [day2Gate.id]
      );
      expect(day2GateExpected.rows.map((r) => r.student_id)).toEqual([activeStudentId]);

      const day2Sessions = await classroomService.listClassSessions(adminAccountId, schoolId, { schoolDay: '2026-03-03', sectionId: section1AId });
      const day2Class1A = day2Sessions.items.find((s) => s.sectionId === section1AId)!;
      const day2ClassRoster = await pool.query(
        `SELECT student_id FROM app.class_roster WHERE session_id = $1`,
        [day2Class1A.id]
      );
      expect(day2ClassRoster.rows.map((r) => r.student_id)).toEqual([activeStudentId]);

      // Los padrones ya fijados del Día 1 se conservan intactos
      const day1GateAfter = await pool.query(`SELECT student_id FROM app.gate_expected WHERE gate_day_id = $1`, [day1Gate.id]);
      const day1ClassAfter = await pool.query(`SELECT student_id FROM app.class_roster WHERE session_id = $1`, [day1Class1A.id]);
      expect(day1GateAfter.rows).toHaveLength(2);
      expect(day1ClassAfter.rows).toHaveLength(2);
    });

    it('rechaza cambiar la sección sobre una fecha con padrón ya fijado y conserva el padrón previo con vigencia futura', async () => {
      const enrollment = await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación inicial 1A',
      });

      // Fijar jornada el 2026-04-10 (viernes) en puerta y aula
      const gateDay = await gateService.createGateDay(adminAccountId, schoolId, {
        schoolDay: '2026-04-10',
        shiftId,
      });
      const sessions = await classroomService.listClassSessions(adminAccountId, schoolId, { schoolDay: '2026-04-10', sectionId: section1AId });
      const class1A = sessions.items.find((s) => s.sectionId === section1AId)!;

      // Intentar cambio silencioso con vigencia anterior o igual a una jornada ya fijada -> ConflictError
      await expect(
        studentService.changeEnrollment(adminAccountId, schoolId, enrollment.id, {
          newSectionId: section1BId,
          effectiveDate: '2026-04-10',
          expectedVersion: 1,
          reason: 'Intento retroactivo sobre jornada fijada en 1A',
        })
      ).rejects.toThrow(ConflictError);

      // Cambio confirmado con vigencia posterior (2026-04-13) -> permitido y conserva intacto el padrón del 2026-04-10
      const changed = await studentService.changeEnrollment(adminAccountId, schoolId, enrollment.id, {
        newSectionId: section1BId,
        effectiveDate: '2026-04-13',
        expectedVersion: 1,
        reason: 'Diferencia de sección confirmada por importación vigente desde el 13 de abril',
      });
      expect(changed.newEnrollment.sectionId).toBe(section1BId);

      const gateSnapshot = await pool.query(
        `SELECT section_id FROM app.gate_expected WHERE gate_day_id = $1 AND student_id = $2`,
        [gateDay.id, activeStudentId]
      );
      expect(gateSnapshot.rows[0].section_id).toBe(section1AId);

      const classSnapshot = await pool.query(
        `SELECT enrollment_snapshot FROM app.class_roster WHERE session_id = $1 AND student_id = $2`,
        [class1A.id, activeStudentId]
      );
      expect(classSnapshot.rows[0].enrollment_snapshot.sectionId).toBe(section1AId);
    });

    it('rechaza asignaciones concurrentes solapadas en PostgreSQL dejando exactamente una ganadora', async () => {
      const results = await Promise.allSettled([
        studentService.createEnrollment(adminAccountId, schoolId, {
          studentId: activeStudentId,
          academicYearId,
          sectionId: section1AId,
          validFrom: '2026-03-01',
          reason: 'Asignación concurrente A hacia 1A',
        }),
        studentService.createEnrollment(adminAccountId, schoolId, {
          studentId: activeStudentId,
          academicYearId,
          sectionId: section1BId,
          validFrom: '2026-03-01',
          reason: 'Asignación concurrente B hacia 1B',
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictError);

      const rows = await pool.query(
        `SELECT id FROM app.enrollments WHERE school_id = $1 AND student_id = $2 AND academic_year_id = $3 AND status = 'ACTIVE'`,
        [schoolId, activeStudentId, academicYearId]
      );
      expect(rows.rows).toHaveLength(1);

      // Verificación directa en PostgreSQL: el trigger de exclusión rechaza rangos solapados con SQLSTATE 23P01
      await expect(
        pool.query(
          `INSERT INTO app.enrollments (
             school_id, academic_year_id, student_id, section_id, valid_from, valid_to, status, reason, version
           ) VALUES ($1, $2, $3, $4, '2026-04-01', '2026-06-01', 'TRANSFERRED', 'Intento directo solapado en BD', 1)`,
          [schoolId, academicYearId, activeStudentId, section1BId]
        )
      ).rejects.toMatchObject({ code: '23P01' });
    });

    it('rechaza fechas fuera del año lectivo y cambios sobre años cerrados', async () => {
      await expect(
        studentService.createEnrollment(adminAccountId, schoolId, {
          studentId: activeStudentId,
          academicYearId,
          sectionId: section1AId,
          validFrom: '2026-02-15',
          reason: 'Fecha anterior al inicio del año lectivo',
        })
      ).rejects.toThrow(ValidationError);

      const enrollment = await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación dentro del año lectivo',
      });

      await pool.query(`UPDATE app.academic_years SET status = 'CLOSED', version = version + 1 WHERE id = $1`, [academicYearId]);

      await expect(
        studentService.changeEnrollment(adminAccountId, schoolId, enrollment.id, {
          newSectionId: section1BId,
          effectiveDate: '2026-05-01',
          expectedVersion: 1,
          reason: 'Intento de cambio en año lectivo ya cerrado',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('exige autorización por objeto: apoderado solo consulta historial de su estudiante vinculado y no consulta el padrón general', async () => {
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación estudiante 1',
      });
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: secondStudentId,
        academicYearId,
        sectionId: section1BId,
        validFrom: '2026-03-01',
        reason: 'Asignación estudiante 2',
      });

      const guardianRow = await pool.query(
        `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, email, status)
         VALUES ($1, $2, 'Apoderado', 'Stu03', $3, 'ACTIVE')
         RETURNING id`,
        [schoolId, guardianAccountId, guardianEmail]
      );
      await pool.query(
        `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, valid_from, status)
         VALUES ($1, $2, $3, 'LEGAL_GUARDIAN', '2026-01-01', 'ACTIVE')`,
        [schoolId, guardianRow.rows[0].id, activeStudentId]
      );

      // Puede consultar el historial de su propio hijo vinculado
      const ownHistory = await studentService.listEnrollmentHistory(guardianAccountId, schoolId, activeStudentId);
      expect(ownHistory).toHaveLength(1);
      const ownAtDate = await studentService.getEnrollmentAtDate(guardianAccountId, schoolId, activeStudentId, '2026-04-01');
      expect(ownAtDate?.sectionId).toBe(section1AId);

      // NO puede consultar el historial de un estudiante ajeno
      await expect(
        studentService.listEnrollmentHistory(guardianAccountId, schoolId, secondStudentId)
      ).rejects.toThrow(ForbiddenError);
      await expect(
        studentService.getEnrollmentAtDate(guardianAccountId, schoolId, secondStudentId, '2026-04-01')
      ).rejects.toThrow(ForbiddenError);

      // Ni docente ni apoderado pueden listar el padrón administrativo general
      await expect(studentService.listRoster(teacherAccountId, schoolId, { academicYearId })).rejects.toThrow(ForbiddenError);
      await expect(studentService.listRoster(guardianAccountId, schoolId, { academicYearId })).rejects.toThrow(ForbiddenError);
    });

    it('conserva al estudiante en puerta y aula de su sección saliente antes de la fecha efectiva de cambio y evita fugas entre años o extensión silenciosa de validTo', async () => {
      // 1. Cambio futuro programado (1A -> 1B efectivo 2026-03-16): el 2026-03-12 sigue apareciendo en puerta y aula de 1A
      const enr = await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: activeStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        reason: 'Asignación inicial 1A antes de cambio programado',
      });
      await studentService.changeEnrollment(adminAccountId, schoolId, enr.id, {
        newSectionId: section1BId,
        effectiveDate: '2026-03-16',
        expectedVersion: 1,
        reason: 'Cambio confirmado vigente desde 2026-03-16 hacia 1B',
      });

      const gateBefore = await gateService.createGateDay(adminAccountId, schoolId, {
        schoolDay: '2026-03-12',
        shiftId,
      });
      const gateRows = await pool.query(
        `SELECT section_id FROM app.gate_expected WHERE gate_day_id = $1 AND student_id = $2`,
        [gateBefore.id, activeStudentId]
      );
      expect(gateRows.rows).toHaveLength(1);
      expect(gateRows.rows[0].section_id).toBe(section1AId);

      const classBefore = await classroomService.listClassSessions(adminAccountId, schoolId, {
        schoolDay: '2026-03-12',
        sectionId: section1AId,
      });
      const classRows = await pool.query(
        `SELECT student_id FROM app.class_roster WHERE session_id = $1 AND student_id = $2`,
        [classBefore.items[0].id, activeStudentId]
      );
      expect(classRows.rows).toHaveLength(1);

      // 2. No extender silenciosamente un validTo acotado en changeEnrollment
      const bounded = await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: secondStudentId,
        academicYearId,
        sectionId: section1AId,
        validFrom: '2026-03-01',
        validTo: '2026-04-30',
        reason: 'Asignación acotada al primer bimestre',
      });
      await expect(
        studentService.changeEnrollment(adminAccountId, schoolId, bounded.id, {
          newSectionId: section1BId,
          effectiveDate: '2026-06-01',
          expectedVersion: 1,
          reason: 'Intento de extender vigencia acotada hacia junio',
        })
      ).rejects.toThrow(ValidationError);

      // 3. Una asignación abierta de un año cerrado previo no se filtra a fechas de otro año en getEnrollmentAtDate
      const prevYear = await structureService.createYear(adminAccountId, schoolId, {
        name: 'Año Lectivo 2025',
        startDate: '2025-03-01',
        endDate: '2025-12-20',
      });
      const prevSec = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SECTION',
        name: '1.° A 2025',
        code: '1A25',
        academicYearId: prevYear.id,
        gradeId,
        shiftId,
      });
      const studentOnly2025 = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-2025-ONLY',
        givenNames: 'EstudiantePrevio',
        familyNames: 'SinteticoC',
      });
      await studentService.createEnrollment(adminAccountId, schoolId, {
        studentId: studentOnly2025.id,
        academicYearId: prevYear.id,
        sectionId: prevSec.id,
        validFrom: '2025-03-01',
        reason: 'Padrón año anterior 2025 con vigencia abierta',
      });
      await pool.query(`UPDATE app.academic_years SET status = 'CLOSED', version = version + 1 WHERE id = $1`, [prevYear.id]);

      const leakedIn2026 = await studentService.getEnrollmentAtDate(adminAccountId, schoolId, studentOnly2025.id, '2026-04-01');
      expect(leakedIn2026).toBeNull();
      const validIn2025 = await studentService.getEnrollmentAtDate(adminAccountId, schoolId, studentOnly2025.id, '2025-06-15');
      expect(validIn2025?.sectionId).toBe(prevSec.id);
    });
  });
});
