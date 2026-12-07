import { z, ZodError } from 'zod';
import { readJson, requireJsonOrigin } from '../auth/auth_http.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { DecisionInputSchema, type DecisionInput } from '../contracts/dtos/correction.js';
import { ReportContextFilterSchema, ReportExportFormatSchema } from '../contracts/dtos/report.js';
import { REPORT_XLSX_MIME, REPORT_ZIP_MIME, type ReportChannel } from '../contracts/dtos/school_reports.js';
import { AppError, ForbiddenError, ValidationError, formatErrorResponse } from '../contracts/errors.js';

const identifier = z.string().uuid();
const day = z.string().date();
const schoolQuery = z.object({ schoolId: identifier }).strict();
const dashboardQuery = schoolQuery.extend({
  channel: z.enum(['GATE', 'CLASS']),
  schoolDay: day.optional(),
  levelId: identifier.optional(),
  sectionId: identifier.optional(),
  detail: z.enum(['pending', 'incident']).optional(),
  view: z.literal('day').optional(),
});
const DecisionSchema = DecisionInputSchema.extend({ reason: z.string().trim().min(10).max(1000) });
const exportDates = {
  from: day,
  to: day,
  context: ReportContextFilterSchema,
};
const reportInput = z.object({
  ...exportDates,
  format: ReportExportFormatSchema.or(z.literal('ZIP')),
  levelId: identifier.optional(),
  shiftId: identifier.optional(),
  gradeId: identifier.optional(),
  sectionId: identifier.optional(),
  studentId: identifier.optional(),
  periodPreset: z.enum(['DAY', 'WEEK', 'MONTH', 'YEAR']).optional(),
  includeNominal: z.boolean().optional(),
}).strict().superRefine((input, ctx) => {
  if (input.format === 'ZIP' && (!input.sectionId || input.studentId)) {
    ctx.addIssue({ code: 'custom', message: 'Selecciona una sección para exportar fichas individuales.' });
  }
  if (input.includeNominal && (input.format !== 'PDF' || input.studentId || input.sectionId || input.gradeId)) {
    ctx.addIssue({ code: 'custom', message: 'El anexo nominal está disponible en los PDF de colegio y turno.' });
  }
});
const exportOptionsQuery = schoolQuery.extend(exportDates);
const gateSeriesQuery = schoolQuery.extend({
  from: day,
  to: day,
});
const reportDataQuery = schoolQuery.extend({
  channel: z.enum(['GATE', 'CLASS']),
  period: z.string().regex(/^[1-9]\d{3}(?:-(0[1-9]|1[0-2]))?$/).optional(),
  schoolDay: day.optional(),
  sectionId: identifier.optional(),
});

export interface SupervisionAccess {
  actorId: string;
  schoolId: string;
  schoolDay: string;
  timezone: string;
  token: string;
  gateEnabled: boolean;
  classEnabled: boolean;
}

export interface BoardInput {
  channel: 'GATE' | 'CLASS';
  schoolDay: string;
  levelId?: string;
  sectionId?: string;
}

export type ReportInput = z.infer<typeof reportInput>;

export interface ReportCalendarInput {
  channel: ReportChannel;
  period?: string;
}

export interface ReportDayInput {
  channel: ReportChannel;
  schoolDay: string;
  sectionId?: string;
}

export interface SupervisionDependencies {
  authorize(request: Request, schoolId: string): Promise<SupervisionAccess>;
  board(scope: SupervisionAccess, input: BoardInput): Promise<unknown>;
  gateOverview(scope: SupervisionAccess, schoolDay: string): Promise<unknown>;
  pending(scope: SupervisionAccess, schoolDay: string, sectionId: string): Promise<unknown>;
  incident(scope: SupervisionAccess, schoolDay: string, sectionId: string): Promise<unknown>;
  decide(scope: SupervisionAccess, id: string, input: DecisionInput, key: string): Promise<unknown>;
  exportOptions(scope: SupervisionAccess, input: Pick<ReportInput, 'from' | 'to'>): Promise<unknown>;
  previewReport(scope: SupervisionAccess, input: ReportInput): Promise<unknown>;
  exportReport(scope: SupervisionAccess, input: ReportInput, key: string): Promise<unknown>;
  download(scope: SupervisionAccess, id: string): Promise<{ fileName: string; mimeType: string; fileContent: string }>;
  gateSeries?(scope: SupervisionAccess, input: { from: string; to: string }): Promise<unknown>;
  reportCalendar(scope: SupervisionAccess, input: ReportCalendarInput): Promise<unknown>;
  reportDay(scope: SupervisionAccess, input: ReportDayInput): Promise<unknown>;
}

function query(request: Request) {
  const values = new URL(request.url).searchParams;
  if (new Set(values.keys()).size !== [...values.keys()].length) throw new ValidationError();
  return Object.fromEntries(values);
}

function idempotencyKey(request: Request): string {
  const key = identifier.safeParse(request.headers.get('idempotency-key')?.trim());
  if (!key.success) throw new ValidationError('Falta una clave de idempotencia UUID válida.');
  return key.data;
}

export function assertEnabled(scope: Pick<SupervisionAccess, 'gateEnabled' | 'classEnabled'>, channel: BoardInput['channel'] | 'BOTH') {
  const enabled = channel === 'BOTH' ? scope.gateEnabled && scope.classEnabled
    : channel === 'GATE' ? scope.gateEnabled : scope.classEnabled;
  if (!enabled) throw new ForbiddenError('Este control de asistencia está desactivado.');
}

export function assertExportPeriod(scope: Pick<SupervisionAccess, 'gateEnabled' | 'classEnabled' | 'schoolDay'>, { context, from, to }: Pick<ReportInput, 'context' | 'from' | 'to'>) {
  assertEnabled(scope, context === 'CLASSROOM' ? 'CLASS' : context);
  if (from > to || to > scope.schoolDay || Date.parse(to) - Date.parse(from) > 366 * 86400000) {
    throw new ValidationError('Selecciona un rango válido de hasta un año escolar.');
  }
}

export function createSupervisionHandlers(deps: SupervisionDependencies) {
  async function respond(request: Request, work: (headers: Headers) => Promise<Response>) {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      Vary: 'Cookie',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'x-correlation-id': correlationId,
    });
    try {
      return await work(headers);
    } catch (error) {
      const failure = error instanceof ZodError ? new ValidationError(error.issues[0]?.message) : error;
      return Response.json(formatErrorResponse(failure, correlationId), {
        status: failure instanceof AppError ? failure.statusCode : 500,
        headers,
      });
    }
  }

  function authorizeSchool(request: Request) {
    return deps.authorize(request, schoolQuery.parse(query(request)).schoolId);
  }

  return {
    dashboard: (request: Request) => respond(request, async (headers) => {
      const { schoolId, detail, schoolDay, channel, view, ...filters } = dashboardQuery.parse(query(request));
      const scope = await deps.authorize(request, schoolId);
      assertEnabled(scope, channel);
      const date = schoolDay ?? scope.schoolDay;
      if (view === 'day') {
        if (channel !== 'GATE' || detail || filters.levelId || filters.sectionId) {
          throw new ValidationError('El resumen de la jornada de Puerta abarca todos los turnos.');
        }
        return Response.json(await deps.gateOverview(scope, date), { headers });
      }
      if (detail) {
        if (channel !== 'GATE' || !filters.sectionId) throw new ValidationError('Selecciona una sección de Puerta.');
        const result = detail === 'pending'
          ? await deps.pending(scope, date, filters.sectionId)
          : await deps.incident(scope, date, filters.sectionId);
        return Response.json(result, { headers });
      }
      return Response.json(await deps.board(scope, { channel, schoolDay: date, ...filters }), { headers });
    }),
    reportData: (request: Request) => respond(request, async (headers) => {
      const { schoolId, channel, period, schoolDay, sectionId } = reportDataQuery.parse(query(request));
      const scope = await deps.authorize(request, schoolId);
      assertEnabled(scope, channel);
      if (schoolDay) {
        if (period || schoolDay > scope.schoolDay) throw new ValidationError('Selecciona una fecha escolar hasta hoy.');
        if (channel === 'CLASS' && !sectionId) throw new ValidationError('Selecciona una sección de Aula.');
        return Response.json(await deps.reportDay(scope, { channel, schoolDay, ...(sectionId ? { sectionId } : {}) }), { headers });
      }
      if (sectionId || (period && period > scope.schoolDay.slice(0, period.length))) {
        throw new ValidationError('Selecciona un período hasta hoy.');
      }
      return Response.json(await deps.reportCalendar(scope, { channel, ...(period ? { period } : {}) }), { headers });
    }),
    decide: (request: Request, id: string) => respond(request, async (headers) => {
      requireJsonOrigin(request);
      const scope = await authorizeSchool(request);
      const input = DecisionSchema.parse(await readJson(request));
      const result = await deps.decide(scope, identifier.parse(id), input, idempotencyKey(request));
      return Response.json(result, { headers });
    }),
    exportOptions: (request: Request) => respond(request, async (headers) => {
      const { schoolId, ...input } = exportOptionsQuery.parse(query(request));
      const scope = await deps.authorize(request, schoolId);
      assertExportPeriod(scope, input);
      return Response.json(await deps.exportOptions(scope, { from: input.from, to: input.to }), { headers });
    }),
    previewReport: (request: Request) => respond(request, async (headers) => {
      requireJsonOrigin(request);
      const scope = await authorizeSchool(request);
      const input = reportInput.parse(await readJson(request));
      assertExportPeriod(scope, input);
      return Response.json(await deps.previewReport(scope, input), { headers });
    }),
    exportReport: (request: Request) => respond(request, async (headers) => {
      requireJsonOrigin(request);
      const scope = await authorizeSchool(request);
      const input = reportInput.parse(await readJson(request));
      assertExportPeriod(scope, input);
      return Response.json(await deps.exportReport(scope, input, idempotencyKey(request)), { headers, status: 201 });
    }),
    file: (request: Request, id: string) => respond(request, async (headers) => {
      const scope = await authorizeSchool(request);
      const file = await deps.download(scope, identifier.parse(id));
      if (!/^[\w.-]+$/.test(file.fileName) ||
          !['application/pdf', 'text/csv; charset=utf-8', REPORT_XLSX_MIME, REPORT_ZIP_MIME].includes(file.mimeType)) {
        throw new ValidationError('No se pudo preparar la descarga.');
      }
      headers.set('Content-Type', file.mimeType);
      headers.set('Content-Disposition', `attachment; filename="${file.fileName}"`);
      const encoding = file.mimeType === 'application/pdf' ? 'latin1'
        : file.mimeType === REPORT_XLSX_MIME || file.mimeType === REPORT_ZIP_MIME ? 'base64' : null;
      const body = encoding ? new Uint8Array(Buffer.from(file.fileContent, encoding)) : file.fileContent;
      return new Response(body, { headers });
    }),
    gateSeries: (request: Request) => respond(request, async (headers) => {
      const { schoolId, from, to } = gateSeriesQuery.parse(query(request));
      const scope = await deps.authorize(request, schoolId);
      assertEnabled(scope, 'GATE');
      if (from > to || to > scope.schoolDay || Date.parse(to) - Date.parse(from) > 95 * 86400000) {
        throw new ValidationError('Selecciona un rango válido de hasta 95 días hasta hoy.');
      }
      if (!deps.gateSeries) throw new ValidationError('Serie diaria de puerta no disponible.');
      return Response.json(await deps.gateSeries(scope, { from, to }), { headers });
    }),
  };
}
