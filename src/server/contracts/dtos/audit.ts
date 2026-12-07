import { z } from 'zod';

const SchoolDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && value.slice(0, 4) !== '0000' && date.toISOString().slice(0, 10) === value;
});

export const AuditQuerySchema = z.object({
  from: SchoolDateSchema.optional(),
  to: SchoolDateSchema.optional(),
  objectId: z.string().uuid().optional(),
  cursor: z.string().min(1).max(2048).optional(),
  limit: z.number().int().min(1).max(100).default(50),
}).strict().refine((value) => !value.from || !value.to || value.from <= value.to);

export const AuditEventSchema = z.object({
  id: z.string().uuid(),
  actorId: z.string().uuid().nullable(),
  action: z.string(),
  objectId: z.string().uuid(),
  occurredAt: z.string().datetime({ offset: true }),
  reason: z.string().nullable(),
  correlationId: z.string().uuid(),
}).strict();

export const AuditEventPageSchema = z.object({
  items: z.array(AuditEventSchema),
  nextCursor: z.string().nullable(),
}).strict();

export type AuditEventPage = z.infer<typeof AuditEventPageSchema>;
