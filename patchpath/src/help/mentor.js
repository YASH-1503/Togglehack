// flagjanitor:file onboarding_flow=ai_mentor
// Variant "ai_mentor": a chat-style mentor that reacts to what the developer does.
// Scripted for the demo (no AI calls), so every developer gets the same help.
import { BRANCH } from '../content.js';

export function mountMentor(panel, api) {
  panel.innerHTML = `
    <div class="help-head"><span class="help-icon">🤖</span> Mentor <span class="tag">scripted demo</span></div>
    <div class="chat"></div>`;
  const chat = panel.querySelector('.chat');
  const queue = [];
  let busy = false;

  const say = (html, chips = []) => queue.push({ html, chips }) && pump();
  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const { html, chips } = queue.shift();
      const dots = bubble('<span class="typing">● ● ●</span>');
      await new Promise((r) => setTimeout(r, 650));
      dots.innerHTML = html;
      if (chips.length) {
        const row = document.createElement('div');
        row.className = 'chips';
        for (const c of chips) {
          const b = document.createElement('button');
          b.className = 'chip';
          b.textContent = c.label;
          b.onclick = c.fn;
          row.appendChild(b);
        }
        dots.appendChild(row);
      }
      chat.scrollTop = chat.scrollHeight;
    }
    busy = false;
  }
  function bubble(html) {
    const d = document.createElement('div');
    d.className = 'bubble';
    d.innerHTML = html;
    chat.appendChild(d);
    chat.scrollTop = chat.scrollHeight;
    return d;
  }
  const run = (cmd) => ({ label: `▶ ${cmd}`, fn: () => api.run(cmd) });
  const nextSetupCmd = () => {
    const s = api.terminalState || {};
    if (!s.cloned) return 'git clone tinyflags';
    if (!s.inDir) return 'cd tinyflags';
    if (!s.installed) return 'npm install';
    return null;
  };

  say("Hi! 👋 I'm your mentor. Let's get your first pull request into <b>tinyflags</b>.");
  say('Start with issue <b>#12</b>: it has the <span class="label good">good first issue</span> label and a failing test is already written for it.', [
    { label: 'Open #12', fn: () => api.selectIssue(api.goodIssue.id) },
  ]);

  api.on('issue-selected', (i) => {
    if (i.good) say('Nice pick. The bug is in <code>src/validate.js</code>: <code>isValidFlagName()</code> never checks the length. Take it, then we set up the project.');
    else say(`#${i.id} is a bigger task. For a first contribution, #12 is easier.`, [{ label: 'Open #12', fn: () => api.selectIssue(api.goodIssue.id) }]);
  });
  api.on('stage', (s) => {
    if (s === 'setup') say('Setup is 3 commands. I\'ll give you the next one each time:', [run('git clone tinyflags')]);
    if (s === 'fix') say('Run the tests first to see what fails.', [run('npm test')]);
    if (s === 'pr') say('Good PR titles say what changed. Try: <i>"Reject flag names longer than 64 characters (fix #12)"</i>. In the description, mention that <code>npm test</code> passes.');
  });
  api.on('command', ({ ok }) => {
    if (api.stage !== 'setup' || !ok) return;
    const next = nextSetupCmd();
    if (next) say('✓ Done. Next:', [run(next)]);
  });
  api.on('setup-failed', ({ reason }) => {
    const fix = {
      deps_missing: ['The test runner is not installed yet. Run <code>npm install</code> first, then the tests.', 'npm install'],
      no_package_json: ['You are not inside the project folder yet.', 'cd tinyflags'],
      not_cloned: ['The folder does not exist yet. Clone the repo first.', 'git clone tinyflags'],
    }[reason];
    if (fix) say(`No worries, that's a common one. ${fix[0]}`, [run(fix[1])]);
  });
  api.on('setup-done', () => say(`Setup done! ✅ Optional but good practice: make a branch.`, [run(`git checkout -b ${BRANCH}`), { label: 'Go fix the bug →', fn: () => api.goto('fix') }]));
  api.on('tests', (r) => {
    if (r.ok) return say('All tests pass! 🎉 Open your pull request.', [{ label: 'Open pull request →', fn: () => api.goto('pr') }]);
    const failing = r.results.find((t) => !t.pass);
    if (r.error) say(`The code doesn't parse: <code>${r.error}</code>. Check brackets and semicolons.`);
    else if (failing?.name.includes('65')) say('The failing test is <b>"rejects a 65-character name"</b>. Add a length check to the return line:<pre class="hint">return /^[a-z0-9_]+$/.test(name) && name.length &lt;= 64;</pre>');
    else say(`Still failing: <b>${failing?.name}</b>. Did the change break another rule? Compare with the hint above.`);
  });
  api.on('pr-opened', () => say('That\'s your first open-source contribution. 🙌 Proud of you!'));
}
