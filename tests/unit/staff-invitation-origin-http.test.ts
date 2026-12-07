import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStaffHandlers } from '../../src/server/auth/staff_http.js';
import type { AuthService } from '../../src/server/auth/auth_service.js';

const internalOrigin = 'https://localhost:3000';
const publicOrigin = 'https://school.example.test';
const token = 'a'.repeat(64);

function setup() {
  const invite = vi.fn(async () => ({
    ack: { status: 'ACCEPTED', resourceId: randomUUID(), version: 1 },
    rawToken: token,
    expiresAt: '2030-01-03T10:00:00.000Z',
  }));
  const handlers = createStaffHandlers({
    identify: async () => ({
      accountId: randomUUID(), roles: ['ADMIN'], mfaRequired: true,
      mfaVerified: true, expiresAt: '2030-01-01T00:00:00.000Z',
    }),
    authorizeAdmin: async () => {},
    authService: () => ({ invite } as unknown as AuthService),
    runIdempotent: (_ctx, work) => work(),
  });
  const issue = (requestOrigin = internalOrigin) => handlers.invite(new Request(
    `${internalOrigin}/api/v1/staff/invitations?schoolId=${randomUUID()}`,
    {
      method: 'POST',
      headers: {
        cookie: 'school_session=synthetic', origin: requestOrigin,
        'idempotency-key': randomUUID(), 'content-type': 'application/json',
      },
      body: JSON.stringify({
        email: 'teacher@example.test', givenNames: 'Test', familyNames: 'Teacher', roles: ['TEACHER'],
      }),
    },
  ));
  return { invite, issue };
}

describe('staff invitation activation origin', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('links to the configured public origin when the server has an internal URL', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', publicOrigin);
    const { issue } = setup();
    const response = await issue(publicOrigin);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      activationUrl: `${publicOrigin}/access?flow=invitation#token=${token}`,
    });
  });

  it('keeps local invitations usable without explicit configuration', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('APP_URL', undefined);
    const { issue } = setup();
    const response = await issue();
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      activationUrl: `${internalOrigin}/access?flow=invitation#token=${token}`,
    });
  });

  it.each([undefined, 'https://localhost:3000', 'http://school.example.test'])(
    'fails before issuing an unusable invitation in production with APP_URL=%s',
    async (appUrl) => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('APP_URL', appUrl);
      const { issue, invite } = setup();
      const response = await issue(appUrl);
      expect(response.status).toBe(503);
      expect(invite).not.toHaveBeenCalled();
    },
  );
});
