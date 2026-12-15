/**
 * Server-side verification: the heart of "no speculation" (binding rule 2).
 * A cited figure is accepted only when it equals the sum of its cited ledger rows, or equals a figure a tool returned
 * in THIS conversation with the cited rows inside that tool's rows. Anything else is flagged "unverified".
 */
import { queryHref } from '@/features/query/href';
import type { Db } from '@/lib/db/types';
import { parsePence, type Pence } from '@/lib/money';
import { readOnly } from './readonly';
import type { CitedFigure, Fact, VerifiedFigure } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Everything the tools have returned so far in one conversation. */
export class FactBook {
  readonly facts: Fact[] = [];
  /** Every transaction id any tool has shown the model. The model may only cite these. */
  readonly seenIds = new Set<string>();

  add(f: Fact): void {
    this.facts.push(f);
    for (const id of f.transactionIds) this.seenIds.add(id);
  }

  see(ids: Iterable<string>): void {
    for (const id of ids) this.seenIds.add(id);
  }
}

const abs = (n: Pence) => Math.abs(n);

function unverified(f: CitedFigure, reason: string): VerifiedFigure {
  const ids = f.transactionIds.filter((i) => UUID.test(i));
  return { ...f, verified: false, basis: null, reason, href: ids.length ? queryHref({ tx: ids }) : '/query' };
}

export async function verifyFigures(db: Db, cited: CitedFigure[], book: FactBook): Promise<VerifiedFigure[]> {
  const out: VerifiedFigure[] = [];
  for (const f of cited) {
    if (!Number.isSafeInteger(f.pence)) {
      out.push(unverified(f, 'The amount is not a whole number of pence.'));
      continue;
    }
    const ids = f.transactionIds;
    const distinct = new Set(ids);
    if (distinct.size !== ids.length) {
      out.push(unverified(f, 'The same row is cited twice.'));
      continue;
    }
    if (ids.some((i) => !UUID.test(i))) {
      out.push(unverified(f, 'A cited source is not a ledger row.'));
      continue;
    }
    const unseen = ids.filter((i) => !book.seenIds.has(i));
    if (unseen.length) {
      out.push(unverified(f, 'A cited row was not returned by any lookup in this conversation.'));
      continue;
    }

    // 1. The figure is the sum of its cited rows (ledger read, read-only).
    if (ids.length > 0) {
      const sum = await readOnly(db, async (t) => {
        const r = await t.one<{ s: number; n: number }>(
          `select coalesce(sum(amount_pence), 0)::bigint as s, count(*)::int as n
             from transactions where id = any($1::uuid[]) and status = 'posted'`,
          [ids],
        );
        return { s: Number(r.s), n: Number(r.n) };
      });
      if (sum.n !== ids.length) {
        out.push(unverified(f, 'A cited row is not in the posted ledger.'));
        continue;
      }
      if (abs(sum.s) === abs(f.pence)) {
        out.push({ ...f, verified: true, basis: 'sum_of_rows', reason: null, href: queryHref({ tx: ids }) });
        continue;
      }
    }

    // 2. The figure is one a tool returned (an aggregate), and the cited rows belong to it.
    const match = book.facts.find((k) => abs(k.pence) === abs(f.pence) && ids.every((i) => k.transactionIds.includes(i)));
    if (match) {
      const href = match.href ?? (ids.length ? queryHref({ tx: ids }) : '/query');
      out.push({ ...f, verified: true, basis: 'tool_result', reason: null, href });
      continue;
    }

    out.push(unverified(f, ids.length
      ? 'The cited rows do not add up to this amount.'
      : 'No source rows were cited and no lookup returned this amount.'));
  }
  return out;
}

const AMOUNT = /£\s?\d[\d,]*(?:\.\d{1,2})?/g;

/** Pound amounts written in `text` that no VERIFIED figure accounts for. */
export function findUnbackedAmounts(text: string, figures: VerifiedFigure[]): string[] {
  const backed = new Set(figures.filter((f) => f.verified).map((f) => abs(f.pence)));
  const bad: string[] = [];
  for (const m of text.match(AMOUNT) ?? []) {
    const raw = m.replace(/\s/g, '');
    let pence: Pence | null = null;
    try {
      pence = parsePence(/\.\d$/.test(raw) ? `${raw}0` : raw);
    } catch {
      pence = null;
    }
    // "£79" may be a rounded display of a verified figure only when it is whole pounds: no rounding is accepted.
    if (pence === null || !backed.has(pence)) bad.push(m);
  }
  return bad;
}
