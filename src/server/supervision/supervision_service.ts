import { Pool } from 'pg';
import { getAppPool } from '../db/pool.js';
import { Clock, SystemClock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import { ClassroomService } from '../classroom/classroom_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
  ConflictError,
} from '../contracts/errors.js';
import {
  SupervisionFilter,
  SupervisionFilterSchema,
  SupervisionPage,
  SupervisionSessionItem,
  SectionSupervisionDetail,
  StudentDualControl,
  DiscrepancyFilter,
  DiscrepancyFilterSchema,
  DiscrepancyItem,
  DiscrepancyPage,
  UpdateDiscrepancyInput,
  UpdateDiscrepancyInputSchema,
  SessionHistory,
  SessionHistoryEvent,
  SessionHistoryEventType,
} from '../contracts/dtos/supervision.js';

export class SupervisionService {
  private readonly pool: Pool;
  private readonly clock: Clock;
  private readonly authService?: AuthService;
  private readonly classroomService?: ClassroomService;

  constructor(
    pool?: Pool,
    clock?: Clock,
    authService?: AuthService,
    classroomService?: ClassroomService
  ) {
    this.pool = pool ?? getAppPool();
    this.clock = clock ?? new SystemClock();
    this.authService = authService;
    this.classroomService = classroomService;
  }

  /**
   * Consulta el panel de supervisión de sesiones, calidad y avance por contexto (RF-SUP-01, RF-SUP-02).
   * - ADMIN: consulta institucional completa con filtros por fecha, nivel, turno, sección y estado.
   * - TUTOR: consulta restringida exclusivamente a sus secciones asignadas vigentes.
   * - Discrimina pendientes reales sin falsear cero ausentes en sesiones abiertas o en revisión.
   */
  async getSupervision(
    actorId: string,
    schoolId: string,
    filters?: SupervisionFilter
  ): Promise<SupervisionPage> {
    // 1. Validar filtros de entrada
    const parsed = SupervisionFilterSchema.safeParse(filters || {});
    if (!parsed.success) {
      throw new ValidationError(
        `Filtros de supervisión inválidos: ${parsed.error.errors.map((e) => e.message).join(', ')}`
      );
    }
    const cleanFilters = parsed.data;

    // Validar límite
    const limit = cleanFilters.limit ?? 50;
    if (limit < 1 || limit > 100) {
      throw new ValidationError('El límite de paginación debe encontrarse entre 1 y 100');
    }

    // Validar cursor si se envía
    let offset = 0;
    if (cleanFilters.cursor) {
      try {
        const decoded = Buffer.from(cleanFilters.cursor, 'base64').toString('utf8');
        const parsedOffset = parseInt(decoded, 10);
        if (isNaN(parsedOffset) || parsedOffset < 0) {
          throw new Error('Cursor inválido');
        }
        offset = parsedOffset;
      } catch {
        throw new ValidationError('El cursor de paginación proporcionado es inválido');
      }
    }

    const today = this.clock.todaySchoolDay();
    const targetSchoolDay = cleanFilters.schoolDay || today;

    // 2. Verificar existencia y validez de la cuenta del actor
    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    // 3. Resolver roles y autorización por ámbito (ADMIN o TUTOR)
    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND role = 'ADMIN'
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, targetSchoolDay]
    );

    const isAdmin = adminCheck.rows.length > 0;
    let allowedSectionIds: string[] | null = null;

    if (!isAdmin) {
      // Verificar si es docente con asignación de tutor activa para la fecha
      const tutorAssignments = await this.pool.query(
        `SELECT section_id
         FROM app.section_staff_assignments
         WHERE school_id = $1
           AND account_id = $2
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $3
           AND (valid_to IS NULL OR valid_to >= $3)`,
        [schoolId, actorId, targetSchoolDay]
      );

      if (tutorAssignments.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: requiere rol de administrador o asignación vigente de tutor de sección'
        );
      }

      allowedSectionIds = tutorAssignments.rows.map((r) => r.section_id);

      // Si el tutor envía filtro por sección, debe ser una de sus secciones asignadas
      if (cleanFilters.sectionId && !allowedSectionIds.includes(cleanFilters.sectionId)) {
        throw new ForbiddenError(
          'Acceso restringido: el tutor no tiene asignación vigente sobre la sección solicitada'
        );
      }
    }

    // 4. Si se solicitan sesiones de una fecha y existen secciones sin sesión creada, materializar PLANNED
    // para garantizar que "nadie inició sesión" aparezca claramente en el panel de supervisión
    await this.ensurePlannedSessionsMaterialized(schoolId, targetSchoolDay, allowedSectionIds);

    // 5. Construir consulta SQL con filtros y métricas agregadas en tiempo real
    const queryParams: any[] = [schoolId, targetSchoolDay];
    let paramIndex = 3;

    const whereClauses: string[] = [
      `cs.school_id = $1`,
      `cs.school_day = $2`,
    ];

    if (cleanFilters.sectionId) {
      whereClauses.push(`cs.section_id = $${paramIndex++}`);
      queryParams.push(cleanFilters.sectionId);
    } else if (allowedSectionIds) {
      whereClauses.push(`cs.section_id = ANY($${paramIndex++})`);
      queryParams.push(allowedSectionIds);
    }

    if (cleanFilters.levelId) {
      whereClauses.push(`lvl.id = $${paramIndex++}`);
      queryParams.push(cleanFilters.levelId);
    }

    if (cleanFilters.shiftId) {
      whereClauses.push(`sh.id = $${paramIndex++}`);
      queryParams.push(cleanFilters.shiftId);
    }

    if (cleanFilters.state) {
      whereClauses.push(`cs.state = $${paramIndex++}`);
      queryParams.push(cleanFilters.state);
    }

    if (cleanFilters.qualityStatus) {
      whereClauses.push(`cs.quality_status = $${paramIndex++}`);
      queryParams.push(cleanFilters.qualityStatus);
    }

    const whereSql = whereClauses.join(' AND ');

    // Conteo total para paginación
    const countSql = `
      SELECT COUNT(*)::int AS total
      FROM app.class_sessions cs
      JOIN app.sections sec ON sec.id = cs.section_id
      JOIN app.grades g ON g.id = sec.grade_id
      JOIN app.levels lvl ON lvl.id = g.level_id
      JOIN app.shifts sh ON sh.id = sec.shift_id
      WHERE ${whereSql}
    `;

    const countRes = await this.pool.query(countSql, queryParams);
    const total = countRes.rows[0]?.total || 0;

    // Consulta de datos detallada
    const dataSql = `
      SELECT
        cs.id,
        cs.school_id,
        cs.section_id,
        sec.name AS section_name,
        g.id AS grade_id,
        g.name AS grade_name,
        lvl.id AS level_id,
        lvl.name AS level_name,
        sh.id AS shift_id,
        sh.name AS shift_name,
        cs.school_day,
        cs.state,
        cs.quality_status,
        cs.owner_id,
        CASE
          WHEN acc.id IS NOT NULL THEN CONCAT(acc.given_names, ' ', acc.family_names)
          ELSE NULL
        END AS owner_name,
        cs.ownership_version,
        cs.opened_at,
        cs.closed_at,
        cs.roster_version,
        cs.version,
        COALESCE(roster_stats.total_roster, 0) AS total_roster,
        COALESCE(roster_stats.exempt_count, 0) AS exempt_count,
        COALESCE(roster_stats.not_registered_count, 0) AS not_registered_count,
        COALESCE(res_stats.present_count, 0) AS present_count,
        COALESCE(res_stats.absent_count, 0) AS absent_count,
        COALESCE(gate_stats.gate_entries_count, 0) AS gate_entries_count,
        COALESCE(corr_stats.pending_corrections_count, 0) AS pending_corrections_count
      FROM app.class_sessions cs
      JOIN app.sections sec ON sec.id = cs.section_id
      JOIN app.grades g ON g.id = sec.grade_id
      JOIN app.levels lvl ON lvl.id = g.level_id
      JOIN app.shifts sh ON sh.id = sec.shift_id
      LEFT JOIN app.accounts acc ON acc.id = cs.owner_id
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*)::int AS total_roster,
          COUNT(*) FILTER (WHERE exempt = TRUE)::int AS exempt_count,
          COUNT(*) FILTER (WHERE NOT cr.exempt AND NOT EXISTS (
            SELECT 1 FROM app.class_results active_result
            WHERE active_result.session_id = cr.session_id
              AND active_result.student_id = cr.student_id
              AND active_result.status = 'ACTIVE'
              AND active_result.presence <> 'PENDING'
          ))::int AS not_registered_count
        FROM app.class_roster cr
        WHERE cr.session_id = cs.id
      ) roster_stats ON TRUE
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*) FILTER (WHERE r.presence = 'PRESENT' AND r.status = 'ACTIVE')::int AS present_count,
          COUNT(*) FILTER (WHERE r.presence = 'ABSENT' AND r.status = 'ACTIVE')::int AS absent_count
        FROM app.class_results r
        WHERE r.session_id = cs.id
      ) res_stats ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(DISTINCT ge.student_id)::int AS gate_entries_count
        FROM app.gate_entries ge
        JOIN app.gate_days gd ON gd.id = ge.gate_day_id
        JOIN app.enrollments en ON en.student_id = ge.student_id AND en.section_id = cs.section_id AND en.status = 'ACTIVE'
        WHERE ge.school_id = cs.school_id
          AND gd.school_day = cs.school_day
          AND ge.status = 'ACTIVE'
      ) gate_stats ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS pending_corrections_count
        FROM app.corrections c
        WHERE c.school_id = cs.school_id
          AND c.target_id = cs.id
          AND c.status = 'SUBMITTED'
      ) corr_stats ON TRUE
      WHERE ${whereSql}
      ORDER BY lvl.name ASC, g.name ASC, sec.name ASC, cs.id ASC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++}
    `;

    queryParams.push(limit, offset);
    const dataRes = await this.pool.query(dataSql, queryParams);

    const items: SupervisionSessionItem[] = dataRes.rows.map((r) => {
      const schoolDayStr = r.school_day.toISOString
        ? r.school_day.toISOString().split('T')[0]
        : String(r.school_day).slice(0, 10);

      const totalRoster = Number(r.total_roster);
      const present = Number(r.present_count);
      const absent = Number(r.absent_count);
      const exempt = Number(r.exempt_count);
      const gateEntries = Number(r.gate_entries_count);

      // En sesión cerrada, los pendientes son 0. En sesiones abiertas o planificadas, los pendientes
      // reflejan exactamente los alumnos que aún no cuentan con asistencia comprometida.
      let pending = 0;
      if (r.state === 'CLOSED') {
        pending = 0;
      } else if (r.state === 'PLANNED') {
        pending = Math.max(0, totalRoster - exempt);
      } else {
        // OPEN / CLOSING
        pending = Math.max(0, totalRoster - present - exempt);
      }

      return {
        id: r.id,
        schoolId: r.school_id,
        sectionId: r.section_id,
        sectionName: r.section_name,
        gradeId: r.grade_id,
        gradeName: r.grade_name,
        levelId: r.level_id,
        levelName: r.level_name,
        shiftId: r.shift_id,
        shiftName: r.shift_name,
        schoolDay: schoolDayStr,
        state: r.state,
        qualityStatus: r.quality_status,
        ownerId: r.owner_id || null,
        ownerName: r.owner_name || null,
        ownershipVersion: Number(r.ownership_version),
        openedAt: r.opened_at ? new Date(r.opened_at).toISOString() : null,
        closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
        rosterVersion: Number(r.roster_version),
        version: Number(r.version),
        counts: {
          totalRoster,
          present,
          absent,
          pending,
          notRegistered: r.state === 'CLOSED' ? Number(r.not_registered_count) : 0,
          exempt,
          gateEntries,
        },
        pendingCorrectionsCount: Number(r.pending_corrections_count),
      };
    });

    const hasMore = offset + items.length < total;
    const nextCursor = hasMore
      ? Buffer.from(String(offset + limit)).toString('base64')
      : null;

    return {
      items,
      nextCursor,
      total,
    };
  }

  /**
   * Consulta el detalle de supervisión y doble control (puerta y aula) por sección (RF-SUP-02).
   * - ADMIN: consulta cualquier sección del colegio.
   * - TUTOR: restringido a su sección asignada activa para la fecha.
   * - Permite observar quién inició y cerró cada fecha sin poder editar puerta.
   * - Verifica revocación de asignación en tiempo real.
   */
  async getSectionSupervisionDetail(
    actorId: string,
    schoolId: string,
    sectionId: string,
    schoolDay?: string
  ): Promise<SectionSupervisionDetail> {
    const today = this.clock.todaySchoolDay();
    const targetSchoolDay = schoolDay || today;

    // 1. Verificar existencia de la sección
    const secRes = await this.pool.query(
      `SELECT sec.id, sec.name AS section_name, sec.shift_id,
              g.id AS grade_id, g.name AS grade_name,
              lvl.id AS level_id, lvl.name AS level_name,
              sh.id AS shift_id, sh.name AS shift_name
       FROM app.sections sec
       JOIN app.grades g ON g.id = sec.grade_id
       JOIN app.levels lvl ON lvl.id = g.level_id
       JOIN app.shifts sh ON sh.id = sec.shift_id
       WHERE sec.id = $1 AND sec.school_id = $2`,
      [sectionId, schoolId]
    );
    if (secRes.rows.length === 0) {
      throw new NotFoundError('Sección no encontrada en la institución');
    }

    // 2. Verificar cuenta del actor
    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    // 3. Verificar autorización (ADMIN o TUTOR de la sección)
    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND role = 'ADMIN'
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, targetSchoolDay]
    );
    const isAdmin = adminCheck.rows.length > 0;

    if (!isAdmin) {
      const tutorCheck = await this.pool.query(
        `SELECT 1 FROM app.section_staff_assignments
         WHERE school_id = $1
           AND section_id = $2
           AND account_id = $3
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $4
           AND (valid_to IS NULL OR valid_to >= $4)`,
        [schoolId, sectionId, actorId, targetSchoolDay]
      );
      if (tutorCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: asignación de tutor revocada o inexistente para la sección'
        );
      }
    }

    // 4. Asegurar sesión materializada
    await this.ensurePlannedSessionsMaterialized(schoolId, targetSchoolDay, [sectionId]);

    // 5. Consultar sesión y responsables
    const sessionRes = await this.pool.query(
      `SELECT
         cs.*,
         sec.name AS section_name,
         g.id AS grade_id, g.name AS grade_name,
         lvl.id AS level_id, lvl.name AS level_name,
         sh.id AS shift_id, sh.name AS shift_name,
         CASE WHEN owner_acc.id IS NOT NULL THEN CONCAT(owner_acc.given_names, ' ', owner_acc.family_names) ELSE NULL END AS owner_name,
         CASE WHEN open_acc.id IS NOT NULL THEN CONCAT(open_acc.given_names, ' ', open_acc.family_names) ELSE NULL END AS opened_by_name,
         CASE WHEN close_acc.id IS NOT NULL THEN CONCAT(close_acc.given_names, ' ', close_acc.family_names) ELSE NULL END AS closed_by_name
       FROM app.class_sessions cs
       JOIN app.sections sec ON sec.id = cs.section_id
       JOIN app.grades g ON g.id = sec.grade_id
       JOIN app.levels lvl ON lvl.id = g.level_id
       JOIN app.shifts sh ON sh.id = sec.shift_id
       LEFT JOIN app.accounts owner_acc ON owner_acc.id = cs.owner_id
       LEFT JOIN app.accounts open_acc ON open_acc.id = cs.opened_by
       LEFT JOIN app.accounts close_acc ON close_acc.id = cs.closed_by
       WHERE cs.school_id = $1 AND cs.section_id = $2 AND cs.school_day = $3`,
      [schoolId, sectionId, targetSchoolDay]
    );

    if (sessionRes.rows.length === 0) {
      throw new NotFoundError('Sesión de clase no encontrada para la fecha solicitada');
    }
    const sRow = sessionRes.rows[0];

    // 6. Consultar estudiantes y ambos controles (puerta + aula)
    const studentsRes = await this.pool.query(
      `SELECT
         cr.student_id,
         st.code,
         st.given_names,
         st.family_names,
         cr.exempt,
         -- Puerta
         ge.id AS gate_entry_id,
         ge.observed_at AS gate_observed_at,
         ge.gate_point_name,
         ge.method AS gate_method,
         -- Aula
         r.presence AS class_presence,
         r.punctuality AS class_punctuality,
         r.recorded_at AS class_recorded_at,
         r.method AS class_method,
         r.justification AS class_justification,
         CASE WHEN r_acc.id IS NOT NULL THEN CONCAT(r_acc.given_names, ' ', r_acc.family_names) ELSE NULL END AS recorded_by_name
       FROM app.class_roster cr
       JOIN app.students st ON st.id = cr.student_id
       LEFT JOIN LATERAL (
         SELECT ge.*, gp.name AS gate_point_name
         FROM app.gate_entries ge
         JOIN app.gate_days gd ON gd.id = ge.gate_day_id
         LEFT JOIN app.gate_points gp ON gp.id = ge.gate_point_id
         WHERE ge.student_id = cr.student_id
           AND ge.school_id = cr.school_id
           AND gd.school_day = $1
           AND ge.status = 'ACTIVE'
         ORDER BY ge.observed_at ASC
         LIMIT 1
       ) ge ON TRUE
       LEFT JOIN app.class_results r ON r.session_id = cr.session_id AND r.student_id = cr.student_id AND r.status = 'ACTIVE'
       LEFT JOIN app.accounts r_acc ON r_acc.id = r.actor_id
       WHERE cr.session_id = $2
       ORDER BY st.family_names ASC, st.given_names ASC`,
      [targetSchoolDay, sRow.id]
    );

    let presentCount = 0;
    let absentCount = 0;
    let pendingCount = 0;
    let notRegisteredCount = 0;
    let exemptCount = 0;
    let gateCount = 0;

    const students: StudentDualControl[] = studentsRes.rows.map((row) => {
      const isExempt = Boolean(row.exempt);
      if (isExempt) exemptCount++;

      const gateEntered = Boolean(row.gate_entry_id);
      if (gateEntered) gateCount++;

      let presence: 'PRESENT' | 'ABSENT' | 'PENDING' | 'NOT_REGISTERED' = 'PENDING';
      if (sRow.state === 'CLOSED' && !isExempt && (!row.class_presence || row.class_presence === 'PENDING')) {
        presence = 'NOT_REGISTERED';
      } else if (row.class_presence) {
        presence = row.class_presence;
      }

      if (presence === 'PRESENT') presentCount++;
      else if (presence === 'ABSENT') absentCount++;
      else if (presence === 'NOT_REGISTERED') notRegisteredCount++;
      else if (!isExempt) pendingCount++;

      return {
        studentId: row.student_id,
        code: row.code,
        givenNames: row.given_names,
        familyNames: row.family_names,
        gate: {
          entered: gateEntered,
          entryTime: row.gate_observed_at ? new Date(row.gate_observed_at).toISOString() : null,
          gatePointName: row.gate_point_name || null,
          method: row.gate_method || null,
        },
        classroom: {
          presence,
          punctuality: row.class_punctuality || null,
          recordedAt: row.class_recorded_at ? new Date(row.class_recorded_at).toISOString() : null,
          recordedByName: row.recorded_by_name || null,
          method: row.class_method || null,
        },
        exempt: isExempt,
        justification: row.class_justification && row.class_justification !== 'NONE' ? row.class_justification : null,
      };
    });

    const corrRes = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM app.corrections WHERE target_id = $1 AND status = 'SUBMITTED'`,
      [sRow.id]
    );
    const pendingCorrectionsCount = corrRes.rows[0]?.count || 0;

    const totalRoster = students.length;

    const schoolDayStr = sRow.school_day.toISOString
      ? sRow.school_day.toISOString().split('T')[0]
      : String(sRow.school_day).slice(0, 10);

    return {
      session: {
        id: sRow.id,
        schoolId: sRow.school_id,
        sectionId: sRow.section_id,
        sectionName: sRow.section_name,
        gradeId: sRow.grade_id,
        gradeName: sRow.grade_name,
        levelId: sRow.level_id,
        levelName: sRow.level_name,
        shiftId: sRow.shift_id,
        shiftName: sRow.shift_name,
        schoolDay: schoolDayStr,
        state: sRow.state,
        qualityStatus: sRow.quality_status,
        ownerId: sRow.owner_id || null,
        ownerName: sRow.owner_name || null,
        openedByName: sRow.opened_by_name || null,
        closedByName: sRow.closed_by_name || null,
        ownershipVersion: Number(sRow.ownership_version),
        openedAt: sRow.opened_at ? new Date(sRow.opened_at).toISOString() : null,
        closedAt: sRow.closed_at ? new Date(sRow.closed_at).toISOString() : null,
        rosterVersion: Number(sRow.roster_version),
        version: Number(sRow.version),
        counts: {
          totalRoster,
          present: presentCount,
          absent: absentCount,
          pending: pendingCount,
          notRegistered: notRegisteredCount,
          exempt: exemptCount,
          gateEntries: gateCount,
        },
        pendingCorrectionsCount,
      },
      students,
    };
  }

  /**
   * Ejecuta la detección idempotente de discrepancias entre Puerta y Aula (RF-SUP-03).
   * - Solo evalúa sesiones formalmente concluidas (state = 'CLOSED').
   * - Sesiones en estado OPEN, PLANNED o con calidad REQUIRES_REVIEW no generan discrepancia definitiva.
   * - Compara de forma no acusatoria (motivo neutral sin calificar conducta como "fuga").
   * - Idempotente: actualiza discrepancias existentes sin duplicar registros.
   */
  async detectDiscrepancies(
    actorId: string,
    schoolId: string,
    input?: { schoolDay?: string; sectionId?: string }
  ): Promise<DiscrepancyItem[]> {
    const today = this.clock.todaySchoolDay();
    const targetSchoolDay = input?.schoolDay || today;

    // 1. Validar actor
    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    // 2. Verificar rol (ADMIN o TUTOR)
    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND role = 'ADMIN'
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, targetSchoolDay]
    );
    const isAdmin = adminCheck.rows.length > 0;

    let targetSectionIds: string[] = [];

    if (!isAdmin) {
      const tutorAssignments = await this.pool.query(
        `SELECT section_id FROM app.section_staff_assignments
         WHERE school_id = $1
           AND account_id = $2
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $3
           AND (valid_to IS NULL OR valid_to >= $3)`,
        [schoolId, actorId, targetSchoolDay]
      );
      if (tutorAssignments.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: requiere rol de administrador o asignación vigente de tutor de sección'
        );
      }
      const allowed = tutorAssignments.rows.map((r) => r.section_id);
      if (input?.sectionId) {
        if (!allowed.includes(input.sectionId)) {
          throw new ForbiddenError(
            'Acceso restringido: el tutor no tiene asignación vigente sobre la sección solicitada'
          );
        }
        targetSectionIds = [input.sectionId];
      } else {
        targetSectionIds = allowed;
      }
    } else {
      if (input?.sectionId) {
        targetSectionIds = [input.sectionId];
      } else {
        const secRes = await this.pool.query(
          `SELECT id FROM app.sections WHERE school_id = $1`,
          [schoolId]
        );
        targetSectionIds = secRes.rows.map((r) => r.id);
      }
    }

    if (targetSectionIds.length === 0) {
      return [];
    }

    const detectedItems: DiscrepancyItem[] = [];

    // 3. Inspeccionar cada sección
    for (const sectionId of targetSectionIds) {
      const sessionRes = await this.pool.query(
        `SELECT id, state, quality_status FROM app.class_sessions
         WHERE school_id = $1 AND section_id = $2 AND school_day = $3`,
        [schoolId, sectionId, targetSchoolDay]
      );

      if (sessionRes.rows.length === 0) {
        continue;
      }

      const session = sessionRes.rows[0];

      // Invariante normativo: Si el aula no está concluida (OPEN o PLANNED) o la calidad está en revisión,
      // NO se genera discrepancia definitiva.
      if (session.state !== 'CLOSED') {
        continue;
      }
      if (session.quality_status === 'REQUIRES_REVIEW') {
        continue;
      }

      // 4. Comparar puerta y aula por estudiante en el padrón fijado
      const compareRes = await this.pool.query(
        `SELECT
           cr.student_id,
           st.code AS student_code,
           CONCAT(st.given_names, ' ', st.family_names) AS student_name,
           sec.id AS section_id,
           sec.name AS section_name,
           cr.exempt,
           -- Puerta
           ge.id AS gate_entry_id,
           -- Aula
           r.id AS class_result_id,
           r.presence AS class_presence
         FROM app.class_roster cr
         JOIN app.students st ON st.id = cr.student_id
         JOIN app.sections sec ON sec.id = $1
         LEFT JOIN LATERAL (
           SELECT ge.id
           FROM app.gate_entries ge
           JOIN app.gate_days gd ON gd.id = ge.gate_day_id
           WHERE ge.student_id = cr.student_id
             AND ge.school_id = $2
             AND gd.school_day = $3
             AND ge.status = 'ACTIVE'
           LIMIT 1
         ) ge ON TRUE
         LEFT JOIN app.class_results r
           ON r.session_id = cr.session_id
          AND r.student_id = cr.student_id
          AND r.status = 'ACTIVE'
         WHERE cr.session_id = $4`,
        [sectionId, schoolId, targetSchoolDay, session.id]
      );

      for (const row of compareRes.rows) {
        if (row.exempt) {
          continue;
        }

        const hasGateEntry = Boolean(row.gate_entry_id);
        const presence = row.class_presence;

        let discType: 'ENTRY_ABSENT' | 'NO_ENTRY_PRESENT' | null = null;
        let gateState = hasGateEntry ? 'ENTRY' : 'NO_ENTRY';
        let classroomState = presence || 'NOT_REGISTERED';
        let reason = '';

        if (hasGateEntry && (presence === 'ABSENT' || !presence)) {
          discType = 'ENTRY_ABSENT';
          reason =
            presence === 'ABSENT'
              ? 'Revisión interna de diferencia: ingreso registrado en puerta y ausencia en aula cerrada; no constituye acusación de conducta.'
              : 'Revisión interna de diferencia: ingreso registrado en puerta y sin registro en aula cerrada; no constituye acusación de conducta.';
        } else if (!hasGateEntry && presence === 'PRESENT') {
          discType = 'NO_ENTRY_PRESENT';
          reason =
            'Revisión interna de diferencia: presencia registrada en aula sin registro de ingreso en puerta.';
        }

        if (discType) {
          const upsertRes = await this.pool.query(
            `INSERT INTO app.discrepancies (
               school_id, student_id, section_id, school_day, discrepancy_type,
               gate_state, classroom_state, gate_entry_id, class_result_id, class_session_id,
               status, reason, version, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5,
               $6, $7, $8, $9, $10,
               'OPEN', $11, 1, NOW()
             )
             ON CONFLICT (school_id, student_id, school_day, discrepancy_type)
             DO UPDATE SET
               gate_state = EXCLUDED.gate_state,
               classroom_state = EXCLUDED.classroom_state,
               gate_entry_id = EXCLUDED.gate_entry_id,
               class_result_id = EXCLUDED.class_result_id,
               class_session_id = EXCLUDED.class_session_id,
               updated_at = NOW()
             RETURNING *`,
            [
              schoolId,
              row.student_id,
              sectionId,
              targetSchoolDay,
              discType,
              gateState,
              classroomState,
              row.gate_entry_id || null,
              row.class_result_id || null,
              session.id,
              reason,
            ]
          );

          const saved = upsertRes.rows[0];
          detectedItems.push(this.mapDiscrepancyRow(saved, row.student_code, row.student_name, row.section_name));
        }
      }
    }

    return detectedItems;
  }

  /**
   * Consulta paginada y filtrada de discrepancias internas (RF-SUP-03, RF-SUP-04).
   */
  async listDiscrepancies(
    actorId: string,
    schoolId: string,
    filters?: DiscrepancyFilter
  ): Promise<DiscrepancyPage> {
    const parsed = DiscrepancyFilterSchema.safeParse(filters || {});
    if (!parsed.success) {
      throw new ValidationError(
        `Filtros de discrepancias inválidos: ${parsed.error.errors.map((e) => e.message).join(', ')}`
      );
    }
    const cleanFilters = parsed.data;

    const limit = cleanFilters.limit ?? 50;
    let offset = 0;
    if (cleanFilters.cursor) {
      try {
        const decoded = Buffer.from(cleanFilters.cursor, 'base64').toString('utf8');
        const parsedOffset = parseInt(decoded, 10);
        if (isNaN(parsedOffset) || parsedOffset < 0) throw new Error();
        offset = parsedOffset;
      } catch {
        throw new ValidationError('Cursor de paginación inválido');
      }
    }

    const today = this.clock.todaySchoolDay();
    const targetSchoolDay = cleanFilters.schoolDay || today;

    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'
         AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, targetSchoolDay]
    );
    const isAdmin = adminCheck.rows.length > 0;

    let allowedSectionIds: string[] | null = null;
    if (!isAdmin) {
      const tutorAssignments = await this.pool.query(
        `SELECT section_id FROM app.section_staff_assignments
         WHERE school_id = $1 AND account_id = $2 AND role_type = 'TUTOR'
           AND status = 'ACTIVE' AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
        [schoolId, actorId, targetSchoolDay]
      );
      if (tutorAssignments.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: requiere rol de administrador o asignación vigente de tutor de sección'
        );
      }
      allowedSectionIds = tutorAssignments.rows.map((r) => r.section_id);

      if (cleanFilters.sectionId && !allowedSectionIds.includes(cleanFilters.sectionId)) {
        throw new ForbiddenError(
          'Acceso restringido: el tutor no tiene asignación vigente sobre la sección solicitada'
        );
      }
    }

    const whereClauses: string[] = [`d.school_id = $1`];
    const queryParams: any[] = [schoolId];
    let paramIndex = 2;

    if (cleanFilters.schoolDay) {
      whereClauses.push(`d.school_day = $${paramIndex++}`);
      queryParams.push(cleanFilters.schoolDay);
    }

    if (cleanFilters.sectionId) {
      whereClauses.push(`d.section_id = $${paramIndex++}`);
      queryParams.push(cleanFilters.sectionId);
    } else if (allowedSectionIds) {
      whereClauses.push(`d.section_id = ANY($${paramIndex++})`);
      queryParams.push(allowedSectionIds);
    }

    if (cleanFilters.studentId) {
      whereClauses.push(`d.student_id = $${paramIndex++}`);
      queryParams.push(cleanFilters.studentId);
    }

    if (cleanFilters.status) {
      whereClauses.push(`d.status = $${paramIndex++}`);
      queryParams.push(cleanFilters.status);
    }

    if (cleanFilters.discrepancyType) {
      whereClauses.push(`d.discrepancy_type = $${paramIndex++}`);
      queryParams.push(cleanFilters.discrepancyType);
    }

    const whereSql = whereClauses.join(' AND ');

    const countRes = await this.pool.query(
      `SELECT COUNT(*)::int AS total FROM app.discrepancies d WHERE ${whereSql}`,
      queryParams
    );
    const total = countRes.rows[0]?.total || 0;

    const dataSql = `
      SELECT
        d.*,
        st.code AS student_code,
        CONCAT(st.given_names, ' ', st.family_names) AS student_name,
        sec.name AS section_name,
        CASE WHEN acc.id IS NOT NULL THEN CONCAT(acc.given_names, ' ', acc.family_names) ELSE NULL END AS assigned_to_name
      FROM app.discrepancies d
      JOIN app.students st ON st.id = d.student_id
      JOIN app.sections sec ON sec.id = d.section_id
      LEFT JOIN app.accounts acc ON acc.id = d.assigned_to
      WHERE ${whereSql}
      ORDER BY d.school_day DESC, d.created_at DESC, d.id ASC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++}
    `;
    queryParams.push(limit, offset);

    const dataRes = await this.pool.query(dataSql, queryParams);

    const items: DiscrepancyItem[] = dataRes.rows.map((r) =>
      this.mapDiscrepancyRow(r, r.student_code, r.student_name, r.section_name, r.assigned_to_name)
    );

    const hasMore = offset + items.length < total;
    const nextCursor = hasMore ? Buffer.from(String(offset + limit)).toString('base64') : null;

    return {
      items,
      nextCursor,
      total,
    };
  }

  /**
   * Actualiza, investiga o resuelve una discrepancia interna (RF-SUP-04).
   * - Control de concurrencia optimista con expectedVersion.
   * - Prohibición estricta de re-modificar discrepancias en estado terminal (RESOLVED, DISMISSED).
   * - Motivo obligatorio para estados terminales.
   * - Validación de cuenta asignada y corrección vinculada.
   * - Autorización: ADMIN o TUTOR asignado activo de la sección correspondiente.
   * - Invariante normativo: cerrar caso no modifica ni inventa registros de puerta ni de aula.
   */
  async updateDiscrepancy(
    actorId: string,
    schoolId: string,
    discrepancyId: string,
    input: UpdateDiscrepancyInput
  ): Promise<DiscrepancyItem> {
    const parsed = UpdateDiscrepancyInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ValidationError(
        `Datos de actualización de discrepancia inválidos: ${parsed.error.errors.map((e) => e.message).join(', ')}`
      );
    }
    const cleanInput = parsed.data;

    // 1. Validar actor
    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    // 2. Obtener discrepancia actual
    const discRes = await this.pool.query(
      `SELECT d.*, sec.name AS section_name, st.code AS student_code, CONCAT(st.given_names, ' ', st.family_names) AS student_name
       FROM app.discrepancies d
       JOIN app.sections sec ON sec.id = d.section_id
       JOIN app.students st ON st.id = d.student_id
       WHERE d.id = $1 AND d.school_id = $2`,
      [discrepancyId, schoolId]
    );
    if (discRes.rows.length === 0) {
      throw new NotFoundError('Discrepancia no encontrada');
    }
    const current = discRes.rows[0];

    const schoolDayStr = current.school_day.toISOString
      ? current.school_day.toISOString().split('T')[0]
      : String(current.school_day).slice(0, 10);

    // 3. Verificar autorización (ADMIN o TUTOR de la sección en la fecha de la discrepancia)
    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'
         AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, schoolDayStr]
    );
    const isAdmin = adminCheck.rows.length > 0;

    if (!isAdmin) {
      const tutorCheck = await this.pool.query(
        `SELECT 1 FROM app.section_staff_assignments
         WHERE school_id = $1
           AND section_id = $2
           AND account_id = $3
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $4
           AND (valid_to IS NULL OR valid_to >= $4)`,
        [schoolId, current.section_id, actorId, schoolDayStr]
      );
      if (tutorCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: requiere rol de administrador o asignación vigente de tutor sobre la sección de la discrepancia'
        );
      }
    }

    // 4. Invariante: no se puede modificar una discrepancia en estado terminal (RESOLVED o DISMISSED)
    if (current.status === 'RESOLVED' || current.status === 'DISMISSED') {
      throw new ConflictError(
        `No se puede modificar una discrepancia que ya se encuentra en estado terminal (${current.status})`
      );
    }

    // 5. Control de concurrencia optimista
    if (Number(current.version) !== cleanInput.expectedVersion) {
      throw new ConflictError(
        `Conflicto de concurrencia: la versión esperada (${cleanInput.expectedVersion}) no coincide con la versión actual (${current.version})`
      );
    }

    // 6. Validar assignedTo si se envía
    let assignedToName: string | null = null;
    if (cleanInput.assignedTo !== undefined) {
      if (cleanInput.assignedTo !== null) {
        const assignedAcc = await this.pool.query(
          `SELECT acc.id, CONCAT(acc.given_names, ' ', acc.family_names) AS full_name
           FROM app.accounts acc
           JOIN app.account_roles ar ON ar.account_id = acc.id AND ar.school_id = $1
           WHERE acc.id = $2 AND acc.active = TRUE`,
          [schoolId, cleanInput.assignedTo]
        );
        if (assignedAcc.rows.length === 0) {
          throw new ValidationError('La cuenta asignada no existe, está inactiva o no pertenece al colegio');
        }
        assignedToName = assignedAcc.rows[0].full_name;
      }
    } else if (current.assigned_to) {
      const assignedAcc = await this.pool.query(
        `SELECT CONCAT(given_names, ' ', family_names) AS full_name FROM app.accounts WHERE id = $1`,
        [current.assigned_to]
      );
      assignedToName = assignedAcc.rows[0]?.full_name || null;
    }

    // 7. Validar correctionId si se envía
    if (cleanInput.correctionId !== undefined && cleanInput.correctionId !== null) {
      const corrRes = await this.pool.query(
        `SELECT id, student_id FROM app.corrections
         WHERE id = $1 AND school_id = $2`,
        [cleanInput.correctionId, schoolId]
      );
      if (corrRes.rows.length === 0) {
        throw new ValidationError('La corrección referenciada no existe');
      }
      if (corrRes.rows[0].student_id !== current.student_id) {
        throw new ValidationError('La corrección referenciada no corresponde al estudiante de la discrepancia');
      }
    }

    // 8. Actualizar en app.discrepancies
    const nextStatus = cleanInput.status ?? current.status;
    const nextAssignedTo = cleanInput.assignedTo !== undefined ? cleanInput.assignedTo : current.assigned_to;
    const nextNotes = cleanInput.notes !== undefined ? cleanInput.notes : current.notes;
    const nextReason = cleanInput.reason !== undefined ? cleanInput.reason : current.reason;
    const nextCorrectionId = cleanInput.correctionId !== undefined ? cleanInput.correctionId : current.correction_id;
    const nextVersion = Number(current.version) + 1;

    const updateRes = await this.pool.query(
      `UPDATE app.discrepancies
       SET status = $1,
           assigned_to = $2,
           notes = $3,
           reason = $4,
           correction_id = $5,
           version = $6,
           updated_at = NOW()
       WHERE id = $7 AND school_id = $8 AND version = $9
       RETURNING *`,
      [
        nextStatus,
        nextAssignedTo,
        nextNotes,
        nextReason,
        nextCorrectionId,
        nextVersion,
        discrepancyId,
        schoolId,
        current.version,
      ]
    );

    if (updateRes.rows.length === 0) {
      throw new ConflictError('Conflicto de concurrencia: la discrepancia fue modificada concurrentemente');
    }

    const updatedRow = updateRes.rows[0];
    return this.mapDiscrepancyRow(
      updatedRow,
      current.student_code,
      current.student_name,
      current.section_name,
      assignedToName
    );
  }

  private mapDiscrepancyRow(
    r: any,
    studentCode: string,
    studentName: string,
    sectionName: string,
    assignedToName?: string | null
  ): DiscrepancyItem {
    const schoolDayStr = r.school_day.toISOString
      ? r.school_day.toISOString().split('T')[0]
      : String(r.school_day).slice(0, 10);

    return {
      id: r.id,
      schoolId: r.school_id,
      studentId: r.student_id,
      studentCode,
      studentName,
      sectionId: r.section_id,
      sectionName,
      schoolDay: schoolDayStr,
      discrepancyType: r.discrepancy_type,
      gateState: r.gate_state,
      classroomState: r.classroom_state,
      gateEntryId: r.gate_entry_id || null,
      classResultId: r.class_result_id || null,
      classSessionId: r.class_session_id,
      status: r.status,
      assignedTo: r.assigned_to || null,
      assignedToName: assignedToName || null,
      reason: r.reason || null,
      notes: r.notes || null,
      correctionId: r.correction_id || null,
      version: Number(r.version),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  /**
   * Garantiza que las sesiones esperadas de las secciones estén materializadas en estado PLANNED
   * con su padrón de estudiantes matriculados para la fecha solicitada.
   */
  private async ensurePlannedSessionsMaterialized(
    schoolId: string,
    schoolDay: string,
    filterSectionIds: string[] | null
  ): Promise<void> {
    let sectionsQuery = `
      SELECT sec.id, sec.shift_id
      FROM app.sections sec
      WHERE sec.school_id = $1
    `;
    const params: any[] = [schoolId];

    if (filterSectionIds && filterSectionIds.length > 0) {
      sectionsQuery += ` AND sec.id = ANY($2)`;
      params.push(filterSectionIds);
    }

    const sectionsRes = await this.pool.query(sectionsQuery, params);

    for (const sec of sectionsRes.rows) {
      const existing = await this.pool.query(
        `SELECT id FROM app.class_sessions WHERE school_id = $1 AND section_id = $2 AND school_day = $3`,
        [schoolId, sec.id, schoolDay]
      );

      if (existing.rows.length === 0) {
        const client = await this.pool.connect();
        try {
          await client.query('BEGIN');

          const sessionIdRes = await client.query(
            `INSERT INTO app.class_sessions (
               school_id, section_id, school_day, state, quality_status,
               owner_id, ownership_version, schedule_version_id, roster_version, version
             ) VALUES ($1, $2, $3, 'PLANNED', 'NORMAL', NULL, 0, NULL, 1, 1)
             ON CONFLICT (school_id, section_id, school_day) DO NOTHING
             RETURNING id`,
            [schoolId, sec.id, schoolDay]
          );

          if (sessionIdRes.rows.length > 0) {
            const sessionId = sessionIdRes.rows[0].id;
            // Materializar snapshot de matrícula activa en app.class_roster
            await client.query(
              `INSERT INTO app.class_roster (
                 session_id, school_id, student_id, enrollment_snapshot, exempt, version, created_at
               )
               SELECT
                 $1, $2, en.student_id,
                 jsonb_build_object(
                   'studentId', st.id,
                   'code', st.code,
                   'givenNames', st.given_names,
                   'familyNames', st.family_names,
                   'sectionId', en.section_id
                 ),
                 EXISTS(
                   SELECT 1 FROM app.exemptions ex
                   WHERE ex.school_id = $2
                     AND ex.student_id = en.student_id
                     AND ex.context IN ('CLASS', 'ALL')
                     AND ex.status = 'APPROVED'
                     AND $3 >= ex.start_date AND $3 <= ex.end_date
                 ),
                 1, NOW()
               FROM app.enrollments en
               JOIN app.students st ON st.id = en.student_id
               WHERE en.school_id = $2
                 AND en.section_id = $4
                 AND en.status = 'ACTIVE'
               ON CONFLICT (session_id, student_id) DO NOTHING`,
              [sessionId, schoolId, schoolDay, sec.id]
            );
          }

          await client.query('COMMIT');
        } catch {
          await client.query('ROLLBACK');
        } finally {
          client.release();
        }
      }
    }
  }

  /**
   * Reconstruye la historia completa de responsables y la línea de tiempo auditable de una sesión (RF-SUP-05).
   * - Solo administradores o tutores asignados a la sección de la sesión tienen acceso.
   * - Reconstruye cronológicamente aperturas, registros de presencia, transferencias, cierres, reaperturas y correcciones.
   * - Invariante: las modificaciones posteriores a cuentas no eliminan la identidad histórica del actor.
   */
  async getSessionHistory(
    actorId: string,
    schoolId: string,
    sessionId: string
  ): Promise<SessionHistory> {
    // 1. Verificar existencia y validez de la cuenta del actor
    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    // 2. Obtener datos de la sesión
    const sessionRes = await this.pool.query(
      `SELECT cs.id, cs.school_id, cs.section_id, cs.school_day, cs.state,
              cs.closure_cycle, cs.opened_by, cs.opened_at, cs.closed_by, cs.closed_at,
              cs.closure_history, sec.name as section_name
       FROM app.class_sessions cs
       JOIN app.sections sec ON sec.id = cs.section_id
       WHERE cs.id = $1 AND cs.school_id = $2`,
      [sessionId, schoolId]
    );
    if (sessionRes.rows.length === 0) {
      throw new NotFoundError('Sesión de clase no encontrada');
    }
    const session = sessionRes.rows[0];
    const schoolDayStr =
      typeof session.school_day === 'string'
        ? session.school_day.slice(0, 10)
        : new Date(session.school_day).toISOString().slice(0, 10);

    // 3. Verificar permisos de acceso (ADMIN o TUTOR de la sección)
    const today = this.clock.todaySchoolDay();
    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND role = 'ADMIN'
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );
    const isAdmin = adminCheck.rows.length > 0;

    if (!isAdmin) {
      const tutorCheck = await this.pool.query(
        `SELECT 1
         FROM app.section_staff_assignments
         WHERE school_id = $1
           AND section_id = $2
           AND account_id = $3
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $4
           AND (valid_to IS NULL OR valid_to >= $4)`,
        [schoolId, session.section_id, actorId, today]
      );
      if (tutorCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: requiere rol de administrador o asignación vigente de tutor de la sección'
        );
      }
    }

    // 4. Reconstrucción de la línea de tiempo de eventos
    const rawEvents: Array<{
      eventId: string;
      eventType: SessionHistoryEventType;
      occurredAt: string;
      actorId: string;
      details?: Record<string, any>;
    }> = [];

    // A. SESSION_OPENED
    if (session.opened_by && session.opened_at) {
      rawEvents.push({
        eventId: `${session.id}:OPENED`,
        eventType: 'SESSION_OPENED',
        occurredAt: new Date(session.opened_at).toISOString(),
        actorId: session.opened_by,
        details: {
          sectionId: session.section_id,
          schoolDay: schoolDayStr,
        },
      });
    }

    // B. PRESENCE_RECORDED (registros de asistencia en aula excluyendo cierres automáticos)
    const resultsRes = await this.pool.query(
      `SELECT id, student_id, actor_id, recorded_at, method, presence, punctuality, observation
       FROM app.class_results
       WHERE session_id = $1 AND method != 'SYSTEM_CLOSURE'
       ORDER BY recorded_at ASC`,
      [sessionId]
    );
    for (const row of resultsRes.rows) {
      rawEvents.push({
        eventId: row.id,
        eventType: 'PRESENCE_RECORDED',
        occurredAt: new Date(row.recorded_at).toISOString(),
        actorId: row.actor_id,
        details: {
          studentId: row.student_id,
          method: row.method,
          presence: row.presence,
          punctuality: row.punctuality,
          observation: row.observation,
        },
      });
    }

    // C. TRANSFER_REQUESTED, TRANSFER_ACCEPTED, TRANSFER_CANCELLED
    const transfersRes = await this.pool.query(
      `SELECT id, from_account_id, to_account_id, reason, state, cancellation_reason, accepted_at, cancelled_at, created_at, updated_at
       FROM app.session_transfers
       WHERE session_id = $1
       ORDER BY created_at ASC`,
      [sessionId]
    );
    for (const tr of transfersRes.rows) {
      rawEvents.push({
        eventId: `${tr.id}:REQUESTED`,
        eventType: 'TRANSFER_REQUESTED',
        occurredAt: new Date(tr.created_at).toISOString(),
        actorId: tr.from_account_id,
        details: {
          transferId: tr.id,
          toAccountId: tr.to_account_id,
          reason: tr.reason,
        },
      });

      if (tr.state === 'ACCEPTED' && tr.accepted_at) {
        rawEvents.push({
          eventId: `${tr.id}:ACCEPTED`,
          eventType: 'TRANSFER_ACCEPTED',
          occurredAt: new Date(tr.accepted_at).toISOString(),
          actorId: tr.to_account_id,
          details: {
            transferId: tr.id,
          },
        });
      }

      if (tr.state === 'CANCELLED' && (tr.cancelled_at || tr.updated_at)) {
        rawEvents.push({
          eventId: `${tr.id}:CANCELLED`,
          eventType: 'TRANSFER_CANCELLED',
          occurredAt: new Date(tr.cancelled_at || tr.updated_at).toISOString(),
          actorId: tr.from_account_id,
          details: {
            transferId: tr.id,
            cancellationReason: tr.cancellation_reason,
          },
        });
      }
    }

    // D. SESSION_CLOSED y SESSION_REOPENED
    const closureHistory = Array.isArray(session.closure_history) ? session.closure_history : [];
    const closedTimesSeen = new Set<string>();

    for (const entry of closureHistory) {
      if (entry.closedBy && entry.closedAt) {
        const closedIso = new Date(entry.closedAt).toISOString();
        const key = `${entry.cycle}_${closedIso}`;
        if (!closedTimesSeen.has(key)) {
          closedTimesSeen.add(key);
          rawEvents.push({
            eventId: `${session.id}:CLOSED:${entry.cycle}:${closedIso}`,
            eventType: 'SESSION_CLOSED',
            occurredAt: closedIso,
            actorId: entry.closedBy,
            details: {
              cycle: entry.cycle,
            },
          });
        }
      }

      if (entry.reopenedBy && entry.reopenedAt) {
        const reopenedIso = new Date(entry.reopenedAt).toISOString();
        rawEvents.push({
          eventId: `${session.id}:REOPENED:${entry.cycle}:${reopenedIso}`,
          eventType: 'SESSION_REOPENED',
          occurredAt: reopenedIso,
          actorId: entry.reopenedBy,
          details: {
            cycle: entry.cycle,
            reason: entry.reason,
            reopenPreviewId: entry.reopenPreviewId,
          },
        });
      }
    }

    if (session.state === 'CLOSED' && session.closed_by && session.closed_at) {
      const currentClosedIso = new Date(session.closed_at).toISOString();
      const currentKey = `${session.closure_cycle}_${currentClosedIso}`;
      if (!closedTimesSeen.has(currentKey)) {
        closedTimesSeen.add(currentKey);
        rawEvents.push({
          eventId: `${session.id}:CLOSED:${session.closure_cycle}:${currentClosedIso}`,
          eventType: 'SESSION_CLOSED',
          occurredAt: currentClosedIso,
          actorId: session.closed_by,
          details: {
            cycle: session.closure_cycle,
          },
        });
      }
    }

    // E. CORRECTION_APPLIED
    const correctionsRes = await this.pool.query(
      `SELECT id, student_id, school_day, type, status, requested_change,
              reason, requested_by, requested_at, decided_by, decided_at, decision_reason
       FROM app.corrections
       WHERE school_id = $1
         AND context = 'CLASS'
         AND school_day = $2
         AND student_id IN (
           SELECT student_id FROM app.class_roster WHERE session_id = $3
           UNION
           SELECT student_id FROM app.class_results WHERE session_id = $3
         )
       ORDER BY COALESCE(decided_at, requested_at) ASC`,
      [schoolId, schoolDayStr, sessionId]
    );
    for (const cor of correctionsRes.rows) {
      const occurred = cor.decided_at || cor.requested_at;
      rawEvents.push({
        eventId: cor.id,
        eventType: 'CORRECTION_APPLIED',
        occurredAt: new Date(occurred).toISOString(),
        actorId: cor.decided_by || cor.requested_by,
        details: {
          correctionId: cor.id,
          studentId: cor.student_id,
          type: cor.type,
          status: cor.status,
          reason: cor.reason,
          decisionReason: cor.decision_reason,
          requestedChange: cor.requested_change,
        },
      });
    }

    // 5. Mapeo de nombres históricos de cuentas
    const actorIds = [...new Set(rawEvents.map((e) => e.actorId).filter(Boolean))];
    const actorsMap = new Map<string, string>();
    if (actorIds.length > 0) {
      const accountsRes = await this.pool.query(
        `SELECT id, given_names, family_names, email FROM app.accounts WHERE id = ANY($1)`,
        [actorIds]
      );
      for (const acc of accountsRes.rows) {
        const fullName = `${acc.given_names || ''} ${acc.family_names || ''}`.trim();
        actorsMap.set(acc.id, fullName || acc.email || 'Usuario');
      }
    }

    // 6. Ordenamiento cronológico estricto (occurredAt ascendente)
    rawEvents.sort(
      (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime()
    );

    const timeline: SessionHistoryEvent[] = rawEvents.map((ev) => ({
      eventId: ev.eventId,
      eventType: ev.eventType,
      occurredAt: ev.occurredAt,
      actorId: ev.actorId,
      actorName: actorsMap.get(ev.actorId) || 'Usuario',
      details: ev.details,
    }));

    return {
      sessionId: session.id,
      schoolId: session.school_id,
      sectionId: session.section_id,
      sectionName: session.section_name,
      schoolDay: schoolDayStr,
      currentState: session.state,
      currentClosureCycle: Number(session.closure_cycle ?? 1),
      timeline,
    };
  }
}
