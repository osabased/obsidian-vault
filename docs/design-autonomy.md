# Autonomy: design

Status: approved 2026-12-03 (§6). Phases 1 to 5 built (§3.5 notes where phase 5 differs).

## 1. The user's answers (2026-12-03)

| # | Answer |
|---|---|
| B1 | The vault is fully autonomous by default. The user can set any capability to ask first. |
| B2 | A manual setting turns capture off: the vault then grows only through `/ingest`. It is for curating a vault carefully. |
| B3 | Picks recorded through skills are local: they apply only to the project the skill was used in. The user moves one to global whenever they choose. |
| B4 | The default applies to everyone the plugin ships to, not just this vault. |

**Supersedes:**
- A3: the user approves each rule and page change.
- A9: nothing happens to a rule without the user's click.
- A12: no schedules, and no agent run the user didn't start.
- §9 of `design-self-maintaining.md`: no schedule, no automatic rewording, retirement or move.
- §11.5 and §11.18–19: `corrections`, `ask` and `off` as the only modes.

**What is lost:** the click refused about 1 change in 6. This is a rough count from 2026-12-03:
- 47 kept rows in `raw/inbox/`, 9 of them kept from the queue;
- 10 kept and 3 dropped entries in `raw/queue/`;
- 28 kept and 6 denied offers in `.state/offers/`. Older offers there are purged, so earlier denials aren't counted.

In auto mode those changes land, and the user finds them in the digest and undoes them (§3.3).

## 2. The setting

`proposals` is replaced by `autonomy`, in `vault.config.json` (the shipped default) and `vault.local.json` (the user's own):

```json
"autonomy": { "capture": "auto", "askFirst": [] }
```

- **`capture`: `auto` or `manual`.**
  - `auto`: agents capture on their own.
  - `manual`: only `/ingest` adds to the vault (§3.4).
- **`askFirst`: any of the capabilities below.** Each one listed goes through `keep` as an offer, as `ask` works today.

| Capability | Covers |
|---|---|
| `rules` | new rules, and new evidence through `repeats` |
| `rule-changes` | reword, retire and move |
| `pages` | new pages and page edits |
| `domains` | starting a domain |
| `upkeep` | what the upkeep run changes (§3.5); listed, it drafts into the queue instead |

- `domains.<d>.autonomy` overrides the top-level setting for one domain, as `domains.<d>.proposals` does today.
- **Rules stay opt-in** (`rules: false` shipped, commit f7a4dd4). Autonomy governs what is switched on. See Q1.
- **The old values are read as aliases at load.** `vault.local.json` is guarded and stays the user's to edit, so nothing rewrites it.
  - `corrections` is read as `capture: auto`.
  - `ask` is read as `capture: auto` with `rules`, `rule-changes` and `domains` in `askFirst`, the clicks `ask` gives today; pages stay auto.
  - `off` is read as `capture: manual`. This is narrower than `off` today, which still lets sessions write pages and keep a rule the user asks for. Session start says so once.
- **The new default reaches everyone who never set a mode (B4).** On update they move from `ask` to auto without a click. Session start says once what changed and how to set `/vault ask` back.
- `/vault auto`, `/vault manual` and `/vault ask <capability>` set the setting through the `proposals` tool, renamed `autonomy`. Changing it still needs the user's click, since it is the user's consent.

## 3. Design

### 3.1 What stays fixed in every mode

- The safety checks stay:
  - Quote checks: a quote the user never typed, or that a source doesn't hold, is refused.
  - Basis checks: `reading` and `inferred` go on a page, never a rule.
  - Version gating, the rule guard on hand edits, and `raw/` being append-only.
- The user's words stay unchanged: quotes, and pages marked `author: user`.
- A page the user closed (`open: false`) is always offered. Closing it is the user's ask-first for that one page.
- No commit and no push. Retiring a rule keeps its file. Deleting a note stays the user's act.

### 3.2 Auto writes

- **What writes at once:** for any capability not in `askFirst`, `propose` writes directly, as `corrections` does today (`writesAtOnce` in `propose-rule.mjs`). That now also covers rewords, retirements, moves (today offer-only), a `checked_with` version bump (user's pick: goes auto), page changes and `domain`.
- **Still offers under auto:** a change to a page the user closed, and one that drops lines under `## Evidence` or `## You said`.
- **Vault-folder sessions:** today they always offer. They now follow the setting too.
- **Unchanged:** held offers (A2) still batch at the end of a task. Under auto they write at release.

### 3.3 The digest and undo

`wiki/` is gitignored, so git can't undo an auto write.

- Each auto write appends a row to `raw/changes/<date>-<session>.jsonl`. The row holds:
  - the note and the kind of change;
  - the old text, or none for a new note;
  - the new text;
  - an id.
- A generated `changes.md` lists the changes since the user last marked them seen. The status line counts them.
- `node tools/undo.mjs <id>`, also a vault tool, restores the old text and records an undo row.
  - An undone rule is not proposed again from the same evidence: `propose` refuses it, as it refuses a reused pick.

### 3.4 Manual mode (B2)

- Outside the vault folder:
  - `propose` and `domain` refuse every capture.
  - The edit hook refuses writes to `wiki/`.
  - The session-start text stops asking agents to capture.
- In the vault folder, `/ingest` works as today.
  - Telling `/ingest` apart from other work in that folder isn't enforced: every write there is allowed.
  - The hooks guard against mistakes, not workarounds (AGENTS.md).
- `/lint` still maintains in manual mode: it fixes, refreshes and retires stale rules. It adds no new knowledge, so its gap searches are listed for the user, not filled.
- Picks are still recorded, since they are local (§3.6, Q3).
- `propose`'s `asked` field stays only for proposing again a change the user undid, once they ask for it (§3.3); manual no longer reads it.

### 3.5 Upkeep without the user starting it

- When `/lint` is overdue (`lint.remindAfterDays` or `remindAfterNotes`), session start tells the agent to run upkeep in a background subagent:
  - `refresh`, `lint --fix`, the drafting steps of `/lint`, and the contradiction and repeat pass;
  - the agent picks the subagent's model.
- What it would change goes through §3.2, or into the queue when `upkeep` is in `askFirst`. It runs at most once per day per vault.
- Today a subagent's captures are queued as unattended (A4). Under auto they write instead, for the upkeep run and for any subagent, marked `unattended` in the digest. Under `askFirst` they queue, as now.
- A contradiction the facts check finds (`design-quality.md` §1) is never fixed by upkeep. It goes to the digest as a `found` row in every mode, since the regex that found it was written by an agent and recording it needs no decision.
- No scheduler is used: it rides a session the user started, so it works in every client, and nothing runs while the user is away. See Q2 for the alternative.
- Cost: one subagent run per overdue session, at most daily.
- **Built (phase 5), with the user's answers of 2026-12-03:**
  - Upkeep's rule and page work covers only the session's domains and `global`. `refresh` and `lint --fix` stay whole-vault.
  - Upkeep restarts the reminder's count (`review.mjs upkeep-done`) but not the hook-error line, which waits for the user's `/lint`. `review.mjs upkeep` prints the status without stamping a run.
  - A contradiction becomes a `found` row in `changes.md` (`review.mjs found`), and nothing is written.
  - `lint.upkeep` (default `true`) turns the nudge off. A vault-folder session gets the plain reminder.
  - Capture manual lets `queue.mjs draft` through, so upkeep drafts there too. `askFirst: upkeep` holds every subagent's rule, domain and page change, not only the upkeep run's, since a subagent can't be told apart from the upkeep run.
  - `lint --fix` journals its rewrites in `raw/changes/` (kind `fix`), since `wiki/` isn't in git.

### 3.6 Picks are local (B3)

- **Today:**
  - a pick needs a domain's project folder (`pick.mjs` refuses elsewhere);
  - an agent may turn a pick into a rule on its own (`basis: pick`).
- **Changes:**
  - Picks record in any project, keyed by its root, domain or not. `pick show` reads them the same way.
  - Only the user moves a pick beyond its project: they ask, and the agent proposes with `basis: pick`, to `global` or a domain. `propose` refuses `basis: pick` unless the user's words in this session ask for it, as `asked` works under `off` today.

## 4. Phases

Each phase ships with its tests red first, then green. The user reviews each phase before the next begins.

1. **The setting and auto writes.**
   - `autonomy` with migration and lint.
   - Auto writes for `rules`, `rule-changes`, `pages` and `domains`.
   - `askFirst` for each.
2. **The digest and undo.** `raw/changes/`, `changes.md`, the status-line count, `undo.mjs`.
3. **Manual mode.** Refusals outside the vault folder, the session-start text, `/lint` without gap filling.
4. **Local picks.** Picks in any project, and promotion only when the user asks.
5. **Upkeep.** The overdue nudge, the subagent run, the once-a-day limit, queue drafting under `askFirst`.

Each phase changes AGENTS.md, `reference/delivery.md` and `reference/advanced.md` where they state A3, A9 or A12. `design-self-maintaining.md` §11 gets a line pointing here.

## 5. Unverified claims the design leans on

- **A subagent can run `refresh`, `lint --fix` and `/lint`'s drafting steps from a project session.** Those tools resolve the vault through the plugin's `vault` option, not the session's folder. Read, not run.
- **A background subagent's writes reach the vault's tools with a session tie** that `.state/calls/` accepts. `test/mcp.test.mjs` passes with fixture call records naming a subagent; a live background subagent has not been run.
- **A subagent's shell carries the session variable** that `review.mjs found` and `lint --fix` read to name the session. Not run; without it `review.mjs found` refuses, so the contradictions reach only the report, and `lint --fix` rows name `cli`.
- **Checked on 2026-12-03:** `raw/*/*` is gitignored (`.gitignore:12`), so `raw/changes/`, which holds page text, stays out of the plugin's upstream like `wiki/`.

## 6. Decisions (2026-12-03)

The user took every recommendation:

- **Q1. Rules stay opt-in** (`rules: false` shipped). Autonomy governs what is switched on.
  - Not chosen: rules on by default.
- **Q2. Upkeep runs in a background subagent** of a session the user started, when `/lint` is overdue.
  - Not chosen: a scheduled task in the desktop app.
- **Q3. Picks are still recorded in manual mode.**
  - Not chosen: manual stops picks too.
