import { useViewParam } from '@/lib/use-view-param';
import * as React from 'react';

/** What the dock below the Suggestions list shows: Roster needs, or the queue, upcoming picks and roster. */
export type AssistantDock = 'roster' | 'queue';

export const ASSISTANT_DOCK_STORAGE_KEY = 'fantasy-draft:assistant-dock';
const DEFAULT_DOCK: AssistantDock = 'roster';

const listeners = new Set<() => void>();
/** This tab's choice when storage refused it, so the switch still works until the page reloads. */
let memoryDock: AssistantDock | null = null;

function isDock(value: unknown): value is AssistantDock {
  return value === 'roster' || value === 'queue';
}

export function readAssistantDock(): AssistantDock {
  // This tab's own choice wins, so a write that storage refused never leaves an older stored value in charge.
  if (memoryDock) return memoryDock;
  try {
    const stored = window.localStorage.getItem(ASSISTANT_DOCK_STORAGE_KEY);
    if (isDock(stored)) return stored;
  } catch {
    // Blocked storage falls back to the default.
  }
  return DEFAULT_DOCK;
}

export function storeAssistantDock(dock: AssistantDock): void {
  try {
    window.localStorage.setItem(ASSISTANT_DOCK_STORAGE_KEY, dock);
    // Stored: storage is the source of truth, so another tab's later choice is read on the next visit.
    memoryDock = null;
  } catch {
    // Refused: this tab's choice applies for the session.
    memoryDock = dock;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab's choice applies here too.
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== ASSISTANT_DOCK_STORAGE_KEY) return;
    memoryDock = null;
    listener();
  };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

/**
 * The viewer's remembered dock. `opensRoster`: the Assistant was opened asking for Roster needs (a navigation or
 * history entry for the roster lens), which shows it until the viewer switches, without overwriting the choice.
 */
export function useAssistantDock(opensRoster = false): readonly [AssistantDock, (dock: AssistantDock) => void] {
  const stored = React.useSyncExternalStore(subscribe, readAssistantDock, () => DEFAULT_DOCK);
  const [view, setView] = useViewParam<AssistantDock>('dock', opensRoster ? 'roster' : stored, ['roster', 'queue']);
  const setDock = React.useCallback((dock: AssistantDock) => {
    setView(dock);
    storeAssistantDock(dock);
  }, [setView]);
  return [view, setDock];
}
