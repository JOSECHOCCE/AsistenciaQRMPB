import { describe, expect, it, vi } from 'vitest';
import type { SessionView } from '../../src/server/contracts/dtos/auth.js';
import { createTelegramPortalHandlers } from '../../src/server/families/telegram_portal_http.js';
import {
  DEFAULT_TELEGRAM_BOT_USERNAME,
  readTelegramBotPublicUsername,
  readTelegramWorkerConfig,
} from '../../src/server/families/telegram_config.js';
import { AuthenticationError } from '../../src/server/contracts/errors.js';

const schoolId = '00000000-0000-4000-8000-000000000101';
const accountId = '00000000-0000-4000-8000-000000000303';

const guardianSession: SessionView = {
  accountId,
  roles: ['GUARDIAN'],
  mfaRequired: false,
  mfaVerified: false,
  expiresAt: '2099-01-01T00:00:00.000Z',
};

describe('Telegram portal HTTP boundary y configuración pública/worker', () => {
  it('usa por defecto @asitenciaqr_colegio_bot y valida configuración estricta del worker', () => {
    expect(readTelegramBotPublicUsername({})).toBe(DEFAULT_TELEGRAM_BOT_USERNAME);
    expect(readTelegramBotPublicUsername({ TELEGRAM_BOT_USERNAME: '@asitenciaqr_colegio_bot' })).toBe(
      'asitenciaqr_colegio_bot'
    );

    expect(readTelegramWorkerConfig({})).toBeUndefined();
    expect(readTelegramWorkerConfig({ TELEGRAM_NOTIFICATIONS_ENABLED: 'false' })).toBeUndefined();

    expect(() =>
      readTelegramWorkerConfig({
        TELEGRAM_NOTIFICATIONS_ENABLED: 'true',
        TELEGRAM_BOT_TOKEN: 'invalid-token',
        TELEGRAM_DELIVERY_ENABLED_FROM: '2026-12-06T00:00:00Z',
      })
    ).toThrow();

    expect(() =>
      readTelegramWorkerConfig({
        TELEGRAM_NOTIFICATIONS_ENABLED: 'true',
        TELEGRAM_BOT_TOKEN: '123456789:AAH_test_token_value_123456',
      })
    ).toThrow();

    const cfg = readTelegramWorkerConfig({
      NODE_ENV: 'production',
      TELEGRAM_NOTIFICATIONS_ENABLED: 'true',
      TELEGRAM_BOT_TOKEN: '123456789:AAH_test_token_value_123456',
      TELEGRAM_DELIVERY_ENABLED_FROM: '2026-12-06T05:00:00Z',
    });
    expect(cfg).toBeDefined();
    expect(cfg?.botUsername).toBe('asitenciaqr_colegio_bot');
    expect(cfg?.apiBaseUrl).toBe('https://api.telegram.org');
  });

  it('exige sesión activa, MFA resuelto y mismo origen en mutaciones', async () => {
    const getStatus = vi.fn();
    const issueLink = vi.fn();
    const revoke = vi.fn();
    const handlers = createTelegramPortalHandlers({
      identify: async (token) => {
        if (token === 'mfa-pending') return { ...guardianSession, mfaRequired: true, mfaVerified: false };
        if (token === 'valid') return guardianSession;
        throw new AuthenticationError('Sesión inválida');
      },
      getStatus,
      issueLink,
      revoke,
    });

    const unauth = await handlers.getStatus(
      new Request(`https://colegio.example.test/api/v1/portal/telegram?schoolId=${schoolId}`)
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('cache-control')).toBe('private, no-store');

    const mfaRes = await handlers.getStatus(
      new Request(`https://colegio.example.test/api/v1/portal/telegram?schoolId=${schoolId}`, {
        headers: { cookie: 'school_session=mfa-pending' },
      })
    );
    expect(mfaRes.status).toBe(403);

    const crossOriginPost = await handlers.issueLink(
      new Request(`https://colegio.example.test/api/v1/portal/telegram?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=valid',
          origin: 'https://atacante.example.test',
          'content-type': 'application/json',
        },
        body: '{}',
      })
    );
    expect(crossOriginPost.status).toBe(403);

    const crossOriginDelete = await handlers.revoke(
      new Request(`https://colegio.example.test/api/v1/portal/telegram?schoolId=${schoolId}`, {
        method: 'DELETE',
        headers: {
          cookie: 'school_session=valid',
          origin: 'https://atacante.example.test',
        },
      })
    );
    expect(crossOriginDelete.status).toBe(403);

    expect(getStatus).not.toHaveBeenCalled();
    expect(issueLink).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  });

  it('valida parámetros y delega GET/POST/DELETE sin filtrar secretos', async () => {
    const getStatus = vi.fn().mockResolvedValue({
      botUsername: 'asitenciaqr_colegio_bot',
      notificationsEnabled: false,
      status: 'NOT_LINKED',
      linkedAt: null,
      telegramUsername: null,
      hasPendingToken: false,
      pendingExpiresAt: null,
    });
    const issueLink = vi.fn().mockResolvedValue({
      botUsername: 'asitenciaqr_colegio_bot',
      deepLink: 'https://t.me/asitenciaqr_colegio_bot?start=abc123def456ghi789',
      expiresAt: '2026-12-07T00:15:00.000Z',
      ttlSeconds: 900,
    });
    const revoke = vi.fn().mockResolvedValue({
      botUsername: 'asitenciaqr_colegio_bot',
      notificationsEnabled: false,
      status: 'REVOKED',
      linkedAt: null,
      telegramUsername: null,
      hasPendingToken: false,
      pendingExpiresAt: null,
    });

    const handlers = createTelegramPortalHandlers({
      identify: async () => guardianSession,
      getStatus,
      issueLink,
      revoke,
    });

    const badBody = await handlers.issueLink(
      new Request(`https://colegio.example.test/api/v1/portal/telegram?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=valid',
          origin: 'https://colegio.example.test',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ studentCode: 'EST-001' }),
      })
    );
    expect(badBody.status).toBe(422);

    const getRes = await handlers.getStatus(
      new Request(`https://colegio.example.test/api/v1/portal/telegram?schoolId=${schoolId}`, {
        headers: { cookie: 'school_session=valid' },
      })
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('vary')).toBe('Cookie');

    const postRes = await handlers.issueLink(
      new Request(`https://colegio.example.test/api/v1/portal/telegram?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=valid',
          origin: 'https://colegio.example.test',
          'content-type': 'application/json',
        },
        body: '{}',
      })
    );
    expect(postRes.status).toBe(201);
    const postPayload = await postRes.json();
    expect(postPayload.deepLink).toContain('https://t.me/asitenciaqr_colegio_bot?start=');

    const delRes = await handlers.revoke(
      new Request(`https://colegio.example.test/api/v1/portal/telegram?schoolId=${schoolId}`, {
        method: 'DELETE',
        headers: {
          cookie: 'school_session=valid',
          origin: 'https://colegio.example.test',
        },
      })
    );
    expect(delRes.status).toBe(200);
    expect((await delRes.json()).status).toBe('REVOKED');
  });
});
