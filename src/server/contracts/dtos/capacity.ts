import { z } from 'zod';

export const DeviceConditionsSchema = z.object({
  cameraScanDurationMs: z.number().min(0),
  humanPresentationDurationMs: z.number().min(0),
  networkLatencyMs: z.number().min(0),
  apiRoundtripMs: z.number().min(0),
  totalObservedCycleMs: z.number().min(0),
  disclaimer: z.string().default(
    'Cámara y acción humana se miden aparte; no se ocultan bajo la métrica de API (docs/19)'
  ),
});
export type DeviceConditions = z.infer<typeof DeviceConditionsSchema>;

export const PoolMetricsSchema = z.object({
  totalConnections: z.number().int().min(0),
  idleConnections: z.number().int().min(0),
  activeConnections: z.number().int().min(0),
  waitingClients: z.number().int().min(0),
  maxPoolSize: z.number().int().min(1),
  poolHealthy: z.boolean(),
});
export type PoolMetrics = z.infer<typeof PoolMetricsSchema>;

export const PercentileMetricsSchema = z.object({
  p50Ms: z.number().min(0),
  p95Ms: z.number().min(0),
  p99Ms: z.number().min(0),
  avgLatencyMs: z.number().min(0),
  maxLatencyMs: z.number().min(0),
  samplesCount: z.number().int().min(0),
});
export type PercentileMetrics = z.infer<typeof PercentileMetricsSchema>;

export const WorkloadLatencyBreakdownSchema = z.object({
  gatePreview: PercentileMetricsSchema,
  gateConfirm: PercentileMetricsSchema,
  classroomRollCall: PercentileMetricsSchema,
  classroomClosure: PercentileMetricsSchema,
  familyPortalQuery: PercentileMetricsSchema,
  overallConsolidated: PercentileMetricsSchema,
});
export type WorkloadLatencyBreakdown = z.infer<typeof WorkloadLatencyBreakdownSchema>;

export const CapacityProfileConfigSchema = z.object({
  studentCount: z.number().int().min(1).default(800),
  sectionCount: z.number().int().min(1).default(40),
  shifts: z.array(z.enum(['MORNING', 'AFTERNOON'])).default(['MORNING', 'AFTERNOON']),
  concurrentGateDevices: z.number().int().min(1).default(5),
  concurrentClassSessions: z.number().int().min(1).default(40),
  concurrentFamilies: z.number().int().min(1).default(100),
  targetP95PreviewConfirmMs: z.number().min(100).default(1000),
  targetP99PreviewConfirmMs: z.number().min(100).default(2500),
  targetP95ClosureMs: z.number().min(100).default(2000),
  maxAllowedErrorRatePercent: z.number().min(0).max(100).default(1.0),
});
export type CapacityProfileConfig = z.infer<typeof CapacityProfileConfigSchema>;

export const ConcurrencyCompositionSchema = z.object({
  gateOperators: z.number().int().min(0),
  teacherClassrooms: z.number().int().min(0),
  familyPortals: z.number().int().min(0),
  totalConcurrentActors: z.number().int().min(0),
});
export type ConcurrencyComposition = z.infer<typeof ConcurrencyCompositionSchema>;

export const CapacityReportSchema = z.object({
  schoolId: z.string().uuid(),
  profile: CapacityProfileConfigSchema,
  workloadBreakdown: WorkloadLatencyBreakdownSchema,
  pool: PoolMetricsSchema,
  deviceConditions: DeviceConditionsSchema,
  concurrencyComposition: ConcurrencyCompositionSchema,
  totalRequests: z.number().int().min(0),
  totalErrors: z.number().int().min(0),
  errorRatePercent: z.number().min(0),
  fullSchoolConcurrencyValidated: z.boolean(),
  meetsDesignGoals: z.boolean(),
  evaluatedAt: z.string(),
  sanitizedSummary: z.string(),
});
export type CapacityReport = z.infer<typeof CapacityReportSchema>;
