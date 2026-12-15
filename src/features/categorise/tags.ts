import { camelRow, camelRows } from '@/lib/data/map';
import type { Db } from '@/lib/db/types';

export interface Tag {
  id: string;
  name: string;
  colour: string | null;
  uses: number;
}

const COLOUR = /^#[0-9a-fA-F]{6}$/;

function clean(name: string, colour: string | null | undefined): { name: string; colour: string | null } {
  const n = name.trim();
  if (n === '') throw new Error('Tag name cannot be empty');
  if (colour && !COLOUR.test(colour)) throw new Error('Colour must look like #RRGGBB');
  return { name: n, colour: colour ?? null };
}

export async function listTags(db: Db): Promise<Tag[]> {
  const rows = await db.query(
    `select g.id, g.name, g.colour, count(tt.id)::int as uses
       from tags g left join transaction_tags tt on tt.tag_id = g.id
      group by g.id order by lower(g.name), g.id`,
  );
  return camelRows<Tag>(rows);
}

export async function createTag(db: Db, input: { name: string; colour?: string | null }): Promise<Tag> {
  const v = clean(input.name, input.colour);
  const row = await db.one('insert into tags (name, colour) values ($1, $2) returning id, name, colour', [v.name, v.colour]);
  return { ...camelRow<Omit<Tag, 'uses'>>(row), uses: 0 };
}

export async function updateTag(db: Db, id: string, patch: { name?: string; colour?: string | null }): Promise<void> {
  const cur = await db.maybeOne<{ name: string; colour: string | null }>('select name, colour from tags where id = $1', [id]);
  if (!cur) throw new Error('Tag not found');
  const v = clean(patch.name ?? cur.name, patch.colour !== undefined ? patch.colour : cur.colour);
  await db.query('update tags set name = $2, colour = $3 where id = $1', [id, v.name, v.colour]);
}

/** Deletes the tag and its links to transactions (transactions and categories are untouched). */
export async function deleteTag(db: Db, id: string): Promise<void> {
  await db.tx(async (t) => {
    await t.query('delete from transaction_tags where tag_id = $1', [id]);
    await t.query('delete from tags where id = $1', [id]);
  });
}

/** Idempotent. Tags are independent of categories. */
export async function tagTransaction(db: Db, transactionId: string, tagId: string): Promise<void> {
  await db.query(
    'insert into transaction_tags (transaction_id, tag_id) values ($1, $2) on conflict (transaction_id, tag_id) do nothing',
    [transactionId, tagId],
  );
}

export async function untagTransaction(db: Db, transactionId: string, tagId: string): Promise<void> {
  await db.query('delete from transaction_tags where transaction_id = $1 and tag_id = $2', [transactionId, tagId]);
}

export async function listTagsForTransaction(db: Db, transactionId: string): Promise<Omit<Tag, 'uses'>[]> {
  const rows = await db.query(
    `select g.id, g.name, g.colour from transaction_tags tt join tags g on g.id = tt.tag_id
      where tt.transaction_id = $1 order by lower(g.name)`,
    [transactionId],
  );
  return camelRows(rows);
}
