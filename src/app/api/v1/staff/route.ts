import { staffHttp } from '../../../../server/auth/staff_http.js';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  return staffHttp.list(request);
}
