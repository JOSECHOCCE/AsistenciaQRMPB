import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createStaffHandlers } from '../../src/server/auth/staff_http.js';
import { StaffInviteResultSchema } from '../../src/server/contracts/dtos/auth.js';
import { ForbiddenError } from '../../src/server/contracts/errors.js';
import type { AuthService } from '../../src/server/auth/auth_service.js';

const schoolId = randomUUID();
const adminId = randomUUID();
const targetId = randomUUID();
const inviteId = randomUUID();

function buildDeps(overrides?: { mfaVerified?: boolean; adminAllowed?: boolean }) {
  const mfaVerified = overrides?.mfaVerified ?? true;
  const adminAllowed = overrides?.adminAllowed ?? true;
  const persistedStore = new Map<string, unknown>();

  const mockAuth = {
    listStaffDirectory: vi.fn(async () => ({
      schoolDay: '2026-03-02',
      currentAccountId: adminId,
      mfaVerified,
      items: [],
      invitations: [],
    })),
    invite: vi.fn(async () => ({
      ack: { status: 'ACCEPTED', resourceId: inviteId, version: 1 },
      rawToken: 'a'.repeat(64),
      expiresAt: '2026-03-05T10:00:00.000Z',
    })),
    cancelInvitation: vi.fn(async () => ({ status: 'OK', resourceId: inviteId })),
    updateStaffAccount: vi.fn(async () => ({
      id: targetId,
      displayName: 'Rosa Morales',
      email: 'rosa@colegio.edu.pe',
      roles: ['TEACHER'],
      active: true,
      mfaEnabled: false,
      version: 2,
    })),
  } as unknown as AuthService;

  const handlers = createStaffHandlers({
    identify: async () => ({
      accountId: adminId,
      roles: ['ADMIN'],
      mfaRequired: true,
      mfaVerified,
      expiresAt: '2099-01-01T00:00:00Z',
    }),
    authorizeAdmin: async () => {
      if (!adminAllowed) throw new ForbiddenError('Solo administradores');
    },
    authService: () => mockAuth,
    runIdempotent: async (ctx, work) => {
      const key = `${ctx.actorId}:${ctx.operationName}:${ctx.idempotencyKey}`;
      if (persistedStore.has(key)) return persistedStore.get(key) as never;
      const result = await work();
      persistedStore.set(key, result);
      return result;
    },
  });

  return { handlers, mockAuth, persistedStore };
}

describe('ST-08 Staff HTTP boundary (DEC-22)', () => {
  it('blocks unauthenticated and non-admin callers on GET /api/v1/staff', async () => {
    const { handlers } = buildDeps({ adminAllowed: false });
    const anon = await handlers.list(new Request(`http://localhost:3000/api/v1/staff?schoolId=${schoolId}`));
    expect(anon.status).toBe(401);

    const forbidden = await handlers.list(
      new Request(`http://localhost:3000/api/v1/staff?schoolId=${schoolId}`, {
        headers: { cookie: 'school_session=tok' },
      })
    );
    expect(forbidden.status).toBe(403);
  });

  it('rejects missing CSRF origin, missing Idempotency-Key, and GUARDIAN role on POST /invitations', async () => {
    const { handlers } = buildDeps();
    const noOrigin = await handlers.invite(
      new Request(`http://localhost:3000/api/v1/staff/invitations?schoolId=${schoolId}`, {
        method: 'POST',
        headers: { cookie: 'school_session=tok', 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'doc@colegio.edu.pe', givenNames: 'Ana', familyNames: 'Paz', roles: ['TEACHER'] }),
      })
    );
    expect(noOrigin.status).toBe(403);

    const noIdem = await handlers.invite(
      new Request(`http://localhost:3000/api/v1/staff/invitations?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=tok',
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ email: 'doc@colegio.edu.pe', givenNames: 'Ana', familyNames: 'Paz', roles: ['TEACHER'] }),
      })
    );
    expect(noIdem.status).toBe(422);

    const guardianRejected = await handlers.invite(
      new Request(`http://localhost:3000/api/v1/staff/invitations?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=tok',
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ email: 'fam@colegio.edu.pe', givenNames: 'Ana', familyNames: 'Paz', roles: ['GUARDIAN'] }),
      })
    );
    expect(guardianRejected.status).toBe(422);
  });

  it.each(['TEACHER', 'CONTROL_STAFF'] as const)('returns a usable invitation for %s without storing its raw token in the idempotency payload', async (role) => {
    const { handlers, persistedStore } = buildDeps();
    const idem = randomUUID();
    const reqInit = {
      method: 'POST',
      headers: {
        cookie: 'school_session=tok',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        'idempotency-key': idem,
      },
      body: JSON.stringify({
        email: 'lucia@colegio.edu.pe',
        givenNames: 'Lucía',
        familyNames: 'Quispe',
        roles: [role],
      }),
    };

    const first = await handlers.invite(new Request(`http://localhost:3000/api/v1/staff/invitations?schoolId=${schoolId}`, reqInit));
    expect(first.status).toBe(201);
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    expect(first.headers.get('vary')).toBe('Cookie');
    expect(first.headers.get('x-content-type-options')).toBe('nosniff');
    expect(first.headers.get('referrer-policy')).toBe('no-referrer');
    const body1 = StaffInviteResultSchema.parse(await first.json());
    expect(body1.status).toBe('ACCEPTED');
    expect(body1.roles).toEqual([role]);
    expect(body1.activationUrl).toContain('/access?flow=invitation#token=');
    expect(body1.replayed).toBe(false);

    // Verificar que el almacén de idempotencia no persiste el token crudo
    const storedSerialized = JSON.stringify(Array.from(persistedStore.values()));
    expect(storedSerialized).not.toContain('a'.repeat(32));
    expect(storedSerialized).not.toContain('#token=');

    const replay = await handlers.invite(new Request(`http://localhost:3000/api/v1/staff/invitations?schoolId=${schoolId}`, reqInit));
    expect(replay.status).toBe(201);
    const body2 = StaffInviteResultSchema.parse(await replay.json());
    expect(body2.status).toBe('ACCEPTED');
    expect(body2.activationUrl).toBeNull();
    expect(body2.replayed).toBe(true);
  });

  it('enforces MFA verified on PATCH /api/v1/staff/:id and POST /invitations/:id/cancel', async () => {
    const { handlers } = buildDeps({ mfaVerified: false });
    const patchRes = await handlers.updateAccount(
      new Request(`http://localhost:3000/api/v1/staff/${targetId}?schoolId=${schoolId}`, {
        method: 'PATCH',
        headers: {
          cookie: 'school_session=tok',
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({
          roles: ['TEACHER'],
          active: true,
          expectedVersion: 1,
          reason: 'Cambio de rol institucional autorizado',
        }),
      })
    );
    expect(patchRes.status).toBe(403);

    const cancelRes = await handlers.cancelInvitation(
      new Request(`http://localhost:3000/api/v1/staff/invitations/${inviteId}/cancel?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=tok',
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({}),
      })
    );
    expect(cancelRes.status).toBe(403);
  });

  it('rejects no-op PATCH without roles or active fields', async () => {
    const { handlers } = buildDeps();
    const res = await handlers.updateAccount(
      new Request(`http://localhost:3000/api/v1/staff/${targetId}?schoolId=${schoolId}`, {
        method: 'PATCH',
        headers: {
          cookie: 'school_session=tok',
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({
          expectedVersion: 1,
          reason: 'Solicitud sin cambios reales en cuenta',
        }),
      })
    );
    expect(res.status).toBe(422);
  });
});
