/** Public surface of the agent lane. */
import { getAgentLLM, isAgentConfigured } from '@/lib/anthropic/client';
import { getSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { runAsk } from './ask';
import type { AskResult } from './types';

export { writeCloseRecap, latestRecap, computeRecapFacts, templateRecap } from './recap';
export { loadNeedsYou } from './needs';
export { decideProposal, listPendingProposals, proposeRulesFromCorrections } from './proposals';
export { handStatementToAgent } from './statement';
export { isAgentConfigured };

/** Ask Birch. Not configured = no API call at all. */
export async function askAgent(db: Db, question: string): Promise<AskResult> {
  return runAsk(db, getAgentLLM(), question);
}

export async function agentName(db: Db): Promise<string> {
  return getSetting(db, 'agent_name');
}
