# 🧹 FlagJanitor

**Finish what an experiment started.** FlagJanitor checks whether a Flagsmith experiment's result can be trusted, rolls out the winner, removes the losing code and opens a branch for review. Once that's deployed, it archives the flag. A human approves every change.

```
flagjanitor audit             what did each experiment leave behind?
flagjanitor check  408        can this result be trusted?
flagjanitor ship   408        roll out the winner + remove the losing code
flagjanitor finish onboarding_flow   archive the flag once no code reads it
```

## Why

An A/B test isn't done when Flagsmith shows a winner. Someone still has to roll the winner out, delete the code for the losing versions and remove the flag. That step often never happens:

- **Old flags are a real risk.** In 2012 Knight Capital reused an old feature flag while dead code still read it on one server, and lost about $440M in 45 minutes.
- **Flag debt piles up.** Teams end up with hundreds of stale flags and no owner, and are afraid to delete them.
- **Flagsmith doesn't close the loop.** Completing an experiment in Flagsmith only records an end time. It rolls nothing out and archives nothing (`transition_experiment_status` in `api/experimentation/services.py`).
- **A completed experiment keeps splitting traffic.** Its split is a system-segment override. Flagsmith blocks deleting it (`409 system_segment_modification`) and blocks changing a completed experiment's rollout, so it keeps serving all variants until the next experiment on the flag starts. Setting the flag's default to the winner changes nothing for the users in that split. We hit this live on an earlier experiment: after completing it with the default set to the winner, 30 new users still got all three variants. Flagsmith has since added a rollout decision when completing (PR #9018, Nov 2026); with it the split is removed. FlagJanitor sends that decision, so `ship` now ends with a clean flag. Experiments completed the old way keep their split.
- **Deciding early is easy to get wrong.** Peeking at results before a test has run long enough can push the false-positive rate from 5% to over 25%.

## What it checks (`check`)

| Check | Default | Why |
|---|---|---|
| Identities per variant | ≥ 100 | small samples swing wildly |
| Conversions per variant | ≥ 10 | a rate built on 2 conversions means nothing |
| **Traffic split (SRM)** | p ≥ 0.001 | a broken split means lost events or broken assignment |
| Run time | ≥ 7 days | covers a full weekly cycle and stops "peeking" |
| Chance to win | ≥ 95% | Flagsmith's own Bayesian number, per variant |
| **Guardrails** | winner not ≥ 95% likely worse | every metric after the first is a guardrail (e.g. "setup failed" must not increase) |

The first metric on the experiment is the primary one. Flagsmith already flips "chance to win" for lower-is-better metrics, so a guardrail is broken when the winner is at least 95% likely to make it worse. That gives **STOP**, even if the primary metric won.

Verdict: **SHIP** (all pass), **WAIT** (not enough data or time yet, or no results computed yet) or **STOP** (results can't be trusted). Exit codes 0 / 2 / 3, so it can gate CI.

**About the split check:** Flagsmith computes an SRM p-value too, but it compares traffic with the flag's *default* variant weights. The official setup prompt sets those to 0 (`--weight 0`), so Flagsmith skips the check for those experiments. FlagJanitor compares against the split the experiment actually uses (`experiment_rollout`). It uses the same chi-squared maths as Flagsmith, ported from `api/experimentation/stats.py`.

## What it does (`ship`)

1. Runs `check`. It refuses to continue unless the verdict is SHIP, or you pass `--winner <key> --force`.
2. Finds every file in the repo that mentions the flag.
3. Rewrites each file as if the flag always returned the winner:
   - **markers** (deterministic, no AI): code wrapped in `flagjanitor:` comments
   - **Claude** (for code without markers): uses the Claude Code CLI (`claude -p`) with tools turned off. It sees one file at a time and returns the new file.
4. Shows you everything: a colour diff per file and the Flagsmith changes.
5. Asks **"Apply this plan?"** Nothing happens until you type `y`.
6. Applies the Flagsmith changes in a safe order: **winner to 100% on the experiment's own split while it's still running**, then complete the experiment with a rollout decision for the winner (Flagsmith then serves it by default and removes the split), then set the flag's default value to the winner. If the experiment was already completed, it explains that the old split is stuck until the next experiment starts. If a step fails, it reports exactly what was and wasn't done.
7. Commits the code changes on a new branch, `flagjanitor/<flag>-<winner>`, ready for a PR.

`finish <flag>` archives the flag, and **refuses** while any file still mentions it. This prevents the Knight Capital failure: a flag is removed only after no code reads it.

Order matters, and it's built in:

```
serve winner in Flagsmith ─► merge + deploy code without the flag ─► archive the flag
   (safe: old code gets the winner)      (flag no longer read)         (nothing left to break)
```

## Markers

They work in any language, because FlagJanitor only looks for the marker text in a line (`//`, `#`, `<!-- -->`, `/* */`).

```js
// flagjanitor:if checkout=paypal          keep this block only if "paypal" wins
// flagjanitor:if checkout!=control        keep unless control wins
// flagjanitor:remove checkout             always remove (flag plumbing)
// flagjanitor:end                         close the block
const v = getFlag(); // flagjanitor:replace checkout -> const v = '{winner}';
// flagjanitor:delete-file checkout        this file only exists for the experiment
// flagjanitor:file checkout=paypal         this whole file belongs to "paypal": kept if it
                                           wins (marker removed), deleted otherwise
```

Marker lines are always removed, and blocks can nest. See [`../patchpath`](../patchpath) for a fully marked app (one file per variant).

## Install and run

Requirements:
- Node 20+
- the [Flagsmith CLI](https://docs.flagsmith.com/) v2, logged in. FlagJanitor uses the CLI's login, so it needs **no API keys of its own**.
- optional: the Claude Code CLI, for code without markers

```bash
flagsmith login                 # or, self-hosted: source <path>/flagsmith.env
cd your-app
flagsmith init --project <p> --environment <env key>   # writes flagsmith.json

node path/to/flagjanitor/bin/flagjanitor.mjs audit
node path/to/flagjanitor/bin/flagjanitor.mjs check 408
node path/to/flagjanitor/bin/flagjanitor.mjs ship 408 --dry-run
node path/to/flagjanitor/bin/flagjanitor.mjs ship 408
```

Options: `--env`, `--repo`, `--engine auto|markers|claude`, `--winner`, `--force`, `--min-days`, `--min-n`, `--min-conv`, `--confidence`, `--refresh`, `--ignore`, `--dry-run`, `--yes`, `--json`. Run `flagjanitor --help` for the list.

**Self-hosted Flagsmith** works the same way: FlagJanitor talks to whatever instance the CLI is pointed at (`FLAGSMITH_API_URL`).

## Tests

```bash
npm test     # 18 tests: markers, SRM maths, verdicts, guardrails
```

## Files

```
bin/flagjanitor.mjs   the CLI: audit, check, ship, finish
src/checks.mjs        trust checks + verdict (SRM, sample, run time, winner)
src/flagsmith.mjs     Flagsmith calls through the Flagsmith CLI
src/scan.mjs          find files that mention a flag
src/markers.mjs       deterministic cleanup
src/ai.mjs            Claude cleanup for code without markers
src/ui.mjs            diffs, colours, the approval prompt
examples/checkout/    an unmarked React file for the Claude engine
```
