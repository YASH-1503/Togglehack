// AI cleanup for code without markers. Uses the Claude Code CLI in print mode
// (`claude -p`), so it runs on the user's existing Claude login with no extra
// API key. Tools are switched off: Claude only sees the one file we send and
// returns the rewritten file. Nothing is written until the human approves the
// diff in FlagJanitor.
import { spawnSync } from 'node:child_process';

const SYSTEM = `You remove a finished feature flag from source code.
You get one file, the flag name, its variant values, and the winning value.
Rewrite the file as if the flag always returned the winning value:
- keep the code paths for the winner, delete the code paths for every other value
- remove flag reads (e.g. getExperimentFlag, getValue, hasFeature, useFlags) for this flag only,
  and simplify the conditions they fed (no dead branches, no "if (true)")
- remove imports, variables and helpers that become unused because of this
- do not touch other flags, do not reformat or refactor unrelated code, keep comments
Return ONLY the complete new file between <file> and </file>. If nothing needs to change,
return the file unchanged.`;

export function aiAvailable() {
  const r = spawnSync('claude', ['--version'], { encoding: 'utf8' });
  return r.status === 0;
}

export function cleanupWithClaude({ file, text, flag, winner, variants, model }) {
  const prompt = `Flag: ${flag}
Variant values: ${variants.join(', ')}
Winning value: ${winner}
File: ${file}

<file>
${text}
</file>`;
  const args = ['-p', '--system-prompt', SYSTEM, '--tools', '', '--output-format', 'text', '--no-session-persistence'];
  if (model) args.push('--model', model);
  const r = spawnSync('claude', args, { input: prompt, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, timeout: 180000 });
  if (r.error) throw new Error(`claude failed: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`claude exited ${r.status}: ${(r.stderr || r.stdout).trim().slice(0, 500)}`);
  const m = r.stdout.match(/<file>\n?([\s\S]*?)\n?<\/file>/);
  if (!m) throw new Error(`claude returned no <file> block for ${file}`);
  // Keep the original trailing newline convention.
  let out = m[1];
  if (text.endsWith('\n') && !out.endsWith('\n')) out += '\n';
  return { text: out, changed: out !== text };
}
