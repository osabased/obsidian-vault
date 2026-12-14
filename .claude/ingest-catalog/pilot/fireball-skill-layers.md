---
type: page
domain: roblox-dev
kind: concept
topic: vfx-effects
summary: 'Every emitter, beam and trail of Fireball skill in Fireball_Skill.rbxl, a table per container with the settings read from the file; the build plan is on [[fireball-skill]].'
author: agent
keywords: ['Fireball skill layers']
created: 2026-12-14
updated: 2026-12-14
---
# Fireball skill layers

<!-- tldr:start -->
> [!tldr] TL;DR
> - Layers and parts under `Ball/Start`, with the settings that differ from a new instance's (Pos is the part's place in the file...
> - Layers and parts under `Ball/Wind`, with the settings that differ from a new instance's (Pos is the part's place in the file...
> - Layers and parts under `Ball/Shoot`, with the settings that differ from a new instance's (Pos is the part's place in the file...
> - Layers and parts under `Ball/A0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or...
>
> Cost: TL;DR ~170 tok · whole page ~5.2k tok. Read more: ## Fireball skill layers: Ball/Start (1 of 2) · ## Fireball skill layers: Ball/Sphere (1 of 2)
<!-- tldr:end -->

The settings sheet behind [[fireball-skill]]: each table lists the layers under one container of `Fireball_Skill.rbxl`, one row per distinct layer, with identical copies folded into ×n.

## Fireball skill layers: Ball/Start (1 of 2)

Layers and parts under `Ball/Start`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl1]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Shockwave3 | #39 | Enabled true, Rate 0, Life 0.165-0.3, Speed still, Spread ±360, Size 4.05→20.25, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Flipbook Grid4x4/OneShot, ZOffset 2.43; EmitCount 3 | 15314598587 |
| Fire2 | #40 | Enabled true, Rate 0, Life 0.35-0.45, Speed 97.2-121.5 Top, Spread ±90, Size 0→13.77, Transp 0, Color #ff672b→#ff2b18, LightEmission 0.25, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 6, Flipbook Grid4x4/OneShot, Squash 0.2, ZOffset -1.62, LockedToPart true; EmitCount 15 | 15314545396 |
| Fire | #41 | Enabled true, Rate 0, Life 0.35-0.6, Speed 64.8-97.2 Top, Spread ±360, Size 0→8.857, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 6, Flipbook Grid4x4/OneShot, ZOffset -1.181; EmitCount 15 | 15314376121 |

[^fl1]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Start (2 of 2)

Layers and parts under `Ball/Start`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl2]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Flash | #42 | Enabled true, Rate 0, Life 0.075-0.18, Speed still, Spread ±360, Size 109.3→0, Transp 0, Color #ff5825, LightEmission 0.75, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360; EmitCount 5 | 15292526242 |
| Shockwave1 | #43 | Enabled true, Rate 0, Life 0.05-0.25, Speed still, Spread ±360, Size 0→49.21, Transp 1→0@0.1353→1, Color #b520ff, LightEmission 0, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Squash 0.15, ZOffset -1.968; EmitCount 3 | 15314587909 |
| Shockwave | #44 | Enabled true, Rate 0, Life 0.05-0.25, Speed still, Spread ±360, Size 0→49.21, Transp 1→0@0.1353→1, Color #ff3a20, LightEmission 0.4, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Squash 0.15, ZOffset 1.312; EmitCount 6 | 15314587909 |

[^fl2]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Wind

Layers and parts under `Ball/Wind`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl3]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Shockwave | #45 | Enabled false, Rate 8.5, Life 0.5, Speed still, Size 5→20, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Drag 3.5, Flipbook Grid4x4/OneShot, ZOffset 3 | 15314598587 |
| Wind | #46 | Enabled false, Rate 26.5, Life 0.5, Speed still, Size 7→35, Transp 1→0.8562@0.3561→1, Color #ffffff, LightEmission 0, Brightness 3, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Flipbook Grid4x4/OneShot, ZOffset -3 | 15314650876 |

[^fl3]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Shoot (1 of 3)

Layers and parts under `Ball/Shoot`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl4]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Fire2 | #47 | Enabled true, Rate 0, Life 0.35-0.45, Speed 120-150 Top, Spread ±90, Size 0→17, Transp 0, Color #ff672b→#ff2b18, LightEmission 0.25, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 3, Flipbook Grid4x4/OneShot, Squash 0.2, ZOffset -2, LockedToPart true; EmitCount 15 | 15314545396 |
| Fire | #48 | Enabled true, Rate 0, Life 0.35-0.6, Speed 80-120 Top, Spread ±360, Size 0→10.94, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 6, Flipbook Grid4x4/OneShot, ZOffset -1.458; EmitCount 15 | 15314376121 |
| Flash | #49 | Enabled true, Rate 0, Life 0.08-0.2, Speed still, Spread ±360, Size 135→0, Transp 0, Color #ff5825, LightEmission 0.75, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360; EmitCount 5 | 15292526242 |

[^fl4]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Shoot (2 of 3)

Layers and parts under `Ball/Shoot`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl5]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Shockwave2 | #50 | Enabled true, Rate 0, Life 0.05-0.2, Speed still, Spread ±360, Size 0→95, Transp 1→0@0.1353→1, Color #ff3a20, LightEmission 0.5, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Squash 0.15, ZOffset 2; EmitCount 6 | 15315925771 |
| Shockwave3 | #51 | Enabled true, Rate 0, Life 0.125-0.2, Speed still, Spread ±360, Size 0→42.5, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Flipbook Grid4x4/OneShot, ZOffset 3; EmitCount 2 | 15314598587 |
| Shockwave1 | #52 | Enabled true, Rate 0, Life 0.05-0.2, Speed still, Spread ±360, Size 0→75, Transp 1→0@0.1353→1, Color #b520ff, LightEmission 0, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Squash 0.15, ZOffset -3; EmitCount 3 | 15314587909 |

[^fl5]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Shoot (3 of 3)

Layers and parts under `Ball/Shoot`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl6]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Shockwave | #53 | Enabled true, Rate 0, Life 0.05-0.2, Speed still, Spread ±360, Size 0→75, Transp 1→0@0.1353→1, Color #ff3a20, LightEmission 0.4, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Squash 0.15, ZOffset 2; EmitCount 6 | 15314587909 |

[^fl6]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/A0

Layers and parts under `Ball/A0`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl7]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Trail (Trail) | #54 | Enabled true, Life 0.485, Width 1, Transp 0→1, Color #ff662a→#ff491c, LightEmission 0.25, Brightness 5, FaceCam true | 15315802187 |

[^fl7]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Sphere (1 of 2)

Layers and parts under `Ball/Sphere`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl8]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Lightning | #55 | Enabled true, Rate 7.5, Life 0.25-0.55, Speed still, Spread ±360, Size 15→30, Transp 0, Color #7627ff, LightEmission 1, Brightness 8, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Flipbook Grid4x4/Loop/30-60fps, ZOffset 3, LockedToPart true | 15315853382 |
| Flare1 | #56 | Enabled true, Rate 5, Life 1, Speed still, Size 54.67, Transp 1→0.75@0.285→1, Color #ff3a20, LightEmission 0, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Squash 0.35, ZOffset -2.187, LockedToPart true | 15314495414 |
| Flare | #57 | Enabled true, Rate 5, Life 1, Speed still, Size 54.67, Transp 0.65→1, Color #ff5622, LightEmission 0, Brightness 5, LightInfluence 0, Orientation FacingCamera, Squash 0.35, LockedToPart true | 15314488312 |
| Sphere1 | #58 | Enabled true, Rate 5, Life 0.4, Speed still, Size 18.23, Transp 0, Color #ff0c0c, LightEmission 0, Brightness 1.25, LightInfluence 0, Orientation FacingCamera, Flipbook Grid8x8/OneShot, ZOffset 21.87, LockedToPart true | 15314450862 |

[^fl8]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Sphere (2 of 2)

Layers and parts under `Ball/Sphere`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl9]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Sphere | #59 | Enabled true, Rate 5, Life 0.5-0.75, Speed still, Size 21.87, Transp 0→1, Color #ff832b, LightEmission 0, Brightness 1, LightInfluence 0, Orientation FacingCamera, Rot ±360, Flipbook Grid4x4/Loop/15-25fps, ZOffset 21.87, LockedToPart true | 15314414314 |

[^fl9]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Attachment (1 of 2)

Layers and parts under `Ball/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl10]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| FireLinger | #60 | Enabled true, Rate 35, Life 0.45-0.75, Speed 57.23 Top, Spread ±360, Size 0→10.94, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 3.5, Flipbook Grid4x4/OneShot, ZOffset -1.458 | 15314376121 |
| Specs | #61 | Enabled true, Rate 35, Life 0.9-1.5, Speed 61.97-72.9 Top, Spread ±360, Size 5.103→0, Transp 0, Color #ff672b→#ff4719, LightEmission 0.75, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, RotSpeed ±60, Drag 4, ZOffset 2.187 | 15314510576 |
| Fire1 | #62 | Enabled true, Rate 60, Life 0.45-0.55, Speed 57.23 Top, Spread ±360, Size 0→10.94, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 3.5, Flipbook Grid4x4/OneShot, ZOffset -1.458, LockedToPart true | 15314394993 |

[^fl10]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball/Attachment (2 of 2)

Layers and parts under `Ball/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl11]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Fire | #63 | Enabled true, Rate 35, Life 0.45-0.75, Speed 57.23 Top, Spread ±360, Size 0→10.94, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 3.5, Flipbook Grid4x4/OneShot, ZOffset -1.458, LockedToPart true | 15314376121 |

[^fl11]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Explosion/Attachment (1 of 3)

Layers and parts under `Explosion/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl12]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Crescents | #64 | Enabled true, Rate 10, Life 0.35-0.55, Speed still, Spread ±15, Size 0→125, Transp 0, Color #ff672b→#ff2915, LightEmission 0.3, Brightness 5, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Drag 3.5, Flipbook Grid4x4/OneShot, ZOffset 6, LockedToPart true | 15314650876 |
| Lightning | #69 | Enabled true, Rate 8, Life 0.25-0.55, Speed still, Spread ±360, Size 85→125, Transp 0, Color #7627ff, LightEmission 1, Brightness 8, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Flipbook Grid4x4/Loop/30-60fps, ZOffset 3 | 15315853382 |
| Crack | #70 | Enabled true, Rate 10, Life 0.35-0.55, Speed still, Size 0→100, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Drag 3.5, Flipbook Grid4x4/OneShot, ZOffset 3, LockedToPart true | 15314567032 |

[^fl12]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Explosion/Attachment (2 of 3)

Layers and parts under `Explosion/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl13]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| ShockwaveGround1 | #71 | Enabled true, Rate 15, Life 0.1-0.25, Speed still, Size 0→200, Transp 0→1, Color #ff5c2b→#ff2617, LightEmission 0.25, Brightness 2.75, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Drag 3.5, ZOffset 3, LockedToPart true | 15314730915 |
| ShockwaveGround | #72 | Enabled true, Rate 7, Life 0.3-0.5, Speed still, Size 0→75, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation VelocityPerpendicular, Rot ±360, Drag 3.5, Flipbook Grid4x4/OneShot, ZOffset 3, LockedToPart true | 15314598587 |
| Shockwave | #73 | Enabled true, Rate 40, Life 0.15-0.25, Speed still, Spread ±360, Size 0→155, Transp 1→0@0.1353→1, Color #ff3a20, LightEmission 0, Brightness 5, LightInfluence 0, Orientation VelocityParallel, Rot ±360, Squash 0.15, ZOffset -3, LockedToPart true | 15314587909 |

[^fl13]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Explosion/Attachment (3 of 3)

Layers and parts under `Explosion/Attachment`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl14]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Fire2 | #74 | Enabled true, Rate 90, Life 0.35-0.45, Speed 300-380 Top, Spread ±90, Size 0→35, Transp 0, Color #ff672b→#ff2b18, LightEmission 0.25, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 3, Flipbook Grid4x4/OneShot, Squash 0.2, ZOffset -2, LockedToPart true | 15314545396 |
| Fire1 | #75 | Enabled true, Rate 55, Life 0.45-0.55, Speed 225-240 Top, Spread ±90, Size 0→35, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 3, Flipbook Grid4x4/OneShot, ZOffset -2, LockedToPart true | 15314394993 |
| Fire | #76 | Enabled true, Rate 55, Life 0.45-0.75, Speed 225-240 Top, Spread ±90, Size 0→15, Transp 0, Color #ff672b→#ff4719, LightEmission 0.35, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, Drag 4, Flipbook Grid4x4/OneShot, ZOffset -2, LockedToPart true | 15314376121 |

[^fl14]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Explosion/Sphere

Layers and parts under `Explosion/Sphere`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl15]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Flare1 | #65 | Enabled true, Rate 5, Life 1, Speed still, Spread ±360, Size 0→355, Transp 1→0.85@0.285→1, Color #ff3a20, LightEmission 0, Brightness 5, LightInfluence 0, Orientation FacingCamera, Rot ±360, ZOffset -3, LockedToPart true | 15314495414 |
| Sphere1 ×3 | #66 #67 #68 | Enabled true, Rate 7, Life 0.285, Speed still, Size 58.5, Transp 0, Color #ff0c0c, LightEmission 0, Brightness 1, LightInfluence 0, Orientation FacingCamera, Flipbook Grid8x8/OneShot, ZOffset 56, LockedToPart true | 15314450862 |

[^fl15]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: (top)

Layers and parts under `(top)`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl16]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Crack (Part) |  | Size 235 × 0.1 × 235, Material Plastic, Transp 1, Pos 390.2 × 0.05 × 206.9 |  |
| Ring (MeshPart) |  | Size 125 × 30 × 125, Color #a9a9ac, Material Neon, Mesh 6688106498, Pos 387.8 × 11.16 × 205.3, Rot 0 × 0 × 180 |  |
| Explosion (Part) |  | Size 85 × 85 × 85, Color #ff7f54, Material Neon, Pos 387.8 × 1.5 × 205.3 |  |
| Ball (Part) |  | Size 25 × 25 × 25, Color #ff7f54, Material Neon, Pos 191 × 56.42 × 204.7 |  |

[^fl16]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Crack

Layers and parts under `Crack`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl17]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Decal2 (Decal) |  | Face Top, Color #fffa00 | 15316082944 |
| Decal1 (Decal) |  | Face Top, Color #000000 | 15314637838 |
| Decal (Decal) |  | Face Top, Color #000000 | 15314634297 |

[^fl17]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Explosion

Layers and parts under `Explosion`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl18]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Attachment (Attachment) |  | Pos 0 × 18.07 × 0 |  |

[^fl18]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl

## Fireball skill layers: Ball

Layers and parts under `Ball`, with the settings that differ from a new instance's (Pos is the part's place in the file, or the attachment's offset from its part); `a→b@t→c` is a sequence passing b at time t of the life, and `still` a speed under 0.05.[^fl19]

| Layer | Row | Settings | Texture |
|---|---|---|---|
| Wind (Attachment) |  | Pos 0 × 0 × 0, Rot -35 × 0 × 0 |  |
| A1 (Attachment) |  | Pos 0 × -11.5 × 0 |  |
| A0 (Attachment) |  | Pos 0 × 11.5 × 0 |  |

[^fl19]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/Fireball_Skill.rbxl
