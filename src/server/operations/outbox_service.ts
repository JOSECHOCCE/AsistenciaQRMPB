import { Pool, PoolClient } from 'pg';
import { DomainEvent, validateDomainEvent } from '../contracts/events.js';
import { EventDelivery } from '../contracts/dtos/outbox.js';
import { ConflictError, ValidationError } from '../contracts/errors.js';

export interface PublishEventOptions {
  targetConsumers?: string[];
}

export interface ClaimOptions {
  limit?: number;
  leaseSeconds?: number;
}

export class OutboxService {
  constructor(private pool: Pool) {}

  /**
   * Publica un evento de dominio en app.outbox_events dentro de la transacción actual.
   * Crea las entregas (app.event_deliveries) para los consumidores destino de forma atómica.
   */
  async publishEvent(
    client: PoolClient | Pool,
    event: DomainEvent,
    options: PublishEventOptions = {}
  ): Promise<void> {
    const validation = validateDomainEvent(event);
    if (!validation.valid) {
      throw new ValidationError(
        'Evento de dominio inválido: ' + JSON.stringify(validation.errors)
      );
    }

    const { targetConsumers = ['internal_sync'] } = options;

    // 1. Insertar evento en outbox_events
    await client.query(
      `INSERT INTO app.outbox_events (
         event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        event.eventId,
        event.eventType,
        event.schemaVersion,
        event.schoolId,
        event.aggregateType,
        event.aggregateId,
        event.aggregateVersion,
        event.correlationId,
        JSON.stringify(event.payload),
        event.occurredAt,
      ]
    );

    // 2. Crear entregas para los consumidores registrados
    for (const consumer of targetConsumers) {
      await client.query(
        `INSERT INTO app.event_deliveries (
           event_id, consumer, state, next_attempt
         ) VALUES ($1, $2, 'PENDING', NOW())
         ON CONFLICT (event_id, consumer) DO NOTHING`,
        [event.eventId, consumer]
      );
    }
  }

  /**
   * Reclamo atómico (claim) con lease y fencing token (Paso 1 de RF-OPS-03).
   * Utiliza FOR UPDATE SKIP LOCKED para concurrencia limpia entre múltiples workers.
   */
  async claimDeliveries(
    clientOrPool: PoolClient | Pool,
    consumer: string,
    workerId: string,
    options: ClaimOptions = {}
  ): Promise<EventDelivery[]> {
    const { limit = 10, leaseSeconds = 30 } = options;

    const res = await clientOrPool.query(
      `WITH candidates AS (
         SELECT id
         FROM app.event_deliveries
         WHERE consumer = $1
           AND (
             state = 'PENDING'
             OR (state = 'PROCESSING' AND lease_until < NOW())
           )
           AND next_attempt <= NOW()
         ORDER BY created_at ASC
         LIMIT $2
         FOR UPDATE SKIP LOCKED
       )
       UPDATE app.event_deliveries ed
       SET state = 'PROCESSING',
           lease_owner = $3,
           lease_until = NOW() + ($4 || ' seconds')::INTERVAL,
           fencing_token = ed.fencing_token + 1,
           attempts = ed.attempts + 1,
           updated_at = NOW()
       FROM candidates c
       WHERE ed.id = c.id
       RETURNING ed.id, ed.event_id, ed.consumer, ed.state, ed.attempts, ed.max_attempts,
                 ed.lease_owner, ed.lease_until, ed.fencing_token, ed.last_error, ed.next_attempt,
                 ed.delivered_at, ed.created_at, ed.updated_at,
                 (SELECT row_to_json(oe) FROM app.outbox_events oe WHERE oe.event_id = ed.event_id) AS event_data`,
      [consumer, limit, workerId, leaseSeconds]
    );

    return res.rows.map((row) => ({
      id: row.id,
      eventId: row.event_id,
      consumer: row.consumer,
      state: row.state,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      leaseOwner: row.lease_owner,
      leaseUntil: row.lease_until ? new Date(row.lease_until).toISOString() : null,
      fencingToken: Number(row.fencing_token),
      lastError: row.last_error,
      nextAttempt: new Date(row.next_attempt).toISOString(),
      deliveredAt: row.delivered_at ? new Date(row.delivered_at).toISOString() : null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      eventData: row.event_data,
    }));
  }

  /**
   * Confirmación condicional del propietario (Ack).
   * Si el lease venció o fencing_token cambió, rechaza la confirmación (TC-OPS-03-N).
   */
  async acknowledgeDelivery(
    clientOrPool: PoolClient | Pool,
    deliveryId: string,
    workerId: string,
    fencingToken: number
  ): Promise<void> {
    const res = await clientOrPool.query(
      `UPDATE app.event_deliveries
       SET state = 'DELIVERED',
           delivered_at = NOW(),
           lease_owner = NULL,
           lease_until = NULL,
           updated_at = NOW()
       WHERE id = $1
         AND lease_owner = $2
         AND fencing_token = $3
         AND lease_until >= NOW()
       RETURNING id`,
      [deliveryId, workerId, fencingToken]
    );

    if (res.rows.length === 0) {
      throw new ConflictError(
        'El lease ha expirado o fue transferido a otro worker. No se puede confirmar.',
        'LEASE_LOST'
      );
    }
  }

  /**
   * Registro de fallo con backoff exponencial o pase a DEAD_LETTER tras agotar intentos.
   */
  async failDelivery(
    clientOrPool: PoolClient | Pool,
    deliveryId: string,
    workerId: string,
    fencingToken: number,
    errorMessage: string
  ): Promise<void> {
    const res = await clientOrPool.query(
      `UPDATE app.event_deliveries
       SET state = CASE WHEN attempts >= max_attempts THEN 'DEAD_LETTER' ELSE 'PENDING' END,
           lease_owner = NULL,
           lease_until = NULL,
           next_attempt = NOW() + (POWER(2, LEAST(attempts, 10)) || ' seconds')::INTERVAL,
           last_error = $4,
           updated_at = NOW()
       WHERE id = $1
         AND lease_owner = $2
         AND fencing_token = $3
       RETURNING id, state`,
      [deliveryId, workerId, fencingToken, errorMessage]
    );

    if (res.rows.length === 0) {
      throw new ConflictError(
        'El lease ha expirado o fue transferido a otro worker. No se puede registrar fallo.',
        'LEASE_LOST'
      );
    }
  }

  /**
   * Renovación de lease para procesamiento que requiere tiempo adicional.
   */
  async renewLease(
    clientOrPool: PoolClient | Pool,
    deliveryId: string,
    workerId: string,
    fencingToken: number,
    additionalSeconds = 30
  ): Promise<void> {
    const res = await clientOrPool.query(
      `UPDATE app.event_deliveries
       SET lease_until = NOW() + ($4 || ' seconds')::INTERVAL,
           updated_at = NOW()
       WHERE id = $1
         AND lease_owner = $2
         AND fencing_token = $3
         AND lease_until >= NOW()
       RETURNING id`,
      [deliveryId, workerId, fencingToken, additionalSeconds]
    );

    if (res.rows.length === 0) {
      throw new ConflictError(
        'El lease ha expirado o fue transferido a otro worker. No se puede renovar.',
        'LEASE_LOST'
      );
    }
  }
}
