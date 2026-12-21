import { readJsonl, shortHash } from '../../lib/vault.mjs';
import { marked } from '../../lib/sessions.mjs';

const WRAPPED_USER = /<user_request>\s*([\s\S]*?)\s*<\/user_request>/;

// ACP hosts such as T3 Code wrap the user's message inside <USER_REQUEST>...<user_request>...</user_request>.
export function unwrapUserText(raw) {
  const text = String(raw ?? '');
  const match = WRAPPED_USER.exec(text);
  return match ? match[1].trim() : text.trim();
}

export const continuedMark = (sid, text) => Boolean(sid) && marked('turns', sid, `continued|${shortHash(String(text ?? '').trim())}`);

export function typedMessages(transcript) {
  const rows = readJsonl(transcript, null);
  if (!rows) return null;
  return rows
    .filter(r => r?.source === 'USER_EXPLICIT' && r?.type === 'USER_INPUT' && typeof r.content === 'string')
    .map(r => unwrapUserText(r.content))
    .filter(Boolean);
}

export function transcriptCheck(file) {
  const rows = readJsonl(file, []);
  const users = rows.filter(r => r?.source === 'USER_EXPLICIT' && r?.type === 'USER_INPUT' && typeof r.content === 'string');
  const missing = [!users.length && 'USER_EXPLICIT USER_INPUT record'].filter(Boolean);
  return { ok: !missing.length, missing, records: rows.length };
}

export const newestTranscript = () => null;
