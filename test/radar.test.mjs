import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { makeVault, serve, sha256, withFields, sessionId, sourcePage } from './fixture.mjs';

// The vault keeping itself current: refresh takes in the next pages of a numbered series the day they're published, and
// the first session of the day starts the radar, which runs refresh and takes in what it found.

const DAY = 864e5;

test('refresh saves the next pages of a numbered series as new sources, once', async t => {
  // Like create.roblox.com, the notes come as Next.js page data, which the browser renders; the HTML holds only the menus.
  const data = n => JSON.stringify({ props: { pageProps: { navigation: [{ title: 'Some menu entry of the site' }], data: { releaseNoteContents: {
    title: `Release notes for ${n}`, content: [{ ReleaseNotesText: `Adds Thing${n}.Shiny to every part.`, ReleaseNotesType: 'Improvements', Status: 'Pending', anchorId: 'note-75b71efd1a0bd55e' }],
  } } } } });
  const page = n => `<!DOCTYPE html><html><body><nav>Docs menu</nav><script id="__NEXT_DATA__" type="application/json">${data(n)}</script></body></html>`;
  const server = await serve(t, {
    '/notes/release-1': { body: page(1) },
    '/notes/release-2': { body: page(2), etag: '"r2"' },
    '/notes/release-3': { body: page(3) },
    // A site that answers a page that doesn't exist with a page of its own, so no number ends its series.
    '/soft/page-1': { body: 'Page one of the soft site.' },
    '/soft/page-2': { body: 'Not found.' },
    '/soft/page-1000001': { body: 'Not found.' },
  });
  const series = server.url('/notes/release-{n}');
  const soft = server.url('/soft/page-{n}');
  const v = makeVault(t, { config: { refresh: { series: [series, soft] } } });
  v.write('raw/refs/notes-release-1.md', withFields({ url: server.url('/notes/release-1'), fetched: '2026-10-01', sha256: sha256(page(1)) }, page(1)));
  v.write('raw/refs/soft-page-1.md', withFields({ url: server.url('/soft/page-1'), fetched: '2026-10-01', sha256: sha256('Page one of the soft site.') }, 'Page one of the soft site.'));
  const r = await v.runAsync('refresh.mjs', []);
  assert.equal(r.code, 0, r.stderr);
  const found = r.stdout.split('\n').filter(l => l.startsWith('new '));
  assert.equal(found.length, 2, r.stdout);
  assert.ok(found[0].startsWith(`new ${server.url('/notes/release-2')}: raw/refs/notes-release-2.md`), r.stdout);
  assert.ok(found[1].startsWith(`new ${server.url('/notes/release-3')}: raw/refs/notes-release-3.md`), r.stdout);
  assert.ok(r.stdout.includes(`failed series ${soft}: `), r.stdout);
  const saved = v.read('raw/refs/notes-release-2.md');
  assert.match(saved, /^sha256: /m);
  assert.match(saved, /^etag: /m);
  assert.ok(saved.endsWith(page(2)), saved);
  const text = v.read(found[0].match(/, as text (\S+)/)[1]);
  assert.match(text, /^Adds Thing2\.Shiny to every part\. \(Improvements, Pending\)$/m, text);
  assert.doesNotMatch(text, /menu entry|note-75b/, text);

  const again = await v.runAsync('refresh.mjs', []);
  assert.equal(again.code, 0, again.stderr);
  assert.ok(!again.stdout.split('\n').some(l => l.startsWith('new ')), `a second run took a page in again:\n${again.stdout}`);
});

test('refresh saves the first posts of a forum category\'s new topics as new sources, once', async t => {
  const topic = (id, slug, extra = {}) => ({ id, slug, title: `Topic ${id}`, created_at: '2026-12-16T23:59:34.000Z', pinned: false, ...extra });
  const listing = JSON.stringify({ topic_list: { topics: [
    topic(5, 'about-the-category', { pinned: true }), topic(103, 'third-news'), topic(102, 'second-news'), topic(101, 'first-news'), topic(100, 'old-news'), topic(99, 'older-news'),
  ] } });
  const server = await serve(t, {
    '/c/news/7.json': { body: listing },
    '/raw/102/1': { body: 'Second news post.' },
    '/raw/103/1': { body: 'Third news post.' },
  });
  const feed = server.url('/c/news/7.json');
  const v = makeVault(t, { config: { refresh: { feeds: [{ url: feed, prefix: 'forum-' }] } } });
  // 101 was saved, so the posts before it are history.
  for (const [id, slug] of [[99, 'older-news'], [101, 'first-news']]) {
    v.write(`raw/refs/forum-${slug}.md`, withFields({ url: server.url(`/raw/${id}/1`), fetched: '2026-10-01', sha256: sha256(`Post ${id}.`) }, `Post ${id}.`));
  }
  const r = await v.runAsync('refresh.mjs', []);
  assert.equal(r.code, 0, r.stderr);
  const found = r.stdout.split('\n').filter(l => l.startsWith('new '));
  assert.deepEqual(found.map(l => l.split(',')[0]), [
    `new ${server.url('/raw/102/1')}: raw/refs/forum-second-news.md`,
    `new ${server.url('/raw/103/1')}: raw/refs/forum-third-news.md`,
  ], r.stdout);
  const saved = v.read('raw/refs/forum-second-news.md');
  assert.match(saved, /^title: '?Topic 102'?$/m);
  assert.match(saved, /^published: '?2026-12-16'?$/m);
  assert.ok(saved.endsWith('Second news post.'), saved);

  const again = await v.runAsync('refresh.mjs', []);
  assert.equal(again.code, 0, again.stderr);
  assert.ok(!again.stdout.split('\n').some(l => l.startsWith('new ')), `a second run took a post in again:\n${again.stdout}`);
  assert.match(v.read('raw/refs/forum-second-news.md'), /^title: '?Topic 102'?$/m);
});

// The check runs as a process of its own; this waits for a record newer than the one before.
async function checked(v, before = null) {
  const at = () => (v.exists('.state/radar.json') ? JSON.parse(v.read('.state/radar.json')).at : null);
  for (let i = 0; i < 300 && (at() === null || at() === before); i++) await new Promise(r => setTimeout(r, 100));
  assert.ok(at() !== null && at() !== before, 'the radar check never wrote its record');
}

// The next day, as the claims in lint.json read it.
function nextDay(v) {
  const yesterday = new Date(Date.now() - DAY);
  const day = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  v.write('.state/lint.json', `${JSON.stringify({ ...JSON.parse(v.read('.state/lint.json')), radar: day })}\n`);
  const record = JSON.parse(v.read('.state/radar.json'));
  v.write('.state/radar.json', `${JSON.stringify({ ...record, ...(record.handed ? { handed: day } : {}) })}\n`);
  return record.at;
}

test('the first session of the day checks a watched series without a model, and the next starts the radar only on what it found', async t => {
  const page = n => `Release notes for ${n}: adds Thing${n}.`;
  const server = await serve(t, { '/notes/release-1': { body: page(1) }, '/notes/release-2': { body: page(2) } });
  const v = makeVault(t, { config: { refresh: { series: [server.url('/notes/release-{n}')] } } });
  v.write('raw/refs/notes-release-1.md', withFields({ url: server.url('/notes/release-1'), fetched: '2026-10-01', sha256: sha256(page(1)) }, page(1)));
  v.write('.state/lint.json', `${JSON.stringify({ at: new Date(Date.now() - DAY).toISOString(), errors: 0 })}\n`);
  const first = v.startSession(sessionId())?.hookSpecificOutput.additionalContext ?? '';
  assert.doesNotMatch(first, /radar/, 'the first session started an agent before the check found anything');
  await checked(v);
  const next = v.startSession(sessionId())?.hookSpecificOutput.additionalContext ?? '';
  assert.match(next, /Start the vault's radar now in a background subagent/, next);
  assert.match(next, /Radar in `[^`]+\/\.claude\/skills\/lint\/SKILL\.md`/, next);
  assert.ok(next.includes(`new ${server.url('/notes/release-2')}: raw/refs/notes-release-2.md`), next);
  const later = v.startSession(sessionId())?.hookSpecificOutput.additionalContext ?? '';
  assert.doesNotMatch(later, /radar/, 'the radar started twice for one find');

  // That session never started the agent, so the next day's first session offers the page again, once; once a source
  // page names it, no more.
  let before = nextDay(v);
  const again = v.startSession(sessionId())?.hookSpecificOutput.additionalContext ?? '';
  assert.ok(again.includes(`new ${server.url('/notes/release-2')}: raw/refs/notes-release-2.md`), `a find no one took in wasn't offered again: ${again}`);
  await checked(v, before);
  assert.doesNotMatch(v.startSession(sessionId())?.hookSpecificOutput.additionalContext ?? '', /radar/, 'a find was offered twice in a day');
  v.write('wiki/glim/code/notes-release-2.md', sourcePage({ source: 'raw/refs/notes-release-2.md' }));
  before = nextDay(v);
  const done = v.startSession(sessionId())?.hookSpecificOutput.additionalContext ?? '';
  assert.doesNotMatch(done, /radar/, 'a find a source page names was offered again');
  await checked(v, before);
});

test('a radar check that finds nothing starts no agent', async t => {
  const server = await serve(t, { '/notes/release-1': { body: 'Release notes for 1.' } });
  const v = makeVault(t, { config: { refresh: { series: [server.url('/notes/release-{n}')] } } });
  v.write('raw/refs/notes-release-1.md', withFields({ url: server.url('/notes/release-1'), fetched: '2026-10-01', sha256: sha256('Release notes for 1.') }, 'Release notes for 1.'));
  v.startSession(sessionId());
  await checked(v);
  const next = v.startSession(sessionId())?.hookSpecificOutput.additionalContext ?? '';
  assert.doesNotMatch(next, /radar/, next);
});

test('lint warns of a source saved days ago that no source page takes in', async t => {
  const v = makeVault(t);
  const old = new Date(Date.now() - 3 * DAY);
  for (const name of ['left', 'paged', 'fresh']) v.write(`raw/refs/${name}.md`, `The ${name} source.`);
  for (const name of ['left', 'paged']) fs.utimesSync(v.at('raw', 'refs', `${name}.md`), old, old);
  v.write('wiki/glim/code/paged.md', sourcePage({ source: 'raw/refs/paged.md' }));
  const found = (await v.import('lib/lint.mjs')).lint().filter(f => f.file.startsWith('raw/refs/')).map(f => f.file);
  assert.deepEqual(found, ['raw/refs/left.md']);
});
