import type { Db } from '@/lib/db/types';

/**
 * Demo seed extension for the Import lane (SAMPLE DATA ONLY, binding rule 10).
 * Gives every seeded statement a short import audit trail so the screen's history is not empty. The trail is labelled
 * as sample in its detail. No file is stored for seeded statements (they are synthetic).
 */
export async function seed(db: Db, userId: string): Promise<void> {
  await db.query(
    `insert into import_audit (owner_id, statement_id, event, detail, created_at)
     select $1::uuid, s.id, e.event, jsonb_build_object('sample', true, 'note', 'Sample data (demo seed)'),
            coalesce(s.posted_at, s.created_at) + e.offset_s * interval '1 second'
       from statements s
       cross join (values ('uploaded', 0), ('parsed', 1), ('reconciled', 2)) as e(event, offset_s)
      where s.parser_version = 'demo-seed' and s.owner_id = $1::uuid`,
    [userId],
  );
  await db.query(
    `insert into import_audit (owner_id, statement_id, event, detail, created_at)
     select $1::uuid, s.id, e.event, jsonb_build_object('sample', true, 'note', 'Sample data (demo seed)'),
            s.posted_at + e.offset_s * interval '1 second'
       from statements s
       cross join (values ('approved', 3), ('posted', 4)) as e(event, offset_s)
      where s.parser_version = 'demo-seed' and s.owner_id = $1::uuid and s.status = 'posted'`,
    [userId],
  );
}
