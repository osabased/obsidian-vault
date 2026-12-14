// Free replay of real typed prompts through the session-start and prompt hooks of a tools tree, on a copy of the vault,
// from a Roblox project folder (a default.project.json puts it in roblox-dev and game-design). Each prompt gets a fresh
// session, so no earlier prompt's markers hide a page.
// usage: node .claude/evals/reach/replay.mjs <prompts.json> <vault> [--tools <dir>=this tree's tools] [--repeat <n>=3]
// prompts.json: [{ text, onTopic, expect }], expect a regex over the wiki path a pointer must name to hold what the prompt
// needed. Prompts hold transcript text, so keep that file out of git.
// Prints, for on-topic prompts, how many got the nudge, any pointer, and a pointer matching expect; for off-topic ones,
// how many got pointers (false positives) and the nudge; and the prompt hook's median time over --repeat runs of each
// on-topic prompt and 20 off-topic ones. Writes every context to result.json in the copy's folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const tree = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const [promptsFile, vault] = process.argv.slice(2);
if (!promptsFile || !vault || vault.startsWith('--')) { console.error('usage: node replay.mjs <prompts.json> <vault> [--tools <dir>] [--repeat <n>]'); process.exit(2); }
const tools = path.resolve(arg('--tools', path.join(tree, 'tools')));
const repeat = Number(arg('--repeat', 3));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-replay-'));

const SKIP = new Set(['tools', '.git', '.live', '.state', 'raw', 'derived', 'catalog', 'docs', 'bench', 'test', '.claude', 'node_modules']);
const root = path.join(work, 'vault');
// Pages written less than about a minute before are left out (.claude/improve/stable/README.md), so a copy keeps mtimes.
for (const e of fs.readdirSync(vault)) if (!SKIP.has(e)) fs.cpSync(path.join(vault, e), path.join(root, e), { recursive: true, preserveTimestamps: true });
fs.cpSync(tools, path.join(root, 'tools'), { recursive: true, preserveTimestamps: true });
const proj = path.join(work, 'proj');
fs.mkdirSync(proj);
fs.writeFileSync(path.join(proj, 'default.project.json'), '{}');

let n = 0;
const env = { ...process.env, CLAUDE_PLUGIN_ROOT: root, VAULT_HOOK_TIMEOUT: '120' };
const hooks = path.join(root, 'tools/adapters/claude-code/hooks');
const call = (file, input) => {
  const p = run(process.execPath, [path.join(hooks, file)], { env, encoding: 'utf8', maxBuffer: 1 << 24 });
  p.child.stdin.end(JSON.stringify(input));
  return p;
};
async function hook(said) {
  const sid = `reach-replay-${process.pid}-${n++}`;
  await call('session-start.mjs', { session_id: sid, cwd: proj, source: 'startup', hook_event_name: 'SessionStart' });
  const t = process.hrtime.bigint();
  const { stdout } = await call('prompt.mjs', { session_id: sid, cwd: proj, prompt: said, hook_event_name: 'UserPromptSubmit' });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  const ctx = stdout.trim() ? JSON.parse(stdout).hookSpecificOutput?.additionalContext ?? '' : '';
  return { ctx: ctx.split(root.replace(/\\/g, '/')).join('<root>').split(root).join('<root>'), ms };
}
async function pool(items, f, width) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => { while (next < items.length) { const i = next++; out[i] = await f(items[i]); } }));
  return out;
}
// Headings the hooks print (tools/lib/rules.mjs lookupNudge, tools/lib/handlers/prompt.mjs): a reworded one reads as 0.
const NUDGE = 'Vault: if this request touches';
const POINTERS = 'Vault pages on this request';
const EXCERPTS = 'Vault excerpts for this request';
const pointed = ctx => ctx.includes(POINTERS) ? [...ctx.matchAll(/wiki\/[\w/.-]+\.md/g)].map(m => m[0]) : [];

const seen = new Set();
const items = JSON.parse(fs.readFileSync(promptsFile, 'utf8')).filter(x => { const k = x.text.trim(); if (seen.has(k)) return false; seen.add(k); return true; });
await hook('warm up the note cache');
const res = await pool(items, async x => ({ ...x, ...(await hook(x.text)) }), 4);

fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify(res, null, 1));
console.log('contexts in', path.join(work, 'result.json'));

const on = res.filter(r => r.onTopic);
const off = res.filter(r => !r.onTopic);
const hit = r => r.expect && pointed(r.ctx).some(p => new RegExp(r.expect).test(p));
const c = (rows, f) => rows.filter(f).length;
console.log(`on-topic (${on.length}): nudged ${c(on, r => r.ctx.includes(NUDGE))}, any pointer ${c(on, r => pointed(r.ctx).length)}, needed page pointed ${c(on, hit)}, excerpts ${c(on, r => r.ctx.includes(EXCERPTS))}`);
for (const r of on) console.log(`  ${hit(r) ? 'HIT ' : 'miss'} ${r.ctx.includes(NUDGE) ? 'nudge' : '     '} ${pointed(r.ctx).map(p => p.replace(/^wiki\//, '')).join(' ') || '-'}`);
console.log(`off-topic (${off.length}): with pointers ${c(off, r => pointed(r.ctx).length)} (${off.reduce((a, r) => a + pointed(r.ctx).length, 0)} pointers), nudged ${c(off, r => r.ctx.includes(NUDGE))}`);

// Timing runs one prompt at a time, so the hooks don't share the CPU.
const timed = [...on, ...off.slice(0, 20)];
const times = [];
for (let i = 0; i < repeat; i++) for (const r of timed) times.push((await hook(r.text)).ms);
times.sort((a, b) => a - b);
console.log(`prompt hook: median ${times[times.length >> 1].toFixed(0)} ms over ${times.length} runs`);
