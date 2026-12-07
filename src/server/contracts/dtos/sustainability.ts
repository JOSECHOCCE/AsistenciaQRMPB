import { z } from 'zod';

export const HostingTierSchema = z.enum([
  'FREE_CANDIDATE',
  'COMMERCIAL_PRO',
  'INSTITUTIONAL_DEDICATED',
]);
export type HostingTier = z.infer<typeof HostingTierSchema>;

export const ProviderLimitsSchema = z.object({
  tier: HostingTierSchema,
  providerName: z.string().min(1),
  dbMaxBytes: z.number().int().min(0),
  storageMaxBytes: z.number().int().min(0),
  allowsCommercialUse: z.boolean(),
  hasInactivityPause: z.boolean(),
  hasContractedSla: z.boolean(),
  isUnlimited: z.boolean(),
  slaUptimePercent: z.number().min(0).max(100).nullable(),
});
export type ProviderLimits = z.infer<typeof ProviderLimitsSchema>;

export const ThresholdAlertLevelSchema = z.enum([
  'NORMAL',
  'WARN_70',
  'WARN_85',
  'CRITICAL_95',
  'EXCEEDED_100',
]);
export type ThresholdAlertLevel = z.infer<typeof ThresholdAlertLevelSchema>;

export const CapacityForecastSchema = z.object({
  studentCount: z.number().int().min(1),
  schoolDaysPerYear: z.number().int().min(1),
  dailyControlsPerStudent: z.number().int().min(1).default(2),
  projectedAnnualAttendanceRecords: z.number().int().min(1),
  estimatedDbBytesPerYear: z.number().int().min(0),
  estimatedStorageBytes: z.number().int().min(0),
  projectedDbUtilizationPercent: z.number().min(0),
  projectedStorageUtilizationPercent: z.number().min(0),
  dbThresholdAlert: ThresholdAlertLevelSchema,
  storageThresholdAlert: ThresholdAlertLevelSchema,
  auditAndCorrectionOverheadEstimated: z.boolean().default(true),
});
export type CapacityForecast = z.infer<typeof CapacityForecastSchema>;

export const OperationalCostBreakdownSchema = z.object({
  hostingCostMonthlyUsd: z.number().min(0),
  databaseCostMonthlyUsd: z.number().min(0),
  storageCostMonthlyUsd: z.number().min(0),
  emailDeliveryCostMonthlyUsd: z.number().min(0),
  domainSslCostMonthlyUsd: z.number().min(0),
  totalMonthlyCostUsd: z.number().min(0),
  totalAnnualCostUsd: z.number().min(0),
  currency: z.enum(['USD', 'PEN']).default('USD'),
});
export type OperationalCostBreakdown = z.infer<typeof OperationalCostBreakdownSchema>;

export const PostLaunchSustainingLeadSchema = z.object({
  fullName: z.string().min(3),
  role: z.string().min(3),
  email: z.string().email(),
  institutionalEntity: z.string().min(3),
  isPersonalStudentAccount: z.boolean(),
  financialCommitmentApproved: z.boolean(),
  approvedAt: z.string(),
});
export type PostLaunchSustainingLead = z.infer<typeof PostLaunchSustainingLeadSchema>;

export const PreLaunchSustainabilityReviewInputSchema = z.object({
  schoolId: z.string().uuid(),
  hostingTier: HostingTierSchema,
  providerLimits: ProviderLimitsSchema,
  forecast: CapacityForecastSchema,
  costs: OperationalCostBreakdownSchema,
  sustainingLead: PostLaunchSustainingLeadSchema,
  splitAccountsAttempted: z.boolean().default(false),
});
export type PreLaunchSustainabilityReviewInput = z.input<
  typeof PreLaunchSustainabilityReviewInputSchema
>;

export const PreLaunchSustainabilityCertificationSchema = z.object({
  schoolId: z.string().uuid(),
  reviewedAt: z.string(),
  isReadyForLaunch: z.boolean(),
  tierValidated: z.boolean(),
  capacityProjected: z.boolean(),
  budgetApproved: z.boolean(),
  responsibleAssigned: z.boolean(),
  slaDisclaimer: z.string(),
  warnings: z.array(z.string()),
  certifiedSummary: z.string(),
});
export type PreLaunchSustainabilityCertification = z.infer<
  typeof PreLaunchSustainabilityCertificationSchema
>;
