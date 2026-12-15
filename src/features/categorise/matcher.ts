/** Pure rule matching and merchant normalisation. No database access. */

export type MatchType = 'contains' | 'word' | 'regex' | 'exact';
export type RuleField = 'description' | 'merchant';

export interface MatchableRule {
  id: string;
  pattern: string;
  matchType: MatchType;
  field: RuleField;
  categoryId: string;
  subcategoryId: string | null;
}

export interface MatchInput {
  description: string;
  merchant: string | null;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function squash(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Returns an error message when the pattern is not valid for its match type, else null. */
export function validatePattern(pattern: string, matchType: MatchType): string | null {
  if (squash(pattern) === '') return 'Pattern cannot be empty';
  if (matchType === 'regex') {
    try {
      new RegExp(pattern, 'i');
    } catch {
      return 'Pattern is not a valid regular expression';
    }
  }
  return null;
}

/** Does one rule match one value? Case-insensitive. An invalid regex never matches. */
export function ruleMatchesValue(pattern: string, matchType: MatchType, value: string | null): boolean {
  if (value === null) return false;
  const p = squash(pattern);
  const v = squash(value);
  if (p === '' || v === '') return false;
  switch (matchType) {
    case 'contains':
      return v.toUpperCase().includes(p.toUpperCase());
    case 'exact':
      return v.toUpperCase() === p.toUpperCase();
    case 'word': {
      // Word boundaries: the match may not touch a letter or digit on either side (ORM is not inside PLATFORM).
      const re = new RegExp(`(?<![A-Z0-9])${escapeRegex(p)}(?![A-Z0-9])`, 'i');
      return re.test(v);
    }
    case 'regex':
      try {
        return new RegExp(pattern, 'i').test(value);
      } catch {
        return false;
      }
  }
}

export function ruleMatches(rule: MatchableRule, input: MatchInput): boolean {
  const value = rule.field === 'merchant' ? input.merchant : input.description;
  return ruleMatchesValue(rule.pattern, rule.matchType, value);
}

/** First match in the given order (callers pass rules already ordered by priority). Deterministic. */
export function firstMatch<R extends MatchableRule>(rules: readonly R[], input: MatchInput): R | null {
  for (const r of rules) if (ruleMatches(r, input)) return r;
  return null;
}

const PREFIXES = /^(?:CARD PAYMENT TO|CARD PURCHASE AT|CARD PURCHASE|CARD PAYMENT|POS PURCHASE|POS|VISA PURCHASE|CONTACTLESS|DEBIT CARD PURCHASE)\s+/;

/**
 * Conservative merchant cleaning: uppercase, collapse whitespace, strip a leading card-terminal phrase, then strip
 * trailing noise only (a dated suffix like "12/11", "ON 12 NOV", a "*CODE" reference, a long trailing reference
 * number). When unsure it returns the cleaned (uppercased, whitespace-collapsed) description unchanged.
 * Never returns an empty string for a non-empty description.
 */
export function normaliseMerchant(description: string): string {
  const cleaned = squash(description).toUpperCase();
  if (cleaned === '') return '';
  let s = cleaned.replace(PREFIXES, '');
  for (let i = 0; i < 6; i++) {
    const before = s;
    s = s
      .replace(/\s+ON\s+\d{1,2}\s+[A-Z]{3}(?:\s+\d{2,4})?$/, '') // "ON 12 NOV"
      .replace(/\s+\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?$/, '') // "12/11", "12-11-2026"
      .replace(/\s*\*[A-Z0-9]{3,}$/, '') // "*AB12CD" terminal code
      .replace(/\s+(?:REF|REFERENCE)[:\s]*[A-Z0-9]{4,}$/, '') // "REF ABC123"
      .replace(/\s+#?\d{5,}$/, '') // long trailing number
      .replace(/\s+[-*]+$/, '')
      .trim();
    if (s === before) break;
  }
  // Never reduce a description to nothing or to a single digit/short fragment: fall back to the cleaned text.
  if (s.length < 3 || !/[A-Z]/.test(s)) return cleaned;
  return s;
}
