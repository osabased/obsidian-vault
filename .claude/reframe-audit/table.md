# VFX merge plan audit (2026-12-14)

Plan: `2f3fab6:docs/design-reframe.md` §6. Re-run the checks with

```
node .claude/reframe-audit/facts-check.mjs <vault> --list     # source facts found on no page; exit 1 while any
node .claude/reframe-audit/structure-check.mjs <vault> --hash # the structural items below
node .claude/reframe-audit/selftest.mjs <vault>               # proves facts-check goes red on a dropped row / changed value
```

## What can't be checked

The notes folder is gone from disk, and the import (2026-12-05) copied everything but the notes into `raw/refs/vfx-notes`
(images, scripts, data, hash list; no markdown). The oldest surviving text of the notes is the wiki snapshot of 2026-12-08
(`.claude/backups/2026-12-08-pre-goal.tgz`, 116 of its 117 VFX pages have a same-slug page; `texture-library-2` was merged
into `texture-library`), taken after about 35 pages had been rewritten on 12-05/12-06. **Loss at import time can't be
measured.** "0 lost" below means: nothing in the 12-08 snapshot, the 37 whole-text dumps (`raw/refs/vfx-dump-*.md`, 12-09)
or the copied data files is missing from today's pages.

## Result of the fact check

| | before the fixes | after |
|---|---|---|
| sources compared (117 snapshot pages, 12 backup-only dumps, 37 dump rows, 15 data files) | 181 | 181 |
| facts on the same-slug page | 4,318 | 4,319 |
| facts held only by a raw dump the page cites | 25,855 | 25,855 |
| replaced by a documented correction (`exceptions.json`) | n/a | 5 |
| on no page | 6 | 0 |

Corrections (page is right, import was wrong or superseded): beam TextureSpeed range 0.6 to 0.4-5.993
(`animation-and-timing`, cites waterfall-recolor and beam-analysis); smoke growth 12% to about 19%
(`mode4-flamebody-textures-and-properties`, from `mode4_flamebody_properties.json`: 3.403/2.858); flat ground ring
`FacingCameraWorldUp` to `VelocityPerpendicular`, Speed 0.001 (`particle-systems`, `reference-vfx-and-settings`).

One real loss, fixed: the import's hot-frame limit "under 0.15 s" vs the page's "under 0.1 s". `animation-and-timing`
now records both and that neither is measured (appended; the page is shared with the anim-timing session).

## §6 item by item

| # | Plan item | Verdict | Evidence / deviation |
|---|---|---|---|
| A1 | Import the notes as pages | done | 428 pages in `roblox-dev` (6 VFX topics); 347 are catalog-distilled effect pages, not notes |
| A2 | Copy textures into `raw/refs/` | done, deviates | at `raw/refs/vfx-notes`, not `vfx-textures`; 30,054 files (plan: 29,265); hash-only bundle; every listed hash matches its file (`--hash`) |
| A3 | Pages `author: agent` | done | all 428 |
| 1 | Domain `vfx`, vault-only, topics from note folders | deviates | domain is `roblox-dev` (created 2026-12-05 08:42 for Roblox games and their effects); 12 note folders became 6 topics; no reason recorded. Open question |
| 2 | Pilot on `Particle Systems/`, 3 measurements | not recorded | no measurement of bundle/scan/lint/refresh on hash-only bundles, of `raw/changes/` rows for vault-folder writes, or of OneDrive hydration is in `docs/`; the bundle was made, so the outcome exists but not the numbers |
| 3 | Map notes to §2.6 kinds, frontmatter, links, labels | done, one deviation | kinds: concept 361, source 47, guide 7, topic 6, entity 7. `particle-systems` is `guide`; the plan called it a concept. One topic page per topic; wikilinks (all), embeds (273/273) resolve; page-level `unverified` footnote on all 66 concept, entity and guide pages created 2026-12-05 (the other 50 of that day's 116 are source and topic pages); "Measured" labels became `measured <date> · <how>` footnotes on 41 pages |
| 3a | `Practical Implementation Guides` has 12 how-to sections | ok | sections 1-12 present (3/4/5 share a heading) |
| 3b | `Blender to Roblox Workflow` steps 1-7 | ok | |
| 3c | `Beam Analysis`: 70 beams | ok | 2+32+36 |
| 3d | Source pages for studies with a URL | ok | 11 `source-*` pages in the VFX topics, all with `source:` except `source-tracking`, which isn't a source note |
| 3e | §2.6 "Markdown never goes into `raw/`" | contradicted | 37 `raw/refs/vfx-dump-*.md` whole-text dumps (12-09); every one has a body equal to its backup and is cited by its page. Open question |
| 4 | Copy textures, run `bundle.mjs` | done, deviates | see A2; old folder is gone, so "disk doubles" no longer applies |
| 5 | Lint clean; embeds show | done | `lint --fail-on error`: 0 errors; embeds resolve |
| T1 | Tooling: scratchpad script, no committed tool | holds | none committed |
| T2 | Cheap-model pass asks first | no evidence either way | |

## Fixes made (wiki pages, main checkout)

- `vfx-effects/animation-and-timing`: sentence on the 0.15 s vs 0.1 s hot-frame figures (appended, labelled unverified).
- `vfx-effects/reference-vfx-and-settings`: the "every number here is Measured" line now carries the page's existing
  `[^m2]` footnote (measured 2026-11-12, one execute_luau dump).

## Not changed

- Two pages (`vfx-inventory`, `trails-and-streaks-plugin-textures-2`) have CRLF line endings; harmless.
- `reference-file-ages` has no age block (`age.mjs --check` lists it); it isn't from the notes and another session owns it.
