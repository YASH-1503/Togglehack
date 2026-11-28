# 🧹 FlagJanitor + 🛠️ PatchPath

**Run an experiment with Flagsmith, then finish it properly: check the result, ship the winner, delete the losing code and archive the flag, with a human approving each step.**

Built for [Toggle Wars: The Flagsmith Experimentation Hackathon](https://www.wemakedevs.org/hackathons/flagsmith) (WeMakeDevs, Nov 26–29, 2026).
Main track: **02 · AI Agents and Feature Flags**

| Folder | What it is |
|---|---|
| [`flagjanitor/`](flagjanitor) | **The tool.** A CLI agent that closes the loop after a Flagsmith experiment |
| [`patchpath/`](patchpath) | **The demo app.** Helps developers make their first open-source contribution, and A/B tests 3 onboardings (CONTRIBUTING.md / guided checklist / mentor) with a primary metric (first contribution) and a guardrail (setup failed). **Try it: https://www.keystrom.yyashh.com/** |

## The problem

Flagsmith's challenge has four rounds: create a flag, pick a metric, split the traffic, **ship the winner**. The first three have good tooling. The last one doesn't:

- When an experiment ends, someone still has to roll out the winner, delete the losing code and remove the flag. That step often never happens, and flag debt piles up.
- Old flags and dead code cause real damage. Knight Capital lost about $440M in 45 minutes in 2012 when a reused flag woke up dead code.
- Deciding too early ("peeking") or on a broken traffic split picks false winners.

## The solution

```
 PatchPath experiment #408 running in Flagsmith
             │
 flagjanitor check 408   ──►  enough data? split OK? ran long enough? clear winner? guardrails OK?
             │                     WAIT / STOP / SHIP
             ▼
 flagjanitor ship 408    ──►  diff of the losing code removed + Flagsmith changes
             │                     "Apply this plan? [y/N]"   ◄── human approves
             ▼
   Flagsmith: winner served to everyone, experiment completed with a rollout decision
   Git: branch flagjanitor/onboarding_flow-ai_mentor, ready for a PR
             │
 flagjanitor finish onboarding_flow  ──►  refuses while any code still reads the flag
             ▼
   flag archived. Nothing left behind. 🧹
```

## How it fits the judging

| Judges look at | Here |
|---|---|
| Use of Flagsmith | experiments, results, rollout, rollout decision and feature archive, all through the Flagsmith CLI and Admin API; PatchPath runs on the JS SDK with exposures, a conversion event and a guardrail event |
| Impact | flag debt and early decisions are common, costly problems; the gaps were confirmed in Flagsmith's own source |
| Creativity | experiment result → automatic code cleanup, with markers for certainty and Claude for code without markers |
| Track 02 | Flagsmith CLI + API ✓, saves real time ✓, **a human approves every change** ✓, clear output ✓ |

## Quick start

```bash
# 1. Flagsmith CLI, logged in
brew install Flagsmith/tap/flagsmith && flagsmith login

# 2. Demo app
cd patchpath && npm install && npm run dev       # http://localhost:5173/?debug

# 3. FlagJanitor, from inside the app's folder
node ../flagjanitor/bin/flagjanitor.mjs audit
node ../flagjanitor/bin/flagjanitor.mjs check 408
node ../flagjanitor/bin/flagjanitor.mjs ship 408 --dry-run
```

Details: [flagjanitor/README.md](flagjanitor/README.md) · [patchpath/README.md](patchpath/README.md)

## Status

**PatchPath (demo app)**
- [x] Built: issue list → simulated terminal → in-browser code fix with real tests → pull request; three help panels behind flag `onboarding_flow`
- [x] Flagsmith (Lantern / Development): flag `onboarding_flow` (control / guided / ai_mentor), metrics **First contribution** (primary, increase) and **Setup failed** (guardrail, not_increase), experiment **#408**
- [x] Deployed on AWS Amplify (app root `patchpath`) at https://www.keystrom.yyashh.com/. Checked live: badge "Flagsmith: live", variant from Flagsmith, events accepted (HTTP 202), no console errors
- [x] FlagJanitor cleanup checked for every possible winner: the two losing help-panel files are deleted, no flag references or markers are left, and the build passes
- [x] Demo traffic on #408: about 695 **simulated** developers (tagged `simulated: true`). `check` said WAIT at 245 (ai_mentor 96.6% but under 100 per variant) and **SHIP at 695: ai_mentor 33.0% vs control 20.0% first contributions, 99.2% chance to win; guardrail OK, setup failed 10.7% vs 32.9%**
- [x] `ship 408` run for real: ai_mentor 100% on the running experiment → completed with Flagsmith's rollout decision → default value. Checked: the experiment split is gone and 20/20 new identities get ai_mentor. Flagsmith's dashboard shows "99% Winner Probability Confirmed" and "ai_mentor rolled out to everyone"
- [x] Cleanup branch `flagjanitor/onboarding_flow-ai_mentor`: 8 files, 360 lines removed, guided and control panels deleted. On that branch no `onboarding_flow` is left, only `mentor.js` remains, `npm run build` passes, and `finish --dry-run` allows archiving (it refuses on the main branch)
- [ ] Open the PR from the cleanup branch, merge, then `flagjanitor finish onboarding_flow`

**FlagJanitor**
- [x] `audit`, `check`, `ship`, `finish` commands
- [x] Trust checks: sample, conversions, SRM against the real experiment split, minimum run time, chance to win, **guardrail metrics**
- [x] Marker engine (deterministic), including `flagjanitor:file` (one file per variant; the losers are deleted on ship)
- [x] Claude engine (`claude -p`, no tools) for code without markers, tested on `examples/checkout/CheckoutButton.jsx`
- [x] Approval prompt, colour diffs, git branch + commit, `--dry-run`; never reuses an existing branch name
- [x] Sends Flagsmith's `rollout_decision` when completing an experiment (required by Flagsmith since Nov 2026)
- [x] Clear errors: shows Flagsmith's own message (e.g. the 5-minute results refresh limit)
- [x] 18 unit tests (`npm test` in `flagjanitor/`)

**Videos** (local, not in the repo)
- [x] 3-minute English video for the judges, from real terminal captures and recordings of the live site
- [x] Longer Hindi walkthrough of the same flow

### Known gaps

- The live site serves **ai_mentor** to everyone (experiment #408 shipped), but still runs the experiment code until the cleanup branch is merged.
- FlagJanitor prints the push and PR command; a human opens the PR.
- Traffic in the demo is simulated, and the demo uses `--min-days 0` because the experiment ran for days, not a full week.
- Experiments completed before Flagsmith added the rollout decision keep their old split on the flag until the next experiment on that flag starts. FlagJanitor's `audit` points them out.

## Deploying on AWS Amplify

- App root: `patchpath`. Set both the build spec's `appRoot` and the `AMPLIFY_MONOREPO_APP_ROOT` variable to `patchpath`, or the build fails. Build command: `npm ci && npm run build`. Output directory: `dist`. Use Node 22 (`nvm use 22`).
- Set the environment variable `VITE_FLAGSMITH_ENV_KEY` (the Development client-side key from Flagsmith → SDK Keys). Without it the app runs in offline mode and sends nothing to Flagsmith.

## Changelog

- **2026-11-28**: Removed the earlier typing-game demo app; PatchPath is the only demo app.
- **2026-11-28**: Ran the full flow on PatchPath #408: WAIT at 245 simulated developers, SHIP at 695 (ai_mentor), `ship` for real, cleanup branch validated, `finish` checked on both branches. FlagJanitor now sends Flagsmith's new required `rollout_decision`, and "no results yet" is WAIT instead of STOP. Recorded the demo videos.
- **2026-11-28**: Deployed PatchPath on AWS Amplify and checked it live.
- **2026-11-24**: Built **PatchPath** (first open-source contribution, 3 onboarding variants, primary + guardrail metrics) and started experiment #408. FlagJanitor gained guardrail checks and the `flagjanitor:file` marker.
- **2026-11-22**: Checked the safe ship order live (winner 100% on the running experiment, then complete): every new user gets the winner. Branch names never collide.
- **2026-11-15**: Found that a completed experiment's split stays on the flag and can't be changed; `ship` now rolls the winner out through the running experiment first. Ctrl+C / Ctrl+D at the prompt means no.
- **2026-11-14**: Built **FlagJanitor** (audit / check / ship / finish, marker and Claude engines). Error messages show Flagsmith's own explanation.
- **2026-11-10**: Installed Flagsmith CLI v2.0.0, created the Flagsmith project, first demo app.
