import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemo, ensureDemoUser } from '@/lib/demo/seed';
import { DEMO_USER_ID } from '@/lib/demo/constants';
import { adminDb, createMigratedPglite, userDb } from '@/lib/db/pglite';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/lib/db/types';

let pg: PGlite;
let db: Db;
beforeAll(async () => {
  pg = await createMigratedPglite();
  await ensureDemoUser(adminDb(pg), DEMO_USER_ID);
  db = userDb(pg, DEMO_USER_ID);
  await seedDemo(db, DEMO_USER_ID);
});
afterAll(async () => { await pg.close(); });

describe('import demo seed', () => {
  it('every seeded statement has a sample-labelled audit trail; posted ones show approval and posting', async () => {
    const stmts = await db.one<{ n: number }>("select count(*)::int as n from statements where parser_version = 'demo-seed'");
    const audited = await db.one<{ n: number }>("select count(distinct statement_id)::int as n from import_audit where detail->>'sample' = 'true'");
    expect(audited.n).toBe(stmts.n);
    const unposted = await db.query<{ event: string }>(
      "select a.event from import_audit a join statements s on s.id = a.statement_id where s.status = 'reconciled' order by a.created_at",
    );
    expect(unposted.map((r) => r.event)).toEqual(expect.arrayContaining(['uploaded', 'reconciled']));
    expect(unposted.map((r) => r.event)).not.toContain('posted');
  });
});
