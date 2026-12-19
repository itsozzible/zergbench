import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@/lib/icons';

export const metadata: Metadata = { title: 'Not found' };

export default function NotFound() {
  return (
    <section className="content">
      <h1>Not found</h1>
      <p>There is no page at this address.</p>
      <div className="fineprint">
        <Link href="/">
          <Icon name="back" size={16} /> Back to arena
        </Link>
      </div>
    </section>
  );
}
