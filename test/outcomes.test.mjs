import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sessionId } from './fixture.mjs';

const WATCHED = { lint: {}, refresh: { series: ['https://example.com/notes'] } };
const check = async (t, name, { lint, radar, config = WATCHED }) => {
  const { OUTCOMES } = await makeVault(t).import('lib/outcomes.mjs');
  const state = f => ({ 'lint.json': lint, 'radar.json': radar })[f];
  return OUTCOMES.find(o => o.name === name).check({ day: '2026-12-15', state, config }).map(p => p.key);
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
