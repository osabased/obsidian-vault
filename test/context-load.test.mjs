import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { namedIn } from '../tools/lib/neutral.mjs';
import { makeVault, sessionId, cleanEnv } from './fixture.mjs';

// What the vault puts in a session's context before the agent does anything: AGENTS.md in this folder (and wherever a
// session reads a file here), and the start hook's notes in every project. Every session pays for each line of it.

const ROOT = path.resolve(import.meta.dirname, '..');
const SKIPPED = new Set(['node_modules', '.git']);

function filesUnder(p) {
  if (!fs.existsSync(p)) return [];
  if (!fs.statSync(p).isDirectory()) return [p];
  return fs.readdirSync(p, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && !path.relative(p, e.parentPath).split(path.sep).some(s => SKIPPED.has(s)))
    .map(e => path.join(e.parentPath, e.name));
}

const rel = file => path.relative(ROOT, file).replace(/\\/g, '/');
const DOCS = ['AGENTS.md', ...filesUnder(path.join(ROOT, 'reference')).filter(f => f.endsWith('.md')).map(rel)];

// The places a reader is sent to: a `## heading`, or an Operations item's bold `**name**:`. A heading in a code fence is
// part of an example note, not a section.
function sectionsOf(doc) {
  const text = fs.readFileSync(path.join(ROOT, doc), 'utf8').replace(/^ *```[^]*?^ *```/gm, '');
  return new Set([...text.matchAll(/^#{2,3} (.+?)\r?$|^- \*\*(.+?)\*\*:/gm)].map(m => m[1] ?? m[2]));
}

// Codex reads at most project_doc_max_bytes of AGENTS.md, 32 KiB by default, and drops the rest without a word.
test('AGENTS.md fits within Codex\'s 32 KiB project-doc limit as checked out', () => {
  const bytes = fs.statSync(path.join(ROOT, 'AGENTS.md')).size;
  assert.ok(bytes <= 32 * 1024, `AGENTS.md is ${bytes} bytes; move a section that only some work needs to reference/`);
});

// Every session in this folder loads AGENTS.md whole. It holds the layout, pointers and decisions; a fact only some work
// needs goes in reference/, where a blind quiz showed agents find it (2026-12-11, docs/status.md).
test('AGENTS.md stays within 8 KiB', () => {
  // Less the CRs a checkout with core.autocrlf adds, which hold no text.
  const bytes = Buffer.byteLength(fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8').replace(/\r/g, ''));
  assert.ok(bytes <= 8 * 1024, `AGENTS.md is ${bytes} bytes; move what only some work needs to reference/ and point to it`);
});

test('every section AGENTS.md, reference/, the skills and the tools send a reader to exists', () => {
  const bad = [];
  const check = (from, doc, name) => {
    if (!fs.existsSync(path.join(ROOT, doc))) bad.push(`${from}: ${doc} doesn't exist`);
    else if (name && !sectionsOf(doc).has(name)) bad.push(`${from}: ${doc} has no section ${name}`);
  };
  const lineOf = (text, m) => text.slice(0, m.index).split('\n').length;
  for (const doc of DOCS) {
    const text = fs.readFileSync(path.join(ROOT, doc), 'utf8');
    for (const m of text.matchAll(/\(see (?!below\))([^)`]+?)(?: in `([^`]+)`)?\)/g)) check(`${doc}:${lineOf(text, m)}`, m[2] ?? doc, m[1]);
  }
  const code = [...filesUnder(path.join(ROOT, 'tools')), ...filesUnder(path.join(ROOT, '.claude', 'skills'))]
    .filter(f => /\.(mjs|md)$/.test(f));
  for (const file of code) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(AGENTS\.md|reference\/[\w-]+\.md)\S*?(?:'s ([A-Z][\w' ]*?) section| says under ([A-Z][\w' ]*?)[.,])/g)) {
      check(`${rel(file)}:${lineOf(text, m)}`, m[1], m[2] ?? m[3]);
    }
  }
  for (const file of [...DOCS.map(d => path.join(ROOT, d)), ...code]) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/reference\/[\w-]+\.md/g)) check(`${rel(file)}:${lineOf(text, m)}`, m[0]);
  }
  assert.deepEqual(bad, [], `${bad.length} pointers lead nowhere:\n${bad.join('\n')}`);
});

test('the domain-name scan reads the reference files too', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-scan-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'reference'));
  fs.writeFileSync(path.join(dir, 'reference', 'notes.md'), '# Notes\n\nA rule for zorblax projects.\n');
  assert.deepEqual(namedIn(dir, { zorblax: { title: 'Zorblax' } }), ['reference/notes.md:3: key "zorblax"']);
});

// The notes name tools, not scripts, so no session id differs between sessions. The vault's path, which differs between
// machines and is the fixture's in a test, is measured as a placeholder.
const notesOf = (out, re) => (out?.hookSpecificOutput?.additionalContext ?? '').split('\n\n').filter(b => re.test(b)).join('\n\n');
const bare = (v, text) => text.split(v.root.replace(/\\/g, '/')).join('<vault>');

test('a domain session\'s propose and pick notes stay within budget, name the vault\'s tools and keep what nothing else tells the agent', t => {
  const v = makeVault(t);
  const text = bare(v, notesOf(v.startSession(sessionId()), /`propose` tool|`pick` tool/));
  assert.ok(text.length <= 1850, `the propose and pick notes are ${text.length} characters:\n${text}`);
  // The vault skill finds the tool that sets the mode by the name this note gives it.
  assert.match(text, /through the vault's `propose` tool/);
  assert.match(text, /through the vault's `autonomy` tool/);
  assert.match(text, /record it with the vault's `pick` tool/);
  assert.match(text, /A pick you make alone while the user is away is provisional\./);
  assert.match(text, /call `pick` with `show` and the subject/);
  assert.doesNotMatch(text, /\.mjs|node "|\bpipe|heredoc|shell/i);
  // propose checks only quotes of the user's words against the session, so nothing else holds an agent to it.
  assert.match(text, /Propose only from what happened in this session, never from a brief, a skill or the task itself\./);
});

test('every mode\'s note names the propose tool and what it takes, with no script path', t => {
  for (const proposals of ['corrections', 'ask']) {
    const text = notesOf(makeVault(t, { config: { proposals } }).startSession(sessionId()), /`propose` tool/);
    assert.match(text, /through the vault's `propose` tool \(its schema lists the fields\), then end your reply with the lines it returns/, proposals);
    assert.doesNotMatch(text, /\.mjs|approved/, proposals);
  }
  const ask = notesOf(makeVault(t, { config: { proposals: 'ask' } }).startSession(sessionId()), /`propose` tool/);
  assert.match(ask, /offer a rule through the vault's `propose` tool and do what it returns; nothing is written until the user agrees\./);
  const off = notesOf(makeVault(t, { config: { proposals: 'off' } }).startSession(sessionId()), /capture is manual/);
  assert.match(off, /Leave rules and pages to it\./);
  assert.doesNotMatch(off, /`propose` tool|\.mjs/);
});

test('a session no domain reaches gets its note within budget, naming the tools that set the mode and start a domain', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-uncovered-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const v = makeVault(t);
  const text = bare(v, notesOf(v.startSession(sessionId(), { cwd: dir }), /no domain/));
  assert.ok(text.length <= 1140, `the no-domain note is ${text.length} characters:\n${text}`);
  assert.match(text, /through the vault's `autonomy` tool/);
  assert.match(text, /vault's `domain` tool/);
  assert.doesNotMatch(text, /\.mjs|node "|\bpipe|heredoc|shell/i);
});

// A client gets every tool's description and schema at connect, so a session pays for them like the notes.
function toolsListed(root, clientInfo) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'mcp', 'launch.mjs'), root], { env: cleanEnv({}), stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { child.kill(); reject(new Error('no tools/list answer in 30 s')); }, 30000);
    let out = '';
    let err = '';
    child.stderr.on('data', d => { err += d; });
    child.stdout.on('data', d => {
      out += d;
      const line = out.split('\n').find(l => l.startsWith('{') && l.includes('"id":2'));
      if (!line) return;
      clearTimeout(timer);
      child.kill();
      resolve(JSON.parse(line).result.tools);
    });
    child.on('exit', () => { clearTimeout(timer); reject(new Error(`the server stopped before it listed its tools: ${err}`)); });
    const send = m => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo } });
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
  });
}

test('the vault\'s tools/list for Claude Code stays within 12,670 characters', async t => {
  const v = makeVault(t);
  v.makeLive();
  const tools = await toolsListed(v.root, { name: 'claude-code', version: '2.1.309' });
  assert.deepEqual(tools.map(x => x.name).sort(), ['autonomy', 'domain', 'keep', 'log', 'pick', 'propose', 'search', 'status', 'undo']);
  const sizes = tools.map(x => [x.name, JSON.stringify(x).length]).sort((a, b) => b[1] - a[1]);
  const total = sizes.reduce((sum, [, n]) => sum + n, 0);
  assert.ok(total <= 12670, `tools/list is ${total} characters; by tool: ${sizes.map(s => s.join(' ')).join(', ')}`);
});

test("with a parts catalog, search offers catalog and group, and the vault's tools/list stays within 12,970 characters", async t => {
  const v = makeVault(t);
  v.write('catalog/ref.jsonl', `${JSON.stringify({ id: 'a#1', source_file: 'a.rbxm', part_class: 'Beam', name: 'Beam', props: {} })}\n`);
  v.makeLive();
  const tools = await toolsListed(v.root, { name: 'claude-code', version: '2.1.309' });
  const search = tools.find(x => x.name === 'search');
  assert.ok(search.inputSchema.properties.catalog && search.inputSchema.properties.group);
  const total = tools.reduce((sum, x) => sum + JSON.stringify(x).length, 0);
  assert.ok(total <= 12970, `tools/list is ${total} characters`);
});

const startContext = out => out?.hookSpecificOutput?.additionalContext ?? '';
const subagentContext = (v, sid) => startContext(v.hook('subagent-start', { session_id: sid, cwd: v.project, hook_event_name: 'SubagentStart', agent_type: 'general-purpose', agent_id: 'agent-1' }));

test('a subagent hears where the page format lives and to hand its answer back as a page, and capture manual hears to leave pages to /ingest', t => {
  const v = makeVault(t, { presets: ['glim'] });
  const sid = sessionId();
  v.startSession(sid);
  const sub = subagentContext(v, sid);
  assert.match(sub, /is the user's knowledge base/);
  assert.match(sub, /as a page \(format: `[^`]*\/reference\/notes\.md`, Pages\), and end your final reply with one line naming the pages you wrote or changed/);
  assert.equal(sub.match(/reference\/notes\.md/g)?.length, 1);
  const manualSub = (() => { const m = makeVault(t, { presets: ['glim'], config: { proposals: 'off' } }); const s = sessionId(); m.startSession(s); return subagentContext(m, s); })();
  assert.match(manualSub, /is the user's knowledge base/);
  assert.doesNotMatch(manualSub, /as a page/);
  const manual = startContext(makeVault(t, { presets: ['glim'], config: { proposals: 'off' } }).startSession(sessionId()));
  assert.match(manual, /is the user's knowledge base/);
  assert.match(manual, /Leave rules and pages to it/);
  assert.doesNotMatch(manual, /as a page|File a useful answer/);
});

test('the start note says to write pages once, naming the format page by its absolute path', t => {
  for (const rules of [false, true]) {
    const text = startContext(makeVault(t, { presets: ['glim'], config: { rules } }).startSession(sessionId()));
    assert.equal(text.match(/naming the pages you wrote or changed/g)?.length, 1, `rules ${rules}`);
    assert.match(text, /as a page \(format: `[A-Za-z]?:?[^`]*\/reference\/notes\.md`, Pages\)/, `rules ${rules}`);
    assert.doesNotMatch(text, /File a useful answer|Write the rest worth keeping/, `rules ${rules}`);
  }
});

test('a session in no domain is told the vault path of global and of the format page, so the page it writes is accepted', t => {
  const v = makeVault(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-uncovered-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = v.root.replace(/\\/g, '/');
  for (const rules of [false, true]) {
    v.write('vault.config.json', `${JSON.stringify({ ...JSON.parse(v.read('vault.config.json')), rules })}\n`);
    const text = notesOf(v.startSession(sessionId(), { cwd: dir }), /no domain/);
    assert.ok(text.includes(`under \`${root}/wiki/global/\``), `rules ${rules}: ${text}`);
    assert.match(text, /\(format: Pages in `reference\/notes\.md` of that vault\)/, `rules ${rules}`);
    assert.equal(text.split(root).length - 1, 1, `the vault's path comes once: ${text}`);
    assert.doesNotMatch(text, /a file here|rules are off in this vault/, `rules ${rules}`);
  }
});

test("propose's schema names in basis the fields each basis takes, describes none of them twice, and leaves the topic list to the start note", t => {
  const v = makeVault(t);
  const { properties } = JSON.parse(v.run('propose.mjs', ['--schema']).stdout).inputSchema;
  const takes = ['quote', 'page', 'pick', 'reading', 'error', 'fix', 'file', 'source', 'source_date'];
  for (const name of takes) assert.equal(properties[name].description, undefined, `${name} is described by basis`);
  const { description } = properties.basis;
  assert.doesNotMatch(description, /:$/);
  for (const name of [...takes, 'asked']) assert.match(description, new RegExp(`\\b${name}\\b`), `basis says nothing of ${name}`);
  for (const b of properties.basis.enum) assert.ok(description.includes(b), `basis says nothing of ${b}`);
  assert.match(description, /as they typed them in this session/);
  assert.match(description, /…/);
  assert.doesNotMatch(properties.topic.description, /\b\w+: \w+, /);
});

// Upkeep runs in a subagent whose shell starts in a project, so a bare `node tools/...` there names no script.
test("the lint skill's Upkeep section runs every script from the vault folder, which it defines", () => {
  const text = fs.readFileSync(path.join(ROOT, '.claude', 'skills', 'lint', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const upkeep = text.slice(text.indexOf('\n## Upkeep'));
  assert.ok(upkeep.length > 100);
  assert.doesNotMatch(upkeep, /node tools\//);
  assert.match(upkeep, /`<vault>` is the vault folder/);
  for (const m of upkeep.matchAll(/node "<vault>\/tools\/([\w-]+\.mjs)"/g)) assert.ok(fs.existsSync(path.join(ROOT, 'tools', m[1])), m[1]);
});

// The writing skill belongs to a Claude Code plugin, so only reference/notes.md names it, with "when your agent has it", and the
// skills point to that section, which keeps the Codex copies in .agents/ from telling Codex to load a skill it lacks.
test('the skills that write pages point to the Pages section of reference/notes.md, which alone names the writing skill', () => {
  const notes = fs.readFileSync(path.join(ROOT, 'reference', 'notes.md'), 'utf8');
  assert.match(notes, /load the `mattpocock-skills:writing-for-agents` skill when your agent has it/);
  for (const dir of ['.claude', '.agents']) {
    for (const skill of ['ingest', 'distill', 'lint']) {
      const text = fs.readFileSync(path.join(ROOT, dir, 'skills', skill, 'SKILL.md'), 'utf8');
      assert.match(text, /`reference\/notes\.md` says under Pages/, `${dir}/${skill}`);
      assert.doesNotMatch(text, /writing-for-agents/, `${dir}/${skill} names a skill Codex may lack`);
    }
  }
});
