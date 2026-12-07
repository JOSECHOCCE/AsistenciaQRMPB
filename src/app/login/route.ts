import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request): Promise<Response> {
  if (process.env.NODE_ENV === 'development' && request?.headers.get('host')) {
    try {
      const canonical = new URL(process.env.APP_URL || 'http://localhost:3000');
      const incoming = new URL('http://' + request.headers.get('host'));
      if (canonical.protocol === 'http:' && canonical.hostname === 'localhost' &&
          ['127.0.0.1', '[::1]'].includes(incoming.hostname) && incoming.port === canonical.port) {
        return Response.redirect(new URL('/login', canonical.origin), 307);
      }
    } catch { /* Invalid configuration cannot create a trusted redirect. */ }
  }
  return new Response(await readFile(join(process.cwd(), 'public/login/index.html'), 'utf8'), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' },
  });
}
