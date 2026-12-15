import Link from 'next/link';
import { Card, ScreenHeader } from '@/components/ui';
import { getDb } from '@/lib/db';
import { listCategoryTree } from './categories-repo';
import { CategoryTree } from './CategoryTree';
import { RulesTable } from './RulesTable';
import { TagsList } from './TagsList';
import { countOpenReview } from './review';
import { listRules } from './rules-repo';
import { listTags } from './tags';
import styles from './categories.module.css';

/** Categories: two-level tree with buckets, the rules engine, tags, and the count waiting for review. */
export default async function CategoriesScreen() {
  const db = await getDb();
  const [tree, rules, tags, review] = await Promise.all([
    listCategoryTree(db, { includeArchived: true }),
    listRules(db),
    listTags(db),
    countOpenReview(db),
  ]);
  return (
    <div className="stack">
      <ScreenHeader
        title="Categories"
        subtitle="Two levels: a category with a bucket, and optional sub-categories. Rules file new transactions; anything they do not match waits for your review."
      />
      <Card tone={review > 0 ? 'warn' : 'default'}>
        <div className={styles.reviewRow}>
          <div>
            <h2 className="h" style={{ fontSize: 17 }}>Needs review</h2>
            <p className="muted">
              {review === 0 ? 'Nothing is waiting.' : `${review} transaction${review === 1 ? '' : 's'} no rule matched. They are never guessed.`}
            </p>
          </div>
          <Link href="/import" className={styles.reviewLink}>{review} to review</Link>
        </div>
      </Card>
      <Card>
        <h2 className="h" style={{ fontSize: 17 }}>Categories and buckets</h2>
        <CategoryTree tree={tree} />
      </Card>
      <Card>
        <h2 className="h" style={{ fontSize: 17 }}>Rules</h2>
        <p className="muted" style={{ margin: '4px 0 10px' }}>
          The first matching rule wins, top to bottom. Rules you teach by correcting a transaction sit above the seeded ones.
        </p>
        <RulesTable rules={rules} tree={tree.filter((c) => !c.archived)} />
      </Card>
      <Card>
        <h2 className="h" style={{ fontSize: 17 }}>Tags</h2>
        <p className="muted" style={{ margin: '4px 0 10px' }}>Tags cut across categories (for example a trip or a gift).</p>
        <TagsList tags={tags} />
      </Card>
    </div>
  );
}
