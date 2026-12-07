import { z } from 'zod';

export const SchoolDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'La fecha no existe.');
const revision = z.number().int().min(0);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const dateProposal = z.object({
  kind: z.literal('DATE'), date: SchoolDateSchema, scopeType: z.enum(['SCHOOL', 'SHIFT']),
  shiftId: z.string().uuid().optional(), isSchoolDay: z.boolean(), expectedRevision: revision,
}).strict();
const scheduleProposal = z.object({
  kind: z.literal('SCHEDULE'), shiftId: z.string().uuid(), effectiveFrom: SchoolDateSchema,
  openTime: time, lateFrom: time, closeTime: time, expectedRevision: revision,
}).strict();
const classroomWindowProposal = z.object({
  kind: z.literal('CLASS_WINDOW'), shiftId: z.string().uuid(), effectiveFrom: SchoolDateSchema,
  openTime: time, closeTime: time, expectedRevision: revision,
}).strict();
export const CalendarProposalInputSchema = z.discriminatedUnion('kind', [dateProposal, scheduleProposal, classroomWindowProposal]).superRefine((input, ctx) => {
  if (input.kind === 'DATE' && (input.scopeType === 'SHIFT') !== !!input.shiftId) ctx.addIssue({ code: 'custom', message: 'Indica un turno únicamente para el alcance por turno.' });
  if (input.kind === 'SCHEDULE' && !(input.openTime < input.lateFrom && input.lateFrom <= input.closeTime)) ctx.addIssue({ code: 'custom', message: 'Apertura < tardanza ≤ cierre.' });
  if (input.kind === 'CLASS_WINDOW' && input.openTime >= input.closeTime) ctx.addIssue({ code: 'custom', message: 'La hora de fin debe ser posterior a la de inicio.' });
});
export type CalendarProposalInput = z.infer<typeof CalendarProposalInputSchema>;
export const CalendarCommitInputSchema = z.object({ proposalId: z.string().uuid(), expectedRevision: revision, confirmed: z.literal(true) }).strict();
export type CalendarCommitInput = z.infer<typeof CalendarCommitInputSchema>;
