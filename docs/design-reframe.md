# Reframe: from taste store to general knowledge base

Status: the wording and Q1–Q4 (§4) were decided on 2026-12-03. The §5 parts are in the code: topic folders, trust labels (`tools/lib/lint.mjs`), `kind: guide` (`c645700`) and `/ingest import` (`.claude/skills/ingest/SKILL.md`). The VFX pages are under `wiki/roblox-dev/`, but §6 was not checked item by item (seen 2026-12-10). §3 is proposed only, and each item there waits for its trigger.

The user asked to reframe the vault "from taste, preference, and etc into a more general one similar to LihFolk", in both its wording and its structure.
- `docs/design-all-rounder.md` §1 already made the vault "a general LLM wiki for agents, not only a taste store", and rules are opt-in (`docs/design-autonomy.md` §6, Q1).
- This design is therefore a delta: it changes how the vault describes itself, and fills the gaps that real notes hit.
- It doesn't revisit consent.

## 1. Evidence: the VFX vault against today's page model

`C:/Users/Lowle/OneDrive/Desktop/02 - VFX/02 - VFX/` holds 110 notes.
- **Types.** Their `type:` values are `reference` (56), `guide` (7), `effect-study` (5), `texture-analysis` (4), `index` (3), and one each of `hub`, `tutorial` and `study` (read 2026-12-03 with `grep -m1 '^type:'`).
- **Notes opened**, in full or in part, on 2026-12-03:
  - `VFX Index`, `VFX Knowledge Index` and `Source Tracking`;
  - `Beam Analysis`, `Animation and Timing` and `DAVFX Free Textures Analysis`;
  - `ArtStation - Stylized Waterfall VFX`, `VFX_Tutorial_TwistVFX_LightningStrike` and `Video Study`;
  - the guides `Blender to Roblox Workflow` and `Practical Implementation Guides`;
  - the headings of `Particle Systems`.

  The rest were counted, not read.

| Their note | Closest kind today | Where it doesn't fit |
|---|---|---|
| Hub and index notes (`VFX Index`) | topic | Fits. A topic page must carry `## Rules`, which is empty while rules are off. |
| Measured studies (`Beam Analysis`: "**Measured 2026-11-10**", 70 beams) | concept, or entity for the place studied | **A measurement can't be cited.** A footnote must name a `raw/` file or a URL, and a Studio measurement has neither. 24 notes use a bold `Measured` label (`grep -l -i '\*\*measured'`). |
| Guides and tutorials (8: 7 `guide`, 1 `tutorial`) | none | **How-tos are barred from the wiki:** AGENTS.md sends them to skills. Of the 3 guides opened, 2 are build steps (`Blender to Roblox Workflow`, steps 1–7; `Practical Implementation Guides`, 12 how-to sections). `Particle Systems` is a settings reference, so it's a concept. |
| `## Lessons` and `## Rules` sections (8 notes) | a rule note each, which is opt-in | With rules off, lessons have no defined place on a page. |
| Texture pack analyses (`DAVFX Free Textures`) | entity, with the images as a `raw/refs/` bundle | Fits, once the images are a bundle. |

The vault holds 0 notes, so changing the format needs no migration.

## 2. Decided: what changes

### 2.1 Wording

The vault becomes "a knowledge base an agent keeps and looks up: what sources say, what you measured, what you worked out, and, if you turn rules on, how you want things done."
- **Where the line goes:**
  - AGENTS.md's first paragraph;
  - the README intro;
  - the session-start sentence (`tools/lib/rules.mjs:699`, "holds the user's preferences and notes");
  - the skill descriptions.
- **`/ingest` step 3** stops asking what the user likes or dislikes in a source.
- **The start-hook `WHEN` line and AGENTS.md's Query bullet** stop leading with preferences, which become one branch among several.

### 2.2 Trust labels on claims (Q1)

A footnote may cite a `raw/` file or URL, as today, or take one of three label forms:
- `measured <date> · <how>`, with no file needed;
- `rule of thumb`;
- `unverified`.

The changes that follow:
- Lint accepts the label forms.
- `index.md` keeps counting sources, and also counts measured claims.
- Search results and TL;DRs show the label, and TL;DR bullets prefer labelled or cited claims over uncited ones.
- A claim with only a label backs no rule, as an image backs none today. A rule still needs the user's words, a failure, or a saved source it quotes.
- The agent's own reading stays where the vault already puts it: the `reading` basis and `## Agent's reading`. The word `inferred` isn't used as a label, since it is already a rule basis with another meaning.

### 2.3 A `guide` page kind (Q2)

A guide holds the steps for building something in the domain, read by a person or an agent, such as exporting a mesh from Blender for Roblox. A skill stays the procedure an agent runs on a trigger, and a guide may link one.
- **Reversal.** AGENTS.md's "Procedures and how-tos, steps an agent follows, belong in skills" narrows to "Procedures an agent runs on a trigger belong in skills". That new line is copy, so you approve it before it lands.
- **Placement.** A guide sits in its topic's folder like every other kind (§2.5). There is no `guides/` folder.
- **Code that names the kinds** (`grep PAGE_KINDS`, 2026-12-03):
  - `PAGE_KINDS` and `kindLabel` (`rules.mjs:21, 463`);
  - the index order `kindRank` (`rules.mjs:1084`);
  - lint's kind warning (`lint.mjs:748`);
  - search's kinds (`tools/search.mjs:8`);
  - `test/schema.test.mjs:16`.

  Graph colours need nothing: a non-topic page matches `[type:page] -[kind:topic]` (`tools/lib/build.mjs:40`).
- **Sections.** Concept, entity and guide pages gain two optional sections, `## Common mistakes` and `## Checklist`.
  - An entity's `## Gotchas` line form stays, as one valid kind of mistake line.
  - With rules on, a mistake line can back a rule, as a Gotchas line does today.

### 2.4 `/ingest` knowledge-first (Q3)

- The default pass folds what a source says into concept, entity and guide pages, with trust labels.
- There is no likes-and-dislikes step, for any source.
- The source page keeps today's sections. `## You said` and `## Agent's reading` become optional, and `## You said` holds only what the user volunteers.
- The sections the VFX ledger suggests (`## Inspected`, `## Gaps`) are in §3, not decided.

### 2.5 Topic folders (Q4)

A note sits at `wiki/<domain>/<topic>/<slug>.md`, rules included, and its kind lives in its frontmatter only. The key stays `<domain>/<slug>`, so links by key, delivery and `index.md` are unaffected.

**Code that reads the folder.** These are the places found on 2026-12-03 by grepping `kindFolder`, `KIND_FOLDERS`, `rulePath` and `PAGE_KINDS`. It is a minimum: other literal paths may turn up during the build.
- `kindFolder` and `FOLDERS` (`tools/lib/rules.mjs:22-24`);
- `rulePath` (`rules.mjs:20`), which builds a rule's path from its key alone. With topic folders it needs the topic too. Its callers:
  - `linkTo` (`rules.mjs:720`);
  - new-rule and move writes (`propose-rule.mjs:701, 931`);
  - page offers (`propose-page.mjs:82`);
- `kindPlace` (`rules.mjs:464-467`), which writes the "goes in" message;
- lint's folder warning (`tools/lib/lint.mjs:93`);
- `KIND_FOLDERS` and `kindProblem` (`tools/lib/note-guards.mjs:10, 28-31`), shared by the edit hook and page offers.

The 3-segment `PAGE_PATH` (`note-guards.mjs:9`) keeps its shape. Graph colours already match on `type` and `kind`, and `index.md` is already by topic, so neither changes (an earlier draft listed both).

**The tests are the biggest cost:** 665 kind-folder paths across 49 files in `test/` (`grep -o -E "/(rules|topics|concepts|entities|syntheses|sources)/" test/*.mjs`, 2026-12-03), the shared fixtures in `test/fixture.mjs` among them. The first step routes every test's note path through one helper in `test/fixture.mjs`, so the move itself is a one-place change.

**Gap:** a page whose `topic` the user changes in Obsidian stays in its old folder. Lint warns with the move, and only `lint --fix` makes it.

**Links** are written as full paths (`linkTo`, `rules.mjs:720`), but a stale one still resolves:
- `resolver` (`rules.mjs:725`) reads a path through another folder of the note's domain as its key.
- Lint warns on that link, and its `--fix` rewrites it with `relink` (`lint.mjs:705`).

So a topic change can't break a link.

**Rules for the folder:**
- **The topic folder** is `normTopic(topic)`, written in kebab-case. It must match the slug alphabet in `KEY_RE`, or lint errors.
- **A note with no topic** goes in `wiki/<domain>/general/`. Lint already warns on a page or rule with no topic (`reference/notes.md:38, 97`).
- **Changing a topic** moves the file, then relinks. This reuses the domain move in `propose-rule.mjs:695-745`, which already moves the file first, rewrites the links to it with `relink`, and skips the user's own notes. A rule's topic change goes through `propose` reword; a page's moves when the page is edited. Lint warns on a note whose folder isn't its topic and names the move.

**What this reverses:**
- AGENTS.md, Layout: "in its domain's folder for its kind".
- `reference/notes.md`'s folder lines.

None of the three decisions sections read (all-rounder §5, self-maintaining §11, autonomy §6) decided folders.

### 2.6 `/ingest import <folder>`

This is a branch for an existing Obsidian vault or folder of notes, and the VFX merge takes it (§6).
- **Text.** A note keeps its body text, with three mechanical changes:
  - links are rewritten to the new slugs;
  - `Measured <date>` labels become trust footnotes in place;
  - embeds point at the bundle.

  Nothing is merged during import. Merging is composition (§3).
- **Unchecked claims.** Labelling each claim takes judgement, which no script has. Each concept, entity and guide page instead ends with one `unverified` footnote for the page, and per-claim labels wait for composition (the user, 2026-12-04). Lint passes such a page (fixture probe, 2026-12-04).
- **Frontmatter.** The note gets the vault's frontmatter. Its own fields are dropped, except aliases, which are kept.
- **Binaries.** Images and other binaries go into a `raw/refs/` bundle, which gets its own source page naming the folder it came from and the day. Without one, `review.mjs sources` lists the bundle and `/ingest batch` would take it in (fixture probe, 2026-12-04).
- **Markdown never goes into `raw/`**, since `review.mjs sources` would list it forever.
- **Consent.** The pages are written by script, outside the edit hook and `raw/changes/`, so `undo` can't take them back. The survey tells the user the page count and that the log line is the only list of the pages, and their agreement there covers the whole import (the user, 2026-12-04).
- **Log.** `log` takes the bundle's folder as `ingest`.
- **Kind:**
  - **A study with a URL** becomes a source page. Its `source` may be the URL itself (the `source` field under Pages in `reference/notes.md`), so nothing is fetched.
  - **Steps for building something** become a guide page (§2.3).
  - **Any other study** becomes a concept or entity page, with its claims under `measured` labels or the page's `unverified` footnote. That covers a measurement study (`Beam Analysis`), and a study whose source sits in another machine's Downloads folder or is only a place id.
  - **Sections.** Source pages need only `## Rules` (§2.4), so imported source pages get an empty `## Rules`.

## 3. Later: proposed, each with the event that would justify it

These came from studying how the VFX vault was curated (§3.1). None is decided, and none is built before its trigger.

| Item | What it is | Trigger |
|---|---|---|
| Source-page ledger | `inspected: full \| partial`, `## Inspected` (the method) and `## Gaps` on source pages, plus a generated ledger view | 10+ source pages, or the user asks what was and wasn't checked |
| `/gather <brief>` | Plan sources, save, ingest each, report. Finding sources would reuse a research skill | The user hands over a brief. It is a new committed skill, so Build or reuse runs first; `mattpocock-skills:research` and `anthropic-skills:deep-research` haven't been opened yet |
| Dump contract | A decompiling skill saves `raw/refs/<name>/` with the raw data plus `method.md` (what was taken apart, when, with which tool, how), then runs `node tools/bundle.mjs`, which writes `source.md` with each file's hash. The method can't go in `source.md`: bundle refuses a folder that has one (`tools/bundle.mjs:56`). What `refresh.mjs` does with a hash-only bundle is unmeasured; it is a pilot check (§6) | The first decompile, such as a Studio place through `roblox-vfx` or `roblox-headless` |
| Seen-values tables | On a concept page, each property's documented default and the range each study measured. Contradictions are shown, not averaged | A concept page cites 3+ studies that give values |
| Promote at 3 | Upkeep drafts a guide or a concept claim when 3+ studies show one pattern. This matches the threshold of 3 that self-maintaining §11.15 set for entity pages | Upkeep runs over 3+ studies on one topic |
| Symptom list | `<symptom> → <cause> → <fix>` lines in Common mistakes, generated into one list that search weighs | The lookup agent is built and the pages hold 20+ such lines |
| Build verdicts | A worked build (synthesis) cites the pages it used. A `pick` verdict lands on it, and a rejected build's lesson goes into the guide's Common mistakes | The first worked build filed back |

### 3.1 How the VFX vault was curated (read 2026-12-03)

- **Briefs.** An agent took a "VFX Knowledge Assimilation" brief. Three dated passes followed (2026-11-10, -12, -15), each adding a dated section to a hub (`VFX Index.md:26-39`).
- **A ledger.** `Source Tracking.md` gives each resource:
  - its author and date;
  - what was inspected ("full text read", "2 embedded video clips NOT downloaded");
  - its local copies and its licence.

  It closes with "Honest gaps".
- **One note per source**, with its URL, dates, saved files and a "How this was measured" section. Claims are labelled Seen, *spoken*, not visible, Inferred, "my recommendation" or Measured <date>.
- **Media made into evidence:**
  - ffmpeg contact sheets every 3 s;
  - a 4K tutorial's Studio panels read frame by frame, each value with its `[mm:ss]`;
  - captions used as a transcript.
- **Measurement first.** Reference places were taken apart read-only through Studio MCP into settings tables.
- **Weak spots:**
  - the two hubs overlap;
  - sources sit in another machine's Downloads folder;
  - dated hub sections were never folded in;
  - labels are spelled inconsistently;
  - nothing checks the notes.

### 3.2 Composing and using (reference for the items above)

Composition is a ladder. Each rung cites the one below and is shorter than it:
1. evidence in `raw/refs/`;
2. a study (source page);
3. concept and entity pages, where a claim is stated once with all its sources;
4. guides;
5. worked builds;
6. routers: the topic page as a reading path, TL;DRs, the symptom list.

An example on rung 3, the `Beam` page:
- `Segments` is 10 in the aura, and 14–28 in the waterfalls (`Beam Analysis`, measured 2026-11-10).
- The documented default is cited to the docs.

**Rules:**
- **Merge, don't append.** A new finding updates the claim it bears on.
- **A new page** starts only for a thing two studies mention or one source explains, as `/ingest` step 6 says today.
- **No dated add-on sections.**

**A session uses the result in five steps:**
1. It is pointed to the topic page.
2. It looks up the best pages and their TL;DRs (`design-quality.md` §3).
3. It reads a short page whole, else only the section it needs.
4. It applies `measured` and doc-cited claims first, and checks `unverified` ones.
5. It files the build back.

## 4. Decisions (the user, 2026-12-03)

- **Q1, trust labels:** per-claim footnotes in three forms (§2.2).
  - Not chosen: one `trust:` field per page; no labels.
- **Q2, how-tos:** a `guide` page kind, with skills kept for agent procedures (§2.3).
  - Not chosen: skills only.
- **Q3, `/ingest`:** knowledge-first, plus an import branch. The user added "remove the likes/dislikes opinion", so no source gets that step.
  - Not chosen: today's flow plus the import branch.
- **Q4, folders:** one folder per topic. That went against the recommendation, which was to keep kind folders.
  - Rules go in topic folders too. That was the agent's call, so that a topic's folder holds everything on it.
- **Licence:** the user has permission for the LihFolk material (2026-12-03), so ported text is credited as used with permission.

**What these reverse or touch:**
- Q2 narrows AGENTS.md's "Procedures and how-tos … belong in skills".
- Q4 reverses AGENTS.md's Layout line on kind folders.
- Q3 changes `/ingest` step 3.
- Nothing in all-rounder §5, self-maintaining §11 or autonomy §6 is reversed:
  - consent, the queue and picks are untouched;
  - rules stay opt-in, with their three kinds;
  - promote-at-3 (§3) reuses §11.15's threshold.

## 5. Build order

Each part is handed over uncommitted for review before the next starts. Each check goes red before the change.

| # | Part | Red-first check |
|---|---|---|
| 1 | Wording (§2.1) | `git grep -n -i -E "taste\|preference" -- AGENTS.md README.md reference .claude/skills .claude-plugin tools/lib/rules.mjs tools/lib/instructions.mjs` prints only lines about the `taste` rule kind or about rules, which stay. A concept grep catches phrasings an exact-phrase list misses. Each changed line is copy, so you approve it first |
| 2 | Topic folders (§2.5) | A test in `test/`: a page at `wiki/d/<topic>/x.md` and a rule at `wiki/d/<topic>/r.md` lint clean; a note whose folder isn't its topic warns with the move; a rule reworded to a new topic moves, and its links are rewritten. Then the 49 test files move to topic folders and the suite passes |
| 3 | Trust labels (§2.2) | A test: `[^1]: measured 2026-12-03 · Studio MCP` lints clean, and `[^1]: measured` with no date errors |
| 4 | Guide kind and sections (§2.3) | A test: `kind: guide` lints clean with `## Common mistakes` and `## Checklist`, `search` finds it by kind, and a page offer for a guide goes through |
| 5 | `/ingest` text (§2.4, §2.6) | `grep -n "/ingest import" .claude/skills/ingest/SKILL.md` prints the import branch, and `node tools/lint.mjs` passes, so the skill copies match |

After these: the `design-quality.md` build (lookup agent, TL;DRs, facts check), then the VFX merge (§6).

## 6. VFX merge plan (after §5)

The user's answers on 2026-12-03:
- import the notes as pages;
- copy the textures into `raw/refs/`;
- mark the pages `author: agent`.

Steps:
1. **Domain.** Create `vfx`, vault-only, through the `domain` tool. Its topics are drawn from the note folders.
2. **Pilot.** Run `Particle Systems/` (5 notes) end to end. Before any large copy, measure:
   - what `bundle.mjs`, `scan.mjs`, lint and refresh do with an image bundle, including a hash-only one;
   - whether pages written from the vault folder get a `raw/changes/` row;
   - OneDrive hydration time. The first survey timed out at 120 s.
3. **Notes.** Map each note to its kind as in §2.6, write the frontmatter, rewrite links and labels.
4. **Textures.** Copy `VFX Textures/` and the other images (about 2.5 GB, 29,265 files) to `raw/refs/vfx-textures/`, then run `node tools/bundle.mjs`. `raw/` is gitignored. Disk use doubles until the user removes the old folder.
5. **Check.** Run `node tools/lint.mjs` until it is clean, and open a sample in Obsidian with the embeds showing.

**Tooling.** This is a one-off, so no tool is committed:
- a scratchpad script for frontmatter, slugs and links;
- a cheap-model pass for `kind`, `topic` and `summary`, which is spend, so it asks first.

If import repeats, the script moves into `tools/` through Build or reuse.
