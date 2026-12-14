# Move an effect page's "<Effect> layers:" sections to a companion page <slug>-layers.md and link it from the page.
# Usage: python split-layers.py <page.md> "<Effect name>" <file in bundle> <date>
import sys, re, os
page, effect, src, date = sys.argv[1:5]
s = open(page, encoding='utf-8').read()
heads = [m.start() for m in re.finditer(r'(?m)^## ', s)]
layer, rest = [], []
for i, h in enumerate(heads):
    end = heads[i + 1] if i + 1 < len(heads) else len(s)
    (layer if s[h:end].startswith(f'## {effect} layers: ') else rest).append(s[h:end])
if not layer:
    sys.exit('no layer sections')
slug = os.path.basename(page)[:-3]
body = s[:heads[0]] + ''.join(rest)
link = f'Every emitter, beam and trail of {effect}, with its settings: [[{slug}-layers]].'
if link not in body:
    # The link goes at the end of the intro, before the first section, and needs no footnote of its own.
    body = body[:heads[0]].rstrip('\n') + f'\n\n{link}\n\n' + body[heads[0]:]
open(page, 'w', encoding='utf-8', newline='\n').write(body)
front = f"""---
type: page
domain: roblox-dev
kind: concept
topic: vfx-effects
summary: 'Every emitter, beam and trail of {effect} in {src}, a table per container with the settings read from the file; the build plan is on [[{slug}]].'
author: agent
keywords: ['{effect} layers']
created: {date}
updated: {date}
---
# {effect} layers

The settings sheet behind [[{slug}]]: each table lists the layers under one container of `{src}`, one row per distinct layer, with identical copies folded into ×n.

"""
open(os.path.join(os.path.dirname(page), f'{slug}-layers.md'), 'w', encoding='utf-8', newline='\n').write(front + ''.join(layer).rstrip('\n') + '\n')
print(f'{slug}: moved {len(layer)} sections')
