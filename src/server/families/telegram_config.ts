import { z } from 'zod';
import { DependencyUnavailableError } from '../contracts/errors.js';

export const DEFAULT_TELEGRAM_BOT_USERNAME = 'asitenciaqr_colegio_bot';
export const TELEGRAM_LINK_TOKEN_TTL_SECONDS = 900;

const BotUsernameSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/^@/, ''))
  .refine(
    (v) => /^[a-zA-Z0-9_]{5,32}$/.test(v) && /bot$/i.test(v),
    'Username de bot Telegram inválido (debe terminar en bot).'
  );

const BotTokenSchema = z
  .string()
  .trim()
  .regex(/^\d+:[A-Za-z0-9_-]{20,}$/, 'Token de bot Telegram inválido.');

export interface TelegramWorkerConfig {
  botUsername: string;
  botToken: string;
  apiBaseUrl: string;
  deliveryEnabledFrom: Date;
}

export function isTelegramNotificationsEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.TELEGRAM_NOTIFICATIONS_ENABLED === 'true';
}

export function readTelegramBotPublicUsername(
  env: Record<string, string | undefined> = process.env
): string {
  const raw = env.TELEGRAM_BOT_USERNAME?.trim() || DEFAULT_TELEGRAM_BOT_USERNAME;
  const parsed = BotUsernameSchema.safeParse(raw);
  if (!parsed.success) {
    throw new DependencyUnavailableError('La configuración pública del bot Telegram no es válida.');
  }
  return parsed.data;
}

export function buildTelegramStartDeepLink(botUsername: string, rawToken: string): string {
  const cleanBot = BotUsernameSchema.parse(botUsername);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(rawToken)) {
    throw new Error('Token de enlace Telegram fuera de formato.');
  }
  return `https://t.me/${cleanBot}?start=${rawToken}`;
}

export function readTelegramWorkerConfig(
  env: Record<string, string | undefined> = process.env
): TelegramWorkerConfig | undefined {
  if (!env.TELEGRAM_NOTIFICATIONS_ENABLED || env.TELEGRAM_NOTIFICATIONS_ENABLED === 'false') {
    return undefined;
  }
  try {
    if (env.TELEGRAM_NOTIFICATIONS_ENABLED !== 'true') throw new Error();
    const botUsername = readTelegramBotPublicUsername(env);
    const botToken = BotTokenSchema.parse(env.TELEGRAM_BOT_TOKEN || '');

    const rawFrom = env.TELEGRAM_DELIVERY_ENABLED_FROM?.trim() || '';
    if (!rawFrom || !/(Z|[+-]\d{2}:\d{2})$/i.test(rawFrom)) throw new Error();
    const deliveryEnabledFrom = new Date(rawFrom);
    if (Number.isNaN(deliveryEnabledFrom.getTime())) throw new Error();

    const rawBaseUrl = env.TELEGRAM_API_BASE_URL?.trim() || 'https://api.telegram.org';
    const parsedUrl = new URL(rawBaseUrl);
    if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
      throw new Error();
    }
    const isLoopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsedUrl.hostname);
    if (
      parsedUrl.protocol !== 'https:' &&
      !(parsedUrl.protocol === 'http:' && isLoopback && env.NODE_ENV !== 'production')
    ) {
      throw new Error();
    }

    return {
      botUsername,
      botToken,
      apiBaseUrl: parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, ''),
      deliveryEnabledFrom,
    };
  } catch {
    throw new DependencyUnavailableError('La configuración de notificaciones Telegram no es válida.');
  }
}
