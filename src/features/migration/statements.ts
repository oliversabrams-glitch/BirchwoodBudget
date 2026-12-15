/**
 * Statement re-run: push each file in a directory through the new import pipeline (`stageUpload`). It NEVER
 * approves and never posts: statements land in the Import screen for review. Reads local files only.
 * Reports use positions (file 1, file 2 ...), not file names.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { stageUpload } from '@/features/import/api';
import type { Db } from '@/lib/db/types';
import { emptyReport, skip, type ImportReport } from './report';

const ACCEPTED = new Set(['.pdf', '.csv']);

export async function listStatementFiles(dir: string): Promise<{ files: string[]; ignored: number }> {
  const names = (await readdir(dir)).sort();
  const files: string[] = [];
  let ignored = 0;
  for (const n of names) {
    const full = path.join(dir, n);
    if ((await stat(full)).isFile() && ACCEPTED.has(path.extname(n).toLowerCase())) files.push(full);
    else ignored++;
  }
  return { files, ignored };
}

export async function planStatements(dir: string): Promise<{ report: ImportReport; files: string[] }> {
  let listed;
  try {
    listed = await listStatementFiles(dir);
  } catch {
    return { report: { ...emptyReport(), rejected: 'cannot read that folder' }, files: [] };
  }
  const report = emptyReport();
  report.writes['statements staged for review (not approved)'] = listed.files.length;
  if (listed.ignored) report.notes.push(`${listed.ignored} item(s) ignored (only .pdf and .csv files are staged)`);
  if (listed.files.length === 0) report.rejected = 'no .pdf or .csv statement files found in that folder';
  return { report, files: listed.files };
}

export async function applyStatements(db: Db, files: string[]): Promise<ImportReport> {
  const report = emptyReport();
  let staged = 0;
  const seen = new Set<string>();
  for (let i = 0; i < files.length; i++) {
    const bytes = new Uint8Array(await readFile(files[i]));
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (seen.has(sha)) { skip(report, 'same_file_content_as_an_earlier_file', i + 1); continue; }
    seen.add(sha);
    try {
      await stageUpload(db, { fileName: path.basename(files[i]), bytes });
      staged++;
    } catch (e) {
      const nm = e instanceof Error ? e.name : 'Error';
      skip(report, nm === 'NotImplemented' ? 'import_pipeline_not_available_yet' : 'stage_failed', i + 1);
    }
  }
  report.writes['statements staged for review (not approved)'] = staged;
  return report;
}
