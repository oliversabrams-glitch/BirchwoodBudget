/** "Needs you": what deserves attention now, drawn from the ledger and the pending proposals. Read-only. */
import { getCycleView } from '@/features/budget/service';
import { getOneOffWarnings } from '@/features/pots/api';
import { queryHref } from '@/features/query/href';
import { listSubscriptions } from '@/features/subscriptions/repo';
import { addCycles, cycleOf, todayIso } from '@/lib/cycles';
import { getCycleStartDay } from '@/lib/data/cycle';
import type { Db } from '@/lib/db/types';
import { formatGBP } from '@/lib/money';
import { NotImplemented } from '@/lib/types';
import { listPendingProposals, type ProposalView } from './proposals';
import { readOnly } from './readonly';

export type NeedKind = 'one_off' | 'over_budget' | 'subscription' | 'proposal';

export interface NeedItem {
  key: string;
  kind: NeedKind;
  tone: 'bad' | 'warn' | 'ok';
  text: string;
  href: string;
  actionLabel: string;
  proposal?: ProposalView;
}

async function orEmpty<T>(p: Promise<T[]>): Promise<T[]> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof NotImplemented) return [];
    throw e;
  }
}

export async function loadNeedsYou(db: Db, today = todayIso()): Promise<NeedItem[]> {
  const items: NeedItem[] = [];

  const warnings = await orEmpty(readOnly(db, (t) => getOneOffWarnings(t, today)));
  for (const w of warnings) {
    if (w.covered || w.planned) continue;
    items.push({
      key: `oneoff:${w.oneOffId}:${w.cycleId}`, kind: 'one_off', tone: 'bad',
      text: `${formatGBP(w.amountPence)} ${w.name} due ${w.dueOn}, not covered`, href: '/pots', actionLabel: 'View one-offs',
    });
  }

  // The open cycle, and the cycle that has just closed (its overspend is still news until the next one closes).
  const startDay = await getCycleStartDay(db);
  const current = cycleOf(today, startDay).id;
  for (const cycleId of [current, addCycles(current, -1)]) {
    try {
      const view = await readOnly(db, (t) => getCycleView(t, cycleId, today));
      for (const l of view.tables.flatMap((t) => t.lines)) {
        if (l.budgetPence !== null && l.actualPence > l.budgetPence) {
          const over = formatGBP(l.actualPence - l.budgetPence);
          items.push({
            key: `over:${l.categoryId}:${cycleId}`, kind: 'over_budget', tone: 'bad',
            text: cycleId === current ? `${l.name} is ${over} over budget` : `${l.name} was ${over} over budget in ${view.cycle.name}`,
            href: queryHref({ category: l.categoryId, from: view.cycle.start, to: view.cycle.end }), actionLabel: 'See the spending',
          });
        }
      }
    } catch (e) {
      if (!(e instanceof NotImplemented)) throw e;
    }
  }

  const subs = await orEmpty(readOnly(db, (t) => listSubscriptions(t)));
  for (const s of subs) {
    for (const f of s.flags) {
      const text = f.kind === 'price_rise' ? `${s.merchant} went up from ${formatGBP(f.fromPence)} to ${formatGBP(f.toPence)}`
        : f.kind === 'duplicate' ? (f.reason === 'two_accounts' ? `${s.merchant} is charged on two accounts` : `${s.merchant} charged twice this cycle`)
        : f.kind === 'new' ? `${s.merchant} looks like a new subscription`
        : `${s.merchant} charged again after you asked to cancel`;
      items.push({ key: `sub:${s.id}:${f.kind}`, kind: 'subscription', tone: 'warn', text, href: '/subscriptions', actionLabel: 'View subscriptions' });
    }
  }

  for (const p of await readOnly(db, (t) => listPendingProposals(t))) {
    items.push({ key: `proposal:${p.id}`, kind: 'proposal', tone: 'ok', text: p.summary, href: p.evidenceHref ?? '/categories', actionLabel: 'See the evidence', proposal: p });
  }
  return items;
}
