import { z } from 'zod';

export const RestoreStatusSchema = z.enum(['IN_PROGRESS', 'COMPLETED', 'FAILED', 'VERIFIED']);
export type RestoreStatus = z.infer<typeof RestoreStatusSchema>;

export const RestoreRehearsalInputSchema = z.object({
  backupId: z.string().uuid(),
  targetEnvironment: z.string().default('ISOLATED_SANDBOX'),
  externalDeliveriesDisabled: z.boolean().default(true),
  encryptionKeyId: z.string().min(3).default('kms-key-school-prod-01'),
  reconcileInvitations: z.boolean().default(true),
});
export type RestoreRehearsalInput = z.infer<typeof RestoreRehearsalInputSchema>;

export const RestoreRehearsalChecksSchema = z.object({
  manifestChecksumValid: z.boolean(),
  databaseIntegrity: z.boolean(),
  storageIntegrity: z.boolean(),
  bothAttendancesVerified: z.boolean(),
  linksVerified: z.boolean(),
  artifactsVerified: z.boolean(),
  sessionsAndClosuresVerified: z.boolean(),
});
export type RestoreRehearsalChecks = z.infer<typeof RestoreRehearsalChecksSchema>;

export const RestoreRehearsalCountsSchema = z.object({
  gateEntries: z.number().int().min(0),
  classResults: z.number().int().min(0),
  students: z.number().int().min(0),
  guardianLinks: z.number().int().min(0),
  photos: z.number().int().min(0),
  credentials: z.number().int().min(0),
  invitationsDeactivated: z.number().int().min(0),
});
export type RestoreRehearsalCounts = z.infer<typeof RestoreRehearsalCountsSchema>;

export const RestoreRehearsalResultSchema = z.object({
  rehearsalId: z.string().uuid(),
  schoolId: z.string().uuid(),
  backupId: z.string().uuid(),
  status: RestoreStatusSchema,
  targetEnvironment: z.string(),
  externalDeliveriesDisabled: z.boolean(),
  recoveryPointAt: z.string(),
  restoredAt: z.string(),
  checks: RestoreRehearsalChecksSchema,
  counts: RestoreRehearsalCountsSchema,
  reconciliationSummary: z.record(z.any()),
});
export type RestoreRehearsalResult = z.infer<typeof RestoreRehearsalResultSchema>;
