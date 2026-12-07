import { Pool } from 'pg';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  StitchSurfaceRecord,
  StitchSurfaceRecordSchema,
  StitchSurfaceInput,
  StitchQualityCertification,
  StitchQualityCertificationSchema,
  MandatoryState,
} from '../contracts/dtos/stitch_quality.js';
import {
  ValidationError,
  NotFoundError,
} from '../contracts/errors.js';

export class StitchQualityService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock()
  ) {}

  /**
   * Valida el gate estricto de aprobación Stitch MCP para una superficie.
   * INVARIANTE OBLIGATORIO TC-RNF-10-N:
   * «MCP ausente/silencio del usuario no habilita frontend genérico» (docs/15 §1, backlog/13).
   */
  validateSurfaceGate(surfaceInput: StitchSurfaceInput): StitchSurfaceRecord {
    const surface = StitchSurfaceRecordSchema.parse(surfaceInput);

    // INVARIANTE TC-RNF-10-N: MCP ausente bloquea frontend; prohibido sustituto genérico
    if (!surface.mcpConnected) {
      throw new ValidationError(
        `Invariante RNF-10 violado: MCP Stitch ausente o no disponible bloquea la superficie '${surface.surfaceId}'; prohibido sustituir con frontend genérico inventado (docs/15 §1, TC-RNF-10-N)`
      );
    }

    // INVARIANTE TC-RNF-10-N: Silencio del usuario no es aprobación
    if (surface.approvalStatus !== 'APPROVED') {
      throw new ValidationError(
        `Invariante RNF-10 violado: El silencio del usuario o estado '${surface.approvalStatus}' no es aprobación; se requiere aprobación explícita para '${surface.surfaceId}' (docs/15 §1, TC-RNF-10-N)`
      );
    }

    if (!surface.approvalEvidence || surface.approvalEvidence.trim().length < 5) {
      throw new ValidationError(
        `Invariante RNF-10 violado: Se requiere registrar la aprobación literal verificable del usuario para '${surface.surfaceId}' (docs/15 §5)`
      );
    }

    // INVARIANTE: Trazabilidad con brief y screenId real
    if (
      !surface.briefPath.startsWith('prompts/stitch/') ||
      !surface.screenId ||
      surface.screenId.length < 8
    ) {
      throw new ValidationError(
        `Invariante RNF-10 violado: La superficie '${surface.surfaceId}' debe vincularse a un brief en prompts/stitch/ y a un screenId real de Stitch (docs/15 §5)`
      );
    }

    // INVARIANTE: Cobertura de estados obligatorios (docs/15 §3)
    const requiredStates: MandatoryState[] = ['LOADING', 'EMPTY', 'ERROR', 'FORBIDDEN', 'OFFLINE'];
    const missingStates = requiredStates.filter(
      (state) => !surface.coveredStates.includes(state)
    );

    if (missingStates.length > 0) {
      throw new ValidationError(
        `Invariante RNF-10 violado: La superficie '${surface.surfaceId}' carece de los estados obligatorios: ${missingStates.join(', ')} (docs/15 §3)`
      );
    }

    return surface;
  }

  /**
   * Certifica el catálogo institucional de diseño aprobado con Stitch (RNF-10).
   * Aceptación positiva TC-RNF-10-P: «Evidencia conecta brief, resultado, aprobación y pantalla implementada».
   */
  certifyStitchQualityCatalog(params: {
    schoolId: string;
    surfaces: StitchSurfaceInput[];
  }): StitchQualityCertification {
    if (!params.surfaces || params.surfaces.length === 0) {
      throw new ValidationError(
        'Invariante RNF-10 violado: Se requiere un catálogo no vacío de superficies para certificar la calidad de diseño'
      );
    }

    for (const surface of params.surfaces) {
      this.validateSurfaceGate(surface);
    }

    const certification: StitchQualityCertification = {
      schoolId: params.schoolId,
      certifiedAt: this.clock.now().toISOString(),
      surfacesCount: params.surfaces.length,
      allSurfacesApproved: true,
      mcpConnectivityVerified: true,
      antiGenericFrontendEnforced: true,
      meetsRnf10: true,
      sanitizedSummary: `Diseño Stitch RNF-10 certificado: ${params.surfaces.length} superficies institucionales validadas con origen Stitch MCP real, trazabilidad a prompts/stitch/, aprobación explícita del usuario, cobertura de estados obligatorios (carga, vacío, error, permisos, offline) y salvaguarda estricta anti-frontend genérico.`,
    };

    return StitchQualityCertificationSchema.parse(certification);
  }
}
