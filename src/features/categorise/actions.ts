'use server';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import type { Bucket } from '@/lib/types';
import { addCategory, archiveCategory, ensureDefaults, moveCategory, updateCategory } from './categories-repo';
import type { MatchType, RuleField } from './matcher';
import { createRule, moveRule, setRuleActive, updateRule } from './rules-repo';
import { createTag, deleteTag, updateTag } from './tags';

export interface ActionResult {
  error: string | null;
}

async function run(fn: (db: Awaited<ReturnType<typeof getDb>>) => Promise<void>): Promise<ActionResult> {
  try {
    await fn(await getDb());
    revalidatePath('/categories');
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Something went wrong' };
  }
}

export async function addCategoryAction(input: { name: string; bucket?: Bucket; parentId?: string | null }): Promise<ActionResult> {
  return run(async (db) => { await addCategory(db, input); });
}

export async function updateCategoryAction(id: string, patch: { name?: string; bucket?: Bucket }): Promise<ActionResult> {
  return run(async (db) => { await updateCategory(db, id, patch); });
}

export async function archiveCategoryAction(id: string, archived: boolean): Promise<ActionResult> {
  return run((db) => archiveCategory(db, id, archived));
}

export async function moveCategoryAction(id: string, direction: 'up' | 'down'): Promise<ActionResult> {
  return run((db) => moveCategory(db, id, direction));
}

export async function addRuleAction(input: { pattern: string; matchType: MatchType; field: RuleField; categoryId: string; subcategoryId: string | null }): Promise<ActionResult> {
  return run(async (db) => { await createRule(db, { ...input, source: 'learned' }); });
}

export async function updateRuleAction(id: string, patch: { pattern?: string; matchType?: MatchType; field?: RuleField; categoryId?: string; subcategoryId?: string | null }): Promise<ActionResult> {
  return run(async (db) => { await updateRule(db, id, patch); });
}

export async function setRuleActiveAction(id: string, active: boolean): Promise<ActionResult> {
  return run((db) => setRuleActive(db, id, active));
}

export async function moveRuleAction(id: string, direction: 'up' | 'down'): Promise<ActionResult> {
  return run((db) => moveRule(db, id, direction));
}

export async function addTagAction(input: { name: string; colour: string | null }): Promise<ActionResult> {
  return run(async (db) => { await createTag(db, input); });
}

export async function updateTagAction(id: string, patch: { name?: string; colour?: string | null }): Promise<ActionResult> {
  return run((db) => updateTag(db, id, patch));
}

export async function deleteTagAction(id: string): Promise<ActionResult> {
  return run((db) => deleteTag(db, id));
}

/** Form action for a new account: creates the default categories and seed rules (idempotent; no-op if any exist). */
export async function createDefaultsFormAction(): Promise<void> {
  await ensureDefaults(await getDb());
  revalidatePath('/categories');
}
