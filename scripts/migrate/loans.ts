/**
 * Import the old repayment tracker (browser localStorage key `birchwood_repayments`, saved to a .json file).
 *   pnpm migrate:loans <file.json> --user <uuid> --as-of YYYY-MM-DD [--apply]
 * Dry run by default. Never contacts any network service.
 */
import { applyLoans, planLoans } from '../../src/features/migration/loans';
import { formatReport } from '../../src/features/migration/report';
import { die, parseCommon, readText, withDb } from './cli';

const USAGE = `Usage: pnpm migrate:loans <file.json> --user <uuid> --as-of YYYY-MM-DD [--apply]
Without --apply nothing is written (dry run).`;

async function main() {
  const args = parseCommon(process.argv.slice(2), USAGE, { 'as-of': { type: 'string' } });
  const text = await readText(args.file);
  const asOf = String(args.values['as-of'] ?? '');
  await withDb(args.userId, async (db) => {
    const { report, loans } = await planLoans(db, text, { balanceAsOf: asOf });
    if (args.apply && !report.rejected) await applyLoans(db, loans, asOf);
    console.log(formatReport('Loans -> loans + loan_payments', report, args.apply && !report.rejected));
  });
}

main().catch(() => die('The import stopped with an error. Nothing further was attempted. Re-run without --apply to see the summary.'));
