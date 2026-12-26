import * as React from 'react';

// Replace the current entry while filtering. Route changes still push their own entries.
const changed = 'draft:viewchange';

function subscribe(notify: () => void): () => void {
  window.addEventListener('popstate', notify);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener('popstate', notify);
    window.removeEventListener(changed, notify);
  };
}

function write(key: string, value: string | null): void {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  if (url.href === window.location.href) return;
  window.history.replaceState(window.history.state, '', url.href);
  window.dispatchEvent(new Event(changed));
}

export function useViewParam<T extends string | null>(
  key: string, fallback: T, choices?: readonly T[]
): readonly [T, (value: T) => void] {
  const raw = React.useSyncExternalStore(subscribe,
    () => new URLSearchParams(window.location.search).get(key), () => null);
  const value = choices ? choices.find((item) => item === raw) : raw;
  const set = React.useCallback((next: T) => { write(key, next); }, [key]);
  return [(value || fallback) as T, set];
}

export function useViewFlag(key: string): readonly [boolean, (value: boolean) => void] {
  const [value, set] = useViewParam<string>(key, '');
  return [value === '1', React.useCallback((enabled: boolean) => { set(enabled ? '1' : ''); }, [set])];
}
