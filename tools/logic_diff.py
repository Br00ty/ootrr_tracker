#!/usr/bin/env python3
"""Decides whether a new OOTRR build changed only the logic, so the automatic logic update may apply it.

    python tools/logic_diff.py <old data.json> <new data.json> [src/seed.js]

The automatic job (.github/workflows/ootrr-logic.yml) keeps the Nightly tracker's logic the same as OOTRR's.
Everything else stays a manual update (claude/nightly-branch.md in the project): new or changed settings, checks,
names, save keys, pools, hints. So this passes (exit 0) only when:
  - the only parts of data.json that changed are the logic ones (LOGIC below; "generator" always changes), and
  - no changed rule touches one of the tracker's own fixes in seed.js (OWN_RULES, AGE_ONLY, EXIT_AND,
    EXTRA_EXITS): the policy is that OOTRR's new rule wins there, which a person has to look at.
Otherwise it exits 1. Either way it prints what changed (Markdown, for the commit or the issue).
"""
import json, re, sys

LOGIC = {'regions', 'helpers', 'patches', 'groups', 'root', 'settings', 'shop_rules'}
IGNORE = {'generator'}

old_path, new_path = sys.argv[1], sys.argv[2]
seed_js = open(sys.argv[3], encoding='utf-8').read() if len(sys.argv) > 3 else ''
A = json.load(open(old_path, encoding='utf-8'))
B = json.load(open(new_path, encoding='utf-8'))

out, manual = [], []
other = sorted(k for k in set(A) | set(B) if k not in LOGIC | IGNORE and A.get(k) != B.get(k))
if other:
    manual.append('Parts other than the logic changed: ' + ', '.join(f'`{k}`' for k in other) + '. That needs the manual update.')


def regions(d):
    return {r['n']: r for r in d.get('regions', [])}


RA, RB = regions(A), regions(B)
locs, exits, events = {}, {}, {}
for n in sorted(set(RA) | set(RB)):
    a, b = RA.get(n, {}), RB.get(n, {})
    if a == b:
        continue
    if not a or not b:
        out.append(f'- Region **{n}** {"added" if b else "removed"}')
    for kind, store in (('l', locs), ('x', exits), ('e', events)):
        for k in sorted(set(a.get(kind) or {}) | set(b.get(kind) or {})):
            x, y = (a.get(kind) or {}).get(k), (b.get(kind) or {}).get(k)
            if x != y:
                store[(n, k)] = (x, y)

HA, HB = A.get('helpers', {}), B.get('helpers', {})
if isinstance(HA, list):  # older exports kept helpers as a list of [name, rule]
    HA, HB = dict(map(tuple, HA)), dict(map(tuple, HB))
helpers = {k: (HA.get(k), HB.get(k)) for k in sorted(set(HA) | set(HB)) if HA.get(k) != HB.get(k)}
settings = {k: (A.get('settings', {}).get(k), B.get('settings', {}).get(k))
            for k in sorted(set(A.get('settings', {})) | set(B.get('settings', {})))
            if A.get('settings', {}).get(k) != B.get('settings', {}).get(k)}
patches_changed = A.get('patches') != B.get('patches')


def short(r):
    r = ' '.join(str(r).split()) if r is not None else '(none)'
    return r if len(r) < 160 else r[:157] + '...'


for title, store in (('Checks', locs), ('Ways between regions', exits), ('Events', events)):
    if store:
        out.append(f'\n**{title}** ({len(store)})')
        for (n, k), (x, y) in store.items():
            where = f'{n} → {k}' if title != 'Checks' else f'{k} ({n})'
            out.append(f'- {where}: `{short(x)}` → `{short(y)}`')
if helpers:
    out.append(f'\n**Helpers** ({len(helpers)})')
    out += [f'- {k}: `{short(x)}` → `{short(y)}`' for k, (x, y) in helpers.items()]
if settings:
    out.append(f'\n**Logic settings** ({len(settings)})')
    out += [f'- {k}: `{x}` → `{y}`' for k, (x, y) in settings.items()]
    manual.append('Logic settings changed (' + ', '.join(settings) + '): check `Seed.logicSwitches` against OOTRR\'s `slice/support.rs`.')
if patches_changed:
    out.append('\n**Patches** changed (logic switch rule sets)')


# the tracker's own fixes: names the rules in seed.js touch
def keys_of(block):
    m = re.search(r'const ' + block + r' = \{(.*?)\n  \};', seed_js, re.S)
    return m.group(1) if m else ''


own_locs = set(re.findall(r'^\s*"([^"]+)":', keys_of('OWN_RULES') + '\n' + keys_of('AGE_ONLY'), re.M))
own_exits = set()
for block in ('EXIT_AND', 'EXTRA_EXITS'):
    for region, inner in re.findall(r'"([^"]+)":\s*\{([^{}]*)\}', keys_of(block)):
        own_exits |= {(region, t) for t in re.findall(r'"([^"]+)":', inner)}
touched = sorted({k for (_, k) in locs if k in own_locs} | {f'{n} → {k}' for (n, k) in exits if (n, k) in own_exits})
if touched:
    manual.append('OOTRR changed rules the tracker has its own fix for: ' + ', '.join(touched) + '. OOTRR\'s new rule wins (the policy), so drop or redo our fix by hand.')

if not (locs or exits or events or helpers or settings or patches_changed or other):
    out.append('No logic changes.')
print('\n'.join(out))
if manual:
    print('\n**Needs the manual update:**')
    print('\n'.join(f'- {m}' for m in manual))
sys.exit(1 if manual else 0)
