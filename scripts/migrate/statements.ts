/**
 * Push a folder of statement files through the new import pipeline. They are STAGED only: you review and approve
 * each one on the Import screen. This script never approves anything.
 *   pnpm migrate:statements <folder> --user <uuid> [--apply]
 * Dry run by default (counts files, stages nothing). Never contacts any network service.
 */
import { applyStatements, planStatements } from '../../src/features/migration/statements';
import { formatReport } from '../../src/features/migration/report';
import { die, parseCommon, withDb } from './cli';

const USAGE = `Usage: pnpm migrate:statements <folder> --user <uuid> [--apply]
Without --apply nothing is staged (dry run). Statements are never approved by this script.`;

async function main() {
  const args = parseCommon(process.argv.slice(2), USAGE);
  const { report, files } = await planStatements(args.file);
  if (report.rejected || !args.apply) {
    console.log(formatReport('Statements -> Import screen (staged, not approved)', report, false));
    return;
  }
  await withDb(args.userId, async (db) => {
    const done = await applyStatements(db, files);
    console.log(formatReport('Statements -> Import screen (staged, not approved)', done, true));
  });
}

main().catch(() => die('The import stopped with an error. Nothing further was attempted. Re-run without --apply to see the summary.'));
