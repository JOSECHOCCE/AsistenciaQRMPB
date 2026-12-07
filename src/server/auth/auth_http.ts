import type { AuthService } from './auth_service.js';
import { AuthService as LocalAuthService } from './auth_service.js';
import { AckSchema, LoginInputSchema, MfaInputSchema, SessionViewSchema } from '../contracts/dtos/auth.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { AppError, AuthenticationError, DependencyUnavailableError, ForbiddenError, ValidationError } from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { SystemClock } from '../utils/clock.js';
import { createHmac } from 'node:crypto';

type IdentityPort = Pick<AuthService, 'login' | 'getMe' | 'logout'> & Partial<Pick<AuthService, 'verifyMfa'>>;
interface AuthHttpDependencies {
  service: () => IdentityPort;
  allowLogin: (email: string) => Promise<number>;
  secure: boolean;
  allowMfa?: (accountId: string) => Promise<number>;
  claimMfa?: (accountId: string, code: string) => Promise<boolean>;
}
const cookieName = 'school_session';
const genericCredentials = 'No pudimos iniciar sesión. Revisa tus datos e inténtalo de nuevo.';

class LoginLimitError extends AppError {
  readonly statusCode = 429;
  readonly code = 'RATE_LIMITED';
  constructor(readonly retryAfter: number) { super('Espera antes de volver a intentarlo.'); }
}

export function requireSameOrigin(request: Request): void {
  const configuredUrl = process.env.NODE_ENV === 'production' ? process.env.APP_URL?.trim() : undefined;
  const expectedUrl = configuredUrl || request.url;
  if (!URL.canParse(expectedUrl)) throw new ForbiddenError();
  const url = new URL(expectedUrl);
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password ||
      request.headers.get('origin') !== url.origin) {
    throw new ForbiddenError();
  }
}

export function requireJsonOrigin(request: Request): void {
  requireSameOrigin(request);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ForbiddenError();
  }
}

export async function readJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new ValidationError();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        throw new ValidationError();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(data)); } catch { throw new ValidationError(); }
  return body;
}

async function readLogin(request: Request) {
  const parsed = LoginInputSchema.safeParse(await readJson(request));
  if (!parsed.success) throw new ValidationError();
  return parsed.data;
}

export function sessionToken(request: Request): string {
  const values = (request.headers.get('cookie') || '').split(';')
    .map((value) => value.trim()).filter((value) => value.startsWith(cookieName + '='));
  if (values.length !== 1) throw new AuthenticationError();
  try {
    const token = decodeURIComponent(values[0].slice(cookieName.length + 1));
    if (!token || token.length > 4096) throw new Error();
    return token;
  } catch { throw new AuthenticationError(); }
}

export function createAuthHandlers(deps: AuthHttpDependencies) {
  const cookie = (value: string, maxAge: number) =>
    `${cookieName}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${deps.secure ? '; Secure' : ''}`;

  function headers(request: Request) {
    return new Headers({
      'Cache-Control': 'private, no-store',
      'x-correlation-id': resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined),
    });
  }

  function failure(error: unknown, responseHeaders: Headers, clearCookie = false): Response {
    const safe = error instanceof AppError ? error : new DependencyUnavailableError();
    const credentials = safe instanceof AuthenticationError || safe instanceof ForbiddenError;
    const code = credentials ? 'UNAUTHORIZED' : safe.code;
    const status = credentials ? 401 : safe.statusCode;
    const message = credentials ? genericCredentials : safe instanceof LoginLimitError
      ? 'Has realizado varios intentos. Espera antes de volver a intentarlo.'
      : safe instanceof ValidationError ? 'Revisa el correo y la contraseña e inténtalo de nuevo.'
      : 'El acceso no está disponible temporalmente. Inténtalo más tarde.';
    if (safe instanceof LoginLimitError) responseHeaders.set('Retry-After', String(safe.retryAfter));
    if (clearCookie && status === 401) responseHeaders.set('Set-Cookie', cookie('', 0));
    return Response.json({ error: {
      code, message, correlationId: responseHeaders.get('x-correlation-id'), retryable: status === 503 || status === 429,
    } }, { status, headers: responseHeaders });
  }

  function rejectOrigin(responseHeaders: Headers): Response {
    return Response.json({ error: {
      code: 'FORBIDDEN', message: 'La solicitud de acceso no está permitida.',
      correlationId: responseHeaders.get('x-correlation-id'), retryable: false,
    } }, { status: 403, headers: responseHeaders });
  }

  return {
    async login(request: Request): Promise<Response> {
      const responseHeaders = headers(request);
      try { requireJsonOrigin(request); } catch { return rejectOrigin(responseHeaders); }
      try {
        const input = await readLogin(request);
        const retryAfter = await deps.allowLogin(input.email);
        if (!Number.isFinite(retryAfter) || retryAfter < 0) throw new DependencyUnavailableError();
        if (retryAfter > 0) throw new LoginLimitError(Math.ceil(retryAfter));
        const result = await deps.service().login(input);
        const view = SessionViewSchema.parse(result.sessionView);
        const lifetime = Math.min(28800, Math.floor((Date.parse(view.expiresAt) - Date.now()) / 1000));
        if (lifetime <= 0) throw new DependencyUnavailableError();
        responseHeaders.set('Set-Cookie', cookie(result.sessionToken, lifetime));
        return Response.json(view, { headers: responseHeaders });
      } catch (error) { return failure(error, responseHeaders); }
    },
    async me(request: Request): Promise<Response> {
      const responseHeaders = headers(request);
      try {
        const token = sessionToken(request);
        const view = await deps.service().getMe(token);
        return Response.json(SessionViewSchema.parse(view), { headers: responseHeaders });
      } catch (error) { return failure(error, responseHeaders, true); }
    },
    async verifyMfa(request: Request): Promise<Response> {
      const responseHeaders = headers(request);
      try { requireJsonOrigin(request); } catch { return rejectOrigin(responseHeaders); }
      try {
        const token = sessionToken(request);
        const service = deps.service();
        const current = SessionViewSchema.parse(await service.getMe(token));
        if (!service.verifyMfa || !deps.allowMfa || !deps.claimMfa) throw new DependencyUnavailableError();
        const retryAfter = await deps.allowMfa(current.accountId);
        if (!Number.isFinite(retryAfter) || retryAfter < 0) throw new DependencyUnavailableError();
        if (retryAfter > 0) throw new LoginLimitError(Math.ceil(retryAfter));
        const input = MfaInputSchema.safeParse(await readJson(request));
        if (!input.success) throw new ValidationError();
        const result = await service.verifyMfa(token, input.data, responseHeaders.get('x-correlation-id')!);
        const ack = AckSchema.parse(result.ack);
        const verified = SessionViewSchema.parse(await service.getMe(result.sessionToken));
        const lifetime = Math.min(28800, Math.floor((Date.parse(verified.expiresAt) - Date.now()) / 1000));
        if (!verified.mfaVerified || verified.accountId !== current.accountId || lifetime <= 0) throw new DependencyUnavailableError();
        if (!await deps.claimMfa(current.accountId, input.data.code)) throw new LoginLimitError(30);
        responseHeaders.set('Set-Cookie', cookie(result.sessionToken, lifetime));
        return Response.json(ack, { headers: responseHeaders });
      } catch (error) { return failure(error, responseHeaders); }
    },
    async logout(request: Request): Promise<Response> {
      const responseHeaders = headers(request);
      try { requireJsonOrigin(request); } catch { return rejectOrigin(responseHeaders); }
      try {
        const token = sessionToken(request);
        const service = deps.service();
        await service.getMe(token);
        await service.logout(token);
        responseHeaders.set('Set-Cookie', cookie('', 0));
        return Response.json({ status: 'OK' }, { headers: responseHeaders });
      } catch (error) { return failure(error, responseHeaders, true); }
    },
  };
}

export function configuredSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32 ||
      (process.env.NODE_ENV === 'production' && secret.startsWith('dev_session_secret_'))) {
    throw new DependencyUnavailableError();
  }
  return secret;
}

// PostgreSQL serializes attempts per keyed identity across all web processes.
// No address-based account lockout and no raw email is persisted in this counter.
export async function consumeLoginAttempt(email: string): Promise<number> {
  const key = createHmac('sha256', configuredSecret()).update(email.trim().toLowerCase()).digest('hex');
  const pool = getAppPool();
  await pool.query(`DELETE FROM app.auth_login_limits WHERE expires_at < clock_timestamp() AND key_hash IN (
    SELECT key_hash FROM app.auth_login_limits WHERE expires_at < clock_timestamp()
    ORDER BY expires_at LIMIT 100)`);
  const result = await pool.query(`
    INSERT INTO app.auth_login_limits (key_hash, attempts, expires_at)
    VALUES ($1, 1, clock_timestamp() + interval '15 minutes')
    ON CONFLICT (key_hash) DO UPDATE SET
      attempts = CASE WHEN auth_login_limits.expires_at <= clock_timestamp() THEN 1 ELSE auth_login_limits.attempts + 1 END,
      expires_at = CASE WHEN auth_login_limits.expires_at <= clock_timestamp()
        THEN clock_timestamp() + interval '15 minutes' ELSE auth_login_limits.expires_at END
    WHERE auth_login_limits.attempts < 10 OR auth_login_limits.expires_at <= clock_timestamp()
    RETURNING attempts`, [key]);
  if (result.rowCount) return 0;
  const blocked = await pool.query(`SELECT GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expires_at - clock_timestamp())))) AS seconds
    FROM app.auth_login_limits WHERE key_hash = $1`, [key]);
  return Number(blocked.rows[0]?.seconds ?? 1);
}

// Successful codes are claimed atomically for longer than their TOTP window.
// Only keyed hashes are persisted; concurrent replay cannot mint a second browser cookie.
export async function claimMfaCode(accountId: string, code: string): Promise<boolean> {
  const key = createHmac('sha256', configuredSecret()).update(`mfa-code:${accountId}:${code}`).digest('hex');
  const result = await getAppPool().query(`
    INSERT INTO app.auth_login_limits(key_hash,attempts,expires_at)
    VALUES($1,1,clock_timestamp() + interval '90 seconds')
    ON CONFLICT(key_hash) DO UPDATE SET attempts=1,expires_at=EXCLUDED.expires_at
    WHERE auth_login_limits.expires_at <= clock_timestamp()
    RETURNING key_hash`, [key]);
  return Boolean(result.rowCount);
}

export const authHttp = createAuthHandlers({
  service: () => new LocalAuthService(getAppPool(), new SystemClock(), configuredSecret()),
  allowLogin: consumeLoginAttempt,
  secure: process.env.NODE_ENV === 'production',
  allowMfa: accountId => consumeLoginAttempt(`mfa:${accountId}`),
  claimMfa: claimMfaCode,
});
