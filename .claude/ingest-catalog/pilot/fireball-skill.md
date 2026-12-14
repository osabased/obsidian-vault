---
type: page
domain: roblox-dev
kind: concept
topic: vfx-effects
summary: 'Fireball_Skill.rbxl: key X drops a 25-stud neon fireball from above the caster 120 studs ahead; script timeline, remote replication to every client, impact rings, camera shake, a 0.06 s colour-correction impact frame, rocks'
author: agent
keywords: ['Fireball_Skill', 'falling fireball impact']
created: 2026-12-14
updated: 2026-12-14
---
# Fireball skill

<!-- tldr:start -->
> [!tldr] TL;DR
> - Seconds from `FireSkill:Play`. A layer with an `EmitCount` emits once; the rest stream.
> - From 1.65 s, at the floor a 30-stud raycast down from the ball hits, else the ball plus (0, 5.5, 0).
> - `StarterPlayerScripts/Client` (#7) maps key `X` (`FireSkill.Keybind`) to `Remotes.Server:FireServer("FireSkill", {Character =...
> - `Play` clears `workspace.Effects`, clones `Ball`, emits `Ball.Start`, waits 1 s, emits `Ball.Shoot`, tweens the ball Linear...
>
> Cost: TL;DR ~150 tok · whole page ~1.6k tok. Read more: ## Fireball skill plan: charge and launch · ## Fireball skill plan: impact
<!-- tldr:end -->

An open-source place, `made` 2024-05-16 in its rows, no creator named. The effect lives in the ModuleScript `ReplicatedStorage/Modules/Effects/FireSkill` (#11): its children `Ball` (Neon ball, 25 studs, `#ff7f54`), `Explosion` (Neon ball, 85 studs), `Ring` (Neon MeshPart) and `Crack` (a 235-stud invisible plate with 3 Decals). Helpers sit in `Modules/EffectUtil` (#8) and `Modules/Utility` (RockModule, CameraShake and others). Row ids (#n) are this file's rows in `catalog/ref.jsonl`. Related: [[animation-and-timing]].[^f1]

[^f1]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

Every emitter, beam and trail of Fireball skill, with its settings: [[fireball-skill-layers]].

## Fireball skill plan: charge and launch

Seconds from `FireSkill:Play`. A layer with an `EmitCount` emits once; the rest stream.[^f2]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| appear | 0 | to 1.65 | `Ball` part, 35 studs above the caster | the fireball | Neon, `#ff7f54`, Shape Ball, Size 25 | none |
| appear | 0 | ≤0.6 | `Ball/Start`: Flash #42 (5), Shockwave/1/3 #44 #43 #39 (6, 3, 3), Fire, Fire2 #41 #40 (15, 15) | burst | Flash Size 109 → 0, Life 0.075–0.18; Shockwave Size 0 → 49, `#ff3a20` and `#b520ff`; Fire Speed 65–122 | 15292526242, 15314587909, 15314376121, 15314545396 |
| hold | 0 | to 1.65 | `Ball/Sphere` #55–#59, `Ball/Attachment` #60–#63 | core | Sphere flipbooks Size 18–22, ZOffset 21.87; Lightning `#7627ff` Size 15 → 30, 4×4 at 30–60 fps; Fire Rate 35–60, Speed 57 | 15314450862, 15314414314, 15315853382 |
| launch | 1 | 0.05–0.6 | `Ball/Shoot` ×7 #47–#53 | launch burst | as Start, larger: Flash 135 → 0, Shockwave 0 → 75 / 95, Fire Speed 80–150 | as Start, 15315925771 |
| flight | 1 | 0.65 | `Ball/Wind` #45 #46 turned on; Trail #54 from A0 to A1 (±11.5) | wind wake, streak | Wind Rate 26.5, Size 7 → 35; Trail Life 0.485 | 15314650876, 15315802187 |
| launch ring | 1 | 0.2 | `Ring` clone, tilted 70° | ring at the ball | Size 40 × 15 × 40 → 70 × 0 × 70, Quad Out | mesh 6688106498, Neon `#a9a9ac` |

[^f2]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill plan: impact

From 1.65 s, at the floor a 30-stud raycast down from the ball hits, else the ball plus (0, 5.5, 0). Explosion emitters stream.[^f3]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| blast | 1.65 | until the next cast | `Explosion` part and its 13 emitters #64–#76 | fireball body | Neon ball 85 studs; Fire2 Rate 90, Speed 300–380; Shockwave Size 0 → 155; ShockwaveGround1 0 → 200; Crescents 0 → 125 | 15314545396, 15314587909, 15314730915, 15314650876 |
| impact ring | 1.65 | 0.225 | `Ring` clone | flat blast ring | 50 × 90 × 50 → 125 × 0 × 125, Quad Out | mesh |
| impact frame | 1.65 | 0.06 | `ColorCorrectionEffect` in Lighting | flash | Saturation −1, Contrast −3 for 0.04 s, then Contrast 3 for 0.02 s | none |
| shake | 1.65 | until stopped | `CameraShaker:ShakeSustain('Fireball')` | weight | magnitude 4, roughness 7, fade in 0, fade out 1.5 | none |
| crack | 1.65 | 1.35 | `Crack` decals, random yaw | scorch | top decal `#fffa00` tweened to black over 1.35 s | 15316082944, 15314637838, 15314634297 |
| rocks | 1.65 | 15 | RockModule, 20 rocks, radius 95 | debris ring | Slate parts coloured from the ground | none |
| pulse rings | 1.65 | every 0.265 | `Ring` clone, 30 studs up | repeating slam | 60 × 42.5 × 60 → 105 × 0 × 105, moving down 30, over 0.275 | mesh |

[^f3]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## How the Fireball skill fires

- `StarterPlayerScripts/Client` (#7) maps key `X` (`FireSkill.Keybind`) to `Remotes.Server:FireServer("FireSkill", {Character = …})`. `ServerScriptService/Server` (#2) has no `Main` module of that name, so it calls `Replicator:FireAllClients` with the same arguments, and `ReplicatedFirst/Replicator` (#1) on every client calls `FireSkill:Play`. The effect runs on each client; the server only relays.[^f4]
- `Play` clears `workspace.Effects`, clones `Ball`, emits `Ball.Start`, waits 1 s, emits `Ball.Shoot`, tweens the ball Linear over 0.65 s to 120 studs ahead and 7 below the caster's root, then spawns the impact.[^f4]
- `EffectUtil:Emit` emits each emitter's `EmitCount` attribute, or 5 when it has none. `Explosion.Emit` has no emitters, so the impact's look comes from the Explosion emitters streaming while it exists.[^f4]
- `Library:ToggleParticle(Ball)` passes no `isEnabled`, so it sets `Enabled` to nil; whether Roblox throws there, skipping the rocks and pulse rings after it, is a guess no run has tested.[^f4]
- The shake is started with `ShakeSustain` and FireSkill never calls `StopSustained`, so by my reading of the bundled CameraShaker it does not stop; a copy should use `ShakeOnce` or stop it.[^f4]
- Nothing destroys `Explosion`, so the pulse-ring loop runs until the next cast clears `workspace.Effects`.[^f4]

[^f4]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Why the Fireball skill looks this way

- Solid Neon balls give the fireball and blast a body that particles alone would not; the Sphere flipbooks sit at ZOffset 21.87 on the Ball and 56 on the Explosion so they draw in front of those balls (my reading).[^f5]
- Each burst pairs a short Flash (0.075–0.2 s) with Shockwaves (0.05–0.25 s) and slower Fire (0.35–0.75 s): flash for the hit, fire for the body.[^f5]
- One orange family (`#ff672b` → `#ff4719`) with purple accents (`#b520ff` shockwave, `#7627ff` lightning) (my reading: the purple keeps the orange from reading flat).[^f5]
- The 0.06 s colour-correction flash and the Fireball camera shake sell the impact beyond the particles.[^f5]

[^f5]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl
