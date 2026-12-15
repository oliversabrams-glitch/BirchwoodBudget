import 'server-only';
import { NextResponse } from 'next/server';
import { stageUpload } from '@/features/import/api';
import { DuplicateStatementError, ImportError } from '@/features/import/pipeline';
import { getDb, NotAuthenticatedError, NotConfiguredError } from '@/lib/db';

export const runtime = 'nodejs';

/** multipart/form-data: `file` (PDF or CSV) and optional `accountId`. Original files go to private storage only. */
export async function POST(request: Request) {
  try {
    const db = await getDb();
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return NextResponse.json({ ok: false, message: 'Choose a statement file.' }, { status: 400 });
    const accountId = form.get('accountId');
    const { statementId } = await stageUpload(db, {
      fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()),
      accountId: typeof accountId === 'string' && accountId ? accountId : undefined,
    });
    return NextResponse.json({ ok: true, statementId });
  } catch (e) {
    if (e instanceof NotAuthenticatedError) return NextResponse.json({ ok: false, message: 'Not signed in.' }, { status: 401 });
    if (e instanceof NotConfiguredError) return NextResponse.json({ ok: false, message: 'The app is not configured.' }, { status: 503 });
    if (e instanceof DuplicateStatementError) {
      return NextResponse.json({ ok: false, message: e.message, existingStatementId: e.existingStatementId }, { status: 409 });
    }
    if (e instanceof ImportError) return NextResponse.json({ ok: false, message: e.message, code: e.code }, { status: 422 });
    return NextResponse.json({ ok: false, message: 'The upload could not be processed.' }, { status: 500 });
  }
}
