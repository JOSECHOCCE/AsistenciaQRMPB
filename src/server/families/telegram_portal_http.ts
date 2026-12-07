import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import {
  configuredSecret,
  readJson,
  requireJsonOrigin,
  requireSameOrigin,
  sessionToken,
} from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import {
  AppError,
  ForbiddenError,
  ValidationError,
  formatErrorResponse,
} from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { SystemClock } from '../utils/clock.js';
import {
  TelegramSubscriptionService,
  type TelegramLinkIssueResult,
  type TelegramSubscriptionView,
} from './telegram_subscription_service.js';

export interface TelegramPortalHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  getStatus: (actorId: string, schoolId: string) => Promise<TelegramSubscriptionView>;
  issueLink: (actorId: string, schoolId: string, correlationId: string) => Promise<TelegramLinkIssueResult>;
  revoke: (actorId: string, schoolId: string, correlationId: string) => Promise<TelegramSubscriptionView>;
}

const uuid = z.string().uuid();
const schoolQuerySchema = z.object({ schoolId: uuid }).strict();
const emptyBodySchema = z.object({}).strict();

function parseSchoolQuery(request: Request): string {
  const url = new URL(request.url);
  const raw: Record<string, string> = {};
  for (const [k, v] of url.searchParams.entries()) {
    if (k in raw) throw new ValidationError(`Parámetro duplicado: ${k}`);
    raw[k] = v;
  }
  const parsed = schoolQuerySchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues[0]?.message || 'Parámetros de consulta inválidos.');
  }
  return parsed.data.schoolId;
}

export function createTelegramPortalHandlers(deps: TelegramPortalHttpDependencies) {
  async function respond(
    request: Request,
    work: (headers: Headers, correlationId: string) => Promise<Response>
  ): Promise<Response> {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      Vary: 'Cookie',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'x-correlation-id': correlationId,
    });
    try {
      return await work(headers, correlationId);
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
    getStatus: (request: Request) =>
      respond(request, async (headers) => {
        const session = await authenticate(request);
        const schoolId = parseSchoolQuery(request);
        const result = await deps.getStatus(session.accountId, schoolId);
        return Response.json(result, { headers });
      }),

    issueLink: (request: Request) =>
      respond(request, async (headers, correlationId) => {
        requireJsonOrigin(request);
        const session = await authenticate(request);
        const schoolId = parseSchoolQuery(request);
        const body = await readJson(request);
        emptyBodySchema.parse(body);
        const result = await deps.issueLink(session.accountId, schoolId, correlationId);
        return Response.json(result, { status: 201, headers });
      }),

    revoke: (request: Request) =>
      respond(request, async (headers, correlationId) => {
        requireSameOrigin(request);
        const session = await authenticate(request);
        const schoolId = parseSchoolQuery(request);
        const result = await deps.revoke(session.accountId, schoolId, correlationId);
        return Response.json(result, { status: 200, headers });
      }),
  };
}

function getAuth(): AuthService {
  return new AuthService(getAppPool(), new SystemClock(), configuredSecret());
}

function getTelegramService(): TelegramSubscriptionService {
  return new TelegramSubscriptionService(getAppPool(), new SystemClock());
}

export const telegramPortalHttp = createTelegramPortalHandlers({
  identify: (token) => getAuth().getMe(token),
  getStatus: (actorId, schoolId) => getTelegramService().getStatus(actorId, schoolId),
  issueLink: (actorId, schoolId, correlationId) =>
    getTelegramService().issueLinkToken(actorId, schoolId, correlationId),
  revoke: (actorId, schoolId, correlationId) =>
    getTelegramService().revokeSubscription(actorId, schoolId, correlationId),
});
