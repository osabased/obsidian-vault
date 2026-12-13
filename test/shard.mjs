// test/affected.mjs preloads this to run a long test file as several processes at once, VAULT_TEST_SHARD=i/n naming
// this one: the file's import of node:test gets test/shard-test.mjs, which registers only shard i's top-level tests.
import module from 'node:module';

// node --test preloads this into itself as well as into the file's process, which alone has NODE_TEST_CONTEXT. That
// process then drops the selector, so nothing the tests start is sharded.
const want = process.env.VAULT_TEST_SHARD;
if (want && process.env.NODE_TEST_CONTEXT) {
  delete process.env.VAULT_TEST_SHARD;
  process.env.NODE_OPTIONS = (process.env.NODE_OPTIONS ?? '').split(' ').filter(o => o !== `--import=${import.meta.url}`).join(' ');
  const url = new URL(`shard-test.mjs?${want}`, import.meta.url).href;
  module.registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'node:test' && (context.parentURL ?? '').endsWith('.test.mjs')) return { url, format: 'module', shortCircuit: true };
      return next(specifier, context);
    },
  });
}
