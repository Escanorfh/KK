import re
with open('D:\\work\\sarf\\apps\\web\\components\\PermitForm.tsx', 'r') as f:
    content = f.read()

old = 'onChange={(e) => setItem(idx, { itemName: e.target.value })}'
new = 'onChange={(e) => setItems((prev) =>\n                    prev.map((it, i) =>\n                      i === idx ? { ...it, itemName: e.target.value } : it\n                    )\n                  )}'

content = content.replace(old, new)

with open('D:\\work\\sarf\\apps\\web\\components\\PermitForm.tsx', 'w') as f:
    f.write(content)
print('done1')
