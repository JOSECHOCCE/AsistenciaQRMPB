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

describe('T-SCH-05: Docentes, tutores y reemplazos (RF-SCH-05, TC-SCH-05-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;

  const schoolId = '00000000-0000-4000-8000-000000000006';
  const adminEmail = 'admin.sch05@colegio.edu.pe';
  const adminPassword = 'AdminPasswordSch05!';
  let adminAccountId: string;

  const teacher1Email = 'docente1.sch05@colegio.edu.pe';
  let teacher1AccountId: string;

  const teacher2Email = 'docente2.sch05@colegio.edu.pe';
  let teacher2AccountId: string;

  const staffEmail = 'puerta.sch05@colegio.edu.pe';
  let staffAccountId: string;

  let yearId: string;
  let secPrim1AId: string;
  let secSec3BId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);

    // 1. Preparar colegio
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Personal Test', 'America/Lima', 'ACTIVE', 'soporte@colegio.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpiar datos de este colegio
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]);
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
    const emails = [adminEmail, teacher1Email, teacher2Email, staffEmail];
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
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Personal', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-03-01')`,
      [adminAccountId, schoolId]
    );

    const t1Hashed = authService.hashPassword('Teacher1Pass123!');
    const t1Res = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Uno', TRUE, 1, $2)
      RETURNING id`,
      [teacher1Email, t1Hashed]
    );
    teacher1AccountId = t1Res.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')`,
      [teacher1AccountId, schoolId]
    );

    const t2Hashed = authService.hashPassword('Teacher2Pass123!');
    const t2Res = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Dos', TRUE, 1, $2)
      RETURNING id`,
      [teacher2Email, t2Hashed]
    );
    teacher2AccountId = t2Res.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')`,
      [teacher2AccountId, schoolId]
    );

    const staffHashed = authService.hashPassword('StaffPass123!');
    const staffRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Personal', 'Puerta', TRUE, 1, $2)
      RETURNING id`,
      [staffEmail, staffHashed]
    );
    staffAccountId = staffRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'CONTROL_STAFF', '2026-03-01')`,
      [staffAccountId, schoolId]
    );

    // 4. Crear estructura básica: Año, niveles, grados, turnos y 2 secciones
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    yearId = yearRes.rows[0].id;

    const levPRes = await pool.query(
      `INSERT INTO app.levels (school_id, code, name, version)
       VALUES ($1, 'PRIMARIA', 'Educación Primaria', 1)
       RETURNING id`,
      [schoolId]
    );
    const primId = levPRes.rows[0].id;

    const levSRes = await pool.query(
      `INSERT INTO app.levels (school_id, code, name, version)
       VALUES ($1, 'SECUNDARIA', 'Educación Secundaria', 1)
       RETURNING id`,
      [schoolId]
    );
    const secId = levSRes.rows[0].id;

    const shMRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name, version)
       VALUES ($1, $2, 'MANANA', 'Turno Mañana', 1)
       RETURNING id`,
      [schoolId, primId]
    );
    const shiftMId = shMRes.rows[0].id;

    const shTRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name, version)
       VALUES ($1, $2, 'TARDE', 'Turno Tarde', 1)
       RETURNING id`,
      [schoolId, secId]
    );
    const shiftTId = shTRes.rows[0].id;

    const gr1Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name, version)
       VALUES ($1, $2, '1_PRIM', '1.° Primaria', 1)
       RETURNING id`,
      [schoolId, primId]
    );
    const grade1PrimId = gr1Res.rows[0].id;

    const gr3Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name, version)
       VALUES ($1, $2, '3_SEC', '3.° Secundaria', 1)
       RETURNING id`,
      [schoolId, secId]
    );
    const grade3SecId = gr3Res.rows[0].id;

    const s1Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, code, name, version)
       VALUES ($1, $2, $3, $4, '1_A', '1.° A Primaria', 1)
       RETURNING id`,
      [schoolId, yearId, grade1PrimId, shiftMId]
    );
    secPrim1AId = s1Res.rows[0].id;

    const s3Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, code, name, version)
       VALUES ($1, $2, $3, $4, '3_B', '3.° B Secundaria', 1)
       RETURNING id`,
      [schoolId, yearId, grade3SecId, shiftTId]
    );
    secSec3BId = s3Res.rows[0].id;
  });

  describe('TC-SCH-05-P: Asignación de tutores, registradores y reemplazos temporales', () => {
    it('debe asignar tutor titular, reemplazo temporal acotado a vigencia y validar accesos autorizados', async () => {
      // 1. ADMIN asigna a Docente 1 como TUTOR titular anual de Sección 1.° A
      const tutorAssignment = await structureService.createStaffAssignment(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
        accountId: teacher1AccountId,
        roleType: 'TUTOR',
        validFrom: '2026-03-01',
        validTo: '2026-12-20',
      });

      expect(tutorAssignment.id).toBeDefined();
      expect(tutorAssignment.roleType).toBe('TUTOR');
      expect(tutorAssignment.status).toBe('ACTIVE');
      expect(tutorAssignment.version).toBe(1);

      // 2. Docente 1 tiene acceso autorizado a Sección 1.° A en cualquier fecha del año escolar
      const accessT1 = await structureService.assertTeacherSectionAccess(
        teacher1AccountId,
        schoolId,
        secPrim1AId,
        '2026-03-15'
      );
      expect(accessT1.authorized).toBe(true);
      expect(accessT1.roleType).toBe('TUTOR');

      // 3. ADMIN asigna a Docente 2 como Reemplazo temporal (SUBSTITUTE) para la semana del 2026-04-06 al 2026-04-10
      const subAssignment = await structureService.createStaffAssignment(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
        accountId: teacher2AccountId,
        roleType: 'SUBSTITUTE',
        validFrom: '2026-04-06',
        validTo: '2026-04-10',
      });

      expect(subAssignment.id).toBeDefined();
      expect(subAssignment.roleType).toBe('SUBSTITUTE');

      // 4. Docente 2 está autorizado dentro de la semana de vigencia
      const accessT2During = await structureService.assertTeacherSectionAccess(
        teacher2AccountId,
        schoolId,
        secPrim1AId,
        '2026-04-08'
      );
      expect(accessT2During.authorized).toBe(true);
      expect(accessT2During.roleType).toBe('SUBSTITUTE');

      // 5. Docente 2 NO está autorizado antes ni después de su vigencia
      await expect(
        structureService.assertTeacherSectionAccess(teacher2AccountId, schoolId, secPrim1AId, '2026-04-01')
      ).rejects.toThrow(ForbiddenError);

      await expect(
        structureService.assertTeacherSectionAccess(teacher2AccountId, schoolId, secPrim1AId, '2026-04-15')
      ).rejects.toThrow(ForbiddenError);

      // 6. Listado de asignaciones de la sección
      const list = await structureService.listStaffAssignments(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
      });
      expect(list.items.length).toBe(2);

      // 7. Revocar la asignación de Docente 1
      const revokeRes = await structureService.revokeStaffAssignment(
        adminAccountId,
        schoolId,
        tutorAssignment.id,
        {
          expectedVersion: 1,
          reason: 'Cambio de tutoría por licencia del docente',
        }
      );
      expect(revokeRes.status).toBe('OK');

      // De inmediato, Docente 1 pierde acceso a la sección
      await expect(
        structureService.assertTeacherSectionAccess(teacher1AccountId, schoolId, secPrim1AId, '2026-03-15')
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe('TC-SCH-05-N: Restricciones de seguridad, tutor único y sección ajena', () => {
    it('docente sin asignación no puede iniciar ni operar una sección (ForbiddenError)', async () => {
      // Docente 2 no tiene ninguna asignación en Sección 3.° B
      await expect(
        structureService.assertTeacherSectionAccess(teacher2AccountId, schoolId, secSec3BId, '2026-03-15')
      ).rejects.toThrow(ForbiddenError);
    });

    it('docente asignado a una sección no puede operar una sección ajena', async () => {
      // Asignar Docente 1 a Sección 1.° A
      await structureService.createStaffAssignment(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
        accountId: teacher1AccountId,
        roleType: 'TUTOR',
        validFrom: '2026-03-01',
        validTo: '2026-12-20',
      });

      // Intentar operar Sección 3.° B (Secundaria) ajena
      await expect(
        structureService.assertTeacherSectionAccess(teacher1AccountId, schoolId, secSec3BId, '2026-03-15')
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar segundo tutor titular activo en la misma sección en fechas solapadas (ConflictError)', async () => {
      // Primer tutor titular activo
      await structureService.createStaffAssignment(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
        accountId: teacher1AccountId,
        roleType: 'TUTOR',
        validFrom: '2026-03-01',
        validTo: '2026-12-20',
      });

      // Intento de asignar segundo tutor titular en el mismo año sin revocar el anterior
      await expect(
        structureService.createStaffAssignment(adminAccountId, schoolId, {
          sectionId: secPrim1AId,
          accountId: teacher2AccountId,
          roleType: 'TUTOR',
          validFrom: '2026-05-01',
          validTo: '2026-12-20',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar asignación si la cuenta no tiene rol TEACHER (ValidationError)', async () => {
      // Personal de puerta (CONTROL_STAFF) no es docente
      await expect(
        structureService.createStaffAssignment(adminAccountId, schoolId, {
          sectionId: secPrim1AId,
          accountId: staffAccountId,
          roleType: 'TUTOR',
          validFrom: '2026-03-01',
          validTo: '2026-12-20',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar rango de fechas inválido (validFrom > validTo)', async () => {
      await expect(
        structureService.createStaffAssignment(adminAccountId, schoolId, {
          sectionId: secPrim1AId,
          accountId: teacher1AccountId,
          roleType: 'SUBSTITUTE',
          validFrom: '2026-05-10',
          validTo: '2026-05-01', // Invertido
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar asignación a sección inexistente (NotFoundError)', async () => {
      const nonExistentSectionId = '00000000-0000-0000-0000-000000000999';
      await expect(
        structureService.createStaffAssignment(adminAccountId, schoolId, {
          sectionId: nonExistentSectionId,
          accountId: teacher1AccountId,
          roleType: 'TUTOR',
          validFrom: '2026-03-01',
          validTo: '2026-12-20',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar revokeStaffAssignment con expectedVersion desactualizado (ConflictError)', async () => {
      const assignment = await structureService.createStaffAssignment(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
        accountId: teacher1AccountId,
        roleType: 'TUTOR',
        validFrom: '2026-03-01',
        validTo: '2026-12-20',
      });

      await expect(
        structureService.revokeStaffAssignment(adminAccountId, schoolId, assignment.id, {
          expectedVersion: 99, // Desactualizado
          reason: 'Revocación con versión obsoleta',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar gestión de asignaciones a usuarios sin rol ADMIN (ForbiddenError)', async () => {
      // Docente intentando asignar a otro docente
      await expect(
        structureService.createStaffAssignment(teacher1AccountId, schoolId, {
          sectionId: secPrim1AId,
          accountId: teacher2AccountId,
          roleType: 'SUBSTITUTE',
          validFrom: '2026-04-06',
          validTo: '2026-04-10',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
