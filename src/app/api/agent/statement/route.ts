import { NextResponse, type NextRequest } from 'next/server';
import { handStatementToAgent } from '@/features/agent/api';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** POST multipart (file). Stages the statement through the import pipeline; never approves or posts. */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'Attach a file.' }, { status: 400 });
  const db = await getDb();
  const result = await handStatementToAgent(db, { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  return NextResponse.json(result, { headers: { 'cache-control': 'no-store' } });
}
