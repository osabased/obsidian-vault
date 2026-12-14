#!/bin/bash
# usage: run.sh tag  (env LK_* set by caller)
cd "$(dirname "$0")"
MISSES=1 node exam-replay2.mjs "$PWD/vcopy-cost" C:/Users/Lowle/vaults/vault/.claude/evals/model-recheck/probes.json > out/$1.json 2> out/$1.err
tail -1 out/$1.json | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(process.argv[1],j.metrics.pass,j.metrics.chars_per,j.metrics.ms_per)' $1
