import * as React from 'react';

/** What the dock below the Suggestions list shows: Roster needs, or the queue, upcoming picks and roster. */
export type AssistantDock = 'roster' | 'queue';

export const ASSISTANT_DOCK_STORAGE_KEY = 'fantasy-draft:assistant-dock';
const DEFAULT_DOCK: AssistantDock = 'roster';

const listeners = new Set<() => void>();
/** The session's choice when storage is unavailable, so the switch still works until the page reloads. */
let memoryDock: AssistantDock | null = null;

function isDock(value: unknown): value is AssistantDock {
  return value === 'roster' || value === 'queue';
}

export function readAssistantDock(): AssistantDock {
  try {
    const stored = window.localStorage.getItem(ASSISTANT_DOCK_STORAGE_KEY);
    if (isDock(stored)) return stored;
  } catch {
    // Blocked storage falls back to this session's choice.
  }
  return memoryDock ?? DEFAULT_DOCK;
}

export function storeAssistantDock(dock: AssistantDock): void {
  memoryDock = dock;
  try {
    window.localStorage.setItem(ASSISTANT_DOCK_STORAGE_KEY, dock);
  } catch {
    // The in-memory choice still applies for this session.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent): void => { if (event.key === ASSISTANT_DOCK_STORAGE_KEY) listener(); };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

/**
 * The viewer's remembered dock. `opensRoster`: the Assistant was opened asking for Roster needs (a navigation or
 * history entry for the roster lens), which shows it until the viewer switches, without overwriting the choice.
 */
export function useAssistantDock(opensRoster = false): readonly [AssistantDock, (dock: AssistantDock) => void] {
  const stored = React.useSyncExternalStore(subscribe, readAssistantDock, () => DEFAULT_DOCK);
  const [forced, setForced] = React.useState(opensRoster);
  const setDock = React.useCallback((dock: AssistantDock) => {
    setForced(false);
    storeAssistantDock(dock);
  }, []);
  return [forced ? 'roster' : stored, setDock];
}
