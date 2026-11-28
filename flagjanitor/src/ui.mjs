// Terminal output helpers: colours, diffs, prompts.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const bold = c(1);
export const dim = c(2);
export const red = c(31);
export const green = c(32);
export const yellow = c(33);
export const cyan = c(36);

export const ICON = { pass: green('✔'), wait: yellow('…'), warn: yellow('!'), fail: red('✖') };

export function header(s) {
  console.log('\n' + bold(s));
}

// Unified diff between two strings, via git (always present where PRs are made).
export function diff(file, before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'flagjanitor-'));
  try {
    const a = join(dir, 'a', file);
    const b = join(dir, 'b', file);
    mkdirSync(dirname(a), { recursive: true });
    mkdirSync(dirname(b), { recursive: true });
    writeFileSync(a, before);
    writeFileSync(b, after);
    const r = spawnSync('git', ['diff', '--no-index', '--no-prefix', tty ? '--color=always' : '--color=never', '-U2', join('a', file), join('b', file)], {
      cwd: dir,
      encoding: 'utf8',
    });
    return r.stdout
      .split('\n')
      .filter((l) => !/^(\x1b\[[0-9;]*m)?(diff --git|index )/.test(l))
      .join('\n')
      .replaceAll(`a/${file}`, file)
      .replaceAll(`b/${file}`, file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function confirm(question, { yes = false } = {}) {
  if (yes) {
    console.log(`${question} ${dim('(--yes)')}`);
    return true;
  }
  if (!process.stdin.isTTY) {
    console.log(`${question} ${red('no: not an interactive terminal. Re-run in a terminal, or pass --yes after reviewing the plan.')}`);
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const a = (await rl.question(`${question} ${bold('[y/N]')} `)).trim().toLowerCase();
    return a === 'y' || a === 'yes';
  } catch {
    // Ctrl+C / Ctrl+D / closed input: treat as "no".
    console.log();
    return false;
  } finally {
    rl.close();
  }
}
