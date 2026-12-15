import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotImplemented } from '@/lib/types';

const { stageUpload, approveStatement } = vi.hoisted(() => ({ stageUpload: vi.fn(), approveStatement: vi.fn() }));
vi.mock('@/features/import/api', () => ({ stageUpload, approveStatement }));

import { applyStatements, planStatements } from './statements';
import { setup } from './testkit';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'bb-mig-'));
  stageUpload.mockReset();
  approveStatement.mockReset();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('statements re-run', () => {
  it('dry run counts files, ignores other types, and stages nothing', async () => {
    await writeFile(path.join(dir, 'a.pdf'), 'one');
    await writeFile(path.join(dir, 'b.CSV'), 'two');
    await writeFile(path.join(dir, 'notes.txt'), 'x');
    const { report, files } = await planStatements(dir);
    expect(files).toHaveLength(2);
    expect(report.writes['statements staged for review (not approved)']).toBe(2);
    expect(report.notes.join(' ')).toMatch(/1 item\(s\) ignored/);
    expect(stageUpload).not.toHaveBeenCalled();
  });

  it('rejects an empty or unreadable folder', async () => {
    expect((await planStatements(dir)).report.rejected).toMatch(/no \.pdf or \.csv/);
    expect((await planStatements(path.join(dir, 'missing'))).report.rejected).toMatch(/cannot read/);
  });

  it('stages each distinct file through stageUpload and never approves', async () => {
    await writeFile(path.join(dir, 'a.pdf'), 'one');
    await writeFile(path.join(dir, 'b.pdf'), 'two');
    await writeFile(path.join(dir, 'c.pdf'), 'one'); // same bytes as a.pdf
    stageUpload.mockResolvedValue({ statementId: 'x' });
    const { db } = await setup();
    const { files } = await planStatements(dir);
    const report = await applyStatements(db, files);
    expect(stageUpload).toHaveBeenCalledTimes(2);
    expect(stageUpload.mock.calls[0][1]).toMatchObject({ fileName: 'a.pdf' });
    expect(stageUpload.mock.calls[0][1].bytes).toBeInstanceOf(Uint8Array);
    expect(approveStatement).not.toHaveBeenCalled();
    expect(report.writes['statements staged for review (not approved)']).toBe(2);
    expect(report.skips.same_file_content_as_an_earlier_file).toEqual([3]);
  });

  it('reports positions (not file names) for failures and keeps going', async () => {
    await writeFile(path.join(dir, 'secret-name-1.pdf'), 'one');
    await writeFile(path.join(dir, 'secret-name-2.pdf'), 'two');
    stageUpload.mockRejectedValueOnce(new NotImplemented('import.stageUpload')).mockRejectedValueOnce(new Error('boom secret-name-2'));
    const { db } = await setup();
    const report = await applyStatements(db, (await planStatements(dir)).files);
    expect(report.skips.import_pipeline_not_available_yet).toEqual([1]);
    expect(report.skips.stage_failed).toEqual([2]);
    expect(JSON.stringify(report)).not.toMatch(/secret-name/);
  });
});
