import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';
import { moneyCell, parseOldDate } from './values';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, embedded commas/newlines, CRLF and a BOM', () => {
    const rows = parseCsv('﻿a,"b,1","say ""hi"""\r\n"x\ny",,z\r\n');
    expect(rows).toEqual([['a', 'b,1', 'say "hi"'], ['x\ny', '', 'z']]);
  });
  it('keeps a final row without a trailing newline and ignores blank lines', () => {
    expect(parseCsv('a,b\n\nc,d')).toEqual([['a', 'b'], ['c', 'd']]);
  });
  it('throws on an unterminated quote', () => {
    expect(() => parseCsv('a,"b')).toThrow(/unterminated/);
  });
});

describe('moneyCell', () => {
  it.each([
    ['1,234.56', 123456],
    ['£450', 45000],
    ['450.5', 45050],
    ['-12.30', -1230],
    ['0', 0],
  ])('%s -> %i pence', (raw, pence) => expect(moneyCell(raw)).toBe(pence));
  it('treats empty as blank and junk, 3 decimals and exponents as unreadable (never rounded)', () => {
    expect(moneyCell('  ')).toBe('blank');
    expect(moneyCell(undefined)).toBe('blank');
    expect(moneyCell('TBC')).toBeNull();
    expect(moneyCell('1.234')).toBeNull();
    expect(moneyCell(1e21)).toBeNull();
    expect(moneyCell(Number.NaN)).toBeNull();
  });
  it('converts JSON numbers via their decimal text, exactly', () => {
    expect(moneyCell(1234.5)).toBe(123450);
    expect(moneyCell(0.1 + 0.2)).toBeNull(); // 0.30000000000000004 is not pence: refuse, do not round
    expect(moneyCell(19.99)).toBe(1999);
  });
});

describe('parseOldDate', () => {
  it('accepts dd.mm.yyyy, dd/mm/yyyy and ISO', () => {
    expect(parseOldDate('01.05.2026')).toBe('2026-05-01');
    expect(parseOldDate('1/5/2026')).toBe('2026-05-01');
    expect(parseOldDate('2026-05-01')).toBe('2026-05-01');
  });
  it('rejects impossible dates and month-only text', () => {
    expect(parseOldDate('31.02.2026')).toBeNull();
    expect(parseOldDate('Sep 2026')).toBeNull();
    expect(parseOldDate('TBC')).toBeNull();
  });
});
