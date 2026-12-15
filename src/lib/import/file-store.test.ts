import { describe, expect, it } from 'vitest';
import { MemoryFileStore, storagePath } from './file-store';

describe('file store', () => {
  const owner = '00000000-0000-4000-8000-000000000001';
  const sha = 'a'.repeat(64);
  it('builds <owner>/<sha256>.<ext> paths and rejects anything else', () => {
    expect(storagePath(owner, sha, 'pdf')).toBe(`${owner}/${sha}.pdf`);
    expect(() => storagePath('../x', sha, 'pdf')).toThrow();
    expect(() => storagePath(owner, 'abc', 'pdf')).toThrow();
    expect(() => storagePath(owner, sha, '../pdf')).toThrow();
  });
  it('the in-memory store round-trips bytes and stores a copy', async () => {
    const s = new MemoryFileStore();
    const bytes = new Uint8Array([1, 2, 3]);
    await s.put('p', bytes, 'application/pdf');
    bytes[0] = 9;
    expect(await s.get('p')).toEqual(new Uint8Array([1, 2, 3]));
    expect(await s.exists('p')).toBe(true);
    expect(await s.get('missing')).toBeNull();
  });
});
