import { z } from 'zod';
import { StudentMini } from './gate.js';

export const AttendanceChangeSchema = z
  .object({
    presence: z.enum(['PRESENT', 'ABSENT', 'EXEMPT', 'PENDING']).optional(),
    punctuality: z.enum(['ON_TIME', 'LATE', 'UNDETERMINED']).optional(),
    justification: z.enum(['NONE', 'JUSTIFIED', 'REJECTED']).optional(),
    effectiveArrivalAt: z.string().datetime().nullable().optional(),
    replacementStudentId: z.string().uuid().optional(),
  })
  .strict();

export type AttendanceChange = z.infer<typeof AttendanceChangeSchema>;

export const CorrectionTypeSchema = z.enum([
  'LATE_ARRIVAL',
  'WRONG_STUDENT',
  'MISSING_RECORD',
  'TIME_CORRECTION',
  'JUSTIFICATION',
  'ROSTER_AMENDMENT',
]);

export type CorrectionType = z.infer<typeof CorrectionTypeSchema>;

export const CorrectionStatusSchema = z.enum([
  'SUBMITTED',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN',
]);

export type CorrectionStatus = z.infer<typeof CorrectionStatusSchema>;

export const CorrectionInputSchema = z
  .object({
    context: z.enum(['GATE', 'CLASS']),
    studentId: z.string().uuid({ message: 'studentId debe ser un UUID válido' }),
    schoolDay: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'schoolDay debe tener formato YYYY-MM-DD' }),
    targetId: z.string().uuid({ message: 'targetId debe ser un UUID válido' }).optional(),
    expectedVersion: z.number().int().min(1).optional(),
    type: CorrectionTypeSchema,
    requestedChange: AttendanceChangeSchema,
    reason: z
      .string()
      .min(10, { message: 'El motivo debe tener al menos 10 caracteres' })
      .max(1000),
    evidenceKey: z.string().max(500).optional(),
  })
  .strict();

export type CorrectionInput = z.infer<typeof CorrectionInputSchema>;

export const DecisionInputSchema = z
  .object({
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    decision: z.enum(['APPROVED', 'REJECTED']),
    reason: z
      .string()
      .min(10, { message: 'El motivo de decisión debe tener al menos 10 caracteres' })
      .max(1000),
  })
  .strict();

export type DecisionInput = z.infer<typeof DecisionInputSchema>;

export interface CorrectionView {
  id: string;
  schoolId: string;
  context: 'GATE' | 'CLASS';
  targetId: string | null;
  studentId: string;
  schoolDay: string;
  type: CorrectionType;
  status: CorrectionStatus;
  requestedChange: AttendanceChange;
  reason: string;
  evidenceKey: string | null;
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  version: number;
}

export const UploadTicketInputSchema = z
  .object({
    purpose: z.enum(['IMPORT', 'JUSTIFICATION']),
    fileName: z.string().min(1).max(200),
    mime: z.string().min(1).max(100),
    sizeBytes: z.number().int().min(1).max(10485760),
  })
  .strict();

export type UploadTicketInput = z.infer<typeof UploadTicketInputSchema>;

export interface UploadTicket {
  objectKey: string;
  uploadUrl: string;
  expiresAt: string;
}

export interface CorrectionPage {
  items: CorrectionView[];
  nextCursor: string | null;
}

export const ExemptionInputSchema = z
  .object({
    studentId: z.string().uuid({ message: 'studentId debe ser un UUID válido' }),
    context: z.enum(['GATE', 'CLASS', 'BOTH']),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'from debe tener formato YYYY-MM-DD' }),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'to debe tener formato YYYY-MM-DD' }),
    reason: z
      .string()
      .min(10, { message: 'El motivo debe tener al menos 10 caracteres' })
      .max(1000),
    evidenceKey: z.string().max(500).optional(),
  })
  .strict();

export type ExemptionInput = z.infer<typeof ExemptionInputSchema>;

export interface Exemption {
  id: string;
  studentId: string;
  context: 'GATE' | 'CLASS' | 'BOTH';
  from: string;
  to: string;
  active: boolean;
  version: number;
  reason?: string;
  approvedBy?: string | null;
}

export interface ExemptionPage {
  items: Exemption[];
  nextCursor: string | null;
}

export interface AttendanceSummary {
  context: 'GATE' | 'CLASS';
  from: string;
  to: string;
  presentOrEntry: number;
  absentOrNoEntry: number;
  justifiedAbsences: number;
  late: number;
  onTime: number;
  undetermined: number;
  pendingOrReview: number;
  notRegistered?: number;
  exempt: number;
  rate: number | null;
}

export const RosterAmendmentInputSchema = z
  .object({
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    addStudentIds: z.array(z.string().uuid({ message: 'addStudentIds debe contener UUIDs válidos' })),
    removeStudentIds: z.array(z.string().uuid({ message: 'removeStudentIds debe contener UUIDs válidos' })),
    reason: z
      .string()
      .min(10, { message: 'El motivo de enmienda debe tener al menos 10 caracteres' })
      .max(1000),
  })
  .strict();

export type RosterAmendmentInput = z.infer<typeof RosterAmendmentInputSchema>;

export const RosterAmendmentPreviewSchema = z
  .object({
    id: z.string().uuid(),
    sessionId: z.string().uuid(),
    expectedVersion: z.number().int().min(1),
    added: z.array(z.any()),
    removed: z.array(z.any()),
    affectedRecords: z.array(z.string().uuid()),
    expiresAt: z.string().datetime(),
  })
  .strict();

export interface RosterAmendmentPreview {
  id: string;
  sessionId: string;
  expectedVersion: number;
  added: StudentMini[];
  removed: StudentMini[];
  affectedRecords: string[];
  expiresAt: string;
}

export const RosterAmendmentCommitSchema = z
  .object({
    amendmentPreviewId: z.string().uuid({ message: 'amendmentPreviewId debe ser un UUID válido' }),
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
  })
  .strict();

export type RosterAmendmentCommit = z.infer<typeof RosterAmendmentCommitSchema>;



