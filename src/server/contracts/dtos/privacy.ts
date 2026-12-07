import { z } from 'zod';

export const RetentionCategorySchema = z.enum([
  'STUDENTS',
  'ATTENDANCE',
  'CREDENTIALS_PHOTOS',
  'JUSTIFICATIONS',
  'AUDIT',
  'EXPORTS_IMPORTS',
  'BACKUPS',
]);
export type RetentionCategory = z.infer<typeof RetentionCategorySchema>;

export const RetentionActionSchema = z.enum(['PURGE', 'ANONYMIZE']);
export type RetentionAction = z.infer<typeof RetentionActionSchema>;

export const CreateRetentionPolicyInputSchema = z.object({
  category: RetentionCategorySchema,
  retentionDays: z.coerce.number().int().min(1).max(3650),
  action: RetentionActionSchema.default('PURGE'),
  legalBasis: z.string().min(5).max(500),
});
export type CreateRetentionPolicyInput = z.infer<typeof CreateRetentionPolicyInputSchema>;

export const RetentionPolicySchema = z.object({
  id: z.string().uuid(),
  schoolId: z.string().uuid(),
  category: RetentionCategorySchema,
  retentionDays: z.number().int(),
  action: RetentionActionSchema,
  legalBasis: z.string(),
  createdBy: z.string().uuid(),
  approvedBy: z.string().uuid().nullable(),
  isActive: z.boolean(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RetentionPolicy = z.infer<typeof RetentionPolicySchema>;

export const PrivacyRequestTypeSchema = z.enum([
  'ARCO_ACCESS',
  'ARCO_RECTIFICATION',
  'ARCO_CANCELLATION',
  'ARCO_OPPOSITION',
  'RETENTION_REVIEW',
]);
export type PrivacyRequestType = z.infer<typeof PrivacyRequestTypeSchema>;

export const PrivacyRequestStatusSchema = z.enum([
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED',
  'EXECUTED',
]);
export type PrivacyRequestStatus = z.infer<typeof PrivacyRequestStatusSchema>;

export const CreatePrivacyRequestInputSchema = z.object({
  studentId: z.string().uuid(),
  requestType: PrivacyRequestTypeSchema,
  details: z.string().min(10).max(1000),
});
export type CreatePrivacyRequestInput = z.infer<typeof CreatePrivacyRequestInputSchema>;

export const PrivacyRequestSchema = z.object({
  id: z.string().uuid(),
  schoolId: z.string().uuid(),
  studentId: z.string().uuid(),
  requesterId: z.string().uuid(),
  requestType: PrivacyRequestTypeSchema,
  status: PrivacyRequestStatusSchema,
  details: z.string(),
  decisionReason: z.string().nullable().optional(),
  decidedBy: z.string().uuid().nullable().optional(),
  decidedAt: z.string().nullable().optional(),
  hasActiveControversy: z.boolean(),
  controversyNotes: z.string().nullable().optional(),
  executedAt: z.string().nullable().optional(),
  executedBy: z.string().uuid().nullable().optional(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PrivacyRequest = z.infer<typeof PrivacyRequestSchema>;

export const DecidePrivacyRequestInputSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reason: z.string().min(10).max(500),
  hasActiveControversy: z.boolean().optional(),
  controversyNotes: z.string().max(500).optional(),
  expectedVersion: z.number().int().min(1),
});
export type DecidePrivacyRequestInput = z.infer<typeof DecidePrivacyRequestInputSchema>;

export const PreviewRetentionInputSchema = z.object({
  category: RetentionCategorySchema.optional(),
  requestId: z.string().uuid().optional(),
});
export type PreviewRetentionInput = z.infer<typeof PreviewRetentionInputSchema>;

export const PreviewRetentionResultSchema = z.object({
  isDryRun: z.literal(true),
  category: RetentionCategorySchema.optional(),
  cutoffDate: z.string(),
  affectedCounts: z.object({
    gateEntries: z.number().int(),
    classResults: z.number().int(),
    photos: z.number().int(),
    total: z.number().int(),
  }),
  studentIds: z.array(z.string().uuid()),
  controversyExclusionsCount: z.number().int(),
});
export type PreviewRetentionResult = z.infer<typeof PreviewRetentionResultSchema>;

export const ExecuteRetentionInputSchema = z.object({
  category: RetentionCategorySchema.optional(),
  requestId: z.string().uuid().optional(),
  reason: z.string().min(10).max(500),
  confirmExecution: z.literal(true),
});
export type ExecuteRetentionInput = z.infer<typeof ExecuteRetentionInputSchema>;

export const ExecuteRetentionResultSchema = z.object({
  executed: z.literal(true),
  purgedCounts: z.object({
    gateEntries: z.number().int(),
    classResults: z.number().int(),
    photos: z.number().int(),
    total: z.number().int(),
  }),
  executionTimestamp: z.string(),
  auditEventId: z.string().uuid(),
});
export type ExecuteRetentionResult = z.infer<typeof ExecuteRetentionResultSchema>;
