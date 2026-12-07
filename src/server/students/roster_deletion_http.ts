import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { AppError, DependencyUnavailableError, ForbiddenError, ValidationError } from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { SystemClock } from '../utils/clock.js';
import { AnnualRosterDeletionService } from './roster_deletion_service.js';

type DeletionService = Pick<AnnualRosterDeletionService, 'preview' | 'remove'>;
interface Dependencies {
  identify: (token: string) => Promise<SessionView>;
  authorize: (actor: string, school: string) => Promise<void>;
  service: () => DeletionService;
}
const uuid = z.string().uuid();
const querySchema = z.object({ schoolId: uuid, academicYearId: uuid.optional() }).strict();
const bodySchema = z.object({ academicYearId: uuid, yearName: z.string().min(1).max(100), reason: z.string().trim().min(10).max(500), previewToken: z.string().min(1).max(3500) }).strict();

export function createRosterDeletionHandlers(deps: Dependencies) {
  async function handle(request: Request): Promise<Response> {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    const headers = new Headers({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff', Vary: 'Cookie', 'x-correlation-id': correlationId });
    try {
      const url = new URL(request.url);
      if (request.method !== 'GET' && request.method !== 'POST') return Response.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido.', correlationId, retryable: false } }, { status: 405, headers });
      if (request.method === 'POST') requireJsonOrigin(request);
      const token = sessionToken(request);
      const session = await deps.identify(token);
      if (session.mfaVerified !== true) throw new ForbiddenError('Completa la verificación adicional de seguridad.');
      const raw: Record<string, string> = {};
      for (const [key, value] of url.searchParams) { if (key in raw) throw new ValidationError('Parámetro duplicado.'); raw[key] = value; }
      const query = querySchema.parse(raw);
      if ((request.method === 'GET') !== Boolean(query.academicYearId)) throw new ValidationError('Revisa el año seleccionado.');
      await deps.authorize(session.accountId, query.schoolId);
      const service = deps.service();
      if (request.method === 'GET') return Response.json(await service.preview(session.accountId, query.schoolId, query.academicYearId!), { headers });
      const key = uuid.parse(request.headers.get('Idempotency-Key'));
      const body = bodySchema.parse(await readJson(request));
      const context = { sessionToken: token, idempotencyKey: key,
        requestHash: computeCanonicalRequestHash({ method: request.method, path: url.pathname, query, body, actorId: session.accountId, schoolId: query.schoolId }),
        operationName: 'roster.deletion.post', httpStatus: 200 };
      const result = await service.remove(session.accountId, query.schoolId, body.academicYearId,
        { yearName: body.yearName, reason: body.reason, previewToken: body.previewToken }, correlationId, context);
      return Response.json(result, { headers });
    } catch (error) {
      const safe = error instanceof AppError ? error : error instanceof ZodError ? new ValidationError('Revisa los datos de la solicitud.') : new DependencyUnavailableError();
      return Response.json({ error: { code: safe.code, message: safe.message, correlationId, retryable: safe.retryable } }, { status: safe.statusCode, headers });
    }
  }
  return { GET: handle, POST: handle };
}

export const rosterDeletionHttp = createRosterDeletionHandlers({
  identify: token => new AuthService(getAppPool(), new SystemClock(), configuredSecret()).getMe(token),
  authorize: async (actor, school) => {
    const result = await getAppPool().query(`SELECT 1 FROM app.account_roles r JOIN app.accounts a ON a.id=r.account_id
      WHERE r.account_id=$1 AND r.school_id=$2 AND a.active AND r.role='ADMIN'
      AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`, [actor, school, new SystemClock().todaySchoolDay()]);
    if (!result.rowCount) throw new ForbiddenError();
  },
  service: () => new AnnualRosterDeletionService(getAppPool(), new SystemClock(), new AuthService(getAppPool(), new SystemClock(), configuredSecret()), configuredSecret()),
});
