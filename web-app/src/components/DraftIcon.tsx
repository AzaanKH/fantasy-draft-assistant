import type * as React from 'react';
import draftMark from '@/assets/football/draft-mark.svg?no-inline';

export function DraftMark(): React.ReactElement {
  return <img src={draftMark} width="32" height="32" alt="" className="shrink-0" />;
}

// The same play, jersey and board symbols identify a view wherever it opens.
const symbols = {
  draft: <>
    <rect x="2.5" y="4" width="19" height="16" rx="2.5" />
    <path d="M3 10h18M9 4v16m6-16v16" />
    <path d="M3 5h6v5H3zm12 5h6v9h-6z" fill="currentColor" fillOpacity=".32" stroke="none" />
  </>,
  assistant: <>
    <circle cx="5.5" cy="18.5" r="3" fill="currentColor" fillOpacity=".16" />
    <path d="M8.5 18.5h1a5 5 0 0 0 5-5v-4l6-6m-6 0h6v6M3 4l5 5M3 9l5-5" />
  </>,
  roster: <>
    <path d="m8 3-6 3 1.5 5L6 10v10.5h12V10l2.5 1L22 6l-6-3a4 4 0 0 1-8 0Z" fill="currentColor" fillOpacity=".13" />
    <path d="m10.5 11 2-1v6" />
  </>,
  queue: <>
    <path d="M9 6h12M9 12h9M9 18h6" />
    <path d="M4 6h.1M4 12h.1M4 18h.1" strokeWidth="3.4" />
  </>,
  tiers: <>
    <path d="m2 7 10-5 10 5-10 5-10-5Z" fill="currentColor" fillOpacity=".2" />
    <path d="m2 12 10 5 10-5M2 17l10 5 10-5" />
  </>,
};

export function DraftIcon({ name, className }: {
  readonly name: keyof typeof symbols;
  readonly className?: string;
}): React.ReactElement {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {symbols[name]}
    </svg>
  );
}
