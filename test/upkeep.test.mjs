import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeVault, ruleNote, pageNote, sessionId, userTurn, assistantTurn, rowsIn } from './fixture.mjs';

// Upkeep: what a background subagent runs once a day when /lint is overdue, the contradictions it records in changes.md
// without fixing them, and the stamps that keep it to once a day without quieting the hook-error line.

const DAY = 864e5;
const ago = ms => new Date(Date.now() - ms);
const slash = s => s.replace(/\\/g, '/');
const note = (v, slug, doLine, saved) => v.write(`wiki/glim/code/${slug}.md`, ruleNote({ doLine, because: 'It reads better.' }), saved ? { saved } : {});
const lintLines = (v, sid = sessionId(), cwd) => (v.startSession(sid, cwd ? { cwd } : {})?.hookSpecificOutput.additionalContext ?? '')
  .split('\n\n').filter(l => l.startsWith('Vault: /lint') || l.includes('in `.state/errors.log`'));
const overdue = v => {
  v.write('.state/lint.json', `${JSON.stringify({ at: ago(20 * DAY).toISOString(), errors: 0 })}\n`);
  note(v, 'one', 'Do thing one.', ago(3600e3));
};

function found(v, sid, input) {
  return v.run('review.mjs', ['found', sid], { input: JSON.stringify(input) });
}

test('review.mjs found records a contradiction in changes.md as unattended, writes no note, and records it once', t => {
  const v = makeVault(t);
  note(v, 'one', 'Do thing one.');
  note(v, 'two', 'Do thing two.');
  const sid = sessionId();
  v.startSession(sid);
  const what = 'one says tabs, two says spaces';
  const r = found(v, sid, { keys: ['glim/two', 'glim/one'], what });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^Recorded `c-[0-9a-f]{8}`/);
  const [row] = rowsIn(v, 'changes');
  assert.deepEqual([row.kind, row.keys, row.what, row.unattended, row.files], ['found', ['glim/one', 'glim/two'], what, true, []]);
  assert.match(v.read('changes.md'), new RegExp(`\`${row.id}\` · found glim/one and glim/two: ${what} · unattended\\n`));

  const again = found(v, sid, { keys: ['glim/one', 'glim/two'], what: 'the same thing again' });
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, new RegExp(`already recorded as \`${row.id}\``));
  assert.equal(rowsIn(v, 'changes').length, 1);
});

test('a contradiction is recorded again once one of its notes changed since', t => {
  const v = makeVault(t);
  note(v, 'one', 'Do thing one.', ago(DAY));
  note(v, 'two', 'Do thing two.', ago(DAY));
  const sid = sessionId();
  v.startSession(sid);
  assert.equal(found(v, sid, { keys: ['glim/one', 'glim/two'], what: 'x' }).code, 0);
  note(v, 'two', 'Do thing two, changed.', new Date(Date.now() + 1000));
  const r = found(v, sid, { keys: ['glim/one', 'glim/two'], what: 'still x' });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(rowsIn(v, 'changes').length, 2);
});

test("review.mjs found refuses a key the vault has no note for, and fewer than two keys", t => {
  const v = makeVault(t);
  note(v, 'one', 'Do thing one.');
  const sid = sessionId();
  v.startSession(sid);
  const missing = found(v, sid, { keys: ['glim/one', 'glim/nope'], what: 'x' });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /glim\/nope/);
  const one = found(v, sid, { keys: ['glim/one'], what: 'x' });
  assert.notEqual(one.code, 0);
  assert.deepEqual(rowsIn(v, 'changes'), []);
});

test('undo refuses a finding, which changed nothing, and marking changes seen clears it', t => {
  const v = makeVault(t);
  note(v, 'one', 'Do thing one.');
  note(v, 'two', 'Do thing two.');
  const sid = sessionId();
  v.startSession(sid);
  found(v, sid, { keys: ['glim/one', 'glim/two'], what: 'x' });
  const [row] = rowsIn(v, 'changes');
  const u = v.run('undo.mjs', [row.id]);
  assert.equal(u.code, 1);
  assert.match(u.stderr, /changed nothing/);
  assert.equal(rowsIn(v, 'changes').length, 1);
  assert.equal(v.run('undo.mjs', ['--seen']).code, 0);
  assert.doesNotMatch(v.read('changes.md'), new RegExp(row.id));
});

test("review.mjs upkeep prints the status without quieting the hook-error line; upkeep-done resets only the reminder", t => {
  const v = makeVault(t);
  overdue(v);
  v.write('.state/errors.log', '2026-10-01T10:00:00.000Z vault mcp: pick.mjs failed\n');
  const status = v.run('review.mjs', ['upkeep']);
  assert.equal(status.code, 0, status.stderr);
  assert.match(status.stdout, /Hook health\n1 hook error/);
  assert.equal(JSON.parse(v.read('.state/lint.json')).errors, 0);
  const done = v.run('review.mjs', ['upkeep-done']);
  assert.equal(done.code, 0, done.stderr);
  const lines = lintLines(v);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /1 error logged in `\.state\/errors\.log`|in `\.state\/errors\.log` since \/lint/);
});

test('after upkeep the reminder names when each ran, and counts the notes changed since upkeep', t => {
  const v = makeVault(t, { config: { lint: { remindAfterDays: 14, remindAfterNotes: 1, upkeep: false } } });
  overdue(v);
  v.write('.state/lint.json', `${JSON.stringify({ at: ago(20 * DAY).toISOString(), errors: 0, upkeep: ago(3 * DAY).toISOString() })}\n`);
  note(v, 'two', 'Do thing two.', ago(3600e3));
  const [line] = lintLines(v);
  assert.equal(line, `Vault: /lint last ran 20 days ago, upkeep 3 days ago, and 2 notes changed since. Remind the user to run /lint in \`${slash(v.root)}\`.`);
});

test('an overdue project session is told once a day to run upkeep in a background subagent', t => {
  const v = makeVault(t);
  overdue(v);
  const skill = `${slash(v.root)}/.claude/skills/lint/SKILL.md`;
  const [nudge] = lintLines(v);
  assert.match(nudge, /^Vault: \/lint last ran 20 days ago, and 1 note changed since\. /);
  assert.ok(nudge.includes('background subagent'), nudge);
  assert.ok(nudge.includes(`Upkeep in \`${skill}\` for glim and global`), nudge);
  assert.doesNotMatch(nudge, /draft/);
  assert.equal(JSON.parse(v.read('.state/lint.json')).nudged, new Date().toLocaleDateString('sv'));

  const [later] = lintLines(v);
  assert.equal(later, `Vault: /lint last ran 20 days ago, and 1 note changed since. Remind the user to run /lint in \`${slash(v.root)}\`.`);
});

test('a vault-folder session, and a vault with lint.upkeep false, get the plain reminder and claim no upkeep', t => {
  const v = makeVault(t);
  overdue(v);
  const [inVault] = lintLines(v, sessionId(), v.root);
  assert.doesNotMatch(inVault, /subagent/);
  assert.equal(JSON.parse(v.read('.state/lint.json')).nudged, undefined);

  const off = makeVault(t, { config: { lint: { remindAfterDays: 14, remindAfterNotes: 10, upkeep: false } } });
  overdue(off);
  const [line] = lintLines(off);
  assert.doesNotMatch(line, /subagent/);
});

test('where askFirst names upkeep, or capture is manual, the nudge has upkeep draft every change into the queue', t => {
  for (const autonomy of [{ capture: 'auto', askFirst: ['upkeep'] }, { capture: 'manual', askFirst: [] }]) {
    const v = makeVault(t, { config: { autonomy } });
    overdue(v);
    const [nudge] = lintLines(v);
    assert.ok(nudge.includes('drafting every change for glim and global into the review queue'), `${autonomy.capture}: ${nudge}`);
  }
});

test('under capture manual a project session can still draft into the review queue, and writes nothing', t => {
  const v = makeVault(t, { config: { autonomy: { capture: 'manual', askFirst: [] } } });
  const sid = sessionId();
  v.startSession(sid, { transcript: v.transcript(sid, [userTurn('hi'), assistantTurn('Noted.')]) });
  const rel = 'wiki/glim/general/zq.md';
  const r = v.run('queue.mjs', ['draft', sid], { input: JSON.stringify({ page: rel, text: '---\ntype: page\nkind: topic\ndomain: glim\nsummary: Zq.\n---\n\n# Zq\n\nZq parses screens.\n' }) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^Drafted `u-/);
  assert.ok(!v.exists(rel));
});

test("a subagent's page edit is refused where askFirst names upkeep, and the session's isn't", t => {
  const v = makeVault(t, { config: { autonomy: { capture: 'auto', askFirst: ['upkeep'] } } });
  const sid = sessionId();
  v.startSession(sid);
  const file = v.at('wiki', 'glim', 'general', 'zq.md');
  const content = '---\ntype: page\nkind: topic\ndomain: glim\nsummary: Zq.\n---\n\n# Zq\n\nZq parses screens.\n';
  const sub = v.edit(sid, 'Write', { file_path: file, content }, { agent: 'agent-1' });
  assert.equal(sub?.hookSpecificOutput?.permissionDecision, 'deny', JSON.stringify(sub));
  const command = /`node "([^"]+queue\.mjs)" draft` and `\{"page": "wiki\/glim\/general\/zq\.md", "text": "<its whole new text>"\}` on stdin/.exec(sub.hookSpecificOutput.permissionDecisionReason);
  assert.ok(command, sub.hookSpecificOutput.permissionDecisionReason);
  assert.ok(path.isAbsolute(command[1]) && fs.existsSync(command[1]), `${command[1]} is no script a subagent in another folder can run`);
  const own = v.edit(sid, 'Write', { file_path: file, content });
  assert.notEqual(own?.hookSpecificOutput?.permissionDecision, 'deny', JSON.stringify(own));
});

test('lint --fix journals the notes it rewrites, so the user can undo them', t => {
  const v = makeVault(t);
  note(v, 'one', 'Do thing one.');
  v.write('wiki/glim/code/code.md', pageNote({ body: ['See [[glim/one]].'] }));
  const before = v.read('wiki/glim/code/code.md');
  const sid = sessionId();
  v.startSession(sid);
  const r = v.run('lint.mjs', ['--fix'], { env: { CLAUDE_CODE_SESSION_ID: sid } });
  assert.equal(r.code === 0 || r.code === 1, true, r.stderr);
  const after = v.read('wiki/glim/code/code.md');
  assert.notEqual(after, before, r.stdout + r.stderr);
  const rows = rowsIn(v, 'changes').filter(x => x.kind === 'fix');
  assert.equal(rows.length, 1, JSON.stringify(rowsIn(v, 'changes')));
  assert.deepEqual(rows[0].files.map(f => f.rel), ['wiki/glim/code/code.md']);
  assert.equal(v.run('undo.mjs', [rows[0].id]).code, 0);
  assert.equal(v.read('wiki/glim/code/code.md'), before);
});

test("a session whose output budget leaves out the upkeep line claims no upkeep, so the next session is told", t => {
  const v = makeVault(t, { config: { delivery: { maxContextChars: 1200 } }, topics: Array.from({ length: 200 }, (_, i) => `topic-${i}-padding`) });
  overdue(v);
  assert.deepEqual(lintLines(v), []);
  assert.equal(JSON.parse(v.read('.state/lint.json')).nudged, undefined);
});

test("/lint's status step keeps the day's upkeep claim, so upkeep starts once a day", t => {
  const v = makeVault(t);
  overdue(v);
  const claimed = JSON.parse(v.read('.state/lint.json'));
  v.write('.state/lint.json', `${JSON.stringify({ ...claimed, nudged: new Date().toLocaleDateString('en-CA') })}\n`);
  const nudged = JSON.parse(v.read('.state/lint.json')).nudged;
  assert.equal(v.run('review.mjs', ['status']).code, 0);
  assert.equal(JSON.parse(v.read('.state/lint.json')).nudged, nudged);
});
