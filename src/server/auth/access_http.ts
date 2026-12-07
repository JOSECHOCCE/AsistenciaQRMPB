import { createHash } from 'node:crypto';
import { AuthService } from './auth_service.js';
import { configuredSecret, consumeLoginAttempt, readJson, requireJsonOrigin, requireSameOrigin, sessionToken } from './auth_http.js';
import { AckSchema, InviteAcceptSchema, RecoveryCompleteSchema, RecoveryInputSchema, MfaSetupSchema, SessionViewSchema } from '../contracts/dtos/auth.js';
import { FamilyCodeRedeemSchema } from '../contracts/dtos/guardian.js';
import { AppError, DependencyUnavailableError, ValidationError } from '../contracts/errors.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { getAppPool } from '../db/pool.js';
import { SystemClock } from '../utils/clock.js';
import { readIdentityMailConfig } from './identity_mail_config.js';
import { RecoveryMailQueue } from './identity_mail_queue.js';
import { FamilyService } from '../families/family_service.js';

type AccessService = Pick<AuthService, 'acceptInvite' | 'completeRecovery' | 'getMe' | 'setupMfa'>;
type FamilyRedeemService = Pick<FamilyService, 'redeemFamilyCode'>;
interface AccessDependencies {
  service: () => AccessService;
  familyService?: () => FamilyRedeemService;
  allowAttempt: (key: string) => Promise<number>;
  // An adapter must durably queue every request before returning, without exposing account existence.
  // Token creation and email delivery belong to its worker, outside this public request.
  queueRecovery?: (email: string, correlationId: string) => Promise<void>;
}
class AccessLimitError extends AppError {
  readonly code = 'RATE_LIMITED';
  readonly statusCode = 429;
  constructor(readonly seconds: number) { super('Espera antes de volver a intentarlo.'); }
}

export function createAccessHandlers(deps: AccessDependencies) {
  function handler(action: (request: Request, correlation: string) => Promise<{ body: unknown; status?: number }>, allowEmpty = false) {
    return async (request: Request): Promise<Response> => {
      const correlation = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      const headers = new Headers({ 'Cache-Control': 'private, no-store', 'x-correlation-id': correlation });
      try {
        if (allowEmpty && !request.body) requireSameOrigin(request);
        else requireJsonOrigin(request);
        const result = await action(request, correlation);
        return Response.json(result.body, { status: result.status ?? 200, headers });
      } catch (error) {
        const safe = error instanceof AppError ? error : new DependencyUnavailableError();
        const message = safe.statusCode === 401 ? 'Tu sesión terminó. Vuelve a iniciar sesión.'
          : safe.statusCode === 403 ? 'La solicitud no está permitida.'
          : safe.statusCode === 409 ? 'La acción ya fue procesada. Usa tu acceso actual o solicita ayuda institucional.'
          : safe.statusCode === 422 ? 'Revisa los datos o solicita un enlace nuevo a la institución.'
          : safe.statusCode === 429 ? 'Espera antes de volver a intentarlo.'
          : 'El servicio no está disponible. Solicita ayuda a la institución o inténtalo más tarde.';
        if (safe instanceof AccessLimitError) headers.set('Retry-After', String(safe.seconds));
        return Response.json({ error: { code: safe.code, message, correlationId: correlation, retryable: [429, 503].includes(safe.statusCode) } }, { status: safe.statusCode, headers });
      }
    };
  }
  async function limit(key: string) {
    const retry = await deps.allowAttempt(key);
    if (!Number.isFinite(retry) || retry < 0) throw new DependencyUnavailableError();
    if (retry > 0) throw new AccessLimitError(Math.ceil(retry));
  }
  function parse<T>(schema: { safeParse: (value: unknown) => { success: boolean; data?: T } }, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new ValidationError();
    return parsed.data!;
  }
  const tokenKey = (purpose: string, token: string) => `${purpose}:${createHash('sha256').update(token).digest('hex')}`;
  return {
    acceptInvite: handler(async (request, correlation) => {
      const input = parse(InviteAcceptSchema, await readJson(request));
      await limit(tokenKey('invitation', input.token));
      return { body: AckSchema.parse(await deps.service().acceptInvite(input, correlation)) };
    }),
    requestRecovery: handler(async (request, correlation) => {
      const input = parse(RecoveryInputSchema, await readJson(request));
      await limit(`recovery:${input.email.trim().toLowerCase()}`);
      if (!deps.queueRecovery) throw new DependencyUnavailableError();
      await deps.queueRecovery(input.email, correlation);
      return { status: 202, body: { status: 'ACCEPTED' } };
    }),
    completeRecovery: handler(async (request, correlation) => {
      const input = parse(RecoveryCompleteSchema, await readJson(request));
      await limit(tokenKey('reset', input.token));
      return { body: AckSchema.parse(await deps.service().completeRecovery(input, correlation)) };
    }),
      setupMfa: handler(async request => {
      const body = request.body ? await readJson(request) : {};
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) throw new ValidationError();
      const token = sessionToken(request), service = deps.service();
      const session = SessionViewSchema.parse(await service.getMe(token));
      await limit(`mfa-setup:${session.accountId}`);
      return { body: MfaSetupSchema.parse(await service.setupMfa(token)) };
    }, true),
    redeemFamilyCode: handler(async (request, correlation) => {
      const input = parse(FamilyCodeRedeemSchema, await readJson(request));
      const normalizedCode = input.code.trim().toUpperCase();
      await limit(tokenKey('family-code', normalizedCode));
      await limit(`family-email:${input.email.trim().toLowerCase()}`);
      if (!deps.familyService) throw new DependencyUnavailableError();
      return { body: AckSchema.parse(await deps.familyService().redeemFamilyCode(input, correlation)) };
    }),
  };
}

export const accessHttp = createAccessHandlers({
  service: () => new AuthService(getAppPool(), new SystemClock(), configuredSecret()),
  familyService: () => {
    const clock = new SystemClock();
    const pool = getAppPool();
    return new FamilyService(pool, clock, new AuthService(pool, clock, configuredSecret()));
  },
  allowAttempt: consumeLoginAttempt,
  queueRecovery: async (email,correlation) => {
    const config=readIdentityMailConfig();
    if (!config) throw new DependencyUnavailableError();
    await new RecoveryMailQueue(getAppPool(),config).enqueue(email,correlation);
  },
});
