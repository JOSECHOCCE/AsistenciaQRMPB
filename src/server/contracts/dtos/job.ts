import { z } from 'zod';
import { JobStatus } from './common.js';

export const JobStatusSchema = z.enum([
  'PENDING',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
]);

export const JobItemSchema = z.object({
  id: z.string().uuid(),
  schoolId: z.string().uuid().nullable().optional(),
  jobName: z.string().optional(),
  kind: z.string(),
  status: JobStatusSchema,
  processed: z.number().int().min(0),
  total: z.number().int().min(0).nullable(),
  errorMessage: z.string().nullable().optional(),
  startedAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  checkpoint: z.record(z.unknown()).nullable().optional(),
  version: z.number().int().min(1),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type JobItem = z.infer<typeof JobItemSchema>;

export const JobPageSchema = z.object({
  items: z.array(JobItemSchema),
  nextCursor: z.string().nullable(),
});
export type JobPage = z.infer<typeof JobPageSchema>;

export const ListJobsQuerySchema = z.object({
  state: JobStatusSchema.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListJobsQuery = z.infer<typeof ListJobsQuerySchema>;
export type ListJobsInput = z.input<typeof ListJobsQuerySchema>;

export const RunInternalJobInputSchema = z.object({
  jobName: z.string().min(3).max(100),
  kind: z.string().min(2).max(50).default('SYSTEM'),
  payload: z.record(z.unknown()).optional(),
});
export type RunInternalJobInput = z.infer<typeof RunInternalJobInputSchema>;
