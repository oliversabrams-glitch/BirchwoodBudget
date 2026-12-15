import SpendingScreen from '@/features/spending/SpendingScreen';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return <SpendingScreen category={one(sp.category)} cycle={one(sp.cycle)} />;
}
