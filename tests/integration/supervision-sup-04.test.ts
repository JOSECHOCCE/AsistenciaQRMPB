import { seedClassroomTestWindows, clearClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import { SupervisionService } from '../../src/server/supervision/supervision_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-SUP-04: Gestión de discrepancias (RF-SUP-04, TC-SUP-04-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let classroomService: ClassroomService;
  let gateService: GateService;
  let supervisionService: SupervisionService;

  const schoolId = '00000000-0000-4000-8000-000000000094';
  const adminEmail = 'admin.sup04@colegio-test.edu.pe';
  const tutorEmail = 'tutor.sup04@colegio-test.edu.pe';
  const teacher2Email = 'docente2.sup04@colegio-test.edu.pe';
  const otherTutorEmail = 'othertutor.sup04@colegio-test.edu.pe';

  let adminAccountId: string;
  let tutorAccountId: string;
  let teacher2AccountId: string;
  let otherTutorAccountId: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let shiftMananaId: string;
  let grade1Id: string;
  let section1Id: string; // 1A
  let section2Id: string; // 1B

  let student1Id: string; // ENTRY_ABSENT
  let student2Id: string; // NO_ENTRY_PRESENT

  let discrepancy1Id: string; // en section 1
  let discrepancy2Id: string; // en section 1
  let sampleCorrectionId: string; // corrección válida para student1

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
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService);
    classroomService = new ClassroomService(pool, clock, authService);
    gateService = new GateService(
      pool,
      clock,
      authService,
      structureService,
      studentService,
      credentialService
    );
    supervisionService = new SupervisionService(pool, clock, authService, classroomService);

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status)
       VALUES ($1, 'Colegio Nacional San Martín', 'America/Lima', 'ACTIVE')
       ON CONFLICT (id) DO UPDATE SET status = 'ACTIVE'`,
      [schoolId]
    );

    // Limpieza
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.discrepancies WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.session_transfers WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.close_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]).catch(() => {});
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

    const tutorAcc = await createAccount(
      tutorEmail,
      'TutorPass123!',
      'TEACHER',
      'Carlos',
      'Navarro'
    );
    tutorAccountId = tutorAcc.id;

    const teacher2Acc = await createAccount(
      teacher2Email,
      'TeacherPass123!',
      'TEACHER',
      'Laura',
      'Guzmán'
    );
    teacher2AccountId = teacher2Acc.id;

    const otherTutorAcc = await createAccount(
      otherTutorEmail,
      'OtherTutorPass123!',
      'TEACHER',
      'Martín',
      'Rojas'
    );
    otherTutorAccountId = otherTutorAcc.id;

    // 3. Estructura escolar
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

    const shMRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    shiftMananaId = shMRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const g1Res = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1° Grado') RETURNING id`,
      [schoolId, levelPrimariaId]
    );
    grade1Id = g1Res.rows[0].id;

    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1A') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section1Id = sec1Res.rows[0].id;

    const sec2Res = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1B') RETURNING id`,
      [schoolId, grade1Id, academicYearId, shiftMananaId]
    );
    section2Id = sec2Res.rows[0].id;

    // 4. Estudiantes
    const st1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-401', 'Andrés', 'Silva', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student1Id = st1Res.rows[0].id;

    const st2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-402', 'Camila', 'Torres', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student2Id = st2Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, academic_year_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE'),
              ($1, $5, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, student1Id, academicYearId, section1Id, student2Id]
    );

    await pool.query(
      `INSERT INTO app.schedules (school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status)
       VALUES ($1, 'CLASS', 'SHIFT', $2, '2026-01-01', '07:45:00', '08:00:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE'),
              ($1, 'GATE', 'SHIFT', $2, '2026-01-01', '07:30:00', '08:00:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE')`,
      [schoolId, shiftMananaId]
    );

    // Tutor de sección 1A es tutorAccountId
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
       VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', 'ACTIVE', $4),
              ($1, $2, $5, 'FIRST_REGISTRAR', '2026-01-01', 'ACTIVE', $4)`,
      [schoolId, section1Id, tutorAccountId, adminAccountId, teacher2AccountId]
    );

    // Tutor de sección 1B es otherTutorAccountId
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
       VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', 'ACTIVE', $4)`,
      [schoolId, section2Id, otherTutorAccountId, adminAccountId]
    );

    // 5. Configurar sesión de aula cerrada y registros de puerta para generar discrepancias base
    const sessions = await classroomService.listClassSessions(teacher2AccountId, schoolId, {
      schoolDay,
      sectionId: section1Id,
    });
    const sessionId = sessions.items[0].id;

    await classroomService.startClassSession(
      teacher2AccountId,
      schoolId,
      sessionId,
      { expectedVersion: 1 }
    );

    // student2 está PRESENT en aula
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification,
         recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES
         ($1, $2, $3, $4, 'PRESENT', 'ON_TIME', 'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW())`,
      [schoolId, sessionId, student2Id, schoolDay, teacher2AccountId]
    );

    // student1 ingresó por puerta (ENTRY)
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

    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
         time_source, method, actor_id, status, created_at
       ) VALUES
         (gen_random_uuid(), $1, $2, $3, $4, NOW(), NOW(), 'SERVER_OBSERVED', 'QR', $5, 'ACTIVE', NOW())`,
      [schoolId, gateDayId, gatePointId, student1Id, adminAccountId]
    );

    // Cerrar sesión de aula (student1 queda ABSENT)
    const preview = await classroomService.previewClassClose(
      teacher2AccountId,
      schoolId,
      sessionId,
      { expectedVersion: 2 }
    );
    await classroomService.closeClassSession(
      teacher2AccountId,
      schoolId,
      sessionId,
      { closePreviewId: preview.id, expectedVersion: 2 }
    );

    // Ejecutar detección para sembrar las 2 discrepancias iniciales en OPEN
    const detected = await supervisionService.detectDiscrepancies(adminAccountId, schoolId, {
      schoolDay,
      sectionId: section1Id,
    });
    const d1 = detected.find((d) => d.studentId === student1Id)!;
    const d2 = detected.find((d) => d.studentId === student2Id)!;
    discrepancy1Id = d1.id;
    discrepancy2Id = d2.id;

    // Crear una corrección formal válida en app.corrections para student1 (para vincular en TC-SUP-04-P)
    const corrRes = await pool.query(
      `INSERT INTO app.corrections (
         school_id, context, student_id, school_day, type, status, requested_change, reason, requested_by
       ) VALUES ($1, 'CLASS', $2, $3, 'MISSING_RECORD', 'APPROVED', '{"presence": "PRESENT"}', 'Corrección por presencia tardía en enfermería', $4)
       RETURNING id`,
      [schoolId, student1Id, schoolDay, adminAccountId]
    );
    sampleCorrectionId = corrRes.rows[0].id;
  });

  describe('TC-SUP-04-P: Escenarios positivos de gestión de discrepancias', () => {
    it('Aceptación positiva 1: Tutor asigna caso de su sección, agrega notas e investiga (pasa a INVESTIGATING)', async () => {
      const updated = await supervisionService.updateDiscrepancy(
        tutorAccountId,
        schoolId,
        discrepancy1Id,
        {
          status: 'INVESTIGATING',
          assignedTo: tutorAccountId,
          notes: 'Se entrevista al apoderado y se consulta registro de enfermería.',
          expectedVersion: 1,
        }
      );

      expect(updated.id).toBe(discrepancy1Id);
      expect(updated.status).toBe('INVESTIGATING');
      expect(updated.assignedTo).toBe(tutorAccountId);
      expect(updated.notes).toContain('enfermería');
      expect(updated.version).toBe(2);

      // Verificación directa en base de datos
      const rowRes = await pool.query(
        `SELECT status, assigned_to, notes, version FROM app.discrepancies WHERE id = $1`,
        [discrepancy1Id]
      );
      expect(rowRes.rows[0].status).toBe('INVESTIGATING');
      expect(rowRes.rows[0].assigned_to).toBe(tutorAccountId);
      expect(rowRes.rows[0].version).toBe(2);
    });

    it('Aceptación positiva 2: Tutor resuelve discrepancia (RESOLVED) con motivo y vinculación a corrección formal', async () => {
      // 1. Pasar primero a INVESTIGATING
      await supervisionService.updateDiscrepancy(tutorAccountId, schoolId, discrepancy1Id, {
        status: 'INVESTIGATING',
        expectedVersion: 1,
      });

      // 2. Resolver discrepancia vinculando sampleCorrectionId
      const resolved = await supervisionService.updateDiscrepancy(tutorAccountId, schoolId, discrepancy1Id, {
        status: 'RESOLVED',
        reason: 'Aclarado: el estudiante estuvo en tópico de enfermería durante la toma de lista.',
        correctionId: sampleCorrectionId,
        expectedVersion: 2,
      });

      expect(resolved.status).toBe('RESOLVED');
      expect(resolved.reason).toContain('tópico de enfermería');
      expect(resolved.correctionId).toBe(sampleCorrectionId);
      expect(resolved.version).toBe(3);

      // Verificación en BD
      const rowRes = await pool.query(
        `SELECT status, reason, correction_id, version FROM app.discrepancies WHERE id = $1`,
        [discrepancy1Id]
      );
      expect(rowRes.rows[0].status).toBe('RESOLVED');
      expect(rowRes.rows[0].correction_id).toBe(sampleCorrectionId);
      expect(rowRes.rows[0].version).toBe(3);
    });

    it('Aceptación positiva 3: ADMIN descarta discrepancia (DISMISSED) con motivo explícito', async () => {
      const dismissed = await supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy2Id, {
        status: 'DISMISSED',
        reason: 'Error en lector óptico de puerta ya subsanado administrativamente.',
        expectedVersion: 1,
      });

      expect(dismissed.status).toBe('DISMISSED');
      expect(dismissed.reason).toContain('Error en lector óptico');
      expect(dismissed.version).toBe(2);

      // Verificación en BD
      const rowRes = await pool.query(
        `SELECT status, reason, version FROM app.discrepancies WHERE id = $1`,
        [discrepancy2Id]
      );
      expect(rowRes.rows[0].status).toBe('DISMISSED');
      expect(rowRes.rows[0].version).toBe(2);
    });
  });

  describe('TC-SUP-04-N: Escenarios negativos y de fallo obligatorio', () => {
    it('Invariante negativo obligatorio 1: Cerrar caso (RESOLVED o DISMISSED) NO inventa asistencia ni modifica ambos controles', async () => {
      // Tomamos snapshot previo de aula y puerta
      const classResultsBefore = await pool.query(
        `SELECT student_id, presence, punctuality FROM app.class_results WHERE school_id = $1 ORDER BY student_id`,
        [schoolId]
      );
      const gateEntriesBefore = await pool.query(
        `SELECT student_id, status FROM app.gate_entries WHERE school_id = $1 ORDER BY student_id`,
        [schoolId]
      );

      // ADMIN resuelve la discrepancia
      await supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy1Id, {
        status: 'RESOLVED',
        reason: 'Caso analizado sin alteración automática de controles.',
        expectedVersion: 1,
      });

      // Tomamos snapshot posterior y comparamos
      const classResultsAfter = await pool.query(
        `SELECT student_id, presence, punctuality FROM app.class_results WHERE school_id = $1 ORDER BY student_id`,
        [schoolId]
      );
      const gateEntriesAfter = await pool.query(
        `SELECT student_id, status FROM app.gate_entries WHERE school_id = $1 ORDER BY student_id`,
        [schoolId]
      );

      expect(classResultsAfter.rows).toEqual(classResultsBefore.rows);
      expect(gateEntriesAfter.rows).toEqual(gateEntriesBefore.rows);
    });

    it('Invariante negativo obligatorio 2: Modificar una discrepancia en estado terminal (RESOLVED o DISMISSED) es rechazado con ConflictError', async () => {
      // 1. Poner en RESOLVED
      await supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy1Id, {
        status: 'RESOLVED',
        reason: 'Caso cerrado formalmente.',
        expectedVersion: 1,
      });

      // 2. Intentar re-modificar discrepancia cerrada
      await expect(
        supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy1Id, {
          notes: 'Intento de modificar notas en caso cerrado',
          expectedVersion: 2,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('Invariante negativo obligatorio 3: Intentar resolver o descartar sin motivo obligatorio es rechazado con ValidationError', async () => {
      // Intentar pasar a RESOLVED sin motivo
      await expect(
        supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy1Id, {
          status: 'RESOLVED',
          expectedVersion: 1,
        })
      ).rejects.toThrow(ValidationError);

      // Intentar pasar a DISMISSED con motivo en blanco
      await expect(
        supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy1Id, {
          status: 'DISMISSED',
          reason: '   ',
          expectedVersion: 1,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('Invariante negativo obligatorio 4: Conflicto de versión optimista (expectedVersion incorrecta) es rechazado con ConflictError', async () => {
      await expect(
        supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy1Id, {
          status: 'INVESTIGATING',
          expectedVersion: 99, // versión incorrecta
        })
      ).rejects.toThrow(ConflictError);
    });

    it('Invariante negativo obligatorio 5: Tutor intentando modificar discrepancia de una sección ajena es rechazado con ForbiddenError', async () => {
      // otherTutorAccountId es tutor de sección 1B, discrepancy1Id pertenece a sección 1A
      await expect(
        supervisionService.updateDiscrepancy(otherTutorAccountId, schoolId, discrepancy1Id, {
          status: 'INVESTIGATING',
          expectedVersion: 1,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 6: Asignación de tutor revocada elimina acceso inmediato con ForbiddenError', async () => {
      // Revocamos la asignación de tutorAccountId en sección 1A
      await pool.query(
        `UPDATE app.section_staff_assignments
         SET status = 'REVOKED'
         WHERE school_id = $1 AND section_id = $2 AND account_id = $3`,
        [schoolId, section1Id, tutorAccountId]
      );

      await expect(
        supervisionService.updateDiscrepancy(tutorAccountId, schoolId, discrepancy1Id, {
          status: 'INVESTIGATING',
          expectedVersion: 1,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 7: Vinculación de corrección inexistente o de otro estudiante es rechazada con ValidationError', async () => {
      // 1. Corrección inexistente
      await expect(
        supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy1Id, {
          status: 'RESOLVED',
          reason: 'Motivo válido',
          correctionId: randomUUID(),
          expectedVersion: 1,
        })
      ).rejects.toThrow(ValidationError);

      // 2. Corrección perteneciente a otro estudiante (student2)
      const otherStudentCorrRes = await pool.query(
        `INSERT INTO app.corrections (
           school_id, context, student_id, school_day, type, status, requested_change, reason, requested_by
         ) VALUES ($1, 'CLASS', $2, $3, 'MISSING_RECORD', 'APPROVED', '{"presence": "PRESENT"}', 'Corrección de Camila', $4)
         RETURNING id`,
        [schoolId, student2Id, schoolDay, adminAccountId]
      );
      const otherCorrId = otherStudentCorrRes.rows[0].id;

      // Intentamos vincularla a la discrepancia de student1
      await expect(
        supervisionService.updateDiscrepancy(adminAccountId, schoolId, discrepancy1Id, {
          status: 'RESOLVED',
          reason: 'Motivo válido',
          correctionId: otherCorrId,
          expectedVersion: 1,
        })
      ).rejects.toThrow(ValidationError);
    });
  });
});
