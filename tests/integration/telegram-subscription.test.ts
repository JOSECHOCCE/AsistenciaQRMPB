import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { FamilyService } from '../../src/server/families/family_service.js';
import { TelegramSubscriptionService } from '../../src/server/families/telegram_subscription_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { ConflictError, ForbiddenError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-F2-02: Suscripción y revocación Telegram de apoderados en PostgreSQL real', () => {
  const schoolId = randomUUID();
  const adminAccountId = randomUUID();
  const guardianAccountId = randomUUID();
  const nonGuardianAccountId = randomUUID();
  const guardianId = randomUUID();
  const studentId = randomUUID();
  const linkId = randomUUID();

  let clock: ControlledTestClock;
  let authService: AuthService;
  let familyService: FamilyService;
  let telegramService: TelegramSubscriptionService;
  let prevTelegramFlag: string | undefined;

  beforeAll(async () => {
    prevTelegramFlag = process.env.TELEGRAM_NOTIFICATIONS_ENABLED;
    process.env.TELEGRAM_NOTIFICATIONS_ENABLED = 'true';
    clock = new ControlledTestClock(new Date('2026-12-07T12:00:00.000Z'));
    authService = new AuthService(pool, clock, 'test-secret-telegram-sub-0123456789abcd');
    familyService = new FamilyService(pool, clock, authService, 'test-secret-telegram-sub-0123456789abcd');
    telegramService = new TelegramSubscriptionService(pool, clock);

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, gate_enabled, class_enabled)
       VALUES ($1, 'Colegio Sintético Telegram', 'America/Lima', 'ACTIVE', TRUE, FALSE)`,
      [schoolId]
    );

    const pwHash = authService.hashPassword('ClaveSegura2026!');
    for (const [accId, email, role, gName, fName] of [
      [adminAccountId, `admin-${schoolId.slice(0, 6)}@test.local`, 'ADMIN', 'Admin', 'Demo'],
      [guardianAccountId, `guard-${schoolId.slice(0, 6)}@test.local`, 'GUARDIAN', 'Apoderado', 'Demo'],
      [nonGuardianAccountId, `staff-${schoolId.slice(0, 6)}@test.local`, 'TEACHER', 'Docente', 'Demo'],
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
      `INSERT INTO app.students (id, school_id, code, given_names, family_names, status)
       VALUES ($1, $2, 'EST-TG-001', 'Estudiante', 'Sintético', 'ACTIVE')`,
      [studentId, schoolId]
    );

    await pool.query(
      `INSERT INTO app.guardians (id, school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_by)
       VALUES ($1, $2, $3, 'Apoderado', 'Demo', 'DNI', '00001234', '+51999000111', $4, 'ACTIVE', 1, $5)`,
      [guardianId, schoolId, guardianAccountId, `guard-${schoolId.slice(0, 6)}@test.local`, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.guardian_student_links (id, school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by)
       VALUES ($1, $2, $3, $4, 'MOTHER', TRUE, '2026-01-01', 'ACTIVE', 1, $5)`,
      [linkId, schoolId, guardianId, studentId, adminAccountId]
    );
  });

  afterAll(async () => {
    if (prevTelegramFlag === undefined) delete process.env.TELEGRAM_NOTIFICATIONS_ENABLED;
    else process.env.TELEGRAM_NOTIFICATIONS_ENABLED = prevTelegramFlag;
    await pool.query(`DELETE FROM app.telegram_notification_dispatches WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardian_telegram_link_tokens WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardian_telegram_subscriptions WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
  });

  it('vincula un apoderado en 1 clic con /start de un solo uso y protege chat_id e invalidación previa', async () => {
    await expect(telegramService.getStatus(nonGuardianAccountId, schoolId)).rejects.toThrow(ForbiddenError);

    // Rechaza emitir enlace cuando el canal global o de Puerta está apagado
    process.env.TELEGRAM_NOTIFICATIONS_ENABLED = 'false';
    await expect(telegramService.issueLinkToken(guardianAccountId, schoolId)).rejects.toThrow(ConflictError);
    process.env.TELEGRAM_NOTIFICATIONS_ENABLED = 'true';

    await pool.query(`UPDATE app.schools SET class_enabled = TRUE, gate_enabled = FALSE WHERE id = $1`, [schoolId]);
    await expect(telegramService.issueLinkToken(guardianAccountId, schoolId)).rejects.toThrow(ConflictError);
    await pool.query(`UPDATE app.schools SET gate_enabled = TRUE, class_enabled = FALSE WHERE id = $1`, [schoolId]);

    const initial = await telegramService.getStatus(guardianAccountId, schoolId);
    expect(initial.status).toBe('NOT_LINKED');
    expect(initial.botUsername).toBe('asitenciaqr_colegio_bot');
    expect(initial.hasPendingToken).toBe(false);

    const firstIssue = await telegramService.issueLinkToken(guardianAccountId, schoolId);
    const secondIssue = await telegramService.issueLinkToken(guardianAccountId, schoolId);

    const firstToken = new URL(firstIssue.deepLink).searchParams.get('start')!;
    const secondToken = new URL(secondIssue.deepLink).searchParams.get('start')!;
    expect(firstToken).not.toBe(secondToken);

    // El primer token quedó invalidado al emitir uno nuevo
    const replayFirst = await telegramService.processTelegramUpdate({
      update_id: 1001,
      message: {
        chat: { id: 900111222, type: 'private' },
        from: { id: 900111222, is_bot: false, username: 'apoderado_demo' },
        text: `/start ${firstToken}`,
      },
    });
    expect(replayFirst.action).toBe('INVALID_TOKEN');

    // Mensajes de grupo o sin chat.type son ignorados incluso con token válido
    const missingTypeAttempt = await telegramService.processTelegramUpdate({
      update_id: 10019,
      message: {
        chat: { id: 900111222 },
        from: { id: 900111222, is_bot: false, username: 'apoderado_demo' },
        text: `/start ${secondToken}`,
      },
    });
    expect(missingTypeAttempt.action).toBe('IGNORED');

    const groupAttempt = await telegramService.processTelegramUpdate({
      update_id: 1002,
      message: {
        chat: { id: -100123456, type: 'group' },
        from: { id: 900111222, is_bot: false, username: 'apoderado_demo' },
        text: `/start ${secondToken}`,
      },
    });
    expect(groupAttempt.action).toBe('IGNORED');

    // El segundo token sí vincula el chat privado
    const linked = await telegramService.processTelegramUpdate({
      update_id: 1003,
      message: {
        chat: { id: 900111222, type: 'private' },
        from: { id: 900111222, is_bot: false, username: 'apoderado_demo' },
        text: `/start ${secondToken}`,
      },
    });
    expect(linked.action).toBe('LINKED');

    // Reutilizar el mismo token falla
    const replaySecond = await telegramService.processTelegramUpdate({
      update_id: 1004,
      message: {
        chat: { id: 900999888, type: 'private' },
        from: { id: 900999888, is_bot: false },
        text: `/start ${secondToken}`,
      },
    });
    expect(replaySecond.action).toBe('INVALID_TOKEN');

    const status = await telegramService.getStatus(guardianAccountId, schoolId);
    expect(status.status).toBe('ACTIVE');
    expect(status.telegramUsername).toBe('@apoderado_demo');
    expect(JSON.stringify(status)).not.toContain('900111222');
  });

  it('revocar desde Portal o /stop y revocar vínculo familiar cancelan despachos pendientes futuros', async () => {
    const event1 = randomUUID();
    const event2 = randomUUID();
    await pool.query(
      `INSERT INTO app.outbox_events (event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at)
       VALUES ($1, 'GateEntryConfirmed.v1', 1, $3, 'GATE_ENTRY', $4, 1, $5, $6, NOW()),
              ($2, 'GateEntryConfirmed.v1', 1, $3, 'GATE_ENTRY', $4, 1, $5, $6, NOW())`,
      [
        event1,
        event2,
        schoolId,
        randomUUID(),
        randomUUID(),
        JSON.stringify({ studentId, schoolDay: '2026-12-07', context: 'GATE' }),
      ]
    );

    await pool.query(
      `INSERT INTO app.telegram_notification_dispatches (event_id, school_id, guardian_id, student_id, status)
       VALUES ($1, $2, $3, $4, 'PENDING')`,
      [event1, schoolId, guardianId, studentId]
    );

    // Revocar desde el Portal cancela pendientes
    const revokedStatus = await telegramService.revokeSubscription(guardianAccountId, schoolId);
    expect(revokedStatus.status).toBe('REVOKED');

    const d1 = await pool.query(
      `SELECT status, error_code FROM app.telegram_notification_dispatches WHERE event_id = $1 AND guardian_id = $2`,
      [event1, guardianId]
    );
    expect(d1.rows[0].status).toBe('CANCELLED');
    expect(d1.rows[0].error_code).toBe('SUBSCRIPTION_REVOKED');

    // Re-vincular y probar /stop desde Telegram
    const reIssued = await telegramService.issueLinkToken(guardianAccountId, schoolId);
    const reToken = new URL(reIssued.deepLink).searchParams.get('start')!;
    const reLinked = await telegramService.processTelegramUpdate({
      update_id: 2001,
      message: {
        chat: { id: 900111222, type: 'private' },
        from: { id: 900111222, is_bot: false, username: 'apoderado_demo' },
        text: `/start ${reToken}`,
      },
    });
    expect(reLinked.action).toBe('LINKED');

    await pool.query(
      `INSERT INTO app.telegram_notification_dispatches (event_id, school_id, guardian_id, student_id, status)
       VALUES ($1, $2, $3, $4, 'PENDING')`,
      [event2, schoolId, guardianId, studentId]
    );

    // Revocar vínculo familiar también cancela despachos pendientes de ese estudiante
    await familyService.revokeGuardianLink(adminAccountId, schoolId, linkId, {
      reason: 'Cambio de apoderado autorizado para pruebas',
      expectedVersion: 1,
    });

    const d2 = await pool.query(
      `SELECT status, error_code FROM app.telegram_notification_dispatches WHERE event_id = $1 AND guardian_id = $2`,
      [event2, guardianId]
    );
    expect(d2.rows[0].status).toBe('CANCELLED');
    expect(d2.rows[0].error_code).toBe('GUARDIAN_LINK_REVOKED');

    // /stop desde Telegram desactiva el canal activo
    const stopped = await telegramService.processTelegramUpdate({
      update_id: 2002,
      message: {
        chat: { id: 900111222, type: 'private' },
        from: { id: 900111222, is_bot: false },
        text: '/stop',
      },
    });
    expect(stopped.action).toBe('STOPPED');
    const afterStop = await telegramService.getStatus(guardianAccountId, schoolId);
    expect(afterStop.status).toBe('REVOKED');
  });
});
