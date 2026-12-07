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

describe('T-SCH-02: Aulas Físicas y Uso (RF-SCH-02, TC-SCH-02-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;

  const schoolId = '00000000-0000-4000-8000-000000000003';
  const adminEmail = 'admin.sch02@colegio.edu.pe';
  const adminPassword = 'AdminPasswordSch02!';
  let adminAccountId: string;

  const teacherEmail = 'docente.sch02@colegio.edu.pe';
  let teacherAccountId: string;

  let yearId: string;
  let shiftMananaId: string;
  let shiftTardeId: string;
  let secPrim1AId: string;
  let secPrim1BId: string;
  let secSec3BId: string;
  let room204Id: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);

    // Preparar colegio
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Salones Test', 'America/Lima', 'ACTIVE', 'soporte@colegio.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // Limpiar asignaciones previas
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.room_assignments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.physical_rooms WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // Limpiar cuentas
    await pool.query(`DELETE FROM app.account_roles WHERE account_id IN (
      SELECT id FROM app.accounts WHERE email IN ($1, $2)
    )`, [adminEmail, teacherEmail]);
    await pool.query(`DELETE FROM app.accounts WHERE email IN ($1, $2)`, [adminEmail, teacherEmail]);

    // Crear ADMIN
    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Salones', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-03-01')`,
      [adminAccountId, schoolId]
    );

    // Crear Docente
    const teacherHashed = authService.hashPassword('DocenteSch02!');
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'NoAdmin', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')`,
      [teacherAccountId, schoolId]
    );

    // Sembrar año, niveles, grados, turnos, secciones y salón 204
    const y = await structureService.createYear(adminAccountId, schoolId, {
      name: '2026',
      startDate: '2026-03-01',
      endDate: '2026-12-20',
    });
    yearId = y.id;

    const levPrim = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'LEVEL',
      name: 'Primaria',
      code: 'PRIM',
    });
    const levSec = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'LEVEL',
      name: 'Secundaria',
      code: 'SEC',
    });

    const shManana = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SHIFT',
      name: 'Turno Mañana',
      levelId: levPrim.id,
      code: 'MANANA',
    });
    shiftMananaId = shManana.id;

    const shTarde = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SHIFT',
      name: 'Turno Tarde',
      levelId: levSec.id,
      code: 'TARDE',
    });
    shiftTardeId = shTarde.id;

    const grPrim1 = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'GRADE',
      name: '1.° Primaria',
      levelId: levPrim.id,
      code: '1P',
    });
    const grSec3 = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'GRADE',
      name: '3.° Secundaria',
      levelId: levSec.id,
      code: '3S',
    });

    // Secciones: Primaria 1.° A y 1.° B en Mañana; Secundaria 3.° B en Tarde
    const s1A = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SECTION',
      name: '1.° A',
      academicYearId: yearId,
      gradeId: grPrim1.id,
      shiftId: shiftMananaId,
    });
    secPrim1AId = s1A.id;

    const s1B = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SECTION',
      name: '1.° B',
      academicYearId: yearId,
      gradeId: grPrim1.id,
      shiftId: shiftMananaId,
    });
    secPrim1BId = s1B.id;

    const s3B = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SECTION',
      name: '3.° B',
      academicYearId: yearId,
      gradeId: grSec3.id,
      shiftId: shiftTardeId,
    });
    secSec3BId = s3B.id;

    // Crear Aula Física Salón 204
    const r204 = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'ROOM',
      name: 'Pabellón B - Salón 204',
      code: 'SALON-204',
    });
    room204Id = r204.id;
  });

  describe('1. Escenario Positivo (TC-SCH-02-P)', () => {
    it('Un mismo salón admite grupos distintos en mañana y tarde simultáneamente sin colisión', async () => {
      // 1. Asignar Salón 204 a Primaria 1.° A en turno Mañana
      const assignPrim = await structureService.assignRoom(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
        roomId: room204Id,
        shiftId: shiftMananaId,
        validFrom: '2026-03-01',
        validTo: '2026-12-20',
      });
      expect(assignPrim.id).toBeDefined();
      expect(assignPrim.sectionId).toBe(secPrim1AId);
      expect(assignPrim.roomId).toBe(room204Id);

      // 2. Asignar el MISMO Salón 204 a Secundaria 3.° B en turno Tarde para las mismas fechas
      // (Regla: Un salón admite grupos distintos en mañana y tarde)
      const assignSec = await structureService.assignRoom(adminAccountId, schoolId, {
        sectionId: secSec3BId,
        roomId: room204Id,
        shiftId: shiftTardeId,
        validFrom: '2026-03-01',
        validTo: '2026-12-20',
      });
      expect(assignSec.id).toBeDefined();
      expect(assignSec.sectionId).toBe(secSec3BId);
      expect(assignSec.roomId).toBe(room204Id);

      // 3. Finalizar una asignación de salón (endRoomAssignment) con versión y motivo
      const endRes = await structureService.endRoomAssignment(
        adminAccountId,
        schoolId,
        assignPrim.id,
        {
          expectedVersion: assignPrim.version,
          reason: 'Reubicación programada de sección a laboratorio',
        }
      );
      expect(endRes.status).toBe('OK');
    });
  });

  describe('2. Escenario Negativo (TC-SCH-02-N)', () => {
    it('Dos grupos no pueden ocupar el mismo salón en el mismo turno durante vigencias solapadas (ConflictError)', async () => {
      // 1. Asignar Salón 204 a Primaria 1.° A en turno Mañana
      await structureService.assignRoom(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
        roomId: room204Id,
        shiftId: shiftMananaId,
        validFrom: '2026-03-01',
        validTo: '2026-12-20',
      });

      // 2. Intento de asignar el MISMO Salón 204 a OTRA sección (Primaria 1.° B) en el MISMO turno Mañana
      await expect(
        structureService.assignRoom(adminAccountId, schoolId, {
          sectionId: secPrim1BId,
          roomId: room204Id,
          shiftId: shiftMananaId,
          validFrom: '2026-05-01',
          validTo: '2026-10-01',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('Asignar salón especificando un turno incompatible con la sección es rechazado con ValidationError', async () => {
      // Intentar asignar Primaria 1.° A (turno Mañana) indicando shiftId de Turno Tarde
      await expect(
        structureService.assignRoom(adminAccountId, schoolId, {
          sectionId: secPrim1AId,
          roomId: room204Id,
          shiftId: shiftTardeId, // Incompatible con el turno de la sección
          validFrom: '2026-03-01',
          validTo: '2026-12-20',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('Desfasaje de versión en endRoomAssignment falla con ConflictError', async () => {
      const assign = await structureService.assignRoom(adminAccountId, schoolId, {
        sectionId: secPrim1AId,
        roomId: room204Id,
        shiftId: shiftMananaId,
        validFrom: '2026-03-01',
        validTo: '2026-12-20',
      });

      await expect(
        structureService.endRoomAssignment(adminAccountId, schoolId, assign.id, {
          expectedVersion: 999, // Versión inválida
          reason: 'Intento de finalización con versión desfasada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('Usuario sin rol ADMIN es rechazado con ForbiddenError', async () => {
      await expect(
        structureService.assignRoom(teacherAccountId, schoolId, {
          sectionId: secPrim1AId,
          roomId: room204Id,
          shiftId: shiftMananaId,
          validFrom: '2026-03-01',
          validTo: '2026-12-20',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
