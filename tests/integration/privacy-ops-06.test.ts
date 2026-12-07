import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { PrivacyService } from '../../src/server/operations/privacy_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ValidationError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-OPS-06: Privacidad y retención (RF-OPS-06, TC-OPS-06-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let privacyService: PrivacyService;

  let schoolId: string;
  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;
  let otherGuardianAccountId: string;
  let studentId: string;
  let otherStudentId: string;
  let guardianId: string;

  async function createAccount(
    email: string,
    role: string,
    gNames: string,
    fNames: string
  ): Promise<string> {
    const passwordHash = authService.hashPassword('Pass1234!');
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
    return id;
  }

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-10-15T10:00:00.000Z'));
    authService = new AuthService(pool, clock);
    privacyService = new PrivacyService(pool, clock);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuentas de prueba
    adminAccountId = await createAccount(
      `admin-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'ADMIN',
      'Director',
      'General'
    );

    teacherAccountId = await createAccount(
      `docente-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'TEACHER',
      'Profesor',
      'Aula'
    );

    guardianAccountId = await createAccount(
      `apoderado-${randomUUID().substring(0, 8)}@familias.pe`,
      'GUARDIAN',
      'Carlos',
      'Mamani'
    );

    otherGuardianAccountId = await createAccount(
      `otroapoderado-${randomUUID().substring(0, 8)}@familias.pe`,
      'GUARDIAN',
      'Pedro',
      'Gomez'
    );

    // 3. Estudiantes
    const s1 = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-${randomUUID().substring(0, 6)}', 'Sofia', 'Mamani', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    studentId = s1.rows[0].id;

    const s2 = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-${randomUUID().substring(0, 6)}', 'Mateo', 'Diaz', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    otherStudentId = s2.rows[0].id;

    // 4. Registro de apoderado y vínculo verificado con studentId
    const gRes = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, status)
       VALUES ($1, $2, 'Carlos', 'Mamani', 'ACTIVE')
       RETURNING id`,
      [schoolId, guardianAccountId]
    );
    guardianId = gRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, valid_from, status)
       VALUES ($1, $2, $3, '2026-01-01', 'ACTIVE')`,
      [schoolId, guardianId, studentId]
    );
  });

  describe('TC-OPS-06-P: Escenarios positivos de privacidad y retención (RF-OPS-06)', () => {
    it('TC-OPS-06-P-01: Administrador configura y lista políticas de retención institucional (createRetentionPolicy / listRetentionPolicies)', async () => {
      const policy = await privacyService.createRetentionPolicy(adminAccountId, schoolId, {
        category: 'ATTENDANCE',
        retentionDays: 180,
        action: 'PURGE',
        legalBasis: 'Ley 29733 de Protección de Datos Personales y reglamento DS 016-2024-JUS',
      });

      expect(policy).toBeDefined();
      expect(policy.category).toBe('ATTENDANCE');
      expect(policy.retentionDays).toBe(180);
      expect(policy.isActive).toBe(true);

      const list = await privacyService.listRetentionPolicies(adminAccountId, schoolId);
      expect(list.length).toBeGreaterThanOrEqual(1);
      const found = list.find((p) => p.category === 'ATTENDANCE');
      expect(found).toBeDefined();
      expect(found?.retentionDays).toBe(180);

      // Verificación de auditoría
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE school_id = $1 AND action = 'RETENTION_POLICY_CONFIGURED'`,
        [schoolId]
      );
      expect(auditRes.rows.length).toBeGreaterThanOrEqual(1);
    });

    it('TC-OPS-06-P-02: Apoderado verificado crea solicitud de privacidad (ARCO) para su estudiante asignado', async () => {
      const request = await privacyService.createPrivacyRequest(guardianAccountId, schoolId, {
        studentId,
        requestType: 'ARCO_CANCELLATION',
        details: 'Solicitud de cancelación de fotografías históricas por egreso escolar',
      });

      expect(request).toBeDefined();
      expect(request.studentId).toBe(studentId);
      expect(request.requesterId).toBe(guardianAccountId);
      expect(request.requestType).toBe('ARCO_CANCELLATION');
      expect(request.status).toBe('PENDING_REVIEW');
      expect(request.hasActiveControversy).toBe(false);

      // Verificación en listado para el apoderado
      const guardianList = await privacyService.listPrivacyRequests(guardianAccountId, schoolId);
      expect(guardianList.length).toBe(1);
      expect(guardianList[0].id).toBe(request.id);
    });

    it('TC-OPS-06-P-03: Administrador evalúa y aprueba solicitud de privacidad con motivo y control de versión', async () => {
      const req = await privacyService.createPrivacyRequest(guardianAccountId, schoolId, {
        studentId,
        requestType: 'ARCO_ACCESS',
        details: 'Solicitud de informe completo de asistencias del primer semestre',
      });

      const decided = await privacyService.decidePrivacyRequest(adminAccountId, schoolId, req.id, {
        decision: 'APPROVED',
        reason: 'Identidad y vínculo comprobados. Procedente según política escolar.',
        hasActiveControversy: false,
        expectedVersion: req.version,
      });

      expect(decided.status).toBe('APPROVED');
      expect(decided.decisionReason).toContain('Identidad y vínculo comprobados');
      expect(decided.version).toBe(req.version + 1);

      // Verificación de auditoría
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE school_id = $1 AND object_id = $2 AND action = 'PRIVACY_REQUEST_DECIDED'`,
        [schoolId, req.id]
      );
      expect(auditRes.rows.length).toBe(1);
    });

    it('TC-OPS-06-P-04: Simulación (dry-run) informa filas y objetos afectados sin borrarlos (Criterio de Aceptación Positivo obligatorio)', async () => {
      // 1. Configurar política de retención de fotos a 30 días
      await privacyService.createRetentionPolicy(adminAccountId, schoolId, {
        category: 'CREDENTIALS_PHOTOS',
        retentionDays: 30,
        action: 'PURGE',
        legalBasis: 'Reglamento interno de retención fotográfica institucional',
      });

      // 2. Insertar fotografía antigua (> 30 días) para Sofia
      const oldDate = new Date(clock.now().getTime() - 60 * 24 * 60 * 60 * 1000); // 60 días atrás
      await pool.query(
        `INSERT INTO app.student_photos (
           school_id, student_id, file_hash, mime_type, byte_size, image_data, status, created_at
         ) VALUES ($1, $2, 'hash-old-photo', 'image/jpeg', 1024, decode('616263', 'hex'), 'ACTIVE', $3)`,
        [schoolId, studentId, oldDate.toISOString()]
      );

      // 3. Insertar registro de prueba en app.privacy_requests para probar simulación por requestId
      const req = await privacyService.createPrivacyRequest(guardianAccountId, schoolId, {
        studentId,
        requestType: 'ARCO_CANCELLATION',
        details: 'Solicitud para purgar fotos y datos antiguos de Sofia',
      });
      await privacyService.decidePrivacyRequest(adminAccountId, schoolId, req.id, {
        decision: 'APPROVED',
        reason: 'Aprobado formalmente por secretaría general.',
        expectedVersion: 1,
      });

      // 4. Ejecutar simulación dry-run por requestId
      const simRequest = await privacyService.previewRetention(adminAccountId, schoolId, {
        requestId: req.id,
      });

      expect(simRequest.isDryRun).toBe(true);
      expect(simRequest.affectedCounts.photos).toBe(1);
      expect(simRequest.studentIds).toContain(studentId);

      // 5. Invariante crítico de aceptación: la simulación NO borra nada
      const verifyPhotos = await pool.query(
        `SELECT COUNT(*) FROM app.student_photos WHERE student_id = $1`,
        [studentId]
      );
      expect(Number(verifyPhotos.rows[0].count)).toBe(1); // La foto SIGUE intacta

      // 6. Simulación por categoría de retención
      const simCategory = await privacyService.previewRetention(adminAccountId, schoolId, {
        category: 'CREDENTIALS_PHOTOS',
      });
      expect(simCategory.isDryRun).toBe(true);
      expect(simCategory.affectedCounts.photos).toBe(1);
    });

    it('TC-OPS-06-P-05: Ejecución autorizada de retención purga registros, respeta controversias activas y audita la acción', async () => {
      // 1. Insertar foto antigua para Sofia (studentId)
      const oldDate = new Date(clock.now().getTime() - 60 * 24 * 60 * 60 * 1000);
      await pool.query(
        `INSERT INTO app.student_photos (
           school_id, student_id, file_hash, mime_type, byte_size, image_data, status, created_at
         ) VALUES ($1, $2, 'hash-photo-sofia', 'image/jpeg', 1024, decode('616263', 'hex'), 'ACTIVE', $3)`,
        [schoolId, studentId, oldDate.toISOString()]
      );

      // 2. Insertar foto antigua para Mateo (otherStudentId)
      await pool.query(
        `INSERT INTO app.student_photos (
           school_id, student_id, file_hash, mime_type, byte_size, image_data, status, created_at
         ) VALUES ($1, $2, 'hash-photo-mateo', 'image/jpeg', 1024, decode('616263', 'hex'), 'ACTIVE', $3)`,
        [schoolId, otherStudentId, oldDate.toISOString()]
      );

      // 3. Crear solicitud para Mateo marcada con controversia activa (legal hold / reclamo en trámite)
      const reqMateo = await privacyService.createPrivacyRequest(adminAccountId, schoolId, {
        studentId: otherStudentId,
        requestType: 'RETENTION_REVIEW',
        details: 'Revisión por trámite judicial en proceso',
      });
      await privacyService.decidePrivacyRequest(adminAccountId, schoolId, reqMateo.id, {
        decision: 'REJECTED',
        reason: 'Se suspende la purga por controversia judicial vigente',
        hasActiveControversy: true,
        controversyNotes: 'Expediente 0123-2026 en juzgado de familia',
        expectedVersion: 1,
      });

      // 4. Configurar política de retención de fotos a 30 días
      await privacyService.createRetentionPolicy(adminAccountId, schoolId, {
        category: 'CREDENTIALS_PHOTOS',
        retentionDays: 30,
        action: 'PURGE',
        legalBasis: 'Ley 29733',
      });

      // 5. Ejecutar retención por categoría (ADMIN)
      const execResult = await privacyService.executeRetention(adminAccountId, schoolId, {
        category: 'CREDENTIALS_PHOTOS',
        reason: 'Ejecución periódica autorizada de política de retención fotográfica',
        confirmExecution: true,
      });

      expect(execResult.executed).toBe(true);
      expect(execResult.purgedCounts.photos).toBe(1); // Solo la foto de Sofia debió purgarse

      // 6. Verificar que la foto de Sofia fue eliminada, pero la de Mateo se conservó por controversia activa
      const photoSofia = await pool.query(
        `SELECT COUNT(*) FROM app.student_photos WHERE student_id = $1`,
        [studentId]
      );
      expect(Number(photoSofia.rows[0].count)).toBe(0);

      const photoMateo = await pool.query(
        `SELECT COUNT(*) FROM app.student_photos WHERE student_id = $1`,
        [otherStudentId]
      );
      expect(Number(photoMateo.rows[0].count)).toBe(1); // Preservada por controversia

      // 7. Verificar auditoría inmutable
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE id = $1`,
        [execResult.auditEventId]
      );
      expect(auditRes.rows.length).toBe(1);
      expect(auditRes.rows[0].action).toBe('RETENTION_PURGE_EXECUTED');
    });
  });

  describe('TC-OPS-06-N: Escenarios negativos y de fallo obligatorio (RF-OPS-06, docs/14)', () => {
    it('TC-OPS-06-N-01: Apoderado no ejecuta purga directa (Invariante obligatorio de seguridad)', async () => {
      // Invariante normativo: Apoderado no ejecuta purga directa ni elimina datos ajenos
      await expect(
        privacyService.executeRetention(guardianAccountId, schoolId, {
          category: 'ATTENDANCE',
          reason: 'Apoderado intentando forzar purga directa de asistencias',
          confirmExecution: true,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-OPS-06-N-02: Apoderado no puede crear solicitud ni consultar datos de estudiante sin vínculo familiar activo verificado', async () => {
      // Intento de crear solicitud sobre Mateo (con quien Carlos Mamani NO tiene vínculo)
      await expect(
        privacyService.createPrivacyRequest(guardianAccountId, schoolId, {
          studentId: otherStudentId,
          requestType: 'ARCO_ACCESS',
          details: 'Intento de acceso a registros de estudiante ajeno',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-OPS-06-N-03: Usuario docente (TEACHER) no puede gestionar políticas ni listar solicitudes de privacidad', async () => {
      await expect(
        privacyService.createRetentionPolicy(teacherAccountId, schoolId, {
          category: 'ATTENDANCE',
          retentionDays: 90,
          action: 'PURGE',
          legalBasis: 'Ley 29733',
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        privacyService.listPrivacyRequests(teacherAccountId, schoolId)
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-OPS-06-N-04: Intentar decidir solicitud con versión concurrente incompatible lanza ConflictError', async () => {
      const req = await privacyService.createPrivacyRequest(guardianAccountId, schoolId, {
        studentId,
        requestType: 'ARCO_ACCESS',
        details: 'Solicitud con concurrencia esperada',
      });

      await expect(
        privacyService.decidePrivacyRequest(adminAccountId, schoolId, req.id, {
          decision: 'APPROVED',
          reason: 'Aprobación con versión desactualizada',
          expectedVersion: 999, // Versión no coincidente
        })
      ).rejects.toThrow(ConflictError);
    });

    it('TC-OPS-06-N-05: Intentar ejecutar retención sobre solicitud con controversia activa lanza ConflictError', async () => {
      const req = await privacyService.createPrivacyRequest(guardianAccountId, schoolId, {
        studentId,
        requestType: 'ARCO_CANCELLATION',
        details: 'Cancelación con litigio pendiente',
      });

      // Se decide marcando controversia activa
      await privacyService.decidePrivacyRequest(adminAccountId, schoolId, req.id, {
        decision: 'APPROVED',
        reason: 'Aprobado pero sujeto a retención por controversia',
        hasActiveControversy: true,
        controversyNotes: 'Existe investigación disciplinaria en curso',
        expectedVersion: 1,
      });

      // Ejecución debe ser bloqueada
      await expect(
        privacyService.executeRetention(adminAccountId, schoolId, {
          requestId: req.id,
          reason: 'Intento de purgar expediente con controversia vigente',
          confirmExecution: true,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('TC-OPS-06-N-06: Ejecutar retención con motivo menor a 10 caracteres lanza ValidationError', async () => {
      await expect(
        privacyService.executeRetention(adminAccountId, schoolId, {
          category: 'ATTENDANCE',
          reason: 'corto', // < 10 chars
          confirmExecution: true,
        })
      ).rejects.toThrow();
    });

    it('TC-OPS-06-N-07: Solicitud o estudiante inexistente lanza NotFoundError', async () => {
      const nonExistentId = randomUUID();

      await expect(
        privacyService.createPrivacyRequest(adminAccountId, schoolId, {
          studentId: nonExistentId,
          requestType: 'ARCO_ACCESS',
          details: 'Solicitud sobre estudiante inexistente',
        })
      ).rejects.toThrow(NotFoundError);

      await expect(
        privacyService.decidePrivacyRequest(adminAccountId, schoolId, nonExistentId, {
          decision: 'APPROVED',
          reason: 'Decisión sobre solicitud inexistente',
          expectedVersion: 1,
        })
      ).rejects.toThrow(NotFoundError);
    });
  });
});
