import type { Pool } from 'pg';
import type { SessionView } from '../contracts/dtos/auth.js';
import { WorkspaceViewSchema, type WorkspaceView } from '../contracts/dtos/workspace.js';
import { AuthenticationError, ForbiddenError } from '../contracts/errors.js';
import type { Clock } from '../utils/clock.js';

// A single statement keeps identity, dated roles and scoped contexts in one database snapshot.
const selfContextSql = `
WITH roles AS (
  SELECT DISTINCT r.school_id, r.role, s.name, s.timezone, s.gate_enabled, s.class_enabled, s.version AS channels_version,
    (timezone(s.timezone, $2::timestamptz))::date AS day
  FROM app.account_roles r JOIN app.schools s ON s.id = r.school_id
  JOIN app.accounts a ON a.id = r.account_id AND a.active
  WHERE r.account_id = $1 AND s.status = 'ACTIVE'
    AND r.valid_from <= (timezone(s.timezone, $2::timestamptz))::date
    AND (r.valid_to IS NULL OR r.valid_to >= (timezone(s.timezone, $2::timestamptz))::date)
), grants AS (
  SELECT DISTINCT g.permission, g.scope_type, g.scope_id, r.school_id
  FROM app.scope_grants g JOIN roles r ON
    (g.scope_type = 'SCHOOL' AND g.scope_id = r.school_id) OR
    (g.scope_type = 'SECTION' AND EXISTS (SELECT 1 FROM app.sections x WHERE x.id = g.scope_id AND x.school_id = r.school_id)) OR
    (g.scope_type IN ('SHIFT','GATE_SHIFT') AND EXISTS (SELECT 1 FROM app.shifts x WHERE x.id = g.scope_id AND x.school_id = r.school_id)) OR
    (g.scope_type = 'GATE_POINT' AND EXISTS (SELECT 1 FROM app.gate_points x WHERE x.id = g.scope_id AND x.school_id = r.school_id))
  WHERE g.account_id = $1 AND g.revoked_at IS NULL AND g.valid_from <= r.day
    AND (g.valid_to IS NULL OR g.valid_to >= r.day)
), staff AS (
  SELECT DISTINCT a.section_id, a.role_type, a.school_id
  FROM app.section_staff_assignments a JOIN roles r ON r.school_id = a.school_id AND r.role = 'TEACHER'
  WHERE a.account_id = $1 AND a.status = 'ACTIVE' AND a.revoked_at IS NULL
    AND a.valid_from <= r.day AND (a.valid_to IS NULL OR a.valid_to >= r.day)
    AND (a.weekdays IS NULL OR EXTRACT(ISODOW FROM r.day)::int = ANY(a.weekdays))
), section_access AS (
  SELECT r.school_id, r.role, sec.id,
    gr.name || ' ' || sec.name || ' · ' || lv.name AS label,
    sh.name || ' · ' || yr.name AS detail,
    EXISTS (SELECT 1 FROM staff a WHERE a.section_id = sec.id AND a.school_id = r.school_id) AS assigned,
    r.role = 'TEACHER' AND EXISTS (SELECT 1 FROM staff a WHERE a.section_id = sec.id AND a.school_id = r.school_id AND a.role_type = 'TUTOR') AS tutor,
    EXISTS (SELECT 1 FROM grants g WHERE g.school_id = r.school_id AND g.permission IN ('class.scan','class.start','class.close','class.transfer')
      AND ((g.scope_type = 'SCHOOL' AND g.scope_id = r.school_id) OR (g.scope_type = 'SECTION' AND g.scope_id = sec.id))) AS classroom,
    EXISTS (SELECT 1 FROM grants g WHERE g.school_id = r.school_id AND g.permission = 'report.export'
      AND ((g.scope_type = 'SCHOOL' AND g.scope_id = r.school_id) OR (g.scope_type = 'SECTION' AND g.scope_id = sec.id))) AS reports,
    EXISTS (SELECT 1 FROM grants g WHERE g.school_id = r.school_id AND g.permission IN ('class.request_correction','class.review_correction')
      AND ((g.scope_type = 'SCHOOL' AND g.scope_id = r.school_id) OR (g.scope_type = 'SECTION' AND g.scope_id = sec.id))) AS corrections
  FROM roles r JOIN app.sections sec ON sec.school_id = r.school_id AND sec.active
  JOIN app.academic_years yr ON yr.id = sec.academic_year_id AND yr.school_id = r.school_id
    AND yr.status IN ('OPEN','ACTIVE') AND r.day BETWEEN yr.start_date AND yr.end_date
  JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = r.school_id
  JOIN app.levels lv ON lv.id = gr.level_id AND lv.school_id = r.school_id
  JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = r.school_id AND sh.level_id = lv.id
  WHERE r.role IN ('ADMIN','TEACHER','CONTROL_STAFF')
), contexts AS (
  SELECT school_id, jsonb_build_object('id',id,'role',role,'kind','SECTION','label',label,'detail',detail,'tutor',false,
    'capabilities', array_remove(ARRAY[
      CASE WHEN role IN ('ADMIN','TEACHER') OR classroom THEN 'classroom' END,
      CASE WHEN role = 'ADMIN' THEN 'reports' END,
      CASE WHEN role = 'ADMIN' OR corrections THEN 'corrections' END
    ],NULL)) AS context
  FROM section_access WHERE role IN ('ADMIN','TEACHER') OR (role = 'CONTROL_STAFF' AND classroom)
  UNION ALL
  SELECT r.school_id, jsonb_build_object('id',st.id,'role','GUARDIAN','kind','STUDENT',
    'label',st.given_names || ' ' || st.family_names,'detail',COALESCE(en.label,'Sin matrícula vigente'),'tutor',false,'capabilities',ARRAY[]::text[])
  FROM roles r JOIN app.guardians gu ON gu.school_id = r.school_id AND gu.account_id = $1 AND gu.status = 'ACTIVE'
  JOIN app.guardian_student_links link ON link.guardian_id = gu.id AND link.school_id = r.school_id AND link.status = 'ACTIVE'
    AND link.valid_from <= r.day AND (link.valid_to IS NULL OR link.valid_to >= r.day)
  JOIN app.students st ON st.id = link.student_id AND st.school_id = r.school_id AND st.status = 'ACTIVE'
  LEFT JOIN LATERAL (
    SELECT gr.name || ' ' || sec.name || ' · ' || lv.name || ' · ' || sh.name || ' · ' || yr.name AS label
    FROM app.enrollments e JOIN app.sections sec ON sec.id = e.section_id AND sec.school_id = r.school_id AND sec.active
    JOIN app.academic_years yr ON yr.id = e.academic_year_id AND yr.id = sec.academic_year_id AND yr.school_id = r.school_id
    JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = r.school_id
    JOIN app.levels lv ON lv.id = gr.level_id AND lv.school_id = r.school_id
    JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = r.school_id AND sh.level_id = lv.id
    WHERE e.school_id = r.school_id AND e.student_id = st.id AND e.status = 'ACTIVE'
      AND e.valid_from <= r.day AND (e.valid_to IS NULL OR e.valid_to >= r.day)
    ORDER BY e.valid_from DESC, e.id LIMIT 1
  ) en ON true WHERE r.role = 'GUARDIAN'
  UNION ALL
  SELECT r.school_id, jsonb_build_object('id',sh.id,'role',r.role,'kind','GATE_SHIFT',
    'label',sh.name,'detail',lv.name || ' · Puerta','tutor',false,'capabilities',ARRAY['gate'])
  FROM roles r JOIN app.shifts sh ON sh.school_id = r.school_id
  JOIN app.levels lv ON lv.id = sh.level_id AND lv.school_id = r.school_id
  WHERE r.role IN ('ADMIN','TEACHER','CONTROL_STAFF') AND (r.role IN ('ADMIN','CONTROL_STAFF') OR EXISTS (
    SELECT 1 FROM grants g WHERE g.school_id = r.school_id AND g.permission = 'gate.scan' AND (
      (g.scope_type = 'SCHOOL' AND g.scope_id = r.school_id) OR
      (g.scope_type IN ('SHIFT','GATE_SHIFT') AND g.scope_id = sh.id) OR g.scope_type = 'GATE_POINT')))
)
SELECT a.id, trim(a.given_names || ' ' || a.family_names) AS display_name,
  (EXISTS (SELECT 1 FROM roles WHERE role = 'ADMIN') OR EXISTS (SELECT 1 FROM app.account_mfa m WHERE m.account_id = a.id)) AS mfa_needed,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',sc.school_id,'name',sc.name,'day',sc.day::text,
    'gateEnabled',sc.gate_enabled,'classEnabled',sc.class_enabled,'channelsVersion',sc.channels_version,
    'roles',(SELECT jsonb_agg(r.role ORDER BY r.role) FROM roles r WHERE r.school_id = sc.school_id),
    'contexts',COALESCE((SELECT jsonb_agg(c.context ORDER BY c.context->>'role',c.context->>'label',c.context->>'id')
      FROM (SELECT DISTINCT school_id,context FROM contexts) c WHERE c.school_id = sc.school_id),'[]'::jsonb)) ORDER BY sc.name,sc.school_id)
    FROM (SELECT DISTINCT school_id,name,day,gate_enabled,class_enabled,channels_version FROM roles) sc),'[]'::jsonb) AS schools
FROM app.accounts a WHERE a.id = $1 AND a.active`;

export class WorkspaceService {
  constructor(private readonly pool: Pick<Pool, 'query'>, private readonly clock: Clock) {}

  async getWorkspace(session: SessionView): Promise<WorkspaceView> {
    if (session.mfaRequired && !session.mfaVerified) throw new ForbiddenError();
    if (Date.parse(session.expiresAt) <= this.clock.now().getTime()) throw new AuthenticationError();
    const result = await this.pool.query(selfContextSql, [session.accountId, this.clock.nowUtc()]);
    const row = result.rows[0];
    if (!row) throw new AuthenticationError();
    if (row.mfa_needed && !session.mfaVerified) throw new ForbiddenError();
    return WorkspaceViewSchema.parse({ accountId: row.id, displayName: row.display_name, expiresAt: session.expiresAt, schools: row.schools });
  }
}
