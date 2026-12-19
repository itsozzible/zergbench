import type { Metadata } from 'next';
import { Arena } from '@/arena/arena';

export const metadata: Metadata = { alternates: { canonical: '/' } };

export default function Home() {
  return <Arena />;
}
