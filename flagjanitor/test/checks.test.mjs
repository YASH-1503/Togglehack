import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, srmPValue, chiSquaredSurvival, expectedShares } from '../src/checks.mjs';

const day = 86400000;
const experiment = (over = {}) => ({
  id: 1,
  status: 'running',
  started_at: new Date(Date.now() - 10 * day).toISOString(),
  ended_at: null,
  feature: { name: 'f', multivariate_options: [{ id: 11, key: 'ghost' }, { id: 12, key: 'goal' }] },
  experiment_rollout: {
    multivariate_feature_state_values: [
      { multivariate_feature_option: 11, percentage_allocation: 33 },
      { multivariate_feature_option: 12, percentage_allocation: 33 },
    ],
  },
  ...over,
});
const results = (variants, inference) => ({
  as_of: new Date().toISOString(),
  is_final: false,
  payload: { srm_p_value: null, metrics: [{ metric_id: 1, variants, inference }] },
});
const v = (n, conv) => ({ n, sum: conv, sum_squares: conv });

test('chi-squared survival matches known values', () => {
  // df=1: P(X > 3.841) = 0.05 ; df=2: P(X > 5.991) = 0.05
  assert.ok(Math.abs(chiSquaredSurvival(3.841, 1) - 0.05) < 1e-3);
  assert.ok(Math.abs(chiSquaredSurvival(5.991, 2) - 0.05) < 1e-3);
  assert.equal(chiSquaredSurvival(0, 2), 1);
});

test('srm: fair split passes, broken split fails', () => {
  assert.ok(srmPValue([340, 330, 330], [0.34, 0.33, 0.33]) > 0.5);
  assert.ok(srmPValue([500, 250, 250], [0.34, 0.33, 0.33]) < 0.001);
  assert.equal(srmPValue([10, 0], [1, 0]), null);
});

test('expectedShares reads the experiment rollout, control gets the rest', () => {
  assert.deepEqual(expectedShares(experiment()), { ghost: 0.33, goal: 0.33, control: 0.34 });
});

test('clear winner with enough data and time -> ship', () => {
  const r = evaluate(
    experiment(),
    results(
      { control: v(340, 100), ghost: v(330, 140), goal: v(330, 110) },
      { ghost: { lift: 0.43, ci_low: 0.2, ci_high: 0.6, chance_to_win: 0.995 }, goal: { lift: 0.13, chance_to_win: 0.8 } },
    ),
  );
  assert.equal(r.verdict, 'ship');
  assert.equal(r.winner, 'ghost');
});

test('too early -> wait (peeking guard), even with a leader', () => {
  const r = evaluate(
    experiment({ started_at: new Date(Date.now() - 2 * 3600000).toISOString() }),
    results({ control: v(340, 100), ghost: v(330, 140), goal: v(330, 110) }, { ghost: { chance_to_win: 0.99 }, goal: { chance_to_win: 0.5 } }),
  );
  assert.equal(r.verdict, 'wait');
  assert.equal(r.winner, null);
  assert.equal(r.leadingVariant, 'ghost');
  assert.equal(r.checks.find((c) => c.id === 'duration').status, 'wait');
});

test('broken split -> stop', () => {
  const r = evaluate(
    experiment(),
    results({ control: v(600, 100), ghost: v(200, 80), goal: v(200, 60) }, { ghost: { chance_to_win: 0.99 }, goal: { chance_to_win: 0.9 } }),
  );
  assert.equal(r.verdict, 'stop');
  assert.equal(r.checks.find((c) => c.id === 'srm').status, 'fail');
});

test('every variant loses -> control wins', () => {
  const r = evaluate(
    experiment(),
    results({ control: v(340, 140), ghost: v(330, 90), goal: v(330, 95) }, { ghost: { chance_to_win: 0.01 }, goal: { chance_to_win: 0.02 } }),
  );
  assert.equal(r.verdict, 'ship');
  assert.equal(r.winner, 'control');
});

test('no results -> wait with a clear message', () => {
  const r = evaluate(experiment(), null);
  assert.equal(r.verdict, 'wait');
  assert.match(r.checks.find((c) => c.id === 'results').message, /No results yet/);
});

test('srm waits below 100 identities instead of judging', () => {
  const r = evaluate(experiment(), results({ control: v(5, 0), ghost: v(6, 0), goal: v(3, 0) }, {}));
  assert.equal(r.checks.find((c) => c.id === 'srm').status, 'wait');
});

const twoMetricResults = (primaryVariants, primaryInf, guardVariants, guardInf) => ({
  as_of: new Date().toISOString(),
  payload: {
    metrics: [
      { metric_id: 2, variants: guardVariants, inference: guardInf },
      { metric_id: 1, variants: primaryVariants, inference: primaryInf },
    ],
  },
});
const withGuardrail = () => experiment({ metrics: [{ metric: 1, metric_name: 'First contribution' }, { metric: 2, metric_name: 'Setup failed' }] });

test('guardrail ok -> ship, primary picked by id not by position', () => {
  const r = evaluate(
    withGuardrail(),
    twoMetricResults(
      { control: v(340, 60), ghost: v(330, 110), goal: v(330, 80) }, { ghost: { chance_to_win: 0.99 }, goal: { chance_to_win: 0.8 } },
      { control: v(340, 80), ghost: v(330, 30), goal: v(330, 40) }, { ghost: { chance_to_win: 0.99 }, goal: { chance_to_win: 0.9 } },
    ),
  );
  assert.equal(r.verdict, 'ship');
  assert.equal(r.winner, 'ghost');
  assert.equal(r.checks.find((c) => c.id === 'guardrail').status, 'pass');
});

test('winner breaks the guardrail -> stop', () => {
  const r = evaluate(
    withGuardrail(),
    twoMetricResults(
      { control: v(340, 60), ghost: v(330, 110), goal: v(330, 80) }, { ghost: { chance_to_win: 0.99 }, goal: { chance_to_win: 0.8 } },
      { control: v(340, 30), ghost: v(330, 90), goal: v(330, 40) }, { ghost: { chance_to_win: 0.01 }, goal: { chance_to_win: 0.4 } },
    ),
  );
  assert.equal(r.verdict, 'stop');
  assert.equal(r.winner, null);
  assert.match(r.checks.find((c) => c.id === 'guardrail').message, /Guardrail broken/);
});
