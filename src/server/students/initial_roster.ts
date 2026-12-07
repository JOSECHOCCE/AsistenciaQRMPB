import type { PoolClient } from 'pg';
import { ConflictError, ValidationError } from '../contracts/errors.js';

export interface InitialRosterAlignment {
  enrollmentId: string;
  previousStart: string;
  startDate: string;
}

/** The caller owns the school structure lock, transaction and audit. */
export async function alignInitialRosterStart(
  client: PoolClient,
  schoolId: string,
  yearId: string,
  startDate: string,
  previousYearStart: string,
): Promise<{ enrollments: InitialRosterAlignment[]; unfixedPlanIds: string[] }> {
  const candidates = await client.query<{ id: string; valid_from: string; valid_to: string | null }>(
    `SELECT e.id,e.valid_from::text,e.valid_to::text FROM app.enrollments e
     WHERE e.school_id=$1 AND e.academic_year_id=$2
       AND e.status IN ('ACTIVE','TRANSFERRED') AND e.valid_from <> $3::date
       AND e.id::text IN (
         SELECT created.value->>'enrollmentId' FROM app.import_jobs j
         CROSS JOIN LATERAL jsonb_array_elements(COALESCE(j.commit_summary->'rows','[]'::jsonb)) created(value)
         JOIN app.import_rows r ON r.job_id=j.id AND r.row_key=created.value->>'rowKey'
         WHERE j.school_id=$1 AND j.academic_year_id=$2 AND j.kind='ROSTER' AND j.status='COMMITTED'
           AND r.commit_status='COMMITTED' AND r.details->>'dateBasis'='YEAR_START'
           AND created.value->>'action'='CREATE' AND created.value->>'status'='COMMITTED'
           AND created.value->>'studentId'=e.student_id::text
       ) ORDER BY e.id FOR UPDATE`,
    [schoolId, yearId, startDate],
  );
  if (startDate !== previousYearStart || candidates.rows.length > 0) {
    const history = await client.query<{ fixed: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM app.gate_expected ge JOIN app.sections s ON s.id=ge.section_id
         WHERE ge.school_id=$1 AND s.academic_year_id=$2
         UNION ALL
         SELECT 1 FROM app.class_roster cr JOIN app.class_sessions cs ON cs.id=cr.session_id
         JOIN app.sections s ON s.id=cs.section_id
         WHERE cr.school_id=$1 AND s.academic_year_id=$2
       ) AS fixed`,
      [schoolId, yearId],
    );
    if (history.rows[0].fixed) {
      throw new ConflictError(
        'El año ya tiene padrones de asistencia fijados. Revisa el historial en Reportes antes de corregir su fecha de inicio.',
        'ATTENDANCE_IMPACT_CONFLICT',
      );
    }
  }
  if (candidates.rows.some(row => row.valid_to && row.valid_to < startDate)) {
    throw new ValidationError('El inicio del año queda después de una asignación inicial ya finalizada. Revisa las fechas del padrón.');
  }
  if (!candidates.rows.length) return { enrollments: [], unfixedPlanIds: [] };
  await client.query(
    `UPDATE app.enrollments SET valid_from=$1::date,version=version+1,updated_at=NOW() WHERE id=ANY($2::uuid[])`,
    [startDate, candidates.rows.map(row => row.id)],
  );
  // Empty, never-started plans contain no fixed roster. Keep their identities and refresh them on demand.
  const plans = await client.query<{ id: string }>(
    `UPDATE app.class_sessions cs SET roster_version=0,version=cs.version+1,updated_at=NOW()
     FROM app.sections s WHERE cs.section_id=s.id AND cs.school_id=$1 AND s.academic_year_id=$2
       AND cs.state='PLANNED' AND cs.owner_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM app.class_roster cr WHERE cr.session_id=cs.id)
       AND NOT EXISTS (SELECT 1 FROM app.class_results cr WHERE cr.session_id=cs.id)
     RETURNING cs.id`,
    [schoolId, yearId],
  );
  return {
    enrollments: candidates.rows.map(row => ({ enrollmentId: row.id, previousStart: row.valid_from, startDate })),
    unfixedPlanIds: plans.rows.map(row => row.id),
  };
}
