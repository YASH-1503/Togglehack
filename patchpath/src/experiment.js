// All Flagsmith code lives here.
import flagsmith from '@flagsmith/flagsmith';

export const EVENT_CONTRIBUTION = 'first_contribution'; // primary metric
export const EVENT_SETUP_FAILED = 'setup_failed'; // guardrail metric
// flagjanitor:remove onboarding_flow
export const FLAG = 'onboarding_flow';
export const VARIANTS = ['control', 'guided', 'ai_mentor'];
// flagjanitor:end

const ENV_KEY = import.meta.env.VITE_FLAGSMITH_ENV_KEY;
const API_URL = import.meta.env.VITE_FLAGSMITH_API_URL;
const EVENTS_URL = import.meta.env.VITE_FLAGSMITH_EVENTS_URL;

let online = false;
let userId = null;

function getUserId() {
  const k = 'patchpath_uid';
  try {
    let id = localStorage.getItem(k);
    if (!id) {
      id = 'pp_' + crypto.randomUUID();
      localStorage.setItem(k, id);
    }
    return id;
  } catch {
    return 'pp_' + crypto.randomUUID();
  }
}

export async function initExperiment() {
  userId = getUserId();
  if (!ENV_KEY) return { online: false, userId };
  const options = { environmentID: ENV_KEY, enableEvents: true };
  if (API_URL) options.api = API_URL;
  if (EVENTS_URL) options.eventProcessorConfig = { eventsApiUrl: EVENTS_URL };
  try {
    await flagsmith.init(options);
    await flagsmith.identify(userId); // identify BEFORE reading the experiment flag
    online = true;
  } catch (err) {
    console.error('[PatchPath] Flagsmith init failed, running offline', err);
  }
  addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
  addEventListener('pagehide', flush);
  return { online, userId };
}

// flagjanitor:remove onboarding_flow
// Which onboarding this developer gets. Call it where they first see it:
// it records the exposure.
export function getVariant() {
  if (!online) {
    const forced = new URLSearchParams(location.search).get('variant');
    if (VARIANTS.includes(forced)) return forced;
    let h = 0;
    for (const c of userId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return VARIANTS[h % VARIANTS.length];
  }
  const value = flagsmith.getExperimentFlag(FLAG)?.value;
  flush(); // send the exposure now, so people who leave fast are counted too
  return VARIANTS.includes(value) ? value : 'control';
}
// flagjanitor:end

let setupFailedSent = false;
export function trackSetupFailed(reason) {
  if (setupFailedSent) return; // once per developer: "did setup fail for them?"
  setupFailedSent = true;
  send(EVENT_SETUP_FAILED, { reason });
}

export function trackContribution(meta) {
  send(EVENT_CONTRIBUTION, meta);
}

function send(event, metadata) {
  if (!online) return console.info('[PatchPath] (offline) would track', event, metadata);
  flagsmith.trackEvent(event, { metadata });
  flush();
}

function flush() {
  if (online) flagsmith.flushEvents().catch(() => {});
}
