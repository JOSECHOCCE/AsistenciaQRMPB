import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import {
  ForbiddenError,
  ValidationError,
  ConflictError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

describe('T-SCH-04: Calendario escolar y suspensiones (RF-SCH-04, TC-SCH-04-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;

  const schoolId = '00000000-0000-4000-8000-000000000005';
  const adminEmail = 'admin.sch04@colegio.edu.pe';
  const adminPassword = 'AdminPasswordSch04!';
  let adminAccountId: string;

  const teacherEmail = 'docente.sch04@colegio.edu.pe';
  let teacherAccountId: string;

  let yearId: string;
  let primId: string;
  let shiftMananaId: string;
  let secPrim1AId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);

    // 1. Preparar colegio
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Calendario Test', 'America/Lima', 'ACTIVE', 'soporte@colegio.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpiar datos de este colegio
    await pool.query(`DELETE FROM app.calendar_reconciliations WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.calendar_overrides WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]);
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
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Calendario', TRUE, 1, $2)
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

    // 4. Crear estructura básica
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    yearId = yearRes.rows[0].id;

    const levRes = await pool.query(
      `INSERT INTO app.levels (school_id, code, name, version)
       VALUES ($1, 'PRIMARIA', 'Educación Primaria', 1)
       RETURNING id`,
      [schoolId]
    );
    primId = levRes.rows[0].id;

    const shRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name, version)
       VALUES ($1, $2, 'MANANA', 'Turno Mañana', 1)
       RETURNING id`,
      [schoolId, primId]
    );
    shiftMananaId = shRes.rows[0].id;

    const grRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name, version)
       VALUES ($1, $2, '1_PRIM', '1.° Primaria', 1)
       RETURNING id`,
      [schoolId, primId]
    );
    const gradeId = grRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, code, name, version)
       VALUES ($1, $2, $3, $4, '1_A', '1.° A Primaria', 1)
       RETURNING id`,
      [schoolId, yearId, gradeId, shiftMananaId]
    );
    secPrim1AId = secRes.rows[0].id;
  });

  describe('TC-SCH-04-P: Definición de días lectivos, excepciones por ámbito y reconciliación', () => {
    it('debe resolver calendario base, aplicar precedencia explícita y permitir reconciliación y revocación', async () => {
      // 1. Consultar calendario base de la primera semana de clases (2026-03-02 lunes a 2026-03-08 domingo)
      const calBase = await structureService.getCalendar(adminAccountId, schoolId, {
        academicYearId: yearId,
        startDate: '2026-03-02',
        endDate: '2026-03-08',
      });

      expect(calBase.days.length).toBe(7);
      // Lunes a Viernes son lectivos ordinarios
      expect(calBase.days[0].date).toBe('2026-03-02');
      expect(calBase.days[0].isSchoolDay).toBe(true);
      expect(calBase.days[0].dayType).toBe('REGULAR');

      expect(calBase.days[2].date).toBe('2026-03-04');
      expect(calBase.days[2].isSchoolDay).toBe(true);

      // Sábado y Domingo no lectivos por fin de semana
      expect(calBase.days[5].date).toBe('2026-03-07');
      expect(calBase.days[5].isSchoolDay).toBe(false);
      expect(calBase.days[5].dayType).toBe('WEEKEND');

      // 2. Crear una suspensión general institucional para el Miércoles 2026-03-04 (precedencia 1 SCHOOL)
      const overrideSuspension = await structureService.createCalendarOverride(adminAccountId, schoolId, {
        academicYearId: yearId,
        startDate: '2026-03-04',
        endDate: '2026-03-04',
        scopeType: 'SCHOOL',
        kind: 'SUSPENSION',
        reason: 'Suspensión institucional por corte masivo de agua',
        isSchoolDay: false,
      });

      expect(overrideSuspension.id).toBeDefined();
      expect(overrideSuspension.precedence).toBe(1);
      expect(overrideSuspension.status).toBe('ACTIVE');

      // 3. Consultar calendario nuevamente: el Miércoles 2026-03-04 ahora es no lectivo por SUSPENSION
      const calWithSuspension = await structureService.getCalendar(adminAccountId, schoolId, {
        academicYearId: yearId,
        startDate: '2026-03-02',
        endDate: '2026-03-08',
      });
      const miercoles = calWithSuspension.days.find((d) => d.date === '2026-03-04');
      expect(miercoles).toBeDefined();
      expect(miercoles?.isSchoolDay).toBe(false);
      expect(miercoles?.dayType).toBe('SUSPENSION');
      expect(miercoles?.reason).toBe('Suspensión institucional por corte masivo de agua');
      expect(miercoles?.precedence).toBe(1);

      // 4. Precedencia explícita: Sección 1.° A tiene jornada de recuperación el Sábado 2026-03-07 (precedencia 4 SECTION)
      const overrideMakeup = await structureService.createCalendarOverride(adminAccountId, schoolId, {
        academicYearId: yearId,
        startDate: '2026-03-07',
        endDate: '2026-03-07',
        scopeType: 'SECTION',
        scopeId: secPrim1AId,
        kind: 'MAKEUP_DAY',
        reason: 'Jornada sabatina de nivelación para 1.° A',
        isSchoolDay: true,
      });

      expect(overrideMakeup.precedence).toBe(4);

      // Calendario a nivel escuela para el sábado sigue siendo no lectivo
      const calEscuelaSabado = await structureService.getCalendar(adminAccountId, schoolId, {
        academicYearId: yearId,
        startDate: '2026-03-07',
        endDate: '2026-03-07',
      });
      expect(calEscuelaSabado.days[0].isSchoolDay).toBe(false);

      // Pero el calendario consultado para la Sección 1.° A muestra el sábado como LECTIVO con precedencia 4
      const calSeccionSabado = await structureService.getCalendar(adminAccountId, schoolId, {
        academicYearId: yearId,
        startDate: '2026-03-07',
        endDate: '2026-03-07',
        scopeType: 'SECTION',
        scopeId: secPrim1AId,
      });
      expect(calSeccionSabado.days[0].isSchoolDay).toBe(true);
      expect(calSeccionSabado.days[0].dayType).toBe('MAKEUP_DAY');
      expect(calSeccionSabado.days[0].precedence).toBe(4);

      // 6. Revocar override de suspensión
      const revokeRes = await structureService.revokeCalendarOverride(
        adminAccountId,
        schoolId,
        overrideSuspension.id,
        {
          expectedVersion: 1,
          reason: 'Se regulariza el servicio de agua en el distrito',
        }
      );
      expect(revokeRes.status).toBe('OK');

      // Tras revocar, el Miércoles 2026-03-04 vuelve a ser día lectivo REGULAR
      const calRestored = await structureService.getCalendar(adminAccountId, schoolId, {
        academicYearId: yearId,
        startDate: '2026-03-04',
        endDate: '2026-03-04',
      });
      expect(calRestored.days[0].isSchoolDay).toBe(true);
      expect(calRestored.days[0].dayType).toBe('REGULAR');
    });
  });

  describe('TC-SCH-04-N: Reglas de rechazo y consistencia', () => {
    it('ST04 refuses to revoke a date that has passed without altering its stored override', async () => {
      const override = await structureService.createCalendarOverride(adminAccountId, schoolId, {
        academicYearId: yearId, startDate: '2026-03-04', endDate: '2026-03-04',
        scopeType: 'SCHOOL', kind: 'NON_SCHOOL_DAY', reason: 'Synthetic future exception', isSchoolDay: false,
      });
      clock.set('2026-03-05T15:00:00Z');
      await expect(structureService.revokeCalendarOverride(adminAccountId, schoolId, override.id, {
        expectedVersion: 1, reason: 'Synthetic historical mutation',
      })).rejects.toThrow(ValidationError);
      expect((await pool.query(`SELECT status,version FROM app.calendar_overrides WHERE id=$1`, [override.id])).rows[0])
        .toEqual({ status: 'ACTIVE', version: 1 });
    });
    it('debe rechazar excepciones contradictorias de igual precedencia en el mismo ámbito', async () => {
      // Crear una primera excepción en SCHOOL que declara NO lectivo
      await structureService.createCalendarOverride(adminAccountId, schoolId, {
        academicYearId: yearId,
        startDate: '2026-05-01',
        endDate: '2026-05-01',
        scopeType: 'SCHOOL',
        kind: 'HOLIDAY',
        reason: 'Feriado por Día del Trabajo institucional',
        isSchoolDay: false,
      });

      // Intento de crear otra excepción en SCHOOL para la misma fecha que declare lectivo (isSchoolDay = true)
      await expect(
        structureService.createCalendarOverride(adminAccountId, schoolId, {
          academicYearId: yearId,
          startDate: '2026-05-01',
          endDate: '2026-05-01',
          scopeType: 'SCHOOL',
          kind: 'MAKEUP_DAY',
          reason: 'Intento contradictorio de imponer día lectivo',
          isSchoolDay: true,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar fechas invertidas (startDate > endDate)', async () => {
      await expect(
        structureService.createCalendarOverride(adminAccountId, schoolId, {
          academicYearId: yearId,
          startDate: '2026-06-15',
          endDate: '2026-06-10', // Invertido
          scopeType: 'SCHOOL',
          kind: 'SUSPENSION',
          reason: 'Suspensión con fechas inválidas',
          isSchoolDay: false,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar ámbito no SCHOOL sin scopeId o con scopeId inexistente', async () => {
      // Falta scopeId en SECTION
      await expect(
        structureService.createCalendarOverride(adminAccountId, schoolId, {
          academicYearId: yearId,
          startDate: '2026-07-01',
          endDate: '2026-07-01',
          scopeType: 'SECTION',
          kind: 'SUSPENSION',
          reason: 'Suspensión sin especificar sección',
          isSchoolDay: false,
        })
      ).rejects.toThrow(ValidationError);

      // scopeId inexistente
      await expect(
        structureService.createCalendarOverride(adminAccountId, schoolId, {
          academicYearId: yearId,
          startDate: '2026-07-01',
          endDate: '2026-07-01',
          scopeType: 'SECTION',
          scopeId: '00000000-0000-0000-0000-000000000999',
          kind: 'SUSPENSION',
          reason: 'Suspensión para sección inexistente',
          isSchoolDay: false,
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar motivo menor a 10 caracteres', async () => {
      await expect(
        structureService.createCalendarOverride(adminAccountId, schoolId, {
          academicYearId: yearId,
          startDate: '2026-08-01',
          endDate: '2026-08-01',
          scopeType: 'SCHOOL',
          kind: 'SUSPENSION',
          reason: 'Corto', // Menor a 10 caracteres
          isSchoolDay: false,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar operaciones de calendario a usuarios sin rol ADMIN', async () => {
      // TEACHER intentando crear un override
      await expect(
        structureService.createCalendarOverride(teacherAccountId, schoolId, {
          academicYearId: yearId,
          startDate: '2026-09-01',
          endDate: '2026-09-01',
          scopeType: 'SCHOOL',
          kind: 'SUSPENSION',
          reason: 'Suspensión no autorizada por docente',
          isSchoolDay: false,
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
