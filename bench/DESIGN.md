# With-vs-without benchmark

Does the vault make an agent answer better than the same model without it? This folder holds the method; `docs/decisions.md`, under Bench, holds the reasons. The method is ported from the LihFolk Vault V2 benchmark, used with permission.

- `grading.md`: the blind grading rules a grader follows.
- `run.mjs`: runs the arms and the graders through `claude -p`, and `score`, a climb's evaluator (its contract is in `2f3fab6:docs/design-quality.md` §2, "The evaluator contract"). It lives here, not in `tools/`, because it starts processes.
- `../tools/bench.mjs`: `blind`, `report`, `split`, and `score` at the find level and on a graded runs folder at the answer level, which need no model.
- A climb names a full model id: the plugin-off cache keys on `--model` as given (`cacheOf`, `run.mjs:403`), so an alias such as `sonnet` that moves to a newer model keeps the old answers.
- `heldout-a` is a selection set: its losses were traced and the trace decided what was tried next (2026-12-04), so a later change needs a fresh held-out set to measure it.
- `sets/` and `runs/`: the question sets and their results, gitignored like `wiki/`, since they reveal the user's domains.

## A set

`sets/<name>.json` is `{ "meta": {...}, "tasks": [...] }`, or a bare list of tasks. Each task has:

- `id`, kept for life; a changed key gets a new id;
- `category`, `prompt`, `points` (2–4);
- `answer_key`, 2–4 items. An item is a string, or `{ "text": ..., "exact": "<regex>" }` for a number, setting or name: an `exact` item is graded by its regex alone, case-insensitive, at every level;
- `sources`, the primary-source URLs the key was written from, and optional `grader_notes`.

Each task can be answered in about 200 words or a short snippet.

**Build sets.** A set of build tasks (code or a one-page design, graded on whether it covers what matters) differs in three ways:

- `meta.suffix` replaces the line added to every prompt, `SUFFIX` in `run.mjs`, since a build needs more than 200 words. Like `SUFFIX`, it asks for the build alone, not where it came from.
- Each task's `grader_notes` lifts `grading.md`'s length limit to the build's, which grader notes may override.
- A key item may carry `"ref": true` when only the user's own measured data can hit it (their texture ids, their settings), so the arm-neutral items can be scored apart from those.

The build is given in the reply: no arm may write files, so edit-time delivery (an edit hook's page pointers) is not measured.

**Writing the keys.** A fresh agent writes them from primary sources fetched on one day, recorded in `meta`, without opening `wiki/`: the vault may only point to candidate URLs. An item the sources disagree on is either given partial credit in `grader_notes` or kept out of the key, and listed in `meta.disputed`. A candidate task no primary source confirms is dropped and listed in `meta.dropped`.

## Running it

1. Every arm uses the same model, effort, tools and day:
   - **on**: the plugin loaded from the bench copy with `--plugin-dir`, so it runs the code under test rather than the installed version, pointed at that copy, with reads of the copy and the plugin's `search` and `status` pre-allowed. `claude -p` denies any call it would have asked about, so without these the on arm answers from memory, as the off arm does;
   - **raw**: no plugin and no vault, only a folder of the vault's saved sources (`--sources`: `raw/refs` text and `derived/`), with reads of it pre-allowed and one fixed line, `sourcesNote` in `run.mjs`, naming it. Against off it measures what feeding sources alone gives; against on, what the pages add over the sources they were made from. `run.mjs` refuses a sources folder holding `wiki/`, `index.md`, `active.md` or `vault.config.json`;
   - **off**: the plugin disabled.
   No arm has web access: `run.mjs` disallows `WebSearch` and `WebFetch` for each. `answer` also refuses when the set file or the run folder sits inside an arm's folder, or when a text file there names a task id, as a copied set, run or grade file would. Neither arm loads the operator's user settings (`--setting-sources project,local`), so their plugins and output style stay out, and both run with skills off, since the operator's skills can hold the set's facts.
2. Each prompt runs in a fresh, empty folder holding only the domain's marker file, so the on arm reaches that domain. `run.mjs` takes the marker from the bench vault's domains, and refuses to answer when none has one or when `--marker` names none of theirs: without the file, the on arm's session reaches no domain and answers from memory. One line is added to every prompt, `SUFFIX` in `run.mjs`. The answer is every text the main agent wrote in the turn (`turn.mjs`), since the on arm can answer before its lookup replies and add to the answer after.
3. Run each arm at least 3 times.
4. `node tools/bench.mjs blind <set>` strips identifying words and shuffles the labels per task: the bench copy's note keys (a one-word slug only when listed), links to its notes, and its hyphenated slugs in backticks or of three words or more, which `run.mjs` lists in `runs/<set>/names.json`; and each clause about how an answer was made (an agent, a model named in a sentence that also says agent, lookup, effort or model, a lookup, an answer from memory, trust labels, narration such as "let me check" or "I'll answer once it reports back"), though a clause that still holds code or a number keeps its other words, and one that narrates stays only when it holds code. In a fenced block, note keys and paths go wherever they are, but the vault and plugin words are renamed only in a comment, found by the fence's language. Read `runs/<set>/_flags.json` before grading: it lists what was removed from each response, and a response whose meaning changed is graded by hand or dropped.
5. Grade with fresh graders that are never the system under test: no plugin, no tools.
6. `node tools/bench.mjs report <set>` gives, per arm, the total and its spread across runs, a 95% CI over tasks, category totals, the count of -1 items, grader agreement, time and tokens.
7. `node bench/run.mjs lifts <set>` gives the paired bound (`pairedBound` in `tools/lib/bench.mjs`) of on less raw, raw less off and on less off from the graded folder, and `--aa <arm>` the bound of one third of that arm's runs less the next, the noise floor a lift has to clear. It renames the runs in a temporary copy and scores it with `tools/bench.mjs score --level answer`, so it spends nothing. Given a set holding some of the folder's tasks and `--dir`, it scores those tasks alone.

**The bench vault.** The on arm must not write to the user's vault. It runs against a copy with capture set to manual and `lint.upkeep` false. `answer` runs the copy's `.live/`, so the copy needs its own git history with `tools/` committed; `score` runs its working `tools/` instead. After a `score`, the copy's plugin folders are the last try's and its `.live/` is gone, so reset them to its last commit before an `answer` run: in the copy, `git checkout -- .claude-plugin .claude/skills agents hooks mcp tools`, then `git clean -fd` on the same folders. `score` replaces those folders whole, so commit any change in them first that is meant to last. To run `answer` on the copy's working `tools/` instead of its last commit, set `VAULT_WORKING_TOOLS=1` in the environment yourself: `run.mjs` sets it only for `score` (`run.mjs:453`), and a task-b run without it ran stale tools (2026-12-10).

**Where a run lands.** A bare set name reads `bench/sets/<name>.json`; give the full path for a set kept outside the repo, such as those in `~/.vault-bench/sets/`. `answer` writes to `runs/<set name>/` whatever the vault, and `--runs n` answers each task missing from runs 1 to n (`answerJobs`), so `--runs 5` after three complete runs adds `on_r4` and `on_r5`, so a second arm of the same set (an A/B of two bench vaults) lands beside the first: move the first arm's runs out before starting the second, and merge them into one folder to grade them blind together.

## The at-work test

The re-check (`recheck.mjs`) asks closed-book questions, and recall isn't use: an agent that knows a fact can still skip it mid-task. A recalled page only skips upkeep. It leaves delivery only once `at-work.mjs` finds the model applies it unprompted while doing real work, since the answers above are given in the reply and measure no edit time.

- A writer (sonnet, no tools) turns each page into a work task with starter files, a check of 1–3 items, and the terms an applied answer would use. A task or file holding any of those terms is refused and rewritten once, then marked leaked: a task that states the page's point proves nothing.
- The given arm does the task once with the page in its prompt; the off arm does it twice without it. Both run the re-check's model in a fresh temp folder outside every vault, with `Read`, `Write`, `Edit`, `Glob`, `Grep`, `WebSearch` and `WebFetch`, as a session without the vault would have, and with the user's settings, CLAUDE.md, memory, skills, hooks and connectors off. Each work run's row records its tokens, tool calls, web calls and time, from the JSON `claude -p` prints.
- A grader with no tools scores the files each run wrote, and its reply, against the check.
- Verdicts come from the stored rows (`verdictOf`): `invalid` when the given arm fails, as the task can't be passed even with the page; `contaminated` when a run's file tools named a path outside its folder (web calls are allowed); `applied` when the given run and both off runs pass, with no web call in either off run and each within `COSTLY` (1.5) times the given run's tokens; `applied-costly` when they pass only with a web call or past that. A page that saves effort counts as useful, below one that prevents a mistake, so an `applied-costly` page stays delivered. `used.json` lists the pages that are recalled in `known.json` and applied, in the shape `recheck.mjs apply` reads. A control the model didn't recall never lands there, whatever its at-work verdict.
- Each call carries `--max-budget-usd`, and a call starts only while the folder's spend plus that cap stays within `--budget`. claude checks that cap only between requests, and one 62k-token turn went past it, so each request is also bounded by `CLAUDE_CODE_MAX_OUTPUT_TOKENS` sized to the call's cap (the variable is documented at https://code.claude.com/docs/en/env-vars), and each call is killed after `KILL_SECONDS`. A call with no result event, or killed, is charged its whole cap. The kill timer is untested.
- Untested before the first paid run: whether `--permission-mode acceptEdits` lets `claude -p` write in its folder, and whether `disableAllHooks` in `--settings` is honoured. With `--setting-sources project,local`, the user's plugins and hooks aren't loaded either way.

## Known biases

- **Recent-change questions favour the vault by design.** A plain model misses changes made after its training; that gap is part of what is measured. Read the recent category next to the others.
- **Topics overlap the vault's coverage.** Questions come from areas the vault covers, so the result says nothing about areas it doesn't.
- **Keys go stale.** Re-check a set's keys against its sources before reusing it months later.
- **The operator's CLAUDE.md is excluded by path.** `--setting-sources` leaves `~/.claude/CLAUDE.md` loaded, so `run.mjs` passes `claudeMdExcludes` and `autoMemoryEnabled: false` through `--settings` to every arm and grader (a Haiku probe quoted the file's first heading without it and answered NONE with it, 2026-12-09). Runs before that date, cross-a's and fresh-a's baselines included, had it loaded in every arm: their lifts compare like with like, but their absolute scores and tokens don't carry over to later runs.
- **The account's claude.ai connectors reach every arm.** The same probe on the on arm listed `mcp__claude_ai_*` tools beside the plugin's (2026-12-09). Graders drop them with `--strict-mcp-config`; whether the on arm keeps its plugin server under that flag is untested.
- **Blinding hides words, not the arm.** In graded-b (seen 2026-12-04 by comparing each answer's whole turn with its last message, which `bench/runs/graded-b` holds), 29 of 30 on-arm answers spanned more than one message against 0 of 30 off-arm, and on-arm answers keep words like "the source notes". A grader can still guess the arm; compare the gap on regex-graded items with the gap on judged ones to see whether that moved the scores.
- **Tuned sets.** A set already used to improve the vault's pages measures that tuning, not the vault in general. Name such a set as tuned in its `meta`.
