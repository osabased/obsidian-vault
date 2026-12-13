import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, pageNote as page, sourcePage, sessionId, editFile as edit, prompt, sectionOf, cleanEnv } from './fixture.mjs';

const pushed = opts => page({ kind: 'concept', ...opts });
const usageRows = v => {
  const dir = v.at('.state', 'usage');
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).sort()
    .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
};
const used = (v, via) => usageRows(v).filter(r => r.via === via).flatMap(r => r.keys);
const read = (v, sid, file, cwd = v.project) => v.hook('read-call', {
  session_id: sid, cwd, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: file },
});
const day = (ago, d = new Date()) => {
  const x = new Date(d);
  x.setDate(x.getDate() - ago);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const writeUsage = (v, rows) => {
  for (const r of rows) {
    const file = v.at('.state', 'usage', `${r.at.slice(0, 7)}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(r)}\n`);
  }
};
const created = (text, d) => text.replace('created: 2026-10-01', `created: ${d}`);
const SECTION = 'Pages no session was served or opened';
const bloat = (v, args = ['status']) => sectionOf(v.run('review.mjs', args).stdout, SECTION) ?? [];

test('a page a prompt points to is recorded as used, by its key, once per pointer', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-types.md', pushed({ keywords: ['strict mode'] }));
  prompt(v, sessionId(), 'turn on strict mode here');
  assert.deepEqual(used(v, 'pointer'), ['glim/zq-types']);
  const [row] = usageRows(v);
  assert.match(row.at, /^\d{4}-\d\d-\d\d$/);
  assert.equal(row.vault, undefined, 'a project session is no vault-folder session');
});

test('a page an edit refusal points to is recorded as used', t => {
  const v = makeVault(t);
  v.write('wiki/glim/layout/shop-layout.md', pushed({ topic: 'layout', applies_to: ['src/ui/**'] }));
  edit(v, sessionId(), 'src/ui/shop.zq');
  assert.deepEqual(used(v, 'pointer'), ['glim/shop-layout']);
});

test('the pages a prompt brings excerpts from are recorded as used', t => {
  const v = makeVault(t, { config: { delivery: { promptExcerpts: 6000 } } });
  v.write('wiki/glim/code/zq-types.md', pushed({ body: ['## Strict mode', 'Strict mode rejects an implicit any; turn it on with the zq strict flag.'] }));
  v.write('wiki/glim/code/zq-net.md', pushed({ body: ['## Ports', 'The server listens on port 4000.'] }));
  v.hook('prompt', { session_id: sessionId(), cwd: v.project, prompt: 'how does the checker treat strict mode flags', hook_event_name: 'UserPromptSubmit' });
  assert.deepEqual(used(v, 'excerpt'), ['glim/zq-types']);
});

test('the pages a lookup seeds sections from are recorded as used', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-types.md', pushed({ body: ['## Strict mode', 'Strict mode rejects an implicit any; turn it on with the zq strict flag.'] }));
  v.write('wiki/glim/code/zq-net.md', pushed({ body: ['## Ports', 'The server listens on port 4000 unless told otherwise.'] }));
  v.hook('lookup-call', {
    session_id: sessionId(), cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Agent',
    tool_input: { subagent_type: 'obsidian-vault:vault-lookup', description: 'vault lookup', prompt: 'How does strict mode treat an implicit any?' },
  });
  assert.deepEqual(used(v, 'lookup'), ['glim/zq-types']);
});

test('the search tool records the notes it shows, and a note read as opened', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/fade-easing.md', pushed({ summary: "'How fades ease.'" }));
  v.write('wiki/glim/code/colors.md', pushed({ body: ['Nothing on the subject.'] }));
  assert.equal(v.run('search.mjs', ['easing']).code, 0);
  assert.deepEqual(used(v, 'search'), ['glim/fade-easing']);
  assert.equal(v.run('search.mjs', ['--json'], { input: { note: 'glim/colors' } }).code, 0);
  assert.deepEqual(used(v, 'note'), ['glim/colors']);
});

test('a Read of a page or a saved source is recorded as opened, and a Read of any other file writes nothing', t => {
  const v = makeVault(t);
  const sid = sessionId();
  const file = v.write('wiki/glim/code/zq-types.md', pushed({}));
  const src = v.write('raw/refs/zq-guide.md', '---\nurl: https://example.com/zq\nfetched: 2026-10-01\n---\nThe guide.\n');
  assert.equal(read(v, sid, file), null, 'a Read is never refused or given context');
  assert.equal(read(v, sid, src.replace(/\\/g, '/')), null);
  assert.equal(read(v, sid, path.join(v.project, 'src', 'a.zq')), null);
  assert.equal(read(v, sid, v.at('index.md')), null);
  assert.deepEqual(used(v, 'read'), ['glim/zq-types', 'raw/refs/zq-guide.md']);
});

test('a Read of a page through a path spelled in another case is recorded by the page\'s key', { skip: !['win32', 'darwin'].includes(process.platform) && 'the file system tells case apart' }, t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-types.md', pushed({}));
  read(v, sessionId(), v.at('Wiki', 'Glim', 'Code', 'ZQ-Types.md'));
  assert.deepEqual(used(v, 'read'), ['glim/zq-types']);
});

test('tidy drops the usage months past the window and a month, keeping the row that starts the clock', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-types.md', created(pushed({}), day(300)));
  writeUsage(v, [
    { at: day(200), via: 'read', keys: ['glim/old'], vault: true },
    { at: day(100), via: 'read', keys: ['glim/vault-only'], vault: true },
    { at: day(100), via: 'read', keys: ['glim/first'] },
    { at: day(100), via: 'pointer', keys: ['glim/second'] },
    { at: day(3), via: 'read', keys: ['glim/recent'] },
  ]);
  v.startSession(sessionId());
  const files = fs.readdirSync(v.at('.state', 'usage')).sort();
  assert.deepEqual(files, [`${day(100).slice(0, 7)}.jsonl`, `${day(3).slice(0, 7)}.jsonl`]);
  assert.deepEqual(usageRows(v).map(r => r.keys[0]), ['glim/first', 'glim/recent']);
  const listed = bloat(v).join('\n');
  assert.match(listed, /glim\/zq-types/, listed);
  assert.doesNotMatch(listed, /Usage recorded since|No usage recorded/, 'the window still counts as covered');
});

test('a session in the vault folder is marked so, since upkeep and review open pages there', t => {
  const v = makeVault(t);
  read(v, sessionId(), v.write('wiki/glim/code/zq-types.md', pushed({})), v.root);
  assert.deepEqual(usageRows(v).map(r => [r.via, r.vault]), [['read', true]]);
});

test("a usage write that fails costs the hook nothing and logs no error", t => {
  const v = makeVault(t);
  v.write('.state/usage', 'not a folder');
  const file = v.write('wiki/glim/code/zq-types.md', pushed({ keywords: ['strict mode'] }));
  assert.equal(read(v, sessionId(), file), null);
  assert.match(prompt(v, sessionId(), 'turn on strict mode here')?.hookSpecificOutput?.additionalContext ?? '', /glim\/zq-types/);
});

test('status waits until usage has been recorded for the whole window before it lists any page', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-types.md', pushed({}));
  assert.deepEqual(bloat(v), ['No usage recorded yet: pages are listed once it covers 30 days.']);
  writeUsage(v, [{ at: day(40), via: 'read', keys: ['glim/other'], vault: true }]);
  assert.deepEqual(bloat(v), ['No usage recorded yet: pages are listed once it covers 30 days.'], "the vault folder's rows don't start the clock");
  writeUsage(v, [{ at: day(3), via: 'read', keys: ['glim/other'] }]);
  assert.deepEqual(bloat(v), [`Usage recorded since ${day(3)}: pages are listed from ${day(-27)}, once it covers 30 days.`]);
});

test('status lists the pages older than the window that nothing served or opened in it, with what to do for each', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/code.md', page({ kind: 'topic' }));
  v.write('wiki/glim/code/zq-types.md', pushed({}));
  v.write('wiki/glim/code/zq-net.md', pushed({}));
  v.write('wiki/glim/code/zq-fresh.md', created(pushed({}), day(5)));
  v.write('wiki/glim/layout/grid.md', pushed({ topic: 'layout' }));
  v.write('wiki/glim/code/zq-moved.md', pushed({ extra: ['moved_from: glim/zq-old'] }));
  v.write('wiki/glim/code/zq-vaulted.md', pushed({}));
  v.write('raw/refs/zq-guide.md', '---\nurl: https://example.com/zq\nfetched: 2026-10-01\n---\nThe guide.\n');
  v.write('wiki/glim/code/zq-guide.md', sourcePage({ source: 'raw/refs/zq-guide.md' }));
  v.write('raw/refs/zq-spec.md', '---\nurl: https://example.com/spec\nfetched: 2026-10-01\n---\nThe spec.\n');
  v.write('wiki/glim/code/zq-spec.md', sourcePage({ source: 'raw/refs/zq-spec.md' }));
  writeUsage(v, [
    { at: day(60), via: 'read', keys: ['glim/zq-net'] },
    { at: day(10), via: 'pointer', keys: ['glim/code'] },
    { at: day(9), via: 'lookup', keys: ['glim/zq-types', 'raw/refs/zq-guide.md'] },
    { at: day(8), via: 'search', keys: ['glim/zq-old'] },
    { at: day(7), via: 'read', keys: ['glim/zq-vaulted'], vault: true },
  ]);
  const listed = bloat(v);
  assert.equal(listed[0], '4 pages: 3 concept, 1 source.');
  const line = key => listed.find(l => l.startsWith(`- ${key} `));
  assert.match(line('glim/zq-net'), /: merge into glim\/code$/, 'used only before the window, and its topic has a page');
  assert.match(line('glim/grid'), /: delete with the user's yes$/, 'no topic page to merge it into');
  assert.match(line('glim/zq-vaulted'), /merge into glim\/code/, "the vault folder's own reads don't count");
  assert.match(line('glim/zq-spec'), /: delete with the user's yes; raw\/ keeps the source$/);
  for (const key of ['glim/code', 'glim/zq-types', 'glim/zq-fresh', 'glim/zq-moved', 'glim/zq-guide']) assert.equal(line(key), undefined, key);
  const shorter = makeVault(t, { config: { pages: { unusedAfterDays: 5 } } });
  shorter.write('wiki/glim/code/zq-types.md', pushed({}));
  writeUsage(shorter, [{ at: day(6), via: 'read', keys: ['glim/zq-types'] }]);
  assert.deepEqual(bloat(shorter), ['1 page: 1 concept.', '- glim/zq-types (concept, created 2026-10-01): delete with the user\'s yes']);
});

test('status lists at most 20 unused pages and names the command that lists them all', t => {
  const v = makeVault(t);
  for (let i = 0; i < 25; i++) v.write(`wiki/glim/code/zq-part-${String(i).padStart(2, '0')}.md`, pushed({}));
  writeUsage(v, [{ at: day(40), via: 'read', keys: ['glim/none'] }]);
  const listed = bloat(v);
  assert.equal(listed.filter(l => l.startsWith('- ')).length, 20);
  assert.equal(listed.at(-1), `5 more: ${v.command('review.mjs', 'unused')} lists them all.`);
  const all = v.run('review.mjs', ['unused']);
  assert.equal(all.code, 0, all.stderr);
  assert.equal(all.stdout.split('\n').filter(l => l.startsWith('- ')).length, 25);
});

// Hooks run from the .live copy in project sessions, so the search tool's rows from there are no vault-folder rows.
test('a search run from the .live copy is no vault-folder search, and one from the working tools is', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/fade-easing.md', pushed({ summary: "'How fades ease.'" }));
  v.makeLive();
  const live = spawnSync(process.execPath, [v.at(...v.live('search.mjs').split('/')), 'easing'], { cwd: v.root, env: cleanEnv(), encoding: 'utf8' });
  assert.equal(live.status, 0, live.stderr);
  v.run('search.mjs', ['easing']);
  assert.deepEqual(usageRows(v).map(r => r.vault ?? false), [false, true]);
});
