---
type: page
domain: roblox-dev
kind: source
topic: vfx-effects
summary: 'The user''s folder of open-source Roblox VFX files (places, models, animations, Forge projects) plus a few Blender files, videos and notes: which effects have pages, and a line for each other file.'
author: agent
source: raw/refs/vfx-open-source-refs
keywords: ['vfx-open-source-refs', 'open-source VFX files']
created: 2026-12-14
updated: 2026-12-14
---

## Agent's reading
Files the user collected from Roblox VFX creators who released their work: 150 files listed in the folder's `source.md`, most of them `.rbxl` places and `.rbxm` models. The catalog holds a row per effect part, animation and script of each Roblox file (`catalog/ref.jsonl`, ids `vfx-open-source-refs/<file>#n`). The pages below come from reading each file itself with Lune, read-only, which also gives script source, attachments, parts, lights and default values the rows leave out. Each file's best one or two effects get a page; every other file gets a line here.[^s1]

[^s1]: measured 2026-12-14 · folder listing and Lune read, read-only, of raw/refs/vfx-open-source-refs

## Effect pages from vfx-open-source-refs
- [[venti-burst]]: `Femboy_Burst.rbxm`, a wind ultimate of 25 emitters that stream for 5 s after a 1 s delay.
- [[double-fire-slash]]: `DoubleFireSlashVFXOSBy@Marcid.rbxl`, two crossing fire slashes and a dash, each layer one burst; Down is Up turned.
- [[fireball-skill]]: `Fireball_Skill.rbxl`, a falling fireball whose script runs the whole timeline on each client.[^s2]

[^s2]: measured 2026-12-14 · Lune read, read-only, of the three files named

## Packs and non-effect files in vfx-open-source-refs
- `Axel's VFX Pack V8.rbxm`: a texture library, not an effect. Two copies of a "PDS Particle Pack" (3,715 and 2,228 Decals laid out on Parts in folders Fogs, Shines, Sparkles&Debris, Shapes, Rings, Symbols, Beams, Nature, MISCELLANEOUS), 16 emitters (#22–#37) and a `VFX` folder of 200 MeshParts (shockwaves, spirals, shocks). Lune reads it only from a `C:/` path; the MSYS `/c/` form fails on the apostrophe.
- `Garou Vs Genos Moon Save.rbxm`: a Moon Animator save, 10,982 CFrameValues of keyframes for two rigs; no effects, and no catalog rows.
- `sandvisian_effect_viewport/`: a module that draws a Sandevistan-style afterimage trail through viewports, with a `read.me.txt` giving its `Create("Default" | "Tween")` settings (Lifetime, Color3, Frequency).
- `ViewportSenticle.txt`: one line, the GitHub URL of that module.[^s3]

[^s3]: measured 2026-12-14 · Lune read, read-only, and folder listing of raw/refs/vfx-open-source-refs

## Files Lune can't read in vfx-open-source-refs
- Blender files: `gun fight.blend`, `practice.blend`, `practice 2.blend`, `Sain animaterd.blend`, `swing slash.blend`, `maki/R6.blend`.
- Archives: `Meshes_&_Sequences.zip` (31 MB), `TextOSjax.zip` (86 MB).
- Videos: `VFX Academy： Improvement Workshop.webm`, `VFX Academy： Principles of Color.mkv`.
- `2 strange slashes.forgelib`: two Forge projects, "strange noised slash project" (#1) and "strange slash project" (#2). The file starts `FVB1` and its chunks start with the zstd magic bytes; nothing here decodes them.[^s4]

[^s4]: measured 2026-12-14 · folder listing and first bytes of the files, read-only, in raw/refs/vfx-open-source-refs

## Notes in vfx-open-source-refs
`game-vfx-principles.md` and `How 2 optimize vfx n stuff - b y zonito .md` are prose; they go through ingest's delta test against the existing VFX pages, not a page per effect.[^s5]

[^s5]: measured 2026-12-14 · folder listing of raw/refs/vfx-open-source-refs

## Rules
