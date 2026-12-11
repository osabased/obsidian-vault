import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, cleanEnv, ruleNote, pageNote as page, sourcePage, userTurn, sessionId, sectionOf, withFields, sha256, lintFound } from './fixture.mjs';


test('review sources lists the files in raw/refs/ no source page names, and status lists them too', t => {
  const v = makeVault(t);
  for (const f of ['raw/refs/named.md', 'raw/refs/shop.png', 'raw/refs/docs/strict.md', 'raw/refs/.obsidian-tmp']) v.write(f, 'x');
  v.write('wiki/glim/source-named.md', sourcePage({ source: 'raw/refs/named.md' }));
  v.write('wiki/glim/source-web.md', sourcePage({ source: 'https://example.com/web' }));
  v.write('wiki/glim/shop-grid.md', page({ kind: 'concept', body: ['A grid.[^1]', '', '[^1]: raw/refs/shop.png'] }));
  const r = v.run('review.mjs', ['sources']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'raw/refs/docs/strict.md\nraw/refs/shop.png\n', 'a footnote cites a source but does not ingest it');
  assert.equal(v.exists('log.md'), false, 'listing the sources is not a /lint run');
  assert.deepEqual(sectionOf(v.run('review.mjs', ['status']).stdout, 'Sources in raw/refs/ no source page names'), [
    '- raw/refs/docs/strict.md', '- raw/refs/shop.png',
  ]);
});

test("a source page's also names the other saves of its source, so review sources leaves them out, and lint checks each exists", async t => {
  const v = makeVault(t);
  for (const f of ['raw/refs/named.md', 'raw/refs/named-again.md', 'raw/refs/blocked.md', 'raw/refs/other.md']) v.write(f, 'x');
  const extra = ['also:', '  - raw/refs/named-again.md', '  - raw/refs/blocked.md'];
  v.write('wiki/glim/source-named.md', page({ kind: 'source', extra: ['source: raw/refs/named.md', ...extra], body: ['## Rules'] }));
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/other.md\n');
  assert.deepEqual((await lintFound(v, /also/)).map(f => f.msg), []);
  v.write('wiki/glim/source-named.md', page({ kind: 'source', extra: ['source: raw/refs/named.md', 'also:', '  - raw/refs/gone.md'], body: ['## Rules'] }));
  assert.deepEqual((await lintFound(v, /also/)).map(f => [f.level, f.msg]), [['error', 'also names raw/refs/gone.md, which is no file under raw/refs/. List the other saves of this source by their paths from the vault root']]);
  v.write('wiki/glim/note.md', page({ kind: 'concept', extra: ['also:', '  - raw/refs/other.md'], body: ['A note.'] }));
  assert.ok((await lintFound(v, /also is for source pages/)).length);
});

test('review sources says so when every source has a page, and takes no other arguments', t => {
  const v = makeVault(t);
  const done = { code: 0, stdout: 'Every file in raw/refs/ has a source page.\n', stderr: '' };
  assert.deepEqual(v.run('review.mjs', ['sources']), done);
  v.write('raw/refs/named.md', 'x');
  v.write('wiki/glim/source-named.md', sourcePage({ source: 'raw/refs/named.md' }));
  assert.deepEqual(v.run('review.mjs', ['sources']), done);
  assert.equal(v.run('review.mjs', ['sources', 'raw/refs']).code, 2);
  assert.deepEqual(v.run('review.mjs', []), { code: 2, stdout: '', stderr: 'usage: node tools/review.mjs status\n       node tools/review.mjs done\n       node tools/review.mjs upkeep\n       node tools/review.mjs upkeep-done\n       node tools/review.mjs unused\n       node tools/review.mjs sources\n       node tools/review.mjs found [session-id] < {"keys": [...], "what": "..."}\n' });
});

test('review sources leaves out the files other tools drop in raw/refs/, and links to folders', t => {
  const v = makeVault(t);
  for (const f of ['raw/refs/kept.md', 'raw/refs/desktop.ini', 'raw/refs/Thumbs.db', 'raw/refs/~$notes.docx', 'raw/refs/big.pdf.crdownload', 'raw/refs/save.tmp']) v.write(f, 'x');
  v.write('elsewhere/inside.md', 'x');
  fs.symlinkSync(v.at('elsewhere'), v.at('raw', 'refs', 'linked'), 'junction');
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/kept.md\n');
});

test('a web page a browser saved whole is one source, its _files folder going with its .html', t => {
  const v = makeVault(t);
  for (const f of ['raw/refs/shop.html', 'raw/refs/shop_files/app.css', 'raw/refs/shop_files/img/logo.png', 'raw/refs/old.htm', 'raw/refs/old_files/a.css', 'raw/refs/loose_files/b.png']) v.write(f, 'x');
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/loose_files/b.png\nraw/refs/old.htm\nraw/refs/shop.html\n');
  v.write('wiki/glim/source-shop.md', sourcePage({ source: 'raw/refs/shop.html' }));
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/loose_files/b.png\nraw/refs/old.htm\n');
});

test('a copy saved from a URL is named by any source page on that URL', t => {
  const v = makeVault(t);
  const saved = url => `---\nurl: ${url}\nfetched: 2026-10-01\n---\nThe page.\n`;
  v.write('raw/refs/page.md', saved('https://example.com/page'));
  v.write('raw/refs/page-again.md', saved('https://example.com/page'));
  v.write('raw/refs/old.md', saved('https://example.com/old'));
  v.write('raw/refs/other.md', saved('https://example.com/other'));
  v.write('wiki/glim/source-page.md', sourcePage({ source: 'raw/refs/page-again.md' }));
  v.write('wiki/glim/source-old.md', sourcePage({ source: 'https://example.com/old' }));
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/other.md\n');
});

test('review status lists the knowledge rules a newer source on their topic may override', t => {
  const v = makeVault(t);
  v.write('raw/refs/cited.md', 'x');
  const knowledge = opts => ruleNote({ kind: 'knowledge', basis: 'source', applies_to: ['src/**'], ...opts });
  v.write('wiki/glim/old-api.md', knowledge({
    extra: ['as_of: 2026-01-01'],
    evidence: ['- 2026-01-01 · source · session 1a2b3c4d · raw/refs/cited.md · dated 2026-01-01 · "x" (a-00000001)'],
  }).replace('## Examples', '## Examples\n- [[wiki/glim/source-linked|source-linked]]'));
  v.write('wiki/glim/prefix-api.md', knowledge({
    extra: ['as_of: 2026-01-01'],
    evidence: ['- 2026-01-01 · source · session 1a2b3c4d · https://example.com/newer · dated 2026-01-01 · "x" (a-00000002)'],
  }));
  v.write('wiki/glim/gone-api.md', knowledge({ extra: ['as_of: 2026-01-01', 'superseded_by: glim/old-api'] }));
  v.write('wiki/glim/source-newer.md', sourcePage({ source: 'https://example.com/newer', dated: '2026-10-10' }));
  v.write('wiki/glim/source-new.md', sourcePage({ source: 'https://example.com/new', dated: '2026-09-30' }));
  v.write('wiki/glim/source-linked.md', sourcePage({ source: 'https://example.com/linked', dated: '2026-09-30' }));
  v.write('wiki/glim/source-cited.md', sourcePage({ source: './raw/refs/cited.md', dated: '2026-05-01' }));
  v.write('wiki/glim/source-old.md', sourcePage({ source: 'https://example.com/old', dated: '2025-12-01' }));
  v.write('wiki/glim/source-undated.md', sourcePage({ source: 'https://example.com/undated' }));
  v.write('wiki/glim/source-layout.md', sourcePage({ source: 'https://example.com/layout', dated: '2026-09-30', topic: 'layout' }));
  v.write('wiki/global/source-global.md', sourcePage({ source: 'https://example.com/global', dated: '2026-09-30', domain: 'global' }));
  assert.deepEqual(sectionOf(v.run('review.mjs', ['status']).stdout, 'Knowledge rules a newer source on their topic may override'), [
    '- glim/old-api, as of 2026-01-01: glim/source-new (dated 2026-09-30) and glim/source-newer (dated 2026-10-10)',
    '- glim/prefix-api, as of 2026-01-01: glim/source-cited (dated 2026-05-01), glim/source-linked (dated 2026-09-30) and glim/source-new (dated 2026-09-30)',
  ]);
});

test('a source rule propose.mjs writes is not one its own source may override', t => {
  const v = makeVault(t);
  const sid = sessionId();
  v.startSession(sid, { transcript: v.transcript(sid, [userTurn('hi')]) });
  v.write('raw/refs/changelog.md', 'The new solver is on by default.\n');
  const r = v.propose(sid, {
    domain: 'glim', slug: 'new-solver', topic: 'code', kind: 'knowledge', basis: 'source', source: 'raw/refs/changelog.md', source_date: '2026-10-01',
    quote: 'The new solver is on by default', do: 'Expect the new solver.', not: 'Assume the old solver.', because: '', applies_to: ['src/**'],
  });
  assert.equal(r.code, 0, r.stderr);
  v.write('wiki/glim/source-changelog.md', sourcePage({ source: 'raw/refs/changelog.md', dated: '2026-10-05' }));
  v.write('wiki/glim/source-blog.md', sourcePage({ source: 'https://example.com/blog', dated: '2026-10-05' }));
  assert.deepEqual(sectionOf(v.run('review.mjs', ['status']).stdout, 'Knowledge rules a newer source on their topic may override'), [
    '- glim/new-solver, as of 2026-10-01: glim/source-blog (dated 2026-10-05)',
  ]);
});

test('review sources never lists derived text, which is not a source to ingest', t => {
  const v = makeVault(t);
  v.write(`derived/${'a'.repeat(64)}.md`, '---\nkind: pdf\n---\nx\n');
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'Every file in raw/refs/ has a source page.\n');
});

test('a folder with a source.md is one source however many files it holds, named by its folder or any path in it', t => {
  const v = makeVault(t);
  for (const f of ['raw/refs/lib/src/a.c', 'raw/refs/lib/src/b.c', 'raw/refs/lib/README', 'raw/refs/other/x.c', 'raw/refs/other/y.c']) v.write(f, 'x');
  v.write('raw/refs/lib/source.md', '---\nurl: https://example.com/glim/lib\ncommit: a1b2c3d4e5f6\n---\n');
  v.write('raw/refs/other/source.md', '---\nurl: https://example.com/glim/other\ncommit: a1b2c3d4e5f6\n---\n');
  v.write('raw/refs/docs/guide.md', 'x');
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/docs/guide.md\nraw/refs/lib\nraw/refs/other\n');
  v.write('wiki/glim/source-lib.md', sourcePage({ source: 'raw/refs/lib' }));
  v.write('wiki/glim/source-other.md', sourcePage({ source: 'raw/refs/other/x.c' }));
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/docs/guide.md\n');
  assert.deepEqual(sectionOf(v.run('review.mjs', ['status']).stdout, 'Sources in raw/refs/ no source page names'), ['- raw/refs/docs/guide.md']);
});

test('a bundle at a new commit of the same URL is a new version, not a source already named', t => {
  const v = makeVault(t);
  const bundle = (name, commit) => {
    v.write(`raw/refs/${name}/a.c`, 'x');
    v.write(`raw/refs/${name}/source.md`, `---\nurl: https://example.com/glim/lib\ncommit: ${commit}\n---\n`);
  };
  bundle('lib-1', 'a1b2c3d');
  bundle('lib-1-again', 'a1b2c3d');
  bundle('lib-2', 'b2c3d4e');
  v.write('wiki/glim/source-lib.md', sourcePage({ source: 'raw/refs/lib-1' }));
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/lib-2\n');
});

const url = 'https://example.com/guide';
const copy = (fields, body) => withFields({ url, ...fields, sha256: sha256(body) }, body);
const EVERY = 'Every file in raw/refs/ has a source page.\n';
const UNVERIFIED = 'Notes a changed source has left unverified';
const sources = v => v.run('review.mjs', ['sources']).stdout;
const unverified = v => {
  v.run('build.mjs');
  return sectionOf(v.run('review.mjs', ['status']).stdout, UNVERIFIED);
};

test('the first hashed copy of a source that has a page is not a source to ingest, and marks nothing unverified', t => {
  const v = makeVault(t);
  v.write('raw/refs/guide.md', withFields({ url, fetched: '2026-10-01' }, 'One.\n'));
  v.write('raw/refs/guide.aaaaaaaa.md', copy({ fetched: '2026-10-02', replaces: 'raw/refs/guide.md', baseline: true }, 'One, whole page.\n'));
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: 'raw/refs/guide.md' }));
  assert.equal(sources(v), EVERY);
  assert.deepEqual(unverified(v), ['None.']);
});

test('a changed copy of a source that has a page is not listed; the page is unverified until it names that copy', t => {
  const v = makeVault(t);
  v.write('raw/refs/guide.md', withFields({ url, fetched: '2026-10-01' }, 'One.\n'));
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: 'raw/refs/guide.md' }));
  v.write('raw/refs/guide.aaaaaaaa.md', copy({ fetched: '2026-10-02', replaces: 'raw/refs/guide.md', baseline: true }, 'One, whole page.\n'));
  v.write('raw/refs/guide.bbbbbbbb.md', copy({ fetched: '2026-10-03', replaces: 'raw/refs/guide.aaaaaaaa.md' }, 'Two, whole page.\n'));
  assert.equal(sources(v), EVERY);
  assert.deepEqual(unverified(v), ['- https://example.com/guide: newer copy raw/refs/guide.bbbbbbbb.md since 2026-10-03 · source page glim/source-guide']);
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: 'raw/refs/guide.bbbbbbbb.md' }));
  assert.equal(sources(v), EVERY);
  assert.deepEqual(unverified(v), ['None.']);
});

test('a page that links a source page left behind its source is unverified with it, listed on the source\'s one line', t => {
  const v = makeVault(t);
  v.write('raw/refs/guide.md', withFields({ url, fetched: '2026-10-01', sha256: 'a'.repeat(64) }, 'One.\n'));
  v.write('raw/refs/guide.bbbbbbbb.md', withFields({ url, fetched: '2026-10-03', sha256: 'b'.repeat(64), replaces: 'raw/refs/guide.md' }, 'Two.\n'));
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: 'raw/refs/guide.md' }));
  v.write('wiki/glim/code/linker.md', page({ kind: 'concept', keywords: ['linker'], body: ['See [[wiki/glim/code/source-guide|source-guide]].'] }));
  assert.deepEqual(unverified(v), ['- https://example.com/guide: newer copy raw/refs/guide.bbbbbbbb.md since 2026-10-03 · source page glim/source-guide · 1 note: glim/linker']);
});

test('two source pages left behind one source are both named on its line', t => {
  const v = makeVault(t);
  v.write('raw/refs/guide.md', withFields({ url, fetched: '2026-10-01', sha256: 'a'.repeat(64) }, 'One.\n'));
  v.write('raw/refs/guide.bbbbbbbb.md', withFields({ url, fetched: '2026-10-03', sha256: 'b'.repeat(64), replaces: 'raw/refs/guide.md' }, 'Two.\n'));
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: 'raw/refs/guide.md' }));
  v.write('wiki/glim/code/source-guide-again.md', sourcePage({ source: 'raw/refs/guide.md' }));
  assert.deepEqual(unverified(v), ['- https://example.com/guide: newer copy raw/refs/guide.bbbbbbbb.md since 2026-10-03 · source pages glim/source-guide, glim/source-guide-again']);
});

test('notes whose changed source is no longer in raw/refs/ are listed on one line with their day', t => {
  const v = makeVault(t);
  v.write('raw/refs/guide.md', withFields({ url, fetched: '2026-10-01', sha256: 'a'.repeat(64) }, 'One.\n'));
  v.write('raw/refs/guide.bbbbbbbb.md', withFields({ url, fetched: '2026-10-03', sha256: 'b'.repeat(64), replaces: 'raw/refs/guide.md' }, 'Two.\n'));
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: 'raw/refs/guide.md' }));
  v.run('build.mjs');
  const file = path.join(v.root, '.state/derived.json');
  const derived = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const e of Object.values(derived.unverified)) e.sources = ['https://gone.invalid/x'];
  fs.writeFileSync(file, JSON.stringify(derived));
  assert.deepEqual(sectionOf(v.run('review.mjs', ['status']).stdout, UNVERIFIED), ['- (sources no longer in raw/refs/) since 2026-10-03 · 1 note: glim/source-guide']);
});

test('a source with no page is listed once, as its newest copy, however its copies were saved', t => {
  const v = makeVault(t);
  v.write('raw/refs/guide.md', withFields({ url, fetched: '2026-10-01' }, 'One.\n'));
  v.write('raw/refs/guide.aaaaaaaa.md', copy({ fetched: '2026-10-02', replaces: 'raw/refs/guide.md', baseline: true }, 'One, whole page.\n'));
  v.write('raw/refs/guide.bbbbbbbb.md', copy({ fetched: '2026-10-03', replaces: 'raw/refs/guide.aaaaaaaa.md' }, 'Two, whole page.\n'));
  const other = b => withFields({ url: 'https://example.com/hand', fetched: b === 'One.\n' ? '2026-10-01' : '2026-10-02', sha256: sha256(b) }, b);
  v.write('raw/refs/hand-1.md', other('One.\n'));
  v.write('raw/refs/hand-2.md', other('Two.\n'));
  v.write('raw/refs/note.md', 'No url.\n');
  assert.equal(sources(v), 'raw/refs/guide.bbbbbbbb.md\nraw/refs/hand-2.md\nraw/refs/note.md\n');
  v.write('wiki/glim/code/source-hand.md', sourcePage({ source: 'raw/refs/hand-1.md' }));
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: `${url}/` }));
  assert.equal(sources(v), 'raw/refs/note.md\n');
});

test('a file of a git repo saved again at a new commit is its source changed, not a new source', t => {
  const v = makeVault(t);
  const git = (c, extra = {}) => withFields({ repo: 'https://github.com/o/r', path: 'README.md', commit: c.repeat(40), fetched: '2026-10-01', ...extra }, `Text ${c}.\n`);
  v.write('raw/refs/readme.md', git('a'));
  v.write('wiki/glim/code/source-readme.md', sourcePage({ source: 'raw/refs/readme.md' }));
  v.write('raw/refs/readme.bbbbbbbb.md', git('b', { fetched: '2026-10-05', replaces: 'raw/refs/readme.md' }));
  assert.equal(sources(v), EVERY);
  assert.deepEqual(unverified(v), ['- https://github.com/o/r README.md: newer copy raw/refs/readme.bbbbbbbb.md since 2026-10-05 · source page glim/source-readme']);
});

test('lint warns on each of two source pages on one source, named by a copy, another copy or its URL', async t => {
  const v = makeVault(t);
  v.write('raw/refs/guide.md', withFields({ url, fetched: '2026-10-01' }, 'One.\n'));
  v.write('raw/refs/guide.aaaaaaaa.md', copy({ fetched: '2026-10-02', replaces: 'raw/refs/guide.md', baseline: true }, 'One, whole page.\n'));
  v.write('raw/refs/lone.md', withFields({ url: 'https://example.com/lone', fetched: '2026-10-01' }, 'Lone.\n'));
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: 'raw/refs/guide.md' }));
  v.write('wiki/glim/code/source-guide-full.md', sourcePage({ source: 'raw/refs/guide.aaaaaaaa.md' }));
  v.write('wiki/glim/code/source-guide-url.md', sourcePage({ source: `${url}/#top` }));
  v.write('wiki/glim/code/source-lone.md', sourcePage({ source: 'raw/refs/lone.md' }));
  const found = (await v.import('lib/lint.mjs')).lint().filter(f => /another source page/.test(f.msg));
  assert.deepEqual(found.map(f => `${f.level} ${f.file}`).sort(), [
    'warn wiki/glim/code/source-guide-full.md', 'warn wiki/glim/code/source-guide-url.md', 'warn wiki/glim/code/source-guide.md',
  ]);
  assert.match(found.find(f => f.file.endsWith('source-guide.md')).msg, /glim\/source-guide-full, glim\/source-guide-url\. Merge them into one/);
});

test('lint warns on a source page on a bare URL that raw/refs/ holds a copy of, since no copy pins it', async t => {
  const v = makeVault(t);
  v.write('raw/refs/guide.md', copy({ fetched: '2026-10-01' }, 'One.\n'));
  v.write('wiki/glim/code/source-guide.md', sourcePage({ source: url }));
  v.write('wiki/glim/code/source-web.md', sourcePage({ source: 'https://example.com/never-saved' }));
  const found = (await v.import('lib/lint.mjs')).lint().filter(f => /source is a URL/.test(f.msg));
  assert.deepEqual(found.map(f => `${f.level} ${f.file}`), ['warn wiki/glim/code/source-guide.md']);
  assert.match(found[0].msg, /raw\/refs\/guide\.md$/);
});

test('copies saved from one URL are one source, named by a page on any of them or on the URL', t => {
  const v = makeVault(t);
  const saved = (u, hash) => `---\nurl: ${u}\nfetched: 2026-10-01\nsha256: ${hash.repeat(64)}\n---\nThe page.\n`;
  v.write('raw/refs/page-v1.md', saved('https://example.com/page', 'a'));
  v.write('raw/refs/page-v2.md', saved('https://example.com/page', 'b'));
  v.write('raw/refs/old-v1.md', saved('https://example.com/old', 'c'));
  v.write('raw/refs/old-v2.md', saved('https://example.com/old', 'd'));
  v.write('raw/refs/new-v1.md', saved('https://example.com/new', 'e'));
  v.write('raw/refs/new-v2.md', saved('https://example.com/new', 'f'));
  v.write('wiki/glim/source-page.md', sourcePage({ source: 'raw/refs/page-v1.md' }));
  v.write('wiki/glim/source-old.md', sourcePage({ source: 'https://example.com/old' }));
  assert.equal(v.run('review.mjs', ['sources']).stdout, 'raw/refs/new-v2.md\n');
});

test('a fresh checkout with core.autocrlf=true leaves the files in raw/ as they were saved', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-eol-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = cleanEnv({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.autocrlf=true', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, env, stdio: 'pipe' });
  const [origin, clone] = ['origin', 'clone'].map(n => path.join(dir, n));
  fs.mkdirSync(path.join(origin, 'raw', 'refs'), { recursive: true });
  fs.copyFileSync(path.resolve(import.meta.dirname, '..', '.gitattributes'), path.join(origin, '.gitattributes'));
  const saved = Buffer.from('---\nurl: https://example.com/a\n---\nOne line.\nAnother.\n');
  fs.writeFileSync(path.join(origin, 'raw', 'refs', 'a.md'), saved);
  git(origin, 'init', '-q');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'save a');
  git(dir, 'clone', '-q', origin, clone);
  assert.deepEqual(fs.readFileSync(path.join(clone, 'raw', 'refs', 'a.md')), saved);
});

test("a rule citing a file in a bundle isn't told the bundle's source page is newer", t => {
  const v = makeVault(t);
  v.write('raw/refs/lib/source.md', '---\nurl: https://example.com/lib\ncommit: a1b2c3d4e5f6\n---\n');
  v.write('raw/refs/lib/a.md', 'x');
  v.write('wiki/glim/bundle-api.md', ruleNote({
    kind: 'knowledge', basis: 'source', applies_to: ['src/**'], extra: ['as_of: 2026-01-01'],
    evidence: ['- 2026-01-01 · source · session 1a2b3c4d · raw/refs/lib/a.md · dated 2026-01-01 · "x" (a-00000001)'],
  }));
  v.write('wiki/glim/source-lib.md', sourcePage({ source: 'raw/refs/lib', dated: '2026-10-10' }));
  assert.deepEqual(sectionOf(v.run('review.mjs', ['status']).stdout, 'Knowledge rules a newer source on their topic may override'), ['None.']);
});

test('a later copy of a page in a doc set, or of a loose file, is a newer source for a rule citing the older copy', t => {
  for (const dir of ['raw/refs', 'raw/refs/docs']) {
    const v = makeVault(t);
    if (dir !== 'raw/refs') v.write(`${dir}/llms.txt`, withFields({ url: 'https://pkg.invalid/llms.txt', fetched: '2026-10-01' }, '- [a](https://pkg.invalid/a.md)\n'));
    v.write(`${dir}/a.md`, withFields({ url: 'https://pkg.invalid/a.md', fetched: '2026-10-01' }, 'old text\n'));
    v.write(`${dir}/a.1234abcd.md`, withFields({ url: 'https://pkg.invalid/a.md', fetched: '2026-10-20', replaces: `${dir}/a.md` }, 'new text\n'));
    v.write('wiki/glim/code/fact.md', ruleNote({
      kind: 'knowledge', basis: 'source', applies_to: ['src/**'], extra: ['as_of: 2026-10-01'],
      evidence: [`- 2026-10-01 · source · session 1a2b3c4d · ${dir}/a.md · dated 2026-10-01 · "old text" (a-00000001)`],
    }));
    v.write('wiki/glim/layout/source-a2.md', sourcePage({ topic: 'layout', source: `${dir}/a.1234abcd.md` }));
    v.run('build.mjs');
    const status = v.run('review.mjs', ['status']).stdout;
    assert.deepEqual(sectionOf(status, 'Knowledge rules a newer source on their topic may override'), ['- glim/fact, as of 2026-10-01: glim/source-a2 (a later copy)'], dir);
    assert.deepEqual(sectionOf(status, 'Notes a changed source has left unverified'), [`- https://pkg.invalid/a.md: newer copy ${dir}/a.1234abcd.md since 2026-10-20 · 1 note: glim/fact`], dir);
  }
});

test('a copy in raw/refs/ is read again when its size or mtime changes, or when it may have changed within one mtime', async t => {
  const v = makeVault(t);
  const { sourceChains } = await v.import('lib/sources.mjs');
  const ids = () => [...sourceChains().chains.keys()];
  const copy = word => withFields({ url: `https://pkg.invalid/${word}`, fetched: '2026-10-01' }, 'hello\n');
  // Saved just before it is read, so the same mtime may yet hold other text.
  const recent = new Date(Date.now() - 500);
  v.write('raw/refs/a.md', copy('one'), { saved: recent });
  assert.deepEqual(ids(), ['https://pkg.invalid/one']);
  v.write('raw/refs/a.md', copy('two'), { saved: recent });
  assert.deepEqual(ids(), ['https://pkg.invalid/two'], 'same size and mtime, read within moments of its save');
  const old = new Date(Date.now() - 3600e3);
  v.write('raw/refs/a.md', copy('three'), { saved: old });
  assert.deepEqual(ids(), ['https://pkg.invalid/three'], 'a new mtime');
  v.write('raw/refs/a.md', copy('fourth'), { saved: old });
  assert.deepEqual(ids(), ['https://pkg.invalid/fourth'], 'a new size');
});

const refsCopy = word => withFields({ url: `https://pkg.invalid/${word}`, fetched: '2026-10-01' }, 'hello\n');
const refsCache = v => JSON.parse(v.read('.state/cache/.refs.json'));

test('a copy whose lstat is refused is unreadable, as when its read is, and the rest of raw/refs/ is still chained', async t => {
  const v = makeVault(t);
  const { sourceChains } = await v.import('lib/sources.mjs');
  v.write('raw/refs/a.md', refsCopy('one'));
  v.write('raw/refs/b.md', refsCopy('two'));
  for (const method of ['lstatSync', 'readFileSync', 'openSync']) {
    const orig = fs[method];
    t.mock.method(fs, method, function (p, ...rest) {
      if (path.basename(String(p)) === 'a.md') throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
      return orig.call(this, p, ...rest);
    });
  }
  const got = sourceChains();
  assert.deepEqual(got.unreadable, ['raw/refs/a.md']);
  assert.deepEqual([...got.chains.keys()], ['https://pkg.invalid/two']);
});

test('a .refs.json entry of the wrong shape is read again, not trusted', async t => {
  const v = makeVault(t);
  const { sourceChains } = await v.import('lib/sources.mjs');
  v.write('raw/refs/a.md', refsCopy('one'));
  sourceChains();
  const file = v.at('.state', 'cache', '.refs.json');
  const good = refsCache(v);
  const damage = {
    'no value': e => { delete e.value; },
    'null value': e => { e.value = null; },
    'empty value': e => { e.value = {}; },
    'data a number': e => { e.value.data = 5; },
    'no mtime': e => { delete e.m; },
  };
  for (const [name, f] of Object.entries(damage)) {
    const c = structuredClone(good);
    f(c.notes['raw/refs/a.md']);
    fs.writeFileSync(file, JSON.stringify(c));
    assert.deepEqual([...sourceChains().chains.keys()], ['https://pkg.invalid/one'], name);
    assert.equal(refsCache(v).notes['raw/refs/a.md'].value.data.url, 'https://pkg.invalid/one', `${name}: the entry is saved whole again`);
  }
  for (const entry of [null, 'x', 7]) {
    fs.writeFileSync(file, JSON.stringify({ ...good, notes: { 'raw/refs/a.md': entry } }));
    assert.deepEqual([...sourceChains().chains.keys()], ['https://pkg.invalid/one'], String(entry));
  }
});

test('a copy deleted from raw/refs/ leaves .refs.json, and a change to the code that parses a copy reads every copy again', async t => {
  const v = makeVault(t);
  const { sourceChains } = await v.import('lib/sources.mjs');
  v.write('raw/refs/a.md', refsCopy('one'));
  v.write('raw/refs/b.md', refsCopy('two'));
  sourceChains();
  fs.rmSync(v.at('raw', 'refs', 'a.md'));
  assert.deepEqual([...sourceChains().chains.keys()], ['https://pkg.invalid/two']);
  assert.deepEqual(Object.keys(refsCache(v).notes), ['raw/refs/b.md']);
  const stamp = refsCache(v).stamp;
  v.write('tools/lib/frontmatter.mjs', `${v.read('tools/lib/frontmatter.mjs')}\n// another shape\n`, { saved: null });
  // A process reads the code once, so the next process sees the change.
  const lib = pathToFileURL(v.at('tools', 'lib', 'sources.mjs')).href;
  execFileSync(process.execPath, ['--input-type=module', '-e', `(await import(${JSON.stringify(lib)})).sourceChains();`], { env: cleanEnv() });
  assert.notEqual(refsCache(v).stamp, stamp);
});

test('a manifest goes by its exact name, so LLMS.txt makes no doc set on any machine, and lint warns on it', async t => {
  for (const name of ['llms.txt', 'LLMS.txt']) {
    const v = makeVault(t);
    v.write(`raw/refs/docs/${name}`, withFields({ url: 'https://pkg.invalid/llms.txt', fetched: '2026-10-01' }, '- [a](https://pkg.invalid/a.md)\n'));
    v.write('raw/refs/docs/a.md', withFields({ url: 'https://pkg.invalid/a.md', fetched: '2026-10-01' }, 'hello\n'));
    const { sourceChains } = await v.import('lib/sources.mjs');
    const { bundleOf, isDocSet } = await v.import('lib/rules.mjs');
    const set = name === 'llms.txt';
    assert.equal(sourceChains().chains.has('raw/refs/docs'), set, name);
    assert.equal(bundleOf('raw/refs/docs/a.md'), set ? 'raw/refs/docs' : null, name);
    assert.equal(isDocSet('raw/refs/docs'), set, name);
    assert.deepEqual(v.run('review.mjs', ['sources']).stdout.trimEnd().split('\n'), set ? ['raw/refs/docs'] : ['raw/refs/docs/LLMS.txt', 'raw/refs/docs/a.md'], name);
    const warned = v.run('lint.mjs').stdout.split('\n').filter(l => l.startsWith(`warn raw/refs/docs/${name}: `));
    assert.deepEqual(warned, set ? [] : [`warn raw/refs/docs/${name}: is named like the manifest llms.txt in another case, so its folder is not a doc set. docSets.manifests names it exactly`], name);
  }
});
