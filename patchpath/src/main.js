import { initExperiment, getVariant, trackSetupFailed, trackContribution } from './experiment.js'; // flagjanitor:replace onboarding_flow -> import { initExperiment, trackSetupFailed, trackContribution } from './experiment.js';
import { PROJECT, ISSUES, GOOD_ISSUE, BUGGY_CODE, runTests } from './content.js';
import { createTerminal } from './terminal.js';
// flagjanitor:remove onboarding_flow
// Help panel: one implementation per onboarding variant. FlagJanitor keeps the
// winner's file and deletes the others when the experiment is shipped.
// flagjanitor:end
// flagjanitor:if onboarding_flow=control
import { mountContributingDoc } from './help/contributing.js';
// flagjanitor:end
// flagjanitor:if onboarding_flow=guided
import { mountGuided } from './help/guided.js';
// flagjanitor:end
// flagjanitor:if onboarding_flow=ai_mentor
import { mountMentor } from './help/mentor.js';
// flagjanitor:end

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// flagjanitor:remove onboarding_flow
const DEBUG = new URLSearchParams(location.search).has('debug');
let variant = 'control';
// flagjanitor:end
let stage = 'home';
let selected = null;
let code = BUGGY_CODE;
let testsPassed = false;
const startedAt = Date.now();

// --- tiny event bus the help panels listen to --------------------------------
const listeners = {};
const emit = (ev, data) => (listeners[ev] || []).forEach((fn) => fn(data));
const api = {
  on: (ev, fn) => ((listeners[ev] ||= []).push(fn), api),
  goto: (s) => go(s),
  selectIssue: (id) => openIssue(id),
  run: (cmd) => terminal?.run(cmd),
  insert: (cmd) => terminal?.insert(cmd),
  get stage() { return stage; },
  get terminalState() { return terminal?.state; },
  goodIssue: GOOD_ISSUE,
};

let terminal = null;

// --- stages -----------------------------------------------------------------
function go(next) {
  stage = next;
  document.querySelectorAll('.step').forEach((el) => el.classList.toggle('on', el.dataset.stage === next));
  render();
  emit('stage', next);
}

function render() {
  const main = $('#stage');
  if (stage === 'home') {
    main.innerHTML = `
      <div class="hero">
        <div class="eyebrow">Your first open-source contribution</div>
        <h1>Fix a real bug in <span class="accent">${PROJECT.name}</span>, start to finish.</h1>
        <p class="muted">Pick an issue, set up the project, fix the code, open a pull request. All in your browser.</p>
        <div class="repo-card">
          <div class="repo-name">📦 ${PROJECT.name}</div>
          <div class="muted">${PROJECT.tagline}</div>
          <div class="repo-meta"><span>⭐ ${PROJECT.stars}</span><span>● ${PROJECT.language}</span><span>${ISSUES.length} open issues</span></div>
        </div>
        <button class="btn primary" id="start">Start my first contribution →</button>
        <p class="small muted">tinyflags is a demo project made for PatchPath.</p>
      </div>`;
    $('#start').onclick = start;
  }
  if (stage === 'issues') {
    main.innerHTML = `
      <h2>Open issues <span class="muted">· ${PROJECT.name}</span></h2>
      <div class="issues">${ISSUES.map((i) => `
        <button class="issue" data-id="${i.id}">
          <span class="issue-dot">◉</span>
          <span class="issue-main"><b>${esc(i.title)}</b>
            <span class="labels">${i.labels.map((l) => `<span class="label ${l === 'good first issue' ? 'good' : ''}">${l}</span>`).join('')}</span>
            <span class="small muted">#${i.id} · ${i.comments} comments</span></span>
        </button>`).join('')}</div>
      <div id="issue-detail"></div>`;
    main.querySelectorAll('.issue').forEach((b) => (b.onclick = () => openIssue(Number(b.dataset.id))));
    if (selected) openIssue(selected.id);
  }
  if (stage === 'setup' || stage === 'fix') {
    main.innerHTML = `
      ${stage === 'fix' ? `
        <h2>Fix the bug <span class="muted">· src/validate.js</span></h2>
        <textarea id="editor" class="editor" spellcheck="false">${esc(code)}</textarea>
        <div class="row"><button class="btn" id="run-tests">▶ Run tests</button><span id="tests-status" class="muted small"></span>
          <button class="btn primary" id="to-pr" ${testsPassed ? '' : 'disabled'}>Open pull request →</button></div>`
        : `<h2>Set up the project <span class="muted">· #${selected?.id ?? ''} ${esc(selected?.title ?? '')}</span></h2>
           <p class="muted small" id="setup-status"></p>`}
      <div id="terminal" class="terminal ${stage === 'fix' ? 'short' : ''}"></div>
      ${stage === 'setup' ? `<div class="row"><button class="btn primary" id="to-fix" ${terminal?.setupDone() ? '' : 'disabled'}>Next: fix the bug →</button></div>` : ''}`;
    const prevState = terminal?.state;
    terminal = createTerminal($('#terminal'), { getCode: () => code, emit: termEvent });
    if (prevState) Object.assign(terminal.state, prevState), terminal.run('clear');
    if (stage === 'setup') {
      $('#to-fix').onclick = () => go('fix');
      updateSetupStatus();
      terminal.focus();
    } else {
      const ed = $('#editor');
      ed.oninput = () => { code = ed.value; };
      $('#run-tests').onclick = () => terminal.run('npm test');
      $('#to-pr').onclick = () => go('pr');
    }
  }
  if (stage === 'pr') {
    main.innerHTML = `
      <h2>Open a pull request</h2>
      <p class="muted small">${PROJECT.name}: main ← ${terminal?.state.branch !== 'main' ? terminal.state.branch : 'your-branch'}</p>
      <label class="field">Title<input id="pr-title" placeholder="Describe your change" /></label>
      <label class="field">Description<textarea id="pr-body" rows="5" placeholder="What did you change and how did you test it?"></textarea></label>
      <div class="diff"><div class="small muted">src/validate.js</div><pre>${diffPreview()}</pre></div>
      <button class="btn primary" id="create-pr">Create pull request</button>`;
    $('#create-pr').onclick = createPR;
  }
  if (stage === 'done') {
    main.innerHTML = `
      <div class="hero done">
        <div class="big">🎉</div>
        <h1>Pull request opened!</h1>
        <p>You just made your first contribution to <b>${PROJECT.name}</b>. A maintainer will review it soon.</p>
        <p class="muted small">In the real world: push your branch, open the PR on GitHub, and reply to review comments.</p>
      </div>`;
  }
}

function openIssue(id) {
  selected = ISSUES.find((i) => i.id === id);
  const d = $('#issue-detail');
  if (!d) return;
  document.querySelectorAll('.issue').forEach((b) => b.classList.toggle('sel', Number(b.dataset.id) === id));
  d.innerHTML = `
    <div class="issue-body">
      <h3>#${selected.id} ${esc(selected.title)}</h3>
      <p>${esc(selected.body).replace(/`([^`]+)`/g, '<code>$1</code>')}</p>
      <button class="btn primary" id="take">I'll work on this →</button>
    </div>`;
  $('#take').onclick = () => go('setup');
  emit('issue-selected', selected);
}

function termEvent(ev, data) {
  if (ev === 'setup-failed') trackSetupFailed(data.reason);
  if (ev === 'tests') {
    testsPassed = data.ok;
    const st = $('#tests-status');
    if (st) st.textContent = data.ok ? '✓ all tests pass' : `${data.results.filter((r) => !r.pass).length} test(s) failing`;
    const b = $('#to-pr');
    if (b) b.disabled = !data.ok;
  }
  if (ev === 'command' || ev === 'setup-done') updateSetupStatus();
  emit(ev, data);
}

function updateSetupStatus() {
  const s = terminal?.state;
  const el = $('#setup-status');
  if (!s || !el) return;
  const items = [['cloned', s.cloned], ['in project folder', s.inDir], ['dependencies installed', s.installed]];
  el.innerHTML = items.map(([t, ok]) => `<span class="${ok ? 'ok' : ''}">${ok ? '✓' : '○'} ${t}</span>`).join(' &nbsp; ');
  const b = $('#to-fix');
  if (b) b.disabled = !terminal.setupDone();
}

function diffPreview() {
  const before = BUGGY_CODE.split('\n');
  const after = code.split('\n');
  const lines = [];
  const max = Math.max(before.length, after.length);
  for (let i = 0; i < max; i++) {
    if (before[i] === after[i]) lines.push('  ' + esc(before[i] ?? ''));
    else {
      if (before[i] !== undefined) lines.push(`<span class="del">- ${esc(before[i])}</span>`);
      if (after[i] !== undefined) lines.push(`<span class="add">+ ${esc(after[i])}</span>`);
    }
  }
  return lines.join('\n');
}

function createPR() {
  const title = $('#pr-title').value.trim();
  if (!title) return ($('#pr-title').focus(), $('#pr-title').classList.add('need'));
  // Conversion: the developer completed their first contribution.
  trackContribution({ issue: selected?.id, minutes: Math.round((Date.now() - startedAt) / 60000), tests: runTests(code).ok });
  emit('pr-opened', { title });
  go('done');
}

// --- start: this is where the developer first sees their onboarding --------
function start() {
  // flagjanitor:remove onboarding_flow
  variant = getVariant(); // records the exposure
  showVariantBadge();
  // flagjanitor:end
  mountHelp($('#help'));
  go('issues');
}

function mountHelp(panel) {
  // flagjanitor:if onboarding_flow=guided
  if (variant === 'guided') return mountGuided(panel, api); // flagjanitor:replace onboarding_flow -> return mountGuided(panel, api);
  // flagjanitor:end
  // flagjanitor:if onboarding_flow=ai_mentor
  if (variant === 'ai_mentor') return mountMentor(panel, api); // flagjanitor:replace onboarding_flow -> return mountMentor(panel, api);
  // flagjanitor:end
  // flagjanitor:if onboarding_flow=control
  return mountContributingDoc(panel, api);
  // flagjanitor:end
}

// flagjanitor:remove onboarding_flow
function showVariantBadge() {
  const b = $('#variant-badge');
  b.textContent = 'variant: ' + variant;
  b.classList.toggle('hidden', !DEBUG);
}
$('#btn-new-player').classList.toggle('hidden', !DEBUG);
$('#btn-new-player').onclick = () => {
  try { localStorage.removeItem('patchpath_uid'); } catch {}
  location.reload();
};
// flagjanitor:end

// --- boot --------------------------------------------------------------------
render();
const { online } = await initExperiment();
const badge = $('#mode-badge');
badge.textContent = online ? 'Flagsmith: live' : 'offline demo';
badge.classList.add(online ? 'live' : 'offline');
