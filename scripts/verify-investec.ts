/**
 * Runs the Investec PDF parser and the reconciliation gate over every PDF in a directory.
 * Usage: pnpm verify:investec <dir> [--reason]
 *
 * Prints ONLY: file name, transaction count, whether the opening and closing balances match what the gate computes,
 * and the unreconciled difference in pence. No merchants, per-line amounts, balances or account numbers (binding rule 5).
 * `--reason` additionally prints the parser's fixed failure code (a vocabulary word, never statement text).
 * Exit code 1 if any statement fails to parse or reconcile.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { investecPdfAdapter } from '../src/lib/import/investec';
import { reconcile } from '../src/lib/import/reconcile';

async function main() {
  const args = process.argv.slice(2);
  const showReason = args.includes('--reason');
  const dir = args.find((a) => !a.startsWith('--'));
  if (!dir) {
    console.error('usage: pnpm verify:investec <directory-of-pdfs> [--reason]');
    process.exit(2);
  }
  const files = readdirSync(dir).filter((f) => /\.pdf$/i.test(f)).sort();
  if (!files.length) {
    console.error('no PDF files found');
    process.exit(2);
  }
  let bad = 0;
  console.log('file | transactions | opening matches | closing matches | difference (pence)');
  for (const f of files) {
    const bytes = new Uint8Array(readFileSync(join(dir, f)));
    const res = await investecPdfAdapter.parse({ fileName: f, bytes });
    if (!res.ok) {
      bad++;
      console.log(`${f} | parse failed${showReason ? ` (${res.reason})` : ''} | no | no | n/a`);
      continue;
    }
    const s = res.statement;
    const r = reconcile({ openingBalancePence: s.openingBalancePence, closingBalancePence: s.closingBalancePence, lines: s.lines });
    // The opening balance is the printed BROUGHT FORWARD figure; it matches when every printed running balance
    // is consistent from it (no first break). The closing matches when opening + all lines equals the printed closing.
    const openingOk = r.firstBreakLineNo === null;
    const closingOk = r.differencePence === 0;
    if (!r.ties) bad++;
    console.log(`${f} | ${s.lines.length} | ${openingOk ? 'yes' : 'no'} | ${closingOk ? 'yes' : 'no'} | ${r.differencePence}`);
  }
  process.exit(bad ? 1 : 0);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.constructor.name : 'error');
  process.exit(1);
});
