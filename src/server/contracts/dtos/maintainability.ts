import { z } from 'zod';

export const RuleDefinitionSchema = z.object({
  ruleId: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(['CORE_ATTENDANCE', 'IDENTITY_ACCESS', 'DATA_INTEGRITY', 'SCHEDULES', 'OPERATIONS']),
  affectedTasks: z.array(z.string()),
  affectedConsumers: z.array(z.string()),
  affectedTests: z.array(z.string()),
  version: z.number().int().positive(),
});
export type RuleDefinition = z.infer<typeof RuleDefinitionSchema>;

export const RuleImpactAnalysisSchema = z.object({
  ruleId: z.string(),
  currentVersion: z.number().int(),
  proposedVersion: z.number().int(),
  affectedTasks: z.array(z.string()),
  affectedConsumers: z.array(z.string()),
  affectedTests: z.array(z.string()),
  impactLevel: z.enum(['LOW', 'MEDIUM', 'HIGH', 'BREAKING']),
  requiresMigration: z.boolean(),
  requiresStitchReview: z.boolean(),
  summary: z.string(),
});
export type RuleImpactAnalysis = z.infer<typeof RuleImpactAnalysisSchema>;

export const ContractParityCheckSchema = z.object({
  contractName: z.string(),
  isParityMaintained: z.boolean(),
  discrepancies: z.array(z.string()),
  verifiedAt: z.string(),
});
export type ContractParityCheck = z.infer<typeof ContractParityCheckSchema>;

export const ProductionChangeRequestSchema = z.object({
  environment: z.enum(['DEVELOPMENT', 'SANDBOX', 'PRODUCTION']),
  schoolId: z.string().uuid(),
  targetEntity: z.string().min(1),
  entityId: z.string().uuid(),
  expectedVersion: z.number().int().min(0),
  changedBy: z.string().uuid(),
  changeReason: z.string().min(10, 'El motivo de cambio debe tener al menos 10 caracteres para garantizar trazabilidad'),
  changes: z.record(z.any()),
});
export type ProductionChangeRequest = z.infer<typeof ProductionChangeRequestSchema>;

export const ProductionChangeResultSchema = z.object({
  changeId: z.string().uuid(),
  targetEntity: z.string(),
  entityId: z.string().uuid(),
  previousVersion: z.number().int(),
  newVersion: z.number().int(),
  auditEventRecorded: z.boolean(),
  status: z.enum(['APPLIED', 'REJECTED']),
  changedAt: z.string(),
});
export type ProductionChangeResult = z.infer<typeof ProductionChangeResultSchema>;

export const MaintainabilityReportSchema = z.object({
  schoolId: z.string().uuid(),
  evaluatedAt: z.string(),
  ruleCatalogVersion: z.string(),
  contractsInParityCount: z.number().int().min(0),
  totalTrackedRules: z.number().int().min(0),
  meetsRnf07: z.boolean(),
  sanitizedSummary: z.string(),
});
export type MaintainabilityReport = z.infer<typeof MaintainabilityReportSchema>;
