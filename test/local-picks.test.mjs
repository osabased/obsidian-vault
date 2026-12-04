import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { makeVault, sessionId, userTurn, offerOf, keepAllowed, gitIn } from './fixture.mjs';

// Picks are local: they record in any project, domain or not, under its root, and back a rule only when the user asks.

const SAID = 'keep the cards roomy';
const ASK = 'make the cards pick a rule for every project';

function vault(t, opts) {
  const v = makeVault(t, opts);
  const start = v.startSession;
  v.startSession = (sid, o = {}) => start(sid, { transcript: v.transcript(sid, (o.said ?? [SAID]).map(s => userTurn(s))), ...o });
  return v;
}

function started(v, cwd = v.project, said) {
  const sid = sessionId();
  v.startSession(sid, { cwd, ...(said ? { said } : {}) });
  return sid;
}

// A folder no domain reaches.
function folder(t, { git = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-local-')).replace(/\\/g, '/');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (git) execFileSync('git', ['init', '--quiet'], { cwd: dir });
  fs.mkdirSync(`${dir}/src/ui`, { recursive: true });
  return dir;
}

const pick = (v, sid, input) => v.run('pick.mjs', [sid], { input });
const comment = (extra = {}) => ({ subject: 'cards', comment: SAID, ...extra });
const rows = v => (fs.existsSync(v.at('raw', 'picks')) ? fs.readdirSync(v.at('raw', 'picks')) : []).filter(f => f.endsWith('.jsonl')).sort()
  .flatMap(f => v.read(`raw/picks/${f}`).trim().split('\n').map(l => JSON.parse(l)));
const lower = p => String(p).replace(/\\/g, '/').toLowerCase();
const show = (v, sid, ...rest) => v.run('pick.mjs', ['show', sid, 'cards', ...rest]);
const pickRule = (id, domain, slug, extra = {}) => ({ domain, slug, topic: 'code', basis: 'pick', pick: id, do: `Zebra quartz ${slug}.`, not: `Plover lantern ${slug}.`, applies_to: [`src/${slug}/**`], ...extra });
const context = (v, cwd) => v.startSession(sessionId(), { cwd })?.hookSpecificOutput?.additionalContext ?? '';

test('in a git repository no domain reaches, a pick records under the repository root with no domain, from any folder in it', t => {
  const v = vault(t);
  const repo = folder(t, { git: true });
  const r = pick(v, started(v, `${repo}/src/ui`), comment());
  assert.equal(r.code, 0, r.stderr);
  const [row] = rows(v);
  assert.equal(row.domain, null);
  assert.equal(lower(row.project), lower(repo));
  const s = show(v, started(v, repo));
  assert.equal(s.code, 0, s.stderr);
  assert.match(s.stdout, /^Picks for cards in vault-local-\w+, newest first:\n.*keep the cards roomy/);
});

test('outside git, a folder no domain reaches records picks under itself', t => {
  const v = vault(t);
  const dir = folder(t);
  assert.equal(pick(v, started(v, dir), comment()).code, 0);
  assert.equal(lower(rows(v)[0].project), lower(dir));
});

test('a folder two domains reach keeps one set of picks: no domain is asked for, and show sees them all', t => {
  const v = vault(t, { domains: { other: { title: 'Other', topics: ['code'], markers: ['other.marker'] } } });
  fs.writeFileSync(path.join(v.project, 'other.marker'), '');
  const sid = started(v);
  const bare = pick(v, sid, comment());
  assert.equal(bare.code, 0, bare.stderr);
  assert.equal(pick(v, sid, { ...comment(), domain: 'other' }).code, 0);
  assert.deepEqual(rows(v).map(r => r.domain), [null, 'other']);
  const s = show(v, sid);
  assert.equal(s.code, 0, s.stderr);
  assert.equal(s.stdout.match(/keep the cards roomy/g)?.length, 2);
  assert.match(s.stdout, /\nglim rules:/);
});

test('a monorepo root with a project per domain still asks which project', t => {
  const v = vault(t, { domains: { alpha: { title: 'Alpha', markers: ['alpha.project'], topics: ['code'] }, beta: { title: 'Beta', markers: ['beta.project'], topics: ['code'] } } });
  const root = folder(t);
  for (const rel of ['packages/a/alpha.project', 'packages/b/beta.project']) {
    fs.mkdirSync(path.dirname(`${root}/${rel}`), { recursive: true });
    fs.writeFileSync(`${root}/${rel}`, '');
  }
  const sid = started(v, root);
  const r = pick(v, sid, comment());
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^Not recorded: this session has more than one project: .*packages\/a and .*packages\/b\. Add project with the one this is for\.\n$/);
  assert.equal(pick(v, sid, comment({ domain: 'beta' })).code, 0);
  assert.deepEqual(rows(v).map(x => [x.domain, lower(x.project)]), [['beta', lower(`${root}/packages/b`)]]);
});

test("propose takes basis pick only when the user's latest message asks for it, and to any domain", t => {
  const v = vault(t, { domains: { other: { title: 'Other', topics: ['code'], markers: ['other.marker'] } } });
  assert.equal(pick(v, started(v), comment()).code, 0);
  const [row] = rows(v);
  const rule = (domain, slug, extra) => pickRule(row.id, domain, slug, extra);
  const unasked = v.propose(started(v), rule('glim', 'one'));
  assert.equal(unasked.code, 1);
  assert.match(unasked.stderr, /holds for its own project.*only when the user asks.*asked/);
  const stale = v.propose(started(v, v.project, [ASK, 'thanks']), rule('glim', 'two', { asked: ASK }));
  assert.equal(stale.code, 1, 'the ask must be in the latest message');
  const sid = started(v, v.project, [SAID, ASK]);
  const other = v.propose(sid, rule('other', 'three', { asked: ASK }));
  assert.equal(other.code, 0, other.stderr);
  assert.ok(v.exists('wiki/other/code/three.md'), 'a pick from glim backs a rule in another domain');
});

test('decisions.md lists picks with no domain under their own heading', t => {
  const v = vault(t);
  const dir = folder(t);
  assert.equal(pick(v, started(v, dir), comment()).code, 0);
  assert.match(v.read('decisions.md'), /\n## No domain\n\n### vault-local-\w+\n\n#### cards\n\n- .*keep the cards roomy/);
});

test('a session no domain reaches hears how to record picks, unless its folder is quiet', t => {
  const v = vault(t);
  const dir = folder(t);
  assert.match(context(v, dir), /record it with the vault's `pick` tool/);
  v.write('vault.local.json', `${JSON.stringify({ ...JSON.parse(v.read('vault.local.json')), quiet: [dir, `${dir}/**`] }, null, 2)}\n`);
  assert.doesNotMatch(context(v, dir), /`pick` tool/);
});

test('a held pick rule needs the ask when held, and a release or a keep later in the session writes it', t => {
  const v = vault(t);
  assert.equal(pick(v, started(v), comment()).code, 0);
  const [row] = rows(v);
  const rule = (slug, extra) => pickRule(row.id, 'glim', slug, extra);
  const sid = started(v, v.project, [SAID, ASK]);
  assert.match(v.propose(sid, rule('one', { hold: true })).stderr, /only when the user asks/);
  const held = v.propose(sid, rule('two', { hold: true, asked: ASK }));
  assert.equal(held.code, 0, held.stderr);
  v.transcript(sid, [SAID, ASK, 'thanks'].map(s => userTurn(s)));
  const rel = v.propose(sid, { release: true });
  assert.equal(rel.code, 0, rel.stderr);
  assert.ok(v.exists('wiki/glim/code/two.md'), 'released a turn after the ask');

  const ask = vault(t, { config: { proposals: 'ask' } });
  assert.equal(pick(ask, started(ask), comment()).code, 0);
  const [askRow] = rows(ask);
  const s2 = started(ask, ask.project, [SAID, ASK]);
  const o = offerOf(ask.propose(s2, pickRule(askRow.id, 'glim', 'three', { asked: ASK })).stdout);
  assert.ok(o, 'offered under ask');
  ask.transcript(s2, [SAID, ASK, 'thanks'].map(s => userTurn(s)));
  const k = keepAllowed(ask, s2, o.id, o.text);
  assert.equal(k.code, 0, k.stderr);
  assert.ok(ask.exists('wiki/glim/code/three.md'));
});

test('a confirmation keeps the domain of the pick it confirms in a folder two domains reach', t => {
  const v = vault(t, { domains: { other: { title: 'Other', topics: ['code'], markers: ['other.marker'] } } });
  fs.writeFileSync(path.join(v.project, 'other.marker'), '');
  const sid = started(v);
  const provisional = { subject: 'cards', question: 'Which card style?', options: [{ label: 'Flat' }, { label: 'Raised' }], pick: 'Flat', status: 'provisional' };
  assert.equal(pick(v, sid, { ...provisional, domain: 'other' }).code, 0);
  const [first] = rows(v);
  const c = pick(v, sid, { confirms: first.id });
  assert.equal(c.code, 0, c.stderr);
  assert.equal(rows(v)[1].domain, 'other');
});

test('a worktree under .claude/worktrees records its picks under the main checkout', t => {
  const v = vault(t);
  const repo = folder(t, { git: true });
  const git = gitIn(repo);
  git('commit', '--quiet', '--allow-empty', '-m', 'x');
  const wt = `${repo}/.claude/worktrees/x`;
  git('worktree', 'add', '--quiet', wt);
  const r = pick(v, started(v, wt), comment());
  assert.equal(r.code, 0, r.stderr);
  assert.equal(lower(rows(v)[0].project), lower(repo));
});

test('a pick rule the user undid can be proposed again when they ask', t => {
  const v = vault(t);
  assert.equal(pick(v, started(v), comment()).code, 0);
  const [row] = rows(v);
  const sid = started(v, v.project, [SAID, ASK]);
  assert.equal(v.propose(sid, pickRule(row.id, 'glim', 'roomy', { asked: ASK })).code, 0);
  const dir = v.at('raw', 'changes');
  const change = fs.readdirSync(dir).flatMap(f => v.read(`raw/changes/${f}`).trim().split('\n').map(l => JSON.parse(l))).find(r => r.key === 'glim/roomy');
  assert.equal(v.run('undo.mjs', ['--json', sessionId()], { input: { id: change.id } }).code, 0);
  assert.ok(!v.exists('wiki/glim/code/roomy.md'));
  const again = v.propose(started(v, v.project, [SAID, ASK]), pickRule(row.id, 'glim', 'roomy', { asked: ASK }));
  assert.equal(again.code, 0, again.stderr);
  assert.ok(v.exists('wiki/glim/code/roomy.md'));
});

test('a pick offer the sweep queued is offered again from the queue without the ask typed again', t => {
  const v = vault(t, { config: { proposals: 'ask' } });
  assert.equal(pick(v, started(v), comment()).code, 0);
  const [row] = rows(v);
  const a = started(v, v.project, [SAID, ASK]);
  const o = offerOf(v.propose(a, pickRule(row.id, 'glim', 'roomy', { asked: ASK })).stdout);
  assert.ok(o, 'offered under ask');
  const entry = JSON.parse(v.read(`.state/sessions/${a}.json`));
  v.write(`.state/sessions/${a}.json`, JSON.stringify({ ...entry, last_seen: new Date(Date.now() - 13 * 3600e3).toISOString() }));
  const b = started(v, v.root, ['walk the queue']);
  const again = v.propose(b, { queued: `u-${o.id.slice(2)}` });
  assert.equal(again.code, 0, again.stderr);
  assert.ok(offerOf(again.stdout), again.stdout);
});
