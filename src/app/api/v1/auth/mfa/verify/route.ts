import { authHttp } from '../../../../../../server/auth/auth_http.js';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = authHttp.verifyMfa;
