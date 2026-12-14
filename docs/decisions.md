# Decisions

The choices that shape the vault and why, for those no file in git shows. How each was built is in the code and its tests, which win over anything here. Each line gives the choice, its reason, and what was not chosen where that is the part someone would reopen. Change a line only with the user, and in the same change as the code it moves.

The design docs these came from were removed on 2026-12-13. Read them in git at `2f3fab6`, as in `git show 2f3fab6:docs/design-all-rounder.md`; the others are `design-self-maintaining.md`, `design-autonomy.md`, `design-quality.md` and `design-reframe.md`. Test names such as `6.3a:` and comments citing "design §8" refer to `2f3fab6:docs/design-all-rounder.md`.

## What the vault is

- **A general wiki for agents, not a taste store** (2026-11-01, reworded 2026-12-03). It holds fast-moving API and platform knowledge, craft taste, and any other domain. The user asked to move it "into a more general one similar to LihFolk".
- **Aim the wiki at what models can't know** (2026-12-13). General items score about 92% in every bench arm; the gain is on the user's own data. `/ingest` of a public source saves and indexes it and writes a page only when the source updates or contradicts what a model would say. A re-check marks the pages the model real sessions use answers right on all probes on 2 runs (`known_by`), which spares them upkeep only, since recall isn't use; a page leaves a model's unprompted delivery only once `bench/at-work.mjs` shows that model applies it (`applied_by`). Pages are marked, not deleted, and an edit ends a mark. On each new model, also replay the real-miss cases with hooks on and off, to show when hooks can be dropped.
- **Useful means it changes the act** (2026-12-13, the user). A page, or a point on it, is useful when an agent with it acts better at the moment of deciding than the same agent without it, by more than the context it costs. Recall, truth and findability alone don't make it useful: "knowing isn't the same thing as executing". A point counts when it prevents a mistake, which weighs most, or saves effort (lookups, web calls, tokens) worth more than its context. A page is judged by its points: a line that changes no act is cut, and the at-work test checks each point that changes what an agent does, costliest first, so a page leaves delivery only when every point is applied; a page of more than 4 such points stays delivered. The checks each test one part: reached (`tools/findable.mjs`, delivery), changes the act (`bench/at-work.mjs`), right (the order below), worth it (the at-work test's effort rule).
- **Who decides "better" doesn't need the user present** (2026-12-13, the user, who said they aren't "competent enough to be relied on" and won't "always be active within an vault"). A fact is settled by a check that runs (a test or a measured value), then by a dated primary source; what the user says of a fact is a claim to check. Taste is settled by the user's recorded picks, then the project's existing style: recorded once, applied while they're away. A point nothing settles stays ungraded, and nothing waits on the user for it. When evidence conflicts, the agent takes the side this order ranks higher and writes the other side on the page, so the user can overturn it later. Not chosen: asking the user each time, which stalls while they're away.
- **The core holds no domain knowledge.** Per-format code is an extension chosen by config; domains live in config and notes. Not chosen: built-in support for a first domain, which would shape the defaults around it.
- **Topic folders** (`wiki/<domain>/<topic>/`), (the user, 2026-12-03, against the recommendation to keep kind folders). Rules go in them too: the agent's call, so a topic's folder holds everything on it (`2f3fab6:docs/design-reframe.md` §4).
- **Trust labels per claim**, as footnotes: `measured <date> · <how>`, `rule of thumb`, `unverified`. Not chosen: one `trust:` field per page. A label alone backs no rule.
- **A `guide` page kind** for steps a person or agent follows; skills stay the procedures an agent runs on a trigger.
- **`/ingest` is knowledge-first**, with no likes-and-dislikes step for any source (the user: "remove the likes/dislikes opinion").
- **No vector search.** Field-weighted BM25 holds at this size. Measured 2026-12-13, once game-design passed 300 pages: on the 1,320-page bench vault, bge-small-en-v1.5 embeddings alone ranked worse than the vault's search. Answer-key items were found in the top 3 pages for 0.75 of 77 tuning tasks with passages and 0.65 with whole pages, against 0.85. A hybrid of the two (reciprocal-rank fusion) found the gold page first more often, MRR 0.805 against 0.708 on 40 tasks, but the 95% interval was −0.011 to +0.205. Its top-3 answer coverage was the same, 0.853 against 0.851. A MiniLM reranker added nothing at 16 s a query, and indexing the 2.8M words took 16 min on this CPU; mxbai-embed-large was estimated at 19 h. Rerun with `.claude/evals/search-cmp/` (untracked) when a faster embedder or a larger labeled set comes along.

## Consent

- **Autonomous by default** (the user, 2026-12-03). Any capability can ask first instead (`askFirst`). The default ships to every plugin user. It replaced per-item approval (2026-11-03), which refused about 1 change in 6. Deleting a note stays the user's act in every mode. Where something must still ask, batch the asks: the user called approving each rule "exhausting" (2026-10-24).
- **Rules are opt-in** (`rules: false` shipped). Not chosen: rules on by default.
- **A rule is only for a silent or costly mistake** an agent would make at a set moment unless told (2026-11-25, after agents proposed rules where a page did better).
- **Quotes are the user's own.** `propose` refuses a quote the user never typed. Typed text comes from the transcript, which marks each turn's origin. Not chosen: a hook-written prompt log, which would count `/loop`, scheduled tasks and subagent reports as the user's words.
- **Picks are local** to the project the skill ran in, and still recorded in manual mode. The user moves one beyond it.
- **An agent starts a domain only after the user agrees**, since a domain changes what every project of its kind gets on every machine. The agent picks the name and marker; the tool only checks and writes.
- **The user's own settings live in untracked `vault.local.json`** (2026-11-26, after a push put the user's domains and privacy allow ids in the public repo). Not chosen: `git skip-worktree`, which a pull can overwrite; a force-push, which clones and GitHub would still hold.
- **Ported LihFolk Vault V2 material** is used with the user's permission (2026-12-03): a header in each ported file and a README Credits section.

## Delivery and hooks

- **A failed hook is loud and doesn't block**: exit 1 with one line, so the user sees a hook error and work goes on. Hooks run in exec form, so a failure stays non-blocking on Windows without Git Bash, where a failed shell-form PreToolUse hook can block the call. Not chosen: `onFailure: "block"`, which stops every edit while the vault is broken. It is set on the `vault-call` hook only (pinned by `test/plugin.test.mjs`): consent fails closed, since a tool call with no record is refused, and the hook has its own matcher, so a stale `.live` can't block edits.
- **Everything due on an edit arrives in its one refusal**, page pointers included, because `additionalContext` on an allowed edit reaches the agent only after the code is written.
- **Shell writes are caught at Stop**, once per turn, in git projects. Not chosen: parsing shell commands, or `FileChanged`.
- **Every page edit can be undone**: `wiki/` isn't in git and the user declined an off-disk backup (2026-12-13), so the edit hook journals every page write, and a note saved outside the vault's tools is recorded from the entry the note cache keeps when it reads the change, which is the last moment the text from before is on disk. A write the vault's tools make leaves a mark of the note's mtime and size, so the cache tells it apart. Not chosen: working out the text from before at Stop from the cache and the newest row, which any hook's read before Stop overwrote; a shadow copy of every note, a standing second copy of `wiki/` on disk kept for the few notes a shell ever saves; `backup.mjs`'s git store from a hook, a commit per turn.
- **`mcp_tool` hooks aren't used**: a tool error or a dead server lets the edit through, and `onFailure: "block"` has no effect on them. Revisit if Claude Code documents them failing closed.
- **`.claude/rules` isn't the main delivery**: its rules can't deny, deliver once per session, point to pages or wait for a note to settle.
- **Agents without hooks get compiled rule files** from `tools/compile.mjs`, which the user runs. Codex is the second adapter (not Cursor).
- **Retiring a rule keeps the note** with a `retired` field, so its links hold.

## Upkeep

- **No automatic commits, and no code/data split** (2026-11-05). The vault is personal; a note reaches sessions as soon as it is written; an automatic commit in a checkout that sessions share can take in another session's unfinished work. The user commits.
- **Upkeep runs in a background subagent** of a session the user started, when `/lint` is overdue. Not chosen: a scheduled task for upkeep; the free self-improvement gate below is the one scheduled task.
- **Self-improvement starts as a free nightly gate** (2026-12-13, `docs/design-improve.md`). The user asked for a nightly run "only when significant change happens". `node tools/improve.mjs nightly` hashes pages, tools and sources, and replays the exams through the lookup only when they changed; it runs no model. The paid round (fix and merge on green, then auto-revert) is not built: refreshes changed about 5 facts in 298 copies, and the lookup already answered 22 of 28 exams written from them with the changed fact in its window (5 windows also held the stale value; a page left wrong by a refresh was not tested), and the one cut in lookup size that held up on exams that don't name their page (low-relevance sections dropped, -25% characters) was inside noise. Build the round when `rounds.jsonl` shows red reasons it could act on.
- **No new off-disk backup** (the user, 2026-12-13: "none"), after hearing what can't be rebuilt (the picks, their refs in `raw/refs/`, the wiki). Raise it again only if they ask.
- **The rules code is frozen** (2026-12-13). Rules are off and the vault holds none, so no rule is delivered or proposed, though the hooks still load that code. The freeze covers every rule path: delivery, `propose-rule.mjs`, `versions.mjs`, `compile.mjs`, and the rule paths of `rules.mjs`, `lint.mjs` and the hooks. It does not cover the shared edit-refusal gate, which pages ride on (`reference/delivery.md:30`): change that as needed. Keep the frozen code passing its tests and build nothing new on it; delete none of it. Ask the user whether the freeze holds if they turn rules on. Its settled mechanics and their reasons are in `2f3fab6:docs/design-self-maintaining.md` §11.
- **Built design docs are replaced by this file** (2026-12-13). Docs describing built code went stale and taxed every tool change. `docs/` keeps `status.md`, this file, and design docs only while they are live or waiting.
- **The index watcher stays as it is** (2026-12-13), with no further work on it.
- **Measure on real work** (2026-12-13). Since 2026-12-09, 61 of 63 usage rows came from vault-folder sessions, and every lift number is from the bench vault. A scan of real project transcripts sorts each user correction: one the vault held but didn't deliver is a test case, one it didn't hold a page offer. It stays a recipe in `.claude/evals/real-misses/`, untracked, since it holds transcript excerpts.
- **A canary** (2026-12-13): one background `claude -p` run per new Claude Code version or main model, at most $1 a month, opt-in (`canary.on`) as it bills the installer; a failure shows at the next session start.
- **Not doing:** session-end capture (it wrote agent briefs, not the user's words, `03ce4d9`); confidence scores that decay; word segmentation for languages written without spaces; auto-ingest of a new source; web search on the vault's own.

## Bench

- **The runner is `claude -p`** (2026-12-04). `claude plugin eval` doesn't start the plugin's tool server by default, publishes to claude.ai unless given `--no-publish`, and promises no reply text.
- **Size.** For pass/fail tasks, about 50 per split find an 18-point gap between two unpaired runs, so a holdout has at least 50 tasks and a set about 150.
- **The lookup agent stays on Haiku** (2026-12-04, numbers in `agents/vault-lookup.md`).
- **Taste isn't benched.** A checklist key can't grade "matches the user's taste" without copying the vault's rules into the key, which is circular.
- **TL;DRs live in the page**, between markers. The step that writes them changes nothing outside the markers and ignores the autonomy setting.

## Waiting for a trigger

None of these is decided or built before its trigger.

| Item | What it is | Trigger |
|---|---|---|
| Source-page ledger | `inspected: full \| partial`, `## Inspected` and `## Gaps` on source pages, and a generated view | 10+ source pages, or the user asks what was and wasn't checked |
| `/gather <brief>` | Plan sources, save, ingest each, report | The user hands over a brief; Build or reuse runs first |
| Dump contract | A decompiling skill saves `raw/refs/<name>/` with the data and `method.md`, then runs `node tools/bundle.mjs` | The first decompile, such as a Studio place |
| Seen-values tables | Each property's documented default and the range each study measured; contradictions shown, not averaged | A concept page cites 3+ studies that give values |
| Promote at 3 | Upkeep drafts a guide or a concept claim when 3+ studies show one pattern | Upkeep runs over 3+ studies on one topic |
| Symptom list | `<symptom> → <cause> → <fix>` lines, generated into one list that search weighs | 20+ such lines in the pages |
| Scale items | The items marked **scale** in `2f3fab6:docs/design-all-rounder.md` §6 | A latency test in `test/perf/` goes red with the note cache |
| Task runs | Build tasks scored on their outcome, plugin on and off, to test whether a rule stopped a mistake at edit time | Rules turned on in a domain with 10+ rules |
| Build verdicts | A worked build cites the pages it used; a rejected build's lesson goes into the guide's Common mistakes | The first worked build filed back |
