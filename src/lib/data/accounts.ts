import type { Db } from '@/lib/db/types';
import { camelRow, camelRows } from './map';

export type Institution = 'investec' | 'amex' | 'other';
export type AccountKind = 'current' | 'credit_card' | 'savings';

/** Only the last 4 digits of an account/card number are ever held (binding rule 5). */
export interface Account {
  id: string;
  name: string;
  institution: Institution;
  kind: AccountKind;
  maskLast4: string | null;
  currency: string;
  archived: boolean;
  createdAt: string;
}

const COLS = 'id, name, institution, kind, mask_last4, currency, archived, created_at';

export async function listAccounts(db: Db, opts: { includeArchived?: boolean } = {}): Promise<Account[]> {
  const rows = await db.query(
    `select ${COLS} from accounts ${opts.includeArchived ? '' : 'where not archived'} order by created_at, name`,
  );
  return camelRows<Account>(rows);
}

export async function getAccount(db: Db, id: string): Promise<Account | null> {
  const row = await db.maybeOne(`select ${COLS} from accounts where id = $1`, [id]);
  return row ? camelRow<Account>(row) : null;
}

export interface CreateAccountInput {
  name: string;
  institution: Institution;
  kind: AccountKind;
  /** Exactly 4 digits, or null/omitted when unknown. A longer number is rejected, never truncated. */
  maskLast4?: string | null;
  currency?: string;
}

export async function createAccount(db: Db, input: CreateAccountInput): Promise<Account> {
  const mask = input.maskLast4 ?? null;
  if (mask !== null && !/^[0-9]{4}$/.test(mask)) {
    throw new Error('maskLast4 must be exactly the last 4 digits (full account numbers are never stored)');
  }
  if (!input.name.trim()) throw new Error('Account name is required');
  const row = await db.one(
    `insert into accounts (name, institution, kind, mask_last4, currency)
     values ($1, $2, $3, $4, $5) returning ${COLS}`,
    [input.name.trim(), input.institution, input.kind, mask, input.currency ?? 'GBP'],
  );
  return camelRow<Account>(row);
}

/** Display label with masked number, e.g. "Investec current ••1234". Unknown number is stated, not hidden. */
export function accountLabel(a: Pick<Account, 'name' | 'maskLast4'>): string {
  return a.maskLast4 ? `${a.name} ••${a.maskLast4}` : `${a.name} (number unknown)`;
}
