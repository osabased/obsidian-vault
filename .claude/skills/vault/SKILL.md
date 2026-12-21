---
name: vault
description: "Set the vault's rules on or off, pause or resume automatic hooks, and set autonomy (what agents write unasked, what asks the user first; all projects or one domain), or show what the vault has shown this session. Use on /vault, 'pause/disable/resume the vault', 'rules on/off', or 'stop, start or ask before writing to the vault'."
argument-hint: "[status|pause|resume|rules on|rules off|auto|manual|ask [capability]|corrections|off] [domain]"
---

# Vault

The `autonomy` setting in the vault's untracked `vault.local.json`, over the default in `vault.config.json`, says what agents write on their own:

- `capture`: `auto`, the default, writes what agents capture at once. `manual`: sessions outside the vault folder capture nothing, not even what the user asks for, so the vault grows only through `/ingest` and the user's own edits. Picks are still recorded.
- `askFirst`: the capabilities an agent offers instead, and writes once the user agrees. Empty by default.
  - `rules`: new rules, and new evidence for one.
  - `rule-changes`: rewords, retirements and moves.
  - `pages`: new pages and page edits.
  - `domains`: starting a domain.
  - `upkeep`: every change a subagent makes, the upkeep run's included.

The older words still set it: `corrections` is capture auto; `ask` also asks first for rules, rule-changes and domains; `off` is capture manual. A domain may set its own, which wins for that domain; `global` takes the top level. Sessions in the vault folder follow the setting, but under capture manual they offer each change. Every write made without asking is listed in `changes.md`, and the vault's `undo` tool takes one back.

Rules are opt-in per vault, and off until the user turns them on. While off, no rule reaches a session or is proposed. For `/vault rules on` or `/vault rules off`, or when the user asks to turn rules on or off, call the vault's `autonomy` tool with `rules` set to `on` or `off` and nothing else, then do what it returns and end your reply with the line it prints.

To disable automatic vault pulls and pushes until turned back on (so the vault only runs when explicitly asked), `/vault pause` (or "pause/disable the vault") calls the `autonomy` tool with `paused` set to `on` and nothing else; `/vault resume` (or "resume/re-enable the vault") calls it with `paused` set to `off` and nothing else. Then do what it returns and end your reply with the line it prints.

For `/vault status`, or when the user asks what the vault does in this session, call the vault's `status` tool. Show the user the lines it returns and stop there.

1. **Setting.** Take it from the user's words: `/vault manual`, `/vault ask pages`, or "ask me before you start a domain". `/vault ask` with no capability is the `ask` mode. When they name none, call the vault's `status` tool, tell them the setting it shows for this session, list capture and the capabilities in one line each, and ask what they want. Stop there; their answer is the next message.
2. **Scope.** The setting is for every project unless the user names a domain, or says "here" or "this project", which means the domain the session-start note proposes to. When that is more than one domain, ask which.
3. **Set it.** Call the vault's `autonomy` tool with `capture`, `askFirst` or both, or with `mode` for one of the older words, and with `domain` for one domain; leave `domain` out for every project. `askFirst` replaces the level's list, so to add or drop one capability, read the level's current list in `vault.local.json`, else `vault.config.json`, and send the whole new list. The user agrees to the change at the prompt the tool raises or with a code it asks them to type back: do what it returns. On a refusal, tell the user what it says.
4. **Report.** End your reply with the line it prints.
