// The bench's one path to `claude -p`: how a call is isolated from the operator's setup, how its cost is bounded and
// reserved from a budget before it starts, and what it is charged. bench/run.mjs and bench/at-work.mjs both call
// claude() here; bench/recheck.mjs calls it through run.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { readTurn, readJsonLines } from './turn.mjs';
import { stripTldr } from '../tools/lib/tldr.mjs';
import { markHash } from '../tools/lib/digest.mjs';

// --setting-sources leaves the user's ~/.claude/CLAUDE.md loaded (a probe without the excludes quoted its first heading,
// 2026-12-09), so it is excluded by path, and auto memory is off; both through --settings, which every arm then shares.
export const isolate = (extra = {}) => ['--setting-sources', 'project,local', '--disable-slash-commands', '--settings', JSON.stringify({
  claudeMdExcludes: [path.join(os.homedir(), '.claude', 'CLAUDE.md').replaceAll('\\', '/')], autoMemoryEnabled: false, ...extra,
})];

// The page as sessions read it, its TL;DR block (which the build rewrites) taken out, and the hash a mark stores of it.
export const pageText = body => stripTldr(body).body.replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
export const pageHash = body => markHash(pageText(body));
// The longest page text the bench tests whole: recheck.mjs refuses a longer page for --pages and at-work.mjs refuses it,
// so no check ever passes a page on a part of it.
export const PAGE_MAX = 12000;

// Dollars a token. Fitted to the modelUsage costUSD of the five claude-opus-5-5 work runs of the at-work pilot
// (2026-12-13), which they match to the cent: output $20, cache write $8, cache read $0.20 a million. Uncached input is
// priced as a cache write. Each is a quarter higher here, so a bound still holds on a model up to that much pricier.
export const PRICE = { output: 25e-6, write: 10e-6, read: 0.25e-6 };

// The first model whose result-reported cost is above its tokens at PRICE, as a sentence naming the one edit that fixes it,
// or null. A web search a model ran is billed per request beside its tokens, a cent each, so it is not counted against PRICE.
export function underpriced(modelUsage) {
  for (const [name, m] of Object.entries(modelUsage && typeof modelUsage === 'object' ? modelUsage : {})) {
    if (typeof m?.costUSD !== 'number' || !Number.isFinite(m.costUSD)) continue;
    const priced = (m.outputTokens ?? 0) * PRICE.output + ((m.inputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0)) * PRICE.write
      + (m.cacheReadInputTokens ?? 0) * PRICE.read + (m.webSearchRequests ?? 0) * 0.01;
    if (m.costUSD > priced + 1e-9) return `PRICE in bench/call.mjs is below ${name}'s price: it reported $${m.costUSD.toFixed(4)} for tokens PRICE puts at $${priced.toFixed(4)}, so bound() no longer holds; raise PRICE to ${name}'s rates`;
  }
  return null;
}

// What a stream's model requests cost, read from their usage. claude prints a request's usage once per content block,
// so a request is counted once by its message id.
export function streamCost(out) {
  const seen = new Set();
  let cost = 0;
  for (const e of readJsonLines(out)) {
    const u = e?.type === 'assistant' ? e.message?.usage : null;
    if (!u) continue;
    const id = e.message.id;
    if (id) { if (seen.has(id)) continue; seen.add(id); }
    cost += (u.output_tokens ?? 0) * PRICE.output + ((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)) * PRICE.write + (u.cache_read_input_tokens ?? 0) * PRICE.read;
  }
  return cost;
}

// A call bounded to cost at most `reserve`. claude checks --max-budget-usd only between requests, and one request once
// ran to 62,152 output tokens, so half the reserve is --max-budget-usd and the other half covers the one request that
// may run past it: `input` dollars for its prompt, the rest for its output through CLAUDE_CODE_MAX_OUTPUT_TOKENS. A call
// past `seconds` is killed.
export const bound = ({ reserve, input, seconds }) => ({ reserve, outputTokens: Math.floor((reserve / 2 - input) / PRICE.output), seconds });

// What a budget has paid and holds for the calls running. Each call's reservation is written to its ledger before the
// call starts and its cost when it ends, so a run killed mid-call leaves the reservation counted. `base` is what was
// spent before, counted against the same budget.
export class Purse {
  constructor(budget, base = 0) { Object.assign(this, { budget, base, spent: 0, reserved: 0 }); }
  get total() { return this.base + this.spent + this.reserved; }
  halt = null;
  fits(reserve) { return this.base + this.spent + this.reserved + reserve <= this.budget + 1e-9; }
}

// A ledger's spend by what each call was: its cost once it ended, its reservation while it hasn't, since a call still
// running, or killed with its run, may have spent up to that.
export function ledgerSpend(file) {
  const calls = new Map();
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  for (const row of readJsonLines(text)) calls.set(row.call, { ...calls.get(row.call), ...row });
  const by = {};
  for (const c of calls.values()) by[c.what] = (by[c.what] ?? 0) + (Number(c.cost ?? c.reserve) || 0);
  return by;
}

// Windows leaves a killed process's children running, and claude's are the ones that spend.
export function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill('SIGKILL');
}

// One `claude -p` call in a fresh temp folder holding `files`. VAULT_BENCH_CLAUDE names a node script that stands in for
// claude, which the tests use so they spend nothing. With a bound and a purse, the call starts only if its reserve fits
// and is charged to `ledger` under `what`. `inspect(dir, stream)` reads the folder before it is removed. Resolves to
// { status, cost, stream, turn, text, seconds, why, inspected }: status 'ok', 'over' (not started), 'refused' (no model
// ran, as at an account's usage limit), 'underpriced' (not started: an earlier call on its purse showed PRICE is below a
// model's price, which `why` names) or 'error'.
export function claude(prompt, { model, args = [], bound: b, purse, ledger, what, env = {}, files = {}, inspect }) {
  const reserve = b?.reserve ?? 0;
  if (purse?.halt) return Promise.resolve({ status: 'underpriced', cost: 0, why: purse.halt });
  if (purse && b && !purse.fits(reserve)) return Promise.resolve({ status: 'over', cost: 0 });
  const id = crypto.randomUUID();
  const record = row => ledger && fs.appendFileSync(ledger, `${JSON.stringify({ call: id, what, ...row })}\n`);
  if (purse) purse.reserved += reserve;
  if (ledger) fs.mkdirSync(path.dirname(ledger), { recursive: true });
  record({ reserve });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-bench-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  const argv = ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, ...(b ? ['--max-budget-usd', String(b.reserve / 2)] : []), ...args];
  const fake = process.env.VAULT_BENCH_CLAUDE;
  // Wall time: a background lookup's reply starts a second turn, and the last result's duration_ms is that turn's alone.
  const began = Date.now();
  return new Promise(resolve => {
    const limit = b ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(b.outputTokens) } : {};
    const child = spawn(fake ? process.execPath : 'claude', fake ? [fake, ...argv] : argv, { cwd: dir, env: { ...process.env, ...env, ...limit }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '';
    let killed = false;
    const timer = b?.seconds && setTimeout(() => { killed = true; killTree(child); }, b.seconds * 1000);
    // Decoded as a stream, so a character split across two chunks stays whole.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    let settled = false;
    const end = (cost, rest) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let inspected;
      try { inspected = inspect?.(dir, out); } catch {}
      // A process claude left running can still hold the folder, which then stays in the temp folder.
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      if (purse) { purse.reserved -= reserve; purse.spent += cost; }
      record({ cost });
      resolve({ cost, stream: out, seconds: (Date.now() - began) / 1000, inspected, ...rest });
    };
    child.on('error', e => end(Math.max(reserve, streamCost(out)), { status: 'error', why: e.message }));
    // A claude that exits before it reads the prompt breaks the pipe; its close event still reports the call.
    child.stdin.on('error', () => {});
    child.on('close', code => {
      // A killed call, or one that ends with no result, may have spent its whole reserve, or more as far as its stream
      // shows; so may one whose result names no cost.
      const worst = Math.max(reserve, streamCost(out));
      if (killed) return end(worst, { status: 'error', why: `claude ran past ${b.seconds}s and was killed` });
      const r = readTurn(out);
      if (!r) return end(worst, { status: 'error', why: `claude exited ${code}: ${(err || out).slice(-300)}` });
      const priced = typeof r.total_cost_usd === 'number' && Number.isFinite(r.total_cost_usd);
      if (!priced && r.tokens === null) return end(worst, { status: 'error', turn: r, text: r.text, why: 'claude\'s result names no cost and no token counts' });
      const cost = priced ? r.total_cost_usd : worst;
      if (purse) purse.halt ??= underpriced(r.modelUsage);
      // At an account's usage limit claude -p reports success at no cost and no tokens, with the limit notice as its
      // reply (2026-12-13); saved as an answer it would be reused on every rerun.
      if (priced && r.total_cost_usd === 0 && !r.tokens) return end(0, { status: 'refused', turn: r, text: r.text, why: `claude ran no model, likely a usage limit, and replied: ${String(r.text).trim().slice(0, 200)}` });
      if (r.is_error || (r.subtype && r.subtype !== 'success')) {
        const why = Array.isArray(r.errors) && r.errors.length ? r.errors.join('; ') : String(r.result ?? '');
        return end(cost, { status: 'error', turn: r, text: r.text, why: `claude reported an error (${r.subtype ?? 'no subtype'}): ${why.slice(0, 300)}` });
      }
      end(cost, { status: 'ok', turn: r, text: r.text, unpriced: !priced });
    });
    child.stdin.end(prompt);
  });
}
