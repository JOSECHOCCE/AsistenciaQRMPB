import { z } from 'zod';

export const StitchSurfaceIdSchema = z.string().regex(/^ST-\d{2}$/, {
  message: 'El identificador de superficie debe tener el formato ST-XX (ej. ST-00, ST-01)',
});

export const ApprovalStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const MandatoryStateSchema = z.enum([
  'LOADING',
  'EMPTY',
  'ERROR',
  'FORBIDDEN',
  'OFFLINE',
  'SUCCESS',
  'VERSION_CONFLICT',
]);
export type MandatoryState = z.infer<typeof MandatoryStateSchema>;

export const ViewportSizeSchema = z.enum([
  'MOBILE_390',
  'DESKTOP_1440',
  'TABLET_768',
  'MIN_360',
]);
export type ViewportSize = z.infer<typeof ViewportSizeSchema>;

export const StitchSurfaceRecordSchema = z.object({
  surfaceId: StitchSurfaceIdSchema,
  title: z.string().min(3),
  briefPath: z.string().min(5),
  projectId: z.string().min(5),
  screenId: z.string().min(5),
  designSystemId: z.string().min(5),
  approvalStatus: ApprovalStatusSchema,
  approvalDate: z.string().nullable(),
  approvalEvidence: z.string().nullable(),
  mcpConnected: z.boolean(),
  coveredStates: z.array(MandatoryStateSchema).min(3),
  coveredViewports: z.array(ViewportSizeSchema).min(2),
  functionalFidelityVerified: z.boolean().default(false),
});
export type StitchSurfaceRecord = z.infer<typeof StitchSurfaceRecordSchema>;
export type StitchSurfaceInput = z.input<typeof StitchSurfaceRecordSchema>;

export const StitchQualityCertificationSchema = z.object({
  schoolId: z.string().uuid(),
  certifiedAt: z.string(),
  surfacesCount: z.number().int().min(1),
  allSurfacesApproved: z.boolean(),
  mcpConnectivityVerified: z.boolean(),
  antiGenericFrontendEnforced: z.boolean(),
  meetsRnf10: z.boolean(),
  sanitizedSummary: z.string(),
});
export type StitchQualityCertification = z.infer<typeof StitchQualityCertificationSchema>;
