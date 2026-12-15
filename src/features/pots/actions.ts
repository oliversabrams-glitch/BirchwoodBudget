'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { cycleOf, parseIso, todayIso } from '@/lib/cycles';
import { getCycleStartDay } from '@/lib/data/cycle';
import { getDb } from '@/lib/db';
import { MoneyParseError, parsePence } from '@/lib/money';
import { planCycleAroundWarning } from './api';
import { addContribution, archiveItem, archivePot, createItem, createPot } from './repo';

class FormError extends Error {}

function text(fd: FormData, key: string, label: string): string {
  const v = fd.get(key);
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) throw new FormError(`${label} is required`);
  if (t.length > 80) throw new FormError(`${label} is too long`);
  return t;
}
function money(fd: FormData, key: string, label: string, opts: { allowZero?: boolean } = {}): number {
  const v = fd.get(key);
  try {
    const p = parsePence(typeof v === 'string' ? v : '');
    if (p < 0 || (p === 0 && !opts.allowZero)) throw new FormError(`${label} must be more than £0`);
    return p;
  } catch (e) {
    if (e instanceof MoneyParseError) throw new FormError(`${label}: enter an amount like 450 or 450.00`);
    throw e;
  }
}
function date(fd: FormData, key: string, label: string): string {
  const v = fd.get(key);
  try {
    const s = typeof v === 'string' ? v : '';
    parseIso(s);
    return s;
  } catch {
    throw new FormError(`${label}: choose a valid date`);
  }
}

async function run(fn: () => Promise<void>): Promise<void> {
  let failure: string | null = null;
  try {
    await fn();
  } catch (e) {
    if (e instanceof FormError) failure = e.message;
    else throw e;
  }
  revalidatePath('/pots');
  revalidatePath('/');
  if (failure) redirect(`/pots?error=${encodeURIComponent(failure)}`);
}

export async function addPotAction(fd: FormData): Promise<void> {
  await run(async () => {
    const name = text(fd, 'name', 'Name');
    const targetPence = money(fd, 'target', 'Target');
    const dueOn = date(fd, 'dueOn', 'Due date');
    const opening = String(fd.get('saved') ?? '').trim() === '' ? 0 : money(fd, 'saved', 'Saved so far', { allowZero: true });
    await createPot(await getDb(), { name, targetPence, dueOn, openingPence: opening });
  });
}

export async function addOneOffAction(fd: FormData): Promise<void> {
  await run(async () => {
    await createItem(await getDb(), { name: text(fd, 'name', 'Name'), amountPence: money(fd, 'amount', 'Amount'), dueOn: date(fd, 'dueOn', 'Due date') });
  });
}

export async function addContributionAction(fd: FormData): Promise<void> {
  await run(async () => {
    const db = await getDb();
    const potId = text(fd, 'potId', 'Pot');
    const amount = money(fd, 'amount', 'Amount');
    const cycleId = cycleOf(todayIso(), await getCycleStartDay(db)).id;
    await addContribution(db, potId, cycleId, amount);
  });
}

export async function archivePotAction(fd: FormData): Promise<void> {
  await run(async () => { await archivePot(await getDb(), text(fd, 'id', 'Pot')); });
}

export async function archiveOneOffAction(fd: FormData): Promise<void> {
  await run(async () => { await archiveItem(await getDb(), text(fd, 'id', 'One-off')); });
}

export async function planAction(fd: FormData): Promise<void> {
  await run(async () => {
    await planCycleAroundWarning(await getDb(), text(fd, 'oneOffId', 'One-off'), text(fd, 'cycleId', 'Cycle'));
  });
}
