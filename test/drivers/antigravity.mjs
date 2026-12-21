import path from 'node:path';

export const name = 'antigravity';
export const config = { agents: ['claude-code', 'antigravity'] };

export const payload = {
  start: (v, sid, { transcript = null, cwd = v.project } = {}) => ({
    hookEventName: 'SessionStart', conversationId: sid, transcriptPath: transcript, cwd, workspacePaths: [cwd],
  }),
  prompt: (v, sid, text, { cwd = v.project, invocationNum = 0 } = {}) => ({
    hookEventName: 'PreInvocation', conversationId: sid, cwd, workspacePaths: [cwd], invocationNum, lastUserInput: text,
  }),
  editFile: (v, sid, rel, { text = 'set x to 1' } = {}) => ({
    hookEventName: 'PreToolUse', conversationId: sid, cwd: v.project, workspacePaths: [v.project],
    toolCall: { id: 'tc-edit', name: 'write_file', args: { Path: path.join(v.project, ...rel.split('/')), Content: text, Overwrite: true } },
  }),
  toolCall: (v, sid, tool, args) => {
    const normalized = tool.startsWith('mcp__') ? `mcp_${tool.slice(5).replace(/__/g, '_')}` : tool;
    return {
      hookEventName: 'PreToolUse', conversationId: sid, cwd: v.project, workspacePaths: [v.project],
      toolCall: { id: 'tc-tool', name: normalized, args },
    };
  },
  stop: (v, sid) => ({
    hookEventName: 'Stop', conversationId: sid, cwd: v.project, workspacePaths: [v.project], continuationActive: false,
  }),
};

const hook = (v, name, input) => v.hook(name, input, { agent: 'antigravity' });
export const start = (v, sid, opts) => hook(v, 'session-start', payload.start(v, sid, opts));
export const prompt = (v, sid, text, opts) => hook(v, 'prompt', payload.prompt(v, sid, text, opts));
export const editFile = (v, sid, rel, opts) => hook(v, 'edit', payload.editFile(v, sid, rel, opts));
export const toolCall = (v, sid, tool, args, opts) => hook(v, 'edit', payload.toolCall(v, sid, tool, args, opts));
export const subagent = null;
export const stop = (v, sid) => hook(v, 'stop', payload.stop(v, sid));

export const context = out => out?.injectSteps?.map(s => s?.systemMessage?.systemMessage).filter(Boolean).join('\n\n') || null;
export const deny = out => (out?.decision === 'deny' ? out.reason : null);
export const continued = out => (out?.decision === 'continue' ? out.reason : null);

export function transcript(v, sid, typed) {
  const rel = `.state/antigravity-${sid}.jsonl`;
  const rows = [
    { step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: `# The vault's AGENTS.md\n${typed}` },
    { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: `<USER_REQUEST>\n<user_request>\n${typed}\n</user_request>\n</USER_REQUEST>` },
    { step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', content: `You said: ${typed}` },
  ];
  v.write(rel, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  return v.at(rel);
}
