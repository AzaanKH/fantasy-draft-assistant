import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const baselineFile = 'eslint-baseline.json';

/** Occurrences in `head` beyond those in `base`, matched by rule and fingerprint so renamed files keep their allowance. */
export function baselineGrowth(base, head) {
  const remaining = new Map();
  for (const entry of Object.values(base)) {
    for (const [rule, fingerprints] of Object.entries(entry.occurrences ?? {})) {
      for (const fingerprint of fingerprints) remaining.set(`${rule}\0${fingerprint}`, (remaining.get(`${rule}\0${fingerprint}`) ?? 0) + 1);
    }
  }
  const added = [];
  for (const [file, entry] of Object.entries(head)) {
    for (const [rule, fingerprints] of Object.entries(entry.occurrences ?? {})) {
      for (const fingerprint of fingerprints) {
        const key = `${rule}\0${fingerprint}`;
        if (remaining.get(key)) remaining.set(key, remaining.get(key) - 1);
        else added.push({ file, rule, fingerprint });
      }
    }
  }
  return added;
}

function baselineAt({ root, commit }) {
  let text;
  try {
    text = execFileSync('git', ['show', `${commit}:${baselineFile}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (/does not exist|exists on disk, but not in/.test(String(error.stderr))) return {};
    throw new Error(`Cannot read ${baselineFile} at ${commit}. Fetch the commit and its history, then retry.`);
  }
  return JSON.parse(text);
}

export async function checkLintBaselineGrowth(args = process.argv.slice(2), { root = process.cwd(), env = process.env } = {}) {
  let base;
  let head;
  for (let index = 0; index < args.length; index += 2) {
    if (!['--base', '--head'].includes(args[index]) || !args[index + 1] || args[index + 1].startsWith('-')) {
      throw new Error('Usage: pnpm check:lint-baseline --base <commit> [--head <commit>]');
    }
    if (args[index] === '--base') base = args[index + 1];
    else head = args[index + 1];
  }
  // A pull_request run checks out the PR merge commit, which is what would land on main. Compare it with the
  // event's base commit directly: a merge-base comparison lets a stale PR restore an allowance main already removed.
  let direct = false;
  if (!base && !head && env.GITHUB_EVENT_NAME === 'pull_request') {
    const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
    base = event.pull_request?.base?.sha;
    if (!base) throw new Error('PR event is missing the base commit.');
    direct = true;
  }
  if (!base) {
    if (head) throw new Error('Supply --base <commit> with --head.');
    console.log('Lint baseline growth was not checked. Supply --base <commit> locally.');
    return 0;
  }
  head ??= 'HEAD';
  let ancestor;
  try {
    ancestor = execFileSync('git', direct ? ['rev-parse', '--verify', `${base}^{commit}`] : ['merge-base', base, head],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    throw new Error(direct
      ? `Cannot find the PR base commit ${base}. Check out with full history (fetch-depth: 0), then retry.`
      : 'Cannot compare base/head. Fetch both commits and their merge-base history, then retry.');
  }
  const added = baselineGrowth(baselineAt({ root, commit: ancestor }), baselineAt({ root, commit: head }));
  if (added.length) {
    const [first] = added;
    throw new Error(`${baselineFile} grew by ${added.length} occurrence${added.length === 1 ? '' : 's'}, for example ${first.rule} in ${first.file}. ` +
      'Fix the new violation instead of adding it to the baseline.');
  }
  console.log(`Lint baseline did not grow against ${ancestor.slice(0, 12)}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = await checkLintBaselineGrowth(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
