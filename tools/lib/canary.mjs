import os from 'node:os';
import path from 'node:path';
import { statePath, readJsonSafe, writeJson, writeText, withLock, configView, config, vaultPath, toPosix, inside, shortHash, today, isMarkerName, isMap } from './vault.mjs';
import { loadNotes, settledNotes, livePages, clip } from './rules.mjs';

// The canary checks that what the vault delivers still reaches a session after the agent's version or main model changes.
// One verdict per (version, model) pair, ever: the pairs stay in .state/canary.json, so two agents alternating on one machine
// don't rerun each other. A run that reached no verdict (offline, out of budget) is tried once more, then left. The run itself is the adapter's; this file decides whether one is due and keeps its record.
const FILE = () => statePath('canary.json');
const LOCK = () => statePath('canary.lock');
const KEEP = 100;
const SEEN = 50;

export function options() {
  const own = isMap(configView().merged.canary) ? configView().merged.canary : {};
  const positive = (x, fallback) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : fallback);
  return {
    monthlyUsd: positive(own.monthlyUsd, 1),
    runUsd: positive(own.runUsd, 0.4),
    timeoutSeconds: positive(own.timeoutSeconds, 300),
    command: Array.isArray(own.command) ? own.command.filter(s => typeof s === 'string' && s) : [],
  };
}

const read = () => {
  const s = readJsonSafe(FILE());
  return { runs: Array.isArray(s?.runs) ? s.runs.filter(r => r && typeof r.key === 'string') : [], seen: Array.isArray(s?.seen) ? s.seen.filter(x => typeof x === 'string') : [] };
};
const save = s => writeJson(FILE(), { runs: s.runs.slice(-KEEP), seen: s.seen.slice(-SEEN) });
const keyOf = (version, model) => `${version}|${model || 'unknown'}`;
const TRIES = 2;
// A run that reached no verdict and cost nothing, as offline does, is tried once more; one that cost something is left,
// since a pair that hit its budget would only spend it again.
const settledKey = (runs, key) => {
  const mine = runs.filter(r => r.key === key);
  return mine.some(r => r.status !== 'inconclusive' || Number(r.usd) > 0) || mine.length >= TRIES;
};

// The run's project sits outside the vault folder, in the temp folder, one per vault.
export const scratchDir = () => path.join(os.tmpdir(), `vault-canary-${shortHash(toPosix(vaultPath())).slice(0, 8)}`);

// A running run counts at its cap until it reports what it cost.
function spent(runs, runUsd) {
  const month = today().slice(0, 7);
  return runs.filter(r => String(r.day).startsWith(month)).reduce((sum, r) => sum + (r.status === 'running' ? runUsd : Number(r.usd) || 0), 0);
}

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

// The request for a run when this (version, model) pair has none yet, recorded as running; null otherwise. Claimed under a
// lock, since sessions end turns at once. Nothing is recorded where no run could happen, so a later session asks again.
export function plan({ version, model, cwd }) {
  if (typeof version !== 'string' || !version) return null;
  const key = keyOf(version, model);
  if (settledKey(read().runs, key)) return null;
  if (cwd && inside(scratchDir(), cwd) !== null) return null;
  const { monthlyUsd, runUsd } = options();
  const want = target();
  if (!want) return null;
  return withLock(LOCK(), () => {
    const s = read();
    if (settledKey(s.runs, key) || spent(s.runs, runUsd) + runUsd > monthlyUsd) return null;
    const entry = { key, version, model: model || 'unknown', at: new Date().toISOString(), day: today(), status: 'running', ...want, scratch: scratchDir() };
    s.runs.push(entry);
    save(s);
    return entry;
  });
}

// The scratch project: a folder whose marker file puts a session in the target's domain. Safe to call again.
export function prepareScratch(entry) {
  writeText(path.join(entry.scratch, entry.marker), entry.marker.endsWith('.json') ? '{}\n' : '');
}

// Called as a turn ends. An unattended session (a script's, or this canary's own) never asks, as it may run on any model.
// A session is read once for each model it runs on, so the turns after the first cost one read of the state file.
export async function observe(event, agent) {
  if (event.unattended || !event.model || !agent.transcriptVersion || !agent.launchCanary) return;
  const seen = `${event.session}|${event.model}`;
  if (read().seen.includes(seen)) return;
  const version = agent.transcriptVersion(event.transcript);
  if (!version) return;
  const entry = plan({ version, model: event.model, cwd: event.cwd });
  withLock(LOCK(), () => {
    const s = read();
    s.seen.push(seen);
    save(s);
  });
  if (entry) await agent.launchCanary(entry);
}

export const entryFor = key => read().runs.findLast(r => r.key === key) ?? null;

// status: passed, failed (the delivery path broke; problems say where) or inconclusive (the run didn't reach a verdict, as
// offline or out of budget).
export function finish(key, { status, usd = 0, seconds = 0, problems = [], stream = null }) {
  // What the run printed, for the one who has to see why it failed.
  if (typeof stream === 'string') writeText(statePath('canary-last.jsonl'), stream.slice(0, 4 << 20));
  withLock(LOCK(), () => {
    const s = read();
    const r = s.runs.findLast(x => x.key === key);
    if (!r) return;
    Object.assign(r, { status, usd, seconds, problems: problems.map(p => clip(String(p), 300)), done: new Date().toISOString() });
    save(s);
  });
}

// A run whose process was killed, or whose machine slept, never reports; it counts as inconclusive once it's overdue.
function reap(s, timeoutSeconds, runUsd) {
  const late = Date.now() - 2 * timeoutSeconds * 1000 - 60_000;
  let any = false;
  for (const r of s.runs) {
    if (r.status !== 'running' || Date.parse(r.at) > late) continue;
    Object.assign(r, { status: 'inconclusive', usd: runUsd, problems: ['the run never reported'], done: new Date().toISOString() });
    any = true;
  }
  return any;
}

// The last run of each pair that failed, or that reached no verdict and won't be tried again, and that session start hasn't
// told of yet.
export function failures() {
  const { timeoutSeconds, runUsd } = options();
  const s = read();
  if (!s.runs.some(r => r.status === 'running' || (r.status !== 'passed' && !r.told))) return [];
  withLock(LOCK(), () => {
    const fresh = read();
    if (reap(fresh, timeoutSeconds, runUsd)) save(fresh);
  });
  const { runs } = read();
  return runs.filter((r, i) => !r.told && r.status !== 'passed' && r.status !== 'running' && !runs.slice(i + 1).some(x => x.key === r.key) && settledKey(runs, r.key));
}

export const failureLine = r => (r.status === 'failed'
  ? `Vault delivery check failed on version ${r.version} with ${r.model} (${String(r.at).slice(0, 10)}): ${r.problems.join('; ')}. Pages or hooks may not be reaching sessions; tell the user in your first reply.`
  : `Vault delivery check couldn't run on version ${r.version} with ${r.model} (${String(r.at).slice(0, 10)}): ${r.problems.join('; ')}. Whether pages and hooks reach sessions there is unchecked; tell the user in your first reply.`);
export function told(keys) {
  if (!keys.length) return;
  withLock(LOCK(), () => {
    const s = read();
    for (const r of s.runs) if (keys.includes(r.key)) r.told = true;
    save(s);
  });
}
