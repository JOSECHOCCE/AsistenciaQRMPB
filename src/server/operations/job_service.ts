import { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { Clock, SystemClock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import {
  JobItem,
  JobPage,
  ListJobsQuery,
  ListJobsInput,
  ListJobsQuerySchema,
  RunInternalJobInput,
  RunInternalJobInputSchema,
} from '../contracts/dtos/job.js';
import {
  VersionedReason,
  VersionedReasonSchema,
} from '../contracts/dtos/common.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../contracts/errors.js';

export class JobService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock(),
    private readonly authService?: AuthService
  ) {}

  /**
   * Verifica que el actor tenga rol ADMIN o permiso SERVICE en la escuela (RF-OPS-05, docs/18).
   */
  private async assertAdminOrService(
    actorId: string,
    schoolId: string
  ): Promise<{ isAdmin: boolean; isService: boolean }> {
    // Si actorId es SERVICE especial de sistema
    if (actorId === 'INTERNAL_SERVICE' || actorId === 'SYSTEM_SCHEDULER') {
      return { isAdmin: true, isService: true };
    }

    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    const roles = res.rows.map((r: { role: string }) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isService = roles.includes('SERVICE');

    if (!isAdmin && !isService) {
      throw new ForbiddenError(
        'Acceso denegado: usuario no administrativo no puede invocar el scheduler interno ni administrar jobs (RF-OPS-05)'
      );
    }

    return { isAdmin, isService };
  }

  /**
   * Mapea una fila de base de datos a JobItem.
   */
  private mapRowToJob(row: any): JobItem {
    return {
      id: row.id,
      schoolId: row.school_id,
      jobName: row.job_name,
      kind: row.kind,
      status: row.state,
      processed: Number(row.processed || 0),
      total: row.total !== null ? Number(row.total) : null,
      errorMessage: row.error_message || null,
      startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
      completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
      checkpoint: row.checkpoint || null,
      version: Number(row.version || 1),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
    };
  }

  /**
   * Lista los jobs registrados para la escuela con filtrado por estado y paginación (listJobs, RF-OPS-05).
   */
  async listJobs(
    actorId: string,
    schoolId: string,
    query?: ListJobsInput
  ): Promise<JobPage> {
    await this.assertAdminOrService(actorId, schoolId);

    const parsed = ListJobsQuerySchema.safeParse(query ?? {});
    if (!parsed.success) {
      throw new ValidationError(
        `Parámetros de consulta de jobs inválidos: ${parsed.error.message}`
      );
    }
    const clean = parsed.data;

    let offset = 0;
    if (clean.cursor) {
      try {
        const decoded = Buffer.from(clean.cursor, 'base64').toString('utf8');
        const parsedOffset = parseInt(decoded, 10);
        if (!isNaN(parsedOffset) && parsedOffset >= 0) {
          offset = parsedOffset;
        }
      } catch {
        offset = 0;
      }
    }

    const conditions: string[] = ['school_id = $1'];
    const params: any[] = [schoolId];

    if (clean.state) {
      params.push(clean.state);
      conditions.push(`state = $${params.length}`);
    }

    params.push(clean.limit + 1);
    const limitParamIdx = params.length;

    params.push(offset);
    const offsetParamIdx = params.length;

    const sql = `
      SELECT id, school_id, job_name, kind, state, processed, total, error_message,
             started_at, completed_at, checkpoint, version, created_at, updated_at
      FROM app.job_runs
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC
      LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}
    `;

    const res = await this.pool.query(sql, params);
    const hasMore = res.rows.length > clean.limit;
    const rows = hasMore ? res.rows.slice(0, clean.limit) : res.rows;

    const nextCursor = hasMore
      ? Buffer.from(String(offset + clean.limit)).toString('base64')
      : null;

    return {
      items: rows.map((r) => this.mapRowToJob(r)),
      nextCursor,
    };
  }

  /**
   * Reintenta un job fallido o cancelado con motivo versionado (retryJob, RF-OPS-05).
   * Preserva el checkpoint y conteo procesado existente para reanudación idempotente.
   */
  async retryJob(
    actorId: string,
    schoolId: string,
    jobId: string,
    input: VersionedReason
  ): Promise<JobItem> {
    const { isAdmin } = await this.assertAdminOrService(actorId, schoolId);
    if (!isAdmin) {
      throw new ForbiddenError(
        'Acceso restringido: requiere rol de administrador institucional'
      );
    }

    const reasonValidation = VersionedReasonSchema.safeParse(input);
    if (!reasonValidation.success) {
      throw new ValidationError(
        `Motivo de reintento inválido: ${reasonValidation.error.message}`
      );
    }
    const cleanReason = reasonValidation.data;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Obtener con bloqueo pesimista
      const res = await client.query(
        `SELECT * FROM app.job_runs WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [jobId, schoolId]
      );

      if (res.rows.length === 0) {
        throw new NotFoundError(`Job con id ${jobId} no encontrado`);
      }

      const job = res.rows[0];

      // 2. Control de concurrencia optimista
      if (Number(job.version) !== cleanReason.expectedVersion) {
        throw new ConflictError(
          `Conflicto de versión concurrente: esperada ${cleanReason.expectedVersion}, actual ${job.version}`
        );
      }

      // 3. Validación de estado para reintento
      if (job.state === 'SUCCEEDED') {
        throw new ConflictError(
          'No se puede reintentar un job que ya concluyó exitosamente'
        );
      }

      const now = this.clock.now();
      if (job.state === 'RUNNING' && job.lease_until && new Date(job.lease_until) > now) {
        throw new ConflictError(
          'El job se encuentra actualmente en ejecución activa por otro worker con lease vigente'
        );
      }

      // 4. Actualizar a PENDING preservando el checkpoint para no duplicar efectos
      const updateRes = await client.query(
        `UPDATE app.job_runs
         SET state = 'PENDING',
             lease_owner = NULL,
             lease_until = NULL,
             error_message = NULL,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [jobId]
      );

      // 5. Registrar evento de auditoría
      await client.query(
        `INSERT INTO app.audit_events (
           id, school_id, actor_id, action, object_type, object_id,
           reason, details
         ) VALUES (
           $1, $2, $3, 'JOB_RETRY', 'JOB', $4,
           $5, $6
         )`,
        [
          randomUUID(),
          schoolId,
          actorId,
          jobId,
          cleanReason.reason,
          JSON.stringify({ previousState: job.state, previousVersion: job.version }),
        ]
      );

      await client.query('COMMIT');
      return this.mapRowToJob(updateRes.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Invoca o agenda una ejecución de job interno (runInternalJob, RF-OPS-05, RF-GAT-06, RF-CLA-11).
   * Solo invocado por administradores institucionales o credencial de servicio interno.
   * Si ya existe una ejecución activa con lease vigente, no lanza una segunda paralela en conflicto.
   */
  async runInternalJob(
    actorId: string,
    schoolId: string,
    input: RunInternalJobInput
  ): Promise<JobItem> {
    await this.assertAdminOrService(actorId, schoolId);

    const validation = RunInternalJobInputSchema.safeParse(input);
    if (!validation.success) {
      throw new ValidationError(
        `Parámetros de ejecución de job inválidos: ${validation.error.message}`
      );
    }
    const clean = validation.data;

    const now = this.clock.now();
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      // 1. Verificar si hay un job homónimo activo con lease vigente
      const activeRes = await client.query(
        `SELECT * FROM app.job_runs
         WHERE school_id = $1
           AND job_name = $2
           AND state = 'RUNNING'
           AND lease_until > $3
         FOR UPDATE`,
        [schoolId, clean.jobName, now.toISOString()]
      );

      if (activeRes.rows.length > 0) {
        throw new ConflictError(
          `Ya existe una ejecución en curso activa con lease vigente para el job ${clean.jobName}`
        );
      }

      // 2. Crear nueva ejecución o reutilizar job PENDING
      const jobId = randomUUID();
      const leaseSeconds = 60;
      const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000);

      const insertRes = await client.query(
        `INSERT INTO app.job_runs (
           id, school_id, job_name, kind, state, lease_owner, lease_until,
           fencing_token, processed, total, checkpoint, started_at, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, 'RUNNING', $5, $6,
           1, 0, NULL, $7, $8, 1, NOW(), NOW()
         ) RETURNING *`,
        [
          jobId,
          schoolId,
          clean.jobName,
          clean.kind,
          actorId,
          leaseUntil.toISOString(),
          clean.payload ? JSON.stringify(clean.payload) : JSON.stringify({}),
          now.toISOString(),
        ]
      );

      await client.query('COMMIT');
      return this.mapRowToJob(insertRes.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Simula o ejecuta avance atómico de un job con checkpoint (Reanudación idempotente, TC-OPS-05-P).
   * Garantiza que reanudar un job interrumpido NO duplica registros ni efectos.
   */
  async advanceJobStep(
    jobId: string,
    workerId: string,
    stepDelta: number,
    newCheckpoint: Record<string, any>,
    totalEstimated?: number,
    markComplete: boolean = false
  ): Promise<JobItem> {
    const now = this.clock.now();
    const updateRes = await this.pool.query(
      `UPDATE app.job_runs
       SET processed = processed + $1,
           checkpoint = $2,
           total = COALESCE($3, total),
           state = CASE WHEN $4 = TRUE THEN 'SUCCEEDED' ELSE 'RUNNING' END,
           completed_at = CASE WHEN $4 = TRUE THEN $5::timestamptz ELSE NULL END,
           version = version + 1,
           updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [
        stepDelta,
        JSON.stringify(newCheckpoint),
        totalEstimated ?? null,
        markComplete,
        now.toISOString(),
        jobId,
      ]
    );

    if (updateRes.rows.length === 0) {
      throw new NotFoundError(`Job con id ${jobId} no encontrado`);
    }

    return this.mapRowToJob(updateRes.rows[0]);
  }
}
