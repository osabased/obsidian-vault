---
type: page
domain: roblox-dev
kind: concept
topic: vfx-effects
summary: 'Every emitter, beam and trail of Venti Burst in Femboy_Burst.rbxm, a table per container with the settings read from the file; the build plan is on [[venti-burst]].'
author: agent
keywords: ['Venti Burst layers']
created: 2026-12-14
updated: 2026-12-14
---
# Venti Burst layers

<!-- tldr:start -->
> [!tldr] TL;DR
> - Layers and parts under `Venti Burst`, with the settings that differ from a new instance's (Pos is the part's place in the...
> - Layers and parts under `Venti Burst/0`, with the settings that differ from a new instance's (Pos is the part's place in the...
> - Layers and parts under `(top)`, with the settings that differ from a new instance's (Pos is the part's place in the file, or...
>
> Cost: TL;DR ~140 tok · whole page ~3.3k tok. Read more: ## Venti Burst layers: Venti Burst/0 (1 of 7) · ## Venti Burst layers: Venti Burst/0 (4 of 7)
<!-- tldr:end -->

The settings sheet behind [[venti-burst]]: each table lists the layers under one container of `Femboy_Burst.rbxm`, one row per distinct layer, with identical copies folded into ×n.

## Venti Burst layers: Venti Burst (1 of 3)

Layers and parts under `Venti Burst`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl1]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Spec | #1 | Enabled true, Rate 50, Life 0.5-1, Speed 20-113.3 Top, Spread 360, Size 2.667→0, Transp 0, Color #93ffe9, LightEmission 0, Brightness 8, LightInfluence 0, Orientation FacingCamera, Rot ±360, RotSpeed ±300, Drag 8, Shape Disc/Volume/InAndOut/0.4, Flipbook Grid2x2/Loop/0fps, LockedToPart true; EmitDelay 1, EmitDuration 5 | 15887200134 |
| Feather | #2 | Enabled true, Rate 23, Life 0.5-1, Speed 20-113.3 Top, Spread 360, Size 0→2.667@1→2.667, Transp 0, Color #93ffe9, LightEmission 0, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, RotSpeed ±300, Drag 8, Shape Disc/Volume/InAndOut/0.4, Flipbook Grid4x4/OneShot, LockedToPart true; EmitDelay 1, EmitDuration 5 | 16711509217 |

[^vl1]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst (2 of 3)

Layers and parts under `Venti Burst`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl2]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Smoke | #3 | Enabled true, Rate 15, Life 0.5-1, Speed 0-2.202 Top, Spread 360, Size 22.02±8.806, Transp 1→0.6687@0.1155→1, Color #53ffdd, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360, RotSpeed ±10, Drag 5, Shape Sphere/Volume/Outward/1, Flipbook Grid4x4/Loop/5-15fps, ZOffset 0.5, LockedToPart true; EmitDelay 1, EmitDuration 5 | 13712007292 |
| PointLight (PointLight) |  | Enabled true, Color #8bd3ff, Brightness 1, Range 54 |  |
| Leave | #5 | Enabled true, Rate 11, Life 0.5-1, Speed 20-113.3 Top, Spread 360, Size 2→0@1→0, Transp 0, Color #93ffe9→#8ff9e3→#24544a, LightEmission 0, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, RotSpeed ±300, Drag 8, Shape Disc/Volume/InAndOut/0.4, Flipbook Grid4x4/OneShot, LockedToPart true; EmitDelay 1, EmitDuration 5 | 13802408466 |

[^vl2]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst (3 of 3)

Layers and parts under `Venti Burst`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl3]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Debri | #6 | Enabled true, Rate 8, Life 0.5-1, Speed 20-113.3 Top, Spread 360, Size 0→2.667@1→2.667, Transp 0, Color #45615c, LightEmission 0, Brightness 5, LightInfluence 0.5, Orientation FacingCamera, Rot ±360, RotSpeed ±300, Drag 8, Shape Disc/Volume/InAndOut/0.4, Flipbook Grid4x4/OneShot, LockedToPart true; EmitDelay 1, EmitDuration 5 | 17489457260 |

[^vl3]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst/0 (1 of 7)

Layers and parts under `Venti Burst/0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl4]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Glow Line | #7 | Enabled true, Rate 11, Life 0.5-1, Speed still, Spread 360, Size 0→30.53@1→30.53, Transp 0→1, Color #86ffdd, LightEmission 1, Brightness 1, LightInfluence 0, Orientation VelocityParallel, RotSpeed ±200, LockedToPart true | 15292281271 |
| Flare3 | #8 | Enabled true, Rate 20, Life 0.8-0.9, Speed still, Size 28.1±2.81, Transp 1→0.8688@0.1033→1, Color #8fffc1, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot -30, ZOffset 5 | 14128174572 |
| Chomatic effect | #9 | Enabled true, Rate 4, Life 1, Speed still, Size 0→30.38@1→30.38, Transp 0→1, Color #c1ffe7, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360, Flipbook Grid8x8/Loop/20-30fps | 12602224662 |
| GlowHori | #10 | Enabled true, Rate 30, Life 0.2, Speed still, Size 70.44±4.403, Transp 1→0.95@0.102→1, Color #6affff, LightEmission 1, Brightness 1, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360; EmitDelay 1, EmitDuration 5 | 13712004045 |

[^vl4]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst/0 (2 of 7)

Layers and parts under `Venti Burst/0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl5]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Flare2 | #11 | Enabled true, Rate 43, Life 0.2, Speed still, Size 35.43±2.214, Transp 1→0.9812@0.09653→1, Color #6affff, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, ZOffset 5; EmitDelay 1, EmitDuration 5 | 15251651879 |
| Flare1 | #12 | Enabled true, Rate 100, Life 0.2, Speed still, Size 54.79→0, Transp 1→0.9@0.09621→1, Color #6affff, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, Squash -0.5; EmitDelay 1, EmitDuration 5 | 13711999895 |
| Wind FLip | #13 | Enabled true, Rate 11, Life 0.25-0.75, Speed still, Spread 360, Size 50.66±6.332, Transp 1→0.9125@0.03805→1, Color #b3fff2, LightEmission 0, Brightness 1, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Flipbook Grid4x4/OneShot; EmitDelay 1, EmitDuration 5 | 15710960745 |

[^vl5]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst/0 (3 of 7)

Layers and parts under `Venti Burst/0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl6]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Ripple | #14 | Enabled true, Rate 8, Life 0.25-0.75, Speed 0.1153 Top, Spread 15, Size 0→54, Transp 0.75→1, Color #69ffcd, LightEmission 0, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360; EmitDelay 1, EmitDuration 5 | 12506449597 |
| Rippleflip | #15 | Enabled true, Rate 5, Life 0.25-0.5, Speed still, Size 0→10.67, Transp 0, Color #6effca, LightEmission 0, Brightness 8, LightInfluence 0, Orientation FacingCamera, Rot ±360, Flipbook Grid4x4/OneShot; EmitDelay 1, EmitDuration 5 | 14762708319 |
| BurstWind2 | #16 | Enabled true, Rate 17, Life 0.25-0.75, Speed 0.1535 Top, Spread 15, Size 0→71.87, Transp 0.725→1, Color #c9ffef, LightEmission 0, Brightness 1, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, RotSpeed ±500; EmitDelay 1, EmitDuration 5 | 12506449597 |

[^vl6]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst/0 (4 of 7)

Layers and parts under `Venti Burst/0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl7]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| BurstWind1 | #17 | Enabled true, Rate 8, Life 0.25-0.75, Speed still, Spread 15, Size 107.8±26.95, Transp 0.9563→1, Color #c9ffef, LightEmission 0, Brightness 1, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Flipbook Grid4x4/OneShot; EmitDelay 1, EmitDuration 5 | 14550142746 |
| Burst1 | #18 | Enabled true, Rate 8, Life 0.25-0.75, Speed still, Spread 15, Size 0→71.87, Transp 0.5938→1, Color #7effd0, LightEmission 0, Brightness 1, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360; EmitDelay 1, EmitDuration 5 | 14855970112 |
| Charge | #19 | Enabled true, Rate 11, Life 0.25-0.75, Speed still, Spread 360, Size 15.01±1.876, Transp 1→0, Color #000000, LightEmission 0, Brightness 8, LightInfluence 0, Orientation FacingCamera, Rot ±360, Flipbook Grid4x4/OneShot, LockedToPart true; EmitDelay 1, EmitDuration 5 | 15964014208 |

[^vl7]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst/0 (5 of 7)

Layers and parts under `Venti Burst/0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl8]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Thin Slash | #20 | Enabled true, Rate 20, Life 0.1-0.3, Speed still, Spread 360, Size 21.26±2.657, Transp 0, Color #8bdaff, LightEmission 0, Brightness 8, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Flipbook Grid4x4/OneShot; EmitDelay 1, EmitDuration 5 | 13553050928 |
| Slash | #21 | Enabled true, Rate 8, Life 0.5-0.75, Speed still, Spread 360, Size 0→18.83, Transp 0, Color #b0fbff, LightEmission 0, Brightness 5, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Flipbook Grid4x4/OneShot; EmitDelay 1, EmitDuration 5 | 15818633599 |
| Glow3 | #22 | Enabled true, Rate 30, Life 0.2, Speed still, Size 28.7±1.794, Transp 1→0.9812@0.09944→1, Color #6affff, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360; EmitDelay 1, EmitDuration 5 | 13712004045 |

[^vl8]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst/0 (6 of 7)

Layers and parts under `Venti Burst/0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl9]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Burst | #23 | Enabled true, Rate 8, Life 0.25-0.75, Speed still, Spread 15, Size 0→71.87, Transp 0.5938→1, Color #7effd0, LightEmission 0, Brightness 1, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360; EmitDelay 1, EmitDuration 5 | 10269759573 |
| Center Hole | #24 | Enabled true, Rate 28, Life 0.2, Speed still, Size 10.33→0, Transp 1→0@0.5356→0, Color #141e19, LightEmission 0, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360, ZOffset 6, LockedToPart true, TimeScale 0.55; EmitDelay 1, EmitDuration 5 | 13712004045 |
| Glow2 | #25 | Enabled true, Rate 30, Life 0.2, Speed still, Size 54±3.375, Transp 1→0.9812@0.09944→1, Color #6affff, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360; EmitDelay 1, EmitDuration 5 | 13712004045 |

[^vl9]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: Venti Burst/0 (7 of 7)

Layers and parts under `Venti Burst/0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl10]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Glow1 | #26 | Enabled true, Rate 61, Life 0.2, Speed still, Size 54±3.375, Transp 1→0.9563@0.09524→1, Color #6affff, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360, ZOffset 5; EmitDelay 1, EmitDuration 5 | 13712004045 |

[^vl10]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm

## Venti Burst layers: (top)

Layers and parts under `(top)`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^vl11]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Venti Burst (Part) |  | Size 60 × 6 × 60, Material Plastic, Transp 1, Pos 746 × 9 × -450 |  |

[^vl11]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Femboy_Burst.rbxm
