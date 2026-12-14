---
type: page
domain: roblox-dev
kind: concept
topic: vfx-effects
summary: 'Every emitter, beam and trail of DoubleFireSlash in DoubleFireSlashVFXOSBy@Marcid.rbxl, a table per container with the settings read from the file; the build plan is on [[double-fire-slash]].'
author: agent
keywords: ['DoubleFireSlash layers']
created: 2026-12-14
updated: 2026-12-14
---
# DoubleFireSlash layers

<!-- tldr:start -->
> [!tldr] TL;DR
> - Layers and parts under `Floor`, with the settings that differ from a new instance's (Pos is the part's place in the file, or...
> - Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the...
> - Layers and parts under `Floor/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the...
> - Layers and parts under `Up/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the...
>
> Cost: TL;DR ~170 tok · whole page ~8.3k tok. Read more: ## DoubleFireSlash layers: _ (5 of 8) · ## DoubleFireSlash layers: Up/Attachment/DustRaycast (1 of 5)
<!-- tldr:end -->

The settings sheet behind [[double-fire-slash]]: each table lists the layers under one container of `DoubleFireSlashVFXOSBy@Marcid.rbxl`, one row per distinct layer, with identical copies folded into ×n.

## DoubleFireSlash layers: Floor

Layers and parts under `Floor`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl1]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Tewak | #162 | Enabled false, Rate 20, Life 0.4, Speed still, Size 0→3.188, Transp 0→1, Color #ff3523→#000000, LightEmission 0, Brightness 50, LightInfluence 0, Orientation VelocityPerpendicular, Shape Box/Surface/Outward/1, Squash 1, ZOffset 1; EmitCount 3, TimeScale_Duration 0.1 | 125314922601956 |

[^dl1]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _ (1 of 8)

Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl2]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Fir ×6 | #163…#283 | Enabled false, Rate 39, Life 0.3-0.6, Speed 40-60 Right, Spread 20, Size 0→2@0.1→0, Transp 0, Color #1e29ff→#441eb8→#ff3b21→#f12424→#ff3122, LightEmission -1, Brightness 40, LightInfluence 0, Orientation VelocityParallel, Rot -90, RotSpeed 3, Drag 7, Accel [0,30,-35], Shape Disc/Volume/Outward/0.5, Flipbook Custom/OneShot, Squash 0.1875→1.087, ZOffset 1, VelInherit 1; EmitCount 1, TimeScale_Duration 0.1 | 99467489605633 |
| Fir ×6 | #164…#284 | as #163 except the texture; EmitCount 1, TimeScale_Duration 0.1 | 90941340189047 |
| Fir ×6 | #165…#285 | as #163 except the texture; EmitCount 1, TimeScale_Duration 0.1 | 125933365360022 |
| Fir ×6 | #166…#286 | as #163 except Brightness 25; EmitCount 1, TimeScale_Duration 0.1 | 82694450715960 |
| Fir ×6 | #167…#287 | as #163 except Spread 10, Brightness 25, Rot 90; EmitCount 1, TimeScale_Duration 0.1 | 90450352696620 |
| Fir ×6 | #168…#288 | as #163 except Rot 90, Spread default; EmitCount 1, TimeScale_Duration 0.1 | 125589219124561 |

[^dl2]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _ (2 of 8)

Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl3]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Fir ×6 | #169…#289 | as #163 except LightEmission 0, Flipbook Grid4x4/OneShot, Spread default, RotSpeed default; EmitCount 1, TimeScale_Duration 0.1 | 86955745604080 |
| Extra ×6 | #176…#290 | Enabled false, Rate 100, Life 0.3-0.6, Speed 25-45 Right, Spread 20, Size 1, Transp 0→1, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission -1, Brightness 20, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 5, Accel [0,30,-35], Flipbook Grid4x4/OneShot, ZOffset -1; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 127816126678833 |
| b ×6 | #177…#291 | Enabled false, Rate 100, Life 0.3-0.6, Speed 25-45 Right, Spread 20, Size 0→1.639, Transp 0, Color #343eff→#ff2525→#ff4625→#ff2b2b, LightEmission 0, Brightness 10, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 5, Accel [0,30,-35], Flipbook Grid4x4/OneShot, Squash 0.4, ZOffset 1; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 125606840536264 |

[^dl3]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _ (3 of 8)

Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl4]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| b ×6 | #178…#292 | as #177 except Transp 0→1, LightEmission -1, Squash default; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 135866425386690 |
| b ×6 | #179…#293 | as #177 except Size 0→1, Squash default; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 122954463046434 |
| b ×6 | #180…#294 | as #177 except Size 0→1.421, Squash default; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 16860219678 |
| b ×6 | #181…#295 | as #177 except Size 0→2.186, Squash default; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 16860226897 |
| Galaxy Burst ×6 | #182…#296 | Enabled false, Rate 100, Life 0.3-0.6, Speed 25-45 Right, Spread 20, Size 0→1.519@1→1.519, Transp 0→1, Color #343eff→#ff2525→#ff4625→#ff2b2b, LightEmission 0, Brightness 12, LightInfluence 0, Orientation FacingCamera, Drag 5, Accel [0,30,-35], Flipbook Grid4x4/OneShot, ZOffset 1; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 104302733170217 |

[^dl4]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _ (4 of 8)

Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl5]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| GroundBurn ×6 | #183…#297 | Enabled false, Rate 100, Life 0.3-0.6, Speed 25-45 Right, Spread 20, Size 0→1.366, Transp 0, Color #343eff→#ff2525→#ff4625→#ff2b2b, LightEmission -1, Brightness 30, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 5, Accel [0,30,-35], Flipbook Grid8x8/OneShot, ZOffset 1; EmitCount 1, EmitType attribute, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 129636587672114 |
| L4 ×6 | #184…#298 | Enabled false, Rate 100, Life 0.3-0.6, Speed 25-45 Right, Spread 20, Size 0→1, Transp 0, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission -1, Brightness 50, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 5, Accel [0,30,-35], Flipbook Grid4x4/OneShot, Squash -0.1±0.4444; EmitCount 1, EmitType attribute, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 100003213330529 |

[^dl5]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _ (5 of 8)

Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl6]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| ParticleEmitter ×6 | #185…#300 | Enabled false, Rate 100, Life 0.3-0.6, Speed 25-45 Right, Spread 20, Size 0.2→1.4@1→1.4, Transp 0→1, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission 0, Brightness 12, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Drag 5, Accel [0,30,-35], Flipbook Grid4x4/OneShot, Squash 0.3; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 119272314820246 |
| ParticleEmitter ×6 | #186…#299 | as #185 except Size 0.77→1.4@1→1.4, Transp 0, Brightness 8, Rot default, Squash default; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 16847071704 |
| 6 ×6 | #175…#301 | Enabled false, Rate 10, Life 0.4-1.4, Speed 25-45 Right, Size 0→1@0.1→0, Transp 0, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission 0, Brightness 25, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Drag 7, Accel [0,15,-35], Shape Disc/Volume/Outward/0.5, Flipbook Grid4x4/OneShot, Squash -0.5, ZOffset 3, VelInherit 1; EmitCount 1, TimeScale_Duration 0.1 | 84849028410631 |

[^dl6]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _ (6 of 8)

Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl7]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| 5 ×6 | #174…#302 | Enabled false, Rate 50, Life 0.2, Speed 25-45 Right, Size 7→0, Transp 0, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission 0, Brightness 55, LightInfluence 0, Orientation VelocityParallel, Rot -90, Drag 7, Accel [0,10,-35], Shape Disc/Volume/Outward/0.5, Flipbook Grid4x4/OneShot, Squash 0→1@0.1→0, ZOffset 3, VelInherit 1; EmitCount 1, TimeScale_Duration 0.1 | 129623777159943 |
| 4 ×6 | #173…#303 | Enabled false, Rate 50, Life 0.2, Speed 25-45 Right, Size 8.185→0, Transp 0, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission 0, Brightness 25, LightInfluence 0, Orientation VelocityParallel, Rot -90, Drag 7, Accel [0,30,-35], Shape Disc/Volume/Outward/0.5, Flipbook Grid4x4/OneShot, Squash 0→0.25@0.1→0, ZOffset 3, VelInherit 1; EmitCount 1, TimeScale_Duration 0.1 | 107845853952089 |

[^dl7]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _ (7 of 8)

Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl8]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| 3 ×6 | #172…#304 | Enabled false, Rate 50, Life 0.7-1.4, Speed 25-45 Right, Size 0→0.35@0.1→0, Transp 0, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission 0, Brightness 25, LightInfluence 0, Orientation VelocityParallel, Rot ±360, RotSpeed 360-720, Drag 7, Accel [0,15,-35], Shape Disc/Volume/Outward/0.5, ZOffset 3, TimeScale 0.75, VelInherit 1; EmitCount 1, TimeScale_Duration 0.1 | 125570183631896 |
| 2 ×6 | #171…#305 | Enabled false, Rate 50, Life 0.2-0.5, Speed 20-40 Right, Spread 20, Size 0→2.5@0.1→0, Transp 0→1, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission 1, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 7, Accel [0,30,-35], Shape Disc/Volume/Outward/0.5, ZOffset 3, VelInherit 1; EmitCount 1, TimeScale_Duration 0.1 | 107420715710066 |

[^dl8]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _ (8 of 8)

Layers and parts under `_`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl9]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| 1 | #170 | Enabled false, Rate 50, Life 0.2-0.7, Speed 25-45 Right, Size 0→2@0.1→0, Transp 0, Color #ff2f14→#ff3c2a→#661111→#000000, LightEmission 0, Brightness 10, LightInfluence 0, Orientation VelocityParallel, Rot -90, Drag 7, Accel [0,30,-35], Shape Disc/Volume/Outward/0.5, Flipbook Grid4x4/OneShot, Squash 0→0.25@0.1→0, ZOffset 3, VelInherit 1; EmitCount 1, TimeScale_Duration 0.1 | 84849028410631 |
| 1 ×5 | #194…#306 | as #170 except Brightness 25; EmitCount 1, TimeScale_Duration 0.1 | 84849028410631 |

[^dl9]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Floor/Attachment (1 of 2)

Layers and parts under `Floor/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl10]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Ground18 | #336 | Enabled false, Rate 1, Life 0.2, Speed still, Size 3.438→5, Transp 0→1, Color #ff2c19, LightEmission -1, Brightness 20, LightInfluence 0, Orientation VelocityPerpendicular, Squash 0.2625→3, ZOffset 0.1; EmitCount 1, TimeScale_Duration 0.1 | 112043969867945 |
| Glass Shatter | #337 | Enabled false, Rate 1, Life 0.2, Speed still, Size 5, Transp 0→1, Color #000000, LightEmission 0, Brightness 1, LightInfluence 0, Orientation VelocityPerpendicular, Squash 2, ZOffset 0.1; EmitCount 1, TimeScale_Duration 0.1 | 123537613064060 |
| Finished fade | #338 | Enabled false, Rate 1, Life 0.2, Speed still, Size 0→3, Transp 0→1, Color #ff3511→#000000, LightEmission 0, Brightness 10, LightInfluence 0, Orientation VelocityPerpendicular, Flipbook Custom/Loop/16fps, Squash 1→3, ZOffset 0.1; EmitCount 1, TimeScale_Duration 0.1 | 13781849388 |

[^dl10]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Floor/Attachment (2 of 2)

Layers and parts under `Floor/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl11]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Slash | #339 | Enabled false, Rate 11, Life 0.2, Speed still, Size 4.279, Transp 0→1, Color #ff3815, LightEmission 10, Brightness 10, LightInfluence 0, Orientation VelocityPerpendicular, Rot 5, Shape Box/Surface/Outward/1, Squash 1, ZOffset 3; EmitCount 1, TimeScale_Duration 0.1 | 17511015942 |
| Slash | #340 | as #339 except Size 6.8, Color #000000, LightEmission 0.6, Brightness 5, Rot -85, Squash -0.65, ZOffset 2; EmitCount 1, TimeScale_Duration 0.1 | 82576941307593 |
| Tewak | #341 | Enabled false, Rate 11, Life 0.4, Speed still, Size 0→3.188, Transp 0→1, Color #ff3c1a→#000000, LightEmission 0, Brightness 50, LightInfluence 0, Orientation VelocityPerpendicular, Rot 5, Shape Box/Surface/Outward/1, Squash 1, ZOffset 1; EmitCount 1, TimeScale_Duration 0.1 | 125314922601956 |

[^dl11]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment (1 of 5)

Layers and parts under `Up/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl12]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| DustRaycast (Attachment) |  | Pos 1.781 × 1.832 × -0.4757, Rot 0.04625 × 15 × 134.8 |  |
| Spec | #342 | Enabled false, Rate 4, Life 0.25, Speed still, Spread 10, Size 7.808→15.62, Transp 0, Color #ff3b21→#ff2020→#510a0a→#000000, LightEmission -1, Brightness 15, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, RotSpeed -700, Drag 7.602, Flipbook Grid4x4/OneShot; EmitCount 2, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 17826438728 |
| n3 | #343 | Enabled false, Rate 4, Life 0.6-1, Speed 1-5 Top, Spread 20, Size 0→16.8, Transp 0→1, Color #ffffff, LightEmission 0.85, Brightness 0, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, RotSpeed 200; EmitCount 3, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 18527700887 |

[^dl12]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment (2 of 5)

Layers and parts under `Up/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl13]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| s6 | #344 | Enabled false, Rate 4, Life 0.4, Speed still, Size 10, Transp 0.7438→1, Color #ff2410→#340803→#000000, LightEmission 0, Brightness 15, LightInfluence 0, Orientation VelocityPerpendicular, Rot -155, RotSpeed -280, Flipbook Grid4x4/OneShot, ZOffset -0.2; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 15637447149 |
| s5 | #345 | Enabled false, Rate 4, Life 0.4, Speed still, Size 10, Transp 0→1, Color #2d11ff, LightEmission 0.6, Brightness 0, LightInfluence 0, Orientation VelocityPerpendicular, Rot -180, RotSpeed -280, Flipbook Grid4x4/OneShot, ZOffset -0.2; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 15637447149 |
| s4 | #346 | Enabled false, Rate 4, Life 0.15, Speed still, Size 10, Transp 0→1, Color #ff2d1a→#ff2b2b→#000000, LightEmission -1, Brightness 15, LightInfluence 0, Orientation VelocityPerpendicular, Rot -180, RotSpeed -700, Flipbook Grid4x4/OneShot; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 15637447149 |

[^dl13]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment (3 of 5)

Layers and parts under `Up/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl14]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| s3 | #347 | Enabled false, Rate 4, Life 0.3, Speed still, Size 7, Transp 1→0@0.2743→1, Color #ff4534, LightEmission -2, Brightness 10, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, RotSpeed -500, Drag 15, Flipbook Grid4x4/OneShot, ZOffset 0.1; EmitCount 2, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 17085222506 |
| n3 | #348 | as #343 except Life 0.4-0.6, Size 0→18.76, LightEmission 1, Brightness 0.435, RotSpeed 500; EmitCount 2, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 18527700887 |
| n3 | #349 | as #343 except LightEmission 1, Brightness 0.3; EmitCount 2, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 18527700887 |

[^dl14]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment (4 of 5)

Layers and parts under `Up/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl15]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| ParticleEmitter | #350 | Enabled false, Rate 4, Life 0.3-0.4, Speed 0.1 Bottom, Spread 10, Size 0→18.54, Transp 0.6975→1, Color #ffffff, LightEmission 0.2, Brightness 1.1, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, RotSpeed 100-500, Flipbook Grid4x4/OneShot, TimeScale 0.95; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 0.95, TimeScale_Start 0.95 | 109440284900004 |
| Impact289 | #351 | Enabled false, Rate 4, Life 0.5-0.6, Speed 0.1 Bottom, Spread 10, Size 0→18.54, Transp 0.5787→1, Color #ffffff, LightEmission 0.7, Brightness 0.3, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, RotSpeed 360, Drag 7, Flipbook Grid4x4/OneShot; EmitCount 1, TimeScale_Duration 0.1, TimeScale_End 1, TimeScale_Start 1 | 73649245182561 |

[^dl15]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment (5 of 5)

Layers and parts under `Up/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl16]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Chromatic Shaded Slash | #352 | Enabled false, Rate 4, Life 0.2, Speed still, Size 10, Transp 0→1, Color #000000, LightEmission 0.55, Brightness 10, LightInfluence 0, Orientation VelocityPerpendicular, Rot 120, Flipbook Grid4x4/OneShot; EmitCount 1, TimeScale_Duration 0.1 | 95185012543861 |
| Glowing Blurred Slash | #353 | Enabled false, Rate 4, Life 0.2, Speed still, Size 11, Transp 0, Color #ff3d23→#ff1717→#000000, LightEmission 0, Brightness 20, LightInfluence 0, Orientation VelocityPerpendicular, Rot 140, Flipbook Grid4x4/OneShot; EmitCount 1, TimeScale_Duration 0.1 | 87333577017587 |
| Shaded Slash 17 | #354 | Enabled false, Rate 4, Life 0.2, Speed still, Size 10, Transp 0→1, Color #ff4e2f→#ff4423→#ff2f2f→#000000, LightEmission 0, Brightness 30, LightInfluence 0, Orientation VelocityPerpendicular, Rot 180, RotSpeed -360, Flipbook Grid4x4/OneShot; EmitCount 1, TimeScale_Duration 0.1 | 74423014151204 |

[^dl16]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: _/Origin

Layers and parts under `_/Origin`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl17]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| 1 ×6 | #355…#360 | Enabled false, Rate 50, Life 0.2, Speed 60 Right, Size 0→3@0.1→0, Transp 0, Color #ff1a1a, LightEmission -2, Brightness 55, LightInfluence 0, Orientation VelocityParallel, Rot -90, Drag 15, Accel [0,10,-100], Shape Disc/Volume/Outward/0.5, Flipbook Grid4x4/OneShot, Squash 0→1@0.1→0, ZOffset 3, LockedToPart true, VelInherit 1; EmitCount 1, TimeScale_Duration 0.1 | 129623777159943 |

[^dl17]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/BeamLaunch/A2

Layers and parts under `Up/BeamLaunch/A2`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl18]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Beam Slash 1 (Beam) | #406 | Enabled false, Width 23.96/0, Curve 0/0, Transp 1→0, Color #ff2d11, LightEmission 0.5, Brightness 10, Tex Stretch len 0.5 speed 10, FaceCam true, Segments 360; EffectDuration 0.15/0.15, EmitDuration 0.2 | 12991508490 |
| Beam Slash 2 (Beam) | #407 | Enabled false, Width 23.96/0, Curve 0/0, Transp 1→0@0.4987→1, Color #ff0f0f, LightEmission 0.4, Brightness 10, Tex Stretch len 0.5 speed 10, FaceCam true, Segments 360; EffectDuration 0.15/0.15, EmitDuration 0.2 | 13821091893 |

[^dl18]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment/DustRaycast (1 of 5)

Layers and parts under `Up/Attachment/DustRaycast`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl19]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| goatedngl | #408 | Enabled false, Rate 15, Life 0.6315-1.105, Speed 15.49-39.8 Right, Spread 0-180, Size 0→4.918, Transp 1→0.7312@0.1293→1, Color #9d9d9d→#646464, LightEmission 0, Brightness 2, Orientation FacingCamera, Rot ±360, RotSpeed ±15.84, Drag 2.217, TimeScale 0.6; EmitCount 2, TimeScale_Duration 0.1579, TimeScale_End 0.6, TimeScale_Start 0.6 | 104565188420017 |
| goatedngl | #409 | as #408 except Rate 5, Life 0.4736-1.579, Speed 21.97-73.22 Right, Size 0→4.19, Transp 1→0.4573@0.1135→1, Orientation FacingCameraWorldUp, RotSpeed ±6.968, Drag 5, Squash 0→0.4875, TimeScale 0.7, Rot default; EmitCount 2, TimeScale_Duration 0.1579, TimeScale_End 0.7, TimeScale_Start 0.7 | 104565188420017 |
| SmokeWind | #410 | Enabled false, Rate 10, Life 0.4, Speed 21.97-73.22 Right, Spread 0-180, Size 0→13.54, Transp 1→0.8415@0.05891→1, Color #9d9d9d→#646464, LightEmission -0.5, Brightness 4, LightInfluence 0, Orientation VelocityParallel, Drag 2.534; EmitCount 2, TimeScale_Duration 0.1579, TimeScale_End 1, TimeScale_Start 1 | 118726955290846 |

[^dl19]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment/DustRaycast (2 of 5)

Layers and parts under `Up/Attachment/DustRaycast`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl20]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Smoke | #411 | Enabled false, Rate 10, Life 0.6-1, Speed 14.64-65.9 Right, Spread 0-180, Size 0→6.031, Transp 0.492→1, Color #9d9d9d→#646464, LightEmission -0.3, Brightness 0, Orientation FacingCamera, Rot ±360, RotSpeed ±3.167, Drag 4.244, Flipbook Grid4x4/OneShot, Squash 0→0.005333, ZOffset 1.25, TimeScale 0.7; EmitCount 2, TimeScale_Duration 0.1579, TimeScale_End 0.7, TimeScale_Start 0.7 | 125085407527682 |
| Smoke | #412 | as #411 except Rate 15.84, Life 0.7893-1.894, Speed 9.572-36.35 Right, Size 0→7.619, Transp 1→0@0.04375→1, LightEmission 0.3, Orientation FacingCameraWorldUp, Drag 3.801, Squash 0→-0.01467, Flipbook default, ZOffset default, TimeScale default; EmitCount 2, TimeScale_Duration 0.1579, TimeScale_End 1, TimeScale_Start 1 | 109916114854926 |

[^dl20]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment/DustRaycast (3 of 5)

Layers and parts under `Up/Attachment/DustRaycast`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl21]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Smoke | #413 | as #411 except Rate 15, Life 0.4-0.7, Speed 21.97-43.93 Right, Size 0→4.247, Transp 0→1, LightEmission 0.4, Brightness 1, LightInfluence 0, Rot ±15, ZOffset -0.5, RotSpeed default, Drag default, Flipbook default, Squash default, TimeScale default; EmitCount 2, TimeScale_Duration 0.1579, TimeScale_End 1, TimeScale_Start 1 | 116535655897049 |
| Rocks | #414 | Enabled false, Rate 47, Life 0.3, Speed 121.5 Right, Spread 0-180, Size 0→0.116@0.0165→0, Transp 0, Color #64766b, LightEmission 0, Brightness 5, LightInfluence 0.5, Orientation FacingCamera, Rot ±180, Drag 1.9, Flipbook Grid2x2/OneShot, ZOffset 0.3; EmitCount 2, TimeScale_Duration 0.1579, TimeScale_End 1, TimeScale_Start 1 | 81575182597575 |
| Rocks | #415 | as #414 except Size 0.9319→0, Color #707070, LightEmission -0.2, Brightness 3, LightInfluence 0, Rot ±360, Flipbook Grid2x2/PingPong/1-3fps, ZOffset 2; EmitCount 2, TimeScale_Duration 0.1579, TimeScale_End 1, TimeScale_Start 1 | 81575182597575 |

[^dl21]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment/DustRaycast (4 of 5)

Layers and parts under `Up/Attachment/DustRaycast`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl22]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| SmokeGround | #416 | Enabled false, Rate 5, Life 0.4, Speed 1.464-80.54 Right, Spread 0-180, Size 0→4.401@1→4.401, Transp 1→0.5875@0.1876→1, Color #9d9d9d→#646464, LightEmission 0, Brightness 1, Orientation FacingCamera, Rot ±360, Drag 2.424, LockedToPart true; EmitCount 2, TimeScale_Duration 0.099, TimeScale_End 1, TimeScale_Start 1 | 99243995635638 |
| SmokeGround2 | #417 | Enabled false, Rate 8, Life 0.5, Speed 7.322-58.58 Right, Spread 0-180, Size 0→4.401@1→4.401, Transp 1→0.522@0.2303→1, Color #9d9d9d→#646464, LightEmission -1, Brightness 4.85, LightInfluence 0, Orientation FacingCamera, Rot ±360, RotSpeed ±10, Drag 3.151, Flipbook Grid4x4/OneShot, LockedToPart true; EmitCount 2, TimeScale_Duration 0.099, TimeScale_End 1, TimeScale_Start 1 | 129439214802271 |

[^dl22]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/Attachment/DustRaycast (5 of 5)

Layers and parts under `Up/Attachment/DustRaycast`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl23]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| smoke1 | #418 | Enabled false, Rate 26, Life 0.6037-0.9055, Speed 51.32-154 Right, Spread 0-180, Size 0→5.615@1→5.615, Transp 0→1, Color #9d9d9d→#646464, LightEmission 0.15, Brightness 1, LightInfluence 0.75, Orientation FacingCamera, Rot ±360, Drag 8.165, ZOffset -2; EmitCount 2, TimeScale_Duration 0.149, TimeScale_End 1, TimeScale_Start 1 | 92256100738715 |

[^dl23]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: (top)

Layers and parts under `(top)`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl24]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| _ (Part) |  | Size 4 × 0.001 × 4, Material Plastic, Transp 1, Pos -144.6 × -1.192 × -60.75, Rot 37.76 × -129.2 × 153.4 |  |
| _ (Part) |  | as above except Pos -138 × 5.403 × -63.25, Rot -20.7 × 157.8 × 139.1 |  |
| _ (Part) |  | as above except Pos -135.8 × 7.653 × -59.1, Rot -43.08 × 110.8 × 165.5 |  |
| _ (Part) |  | as above except Pos -145.1 × -1.675 × -55.57, Rot 43.08 × -69.25 × -165.5 |  |
| _ (Part) |  | as above except Pos -141.7 × 1.739 × -63.93, Rot 10.55 × -169.3 × 136 |  |
| _ (Part) |  | as above except Pos -143.3 × 0.1468 × -52.09, Rot 30 × -35.26 × -144.7 |  |
| Up (Part) |  | Size 1 × 1 × 1, Material Plastic, Transp 1, Pos -140.8 × 2.599 × -57.55, Rot -10.55 × 10.73 × -151 |  |
| Floor (Part) |  | Size 0.001 × 0.5448 × 12.75, Material Plastic, Transp 1, Pos -143.5 × 0 × -58.25, Rot 0 × 180 × -90 |  |

[^dl24]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up

Layers and parts under `Up`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl25]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Attachment (Attachment) |  | Pos 0 × 0 × 0, Rot 0 × 0 × 15.18 |  |

[^dl25]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash layers: Up/BeamLaunch

Layers and parts under `Up/BeamLaunch`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^dl26]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| A1 (Attachment) |  | Pos 4.752 × 1.462 × -10.46, Rot -3.841 × 14.51 × -165.5 |  |
| A2 (Attachment) |  | Pos -17.92 × -4.613 × -4.169, Rot -3.841 × 14.51 × -165.5 |  |

[^dl26]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl
