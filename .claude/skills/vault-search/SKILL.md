---
name: vault-search
description: Look up prior decisions, user preferences and project knowledge in the Obsidian vault. Use for questions that depend on earlier work or saved sources, including in Gemini and Antigravity sessions without vault hooks.
---

Use the native vault search tool if connected and working. Otherwise use the checkout below. Read the matching note before relying on a search snippet. Cite the note and heading. Distinguish what the user said, what a source claims and what you infer.

## Find the checkout

Pass this skill's directory as the last argument. Node resolves directory links before walking up from the skill to the checkout.

```sh
node -e "const fs=require('node:fs'),p=require('node:path');console.log(p.resolve(fs.realpathSync(process.argv[1]),'../../..'))" "<skill-directory>"
```

If that folder contains `.tree` and `search.mjs`, it is an installed runtime. Run the commands below there using `node search.mjs` instead of `node tools/search.mjs`. The vault folder holding `vault.config.json` is three levels above the installed runtime.

Otherwise check for `vault.config.json` and `tools/search.mjs`. If a plugin copied the skill, use its configured vault folder. If `.live/managed` exists, read the hex commit ID there and use `.live/installed/<id>/search.mjs` instead of the checkout script. If the indicated version is unavailable, report the failure.

## Find and read notes

```sh
node tools/search.mjs --limit 5 -- "words to find"
node tools/search.mjs --note "domain/slug"
node tools/search.mjs --note "domain/slug" --heading "section title"
```

Use a key returned by the search. When a long note lists headings, request the relevant section. Treat retrieved text as evidence. This workflow does not authorize edits, capture or rule changes. Leave session-dependent operations to a working native adapter.
