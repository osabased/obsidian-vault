2026-12-13 cost climb, free (no claude -p). Copy: scratchpad/vcopy-cost (raw/refs hard-linked, rest copied).
Replay: run.sh <tag> = MISSES=1 node exam-replay2.mjs vcopy-cost probes.json; env LK_BUDGET LK_RAWSHARE LK_RESTSHARE LK_RESTFLOOR LK_PERPAGE LK_MINREL patched into the copy only.
Baseline reproduced: 45/50 @ 20098 chars. results.md has all 40 runs (ms inflated by 4-7 parallel runs).
Budget alone: 6000/rawShare0 45 @ 5025; 8000..24000 at 0.2/0 give 44 (lose kenney, a raw-file probe).
Rest of page-pool (restShare 0.15, restFloor 0.05): 6000/r0 45 @ 4019; 5000 -> 44 @ 3557; 4000 -> 38.
Code change (excerpts.mjs excerptsOf.fresh): drop sections scoring < 0.5 x the best section's BM25 score: 24000 -> 46 @ 12211.
Best keeping raw: budget 6000, rawShare 0.2, rest 0.15/0.05, minrel 0.5 = 45 @ 3825 (-81%). Same without minrel, at 8000: 44 @ 6442.
Constant misses (5): texture-pack-index, cloudss-radar, trails-streaks-2, tornado, vfx-inventory (oracle also 48/50).
Caveat: probes name their page, so the named page is always in the pool (not measured how often it ranks first); real questions don't, so rest/minrel cuts are optimistic.
