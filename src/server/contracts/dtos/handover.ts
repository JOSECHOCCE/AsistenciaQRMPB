import { z } from 'zod';

export const RoleTypeSchema = z.enum(['GATE_OPERATOR', 'TEACHER', 'GUARDIAN', 'ADMIN']);
export type RoleType = z.infer<typeof RoleTypeSchema>;

export const RoleGuideSchema = z.object({
  role: RoleTypeSchema,
  title: z.string().min(5),
  summary: z.string().min(10),
  prerequisites: z.array(z.string()),
  walkthroughSteps: z.array(z.string().min(5)),
  contingencySteps: z.array(z.string().min(5)),
  securityAndPrivacyRules: z.array(z.string().min(5)),
});
export type RoleGuide = z.infer<typeof RoleGuideSchema>;

export const RoleGuideCatalogSchema = z.object({
  guides: z.array(RoleGuideSchema),
});
export type RoleGuideCatalog = z.infer<typeof RoleGuideCatalogSchema>;

export const RunbookIncidentCodeSchema = z.enum([
  'INTERNET_OUTAGE',
  'DATABASE_UNAVAILABLE',
  'TEACHER_SESSION_ABANDONED',
  'QR_LOST',
  'ACCOUNT_COMPROMISED',
  'GATE_CLOSURE_DELAYED',
  'FAULTY_DEPLOYMENT',
  'QUOTA_EXHAUSTED',
]);
export type RunbookIncidentCode = z.infer<typeof RunbookIncidentCodeSchema>;

export const InstitutionalRunbookSchema = z.object({
  incidentCode: RunbookIncidentCodeSchema,
  incidentName: z.string().min(5),
  initialResponse: z.string().min(10),
  verifiableRecovery: z.string().min(10),
  responsibleRole: z.string().min(3),
});
export type InstitutionalRunbook = z.infer<typeof InstitutionalRunbookSchema>;

export const RunbookCatalogSchema = z.object({
  runbooks: z.array(InstitutionalRunbookSchema),
});
export type RunbookCatalog = z.infer<typeof RunbookCatalogSchema>;

export const PilotWalkthroughCheckInputSchema = z.object({
  schoolId: z.string().uuid(),
  gateOperatorAccountId: z.string().uuid(),
  teacherAccountId: z.string().uuid(),
  guardianAccountId: z.string().uuid(),
  studentId: z.string().uuid(),
  sectionId: z.string().uuid(),
  gatePointId: z.string().uuid(),
  academicYearId: z.string().uuid(),
});
export type PilotWalkthroughCheckInput = z.infer<typeof PilotWalkthroughCheckInputSchema>;

export const PilotWalkthroughResultSchema = z.object({
  schoolId: z.string().uuid(),
  gateWalkthroughCompleted: z.boolean(),
  classroomWalkthroughCompleted: z.boolean(),
  guardianWalkthroughCompleted: z.boolean(),
  allRolesCompleted: z.boolean(),
  details: z.object({
    gate: z.string(),
    classroom: z.string(),
    guardian: z.string(),
  }),
});
export type PilotWalkthroughResult = z.infer<typeof PilotWalkthroughResultSchema>;

export const SupportLeadSchema = z.object({
  name: z.string().min(3, 'Nombre del responsable de soporte requerido'),
  role: z.string().min(3, 'Cargo del responsable de soporte requerido'),
  email: z.string().email('Correo de soporte debe ser válido'),
  phone: z.string().min(6, 'Teléfono de contacto requerido'),
});
export type SupportLead = z.infer<typeof SupportLeadSchema>;

export const DataProtectionOfficerSchema = z.object({
  name: z.string().min(3, 'Nombre del oficial de datos requerido'),
  role: z.string().min(3, 'Cargo del oficial de datos requerido'),
  email: z.string().email('Correo institucional de datos debe ser válido'),
  accreditation: z.string().min(3, 'Resolución o acreditación requerida'),
});
export type DataProtectionOfficer = z.infer<typeof DataProtectionOfficerSchema>;

export const InfrastructureProvidersSchema = z.object({
  database: z.string().min(2),
  hosting: z.string().min(2),
  storage: z.string().min(2),
});
export type InfrastructureProviders = z.infer<typeof InfrastructureProvidersSchema>;

export const HandoverDeliveryInputSchema = z.object({
  schoolId: z.string().uuid(),
  supportLead: SupportLeadSchema,
  dataProtectionOfficer: DataProtectionOfficerSchema,
  repositoryUrl: z.string().url('URL institucional del repositorio requerida'),
  infrastructureProviders: InfrastructureProvidersSchema,
  noPersonalAccountDependencyConfirmed: z.literal(true, {
    errorMap: () => ({ message: 'Se debe confirmar la no dependencia de cuentas personales de estudiantes o terceros' }),
  }),
  verifiedRestoreRehearsalId: z.string().uuid('ID de ensayo de recuperación verificado requerido'),
  approvedGuides: z.array(z.string()).min(3, 'Se requiere aprobación de guías para operadores, tutores y familias'),
  approvedRunbooks: z.array(z.string()).min(8, 'Se requiere aprobación de los 8 runbooks institucionales'),
  acceptedByInstitution: z.literal(true, {
    errorMap: () => ({ message: 'El acta debe ser formalmente aceptada por la institución' }),
  }),
  handoverNotes: z.string().optional(),
});
export type HandoverDeliveryInput = z.infer<typeof HandoverDeliveryInputSchema>;

export const HandoverDeliveryRecordSchema = z.object({
  id: z.string().uuid(),
  schoolId: z.string().uuid(),
  supportLead: SupportLeadSchema,
  dataProtectionOfficer: DataProtectionOfficerSchema,
  repositoryUrl: z.string(),
  infrastructureProviders: InfrastructureProvidersSchema,
  noPersonalAccountDependencyConfirmed: z.boolean(),
  verifiedRestoreRehearsalId: z.string().uuid(),
  approvedGuides: z.array(z.string()),
  approvedRunbooks: z.array(z.string()),
  pilotWalkthroughsVerified: z.boolean(),
  pilotWalkthroughSummary: z.record(z.any()),
  acceptedByInstitution: z.boolean(),
  handoverNotes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type HandoverDeliveryRecord = z.infer<typeof HandoverDeliveryRecordSchema>;
