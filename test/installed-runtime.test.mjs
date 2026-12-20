import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { currentCopy, superseded } from '../tools/lib/current.mjs';
import { liveTools } from '../hooks/live.mjs';

test('installed versions stay independent of checkout refresh and support rollback', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault install '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'tools'));
  fs.writeFileSync(path.join(root, 'vault.config.json'), '{}');
  const pointer = path.join(root, '.live', 'managed');
  function activate(id) {
    const sha = id.repeat(40);
    const dir = path.join(root, '.live', 'installed', sha);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.tree'), sha);
    fs.writeFileSync(pointer, sha);
    return dir;
  }
  assert.equal(currentCopy(root), null);
  const a = activate('a');
  assert.equal(liveTools(root, { refresh: true }), a);
  const b = activate('b');
  assert.equal(superseded(a, root), b);
  activate('a');
  assert.equal(currentCopy(root), a);
  fs.writeFileSync(pointer, '../outside');
  assert.throws(() => currentCopy(root), /Invalid/);
  fs.writeFileSync(pointer, 'c'.repeat(40));
  assert.throws(() => liveTools(root, {}), /ENOENT/);
});
