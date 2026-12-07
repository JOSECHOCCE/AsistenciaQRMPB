import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { StitchQualityService } from '../../src/server/operations/stitch_quality_service.js';
import { StitchSurfaceInput } from '../../src/server/contracts/dtos/stitch_quality.js';
import { ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-NF-10: Diseño aprobado con Stitch (RNF-10, TC-RNF-10-P/N)', () => {
  let clock: ControlledTestClock;
  let service: StitchQualityService;

  let schoolId: string;
  let adminAccountId: string;

  const validStitchSurfaceST00: StitchSurfaceInput = {
    surfaceId: 'ST-00',
    title: 'Sistema Visual y Navegación Institucional',
    briefPath: 'prompts/stitch/ST-00.md',
    projectId: 'projects/1830632976657913360',
    screenId: '259b624252d44270be6e5918ada45dda',
    designSystemId: 'assets_6c411b44bdbc4a50b032c4a8d882d4f0',
    approvalStatus: 'APPROVED',
    approvalDate: '2026-10-14T10:00:00.000Z',
    approvalEvidence: 'Usuario aprobó explícitamente: «Aprobado el sistema visual ST-00 en Stitch»',
    mcpConnected: true,
    coveredStates: ['LOADING', 'EMPTY', 'ERROR', 'FORBIDDEN', 'OFFLINE', 'SUCCESS', 'VERSION_CONFLICT'],
    coveredViewports: ['MOBILE_390', 'DESKTOP_1440', 'TABLET_768'],
    functionalFidelityVerified: true,
  };

  const validStitchSurfaceST01: StitchSurfaceInput = {
    surfaceId: 'ST-01',
    title: 'SICE Móvil - Control de Aula y Asistencia',
    briefPath: 'prompts/stitch/ST-01.md',
    projectId: 'projects/1830632976657913360',
    screenId: '6349987db7a74e539a5ca7b5dcb4ce47',
    designSystemId: 'assets_6c411b44bdbc4a50b032c4a8d882d4f0',
    approvalStatus: 'APPROVED',
    approvalDate: '2026-10-14T11:00:00.000Z',
    approvalEvidence: 'Usuario aprobó explícitamente: «Aprobado el diseño de aula ST-01»',
    mcpConnected: true,
    coveredStates: ['LOADING', 'EMPTY', 'ERROR', 'FORBIDDEN', 'OFFLINE', 'SUCCESS'],
    coveredViewports: ['MOBILE_390', 'DESKTOP_1440'],
    functionalFidelityVerified: true,
  };

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-10-16T12:00:00.000Z'));
    service = new StitchQualityService(pool, clock);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República - Stitch Quality', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuenta de administrador
    const accRes = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch
       ) VALUES ('LOCAL', $1, $1, 'Admin', 'Sistemas', TRUE, 1)
       RETURNING id`,
      [`admin-stitch-${randomUUID().substring(0, 8)}@colegio.edu.pe`]
    );
    adminAccountId = accRes.rows[0].id;
  });

  afterEach(async () => {
    await pool.query(`DELETE FROM app.accounts WHERE id = $1`, [adminAccountId]).catch(() => {});
    await pool.query(`DELETE FROM app.schools WHERE id = $1`, [schoolId]).catch(() => {});
  });

  describe('Escenarios Positivos (TC-RNF-10-P)', () => {
    it('TC-RNF-10-P-01: Evidencia conecta brief, resultado Stitch, aprobación y fidelidad funcional (TC-RNF-10-P)', () => {
      const surface = service.validateSurfaceGate(validStitchSurfaceST00);

      expect(surface.surfaceId).toBe('ST-00');
      expect(surface.briefPath).toBe('prompts/stitch/ST-00.md');
      expect(surface.screenId).toBe('259b624252d44270be6e5918ada45dda');
      expect(surface.approvalStatus).toBe('APPROVED');
      expect(surface.mcpConnected).toBe(true);
      expect(surface.functionalFidelityVerified).toBe(true);
    });

    it('TC-RNF-10-P-02: Cobertura verificada de estados y adaptabilidad multi-dispositivo', () => {
      const surface = service.validateSurfaceGate(validStitchSurfaceST01);

      expect(surface.coveredStates).toContain('LOADING');
      expect(surface.coveredStates).toContain('EMPTY');
      expect(surface.coveredStates).toContain('ERROR');
      expect(surface.coveredStates).toContain('FORBIDDEN');
      expect(surface.coveredStates).toContain('OFFLINE');
      expect(surface.coveredViewports).toContain('MOBILE_390');
    });

    it('TC-RNF-10-P-03: Certificación consolidada de catálogo de superficies Stitch RNF-10', () => {
      const certification = service.certifyStitchQualityCatalog({
        schoolId,
        surfaces: [validStitchSurfaceST00, validStitchSurfaceST01],
      });

      expect(certification.meetsRnf10).toBe(true);
      expect(certification.allSurfacesApproved).toBe(true);
      expect(certification.mcpConnectivityVerified).toBe(true);
      expect(certification.antiGenericFrontendEnforced).toBe(true);
      expect(certification.surfacesCount).toBe(2);
      expect(certification.sanitizedSummary).toContain('Diseño Stitch RNF-10 certificado');
    });
  });

  describe('Escenarios Negativos e Invariantes Obligatorios (TC-RNF-10-N)', () => {
    it('TC-RNF-10-N-01: Invariante Obligatorio: MCP ausente bloquea frontend; prohibido sustituir con UI genérica', () => {
      const offlineMcpSurface: StitchSurfaceInput = {
        ...validStitchSurfaceST00,
        mcpConnected: false, // ¡MCP ausente!
      };

      expect(() => service.validateSurfaceGate(offlineMcpSurface)).toThrow(ValidationError);
      expect(() => service.validateSurfaceGate(offlineMcpSurface)).toThrow(
        /MCP Stitch ausente o no disponible bloquea la superficie.*prohibido sustituir con frontend genérico/i
      );
    });

    it('TC-RNF-10-N-02: Invariante Obligatorio: Silencio del usuario o estado PENDING bloquea la implementación', () => {
      const pendingApprovalSurface: StitchSurfaceInput = {
        ...validStitchSurfaceST00,
        approvalStatus: 'PENDING', // ¡Silencio o pendiente!
      };

      expect(() => service.validateSurfaceGate(pendingApprovalSurface)).toThrow(ValidationError);
      expect(() => service.validateSurfaceGate(pendingApprovalSurface)).toThrow(
        /El silencio del usuario o estado 'PENDING' no es aprobación/i
      );
    });

    it('TC-RNF-10-N-03: Invariante Obligatorio: Rechaza superficies sin registro de aprobación literal', () => {
      const missingEvidenceSurface: StitchSurfaceInput = {
        ...validStitchSurfaceST00,
        approvalEvidence: null, // ¡Sin registro textual!
      };

      expect(() => service.validateSurfaceGate(missingEvidenceSurface)).toThrow(ValidationError);
      expect(() => service.validateSurfaceGate(missingEvidenceSurface)).toThrow(
        /Se requiere registrar la aprobación literal verificable del usuario/i
      );
    });

    it('TC-RNF-10-N-04: Invariante Obligatorio: Rechaza superficies sin brief institucional o con screenId inválido', () => {
      const invalidBriefSurface: StitchSurfaceInput = {
        ...validStitchSurfaceST00,
        briefPath: 'custom/random/brief.txt', // ¡Ruta no institucional!
      };

      expect(() => service.validateSurfaceGate(invalidBriefSurface)).toThrow(ValidationError);
      expect(() => service.validateSurfaceGate(invalidBriefSurface)).toThrow(
        /debe vincularse a un brief en prompts\/stitch\/ y a un screenId real/i
      );
    });

    it('TC-RNF-10-N-05: Invariante Obligatorio: Rechaza superficies que omitan estados mínimos obligatorios', () => {
      const missingStatesSurface: StitchSurfaceInput = {
        ...validStitchSurfaceST00,
        coveredStates: ['LOADING', 'EMPTY', 'SUCCESS'], // ¡Falta ERROR, FORBIDDEN, OFFLINE!
      };

      expect(() => service.validateSurfaceGate(missingStatesSurface)).toThrow(ValidationError);
      expect(() => service.validateSurfaceGate(missingStatesSurface)).toThrow(
        /carece de los estados obligatorios: ERROR, FORBIDDEN, OFFLINE/i
      );
    });
  });
});
