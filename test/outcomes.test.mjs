import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sessionId } from './fixture.mjs';

const WATCHED = { lint: {}, refresh: { series: ['https://example.com/notes'] } };
const NOW = Date.parse('2026-12-15T12:00:00');
const HOUR = 36e5;
const check = async (t, name, { lint, radar, tidy, backup, config = WATCHED, build = {}, unswept = [] }) => {
  const { OUTCOMES } = await makeVault(t).import('lib/outcomes.mjs');
  const state = f => ({ 'lint.json': lint, 'radar.json': radar, 'tidy.json': tidy, 'backup.json': backup })[f];
  const ctx = { day: '2026-12-15', now: NOW, state, config, build: () => ({ built: 0, stopped: 0, ...build }), unswept: () => unswept };
  return OUTCOMES.find(o => o.name === name).check(ctx).map(p => p.key);
};

test('upkeep offered on an earlier day and never finished is a problem; one that finished, or offered today, is not', async t => {
  assert.deepEqual(await check(t, 'upkeep', { lint: { nudged: '2026-12-13', at: '2026-12-10T10:00:00Z' } }), ['upkeep:2026-12-13']);
  assert.deepEqual(await check(t, 'upkeep', { lint: { nudged: '2026-12-13', upkeep: '2026-12-13T12:00:00' } }), []);
  assert.deepEqual(await check(t, 'upkeep', { lint: { nudged: '2026-12-13', at: '2026-12-14T12:00:00' } }), []);
  assert.deepEqual(await check(t, 'upkeep', { lint: { nudged: '2026-12-15' } }), []);
  assert.deepEqual(await check(t, 'upkeep', { lint: {} }), []);
  assert.deepEqual(await check(t, 'upkeep', { lint: { nudged: '2026-12-13' }, config: { lint: { upkeep: false }, refresh: {} } }), []);
});

test('a radar check started on an earlier day with no result is a problem, and only while a series is watched', async t => {
  const lint = { radar: '2026-12-13' };
  assert.deepEqual(await check(t, 'radar check', { lint, radar: { at: '2026-12-10T10:00:00' } }), ['radar:2026-12-13']);
  assert.deepEqual(await check(t, 'radar check', { lint, radar: null }), ['radar:2026-12-13']);
  assert.deepEqual(await check(t, 'radar check', { lint, radar: { at: '2026-12-13T10:00:00' } }), []);
  assert.deepEqual(await check(t, 'radar check', { lint, radar: null, config: { lint: {}, refresh: {} } }), []);
  assert.deepEqual(await check(t, 'radar check', { lint: { radar: '2026-12-15' }, radar: null }), []);
});

test('lint reports a process that never finished, from the records it keeps', async t => {
  const v = makeVault(t);
  v.write('.state/lint.json', JSON.stringify({ nudged: '2020-01-01' }));
  const found = (await v.import('lib/lint.mjs')).lint().filter(f => f.file === '.state/lint.json');
  assert.equal(found.length, 1);
  assert.match(found[0].msg, /upkeep was offered to a session on 2020-01-01/);
});

test('session start tells of a process that never finished once a day', async t => {
  const v = makeVault(t);
  v.write('.state/lint.json', JSON.stringify({ nudged: '2020-01-01' }));
  const said = () => v.startSession(sessionId())?.hookSpecificOutput.additionalContext ?? '';
  assert.match(said(), /upkeep was offered to a session on 2020-01-01/);
  assert.doesNotMatch(said(), /upkeep was offered/);
});

test('a problem shown today is held back until tomorrow', async t => {
  const { unshown, markShown } = await makeVault(t).import('lib/outcomes.mjs');
  const p = [{ key: 'upkeep:2020-01-01' }, { key: 'radar:2020-01-01' }];
  markShown(p.slice(0, 1));
  assert.deepEqual(unshown(p).map(x => x.key), ['radar:2020-01-01']);
});

test('radar finds handed on an earlier day and still waiting are a problem; none waiting, or handed today, is not', async t => {
  assert.deepEqual(await check(t, 'radar hand-off', { radar: { found: ['a'], handed: '2026-12-14' } }), ['hand-off:2026-12-14']);
  assert.deepEqual(await check(t, 'radar hand-off', { radar: { found: [], handed: '2026-12-14' } }), []);
  assert.deepEqual(await check(t, 'radar hand-off', { radar: { found: ['a'], handed: '2026-12-15' } }), []);
});

test('a tidy that last finished two or more days ago is a problem', async t => {
  assert.deepEqual(await check(t, 'tidy', { tidy: { at: new Date(NOW - 3 * 24 * HOUR).toISOString() } }).then(k => k.length), 1);
  assert.deepEqual(await check(t, 'tidy', { tidy: { at: new Date(NOW - 20 * HOUR).toISOString() } }), []);
  assert.deepEqual(await check(t, 'tidy', {}), []);
});

test('builds that kept stopping a day past the last full one are a problem; one stop, or one since a full build, is not', async t => {
  const built = NOW - 3 * 24 * HOUR;
  assert.equal((await check(t, 'build', { build: { built, stopped: NOW - 2 * HOUR } })).length, 1);
  assert.deepEqual(await check(t, 'build', { build: { built, stopped: NOW - 10 * 60e3 } }), [], 'a start an hour on may still finish it');
  assert.deepEqual(await check(t, 'build', { build: { built: NOW - 2 * HOUR, stopped: NOW - 3 * HOUR } }), []);
  assert.deepEqual(await check(t, 'build', { build: { built: NOW - 5 * HOUR, stopped: NOW - 2 * HOUR } }), []);
});

test('offers a sweep left past its time are one problem, named by the oldest', async t => {
  const unswept = [{ id: 'o-2', at: '2026-12-12T00:00:00Z' }, { id: 'o-1', at: '2026-12-10T00:00:00Z' }];
  assert.deepEqual(await check(t, 'sweep', { unswept }), ['sweep:o-1']);
  assert.deepEqual(await check(t, 'sweep', {}), []);
});

test('a /lint or upkeep with no backup near it is a problem', async t => {
  const lint = { at: new Date(NOW - HOUR).toISOString() };
  assert.equal((await check(t, 'backup', { lint, backup: { at: new Date(NOW - 3 * 24 * HOUR).toISOString() } })).length, 1);
  assert.equal((await check(t, 'backup', { lint })).length, 1, 'no backup at all');
  assert.deepEqual(await check(t, 'backup', { lint, backup: { at: new Date(NOW - 2 * HOUR).toISOString() } }), []);
  assert.deepEqual(await check(t, 'backup', { lint: {} }), []);
});

test('the sweep check finds an offer a quiet session left a day past sweepAfterHours', async t => {
  const v = makeVault(t);
  const { unswept } = await v.import('lib/queue.mjs');
  const old = new Date(Date.now() - 3 * 24 * HOUR).toISOString();
  v.write('.state/sessions/91170002-0000-4000-8000-000000000002.json', JSON.stringify({ last_seen: old }));
  v.write('.state/offers/o-91170002.json', JSON.stringify({ id: 'o-91170002', kind: 'rule', state: 'pending', session: '91170002-0000-4000-8000-000000000002', at: old }));
  assert.deepEqual(unswept().map(o => o.id), ['o-91170002']);
});
