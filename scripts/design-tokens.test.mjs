import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkTokenFiles, renderTokenFiles, tokenSource } from './design-tokens.mjs';

const root = path.resolve(import.meta.dirname, '..');
const readRepo = (file) => readFile(path.join(root, file), 'utf8');

/** sRGB channels, 0 to 1. */
const rgb = (hex) => {
  const digits = hex.slice(1).length === 3 ? [...hex.slice(1)].map((digit) => digit + digit).join('') : hex.slice(1);
  return [0, 2, 4].map((offset) => parseInt(digits.slice(offset, offset + 2), 16) / 255);
};
const linear = (channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
const luminance = (color) => color.map(linear).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};
/** Euclidean distance in OKLab: about 0.02 is just noticeable. */
const distance = (a, b) => {
  const oklab = (color) => {
    const [r, g, bl] = color.map(linear);
    const [l, m, s] = [
      0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl,
      0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl,
      0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl,
    ].map(Math.cbrt);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

/** Reads the repository, with some files replaced. */
function readWith(overrides) {
  return (file) => Object.hasOwn(overrides, file) ? Promise.resolve(overrides[file]) : readRepo(file);
}

describe('design token drift check', () => {
  it('passes on the committed files', async () => {
    expect(await checkTokenFiles()).toEqual([]);
  });

  it('fails when a generated file is edited by hand', async () => {
    const web = await readRepo('web-app/src/design-tokens.css');
    const edited = web.replace('--night-accent: #03FFFA;', '--night-accent: #03FFFB;');
    expect(edited).not.toBe(web);
    expect(await checkTokenFiles(readWith({ 'web-app/src/design-tokens.css': edited }))).toEqual([
      `web-app/src/design-tokens.css does not match ${tokenSource}. Edit the token source, then run pnpm tokens:write.`,
    ]);
  });

  it('fails on every generated file when a Paper value changes without regenerating', async () => {
    const json = JSON.parse(await readRepo(tokenSource));
    json.tokens.find(({ name }) => name === '--color-position-qb').value = '#FF80AE';
    const failures = await checkTokenFiles(readWith({ [tokenSource]: JSON.stringify(json) }));
    expect(failures).toHaveLength(2);
    expect(failures.join('\n')).toContain('docs/design-system/tokens.css');
    expect(failures.join('\n')).toContain('web-app/src/design-tokens.css');
  });

  it('writes each Paper value once and resolves web references to it', async () => {
    const json = JSON.parse(await readRepo(tokenSource));
    const web = renderTokenFiles(json)['web-app/src/design-tokens.css'];
    expect(web).toContain('--night-accent: #03FFFA;');
    expect(web).toContain('--color-position-ink: #051827;');
    expect(web).toContain('--font-sans: "DM Sans", sans-serif;');
    expect(web).not.toMatch(/\{--/);
  });

  it('writes Paper\'s px type sizes as rem on the web and keeps px in the Paper theme', async () => {
    const files = renderTokenFiles(JSON.parse(await readRepo(tokenSource)));
    expect(files['web-app/src/design-tokens.css']).toContain('--text-2xs: 0.6875rem;');
    expect(files['web-app/src/design-tokens.css']).toContain('--text-2xs--line-height: 0.875rem;');
    expect(files['extension/src/sidepanel/tokens.css']).toContain('--text-sm: 0.875rem;');
    expect(files['docs/design-system/tokens.css']).toContain('--text-2xs: 11px;');
    expect(files['web-app/src/design-tokens.css']).not.toMatch(/--(text|leading)-[\w-]+: [\d.]+px/);
  });

  it('keeps the warning colour apart from the on-the-clock yellow, and readable, in every theme', async () => {
    const web = renderTokenFiles(JSON.parse(await readRepo(tokenSource)))['web-app/src/design-tokens.css'];
    const blocks = new Map([...web.matchAll(/^(\S[^{\n]*) \{\n([\s\S]*?)\n\}$/gm)].map(([, selector, body]) =>
      [selector, new Map([...body.matchAll(/^ {2}(--[\w-]+): ([^;]+);$/gm)].map(([, name, value]) => [name, value]))]));
    const themes = { light: [blocks.get('@theme')], dark: [blocks.get('.dark'), blocks.get('@theme')] };
    for (const [theme, layers] of Object.entries(themes)) {
      const color = (name) => {
        let value = layers.map((layer) => layer?.get(name)).find(Boolean);
        while (value?.startsWith('var(')) value = blocks.get(':root').get(value.slice(4, -1));
        if (!/^#[\da-f]{3,6}$/i.test(value ?? '')) throw new Error(`${theme} ${name} is not a hex colour: ${String(value)}`);
        return rgb(value);
      };
      const warning = color('--color-warning');
      expect(distance(warning, color('--color-on-clock')), `${theme} warning vs on-clock`).toBeGreaterThan(0.15);
      for (const other of ['--color-position-te', '--color-danger', '--color-primary']) {
        expect(distance(warning, color(other)), `${theme} warning vs ${other}`).toBeGreaterThan(0.08);
      }
      for (const surface of ['--color-surface', '--color-surface-raised', '--color-surface-inset']) {
        const ground = color(surface);
        expect(contrast(warning, ground), `${theme} warning on ${surface}`).toBeGreaterThanOrEqual(4.5);
        // A warning tag: the colour at 14% over the surface, with the warning as its text.
        const tag = ground.map((channel, index) => channel * 0.86 + warning[index] * 0.14);
        expect(contrast(warning, tag), `${theme} warning tag on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('rejects a reference to a token that Paper does not define', async () => {
    const json = JSON.parse(await readRepo(tokenSource));
    json.web.blocks[0].groups[0].values['--motion-ease-out'] = '{--motion-ease}';
    expect(() => renderTokenFiles(json)).toThrow('--motion-ease-out refers to unknown Paper token --motion-ease');
  });
});
