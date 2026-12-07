import { z } from 'zod';

export const IdempotencyKeyHeaderSchema = z.string().uuid({
  message: 'Idempotency-Key debe ser un UUID v4 válido',
});

export const PaginationCursorQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const VersionedReasonSchema = z
  .object({
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    reason: z.string().min(10, { message: 'El motivo debe tener al menos 10 caracteres' }).max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en VersionedReason' });

export type VersionedReason = z.infer<typeof VersionedReasonSchema>;

export type JobStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';

export interface Job {
  id: string;
  kind: string;
  status: JobStatus;
  processed: number;
  total: number | null;
  version: number;
}

export const IncidentInputSchema = z
  .object({
    context: z.enum(['GATE', 'CLASS', 'BOTH']),
    scopeId: z.string().uuid({ message: 'scopeId debe ser un UUID válido' }),
    startedAt: z.string().datetime({ message: 'startedAt debe ser una fecha ISO válida' }),
    reason: z.string().min(10, { message: 'El motivo debe tener al menos 10 caracteres' }).max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en IncidentInput' });

export type IncidentInput = z.infer<typeof IncidentInputSchema>;
