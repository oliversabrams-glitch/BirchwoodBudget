import PotsScreen from '@/features/pots/PotsScreen';

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return <PotsScreen error={typeof error === 'string' ? error : undefined} />;
}
