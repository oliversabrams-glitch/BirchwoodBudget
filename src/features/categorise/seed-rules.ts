/**
 * Seed rules carried over from the old board. Order = priority: first match wins. Do NOT add keywords here
 * (personal keywords were deliberately left out of the repository; users add their own as learned rules).
 */
export const SEED_RULES: ReadonlyArray<{ category: string; keywords: readonly string[] }> = [
  { category: 'Income', keywords: ['PAYROLL'] },
  { category: 'Nanny', keywords: ['NANNY'] },
  { category: 'Mortgage', keywords: ['INVESTEC BANK', 'ORM', 'DIRECT DEBIT CLAIM', 'INTEREST'] },
  { category: 'Utilities', keywords: ['OCTOPUS', 'THAMES WATER'] },
  { category: 'Council Tax', keywords: ['COUNCIL TAX'] },
  { category: 'Insurance', keywords: ['AXA', 'ADMIRAL', 'VITALITY', 'CYCLEPLAN'] },
  { category: 'Pets', keywords: ['EUI LTD PET', 'PETS AT HOME', 'VETS'] },
  { category: 'Telecoms', keywords: ['EE LIMITED', 'EE LTD'] },
  { category: 'Transport', keywords: ['JUSTPARK', 'DVLA'] },
  { category: 'Education', keywords: ['NURSERY'] },
  { category: 'Groceries', keywords: ['SAINSBURYS', 'TESCO', 'WAITROSE', 'OCADO', 'LIDL', 'ALDI'] },
  { category: 'Shopping', keywords: ['AMAZON', 'AMZNMKTPLACE'] },
  { category: 'Dining', keywords: ['RESTAURANT', 'PATISSERIE', 'DELIVEROO'] },
  {
    category: 'Subscriptions',
    keywords: ['CLAUDE.AI', 'OPENAI', 'CHATGPT', 'GOOGLE PLAY', 'YOUTUBE', 'APPLE.COM', 'ADOBE', 'NETFLIX', 'PEACOCK'],
  },
  { category: 'Transfers', keywords: ['INTERNAL TRANSFER'] },
  { category: 'Fees', keywords: ['ACCOUNT FEE'] },
  { category: 'Entertainment', keywords: ['MPB.COM', 'WEX PHOTO'] },
];

/** Default categories and their editable default buckets. No sub-categories are invented. */
export const DEFAULT_CATEGORIES: ReadonlyArray<{ name: string; bucket: 'fixed' | 'non_monthly' | 'flexible' | 'income' | 'transfer' }> = [
  ...['Mortgage', 'Council Tax', 'Insurance', 'Telecoms', 'Utilities', 'Nanny', 'Education', 'Subscriptions'].map((name) => ({ name, bucket: 'fixed' as const })),
  ...['Holiday', 'Gifts'].map((name) => ({ name, bucket: 'non_monthly' as const })),
  ...['Groceries', 'Shopping', 'Dining', 'Entertainment', 'Transport', 'Pets', 'Personal', 'Family', 'Fees', 'Other'].map((name) => ({ name, bucket: 'flexible' as const })),
  ...['Income', 'Salary'].map((name) => ({ name, bucket: 'income' as const })),
  { name: 'Transfers', bucket: 'transfer' as const },
];

export const SEED_PRIORITY_BASE = 1000;
export const LEARNED_PRIORITY = 100;
export const AGENT_PRIORITY = 200;
