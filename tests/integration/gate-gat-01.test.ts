import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-GAT-01: Jornadas y padrón de puerta (RF-GAT-01, TC-GAT-01-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000029';
  const otherSchoolId = '00000000-0000-4000-8000-000000000030';
  const adminEmail = 'admin.gat01@colegio-test.edu.pe';
  const adminPassword = 'AdminPasswordGat01!';
  const teacherEmail = 'docente.gat01@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAccountId: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let levelSecundariaId: string;
  let shiftMananaId: string;
  let shiftTardeId: string;
  let sectionPrimariaAId: string;
  let sectionSecundariaBId: string;

  let studentPrimariaId: string;
  let studentSecundariaId: string;

  async function createAccount(
    email: string,
    pass: string,
    role: string,
    gNames: string,
    fNames: string,
    targetSchoolId: string = schoolId
  ) {
    const passwordHash = authService.hashPassword(pass);
    const res = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, $2, $3, TRUE, 1, $4)
      ON CONFLICT (email) DO UPDATE SET password_hash = $4, active = TRUE
      RETURNING id`,
      [email, gNames, fNames, passwordHash]
    );
    const id = res.rows[0].id;
    await pool.query(`DELETE FROM app.account_roles WHERE account_id = $1`, [id]);
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, $3, '2026-01-01')`,
      [id, targetSchoolId, role]
    );
    return { id, email };
  }

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-02T07:00:00.000Z'); // Lunes 2 de marzo de 2026 a las 07:00
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    gateService = new GateService(pool, clock, authService, structureService);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Puerta Test', 'America/Lima', 'ACTIVE', 'soporte@puertatest.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Puerta Test', 'America/Lima', 'ACTIVE', 'soporte@otropueratest.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.exemptions WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const adminAccount = await createAccount(adminEmail, adminPassword, 'ADMIN', 'Admin', 'Puerta');
    adminAccountId = adminAccount.id;

    const teacherAccount = await createAccount(teacherEmail, 'TeacherPasswordGat01!', 'TEACHER', 'Docente', 'Puerta');
    teacherAccountId = teacherAccount.id;

    // 4. Crear estructura escolar (Año 2026, Primaria/Mañana y Secundaria/Tarde)
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    // Nivel Primaria
    const primRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    levelPrimariaId = primRes.rows[0].id;

    // Nivel Secundaria
    const secRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Secundaria', 'SEC', 1)
       RETURNING id`,
      [schoolId]
    );
    levelSecundariaId = secRes.rows[0].id;

    // Turno Mañana (para Primaria)
    const shiftMRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Mañana', 'MAN', 1)
       RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    shiftMananaId = shiftMRes.rows[0].id;

    // Turno Tarde (para Secundaria)
    const shiftTRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Tarde', 'TAR', 1)
       RETURNING id`,
      [schoolId, levelSecundariaId]
    );
    shiftTardeId = shiftTRes.rows[0].id;

    // Grado 1.° Primaria
    const grade1PRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '1.° de Primaria', '1PRI', 1)
       RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    const grade1PrimId = grade1PRes.rows[0].id;

    // Grado 3.° Secundaria
    const grade3SRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '3.° de Secundaria', '3SEC', 1)
       RETURNING id`,
      [schoolId, levelSecundariaId]
    );
    const grade3SecId = grade3SRes.rows[0].id;

    // Sección Primaria (Mañana)
    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Sección 1.° A', '1PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, grade1PrimId, shiftMananaId]
    );
    sectionPrimariaAId = sec1Res.rows[0].id;

    // Sección Secundaria (Tarde)
    const sec2Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Sección 3.° B', '3SEC-B', 1)
       RETURNING id`,
      [schoolId, academicYearId, grade3SecId, shiftTardeId]
    );
    sectionSecundariaBId = sec2Res.rows[0].id;

    // Horarios de puerta para Mañana y Tarde
    await structureService.createSchedule(adminAccountId, schoolId, {
      context: 'GATE',
      scopeType: 'SHIFT',
      scopeId: shiftMananaId,
      effectiveFrom: '2026-03-02',
      openTime: '07:30',
      lateFrom: '08:00',
      closeTime: '08:30',
      punctualityMode: 'AT_ARRIVAL',
    });

    await structureService.createSchedule(adminAccountId, schoolId, {
      context: 'GATE',
      scopeType: 'SHIFT',
      scopeId: shiftTardeId,
      effectiveFrom: '2026-03-02',
      openTime: '12:30',
      lateFrom: '13:00',
      closeTime: '13:30',
      punctualityMode: 'AT_ARRIVAL',
    });

    // 5. Crear estudiantes y matricularlos
    const s1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-PRI-01',
      givenNames: 'Mateo',
      familyNames: 'Gomez Paz',
    });
    studentPrimariaId = s1.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, studentPrimariaId, sectionPrimariaAId, academicYearId]
    );

    const s2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-SEC-01',
      givenNames: 'Lucia',
      familyNames: 'Mendez Vega',
    });
    studentSecundariaId = s2.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, studentSecundariaId, sectionSecundariaBId, academicYearId]
    );
  });

  describe('TC-GAT-01-P: Escenario Positivo — Jornadas independientes por turno y padrón fijado (Snapshot)', () => {
    it('opens the shift with only the selected academic year roster', async () => {
      const oldYear = await pool.query(
        `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
         VALUES ($1, 'Prior year', '2025-03-01', '2026-03-02', 'CLOSED') RETURNING id`,
        [schoolId]
      );
      const oldSection = await pool.query(
        `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code)
         SELECT school_id, $2, grade_id, shift_id, name, 'OLD-1PRI-A'
         FROM app.sections WHERE id = $1 RETURNING id`,
        [sectionPrimariaAId, oldYear.rows[0].id]
      );
      await pool.query(
        `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status)
         VALUES ($1, $2, $3, $4, '2025-03-01', 'ACTIVE')`,
        [schoolId, studentSecundariaId, oldSection.rows[0].id, oldYear.rows[0].id]
      );

      const gateDay = await gateService.createGateDay(adminAccountId, schoolId, {
        shiftId: shiftMananaId, schoolDay: '2026-03-02',
      });
      const roster = await gateService.getGateExpectedRoster(adminAccountId, schoolId, gateDay.id);

      expect(gateDay.totalExpected).toBe(1);
      expect(roster.map((row) => row.studentId)).toEqual([studentPrimariaId]);
    });

    it('keeps a previously opened shift in history when its academic year changes', async () => {
      const gateDay = await gateService.createGateDay(adminAccountId, schoolId, {
        shiftId: shiftMananaId, schoolDay: '2026-03-02',
      });
      const point = await pool.query(
        `INSERT INTO app.gate_points (school_id, code, name, active, version)
         VALUES ($1, 'PILOT', 'Main gate', TRUE, 1) RETURNING id`, [schoolId]
      );
      await pool.query(`UPDATE app.academic_years SET status = 'CLOSED' WHERE id = $1`, [academicYearId]);
      await pool.query(
        `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
         VALUES ($1, 'Replacement year', '2026-03-02', '2026-12-20', 'OPEN')`, [schoolId]
      );

      const console = await gateService.getGateConsoleState(adminAccountId, schoolId);
      expect(console.shifts.find((shift) => shift.id === shiftMananaId)?.gateDay).toBeNull();
      await expect(gateService.createScanContext(adminAccountId, schoolId, {
        gateDayId: gateDay.id, gatePointId: point.rows[0].id, cameraGranted: true,
      })).rejects.toMatchObject({ code: 'ATTENDANCE_YEAR_MISMATCH' });

      const historicalRoster = await gateService.getGateExpectedRoster(adminAccountId, schoolId, gateDay.id);
      expect(historicalRoster.map((row) => row.studentId)).toEqual([studentPrimariaId]);
    });

    it('debe crear jornadas independientes para turno mañana y turno tarde con su propio padrón esperado', async () => {
      // 1. Abrir jornada de puerta para el Turno Mañana el lunes 2026-03-02
      const gateDayManana = await gateService.createGateDay(adminAccountId, schoolId, {
        shiftId: shiftMananaId,
        schoolDay: '2026-03-02',
      });

      expect(gateDayManana.id).toBeDefined();
      expect(gateDayManana.shiftId).toBe(shiftMananaId);
      expect(gateDayManana.schoolDay).toBe('2026-03-02');
      expect(gateDayManana.state).toBe('OPEN');
      expect(gateDayManana.totalExpected).toBe(1);
      expect(gateDayManana.totalExempt).toBe(0);

      // Verificar que el padrón de la mañana contiene exclusivamente al estudiante de Primaria
      const rosterManana = await gateService.getGateExpectedRoster(adminAccountId, schoolId, gateDayManana.id);
      expect(rosterManana).toHaveLength(1);
      expect(rosterManana[0].studentId).toBe(studentPrimariaId);
      expect(rosterManana[0].exempt).toBe(false);

      // 2. Abrir jornada de puerta para el Turno Tarde el mismo día 2026-03-02
      const gateDayTarde = await gateService.createGateDay(adminAccountId, schoolId, {
        shiftId: shiftTardeId,
        schoolDay: '2026-03-02',
      });

      expect(gateDayTarde.id).toBeDefined();
      expect(gateDayTarde.shiftId).toBe(shiftTardeId);
      expect(gateDayTarde.state).toBe('OPEN');
      expect(gateDayTarde.totalExpected).toBe(1);

      // Verificar que el padrón de la tarde contiene exclusivamente al estudiante de Secundaria
      const rosterTarde = await gateService.getGateExpectedRoster(adminAccountId, schoolId, gateDayTarde.id);
      expect(rosterTarde).toHaveLength(1);
      expect(rosterTarde[0].studentId).toBe(studentSecundariaId);
    });

    it('debe registrar exenciones y reflejarlas en el padrón esperado inmutable (exempt = true)', async () => {
      // 1. Crear exención para el estudiante de primaria para el 2026-03-02
      await gateService.createExemption(adminAccountId, schoolId, {
        studentId: studentPrimariaId,
        context: 'GATE',
        startDate: '2026-03-02',
        endDate: '2026-03-02',
        reason: 'Permiso médico programado matutino',
      });

      // 2. Abrir jornada de puerta
      const gateDay = await gateService.createGateDay(adminAccountId, schoolId, {
        shiftId: shiftMananaId,
        schoolDay: '2026-03-02',
      });

      expect(gateDay.totalExpected).toBe(1);
      expect(gateDay.totalExempt).toBe(1);

      const roster = await gateService.getGateExpectedRoster(adminAccountId, schoolId, gateDay.id);
      expect(roster[0].studentId).toBe(studentPrimariaId);
      expect(roster[0].exempt).toBe(true);
      expect(roster[0].exemptionReason).toContain('Permiso médico');
    });

    it('el padrón esperado debe ser un snapshot inmutable fijado al momento de abrir la jornada', async () => {
      // 1. Abrir jornada con 1 estudiante de primaria
      const gateDay = await gateService.createGateDay(adminAccountId, schoolId, {
        shiftId: shiftMananaId,
        schoolDay: '2026-03-02',
      });
      expect(gateDay.totalExpected).toBe(1);

      // 2. Matricular un nuevo estudiante en primaria DESPUÉS de abrir la jornada
      const s3 = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-PRI-NUEVO',
        givenNames: 'Alonso',
        familyNames: 'Castro Vega',
      });
      await pool.query(
        `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
         VALUES ($1, $2, $3, $4, '2026-03-02', 'ACTIVE', 1)`,
        [schoolId, s3.id, sectionPrimariaAId, academicYearId]
      );

      // 3. El padrón esperado de la jornada permanece inmutable (1 estudiante)
      const currentGateDay = await gateService.getGateDay(adminAccountId, schoolId, gateDay.id);
      expect(currentGateDay.totalExpected).toBe(1);

      const roster = await gateService.getGateExpectedRoster(adminAccountId, schoolId, gateDay.id);
      expect(roster).toHaveLength(1);
      expect(roster[0].studentId).toBe(studentPrimariaId);
    });
  });

  describe('TC-GAT-01-N: Escenario Negativo — Día no lectivo, duplicados, turnos vacíos y permisos', () => {
    it('ST04 rejects the suspended shift while the other shift remains independently openable', async () => {
      const override = await pool.query(`INSERT INTO app.calendar_overrides(school_id,academic_year_id,start_date,end_date,scope_type,scope_id,kind,precedence,reason,is_school_day)
        VALUES($1,$2,'2026-03-02','2026-03-02','SHIFT',$3,'NON_SCHOOL_DAY',3,'Synthetic scoped suspension',false) RETURNING id`, [schoolId, academicYearId, shiftMananaId]);
      try {
        await expect(gateService.createGateDay(adminAccountId, schoolId, { shiftId: shiftMananaId, schoolDay: '2026-03-02' })).rejects.toThrow(ValidationError);
        const afternoon = await gateService.createGateDay(adminAccountId, schoolId, { shiftId: shiftTardeId, schoolDay: '2026-03-02' });
        expect(afternoon.shiftId).toBe(shiftTardeId);
        expect((await pool.query(`SELECT count(*)::int n FROM app.gate_days WHERE school_id=$1 AND shift_id=$2`, [schoolId, shiftMananaId])).rows[0].n).toBe(0);
      } finally {
        await pool.query(`DELETE FROM app.calendar_overrides WHERE id=$1`, [override.rows[0].id]);
      }
    });
    it('debe rechazar apertura de jornada en un día no lectivo según calendario (domingo o feriado) con ValidationError', async () => {
      // Domingo 2026-03-08 no es día lectivo (WEEKEND)
      await expect(
        gateService.createGateDay(adminAccountId, schoolId, {
          shiftId: shiftMananaId,
          schoolDay: '2026-03-08',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar apertura de jornada duplicada para el mismo colegio, fecha y turno (ConflictError)', async () => {
      await gateService.createGateDay(adminAccountId, schoolId, {
        shiftId: shiftMananaId,
        schoolDay: '2026-03-02',
      });

      // Intento de reabrir la misma jornada
      await expect(
        gateService.createGateDay(adminAccountId, schoolId, {
          shiftId: shiftMananaId,
          schoolDay: '2026-03-02',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar apertura si el turno no tiene estudiantes matriculados (ValidationError)', async () => {
      // Crear nuevo turno vacío sin matrículas
      const emptyShiftRes = await pool.query(
        `INSERT INTO app.shifts (school_id, level_id, name, code, version)
         VALUES ($1, $2, 'Turno Vacío Noche', 'NOC', 1)
         RETURNING id`,
        [schoolId, levelSecundariaId]
      );
      const emptyShiftId = emptyShiftRes.rows[0].id;

      await expect(
        gateService.createGateDay(adminAccountId, schoolId, {
          shiftId: emptyShiftId,
          schoolDay: '2026-03-02',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar apertura de jornada si el actor no tiene rol ADMIN (ForbiddenError)', async () => {
      await expect(
        gateService.createGateDay(teacherAccountId, schoolId, {
          shiftId: shiftMananaId,
          schoolDay: '2026-03-02',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar consulta o creación con turnos de otra institución (NotFoundError)', async () => {
      await expect(
        gateService.createGateDay(adminAccountId, otherSchoolId, {
          shiftId: shiftMananaId,
          schoolDay: '2026-03-02',
        })
      ).rejects.toThrow(ForbiddenError); // admin no es admin de otherSchoolId

      // Si se pasa shiftId ajeno en la escuela del admin
      await expect(
        gateService.createGateDay(adminAccountId, schoolId, {
          shiftId: '00000000-0000-4000-8000-999999999999',
          schoolDay: '2026-03-02',
        })
      ).rejects.toThrow(NotFoundError);
    });
  });
});
