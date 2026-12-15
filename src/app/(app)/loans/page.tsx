import LoansScreen from '@/features/loans/LoansScreen';

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return <LoansScreen error={typeof error === 'string' ? error : undefined} />;
}
