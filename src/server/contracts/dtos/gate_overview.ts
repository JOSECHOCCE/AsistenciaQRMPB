import { z } from 'zod';

const count = z.number().int().nonnegative();
const time = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
const id = z.string().uuid();
const gateState = z.enum(['NOT_STARTED', 'NON_SCHOOL_DAY', 'OPEN', 'CLOSING', 'CLOSED', 'CANCELLED']);

export const GateOverviewSectionSchema = z.object({
  sectionId: id, gradeId: id, gradeName: z.string(), sectionName: z.string(),
  expected: count, entries: count, onTime: count, late: count, exempt: count, pending: count.nullable(),
});

export const GateShiftOverviewSchema = z.object({
  id, name: z.string(), levelName: z.string(), state: gateState, quality: z.string().nullable(),
  dayReason: z.string().nullable(),
  schedule: z.object({ openTime: time, closeTime: time }).nullable(),
  sections: z.array(GateOverviewSectionSchema),
});

export const GateDayOverviewSchema = z.object({
  schoolDay: z.string().date(),
  localTime: time,
  shifts: z.array(GateShiftOverviewSchema),
  openClassroomLists: count,
});

export const GatePendingStudentsSchema = z.object({
  state: gateState,
  expected: count,
  entries: count,
  pending: count,
  students: z.array(z.object({ name: z.string(), code: z.string() })),
});

export type GateOverviewSection = z.infer<typeof GateOverviewSectionSchema>;
export type GateShiftOverview = z.infer<typeof GateShiftOverviewSchema>;
export type GateDayOverview = z.infer<typeof GateDayOverviewSchema>;
export type GatePendingStudents = z.infer<typeof GatePendingStudentsSchema>;
