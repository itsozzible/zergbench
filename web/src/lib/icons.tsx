import type { ReactElement } from 'react';

const paths = {
  play: (
    <path
      fill="currentColor"
      stroke="none"
      d="M6 4.1v15.8a1 1 0 0 0 1.54.83l12.4-7.9a1 1 0 0 0 0-1.66L7.54 3.27A1 1 0 0 0 6 4.1"
    />
  ),
  pause: <path strokeWidth="4" d="M8 5v14m8-14v14" />,
  sound: <path d="M3 9h4l5-4v14l-5-4H3zM16 9a5 5 0 0 1 0 6m2-9a9 9 0 0 1 0 12" />,
  mute: <path d="M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5" />,
  replay: <path d="M3.5 11a8.5 8.5 0 1 1 2.3 7M3.5 5v6h6" />,
  arrow: <path d="M4 12h16m-7-7 7 7-7 7" />,
  back: <path d="M20 12H4m7-7-7 7 7 7" />,
  skip: <path d="m5 5 10 7-10 7zM19 5v14" />,
  close: <path d="m5 5 14 14M19 5 5 19" />,
  check: <path d="m4 12 5 5L20 6" />,
  keys: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M9 15h6" />
    </>
  ),
  full: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5" />,
  moon: <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
    </>
  ),
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.9"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

export function Diamond(): ReactElement {
  return (
    <svg width="14" height="18" viewBox="0 0 18 20" fill="currentColor" aria-hidden="true">
      <path d="M9 0Q9 10 18 10Q9 10 9 20Q9 10 0 10Q9 10 9 0Z" />
    </svg>
  );
}
