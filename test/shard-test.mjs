// node:test for one shard of a test file (see test/shard.mjs): of the file's top-level tests and suites, in the order
// they register, shard i of n takes every nth from the ith. A suite's own tests go with it.
import real, * as all from 'node:test';

const [i, n] = new URL(import.meta.url).search.slice(1).split('/').map(Number);
let seen = 0;
let inSuite = 0;
const ours = () => inSuite > 0 || seen++ % n === i;

const asTest = fn => function (...args) { return ours() ? fn.apply(this, args) : Promise.resolve(); };
const asSuite = fn => function (...args) {
  if (!ours()) return Promise.resolve();
  const at = args.findLastIndex(a => typeof a === 'function');
  if (at >= 0) {
    const body = args[at];
    args[at] = function (...a) {
      inSuite++;
      let out;
      try { out = body.apply(this, a); } catch (e) { inSuite--; throw e; }
      if (typeof out?.then === 'function') return out.finally(() => { inSuite--; });
      inSuite--;
      return out;
    };
  }
  return fn.apply(this, args);
};
// The function and its skip, todo and only forms; anything else on it, such as mock or before, is node:test's own.
function wrap(base, as) {
  const out = as(base);
  for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(base))) if (!['length', 'name', 'prototype'].includes(k)) Object.defineProperty(out, k, d);
  for (const k of ['skip', 'todo', 'only']) if (typeof base[k] === 'function') out[k] = as(base[k]);
  return out;
}

export * from 'node:test';
export const it = wrap(all.it, asTest);
export const describe = wrap(all.describe, asSuite);
export const suite = wrap(all.suite, asSuite);
export const test = wrap(real, asTest);
Object.assign(test, { it, describe, suite, test });
export default test;
