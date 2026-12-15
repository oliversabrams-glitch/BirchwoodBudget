import type { Db } from '@/lib/db/types';
import type { Bucket } from '@/lib/types';
import { camelRow, camelRows } from './map';

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
  bucket: Bucket;
  sortOrder: number;
  archived: boolean;
}

export interface CategoryNode extends Category {
  children: Category[];
}

const COLS = 'id, name, parent_id, bucket, sort_order, archived';

/** Flat list, parents first. */
export async function listCategories(db: Db, opts: { includeArchived?: boolean } = {}): Promise<Category[]> {
  const rows = await db.query(
    `select ${COLS} from categories ${opts.includeArchived ? '' : 'where not archived'}
     order by (parent_id is not null), sort_order, name`,
  );
  return camelRows<Category>(rows);
}

/** Two-level tree: top-level categories (with bucket) each holding their sub-categories. */
export async function listCategoryTree(db: Db, opts: { includeArchived?: boolean } = {}): Promise<CategoryNode[]> {
  const all = await listCategories(db, opts);
  const tops: CategoryNode[] = all.filter((c) => c.parentId === null).map((c) => ({ ...c, children: [] }));
  const byId = new Map(tops.map((t) => [t.id, t]));
  for (const c of all) {
    if (c.parentId !== null) byId.get(c.parentId)?.children.push(c);
  }
  return tops;
}

export interface CreateCategoryInput {
  name: string;
  /** Required for a top-level category; a sub-category inherits its parent's bucket when omitted. */
  bucket?: Bucket;
  parentId?: string | null;
  sortOrder?: number;
}

/** The database enforces the two-level limit; this surfaces its error unchanged. */
export async function createCategory(db: Db, input: CreateCategoryInput): Promise<Category> {
  let bucket = input.bucket;
  if (input.parentId && !bucket) {
    const parent = await db.maybeOne<{ bucket: Bucket }>('select bucket from categories where id = $1', [input.parentId]);
    if (!parent) throw new Error('Parent category not found');
    bucket = parent.bucket;
  }
  if (!bucket) throw new Error('bucket is required for a top-level category');
  const row = await db.one(
    `insert into categories (name, parent_id, bucket, sort_order) values ($1, $2, $3, $4) returning ${COLS}`,
    [input.name.trim(), input.parentId ?? null, bucket, input.sortOrder ?? 0],
  );
  return camelRow<Category>(row);
}
