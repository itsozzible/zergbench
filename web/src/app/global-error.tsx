'use client';

import type { CSSProperties } from 'react';

const page: CSSProperties = {
  margin: 0,
  minHeight: '100dvh',
  display: 'grid',
  placeContent: 'center',
  justifyItems: 'start',
  gap: 16,
  padding: '0 8vw',
  background: '#f3f6ff',
  color: '#0a134c',
  fontFamily: 'system-ui, sans-serif',
};
const action: CSSProperties = {
  font: 'inherit',
  fontWeight: 700,
  padding: '12px 18px',
  border: 0,
  background: '#243bfa',
  color: '#fff',
  cursor: 'pointer',
};

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={page}>
        <title>ZergBench · Error</title>
        <h1 style={{ margin: 0, fontSize: 'clamp(34px, 6vw, 72px)', letterSpacing: '-0.05em' }}>
          Something went wrong
        </h1>
        <p style={{ margin: 0 }}>ZergBench could not load this page.</p>
        <button type="button" style={action} onClick={reset}>
          Try again
        </button>
      </body>
    </html>
  );
}
