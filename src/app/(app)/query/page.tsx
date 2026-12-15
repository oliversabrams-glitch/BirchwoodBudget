import QueryScreen from '@/features/query/QueryScreen';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <QueryScreen searchParams={await searchParams} />;
}
