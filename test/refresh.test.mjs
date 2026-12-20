import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sessionId, filesUnder, ruleNote, sourcePage, sha256, sectionOf, withFields, serve, gitRepo, cleanEnv, LEDGER_GUIDE } from './fixture.mjs';
import { today } from '../tools/lib/vault.mjs';

// What refresh does to raw/refs/ and .state/derived.json (design §8 item 4). Every server is one the test starts on
// 127.0.0.1, and every git source a repository in a temp folder.

const derived = v => JSON.parse(v.read('.state/derived.json'));
const lines = r => r.stdout.trimEnd().split('\n');
const refresh = async (v, opts) => {
  const r = await v.runAsync('refresh.mjs', opts?.args ?? ['--all'], opts);
  assert.equal(r.code, 0, `refresh exited ${r.code}: ${r.stderr}`);
  return r;
};
const saved = (v, rel, fields, body) => v.write(rel, withFields(fields, body));
const knowledgeRule = (domain, ref, quote, extra = []) => ruleNote({
  domain, topic: 'code', kind: 'knowledge', basis: 'source', applies_to: ['src/**'], extra: ['as_of: 2026-10-01', ...extra],
  doLine: 'Use what the source says.', notLine: 'Guess.', because: 'The source says so.',
  evidence: [`- 2026-10-01 · source · session 1a2b3c4d · ${ref} · dated 2026-10-01 · "${quote}" (a-00000009)`],
});

async function closedPort() {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('each failed URL check records its reason, keeps checked and writes nothing under raw/', async t => {
  const server = await serve(t, {
    '/hang': { hang: true },
    '/moved': { status: 301, location: '/elsewhere' },
    '/big': { body: 'x'.repeat(200) },
    '/latin': { body: Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]) },
  });
  const v = makeVault(t, { config: { refresh: { timeoutSeconds: 1, maxBytes: 64 } } });
  const urls = {
    closed: `http://127.0.0.1:${await closedPort()}/gone`, hang: server.url('/hang'), missing: server.url('/missing'),
    moved: server.url('/moved'), big: server.url('/big'), latin: server.url('/latin'),
  };
  for (const [name, url] of Object.entries(urls)) saved(v, `raw/refs/${name}.md`, { url, fetched: '2026-10-01', sha256: sha256('Old text.\n') }, 'Old text.\n');
  const before = filesUnder(v, 'raw');
  const r = await refresh(v);
  const reasons = {
    closed: 'fetch failed: ECONNREFUSED', hang: 'no answer in 1 s', missing: 'HTTP 404', moved: `redirected to ${server.url('/elsewhere')}. If that is the same page, save it again from there as a new file in raw/refs/`,
    big: 'body over 64 bytes', latin: "body isn't UTF-8 text",
  };
  for (const [name, why] of Object.entries(reasons)) {
    assert.ok(lines(r).includes(`failed ${urls[name]}: ${why}`), `no failed line for ${name}:\n${r.stdout}`);
    const got = derived(v).sources[urls[name]];
    assert.deepEqual([got.result, got.why, got.checked], ['failed', why, '2026-10-01'], name);
  }
  assert.equal(lines(r).at(-1), '6 sources: 0 unchanged, 0 changed, 0 baseline, 6 failed. 0 notes unverified.');
  assert.deepEqual(filesUnder(v, 'raw'), before, 'a failed check wrote under raw/');
  const failed = sectionOf(v.run('review.mjs', ['status']).stdout, 'Source checks that failed') ?? [];
  assert.ok(failed.includes(`- ${urls.missing}: last checked 2026-10-01 · HTTP 404`), failed.join('\n'));
  assert.equal(failed.length, 6);
});

test('each failed git check records its reason and writes nothing under raw/', async t => {
  const repo = gitRepo(t, { 'docs/a.md': 'Alpha.\n', 'docs/b.md': 'Beta.\n' });
  const v = makeVault(t);
  saved(v, 'raw/refs/a.md', { repo: repo.dir, path: 'docs/a.md', commit: 'f'.repeat(40), fetched: '2026-10-01' }, 'Alpha.\n');
  saved(v, 'raw/refs/b.md', { repo: repo.dir, path: 'docs/b.md', commit: repo.commit, fetched: '2026-10-01' }, 'Beta.\n');
  const removed = repo.change({ 'docs/b.md': null });
  const before = filesUnder(v, 'raw');
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-nogit-'));
  t.after(() => fs.rmSync(bare, { recursive: true, force: true }));
  const pathKey = Object.keys(process.env).find(k => /^path$/i.test(k)) ?? 'PATH';
  let r = await refresh(v, { env: { [pathKey]: bare } });
  assert.ok(lines(r).includes(`failed ${repo.dir} docs/a.md: git not found`), r.stdout);
  assert.ok(lines(r).includes(`failed ${repo.dir} docs/b.md: git not found`), r.stdout);
  r = await refresh(v);
  assert.ok(lines(r).includes(`failed ${repo.dir} docs/a.md: commit ${'f'.repeat(40)} isn't in ${repo.dir}`), r.stdout);
  assert.ok(lines(r).includes(`failed ${repo.dir} docs/b.md: docs/b.md is gone at ${removed.slice(0, 8)}`), r.stdout);
  assert.equal(derived(v).sources[`${repo.dir} docs/b.md`].checked, '2026-10-01');
  assert.deepEqual(filesUnder(v, 'raw'), before, 'a failed check wrote under raw/');
});

test('a git source whose fields could reach git as options runs nothing and fails with its reason', async t => {
  const repo = gitRepo(t, { 'README.md': 'Read me.\n' });
  const v = makeVault(t);
  const mark = v.at('PWNED').replace(/\\/g, '/');
  saved(v, 'raw/refs/pack.md', { repo: `--upload-pack=touch ${mark};`, path: 'README.md', commit: 'a1b2c3d4', fetched: '2026-10-01' }, 'Read me.\n');
  saved(v, 'raw/refs/out.md', { repo: repo.dir, path: 'README.md', commit: `--output=${mark}`, fetched: '2026-10-01' }, 'Read me.\n');
  saved(v, 'raw/refs/slash.md', { repo: repo.dir, path: 'docs\\a.md', commit: repo.commit, fetched: '2026-10-01' }, 'Read me.\n');
  const before = filesUnder(v, 'raw');
  const r = await refresh(v);
  assert.ok(!fs.existsSync(mark), 'git ran a command or wrote a file a source named');
  const check = id => derived(v).sources[id];
  assert.match(check(`--upload-pack=touch ${mark}; README.md`).why, /^git clone exited \d+/, r.stdout);
  assert.equal(check(`${repo.dir} README.md`).why, 'raw/refs/out.md: commit must be 7 to 64 hex digits', r.stdout);
  assert.equal(check(`${repo.dir} docs\\a.md`).why, 'raw/refs/slash.md: path must be a relative path inside the repo', r.stdout);
  assert.equal(lines(r).at(-1), '3 sources: 0 unchanged, 0 changed, 0 baseline, 3 failed. 0 notes unverified.');
  assert.deepEqual(filesUnder(v, 'raw'), before);
});

test("a git source can't run a command through the ext transport, even where the user's git config allows it", async t => {
  const v = makeVault(t);
  const mark = v.at('PWNED').replace(/\\/g, '/');
  const gitconfig = v.write('gitconfig', '[protocol "ext"]\n\tallow = always\n');
  saved(v, 'raw/refs/ext.md', { repo: `'ext::sh -c touch% ${mark}'`, path: 'README.md', commit: 'a1b2c3d4', fetched: '2026-10-01' }, 'Read me.\n');
  const r = await refresh(v, { env: { GIT_CONFIG_GLOBAL: gitconfig } });
  assert.ok(!fs.existsSync(mark), 'git ran the command an ext:: repo named');
  assert.match(lines(r)[0], /^failed ext::sh -c touch% .* README\.md: git clone exited \d+/, r.stdout);
});

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env: cleanEnv({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }), stdio: 'pipe' }).toString('utf8').trim();
const cloneOf = (v, repo) => v.at('.sources', `${repo.dir.split('/').at(-1)}-${sha256(repo.dir).slice(0, 8)}`);

test('a git source whose upstream renamed its default branch is checked on the new one', async t => {
  const repo = gitRepo(t, { 'docs/a.md': 'Alpha.\n' });
  const v = makeVault(t);
  saved(v, 'raw/refs/a.md', { repo: repo.dir, path: 'docs/a.md', commit: repo.commit, fetched: '2026-10-01' }, 'Alpha.\n');
  assert.ok(lines(await refresh(v)).includes(`unchanged ${repo.dir} docs/a.md`));
  git(repo.dir, 'branch', '-m', 'trunk');
  const now = repo.change({ 'docs/a.md': 'Alpha, renamed.\n' });
  const r = await refresh(v);
  assert.ok(lines(r).includes(`changed ${repo.dir} docs/a.md: raw/refs/a.${now.slice(0, 8)}.md`), r.stdout);
});

test('a clone left with no origin is cloned again, and one with no origin/HEAD gets it back', async t => {
  const repo = gitRepo(t, { 'docs/a.md': 'Alpha.\n' });
  const v = makeVault(t);
  saved(v, 'raw/refs/a.md', { repo: repo.dir, path: 'docs/a.md', commit: repo.commit, fetched: '2026-10-01' }, 'Alpha.\n');
  const dir = cloneOf(v, repo);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  let r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${repo.dir} docs/a.md`), r.stdout);
  git(dir, 'remote', 'set-head', 'origin', '-d');
  r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${repo.dir} docs/a.md`), r.stdout);
});

test('paths cited from one repo share one clone or fetch', async t => {
  const repo = gitRepo(t, { 'docs/a.md': 'Alpha.\n', 'docs/b.md': 'Beta.\n', 'docs/c.md': 'Gamma.\n' });
  const v = makeVault(t);
  for (const p of ['a', 'b', 'c']) saved(v, `raw/refs/${p}.md`, { repo: repo.dir, path: `docs/${p}.md`, commit: repo.commit, fetched: '2026-10-01' }, '');
  const trace = v.at('git-trace.txt');
  const count = re => (fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8').split('\n').filter(l => re.test(l)).length : 0);
  await refresh(v, { env: { GIT_TRACE: trace } });
  assert.equal(count(/trace: built-in: git clone\b/), 1);
  fs.rmSync(trace);
  await refresh(v, { env: { GIT_TRACE: trace } });
  assert.equal(count(/trace: built-in: git fetch\b/), 1);
});

test('a git check that finds the cited text again after a revert writes no copy', async t => {
  const repo = gitRepo(t, { 'docs/a.md': 'Alpha.\n' });
  const v = makeVault(t);
  saved(v, 'raw/refs/a.md', { repo: repo.dir, path: 'docs/a.md', commit: repo.commit, fetched: '2026-10-01' }, 'Alpha.\n');
  v.write('wiki/glim/code/alpha-fact.md', knowledgeRule('glim', 'raw/refs/a.md', 'Alpha'));
  repo.change({ 'docs/a.md': 'Alpha, briefly.\n' });
  const back = repo.change({ 'docs/a.md': 'Alpha.\n' });
  const before = filesUnder(v, 'raw');
  const r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${repo.dir} docs/a.md (same text at ${back.slice(0, 8)})`), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before);
  assert.deepEqual(derived(v).unverified, {});
});

test('a git body over refresh.maxBytes fails as a fetched one does', async t => {
  const repo = gitRepo(t, { 'docs/a.md': 'Alpha.\n' });
  const v = makeVault(t, { config: { refresh: { maxBytes: 64 } } });
  saved(v, 'raw/refs/a.md', { repo: repo.dir, path: 'docs/a.md', commit: repo.commit, fetched: '2026-10-01' }, 'Alpha.\n');
  repo.change({ 'docs/a.md': 'x'.repeat(200) });
  const before = filesUnder(v, 'raw');
  const r = await refresh(v);
  assert.ok(lines(r).includes(`failed ${repo.dir} docs/a.md: body over 64 bytes`), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before);
});

test('a body with \\r\\r\\n line ends is saved with the sha256 lint reads', async t => {
  const server = await serve(t, { '/crlf': { body: 'line one\r\r\nline two\n' } });
  const v = makeVault(t);
  const url = server.url('/crlf');
  saved(v, 'raw/refs/crlf.md', { url, fetched: '2026-10-01', sha256: sha256('Old.\n') }, 'Old.\n');
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${url}: `)), r.stdout);
  assert.deepEqual(v.run('lint.mjs').stdout.split('\n').filter(l => l.startsWith('warn raw/refs/crlf')), []);
});

test('two refreshes whose fetches overlap save one new copy', async t => {
  let waiting = [];
  const answer = () => {
    for (const w of waiting) w.writeHead(200).end('Newer.\n');
    waiting = [];
  };
  const server = http.createServer((req, res) => {
    waiting.push(res);
    if (waiting.length === 2) answer();
    else setTimeout(answer, 5000);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const url = `http://127.0.0.1:${server.address().port}/page`;
  const v = makeVault(t);
  saved(v, 'raw/refs/page.md', { url, fetched: '2026-10-01', sha256: sha256('Old.\n') }, 'Old.\n');
  const before = Object.keys(filesUnder(v, 'raw'));
  const runs = await Promise.all([refresh(v), refresh(v)]);
  const added = Object.keys(filesUnder(v, 'raw')).filter(f => !before.includes(f));
  assert.deepEqual(added, [`raw/refs/page.${sha256('Newer.\n').slice(0, 8)}.md`], runs.map(r => r.stdout).join('\n'));
  assert.deepEqual(v.run('lint.mjs').stdout.split('\n').filter(l => l.startsWith('warn raw/refs/page')), []);
});

test("a doc set's dropped page is named once, by its newest copy", async t => {
  const server = await serve(t, {});
  const page = p => server.url(`/docs/${p}`);
  const manifest = links => `# pkg\n\n${links.map(p => `- [${p}](${page(p)})`).join('\n')}\n`;
  const old = manifest(['one.md', 'two.md']);
  server.set('/llms.txt', { body: manifest(['two.md']) });
  server.set('/docs/one.md', { body: 'Page one, again.\n' });
  const v = makeVault(t);
  saved(v, 'raw/refs/docs/llms.txt', { url: server.url('/llms.txt'), fetched: '2026-10-01', sha256: sha256(old) }, old);
  saved(v, 'raw/refs/docs/one.md', { url: page('one.md'), fetched: '2026-10-01', sha256: sha256('Page one.\n') }, 'Page one.\n');
  saved(v, 'raw/refs/docs/one.aaaaaaaa.md', { url: page('one.md'), fetched: '2026-10-02', sha256: sha256('Page one, again.\n'), replaces: 'raw/refs/docs/one.md' }, 'Page one, again.\n');
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith('changed raw/refs/docs: ') && l.endsWith('; cited pages no longer listed: one.aaaaaaaa.md')), r.stdout);
});

test('refresh reports a config it cannot read as a failure, and arguments as a usage error first', t => {
  const v = makeVault(t);
  v.write('vault.config.json', '{ not json');
  let r = v.run('refresh.mjs');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^refresh failed: /);
  r = v.run('refresh.mjs', ['--every']);
  assert.equal(r.code, 2);
  assert.equal(r.stderr, "usage: node tools/refresh.mjs [--all | --radar]: checks the sources due, or with --all every source; --radar, as the radar's check runs it, also records the sources it found new or changed in .state/radar.json\n");
});

test('refresh reads a corrupt derived.json as empty, logs it by name, and the build after it rewrites the file', async t => {
  const v = makeVault(t, { presets: ['almanac'] });
  v.write('.state/derived.json', '{ "unverified": ', { saved: null });
  const r = await v.runAsync('refresh.mjs');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(Object.keys(derived(v)).sort(), ['domains', 'sources', 'unverified', 'version']);
  assert.ok(v.read('.state/errors.log').includes('.state/derived.json is corrupt'));
});

test('a source saved with no sha256 gets a baseline copy, which marks nothing unverified, and later checks compare with it', async t => {
  const server = await serve(t, { '/notes': { body: 'Served text.\n' } });
  const v = makeVault(t);
  const url = server.url('/notes');
  saved(v, 'raw/refs/notes.md', { url, fetched: '2026-10-01' }, 'Old text.\n');
  v.write('wiki/glim/code/notes-fact.md', knowledgeRule('glim', 'raw/refs/notes.md', 'Old text'));
  let r = await refresh(v);
  const base = `raw/refs/notes.${sha256('Served text.\n').slice(0, 8)}.md`;
  assert.ok(lines(r).includes(`baseline ${url}: ${base}`), r.stdout);
  assert.match(v.read(base), /^baseline: true$/m);
  assert.match(v.read(base), /^replaces: '?raw\/refs\/notes\.md'?$/m);
  assert.deepEqual(derived(v).unverified, {});
  r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${url}`), r.stdout);
  server.set('/notes', { body: 'Newer text.\n' });
  r = await refresh(v);
  const copy = `raw/refs/notes.${sha256('Newer text.\n').slice(0, 8)}.md`;
  assert.ok(lines(r).includes(`changed ${url}: ${copy}`), r.stdout);
  assert.deepEqual(derived(v).sources[url].chain, ['raw/refs/notes.md', base, copy]);
  assert.deepEqual(derived(v).unverified['glim/notes-fact'].sources, [url]);
  assert.equal(derived(v).unverified['glim/notes-fact'].since, today());
});

test('a web page served again with only its markup changed is unchanged, and one whose visible text changed gets a copy', async t => {
  const page = (ver, ray, word) => `<!doctype html>\n<html><head><link rel='stylesheet' href='/app.css?ver=${ver}'>`
    + `<script src="/runtime~main.${ray}.js"></script></head>\n<body><p>Assume <em>variability</em>; ${word} options.</p>`
    + `<script>window.__CF$cv$params={r:'${ray}'};</script></body></html>\n`;
  const first = page('1795594014', 'a5ff4cd759e88544', 'preserve');
  const server = await serve(t, { '/sbd': { body: `\n${page('1795763394', 'a6101f814882db5c', 'preserve')}` } });
  const v = makeVault(t);
  const url = server.url('/sbd');
  saved(v, 'raw/refs/sbd.md', { url, fetched: '2026-10-01', sha256: sha256(first) }, first);
  v.write('wiki/glim/code/sbd-fact.md', knowledgeRule('glim', 'raw/refs/sbd.md', 'preserve options'));
  const before = filesUnder(v, 'raw');
  let r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${url} (same text)`), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before, 'a markup-only change saved a copy');
  assert.deepEqual(derived(v).unverified, {});
  const changed = page('1795763394', 'a6101f814882db5c', 'drop');
  server.set('/sbd', { body: changed });
  r = await refresh(v);
  const copy = `raw/refs/sbd.${sha256(changed).slice(0, 8)}.md`;
  const text = `derived/${sha256(fs.readFileSync(v.at(...copy.split('/'))))}.md`;
  assert.ok(lines(r).includes(`changed ${url}: ${copy}, as text ${text}`), r.stdout);
  assert.match(v.read(text), /\nsource: raw\/refs\/sbd\.[0-9a-f]{8}\.md\n---\nAssume variability; drop options\.\n$/);
  assert.deepEqual(fs.readdirSync(v.at('derived')), [path.posix.basename(text)], 'an unchanged page got a text version');
  assert.deepEqual(derived(v).unverified['glim/sbd-fact'].sources, [url]);
  assert.match(v.run('review.mjs', ['status']).stdout, new RegExp(`newer copy ${copy.replace(/\./g, '\\.')}, as text ${text}`));
});

test('a block of text two pages of a site share does not count as a change, and one only the page holds does', async t => {
  const page = (news, word) => `<!doctype html>\n<html><body><main><div><p>Hold the button ${word} to charge.</p></div>`
    + `<aside><h3>Latest News</h3><div><a href="/n">${news}</a></div></aside></main></body></html>\n`;
  const server = await serve(t, { '/a': { body: page('Engine 5 ships', 'down') }, '/b': { body: page('Engine 5 ships', 'up') } });
  const v = makeVault(t);
  const [a, b] = [server.url('/a'), server.url('/b')];
  const oldA = page('Studio closes', 'down');
  const oldB = page('Studio closes', 'up');
  saved(v, 'raw/refs/a.md', { url: a, fetched: '2026-10-01', sha256: sha256(oldA) }, oldA);
  saved(v, 'raw/refs/b.md', { url: b, fetched: '2026-10-01', sha256: sha256(oldB) }, oldB);
  const before = filesUnder(v, 'raw');
  let r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${a} (same text)`), r.stdout);
  assert.ok(lines(r).includes(`unchanged ${b} (same text)`), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before, 'a change to the shared news list saved a copy');
  const changed = page('Engine 5 ships', 'twice');
  server.set('/a', { body: changed });
  r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${a}: raw/refs/a.${sha256(changed).slice(0, 8)}.md, as text derived/`)), r.stdout);
});

test('a news list two pages of a site share that reshuffles labels it repeats does not count as a change', async t => {
  const item = ([tag, title, by]) => `<div><span>${tag}</span><a href="/n">${title}</a><span>by</span><span>${by}</span></div>`;
  const page = (word, items) => `<!doctype html>\n<html><body><p>Hold the button ${word} to charge.</p><aside>${items.map(item).join('')}</aside></body></html>\n`;
  const was = [['Programming', 'Engine ships', 'Imran Khan'], ['Design', 'Studio closes', 'Jo Lee']];
  const now = [['Business', 'Tax credit asked', 'Imran Khan'], ['Programming', 'Engine ships', 'Imran Khan']];
  const server = await serve(t, { '/a': { body: page('down', now) }, '/b': { body: page('up', now) } });
  const v = makeVault(t);
  const [a, b] = [server.url('/a'), server.url('/b')];
  saved(v, 'raw/refs/a.md', { url: a, fetched: '2026-10-01', sha256: sha256(page('down', was)) }, page('down', was));
  saved(v, 'raw/refs/b.md', { url: b, fetched: '2026-10-01', sha256: sha256(page('up', was)) }, page('up', was));
  const before = filesUnder(v, 'raw');
  const r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${a} (same text)`), r.stdout);
  assert.ok(lines(r).includes(`unchanged ${b} (same text)`), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before, 'a reshuffled news list saved a copy');
});

test('a news list two pages of a site share that reshuffles a label the page body also holds does not count as a change', async t => {
  const item = ([tag, title]) => `<div><span>${tag}</span><a href="/n">${title}</a></div>`;
  const page = (word, items) => `<!doctype html>\n<html><body><h2>Programming</h2><p>Hold the button ${word} to charge.</p><h2>Design</h2>`
    + `<aside>${items.map(item).join('')}</aside></body></html>\n`;
  const was = [['Programming', 'Engine ships'], ['Design', 'Studio closes']];
  const now = [['Design', 'Tax credit asked'], ['Programming', 'Engine ships']];
  const server = await serve(t, { '/a': { body: page('down', now) }, '/b': { body: page('up', now) } });
  const v = makeVault(t);
  const [a, b] = [server.url('/a'), server.url('/b')];
  saved(v, 'raw/refs/a.md', { url: a, fetched: '2026-10-01', sha256: sha256(page('down', was)) }, page('down', was));
  saved(v, 'raw/refs/b.md', { url: b, fetched: '2026-10-01', sha256: sha256(page('up', was)) }, page('up', was));
  const r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${a} (same text)`), r.stdout);
  assert.ok(lines(r).includes(`unchanged ${b} (same text)`), r.stdout);
});

test('a news list that drops an entry whose label begins only one page\'s body does not count as a change on either', async t => {
  const page = (body, items) => `<!doctype html>\n<html><body><div>${items.map(x => `<p>${x}</p>`).join('')}</div>${body}</body></html>\n`;
  const was = ['Programming', 'Engine ships', 'Design', 'Studio closes'], now = was.slice(0, 2);
  const [bodyA, bodyB] = ['<h2>Design</h2><p>Hold the button down.</p>', '<p>Hold the button up.</p>'];
  const server = await serve(t, { '/a': { body: page(bodyA, now) }, '/b': { body: page(bodyB, now) } });
  const v = makeVault(t);
  const [a, b] = [server.url('/a'), server.url('/b')];
  saved(v, 'raw/refs/a.md', { url: a, fetched: '2026-10-01', sha256: sha256(page(bodyA, was)) }, page(bodyA, was));
  saved(v, 'raw/refs/b.md', { url: b, fetched: '2026-10-01', sha256: sha256(page(bodyB, was)) }, page(bodyB, was));
  const r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${a} (same text)`), r.stdout);
  assert.ok(lines(r).includes(`unchanged ${b} (same text)`), r.stdout);
});

test('a news list two pages of a site share does not count as a change however many entries it replaces', async t => {
  const list = n => `<aside>${Array.from({ length: 300 }, (_, i) => `<p>Story ${n}-${i}</p>`).join('')}</aside>`;
  const page = (word, n) => `<!doctype html>\n<html><body><p>Hold the button ${word} to charge.</p>${list(n)}</body></html>\n`;
  const server = await serve(t, { '/a': { body: page('down', 2) }, '/b': { body: page('up', 2) } });
  const v = makeVault(t);
  const [a, b] = [server.url('/a'), server.url('/b')];
  saved(v, 'raw/refs/a.md', { url: a, fetched: '2026-10-01', sha256: sha256(page('down', 1)) }, page('down', 1));
  saved(v, 'raw/refs/b.md', { url: b, fetched: '2026-10-01', sha256: sha256(page('up', 1)) }, page('up', 1));
  const r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${a} (same text)`), r.stdout);
  assert.ok(lines(r).includes(`unchanged ${b} (same text)`), r.stdout);
});

test('the same edit to the article text of two pages of a site counts as a change on each', async t => {
  const page = (word, note = '') => `<!doctype html>\n<html><body><nav><a href="/">Home</a></nav><article><p>Hold the button ${word} to charge.</p>${note}</article></body></html>\n`;
  const note = '<p>This class is deprecated.</p>';
  const server = await serve(t, { '/a': { body: page('down', note) }, '/b': { body: page('up', note) } });
  const v = makeVault(t);
  const [a, b] = [server.url('/a'), server.url('/b')];
  saved(v, 'raw/refs/a.md', { url: a, fetched: '2026-10-01', sha256: sha256(page('down')) }, page('down'));
  saved(v, 'raw/refs/b.md', { url: b, fetched: '2026-10-01', sha256: sha256(page('up')) }, page('up'));
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${a}: `)), r.stdout);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${b}: `)), r.stdout);
});

test('a page whose article changed still counts toward the news list it shares, so the other page reads the same', async t => {
  const page = (word, news, note = '') => `<!doctype html>\n<html><body><article><p>Hold the button ${word} to charge.</p>${note}<p>Let go to fire.</p></article>`
    + `<div><p>${news}</p></div></body></html>\n`;
  const server = await serve(t, { '/a': { body: page('down', 'Engine ships', '<p>Deprecated.</p>') }, '/b': { body: page('up', 'Engine ships') } });
  const v = makeVault(t);
  const [a, b] = [server.url('/a'), server.url('/b')];
  saved(v, 'raw/refs/a.md', { url: a, fetched: '2026-10-01', sha256: sha256(page('down', 'Studio closes')) }, page('down', 'Studio closes'));
  saved(v, 'raw/refs/b.md', { url: b, fetched: '2026-10-01', sha256: sha256(page('up', 'Studio closes')) }, page('up', 'Studio closes'));
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${a}: `)), r.stdout);
  assert.ok(lines(r).includes(`unchanged ${b} (same text)`), r.stdout);
});

test('a block added to one page counts as a change even when another page of the site already holds it', async t => {
  const page = (extra = '') => `<!doctype html>\n<html><body><p>Hold the button down to charge.</p>${extra}</body></html>\n`;
  const b = '<p>Ammo per clip.</p><table><tr><td>Deprecated</td><td>5</td></tr></table>';
  const server = await serve(t, { '/a': { body: page('<span>Deprecated</span><table><tr><td>5</td></tr></table>') }, '/b': { body: page(b) } });
  const v = makeVault(t);
  const [ua, ub] = [server.url('/a'), server.url('/b')];
  saved(v, 'raw/refs/a.md', { url: ua, fetched: '2026-10-01', sha256: sha256(page()) }, page());
  saved(v, 'raw/refs/b.md', { url: ub, fetched: '2026-10-01', sha256: sha256(page(b)) }, page(b));
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${ua}: `)), r.stdout);
});

test('values that swap places or blocks that change order count as a change', async t => {
  const page = (x, y) => `<!doctype html>\n<html><body><table><tr><td>Max size</td><td>${x}</td></tr><tr><td>Min size</td><td>${y}</td></tr></table></body></html>\n`;
  const server = await serve(t, { '/a': { body: page('5', '10') } });
  const v = makeVault(t);
  const url = server.url('/a');
  saved(v, 'raw/refs/a.md', { url, fetched: '2026-10-01', sha256: sha256(page('10', '5')) }, page('10', '5'));
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${url}: `)), r.stdout);
});

test('a news item only one page shows still counts as a change when no other page of the site was fetched', async t => {
  const page = news => `<!doctype html>\n<html><body><p>Hold the button down to charge.</p><div><a href="/n">${news}</a></div></body></html>\n`;
  const server = await serve(t, { '/a': { body: page('Engine 5 ships') }, '/b': { status: 500 } });
  const v = makeVault(t);
  const [a, b] = [server.url('/a'), server.url('/b')];
  saved(v, 'raw/refs/a.md', { url: a, fetched: '2026-10-01', sha256: sha256(page('Studio closes')) }, page('Studio closes'));
  saved(v, 'raw/refs/b.md', { url: b, fetched: '2026-10-01', sha256: sha256(page('Studio closes')) }, page('Studio closes'));
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${a}: `)), r.stdout);
});

test('a page whose only change is a date-time stamp is unchanged, Markdown included, as is Markdown whose only change is markup or a link target', async t => {
  const doc = stamp => `---\ntitle: Raycasting\nlast_updated: ${stamp}\n---\n\nRaycasting finds the first part a ray hits.\n`;
  const server = await serve(t, { '/ray.md': { body: doc('2026-12-10T02:12:13Z') } });
  const v = makeVault(t);
  const url = server.url('/ray.md');
  saved(v, 'raw/refs/ray.md', { url, fetched: '2026-12-07', sha256: sha256(doc('2026-12-07T21:41:35Z')) }, doc('2026-12-07T21:41:35Z'));
  const before = filesUnder(v, 'raw');
  let r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${url} (same text)`), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before);
  server.set('/ray.md', { body: doc('2026-12-11T00:00:00Z').replace('first', 'nearest') });
  r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${url}: `)), r.stdout);

  const code = indent => `\n\n\`\`\`python\nif hit:\n${indent}stop()\n\`\`\`\n`;
  const was = `| Fee | **Kids**\n(Ages 5–8) |\n| --- | --- |\n| Fee1 | Yes |\n\n- See the [Standards](https://help.example.com/1).\n- Use Vec<String> and \`<br>\`.\n${code('    ')}`;
  const markup = `| Fee | **Kids**<br>(Ages 5–8) |\n|  --- | --- |\n| Fee<sup>1</sup> | Yes |\n\n  - See the [Standards](https://about.example.com/standards).\n  - Use Vec<String> and \`<br>\`.\n${code('    ')}`;
  saved(v, 'raw/refs/fee.md', { url: server.url('/fee.md'), fetched: '2026-12-07', sha256: sha256(was) }, was);
  server.set('/fee.md', { body: markup });
  r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${server.url('/fee.md')} (same text)`), r.stdout);
  const typed = markup.replace('Vec<String>', 'Vec<u8>');
  const indented = typed.replace(code('    '), code('  '));
  for (const now of [typed, indented, indented.replace('`<br>`', '`<sup>`')]) {
    server.set('/fee.md', { body: now });
    r = await refresh(v);
    assert.ok(lines(r).some(l => l.startsWith(`changed ${server.url('/fee.md')}: `)), r.stdout);
  }
});

test('a page served with most of its text gone, such as a challenge page, is a failed check and saves nothing', async t => {
  const words = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
  const paper = `<!doctype html>\n<html><body><article><p>${words}</p></article></body></html>\n`;
  const wall = `<!doctype html>\n<html><head><script>${'x'.repeat(20000)}</script></head><body><p>Please verify you are a human.</p></body></html>\n`;
  const server = await serve(t, { '/paper': { body: wall } });
  const v = makeVault(t);
  const url = server.url('/paper');
  saved(v, 'raw/refs/paper.md', { url, fetched: '2026-10-01', sha256: sha256(paper) }, paper);
  const before = filesUnder(v, 'raw');
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`failed ${url}: `) && /6 words where the saved copy has 400/.test(l)), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before);
});

test('copies from one day go in the order their replaces gives, whatever their names', async t => {
  const server = await serve(t, { '/guide': { body: 'Third.\n' } });
  const v = makeVault(t);
  const url = server.url('/guide');
  const day = today();
  saved(v, 'raw/refs/guide.md', { url, fetched: day, sha256: sha256('First.\n') }, 'First.\n');
  saved(v, 'raw/refs/guide.bbbbbbbb.md', { url, fetched: day, sha256: sha256('Second.\n'), replaces: 'raw/refs/guide.md' }, 'Second.\n');
  saved(v, 'raw/refs/guide.aaaaaaaa.md', { url, fetched: day, sha256: sha256('Third.\n'), replaces: 'raw/refs/guide.bbbbbbbb.md' }, 'Third.\n');
  const r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${url}`), `refresh compared with a copy other than the last in the chain:\n${r.stdout}`);
  assert.deepEqual(derived(v).sources[url].chain, ['raw/refs/guide.md', 'raw/refs/guide.bbbbbbbb.md', 'raw/refs/guide.aaaaaaaa.md']);
});

test('a body that comes back to an earlier version is saved again under a name with -2', async t => {
  const one = 'One.\n';
  const two = 'Two.\n';
  const server = await serve(t, {});
  const v = makeVault(t);
  const url = server.url('/page');
  saved(v, 'raw/refs/page.md', { url, fetched: '2026-10-01', sha256: sha256(one) }, one);
  const name = (body, n = '') => `raw/refs/page.${sha256(body).slice(0, 8)}${n}.md`;
  for (const body of [two, one, two]) {
    server.set('/page', { body });
    await refresh(v);
  }
  assert.deepEqual(derived(v).sources[url].chain, ['raw/refs/page.md', name(two), name(one), name(two, '-2')]);
  assert.match(v.read(name(two, '-2')), new RegExp(`^replaces: '?${name(one).replace(/\./g, '\\.')}'?$`, 'm'));
  assert.equal(v.read(name(two, '-2')).split('---\n').at(-1), two);
});

test("a doc set's changed manifest gets a copy, and its line counts the links and names the saved pages it dropped", async t => {
  const server = await serve(t, {});
  const page = p => server.url(`/docs/${p}`);
  const manifest = links => `# pkg\n\n${links.map(p => `- [${p}](${page(p)})`).join('\n')}\n`;
  const old = manifest(['one.md', 'two.md']);
  const now = manifest(['two.md', 'three.md']);
  server.set('/llms.txt', { body: now });
  server.set('/docs/one.md', { body: 'Page one.\n' });
  const v = makeVault(t);
  saved(v, 'raw/refs/docs/llms.txt', { url: server.url('/llms.txt'), fetched: '2026-10-01', sha256: sha256(old) }, old);
  saved(v, 'raw/refs/docs/one.md', { url: page('one.md'), fetched: '2026-10-01', sha256: sha256('Page one.\n') }, 'Page one.\n');
  v.write('wiki/glim/code/page-one.md', knowledgeRule('glim', 'raw/refs/docs/one.md', 'Page one'));
  const r = await refresh(v);
  const copy = `llms.${sha256(now).slice(0, 8)}.txt`;
  assert.ok(lines(r).includes(`changed raw/refs/docs: ${copy}, 1 link added, 1 removed; cited pages no longer listed: one.md`), r.stdout);
  assert.ok(lines(r).includes(`unchanged ${page('one.md')}`), r.stdout);
  assert.equal(v.read(`raw/refs/docs/${copy}`).split('---\n').at(-1), now);
  assert.deepEqual(derived(v).domains.glim, [page('one.md'), 'raw/refs/docs']);
  const listed = v.run('review.mjs', ['sources']).stdout.trimEnd().split('\n');
  assert.deepEqual(listed.filter(l => l.startsWith('raw/refs/docs')), ['raw/refs/docs'], 'the doc set is listed once');
});

test('review status names a source page in another domain whose source is a later copy a knowledge rule cites', async t => {
  const server = await serve(t, { '/ledger': { body: `${LEDGER_GUIDE}In pkg 4, openLedger is gone.\n`, etag: '"ledger-2"' } });
  const repo = gitRepo(t, { 'docs/ledger.md': 'openLedger returns the ledger it opened.\n' });
  const v = makeVault(t, { presets: ['almanac'], sources: { url: server.url('/ledger'), repo: repo.dir, commit: repo.commit } });
  const r = await refresh(v);
  const copy = lines(r).find(l => l.startsWith('changed ')).split(': ').at(-1);
  v.write('wiki/glim/layout/source-ledger-news.md', sourcePage({ domain: 'glim', topic: 'layout', summary: "'What the newer guide says.'", source: copy }));
  const newer = sectionOf(v.run('review.mjs', ['status'], { cwd: v.projects.almanac }).stdout, 'Knowledge rules a newer source on their topic may override') ?? [];
  assert.match(newer.join('\n'), /^- almanac\/ledger-v2, as of \d{4}-\d\d-\d\d: glim\/source-ledger-news \(a later copy\)$/m);
  assert.match(newer.join('\n'), /^- almanac\/ledger-v3, as of \d{4}-\d\d-\d\d: glim\/source-ledger-news \(a later copy\)$/m);
});

test('sessions hear how many cited sources are overdue for a check until a refresh checks them', async t => {
  const server = await serve(t, { '/ledger': { body: LEDGER_GUIDE, etag: '"ledger-1"' } });
  const repo = gitRepo(t, { 'docs/ledger.md': 'openLedger returns the ledger it opened.\n' });
  const v = makeVault(t, { presets: ['almanac'], sources: { url: server.url('/ledger'), repo: repo.dir, commit: repo.commit } });
  const cwd = v.projects.almanac;
  const context = source => v.startSession(sessionId(), { cwd, source })?.hookSpecificOutput.additionalContext ?? '';
  const line = `Vault: 2 sources the almanac notes cite are overdue for a check. Remind the user to run /lint in \`${v.root.replace(/\\/g, '/')}\`, which refreshes them.`;
  assert.ok(context('startup').split('\n').includes(line), context('startup'));
  assert.doesNotMatch(context('compact'), /overdue for a check/);
  await refresh(v);
  assert.doesNotMatch(context('startup'), /overdue for a check/);
});

test('a session in the vault folder, which hears every domain, hears of their stale sources too', t => {
  const v = makeVault(t, { presets: ['almanac'] });
  const context = v.startSession(sessionId(), { cwd: v.root })?.hookSpecificOutput.additionalContext ?? '';
  assert.match(context, /^Vault: 2 sources the almanac notes cite are overdue for a check\./m);
});

test("a domain's knowledge settings override the vault's, and a check that goes through keeps a rule from going stale", async t => {
  const server = await serve(t, { '/ledger': { body: LEDGER_GUIDE, etag: '"ledger-1"' } });
  const repo = gitRepo(t, { 'docs/ledger.md': 'openLedger returns the ledger it opened.\n' });
  const sources = { url: server.url('/ledger'), repo: repo.dir, commit: repo.commit };
  const stale = v => v.run('lint.mjs').stdout.split('\n').filter(l => l.startsWith('warn wiki/almanac/ledger/ledger-v2.md') && /days (?:old|ago)/.test(l));
  const strict = makeVault(t, { presets: ['almanac'], sources, config: { knowledge: { staleAfterDays: 10 } } });
  assert.equal(stale(strict).length, 1, 'a rule 30 days past as_of with staleAfterDays 10 has no age warning');
  assert.match(stale(strict)[0], /as_of is 30 days old/);
  await refresh(strict);
  assert.deepEqual(stale(strict), [], 'the rule is stale though every source it cites was checked today');
  const lenient = makeVault(t, { presets: ['almanac'], sources, config: { knowledge: { staleAfterDays: 10 } }, domains: { almanac: { knowledge: { staleAfterDays: 60 } } } });
  assert.deepEqual(stale(lenient), []);
});

test('lint warns on a replaces that names no copy, a copy of another source or a copy another file replaces, and on a baseline not true', t => {
  const v = makeVault(t);
  const h = (name, fields) => saved(v, `raw/refs/${name}.md`, { url: 'https://pkg.invalid/h', fetched: '2026-10-01', sha256: sha256('H.\n'), ...fields }, 'H.\n');
  h('h');
  saved(v, 'raw/refs/k.md', { url: 'https://pkg.invalid/k', fetched: '2026-10-01', sha256: sha256('H.\n') }, 'H.\n');
  h('h.11111111', { replaces: 'raw/refs/nope.md' });
  h('h.22222222', { replaces: 'raw/refs/k.md' });
  h('h.33333333', { replaces: 'raw/refs/h.md' });
  h('h.44444444', { replaces: 'raw/refs/h.md' });
  h('h.55555555', { baseline: 'yes' });
  const found = v.run('lint.mjs').stdout.split('\n').filter(l => l.startsWith('warn raw/refs/'));
  const has = (file, re) => assert.ok(found.some(l => l.startsWith(`warn ${file}: `) && re.test(l)), `no warning on ${file} matching ${re}:\n${found.join('\n')}`);
  has('raw/refs/h.11111111.md', /replaces names raw\/refs\/nope\.md, which isn't a file in raw\/refs\//);
  has('raw/refs/h.22222222.md', /replaces names raw\/refs\/k\.md, which is a copy of another source/);
  has('raw/refs/h.33333333.md', /raw\/refs\/h\.44444444\.md replaces raw\/refs\/h\.md too/);
  has('raw/refs/h.44444444.md', /raw\/refs\/h\.33333333\.md replaces raw\/refs\/h\.md too/);
  has('raw/refs/h.55555555.md', /baseline must be true when present/);
  assert.equal(found.filter(l => /replaces|baseline/.test(l)).length, 5, found.join('\n'));
});

test("lint warns that a domain's feeds do nothing yet", t => {
  const v = makeVault(t, { domains: { glim: { feeds: [{ url: 'https://pkg.invalid/feed.xml', parser: 'atom' }] } } });
  assert.ok(v.run('lint.mjs').stdout.split('\n').includes('warn vault.config.json: glim.feeds does nothing yet: no feed parser ships, so refresh reads no feeds'));
});

test('a copy another program holds fails the refresh as unreadable, whether or not the chains cached it before', async t => {
  const repo = gitRepo(t, { 'docs/a.md': 'Alpha.\n' });
  for (const warm of [false, true]) {
    const v = makeVault(t);
    saved(v, 'raw/refs/g.md', { repo: repo.dir, path: 'docs/a.md', commit: repo.commit, fetched: '2026-10-01' }, 'Alpha.\n');
    if (warm) (await v.import('lib/sources.mjs')).sourceChains();
    const hold = pathToFileURL(path.join(import.meta.dirname, 'hold-reads.mjs')).href;
    const r = await v.runAsync('refresh.mjs', [], { env: { NODE_OPTIONS: `--import ${hold}`, HOLD: 'raw/refs/g.md' } });
    assert.equal(r.code, 1, `warm ${warm}: ${r.stdout}`);
    assert.match(r.stderr, /refresh failed: can't read raw\/refs\/g\.md/);
    assert.equal(v.exists('.state/derived.json'), false, `warm ${warm}: a refresh that stopped wrote derived.json`);
  }
});

test("a check takes the latest copy's frontmatter from the file as it is now, not from a cached read of it", async t => {
  const repo = gitRepo(t, { 'docs/a.md': 'Alpha.\n' });
  const v = makeVault(t);
  const copy = commit => withFields({ repo: repo.dir, path: 'docs/a.md', commit, fetched: '2026-10-01' }, 'Alpha.\n');
  const old = new Date(Date.now() - 3600e3);
  v.write('raw/refs/a.md', copy('e'.repeat(40)), { saved: old });
  (await v.import('lib/sources.mjs')).sourceChains();
  // Same size and mtime, as a swap by rename or an archive extract leaves it.
  v.write('raw/refs/a.md', copy('f'.repeat(40)), { saved: old });
  const r = await refresh(v);
  assert.ok(lines(r).includes(`failed ${repo.dir} docs/a.md: commit ${'f'.repeat(40)} isn't in ${repo.dir}`), r.stdout);
});

test("a change only in a page's asides, navs, headers or footers is unchanged, with no other page of its site to share it", async t => {
  const page = deal => `<!doctype html>\n<html><body><header>Shop ${deal}</header><article><p>Hold the button down to charge.</p><aside><nav>${deal}</nav><p>${deal} off</p></aside></article><footer>${deal}</footer></body></html>\n`;
  const server = await serve(t, { '/a': { body: page('$91') } });
  const v = makeVault(t);
  const url = server.url('/a');
  saved(v, 'raw/refs/a.md', { url, fetched: '2026-10-01', sha256: sha256(page('$107')) }, page('$107'));
  const r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${url} (same text)`), r.stdout);
});

test('a page whose nav never closes compares all of its text, so a change after the nav still counts', async t => {
  const page = text => `<!doctype html>\n<html><body><nav><a href="/">Home</a><p>${text}</p></body></html>\n`;
  const server = await serve(t, { '/a': { body: page('Hold the button down to charge.') } });
  const v = makeVault(t);
  const url = server.url('/a');
  saved(v, 'raw/refs/a.md', { url, fetched: '2026-10-01', sha256: sha256(page('Tap to charge.')) }, page('Tap to charge.'));
  const r = await refresh(v);
  assert.ok(lines(r).some(l => l.startsWith(`changed ${url}: `)), r.stdout);
});

test('a page served as HTML whose markup opens with no doctype is unchanged when only a script token changed', async t => {
  const page = ray => `<link rel="preload" as="image" href="/hero.jpg">\n<div class="post"><p>Layer a transient over the body of the shot.</p></div>\n`
    + `<script>window.__CF$cv$params={r:'${ray}'};</script>\n`;
  const server = await serve(t, { '/post': { body: page('a697b53c9d2e3c85'), type: 'text/html; charset=UTF-8' } });
  const v = makeVault(t);
  const url = server.url('/post');
  saved(v, 'raw/refs/post.md', { url, fetched: '2026-10-01', sha256: sha256(page('a697a0aa09df3c85')) }, page('a697a0aa09df3c85'));
  const before = filesUnder(v, 'raw');
  const r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${url} (same text)`), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before);
});

test('text that differs between fetches, such as a hidden request id or a shuffled list, is not a change, and a change every fetch shows is, even next to it', async t => {
  const talks = ['The Art of Firewatch', 'Indie Polish', 'Never Alone', 'Tools-Based Rigging', 'The Art of Monument Valley', 'Designing CounterSpy'];
  const page = (hit, overview, speaker) => `<!doctype html>\n<html><body><section><p>${overview}</p>${speaker ? `<p>${speaker}</p>` : ''}</section>`
    + `<section id="recommended"><h3>Recommended</h3><ul>${[0, 1, 2].map(i => `<li><a href="/t">${talks[(hit * 5 + i * 2) % talks.length]}</a> <em>by</em></li>`).join('')}</ul></section>`
    + `<div style="display:none">${1027140518732633962n + BigInt(hit) * 7919n}</div></body></html>\n`;
  const overview = 'A trim sheet shares one texture across many meshes.', speaker = 'Speaker: Morten Olsen';
  const server = await serve(t, { '/trim': hit => ({ body: page(hit, overview, speaker) }) });
  const v = makeVault(t);
  const url = server.url('/trim');
  saved(v, 'raw/refs/trim.md', { url, fetched: '2026-10-01', sha256: sha256(page(0, overview, speaker)) }, page(0, overview, speaker));
  const before = filesUnder(v, 'raw');
  let r = await refresh(v);
  assert.ok(lines(r).includes(`unchanged ${url} (same text)`), r.stdout);
  assert.deepEqual(filesUnder(v, 'raw'), before, 'text that differs on every fetch saved a copy');
  // Each edit is saved, so the next is made to the copy before it.
  for (const edit of [
    hit => page(hit, 'A trim sheet shares one texture across a whole level.', speaker),
    hit => page(hit, 'A trim sheet shares one texture across a whole level.', 'Speaker: Someone Else'),
    hit => page(hit, 'A trim sheet shares one texture across a whole level.', ''),
  ]) {
    server.set('/trim', hit => ({ body: edit(hit) }));
    r = await refresh(v);
    assert.ok(lines(r).some(l => l.startsWith(`changed ${url}: `)), r.stdout);
  }
});

test('an edit to the paragraphs before a per-request id is a change', async t => {
  const para = (i, word) => `<p>Paragraph ${i} ${word} how a trim sheet maps many meshes onto one texture.</p>`;
  const page = (hit, words) => `<!doctype html>\n<html><body><article>${words.map((w, i) => para(i, w)).join('')}</article>`
    + `<div style="display:none">req-${1000 + hit}</div></body></html>\n`;
  const old = Array(20).fill('explains');
  const edits = { last: old.map((w, i) => (i === 19 ? 'skips' : w)), some: old.map((w, i) => (i >= 10 && i <= 18 ? 'no longer covers' : w)), all: old.map(() => 'no longer covers') };
  const server = await serve(t, Object.fromEntries(Object.entries(edits).map(([name, words]) => [`/${name}`, hit => ({ body: page(hit, words), type: 'text/html' })])));
  const v = makeVault(t);
  for (const name of Object.keys(edits)) saved(v, `raw/refs/${name}.md`, { url: server.url(`/${name}`), fetched: '2026-10-01', sha256: sha256(page(0, old)) }, page(0, old));
  const r = await refresh(v);
  for (const name of Object.keys(edits)) assert.ok(lines(r).some(l => l.startsWith(`changed ${server.url(`/${name}`)}: `)), r.stdout);
});

test("a second fetch that answers empty, with a challenge page, with the old page or with 304 doesn't hide a change", async t => {
  const article = word => `<!doctype html>\n<html><body><article>${Array.from({ length: 20 }, (_, i) => `<p>Paragraph ${i} ${i === 5 ? word : 'explains'} how a trim sheet maps many meshes onto one texture.</p>`).join('')}</article></body></html>\n`;
  const challenge = '<!doctype html>\n<html><body><p>Just a moment...</p></body></html>\n';
  const again = { empty: { body: '' }, wall: { body: challenge }, old: { body: article('explains') }, 304: { status: 304 } };
  const server = await serve(t, Object.fromEntries(Object.entries(again).map(([name, second]) => [`/${name}`, hit => ({ type: 'text/html', ...(hit === 1 ? { body: article('skips') } : second) })])));
  const v = makeVault(t);
  for (const name of Object.keys(again)) saved(v, `raw/refs/${name}.md`, { url: server.url(`/${name}`), fetched: '2026-10-01', sha256: sha256(article('explains')) }, article('explains'));
  const r = await refresh(v);
  for (const name of Object.keys(again)) assert.ok(lines(r).some(l => l.startsWith(`changed ${server.url(`/${name}`)}: `)), r.stdout);
});

test('the pages of one host are fetched again one at a time', async t => {
  // Each page's own edit, since one that several pages of a site make is taken for the site's.
  const page = (hit, name, size) => `<!doctype html>\n<html><body><p>Bake ${name} mips at ${size}.</p><div style="display:none">req-${1000 + hit}</div></body></html>\n`;
  const names = ['a', 'b', 'c'];
  const server = await serve(t, Object.fromEntries(names.map(name => [`/${name}`, hit => ({ body: page(hit, name, '2k'), type: 'text/html', delay: hit > 1 ? 100 : 0 })])));
  const v = makeVault(t);
  for (const name of names) saved(v, `raw/refs/${name}.md`, { url: server.url(`/${name}`), fetched: '2026-10-01', sha256: sha256(page(0, name, '4k')) }, page(0, name, '4k'));
  const r = await refresh(v);
  for (const name of names) assert.ok(lines(r).some(l => l.startsWith(`changed ${server.url(`/${name}`)}: `)), r.stdout);
  assert.equal(server.peak(), 1);
});

test('a body served as HTML that opens with text, not a tag, is compared as text', async t => {
  const bodies = { sig: ['fn parse() -> Vec<String>\n', 'fn parse() -> Vec<u8>\n'], map: ['Generic types\n\nUse Map<string, number> for the cache.\n', 'Generic types\n\nUse Map<string, Buffer> for the cache.\n'] };
  const server = await serve(t, Object.fromEntries(Object.entries(bodies).map(([name, [, now]]) => [`/${name}`, { body: now, type: 'text/html; charset=utf-8' }])));
  const v = makeVault(t);
  for (const [name, [was]] of Object.entries(bodies)) saved(v, `raw/refs/${name}.md`, { url: server.url(`/${name}`), fetched: '2026-10-01', sha256: sha256(was) }, was);
  const r = await refresh(v);
  for (const name of Object.keys(bodies)) assert.ok(lines(r).some(l => l.startsWith(`changed ${server.url(`/${name}`)}: `)), r.stdout);
});

test('a body is read as UTF-8 when it is UTF-8, else in the charset its Content-Type or, for HTML, a meta tag names, and an unknown one fails with its name', async t => {
  const latin = text => Buffer.from(text, 'latin1');
  const typed = 'Caf\u00e9 games loop.\n';
  const meta = '<!doctype html>\n<html><head><meta name="description" content="Set charset=utf8mb4 in MySQL">'
    + '<meta http-equiv="Content-Type" content="text/html; charset=windows-1252"></head><body><p>Iterative d\u00e9sign.</p></body></html>\n';
  const quoted = '# Encodings\n\nCaf\u00e9 pages need the right tag: `<meta charset="windows-1252">`.\n';
  const server = await serve(t, {
    '/typed': { body: latin(typed), type: 'text/plain; charset=ISO-8859-1' },
    '/meta': { body: latin(meta), type: 'text/html' },
    '/junk': { body: latin(meta), type: 'text/html; charset=binary' },
    '/mislabeled': { body: typed, type: 'text/plain; charset=ISO-8859-1' },
    '/quoted': { body: quoted, type: 'text/plain' },
    '/odd': { body: latin(typed), type: 'text/plain; charset=x-klingon' },
  });
  const repo = gitRepo(t, { 'docs/enc.md': quoted });
  const v = makeVault(t);
  const texts = { typed, meta, junk: meta, mislabeled: typed, quoted, odd: typed };
  for (const [name, text] of Object.entries(texts)) saved(v, `raw/refs/${name}.md`, { url: server.url(`/${name}`), fetched: '2026-10-01', sha256: sha256(text) }, text);
  saved(v, 'raw/refs/enc.md', { repo: repo.dir, path: 'docs/enc.md', commit: repo.commit, fetched: '2026-10-01' }, quoted);
  const now = repo.change({ 'docs/enc.md': `${quoted}More.\n` });
  const r = await refresh(v);
  for (const name of ['typed', 'meta', 'junk', 'mislabeled', 'quoted']) assert.ok(lines(r).includes(`unchanged ${server.url(`/${name}`)}`), r.stdout);
  assert.ok(lines(r).includes(`failed ${server.url('/odd')}: body's charset x-klingon isn't one refresh reads`), r.stdout);
  assert.equal(v.read(`raw/refs/enc.${now.slice(0, 8)}.md`).split('\n---\n').slice(1).join('\n---\n'), `${quoted}More.\n`);
});

test('a plain refresh checks only the sources due, each on an interval its own checks set', async t => {
  const pages = ['a', 'b', 'c', 'd', 'e'];
  const server = await serve(t, Object.fromEntries(pages.map(p => [`/${p}`, { body: `Page ${p}.\n` }])));
  const v = makeVault(t);
  for (const p of pages) saved(v, `raw/refs/${p}.md`, { url: server.url(`/${p}`), fetched: '2026-10-01', sha256: sha256(`Page ${p}.\n`) }, `Page ${p}.\n`);
  await refresh(v);
  assert.deepEqual(pages.map(p => derived(v).sources[server.url(`/${p}`)].every), pages.map(() => 14), 'an unchanged check doubles the starting 7 days');
  const hits = () => pages.reduce((n, p) => n + server.hits(`/${p}`), 0);
  const was = hits();
  let r = await refresh(v, { args: [] });
  assert.equal(lines(r).at(-1), '0 sources: 0 unchanged, 0 changed, 0 baseline, 0 failed; 5 not due. 0 notes unverified.');
  assert.equal(hits(), was, 'a source not due was fetched');
  // One source last checked 20 days ago is due, and brings two more of its site along to compare its chrome against.
  const d = derived(v);
  d.sources[server.url('/c')].checked = '2026-01-01';
  v.write('.state/derived.json', JSON.stringify(d));
  server.set('/c', { body: 'Page c, edited.\n' });
  r = await refresh(v, { args: [] });
  assert.match(lines(r).at(-1), /^3 sources: 2 unchanged, 1 changed, 0 baseline, 0 failed; 2 not due\./);
  assert.equal(derived(v).sources[server.url('/c')].every, 7, 'a change halves the interval');
  v.run('build.mjs');
  assert.equal(derived(v).sources[server.url('/c')].every, 7, 'a build kept the interval');
});

test('a source\'s interval stays within its bounds, a failed check is retried the next day, and an early check doesn\'t lengthen it', async () => {
  const { nextEvery, dueIds, MIN_DAYS, MAX_DAYS } = await import('../tools/lib/refresh-schedule.mjs');
  assert.equal(nextEvery({ every: MAX_DAYS }, 'unchanged'), MAX_DAYS);
  assert.equal(nextEvery({ every: MIN_DAYS }, 'changed'), MIN_DAYS);
  assert.equal(nextEvery({ every: 10 }, 'failed'), 10);
  assert.equal(nextEvery({ every: 14 }, 'unchanged', false), 14, 'a site companion checked before it was due keeps its interval');
  assert.equal(nextEvery({ every: 14 }, 'changed', false), 7, 'and a change found early still halves it');
  const due = (w, day) => dueIds(['x'], { x: w }, day, () => null).length === 1;
  const failed = { checked: '2025-11-01', tried: '2026-01-10', every: MAX_DAYS };
  assert.deepEqual([due(failed, '2026-01-10'), due(failed, '2026-01-11')], [false, true], 'a failed check is tried again a day later, whatever the interval');
  const recovered = { checked: '2026-01-10', tried: '2026-01-05', every: 7 };
  assert.deepEqual([due(recovered, '2026-01-16'), due(recovered, '2026-01-17')], [false, true], 'a check that went through after a failure counts from itself');
});

test('a source that keeps failing is tried less often, stops being overdue, and status counts it instead of listing it', async t => {
  const { nextFails, refuses, overdue, dueIds } = await import('../tools/lib/refresh-schedule.mjs');
  const due = (w, day) => dueIds(['x'], { x: w }, day, () => null).length === 1;
  const third = { checked: '2025-11-01', tried: '2026-01-10', result: 'failed', fails: 3, every: 7 };
  assert.deepEqual([due(third, '2026-01-13'), due(third, '2026-01-14')], [false, true], 'the third failure in a row waits 4 days');
  assert.deepEqual([due({ ...third, fails: 20 }, '2026-03-10'), due({ ...third, fails: 20 }, '2026-03-11')], [false, true], 'the wait stops at MAX_DAYS');
  assert.deepEqual([nextFails({ result: 'failed' }), nextFails({ result: 'unchanged', fails: 5 }), nextFails(third, true)], [2, 1, 3], 'an older failed record counts as one, a check that went through starts again, and a copy saved during the check counts as no failure');
  const { derive } = await import('../tools/lib/sources.mjs');
  const chains = { chains: new Map([['u', ['raw/refs/u.md']]]), files: new Map([['raw/refs/u.md', { data: { fetched: '2026-01-01' } }]]) };
  assert.equal(derive([], { sources: { u: { result: 'failed', fails: 0 } } }, chains).sources.u.fails, 0, 'a first check that met a copy saved mid-check stays at no failures');
  assert.deepEqual([refuses({ ...third, fails: 2 }), refuses(third), overdue(third, '2026-06-01'), overdue({ ...third, fails: 2 }, '2026-06-01')], [false, true, false, true]);

  const server = await serve(t, {});
  const v = makeVault(t);
  for (const name of ['a', 'b']) saved(v, `raw/refs/${name}.md`, { url: server.url(`/${name}`), fetched: '2026-10-01', sha256: sha256('Old text.\n') }, 'Old text.\n');
  for (let i = 0; i < 3; i++) await refresh(v);
  assert.equal(derived(v).sources[server.url('/a')].fails, 3, 'three failed checks in a row');
  const failed = sectionOf(v.run('review.mjs', ['status']).stdout, 'Source checks that failed') ?? [];
  assert.deepEqual(failed, ['- 2 sources that failed 3 or more checks in a row are left out: refresh tries them less often, and .state/derived.json holds why.']);
});
