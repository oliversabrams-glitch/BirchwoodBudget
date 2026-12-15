/**
 * The ONE module that talks to the Anthropic API. Server only.
 *
 * - The key comes from ANTHROPIC_API_KEY and the model ONLY from ANTHROPIC_MODEL (binding rule 6). No model name
 *   is written anywhere in the source tree, not even as a default.
 * - Everything else depends on the narrow `AgentLLM` interface so tests inject a fake and never use the network.
 * - Request shape: no temperature / top_p / top_k, no budget_tokens, no thinking override, no assistant prefill and no
 *   forced tool_choice (current models reject these with a 400).
 */
import 'server-only';
import Anthropic from '@anthropic-ai/sdk';

export const MAX_TOKENS = 16000;

export interface AgentLLMParams {
  system: string;
  messages: Anthropic.MessageParam[];
  tools: Anthropic.Tool[];
}

/** The only thing the agent needs from the API. */
export interface AgentLLM {
  createMessage(params: AgentLLMParams): Promise<Anthropic.Message>;
}

/** True only when BOTH the key and the model are set. Otherwise nothing may call the API. */
export function isAgentConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY?.trim()) && Boolean(env.ANTHROPIC_MODEL?.trim());
}

/** The real client, or null when not configured. */
export function getAgentLLM(env: NodeJS.ProcessEnv = process.env): AgentLLM | null {
  if (!isAgentConfigured(env)) return null;
  const model = env.ANTHROPIC_MODEL!.trim();
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY!.trim() });
  return {
    createMessage: (p) =>
      client.messages.create({ model, max_tokens: MAX_TOKENS, system: p.system, messages: p.messages, tools: p.tools }),
  };
}

/** A short, user-facing message for an API failure. Never includes keys or raw bodies. */
export function describeApiError(e: unknown, agentName = 'Birch'): string {
  if (e instanceof Anthropic.RateLimitError) return `${agentName} is being rate limited. Try again in a minute.`;
  if (e instanceof Anthropic.AuthenticationError) return `${agentName} could not sign in to the AI service. Check ANTHROPIC_API_KEY.`;
  if (e instanceof Anthropic.APIError) return `${agentName} could not reach the AI service (error ${e.status ?? 'unknown'}). Try again later.`;
  return `${agentName} hit a problem answering that.`;
}
