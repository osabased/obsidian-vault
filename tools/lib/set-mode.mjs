import fs from 'node:fs';
import {
  config, vaultPath, statePath, withLock, writeText, appendLog, toPosix, inVaultFolder, reloadConfig, PROPOSAL_MODES, LOCAL_CONFIG, ALIASES,
  CAPTURES, CAPABILITIES, configView, proposalMode, isMap, autonomyOf,
} from './vault.mjs';
import { joinList } from './rules.mjs';
import { callerEntry, proposeDomains, PASS } from './sessions.mjs';
import { setIn, deleteIn } from './json.mjs';
import { modeLines } from './instructions.mjs';
import { typedFor, shortName } from './agents.mjs';
import { refuse, line, lines } from './input.mjs';
import { useCall } from './calls.mjs';
import { makeOffer, offerText, consentOf } from './offers.mjs';

const FIELD_NAMES = new Set(['mode', 'capture', 'askFirst', 'domain', 'rules', 'paused']);

function fields(p) {
  const unknown = Object.keys(p).find(k => !FIELD_NAMES.has(k));
  if (unknown) refuse(`${unknown} isn't a field autonomy.mjs takes. The \`autonomy\` tool's schema lists the fields.`);
  if (Object.hasOwn(p, 'rules')) {
    if (Object.keys(p).length > 1) refuse('rules goes alone: it turns rules on or off for the whole vault.');
    const rules = line(p, 'rules');
    if (!['on', 'off'].includes(rules)) refuse('rules must be on or off.');
    return { rules };
  }
  if (Object.hasOwn(p, 'paused')) {
    if (Object.keys(p).length > 1) refuse('paused goes alone: it pauses or resumes automatic vault hooks for the whole vault.');
    const paused = line(p, 'paused');
    if (!['on', 'off'].includes(paused)) refuse('paused must be on or off.');
    return { paused };
  }
  const f = {};
  if (Object.hasOwn(p, 'mode')) {
    if (Object.hasOwn(p, 'capture') || Object.hasOwn(p, 'askFirst')) refuse('mode goes without capture and askFirst, since it names both.');
    f.mode = line(p, 'mode');
    if (!PROPOSAL_MODES.includes(f.mode)) refuse(`mode must be ${joinList(PROPOSAL_MODES, 'or')}.`);
  } else {
    if (!Object.hasOwn(p, 'capture') && !Object.hasOwn(p, 'askFirst')) refuse('give capture, askFirst or both, or mode, or rules.');
    if (Object.hasOwn(p, 'capture')) {
      f.capture = line(p, 'capture');
      if (!CAPTURES.includes(f.capture)) refuse(`capture must be ${joinList(CAPTURES, 'or')}.`);
    }
    if (Object.hasOwn(p, 'askFirst')) {
      f.askFirst = [...new Set(lines(p, 'askFirst'))];
      const bad = f.askFirst.find(c => !CAPABILITIES.includes(c));
      if (bad) refuse(`${bad} isn't a capability; askFirst lists any of ${joinList(CAPABILITIES, 'and')}.`);
    }
  }
  const named = line(p, 'domain', false).normalize('NFC');
  f.domain = named === 'global' ? '' : named;
  if (f.domain && !Object.hasOwn(config().domains, f.domain)) {
    refuse(`the vault has no domain ${f.domain}. Give one of ${joinList(Object.keys(config().domains), 'or')}, or leave domain out.`);
  }
  return f;
}

// The autonomy a level of vault.local.json gets: a mode's in full, else the fields given over what the level held, with a
// proposals value it held read as the autonomy it stands for, so giving askFirst alone keeps the level's capture. Only
// the held fields lint accepts are kept, so setting one field never writes back a broken one beside it.
function levelValue(f) {
  if (f.mode) return ALIASES[f.mode];
  const at = (f.domain ? ['domains', f.domain] : []).reduce((x, k) => (isMap(x) ? x[k] : undefined), configView().local);
  const was = isMap(at) ? (isMap(at.autonomy) ? at.autonomy : ALIASES[at.proposals] ?? {}) : {};
  const held = {
    ...(CAPTURES.includes(was.capture) ? { capture: was.capture } : {}),
    ...(Array.isArray(was.askFirst) && was.askFirst.every(c => CAPABILITIES.includes(c)) ? { askFirst: was.askFirst } : {}),
  };
  return { ...held, ...(f.capture ? { capture: f.capture } : {}), ...(f.askFirst ? { askFirst: f.askFirst } : {}) };
}

// The setting is the user's own, so it goes in the untracked vault.local.json, which wins over the vault.config.json the
// repo ships. A proposals key at the same level goes, since the autonomy written there stands in for it.
function write(f) {
  const file = vaultPath(LOCAL_CONFIG);
  // Another run may have changed the domains since the checks.
  reloadConfig();
  if (f.domain && !Object.hasOwn(config().domains, f.domain)) refuse(`the vault has no domain ${f.domain} to set.`);
  const level = f.domain ? ['domains', f.domain] : [];
  const [keys, value] = f.rules ? [['rules'], f.rules === 'on'] : f.paused ? [['paused'], f.paused === 'on'] : [[...level, 'autonomy'], levelValue(f)];
  let text = setIn(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}\n', keys, value);
  if (text !== null && !f.rules && !f.paused) text = deleteIn(text, [...level, 'proposals']) ?? text;
  if (text === null) refuse("vault.local.json holds no JSON object, or a key on the way to the setting isn't one. /lint names the problem; it is the user's to fix.");
  writeText(file, text);
}

const CAPABILITY_NAMES = { rules: 'new rules', 'rule-changes': 'rule changes', pages: 'pages', domains: 'new domains', upkeep: 'upkeep' };

// What the level does once the setting given is written, in the user's terms: the fields given over what it held, and what
// it takes from the level above for the rest.
function means(f) {
  const a = { ...autonomyOf(f.domain || 'global'), ...levelValue(f) };
  const asks = a.askFirst?.length ? `ask you first for ${joinList(a.askFirst.map(c => CAPABILITY_NAMES[c]), 'and')}` : '';
  if (a.capture === 'manual') return 'sessions outside the vault folder capture nothing, and the vault grows only through /ingest';
  if (a.capture === 'auto') return `agents write what they capture at once${asks ? `, and ${asks}` : ''}`;
  return asks ? `agents ${asks}` : 'agents ask you first for nothing';
}

const label = f => (f.mode ?? [f.capture && `capture ${f.capture}`, f.askFirst && `ask first for ${f.askFirst.length ? joinList(f.askFirst, 'and') : 'nothing'}`].filter(Boolean).join(', '));

const RULES_MEANS = {
  on: 'agents deliver and propose rules, as the autonomy setting says',
  off: 'no rule reaches a session or is proposed, and agents write pages only',
};

const PAUSED_MEANS = {
  on: 'automatic pulls and pushes are off across sessions; the vault runs only when you explicitly ask for it',
  off: 'automatic pulls and pushes are back on',
};

function pausedReply({ paused }) {
  return [
    `Set paused to ${paused} in vault.local.json. Hooks follow it from now on.`,
    'End your reply with this line as it is:',
    '',
    `**Vault** ${paused === 'on' ? 'paused' : 'resumed'}: ${PAUSED_MEANS[paused]}. To change it, run /vault ${paused === 'on' ? 'resume' : 'pause'} or edit ${toPosix(vaultPath(LOCAL_CONFIG))}.`,
  ].join('\n');
}

function rulesReply({ rules }) {
  return [
    `Set rules to ${rules} in vault.local.json. Hooks follow it from now on, and new sessions hear it at their start.`,
    'End your reply with this line as it is:',
    '',
    `**Rules** ${rules}: ${RULES_MEANS[rules]}. To change it, ask again or edit ${toPosix(vaultPath(LOCAL_CONFIG))}.`,
  ].join('\n');
}

function reply(f, entry) {
  const { shared, local } = configView();
  const setsOwn = d => [shared, local].some(file => ['autonomy', 'proposals'].some(k => Object.hasOwn(file.domains?.[d] ?? {}, k)));
  const own = f.domain ? [] : Object.keys(config().domains).filter(setsOwn).map(d => `${d} keeps its own mode, ${proposalMode(d)}.`);
  const now = `From now on in this session: ${modeLines([...proposeDomains(entry), 'global'], inVaultFolder(entry.cwd))}`;
  const what = `${label(f)}${f.domain ? ` for ${f.domain}` : ''}`;
  return [
    `Set autonomy to ${what} in vault.local.json. ${now}`,
    'End your reply with this line as it is:',
    '',
    `**Autonomy** ${what}: ${means(f)}.${own.length ? ` ${own.join(' ')}` : ''} To change it, ask again or edit ${toPosix(vaultPath(LOCAL_CONFIG))}.`,
  ].join('\n');
}

// The setting is the user's to change, so it changes only once they agree: at the prompt for the autonomy call itself, or
// by typing the code of an offer. The input is read after the session is checked, so a script run from the wrong place
// says that first: p is the input, or a function that reads it. call is the autonomy call the user allowed; kept is the
// consent keep found, with the offer's text and code, which the fields must still give. The user allowed one call with
// the input they saw, so the call is spent before the fields are checked, and a refused run can't be run again.
export function setMode(sid, p, { call = null, kept = null } = {}) {
  const entry = callerEntry(sid, { noId: `there's no session id to set autonomy for. ${PASS}` });
  if (typeof p === 'function') p = p();
  const prompted = !kept && consentOf(entry) === 'prompt';
  if (prompted && !useCall(call, { session: String(sid), tool: 'autonomy', input: p })) {
    refuse("autonomy changes the setting only from the vault's `autonomy` tool, once the user allows it at the prompt.");
  }
  const f = fields(p);
  const what = f.rules ?? f.paused ?? `${label(f)}${f.domain ? ` for ${f.domain}` : ''}`;
  const offer = [
    f.rules ? `**Set rules?** ${f.rules}: ${RULES_MEANS[f.rules]}.`
      : f.paused ? `**${f.paused === 'on' ? 'Pause' : 'Resume'} vault?** ${PAUSED_MEANS[f.paused]}.`
        : `**Set autonomy?** ${what}: ${means(f)}.`,
  ];
  if (kept) {
    if (offerText(offer, kept.code) !== kept.text) refuse("the vault changed since the offer, so it isn't what the user agreed to. Propose it again.");
  } else if (!prompted) {
    if (!typedFor(entry)) refuse("the vault has no transcript for this session, so it can't check the user agreed. Ask the user to set autonomy in vault.local.json.");
    return makeOffer({ kind: 'mode', sid, entry, key: f.rules ? 'rules' : f.paused ? 'paused' : `mode:${f.domain || 'global'}`, fields: p, lines: offer }).reply;
  }
  withLock(statePath('config.lock'), () => {
    write(f);
    appendLog([`set ${f.rules ? 'rules' : f.paused ? 'paused' : 'autonomy'} to ${what} · session ${shortName(sid, entry.agent)}`]);
  });
  reloadConfig();
  return f.rules ? rulesReply(f) : f.paused ? pausedReply(f) : reply(f, entry);
}
