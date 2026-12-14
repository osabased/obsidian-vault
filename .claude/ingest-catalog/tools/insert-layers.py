# Replace a page's "## <Effect> layers:" sections (or insert them before the given heading) with a generated block.
# Only a heading line marks an old block: the words " layers: " in prose (an intro's "All layers: ...") are left alone.
import re, sys
page, block, before = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(page, encoding='utf-8').read(); L = open(block, encoding='utf-8').read().strip() + "\n\n"
j = s.index(before)
m = re.search(r'^## .* layers: ', s[:j], re.M)
i = m.start() if m else j
s = s[:i] + L + s[j:]
open(page, 'w', encoding='utf-8', newline='\n').write(s)
