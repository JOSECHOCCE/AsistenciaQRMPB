import { z } from 'zod';

export const TraceStepSchema = z.object({
  step: z.string().min(1),
  layer: z.enum(['API', 'SERVICE', 'DATABASE', 'JOB', 'STORAGE']),
  status: z.enum(['STARTED', 'IN_PROGRESS', 'FAILED', 'REVERTED', 'COMPLETED']),
  timestamp: z.string(),
  details: z.record(z.any()).optional(),
});
export type TraceStep = z.infer<typeof TraceStepSchema>;

export const FailedOperationTraceSchema = z.object({
  correlationId: z.string().uuid(),
  schoolId: z.string().uuid(),
  actorId: z.string().uuid().optional(),
  operationName: z.string().min(1),
  errorLayer: z.enum(['API', 'SERVICE', 'DATABASE', 'JOB', 'STORAGE']),
  errorType: z.string().min(1),
  errorMessage: z.string().min(1),
  occurredAt: z.string(),
  steps: z.array(TraceStepSchema),
});
export type FailedOperationTrace = z.infer<typeof FailedOperationTraceSchema>;

export const InvestigationResultSchema = z.object({
  correlationId: z.string().uuid(),
  schoolId: z.string().uuid(),
  operationName: z.string(),
  rootCauseLayer: z.string(),
  errorMessage: z.string(),
  auditEventId: z.string().uuid().nullable(),
  associatedStepsCount: z.number().int().min(0),
  isRecoverable: z.boolean(),
  investigationSummary: z.string(),
});
export type InvestigationResult = z.infer<typeof InvestigationResultSchema>;

export const TechnicalAlertPayloadSchema = z.object({
  alertId: z.string().uuid(),
  schoolId: z.string().uuid(),
  severity: z.enum(['INFO', 'WARN', 'ERROR', 'CRITICAL']),
  category: z.string().min(1),
  message: z.string().min(1),
  metricsSnapshot: z.record(z.union([z.number(), z.string(), z.boolean()])),
  containsPii: z.boolean().default(false),
  containsSecrets: z.boolean().default(false),
  emittedAt: z.string(),
});
export type TechnicalAlertPayload = z.infer<typeof TechnicalAlertPayloadSchema>;
export type TechnicalAlertInput = z.input<typeof TechnicalAlertPayloadSchema>;

export const ObservabilityCertificationReportSchema = z.object({
  schoolId: z.string().uuid(),
  evaluatedAt: z.string(),
  correlationTracingVerified: z.boolean(),
  piiFreeAlertsVerified: z.boolean(),
  crossLayerLocalizationVerified: z.boolean(),
  meetsRnf08: z.boolean(),
  sanitizedSummary: z.string(),
});
export type ObservabilityCertificationReport = z.infer<typeof ObservabilityCertificationReportSchema>;

function boolean() {
  return z.boolean();
}
