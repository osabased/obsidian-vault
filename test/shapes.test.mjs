// Every shape of note and row that the user's real vault held when test/census.mjs last ran must still be read by the
// current tools. The shapes hold no user text; this test fills each with dummy values and runs the tools over them.
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault } from './fixture.mjs';

const shapes = JSON.parse(fs.readFileSync(new URL('./fixtures/shapes.json', import.meta.url), 'utf8'));

const DAY = '2026-01-01';
const TS = i => `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.${String(Math.floor(i / 60)).padStart(3, '0')}Z`;
const BY_KEY = {
  domain: 'd1', topic: 't1', summary: 'A summary.', source: 'https://example.com/s', compares: 'd1/s0', also: 'raw/refs/also.md',
  keywords: 'kw', aliases: 'al', session: 'aaaaaaaa-0000-4000-8000-000000000000', key: 'd1/s0', project: 'C:/proj/p',
};

// A dummy value for a type from the census; key picks a value a field needs to mean something.
function dummy(t, key) {
  if (typeof t === 'string') {
    if (t.startsWith('enum(')) return t.slice(5, -1) === 'other' ? 'zzz' : t.slice(5, -1);
    if (t === 'day') return DAY;
    if (t === 'ts') return TS(0);
    if (t === 'num') return 1;
    if (t === 'bool') return true;
    if (t === 'null') return null;
    if (t === 'empty') return '';
    if (t === 'list') return [];
    if (t === 'map') return {};
    return BY_KEY[key] ?? 'dummy';
  }
  if (t.list) return t.list.length ? [dummy(t.list[0], key)] : [];
  return Object.fromEntries(Object.entries(t.map).map(([k, v]) => [k, dummy(v, k)]));
}

// The value as written for the style the real note used.
function yaml(key, value, style) {
  const q = s => JSON.stringify(s);
  const flow = x => (typeof x === 'string' ? q(x) : Array.isArray(x) ? `[${x.map(flow).join(', ')}]` : x && typeof x === 'object' ? `{${Object.entries(x).map(([k, v]) => `${k}: ${flow(v)}`).join(', ')}}` : String(x));
  if (Array.isArray(value) && style === 'block-list' && value.length) return [`${key}:`, ...value.map(x => `  - ${flow(x)}`)];
  if (value && typeof value === 'object' && !Array.isArray(value) && style === 'block-map' && Object.keys(value).length) return [`${key}:`, ...Object.entries(value).map(([k, v]) => `  ${k}: ${flow(v)}`)];
  if (typeof value === 'string' && style === 'sq') return [`${key}: '${value.replace(/'/g, "''")}'`];
  if (typeof value === 'string' && style === 'dq') return [`${key}: ${q(value)}`];
  if (typeof value === 'string' && style === 'plain') return [`${key}: ${value}`];
  return [`${key}: ${flow(value)}`];
}

function noteText(shape) {
  if (!shape.ok) return 'no frontmatter\n';
  const vals = {};
  const lines = Object.entries(shape.keys).flatMap(([k, { t, style }]) => {
    vals[k] = dummy(t, k);
    return yaml(k, vals[k], style);
  });
  const body = [
    ...shape.ruleLines.map(w => `**${w}:** dummy`),
    ...shape.headings.map(h => `\n## ${h === 'other' ? 'Other' : h}\n`),
  ];
  let text = ['---', ...lines, '---', '', ...body, ''].join('\n');
  if (shape.crlf) text = text.replace(/\n/g, '\r\n');
  if (shape.bom) text = `﻿${text}`;
  return { text, vals };
}

const noteCases = shapes.notes.map((shape, i) => ({ shape, i, ...noteText(shape) }));

test('every note shape the real vault held loads and lints without a format error', async t => {
  const v = makeVault(t, { domain: 'd1', topics: ['t1'] });
  v.write('raw/refs/also.md', '---\nurl: https://example.com/a\nfetched: 2026-01-01\n---\ntext\n');
  const rels = noteCases.map(c => {
    const topic = c.vals.topic === undefined ? 'general' : 't1';
    const rel = `wiki/d1/${topic}/s${c.i}.md`;
    v.write(rel, c.text, { misplaced: true });
    return rel;
  });
  const { loadNotes } = await v.import('lib/rules.mjs');
  const { lint } = await v.import('lib/lint.mjs');
  const notes = new Map(loadNotes().map(n => [n.rel, n]));
  const found = lint(loadNotes());
  const failures = [];
  noteCases.forEach((c, i) => {
    const n = notes.get(rels[i]);
    const why = [];
    if (!n) why.push('not loaded');
    else {
      if (!n.ok) why.push('frontmatter not read');
      for (const [k, want] of Object.entries(c.vals)) {
        if (n.data[k] === undefined || JSON.stringify(n.data[k]) !== JSON.stringify(want)) why.push(`key ${k} read as ${JSON.stringify(n.data[k])}, wrote ${JSON.stringify(want)}`);
      }
      for (const k of ['applies_to', 'triggers', 'keywords', 'tools']) {
        if (Array.isArray(c.vals[k]) && JSON.stringify(n[k]) !== JSON.stringify(c.vals[k])) why.push(`list ${k} read as ${JSON.stringify(n[k])}`);
      }
      if (c.vals.type !== undefined && n.type !== c.vals.type) why.push(`type ${n.type}`);
      if (c.vals.kind !== undefined && n.kind !== c.vals.kind) why.push(`kind ${n.kind}`);
      if (c.vals.summary !== undefined && n.summary !== c.vals.summary) why.push('summary lost');
      if (c.vals.topic !== undefined && n.topic !== 't1') why.push('topic lost');
    }
    for (const f of found) if (f.level === 'error' && f.file === rels[i]) why.push(`lint error: ${f.msg}`);
    if (why.length) failures.push(`shape ${c.i} (${rels[i]}): ${why.join('; ')}`);
  });
  // The generated files are never built in this vault, so lint calls them stale.
  const stray = found.filter(f => f.level === 'error' && !rels.includes(f.file) && !/^(active|index|decisions|queue|changes)\.md$/.test(f.file));
  assert.deepEqual(failures, [], `${failures.length} of ${noteCases.length} note shapes failed`);
  assert.deepEqual(stray.map(f => `${f.file}: ${f.msg}`), [], 'errors outside the shape notes');
});

// A decision row names the queue entry it closes, so the test can check that it does.
const FOLDERS = ['inbox', 'picks', 'queue', 'changes'];
const rowCases = shapes.rows.map((shape, i) => {
  const row = Object.fromEntries(Object.entries(shape.keys).map(([k, t]) => [k, dummy(t, k)]));
  row.id = `${{ inbox: 'a', picks: 'q', queue: 'u', changes: 'c' }[shape.dir]}-${String(i).padStart(8, '0')}`;
  row.at = TS(i);
  return { shape, i, row };
});

const target = rowCases.find(c => c.shape.dir === 'queue' && !('decides' in c.shape.keys));
for (const c of rowCases) if (c.shape.dir === 'queue' && 'decides' in c.shape.keys) c.row.decides = target.row.id;

test('every row shape the real vault held is read by the row readers and the files built from them', async t => {
  const v = makeVault(t, { domain: 'd1', topics: ['t1'] });
  for (const dir of FOLDERS) {
    const mine = rowCases.filter(c => c.shape.dir === dir);
    v.write(`raw/${dir}/2026-01-01-shapes.jsonl`, `${mine.map(c => JSON.stringify(c.row)).join('\n')}\n`);
  }
  const vault = await v.import('lib/vault.mjs');
  const picks = await v.import('lib/picks.mjs');
  const queue = await v.import('lib/queue.mjs');
  const changes = await v.import('lib/changes.mjs');
  const read = { inbox: vault.proposalRows(), picks: vault.pickRows(), queue: vault.queueRows(), changes: vault.changeRows() };
  const failures = [];
  for (const c of rowCases) {
    const got = read[c.shape.dir].find(r => r.id === c.row.id);
    if (!got) failures.push(`row shape ${c.i} (${c.shape.dir}) not returned`);
    else if (JSON.stringify(got) !== JSON.stringify(c.row)) failures.push(`row shape ${c.i} (${c.shape.dir}) changed on reading`);
  }
  // The consumers that turn rows into text must take every row without throwing.
  for (const [name, fn] of [
    ['renderDecisions', () => picks.renderDecisions(picks.subjectRows(read.picks))],
    ['renderQueue', () => queue.renderQueue(read.queue)],
    ['openEntries', () => queue.openEntries(read.queue)],
    ['renderChanges', () => changes.renderChanges()],
  ]) {
    try { fn(); } catch (e) { failures.push(`${name} threw: ${e.message}`); }
  }
  const open = queue.openEntries(read.queue);
  if (open.some(r => r.decides)) failures.push('a decision row is listed as an open entry');
  const subjects = read.picks.filter(r => typeof r.subject === 'string' && r.subject).length;
  if (picks.subjectRows(read.picks).length !== subjects) failures.push('subjectRows dropped a pick that has a subject');
  const closes = rowCases.some(c => c.shape.dir === 'queue' && ['kept', 'dropped'].includes(c.row.decision));
  if (closes && queue.openEntries(read.queue).some(r => r.id === target.row.id)) failures.push('a decision row no longer closes its queue entry');
  const { lint } = await v.import('lib/lint.mjs');
  for (const f of lint().filter(f => f.level === 'error' && f.file.startsWith('raw/'))) failures.push(`lint error ${f.file}: ${f.msg}`);
  assert.deepEqual(failures, [], `${failures.length} row failures of ${rowCases.length} shapes`);
});
