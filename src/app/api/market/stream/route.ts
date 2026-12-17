import { handleMarketStreamPost } from '@/lib/market/stream/gateway';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  return handleMarketStreamPost(req);
}
