import { Pool } from 'pg';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  AccessibilityAuditReport,
  AccessibilityAuditReportSchema,
  AccessibleFlowValidation,
  AccessibleFlowValidationSchema,
  AccessibleStatusBadge,
  AccessibleStatusBadgeSchema,
  CameraFallbackStrategy,
  DeviceCapability,
} from '../contracts/dtos/accessibility.js';
import { ValidationError } from '../contracts/errors.js';

export class AccessibilityService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock()
  ) {}

  /**
   * Calcula el ratio de contraste de color lumínico relativo conforme a la especificación W3C WCAG 2.2.
   * Ratio mínimo texto normal: 4.5:1. Controles UI y texto grande: 3.0:1.
   */
  calculateContrastRatio(fgHex: string, bgHex: string): number {
    const parseRgb = (hex: string) => {
      const clean = hex.replace('#', '');
      const num = parseInt(clean, 16);
      return {
        r: (num >> 16) & 255,
        g: (num >> 8) & 255,
        b: num & 255,
      };
    };

    const getLuminance = (rgb: { r: number; g: number; b: number }) => {
      const a = [rgb.r, rgb.g, rgb.b].map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
    };

    const lum1 = getLuminance(parseRgb(fgHex));
    const lum2 = getLuminance(parseRgb(bgHex));
    const lighter = Math.max(lum1, lum2);
    const darker = Math.min(lum1, lum2);
    const ratio = (lighter + 0.05) / (darker + 0.05);

    return Math.round(ratio * 100) / 100;
  }

  /**
   * Construye un badge de estado garantizando que NUNCA dependa exclusivamente de color o sonido (TC-RNF-04-P).
   */
  buildAccessibleBadge(params: {
    statusCode: 'PRESENT' | 'LATE' | 'ABSENT' | 'EXEMPT' | 'PENDING' | 'UNDETERMINED';
    textLabel: string;
    iconName: string;
    colorHex: string;
    backgroundHex: string;
    ariaLabel?: string;
  }): AccessibleStatusBadge {
    const contrastRatio = this.calculateContrastRatio(params.colorHex, params.backgroundHex);

    const badge: AccessibleStatusBadge = {
      statusCode: params.statusCode,
      textLabel: params.textLabel,
      iconName: params.iconName,
      colorHex: params.colorHex,
      backgroundHex: params.backgroundHex,
      contrastRatio,
      ariaLive: 'polite',
      ariaLabel: params.ariaLabel ?? `Estado de asistencia: ${params.textLabel}`,
    };

    return AccessibleStatusBadgeSchema.parse(badge);
  }

  /**
   * Resuelve la estrategia de contingencia y fallback de cámara (TC-RNF-04-N).
   * Si la cámara no tiene permiso o no soporta BarcodeDetector, activa de inmediato la ruta asistida por teclado.
   */
  resolveCameraFallbackStrategy(capability: DeviceCapability): CameraFallbackStrategy {
    if (capability.cameraPermission === 'DENIED' || !capability.hasCamera) {
      return {
        mode: 'MANUAL_BARCODE_ENTRY',
        keyboardShortcut: 'Alt+M',
        description:
          'Cámara no disponible o denegada: ingreso manual de código o carnet por teclado numérico con tecla Enter',
        requiresCamera: false,
        fallbackAvailable: true,
      };
    }

    if (!capability.supportsBarcodeDetector) {
      return {
        mode: 'STUDENT_SEARCH_KEYBOARD',
        keyboardShortcut: 'Alt+B',
        description:
          'API experimental BarcodeDetector ausente: búsqueda predictiva asistida por teclado con confirmación por tecla Espacio',
        requiresCamera: false,
        fallbackAvailable: true,
      };
    }

    return {
      mode: 'CAMERA_SCAN',
      keyboardShortcut: 'Alt+C',
      description: 'Escaneo directo por cámara activa con confirmación visual accesible',
      requiresCamera: true,
      fallbackAvailable: true,
    };
  }

  /**
   * Valida un recorrido crítico de la aplicación bajo los criterios obligatorios de RNF-04:
   * 1. TC-RNF-04-P: «Recorridos críticos funcionan sin depender solo de color o sonido».
   * 2. TC-RNF-04-N: «API experimental ausente o cámara denegada presenta recuperación usable».
   */
  validateFlowAccessibility(flow: AccessibleFlowValidation): void {
    AccessibleFlowValidationSchema.parse(flow);

    if (!flow.colorIndependent) {
      throw new ValidationError(
        `Violación de accesibilidad WCAG 2.2 AA en ${flow.flowName}: el recorrido depende exclusivamente de color para comunicar el estado sin etiqueta textual equivalente (TC-RNF-04-P)`
      );
    }

    if (!flow.soundIndependent) {
      throw new ValidationError(
        `Violación de accesibilidad WCAG 2.2 AA en ${flow.flowName}: el recorrido exige confirmación auditiva sin retroalimentación visual accesible (TC-RNF-04-P)`
      );
    }

    if (!flow.keyboardNavigable) {
      throw new ValidationError(
        `Violación de accesibilidad WCAG 2.2 AA en ${flow.flowName}: el recorrido no es operable completamente por teclado (Tab/Enter/Space)`
      );
    }

    if (!flow.touchTargetCompliant) {
      throw new ValidationError(
        `Violación de accesibilidad WCAG 2.2 AA en ${flow.flowName}: los objetivos táctiles son inferiores a 24px (preferencia 44px en móviles)`
      );
    }

    if (!flow.cameraFallbackUsable) {
      throw new ValidationError(
        `Violación de compatibilidad en ${flow.flowName}: ante cámara denegada o falta de API experimental, no se provee una ruta de recuperación usable (TC-RNF-04-N)`
      );
    }
  }

  /**
   * Audita la accesibilidad global institucional conforme a WCAG 2.2 AA (RNF-04).
   */
  auditSchoolAccessibility(
    schoolId: string,
    flows: AccessibleFlowValidation[]
  ): AccessibilityAuditReport {
    for (const flow of flows) {
      this.validateFlowAccessibility(flow);
    }

    const allCompliant = flows.every((f) => f.verdict === 'COMPLIANT');

    const report: AccessibilityAuditReport = {
      schoolId,
      evaluatedFlows: flows,
      allFlowsCompliant: allCompliant,
      wcagTarget: 'WCAG_2_2_AA',
      sanitizedSummary: `Auditoría WCAG 2.2 AA aprobada para colegio: ${flows.length} recorridos críticos validados con independencia total de color/sonido, navegación por teclado y recuperación de cámara usable (RNF-04).`,
      evaluatedAt: this.clock.now().toISOString(),
    };

    return AccessibilityAuditReportSchema.parse(report);
  }
}
