import { Pool, PoolClient } from 'pg';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { Clock } from '../utils/clock.js';
import { Ack } from '../contracts/dtos/auth.js';
import { Operation, OperationStatus } from '../contracts/dtos/operation.js';
import {
  AppError,
  DependencyUnavailableError,
  ForbiddenError,
  IdempotencyMismatchError,
  NotFoundError,
  OperationInProgressError,
  ValidationError,
} from '../contracts/errors.js';

export interface ReserveOperationParams {
  actorId: string;
  operationName: string;
  idempotencyKey: string;
  requestHash: string;
  ttlSeconds?: number;
}

export type ReserveOperationResult =
  | { status: 'RESERVED' }
  | {
      status: 'REPLAY';
      httpStatus: number;
      resourceId: string | null;
      responseBody: unknown;
    };

export interface CompleteOperationParams {
  actorId: string;
  operationName: string;
  idempotencyKey: string;
  httpStatus: number;
  resourceId?: string | null;
  responseBody: unknown;
}

export interface FailOperationParams {
  actorId: string;
  operationName: string;
  idempotencyKey: string;
  httpStatus?: number;
  errorResponse?: unknown;
}

/**
 * Serializa de forma determinista cualquier objeto JSON ordenando sus claves.
 */
export function canonicalStringify(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return '[' + obj.map(canonicalStringify).join(',') + ']';
  }
  const keys = Object.keys(obj as Record<string, unknown>).sort();
  const pairs = keys.map(
    (k) => `${JSON.stringify(k)}:${canonicalStringify((obj as Record<string, unknown>)[k])}`
  );
  return '{' + pairs.join(',') + '}';
}

/**
 * Calcula el hash SHA-256 canónico para una solicitud.
 */
export function computeCanonicalRequestHash(data: unknown): string {
  const canonical = canonicalStringify(data);
  return createHash('sha256').update(canonical).digest('hex');
}

export class OperationService {
  constructor(
    private pool: Pool,
    private clock: Clock,
    private auth?: AuthService
  ) {}

  /**
   * Consulta una operación autenticada con sesión, verificando que el usuario sea el OWNER.
   */
  async getOperationForSession(
    sessionToken: string,
    operationKey: string,
    operationName: string
  ): Promise<Operation> {
    if (!this.auth) {
      throw new DependencyUnavailableError('AuthService no está configurado');
    }
    const session = await this.auth.getMe(sessionToken);
    if (session.mfaRequired && !session.mfaVerified) {
      throw new ForbiddenError('Requiere verificación de segundo factor (MFA) activa');
    }
    return this.getOperation(session.accountId, operationKey, operationName);
  }

  /**
   * Consulta una operación directamente para un actor (debe coincidir con actor_id en BD).
   */
  async getOperation(
    actorId: string,
    operationKey: string,
    operationName: string
  ): Promise<Operation> {
    const keyParsed = z.string().uuid().safeParse(operationKey);
    if (!keyParsed.success) {
      throw new ValidationError('operationKey debe ser un UUID válido');
    }
    const nameParsed = z.string().min(1).safeParse(operationName);
    if (!nameParsed.success) {
      throw new ValidationError('operationName es requerido');
    }

    try {
      const res = await this.pool.query(
        `SELECT id, actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body, expires_at
         FROM app.idempotency_records
         WHERE idempotency_key = $1 AND operation_name = $2`,
        [operationKey, operationName]
      );

      if (res.rows.length === 0) {
        throw new NotFoundError('No se encontró la operación solicitada');
      }

      const row = res.rows[0];

      // Verificar pertenencia (OWNER)
      if (row.actor_id !== actorId) {
        throw new ForbiddenError('No cuenta con autorización para consultar esta operación');
      }

      let status: OperationStatus = 'SUCCEEDED';
      if (row.state === 'PENDING') {
        status = 'PENDING';
      } else if (row.state === 'FAILED') {
        status = 'FAILED';
      } else if (row.state === 'COMPLETED' || row.state === 'SUCCEEDED') {
        status = 'SUCCEEDED';
      }

      let safeResult: Ack | null = null;
      if (status === 'SUCCEEDED') {
        if (row.response_body) {
          const body =
            typeof row.response_body === 'string'
              ? JSON.parse(row.response_body)
              : row.response_body;
          if (body && typeof body === 'object') {
            safeResult = {
              status: body.status === 'ACCEPTED' ? 'ACCEPTED' : 'OK',
              resourceId: row.resource_id ?? (body.resourceId || body.id || undefined),
              version: typeof body.version === 'number' ? body.version : undefined,
            };
          }
        } else if (row.resource_id) {
          safeResult = {
            status: 'OK',
            resourceId: row.resource_id,
          };
        }
      }

      return {
        operationKey: row.idempotency_key,
        operationName: row.operation_name,
        status,
        resourceId: row.resource_id ?? null,
        httpStatus: row.http_status ?? (status === 'SUCCEEDED' ? 200 : null),
        safeResult,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new DependencyUnavailableError('Error al consultar el registro de operación');
    }
  }

  /**
   * Paso 1 de orden transaccional (docs/12): Reservar clave idempotente.
   * Compara hash canónico; lanza IDEMPOTENCY_MISMATCH si difiere,
   * OPERATION_IN_PROGRESS si está PENDING, o devuelve el REPLAY guardado.
   */
  async reserveOperation(
    client: PoolClient | Pool,
    params: ReserveOperationParams
  ): Promise<ReserveOperationResult> {
    const { actorId, operationName, idempotencyKey, requestHash, ttlSeconds = 604800 } = params;

    // Verificar si ya existe
    const existingRes = await client.query(
      `SELECT id, actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body
       FROM app.idempotency_records
       WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3`,
      [actorId, operationName, idempotencyKey]
    );

    if (existingRes.rows.length > 0) {
      const existing = existingRes.rows[0];
      if (existing.request_hash !== requestHash) {
        throw new IdempotencyMismatchError(
          'La clave de idempotencia fue reutilizada con un cuerpo o parámetros diferentes.'
        );
      }
      if (existing.state === 'PENDING') {
        throw new OperationInProgressError(
          'La operación aún se encuentra en procesamiento. Reintente más tarde.'
        );
      }
      return {
        status: 'REPLAY',
        httpStatus: existing.http_status ?? 200,
        resourceId: existing.resource_id,
        responseBody:
          typeof existing.response_body === 'string'
            ? JSON.parse(existing.response_body)
            : existing.response_body,
      };
    }

    // Intentar insertar como PENDING
    const insertRes = await client.query(
      `INSERT INTO app.idempotency_records (
         actor_id, operation_name, idempotency_key, request_hash, state, expires_at
       ) VALUES ($1, $2, $3, $4, 'PENDING', NOW() + ($5 || ' seconds')::INTERVAL)
       ON CONFLICT (actor_id, operation_name, idempotency_key) DO NOTHING
       RETURNING id`,
      [actorId, operationName, idempotencyKey, requestHash, ttlSeconds]
    );

    if (insertRes.rows.length === 0) {
      // Conflicto de inserción por concurrencia: releer
      const raceRes = await client.query(
        `SELECT request_hash, state, http_status, resource_id, response_body
         FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3`,
        [actorId, operationName, idempotencyKey]
      );
      if (raceRes.rows.length > 0) {
        const row = raceRes.rows[0];
        if (row.request_hash !== requestHash) {
          throw new IdempotencyMismatchError();
        }
        if (row.state === 'PENDING') {
          throw new OperationInProgressError();
        }
        return {
          status: 'REPLAY',
          httpStatus: row.http_status ?? 200,
          resourceId: row.resource_id,
          responseBody:
            typeof row.response_body === 'string'
              ? JSON.parse(row.response_body)
              : row.response_body,
        };
      }
    }

    return { status: 'RESERVED' };
  }

  /**
   * Paso 5 de orden transaccional (docs/12): Finalizar la operación con éxito (SUCCEEDED).
   */
  async completeOperation(
    client: PoolClient | Pool,
    params: CompleteOperationParams
  ): Promise<void> {
    const { actorId, operationName, idempotencyKey, httpStatus, resourceId, responseBody } = params;
    await client.query(
      `UPDATE app.idempotency_records
       SET state = 'SUCCEEDED',
           http_status = $4,
           resource_id = $5,
           response_body = $6
       WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3`,
      [
        actorId,
        operationName,
        idempotencyKey,
        httpStatus,
        resourceId ?? null,
        JSON.stringify(responseBody),
      ]
    );
  }

  /**
   * Finalizar la operación en caso de fallo (FAILED).
   */
  async failOperation(
    client: PoolClient | Pool,
    params: FailOperationParams
  ): Promise<void> {
    const { actorId, operationName, idempotencyKey, httpStatus = 500, errorResponse } = params;
    await client.query(
      `UPDATE app.idempotency_records
       SET state = 'FAILED',
           http_status = $4,
           response_body = $5
       WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3`,
      [
        actorId,
        operationName,
        idempotencyKey,
        httpStatus,
        errorResponse ? JSON.stringify(errorResponse) : null,
      ]
    );
  }
}
