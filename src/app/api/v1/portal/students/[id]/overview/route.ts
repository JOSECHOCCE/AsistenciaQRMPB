import { portalHttp } from '../../../../../../../server/families/family_portal_http.js';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return portalHttp.overview(request, (await context.params).id);
}
