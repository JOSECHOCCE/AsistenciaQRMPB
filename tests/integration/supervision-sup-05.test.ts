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
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-SUP-05: Historial de responsables y trazabilidad de sesión (RF-SUP-05, TC-SUP-05-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let classroomService: ClassroomService;
  let gateService: GateService;
  let supervisionService: SupervisionService;

  const schoolId = '00000000-0000-4000-8000-000000000095';
  const adminEmail = 'admin.sup05@colegio-test.edu.pe';
  const tutorEmail = 'tutor.sup05@colegio-test.edu.pe';
  const teacher1Email = 'docente1.sup05@colegio-test.edu.pe';
  const teacher2Email = 'docente2.sup05@colegio-test.edu.pe';
  const otherTutorEmail = 'othertutor.sup05@colegio-test.edu.pe';

  let adminAccountId: string;
  let tutorAccountId: string;
  let teacher1AccountId: string;
  let teacher2AccountId: string;
  let otherTutorAccountId: string;

  let academicYearId: string;
  let levelPrimariaId: string;
  let shiftMananaId: string;
  let grade1Id: string;
  let section1Id: string; // 1A
  let section2Id: string; // 1B

  let student1Id: string;
  let student2Id: string;
  let sessionId: string;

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
      ON CONFLICT (auth_provider, auth_subject) DO UPDATE
        SET email = EXCLUDED.email, given_names = EXCLUDED.given_names, family_names = EXCLUDED.family_names,
            password_hash = EXCLUDED.password_hash, active = TRUE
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
    await pool.query(`DELETE FROM app.reopen_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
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

    const teacher1Acc = await createAccount(
      teacher1Email,
      'Teacher1Pass123!',
      'TEACHER',
      'Raúl',
      'Salas'
    );
    teacher1AccountId = teacher1Acc.id;

    const teacher2Acc = await createAccount(
      teacher2Email,
      'Teacher2Pass123!',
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
       VALUES ($1, 'STU-501', 'Andrés', 'Silva', 'ACTIVE') RETURNING id`,
      [schoolId]
    );
    student1Id = st1Res.rows[0].id;

    const st2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'STU-502', 'Camila', 'Torres', 'ACTIVE') RETURNING id`,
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
       VALUES ($1, 'CLASS', 'SHIFT', $2, '2026-01-01', '07:45:00', '08:00:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE')`,
      [schoolId, shiftMananaId]
    );

    // Asignación de tutor y docentes
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
       VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', 'ACTIVE', $4),
              ($1, $2, $5, 'FIRST_REGISTRAR', '2026-01-01', 'ACTIVE', $4),
              ($1, $2, $6, 'SUBSTITUTE', '2026-01-01', 'ACTIVE', $4)`,
      [schoolId, section1Id, tutorAccountId, adminAccountId, teacher1AccountId, teacher2AccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, status, assigned_by)
       VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', 'ACTIVE', $4)`,
      [schoolId, section2Id, otherTutorAccountId, adminAccountId]
    );

    // 5. Construir un ciclo de vida real y completo para la sesión de sección 1A
    const sessions = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
      schoolDay,
      sectionId: section1Id,
    });
    sessionId = sessions.items[0].id;

    // Hito 1: Apertura de sesión por teacher1AccountId (08:01:00)
    clock.set(new Date('2026-10-15T08:01:00Z'));
    await classroomService.startClassSession(teacher1AccountId, schoolId, sessionId, {
      expectedVersion: 1,
    });

    // Hito 2: Registro de presencia en aula por teacher1AccountId (08:05:00)
    clock.set(new Date('2026-10-15T08:05:00Z'));
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification,
         recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
       ) VALUES
         ($1, $2, $3, $4, 'PRESENT', 'ON_TIME', 'NONE', NOW(), 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW())`,
      [schoolId, sessionId, student1Id, schoolDay, teacher1AccountId]
    );

    // Hito 3: Solicitud de transferencia de titularidad a teacher2AccountId (08:15:00)
    clock.set(new Date('2026-10-15T08:15:00Z'));
    const transferReq = await classroomService.requestTransfer(teacher1AccountId, schoolId, sessionId, {
      toAccountId: teacher2AccountId,
      reason: 'Urgencia médica personal, entrega de aula a docente suplente',
      expectedVersion: 2,
    });

    // Hito 4: Aceptación de transferencia por teacher2AccountId (08:17:00)
    clock.set(new Date('2026-10-15T08:17:00Z'));
    await classroomService.acceptTransfer(teacher2AccountId, schoolId, transferReq.id, {
      expectedVersion: 2,
    });

    // Hito 5: Cierre de sesión de aula por teacher2AccountId (08:35:00)
    clock.set(new Date('2026-10-15T08:35:00Z'));
    const closePreview = await classroomService.previewClassClose(teacher2AccountId, schoolId, sessionId, {
      expectedVersion: 3,
    });
    await classroomService.closeClassSession(teacher2AccountId, schoolId, sessionId, {
      closePreviewId: closePreview.id,
      expectedVersion: 3,
    });

    // Hito 6: Reapertura administrativa de la sesión por adminAccountId (09:10:00)
    clock.set(new Date('2026-10-15T09:10:00Z'));
    const reopenPreview = await classroomService.previewClassReopen(adminAccountId, schoolId, sessionId, {
      newOwnerId: teacher1AccountId,
      reason: 'Reapertura para registro extemporáneo de estudiantes en taller oficial',
      expectedVersion: 4,
    });
    await classroomService.reopenClassSession(adminAccountId, schoolId, sessionId, {
      reopenPreviewId: reopenPreview.id,
      expectedVersion: 4,
    });

    // Hito 7: Corrección formal aprobada en app.corrections (09:30:00)
    clock.set(new Date('2026-10-15T09:30:00Z'));
    await pool.query(
      `INSERT INTO app.corrections (
         school_id, context, student_id, school_day, type, status, requested_change,
         reason, requested_by, requested_at, decided_by, decided_at, decision_reason
       ) VALUES (
         $1, 'CLASS', $2, $3, 'LATE_ARRIVAL', 'APPROVED', '{"presence": "PRESENT", "punctuality": "LATE"}',
         'Llegada tardía justificada por lluvia', $4, NOW(), $5, NOW(), 'Justificación verificada por dirección'
       )`,
      [schoolId, student2Id, schoolDay, teacher1AccountId, adminAccountId]
    );
  });

  describe('TC-SUP-05-P: Escenarios positivos de reconstrucción de historial', () => {
    it('Aceptación positiva 1: Reconstrucción completa de la línea de tiempo identifica con veracidad autores y eventos', async () => {
      const history = await supervisionService.getSessionHistory(adminAccountId, schoolId, sessionId);

      expect(history.sessionId).toBe(sessionId);
      expect(history.schoolId).toBe(schoolId);
      expect(history.sectionId).toBe(section1Id);
      expect(history.sectionName).toBe('1A');
      expect(history.schoolDay).toBe(schoolDay);
      expect(history.currentState).toBe('OPEN'); // reabierta
      expect(history.currentClosureCycle).toBe(2);

      const events = history.timeline;
      expect(events.length).toBeGreaterThanOrEqual(6);

      // Evento 1: SESSION_OPENED por teacher1AccountId (Raúl Salas)
      const evOpened = events.find((e) => e.eventType === 'SESSION_OPENED');
      expect(evOpened).toBeDefined();
      expect(evOpened!.actorId).toBe(teacher1AccountId);
      expect(evOpened!.actorName).toContain('Raúl Salas');

      // Evento 2: PRESENCE_RECORDED por teacher1AccountId
      const evPresence = events.find((e) => e.eventType === 'PRESENCE_RECORDED');
      expect(evPresence).toBeDefined();
      expect(evPresence!.actorId).toBe(teacher1AccountId);
      expect(evPresence!.details?.studentId).toBe(student1Id);

      // Evento 3: TRANSFER_REQUESTED por teacher1AccountId a teacher2AccountId
      const evTransferReq = events.find((e) => e.eventType === 'TRANSFER_REQUESTED');
      expect(evTransferReq).toBeDefined();
      expect(evTransferReq!.actorId).toBe(teacher1AccountId);
      expect(evTransferReq!.details?.toAccountId).toBe(teacher2AccountId);

      // Evento 4: TRANSFER_ACCEPTED por teacher2AccountId (Laura Guzmán)
      const evTransferAcc = events.find((e) => e.eventType === 'TRANSFER_ACCEPTED');
      expect(evTransferAcc).toBeDefined();
      expect(evTransferAcc!.actorId).toBe(teacher2AccountId);
      expect(evTransferAcc!.actorName).toContain('Laura Guzmán');

      // Evento 5: SESSION_CLOSED por teacher2AccountId
      const evClosed = events.find((e) => e.eventType === 'SESSION_CLOSED');
      expect(evClosed).toBeDefined();
      expect(evClosed!.actorId).toBe(teacher2AccountId);
      expect(evClosed!.actorName).toContain('Laura Guzmán');

      // Evento 6: SESSION_REOPENED por adminAccountId (Valeria Mendoza)
      const evReopened = events.find((e) => e.eventType === 'SESSION_REOPENED');
      expect(evReopened).toBeDefined();
      expect(evReopened!.actorId).toBe(adminAccountId);
      expect(evReopened!.actorName).toContain('Valeria Mendoza');
      expect(evReopened!.details?.reason).toContain('taller oficial');

      // Evento 7: CORRECTION_APPLIED decidida por adminAccountId
      const evCorrection = events.find((e) => e.eventType === 'CORRECTION_APPLIED');
      expect(evCorrection).toBeDefined();
      expect(evCorrection!.actorId).toBe(adminAccountId);
      expect(evCorrection!.details?.type).toBe('LATE_ARRIVAL');

      // Verificación de orden cronológico estricto (occurredAt ascendente)
      for (let i = 1; i < events.length; i++) {
        const prevTime = new Date(events[i - 1].occurredAt).getTime();
        const currTime = new Date(events[i].occurredAt).getTime();
        expect(currTime).toBeGreaterThanOrEqual(prevTime);
      }
    });

    it('Aceptación positiva 2: Tutor asignado consulta historial de su sección y visualiza dueños sucesivos', async () => {
      const history = await supervisionService.getSessionHistory(tutorAccountId, schoolId, sessionId);

      expect(history.sessionId).toBe(sessionId);
      expect(history.sectionId).toBe(section1Id);
      expect(history.timeline.length).toBeGreaterThanOrEqual(6);
      expect(history.timeline.some((e) => e.eventType === 'SESSION_OPENED')).toBe(true);
      expect(history.timeline.some((e) => e.eventType === 'SESSION_CLOSED')).toBe(true);
    });

    it('Aceptación positiva 3: ADMIN consulta historial y reconoce titular de cada tramo', async () => {
      const history = await supervisionService.getSessionHistory(adminAccountId, schoolId, sessionId);
      expect(history.timeline.some((e) => e.actorId === teacher1AccountId)).toBe(true);
      expect(history.timeline.some((e) => e.actorId === teacher2AccountId)).toBe(true);
      expect(history.timeline.some((e) => e.actorId === adminAccountId)).toBe(true);
    });
  });

  describe('TC-SUP-05-N: Escenarios negativos y de fallo obligatorio', () => {
    it('Invariante negativo obligatorio 1: Modificación posterior de nombre o rol no elimina identidad histórica', async () => {
      // 1. Modificamos el nombre y correo del docente que abrió la sesión (teacher1AccountId)
      await pool.query(
        `UPDATE app.accounts
         SET given_names = 'NombreModificado', family_names = 'ApellidoModificado'
         WHERE id = $1`,
        [teacher1AccountId]
      );

      // 2. Revocamos roles actuales de teacher1AccountId
      await pool.query(
        `UPDATE app.account_roles
         SET valid_to = '2026-01-02'
         WHERE account_id = $1`,
        [teacher1AccountId]
      );

      // 3. Consultamos nuevamente el historial
      const history = await supervisionService.getSessionHistory(adminAccountId, schoolId, sessionId);

      // Verificamos que el evento de apertura conserva inequívocamente su actorId histórico
      const evOpened = history.timeline.find((e) => e.eventType === 'SESSION_OPENED');
      expect(evOpened).toBeDefined();
      expect(evOpened!.actorId).toBe(teacher1AccountId);
      // El evento sigue presente y la trazabilidad histórica de su autoría no se ha borrado ni roto
      expect(evOpened!.occurredAt).toBeDefined();
    });

    it('Invariante negativo obligatorio 2: Tutor intentando consultar historial de una sección ajena es rechazado con ForbiddenError', async () => {
      // otherTutorAccountId es tutor de sección 1B, intenta consultar sesión de sección 1A
      await expect(
        supervisionService.getSessionHistory(otherTutorAccountId, schoolId, sessionId)
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 3: Asignación de tutor revocada elimina acceso con ForbiddenError', async () => {
      // Revocamos la asignación de tutorAccountId en sección 1A
      await pool.query(
        `UPDATE app.section_staff_assignments
         SET status = 'REVOKED'
         WHERE school_id = $1 AND section_id = $2 AND account_id = $3`,
        [schoolId, section1Id, tutorAccountId]
      );

      await expect(
        supervisionService.getSessionHistory(tutorAccountId, schoolId, sessionId)
      ).rejects.toThrow(ForbiddenError);
    });

    it('Invariante negativo obligatorio 4: Consulta de sesión inexistente es rechazada con NotFoundError', async () => {
      const nonExistentSessionId = randomUUID();
      await expect(
        supervisionService.getSessionHistory(adminAccountId, schoolId, nonExistentSessionId)
      ).rejects.toThrow(NotFoundError);
    });

    it('Invariante negativo obligatorio 5: Usuario con cuenta inactiva es rechazado con ForbiddenError', async () => {
      await pool.query(`UPDATE app.accounts SET active = FALSE WHERE id = $1`, [tutorAccountId]);

      await expect(
        supervisionService.getSessionHistory(tutorAccountId, schoolId, sessionId)
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
