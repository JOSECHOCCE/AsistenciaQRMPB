import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { redirectFamilyFlyer } from '../../server/families/family_flyer_origin.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request): Promise<Response> {
  const redirect = redirectFamilyFlyer(request);
  if (redirect) return redirect;

  return new Response(await readFile(join(process.cwd(), 'public/access/index.html'), 'utf8'), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    },
  });
}
