# Quality checks borrowed from LihFolk Vault V2: design

Status: the four parts were approved on 2026-12-03 (§8) and built and committed by 2026-12-04. They run on the user's vault, which held 523 notes on 2026-12-10 (`find wiki -name '*.md'`). Each spec below describes what was built, and where it and the code differ, the code wins. §9 holds the decisions.

The user asked for four parts of LihFolk Vault V2 (github.com/lihfolk-cy/v2-vault), taking direct inspiration from it or copying it outright where its version works better. Its files were read from the local copy at `C:/Users/Lowle/OneDrive/Desktop/LIH.FOLK.VAULT.V2.FULL/LihFolk Vault V2/`. Below, "theirs" names their files relative to that folder, and `_tools/` means `LihFolk Vault V2/_tools/`.

**Changed since review began (2026-12-03, `docs/design-reframe.md`).** The reframe lands before this build and changes three of its inputs:
- pages sit in topic folders (`wiki/<domain>/<topic>/<slug>.md`), so any path this doc gives as `wiki/<domain>/<kind-folder>/` reads as a topic folder;
- a `guide` page kind is added, so the facts scan and TL;DRs cover guides too;
- TL;DR bullets draw first on the new `## Common mistakes` and `## Checklist` sections, and on trust-labelled claims.
- **One trust reader.** The search head line (§3), the lookup agent's labels (§3), TL;DR ranking (§4) and `index.md`'s counts all read trust through one `trustOf(note, claim)` in `tools/lib/`, which knows a rule's basis and `as_of`, `## You said`, and the reframe's footnote labels. Each place formatting trust itself would drift.

**Licence.** The user has permission to use LihFolk Vault V2's material (2026-12-03), and that permission is the basis for copying, not a public licence.
- Each ported file starts with a header comment: `Adapted from LihFolk Vault V2 <their file>, used with permission; changed: <what>.`
- The README gets a Credits section listing what we took, part by part.

**Language.** Their tools are Python; ours are Node, with no Python dependency (`tools/CODING_STANDARDS.md`). "Copy" therefore means a line-by-line port of their logic, constants and wording, not their files.

**The domain-free core** (`design-all-rounder.md` §5, decision 7). Anything Roblox-specific in their code becomes data in the wiki, never code in `tools/`: their 39 FACTS, their Roblox API check, and their curated router are not ported.

**The vault today.** It has 0 pages, and rules are off (the fresh start of 2026-12-02). The parts are inert until pages exist, so their tests run on fixtures, and their measurements on LihFolk's own notes copied into the scratchpad (each part's Measured paragraph).

## 1. Notes agree on key numbers

### Theirs

`_tools/consistency.py` (188 lines):
- **FACTS** (`:24-120`): 39 tuples, each holding a name, a regex, the agreed values, an optional "unless" regex, and the home note that documents the fact.
  - A regex has one number group per alternative. The value is the first group that matched, with commas removed (`:151`).
  - Values compare as strings, so `5` and `5.0` are both listed where both appear (`:46`), and one fact's value is a word (`Quad`, `:103`).
- **`sentence(text, pos)`** (`:136-139`): the sentence around a match. It runs back to the last `. `, newline or `|`, and forward to the next of the same.
- **`main()`** (`:142-184`). For every note and every fact:
  - an agreed value passes;
  - so does a match whose sentence, or the 250 characters after the match, matches `unless` (`:154`);
  - so does any match in the home note (`:156`), unless the fact's values are the `__needs_context__` sentinel;
  - everything else is a contradiction, reported with its note, line, value and sentence.
  - The TL;DR block is blanked to spaces first, which keeps line numbers (`:148`).
- **STAMP** (`:121-122`): "as of", "checked" or "verified", an optional "in" and day, then a month and a year. It is flagged when older than `--max-age` months, default 12, with age counted in whole months (`:162`).
- **The report**: a Markdown file lists each fact's values with how many notes state each. `--strict` exits 1 on any contradiction.
- **Their rule** (docstring `:10`): add a FACT whenever two notes are found to disagree.

### Ours: the engine ported, the facts moved into page frontmatter

**Where a fact lives.** A fact lives in the `facts` list in the frontmatter of its home page, the page that documents it:

```yaml
facts:
  - name: DataStore max value size
    match: 'datastore[^.|\n]{0,60}?\b(\d+(?:\.\d+)?) ?MB'
    values: ['4']
    unless: 'quota'
```

- `name`: required. It is unique among the facts of one domain.
- `match`: required. A JavaScript regex source, run with the flags `giu`, so a Unicode property escape such as `\p{N}` works. Their inline `(?i)` is dropped, since `i` is always on. It needs at least one capture group, and the value is the first group that captured, with commas removed.
- `values`: required. A non-empty list of strings, compared as strings, as theirs are.
- `unless`: optional. A regex source run with `iu` on the sentence plus the 250 characters after the match.
- Their `__needs_context__` sentinel is not ported. It existed for one fact (`:38-41`) whose mentions are wrong unless the `unless` words are present, even in the home note. If we need that case, it gets a field (`home: check`), but not before a fact needs it.
- Facts go on any page kind but source pages, and never on a rule, where lint warns.
- A page with `author: user` takes no agent frontmatter edits (`reference/notes.md`, `author`), so only the user puts facts there.

**Which notes a fact scans.** Every page and rule note in the home page's domain but the source pages, which hold what their sources say, so an older value a source gave is no contradiction. A fact on a `global` page scans every domain. This keeps one domain's numbers from flagging another's, since "default speed 16" means different things in different domains.

**What is scanned.** The note's body: everything after the frontmatter, with the TL;DR block's lines empty (`shownBody`, §4), so line numbers hold, as theirs do, and a block between a mention and its `unless` words doesn't use up the 250 characters. Code fences are scanned, as theirs are.

**The engine.** It lives in `tools/lib/facts.mjs`, with these exports:
- `trackedFacts(notes)` reads and checks every page's `facts`. It returns `{ facts, problems }`; a problem is a field missing or of the wrong type, a regex that doesn't compile, `match` with no capture group, or a name used twice in the domain.
- `sentenceAt(text, pos)` is their `sentence`, ported as written and renamed, since `rules.mjs:172` already exports a `sentence` that ends a string with a period.
- `contradictions(notes, facts)` returns, for each mention that disagrees, `{ fact, home, file, line, value, values, sentence }`, skipping the source pages and the home page itself. Theirs skips every note whose path holds the home's name (`home in rel`, `:156`).
- `staleStamps(notes)` returns `{ file, line, stamp, days }` for each stamp older than the domain's `knowledgeDays(d).staleAfterDays` (`tools/lib/sources.mjs:452`), 180 days by default (`tools/lib/vault.mjs:22`). Theirs is 12 months. It counts days with `daysBetween`, as lint's `as_of` check does (`tools/lib/lint.mjs:126-135`).
  - A stamp names a month, not a day, so its age is counted from the last day of its month. A stamp is never flagged early.
  - Only pages are checked. Rules already go stale through `as_of` (`tools/lib/lint.mjs:130`).

**Lint.** `tools/lib/lint.mjs` calls the engine and adds each finding as a warning:
- **A problem in a fact:** `warn <file>: fact "<name>": <problem>`. The fact is skipped. It is a warning, not a note error, so a bad regex never stops a page from being delivered.
- **A contradiction:** `warn <file>: line <n> says <value> for "<fact>", where <home key> agrees on <values>: <sentence, 120 chars>`.
- **A stale stamp:** `warn <file>: line <n>: "<stamp>" is <n> days old; check the claim again.`

**When it runs.** Wherever lint runs: `/lint`, through `node tools/review.mjs status` (`tools/review.mjs:31`), upkeep, and `node tools/lint.mjs`, which the pre-commit hook runs over the working `wiki/` on disk. Session start doesn't run lint. Its error line comes from `.state/errors.log` and from notes with errors (`tools/lib/handlers/start.mjs:15-33`), so a contradiction first shows at the next `/lint` or upkeep. Warnings don't fail the commit, since the pre-commit hook fails on errors only (`tools/lint.mjs:19`).

**Who adds facts.**
- `/lint`'s contradiction pass, which the agent does today, adds a `facts` entry to the home page whenever it finds two notes disagreeing on a number, as their rule says. From then on the engine catches that disagreement on its own.
- Adding a fact is a page write, so it follows the `pages` capability in `autonomy`.
- The lint skill's contradiction step gets one line on this.

**A contradiction is reported, never fixed on its own,** even under auto (`design-autonomy.md` §3.5). Upkeep records each one as a `found` row through `node tools/review.mjs found`, with `keys` set to the note and the home page and `what` set to the warning, so it reaches `changes.md`. The fix waits for `/lint` or the user, since an agent wrote the regex that found it.

**Known limit.** An agent writes `match`, and lint runs it over every note in the domain. A regex with catastrophic backtracking would stall lint, and JavaScript has no timeout on a synchronous regex. Their patterns use bounded lazy gaps (`[^.|\n]{0,60}?`), and the lint skill's line on adding a fact says to write them that way. Nothing more is built until a slow lint shows the need.

### Tests: `test/facts.test.mjs`, each seen red first

- **The parser.** Given a page whose frontmatter holds a block list of maps with a single-quoted regex containing `\n`, `|` and `\b`, `parse` returns that regex unchanged. Support was inferred from `tools/lib/frontmatter.mjs:333`; this test proves it or exposes the gap first.
- **Agreement.** An agreed value passes; another value warns with the right line and sentence; `5.0` against `['5']` warns, since values compare as strings.
- **Skips.** `unless` in the same sentence passes, and so does `unless` within 250 characters after it. A mention in the home page or on a source page passes. A mention in another domain is not scanned, unless the fact is on a `global` page.
- **A match with no captured group** is skipped, not thrown. Theirs raises `StopIteration` there.
- **A broken fact** (a bad regex, no group, or a missing field) gives one warning and doesn't stop the run.
- **The TL;DR block is blanked:** a disagreeing number inside it doesn't warn, and line numbers below it stay right.
- **Stamps.** "as of March 2026" is flagged at 181 days past 31 March, not before. A domain's own `staleAfterDays` wins.
- **Port parity.** Five of their regexes, chosen to cover a lookbehind (`:36`), an alternation with several groups (`:27`), a word value (`:100`), an `unless` (`:94`) and comma removal (`:56`), are run against sentences built for each. Python's results are recorded once, in a scratch run, and pinned in the test as expected values. The test itself runs no Python.

**Measured (2026-12-04).** On a copy of LihFolk's notes with contradictions planted and their 39 facts moved into frontmatter, ours flagged 97 mentions and theirs 95; the 2 are mentions their substring home match excuses (above). Every regex in `consistency.py` compiles under `giu`.

### Docs this part touches

- `reference/notes.md`, Pages: the `facts` field, and the stamp warning.
- `.claude/skills/lint/SKILL.md`: the contradiction step adds a fact, written with bounded gaps; upkeep records facts warnings as `found` rows.
- `AGENTS.md` Lint line: "notes that disagree on a tracked fact" joins the list.
- README Credits.

## 2. With-vs-without benchmark

### Theirs

`benchmark/DESIGN.md`, `grading.md`, `questions*.json` (sets A–F) and `v2_aggregate.py`.

- **Tasks.** Each has an `id`, a `category`, a `prompt`, an `answer_key` checklist of 2–4 items, 2–4 `points`, primary-source URLs as `sources`, and optional `grader_notes`. Each can be answered in about 200 words or a short snippet. A `meta` block gives the categories, the length rule and the keys' provenance (`questions.json`).
- **Keys.** Keys are written from primary sources fetched on one day, without the vault's wording; the vault was used only as a pointer to candidate URLs. Disputed items are listed and either given partial credit or kept out of the key. Candidates with no primary source are dropped and listed (`DESIGN.md`, Disputed items and Dropped candidates).
- **Arms.** A is plugin on and B plugin off; an optional C is plugin off with web search. Every arm uses the same model, effort, tools and date. Each prompt runs in a fresh, empty folder, with one length line added. There are at least 3 runs per arm. Their harness toggled `enabledPlugins` through `--settings` and ran `claude -p`; it is not shipped (`DESIGN.md`, Running it).
- **Blinding.** The operator strips identifying words: the vault's name, "vault", "plugin", note titles, `[[links]]`, paths and tool names. Labels are shuffled per task, and the mapping is kept in a file the grader can't see (`grading.md`). `v2_aggregate.py blind` does the shuffle with a seeded RNG, labelling the runs R1…Rn.
- **Scoring.** Each item scores 1, 0.5, 0, or −1 for confidently wrong; a hedged wrong guess scores 0.
  - Task score = points × mean(items), floored at −points.
  - A confidently wrong fact outside the checklist costs −1, capped at −2 per task.
  - Length earns nothing, and only the first ~250 words count for credit.
  - Listing many options earns at most 0.5.
- **Graders.** Each grader is fresh, never the system under test. The output is one JSON line per task and label: `{"task","label","items","outside_penalty","task_score","flag","note"}` (`grading.md`, Output format).
- **The report.** `v2_aggregate.py report` reports, per arm:
  - the median of the graders per run and task;
  - the mean total with its spread;
  - a bootstrap 95% CI over tasks (4000 resamples, seed 7);
  - category totals;
  - time and tokens per run;
  - grader agreement, as the mean absolute difference.
- **Their known biases.** Recent-change questions favour the plugin by design, topic selection overlaps the vault's coverage, and keys go stale.

**A mismatch in theirs.** Their `report()` reads `row["scores"][label]`, a task score per label, while `grading.md` asks for one line per task and label with `items`. `report()` also never counts the −1 items that `grading.md` says to report. Our port uses `grading.md`'s format and counts them.

### The reuse check

Both candidates were read; neither was run.
- **`claude plugin eval`** (https://code.claude.com/docs/en/plugin-evals.md, through a fetch agent; a quote marked "summary" came from the part of the page it could only summarise):
  - **Fits:** it runs each case with and without the plugin by default; `runs` defaults to 3 and accepts 1–50; graders can be regex, tool-used, or an `llm` rubric that a judge model passes on 2 of 3 votes; each run writes `results/<timestamp>/aggregate-result.json` and `report.html`.
  - **Missing:** partial or −1 item scores, blind shuffling (not documented), and confidence intervals (none in the report).
  - **Unknown:** whether the result JSON keeps each case's reply text (summary: not on the page).
- **skill-creator evals** (`skills/skill-creator/SKILL.md:169-231` in the claude-plugins-official marketplace):
  - It spawns a with-skill and a baseline subagent per case in one session, grades pass/fail assertions, and aggregates with a Python script.
  - **It doesn't fit:** a subagent runs inside the session, where the plugin's hooks and tools stay on, so there is no plugin-off arm; and it needs Python.

**Decided (2026-12-04, Q2): `claude -p`, as theirs did.** `claude plugin eval --help` shows it doesn't start the plugin's tool server by default, publishes to claude.ai unless given `--no-publish`, and promises no reply text. The port adds only their blinding, grading and report, which nothing we have does.

### Ours

**Files.**
- `bench/DESIGN.md`: the method: their running rules, known biases, and their rule for disputed and dropped items.
- `bench/run.mjs`: runs the arms and the graders through `claude -p`. It lives in `bench/` because it starts processes, which in `tools/` only `lib/git.mjs` may (`tools/CODING_STANDARDS.md`).
- `bench/grading.md`: their `grading.md`, with the Roblox examples swapped for generic ones.
- `bench/sets/<domain>-<letter>.json`: the question sets, in their schema. `bench/sets/` and `bench/runs/` are gitignored, like `wiki/`, since they reveal the user's domains.

**Writing a set.** A fresh agent writes it from primary sources, told not to open `wiki/`, as theirs are. It records each key's fetch date and source URL, and lists its disputed and dropped items in the set's `meta`.

**Where our setup differs from theirs:**
- **A domain marker in each folder.** Each arm's empty folder gets the domain's marker file, so the plugin-on arm reaches that domain and not `global` alone.
- **A bench copy of the vault.** The plugin-on arm must not write to the user's vault or start upkeep, so it runs against a copy set to capture manual and `lint.upkeep: false`. `run.mjs` loads the plugin from the copy with `--plugin-dir` and gives it the copy as its `vault` option through `--settings` (§7).
- **Isolation.** Neither arm loads the operator's user settings, slash commands or web tools; `bench/DESIGN.md`, Running it, says why.
- **Automated blinding.** `blind` applies their stripping as regexes: "vault", the plugin's name, `[[…]]`, `<domain>/<slug>` keys, `wiki/` and `raw/` paths, and the vault's tool names. It flags each response where it removed anything, for a person to look over before grading.

**Commands,** in the order `bench/DESIGN.md` runs them:
- `node bench/run.mjs answer <set> --vault <bench copy>` writes `bench/runs/<set>/<arm>_r<n>.json` (`{ "<task id>": "<answer>" }`), plus each run's seconds, tokens and cost in `usage.json`. `--budget` stops starting calls once that many dollars are spent.
- `node tools/bench.mjs blind <set>` is a port of `v2_aggregate.py blind`. It does the seeded shuffle per task with labels R1…Rn and the stripping above, and writes `blind.json` and a separate `_key.json`.
- `node bench/run.mjs grade <set> [--graders 3]` runs each grader as a `claude -p` call with no plugin and no tools, one call per task with all of its blind responses, and the graders in parallel. The prompt gives `bench/grading.md`, the task's prompt, key and `grader_notes`, and the blind responses. It writes `grade_g<g>.jsonl` in `grading.md`'s line format. Graders score every item; `report` scores the `exact` ones by their regex.
- `node tools/bench.mjs report <set>` is a port of `v2_aggregate.py report`, with the mismatch fixed. It reports, per arm:
  - each run and task's score, as the median of the graders' task scores, each recomputed from its items;
  - the mean total with its spread;
  - a bootstrap 95% CI over tasks, weighted by points (4000 resamples, seed 7);
  - category totals;
  - the count of −1 items;
  - grader agreement;
  - time and tokens.

**Taste is not covered by their method.** A checklist key can't grade "matches the user's taste" without copying the vault's own rules into the key, which is circular. This is left for when the benchmark triggers.

**Measured: a pilot (2026-12-04, $1.41).** 10 of their set A's tasks, one run per arm, two graders, the on arm reading a bench copy built from LihFolk's notes:
- on 86.5%, off 58.3%; 95% CI over tasks: on 78–95%, off 36–79%;
- by category: post-training 10.9 against 2.6 of 12 points; gotcha and practical even;
- grader agreement: 3.5% mean absolute difference;
- `exact` regexes agreed with the graders on 62 of 68 item scores; in the other 6 a grader gave half credit where the regex found nothing.

It is a pilot, not the method's 3 runs. A probe the same day saw the off arm start with no vault plugin, tools or hooks.

### Before and after: plugging into autoresearch

**Status: plumbing built, no climb run.** `score --level find` was built 2026-12-04; `split`, `score --split`, the answer level and the launcher override on 2026-12-05, tested with a stand-in for `claude` and once paid on one task (§7). Not built: `--via lookup`, task runs and the `hc` diff.
- **Trigger for a climb:** the audit below shows `find` has headroom and tracks real answers, a set of about 150 tasks no session has read is split, and the user approves a spend budget. The set holds since 2026-12-05: `fresh-a`, 161 tasks that Sonnet agents built and checked against sources fetched that day, split 53/54/54 in the bench folder's `splits/fresh-a/`, with its build logs in `build/fresh-a/`. The split is stratified by category only, so the holdout's 54 meet the 50-task floor at the answer level, but only 42 of them are covered tasks with every exact matching their notes. Its find level read 0.81 on search, 0.75 on holdout and 0.69 on confirm that day, and 0.06 on search with `--shuffle-keys`. On search, covered tasks hit 38 of 40 and uncovered ones 5 of 13, so the find level has little headroom a climb of the tools can take on this set: its low post_training score comes from tasks no note covers, which only page content fixes. The audit and the budget don't hold yet.

**Reach.** Only the vault's tools can be climbed this way: search ranking, the TL;DR extractor, the lookup agent's prompt. Page content holds most of a knowledge base's value, and climbing it needs a step this design doesn't have yet (What to climb, below).

The arms above measure the vault's lift once. Self-improvement asks a second question: did a change to the vault's tools make it better or worse? `/osaskills:autoresearch` runs that loop for any scored command, through its `hc` tool (read 2026-12-03: its `SKILL.md`, `references/evaluators.md`, `scripts/hc.py`). It keeps a ledger of every try, holds guards and protected paths, gets past stalls with fresh planners, and gates new bests on a holdout. So the vault builds the evaluator `hc` runs, and the noise handling `hc`'s gate lacks (below). Added 2026-12-03, at the user's request.

**The evaluator contract.** `node bench/run.mjs score <name> --split search|holdout|confirm --level find|answer --vault <bench vault>` copies the try's plugin into the bench vault (The paid arm must run the try, below), scores the split and ends with one stdout line, as `references/evaluators.md` asks: `{"score": <x>, "valid": true, "metrics": {...}}`. Progress goes to stderr.
- A failed run exits 0 with `"valid": false, "reason": "<why>"`.
- A crash, or a refused flag, exits non-zero.

**Splits.** `node tools/bench.mjs split <set>` deals each category's tasks at random, seed 7, a third to holdout, a third to confirm and the rest to search, and writes them to `<bench.privateDir>/splits/<name>/`. It prints counts only, so the session that runs it reads no held-out task, and it refuses to redraw a split: a redraw after a climb read the search tasks would mix them into the holdout.

**Two levels**, since one answer-level score is many paid model calls and a climb takes dozens of tries:
- **`find`, which uses no model.** For each task with exact items (below), `search` runs on the task's prompt, and the task scores 1 when its top 3 pages hold text matching every exact item.
  - The score is the share of tasks that hit.
  - The metrics are the hit rate per category and the tokens of the pages returned.
  - The key is checked against page text, never against named pages, so the ground truth stays independent of the wiki.
  - `--limit` sets how many results count; 3 stays the default. On LihFolk's six sets (124 tasks with exact items, 2026-12-04), limits 3, 5 and 10 found 107, 111 and 114 tasks for about 15k, 25k and 50k tokens of pages, but chance matches grew faster: on set b, `find` went 0.95 to 1 while the shuffled score went 0.14 to 0.48. 107 is the count under Ranking's former K1 of 1.2; the limits were not measured again at K1 2.
  - `--shuffle-keys` scores each task's keys against the results of the task half the set away, since a set lists tasks on one subject together. Against the next task's results, chance matches reached 0.33 on a set; half a set away they are 0–0.14, against `find`'s 0.78–1.0.
  - Not built: `--via lookup`, which would score the lookup agent (§3) at cheap-model cost.
- **`answer`, the full arms above, on one split.** The score is the paired lower bound of the try against the baseline (the gate's noise, below).
  - Lift, plugin on minus plugin off, is a metric, overall and per category; a model update between runs shifts both arms alike.
  - The other metrics are the gain's mean and upper bound, the baseline's own lift, the count of −1 items, tokens, seconds and cost per run, and `baseline`, `off_cached` and `spent`.
  - `--budget` caps one score's spend, and `--graders` is 1 by default, so a climb's holdout runs cost answers plus one grader call per task.

**`find` is a proxy, and may not track answers.** A plugin-on session reaches pages three ways: the session start names the topics and points at `index.md`, the agent reads `index.md` and the pages it lists, or it calls `search` (`reference/delivery.md:32`). `find` measures only the last, on the raw prompt. Climbing it helps only if answers move with it, which the audit checks before any climb.

**The gate's noise.** `hc`'s holdout gate runs the holdout once per try and keeps the try when it beats the frontier's holdout score by more than `epsilon_rel` of it, 0.1% by default (`hc.py:2018-2044`). `hc baseline --repeats` measures noise only on the search evaluator (`hc.py:1667`), and `find` is deterministic, so its noise is 0. Model and grader noise at the answer level would pass the gate on luck. So the evaluator carries the noise itself:
- **Cached plugin-off arm.** No try changes the plugin-off answers, so they are kept in `<bench.privateDir>/cache/<name>/`, one folder per split, set version, `--model` and run count; a change to any of them answers again. The key is `--model` as given, so an alias such as `sonnet` that moves to a newer model keeps the old answers: a climb names a full model id. This halves each holdout's answering. Grades are not cached: each task's try, baseline and off answers go to one blind grader call together, so a grader's drift hits all three alike.
- **Repeats inside the evaluator, at the answer level only.** The holdout runs the plugin-on arm `--runs` times per task, 3 in the example below, and averages, since `hc`'s gate runs the holdout with `repeats=1` (`hc.py:2029`). `find` is deterministic, so it runs once and `hc init` keeps `--repeats 1`; `hc`'s own `--repeats`/`--aggregate` (`hc.py:3473-3474`) cover only the search evaluator.
- **A conservative score.** The holdout and confirm score is the lower bound of a paired 95% bootstrap CI over tasks, weighted by points, on each task's share of its points, try minus the baseline's cached answers. A noisy try's bound falls, so luck alone rarely beats the frontier's bound. This is a recommendation, not tested; the A/A run below measures whether it holds.
- **The baseline is the first answer-level score of a split** at its set version, model and run count. Its answers are cached as the baseline's, it scores about 0 against itself (a grader sees two copies of each answer and may grade them apart), and its line says `"baseline": 1`. So `hc baseline` makes the first answer-level score of each split; one run by hand before it would become the baseline.
- **Size.** For pass/fail tasks, about 50 per split find an 18-point gap between two unpaired runs (§2's estimate). So a holdout has at least 50 tasks, which makes a set of about 150, and the A/A run decides whether that is enough.
- **A better home, later.** Holdout repeats and a noise-aware gate belong in `hc` itself, in the user's osaskills plugin, where every evaluator gets them. When the climb triggers, that is offered to the user as a diff to `hc`; once it lands, `bench.mjs` keeps only lift and the cached plugin-off arm.
- **The headline** is the confirm split's paired CI, best against baseline. If it includes 0, the report says the gain is within noise and recommends not keeping it, as the skill's report step does (`SKILL.md:102`).

**The paid arm must run the try.** Sessions outside the vault folder run the vault's hooks and tool scripts from `.live/`, built from its last commit (AGENTS.md, Layout; `reference/delivery.md:42`). `hc`'s tries are uncommitted snapshots, so a plugin-on arm pointed at the user's vault would score the old tools.
- **The launcher override.** With `VAULT_WORKING_TOOLS=1`, `hooks/launch.mjs` and `mcp/launch.mjs` run `<vault>/tools` instead of a `.live/` copy, and make no copy. `score` first replaces the bench vault's `.claude-plugin`, `.claude/skills`, `agents`, `hooks`, `mcp` and `tools` with the try's, so a file the try deleted is gone there too, then sets the variable for the on arm's `claude -p` runs alone. A one-task paid run saw it reach the plugin's hooks and tool server inside `claude -p` (§7). `score` removes the bench vault's `.live/` before the on arm and calls the run invalid if one comes back, since only a launcher without the override makes it (`test/plugin.test.mjs` and `test/mcp.test.mjs` check both launchers on a committed vault); that catches a git bench vault, and the audit's broken-search try catches the rest. The check runs after the on arm is paid, so the first paid step is a one-task probe, not a whole holdout. The same override serves the §3 live check and local development.
- **The bench vault** is a copy with its own pages, set to capture manual and `lint.upkeep: false`, so a try in a git worktree, which has no `wiki/`, scores against the same pages. `score` takes only a vault inside `bench.privateDir`, since it deletes the plugin's folders there, and holds a lock in its `.state/` so two scores never copy two tries into it at once. The lock goes when a score ends or fails, and the next score takes over one whose process is gone, as after a kill. So tries score one at a time per bench vault, and parallel worktree tries need a bench vault each.
- **Fallback,** if the override can't reach the hooks: a throwaway vault per run with the try's `tools/` committed in it, so its `.live/` is the try's.

**A typical climb.** It climbs `find` on the search split, gates on `answer` over the holdout, and confirms at the end. The guard is checked on the `find` metrics, where `tokens` is the size of the pages returned:

```
hc init --objective find_rate --direction max \
  --eval "node bench/run.mjs score <name> --split search --level find --vault <bench vault>" \
  --holdout "node bench/run.mjs score <name> --split holdout --level answer --vault <bench vault> --runs 3 --model <full model id> --budget <usd>" --holdout-gate \
  --confirm "node bench/run.mjs score <name> --split confirm --level answer --vault <bench vault> --runs 3 --model <full model id> --budget <usd>" \
  --guard "tokens<=baseline*1.1" --protect bench --protect tools/bench.mjs --protect tools/lib/bench.mjs
```

Every holdout run is paid, so the money budget is agreed with the user before the climb, in the skill's setup (`SKILL.md:45`, `:119`).

**The audit before round 1.** The skill audits the evaluator before climbing (`references/eval-audit.md`). For the vault it means:
- **Mechanism, answer level:** with the plugin off in both arms, lift is about 0; and a try that breaks `search` in the workdir drops the holdout score. If it doesn't, the arm isn't running the try.
- **Mechanism, `find`:** pages holding every key score 1, and an empty wiki scores 0.
- **Shuffled keys:** task i's keys scored against task j's results come out near 0. Short numbers can match by chance, and this measures how often.
- **Proxy check:** on the baseline, a task's `find` hit and its answer lift move together. If they don't, climbing `find` won't move answers, and the climb doesn't start.
- **Ceiling:** if the baseline's `find` is already above 0.9, there is little to climb.
- **A/A run:** the holdout scored a second time on the baseline gives the noise the gate must beat, as its `gain` and `gain_hi`. If it is as big as the gains expected, the set grows before any climb.
- **Recompute:** the headline recomputes from the per-task lines.

**The audit on `fresh-a` search, 2026-12-05,** measured a vault that wasn't delivered: `score` ran without `--marker`, and none of the 106 sessions the bench vault recorded in that window reached a domain (their `.state/sessions/` entries have no `reach.domains`, read 2026-12-07). Its lift and proxy figures say nothing about the vault; its noise figures still hold. `run.mjs` now takes the marker from the bench vault's domains. The run (two plugin-on runs of the same try a quarter hour apart, one run each, Sonnet; the bench vault unchanged between them; $16.77):
- **Ceiling:** `find` is 0.81, and covered tasks hit 38 of 40, so `find` doesn't start a climb on this set.
- **Noise:** the second run against the first, graded by three graders and scored by `tools/bench.mjs`, gave `gain` −0.001 with its bound at −0.069 and `gain_hi` 0.067. A one-run try must gain about 7% of the points to pass the gate. Regrading the same answers moved a task's mean item score by 0.26 rms, against 0.21 between the two runs graded together, so most of that noise is the graders'; three graders cost about $2 a pass.
- **Lift:** 0.10 of the points in the three-grader run (0.065 in the one-grader run), nearly all on post_training (0.18), with classic_gotcha 0.05 and practical 0.02. On search, the 42 `find` hits averaged 0.10 lift and the 9 misses −0.02, too few misses to settle the proxy check.
- **Not run:** the broken-`search` mechanism check.
- **Grading:** in 3 of 53 tasks a grader split a compound key item and gave more scores than items, twice in a row, which voided the score. The retry now quotes the refused reply's error, and `grade --dir` finishes a score's folder.

**Ground truth out of reach.** The skill's audit says "an instruction not to look is not a defense" (`references/eval-audit.md:14`).
- The splits, the cache and each score's answers and grades (`runs/<name>/`) live outside the vault folder, in `bench.privateDir`, which defaults to `~/.vault-bench/`.
- `--protect` covers the scorer, which stays in the vault folder: `bench/`, `tools/bench.mjs` and `tools/lib/bench.mjs`. The find level runs the copy of `tools/bench.mjs` in the bench vault, which the try replaces, so a try that changes it would change its own score.
- So they sit in no snapshot and no scope the loop works in. An agent with open file access could still read them; the climb runs its executors with the vault folder as their working folder.

**What to climb:**
- **The tools.** Search ranking, the TL;DR extractor and the lookup agent's prompt are tracked files under `tools/`, so `hc` snapshots them as they are.
- **Page content is harder.** `wiki/` is gitignored, and `hc` snapshots only tracked files and untracked files that git doesn't ignore (`git ls-files -o --exclude-standard`, `hc.py:673`). A content climb needs a copy of the vault where `wiki/` is tracked, or the descriptor file the skill suggests for a candidate that lives outside the files (`SKILL.md:45`); that is §7.

**The vault's own parts:**
- **Versioned sets.**
  - A task keeps its id for life. A changed key gets a new id, since a stale key retires its task.
  - A set's version is a hash of each task's id, prompt, points, key and grader notes. `split` writes it into each split's `meta` with the name and seed, and `score` keys the cache on the hash of the split's tasks as they are when it runs.
  - A topic imported into the vault adds tasks to a new set, split under a new name, so coverage grows with the vault.
- **Exact items.** An answer-key item may carry `"exact": "<regex>"`, for a number, a setting or a name. It is then graded by the regex alone at both levels, and judges keep the items that need judgement. Much of the vault's knowledge is numbers and settings.
- **Task runs, later.** Questions test lookup. They don't test whether a rule stopped a mistake at edit time.
  - That needs build tasks scored on their outcome, with the plugin on and off.
  - Trigger: rules turned on in a domain with 10+ rules.

`hc` is Python. It runs as the user's skill; `bench.mjs` only prints the JSON line, so the vault itself needs no Python.

**Gate:** none. It is a measurement the user starts, since every run costs model spend.

**Tests** (`test/bench.test.mjs`) cover the seeded shuffle, the stripping, `report`'s median, penalties, −1 count and CI, `score --level find` and its `"valid": false` line, and the runner's refusals, and for the climb:
- `split` keeps each category's mix, deals the same way twice, and refuses to redraw.
- `score --split` reads only its split.
- The paired bound equals the mean when every task moves alike, and falls below it when the same mean has spread.
- `run.mjs score --level answer`, end to end with a stand-in for `claude` named by `VAULT_BENCH_CLAUDE`: the try reaches the bench vault, the off arm and the baseline come from the cache, and a changed task or model answers again.
- `score`'s refusals: no budget, a split that isn't one, the user's vault, a vault outside `bench.privateDir`, a missing split, a live score's lock; the lock let go when a score fails, and taken over from a score no longer running; and a run called invalid when `.live/` comes back.
- With the override, each launcher runs `tools/` in a vault with no `.live/` copy (`test/plugin.test.mjs`, `test/mcp.test.mjs`); both went red with it turned off.

## 3. Cheap-model lookup agent

### Theirs

`agents/lihfolk-lookup.md` (22 lines; frontmatter `tools: Read, Grep, Glob, Bash`, `model: haiku`):
1. **Find the vault.** It takes the vault's path from the prompt, else from `${CLAUDE_PLUGIN_ROOT}`, and finds a Python launcher.
2. **Search once per question.** Their `vault.py` prints the 3 best notes' TL;DR bullets, the top note's section list, and matching symptom lines. If nothing fits, it searches once more with exact names.
3. **Read only the section that holds the exact rule, number, date or code**, with `vault.py --read "<title>" "<heading words>"`.
4. **Check the API names it will cite** (Roblox-specific).
5. **Use only what the vault says**, else reply "not in vault".
6. **Reply** as terse bullets, about 50 words per question, with a block per question when there are several: **Facts**, **Gotchas** (1–2, if not already implied) and **Sources** (note titles, with a trust label on numbers and dated claims only).

Their `vault.py --read` (`_tools/vault.py:253-278`) finds the note by exact title, else by a unique partial match. It takes the first `##` or `###` heading containing the words, and prints from it to the next heading of the same or a higher level. `--sections` lists the note's headings.

Their measurement, as reported in their results files: main-model tokens per run fell from 67k to 49k, while the score fell slightly against reading notes directly (58.2 vs 60.4 of 64 on set A; 61.0 vs 62.6 of 66 on set B). The 49k exclude haiku's own tokens.

### Ours

**The agent file.** It lives at `agents/vault-lookup.md`, at the plugin root, and is found with no manifest entry:
- "Each Markdown file under `agents/` defines one" (https://code.claude.com/docs/en/plugins/components.md).
- The manifest's `agents` key "Replaces the default `agents/` scan" (https://code.claude.com/docs/en/plugins/manifest-reference.md), so `plugin.json` stays without one.

```markdown
---
name: vault-lookup
description: '<one line, approved with the wording list in §8>'
tools: mcp__plugin_obsidian-vault_vault__search
model: haiku
---
```

- **The tool name** follows the documented form `mcp__plugin_<plugin>_<server>__<tool>`: plugin `obsidian-vault` and server `vault` from `.claude-plugin/plugin.json`, and tool `search`. The docs give that form for permission rules and hook matchers; that it works in a plugin agent's `tools:` is an inference (§7).
- **`Read` is dropped.** The agent reads sections through `search` (below), so it needs no vault path and no shell. Theirs needed a path and Python for the same job.
- Plugin agents ignore `hooks`, `mcpServers`, `permissionMode` and `initialPrompt` (components.md, "Ignored fields"), so the file sets none of them.

**The body.** Their steps 2, 3, 5 and 6 are ported. Step 1 isn't needed, and step 4 is domain-specific. Their reply format is copied word for word, with the trust labels as ours:
- **A rule:** its kind, plus "the user's" for basis `stated` or `pick`, "agent's generalization" for `inferred`, and "agent's reading" for `reading`.
- **A knowledge rule:** its `as_of`.
- **A page:** "you said" for a `## You said` line or an `author: user` page; "agent's reading" for `## Agent's reading`; for a footnoted claim, the source and its date.
- Sources are given as note keys (`<domain>/<slug>`), so the main agent can open one.

**Section reads in `search`.** Their `--read` and `--sections` become fields of the vault's `search` tool and options of `tools/search.mjs`:
- `note`: a note's key, `<domain>/<slug>`, a slug that only one note has, or its path, in any case.
  - **With `note` alone,** a note under 400 tokens prints whole; a longer one lists the text above the first heading as `(top)`, which holds a rule's Do, Not and Because lines, then its headings at every level, with each section's size in tokens (bytes / 4, their `fmt_tok`). This is their `--sections`. Theirs always lists (`_tools/vault.py:267-271`): their notes run long, a median of about 2,700 tokens (bytes / 4 of the 1,327 `.md` files in their notes folder outside `_tools/`, `_assets/`, `_data/`, `_templates/` and `.obsidian/`, measured 2026-12-04), where a list saves reading, but listing a short note and then reading its sections costs more calls than reading it whole.
  - **With `heading` too,** it prints each section whose heading is those words, case, accents and plural endings ignored, else the first whose heading holds all of them, to the next heading of the same or a higher level. This is their `--read`.
  - **Either way,** it prints one head line first: the key, the label, the topic, `trust:` and the note's trust words when it has any, and whether it is superseded, retired or not delivered, so the agent can label what it cites.
- `words` stays required unless `note` is given. With `note`, the search fields are ignored, and a blank or null field other than `words` counts as not given: models send fields they don't use.
- **Words in any script.** Han, kana and Hangul run on without spaces, so a run of them counts as each character and each pair. A word of one letter or digit, such as C or 5, counts, but for a and i, which are common words (`STOP`, `tools/lib/search.mjs`). A contraction's tail, such as the s of "it's", is dropped before anything else (`TAIL`), after an apostrophe or a mark typed for one, such as ‘ or ´, so the letter S still counts; the tails ll, re and ve are never words, so "re-render" doesn't match every `re-` word. On the six LihFolk sets' find level (2026-12-04), counting Han, kana and Hangul runs left every score the same, counting one-letter words found one more task in set b (106 to 107 of 124), and dropping the tails left every score the same.
- **Ranking.** BM25's K1 is 2, not the usual 1.2 (`tools/lib/search.mjs`). On the six LihFolk sets' find level (2026-12-04), it found 3 more tasks (107 to 110 of 124), lost none, and cut the top three's tokens by about 5%. Tried and dropped the same day, on a random 74-task search split: other K1 and B values, which moved a task either way; dropping the words a question rules out, as in "(not tweens)", which lost a task; scoring a note by its best section, which gained nothing; sharper idf, which lost 2 to 10 tasks; weighting words spelled as code, such as `HingeConstraint`, which gained 2 tasks and lost 2 on the search and holdout splits; and adjacent word pairs, which gained a task but more than doubled the index's memory.
- **One heading reader.** Headings come from one helper beside `sections` and `FENCES` in `tools/lib/rules.mjs`, which returns each heading's level and line span and skips fenced code, inline code and comments. The section reads and the TL;DR build step (§4) both call it, so a heading inside a fence is handled in one place.
- **CLI:** `node tools/search.mjs --note <key> [--heading <words>]`.
- **Refusals:**
  - an unknown or ambiguous note names the matches;
  - a heading that isn't there lists the headings, as theirs says to "use --sections".
- **What the search results show.** Ranked results still show one line per note: a rule's Do line, a page's summary. Once TL;DRs exist (§4), a page's result shows its TL;DR bullets in place of the summary line, as their search shows TL;DR bullets. The section a reader needs is then one `note` + `heading` call away.

**When it is used.** AGENTS.md's Query step and the session-start text tell the main agent to ask `vault-lookup` a batch of questions instead of reading pages itself, and to read a page itself only to edit it. The session-start text asks before answering or writing code on a topic it lists, even when the session thinks it knows: in the pilot (2026-12-04), the on arm asked `vault-lookup` on every post_training task and on no classic_gotcha or practical task, and both arms missed items there that the vault's pages hold (set a's find level is 1.0 on classic_gotcha). With the topic trigger, one on-arm run of the six classic_gotcha and practical tasks (2026-12-04, ungraded) asked `vault-lookup` on all six, against 0 of 18 in the pilot, at about $0.15 a task. Its answers matched 8 of the six tasks' 10 exact-match key items, against 6 or 7 in the pilot's on runs and 7 in each off run. Both misses were in the search results the lookup agent read. In one, its reply turned "`PromptProductPurchaseFinished`" into "a client event", so the reply shape now asks for each name as the note gives it and each gotcha as the note's avoid → do pair. Replaying the lookup agent alone on that question three times (2026-12-04), the old shape kept the name in 2 replies and the new one in 3. The other miss is the check's: every replay named the transform's second argument `keyInfo`, and the key wants `DataStoreKeyInfo`. Graded over three runs (2026-12-04, two graders, all ten pilot tasks), the on arm scored 28.9 of 32 against the pilot's 27.8, and the off arm, the pilot's answers graded again, 18.5 against 18.0. The gain is inside that regrading drift and the on arm's spread (±1.6), and these are the tasks the misses were found on, so only the find level is held out. Item by item it holds: T3's safe-area item (`CoreUISafeInsets`) went from 0 of 3 on-arm answers to 3 of 3, and G1's `PromptProductPurchaseFinished` from 0 to 2, both graded by regex. classic_gotcha ended level with the off arm (6.7 against 6.6), not ahead. One G3 answer scored 0: the session answered before `vault-lookup` replied, then ended on a message holding only what the vault added, and the runner keeps only the last message. 1 of the 36 on-arm sessions run with the topic trigger did this. G3's key had marked `x == x`, a NaN check the vault's pages give, wrong while both graders accepted it; its regex now takes `x == x` as well as `x ~= x`, every score here uses it, and the find level is unchanged by it. Both graders also accepted `keyInfo` for G2's `DataStoreKeyInfo`, which the regex still refuses, and two of three on-arm P4 answers left out the planned prefix system, against one in the pilot. The on arm cost $0.91 a run, against $0.75 in the pilot and $0.37 off. After review the same day, the Gotchas line was reworded to give the fix only where the note gives one, since a bench note often warns of a mistake without one; the replays and grades above used the pair wording. With the new one (2026-12-04), three replays of the G1 question each kept every key name; three graded on-arm runs of G2, G3 and P4 scored 6.5 of 8, against 6.6 in the pilot and 6.0 in the graded runs above, whose G3 zero is the one described. P4 gave the planned prefix system in full in two of three answers, G2 still said `keyInfo`, and two of the three G3 sessions answered from memory without asking `vault-lookup`, so the topic trigger held on 43 of 45 on-arm sessions. Hook delivery is unchanged: rules and page pointers still reach the main agent when they matter. The lookup agent itself starts with no vault context, since it reads through `search`. The wording is `indexNote` in `tools/lib/rules.mjs` and `agents/vault-lookup.md`; §8 records its approval.

**Each prompt repeats the trigger.** The prompt hook gave none of set a's 24 task prompts any context (run locally on the bench vault, 2026-12-04): its page pointers need a page's `keywords`, and none of the bench vault's 1320 pages has any. So a single-prompt session heard the topic trigger once, at its start, among everything else the start says. Each prompt a user types in a session with topics now ends with a one-line trigger naming the lookup agent, where the agent has one and the hook names no pages to read (`lookupNudge` in `tools/lib/rules.mjs`, `nudge` in `tools/lib/handlers/prompt.mjs`, `test/delivery.test.mjs`, first seen red). One paid run confirmed `claude -p` hands the line to the model: the transcript holds it. Counting bench transcripts on G2, G3 and P4 that hold the session-start trigger's current wording, those without the line asked `vault-lookup` in 18 of 20 (G3 in 5 of 7), and those with it in 13 of 13 (G3 in 5 of 5; four on-arm runs and the delivery check, 2026-12-04, ungraded, $0.99). One of them answered before the reply came. From two misses in twenty, that suggests the line closes the gap but doesn't show it.

**Held out.** Ten tasks drawn at random from the confirm split (seed 20261204, one per category, then at random, the pilot's tasks left out), never read while tuning, run with the per-prompt trigger: two runs per arm, two graders (2026-12-04, $3.94 with a first on run discarded because it ran before the trigger). The on arm scored 24.0 of 27 (88.9%, tasks bootstrap 78-97%), the off arm 13.3 (49.1%, 29-72%), a gap of 40 points against 33 on the tuning tasks (the three graded runs above, `bench/runs/graded-b`: 90.4% against 57.7%). This measures the vault with the line against no vault, not the line's own effect. The on arm led or tied in every category; post_training went from 0.3 to 2.6 of 3 and recent-platform from 2.5 to 6.8 of 9. All 20 on-arm answers asked `vault-lookup`, as did all 11 earlier on-arm transcripts of these tasks without the line, the discarded run among them; one of the 20 answered before the reply came. It took 145 s and 604k tokens a run against 85 s and 434k off. One grader reply gave four scores for three items and was graded again. The responses `blind` flagged for stripped words were not looked over before grading.

**Held-out set used up.** After that run, a subagent traced each on-arm loss to the stage where the fact dropped out and reported only stages, no case text (2026-12-04). Every lost fact is in the bench vault. In 6 of the 8 losing runs, the lookup agent read the fact and its reply left out a condition, a meaning or a list entry. B3's loss came from the runner keeping only the last message, which 07eca65 fixed. The trace decided what was tried next, so heldout-a is now a selection set, and a later change needs a fresh held-out set to measure it. The same check on the tuning tasks with the current reply wording (`bench/runs/graded-b2`) didn't hold up: on P5, whether the reply kept the fact didn't predict the score, so the reply wording was left alone.

**The lookup stays on Haiku.** On the ten tuning tasks (2026-12-04, `bench/runs/graded-b3`, one grader scoring all arms blind together), a Sonnet lookup scored 30.1 of 32 over two runs. The Haiku lookup at HEAD scored 30.5 over three runs, and the off arm 18.4. The Sonnet runs cost $1.30 each against $0.75, and took 87 s against 76 s. The budget stopped a third Sonnet run, which was dropped. Sonnet kept the two facts Haiku's replies drop (P5's configurable limits, G2's `DataStoreKeyInfo`) but lost a T2 item, and every arm missed G3's general rule. The frontmatter `model` alone doesn't pick the model: in all 30 bench sessions from the HEAD runs, the main agent passed `model: haiku` in its `Agent` call, which overrides it. For the test, the description also said to leave the model unset, and the one smoke session's call then passed none.

The bench vault's pages having no `keywords` stays below par: a prompt that names a page's subject still gets no pointer to it.

**Checks before review.**
- **Tests in `test/search.test.mjs`, each seen red first:**
  - headings with sizes;
  - a note under 4000 tokens prints whole, one at 4000 lists, both sides of the boundary;
  - one section, cut at the right heading level;
  - a heading inside a code fence isn't one;
  - an unknown note, an ambiguous slug, and a missing heading each refuse with the list;
  - `words` is optional with `note`;
  - the head line carries the trust fields.
- **A test that the agent file names the tool by the name the server exposes.** It is built from `plugin.json`'s `name`, its `mcpServers` key, and the tool's name, so a rename can't silently leave the agent with no tools.
- **One live check, which is spend and asks the user first.** Run `claude -p` with `--plugin-dir` set to the working copy and the installed plugin turned off through `--settings`, asking for `vault-lookup` on a fixture vault. It passes if the agent calls `search` and replies in the format.
  - Loading a folder for one session with `--plugin-dir` is documented (https://code.claude.com/docs/en/plugins/loading.md, "It loads for that session only").
  - Whether it clashes with the installed plugin of the same name is a guess. That is why the installed one is turned off.

**Gate:** the benchmark's lookup arm (§2), as theirs was measured.

### Docs this part touches

- `AGENTS.md`: the Query step.
- `reference/delivery.md`: the session-start text. `search`'s schema describes its new fields.
- `reference/advanced.md`: the plugin's parts gain `agents/`.
- README Credits.

## 4. Generated TL;DRs

### Theirs

`_tools/build_index.py` writes a callout into each prose note, deterministically and with no model:

```markdown
<!-- tldr:start -->
> [!tldr] TL;DR
> - <bullet>
> - <bullet>
>
> Cost: TL;DR ~90 tok · whole note ~2.1k tok. Read more: ## <heading> · ## <heading>
<!-- tldr:end -->
```

- **The bullets** (`tldr_for`, `:326-365`):
  - up to 3 from the first mistakes section;
  - then up to 3 checklist items, or up to 6 when there is no mistakes section;
  - topped up to at least 4 from the fallback when fewer than 3;
  - deduplicated and capped at 6;
  - a note with fewer than 3 bullets gets no TL;DR.
- **Constants** (`:24-40`): `MISTAKES_HEAD` = `mistakes|gotchas|pitfalls|failure modes|anti-patterns`, `CHECK_HEAD` = `checklist`, `NAV_HEAD`, `KEY_HEAD`, and `MAX_BULLET` = 130.
- **`mistake_bullets`** (`:206-243`) reads a table or a list, and words each item as "Avoid: …" unless it already starts with avoid/don't/never/not. **`checklist_bullets`** (`:246-254`) does the same for checklists. **`fallback_bullets`** (`:257-279`) takes the first items or sentence of the key sections, ranked by `KEY_HEAD` and skipping `NAV_HEAD` and meta lines.
- **Text helpers:**
  - `short` (`:143-148`) takes the first sentence of the markdown-stripped item, plus the next sentence when the first is under 40 characters;
  - `cap` (`:134-140`) cuts at a word boundary with "...";
  - `strip_md` (`:120-126`) drops link and bold markup.
- **The cost line** (`:361-363`, `fmt_tok` `:368-371`) estimates tokens as bytes / 4. "Read more" names the two largest content sections, then the mistakes and checklist headings.
- **Placement** (`insert_tldr`, `:374-385`): after the frontmatter and after an H1 that follows it, with one blank line after the block. An old block is removed first (`TLDR_RE`, `:25`), so running it twice changes nothing.
- **Search** weighs the TL;DR at 2.0, beside the tags at 2.5 and the title at 4.0 (`_tools/vault.py:34`).

### Ours: the extractor ported, fed by our sections

**What exists.** Our pages have a one-line `summary`, which `index.md` and the hooks show. It stays. What's missing is the multi-bullet TL;DR, which a reader or the lookup agent can take in without reading the page.

**Which pages get one.** Topic, concept, entity, guide and synthesis pages (`getsTldr`, `tools/lib/tldr.mjs`). Never:
- source pages, whose `## You said` and `## Agent's reading` already are the summary;
- pages with `author: user`, whose words aren't ours to change;
- closed pages (`open: false`), which only the user changes (§9);
- rule notes.

**The bullets, in order, at most 6, deduplicated:**
1. **Linked rules.** The Do lines of the live rules the page links under `## Rules`, in link order, as "Do: …". With rules off there are none.
2. **Gotchas, mistakes and pitfalls.** Items under a heading matching their `MISTAKES_HEAD`, ported through `mistake_bullets`, with one addition. Our `## Gotchas` lines on entity pages take a fixed form, `` - <date> · session <name> · `<file>` · error: "<as printed>" · fixed by: <the fix> `` (`reference/notes.md`, Pages). Ported as written, those lines would come out as "Avoid: 2026-… · session …". A line in that form becomes `"<as printed>" → <the fix>` instead, capped at 130 characters.
3. **Checklist items,** through their `checklist_bullets`.
4. **Their fallback,** with our headings added to `NAV_HEAD`: `You said`, `Rules`, `Docs read` and `Agent notes`.

The counts are theirs: fewer than 3 bullets means no TL;DR. Footnote markers (`[^1]`) are stripped along with the markup `strip_md` drops.

**The block** is theirs, with the cost line's wording ported and "whole note" read as "whole page". It goes at their placement. It is a start marker outside code, then lines that each begin with `>`, then an end marker; a start marker not followed by that is page text, so a page that quotes the marker keeps its words.

**Who writes it: a step in `build()`,** `refreshTldrs` in `tools/lib/tldr.mjs`. It is the only part of the build that writes into `wiki/`.
- **It runs under `build.lock`,** on the notes as loaded, and the build loads them again when it wrote a block (`tools/lib/build.mjs`).
- **It re-renders only a changed page.** It keeps a fingerprint per page in `.state/tldr.json`: the page's whole text, its block and frontmatter included, the Do lines it draws on, and the stamp of the build's code (`codeStamp`, `tools/lib/cache.mjs`), which also makes the next session start build when that code changes. A block edited by hand, a linked rule's new Do line or a change to the extractor renders the block again; a session start with nothing changed reads fingerprints, not every page's sections.
- **For each page that gets one,** it renders the block from the page as it stands, with any old block removed. It writes only when the result differs, through `rewriteText`, which keeps the file's day. A page that loses its last bullets loses its block.
- **A page waits for a later build** while it is still being written, by the hooks' time tests for a note (`settledByTime` in `tools/lib/rules.mjs`), since Obsidian saves half-typed notes; once the step has used half the hook's remaining time; or when it can't be read or written, which is logged. A page that waits is left out of what was built, so the next session start takes it.
- **A guard before each write.** The step removes the block from both the old text and the new, and writes only when what remains, the frontmatter included, is the same. Otherwise it writes nothing for that page and logs the refusal to `.state/errors.log`, which the session-start error line reports. A bug in the extractor can then damage only the block itself, never the page's own words.
- **No `raw/changes/` row.** The block is generated from the page's own text, and the next build writes it again from that text, so an undo would be pointless. A row per refreshed page at every session start would also bury the real agent changes in `changes.md` and the status line. The guard covers the one harm a journal would catch.
- **Whatever the autonomy setting.** The block is generated from the page, as `index.md` is, not knowledge an agent captured, so a domain whose capture is manual or whose askFirst names `pages` gets it too. `open: false` keeps it off a page.
- **`build --check`** names each page whose block is out of date, among the generated files it lists as stale, and lint warns on each.
- **Agents don't edit the block.** If an agent does, the next build overwrites it. The lint skill's page-editing lines and `reference/notes.md` say the block is generated.

**An offer keeps the page's own block.** A page change offered through `propose` is weighed without either block (`pageKept`, `tools/lib/note-guards.mjs`), and the page keeps the block it has, whatever block the offered text holds, since the offer never shows one (`tools/lib/propose-page.mjs`).

**The loader strips the block once,** so the page's own words aren't counted twice. `stripTldr` (`tools/lib/tldr.mjs`), run as each note is read, puts the block's bullets in a `tldr` field and gives `body` with the block's lines as spaces of the same length, so line numbers and offsets hold. A reader of a loaded note never strips it:
- **search** indexes `shownBody`, `body` with those lines empty, at weight 1, and `tldr` at weight 2, beside `summary`, as theirs sits at 2.0 beside their summary-level fields. It never returns `tldr` as a snippet.
- **The facts scan** (§1) reads `shownBody` too.
- **Lint's link, footnote and quote checks** and **the edit hook's quote check** read `body`.
- **Checks that compare file text,** where no note is loaded, remove it with `withoutTldr`: the edit hook's cut check, an offer's checks (above), and undo and the change list (`tools/lib/changes.mjs`).

So a build's rewrite never counts as a cut, a dropped line or a change to the page.

### Tests: `test/tldr.test.mjs`, each seen red first

- Each source of bullets alone, and their order when mixed.
- A Gotchas line in the failure form becomes `"<error>" → <fix>`.
- The 130-character cap at a word boundary; fewer than 3 bullets gives no block.
- **Placement:** after frontmatter and after an H1; a second build changes nothing (idempotent).
- **Skips:** `author: user`, `open: false`, source pages, and a page saved within `settleSeconds`.
- **The guard:** given an extractor that also changes a line outside the markers, the step writes nothing, the page stays byte for byte as it was, and the refusal is logged.
- `rewriteText` keeps the page's day, so the pages that watch it don't go stale.
- `build --check` names a page whose block is stale.
- In search, a word only in the block ranks the page at weight 2, not 3, and the block's text doesn't come back as a snippet.
- Lint gives no new warning on a page once its block is written.

**Measured (2026-12-04).** On LihFolk's notes, ours renders the same bullets as theirs on all 1,245 notes with a block, and the same block on 1,242; the other 3 differ in the cost line, one by naming a `###` heading at its level (`tools/lib/tldr.mjs`'s header lists the changes). Their blocks moved `find` (§2) by at most 0.05 on a set, and not at all over the six.

### Docs this part touches

- `reference/notes.md`, Pages: the block, which pages get one, and that it is generated.
- `AGENTS.md`: `build.mjs`'s line gains "and each page's TL;DR".
- README Credits.

## 5. Order and triggers

| Part | Build when | Why |
|---|---|---|
| Lookup agent | now | Small: one agent file plus two `search` fields. Useful as soon as pages exist. |
| TL;DRs | now | Deterministic, no spend. Its search change lands after the lookup agent's. |
| Facts check | now | The engine is small. It stays silent until `/lint` adds the first fact. It reads the page without its TL;DR block (§4). |
| Benchmark | built 2026-12-04; its full runs once a domain has about 20 pages | The pilot ran on LihFolk's notes (§2). With an empty vault both arms are the same, and each run is spend. |

Each part ships with its tests seen red first, then green. Each is handed over uncommitted, and the user reviews it before the next begins. Each also runs the full suite, oxlint and `node tools/lint.mjs`, as the pre-commit hook does.

## 6. Their parts not taken

- **The Roblox API check** (`_tools/api_check.py`, the lookup agent's step 3). It is domain-specific. A domain that wants one gets it as a knowledge page.
- **The symptom index** (`SYMPTOMS.md`) and the curated router (`CORE`). These are Roblox data. Our `index.md` and search do the routing.
- **Their `--no-tldr-in` flag.** Closed and user pages already opt out.

## 7. Claims the design leans on

| Claim | Status |
|---|---|
| A plugin's `agents/` folder is found with no manifest entry, and setting `agents` would replace that scan. | Read: components.md and manifest-reference.md, quoted in §3. Not run. |
| A plugin agent's `tools:` can name the plugin's own MCP tool as `mcp__plugin_obsidian-vault_vault__search`. | Seen in the live check, 2026-12-04 (`claude -p` with Claude Code 2.1.296, on a copy of the vault in the scratchpad): the agent called it. When the server isn't running, Claude Code refuses to start the agent ("would be spawned with zero tools"). |
| Claude Code lists the plugin's agent as `obsidian-vault:vault-lookup`. | Seen in the live check, 2026-12-04 (`claude -p` with Claude Code 2.1.296, on a copy of the vault in the scratchpad): the init event's agent list. |
| A haiku subagent's call to `search` is served. `search` is read-only, so it needs no consent record. | Seen in the live check, 2026-12-04 (`claude -p` with Claude Code 2.1.296, on a copy of the vault in the scratchpad): served, on claude-haiku-5-5. |
| `--plugin-dir` loads the working copy for one session. | Seen in the live check, 2026-12-04 (`claude -p` with Claude Code 2.1.296, on a copy of the vault in the scratchpad), with the installed plugin turned off through `--settings`. The debug log names the loaded copy `obsidian-vault@inline`. With only `CLAUDE_PLUGIN_OPTION_VAULT` set, the plugin's tool server was missing from the session's server list; with `--settings` also giving `pluginConfigs` the `vault` option under `obsidian-vault@inline` and `obsidian-vault`, it was connected. One run each. The runner gives the option under `obsidian-vault@inline` alone, and in the pilot (2026-12-04) the on arm's `vault-lookup` subagents made 31 `search` calls, none refused. |
| `claude -p --settings '{"enabledPlugins":{"obsidian-vault@obsidian-vault":false}}'` turns the plugin off for one run. | Seen in a probe, 2026-12-04 (`claude -p` on Haiku): the init event listed no vault plugin and no vault server, while the user's other plugins loaded. The runner's off arm leaves out user settings instead (`--setting-sources project,local`), and a probe the same day saw it start with only the built-in plugins, no MCP server and no hook. In another, one run, the model reported the user's own CLAUDE.md under that flag, so it likely loads in both arms. |
| The plugin-on arm can point at a bench vault and run its working `tools/`. | Seen in part. In the pilot (2026-12-04): with `--plugin-dir` on the bench copy and `--settings` giving its `vault` option, the on arm scored 10.9 of 12 on the post-training tasks the copy's notes answer, against 2.6 off. Read, not seen: sessions run the copy's tools as last committed (`.live/`, AGENTS.md, Layout), so a try's uncommitted `tools/` needs the launcher override (§2, The paid arm must run the try). Built 2026-12-05 and seen with `node` stand-ins for `claude`; seen in a one-task paid run the same day (`score probe`, Sonnet, $0.31): with `.live/` removed beforehand, the on arm's session was recorded in the bench vault and its lookup made 4 `search` calls and its answer drew on the vault's notes, and no `.live/` came back, which only a launcher without the override makes. Not yet seen: a change to a try's `tools/` changing an answer (the audit's broken-search try). |
| `claude plugin eval` keeps each case's reply in its result JSON. | Unknown: `claude plugin eval --help` promises none. Moot since Q2 chose `claude -p` (§9). |
| The frontmatter parser reads a block list of maps holding a quoted regex. | Seen: `test/facts.test.mjs`'s parser test passes. |
| Their regexes behave the same in JavaScript. | Seen 2026-12-04: every regex in `consistency.py` compiles under `giu`, and on a copy of LihFolk's notes ours flags their 95 mentions and 2 more, which their substring home match excuses (§1, Measured). |
| `hc` leaves the gitignored `wiki/` out of its snapshots, so a page-content climb needs `wiki/` tracked in a copy, or a descriptor file. | Read: `hc.py:673` lists untracked files with `git ls-files -o --exclude-standard`. Not run. |
| `hc init` takes `--objective`, `--direction`, `--eval`, `--holdout`, `--holdout-gate`, `--confirm`, `--guard` and `--protect`, and a guard may scale `baseline`. | Read: `hc.py:3465-3479`, `references/evaluators.md:45`. Not run. |
| `--protect` on files outside the workdir has any effect. | Unknown: `references/evaluators.md:56` says a try that changes them is invalid, which assumes they're in the snapshot. Keeping the splits outside the vault folder is the part that keeps a loop from reading them. |
| `hc`'s holdout gate runs the holdout once, with no noise allowance beyond `epsilon_rel` of the frontier's holdout score. | Read: `hc.py:2018-2044`, and `hc.py:1667` measures noise from the search evaluator's repeats only. Not run. |
| A paired lower bound as the holdout score keeps lucky tries from passing the gate. | Guess. The A/A run in §2's audit tests it. |
| Climbing `find` moves answer lift. | Unknown. §2's proxy check tests it on the baseline before any climb. |

## 8. Wording for the user to approve, at build time

Each part's build shows its drafts as a list, and the user approves them before they land:
- **The lookup agent:** the agent's `description` and body; the `search` tool's schema text for `note` and `heading`; the AGENTS.md Query step; the session-start line pointing to `vault-lookup`.
- **TL;DRs:** the cost line; the `reference/notes.md` lines.
- **The facts check:** the three warning texts; the lint skill's lines.
- **README:** the Credits section.

On 2026-12-04 the user, away, delegated this approval to the advisor, which approved the uncommitted drafts: the TL;DR cost line, the three facts warnings, the `reference/notes.md` and lint skill lines, `vault-lookup`'s step 2 and reply shape, the `search` tool's `note` help, the AGENTS.md lines and README Credits. The lookup agent's description and Query step are as committed in 6b68106. The advisor also approved the session-start line's topic trigger and a later change to `vault-lookup`'s Facts and Gotchas lines, both drafted later that day, and after the code review, the Gotchas line's second rewording and the README's Query bullet. It approved the per-prompt trigger's wording in shape before it was written, one conditional line naming the lookup agent, reusing the session-start line's "even when you think you know" clause, with no topic list, and the line as written once it was built.

## 9. Decisions

**Settled (2026-12-03):**
- **The TL;DR lives in the page,** between markers, as LihFolk's does. The user took the recommendation. Not chosen: keeping it only in `index.md` and search results.
- **Credit** is a per-file header plus a README Credits section. Settled without asking.
- **Left for when the benchmark triggers:** the models (spend) and a taste benchmark.
- **Settled in this version, without asking:**
  - facts scan their home's domain, or every domain from `global`;
  - a broken fact is a warning;
  - stamp age is counted from the end of the stamp's month;
  - `Read` is dropped from the lookup agent;
  - their `__needs_context__` sentinel is left out.
- **How the TL;DR step writes into pages (Q1, the user's call).** It skips closed pages and pages saved within `settleSeconds`. A guard refuses any write that changes text outside the markers, and no `raw/changes/` row is written (§4). Not chosen: journaling each rewrite so `undo` could take it back.
- **The TL;DR step ignores the autonomy setting (2026-12-04, decided on the advisor's recommendation while the user was away).** See §4. Not chosen: skipping the pages in domains whose capture is manual or whose askFirst names `pages`.
- **The benchmark's runner is `claude -p` (Q2, 2026-12-04, decided by the recommendation's own condition while the user was away),** as theirs is, with their blinding, grading and report ported (§2, The reuse check). The recommendation, `claude plugin eval`, held only if its JSON kept the replies, and its `--help` promises none.

**Open:** none. The climb's other parts wait for its trigger (§2, Before and after).
