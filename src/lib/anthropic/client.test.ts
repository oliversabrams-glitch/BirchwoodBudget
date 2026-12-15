import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ ctorArgs: [] as unknown[], createArgs: [] as Record<string, unknown>[] }));
vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error { status = 500; }
  class RateLimitError extends APIError {}
  class AuthenticationError extends APIError {}
  class Anthropic {
    static APIError = APIError;
    static RateLimitError = RateLimitError;
    static AuthenticationError = AuthenticationError;
    constructor(o: unknown) { sdk.ctorArgs.push(o); }
    messages = { create: async (a: Record<string, unknown>) => { sdk.createArgs.push(a); return { content: [], stop_reason: 'end_turn' }; } };
  }
  return { default: Anthropic };
});

import Anthropic from '@anthropic-ai/sdk';
import { describeApiError, getAgentLLM, isAgentConfigured, MAX_TOKENS } from './client';

beforeEach(() => { sdk.ctorArgs.length = 0; sdk.createArgs.length = 0; });

describe('configuration', () => {
  it('needs BOTH a key and a model', () => {
    expect(isAgentConfigured({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'm' } as never)).toBe(true);
    expect(isAgentConfigured({ ANTHROPIC_API_KEY: 'k' } as never)).toBe(false);
    expect(isAgentConfigured({ ANTHROPIC_MODEL: 'm' } as never)).toBe(false);
    expect(isAgentConfigured({ ANTHROPIC_API_KEY: ' ', ANTHROPIC_MODEL: 'm' } as never)).toBe(false);
    expect(isAgentConfigured({} as never)).toBe(false);
  });

  it('not configured: no client is built at all', () => {
    expect(getAgentLLM({} as never)).toBeNull();
    expect(sdk.ctorArgs).toHaveLength(0);
  });

  it('the model sent is exactly the ANTHROPIC_MODEL value, with none of the parameters current models reject', async () => {
    const llm = getAgentLLM({ ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_MODEL: 'model-from-env' } as never)!;
    await llm.createMessage({ system: 's', messages: [{ role: 'user', content: 'hi' }], tools: [] });
    expect(sdk.ctorArgs).toEqual([{ apiKey: 'test-key' }]);
    const a = sdk.createArgs[0];
    expect(a.model).toBe('model-from-env');
    expect(a.max_tokens).toBe(MAX_TOKENS);
    expect(MAX_TOKENS).toBe(16000);
    for (const banned of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice', 'budget_tokens']) expect(a, banned).not.toHaveProperty(banned);
    const msgs = a.messages as { role: string }[];
    expect(msgs[msgs.length - 1].role).toBe('user'); // no assistant prefill
  });
});

describe('describeApiError', () => {
  it('uses typed SDK errors and never leaks the raw message', () => {
    const make = (C: unknown) => new (C as new () => Error)();
    const rl = Object.assign(make(Anthropic.RateLimitError), { message: 'secret detail' });
    expect(describeApiError(rl)).toMatch(/rate limited/);
    expect(describeApiError(make(Anthropic.AuthenticationError))).toMatch(/ANTHROPIC_API_KEY/);
    expect(describeApiError(make(Anthropic.APIError))).toMatch(/error 500/);
    expect(describeApiError(new Error('sk-leak'), 'Maple')).toBe('Maple hit a problem answering that.');
    expect(describeApiError(rl)).not.toContain('secret detail');
  });
});

describe('no model name in the source tree (binding rule 6)', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = path.join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|css|json|sql)$/.test(n) && !/\.test\.tsx?$/.test(n)) files.push(p);
    }
  };
  walk(root);
  // Built from parts so this file does not contain what it forbids.
  const family = ['cla', 'ude-'].join('');
  const names = ['op' + 'us', 'son' + 'net', 'hai' + 'ku'];
  const re = new RegExp(`${family}[a-z0-9]|(${names.join('|')})[- ]?\\d|\\bgpt-\\d`, 'i');

  it('scans a meaningful number of files', () => expect(files.length).toBeGreaterThan(100));

  it('no source file names a model', () => {
    const hits = files.filter((f) => re.test(readFileSync(f, 'utf8'))).map((f) => path.relative(root, f));
    expect(hits).toEqual([]);
  });

  it('the only reader of ANTHROPIC_MODEL is the Anthropic module', () => {
    const users = files.filter((f) => readFileSync(f, 'utf8').includes('ANTHROPIC_MODEL')).map((f) => path.relative(root, f));
    expect(users).toEqual(['lib/anthropic/client.ts']);
  });
});
