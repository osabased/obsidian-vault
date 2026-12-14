---
type: page
domain: roblox-dev
kind: concept
topic: vfx-effects
summary: 'Venti Burst (Femboy_Burst.rbxm): a cyan wind burst on a spinning 60-stud disc; stacked faint glows, flat wind rings, leaves flung off a disc rim, a dark centre on top'
author: agent
keywords: ['Venti Burst', 'Femboy_Burst', 'wind ultimate burst']
created: 2026-12-14
updated: 2026-12-14
---
# Venti Burst

<!-- tldr:start -->
> [!tldr] TL;DR
> - All on Attachment `0`, at the disc centre, Speed 0, colour `#6affff` unless named, Lifetime 0.2, LightEmission 1...
> - On Attachment `0`, Speed under 0.2 (particles stay where born), Spread 15 on the rings.
> - On Attachment `0`, Speed under 0.01. `Perp` is `VelocityPerpendicular`.
> - On the Part itself. The four debris layers share Shape Disc, InAndOut, ShapePartial 0.4, Speed 20–113.3, Drag 8, RotSpeed...
>
> Cost: TL;DR ~140 tok · whole page ~1.7k tok. Read more: ## Venti Burst plan: glow core · ## Venti Burst plan: wind rings
<!-- tldr:end -->

One invisible anchored Part, `Venti Burst`, 60 × 6 × 60 studs, holds the whole effect: 5 emitters and a PointLight on the part, 20 emitters on its centre Attachment `0`, and a Script that spins the part.[^v1] No creator is named in the file. Row ids below (#n) are this file's rows in `catalog/ref.jsonl`. Other wind effects: [[mint-whirlwind-cast]], [[tornado-breakdown]].

Every emitter, beam and trail of Venti Burst, with its settings: [[venti-burst-layers]].

## Venti Burst plan: glow core

All on Attachment `0`, at the disc centre, Speed 0, colour `#6affff` unless named, Lifetime 0.2, LightEmission 1, `FacingCamera` but GlowHori (`VelocityPerpendicular`).[^v1]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| glow stack | 1 s | 5 s | Glow1 #26, Glow2 #25, Glow3 #22, GlowHori #10 | soft bloom | Size 54, 54, 28.7, 70.4; Rate 61, 30, 30, 30; Transparency 1 → 0.95–0.98 at 0.1 → 1 | 13712004045 |
| flares | 1 s | 5 s | Flare1 #12, Flare2 #11 | hot centre | Size 54.8 → 0 and 35.4; Rate 100 and 43; Flare1 Squash −0.5 | 13711999895, 15251651879 |
| dark core | 1 s | 5 s | Center Hole #24 | contrast | `#141e19`, Size 10.3 → 0, Transparency 1 → 0 at 0.54, ZOffset 6, TimeScale 0.55, LockedToPart | 13712004045 |
| charge | 1 s | 5 s | Charge #19 | dark swirl | `#000000`, Size 15, Transparency 1 → 0, Life 0.25–0.75, 4×4 flipbook | 15964014208 |

Each glow layer alone is near invisible (Transparency never below 0.95); the look comes from four of them stacked at 30–61 a second.[^v1]

[^v1]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst plan: wind rings

On Attachment `0`, Speed under 0.2 (particles stay where born), Spread 15 on the rings. `Perp` is `VelocityPerpendicular` (lies flat, faces up), `Cam` is `FacingCamera`.[^v2]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| wind rings | 1 s | 5 s | Burst #23, Burst1 #18 (Perp) | expanding rings | `#7effd0`, Size 0 → 71.9, Life 0.25–0.75, Transparency 0.59 → 1, Rate 8 | 10269759573, 14855970112 |
| wind rings | 1 s | 5 s | BurstWind2 #16 (Perp), Ripple #14 (Cam) | expanding rings | `#c9ffef` and `#69ffcd`, Size 0 → 71.9 and 0 → 54, Transparency 0.73 and 0.75 → 1, Rate 17 and 8, BurstWind2 RotSpeed ±500 | 12506449597 (both) |
| wind flipbooks | 1 s | 5 s | BurstWind1 #17, Wind FLip #13 (Perp), Rippleflip #15 (Cam) | swirl frames | `#c9ffef`, `#b3fff2`, `#6effca`; Size 107.8 ± 27, 50.7 ± 6.3, 0 → 10.7; Life 0.25–0.75 (Rippleflip 0.25–0.5); 4×4 OneShot | 14550142746, 15710960745, 14762708319 |

[^v2]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst plan: slashes and streaks

On Attachment `0`, Speed under 0.01. `Perp` is `VelocityPerpendicular`.[^v6]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| slashes | 1 s | 5 s | Thin Slash #20, Slash #21 (Perp) | sharp cuts | `#8bdaff` and `#b0fbff`; Size 21.3 and 0 → 18.8; Life 0.1–0.3 and 0.5–0.75; Rate 20 and 8 | 13553050928, 15818633599 |
| streaks | at once | while enabled | Glow Line #7, Chomatic effect #9, Flare3 #8 | spin lines, colour fringe | `#86ffdd`, `#c1ffe7`, `#8fffc1`; Glow Line `VelocityParallel`, Size 0 → 30.5, RotSpeed ±200; Chomatic 8×8 at 20–30 fps, Life 1; Flare3 Size 28.1, Life 0.8–0.9 | 15292281271, 12602224662, 14128174572 |

The three streak layers carry no timing attributes, unlike the other 22 emitters.[^v6]

[^v6]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst plan: debris, smoke and light

On the Part itself. The four debris layers share Shape Disc, InAndOut, ShapePartial 0.4, Speed 20–113.3, Drag 8, RotSpeed ±300, LockedToPart.[^v3]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| debris | 1 s | 5 s | Spec #1, Feather #2, Leave #5, Debri #6 | leaves thrown off the disc rim | Rate 50, 23, 11, 8; Size 2.7 → 0 or 0 → 2.7; `#93ffe9`, Debri `#45615c` | 15887200134, 16711509217, 13802408466, 17489457260 |
| smoke | 1 s | 5 s | Smoke #3 | haze | Sphere shape, Size 22 ± 8.8, Transparency 1 → 0.67 → 1, `#53ffdd`, LightEmission 1, 4×4 loop at 5–15 fps | 13712007292 |
| light | always | always | PointLight on the part | cyan spill | `#8bd3ff`, Range 54, Brightness 1 | none |

Drag 8 on fast debris (20–113.3 studs a second) slows it hard soon after it leaves the rim (my reading of the values).[^v3]

[^v3]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## How Venti Burst fires

- The file has no player. 22 emitters carry `EmitDelay 1` and `EmitDuration 5` and no `EmitCount`. Read by a Forge-style player ([[animation-and-timing]]), that is: wait 1 s, turn the emitter on, turn it off 5 s later; a game without one sets `Enabled` on that schedule itself. Without a player, every emitter is `Enabled` and streams at once.[^v4]
- `Spin Script` (#4) turns the part by `CFrame.Angles(0, 0.05, 0)` on every `task.wait()`: about 3 radians a second at 60 Hz, and slower at a lower frame rate.[^v4]
- The spin moves Attachment `0` with the part; only `LockedToPart` layers (the four debris layers, Smoke, Charge, Center Hole, Glow Line) carry their live particles round with it, so those swirl while the rest stay where they were born.[^v4]

[^v4]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Why Venti Burst looks this way

- One hue family, cyan to mint (`#6affff`, `#93ffe9`, `#86ffdd`), with one dark layer (`#141e19`, ZOffset 6) drawn over the glows: the dark centre is what keeps 70-stud additive glows from washing out to white (my reading).[^v5]
- Big shapes are flat (`VelocityPerpendicular`) and the small ones face the camera, so the burst reads as a disc from above and as layered rings from the side (my reading).[^v5]
- Short-lived layers (0.1–0.3 s slashes, 0.2 s glows) at high rates flicker; the 0.25–0.75 s rings and 0.5–1 s debris give the motion.[^v5]

[^v5]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm
