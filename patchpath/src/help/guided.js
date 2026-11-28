// flagjanitor:file onboarding_flow=guided
// Variant "guided": a step-by-step checklist with one-click commands and hints.
import { BRANCH } from '../content.js';

const STEPS = [
  { id: 'issue', title: 'Pick a good first issue', text: 'Look for the green "good first issue" label. Try #12.', action: { label: 'Open #12', fn: (api) => api.selectIssue(api.goodIssue.id) } },
  {
    id: 'setup', title: 'Set up the project', text: 'Run these in order. Install before testing.',
    cmds: ['git clone tinyflags', 'cd tinyflags', 'npm install', `git checkout -b ${BRANCH}`],
  },
  { id: 'fix', title: 'Fix the bug', text: 'In src/validate.js, also check the length:', hint: 'return /^[a-z0-9_]+$/.test(name) && name.length <= 64;', cmds: ['npm test'] },
  { id: 'pr', title: 'Open a pull request', text: 'Title idea: "Reject flag names longer than 64 characters (fix #12)". Say how you tested it.' },
];
const ORDER = ['issues', 'setup', 'fix', 'pr', 'done'];

export function mountGuided(panel, api) {
  const done = new Set();
  const draw = () => {
    const current = Math.max(0, ORDER.indexOf(api.stage));
    panel.innerHTML = `
      <div class="help-head"><span class="help-icon">🧭</span> Your path · ${done.size}/4 done</div>
      <div class="progress"><div style="width:${(done.size / 4) * 100}%"></div></div>
      <ol class="steps">${STEPS.map((s, i) => `
        <li class="${done.has(s.id) ? 'done' : ''} ${i === current ? 'now' : ''}">
          <div class="st-title">${done.has(s.id) ? '✓' : i + 1}. ${s.title}</div>
          ${i === current || !done.has(s.id) ? `<div class="st-text">${s.text}</div>` : ''}
          ${s.hint && i === current ? `<pre class="hint">${s.hint}</pre>` : ''}
          ${s.cmds && i === current ? `<div class="chips">${s.cmds.map((c) => `<button class="chip" data-cmd="${c}">▶ ${c}</button>`).join('')}</div>` : ''}
          ${s.action && i === current ? `<button class="chip" data-act="${s.id}">${s.action.label}</button>` : ''}
        </li>`).join('')}</ol>`;
    panel.querySelectorAll('[data-cmd]').forEach((b) => (b.onclick = () => api.run(b.dataset.cmd)));
    panel.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => STEPS.find((s) => s.id === b.dataset.act).action.fn(api)));
  };
  api
    .on('stage', (s) => {
      if (s === 'setup') done.add('issue');
      if (s === 'pr') done.add('fix');
      draw();
    })
    .on('setup-done', () => (done.add('setup'), draw()))
    .on('tests', (r) => r.ok && (done.add('fix'), draw()))
    .on('pr-opened', () => (done.add('pr'), draw()));
  draw();
}
