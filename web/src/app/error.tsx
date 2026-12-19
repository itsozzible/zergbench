'use client';

import Link from 'next/link';
import { Icon } from '@/lib/icons';

export default function RouteError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <section className="content">
      <h1>Something went wrong</h1>
      <p>This page hit an error. The votes you have cast are saved.</p>
      <div className="fineprint">
        <button type="button" onClick={reset}>
          <Icon name="replay" size={16} /> Try again
        </button>
        <Link href="/">
          Back to arena <Icon name="arrow" size={16} />
        </Link>
      </div>
    </section>
  );
}
