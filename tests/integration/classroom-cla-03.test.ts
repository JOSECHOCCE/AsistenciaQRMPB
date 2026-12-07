import { seedClassroomTestWindows, clearClassroomTestWindows } from '../helpers/classroom-windows.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-CLA-03: Preview QR en aula (RF-CLA-03, TC-CLA-03-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let structureService: StructureService;
  let studentService: StudentService;
  let credentialService: CredentialService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000053';
  const adminEmail = 'admin.cla03@colegio-test.edu.pe';
  const teacher1Email = 'docente1.cla03@colegio-test.edu.pe';
  const teacher2Email = 'docente2.cla03@colegio-test.edu.pe';
  const teacherForeignEmail = 'docente.ajeno.cla03@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacher1AccountId: string;
  let teacher2AccountId: string;
  let teacherForeignAccountId: string;

  let academicYearId: string;
  let shiftMananaId: string;
  let sectionAId: string;
  let sectionBId: string;

  let sessionAId: string;

  let studentAId: string;
  let studentBId: string;
  let tokenA: string;
  let tokenB: string;

  const mockPdfGenerator = {
    async generateCardPdf(params: { schoolId: string; studentId: string; credentialId: string; token: string }) {
      return {
        artifactPath: `/storage/schools/${params.schoolId}/cards/${params.credentialId}.pdf`,
        checksum: 'mock-sha256-checksum',
      };
    },
  };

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
    clock = new ControlledTestClock('2026-03-02T12:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    structureService = new StructureService(pool, clock, authService);
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService, mockPdfGenerator);
    classroomService = new ClassroomService(
      pool,
      clock,
      authService,
      structureService,
      studentService
    );

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Classroom Preview Test', 'America/Lima', 'ACTIVE', 'soporte@cla03.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await pool.query(`DELETE FROM app.scan_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.scan_contexts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.student_qr_credentials WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.schedules WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);

    // 3. Usuarios
    const admin = await createAccount(adminEmail, 'AdminPass123!', 'ADMIN', 'Admin', 'CLA03');
    const teacher1 = await createAccount(teacher1Email, 'Teacher1Pass123!', 'TEACHER', 'Docente1', 'Titular');
    const teacher2 = await createAccount(teacher2Email, 'Teacher2Pass123!', 'TEACHER', 'Docente2', 'Cotutor');
    const teacherForeign = await createAccount(teacherForeignEmail, 'TeacherForeign123!', 'TEACHER', 'Docente', 'Ajeno');

    adminAccountId = admin.id;
    teacher1AccountId = teacher1.id;
    teacher2AccountId = teacher2.id;
    teacherForeignAccountId = teacherForeign.id;

    // 4. Año académico, nivel, turno, grado y secciones
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Mañana', 'TM', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftMananaId = shiftRes.rows[0].id;
    await seedClassroomTestWindows(schoolId);

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '1er Grado Primaria', '1PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    // Sección A (donde estará alumno A)
    const secARes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'A', '1A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionAId = secARes.rows[0].id;

    // Sección B (donde estará alumno B)
    const secBRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'B', '1B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftMananaId]
    );
    sectionBId = secBRes.rows[0].id;

    // Asignación de docente 1 como TUTOR en Sección A
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
        school_id, section_id, account_id, role_type, valid_from, assigned_by, status
      ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE')`,
      [schoolId, sectionAId, teacher1AccountId, adminAccountId]
    );

    // Horario de aula para shift / section
    await pool.query(
      `INSERT INTO app.schedules (
        school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version
      ) VALUES (
        $1, 'CLASS', 'SHIFT', $2, '2026-01-01', '07:45:00', '08:15:00', '13:30:00', 'ROLL_CALL', 'ACTIVE', 1
      )`,
      [schoolId, shiftMananaId]
    );

    // 5. Estudiantes y Matrículas
    const stuA = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA03-A',
      givenNames: 'Carlos',
      familyNames: 'Ramirez',
    });
    studentAId = stuA.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionAId, studentAId]
    );

    const stuB = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'STU-CLA03-B',
      givenNames: 'Lucia',
      familyNames: 'Mendoza',
    });
    studentBId = stuB.id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionBId, studentBId]
    );

    // 6. Credenciales QR emitidas y activadas
    const credA = await credentialService.issueCredential(adminAccountId, schoolId, {
      studentId: studentAId,
    });
    tokenA = credA.token;

    const credB = await credentialService.issueCredential(adminAccountId, schoolId, {
      studentId: studentBId,
    });
    tokenB = credB.token;

    // 7. Materializar e iniciar sesión de aula en Sección A por Docente 1
    const sessions = await classroomService.listClassSessions(teacher1AccountId, schoolId, {
      schoolDay: '2026-03-02',
    });
    const sA = sessions.items.find((s) => s.sectionId === sectionAId);
    expect(sA).toBeDefined();
    sessionAId = sA!.id;

    const started = await classroomService.startClassSession(teacher1AccountId, schoolId, sessionAId, {
      expectedVersion: sA!.version,
    });
    expect(started.state).toBe('OPEN');
    expect(started.ownerId).toBe(teacher1AccountId);
  });

  describe('1. Escenario Positivo (TC-CLA-03-P)', () => {
    it('debe crear scan context de aula y generar preview QR válido con TTL de 30s sin exigir registro de puerta', async () => {
      // 1. Docente 1 abre contexto de escaneo de aula
      const scanContext = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: sessionAId,
        deviceInfo: { browser: 'Chrome Mobile', device: 'Tablet Aula' },
      });

      expect(scanContext).toBeDefined();
      expect(scanContext.context).toBe('CLASS');
      expect(scanContext.targetId).toBe(sessionAId);
      expect(scanContext.gatePointId).toBeNull();
      expect(scanContext.version).toBe(1);

      // 2. Verificar que en BD no existe ningún registro en puerta (gate_entries vacío)
      const gateEntries = await pool.query(
        `SELECT COUNT(*) FROM app.gate_entries WHERE school_id = $1`,
        [schoolId]
      );
      expect(Number(gateEntries.rows[0].count)).toBe(0);

      // 3. Escaneo QR en aula para el alumno matriculado en Sección A
      const preview = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContext.id,
        token: tokenA,
      });

      expect(preview).toBeDefined();
      expect(preview.id).toBeDefined();
      expect(preview.context).toBe('CLASS');
      expect(preview.targetId).toBe(sessionAId);
      expect(preview.student.id).toBe(studentAId);
      expect(preview.student.code).toBe('STU-CLA03-A');
      expect(preview.student.displayName).toContain('Ramirez');
      expect(preview.student.sectionLabel).toContain('1er Grado Primaria "A"');

      // 4. Verificación de TTL estricto de 30 segundos
      const observedAtDate = new Date(preview.observedAt);
      const expiresAtDate = new Date(preview.expiresAt);
      const diffSeconds = (expiresAtDate.getTime() - observedAtDate.getTime()) / 1000;
      expect(diffSeconds).toBe(30);

      // 5. Verificación de puntualidad ROLL_CALL (UNDETERMINED en preview sin juzgar por hora de escaneo)
      expect(preview.punctualityMode).toBe('ROLL_CALL');
      expect(preview.suggestedPunctuality).toBe('UNDETERMINED');

      // 6. Verificar persistencia en base de datos en estado PENDING
      const dbPreview = await pool.query(
        `SELECT * FROM app.scan_previews WHERE id = $1`,
        [preview.id]
      );
      expect(dbPreview.rows.length).toBe(1);
      expect(dbPreview.rows[0].state).toBe('PENDING');
      expect(dbPreview.rows[0].context).toBe('CLASS');
      expect(dbPreview.rows[0].target_id).toBe(sessionAId);
      expect(dbPreview.rows[0].ownership_version).toBe(1);
    });

    it('debe permitir cancelar un preview activo e idempotencia en llamadas repetidas', async () => {
      const scanContext = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: sessionAId,
      });

      const preview = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContext.id,
        token: tokenA,
      });

      // Cancelación
      const ack = await classroomService.cancelPreview(teacher1AccountId, schoolId, preview.id);
      expect(ack.status).toBe('OK');
      expect(ack.resourceId).toBe(preview.id);

      // Estado en BD CANCELLED
      const dbCheck = await pool.query(
        `SELECT state FROM app.scan_previews WHERE id = $1`,
        [preview.id]
      );
      expect(dbCheck.rows[0].state).toBe('CANCELLED');

      // Reintento idempotente devuelve OK
      const ackRetry = await classroomService.cancelPreview(teacher1AccountId, schoolId, preview.id);
      expect(ackRetry.status).toBe('OK');

      // Una vez cancelado, el contexto queda libre para escanear nuevamente
      const preview2 = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContext.id,
        token: tokenA,
      });
      expect(preview2.id).not.toBe(preview.id);
      expect(preview2.student.id).toBe(studentAId);
    });
  });

  describe('2. Escenario Negativo (TC-CLA-03-N)', () => {
    it('debe rechazar preview cuando el alumno pertenece a otra sección (WRONG_SECTION)', async () => {
      const scanContext = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: sessionAId,
      });

      // tokenB es de la alumna de Sección B; la sesión es de Sección A
      await expect(
        classroomService.previewQr(teacher1AccountId, schoolId, {
          scanContextId: scanContext.id,
          token: tokenB,
        })
      ).rejects.toThrow(ConflictError);

      await expect(
        classroomService.previewQr(teacher1AccountId, schoolId, {
          scanContextId: scanContext.id,
          token: tokenB,
        })
      ).rejects.toThrow(/sección|padrón/i);
    });

    it('debe rechazar creación de scan context si el docente no es el propietario actual de la sesión', async () => {
      // teacherForeignAccountId no es owner de sessionA (owner es teacher1AccountId)
      await expect(
        classroomService.createScanContext(teacherForeignAccountId, schoolId, {
          classSessionId: sessionAId,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar escaneo si un operador ajeno intenta usar el contexto de escaneo de otro docente', async () => {
      const scanContext = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: sessionAId,
      });

      // teacher2 intenta escanear con el scanContext creado por teacher1
      await expect(
        classroomService.previewQr(teacher2AccountId, schoolId, {
          scanContextId: scanContext.id,
          token: tokenA,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar credenciales QR revocadas o desconocidas', async () => {
      const scanContext = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: sessionAId,
      });

      // 1. Revocar credencial de alumno A
      await credentialService.revokeCredential(adminAccountId, schoolId, {
        studentId: studentAId,
        reason: 'Carnet extraviado reportado',
      });

      await expect(
        classroomService.previewQr(teacher1AccountId, schoolId, {
          scanContextId: scanContext.id,
          token: tokenA,
        })
      ).rejects.toThrow(ConflictError);

      // 2. Token inventado/desconocido
      await expect(
        classroomService.previewQr(teacher1AccountId, schoolId, {
          scanContextId: scanContext.id,
          token: 'token-completamente-inventado-de-longitud-adecuada-1234567890',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar escaneo concurrente si ya existe un preview en estado PENDING vigente', async () => {
      const scanContext = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: sessionAId,
      });

      // Primer escaneo genera preview PENDING con TTL 30s
      await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContext.id,
        token: tokenA,
      });

      // Segundo escaneo inmediato mientras el primero sigue vigente debe ser rechazado
      await expect(
        classroomService.previewQr(teacher1AccountId, schoolId, {
          scanContextId: scanContext.id,
          token: tokenA,
        })
      ).rejects.toThrow(ConflictError);

      await expect(
        classroomService.previewQr(teacher1AccountId, schoolId, {
          scanContextId: scanContext.id,
          token: tokenA,
        })
      ).rejects.toThrow(/pendiente de confirmación/i);
    });

    it('debe permitir nuevo escaneo tras la expiración automática del TTL de 30 segundos', async () => {
      const scanContext = await classroomService.createScanContext(teacher1AccountId, schoolId, {
        classSessionId: sessionAId,
      });

      const p1 = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContext.id,
        token: tokenA,
      });
      expect(p1.id).toBeDefined();

      // Avanzar reloj 31 segundos (caduca TTL)
      clock.advance(31000);

      // Ahora el escaneo debe limpiar la ficha caducada y generar una nueva
      const p2 = await classroomService.previewQr(teacher1AccountId, schoolId, {
        scanContextId: scanContext.id,
        token: tokenA,
      });
      expect(p2.id).toBeDefined();
      expect(p2.id).not.toBe(p1.id);

      // Comprobar que la primera ficha pasó a EXPIRED
      const checkP1 = await pool.query(
        `SELECT state FROM app.scan_previews WHERE id = $1`,
        [p1.id]
      );
      expect(checkP1.rows[0].state).toBe('EXPIRED');
    });

    it('debe rechazar apertura de contexto de escaneo si la sesión de aula no está en estado OPEN', async () => {
      // Crear una sesión de prueba en PLANNED
      const plannedRes = await pool.query(
        `INSERT INTO app.class_sessions (
          school_id, section_id, school_day, state, quality_status, owner_id, version
        ) VALUES ($1, $2, '2026-03-03', 'PLANNED', 'NORMAL', $3, 1)
        RETURNING id`,
        [schoolId, sectionAId, teacher1AccountId]
      );
      const plannedSessionId = plannedRes.rows[0].id;

      await expect(
        classroomService.createScanContext(teacher1AccountId, schoolId, {
          classSessionId: plannedSessionId,
        })
      ).rejects.toThrow(ConflictError);
    });
  });
});
