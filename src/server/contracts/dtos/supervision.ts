import { z } from 'zod';
import { ClassSessionStateSchema, ClassSessionQualityStatusSchema } from './classroom.js';

/**
 * Esquema de filtros para la consulta de supervisión de sesiones y avance (RF-SUP-01, RF-SUP-02).
 */
export const SupervisionFilterSchema = z.object({
  schoolDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'schoolDay debe tener formato YYYY-MM-DD')
    .optional(),
  sectionId: z.string().uuid('sectionId debe ser un UUID válido').optional(),
  levelId: z.string().uuid('levelId debe ser un UUID válido').optional(),
  shiftId: z.string().uuid('shiftId debe ser un UUID válido').optional(),
  state: ClassSessionStateSchema.optional(),
  qualityStatus: ClassSessionQualityStatusSchema.optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(50).optional(),
}).strict();

export type SupervisionFilter = z.infer<typeof SupervisionFilterSchema>;

/**
 * Métricas agregadas de avance y conteos de la sesión para supervisión.
 */
export const SupervisionCountsSchema = z.object({
  totalRoster: z.number().int().nonnegative(),
  present: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  notRegistered: z.number().int().nonnegative().optional(),
  exempt: z.number().int().nonnegative(),
  gateEntries: z.number().int().nonnegative(),
}).strict();

export type SupervisionCounts = z.infer<typeof SupervisionCountsSchema>;

/**
 * Item enriquecido de sesión para panel de supervisión (RF-SUP-01).
 */
export const SupervisionSessionItemSchema = z.object({
  id: z.string().uuid(),
  schoolId: z.string().uuid(),
  sectionId: z.string().uuid(),
  sectionName: z.string(),
  gradeId: z.string().uuid().optional(),
  gradeName: z.string().optional(),
  levelId: z.string().uuid().optional(),
  levelName: z.string().optional(),
  shiftId: z.string().uuid().optional(),
  shiftName: z.string().optional(),
  schoolDay: z.string(),
  state: ClassSessionStateSchema,
  qualityStatus: ClassSessionQualityStatusSchema,
  ownerId: z.string().uuid().nullable(),
  ownerName: z.string().nullable().optional(),
  ownershipVersion: z.number().int().nonnegative(),
  openedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  rosterVersion: z.number().int().nonnegative(),
  version: z.number().int().positive(),
  counts: SupervisionCountsSchema,
  pendingCorrectionsCount: z.number().int().nonnegative(),
}).strict();

export type SupervisionSessionItem = z.infer<typeof SupervisionSessionItemSchema>;

/**
 * Paginación del panel de supervisión.
 */
export const SupervisionPageSchema = z.object({
  items: z.array(SupervisionSessionItemSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
}).strict();

export type SupervisionPage = z.infer<typeof SupervisionPageSchema>;

/**
 * Información de doble control (puerta y aula) por alumno para supervisión del tutor (RF-SUP-02).
 */
export const StudentDualControlSchema = z.object({
  studentId: z.string().uuid(),
  code: z.string(),
  givenNames: z.string(),
  familyNames: z.string(),
  gate: z.object({
    entered: z.boolean(),
    entryTime: z.string().nullable(),
    gatePointName: z.string().nullable(),
    method: z.string().nullable(),
  }).strict(),
  classroom: z.object({
    presence: z.enum(['PRESENT', 'ABSENT', 'PENDING', 'NOT_REGISTERED']),
    punctuality: z.enum(['ON_TIME', 'LATE', 'UNDETERMINED', 'EXEMPT']).nullable(),
    recordedAt: z.string().nullable(),
    recordedByName: z.string().nullable(),
    method: z.string().nullable(),
  }).strict(),
  exempt: z.boolean(),
  justification: z.string().nullable(),
}).strict();

export type StudentDualControl = z.infer<typeof StudentDualControlSchema>;

/**
 * Detalle completo de supervisión de sección para el tutor y ADMIN (RF-SUP-02).
 */
export const SectionSupervisionDetailSchema = z.object({
  session: SupervisionSessionItemSchema.extend({
    openedByName: z.string().nullable().optional(),
    closedByName: z.string().nullable().optional(),
  }),
  students: z.array(StudentDualControlSchema),
}).strict();

export type SectionSupervisionDetail = z.infer<typeof SectionSupervisionDetailSchema>;

/**
 * Tipos de discrepancia interna entre Puerta y Aula (RF-SUP-03).
 */
export const DiscrepancyTypeSchema = z.enum(['ENTRY_ABSENT', 'NO_ENTRY_PRESENT']);
export type DiscrepancyType = z.infer<typeof DiscrepancyTypeSchema>;

/**
 * Estados del ciclo de vida de una discrepancia (RF-SUP-04).
 */
export const DiscrepancyStatusSchema = z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED', 'DISMISSED']);
export type DiscrepancyStatus = z.infer<typeof DiscrepancyStatusSchema>;

/**
 * Filtros de consulta de discrepancias.
 */
export const DiscrepancyFilterSchema = z.object({
  schoolDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD').optional(),
  sectionId: z.string().uuid().optional(),
  studentId: z.string().uuid().optional(),
  status: DiscrepancyStatusSchema.optional(),
  discrepancyType: DiscrepancyTypeSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50).optional(),
  cursor: z.string().optional(),
}).strict();

export type DiscrepancyFilter = z.infer<typeof DiscrepancyFilterSchema>;

/**
 * Item detallado de discrepancia interna (RF-SUP-03).
 */
export const DiscrepancyItemSchema = z.object({
  id: z.string().uuid(),
  schoolId: z.string().uuid(),
  studentId: z.string().uuid(),
  studentCode: z.string(),
  studentName: z.string(),
  sectionId: z.string().uuid(),
  sectionName: z.string(),
  schoolDay: z.string(),
  discrepancyType: DiscrepancyTypeSchema,
  gateState: z.string(),
  classroomState: z.string(),
  gateEntryId: z.string().uuid().nullable(),
  classResultId: z.string().uuid().nullable(),
  classSessionId: z.string().uuid(),
  status: DiscrepancyStatusSchema,
  assignedTo: z.string().uuid().nullable(),
  assignedToName: z.string().nullable().optional(),
  reason: z.string().nullable(),
  notes: z.string().nullable().optional(),
  correctionId: z.string().uuid().nullable().optional(),
  version: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
}).strict();

export type DiscrepancyItem = z.infer<typeof DiscrepancyItemSchema>;

/**
 * Página de resultados de discrepancias.
 */
export const DiscrepancyPageSchema = z.object({
  items: z.array(DiscrepancyItemSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
}).strict();

export type DiscrepancyPage = z.infer<typeof DiscrepancyPageSchema>;

/**
 * Entrada para actualizar, investigar o resolver una discrepancia (RF-SUP-04).
 */
export const UpdateDiscrepancyInputSchema = z
  .object({
    status: DiscrepancyStatusSchema.optional(),
    assignedTo: z.string().uuid().nullable().optional(),
    notes: z.string().max(2000).optional(),
    reason: z.string().max(1000).optional(),
    correctionId: z.string().uuid().nullable().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict()
  .refine(
    (data) => {
      if (data.status === 'RESOLVED' || data.status === 'DISMISSED') {
        return typeof data.reason === 'string' && data.reason.trim().length > 0;
      }
      return true;
    },
    {
      message: 'El motivo es obligatorio al resolver o descartar una discrepancia',
      path: ['reason'],
    }
  );

export type UpdateDiscrepancyInput = z.infer<typeof UpdateDiscrepancyInputSchema>;

/**
 * Tipos de eventos auditables en la línea de tiempo de la sesión (RF-SUP-05).
 */
export const SessionHistoryEventTypeSchema = z.enum([
  'SESSION_OPENED',
  'PRESENCE_RECORDED',
  'TRANSFER_REQUESTED',
  'TRANSFER_ACCEPTED',
  'TRANSFER_CANCELLED',
  'SESSION_CLOSED',
  'SESSION_REOPENED',
  'CORRECTION_APPLIED',
]);

export type SessionHistoryEventType = z.infer<typeof SessionHistoryEventTypeSchema>;

/**
 * Evento individual de trazabilidad en la historia de la sesión.
 */
export const SessionHistoryEventSchema = z
  .object({
    eventId: z.string(),
    eventType: SessionHistoryEventTypeSchema,
    occurredAt: z.string(),
    actorId: z.string().uuid(),
    actorName: z.string(),
    details: z.record(z.any()).optional(),
  })
  .strict();

export type SessionHistoryEvent = z.infer<typeof SessionHistoryEventSchema>;

/**
 * Reconstrucción integral de la línea de tiempo e historial de responsables de una sesión (RF-SUP-05).
 */
export const SessionHistorySchema = z
  .object({
    sessionId: z.string().uuid(),
    schoolId: z.string().uuid(),
    sectionId: z.string().uuid(),
    sectionName: z.string(),
    schoolDay: z.string(),
    currentState: z.string(),
    currentClosureCycle: z.number().int().positive(),
    timeline: z.array(SessionHistoryEventSchema),
  })
  .strict();

export type SessionHistory = z.infer<typeof SessionHistorySchema>;
