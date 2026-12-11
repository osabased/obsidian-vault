// The search index in .state/index/ (tools/lib/index.mjs), unless VAULT_INDEX=0:
//   node tools/index-watch.mjs [--parent <pid>]  keeps it current until the parent process exits; the MCP launcher runs it
//   node tools/index-watch.mjs --build           builds it, then exits
//   node tools/index-watch.mjs --stop            asks the running watchers, the one on standby included, to exit
// While it watches, it also builds the generated files once the notes stop changing for a moment: at thousands of notes a
// build outlasts session start's share of its hook, and a start that stopped one leaves it to here for up to an hour.
// The build runs on a worker thread: on the watcher's own it would stop the heartbeat for as long as it ran, and a hook
// that finds no heartbeat stats every note itself.
import { parseArgs } from 'node:util';
import { Worker, isMainThread } from 'node:worker_threads';
import { logError, skipIfLocked, toolsPath, vaultPath } from './lib/vault.mjs';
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
  const worker = new Worker(new URL(import.meta.url));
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

if (!isMainThread) buildIfChanged();
else {
  const { values } = parseArgs({ options: { parent: { type: 'string' }, build: { type: 'boolean' }, stop: { type: 'boolean' } } });
  const run = values.stop ? async () => stopIndex() : values.build ? buildIndex : () => watchIndex({ parent: values.parent ? Number(values.parent) : null, onChange: later });
  run().catch(e => {
    logError('index watcher', e);
    process.exit(1);
  });
}
