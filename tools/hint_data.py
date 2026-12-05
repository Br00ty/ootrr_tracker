#!/usr/bin/env python3
"""Gossip stone hint data for the tracker, from an OOTRR checkout (data/ and randomizer/).

OOTRR picks the 40 stone hints from the seed alone (randomizer/core/src/hints.rs: candidates, pick), so the
tracker can say what each stone says. This copies what that needs into data/data.json under "hints":
  items    the items a hint can name (adv, not a key/map/compass/token kind, not a heart)
  areas    location -> the place a hint names (data/locations.json and free_remake.json "area", with "the"
           where hints.rs adds it)
  prefixes the name prefixes hints.rs falls back on for a location the catalog doesn't have
  shown    the "Progressive" names the hints show (logic/src/spoiler.rs SHOWN)
  stones   the stone labels in the game's text file, sorted (hints.rs labels): hint i goes to stone i
  where    stone -> [[banc, stone position, where Link stands to talk, grotto entrance]] from the game's Banc files
           (the entrance only for the 11 stones in a grotto: the HidingHole_FieldEntranceGo above the nearest
           HidingHole_FieldExitGo at the stone's level; inside a grotto the game keeps Link's map position there)
           (tools/gossip_stones.json, read from the remake's romfs on 2026-11-23)
Usage: hint_data.py <ootrr root> [data.json]"""
import json, os, re, sys

root = sys.argv[1]
out_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', 'data', 'data.json')
rs = open(os.path.join(root, 'randomizer', 'core', 'src', 'hints.rs')).read()
sp = open(os.path.join(root, 'randomizer', 'logic', 'src', 'spoiler.rs')).read()

def strs(name, text):
    m = re.search(r'(?:pub )?const ' + name + r': \[[^\]]*\] = \[(.*?)\];', text, re.S)
    return re.findall(r'"((?:[^"\\]|\\.)*)"', m.group(1))

skip, minor, the = strs('SKIP', rs), strs('MINOR', rs), strs('THE', rs)
pre = strs('PREFIXES', rs)
prefixes = [[pre[i], pre[i + 1]] for i in range(0, len(pre), 2)]
sh = strs('SHOWN', sp)
shown = {sh[i]: sh[i + 1] for i in range(0, len(sh), 2)}

def place_name(a):
    if a in the: return 'the ' + a
    if a == "Outside Ganon's Castle": return "the area outside Ganon's Castle"
    return a

items = json.load(open(os.path.join(root, 'data', 'items.json')))['items']
hint_items = sorted(i['name'] for i in items if i.get('adv') and i.get('kind') not in skip and i['name'] not in minor)
areas = {}
# catalog.rs by_name: the first one with the name; spots/free.rs with_free adds the remake's freestanding spots after
for f in ('locations.json', 'free_remake.json'):
    p = os.path.join(root, 'data', f)
    if not os.path.exists(p): continue
    for l in json.load(open(p))['locations']:
        areas.setdefault(l['name'], place_name(l['area']))
# hints.rs area_of (1.0.0-nightly.47): the menu scrubs scrubs_b/logic.rs adds name their own area first (LOCS)
sb = os.path.join(root, 'randomizer', 'core', 'src', 'scrubs_b', 'logic.rs')
if os.path.exists(sb):
    m = re.search(r'pub const LOCS: \[[^\]]*\] = \[(.*?)\];', open(sb, encoding='utf-8').read(), re.S)
    consts = dict(re.findall(r'pub const (\w+): &str = "((?:[^"\\]|\\.)*)";', open(sb, encoding='utf-8').read()))
    for row in re.findall(r'\(([^()]*(?:\([^()]*\)[^()]*)*)\)', m.group(1) if m else ''):
        parts = re.findall(r'"((?:[^"\\]|\\.)*)"|\b([A-Z][A-Z_]+)\b', row)
        vals = [a or consts.get(b, b) for a, b in parts]
        if len(vals) >= 4: areas[vals[0]] = place_name(vals[3])
flags = json.load(open(os.path.join(root, 'data', 'flags.json')))['flags']
stones = sorted({f['name'].split('.', 1)[1] for f in flags if f.get('name', '').startswith('GossipStoneDisappear.GOSSIP_')})
where = json.load(open(os.path.join(os.path.dirname(__file__), 'gossip_stones.json')))
assert set(stones) == set(where), 'stones without a position: %s' % sorted(set(stones) ^ set(where))

# OOTRR 1.0's hint mix (hints/mix.rs, hints/jokes.rs, from 1.0.0-nightly.40): every item's kind, whether the logic
# values it and its dungeon (slice/data.rs Item), the joke lines, and the mix's item kind lists
kinds = {i['name']: [i.get('kind', ''), 1 if i.get('adv') else 0, i.get('dungeon')] for i in items}
mix_path = os.path.join(root, 'randomizer', 'core', 'src', 'hints', 'mix.rs')
mix = None
if os.path.exists(mix_path):
    mx = open(mix_path).read()
    jk = open(os.path.join(root, 'randomizer', 'core', 'src', 'hints', 'jokes.rs')).read()
    num = lambda n: int(re.search(r'pub const ' + n + r': usize = (\d+);', mx).group(1))
    mix = {'jokes': strs('LINES', jk), 'local': strs('LOCAL', mx), 'junk_kinds': strs('JUNK_KINDS', mx), 'not_junk': strs('NOT_JUNK', mx),
           'skip': skip, 'minor': minor,
           'n': {k: num(k) for k in ('COPIES', 'HERO', 'FOOL', 'ITEMS', 'DOUBLED', 'JUNK', 'JOKES', 'FOOL_SPOTS')}}
    # the playthrough's shop layout (shops/logic.rs extra): goods that also need a bottle, or Bombchu goods that
    # wait for King Dodongo, on a shelf that keeps shop goods
    sj = json.load(open(os.path.join(root, 'data', 'shops.json')))
    mix['shop'] = {'bottle': sj['bottle'], 'bombs': sj['bombs']}

d = json.load(open(out_path))
old = d.get('hints') or {}
# items: the old hint system's list (seeds before 1.0.0-nightly.40), kept as it was: 1.0's SKIP also drops silver
# rupees and more keys, which the older seeds' stones still name. areas: older seeds' location names stay too.
if old.get('items') and mix: hint_items = old['items']
areas = {**areas, **{k: v for k, v in (old.get('areas') or {}).items() if k not in areas}}
d['hints'] = {'items': hint_items, 'areas': areas, 'prefixes': prefixes, 'shown': shown, 'stones': stones, 'where': where, 'kinds': kinds}
if mix: d['hints']['mix'] = mix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import jsonfmt  # one entry per line: readable diffs
jsonfmt.dump(d, out_path)
print('hints: %d items, %d areas, %d stones' % (len(hint_items), len(areas), len(stones)))
