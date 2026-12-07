import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import { CalendarCommitInputSchema, CalendarProposalInputSchema } from '../contracts/dtos/calendar.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { AppError, DependencyUnavailableError, ForbiddenError, ValidationError } from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { SystemClock } from '../utils/clock.js';
import { CalendarService } from './calendar_service.js';
import type { StructureMutationContext } from './structure_transactions.js';

export function createCalendarHandlers(deps: { identify: (token: string) => Promise<SessionView>; authorize: (actor: string, school: string) => Promise<void>; service: () => CalendarService }) {
  const handle = (resource: 'calendar' | 'schedules' | 'preview' | 'commit') => async (request: Request) => {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    const headers = new Headers({ 'Cache-Control': 'private, no-store', 'x-correlation-id': correlationId });
    try {
      const writing = resource === 'preview' || resource === 'commit';
      if (request.method !== (writing ? 'POST' : 'GET')) return Response.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido.', correlationId } }, { status: 405, headers });
      if (writing) requireJsonOrigin(request);
      const token = sessionToken(request), session = await deps.identify(token);
      if (!session.mfaVerified || !session.roles.includes('ADMIN')) throw new ForbiddenError('Se requiere una sesión de administrador con MFA verificado.');
      const url = new URL(request.url), rawQuery: Record<string, string> = {};
      for (const [key, value] of url.searchParams) { if (key in rawQuery) throw new ValidationError('Parámetro duplicado.'); rawQuery[key] = value; }
      const query = z.object({ schoolId: z.string().uuid(), month: writing ? z.never().optional() : z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }).strict().parse(rawQuery);
      await deps.authorize(session.accountId, query.schoolId);
      const service = deps.service(); let body;
      if (resource === 'calendar' || resource === 'schedules') body = await service.read(session.accountId, query.schoolId, query.month);
      else {
        const input = (resource === 'preview' ? CalendarProposalInputSchema : CalendarCommitInputSchema).parse(await readJson(request));
        const context: StructureMutationContext = { sessionToken: token, idempotencyKey: z.string().uuid().parse(request.headers.get('Idempotency-Key')), requestHash: computeCanonicalRequestHash({ method: request.method, path: url.pathname, query, body: input, actorId: session.accountId, schoolId: query.schoolId }), operationName: `calendar.${resource}`, httpStatus: resource === 'preview' ? 201 : 200 };
        body = await service[resource](session.accountId, query.schoolId, input, correlationId, context);
      }
      return Response.json(body, { status: resource === 'preview' ? 201 : 200, headers });
    } catch (error) {
      const safe = error instanceof AppError ? error : error instanceof ZodError ? new ValidationError('Revisa la fecha, el turno y los valores de la solicitud.') : new DependencyUnavailableError();
      return Response.json({ error: { code: safe.code, message: safe.message, correlationId, retryable: safe.retryable } }, { status: safe.statusCode, headers });
    }
  };
  return { calendar: handle('calendar'), schedules: handle('schedules'), preview: handle('preview'), commit: handle('commit') };
}
const service = () => new CalendarService(getAppPool(), new SystemClock(), new AuthService(getAppPool(), new SystemClock(), configuredSecret()));
export const calendarHttp = createCalendarHandlers({ identify: token => new AuthService(getAppPool(), new SystemClock(), configuredSecret()).getMe(token), authorize: (actor, school) => service().authorize(actor, school), service });
