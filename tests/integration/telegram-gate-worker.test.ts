import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { TelegramSubscriptionService } from '../../src/server/families/telegram_subscription_service.js';
import {
  TELEGRAM_GATE_CONSUMER,
  TelegramGateNotificationRunner,
  type TelegramApiTransport,
} from '../../src/server/operations/telegram_gate_worker.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import type { TelegramWorkerConfig } from '../../src/server/families/telegram_config.js';

const pool = getAppPool();

describe('T-F2-03/04: Worker Telegram solo Puerta en PostgreSQL real', () => {
  const schoolId = randomUUID();
  const adminId = randomUUID();
  const g1AccountId = randomUUID();
  const g2AccountId = randomUUID();
  const g1Id = randomUUID();
  const g2Id = randomUUID();
  const studentId = randomUUID();
  const gatePointId = randomUUID();
  const oldGateDayId = randomUUID();
  const gateDayId = randomUUID();
  const nextGateDayId = randomUUID();
  const shiftId = randomUUID();
  const levelId = randomUUID();
  const botUsername = `tg_test_${schoolId.slice(0, 6)}_bot`;

  const enabledFrom = new Date('2026-12-07T12:00:00.000Z');
  const clock = new ControlledTestClock(new Date('2026-12-07T12:30:00.000Z'));
  const authService = new AuthService(pool, clock, 'test-secret-tg-worker-0123456789abcdef');
  const subService = new TelegramSubscriptionService(pool, clock);
  let prevTelegramFlag: string | undefined;

  const workerConfig: TelegramWorkerConfig = {
    botUsername,
    botToken: '123456789:AAH_test_worker_token_123456',
    apiBaseUrl: 'https://api.telegram.org',
    deliveryEnabledFrom: enabledFrom,
  };

  beforeAll(async () => {
    prevTelegramFlag = process.env.TELEGRAM_NOTIFICATIONS_ENABLED;
    process.env.TELEGRAM_NOTIFICATIONS_ENABLED = 'true';
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, gate_enabled, class_enabled)
       VALUES ($1, 'Colegio Piloto Puerta', 'America/Lima', 'ACTIVE', TRUE, TRUE)`,
      [schoolId]
    );

    const pwHash = authService.hashPassword('ClaveSegura2026!');
    for (const [accId, email, role, gName, fName] of [
      [adminId, `adm-${schoolId.slice(0, 6)}@test.local`, 'ADMIN', 'Admin', 'Test'],
      [g1AccountId, `g1-${schoolId.slice(0, 6)}@test.local`, 'GUARDIAN', 'Madre', 'Uno'],
      [g2AccountId, `g2-${schoolId.slice(0, 6)}@test.local`, 'GUARDIAN', 'Padre', 'Dos'],
    ] as const) {
      await pool.query(
        `INSERT INTO app.accounts (id, auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash)
         VALUES ($1, 'LOCAL', $2, $2, $3, $4, TRUE, 1, $5)`,
        [accId, email, gName, fName, pwHash]
      );
      await pool.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
         VALUES ($1, $2, $3, '2026-01-01')`,
        [accId, schoolId, role]
      );
    }

    await pool.query(
      `INSERT INTO app.levels (id, school_id, name, code) VALUES ($1, $2, 'Primaria', 'PRI')`,
      [levelId, schoolId]
    );
    await pool.query(
      `INSERT INTO app.shifts (id, school_id, level_id, code, name) VALUES ($1, $2, $3, 'MAN', 'Mañana')`,
      [shiftId, schoolId, levelId]
    );
    await pool.query(
      `INSERT INTO app.gate_points (id, school_id, name, code, active) VALUES ($1, $2, 'Puerta 1', 'P1', TRUE)`,
      [gatePointId, schoolId]
    );
    await pool.query(
      `INSERT INTO app.gate_days (id, school_id, school_day, shift_id, state)
       VALUES ($1, $4, '2026-12-06', $5, 'CLOSED'),
              ($2, $4, '2026-12-07', $5, 'OPEN'),
              ($3, $4, '2026-12-08', $5, 'OPEN')`,
      [oldGateDayId, gateDayId, nextGateDayId, schoolId, shiftId]
    );

    await pool.query(
      `INSERT INTO app.students (id, school_id, code, given_names, family_names, status)
       VALUES ($1, $2, 'EST-TGW-1', 'Mateo', 'Sintético', 'ACTIVE')`,
      [studentId, schoolId]
    );

    for (const [gId, accId, doc] of [
      [g1Id, g1AccountId, '11112222'],
      [g2Id, g2AccountId, '33334444'],
    ] as const) {
      await pool.query(
        `INSERT INTO app.guardians (id, school_id, account_id, given_names, family_names, document_type, document_number, status, version, created_by)
         VALUES ($1, $2, $3, 'Apoderado', 'Sintético', 'DNI', $4, 'ACTIVE', 1, $5)`,
        [gId, schoolId, accId, doc, adminId]
      );
      await pool.query(
        `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by)
         VALUES ($1, $2, $3, 'LEGAL_GUARDIAN', TRUE, '2026-01-01', 'ACTIVE', 1, $4)`,
        [schoolId, gId, studentId, adminId]
      );
    }
  });

  afterAll(async () => {
    if (prevTelegramFlag === undefined) delete process.env.TELEGRAM_NOTIFICATIONS_ENABLED;
    else process.env.TELEGRAM_NOTIFICATIONS_ENABLED = prevTelegramFlag;
    await pool.query(`DELETE FROM app.telegram_bot_state WHERE bot_key = $1`, [botUsername]);
    await pool.query(`DELETE FROM app.telegram_notification_dispatches WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardian_telegram_link_tokens WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardian_telegram_subscriptions WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
  });

  it('vincula vía getUpdates, ignora historial y eventos de Aula, y reintenta solo al apoderado fallido sin duplicar', async () => {
    const issue1 = await subService.issueLinkToken(g1AccountId, schoolId);
    const issue2 = await subService.issueLinkToken(g2AccountId, schoolId);
    const t1 = new URL(issue1.deepLink).searchParams.get('start')!;
    const t2 = new URL(issue2.deepLink).searchParams.get('start')!;

    const gateMsgsSent: Array<{ chatId: string; text: string }> = [];
    const offsetsSeen: number[] = [];
    let failChat2Once = true;

    const transport: TelegramApiTransport = {
      async getUpdates(offset) {
        offsetsSeen.push(offset);
        if (offset === 1) {
          return {
            httpStatus: 200,
            body: {
              ok: true,
              result: [
                {
                  update_id: 501,
                  message: {
                    chat: { id: 70001, type: 'private' },
                    from: { id: 70001, is_bot: false, username: 'madre_uno' },
                    text: `/start ${t1}`,
                  },
                },
                {
                  update_id: 502,
                  message: {
                    chat: { id: 70002, type: 'private' },
                    from: { id: 70002, is_bot: false, username: 'padre_dos' },
                    text: `/start ${t2}`,
                  },
                },
              ],
            },
          };
        }
        return { httpStatus: 200, body: { ok: true, result: [] } };
      },
      async sendMessage(chatId, text) {
        if (text.includes('Ingreso registrado')) {
          if (String(chatId) === '70002' && failChat2Once) {
            failChat2Once = false;
            return {
              httpStatus: 429,
              body: { ok: false, error_code: 429, description: 'Too Many Requests' },
            };
          }
          gateMsgsSent.push({ chatId: String(chatId), text });
        }
        return { httpStatus: 200, body: { ok: true, result: { message_id: gateMsgsSent.length + 1 } } };
      },
    };

    const oldEntryId = randomUUID();
    const activeEntryId = randomUUID();
    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, recorded_at,
         effective_arrival_at, time_source, punctuality, method, actor_id, status, version, created_at, updated_at
       ) VALUES
         ($1, $2, $3, $5, $6, '2026-12-06T12:30:00Z', '2026-12-06T12:30:00Z', '2026-12-06T12:30:00Z', 'SERVER_OBSERVED', 'ON_TIME', 'QR', $7, 'ACTIVE', 1, '2026-12-06T12:30:00Z', '2026-12-06T12:30:00Z'),
         ($8, $2, $4, $5, $6, '2026-12-07T12:25:00Z', '2026-12-07T12:25:00Z', '2026-12-07T12:25:00Z', 'SERVER_OBSERVED', 'LATE', 'QR', $7, 'ACTIVE', 1, '2026-12-07T12:25:00Z', '2026-12-07T12:25:00Z')`,
      [oldEntryId, schoolId, oldGateDayId, gateDayId, gatePointId, studentId, adminId, activeEntryId]
    );

    const oldEventId = randomUUID();
    const classEventId = randomUUID();
    const activeEventId = randomUUID();

    await pool.query(
      `INSERT INTO app.outbox_events (
         event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
       ) VALUES
         ($1, 'GateEntryConfirmed.v1', 1, $4, 'GATE_ENTRY', $5, 1, $7, $8, '2026-12-07T11:59:59.000Z'),
         ($2, 'ClassroomAttendanceRecorded.v1', 1, $4, 'CLASS_RESULT', $9, 1, $7, $10, '2026-12-07T12:26:00.000Z'),
         ($3, 'GateEntryConfirmed.v1', 1, $4, 'GATE_ENTRY', $6, 1, $7, $11, '2026-12-07T12:25:00.000Z')`,
      [
        oldEventId,
        classEventId,
        activeEventId,
        schoolId,
        oldEntryId,
        activeEntryId,
        randomUUID(),
        JSON.stringify({ studentId, schoolDay: '2026-12-06', context: 'GATE' }),
        randomUUID(),
        JSON.stringify({ studentId, schoolDay: '2026-12-07', context: 'CLASS' }),
        JSON.stringify({ studentId, schoolDay: '2026-12-07', context: 'GATE' }),
      ]
    );

    const runner = new TelegramGateNotificationRunner(pool, workerConfig, transport, clock);

    // Primera ejecución: vincula ambos chats, ignora histórico y Aula, envía a 70001 y falla 429 en 70002
    const pass1 = await runner.runOnce({ workerId: 'tg-w1', limit: 20 });
    expect(pass1.updatesFetched).toBe(2);
    expect(pass1.updatesLinked).toBe(2);
    expect(pass1.materialized).toBe(1); // Solo activeEventId
    expect(pass1.messagesAccepted).toBe(1);
    expect(pass1.messagesFailed).toBe(1);
    expect(pass1.failedEvents).toBe(1);
    expect(gateMsgsSent).toHaveLength(1);
    expect(gateMsgsSent[0].chatId).toBe('70001');
    expect(gateMsgsSent[0].text).toContain('Mateo Sintético');
    expect(gateMsgsSent[0].text).toContain('Tardanza');

    // Adelantar next_attempt simulando vencimiento de backoff de 2s para probar reintento inmediato
    await pool.query(
      `UPDATE app.event_deliveries
       SET next_attempt = NOW() - INTERVAL '1 second'
       WHERE event_id = $1 AND consumer = $2`,
      [activeEventId, TELEGRAM_GATE_CONSUMER]
    );

    // Segunda ejecución: offset = 503, NO vuelve a enviar a 70001 y entrega únicamente a 70002
    const pass2 = await runner.runOnce({ workerId: 'tg-w1', limit: 20 });
    expect(offsetsSeen).toEqual([1, 503]);
    expect(pass2.messagesAccepted).toBe(1);
    expect(pass2.messagesFailed).toBe(0);
    expect(pass2.deliveredEvents).toBe(1);

    expect(gateMsgsSent).toHaveLength(2);
    expect(gateMsgsSent.map((m) => m.chatId).sort()).toEqual(['70001', '70002']);

    // Verificar que eventos de Aula y anteriores a deliveryEnabledFrom jamás entraron a event_deliveries
    const delivCheck = await pool.query(
      `SELECT event_id, state FROM app.event_deliveries WHERE event_id IN ($1, $2, $3) AND consumer = $4`,
      [oldEventId, classEventId, activeEventId, TELEGRAM_GATE_CONSUMER]
    );
    expect(delivCheck.rows).toHaveLength(1);
    expect(delivCheck.rows[0].event_id).toBe(activeEventId);
    expect(delivCheck.rows[0].state).toBe('DELIVERED');
  });

  it('marca chat BLOCKED ante HTTP 403 y omite envíos cuando Puerta o el ingreso están desactivados', async () => {
    const correctedEntryId = randomUUID();
    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, recorded_at,
         effective_arrival_at, time_source, punctuality, method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, '2026-12-08T12:40:00Z', '2026-12-08T12:40:00Z',
         '2026-12-08T12:40:00Z', 'DECLARED', 'ON_TIME', 'EXCEPTIONAL', $6, 'ACTIVE', 1, '2026-12-08T12:40:00Z', '2026-12-08T12:40:00Z'
       )`,
      [correctedEntryId, schoolId, nextGateDayId, gatePointId, studentId, adminId]
    );

    const correctedEventId = randomUUID();
    await pool.query(
      `INSERT INTO app.outbox_events (
         event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
       ) VALUES ($1, 'GateEntryCorrected.v1', 1, $2, 'GATE_ENTRY', $3, 1, $4, $5, '2026-12-08T12:40:00.000Z')`,
      [
        correctedEventId,
        schoolId,
        correctedEntryId,
        randomUUID(),
        JSON.stringify({ studentId, schoolDay: '2026-12-08', context: 'GATE' }),
      ]
    );

    const delivered: string[] = [];
    const transport: TelegramApiTransport = {
      async getUpdates() {
        return { httpStatus: 200, body: { ok: true, result: [] } };
      },
      async sendMessage(chatId, text) {
        if (String(chatId) === '70002') {
          return {
            httpStatus: 403,
            body: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' },
          };
        }
        delivered.push(`${chatId}:${text}`);
        return { httpStatus: 200, body: { ok: true, result: { message_id: 99 } } };
      },
    };

    const runner = new TelegramGateNotificationRunner(pool, workerConfig, transport, clock);
    const res = await runner.runOnce({ workerId: 'tg-w2', limit: 20 });

    expect(res.messagesAccepted).toBe(1);
    expect(res.messagesRejected).toBe(1);
    expect(res.deliveredEvents).toBe(1);
    expect(delivered[0]).toContain('Actualización de ingreso en Puerta');
    expect(delivered[0]).toContain('Puntual');

    const sub2 = await pool.query(
      `SELECT status FROM app.guardian_telegram_subscriptions WHERE school_id = $1 AND guardian_id = $2`,
      [schoolId, g2Id]
    );
    expect(sub2.rows[0].status).toBe('BLOCKED');

    // Si se desactiva el canal Puerta en el colegio, el evento queda omitido sin llamadas salientes
    await pool.query(`UPDATE app.schools SET gate_enabled = FALSE WHERE id = $1`, [schoolId]);
    const ignoredEventId = randomUUID();
    await pool.query(
      `INSERT INTO app.outbox_events (
         event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
       ) VALUES ($1, 'GateEntryConfirmed.v1', 1, $2, 'GATE_ENTRY', $3, 1, $4, $5, '2026-12-08T12:50:00.000Z')`,
      [
        ignoredEventId,
        schoolId,
        correctedEntryId,
        randomUUID(),
        JSON.stringify({ studentId, schoolDay: '2026-12-08', context: 'GATE' }),
      ]
    );

    const beforeLen = delivered.length;
    const resDisabled = await runner.runOnce({ workerId: 'tg-w2', limit: 20 });
    expect(resDisabled.skippedInactive).toBe(1);
    expect(delivered.length).toBe(beforeLen);

    // Reactivar puerta pero suspender la cuenta del apoderado (accounts.active = FALSE): no debe recibir nada
    await pool.query(`UPDATE app.schools SET gate_enabled = TRUE WHERE id = $1`, [schoolId]);
    await pool.query(`UPDATE app.accounts SET active = FALSE WHERE id = $1`, [g1AccountId]);
    const suspendedEventId = randomUUID();
    await pool.query(
      `INSERT INTO app.outbox_events (
         event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
       ) VALUES ($1, 'GateEntryConfirmed.v1', 1, $2, 'GATE_ENTRY', $3, 1, $4, $5, '2026-12-08T12:55:00.000Z')`,
      [
        suspendedEventId,
        schoolId,
        correctedEntryId,
        randomUUID(),
        JSON.stringify({ studentId, schoolDay: '2026-12-08', context: 'GATE' }),
      ]
    );
    const resSuspended = await runner.runOnce({ workerId: 'tg-w2', limit: 20 });
    expect(resSuspended.messagesAccepted).toBe(0);
    expect(resSuspended.deliveredEvents).toBe(1);
    expect(delivered.length).toBe(beforeLen);
  });
});
