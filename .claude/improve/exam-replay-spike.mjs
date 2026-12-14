// Free exam replay: each probe's question goes through a vault copy's own lookupCall; a probe passes when its
// answer's content words all appear in one window of the passages the lookup returns.
// usage: node exam-replay.mjs <vaultCopy> <probes.json> [--build] [--window 600] [--null] [--oracle]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const args = process.argv.slice(2);
const [root, probesFile] = args;
const opt = n => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const WINDOW = Number(opt('--window') ?? 600);
const imp = p => import(pathToFileURL(path.join(root, 'tools', 'lib', p)).href);
process.chdir(root);
const { lookupCall } = await imp('handlers/lookup-call.mjs');
if (args.includes('--build')) { const t = Date.now(); await (await imp('index.mjs')).buildIndex(); console.error('index ms', Date.now() - t); }
const STOP = new Set('a an the of and or to in on for with by is are was were be it its as at from that this which what how many who does do did their there'.split(' '));
const words = s => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}.\-]+/gu, ' ').split(' ').map(w => w.replace(/^[.\-]+|[.\-]+$/g, '')).filter(w => w && !STOP.has(w));
// Must-have tokens: anything with a digit, an underscore or an inner capital (ids, numbers, names such as OneShot).
// A probe passes when every must-have token and at least half of its other content words sit in one window.
const SHARE = Number(opt('--share') ?? 0.5);
const isMust = w => /\d|_|[a-z][A-Z]/.test(w);
const rawWords = s => s.normalize('NFKD').replace(/[^\p{L}\p{N}.\-_]+/gu, ' ').split(' ').map(w => w.replace(/^[.\-]+|[.\-]+$/g, '').replace(/^v(?=\d)/, '')).filter(w => w && !STOP.has(w.toLowerCase()));
function positions(t, w) { const out = []; const re = new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu'); let m; while ((m = re.exec(t))) out.push(m.index); return out; }
function hit(text, answer) {
  const all = [...new Set(rawWords(answer))];
  const must = [...new Set(all.filter(isMust).map(w => w.toLowerCase()))];
  const rest = [...new Set(all.filter(w => !isMust(w)).map(w => w.toLowerCase()))];
  if (!all.length) return false;
  const t = text.toLowerCase().normalize('NFKD');
  const mAt = must.map(w => positions(t, w));
  if (mAt.some(a => !a.length)) return false;
  const rAt = rest.map(w => positions(t, w));
  const anchors = must.length ? mAt[0] : rAt.flat();
  for (const start of anchors) {
    if (!mAt.every(a => a.some(i => Math.abs(i - start) <= WINDOW))) continue;
    const got = rAt.filter(a => a.some(i => Math.abs(i - start) <= WINDOW)).length;
    if (!rest.length || got / rest.length >= SHARE) return true;
  }
  return false;
}
const probes = JSON.parse(fs.readFileSync(probesFile, 'utf8'));
const proj = path.join(root, '..', 'exam-proj');
fs.mkdirSync(proj, { recursive: true });
let n = 0, pass = 0, chars = 0; const per = {}; const t0 = Date.now();
for (const [page, list] of Object.entries(probes)) for (const { q, a } of list) {
  n++;
  let text;
  if (args.includes('--null')) text = '';
  else if (args.includes('--oracle')) { const f = findPage(page); text = f ? fs.readFileSync(f, 'utf8') : ''; }
  else { const r = await lookupCall({ questions: q, cwd: proj, args: { prompt: q } }); const seed = r?.update?.prompt ?? r?.deny ?? ''; text = seed.slice(q.length); }
  chars += text.length;
  const ok = hit(text, a);
  if (ok) pass++;
  (per[page] ??= [0, 0])[1]++; if (ok) per[page][0]++;
  if (process.env.MISSES && !ok) console.error('MISS', page, '|', q, '|', a);
}
function findPage(key) { const [d, s] = key.split('/'); const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { const r = walk(p); if (r) return r; } else if (e.name === s + '.md') return p; } return null; }; return walk(path.join(root, 'wiki', d)); }
console.log(JSON.stringify({ score: pass / n, valid: true, metrics: { pass, n, chars_per: Math.round(chars / n), ms_per: Math.round((Date.now() - t0) / n) }, per }));
