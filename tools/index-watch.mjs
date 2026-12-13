// The search index in .state/index/ (tools/lib/index.mjs), unless VAULT_INDEX=0:
//   node tools/index-watch.mjs [--parent <pid>]  keeps it current until the parent process exits; the MCP launcher runs it
//   node tools/index-watch.mjs --build           builds it, then exits
//   node tools/index-watch.mjs --stop            asks the running watchers, the one on standby included, to exit
// While it watches, it also builds the generated files once the notes stop changing for a moment: at thousands of notes a
// build outlasts session start's share of its hook, and a start that stopped one leaves it to here for up to an hour.
// The build runs on a worker thread: on the watcher's own it would stop the heartbeat for as long as it ran, and a hook
// that finds no heartbeat stats every note itself.
// The watcher itself runs on a worker thread too. A commit that changes tools/ makes a new copy in .live/, whose hooks
// run at once while this process keeps the code it started with, so the main thread swaps the watcher for the current
// copy's: its index, if its code stamps it differently, and the generated files, which a replaced copy leaves alone.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { logError, skipIfLocked, heldBy, toolsPath, vaultPath, statePath } from './lib/vault.mjs';
import { superseded } from './lib/current.mjs';
import { watchIndex, buildIndex, stopIndex } from './lib/index.mjs';
import { build } from './lib/build.mjs';
import { loadNotes, readDerived } from './lib/rules.mjs';
import { changedSinceBuild } from './lib/cache.mjs';

const QUIET_MS = 3000;

// A watcher whose copy of tools/ a commit has since replaced leaves the generated files to the current copy: its older
// code stamps them differently, so each copy's builds would find the other's stale and build again.
function buildIfChanged() {
  try {
    if (superseded(toolsPath(), vaultPath())) return;
    if (readDerived() && !changedSinceBuild(loadNotes(), null)) return;
    skipIfLocked(() => build({ waitMs: 0 }));
  } catch (e) {
    logError('background build', e);
  }
}

let timer = null;
let building = false;
let again = false;
// A change that lands while a build runs is built once that build ends, which would otherwise skip it at build.lock.
function buildInWorker() {
  if (building) { again = true; return; }
  building = true;
  const worker = new Worker(new URL(import.meta.url), { workerData: { role: 'build' } });
  worker.on('error', e => logError('background build', e));
  worker.on('exit', () => {
    building = false;
    if (again) { again = false; later(); }
  });
}
const later = () => {
  clearTimeout(timer);
  timer = setTimeout(buildInWorker, QUIET_MS);
};

const BEAT_MS = 5000;
// The text it looks for is the role line at the end of this file, which the watchers running since it was written look
// for too: keep it there word for word.
const runsOnWorker = dir => {
  try { return fs.readFileSync(path.join(dir, 'index-watch.mjs'), 'utf8').includes('workerData?.role'); } catch { return false; }
};
// Runs the watcher of the copy of tools/ at dir on a worker, and each beat swaps it for the current copy's once a commit
// has replaced dir. The process ends with the watcher it runs.
function supervise(dir, argv) {
  const start = () => {
    const worker = new Worker(pathToFileURL(path.join(dir, 'index-watch.mjs')), { argv, workerData: { role: 'watch' } });
    worker.on('error', e => logError('index watcher', e));
    worker.on('exit', code => process.exit(code));
    return worker;
  };
  let worker = start();
  // The old watcher ends before the new one starts, so the two never beat the same row. A copy whose index-watch.mjs
  // can't run the watcher on a worker, as one from before this file did, which a checkout back to it makes current, is
  // left to the next session. A swap waits out a build of the generated files this process holds the lock of: ended
  // mid-build, it would leave the lock to a live pid, which the new watcher's builds skip.
  let refused = null;
  const beat = async () => {
    const current = superseded(dir, vaultPath());
    if (current && current !== refused && !heldBy(statePath('build.lock'), process.pid)) {
      if (!runsOnWorker(current)) refused = current;
      else {
        worker.removeAllListeners('exit');
        await worker.terminate();
        dir = current;
        worker = start();
      }
    }
    setTimeout(beat, BEAT_MS);
  };
  setTimeout(beat, BEAT_MS);
}

const role = isMainThread ? 'main' : workerData?.role;
if (role === 'build') buildIfChanged();
else {
  const { values } = parseArgs({ options: { parent: { type: 'string' }, build: { type: 'boolean' }, stop: { type: 'boolean' } } });
  const run = values.stop ? async () => stopIndex()
    : values.build ? buildIndex
    : role === 'watch' ? () => watchIndex({ parent: values.parent ? Number(values.parent) : null, onChange: later })
    : async () => supervise(toolsPath(), process.argv.slice(2));
  run().catch(e => {
    logError('index watcher', e);
    process.exit(1);
  });
}
