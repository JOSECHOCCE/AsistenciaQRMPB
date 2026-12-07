import { supervisionHttp } from '../../../../../../server/supervision/supervision_runtime.js';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return supervisionHttp.decide(request, (await context.params).id);
}
