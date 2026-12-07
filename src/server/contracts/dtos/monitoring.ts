import { z } from 'zod';
import { IncidentInputSchema, VersionedReasonSchema } from './common.js';
import { AckSchema } from './auth.js';

export const IncidentAckSchema = z.object({
  status: z.enum(['OK', 'ACCEPTED']).default('OK'),
  resourceId: z.string().uuid().optional(),
  id: z.string().uuid().optional(),
  acknowledged: z.boolean().default(true),
  version: z.number().int().min(1).optional(),
});
export type IncidentAck = z.infer<typeof IncidentAckSchema>;

export { IncidentInputSchema, VersionedReasonSchema, AckSchema };
export type { IncidentInput, VersionedReason } from './common.js';
export type { Ack } from './auth.js';

export const HealthStatusSchema = z.enum(['UP', 'DEGRADED', 'DOWN']);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

export const HealthSchema = z.object({
  status: HealthStatusSchema,
  checks: z
    .object({
      database: z.enum(['UP', 'DOWN']),
      incidents: z.string(),
      latencyMs: z.number().min(0).optional(),
    })
    .optional(),
  timestamp: z.string(),
});
export type Health = z.infer<typeof HealthSchema>;

export const OperationalIncidentRecordSchema = z.object({
  id: z.string().uuid(),
  schoolId: z.string().uuid(),
  context: z.enum(['GATE', 'CLASS', 'BOTH']),
  scopeId: z.string().uuid(),
  kind: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  reason: z.string(),
  createdBy: z.string().nullable(),
  status: z.enum(['ACTIVE', 'RESOLVED']),
  version: z.number().int().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OperationalIncidentRecord = z.infer<typeof OperationalIncidentRecordSchema>;

export const OperationalMetricsSchema = z.object({
  schoolId: z.string().uuid(),
  activeIncidentsCount: z.number().int().min(0),
  activeIncidentsByContext: z.object({
    gate: z.number().int().min(0),
    class: z.number().int().min(0),
    both: z.number().int().min(0),
  }),
  sessionsWithoutClosureCount: z.number().int().min(0),
  pendingOperationsCount: z.number().int().min(0),
  discrepanciesCount: z.number().int().min(0),
  backupAgeSeconds: z.number().nullable(),
  latestRestoreDrillStatus: z.string().nullable(),
  databaseLatencyMs: z.number().min(0),
  sanitizedSummary: z.string(),
});
export type OperationalMetrics = z.infer<typeof OperationalMetricsSchema>;
