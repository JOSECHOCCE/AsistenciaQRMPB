import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../contracts/errors.js';

export interface SectionPromotionMapping {
  sourceSectionId: string;
  targetSectionId?: string | null;
  retainedStudentIds?: string[];
  retainedTargetSectionId?: string | null;
}

export interface PreviewPromotionInput {
  sourceYearId: string;
  targetYearId: string;
  mappings: SectionPromotionMapping[];
}

export type StudentPromotionAction = 'PROMOTE' | 'RETAIN' | 'GRADUATE' | 'UNMAPPED';

export interface PromotionSimulationRow {
  studentId: string;
  studentCode: string;
  studentName: string;
  sourceSectionId: string;
  sourceSectionName?: string;
  action: StudentPromotionAction;
  targetSectionId?: string | null;
  targetSectionName?: string | null;
  validationError?: string | null;
}

export interface PromotionSimulation {
  id: string;
  schoolId: string;
  sourceYearId: string;
  targetYearId: string;
  status: 'SIMULATED' | 'COMMITTED' | 'CANCELLED';
  totalCandidates: number;
  promotedCount: number;
  retainedCount: number;
  unmappedCount: number;
  mappings: SectionPromotionMapping[];
  rows: PromotionSimulationRow[];
  createdAt: string;
  committedAt?: string | null;
}

export interface CommitPromotionResult {
  simulationId: string;
  schoolId: string;
  sourceYearId: string;
  targetYearId: string;
  status: 'COMMITTED';
  committedAt: string;
  newEnrollmentsCount: number;
  promotedCount: number;
  retainedCount: number;
}

export class PromotionService {
  private pool: Pool;
  private clock: Clock;
  private authService: AuthService;

  constructor(pool: Pool, clock: Clock, authService: AuthService) {
    this.pool = pool;
    this.clock = clock;
    this.authService = authService;
  }

  /**
   * Verifica que el actor tenga rol ADMIN vigente en la escuela.
   */
  private async assertAdmin(actorId: string, schoolId: string): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT 1 FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND a.active = TRUE
         AND r.role = 'ADMIN'
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar cierre y promoción anual');
    }
  }

  /**
   * Cierra formalmente un año lectivo escolar con autorización por objeto, motivo y control de versión (RF-STU-06, DEC-19).
   */
  async closeYear(
    actorId: string,
    schoolId: string,
    academicYearId: string,
    reason: string,
    correlationIdOrOptions?: string | { expectedVersion?: number; correlationId?: string }
  ): Promise<{ id: string; schoolId: string; name: string; status: string; version: number; closedAt: string }> {
    await this.assertAdmin(actorId, schoolId);

    const trimmedReason = (reason || '').trim();
    if (trimmedReason.length < 10 || trimmedReason.length > 500) {
      throw new ValidationError('El motivo de cierre del año debe tener entre 10 y 500 caracteres');
    }

    const opts = typeof correlationIdOrOptions === 'string'
      ? { correlationId: correlationIdOrOptions }
      : (correlationIdOrOptions || {});

    if (opts.expectedVersion !== undefined) {
      if (!Number.isInteger(opts.expectedVersion) || opts.expectedVersion < 1) {
        throw new ValidationError('La versión esperada del año académico debe ser un entero positivo');
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Revalidar cuenta activa y rol ADMIN vigente dentro de la transacción
      const today = this.clock.todaySchoolDay();
      const authRes = await client.query(
        `SELECT 1 FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id
         WHERE r.account_id = $1 AND r.school_id = $2 AND a.active = TRUE AND r.role = 'ADMIN'
           AND r.valid_from <= $3::date AND (r.valid_to IS NULL OR r.valid_to >= $3::date)
         LIMIT 1`,
        [actorId, schoolId, today]
      );
      if (authRes.rows.length === 0) {
        throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar cierre anual');
      }

      // Bloqueo FOR UPDATE para serializar cierres concurrentes y validar versión vigente
      const yearRes = await client.query(
        `SELECT id, school_id, name, status, version
         FROM app.academic_years
         WHERE school_id = $1 AND id = $2
         FOR UPDATE`,
        [schoolId, academicYearId]
      );

      if (yearRes.rows.length === 0) {
        throw new NotFoundError('Año académico no encontrado en la institución');
      }

      const year = yearRes.rows[0];
      const currentVersion = Number(year.version);

      if (year.status === 'CLOSED') {
        throw new ConflictError('El año académico ya se encuentra cerrado', 'YEAR_CLOSED');
      }

      if (opts.expectedVersion !== undefined && currentVersion !== opts.expectedVersion) {
        throw new ConflictError(
          `Conflicto de versión: el año académico fue modificado concurrentemente (versión actual: ${currentVersion}, esperada: ${opts.expectedVersion})`,
          'VERSION_CONFLICT'
        );
      }

      const updateRes = await client.query(
        `UPDATE app.academic_years
         SET status = 'CLOSED', version = version + 1
         WHERE id = $1 AND school_id = $2
         RETURNING id, school_id, name, status, version`,
        [academicYearId, schoolId]
      );
      const updated = updateRes.rows[0];
      const nextVersion = Number(updated.version);

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'YEAR_CLOSED', 'ACADEMIC_YEAR', $3, $4, $5, $6)`,
        [
          schoolId,
          actorId,
          academicYearId,
          opts.correlationId || randomUUID(),
          trimmedReason,
          JSON.stringify({ previousVersion: currentVersion, version: nextVersion }),
        ]
      );

      await client.query('COMMIT');

      return {
        id: updated.id,
        schoolId: updated.school_id,
        name: updated.name,
        status: updated.status,
        version: nextVersion,
        closedAt: this.clock.now().toISOString(),
      };
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Conservar error original si la conexión cayó
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Genera simulación previa de promoción anual entre secciones (RF-STU-06).
   */
  async previewPromotion(
    actorId: string,
    schoolId: string,
    input: PreviewPromotionInput,
    correlationId?: string
  ): Promise<PromotionSimulation> {
    await this.assertAdmin(actorId, schoolId);

    if (input.sourceYearId === input.targetYearId) {
      throw new ValidationError('El año origen y el año destino de la promoción no pueden ser el mismo');
    }

    // 1. Validar que ambos años existan en la escuela
    const yearsRes = await this.pool.query(
      `SELECT id, name, start_date, end_date, status
       FROM app.academic_years
       WHERE school_id = $1 AND id IN ($2, $3)`,
      [schoolId, input.sourceYearId, input.targetYearId]
    );

    if (yearsRes.rows.length < 2) {
      throw new NotFoundError('Uno o ambos años académicos especificados no existen en la institución');
    }

    // 2. Validar secciones mapeadas
    for (const mapping of input.mappings) {
      const srcSec = await this.pool.query(
        `SELECT id, academic_year_id FROM app.sections WHERE school_id = $1 AND id = $2`,
        [schoolId, mapping.sourceSectionId]
      );
      if (srcSec.rows.length === 0 || srcSec.rows[0].academic_year_id !== input.sourceYearId) {
        throw new ValidationError('La sección origen no pertenece al año lectivo origen');
      }

      if (mapping.targetSectionId) {
        const tgtSec = await this.pool.query(
          `SELECT id, academic_year_id FROM app.sections WHERE school_id = $1 AND id = $2`,
          [schoolId, mapping.targetSectionId]
        );
        if (tgtSec.rows.length === 0 || tgtSec.rows[0].academic_year_id !== input.targetYearId) {
          throw new ValidationError('La sección destino no pertenece al año lectivo destino');
        }
      }

      if (mapping.retainedTargetSectionId) {
        const retSec = await this.pool.query(
          `SELECT id, academic_year_id FROM app.sections WHERE school_id = $1 AND id = $2`,
          [schoolId, mapping.retainedTargetSectionId]
        );
        if (retSec.rows.length === 0 || retSec.rows[0].academic_year_id !== input.targetYearId) {
          throw new ValidationError('La sección destino para estudiantes retenidos no pertenece al año lectivo destino');
        }
      }
    }

    // 3. Buscar estudiantes con matrícula activa en el año origen
    const enrollmentsRes = await this.pool.query(
      `SELECT e.student_id, e.section_id, s.code as student_code, s.given_names, s.family_names, sec.name as section_name
       FROM app.enrollments e
       JOIN app.students s ON s.id = e.student_id
       JOIN app.sections sec ON sec.id = e.section_id
       WHERE e.school_id = $1
         AND e.academic_year_id = $2
         AND e.status = 'ACTIVE'
       ORDER BY s.family_names, s.given_names`,
      [schoolId, input.sourceYearId]
    );

    const rows: PromotionSimulationRow[] = [];
    let promotedCount = 0;
    let retainedCount = 0;
    let unmappedCount = 0;

    for (const enr of enrollmentsRes.rows) {
      const mapping = input.mappings.find((m) => m.sourceSectionId === enr.section_id);
      const studentName = `${enr.given_names} ${enr.family_names}`;

      if (!mapping) {
        rows.push({
          studentId: enr.student_id,
          studentCode: enr.student_code,
          studentName,
          sourceSectionId: enr.section_id,
          sourceSectionName: enr.section_name,
          action: 'UNMAPPED',
        });
        unmappedCount++;
        continue;
      }

      const isRetained = mapping.retainedStudentIds && mapping.retainedStudentIds.includes(enr.student_id);

      if (isRetained) {
        rows.push({
          studentId: enr.student_id,
          studentCode: enr.student_code,
          studentName,
          sourceSectionId: enr.section_id,
          sourceSectionName: enr.section_name,
          action: 'RETAIN',
          targetSectionId: mapping.retainedTargetSectionId || null,
        });
        retainedCount++;
      } else if (mapping.targetSectionId) {
        rows.push({
          studentId: enr.student_id,
          studentCode: enr.student_code,
          studentName,
          sourceSectionId: enr.section_id,
          sourceSectionName: enr.section_name,
          action: 'PROMOTE',
          targetSectionId: mapping.targetSectionId,
        });
        promotedCount++;
      } else {
        rows.push({
          studentId: enr.student_id,
          studentCode: enr.student_code,
          studentName,
          sourceSectionId: enr.section_id,
          sourceSectionName: enr.section_name,
          action: 'GRADUATE',
        });
      }
    }

    // 4. Persistir simulación en app.promotion_simulations
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const simRes = await client.query(
        `INSERT INTO app.promotion_simulations (
           school_id, source_year_id, target_year_id, status, total_candidates,
           promoted_count, retained_count, unmapped_count, mappings, simulation_rows, created_by
         ) VALUES ($1, $2, $3, 'SIMULATED', $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, school_id, source_year_id, target_year_id, status, total_candidates,
                   promoted_count, retained_count, unmapped_count, created_at`,
        [
          schoolId,
          input.sourceYearId,
          input.targetYearId,
          enrollmentsRes.rows.length,
          promotedCount,
          retainedCount,
          unmappedCount,
          JSON.stringify(input.mappings),
          JSON.stringify(rows),
          actorId,
        ]
      );
      const sim = simRes.rows[0];

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'PROMOTION_PREVIEWED', 'PROMOTION_SIMULATION', $3, $4, 'Simulación de promoción anual generada', $5)`,
        [
          schoolId,
          actorId,
          sim.id,
          correlationId || randomUUID(),
          JSON.stringify({
            sourceYearId: input.sourceYearId,
            targetYearId: input.targetYearId,
            totalCandidates: enrollmentsRes.rows.length,
            promotedCount,
            retainedCount,
          }),
        ]
      );

      await client.query('COMMIT');

      return {
        id: sim.id,
        schoolId: sim.school_id,
        sourceYearId: sim.source_year_id,
        targetYearId: sim.target_year_id,
        status: sim.status,
        totalCandidates: Number(sim.total_candidates),
        promotedCount: Number(sim.promoted_count),
        retainedCount: Number(sim.retained_count),
        unmappedCount: Number(sim.unmapped_count),
        mappings: input.mappings,
        rows,
        createdAt: new Date(sim.created_at).toISOString(),
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Confirma y aplica de forma atómica e idempotente la promoción al nuevo año (RF-STU-06).
   */
  async commitPromotion(
    actorId: string,
    schoolId: string,
    input: { simulationId: string },
    correlationId?: string
  ): Promise<CommitPromotionResult> {
    await this.assertAdmin(actorId, schoolId);

    const simRes = await this.pool.query(
      `SELECT id, school_id, source_year_id, target_year_id, status, total_candidates,
              promoted_count, retained_count, unmapped_count, simulation_rows, commit_summary
       FROM app.promotion_simulations
       WHERE school_id = $1 AND id = $2`,
      [schoolId, input.simulationId]
    );

    if (simRes.rows.length === 0) {
      throw new NotFoundError('Simulación de promoción no encontrada en la institución');
    }

    const sim = simRes.rows[0];

    // Idempotencia: si ya está comprometida, devolver el resumen guardado
    if (sim.status === 'COMMITTED') {
      if (sim.commit_summary && Object.keys(sim.commit_summary).length > 0) {
        return sim.commit_summary as CommitPromotionResult;
      }
    }

    if (sim.status === 'CANCELLED') {
      throw new ValidationError('La simulación fue cancelada y no puede confirmarse');
    }

    // Obtener datos del año destino
    const targetYearRes = await this.pool.query(
      `SELECT id, name, start_date FROM app.academic_years WHERE id = $1`,
      [sim.target_year_id]
    );
    const targetYear = targetYearRes.rows[0];

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const rows: PromotionSimulationRow[] = sim.simulation_rows || [];
      let newEnrollmentsCount = 0;

      for (const row of rows) {
        if ((row.action === 'PROMOTE' || row.action === 'RETAIN') && row.targetSectionId) {
          // Verificar si ya existe matrícula activa en el año destino
          const existingRes = await client.query(
            `SELECT id FROM app.enrollments
             WHERE school_id = $1 AND academic_year_id = $2 AND student_id = $3`,
            [schoolId, sim.target_year_id, row.studentId]
          );

          if (existingRes.rows.length === 0) {
            const reason = row.action === 'PROMOTE'
              ? `Promoción anual regular al año lectivo ${targetYear.name}`
              : `Retención anual en sección ${row.targetSectionId}`;

            await client.query(
              `INSERT INTO app.enrollments (
                 school_id, academic_year_id, student_id, section_id, valid_from, status, reason, version, created_by
               ) VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6, 1, $7)`,
              [
                schoolId,
                sim.target_year_id,
                row.studentId,
                row.targetSectionId,
                targetYear.start_date,
                reason,
                actorId,
              ]
            );
            newEnrollmentsCount++;
          }
        }
      }

      const committedAt = this.clock.now().toISOString();
      const result: CommitPromotionResult = {
        simulationId: sim.id,
        schoolId,
        sourceYearId: sim.source_year_id,
        targetYearId: sim.target_year_id,
        status: 'COMMITTED',
        committedAt,
        newEnrollmentsCount,
        promotedCount: Number(sim.promoted_count),
        retainedCount: Number(sim.retained_count),
      };

      await client.query(
        `UPDATE app.promotion_simulations
         SET status = 'COMMITTED', committed_at = $1, committed_by = $2, commit_summary = $3
         WHERE id = $4`,
        [committedAt, actorId, JSON.stringify(result), sim.id]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'PROMOTION_COMMITTED', 'PROMOTION_SIMULATION', $3, $4, 'Promoción anual confirmada y aplicada en matrículas', $5)`,
        [
          schoolId,
          actorId,
          sim.id,
          correlationId || randomUUID(),
          JSON.stringify({
            newEnrollmentsCount,
            promotedCount: sim.promoted_count,
            retainedCount: sim.retained_count,
          }),
        ]
      );

      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}
