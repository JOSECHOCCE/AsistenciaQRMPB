import { z } from 'zod';

export const DeploymentEnvironmentSchema = z.enum([
  'DEVELOPMENT',
  'STAGING',
  'SANDBOX',
  'PRODUCTION',
  'TEST',
]);
export type DeploymentEnvironment = z.infer<typeof DeploymentEnvironmentSchema>;

export const SyntheticEnvironmentOptionsSchema = z.object({
  environment: DeploymentEnvironmentSchema.default('DEVELOPMENT'),
  schoolName: z.string().min(3).default('Colegio República del Perú - Piloto Sintético'),
  timezone: z.string().default('America/Lima'),
  academicYear: z.string().default('2026'),
  seedStudentsCount: z.number().int().min(1).max(200).default(20),
  adminEmail: z.string().email().default('admin.sintetico@colegio.edu.pe'),
});
export type SyntheticEnvironmentOptions = z.infer<typeof SyntheticEnvironmentOptionsSchema>;

export const SyntheticEnvironmentManifestSchema = z.object({
  schoolId: z.string().uuid(),
  schoolName: z.string(),
  academicYearId: z.string().uuid(),
  environment: DeploymentEnvironmentSchema,
  levelsCount: z.number().int().min(0),
  shiftsCount: z.number().int().min(0),
  gradesCount: z.number().int().min(0),
  sectionsCount: z.number().int().min(0),
  studentsCount: z.number().int().min(0),
  accountsCount: z.number().int().min(0),
  gatePointsCount: z.number().int().min(0),
  bootstrapAt: z.string(),
  syntheticDataConfirmed: z.literal(true),
  migrationsAppliedCount: z.number().int().min(0),
});
export type SyntheticEnvironmentManifest = z.infer<typeof SyntheticEnvironmentManifestSchema>;

export const EnvironmentConfigCheckSchema = z.object({
  isValid: z.boolean(),
  environment: z.string(),
  missingRequiredVariables: z.array(z.string()),
  warnings: z.array(z.string()),
  isolatedDbConfirmed: z.boolean(),
  checkedAt: z.string(),
});
export type EnvironmentConfigCheck = z.infer<typeof EnvironmentConfigCheckSchema>;

export const MigrationDeploymentPlanSchema = z.object({
  targetVersion: z.string(),
  isDestructive: z.boolean(),
  destructivePatternsDetected: z.array(z.string()),
  hasDownMigration: z.boolean(),
  recentBackupFound: z.boolean(),
  recentBackupId: z.string().uuid().nullable(),
  backupAgeSeconds: z.number().nullable(),
  reconciliationPlanApproved: z.boolean(),
  deploymentAllowed: z.boolean(),
  rejectionReason: z.string().nullable(),
});
export type MigrationDeploymentPlan = z.infer<typeof MigrationDeploymentPlanSchema>;

export const BillingConfigSchema = z.object({
  enableBilling: z.boolean(),
  plan: z.enum(['FREE_TIER', 'PAID_PRO', 'ENTERPRISE']).default('FREE_TIER'),
  autoRecharge: z.boolean().default(false),
  paymentProvider: z.string().nullable().default(null),
});
export type BillingConfig = z.infer<typeof BillingConfigSchema>;

export const RollbackCheckResultSchema = z.object({
  version: z.string(),
  hasDownSql: z.boolean(),
  isCompatible: z.boolean(),
  verified: z.boolean(),
});
export type RollbackCheckResult = z.infer<typeof RollbackCheckResultSchema>;
