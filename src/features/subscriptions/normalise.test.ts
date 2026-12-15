import { describe, expect, it } from 'vitest';
import { normaliseMerchant } from './normalise';

describe('normaliseMerchant', () => {
  it('strips payment prefixes, case, punctuation and reference numbers', () => {
    expect(normaliseMerchant('CARD PAYMENT TO STREAMBOX')).toBe('streambox');
    expect(normaliseMerchant('StreamBox')).toBe('streambox');
    expect(normaliseMerchant('DIRECT DEBIT Greenway Gym 20261104')).toBe('greenway gym');
    expect(normaliseMerchant('STREAMBOX*A1B2C3 REF123456')).toBe('streambox a1b2c3');
  });
  it('keeps different merchants different (no fuzzy merging)', () => {
    expect(normaliseMerchant('Audio Books Plus')).not.toBe(normaliseMerchant('AudioBooks Plus'));
    expect(normaliseMerchant('ShowTime+')).toBe('showtime+');
  });
  it('returns empty for nothing usable', () => {
    expect(normaliseMerchant(null)).toBe('');
    expect(normaliseMerchant('CARD PAYMENT TO 12345678')).toBe('');
  });
});
