'use server';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import { requestCancel, setSubscriptionIgnored } from './repo';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Cancel this": records that the USER is cancelling and prepares steps and a draft message. It cancels nothing
 * itself and contacts nobody (binding rule 7).
 */
export async function cancelSubscription(formData: FormData): Promise<void> {
  const id = formData.get('id');
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('Missing subscription');
  const db = await getDb();
  await requestCancel(db, id);
  revalidatePath('/subscriptions');
  revalidatePath('/insights');
}

function idOf(formData: FormData): string {
  const id = formData.get('id');
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('Missing subscription');
  return id;
}

/** "Ignore": this recurring charge is not a subscription (e.g. a mortgage). Reversible. */
export async function ignoreSubscription(formData: FormData): Promise<void> {
  await setSubscriptionIgnored(await getDb(), idOf(formData), true);
  revalidatePath('/subscriptions');
  revalidatePath('/insights');
}

export async function restoreSubscription(formData: FormData): Promise<void> {
  await setSubscriptionIgnored(await getDb(), idOf(formData), false);
  revalidatePath('/subscriptions');
  revalidatePath('/insights');
}
