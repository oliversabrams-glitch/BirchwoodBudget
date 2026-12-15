/** Test helpers: a scripted fake LLM (no network, no key). Not imported by app code. */
import type Anthropic from '@anthropic-ai/sdk';
import type { AgentLLM, AgentLLMParams } from '@/lib/anthropic/client';

export type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown };

export function message(content: Block[], stopReason: Anthropic.StopReason): Anthropic.Message {
  return { id: 'msg_test', type: 'message', role: 'assistant', model: 'fake', content, stop_reason: stopReason, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } as unknown as Anthropic.Message;
}

export const toolUse = (id: string, name: string, input: unknown): Block => ({ type: 'tool_use', id, name, input });
export const callTools = (...blocks: Block[]) => message(blocks, 'tool_use');
export const finalAnswer = (answer: string, figures: { label: string; pence: number; transactionIds: string[] }[], id = 'toolu_final') =>
  message([toolUse(id, 'final_answer', { answer, figures })], 'tool_use');

export class FakeLLM implements AgentLLM {
  /** Deep copies of every request, taken at call time (the loop mutates its messages array afterwards). */
  calls: AgentLLMParams[] = [];
  constructor(private script: (Anthropic.Message | Error | ((p: AgentLLMParams) => Anthropic.Message))[]) {}
  async createMessage(p: AgentLLMParams): Promise<Anthropic.Message> {
    this.calls.push(structuredClone(p));
    const next = this.script[Math.min(this.calls.length - 1, this.script.length - 1)];
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(p) : next;
  }
}
