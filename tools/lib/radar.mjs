import { config, vaultPath, readJsonSafe, writeJson, withLock, statePath } from './vault.mjs';
import { claimUpkeep, upkeepClaimed } from './sessions.mjs';

// The radar keeps the vault current with the series refresh.series watches. The day's first session starts its check,
// refresh as a process of its own, which runs no model and doesn't hold up the session; the check records the sources it
// found new or changed, and a later session hands those to an agent. A day the check finds nothing costs no model.
const record = () => vaultPath('.state', 'radar.json');
const lock = () => statePath('radar.lock');

export const watching = () => config().lint.upkeep !== false && [].concat(config().refresh.series ?? []).length > 0;

// Starts the day's check through the agent's adapter unless another session has, or upkeep, which refreshes too, was
// started today.
export async function startCheck(agent) {
  if (!agent.launchRadar || !watching() || upkeepClaimed('radar') || !claimUpkeep('radar')) return;
  await agent.launchRadar();
}

// What a check found is added to what no session has handed on yet, so a find no session took up isn't lost.
export const recordFound = lines => withLock(lock(), () => {
  const last = readJsonSafe(record());
  const waiting = last && !last.handed ? last.found ?? [] : [];
  writeJson(record(), { at: new Date().toISOString(), found: [...new Set([...waiting, ...lines])] });
});

export const foundWaiting = () => {
  const last = readJsonSafe(record());
  return last && !last.handed ? last.found ?? [] : [];
};

// Marks the find handed to this session's agent; false when another session took it first.
export const handOff = () => withLock(lock(), () => {
  const last = readJsonSafe(record());
  if (!last?.found?.length || last.handed) return false;
  writeJson(record(), { ...last, handed: new Date().toISOString() });
  return true;
});
