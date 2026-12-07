import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { getAppPool } from '../../src/server/db/pool.js';
import { gateHttp } from '../../src/server/gate/gate_http.js';
import { SystemClock } from '../../src/server/utils/clock.js';

describe('Attendance channel settings through the real HTTP handler', () => {
  const pool = getAppPool();
  const secret = 'synthetic-channel-settings-session-secret-only';
  const auth = new AuthService(pool, new SystemClock(), secret);
  let schoolId: string;
  let actorId: string;
  let sessionToken: string;

  beforeEach(async () => {
    vi.stubEnv('SESSION_SECRET', secret);
    schoolId = randomUUID();
    actorId = randomUUID();
    const email = `${actorId}@channel-settings.example.test`;
    await pool.query(`INSERT INTO app.schools (id, name) VALUES ($1, 'Synthetic channel settings school')`, [schoolId]);
    await pool.query(
      `INSERT INTO app.accounts (id, auth_subject, email, given_names, family_names, password_hash)
       VALUES ($1, $2, $2, 'Synthetic', 'Administrator', $3)`,
      [actorId, email, auth.hashPassword('SyntheticChannelPassword!')],
    );
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2020-01-01')`, [actorId, schoolId],
    );
    const login = await auth.login({ email, password: 'SyntheticChannelPassword!' });
    const enrollment = await auth.setupMfa(login.sessionToken);
    const verified = await auth.verifyMfa(login.sessionToken, {
      code: await auth.generateTotpCodeForEnrollment(enrollment.enrollmentId),
    });
    sessionToken = verified.sessionToken;
  });

  afterAll(() => vi.unstubAllEnvs());

  function updateChannel(body: object, key = randomUUID()) {
    return gateHttp.updateChannels(new Request(`http://localhost:3000/api/v1/gate/channels?schoolId=${schoolId}`, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/json',
        Cookie: `school_session=${sessionToken}`,
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    }));
  }

  async function readChannels() {
    const result = await pool.query(
      `SELECT gate_enabled AS "gateEnabled", class_enabled AS "classEnabled", version
       FROM app.schools WHERE id = $1`, [schoolId],
    );
    return result.rows[0];
  }

  async function readChannelAudit() {
    const result = await pool.query(
      `SELECT object_id, details FROM app.audit_events
       WHERE school_id = $1 AND action = 'ATTENDANCE_CHANNELS_UPDATED'
       ORDER BY occurred_at, id`, [schoolId],
    );
    return result.rows;
  }

  it.each(['gateEnabled', 'classEnabled'] as const)(
    'saves, audits and replays %s independently and allows reactivation',
    async (channel) => {
      const key = randomUUID();
      const input = { [channel]: false, expectedVersion: 1, reason: 'Synthetic channel settings regression' };
      const response = await updateChannel(input, key);
      const saved = await response.json();
      expect(response.status, JSON.stringify(saved)).toBe(200);
      const expected = { gateEnabled: true, classEnabled: true, [channel]: false, version: 2 };
      expect(saved).toEqual(expected);
      expect(await readChannels()).toEqual(expected);
      expect(await readChannelAudit()).toEqual([{
        object_id: schoolId,
        details: expect.objectContaining({ [channel]: false, version: 2 }),
      }]);
      const operation = await pool.query(
        `SELECT state, response_body FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = 'gate.channels' AND idempotency_key = $2`, [actorId, key],
      );
      expect(operation.rows).toEqual([{ state: 'COMPLETED', response_body: expected }]);

      const replay = await updateChannel(input, key);
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual(expected);
      expect(await readChannels()).toEqual(expected);
      expect(await readChannelAudit()).toHaveLength(1);

      const reactivated = await updateChannel({ [channel]: true, expectedVersion: 2 });
      expect(reactivated.status).toBe(200);
      expect(await reactivated.json()).toEqual({ gateEnabled: true, classEnabled: true, version: 3 });
      expect(await readChannels()).toEqual({ gateEnabled: true, classEnabled: true, version: 3 });
      expect(await readChannelAudit()).toHaveLength(2);

      const conflict = await updateChannel({ [channel]: false, expectedVersion: 2 });
      expect(conflict.status).toBe(409);
      expect(await readChannels()).toEqual({ gateEnabled: true, classEnabled: true, version: 3 });
      expect(await readChannelAudit()).toHaveLength(2);
    },
  );
});
