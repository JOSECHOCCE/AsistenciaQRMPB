import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { ObservabilityService } from '../../src/server/operations/observability_service.js';
import {
  ValidationError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-NF-08: Observabilidad verificable (RNF-08, TC-RNF-08-P/N)', () => {
  let clock: ControlledTestClock;
  let service: ObservabilityService;

  let schoolId: string;
  let adminAccountId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-10-16T12:00:00.000Z'));
    service = new ObservabilityService(pool, clock);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República - Observabilidad', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuenta de administrador
    const accRes = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch
       ) VALUES ('LOCAL', $1, $1, 'Admin', 'Sistemas', TRUE, 1)
       RETURNING id`,
      [`admin-obs-${randomUUID().substring(0, 8)}@colegio.edu.pe`]
    );
    adminAccountId = accRes.rows[0].id;
  });

  afterEach(async () => {
    // Limpieza referencial
    await pool.query(`DELETE FROM app.accounts WHERE id = $1`, [adminAccountId]).catch(() => {});
    await pool.query(`DELETE FROM app.schools WHERE id = $1`, [schoolId]).catch(() => {});
  });

  describe('Escenarios Positivos (TC-RNF-08-P)', () => {
    it('TC-RNF-08-P-01: Operación fallida localizable por correlationId y eventos mínimos (TC-RNF-08-P)', async () => {
      const correlationId = randomUUID();

      // Registro de traza con 3 eventos mínimos entre capas
      const traceResult = await service.recordFailedOperationTrace({
        correlationId,
        schoolId,
        actorId: adminAccountId,
        operationName: 'GATE_SCAN_SUBMISSION',
        errorLayer: 'DATABASE',
        errorType: 'TRANSACTION_SERIALIZATION_FAILURE',
        errorMessage: 'could not serialize access due to concurrent update on gate_entries',
        occurredAt: '2026-10-16T12:05:00.000Z',
        steps: [
          {
            step: 'RECEIVE_HTTP_POST',
            layer: 'API',
            status: 'COMPLETED',
            timestamp: '2026-10-16T12:04:59.800Z',
            details: { endpoint: '/api/v3/gate/scans/confirm', method: 'POST' },
          },
          {
            step: 'BEGIN_TRANSACTION',
            layer: 'SERVICE',
            status: 'COMPLETED',
            timestamp: '2026-10-16T12:04:59.850Z',
          },
          {
            step: 'INSERT_GATE_ENTRY',
            layer: 'DATABASE',
            status: 'FAILED',
            timestamp: '2026-10-16T12:05:00.000Z',
            details: { sqlState: '40001' },
          },
        ],
      });

      expect(traceResult.auditEventId).toBeDefined();

      // Localización e investigación por correlationId
      const investigation = await service.investigateFailureByCorrelationId(schoolId, correlationId);

      expect(investigation.correlationId).toBe(correlationId);
      expect(investigation.operationName).toBe('GATE_SCAN_SUBMISSION');
      expect(investigation.rootCauseLayer).toBe('DATABASE');
      expect(investigation.associatedStepsCount).toBe(3);
      expect(investigation.isRecoverable).toBe(true);
      expect(investigation.errorMessage).toContain('could not serialize access');
    });

    it('TC-RNF-08-P-02: Investigación de causa raíz multi-capa identificando capa origen del error', async () => {
      const correlationId = randomUUID();

      await service.recordFailedOperationTrace({
        correlationId,
        schoolId,
        operationName: 'DAILY_SECTION_CLOSURE_JOB',
        errorLayer: 'JOB',
        errorType: 'FENCING_TOKEN_EXPIRED',
        errorMessage: 'Worker lease expired before closure commit completed',
        occurredAt: '2026-10-16T12:10:00.000Z',
        steps: [
          {
            step: 'CLAIM_SECTION_JOB',
            layer: 'JOB',
            status: 'COMPLETED',
            timestamp: '2026-10-16T12:09:00.000Z',
          },
          {
            step: 'CALCULATE_ATTENDANCE_SUMMARY',
            layer: 'SERVICE',
            status: 'COMPLETED',
            timestamp: '2026-10-16T12:09:45.000Z',
          },
          {
            step: 'COMMIT_SESSION_CLOSURE',
            layer: 'JOB',
            status: 'FAILED',
            timestamp: '2026-10-16T12:10:00.000Z',
          },
        ],
      });

      const inv = await service.investigateFailureByCorrelationId(schoolId, correlationId);
      expect(inv.rootCauseLayer).toBe('JOB');
      expect(inv.operationName).toBe('DAILY_SECTION_CLOSURE_JOB');
    });

    it('TC-RNF-08-P-03: Emisión conforme de alertas técnicas con métricas sin PII ni secretos', () => {
      const alert = service.emitTechnicalAlert({
        alertId: randomUUID(),
        schoolId,
        severity: 'WARN',
        category: 'POOL_SATURATION',
        message: 'Conexiones activas en pool pg alcanzaron el 85% de capacidad',
        metricsSnapshot: {
          activeConnections: 17,
          maxConnections: 20,
          waitingClients: 2,
        },
        emittedAt: '2026-10-16T12:15:00.000Z',
      });

      expect(alert.containsPii).toBe(false);
      expect(alert.containsSecrets).toBe(false);
      expect(alert.category).toBe('POOL_SATURATION');
    });

    it('TC-RNF-08-P-04: Reporte consolidado de observabilidad verificable RNF-08', () => {
      const report = service.buildObservabilityReport(schoolId);
      expect(report.meetsRnf08).toBe(true);
      expect(report.correlationTracingVerified).toBe(true);
      expect(report.piiFreeAlertsVerified).toBe(true);
      expect(report.crossLayerLocalizationVerified).toBe(true);
    });
  });

  describe('Escenarios Negativos e Invariantes Obligatorios (TC-RNF-08-N)', () => {
    it('TC-RNF-08-N-01: Invariante Obligatorio: Rechaza alertas técnicas que contengan nombres de alumnos', () => {
      expect(() =>
        service.emitTechnicalAlert({
          alertId: randomUUID(),
          schoolId,
          severity: 'ERROR',
          category: 'GATE_ANOMALY',
          message: 'Error procesando ingreso para el estudiante Carlos Medina', // ¡Expone nombre!
          metricsSnapshot: { errorCode: 500 },
          emittedAt: '2026-10-16T12:20:00.000Z',
        })
      ).toThrow(ValidationError);

      expect(() =>
        service.emitTechnicalAlert({
          alertId: randomUUID(),
          schoolId,
          severity: 'ERROR',
          category: 'GATE_ANOMALY',
          message: 'Error procesando ingreso para el estudiante Carlos Medina',
          metricsSnapshot: { errorCode: 500 },
          emittedAt: '2026-10-16T12:20:00.000Z',
        })
      ).toThrow(/no se permite exponer nombres de menores ni tokens en alertas o dashboards técnicos/i);
    });

    it('TC-RNF-08-N-02: Invariante Obligatorio: Rechaza alertas técnicas que contengan tokens o contraseñas', () => {
      expect(() =>
        service.emitTechnicalAlert({
          alertId: randomUUID(),
          schoolId,
          severity: 'CRITICAL',
          category: 'AUTH_FAILURE',
          message: 'Fallo al autenticar con token=secret-jwt-token-123456789', // ¡Expone token!
          metricsSnapshot: { attempts: 3 },
          emittedAt: '2026-10-16T12:25:00.000Z',
        })
      ).toThrow(ValidationError);
    });

    it('TC-RNF-08-N-03: Invariante Obligatorio: Rechaza métricas con campos de DNI o datos personales', () => {
      expect(() =>
        service.emitTechnicalAlert({
          alertId: randomUUID(),
          schoolId,
          severity: 'WARN',
          category: 'QUERY_LATENCY',
          message: 'Consulta demorada',
          metricsSnapshot: {
            latencyMs: 450,
            studentDni: '78945612', // ¡Campo PII no permitido en métrica!
          },
          emittedAt: '2026-10-16T12:30:00.000Z',
        })
      ).toThrow(ValidationError);

      expect(() =>
        service.emitTechnicalAlert({
          alertId: randomUUID(),
          schoolId,
          severity: 'WARN',
          category: 'QUERY_LATENCY',
          message: 'Consulta demorada',
          metricsSnapshot: {
            latencyMs: 450,
            studentDni: '78945612',
          },
          emittedAt: '2026-10-16T12:30:00.000Z',
        })
      ).toThrow(/métrica técnica contiene campo no permitido/i);
    });

    it('TC-RNF-08-N-04: Búsqueda de correlationId inexistente arroja NotFoundError', async () => {
      await expect(
        service.investigateFailureByCorrelationId(schoolId, randomUUID())
      ).rejects.toThrow(NotFoundError);
    });
  });
});
