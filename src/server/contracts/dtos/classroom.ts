import { z } from 'zod';
import { StudentMini } from './gate.js';

/**
 * Estados permitidos de una sesión diaria de asistencia en aula (RF-CLA-01, RF-CLA-02, RF-CLA-09).
 */
export const ClassSessionStateSchema = z.enum(['PLANNED', 'OPEN', 'CLOSING', 'CLOSED']);
export type ClassSessionState = z.infer<typeof ClassSessionStateSchema>;

/**
 * Estados de calidad de una sesión de aula.
 */
export const ClassSessionQualityStatusSchema = z.enum(['NORMAL', 'REQUIRES_REVIEW']);
export type ClassSessionQualityStatus = z.infer<typeof ClassSessionQualityStatusSchema>;

/**
 * Vista de sesión diaria de asistencia en aula (docs/13, contracts/openapi.yaml).
 */
export interface ClassSessionView {
  attendanceEndsAt?: string | null;
  windowExpired?: boolean;
  id: string;
  schoolId: string;
  sectionId: string;
  sectionName?: string;
  gradeName?: string;
  shiftName?: string;
  schoolDay: string;
  state: ClassSessionState;
  qualityStatus: ClassSessionQualityStatus;
  ownerId: string | null;
  ownerName?: string | null;
  ownershipVersion: number;
  openedAt: string | null;
  closedAt: string | null;
  scheduleVersionId: string | null;
  rosterVersion: number;
  closureCycle?: number;
  closureHistory?: any[];
  version: number;
}

/**
 * Paginación de sesiones de aula.
 */
export interface ClassSessionPage {
  items: ClassSessionView[];
  nextCursor: string | null;
  total?: number;
}

/**
 * Item del padrón esperado de una sesión de aula (RF-CLA-01).
 */
export interface ClassRosterStudentItem {
  studentId: string;
  code: string;
  givenNames: string;
  familyNames: string;
  displayName: string;
  exempt: boolean;
  exemptionReason: string | null;
  status: string;
  attendanceState: 'PENDING' | 'PRESENT' | 'NOT_REGISTERED' | 'REQUIRES_REVIEW' | 'HISTORICAL' | 'EXEMPT';
}

/**
 * Paginación del padrón esperado de aula.
 */
export interface ClassRosterPage {
  items: ClassRosterStudentItem[];
  nextCursor: string | null;
  total?: number;
}

/**
 * DTO para cierre de sesión diaria en aula (RF-CLA-09).
 * Requiere closePreviewId y expectedVersion >= 1.
 * Rechaza estrictamente listas libres de ausentes o campos adicionales.
 */
export const CloseInputSchema = z
  .object({
    closePreviewId: z.string().uuid({ message: 'closePreviewId debe ser un UUID válido' }),
    expectedVersion: z
      .number()
      .int({ message: 'expectedVersion debe ser un entero' })
      .min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
  })
  .strict({ message: 'No se permiten campos adicionales en CloseInput' });

export type CloseInput = z.infer<typeof CloseInputSchema>;

/**
 * DTO para inicio exclusivo de sesión de aula (RF-CLA-02).
 */
export const SessionStartInputSchema = z
  .object({
    expectedVersion: z
      .number()
      .int({ message: 'expectedVersion debe ser un entero' })
      .min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
  })
  .strict({ message: 'No se permiten campos adicionales en SessionStartInput' });

export type SessionStartInput = z.infer<typeof SessionStartInputSchema>;

/**
 * DTO para apertura de contexto de escaneo de aula (RF-CLA-03).
 */
export const CreateClassScanContextInputSchema = z
  .object({
    classSessionId: z.string().uuid({ message: 'classSessionId debe ser un UUID válido' }),
    deviceInfo: z.record(z.unknown()).optional(),
    deviceLabel: z.string().max(80).optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en CreateClassScanContextInput' });

export type CreateClassScanContextInput = z.infer<typeof CreateClassScanContextInputSchema>;

/**
 * Resumen de contexto de escaneo de aula (docs/13, contracts/openapi.yaml).
 */
export interface ScanContextView {
  id: string;
  context: 'GATE' | 'CLASS';
  targetId: string;
  gatePointId: string | null;
  version: number;
}

/**
 * DTO para confirmación de presencia en aula (RF-CLA-04, RF-CLA-05).
 * Los campos anteriores se conservan para validar solicitudes heredadas;
 * el servicio solo admite UNDETERMINED y rechaza hora de llegada declarada.
 */
export const ConfirmInputSchema = z
  .object({
    previewId: z.string().uuid({ message: 'previewId debe ser un UUID válido' }),
    declaredPunctuality: z.enum(['ON_TIME', 'LATE', 'UNDETERMINED']).optional(),
    observation: z.string().max(1000, { message: 'observation no puede exceder 1000 caracteres' }).optional(),
    declaredArrivalAt: z.string().datetime({ message: 'declaredArrivalAt debe ser ISO-8601' }).optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en ConfirmInput' });

export type ConfirmInput = z.infer<typeof ConfirmInputSchema>;

/**
 * DTO para declaración o actualización de puntualidad en aula (RF-CLA-05).
 */
export const DeclarePunctualityInputSchema = z
  .object({
    punctuality: z.enum(['ON_TIME', 'LATE', 'UNDETERMINED'], {
      message: 'punctuality debe ser ON_TIME, LATE o UNDETERMINED',
    }),
    observation: z.string().max(1000, { message: 'observation no puede exceder 1000 caracteres' }).optional(),
    reason: z.string().max(1000, { message: 'reason no puede exceder 1000 caracteres' }).optional(),
    declaredArrivalAt: z.string().datetime({ message: 'declaredArrivalAt debe ser ISO-8601' }).optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en DeclarePunctualityInput' });

export type DeclarePunctualityInput = z.infer<typeof DeclarePunctualityInputSchema>;
 
/**
 * Conteo de estados para resumen de cierre (contracts/openapi.yaml Counts).
 */
export interface CloseCounts {
  present: number;
  absent: number;
  pending: number;
  exempt: number;
}

/**
 * Resumen transaccional previo al cierre de sesión de aula (RF-CLA-08, contracts/openapi.yaml ClosePreview).
 */
interface ClosePreviewBase {
  id: string;
  sessionId: string;
  sessionVersion: number;
  rosterVersion: number;
  counts: CloseCounts;
  expiresAt: string;
}

/** Los replays históricos conservan el nombre anterior sin crear un resumen nuevo. */
export type ClosePreview = ClosePreviewBase & (
  | { notRegistered: StudentMini[]; wouldBeAbsent?: never }
  | { notRegistered?: never; wouldBeAbsent: StudentMini[] }
);

/**
 * DTO para propuesta o toma de transferencia de sesión de aula (RF-CLA-10, contracts/openapi.yaml TransferInput).
 */
export const TransferInputSchema = z
  .object({
    toAccountId: z.string().uuid({ message: 'toAccountId debe ser un UUID válido' }),
    expectedVersion: z
      .number()
      .int({ message: 'expectedVersion debe ser un entero' })
      .min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    reason: z
      .string()
      .trim()
      .min(1, { message: 'reason es obligatorio' })
      .max(1000, { message: 'reason no puede exceder 1000 caracteres' }),
  })
  .strict({ message: 'No se permiten campos adicionales en TransferInput' });

export type TransferInput = z.infer<typeof TransferInputSchema>;

/**
 * Estados permitidos para una transferencia de sesión (RF-CLA-10).
 */
export const TransferStateSchema = z.enum(['PENDING', 'ACCEPTED', 'CANCELLED']);
export type TransferState = z.infer<typeof TransferStateSchema>;

/**
 * Vista de transferencia de sesión de aula (RF-CLA-10, contracts/openapi.yaml Transfer).
 */
export interface TransferView {
  id: string;
  sessionId: string;
  fromAccountId: string;
  toAccountId: string;
  state: TransferState;
  reason?: string;
  cancellationReason?: string | null;
  version: number;
}

/**
 * DTO para previsualización de reapertura administrativa de aula (RF-CLA-12, contracts/openapi.yaml).
 */
export const ReopenPreviewInputSchema = z
  .object({
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    reason: z
      .string()
      .trim()
      .min(10, { message: 'El motivo de reapertura debe tener al menos 10 caracteres' })
      .max(1000, { message: 'El motivo de reapertura no puede exceder 1000 caracteres' }),
    newOwnerId: z.string().uuid({ message: 'newOwnerId debe ser un UUID válido' }),
  })
  .strict({ message: 'No se permiten campos adicionales en ReopenPreviewInput' });

export type ReopenPreviewInput = z.infer<typeof ReopenPreviewInputSchema>;

/**
 * Resumen de impacto de reapertura administrativa de aula (RF-CLA-12, contracts/openapi.yaml).
 */
export interface ReopenPreview {
  id: string;
  sessionId: string;
  sessionVersion: number;
  newOwnerId: string;
  returnToPending: StudentMini[];
  preservedRecordIds: string[];
  expiresAt: string;
}

/**
 * DTO para confirmación y ejecución de reapertura administrativa de aula (RF-CLA-12, contracts/openapi.yaml).
 */
export const ReopenInputSchema = z
  .object({
    reopenPreviewId: z.string().uuid({ message: 'reopenPreviewId debe ser un UUID válido' }),
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
  })
  .strict({ message: 'No se permiten campos adicionales en ReopenInput' });

export type ReopenInput = z.infer<typeof ReopenInputSchema>;

/**
 * DTO para liberación inmediata de sesión abierta con 0 registros confirmados (DEC-21).
 */
export const ReleaseEmptySessionInputSchema = z
  .object({
    expectedVersion: z
      .number()
      .int({ message: 'expectedVersion debe ser un entero' })
      .min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    reason: z
      .string()
      .trim()
      .max(1000, { message: 'reason no puede exceder 1000 caracteres' })
      .optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en ReleaseEmptySessionInput' });

export type ReleaseEmptySessionInput = z.infer<typeof ReleaseEmptySessionInputSchema>;

export interface ClassroomBoardSectionItem {
  windowStatus?: 'UNCONFIGURED' | 'BEFORE' | 'ACTIVE' | 'EXPIRED' | null;
  windowStartsAt?: string | null;
  windowEndsAt?: string | null;
  sessionId: string;
  sectionId: string;
  sectionName: string;
  gradeName: string;
  levelName: string;
  shiftName: string;
  roomLabel: string | null;
  schoolDay: string;
  state: ClassSessionState;
  qualityStatus: ClassSessionQualityStatus;
  ownerId: string | null;
  ownerName: string | null;
  openedAt: string | null;
  closedAt: string | null;
  elapsedMinutes: number;
  isStale: boolean;
  expectedCount: number;
  presentCount: number;
  exemptCount: number;
  notRegisteredCount: number;
  isTutor: boolean;
  isMine: boolean;
  canStart: boolean;
  canReleaseEmpty: boolean;
  version: number;
  closureCycle: number;
}

export interface ClassroomStaffOption {
  accountId: string;
  displayName: string;
  role: 'ADMIN' | 'TEACHER';
}

export interface ClassroomBoardView {
  role: 'ADMIN' | 'TEACHER';
  schoolDay: string;
  serverNow: string;
  nextOpeningAt?: string | null;
  nextRefreshAt?: string | null;
  gateEnabled: boolean;
  classEnabled: boolean;
  channelsVersion: number;
  calendarInfo: {
    schoolDay: string;
    isSchoolDay: boolean;
    dayType: string;
    reason: string | null;
  };
  myOpenSession: ClassroomBoardSectionItem | null;
  availableSections: ClassroomBoardSectionItem[];
  lockedSections: ClassroomBoardSectionItem[];
  sessions: ClassroomBoardSectionItem[];
  kpis: {
    total: number;
    open: number;
    planned: number;
    closed: number;
    staleCount: number;
  };
  staffOptions: ClassroomStaffOption[];
}

export interface ClassroomSessionDetailView {
  session: ClassSessionView;
  roomLabel: string | null;
  levelName: string | null;
  classEnabled: boolean;
  roster: ClassRosterStudentItem[];
  results: Array<{
    id: string;
    studentId: string;
    presence: string;
    method: string;
    recordedAt: string;
    observation: string | null;
    version: number;
  }>;
  activeScanContext: ScanContextView | null;
  activePreview: {
    id: string;
    context: 'CLASS';
    targetId: string;
    student: {
      id: string;
      code: string;
      displayName: string;
      sectionLabel: string;
      photoUrl: string | null;
    };
    observedAt: string;
    expiresAt: string;
    punctualityMode: string;
    suggestedPunctuality: string;
    version: number;
    photoAvailable: boolean;
  } | null;
  canReleaseEmpty: boolean;
  isReadOnly: boolean;
}


