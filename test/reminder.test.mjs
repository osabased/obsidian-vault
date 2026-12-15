import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, ruleNote, sessionId } from './fixture.mjs';

const DAY = 864e5;
const ago = ms => new Date(Date.now() - ms);
const stamp = (v, at) => v.write('.state/lint.json', `${JSON.stringify({ at: at.toISOString(), errors: 0 })}\n`);
const note = (v, i, saved) => {
  const rel = `wiki/glim/code/r${i}.md`;
  v.write(rel, ruleNote({ doLine: `Do thing ${i}.`, because: 'It reads better.' }), { saved });
};
const reminder = v => v.startSession(sessionId())?.hookSpecificOutput.additionalContext.split('\n\n').find(l => l.startsWith('Vault: /lint')) ?? null;
const remind = (v, what) => `Vault: /lint ${what}. Remind the user to run /lint in \`${v.root.replace(/\\/g, '/')}\`.`;

test('session start reminds about /lint once notes change, not on a quiet vault', t => {
  const v = makeVault(t, { config: { lint: { upkeep: false } } });
  assert.equal(reminder(v), null, 'nothing to lint yet');
  note(v, 1, ago(30 * DAY));
  assert.equal(reminder(v), remind(v, "hasn't run yet, and the vault has 1 note"));

  stamp(v, ago(20 * DAY));
  assert.equal(reminder(v), null, 'no note changed since /lint ran, however long ago');
  note(v, 2, ago(3600e3));
  assert.equal(reminder(v), remind(v, 'last ran 20 days ago, and 1 note changed since'));
});

test('session start reminds sooner when remindAfterNotes notes changed', t => {
  const v = makeVault(t, { config: { lint: { upkeep: false } } });
  stamp(v, ago(DAY + 3600e3));
  for (let i = 1; i <= 9; i++) note(v, i, ago(3600e3));
  assert.equal(reminder(v), null, 'nine notes, one day');
  note(v, 10, ago(3600e3));
  assert.equal(reminder(v), remind(v, 'last ran 1 day ago, and 10 notes changed since'));
  stamp(v, ago(2 * 3600e3));
  assert.equal(reminder(v), remind(v, 'last ran today, and 10 notes changed since'));
});

test('the notes /lint changes before review.mjs done don\'t count toward the next reminder', t => {
  const v = makeVault(t, { config: { lint: { remindAfterDays: 0, upkeep: false } } });
  note(v, 1, ago(30 * DAY));
  assert.equal(v.run('review.mjs', ['status']).code, 0);
  note(v, 2, ago(0));
  assert.equal(reminder(v), remind(v, 'last ran today, and 1 note changed since'));
  const r = v.run('review.mjs', ['done']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(reminder(v), null);
  assert.equal(v.run('review.mjs', ['done', 'extra']).code, 2);
});

test("the reminder counts the whole vault's notes, not only the session's domains", t => {
  const v = makeVault(t, { config: { lint: { upkeep: false } }, domains: { other: { title: 'Other', topics: ['x'] } } });
  for (let i = 0; i < 12; i++) v.write(`wiki/other/x/r${i}.md`, ruleNote({ domain: 'other', topic: 'x', doLine: `Do thing ${i}.` }), { saved: ago(2 * DAY) });
  assert.equal(reminder(v), remind(v, "hasn't run yet, and the vault has 12 notes"));
  stamp(v, ago(DAY));
  for (let i = 0; i < 10; i++) v.write(`wiki/other/x/r${i}.md`, ruleNote({ domain: 'other', topic: 'x', doLine: `Do thing ${i} again.` }));
  assert.equal(reminder(v), remind(v, 'last ran 1 day ago, and 10 notes changed since'));
});

test("review status's hook health counts only the errors since /lint last ran, as session start does", t => {
  const v = makeVault(t);
  v.write('.state/errors.log', '2026-10-01T10:00:00.000Z vault mcp: pick.mjs --schema prompt failed: Cannot find module\n');
  const health = () => v.run('review.mjs', ['status']).stdout.split('\n\n')[1].split('\n');
  assert.deepEqual(health(), ['Hook health', `1 hook error in ${v.at('.state', 'errors.log').replace(/\\/g, '/')} since /lint last ran`, '  newest: 2026-10-01T10:00:00.000Z vault mcp: pick.mjs --schema prompt failed: Cannot find module']);
  assert.deepEqual(health(), ['Hook health', 'No hook errors since /lint last ran.']);
});

test("status lists the topics with a note saved since the last /lint, for step 4 to read whole", t => {
  const v = makeVault(t, { config: { lint: { upkeep: false } } });
  const topics = out => out.split('\n\n').find(s => s.startsWith('Topics with notes changed since the last /lint')) ?? '';
  note(v, 1, ago(30 * DAY));
  assert.match(topics(v.run('review.mjs', ['status']).stdout), /No \/lint has run yet: read the whole wiki/);

  stamp(v, ago(20 * DAY));
  v.write('wiki/glim/art/r9.md', ruleNote({ topic: 'art', doLine: 'Do art.', because: 'It reads better.' }), { saved: ago(40 * DAY) });
  note(v, 2, ago(3600e3));
  const listed = topics(v.run('review.mjs', ['status']).stdout);
  assert.match(listed, /- glim\/code: 1 changed note: r2/);
  assert.doesNotMatch(listed, /glim\/art/);
});

test("status leaves out a note changed only in the build's blocks or its updated day, and shows the changed lines of the rest", t => {
  const v = makeVault(t, { config: { lint: { upkeep: false } } });
  const topics = out => out.split('\n\n').find(s => s.startsWith('Topics with notes changed since the last /lint')) ?? '';
  const withBlocks = (body, tldr, age) => `${ruleNote({ doLine: body, because: 'It reads better.' })}\n<!-- tldr:start -->\n> - ${tldr}\n<!-- tldr:end -->\n<!-- age:start -->\nage ${age}\n<!-- age:end -->\n`;
  v.write('wiki/glim/code/r1.md', withBlocks('Do thing one.', 'on 34 of 54', 'old'));
  v.write('wiki/glim/code/r2.md', withBlocks('Do thing two.', 'same', 'old'));
  assert.equal(v.run('backup.mjs').code, 0);
  stamp(v, new Date(Date.now() + 2000));
  const later = new Date(Date.now() + 5000);
  v.write('wiki/glim/code/r1.md', withBlocks('Do thing one.', 'of the whole file', 'new').replace(/^(created: .*)$/m, '$1\nupdated: 2026-12-15'), { saved: later });
  v.write('wiki/glim/code/r2.md', withBlocks('Do thing two, edited.', 'same', 'old'), { saved: later });
  v.write('wiki/glim/code/r3.md', withBlocks('Do thing three.', 'same', 'old'), { saved: later });

  const listed = topics(v.run('review.mjs', ['status']).stdout);
  assert.match(listed, /- glim\/code: 2 changed notes: r2, r3\n/);
  assert.match(listed, /r2:\n\s+\+ \*\*Do:\*\* Do thing two, edited\.\n\s+- \*\*Do:\*\* Do thing two\./);
  assert.match(listed, /r3: new/);
  assert.doesNotMatch(listed, /r1/);
});
