/**
 * The reconciliation gate (binding rule 3). Pure integer arithmetic.
 *
 * opening + sum(amounts) must equal the printed closing balance exactly, and every printed running balance must equal
 * the balance computed up to that line. Nothing in the app may post a statement for which `ties` is false.
 */
import { assertPence, type Pence } from '@/lib/money';

export interface ReconcileLine {
  lineNo: number;
  amountPence: Pence;
  runningBalancePence: Pence | null;
}

export interface ReconcileInput {
  openingBalancePence: Pence;
  closingBalancePence: Pence;
  lines: readonly ReconcileLine[];
}

export interface ReconcileResult {
  ties: boolean;
  computedClosingPence: Pence;
  /** printed closing - computed closing. 0 when it ties. */
  differencePence: Pence;
  /** First line whose printed running balance disagrees with the computed one, else null. */
  firstBreakLineNo: number | null;
  moneyInPence: Pence;
  /** Positive number: total money out. */
  moneyOutPence: Pence;
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  assertPence(input.openingBalancePence);
  assertPence(input.closingBalancePence);
  let running = input.openingBalancePence;
  let moneyIn = 0;
  let moneyOut = 0;
  let firstBreak: number | null = null;
  for (const line of input.lines) {
    assertPence(line.amountPence);
    running += line.amountPence;
    assertPence(running);
    if (line.amountPence >= 0) moneyIn += line.amountPence;
    else moneyOut += -line.amountPence;
    if (line.runningBalancePence !== null) {
      assertPence(line.runningBalancePence);
      if (line.runningBalancePence !== running && firstBreak === null) firstBreak = line.lineNo;
    }
  }
  const difference = input.closingBalancePence - running;
  return {
    ties: difference === 0 && firstBreak === null,
    computedClosingPence: running,
    differencePence: difference,
    firstBreakLineNo: firstBreak,
    moneyInPence: moneyIn,
    moneyOutPence: moneyOut,
  };
}
