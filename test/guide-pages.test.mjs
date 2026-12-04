import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sessionId, userTurn, assistantTurn, offerOf, pageNote, keepAllowed } from './fixture.mjs';

// A guide holds the steps for building something in the domain; concept, entity and guide pages may list common
// mistakes and a checklist.

const REL = 'wiki/glim/code/export-mesh.md';
const guide = () => pageNote({ kind: 'guide', summary: "'Exporting a mesh for the engine.'", body: [
  '1. Apply scale.', '2. Export as FBX.', '',
  '## Common mistakes', '- Exporting before applying scale, so the mesh imports a hundred times too big.',
  '- 2026-11-10 · session abcd1234 · `mesh.fbx` · error: "mesh too large" · fixed by: applying scale', '',
  '## Checklist', '- [ ] Scale applied', '- [ ] Normals face out'] });

test('a guide page with common mistakes and a checklist lints clean and is listed and found as a guide', async t => {
  const v = makeVault(t);
  v.write(REL, guide());
  v.write('wiki/glim/code/meshes.md', pageNote({ kind: 'concept', body: ['What a mesh is.', '', '## Common mistakes', '- Too many tris.', '', '## Checklist', '- [ ] Under budget'] }));
  v.write('wiki/glim/code/code.md', pageNote({ body: ['[[export-mesh]] and [[meshes]].', '', '## Rules'] }));
  assert.equal(v.run('build.mjs').code, 0);
  const lint = await (await v.import('lib/lint.mjs')).lint();
  assert.deepEqual(lint.filter(f => f.file.startsWith('wiki/')), []);
  assert.match(v.read('index.md'), /export-mesh.* · guide page · /);
  const s = v.run('search.mjs', ['export', '--kind', 'guide']);
  assert.equal(s.code, 0, s.stderr);
  assert.match(s.stdout, /^1\. glim\/export-mesh · guide page · topic code$/m);
  assert.doesNotMatch(v.run('search.mjs', ['mesh', '--kind', 'guide']).stdout, /meshes/);
});

test('a page offer for a guide goes through', async t => {
  const v = makeVault(t, { config: { autonomy: { capture: 'auto', askFirst: ['pages'] } } });
  const sid = sessionId();
  v.startSession(sid, { transcript: v.transcript(sid, [userTurn('hi'), assistantTurn('Noted.')]) });
  const r = v.propose(sid, { page: REL, text: guide() });
  assert.equal(r.code, 0, r.stderr);
  const o = offerOf(r.stdout);
  assert.ok(o, r.stdout);
  const k = keepAllowed(v, sid, o.id, o.text);
  assert.equal(k.code, 0, k.stderr);
  // Keep dates its write back, so the build it runs gives the page its TL;DR block at once.
  const { withoutTldr } = await v.import('lib/tldr.mjs');
  assert.equal(withoutTldr(v.read(REL)), guide());
});
