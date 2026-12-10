// The search index in .state/index/ (tools/lib/index.mjs), unless VAULT_INDEX=0:
//   node tools/index-watch.mjs [--parent <pid>]  keeps it current until the parent process exits; the MCP launcher runs it
//   node tools/index-watch.mjs --build           builds it, then exits
//   node tools/index-watch.mjs --stop            asks the running watcher to exit
// While it watches, it also builds the generated files once the notes stop changing for a moment: at thousands of notes a
// build outlasts session start's share of its hook, and a start that stopped one leaves it to here for up to an hour.
import { parseArgs } from 'node:util';
import { logError, skipIfLocked } from './lib/vault.mjs';
import { watchIndex, buildIndex, stopIndex } from './lib/index.mjs';
import { build } from './lib/build.mjs';
import { loadNotes, readDerived } from './lib/rules.mjs';
import { changedSinceBuild } from './lib/cache.mjs';

const QUIET_MS = 3000;

function buildIfChanged() {
  try {
    if (readDerived() && !changedSinceBuild(loadNotes(), null)) return;
    skipIfLocked(() => build({ waitMs: 0 }));
  } catch (e) {
    logError('background build', e);
  }
}

let timer = null;
const later = () => {
  clearTimeout(timer);
  timer = setTimeout(buildIfChanged, QUIET_MS);
};

const { values } = parseArgs({ options: { parent: { type: 'string' }, build: { type: 'boolean' }, stop: { type: 'boolean' } } });
const run = values.stop ? async () => stopIndex() : values.build ? buildIndex : () => watchIndex({ parent: values.parent ? Number(values.parent) : null, onChange: later });
run().catch(e => {
  logError('index watcher', e);
  process.exit(1);
});
