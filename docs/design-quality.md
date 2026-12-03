# Quality checks borrowed from LihFolk Vault V2: design

Status: approved 2026-12-03 (§7). Not built yet.

The user asked for four parts of LihFolk Vault V2 (github.com/lihfolk-cy/v2-vault), taking direct inspiration from it or copying it outright where its version works better.

**Licence.** LihFolk's `LICENSE.md` puts its plugin code, `_tools/` and `benchmark/` under CC BY 4.0. We may copy and adapt them, including into a plugin we ship, if we credit "LihFolk Vault V2", link the licence, and say what we changed.
- Each ported file starts with a header line: `Adapted from LihFolk Vault V2 <file> (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/); changed: ...`.
- The README gets a Credits section.
- Their README also asks people not to repackage the plugin into another vault. That is a request, not a licence term, but the Credits line should name what we took, so it reads as attribution, not repackaging.

**Language.** Their tools are Python; ours are Node, with no Python dependency (`tools/CODING_STANDARDS.md`). "Copy" therefore means a line-by-line port of their logic, constants and copy, not their files.

**The domain-free core** (`design-all-rounder.md` §5, decision 7). Anything Roblox-specific in their code becomes data in the wiki, never code in `tools/`.

## 1. Notes agree on key numbers

**Theirs:**
- `_tools/consistency.py` (188 lines) holds 39 FACTS, each a tuple:
  - a name;
  - a regex with one number group;
  - the agreed values;
  - an "unless" regex tested on the same sentence and the next 250 characters;
  - the "home" note that documents the fact, which is skipped.
- Every mention in every note is compared with the agreed value. A different number is a contradiction. `--strict` exits 1 in CI.
- It also flags "as of <Month> <Year>" stamps older than 12 months.
- Their rule: add a FACT whenever two notes are found to disagree.

**Ours: the engine copied, the facts moved into data.**
- **Where a fact lives:** in the frontmatter of its home page, the page that documents it. The fact sits next to its source, and the home page is skipped as theirs is:

  ```yaml
  facts:
    - name: DataStore max value size
      match: 'datastore[^.|\n]{0,60}?\b(\d+(?:\.\d+)?) ?MB'
      values: ['4']
      unless: 'quota'
  ```

  - Regexes are JavaScript and case-insensitive. Their inline `(?i)` becomes the `i` flag.
- **The engine:** `tools/lib/facts.mjs`, ported from `main()` and `sentence()`. The matching runs over every page and rule note. Lint runs it and reports each contradiction as a warning naming the note, line, value and sentence.
- **Stale stamps:** their `STAMP` regex is copied for prose stamps ("as of October 2026", "checked in ...") on pages. Their threshold is 12 months; ours reuses `knowledge.staleAfterDays`. Rules already expire through `as_of`.
- **Who adds facts:**
  - `/lint`'s contradiction pass (step 4, done by the agent today) adds a `facts` entry to the home page whenever it finds two notes disagreeing on a number, as their rule says. From then on the engine catches the disagreement mechanically.
  - Under autonomy (`design-autonomy.md`) this is a page write.
- **Gate:** lint already runs in pre-commit, but `wiki/` is gitignored, so this gate is lint at session start and `/lint`, not CI.
- **A contradiction is reported, never fixed on its own,** even under auto (`design-autonomy.md` §3.5). An agent wrote the regex that found it, so the fix waits for `/lint` or the user.

## 2. With-vs-without benchmark

**Theirs:** `benchmark/DESIGN.md`, `grading.md`, `questions_*.json` and `v2_aggregate.py`.
- **Question sets:** each task has a prompt, an `answer_key` checklist of 2–4 items, 2–4 points, primary-source URLs and `grader_notes`.
- **Keys:** written from primary sources without reading the vault. Disputed items are listed and kept out of keys.
- **Arms:**
  - plugin on;
  - plugin off;
  - optional: plugin off with web search.
  - Every arm uses the same model, effort and tools.
- **Running:** each prompt runs with `claude -p` in an empty folder, toggling the plugin through `--settings`, 3 runs per arm.
- **Grading:**
  - Answers are anonymised and shuffled per task with a fixed seed.
  - 3 blind graders score each item: 1, 0.5, 0, or −1 for confident-wrong.
  - A confidently wrong fact outside the checklist costs −1, capped at −2 per task.
  - Length earns nothing.
  - The score is the median of the graders, with bootstrap 95% CIs over tasks.

**Ours: the method and grading rules copied nearly verbatim; the harness ported.**

**Pending a reuse check.** Before building `tools/bench.mjs`, check what Claude Code's `claude plugin eval` and the skill-creator's evals already do (plugin on and off arms, blind grading). Reuse either if it covers the arms and grading, and keep only LihFolk's question format and grading rules.
- `bench/grading.md`: their `grading.md` with the Roblox examples swapped for generic ones.
- `bench/DESIGN.md`: their running rules, known biases, and their rule for disputed and dropped items.
- `tools/bench.mjs` has four commands:
  - `run <set>`: runs each arm 3 times through `claude -p`, toggling `enabledPlugins["obsidian-vault@obsidian-vault"]` through `--settings`, in a fresh empty folder per prompt. This is their unshipped PowerShell harness, written for us.
  - `blind <set>`: a port of `v2_aggregate.py blind`, the seeded shuffle with labels R1…Rn and a separate key file.
  - `grade <set>`: runs the 3 graders as `claude -p` calls with `grading.md`, the prompt, the key and the blind answers.
  - `report <set>`: a port of `v2_aggregate.py report`. It un-blinds, takes the median of the 3 graders, and gives per-arm means, bootstrap CIs, category totals and the count of −1 items.
- **Question sets** are the user's, per domain, under `bench/sets/<domain>-<letter>.json` in their schema. Sets are gitignored like `wiki/`, since they reveal the user's domains.
  - A set is written from primary sources **without reading the vault**, as theirs are, by a fresh agent told not to open `wiki/`.
- **Taste is not covered by their method.** A checklist key can't grade "matches the user's taste" without copying the vault's own rules into the key, which is circular. Left for when the benchmark is triggered.
- **Gate:** none. It is a measurement the user starts, since every run costs model spend.

## 3. Cheap-model lookup agent

**Theirs:** `agents/lihfolk-lookup.md`, 22 lines, `model: haiku`.
- Search once; read only the section that holds the exact number or rule; check API names; use only what the vault says, else reply "not in vault".
- Reply as terse bullets, about 50 words per question: **Facts**, **Gotchas**, **Sources** (note titles, with a trust label on numbers and dated claims).
- Their measurement: main-model tokens per run fell from 67k to 49k, while the score fell slightly against reading notes directly (58.2 vs 60.4 of 64 on set A; 61.0 vs 62.6 of 66 on set B). Those 49k exclude haiku's own tokens.

**Ours: copied, with our tools in place of `vault.py`.**
- `agents/vault-lookup.md` in the plugin, `model: haiku`, tools `Read` and the vault's `search` MCP tool.
- The steps and reply format are copied. Their step 3 (Roblox API check) is dropped as domain-specific.
- **Trust labels** become ours:
  - a rule's kind and basis;
  - `as_of` on knowledge;
  - "agent's reading" for `## Agent's reading` and `basis: reading`;
  - "you said" for `## You said` and `author: user`.
- **Their `--read <title> <heading words>`** is ported into `search.mjs`. It prints one section of a note, so the agent reads the exact number without the whole page.
- **When it is used:** AGENTS.md's Query step and the session-start text tell the main agent to ask `vault-lookup` instead of reading pages itself. Hook delivery is unchanged: rules and page pointers still reach the main agent at the moment they matter.
- **Gate:** the benchmark's lookup arm (§2), as theirs was measured.

## 4. Generated TL;DRs

**Theirs:** `build_index.py` (`tldr_for`, `mistake_bullets`, `checklist_bullets`, `fallback_bullets`).
- Deterministic, with no model.
- It writes a `> [!tldr]` callout between `<!-- tldr:start -->` and `<!-- tldr:end -->` into each prose note, distilled from the note's own "Common mistakes" and "Checklist" items, with each bullet capped at 130 characters.
- Fallback: the first bullets of the note's key sections.
- A cost line follows: "TL;DR ~N tokens · whole note ~M".
- Nothing outside the markers changes; running it twice changes nothing.
- `vault.py` weights the TL;DR field 2.0 in search.

**Ours: the extractor and markers copied, fed by our page sections.**
- **What exists:** our pages already have a one-line `summary`, written by the agent on purpose, which `index.md` and the hooks show. It stays. The gap is the multi-bullet TL;DR.
- **Sources for the bullets, in order:**
  1. the Do lines of the rules the page links under `## Rules`;
  2. list items under a `Gotchas`, `Common mistakes` or `Checklist` heading (their `MISTAKES_HEAD` and `CHECK_HEAD` regexes, copied);
  3. their fallback.
- **Who writes it:** `build.mjs`, which already runs at each session start, through `rewriteText`.
  - It skips pages with `author: user`, whose words aren't ours to change.
  - It skips source pages, whose `## You said` and `## Agent's reading` already are the summary.
- **Search:** our BM25F weighs a note's slug and keywords at 3, its summary, topic and Do/Not/Because lines at 2, and its body at 1 (`tools/search.mjs:90`). The TL;DR joins the weight-2 group, beside the summary, as theirs sits at 2.0 beside their summary-level fields.
- **Obsidian:** the callout renders as theirs does. See Q4 for the alternative of keeping it out of the page.

## 5. Order and triggers

| Part | Build when | Why |
|---|---|---|
| Lookup agent | now | Small (one agent file plus `--read`). Useful as soon as pages exist. |
| TL;DRs | now | Deterministic, no spend. Needs pages to show anything. |
| Facts check | now | The engine is small. It stays silent until `/lint` adds the first fact. |
| Benchmark | once a domain has about 20 pages | With an empty vault both arms are the same. Each run is spend. |

Each part ships with tests red first, then green, and the user reviews it before the next begins.

## 6. Unverified claims the design leans on

- **Claude Code finds a plugin's `agents/` folder without a manifest entry.** Our `plugin.json` lists `skills` and `mcpServers` only. Not checked against the plugin reference.
- **A haiku subagent can call the plugin's `search` MCP tool, and the server ties the call to a session.** Not run.
- **`claude -p --settings` with `enabledPlugins` turns the plugin off for one run.** Read in LihFolk's `benchmark/DESIGN.md` ("toggled the plugin through `--settings`"), whose harness isn't shipped. Not run here.
- **A pasted copy of their logic behaves the same in JavaScript.** Python's `(?i)` and lookbehind map to JS flags and lookbehind, but each ported regex needs a test.

## 7. Decisions (2026-12-03)

- **The TL;DR lives in the page,** between markers, as LihFolk does. The user took the recommendation.
  - Not chosen: only in `index.md` and search results.
- **Credit** is a per-file header plus a README Credits section. Settled without asking.
- **Left for when the benchmark is triggered:** the models (spend) and a taste benchmark.
