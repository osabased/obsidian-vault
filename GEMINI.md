@AGENTS.md

# Gemini CLI

Follow [AGENTS.md](AGENTS.md). Use the [vault-search skill](.claude/skills/vault-search/SKILL.md) for lookup. Skill discovery does not enable capture or session hooks.

## Using the vault manually

- Read `index.md` and relevant notes under `wiki/` before relying on vault knowledge. If the index is stale, search the notes directly.
- Search with `node tools/search.mjs "<words>"`; read the matching page before answering.
- To save a learning, follow `AGENTS.md` and `reference/notes.md`. Do not invent a tool session or write records to `raw/` as though a vault tool captured them.
- The interactive slash commands and hooks described in `README.md` are Claude Code features. Codex has a separate adapter; Gemini currently has no adapter.
