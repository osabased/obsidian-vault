import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, pageNote as page, sessionId, prompt } from './fixture.mjs';

const pointed = out => (out?.hookSpecificOutput?.additionalContext ?? '').split('\n').filter(l => /^- \S+ \(\w+ page\)/.test(l)).map(l => l.split(' ')[1]);
const ask = (v, text, cwd) => pointed(prompt(v, sessionId(), text, { cwd }));

test('a prompt the user did not type points to no page', t => {
  const v = makeVault(t);
  v.write('wiki/glim/toast-states.md', page({ keywords: ['notification'] }));
  const notice = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Done</summary>\n</task-notification>';
  assert.deepEqual(ask(v, notice, v.project), []);
  assert.deepEqual(ask(v, 'show a notification when it saves', v.project), ['glim/toast-states']);
});

test('in the vault folder one single-word keyword in passing points to no page, though it does in a project', t => {
  const v = makeVault(t);
  v.write('wiki/glim/combo-design.md', page({ keywords: ['block'] }));
  assert.deepEqual(ask(v, 'delete the block from the instructions', v.root), []);
  assert.deepEqual(ask(v, 'delete the block from the instructions', v.project), ['glim/combo-design']);
});

test('in the vault folder a phrase, two keywords or a keyword naming the page is enough', t => {
  const v = makeVault(t);
  v.write('wiki/glim/frame-data.md', page({ keywords: ['startup frames'] }));
  v.write('wiki/glim/combo-design.md', page({ keywords: ['block', 'cancel'] }));
  v.write('wiki/glim/grid.md', page({ keywords: ['grid'] }));
  assert.deepEqual(ask(v, 'what are startup frames', v.root), ['glim/frame-data']);
  assert.deepEqual(ask(v, 'can a block cancel', v.root), ['glim/combo-design']);
  assert.deepEqual(ask(v, 'how wide is the grid', v.root), ['glim/grid']);
});

test('in the vault folder a lone keyword stands when another prompt word is rare across the pages and on this one', t => {
  const v = makeVault(t);
  v.write('wiki/glim/combo-design.md', page({ keywords: ['block'] }));
  v.write('wiki/glim/level-design.md', page({ keywords: ['blockout'] }));
  v.write('wiki/glim/sound-design.md', page({ keywords: ['mixing'] }));
  assert.deepEqual(ask(v, 'a combo that ends in a block', v.root), ['glim/combo-design']);
  assert.deepEqual(ask(v, 'the design of this block', v.root), [], 'a word three pages share backs none of them');
});
