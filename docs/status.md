# Where the vault's work stands

Last checked 2026-12-10, at `680cd1a`; the Design docs and the user's waiting items on 2026-12-13, at `2f3fab6`. This file holds what a session needs that is in no other file in git: which docs are still live, the rules for measuring, and the decisions waiting for the user. The decisions already made, and why, are in `docs/decisions.md`. Git, the tests and the live design docs are the source of truth for the rest. When you move one of the items below, change this file in the same change.

## Branches

- `review/2026-12-09` was fast-forwarded into `main` and pushed on 2026-12-10 (`git reflog main`). Only the user decides when later work merges into `main`.
- The roblox-vfx skill's catalog line is on osaskills' local `main` (`816b0d05`) and isn't pushed.
- On 2026-12-11 the user had the old worktrees, their patches and every branch merged into `main` deleted. Every one was merged (`git branch --merged main`), so `main`'s history holds their tips: candidate/digit-length cf2bf0f, candidate/footnote-defs 889521f, candidate/footnote-dupes 47aeee0, claude/catalog-delivery a2a4efc, claude/distil dff0337, claude/intake-catalog 09bb2cd, claude/prompt-hook-25k 5448102, claude/search-scale ffdd400, claude/task-bench b6a2715, claude/upkeep-shape f017b17, merge/overnight-1 d00f85d, worktree-agent-a105b0278a0639307 8bff78e, worktree-agent-a01ce/afe7a 03958b4. `.claude/old-worktrees/` now holds only the eval results copied out of them.
- The `wt3` worktree (detached at fd55687, 25 uncommitted bench and docs edits from 2026-12-08) was removed on 2026-12-13; its edits are `.claude/old-worktrees/wt3-dec8-fd55687.patch`, which `git apply --cached --check` accepted against fd55687. Three spike branches became tags: `archive/item11-hook-trigger`, `archive/wild-real-misses`, `archive/wild-stamp`.
- Since 2026-12-13 each part is built on its own branch and merged by the main session once it is satisfactory: its own check is green, its affected tests pass, and no known fault loses data, gives wrong results or crashes. The user stopped reviewer rounds that day ("no more reviewers, its just gonna keep looping").
- `main` was pushed on 2026-12-14 at `c5552fa`, with the merges below; `be-god/rsi`, `improve/stable-refresh` and `improve/on-demand` were then deleted, their tips in `main`'s history.
- `be-god/rsi` was merged into `main` on 2026-12-13 (78ea62f): the free gate (`tools/improve.mjs`), its design (`docs/design-improve.md`) and three experiments in `.claude/improve/`. The gate replays only when exams exist: seed them with `node .claude/improve/seed-exams.mjs <vault>`. On a copy of the vault (2026-12-13) a quiet run took 0.38 s, and a changed one replayed 78 exams in 43 s, passing 70. A red result reaches only `.state/improve/rounds.jsonl`. Its baseline on the real vault is 70/78 exams. `be-god/wild-rsi` (ffaf920) holds the compiled-pages spike, which lost 5/12 to 10/12.
- `improve/on-demand` was merged into `main` on 2026-12-14 (`c5552fa`): the gate and refresh run on demand from `/lint`, and the Windows task `vault-improve-nightly` was deleted.
- `improve/stable-refresh` was merged into `main` on 2026-12-14 (`0e2a9bd`): replays wait out the index's racy window, and refresh checks each source on its own interval. Its stability check is `.claude/improve/stable/`.
- `be-god/future-proof` was merged into `main` on 2026-12-11, then deleted with its worktree. Its census spike, `be-god/wild-formats`, was deleted unmerged at d89e270; `main` holds the census rebuilt from it.
- The delivery canary (`reference/delivery.md`, after the session-start lines) is in `main` (`0d0351c`). A pass proves only that the session-start, prompt, lookup-call and vault-call hooks reach a `claude -p` session on that version and model and that the vault's MCP server answers a `search` call there (one paid run passed on 2.1.345 with claude-haiku-5-5 on 2026-12-13, from a throwaway clone, $0.003): the lookup hook answers the Agent call itself, so the `vault-lookup` agent isn't exercised, and the run drops the plugin's MCP servers (`--strict-mcp-config`) and is given the vault's as `vault` (`--mcp-config`), so the plugin's tool names (`mcp__plugin_obsidian-vault_vault__*`) aren't either. With `delivery.lookupSeed` true the canary still gets the refusal, since `lookupCall` (`tools/lib/handlers/lookup-call.mjs`) never seeds a call made from the canary's scratch project, where the agent would have no search tool; `test/page-delivery.test.mjs` checks it.

## Design docs

A design doc stays here only while it is live or waiting. Once it is built, its decisions move to `docs/decisions.md` and the doc is removed; git keeps it. Where a doc and the code disagree, the code wins: fix the doc.

| Doc | Covers | State |
|---|---|---|
| `docs/decisions.md` | every settled choice and its reason, and the items waiting for a trigger | live |
| `docs/design-ingest.md` | intake, catalog, distil, retrieval, the task bench, upkeep, scale | live; its §5 is the progress table and the record of measurements |
| `docs/design-learn-loop.md` | learning from work (NeoCognition's symbolic world models), piloted on osaskills roblox-vfx: a Setup map and a growing build kit | draft, parked (2026-12-13); waits on the user's answers in its §6 |

The VFX notes were merged as pages under `wiki/roblox-dev/`, but the merge plan (`2f3fab6:docs/design-reframe.md` §6) was not checked item by item (seen 2026-12-10).

## What the measurements say

The numbers are in `docs/design-ingest.md` §5, under Measurements. In short:
- The vault's gain is on facts only the user's own reference data holds.
- On general knowledge, every arm scores about the same.
- On task-b, the fresh confirmation set, the vault tied raw sources inside the noise, and both beat no vault.
- Refusing the lookup agent's call, with the passages in the refusal, beat seeding it, so the refusal is now the default.
- On fresh-a's search split (2026-12-13, one run each) the on arm with the refusal cost $4.93 a run for a lift of 0.344, against $2.51 and 0.256 for the Dec 9 plugin (`03958b4`), which seeded the agent. Since then the pages after a question's best page take at most 0.3 of its share, never less than 0.1 of the budget (`lookupExcerpts`, `tools/lib/excerpts.mjs`): in a replay of that run's lookups the passages lost 25% of their text and 1 of 87 answer-key items, and one paid run before the floor scored 0.351 at $4.18. On fresh-a's holdout (3 runs each, 2026-12-13) the branch with the floor and the nudge rule scored a lift of 0.326 at $4.02 a run, against 0.338 at $4.40 for main before it (`7c567c6`); the cached base arm's same answers scored 0.301 and 0.317 in those two scorings, so the gap is inside the grading noise.
- AGENTS.md was cut from 26.4 KB to 8.1 KB on 2026-12-11, about 6k fewer input tokens per session (measured on the quiz runs). A blind quiz checked the cut: `claude -p` Sonnet sessions in folder copies, 3 runs per arm, graded by Opus against a key (the session's scratchpad, not kept). It measured no loss:
  - On 15 questions, the final text scored 15.0 against 14.5 for the original, at $0.106 against $0.137 a run. The original's half-points were all on one question, whose key wants worktree advice that only the cut holds.
  - On 10 questions about facts moved to `reference/`, it scored 9.83 against 9.33, at $0.28 against $0.15 a run, because the agent read `reference/` for them. These questions aren't held out: the text was revised after they were first graded, and they ran at `5b49be2`, before the last edits to AGENTS.md.
  - `test/context-load.test.mjs` holds AGENTS.md under 8 KiB.
- Format breaks are guarded by `test/shapes.test.mjs` over `test/fixtures/shapes.json`: the shape of each note and row the real vault held, with no user text. Re-run `node test/census.mjs <vault folder>` after the tools start writing a new shape. Rule notes have no shapes yet, since the vault holds none. Tools from before topic folders (`114fca3^`) read today's notes right, but their `lint --fix` would move them back to kind folders, so checking out an old commit in the vault folder, which makes its tools live, is a way old tools can harm newer data (found by one probe of that commit, not a survey).

## The efficiency push (started 2026-12-07)

The targets were set with the user and are recorded in auto memory (`efficiency-effort.md`), since `docs/design-efficiency.md` was never written. Each try's numbers are in the climb's record, `~/.autoresearch/runs/vault-tokens/TASK.md`, outside the repo.

| Target | Result | Source |
|---|---|---|
| Tokens per answer ≥30% below the baseline | Met by try 7, the seeded lookup: −44% on confirm. The shipped default is the refusal instead, which has no fresh-a confirm number. Try 5, the nearest to it, scored −47% on holdout. On task-b the refusal used 131.7k tokens per answer against 169.8k for the seeded lookup, but its runs cost more ($2.48 against $1.63). | TASK.md (try 5, try 7 confirm); `design-ingest.md` §5 |
| Answer quality holds (gain lower bound ≥ −0.03) | Met: try 7's confirm gain was +0.006 [−0.023, +0.036]. | TASK.md |
| Lift doubled, or ≥0.25 | Missed: lift was 0.298 against 0.292 for the code before the push. The target was double that, 0.58; the lift stayed flat. | TASK.md (try 7 confirm) |
| Session start ≤0.3 s | Borderline. Timed 2026-12-11 through the plugin launcher, back to back: 304–329 ms median on this vault, 224–288 ms on a scratch clone of it. A start that followed a build from the working `tools/` took 1,152–1,229 ms on the clone before `ac4c065` and 215–240 ms after: with `core.autocrlf`, tools/ and its `.live` copy differed in line endings, so their code stamps differed and each rebuilt after the other (about 1.1 s). An uncommitted edit to a stamped file still does. Of a warm start, node's spawn takes about 70 ms and reading the notes about 110 ms; `VAULT_TRACE=1` prints a hook's phases. | `test/live.test.mjs` (the build-once test); the commit message of `ac4c065` |
| Off-topic prompts get no pages | The planned labeler test of the nudge never ran. Prompt excerpts were measured instead (18–26% of them helped) and are off by default. The nudge now skips prompts of fewer than three words past the stopwords and no `?`, and goes beside page pointers: of 140 recorded prompts (2026-12-07 to 12-13) it went on 80 against 107, the first taking it off 49 and the second putting it back on 22, and on all 3 that led to a lookup against 1. 22 prompts now carry pointers and the nudge both, which no run has measured. | TASK.md; `reference/delivery.md` |
| Test suite ≤60 s | Missed. Tools now run in worker threads of the test (`test/inproc.mjs`), and long files run as shards. Under load from two other testing sessions, interleaved with main, `--every` took 168–192 s against 255–487 s, with about 20% less CPU time. With no other session testing, `node test/affected.mjs --all` took 126 s and 118 s (98 files) after the 2026-12-13 merges; main's three idle runs that morning gave a 202 s median. A guess, not measured: most of what is left is each tool call loading its modules cold, about 3,700 a suite. Whether 60 s is meant on an idle machine is open. | the commit message that adds this row |
| Scale to 25k notes | Search passes. The prompt hook is borderline, and two slow no-index cases are open. | memory, linked sessions |

## Measuring

- **How to run the bench.** The method and its gotchas are in `bench/DESIGN.md`, and where the data lives is in `~/.vault-bench/README.md`. An `answer` run uses the bench vault's last commit unless `VAULT_WORKING_TOOLS=1` is set.
- **Never open these:**
  - fresh-a's `splits/fresh-a/holdout.json`, `confirm.json` and `build/fresh-a/` (only `search.json` may be read);
  - task-b's keys: pass `~/.vault-bench/sets/task-b.json` only as a path;
  - `cross-a.json` read whole.

  Report holdout, confirm and task-b results as aggregates only.
- **task-b is used up as a holdout.** It gated the paid confirmation and the seed-recall climb. Don't tune ranking or excerpts against it again.
- **Free replays.** These count answer-key items in the passages a lookup returns:
  - use a fresh index per arm;
  - backdate the files an arm wrote by more than `delivery.settleSeconds`, since a newly written page isn't delivered before then (`settledNotes`, `tools/lib/rules.mjs`);
  - fresh-a's bench vault holds only its own domain, so it can't see a change to the user's wiki.
- **The model re-check** (`bench/recheck.mjs`, its usage in the file's header): `recheck.model` in `vault.config.json` names the model whose `known_by` marks spare pages upkeep; `applied_by` marks from `bench/at-work.mjs` hide pages from unprompted delivery for the model they name. Both carry the hash of the text checked (`reference/notes.md`). Each call is bounded by the set's `meta.callBudget` through `bench/call.mjs`, the call path `bench/run.mjs` and `bench/at-work.mjs` share: it writes that cap to the ledger as reserved from `--budget` before the call starts, passes half of it as `--max-budget-usd`, limits each request's output with `CLAUDE_CODE_MAX_OUTPUT_TOKENS` and kills a call past `meta.callSeconds`; a killed call, or one whose result names no cost, is charged the cap or what its stream shows, whichever is more. `--max-budget-usd` alone doesn't bound a call: claude checks it between requests, and one request once ran to 62,152 output tokens and one answer cost $1.25 (read in `bench/run.mjs` and `bench/recheck.mjs`, not retested). One haiku call with a 300-token output limit, asked for a 3,000-word essay (2026-12-13), made 4 requests, each cut at 300 tokens, and cost $0.0017. A call that costs nothing and uses no tokens, as at an account's usage limit, saves nothing and stops the stage (exit 3).
- **Spend.** Every paid run needs the user's yes and a cap, stated before it runs. Bench spend on 2026-12-10 was $30.34. No scheduled task is set (`list_scheduled_tasks`, 2026-12-10); the two paid-run tasks made that day are gone.

## Waiting on the user

Don't act on these unasked. The list holds the larger items; the smaller ones are in `.claude/overnight/2026-12-10.md` under Open questions.

1. **Push osaskills' `main`.**
2. **The catalog reaches work through the skills, not the hooks** (the user, 2026-12-11). Delivering parts from the prompt hook and a refused lookup was built and removed the same day: on real prompts, 8 of the 27 that got parts were asking for the part named (`dfd437c`, in `main`'s history). roblox-vfx calling `search` with `catalog: true` for each layer it builds is on osaskills' branch `vfx-catalog-reach`, unmerged. On task-a's 3 VFX build tasks, dates and replacement labels on catalog parts (branch `claude/ref-ageing-3247f9`) measured no difference, and a drop of up to 0.18 isn't ruled out. The bench turns skills off, so the skill's catalog step went in each task's suffix. Over 6 runs, every run searched the catalog. The change scored 70.8% against 73.6% for the code before it (paired −0.028, 95% bound −0.181 to +0.069), with 123 catalog calls against 100 and $2.38 against $2.12. No part it showed carried a deprecation flag, so the flags weren't exercised. The no-vault arm (59.3%) ran without the catalog step, so its gap mixes the step with the vault: the code before the change cleared it (+0.144, bound +0.014 to +0.264), and the change's bound crossed zero (+0.116, −0.028 to +0.292). The keys don't ask which reference is newest. (2026-12-13, the session's scratchpad; $7.30 for the three arms and grading.) Open: a test of whether effects built from catalog parts are kept more often.
3. **Catalog text in `/ingest`.** The skill says to read a binary's derived text in full, but a catalog source's text can be megabytes of rows. It needs wording for kind `catalog`.
4. **10 source checks fail on the fetch side** (2026-12-13, before `25ccc92`): apple, valve and MIT redirect badly; gamedev.net, games.gg, quanticfoundry and unrealengine answer Node with 403; jayisgames isn't UTF-8 (`25ccc92` decodes a named charset, not rerun); two web.archive copies time out or get 429. No re-save fixes them. A re-save adds a file to `raw/`.
5. **Searches a hook's budget cuts short are logged** (`degraded()` in `tools/lib/index.mjs`, tests in `test/search.test.mjs`, 2026-12-11): a stat of the notes cut short, and changed notes the overlay leaves out, each write one line to `errors.log` per hook. The overlay's line needs thousands of changed notes to fire (estimate: 0.87 ms to parse a note, measured 2026-12-11, against about 4 s of a 9 s hook).
6. **An open session's watcher follows a commit.** `tools/index-watch.mjs` runs the watcher on a worker and, each beat, swaps it for the current copy's once a commit replaces its copy, so the new version's index and the generated files are built without a new session: 24.6 s from the switch to the new index on a copy of the vault (523 notes, 2,931 raw rows) under load, 2026-12-12 (test "hands over" in `test/search-watch.test.mjs`). Previous-version serving and its sampled check are deleted: until this version's index is built, searches rank in memory (709-847 ms against 234 ms indexed on that copy). The swap skips a copy whose `index-watch.mjs` can't run on a worker (a checkout back past this change) and waits out a build lock this process holds. Until this version's index is built, a lookup gets no saved sources, which come through the index alone (`tools/lib/excerpts.mjs`, `if (!indexed) return inMemory`), and logs nothing. A swapped-in watcher that fails goes back to the one it replaced; the swap leases the copy it runs. `--stop` reaches the watchers of the stamp it is run with, and a watcher a swap later brings to that stamp if the stop came after its process started. A watcher started before this change keeps the old code, and one idle past 2 h has exited; its session's hooks rank in memory until some session's watcher builds the current version's index, then read it with a stat catch-up. Stamps: `test/stamps.test.mjs` fails when a `libStamp()` leaves out a file it or its listed files import, unless `INFRA` or `LEFT_OUT` there gives a reason; the index's stamp gained `sources.mjs` and `cache.mjs`. A behavioral stamp (hash of derive() over a corpus) was spiked on `be-god/wild-stamp` and not adopted.
7. **Three page fixes from the fix-loop experiment are unapplied** (2026-12-14): `.claude/improve/gaps/1-fix-loop/final-fixes.diff`, to the terrain source page, a trails textures page and the VFX inventory; on a copy they raised the replay from 70 to 73 of 78 with no drops (its README). They change `wiki/`, which git doesn't track.

## Settled on 2026-12-13

The user settled these in the core-plan grilling. The five marked done were done on 2026-12-13 in the main checkout's `wiki/` and `raw/`, which git doesn't track.
- **Texture index by effect type:** drop the candidate page. Done.
- **The two "Texture Library" pages** (`wiki/roblox-dev/vfx-textures/texture-library.md` and `texture-library-2.md`): merge them. Done.
- **The three saved sources that now redirect** (apple `design/tips`, valve and MIT): don't re-save them. Done.
- **The 276 MB Desktop reference folder:** copy it into `raw/refs/`. Done: `raw/refs/vfx-open-source-refs`.
- **MicroGamepad:** update it to Live, as release notes 739 say; the creator docs saved 2026-12-09 call it future. Done.
- **The ref-keyed search split:** retired, not to be rebuilt. `~/.vault-bench/splits/ref-a/` scored the base tools, the seed-recall patch and `a597047` alike while task-b fell on the patch, and its comparison failed on a known-good merge too, so it is no gate (replays of 2026-12-11, `.claude/evals/ref-split/`).

## Untracked working files

These are in the main checkout only: a fresh worktree doesn't have them, and they aren't committed.
- `.claude/overnight/2026-12-10.md`: the day's full log, each measurement with its setup, and the rollback points.
- `.claude/overnight/refresh-noise-cleanup.mjs`: has `--undo` for the 66 saved-source copies moved out of `raw/refs/`.
- `.claude/evals/<name>/`: each check's script and results.
- `.claude/improve/gaps/`: the five experiments on where the gate falls short (2026-12-14), each with a README of its result.
- `after.json` and `vault.local.json.before-creator-docs` at the repo root: of unknown origin, left as found.
