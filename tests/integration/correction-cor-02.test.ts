import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { CorrectionService } from '../../src/server/corrections/correction_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-COR-02: Decisión de corrección (RF-COR-02, TC-COR-02-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let correctionService: CorrectionService;

  const schoolId = '00000000-0000-4000-8000-000000000082';
  const adminEmail = 'admin.cor02@colegio-test.edu.pe';
  const tutorEmail = 'tutor.cor02@colegio-test.edu.pe';
  const otherTutorEmail = 'otro.tutor.cor02@colegio-test.edu.pe';
  const teacherEmail = 'docente.cor02@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.cor02@colegio-test.edu.pe';

  let adminAccountId: string;
  let tutorAccountId: string;
  let otherTutorAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftId: string;
  let section1Id: string;
  let section2Id: string;
  let student1Id: string;
  let student2Id: string;
  let closedSession1Id: string;
  let gateDayId: string;
  let gatePointId: string;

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
    clock = new ControlledTestClock('2026-03-02T16:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    correctionService = new CorrectionService(pool, clock, authService);

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Decisiones Test', 'America/Lima', 'ACTIVE', 'soporte@cor02.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de datos relacionados
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_expected WHERE gate_day_id IN (SELECT id FROM app.gate_days WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE session_id IN (SELECT id FROM app.class_sessions WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE session_id IN (SELECT id FROM app.class_sessions WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.guardians WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});

    // 3. Cuentas
    const adminAcc = await createAccount(adminEmail, 'AdminPassCor02!', 'ADMIN', 'Admin', 'Decisiones');
    adminAccountId = adminAcc.id;

    const tutorAcc = await createAccount(tutorEmail, 'TutorPassCor02!', 'TEACHER', 'Tutor', 'SeccionUno');
    tutorAccountId = tutorAcc.id;

    const otherTutorAcc = await createAccount(otherTutorEmail, 'OtroTutorCor02!', 'TEACHER', 'Tutor', 'SeccionDos');
    otherTutorAccountId = otherTutorAcc.id;

    const teacherAcc = await createAccount(teacherEmail, 'DocenteCor02!', 'TEACHER', 'Docente', 'SinTutoria');
    teacherAccountId = teacherAcc.id;

    const guardianAcc = await createAccount(guardianEmail, 'ApodPassCor02!', 'GUARDIAN', 'Apoderado', 'Familia');
    guardianAccountId = guardianAcc.id;

    // 4. Estructura escolar
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI-02', 1)
       RETURNING id`,
      [schoolId]
    );
    levelId = levRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Manana', 'TM-02', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Quinto de Primaria', '5P-02', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes1 = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Quinto A', '5A-02', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    section1Id = secRes1.rows[0].id;

    const secRes2 = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Quinto B', '5B-02', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    section2Id = secRes2.rows[0].id;

    // Asignación de Tutor: tutorAccountId es TUTOR de section1Id
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, valid_from, assigned_by, status, version
       ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE', 1)`,
      [schoolId, section1Id, tutorAccountId, adminAccountId]
    );

    // Asignación de Otro Tutor: otherTutorAccountId es TUTOR de section2Id
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, valid_from, assigned_by, status, version
       ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE', 1)`,
      [schoolId, section2Id, otherTutorAccountId, adminAccountId]
    );

    // Estudiantes: Alumno 1 en Sección 1; Alumno 2 en Sección 2
    const s1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'ALU-COR02-1', 'Ana', 'Ramos', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    student1Id = s1Res.rows[0].id;

    const s2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'ALU-COR02-2', 'Bruno', 'Salas', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    student2Id = s2Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, academicYearId, student1Id, section1Id]
    );

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, academicYearId, student2Id, section2Id]
    );

    // Vínculo familiar para Student 1
    const g1Res = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version)
       VALUES ($1, $2, 'Apoderado', 'Familia', 'DNI', '44112288', '999111888', 'apod.cor02@test.edu.pe', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId, guardianAccountId]
    );
    const guardian1Id = g1Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version)
       VALUES ($1, $2, $3, 'LEGAL_GUARDIAN', TRUE, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, guardian1Id, student1Id]
    );

    // Sesión de clase CERRADA para Sección 1 en '2026-03-02'
    const sessRes = await pool.query(
      `INSERT INTO app.class_sessions (
         school_id, section_id, school_day, state, quality_status,
         owner_id, opened_by, closed_by, ownership_version, closure_cycle,
         opened_at, closed_at, version
       ) VALUES (
         $1, $2, '2026-03-02', 'CLOSED', 'NORMAL',
         $3, $3, $3, 1, 1,
         '2026-03-02T13:00:00Z', '2026-03-02T15:30:00Z', 1
       ) RETURNING id`,
      [schoolId, section1Id, teacherAccountId]
    );
    closedSession1Id = sessRes.rows[0].id;

    // Roster de la sesión
    await pool.query(
      `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot, exempt, version)
       VALUES ($1, $2, $3, $4, FALSE, 1)`,
      [closedSession1Id, schoolId, student1Id, JSON.stringify({ code: 'ALU-COR02-1', givenNames: 'Ana', familyNames: 'Ramos' })]
    );

    // Registro de resultado previo: Student 1 está inicialmente ABSENT en la sesión cerrada
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, status, presence, punctuality, method,
         recorded_at, actor_id, version
       ) VALUES (
         $1, $2, $3, '2026-03-02', 'ACTIVE', 'ABSENT', 'UNDETERMINED', 'SYSTEM_CLOSURE',
         '2026-03-02T15:30:00Z', $4, 1
       )`,
      [schoolId, closedSession1Id, student1Id, teacherAccountId]
    );

    // 5. Horario versionado para puerta
    const schRes = await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-01', '07:30:00', '08:00:00', '08:45:00', 'AT_ARRIVAL', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId, shiftId]
    );
    const scheduleId = schRes.rows[0].id;

    // Puerta: punto de ingreso y jornada de puerta
    const gpRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, name, code, active)
       VALUES ($1, 'Puerta Principal', 'PTA-01', TRUE)
       RETURNING id`,
      [schoolId]
    );
    gatePointId = gpRes.rows[0].id;

    gateDayId = randomUUID();
    await pool.query(
      `INSERT INTO app.gate_days (
         id, school_id, school_day, shift_id, schedule_version_id, state, quality_status, opened_at, opened_by, version
       ) VALUES ($1, $2, '2026-03-02', $3, $4, 'CLOSED', 'NORMAL', NOW() - INTERVAL '3 hours', $5, 1)`,
      [gateDayId, schoolId, shiftId, scheduleId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.gate_expected (gate_day_id, school_id, student_id, section_id, enrollment_snapshot, exempt)
       VALUES ($1, $2, $3, $4, $5, FALSE)`,
      [gateDayId, schoolId, student1Id, section1Id, JSON.stringify({ code: 'ALU-COR02-1', givenNames: 'Ana', familyNames: 'Ramos' })]
    );
  });

  describe('TC-COR-02-P: Escenarios Positivos — Decisión y Ejecución de Correcciones', () => {
    it('DEC-18: aprueba una presencia omitida sin crear tardanza ni cambiar puerta', async () => {
      await pool.query(`UPDATE app.class_results SET status = 'INVALIDATED', presence = 'INVALIDATED' WHERE session_id = $1 AND student_id = $2`, [closedSession1Id, student1Id]);
      const request = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS', targetId: closedSession1Id, studentId: student1Id, schoolDay: '2026-03-02',
        type: 'MISSING_RECORD', requestedChange: { presence: 'PRESENT' },
        reason: 'El estudiante estuvo presente y no se registró',
      });
      const decision = await correctionService.decideCorrection(tutorAccountId, schoolId, request.id, {
        expectedVersion: 1, decision: 'APPROVED', reason: 'Presencia verificada con la lista del docente',
      });
      expect(decision.status).toBe('APPROVED');
      const result = await pool.query(`SELECT presence, punctuality, effective_arrival_at, time_source FROM app.class_results WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`, [closedSession1Id, student1Id]);
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]).toMatchObject({ presence: 'PRESENT', punctuality: 'UNDETERMINED', effective_arrival_at: null, time_source: 'NONE' });
      const gate = await pool.query(`SELECT id FROM app.gate_entries WHERE gate_day_id = $1 AND student_id = $2`, [gateDayId, student1Id]);
      expect(gate.rows).toHaveLength(0);
    });

    it('DEC-18: no crea una falta al aprobar una justificación sin resultado de aula', async () => {
      await pool.query(`UPDATE app.class_results SET status = 'INVALIDATED', presence = 'INVALIDATED' WHERE session_id = $1 AND student_id = $2`, [closedSession1Id, student1Id]);
      const request = await correctionService.requestCorrection(guardianAccountId, schoolId, {
        context: 'CLASS', targetId: closedSession1Id, studentId: student1Id, schoolDay: '2026-03-02',
        type: 'JUSTIFICATION', requestedChange: {}, reason: 'Explicación del registro que quedó pendiente',
      });
      const decision = await correctionService.decideCorrection(tutorAccountId, schoolId, request.id, {
        expectedVersion: 1, decision: 'APPROVED', reason: 'Explicación revisada y documentada',
      });
      expect(decision.status).toBe('APPROVED');
      const results = await pool.query(`SELECT presence FROM app.class_results WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`, [closedSession1Id, student1Id]);
      expect(results.rows).toHaveLength(0);
      const events = await pool.query(`SELECT event_id FROM app.outbox_events WHERE event_type = 'ClassroomAttendanceCorrected.v1' AND payload->>'correctionId' = $1`, [request.id]);
      expect(events.rows).toHaveLength(0);
    });

    it('DEC-18: no aprueba una solicitud histórica pendiente que crearía tardanza de aula', async () => {
      const legacy = await pool.query(
        `INSERT INTO app.corrections (school_id, context, target_id, student_id, school_day, type, status, requested_change, reason, requested_by)
         VALUES ($1, 'CLASS', $2, $3, '2026-03-02', 'LATE_ARRIVAL', 'SUBMITTED', $4::jsonb, 'Solicitud histórica de prueba', $5) RETURNING id`,
        [schoolId, closedSession1Id, student1Id, JSON.stringify({ presence: 'PRESENT', punctuality: 'LATE' }), teacherAccountId]
      );
      await expect(correctionService.decideCorrection(tutorAccountId, schoolId, legacy.rows[0].id, {
        expectedVersion: 1, decision: 'APPROVED', reason: 'Revisión de una solicitud anterior',
      })).rejects.toThrow(ConflictError);
      const request = await pool.query(`SELECT status FROM app.corrections WHERE id = $1`, [legacy.rows[0].id]);
      expect(request.rows[0].status).toBe('SUBMITTED');
      const result = await pool.query(`SELECT presence, punctuality FROM app.class_results WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`, [closedSession1Id, student1Id]);
      expect(result.rows[0]).toMatchObject({ presence: 'ABSENT', punctuality: 'UNDETERMINED' });
    });

    it('permite al tutor registrar una presencia omitida sin alterar puerta', async () => {
      await pool.query(`UPDATE app.class_results SET status = 'INVALIDATED', presence = 'INVALIDATED' WHERE session_id = $1 AND student_id = $2`, [closedSession1Id, student1Id]);
      // 1. Docente solicita registrar una presencia omitida.
      const req = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: {
          presence: 'PRESENT',
        },
        reason: 'El alumno ingresó después del cierre con pase debidamente firmado de coordinación',
      });

      expect(req.status).toBe('SUBMITTED');
      expect(req.version).toBe(1);

      // 2. El tutor de la sección 1 decide y APRUEBA la corrección
      const decision = await correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
        expectedVersion: 1,
        decision: 'APPROVED',
        reason: 'Aprobado conforme al pase físico verificado con coordinación pedagógica',
      });

      expect(decision.status).toBe('APPROVED');
      expect(decision.decidedBy).toBe(tutorAccountId);
      expect(decision.version).toBe(2);

      // 3. Verificar presencia sin clasificación de puntualidad.
      const resAula = await pool.query(
        `SELECT presence, punctuality, time_source, method, version, justification
         FROM app.class_results
         WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [closedSession1Id, student1Id]
      );
      expect(resAula.rows.length).toBe(1);
      expect(resAula.rows[0].presence).toBe('PRESENT');
      expect(resAula.rows[0].punctuality).toBe('UNDETERMINED');
      expect(resAula.rows[0].time_source).toBe('NONE');
      expect(resAula.rows[0].method).toBe('EXCEPTIONAL');
      expect(resAula.rows[0].version).toBe(1);

      // 4. AISLAMIENTO ESTRICTO DE CONTEXTOS: la puerta NO debe haber sido alterada
      const resPuerta = await pool.query(
        `SELECT * FROM app.gate_entries WHERE student_id = $1 AND gate_day_id = $2`,
        [student1Id, gateDayId]
      );
      expect(resPuerta.rows.length).toBe(0);

      // 5. La sesión de clase continúa en estado CLOSED
      const resSession = await pool.query(
        `SELECT state FROM app.class_sessions WHERE id = $1`,
        [closedSession1Id]
      );
      expect(resSession.rows[0].state).toBe('CLOSED');

      // 6. Verificar outbox event ClassroomAttendanceCorrected.v1
      const outboxRes = await pool.query(
        `SELECT * FROM app.outbox_events
         WHERE school_id = $1 AND event_type = 'ClassroomAttendanceCorrected.v1' AND payload->>'correctionId' = $2
         ORDER BY occurred_at DESC LIMIT 1`,
        [schoolId, req.id]
      );
      expect(outboxRes.rows.length).toBe(1);
      expect(outboxRes.rows[0].aggregate_type).toBe('CLASS_RESULT');
      const payload = typeof outboxRes.rows[0].payload === 'string'
        ? JSON.parse(outboxRes.rows[0].payload)
        : outboxRes.rows[0].payload;
      expect(payload.studentId).toBe(student1Id);
      expect(payload.context).toBe('CLASS');
      expect(payload.decidedBy).toBe(tutorAccountId);
    });

    it('debe permitir a ADMIN resolver corrección de GATE, creando ingreso excepcional sin alterar aula', async () => {
      // 1. ADMIN solicita corrección de GATE para student1
      // Usamos teacherAccountId como solicitante para no violar auto-aprobación del admin
      const req = await correctionService.requestCorrection(adminAccountId, schoolId, {
        context: 'GATE',
        targetId: gateDayId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'LATE_ARRIVAL',
        requestedChange: {
          punctuality: 'LATE',
          effectiveArrivalAt: '2026-03-02T13:10:00.000Z',
        },
        reason: 'Ingreso tardío de alumno registrado manualmente en cuaderno de portería',
      });

      // Crear otro admin para decidir y verificar no auto-aprobación
      const otherAdmin = await createAccount('otro.admin.cor02@colegio-test.edu.pe', 'AdminPass2!', 'ADMIN', 'Otro', 'Admin');

      const decision = await correctionService.decideCorrection(otherAdmin.id, schoolId, req.id, {
        expectedVersion: 1,
        decision: 'APPROVED',
        reason: 'Validado con el cuaderno físico de guardia de la puerta principal',
      });

      expect(decision.status).toBe('APPROVED');

      // Verificar que se creó gate_entries
      const gateRes = await pool.query(
        `SELECT method, time_source, status, punctuality
         FROM app.gate_entries
         WHERE student_id = $1 AND gate_day_id = $2 AND status = 'ACTIVE'`,
        [student1Id, gateDayId]
      );
      expect(gateRes.rows.length).toBe(1);
      expect(gateRes.rows[0].method).toBe('EXCEPTIONAL');
      expect(gateRes.rows[0].punctuality).toBe('LATE');

      // Verificar que el aula de student1 sigue en ABSENT original
      const classRes = await pool.query(
        `SELECT presence FROM app.class_results WHERE session_id = $1 AND student_id = $2`,
        [closedSession1Id, student1Id]
      );
      expect(classRes.rows[0].presence).toBe('ABSENT');

      // Outbox normativo GateEntryCorrected.v1
      const outboxRes = await pool.query(
        `SELECT * FROM app.outbox_events
         WHERE school_id = $1 AND event_type = 'GateEntryCorrected.v1'
         ORDER BY occurred_at DESC LIMIT 1`,
        [schoolId]
      );
      expect(outboxRes.rows.length).toBe(1);
      expect(outboxRes.rows[0].aggregate_type).toBe('GATE_ENTRY');
    });

    it('debe rechazar una solicitud (REJECTED) sin alterar los registros de asistencia existentes', async () => {
      const req = await correctionService.requestCorrection(guardianAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'JUSTIFICATION',
        requestedChange: {},
        reason: 'Solicitud con sustento no legible presentado a destiempo',
      });

      const decision = await correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
        expectedVersion: 1,
        decision: 'REJECTED',
        reason: 'Sustento médico presentado fuera del plazo máximo reglamentario de 48 horas',
      });

      expect(decision.status).toBe('REJECTED');
      expect(decision.decisionReason).toContain('fuera del plazo');

      // Verificar que class_results sigue con justification NONE
      const classRes = await pool.query(
        `SELECT justification, presence FROM app.class_results WHERE session_id = $1 AND student_id = $2`,
        [closedSession1Id, student1Id]
      );
      expect(classRes.rows[0].justification).toBe('NONE');
      expect(classRes.rows[0].presence).toBe('ABSENT');
    });

    it('debe actualizar justification = JUSTIFIED conservando presence = ABSENT y puntualidad al aprobar solicitud de justificación', async () => {
      const req = await correctionService.requestCorrection(guardianAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'JUSTIFICATION',
        requestedChange: {},
        reason: 'Sustento médico de cita odontológica validado por coordinación',
      });

      const decision = await correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
        expectedVersion: 1,
        decision: 'APPROVED',
        reason: 'Constancia odontológica verificada con sello y firma de centro de salud',
      });

      expect(decision.status).toBe('APPROVED');

      // Verificar que justification es JUSTIFIED y presence SIGUE en ABSENT
      const classRes = await pool.query(
        `SELECT justification, presence, punctuality
         FROM app.class_results
         WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [closedSession1Id, student1Id]
      );
      expect(classRes.rows[0].justification).toBe('JUSTIFIED');
      expect(classRes.rows[0].presence).toBe('ABSENT');
      expect(classRes.rows[0].punctuality).toBe('UNDETERMINED');
    });

    it('debe permitir resolver alumno equivocado (WRONG_STUDENT), invalidando registro erróneo y activando alumno reemplazante', async () => {
      // Registrar segundo alumno en la misma sección para el reemplazo
      const s3Res = await pool.query(
        `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
         VALUES ($1, 'ALU-COR02-3', 'Carlos', 'Meza', 'ACTIVE', 1)
         RETURNING id`,
        [schoolId]
      );
      const student3Id = s3Res.rows[0].id;
      await pool.query(
        `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status, version)
         VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
        [schoolId, academicYearId, student3Id, section1Id]
      );
      await pool.query(
        `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot, exempt, version)
         VALUES ($1, $2, $3, '{}'::jsonb, FALSE, 1)`,
        [closedSession1Id, schoolId, student3Id]
      );

      // Docente solicita corrección WRONG_STUDENT
      const req = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'WRONG_STUDENT',
        requestedChange: {
          replacementStudentId: student3Id,
        },
        reason: 'Se marcó erróneamente al alumno 1 en lugar de Carlos Meza por alcance de lista',
      });

      const decision = await correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
        expectedVersion: 1,
        decision: 'APPROVED',
        reason: 'Verificado cuaderno físico de asistencia de aula con firma del docente',
      });

      expect(decision.status).toBe('APPROVED');

      // El registro original de student1 debe quedar INVALIDATED
      const oldRes = await pool.query(
        `SELECT status, presence FROM app.class_results WHERE session_id = $1 AND student_id = $2`,
        [closedSession1Id, student1Id]
      );
      expect(oldRes.rows.some((r) => r.status === 'INVALIDATED')).toBe(true);

      // El nuevo alumno student3 debe tener registro ACTIVE con presence PRESENT
      const newRes = await pool.query(
        `SELECT status, presence, method FROM app.class_results WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [closedSession1Id, student3Id]
      );
      expect(newRes.rows.length).toBe(1);
      expect(newRes.rows[0].presence).toBe('PRESENT');
      expect(newRes.rows[0].method).toBe('EXCEPTIONAL');
    });

  });

  describe('TC-COR-02-N: Escenarios Negativos y Reglas Obligatorias', () => {
    it('REGLA OBLIGATORIA: debe rechazar auto-aprobación si el solicitante intenta resolver su propia solicitud', async () => {
      // Tutor solicita corrección
      const req = await correctionService.requestCorrection(tutorAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: { presence: 'PRESENT' },
        reason: 'Alumno ingresó tarde después del cierre de sesión verificado',
      });

      // El mismo tutor intenta aprobar su solicitud
      await expect(
        correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
          expectedVersion: 1,
          decision: 'APPROVED',
          reason: 'Me auto-apruebo la solicitud que yo mismo presenté',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('REGLA OBLIGATORIA: tutor de otra sección NO puede decidir corrección de sección ajena', async () => {
      // Solicitud para student1 (en sección 1)
      const req = await correctionService.requestCorrection(guardianAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'JUSTIFICATION',
        requestedChange: {},
        reason: 'Justificación médica por cita odontológica comprobada',
      });

      // otherTutorAccountId es tutor de sección 2, NO de sección 1
      await expect(
        correctionService.decideCorrection(otherTutorAccountId, schoolId, req.id, {
          expectedVersion: 1,
          decision: 'APPROVED',
          reason: 'Aprobado por tutor que pertenece a otra sección distinta',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('REGLA OBLIGATORIA: tutor NO puede decidir correcciones en contexto GATE (solo ADMIN)', async () => {
      const req = await correctionService.requestCorrection(adminAccountId, schoolId, {
        context: 'GATE',
        targetId: gateDayId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'LATE_ARRIVAL',
        requestedChange: { punctuality: 'LATE' },
        reason: 'Ingreso tardío en portería para evaluar permisos',
      });

      // Tutor intenta decidir la corrección de GATE
      await expect(
        correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
          expectedVersion: 1,
          decision: 'APPROVED',
          reason: 'Tutor intentando autorizar ingreso en puerta de entrada',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar con ConflictError (409) por desajuste de expectedVersion (concurrencia optimista)', async () => {
      const req = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: { presence: 'PRESENT' },
        reason: 'Alumno presente verificado para prueba de concurrencia',
      });

      await expect(
        correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
          expectedVersion: 99, // Versión incorrecta
          decision: 'APPROVED',
          reason: 'Intento con expectedVersion obsoleta para validar 409',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar con ConflictError si la solicitud ya no se encuentra en estado SUBMITTED', async () => {
      const req = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: { presence: 'PRESENT' },
        reason: 'Alumno presente para prueba de estado resuelto previamente',
      });

      // 1. Resolver por primera vez
      await correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
        expectedVersion: 1,
        decision: 'REJECTED',
        reason: 'Primera resolución legítima revisada por el tutor',
      });

      // 2. Intentar resolver de nuevo
      await expect(
        correctionService.decideCorrection(tutorAccountId, schoolId, req.id, {
          expectedVersion: 2,
          decision: 'REJECTED',
          reason: 'Segundo intento sobre la misma corrección ya resuelta',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe lanzar NotFoundError si la solicitud no existe en la base de datos', async () => {
      await expect(
        correctionService.decideCorrection(tutorAccountId, schoolId, randomUUID(), {
          expectedVersion: 1,
          decision: 'APPROVED',
          reason: 'Resolución de solicitud inexistente para validar 404',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe lanzar ForbiddenError si un apoderado intenta decidir una corrección', async () => {
      const req = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSession1Id,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: { presence: 'PRESENT' },
        reason: 'Alumno presente para prueba de rechazo de rol apoderado',
      });

      await expect(
        correctionService.decideCorrection(guardianAccountId, schoolId, req.id, {
          expectedVersion: 1,
          decision: 'APPROVED',
          reason: 'Apoderado intentando resolver la corrección de forma no autorizada',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
