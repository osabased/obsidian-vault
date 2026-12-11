# Learning from work: design

Status: draft, 2026-12-11. Nothing is built. Waiting on the user's answers in §6.

Scope: what the vault and its skills take from NeoCognition's symbolic world models (SWM), piloted on the roblox-vfx skill. Almost all of the change lands in osaskills, not in `tools/`. The vault stores what is learned, as it does today.

## 1. The source

NeoCognition, "Continual learning is world modeling", December 2026, https://neocognition.io/blog/continual-learning-is-world-modeling (read 2026-12-10 in a browser; the page is client-rendered). Announced by Yu Su, https://x.com/ysu_nlp/status/2130335021571702790. No paper, code or schema was found (web search and fetches, 2026-12-10).

- An SWM is "written as structured files and code" that agents build while doing the job. It has three parts: a map of the software, knowledge of the business, and programmatic skills. The skills are "executable programs in a domain-specific language", with pre- and postconditions and exception handling.
- The post's case against plain notes: Markdown memory notes and skills "worked surprisingly well", but they pile up without compressing, so agents get no faster or more reliable.
- Its cost mechanism is skills replacing the agent's own actions. Task 1 took 74 own actions and 5 skill runs; task 5 took 17 skill runs and none of its own.
- Every result is the vendor's own, on its own benchmark, unreplicated. On ApprenticeBench, Opus 5.5 went from 88% at $12.29 per task with notes to 91% at $2.81 with an SWM. DeepSeek V4.1 Flash with the SWM reached 86% at $0.14.

## 2. Decisions so far

- **Not a vault rebuild.** A council (Fable, Opus, Fable; 2026-12-10) voted 3–0 against reshaping the wiki into an SWM. The post gives no method to copy. The wiki already plays the knowledge part, and page format alone has not moved bench scores (`design-ingest.md` §5).
- **A skill, not a vault feature** (user, 2026-12-11: "so, will it be a skill?", then "go ahead"). AGENTS.md sends procedures an agent runs on a trigger to skills. The vault keeps storing lessons as pages.
- **The pilot job is roblox-vfx**, the default the user accepted with "go ahead". roblox-ui and roblox-r6-animation follow only if the pilot pays.
- **Design doc first** (the user's pick on the question card, 2026-12-10).

## 3. What already exists

roblox-vfx and the game log it shares with roblox-ui and roblox-r6-animation (`osaskills/skills/structure-roblox-projects/references/game-log.md`) already run most of the loop. Paths below are in the osaskills repo.

| SWM part | Already there | Gap |
|---|---|---|
| Knowledge of the business | The game's VFX page holds Reference, Standing and Words lines. Verdicts are picks. A fault repeated across effects is asked once and becomes a Standing line or a rule (game-log.md, "After a verdict") | None in design. Recording from a game's session is still untested (`roblox-vfx/SKILL.md`, Tested paths) |
| Lessons from failures | Fix offer: a trap or a better step becomes a PR to the skill (game-log.md, "Fix offer"), for example `roblox-vfx/references/traps.md` | None |
| Map | Step 1 finds the setup, the player and its start rule, the effects folder and the reference for every effect. Only the Reference lines are kept | The rest is found again every time |
| Programmatic skills | Each effect is built by "a Lune script kept in your scratch folder" that reads the file back and asserts each emitter (`roblox-vfx/SKILL.md:23`). roblox-r6-animation has a hand-built `kit/` | The build script is thrown away. Nothing turns a layer built twice into a function |
| The loop's trigger | Step 4, "Look, show, record", runs at the end of every effect | None: the skill's own last step is the trigger, so no Stop hook is needed. The vault's Stop hook fires on every turn and can't tell a task's last turn (`design-self-maintaining.md` §2, Stop) |

So the pilot builds the two gaps, the **map** and the **kit**, and measures them.

## 4. Design

### 4.1 Map: a Setup block on the game's VFX page

Step 1 writes what it found into a `## Setup` block on the game's VFX page (game-log.md, Where), one line each:

```
## Setup
Project: default.project.json, effects sync to src/ReplicatedStorage/Effects
Player: src/shared/EffectPlayer.luau, reads EmitDelay, EmitCount; leaves Enabled alone
Filming: ror recording of the player (roblox-headless)
```

On the next effect, step 1 reads the block and checks each line is still true, for example that the file exists and the start rule reads the same attributes. It searches again only for a line that fails. Done when every line is confirmed or rewritten.

### 4.2 Kit: build scripts that grow from use

- **Keep the script.** On keep, the effect's build script is saved into the game's kit, not left in scratch. Where the kit lives is open (§6, Q1).
- **Promote on reuse.** When a new effect's plan table has a row whose layer the kit already builds (the same reference layer, such as the reference's `Flash`), the script calls that function. When a layer is built a second time by copying, it becomes a function in the kit with its parameters (parent, palette, timing). The bar is two uses, not more, because a function's read-back assert checks it at once.
- **Pre- and postconditions** are the read-back asserts the skill already requires, moved into each kit function. A function that fails its assert is fixed or dropped on the spot.
- **To the skill.** A function that holds no game's style, such as building an emitter from a plan-table row or a read-back helper, is offered to `roblox-vfx/kit/` through the existing Fix offer.

### 4.3 What stays the same

No new vault tool, no rules turned on, no Stop hook, no change to page formats beyond the Setup block. Verdicts stay as the skill asks for them today; the pilot adds no grading by the user.

## 5. Measuring

The vault's bench can't see this: "no arm may write files" (`bench/DESIGN.md:27`), and its arms run with skills off. The pilot needs a **sequence bench**:

- One scratch game with a reference effect, and an ordered list of effect requests: N to learn from, then N held out.
- Arm **off** is roblox-vfx as it is. Arm **on** adds the Setup block and the kit, carried from task to task.
- An optional third arm runs a cheaper model with the kit (the post's headline claim).
- **Pass** is automatic: the skill's own done-whens for read-back, filming and the value check, with each layer present as its plan row says. No user verdict.
- **Measured per task:** main calls, tokens, dollars, wall time, and first-try pass. Each held-out task runs k times for pass^k.
- **Built on** osaskills' eval tooling (`evals/_lib`). Whether it fits is unverified.
- **Stop rule:** if, over the N learning tasks, no kit function is called by a second effect, the job doesn't repeat enough and the pilot stops.

The target is fewer main calls per held-out effect with first-try pass not lower. Main-call count is what drives the vault's token cost (auto memory `efficiency-effort.md`, 2026-12-08).

## 6. Open questions for the user

1. **Where does a game's kit live?** In the game's project, in a folder Rojo doesn't sync (recommended: it is project code, and AGENTS.md sends project facts to the project), or in the vault.
2. **Bench spend.** The cap for paid runs, and whether to include the cheaper-model arm.
3. **Save the post as a source?** Adding it to `raw/refs/` with a source page gives the vault a citable copy. The page is client-rendered, so the copy is the browser text.
4. **The game for the bench.** A scratch Rojo project like the one the Tested paths used, or one of the user's games.

## 7. Build order, once answered

1. The sequence bench, measured on the arm-off skill first, so the baseline exists before any change.
2. The Setup block (§4.1).
3. The kit (§4.2).
4. Arm-on runs, then the decision whether roblox-ui and roblox-r6-animation get the same.

Each part is handed over uncommitted for review before the next starts.
