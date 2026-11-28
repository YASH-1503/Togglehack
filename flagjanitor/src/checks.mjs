// Pre-flight checks: can this experiment's result be trusted enough to ship?
//
// Flagsmith already computes chance_to_win per variant. FlagJanitor adds the
// guard rails a team should apply before acting on it:
//   - enough identities and conversions per variant
//   - sample ratio mismatch (SRM) against the split the experiment actually used
//     (Flagsmith's own SRM reads the flag's default weights, which the official
//     setup prompt leaves at 0, so its check is skipped for those experiments)
//   - a minimum run time, so nobody ships on an early peek
//   - a clear winner at the chosen confidence

export const DEFAULTS = {
  minIdentitiesPerVariant: 100,
  minConversionsPerVariant: 10,
  minDays: 7,
  confidence: 0.95,
  srmAlpha: 0.001,
  srmMinTotal: 100, // same floor as Flagsmith (SRM_MIN_TOTAL_IDENTITIES)
};

export const CONTROL = 'control';

// Chi-squared survival function for integer degrees of freedom.
// Port of Flagsmith's own `_chi_squared_survival` (api/experimentation/stats.py).
export function chiSquaredSurvival(statistic, df) {
  if (statistic <= 0) return 1;
  const y = statistic / 2;
  let a;
  let survival;
  if (df % 2) {
    a = 0.5;
    survival = erfc(Math.sqrt(y));
  } else {
    a = 1;
    survival = Math.exp(-y);
  }
  while (a + 1 <= df / 2) {
    survival += Math.exp(a * Math.log(y) - y - lgamma(a + 1));
    a += 1;
  }
  return Math.min(1, Math.max(0, survival));
}

export function srmPValue(observed, expectedShares) {
  const total = observed.reduce((s, n) => s + n, 0);
  if (observed.length < 2 || total === 0 || expectedShares.some((s) => s <= 0)) return null;
  const statistic = observed.reduce((s, n, i) => {
    const exp = total * expectedShares[i];
    return s + (n - exp) ** 2 / exp;
  }, 0);
  return chiSquaredSurvival(statistic, observed.length - 1);
}

// Expected traffic share per variant key, read from the experiment's own rollout.
export function expectedShares(experiment) {
  const rollout = experiment.experiment_rollout;
  const options = experiment.feature?.multivariate_options ?? [];
  if (!rollout?.multivariate_feature_state_values) return null;
  const keyById = Object.fromEntries(options.map((o) => [o.id, o.key]));
  const shares = {};
  let allocated = 0;
  for (const v of rollout.multivariate_feature_state_values) {
    const key = keyById[v.multivariate_feature_option];
    if (!key) return null; // unkeyed variant: can't attribute traffic
    shares[key] = v.percentage_allocation / 100;
    allocated += v.percentage_allocation;
  }
  if (allocated > 100) return null;
  shares[CONTROL] = (100 - allocated) / 100;
  return shares;
}

// Main entry: returns { verdict, winner, checks[], variants[] }.
// verdict: 'ship' | 'wait' | 'stop'
export function evaluate(experiment, results, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const checks = [];
  const add = (id, status, message) => checks.push({ id, status, message });

  // 1. Status
  if (experiment.status === 'running' || experiment.status === 'completed') {
    add('status', 'pass', `Experiment is ${experiment.status}.`);
  } else {
    add('status', 'fail', `Experiment is "${experiment.status}". It needs to have run.`);
  }

  // 2. Results present
  const payload = results?.payload;
  // Primary metric = the experiment's first metric (Flagsmith keeps the order
  // they were added in). Any other metric is treated as a guardrail.
  const expMetrics = experiment.metrics ?? [];
  const primaryId = expMetrics[0]?.metric;
  const byId = (id) => payload?.metrics?.find((m) => m.metric_id === id);
  const metric = (primaryId != null && byId(primaryId)) || payload?.metrics?.[0];
  if (!metric || !metric.variants || !Object.keys(metric.variants).length) {
    add('results', 'wait', 'No results yet. Refresh results in Flagsmith (or run with --refresh) and try again.');
    return finish(checks, null, []);
  }
  const ageMin = results.as_of ? (Date.now() - Date.parse(results.as_of)) / 60000 : null;
  add(
    'results',
    'pass',
    `Results computed${ageMin != null ? ` ${fmtAge(ageMin)} ago` : ''}${results.is_final ? ' (final)' : ''}.`,
  );

  // Per-variant numbers (occurrence metric: sum = converted identities).
  const variants = Object.entries(metric.variants).map(([key, s]) => {
    const inf = metric.inference?.[key] ?? null;
    return {
      key,
      n: s.n,
      conversions: Math.round(s.sum),
      rate: s.n ? s.sum / s.n : 0,
      chanceToWin: key === CONTROL ? null : inf?.chance_to_win ?? null,
      lift: key === CONTROL ? null : inf?.lift ?? null,
      ciLow: inf?.ci_low ?? null,
      ciHigh: inf?.ci_high ?? null,
    };
  });
  variants.sort((a, b) => (a.key === CONTROL ? -1 : b.key === CONTROL ? 1 : a.key.localeCompare(b.key)));

  // 3. Sample size
  const small = variants.filter((v) => v.n < o.minIdentitiesPerVariant);
  if (small.length) {
    add(
      'sample',
      'wait',
      `Not enough players yet: ${small.map((v) => `${v.key} has ${v.n}`).join(', ')} (need ${o.minIdentitiesPerVariant} per variant).`,
    );
  } else {
    add('sample', 'pass', `Every variant has at least ${o.minIdentitiesPerVariant} identities.`);
  }
  const fewConv = variants.filter((v) => v.conversions < o.minConversionsPerVariant);
  if (fewConv.length) {
    add('conversions', 'wait', `Too few conversions: ${fewConv.map((v) => `${v.key} has ${v.conversions}`).join(', ')} (need ${o.minConversionsPerVariant}).`);
  } else {
    add('conversions', 'pass', `Every variant has at least ${o.minConversionsPerVariant} conversions.`);
  }

  // 4. SRM against the experiment's real split
  const shares = expectedShares(experiment);
  if (!shares) {
    add('srm', 'warn', 'Could not read the experiment split, so the traffic-split check was skipped.');
  } else {
    const keys = Object.keys(shares);
    const observed = keys.map((k) => variants.find((v) => v.key === k)?.n ?? 0);
    const p = srmPValue(observed, keys.map((k) => shares[k]));
    const split = keys.map((k, i) => `${k} ${observed[i]} (expected ${Math.round(shares[k] * 100)}%)`).join(', ');
    const total = observed.reduce((a, b) => a + b, 0);
    if (total < o.srmMinTotal) add('srm', 'wait', `Too few identities (${total}) to check the traffic split yet (need ${o.srmMinTotal}).`);
    else if (p == null) add('srm', 'warn', `Traffic-split check skipped: ${split}.`);
    else if (p < o.srmAlpha)
      add('srm', 'fail', `Traffic split is broken (SRM p=${p.toExponential(1)}): ${split}. Results can't be trusted. Look for lost events or a bug in assignment.`);
    else add('srm', 'pass', `Traffic split looks right (SRM p=${p.toFixed(2)}): ${split}.`);
  }

  // 5. Run time (peeking guard)
  const started = experiment.started_at ? Date.parse(experiment.started_at) : null;
  const ended = experiment.ended_at ? Date.parse(experiment.ended_at) : Date.now();
  if (!started) add('duration', 'fail', 'Experiment never started.');
  else {
    const days = (ended - started) / 86400000;
    if (days < o.minDays) {
      add('duration', 'wait', `Ran for ${fmtDays(days)}, less than the ${o.minDays}-day minimum. Deciding now is "peeking" and can pick a false winner.`);
    } else add('duration', 'pass', `Ran for ${fmtDays(days)} (minimum ${o.minDays} days).`);
  }

  // 6. Winner
  const treatments = variants.filter((v) => v.key !== CONTROL && v.chanceToWin != null);
  let winner = null;
  if (!treatments.length) {
    add('winner', 'wait', 'Flagsmith has no chance-to-win numbers yet (it needs at least 50 identities per variant).');
  } else {
    const best = treatments.reduce((a, b) => (b.chanceToWin > a.chanceToWin ? b : a));
    const allLose = treatments.every((t) => t.chanceToWin <= 1 - o.confidence);
    if (best.chanceToWin >= o.confidence) {
      winner = best.key;
      add('winner', 'pass', `"${best.key}" beats control with ${pct(best.chanceToWin)} chance to win (lift ${signedPct(best.lift)}).`);
    } else if (allLose) {
      winner = CONTROL;
      add('winner', 'pass', `Control wins: every variant has at most ${pct(1 - o.confidence)} chance to beat it.`);
    } else {
      add('winner', 'wait', `No clear winner yet. Best is "${best.key}" at ${pct(best.chanceToWin)} (need ${pct(o.confidence)}).`);
    }
  }

  // 7. Guardrails: the winner must not make any other metric clearly worse.
  // Flagsmith's chance_to_win already points the "good" way for lower-is-better
  // metrics, so a guardrail is broken when the winner is very likely worse.
  const guardrails = [];
  for (const em of expMetrics.slice(1)) {
    const g = byId(em.metric);
    const name = em.metric_name ?? `metric ${em.metric}`;
    if (!g) { add('guardrail', 'warn', `Guardrail "${name}": no results yet.`); continue; }
    const rate = (k) => (g.variants?.[k]?.n ? g.variants[k].sum / g.variants[k].n : null);
    const row = { name, control: rate(CONTROL), variants: Object.fromEntries(Object.keys(g.variants ?? {}).map((k) => [k, rate(k)])) };
    guardrails.push(row);
    if (!winner || winner === CONTROL) continue;
    const inf = g.inference?.[winner];
    const better = inf?.chance_to_win;
    const fmt = (x) => (x == null ? 'n/a' : `${(x * 100).toFixed(1)}%`);
    const desc = `"${name}" for ${winner} ${fmt(rate(winner))} vs control ${fmt(rate(CONTROL))}`;
    if (better == null) add('guardrail', 'warn', `Guardrail ${desc}: not enough data to judge.`);
    else if (better <= 1 - o.confidence)
      add('guardrail', 'fail', `Guardrail broken: ${desc}. "${winner}" is ${pct(1 - better)} likely to make it worse.`);
    else if (better < 0.5) add('guardrail', 'warn', `Guardrail ${desc}: slightly worse, but not clearly (${pct(1 - better)}).`);
    else add('guardrail', 'pass', `Guardrail OK: ${desc}.`);
  }

  const out = finish(checks, winner, variants);
  out.guardrails = guardrails;
  return out;
}

function finish(checks, winner, variants) {
  const has = (s) => checks.some((c) => c.status === s);
  const verdict = has('fail') ? 'stop' : has('wait') || !winner ? 'wait' : 'ship';
  return { verdict, winner: verdict === 'ship' ? winner : null, leadingVariant: winner, checks, variants };
}

// --- small math helpers -----------------------------------------------------

function erfc(x) {
  // Numerical Recipes erfc, accurate to ~1e-7
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

function lgamma(x) {
  // Lanczos approximation
  const g = 7;
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const signedPct = (x) => (x == null ? 'n/a' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);
const fmtDays = (d) => (d < 1 / 24 ? `${Math.max(1, Math.round(d * 1440))} min` : d < 1 ? `${(d * 24).toFixed(1)} hours` : `${d.toFixed(1)} days`);
const fmtAge = (m) => (m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`);
