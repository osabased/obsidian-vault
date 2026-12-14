# Ingest foundation: design and progress

Status: the design was settled on 2026-12-09, between 21:59 and 22:29 UTC (§2–§4). Of its six parts, guards and measure are built, retrieval is mostly built, intake is partly built, and the catalog, search scale, the task bench, upkeep and distil are merged into review/2026-12-09 (§5, checked 2026-12-10 against 680cd1a). All four steps of §6 are built. What is left is intake gaps (§5 row 1) and the catalog, which almost nothing calls (row 4). The paid confirmation ran: on task-b the vault ties raw sources inside the noise and both beat no vault (Measurements). Update §5 and this line whenever a part moves.

**Source.** Everything in §1–§4 is quoted from the session where the design was settled, transcript `7d0dbb46-18a9-4961-a132-bd38b9c8d62e.jsonl` in the vault project's folder under `~/.claude/projects/`, with each excerpt's UTC timestamp. The user's messages are marked **User**, and Claude's replies **Claude**. That transcript is local and can be deleted, so this file holds the excerpts themselves. When this file and the code disagree on what is built, the code wins: fix §5.

## 1. The goal

**User**, 22:02:01:
> the overall goal of ingest/feed the vault, is to turn information, into useful context for agents.

## 2. The design as first said back, before the council

**Claude**, 22:00:06, in answer to "my questioning is now done. Say back what the design will be." (21:58:52):

> **The design:** every source becomes the smallest piece of context that changes what an agent does, delivered when it acts and fitted to your style.
> 1. **Sources stay raw** under `raw/`, are scanned for secrets and injected instructions, and lookups read them directly.
> 2. **Ingest keeps what changes behaviour.** A point goes in if a model doing a real task without the vault misses it, even if the model "knows" it:
>    - what the model already applies is skipped;
>    - what it knows but forgets becomes a checklist;
>    - what it doesn't know becomes a fact cited to its source and checked by a second agent.
>    New material merges into existing pages before any new page is made. Each ingest reports what it added, merged and skipped.
> 3. **Reference files are reverse-engineered, VFX first.** Each effect is extracted, rendered offline and measured, then broken into layers and timing and grouped into archetypes. That produces principles, recipes with value ranges, a catalog with renders, and optimization checks.
> 4. **Style is its own dimension.** […]
> 5. **Delivery happens when the agent acts.** Pages are tied to the files and tasks they matter for, not only keywords. […]
> 6. **Your keeps and rejects** are recorded as picks and adjust the style card and the recipe ranges over time.
> 7. **Guards against bloat and harm:**
>    - lint checks size, citations and duplicates;
>    - usage tracking reports unused pages;
>    - a wiki backup and an injection guard (three sessions are building these now).
> 8. **The bench gets real tasks** ("build this reward loop", "make this slash"), graded on whether the result covers what matters. Today it only asks questions, so it can't see what agents forget.

Items 4 and 6 were later dropped or moved out (§3), and the order was changed (§3, §4).

## 3. What changed it

**The council** (opus, fable, opus, high effort; 3–0), 22:13:10. Its recommendation, verbatim:
> 1. **Build the real-task bench first.** Today nothing can test "keep what the model misses in a real task", so without the bench, ingest would just guess.
> 2. **Give that bench three arms:** no vault, raw sources only, distilled pages. Nothing yet shows distilling beats plain retrieval of the source.
> 3. **Start VFX from what already exists.** The vault already holds a reverse-engineered reference (685 effects, texture ids, 13 recipes, 677 Studio photos) […]. Test that reference on 5–10 build tasks first, then extend it to your ref folder.
> 4. **Read the ref folder statically with Lune**, which already parses all 132 files with 0 failures […]. There is no offline renderer: use Studio capture, and only to judge the look.
> 5. **Sort the files first.** About a third aren't particle effects.
> 6. **Store the catalog as a data file, not wiki pages**, so the 37-dump-page bloat doesn't repeat.
> 7. **"Knows but forgets" is mostly a delivery problem.** […] Checklists must reach the agent word for word, not summarised.

Item 4's "no offline renderer" no longer holds. On 2026-12-14, `r-object video` (0.25.0, from the roblox-headless skill) filmed `Femboy_Burst.rbxm` from the ref folder offline, with no game code. It listed one of the 25 emitters' textures as not loaded: that texture needs a Roblox sign-in, and r-object's sign-in had expired. By default r-object starts a stream at once and ignores its `EmitDelay`, so the film's timing isn't the file's.

The council said to choose otherwise if "build tasks show distilled pages clearly beat raw retrieval", "a Studio capture loop proves cheap and reliable on 5 refs", or "you already know agents use the existing reference well on real tasks".

**The user's answers:**
- 22:18:19: "For the questions for me... A1: yes. A2: clarify. A3: not really, I don't really like the picks loop." A1 asked whether "must be free" allows a few paid bench runs. A3 asked whether the user would keep or reject results often enough to drive the picks loop.
- 22:19:17: "go with recommended. and for a2: sure." This chose one style card per game, which the agent drafts from that game's existing work and refs the user names, and the user edits once.
- 22:20:13: "also, doesn't have to be just vfx. assume use cases will scale and expand."
- 22:27:18: "why is style card in this pipeline. isn't style card more higher-level. like, we are working on the foundations and plumping."

**Claude**, 22:20:29, on scope:
> VFX becomes the first use case, not the design's shape. […] **Source types are plugins.** Text sources (articles, docs, papers) go through one shared path. Each kind of structured file gets its own extractor, in the extractor folder the vault already has (`tools/ext/extractors/`) […]. A new use case means a new extractor, not a new pipeline.

## 4. The foundation as settled

**Claude**, 22:27:29, after the style-card question:
> The foundation needs only one thing from it now: every catalog entry records its **source, creator and file type**. A style layer can filter on those later without redoing ingest.
>
> **What the foundation is:**
> 1. **Intake:** a source is saved raw and scanned, then read by a text path or an extractor plugin by file type.
> 2. **Catalog:** one data format for structured files in every domain, kept in `derived/` and searchable.
> 3. **Distil:** pages built from text sources: merged into existing pages first, every claim cited, checked against its source.
> 4. **Retrieve and deliver:** lookups over pages, catalogs and raw sources, and pointers triggered by file or task type.
> 5. **Measure:** the cross-domain task bench with three arms (no vault, raw sources only, full vault pages).
> 6. **Guards:** lint, usage tracking, backup, the injection guard (built today).
>
> Step 1 is unchanged: build the task bench, the catalog format, and the Roblox extractor as the first plugin.

**Claude**, 22:29:52, relaying the advisor's corrections to step 1:
> 2. **Step 1 had drifted from the council.** It should be the bench plus a cheap sort of the ref folder. A universal catalog format designed from one extractor would be guesswork, and the place to plug extractors in already exists. Let the bench and a second domain shape the catalog.
> 3. **A 5–10-task bench can't decide much on one run.** Past baselines swung from 0.10 to 0.33. I'll measure the noise first and fix the pass mark before any arm runs.
> 4. **Scale is unmeasured.** `raw/` is already 2.8 GB. I'll measure what lint, refresh and the search index cost before the ref folder goes in.

The same reply named a maintenance gap:
> **The gap:** nothing yet merges, splits, demotes or retires pages on its own. The fix is to extend the existing upkeep run rather than build something new: it handles the page-shape warnings, and once there's usage data it acts on unused pages.

**Out of the foundation:** style cards, a higher layer to build later (22:27:18), and the picks loop, which was dropped (22:18:19).

## 5. Progress

Checked 2026-12-10 against the repo at `75e04cd`; rows 4 and 5 and Measurements rechecked against `680cd1a`. Each row gives the evidence it was checked against.

| Part | State | Evidence |
|---|---|---|
| 1. Intake | Partly built. Sources are scanned. Extractor plugins read PDFs and Roblox files: a plugin returns text parts, or with kind `catalog` catalog rows, which `extract.mjs` scans for keys and instruction lines before it writes them. 13 of the 133 Roblox files in the 2026-12 reference folder were refused by the key scan, all on token-shaped instance paths and base64 curve attributes (scratch run, 2026-12-10; 11,640 rows from the other 120). For a catalog source's derived text (`kind: catalog`), `secretsIn` now judges each name in a row's `path` alone and passes a base64 value that opens with a zstd frame, which is how a VFX plugin saves its curves; all 133 extract, 13,453 rows (scratch run, 2026-12-14). Webhook URLs, API keys, Open Cloud keys and tokens in any other field still fail (`test/extract-catalog.test.mjs`), and the extractor never writes a script's source into a row, only its size, lines and the classes it creates (`roblox.luau`). `secretsIn` also finds a Roblox account cookie by its fixed warning text anywhere, which passed before when its tail was hex of one case. `rbxanim.mjs` and `forgelib.mjs` read the folder's 2 `.rbxanim` and 1 `.forgelib` into the prototype's 4 rows field for field but for `id` and `source_file`, and none of the rows trips either scan (scratch run, 2026-12-10). An `.rbxanim` is base64 text, so `extract.mjs` no longer skips a text file a catalog extractor reads; `scan.mjs` still reads its base64 as text, where `unallowedSecrets`, the check it runs, finds 1 key-shaped value in each of the 2, and the ingest skill runs `extract.mjs` only on a binary source. | `tools/scan.mjs`, `tools/extract.mjs`, `tools/ext/extractors/pdftotext.mjs`, `roblox.mjs` and `roblox.luau`, `rbxanim.mjs`, `forgelib.mjs`, `test/extract-catalog.test.mjs`. |
| 2. Catalog | Built as an intake plugin, shaped by a second domain: the texture metric sheets in `raw/refs/vfx-notes`, turned into rows in a scratch run (no CSV plugin yet; `check.mjs` 35/36 with them added), added group `texture`, the split of `props` (values set on the part) from `derived` (values measured from it), colors as `#rrggbb`, and `file_class` in the group words. A field only Roblox has goes under `props`, so a row reads the same from any format: the old top-level `host` is now `props.Parent`, the parent's class, since an emitter behaves differently under an Attachment than a Part; `attrs` stays top-level, since Blender and Godot carry author-added values too. The plugin reproduces the 13,452 Roblox rows of the prototype exactly but for `Parent`; 5 files lose a creator the prototype guessed from other files' names. Legacy rows keyed by a bare file name stay beside a re-extracted source's rows until removed. A part carries its file's dates, its save stamp (`made`) and its arrival (`added`); among parts that match the same words a newer one ranks first, and a part a newer file of the same kind replaces stays found, labelled with that file and ranked after the dated parts that aren't replaced. A part also lists what it uses that the engine's API reference under `raw/refs/creator-docs/` deprecates (`outdated` in the extractor). | `tools/lib/catalog.mjs`, `test/catalog.test.mjs`; the dates, replacement and deprecation pass `.claude/ref-ageing/check.mjs` on a copy of the vault's catalog (2026-12-13; it fails on the code before them). `check.mjs` 35/36 on the plugin's rows, 34/36 through `extract.mjs`, which also misses "throw animation", answered only by an `.rbxanim` row. On the prototype's Roblox rows, 34/36 without its `.rbxanim` and `.forgelib` rows and 35/36 with the plugins' rows in their place, "throw animation" a hit (scratch run, 2026-12-10). |
| 3. Distil | Built, merged into review (ca1f3d3): `tools/claims.mjs` checks each claim's numbers, quotes and code against the lines it cites (13 tests pass; on the vault on 2026-12-10, 2149 claims backed and 431 unbacked; 4 sampled unbacked lines were counts or terms the cited lines lack, so it reads as look again rather than a gate). The /ingest wording (merge first, check) is applied, and the delta test (a closed-book check; step 6 of the ingest skill holds what it keeps) replaced the use test: in an old-vs-new run on 2 sources both wordings kept every key fact, so the use test did not separate them, and the delta test has no run yet. Unbacked lines the agent wrote, over 4 sonnet runs each: old wording 5, new wording with the check not working 2, new wording with the check 1 (distil's split.mjs, reported 2026-12-10). In one run the check step deleted an older figure the source lacks; with the narrowed wording (fix only lines it wrote, list older ones), one Sonnet run on that source kept the figure and listed it (about 106k tokens, reported 2026-12-10). The check step rests on that one run for harm and a 2→1 difference for benefit, too few to show it helps; the task bench is what would. | `dff0337` (both `/ingest` SKILL.md copies, `tools/claims.mjs`, `test/claims.test.mjs`). |
| 4. Retrieve and deliver | Mostly built. A call to the lookup agent is refused with page and saved-source passages in the refusal, which the main agent reads; `delivery.lookupSeed: true` instead writes them into the lookup agent's prompt (`680cd1a`, after the seed A/B under Measurements). The lookup agent's wording has it search the catalog when a question asks for a part's settings (`d74f1cb`, at the user's word after the catalog-delivery run read within noise), but with the refusal default the agent runs only when no passage matches, so in practice almost nothing calls the catalog. Council item 7 (checklists delivered word for word) was checked and fails: 0.1% of seeded checklist items reach the reply verbatim (see Measurements). | `03958b4`. `tools/lib/excerpts.mjs` (`lookupExcerpts`, `e4d0479`). |
| 5. Measure | Built, merged into review (ca1f3d3). Task set task-a: 8 build tasks (3 VFX, 2 game design, 1 UI, 2 engine API) with keys written before any run. Noise measured and pass mark fixed before the arms ran. Results under Measurements. The set lives outside the repo, so the vault arm can't reach its keys. | Worktree of session task-bench (`local_8aff916b`): `bench/run.mjs`, `bench/DESIGN.md`, `test/bench-build.test.mjs`. Set, pre-registration and results: `~/.vault-bench/sets/task-a*`. |
| 6. Guards | Built. | `03958b4`: search index, lookup pre-loading, wiki backups, usage tracking. Injection scan: `tools/scan.mjs`. Lint's size and citation checks show as warnings in `node tools/lint.mjs`. |
| Upkeep acts on page-shape warnings and unused pages | Built, merged into review (ca1f3d3). Upkeep splits oversized sections and cites or labels uncited claims; unused pages go to the review queue as a deletion the user approves, which undo reverses. On a copy of the vault, lint warnings fell from 17 to 1 (`vfx-tutorials` still uncited). The unused-pages path is tested only, since usage has been recorded for under the 30 days it waits. | Worktree of session upkeep-shape (`local_07d8f543`): `.claude/skills/lint/SKILL.md`, `tools/lib/{changes,propose-page,propose-rule}.mjs`, `tools/review.mjs`, `test/page-delete.test.mjs`, reported 2026-12-10. |
| Scale | Built, merged into review (ffdd400). At 25k notes with an index built and no watcher, search went from 1.7 s to 0.6 s (rerun by the main session on a fresh 25k copy on 2026-12-10: 0.59 s no watcher, 0.23 s live watcher, PASS; one ungated case, the previous index with no watcher after a note changed, took 17.4 s against 8.5 s with no index) and the lookup pre-load from about 4 s to 1.2 s, with the same top 5 results. The ~9 s case is search with no index for the current code, mainly during the ~40 s rebuild after a commit that changes search; serving the previous index meanwhile brought it to 0.2–0.7 s; that serving was deleted with item 6 in `docs/status.md`, which has a session's watcher build the new index instead. Batching the memory checks cut peak memory by 75 MB but ran 5–10% slower, so it was not kept. | Worktree of session search-scale (`local_8927052f`), check `.claude/evals/search-scale/check.mjs`, reported 2026-12-10. |

### Measurements so far

- **cross-a, three arms** (Claude, 2026-12-10 02:47:55 UTC, about $29). These ran before the bench stopped loading the operator's CLAUDE.md, so they compare like with like but their absolute numbers don't carry over (`bench/DESIGN.md`).

  | Arm | Score | Tokens/run | Cost/run |
  |---|---:|---:|---:|
  | Vault | 91% | 3.9M | $1.80 |
  | Raw sources | 85% | 5.4M | $2.38 |
  | No vault | 25% | 3.4M | $1.47 |

  Vault against raw sources is +6 points, within noise. On the 10 questions whose facts are only in the saved sources, the vault arm scored 80% against 96%.
- **Lookup excerpt fix** (`e4d0479`): sources get 35% of each question's share, and later questions are searched with the first question's words. Answer-key items held in the excerpts rose from 92 to 97 of 102 on fresh-a's search split, and from 20 to 22 of 23 on cross-a's. This is a free check, and no paid bench run has confirmed it.

- **task-a, three arms on build tasks** (session task-bench, 2026-12-10, $14.52; Opus wrote the keys, Sonnet answered and graded). Noise: identical vault runs moved by up to 5.2% of the points, which is the pass mark.

  | Arm | Score | User's-data items | Other items | Tokens/run | Cost/run |
  |---|---:|---:|---:|---:|---:|
  | Vault | 87% | 58% | 93% | 1.17M | $0.65 |
  | Raw sources | 81% | 14% | 92% | 1.97M | $1.07 |
  | No vault | 80% | 8% | 92% | 0.34M | $0.35 |

  Overall, vault against either arm is inside the noise. The gain is on the items only the user's reference data answers, and on the slash and impact tasks; the other six tasks were level, none hurt. Every arm sits near 92% on general items, so this set mostly measures the user's own data. Caveat: the texture lists for those items were rebuilt after the smoke run marked real textures wrong; the vault arm leads under all four versions of the lists (50–83% against 0–42% for raw sources).
- **Old vs new `/ingest` wording on cross-a's 11 sources** (session ingest-measure, 2026-12-10, $12.88; `.claude/evals/ingest-measure/RESULT.md`). One Sonnet ingest per wording into copies that differ only in SKILL.md. The new wording (`dff0337`) put 24 of 28 key facts on pages and the old (`03958b4`) 22. The pre-registered bar for "helps" was 3, so this is level, and on one source each wording kept a fact the other dropped. The bench answers (old 25.7, new 24.7, raw 27.0 of 28) can't separate the wordings, because the answering agent reads a fact missing from the pages straight from the saved source in `raw/refs/`. Only the on-page count measures what ingest keeps. Telling the wordings apart needs more than one ingest per wording.
- **Catalog delivery wording** (session catalog-delivery, 2026-12-10, $9.11; `.claude/evals/ref-catalog/DELIVERY-RESULT.md`). The proposed vault-lookup step that calls the catalog raised catalog calls on effect tasks from 4 to 14 of 24 runs. The pooled `ref` score moved −0.035, 95% CI [−0.21, +0.14], within noise. The catalog ids it surfaced were seldom the keyed ones. The user had the step applied anyway on 2026-12-10 (`d74f1cb`, and the roblox-vfx skill's Textures line in osaskills).
- **Upkeep's wiki work, free replays** (2026-12-10; scratch `sc/aba.sh`, notes in `.claude/overnight/2026-12-10.md`).
  - Measured: answer-key items held in lookup seeds when the stored lookup prompts are replayed on copies of the live wiki, with a fresh index per arm.
  - Splitting 7 oversize sections: task-a 19 → 20, cross-a 597 = 597.
  - 18 new concept pages: task-a 20 = 20, cross-a 597 → 599, once `vfx-forge-emitmodule` stopped outranking the measured page it summarised. Before that fix it cost cross-a 13 items and task-a 1. The +2 is all on the one task where the fix was placed using where the keys sit, so it isn't evidence of lift.
  - fresh-a didn't register these arms: its bench vault holds only its own `roblox` domain, and every arm reported the same 1,321 notes and the same excerpt chars.
  - **Replay gotcha:** `settledNotes` (`tools/lib/rules.mjs:546`) holds back a note saved or first seen less than `delivery.settleSeconds` (60) ago, unless git finds it unchanged. A replay shorter than that never delivers pages it just wrote. Backdating the arm's files reproduced a loss the short runs had missed.
- **Checklists word for word (council item 7): no.** Across 393 lookup transcripts, 2,715 checklist items were seeded and 3 came back verbatim (0.1%). The lookup agent's terse reply format (`agents/vault-lookup.md`) paraphrases them and keeps only part.
- **task-b, the paid confirmation** (2026-12-10, $18.41 with grading and a stopped run on stale tools). A fresh set written before any run: 17 build tasks, 85 key items, 36 of them ref items. The bench vault's pages were frozen at `75e04cd`, its plugin at `24a6460`, run with `VAULT_WORKING_TOOLS=1`. Overall lifts: vault − raw +0.042 [−0.058, +0.148]; raw − off +0.112 [+0.024, +0.223]; vault − off +0.153 [+0.062, +0.253]; A/A on the vault arm −0.017. Ref items: raw 0.449, vault 0.468, off 0.222. So the vault ties raw sources and both beat no vault; the pre-registered prediction (vault beats raw on ref items by the noise floor) missed. task-b is now used up as a holdout (it also gated the seed-recall climb below).
- **Seed-recall climb: not merged** (free, 2026-12-10). Coverage-aware section picks and splitting long sections raised task-a ref key-calls 23 → 28 of 32, but task-b's held-out ref keys fell 34 → 28 of 66. The patch is kept at `.claude/evals/seed-recall/final.patch` (untracked). The search split is too thin to warn before the holdout: task-a has 4 ref keys and cross-a none. Build a larger ref-keyed search split before climbing recall again.
- **Seed off, graded A/B** (2026-12-10, 3 runs each, task-b, graded blind together). A: lookup agent seeded with passages. B: the call refused with the passages (`lookupSeed: false`); the two bench vaults differed only in that setting. B − A +0.046 [+0.010, +0.084]; ref items B 0.537 against A 0.493; other items 0.944 against 0.913. Tokens per answer: B 131.7k, A 169.8k; dollars per run: B $2.48, A $1.63. B wins by the rule frozen before the run, on a thin margin, so the refusal became the default (`680cd1a`).
- **fresh-a search, main against the Dec 9 plugin** (2026-12-13, 1 run, 1 Sonnet grader each, same day, `bench/run.mjs score --plugin`, $10.03 together). Main `cc8f56f` (lookup refused with passages): lift 0.344, gain over the cached base +0.006, on arm $4.93. `03958b4` (lookup agent seeded, Haiku): lift 0.256, gain −0.051, on arm $2.51. Main is ahead by +0.088 at about twice the answering cost. task-b's A/B above found the same direction, at 1.5 times the cost. The two Dec 9 runs of `03958b4`'s working tree scored 0.439 and 0.448, which that code did not reproduce here. So the drop from those runs isn't a code change since then. What else changed between the days wasn't tested.

## 6. Next, in the order §3 and §4 set

1. **Task bench** (part 5), built (§5): 5–10 build tasks across domains, starting with VFX, game design, UI and engine APIs, each run with no vault, raw sources only and full pages. Measure the noise and fix the pass mark before any arm runs. The runs are paid, so state the cost first. This bench also runs council item 3, testing the existing VFX reference on build tasks.
2. **Distil** (part 3), shaped by what the bench shows ingest should keep. task-a shows the gain is on facts only the user's own reference data holds (vault 58% against raw sources 14%, at 60% of the tokens), and none on what models already know, so distil should keep those facts word for word and spend little on general knowledge.
3. **Catalog as an intake plugin** (parts 1 and 2), once a second domain can shape the format.
4. **Upkeep** acting on page-shape warnings and unused pages.
