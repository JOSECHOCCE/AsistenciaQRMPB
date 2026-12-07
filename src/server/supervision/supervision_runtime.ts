import type { Pool, PoolClient } from 'pg';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, sessionToken } from '../auth/auth_http.js';
import { ClassroomService } from '../classroom/classroom_service.js';
import { AuthenticationError, ForbiddenError, NotFoundError } from '../contracts/errors.js';
import { CorrectionService } from '../corrections/correction_service.js';
import { getAppPool } from '../db/pool.js';
import { runFamilyIdempotent, withFamilyTransaction } from '../families/family_transactions.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { ReportService } from '../reports/report_service.js';
import type { ReportPrintLayout } from '../reports/export_summary.js';
import { SystemClock } from '../utils/clock.js';
import { DashboardService } from './dashboard_service.js';
import { assertEnabled, assertExportPeriod, createSupervisionHandlers, type ReportInput, type SupervisionAccess } from './supervision_http.js';

const clock = new SystemClock();

function initialize() {
  const pool = getAppPool();
  const auth = new AuthService(pool, clock, configuredSecret());
  return {
    pool, auth,
    dashboard: new DashboardService(pool, clock, new ClassroomService(pool, clock, auth)),
    corrections: new CorrectionService(pool, clock, auth),
    reports: new ReportService(pool, clock),
  };
}

let runtime: ReturnType<typeof initialize> | undefined;
function services() {
  return runtime ??= initialize();
}

async function adminAccess(
  database: Pick<Pool | PoolClient, 'query'>, schoolId: string, actorId: string, lock = false,
) {
  const { rows } = await database.query(
    `SELECT s.timezone, s.gate_enabled, s.class_enabled, a.session_epoch,
            (timezone(s.timezone, $3::timestamptz))::date::text AS school_day
     FROM app.schools s JOIN app.account_roles r ON r.school_id = s.id AND r.role = 'ADMIN'
     JOIN app.accounts a ON a.id = r.account_id AND a.active
     JOIN app.account_mfa m ON m.account_id = a.id
     WHERE s.id = $1 AND a.id = $2 AND s.status = 'ACTIVE'
       AND r.valid_from <= (timezone(s.timezone, $3::timestamptz))::date
       AND (r.valid_to IS NULL OR r.valid_to >= (timezone(s.timezone, $3::timestamptz))::date)
     ${lock ? 'FOR SHARE OF s, r, a, m' : ''}`,
    [schoolId, actorId, clock.nowUtc()],
  );
  const row = rows[0];
  if (!row) throw new ForbiddenError('Se requiere acceso vigente de Administración y MFA.');
  return {
    timezone: String(row.timezone), schoolDay: String(row.school_day), epoch: Number(row.session_epoch),
    gateEnabled: row.gate_enabled === true, classEnabled: row.class_enabled === true,
  };
}

async function lockAccess(client: PoolClient, scope: SupervisionAccess, lock = true) {
  const claims = services().auth.parseSessionToken(scope.token);
  if (!claims || claims.accountId !== scope.actorId || !Number.isFinite(claims.expiresAt) ||
      claims.expiresAt <= clock.now().getTime()) throw new AuthenticationError();
  if (!claims.mfaVerified) throw new ForbiddenError();
  const permission = await adminAccess(client, scope.schoolId, scope.actorId, lock);
  if (permission.epoch !== claims.epoch) throw new AuthenticationError();
  return permission;
}

function mutate<T>(
  scope: SupervisionAccess, operationName: string, key: string, input: unknown, channel: 'GATE' | 'CLASS' | 'BOTH',
  work: (client: PoolClient, schoolDay: string) => Promise<T>,
) {
  async function check(client: PoolClient) {
    const current = await lockAccess(client, scope);
    assertEnabled(current, channel);
    return current;
  }
  return runFamilyIdempotent(services().pool, {
    actorId: scope.actorId, schoolId: scope.schoolId, operationName, idempotencyKey: key,
    httpStatus: operationName === 'createExport' ? 201 : 200,
    requestHash: computeCanonicalRequestHash({ schoolId: scope.schoolId, input }),
    revalidateAccess: async (client) => { await check(client); },
  }, async (client) => {
    const current = await check(client);
    return work(client, current.schoolDay);
  });
}

async function reportSource(client: PoolClient, scope: SupervisionAccess, input: ReportInput) {
  const { dashboard } = services();
  const { sections, catalog, label, untakenClassroomLists } = await dashboard.reportScope(client, scope, input);
  const { from, to, context, format, sectionId, studentId } = input;
  const query = { from, to, context, format: format === 'ZIP' ? 'PDF' as const : format, sectionId, studentId };
  const gate = context !== 'CLASSROOM' ? await dashboard.gateReport(client, scope, input, sections) : undefined;
  const roster = await dashboard.reportRoster(client, scope, input, sections);
  const layout: ReportPrintLayout = {
    kind: studentId ? 'student' : sectionId ? 'section' : input.gradeId ? 'grade' : input.shiftId ? 'shift' : 'school',
    periodPreset: input.periodPreset, includeNominal: input.includeNominal,
    sections: catalog, roster,
  };
  return {
    query, catalog,
    source: {
      transaction: client, sectionIds: sections, scopeLabel: label,
      records: context === 'GATE' ? gate : undefined,
      gateRecords: context === 'BOTH' ? gate : undefined,
      untakenClassroomLists, layout, batch: format === 'ZIP',
    },
  };
}

export const supervisionHttp = createSupervisionHandlers({
  async authorize(request, schoolId) {
    const token = sessionToken(request);
    const { auth, pool } = services();
    const session = await auth.getMe(token);
    if (!session.mfaVerified) throw new ForbiddenError('Completa la verificación adicional de seguridad.');
    const { epoch: _epoch, ...permission } = await adminAccess(pool, schoolId, session.accountId);
    return { actorId: session.accountId, schoolId, token, ...permission };
  },
  board: (scope, input) => services().dashboard.board(scope, input),
  gateOverview: (scope, day) => services().dashboard.gateOverview(scope, day),
  reportCalendar: (scope, input) => services().dashboard.reportCalendar(scope, input),
  reportDay: (scope, input) => services().dashboard.reportDay(scope, input),
  gateSeries: (scope, input) => services().dashboard.gateSeries(scope, input),
  pending: (scope, day, sectionId) => services().dashboard.pending(scope, day, sectionId),
  incident: (scope, day, sectionId) => services().dashboard.incident(scope, day, sectionId),
  exportOptions: (scope, input) => services().dashboard.exportOptions(scope, input),
  previewReport: (scope, input) => withFamilyTransaction(services().pool, async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const current = await lockAccess(client, scope, false);
    assertExportPeriod(current, input);
    const { query, catalog, source } = await reportSource(client, { ...scope, ...current }, input);
    return services().reports.previewExport(scope.schoolId, scope.actorId, query, source, catalog, input.shiftId, input.gradeId);
  }),
  decide: (scope, id, input, key) => mutate(scope, 'decideCorrection', key, { id, input }, 'CLASS', async (client, schoolDay) => {
    const target = await client.query('SELECT id FROM app.corrections WHERE school_id = $1 AND id = $2 AND context = \'CLASS\'', [scope.schoolId, id]);
    if (!target.rowCount) throw new NotFoundError('Solicitud de Aula no encontrada.');
    const decision = await services().corrections.decideCorrection(
      scope.actorId, scope.schoolId, id, input, { transaction: client, schoolDay },
    );
    return { id: decision.id, status: decision.status, version: decision.version };
  }),
  exportReport: (scope, input, key) => mutate(scope, 'createExport', key, input, input.context === 'CLASSROOM' ? 'CLASS' : input.context, async (client, schoolDay) => {
    const { query, source } = await reportSource(client, { ...scope, schoolDay }, input);
    const receipt = await services().reports.createExport(scope.schoolId, scope.actorId, query, source);
    return { exportId: receipt.exportId, resourceId: receipt.exportId, fileName: receipt.fileName, format: receipt.format };
  }),
  download: (scope, id) => withFamilyTransaction(services().pool, async (client) => {
    const current = await lockAccess(client, scope);
    const { rows } = await client.query<{ download_token: string; report_context: ReportInput['context'] | null }>(
      `SELECT download_token, report_context FROM app.exports WHERE id = $1 AND school_id = $2 AND actor_id = $3 FOR SHARE`,
      [id, scope.schoolId, scope.actorId],
    );
    const file = rows[0];
    if (!file) throw new NotFoundError('Exportación no encontrada.');
    if (file.report_context) assertEnabled(current, file.report_context === 'CLASSROOM' ? 'CLASS' : file.report_context);
    return services().reports.downloadExport(scope.schoolId, scope.actorId, file.download_token, id, client);
  }),
});
