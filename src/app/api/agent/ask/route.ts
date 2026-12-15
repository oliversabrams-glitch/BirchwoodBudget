import { NextResponse, type NextRequest } from 'next/server';
import { askAgent } from '@/features/agent/api';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** POST { question } -> AskResult. Read-only; not-configured makes no API call. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { question?: unknown } | null;
  if (!body || typeof body.question !== 'string') return NextResponse.json({ error: 'Send { "question": "..." }' }, { status: 400 });
  const db = await getDb();
  return NextResponse.json(await askAgent(db, body.question), { headers: { 'cache-control': 'no-store' } });
}
