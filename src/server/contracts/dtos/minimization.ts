import { z } from 'zod';

export const SanitizedLogEntrySchema = z.object({
  level: z.enum(['INFO', 'WARN', 'ERROR', 'AUDIT']),
  action: z.string().min(1),
  sanitizedPayload: z.record(z.any()),
  containsPii: z.boolean(),
  containsSecrets: z.boolean(),
  timestamp: z.string(),
});
export type SanitizedLogEntry = z.infer<typeof SanitizedLogEntrySchema>;

export const SecureMediaUrlRequestSchema = z.object({
  schoolId: z.string().uuid(),
  studentId: z.string().uuid(),
  mediaType: z.enum(['STUDENT_PHOTO', 'QR_CREDENTIAL', 'DOCUMENT_ATTACHMENT']),
  ttlSeconds: z.number().int().min(10).max(300).optional().default(300),
  isPublic: z.boolean().optional().default(false),
});
export type SecureMediaUrlRequest = z.input<typeof SecureMediaUrlRequestSchema>;

export const SecureMediaUrlResultSchema = z.object({
  url: z.string().url(),
  signature: z.string(),
  expiresAt: z.string(),
  ttlSeconds: z.number().int(),
  isPrivate: z.boolean(),
});
export type SecureMediaUrlResult = z.infer<typeof SecureMediaUrlResultSchema>;

export const QrTokenSubmissionCheckSchema = z.object({
  httpMethod: z.string(),
  requestUrl: z.string(),
  hasTokenInUrl: z.boolean(),
  hasTokenInBody: z.boolean(),
  isCompliant: z.boolean(),
});
export type QrTokenSubmissionCheck = z.infer<typeof QrTokenSubmissionCheckSchema>;

export const PrivacyMinimizationReportSchema = z.object({
  schoolId: z.string().uuid(),
  evaluatedAt: z.string(),
  logsSanitized: z.boolean(),
  qrTransmissionCompliant: z.boolean(),
  mediaAccessCompliant: z.boolean(),
  crossTenantIsolationVerified: z.boolean(),
  meetsRnf06: z.boolean(),
  sanitizedSummary: z.string(),
});
export type PrivacyMinimizationReport = z.infer<typeof PrivacyMinimizationReportSchema>;
