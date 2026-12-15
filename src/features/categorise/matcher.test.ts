import { describe, expect, it } from 'vitest';
import { firstMatch, normaliseMerchant, ruleMatchesValue, validatePattern, type MatchableRule } from './matcher';
import { SEED_RULES } from './seed-rules';

describe('word matching respects boundaries', () => {
  it('ORM does not match PLATFORM but matches ORM as a word', () => {
    expect(ruleMatchesValue('ORM', 'word', 'PLATFORM FEE')).toBe(false);
    expect(ruleMatchesValue('ORM', 'word', 'DD ORM LTD')).toBe(true);
    expect(ruleMatchesValue('ORM', 'word', 'orm')).toBe(true);
  });
  it('AXA does not match TAXATION', () => {
    expect(ruleMatchesValue('AXA', 'word', 'HMRC TAXATION')).toBe(false);
    expect(ruleMatchesValue('AXA', 'word', 'AXA PPP HEALTH')).toBe(true);
  });
  it('multi-word and dotted patterns match; regex metacharacters are literal', () => {
    expect(ruleMatchesValue('THAMES WATER', 'word', 'DD THAMES WATER UTILITIES')).toBe(true);
    expect(ruleMatchesValue('CLAUDE.AI', 'word', 'CLAUDE.AI SUBSCRIPTION')).toBe(true);
    expect(ruleMatchesValue('CLAUDE.AI', 'word', 'CLAUDEXAI')).toBe(false);
    expect(ruleMatchesValue('EE LTD', 'word', 'PAYMENT TO EE LTD')).toBe(true);
    expect(ruleMatchesValue('EE LTD', 'word', 'FREE LTD')).toBe(false);
  });
});

describe('other match types', () => {
  it('contains is a case-insensitive substring', () => {
    expect(ruleMatchesValue('orm', 'contains', 'PLATFORM')).toBe(true);
    expect(ruleMatchesValue('xyz', 'contains', 'PLATFORM')).toBe(false);
  });
  it('exact compares the whole value ignoring case and spacing', () => {
    expect(ruleMatchesValue('Tesco', 'exact', ' tesco ')).toBe(true);
    expect(ruleMatchesValue('Tesco', 'exact', 'TESCO STORES')).toBe(false);
  });
  it('regex works, and an invalid regex never matches and is rejected on validation', () => {
    expect(ruleMatchesValue('^TFL\\b', 'regex', 'TFL TRAVEL')).toBe(true);
    expect(ruleMatchesValue('(', 'regex', 'anything')).toBe(false);
    expect(validatePattern('(', 'regex')).not.toBeNull();
    expect(validatePattern('  ', 'word')).not.toBeNull();
    expect(validatePattern('ok', 'word')).toBeNull();
  });
  it('a null value (no merchant) never matches', () => {
    expect(ruleMatchesValue('TESCO', 'contains', null)).toBe(false);
  });
});

describe('firstMatch', () => {
  const r = (id: string, pattern: string): MatchableRule => ({ id, pattern, matchType: 'word', field: 'description', categoryId: id, subcategoryId: null });
  it('first rule in order wins and the result is deterministic', () => {
    const rules = [r('a', 'AMAZON'), r('b', 'AMAZON PRIME')];
    for (let i = 0; i < 3; i++) expect(firstMatch(rules, { description: 'AMAZON PRIME VIDEO', merchant: null })?.id).toBe('a');
  });
  it('returns null when nothing matches', () => {
    expect(firstMatch([r('a', 'TESCO')], { description: 'UNKNOWN SHOP', merchant: null })).toBeNull();
  });
  it('merchant-field rules read the merchant, not the description', () => {
    const rule: MatchableRule = { ...r('m', 'GREENFIELD'), field: 'merchant' };
    expect(firstMatch([rule], { description: 'GREENFIELD', merchant: null })).toBeNull();
    expect(firstMatch([rule], { description: 'x', merchant: 'Greenfield Market' })?.id).toBe('m');
  });
});

describe('seed rules', () => {
  it('contain exactly the brief keywords in order (nothing added)', () => {
    const flat = SEED_RULES.flatMap((g) => g.keywords.map((k) => `${g.category}:${k}`));
    expect(flat).toHaveLength(45);
    expect(flat[0]).toBe('Income:PAYROLL');
    expect(flat.at(-1)).toBe('Entertainment:WEX PHOTO');
  });
});

describe('normaliseMerchant', () => {
  it('uppercases and collapses whitespace', () => {
    expect(normaliseMerchant('  tesco   stores ')).toBe('TESCO STORES');
  });
  it('strips a leading card phrase and trailing date / code / reference noise', () => {
    expect(normaliseMerchant('CARD PAYMENT TO THE COFFEE HATCH ON 12 NOV')).toBe('THE COFFEE HATCH');
    expect(normaliseMerchant('Greenfield Market 12/11')).toBe('GREENFIELD MARKET');
    expect(normaliseMerchant('SQ *MILLBROOK FOODS *AB12CD')).toBe('SQ *MILLBROOK FOODS');
    expect(normaliseMerchant('METRO TRAVEL 0012345678')).toBe('METRO TRAVEL');
  });
  it('is conservative: when unsure it returns the cleaned description', () => {
    expect(normaliseMerchant('7 ELEVEN')).toBe('7 ELEVEN');
    expect(normaliseMerchant('12345')).toBe('12345');
    expect(normaliseMerchant('CARD PAYMENT TO 99')).toBe('CARD PAYMENT TO 99');
    expect(normaliseMerchant('')).toBe('');
  });
});
