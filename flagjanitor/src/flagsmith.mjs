// Thin wrapper over the Flagsmith CLI (v2+). Reusing the CLI means FlagJanitor
// needs no API keys of its own: it acts with whatever `flagsmith login` (Cloud)
// or `source flagsmith.env` (self-hosted) already set up.
import { execFileSync } from 'node:child_process';

export class FlagsmithError extends Error {}

function run(args, input) {
  try {
    return execFileSync('flagsmith', args, {
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new FlagsmithError('Flagsmith CLI not found. Install it: brew install Flagsmith/tap/flagsmith');
    }
    const raw = `${err.stdout || ''}\n${err.stderr || ''}`.trim() || err.message;
    // Prefer the API's own explanation ({"detail": "..."}) over CLI boilerplate.
    const detail = raw.match(/"detail"\s*:\s*"([^"]+)"/)?.[1];
    const status = raw.match(/returned (\d{3}[^\n]*)/)?.[1];
    const lines = raw.split('\n').filter((l) => !/Think this shouldn't happen|Tell us:/.test(l));
    const msg = detail ? `${detail}${status ? ` (${status})` : ''}` : lines.join('\n');
    throw new FlagsmithError(`flagsmith ${args.join(' ')}\n${msg}`);
  }
}

function json(out) {
  try {
    return JSON.parse(out);
  } catch {
    return out;
  }
}

export function createClient({ envKey } = {}) {
  const env = envKey ? ['--environment', envKey] : [];

  const api = (path, { method = 'GET', body } = {}) => {
    const args = ['api', path];
    if (method !== 'GET') args.push('--method', method);
    if (body !== undefined) args.push('--input', '-');
    return json(run(args, body !== undefined ? JSON.stringify(body) : undefined));
  };

  // Resolve the environment key from flagsmith.json when not given.
  const config = () => json(run(['config', '--json']));

  return {
    api,
    config,
    whoami: () => run(['auth', 'status']).trim(),
    experiments: (env_) => listOf(api(`api/v1/environments/${env_}/experiments/`)),
    experiment: (env_, id) => api(`api/v1/environments/${env_}/experiments/${id}/`),
    results: (env_, id) => api(`api/v1/environments/${env_}/experiments/${id}/results/`)?.results ?? null,
    refreshResults: (env_, id) =>
      api(`api/v1/environments/${env_}/experiments/${id}/results/refresh/`, { method: 'POST', body: {} }),
    // Re-weight a running experiment's own split (the only way Flagsmith lets
    // the experiment's system-segment override change).
    rollout: (env_, id, body) =>
      api(`api/v1/environments/${env_}/experiments/${id}/rollout/`, { method: 'PATCH', body }),
    complete: (env_, id, decision = {}) =>
      api(`api/v1/environments/${env_}/experiments/${id}/complete/`, { method: 'POST', body: decision }),
    featureSegments: (featureId, environmentId) =>
      listOf(api(`api/v1/features/feature-segments/?feature=${featureId}&environment=${environmentId}`)),
    environment: (env_) => api(`api/v1/environments/${env_}/`),
    flag: (name) => json(run(['flag', 'get', name, '--json', ...env])),
    feature: (name) => json(run(['feature', 'get', name, '--json'])),
    setFlagValue: (name, value) => run(['flag', 'update', name, '--value', String(value), '--type', 'string', ...env, '--yes']),
    deleteSegmentOverride: (name, segment) => run(['flag', 'delete', name, '--segment', String(segment), ...env, '--yes']),
    archiveFeature: (name) => run(['feature', 'update', name, '--archive', '--yes']),
  };
}

const listOf = (r) => (Array.isArray(r) ? r : r?.results ?? []);
