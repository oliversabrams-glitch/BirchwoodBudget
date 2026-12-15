import { describe, expect, it } from 'vitest';
import { reconcile } from './reconcile';

const line = (lineNo: number, amountPence: number, runningBalancePence: number | null = null) => ({ lineNo, amountPence, runningBalancePence });

describe('reconcile', () => {
  it('ties when opening + lines = closing and every printed balance agrees', () => {
    const r = reconcile({ openingBalancePence: 1000, closingBalancePence: 1250, lines: [line(1, -500, 500), line(2, 750, 1250)] });
    expect(r).toEqual({ ties: true, computedClosingPence: 1250, differencePence: 0, firstBreakLineNo: null, moneyInPence: 750, moneyOutPence: 500 });
  });
  it('reports the exact gap in pence (printed minus computed)', () => {
    expect(reconcile({ openingBalancePence: 1000, closingBalancePence: 1251, lines: [line(1, 250)] })).toMatchObject({ ties: false, differencePence: 1 });
    expect(reconcile({ openingBalancePence: 1000, closingBalancePence: 1240, lines: [line(1, 250)] })).toMatchObject({ ties: false, differencePence: -10 });
  });
  it('flags the first line whose printed balance differs even when the closing ties', () => {
    const r = reconcile({ openingBalancePence: 0, closingBalancePence: 300, lines: [line(1, 100, 100), line(2, 100, 201), line(3, 100, 300)] });
    expect(r.ties).toBe(false);
    expect(r.firstBreakLineNo).toBe(2);
    expect(r.differencePence).toBe(0);
  });
  it('an empty statement ties only if opening equals closing', () => {
    expect(reconcile({ openingBalancePence: 5, closingBalancePence: 5, lines: [] }).ties).toBe(true);
    expect(reconcile({ openingBalancePence: 5, closingBalancePence: 6, lines: [] }).ties).toBe(false);
  });
  it('rejects non-integer pence rather than rounding', () => {
    expect(() => reconcile({ openingBalancePence: 0, closingBalancePence: 0, lines: [line(1, 0.5)] })).toThrow(/integer pence/);
  });
});
