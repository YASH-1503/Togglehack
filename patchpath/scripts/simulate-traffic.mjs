#!/usr/bin/env node
// flagjanitor:delete-file onboarding_flow  (this script only exists for the onboarding_flow experiment)
// Sends SIMULATED developers through the PatchPath experiment, so the whole
// pipeline (exposures, conversions, guardrail) can be checked before real
// people arrive. Every event is tagged simulated: true. Label it in any demo.
//
// Usage: npm run simulate -- [developers=400]
import { Flagsmith } from '@flagsmith/nodejs';

const FLAG = 'onboarding_flow';
const USERS = Number(process.argv[2]) || 400;

// Made-up rates per variant, only so the charts have something to show.
const RATES = {
  control: { setupFail: 0.3, contribute: 0.22 },
  guided: { setupFail: 0.12, contribute: 0.31 },
  ai_mentor: { setupFail: 0.1, contribute: 0.36 },
};

const environmentKey = process.env.FLAGSMITH_SERVER_KEY || process.env.VITE_FLAGSMITH_ENV_KEY;
if (!environmentKey) {
  console.error('Set FLAGSMITH_SERVER_KEY (or VITE_FLAGSMITH_ENV_KEY) in .env');
  process.exit(1);
}
const apiUrl = process.env.VITE_FLAGSMITH_API_URL || undefined;
const eventsApiUrl = process.env.VITE_FLAGSMITH_EVENTS_URL || undefined;

const flagsmith = new Flagsmith({
  environmentKey,
  enableEvents: true,
  ...(apiUrl && { apiUrl }),
  ...(eventsApiUrl && { eventProcessorConfig: { eventsApiUrl } }),
});

const counts = {};
const runId = Date.now().toString(36);
for (let i = 0; i < USERS; i++) {
  const identifier = `sim_dev_${runId}_${i}`;
  const flag = await flagsmith.getExperimentFlag(FLAG, identifier); // exposure
  const variant = flag.value ?? 'control';
  const r = RATES[variant] ?? RATES.control;
  const c = (counts[variant] ??= { developers: 0, setup_failed: 0, contributed: 0 });
  c.developers++;
  const failed = Math.random() < r.setupFail;
  if (failed) {
    flagsmith.trackEvent('setup_failed', { identifier, metadata: { simulated: true } });
    c.setup_failed++;
  }
  if (Math.random() < r.contribute * (failed ? 0.6 : 1)) {
    flagsmith.trackEvent('first_contribution', { identifier, metadata: { simulated: true } });
    c.contributed++;
  }
  if ((i + 1) % 100 === 0) process.stdout.write(`  ${i + 1}/${USERS} developers\n`);
}
await flagsmith.close();

console.log('\nSent (simulated):');
console.table(Object.fromEntries(Object.entries(counts).map(([v, c]) => [v, { ...c, contribution_rate: (c.contributed / c.developers).toFixed(2), setup_fail_rate: (c.setup_failed / c.developers).toFixed(2) }])));
