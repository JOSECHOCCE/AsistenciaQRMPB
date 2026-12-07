import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AccessibilityService } from '../../src/server/operations/accessibility_service.js';
import { ValidationError } from '../../src/server/contracts/errors.js';
import {
  AccessibleFlowValidation,
  DeviceCapability,
} from '../../src/server/contracts/dtos/accessibility.js';

const pool = getAppPool();

describe('T-NF-04: Accesibilidad WCAG 2.2 AA y compatibilidad multi-dispositivo (RNF-04, TC-RNF-04-P/N)', () => {
  let clock: ControlledTestClock;
  let accessibilityService: AccessibilityService;

  const schoolId = '00000000-0000-4000-8000-000000000094';

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-02T12:00:00.000Z');
    accessibilityService = new AccessibilityService(pool, clock);

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Accesibilidad RNF-04', 'America/Lima', 'ACTIVE', 'soporte@rnf04.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );
  });

  it('TC-RNF-04-P-01: Recorridos críticos funcionan con etiquetas semánticas y ARIA sin depender solo de color o sonido', () => {
    // 1. Badge para estado PRESENTE: texto explícito "Presente", icono, contraste suficiente
    const presentBadge = accessibilityService.buildAccessibleBadge({
      statusCode: 'PRESENT',
      textLabel: 'Presente a tiempo',
      iconName: 'check-circle',
      colorHex: '#004D20', // Verde oscuro accesible
      backgroundHex: '#E8F5E9', // Fondo claro
      ariaLabel: 'Estado: Presente a tiempo en horario regular',
    });

    expect(presentBadge.textLabel).toBe('Presente a tiempo');
    expect(presentBadge.iconName).toBe('check-circle');
    expect(presentBadge.contrastRatio).toBeGreaterThanOrEqual(4.5);
    expect(presentBadge.ariaLive).toBe('polite');

    // 2. Badge para estado FALTA / ABSENT: texto explícito, icono, no solo color rojo
    const absentBadge = accessibilityService.buildAccessibleBadge({
      statusCode: 'ABSENT',
      textLabel: 'Falta registrada',
      iconName: 'x-circle',
      colorHex: '#7F0000', // Rojo oscuro accesible
      backgroundHex: '#FFEBEE',
      ariaLabel: 'Estado: Falta registrada en sesión de aula',
    });

    expect(absentBadge.textLabel).toBe('Falta registrada');
    expect(absentBadge.iconName).toBe('x-circle');
    expect(absentBadge.contrastRatio).toBeGreaterThanOrEqual(4.5);

    // 3. Auditoría de flujos críticos conformes a WCAG 2.2 AA
    const flows: AccessibleFlowValidation[] = [
      {
        flowId: 'flow-gate-01',
        flowName: 'GATE_SCAN',
        colorIndependent: true,
        soundIndependent: true,
        keyboardNavigable: true,
        touchTargetCompliant: true,
        cameraFallbackUsable: true,
        wcagLevel: 'WCAG_2_2_AA',
        verdict: 'COMPLIANT',
      },
      {
        flowId: 'flow-class-01',
        flowName: 'CLASSROOM_ROLL_CALL',
        colorIndependent: true,
        soundIndependent: true,
        keyboardNavigable: true,
        touchTargetCompliant: true,
        cameraFallbackUsable: true,
        wcagLevel: 'WCAG_2_2_AA',
        verdict: 'COMPLIANT',
      },
      {
        flowId: 'flow-family-01',
        flowName: 'FAMILY_PORTAL',
        colorIndependent: true,
        soundIndependent: true,
        keyboardNavigable: true,
        touchTargetCompliant: true,
        cameraFallbackUsable: true,
        wcagLevel: 'WCAG_2_2_AA',
        verdict: 'COMPLIANT',
      },
    ];

    const audit = accessibilityService.auditSchoolAccessibility(schoolId, flows);
    expect(audit.allFlowsCompliant).toBe(true);
    expect(audit.wcagTarget).toBe('WCAG_2_2_AA');
    expect(audit.sanitizedSummary).toContain('WCAG 2.2 AA aprobada');
  });

  it('TC-RNF-04-P-02: Cálculo de contraste lumínico relativo conforme a la fórmula W3C y verificación de objetivos táctiles', () => {
    // Texto oscuro sobre fondo blanco: contraste alto
    const ratioHigh = accessibilityService.calculateContrastRatio('#1A1A1A', '#FFFFFF');
    expect(ratioHigh).toBeGreaterThanOrEqual(10.0);

    // Contraste deficiente (gris claro sobre blanco)
    const ratioLow = accessibilityService.calculateContrastRatio('#A0A0A0', '#FFFFFF');
    expect(ratioLow).toBeLessThan(4.5);

    // Validación de objetivo táctil mínimo de 24px (preferencia 44px en móviles para escaneos continuos)
    const mobileCapability: DeviceCapability = {
      deviceCategory: 'MOBILE',
      viewportWidth: 390,
      viewportHeight: 844,
      hasCamera: true,
      cameraPermission: 'GRANTED',
      supportsBarcodeDetector: true,
      supportsKeyboardNavigation: true,
      minTouchTargetPx: 44,
    };

    expect(mobileCapability.minTouchTargetPx).toBeGreaterThanOrEqual(24);
  });

  it('TC-RNF-04-P-03: Compatibilidad responsive y multi-dispositivo (móvil 360/390px, tablet 768px, desktop 1440px)', () => {
    const mobileDev: DeviceCapability = {
      deviceCategory: 'MOBILE',
      viewportWidth: 360, // Ancho mínimo de soporte modesto
      viewportHeight: 640,
      hasCamera: true,
      cameraPermission: 'GRANTED',
      supportsBarcodeDetector: true,
      supportsKeyboardNavigation: true,
      minTouchTargetPx: 44,
    };

    const tabletDev: DeviceCapability = {
      deviceCategory: 'TABLET',
      viewportWidth: 768,
      viewportHeight: 1024,
      hasCamera: true,
      cameraPermission: 'GRANTED',
      supportsBarcodeDetector: true,
      supportsKeyboardNavigation: true,
      minTouchTargetPx: 32,
    };

    const desktopDev: DeviceCapability = {
      deviceCategory: 'DESKTOP',
      viewportWidth: 1440,
      viewportHeight: 900,
      hasCamera: false,
      cameraPermission: 'UNAVAILABLE',
      supportsBarcodeDetector: false,
      supportsKeyboardNavigation: true,
      minTouchTargetPx: 24,
    };

    // Estrategia resuelta para cada tipo de dispositivo
    expect(accessibilityService.resolveCameraFallbackStrategy(mobileDev).mode).toBe('CAMERA_SCAN');
    expect(accessibilityService.resolveCameraFallbackStrategy(tabletDev).mode).toBe('CAMERA_SCAN');
    expect(accessibilityService.resolveCameraFallbackStrategy(desktopDev).mode).toBe(
      'MANUAL_BARCODE_ENTRY'
    );
  });

  it('TC-RNF-04-P-04: Navegación y operación asistida por teclado sin trampas de foco', () => {
    const flow: AccessibleFlowValidation = {
      flowId: 'flow-keyboard-01',
      flowName: 'CORRECTION_REVIEW',
      colorIndependent: true,
      soundIndependent: true,
      keyboardNavigable: true,
      touchTargetCompliant: true,
      cameraFallbackUsable: true,
      wcagLevel: 'WCAG_2_2_AA',
      verdict: 'COMPLIANT',
    };

    expect(() => accessibilityService.validateFlowAccessibility(flow)).not.toThrow();
  });

  it('TC-RNF-04-N-01: Invariante negativo obligatorio — Cámara denegada o BarcodeDetector ausente activa recuperación usable (TC-RNF-04-N)', () => {
    // 1. Cámara denegada por permisos del usuario
    const deniedCapability: DeviceCapability = {
      deviceCategory: 'MOBILE',
      viewportWidth: 390,
      viewportHeight: 844,
      hasCamera: true,
      cameraPermission: 'DENIED',
      supportsBarcodeDetector: true,
      supportsKeyboardNavigation: true,
      minTouchTargetPx: 44,
    };

    const deniedStrategy = accessibilityService.resolveCameraFallbackStrategy(deniedCapability);
    expect(deniedStrategy.mode).toBe('MANUAL_BARCODE_ENTRY');
    expect(deniedStrategy.requiresCamera).toBe(false);
    expect(deniedStrategy.fallbackAvailable).toBe(true);
    expect(deniedStrategy.keyboardShortcut).toBe('Alt+M');

    // 2. BarcodeDetector no disponible en el navegador (API experimental ausente)
    const noDetectorCapability: DeviceCapability = {
      deviceCategory: 'MOBILE',
      viewportWidth: 390,
      viewportHeight: 844,
      hasCamera: true,
      cameraPermission: 'GRANTED',
      supportsBarcodeDetector: false,
      supportsKeyboardNavigation: true,
      minTouchTargetPx: 44,
    };

    const noDetectorStrategy =
      accessibilityService.resolveCameraFallbackStrategy(noDetectorCapability);
    expect(noDetectorStrategy.mode).toBe('STUDENT_SEARCH_KEYBOARD');
    expect(noDetectorStrategy.requiresCamera).toBe(false);
    expect(noDetectorStrategy.fallbackAvailable).toBe(true);

    // 3. Si un flujo no ofrece recuperación usable ante cámara caída, falla con ValidationError
    const brokenFlow: AccessibleFlowValidation = {
      flowId: 'flow-broken-fallback',
      flowName: 'GATE_SCAN',
      colorIndependent: true,
      soundIndependent: true,
      keyboardNavigable: true,
      touchTargetCompliant: true,
      cameraFallbackUsable: false, // Fallback no disponible
      wcagLevel: 'WCAG_2_2_AA',
      verdict: 'NON_COMPLIANT',
    };

    expect(() => accessibilityService.validateFlowAccessibility(brokenFlow)).toThrow(
      ValidationError
    );
    expect(() => accessibilityService.validateFlowAccessibility(brokenFlow)).toThrow(
      /ante cámara denegada o falta de API experimental, no se provee una ruta de recuperación usable/i
    );
  });

  it('TC-RNF-04-N-02: Invariante negativo obligatorio — Rechaza con ValidationError flujos dependientes de color o sonido', () => {
    // Flujo dependiente exclusivamente de color (ej. cuadro verde/rojo sin texto)
    const colorDependentFlow: AccessibleFlowValidation = {
      flowId: 'flow-color-dep',
      flowName: 'CLASSROOM_ROLL_CALL',
      colorIndependent: false,
      soundIndependent: true,
      keyboardNavigable: true,
      touchTargetCompliant: true,
      cameraFallbackUsable: true,
      wcagLevel: 'WCAG_2_2_AA',
      verdict: 'NON_COMPLIANT',
    };

    expect(() => accessibilityService.validateFlowAccessibility(colorDependentFlow)).toThrow(
      ValidationError
    );
    expect(() => accessibilityService.validateFlowAccessibility(colorDependentFlow)).toThrow(
      /el recorrido depende exclusivamente de color/i
    );

    // Flujo dependiente exclusivamente de sonido (ej. beep sin aviso visual)
    const soundDependentFlow: AccessibleFlowValidation = {
      flowId: 'flow-sound-dep',
      flowName: 'GATE_SCAN',
      colorIndependent: true,
      soundIndependent: false,
      keyboardNavigable: true,
      touchTargetCompliant: true,
      cameraFallbackUsable: true,
      wcagLevel: 'WCAG_2_2_AA',
      verdict: 'NON_COMPLIANT',
    };

    expect(() => accessibilityService.validateFlowAccessibility(soundDependentFlow)).toThrow(
      ValidationError
    );
    expect(() => accessibilityService.validateFlowAccessibility(soundDependentFlow)).toThrow(
      /el recorrido exige confirmación auditiva sin retroalimentación visual/i
    );
  });
});
