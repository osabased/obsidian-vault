import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { config, vaultPath, statePath, readJsonSafe, writeJson, isVaultOnly } from './lib/vault.mjs';
import { loadNotes, noteKeys, mentions } from './lib/rules.mjs';
import { viewFor } from './lib/reach.mjs';
import { sessionHits } from './lib/sessions.mjs';
import { mentioned } from './lib/pointers.mjs';
import { promptContext } from './lib/handlers/prompt.mjs';
import { lookupExcerpts } from './lib/excerpts.mjs';
import { agent as agentOf, FIRST_AGENT } from './lib/agents.mjs';
import { ranker, words } from './lib/search.mjs';
import { warmIndex } from './lib/index.mjs';

const TOP = 3;
const KEPT = 6;
// A word is too common to name a page once this many other pages carry it as a keyword.
const COMMON = 3;
// Nor does a word that names, in slug, keywords or summary, this many pages or this share of them: "make", "new", "players".
const WIDE = 8;
const WIDE_SHARE = 0.05;
const USAGE = `usage: node tools/findable.mjs [--cwd <project folder>] <page key> "<prompt>"...
       node tools/findable.mjs [--cwd <project folder>] --probes <probes.json>
Checks, with no model call, whether a later session reaches a page. A prompt is what a user types when the page's point
matters ("make the shockwave loop smoothly at 24 fps"), not a question in the page's own words. It passes when the prompt
hook points to the page or shows its excerpt for a session that would read it, or, where the hook doesn't, when the
lookup's own ranking puts the page first. The sessions are a project in the page's domain (--cwd names its folder, which
a version-bound page needs), the vault folder for a vault-only domain, and for a global page one in each domain. Search's
rank is shown too. probes.json is a page key to a list of prompts or of { "q": prompt } items.
A page's passing prompts are kept in .state/findable/, and every run also replays the kept prompts of the other pages
in its domain: it fails, naming the page, when one no longer reaches its page or a page you checked now matches it as
well as that page does. Fix such a failure by narrowing the keyword, never by adding more.
Exits 1 when a prompt or a replay fails, and 2 for a page the vault doesn't have.`;

const die = msg => { console.error(msg); process.exit(2); };
const hookAgent = agentOf(FIRST_AGENT);
const sid = 'findable-check';

function promptsOf(args, file) {
  const bad = [];
  if (file === undefined) {
    if (args.length < 2) die(USAGE);
    return { asked: { [args[0]]: args.slice(1) }, bad };
  }
  if (args.length) die(USAGE);
  let probes;
  try { probes = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { die(`can't read ${file}: ${e.message}`); }
  if (!probes || typeof probes !== 'object' || Array.isArray(probes)) die(`${file} isn't an object of page key to prompts.`);
  const asked = {};
  for (const [key, items] of Object.entries(probes)) {
    const prompts = Array.isArray(items) ? items.map(x => (typeof x === 'string' ? x : x?.q)) : null;
    if (!prompts || prompts.some(q => typeof q !== 'string' || !q.trim())) bad.push(`${key}: not a list of prompts, each a string or { "q": prompt }`);
    else asked[key] = prompts;
  }
  return { asked, bad };
}

const sessionKey = s => `${s.label}|${s.cwd}`;

// The sessions that would ask for a page. A project folder in the domain is its own when --cwd names none: version
// readers find no lockfile there, so a page that requires a version shows as unknown and the hook still points to it.
function sessionsFor(page, cwd) {
  if (cwd) {
    const hits = sessionHits(null, cwd);
    if (!hits.some(h => page.domain === 'global' || h.domain === page.domain)) die(`${cwd} isn't in the domain ${page.domain}.`);
    return [{ label: 'project', hits, cwd }];
  }
  if (isVaultOnly(page.domain)) return [{ label: 'vault folder', hits: [], cwd: vaultPath() }];
  const domains = page.domain === 'global' ? Object.keys(config().domains).filter(d => !isVaultOnly(d)) : [page.domain];
  return domains.map(domain => {
    const root = config().domains[domain].paths?.[0] ?? path.join(os.tmpdir(), 'findable-project', domain);
    return { label: `${domain} project`, hits: [{ domain, root }], cwd: root };
  });
}

// Notes just written count as settled, since ingest asks right after writing. The rules the session started with are
// already delivered, so they don't take the output budget.
const views = new Map();
async function viewOfSession(s) {
  const k = sessionKey(s);
  if (!views.has(k)) {
    const view = await viewFor(s.hits, s.cwd, hookAgent, { settle: false });
    views.set(k, { ...view, reach: { ...view.reach, always: () => false } });
  }
  return views.get(k);
}

const entriesOf = view => Object.entries(view.pages).filter(([, p]) => view.reach.keywordPage(p));

async function ask(s, text, patch) {
  const view = await viewOfSession(s);
  const shown = patch ? { ...view, pages: { ...view.pages, [patch.key]: patch } } : view;
  const event = { session: sid, cwd: s.cwd, text, typed: true };
  const { reaches, excerpted } = await promptContext(event, hookAgent, shown);
  const scores = new Map(mentioned(entriesOf(shown), text).map(h => [h.key, h.score]));
  return { reaches, excerpted, scores };
}

async function lookupFirst(s, page, text) {
  const budget = config().delivery.lookupExcerpts;
  if (!budget) return null;
  const view = await viewOfSession(s);
  const found = lookupExcerpts(view.notes, text, { budget });
  return found[0]?.found[0]?.key === page.key;
}

const names = n => new Set(words([n.slug.replace(/-/g, ' '), n.title, ...(n.keywords ?? [])].filter(x => typeof x === 'string').join(' ')));

const pagesWith = view => {
  const df = new Map();
  for (const [key, p] of Object.entries(view.pages)) {
    for (const w of new Set(words([key.split('/').pop().replace(/-/g, ' '), p.summary, ...(p.keywords ?? [])].filter(x => typeof x === 'string').join(' ')))) df.set(w, (df.get(w) ?? 0) + 1);
  }
  return df;
};

// What a page holds that a prompt names, as the hook's matcher can compare it: the prompt's own words, not stems.
async function advice(page, text, sessions) {
  const held = new Set(words([page.slug.replace(/-/g, ' '), page.summary, ...(page.keywords ?? []), page.body].filter(x => typeof x === 'string').join(' ')));
  const named = new Set(words((page.keywords ?? []).join(' ')));
  const tokens = [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []))];
  const view = await viewOfSession(sessions[0]);
  const spread = pagesWith(view);
  const common = t => entriesOf(view).filter(([k, p]) => k !== page.key && p.keywords.some(kw => mentions(kw, t))).length >= COMMON
    || words(t).some(w => (spread.get(w) ?? 0) >= Math.max(WIDE, WIDE_SHARE * Object.keys(view.pages).length));
  const candidates = [];
  for (const t of tokens) {
    const stems = words(t);
    if (!stems.length || !stems.some(w => held.has(w)) || (page.keywords ?? []).some(kw => mentions(kw, text) && mentions(kw, t)) || common(t)) continue;
    candidates.push(t);
  }
  candidates.sort((a, b) => Number(words(b).some(w => named.has(w))) - Number(words(a).some(w => named.has(w))));
  const reaches = async extra => {
    for (const s of sessions) {
      const r = await ask(s, text, { ...page, keywords: [...(page.keywords ?? []), ...extra] });
      if (r.reaches.includes(page.key)) return true;
    }
    return false;
  };
  const single = [];
  for (const t of candidates) if (await reaches([t])) single.push(t);
  if (single.length) return { words: single.slice(0, 5), together: false };
  if (candidates.length > 1 && await reaches(candidates.slice(0, 4))) return { words: candidates.slice(0, 4), together: true };
  return { words: [], together: false };
}

async function check(page, text, sessions, rank) {
  let hook = null;
  const seen = [];
  for (const s of sessions) {
    const r = await ask(s, text);
    const at = r.reaches.indexOf(page.key);
    seen.push({ s, at, of: r.reaches.length, others: r.scores.size });
    if (at >= 0 && !hook) hook = { s, at, of: r.reaches.length, excerpt: r.excerpted };
  }
  let lookup = null;
  if (!hook) for (const s of sessions) if (await lookupFirst(s, page, text)) { lookup = s; break; }
  const { hits, total } = rank(text);
  const found = hits.findIndex(h => h.key === page.key);
  const own = [...new Set(words(text))].every(w => names(page).has(w));
  return { text, hook, lookup, seen, found, total, own, top: found >= 0 && found < TOP, ok: !own && Boolean(hook || lookup) };
}

const hookSays = r => {
  if (r.hook) return `${r.hook.excerpt ? 'excerpt' : 'points'} (${r.hook.s.label}, #${r.hook.at + 1} of ${r.hook.of})`;
  const s = r.seen[0];
  return `no (${s.s.label}: ${s.others ? `${s.others} other pages match` : 'no keyword matches'})`;
};

const stored = domain => readJsonSafe(vaultPath('.state', 'findable', `${domain}.json`)) ?? {};

// The kept prompts of the other pages in a checked page's domain, replayed: the page they were kept for must still be
// reached by them, and a page checked now mustn't match one as well as that page does, which is how a keyword written
// to catch one prompt comes to catch another page's.
async function replay(checked, byKey) {
  const fails = [];
  const domains = [...new Set(checked.map(p => p.domain))];
  for (const domain of domains) {
    for (const [ownerKey, prompts] of Object.entries(stored(domain))) {
      const owner = byKey.get(ownerKey);
      if (!owner || checked.some(p => p.key === ownerKey)) continue;
      const sessions = sessionsFor(owner);
      for (const text of prompts) {
        let reached = false;
        const rivals = [];
        for (const s of sessions) {
          const r = await ask(s, text);
          const own = r.reaches.indexOf(ownerKey);
          if (own >= 0) reached = true;
          for (const p of checked) {
            const at = r.reaches.indexOf(p.key);
            if (p.domain === domain && at >= 0 && (own < 0 || (r.scores.get(p.key) ?? 0) >= (r.scores.get(ownerKey) ?? 0) || (r.excerpted && at < own))) rivals.push(p.key);
          }
        }
        if (!reached && !(await Promise.all(sessions.map(s => lookupFirst(s, owner, text)))).some(Boolean)) fails.push(`${ownerKey}: ${JSON.stringify(text)} no longer reaches it. Narrow the keywords you changed.`);
        else for (const key of new Set(rivals)) fails.push(`${key} now matches ${JSON.stringify(text)}, kept for ${ownerKey}, as well as ${ownerKey} does. Narrow ${key}'s keywords.`);
      }
    }
  }
  return fails;
}

function keep(page, results) {
  const file = statePath('findable', `${page.domain}.json`);
  const all = stored(page.domain);
  const asked = new Set(results.map(r => r.text));
  const kept = [...(all[page.key] ?? []).filter(q => !asked.has(q)), ...results.filter(r => r.ok).map(r => r.text)].slice(-KEPT);
  if (kept.length) all[page.key] = kept; else delete all[page.key];
  writeJson(file, all);
}

async function main() {
  let args;
  try { args = parseArgs({ allowPositionals: true, options: { probes: { type: 'string' }, cwd: { type: 'string' }, help: { type: 'boolean' } } }); } catch { die(USAGE); }
  if (args.values.help) return console.log(USAGE);
  const { asked, bad } = promptsOf(args.positionals, args.values.probes);
  const notes = loadNotes();
  const byKey = new Map();
  for (const n of notes.filter(n => n.type === 'page')) for (const k of noteKeys(n)) if (!byKey.has(k) || k === n.key) byKey.set(k, n);
  await warmIndex();
  const rank = ranker();
  let failed = bad.length;
  let missing = 0;
  bad.forEach(b => console.log(`FAIL  ${b}`));
  const results = [];
  const checked = [];
  for (const [given, prompts] of Object.entries(asked)) {
    const page = byKey.get(given);
    if (!page) { console.log(`FAIL  no page ${given} in this vault`); missing++; continue; }
    if (!prompts.length) continue;
    console.log(page.key === given ? given : `${given} (now ${page.key})`);
    const sessions = sessionsFor(page, args.values.cwd);
    const rows = [];
    for (const q of prompts) {
      const r = await check(page, q, sessions, rank);
      rows.push(r);
      console.log(`  ${r.ok ? 'pass' : 'FAIL'}  ${JSON.stringify(q)}  hook: ${hookSays(r)} · lookup: ${r.lookup ? `first (${r.lookup.label})` : 'not first'} · search: ${r.found < 0 ? 'not matched' : `#${r.found + 1} of ${r.total}`}`);
      if (r.own) console.log("        this prompt is made of the page's own words, which proves nothing: write what a user types when the page's point matters");
      else if (!r.ok) {
        const a = await advice(page, q, sessions);
        console.log(a.words.length
          ? `        keywords that would make the hook point${a.together ? ', together' : ''}: ${a.words.join(', ')}`
          : "        no word of this prompt would make the hook point: add a keyword for what it asks, in the user's own words. The hook reads keywords; a summary doesn't move it.");
      }
    }
    keep(page, rows);
    results.push(...rows);
    checked.push(page);
  }
  const replayed = checked.length ? await replay(checked, byKey) : [];
  replayed.forEach(f => console.log(`FAIL  ${f}`));
  if (!results.length && !failed && !missing) die('no prompts to check.');
  const n = results.length;
  const share = x => `${results.filter(x).length}/${n}`;
  console.log(`prompts ${n} · pass ${share(r => r.ok)} · hook points ${share(r => r.hook)} · lookup first ${share(r => r.lookup)} · search top ${TOP} ${share(r => r.top)}`);
  failed += replayed.length + results.filter(r => !r.ok).length + missing;
  process.exitCode = missing ? 2 : failed ? 1 : 0;
}

await main();
