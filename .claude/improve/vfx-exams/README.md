# Gate exams for the distilled VFX effect pages

The gate (`tools/improve.mjs`, `docs/design-improve.md`) replays its exams through lookup. These scripts give each
effect page that has a settings sheet (`wiki/roblox-dev/vfx-effects/<slug>-layers*.md`) gate exams written from the
catalog's live rows, not from the page: a layer's texture id, EmitCount, EmitDelay, flipbook, colour, beam width,
trail width curve, or the effect's emitter count.

The exam rows name reference files, so they stay untracked: `.state/improve/vfx-exams.jsonl` holds the picked ones,
and `.claude/improve/seed-exams.mjs` adds them to the gate's store.

## Steps

```
node .claude/improve/vfx-exams/gen.mjs <vault> <cand.jsonl> --per 12
node .claude/improve/vfx-exams/check.mjs <vault> --exams <cand.jsonl> --pick <vault>/.state/improve/vfx-exams.jsonl --per 2
cp <vault>/.state/improve/exams.jsonl <backup>   # the old store, for undo
node .claude/improve/seed-exams.mjs <vault>
node .claude/improve/vfx-exams/check.mjs <vault>
```

`check.mjs` is the check. It prints `GREEN` and exits 0 when every effect page has `--min` (1) exams in the store,
every exam passes on today's pages, and every planted fault is caught; otherwise it prints `RED` with each failure and
exits 1. A planted fault removes, in a copy of the vault, the lines of the exam's page and sheets that hold all the
words in its `cut` field; the exam must then fail. The copy runs this checkout's `tools/`, so it grades with the
grader on this branch. Rerun it after re-distilling the effect pages; a red page means its exams need regenerating.

## Why the exams are picked this way

- Facts shared between pages (a stock texture, a small number) pass from other pages after their own page loses
  them, so a candidate is kept only when its planted fault is caught.
- Faults on different pages are planted together, one exam a page a round. On 8 pages, 29 of 30 exams gave the same
  result as one fault at a time.
- A layer left with its class name is asked about by the object it sits under. Layers sharing a label are asked about
  together only where they all agree on the value, else one by one by their row in the settings sheet.
- Whether a fault is caught can change with the faults planted beside it, since they change the index lookup ranks
  from: the check plants the store's exams in a fixed order, and an exam that flips there is dropped from the picks.
- A few pages can't reach two exams: their layers' facts also sit in the catalog or on other pages, which lookup
  still returns when the page loses them, or the file is mostly scripts. The check's floor is one.
- Pages whose slugs start with a line of `.state/improve/vfx-exams-no-ids.txt` (untracked, required) get no texture
  facts: some references' asset ids are never recorded.

## Measured (2026-12-14, 16 cores, other sessions running)

- Picking: 1,097 candidates for 99 pages; 1,029 passed on today's pages and 648 of those were caught, in 12 rounds
  taking 303 s wall and 1,366 s CPU. Picking 2 a page gave 196, and 4 that flipped when planted beside the other
  picks were dropped, leaving 192 for all 99 pages, 93 of them with 2.
- `check.mjs` on the installed store: GREEN, 192/192 pass and 192/192 faults caught; 70 s in all (18 s copy, 51 s
  replays, 250 s CPU).
- The same 192 also pass under the serial replay and grader this branch replaced (79 s).
- `improve.mjs due` on all 270 exams: 126 s in one thread on the real vault (main's tools, 265/270), and 27-28 s wall,
  195-200 s CPU with the pool on a copy (4 runs, 268/270, no red reason), so the gate needs no sampling or tiers.
