import fs from 'node:fs';
import path from 'node:path';
import { readJsonl } from '../../lib/vault.mjs';

// Claude Code logs tool output, skill text, compaction summaries, injected context and prompts the app or a script
// sent as user entries too, so only the text the user typed counts as their words: their prompts, queued or not, and
// what they wrote into an AskUserQuestion answer. The options' labels are the agent's.
const INJECTED = /<(system-reminder|task-notification|local-command-stdout|local-command-stderr|local-command-caveat)>[\s\S]*?<\/\1>/g;

const blockTexts = c => (typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter(b => b?.type === 'text').map(b => String(b.text ?? '')) : []);
const byHuman = r => (r.origin ? r.origin.kind === 'human' : r.turnOrigin === undefined);

function answerTexts(u) {
  const labels = (u.questions ?? []).flatMap(q => (q.options ?? []).map(o => String(o.label ?? ''))).filter(Boolean).sort((a, b) => b.length - a.length);
  const answers = Object.values(u.answers ?? {}).map(a => labels.reduce((s, l) => s.split(l).join('\n'), String(a ?? '')));
  return [...answers, ...Object.values(u.annotations ?? {}).map(a => String(a?.notes ?? ''))];
}

// Null when the transcript can't be read.
export function typedMessages(transcript) {
  return readJsonl(transcript, null)?.flatMap(r => {
    const q = r?.attachment;
    if (r?.type === 'attachment' && q?.type === 'queued_command' && q.commandMode === 'prompt' && byHuman(q)) return blockTexts(q.prompt);
    if (r?.type !== 'user' || r.isMeta || r.isCompactSummary) return [];
    if (r.toolUseResult !== undefined) return r.toolUseResult?.answers ? answerTexts(r.toolUseResult) : [];
    return byHuman(r) ? blockTexts(r.message?.content) : [];
  }).map(t => t.replace(INJECTED, ' ')) ?? null;
}

// For the live provider test: the fields typedMessages reads, and the ones the file lacks.
export function transcriptCheck(file) {
  const rows = readJsonl(file, []);
  const users = rows.filter(r => r?.type === 'user' && r.toolUseResult === undefined && !r.isMeta);
  const missing = [
    !users.length && 'user record',
    !users.some(r => r.origin && typeof r.origin === 'object') && 'origin',
  ].filter(Boolean);
  return { ok: !missing.length, missing, records: rows.length };
}

// How much of a transcript's end sessionModel reads. A transcript runs to megabytes, and the most between two assistant
// entries in this machine's was 808 KB (2026-12-13).
const TAIL = 2 * 1024 * 1024;

// The model a session's turns run on: the newest assistant entry's in its transcript, or in a subagent's own transcript
// beside it, so a subagent is never taken for its parent. Null when there is none yet, as at a session's first prompt,
// whose hook runs before anything names the model.
export function sessionModel(transcript, agent) {
  if (typeof transcript !== 'string' || !transcript) return null;
  const file = agent ? path.join(transcript.replace(/\.jsonl$/i, ''), 'subagents', `agent-${agent}.jsonl`) : transcript;
  let text;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, TAIL));
      fs.readSync(fd, buf, 0, buf.length, size - buf.length);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"model')) continue;
    let r;
    try { r = JSON.parse(lines[i]); } catch { continue; }
    const id = r?.type === 'assistant' && !r.isSidechain ? r.message?.model
      : r?.type === 'attachment' && r.attachment?.type === 'model' ? r.attachment.identity?.modelId : null;
    // Claude Code writes its own notices as assistant entries of the model <synthetic>.
    if (typeof id === 'string' && id && id !== '<synthetic>') return id;
  }
  return null;
}

// The newest session file under ~/.claude/projects/<project>/, or null. A subagent's file sits a folder deeper.
export function newestTranscript(home) {
  const dir = path.join(home, '.claude', 'projects');
  const files = [];
  try {
    for (const p of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!p.isDirectory()) continue;
      for (const f of fs.readdirSync(path.join(dir, p.name))) if (f.endsWith('.jsonl')) files.push(path.join(dir, p.name, f));
    }
  } catch { return null; }
  return files.map(f => ({ f, at: fs.statSync(f).mtimeMs })).sort((a, b) => b.at - a.at)[0]?.f ?? null;
}
