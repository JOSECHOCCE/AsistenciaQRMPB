import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import { CorrectionService } from '../../src/server/corrections/correction_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-GAT-07: Ingreso excepcional y contingencia (RF-GAT-07, TC-GAT-07-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let gateService: GateService;
  let correctionService: CorrectionService;

  const schoolId = '00000000-0000-4000-8000-000000000041';
  const adminEmail = 'admin.gat07@colegio-test.edu.pe';
  const staffEmail = 'portero.gat07@colegio-test.edu.pe';
  const teacherEmail = 'docente.gat07@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.gat07@colegio-test.edu.pe';

  let adminAccountId: string;
  let staffAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftMananaId: string;
  let sectionMananaId: string;
  let gatePointId: string;
  let gateDayMananaId: string;
  let student1Id: string;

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
    clock = new ControlledTestClock('2026-03-02T14:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService, {
      generateCardPdf: async (p) => ({
        artifactPath: `schools/${p.schoolId}/cards/${p.studentId}.pdf`,
        checksum: 'checksum-test-gat07',
      }),
    });
    gateService = new GateService(pool, clock, authService, structureService, studentService, credentialService);
    correctionService = new CorrectionService(pool, clock, authService, gateService);

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Exceptional Gate Test', 'America/Lima', 'ACTIVE', 'soporte@gate07.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.operational_incidents WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.job_runs WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%gat07%')`).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.exemptions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.student_qr_credentials WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.calendar_overrides WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.import_rows WHERE job_id IN (SELECT id FROM app.import_jobs WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.import_jobs WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 3. Cuentas
    const adminAcc = await createAccount(adminEmail, 'AdminPassGat07!', 'ADMIN', 'Admin', 'PuertaExcepcion');
    adminAccountId = adminAcc.id;

    const staffAcc = await createAccount(staffEmail, 'StaffPassGat07!', 'CONTROL_STAFF', 'Portero', 'PuertaExcepcion');
    staffAccountId = staffAcc.id;

    const teacherAcc = await createAccount(teacherEmail, 'TeachPassGat07!', 'TEACHER', 'Profesor', 'PuertaExcepcion');
    teacherAccountId = teacherAcc.id;

    const guardAcc = await createAccount(guardianEmail, 'GuardPassGat07!', 'GUARDIAN', 'Apoderado', 'PuertaExcepcion');
    guardianAccountId = guardAcc.id;

    // 4. Estructura: Primaria Mañana
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levPri = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    levelId = levPri.rows[0].id;

    const shiftM = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Mañana', 'MAN', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftM.rows[0].id;

    const gradePri = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '2.° Primaria', '2PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradePri.rows[0].id;

    const secM = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '2.° B', '2PRI-B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionMananaId = secM.rows[0].id;

    // 5. Horario versionado
    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-01', '07:30:00', '08:00:00', '08:45:00', 'AT_ARRIVAL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    // 6. Estudiante
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-GAT07-01',
      givenNames: 'Mateo',
      familyNames: 'Quispe Navarro',
    });
    student1Id = stu1.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, student1Id, sectionMananaId, academicYearId]
    );

    // 7. Punto de ingreso
    const pt = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PUERTA_ESTE',
      name: 'Puerta Lateral Este',
    });
    gatePointId = pt.id;

    // 8. Crear jornada y cerrarla ordenadamente
    const gd = await gateService.createGateDay(adminAccountId, schoolId, {
      shiftId: shiftMananaId,
      schoolDay: '2026-03-02',
    });
    gateDayMananaId = gd.id;

    // Se cierra la jornada (simulando 14:00 UTC -> 09:00 Lima, fuera del horario normal)
    await gateService.closeGateDay(adminAccountId, schoolId, gateDayMananaId);
  });

  describe('Registro inmediato con el turno cerrado', () => {
    async function record(actorId: string) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const entry = await gateService.recordClosedArrival(actorId, schoolId, {
          gateDayId: gateDayMananaId,
          gatePointId,
          studentCode: 'EST-GAT07-01',
          declaredTime: '08:55',
          reason: 'Ingreso asentado en el cuaderno de portería.',
        }, client);
        await client.query('COMMIT');
        return entry;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }

    it.each(['ADMIN', 'CONTROL_STAFF'] as const)('registra y audita de inmediato para %s', async (role) => {
      const actorId = role === 'ADMIN' ? adminAccountId : staffAccountId;
      if (role === 'CONTROL_STAFF') {
        await pool.query(
          `INSERT INTO app.scope_grants (account_id, permission, scope_type, scope_id, valid_from)
           VALUES ($1, 'gate.scan', 'SCHOOL', $2, '2026-01-01') ON CONFLICT DO NOTHING`,
          [actorId, schoolId],
        );
      }
      const entry = await record(actorId);
      const stored = await pool.query('SELECT * FROM app.gate_entries WHERE id = $1', [entry.id]);
      expect(stored.rows[0]).toMatchObject({ student_id: student1Id, actor_id: actorId, gate_point_id: gatePointId,
        status: 'ACTIVE', method: 'EXCEPTIONAL', punctuality: 'LATE', time_source: 'DECLARED',
        effective_arrival_at: new Date('2026-03-02T13:55:00Z') });
      const audit = await pool.query('SELECT actor_id, reason FROM app.audit_events WHERE object_id = $1', [entry.id]);
      expect(audit.rows).toContainEqual({ actor_id: actorId, reason: 'Ingreso asentado en el cuaderno de portería.' });
      const queued = await pool.query('SELECT count(*)::int AS total FROM app.corrections WHERE target_id = $1', [gateDayMananaId]);
      expect(queued.rows[0].total).toBe(0);
      await expect(record(actorId)).rejects.toBeInstanceOf(ConflictError);
      const entries = await gateService.getGateExpectedWithStatus(actorId, schoolId, gateDayMananaId);
      expect(entries[0]).toMatchObject({ status: 'ENTRY', punctuality: 'LATE' });
    });

    it('rechaza a Docente incluso con permiso de escaneo y conserva el padrón sin ingresos', async () => {
      await pool.query(
        `DELETE FROM app.scope_grants
         WHERE account_id = $1 AND permission = 'gate.scan' AND scope_type = 'SCHOOL' AND scope_id = $2`,
        [teacherAccountId, schoolId],
      );
      await expect(record(teacherAccountId)).rejects.toBeInstanceOf(ForbiddenError);
      await pool.query(
        `INSERT INTO app.scope_grants (account_id, permission, scope_type, scope_id, valid_from)
         VALUES ($1, 'gate.scan', 'SCHOOL', $2, '2026-01-01') ON CONFLICT DO NOTHING`,
        [teacherAccountId, schoolId],
      );
      await expect(record(teacherAccountId)).rejects.toBeInstanceOf(ForbiddenError);
      const stored = await pool.query('SELECT count(*)::int AS total FROM app.gate_entries WHERE gate_day_id = $1', [gateDayMananaId]);
      expect(stored.rows[0].total).toBe(0);
    });
  });

  describe('TC-GAT-07-P: Escenario Positivo — Solicitud y Aprobación de Ingreso Excepcional', () => {
    it('debe registrar la solicitud en app.corrections sin alterar asistencias, y al aprobar ADMIN debe registrar ingreso con método EXCEPTIONAL conservando la hora declarada y la fecha de aprobación', async () => {
      // 1. Personal de control solicita ingreso excepcional tras el cierre
      const declaredArrival = '2026-03-02T13:45:00.000Z'; // 08:45:00 Lima
      const requestReason = 'Estudiante se presentó con apoderado con constancia de cita médica tras el cierre de puerta';

      const correction = await correctionService.requestCorrection(staffAccountId, schoolId, {
        context: 'GATE',
        studentId: student1Id,
        schoolDay: '2026-03-02',
        targetId: gateDayMananaId,
        type: 'LATE_ARRIVAL',
        requestedChange: {
          effectiveArrivalAt: declaredArrival,
          punctuality: 'LATE',
        },
        reason: requestReason,
      });

      expect(correction.id).toBeDefined();
      expect(correction.status).toBe('SUBMITTED');
      expect(correction.context).toBe('GATE');
      expect(correction.requestedBy).toBe(staffAccountId);
      expect(correction.version).toBe(1);

      // Regla Crítica: La solicitud NO altera asistencias antes de la decisión
      const entriesBefore = await pool.query(
        `SELECT count(*) FROM app.gate_entries WHERE gate_day_id = $1 AND student_id = $2`,
        [gateDayMananaId, student1Id]
      );
      expect(Number(entriesBefore.rows[0].count)).toBe(0);

      // 2. Administrador revisa y aprueba formalmente la solicitud
      clock.set('2026-03-02T14:30:00.000Z'); // Momento de la aprobación
      const decisionReason = 'Aprobado conforme a directiva institucional de citas médicas justificadas';

      const decision = await correctionService.decideCorrection(adminAccountId, schoolId, correction.id, {
        expectedVersion: 1,
        decision: 'APPROVED',
        reason: decisionReason,
      });

      expect(decision.status).toBe('APPROVED');
      expect(decision.decidedBy).toBe(adminAccountId);
      expect(decision.decidedAt).toBe('2026-03-02T14:30:00.000Z');
      expect(decision.version).toBe(2);

      // 3. Verificar persistencia en app.gate_entries:
      // Conserva hora declarada exacta (effective_arrival_at), método EXCEPTIONAL y fecha de registro
      const entryRes = await pool.query(
        `SELECT * FROM app.gate_entries WHERE gate_day_id = $1 AND student_id = $2`,
        [gateDayMananaId, student1Id]
      );
      expect(entryRes.rows.length).toBe(1);
      const entry = entryRes.rows[0];

      expect(entry.method).toBe('EXCEPTIONAL');
      expect(entry.time_source).toBe('DECLARED');
      expect(entry.status).toBe('ACTIVE');
      expect(new Date(entry.effective_arrival_at).toISOString()).toBe(declaredArrival);
      expect(new Date(entry.recorded_at).toISOString()).toBe('2026-03-02T14:30:00.000Z');
      expect(entry.actor_id).toBe(adminAccountId);

      // 4. Verificar evento de dominio y auditoría
      const outbox = await pool.query(
        `SELECT * FROM app.outbox_events WHERE school_id = $1 AND aggregate_id = $2 AND event_type = 'GateEntryCorrected.v1'`,
        [schoolId, entry.id]
      );
      expect(outbox.rows.length).toBeGreaterThanOrEqual(1);

      // 5. REGLA CRÍTICA NORMADA: No altera aula
      const classTableCheck = await pool.query(`SELECT to_regclass('app.class_sessions') as tbl`);
      if (classTableCheck.rows[0].tbl) {
        const classSessions = await pool.query(`SELECT count(*) FROM app.class_sessions WHERE school_id = $1`, [schoolId]);
        expect(Number(classSessions.rows[0].count)).toBe(0);
      } else {
        expect(classTableCheck.rows[0].tbl).toBeNull();
      }
    });

    it('debe registrar el rechazo formal sin crear registro de ingreso en app.gate_entries', async () => {
      const correction = await correctionService.requestCorrection(staffAccountId, schoolId, {
        context: 'GATE',
        studentId: student1Id,
        schoolDay: '2026-03-02',
        targetId: gateDayMananaId,
        type: 'LATE_ARRIVAL',
        requestedChange: {
          effectiveArrivalAt: '2026-03-02T13:45:00.000Z',
        },
        reason: 'Llegada extemporánea sin justificación documentada presentada al portero',
      });

      const decision = await correctionService.decideCorrection(adminAccountId, schoolId, correction.id, {
        expectedVersion: 1,
        decision: 'REJECTED',
        reason: 'Rechazado: no se adjuntó justificación válida ni autorización de dirección',
      });

      expect(decision.status).toBe('REJECTED');
      expect(decision.decidedBy).toBe(adminAccountId);

      const entryRes = await pool.query(
        `SELECT count(*) FROM app.gate_entries WHERE gate_day_id = $1 AND student_id = $2`,
        [gateDayMananaId, student1Id]
      );
      expect(Number(entryRes.rows[0].count)).toBe(0);
    });
  });

  describe('TC-GAT-07-N: Escenario Negativo y Reglas Obligatorias', () => {
    it('debe rechazar la auto-aprobación si el solicitante intenta aprobar su propia solicitud', async () => {
      // Admin solicita la corrección
      const correction = await correctionService.requestCorrection(adminAccountId, schoolId, {
        context: 'GATE',
        studentId: student1Id,
        schoolDay: '2026-03-02',
        targetId: gateDayMananaId,
        type: 'LATE_ARRIVAL',
        requestedChange: {
          effectiveArrivalAt: '2026-03-02T13:45:00.000Z',
        },
        reason: 'Registro extemporáneo solicitado directamente en dirección',
      });

      // Mismo Admin intenta resolver su propia solicitud -> Rechazo estricto (DT conservadora)
      await expect(
        correctionService.decideCorrection(adminAccountId, schoolId, correction.id, {
          expectedVersion: 1,
          decision: 'APPROVED',
          reason: 'Auto-aprobación indebida',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar si personal de control (CONTROL_STAFF) intenta aprobar la solicitud', async () => {
      const correction = await correctionService.requestCorrection(staffAccountId, schoolId, {
        context: 'GATE',
        studentId: student1Id,
        schoolDay: '2026-03-02',
        targetId: gateDayMananaId,
        type: 'LATE_ARRIVAL',
        requestedChange: {
          effectiveArrivalAt: '2026-03-02T13:45:00.000Z',
        },
        reason: 'Llegada extemporánea tras cierre de puerta',
      });

      await expect(
        correctionService.decideCorrection(staffAccountId, schoolId, correction.id, {
          expectedVersion: 1,
          decision: 'APPROVED',
          reason: 'Intento de aprobación por portero',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar si un docente/tutor intenta aprobar una solicitud de puerta', async () => {
      const correction = await correctionService.requestCorrection(staffAccountId, schoolId, {
        context: 'GATE',
        studentId: student1Id,
        schoolDay: '2026-03-02',
        targetId: gateDayMananaId,
        type: 'LATE_ARRIVAL',
        requestedChange: {
          effectiveArrivalAt: '2026-03-02T13:45:00.000Z',
        },
        reason: 'Llegada extemporánea tras cierre de puerta',
      });

      // Tutor solo puede decidir sobre CLASS, nunca GATE
      await expect(
        correctionService.decideCorrection(teacherAccountId, schoolId, correction.id, {
          expectedVersion: 1,
          decision: 'APPROVED',
          reason: 'Intento de aprobación por docente de sección',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar con ConflictError si expectedVersion no coincide (concurrencia optimista)', async () => {
      const correction = await correctionService.requestCorrection(staffAccountId, schoolId, {
        context: 'GATE',
        studentId: student1Id,
        schoolDay: '2026-03-02',
        targetId: gateDayMananaId,
        type: 'LATE_ARRIVAL',
        requestedChange: {
          effectiveArrivalAt: '2026-03-02T13:45:00.000Z',
        },
        reason: 'Llegada extemporánea tras cierre de puerta',
      });

      await expect(
        correctionService.decideCorrection(adminAccountId, schoolId, correction.id, {
          expectedVersion: 99, // Versión obsoleta o incorrecta
          decision: 'APPROVED',
          reason: 'Aprobación con versión equivocada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar solicitud con motivo menor a 10 caracteres', async () => {
      await expect(
        correctionService.requestCorrection(staffAccountId, schoolId, {
          context: 'GATE',
          studentId: student1Id,
          schoolDay: '2026-03-02',
          targetId: gateDayMananaId,
          type: 'LATE_ARRIVAL',
          requestedChange: {
            effectiveArrivalAt: '2026-03-02T13:45:00.000Z',
          },
          reason: 'Corto',
        })
      ).rejects.toThrow();
    });
  });
});
