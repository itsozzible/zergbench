import type { Metadata } from 'next';
import { Methodology } from '@/arena/methodology';

export const metadata: Metadata = {
  title: 'Methodology',
  description:
    'How ZergBench works: one prompt per pair of edits, blind A/B matchups, your vote and win rate scoring.',
  alternates: { canonical: '/methodology' },
};

export default function MethodologyPage() {
  return <Methodology />;
}
