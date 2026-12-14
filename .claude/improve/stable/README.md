# Replay stability check

`EDIT=1 node .claude/improve/stable/check-stable.mjs <copy of the vault> 250` edits pages of the copy, then replays the
gate's exams twice. Passing (exit 0) means both replays gave every exam the same passages.

Seen 2026-12-14 on a full copy with the 78 seeded exams:

| replay.mjs | pages edited | result |
|---|---|---|
| without the wait in `prepare()` | 60 | red once (48 exams differ, 4 pass/fail flips), green once |
| without the wait | 250 | red: 66 differ, 8 flips |
| with the wait | 60 | green |
| with the wait | 250, twice | green both: 0 differ |

The cause: the search index distrusts a row indexed within `RACY_MS` of its file's mtime (`tools/lib/cache.mjs`), and
a search ranks such rows from their files with other scores. `prepare()` now waits `RACY_MS` before it builds the index.
`run-once.mjs` replays once and hashes each exam's passages, with the lookup's random fence tag taken out.

Copy the vault with `cp -rp` (keep mtimes). A lookup leaves out pages written less than about a minute before (seen
2026-12-14: a fresh `cp -r` copy replayed 0/78 for about a minute, then 69/78; a `cp -rp` copy replayed 69/78 at once).
