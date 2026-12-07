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

describe('T-GAT-05: Ingreso manual controlado (RF-GAT-05, TC-GAT-05-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000037';
  const otherSchoolId = '00000000-0000-4000-8000-000000000038';
  const adminEmail = 'admin.gat05@colegio-test.edu.pe';
  const staffEmail = 'portero.gat05@colegio-test.edu.pe';
  const otherStaffEmail = 'portero2.gat05@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.gat05@colegio-test.edu.pe';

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

  let student1MananaId: string;
  let student2MananaId: string;
  let studentTardeId: string;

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
        checksum: 'checksum-test-gat05',
      }),
    });
    gateService = new GateService(pool, clock, authService, structureService, studentService, credentialService);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Manual Gate Test', 'America/Lima', 'ACTIVE', 'soporte@manualgate.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%gat05%')`).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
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
    const adminAccount = await createAccount(adminEmail, 'AdminPassGat05!', 'ADMIN', 'Admin', 'ManualGate');
    adminAccountId = adminAccount.id;

    const staffAccount = await createAccount(staffEmail, 'StaffPassGat05!', 'CONTROL_STAFF', 'Portero1', 'ManualGate');
    staffAccountId = staffAccount.id;

    const otherStaffAccount = await createAccount(otherStaffEmail, 'Staff2PassGat05!', 'CONTROL_STAFF', 'Portero2', 'ManualGate');
    otherStaffAccountId = otherStaffAccount.id;

    const guardianAccount = await createAccount(guardianEmail, 'GuardPassGat05!', 'GUARDIAN', 'Apoderado', 'ManualGate');
    guardianAccountId = guardianAccount.id;

    // 4. Estructura escolar: Primaria Mañana y Secundaria Tarde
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

    // 5. Configurar horario para el turno mañana (late_from: 08:00:00 Lima)
    await pool.query(
      `INSERT INTO app.schedules (
         school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
       ) VALUES ($1, 'GATE', 'SHIFT', $2, '2026-03-01', '07:30:00', '08:00:00', '08:45:00', 'AT_ARRIVAL', 'ACTIVE', 1)`,
      [schoolId, shiftMananaId]
    );

    // 6. Estudiantes: Mateo (Mañana con foto), Sofia (Mañana sin foto), Lucia (Tarde)
    const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-MAN-01',
      givenNames: 'Mateo',
      familyNames: 'Gomez Silva',
    });
    student1MananaId = stu1.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, student1MananaId, sectionMananaId, academicYearId]
    );

    // Subir foto válida para Mateo
    const validPngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await studentService.uploadPhoto(adminAccountId, schoolId, student1MananaId, validPngBuffer, 'image/png');

    const stu2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-MAN-02',
      givenNames: 'Sofia',
      familyNames: 'Quispe Huaman',
    });
    student2MananaId = stu2.id;
    await pool.query(
      `INSERT INTO app.enrollments (school_id, student_id, section_id, academic_year_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, student2MananaId, sectionMananaId, academicYearId]
    );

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

    // 7. Punto de ingreso
    const pt = await gateService.createGatePoint(adminAccountId, schoolId, {
      code: 'PUERTA_PPAL',
      name: 'Puerta Principal Norte',
    });
    gatePointId = pt.id;

    // 8. Jornada de puerta para turno mañana
    const gd = await gateService.createGateDay(adminAccountId, schoolId, {
      shiftId: shiftMananaId,
      schoolDay: '2026-03-02',
    });
    gateDayMananaId = gd.id;

    // 9. Contexto de escaneo activo para el operador
    const sc = await gateService.createScanContext(staffAccountId, schoolId, {
      gatePointId,
      gateDayId: gateDayMananaId,
      cameraGranted: true,
      deviceInfo: { browser: 'Chrome Mobile', device: 'Handheld-01' },
    });
    scanContextMananaId = sc.id;
  });

  describe('TC-GAT-05-P: Escenario Positivo — Búsqueda en ámbito, verificación de identidad y método MANUAL', () => {
    it('debe permitir buscar alumnos dentro del ámbito del turno lectivo de la jornada', async () => {
      const results = await gateService.searchExpectedStudents(staffAccountId, schoolId, scanContextMananaId, {
        search: 'Gomez',
      });

      expect(results.length).toBe(1);
      expect(results[0].studentId).toBe(student1MananaId);
      expect(results[0].code).toBe('EST-MAN-01');
      expect(results[0].displayName).toContain('Gomez');
      expect(results[0].hasEntry).toBe(false);

      // Búsqueda general sin filtro debe retornar todos los esperados del turno mañana (2 alumnos)
      const allResults = await gateService.searchExpectedStudents(staffAccountId, schoolId, scanContextMananaId, {});
      expect(allResults.length).toBe(2);
      expect(allResults.map((r) => r.studentId)).toContain(student1MananaId);
      expect(allResults.map((r) => r.studentId)).toContain(student2MananaId);
      expect(allResults.map((r) => r.studentId)).not.toContain(studentTardeId); // Turno tarde excluido
    });

    it('debe crear preview manual con identityVerified: true, foto firmada y registrar método MANUAL con responsable al confirmar', async () => {
      // 12:45:00 UTC = 07:45:00 Lima -> ON_TIME (< 08:00:00)
      const preview = await gateService.previewManual(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        studentId: student1MananaId,
        identityVerified: true,
        reason: 'Estudiante olvidó su carnet escolar en casa',
      });

      expect(preview.id).toBeDefined();
      expect(preview.context).toBe('GATE');
      expect(preview.targetId).toBe(gateDayMananaId);
      expect(preview.student.id).toBe(student1MananaId);
      expect(preview.student.displayName).toBe('Gomez Silva, Mateo');
      expect(preview.student.photoUrl).toBeDefined();
      expect(preview.student.photoUrl).toContain('token=');
      expect(preview.suggestedPunctuality).toBe('ON_TIME');
      expect(preview.punctualityMode).toBe('AT_ARRIVAL');

      // Verificar en BD que el preview fue registrado como MANUAL y sin credencial QR
      const prevDb = await pool.query(`SELECT * FROM app.scan_previews WHERE id = $1`, [preview.id]);
      expect(prevDb.rows[0].method).toBe('MANUAL');
      expect(prevDb.rows[0].credential_id).toBeNull();
      expect(prevDb.rows[0].manual_reason).toBe('Estudiante olvidó su carnet escolar en casa');
      expect(prevDb.rows[0].state).toBe('PENDING');

      // Confirmar ingreso
      const record = await gateService.confirmGate(staffAccountId, schoolId, {
        previewId: preview.id,
      });

      expect(record.id).toBeDefined();
      expect(record.studentId).toBe(student1MananaId);
      expect(record.state).toBe('ENTRY');
      expect(record.punctuality).toBe('ON_TIME');

      // Verificar en app.gate_entries que method es MANUAL, actor_id es el portero y credential_id es null
      const entryDb = await pool.query(`SELECT * FROM app.gate_entries WHERE id = $1`, [record.id]);
      expect(entryDb.rows.length).toBe(1);
      const row = entryDb.rows[0];
      expect(row.method).toBe('MANUAL');
      expect(row.credential_id).toBeNull();
      expect(row.actor_id).toBe(staffAccountId);
      expect(row.status).toBe('ACTIVE');

      // Verificar que el preview pasó a CONSUMED
      const updatedPrev = await pool.query(`SELECT state, result_id FROM app.scan_previews WHERE id = $1`, [preview.id]);
      expect(updatedPrev.rows[0].state).toBe('CONSUMED');
      expect(updatedPrev.rows[0].result_id).toBe(record.id);

      // Verificar evento Outbox GateEntryConfirmed.v1
      const outbox = await pool.query(`SELECT * FROM app.outbox_events WHERE aggregate_id = $1`, [record.id]);
      expect(outbox.rows.length).toBe(1);
      expect(outbox.rows[0].event_type).toBe('GateEntryConfirmed.v1');
      expect(outbox.rows[0].payload.studentId).toBe(student1MananaId);

      // Ahora la búsqueda de ámbito refleja hasEntry: true
      const searchAfter = await gateService.searchExpectedStudents(staffAccountId, schoolId, scanContextMananaId, {
        search: 'Mateo',
      });
      expect(searchAfter[0].hasEntry).toBe(true);
    });

    it('debe registrar puntualidad LATE en preview manual y confirmación cuando se observa pasadas las 08:00', async () => {
      // Avanzar reloj a 13:05:00 UTC = 08:05:00 Lima (LATE)
      clock.set('2026-03-02T13:05:00.000Z');

      const preview = await gateService.previewManual(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        studentId: student2MananaId,
        identityVerified: true,
        reason: 'Carnet deteriorado ilegible en escáner',
      });

      expect(preview.suggestedPunctuality).toBe('LATE');

      const record = await gateService.confirmGate(staffAccountId, schoolId, {
        previewId: preview.id,
      });

      expect(record.punctuality).toBe('LATE');

      const entryDb = await pool.query(`SELECT punctuality, method FROM app.gate_entries WHERE id = $1`, [record.id]);
      expect(entryDb.rows[0].punctuality).toBe('LATE');
      expect(entryDb.rows[0].method).toBe('MANUAL');
    });
  });

  describe('TC-GAT-05-N: Escenarios Negativos y de Validación Obligatoria', () => {
    it('debe rechazar preview manual si identityVerified no es true (identidad dudosa)', async () => {
      await expect(
        gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: false as any,
          reason: 'Identidad no corroborada con certeza',
        })
      ).rejects.toThrow();
    });

    it('debe rechazar preview manual con motivo vacío o menor a 5 caracteres', async () => {
      await expect(
        gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: true,
          reason: 'abc', // Menor a 5 caracteres
        })
      ).rejects.toThrow();

      await expect(
        gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: true,
          reason: '', // Vacío
        })
      ).rejects.toThrow();
    });

    it('debe rechazar preview manual de alumno ajeno al turno lectivo (WRONG_SHIFT)', async () => {
      // Estudiante del turno tarde en jornada de turno mañana
      await expect(
        gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: studentTardeId,
          identityVerified: true,
          reason: 'Llegó en el turno incorrecto',
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: studentTardeId,
          identityVerified: true,
          reason: 'Llegó en el turno incorrecto',
        });
      } catch (err: any) {
        expect(err.code).toBe('WRONG_SHIFT');
        expect(err.message).toContain('turno');
      }
    });

    it('debe rechazar preview manual de alumno que ya cuenta con ingreso confirmado en la jornada (ALREADY_REGISTERED)', async () => {
      // 1. Ingresar primero al estudiante
      const prev1 = await gateService.previewManual(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        studentId: student1MananaId,
        identityVerified: true,
        reason: 'Primer ingreso manual por olvido de carnet',
      });
      await gateService.confirmGate(staffAccountId, schoolId, { previewId: prev1.id });

      // 2. Intentar un segundo ingreso manual para el mismo estudiante en la misma jornada
      await expect(
        gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: true,
          reason: 'Intento de segundo ingreso en la misma jornada',
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: true,
          reason: 'Intento de segundo ingreso en la misma jornada',
        });
      } catch (err: any) {
        expect(err.code).toBe('ALREADY_REGISTERED');
      }
    });

    it('debe rechazar preview manual si ya existe una ficha PENDING no expirada en el contexto (PENDING_SCAN_PREVIEW)', async () => {
      // Crear primera ficha PENDING
      await gateService.previewManual(staffAccountId, schoolId, {
        scanContextId: scanContextMananaId,
        studentId: student1MananaId,
        identityVerified: true,
        reason: 'Ficha inicial en proceso',
      });

      // Intentar crear segunda ficha sin haber confirmado ni cancelado la primera
      await expect(
        gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student2MananaId,
          identityVerified: true,
          reason: 'Segunda ficha que intenta sobreescribir la pendiente',
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student2MananaId,
          identityVerified: true,
          reason: 'Segunda ficha que intenta sobreescribir la pendiente',
        });
      } catch (err: any) {
        expect(err.code).toBe('PENDING_SCAN_PREVIEW');
      }
    });

    it('debe rechazar preview manual si el contexto de escaneo fue finalizado', async () => {
      await gateService.endScanContext(staffAccountId, schoolId, scanContextMananaId);

      await expect(
        gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: true,
          reason: 'Intento en contexto inactivo',
        })
      ).rejects.toThrowError(ValidationError);
    });

    it('debe rechazar preview manual si la jornada de puerta fue cerrada (SESSION_CLOSED)', async () => {
      await pool.query(`UPDATE app.gate_days SET state = 'CLOSED' WHERE id = $1`, [gateDayMananaId]);

      await expect(
        gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: true,
          reason: 'Intento en jornada cerrada',
        })
      ).rejects.toThrow(ConflictError);

      try {
        await gateService.previewManual(staffAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: true,
          reason: 'Intento en jornada cerrada',
        });
      } catch (err: any) {
        expect(err.code).toBe('SESSION_CLOSED');
      }
    });

    it('debe rechazar preview manual si el actor carece de permisos de operador de puerta', async () => {
      await expect(
        gateService.previewManual(guardianAccountId, schoolId, {
          scanContextId: scanContextMananaId,
          studentId: student1MananaId,
          identityVerified: true,
          reason: 'Apoderado no autorizado para operar control de ingreso',
        })
      ).rejects.toThrowError(ForbiddenError);
    });
  });
});
