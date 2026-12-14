import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOT, toPosix, leaseCopy, toolsPath, logError } from '../../lib/vault.mjs';
import { entryFor, finish, command, prepareScratch, RUN_USD, TIMEOUT_SECONDS } from '../../lib/canary.mjs';
import { vaultTool } from './adapter.mjs';

// The canary's run: a headless session in a scratch project of the target's domain, loaded with this vault as an inline
// plugin as bench/run.mjs's on arm does, so the run exercises this vault's hooks and nothing the user installed.
const SELF = fileURLToPath(import.meta.url);
const PLUGIN = 'obsidian-vault@inline';
const LOOKUP = 'obsidian-vault:vault-lookup';
// --strict-mcp-config skips a plugin's MCP servers (https://code.claude.com/docs/en/cli-reference, read 2026-12-13), so
// the run is given the vault's server by name, started as the plugin's manifest starts it, which names its tools so.
const SEARCH = 'mcp__vault__search';
// claude --help (2.1.345) lists no flag that bounds turns or output, so the run is stopped at its fourth tool call and its
// answers are capped through Claude Code's environment variable.
const MAX_CALLS = 3;
const MAX_OUTPUT_TOKENS = '4096';
// After a kill, a process the run started may hold its output open; the verdict doesn't wait past this.
const DRAIN_MS = 2000;

export function launch(entry) {
  // Started in the temp folder, as a process's folder on Windows can't be removed or renamed while it runs. The hook's
  // parent is passed on: it leads to the session's own Claude Code, which the claude on PATH may not be.
  const child = spawn(process.execPath, [SELF, '--run', entry.key, String(process.ppid)], { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', e => logError('canary', e));
  child.unref();
}

const prompt = entry => `Call the ${SEARCH} tool once with the words "${entry.keyword}". Then call the Agent tool once, in the foreground, with subagent_type "${LOOKUP}" and the question "What does the vault say about ${entry.keyword}?". Then reply with the page keys their answers name, nothing else.`;

// A process's parent and executable, or null when it can't be read.
function processInfo(pid) {
  try {
    if (process.platform === 'win32') {
      // PowerShell writes in the console's code page unless told otherwise, which mangles a path with characters outside it.
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $x = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($x) { "$($x.ParentProcessId)|$($x.ExecutablePath)" }`], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
      const [parent, exe] = (r.stdout ?? '').trim().split('|');
      return parent ? { parent: Number(parent), exe } : null;
    }
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      return { parent: Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]), exe: fs.readlinkSync(`/proc/${pid}/exe`) };
    }
    const m = (spawnSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 }).stdout ?? '').trim().match(/^(\d+)\s+(.+)$/);
    return m ? { parent: Number(m[1]), exe: m[2] } : null;
  } catch {
    return null;
  }
}

// A native install runs ~/.local/share/claude/versions/<version> (the installer's layout, not seen on a machine here).
// Case-sensitive: the desktop app's own executable is Claude.exe, or Claude.app/Contents/MacOS/Claude.
const isClaude = exe => /^claude(?:\.exe)?$/.test(path.basename(exe)) || /[\\/]claude[\\/]versions[\\/][^\\/]+$/.test(exe);
// The nearest Claude Code binary at or above pid, or null. It stops at the first, since further up may be the desktop app,
// whose executable is also claude.exe and opens a window when run.
export function sessionBinary(pid) {
  for (let i = 0; i < 4 && pid > 1; i++) {
    const p = processInfo(pid);
    if (!p?.exe) return null;
    if (isClaude(p.exe)) return p.exe;
    pid = p.parent;
  }
  return null;
}

// The version `claude --version` prints ("2.1.345 (Claude Code)"), or null.
function versionOf([program, ...lead]) {
  const r = spawnSync(program, [...lead, '--version'], { encoding: 'utf8', windowsHide: true, timeout: 30000, env: childEnv() });
  return (r.stdout ?? '').match(/^(\S+) \(Claude Code\)/m)?.[1] ?? null;
}

// The command to run: the configured one, else the session's own binary, CLAUDE_CODE_EXECPATH or the claude on PATH,
// whichever first reports the session's version. A run on another version gives no verdict on this one, so none is paid for.
function program(entry, pid) {
  const own = command();
  const tried = own.length ? [own] : [...new Set([sessionBinary(pid), process.env.CLAUDE_CODE_EXECPATH, 'claude'].filter(Boolean))].map(p => [p]);
  const seen = [];
  for (const cmd of tried) {
    const version = versionOf(cmd);
    if (version === entry.version) return { cmd };
    seen.push(`${cmd[0]} is ${version ?? 'unreadable'}`);
  }
  return { why: `no Claude Code ${entry.version} to run (${seen.join('; ')}); nothing was spent` };
}

function argv(entry, [program, ...lead]) {
  // --setting-sources leaves the user's ~/.claude/CLAUDE.md loaded (bench/DESIGN.md), so it is excluded by path.
  const settings = JSON.stringify({
    pluginConfigs: { [PLUGIN]: { options: { vault: toPosix(ROOT) } } }, autoMemoryEnabled: false,
    claudeMdExcludes: [toPosix(path.join(os.homedir(), '.claude', 'CLAUDE.md'))],
  });
  const servers = JSON.stringify({ mcpServers: { vault: { command: process.execPath, args: [path.join(ROOT, 'mcp', 'launch.mjs'), ROOT] } } });
  return [program, [
    ...lead, '-p', prompt(entry), '--model', entry.model, '--max-budget-usd', String(RUN_USD),
    '--output-format', 'stream-json', '--verbose', '--include-hook-events', '--permission-mode', 'dontAsk', '--tools', 'Agent', '--allowedTools', 'Agent', SEARCH, '--strict-mcp-config', '--mcp-config', servers,
    '--no-session-persistence', '--setting-sources', 'project,local', '--disable-slash-commands', '--settings', settings, '--plugin-dir', ROOT,
  ]];
}

// The run inherits the ended session's environment, which ties it to that session: the desktop app's channel back to it,
// its ids, and the variable that marks it attended, which would let the run's own session start hear, and use up, a
// failure meant for the user. Auth and provider settings stay.
const HOST = /^(?:CLAUDECODE$|CLAUDE_CODE_(?:SESSION_|MESSAGING_|HOST_|CHILD_|DESKTOP_|ENTRYPOINT$|EXECPATH$|USER_EMAIL$|ACCOUNT_UUID$|ORGANIZATION_UUID$|TERMINAL_MCP_TOOLS$|REPORT_FINDINGS$|EMIT_|STARTER_|STARTUP_|ENABLE_|DISABLE_CRON$|EAGER_FLUSH$)|CLAUDE_(?:PLUGIN_|AGENT_SDK_|PROJECT_DIR$|ENV_FILE$|PID$|EFFORT$|PREVIEW_))/;
export function childEnv(env = process.env) {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !HOST.test(k)));
  return { ...out, CLAUDE_CODE_SESSION_ATTENDED: '0', CLAUDE_CODE_MAX_OUTPUT_TOKENS: MAX_OUTPUT_TOKENS };
}

const parse = out => out.split('\n').flatMap(l => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });
const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(textOf).join('\n') : typeof c?.text === 'string' ? c.text : textOf(c?.content ?? ''));
const contextOf = e => { try { return JSON.parse(e.output).hookSpecificOutput?.additionalContext; } catch { return undefined; } };
const calls = e => (e.type === 'assistant' && !e.parent_tool_use_id && Array.isArray(e.message?.content) ? e.message.content.filter(b => b?.type === 'tool_use') : []);
// A key counts only whole: glim/zorp is not named by glim/zorp-legacy.
const names = (text, key) => new RegExp(`(?<![\\p{L}\\p{N}_/-])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_/-])`, 'u').test(text);

// What the stream shows of the four things the canary checks, as a verdict. A run that never reached the model, was
// refused by the API, or ran out of budget says nothing about the hooks, so it's inconclusive and doesn't name a break.
// usd is the cost the result reports, or the run's cap when it reached the model and reported none.
export function grade({ out, code, err = '', stopped = null, entry, seconds = 0 }) {
  const events = parse(out);
  const result = events.findLast(e => e.type === 'result');
  const init = events.find(e => e.type === 'system' && e.subtype === 'init');
  const reached = Boolean(init) || events.some(e => e.type === 'assistant');
  const cost = result?.total_cost_usd;
  const usd = typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : reached ? RUN_USD : 0;
  const unsure = why => ({ status: 'inconclusive', usd, seconds, problems: [why], stream: out });
  if (stopped) return unsure(stopped);
  if (!result) return unsure(`claude exited ${code} with no result: ${(err || out).slice(-200).replace(/\s+/g, ' ')}`);
  const spoke = events.filter(e => e.type === 'assistant' && e.message?.model !== '<synthetic>');
  if (!init || !spoke.length || result.is_error) return unsure(`the session never reached the model: ${String(result.result ?? err).slice(0, 200)}`);
  if (result.subtype === 'error_max_budget_usd') return unsure('the run hit its budget before it finished');
  if (init.claude_code_version && init.claude_code_version !== entry.version) return unsure(`the run used version ${init.claude_code_version}, not ${entry.version}`);

  const answers = (hook, test) => events.filter(e => e.type === 'system' && e.subtype === 'hook_response' && e.hook_event === hook && test(e));
  const problems = [];
  const failed = events.filter(e => e.type === 'system' && e.subtype === 'hook_response' && e.exit_code);
  for (const e of failed) problems.push(`the ${e.hook_event} hook exited ${e.exit_code}: ${String(e.stderr || e.output).slice(0, 150)}`);
  const started = answers('SessionStart', e => contextOf(e));
  if (!started.length) problems.push('the session-start hook gave the session no context');
  else if (!started.some(e => contextOf(e).includes(toPosix(ROOT)))) problems.push(`the session-start context doesn't name this vault (${toPosix(ROOT)})`);
  if (!answers('UserPromptSubmit', e => names(String(contextOf(e) ?? ''), entry.page)).length) problems.push(`the prompt hook gave no pointer to ${entry.page}`);
  // Only the tools' own answers count: the model's reply has the prompt's pointer in context, and the subagent's prompt
  // is the model's words.
  const made = events.flatMap(calls);
  const results = ids => events.filter(e => e.type === 'user' && !e.parent_tool_use_id && Array.isArray(e.message?.content))
    .flatMap(e => e.message.content.filter(b => b?.type === 'tool_result' && ids.has(b.tool_use_id)));
  const asked = new Set(made.filter(b => ['Agent', 'Task'].includes(b.name)).map(b => b.id));
  const replies = results(asked).map(b => textOf(b.content));
  if (!asked.size) problems.push('the session never asked the lookup agent');
  else if (!replies.some(t => names(t, entry.page))) problems.push(`the lookup's answer didn't name ${entry.page}`);
  const searched = new Set(made.filter(b => vaultTool(b.name) === 'search').map(b => b.id));
  const found = results(searched);
  const said = b => textOf(b.content).slice(0, 150).replace(/\s+/g, ' ');
  if (!searched.size) {
    const offered = !Array.isArray(init.tools) || init.tools.some(n => vaultTool(n) === 'search');
    problems.push(offered ? "the session never called the vault's search tool" : `the vault's search tool wasn't among the run's tools (${JSON.stringify(init.mcp_servers ?? null).slice(0, 150)})`);
  } else if (!found.some(b => !b.is_error && names(textOf(b.content), entry.page))) {
    const bad = found.find(b => b.is_error);
    problems.push(bad ? `the vault's search tool refused or failed: ${said(bad)}` : `the search tool's answer didn't name ${entry.page}`);
  }
  return { status: problems.length ? 'failed' : 'passed', usd, seconds, problems, stream: out };
}

async function run(key, pid) {
  const entry = entryFor(key);
  if (!entry || entry.status !== 'running') return;
  leaseCopy(toolsPath());
  const began = Date.now();
  let verdict, spawned = false;
  try {
    prepareScratch(entry);
    const found = program(entry, Number(pid));
    if (found.why) throw new Error(found.why);
    const [cmd, args] = argv(entry, found.cmd);
    verdict = await new Promise(resolve => {
      let out = '', err = '', stopped = null, line = '', made = 0, ended = false;
      spawned = true;
      const child = spawn(cmd, args, { cwd: entry.scratch, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const stop = why => {
        if (stopped) return;
        stopped = why;
        child.kill();
      };
      const timer = setTimeout(() => stop(`the run was still going after ${TIMEOUT_SECONDS} s`), TIMEOUT_SECONDS * 1000);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', d => {
        out += d;
        const lines = (line + d).split('\n');
        line = lines.pop();
        for (const l of lines) {
          try { made += calls(JSON.parse(l)).length; } catch {}
        }
        if (made > MAX_CALLS) stop(`the run made more than ${MAX_CALLS} tool calls`);
      });
      child.stderr.on('data', d => { err += d; });
      const done = (code, spawnError) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        resolve(spawnError ? { status: 'inconclusive', usd: 0, seconds: 0, problems: [`claude didn't start: ${spawnError.message}`] }
          : grade({ out, code, err, stopped, entry, seconds: Math.round((Date.now() - began) / 100) / 10 }));
      };
      child.on('error', e => done(null, e));
      child.on('close', code => done(code));
      child.on('exit', code => setTimeout(() => done(code), DRAIN_MS).unref());
    });
  } catch (e) {
    const missing = !spawned && e.message.startsWith('no Claude Code ');
    if (!missing) logError('canary', e);
    // Before the run starts nothing has been spent, so nothing is booked.
    verdict = { status: 'inconclusive', ...(spawned ? {} : { usd: 0 }), seconds: 0, problems: [missing ? e.message : `the canary failed: ${e.message}`] };
  }
  // Windows refuses the state file's rename while a reader holds it (seen in this file's tests: EPERM past writeText's own
  // retries). This process has no hook's deadline, and a verdict lost here would be reported only as a run that never did.
  for (let i = 0; ; i++) {
    try {
      finish(entry, verdict);
      break;
    } catch (e) {
      if (i >= 20) {
        logError('canary', e);
        break;
      }
      await new Promise(r => setTimeout(r, 500));
    }
  }
  // A process the killed run left holding its output open would keep this one alive.
  process.exit(0);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === pathToFileURL(SELF).href && process.argv[2] === '--run') await run(process.argv[3], process.argv[4]);
