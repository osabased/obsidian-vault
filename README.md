# obsidian-vault

A knowledge base your coding agents keep for you, after Andrej Karpathy's [LLM wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) pattern. You bring sources and measurements; the agent writes and maintains the wiki; you read and edit it in Obsidian. Hooks bring the right pages into every Claude Code (or Codex) session at the moment they matter, and the vault keeps itself current: it re-checks its sources, watches engine release notes for new versions, and fixes its own pages in the background, with every change listed and undoable.

## What it can do

### Hold knowledge

- **Pages** in `wiki/<domain>/<topic>/`: concepts, APIs, comparisons, guides, entities, syntheses, and a page per source saying what it says, each claim cited to the saved source. A page you write yourself (`author: user`) keeps your words; agents add only under `## Agent notes`.
- **Sources** in `raw/refs/`, append-only: web pages, files, PDFs, whole saved pages, git repos and doc sets. `derived/` holds the text read out of each binary or saved page, so agents read and quote it while citing the original.
- **A parts catalog** in `catalog/`: effects, UI, animations, meshes and scripts read out of Roblox `.rbxm`/`.rbxl` files without running them, searchable with exact settings.
- **Domains** split the wiki by kind of project, such as Roblox games, each reaching the projects its marker files or folders put it in; `global` reaches every session.
- **Rules**, opt-in: one-line Do/Not notes for a silent or costly mistake an agent would make at a set moment, delivered by hooks when that moment comes (see [Rules](#rules-opt-in)).

### Take knowledge in

- **`/ingest`** a file or URL with you, turning it and what you say about it into pages. `/ingest batch` takes in every saved source no page names yet; `/ingest import <folder>` takes in a folder of notes, such as another Obsidian vault.
- **Picks.** The `pick` tool records what you chose between options (a look, a library, a version of an effect) and your comments, so later work in that project follows them; a pick holds for its project alone unless you ask to take it further.
- **While you work.** When a session learns something worth keeping, it writes the page itself (capture `auto`, the default), or offers it (`manual`, or `askFirst`).
- **`/distill`**, typed in a session that taught something, writes what it learned into pages at once and names what belongs elsewhere (a skill, the project's own docs).
- **Extractors** read binaries into text or catalog rows: PDFs (`pdftotext`), Roblox files ([Lune](https://github.com/lune-org/lune)), and saved web pages, including Next.js pages whose text lives in their page data.

### Bring it to the agent

- **Session start** names the topics the vault covers for this project and tells the agent to ask the vault before it answers or writes code on one, even when it thinks it knows.
- **`vault-lookup`**, a small subagent, answers a batch of questions from the vault with trust labels on each number and date, keeping pages out of the main agent's context. The `search` tool ranks notes by words, reads one note or one section, and searches the parts catalog.
- **Pointers at the moment**: a prompt that mentions a page's keywords, or an edit to a file its globs match, brings the page up; prompt excerpts (`delivery.promptExcerpts`) can add the best-matching sections.
- **Projects without the hooks** get the rules compiled into a marked section of their `AGENTS.md` (`node tools/compile.mjs`).

### Keep itself current

- **Refresh.** `node tools/refresh.mjs` re-fetches each saved source on its own interval, saves a new copy when its text changed, and marks the pages that cite it unverified until they are reread.
- **Radar.** Point `refresh.series` at a numbered series, such as release notes (`https://…/release-notes-{n}`). The first session each day starts a check with no model: refresh, plus a probe for the next numbers in each series. Only when it finds a new or changed source does the next session start the radar agent, which takes the new pages in and updates the pages they touch. A site that answers every number, so a missing page can't be told from a new one, is refused rather than saved.
- **Upkeep.** When `/lint` is overdue, the first session of the day outside the vault folder starts a background subagent that does the parts of `/lint` that need no answer from you, and queues the rest.
- **`/lint`** walks the whole wiki with you: contradictions, repeats, stale pages, claims a newer source overrides, concepts with no page, pages no session ever used, and gaps worth a web search, then the review queue.
- **Self-checks.** `improve.mjs due` replays the vault's own exams through its lookup when pages, tools or sources change, and flags a drop. `claims.mjs` checks each claim's numbers and quotes against the passage it cites. `findable.mjs` checks that a later prompt reaches a page. A free check at each turn's end confirms what the hooks sent actually arrived. An opt-in canary runs a real headless session after a Claude Code or model update to prove delivery still works.

### Stay safe and undoable

- **Every write is listed.** Each change made without asking is shown in `changes.md` and the status line until you mark it seen; `undo` takes any one back, and `node tools/undo.mjs --page <note>` lists a note's history.
- **Backups.** `node tools/backup.mjs` snapshots `wiki/` (which isn't in git) into a local repository; `restore` brings back a page or folder from any snapshot.
- **Autonomy** is yours to set per vault or per domain: capture `auto` or `manual`, and which of rules, rule changes, pages, domains and upkeep ask you first. Add `open: false` to a page to make agents ask before changing it.
- **The review queue** holds what needs your answer, from any session or from upkeep, until your next `/lint`.
- **Privacy.** `node tools/scan.mjs` finds key- and token-shaped values and lines shaped as instructions to an agent in a source before it is shared.
- **Git hooks** refuse a commit that rewrites `raw/`, fails the tests or fails lint, and sessions run the tools from a snapshot of the last commit, so a half-made change never runs.

## Native plugins

Install Codex and Claude Code plugins together with Git, Node.js 22.12 or later, npm and both CLIs on PATH. Review the repositories first. The harnesses run code from the installed plugins and can refresh it from GitHub.

```sh
npx --yes github:osabased/obsidian-vault#main native --claude --antigravity --vault "<absolute vault folder>"
```

Omit `--claude` or `--antigravity` to install only the harnesses you use. Add `--only both` if you also have access to osaskills. Without a folder the installer uses `~/vaults/vault` and clones the vault if missing. Codex and Antigravity read the folder from `~/.config/obsidian-vault/config.json`. Claude uses its vault plugin option. Check that they point to the same folder and that the vault lists the clients in `agents`.

Review the capture hooks in Codex with `/hooks`. In Claude, check auto-update for each marketplace under `/plugin`. Codex checks Git marketplaces on app-server startup. To refresh immediately use `codex plugin marketplace upgrade`. Open a new session after updating. The plugins ship their own tools and share your vault data. Native installation creates no updater job.

Use only one installation per harness. Before migrating, back up your settings, retire the old updater for that harness, and remove its managed skill links, standalone vault hooks and standalone vault MCP registration. Preserve unrelated entries. The native command leaves these existing registrations alone.

## Automatic updates

Use Git, Node.js 22.12 or later and npm. This runs code from GitHub and schedules future code from `main` under your account. Review the source first. For a new vault run:

```sh
npx --yes github:osabased/obsidian-vault#main install
```

The default vault is `~/vaults/vault`. For an existing checkout, first update it to a version containing the managed launcher. Then pass `--vault "<existing vault folder>"`. The installer leaves notes, settings, local commits and the working tree alone. It uses `.live/installed/<commit>` for the runtime and a `.live/managed` pointer to select it. Use an unmanaged checkout for development.

- Add `--antigravity` to register the installed skill folders and `--claude` to install or update the native Claude marketplaces. Set the Claude plugin's vault option to the same folder. For Codex, skill lookup works immediately in a fresh session. [Configure and trust the native capture hooks](reference/advanced.md#codex) separately. No hook trust is granted by the installer.
- Collaborators with noninteractive Git access to the private osaskills repository can add `--only both` or use `--only skills` without a vault. To migrate links previously created from an osaskills checkout, add `--from "<osaskills checkout>"`. Unrelated skill folders block installation.
- Add `--manual` on first install to omit scheduling. Otherwise the installer registers Windows Task Scheduler, a macOS LaunchAgent or a Linux systemd user timer. It checks every five minutes while your account is active. If it cannot reach GitHub or validate an update, the installed skills stay active. The first failure produces a desktop notice where available and a log in `~/.osa/failure.txt`.
- Run `node "$HOME/.osa/runner.mjs" status` to inspect versions. Replace `status` with `update` to check now, `stop` to remove scheduling, `rollback` to select the previous managed versions and pause, or `resume` to follow main again. Reinstall to refresh the updater itself. Older downloads remain under `~/.osa/releases` and `.live/installed`. Claude manages its plugin cache separately, so rollback does not revert that cache. Start a new session to load changes.

## Set up

You need git, Node.js 22.12 or later and Claude Code 2.1.295 or later for the full hook and skill workflow. Obsidian is optional, for reading and editing the notes. Codex has a separate opt-in adapter. For Gemini and Antigravity, the [vault-search skill](.claude/skills/vault-search/SKILL.md) reads notes without session hooks. In T3, capture support depends on the selected provider.

1. **Clone the vault** to a folder of your own, and go into it:

   ```
   git clone https://github.com/osabased/obsidian-vault my-vault
   cd my-vault
   ```

2. **Run setup**, then restart Claude Code:

   ```
   node setup.mjs
   ```

   It installs the plugin with this folder as its vault and turns on the vault's git hooks. It is safe to run again; to move the vault, run it from the new folder. Each session then starts with a status line such as `vault: no domain here · rules off`. A hook error that starts `vault <hook> failed:` says what is wrong and how to fix it.

3. **Make it yours** in `vault.local.json`, which is untracked and wins over the shared `vault.config.json` key by key (see [Settings](#settings)).

To update, run `node setup.mjs --update` in the vault folder, then restart Claude Code. It pulls the vault and updates the plugin, so the hooks and the tools they run stay in step.

For Codex, see [Codex setup](reference/advanced.md#codex). For Gemini CLI, start from [GEMINI.md](GEMINI.md). For T3, use [T3 setup](reference/advanced.md#t3) for provider setup and lookup without hooks.

## Working with the vault

1. **Work as usual in any project.** The status line says which domains reach the session, how many pages and rules can reach it, and what waits for you: unseen changes, queue entries, errors, a `/lint` reminder. When the vault holds something on your topic, the agent asks it first.
2. **Let it learn.** Corrections and findings become pages as the session goes. When a session taught a lot, type `/obsidian-vault:distill` before you leave it. A project whose kind no domain covers gets an offer to start one.
3. **Feed it sources.** Open Claude Code in the vault folder and `/ingest` a URL or file, or drop files in `raw/refs/` and run `/ingest batch`.
4. **Read and edit in Obsidian.** Open this folder, not the one above it, as the Obsidian vault. Edit or delete any note; a saved note applies after a minute. Nothing commits your notes: the vault reads them from this folder.
5. **Review what it did.** `changes.md` lists every unasked write; mark it seen, or take one back with the `undo` tool. Run `/lint` in the vault folder when the session start reminds you: it walks you through the queue.
6. **Ask about it or pause it.** `/obsidian-vault:vault status` shows what the vault showed this session; `/obsidian-vault:vault` sets autonomy and rules in words, such as `/obsidian-vault:vault manual` or `/obsidian-vault:vault ask pages roblox-dev`; `/obsidian-vault:vault pause` disables all automatic pulls and pushes (leaving explicit searches and commands working) until `/obsidian-vault:vault resume`.

In a session opened in the vault folder, the skills also answer to `/ingest`, `/distill`, `/lint` and `/vault`.

## Rules (opt-in)

A vault starts with rules off and holds pages only. `/obsidian-vault:vault rules on` turns them on. Then:

- when you correct the agent, it offers the correction as a rule at the permission prompt for the vault's `keep` tool: Allow once keeps it, Deny drops it;
- hooks deliver each rule once per session, by whichever comes first: always at session start, the first edit to a file its globs match, a prompt that mentions its keywords, or the first call to a tool it names;
- a rule bound to a library version (`checked_with`) is flagged once a project moves past that version.

## Settings

Shared defaults live in `vault.config.json`; your own settings and this machine's folders go in `vault.local.json`. The ones you are most likely to set:

| Setting | What it does |
|---|---|
| `domains.<d>.paths` | This machine's project folders for a domain (the `domain` tool adds them once you agree). |
| `autonomy` | Capture `auto`/`manual` and what asks first, for the vault or one domain (set it with `/obsidian-vault:vault`). |
| `rules` | `true` turns rules on. |
| `refresh.series` | URLs with `{n}` for the radar to watch, such as `https://create.roblox.com/docs/release-notes/release-notes-{n}`. None by default, so the radar does nothing until you add one. |
| `lint.upkeep` | `false` turns off upkeep and the radar. |
| `delivery.promptExcerpts` | Characters of matching page text to add to a prompt (0, off, by default; 6000 is a working size). |
| `canary.on` | `true` turns on the canary, which spends your account on a short headless run after each update. |
| `privacy.allow` | Ids of values `scan.mjs` may let through. |
| `privacy.secrets` | `false` turns off the key and token check in `scan.mjs` and `extract.mjs`; the check for lines aimed at an agent stays on. |
| `quiet` | Globs of folders where the vault offers no domain. |

## Tools you can run

All from the vault folder, with `node tools/<name>.mjs`; each prints its usage when run wrong.

| Command | Does |
|---|---|
| `refresh.mjs [--all]` | Re-checks saved sources that are due (or all) and probes watched series. |
| `extract.mjs <file>… [--force]` | Reads binaries and saved pages into `derived/` text or catalog rows. |
| `search.mjs "<words>"` | Searches the wiki, or with `--raw` the sources too. |
| `lint.mjs [--fix]` | Checks every note and the config; `--fix` fixes what it safely can. |
| `build.mjs` | Rebuilds `index.md`, `active.md`, `changes.md`, `queue.md`, `decisions.md` and each page's TL;DR. |
| `undo.mjs <id> \| --page <note>` | Takes a change back, or lists a note's changes. |
| `backup.mjs [log \| restore <page>]` | Snapshots, lists or restores `wiki/`. |
| `queue.mjs list \| show <id>` | Lists or shows review-queue entries. |
| `review.mjs unused \| sources` | Lists pages no session used, or saved sources no page names. |
| `claims.mjs <page>…` | Checks each claim against the passage it cites. |
| `findable.mjs <key> "<prompt>"` | Checks that a prompt reaches a page, with no model call. |
| `improve.mjs due` | Replays the vault's exams when its inputs changed. |
| `scan.mjs <file>…` | Finds secrets and agent-directed instructions in sources. |
| `bundle.mjs raw/refs/<folder>` | Records where a saved repo or doc set came from. |
| `compile.mjs <project>` | Writes a domain's rules into a project's `AGENTS.md`. |
| `agents.mjs codex` | Prints the hooks and server entry to add Codex. |

## What's in the folder

- `raw/`: sources (`refs/`) and the rows the tools write (`inbox/`, `picks/`, `queue/`, `changes/`). Append-only.
- `wiki/`: the pages and rules, by domain and topic.
- `derived/`, `catalog/`: text and parts extracted from `raw/`.
- `index.md`, `active.md`, `changes.md`, `queue.md`, `decisions.md`: generated views; `log.md`: what the tools wrote, newest last.
- `AGENTS.md`: how agents write and keep the vault. `tools/`: the hooks and scripts. `.claude/skills/`: the skills.

## Credits

Parts of the vault are adapted from [LihFolk Vault V2](https://github.com/lihfolk-cy/v2-vault), used with permission:

- the `vault-lookup` agent, from its `agents/lihfolk-lookup.md`, and the section reads in `search`, from its `_tools/vault.py` and `_tools/build_index.py`;
- the TL;DR each page carries, from its `_tools/build_index.py`;
- the facts lint checks across notes, and its warning on old "as of" stamps, from its `_tools/consistency.py`;
- the with-vs-without benchmark, from its `benchmark/` folder.

## More

- [reference/advanced.md](reference/advanced.md): the status line in full, domains and quiet folders, the plugin's skills, hooks and tools, the git hooks, extractors, the limits of consent, Codex, and projects without the hooks.
- [reference/delivery.md](reference/delivery.md): how rules and pages reach each session, and what each vault tool checks.
- [reference/notes.md](reference/notes.md): the note, page, source and row formats.
- [docs/decisions.md](docs/decisions.md): the settled design choices and why.
