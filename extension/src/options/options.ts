import { http } from '@fantasy-draft/shared/http';
import { DEFAULT_SYNC_SERVER_URL, STORAGE_KEYS } from '../shared/types';
import { localSyncBase } from '../shared/local-urls';

const form = document.getElementById('pair-form') as HTMLFormElement;
const input = document.getElementById('pair-token') as HTMLInputElement;
const status = document.getElementById('pair-status') as HTMLParagraphElement;
const forget = document.getElementById('forget-pairing') as HTMLButtonElement;

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void pair();
});

async function pair(): Promise<void> {
  const token = input.value.trim();
  input.value = '';
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(token)) {
    status.textContent = 'Paste the complete pairing token.';
    return;
  }
  const button = form.querySelector('button') as HTMLButtonElement;
  button.disabled = true;
  status.textContent = 'Checking the local connection…';
  try {
    await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    const stored = await chrome.storage.local.get(STORAGE_KEYS.SYNC_SERVER_URL);
    const base = localSyncBase(String(stored[STORAGE_KEYS.SYNC_SERVER_URL] ?? DEFAULT_SYNC_SERVER_URL));
    await http.json(`${base}/api/auth/check`, value => {
      if (typeof value !== 'object' || value === null || !('ok' in value) || value.ok !== true) {
        throw new Error('Pairing rejected');
      }
      return { ok: true };
    }, { timeoutMs: 5000, retries: 0, retryAfter: true }, { init: {
      headers: { 'X-Sync-Token': token }, redirect: 'error',
    } });
    await chrome.storage.local.set({ [STORAGE_KEYS.SYNC_TOKEN]: token });
    forget.hidden = false;
    status.textContent = 'Paired. Refresh your draft tab to connect.';
  } catch {
    status.textContent = 'Could not pair. Start Draft Assistant and try a new token.';
  } finally {
    button.disabled = false;
  }
}

forget.addEventListener('click', () => {
  void chrome.storage.local.remove(STORAGE_KEYS.SYNC_TOKEN).then(() => {
    forget.hidden = true;
    status.textContent = 'Pairing removed.';
  });
});

void chrome.storage.local.get(STORAGE_KEYS.SYNC_TOKEN).then((stored) => {
  forget.hidden = !stored[STORAGE_KEYS.SYNC_TOKEN];
  if (!forget.hidden) status.textContent = 'Extension paired.';
});
