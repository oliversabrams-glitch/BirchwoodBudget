import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';

let root: TestDb;
let alice: Db;
let bob: Db;
let aliceId: string;

beforeAll(async () => {
  root = await createTestDb();
  aliceId = await createUser(root);
  alice = asUser(root, aliceId);
  bob = asUser(root, await createUser(root));
});

const insertAsk = (d: Db) => d.one<{ id: string }>("insert into agent_asks (question, outcome) values ('q', 'answered') returning id");
const insertRecap = (d: Db) => d.one<{ id: string }>("insert into agent_recaps (cycle_id, prose, source) values ('2026-11', 'p', 'template') returning id");

describe.each([
  ['agent_asks', insertAsk],
  ['agent_recaps', insertRecap],
] as const)('%s is owner-only', (table, insert) => {
  it('another user sees none of it and cannot change it', async () => {
    const row = await insert(alice);
    expect(await alice.query(`select id from ${table}`)).toHaveLength(1);
    expect(await bob.query(`select id from ${table}`)).toEqual([]);
    expect(await bob.query(`update ${table} set created_at = now() where id = $1 returning id`, [row.id])).toEqual([]);
    expect(await bob.query(`delete from ${table} where id = $1 returning id`, [row.id])).toEqual([]);
    expect(await alice.query(`select id from ${table}`)).toHaveLength(1);
  });

  it('a user cannot write a row owned by someone else', async () => {
    const cols = table === 'agent_asks' ? "(owner_id, question, outcome) values ($1, 'q', 'answered')" : "(owner_id, cycle_id, prose, source) values ($1, '2026-11', 'p', 'template')";
    await expect(bob.query(`insert into ${table} ${cols}`, [aliceId])).rejects.toThrow(/row-level security/i);
  });
});
