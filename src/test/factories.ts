/**
 * Synthetic row factories for tests. All data is invented. They take a Db that is already bound to a user
 * (use `asUser`) or any Db plus an explicit `ownerId`.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Db } from '@/lib/db/types';
import type { Bucket } from '@/lib/types';

export async function makeAccount(
  db: Db,
  o: { name?: string; institution?: 'investec' | 'amex' | 'other'; kind?: 'current' | 'credit_card' | 'savings'; maskLast4?: string | null; ownerId?: string } = {},
): Promise<string> {
  const r = await db.one<{ id: string }>(
    `insert into accounts (name, institution, kind, mask_last4, owner_id)
     values ($1, $2, $3, $4, coalesce($5::uuid, auth.uid())) returning id`,
    [o.name ?? 'Test current', o.institution ?? 'investec', o.kind ?? 'current', o.maskLast4 === undefined ? '1234' : o.maskLast4, o.ownerId ?? null],
  );
  return r.id;
}

export async function makeStatement(
  db: Db,
  accountId: string,
  o: {
    periodStart?: string; periodEnd?: string; opening?: number; closing?: number; computedClosing?: number;
    status?: string; ownerId?: string;
  } = {},
): Promise<string> {
  const r = await db.one<{ id: string }>(
    `insert into statements (account_id, period_start, period_end, opening_balance_pence, closing_balance_pence,
        computed_closing_pence, status, file_sha256, owner_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::uuid, auth.uid())) returning id`,
    [
      accountId, o.periodStart ?? '2026-10-24', o.periodEnd ?? '2026-11-23', o.opening ?? 0, o.closing ?? 0,
      o.computedClosing ?? o.closing ?? 0, o.status ?? 'posted',
      createHash('sha256').update(randomUUID()).digest('hex'), o.ownerId ?? null,
    ],
  );
  return r.id;
}

export async function makeCategory(
  db: Db,
  o: { name?: string; bucket?: Bucket; parentId?: string | null; ownerId?: string } = {},
): Promise<string> {
  const r = await db.one<{ id: string }>(
    `insert into categories (name, bucket, parent_id, owner_id)
     values ($1, $2, $3, coalesce($4::uuid, auth.uid())) returning id`,
    [o.name ?? `Category ${randomUUID().slice(0, 6)}`, o.bucket ?? 'flexible', o.parentId ?? null, o.ownerId ?? null],
  );
  return r.id;
}

export async function makeTransaction(
  db: Db,
  o: {
    statementId: string; accountId: string; amountPence: number; postedOn?: string; description?: string;
    merchant?: string | null; categoryId?: string | null; subcategoryId?: string | null; status?: 'staged' | 'posted';
    isTransfer?: boolean; ownerId?: string;
  },
): Promise<string> {
  const r = await db.one<{ id: string }>(
    `insert into transactions (statement_id, account_id, posted_on, raw_description, merchant, amount_pence,
        category_id, subcategory_id, status, is_transfer, owner_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, coalesce($11::uuid, auth.uid())) returning id`,
    [
      o.statementId, o.accountId, o.postedOn ?? '2026-11-01', o.description ?? 'TEST MERCHANT', o.merchant ?? null,
      o.amountPence, o.categoryId ?? null, o.subcategoryId ?? null, o.status ?? 'posted', o.isTransfer ?? false, o.ownerId ?? null,
    ],
  );
  return r.id;
}
