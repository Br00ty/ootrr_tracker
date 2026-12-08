"""Every location name of OOTRR's logic export (tools/out/logic.json: the regions and the switches' regions), one per
line, for the exports that read names on stdin (vanilla_dump, hint_areas)."""
import json, sys
L = json.load(open(sys.argv[1] if len(sys.argv) > 1 else 'tools/out/logic.json'))
seen = []
def add(regs):
    for r in regs:
        for k in (r.get('locations') or {}):
            if k not in seen: seen.append(k)
add(L['regions'])
for regs in L['switch_regions'].values(): add(regs)
print('\n'.join(seen))
