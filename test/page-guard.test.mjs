import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, ruleNote, denied, sessionId, editVault, pageNote, zqEntityPage, cleanEnv } from './fixture.mjs';
import { codexInput, codexPatch } from './codex.mjs';

const SID = '9f8e7d6c-0000-4000-8000-000000000002';
const PAGE_REL = 'wiki/glim/source-shop.md';
const SAID = '- 2026-10-01 · session 1a2b3c4d · "the cards breathe, the tabs feel cramped"';
const READING = 'Cards sit on a 12px grid with roomy padding; the tab bar packs six tabs into the top strip.';

const PAGE = [
  '---', 'type: page', 'domain: glim', 'kind: source', 'topic: layout', 'summary: Shop screens where the tabs feel cramped.', 'source: raw/refs/shop.png',
  'created: 2026-10-01', 'updated: 2026-10-01', '---', '',
  '## You said', SAID, '- 2026-10-02 · session 1a2b3c4d · "more room around tabs"', '',
  "## Agent's reading", READING, 'The shop header uses the same accent as the buy buttons, and the prices sit right-aligned.', '',
  '## Rules', '- [[wiki/glim/roomy-cards|roomy-cards]]', '',
].join('\n');

function vault(t, files = { [PAGE_REL]: PAGE }) {
  const v = makeVault(t);
  for (const [rel, text] of Object.entries(files)) v.write(rel, text);
  return v;
}

const edit = (v, tool, rel, toolInput) => editVault(v, SID, rel, tool, toolInput);

test("an edit that removes the user's words is refused once, and the same edit retried goes through", t => {
  const v = vault(t);
  const cut = { old_string: `${SAID}\n`, new_string: '' };
  assert.match(denied(edit(v, 'Edit', PAGE_REL, cut)) ?? '', /the user's words[\s\S]*the tabs feel cramped/);
  assert.equal(denied(edit(v, 'Edit', PAGE_REL, cut)), null);
});

test('a different edit that still removes the words is refused again', t => {
  const v = vault(t);
  assert.ok(denied(edit(v, 'Edit', PAGE_REL, { old_string: `${SAID}\n`, new_string: '' })));
  assert.ok(denied(edit(v, 'Edit', PAGE_REL, { old_string: SAID, new_string: '- 2026-10-01 · "the cards breathe"' })));
});

test('an Evidence line removed from a rule note by Write is refused', t => {
  const evidence = ['- 2026-10-01 · stated · session 1a2b3c4d · "do the thing" (a-00000001)', '- 2026-10-03 · correction · session 5e6f7a8b · "no, do the thing" (a-00000002)'];
  const rule = ruleNote({ evidence });
  const v = vault(t, { 'wiki/glim/the-thing.md': rule });
  const out = edit(v, 'Write', 'wiki/glim/the-thing.md', { content: rule.replace(`${evidence[1]}\n`, '') });
  assert.match(denied(out) ?? '', /no, do the thing/);
});

test('adding, reordering or keeping quoted lines is allowed', t => {
  const v = vault(t);
  const added = `${SAID}\n- 2026-10-04 · session 1a2b3c4d · "and bigger prices"`;
  assert.equal(denied(edit(v, 'Edit', PAGE_REL, { old_string: SAID, new_string: added })), null);
  const lines = PAGE.split('\n');
  const i = lines.indexOf(SAID);
  [lines[i], lines[i + 1]] = [lines[i + 1], lines[i]];
  assert.equal(denied(edit(v, 'Write', PAGE_REL, { content: lines.join('\n') })), null);
  assert.equal(denied(edit(v, 'Edit', PAGE_REL, { old_string: READING, new_string: `${READING} The grid holds on phones.` })), null);
});

test('MultiEdit edits apply in order before the check', t => {
  const v = vault(t);
  const edits = [{ old_string: SAID, new_string: 'MARK' }, { old_string: 'MARK\n', new_string: '' }];
  assert.ok(denied(edit(v, 'MultiEdit', PAGE_REL, { edits })));
});

test('an Edit whose old_string matches twice is left to the tool unless it has replace_all', t => {
  const v = vault(t);
  const change = { old_string: 'tabs feel cramped', new_string: 'tabs feel tight' };
  assert.equal(denied(edit(v, 'Edit', PAGE_REL, change)), null);
  assert.ok(denied(edit(v, 'Edit', PAGE_REL, { ...change, replace_all: true })));
});

test('a page cut below 70% of its length is refused once', t => {
  const v = vault(t);
  const reading = PAGE.slice(PAGE.indexOf("## Agent's reading"), PAGE.indexOf('## Rules'));
  const cut = { old_string: reading, new_string: "## Agent's reading\nCards.\n\n" };
  assert.match(denied(edit(v, 'Edit', PAGE_REL, cut)) ?? '', /cuts wiki\/glim\/source-shop\.md to \d+%/);
  assert.equal(denied(edit(v, 'Edit', PAGE_REL, cut)), null);
});

test('a page trimmed by less than 30% is allowed', t => {
  const v = vault(t);
  assert.equal(denied(edit(v, 'Edit', PAGE_REL, { old_string: ', and the prices sit right-aligned', new_string: '' })), null);
});

test('a rule note may shrink', t => {
  const examples = n => ruleNote().replace('## Examples\n', `## Examples\n${'A long example that takes up most of the note, repeated for length. '.repeat(n)}\n`);
  const v = vault(t, { 'wiki/glim/long.md': examples(6) });
  assert.equal(denied(edit(v, 'Write', 'wiki/glim/long.md', { content: examples(1) })), null);
});

test('a new page, an edit that would not apply and files outside wiki/ are not checked', t => {
  const v = vault(t, { [PAGE_REL]: PAGE, 'notes/scratch.md': PAGE });
  assert.equal(denied(edit(v, 'Write', 'wiki/glim/source-new.md', { content: PAGE })), null);
  assert.equal(denied(edit(v, 'Edit', PAGE_REL, { old_string: 'not in the page', new_string: '' })), null);
  assert.equal(denied(edit(v, 'Write', 'notes/scratch.md', { content: '' })), null);
});

test('CRLF line endings and a byte order mark do not hide a removed quote or a cut page', t => {
  const v = vault(t, { [PAGE_REL]: `﻿${PAGE.replace(/\n/g, '\r\n')}` });
  assert.ok(denied(edit(v, 'Edit', PAGE_REL, { old_string: `${SAID}\n`, new_string: '' })));
  const reading = PAGE.slice(PAGE.indexOf("## Agent's reading"), PAGE.indexOf('## Rules'));
  assert.match(denied(edit(v, 'Edit', PAGE_REL, { old_string: reading, new_string: '' })) ?? '', /cuts/);
});

test('an old_string with straight quotes still finds curly ones, as the Edit tool does', t => {
  const curly = SAID.replace('"', '“').replace('"', '”');
  const v = vault(t, { [PAGE_REL]: PAGE.replace(SAID, curly) });
  assert.match(denied(edit(v, 'Edit', PAGE_REL, { old_string: `${SAID}\n`, new_string: '' })) ?? '', /the tabs feel cramped/);
});

const NEW_RULE = 'wiki/glim/code/x.md';
const write = (v, sid, rel, cwd) => editVault(v, sid, rel, 'Write', { content: ruleNote() }, cwd);

test("a new rule file from a session outside the vault folder is refused with the way to propose it, and so is a rule that exists", t => {
  const v = vault(t, { 'wiki/glim/code/old.md': ruleNote() });
  const why = denied(write(v, SID, NEW_RULE, v.project));
  assert.equal(why, "`wiki/glim/code/x.md` would be a new rule. Outside the vault folder, rules are kept only through the vault's `propose` tool. Propose it there.");
  assert.ok(denied(write(v, SID, NEW_RULE, v.project)), 'the refusal repeats; it is not a one-time gate');
  assert.match(denied(write(v, SID, 'wiki/glim/code/old.md', v.project)) ?? '', /^`wiki\/glim\/code\/old\.md` is a rule\. Outside the vault folder/);
  assert.ok(denied(write(v, SID, 'wiki/global/code/x.md', v.project)));
});

const TOPIC_RULE = 'wiki/glim/layout/x.md';
const asRule = (v, sid, cwd) => editVault(v, sid, PAGE_REL, 'Edit', { old_string: 'type: page', new_string: 'type: rule' }, cwd);

test('a note that is a rule once written is refused, whether new or a page turned into one', t => {
  const v = vault(t);
  assert.match(denied(write(v, SID, TOPIC_RULE, v.project)) ?? '', /^`wiki\/glim\/layout\/x\.md` would be a new rule\./);
  assert.match(denied(asRule(v, SID, v.project)) ?? '', /^`wiki\/glim\/source-shop\.md` would be a new rule\./);
});

const ENTITY = 'wiki/global/layout/x.md';
const writePage = (v, sid, rel, cwd, content = PAGE) => editVault(v, sid, rel, 'Write', { content }, cwd);

test('from a project session, an edit to a rule that exists is refused too, even one that only adds evidence', t => {
  const v = vault(t, { 'wiki/glim/code/old.md': ruleNote() });
  const file = v.at('wiki', 'glim', 'code', 'old.md');
  const add = { old_string: '(a-00000001)\n', new_string: '(a-00000001)\n- 2026-10-02 · stated · session 1a2b3c4d · "and again" (a-00000002)\n' };
  assert.match(denied(v.edit(SID, 'Edit', { file_path: file, ...add }, { cwd: v.project })) ?? '', /^`wiki\/glim\/code\/old\.md` is a rule\./);
  assert.match(denied(v.edit(SID, 'Write', { file_path: file, content: ruleNote({ because: 'Another reason.' }) }, { cwd: v.project })) ?? '', /`propose`/);
});

const RULE = 'wiki/glim/code/old.md';
const ruleEdit = (v, sid, change, cwd) => editVault(v, sid, RULE, 'Edit', change, cwd);

test("from a vault-folder session, a change to a rule's Do, Not, Because or frontmatter is refused, and an added Evidence line is not", t => {
  const v = vault(t, { [RULE]: ruleNote({ keywords: ['widgetz'] }) });
  assert.equal(denied(ruleEdit(v, SID, { old_string: 'Do the thing.', new_string: 'Do the other thing.' })),
    "`wiki/glim/code/old.md` is a rule. Its Do, Not, Because and frontmatter change only through the vault's `propose` tool with `key`. Add Evidence lines as before.");
  assert.ok(denied(ruleEdit(v, SID, { old_string: 'Do the thing.', new_string: 'Do the other thing.' })), 'a retry is refused too');
  assert.ok(denied(ruleEdit(v, SID, { old_string: 'Skip the thing.', new_string: 'Skip it.' })));
  assert.ok(denied(ruleEdit(v, SID, { old_string: '**Because:**', new_string: '**Because:** It reads better.' })));
  assert.ok(denied(ruleEdit(v, SID, { old_string: "- 'widgetz'", new_string: "- 'gadgetz'" })));
  assert.ok(denied(ruleEdit(v, SID, { old_string: 'type: rule', new_string: 'type: page' })), 'a rule turned into a page changes its frontmatter');
  const add = { old_string: '(a-00000001)\n', new_string: '(a-00000001)\n- 2026-10-02 · stated · session 1a2b3c4d · "and again" (a-00000002)\n' };
  assert.equal(denied(ruleEdit(v, SID, add)), null);
  assert.equal(denied(ruleEdit(v, SID, { old_string: '## Examples\n', new_string: '## Examples\n- `src/shop.zq` names its widgets after the screen.\n' })), null);
});

test('from a vault-folder session, a Write that changes a rule\'s Do or frontmatter is refused, and one that only adds an Evidence line is not', t => {
  const evidence = '- 2026-10-02 · stated · session 1a2b3c4d · "and again" (a-00000002)';
  const original = ruleNote();
  const writeRule = (v, content) => editVault(v, SID, RULE, 'Write', { content });
  const crlf = s => `﻿${s.replace(/\n/g, '\r\n')}`;
  for (const [name, wrap] of [['LF', s => s], ['CRLF with a byte order mark', crlf]]) {
    const v = vault(t, { [RULE]: wrap(original) });
    const reworded = wrap(ruleNote({ doLine: 'Do the other thing.' }));
    assert.match(denied(writeRule(v, reworded)) ?? '', /^`wiki\/glim\/code\/old\.md` is a rule\. Its Do, Not, Because and frontmatter change only through/, `Do line, ${name}`);
    assert.ok(denied(writeRule(v, wrap(ruleNote({ basis: 'inferred' })))), `frontmatter, ${name}`);
    const added = wrap(ruleNote({ evidence: ['- 2026-10-01 · stated · session 1a2b3c4d · "do the thing" (a-00000001)', evidence] }));
    assert.equal(denied(writeRule(v, added)), null, `Evidence line, ${name}`);
  }
});

test('from a vault-folder session, an existing wiki note that cannot be read is refused rather than let through', t => {
  const v = vault(t);
  fs.mkdirSync(v.at('wiki', 'glim', 'code', 'unreadable.md'), { recursive: true });
  const out = editVault(v, SID, 'wiki/glim/code/unreadable.md', 'Write', { content: ruleNote({ doLine: 'Do the other thing.' }) });
  assert.match(denied(out) ?? '', /^`wiki\/glim\/code\/unreadable\.md` is a rule\./);
});

test('from a vault-folder session, a new note written by an edit the hook cannot follow passes, since no folder marks a rule', t => {
  const v = vault(t);
  const out = v.edit(SID, 'NotebookEdit', { notebook_path: v.at('wiki', 'glim', 'layout', 'fresh.md'), new_source: 'x' }, { cwd: v.root });
  assert.equal(denied(out), null);
});

test('from a vault-folder session, queue.md is refused as a generated file, as active.md is', t => {
  const v = vault(t, { 'queue.md': 'generated\n', 'active.md': 'generated\n' });
  const write = rel => editVault(v, SID, rel, 'Write', { content: 'by hand\n' });
  assert.equal(denied(write('active.md')), 'active.md is generated from the notes. Edit the notes instead, then run `' + v.command('build.mjs') + '`.');
  assert.ok(v.exists('tools/queue.mjs'));
  assert.equal(denied(write('queue.md')), `queue.md is generated from the entries in raw/queue/. Read the queue with \`${v.command('queue.mjs', 'list')}\`.`);
});

test('from a vault-folder session, a new rule file, or a page turned into a rule, is refused and pointed to propose', t => {
  const v = vault(t);
  for (const out of [write(v, SID, NEW_RULE, v.root), write(v, SID, NEW_RULE, v.at('wiki')), write(v, SID, TOPIC_RULE, v.root), asRule(v, SID, v.root)]) {
    assert.match(denied(out) ?? '', /would be a new rule\. Rules are kept only through the vault's `propose` tool/);
  }
  assert.equal(denied(writePage(v, SID, ENTITY, v.root)), null, 'pages are still written directly in the vault folder');
});

test("the folder the session registered decides, not the folder of the edit", t => {
  const v = vault(t);
  v.startSession(SID, { cwd: v.project });
  assert.ok(denied(writePage(v, SID, ENTITY, v.root)));
  const inside = sessionId();
  v.startSession(inside, { cwd: v.root });
  assert.equal(denied(writePage(v, inside, ENTITY, v.project)), null);
});

const SHOP = 'wiki/glim/layout/shop.md';
const ZQ = 'wiki/glim/code/zq-lib.md';
const LOG = ['## Log', '- 2026-11-19 · kept · spark burst', '- 2026-11-19 · rejected · spark trail', ''];
const SHOP_PAGE = `${PAGE}\n${LOG.join('\n')}`;
const KEPT = '- 2026-11-19 · kept · spark burst';
const fromProject = (v, tool, input, rel = SHOP) => editVault(v, SID, rel, tool, input, v.project);
const withOpen = (text, value) => text.replace('updated: 2026-10-01\n', `updated: 2026-10-01\nopen: ${value}\n`);
const closed = rel => `\`${rel}\` is a vault page the user closed with \`open: false\`. Outside the vault folder, it changes only through the vault's \`propose\` tool with \`page\` and \`text\`, so the user agrees to each change.`;
const unfollowed = rel => `\`${rel}\` is a vault page, but this edit can't be followed to check it. Write the page's whole new text instead.`;
const gone = rel => `\`${rel}\` would no longer be a vault page. Outside the vault folder, a page stays a page where it is: change its text, and leave deleting or moving it to the user.`;
const notPage = rel => `\`${rel}\` would not be a vault page. A note under wiki/ needs a page's frontmatter: type: page, its domain, kind, topic and summary.`;
const cant = (rel, why) => `\`${rel}\` can't be written from this session: ${why}`;
const openChanged = rel => `${rel} would change open in its frontmatter. The user opens and closes pages themselves; the agent proposes it through the vault's \`propose\` tool with \`page\` and \`text\`.`;

test('from a project session, a page is written directly: a new one, and any change to the body or frontmatter of one without open: false', t => {
  const v = vault(t, { [SHOP]: SHOP_PAGE });
  assert.equal(denied(fromProject(v, 'Write', { content: zqEntityPage() }, ZQ)), null, 'a new page');
  assert.equal(denied(fromProject(v, 'Write', { content: pageNote({ domain: 'global', kind: 'concept' }) }, 'wiki/global/code/x.md')), null, 'a new page in global');
  const more = `${KEPT}\n- 2026-11-20 · kept · ember ring`;
  assert.equal(denied(fromProject(v, 'Edit', { old_string: KEPT, new_string: more })), null, 'Edit');
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'spark', new_string: 'ember', replace_all: true })), null, 'Edit with replace_all');
  assert.equal(denied(fromProject(v, 'MultiEdit', { edits: [{ old_string: KEPT, new_string: more }, { old_string: 'ember ring', new_string: 'ember halo' }] })), null, 'MultiEdit');
  assert.equal(denied(fromProject(v, 'Write', { content: SHOP_PAGE.replace(KEPT, more) })), null, 'Write');
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'updated: 2026-10-01', new_string: 'updated: 2026-11-20' })), null, 'updated');
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'topic: layout', new_string: 'topic: code' })), null, 'topic');
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'summary: Shop screens where', new_string: 'summary: The shop screens where' })), null, 'summary');
});

test('from a project session, a new page is refused outside its reach or place, on a taken name, with a new lint error, or without a page\'s frontmatter, every time', t => {
  const v = makeVault(t, { domains: { other: { title: 'Other', topics: ['misc'] } } });
  v.write('wiki/glim/code/taken.md', ruleNote());
  const write = (rel, content) => denied(fromProject(v, 'Write', { content }, rel));
  const other = 'wiki/other/misc/zq-lib.md';
  assert.equal(write(other, pageNote({ domain: 'other', topic: 'misc', kind: 'entity' })), cant(other, "the page's domain must be glim or global."));
  assert.equal(write(other, pageNote({ domain: 'other', topic: 'misc', kind: 'entity' })), cant(other, "the page's domain must be glim or global."), 'retried');
  const loose = 'wiki/glim/zq-lib.md';
  assert.equal(write(loose, zqEntityPage()), cant(loose, 'page must be a page under wiki/, like wiki/<domain>/<topic>/<slug>.md.'));
  const misplaced = 'wiki/glim/layout/zq-lib.md';
  assert.equal(write(misplaced, zqEntityPage()), cant(misplaced, 'a note on topic code goes in wiki/glim/code/, not wiki/glim/layout/zq-lib.md.'));
  const taken = 'wiki/glim/layout/taken.md';
  assert.equal(write(taken, pageNote({ topic: 'layout', kind: 'entity' })), cant(taken, 'wiki/glim/code/taken.md already exists. Pick another slug, or leave that note to the user.'));
  const wrong = 'wiki/glim/code/wrong.md';
  assert.equal(write(wrong, pageNote({ domain: 'global', kind: 'entity' })), cant(wrong, 'domain is global but the note is in wiki/glim/.'));
  const plain = 'wiki/glim/code/plain.md';
  assert.equal(write(plain, 'Just some notes.\n'), notPage(plain));
  const mine = 'wiki/glim/code/mine.md';
  assert.equal(write(mine, zqEntityPage().replace('type: page\n', 'type: page\nauthor: user\n')),
    `${mine} would be marked author: user. The user sets author: user themselves; the agent doesn't make a page theirs.`);
  assert.ok(!v.exists(ZQ));
});

test('from a project session, a page with open: false is refused as before, its body and its frontmatter, every time', t => {
  const v = vault(t, { [SHOP]: withOpen(SHOP_PAGE, 'false') });
  for (const [name, change] of Object.entries({ body: { old_string: KEPT, new_string: `${KEPT}!` }, frontmatter: { old_string: 'topic: layout', new_string: 'topic: code' } })) {
    assert.equal(denied(fromProject(v, 'Edit', change)), closed(SHOP), name);
    assert.equal(denied(fromProject(v, 'Edit', change)), closed(SHOP), `${name}, retried`);
  }
});

test('from any session, an edit that adds, changes or removes an open line is refused, in a new page too', t => {
  const shut = 'wiki/glim/layout/shut.md';
  const legacy = 'wiki/glim/layout/legacy.md';
  const v = vault(t, { [SHOP]: SHOP_PAGE, [shut]: withOpen(SHOP_PAGE, 'false'), [legacy]: withOpen(SHOP_PAGE, 'true') });
  for (const [where, cwd] of [['project', v.project], ['vault folder', v.root]]) {
    const at = (rel, change) => denied(editVault(v, SID, rel, 'Edit', change, cwd));
    for (const line of ['open: true', 'open: True', 'Open: true', 'open: false', 'OPEN: yes']) {
      assert.equal(at(SHOP, { old_string: 'updated: 2026-10-01\n', new_string: `updated: 2026-10-01\n${line}\n` }), openChanged(SHOP), `${where}: ${line}`);
    }
    for (const value of ['true', 'false']) assert.equal(denied(writePage(v, SID, ZQ, cwd, withOpen(zqEntityPage(), value))), openChanged(ZQ), `${where}: a new page with open: ${value}`);
    assert.equal(at(shut, { old_string: 'open: false', new_string: 'open: true' }), openChanged(shut), `${where}: false turned to true`);
    assert.equal(at(shut, { old_string: 'open: false\n', new_string: '' }), openChanged(shut), `${where}: open: false removed`);
    assert.equal(at(legacy, { old_string: 'open: true\n', new_string: '' }), openChanged(legacy), `${where}: open: true removed`);
    assert.equal(at(legacy, { old_string: 'open: true\n', new_string: 'open: true\nopen: true\n' }), openChanged(legacy), `${where}: a second open key`);
  }
});

test('from a project session, an edit the hook cannot follow, or one that leaves no page there, is refused', t => {
  const v = vault(t, { [SHOP]: SHOP_PAGE });
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'not in the page', new_string: '' })), unfollowed(SHOP));
  assert.equal(denied(v.edit(SID, 'NotebookEdit', { notebook_path: v.at(...SHOP.split('/')), new_source: 'x' }, { cwd: v.project })), unfollowed(SHOP));
  const fresh = 'wiki/glim/code/fresh.md';
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'x', new_string: 'y' }, fresh)), unfollowed(fresh), 'a new note in a topic folder is a page until its text says otherwise');
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'updated: 2026-10-01\n---', new_string: 'updated: 2026-10-01\n--' })), gone(SHOP), 'closing --- broken');
  assert.equal(denied(fromProject(v, 'Write', { content: '' })), gone(SHOP), 'emptied');
});

test("from a project session, a page still may not become a rule, and dropping the user's words is refused every time and pointed to propose", t => {
  const v = vault(t, { [SHOP]: SHOP_PAGE });
  assert.match(denied(fromProject(v, 'Edit', { old_string: 'type: page', new_string: 'type: rule' })) ?? '', /^`wiki\/glim\/layout\/shop\.md` would be a new rule\./);
  const cut = { old_string: `${SAID}\n`, new_string: '' };
  const pointed = /the user's words[\s\S]*the tabs feel cramped[\s\S]*goes through the vault's `propose` tool with `page` and `text`, so the user agrees to it\.$/;
  assert.match(denied(fromProject(v, 'Edit', cut)) ?? '', pointed);
  assert.match(denied(fromProject(v, 'Edit', cut)) ?? '', pointed, 'the same edit retried');
});

test('from a project session, a new page may not take the old key of a rule moved to a domain the session does not reach', t => {
  const v = makeVault(t, { domains: { other: { title: 'Other', topics: ['misc'] } } });
  v.write('wiki/other/misc/moved.md', ruleNote({ domain: 'other', topic: 'misc', keywords: ['x'], extra: ['moved_from: glim/moved'] }));
  const rel = 'wiki/glim/code/moved.md';
  assert.equal(denied(fromProject(v, 'Write', { content: zqEntityPage() }, rel)), cant(rel, 'wiki/other/misc/moved.md already exists. Pick another slug, or leave that note to the user.'));
});

test('from a session in a folder no domain reaches, a page is written directly in global only', t => {
  const v = vault(t, {});
  const away = fs.mkdtempSync(`${v.root}-away-`);
  t.after(() => fs.rmSync(away, { recursive: true, force: true }));
  const write = (rel, content) => denied(editVault(v, SID, rel, 'Write', { content }, away));
  assert.equal(write('wiki/global/code/x.md', pageNote({ domain: 'global', kind: 'concept' })), null);
  assert.equal(write(ZQ, zqEntityPage()), cant(ZQ, "the page's domain must be global."));
});

test('from a project session, a page the user wrote takes only lines under ## Agent notes', t => {
  const mine = `${SHOP_PAGE.replace('type: page\n', 'type: page\nauthor: user\n')}\n## Agent notes\n- first note\n`;
  const v = vault(t, { [SHOP]: mine });
  assert.equal(denied(fromProject(v, 'Edit', { old_string: '- first note\n', new_string: '- first note\n- second note\n' })), null);
  assert.equal(denied(fromProject(v, 'Edit', { old_string: KEPT, new_string: `${KEPT}!` })),
    "wiki/glim/layout/shop.md is the user's own writing, so it stays as they wrote it. Add notes as new lines under ## Agent notes, and change nothing else in the file.");
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'author: user\n', new_string: '' })),
    "wiki/glim/layout/shop.md is the user's own writing, so it stays as they wrote it. Add notes as new lines under ## Agent notes, and change nothing else in the file.");
});

test('from a project session, a page with CRLF line endings and a byte order mark is guarded the same way', t => {
  const v = vault(t, { [SHOP]: `﻿${SHOP_PAGE.replace(/\n/g, '\r\n')}`, 'wiki/glim/layout/shut.md': `﻿${withOpen(SHOP_PAGE, 'false').replace(/\n/g, '\r\n')}` });
  assert.equal(denied(fromProject(v, 'Edit', { old_string: KEPT, new_string: `${KEPT}\n- 2026-11-20 · kept · ember ring` })), null, 'a body edit');
  assert.equal(denied(fromProject(v, 'Edit', { old_string: 'topic: layout', new_string: 'topic: code' })), null, 'a frontmatter edit');
  assert.match(denied(fromProject(v, 'Edit', { old_string: `${SAID}\n`, new_string: '' })) ?? '', /the user's words/, 'a dropped quote');
  assert.equal(denied(fromProject(v, 'Edit', { old_string: KEPT, new_string: `${KEPT}!` }, 'wiki/glim/layout/shut.md')), closed('wiki/glim/layout/shut.md'), 'open: false');
});

const codexEdit = (v, ops) => v.hook('edit', codexInput('PreToolUse', { session_id: SID, cwd: v.project, tool_input: { command: codexPatch(ops) } }), { agent: 'codex' });
const abs = (v, rel) => v.at(...rel.split('/')).replace(/\\/g, '/');

test("Codex, from a project session: an update to a page's body or frontmatter passes, and a delete or a move of it is refused", t => {
  const v = makeVault(t, { config: { agents: ['claude-code', 'codex'] } });
  v.write(SHOP, SHOP_PAGE);
  assert.equal(denied(codexEdit(v, [{ update: abs(v, SHOP), chunks: [{ context: '## Log', lines: [` ${KEPT}`, '+- 2026-11-20 · kept · ember ring'] }] }])), null, 'a body update');
  assert.equal(denied(codexEdit(v, [{ update: abs(v, SHOP), chunks: [{ lines: ['-updated: 2026-10-01', '+updated: 2026-11-20'] }] }])), null, 'a frontmatter update');
  assert.equal(denied(codexEdit(v, [{ delete: abs(v, SHOP) }])), gone(SHOP), 'a delete');
  const moved = 'wiki/glim/layout/shop-2.md';
  const why = denied(codexEdit(v, [{ update: abs(v, SHOP), moveTo: abs(v, moved), chunks: [{ context: '## Log', lines: [` ${KEPT}`, '+- more'] }] }])) ?? '';
  assert.ok(why.includes(gone(SHOP)), `the move's source: ${why}`);
});

// The commands a refusal prints are run by an agent whose shell starts in its project, in whatever folder the vault lives in.
test("every command a refusal prints runs as written, from the project, with a space in the vault's path", t => {
  const under = fs.mkdtempSync(path.join(os.tmpdir(), 'vault space '));
  t.after(() => fs.rmSync(under, { recursive: true, force: true }));
  const v = makeVault(t, { under, config: { autonomy: { capture: 'auto', askFirst: ['upkeep'] } } });
  v.write('queue.md', 'generated\n');
  fs.mkdirSync(v.at('raw', 'refs'), { recursive: true });
  fs.writeFileSync(v.at('raw', 'refs', 'clip.bin'), Buffer.from([0xff, 0xfe, 0x00, 0xd8, 0x00, 0xff, 0xc3, 0x28]));
  const sid = sessionId();
  v.startSession(sid);
  const asWritten = (command, input = '') => spawnSync(command, { shell: true, cwd: v.project, input, encoding: 'utf8', env: cleanEnv({ CLAUDE_CODE_SESSION_ID: sid }) });
  const commandsIn = text => [...text.matchAll(/`(node "[^`"]+\.mjs"[^`]*)`/g)].map(m => m[1]);
  const page = '---\ntype: page\nkind: topic\ndomain: glim\nsummary: Zq.\n---\n\n# Zq\n\nZq parses screens.\n';
  const rel = 'wiki/glim/general/zq.md';
  const ran = [];
  const run = (why, input) => {
    const found = commandsIn(why);
    assert.ok(found.length, why);
    for (const command of found) {
      const r = asWritten(command, input);
      assert.equal(r.status, 0, `${command}\n${r.stdout}${r.stderr}`);
      ran.push(command);
    }
  };
  run(denied(v.edit(sid, 'Write', { file_path: v.at('queue.md'), content: 'by hand\n' })));
  const draft = denied(v.edit(sid, 'Write', { file_path: v.at(...rel.split('/')), content: page }, { agent: 'agent-1' }));
  assert.match(draft, /\{"page": "wiki\/glim\/general\/zq\.md", "text"/);
  const drafted = asWritten(commandsIn(draft)[0], JSON.stringify({ page: rel, text: page }));
  assert.equal(drafted.status, 0, `${drafted.stdout}${drafted.stderr}`);
  assert.match(drafted.stdout, /^Drafted `u-/);
  // The hooks of a real session run from the copy of tools/ in .live/, so the script it names sits there.
  const tree = v.makeLive();
  const liveHook = spawnSync(process.execPath, [path.join(v.root, '.live', tree, 'adapters', 'claude-code', 'hooks', 'edit.mjs')], {
    input: JSON.stringify({ session_id: sid, cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: v.at(...rel.split('/')), content: page }, agent_id: 'agent-1' }),
    cwd: v.project, env: cleanEnv({}), encoding: 'utf8',
  });
  const liveCommand = commandsIn(JSON.parse(liveHook.stdout).hookSpecificOutput.permissionDecisionReason)[0];
  assert.ok(liveCommand.includes('/.live/'), liveCommand);
  const liveDrafted = asWritten(liveCommand, JSON.stringify({ page: rel, text: page }));
  assert.match(liveDrafted.stdout, /^Drafted `u-/, `${liveCommand}\n${liveDrafted.stdout}${liveDrafted.stderr}`);
  const unreadable = v.propose(sid, { domain: 'glim', slug: 'clip-rate', kind: 'knowledge', do: 'Read clips at 30 fps.', not: 'Assume 60 fps.', because: 'The format fixes it.', topic: 'code', basis: 'source', source: 'raw/refs/clip.bin', source_date: '2026-10-01', quote: 'thirty frames', keywords: ['clip'] });
  const extract = /Run (node "[^"]+extract\.mjs" \S+?), or save/.exec(unreadable.stderr)?.[1];
  assert.ok(extract, unreadable.stderr);
  const extracted = asWritten(extract);
  assert.doesNotMatch(extracted.stderr, /MODULE_NOT_FOUND|Cannot find module|usage:/, `${extract}\n${extracted.stderr}`);
  assert.equal(ran.length, 1);
});
