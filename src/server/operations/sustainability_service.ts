import { Pool } from 'pg';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  HostingTier,
  ProviderLimits,
  ProviderLimitsSchema,
  CapacityForecast,
  CapacityForecastSchema,
  ThresholdAlertLevel,
  OperationalCostBreakdown,
  OperationalCostBreakdownSchema,
  PostLaunchSustainingLead,
  PostLaunchSustainingLeadSchema,
  PreLaunchSustainabilityReviewInput,
  PreLaunchSustainabilityReviewInputSchema,
  PreLaunchSustainabilityCertification,
  PreLaunchSustainabilityCertificationSchema,
} from '../contracts/dtos/sustainability.js';
import {
  ValidationError,
  NotFoundError,
} from '../contracts/errors.js';

export class SustainabilityService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock()
  ) {}

  /**
   * Calcula la proyección anual de capacidad (DB, Storage y registros)
   * para la población estudiantil indicada.
   */
  calculateCapacityForecast(params: {
    studentCount: number;
    schoolDaysPerYear?: number;
    dailyControlsPerStudent?: number;
    providerLimits: ProviderLimits;
    photoAverageBytes?: number;
    includeAuditOverhead?: boolean;
  }): CapacityForecast {
    const studentCount = params.studentCount;
    const schoolDays = params.schoolDaysPerYear ?? 200;
    const dailyControls = params.dailyControlsPerStudent ?? 2; // Puerta y aula independientes
    const includeAudit = params.includeAuditOverhead ?? true;
    const photoBytes = params.photoAverageBytes ?? 100 * 1024; // 100 KB promedio (docs/18 §2)

    // ~320 000 registros para 800 alumnos × 200 días × 2 controles (docs/18 §2)
    const projectedAnnualAttendanceRecords = studentCount * schoolDays * dailyControls;

    // Estimación DB: ~300 bytes por registro de asistencia con índices
    const rawAttendanceDbBytes = projectedAnnualAttendanceRecords * 300;
    // Overhead de auditoría append-only, eventos y correcciones (~25%)
    const auditOverheadBytes = includeAudit ? Math.round(rawAttendanceDbBytes * 0.25) : 0;
    const estimatedDbBytesPerYear = rawAttendanceDbBytes + auditOverheadBytes;

    // Estimación Storage: Fotos de credenciales + PDFs y artefactos (~25% adicional)
    const basePhotoBytes = studentCount * photoBytes;
    const estimatedStorageBytes = Math.round(basePhotoBytes * 1.25);

    const dbMax = params.providerLimits.dbMaxBytes > 0 ? params.providerLimits.dbMaxBytes : 1;
    const storageMax =
      params.providerLimits.storageMaxBytes > 0 ? params.providerLimits.storageMaxBytes : 1;

    const projectedDbUtilizationPercent = Number(
      ((estimatedDbBytesPerYear / dbMax) * 100).toFixed(2)
    );
    const projectedStorageUtilizationPercent = Number(
      ((estimatedStorageBytes / storageMax) * 100).toFixed(2)
    );

    const resolveAlert = (pct: number): ThresholdAlertLevel => {
      if (pct >= 100) return 'EXCEEDED_100';
      if (pct >= 95) return 'CRITICAL_95';
      if (pct >= 85) return 'WARN_85';
      if (pct >= 70) return 'WARN_70';
      return 'NORMAL';
    };

    const forecast: CapacityForecast = {
      studentCount,
      schoolDaysPerYear: schoolDays,
      dailyControlsPerStudent: dailyControls,
      projectedAnnualAttendanceRecords,
      estimatedDbBytesPerYear,
      estimatedStorageBytes,
      projectedDbUtilizationPercent,
      projectedStorageUtilizationPercent,
      dbThresholdAlert: resolveAlert(projectedDbUtilizationPercent),
      storageThresholdAlert: resolveAlert(projectedStorageUtilizationPercent),
      auditAndCorrectionOverheadEstimated: includeAudit,
    };

    return CapacityForecastSchema.parse(forecast);
  }

  /**
   * Valida los límites y características del tier del proveedor de hosting.
   * INVARIANTE OBLIGATORIO TC-RNF-09-N:
   * «Plan gratuito no se declara ilimitado ni SLA contratado» (docs/18 §2, backlog/13).
   */
  validateProviderLimits(limits: ProviderLimits): void {
    const parsed = ProviderLimitsSchema.parse(limits);

    if (parsed.tier === 'FREE_CANDIDATE') {
      if (parsed.isUnlimited) {
        throw new ValidationError(
          'Invariante RNF-09 violado: Plan gratuito no se declara ilimitado ni con capacidad infinita (docs/18 §2, TC-RNF-09-N)'
        );
      }
      if (parsed.hasContractedSla) {
        throw new ValidationError(
          'Invariante RNF-09 violado: Plan gratuito no posee SLA contratado ni garantías formales de disponibilidad (docs/18 §2, TC-RNF-09-N)'
        );
      }
    }
  }

  /**
   * Ejecuta la revisión integral de sostenibilidad pre-lanzamiento.
   * Aceptación positiva TC-RNF-09-P: «Presupuesto y capacidad reales se revisan antes de lanzamiento».
   */
  reviewPreLaunchSustainability(
    input: PreLaunchSustainabilityReviewInput
  ): PreLaunchSustainabilityCertification {
    const parsed = PreLaunchSustainabilityReviewInputSchema.parse(input);

    // INVARIANTE TC-RNF-09-N: Prohibido repartir cuentas para eludir cuotas
    if (parsed.splitAccountsAttempted) {
      throw new ValidationError(
        'Invariante RNF-09 violado: Prohibido repartir cuentas para eludir cuotas o limitaciones del proveedor (docs/18 §2, TC-RNF-09-N)'
      );
    }

    // Validación de tier de proveedor
    this.validateProviderLimits(parsed.providerLimits);

    // INVARIANTE TC-RNF-09-N: Verificación de capacidad frente a 800 alumnos
    if (!parsed.forecast.auditAndCorrectionOverheadEstimated) {
      throw new ValidationError(
        'Invariante RNF-09 violado: La estimación de capacidad debe incluir el overhead de auditoría inmutable y correcciones (docs/18 §2)'
      );
    }

    if (
      parsed.forecast.projectedDbUtilizationPercent >= 100 ||
      parsed.forecast.projectedStorageUtilizationPercent >= 100
    ) {
      throw new ValidationError(
        `Capacidad insuficiente en el tier seleccionado (${parsed.hostingTier}): La proyección anual excede el 100% de la cuota disponible.`
      );
    }

    // INVARIANTE TC-RNF-09-N: Asignación de responsable posterior institucional y presupuesto aprobado
    if (parsed.sustainingLead.isPersonalStudentAccount) {
      throw new ValidationError(
        'Invariante RNF-09 violado: No se permite dejar el sistema dependiente de una cuenta personal del estudiante sin transferencia institucional formal (docs/18 §6, docs/20 DP-07/DP-10, TC-RNF-09-N)'
      );
    }

    if (!parsed.sustainingLead.financialCommitmentApproved) {
      throw new ValidationError(
        'Invariante RNF-09 violado: El presupuesto y compromiso financiero deben estar formalmente aprobados por la institución antes del lanzamiento (docs/18 §2, docs/20 DP-07, TC-RNF-09-N)'
      );
    }

    // Recopilación de advertencias y condiciones operativas
    const warnings: string[] = [];

    if (parsed.providerLimits.hasInactivityPause) {
      warnings.push(
        'Advertencia de hosting: El proveedor candidato aplica pausa por inactividad; requiere plan de calentamiento o plan activo para evitar cortes (docs/18 §2).'
      );
    }

    if (
      parsed.forecast.dbThresholdAlert === 'WARN_70' ||
      parsed.forecast.dbThresholdAlert === 'WARN_85'
    ) {
      warnings.push(
        `Alerta de capacidad: Utilización proyectada de base de datos alcanza ${parsed.forecast.projectedDbUtilizationPercent}%, requiere monitoreo de cuota activo.`
      );
    }

    if (parsed.hostingTier === 'FREE_CANDIDATE') {
      warnings.push(
        'Hosting en Free Candidate sujeto a revalidación formal antes de generalizar en producción (docs/18 §1, docs/20 DP-07).'
      );
    }

    const slaDisclaimer = parsed.providerLimits.hasContractedSla
      ? `SLA contratado formal al ${parsed.providerLimits.slaUptimePercent}% con el proveedor.`
      : 'Sin SLA contratado formal; disponibilidad basada en mejor esfuerzo y ventanas escolares acordadas (docs/18 §2, docs/20 DP-09).';

    const certification: PreLaunchSustainabilityCertification = {
      schoolId: parsed.schoolId,
      reviewedAt: this.clock.now().toISOString(),
      isReadyForLaunch: true,
      tierValidated: true,
      capacityProjected: true,
      budgetApproved: true,
      responsibleAssigned: true,
      slaDisclaimer,
      warnings,
      certifiedSummary: `Sostenibilidad y costos RNF-09 certificados: Presupuesto total revisado ($${parsed.costs.totalMonthlyCostUsd}/mes), capacidad para ${parsed.forecast.studentCount} alumnos proyectada (${parsed.forecast.projectedAnnualAttendanceRecords} asistencias/año), responsable institucional asignado (${parsed.sustainingLead.fullName}) y límites de cuota validados.`,
    };

    return PreLaunchSustainabilityCertificationSchema.parse(certification);
  }
}
