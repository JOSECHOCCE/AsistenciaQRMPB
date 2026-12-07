import { telegramPortalHttp } from '../../../../../server/families/telegram_portal_http.js';

export const runtime = 'nodejs';
export const GET = telegramPortalHttp.getStatus;
export const POST = telegramPortalHttp.issueLink;
export const DELETE = telegramPortalHttp.revoke;
