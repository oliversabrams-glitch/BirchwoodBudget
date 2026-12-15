import { NextResponse, type NextRequest } from 'next/server';
import { transactionsToCsv } from '@/features/query/csv';
import { parseQueryParams } from '@/features/query/params';
import { listTags, runQuery } from '@/features/query/repo';
import { getDb } from '@/lib/db';
import { getCycleStartDay } from '@/lib/data/cycle';

/** CSV export of the Query screen's current filter (same URL params as /query). Every matching row, not one page. */
export async function GET(req: NextRequest) {
  const db = await getDb();
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const parsed = parseQueryParams(sp, await getCycleStartDay(db));
  const [{ rows }, tags] = await Promise.all([runQuery(db, { filter: parsed.filter, txIds: parsed.txIds }), listTags(db)]);
  const csv = transactionsToCsv(rows, new Map(tags.map((t) => [t.id, t.name])));
  return new NextResponse(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="birchwood-query.csv"',
      'cache-control': 'no-store',
    },
  });
}
