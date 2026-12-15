/**
 * Ask: a manual tool-use loop (we need logging and post-verification). The model may only call the read-only tools in
 * ./tools and must finish with `final_answer`; every figure in it is then verified against the ledger (./verify).
 */
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { describeApiError, type AgentLLM } from '@/lib/anthropic/client';
import { todayIso } from '@/lib/cycles';
import { getSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { readOnly } from './readonly';
import { AGENT_TOOLS, TOOL_BY_NAME, ToolInputError } from './tools';
import type { AskResult, CitedFigure, ToolCallLog, VerifiedFigure } from './types';
import { FactBook, findUnbackedAmounts, verifyFigures } from './verify';

export const MAX_ITERATIONS = 8;
export const MAX_QUESTION_LENGTH = 500;
export const FINAL_ANSWER = 'final_answer';

export const finalAnswerSchema = z.object({
  answer: z.string().min(1).max(4000),
  figures: z.array(z.object({
    label: z.string().min(1).max(200),
    pence: z.number().int(),
    transactionIds: z.array(z.string()).max(1000),
  }).strict()).max(40),
}).strict();

export const FINAL_ANSWER_TOOL: Anthropic.Tool = {
  name: FINAL_ANSWER,
  description:
    'Give the user your final answer. Call this exactly once, when you are done. Every amount in `answer` must also appear in `figures`, each with the ledger transaction ids it comes from.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      answer: { type: 'string', description: 'Plain-English answer. Say "I don\'t have that in the ledger" if the tools did not return it.' },
      figures: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            pence: { type: 'integer', description: 'Whole pence, exactly as a tool returned it' },
            transactionIds: { type: 'array', items: { type: 'string' }, description: 'Ids returned by tools that this figure comes from' },
          },
          required: ['label', 'pence', 'transactionIds'],
          additionalProperties: false,
        },
      },
    },
    required: ['answer', 'figures'],
    additionalProperties: false,
  },
} as Anthropic.Tool;

export function systemPrompt(agentName: string, today: string): string {
  return [
    `You are ${agentName}, a read-only assistant inside a private household budget app. Today is ${today}.`,
    'You answer questions about the user\'s own ledger using ONLY the tools provided. You cannot change anything, move money, sign in anywhere or cancel anything.',
    'Rules you must follow:',
    '- Use ONLY figures that tool results returned. Never estimate, speculate, forecast or use general knowledge for amounts.',
    '- If the tools do not return what is needed, say "I don\'t have that in the ledger" and stop. Unknown is not zero.',
    '- Money is whole pence. Money out is negative in the ledger; when you speak of spend, give the positive amount.',
    '- Finish by calling the final_answer tool once. In `figures`, list every amount you mention, with its pence exactly as a tool returned it and the transaction ids it comes from. Do not cite ids no tool returned.',
    '- Keep the answer short and plain. Do not offer to take actions; you may suggest the user look at a screen.',
  ].join('\n');
}

const NO_ANSWER = (name: string) => `${name} couldn't give a checked answer to that.`;

interface Executed { block: Anthropic.ToolUseBlock; result: Anthropic.ToolResultBlockParam; log: ToolCallLog }

async function executeTool(db: Db, block: Anthropic.ToolUseBlock, book: FactBook, today: string): Promise<Executed> {
  const tool = TOOL_BY_NAME.get(block.name);
  const fail = (msg: string): Executed => ({
    block, log: { name: block.name, input: block.input, isError: true },
    result: { type: 'tool_result', tool_use_id: block.id, is_error: true, content: msg },
  });
  if (!tool) return fail(`Unknown tool "${block.name}". Available: ${AGENT_TOOLS.map((t) => t.name).join(', ')}.`);
  try {
    const data = await readOnly(db, (t) => tool.execute(t, block.input, { book, today }));
    const text = JSON.stringify(data);
    book.see(collectIds(data));
    return {
      block, log: { name: block.name, input: block.input, isError: false },
      result: { type: 'tool_result', tool_use_id: block.id, content: text },
    };
  } catch (e) {
    return fail(e instanceof ToolInputError ? e.message : `The ${block.name} lookup failed.`);
  }
}

/** Row ids a tool showed the model (the model may only cite ids it was shown). */
function collectIds(data: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(data)) for (const x of data) collectIds(x, out);
  else if (data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data)) {
      if (k === 'transactionIds' && Array.isArray(v)) {
        for (const x of v) if (typeof x === 'string') out.add(x);
      } else if (k === 'id' && typeof v === 'string') out.add(v);
      else collectIds(v, out);
    }
  }
  return out;
}

export async function logAsk(db: Db, question: string, r: AskResult): Promise<void> {
  await db.query(
    'insert into agent_asks (question, tool_calls, outcome, answer, verification) values ($1, $2::jsonb, $3, $4, $5::jsonb)',
    [
      question.slice(0, MAX_QUESTION_LENGTH), JSON.stringify(r.toolCalls), r.outcome, r.text,
      JSON.stringify(r.figures.map((f) => ({ label: f.label, pence: f.pence, verified: f.verified, basis: f.basis, reason: f.reason, ids: f.transactionIds.length }))),
    ],
  );
}

/** Run one Ask. `llm` null = not configured: no call is made. */
export async function runAsk(db: Db, llm: AgentLLM | null, question: string, today = todayIso()): Promise<AskResult> {
  const name = await getSetting(db, 'agent_name');
  const q = question.trim();
  const done = async (r: AskResult) => {
    await logAsk(db, q || '(empty)', r);
    return r;
  };
  const base = { figures: [] as VerifiedFigure[], unbackedAmounts: [] as string[], toolCalls: [] as ToolCallLog[] };
  if (!q || q.length > MAX_QUESTION_LENGTH) {
    return { ...base, outcome: 'error', text: `Ask ${name} a question of up to ${MAX_QUESTION_LENGTH} characters.` };
  }
  if (!llm) {
    return done({ ...base, outcome: 'not_configured', text: `${name} is not configured. See Settings and the RUNBOOK to switch ${name} on.` });
  }

  const book = new FactBook();
  const toolCalls: ToolCallLog[] = [];
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: q }];
  const tools = [...AGENT_TOOLS.map((t) => t.definition), FINAL_ANSWER_TOOL];
  const system = systemPrompt(name, today);

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    let res: Anthropic.Message;
    try {
      res = await llm.createMessage({ system, messages, tools });
    } catch (e) {
      return done({ ...base, toolCalls, outcome: 'error', text: describeApiError(e, name) });
    }

    if (res.stop_reason === 'refusal') return done({ ...base, toolCalls, outcome: 'refused', text: `${name} couldn't answer that.` });
    if (res.stop_reason === 'max_tokens') {
      return done({ ...base, toolCalls, outcome: 'truncated', text: `${name}'s answer was cut off before it finished, so it was not shown. Try a narrower question.` });
    }

    messages.push({ role: 'assistant', content: res.content as Anthropic.ContentBlockParam[] });

    if (res.stop_reason === 'pause_turn') continue; // the server paused a long turn: send it back unchanged to resume

    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');

    if (res.stop_reason === 'tool_use' || uses.length > 0) {
      const results: Anthropic.ToolResultBlockParam[] = [];
      let final: { answer: string; figures: CitedFigure[] } | null = null;
      for (const block of uses) {
        if (block.name === FINAL_ANSWER) {
          const parsed = finalAnswerSchema.safeParse(block.input);
          if (parsed.success) {
            final = parsed.data;
            toolCalls.push({ name: FINAL_ANSWER, input: { figures: parsed.data.figures.length }, isError: false });
          } else {
            toolCalls.push({ name: FINAL_ANSWER, input: null, isError: true });
            results.push({ type: 'tool_result', tool_use_id: block.id, is_error: true, content: `Invalid final_answer: ${parsed.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).join('; ')}` });
          }
          continue;
        }
        const ex = await executeTool(db, block, book, today);
        toolCalls.push(ex.log);
        results.push(ex.result);
      }
      if (final) {
        const figures = await verifyFigures(db, final.figures, book);
        const unbacked = findUnbackedAmounts(final.answer, figures);
        return done({ outcome: 'answered', text: final.answer, figures, unbackedAmounts: unbacked, toolCalls });
      }
      // ALL tool results go back in ONE user message (a failed tool is is_error, never dropped).
      messages.push({ role: 'user', content: results });
      continue;
    }

    // end_turn (or similar) without final_answer: show plain text only when it contains no amounts.
    const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (text && findUnbackedAmounts(text, []).length === 0) return done({ ...base, toolCalls, outcome: 'no_answer', text });
    return done({ ...base, toolCalls, outcome: 'no_answer', text: NO_ANSWER(name) });
  }
  return done({ ...base, toolCalls, outcome: 'no_answer', text: `${NO_ANSWER(name)} It took too many steps.` });
}
