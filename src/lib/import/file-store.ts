/**
 * Private storage for the original statement files (the audit trail). Path: `<owner_id>/<sha256>.<ext>`.
 * No `server-only` import here so the migration CLI can load it; the Supabase implementation uses the service-role
 * key from the environment and must only ever be constructed on the server.
 */
import { createClient } from '@supabase/supabase-js';

export interface FileStore {
  put(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  get(path: string): Promise<Uint8Array | null>;
}

export const STATEMENTS_BUCKET = 'statements';

export function storagePath(ownerId: string, sha256: string, ext: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('Invalid sha256');
  if (!/^[a-z0-9]{1,8}$/.test(ext)) throw new Error('Invalid extension');
  if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw new Error('Invalid owner id');
  return `${ownerId}/${sha256}.${ext}`;
}

export class MemoryFileStore implements FileStore {
  readonly files = new Map<string, Uint8Array>();
  async put(path: string, bytes: Uint8Array, contentType?: string): Promise<void> { void contentType; this.files.set(path, new Uint8Array(bytes)); }
  async exists(path: string): Promise<boolean> { return this.files.has(path); }
  async get(path: string): Promise<Uint8Array | null> { return this.files.get(path) ?? null; }
}

/** Supabase Storage, bucket `statements` (private). Server-side only: uses the service-role key. */
export class SupabaseFileStore implements FileStore {
  private client;
  constructor(url: string, serviceRoleKey: string) {
    this.client = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async put(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const { error } = await this.client.storage.from(STATEMENTS_BUCKET).upload(path, bytes, { contentType, upsert: false });
    // An identical file already stored under its own hash is not an error.
    if (error && !/exists|duplicate/i.test(error.message)) throw new Error(`Statement storage failed: ${error.message}`);
  }
  async exists(path: string): Promise<boolean> {
    return (await this.get(path)) !== null;
  }
  async get(path: string): Promise<Uint8Array | null> {
    const { data, error } = await this.client.storage.from(STATEMENTS_BUCKET).download(path);
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  }
}

type G = typeof globalThis & { __birchwoodFileStore?: FileStore };
const g = globalThis as G;

/** Override the store (tests, CLI). */
export function setFileStore(store: FileStore | null): void {
  g.__birchwoodFileStore = store ?? undefined;
}

/** Demo mode / tests: in memory. Live: Supabase Storage with env credentials, else a clear error (never silent loss). */
export function getFileStore(): FileStore {
  if (g.__birchwoodFileStore) return g.__birchwoodFileStore;
  if (process.env.DEMO_MODE === '1') return (g.__birchwoodFileStore = new MemoryFileStore());
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('File storage is not configured: set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or DEMO_MODE=1).');
  return (g.__birchwoodFileStore = new SupabaseFileStore(url, key));
}
