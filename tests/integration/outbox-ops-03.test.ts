import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { OutboxService } from '../../src/server/operations/outbox_service.js';
import { DomainEvent } from '../../src/server/contracts/events.js';
import { ConflictError, ValidationError } from '../../src/server/contracts/errors.js';

describe('T-OPS-03: Outbox y consumidores internos (RF-OPS-03)', () => {
  const pool = getAppPool();
  const outboxService = new OutboxService(pool);

  let schoolId: string;

  beforeAll(async () => {
    schoolId = randomUUID();
    await pool.query(`INSERT INTO app.schools (id, name) VALUES ($1, 'OPS-03 Outbox School')`, [
      schoolId,
    ]);
  });

  function createSampleEvent(overrides: Partial<DomainEvent> = {}): DomainEvent {
    const studentId = randomUUID();
    return {
      eventId: randomUUID(),
      eventType: 'GateEntryConfirmed.v1',
      schemaVersion: 1,
      occurredAt: new Date().toISOString(),
      schoolId,
      aggregateType: 'GATE_ENTRY',
      aggregateId: randomUUID(),
      aggregateVersion: 1,
      correlationId: randomUUID(),
      payload: {
        studentId,
        schoolDay: '2026-10-14',
        context: 'GATE',
      },
      ...overrides,
    };
  }

  describe('Publicación atómica en Outbox y creación de entregas', () => {
    it('publica evento válido y crea entregas para los consumidores indicados', async () => {
      const event = createSampleEvent();
      await outboxService.publishEvent(pool, event, {
        targetConsumers: ['projector_attendance', 'stats_counter'],
      });

      const eventDb = await pool.query(
        `SELECT * FROM app.outbox_events WHERE event_id = $1`,
        [event.eventId]
      );
      expect(eventDb.rows).toHaveLength(1);
      expect(eventDb.rows[0].event_type).toBe('GateEntryConfirmed.v1');

      const deliveriesDb = await pool.query(
        `SELECT * FROM app.event_deliveries WHERE event_id = $1 ORDER BY consumer ASC`,
        [event.eventId]
      );
      expect(deliveriesDb.rows).toHaveLength(2);
      expect(deliveriesDb.rows[0].consumer).toBe('projector_attendance');
      expect(deliveriesDb.rows[0].state).toBe('PENDING');
      expect(deliveriesDb.rows[1].consumer).toBe('stats_counter');
      expect(deliveriesDb.rows[1].state).toBe('PENDING');
    });

    it('rechaza eventos con esquema o payload inválido sin insertarlos', async () => {
      const invalidEvent = createSampleEvent({
        schemaVersion: 2 as any, // Schema version debe ser 1 según contrato
      });

      await expect(outboxService.publishEvent(pool, invalidEvent)).rejects.toThrow(
        ValidationError
      );

      const check = await pool.query(`SELECT * FROM app.outbox_events WHERE event_id = $1`, [
        invalidEvent.eventId,
      ]);
      expect(check.rows).toHaveLength(0);
    });
  });

  describe('TC-OPS-03-P: Escenario Positivo — Deduplicación y proyección idempotente', () => {
    it('repetir consumidor actualiza una sola vez la proyección y confirma con DELIVERED', async () => {
      const event = createSampleEvent();
      const consumer = 'attendance_projection_worker';
      await outboxService.publishEvent(pool, event, { targetConsumers: [consumer] });

      // Simulación de proyección en memoria / base de datos con control de deduplicación
      const processedEvents = new Set<string>();
      let projectionApplyCount = 0;

      function applyEventToProjection(evId: string): void {
        if (processedEvents.has(evId)) {
          // Deduplicación detectada: no volver a incrementar o mutar la proyección
          return;
        }
        processedEvents.add(evId);
        projectionApplyCount++;
      }

      // Worker 1 reclama el evento
      const workerId = 'worker-p1';
      const claimed = await outboxService.claimDeliveries(pool, consumer, workerId, {
        limit: 1,
        leaseSeconds: 30,
      });

      expect(claimed).toHaveLength(1);
      const delivery = claimed[0];
      expect(delivery.eventId).toBe(event.eventId);
      expect(delivery.state).toBe('PROCESSING');
      expect(delivery.leaseOwner).toBe(workerId);
      expect(delivery.fencingToken).toBe(1);

      // Paso 1: Ejecutar handler
      applyEventToProjection(delivery.eventId);
      expect(projectionApplyCount).toBe(1);

      // Simular repetición (por ejemplo, reintento o ejecución duplicada antes de completar)
      applyEventToProjection(delivery.eventId);
      expect(projectionApplyCount).toBe(1); // La proyección se actualizó una sola vez

      // Paso 2: Confirmar entrega (Ack)
      await outboxService.acknowledgeDelivery(
        pool,
        delivery.id,
        workerId,
        delivery.fencingToken
      );

      const check = await pool.query(`SELECT * FROM app.event_deliveries WHERE id = $1`, [
        delivery.id,
      ]);
      expect(check.rows[0].state).toBe('DELIVERED');
      expect(check.rows[0].lease_owner).toBeNull();
      expect(check.rows[0].delivered_at).not.toBeNull();
    });
  });

  describe('TC-OPS-03-N: Escenario Negativo — Worker con lease vencido no confirma encima de nuevo propietario', () => {
    it('rechaza la confirmación de un worker cuyo lease expiró y fue tomado por otro con nuevo fencing_token', async () => {
      const event = createSampleEvent();
      const consumer = 'fencing_test_consumer';
      await outboxService.publishEvent(pool, event, { targetConsumers: [consumer] });

      // Worker 1 reclama con lease de 1 segundo
      const worker1 = 'worker-slow';
      const claimedW1 = await outboxService.claimDeliveries(pool, consumer, worker1, {
        limit: 1,
        leaseSeconds: 1,
      });
      expect(claimedW1).toHaveLength(1);
      const deliveryW1 = claimedW1[0];
      expect(deliveryW1.fencingToken).toBe(1);
      expect(deliveryW1.leaseOwner).toBe(worker1);

      // Forzar expiración del lease en BD simulando el paso del tiempo o retraso del worker
      await pool.query(
        `UPDATE app.event_deliveries
         SET lease_until = NOW() - INTERVAL '5 seconds'
         WHERE id = $1`,
        [deliveryW1.id]
      );

      // Worker 2 reclama la entrega vencida
      const worker2 = 'worker-fast';
      const claimedW2 = await outboxService.claimDeliveries(pool, consumer, worker2, {
        limit: 1,
        leaseSeconds: 30,
      });
      expect(claimedW2).toHaveLength(1);
      const deliveryW2 = claimedW2[0];
      expect(deliveryW2.id).toBe(deliveryW1.id);
      expect(deliveryW2.fencingToken).toBe(2); // Fencing token incrementado
      expect(deliveryW2.leaseOwner).toBe(worker2); // Nuevo propietario del lease

      // Worker 1 "despierta" e intenta confirmar con su lease vencido y token viejo (1)
      await expect(
        outboxService.acknowledgeDelivery(pool, deliveryW1.id, worker1, deliveryW1.fencingToken)
      ).rejects.toThrow(ConflictError);

      // Verificar que el estado no fue corrompido por Worker 1; sigue PROCESSING por Worker 2
      const checkMid = await pool.query(`SELECT * FROM app.event_deliveries WHERE id = $1`, [
        deliveryW1.id,
      ]);
      expect(checkMid.rows[0].state).toBe('PROCESSING');
      expect(checkMid.rows[0].lease_owner).toBe(worker2);
      expect(Number(checkMid.rows[0].fencing_token)).toBe(2);

      // Worker 2 confirma con éxito con su token vigente (2)
      await outboxService.acknowledgeDelivery(
        pool,
        deliveryW2.id,
        worker2,
        deliveryW2.fencingToken
      );

      const checkFinal = await pool.query(`SELECT * FROM app.event_deliveries WHERE id = $1`, [
        deliveryW1.id,
      ]);
      expect(checkFinal.rows[0].state).toBe('DELIVERED');
    });
  });

  describe('Reintentos con backoff y paso a DEAD_LETTER', () => {
    it('incrementa attempts, programa next_attempt con backoff y pasa a DEAD_LETTER al agotar max_attempts', async () => {
      const event = createSampleEvent();
      const consumer = 'retry_backoff_consumer';
      await outboxService.publishEvent(pool, event, { targetConsumers: [consumer] });

      const workerId = 'worker-retry';

      // Configurar max_attempts = 2 para la prueba
      await pool.query(
        `UPDATE app.event_deliveries SET max_attempts = 2 WHERE event_id = $1`,
        [event.eventId]
      );

      // Intento 1: falla
      const [attempt1] = await outboxService.claimDeliveries(pool, consumer, workerId);
      expect(attempt1.attempts).toBe(1);

      await outboxService.failDelivery(
        pool,
        attempt1.id,
        workerId,
        attempt1.fencingToken,
        'Primer fallo temporal de red'
      );

      const afterAttempt1 = await pool.query(
        `SELECT * FROM app.event_deliveries WHERE id = $1`,
        [attempt1.id]
      );
      expect(afterAttempt1.rows[0].state).toBe('PENDING');
      expect(afterAttempt1.rows[0].last_error).toBe('Primer fallo temporal de red');

      // Forzar que ya pasó el backoff para la prueba
      await pool.query(
        `UPDATE app.event_deliveries SET next_attempt = NOW() - INTERVAL '1 second' WHERE id = $1`,
        [attempt1.id]
      );

      // Intento 2: vuelve a fallar y alcanza max_attempts (2)
      const [attempt2] = await outboxService.claimDeliveries(pool, consumer, workerId);
      expect(attempt2.attempts).toBe(2);

      await outboxService.failDelivery(
        pool,
        attempt2.id,
        workerId,
        attempt2.fencingToken,
        'Segundo fallo fatal'
      );

      const afterAttempt2 = await pool.query(
        `SELECT * FROM app.event_deliveries WHERE id = $1`,
        [attempt2.id]
      );
      expect(afterAttempt2.rows[0].state).toBe('DEAD_LETTER');
      expect(afterAttempt2.rows[0].last_error).toBe('Segundo fallo fatal');
    });
  });

  describe('Concurrencia limpia con FOR UPDATE SKIP LOCKED', () => {
    it('distribuye eventos entre workers concurrentes sin duplicación de claims', async () => {
      const consumer = 'concurrent_batch_consumer';
      const events = Array.from({ length: 6 }, () => createSampleEvent());

      for (const ev of events) {
        await outboxService.publishEvent(pool, ev, { targetConsumers: [consumer] });
      }

      // 3 workers intentan reclamar simultáneamente lotes de 2
      const [w1Claims, w2Claims, w3Claims] = await Promise.all([
        outboxService.claimDeliveries(pool, consumer, 'worker-1', { limit: 2 }),
        outboxService.claimDeliveries(pool, consumer, 'worker-2', { limit: 2 }),
        outboxService.claimDeliveries(pool, consumer, 'worker-3', { limit: 2 }),
      ]);

      const allClaimedIds = [
        ...w1Claims.map((d) => d.id),
        ...w2Claims.map((d) => d.id),
        ...w3Claims.map((d) => d.id),
      ];

      // Exactamente 6 entregas reclamadas
      expect(allClaimedIds).toHaveLength(6);

      // Cero IDs duplicados entre los 3 workers
      const uniqueIds = new Set(allClaimedIds);
      expect(uniqueIds.size).toBe(6);
    });
  });
});
