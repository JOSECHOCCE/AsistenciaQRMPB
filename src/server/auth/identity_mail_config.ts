import { z } from 'zod';
import { isIP } from 'node:net';
import { DependencyUnavailableError } from '../contracts/errors.js';

export interface IdentityMailConfig {
  origin: string;
  key: Buffer;
  host: string;
  port: number;
  tlsMode: 'implicit' | 'starttls' | 'local';
  from: string;
  user?: string;
  password?: string;
}
const loopback = (host: string) => ['127.0.0.1','localhost','::1','[::1]'].includes(host);
export function readIdentityMailConfig(env: Record<string, string | undefined> = process.env): IdentityMailConfig | undefined {
  if (!env.IDENTITY_MAIL_ENABLED || env.IDENTITY_MAIL_ENABLED === 'false') return undefined;
  try {
    if (env.IDENTITY_MAIL_ENABLED !== 'true') throw new Error();
    const url = new URL(env.APP_URL || '');
    const host = (env.SMTP_HOST || '').replace(/^\[::1\]$/,'::1'), tlsMode = env.SMTP_TLS_MODE || 'starttls';
    const portString = env.SMTP_PORT || (tlsMode === 'implicit' ? '465' : '587');
    const keyText = env.IDENTITY_MAIL_KEY || '';
    if (!/^[A-Za-z0-9+/]{43}=$/.test(keyText)) throw new Error();
    const key = Buffer.from(keyText, 'base64');
    if (key.length !== 32 || key.toString('base64') !== keyText) throw new Error();
    if (!host || /[\s/@?#]/.test(host) || !/^\d+$/.test(portString)) throw new Error();
    if (!isIP(host) && !/^(?=.{1,253}$)[a-z\d](?:[a-z\d.-]*[a-z\d])?$/i.test(host)) throw new Error();
    const port = Number(portString);
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !['implicit','starttls','local'].includes(tlsMode)) throw new Error();
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url.hostname) && env.NODE_ENV !== 'production')) throw new Error();
    if (tlsMode === 'local' && (env.NODE_ENV === 'production' || !loopback(host))) throw new Error();
    const from = z.string().email().max(254).parse(env.SMTP_FROM);
    if (/[\r\n]/.test(from) || Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) throw new Error();
    return { origin: url.origin, key, host, port, tlsMode: tlsMode as IdentityMailConfig['tlsMode'], from, user: env.SMTP_USER || undefined, password: env.SMTP_PASSWORD || undefined };
  } catch { throw new DependencyUnavailableError('La configuración de correo de identidad no es válida.'); }
}
