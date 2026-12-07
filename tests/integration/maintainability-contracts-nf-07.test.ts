import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { MaintainabilityService } from '../../src/server/operations/maintainability_service.js';
import {
  ValidationError,
  ConflictError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-NF-07: Mantenibilidad y contratos (RNF-07, TC-RNF-07-P/N)', () => {
  let clock: ControlledTestClock;
  let service: MaintainabilityService;

  let schoolId: string;
  let adminAccountId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-10-16T12:00:00.000Z'));
    service = new MaintainabilityService(pool, clock);

    // 1. Escuela base con version = 1
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status, version)
       VALUES ('Colegio República - Mantenibilidad', 'America/Lima', 'ACTIVE', 1)
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuenta de administrador
    const accRes = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch
       ) VALUES ('LOCAL', $1, $1, 'Admin', 'Mantenibilidad', TRUE, 1)
       RETURNING id`,
      [`admin-maint-${randomUUID().substring(0, 8)}@colegio.edu.pe`]
    );
    adminAccountId = accRes.rows[0].id;
  });

  afterEach(async () => {
    // Limpieza referencial protegida (audit_events es append-only en asistencia_app)
    await pool.query(`DELETE FROM app.accounts WHERE id = $1`, [adminAccountId]).catch(() => {});
    await pool.query(`DELETE FROM app.schools WHERE id = $1`, [schoolId]).catch(() => {});
  });

  describe('Escenarios Positivos (TC-RNF-07-P)', () => {
    it('TC-RNF-07-P-01: Cambio de regla identifica tareas, consumidores y pruebas afectados (TC-RNF-07-P)', () => {
      // Análisis de impacto para RN-01 (Puerta y aula independientes)
      const impactRN01 = service.analyzeRuleChangeImpact('RN-01', {
        changeType: 'BREAKING',
        requiresSchemaChange: true,
      });

      expect(impactRN01.ruleId).toBe('RN-01');
      expect(impactRN01.impactLevel).toBe('BREAKING');
      expect(impactRN01.requiresMigration).toBe(true);
      expect(impactRN01.affectedTasks).toContain('T-GAT-01');
      expect(impactRN01.affectedTasks).toContain('T-CLA-01');
      expect(impactRN01.affectedConsumers).toContain('GateScanPwa');
      expect(impactRN01.affectedTests).toContain('gate-attendance.test.ts');

      // Análisis de impacto para RN-05 (Preview y confirmación QR)
      const impactRN05 = service.analyzeRuleChangeImpact('RN-05', {
        changeType: 'NON_BREAKING',
        requiresStitchReview: true,
      });

      expect(impactRN05.ruleId).toBe('RN-05');
      expect(impactRN05.impactLevel).toBe('HIGH');
      expect(impactRN05.requiresStitchReview).toBe(true);
      expect(impactRN05.affectedTasks).toContain('T-GAT-04');
      expect(impactRN05.affectedConsumers).toContain('GateScanPreviewUI');
    });

    it('TC-RNF-07-P-02: Paridad estricta entre contratos API y especificaciones UI (cero discrepancias)', () => {
      const apiContract = {
        contractName: 'GateScanConfirmation',
        validationRules: {
          qrTokenFormat: 'AES_GCM_ENCRYPTED_STRING',
          ttlSecondsMax: 30,
          arrivalMode: 'AT_ARRIVAL',
          requiredFields: ['token', 'deviceId', 'scanContextId'],
        },
      };

      const uiContract = {
        contractName: 'GateScanConfirmation',
        validationRules: {
          qrTokenFormat: 'AES_GCM_ENCRYPTED_STRING',
          ttlSecondsMax: 30,
          arrivalMode: 'AT_ARRIVAL',
          requiredFields: ['token', 'deviceId', 'scanContextId'],
        },
      };

      const parity = service.assertContractUiApiParity(apiContract, uiContract);
      expect(parity.isParityMaintained).toBe(true);
      expect(parity.discrepancies).toHaveLength(0);
    });

    it('TC-RNF-07-P-03: Edición de producción con control de concurrencia (OCC) y registro inmutable de auditoría', async () => {
      const changeResult = await service.executeProductionChange({
        environment: 'PRODUCTION',
        schoolId,
        targetEntity: 'SCHOOL',
        entityId: schoolId,
        expectedVersion: 1, // Versión actual en base de datos
        changedBy: adminAccountId,
        changeReason: 'Actualización formal de configuración de huso horario institucional a America/Lima',
        changes: { timezone: 'America/Lima' },
      });

      expect(changeResult.status).toBe('APPLIED');
      expect(changeResult.previousVersion).toBe(1);
      expect(changeResult.newVersion).toBe(2);
      expect(changeResult.auditEventRecorded).toBe(true);

      // Verificar que la versión en la tabla real app.schools se incrementó a 2
      const schoolCheck = await pool.query(`SELECT version FROM app.schools WHERE id = $1`, [schoolId]);
      expect(Number(schoolCheck.rows[0].version)).toBe(2);

      // Verificar que se registró el evento inmutable en app.audit_events
      const auditCheck = await pool.query(
        `SELECT action, reason, object_type, object_id FROM app.audit_events WHERE school_id = $1`,
        [schoolId]
      );
      expect(auditCheck.rows.length).toBeGreaterThan(0);
      expect(auditCheck.rows[0].action).toBe('PRODUCTION_CHANGE_APPLIED');
      expect(auditCheck.rows[0].reason).toContain('Actualización formal de configuración');
    });

    it('TC-RNF-07-P-04: Reporte consolidado de mantenibilidad y contratos RNF-07', () => {
      const report = service.buildMaintainabilityReport(schoolId);
      expect(report.meetsRnf07).toBe(true);
      expect(report.totalTrackedRules).toBe(6);
      expect(report.contractsInParityCount).toBeGreaterThan(0);
      expect(report.ruleCatalogVersion).toBe('3.0.0');
    });
  });

  describe('Escenarios Negativos e Invariantes Obligatorios (TC-RNF-07-N)', () => {
    it('TC-RNF-07-N-01: Invariante Obligatorio: Rechaza reglas de negocio divergentes entre UI y API', () => {
      // Discrepancia intencional: API exige 'AES_GCM_ENCRYPTED_STRING' pero UI envía 'RAW_HEX'
      const apiContract = {
        contractName: 'GateScanConfirmation',
        validationRules: {
          qrTokenFormat: 'AES_GCM_ENCRYPTED_STRING',
          ttlSecondsMax: 30,
        },
      };

      const uiContract = {
        contractName: 'GateScanConfirmation',
        validationRules: {
          qrTokenFormat: 'RAW_HEX', // ¡Divergencia de regla!
          ttlSecondsMax: 30,
        },
      };

      expect(() =>
        service.assertContractUiApiParity(apiContract, uiContract)
      ).toThrow(ValidationError);

      expect(() =>
        service.assertContractUiApiParity(apiContract, uiContract)
      ).toThrow(/no se permiten reglas de negocio divergentes entre UI y API/i);
    });

    it('TC-RNF-07-N-02: Invariante Obligatorio: Rechaza edición en producción sin motivo de cambio o con motivo insuficiente (<10 chars)', async () => {
      await expect(
        service.executeProductionChange({
          environment: 'PRODUCTION',
          schoolId,
          targetEntity: 'SCHOOL',
          entityId: schoolId,
          expectedVersion: 1,
          changedBy: adminAccountId,
          changeReason: 'Fix', // Menor a 10 caracteres
          changes: { name: 'Colegio Modificado' },
        })
      ).rejects.toThrow(ValidationError);
    });

    it('TC-RNF-07-N-03: Invariante Obligatorio: Rechaza edición en producción con versión desactualizada (conflicto OCC)', async () => {
      // Intento de aplicar cambio enviando expectedVersion = 99 cuando la versión real es 1
      await expect(
        service.executeProductionChange({
          environment: 'PRODUCTION',
          schoolId,
          targetEntity: 'SCHOOL',
          entityId: schoolId,
          expectedVersion: 99, // Desactualizado
          changedBy: adminAccountId,
          changeReason: 'Actualización con versión desactualizada',
          changes: { name: 'Colegio Conflicto' },
        })
      ).rejects.toThrow(ConflictError);

      await expect(
        service.executeProductionChange({
          environment: 'PRODUCTION',
          schoolId,
          targetEntity: 'SCHOOL',
          entityId: schoolId,
          expectedVersion: 99,
          changedBy: adminAccountId,
          changeReason: 'Actualización con versión desactualizada',
          changes: { name: 'Colegio Conflicto' },
        })
      ).rejects.toThrow(/Conflicto de versiones concurrentes \(OCC\)/i);
    });

    it('TC-RNF-07-N-04: Rechaza análisis de impacto sobre regla no registrada en el catálogo', () => {
      expect(() =>
        service.analyzeRuleChangeImpact('RN-999-INEXISTENTE')
      ).toThrow(NotFoundError);
    });
  });
});
