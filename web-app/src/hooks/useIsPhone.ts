import * as React from 'react';

/** Below Tailwind's sm breakpoint: one screen per task, switched by PhoneTabBar. Keep in step with phone.css. */
const PHONE_QUERY = '(max-width: 639px)';

function phoneMedia(): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_QUERY) : null;
}

function subscribe(listener: () => void): () => void {
  const media = phoneMedia();
  media?.addEventListener('change', listener);
  return () => { media?.removeEventListener('change', listener); };
}

export function useIsPhone(): boolean {
  return React.useSyncExternalStore(subscribe, () => phoneMedia()?.matches ?? false, () => false);
}
