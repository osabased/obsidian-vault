import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// A cache stamped by libStamp() keeps what the old code wrote until a stamped file changes, so a file the stamped
// files import that the stamp leaves out can change what the cache should hold without anyone noticing: on 2026-12-11
// a planted change to sources.mjs, which the index's stamp left out, changed 2,907 of the 3,454 rows of a real index.
// Each libStamp() call is found here by its text, so a new one is checked too.
const LIB = path.resolve(import.meta.dirname, '..', 'tools', 'lib');

// Files any stamp may leave out: they hold no reader, parser or renderer of a note's or source's text. vault.mjs,
// which changes in most commits, is one only while the stamped files call none of its text helpers but readPlain,
// which tldr.mjs reads a page with to write its TL;DR back.
const INFRA = {
  'vault.mjs': 'paths, config, state files and logging',
  'deadline.mjs': 'time budgets',
  'git.mjs': 'git commands for backups and changed files',
  'agents.mjs': 'agent and session names',
  'ext.mjs': 'the plugin\'s name and paths',
  'glob.mjs': 'glob matching for applies_to and domain paths',
  'current.mjs': 'which .live copy is current',
  'versions.mjs': 'version fit, decided at delivery',
  'model.mjs': 'model ids, compared at delivery and lint',
};
// Per stamp, keyed by its file and its list as written: files it leaves out on purpose, each with why.
// The file a stamp is in counts as imported too: a helper only it calls shapes what its cache keeps.
const LEFT_OUT = {
  'rules.mjs frontmatter.mjs,cache.mjs,tldr.mjs,digest.mjs': {
    'rules.mjs': 'the stamp holds the source of parsed(), the only part of rules.mjs the note cache keeps the output of',
  },
  'rules.mjs frontmatter.mjs,rules.mjs': {
    'cache.mjs': 'the store, not the reader: savedUrl() reads the url from a file\'s frontmatter',
    'digest.mjs': 'savedUrl() reads only the url from a file\'s frontmatter',
    'tldr.mjs': 'savedUrl() reads only the url from a file\'s frontmatter',
  },
  'sources.mjs sources.mjs,cache.mjs': {
    'frontmatter.mjs': 'the cached value is a SHA-256 of the file\'s bytes, which no parser changes',
    'rules.mjs': 'the cached value is a SHA-256 of the file\'s bytes, which no parser changes',
    'digest.mjs': 'the cached value is a SHA-256 of the file\'s bytes, which no parser changes',
    'tldr.mjs': 'the cached value is a SHA-256 of the file\'s bytes, which no parser changes',
  },
  'cache.mjs sources.mjs,rules.mjs,frontmatter.mjs,tldr.mjs,digest.mjs': {
    'cache.mjs': 'builds and stores derived.json and the TL;DRs; derive() in sources.mjs and tldr.mjs decide what they hold',
  },
  'sources.mjs frontmatter.mjs,rules.mjs,cache.mjs': {
    'sources.mjs': 'the stamp holds the source of read(), the only part of sources.mjs the copy cache keeps the output of',
    'digest.mjs': 'the cached value is a copy\'s frontmatter, which parsedHead() in rules.mjs reads with frontmatter.mjs',
    'tldr.mjs': 'the cached value is a copy\'s frontmatter, which parsedHead() in rules.mjs reads with frontmatter.mjs',
  },
};

const IMPORT = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"](\.[^'"]+)['"]/g;
const importsOf = file => [...fs.readFileSync(path.join(LIB, file), 'utf8').matchAll(IMPORT)]
  .map(m => path.relative(LIB, path.resolve(LIB, path.dirname(file), m[1])).split(path.sep).join('/'))
  .filter(f => !f.startsWith('..'));
function closure(files) {
  const seen = new Set();
  const walk = f => {
    if (seen.has(f)) return;
    seen.add(f);
    importsOf(f).forEach(walk);
  };
  files.forEach(walk);
  return seen;
}
const sites = fs.readdirSync(LIB).filter(f => f.endsWith('.mjs')).flatMap(file => [...fs.readFileSync(path.join(LIB, file), 'utf8')
  .matchAll(/libStamp\(((?:\s*'[^']+',?)+)\s*\)/g)]
  .map(m => ({ file, list: [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) })))
  .map(s => ({ ...s, key: `${s.file} ${s.list.join(',')}` }));

test('every libStamp() is found, and names files that exist', () => {
  const calls = fs.readdirSync(LIB).filter(f => f.endsWith('.mjs') && f !== 'vault.mjs')
    .reduce((n, f) => n + (fs.readFileSync(path.join(LIB, f), 'utf8').match(/libStamp\(/g)?.length ?? 0), 0);
  assert.equal(sites.length, calls, 'each libStamp() call names its files as string literals, so this test can read them');
  for (const { key, list } of sites) for (const f of list) assert.ok(fs.existsSync(path.join(LIB, f)), `${key}: no tools/lib/${f}`);
});

test('a stamp names every file its files import, but for infrastructure and the files it leaves out with a reason', () => {
  const gaps = sites.flatMap(({ key, file, list }) => [...closure([...list, file])]
    .filter(f => !list.includes(f) && !INFRA[f] && !LEFT_OUT[key]?.[f])
    .map(f => `${key}: imports ${f}, which it doesn't stamp`));
  assert.deepEqual(gaps, [], 'add each file to its stamp, or to LEFT_OUT or INFRA in this test with the reason');
});

test('each file left out with a reason is still imported and still left out', () => {
  const keys = new Set(sites.map(s => s.key));
  for (const [key, files] of Object.entries(LEFT_OUT)) {
    assert.ok(keys.has(key), `LEFT_OUT names ${key}, which is no libStamp() call now`);
    const { list, file } = sites.find(s => s.key === key);
    for (const f of Object.keys(files)) assert.ok(closure([...list, file]).has(f) && !list.includes(f), `${key}: ${f} needs no entry in LEFT_OUT`);
  }
});
