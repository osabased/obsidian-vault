# Advanced

The details the README leaves out: the status line, domains, the plugin's parts, the git hooks, the limits of consent, Codex, and projects without the hooks.

## The status line

Each new or resumed session starts with one line, such as `vault: roblox · 12 rules (2 always) · 3 pages · proposals: corrections`: the domains the folder is in, the rules and pages that can reach the session, and when agents propose rules. While rules are off, it shows `rules off` in place of the rule count and mode. Then it names what waits for you, such as `queue 3 (1 unattended)` for review-queue entries that `/lint` walks you through, `2 rules past their version here` for rules whose library this project has moved past, or `no version readers set` when rules name a library but no domain says how to read its version. `vault: no domain here` means only `global` reaches it.

`/obsidian-vault:vault status` prints the start line again, then the rules and pages the vault has shown the session since it started or was last compacted.

## Domains

A domain reaches projects by its `markers`, or by this machine's folders, which go in the untracked `vault.local.json` as `{ "domains": { "<domain>": { "paths": ["<absolute folder>"] } } }`. A session in a project no domain reaches can keep what it learns in `global`, or suggest a domain to you; once you agree, as to a rule, the `domain` tool adds it to the untracked `vault.local.json`, which stays on this machine and out of the repo. A domain you want every clone to have goes in `vault.config.json` by hand. Both files stay yours to edit.

For folders where the domain offer is noise, such as an app's scratch folders, list globs over their absolute paths under `quiet` in `vault.local.json`: sessions there can still keep a rule in `global`, and hear no domain offer.

```json
{ "domains": {}, "quiet": ["C:/Users/me/AppData/Local/SomeApp/**/scratch/**"] }
```

## Plugin

The repo is also a Claude Code plugin with four skills, an agent, the hooks and the vault's tools. In a session opened in this folder the same skills also answer to `/ingest`, `/distill`, `/lint` and `/vault`, the names the session-start reminder uses:

- `/obsidian-vault:ingest` goes through a source with you, a file or a URL whose text it saves, and turns it and what you say about it into pages and rules. `/obsidian-vault:ingest batch` takes in every file in `raw/refs/` no source page names yet, and asks before adding any rule. `/obsidian-vault:ingest import <folder>` takes in a folder of notes, such as another Obsidian vault, a page per note.
- `/obsidian-vault:distill`, typed in a session that taught something worth keeping, writes what it learned into pages at once and proposes each rule as your `autonomy` setting says. What belongs elsewhere, such as steps for a skill or a fact about the project, it names for you.
- `/obsidian-vault:lint` checks the whole wiki and proposes fixes. When it is overdue, the first session of the day outside the vault folder starts upkeep in a background subagent: the parts of `/lint` that need no answer from you, for that session's domains. What it changes is listed in `changes.md` as unattended, with the contradictions it found and didn't fix; what needs you waits in the review queue for your next `/lint`. Add `upkeep` to `askFirst` to have it draft every change instead, or set `lint.upkeep` to `false` in `vault.local.json` to turn it off.
- `/obsidian-vault:vault` sets the vault's autonomy, for every project or one domain: capture `auto` (the default: agents write what they learn at once, each write listed in `changes.md` for the `undo` tool) or `manual` (the vault grows only through `/ingest` and your own edits), and which of rules, rule changes, pages, domains and upkeep ask you first, as `/obsidian-vault:vault manual` or `/obsidian-vault:vault ask pages <domain>`. The older `corrections`, `ask` and `off` still work. Saying it in words works too. `/obsidian-vault:vault status` shows what the vault does in the session.
- `agents/vault-lookup.md` is a Haiku subagent that answers a batch of questions from the vault through the `search` tool alone, reading a short note whole and, in a longer one, only the sections that hold the answer, with a trust label on each number and date. Sessions are told to ask it rather than read pages, which keeps the pages out of their context.
- The hooks deliver the rules and pages to your sessions. `hooks/hooks.json` starts SessionStart, UserPromptSubmit, PreToolUse (edits, a record of each vault tool call, the lookup agent's seed, and a note of each Read of a vault page), Stop and SubagentStart through `hooks/launch.mjs`, which runs the hook from your vault.
- The tools are an MCP server the plugin declares in `.claude-plugin/plugin.json`. `mcp/launch.mjs` runs the server from your vault's copy of `tools/` in `.live/`, and it serves `propose`, `keep`, `autonomy`, `domain`, `pick`, `log`, `undo`, `search` and `status` to your sessions, each running its script in `tools/` with the call's arguments exactly as the agent sent them. A server added with `claude mcp add` instead has no hooks, so each of its calls is refused: install the plugin with `node setup.mjs`.

The plugin has one option, `vault`, the folder of your vault checkout. `node setup.mjs` sets it to the folder it runs in, so to move the vault, run it again from the new folder. To see the option, run `claude plugin configure obsidian-vault@obsidian-vault`. An unset option, a relative path, a folder that isn't a git clone of the vault, one inside Claude Code's plugins folder, which an update replaces, or a hook that cannot load prints `vault <hook> failed: <why>` as a hook error, and the call goes ahead. A vault tool call whose hook failed is refused instead, since the server can't tell which session made it; a server that cannot start prints `vault mcp failed: <why>`.

`ingest` and `lint` run this vault's `tools/` in the working folder, so open a checkout of the vault before using them. `distill` and `vault` work in any session the hooks reach. If `settings.json` still holds the vault's hooks from before the plugin, remove them, or each hook runs twice.

## Git hooks

Sessions run the hooks from a copy of `tools/` as of the last commit, `.live/<tree>/`, which `.live/current` names, so a half-made change to `tools/` never runs in a session. Session start and the tool server make the copy when it is missing, and a new one when the last commit changed `tools/`. A copy's files are never changed once made, so a hook or tool already running finishes on the copy it started from, and the next one runs the new copy. A later rebuild removes a copy an hour after it stopped being current, unless a tool server still running holds it. `node setup.mjs` turns on the vault's git hooks, which make the new copy after each commit as well and run the checks below. Without Claude Code, as for Codex alone, turn them on in the vault folder yourself:

```
git config core.hooksPath .githooks
```

`pre-commit` runs the tests that depend on a changed file (`node test/affected.mjs`), rebuilds the generated files and lints; when the commit changes code or the oxlint rules, it also runs oxlint, refusing the commit where oxlint is missing. It refuses a commit that rewrites, renames or removes a file in `raw/` unless `VAULT_ALLOW_RAW_CHANGES=1` is set. It commits the generated files only when the notes they are built from are all in the commit, so a commit never names a rule you kept out of git. `post-commit` makes the new copy in `.live/` after each commit, and the other hooks run it after a checkout, merge or rebase.

## Extractors

`node tools/extract.mjs` reads a binary source through the extractors `extractors` in the config lists, each a module in `tools/ext/extractors/`. The vault ships `pdftotext`, which reads PDFs with the `pdftotext` program, a page per `[p. N]` anchor. Git for Windows ships the program, as do poppler-utils on Linux and `brew install poppler` on macOS. With no program on the PATH, a PDF's extract line says `failed` and names the error. It also ships `roblox`, which reads `.rbxm` and `.rbxl` files with [Lune](https://github.com/lune-org/lune) 0.10 without running their scripts, and returns their effects, UI, animations, meshes and scripts as rows for the parts catalog. An extractor returns rows by giving `kind: 'catalog'` and `rows` in place of `parts`; `extract.mjs` checks each row against the fields in `tools/lib/catalog.mjs`, refuses a file whose rows hold a key or a line shaped as an instruction to an agent, and writes the rows to `derived/` and the catalog. Extractors are the one part of `tools/ext/` that may run another program, since only `extract.mjs` runs them, never a hook.

## Limits of consent

- Anything that can write `.state/` with a raw shell command can forge the record that ties a tool call to its session, as any raw shell write can; the hooks guard against mistakes, not deliberate workarounds.
- A shell command that drops the agent's session variable can run a vault script for another session, and writes as that session's autonomy setting lets it.
- A `propose` that the agent sends while the same text's `keep` prompt is open reads as declined.
- Claude Code's `dontAsk` mode denies `keep`, and `claude -p` can't approve it, so rules can't be kept there. A host built on the Agent SDK can approve `keep` for you in its `canUseTool` callback.
- Whether a PermissionRequest hook's `allow` skips the prompt for `keep` hasn't been checked.

## Codex

The same hooks run in Codex through `tools/adapters/codex/`. Codex is opt-in: add it to `agents` in `vault.config.json`, as `"agents": ["claude-code", "codex"]`, so lint checks `editTools` and `tools` names against what Codex's hooks see and scripts run from a Codex shell find their session. Then print the hooks and the tool server's registration, and merge them into `~/.codex/hooks.json` and `~/.codex/config.toml` yourself:

```
node tools/agents.mjs codex
```

The command writes nothing, and ends with a `[mcp_servers.vault]` block for `config.toml` that starts the same `mcp/launch.mjs` server. Open `/hooks` in Codex and trust the six vault hooks; Codex skips a hook until you do, and again after its command changes. The commands run `hooks/codex.mjs`, which runs the hook from the vault's copy in `.live/` and makes it at session start as the plugin's hooks do, so trust holds across vault commits. Codex reads the vault's `AGENTS.md` natively, and its skills from `.agents/skills/`, which holds copies of `.claude/skills/` that `node tools/lint.mjs --fix` keeps.

In Codex an offer of a rule ends with a short code, and you agree by typing it in your next message.

What Codex doesn't give the vault, and the vault doesn't work around:

- **Edits** arrive as `apply_patch` patches, one refusal naming every covered file in the patch. Shell writes, a patch run through the shell included, are checked at the end of the turn, in git projects only.
- **Tools.** Codex's PreToolUse sees `apply_patch`, `Bash` and MCP tools, so a `tools` rule can name only an MCP tool. Answers to Codex's question tool are left out of your typed words.
- **The end-of-turn check** reaches the model as a new prompt, not as context. The vault keeps that prompt out of your typed words.
- **Failures.** A hook that fails is marked failed and the call goes on. The vault logs it in `.state/errors.log` and names it at the next session start. A vault tool call the hook didn't record is refused by the server anyway.
- **Consent.** Codex's own approval prompt for an MCP tool plays no part in whether a rule is kept. An offer ends with a four-character code, and the rule is kept only when your next message, and no other since the offer, holds the code, after a reply of the agent's that showed the offer. Codex fixes its tool list when it connects, so restart it after the vault's tools change.
- **Context size.** `additionalContextLimit` counts tokens by Codex's own estimate, and Codex saves longer context to a file with a preview.
- **Untrusted hooks** don't run, and the vault can't tell.
- **The status line** isn't shown, since the vault doesn't know whether Codex shows a hook's `systemMessage`. Ask the agent for the vault's `status` tool, which prints it.

## T3

Use the instructions for the provider running the session. For Codex, see [Codex](#codex) and check whether the vault hooks and tools are active in that session. The vault ships no separate T3 adapter.

Without hooks, use the [vault-search skill](../.claude/skills/vault-search/SKILL.md) and follow the vault's `AGENTS.md`. The [osaskills installer](https://github.com/osabased/osaskills#native-skills-in-codex-antigravity-and-t3) links the vault skills directly to their source and can register both skill directories with Antigravity. From the vault folder, run `node tools/search.mjs "<words>"` and read the matching notes under `wiki/`. Do not assume that automatic rule delivery or session capture is active.

## Projects without the hooks

For a project where the vault's hooks don't run, such as a machine without them or a repo other people's agents read, add `"compile": ["codex"]` to its domain in `vault.local.json`, or in `vault.config.json` for a domain the repo ships, and run:

```
node tools/compile.mjs <project>
```

It writes the domain's `always`, file-glob and keyword rules, and global's, into a marked section of the project's `AGENTS.md`, and keeps the rest of the file byte for byte. Run it again when the rules change: `node tools/lint.mjs` warns on a section that is missing or stale in a folder the domain lists under `paths`. Compile refuses a section edited by hand, so change the rules in the vault, not the section. Opt in only where the hooks don't run, since a session with trusted Codex hooks would get the rules twice. A compiled section has no refusal and retry, `triggers`, once-per-session delivery, proposing, pages, namespace globs or `tools` rules.
