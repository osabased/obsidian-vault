import fs from 'node:fs';
import { vaultPath, writeText, writeJson, lf, statePath, withLock, skipIfLocked } from './vault.mjs';
import { loadNotes, liveRules, renderActive, renderIndex, readDerived, withDiskMemo } from './rules.mjs';
import { renderDecisions } from './picks.mjs';
import { renderQueue, queueLocked } from './queue.mjs';
import { markBuilt, changedSinceBuild, refStats } from './cache.mjs';
import { derive } from './sources.mjs';
import { renderChanges, changesLocked } from './changes.mjs';
import { refreshTldrs } from './tldr.mjs';

const render = notes => withDiskMemo(() => ({ 'active.md': renderActive(liveRules(notes)), 'index.md': renderIndex(notes), 'decisions.md': renderDecisions() }));

// queue.md is rendered and written under queue.lock, so it never overwrites a newer one a queue write left. A holder of
// the lock writes queue.md itself once its rows are in, so a build that finds the lock taken leaves queue.md to it rather
// than wait.
const writeQueueFile = () => skipIfLocked(() => queueLocked(() => stale({ 'queue.md': renderQueue() }, true), 0)) ?? [];
// changes.md the same way, under changes.lock, since a journal row writes it too.
const writeChangesFile = () => skipIfLocked(() => changesLocked(() => stale({ 'changes.md': renderChanges() }, true), 0)) ?? [];

function stale(files, write) {
  const out = [];
  for (const [name, text] of Object.entries(files)) {
    let current = '';
    try { current = lf(fs.readFileSync(vaultPath(name), 'utf8')); } catch {}
    if (current === text) continue;
    out.push(name);
    if (write) writeText(vaultPath(name), text);
  }
  return out;
}

// Obsidian's graph view colors a note by the first color group whose search matches it. The groups match on frontmatter
// rather than folders or topics, so new domains, topics and notes take a color with no edit here. graph.json is
// gitignored because Obsidian rewrites it on every zoom or drag, so build keeps the groups in it instead of a committed
// copy. The user's own groups go first and are kept, and a generated group the user recolored keeps its color.
const GRAPH_GROUPS = [
  ['[type:rule] [kind:taste]', 0x9ecbff],
  ['[type:rule] [kind:practice]', 0x4f8fe6],
  ['[type:rule] [kind:knowledge]', 0x1f4fa8],
  ['[type:page] [kind:topic]', 0xe5534b],
  ['[type:page] -[kind:topic]', 0x3fb950],
  ['path:/^(active|index|decisions|queue|log)\\.md$/ OR path:/^raw\\/refs\\//', 0x8b949e],
  ['path:/^(reference|docs)\\// OR path:/^(README|AGENTS)\\.md$/', 0xa371f7],
];

// A vault without .obsidian/ isn't opened in Obsidian, and a graph.json that doesn't parse is left for Obsidian to fix.
function writeGraph() {
  if (!fs.existsSync(vaultPath('.obsidian'))) return [];
  const file = vaultPath('.obsidian', 'graph.json');
  let text = '';
  let graph = {};
  try {
    text = fs.readFileSync(file, 'utf8');
    graph = JSON.parse(text);
  } catch (e) {
    if (e.code !== 'ENOENT') return [];
  }
  const had = Array.isArray(graph.colorGroups) ? graph.colorGroups : [];
  const ours = new Set(GRAPH_GROUPS.map(([q]) => q));
  const colorGroups = [
    ...had.filter(c => !ours.has(c?.query)),
    ...GRAPH_GROUPS.map(([query, rgb]) => ({ query, color: had.find(c => c?.query === query)?.color ?? { a: 1, rgb } })),
  ];
  if (JSON.stringify(colorGroups) === JSON.stringify(had)) return [];
  writeJson(file, { ...graph, colorGroups });
  return ['.obsidian/graph.json'];
}

// A corrupt derived.json is rewritten from raw/refs/ and the notes, which loses only the checks refresh recorded. Derive
// reads every copy in raw/refs/, so it is skipped while neither they nor the notes changed since the last build; apply
// writes copies first, so its chains are read afresh.
function writeDerived(notes, { apply, refs, chains }) {
  const file = statePath('derived.json');
  const old = readDerived();
  if (!apply && old && !changedSinceBuild(notes, null, refs)) return;
  const base = apply ? apply(old ?? {}) : old ?? {};
  const next = withDiskMemo(() => (apply ? derive(notes, base) : derive(notes, base, chains)));
  if (JSON.stringify(next) !== JSON.stringify(old)) writeJson(file, next);
}

// The generated files and the pages' TL;DRs that differ from the notes, written unless check is set, and
// .state/derived.json. Two builds at
// once could each read the notes before the other's note landed and write last without it, so a build that writes takes
// build.lock and reads the notes once it holds it; notes given are read only by a check. A build that can't take the lock
// within waitMs throws. apply runs under the lock first, given derived.json as it stands, and returns it with refresh's
// checks, after writing any copies under raw/refs/. A caller that holds refStats() or sourceChains() passes them as refs
// and chains so raw/refs/ isn't read twice; with apply, both are taken afresh once its copies are written.
export function build({ check = false, notes, waitMs = 60_000, apply, refs, chains } = {}) {
  if (check) {
    const all = notes ?? loadNotes();
    return [...stale({ ...render(all), 'queue.md': renderQueue(), 'changes.md': renderChanges() }, false), ...refreshTldrs(all, { check }).pages];
  }
  return withLock(statePath('build.lock'), () => {
    // The pages are read again once their TL;DRs land, which the cache keeps to the pages written.
    const first = loadNotes();
    const tldrs = refreshTldrs(first);
    const all = tldrs.pages.length ? loadNotes() : first;
    const out = [...tldrs.pages, ...stale(render(all), true), ...writeQueueFile(), ...writeChangesFile()];
    const before = apply ? null : (refs ?? refStats());
    writeDerived(all, { apply, refs: before, chains });
    // A page still settling, or one not reached in the hook's time, is left out of what was built, so the next session
    // start builds again and gives it its block.
    const waiting = new Set(tldrs.waiting);
    markBuilt(all.filter(n => !waiting.has(n.rel)), before ?? refStats());
    // Last, so a graph.json Obsidian holds open can't stop the notes' build.
    return [...out, ...writeGraph()];
  }, { waitMs });
}
