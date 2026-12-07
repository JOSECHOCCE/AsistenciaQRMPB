import { z } from 'zod';

export const OperationalRecoveryTargetsSchema = z.object({
  targetRpoHours: z.number().positive().default(24),
  targetRtoHours: z.number().positive().default(4),
});
export type OperationalRecoveryTargets = z.infer<typeof OperationalRecoveryTargetsSchema>;

export const RpoRtoMeasurementSchema = z.object({
  evaluationTimestamp: z.string(),
  lastBackupTimestamp: z.string().nullable(),
  actualRpoMinutes: z.number().min(0),
  targetRpoMinutes: z.number().positive(),
  meetsRpo: z.boolean(),
  restoreStartedAt: z.string().nullable(),
  restoreCompletedAt: z.string().nullable(),
  actualRtoMinutes: z.number().min(0),
  targetRtoMinutes: z.number().positive(),
  meetsRto: z.boolean(),
});
export type RpoRtoMeasurement = z.infer<typeof RpoRtoMeasurementSchema>;

export const UncertainOperationReconciliationSchema = z.object({
  idempotencyKey: z.string().uuid(),
  operationName: z.string(),
  status: z.enum(['CONFIRMED', 'RECONCILED', 'IN_PROGRESS']),
  entityType: z.enum(['GATE_ENTRY', 'CLASS_RESULT']),
  entityId: z.string().uuid(),
  duplicatePrevented: z.boolean(),
  recordedInDatabase: z.boolean(),
  reconciledAt: z.string(),
});
export type UncertainOperationReconciliation = z.infer<typeof UncertainOperationReconciliationSchema>;

export const RecoveryCertificationInputSchema = z.object({
  schoolId: z.string().uuid(),
  backupId: z.string().uuid(),
  rehearsalId: z.string().uuid().optional(),
  backupAvailable: z.boolean().default(true),
  isRehearsalCertified: z.boolean().default(false),
  targetRpoHours: z.number().positive().optional(),
  targetRtoHours: z.number().positive().optional(),
});
export type RecoveryCertificationInput = z.infer<typeof RecoveryCertificationInputSchema>;

export const RecoveryCertificationResultSchema = z.object({
  schoolId: z.string().uuid(),
  backupId: z.string().uuid(),
  backupAvailable: z.boolean(),
  rehearsalCertified: z.boolean(),
  rehearsalId: z.string().uuid().nullable(),
  rpoRtoMetrics: RpoRtoMeasurementSchema,
  certified: z.boolean(),
  certificationTimestamp: z.string(),
  notes: z.string(),
});
export type RecoveryCertificationResult = z.infer<typeof RecoveryCertificationResultSchema>;
