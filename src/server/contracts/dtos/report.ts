import { z } from 'zod';

export const ReportContextFilterSchema = z.enum(['CLASSROOM', 'GATE', 'BOTH']);
export type ReportContextFilter = z.infer<typeof ReportContextFilterSchema>;

export const ReportSummaryQuerySchema = z
  .object({
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    context: ReportContextFilterSchema.optional().default('BOTH'),
    sectionId: z.string().uuid().optional(),
    studentId: z.string().uuid().optional(),
    academicYearId: z.string().uuid().optional(),
  })
  .strict();

export type ReportSummaryQuery = z.input<typeof ReportSummaryQuerySchema>;
export type ReportSummaryQueryParsed = z.output<typeof ReportSummaryQuerySchema>;

export const PunctualityIndicatorsSchema = z
  .object({
    onTime: z.number().int().nonnegative(),
    late: z.number().int().nonnegative(),
    undetermined: z.number().int().nonnegative(),
    classifiableTotal: z.number().int().nonnegative(),
    lateRate: z.number().nullable(), // 100 * late / (late + onTime) o null si late + onTime === 0
  })
  .strict();

export type PunctualityIndicators = z.infer<typeof PunctualityIndicatorsSchema>;

export const ClassroomAttendanceIndicatorsSchema = z
  .object({
    present: z.number().int().nonnegative(),
    absent: z.number().int().nonnegative(),
    absentJustified: z.number().int().nonnegative(),
    absentUnjustified: z.number().int().nonnegative(),
    exempt: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    concludedTotal: z.number().int().nonnegative(), // present + absent
    attendanceRate: z.number().nullable(), // 100 * present / (present + absent) o null si present + absent === 0
    coverageRate: z.number().nullable(), // 100 * (present + absent) / (present + absent + pending) o null si total === 0
    punctuality: PunctualityIndicatorsSchema,
  })
  .strict();

export type ClassroomAttendanceIndicators = z.infer<typeof ClassroomAttendanceIndicatorsSchema>;

export const GateAttendanceIndicatorsSchema = z
  .object({
    entries: z.number().int().nonnegative(),
    noEntry: z.number().int().nonnegative(),
    exempt: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    concludedTotal: z.number().int().nonnegative(), // entries + noEntry
    entryRate: z.number().nullable(), // 100 * entries / (entries + noEntry) o null si entries + noEntry === 0
    punctuality: PunctualityIndicatorsSchema,
  })
  .strict();

export type GateAttendanceIndicators = z.infer<typeof GateAttendanceIndicatorsSchema>;

export const ReportMethodologySchema = z
  .object({
    classroomFormula: z.string(),
    coverageFormula: z.string(),
    gateFormula: z.string(),
    punctualityFormula: z.string(),
    zeroDenominatorRule: z.string(),
    justifiedAbsenceRule: z.string(),
  })
  .strict();

export type ReportMethodology = z.infer<typeof ReportMethodologySchema>;

export const SummaryPageScopeSchema = z
  .object({
    sectionId: z.string().uuid().nullable().optional(),
    sectionLabel: z.string().nullable().optional(),
    studentId: z.string().uuid().nullable().optional(),
    studentLabel: z.string().nullable().optional(),
  })
  .strict();

export type SummaryPageScope = z.infer<typeof SummaryPageScopeSchema>;

export const SummaryPagePeriodSchema = z
  .object({
    from: z.string(),
    to: z.string(),
  })
  .strict();

export type SummaryPagePeriod = z.infer<typeof SummaryPagePeriodSchema>;

export const StaffSnapshotItemSchema = z
  .object({
    sectionId: z.string().uuid(),
    sectionName: z.string(),
    tutorId: z.string().uuid().nullable().optional(),
    tutorName: z.string().nullable().optional(),
  })
  .strict();

export type StaffSnapshotItem = z.infer<typeof StaffSnapshotItemSchema>;

export const SummaryPageSchema = z
  .object({
    schoolId: z.string().uuid(),
    academicYearId: z.string().uuid(),
    period: SummaryPagePeriodSchema,
    scope: SummaryPageScopeSchema,
    totalStudents: z.number().int().nonnegative(),
    totalSchoolDays: z.number().int().nonnegative(),
    classroom: ClassroomAttendanceIndicatorsSchema.nullable(),
    gate: GateAttendanceIndicatorsSchema.nullable(),
    staffSnapshots: z.array(StaffSnapshotItemSchema).optional(),
    methodology: ReportMethodologySchema,
    generatedAt: z.string(),
    generatedBy: z.string().uuid(),
  })
  .strict();

export type SummaryPage = z.infer<typeof SummaryPageSchema>;

export const ReportDetailQuerySchema = z
  .object({
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    sectionId: z.string().uuid().optional(),
    studentId: z.string().uuid().optional(),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(100).default(50).optional(),
  })
  .strict();

export type ReportDetailQuery = z.input<typeof ReportDetailQuerySchema>;
export type ReportDetailQueryParsed = z.output<typeof ReportDetailQuerySchema>;

export const SessionStaffSnapshotSchema = z
  .object({
    openedBy: z.string().uuid().nullable().optional(),
    openedByName: z.string().nullable().optional(),
    closedBy: z.string().uuid().nullable().optional(),
    closedByName: z.string().nullable().optional(),
  })
  .strict();

export type SessionStaffSnapshot = z.infer<typeof SessionStaffSnapshotSchema>;

export const AttendanceDetailItemSchema = z
  .object({
    studentId: z.string().uuid(),
    studentCode: z.string(),
    studentLabel: z.string(),
    givenNames: z.string().optional(),
    familyNames: z.string().optional(),
    schoolDay: z.string(),
    sectionId: z.string().uuid(),
    sectionName: z.string(),
    isSchoolDay: z.boolean(),
    gate: z
      .object({
        state: z.string(),
        punctuality: z.string(),
        recordedAt: z.string().nullable().optional(),
        method: z.string().optional(),
      })
      .nullable(),
    gateMissingState: z.string().nullable(),
    classroom: z
      .object({
        presence: z.string(),
        punctuality: z.string(),
        justification: z.string(),
        recordedAt: z.string().nullable().optional(),
        method: z.string().optional(),
      })
      .nullable(),
    classSessionState: z.string().nullable(),
    staffSnapshot: SessionStaffSnapshotSchema.nullable().optional(),
  })
  .strict();

export type AttendanceDetailItem = z.infer<typeof AttendanceDetailItemSchema>;

export interface UntakenClassroomList {
  schoolDay: string;
  sectionId: string;
  sectionName: string;
  expectedCount: number;
}

export const DailyHistoryPageSchema = z
  .object({
    items: z.array(AttendanceDetailItemSchema),
    nextCursor: z.string().nullable(),
    totalCount: z.number().int().nonnegative(),
  })
  .strict();

export type DailyHistoryPage = z.infer<typeof DailyHistoryPageSchema>;

export const ReportExportFormatSchema = z.enum(['CSV', 'PDF', 'XLSX']);
export type ReportExportFormat = z.infer<typeof ReportExportFormatSchema>;

export const CreateReportExportInputSchema = z
  .object({
    format: ReportExportFormatSchema,
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha debe ser YYYY-MM-DD')
      .optional(),
    sectionId: z.string().uuid().optional(),
    studentId: z.string().uuid().optional(),
    academicYearId: z.string().uuid().optional(),
    context: ReportContextFilterSchema.optional().default('BOTH'),
  })
  .strict();

export type CreateReportExportInput = z.input<typeof CreateReportExportInputSchema>;
export type CreateReportExportInputParsed = z.output<typeof CreateReportExportInputSchema>;

export const ReportExportReceiptSchema = z
  .object({
    exportId: z.string().uuid(),
    fileName: z.string(),
    format: ReportExportFormatSchema.or(z.literal('ZIP')),
    status: z.enum(['READY', 'EXPIRED', 'PENDING', 'FAILED']),
    downloadToken: z.string(),
    expiresAt: z.string(),
    filterSummary: z
      .object({
        from: z.string().nullable().optional(),
        to: z.string().nullable().optional(),
        sectionId: z.string().uuid().nullable().optional(),
        studentId: z.string().uuid().nullable().optional(),
        context: z.string(),
      })
      .optional(),
  })
  .strict();

export type ReportExportReceipt = z.infer<typeof ReportExportReceiptSchema>;

export const DownloadReportExportResultSchema = z
  .object({
    fileName: z.string(),
    mimeType: z.string(),
    fileContent: z.string(),
  })
  .strict();

export type DownloadReportExportResult = z.infer<typeof DownloadReportExportResultSchema>;
