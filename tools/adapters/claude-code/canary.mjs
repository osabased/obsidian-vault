import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOT, toPosix, leaseCopy, toolsPath, logError } from '../../lib/vault.mjs';
import { entryFor, finish, options, prepareScratch } from '../../lib/canary.mjs';

// The canary's run: a headless session in a scratch project of the target's domain, loaded with this vault as an inline
// plugin as bench/run.mjs's on arm does, so the run exercises this vault's hooks and nothing the user installed.
const SELF = fileURLToPath(import.meta.url);
const PLUGIN = 'obsidian-vault@inline';
const LOOKUP = 'obsidian-vault:vault-lookup';

export function launch(entry) {
  const child = spawn(process.execPath, [SELF, '--run', entry.key], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', e => logError('canary', e));
  child.unref();
}

const prompt = entry => `Call the Agent tool once, in the foreground, with subagent_type "${LOOKUP}" and the question "What does the vault say about ${entry.keyword}?". Then reply with the page keys its answer names, nothing else.`;

function argv(entry, run) {
  const [program, ...lead] = run.command.length ? run.command : [process.env.CLAUDE_CODE_EXECPATH || 'claude'];
  const settings = JSON.stringify({ pluginConfigs: { [PLUGIN]: { options: { vault: toPosix(ROOT) } } }, autoMemoryEnabled: false });
  return [program, [
    ...lead, '-p', prompt(entry), '--model', entry.model, '--max-budget-usd', String(run.runUsd),
    '--output-format', 'stream-json', '--verbose', '--include-hook-events', '--permission-mode', 'dontAsk', '--tools', 'Agent', '--allowedTools', 'Agent', '--strict-mcp-config',
    '--no-session-persistence', '--setting-sources', 'project,local', '--disable-slash-commands', '--settings', settings, '--plugin-dir', ROOT,
  ]];
}

const parse = out => out.split('\n').flatMap(l => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });
const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(textOf).join('\n') : typeof c?.text === 'string' ? c.text : textOf(c?.content ?? ''));
const contextOf = e => { try { return JSON.parse(e.output).hookSpecificOutput?.additionalContext; } catch { return undefined; } };

// What the stream shows of the three things the canary checks, as a verdict. A run that never reached the model, or ran
// out of budget, says nothing about the hooks, so it's inconclusive and doesn't name a break.
export function grade({ out, code, err = '', timedOut = false, entry, seconds = 0 }) {
  const events = parse(out);
  const result = events.findLast(e => e.type === 'result');
  const init = events.find(e => e.type === 'system' && e.subtype === 'init');
  const usd = Number(result?.total_cost_usd) || 0;
  const unsure = why => ({ status: 'inconclusive', usd, seconds, problems: [why], stream: out });
  if (timedOut) return unsure(`the run was still going after ${options().timeoutSeconds} s`);
  if (!result) return unsure(`claude exited ${code} with no result: ${(err || out).slice(-200).replace(/\s+/g, ' ')}`);
  if (!init || !events.some(e => e.type === 'assistant')) return unsure(`the session never reached the model: ${String(result.result ?? err).slice(0, 200)}`);
  if (result.subtype === 'error_max_budget_usd') return unsure('the run hit its budget before it finished');
  if (init.claude_code_version && init.claude_code_version !== entry.version) return unsure(`the run used version ${init.claude_code_version}, not ${entry.version}`);

  const answers = (hook, test) => events.filter(e => e.type === 'system' && e.subtype === 'hook_response' && e.hook_event === hook && test(e));
  const problems = [];
  const failed = events.filter(e => e.type === 'system' && e.subtype === 'hook_response' && e.exit_code);
  for (const e of failed) problems.push(`the ${e.hook_event} hook exited ${e.exit_code}: ${String(e.stderr || e.output).slice(0, 150)}`);
  const started = answers('SessionStart', e => contextOf(e));
  if (!started.length) problems.push('the session-start hook gave the session no context');
  else if (!started.some(e => contextOf(e).includes(toPosix(ROOT)))) problems.push(`the session-start context doesn't name this vault (${toPosix(ROOT)})`);
  if (!answers('UserPromptSubmit', e => String(contextOf(e) ?? '').includes(entry.page)).length) problems.push(`the prompt hook gave no pointer to ${entry.page}`);
  // The model's own reply doesn't count: the prompt's pointer has put the key in its context already.
  const asked = events.some(e => e.type === 'assistant' && e.message?.content?.some?.(b => b?.type === 'tool_use' && ['Agent', 'Task'].includes(b.name)));
  const replies = events.filter(e => e.type === 'user').map(e => textOf(e.message?.content));
  if (!asked) problems.push('the session never asked the lookup agent');
  else if (!replies.some(t => t.includes(entry.page))) problems.push(`the lookup's answer didn't name ${entry.page}`);
  return { status: problems.length ? 'failed' : 'passed', usd, seconds, problems, stream: out };
}

async function run(key) {
  const entry = entryFor(key);
  if (!entry || entry.status !== 'running') return;
  leaseCopy(toolsPath());
  const run = options();
  const began = Date.now();
  let verdict;
  try {
    prepareScratch(entry);
    const [program, args] = argv(entry, run);
    verdict = await new Promise(resolve => {
      let out = '', err = '', timedOut = false;
      const child = spawn(program, args, { cwd: entry.scratch, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, run.timeoutSeconds * 1000);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', d => { out += d; });
      child.stderr.on('data', d => { err += d; });
      const done = (code, spawnError) => {
        clearTimeout(timer);
        resolve(spawnError ? { status: 'inconclusive', usd: 0, seconds: 0, problems: [`claude didn't start: ${spawnError.message}`] }
          : grade({ out, code, err, timedOut, entry, seconds: Math.round((Date.now() - began) / 100) / 10 }));
      };
      child.on('error', e => done(null, e));
      child.on('close', code => done(code));
    });
  } catch (e) {
    logError('canary', e);
    verdict = { status: 'inconclusive', usd: 0, seconds: 0, problems: [`the canary failed: ${e.message}`] };
  }
  finish(key, verdict);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === pathToFileURL(SELF).href && process.argv[2] === '--run') await run(process.argv[3]);
