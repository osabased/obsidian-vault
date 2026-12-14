# Worker brief: VFX reference files to vault pages

You turn a few of the user's Roblox reference files into staged vault pages. Each page tells a later agent how one effect is built, how it fires over time, and why it looks the way it does, so that agent can rebuild it in Studio from the page alone. You work alone. Nobody will answer questions, so take the reading the files best support and list your assumptions in your report.

## Your inputs

The person launching you fills these in:

- **FILES**: the files of `PLAN` (below) you handle: one to three, since one script-heavy effect took a worker about 150k tokens in the test run.
- **STAGING**: an empty folder where your pages go.
- **SCRATCH**: an empty folder for your own work files.
- **DATE**: today's date (YYYY-MM-DD).
- **PROBE**: yes or no, whether you run the build probe (one worker per batch runs it).

## Paths

- `VAULT` = `C:/Users/Lowle/vaults/vault`. Read-only. You read three things in it:
  - the files under `raw/refs/vfx-open-source-refs/`;
  - `catalog/ref.jsonl`;
  - the existing pages under `wiki/roblox-dev/`.
- `KIT` = the folder that holds this brief:
  - `KIT/tools/` holds the scripts;
  - `KIT/data/plan.tsv` is `PLAN`;
  - `KIT/pilot/` holds finished example pages.
- Write file paths in the `C:/...` form. `/c/...` breaks on names that contain an apostrophe.

## What stays in bounds

- **Write only in STAGING and SCRATCH.** The vault, KIT and every other folder are read-only for you.
- **Use plain file tools and the commands below.** The vault plugin's MCP tools (`log`, `propose`, `pick`, `keep`, `domain`, `autonomy`) write to the real vault, so they are out of scope for this job.
- **Use only the vault scripts named below.** Run the vault's own `tools/*.mjs` only where a step says to.
- **Read only the vault folders named above.** The scratch vault copies under the temp folder are another run's work.

## The rows of PLAN that are yours

`PLAN` columns are: batch, file, rows_class, file_class, action, effects, unique, scripts, weight, picks. Your rows are the ones whose file is in FILES.

- **`action` = `pages`**: write the pages for each pick. A pick reads `<group> (<n>u) -> <slug>`, where `group` is the first path segment that holds the effect.
  - The picks are a proposal. Confirm each one in the file's tree, which you read in step 1.
  - Replace a pick that isn't an effect (an archive copy, a rig, a map) with the file's next best effect. Keep its slug, or add `-2` to it.
  - A file gets at most two effect pages. Each other effect in it gets a line on the source page.
- **`action` = `check`**: the file has no emitters but has scripts with mesh parts, Highlights or post effects, or is an animation file with effects. Read it as in step 1; its container is the folder or model the driving script sits in, or `""` for a file with no such folder. If a script drives a visible effect (tweened meshes, a Highlight flash, colour correction), give it a page with the slug `<file base name>`, its plan table holding the meshes and tweens. Otherwise it gets a source line.
- **`action` = `source line`**: the file gets one line in `STAGING/source-lines.md`.

## Commands

```
lune run KIT/tools/dump.luau "<VAULT>/raw/refs/vfx-open-source-refs/<file>" tree 3   # the instance tree, classes per container
lune run KIT/tools/dump.luau "<...file>" src "<path prefix>"                        # every script's Source under the prefix ("" for all)
node KIT/tools/sheet.mjs <VAULT> "<file>" "<path prefix>" --page > SCRATCH/<slug>.page   # one line per layer, part, decal, light and sound, with row ids
node KIT/tools/layers.mjs SCRATCH/<slug>.page "<Effect name>" <initials>l "<file>" DATE > SCRATCH/<slug>.layers.md   # <initials>l: the slug's initials then a literal l, e.g. lsl for lightning-strike; the generated footnotes take it, so your own labels (<initials><n>) never collide
python KIT/tools/insert-layers.py STAGING/<slug>.md SCRATCH/<slug>.layers.md "## How <Effect name> fires"
python KIT/tools/split-layers.py STAGING/<slug>.md "<Effect name>" "<file>" DATE     # moves the layer sections to STAGING/<slug>-layers.md
node KIT/tools/sections.mjs STAGING/<slug>.md                                        # section sizes
node KIT/tools/checkids.mjs <VAULT> STAGING/<slug>.md STAGING/<slug>-layers.md       # every asset id on the page is in the cited file
node KIT/tools/coverage.mjs <VAULT> vfx-open-source-refs STAGING                     # which effect rows your pages cite
node KIT/tools/keywords.mjs <VAULT> STAGING                                          # keywords that would take prompts from existing pages
```

- `<file>` is the path under `raw/refs/vfx-open-source-refs/`, as `PLAN` writes it.
- A path prefix is the instance path from the top, `/`-separated, as the tree prints it. An `.rbxl` path starts with its service, for example `Workspace/Up` or `ReplicatedStorage/Modules/Effects/FireSkill`.
- An `.rbxm` path starts at its root model.
- A container that holds several variants beside dummy rigs (a model with a Humanoid): run `sheet.mjs` once per variant's prefix and leave the rigs out.
- `sheet.mjs` lists emitters, beams, trails, parts, decals, lights and sounds. Take a BillboardGui, an ImageLabel or anything else it leaves out from `dump`.

## Steps, for each of your files in turn

Finish a file's pages and checks before you open the next file.

**1. Read the file's shape.**
- Run `tree 3` and `src ""` with their output to `SCRATCH/<file slug>.tree` and `SCRATCH/<file slug>.src`; a file can hold over 100 scripts. Search the `.src` file for the pick's container name and the names of its parts, and read those scripts and the modules they require: what triggers it, what they clone, tween, emit or wait on, and in what order. Note the creator if the file, a script comment or the folder name gives one.
- Done when you can name each pick's container path and the script lines that fire it.

**2. Generate its values.**
- Run `sheet.mjs --page` for each pick's container, and read the output.
- Every value on your page comes from this output, from the script Source, or from `dump`. You paste values; you never retype them from memory.
- Done when the `.page` file has lines for the pick's layers.

**3. Write the plan page `STAGING/<slug>.md`.** Copy the shape of `KIT/pilot/venti-burst.md`, without its `tldr` block, which the vault's build adds.
- **Frontmatter.** Use `type: page`, `domain: roblox-dev`, `kind: concept`, `topic: vfx-effects`, `author: agent` and `created`/`updated` DATE.
  - `summary` is one line: the effect, the file, and what you see.
  - `keywords` is the effect's own name, the file's base name, and one short kind phrase (`fire slash`, `wind ultimate burst`). The prompt hook matches each as a whole phrase in the user's prompt, so none may be one plain word (`lightning`, `Healing`), which would match every prompt that uses it, and none may sit inside an existing page's keyword: `keywords.mjs` fails both.
- **Intro.** What holds the effect (parts, attachments, scripts) and who made it.
  - Say "Row ids below (#n) are this file's rows in `catalog/ref.jsonl`."
  - Then add the line `Every emitter, beam and trail of <Effect>, with its settings: [[<slug>-layers]].` (`split-layers.py` adds it if you leave it out).
  - Link related existing pages under `wiki/roblox-dev/vfx-effects/` by `[[slug]]`. Search their text for the effect's name and the file's name first.
- **`## <Effect> plan: <beat group>` sections.**
  - Each section is one table: `| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |`, with one row per layer or layer group.
    - `Starts` and `Lasts` are seconds from the trigger, taken from the scripts and the `EmitDelay`/`EmitDuration` attributes. With no `EmitDuration`, a burst lasts its Lifetime's upper bound, an emitter left Enabled lasts `while enabled` until a script turns it off, and a loop's layer starts `every <n> s`. A module call that emits a whole container (`EmitAll(part)`) times every emitter in it; when the module isn't in the file, say what it most likely does and mark it `(guess)`.
    - `Value` holds what a builder needs: Size, colour, Transparency, Lifetime, Rate or EmitCount, Speed, Orientation, LightEmission.
    - `Texture` holds the texture or mesh id.
    - Name each layer with its row id (`Flash #42`). A part or decal has no row id: name it by its path.
  - Put mesh parts, decals, tweens, camera shake, colour correction and sounds in the plan too. Give their mesh id, colour, material, size and tween.
- **`## How <Effect> fires`.** Bullets for:
  - the trigger;
  - client/server split and replication;
  - the order of steps with times;
  - cleanup (what is destroyed when, and what never stops).
- **`## Why <Effect> looks this way`.** Two to four bullets on the choices that make the look: palette, a dark layer over glows, flat vs camera-facing, short vs long lifetimes. Mark each as `(my reading)`.
- **Rules for every section:**
  - Write the full property names: LightEmission, ZOffset, LockedToPart.
  - A heading names the effect.
  - The section stays under 1,500 characters, footnote included.
  - The section ends with exactly one footnote. Give each section its own label: `[^<initials><n>]: measured DATE · Lune read, read-only, of raw/refs/vfx-open-source-refs/<file>`.
- **Guesses.**
  - A time you inferred rather than read gets `(guess)`.
  - A `<Prop>_Curve` attribute holds 12 float32 values; reading it as bezier handles is a guess, so say so.
- **Done when** the page has an intro, one or more plan sections, How and Why.

**4. Generate the layers page.** Run `layers.mjs`, `insert-layers.py`, then `split-layers.py`. Done when `STAGING/<slug>-layers.md` exists and the plan page links it.

**5. Check.** Run `sections.mjs`, `checkids.mjs` and `coverage.mjs`. Fix the page and rerun until all of these hold:
- `checkids` exits 0.
- Every plan-page section is ≤ 1,500 characters. Generated layer sections may reach 1,600.
- `sections.mjs` prints no `MISSING` or `UNUSED` line: every footnote cited has its line, the intro's included, and every footnote line is cited.
- `coverage` lists the file with most of its pick's unique settings covered.

## After every file

**Source lines.** Write one line in `STAGING/source-lines.md` for:
- each `source line` file;
- each effect you didn't give a page.

Format: `` - `<file>`: <what it is: class, what the tree holds, creator if named>. `` Add a footnote labelled `[^<file slug>-s<n>]` (unique across workers) with the same measured label. `<file slug>` is the file's base name without its extension, lower-cased, each run of other characters than a-z and 0-9 made one `-`: `Healing_VFX.rbxm` gives `healing-vfx`.

**One build probe, when PROBE is yes.** For your largest page, spawn one subagent:
- model `sonnet`, type `general-purpose`, default effort.
- Give it this prompt, with your two page paths filled in:

> Use the Read tool on `<STAGING/slug.md>` and `<STAGING/slug-layers.md>` and no other tool or file. From the pages alone, write the build plan you'd follow to recreate the effect in Roblox Studio, as one table: Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture or mesh id. Mark guessed cells (guess). Then list GAPS (every empty or guessed cell and what was missing), CONFUSIONS, and a one-line verdict. Under 900 words.

- For each gap, check the file. Where the file answers it, add the value to your page.

## Your report

Keep it under 500 words:

1. **Pages.** The pages you wrote: slug, effect, file, section sizes (largest), and the `checkids` and `coverage` numbers.
2. **Picks you changed**, and why.
3. **Probe.** The page you probed, its gaps, and which gaps you fixed.
4. **Existing pages.** Any existing vault page that says something different from the file: page, line, what the file shows.
5. **Unread files.** What Lune couldn't read or you couldn't place.
6. **Assumptions and open questions.**
7. **Tokens.** Your rough token count per effect page.

## For the launcher, not the worker

- **Runs.** `PLAN` has 8 batches of similar weight. Run each batch as workers of one to three of its files, the heaviest file alone, with PROBE yes for one worker per batch. Each worker gets its own STAGING and SCRATCH.
- **Merge, once all of a batch's workers report:**
  1. Copy the batch's staged pages into a scratch vault copy (raw/ hard-linked).
  2. Add their source lines to `source-vfx-open-source-refs.md`.
  3. Run `claims.mjs`, `build.mjs`, `lint.mjs` and `findable.mjs` (two or three prompts per plan page, in the user's words; a layers page is reached through its plan page's link, so it gets none) there, and fix what fails.
  4. Copy the pages into the real vault only with the user's go-ahead.
