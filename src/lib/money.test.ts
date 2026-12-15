import { describe, expect, it } from 'vitest';
import { MoneyParseError, assertPence, formatGBP, formatPenceInput, parsePence, percentOf, sumPence } from './money';

describe('assertPence', () => {
  it('accepts safe integers including zero and negatives', () => {
    expect(() => assertPence(0)).not.toThrow();
    expect(() => assertPence(-1)).not.toThrow();
    expect(() => assertPence(Number.MAX_SAFE_INTEGER)).not.toThrow();
  });
  it('rejects floats, NaN, Infinity, unsafe ints and non-numbers', () => {
    for (const bad of [0.5, 1.0000001, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '5', null, undefined]) {
      expect(() => assertPence(bad)).toThrow(TypeError);
    }
  });
});

describe('parsePence', () => {
  it.each([
    ['1,234.56', 123456],
    ['1234.56', 123456],
    ['-12.30', -1230],
    ['−12.30', -1230],
    ['£7.40', 740],
    ['-£7.40', -740],
    ['£-7.40', -740],
    ['+5.00', 500],
    ['0.00', 0],
    ['-0.00', 0],
    ['12', 1200],
    ['  £1,000,000.01 ', 100000001],
    ['0.07', 7],
  ])('parses %s', (input, expected) => {
    expect(parsePence(input)).toBe(expected);
    expect(Object.is(parsePence(input), -0)).toBe(false);
  });

  it.each(['0.5', '1.234', '1.', '.50', '', '  ', 'abc', '12,34.00', '1,23.45', '1.234,56', '12 CR', '12.00DR', '12.00CR', '--5.00', '£', '1e3', '£-£5.00', '£+£5.00'])(
    'rejects %j',
    (input) => {
      expect(() => parsePence(input)).toThrow(MoneyParseError);
    },
  );

  it('is exact where floating point maths would not be', () => {
    expect(parsePence('0.29')).toBe(29); // 0.29 * 100 === 28.999999999999996 in floats
    expect(parsePence('1.15')).toBe(115);
    expect(parsePence('4.35')).toBe(435);
  });

  it('rejects values beyond the safe integer range', () => {
    expect(() => parsePence('99999999999999999.99')).toThrow(MoneyParseError);
  });
});

describe('formatGBP', () => {
  it('formats with grouping and two decimals', () => {
    expect(formatGBP(123456)).toBe('£1,234.56');
    expect(formatGBP(0)).toBe('£0.00');
    expect(formatGBP(5)).toBe('£0.05');
    expect(formatGBP(100000000)).toBe('£1,000,000.00');
  });
  it('uses a true minus for negatives, never negative zero', () => {
    expect(formatGBP(-1230)).toBe('−£12.30');
    expect(formatGBP(-1230, { sign: 'never' })).toBe('£12.30');
    expect(formatGBP(0, { sign: 'always' })).toBe('£0.00');
  });
  it('supports an explicit plus sign', () => {
    expect(formatGBP(1230, { sign: 'always' })).toBe('+£12.30');
    expect(formatGBP(-1230, { sign: 'always' })).toBe('−£12.30');
  });
  it('rounds whole pounds half away from zero using integer maths', () => {
    expect(formatGBP(1249, { pence: false })).toBe('£12');
    expect(formatGBP(1250, { pence: false })).toBe('£13');
    expect(formatGBP(-1250, { pence: false })).toBe('−£13');
    expect(formatGBP(-1249, { pence: false })).toBe('−£12');
    expect(formatGBP(123456, { pence: false })).toBe('£1,235');
    expect(formatGBP(49, { pence: false })).toBe('£0');
    expect(formatGBP(-49, { pence: false })).toBe('£0'); // no "−£0"
    expect(formatGBP(Number.MAX_SAFE_INTEGER, { pence: false })).toBe('£90,071,992,547,410');
  });
  it('rejects floats', () => {
    expect(() => formatGBP(12.5)).toThrow(TypeError);
  });
});

describe('sumPence / percentOf', () => {
  it('sums exactly, including negatives and empty', () => {
    expect(sumPence([])).toBe(0);
    expect(sumPence([10, 20, -5])).toBe(25);
    expect(sumPence([29, 29, 29, 29, 29, 29, 29, 29, 29, 29])).toBe(290);
  });
  it('rejects floats and overflow', () => {
    expect(() => sumPence([1, 0.5])).toThrow(TypeError);
    expect(() => sumPence([Number.MAX_SAFE_INTEGER, 1])).toThrow(TypeError);
  });
  it('percentOf returns display percentages and 0 for a zero whole', () => {
    expect(percentOf(25, 100)).toBe(25);
    expect(percentOf(-50, 100)).toBe(-50);
    expect(percentOf(5, 0)).toBe(0);
    expect(() => percentOf(1.5, 10)).toThrow(TypeError);
  });
});

describe('formatPenceInput', () => {
  it('round-trips through parsePence', () => {
    for (const p of [0, 5, 100, 123456, -1230, 10000000]) {
      expect(parsePence(formatPenceInput(p))).toBe(p);
    }
    expect(formatPenceInput(123456)).toBe('1234.56');
    expect(formatPenceInput(-5)).toBe('-0.05');
  });
});
