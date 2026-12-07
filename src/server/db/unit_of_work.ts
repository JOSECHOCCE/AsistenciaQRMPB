import { Pool, PoolClient } from 'pg';

export interface AuditEventParams {
  schoolId?: string | null;
  actorId?: string | null;
  action: string;
  objectType: string;
  objectId?: string | null;
  correlationId?: string | null;
  reason?: string | null;
  details?: Record<string, unknown> | null;
}

export interface UnitOfWork {
  readonly client: PoolClient;
  emitAuditEvent(params: AuditEventParams): Promise<void>;
}

/**
 * Ejecuta una unidad de trabajo transaccional sobre PostgreSQL (docs/11, docs/12).
 * Invariante técnico fundamental:
 * - Cero llamadas de red externas dentro de la transacción.
 * - Registro de eventos de auditoría (append-only) dentro del mismo commit.
 * - Rollback garantizado e inmediato ante cualquier excepción.
 */
export async function runInTransaction<T>(
  pool: Pool,
  fn: (uow: UnitOfWork) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const uow: UnitOfWork = {
      client,
      async emitAuditEvent(params: AuditEventParams): Promise<void> {
        await client.query(
          `INSERT INTO app.audit_events (
            school_id,
            actor_id,
            action,
            object_type,
            object_id,
            correlation_id,
            reason,
            details
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            params.schoolId || null,
            params.actorId || null,
            params.action,
            params.objectType,
            params.objectId || null,
            params.correlationId || null,
            params.reason || null,
            params.details ? JSON.stringify(params.details) : '{}',
          ]
        );
      },
    };

    const result = await fn(uow);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
