import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { JobService } from '../../src/server/operations/job_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ValidationError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-OPS-05: Panel y control de jobs (RF-OPS-05, TC-OPS-05-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let jobService: JobService;

  let schoolId: string;
  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;

  async function createAccount(
    email: string,
    role: string,
    gNames: string,
    fNames: string
  ) {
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
    jobService = new JobService(pool, clock, authService);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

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
      'Secundaria'
    );

    guardianAccountId = await createAccount(
      `apoderado-${randomUUID().substring(0, 8)}@familia.pe`,
      'GUARDIAN',
      'Padre',
      'Familia'
    );
  });

  describe('TC-OPS-05-P: Escenarios positivos de gestión y reanudación idempotente de jobs (RF-OPS-05)', () => {
    it('TC-OPS-05-P-01: Administrador lista jobs con filtrado por estado y paginación (listJobs)', async () => {
      // Sembrar varios jobs
      await pool.query(
        `INSERT INTO app.job_runs (school_id, job_name, kind, state, processed, total, version)
         VALUES ($1, 'ATTENDANCE_IMPORT', 'IMPORT', 'SUCCEEDED', 50, 50, 1),
                ($1, 'EXPORT_CSV', 'EXPORT', 'FAILED', 10, 100, 1),
                ($1, 'GATE_CLOSURE_AUDIT', 'SYSTEM', 'RUNNING', 25, 100, 1)`,
        [schoolId]
      );

      // 1. Listar todos
      const allJobs = await jobService.listJobs(adminAccountId, schoolId, { limit: 10 });
      expect(allJobs.items.length).toBeGreaterThanOrEqual(3);

      // 2. Filtrar por estado FAILED
      const failedJobs = await jobService.listJobs(adminAccountId, schoolId, { state: 'FAILED' });
      expect(failedJobs.items.length).toBeGreaterThanOrEqual(1);
      expect(failedJobs.items.every((j) => j.status === 'FAILED')).toBe(true);

      // 3. Paginación con límite
      const paged = await jobService.listJobs(adminAccountId, schoolId, { limit: 1 });
      expect(paged.items).toHaveLength(1);
      expect(paged.nextCursor).toBeDefined();
    });

    it('TC-OPS-05-P-02: Administrador reintenta un job fallido con motivo válido y control de versión (retryJob)', async () => {
      const jobId = randomUUID();
      await pool.query(
        `INSERT INTO app.job_runs (
           id, school_id, job_name, kind, state, processed, total, error_message, checkpoint, version
         ) VALUES (
           $1, $2, 'STUDENT_CSV_IMPORT', 'IMPORT', 'FAILED', 20, 100,
           'Error de conexión temporal a la base de datos', '{"lastProcessedRow":20}'::jsonb, 1
         )`,
        [jobId, schoolId]
      );

      const retried = await jobService.retryJob(adminAccountId, schoolId, jobId, {
        expectedVersion: 1,
        reason: 'Reintento autorizado tras restablecer la conectividad de base de datos',
      });

      expect(retried).toBeDefined();
      expect(retried.id).toBe(jobId);
      expect(retried.status).toBe('PENDING');
      expect(retried.errorMessage).toBeNull();
      expect(retried.version).toBe(2);
      // Checkpoint y processed preservados para reanudación idempotente
      expect(retried.processed).toBe(20);
      expect(retried.checkpoint).toEqual({ lastProcessedRow: 20 });

      // Verificar registro en auditoría
      const auditDb = await pool.query(
        `SELECT * FROM app.audit_events WHERE object_id = $1 AND action = 'JOB_RETRY'`,
        [jobId]
      );
      expect(auditDb.rows).toHaveLength(1);
      expect(auditDb.rows[0].reason).toContain('conectividad');
    });

    it('TC-OPS-05-P-03: Reanudar importación/exportación/cierre no duplica efecto (checkpoint preservado y procesamiento idempotente)', async () => {
      // 1. Simular un job interrumpido a la mitad (procesadas 50 de 100 filas)
      const jobId = randomUUID();
      await pool.query(
        `INSERT INTO app.job_runs (
           id, school_id, job_name, kind, state, processed, total, checkpoint, version
         ) VALUES (
           $1, $2, 'ENROLLMENT_BATCH_IMPORT', 'IMPORT', 'FAILED', 50, 100,
           '{"importedIds":["ID-1","ID-2","ID-3"],"lastOffset":50}'::jsonb, 1
         )`,
        [jobId, schoolId]
      );

      // Reintentar job
      const retried = await jobService.retryJob(adminAccountId, schoolId, jobId, {
        expectedVersion: 1,
        reason: 'Reanudando lote de importación desde el último checkpoint',
      });

      // El checkpoint conserva los 50 ya procesados
      expect(retried.processed).toBe(50);
      expect(retried.checkpoint?.lastOffset).toBe(50);

      // 2. Simular que el worker reanuda desde el offset 50 procesando las 50 restantes
      const completed = await jobService.advanceJobStep(
        jobId,
        'worker-node-1',
        50, // processedDelta = 50
        { importedIds: ['ID-1', 'ID-2', 'ID-3', 'ID-4'], lastOffset: 100 },
        100,
        true // markComplete = true
      );

      expect(completed.status).toBe('SUCCEEDED');
      expect(completed.processed).toBe(100);
      expect(completed.total).toBe(100);
      expect(completed.completedAt).toBeDefined();
    });

    it('TC-OPS-05-P-04: Credencial de servicio o administrador invoca scheduler de job interno (runInternalJob)', async () => {
      const job = await jobService.runInternalJob(adminAccountId, schoolId, {
        jobName: 'GATE_DAILY_CLOSURE_AUDIT',
        kind: 'SYSTEM',
        payload: { schoolDay: '2026-10-15', autoClose: true },
      });

      expect(job).toBeDefined();
      expect(job.jobName).toBe('GATE_DAILY_CLOSURE_AUDIT');
      expect(job.status).toBe('RUNNING');
      expect(job.version).toBe(1);

      // Invocación por credencial de servicio interno
      const serviceJob = await jobService.runInternalJob('INTERNAL_SERVICE', schoolId, {
        jobName: 'OUTBOX_MESSAGE_SWEEPER',
        kind: 'SYSTEM',
      });
      expect(serviceJob).toBeDefined();
      expect(serviceJob.jobName).toBe('OUTBOX_MESSAGE_SWEEPER');
    });
  });

  describe('TC-OPS-05-N: Escenarios negativos y de fallo obligatorio (RF-OPS-05, docs/18)', () => {
    it('TC-OPS-05-N-01: Usuario no administrativo no invoca scheduler interno (Invariante obligatorio de seguridad)', async () => {
      // 1. Docente intentando invocar scheduler interno
      await expect(
        jobService.runInternalJob(teacherAccountId, schoolId, {
          jobName: 'UNAUTHORIZED_SCHEDULER_JOB',
          kind: 'SYSTEM',
        })
      ).rejects.toThrow(ForbiddenError);

      // 2. Apoderado intentando invocar scheduler interno
      await expect(
        jobService.runInternalJob(guardianAccountId, schoolId, {
          jobName: 'UNAUTHORIZED_SCHEDULER_JOB',
          kind: 'SYSTEM',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-OPS-05-N-02: Usuario no administrativo intentando listar o reintentar jobs es rechazado con ForbiddenError', async () => {
      await expect(jobService.listJobs(teacherAccountId, schoolId)).rejects.toThrow(
        ForbiddenError
      );

      await expect(
        jobService.retryJob(teacherAccountId, schoolId, randomUUID(), {
          expectedVersion: 1,
          reason: 'Intento no autorizado de reintento',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-OPS-05-N-03: Reintentar un job con versión concurrente incompatible lanza ConflictError', async () => {
      const jobId = randomUUID();
      await pool.query(
        `INSERT INTO app.job_runs (id, school_id, job_name, kind, state, version)
         VALUES ($1, $2, 'TEST_JOB', 'SYSTEM', 'FAILED', 3)`,
        [jobId, schoolId]
      );

      // Se envía expectedVersion = 2 cuando la versión real es 3
      await expect(
        jobService.retryJob(adminAccountId, schoolId, jobId, {
          expectedVersion: 2,
          reason: 'Reintento con versión concurrente desactualizada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('TC-OPS-05-N-04: Reintentar un job que ya concluyó exitosamente (SUCCEEDED) lanza ConflictError', async () => {
      const jobId = randomUUID();
      await pool.query(
        `INSERT INTO app.job_runs (id, school_id, job_name, kind, state, version)
         VALUES ($1, $2, 'COMPLETED_JOB', 'EXPORT', 'SUCCEEDED', 1)`,
        [jobId, schoolId]
      );

      await expect(
        jobService.retryJob(adminAccountId, schoolId, jobId, {
          expectedVersion: 1,
          reason: 'Intento de reintentar job exitoso ya terminado',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('TC-OPS-05-N-05: Invocación concurrente de job homónimo activo con lease vigente lanza ConflictError', async () => {
      const leaseUntil = new Date(clock.now().getTime() + 120 * 1000); // 2 minutos en el futuro
      await pool.query(
        `INSERT INTO app.job_runs (
           school_id, job_name, kind, state, lease_owner, lease_until, version
         ) VALUES (
           $1, 'EXCLUSIVE_SINGLETON_JOB', 'SYSTEM', 'RUNNING', 'worker-active', $2, 1
         )`,
        [schoolId, leaseUntil.toISOString()]
      );

      await expect(
        jobService.runInternalJob(adminAccountId, schoolId, {
          jobName: 'EXCLUSIVE_SINGLETON_JOB',
          kind: 'SYSTEM',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('TC-OPS-05-N-06: Reintentar job inexistente lanza NotFoundError', async () => {
      await expect(
        jobService.retryJob(adminAccountId, schoolId, randomUUID(), {
          expectedVersion: 1,
          reason: 'Reintento de un job inexistente en la base de datos',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('TC-OPS-05-N-07: Motivo de reintento menor a 10 caracteres lanza ValidationError', async () => {
      const jobId = randomUUID();
      await pool.query(
        `INSERT INTO app.job_runs (id, school_id, job_name, kind, state, version)
         VALUES ($1, $2, 'FAILED_JOB', 'SYSTEM', 'FAILED', 1)`,
        [jobId, schoolId]
      );

      await expect(
        jobService.retryJob(adminAccountId, schoolId, jobId, {
          expectedVersion: 1,
          reason: 'Corto', // Menor a 10 caracteres
        })
      ).rejects.toThrow(ValidationError);
    });
  });
});
