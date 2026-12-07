import type { Pool } from 'pg';
import type {
  NotificationChannel,
  NotificationEventReference,
  NotificationRecipientReference,
  NotificationSendResult,
} from '../contracts/notifications.js';
import type { TelegramWorkerConfig } from '../families/telegram_config.js';
import {
  TelegramSubscriptionService,
  type TelegramIncomingUpdate,
} from '../families/telegram_subscription_service.js';
import { Clock, SystemClock } from '../utils/clock.js';
import { NotificationDispatcher } from './notification_dispatcher.js';
import { OutboxService } from './outbox_service.js';

export const TELEGRAM_GATE_CONSUMER = 'telegram_gate_notifier';
export const TELEGRAM_GATE_ALLOWED_EVENTS = ['GateEntryConfirmed.v1', 'GateEntryCorrected.v1'] as const;
export const TELEGRAM_GATE_TEMPLATE_VERSION = 'gate_entry_telegram_v1';

export interface TelegramSendMessageResponse {
  ok: boolean;
  result?: { message_id?: number };
  error_code?: number;
  description?: string;
}

export interface TelegramGetUpdatesResponse {
  ok: boolean;
  result?: TelegramIncomingUpdate[];
  error_code?: number;
  description?: string;
}

export interface TelegramApiTransport {
  sendMessage(chatId: number | string, text: string): Promise<{
    httpStatus: number;
    body: TelegramSendMessageResponse;
  }>;
  getUpdates(offset: number, timeoutSeconds: number): Promise<{
    httpStatus: number;
    body: TelegramGetUpdatesResponse;
  }>;
}

export function createTelegramFetchTransport(
  config: Pick<TelegramWorkerConfig, 'botToken' | 'apiBaseUrl'>,
  fetchImpl: typeof fetch = fetch
): TelegramApiTransport {
  const baseUrl = `${config.apiBaseUrl}/bot${config.botToken}`;

  return {
    async sendMessage(chatId, text) {
      const response = await fetchImpl(`${baseUrl}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      const body = (await response.json().catch(() => ({ ok: false }))) as TelegramSendMessageResponse;
      return { httpStatus: response.status, body };
    },

    async getUpdates(offset, timeoutSeconds) {
      const url = new URL(`${baseUrl}/getUpdates`);
      url.searchParams.set('offset', String(offset));
      url.searchParams.set('timeout', String(timeoutSeconds));
      url.searchParams.set('allowed_updates', JSON.stringify(['message']));
      const response = await fetchImpl(url.toString(), {
        method: 'GET',
        signal: AbortSignal.timeout((timeoutSeconds + 8) * 1000),
      });
      const body = (await response.json().catch(() => ({ ok: false }))) as TelegramGetUpdatesResponse;
      return { httpStatus: response.status, body };
    },
  };
}

export type TelegramMessageResolver = (
  eventReference: NotificationEventReference,
  recipientReference: NotificationRecipientReference,
  templateVersion: string
) => Promise<string>;

export class TelegramNotificationChannel implements NotificationChannel {
  readonly channelType = 'TELEGRAM' as const;

  constructor(
    private readonly transport: Pick<TelegramApiTransport, 'sendMessage'>,
    private readonly resolveMessage: TelegramMessageResolver,
    private readonly clock: Clock = new SystemClock()
  ) {}

  async send(
    eventReference: NotificationEventReference,
    recipientReference: NotificationRecipientReference,
    templateVersion: string,
    _idempotencyKey: string
  ): Promise<NotificationSendResult> {
    const sentAt = this.clock.now().toISOString();
    const rawChatId = recipientReference.destination?.trim() || '';
    if (!/^-?\d{1,20}$/.test(rawChatId)) {
      return {
        status: 'REJECTED',
        channelType: 'TELEGRAM',
        errorCode: 'INVALID_CHAT_ID',
        errorMessage: 'Identificador de chat Telegram ausente o inválido.',
        sentAt,
      };
    }

    const text = await this.resolveMessage(eventReference, recipientReference, templateVersion);
    try {
      const { httpStatus, body } = await this.transport.sendMessage(rawChatId, text);
      if (httpStatus >= 200 && httpStatus < 300 && body.ok) {
        return {
          status: 'PROVIDER_ACCEPTED',
          channelType: 'TELEGRAM',
          providerMessageId: body.result?.message_id ? String(body.result.message_id) : undefined,
          sentAt,
        };
      }

      const tgCode = body.error_code ?? httpStatus;
      if (tgCode === 400 || tgCode === 403) {
        return {
          status: 'REJECTED',
          channelType: 'TELEGRAM',
          errorCode: `TELEGRAM_${tgCode}`,
          errorMessage: body.description || 'Chat bloqueado o no disponible en Telegram.',
          sentAt,
        };
      }

      return {
        status: 'FAILED',
        channelType: 'TELEGRAM',
        errorCode: `TELEGRAM_${tgCode || 'HTTP_ERROR'}`,
        errorMessage: body.description || `Error transitorio HTTP ${httpStatus} de Telegram.`,
        sentAt,
      };
    } catch {
      return {
        status: 'FAILED',
        channelType: 'TELEGRAM',
        errorCode: 'TELEGRAM_NETWORK_ERROR',
        errorMessage: 'Fallo de red o tiempo de espera al contactar Telegram.',
        sentAt,
      };
    }
  }
}

function formatSchoolDatePe(schoolDay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(schoolDay);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : schoolDay;
}

function formatLocalTime(isoTimestamp: unknown, timezone: string): string {
  if (!isoTimestamp) return 'Hora registrada';
  const dt = isoTimestamp instanceof Date ? isoTimestamp : new Date(String(isoTimestamp));
  if (Number.isNaN(dt.getTime())) return 'Hora registrada';
  try {
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: timezone || 'America/Lima',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  } catch {
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  }
}

function formatPunctuality(punctuality: unknown): string {
  if (punctuality === 'ON_TIME') return 'Puntual';
  if (punctuality === 'LATE') return 'Tardanza';
  return 'Registrado';
}

export interface TelegramGateWorkerRunResult {
  updatesFetched: number;
  updatesLinked: number;
  updatesStopped: number;
  materialized: number;
  claimed: number;
  deliveredEvents: number;
  failedEvents: number;
  messagesAccepted: number;
  messagesRejected: number;
  messagesFailed: number;
  skippedInactive: number;
}

export class TelegramGateNotificationRunner {
  private readonly outboxService: OutboxService;
  private readonly subscriptionService: TelegramSubscriptionService;

  constructor(
    private readonly pool: Pool,
    private readonly config: TelegramWorkerConfig,
    private readonly transport: TelegramApiTransport,
    private readonly clock: Clock = new SystemClock()
  ) {
    this.outboxService = new OutboxService(pool);
    this.subscriptionService = new TelegramSubscriptionService(pool, clock);
  }

  async pollBotUpdates(timeoutSeconds = 0): Promise<{ fetched: number; linked: number; stopped: number }> {
    await this.pool.query(
      `INSERT INTO app.telegram_bot_state (bot_key, last_update_id)
       VALUES ($1, 0)
       ON CONFLICT (bot_key) DO NOTHING`,
      [this.config.botUsername]
    );

    const stateRes = await this.pool.query(
      `SELECT last_update_id FROM app.telegram_bot_state WHERE bot_key = $1`,
      [this.config.botUsername]
    );
    const lastUpdateId = Number(stateRes.rows[0]?.last_update_id || 0);

    let updates: TelegramIncomingUpdate[] = [];
    try {
      const res = await this.transport.getUpdates(lastUpdateId + 1, timeoutSeconds);
      if (!res.body.ok || !Array.isArray(res.body.result)) {
        return { fetched: 0, linked: 0, stopped: 0 };
      }
      updates = res.body.result;
    } catch {
      return { fetched: 0, linked: 0, stopped: 0 };
    }

    let maxUpdateId = lastUpdateId;
    let linked = 0;
    let stopped = 0;

    for (const update of updates) {
      const outcome = await this.subscriptionService.processTelegramUpdate(update);
      if (outcome.action === 'LINKED') linked++;
      if (outcome.action === 'STOPPED') stopped++;
      if (outcome.action !== 'IGNORED') {
        try {
          await this.transport.sendMessage(outcome.chatId, outcome.text);
        } catch {
          // Confirmación al chat es best-effort; la suscripción ya quedó persistida.
        }
      }
      if (typeof update.update_id === 'number' && update.update_id > maxUpdateId) {
        maxUpdateId = update.update_id;
      }
    }

    if (maxUpdateId > lastUpdateId) {
      await this.pool.query(
        `UPDATE app.telegram_bot_state
         SET last_update_id = GREATEST(last_update_id, $2),
             updated_at = NOW()
         WHERE bot_key = $1`,
        [this.config.botUsername, maxUpdateId]
      );
    }

    return { fetched: updates.length, linked, stopped };
  }

  async materializePendingGateDeliveries(limit = 50): Promise<number> {
    const res = await this.pool.query(
      `WITH pending_events AS (
         SELECT oe.event_id
         FROM app.outbox_events oe
         WHERE oe.event_type IN ('GateEntryConfirmed.v1', 'GateEntryCorrected.v1')
           AND oe.occurred_at >= $1
           AND NOT EXISTS (
             SELECT 1
             FROM app.event_deliveries ed
             WHERE ed.event_id = oe.event_id
               AND ed.consumer = $2
           )
         ORDER BY oe.occurred_at ASC, oe.id ASC
         LIMIT $3
       )
       INSERT INTO app.event_deliveries (event_id, consumer, state, next_attempt)
       SELECT event_id, $2, 'PENDING', NOW()
       FROM pending_events
       ON CONFLICT (event_id, consumer) DO NOTHING
       RETURNING id`,
      [this.config.deliveryEnabledFrom, TELEGRAM_GATE_CONSUMER, limit]
    );
    return res.rows.length;
  }

  async processPendingGateDeliveries(options: {
    workerId: string;
    limit?: number;
    leaseSeconds?: number;
  }): Promise<Omit<TelegramGateWorkerRunResult, 'updatesFetched' | 'updatesLinked' | 'updatesStopped' | 'materialized'>> {
    const limit = options.limit ?? 20;
    const leaseSeconds = options.leaseSeconds ?? 30;
    const claimed = await this.outboxService.claimDeliveries(
      this.pool,
      TELEGRAM_GATE_CONSUMER,
      options.workerId,
      { limit, leaseSeconds }
    );

    const summary = {
      claimed: claimed.length,
      deliveredEvents: 0,
      failedEvents: 0,
      messagesAccepted: 0,
      messagesRejected: 0,
      messagesFailed: 0,
      skippedInactive: 0,
    };

    for (const delivery of claimed) {
      const ev = delivery.eventData as
        | {
            event_id: string;
            event_type: string;
            school_id: string;
            aggregate_type: string;
            aggregate_id: string;
            occurred_at: string;
            payload?: { studentId?: string; schoolDay?: string; context?: string };
          }
        | undefined;

      if (
        !ev ||
        !(TELEGRAM_GATE_ALLOWED_EVENTS as readonly string[]).includes(ev.event_type) ||
        ev.aggregate_type !== 'GATE_ENTRY' ||
        new Date(ev.occurred_at) < this.config.deliveryEnabledFrom
      ) {
        summary.skippedInactive++;
        await this.outboxService.acknowledgeDelivery(
          this.pool,
          delivery.id,
          options.workerId,
          delivery.fencingToken
        );
        summary.deliveredEvents++;
        continue;
      }

      const entryRes = await this.pool.query(
        `SELECT ge.id AS entry_id, ge.status AS entry_status, ge.punctuality, ge.effective_arrival_at,
                ge.student_id, gd.school_day::text AS school_day,
                sc.name AS school_name, sc.timezone, sc.status AS school_status, sc.gate_enabled,
                (timezone(sc.timezone, $3::timestamptz))::date::text AS school_today,
                st.given_names AS student_given_names, st.family_names AS student_family_names, st.status AS student_status
         FROM app.gate_entries ge
         JOIN app.gate_days gd ON gd.id = ge.gate_day_id AND gd.school_id = ge.school_id
         JOIN app.schools sc ON sc.id = ge.school_id
         JOIN app.students st ON st.id = ge.student_id AND st.school_id = ge.school_id
         WHERE ge.id = $1 AND ge.school_id = $2
         LIMIT 1`,
        [ev.aggregate_id, ev.school_id, this.clock.now().toISOString()]
      );

      const entry = entryRes.rows[0];
      if (
        !entry ||
        entry.school_status !== 'ACTIVE' ||
        entry.gate_enabled !== true ||
        entry.student_status !== 'ACTIVE' ||
        entry.entry_status !== 'ACTIVE'
      ) {
        await this.pool.query(
          `UPDATE app.telegram_notification_dispatches
           SET status = 'CANCELLED',
               error_code = 'GATE_ENTRY_OR_CHANNEL_INACTIVE',
               error_message = 'Registro de puerta o canal deshabilitado al momento del despacho.',
               updated_at = NOW()
           WHERE event_id = $1 AND status = 'PENDING'`,
          [ev.event_id]
        );
        summary.skippedInactive++;
        await this.outboxService.acknowledgeDelivery(
          this.pool,
          delivery.id,
          options.workerId,
          delivery.fencingToken
        );
        summary.deliveredEvents++;
        continue;
      }

      const schoolToday = String(entry.school_today).slice(0, 10);
      const schoolDay = String(entry.school_day).slice(0, 10);
      const studentName = `${String(entry.student_given_names)} ${String(entry.student_family_names)}`.trim();
      const timeLabel = formatLocalTime(entry.effective_arrival_at, String(entry.timezone || 'America/Lima'));
      const punctualityLabel = formatPunctuality(entry.punctuality);
      const dateLabel = formatSchoolDatePe(schoolDay);
      const header =
        ev.event_type === 'GateEntryCorrected.v1'
          ? `Actualización de ingreso en Puerta — ${String(entry.school_name)}`
          : `Ingreso registrado en Puerta — ${String(entry.school_name)}`;
      const renderedText = `${header}\nEstudiante: ${studentName}\nFecha: ${dateLabel} · Hora: ${timeLabel}\nEstado: ${punctualityLabel}`;

      const recipientsRes = await this.pool.query(
        `SELECT g.id AS guardian_id, sub.chat_id, d.status AS dispatch_status
         FROM app.guardian_student_links l
         JOIN app.guardians g
           ON g.id = l.guardian_id
          AND g.school_id = l.school_id
          AND g.status = 'ACTIVE'
         JOIN app.accounts a
           ON a.id = g.account_id
          AND a.active = TRUE
         JOIN app.account_roles r
           ON r.account_id = a.id
          AND r.school_id = l.school_id
          AND r.role = 'GUARDIAN'
          AND r.valid_from <= $3::date
          AND (r.valid_to IS NULL OR r.valid_to >= $3::date)
         JOIN app.guardian_telegram_subscriptions sub
           ON sub.guardian_id = g.id
          AND sub.school_id = l.school_id
          AND sub.status = 'ACTIVE'
         LEFT JOIN app.telegram_notification_dispatches d
           ON d.event_id = $4
          AND d.guardian_id = g.id
         WHERE l.school_id = $1
           AND l.student_id = $2
           AND l.status = 'ACTIVE'
           AND l.valid_from <= $3::date
           AND (l.valid_to IS NULL OR l.valid_to >= $3::date)
         ORDER BY g.id ASC`,
        [ev.school_id, entry.student_id, schoolToday, ev.event_id]
      );

      // Cancelar cualquier despacho PENDING previo cuyo destinatario ya no sea elegible (cuenta suspendida, rol retirado o vínculo revocado)
      const eligibleIds = recipientsRes.rows.map((r) => String(r.guardian_id));
      await this.pool.query(
        `UPDATE app.telegram_notification_dispatches
         SET status = 'CANCELLED',
             error_code = 'RECIPIENT_NO_LONGER_ELIGIBLE',
             error_message = 'Cuenta, rol o vínculo no vigente al momento del despacho.',
             updated_at = NOW()
         WHERE event_id = $1
           AND status = 'PENDING'
           AND NOT (guardian_id = ANY($2::uuid[]))`,
        [ev.event_id, eligibleIds]
      );

      const channel = new TelegramNotificationChannel(
        this.transport,
        async () => renderedText,
        this.clock
      );
      const dispatcher = new NotificationDispatcher(
        {
          phase: 2,
          deliveryEnabledFrom: this.config.deliveryEnabledFrom,
          activeChannels: ['TELEGRAM'],
        },
        [channel],
        this.clock
      );

      let hasTransientFailure = false;
      let lastErrorMessage = '';

      for (const rec of recipientsRes.rows) {
        if (
          rec.dispatch_status === 'PROVIDER_ACCEPTED' ||
          rec.dispatch_status === 'REJECTED' ||
          rec.dispatch_status === 'CANCELLED'
        ) {
          continue;
        }

        const guardianId = String(rec.guardian_id);
        await this.pool.query(
          `INSERT INTO app.telegram_notification_dispatches (
             event_id, school_id, guardian_id, student_id, status, attempts
           ) VALUES ($1, $2, $3, $4, 'PENDING', 0)
           ON CONFLICT (event_id, guardian_id) DO NOTHING`,
          [ev.event_id, ev.school_id, guardianId, entry.student_id]
        );

        const result = await dispatcher.dispatch(
          {
            eventId: ev.event_id,
            eventType: ev.event_type,
            schoolId: ev.school_id,
            occurredAt: new Date(ev.occurred_at).toISOString(),
            aggregateType: ev.aggregate_type,
            aggregateId: ev.aggregate_id,
          },
          {
            recipientId: guardianId,
            role: 'GUARDIAN',
            studentId: String(entry.student_id),
            destination: String(rec.chat_id),
          },
          'TELEGRAM',
          TELEGRAM_GATE_TEMPLATE_VERSION,
          `${ev.event_id}:${guardianId}`
        );

        if (result.status === 'PROVIDER_ACCEPTED') {
          summary.messagesAccepted++;
          await this.pool.query(
            `UPDATE app.telegram_notification_dispatches
             SET status = 'PROVIDER_ACCEPTED',
                 provider_message_id = $3,
                 error_code = NULL,
                 error_message = NULL,
                 attempts = attempts + 1,
                 sent_at = $4,
                 updated_at = $4
             WHERE event_id = $1 AND guardian_id = $2`,
            [ev.event_id, guardianId, result.providerMessageId || null, this.clock.now()]
          );
        } else if (result.status === 'REJECTED') {
          summary.messagesRejected++;
          await this.pool.query(
            `UPDATE app.telegram_notification_dispatches
             SET status = 'REJECTED',
                 error_code = $3,
                 error_message = $4,
                 attempts = attempts + 1,
                 updated_at = $5
             WHERE event_id = $1 AND guardian_id = $2`,
            [
              ev.event_id,
              guardianId,
              result.errorCode || 'REJECTED',
              result.errorMessage || 'Rechazado por Telegram.',
              this.clock.now(),
            ]
          );
          if (result.errorCode === 'TELEGRAM_403' || result.errorCode === 'TELEGRAM_400') {
            await this.pool.query(
              `UPDATE app.guardian_telegram_subscriptions
               SET status = 'BLOCKED',
                   revoked_at = $3,
                   revoked_reason = 'Bot bloqueado o chat inválido reportado por Telegram',
                   updated_at = $3
               WHERE school_id = $1 AND guardian_id = $2 AND status = 'ACTIVE'`,
              [ev.school_id, guardianId, this.clock.now()]
            );
            await this.pool.query(
              `UPDATE app.telegram_notification_dispatches
               SET status = 'CANCELLED',
                   error_code = 'CHAT_BLOCKED',
                   error_message = 'Suscripción marcada como bloqueada tras rechazo de Telegram.',
                   updated_at = $3
               WHERE school_id = $1 AND guardian_id = $2 AND status = 'PENDING'`,
              [ev.school_id, guardianId, this.clock.now()]
            );
          }
        } else {
          hasTransientFailure = true;
          summary.messagesFailed++;
          lastErrorMessage = result.errorMessage || 'Error transitorio en Telegram.';
          await this.pool.query(
            `UPDATE app.telegram_notification_dispatches
             SET status = 'FAILED',
                 error_code = $3,
                 error_message = $4,
                 attempts = attempts + 1,
                 updated_at = $5
             WHERE event_id = $1 AND guardian_id = $2`,
            [
              ev.event_id,
              guardianId,
              result.errorCode || 'FAILED',
              lastErrorMessage,
              this.clock.now(),
            ]
          );
        }
      }

      if (hasTransientFailure) {
        summary.failedEvents++;
        await this.outboxService.failDelivery(
          this.pool,
          delivery.id,
          options.workerId,
          delivery.fencingToken,
          lastErrorMessage || 'Fallo transitorio en despacho Telegram.'
        );
      } else {
        summary.deliveredEvents++;
        await this.outboxService.acknowledgeDelivery(
          this.pool,
          delivery.id,
          options.workerId,
          delivery.fencingToken
        );
      }
    }

    return summary;
  }

  async runOnce(options: {
    workerId: string;
    limit?: number;
    updateTimeoutSeconds?: number;
  }): Promise<TelegramGateWorkerRunResult> {
    const updates = await this.pollBotUpdates(options.updateTimeoutSeconds ?? 0);
    const materialized = await this.materializePendingGateDeliveries(options.limit ?? 50);
    const deliveryStats = await this.processPendingGateDeliveries({
      workerId: options.workerId,
      limit: options.limit ?? 20,
    });

    return {
      updatesFetched: updates.fetched,
      updatesLinked: updates.linked,
      updatesStopped: updates.stopped,
      materialized,
      ...deliveryStats,
    };
  }
}
