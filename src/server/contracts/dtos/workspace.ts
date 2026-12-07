import { z } from 'zod';
import { RoleEnumSchema } from './auth.js';

export const WorkspaceContextSchema = z.object({
  id: z.string().uuid(),
  role: RoleEnumSchema,
  kind: z.enum(['SECTION', 'GATE_SHIFT', 'STUDENT']),
  label: z.string(),
  detail: z.string(),
  tutor: z.boolean(),
  capabilities: z.array(z.enum(['classroom', 'gate', 'tutoring', 'reports', 'corrections'])),
}).strict();

export const WorkspaceViewSchema = z.object({
  accountId: z.string().uuid(),
  displayName: z.string(),
  expiresAt: z.string().datetime({ offset: true }),
  schools: z.array(z.object({
    id: z.string().uuid(),
    name: z.string(),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    gateEnabled: z.boolean().optional(),
    classEnabled: z.boolean().optional(),
    channelsVersion: z.number().int().positive().optional(),
    roles: z.array(RoleEnumSchema),
    contexts: z.array(WorkspaceContextSchema),
  }).strict()),
}).strict();

export type WorkspaceView = z.infer<typeof WorkspaceViewSchema>;
