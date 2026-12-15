'use server';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import { decideProposal, type Decision } from './proposals';

/** The human's decision on a proposal. Nothing else in the agent lane can change a proposal's status. */
export async function decideProposalAction(proposalId: string, decision: Decision): Promise<{ error: string | null }> {
  if (decision !== 'approve' && decision !== 'reject') return { error: 'Unknown decision' };
  try {
    await decideProposal(await getDb(), proposalId, decision);
    revalidatePath('/', 'layout');
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Something went wrong' };
  }
}
