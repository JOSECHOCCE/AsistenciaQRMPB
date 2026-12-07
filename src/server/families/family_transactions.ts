import type { Pool, PoolClient } from 'pg';
import { ConflictError } from '../contracts/errors.js';

export interface FamilyIdempotencyContext {
  actorId: string;
  schoolId: string;
  operationName: string;
  idempotencyKey: string;
  requestHash: string;
  httpStatus: number;
  revalidateAccess?: (client: PoolClient) => Promise<void>;
}

export async function withFamilyTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
  transaction?: PoolClient
): Promise<T> {
  if (transaction) return work(transaction);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function runFamilyIdempotent<T>(
  pool: Pool,
  context: FamilyIdempotencyContext,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const { actorId, operationName, idempotencyKey, requestHash, httpStatus } = context;
  return withFamilyTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `family-key:${actorId}:${operationName}:${idempotencyKey}`,
    ]);
    const { rows } = await client.query(
      `SELECT request_hash, state, response_body FROM app.idempotency_records
       WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3 FOR UPDATE`,
      [actorId, operationName, idempotencyKey]
    );
    const previous = rows[0];
    if (previous) {
      if (previous.request_hash !== requestHash) {
        throw new ConflictError('La clave de idempotencia fue utilizada con otra solicitud.', 'IDEMPOTENCY_CONFLICT');
      }
      if (previous.state !== 'COMPLETED') {
        throw new ConflictError('La operación anterior aún no está confirmada.', 'OPERATION_IN_PROGRESS');
      }
      await context.revalidateAccess?.(client);
      return previous.response_body as T;
    }

    const result = await work(client);
    await context.revalidateAccess?.(client);
    const record = result && typeof result === 'object' ? result as Record<string, unknown> : undefined;
    const resourceId = record?.resourceId || record?.id || record?.guardianId || null;
    await client.query(
      `INSERT INTO app.idempotency_records (
         actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body
       ) VALUES ($1, $2, $3, $4, 'COMPLETED', $5, $6, $7)`,
      [actorId, operationName, idempotencyKey, requestHash, httpStatus, resourceId, JSON.stringify(result)]
    );
    return result;
  });
}
