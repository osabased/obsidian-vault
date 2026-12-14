# Source exams (2026-12-13): does the lookup already reach refreshed sources? Free, no model calls.
Run: `node exam-source.mjs <vaultCopy> exams.json --all --out results.json` (`MISSES=1` prints failures; modes `--null --oracle --oracle-old`). 28 exams, 5 changed-fact pairs of 298 `replaces:` copies + 1 cross-source case (MicroGamepad).
Pass = answer words fit one 600-char window; `pass_strict` adds "no must_not phrase in it"; `pass_keyed` adds "the exam's `key` phrase in it".
n=28: null 0 | oracle (new copy) 28 | old copy plain 13, keyed 0 (plain passes mean the answer words alone do not prove a changed fact) | baseline plain 25, strict 21, keyed 22.
Headroom (oracle pass, baseline fail): plain 3 (t08, r01, m02); keyed 6 (adds t03, t17, c07). Reading r01 and m02 by hand: r01 is a grader miss (the page says Live, but spells `Collection.Root`, not `Datatype.Collection.Root`); m02 is a true source conflict (creator docs fetched 12-09 still say "future API", the page says Live per 739).
Baseline split by passage label: wiki pages alone 16, raw-file passages alone 22; the lookup already returns the new raw copies (terrain c497a24d, audio a133fa51).
Stale value in a baseline answer window: 5 of 28; these come from page history lines, an unrefreshed creator-docs copy and superseded 729 notes.
Limit: the wiki pages already carry all five rechecks, so a page left wrong by a refresh is untested; `must_not` for t03 was edited after viewing results.
