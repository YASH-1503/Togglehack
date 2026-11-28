# 🛠️ PatchPath

**Help developers make their first open-source contribution, and use Flagsmith Experimentation to find out which onboarding actually gets them there.**

PatchPath is the main demo app for [FlagJanitor](../flagjanitor). It runs a real Flagsmith experiment with a **primary metric** and a **guardrail metric**, which FlagJanitor then checks, ships and cleans up.

## The problem

Many developers want to contribute to open source but give up before their first pull request. They can't find a starting point, the setup fails, or the docs are hard to follow. Research on newcomers to open source lists barriers like these across orientation, technical hurdles, documentation and social interaction.

Open-source projects (Flagsmith is one) depend on new contributors, so the first-contribution experience matters.

## The experiment

One task for everyone: fix a real bug in **tinyflags**, a small fictional feature-flag library, inside the browser. The four steps are pick issue #12, set up the project in a simulated terminal, make the failing test pass, and open a pull request.

Flag **`onboarding_flow`** decides the help panel on the right:

| Variant | What the developer sees |
|---|---|
| `control` | The project's `CONTRIBUTING.md`, the classic way |
| `guided` | A step-by-step checklist with progress, one-click commands and a code hint |
| `ai_mentor` | A chat mentor that reacts to what you do: recommends the issue, gives the next command, explains a failed setup or test. It is scripted for the demo and makes no AI calls |

| Metric | Event | Role |
|---|---|---|
| First contribution | `first_contribution` (PR opened, tests passing) | **Primary**: should increase |
| Setup failed | `setup_failed` (e.g. `npm test` before `npm install`, `cd` before `clone`) | **Guardrail**: should not increase, counted once per developer |

> **Hypothesis:** a guided checklist or a mentor that reacts to mistakes helps more new developers open their first pull request than `CONTRIBUTING.md` alone, without more setup failures.

The terminal and tests are real logic, not a slideshow. The tests run your edited `isValidFlagName()` in the browser, and setup mistakes fail the way they would on a real machine.

## How Flagsmith is wired

All SDK code is in [`src/experiment.js`](src/experiment.js):
- `identify(pp_<uuid>)` on load, a stable anonymous ID per browser
- `getExperimentFlag('onboarding_flow')` when the developer clicks **Start**, which records the exposure
- `trackEvent('setup_failed')` and `trackEvent('first_contribution')`, sent right away (`flushEvents`) so quick leavers are counted too

## Ready for FlagJanitor

Each variant's help panel is its own file, marked with `// flagjanitor:file onboarding_flow=<variant>`. When the experiment is shipped, FlagJanitor keeps the winner's file and **deletes the other two**, removes the flag plumbing (`flagjanitor:remove`), and rewrites the call sites (`flagjanitor:replace`). Tested for all three possible winners: the build passes with no `onboarding_flow` references left.

## Result (experiment #408, simulated traffic)

| Variant | Developers | First contribution | Setup failed |
|---|---|---|---|
| control | 225 | 20.0% | 32.9% |
| guided | 246 | 27.2% (94.1% chance to win) | not reported (only the winner is checked) |
| **ai_mentor** | 224 | **33.0% (99.2% chance to win)** | **10.7%** |

About 695 **simulated** developers (`npm run simulate`, every event tagged `simulated: true`) plus a few recorded demo sessions. `flagjanitor check` said WAIT at 245 and SHIP at 695, and `ship 408` rolled out ai_mentor and committed the cleanup on branch `flagjanitor/onboarding_flow-ai_mentor`. The live site now serves ai_mentor to everyone.

## Run it

```bash
npm install
npm run dev                  # http://localhost:5173/?debug
```

- Without `VITE_FLAGSMITH_ENV_KEY` the app runs offline: force a variant with `?variant=guided` (or `control`, `ai_mentor`).
- `?debug` shows the variant and a **🎲 New developer** button, which gets a new identity and so possibly a new variant.

## Flagsmith setup

```bash
flagsmith login
flagsmith init --project <project> --environment <env key>
node scripts/setup-experiment.mjs create --env <env key>    # flag + 2 metrics + experiment (asks first)
node scripts/setup-experiment.mjs start  --env <env key>
npm run simulate -- 400                                     # SIMULATED developers, tagged simulated: true
```

**Deploy** (e.g. AWS Amplify): app root `patchpath`, build `npm ci && npm run build`, output `dist`, environment variable `VITE_FLAGSMITH_ENV_KEY`.
