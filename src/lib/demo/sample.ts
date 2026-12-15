/**
 * SAMPLE DATA ONLY (binding rule 10). Figures come from the approved design mock-up and are invented.
 * Merchant names are fictional. Amounts are integer pence.
 */
import type { BudgetBucket } from '@/lib/types';

export interface SampleCategory {
  name: string;
  bucket: BudgetBucket;
  /** Per-cycle budget, pence. */
  budgetPence: number;
  /**
   * Mock-up per-cycle actuals, in whole pounds, oldest first: index 0 is the "Dec" cycle (2025-12) and
   * index 11 the "Nov" cycle (2026-11).
   */
  poundsByCycle: number[];
  /** Sub-categories with their share of the category total (integer percent, sums to 100). */
  subs?: { name: string; sharePct: number; merchants: string[] }[];
}

const twelve = (v: number) => Array.from({ length: 12 }, () => v);

export const SAMPLE_CATEGORIES: SampleCategory[] = [
  { name: 'Mortgage', bucket: 'fixed', budgetPence: 240000, poundsByCycle: twelve(2400) },
  { name: 'Council tax', bucket: 'fixed', budgetPence: 24000, poundsByCycle: twelve(240) },
  {
    name: 'Energy and water', bucket: 'fixed', budgetPence: 31000,
    poundsByCycle: [360, 385, 370, 330, 280, 240, 215, 205, 210, 245, 285, 296],
    subs: [
      { name: 'Gas and electricity', sharePct: 82, merchants: ['Brightspark Energy'] },
      { name: 'Water', sharePct: 18, merchants: ['Clearflow Water'] },
    ],
  },
  { name: 'Insurance', bucket: 'fixed', budgetPence: 12000, poundsByCycle: twelve(120) },
  { name: 'Loan repayments', bucket: 'fixed', budgetPence: 48000, poundsByCycle: twelve(480) },
  { name: 'One-off pots', bucket: 'non_monthly', budgetPence: 55000, poundsByCycle: twelve(550) },
  {
    name: 'Groceries', bucket: 'flexible', budgetPence: 90000,
    poundsByCycle: [905, 780, 760, 795, 810, 770, 820, 865, 790, 805, 830, 742],
    subs: [
      { name: 'Supermarkets', sharePct: 62, merchants: ['Greenfield Market', 'Oakbridge Stores', 'Millbrook Foods'] },
      { name: 'Online delivery', sharePct: 26, merchants: ['FreshCrate Delivery'] },
      { name: 'Top-up shops', sharePct: 12, merchants: ['Corner Pantry', 'Daily Basket'] },
    ],
  },
  {
    name: 'Eating out', bucket: 'flexible', budgetPence: 30000,
    poundsByCycle: [410, 220, 245, 260, 300, 310, 335, 390, 280, 295, 310, 268],
    subs: [
      { name: 'Restaurants', sharePct: 55, merchants: ['The Copper Pot', 'Olive and Thyme', 'Harbour Grill'] },
      { name: 'Takeaway', sharePct: 27, merchants: ['Wok This Way', 'Slice Society'] },
      { name: 'Coffee', sharePct: 18, merchants: ['The Coffee Hatch', 'Bean There Coffee'] },
    ],
  },
  {
    name: 'Transport and fuel', bucket: 'flexible', budgetPence: 28000,
    poundsByCycle: [230, 240, 215, 250, 265, 240, 255, 310, 225, 240, 235, 191],
    subs: [
      { name: 'Fuel', sharePct: 52, merchants: ['Northway Fuel', 'Petrol Point'] },
      { name: 'Public transport', sharePct: 30, merchants: ['Metro Travel'] },
      { name: 'Parking and taxis', sharePct: 18, merchants: ['Parkwise', 'Cabby Rides'] },
    ],
  },
  {
    name: 'Kids', bucket: 'flexible', budgetPence: 35000,
    poundsByCycle: [520, 300, 290, 330, 340, 310, 320, 280, 460, 330, 345, 310],
    subs: [
      { name: 'Clubs and activities', sharePct: 45, merchants: ['Junior Sports Club', 'Art Studio Kids'] },
      { name: 'Clothing', sharePct: 25, merchants: ['Tiny Threads'] },
      { name: 'School', sharePct: 20, merchants: ['Primary School Payments'] },
      { name: 'Toys and treats', sharePct: 10, merchants: ['Toybox Corner'] },
    ],
  },
  {
    name: 'Shopping', bucket: 'flexible', budgetPence: 27000,
    poundsByCycle: [690, 180, 210, 240, 260, 230, 250, 300, 270, 255, 290, 349],
    subs: [
      { name: 'Clothing', sharePct: 38, merchants: ['Fable and Co Apparel'] },
      { name: 'Home', sharePct: 30, merchants: ['Homeware Hub'] },
      { name: 'Online marketplaces', sharePct: 22, merchants: ['Bazaar Online Marketplace'] },
      { name: 'Gifts', sharePct: 10, merchants: ['Giftbox Co'] },
    ],
  },
];

/** Extra sub-category inside Shopping that holds the subscription charges (carved out of Shopping's total). */
export const SUBSCRIPTIONS_SUB = 'Subscriptions';

export interface SampleSubscription {
  merchant: string;
  account: 'inv' | 'amex';
  /** Day of the cycle's end month (1-22) the charge lands on. */
  day: number;
  /** [from cycle id, pence] steps, ascending; the last step whose cycle <= the charge cycle applies. */
  prices: [string, number][];
  firstCycle: string;
}

export const SAMPLE_SUBSCRIPTIONS: SampleSubscription[] = [
  { merchant: 'StreamBox', account: 'amex', day: 6, prices: [['2025-10', 1799], ['2026-10', 1899]], firstCycle: '2025-10' },
  { merchant: 'TuneStream', account: 'amex', day: 9, prices: [['2025-10', 1799]], firstCycle: '2025-10' },
  { merchant: 'Greenway Gym', account: 'inv', day: 2, prices: [['2025-10', 3499]], firstCycle: '2025-10' },
  { merchant: 'CloudVault+', account: 'amex', day: 12, prices: [['2025-10', 899]], firstCycle: '2025-10' },
  { merchant: 'ParcelPlus Prime', account: 'amex', day: 14, prices: [['2025-10', 899]], firstCycle: '2025-10' },
  { merchant: 'ShowTime+', account: 'amex', day: 16, prices: [['2026-11', 1099]], firstCycle: '2026-11' },
  { merchant: 'AudioBooks Plus', account: 'amex', day: 18, prices: [['2025-10', 899]], firstCycle: '2025-10' },
];
/** In this cycle AudioBooks Plus is charged twice (the "duplicate" flag). */
export const DUPLICATE_CYCLE = '2026-11';

export interface SamplePot {
  name: string; targetPence: number; dueOn: string; perCyclePence: number; savedPence: number;
}
export const SAMPLE_POTS: SamplePot[] = [
  { name: 'Car insurance renewal', targetPence: 96000, dueOn: '2027-08-14', perCyclePence: 9000, savedPence: 24000 },
  { name: 'Summer holiday', targetPence: 300000, dueOn: '2027-07-10', perCyclePence: 30000, savedPence: 90000 },
  { name: 'Boiler service', targetPence: 26000, dueOn: '2027-03-12', perCyclePence: 6000, savedPence: 8000 },
  { name: 'Christmas 2027', targetPence: 120000, dueOn: '2027-12-10', perCyclePence: 10000, savedPence: 0 },
];

export interface SampleLoan {
  name: string; lender: string; balancePence: number; paymentPence: number;
  /** Basis points. null = unknown (never guessed). */
  annualRateBp: number | null;
}
export const SAMPLE_LOANS: SampleLoan[] = [
  { name: 'Car repair loan', lender: 'Sample Finance Ltd', balancePence: 180000, paymentPence: 15000, annualRateBp: null },
  { name: 'Sofa finance (0%)', lender: 'Sample Furniture Credit', balancePence: 195000, paymentPence: 13000, annualRateBp: 0 },
  { name: 'Family loan', lender: 'Family', balancePence: 360000, paymentPence: 20000, annualRateBp: 0 },
];

export const SAMPLE_TAGS = [
  { name: 'gift', colour: '#7FB79B' },
  { name: 'family', colour: '#2F6FA8' },
  { name: 'treat', colour: '#D98A2B' },
];

export const SAMPLE_INCOME_PENCE = 680000;
export const SAMPLE_INVESTEC_OPENING_PENCE = 341218;
export const SAMPLE_AMEX_OPENING_PENCE = -128460;
