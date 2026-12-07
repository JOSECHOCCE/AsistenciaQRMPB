import { z } from 'zod';

export const StudentStatusEnumSchema = z.enum(['ACTIVE', 'INACTIVE']);
export type StudentStatus = z.infer<typeof StudentStatusEnumSchema>;

export const StudentInputSchema = z
  .object({
    code: z
      .string()
      .min(3, { message: 'El código de estudiante debe tener al menos 3 caracteres' })
      .max(50, { message: 'El código no puede exceder 50 caracteres' })
      .regex(/^[A-Za-z0-9\-_]+$/, { message: 'El código solo puede contener caracteres alfanuméricos, guiones y guiones bajos' }),
    givenNames: z
      .string()
      .min(1, { message: 'Los nombres son obligatorios' })
      .max(100, { message: 'Los nombres no pueden exceder 100 caracteres' }),
    familyNames: z
      .string()
      .min(1, { message: 'Los apellidos son obligatorios' })
      .max(100, { message: 'Los apellidos no pueden exceder 100 caracteres' }),
    documentType: z.string().max(20).optional().default('DNI'),
    documentNumber: z.string().max(30).nullable().optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en StudentInput' });

export type StudentInput = z.input<typeof StudentInputSchema>;

export const StudentUpdateInputSchema = z
  .object({
    givenNames: z.string().min(1).max(100).optional(),
    familyNames: z.string().min(1).max(100).optional(),
    documentType: z.string().max(20).optional(),
    documentNumber: z.string().max(30).nullable().optional(),
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion es requerido' }),
    reason: z
      .string()
      .min(10, { message: 'El motivo de edición debe tener al menos 10 caracteres' })
      .max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en StudentUpdateInput' });

export type StudentUpdateInput = z.infer<typeof StudentUpdateInputSchema>;

export const StudentDeactivateInputSchema = z
  .object({
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion es requerido' }),
    reason: z
      .string()
      .min(10, { message: 'El motivo de desactivación debe tener al menos 10 caracteres' })
      .max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en StudentDeactivateInput' });

export type StudentDeactivateInput = z.infer<typeof StudentDeactivateInputSchema>;

export const StudentSchema = z
  .object({
    id: z.string().uuid(),
    schoolId: z.string().uuid(),
    code: z.string(),
    givenNames: z.string(),
    familyNames: z.string(),
    documentType: z.string().nullable(),
    documentNumber: z.string().nullable(),
    status: StudentStatusEnumSchema,
    version: z.number().int().min(1),
    photoAvailable: z.boolean().optional(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .strict();

export type Student = z.infer<typeof StudentSchema>;

export const StudentPageSchema = z
  .object({
    items: z.array(StudentSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export type StudentPage = z.infer<typeof StudentPageSchema>;

export const StudentPhotoStatusEnumSchema = z.enum(['ACTIVE', 'SUPERSEDED']);
export type StudentPhotoStatus = z.infer<typeof StudentPhotoStatusEnumSchema>;

export const StudentPhotoMetadataSchema = z
  .object({
    id: z.string().uuid(),
    schoolId: z.string().uuid(),
    studentId: z.string().uuid(),
    fileHash: z.string(),
    mimeType: z.string(),
    byteSize: z.number().int(),
    status: StudentPhotoStatusEnumSchema,
    version: z.number().int(),
    createdAt: z.string().optional(),
  })
  .strict();

export type StudentPhotoMetadata = z.infer<typeof StudentPhotoMetadataSchema>;

export const SignedPhotoUrlSchema = z
  .object({
    photoId: z.string().uuid(),
    studentId: z.string().uuid(),
    url: z.string(),
    token: z.string(),
    expiresAt: z.string(),
    thumbnailUrl: z.string(),
  })
  .strict();

export type SignedPhotoUrl = z.infer<typeof SignedPhotoUrlSchema>;

export const EnrollmentStatusEnumSchema = z.enum(['ACTIVE', 'TRANSFERRED', 'CANCELLED']);
export type EnrollmentStatus = z.infer<typeof EnrollmentStatusEnumSchema>;

export const EnrollmentInputSchema = z
  .object({
    studentId: z.string().uuid(),
    academicYearId: z.string().uuid(),
    sectionId: z.string().uuid(),
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'validFrom debe tener formato YYYY-MM-DD' }),
    validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'validTo debe tener formato YYYY-MM-DD' }).nullable().optional(),
    reason: z.string().min(10, { message: 'El motivo de matrícula debe tener al menos 10 caracteres' }).max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en EnrollmentInput' });

export type EnrollmentInput = z.infer<typeof EnrollmentInputSchema>;

export const EnrollmentChangeInputSchema = z
  .object({
    newSectionId: z.string().uuid(),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveDate debe tener formato YYYY-MM-DD' }),
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion es requerido' }),
    reason: z.string().min(10, { message: 'El motivo del cambio de sección debe tener al menos 10 caracteres' }).max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en EnrollmentChangeInput' });

export type EnrollmentChangeInput = z.infer<typeof EnrollmentChangeInputSchema>;

const RosterPlacementSchema = EnrollmentInputSchema.pick({
  academicYearId: true, sectionId: true, validFrom: true,
});
export const RosterIncorporationSchema = z.union([
  RosterPlacementSchema.extend({ studentId: z.string().uuid() }),
  RosterPlacementSchema.extend({ student: StudentInputSchema }),
]);
export type RosterIncorporation = z.input<typeof RosterIncorporationSchema>;
export const RosterTransferSchema = EnrollmentChangeInputSchema.omit({ reason: true });
export type RosterTransfer = z.infer<typeof RosterTransferSchema>;

export const EnrollmentSchema = z
  .object({
    id: z.string().uuid(),
    schoolId: z.string().uuid(),
    academicYearId: z.string().uuid(),
    studentId: z.string().uuid(),
    sectionId: z.string().uuid(),
    validFrom: z.string(),
    validTo: z.string().nullable(),
    status: EnrollmentStatusEnumSchema,
    reason: z.string().nullable(),
    version: z.number().int(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .strict();

export type Enrollment = z.infer<typeof EnrollmentSchema>;

export const EnrollmentChangeResultSchema = z
  .object({
    previousEnrollment: EnrollmentSchema,
    newEnrollment: EnrollmentSchema,
  })
  .strict();

export type EnrollmentChangeResult = z.infer<typeof EnrollmentChangeResultSchema>;

export const RosterEntrySchema = z
  .object({
    enrollmentId: z.string().uuid(),
    studentId: z.string().uuid(),
    schoolId: z.string().uuid(),
    academicYearId: z.string().uuid(),
    studentCode: z.string(),
    givenNames: z.string(),
    familyNames: z.string(),
    studentStatus: StudentStatusEnumSchema,
    levelId: z.string().uuid(),
    levelCode: z.string(),
    levelName: z.string(),
    gradeId: z.string().uuid(),
    gradeCode: z.string(),
    gradeName: z.string(),
    sectionId: z.string().uuid(),
    sectionCode: z.string(),
    sectionName: z.string(),
    shiftId: z.string().uuid(),
    shiftCode: z.string(),
    shiftName: z.string(),
    validFrom: z.string(),
    validTo: z.string().nullable(),
    assignmentStatus: EnrollmentStatusEnumSchema,
    version: z.number().int(),
    photoAvailable: z.boolean().optional(),
  })
  .strict();

export type RosterEntry = z.infer<typeof RosterEntrySchema>;

export const RosterAcademicYearSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    status: z.string(),
    startDate: z.string(),
    endDate: z.string(),
  })
  .strict();

export type RosterAcademicYearSummary = z.infer<typeof RosterAcademicYearSummarySchema>;

export const RosterPageSchema = z
  .object({
    academicYear: RosterAcademicYearSummarySchema,
    effectiveDate: z.string(),
    items: z.array(RosterEntrySchema),
    nextCursor: z.string().nullable(),
    totalCount: z.number().int().min(0),
  })
  .strict();

export type RosterPage = z.infer<typeof RosterPageSchema>;

export const RosterQuerySchema = z
  .object({
    academicYearId: z.string().uuid().optional(),
    levelId: z.string().uuid().optional(),
    levelCode: z.string().min(1).max(30).optional(),
    gradeId: z.string().uuid().optional(),
    sectionId: z.string().uuid().optional(),
    shiftId: z.string().uuid().optional(),
    shift: z.enum(['morning', 'afternoon']).optional(),
    search: z.string().max(120).optional(),
    asOfDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'asOfDate debe tener formato YYYY-MM-DD' }).optional(),
    includeInactive: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().max(250).optional(),
  })
  .strict();

export type RosterQuery = z.infer<typeof RosterQuerySchema>;
