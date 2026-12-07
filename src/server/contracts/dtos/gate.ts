import { z } from 'zod';

/**
 * DTO para confirmación de ingreso por puerta (RF-GAT-04).
 * Rechaza estrictamente cualquier campo no autorizado (.strict()).
 */
export const GateConfirmInputSchema = z
  .object({
    previewId: z.string().uuid({ message: 'previewId debe ser un UUID válido' }),
  })
  .strict({ message: 'No se permiten campos adicionales en GateConfirmInput' });

export type GateConfirmInput = z.infer<typeof GateConfirmInputSchema>;

export const ClosedGateArrivalInputSchema = z.object({
  gateDayId: z.string().uuid(),
  gatePointId: z.string().uuid(),
  studentCode: z.string().trim().min(2).max(64),
  declaredTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Indica una hora de llegada válida.'),
  reason: z.string().trim().min(10, 'Explica el motivo en al menos 10 caracteres.').max(500),
}).strict();

export type ClosedGateArrivalInput = z.infer<typeof ClosedGateArrivalInputSchema>;

/**
 * DTO para generación de vista previa por escaneo de QR (RF-GAT-03, RF-CLA-03).
 */
export const QrPreviewInputSchema = z
  .object({
    scanContextId: z.string().uuid({ message: 'scanContextId debe ser un UUID válido' }),
    token: z.string().min(20).max(256, { message: 'token debe tener entre 20 y 256 caracteres' }),
  })
  .strict({ message: 'No se permiten campos adicionales en QrPreviewInput' });

export type QrPreviewInput = z.infer<typeof QrPreviewInputSchema>;

/**
 * DTO para generación de vista previa manual (RF-GAT-05, RF-CLA-06).
 */
export const ManualPreviewInputSchema = z
  .object({
    scanContextId: z.string().uuid({ message: 'scanContextId debe ser un UUID válido' }),
    studentId: z.string().uuid({ message: 'studentId debe ser un UUID válido' }),
    identityVerified: z.literal(true, {
      errorMap: () => ({ message: 'identityVerified debe ser true' }),
    }),
    reason: z.string().min(5).max(500, { message: 'reason debe tener entre 5 y 500 caracteres' }),
  })
  .strict({ message: 'No se permiten campos adicionales en ManualPreviewInput' });

export type ManualPreviewInput = z.infer<typeof ManualPreviewInputSchema>;

/**
 * Ficha mínima de estudiante para vista previa de escaneo.
 */
export interface StudentMini {
  id: string;
  code: string;
  displayName: string;
  sectionLabel: string;
  photoUrl: string | null;
}

/**
 * Ficha congelada de vista previa de escaneo (ScanPreview).
 */
export interface ScanPreview {
  id: string;
  context: 'GATE' | 'CLASS';
  targetId: string;
  student: StudentMini;
  observedAt: string;
  expiresAt: string;
  punctualityMode: 'AT_ARRIVAL' | 'ROLL_CALL';
  suggestedPunctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED';
  version: number;
}

export type { Ack } from './auth.js';

/**
 * Registro unificado de asistencia (Puerta y Aula) conforme a contracts/openapi.yaml.
 */
export interface AttendanceRecord {
  id: string;
  context: 'GATE' | 'CLASS';
  studentId: string;
  schoolDay: string;
  state: 'ENTRY' | 'PRESENT' | 'ABSENT' | 'EXEMPT' | 'PENDING' | 'PENDING_REVIEW' | 'INVALIDATED';
  punctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null;
  justification: 'NONE' | 'PENDING' | 'JUSTIFIED' | 'REJECTED';
  recordedAt: string | null;
  effectiveArrivalAt: string | null;
  timeSource: 'SERVER_OBSERVED' | 'DECLARED' | 'DECLARED_CORRECTION' | 'DECLARED_CONTINGENCY' | 'NONE';
  version: number;
}

/**
 * Paginación de registros de asistencia.
 */
export interface AttendanceRecordPage {
  items: AttendanceRecord[];
  nextCursor?: string;
  total?: number;
}

/**
 * Estado calculado de un estudiante en el padrón de la jornada de puerta (RF-GAT-06).
 */
export interface GateRosterStatusItem {
  studentId: string;
  code: string;
  displayName: string;
  sectionLabel: string;
  status: 'ENTRY' | 'NO_ENTRY' | 'EXEMPT';
  punctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null;
  method: 'QR' | 'MANUAL' | 'EXCEPTIONAL' | 'CONTINGENCY' | null;
  arrivalTime: string | null;
  exempt: boolean;
  exemptionReason: string | null;
}

/**
 * Resumen consolidado del cierre de jornada escolar de puerta (RF-GAT-06).
 */
export interface GateDayClosureSummary {
  id: string;
  schoolId: string;
  schoolDay: string;
  shiftId: string;
  state: 'OPEN' | 'CLOSING' | 'CLOSED' | 'CANCELLED';
  qualityStatus: 'NORMAL' | 'REQUIRES_REVIEW' | 'CONTINGENCY';
  totalExpected: number;
  totalEntries: number;
  totalNoEntry: number;
  totalExempt: number;
  closedAt: string;
  closedBy: string | null;
  version: number;
}
