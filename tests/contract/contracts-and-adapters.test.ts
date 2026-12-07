import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  GateConfirmInputSchema,
  CloseInputSchema,
  GuardianPatchSchema,
} from '../../src/server/contracts/dtos/index.js';
import {
  validateDomainEvent,
  DomainEventSchema,
} from '../../src/server/contracts/events.js';
import {
  AppError,
  ValidationError,
  ConflictError,
  OptimisticLockError,
  formatErrorResponse,
} from '../../src/server/contracts/errors.js';
import {
  generateCorrelationId,
  isValidCorrelationId,
  resolveCorrelationId,
  HEADER_CORRELATION_ID,
} from '../../src/server/contracts/correlation.js';
import { runInTransaction } from '../../src/server/db/unit_of_work.js';
import { getAppPool } from '../../src/server/db/pool.js';

describe('T-FND-04: Contratos, Adaptadores y Validación de Esquemas', () => {
  const rootDir = process.cwd();

  describe('1. Integridad de archivos de contrato canónicos', () => {
    it('debe existir openapi.yaml con versión 3.1.1 y estructura básica', () => {
      const openapiPath = path.join(rootDir, 'contracts', 'openapi.yaml');
      expect(fs.existsSync(openapiPath)).toBe(true);
      const content = fs.readFileSync(openapiPath, 'utf8');
      expect(content.startsWith('openapi: 3.1.1')).toBe(true);
      expect(content.includes('paths:')).toBe(true);
      expect(content.includes('components:')).toBe(true);
    });

    it('debe existir y ser JSON válido eventos.schema.json con schemaVersion 1', () => {
      const eventosPath = path.join(rootDir, 'contracts', 'eventos.schema.json');
      expect(fs.existsSync(eventosPath)).toBe(true);
      const schema = JSON.parse(fs.readFileSync(eventosPath, 'utf8'));
      expect(schema.$id).toBe('urn:asistencia-escolar:v3:events');
      expect(schema.properties.schemaVersion.const).toBe(1);
      expect(schema.properties.eventType.enum).toContain('GateEntryConfirmed.v1');
      expect(schema.properties.eventType.enum).toContain('ClassroomSessionClosed.v1');
    });

    it('debe existir y ser JSON válido operaciones.json conteniendo todas las operaciones clave', () => {
      const opsPath = path.join(rootDir, 'contracts', 'operaciones.json');
      expect(fs.existsSync(opsPath)).toBe(true);
      const ops = JSON.parse(fs.readFileSync(opsPath, 'utf8'));
      expect(Array.isArray(ops)).toBe(true);
      const opIds = ops.map((o: { id: string }) => o.id);
      expect(opIds).toContain('login');
      expect(opIds).toContain('confirmGate');
      expect(opIds).toContain('confirmClass');
      expect(opIds).toContain('closeClassSession');
    });
  });

  describe('2. Verificación de vectores de prueba oficiales (contracts/ejemplos_validacion.json)', () => {
    const vectorsPath = path.join(rootDir, 'contracts', 'ejemplos_validacion.json');
    const vectors: Array<{
      id: string;
      kind: 'api' | 'event';
      schema: string | null;
      valid: boolean;
      payload: unknown;
    }> = JSON.parse(fs.readFileSync(vectorsPath, 'utf8'));

    // Agrupar por ID
    for (const vector of vectors) {
      it(`vector ${vector.id} (${vector.kind} - ${vector.schema ?? 'Event'}): debe resultar ${vector.valid ? 'VÁLIDO' : 'INVÁLIDO'}`, () => {
        let isValid = false;

        if (vector.kind === 'api') {
          if (vector.schema === 'GateConfirmInput') {
            const res = GateConfirmInputSchema.safeParse(vector.payload);
            isValid = res.success;
          } else if (vector.schema === 'CloseInput') {
            const res = CloseInputSchema.safeParse(vector.payload);
            isValid = res.success;
          } else if (vector.schema === 'GuardianPatch') {
            const res = GuardianPatchSchema.safeParse(vector.payload);
            isValid = res.success;
          } else {
            throw new Error(`Esquema API no reconocido en prueba: ${vector.schema}`);
          }
        } else if (vector.kind === 'event') {
          const res = validateDomainEvent(vector.payload);
          isValid = res.valid;
        }

        expect(isValid).toBe(vector.valid);
      });
    }
  });

  describe('3. Formateo canónico y seguro de errores (docs/13)', () => {
    it('debe producir estructura canónica { error: { code, message, correlationId, retryable, details } }', () => {
      const correlationId = generateCorrelationId();
      const err = new ValidationError('Payload inválido', [
        { field: 'previewId', issue: 'Debe ser UUID v4' },
      ]);

      const formatted = formatErrorResponse(err, correlationId);

      expect(formatted).toEqual({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Payload inválido',
          correlationId,
          retryable: false,
          details: [{ field: 'previewId', issue: 'Debe ser UUID v4' }],
        },
      });
    });

    it('debe enmascarar errores internos/SQL y no filtrar detalles técnicos ni datos sensibles', () => {
      const correlationId = generateCorrelationId();
      const sqlError = new Error('syntax error at or near "SELECT" in table accounts WHERE id = 123');

      const formatted = formatErrorResponse(sqlError, correlationId);

      expect(formatted.error.code).toBe('INTERNAL_ERROR');
      expect(formatted.error.message).toBe('Ocurrió un error interno procesando la solicitud.');
      expect(formatted.error.correlationId).toBe(correlationId);
      expect(formatted.error.retryable).toBe(false);
      expect(formatted.error.details).toBeUndefined();
      // No contiene texto de SQL ni IDs
      expect(JSON.stringify(formatted)).not.toContain('SELECT');
      expect(JSON.stringify(formatted)).not.toContain('accounts');
    });

    it('debe soportar OptimisticLockError con código canónico VERSION_CONFLICT', () => {
      const correlationId = generateCorrelationId();
      const conflict = new OptimisticLockError('El registro fue modificado por otro usuario');

      const formatted = formatErrorResponse(conflict, correlationId);
      expect(formatted.error.code).toBe('VERSION_CONFLICT');
      expect(formatted.error.retryable).toBe(false);
    });
  });

  describe('4. Correlation ID y cabeceras', () => {
    it('debe generar UUID v4 válido y validar formato', () => {
      const id = generateCorrelationId();
      expect(isValidCorrelationId(id)).toBe(true);
      expect(isValidCorrelationId('invalido-123')).toBe(false);
    });

    it('debe reutilizar X-Correlation-ID si viene en cabecera válida o generar uno nuevo si falta o es inválido', () => {
      const customId = '00000000-0000-4000-8000-000000000099';
      expect(resolveCorrelationId(customId)).toBe(customId);
      const generated = resolveCorrelationId('no-valido');
      expect(isValidCorrelationId(generated)).toBe(true);
      expect(generated).not.toBe('no-valido');
    });
  });

  describe('5. Unidad de Trabajo (UnitOfWork) transaccional', () => {
    it('debe ejecutar operaciones dentro de una transacción y confirmar el resultado', async () => {
      const pool = getAppPool();
      const result = await runInTransaction(pool, async (uow) => {
        const queryRes = await uow.client.query('SELECT 1 as test_val');
        return queryRes.rows[0].test_val;
      });

      expect(result).toBe(1);
    });

    it('debe hacer rollback automático si ocurre una excepción y no persistir datos parciales', async () => {
      const pool = getAppPool();
      const testName = `Escuela Fallida ${Date.now()}`;

      await expect(
        runInTransaction(pool, async (uow) => {
          await uow.client.query(
            `INSERT INTO app.schools (name) VALUES ($1)`,
            [testName]
          );
          throw new Error('Fallo simulado para forzar rollback');
        })
      ).rejects.toThrow('Fallo simulado para forzar rollback');

      // Verificar que NO se persistió
      const checkRes = await pool.query(
        `SELECT COUNT(*) as count FROM app.schools WHERE name = $1`,
        [testName]
      );
      expect(Number(checkRes.rows[0].count)).toBe(0);
    });

    it('debe registrar eventos de auditoría append-only dentro del mismo commit transaccional', async () => {
      const pool = getAppPool();
      const auditAction = `TEST_AUDIT_${Date.now()}`;

      await runInTransaction(pool, async (uow) => {
        await uow.emitAuditEvent({
          schoolId: null,
          actorId: null,
          action: auditAction,
          objectType: 'FOUNDATION',
          objectId: null,
          reason: 'Verificación de contrato T-FND-04',
          details: { reason: 'T-FND-04 UnitOfWork contract verification' },
        });
      });

      // Verificar que el evento se persistió
      const checkRes = await pool.query(
        `SELECT action, details FROM app.audit_events WHERE action = $1`,
        [auditAction]
      );
      expect(checkRes.rows.length).toBe(1);
      expect(checkRes.rows[0].action).toBe(auditAction);
    });
  });
});
