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

describe('T-SCH-01: Estructura Escolar Anual (RF-SCH-01, TC-SCH-01-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;

  const schoolId = '00000000-0000-4000-8000-000000000002';
  const adminEmail = 'admin.sch@colegio.edu.pe';
  const adminPassword = 'AdminPasswordSch2026!';
  let adminAccountId: string;
  let adminMfaSessionToken: string;

  const teacherEmail = 'docente.sch@colegio.edu.pe';
  let teacherAccountId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);

    // 1. Preparar colegio
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Gran Unidad Escolar Test', 'America/Lima', 'ACTIVE', 'soporte@colegio.edu.pe', 1)
       ON CONFLICT (id) DO UPDATE SET 
         name = 'Colegio Gran Unidad Escolar Test',
         support_contact = 'soporte@colegio.edu.pe'`,
      [schoolId]
    );

    // Limpiar estructura previa de pruebas
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.physical_rooms WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // Limpiar cuentas
    await pool.query(`DELETE FROM app.account_roles WHERE account_id IN (
      SELECT id FROM app.accounts WHERE email IN ($1, $2)
    )`, [adminEmail, teacherEmail]);
    await pool.query(`DELETE FROM app.account_mfa WHERE account_id IN (
      SELECT id FROM app.accounts WHERE email IN ($1, $2)
    )`, [adminEmail, teacherEmail]);
    await pool.query(`DELETE FROM app.accounts WHERE email IN ($1, $2)`, [adminEmail, teacherEmail]);

    // 2. Crear ADMIN con MFA verificado
    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Estructura', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-03-01')`,
      [adminAccountId, schoolId]
    );

    // Login y MFA setup/verify para obtener token administrativo
    const loginRes = await authService.login({ email: adminEmail, password: adminPassword });
    const setupRes = await authService.setupMfa(loginRes.sessionToken);
    const code = await authService.generateTotpCodeForEnrollment(setupRes.enrollmentId);
    const verifyRes = await authService.verifyMfa(loginRes.sessionToken, { code });
    adminMfaSessionToken = verifyRes.sessionToken;

    // 3. Crear Docente para probar rechazos de autorización
    const teacherHashed = authService.hashPassword('DocenteSch2026!');
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'SinPermisoAdmin', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')`,
      [teacherAccountId, schoolId]
    );
  });

  describe('1. Escenario Positivo (TC-SCH-01-P)', () => {
    it('ADMIN administra configuración escolar, años lectivos y estructura con catálogos separados Primaria mañana y Secundaria tarde', async () => {
      // 1. Obtener y actualizar configuración escolar
      const config = await structureService.getConfig(adminAccountId, schoolId);
      expect(config.timezone).toBe('America/Lima');

      const updatedConfig = await structureService.updateConfig(
        adminAccountId,
        schoolId,
        {
          name: 'Colegio Nacional Gran Unidad Escolar 2026',
          supportContact: 'contacto@colegio.edu.pe',
          expectedVersion: config.version,
          reason: 'Actualización anual de datos institucionales',
        },
        adminMfaSessionToken
      );
      expect(updatedConfig.name).toBe('Colegio Nacional Gran Unidad Escolar 2026');
      expect(updatedConfig.version).toBe(config.version + 1);

      // 2. Crear Año Lectivo 2026
      const year2026 = await structureService.createYear(
        adminAccountId,
        schoolId,
        {
          name: '2026',
          startDate: '2026-03-01',
          endDate: '2026-12-20',
        }
      );
      expect(year2026.id).toBeDefined();
      expect(year2026.name).toBe('2026');
      expect(year2026.status).toBe('OPEN');

      // 3. Listar Años Académicos
      const yearPage = await structureService.listYears(adminAccountId, schoolId);
      expect(yearPage.items.length).toBeGreaterThanOrEqual(1);
      expect(yearPage.items.some((y) => y.id === year2026.id)).toBe(true);

      // 4. Crear Niveles: Primaria y Secundaria
      const levelPrim = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'LEVEL',
        name: 'Primaria',
        code: 'PRIM',
      });
      const levelSec = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'LEVEL',
        name: 'Secundaria',
        code: 'SEC',
      });
      expect(levelPrim.id).toBeDefined();
      expect(levelSec.id).toBeDefined();

      // 5. Crear Turnos separados por nivel: Mañana (Primaria) y Tarde (Secundaria)
      const shiftManana = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SHIFT',
        name: 'Turno Mañana',
        levelId: levelPrim.id,
        code: 'MANANA',
      });
      const shiftTarde = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SHIFT',
        name: 'Turno Tarde',
        levelId: levelSec.id,
        code: 'TARDE',
      });
      expect(shiftManana.parentId).toBe(levelPrim.id);
      expect(shiftTarde.parentId).toBe(levelSec.id);

      // 6. Crear Grados por nivel
      const gradePrim1 = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'GRADE',
        name: '1.° Primaria',
        levelId: levelPrim.id,
        code: '1P',
      });
      const gradeSec3 = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'GRADE',
        name: '3.° Secundaria',
        levelId: levelSec.id,
        code: '3S',
      });

      // 7. Crear Secciones anuales con claves estables
      // Primaria 1.° A en turno Mañana
      const secPrim1A = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SECTION',
        name: '1.° A',
        academicYearId: year2026.id,
        gradeId: gradePrim1.id,
        shiftId: shiftManana.id,
        code: 'PRIM-1A',
      });
      // Secundaria 3.° B en turno Tarde
      const secSec3B = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SECTION',
        name: '3.° B',
        academicYearId: year2026.id,
        gradeId: gradeSec3.id,
        shiftId: shiftTarde.id,
        code: 'SEC-3B',
      });

      expect(secPrim1A.name).toBe('1.° A');
      expect(secSec3B.name).toBe('3.° B');

      // 8. Listar estructura filtrando por kind
      const sectionsPage = await structureService.listStructure(adminAccountId, schoolId, {
        kind: 'SECTION',
        academicYearId: year2026.id,
      });
      expect(sectionsPage.items.length).toBe(2);

      // 9. Actualización con versión
      const updatedYear = await structureService.updateYear(adminAccountId, schoolId, year2026.id, {
        name: 'Año Lectivo 2026 Oficial',
        expectedVersion: year2026.version,
        reason: 'Ajuste de denominación oficial del año',
      });
      expect(updatedYear.name).toBe('Año Lectivo 2026 Oficial');
      expect(updatedYear.version).toBe(year2026.version + 1);

      const updatedSec = await structureService.updateStructure(adminAccountId, schoolId, secPrim1A.id, {
        name: '1.° A (Mañana)',
        expectedVersion: secPrim1A.version,
        reason: 'Clarificación de etiqueta de sección',
      });
      expect(updatedSec.name).toBe('1.° A (Mañana)');
    });
  });

  describe('2. Escenario Negativo (TC-SCH-01-N)', () => {
    it('Año con fechas inválidas (startDate >= endDate) es rechazado', async () => {
      await expect(
        structureService.createYear(adminAccountId, schoolId, {
          name: '2026 Inválido',
          startDate: '2026-12-31',
          endDate: '2026-03-01',
        })
      ).rejects.toThrow();
    });

    it('Año duplicado en la misma escuela falla con ConflictError', async () => {
      await structureService.createYear(adminAccountId, schoolId, {
        name: '2026',
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });

      await expect(
        structureService.createYear(adminAccountId, schoolId, {
          name: '2026',
          startDate: '2026-03-01',
          endDate: '2026-12-20',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('Sección duplicada en el mismo año y grado falla con ConflictError', async () => {
      const year = await structureService.createYear(adminAccountId, schoolId, {
        name: '2026',
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });
      const level = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'LEVEL',
        name: 'Primaria',
        code: 'PRIM',
      });
      const grade = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'GRADE',
        name: '1.°',
        levelId: level.id,
        code: '1P',
      });
      const shift = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SHIFT',
        name: 'Mañana',
        levelId: level.id,
        code: 'M',
      });

      // Primera sección 1.° A
      await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SECTION',
        name: 'A',
        academicYearId: year.id,
        gradeId: grade.id,
        shiftId: shift.id,
      });

      // Intento de crear otra sección con el mismo nombre 'A' en el mismo grado y año
      await expect(
        structureService.createStructure(adminAccountId, schoolId, {
          kind: 'SECTION',
          name: 'A',
          academicYearId: year.id,
          gradeId: grade.id,
          shiftId: shift.id,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('Sección asignada a turno de otro nivel incompatible es rechazada con ValidationError', async () => {
      const year = await structureService.createYear(adminAccountId, schoolId, {
        name: '2026',
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });
      const levelPrim = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'LEVEL',
        name: 'Primaria',
        code: 'PRIM',
      });
      const levelSec = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'LEVEL',
        name: 'Secundaria',
        code: 'SEC',
      });
      const gradePrim = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'GRADE',
        name: '1.° Primaria',
        levelId: levelPrim.id,
        code: '1P',
      });
      const shiftSecTarde = await structureService.createStructure(adminAccountId, schoolId, {
        kind: 'SHIFT',
        name: 'Tarde Secundaria',
        levelId: levelSec.id,
        code: 'T-SEC',
      });

      // Intento de asignar Grado de Primaria con Turno de Secundaria
      await expect(
        structureService.createStructure(adminAccountId, schoolId, {
          kind: 'SECTION',
          name: 'B',
          academicYearId: year.id,
          gradeId: gradePrim.id,
          shiftId: shiftSecTarde.id, // Incompatible!
        })
      ).rejects.toThrow(ValidationError);
    });

    it('updateConfig sin sesión con MFA verificado es rechazada con ForbiddenError (ADMIN_MFA)', async () => {
      const config = await structureService.getConfig(adminAccountId, schoolId);
      const normalLogin = await authService.login({ email: adminEmail, password: adminPassword });

      await expect(
        structureService.updateConfig(
          adminAccountId,
          schoolId,
          {
            name: 'Nombre Alterado Sin MFA',
            supportContact: 'hacker@colegio.edu.pe',
            expectedVersion: config.version,
            reason: 'Intento de modificar sin segundo factor verificado',
          },
          normalLogin.sessionToken // mfaVerified = false
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('Mismatches de versión en updateYear fallan con ConflictError (concurrencia optimista)', async () => {
      const year = await structureService.createYear(adminAccountId, schoolId, {
        name: '2026',
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });

      await expect(
        structureService.updateYear(adminAccountId, schoolId, year.id, {
          name: '2026 Concurrente',
          expectedVersion: 999, // Versión obsoleta
          reason: 'Intento con versión desfasada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('Usuario no administrador es rechazado con ForbiddenError en operaciones de estructura', async () => {
      await expect(
        structureService.createYear(teacherAccountId, schoolId, {
          name: '2027',
          startDate: '2027-03-01',
          endDate: '2027-12-20',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
