import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import type { PortalHistoryRequest } from '../contracts/dtos/portal.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import {
  AppError,
  ForbiddenError,
  ValidationError,
  formatErrorResponse,
} from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { SystemClock } from '../utils/clock.js';
import { FamilyPortalService } from './family_portal_service.js';

export interface PortalHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  getProfile: (actorId: string, schoolId: string) => Promise<unknown>;
  getOverview: (actorId: string, schoolId: string, studentId: string, month?: string, history?: PortalHistoryRequest) => Promise<unknown>;
}

const uuid = z.string().uuid();
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

const profileQuerySchema = z
  .object({
    schoolId: uuid,
  })
  .strict();

const overviewQuerySchema = z
  .object({
    schoolId: uuid,
    month: z.string().regex(monthPattern, 'Formato de mes inválido (YYYY-MM).').optional(),
    view: z.literal('history').optional(),
    academicYearId: uuid.optional(),
  })
  .strict();

function parseQuery<T extends z.ZodTypeAny>(request: Request, schema: T): z.infer<T> {
  const url = new URL(request.url);
  const raw: Record<string, string> = {};
  for (const [k, v] of url.searchParams.entries()) {
    if (k in raw) throw new ValidationError(`Parámetro duplicado: ${k}`);
    raw[k] = v;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues[0]?.message || 'Parámetros de consulta inválidos.');
  }
  return parsed.data;
}

export function createPortalHandlers(deps: PortalHttpDependencies) {
  async function respond(request: Request, work: (headers: Headers) => Promise<Response>): Promise<Response> {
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

  async function authenticate(request: Request): Promise<SessionView> {
    const token = sessionToken(request);
    const session = await deps.identify(token);
    if (session.mfaRequired && !session.mfaVerified) {
      throw new ForbiddenError('Requiere verificación de segundo factor (MFA) activa.');
    }
    return session;
  }

  return {
    profile: (request: Request) =>
      respond(request, async (headers) => {
        const session = await authenticate(request);
        const { schoolId } = parseQuery(request, profileQuerySchema);
        const result = await deps.getProfile(session.accountId, schoolId);
        return Response.json(result, { headers });
      }),

    overview: (request: Request, studentId: string) =>
      respond(request, async (headers) => {
        const session = await authenticate(request);
        const validStudentId = uuid.parse(studentId);
        const { schoolId, month, view, academicYearId } = parseQuery(request, overviewQuerySchema);
        if (academicYearId && view !== 'history') throw new ValidationError('El año lectivo se aplica únicamente al historial.');
        const result = view === 'history'
          ? await deps.getOverview(session.accountId, schoolId, validStudentId, month, { academicYearId })
          : await deps.getOverview(session.accountId, schoolId, validStudentId, month);
        return Response.json(result, { headers });
      }),
  };
}

function getAuth(): AuthService {
  return new AuthService(getAppPool(), new SystemClock(), configuredSecret());
}

function getPortal(): FamilyPortalService {
  return new FamilyPortalService(getAppPool(), new SystemClock());
}

export const portalHttp = createPortalHandlers({
  identify: (token) => getAuth().getMe(token),
  getProfile: (actorId, schoolId) => getPortal().getFamilyProfile(actorId, schoolId),
  getOverview: (actorId, schoolId, studentId, month, history) =>
    getPortal().getFamilyOverview(actorId, schoolId, studentId, month, history),
});
