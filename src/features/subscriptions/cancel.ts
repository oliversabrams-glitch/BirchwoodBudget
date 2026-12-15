/**
 * Cancellation help. The app never cancels anything and never knows a merchant's cancellation URL, phone number
 * or contract terms (binding rules 2 and 7), so the steps are generic and say so; the draft message is a template
 * filled only from the user's own ledger data. Anything not in the data is a visible placeholder.
 */
import { formatGBP, type Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';

export interface CancelInput {
  merchant: string;
  accountName: string | null;
  accountLast4: string | null;
  lastChargeOn: IsoDate | null;
  lastAmountPence: Pence | null;
}

export interface CancelPlan {
  steps: string[];
  draft: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function longDate(d: IsoDate): string {
  return `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
}

export function buildCancelPlan(i: CancelInput): CancelPlan {
  const m = i.merchant;
  const steps = [
    `Find the cancel option in your ${m} account. Sign in yourself: Birch never signs in to ${m} or to your bank.`,
    `If you cannot find it, contact ${m} using the details in your own account or on your latest receipt. Birch does not know ${m}'s cancellation address, phone number or notice terms, so check them there.`,
    'If they need it in writing, send the draft message below. You send it; Birch does not.',
    'Keep any confirmation they give you, and note whether you are charged again before the cancellation takes effect.',
    'Birch checks your next imported statement and tells you whether the charge has stopped.',
  ];
  const where = i.accountLast4 ? `${i.accountName ?? 'account'} ending ${i.accountLast4}` : `${i.accountName ?? 'the account'} (last 4 digits: [add from your statement])`;
  const lastCharge =
    i.lastChargeOn && i.lastAmountPence !== null
      ? `The most recent charge I can see was ${formatGBP(i.lastAmountPence)} on ${longDate(i.lastChargeOn)}, taken from my ${where}.`
      : `Payments are taken from my ${where}. [add the date and amount of your latest charge]`;
  const draft = [
    `Subject: Please cancel my ${m} subscription`,
    '',
    'Hello,',
    '',
    `Please cancel my ${m} subscription. [Add the name or email on the account so they can find it.]`,
    lastCharge,
    'Please confirm in writing that it is cancelled, the date it ends, and that no further payments will be taken.',
    '',
    'Thank you,',
    '[Your name]',
  ].join('\n');
  return { steps, draft };
}
