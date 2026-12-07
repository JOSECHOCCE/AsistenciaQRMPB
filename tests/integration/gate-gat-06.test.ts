import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-GAT-06: Cierre y calidad de puerta (RF-GAT-06, TC-GAT-06-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000039';
  const otherSchoolId = '00000000-0000-4000-8000-000000000040';
  const adminEmail = 'admin.gat06@colegio-test.edu.pe';
  const staffEmail = 'portero.gat06@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.gat06@colegio-test.edu.pe';

  let adminAccountId: string;
  let staffAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftMananaId: string;
  let sectionMananaId: string;
  let gatePointId: string;
  let gateDayMananaId: string;
  let scanContextMananaId: string;

  let student1Id: string; // ingresará ON_TIME
  let student2Id: string; // exento
  let student3Id: string; // no ingresará (NO_ENTRY)
  let qrToken1: string;
  let qrToken3: string;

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
    // Reloj fijado en jornada matutina (07:45:00 Lima -> 12:45:00 UTC)
    clock = new ControlledTestClock('2026-03-02T12:45:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService, {
      generateCardPdf: async (p) => ({
        artifactPath: `schools/${p.schoolId}/cards/${p.studentId}.pdf`,
        checksum: 'checksum-test-gat06',
      }),
    });
    gateService = new GateService(pool, clock, authService, structureService, studentService, credentialService);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Gate Closure Test', 'America/Lima', 'ACTIVE', 'soporte@gateclose.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.operational_incidents WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.job_runs WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%gat06%')`).catch(() => {});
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
    await pool.query(`DELETE FROM app.student_photos WHERE school_id = $1`, [schoolId]);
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

    // 3. Cuentas de prueba
    const adminAccount = await createAccount(adminEmail, 'AdminPassGat06!', 'ADMIN', 'Admin', 'GateClose');
    adminAccountId = adminAccount.id;

    const staffAccount = await createAccount(staffEmail, 'StaffPassGat06!', 'CONTROL_STAFF', 'Portero1', 'GateClose');
    staffAccountId = staffAccount.id;

    const guardianAccount = await createAccount(guardianEmail, 'GuardPassGat06!', 'GUARDIAN', 'Apoderado', 'GateClose');
    guardianAccountId = guardianAccount.id;

    // 4. Estructura escolar: Primaria Mañana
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
       VALUES ($1, $2, '1.° Primaria', '1PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradePri.rows[0].id;

    const secM = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '1.° A', '1PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionMananaId = secM.rows[0].id;

    // 5. Horario versionado con late_from: 08:00:00 y close_time: 08:45:00
    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-01', '07:30:00', '08:00:00', '08:45:00', 'AT_ARRIVAL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    // 6. Estudiantes:
    // Alumno 1: Ingresará por QR
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-GAT06-01',
      givenNames: 'Carlos',
      familyNames: 'Mendoza Ramos',
    });
    student1Id = stu1.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, student1Id, sectionMananaId, academicYearId]
    );
    const cred1 = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: student1Id });
    qrToken1 = cred1.token;

    // Alumno 2: Exento
    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-GAT06-02',
      givenNames: 'Elena',
      familyNames: 'Flores Diaz',
    });
    student2Id = stu2.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, student2Id, sectionMananaId, academicYearId]
    );

    // Exención médica para Elena
    await pool.query(
      `INSERT INTO app.exemptions (
         school_id, student_id, context, start_date, end_date, reason, status, version
       ) VALUES ($1, $2, 'GATE', '2026-03-01', '2026-03-31', 'Tratamiento médico autorizado', 'APPROVED', 1)`,
      [schoolId, student2Id]
    );

    // Alumno 3: No ingresará (quedará en NO_ENTRY)
    const stu3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-GAT06-03',
      givenNames: 'Raul',
      familyNames: 'Vargas Castro',
    });
    student3Id = stu3.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, student3Id, sectionMananaId, academicYearId]
    );
    const cred3 = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: student3Id });
    qrToken3 = cred3.token;

    // 7. Punto de ingreso
    const pt = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PUERTA_PPAL',
      name: 'Puerta Principal Norte',
    });
    gatePointId = pt.id;

    // 8. Crear jornada de puerta para turno mañana (inicializa padrón con snapshot)
    const gd = await gateService.createGateDay(adminAccountId, schoolId, {
      shiftId: shiftMananaId,
      schoolDay: '2026-03-02',
    });
    gateDayMananaId = gd.id;

    // 9. Abrir contexto de escaneo para el operador
    const sc = await gateService.createScanContext(staffAccountId, schoolId, {
      gatePointId,
      gateDayId: gateDayMananaId,
      cameraGranted: true,
      deviceInfo: { browser: 'Chrome Mobile', device: 'Handheld-01' },
    });
    scanContextMananaId = sc.id;
  });

  describe('TC-GAT-06-P: Escenario Positivo — Cierre por horario, resolución de previews y cálculo de NO_ENTRY', () => {
    it('debe cerrar la jornada, expirar previews pendientes, cerrar contextos activos y permitir calcular NO_ENTRY sin afectar el aula', async () => {
      // 1. Alumno 1 escanea y confirma ingreso
      const prev1 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });
      await gateService.confirmGate(staffAccountId, schoolId, { previewId: prev1.id });

      // 2. Alumno 3 genera un preview QR pero NO confirma (queda PENDING)
      const prev3 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken3,
      });
      expect(prev3.id).toBeDefined();

      // 3. Avanzar reloj pasadas las 08:45:00 Lima (13:50:00 UTC) y ejecutar cierre
      clock.set('2026-03-02T13:50:00.000Z');

      const summary = await gateService.closeGateDay(adminAccountId, schoolId, gateDayMananaId);

      expect(summary.id).toBe(gateDayMananaId);
      expect(summary.state).toBe('CLOSED');
      expect(summary.qualityStatus).toBe('NORMAL');
      expect(summary.totalExpected).toBe(3);
      expect(summary.totalEntries).toBe(1);
      expect(summary.totalExempt).toBe(1);
      expect(summary.totalNoEntry).toBe(1);
      expect(summary.closedAt).toBeDefined();

      // Verificar que el contexto de escaneo fue desactivado
      const scDb = await pool.query(`SELECT active, ended_at FROM app.scan_contexts WHERE id = $1`, [scanContextMananaId]);
      expect(scDb.rows[0].active).toBe(false);
      expect(scDb.rows[0].ended_at).not.toBeNull();

      // Verificar que el preview pendiente de Alumno 3 fue marcado como EXPIRED
      const prev3Db = await pool.query(`SELECT state FROM app.scan_previews WHERE id = $1`, [prev3.id]);
      expect(prev3Db.rows[0].state).toBe('EXPIRED');

      // 4. Verificar cálculo de padrón esperado y estados de llegada
      const rosterStatus = await gateService.getGateExpectedWithStatus(staffAccountId, schoolId, gateDayMananaId);
      expect(rosterStatus.length).toBe(3);

      const r1 = rosterStatus.find((r) => r.studentId === student1Id);
      expect(r1?.status).toBe('ENTRY');
      expect(r1?.punctuality).toBe('ON_TIME');
      expect(r1?.method).toBe('QR');

      const r2 = rosterStatus.find((r) => r.studentId === student2Id);
      expect(r2?.status).toBe('EXEMPT');
      expect(r2?.exempt).toBe(true);

      const r3 = rosterStatus.find((r) => r.studentId === student3Id);
      expect(r3?.status).toBe('NO_ENTRY');
      expect(r3?.punctuality).toBeNull();
      expect(r3?.method).toBeNull();

      // REGLA CRÍTICA: El cierre de puerta NUNCA crea ausencias de aula automáticas
      const classTableCheck = await pool.query(`SELECT to_regclass('app.class_sessions') as tbl`);
      if (classTableCheck.rows[0].tbl) {
        const classSessionsCount = await pool.query(`SELECT count(*) FROM app.class_sessions WHERE school_id = $1`, [schoolId]);
        expect(Number(classSessionsCount.rows[0].count)).toBe(0);
      } else {
        expect(classTableCheck.rows[0].tbl).toBeNull();
      }

      // Una jornada cerrada no permite nuevos escaneos
      await expect(
        gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrToken1,
        })
      ).rejects.toThrow();
    });

    it('debe ser estrictamente idempotente ante múltiples ejecuciones de cierre (Job repetido cierra una vez)', async () => {
      // Registrar un ingreso
      const prev1 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });
      await gateService.confirmGate(staffAccountId, schoolId, { previewId: prev1.id });

      // Primer cierre
      const summary1 = await gateService.closeGateDay(adminAccountId, schoolId, gateDayMananaId);
      expect(summary1.state).toBe('CLOSED');

      // Segundo cierre inmediato (mismo actor o job de cierre repetido)
      const summary2 = await gateService.closeGateDay(adminAccountId, schoolId, gateDayMananaId);
      expect(summary2.state).toBe('CLOSED');
      expect(summary2.closedAt).toBe(summary1.closedAt);
      expect(summary2.version).toBe(summary1.version);
    });

    it('debe ejecutar el cierre de puerta mediante job interno runInternalJob("gate-closure")', async () => {
      // 1. Ingresar alumno 1
      const prev1 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });
      await gateService.confirmGate(staffAccountId, schoolId, { previewId: prev1.id });

      // 2. Reloj pasadas las 08:45:00
      clock.set('2026-03-02T14:00:00.000Z');

      const jobResult = await gateService.runInternalJob(adminAccountId, 'gate-closure', {
        schoolId,
      });

      expect(jobResult.id).toBeDefined();
      expect(jobResult.kind).toBe('gate-closure');
      expect(jobResult.status).toBe('SUCCEEDED');
      expect(jobResult.processed).toBeGreaterThanOrEqual(1);

      // Verificar que la jornada quedó cerrada
      const gdDb = await pool.query(`SELECT state FROM app.gate_days WHERE id = $1`, [gateDayMananaId]);
      expect(gdDb.rows[0].state).toBe('CLOSED');

      // Reejecutar el job debe ser idempotente
      const secondRun = await gateService.runInternalJob(adminAccountId, 'gate-closure', {
        schoolId,
      });
      expect(secondRun.status).toBe('SUCCEEDED');
    });

    it('cierra al vencer el horario fijado y deja abiertas las jornadas posteriores o sin horario', async () => {
      const afternoonShift = await pool.query<{ id: string }>(
        `INSERT INTO app.shifts (school_id, level_id, name, code)
         VALUES ($1, $2, 'Tarde', 'TAR') RETURNING id`,
        [schoolId, levelId]
      );
      const afternoonShiftId = afternoonShift.rows[0].id;
      const afternoonSchedule = await pool.query<{ id: string }>(
        `INSERT INTO app.schedules (
           school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode
         ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-01', '12:30', '13:00', '13:45', 'AT_ARRIVAL') RETURNING id`,
        [schoolId, afternoonShiftId]
      );
      const otherDays = await pool.query<{ id: string; schedule_version_id: string | null }>(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, schedule_version_id, state)
         VALUES ($1, '2026-03-02', $2, $3, 'OPEN'), ($1, '2026-03-01', $4, NULL, 'OPEN')
         RETURNING id, schedule_version_id`,
        [schoolId, afternoonShiftId, afternoonSchedule.rows[0].id, shiftMananaId]
      );
      await pool.query(
        `UPDATE app.schedules SET status = 'SUPERSEDED'
         WHERE id = (SELECT schedule_version_id FROM app.gate_days WHERE id = $1)`,
        [gateDayMananaId]
      );
      await pool.query(
        `INSERT INTO app.schedules (
           school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, version
         ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-02', '07:30', '08:00', '08:30', 'AT_ARRIVAL', 2)`,
        [schoolId, shiftMananaId]
      );
      clock.set('2026-03-02T13:44:59.999Z');
      const early = await gateService.runInternalJob(adminAccountId, 'gate-closure', { schoolId });
      expect(early.processed).toBe(0);

      clock.set('2026-03-02T13:45:00.000Z');
      const due = await gateService.runInternalJob(adminAccountId, 'gate-closure', { schoolId });
      expect(due.processed).toBe(1);
      expect((await pool.query('SELECT state FROM app.gate_days WHERE id = $1', [gateDayMananaId])).rows[0].state).toBe('CLOSED');
      const untouched = await pool.query(
        'SELECT state FROM app.gate_days WHERE id = ANY($1::uuid[])',
        [otherDays.rows.map(({ id }) => id)]
      );
      expect(untouched.rows).toEqual([{ state: 'OPEN' }, { state: 'OPEN' }]);
    });

    it('rechaza nuevas fichas QR y manuales exactamente al corte aunque el proceso aún no haya pasado', async () => {
      clock.set('2026-03-02T13:45:00.000Z');
      await expect(gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      })).rejects.toMatchObject({ code: 'SESSION_CLOSED' });
      await expect(gateService.previewManual(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        studentId: student3Id,
        identityVerified: true,
        reason: 'Estudiante identificado sin carnet',
      })).rejects.toMatchObject({ code: 'SESSION_CLOSED' });
      await expect(gateService.createScanContext(staffAccountId, schoolId, {
        gatePointId,
        gateDayId: gateDayMananaId,
        cameraGranted: true,
      })).rejects.toMatchObject({ code: 'SESSION_CLOSED' });
    });

    it('permite confirmar fichas QR y manuales previas durante el cierre y reconcilia reintentos', async () => {
      const manualContext = await gateService.createScanContext(adminAccountId, schoolId, {
        gatePointId,
        gateDayId: gateDayMananaId,
        cameraGranted: true,
      });
      clock.set('2026-03-02T13:44:50.000Z');
      const qr = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });
      const manual = await gateService.previewManual(adminAccountId, schoolId, {
        scanContextId: manualContext.id,
        studentId: student3Id,
        identityVerified: true,
        reason: 'Estudiante identificado sin carnet',
      });
      clock.set('2026-03-02T13:45:00.000Z');
      await gateService.runInternalJob(adminAccountId, 'gate-closure', { schoolId });
      expect((await pool.query('SELECT state FROM app.gate_days WHERE id = $1', [gateDayMananaId])).rows[0].state).toBe('CLOSING');
      await expect(gateService.closeGateDay(adminAccountId, schoolId, gateDayMananaId))
        .rejects.toMatchObject({ code: 'PENDING_SCAN_PREVIEW' });

      const entry = await gateService.confirmGate(staffAccountId, schoolId, { previewId: qr.id });
      const manualEntry = await gateService.confirmGate(adminAccountId, schoolId, { previewId: manual.id });
      const storedManual = await pool.query('SELECT method FROM app.gate_entries WHERE id = $1', [manualEntry.id]);
      expect(storedManual.rows).toEqual([{ method: 'MANUAL' }]);
      await gateService.runInternalJob(adminAccountId, 'gate-closure', { schoolId });
      expect((await pool.query('SELECT state FROM app.gate_days WHERE id = $1', [gateDayMananaId])).rows[0].state).toBe('CLOSED');
      await expect(gateService.confirmGate(staffAccountId, schoolId, { previewId: qr.id }))
        .resolves.toMatchObject({ id: entry.id });
    });

    it('retoma CLOSING al vencer la última ficha y audita una sola vez entre ejecuciones concurrentes', async () => {
      clock.set('2026-03-02T13:44:50.000Z');
      const qr = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });
      clock.set('2026-03-02T13:45:19.999Z');
      const waiting = await gateService.runInternalJob(adminAccountId, 'gate-closure', { schoolId });
      expect(waiting.processed).toBe(0);
      clock.set('2026-03-02T13:45:20.000Z');
      await expect(gateService.confirmGate(staffAccountId, schoolId, { previewId: qr.id }))
        .rejects.toMatchObject({ code: 'PREVIEW_EXPIRED' });
      const outcomes = await Promise.all([
        gateService.runInternalJob(adminAccountId, 'gate-closure', { schoolId }),
        gateService.runInternalJob(adminAccountId, 'gate-closure', { schoolId }),
      ]);
      expect(outcomes.reduce((closed, result) => closed + (result.processed ?? 0), 0)).toBe(1);
      const day = await pool.query(
        'SELECT state, quality_status, closed_by FROM app.gate_days WHERE id = $1',
        [gateDayMananaId]
      );
      expect(day.rows).toEqual([{ state: 'CLOSED', quality_status: 'REQUIRES_REVIEW', closed_by: null }]);
      const events = await pool.query(
        `SELECT actor_id, details FROM app.audit_events WHERE object_id = $1 AND action = 'GATE_DAY_CLOSED'`,
        [gateDayMananaId]
      );
      expect(events.rows).toHaveLength(1);
      expect(events.rows[0]).toMatchObject({ actor_id: null, details: { origin: 'SCHEDULED' } });
      expect((await pool.query('SELECT state FROM app.scan_previews WHERE id = $1', [qr.id])).rows[0].state).toBe('EXPIRED');
    });
  });

  describe('TC-GAT-06-N: Escenario Negativo y de Validación Obligatoria', () => {
    it('debe marcar REQUIRES_REVIEW si se produce una caída general sin registros (0 ingresos con alumnos esperados)', async () => {
      // Ningún alumno ingresó (0 ingresos, 3 esperados)
      clock.set('2026-03-02T14:00:00.000Z');

      const summary = await gateService.closeGateDay(adminAccountId, schoolId, gateDayMananaId);

      expect(summary.state).toBe('CLOSED');
      expect(summary.qualityStatus).toBe('REQUIRES_REVIEW');
      expect(summary.totalEntries).toBe(0);

      // La caída general no genera conclusiones falsas en el aula (cero ausencias de aula creadas)
      const classTableCheck = await pool.query(`SELECT to_regclass('app.class_sessions') as tbl`);
      if (classTableCheck.rows[0].tbl) {
        const classSessions = await pool.query(`SELECT count(*) FROM app.class_sessions WHERE school_id = $1`, [schoolId]);
        expect(Number(classSessions.rows[0].count)).toBe(0);
      } else {
        expect(classTableCheck.rows[0].tbl).toBeNull();
      }
    });

    it('debe marcar REQUIRES_REVIEW si se registró un incidente operativo activo en el ámbito de la jornada', async () => {
      // 1. Ingresar un alumno normalmente
      const prev1 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });
      await gateService.confirmGate(staffAccountId, schoolId, { previewId: prev1.id });

      // 2. Reportar incidente operativo activo de caída eléctrica / conectividad
      await gateService.createIncident(staffAccountId, schoolId, {
        context: 'GATE',
        scopeId: gateDayMananaId,
        startedAt: '2026-03-02T13:00:00.000Z',
        reason: 'Corte masivo de energía eléctrica en el distrito que interrumpió lectores biométricos y cámaras',
      });

      // 3. Cerrar la jornada
      clock.set('2026-03-02T14:00:00.000Z');
      const summary = await gateService.closeGateDay(adminAccountId, schoolId, gateDayMananaId);

      expect(summary.state).toBe('CLOSED');
      expect(summary.qualityStatus).toBe('REQUIRES_REVIEW');
    });

    it('debe rechazar invocación de runInternalJob por usuario no administrativo ni de servicio', async () => {
      await expect(
        gateService.runInternalJob(guardianAccountId, 'gate-closure', { schoolId })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar invocación de job desconocido no admitido en allowlist', async () => {
      await expect(
        gateService.runInternalJob(adminAccountId, 'unsupported-arbitrary-job', { schoolId })
      ).rejects.toThrow(NotFoundError);
    });
  });
});
