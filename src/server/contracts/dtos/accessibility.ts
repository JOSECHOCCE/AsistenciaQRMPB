import { z } from 'zod';

export const DeviceCategorySchema = z.enum(['MOBILE', 'TABLET', 'DESKTOP']);
export type DeviceCategory = z.infer<typeof DeviceCategorySchema>;

export const CameraPermissionSchema = z.enum(['GRANTED', 'DENIED', 'PROMPT', 'UNAVAILABLE']);
export type CameraPermission = z.infer<typeof CameraPermissionSchema>;

export const DeviceCapabilitySchema = z.object({
  deviceCategory: DeviceCategorySchema,
  viewportWidth: z.number().int().min(320),
  viewportHeight: z.number().int().min(480),
  hasCamera: z.boolean(),
  cameraPermission: CameraPermissionSchema,
  supportsBarcodeDetector: z.boolean(),
  supportsKeyboardNavigation: z.boolean(),
  minTouchTargetPx: z.number().min(24).default(24),
});
export type DeviceCapability = z.infer<typeof DeviceCapabilitySchema>;

export const AccessibleStatusBadgeSchema = z.object({
  statusCode: z.enum(['PRESENT', 'LATE', 'ABSENT', 'EXEMPT', 'PENDING', 'UNDETERMINED']),
  textLabel: z.string().min(1),
  iconName: z.string().min(1),
  colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  backgroundHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  contrastRatio: z.number().min(1),
  ariaLive: z.enum(['polite', 'assertive', 'off']).default('polite'),
  ariaLabel: z.string().min(1),
});
export type AccessibleStatusBadge = z.infer<typeof AccessibleStatusBadgeSchema>;

export const CameraFallbackStrategySchema = z.object({
  mode: z.enum(['MANUAL_BARCODE_ENTRY', 'STUDENT_SEARCH_KEYBOARD', 'CAMERA_SCAN']),
  keyboardShortcut: z.string(),
  description: z.string(),
  requiresCamera: z.boolean(),
  fallbackAvailable: z.boolean(),
});
export type CameraFallbackStrategy = z.infer<typeof CameraFallbackStrategySchema>;

export const AccessibleFlowValidationSchema = z.object({
  flowId: z.string(),
  flowName: z.enum(['GATE_SCAN', 'CLASSROOM_ROLL_CALL', 'FAMILY_PORTAL', 'CORRECTION_REVIEW']),
  colorIndependent: z.boolean(),
  soundIndependent: z.boolean(),
  keyboardNavigable: z.boolean(),
  touchTargetCompliant: z.boolean(),
  cameraFallbackUsable: z.boolean(),
  wcagLevel: z.literal('WCAG_2_2_AA'),
  verdict: z.enum(['COMPLIANT', 'NON_COMPLIANT']),
});
export type AccessibleFlowValidation = z.infer<typeof AccessibleFlowValidationSchema>;

export const AccessibilityAuditReportSchema = z.object({
  schoolId: z.string().uuid(),
  evaluatedFlows: z.array(AccessibleFlowValidationSchema),
  allFlowsCompliant: z.boolean(),
  wcagTarget: z.literal('WCAG_2_2_AA'),
  sanitizedSummary: z.string(),
  evaluatedAt: z.string(),
});
export type AccessibilityAuditReport = z.infer<typeof AccessibilityAuditReportSchema>;
