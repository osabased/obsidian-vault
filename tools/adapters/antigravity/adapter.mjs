import { lf, plainText, shortHash } from '../../lib/vault.mjs';
import { mark } from '../../lib/sessions.mjs';
import { continuedMark, unwrapUserText } from './transcript.mjs';

export { typedMessages, transcriptCheck, newestTranscript } from './transcript.mjs';

export const name = 'antigravity';

export const capabilities = { start: true, prompt: true, deny: true, stopContext: true, subagentStart: false, typedText: true };

export const sessionVar = 'ANTIGRAVITY_CONVERSATION_ID';

export const shortName = sid => sid.slice(0, 8);

export const disabled = env => env.ANTIGRAVITY_VAULT_SAFE_MODE === '1';

export const fileTools = ['edit_file', 'write_file', 'replace_file_content', 'multi_replace_file_content', 'write_to_file', 'notebook_edit'];
export const matcher = 'edit_file|write_file|replace_file_content|multi_replace_file_content|write_to_file|notebook_edit|call_mcp_tool|mcp_.*';
const SENT = new RegExp(`^(?:${matcher})$`);
export const sends = tool => SENT.test(tool);

export const consent = 'code';
export const mcp = {
  client: 'antigravity-client',
  clients: ['antigravity-client', 'antigravity'],
  minVersion: '0.0.0',
  markerSince: null,
  marker: null,
  matchBySession: true,
  call: meta => meta?.['antigravity.google/tool_use_id'] ?? meta?.toolUseId ?? null,
  thread: meta => meta?.['antigravity.google/conversation_id'] ?? meta?.['antigravity.google/root_conversation_id'] ?? null,
};

const VAULT_EAGER = /^mcp_(?:obsidian[-_]vault_vault|vault)_([a-z]+)$/;
const VAULT_SERVER = /^(?:obsidian[-_]vault_vault|vault)$/;
const TOOL_WORD = /^[a-z]+$/;

export const vaultMatcher = '^(?:call_mcp_tool|mcp_(?:obsidian[-_]vault_vault|vault)_[a-z]+)$';
export const readMatcher = '^(?:read_file|view_file)$';

export function vaultCallOf(tool, args) {
  const eager = VAULT_EAGER.exec(String(tool ?? ''));
  if (eager) return { tool: eager[1], args: args ?? {} };
  if (tool === 'call_mcp_tool' && VAULT_SERVER.test(String(args?.ServerName ?? '')) && TOOL_WORD.test(String(args?.ToolName ?? ''))) {
    return { tool: args.ToolName, args: args.Arguments ?? {} };
  }
  return null;
}
export const vaultTool = (tool, args) => vaultCallOf(tool, args)?.tool ?? null;

export const identifiers = [
  'ANTIGRAVITY_', 'conversationId', 'transcriptPath', 'lastUserInput', 'invocationNum', 'continuationActive',
  'injectSteps', 'antigravity-client', 'antigravity.google/', 'edit_file', 'write_file',
  'replace_file_content', 'multi_replace_file_content', 'write_to_file', 'call_mcp_tool', 'Antigravity',
];

function toolFile(tool, ti) {
  if (tool === 'edit_file' || tool === 'write_file') return ti.Path;
  if (tool === 'notebook_edit') return ti.notebook_path ?? ti.Path;
  return ti.TargetFile ?? ti.Path;
}

function applyPair(text, from, to) {
  if (!from) return null;
  const target = lf(from);
  return text.includes(target) ? text.split(target).join(lf(to ?? '')) : null;
}

function textAfter(tool, ti, before) {
  if (tool === 'write_file') return ti.Append ? `${before}${plainText(ti.Content ?? '')}` : plainText(ti.Content ?? '');
  if (tool === 'write_to_file') return plainText(ti.CodeContent ?? '');
  if (tool === 'edit_file') {
    const edits = Array.isArray(ti.Edits) ? ti.Edits : [{ Target: ti.Target, Replacement: ti.Replacement }];
    return edits.reduce((text, e) => (text === null ? null : applyPair(text, e?.Target, e?.Replacement)), before);
  }
  if (tool === 'replace_file_content') return applyPair(before, ti.TargetContent, ti.ReplacementContent);
  if (tool === 'multi_replace_file_content') {
    const chunks = Array.isArray(ti.ReplacementChunks) ? ti.ReplacementChunks : [];
    return chunks.reduce((text, c) => (text === null ? null : applyPair(text, c?.TargetContent, c?.ReplacementContent)), before);
  }
  return null;
}

function newText(tool, ti) {
  if (tool === 'write_file') return String(ti.Content ?? '');
  if (tool === 'write_to_file') return String(ti.CodeContent ?? '');
  if (tool === 'edit_file') {
    return Array.isArray(ti.Edits) ? ti.Edits.map(e => e?.Replacement ?? '').join('\n') : String(ti.Replacement ?? '');
  }
  if (tool === 'replace_file_content') return String(ti.ReplacementContent ?? '');
  if (tool === 'multi_replace_file_content') {
    return Array.isArray(ti.ReplacementChunks) ? ti.ReplacementChunks.map(c => c?.ReplacementContent ?? '').join('\n') : '';
  }
  if (tool === 'notebook_edit') return String(ti.new_source ?? '');
  return '';
}

function preTool(input, base) {
  const tc = input.toolCall ?? {};
  const tool = tc.name;
  const ti = tc.args ?? {};
  if (!tool || vaultCallOf(tool, ti)) return [];
  if (fileTools.includes(tool)) {
    const file = toolFile(tool, ti);
    if (!file) return [];
    return [{ ...base, tool, args: ti, target: { namespace: 'file', path: file }, added: newText(tool, ti), after: before => textAfter(tool, ti, before) }];
  }
  if (tool === 'call_mcp_tool' && ti.ServerName && ti.ToolName) {
    return [{ ...base, tool: `mcp_${ti.ServerName}_${ti.ToolName}`, args: ti.Arguments ?? {} }];
  }
  return sends(tool) ? [{ ...base, tool, args: ti }] : [];
}

let session;

export function events(hook, input) {
  session = input.conversationId;
  const cwd = input.cwd || input.workspacePaths?.[0];
  const base = { session, agent: null, cwd };
  switch (hook) {
    case 'session-start':
      return [{ session, cwd, transcript: input.transcriptPath, reason: 'new' }];
    case 'prompt': {
      // PreInvocation runs before every model call in a turn; only invocation 0 starts the user turn.
      if ((input.invocationNum ?? 0) !== 0) return [];
      const text = unwrapUserText(input.lastUserInput ?? '');
      if (!text || continuedMark(session, text)) return [];
      return [{ ...base, transcript: input.transcriptPath, text }];
    }
    case 'edit':
      return preTool(input, base);
    case 'vault-call': {
      const tc = input.toolCall ?? {};
      const found = vaultCallOf(tc.name, tc.args);
      return found ? [{ session, subagent: null, cwd, transcript: input.transcriptPath, tool: found.tool, call: tc.id, args: found.args }] : [];
    }
    case 'read-call': {
      const ti = input.toolCall?.args ?? {};
      const file = ti.Path ?? ti.AbsolutePath;
      return typeof file === 'string' && file ? [{ ...base, path: file }] : [];
    }
    case 'stop':
      return input.continuationActive ? [] : [{ session, cwd }];
    default:
      throw new Error(`no hook ${hook}`);
  }
}

const HOOKS = [
  ['SessionStart', 'session-start', 10],
  ['PreInvocation', 'prompt', 10],
  ['PreToolUse', 'edit', 10, matcher],
  ['PreToolUse', 'vault-call', 10, vaultMatcher],
  ['PreToolUse', 'read-call', 5, readMatcher],
  ['Stop', 'stop', 10],
];
export const hookNames = HOOKS.map(([, hook]) => hook);

export function output(hook, results) {
  const denies = results.flatMap(r => (r?.deny ? [r.deny] : []));
  if (denies.length) return { decision: 'deny', reason: denies.join('\n\n') };
  const context = results.flatMap(r => (r?.context ? [r.context] : []));
  const notice = results.flatMap(r => (r?.notice ? [r.notice] : []));
  const combined = [...notice, ...context].join('\n\n');
  if (!combined) return null;
  if (hook === 'stop') {
    mark('turns', session, `continued|${shortHash(combined.trim())}`);
    return { decision: 'continue', reason: combined };
  }
  if (hook === 'session-start' || hook === 'prompt') {
    return { injectSteps: [{ systemMessage: { systemMessage: combined } }] };
  }
  return null;
}

export const registration = root => ({
  where: 'Install the native Antigravity plugin from a local clone and bind ~/.config/obsidian-vault/config.json to this vault.',
  text: [
    'agy plugin install <path-to-obsidian-vault-plugin>',
    `# ~/.config/obsidian-vault/config.json -> { "vault": ${JSON.stringify(root)} }`,
  ].join('\n'),
});
