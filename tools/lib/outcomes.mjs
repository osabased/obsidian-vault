import fs from 'node:fs';
import { config, vaultPath, readJsonSafe, writeJson, statePath, today, withLock } from './vault.mjs';
import { watching, waitingFinds } from './radar.mjs';
import { namelessSources } from './sources.mjs';
import { isSourcePage } from './rules.mjs';
import { buildTimes } from './cache.mjs';
import { unswept } from './queue.mjs';

// What each process the vault runs unasked leaves true when it worked, told from the records it keeps. A process that
// fails without an error, such as a hand-off a session never acts on, shows only here. A process that runs only when a
// session starts is judged on the chances it had, not on days, since nothing runs on a day without a session. A check
// reads its records through ctx.state, so a new process is one entry here. A cheap check reads only small state files
// and runs at session start too; the rest run in lint alone. Each returns its problems as { key, file, msg }.
const DAY = 864e5;
const HOUR = 36e5;
const dayOf = t => (Date.parse(t) ? today(new Date(t)) : '');
const ago = (now, t) => `${Math.floor((now - t) / DAY)} days ago`;

export const OUTCOMES = [
  {
    name: 'upkeep',
    cheap: true,
    // A session offered upkeep is told to start it in a subagent; only that subagent's end, or a /lint, records it ran.
    check: ({ state, config: c, day }) => {
      const lint = state('lint.json') ?? {};
      const offered = lint.nudged;
      if (c.lint.upkeep === false) return [];
      if (!offered || offered >= day) return [];
      const ran = [lint.upkeep, lint.at, lint.done].map(dayOf).filter(d => d >= offered);
      return ran.length ? [] : [{ key: `upkeep:${offered}`, file: '.state/lint.json', msg: `upkeep was offered to a session on ${offered} and hasn't run since: no session started it. Run /lint in the vault, or start upkeep when a session offers it` }];
    },
  },
  {
    name: 'radar check',
    cheap: true,
    // The check runs as a process of its own, so one that dies or hangs after it starts leaves no error, only no record.
    check: ({ state, config: c, day }) => {
      const started = state('lint.json')?.radar;
      const radar = state('radar.json');
      if (!watching(c) || !started || started >= day || dayOf(radar?.at) >= started) return [];
      return [{ key: `radar:${started}`, file: '.state/radar.json', msg: `the radar's check started on ${started} recorded no result, so new release notes may go unseen. Run \`node tools/refresh.mjs --radar\` in the vault to see why` }];
    },
  },
  {
    name: 'radar hand-off',
    // Session start hands on what still waits each day, so this tells the user, not the session, of a find handed on an
    // earlier day that no session took in. The record keeps a taken-in find until the next check, so it is judged afresh.
    check: ({ state, day, waiting }) => {
      const radar = state('radar.json');
      if (!radar?.handed || radar.handed >= day) return [];
      const found = waiting().length;
      if (!found) return [];
      return [{ key: `hand-off:${radar.handed}`, file: '.state/radar.json', msg: `${found} radar find${found === 1 ? '' : 's'} handed to a session on ${radar.handed} ${found === 1 ? 'is' : 'are'} still not taken in: no session started the radar agent. Start it when a session offers it, or take them in as /ingest does` }];
    },
  },
  {
    name: 'tidy',
    cheap: true,
    // Each day's first session start tidies before this check runs, and records only a tidy that finished.
    check: ({ state, now }) => {
      const at = Date.parse(state('tidy.json')?.at);
      if (!at || now - at < 2 * DAY) return [];
      return [{ key: `tidy:${dayOf(state('tidy.json').at)}`, file: '.state/tidy.json', msg: `tidy last finished ${ago(now, at)}: session start clears at most delivery.tidyMaxMarkers old session files a day, or it failed (see .state/errors.log). /lint clears them all` }];
    },
  },
  {
    name: 'build',
    // A build session start stops at its budget is the index watcher's, build.mjs's or the next start's to finish within the
    // hour; a session start judges only its own fresh stop, so this runs in lint alone.
    check: ({ build, now }) => {
      const { built, stopped } = build();
      if (stopped <= built || now - stopped < HOUR) return [];
      return [{ key: `build:${dayOf(new Date(stopped))}`, file: '.state/cache/.built.json', msg: `a build stopped at session start's budget ${Math.floor((now - stopped) / HOUR)} hours ago and none has finished since, so index.md, active.md and the TL;DRs lag the notes. Run \`node tools/build.mjs\` in the vault` }];
    },
  },
  {
    name: 'sweep',
    // Reads every offer and its session's record, so it runs in lint alone. Session start sweeps an offer its session left once that session is quiet, and skips the sweep when the locks are busy.
    check: ({ unswept: left }) => {
      const offers = left();
      if (!offers.length) return [];
      const oldest = offers.reduce((a, o) => (Date.parse(o.at) < Date.parse(a.at) ? o : a));
      return [{ key: `sweep:${oldest.id}`, file: '.state/offers', msg: `${offers.length} offer${offers.length === 1 ? '' : 's'} left by quiet sessions, the oldest from ${dayOf(oldest.at)}, ${offers.length === 1 ? 'has' : 'have'} gone a day past queue.sweepAfterHours without reaching the review queue. Session start's sweep is failing or skipped; see .state/errors.log` }];
    },
  },
  {
    name: 'backup',
    cheap: true,
    // /lint and upkeep snapshot wiki/ as their first step, so one that ran with no snapshot near it skipped or lost it.
    check: ({ state, now }) => {
      const lint = state('lint.json') ?? {};
      const ran = Math.max(...[lint.at, lint.upkeep].map(t => Date.parse(t) || 0));
      if (!ran) return [];
      const repo = vaultPath('.claude', 'backups', 'wiki.git', 'logs', 'HEAD');
      const last = Math.max(Date.parse(state('backup.json')?.at) || 0, fs.statSync(repo, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (ran - last < 6 * HOUR) return [];
      return [{ key: `backup:${dayOf(new Date(ran))}`, file: '.claude/backups/wiki.git', msg: last ? `wiki/ was last backed up ${ago(now, last)}, before the /lint or upkeep of ${dayOf(new Date(ran))}, whose first step backs it up. Run \`node tools/backup.mjs\` in the vault` : `wiki/ has no backup though /lint or upkeep ran on ${dayOf(new Date(ran))}. Run \`node tools/backup.mjs\` in the vault` }];
    },
  },
  {
    name: 'sources taken in',
    // A source no source page names is one an /ingest or a radar run stopped short of; a day's grace leaves room for one still running.
    check: ({ notes, chains, now }) => namelessSources(notes.filter(isSourcePage), chains).flatMap(f => {
      const days = Math.floor((now - fs.statSync(vaultPath(f)).mtimeMs) / DAY);
      return days >= 2 ? [{ key: `source:${f}`, file: f, msg: `saved ${days} days ago and no source page names it. Take it in as /ingest does` }] : [];
    }),
  },
];

export const records = () => {
  const read = new Map();
  const state = file => (read.has(file) ? read.get(file) : read.set(file, readJsonSafe(vaultPath('.state', file))).get(file));
  return { state, config: config(), day: today(), now: Date.now(), build: buildTimes, unswept, waiting: waitingFinds };
};

export const outcomeProblems = (ctx, { cheapOnly = false } = {}) =>
  OUTCOMES.filter(o => !cheapOnly || o.cheap).flatMap(o => o.check(ctx).map(p => ({ ...p, name: o.name })));

// Session start tells of each problem once a day, so one the user can't fix at once doesn't crowd every session.
const shownFile = () => statePath('outcomes.json');
export const unshown = problems => {
  const shown = readJsonSafe(shownFile())?.shown ?? {};
  return problems.filter(p => shown[p.key] !== today());
};
export const markShown = problems => withLock(`${shownFile()}.lock`, () => {
  const day = today();
  const kept = Object.fromEntries(Object.entries(readJsonSafe(shownFile())?.shown ?? {}).filter(([, d]) => d === day));
  writeJson(shownFile(), { shown: { ...kept, ...Object.fromEntries(problems.map(p => [p.key, day])) } });
});
