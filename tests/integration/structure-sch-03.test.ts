import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import {
  ForbiddenError,
  ValidationError,
  ConflictError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

describe('T-SCH-03: Horarios versionados independientes de puerta y aula (RF-SCH-03, TC-SCH-03-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;

  const schoolId = '00000000-0000-4000-8000-000000000004';
  const adminEmail = 'admin.sch03@colegio.edu.pe';
  const adminPassword = 'AdminPasswordSch03!';
  let adminAccountId: string;

  const teacherEmail = 'docente.sch03@colegio.edu.pe';
  let teacherAccountId: string;

  let yearId: string;
  let shiftMananaId: string;
  let shiftTardeId: string;
  let secPrim1AId: string;
  let secSec3BId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);

    // 1. Preparar colegio
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Horarios Test', 'America/Lima', 'ACTIVE', 'soporte@colegio.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpiar datos de este colegio
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.room_assignments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.physical_rooms WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 3. Limpiar y recrear cuentas
    await pool.query(
      `DELETE FROM app.account_roles WHERE account_id IN (
        SELECT id FROM app.accounts WHERE email IN ($1, $2)
      )`,
      [adminEmail, teacherEmail]
    );
    await pool.query(`DELETE FROM app.accounts WHERE email IN ($1, $2)`, [adminEmail, teacherEmail]);

    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Horarios', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-03-01')`,
      [adminAccountId, schoolId]
    );

    const teacherHashed = authService.hashPassword('TeacherPass123!');
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Profesor', 'Docente', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')`,
      [teacherAccountId, schoolId]
    );

    // 4. Crear estructura escolar básica
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    yearId = yearRes.rows[0].id;

    // Niveles: Primaria y Secundaria
    const primRes = await pool.query(
      `INSERT INTO app.levels (school_id, code, name, version)
       VALUES ($1, 'PRIMARIA', 'Educación Primaria', 1)
       RETURNING id`,
      [schoolId]
    );
    const primId = primRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.levels (school_id, code, name, version)
       VALUES ($1, 'SECUNDARIA', 'Educación Secundaria', 1)
       RETURNING id`,
      [schoolId]
    );
    const secId = secRes.rows[0].id;

    // Grados
    const g1Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name, version)
       VALUES ($1, $2, '1_PRIM', '1.° Primaria', 1)
       RETURNING id`,
      [schoolId, primId]
    );
    const grade1PrimId = g1Res.rows[0].id;

    const g3Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name, version)
       VALUES ($1, $2, '3_SEC', '3.° Secundaria', 1)
       RETURNING id`,
      [schoolId, secId]
    );
    const grade3SecId = g3Res.rows[0].id;

    // Turnos: Mañana (Primaria) y Tarde (Secundaria)
    const shMRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name, version)
       VALUES ($1, $2, 'MANANA', 'Turno Mañana', 1)
       RETURNING id`,
      [schoolId, primId]
    );
    shiftMananaId = shMRes.rows[0].id;

    const shTRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name, version)
       VALUES ($1, $2, 'TARDE', 'Turno Tarde', 1)
       RETURNING id`,
      [schoolId, secId]
    );
    shiftTardeId = shTRes.rows[0].id;

    // Secciones
    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, code, name, version)
       VALUES ($1, $2, $3, $4, '1_A', '1.° A Primaria', 1)
       RETURNING id`,
      [schoolId, yearId, grade1PrimId, shiftMananaId]
    );
    secPrim1AId = sec1Res.rows[0].id;

    const sec3Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, code, name, version)
       VALUES ($1, $2, $3, $4, '3_B', '3.° B Secundaria', 1)
       RETURNING id`,
      [schoolId, yearId, grade3SecId, shiftTardeId]
    );
    secSec3BId = sec3Res.rows[0].id;
  });

  it('DEC-17 rechaza nuevos horarios de aula sin crear registros', async () => {
    await expect(structureService.createSchedule(adminAccountId, schoolId, {
      context: 'CLASS',
      scopeType: 'SECTION',
      scopeId: secPrim1AId,
      effectiveFrom: '2026-03-01',
      openTime: '07:50:00',
      lateFrom: '08:00:00',
      closeTime: '08:30:00',
      punctualityMode: 'ROLL_CALL',
    })).rejects.toThrow('El aula no requiere horarios configurados');
    const result = await pool.query("SELECT count(*)::int AS n FROM app.schedules WHERE school_id = $1 AND context = 'CLASS'", [schoolId]);
    expect(result.rows[0].n).toBe(0);
  });

  it('DEC-17 conserva el horario de aula histórico y rechaza su reemplazo', async () => {
    const inserted = await pool.query(
      `INSERT INTO app.schedules (school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode)
       VALUES ($1, 'CLASS', 'SECTION', $2, '2026-03-01', '07:50', '08:00', '08:30', 'ROLL_CALL') RETURNING id`,
      [schoolId, secPrim1AId],
    );
    const scheduleId = inserted.rows[0].id;
    await expect(structureService.supersedeSchedule(adminAccountId, schoolId, scheduleId, {
      effectiveFrom: '2026-06-01', openTime: '08:00', lateFrom: '08:10', closeTime: '08:40',
      expectedVersion: 1, reason: 'Cambio de horario de prueba',
    })).rejects.toThrow('El aula no requiere horarios configurados');
    const result = await pool.query("SELECT status, version, effective_to FROM app.schedules WHERE school_id = $1 AND context = 'CLASS'", [schoolId]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ status: 'ACTIVE', version: 1, effective_to: null });
  });

  describe('TC-SCH-03-P: Horarios de puerta e historial de aula', () => {
    it('debe configurar y versionar horarios de puerta conservando la consulta del historial de aula', async () => {
      // 1. Horario de PUERTA para Turno Mañana (GATE / SHIFT / AT_ARRIVAL)
      const gateManana = await structureService.createSchedule(adminAccountId, schoolId, {
        context: 'GATE',
        scopeType: 'SHIFT',
        scopeId: shiftMananaId,
        effectiveFrom: '2026-03-01',
        openTime: '07:00:00',
        lateFrom: '07:45:00',
        closeTime: '08:30:00',
        punctualityMode: 'AT_ARRIVAL',
      });

      expect(gateManana.id).toBeDefined();
      expect(gateManana.context).toBe('GATE');
      expect(gateManana.scopeType).toBe('SHIFT');
      expect(gateManana.scopeId).toBe(shiftMananaId);
      expect(gateManana.punctualityMode).toBe('AT_ARRIVAL');
      expect(gateManana.version).toBe(1);
      expect(gateManana.status).toBe('ACTIVE');

      // Horarios de aula existentes antes de DEC-17 permanecen consultables.
      const historical = await pool.query(
        `INSERT INTO app.schedules (school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode)
         VALUES ($1, 'CLASS', 'SECTION', $2, '2026-03-01', '07:50', '08:00', '08:30', 'ROLL_CALL') RETURNING id`,
        [schoolId, secPrim1AId],
      );
      const classPrim1A = await structureService.getSchedule(adminAccountId, schoolId, historical.rows[0].id);

      expect(classPrim1A.id).toBeDefined();
      expect(classPrim1A.context).toBe('CLASS');
      expect(classPrim1A.scopeType).toBe('SECTION');
      expect(classPrim1A.scopeId).toBe(secPrim1AId);
      expect(classPrim1A.punctualityMode).toBe('ROLL_CALL');
      expect(classPrim1A.version).toBe(1);

      // 3. Horario de PUERTA para Turno Tarde (Secundaria)
      const gateTarde = await structureService.createSchedule(adminAccountId, schoolId, {
        context: 'GATE',
        scopeType: 'SHIFT',
        scopeId: shiftTardeId,
        effectiveFrom: '2026-03-01',
        openTime: '12:30:00',
        lateFrom: '13:00:00',
        closeTime: '13:45:00',
        punctualityMode: 'AT_ARRIVAL',
      });
      expect(gateTarde.context).toBe('GATE');

      // 5. Recuperación y listado de horarios
      const fetchedGate = await structureService.getSchedule(adminAccountId, schoolId, gateManana.id);
      expect(fetchedGate.id).toBe(gateManana.id);
      expect(fetchedGate.openTime).toBe('07:00:00');

      const gateList = await structureService.listSchedules(adminAccountId, schoolId, {
        context: 'GATE',
      });
      expect(gateList.items.length).toBe(2);

      const classList = await structureService.listSchedules(adminAccountId, schoolId, {
        context: 'CLASS',
      });
      expect(classList.items.length).toBe(1);

      // 6. Versionado hacia el futuro (supersedeSchedule):
      // A partir de invierno (2026-06-01), se ajusta horario de puerta turno mañana:
      // Apertura 07:15, tarde desde 08:00, cierre 08:45
      const supersededGate = await structureService.supersedeSchedule(
        adminAccountId,
        schoolId,
        gateManana.id,
        {
          effectiveFrom: '2026-06-01',
          openTime: '07:15:00',
          lateFrom: '08:00:00',
          closeTime: '08:45:00',
          expectedVersion: 1,
          reason: 'Ajuste de horario por temporada de invierno escolar',
        }
      );

      // Nuevo horario tiene versión 2 y vigencia desde 2026-06-01
      expect(supersededGate.version).toBe(2);
      expect(supersededGate.effectiveFrom).toBe('2026-06-01');
      expect(supersededGate.effectiveTo).toBeNull();
      expect(supersededGate.openTime).toBe('07:15:00');
      expect(supersededGate.lateFrom).toBe('08:00:00');
      expect(supersededGate.closeTime).toBe('08:45:00');
      expect(supersededGate.status).toBe('ACTIVE');

      // El horario previo (versión 1) quedó cerrado al 2026-05-31 y SUPERSEDED, conservando la historia
      const oldSchedule = await structureService.getSchedule(adminAccountId, schoolId, gateManana.id);
      expect(oldSchedule.version).toBe(1);
      expect(oldSchedule.effectiveTo).toBe('2026-05-31');
      expect(oldSchedule.status).toBe('SUPERSEDED');
      expect(oldSchedule.openTime).toBe('07:00:00');
    });
  });

  describe('TC-SCH-03-N: Validaciones estrictas, concurrencia y permisos', () => {
    it('debe rechazar horarios con orden de tiempos invertido o inconsistente', async () => {
      // openTime >= lateFrom
      await expect(
        structureService.createSchedule(adminAccountId, schoolId, {
          context: 'GATE',
          scopeType: 'SHIFT',
          scopeId: shiftMananaId,
          effectiveFrom: '2026-03-01',
          openTime: '08:00:00',
          lateFrom: '07:45:00',
          closeTime: '08:30:00',
          punctualityMode: 'AT_ARRIVAL',
        })
      ).rejects.toThrow(ValidationError);

      // lateFrom > closeTime
      await expect(
        structureService.createSchedule(adminAccountId, schoolId, {
          context: 'GATE',
          scopeType: 'SHIFT',
          scopeId: shiftMananaId,
          effectiveFrom: '2026-03-01',
          openTime: '07:00:00',
          lateFrom: '09:00:00',
          closeTime: '08:30:00',
          punctualityMode: 'AT_ARRIVAL',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar incoherencia entre context, scopeType y punctualityMode', async () => {
      // GATE con ROLL_CALL (debe ser AT_ARRIVAL)
      await expect(
        structureService.createSchedule(adminAccountId, schoolId, {
          context: 'GATE',
          scopeType: 'SHIFT',
          scopeId: shiftMananaId,
          effectiveFrom: '2026-03-01',
          openTime: '07:00:00',
          lateFrom: '07:45:00',
          closeTime: '08:30:00',
          punctualityMode: 'ROLL_CALL',
        })
      ).rejects.toThrow(ValidationError);

      // CLASS con SHIFT (debe ser SECTION)
      await expect(
        structureService.createSchedule(adminAccountId, schoolId, {
          context: 'CLASS',
          scopeType: 'SHIFT',
          scopeId: shiftMananaId,
          effectiveFrom: '2026-03-01',
          openTime: '07:50:00',
          lateFrom: '08:00:00',
          closeTime: '08:30:00',
          punctualityMode: 'ROLL_CALL',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar creación si scopeId no existe en la base de datos', async () => {
      const nonExistentScopeId = '00000000-0000-0000-0000-000000000999';
      await expect(
        structureService.createSchedule(adminAccountId, schoolId, {
          context: 'GATE',
          scopeType: 'SHIFT',
          scopeId: nonExistentScopeId,
          effectiveFrom: '2026-03-01',
          openTime: '07:00:00',
          lateFrom: '07:45:00',
          closeTime: '08:30:00',
          punctualityMode: 'AT_ARRIVAL',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar supersedeSchedule si expectedVersion no coincide (conflicto optimista)', async () => {
      const schedule = await structureService.createSchedule(adminAccountId, schoolId, {
        context: 'GATE',
        scopeType: 'SHIFT',
        scopeId: shiftMananaId,
        effectiveFrom: '2026-03-01',
        openTime: '07:00:00',
        lateFrom: '07:45:00',
        closeTime: '08:30:00',
        punctualityMode: 'AT_ARRIVAL',
      });

      await expect(
        structureService.supersedeSchedule(adminAccountId, schoolId, schedule.id, {
          effectiveFrom: '2026-06-01',
          openTime: '07:15:00',
          lateFrom: '08:00:00',
          closeTime: '08:45:00',
          expectedVersion: 99, // Versión obsoleta
          reason: 'Ajuste de horario con versión errónea',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar supersedeSchedule si effectiveFrom no es posterior al inicio actual', async () => {
      const schedule = await structureService.createSchedule(adminAccountId, schoolId, {
        context: 'GATE',
        scopeType: 'SHIFT',
        scopeId: shiftMananaId,
        effectiveFrom: '2026-03-01',
        openTime: '07:00:00',
        lateFrom: '07:45:00',
        closeTime: '08:30:00',
        punctualityMode: 'AT_ARRIVAL',
      });

      // Misma fecha o anterior (no retroactividad)
      await expect(
        structureService.supersedeSchedule(adminAccountId, schoolId, schedule.id, {
          effectiveFrom: '2026-02-15',
          openTime: '07:15:00',
          lateFrom: '08:00:00',
          closeTime: '08:45:00',
          expectedVersion: 1,
          reason: 'Intento de modificar retroactivamente',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar operaciones a usuarios sin rol ADMIN (ForbiddenError)', async () => {
      // TEACHER intentando crear horario
      await expect(
        structureService.createSchedule(teacherAccountId, schoolId, {
          context: 'GATE',
          scopeType: 'SHIFT',
          scopeId: shiftMananaId,
          effectiveFrom: '2026-03-01',
          openTime: '07:00:00',
          lateFrom: '07:45:00',
          closeTime: '08:30:00',
          punctualityMode: 'AT_ARRIVAL',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
