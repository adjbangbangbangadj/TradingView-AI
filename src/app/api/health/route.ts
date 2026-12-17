import { isLocalMcpEnabled } from '@/lib/mcp/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(
    {
      ok: true,
      mode: process.env.DESKTOP_HOST === '1' ? 'desktop' : 'web',
      localMcpEnabled: isLocalMcpEnabled(),
      timestamp: Date.now(),
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}
