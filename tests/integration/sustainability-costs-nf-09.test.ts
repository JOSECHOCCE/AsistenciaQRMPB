import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { SustainabilityService } from '../../src/server/operations/sustainability_service.js';
import {
  ProviderLimits,
  PostLaunchSustainingLead,
  OperationalCostBreakdown,
} from '../../src/server/contracts/dtos/sustainability.js';
import { ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-NF-09: Costo y sostenibilidad (RNF-09, TC-RNF-09-P/N)', () => {
  let clock: ControlledTestClock;
  let service: SustainabilityService;

  let schoolId: string;
  let adminAccountId: string;

  const standardFreeCandidateLimits: ProviderLimits = {
    tier: 'FREE_CANDIDATE',
    providerName: 'Supabase Free + Vercel Hobby',
    dbMaxBytes: 500 * 1024 * 1024, // 500 MB (docs/18 §2)
    storageMaxBytes: 1024 * 1024 * 1024, // 1 GB (docs/18 §2)
    allowsCommercialUse: false,
    hasInactivityPause: true,
    hasContractedSla: false,
    isUnlimited: false,
    slaUptimePercent: null,
  };

  const institutionalLead: PostLaunchSustainingLead = {
    fullName: 'Ing. Roberto Thorne',
    role: 'Jefe de Infraestructura y TI',
    email: 'ti.institucional@colegio.edu.pe',
    institutionalEntity: 'Asociación Promotora Colegio República',
    isPersonalStudentAccount: false,
    financialCommitmentApproved: true,
    approvedAt: '2026-10-16T12:00:00.000Z',
  };

  const sampleCosts: OperationalCostBreakdown = {
    hostingCostMonthlyUsd: 0,
    databaseCostMonthlyUsd: 0,
    storageCostMonthlyUsd: 0,
    emailDeliveryCostMonthlyUsd: 15,
    domainSslCostMonthlyUsd: 5,
    totalMonthlyCostUsd: 20,
    totalAnnualCostUsd: 240,
    currency: 'USD',
  };

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-10-16T12:00:00.000Z'));
    service = new SustainabilityService(pool, clock);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República - Sostenibilidad', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuenta de administrador
    const accRes = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch
       ) VALUES ('LOCAL', $1, $1, 'Admin', 'Sistemas', TRUE, 1)
       RETURNING id`,
      [`admin-sustain-${randomUUID().substring(0, 8)}@colegio.edu.pe`]
    );
    adminAccountId = accRes.rows[0].id;
  });

  afterEach(async () => {
    await pool.query(`DELETE FROM app.accounts WHERE id = $1`, [adminAccountId]).catch(() => {});
    await pool.query(`DELETE FROM app.schools WHERE id = $1`, [schoolId]).catch(() => {});
  });

  describe('Escenarios Positivos (TC-RNF-09-P)', () => {
    it('TC-RNF-09-P-01: Proyección de capacidad para 800 alumnos en 2 turnos (320 000 asistencias/año)', () => {
      const forecast = service.calculateCapacityForecast({
        studentCount: 800,
        schoolDaysPerYear: 200,
        dailyControlsPerStudent: 2,
        providerLimits: standardFreeCandidateLimits,
      });

      // 800 alumnos × 200 días × 2 controles = 320 000 registros
      expect(forecast.projectedAnnualAttendanceRecords).toBe(320000);
      expect(forecast.auditAndCorrectionOverheadEstimated).toBe(true);

      // Verificación de almacenamiento de fotos: 800 miniaturas ≈ 80 MB + 25% overhead ≈ 100 MB
      expect(forecast.estimatedStorageBytes).toBeGreaterThanOrEqual(80 * 1024 * 1024);
      expect(forecast.projectedStorageUtilizationPercent).toBeLessThan(70);

      // Verificación de tamaño de DB: ~120 MB en cuota de 500 MB (utilización ~24%)
      expect(forecast.projectedDbUtilizationPercent).toBeLessThan(70);
      expect(forecast.dbThresholdAlert).toBe('NORMAL');
    });

    it('TC-RNF-09-P-02: Detección de umbrales de alerta (70%, 85%, 95%) en saturación proyectada', () => {
      // Límites reducidos para probar umbrales
      const tightLimits: ProviderLimits = {
        ...standardFreeCandidateLimits,
        dbMaxBytes: 150 * 1024 * 1024, // 150 MB (con 120 MB estimados da ~80%, umbral WARN_70)
      };

      const forecast70 = service.calculateCapacityForecast({
        studentCount: 800,
        providerLimits: tightLimits,
      });

      expect(forecast70.projectedDbUtilizationPercent).toBeGreaterThanOrEqual(70);
      expect(forecast70.dbThresholdAlert).toBe('WARN_70');

      // Prueba de umbral 85%
      const tighterLimits: ProviderLimits = {
        ...standardFreeCandidateLimits,
        dbMaxBytes: 130 * 1024 * 1024, // ~88% de utilización
      };

      const forecast85 = service.calculateCapacityForecast({
        studentCount: 800,
        providerLimits: tighterLimits,
      });

      expect(forecast85.dbThresholdAlert).toBe('WARN_85');
    });

    it('TC-RNF-09-P-03: Revisión pre-lanzamiento exitosa de presupuesto y capacidad (TC-RNF-09-P)', () => {
      const forecast = service.calculateCapacityForecast({
        studentCount: 800,
        providerLimits: standardFreeCandidateLimits,
      });

      const certification = service.reviewPreLaunchSustainability({
        schoolId,
        hostingTier: 'FREE_CANDIDATE',
        providerLimits: standardFreeCandidateLimits,
        forecast,
        costs: sampleCosts,
        sustainingLead: institutionalLead,
        splitAccountsAttempted: false,
      });

      expect(certification.isReadyForLaunch).toBe(true);
      expect(certification.budgetApproved).toBe(true);
      expect(certification.responsibleAssigned).toBe(true);
      expect(certification.capacityProjected).toBe(true);
      expect(certification.tierValidated).toBe(true);
      expect(certification.certifiedSummary).toContain('Sostenibilidad y costos RNF-09 certificados');
      expect(certification.certifiedSummary).toContain('Roberto Thorne');
    });

    it('TC-RNF-09-P-04: Transparencia de SLA y advertencias de pausa por inactividad en Free Candidate', () => {
      const forecast = service.calculateCapacityForecast({
        studentCount: 800,
        providerLimits: standardFreeCandidateLimits,
      });

      const certification = service.reviewPreLaunchSustainability({
        schoolId,
        hostingTier: 'FREE_CANDIDATE',
        providerLimits: standardFreeCandidateLimits,
        forecast,
        costs: sampleCosts,
        sustainingLead: institutionalLead,
      });

      // Disclaimer explícito de ausencia de SLA contratado
      expect(certification.slaDisclaimer).toContain('Sin SLA contratado formal');
      // Advertencia de pausa por inactividad documentada
      expect(certification.warnings.some((w) => w.includes('pausa por inactividad'))).toBe(true);
    });
  });

  describe('Escenarios Negativos e Invariantes Obligatorios (TC-RNF-09-N)', () => {
    it('TC-RNF-09-N-01: Invariante Obligatorio: Rechaza declarar un plan gratuito como ilimitado', () => {
      const invalidLimits: ProviderLimits = {
        ...standardFreeCandidateLimits,
        isUnlimited: true, // ¡Prohibido en Free Tier!
      };

      expect(() => service.validateProviderLimits(invalidLimits)).toThrow(ValidationError);
      expect(() => service.validateProviderLimits(invalidLimits)).toThrow(
        /Plan gratuito no se declara ilimitado ni con capacidad infinita/i
      );
    });

    it('TC-RNF-09-N-02: Invariante Obligatorio: Rechaza declarar SLA contratado en un plan gratuito', () => {
      const invalidLimits: ProviderLimits = {
        ...standardFreeCandidateLimits,
        hasContractedSla: true, // ¡Prohibido en Free Tier!
        slaUptimePercent: 99.9,
      };

      expect(() => service.validateProviderLimits(invalidLimits)).toThrow(ValidationError);
      expect(() => service.validateProviderLimits(invalidLimits)).toThrow(
        /Plan gratuito no posee SLA contratado ni garantías formales/i
      );
    });

    it('TC-RNF-09-N-03: Invariante Obligatorio: Rechaza dependencia de cuenta personal de estudiante para soporte o facturación', () => {
      const forecast = service.calculateCapacityForecast({
        studentCount: 800,
        providerLimits: standardFreeCandidateLimits,
      });

      const personalAccountLead: PostLaunchSustainingLead = {
        ...institutionalLead,
        isPersonalStudentAccount: true, // ¡Dependencia de cuenta personal prohibida!
      };

      expect(() =>
        service.reviewPreLaunchSustainability({
          schoolId,
          hostingTier: 'FREE_CANDIDATE',
          providerLimits: standardFreeCandidateLimits,
          forecast,
          costs: sampleCosts,
          sustainingLead: personalAccountLead,
        })
      ).toThrow(ValidationError);

      expect(() =>
        service.reviewPreLaunchSustainability({
          schoolId,
          hostingTier: 'FREE_CANDIDATE',
          providerLimits: standardFreeCandidateLimits,
          forecast,
          costs: sampleCosts,
          sustainingLead: personalAccountLead,
        })
      ).toThrow(/No se permite dejar el sistema dependiente de una cuenta personal del estudiante/i);
    });

    it('TC-RNF-09-N-04: Invariante Obligatorio: Rechaza lanzamiento sin compromiso financiero formal aprobado', () => {
      const forecast = service.calculateCapacityForecast({
        studentCount: 800,
        providerLimits: standardFreeCandidateLimits,
      });

      const unapprovedBudgetLead: PostLaunchSustainingLead = {
        ...institutionalLead,
        financialCommitmentApproved: false, // ¡Sin aprobación formal!
      };

      expect(() =>
        service.reviewPreLaunchSustainability({
          schoolId,
          hostingTier: 'FREE_CANDIDATE',
          providerLimits: standardFreeCandidateLimits,
          forecast,
          costs: sampleCosts,
          sustainingLead: unapprovedBudgetLead,
        })
      ).toThrow(ValidationError);

      expect(() =>
        service.reviewPreLaunchSustainability({
          schoolId,
          hostingTier: 'FREE_CANDIDATE',
          providerLimits: standardFreeCandidateLimits,
          forecast,
          costs: sampleCosts,
          sustainingLead: unapprovedBudgetLead,
        })
      ).toThrow(/El presupuesto y compromiso financiero deben estar formalmente aprobados/i);
    });

    it('TC-RNF-09-N-05: Invariante Obligatorio: Rechaza repartir o dividir cuentas para eludir cuotas del proveedor', () => {
      const forecast = service.calculateCapacityForecast({
        studentCount: 800,
        providerLimits: standardFreeCandidateLimits,
      });

      expect(() =>
        service.reviewPreLaunchSustainability({
          schoolId,
          hostingTier: 'FREE_CANDIDATE',
          providerLimits: standardFreeCandidateLimits,
          forecast,
          costs: sampleCosts,
          sustainingLead: institutionalLead,
          splitAccountsAttempted: true, // ¡Prohibido en docs/18 §2!
        })
      ).toThrow(ValidationError);

      expect(() =>
        service.reviewPreLaunchSustainability({
          schoolId,
          hostingTier: 'FREE_CANDIDATE',
          providerLimits: standardFreeCandidateLimits,
          forecast,
          costs: sampleCosts,
          sustainingLead: institutionalLead,
          splitAccountsAttempted: true,
        })
      ).toThrow(/Prohibido repartir cuentas para eludir cuotas o limitaciones del proveedor/i);
    });
  });
});
