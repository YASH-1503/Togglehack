// A small simulated shell for the tinyflags repo. Real mistakes (testing before
// installing, cd before cloning) fail the same way they would on a real machine.
import { runTests } from './content.js';

export function createTerminal(el, { getCode, emit }) {
  const state = { cloned: false, inDir: false, installed: false, branch: 'main', history: [] };
  el.innerHTML = `
    <div class="term-out" role="log" aria-live="polite"></div>
    <form class="term-in"><span class="term-prompt"></span><input autocomplete="off" spellcheck="false" aria-label="Terminal command" placeholder="type a command, e.g. git clone tinyflags" /></form>`;
  const out = el.querySelector('.term-out');
  const form = el.querySelector('.term-in');
  const input = form.querySelector('input');
  const promptEl = form.querySelector('.term-prompt');

  const prompt = () => `${state.inDir ? '~/tinyflags' : '~'}${state.inDir ? ` (${state.branch})` : ''} $`;
  const setPrompt = () => (promptEl.textContent = prompt());
  const print = (text, cls = '') => {
    for (const line of String(text).split('\n')) {
      const d = document.createElement('div');
      d.className = 'term-line ' + cls;
      d.textContent = line || ' ';
      out.appendChild(d);
    }
    out.scrollTop = out.scrollHeight;
  };
  const fail = (reason, text) => {
    print(text, 'err');
    emit('setup-failed', { reason });
  };
  const setupDone = () => state.cloned && state.inDir && state.installed;

  function run(raw) {
    const cmd = raw.trim().replace(/\s+/g, ' ');
    if (!cmd) return;
    print(`${prompt()} ${cmd}`, 'cmd');
    state.history.push(cmd);
    const wasDone = setupDone();
    let ok = true;

    if (/^git clone( .*)?tinyflags(\.git)?$/.test(cmd)) {
      if (state.cloned) print("fatal: destination path 'tinyflags' already exists.", 'err'), (ok = false);
      else {
        print("Cloning into 'tinyflags'...\nremote: Enumerating objects: 412, done.\nReceiving objects: 100% (412/412), done.");
        state.cloned = true;
      }
    } else if (/^cd tinyflags\/?$/.test(cmd)) {
      if (!state.cloned) (ok = false), fail('not_cloned', 'cd: no such file or directory: tinyflags');
      else state.inDir = true;
    } else if (/^cd( \.\.| ~)?$/.test(cmd)) {
      state.inDir = false;
    } else if (/^npm (install|i|ci)$/.test(cmd)) {
      if (!state.inDir) (ok = false), fail('no_package_json', "npm ERR! enoent Could not read package.json: no such file or directory\nnpm ERR! (are you inside the project folder?)");
      else {
        print('added 42 packages, and audited 43 packages in 2s\nfound 0 vulnerabilities');
        state.installed = true;
      }
    } else if (/^npm (run )?test$/.test(cmd)) {
      if (!state.inDir) (ok = false), fail('no_package_json', 'npm ERR! enoent Could not read package.json: no such file or directory');
      else if (!state.installed) (ok = false), print('> tinyflags@1.4.0 test\n> vitest run\n'), fail('deps_missing', 'sh: vitest: command not found\n(dependencies are not installed: run npm install first)');
      else {
        const r = runTests(getCode());
        print('> tinyflags@1.4.0 test\n> vitest run\n');
        if (r.error) print(r.error, 'err');
        for (const t of r.results) print(`${t.pass ? '✓' : '✗'} validate › ${t.name}`, t.pass ? 'ok' : 'err');
        const passed = r.results.filter((t) => t.pass).length;
        print(`\nTests: ${passed} passed, ${r.results.length - passed} failed`, r.ok ? 'ok' : 'err');
        emit('tests', r);
      }
    } else if (/^git checkout -b [\w./-]+$/.test(cmd)) {
      if (!state.inDir) (ok = false), print('fatal: not a git repository', 'err');
      else {
        state.branch = cmd.split(' ').pop();
        print(`Switched to a new branch '${state.branch}'`);
      }
    } else if (/^git status$/.test(cmd)) {
      print(state.inDir ? `On branch ${state.branch}\nnothing to commit, working tree clean` : 'fatal: not a git repository', state.inDir ? '' : 'err');
    } else if (/^(ls|pwd|clear|help)$/.test(cmd)) {
      if (cmd === 'clear') out.innerHTML = '';
      else if (cmd === 'pwd') print(state.inDir ? '/home/you/tinyflags' : '/home/you');
      else if (cmd === 'ls') print(state.inDir ? 'README.md  CONTRIBUTING.md  package.json  src  test' : state.cloned ? 'tinyflags' : '');
      else print('Try: git clone tinyflags, cd tinyflags, npm install, npm test');
    } else {
      ok = false;
      print(`zsh: command not found: ${cmd.split(' ')[0]}`, 'err');
    }
    setPrompt();
    emit('command', { cmd, ok, state: { ...state } });
    if (!wasDone && setupDone()) emit('setup-done', { ...state });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run(input.value);
    input.value = '';
  });
  setPrompt();
  print('Welcome to the PatchPath sandbox. This is a simulated terminal.', 'dim');

  return {
    run,
    insert(cmd) {
      input.value = cmd;
      input.focus();
    },
    focus: () => input.focus(),
    state,
    setupDone,
  };
}
