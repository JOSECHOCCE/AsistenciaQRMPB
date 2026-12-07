import { DependencyUnavailableError } from '../contracts/errors.js';

function configuredOrigin(value: string | undefined, production: boolean): URL | null {
  let url: URL;
  try {
    url = new URL(value?.trim() ?? '');
  } catch {
    return null;
  }
  const host = url.hostname.replace(/\.$/, '');
  const loopback = host === 'localhost' || host.endsWith('.localhost') ||
    /^127(?:\.\d{1,3}){3}$/.test(host) || host === '[::1]';
  const validProtocol = url.protocol === 'https:' || (!production && loopback && url.protocol === 'http:');
  if (!validProtocol || (production && loopback) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    return null;
  }
  return url;
}

export function familyFlyerOrigin(request: Request): string {
  const production = process.env.NODE_ENV === 'production';
  const appUrl = process.env.APP_URL?.trim();
  if (!production && !appUrl) return new URL(request.url).origin;

  const canonical = configuredOrigin(appUrl, production);
  const alternateUrl = production ? process.env.FAMILY_FLYER_QR_ORIGIN?.trim() : undefined;
  const qrOrigin = alternateUrl ? configuredOrigin(alternateUrl, true) : canonical;
  if (!canonical || !qrOrigin) {
    throw new DependencyUnavailableError('Configura el dominio público para los volantes familiares.');
  }
  return qrOrigin.origin;
}

export function redirectFamilyFlyer(request: Request): Response | undefined {
  if (process.env.NODE_ENV !== 'production') return;

  const url = new URL(request.url);
  if (url.searchParams.get('flow') !== 'family') return;

  const alternate = configuredOrigin(process.env.FAMILY_FLYER_QR_ORIGIN, true);
  const host = (request.headers.get('host') ?? url.host).toLowerCase();
  if (!alternate || host !== alternate.host) return;

  const canonical = configuredOrigin(process.env.APP_URL, true);
  if (canonical?.origin === alternate.origin) return;

  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
  if (!canonical) return new Response(null, { status: 503, headers });

  // A Location without a fragment lets the browser carry the family code to the form.
  return new Response(null, {
    status: 302,
    headers: { ...headers, Location: canonical.origin + '/access?flow=family' },
  });
}
