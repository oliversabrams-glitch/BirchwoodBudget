/** Repository for pots, pot contributions, pot-less one-offs and cycle plans. Parameterised SQL only. */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { CycleId, IsoDate } from '@/lib/types';

export interface PotRow {
  id: string; name: string; targetPence: Pence; dueOn: IsoDate; openingPence: Pence; categoryId: string | null;
}
export interface ContributionRow { potId: string; cycleId: CycleId; amountPence: Pence }
export interface ItemRow { id: string; name: string; amountPence: Pence; dueOn: IsoDate }

export async function listPots(db: Db): Promise<PotRow[]> {
  return db.query<PotRow>(
    `select id, name, target_pence as "targetPence", due_on as "dueOn", saved_pence_opening as "openingPence", category_id as "categoryId"
       from pots where not archived order by due_on, name`,
  );
}

export async function listContributions(db: Db): Promise<ContributionRow[]> {
  return db.query<ContributionRow>(
    `select c.pot_id as "potId", c.cycle_id as "cycleId", c.amount_pence as "amountPence"
       from pot_contributions c join pots p on p.id = c.pot_id where not p.archived`,
  );
}

export async function listItems(db: Db): Promise<ItemRow[]> {
  return db.query<ItemRow>(
    `select id, name, amount_pence as "amountPence", due_on as "dueOn" from oneoff_items where not archived order by due_on, name`,
  );
}

export async function createPot(db: Db, p: { name: string; targetPence: Pence; dueOn: IsoDate; openingPence?: Pence; categoryId?: string | null }): Promise<string> {
  const r = await db.one<{ id: string }>(
    `insert into pots (name, target_pence, due_on, saved_pence_opening, category_id) values ($1, $2, $3, $4, $5) returning id`,
    [p.name, p.targetPence, p.dueOn, p.openingPence ?? 0, p.categoryId ?? null],
  );
  return r.id;
}

export async function updatePot(db: Db, id: string, p: { name: string; targetPence: Pence; dueOn: IsoDate; categoryId?: string | null }): Promise<void> {
  await db.query(`update pots set name = $2, target_pence = $3, due_on = $4, category_id = $5 where id = $1`, [id, p.name, p.targetPence, p.dueOn, p.categoryId ?? null]);
}

export async function archivePot(db: Db, id: string): Promise<void> {
  await db.query(`update pots set archived = true where id = $1`, [id]);
}

export async function addContribution(db: Db, potId: string, cycleId: CycleId, amountPence: Pence, transactionId: string | null = null): Promise<void> {
  await db.query(`insert into pot_contributions (pot_id, cycle_id, amount_pence, transaction_id) values ($1, $2, $3, $4)`, [potId, cycleId, amountPence, transactionId]);
}

export async function createItem(db: Db, i: { name: string; amountPence: Pence; dueOn: IsoDate }): Promise<string> {
  const r = await db.one<{ id: string }>(`insert into oneoff_items (name, amount_pence, due_on) values ($1, $2, $3) returning id`, [i.name, i.amountPence, i.dueOn]);
  return r.id;
}

export async function archiveItem(db: Db, id: string): Promise<void> {
  await db.query(`update oneoff_items set archived = true where id = $1`, [id]);
}

/** Plan rows as `${oneOffId}|${cycleId}`. */
export async function listPlanKeys(db: Db): Promise<Set<string>> {
  const rows = await db.query<{ oneOffId: string; cycleId: CycleId }>(
    `select coalesce(pot_id, item_id) as "oneOffId", cycle_id as "cycleId" from oneoff_plans`,
  );
  return new Set(rows.map((r) => `${r.oneOffId}|${r.cycleId}`));
}
