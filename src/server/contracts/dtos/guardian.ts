import { z } from 'zod';

/**
 * DTO para actualización controlada de apoderado (RF-FAM-01).
 */
export const GuardianPatchSchema = z
  .object({
    displayName: z.string().min(1, { message: 'displayName es obligatorio' }),
    expectedVersion: z
      .number()
      .int({ message: 'expectedVersion debe ser un entero' })
      .min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    reason: z.string().min(1, { message: 'reason de auditoría es obligatoria' }),
  })
  .strict({ message: 'No se permiten campos adicionales en GuardianPatch' });

export type GuardianPatch = z.infer<typeof GuardianPatchSchema>;

export const FamilyRelationshipSchema = z.enum(['Madre', 'Padre', 'Apoderado legal', 'MADRE', 'PADRE', 'LEGAL_GUARDIAN']);

export const ManualGuardianLinkInputSchema = z
  .object({
    givenNames: z.string().trim().min(1, 'Ingresa los nombres del apoderado').max(100),
    familyNames: z.string().trim().min(1, 'Ingresa los apellidos del apoderado').max(100),
    relationship: z.string().trim().min(2).max(50),
    phone: z
      .string()
      .trim()
      .min(7, 'Ingresa un número de celular válido')
      .max(25)
      .regex(/^[+0-9 ()-]+$/, 'El celular solo puede contener dígitos y prefijo +'),
    email: z
      .union([z.literal(''), z.string().trim().email('El correo no tiene un formato válido').max(255)])
      .optional(),
    documentNumber: z.string().trim().max(30).optional(),
    isPrimaryContact: z.boolean().default(true),
    studentIds: z.array(z.string().uuid()).min(1, 'Selecciona al menos un estudiante').max(12),
  })
  .strict();

export type ManualGuardianLinkInput = z.infer<typeof ManualGuardianLinkInputSchema>;

export const RevokeGuardianLinkBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    reason: z.string().trim().min(10, 'El motivo de revocación debe tener al menos 10 caracteres').max(500),
  })
  .strict();

export const RevokeFamilyCodeInputSchema = z.object({
  reason: z.string().trim().min(10, 'El motivo de revocación debe tener al menos 10 caracteres').max(500),
}).strict();

export type RevokeFamilyCodeInput = z.infer<typeof RevokeFamilyCodeInputSchema>;

export const EditGuardianContactInputSchema = z.object({
  expectedVersion: z.number().int().min(1),
  phone: z.string().trim().max(25).regex(/^[+0-9 ()-]{7,25}$/, 'Formato de celular inválido').optional(),
  email: z.string().trim().email('El correo no tiene un formato válido').max(255).optional(),
  link: z.object({
    id: z.string().uuid(),
    expectedVersion: z.number().int().min(1),
    isPrimaryContact: z.boolean(),
  }).strict().optional(),
  verified: z.literal(true, { errorMap: () => ({ message: 'Confirma la verificación del contacto.' }) }),
  reason: z.string().trim().min(10, 'El motivo del cambio debe tener al menos 10 caracteres').max(500),
}).strict().refine((value) => value.phone !== undefined || value.email !== undefined || value.link !== undefined, {
  message: 'Indica al menos un cambio de contacto.',
});

export type EditGuardianContactInput = z.infer<typeof EditGuardianContactInputSchema>;

export const IssueFamilyFlyersInputSchema = z
  .object({
    academicYearId: z.string().uuid().optional(),
    shiftId: z.string().uuid().nullable().optional(),
    levelId: z.string().uuid().nullable().optional(),
    gradeId: z.string().uuid().nullable().optional(),
    sectionId: z.string().uuid().nullable().optional(),
    studentId: z.string().uuid().nullable().optional(),
    mode: z.enum(['PENDING_ONLY', 'ALL_STUDENTS']).default('PENDING_ONLY'),
    archiveBySection: z.boolean().optional(),
    previewFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  })
  .strict();

export type IssueFamilyFlyersInput = z.infer<typeof IssueFamilyFlyersInputSchema>;

const optionalImportColumn = z.string().min(1).max(255).nullable().optional();
export const GuardianImportColumnMappingSchema = z.object({
  studentCode: optionalImportColumn,
  studentDocument: optionalImportColumn,
  guardianGivenNames: optionalImportColumn,
  guardianFamilyNames: optionalImportColumn,
  guardianPhone: optionalImportColumn,
  guardianEmail: optionalImportColumn,
  guardianDocument: optionalImportColumn,
  relationship: optionalImportColumn,
  isPrimaryContact: optionalImportColumn,
}).strict();

export type GuardianImportColumnMapping = z.infer<typeof GuardianImportColumnMappingSchema>;

export const GuardianImportFileInputSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    fileBase64: z.string().min(4).max(7_500_000), // máx ~5.5 MB decodificado
    columnMapping: GuardianImportColumnMappingSchema.optional(),
  })
  .strict();

export type GuardianImportFileInput = z.infer<typeof GuardianImportFileInputSchema>;

export const GuardianImportCommitInputSchema = GuardianImportFileInputSchema.extend({
  previewToken: z.string().min(1).max(180),
});

export const FamilyCodeRedeemSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(8, 'Ingresa el código del volante familiar')
      .max(32)
      .regex(/^[A-Za-z0-9-]+$/, 'Formato de código familiar inválido'),
    givenNames: z.string().trim().min(1, 'Ingresa tus nombres').max(100),
    familyNames: z.string().trim().min(1, 'Ingresa tus apellidos').max(100),
    relationship: z.enum(['Madre', 'Padre', 'Apoderado legal']),
    phone: z
      .string()
      .trim()
      .min(7, 'Ingresa tu número de celular')
      .max(25)
      .regex(/^[+0-9 ()-]+$/, 'Formato de celular inválido'),
    email: z.string().trim().email('Ingresa un correo electrónico válido').max(255),
    password: z.string().min(12, 'Usa una contraseña de al menos 12 caracteres').max(256),
  })
  .strict();

export type FamilyCodeRedeemInput = z.infer<typeof FamilyCodeRedeemSchema>;
