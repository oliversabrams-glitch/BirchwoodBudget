import Link from 'next/link';
import { Badge, Button, Card } from '@/components/ui';
import { isDemoMode } from '@/lib/config';
import { getDb } from '@/lib/db';
import { isAgentConfigured } from '@/lib/anthropic/client';
import { getSetting } from '@/lib/data/settings';
import { AskBox } from './AskBox';
import { ProposalButtons } from './ProposalButtons';
import { loadNeedsYou, type NeedItem } from './needs';
import { latestRecap, type Recap } from './recap';
import styles from './agent.module.css';

export const SUGGESTED_QUESTIONS = [
  'How much did I spend on groceries last cycle?',
  'Which categories are over budget this cycle?',
  'What subscriptions am I paying for?',
  'How much is left on my loans?',
];

/** The right-hand panel: Needs you, the monthly recap, Ask, and hand-a-statement. Stacks below content on phones. */
export default async function AgentPanel() {
  const db = await getDb();
  const name = await getSetting(db, 'agent_name');
  const configured = isAgentConfigured();
  let needs: NeedItem[] = [];
  let recap: Recap | null = null;
  let loadError = false;
  try {
    [needs, recap] = await Promise.all([loadNeedsYou(db), latestRecap(db)]);
  } catch {
    loadError = true;
  }

  return (
    <div className={styles.panel}>
      <Card>
        <h2 className={styles.h2}>Needs you</h2>
        {loadError ? (
          <p className="muted" style={{ marginTop: 8 }}>{name} could not load this list. Try reloading.</p>
        ) : needs.length === 0 ? (
          <p className="muted" style={{ marginTop: 8 }}>Nothing needs you right now.</p>
        ) : (
          <ul className={styles.list} style={{ marginTop: 10 }}>
            {needs.map((n) => (
              <li key={n.key} className={`${styles.need} ${styles[n.tone]}`}>
                <p className={styles.needText}>{n.text}</p>
                {n.proposal ? (
                  <>
                    {n.proposal.rationale ? <p className={styles.sub}>{n.proposal.rationale}</p> : null}
                    <ProposalButtons id={n.proposal.id} evidenceHref={n.proposal.evidenceHref} />
                  </>
                ) : (
                  <div className={styles.actions}><Button variant="ghost" href={n.href}>{n.actionLabel}</Button></div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {recap ? (
        <Card>
          <h2 className={styles.h2}>{recap.facts.cycleName} recap {recap.sample || isDemoMode() ? <Badge tone="amber">Sample</Badge> : null}</h2>
          <p className={styles.recap} style={{ marginTop: 8 }}>{recap.prose}</p>
          <p className={styles.note}>
            Worked out from your ledger{recap.source === 'model' ? `, worded by ${name} and checked` : ''}.{' '}
            <Link href={`/query?cycle=${recap.cycleId}`}>See the rows</Link>
          </p>
        </Card>
      ) : null}

      <Card>
        <h2 className={styles.h2}>Ask {name}</h2>
        <div className={styles.list} style={{ marginTop: 10 }}>
          <AskBox name={name} configured={configured} suggestions={SUGGESTED_QUESTIONS} />
          <p className="muted" style={{ margin: 0 }}>{name} reads and proposes. You approve. It never moves money.</p>
        </div>
      </Card>
    </div>
  );
}
