import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { getAppPool } from '../db/pool.js';
import { Clock, SystemClock } from '../utils/clock.js';
import { ConflictError, ForbiddenError } from '../contracts/errors.js';
import { withFamilyTransaction } from './family_transactions.js';
import {
  buildTelegramStartDeepLink,
  isTelegramNotificationsEnabled,
  readTelegramBotPublicUsername,
  TELEGRAM_LINK_TOKEN_TTL_SECONDS,
} from './telegram_config.js';

export type TelegramSubscriptionStatusValue = 'NOT_LINKED' | 'ACTIVE' | 'REVOKED' | 'BLOCKED';

export interface TelegramSubscriptionView {
  botUsername: string;
  notificationsEnabled: boolean;
  status: TelegramSubscriptionStatusValue;
  linkedAt: string | null;
  telegramUsername: string | null;
  hasPendingToken: boolean;
  pendingExpiresAt: string | null;
}

export interface TelegramLinkIssueResult {
  botUsername: string;
  deepLink: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface TelegramIncomingUpdate {
  update_id: number;
  message?: {
    message_id?: number;
    text?: string;
    chat?: {
      id: number;
      type?: string;
    };
    from?: {
      id?: number;
      is_bot?: boolean;
      username?: string;
    };
  };
}

export type TelegramUpdateOutcome =
  | { action: 'IGNORED' }
  | { action: 'REPLY' | 'INVALID_TOKEN'; chatId: number; text: string }
  | { action: 'LINKED'; chatId: number; schoolId: string; guardianId: string; text: string }
  | { action: 'STOPPED'; chatId: number; revokedCount: number; text: string };

function hashStartToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function maskTelegramUsername(username: string | null): string | null {
  if (!username) return null;
  const clean = username.replace(/^@/, '').trim();
  if (!clean) return null;
  return `@${clean}`;
}

function parseStartToken(text: string): { isStart: boolean; token: string | null; isStop: boolean } {
  const trimmed = text.trim();
  const stopMatch = /^\/stop(?:@[a-zA-Z0-9_]+)?(?:\s+.*)?$/i.exec(trimmed);
  if (stopMatch) {
    return { isStart: false, token: null, isStop: true };
  }
  const startMatch = /^\/start(?:@[a-zA-Z0-9_]+)?(?:\s+(\S+))?(?:\s+.*)?$/i.exec(trimmed);
  if (!startMatch) {
    return { isStart: false, token: null, isStop: false };
  }
  const candidate = startMatch[1]?.trim() || '';
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(candidate)) {
    return { isStart: true, token: null, isStop: false };
  }
  return { isStart: true, token: candidate, isStop: false };
}

export class TelegramSubscriptionService {
  private readonly pool: Pool;
  private readonly clock: Clock;

  constructor(pool?: Pool, clock?: Clock) {
    this.pool = pool ?? getAppPool();
    this.clock = clock ?? new SystemClock();
  }

  private async resolveGuardianContext(db: Pool | PoolClient, actorId: string, schoolId: string) {
    const nowIso = this.clock.now().toISOString();
    const schoolRes = await db.query(
      `SELECT id, name, timezone, gate_enabled,
              (timezone(timezone, $2::timestamptz))::date::text AS today
       FROM app.schools
       WHERE id = $1 AND status = 'ACTIVE'`,
      [schoolId, nowIso]
    );
    if (schoolRes.rows.length === 0) {
      throw new ForbiddenError('Acceso restringido: requiere perfil y rol de apoderado vigentes.');
    }
    const sc = schoolRes.rows[0];
    const today = String(sc.today).slice(0, 10);

    const guardRes = await db.query(
      `SELECT g.id AS guardian_id
       FROM app.accounts a
       JOIN app.account_roles r
         ON r.account_id = a.id
        AND r.school_id = $2
        AND r.role = 'GUARDIAN'
        AND r.valid_from <= $3::date
        AND (r.valid_to IS NULL OR r.valid_to >= $3::date)
       JOIN app.guardians g
         ON g.account_id = a.id
        AND g.school_id = $2
        AND g.status = 'ACTIVE'
       WHERE a.id = $1 AND a.active = TRUE
       ORDER BY g.created_at ASC, g.id ASC
       LIMIT 1`,
      [actorId, schoolId, today]
    );
    if (guardRes.rows.length === 0) {
      throw new ForbiddenError('Acceso restringido: requiere perfil y rol de apoderado vigentes.');
    }

    return {
      schoolId: String(sc.id),
      schoolName: String(sc.name),
      gateEnabled: sc.gate_enabled !== false,
      today,
      guardianId: String(guardRes.rows[0].guardian_id),
    };
  }

  async getStatus(actorId: string, schoolId: string): Promise<TelegramSubscriptionView> {
    const ctx = await this.resolveGuardianContext(this.pool, actorId, schoolId);
    const now = this.clock.now();
    const botUsername = readTelegramBotPublicUsername();
    const notificationsEnabled = isTelegramNotificationsEnabled();

    const [subRes, tokenRes] = await Promise.all([
      this.pool.query(
        `SELECT status, linked_at, telegram_username
         FROM app.guardian_telegram_subscriptions
         WHERE school_id = $1 AND guardian_id = $2
         LIMIT 1`,
        [ctx.schoolId, ctx.guardianId]
      ),
      this.pool.query(
        `SELECT expires_at
         FROM app.guardian_telegram_link_tokens
         WHERE school_id = $1
           AND guardian_id = $2
           AND consumed_at IS NULL
           AND revoked_at IS NULL
           AND expires_at > $3
         ORDER BY created_at DESC
         LIMIT 1`,
        [ctx.schoolId, ctx.guardianId, now]
      ),
    ]);

    const sub = subRes.rows[0];
    const pending = tokenRes.rows[0];

    return {
      botUsername,
      notificationsEnabled,
      status: sub ? (sub.status as TelegramSubscriptionStatusValue) : 'NOT_LINKED',
      linkedAt: sub?.status === 'ACTIVE' && sub.linked_at ? new Date(sub.linked_at).toISOString() : null,
      telegramUsername: sub?.status === 'ACTIVE' ? maskTelegramUsername(sub.telegram_username) : null,
      hasPendingToken: Boolean(pending),
      pendingExpiresAt: pending ? new Date(pending.expires_at).toISOString() : null,
    };
  }

  async issueLinkToken(
    actorId: string,
    schoolId: string,
    correlationId?: string,
    transaction?: PoolClient
  ): Promise<TelegramLinkIssueResult> {
    if (!isTelegramNotificationsEnabled()) {
      throw new ConflictError('Las notificaciones por Telegram no están habilitadas en esta instalación.');
    }
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + TELEGRAM_LINK_TOKEN_TTL_SECONDS * 1000);
    const botUsername = readTelegramBotPublicUsername();
    const rawToken = randomBytes(24).toString('base64url');
    const tokenHash = hashStartToken(rawToken);
    const corrId = correlationId || randomUUID();

    await withFamilyTransaction(this.pool, async (client) => {
      const ctx = await this.resolveGuardianContext(client, actorId, schoolId);
      if (!ctx.gateEnabled) {
        throw new ConflictError('El canal de Puerta está deshabilitado en la institución.');
      }

      // Verificar al menos un vínculo vigente con estudiante activo antes de emitir enlace
      const activeLinks = await client.query(
        `SELECT 1
         FROM app.guardian_student_links l
         JOIN app.students s ON s.id = l.student_id AND s.school_id = $2 AND s.status = 'ACTIVE'
         WHERE l.guardian_id = $1
           AND l.school_id = $2
           AND l.status = 'ACTIVE'
           AND l.valid_from <= $3::date
           AND (l.valid_to IS NULL OR l.valid_to >= $3::date)
         LIMIT 1`,
        [ctx.guardianId, ctx.schoolId, ctx.today]
      );
      if (activeLinks.rows.length === 0) {
        throw new ForbiddenError('Necesitas al menos un estudiante vinculado vigente para activar avisos.');
      }

      // Invalidar tokens previos pendientes del mismo apoderado
      await client.query(
        `UPDATE app.guardian_telegram_link_tokens
         SET revoked_at = $3
         WHERE school_id = $1 AND guardian_id = $2 AND consumed_at IS NULL AND revoked_at IS NULL`,
        [ctx.schoolId, ctx.guardianId, now]
      );

      const inserted = await client.query(
        `INSERT INTO app.guardian_telegram_link_tokens (
           school_id, guardian_id, token_hash, expires_at, created_at
         ) VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [ctx.schoolId, ctx.guardianId, tokenHash, expiresAt, now]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'TELEGRAM_LINK_TOKEN_ISSUED', 'GUARDIAN_TELEGRAM_LINK_TOKEN', $3, $4, 'Generación de enlace único de Telegram desde Portal Familiar', $5, $6)`,
        [
          ctx.schoolId,
          actorId,
          inserted.rows[0].id,
          corrId,
          JSON.stringify({ guardianId: ctx.guardianId, expiresAt: expiresAt.toISOString() }),
          now,
        ]
      );
    }, transaction);

    return {
      botUsername,
      deepLink: buildTelegramStartDeepLink(botUsername, rawToken),
      expiresAt: expiresAt.toISOString(),
      ttlSeconds: TELEGRAM_LINK_TOKEN_TTL_SECONDS,
    };
  }

  async revokeSubscription(
    actorId: string,
    schoolId: string,
    correlationId?: string,
    transaction?: PoolClient
  ): Promise<TelegramSubscriptionView> {
    const now = this.clock.now();
    const corrId = correlationId || randomUUID();

    await withFamilyTransaction(this.pool, async (client) => {
      const ctx = await this.resolveGuardianContext(client, actorId, schoolId);

      await client.query(
        `UPDATE app.guardian_telegram_link_tokens
         SET revoked_at = $3
         WHERE school_id = $1 AND guardian_id = $2 AND consumed_at IS NULL AND revoked_at IS NULL`,
        [ctx.schoolId, ctx.guardianId, now]
      );

      const subUpdate = await client.query(
        `UPDATE app.guardian_telegram_subscriptions
         SET status = 'REVOKED',
             revoked_at = $3,
             revoked_reason = 'Desvinculado por apoderado desde Portal Familiar',
             updated_at = $3
         WHERE school_id = $1 AND guardian_id = $2 AND status <> 'REVOKED'
         RETURNING id`,
        [ctx.schoolId, ctx.guardianId, now]
      );

      await client.query(
        `UPDATE app.telegram_notification_dispatches
         SET status = 'CANCELLED',
             error_code = 'SUBSCRIPTION_REVOKED',
             error_message = 'Suscripción de Telegram desactivada por el apoderado.',
             updated_at = $3
         WHERE school_id = $1 AND guardian_id = $2 AND status = 'PENDING'`,
        [ctx.schoolId, ctx.guardianId, now]
      );

      if (subUpdate.rows.length > 0) {
        await client.query(
          `INSERT INTO app.audit_events (
             school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
           ) VALUES ($1, $2, 'TELEGRAM_SUBSCRIPTION_REVOKED', 'GUARDIAN_TELEGRAM_SUBSCRIPTION', $3, $4, 'Desvinculación de Telegram desde Portal Familiar', $5, $6)`,
          [
            ctx.schoolId,
            actorId,
            subUpdate.rows[0].id,
            corrId,
            JSON.stringify({ guardianId: ctx.guardianId }),
            now,
          ]
        );
      }
    }, transaction);

    return this.getStatus(actorId, schoolId);
  }

  async processTelegramUpdate(
    update: TelegramIncomingUpdate,
    transaction?: PoolClient
  ): Promise<TelegramUpdateOutcome> {
    const msg = update.message;
    if (!msg?.chat || typeof msg.chat.id !== 'number' || !Number.isSafeInteger(msg.chat.id)) {
      return { action: 'IGNORED' };
    }
    if (msg.chat.type !== 'private') {
      return { action: 'IGNORED' };
    }
    if (msg.from?.is_bot) {
      return { action: 'IGNORED' };
    }

    const chatId = msg.chat.id;
    const text = msg.text || '';
    const parsed = parseStartToken(text);
    const now = this.clock.now();

    if (parsed.isStop) {
      const revokedCount = await withFamilyTransaction(this.pool, async (client) => {
        const res = await client.query(
          `UPDATE app.guardian_telegram_subscriptions
           SET status = 'REVOKED',
               revoked_at = $2,
               revoked_reason = 'Desactivado por el apoderado mediante /stop en Telegram',
               updated_at = $2
           WHERE chat_id = $1 AND status = 'ACTIVE'
           RETURNING id, school_id, guardian_id`,
          [chatId, now]
        );
        for (const row of res.rows) {
          await client.query(
            `UPDATE app.telegram_notification_dispatches
             SET status = 'CANCELLED',
                 error_code = 'SUBSCRIPTION_STOPPED',
                 error_message = 'Desactivado por /stop en Telegram.',
                 updated_at = $3
             WHERE school_id = $1 AND guardian_id = $2 AND status = 'PENDING'`,
            [row.school_id, row.guardian_id, now]
          );
          await client.query(
            `INSERT INTO app.audit_events (
               school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
             ) VALUES ($1, NULL, 'TELEGRAM_SUBSCRIPTION_STOPPED', 'GUARDIAN_TELEGRAM_SUBSCRIPTION', $2, $3, 'Usuario ejecutó /stop en chat privado de Telegram', $4, $5)`,
            [
              row.school_id,
              row.id,
              randomUUID(),
              JSON.stringify({ guardianId: row.guardian_id }),
              now,
            ]
          );
        }
        return res.rows.length;
      }, transaction);

      return {
        action: 'STOPPED',
        chatId,
        revokedCount,
        text:
          revokedCount > 0
            ? 'Avisos por Telegram desactivados. Puedes volver a activarlos cuando quieras desde tu Portal Familiar.'
            : 'No tienes avisos activos en este chat. Para activarlos, usa el botón en tu Portal Familiar.',
      };
    }

    if (!parsed.isStart) {
      return {
        action: 'REPLY',
        chatId,
        text: 'Este canal es solo para avisos automáticos de ingreso en Puerta. Para vincular o consultar historial entra a tu Portal Familiar.',
      };
    }

    if (!parsed.token) {
      return {
        action: 'REPLY',
        chatId,
        text: 'Para activar los avisos, entra a tu Portal Familiar en Mis datos y toca "Activar avisos en Telegram".',
      };
    }

    const tokenHash = hashStartToken(parsed.token);
    const telegramUsername = msg.from?.username?.slice(0, 64) || null;

    return withFamilyTransaction(this.pool, async (client) => {
      const tokenRes = await client.query(
        `SELECT t.id, t.school_id, t.guardian_id, t.expires_at, t.consumed_at, t.revoked_at,
                sc.name AS school_name, sc.status AS school_status,
                (timezone(sc.timezone, $2::timestamptz))::date::text AS school_today,
                g.status AS guardian_status, g.account_id
         FROM app.guardian_telegram_link_tokens t
         JOIN app.schools sc ON sc.id = t.school_id
         JOIN app.guardians g ON g.id = t.guardian_id AND g.school_id = t.school_id
         WHERE t.token_hash = $1
         FOR UPDATE OF t`,
        [tokenHash, now]
      );

      if (tokenRes.rows.length === 0) {
        return {
          action: 'INVALID_TOKEN' as const,
          chatId,
          text: 'Este enlace de activación no es válido o ya venció. Genera uno nuevo desde tu Portal Familiar.',
        };
      }

      const row = tokenRes.rows[0];
      if (
        row.consumed_at !== null ||
        row.revoked_at !== null ||
        new Date(row.expires_at) <= now ||
        row.school_status !== 'ACTIVE' ||
        row.guardian_status !== 'ACTIVE' ||
        !row.account_id
      ) {
        return {
          action: 'INVALID_TOKEN' as const,
          chatId,
          text: 'Este enlace de activación ya fue usado o venció. Genera uno nuevo desde tu Portal Familiar.',
        };
      }

      const schoolToday = String(row.school_today).slice(0, 10);
      const roleCheck = await client.query(
        `SELECT 1
         FROM app.accounts a
         JOIN app.account_roles r
           ON r.account_id = a.id
          AND r.school_id = $2
          AND r.role = 'GUARDIAN'
          AND r.valid_from <= $3::date
          AND (r.valid_to IS NULL OR r.valid_to >= $3::date)
         WHERE a.id = $1 AND a.active = TRUE
         LIMIT 1`,
        [row.account_id, row.school_id, schoolToday]
      );

      if (roleCheck.rows.length === 0) {
        return {
          action: 'INVALID_TOKEN' as const,
          chatId,
          text: 'Tu cuenta familiar no tiene acceso vigente en este momento. Consulta con el colegio.',
        };
      }

      await client.query(
        `UPDATE app.guardian_telegram_link_tokens
         SET consumed_at = $2
         WHERE id = $1`,
        [row.id, now]
      );

      const subRes = await client.query(
        `INSERT INTO app.guardian_telegram_subscriptions (
           school_id, guardian_id, chat_id, telegram_username, status, linked_at, revoked_at, revoked_reason, updated_at
         ) VALUES ($1, $2, $3, $4, 'ACTIVE', $5, NULL, NULL, $5)
         ON CONFLICT (school_id, guardian_id) DO UPDATE
           SET chat_id = EXCLUDED.chat_id,
               telegram_username = EXCLUDED.telegram_username,
               status = 'ACTIVE',
               linked_at = EXCLUDED.linked_at,
               revoked_at = NULL,
               revoked_reason = NULL,
               updated_at = EXCLUDED.updated_at
         RETURNING id`,
        [row.school_id, row.guardian_id, chatId, telegramUsername, now]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'TELEGRAM_SUBSCRIPTION_ACTIVATED', 'GUARDIAN_TELEGRAM_SUBSCRIPTION', $3, $4, 'Vinculación privada de Telegram completada con /start', $5, $6)`,
        [
          row.school_id,
          row.account_id,
          subRes.rows[0].id,
          randomUUID(),
          JSON.stringify({ guardianId: row.guardian_id }),
          now,
        ]
      );

      return {
        action: 'LINKED' as const,
        chatId,
        schoolId: String(row.school_id),
        guardianId: String(row.guardian_id),
        text: `Avisos de Puerta activados en ${String(row.school_name)}. Recibirás aquí la notificación cuando tus estudiantes vinculados ingresen por Puerta. Puedes desactivarlo en cualquier momento con /stop o desde tu Portal Familiar.`,
      };
    }, transaction);
  }
}
