# The vault improves itself: design

Status: draft, 2026-12-13, branch `be-god/rsi`. Part B, the free gate, is built (see "The free gate, as built"); the round is not.

## What the user settled (2026-12-13)

- What improves: pages, the vault's own code (tools, ranking, hooks, the lookup agent), fresh knowledge from dated sources, and skills that learn. The skills part goes to osaskills as `docs/design-learn-loop.md`, in its own session; its §6 questions are still open.
- Signal: real misses pick what to fix, and exams the vault writes for itself decide whether a fix is kept. Run with `/osaskills:autoresearch` discipline: an audited evaluator, a held-out gate, guards, and the `hc` ledger.
- Unattended: merge on green, auto-revert, one-line digest.
- Trigger and spend: nightly, but a round runs only when something significant changed ("so it has an actual reason to run"). $100 a month cap on paid model calls.

These reverse four lines of `docs/decisions.md`: no automatic commits, upkeep not on a schedule, no auto-ingest, and "only the user merges to main". They change in the same commit as the code.

## Dream

- A quiet night costs $0 and no model call: a free reason gate runs in under 30 s and exits.
- When a reason is red, a round turns it into exam cases, fixes it (page or code), and keeps the fix only if held-out cases rise and guards hold. Every kept change lands without the user. A landed change that later goes red is reverted on its own.
- Held-out exam pass rises round over round. Spend stays ≤ $100 a month, enforced by a ledger and not by trust. The user spends no minutes on it.
- The next change is cheap: a new reason or a new exam kind is one entry in a table, and a bad entry fails at load with its name.

## Check (must go red before, green after)

`node --test test/improve.test.mjs`, on a fixture vault with a stub fixer (no model):
1. Nothing changed: `due` reports no reason, and nothing is spent or written.
2. A red item (a new source copy refresh saved): `due` reports it, and a round runs.
3. A round whose fix lowers the holdout is not landed.
4. A landed change that turns red later (seeded: lookup returns nothing) is reverted at the next `due`.

## Evaluator: the free exam replay (audited 2026-12-13)

Each exam `{q, a}` goes through the vault's own `lookupCall`. It passes when every must-have token of `a` (anything with a digit, `_` or an inner capital), and at least half of its other content words, sit in one 600-character window of the passages. Words shorter than three letters don't count, and a paraphrase does: a number up to twenty as its word, `Grid8x8` as `8x8` or `8×8`, a dotted name as its parts, a word with a plain ending changed (`widths`, `width`), and a decimal as the text rounds it to two significant digits or more. A number of up to five digits after `#` is a settings sheet's row id, not a value (`.claude/improve/vfx-exams/`).
- On the 50 re-check probes (20 pages) over a copy of the real vault: null 0/50, oracle (the page's own text) 48/50, lookup 45/50, at 0.8 s and about 20k characters per question. It is deterministic.
- Headroom on page probes is 4 of 50. Page probes are therefore a **guard** (must not drop). The score comes from exams that test what pages don't yet carry: source exams and miss cases.
- Guards beside it: passage characters ≤ 1.05 × baseline, since a longer seed raises the score for free; ms per lookup ≤ 2 × baseline (five replays spread 1.58×); no new `errors.log` lines; the test suite passes.
- Open, before it gates: exams name their page or source ("In the Tornado model…"), which hands retrieval the answer. New exams are written in task wording, with no source name.

## Exams

Stored in `.state/improve/exams.jsonl`, regenerable, outside git: `{id, kind: page|source|miss, key, q, a, must, split, text_hash, writer, date}`.
- The split is fixed at creation, by a hash of the id: 30% holdout. Holdout rows are kept in a separate file that the fixer's working copy never holds.
- `page`: written by `bench/recheck.mjs`'s writer, reused.
- `source`: questions a dated source answers, written in task wording. They are written only where the source updates or contradicts what a model would say, which is today's ingest rule. The 313 raw entries without a page aren't a backlog: lookups already reach raw text (`lookupExcerpts`, `raw: true`), and hash copies are counted in that number.
- `miss`: a real correction, as a question with the fact the user gave.
- An exam whose page or source text changed is rewritten before it scores.

## Reasons (the gate)

A table; each entry has a free detector and a threshold. `due` runs every detector, writes one log line, and exits before any paid call when none is red.

| Reason | Red when | Round does |
|---|---|---|
| source changed | `refresh.mjs` saved a new copy of a source a page cites | exams from the new copy, fix the page |
| new pages | 5 or more pages written or edited outside the loop since the last round | page exams for them, replay |
| code changed | the tools tree differs from the last replayed tree | full free replay; paid only if it drops |
| exam regression | free replay below the last round by any holdout case or 2 search cases | fix or revert |
| real miss | the correction prefilter flags 3 or more new messages in real project transcripts | judge them, then miss exams, then fix |
| new model or version | Claude Code version or main model changed (the canary's detector) | re-check, real-miss replay |

## Round

`hc` is the ledger. Evaluator: replay on search. Holdout gate: replay on holdout. Guards as above.
1. Make a scratch copy (`raw/refs` hard-linked, every other folder copied) and a code worktree.
2. Fixer: one `claude -p` agent with a brief that holds the red reason and the failing **search** exams. It may edit the copy's `wiki/` and the worktree's `tools/`, except the frozen rules code and `index-watch.mjs`.
3. `hc try` scores it. A try that beats the frontier and the holdout is kept.
4. Land:
   - pages through the vault's tools, into the real `wiki/`, journaled, so `undo.mjs` reverts them;
   - code as `git merge --no-ff` into `main`, which git refuses when it would touch a file another session has uncommitted. A refused merge waits for the next night.
5. Record a health baseline for the revert check.

Spend: every paid call goes through `bench/call.mjs` (reserved before it runs) against `.state/improve/spend.jsonl`, with the month cap from `improve.monthlyCap`.

## Revert

At each `due`, landed changes from the last 7 days are checked: replay of all exams, new `errors.log` lines, and canary state. A red result reverts the change: `git revert` for code, `undo.mjs` for its page journal entries. Then the change's exams are marked so the same fix isn't retried blind.

## Trigger

Since 2026-12-14 the gate runs on demand: `/lint` runs `node tools/improve.mjs due` after its refresh, and the user or an agent can run it any time. The 3am Windows task `vault-improve-nightly` that ran it from 2026-12-13 was deleted. It runs no model.

## Revised after review (2026-12-13, Opus xhigh)

The review found 11 problems; its citations were checked (vault.mjs:8-15, .gitignore:10, status.md:70, changes.mjs:186-189, canary.mjs:118-144). It replaces the plan above with this:
- **Gate:** the free `due` hashes its inputs (each page by `pageHash`, the tools tree, the source list). When they changed, it runs the free replay as a regression alarm, and the digest reports it. Page mtimes aren't a reason: 5-194 pages a day were touched on 8 of 9 days, against 3 journal files. "Real miss" isn't a reason yet: 1 lacking fact in 29.
- **One paid round kind:** a refreshed source a page cites contradicts the page. Each exam is tied to its evidence (the source copy) and holds must and must-not tokens (the stale value). It is never rewritten from a page. The fixer edits `wiki/` only, in a copy where `raw/**` is write-denied and isolated as the canary is. Pages land through the journal.
- **Code:** a free cost climb. The score is passage characters and ms per lookup; the guard is replay pass rate and the suite. Merging into `main` follows only after it has shown gains. When it does: main is merged into the branch, the suite and a hook smoke test run there, then `merge --ff-only`, only while the shared checkout is on `main`, with the post-land check in the same run. Code rounds never read `raw/refs` and never edit consent, propose's quote check, undo, the journal, `call.mjs`, the evaluator or `test/`.
- **Revert:** only when undoing the change in a scratch copy restores green. A refused undo is listed in the digest.
- **Spend:** the canary's month-capped ledger pattern, plus a per-night cap. This also reverses the status.md:70 line "every paid run needs the user's yes".
- `hc` is used for the code climb only. Gitignored page edits are tracked by the change journal.
- **Order:** the source-exam headroom experiment runs first. Rounds are built only if the baseline leaves headroom.

## Parts, in parallel

A. Source-exam headroom experiment (paid, ≤ $3). B. Free gate `due`, the replay module, `rounds.jsonl`, lock, task XML. C. Cost-climb headroom (free). Then, on A's result: D. Page round. E. Skills learn loop (osaskills, own session).

## The free gate, as built

`tools/improve.mjs due` (its usage says what it does) and `tools/lib/improve/replay.mjs`. The reasons are the `CHANGES` and `ALARMS` tables in `improve.mjs`, the exam kinds the `KINDS` table in `replay.mjs`; an entry without its function throws at load, naming itself. `test/improve.test.mjs` is the check.
- Choices the code doesn't show:
  - The code input is the `.live` tree `toolsTree()` names, and a hash of the files when the run is from the working `tools/`, where `toolsTree()` is always `working`.
  - The replay asks from the vault folder, so it reads every domain, and its usage rows are marked as the vault's, which the unused-pages list leaves out.
  - An exam-drop's causes come from arms run with the index off, since each copy of the tools would build an index of its own. With the index off, 253 of the 270 exams passed on 2026-12-15, against 262 with it, so a drop in an exam only the index passes is named `not reproduced with the index off`. The last replay's tools are found by hashing the first-parent commits to `tools/` the way the code input hashes the working tree, so a run from a `.live` copy, whose input is a tree name, isn't traced to a commit.
  - It builds this version's index first, since saved sources reach a lookup through the index alone.
  - A drop is an exam id that passed in the last recorded replay and fails now. The last recorded replay is the baseline even when it was red, so a drop is reported once.
  - Must-not tokens are judged in the answer's window, since raw/ keeps a source's older copies.
  - Exams replay on a pool of worker threads, up to 8 and half the cores, since a lookup is CPU-bound: the 78 exams gave the same result and passage length each way, 65 s in one thread and 12 s in the pool (2026-12-14, on a copy).
- Measured 2026-12-13 on a copy of the vault (524 pages, 33,076 files in raw/refs, the 50 re-check probes as exams), worktree tools: a quiet `due` took 0.4-0.6 s wall; a `due` with changed inputs replayed 45/50 at about 20k characters and 0.8-1.2 s a question, 40-62 s in all.
- Not built: the round, revert, spend.

The run lock in `.state/improve/` skips a run started while another goes on.
