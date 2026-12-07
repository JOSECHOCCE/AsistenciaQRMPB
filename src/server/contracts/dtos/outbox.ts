import { z } from 'zod';

export const DeliveryStateSchema = z.enum([
  'PENDING',
  'PROCESSING',
  'DELIVERED',
  'FAILED',
  'DEAD_LETTER',
]);

export type DeliveryState = z.infer<typeof DeliveryStateSchema>;

export const EventDeliverySchema = z
  .object({
    id: z.string().uuid(),
    eventId: z.string().uuid(),
    consumer: z.string().min(1),
    state: DeliveryStateSchema,
    attempts: z.number().int().min(0),
    maxAttempts: z.number().int().min(1),
    leaseOwner: z.string().nullable(),
    leaseUntil: z.string().datetime({ offset: true }).nullable(),
    fencingToken: z.number().int().min(0),
    lastError: z.string().nullable(),
    nextAttempt: z.string().datetime({ offset: true }),
    deliveredAt: z.string().datetime({ offset: true }).nullable(),
    createdAt: z.string().datetime({ offset: true }),
    updatedAt: z.string().datetime({ offset: true }),
    eventData: z.unknown().optional(),
  })
  .strict();

export type EventDelivery = z.infer<typeof EventDeliverySchema>;
