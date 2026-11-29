// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'fantasy-draft:assistant-dock';

// Fresh module state per test: the in-memory choice is module-level.
async function load(): Promise<typeof import('./assistant-dock-preference')> {
  vi.resetModules();
  return import('./assistant-dock-preference');
}

beforeEach(() => { window.localStorage.removeItem(KEY); });
afterEach(() => { vi.restoreAllMocks(); });

describe('assistant dock preference', () => {
  it('defaults to Roster needs and remembers a switch', async () => {
    const { readAssistantDock, storeAssistantDock } = await load();
    expect(readAssistantDock()).toBe('roster');
    storeAssistantDock('queue');
    expect(window.localStorage.getItem(KEY)).toBe('queue');
    expect((await load()).readAssistantDock()).toBe('queue');
  });

  it('still switches when storage refuses the write over an older stored choice', async () => {
    window.localStorage.setItem(KEY, 'roster');
    const { readAssistantDock, storeAssistantDock } = await load();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); });
    storeAssistantDock('queue');
    expect(readAssistantDock()).toBe('queue');
  });

  it('reads a newer choice another tab stored after this one', async () => {
    const { readAssistantDock, storeAssistantDock } = await load();
    storeAssistantDock('queue');
    window.localStorage.setItem(KEY, 'roster');
    expect(readAssistantDock()).toBe('roster');
  });
});
