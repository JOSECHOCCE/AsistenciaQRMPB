import { z } from 'zod';

export const SchoolConfigSchema = z
  .object({
    name: z.string().min(1).max(150),
    timezone: z.literal('America/Lima'),
    supportContact: z.string().max(250),
    version: z.number().int().min(1),
  })
  .strict();

export type SchoolConfig = z.infer<typeof SchoolConfigSchema>;

export const SchoolConfigInputSchema = z
  .object({
    name: z.string().min(1, { message: 'El nombre es obligatorio' }).max(150),
    supportContact: z.string().max(250, { message: 'El contacto de soporte no puede exceder 250 caracteres' }),
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser un entero >= 1' }),
    reason: z.string().min(10, { message: 'El motivo debe tener al menos 10 caracteres' }).max(1000).optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en SchoolConfigInput' });

export type SchoolConfigInput = z.infer<typeof SchoolConfigInputSchema>;

export const YearStatusEnumSchema = z.enum(['DRAFT', 'OPEN', 'ACTIVE', 'INACTIVE', 'CLOSED']);
export type YearStatusEnum = z.infer<typeof YearStatusEnumSchema>;

export const YearInputSchema = z
  .object({
    name: z.string().min(1, { message: 'El nombre del año es obligatorio' }).max(50),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate debe tener formato YYYY-MM-DD' }),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate debe tener formato YYYY-MM-DD' }),
  })
  .strict({ message: 'No se permiten campos adicionales en YearInput' })
  .refine((data) => data.startDate < data.endDate, {
    message: 'startDate debe ser anterior a endDate',
    path: ['endDate'],
  });

export type YearInput = z.infer<typeof YearInputSchema>;

export const YearSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    status: YearStatusEnumSchema,
    version: z.number().int().min(1),
  })
  .strict();

export type Year = z.infer<typeof YearSchema>;

export const YearPatchSchema = z
  .object({
    name: z.string().min(1).max(50).optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    status: YearStatusEnumSchema.optional(),
    expectedVersion: z.number().int().min(1),
    reason: z.string().min(10).max(1000).optional(),
  })
  .strict()
  .refine(
    (data) => {
      if (data.startDate && data.endDate) {
        return data.startDate < data.endDate;
      }
      return true;
    },
    { message: 'startDate debe ser anterior a endDate', path: ['endDate'] }
  );

export type YearPatch = z.infer<typeof YearPatchSchema>;

export const YearPageSchema = z
  .object({
    items: z.array(YearSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export type YearPage = z.infer<typeof YearPageSchema>;

export const StructureKindEnumSchema = z.enum([
  'LEVEL',
  'GRADE',
  'SHIFT',
  'SECTION',
  'ROOM',
  'GATE_POINT',
]);

export type StructureKindEnum = z.infer<typeof StructureKindEnumSchema>;

export const StructureInputSchema = z
  .object({
    kind: StructureKindEnumSchema,
    name: z.string().min(1, { message: 'El nombre es obligatorio' }).max(100),
    academicYearId: z.string().uuid().optional(),
    levelId: z.string().uuid().optional(),
    gradeId: z.string().uuid().optional(),
    shiftId: z.string().uuid().optional(),
    code: z.string().max(50).optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en StructureInput' });

export type StructureInput = z.infer<typeof StructureInputSchema>;

export const StructureItemSchema = z
  .object({
    id: z.string().uuid(),
    kind: StructureKindEnumSchema,
    name: z.string(),
    parentId: z.string().uuid().nullable(),
    code: z.string().optional(),
    active: z.boolean().optional(),
    academicYearId: z.string().uuid().optional(),
    shiftId: z.string().uuid().optional(),
    version: z.number().int().min(1),
  })
  .strict();

export type StructureItem = z.infer<typeof StructureItemSchema>;

export const StructurePatchSchema = z
  .object({
    name: z.string().min(1).max(100).optional(),
    active: z.boolean().optional(),
    expectedVersion: z.number().int().min(1),
    reason: z.string().min(10).max(1000).optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en StructurePatch' });

export type StructurePatch = z.infer<typeof StructurePatchSchema>;

export const StructureItemPageSchema = z
  .object({
    items: z.array(StructureItemSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export type StructureItemPage = z.infer<typeof StructureItemPageSchema>;

export const RoomAssignmentInputSchema = z
  .object({
    sectionId: z.string().uuid({ message: 'sectionId debe ser un UUID válido' }),
    roomId: z.string().uuid({ message: 'roomId debe ser un UUID válido' }),
    shiftId: z.string().uuid({ message: 'shiftId debe ser un UUID válido' }),
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'validFrom debe tener formato YYYY-MM-DD' }),
    validTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'validTo debe tener formato YYYY-MM-DD' })
      .nullable(),
  })
  .strict({ message: 'No se permiten campos adicionales en RoomAssignmentInput' })
  .refine(
    (data) => {
      if (data.validTo) {
        return data.validFrom <= data.validTo;
      }
      return true;
    },
    { message: 'validFrom no puede ser posterior a validTo', path: ['validTo'] }
  );

export type RoomAssignmentInput = z.infer<typeof RoomAssignmentInputSchema>;

export const RoomAssignmentSchema = z
  .object({
    id: z.string().uuid(),
    sectionId: z.string().uuid(),
    roomId: z.string().uuid(),
    shiftId: z.string().uuid(),
    validFrom: z.string(),
    validTo: z.string().nullable(),
    endedAt: z.string().datetime().nullable().optional(),
    version: z.number().int().min(1),
  })
  .strict();

export type RoomAssignment = z.infer<typeof RoomAssignmentSchema>;

export const RoomAssignmentPageSchema = z.object({
  items: z.array(RoomAssignmentSchema),
  nextCursor: z.string().nullable(),
}).strict();
export type RoomAssignmentPage = z.infer<typeof RoomAssignmentPageSchema>;

export const ScheduleContextEnumSchema = z.enum(['GATE', 'CLASS']);
export type ScheduleContext = z.infer<typeof ScheduleContextEnumSchema>;

export const ScheduleScopeTypeEnumSchema = z.enum(['SHIFT', 'SECTION']);
export type ScheduleScopeType = z.infer<typeof ScheduleScopeTypeEnumSchema>;

export const SchedulePunctualityModeEnumSchema = z.enum(['AT_ARRIVAL', 'ROLL_CALL']);
export type SchedulePunctualityMode = z.infer<typeof SchedulePunctualityModeEnumSchema>;

const scheduleTimeRegex = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export const ScheduleInputSchema = z
  .object({
    context: ScheduleContextEnumSchema,
    scopeType: ScheduleScopeTypeEnumSchema,
    scopeId: z.string().uuid({ message: 'scopeId debe ser un UUID válido' }),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveFrom debe tener formato YYYY-MM-DD' }),
    effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveTo debe tener formato YYYY-MM-DD' }).nullable().optional(),
    openTime: z.string().regex(scheduleTimeRegex, { message: 'openTime debe tener formato HH:mm o HH:mm:ss' }),
    lateFrom: z.string().regex(scheduleTimeRegex, { message: 'lateFrom debe tener formato HH:mm o HH:mm:ss' }),
    closeTime: z.string().regex(scheduleTimeRegex, { message: 'closeTime debe tener formato HH:mm o HH:mm:ss' }),
    punctualityMode: SchedulePunctualityModeEnumSchema,
  })
  .strict({ message: 'No se permiten campos adicionales en ScheduleInput' })
  .refine(
    (data) => {
      const norm = (t: string) => (t.length === 5 ? `${t}:00` : t);
      const o = norm(data.openTime);
      const l = norm(data.lateFrom);
      const c = norm(data.closeTime);
      return o < l && l <= c;
    },
    { message: 'Los tiempos deben cumplir: openTime < lateFrom <= closeTime', path: ['lateFrom'] }
  )
  .refine(
    (data) => {
      if (data.context === 'GATE') {
        return data.scopeType === 'SHIFT' && data.punctualityMode === 'AT_ARRIVAL';
      }
      if (data.context === 'CLASS') {
        return data.scopeType === 'SECTION' && data.punctualityMode === 'ROLL_CALL';
      }
      return true;
    },
    {
      message: 'Incoherencia entre context, scopeType y punctualityMode (GATE requiere SHIFT + AT_ARRIVAL; CLASS requiere SECTION + ROLL_CALL)',
      path: ['context'],
    }
  )
  .refine((data) => data.context !== 'CLASS', {
    message: 'El aula no requiere horarios configurados',
    path: ['context'],
  });

export type ScheduleInput = z.infer<typeof ScheduleInputSchema>;

export const ScheduleSupersedeInputSchema = z
  .object({
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveFrom debe tener formato YYYY-MM-DD' }),
    openTime: z.string().regex(scheduleTimeRegex, { message: 'openTime debe tener formato HH:mm o HH:mm:ss' }),
    lateFrom: z.string().regex(scheduleTimeRegex, { message: 'lateFrom debe tener formato HH:mm o HH:mm:ss' }),
    closeTime: z.string().regex(scheduleTimeRegex, { message: 'closeTime debe tener formato HH:mm o HH:mm:ss' }),
    expectedVersion: z.number().int().min(1),
    reason: z.string().min(10, { message: 'El motivo debe tener al menos 10 caracteres' }).max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en ScheduleSupersedeInput' })
  .refine(
    (data) => {
      const norm = (t: string) => (t.length === 5 ? `${t}:00` : t);
      const o = norm(data.openTime);
      const l = norm(data.lateFrom);
      const c = norm(data.closeTime);
      return o < l && l <= c;
    },
    { message: 'Los tiempos deben cumplir: openTime < lateFrom <= closeTime', path: ['lateFrom'] }
  );

export type ScheduleSupersedeInput = z.infer<typeof ScheduleSupersedeInputSchema>;

export const ScheduleSchema = z
  .object({
    id: z.string().uuid(),
    schoolId: z.string().uuid(),
    context: ScheduleContextEnumSchema,
    scopeType: ScheduleScopeTypeEnumSchema,
    scopeId: z.string().uuid(),
    effectiveFrom: z.string(),
    effectiveTo: z.string().nullable(),
    openTime: z.string(),
    lateFrom: z.string(),
    closeTime: z.string(),
    punctualityMode: SchedulePunctualityModeEnumSchema,
    status: z.string(),
    version: z.number().int().min(1),
    createdAt: z.string().optional(),
  })
  .strict();

export type Schedule = z.infer<typeof ScheduleSchema>;

export const SchedulePageSchema = z
  .object({
    items: z.array(ScheduleSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export type SchedulePage = z.infer<typeof SchedulePageSchema>;

export const CalendarScopeTypeEnumSchema = z.enum(['SCHOOL', 'LEVEL', 'SHIFT', 'SECTION']);
export type CalendarScopeType = z.infer<typeof CalendarScopeTypeEnumSchema>;

export const CalendarOverrideKindEnumSchema = z.enum(['SUSPENSION', 'HOLIDAY', 'NON_SCHOOL_DAY', 'MAKEUP_DAY']);
export type CalendarOverrideKind = z.infer<typeof CalendarOverrideKindEnumSchema>;

export const CalendarOverrideInputSchema = z
  .object({
    academicYearId: z.string().uuid({ message: 'academicYearId debe ser un UUID válido' }),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate debe tener formato YYYY-MM-DD' }),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate debe tener formato YYYY-MM-DD' }),
    scopeType: CalendarScopeTypeEnumSchema,
    scopeId: z.string().uuid({ message: 'scopeId debe ser un UUID válido' }).nullable().optional(),
    kind: CalendarOverrideKindEnumSchema,
    reason: z.string().min(10, { message: 'El motivo debe tener al menos 10 caracteres' }).max(255),
    isSchoolDay: z.boolean().optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en CalendarOverrideInput' })
  .refine((data) => data.startDate <= data.endDate, {
    message: 'startDate no puede ser posterior a endDate',
    path: ['endDate'],
  })
  .refine(
    (data) => {
      if (data.scopeType !== 'SCHOOL' && !data.scopeId) {
        return false;
      }
      return true;
    },
    { message: 'scopeId es requerido para ámbitos LEVEL, SHIFT o SECTION', path: ['scopeId'] }
  );

export type CalendarOverrideInput = z.infer<typeof CalendarOverrideInputSchema>;

export const CalendarOverrideSchema = z
  .object({
    id: z.string().uuid(),
    schoolId: z.string().uuid(),
    academicYearId: z.string().uuid(),
    startDate: z.string(),
    endDate: z.string(),
    scopeType: CalendarScopeTypeEnumSchema,
    scopeId: z.string().uuid().nullable(),
    kind: CalendarOverrideKindEnumSchema,
    precedence: z.number().int().min(1).max(4),
    reason: z.string(),
    isSchoolDay: z.boolean(),
    status: z.enum(['ACTIVE', 'REVOKED']),
    version: z.number().int().min(1),
    createdAt: z.string().optional(),
    revokedAt: z.string().nullable().optional(),
    revokedReason: z.string().nullable().optional(),
  })
  .strict();

export type CalendarOverride = z.infer<typeof CalendarOverrideSchema>;

export const CalendarDayViewSchema = z
  .object({
    date: z.string(),
    isSchoolDay: z.boolean(),
    dayType: z.string(),
    reason: z.string().nullable(),
    overrideId: z.string().uuid().nullable(),
    precedence: z.number().int().nullable(),
  })
  .strict();

export type CalendarDayView = z.infer<typeof CalendarDayViewSchema>;

export const CalendarViewSchema = z
  .object({
    schoolId: z.string().uuid(),
    academicYearId: z.string().uuid(),
    days: z.array(CalendarDayViewSchema),
  })
  .strict();

export type CalendarView = z.infer<typeof CalendarViewSchema>;

export const StaffRoleTypeEnumSchema = z.enum(['TUTOR', 'FIRST_REGISTRAR', 'SUBSTITUTE']);
export type StaffRoleType = z.infer<typeof StaffRoleTypeEnumSchema>;

export const StaffAssignmentInputSchema = z
  .object({
    sectionId: z.string().uuid({ message: 'sectionId debe ser un UUID válido' }),
    accountId: z.string().uuid({ message: 'accountId debe ser un UUID válido' }),
    roleType: StaffRoleTypeEnumSchema,
    weekdays: z.array(z.number().int().min(1).max(7)).nullable().optional(),
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'validFrom debe tener formato YYYY-MM-DD' }),
    validTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'validTo debe tener formato YYYY-MM-DD' })
      .nullable()
      .optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en StaffAssignmentInput' })
  .refine(
    (data) => {
      if (data.validTo) {
        return data.validFrom <= data.validTo;
      }
      return true;
    },
    { message: 'validFrom no puede ser posterior a validTo', path: ['validTo'] }
  );

export type StaffAssignmentInput = z.infer<typeof StaffAssignmentInputSchema>;

export const StaffAssignmentSchema = z
  .object({
    id: z.string().uuid(),
    schoolId: z.string().uuid(),
    sectionId: z.string().uuid(),
    accountId: z.string().uuid(),
    roleType: StaffRoleTypeEnumSchema,
    weekdays: z.array(z.number().int()).nullable(),
    validFrom: z.string(),
    validTo: z.string().nullable(),
    assignedBy: z.string().uuid(),
    status: z.enum(['ACTIVE', 'REVOKED']),
    version: z.number().int().min(1),
    createdAt: z.string().optional(),
    revokedAt: z.string().nullable().optional(),
    revokedReason: z.string().nullable().optional(),
  })
  .strict();

export type StaffAssignment = z.infer<typeof StaffAssignmentSchema>;

export const StaffAssignmentPageSchema = z
  .object({
    items: z.array(StaffAssignmentSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export type StaffAssignmentPage = z.infer<typeof StaffAssignmentPageSchema>;

