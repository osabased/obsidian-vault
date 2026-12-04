# Quality checks borrowed from LihFolk Vault V2: design

Status: the four parts were approved on 2026-12-03 (§8). This version specs each part in full, and §9 holds the open questions. Part 1, the lookup agent, is built and awaiting review; parts 2-4 are not built.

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

**The vault today.** It has 0 pages, and rules are off (the fresh start of 2026-12-02). All three parts built now are inert until pages exist, so every check below runs on test fixtures.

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
- `match`: required. A JavaScript regex source, run with the flags `gi`. Their inline `(?i)` is dropped, since `i` is always on. It needs at least one capture group, and the value is the first group that captured, with commas removed.
- `values`: required. A non-empty list of strings, compared as strings, as theirs are.
- `unless`: optional. A regex source run with `i` on the sentence plus the 250 characters after the match.
- Their `__needs_context__` sentinel is not ported. It existed for one fact (`:38-41`) whose mentions are wrong unless the `unless` words are present, even in the home note. If we need that case, it gets a field (`home: check`), but not before a fact needs it.
- Facts go on any page kind but source pages, and never on a rule, where lint warns.
- A page with `author: user` takes no agent frontmatter edits (`reference/notes.md`, `author`), so only the user puts facts there.

**Which notes a fact scans.** Every page and rule note in the home page's domain. A fact on a `global` page scans every domain. This keeps one domain's numbers from flagging another's, since "default speed 16" means different things in different domains.

**What is scanned.** The note's body: everything after the frontmatter. The loader has already blanked the TL;DR block (§4), keeping line numbers, as theirs does. Code fences are scanned, as theirs are.

**The engine.** It lives in `tools/lib/facts.mjs`, with these exports:
- `factsOf(note)` reads and checks one page's `facts`. It returns `{ facts, problems }`; a problem is a field missing or of the wrong type, a regex that doesn't compile, `match` with no capture group, or a name used twice in the domain.
- `sentenceAt(text, pos)` is their `sentence`, ported as written and renamed, since `rules.mjs:159` already exports a `sentence` that ends a string with a period.
- `contradictions(notes)` returns, for each mention that disagrees, `{ fact, home, file, line, value, sentence }`, skipping the home page as theirs does.
- `staleStamps(notes, days)` returns `{ file, line, stamp, days }` for each stamp older than the domain's `knowledgeDays(d).staleAfterDays` (`tools/lib/sources.mjs:452`), 180 days by default (`tools/lib/vault.mjs:22`). Theirs is 12 months. It counts days with `daysBetween`, as lint's `as_of` check does (`tools/lib/lint.mjs:126-135`).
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
- **Skips.** `unless` in the same sentence passes, and so does `unless` within 250 characters after it. A mention in the home page passes. A mention in another domain is not scanned, unless the fact is on a `global` page.
- **A match with no captured group** is skipped, not thrown. Theirs raises `StopIteration` there.
- **A broken fact** (a bad regex, no group, or a missing field) gives one warning and doesn't stop the run.
- **The TL;DR block is blanked:** a disagreeing number inside it doesn't warn, and line numbers below it stay right.
- **Stamps.** "as of March 2026" is flagged at 181 days past 31 March, not before. A domain's own `staleAfterDays` wins.
- **Port parity.** Five of their regexes, chosen to cover a lookbehind (`:36`), an alternation with several groups (`:27`), a word value (`:100`), an `unless` (`:94`) and comma removal (`:56`), are run against sentences built for each. Python's results are recorded once, in a scratch run, and pinned in the test as expected values. The test itself runs no Python.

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

**Recommendation, decided when the benchmark triggers** (the Build-or-reuse step, Q2):
- Run the arms with `claude plugin eval` if its result JSON keeps each reply; else run them with `claude -p` as theirs did.
- Either way, `tools/bench.mjs` ports only their blinding, grading and report, which nothing we have does.

### Ours

**Files.**
- `bench/DESIGN.md`: their running rules, known biases, and their rule for disputed and dropped items.
- `bench/grading.md`: their `grading.md`, with the Roblox examples swapped for generic ones.
- `bench/sets/<domain>-<letter>.json`: the question sets, in their schema. `bench/sets/` and `bench/runs/` are gitignored, like `wiki/`, since they reveal the user's domains.

**Writing a set.** A fresh agent writes it from primary sources, told not to open `wiki/`, as theirs are. It records each key's fetch date and source URL, and lists its disputed and dropped items in the set's `meta`.

**Where our setup differs from theirs:**
- **A domain marker in each folder.** Each arm's empty folder gets the domain's marker file, so the plugin-on arm reaches that domain and not `global` alone.
- **A snapshot of the vault.** The plugin-on arm must not write to the user's vault or start upkeep, so it runs against a copy of the vault set to capture manual and `lint.upkeep: false`. How that arm's install points at the copy is unverified (§7).
- **Automated blinding.** `blind` applies their stripping as regexes: "vault", the plugin's name, `[[…]]`, `<domain>/<slug>` keys, `wiki/` and `raw/` paths, and the vault's tool names. It flags each response where it removed anything, for a person to look over before grading.

**`tools/bench.mjs` commands:**
- `run <set> [--arms on,off] [--runs 3]` writes `bench/runs/<set>/<arm>_r<n>.json` (`{ "<task id>": "<answer>" }`), plus each run's seconds and tokens in `usage.json`. If `claude plugin eval` keeps the replies, this becomes a converter from its JSON.
- `blind <set>` is a port of `v2_aggregate.py blind`. It does the seeded shuffle per task with labels R1…Rn and the stripping above, and writes `blind.json` and a separate `_key.json`.
- `grade <set> [--graders 3]` runs each grader as a `claude -p` call with no plugin and no tools, one call per task with all of its blind responses, and the graders in parallel. Items with an `exact` regex are graded without a call. The prompt gives `bench/grading.md`, the task's prompt, key and `grader_notes`, and the blind responses. It writes `grade_<g>.jsonl` in `grading.md`'s line format.
- `report <set>` is a port of `v2_aggregate.py report`, with the mismatch fixed. It reports, per arm:
  - each run and task's score, as the median of the graders' `task_score`;
  - the mean total with its spread;
  - a bootstrap 95% CI over tasks (4000 resamples, seed 7);
  - category totals;
  - the count of −1 items;
  - grader agreement;
  - time and tokens.

**Taste is not covered by their method.** A checklist key can't grade "matches the user's taste" without copying the vault's own rules into the key, which is circular. This is left for when the benchmark triggers.

### Before and after: plugging into autoresearch (later)

**Status: later.** The vault has 0 pages, and this needs the VFX import, three splits of questions and a working plugin-off arm.
- **Now, after the VFX import:** one question set and `score --level find` alone, run by hand as a check on changes to search. It needs no `hc` and no model calls.
- **Trigger for the rest:** the audit below shows `find` has headroom and tracks real answers, and the user approves a spend budget for a climb.

**Reach.** Only the vault's tools can be climbed this way: search ranking, the TL;DR extractor, the lookup agent's prompt. Page content holds most of a knowledge base's value, and climbing it needs a step this design doesn't have yet (What to climb, below).

The arms above measure the vault's lift once. Self-improvement asks a second question: did a change to the vault's tools make it better or worse? `/osaskills:autoresearch` runs that loop for any scored command, through its `hc` tool (read 2026-12-03: its `SKILL.md`, `references/evaluators.md`, `scripts/hc.py`). It keeps a ledger of every try, holds guards and protected paths, gets past stalls with fresh planners, and gates new bests on a holdout. So the vault builds the evaluator `hc` runs, and the noise handling `hc`'s gate lacks (below). Added 2026-12-03, at the user's request.

**The evaluator contract.** `node tools/bench.mjs score <set> --split search|holdout|confirm --level find|answer` ends with one stdout line, as `references/evaluators.md` asks: `{"score": <x>, "valid": true, "metrics": {...}}`.
- A failed run exits 0 with `"valid": false, "reason": "<why>"`.
- A crash exits non-zero.

**Two levels**, since one answer-level score is many paid model calls and a climb takes dozens of tries:
- **`find`, which uses no model.** For each task with exact items (below), `search` runs on the task's prompt, and the task scores 1 when its top 3 pages hold text matching every exact item.
  - The score is the share of tasks that hit.
  - The metrics are the hit rate per category and the tokens of the pages returned.
  - The key is checked against page text, never against named pages, so the ground truth stays independent of the wiki.
  - `--via lookup` scores the lookup agent (§3) instead. That costs cheap-model calls.
- **`answer`, the full arms above.** The score is built from the lift per task, plugin on minus plugin off (the gate's noise, below).
  - Lift, not the raw plugin-on score, is used because a model update between runs shifts both arms alike.
  - The metrics are the lift per category, the count of −1 items, grader agreement, tokens and seconds.

**`find` is a proxy, and may not track answers.** A plugin-on session reaches pages three ways: the session start names the topics and points at `index.md`, the agent reads `index.md` and the pages it lists, or it calls `search` (`reference/delivery.md:32`). `find` measures only the last, on the raw prompt. Climbing it helps only if answers move with it, which the audit checks before any climb.

**The gate's noise.** `hc`'s holdout gate runs the holdout once per try and keeps the try when it beats the frontier's holdout score by more than `epsilon_rel` of it, 0.1% by default (`hc.py:2018-2044`). `hc baseline --repeats` measures noise only on the search evaluator (`hc.py:1667`), and `find` is deterministic, so its noise is 0. Model and grader noise at the answer level would pass the gate on luck. So the evaluator carries the noise itself:
- **Cached plugin-off arm.** The plugin-off answers and grades are kept per set version and model id, since no try changes them. This halves each holdout's spend and takes one arm's noise out.
- **Repeats inside the evaluator, at the answer level only.** The holdout runs the plugin-on arm 3 times per task and averages, since `hc`'s gate runs the holdout with `repeats=1` (`hc.py:2029`). `find` is deterministic, so it runs once and `hc init` keeps `--repeats 1`; `hc`'s own `--repeats`/`--aggregate` (`hc.py:3473-3474`) cover only the search evaluator.
- **A conservative score.** The holdout and confirm score is the lower bound of a paired 95% bootstrap CI on per-task lift, try against the baseline's cached answers. A noisy try's bound falls, so luck alone rarely beats the frontier's bound. This is a recommendation, not tested; the A/A run below measures whether it holds.
- **Size.** For pass/fail tasks, about 50 per split find an 18-point gap between two unpaired runs (§2's estimate). So a holdout has at least 50 tasks, which makes a set of about 150, and the A/A run decides whether that is enough.
- **A better home, later.** Holdout repeats and a noise-aware gate belong in `hc` itself, in the user's osaskills plugin, where every evaluator gets them. When the climb triggers, that is offered to the user as a diff to `hc`; once it lands, `bench.mjs` keeps only lift and the cached plugin-off arm.
- **The headline** is the confirm split's paired CI, best against baseline. If it includes 0, the report says the gain is within noise and recommends not keeping it, as the skill's report step does (`SKILL.md:102`).

**The paid arm must run the try.** Sessions outside the vault folder run the vault's hooks and tool scripts from `.live/`, built from its last commit (AGENTS.md, Layout; `reference/delivery.md:42`). `hc`'s tries are uncommitted snapshots, so a plugin-on arm pointed at the user's vault would score the old tools.
- **One launcher override.** The launcher reads the vault folder from `CLAUDE_PLUGIN_OPTION_VAULT` (`hooks/launch.mjs:18`) and runs the `.live/` copy. A run that sets that variable to a bench vault, and a second variable that makes the launcher run the working `tools/` instead of `.live/` (as a vault-folder session already does for tool scripts), runs the try with no commit. Whether a variable set for one `claude -p` run reaches the plugin's hooks is a guess (§7). The same override serves the §3 live check and local development.
- **The bench vault** is a copy set to capture manual and `lint.upkeep: false`, with its pages from `bench.wikiDir`, so a try in a git worktree, which has no `wiki/`, scores against the same pages.
- **Fallback,** if the override can't reach the hooks: a throwaway vault per run with the try's `tools/` committed in it, so its `.live/` is the try's.

**A typical climb.** It climbs `find` on the search split, gates on `answer` over the holdout, and confirms at the end. The guard is checked on the `find` metrics, where `tokens` is the size of the pages returned:

```
hc init --objective find_rate --direction max --eval "node tools/bench.mjs score <set> --split search --level find" \
  --holdout "node tools/bench.mjs score <set> --split holdout --level answer" --holdout-gate \
  --confirm "node tools/bench.mjs score <set> --split confirm --level answer" \
  --guard "tokens<=baseline*1.1" --protect tools/bench.mjs --protect <search-split set>
```

Every holdout run is paid, so the money budget is agreed with the user before the climb, in the skill's setup (`SKILL.md:45`, `:119`).

**The audit before round 1.** The skill audits the evaluator before climbing (`references/eval-audit.md`). For the vault it means:
- **Mechanism, answer level:** with the plugin off in both arms, lift is about 0; and a try that breaks `search` in the workdir drops the holdout score. If it doesn't, the arm isn't running the try.
- **Mechanism, `find`:** pages holding every key score 1, and an empty wiki scores 0.
- **Shuffled keys:** task i's keys scored against task j's results come out near 0. Short numbers can match by chance, and this measures how often.
- **Proxy check:** on the baseline, a task's `find` hit and its answer lift move together. If they don't, climbing `find` won't move answers, and the climb doesn't start.
- **Ceiling:** if the baseline's `find` is already above 0.9, there is little to climb.
- **A/A run:** the holdout scored twice on the baseline gives the noise the gate must beat. If it is as big as the gains expected, the set grows before any climb.
- **Recompute:** the headline recomputes from the per-task lines.

**Ground truth out of reach.** The skill's audit says "an instruction not to look is not a defense" (`references/eval-audit.md:14`).
- The holdout and confirm splits live outside the vault folder, in `bench.privateDir`, which defaults to `~/.vault-bench/`.
- `--protect` covers what stays in the vault folder: `bench.mjs` and the search split (§7 on files outside it).
- So they sit in no snapshot and no scope the loop works in. An agent with open file access could still read them; the climb runs its executors with the vault folder as their working folder.

**What to climb:**
- **The tools.** Search ranking, the TL;DR extractor and the lookup agent's prompt are tracked files under `tools/`, so `hc` snapshots them as they are.
- **Page content is harder.** `wiki/` is gitignored, and `hc` snapshots only tracked files and untracked files that git doesn't ignore (`git ls-files -o --exclude-standard`, `hc.py:673`). A content climb needs a copy of the vault where `wiki/` is tracked, or the descriptor file the skill suggests for a candidate that lives outside the files (`SKILL.md:45`); that is §7.

**The vault's own parts:**
- **Versioned sets.**
  - A task keeps its id for life. A changed key gets a new id, since a stale key retires its task.
  - Each set's `meta` names its split for each task id, drawn at random and stratified by category.
  - A topic imported into the vault adds tasks to the next set version, so coverage grows with the vault.
- **Exact items.** An answer-key item may carry `"exact": "<regex>"`, for a number, a setting or a name. It is then graded by the regex alone at both levels, and judges keep the items that need judgement. Much of the vault's knowledge is numbers and settings.
- **Task runs, later.** Questions test lookup. They don't test whether a rule stopped a mistake at edit time.
  - That needs build tasks scored on their outcome, with the plugin on and off.
  - Trigger: rules turned on in a domain with 10+ rules.

`hc` is Python. It runs as the user's skill; `bench.mjs` only prints the JSON line, so the vault itself needs no Python.

**Gate:** none. It is a measurement the user starts, since every run costs model spend.

**Tests** (`test/bench.test.mjs`, written when it's built):
- the shuffle is the same for the same seed;
- stripping removes each identifying form;
- `report` gives the expected median, totals, −1 count and CI for a small fixed set of grade lines, with no model calls.
- `score` ends with one JSON line `hc` reads, with `"valid": false` and a reason on a failed run, and exits non-zero on a crash.
- `score --level find` on a fixture wiki: pages holding every key score 1 and an empty wiki scores 0; with keys shuffled across tasks it scores near 0.
- An `exact` item is graded by its regex alone, at both levels.
- `score` reads only the split it is given, and the holdout and confirm splits from `bench.privateDir`.
- The answer level reuses cached plugin-off grades for the same set version and model id, and reruns them when either changes.
- On fixed grade lines, the paired lower bound matches a hand-computed value, and falls when the same mean has more spread.
- With the override set, the launcher runs the bench vault's working `tools/`, not the user's vault's `.live/`.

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
  - **With `note` alone,** search lists the text above the first heading as `(top)`, which holds a rule's Do, Not and Because lines, then the note's headings at every level, with the size of each section in tokens (bytes / 4, their `fmt_tok`). This is their `--sections`.
  - **With `heading` too,** it prints each section whose heading is those words, case, accents and plural endings ignored, else the first whose heading holds all of them, to the next heading of the same or a higher level. This is their `--read`.
  - **Either way,** it prints one head line first: the key, the label, the topic, `trust:` and the note's trust words when it has any, and whether it is superseded, retired or not delivered, so the agent can label what it cites.
- `words` stays required unless `note` is given. With `note`, the search fields are ignored, and a blank or null `note` or `heading` counts as not given: models send fields they don't use.
- **One heading reader.** Headings come from one helper beside `sections` and `FENCES` in `tools/lib/rules.mjs`, which returns each heading's level and line span and skips fenced code, inline code and comments. The section reads and the TL;DR build step (§4) both call it, so a heading inside a fence is handled in one place.
- **CLI:** `node tools/search.mjs --note <key> [--heading <words>]`.
- **Refusals:**
  - an unknown or ambiguous note names the matches;
  - a heading that isn't there lists the headings, as theirs says to "use --sections".
- **What the search results show.** Ranked results still show one line per note: a rule's Do line, a page's summary. Once TL;DRs exist (§4), a page's result shows its TL;DR bullets in place of the summary line, as their search shows TL;DR bullets. The section a reader needs is then one `note` + `heading` call away.

**When it is used.** AGENTS.md's Query step and the session-start text tell the main agent to ask `vault-lookup` a batch of questions instead of reading pages itself, and to read a page itself only to edit it. Hook delivery is unchanged: rules and page pointers still reach the main agent when they matter. The lookup agent itself starts with no vault context, since it reads through `search`. The exact wording is in the list in §8.

**Checks before review.**
- **Tests in `test/search.test.mjs`, each seen red first:**
  - headings with sizes;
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
- `reference/delivery.md`: Vault tools (`search`'s new fields) and the session-start text.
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

**Which pages get one.** Concept, entity, synthesis and topic pages. Never:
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

**The block** is theirs, with the cost line's wording ported and "whole note" read as "whole page". It goes at their placement.

**Who writes it: a new step in `build()`.** Today `build()` writes only the generated files and never touches `wiki/` (`tools/lib/build.mjs:85-96`). The step is new:
- **It runs under `build.lock`,** before `loadNotes()`, so the notes are read after their TL;DRs land.
- **It re-renders only a changed page.** It keeps a hash of each page's text without its block in `.state/`, and skips a page whose hash is unchanged, so a session start with nothing edited reads hashes, not every page's sections.
- **For each page that gets one,** it renders the block from the page as it stands, with any old block removed. It writes only when the result differs, through `rewriteText`, which keeps the file's day. A page that loses its last bullets loses its block.
- **It skips a page saved less than `delivery.settleSeconds` ago,** since Obsidian saves half-typed notes, and the build after it catches up.
- **A guard before each write.** The step removes the block from both the old text and the new, and writes only when what remains is the same. Otherwise it writes nothing for that page and logs the refusal to `.state/errors.log`, which the session-start error line reports. A bug in the extractor can then damage only the block itself, never the page's own words.
- **No `raw/changes/` row.** The block is generated from the page's own text, and the next build writes it again from that text, so an undo would be pointless. A row per refreshed page at every session start would also bury the real agent changes in `changes.md` and the status line. The guard covers the one harm a journal would catch.
- **`build --check`** names each page whose block is out of date, among the generated files it lists as stale.
- **Agents don't edit the block.** If an agent does, the next build overwrites it. The lint skill's page-editing lines and `reference/notes.md` say the block is generated.

**The loader strips the block once,** so the page's own words aren't counted twice. `parseNote` (`tools/lib/rules.mjs`) reads the block's bullets into a `tldr` field and gives `body` with the block replaced by as many empty lines, so line numbers hold. Every reader of `body` then sees the page without it, with no strip of its own:
- **search** indexes `body` at weight 1 and `tldr` at weight 2, beside `summary`, as theirs sits at 2.0 beside their summary-level fields, and never returns `tldr` as a snippet;
- **the facts scan** (§1), **lint's link, footnote and quote checks** and **the edit hook's checks on an open page** read `body`, so a build's rewrite never counts as a cut or a dropped line.

Only the build step and its guard read the raw text.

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

### Docs this part touches

- `reference/notes.md`, Pages: the block, which pages get one, and that it is generated.
- `AGENTS.md`: `build.mjs`'s line gains "and each page's TL;DR".
- `reference/delivery.md`: what search shows.
- README Credits.

## 5. Order and triggers

| Part | Build when | Why |
|---|---|---|
| Lookup agent | now | Small: one agent file plus two `search` fields. Useful as soon as pages exist. |
| TL;DRs | now | Deterministic, no spend. Its search change lands after the lookup agent's. |
| Facts check | now | The engine is small. It stays silent until `/lint` adds the first fact. It reads the loader's `body`, which has no TL;DR block, so it no longer depends on the TL;DR part's order. |
| Benchmark | once a domain has about 20 pages | With an empty vault both arms are the same. Each run is spend. |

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
| `--plugin-dir` loads the working copy for one session. | Seen in the live check, 2026-12-04 (`claude -p` with Claude Code 2.1.296, on a copy of the vault in the scratchpad), with the installed plugin turned off through `--settings`. The debug log names the loaded copy `obsidian-vault@inline`. With only `CLAUDE_PLUGIN_OPTION_VAULT` set, the plugin's tool server was missing from the session's server list; with `--settings` also giving `pluginConfigs` the `vault` option under `obsidian-vault@inline` and `obsidian-vault`, it was connected. One run each; which key it read is untested. |
| `claude -p --settings '{"enabledPlugins":{"obsidian-vault@obsidian-vault":false}}'` turns the plugin off for one run. | Reported by a docs agent from loading.md ("This session only") and settings.md (`--settings` sits above user settings and below managed ones). Not read by me, not run. |
| The plugin-on arm can point at a bench vault and run its working `tools/`. | Guess. The launcher reads the vault from `CLAUDE_PLUGIN_OPTION_VAULT` (`hooks/launch.mjs:18`, read); whether a variable set for one `claude -p` run reaches the plugin's hooks is untested. It gates the whole climb: without it, or the throwaway-vault fallback, the paid arm scores the user's vault, not the try (§2, The paid arm must run the try). Settled when the benchmark triggers. |
| `claude plugin eval` keeps each case's reply in its result JSON. | Unknown (§2). It decides Q2. |
| The frontmatter parser reads a block list of maps holding a quoted regex. | Inferred from `tools/lib/frontmatter.mjs:333`. It is §1's first test. |
| Their regexes behave the same in JavaScript. | Untested. It is §1's port-parity test. |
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

**Open:**
- **Q2. The benchmark's runner, decided when it triggers.**
  - *Recommended:* `claude plugin eval` for the arms if its JSON keeps the replies, with `bench.mjs` doing only the blinding, grading and report.
  - *Alternative:* port their `claude -p` harness whole.
