/**
 * Import one old Google Sheet tab that you exported as CSV. Dry run by default.
 *   pnpm migrate:sheet-tab <planner|one-offs|transactions> <file.csv> --user <uuid> [--apply]
 *     planner needs --first-year <YYYY> (calendar year of the April column).
 * Never contacts Google or any network service; it only reads the file you give it.
 */
import { applyOneOffs, planOneOffs } from '../../src/features/migration/oneoffs';
import { applyPlanner, planPlanner } from '../../src/features/migration/planner';
import { formatReport } from '../../src/features/migration/report';
import { applyRuleProposals, planRuleProposals } from '../../src/features/migration/transactions';
import { die, parseCommon, readText, withDb } from './cli';

const USAGE = `Usage: pnpm migrate:sheet-tab <planner|one-offs|transactions> <file.csv> --user <uuid> [--first-year 2026] [--ignore-extra-columns] [--apply]
Without --apply nothing is written (dry run).`;

async function main() {
  const argv = process.argv.slice(2);
  const kind = argv[0];
  if (kind !== 'planner' && kind !== 'one-offs' && kind !== 'transactions') die(USAGE);
  const args = parseCommon(argv.slice(1), USAGE, { 'first-year': { type: 'string' }, 'ignore-extra-columns': { type: 'boolean' } });
  const text = await readText(args.file);
  const ignoreExtraColumns = args.values['ignore-extra-columns'] === true;

  await withDb(args.userId, async (db) => {
    if (kind === 'planner') {
      const firstYear = Number(args.values['first-year']);
      const { report, writes } = await planPlanner(db, text, { firstYear, ignoreExtraColumns });
      if (args.apply && !report.rejected) await applyPlanner(db, writes);
      console.log(formatReport('Planner -> budgets', report, args.apply && !report.rejected));
    } else if (kind === 'one-offs') {
      const { report, writes } = await planOneOffs(db, text, { ignoreExtraColumns });
      if (args.apply && !report.rejected) await applyOneOffs(db, writes);
      console.log(formatReport('One-offs -> pots', report, args.apply && !report.rejected));
    } else {
      const { report, proposals } = await planRuleProposals(db, text, { ignoreExtraColumns });
      if (args.apply && !report.rejected) await applyRuleProposals(db, proposals);
      console.log(formatReport('Transactions -> proposed category rules (nothing posted)', report, args.apply && !report.rejected));
    }
  });
}

main().catch(() => die('The import stopped with an error. Nothing further was attempted. Re-run without --apply to see the summary.'));
