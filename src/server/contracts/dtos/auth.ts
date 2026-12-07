import { z } from 'zod';

export const LoginInputSchema = z
  .object({
    email: z.string().email({ message: 'El correo electrónico no tiene un formato válido' }),
    password: z.string().min(1, { message: 'La contraseña es obligatoria' }).max(256),
  })
  .strict({ message: 'No se permiten campos adicionales en LoginInput' });

export type LoginInput = z.infer<typeof LoginInputSchema>;

export const RoleEnumSchema = z.enum(['ADMIN', 'TEACHER', 'CONTROL_STAFF', 'GUARDIAN']);
export type RoleEnum = z.infer<typeof RoleEnumSchema>;

export const SessionViewSchema = z
  .object({
    accountId: z.string().uuid(),
    roles: z.array(RoleEnumSchema),
    mfaRequired: z.boolean(),
    mfaVerified: z.boolean(),
    expiresAt: z.string().datetime({ offset: true }),
  })
  .strict();

export type SessionView = z.infer<typeof SessionViewSchema>;

export const AckSchema = z
  .object({
    status: z.enum(['OK', 'ACCEPTED']),
    resourceId: z.string().uuid().optional(),
    version: z.number().int().min(1).optional(),
  })
  .strict();

export type Ack = z.infer<typeof AckSchema>;

export const InviteInputSchema = z
  .object({
    email: z.string().email({ message: 'El correo electrónico no tiene un formato válido' }),
    roles: z.array(RoleEnumSchema).min(1, { message: 'Debe especificar al menos un rol' }),
    guardianId: z.string().uuid({ message: 'El identificador de apoderado debe ser un UUID válido' }).optional(),
    givenNames: z.string().trim().min(1).max(100).optional(),
    familyNames: z.string().trim().min(1).max(100).optional(),
  })
  .strict({ message: 'No se permiten campos adicionales en InviteInput' });

export type InviteInput = z.infer<typeof InviteInputSchema>;

export const StaffRoleEnumSchema = z.enum(['ADMIN', 'TEACHER', 'CONTROL_STAFF']);
export type StaffRoleEnum = z.infer<typeof StaffRoleEnumSchema>;

export const StaffInviteInputSchema = z
  .object({
    email: z.string().trim().email({ message: 'El correo electrónico no tiene un formato válido' }).max(255),
    givenNames: z.string().trim().min(1, { message: 'Ingresa los nombres' }).max(100),
    familyNames: z.string().trim().min(1, { message: 'Ingresa los apellidos' }).max(100),
    roles: z.array(StaffRoleEnumSchema).min(1, { message: 'Selecciona al menos un rol de personal' }),
  })
  .strict({ message: 'No se permiten campos adicionales en StaffInviteInput' });

export type StaffInviteInput = z.infer<typeof StaffInviteInputSchema>;

export const StaffInviteResultSchema = z.object({
  status: AckSchema.shape.status,
  resourceId: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string(),
  roles: z.array(StaffRoleEnumSchema),
  expiresAt: z.string().refine(value => Number.isFinite(Date.parse(value))),
  activationUrl: z.string().nullable(),
  replayed: z.boolean(),
});

export const StaffAccountPatchSchema = z
  .object({
    roles: z.array(StaffRoleEnumSchema).min(1, { message: 'La cuenta debe conservar al menos un rol de personal' }).optional(),
    active: z.boolean().optional(),
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    reason: z.string().trim().min(10, { message: 'El motivo debe tener al menos 10 caracteres' }).max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en StaffAccountPatch' })
  .refine((v) => v.roles !== undefined || v.active !== undefined, {
    message: 'Debe indicar al menos un cambio en roles o estado de la cuenta',
  });

export type StaffAccountPatch = z.infer<typeof StaffAccountPatchSchema>;

export const StaffAccountViewSchema = z
  .object({
    id: z.string().uuid(),
    displayName: z.string(),
    email: z.string(),
    roles: z.array(RoleEnumSchema),
    active: z.boolean(),
    mfaEnabled: z.boolean(),
    version: z.number().int().min(1),
  })
  .strict();

export type StaffAccountView = z.infer<typeof StaffAccountViewSchema>;

export const StaffInvitationViewSchema = z
  .object({
    id: z.string().uuid(),
    email: z.string(),
    displayName: z.string(),
    roles: z.array(StaffRoleEnumSchema),
    createdAt: z.string(),
    expiresAt: z.string(),
  })
  .strict();

export type StaffInvitationView = z.infer<typeof StaffInvitationViewSchema>;

export const StaffDirectorySchema = z
  .object({
    schoolDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    currentAccountId: z.string().uuid(),
    mfaVerified: z.boolean(),
    items: z.array(StaffAccountViewSchema),
    invitations: z.array(StaffInvitationViewSchema),
  })
  .strict();

export type StaffDirectory = z.infer<typeof StaffDirectorySchema>;

export const InviteAcceptSchema = z
  .object({
    token: z.string().min(32, { message: 'El token debe tener al menos 32 caracteres' }).max(512),
    password: z.string().min(12, { message: 'La contraseña debe tener al menos 12 caracteres' }).max(256),
  })
  .strict({ message: 'No se permiten campos adicionales en InviteAccept' });

export type InviteAccept = z.infer<typeof InviteAcceptSchema>;

export const RecoveryInputSchema = z
  .object({
    email: z.string().email({ message: 'El correo electrónico no tiene un formato válido' }),
  })
  .strict({ message: 'No se permiten campos adicionales en RecoveryInput' });

export type RecoveryInput = z.infer<typeof RecoveryInputSchema>;

export const RecoveryCompleteSchema = z
  .object({
    token: z.string().min(32, { message: 'El token debe tener al menos 32 caracteres' }).max(512),
    newPassword: z.string().min(12, { message: 'La nueva contraseña debe tener al menos 12 caracteres' }).max(256),
  })
  .strict({ message: 'No se permiten campos adicionales en RecoveryComplete' });

export type RecoveryComplete = z.infer<typeof RecoveryCompleteSchema>;

export const AccountSchema = z
  .object({
    id: z.string().uuid(),
    displayName: z.string(),
    roles: z.array(z.string()),
    active: z.boolean(),
    version: z.number().int().min(1),
  })
  .strict();

export type Account = z.infer<typeof AccountSchema>;

export const AccountPatchSchema = z
  .object({
    roles: z.array(RoleEnumSchema).optional(),
    active: z.boolean().optional(),
    expectedVersion: z.number().int().min(1, { message: 'expectedVersion debe ser mayor o igual a 1' }),
    reason: z.string().min(10, { message: 'El motivo debe tener al menos 10 caracteres' }).max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en AccountPatch' });

export type AccountPatch = z.infer<typeof AccountPatchSchema>;

export const AccountPageSchema = z
  .object({
    items: z.array(AccountSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export type AccountPage = z.infer<typeof AccountPageSchema>;

export const ScopeTypeEnumSchema = z.enum(['SECTION', 'GATE_POINT', 'SHIFT', 'SCHOOL', 'GATE_SHIFT']);
export type ScopeTypeEnum = z.infer<typeof ScopeTypeEnumSchema>;

export const ScopeGrantInputSchema = z
  .object({
    accountId: z.string().uuid({ message: 'accountId debe ser un UUID válido' }),
    permission: z.string().min(1, { message: 'permission es obligatorio' }),
    scopeType: ScopeTypeEnumSchema,
    scopeId: z.string().uuid({ message: 'scopeId debe ser un UUID válido' }),
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'validFrom debe tener formato YYYY-MM-DD' }),
    validTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'validTo debe tener formato YYYY-MM-DD' })
      .nullable(),
    reason: z.string().min(10, { message: 'El motivo debe tener al menos 10 caracteres' }).max(1000),
  })
  .strict({ message: 'No se permiten campos adicionales en ScopeGrantInput' });

export type ScopeGrantInput = z.infer<typeof ScopeGrantInputSchema>;

export const ScopeGrantSchema = z
  .object({
    id: z.string().uuid(),
    accountId: z.string().uuid(),
    permission: z.string(),
    scopeType: z.string(),
    scopeId: z.string().uuid(),
    validFrom: z.string(),
    validTo: z.string().nullable(),
    version: z.number().int().min(1),
  })
  .strict();

export type ScopeGrant = z.infer<typeof ScopeGrantSchema>;

export const MfaInputSchema = z
  .object({
    code: z.string().regex(/^[0-9]{6}$/, { message: 'El código MFA debe contener exactamente 6 dígitos numéricos' }),
  })
  .strict({ message: 'No se permiten campos adicionales en MfaInput' });

export type MfaInput = z.infer<typeof MfaInputSchema>;

export const MfaSetupSchema = z
  .object({
    enrollmentId: z.string().uuid(),
    provisioningUri: z.string(),
    expiresAt: z.string().datetime({ offset: true }),
  })
  .strict();

export type MfaSetup = z.infer<typeof MfaSetupSchema>;



