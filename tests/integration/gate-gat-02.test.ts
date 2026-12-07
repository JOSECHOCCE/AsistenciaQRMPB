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

describe('T-GAT-02: Contexto de escaneo general (RF-GAT-02, TC-GAT-02-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000031';
  const otherSchoolId = '00000000-0000-4000-8000-000000000032';
  const adminEmail = 'admin.gat02@colegio-test.edu.pe';
  const adminPassword = 'AdminPasswordGat02!';
  const staffEmail = 'portero.gat02@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.gat02@colegio-test.edu.pe';

  let adminAccountId: string;
  let staffAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftId: string;
  let sectionId: string;
  let gateDayId: string;
  let gatePointId: string;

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
    clock = new ControlledTestClock('2026-03-02T07:15:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    gateService = new GateService(pool, clock, authService, structureService);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Escaneo Test', 'America/Lima', 'ACTIVE', 'soporte@escaneotest.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Escaneo Test', 'America/Lima', 'ACTIVE', 'soporte@otroescaneotest.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.calendar_overrides WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.import_rows WHERE job_id IN (SELECT id FROM app.import_jobs WHERE school_id IN ($1, $2))`, [schoolId, otherSchoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.import_jobs WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const adminAccount = await createAccount(adminEmail, adminPassword, 'ADMIN', 'Admin', 'Escaneo');
    adminAccountId = adminAccount.id;

    const staffAccount = await createAccount(staffEmail, 'StaffPasswordGat02!', 'CONTROL_STAFF', 'Portero', 'Escaneo');
    staffAccountId = staffAccount.id;

    const guardianAccount = await createAccount(guardianEmail, 'GuardianPasswordGat02!', 'GUARDIAN', 'Apoderado', 'Escaneo');
    guardianAccountId = guardianAccount.id;

    // 4. Crear estructura básica
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    levelId = levRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Mañana', 'MAN', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '1.° Primaria', '1PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '1.° A', '1PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    sectionId = secRes.rows[0].id;

    // Matricular un estudiante para que el turno tenga población
    const stu = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-SCAN-01',
      givenNames: 'Mateo',
      familyNames: 'Gomez',
    });
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, stu.id, sectionId, academicYearId]
    );

    // 5. Crear punto físico de ingreso
    const pt = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PORTON_PPAL',
      name: 'Portón Principal Av. Escolar',
    });
    gatePointId = pt.id;

    // 6. Abrir jornada de puerta
    const gd = await gateService.createGateDay(adminAccountId, schoolId, {
      shiftId,
      schoolDay: '2026-03-02',
    });
    gateDayId = gd.id;
  });

  describe('TC-GAT-02-P: Escenario Positivo — Apertura y Cierre de Contexto de Escaneo Autenticado', () => {
    it('un operador de control (CONTROL_STAFF) debe abrir contexto de escaneo con cámara autorizada y ver punto/turno claramente', async () => {
      const scanContext = await gateService.createScanContext(staffAccountId, schoolId, {
        gatePointId,
        gateDayId,
        cameraGranted: true,
        deviceInfo: {
          deviceId: 'TABLET-SAMSUNG-PORTON-01',
          cameraDevice: 'Back Camera 12MP',
          appVersion: '3.0.0-web',
        },
      });

      expect(scanContext.id).toBeDefined();
      expect(scanContext.actorId).toBe(staffAccountId);
      expect(scanContext.context).toBe('GATE');
      expect(scanContext.gatePointId).toBe(gatePointId);
      expect(scanContext.gatePointName).toBe('Portón Principal Av. Escolar');
      expect(scanContext.gateDayId).toBe(gateDayId);
      expect(scanContext.shiftName).toBe('Mañana');
      expect(scanContext.schoolDay).toBe('2026-03-02');
      expect(scanContext.active).toBe(true);

      // Verificar persistencia y consulta de estado activo
      const activeCtx = await gateService.getActiveScanContext(staffAccountId, schoolId);
      expect(activeCtx).not.toBeNull();
      expect(activeCtx?.id).toBe(scanContext.id);
    });

    it('debe permitir finalizar ordenadamente el contexto de escaneo al culminar la guardia', async () => {
      const scanContext = await gateService.createScanContext(staffAccountId, schoolId, {
        gatePointId,
        gateDayId,
        cameraGranted: true,
      });

      clock.advance(1800); // 30 minutos después

      const ended = await gateService.endScanContext(staffAccountId, schoolId, scanContext.id);
      expect(ended.id).toBe(scanContext.id);
      expect(ended.active).toBe(false);
      expect(ended.endedAt).toBe(clock.now().toISOString());

      // Ya no tiene contexto activo
      const activeCtx = await gateService.getActiveScanContext(staffAccountId, schoolId);
      expect(activeCtx).toBeNull();
    });

    it('abrir un nuevo contexto debe cerrar automáticamente cualquier contexto activo previo del operador', async () => {
      // Primer contexto en Portón Principal
      const ctx1 = await gateService.createScanContext(staffAccountId, schoolId, {
        gatePointId,
        gateDayId,
        cameraGranted: true,
      });
      expect(ctx1.active).toBe(true);

      // Crear segundo punto
      const pt2 = await gateService.createGatePoint(adminAccountId, schoolId, {
        code: 'PORTON_POSTERIOR',
        name: 'Portón Posterior Calle Los Pinos',
      });

      // Segundo contexto del mismo operador en Portón Posterior
      const ctx2 = await gateService.createScanContext(staffAccountId, schoolId, {
        gatePointId: pt2.id,
        gateDayId,
        cameraGranted: true,
      });

      expect(ctx2.id).not.toBe(ctx1.id);
      expect(ctx2.active).toBe(true);
      expect(ctx2.gatePointId).toBe(pt2.id);

      // El primer contexto quedó desactivado automáticamente
      const prevRes = await pool.query(`SELECT active FROM app.scan_contexts WHERE id = $1`, [ctx1.id]);
      expect(prevRes.rows[0].active).toBe(false);
    });
  });

  describe('TC-GAT-02-N: Escenario Negativo — Permiso de cámara denegado, modo anónimo, roles no autorizados y jornada cerrada', () => {
    it('debe rechazar apertura si el permiso de cámara fue denegado (cameraGranted = false) impidiendo modo anónimo', async () => {
      await expect(
        gateService.createScanContext(staffAccountId, schoolId, {
          gatePointId,
          gateDayId,
          cameraGranted: false, // Cámara denegada
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar apertura si el actor no tiene rol autorizado para escaneo (ForbiddenError)', async () => {
      // Apoderado intentando abrir contexto de escaneo
      await expect(
        gateService.createScanContext(guardianAccountId, schoolId, {
          gatePointId,
          gateDayId,
          cameraGranted: true,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar apertura de contexto si la jornada de puerta se encuentra cerrada (ConflictError)', async () => {
      // Cerrar la jornada
      await pool.query(`UPDATE app.gate_days SET state = 'CLOSED' WHERE id = $1`, [gateDayId]);

      await expect(
        gateService.createScanContext(staffAccountId, schoolId, {
          gatePointId,
          gateDayId,
          cameraGranted: true,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar apertura con punto de ingreso inactivo (ValidationError)', async () => {
      // Inactivar punto
      await pool.query(`UPDATE app.gate_points SET active = FALSE WHERE id = $1`, [gatePointId]);

      await expect(
        gateService.createScanContext(staffAccountId, schoolId, {
          gatePointId,
          gateDayId,
          cameraGranted: true,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar apertura con jornada o punto de otra institución (NotFoundError)', async () => {
      // Intentar abrir con punto de otra escuela
      await expect(
        gateService.createScanContext(staffAccountId, schoolId, {
          gatePointId: '00000000-0000-4000-8000-999999999999',
          gateDayId,
          cameraGranted: true,
        })
      ).rejects.toThrow(NotFoundError);
    });
  });
});
