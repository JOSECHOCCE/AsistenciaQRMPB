import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { SystemClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import {
  OperationService,
  computeCanonicalRequestHash,
} from '../../src/server/operations/operation_service.js';
import { OperationSchema } from '../../src/server/contracts/dtos/operation.js';
import {
  ForbiddenError,
  IdempotencyMismatchError,
  NotFoundError,
  OperationInProgressError,
  ValidationError,
} from '../../src/server/contracts/errors.js';

describe('T-OPS-02: Operaciones idempotentes inciertas (RF-OPS-02)', () => {
  const pool = getAppPool();
  const clock = new SystemClock();
  const secret = 'synthetic-ops02-test-signing-secret-key';
  const authService = new AuthService(pool, clock, secret);
  const operationService = new OperationService(pool, clock, authService);

  let ownerAccountId: string;
  let otherAccountId: string;
  let schoolId: string;

  beforeAll(async () => {
    schoolId = randomUUID();
    ownerAccountId = randomUUID();
    otherAccountId = randomUUID();

    await pool.query(`INSERT INTO app.schools (id, name) VALUES ($1, 'OPS-02 Test School')`, [
      schoolId,
    ]);

    for (const [id, email] of [
      [ownerAccountId, `${ownerAccountId}@ops02-test.example.test`],
      [otherAccountId, `${otherAccountId}@ops02-test.example.test`],
    ]) {
      await pool.query(
        `INSERT INTO app.accounts (id, auth_subject, email, given_names, family_names, password_hash)
         VALUES ($1, $2, $2, 'Synthetic', 'Account', $3)`,
        [id, email, authService.hashPassword('Ops02Password123!')]
      );
    }
  });

  describe('Hash canónico determinista', () => {
    it('produce el mismo hash sin importar el orden de las propiedades', () => {
      const obj1 = { b: 2, a: 1, nested: { y: 'test', x: 10 } };
      const obj2 = { a: 1, b: 2, nested: { x: 10, y: 'test' } };
      expect(computeCanonicalRequestHash(obj1)).toBe(computeCanonicalRequestHash(obj2));
    });

    it('produce hashes distintos si los valores cambian', () => {
      const obj1 = { a: 1, b: 2 };
      const obj2 = { a: 1, b: 3 };
      expect(computeCanonicalRequestHash(obj1)).not.toBe(computeCanonicalRequestHash(obj2));
    });
  });

  describe('TC-OPS-02-P: Ciclo de reserva, timeout y recuperación replay sin segunda escritura', () => {
    it('reserva clave, completa con éxito y recupera exactamente el recurso comprometido ante timeout', async () => {
      const idempotencyKey = randomUUID();
      const operationName = 'testBusinessAction';
      const payload = { sectionId: randomUUID(), date: '2026-10-14' };
      const requestHash = computeCanonicalRequestHash(payload);

      // 1. Reservar
      const reserveResult = await operationService.reserveOperation(pool, {
        actorId: ownerAccountId,
        operationName,
        idempotencyKey,
        requestHash,
      });
      expect(reserveResult.status).toBe('RESERVED');

      // Mientras está PENDING, un reintento debe fallar con OPERATION_IN_PROGRESS
      await expect(
        operationService.reserveOperation(pool, {
          actorId: ownerAccountId,
          operationName,
          idempotencyKey,
          requestHash,
        })
      ).rejects.toThrow(OperationInProgressError);

      // 2. Simular commit de negocio y guardado de resultado
      const resourceId = randomUUID();
      const safeResponse = { status: 'OK', resourceId, version: 1 };
      await operationService.completeOperation(pool, {
        actorId: ownerAccountId,
        operationName,
        idempotencyKey,
        httpStatus: 201,
        resourceId,
        responseBody: safeResponse,
      });

      // 3. Simular que el cliente sufrió timeout y consulta getOperation
      const op = await operationService.getOperation(ownerAccountId, idempotencyKey, operationName);
      expect(op.operationKey).toBe(idempotencyKey);
      expect(op.operationName).toBe(operationName);
      expect(op.status).toBe('SUCCEEDED');
      expect(op.resourceId).toBe(resourceId);
      expect(op.httpStatus).toBe(201);
      expect(op.safeResult).toEqual({
        status: 'OK',
        resourceId,
        version: 1,
      });

      // El resultado debe cumplir el esquema canónico OpenAPI
      expect(() => OperationSchema.parse(op)).not.toThrow();

      // 4. Replay del request original con misma clave y mismo payload: devuelve REPLAY sin segunda escritura
      const replay = await operationService.reserveOperation(pool, {
        actorId: ownerAccountId,
        operationName,
        idempotencyKey,
        requestHash,
      });
      expect(replay.status).toBe('REPLAY');
      if (replay.status === 'REPLAY') {
        expect(replay.httpStatus).toBe(201);
        expect(replay.resourceId).toBe(resourceId);
        expect(replay.responseBody).toEqual(safeResponse);
      }
    });
  });

  describe('TC-OPS-02-N: Conflicto ante misma clave con cuerpo diferente sin segunda escritura', () => {
    it('lanza IDEMPOTENCY_MISMATCH cuando se reutiliza la misma clave con payload distinto', async () => {
      const idempotencyKey = randomUUID();
      const operationName = 'confirmGateScan';
      const originalPayload = { previewId: randomUUID(), timestamp: '2026-10-14T08:00:00Z' };
      const originalHash = computeCanonicalRequestHash(originalPayload);

      await operationService.reserveOperation(pool, {
        actorId: ownerAccountId,
        operationName,
        idempotencyKey,
        requestHash: originalHash,
      });

      const resourceId = randomUUID();
      await operationService.completeOperation(pool, {
        actorId: ownerAccountId,
        operationName,
        idempotencyKey,
        httpStatus: 200,
        resourceId,
        responseBody: { status: 'OK', resourceId },
      });

      // Intento de reuso con diferente payload
      const alteredPayload = { previewId: randomUUID(), timestamp: '2026-10-14T08:05:00Z' };
      const alteredHash = computeCanonicalRequestHash(alteredPayload);

      await expect(
        operationService.reserveOperation(pool, {
          actorId: ownerAccountId,
          operationName,
          idempotencyKey,
          requestHash: alteredHash,
        })
      ).rejects.toThrow(IdempotencyMismatchError);

      // Verificar que el registro en BD permanece intacto con el recurso original
      const op = await operationService.getOperation(ownerAccountId, idempotencyKey, operationName);
      expect(op.resourceId).toBe(resourceId);
      expect(op.status).toBe('SUCCEEDED');
    });
  });

  describe('Seguridad y autorización por objeto (x-permission: OWNER)', () => {
    it('deniega la consulta con 403 Forbidden a usuarios que no son propietarios de la operación', async () => {
      const idempotencyKey = randomUUID();
      const operationName = 'privateStaffAction';
      const hash = computeCanonicalRequestHash({ secret: 'data' });

      await operationService.reserveOperation(pool, {
        actorId: ownerAccountId,
        operationName,
        idempotencyKey,
        requestHash: hash,
      });

      // El usuario dueño puede consultar
      const ownerQuery = await operationService.getOperation(
        ownerAccountId,
        idempotencyKey,
        operationName
      );
      expect(ownerQuery.status).toBe('PENDING');

      // Otro usuario autenticado recibe 403 FORBIDDEN
      await expect(
        operationService.getOperation(otherAccountId, idempotencyKey, operationName)
      ).rejects.toThrow(ForbiddenError);
    });

    it('devuelve 404 NOT_FOUND si la clave no existe', async () => {
      await expect(
        operationService.getOperation(ownerAccountId, randomUUID(), 'nonExistentOp')
      ).rejects.toThrow(NotFoundError);
    });

    it('devuelve 422 VALIDATION_ERROR si la clave no es un UUID válido', async () => {
      await expect(
        operationService.getOperation(ownerAccountId, 'not-a-uuid', 'someOp')
      ).rejects.toThrow(ValidationError);
    });

    it('devuelve 422 VALIDATION_ERROR si operationName está vacío', async () => {
      await expect(
        operationService.getOperation(ownerAccountId, randomUUID(), '')
      ).rejects.toThrow(ValidationError);
    });
  });

  describe('Concurrencia de reservación', () => {
    it('garantiza que exactamente una transacción reserva la clave entre solicitudes concurrentes', async () => {
      const idempotencyKey = randomUUID();
      const operationName = 'concurrentOperation';
      const hash = computeCanonicalRequestHash({ payload: 'concurrent' });

      const attempts = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          operationService.reserveOperation(pool, {
            actorId: ownerAccountId,
            operationName,
            idempotencyKey,
            requestHash: hash,
          })
        )
      );

      const fulfilled = attempts.filter((r) => r.status === 'fulfilled');
      const rejected = attempts.filter((r) => r.status === 'rejected');

      // Exactamente una debe haber obtenido RESERVED
      expect(fulfilled).toHaveLength(1);
      expect((fulfilled[0] as PromiseFulfilledResult<{ status: string }>).value.status).toBe(
        'RESERVED'
      );

      // Todas las demás deben haber sido rechazadas con OperationInProgressError (409)
      expect(rejected).toHaveLength(4);
      for (const rej of rejected) {
        expect((rej as PromiseRejectedResult).reason).toBeInstanceOf(OperationInProgressError);
      }
    });
  });
});
