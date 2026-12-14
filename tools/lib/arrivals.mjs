import fs from 'node:fs';
import { statePath, readJsonSafe, readJsonl, writeJson, withLock, pathKey, sentHash, sentFile, today, isMap, lf, SENT_HEAD } from './vault.mjs';
import { checkDeadline, withBudget, remaining } from './deadline.mjs';
import { compareSemver } from './versions.mjs';

// At Stop, what the vault's hooks sent this session (runHook's rows in .state/sent/) is compared with what the
// transcript shows arrived, and a break is kept for the next attended session start to name once. The transcript is
// written after the hook and out of order, so a send is judged only once it is AGE_MS old and the transcript has grown
// past where it stood. Anything not plainly arrived, cut or missing is left unjudged: a finding reaches every session.
const AGE_MS = 30_000;
// A file that hasn't grown past a send this long after it, as a subagent's that ended there, holds the sends after it back
// no longer.
const STALE_MS = 10 * 60_000;
const READ_MAX = 8 << 20;
// A read cut short by READ_MAX judges only the sends this far before its end, since a send's copy lands after it. The
// most between two assistant entries in this machine's transcripts was 808 KB (2026-12-13).
const READ_MARGIN = 1 << 20;
const BUDGET_MS = 1500;
// How far into a shorter copy its start may sit, after the path or prefix the agent put before it.
const WRAPPER = 1000;
const KEEP = 50;
const KEEP_SESSIONS = 10;

const FILE = () => statePath('arrivals.json');
const locked = fn => withLock(statePath('arrivals.lock'), fn, { waitMs: 3000 });
const read = () => {
  const s = readJsonSafe(FILE());
  return { findings: isMap(s?.findings) ? Object.fromEntries(Object.entries(s.findings).filter(([, f]) => isMap(f))) : {} };
};
const save = s => writeJson(FILE(), { findings: Object.fromEntries(Object.entries(s.findings).sort(([, a], [, b]) => (a.last < b.last ? 1 : -1)).slice(0, KEEP)) });

const atLeast = (v, min) => {
  try { return compareSemver(v, min) >= 0; } catch { return false; }
};

// A copy's possible starts: its own, and each line's within WRAPPER chars, hashed as a send's head is.
const headsOf = memoText(text => {
  const heads = new Set([sentHash(text.slice(0, SENT_HEAD))]);
  for (let i = text.indexOf('\n'); i >= 0 && i < WRAPPER; i = text.indexOf('\n', i + 1)) heads.add(sentHash(text.slice(i + 1, i + 1 + SENT_HEAD)));
  return heads;
});
function memoText(fn) {
  const seen = new Map();
  return text => {
    if (!seen.has(text)) seen.set(text, fn(text));
    return seen.get(text);
  };
}
const hashOf = memoText(sentHash);

// arrived, cut (with the length that arrived), miss, or null for a send this pass can't judge.
function judgeContext(part, hook, seen) {
  const same = seen.contexts.filter(c => c.hooks.includes(hook));
  if (same.some(c => hashOf(c.text) === part.hash)) return { verdict: 'arrived' };
  const started = same.filter(c => headsOf(c.text).has(part.head));
  const cut = started.find(c => lf(c.text).length < part.len);
  if (cut) return { verdict: 'cut', got: lf(cut.text).length };
  return started.length ? null : { verdict: 'miss', got: 0 };
}

function judgeDeny(part, call, seen) {
  if (typeof call !== 'string') return null;
  const result = seen.results.get(call);
  if (result === undefined) return seen.uses.some(u => u.call === call) ? { verdict: 'miss', got: 0 } : null;
  const text = lf(result);
  if (text.length >= part.len && sentHash(text.slice(-part.len)) === part.hash) return { verdict: 'arrived' };
  return text.length < part.len && headsOf(text).has(part.head) ? { verdict: 'cut', got: text.length } : null;
}

// The rows from the cursor on that can be judged now, in order. A row from another transcript (a fork or resume) is passed
// over unjudged; the first row too young, or whose file is missing or hasn't grown past it, ends them, until STALE_MS
// after it, when it too is passed over.
function dueRows(rows, from, transcript) {
  const due = [];
  const sizes = new Map();
  let next = from;
  for (; next < rows.length; next++) {
    checkDeadline();
    const r = rows[next];
    if (typeof r?.transcript !== 'string' || pathKey(r.transcript) !== transcript) continue;
    const { file } = r;
    if (typeof file !== 'string') continue;
    if (!sizes.has(file)) sizes.set(file, fs.statSync(file, { throwIfNoEntry: false })?.size ?? null);
    const size = sizes.get(file);
    const old = Date.now() - r.at;
    if (!(old >= AGE_MS)) break;
    if (size === null || !(size > r.size)) {
      if (old < STALE_MS) break;
      continue;
    }
    due.push({ r, i: next, file });
  }
  return { due, next, sizes };
}

// The verdicts of one pass, in the order they happened, and how far it got.
function judge(event, agent, rows, cursor) {
  const transcript = pathKey(event.transcript);
  let { due, next, sizes } = dueRows(rows, cursor.judged, transcript);
  if (!due.length) return null;
  // Each file is read from the row before its first due send, since a prompt's own line is in the transcript before its
  // hook runs.
  const reads = new Map();
  let budget = READ_MAX;
  for (const { r, i, file } of due) if (!reads.has(file)) reads.set(file, Number(rows.findLast((p, j) => j < i && p?.file === file)?.size ?? r.size) || 0);
  for (const [file, from] of reads) {
    checkDeadline();
    const seen = budget > 0 ? agent.arrivals(file, from, budget) : null;
    reads.set(file, seen);
    if (seen) budget -= seen.size - from;
  }
  const covered = (file, r) => {
    const seen = reads.get(file);
    if (!seen) return false;
    const whole = (sizes.get(file) ?? 0) <= seen.size;
    return whole || r.size < seen.size - READ_MARGIN;
  };
  const stopAt = due.findIndex(({ r, file }) => !covered(file, r));
  if (stopAt >= 0) {
    next = due[stopAt].i;
    due = due.slice(0, stopAt);
  }
  // A subagent holding its context from an earlier SubagentStart isn't sent the copy again, so only its first counts.
  const rerun = new Set();
  const started = new Set();
  rows.forEach((r, i) => {
    if (r?.hook !== 'subagent-start' || !r.sent?.length) return;
    if (started.has(r.agent)) rerun.add(i);
    started.add(r.agent);
  });
  const sends = [];
  for (const { r, i, file } of due) {
    checkDeadline();
    const seen = reads.get(file);
    if (rerun.has(i) || seen.cancelled.includes(r.hook)) continue;
    for (const part of Array.isArray(r.sent) ? r.sent : []) {
      const v = part.kind === 'deny' ? judgeDeny(part, r.call, seen) : judgeContext(part, r.hook, seen);
      if (v) sends.push({ hook: r.hook, part: part.kind, len: part.len, ...v });
    }
  }
  const main = reads.get(event.transcript) ?? [...reads.entries()].find(([f]) => pathKey(f) === transcript)?.[1] ?? null;
  const version = main?.version ?? [...reads.values()].find(s => s?.version)?.version ?? 'unknown';
  const other = [];
  if (main) {
    const ran = new Set(rows.map(r => `${r?.hook}|${r?.call}`));
    // A fork's transcript opens with the original's lines, which keep their times, from before this session's first hook.
    const since = rows.find(r => Number.isFinite(r?.at))?.at;
    const own = x => !(x.at < since);
    for (const u of main.uses.filter(own)) {
      checkDeadline();
      if (!u.settled) continue;
      for (const hook of agent.hooksFor(u.tool)) {
        if (main.cancelled.includes(hook)) continue;
        other.push(ran.has(`${hook}|${u.call}`) ? { hook, verdict: 'fired' } : { hook, verdict: 'unfired', tool: u.tool });
      }
    }
    if (agent.originSince && atLeast(version, agent.originSince)) {
      for (const { r } of due.filter(d => d.file === event.transcript || pathKey(d.file) === transcript)) {
        const p = r.prompt?.typed ? main.prompts.find(x => x.hash === r.prompt.hash && own(x)) : null;
        if (p && !p.origin && !p.host) other.push({ hook: 'prompt', verdict: 'origin' });
      }
      if (main.prompts.some(p => p.notice && !p.origin && own(p))) other.push({ hook: 'prompt', verdict: 'notice' });
    }
  }
  return { sends, other, version, next, offset: main?.size ?? cursor.offset ?? 0 };
}

const keyOf = (version, hook, kind) => `${version}|${hook}|${kind}`;

function record(s, sid, { sends, other, version }) {
  const day = today();
  const note = (hook, kind, fields = {}) => {
    const key = keyOf(version, hook, kind);
    const f = s.findings[key] ?? { version, hook, kind, sessions: [], first: day };
    s.findings[key] = { ...f, ...fields, sessions: [...new Set([...f.sessions, sid])].slice(-KEEP_SESSIONS), last: day };
  };
  // Misses from one hook are that hook's; from several, the transcript likely no longer shows hook output at all.
  const blind = sends.length >= 3 && sends.every(x => x.verdict === 'miss') && new Set(sends.map(x => x.hook)).size > 1;
  if (blind) note('all', 'blind', { sent: sends.length });
  for (const x of sends) {
    if (x.verdict === 'arrived') {
      delete s.findings[keyOf(version, x.hook, 'miss')];
      const cut = s.findings[keyOf(version, x.hook, 'cut')];
      if (cut && cut.part === x.part && x.len >= cut.sent) delete s.findings[keyOf(version, x.hook, 'cut')];
    } else if (x.verdict === 'cut') note(x.hook, 'cut', { part: x.part, sent: x.len, got: x.got });
    else if (!blind) note(x.hook, 'miss', { part: x.part, sent: x.len });
  }
  for (const x of other) {
    if (x.verdict === 'fired') delete s.findings[keyOf(version, x.hook, 'unfired')];
    else if (x.verdict === 'unfired') note(x.hook, 'unfired', { tool: x.tool });
    else note(x.hook, x.verdict);
  }
}

// A finding shown at a session start counts as told once that session ends a turn, which proves it ran past its start.
function heard(sid) {
  const shown = s => Object.values(s.findings).filter(f => !f.told && f.shownTo?.includes(sid));
  if (!shown(read()).length) return;
  locked(() => {
    const s = read();
    for (const f of shown(s)) {
      f.told = true;
      delete f.shownTo;
    }
    save(s);
  });
}

// Called as a turn ends. It never answers: Stop's context would continue the turn.
export function checkArrivals(event, agent) {
  if (event.unattended || !event.session) return;
  heard(event.session);
  if (!agent.arrivals || typeof event.transcript !== 'string' || !event.transcript) return;
  const rows = readJsonl(sentFile(event.session, 'runs.jsonl'));
  if (!rows.length) return;
  const cursorFile = sentFile(event.session, 'cursor.json');
  const saved = readJsonSafe(cursorFile);
  const cursor = { judged: Number.isInteger(saved?.judged) ? saved.judged : 0, offset: Number(saved?.offset) || 0 };
  let pass;
  try {
    pass = withBudget(Math.min(BUDGET_MS, remaining() - 2000), () => judge(event, agent, rows, cursor));
  } catch (e) {
    // The next turn's end tries again from the same place.
    if (e?.code === 'EBUDGET') return;
    throw e;
  }
  if (!pass) return;
  if (pass.sends.length || pass.other.length) {
    locked(() => {
      const s = read();
      record(s, event.session, pass);
      save(s);
    });
  }
  writeJson(cursorFile, { judged: pass.next, offset: pass.offset });
}

const ONCE = new Set(['cut', 'blind', 'origin', 'notice']);
const isDue = f => !f.told && Array.isArray(f.sessions) && f.sessions.length >= (ONCE.has(f.kind) ? 1 : 2);

export const arrivalsDue = () => Object.entries(read().findings).filter(([, f]) => isDue(f)).map(([key, f]) => ({ key, ...f }));

const what = f => (f.part === 'deny' ? 'refusal' : 'context');
const lowered = f => (f.part === 'deny' ? (f.hook === 'lookup-call' ? 'delivery.lookupExcerpts' : null) : 'delivery.maxContextChars');
const END = 'tell the user in your first reply.';

export function arrivalLine(f) {
  const n = f.sessions.length;
  switch (f.kind) {
    case 'miss': return `Vault: the transcript shows no ${what(f)} from the ${f.hook} hook in ${n} sessions on version ${f.version} (${f.sent} chars sent, last on ${f.last}); ${END}`;
    case 'cut': {
      const key = lowered(f);
      return `Vault: the transcript shows the ${f.hook} hook's ${what(f)} cut short on version ${f.version}: ${f.got} of ${f.sent} chars arrived (${f.last}). ${key ? `Lowering \`${key}\` in vault.config.json keeps it whole; ` : ''}${END}`;
    }
    case 'unfired': return `Vault: the transcript shows ${f.tool} calls the ${f.hook} hook didn't run for, in ${n} sessions on version ${f.version} (last on ${f.last}); ${END}`;
    case 'origin': return `Vault: the transcript shows typed prompts without the field that marks who wrote them on version ${f.version} (${f.last}), so the vault may take injected text for the user's words; ${END}`;
    case 'notice': return `Vault: the transcript shows background-task notices without the field that marks who wrote them on version ${f.version} (${f.last}), so the vault may take them for the user's words; ${END}`;
    case 'blind': return `Vault: the transcript no longer shows the vault's hook output on version ${f.version} (${f.sent} sends, none found, ${f.last}), so whether hooks reach sessions there is unchecked; ${END}`;
    default: return '';
  }
}

// A session start that showed findings records its session on them, as the canary's failures are.
export function arrivalsShown(sid, keys) {
  if (!sid || !keys.length) return;
  locked(() => {
    const s = read();
    for (const key of keys) {
      const f = s.findings[key];
      if (f && !f.told) f.shownTo = [...(f.shownTo ?? []), sid].slice(-10);
    }
    save(s);
  });
}
