import ImportScreen from '@/features/import/ImportScreen';

export default async function Page({ searchParams }: { searchParams: Promise<{ statement?: string; step?: string }> }) {
  const sp = await searchParams;
  return <ImportScreen statementId={sp.statement} step={sp.step} />;
}
