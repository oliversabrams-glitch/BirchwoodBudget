import BudgetScreen from '@/features/budget/BudgetScreen';

export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; cycle?: string }> }) {
  return <BudgetScreen searchParams={await searchParams} />;
}
