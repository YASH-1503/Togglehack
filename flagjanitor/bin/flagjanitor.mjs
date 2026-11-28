#!/usr/bin/env node
// FlagJanitor: finish what an experiment started.
//
//   audit                       every experiment in the environment, and what is left behind
//   check  <experiment-id>      can this result be trusted? (sample, split, run time, winner)
//   ship   <experiment-id>      roll out the winner, remove the losing code, open a branch
//   finish <flag>               archive the flag once no code uses it
//
// Every change is shown first and needs a human "y".
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

import { createClient, FlagsmithError } from '../src/flagsmith.mjs';
import { evaluate, DEFAULTS, CONTROL } from '../src/checks.mjs';
import { scanRepo } from '../src/scan.mjs';
import { applyMarkers, hasMarkers, deletesFile, fileVerdict, MarkerError } from '../src/markers.mjs';
import { aiAvailable, cleanupWithClaude } from '../src/ai.mjs';
import { bold, dim, red, green, yellow, cyan, ICON, header, diff, confirm } from '../src/ui.mjs';

const USAGE = `${bold('FlagJanitor')}: finish what an experiment started.

Usage:
  flagjanitor audit                       list experiments and what each one left behind
  flagjanitor check  <experiment-id>      can the result be trusted?
  flagjanitor ship   <experiment-id>      roll out the winner + remove losing code (asks first)
  flagjanitor finish <flag>               archive the flag once no code uses it (asks first)

Options:
  --env <key>          environment key (default: from flagsmith.json)
  --repo <path>        code to clean (default: current directory)
  --engine <e>         auto | markers | claude   (default: auto)
  --winner <key>       override the winner (needs --force when checks don't pass)
  --force              ship even if checks say wait
  --min-days <n>       minimum run time (default ${DEFAULTS.minDays})
  --min-n <n>          minimum identities per variant (default ${DEFAULTS.minIdentitiesPerVariant})
  --min-conv <n>       minimum conversions per variant (default ${DEFAULTS.minConversionsPerVariant})
  --confidence <p>     chance to win needed (default ${DEFAULTS.confidence})
  --refresh            ask Flagsmith to recompute results first
  --ignore <path>      skip a path when scanning code (repeatable)
  --dry-run            show the plan, change nothing
  --yes                skip the confirmation (only after reviewing a --dry-run)
  --json               machine-readable output (audit, check)
`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: 'string' },
    repo: { type: 'string', default: '.' },
    engine: { type: 'string', default: 'auto' },
    winner: { type: 'string' },
    force: { type: 'boolean', default: false },
    'min-days': { type: 'string' },
    'min-n': { type: 'string' },
    'min-conv': { type: 'string' },
    confidence: { type: 'string' },
    refresh: { type: 'boolean', default: false },
    ignore: { type: 'string', multiple: true, default: [] },
    'dry-run': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    model: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const [cmd, arg] = positionals;
const repo = resolve(opt.repo);
const checkOpts = {
  ...(opt['min-days'] && { minDays: Number(opt['min-days']) }),
  ...(opt['min-n'] && { minIdentitiesPerVariant: Number(opt['min-n']) }),
  ...(opt['min-conv'] && { minConversionsPerVariant: Number(opt['min-conv']) }),
  ...(opt.confidence && { confidence: Number(opt.confidence) }),
};

function die(msg, code = 1) {
  console.error(red('\n✖ ') + msg);
  process.exit(code);
}

function envKey() {
  const key = resolveEnvKey();
  fs = createClient({ envKey: key });
  return key;
}

function resolveEnvKey() {
  if (opt.env) return opt.env;
  if (process.env.FLAGSMITH_ENVIRONMENT) return process.env.FLAGSMITH_ENVIRONMENT;
  for (const dir of [repo, process.cwd()]) {
    const f = join(dir, 'flagsmith.json');
    if (existsSync(f)) {
      const e = JSON.parse(readFileSync(f, 'utf8')).environment;
      if (e) return e;
    }
  }
  die('No environment. Pass --env <key> or run `flagsmith init` in the repo.');
}

let fs = createClient({ envKey: opt.env });

// ---------------------------------------------------------------------------

async function main() {
  if (opt.help || !cmd) return console.log(USAGE);
  const commands = { audit, check, ship, finish };
  if (!commands[cmd]) die(`Unknown command "${cmd}".\n\n${USAGE}`);
  try {
    await commands[cmd]();
  } catch (err) {
    if (err instanceof FlagsmithError || err instanceof MarkerError) die(err.message);
    throw err;
  }
}

function loadExperiment(env) {
  if (!arg || !/^\d+$/.test(arg)) die('Pass an experiment id, e.g. `flagjanitor check 408`. Run `flagjanitor audit` to list them.');
  return fs.experiment(env, arg);
}

function loadResults(env, exp) {
  if (opt.refresh) {
    try {
      fs.refreshResults(env, exp.id);
      console.log(dim('Asked Flagsmith to recompute results. They usually land within a minute: run again shortly.'));
    } catch (e) {
      console.log(yellow(`Refresh skipped: ${e.message.split('\n').slice(1).join(' ')}`));
    }
  }
  return fs.results(env, exp.id);
}

function printReport(exp, report) {
  header(`Experiment #${exp.id}: ${exp.name}`);
  const ms = exp.metrics ?? [];
  const names = ms.map((m) => m.metric_name ?? `metric ${m.metric}`);
  console.log(dim(`flag ${exp.feature?.name} · status ${exp.status}${names.length ? ` · primary: ${names[0]}` : ''}${names.length > 1 ? ` · guardrails: ${names.slice(1).join(', ')}` : ''}`));
  if (report.variants.length) {
    console.log();
    const rows = report.variants.map((v) => [
      v.key === CONTROL ? v.key : bold(v.key),
      String(v.n),
      String(v.conversions),
      `${(v.rate * 100).toFixed(1)}%`,
      v.chanceToWin == null ? dim('-') : `${(v.chanceToWin * 100).toFixed(1)}%`,
    ]);
    table(['variant', 'identities', 'converted', 'rate', 'chance to win'], rows);
  }
  console.log();
  for (const c of report.checks) console.log(`  ${ICON[c.status]} ${c.message}`);
  const v = report.verdict;
  const line =
    v === 'ship'
      ? green(bold(`SHIP: "${report.winner}" won. Safe to roll out and clean up.`))
      : v === 'stop'
        ? red(bold('STOP: these results are not trustworthy. Fix the problem before deciding.'))
        : yellow(bold(`WAIT: not ready to decide yet${report.leadingVariant ? ` (leading: ${report.leadingVariant})` : ''}.`));
  console.log('\n' + line);
}

function table(head, rows) {
  const w = head.map((h, i) => Math.max(strip(h).length, ...rows.map((r) => strip(r[i]).length)));
  const fmt = (r) => '  ' + r.map((cell, i) => cell + ' '.repeat(w[i] - strip(cell).length)).join('   ');
  console.log(dim(fmt(head)));
  rows.forEach((r) => console.log(fmt(r)));
}
const strip = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');

// --- audit -------------------------------------------------------------------

async function audit() {
  const env = envKey();
  const environment = fs.environment(env);
  const exps = fs.experiments(env);
  const out = [];
  for (const e of exps) {
    const flag = e.feature?.name ?? String(e.feature);
    const featureId = e.feature?.id ?? e.feature;
    const overrides = fs.featureSegments(featureId, environment.id).filter((s) => s.segment_managed_by === 'experiment');
    const refs = existsSync(repo) ? scanRepo(repo, flag, { ignore: opt.ignore }) : [];
    const issues = [];
    const newer = exps.find((x) => x.id !== e.id && (x.feature?.id ?? x.feature) === featureId && x.status === 'running');
    if (e.status === 'completed' && newer) {
      issues.push(`superseded by #${newer.id}`);
    } else if (e.status === 'completed') {
      const own = overrides.find((s) => s.segment_name === `experiment-${e.id}-rollout`);
      if (own) issues.push('experiment split still live after it ended');
      if (refs.length) issues.push(`flag still in ${refs.length} file(s)`);
    }
    out.push({ id: e.id, name: e.name, flag, status: e.status, started_at: e.started_at, ended_at: e.ended_at, codeFiles: refs.length, issues });
  }
  if (opt.json) return console.log(JSON.stringify(out, null, 2));
  header(`Experiments in ${environment.name} (${env})`);
  if (!out.length) return console.log('  none');
  table(
    ['id', 'flag', 'status', 'files', 'left behind'],
    out.map((e) => [String(e.id), e.flag, statusColour(e.status), String(e.codeFiles), e.issues.length ? (e.issues[0].startsWith('superseded') ? dim(e.issues[0]) : yellow(e.issues.join('; '))) : dim('-')]),
  );
  const running = out.filter((e) => e.status === 'running');
  const messy = out.filter((e) => e.issues.length && !e.issues[0].startsWith('superseded'));
  console.log();
  if (running.length) console.log(`  Check a running one:  ${cyan(`flagjanitor check ${running[0].id}`)}`);
  if (messy.length) console.log(`  ${messy.length} finished experiment(s) left things behind. Clean up with ${cyan('flagjanitor ship <id>')}.`);
}
const statusColour = (s) => (s === 'running' ? green(s) : s === 'completed' ? dim(s) : yellow(s));

// --- check -------------------------------------------------------------------

async function check() {
  const env = envKey();
  const exp = loadExperiment(env);
  const report = evaluate(exp, loadResults(env, exp), checkOpts);
  if (opt.json) return console.log(JSON.stringify({ experiment: exp.id, ...report }, null, 2));
  printReport(exp, report);
  process.exitCode = report.verdict === 'ship' ? 0 : report.verdict === 'wait' ? 2 : 3;
}

// --- ship --------------------------------------------------------------------

async function ship() {
  const env = envKey();
  const exp = loadExperiment(env);
  const flag = exp.feature.name;
  const report = evaluate(exp, loadResults(env, exp), checkOpts);
  printReport(exp, report);

  const keys = [CONTROL, ...(exp.feature.multivariate_options ?? []).map((o) => o.key)];
  let winner = report.winner;
  if (opt.winner) {
    if (!keys.includes(opt.winner)) die(`"${opt.winner}" is not a variant of ${flag}. Variants: ${keys.join(', ')}`);
    if (report.verdict !== 'ship' && !opt.force) die(`Checks say ${report.verdict.toUpperCase()}. Add --force to ship "${opt.winner}" anyway.`);
    winner = opt.winner;
  } else if (report.verdict !== 'ship') {
    if (!opt.force) die(`Not shipping: checks say ${report.verdict.toUpperCase()}. Wait for more data, or pass --winner <key> --force if you have a reason.`, 2);
    die('--force needs --winner <key>.');
  }
  if (opt.force && report.verdict !== 'ship') console.log(yellow(`\n! Forcing "${winner}" although checks say ${report.verdict.toUpperCase()}.`));

  const winnerValue =
    winner === CONTROL
      ? exp.feature.initial_value ?? CONTROL
      : exp.feature.multivariate_options.find((o) => o.key === winner).string_value ?? winner;
  const allValues = [exp.feature.initial_value ?? CONTROL, ...exp.feature.multivariate_options.map((o) => o.string_value ?? o.key)];

  // 1. Code plan
  header(`Code: remove "${flag}", keep "${winner}"`);
  const hits = scanRepo(repo, flag, { ignore: opt.ignore });
  const edits = [];
  const manual = [];
  const useAI = opt.engine === 'claude' || (opt.engine === 'auto' && aiAvailable());
  for (const h of hits) {
    const path = join(repo, h.file);
    const before = readFileSync(path, 'utf8');
    let result;
    let engine;
    const keepFile = opt.engine !== 'claude' ? fileVerdict(before, flag, winnerValue) : null;
    if (keepFile === false || (opt.engine !== 'claude' && deletesFile(before, flag))) {
      edits.push({ file: h.file, path, before, after: null, engine: 'markers' });
      continue;
    } else if (opt.engine !== 'claude' && hasMarkers(before, flag)) {
      result = applyMarkers(before, flag, winnerValue, h.file);
      engine = 'markers';
    } else if (useAI && opt.engine !== 'markers') {
      process.stdout.write(dim(`  asking Claude to clean ${h.file} … `));
      result = cleanupWithClaude({ file: h.file, text: before, flag, winner: winnerValue, variants: allValues, model: opt.model });
      console.log(dim('done'));
      engine = 'claude';
    } else {
      manual.push(h);
      continue;
    }
    if (result.changed) edits.push({ file: h.file, path, before, after: result.text, engine });
    // Anything still mentioning the flag after cleanup needs a human look.
    if (result.text.includes(flag)) manual.push({ ...h, after: true });
  }
  if (!hits.length) console.log(dim(`  No file in ${repo} mentions "${flag}".`));
  for (const e of edits) {
    if (e.after === null) {
      console.log(`\n${bold(e.file)} ${red('(delete file)')} ${dim(`(${e.engine})`)}`);
      continue;
    }
    console.log(`\n${bold(e.file)} ${dim(`(${e.engine})`)}`);
    console.log(diff(e.file, e.before, e.after));
  }
  if (manual.length) {
    console.log(yellow(`\n! Still mentions "${flag}" and needs a human:`));
    for (const m of manual) console.log(`  ${m.file}${m.after ? dim(' (after cleanup)') : ''}`);
  }

  // 2. Flagsmith plan
  // Order matters. While an experiment runs, its split lives on a system-segment
  // override that Flagsmith won't let anyone delete, and once the experiment is
  // completed that override can't be changed either: it keeps splitting traffic
  // until the next experiment on the flag starts. So the winner is set to 100%
  // on the experiment's own rollout first (safe right away), then the experiment
  // is completed with a rollout decision for the winner.
  const environment = fs.environment(env);
  const overrides = fs.featureSegments(exp.feature.id, environment.id).filter((s) => s.segment_managed_by === 'experiment');
  const ownOverride = overrides.find((o) => o.segment_name === `experiment-${exp.id}-rollout`);
  const actions = [];
  const notes = [];
  if (exp.status === 'running' || exp.status === 'paused') {
    const r = exp.experiment_rollout ?? {};
    const body = {
      enabled: true,
      rollout_percentage: r.rollout_percentage ?? 100,
      feature_state_value: r.feature_state_value ?? { type: 'string', value: exp.feature.initial_value ?? CONTROL },
      multivariate_feature_state_values: exp.feature.multivariate_options.map((o) => ({
        multivariate_feature_option: o.id,
        percentage_allocation: o.key === winner ? 100 : 0,
      })),
    };
    actions.push({ label: `Send everyone in experiment #${exp.id} to "${winner}" (100%)`, run: () => fs.rollout(env, exp.id, body) });
    // Flagsmith now asks for a rollout decision when completing (PR #9018): it then
    // serves the decision from the environment default and removes the split.
    // Older servers ignore the extra fields.
    const opt = exp.feature.multivariate_options.find((o) => o.key === winner);
    const decision = winner === CONTROL || !opt ? { rollout_decision: 'control' } : { rollout_decision: 'variant', rollout_variant: opt.id };
    actions.push({ label: `Complete experiment #${exp.id} with rollout decision "${winner}" (Flagsmith serves it by default and removes the split)`, run: () => fs.complete(env, exp.id, decision) });
  } else if (ownOverride) {
    notes.push(
      `Experiment #${exp.id} was completed without rolling out a winner, so its split ("${ownOverride.segment_name}") still serves all variants. ` +
        'Flagsmith blocks changing it now; it is cleared when the next experiment on this flag starts. The code change below removes the flag either way.',
    );
  }
  actions.push({ label: `Serve "${winnerValue}" to everyone else (default value of ${flag})`, run: () => fs.setFlagValue(flag, winnerValue) });

  header('Flagsmith');
  actions.forEach((a, i) => console.log(`  ${i + 1}. ${a.label}`));
  for (const n of notes) console.log(yellow(`  ! ${n}`));
  console.log(dim(`  The flag itself is archived later with \`flagjanitor finish ${flag}\`, after the code change is deployed.`));

  const git = isGitRepo(repo);
  // Never overwrite or delete an existing branch: pick the next free name.
  let branch = `flagjanitor/${flag}-${winner}`;
  for (let i = 2; branchExists(repo, branch); i++) branch = `flagjanitor/${flag}-${winner}-${i}`;
  header('Git');
  if (!edits.length) console.log(dim('  No code changes.'));
  else if (git) console.log(`  Commit ${edits.length} file(s) on a new branch ${cyan(branch)}`);
  else console.log(yellow(`  ${repo} is not a git repository: files will be edited in place, with no branch.`));

  if (opt['dry-run']) return console.log(dim('\nDry run: nothing changed.'));
  console.log();
  if (!(await confirm(bold('Apply this plan?'), { yes: opt.yes }))) return console.log('Nothing changed.');

  // Apply: Flagsmith first. Serving the winner is safe while the old code still
  // reads the flag; removing the flag is only done by `finish`, after deploy.
  header('Applying');
  for (const [i, a] of actions.entries()) {
    try {
      a.run();
    } catch (err) {
      console.log(`  ${ICON.fail} ${a.label}`);
      const left = actions.slice(i + 1).map((x) => x.label);
      die(`${err.message}\n\nDone so far: ${i ? actions.slice(0, i).map((x) => x.label).join('; ') : 'nothing'}.` +
        `${left.length ? `\nNot done: ${left.join('; ')}.` : ''}\nNo code was changed.`);
    }
    console.log(`  ${ICON.pass} ${a.label}`);
  }
  if (edits.length) {
    if (git) {
      const base = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
      execFileSync('git', ['checkout', '-b', branch], { cwd: repo, stdio: 'ignore' });
      writeEdits(edits);
      execFileSync('git', ['add', '-A', '--', ...edits.map((e) => e.file)], { cwd: repo });
      const msg = `Remove ${flag} flag: ship "${winner}"\n\nExperiment #${exp.id} (${exp.name}) picked "${winner}".\n${report.checks.map((c) => `- ${c.message}`).join('\n')}\n\nGenerated by FlagJanitor.`;
      execFileSync('git', ['commit', '-m', msg, '--', ...edits.map((e) => e.file)], { cwd: repo, stdio: 'ignore' });
      console.log(`  ${ICON.pass} Committed ${edits.length} file(s) on ${cyan(branch)} (from ${base})`);
      header('Next');
      if (hasGh()) console.log(`  Open the PR:  ${cyan(`git push -u origin ${branch} && gh pr create --fill`)}`);
      else console.log(`  Push and open a PR:  ${cyan(`git push -u origin ${branch}`)}`);
    } else {
      writeEdits(edits);
      console.log(`  ${ICON.pass} Edited ${edits.length} file(s)`);
      header('Next');
    }
    console.log(`  After it is merged and deployed:  ${cyan(`flagjanitor finish ${flag}`)}`);
  }
}

// --- finish ------------------------------------------------------------------

async function finish() {
  const flag = arg;
  if (!flag) die('Pass the flag name, e.g. `flagjanitor finish onboarding_flow`.');
  const env = envKey();
  const feature = fs.feature(flag);
  header(`Archive "${flag}"`);

  const hits = scanRepo(repo, flag, { ignore: opt.ignore });
  if (hits.length) {
    console.log(red(`  ✖ ${flag} is still used in ${hits.length} file(s):`));
    for (const h of hits) for (const r of h.refs.slice(0, 3)) console.log(`    ${h.file}:${r.line}  ${dim(r.text.slice(0, 90))}`);
    die(`Refusing to archive a flag that code still reads. Merge the cleanup first (or run \`flagjanitor ship\`).`, 2);
  }
  console.log(`  ${ICON.pass} No file in ${repo} mentions ${flag}.`);

  const environment = fs.environment(env);
  const exps = fs.experiments(env).filter((e) => (e.feature?.id ?? e.feature) === feature.id);
  const live = exps.filter((e) => e.status === 'running' || e.status === 'paused');
  if (live.length) die(`Experiment #${live[0].id} on this flag is still ${live[0].status}. Ship or complete it first.`, 2);
  const overrides = fs.featureSegments(feature.id, environment.id).filter((s) => s.segment_managed_by === 'experiment');
  if (overrides.length) console.log(yellow(`  ! Experiment split still on the flag: ${overrides.map((o) => o.segment_name).join(', ')}. It will stop mattering once archived.`));

  console.log(dim('\n  Archiving hides the flag in Flagsmith. It can be restored with `flagsmith feature update --unarchive`.'));
  if (opt['dry-run']) return console.log(dim('\nDry run: nothing changed.'));
  if (!(await confirm(bold(`\nArchive ${flag}?`), { yes: opt.yes }))) return console.log('Nothing changed.');
  fs.archiveFeature(flag);
  console.log(`  ${ICON.pass} Archived ${flag}. Experiment finished end to end. 🧹`);
}

// -----------------------------------------------------------------------------

function writeEdits(edits) {
  for (const e of edits) {
    if (e.after === null) rmSync(e.path);
    else writeFileSync(e.path, e.after);
  }
}

function branchExists(dir, name) {
  return spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], { cwd: dir }).status === 0;
}

function isGitRepo(dir) {
  return spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir, encoding: 'utf8' }).stdout?.trim() === 'true';
}
function hasGh() {
  return spawnSync('gh', ['--version']).status === 0;
}

await main();
