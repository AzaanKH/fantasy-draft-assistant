import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gateWorkspaces, vmTestWorkspaces } from '../gate-workspaces.js';
import { validWorkspaceLint } from './check-workspace-gates.mjs';

describe('workspace lint execution contract', () => {
  it.each(['node ../scripts/lint.mjs scripts', 'pnpm node ../scripts/lint.mjs scripts', 'pnpm exec node ../scripts/lint.mjs scripts'])('accepts %s', command => {
    expect(validWorkspaceLint(command, 'scripts')).toBe(true);
  });
  it.each(['echo ok', 'echo scripts/lint.mjs', 'echo node ../scripts/lint.mjs scripts',
    'node ../scripts/lint.mjs web-app', 'node ../scripts/lint.mjs', 'node other.mjs scripts',
    'false || node ../scripts/lint.mjs scripts', 'node ../scripts/lint.mjs scripts; echo ok', 'pnpm exec echo ../scripts/lint.mjs scripts'])('rejects %s', command => {
    expect(validWorkspaceLint(command, 'scripts')).toBe(false);
  });
});

describe('workspace test scripts', () => {
  it('run every Vitest project of their workspace, including tests kept in real processes', () => {
    for (const { directory } of gateWorkspaces) {
      const manifest = JSON.parse(readFileSync(new URL(`../${directory}/package.json`, import.meta.url), 'utf8'));
      const named = [...(manifest.scripts.test ?? '').matchAll(/--project (\S+)/g)].map(match => match[1]);
      const split = Object.hasOwn(vmTestWorkspaces, directory);
      expect(named, directory).toEqual(split ? [directory, `${directory}-process`] : [directory]);
    }
  });
});
