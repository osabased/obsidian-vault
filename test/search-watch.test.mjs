import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeVault, pageNote as page, cleanEnv } from './fixture.mjs';

// The index watcher's tests, apart from search.test.mjs: each spends most of its time waiting on a watcher process, so
// they wait at once.
const ON = { env: { VAULT_INDEX: '1' } };
const indexFiles = v => fs.readdirSync(v.at('.state', 'index')).filter(f => /^index-.*\.db$/.test(f));

describe('the index watcher', { concurrency: true }, () => {
  test('the watcher builds the generated files once the notes stop changing', async t => {
    const v = makeVault(t);
    v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
    const watching = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 60e3 });
    try {
      await until(() => v.exists('index.md') && v.read('index.md').includes('wiki/glim/code/motion'), 'the first build');
      v.write('wiki/glim/code/zebra-gaps.md', page({ kind: 'concept', summary: "'Gaps between zebras.'" }));
      await until(() => v.read('index.md').includes('zebra-gaps'), 'a build after the new note');
    } finally {
      // The vault is removed after the test, which Windows refuses while the watcher holds its files.
      v.run('index-watch.mjs', ['--stop'], ON);
      await watching;
    }
  });
  
  test('the watcher indexes a source saved under raw/refs/ after it started', async t => {
    const v = makeVault(t);
    v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
    v.write('raw/refs/old-guide.md', ['---', 'url: https://example.com/o', 'fetched: 2026-01-01', '---', '', 'Nothing here.'].join('\n'));
    const watching = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 60e3 });
    // Read the index itself: a search with no index ranks in memory and would find the source anyway.
    const indexed = rel => {
      const dir = v.at('.state', 'index');
      const dbs = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^index-.+\.db$/.test(f)) : [];
      return dbs.some(f => {
        const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
        try { return !!db.prepare('select 1 from notes where rel = ?').get(rel); } catch { return false; } finally { db.close(); }
      });
    };
    const found = () => indexed('raw/refs/new-guide.md');
    try {
      await until(() => indexed('raw/refs/old-guide.md'), 'the first build');
      v.write('raw/refs/new-guide.md', ['---', 'url: https://example.com/n', 'fetched: 2026-01-01', '---', '', 'The zqwarp flag.'].join('\n'));
      await until(found, 'the new source in the index');
    } finally {
      v.run('index-watch.mjs', ['--stop'], ON);
      await watching;
    }
  });

  test("a watcher whose copy of tools/ a commit replaced hands over to the current copy's, which builds its index and the generated files", async t => {
    const v = makeVault(t);
    v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
    const now = v.makeLive({ tree: 'b'.repeat(40) });
    // A copy whose code stamps the index differently, made current only once the old copy's watcher has built its own.
    fs.appendFileSync(v.at('.live', now, 'lib', 'tldr.mjs'), '\n// changed\n');
    const old = v.makeLive({ tree: 'a'.repeat(40) });
    const ready = () => indexFiles(v).filter(f => metaOf(v, f, 'ready')).length;
    const watching = v.runAsync(`../.live/${old}/index-watch.mjs`, [], { ...ON, timeout: 90e3 });
    try {
      await until(() => fs.existsSync(v.at('.state', 'index')) && ready() === 1, "the old copy's index");
      // A copy whose index-watch.mjs can't be read for a beat, as one held open by a virus scan, is tried again.
      const file = v.at('.live', now, 'index-watch.mjs');
      fs.renameSync(file, `${file}.away`);
      fs.writeFileSync(v.at('.live', 'current'), now);
      await new Promise(r => setTimeout(r, 7000));
      fs.renameSync(`${file}.away`, file);
      await until(() => ready() === 2, "the current copy's index");
      // Leased, so a hook doesn't prune it once a later checkout leaves it behind.
      assert.ok(fs.existsSync(v.at('.live', now, `.lease.${watcherRow(v).pid}`)), 'the copy it runs is leased');
      v.write('wiki/glim/code/zqwarp.md', page({ kind: 'concept', summary: "'The zqwarp flag.'" }));
      await until(() => fs.existsSync(v.at('index.md')) && v.read('index.md').includes('zqwarp'), 'the generated files');
    } finally {
      v.run(`../.live/${now}/index-watch.mjs`, ['--stop'], ON);
      v.run(`../.live/${old}/index-watch.mjs`, ['--stop'], ON);
      await watching;
    }
  });
  
  test("a watcher keeps running when a checkout makes current a copy whose watcher can't run on a worker, or fails as it starts", async t => {
    const v = makeVault(t);
    v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
    const before = v.makeLive({ tree: 'b'.repeat(40) });
    fs.writeFileSync(v.at('.live', before, 'index-watch.mjs'), "import { isMainThread } from 'node:worker_threads';\nif (!isMainThread) process.exit(0);\n");
    const broken = v.makeLive({ tree: 'c'.repeat(40) });
    fs.writeFileSync(v.at('.live', broken, 'index-watch.mjs'), "// workerData?.role\nthrow new Error('boom');\n");
    const old = v.makeLive({ tree: 'a'.repeat(40) });
    let exited = false;
    const watching = v.runAsync(`../.live/${old}/index-watch.mjs`, [], { ...ON, timeout: 60e3 }).finally(() => { exited = true; });
    try {
      await until(() => watcherRow(v)?.beat, 'the first beat');
      fs.writeFileSync(v.at('.live', 'current'), before);
      await new Promise(r => setTimeout(r, 8000));
      assert.ok(!exited, 'the watcher exited');
      fs.writeFileSync(v.at('.live', 'current'), broken);
      await new Promise(r => setTimeout(r, 8000));
      assert.ok(!exited, 'the watcher exited with the copy it swapped in');
      const t = Date.now();
      await until(() => watcherRow(v).beat > t, 'a beat from the watcher it went back to');
    } finally {
      v.run(`../.live/${old}/index-watch.mjs`, ['--stop'], ON);
      await watching;
    }
  });
  
  test('--stop run with the current copy ends a watcher that swaps to that copy afterward', async t => {
    const v = makeVault(t);
    v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
    const now = v.makeLive({ tree: 'b'.repeat(40) });
    fs.appendFileSync(v.at('.live', now, 'lib', 'tldr.mjs'), '\n// changed\n');
    v.run(`../.live/${now}/index-watch.mjs`, ['--build'], ON);
    const old = v.makeLive({ tree: 'a'.repeat(40) });
    const watching = v.runAsync(`../.live/${old}/index-watch.mjs`, [], { ...ON, timeout: 30e3 });
    await until(() => indexFiles(v).some(f => JSON.parse(metaOf(v, f, 'watcher') ?? 'null')?.beat), 'the first beat');
    v.run(`../.live/${now}/index-watch.mjs`, ['--stop'], ON);
    fs.writeFileSync(v.at('.live', 'current'), now);
    const r = await watching;
    assert.equal(r.code, 0, 'the watcher exits once it swaps');
  });
  
  // A watcher started before the watcher ran on a worker builds the generated files on a worker of this file, with no role.
  test('a worker of index-watch.mjs given no role builds the generated files and ends', t => {
    const v = makeVault(t);
    v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
    const url = JSON.stringify(pathToFileURL(v.at('tools', 'index-watch.mjs')).href);
    execFileSync(process.execPath, ['--input-type=module', '-e',
      `const { Worker } = await import('node:worker_threads'); new Worker(new URL(${url}), { execArgv: [] }).on('exit', c => process.exit(c));`,
    ], { cwd: v.root, env: cleanEnv(ON.env), timeout: 20e3 });
    assert.ok(fs.existsSync(v.at('index.md')));
  });
  
  // A meta value of the index file f, or null while it has none.
  function metaOf(v, f, key) {
    const db = new DatabaseSync(v.at('.state', 'index', f), { readOnly: true });
    try { return db.prepare('select v from meta where k = ?').get(key)?.v ?? null; } catch { return null; } finally { db.close(); }
  }
  
  // The watcher's row in its index, as a hook reads it to tell whether a watcher keeps the index current.
  function watcherRow(v) {
    const f = fs.existsSync(v.at('.state', 'index')) && indexFiles(v)[0];
    return f ? JSON.parse(metaOf(v, f, 'watcher') ?? 'null') : null;
  }
  
  const until = async (ok, what) => {
    for (const end = Date.now() + 30e3; Date.now() < end; await new Promise(r => setTimeout(r, 200))) if (ok()) return;
    assert.fail(`timed out waiting for ${what}`);
  };
  
  test('--stop ends a watcher waiting on standby too, rather than handing it the index', async t => {
    const v = makeVault(t);
    v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
    const active = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 40e3 });
    await until(() => watcherRow(v)?.pid, 'the first watcher');
    // The standby looks every 5 s, so one still running 20 s after the stop has taken over.
    const standby = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 25e3 });
    await new Promise(r => setTimeout(r, 1000));
    v.run('index-watch.mjs', ['--stop'], ON);
    const [a, s] = await Promise.all([active, standby]);
    assert.equal(a.signal, null, 'the active watcher exits');
    assert.equal(s.signal, null, 'the standby exits rather than taking over');
  });
  
  test('the watcher keeps its heartbeat while it builds the generated files', async t => {
    const v = makeVault(t);
    // Enough text that the build holds build.lock past a beat (BEAT_MS, 5 s): about 6 s here (2026-12-09).
    const lines = i => Array.from({ length: 200 }, (_, j) => `Line ${j} on page ${i}, zebra ${j % 7}, with a [[link-${j}]] and more words.`);
    for (let i = 0; i < 3000; i++) v.write(`wiki/glim/code/p${i}.md`, page({ kind: 'concept', summary: `'Page ${i}.'`, body: ["## Agent's reading", ...lines(i)] }));
    const watching = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 120e3 });
    const lock = v.at('.state', 'build.lock');
    let since = null;
    let beat = false;
    try {
      for (const end = Date.now() + 90e3; Date.now() < end && !beat; await new Promise(r => setTimeout(r, 100))) {
        if (!fs.existsSync(lock)) {
          if (since) break;
          continue;
        }
        since ??= Date.now();
        // A beat newer than the first sight of the lock, read while the lock is still held, came during the build.
        beat = watcherRow(v)?.beat > since && fs.existsSync(lock);
      }
      assert.ok(since, 'the watcher built the generated files');
      assert.ok(beat, `no beat in the ${Date.now() - since} ms the build held its lock`);
    } finally {
      v.run('index-watch.mjs', ['--stop'], ON);
      await watching;
    }
  });
});
