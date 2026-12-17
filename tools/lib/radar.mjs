import { config, vaultPath, readJsonSafe, writeJson, withLock, statePath, today } from './vault.mjs';
import { loadNotes, isSourcePage, readDerived } from './rules.mjs';
import { namelessSources, sourceChains } from './sources.mjs';
import { claimUpkeep, upkeepClaimed } from './sessions.mjs';

// The radar keeps the vault current with the series refresh.series and the forum categories refresh.feeds watch. The day's first session starts its check,
// refresh as a process of its own, which runs no model and doesn't hold up the session; the check records the sources it
// found new or changed, and a later session hands those to an agent. A day the check finds nothing costs no model.
const record = () => vaultPath('.state', 'radar.json');
const lock = () => statePath('radar.lock');

export const watching = (c = config()) => c.lint.upkeep !== false && [].concat(c.refresh.series ?? [], c.refresh.feeds ?? []).length > 0;

// Starts the day's check through the agent's adapter unless another session has, or upkeep, which refreshes too, was
// started today.
export async function startCheck(agent) {
  if (!agent.launchRadar || !watching() || upkeepClaimed('radar') || !claimUpkeep('radar')) return;
  await agent.launchRadar();
}

// A find waits until it is taken in, not until it is offered: a session can get the note and never start the agent. A new
// source is taken in once a source page names it, a changed one once no note citing it is unverified. Each day's first
// session after the check gets what still waits, so a find no one took up comes back the next day and not twice in one.
function open(lines) {
  if (!lines.length) return [];
  const nameless = new Set(namelessSources(loadNotes().filter(isSourcePage), sourceChains()));
  const unverified = Object.values(readDerived()?.unverified ?? {}).flatMap(e => e.sources ?? []);
  return lines.filter(l => {
    const added = /^new \S+: (.+?)(?:, as text .*)?$/.exec(l);
    if (added) return nameless.has(added[1]);
    const changed = /^changed (.+?): /.exec(l);
    return changed ? unverified.includes(changed[1]) : false;
  });
}

const found = last => (Array.isArray(last?.found) ? last.found.filter(l => typeof l === 'string') : []);

export const recordFound = lines => withLock(lock(), () => {
  const last = readJsonSafe(record());
  const waiting = open(found(last));
  writeJson(record(), { at: new Date().toISOString(), found: [...new Set([...waiting, ...lines])], ...(lines.length ? {} : { handed: last?.handed }) });
});

export const waitingFinds = () => open(found(readJsonSafe(record())));

export const foundWaiting = () => {
  const last = readJsonSafe(record());
  return last?.handed === today() ? [] : open(found(last));
};

// Marks today's offer made; false when another session made it first.
export const handOff = () => withLock(lock(), () => {
  const last = readJsonSafe(record());
  if (!found(last).length || last.handed === today()) return false;
  writeJson(record(), { ...last, handed: today() });
  return true;
});
