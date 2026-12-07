import { z } from 'zod';
import { StudentSchema, StudentPageSchema, StudentPage } from './student.js';
import { ClassSessionStateSchema, ClassSessionState } from './classroom.js';

export const AttendanceStateSchema = z.enum([
  'ENTRY',
  'PRESENT',
  'ABSENT',
  'EXEMPT',
  'PENDING',
  'PENDING_REVIEW',
  'INVALIDATED',
]);
export type AttendanceState = z.infer<typeof AttendanceStateSchema>;

export const PunctualitySchema = z.enum(['ON_TIME', 'LATE', 'UNDETERMINED']);
export type Punctuality = z.infer<typeof PunctualitySchema>;

export const JustificationStateSchema = z.enum(['NONE', 'PENDING', 'JUSTIFIED', 'REJECTED']);
export type JustificationState = z.infer<typeof JustificationStateSchema>;

export const PortalAttendanceRecordSchema = z
  .object({
    id: z.string().uuid(),
    context: z.enum(['GATE', 'CLASS']),
    studentId: z.string().uuid(),
    schoolDay: z.string(),
    state: AttendanceStateSchema,
    punctuality: PunctualitySchema.nullable().optional(),
    justification: JustificationStateSchema,
    recordedAt: z.string().nullable().optional(),
  })
  .strict();

export type PortalAttendanceRecord = z.infer<typeof PortalAttendanceRecordSchema>;

export const GateMissingStateSchema = z.enum([
  'PENDING',
  'NO_ENTRY',
  'EXEMPT',
  'REQUIRES_REVIEW',
]);
export type GateMissingState = z.infer<typeof GateMissingStateSchema>;


export const DailyHistorySchema = z
  .object({
    studentId: z.string().uuid(),
    studentLabel: z.string(),
    schoolDay: z.string(),
    sectionLabel: z.string(),
    isSchoolDay: z.boolean(),
    gate: PortalAttendanceRecordSchema.nullable(),
    gateMissingState: GateMissingStateSchema.nullable(),
    classroom: PortalAttendanceRecordSchema.nullable(),
    classSessionState: ClassSessionStateSchema.nullable(),
  })
  .strict();

export type DailyHistory = z.infer<typeof DailyHistorySchema>;

export const FamilySummaryQuerySchema = z
  .object({
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    academicYearId: z.string().uuid().optional(),
  })
  .strict();

export type FamilySummaryQuery = z.infer<typeof FamilySummaryQuerySchema>;

export const PunctualitySummarySchema = z
  .object({
    onTime: z.number().int().nonnegative(),
    late: z.number().int().nonnegative(),
    undetermined: z.number().int().nonnegative(),
    lateRate: z.number().nullable(),
  })
  .strict();

export type PunctualitySummary = z.infer<typeof PunctualitySummarySchema>;

export const ClassroomSummarySchema = z
  .object({
    totalEvaluatedSessions: z.number().int().nonnegative(),
    present: z.number().int().nonnegative(),
    absent: z.number().int().nonnegative(),
    absentJustified: z.number().int().nonnegative(),
    absentUnjustified: z.number().int().nonnegative(),
    exempt: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    attendanceRate: z.number().nullable(),
    coverageRate: z.number().nullable(),
    punctuality: PunctualitySummarySchema,
  })
  .strict();

export type ClassroomSummary = z.infer<typeof ClassroomSummarySchema>;

export const GateSummarySchema = z
  .object({
    totalEvaluatedDays: z.number().int().nonnegative(),
    entries: z.number().int().nonnegative(),
    noEntry: z.number().int().nonnegative(),
    exempt: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    entryRate: z.number().nullable(),
    punctuality: PunctualitySummarySchema,
  })
  .strict();

export type GateSummary = z.infer<typeof GateSummarySchema>;

export const FamilySummarySchema = z
  .object({
    studentId: z.string().uuid(),
    studentLabel: z.string(),
    sectionLabel: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    classroom: ClassroomSummarySchema,
    gate: GateSummarySchema,
    computedAt: z.string(),
  })
  .strict();

export type FamilySummary = z.infer<typeof FamilySummarySchema>;

export const CalendarGateStateSchema = z.enum([
  'ENTRY',
  'NO_ENTRY',
  'EXEMPT',
  'PENDING',
  'REQUIRES_REVIEW',
  'NOT_APPLICABLE',
  'FUTURE',
]);
export type CalendarGateState = z.infer<typeof CalendarGateStateSchema>;

export const CalendarClassroomStateSchema = z.enum([
  'PRESENT',
  'ABSENT',
  'EXEMPT',
  'PENDING',
  'REQUIRES_REVIEW',
  'NOT_APPLICABLE',
  'FUTURE',
]);
export type CalendarClassroomState = z.infer<typeof CalendarClassroomStateSchema>;

export const CalendarGateDayIndicatorSchema = z
  .object({
    state: CalendarGateStateSchema,
    label: z.string(),
    icon: z.string(),
    punctuality: PunctualitySchema.nullable().optional(),
    recordedAt: z.string().nullable().optional(),
  })
  .strict();
export type CalendarGateDayIndicator = z.infer<typeof CalendarGateDayIndicatorSchema>;

export const CalendarClassroomDayIndicatorSchema = z
  .object({
    state: CalendarClassroomStateSchema,
    label: z.string(),
    icon: z.string(),
    punctuality: PunctualitySchema.nullable().optional(),
    justification: JustificationStateSchema.optional(),
  })
  .strict();
export type CalendarClassroomDayIndicator = z.infer<typeof CalendarClassroomDayIndicatorSchema>;

export const FamilyCalendarDaySchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dayOfWeek: z.number().int().min(1).max(7),
    isSchoolDay: z.boolean(),
    dayType: z.enum(['REGULAR', 'WEEKEND', 'HOLIDAY', 'RECESS', 'SUSPENSION', 'NOT_ENROLLED']),
    dayTypeLabel: z.string(),
    isFuture: z.boolean(),
    gate: CalendarGateDayIndicatorSchema,
    classroom: CalendarClassroomDayIndicatorSchema,
    notes: z.string().nullable().optional(),
  })
  .strict();
export type FamilyCalendarDay = z.infer<typeof FamilyCalendarDaySchema>;

export const CalendarLegendItemSchema = z
  .object({
    code: z.string(),
    context: z.enum(['GATE', 'CLASS', 'GENERAL']),
    label: z.string(),
    description: z.string(),
    icon: z.string(),
  })
  .strict();
export type CalendarLegendItem = z.infer<typeof CalendarLegendItemSchema>;

export const DEFAULT_CALENDAR_LEGEND: CalendarLegendItem[] = [
  {
    code: 'GATE_ENTRY_ON_TIME',
    context: 'GATE',
    label: 'Ingreso puntual',
    description: 'Estudiante ingresó al colegio antes del límite de puntualidad',
    icon: 'check-circle',
  },
  {
    code: 'GATE_ENTRY_LATE',
    context: 'GATE',
    label: 'Ingreso tarde',
    description: 'Estudiante ingresó al colegio con tardanza registrada',
    icon: 'clock-alert',
  },
  {
    code: 'GATE_NO_ENTRY',
    context: 'GATE',
    label: 'Sin ingreso registrado',
    description: 'Jornada cerrada de puerta sin registro de entrada del menor',
    icon: 'x-circle',
  },
  {
    code: 'GATE_EXEMPT',
    context: 'GATE',
    label: 'Exonerado de ingreso',
    description: 'Estudiante cuenta con exención formal aprobada para el ingreso general',
    icon: 'shield-check',
  },
  {
    code: 'GATE_PENDING',
    context: 'GATE',
    label: 'Ingreso en curso / pendiente',
    description: 'Jornada de puerta abierta o en espera de consolidación',
    icon: 'hourglass',
  },
  {
    code: 'CLASS_PRESENT_ON_TIME',
    context: 'CLASS',
    label: 'Presente en aula (puntual)',
    description: 'Asistencia confirmada al inicio de la jornada escolar en aula',
    icon: 'user-check',
  },
  {
    code: 'CLASS_PRESENT_LATE',
    context: 'CLASS',
    label: 'Presente en aula (tarde)',
    description: 'Asistencia registrada con tardanza en el aula',
    icon: 'user-clock',
  },
  {
    code: 'CLASS_ABSENT_UNJUSTIFIED',
    context: 'CLASS',
    label: 'Falta injustificada',
    description: 'Ausencia en sesión de aula cerrada sin justificación aprobada',
    icon: 'user-x',
  },
  {
    code: 'CLASS_ABSENT_JUSTIFIED',
    context: 'CLASS',
    label: 'Falta justificada',
    description: 'Ausencia con justificación formal aprobada por la institución',
    icon: 'file-text',
  },
  {
    code: 'CLASS_EXEMPT',
    context: 'CLASS',
    label: 'Exonerado de aula',
    description: 'Estudiante exento de asistencia en aula por disposición institucional',
    icon: 'shield-check',
  },
  {
    code: 'CLASS_PENDING',
    context: 'CLASS',
    label: 'Sesión en curso / pendiente',
    description: 'Sesión de aula abierta, no iniciada o pendiente de cierre (nunca considerada falta)',
    icon: 'hourglass',
  },
  {
    code: 'NON_SCHOOL_DAY',
    context: 'GENERAL',
    label: 'Día no lectivo / feriado / fin de semana',
    description: 'Fecha sin actividad escolar programada (no genera ausencias)',
    icon: 'calendar-off',
  },
  {
    code: 'FUTURE_DAY',
    context: 'GENERAL',
    label: 'Fecha futura',
    description: 'Jornada escolar por transcurrir',
    icon: 'calendar',
  },
];

export const FamilyCalendarQuerySchema = z
  .object({
    month: z
      .string()
      .regex(/^\d{4}-\d{2}$/, 'Formato de mes debe ser YYYY-MM')
      .optional(),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    academicYearId: z.string().uuid().optional(),
  })
  .strict();
export type FamilyCalendarQuery = z.infer<typeof FamilyCalendarQuerySchema>;

export const FamilyCalendarSchema = z
  .object({
    studentId: z.string().uuid(),
    studentLabel: z.string(),
    sectionLabel: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    days: z.array(FamilyCalendarDaySchema),
    legend: z.array(CalendarLegendItemSchema),
    computedAt: z.string(),
  })
  .strict();
export type FamilyCalendar = z.infer<typeof FamilyCalendarSchema>;

export const FamilyHistoryQuerySchema = z
  .object({
    month: z
      .string()
      .regex(/^\d{4}-\d{2}$/, 'Formato de mes debe ser YYYY-MM')
      .optional(),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    academicYearId: z.string().uuid().optional(),
    sectionId: z.string().uuid().optional(),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(100).default(20).optional(),
  })
  .strict();
export type FamilyHistoryQuery = z.infer<typeof FamilyHistoryQuerySchema>;

export const RelevantCorrectionSchema = z
  .object({
    id: z.string().uuid(),
    type: z.string(),
    appliedAt: z.string(),
    reason: z.string(),
  })
  .strict();
export type RelevantCorrection = z.infer<typeof RelevantCorrectionSchema>;

export const FamilyHistoryItemSchema = z
  .object({
    schoolDay: z.string(),
    sectionId: z.string().uuid(),
    sectionName: z.string(),
    isSchoolDay: z.boolean(),
    gate: PortalAttendanceRecordSchema.nullable(),
    gateMissingState: GateMissingStateSchema.nullable(),
    classroom: PortalAttendanceRecordSchema.nullable(),
    classSessionState: ClassSessionStateSchema.nullable(),
    relevantCorrection: RelevantCorrectionSchema.nullable().optional(),
  })
  .strict();
export type FamilyHistoryItem = z.infer<typeof FamilyHistoryItemSchema>;

export const FamilyHistoryPageSchema = z
  .object({
    studentId: z.string().uuid(),
    studentLabel: z.string(),
    currentSectionLabel: z.string(),
    items: z.array(FamilyHistoryItemSchema),
    nextCursor: z.string().nullable(),
    totalCount: z.number().int().nonnegative(),
  })
  .strict();
export type FamilyHistoryPage = z.infer<typeof FamilyHistoryPageSchema>;

export const CreateExportInputSchema = z
  .object({
    format: z.enum(['PDF', 'CSV']).default('CSV'),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
  })
  .strict();
export type CreateExportInput = z.infer<typeof CreateExportInputSchema>;

export const ExportReceiptSchema = z
  .object({
    exportId: z.string().uuid(),
    studentId: z.string().uuid(),
    studentLabel: z.string(),
    fileName: z.string(),
    format: z.enum(['PDF', 'CSV']),
    downloadToken: z.string(),
    expiresAt: z.string(),
    status: z.enum(['PENDING', 'READY', 'FAILED', 'EXPIRED']),
  })
  .strict();
export type ExportReceipt = z.infer<typeof ExportReceiptSchema>;

export const DownloadExportResultSchema = z
  .object({
    fileName: z.string(),
    mimeType: z.string(),
    fileContent: z.string(),
  })
  .strict();
export type DownloadExportResult = z.infer<typeof DownloadExportResultSchema>;

// ============================================================================
// ST-26 Portal familiar consolidado (DEC-20 + DEC-23, solo lectura)
// ============================================================================

export const PortalPublicNoticeSchema = z
  .object({
    context: z.enum(['GATE', 'CLASS']),
    kind: z.enum(['JUSTIFICATION', 'CORRECTION']),
    title: z.string(),
    appliedAt: z.string().nullable(),
  })
  .strict();
export type PortalPublicNotice = z.infer<typeof PortalPublicNoticeSchema>;

export const PortalGateStateSchema = z.enum([
  'ENTRY',
  'NO_ENTRY',
  'EXEMPT',
  'PENDING',
  'REQUIRES_REVIEW',
  'NOT_APPLICABLE',
  'FUTURE',
  'DISABLED',
]);
export type PortalGateState = z.infer<typeof PortalGateStateSchema>;

export const PortalClassStateSchema = z.enum([
  'PRESENT',
  'ABSENT',
  'EXEMPT',
  'PENDING',
  'REQUIRES_REVIEW',
  'NOT_APPLICABLE',
  'FUTURE',
  'DISABLED',
]);
export type PortalClassState = z.infer<typeof PortalClassStateSchema>;

export const PortalDayDetailSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dayOfWeek: z.number().int().min(1).max(7),
    isSchoolDay: z.boolean(),
    dayType: z.enum(['REGULAR', 'WEEKEND', 'HOLIDAY', 'RECESS', 'SUSPENSION', 'NOT_ENROLLED']),
    dayTypeLabel: z.string(),
    holidayName: z.string().nullable(),
    isFuture: z.boolean(),
    sectionLabel: z.string(),
    isHistoricalSection: z.boolean(),
    gate: z
      .object({
        state: PortalGateStateSchema,
        label: z.string(),
        punctuality: PunctualitySchema.nullable(),
        recordedAt: z.string().nullable(),
        localTime: z.string().nullable(),
      })
      .strict(),
    classroom: z
      .object({
        state: PortalClassStateSchema,
        label: z.string(),
        punctuality: PunctualitySchema.nullable(),
        justification: JustificationStateSchema,
        recordedAt: z.string().nullable(),
        localTime: z.string().nullable(),
      })
      .strict(),
    publicNotices: z.array(PortalPublicNoticeSchema),
  })
  .strict();
export type PortalDayDetail = z.infer<typeof PortalDayDetailSchema>;

export const PortalMonthOptionSchema = z
  .object({
    ym: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    year: z.number().int(),
    month: z.number().int().min(1).max(12),
    label: z.string(),
    shortLabel: z.string(),
  })
  .strict();
export type PortalMonthOption = z.infer<typeof PortalMonthOptionSchema>;

export const PortalMilestoneSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    kind: z.enum(['SECTION_CHANGE', 'JUSTIFICATION', 'CORRECTION', 'PENDING', 'HOLIDAY']),
    label: z.string(),
  })
  .strict();
export type PortalMilestone = z.infer<typeof PortalMilestoneSchema>;

export const PortalMonthSummarySchema = z
  .object({
    schoolDaysElapsed: z.number().int().nonnegative(),
    holidaysCount: z.number().int().nonnegative(),
    noticesCount: z.number().int().nonnegative(),
    pendingCount: z.number().int().nonnegative(),
    gate: z
      .object({
        entries: z.number().int().nonnegative(),
        onTime: z.number().int().nonnegative(),
        late: z.number().int().nonnegative(),
        noEntry: z.number().int().nonnegative(),
        pending: z.number().int().nonnegative(),
        exempt: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    classroom: z
      .object({
        present: z.number().int().nonnegative(),
        onTime: z.number().int().nonnegative(),
        late: z.number().int().nonnegative(),
        absent: z.number().int().nonnegative(),
        absentJustified: z.number().int().nonnegative(),
        absentUnjustified: z.number().int().nonnegative(),
        pending: z.number().int().nonnegative(),
        exempt: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type PortalMonthSummary = z.infer<typeof PortalMonthSummarySchema>;

export const PortalLinkedStudentSchema = z
  .object({
    id: z.string().uuid(),
    code: z.string(),
    givenNames: z.string(),
    familyNames: z.string(),
    fullName: z.string(),
    sectionLabel: z.string(),
    shiftName: z.string().nullable(),
    relationship: z.string(),
    isPrimaryContact: z.boolean(),
    linkValidFrom: z.string(),
    linkValidTo: z.string().nullable(),
    academicYearName: z.string().nullable(),
    academicYearStart: z.string().nullable(),
    academicYearEnd: z.string().nullable(),
  })
  .strict();
export type PortalLinkedStudent = z.infer<typeof PortalLinkedStudentSchema>;

export const PortalProfileSchema = z
  .object({
    school: z
      .object({
        id: z.string().uuid(),
        name: z.string(),
        timezone: z.string(),
        today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        gateEnabled: z.boolean(),
        classEnabled: z.boolean(),
        supportContact: z.string().nullable(),
      })
      .strict(),
    guardian: z
      .object({
        id: z.string().uuid(),
        fullName: z.string(),
        givenNames: z.string(),
        familyNames: z.string(),
        email: z.string().nullable(),
        phone: z.string().nullable(),
        isPrimaryContactAny: z.boolean(),
      })
      .strict(),
    students: z.array(PortalLinkedStudentSchema),
    computedAt: z.string(),
  })
  .strict();
export type PortalProfile = z.infer<typeof PortalProfileSchema>;

export interface PortalHistoryRequest {
  academicYearId?: string;
}

export const PortalOverviewSchema = z
  .object({
    school: z
      .object({
        id: z.string().uuid(),
        name: z.string(),
        timezone: z.string(),
        today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        gateEnabled: z.boolean(),
        classEnabled: z.boolean(),
      })
      .strict(),
    student: z
      .object({
        id: z.string().uuid(),
        code: z.string(),
        givenNames: z.string(),
        familyNames: z.string(),
        fullName: z.string(),
        sectionLabel: z.string(),
        shiftName: z.string().nullable(),
        academicYearName: z.string().nullable(),
      })
      .strict(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    availableMonths: z.array(PortalMonthOptionSchema),
    history: z.object({
      selectedYearId: z.string().uuid().nullable(),
      years: z.array(z.object({ id: z.string().uuid(), name: z.string() }).strict()),
    }).strict().optional(),
    todayRecord: PortalDayDetailSchema,
    weekStrip: z.array(PortalDayDetailSchema),
    recentRecords: z.array(PortalDayDetailSchema),
    calendarDays: z.array(PortalDayDetailSchema),
    monthSummary: PortalMonthSummarySchema,
    milestones: z.array(PortalMilestoneSchema),
    computedAt: z.string(),
  })
  .strict();
export type PortalOverview = z.infer<typeof PortalOverviewSchema>;



