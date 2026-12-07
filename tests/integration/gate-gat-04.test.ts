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
  PreviewExpiredError,
  IdempotencyMismatchError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-GAT-04: Confirmación de ingreso (RF-GAT-04, TC-GAT-04-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000035';
  const otherSchoolId = '00000000-0000-4000-8000-000000000036';
  const adminEmail = 'admin.gat04@colegio-test.edu.pe';
  const staffEmail = 'portero.gat04@colegio-test.edu.pe';
  const otherStaffEmail = 'portero2.gat04@colegio-test.edu.pe';

  let adminAccountId: string;
  let staffAccountId: string;
  let otherStaffAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftMananaId: string;
  let sectionMananaId: string;
  let gatePointId: string;
  let gateDayMananaId: string;
  let scanContextMananaId: string;

  let student1Id: string;
  let student2Id: string;
  let qrToken1: string;
  let qrToken2: string;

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
    // 12:45:00 UTC = 07:45:00 Lima (ON_TIME, límite late_from 08:00:00)
    clock = new ControlledTestClock('2026-03-02T12:45:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService, {
      generateCardPdf: async (p) => ({
        artifactPath: `schools/${p.schoolId}/cards/${p.studentId}.pdf`,
        checksum: 'checksum-test-gat04',
      }),
    });
    gateService = new GateService(pool, clock, authService, structureService, studentService, credentialService);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Confirm Gate Test', 'America/Lima', 'ACTIVE', 'soporte@confirmgatetest.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%gat04%')`).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]);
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

    // 3. Cuentas de prueba
    const adminAccount = await createAccount(adminEmail, 'AdminPassGat04!', 'ADMIN', 'Admin', 'ConfirmGate');
    adminAccountId = adminAccount.id;

    const staffAccount = await createAccount(staffEmail, 'StaffPassGat04!', 'CONTROL_STAFF', 'Portero1', 'ConfirmGate');
    staffAccountId = staffAccount.id;

    const otherStaffAccount = await createAccount(otherStaffEmail, 'Staff2PassGat04!', 'CONTROL_STAFF', 'Portero2', 'ConfirmGate');
    otherStaffAccountId = otherStaffAccount.id;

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

    // 5. Configurar horario para el turno mañana (late_from: 08:00:00 Lima)
    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-01', '07:30:00', '08:00:00', '08:45:00', 'AT_ARRIVAL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    // 6. Crear estudiantes y emitir credenciales QR
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-GATE-001',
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

    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-GATE-002',
      givenNames: 'Sofia',
      familyNames: 'Paredes Lopez',
    });
    student2Id = stu2.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, student2Id, sectionMananaId, academicYearId]
    );
    const cred2 = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: student2Id });
    qrToken2 = cred2.token;

    // 7. Punto físico y jornada de puerta
    const pt = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PUERTA_ESTE',
      name: 'Puerta Este Peatonal',
    });
    gatePointId = pt.id;

    const gd = await gateService.createGateDay(adminAccountId, schoolId, {
      shiftId: shiftMananaId,
      schoolDay: '2026-03-02',
    });
    gateDayMananaId = gd.id;

    // 8. Contexto de escaneo para el operador
    const sc = await gateService.createScanContext(staffAccountId, schoolId, {
      gatePointId,
      gateDayId: gateDayMananaId,
      cameraGranted: true,
      deviceInfo: { terminal: 'Tablet-Entrada-1' },
    });
    scanContextMananaId = sc.id;
  });

  describe('TC-GAT-04-P: Escenario Positivo — Confirmación atómica, outbox, puntualidad y persistencia', () => {
    it('orders Gate confirmation locks before the school row used by calendar configuration', async () => {
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId, token: qrToken1,
      });
      const config = await pool.connect();
      let confirmation: ReturnType<typeof gateService.confirmGate> | undefined;
      try {
        await config.query('BEGIN');
        await config.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
        const { rows: [{ pid }] } = await config.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        confirmation = gateService.confirmGate(staffAccountId, schoolId, { previewId: preview.id });
        void confirmation.catch(() => {});

        await expect.poll(async () => {
          const { rows } = await config.query<{ waiting: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM pg_locks held JOIN pg_locks waiter USING (locktype, database, classid, objid, objsubid)
               WHERE held.pid = $1 AND held.locktype = 'advisory' AND held.granted AND NOT waiter.granted
             ) AS waiting`, [pid]
          );
          return rows[0].waiting;
        }, { timeout: 2500, interval: 25 }).toBe(true);

        await config.query(`SET LOCAL lock_timeout = '500ms'`);
        await config.query('SELECT id FROM app.schools WHERE id = $1 FOR UPDATE', [schoolId]);
        await config.query('COMMIT');
        await expect(confirmation).resolves.toMatchObject({ studentId: student1Id, state: 'ENTRY' });
      } finally {
        await config.query('ROLLBACK');
        config.release();
        await confirmation?.catch(() => {});
      }
    });

    it('debe confirmar ingreso ordinario, persistir en gate_entries, emitir outbox y consumir preview', async () => {
      // 1. Generar preview a las 07:45 Lima (ON_TIME)
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      // 2. Confirmar ingreso pasando previewId
      const record = await gateService.confirmGate(staffAccountId, schoolId, {
        previewId: preview.id,
      });

      expect(record).toBeDefined();
      expect(record.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(record.context).toBe('GATE');
      expect(record.studentId).toBe(student1Id);
      expect(record.schoolDay).toBe('2026-03-02');
      expect(record.state).toBe('ENTRY');
      expect(record.punctuality).toBe('ON_TIME');
      expect(record.justification).toBe('NONE');
      expect(record.timeSource).toBe('SERVER_OBSERVED');
      expect(record.effectiveArrivalAt).toBe(preview.observedAt);
      expect(record.version).toBe(1);

      // 3. Verificar persistencia en app.gate_entries
      const entryRes = await pool.query(
        `SELECT * FROM app.gate_entries WHERE id = $1`,
        [record.id]
      );
      expect(entryRes.rows.length).toBe(1);
      expect(entryRes.rows[0].status).toBe('ACTIVE');
      expect(entryRes.rows[0].method).toBe('QR');
      expect(entryRes.rows[0].actor_id).toBe(staffAccountId);

      // 4. Verificar que el preview quedó CONSUMED
      const prevRes = await pool.query(
        `SELECT state, result_id FROM app.scan_previews WHERE id = $1`,
        [preview.id]
      );
      expect(prevRes.rows[0].state).toBe('CONSUMED');
      expect(prevRes.rows[0].result_id).toBe(record.id);

      // 5. Verificar evento outbox conforme a contratos (GateEntryConfirmed.v1)
      const outboxRes = await pool.query(
        `SELECT * FROM app.outbox_events WHERE aggregate_id = $1`,
        [record.id]
      );
      expect(outboxRes.rows.length).toBe(1);
      expect(outboxRes.rows[0].event_type).toBe('GateEntryConfirmed.v1');
      expect(outboxRes.rows[0].schema_version).toBe(1);

      // 6. Verificar evento de auditoría append-only
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE object_id = $1 AND action = 'GATE_ENTRY_CONFIRMED'`,
        [record.id]
      );
      expect(auditRes.rows.length).toBe(1);
    });

    it('debe registrar puntualidad LATE cuando la observación del preview fue en horario de tardanza', async () => {
      // Reloj a 13:05 UTC = 08:05 Lima (posterior a late_from 08:00)
      clock.set('2026-03-02T13:05:00.000Z');

      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      const record = await gateService.confirmGate(staffAccountId, schoolId, {
        previewId: preview.id,
      });

      expect(record.punctuality).toBe('LATE');
    });

    it('debe ser completamente idempotente ante reintentos con la misma Idempotency-Key', async () => {
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      const idemKey = '00000000-0000-4000-8000-000000000099';

      const firstRecord = await gateService.confirmGate(
        staffAccountId,
        schoolId,
        { previewId: preview.id },
        { idempotencyKey: idemKey }
      );

      // Reintento idéntico
      const secondRecord = await gateService.confirmGate(
        staffAccountId,
        schoolId,
        { previewId: preview.id },
        { idempotencyKey: idemKey }
      );

      expect(secondRecord.id).toBe(firstRecord.id);
      expect(secondRecord.effectiveArrivalAt).toBe(firstRecord.effectiveArrivalAt);

      // Comprobar que en BD existe exactamente un registro
      const countRes = await pool.query(
        `SELECT COUNT(*) as count FROM app.gate_entries WHERE gate_day_id = $1 AND student_id = $2`,
        [gateDayMananaId, student1Id]
      );
      expect(Number(countRes.rows[0].count)).toBe(1);
    });

    it('debe permitir listar las entradas de la jornada mediante listGateEntries y consultar getGateEntry', async () => {
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      const entry = await gateService.confirmGate(staffAccountId, schoolId, {
        previewId: preview.id,
      });

      // 1. Listar por gateDayId
      const list = await gateService.listGateEntries(staffAccountId, schoolId, {
        gateDayId: gateDayMananaId,
      });
      expect(list.length).toBeGreaterThanOrEqual(1);
      expect(list.some((e) => e.id === entry.id)).toBe(true);

      // 2. Obtener por ID
      const single = await gateService.getGateEntry(staffAccountId, schoolId, entry.id);
      expect(single.id).toBe(entry.id);
      expect(single.studentId).toBe(student1Id);
    });
  });

  describe('TC-GAT-04-N: Escenario Negativo — TTL vencido, credencial revocada, turno erróneo y duplicación', () => {
    it('debe rechazar confirmación si el preview ha expirado (TTL > 30s) con PreviewExpiredError', async () => {
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      // Avanzar reloj 35 segundos (vence el TTL de 30s)
      clock.advance(35_000);

      await expect(
        gateService.confirmGate(staffAccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(PreviewExpiredError);
    });

    it('debe rechazar confirmación si la credencial QR fue revocada entre preview y confirmación (TC-QR-03-N)', async () => {
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      // Revocar credencial antes de que el portero confirme
      await credentialService.revokeCredential(adminAccountId, schoolId, {
        studentId: student1Id,
        reason: 'Revocación por pérdida inmediata',
      });

      await expect(
        gateService.confirmGate(staffAccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.confirmGate(staffAccountId, schoolId, {
          previewId: preview.id,
        });
      } catch (err: any) {
        expect(err.code).toBe('QR_REVOKED');
      }
    });

    it('debe rechazar confirmación de un preview cancelado previamente', async () => {
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      await gateService.cancelPreview(staffAccountId, schoolId, preview.id);

      await expect(
        gateService.confirmGate(staffAccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar confirmación si el estudiante ya cuenta con un ingreso confirmado en la jornada (ALREADY_REGISTERED)', async () => {
      // 1. Confirmar primera entrada de Mateo
      const preview1 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });
      await gateService.confirmGate(staffAccountId, schoolId, {
        previewId: preview1.id,
      });

      // 2. Si se fuerza o existe otro preview para el mismo estudiante en la misma jornada
      const preview2 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken2, // Primero liberamos con Sofia
      });
      await gateService.cancelPreview(staffAccountId, schoolId, preview2.id);

      // Insertar un preview sintético de Mateo
      const synRes = await pool.query(
        `INSERT INTO app.scan_previews (
           school_id, scan_context_id, context, target_id, student_id,
           observed_at, expires_at, state
         ) VALUES ($1, $2, 'GATE', $3, $4, NOW(), NOW() + INTERVAL '30 seconds', 'PENDING')
         RETURNING id`,
        [schoolId, scanContextMananaId, gateDayMananaId, student1Id]
      );

      await expect(
        gateService.confirmGate(staffAccountId, schoolId, {
          previewId: synRes.rows[0].id,
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.confirmGate(staffAccountId, schoolId, {
          previewId: synRes.rows[0].id,
        });
      } catch (err: any) {
        expect(err.code).toBe('ALREADY_REGISTERED');
      }
    });

    it('debe rechazar confirmación si el operador no es el propietario del contexto de escaneo (ForbiddenError)', async () => {
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      // otherStaffAccountId intenta confirmar el preview del contexto de staffAccountId
      await expect(
        gateService.confirmGate(otherStaffAccountId, schoolId, {
          previewId: preview.id,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar con IdempotencyMismatchError si se reutiliza la misma clave con diferente previewId', async () => {
      const preview1 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken1,
      });

      const idemKey = '00000000-0000-4000-8000-000000000088';

      await gateService.confirmGate(
        staffAccountId,
        schoolId,
        { previewId: preview1.id },
        { idempotencyKey: idemKey }
      );

      // Crear segundo preview con estudiante 2
      const preview2 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrToken2,
      });

      // Reutilizar la misma clave con el preview2
      await expect(
        gateService.confirmGate(
          staffAccountId,
          schoolId,
          { previewId: preview2.id },
          { idempotencyKey: idemKey }
        )
      ).rejects.toThrow(IdempotencyMismatchError);
    });
  });
});
