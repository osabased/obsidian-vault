import path from 'node:path';
import { lf, plainText, readJsonSafe } from '../../lib/vault.mjs';

export { typedMessages, transcriptCheck, newestTranscript, sessionFacts } from './transcript.mjs';
import { sessionModel, subagentFile, arrivals as readArrivals } from './transcript.mjs';
// Loaded when a run is due, so no other hook pays for spawning code.
export const launchCanary = async entry => (await import('./canary.mjs')).launch(entry);
export const launchRadar = async () => (await import('./radar.mjs')).launch();

export const name = 'claude-code';

// lookupAgent: the name the main session calls the plugin's agents/vault-lookup.md by.
export const capabilities = { start: true, prompt: true, deny: true, stopContext: true, subagentStart: true, typedText: true, lookupAgent: 'obsidian-vault:vault-lookup' };

export const sessionVar = 'CLAUDE_CODE_SESSION_ID';

// Session ids are random UUIDs, so their start tells sessions apart.
export const shortName = sid => sid.slice(0, 8);

export const disabled = env => env.CLAUDE_CODE_SAFE_MODE === '1';

export const fileTools = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
// The PreToolUse matcher the edit hook ships with. It names no user's tools: a tool in editTools is an MCP tool. Claude
// Code tests a matcher with characters other than letters, digits, _ and | as an unanchored regex, so it anchors itself.
export const matcher = '^(?:Edit|Write|MultiEdit|NotebookEdit|AskUserQuestion|mcp__.*)$';
const SENT = new RegExp(matcher);
export const sends = tool => SENT.test(tool);

const toolFile = (tool, ti) => (tool === 'NotebookEdit' ? ti.notebook_path : ti.file_path);

// Claude Code asks the user at its own permission prompt before it runs a marked tool, so the user's allowing is the
// consent. The marker is sent from markerSince on, and call gives the id the PreToolUse hook sees as tool_use_id.
export const consent = 'prompt';
export const mcp = {
  client: 'claude-code', minVersion: '2.1.295', markerSince: '2.1.246',
  marker: { 'anthropic/requiresUserInteraction': true },
  // Loads a tool with the session instead of behind ToolSearch: https://code.claude.com/docs/en/mcp
  upfront: { 'anthropic/alwaysLoad': true },
  call: meta => meta?.['claudecode/toolUseId'] ?? null, thread: () => null,
};
// A plugin's server is named mcp__plugin_<plugin>_<server>, and one added with claude mcp add mcp__<server>.
export const vaultMatcher = '^mcp__(?:plugin_obsidian-vault_vault|vault)__[a-z]+$';
// The tool that starts a subagent was Task before Claude Code renamed it Agent.
export const lookupMatcher = '^(?:Agent|Task)$';
export const readMatcher = '^Read$';
export const vaultTool = name => /^mcp__(?:plugin_obsidian-vault_vault|vault)__([a-z]+)$/.exec(name)?.[1] ?? null;

export const identifiers = [
  'CLAUDE_CODE_', 'CLAUDE_PLUGIN_', 'hookSpecificOutput', 'systemMessage', 'permissionDecision', 'additionalContext', 'AskUserQuestion', 'MultiEdit', 'NotebookEdit',
  'toolUseResult', 'isCompactSummary', 'isMeta', 'queued_command', 'system-reminder', 'task-notification', 'cross-session-message', 'local-command-', 'stop_hook_active',
  'session_id', 'agent_id', 'tool_name', 'transcript_path', 'file_path', 'notebook_path', 'old_string', 'new_string', 'new_source', 'Claude Code',
  'tool_use_id', 'claudecode/', 'anthropic/requiresUserInteraction', 'mcp__plugin_', 'mcp_server',
];

const foldQuotes = s => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

function matchIn(text, from) {
  if (text.includes(from)) return from;
  const i = foldQuotes(text).indexOf(foldQuotes(from));
  if (i >= 0) return text.slice(i, i + from.length);
  const decoded = from.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return decoded !== from && text.includes(decoded) ? decoded : null;
}

// Edit matches as Claude Code does: line endings and curly quotes don't count, a character old_string spells as an
// escape such as \u00e9 matches itself, and an empty old_string writes a file that is missing or blank. An old_string
// found more than once without replace_all fails, so that edit is left for the tool to refuse.
function replaced(text, e) {
  if (!e.old_string) return text.trim() ? null : lf(e.new_string);
  const from = matchIn(text, lf(e.old_string));
  if (from === null) return null;
  const parts = text.split(from);
  return parts.length > 2 && !e.replace_all ? null : parts.join(lf(e.new_string));
}

function textAfter(tool, ti, before) {
  if (tool === 'Write') return plainText(ti.content);
  const edits = tool === 'MultiEdit' ? ti.edits ?? [] : tool === 'Edit' ? [ti] : null;
  return edits && edits.reduce((text, e) => (text === null ? null : replaced(text, e)), before);
}

function newText(tool, ti) {
  if (tool === 'Write') return String(ti.content ?? '');
  if (tool === 'MultiEdit') return (ti.edits ?? []).map(e => e.new_string ?? '').join('\n');
  if (tool === 'NotebookEdit') return String(ti.new_source ?? '');
  return String(ti.new_string ?? '');
}

// A file tool call with no path has nothing to gate, so it gives no event. Neither does a call of the vault's own tool,
// which no rule governs and the vault-call hook records.
function preTool(input, base) {
  const tool = input.tool_name;
  const ti = input.tool_input ?? {};
  if (vaultTool(tool)) return [];
  if (!fileTools.includes(tool)) return [{ ...base, tool, args: input.tool_input, added: newText(tool, ti) }];
  const file = toolFile(tool, ti);
  if (!file) return [];
  return [{ ...base, tool, args: input.tool_input, target: { namespace: 'file', path: file }, added: newText(tool, ti), after: before => textAfter(tool, ti, before) }];
}

// Claude Code submits a background task's notification and another session's message as prompts too, and the hook's
// payload doesn't say who wrote a prompt. Each of those starts with its own marker, which no typed prompt in this
// machine's transcripts did.
const NOT_TYPED = /^(?:<task-notification>|Another Claude session sent a message:\r?\n<(?:cross-session-message|agent-message)[\s>])/;
export const typedPrompt = text => !NOT_TYPED.test(String(text ?? ''));

// The session's model id, or null when neither the payload nor the transcript names it. A function, as the transcript is
// read only when a page needs it. The prompt and session-start payloads carried no model on claude 2.1.296 (2026-12-13),
// so the payload's is taken only if a later version sends one.
const modelOf = input => () => (typeof input.model === 'string' && input.model ? input.model : sessionModel(input.transcript_path, input.agent_id));

export function events(hook, input) {
  const unattended = process.env.CLAUDE_CODE_SESSION_ATTENDED === '0';
  const base = { session: input.session_id, agent: input.agent_id, cwd: input.cwd };
  switch (hook) {
    case 'session-start': return [{ session: base.session, cwd: base.cwd, transcript: input.transcript_path, reason: input.source === 'startup' ? 'new' : input.source, unattended }];
    case 'prompt': return [{ ...base, transcript: input.transcript_path, text: input.prompt, typed: typedPrompt(input.prompt), model: modelOf(input) }];
    case 'edit': return preTool(input, { ...base, model: modelOf(input) });
    case 'vault-call': {
      const tool = vaultTool(input.tool_name);
      return tool ? [{ session: base.session, subagent: base.agent ?? null, cwd: base.cwd, transcript: input.transcript_path, tool, call: input.tool_use_id, args: input.tool_input }] : [];
    }
    case 'subagent-start': return [{ ...base, agentType: input.agent_type }];
    case 'lookup-call': {
      const t = input.tool_input ?? {};
      const lookup = capabilities.lookupAgent;
      return [lookup, lookup.split(':').at(-1)].includes(t.subagent_type) && typeof t.prompt === 'string' ? [{ ...base, questions: t.prompt, args: t }] : [];
    }
    case 'read-call': {
      const file = input.tool_input?.file_path;
      return typeof file === 'string' && file ? [{ ...base, path: file }] : [];
    }
    case 'stop': return [{ ...base, model: input.model, transcript: input.transcript_path, unattended }];
    default: throw new Error(`no hook ${hook}`);
  }
}

const EVENT_NAMES = { 'session-start': 'SessionStart', prompt: 'UserPromptSubmit', edit: 'PreToolUse', 'vault-call': 'PreToolUse', stop: 'Stop', 'subagent-start': 'SubagentStart', 'lookup-call': 'PreToolUse', 'read-call': 'PreToolUse' };

// Stop's additionalContext continues the turn. The gate markers alone keep it to one continuation per file, so
// stop_hook_active is not consulted: a file a continuation writes still gets its rules, and Claude Code ends the turn
// after CLAUDE_CODE_STOP_HOOK_BLOCK_CAP continuations in a row (default 8; https://code.claude.com/docs/en/env-vars, read
// 2026-12-13) whatever the hook says. No objection gives no output, since a PreToolUse allow would
// skip the permission prompt the user's mode shows.
export function output(hook, results) {
  const denies = results.flatMap(r => (r?.deny ? [r.deny] : []));
  if (denies.length) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: denies.join('\n\n') } };
  // updatedInput replaces the whole input, and with no decision auto mode can deny the changed call
  // (https://code.claude.com/docs/en/hooks, read 2026-12-08). Only the lookup agent's call gets one, which asks no permission.
  const update = results.find(r => r?.update)?.update;
  if (update) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: update } };
  const context = results.flatMap(r => (r?.context ? [r.context] : []));
  // A notice is for the user, who sees systemMessage; the agent doesn't.
  const notice = results.flatMap(r => (r?.notice ? [r.notice] : []));
  if (!context.length && !notice.length) return null;
  return {
    ...(notice.length && { systemMessage: notice.join('\n') }),
    ...(context.length && { hookSpecificOutput: { hookEventName: EVENT_NAMES[hook], additionalContext: context.join('\n\n') } }),
  };
}

// A SessionStart context row doesn't say which start wrote it, and this machine's 400 newest transcripts held 393 such
// rows for 377 startups and 62 compactions, resumes and forks (2026-12-13), so only a startup's send is checked. None of
// the 1,500 newest held a Stop context, so where one lands is unknown and a Stop send isn't checked.
export function trace(hook, input) {
  const transcript = typeof input?.transcript_path === 'string' && input.transcript_path ? input.transcript_path : null;
  const agent = typeof input?.agent_id === 'string' && input.agent_id ? input.agent_id : null;
  return {
    session: input?.session_id, agent, call: input?.tool_use_id ?? null, transcript,
    file: transcript && agent ? subagentFile(transcript, agent) : transcript,
    checkable: hook === 'session-start' ? input.source === 'startup' : hook !== 'stop',
    ...(hook === 'prompt' && typeof input.prompt === 'string' && { prompt: { text: input.prompt, typed: typedPrompt(input.prompt) } }),
  };
}

export function sentParts(out) {
  const h = out?.hookSpecificOutput;
  if (h?.permissionDecision === 'deny' && typeof h.permissionDecisionReason === 'string') return [{ kind: 'deny', text: h.permissionDecisionReason }];
  return typeof h?.additionalContext === 'string' && h.additionalContext ? [{ kind: 'context', text: h.additionalContext }] : [];
}

// The hooks hooks.json registers for a tool by these matchers.
const TOOL_HOOKS = [['edit', SENT], ['vault-call', new RegExp(vaultMatcher)], ['lookup-call', new RegExp(lookupMatcher)], ['read-call', new RegExp(readMatcher)]];
// Claude Code runs the matchers of the plugin copy it installed, which lags the vault's until the plugin is updated, and
// exports that copy's folder to every hook (code.claude.com/docs/en/hooks, Exec form and shell form).
let registered;
function toolHooks() {
  if (registered) return registered;
  const root = process.env.CLAUDE_PLUGIN_ROOT;
  const entries = root ? readJsonSafe(path.join(root, 'hooks', 'hooks.json'))?.hooks?.PreToolUse : null;
  registered = !Array.isArray(entries) ? TOOL_HOOKS : entries.flatMap(e => {
    const hook = e?.hooks?.[0]?.args?.at(-2);
    try { return typeof hook === 'string' && typeof e.matcher === 'string' ? [[hook, new RegExp(e.matcher)]] : []; } catch { return []; }
  });
  return registered;
}
export const hooksFor = tool => toolHooks().filter(([, re]) => re.test(tool)).map(([hook]) => hook);

// Claude Code marks who wrote each prompt in the transcript from this version on.
export const originSince = '2.1.321';
export const arrivals = (file, from, max) => readArrivals(file, from, max, EVENT_NAMES);

export const registration = root => ({
  where: 'Run these in a shell to install the plugin with this vault.',
  text: [
    'claude plugin marketplace add osabased/obsidian-vault',
    `claude plugin install obsidian-vault@obsidian-vault --config "vault=${root}"`,
  ].join('\n'),
});
