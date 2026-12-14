---
type: page
domain: roblox-dev
kind: concept
topic: vfx-effects
summary: "Marcid's DoubleFireSlash: two crossing fire slashes (Up and Down) and a dash, each layer a one-shot burst; slash arcs swept by RotSpeed, blue-to-red fire sprayed from six plates, a tapering beam, ground scorch and dust"
author: agent
keywords: ['DoubleFireSlash', 'fire cross slash']
created: 2026-12-14
updated: 2026-12-14
---
# DoubleFireSlash (Marcid)

<!-- tldr:start -->
> [!tldr] TL;DR
> - On `Up/Attachment`, a 1-stud part at the slash centre.
> - The beams run from `Up/BeamLaunch/A1` to `A2`; the ground layers sit on `Floor`, an invisible strip 12.75 × 0.54 studs lying flat.
> - Six invisible plates `_` (4 × 0.001 × 4 studs) sit round the slash at different angles; each holds the same 25 emitters, so...
> - `Dash` holds 47 emitters and 16 beams, all `EmitDelay 0`.
>
> Cost: TL;DR ~140 tok · whole page ~1.9k tok. Read more: ## DoubleFireSlash plan: beam and ground mark · ## DoubleFireSlash plan: fire spray and dust
<!-- tldr:end -->

Marcid's open-source place (`made` 2026-06-20 in its rows). Workspace holds three effect models: `Up` and `Down`, the two slashes of the cross, and `Dash`. `Up` and `Down` hold the same 181 emitters with the same settings; only their pivots differ (Up rotated (37.8, −129.2, 153.4)°, Down (0, 0, 165)°). The place has no scripts. `AnimSaves/AshinaCross` is a 1.55 s KeyframeSequence of 94 keyframes with no markers, so the frame the slash lands on is not in the file. Row ids (#n) are this file's rows in `catalog/ref.jsonl`. Related: [[animation-and-timing]], [[parry-and-collide]].[^d1]

[^d1]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

Every emitter, beam and trail of DoubleFireSlash, with its settings: [[double-fire-slash-layers]].

## DoubleFireSlash plan: the slash arc

On `Up/Attachment`, a 1-stud part at the slash centre. Every layer is `VelocityPerpendicular`, Speed about 0, `EmitDelay 0`, one `EmitCount` burst (1, or 2–3 where shown).[^d2]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| arc | 0 | 0.15–0.4 s | s4 #346, s5 #345, s6 #344 | sweeping arc | Size 10; Rotation −180, −180, −155; RotSpeed −700, −280, −280; s4 red to black, LE −1; s5 `#2d11ff` blue, LE 0.6; s6 red, Transparency 0.74 → 1 | 15637447149 |
| arc | 0 | 0.2–0.3 s | Spec #342 (×2), s3 #347 (×2) | hot arc | Spec Size 7.8 → 15.6, RotSpeed −700, LE −1; s3 Size 7, `#ff4534`, LE −2, RotSpeed −500 | 17826438728, 17085222506 |
| arc | 0 | 0.2 s | Chromatic Shaded #352, Glowing Blurred #353, Shaded Slash 17 #354 | arc fringe | Size 10–11; Rotation 120, 140, 180; black / red / red; Brightness 10, 20, 30 | 95185012543861, 87333577017587, 74423014151204 |
| puff | 0 | 0.3–1 s | n3 #343 #348 #349, #350, Impact289 #351 | white impact puff | Size 0 → 16.8–18.8, Speed 1–5 on n3, RotSpeed 200–500 | 18527700887, 109440284900004, 73649245182561 |

[^d2]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash plan: beam and ground mark

The beams run from `Up/BeamLaunch/A1` to `A2`; the ground layers sit on `Floor`, an invisible strip 12.75 × 0.54 studs lying flat.[^d3]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| beam slash | 0 | 0.15 s | Beam Slash 1 #406, Beam Slash 2 #407 | streak along the cut | Width0 23.96 → Width1 0, FaceCamera, Segments 360, TextureMode Stretch, TextureLength 0.5, TextureSpeed 10, Brightness 10; `#ff2d11` / `#ff0f0f`; attributes `EffectDuration 0.15`, `Width0_Start 40` → `Width0_End 0` | 12991508490, 13821091893 |
| scorch | 0 | 0.2–0.4 s | Floor/Attachment: Ground18 #336, Glass Shatter #337, Finished fade #338, Slash #339 #340, Tewak #341; Floor: Tewak #162 (×3) | slash mark on the ground | Slash and Tewak on Box Surface; Ground18 Squash 0.26 → 3; Slash #339 LightEmission 10; Tewak Size 0 → 3.19, Brightness 50 | Ground18 112043969867945, Slash 17511015942, Tewak 125314922601956 |

The beam's `Width0_Curve` attribute is 12 float32 values, `[0, 1, 0.215, 0.39, 0.355, 0, 1, 0, 0, 0, 0, 0]`; reading them as a cubic bezier from (0, 1) to (1, 0) is a guess.[^d3]

[^d3]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash plan: fire spray and dust

Six invisible plates `_` (4 × 0.001 × 4 studs) sit round the slash at different angles; each holds the same 25 emitters, so every layer below fires six times, in six directions.[^d4]

| Beat | Starts | Lasts | Layer, and where it sits | Job | Value | Texture |
|---|---|---|---|---|---|---|
| fire tongues | 0 | 0.3–0.6 s | `_`/Fir ×7 (#163–#169) | flames off the cut | `VelocityParallel`, Dir Right, Speed 40–60, Spread 0–20, Accel (0, 30, −35), Drag 7, Size 0 → 2 → 0, Squash 0.19 → 1.09; colour `#1e29ff` → `#441eb8` → `#ff3b21`; LE −1, Brightness 25–40 | 99467489605633, 90941340189047, 125933365360022, 82694450715960, 90450352696620, 125589219124561, 86955745604080 |
| embers | 0 | 0.2–1.4 s | `_`/1–6 (#170–#175), Extra #176, b ×5 #177–#181, GroundBurn #183, L4 #184 | sparks and burn | Speed 20–45, Accel (0, 10–30, −35), red `#ff2f14` → black or `#343eff` → red | 84849028410631, 129636587672114 |
| dust | 0 | 0.3–1.9 s | `Up/Attachment/DustRaycast` ×11 (#408–#418) | grey smoke and rocks | `#9d9d9d` → `#646464`; Spread 0–180; Speed 1.5–154; Drag 0–8.2; Rocks #414 #415 Speed 121.5, Life 0.3 | 104565188420017, 81575182597575 |

[^d4]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## DoubleFireSlash plan: the dash

`Dash` holds 47 emitters and 16 beams, all `EmitDelay 0`.[^d5]

- Five models (`DASH`, `Dash`, `RunMesh`, `windtwirl`, `Model`) each hold a `Start` and an `End` part and carry `EffectDuration` 0.1–0.7; my reading is that a player tweens each part from Start to End over that time, with `Part_CFrame_Curve` as the easing.[^d5]
- `WindBeams`: 8 beams (#385–#392), `CurveSize0 2`, `CurveSize1 −2`, `EffectDuration 0.4`. `windtwirl`: 8 beams (#432–#439), `EffectDuration` 1 and 0.6.[^d5]
- `DashFire` repeats the slash's Fir ×7 (#10–#16, `EmitCount 2`), its 11 dust layers (#361–#371), and adds speedlines (#308–#310) and `CenterWinds` rings (#372–#384).[^d5]

[^d5]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## How DoubleFireSlash fires

- Every emitter is `Enabled false` with `EmitDelay 0`, `EmitDuration 0` and an `EmitCount`: one call emits the whole slash in a single frame, and the lifetimes alone give it its 0.15–1.9 s shape.[^d6]
- Each emitter also carries `TimeScale_Start`, `TimeScale_End` and `TimeScale_Duration` (0.1, or 0.1–0.16 on the dust), and the beams carry `Width0_Start`/`_End`/`_Curve` and other `<Property>_Start/_End/_Curve` pairs. [[animation-and-timing]] lists `Size_BezierHandles` and `Transparency_BezierHandles` instead; this file has neither.[^d6]
- `DustRaycast`, and `Extra`'s `UseGroundColor`, `GrassColor` and `MaterialIgnore` attributes, point to a player that raycasts to the ground and tints the dust; that player is not in the file.[^d6]

[^d6]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl

## Why DoubleFireSlash looks this way

- The arc is a flat slash texture that spins as it fades: Rotation sets where the cut starts, and RotSpeed −280 to −700 sweeps it through about 100–175° in its 0.15–0.4 s (my reading of the values).[^d7]
- Fire starts blue (`#1e29ff`) and turns red over its life, and many red layers use negative LightEmission (−1, −2), which darkens rather than adds; the red stays saturated where additive layers would burn to white (my reading).[^d7]
- Six copies of one spray at six angles give a full burst from one set of tuned emitters.[^d7]

[^d7]: measured 2026-12-14 · Lune read, read-only, of raw/refs/vfx-open-source-refs/DoubleFireSlashVFXOSBy@Marcid.rbxl
