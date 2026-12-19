import type { Metadata } from 'next';
import { Arena } from '@/arena/arena';
import { matchHref, schedule } from '@/arena/scoring';

interface Props {
  params: Promise<{ n: string }>;
}

export const dynamicParams = false;
export function generateStaticParams(): { n: string }[] {
  return schedule.map(({ id }) => ({ n: String(id + 1) }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = Number((await params).n) - 1;
  const slot = schedule[id];
  if (!slot) return {};
  return {
    description: `Match ${id + 1} of ${schedule.length}: two anonymous edits made from “${slot.text}” Watch both and vote for the stronger cut.`,
    alternates: { canonical: matchHref(id) },
  };
}

export default async function MatchPage({ params }: Props) {
  const { n } = await params;
  return <Arena id={Number(n) - 1} />;
}
