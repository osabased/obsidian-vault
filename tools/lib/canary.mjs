import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { statePath, readJsonSafe, readJsonl, appendJsonl, writeJson, writeText, withLock, configView, config, vaultPath, toolsPath, toPosix, inside, shortHash, today, isMarkerName, isMap } from './vault.mjs';
import { loadNotes, settledNotes, livePages, clip } from './rules.mjs';

// The canary checks that what the vault delivers still reaches a session after the agent's version or main model changes.
// A pair that passed is done. One that failed or couldn't run is checked again under a new copy of the tools in .live/,
// so a fix gets verified. A run that reached no verdict and cost nothing (offline, refused by the API) is tried once more
// under the same copy, then left.
// The run itself is the adapter's; this file decides whether one is due, books what it may cost, and keeps its record.
const FILE = () => statePath('canary.json');
// What each run may have cost, and its verdict, one line when it starts and one when it ends, apart from canary.json, so a
// state file cut short or deleted never forgets the month's spend or pays for a pair again.
const SPEND = () => statePath('canary-spend.jsonl');
const LOCK = () => statePath('canary.lock');
const locked = fn => withLock(LOCK(), fn, { waitMs: 5000 });
const KEEP = 100;
const TRIES = 2;
export const MONTHLY_USD = 1;
// Passed to claude as --max-budget-usd, and what a run is booked at until it reports a cost.
export const RUN_USD = 0.4;
export const TIMEOUT_SECONDS = 300;

// The claude command to run, for a test's stand-in or a claude not on PATH.
export function command() {
  const own = isMap(configView().merged.canary) ? configView().merged.canary.command : null;
  return Array.isArray(own) ? own.filter(s => typeof s === 'string' && s) : [];
}

const read = () => {
  const s = readJsonSafe(FILE());
  return { runs: Array.isArray(s?.runs) ? s.runs.filter(r => r && typeof r.key === 'string') : [] };
};
const MODELS = () => statePath('models.json');
const readModels = () => {
  const m = readJsonSafe(MODELS())?.models;
  return Array.isArray(m) ? m.filter(x => typeof x === 'string') : [];
};
// The models this machine's sessions and canary runs ran on, which lint compares recheck.model with.
export const modelsSeen = () => [...new Set([...read().runs.map(r => r.model).filter(m => typeof m === 'string'), ...readModels()])];
function noteModel(model) {
  if (readModels().includes(model)) return;
  withLock(`${MODELS()}.lock`, () => {
    const models = readModels();
    if (!models.includes(model)) writeJson(MODELS(), { models: [...models, model].slice(-KEEP) });
  });
}
const save = s => writeJson(FILE(), { runs: s.runs.slice(-KEEP) });

// The copy of tools/ this code runs from: .live/<tree>/ names its tree in .tree; the working tools/ has none.
export function toolsTree() {
  try { return fs.readFileSync(toolsPath('.tree'), 'utf8').trim().slice(0, 12) || 'working'; } catch { return 'working'; }
}
const keyOf = (version, model, tree) => `${version}|${model}|${tree}`;
const month = () => today().slice(0, 7);

// Each run's lines folded into one: a run with no end line, as one killed or still going, counts at its cap.
function ledger() {
  const runs = new Map();
  for (const row of readJsonl(SPEND())) {
    if (typeof row.id !== 'string') continue;
    const r = runs.get(row.id) ?? {};
    runs.set(row.id, { ...r, ...row });
  }
  return [...runs.values()].map(r => ({ ...r, cost: typeof r.usd === 'number' && Number.isFinite(r.usd) ? r.usd : RUN_USD }));
}
const spent = runs => runs.filter(r => r.month === month()).reduce((sum, r) => sum + r.cost, 0);
// A pass settles its version and model under every copy of the tools. Otherwise a run that may have cost something
// settles its triple, and one known to have cost nothing is tried TRIES times.
const pairKey = key => key.slice(0, key.lastIndexOf('|'));
const settled = (runs, key) => {
  if (runs.some(r => r.status === 'passed' && typeof r.key === 'string' && pairKey(r.key) === pairKey(key))) return true;
  const mine = runs.filter(r => r.key === key);
  return mine.some(r => r.cost > 0) || mine.length >= TRIES;
};
// A run that never reported stops counting as going once it's overdue, as reap() judges.
const overdue = () => Date.now() - 2 * TIMEOUT_SECONDS * 1000 - 60_000;
const running = runs => runs.some(r => r.usd === undefined && r.at > overdue());
const pairOf = r => `${r.version}|${r.model}`;
// A skip is named once a month for each version and model, not again for each copy of the tools.
const skipped = (runs, r) => runs.some(x => pairOf(x) === pairOf(r) && x.status === 'skipped' && String(x.day).startsWith(month()));

// The run's project sits outside the vault folder, in the temp folder, one per vault.
export const scratchDir = () => path.join(os.tmpdir(), `vault-canary-${shortHash(toPosix(vaultPath())).slice(0, 8)}`);

// A page of the first domain that has a marker file name and pages a prompt can reach by keyword. The keyword is the one
// the fewest other pages share, so the prompt's page pointer and the lookup both have a reason to rank the page first.
function target() {
  const { domains } = config();
  for (const [domain, d] of Object.entries(domains)) {
    const marker = (Array.isArray(d.markers) ? d.markers : []).find(isMarkerName);
    if (!marker) continue;
    const pages = Object.entries(livePages(settledNotes(loadNotes([domain])))).filter(([, p]) => p.domain === domain && p.keywords?.length);
    const count = new Map();
    for (const [, p] of pages) for (const k of new Set(p.keywords.map(x => String(x).toLowerCase()))) count.set(k, (count.get(k) ?? 0) + 1);
    const ranked = pages.flatMap(([key, p]) => p.keywords.map(k => ({ key, keyword: String(k), shared: count.get(String(k).toLowerCase()) })))
      .sort((a, b) => a.shared - b.shared || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) || (a.keyword < b.keyword ? -1 : 1));
    if (ranked[0]) return { domain, marker, page: ranked[0].key, keyword: ranked[0].keyword };
  }
  return null;
}

// A check that couldn't start, recorded once for session start to name: the month's money is spent, or the session's
// version or model couldn't be read.
function skip(key, fields, why) {
  locked(() => {
    const s = read();
    if (skipped(s.runs, fields)) return;
    s.runs.push({ key, ...fields, at: new Date().toISOString(), day: today(), status: 'skipped', usd: 0, problems: [why] });
    save(s);
  });
}

// The request for a run when this triple has none yet, booked at its cap; null otherwise. Claimed under a lock, since
// sessions end turns at once, and one run at a time, so the runs of one month can't pass its money together. Nothing is
// recorded while another run is going, so a later turn asks again.
export function plan({ version, model, cwd }) {
  const tree = toolsTree();
  const key = keyOf(version, model, tree);
  const book = ledger();
  if (settled(book, key) || running(book)) return null;
  if (cwd && inside(scratchDir(), cwd) !== null) return null;
  const broke = runs => spent(runs) + RUN_USD > MONTHLY_USD;
  if (broke(book)) {
    if (!skipped(read().runs, { version, model })) skip(key, { version, model, tree }, `this month's $${MONTHLY_USD} for these checks is spent`);
    return null;
  }
  const want = target();
  if (!want) return null;
  return locked(() => {
    const now = ledger();
    if (settled(now, key) || running(now) || broke(now)) return null;
    const entry = { key, id: `${Date.now()}-${process.pid}`, version, model, tree, at: new Date().toISOString(), day: today(), status: 'running', ...want, scratch: scratchDir() };
    const s = read();
    s.runs.push(entry);
    save(s);
    appendJsonl(SPEND(), [{ id: entry.id, key, month: month(), at: Date.now(), cap: RUN_USD }]);
    return entry;
  });
}

// The scratch project: a folder whose marker file puts a session in the target's domain. Safe to call again.
export function prepareScratch(entry) {
  writeText(path.join(entry.scratch, entry.marker), entry.marker.endsWith('.json') ? '{}\n' : '');
}

// Called as a turn ends. An unattended session (a script's, or this canary's own) never asks, as it may run on any model.
// Its model is noted either way; a run is off unless the config sets canary.on, as it spends the account of whoever
// installed the plugin.
export async function observe(event, agent) {
  if (event.unattended || !agent.sessionFacts) return;
  const facts = agent.sessionFacts(event.transcript) ?? {};
  const model = facts.model ?? (typeof event.model === 'string' && event.model ? event.model : null);
  if (model) noteModel(model);
  if (configView().merged.canary?.on !== true || !agent.launchCanary) return;
  if (event.session) heard(event.session);
  const version = facts.version ?? null;
  if (!model || !version) {
    const unknown = keyOf(version ?? 'unknown', model ?? 'unknown', toolsTree());
    if (!read().runs.some(r => r.key.startsWith(unknown.slice(0, unknown.lastIndexOf('|') + 1)))) skip(unknown, { version: version ?? 'unknown', model: model ?? 'unknown', tree: toolsTree() }, `the session's ${!version ? 'version' : 'model'} couldn't be read from its transcript`);
    return;
  }
  const entry = plan({ version, model, cwd: event.cwd });
  if (entry) await agent.launchCanary(entry);
}

export const entryFor = key => read().runs.findLast(r => r.key === key) ?? null;

// status: passed, failed (the delivery path broke; problems say where) or inconclusive (the run didn't reach a verdict, as
// offline or out of budget). usd is what the run cost, or its cap when that's unknown.
export function finish(entry, { status, usd = RUN_USD, seconds = 0, problems = [], stream = null }) {
  // What the run printed, for the one who has to see why it failed.
  if (typeof stream === 'string') writeText(statePath('canary-last.jsonl'), stream.slice(0, 4 << 20));
  appendJsonl(SPEND(), [{ id: entry.id, usd, status }]);
  locked(() => {
    const s = read();
    const r = s.runs.findLast(x => x.id === entry.id);
    if (!r) return;
    Object.assign(r, { status, usd, seconds, problems: problems.map(p => clip(String(p), 300)), done: new Date().toISOString() });
    save(s);
  });
}

// A run whose process was killed, or whose machine slept, never reports; it counts as inconclusive once it's overdue, and
// its spend stays at its cap.
function reap(s) {
  const late = overdue();
  let any = false;
  for (const r of s.runs) {
    if (r.status !== 'running' || Date.parse(r.at) > late) continue;
    Object.assign(r, { status: 'inconclusive', usd: RUN_USD, problems: ['the run never reported'], done: new Date().toISOString() });
    any = true;
  }
  return any;
}

const latest = (runs, by = r => r.key) => runs.filter((r, i) => !runs.slice(i + 1).some(x => by(x) === by(r)));

// The last record of each triple that failed, couldn't run, or reached no verdict and won't be tried again, that no
// session has heard yet.
export function failures() {
  const s = read();
  if (!s.runs.some(r => r.status === 'running' || (r.status !== 'passed' && !r.told))) return [];
  locked(() => {
    const fresh = read();
    if (reap(fresh)) save(fresh);
  });
  const book = ledger();
  // A pass on a later copy of the tools answers a failure on an earlier one.
  return latest(read().runs, pairOf).filter(r => !r.told && r.status !== 'passed' && r.status !== 'running' && (r.status !== 'inconclusive' || settled(book, r.key)));
}

export const failureLine = r => (r.status === 'failed'
  ? `Vault delivery check failed on version ${r.version} with ${r.model} (${String(r.at).slice(0, 10)}): ${r.problems.join('; ')}. Pages or hooks may not be reaching sessions; tell the user in your first reply.`
  : `Vault delivery check couldn't run on version ${r.version} with ${r.model} (${String(r.at).slice(0, 10)}): ${r.problems.join('; ')}. Whether pages and hooks reach sessions there is unchecked; tell the user in your first reply.`);

// The newest check that didn't pass, told or not, for the status tool.
export function lastProblem() {
  const r = latest(read().runs, pairOf).findLast(x => x.status !== 'passed' && x.status !== 'running');
  return r ? failureLine(r).replace(/; tell the user in your first reply\.$/, '.') : null;
}

// A session start that showed failures records its session on them; they count as told once one of those sessions ends a
// turn, which proves it ran past its start.
export function shown(sid, keys) {
  if (!sid || !keys.length) return;
  locked(() => {
    const s = read();
    for (const r of latest(s.runs)) if (keys.includes(r.key) && !r.told) r.shownTo = [...(r.shownTo ?? []), sid].slice(-10);
    save(s);
  });
}
function heard(sid) {
  const due = s => latest(s.runs).filter(r => !r.told && r.shownTo?.includes(sid));
  if (!due(read()).length) return;
  locked(() => {
    const s = read();
    for (const r of due(s)) {
      r.told = true;
      delete r.shownTo;
    }
    save(s);
  });
}
