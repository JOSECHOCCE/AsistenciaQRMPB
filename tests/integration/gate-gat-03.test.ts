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

describe('T-GAT-03: Preview de ingreso (RF-GAT-03, TC-GAT-03-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000033';
  const otherSchoolId = '00000000-0000-4000-8000-000000000034';
  const adminEmail = 'admin.gat03@colegio-test.edu.pe';
  const staffEmail = 'portero.gat03@colegio-test.edu.pe';
  const otherStaffEmail = 'portero2.gat03@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.gat03@colegio-test.edu.pe';

  let adminAccountId: string;
  let staffAccountId: string;
  let otherStaffAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftMananaId: string;
  let shiftTardeId: string;
  let sectionMananaId: string;
  let sectionTardeId: string;
  let gatePointId: string;
  let gateDayMananaId: string;
  let scanContextMananaId: string;

  let studentMananaId: string;
  let studentTardeId: string;
  let qrTokenManana: string;
  let qrTokenTarde: string;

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
    // 07:15:00 UTC = 02:15:00 Lima; fijamos 12:45:00 UTC = 07:45:00 Lima (dentro de horario puntual de mañana)
    clock = new ControlledTestClock('2026-03-02T12:45:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService, {
      generateCardPdf: async (p) => ({
        artifactPath: `schools/${p.schoolId}/cards/${p.studentId}.pdf`,
        checksum: 'checksum-test-gat03',
      }),
    });
    gateService = new GateService(pool, clock, authService, structureService, studentService, credentialService);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Preview Test', 'America/Lima', 'ACTIVE', 'soporte@previewtest.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]);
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
    const adminAccount = await createAccount(adminEmail, 'AdminPassGat03!', 'ADMIN', 'Admin', 'Preview');
    adminAccountId = adminAccount.id;

    const staffAccount = await createAccount(staffEmail, 'StaffPassGat03!', 'CONTROL_STAFF', 'Portero1', 'Preview');
    staffAccountId = staffAccount.id;

    const otherStaffAccount = await createAccount(otherStaffEmail, 'Staff2PassGat03!', 'CONTROL_STAFF', 'Portero2', 'Preview');
    otherStaffAccountId = otherStaffAccount.id;

    const guardianAccount = await createAccount(guardianEmail, 'GuardPassGat03!', 'GUARDIAN', 'Apoderado', 'Preview');
    guardianAccountId = guardianAccount.id;

    // 4. Estructura escolar: Primaria (Mañana) y Secundaria (Tarde)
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

    const shiftT = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Tarde', 'TAR', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftTardeId = shiftT.rows[0].id;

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

    const secT = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '1.° B', '1PRI-B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftTardeId]
    );
    sectionTardeId = secT.rows[0].id;

    // 5. Configurar horario para el turno mañana: abre 07:30, tardanza desde 08:00 (Lima)
    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-01', '07:30:00', '08:00:00', '08:45:00', 'AT_ARRIVAL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    // 6. Crear estudiantes y emitir credenciales QR
    const stuM = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-MAN-01',
      givenNames: 'Mateo',
      familyNames: 'Gomez Silva',
    });
    studentMananaId = stuM.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, studentMananaId, sectionMananaId, academicYearId]
    );
    const credM = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: studentMananaId });
    qrTokenManana = credM.token;

    const stuT = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-TAR-01',
      givenNames: 'Lucia',
      familyNames: 'Reyes Vega',
    });
    studentTardeId = stuT.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, studentTardeId, sectionTardeId, academicYearId]
    );
    const credT = await credentialService.issueCredential(adminAccountId, schoolId, { studentId: studentTardeId });
    qrTokenTarde = credT.token;

    // Subir foto válida para Mateo
    const validPngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await studentService.uploadPhoto(adminAccountId, schoolId, studentMananaId, validPngBuffer, 'image/png');

    // 7. Crear punto físico de ingreso
    const pt = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PUERTA_PPAL',
      name: 'Puerta Principal Norte',
    });
    gatePointId = pt.id;

    // 8. Iniciar jornada de puerta para turno mañana
    const gd = await gateService.createGateDay(adminAccountId, schoolId, {
      shiftId: shiftMananaId,
      schoolDay: '2026-03-02',
    });
    gateDayMananaId = gd.id;

    // 9. Abrir contexto de escaneo autenticado para el operador
    const sc = await gateService.createScanContext(staffAccountId, schoolId, {
      gatePointId,
      gateDayId: gateDayMananaId,
      cameraGranted: true,
      deviceInfo: { browser: 'Chrome Mobile', device: 'Handheld-01' },
    });
    scanContextMananaId = sc.id;
  });

  describe('TC-GAT-03-P: Escenario Positivo — Ficha congelada, TTL exacto y sugerencia de puntualidad', () => {
    it('debe resolver QR válido y congelar ficha mínima temporal con foto y TTL 30s sin registrar ingreso', async () => {
      // Instante de observación: 12:45:00 UTC = 07:45:00 Lima (ON_TIME, límite late_from 08:00:00)
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrTokenManana,
      });

      expect(preview).toBeDefined();
      expect(preview.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(preview.context).toBe('GATE');
      expect(preview.targetId).toBe(gateDayMananaId);
      expect(preview.punctualityMode).toBe('AT_ARRIVAL');
      expect(preview.suggestedPunctuality).toBe('ON_TIME');
      expect(preview.version).toBe(1);

      // Verificación de datos de estudiante
      expect(preview.student.id).toBe(studentMananaId);
      expect(preview.student.code).toBe('EST-MAN-01');
      expect(preview.student.displayName).toBe('Gomez Silva, Mateo');
      expect(preview.student.sectionLabel).toContain('1.° Primaria');
      expect(preview.student.sectionLabel).toContain('1.° A');
      expect(preview.student.photoUrl).toBeTruthy();
      expect(preview.student.photoUrl).toContain('token=');

      // Verificación de TTL 30 segundos
      const observedMs = new Date(preview.observedAt).getTime();
      const expiresMs = new Date(preview.expiresAt).getTime();
      expect(expiresMs - observedMs).toBe(30_000);

      // Verificación de persistencia en app.scan_previews en estado PENDING
      const dbRes = await pool.query(
        `SELECT * FROM app.scan_previews WHERE id = $1`,
        [preview.id]
      );
      expect(dbRes.rows.length).toBe(1);
      expect(dbRes.rows[0].state).toBe('PENDING');
      expect(dbRes.rows[0].student_id).toBe(studentMananaId);

      // CRÍTICO: El preview NO debe haber creado ningún ingreso en app.gate_entries
      const entryRes = await pool.query(
        `SELECT * FROM app.gate_entries WHERE student_id = $1`,
        [studentMananaId]
      ).catch(() => ({ rows: [] })); // Por si la tabla aún no existe o no tiene filas
      expect(entryRes.rows.length).toBe(0);
    });

    it('debe sugerir puntualidad LATE cuando la hora observada es igual o posterior a late_from', async () => {
      // Adelantar reloj a 13:05:00 UTC = 08:05:00 Lima (tarde)
      clock.set('2026-03-02T13:05:00.000Z');

      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrTokenManana,
      });

      expect(preview.suggestedPunctuality).toBe('LATE');
    });

    it('debe permitir cancelar la ficha pendiente con cancelPreview dejando libre el contexto', async () => {
      const preview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrTokenManana,
      });

      const ack = await gateService.cancelPreview(staffAccountId, schoolId, preview.id);
      expect(ack.status).toBe('OK');
      expect(ack.resourceId).toBe(preview.id);

      // Estado en BD pasa a CANCELLED
      const dbRes = await pool.query(`SELECT state FROM app.scan_previews WHERE id = $1`, [preview.id]);
      expect(dbRes.rows[0].state).toBe('CANCELLED');

      // Al estar cancelada, se permite crear de inmediato un nuevo preview en el mismo contexto
      const newPreview = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrTokenManana,
      });
      expect(newPreview.id).not.toBe(preview.id);
    });

    it('debe permitir nuevo escaneo si la ficha previa expiró (TTL > 30s) sin bloquear al operador', async () => {
      const preview1 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrTokenManana,
      });

      // Avanzar reloj 35 segundos (más allá del TTL de 30s)
      clock.advance(35_000);

      // Nuevo escaneo no debe fallar por ficha pendiente previa
      const preview2 = await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrTokenManana,
      });

      expect(preview2.id).not.toBe(preview1.id);

      // La ficha anterior debe haberse marcado como EXPIRED
      const prevRes = await pool.query(`SELECT state FROM app.scan_previews WHERE id = $1`, [preview1.id]);
      expect(prevRes.rows[0].state).toBe('EXPIRED');
    });
  });

  describe('TC-GAT-03-N: Escenario Negativo — Solapamiento, carnet ajeno, turno incorrecto y revocación', () => {
    it('debe rechazar segundo carnet mientras exista una ficha pendiente activa en el mismo contexto', async () => {
      // 1. Primer escaneo exitoso
      await gateService.previewQr(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        token: qrTokenManana,
      });

      // 2. Intentar escanear otro carnet a los 5 segundos (dentro de los 30s de congelamiento)
      clock.advance(5_000);

      await expect(
        gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenManana,
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenManana,
        });
      } catch (err: any) {
        expect(err.code).toBe('PENDING_SCAN_PREVIEW');
        expect(err.message).toContain('pendiente de confirmación');
      }
    });

    it('debe rechazar token QR desconocido o inexistente', async () => {
      const fakeToken = 'token_completamente_falso_y_aleatorio_no_registrado_12345';
      await expect(
        gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: fakeToken,
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar carnet escolar que ha sido revocado (QR_REVOKED)', async () => {
      // Revocar la credencial de Mateo
      await credentialService.revokeCredential(adminAccountId, schoolId, {
        studentId: studentMananaId,
        reason: 'Carnet reportado como extraviado',
      });

      await expect(
        gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenManana,
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenManana,
        });
      } catch (err: any) {
        expect(err.code).toBe('QR_REVOKED');
      }
    });

    it('debe rechazar estudiante matriculado en turno tarde cuando se escanea en jornada de turno mañana (WRONG_SHIFT)', async () => {
      // Lucía está matriculada en el turno TARDE
      await expect(
        gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenTarde,
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenTarde,
        });
      } catch (err: any) {
        expect(err.code).toBe('WRONG_SHIFT');
        expect(err.message).toContain('turno');
      }
    });

    it('debe rechazar intento de escaneo en un contexto perteneciente a otro operador (ForbiddenError)', async () => {
      // otherStaff intenta usar el contexto creado por staffAccountId
      await expect(
        gateService.previewQr(otherStaffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenManana,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar intento de escaneo si la jornada de puerta se encuentra CLOSED', async () => {
      // Cerrar la jornada
      await pool.query(
        `UPDATE app.gate_days SET state = 'CLOSED' WHERE id = $1`,
        [gateDayMananaId]
      );

      await expect(
        gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenManana,
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.previewQr(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          token: qrTokenManana,
        });
      } catch (err: any) {
        expect(err.code).toBe('SESSION_CLOSED');
      }
    });
  });
});
