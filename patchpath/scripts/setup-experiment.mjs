#!/usr/bin/env node
// flagjanitor:delete-file onboarding_flow  (this script only exists for the onboarding_flow experiment)
// Creates the PatchPath onboarding experiment with the Flagsmith CLI (v2+).
// Every write is shown first and needs a "y" to go ahead.
//
// Prereqs:
//   flagsmith login                      (Cloud)   or   source <path>/flagsmith.env  (local)
//   flagsmith init --project <p> --environment <env key>
//
// Usage:
//   node scripts/setup-experiment.mjs create   # flag + variants + metric + experiment (not started)
//   node scripts/setup-experiment.mjs start    # start it (locks the flag)
//   node scripts/setup-experiment.mjs results  # refresh + print results
//   add --yes to skip the confirm prompts (only after you've reviewed the steps)
//
// IDs are saved to .patchpath-experiment.json (git-ignored values, no secrets).

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

const FLAG = 'onboarding_flow';
const VARIANTS = [
  { key: 'guided', value: 'guided' },
  { key: 'ai_mentor', value: 'ai_mentor' },
];
// First metric = primary. The rest are guardrails that must not get worse.
const METRICS = [
  { name: 'First contribution', event: 'first_contribution', direction: 'up', expected: 'increase' },
  { name: 'Setup failed', event: 'setup_failed', direction: 'down', expected: 'not_increase' },
];
const STATE_FILE = '.patchpath-experiment.json';

const envKey = process.env.FLAGSMITH_ENVIRONMENT || arg('--env');
if (!envKey) die('Pass the environment key: --env <key> (or set FLAGSMITH_ENVIRONMENT).');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}
function die(msg) {
  console.error('\n✖ ' + msg);
  process.exit(1);
}
function cli(args, input) {
  try {
    return execFileSync('flagsmith', args, {
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    die(`flagsmith ${args.join(' ')} failed:\n${err.stderr || err.message}`);
  }
}
function api(path, body) {
  const args = ['api', path];
  if (body) args.push('--method', 'POST', '--input', '-');
  const out = cli(args, body ? JSON.stringify(body) : undefined);
  try { return JSON.parse(out); } catch { return out; }
}
function tryFeature() {
  try {
    return JSON.parse(execFileSync('flagsmith', ['feature', 'get', FLAG, '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return null;
  }
}
function projectFromConfig() {
  try { return JSON.parse(readFileSync('flagsmith.json', 'utf8')).project; } catch { return undefined; }
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const YES = process.argv.includes('--yes');
async function confirm(what) {
  console.log('\n→ ' + what);
  if (YES) return console.log('  (approved with --yes)');
  const a = (await rl.question('  Go ahead? [y/N] ')).trim().toLowerCase();
  if (a !== 'y') die('Stopped by you.');
}
const loadState = () => (existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {});
const saveState = (s) => writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n');

async function create() {
  // Check CLI version and warehouse.
  const version = cli(['--version']).trim();
  console.log('Flagsmith CLI:', version);
  const wh = api(`api/v1/environments/${envKey}/warehouse-connections/`);
  const whList = Array.isArray(wh) ? wh : wh?.results ?? [];
  if (!whList.length) {
    die('This environment has no warehouse connection. See https://docs.flagsmith.com/experimentation/connect-a-warehouse');
  }

  await confirm(`Create multivariate flag "${FLAG}" (control) with variants ${VARIANTS.map((v) => v.key).join(', ')}`);
  let feature = tryFeature();
  if (feature) console.log('  flag already exists, reusing it');
  else cli(['feature', 'create', FLAG, '--value', 'control', '--enabled']);
  const existingKeys = new Set((feature?.variants ?? feature?.multivariate_options ?? []).map((o) => o.key));
  for (const v of VARIANTS) {
    if (existingKeys.has(v.key)) continue;
    cli(['feature', 'variant', 'add', FLAG, '--value', v.value, '--key', v.key, '--weight', '0']);
  }
  feature = JSON.parse(cli(['feature', 'get', FLAG, '--json']));
  const featureId = feature.id;
  const options = feature.variants ?? feature.multivariate_options ?? [];
  const optionIds = Object.fromEntries(
    options.map((o) => [o.key ?? o.string_value ?? o.value, o.id]),
  );
  for (const v of VARIANTS) {
    if (!optionIds[v.key]) die(`Variant "${v.key}" not found on the flag. Got: ${JSON.stringify(options)}`);
  }
  console.log('  flag id', featureId, 'variants', optionIds);

  const existingList = (() => { const e = api(`api/v1/environments/${envKey}/experiment-metrics/`); return Array.isArray(e) ? e : e?.results ?? []; })();
  const metricIds = [];
  for (const m of METRICS) {
    let metric = existingList.find((x) => x.definition?.event === m.event);
    if (metric) console.log(`\n→ Metric on "${m.event}" already exists, reusing it`);
    else {
      await confirm(`Create metric "${m.name}" on event "${m.event}" (occurrence, ${m.direction})`);
      metric = api(`api/v1/environments/${envKey}/experiment-metrics/`, {
        name: m.name, aggregation: 'occurrence', direction: m.direction, definition: { version: 1, event: m.event },
      });
    }
    console.log('  metric id', metric.id);
    metricIds.push({ metric: metric.id, expected_direction: m.expected });
  }

  await confirm(`Create experiment (100% of users, 34% control / 33% each for ${VARIANTS.map((v) => v.key).join(', ')}). Not started yet.`);
  const experiment = api(`api/v1/environments/${envKey}/experiments/`, {
    feature: featureId,
    name: arg('--name') || 'PatchPath: which onboarding gets a first contribution?',
    hypothesis:
      'A guided checklist or a mentor that reacts to mistakes helps more new developers open their first pull request than CONTRIBUTING.md alone, without more setup failures.',
    metrics: metricIds,
    experiment_rollout: {
      enabled: true,
      rollout_percentage: 100,
      feature_state_value: { type: 'string', value: 'control' },
      multivariate_feature_state_values: VARIANTS.map((v) => ({
        multivariate_feature_option: optionIds[v.key],
        percentage_allocation: 33,
      })),
    },
  });
  console.log('  experiment id', experiment.id);

  saveState({ envKey, featureId, optionIds, metricIds, experimentId: experiment.id, projectId: feature.project ?? projectFromConfig() });
  console.log(`\n✔ Created. Saved IDs to ${STATE_FILE}. Next: add your keys to .env, then run "start".`);
}

async function start() {
  const s = loadState();
  if (!s.experimentId) die(`No experiment in ${STATE_FILE}. Run "create" first.`);
  await confirm(`Start experiment ${s.experimentId}? This locks the "${FLAG}" flag.`);
  api(`api/v1/environments/${envKey}/experiments/${s.experimentId}/start/`, {});
  const exp = api(`api/v1/environments/${envKey}/experiments/${s.experimentId}/`);
  console.log('Status:', exp.status);
  if (exp.status !== 'running') die('Experiment is not running. See the output above.');
  console.log('✔ Running.');
}

async function results() {
  const s = loadState();
  if (!s.experimentId) die(`No experiment in ${STATE_FILE}. Run "create" first.`);
  const base = `api/v1/environments/${envKey}/experiments/${s.experimentId}`;
  try {
    api(`${base}/results/refresh/`, {});
  } catch {}
  const r = api(`${base}/results/`);
  console.log(JSON.stringify(r, null, 2));
  const dash = process.env.FLAGSMITH_DASHBOARD || 'https://app.flagsmith.com';
  if (s.projectId) console.log(`\nDashboard: ${dash}/project/${s.projectId}/environment/${envKey}/experiments/${s.experimentId}`);
}

const cmd = process.argv[2];
const commands = { create, start, results };
if (!commands[cmd]) die('Usage: node scripts/setup-experiment.mjs <create|start|results> --env <environment key>');
await commands[cmd]();
rl.close();
