import { seedClassroomTestWindows, clearClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { SupervisionService } from '../../src/server/supervision/supervision_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-SUP-01: Panel general por contexto (RF-SUP-01, TC-SUP-01-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let classroomService: ClassroomService;
  let supervisionService: SupervisionService;

  const schoolId = '00000000-0000-4000-8000-000000000091';
  const adminEmail = 'admin.sup01@colegio-test.edu.pe';
  const teacherEmail = 'profesor.sup01@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.sup01@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let levelSecundariaId: string;
  let shiftMananaId: string;
  let shiftTardeId: string;
  let grade1Id: string;
  let grade2Id: string;
  let section1Id: string; // Primaria Mañana
  let section2Id: string; // Secundaria Tarde

  let student1Id: string; // En sección 1
  let student2Id: string; // En sección 1
  let student3Id: string; // En sección 2

  const schoolDay = '2026-10-15';

  async function createAccount(
    email: string,
    pass: string,
    role: string,
    gNames: string,
    fNames: string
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
      [id, schoolId, role]
    );
    return { id, email };
  }

  beforeEach(async () => {
    await clearClassroomTestWindows(schoolId);
    clock = new ControlledTestClock(new Date('2026-10-15T08:00:00Z'));
    authService = new AuthService(pool, clock);
    classroomService = new ClassroomService(pool, clock, authService);
    supervisionService = new SupervisionService(pool, clock, authService, classroomService);

    // 1. Institución educativa
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status)
       VALUES ($1, 'Colegio Nacional San Martín', 'America/Lima', 'ACTIVE')
       ON CONFLICT (id) DO UPDATE SET status = 'ACTIVE'`,
      [schoolId]
    );

    // Limpieza de datos previos para aislamiento estricto
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.session_transfers WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.exemptions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 2. Cuentas y roles
    const adminAcc = await createAccount(
      adminEmail,
      'AdminPass123!',
      'ADMIN',
      'Valeria',
      'Mendoza'
    );
    adminAccountId = adminAcc.id;

    const teacherAcc = await createAccount(
      teacherEmail,
      'TeacherPass123!',
      'TEACHER',
      'Roberto',
      'Flores'
    );
    teacherAccountId = teacherAcc.id;

    const guardianAcc = await createAccount(
      guardianEmail,
      'GuardianPass123!',
      'GUARDIAN',
      'Carmen',
      'López'
    );
    guardianAccountId = guardianAcc.id;

    // 3. Estructura escolar: Niveles, Turnos, Año, Grados, Secciones
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, 'Año 2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levPRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Primaria', 'PRI') RETURNING id`,
      [schoolId]
    );
    levelPrimariaId = levPRes.rows[0].id;

    const levSRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Secundaria', 'SEC') RETURNING id`,
      [schoolId]
    );
    levelSecundariaId = levSRes.rows[0].id;

    const shMRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    shiftMananaId = shMRes.rows[0].id;

    const shTRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'TAR', 'Tarde') RETURNING id`,
      [schoolId, levelSecundariaId]
    );
    shiftTardeId = shTRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const g1Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1° Grado') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    grade1Id = g1Res.rows[0].id;

    const g2Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1A', '1° Año') RETURNING id`,
      [schoolId, levelSecundariaId]
    );
    grade2Id = g2Res.rows[0].id;

    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1A') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1Id = sec1Res.rows[0].id;

    const sec2Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1B') RETURNING id`,
      [schoolId, grade2Id, academicYearId, shiftTardeId]
    );
    section2Id = sec2Res.rows[0].id;

    // 4. Estudiantes y matrículas
    const st1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-001', 'Luis', 'García', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student1Id = st1Res.rows[0].id;

    const st2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-002', 'Ana', 'Ramos', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student2Id = st2Res.rows[0].id;

    const st3Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-003', 'Mateo', 'Quispe', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student3Id = st3Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, academic_year_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE'),
              ($1, $5, $3, $4, '2026-03-01', 'ACTIVE'),
              ($1, $6, $3, $7, '2026-03-01', 'ACTIVE')`,
      [schoolId, student1Id, academicYearId, section1Id, student2Id, student3Id, section2Id]
    );

    // Horarios de clase
    await pool.query(
      `INSERT INTO app.schedules (school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status)
       VALUES ($1, 'CLASS', 'SHIFT', $2, '2026-01-01', '07:45:00', '08:00:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE'),
              ($1, 'CLASS', 'SHIFT', $3, '2026-01-01', '13:30:00', '13:45:00', '14:15:00', 'AT_ARRIVAL', 'ACTIVE')`,
      [schoolId, shiftMananaId, shiftTardeId]
    );
  });

  describe('TC-SUP-01-P: Escenarios positivos de panel general por contexto', () => {
    it('DEC-17 crea listas pendientes sin adjuntar horarios históricos de aula', async () => {
      const result = await supervisionService.getSupervision(adminAccountId, schoolId, { schoolDay });
      expect(result.total).toBe(2);
      const sessions = await pool.query(
        'SELECT section_id, state, schedule_version_id FROM app.class_sessions WHERE school_id = $1 AND school_day = $2',
        [schoolId, schoolDay],
      );
      expect(sessions.rows).toHaveLength(2);
      expect(sessions.rows.every((row) => row.state === 'PLANNED' && row.schedule_version_id === null)).toBe(true);
      const absences = await pool.query("SELECT count(*)::int AS n FROM app.class_results WHERE school_id = $1 AND school_day = $2 AND presence = 'ABSENT'", [schoolId, schoolDay]);
      expect(absences.rows[0].n).toBe(0);
    });

    it('ADMIN consulta panel y detecta sesiones con sus estados, avance y responsables reales', async () => {
      // Configuramos:
      // Sección 1: abierta por teacherAccountId con student1 PRESENT
      // Sección 2: permanece no iniciada (PLANNED)

      // Iniciar sesión 1 por teacher
      await pool.query(
        `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
         VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', 'ACTIVE', $4)`,
        [schoolId, section1Id, teacherAccountId, adminAccountId]
      );

      const sessions = await classroomService.listClassSessions(teacherAccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });
      const sessionId = sessions.items[0].id;

      const session1 = await classroomService.startClassSession(
        teacherAccountId,
        schoolId,
        sessionId,
        { expectedVersion: 1 }
      );

      // Registrar student1 como PRESENT en sesión 1
      await pool.query(
        `INSERT INTO app.class_results (
           school_id, session_id, student_id, school_day, presence, punctuality, justification,
           recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'PRESENT', 'ON_TIME', 'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW())`,
        [schoolId, session1.id, student1Id, schoolDay, teacherAccountId]
      );

      // Crear punto de puerta y jornada para registrar ingreso
      const gpRes = await pool.query(
        `INSERT INTO app.gate_points (school_id, code, name, active)
         VALUES ($1, 'P-01', 'Puerta Principal', TRUE)
         ON CONFLICT (school_id, code) DO UPDATE SET active = TRUE
         RETURNING id`,
        [schoolId]
      );
      const gatePointId = gpRes.rows[0].id;

      const gdRes = await pool.query(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
         VALUES ($1, $2, $3, 'OPEN')
         ON CONFLICT (school_id, school_day, shift_id) DO UPDATE SET state = 'OPEN'
         RETURNING id`,
        [schoolId, schoolDay, shiftMananaId]
      );
      const gateDayId = gdRes.rows[0].id;

      // Registrar ingreso por puerta de student1 en esa jornada
      await pool.query(
        `INSERT INTO app.gate_entries (
           id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
           time_source, method, actor_id, status, created_at
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW(), NOW(), 'SERVER_OBSERVED', 'QR', $5, 'ACTIVE', NOW())`,
        [schoolId, gateDayId, gatePointId, student1Id, teacherAccountId]
      );

      // Consultar supervisión como ADMIN
      const result = await supervisionService.getSupervision(adminAccountId, schoolId, {
        schoolDay,
      });

      expect(result.total).toBe(2);
      expect(result.items.length).toBe(2);

      // 1. Sección 1 (OPEN)
      const sec1Item = result.items.find((i) => i.sectionId === section1Id);
      expect(sec1Item).toBeDefined();
      expect(sec1Item!.state).toBe('OPEN');
      expect(sec1Item!.ownerId).toBe(teacherAccountId);
      expect(sec1Item!.ownerName).toContain('Roberto');
      expect(sec1Item!.ownerName).toContain('Flores');
      expect(sec1Item!.counts.totalRoster).toBe(2);
      expect(sec1Item!.counts.present).toBe(1);
      expect(sec1Item!.counts.pending).toBe(1); // student2 está pendiente
      expect(sec1Item!.counts.absent).toBe(0); // sesión abierta NO genera ausencias prematuras
      expect(sec1Item!.counts.gateEntries).toBe(1); // student1 ingresó por puerta

      // 2. Sección 2 (PLANNED - nadie inició sesión)
      const sec2Item = result.items.find((i) => i.sectionId === section2Id);
      expect(sec2Item).toBeDefined();
      expect(sec2Item!.state).toBe('PLANNED');
      expect(sec2Item!.ownerId).toBeNull();
      expect(sec2Item!.ownerName).toBeNull();
      expect(sec2Item!.counts.totalRoster).toBe(1);
      expect(sec2Item!.counts.present).toBe(0);
      expect(sec2Item!.counts.pending).toBe(1);
      expect(sec2Item!.counts.absent).toBe(0);

      const preview = await classroomService.previewClassClose(teacherAccountId, schoolId, sessionId, { expectedVersion: 2 });
      await classroomService.closeClassSession(teacherAccountId, schoolId, sessionId, {
        closePreviewId: preview.id, expectedVersion: 2,
      });
      const closed = await supervisionService.getSupervision(adminAccountId, schoolId, { schoolDay, sectionId: section1Id });
      expect(closed.items[0].counts).toMatchObject({ present: 1, absent: 0, pending: 0, notRegistered: 1, gateEntries: 1 });
    });

    it('permite filtrar por nivel educativo (levelId), turno (shiftId) y sección (sectionId)', async () => {
      // Filtrar por Primaria (levelPrimariaId)
      const resPrimaria = await supervisionService.getSupervision(adminAccountId, schoolId, {
        schoolDay,
        levelId: levelPrimariaId,
      });
      expect(resPrimaria.total).toBe(1);
      expect(resPrimaria.items[0].levelId).toBe(levelPrimariaId);
      expect(resPrimaria.items[0].sectionName).toBe('1A');

      // Filtrar por Secundaria (levelSecundariaId)
      const resSecundaria = await supervisionService.getSupervision(adminAccountId, schoolId, {
        schoolDay,
        levelId: levelSecundariaId,
      });
      expect(resSecundaria.total).toBe(1);
      expect(resSecundaria.items[0].levelId).toBe(levelSecundariaId);
      expect(resSecundaria.items[0].sectionName).toBe('1B');

      // Filtrar por turno Mañana
      const resManana = await supervisionService.getSupervision(adminAccountId, schoolId, {
        schoolDay,
        shiftId: shiftMananaId,
      });
      expect(resManana.total).toBe(1);
      expect(resManana.items[0].shiftId).toBe(shiftMananaId);

      // Filtrar por sección 2
      const resSec2 = await supervisionService.getSupervision(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section2Id,
      });
      expect(resSec2.total).toBe(1);
      expect(resSec2.items[0].sectionId).toBe(section2Id);
    });

    it('permite paginación determinista por cursor', async () => {
      const page1 = await supervisionService.getSupervision(adminAccountId, schoolId, {
        schoolDay,
        limit: 1,
      });

      expect(page1.items.length).toBe(1);
      expect(page1.total).toBe(2);
      expect(page1.nextCursor).not.toBeNull();

      const page2 = await supervisionService.getSupervision(adminAccountId, schoolId, {
        schoolDay,
        limit: 1,
        cursor: page1.nextCursor!,
      });

      expect(page2.items.length).toBe(1);
      expect(page2.items[0].id).not.toBe(page1.items[0].id);
      expect(page2.nextCursor).toBeNull();
    });
  });

  describe('TC-SUP-01-N: Escenarios negativos y de fallo obligatorio', () => {
    it('Invariante negativo obligatorio: Sesión no concluida reporta pendientes reales y no asume cero ausentes como resultado válido', async () => {
      // Sesión 1 permanece en PLANNED
      const res = await supervisionService.getSupervision(adminAccountId, schoolId, {
        schoolDay,
        sectionId: section1Id,
      });

      expect(res.total).toBe(1);
      const session = res.items[0];

      // TC-SUP-01-N: La sesión abierta o no iniciada NO debe mostrarse como asistencia completada
      // con 0 ausentes; los ausentes permanecen en 0 pero los pendientes se reportan exactamente
      expect(session.state).toBe('PLANNED');
      expect(session.counts.pending).toBe(2); // Los 2 matriculados son pendientes
      expect(session.counts.present).toBe(0);
      expect(session.counts.absent).toBe(0); // Cero ausentes definitivos, estado explícito PLANNED
    });

    it('rechaza consulta con formato de fecha escolar inválido con ValidationError (no muestra array vacío engañoso)', async () => {
      await expect(
        supervisionService.getSupervision(adminAccountId, schoolId, {
          schoolDay: '15/10/2026', // Formato no ISO YYYY-MM-DD
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        supervisionService.getSupervision(adminAccountId, schoolId, {
          schoolDay: 'fecha-invalida',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza límites de paginación inválidos con ValidationError', async () => {
      await expect(
        supervisionService.getSupervision(adminAccountId, schoolId, {
          schoolDay,
          limit: 0,
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        supervisionService.getSupervision(adminAccountId, schoolId, {
          schoolDay,
          limit: 150, // Mayor a 100
        })
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza cursor corrupto con ValidationError', async () => {
      await expect(
        supervisionService.getSupervision(adminAccountId, schoolId, {
          schoolDay,
          cursor: 'cursor-invalido-no-base64-num!!!',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza acceso de usuario con rol no autorizado (GUARDIAN) con ForbiddenError', async () => {
      await expect(
        supervisionService.getSupervision(guardianAccountId, schoolId, {
          schoolDay,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza acceso de docente sin asignación de tutor con ForbiddenError', async () => {
      // teacherAccountId no tiene asignación de tutor en ninguna sección aún
      await expect(
        supervisionService.getSupervision(teacherAccountId, schoolId, {
          schoolDay,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza acceso de cuenta inactiva o inexistente con ForbiddenError', async () => {
      const nonExistentId = randomUUID();
      await expect(
        supervisionService.getSupervision(nonExistentId, schoolId, {
          schoolDay,
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
