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

const TAIL = 256 * 1024;
// Claude Code writes its version on the message lines of a transcript, none of the bookkeeping lines at its end, so the
// last line that has one is the version of the session that wrote it.
export function transcriptVersion(transcript) {
  if (typeof transcript !== 'string' || !transcript) return null;
  let fd;
  try {
    fd = fs.openSync(transcript, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, TAIL);
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, size - length);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= (size > length ? 1 : 0); i--) {
      if (!lines[i].includes('"version"')) continue;
      try {
        const v = JSON.parse(lines[i]).version;
        if (typeof v === 'string' && /^\d+\.\d+/.test(v)) return v;
      } catch {}
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
