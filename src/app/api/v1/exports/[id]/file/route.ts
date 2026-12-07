import { supervisionHttp } from '../../../../../../server/supervision/supervision_runtime.js';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return supervisionHttp.file(request, (await context.params).id);
}
