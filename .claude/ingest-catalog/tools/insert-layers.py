# Replace a page's "<Effect> layers:" sections (or insert them before the given heading) with a generated block.
import sys
page, block, before = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(page, encoding='utf-8').read(); L = open(block, encoding='utf-8').read().strip() + "\n\n"
j = s.index(before)
i = s.find(" layers: ")
i = s.rfind("\n## ", 0, i) + 1 if 0 <= i < j else j
s = s[:i] + L + s[j:]
open(page, 'w', encoding='utf-8', newline='\n').write(s)
