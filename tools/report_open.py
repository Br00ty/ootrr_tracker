"""Open a player's bug report file (Tracker Settings > Save bug report file) for a look.

    python tools/report_open.py <report.json> [out folder]

Prints what's in it (page, OOTRR, app, live and room state, the last ticks) and writes beside it, in the out folder
(default: report name without .json):
  progress.sav  the last save the tracker read (load it with Load saves, or Auto.peek in a script)
  seed.json     the tracker's stored seed (S.seed)
  state.json    the tracker's whole state with the seed, ready for localStorage (key ootrr-tracker-v1, or
                ootrr-tracker-nightly-v1 for the nightly page), so a headless page shows exactly what the player saw
"""
import base64, json, os, sys

src = sys.argv[1]
r = json.load(open(src, encoding="utf-8"))
if r.get("kind") != "ootrr-tracker-report":
    raise SystemExit("not a tracker report file")
out = sys.argv[2] if len(sys.argv) > 2 else os.path.splitext(src)[0]
os.makedirs(out, exist_ok=True)
if r.get("save"):
    open(os.path.join(out, "progress.sav"), "wb").write(base64.b64decode(r["save"]))
json.dump(r.get("seed"), open(os.path.join(out, "seed.json"), "w"))
json.dump({**r["state"], "seed": r.get("seed")}, open(os.path.join(out, "state.json"), "w"))
sd = r.get("seed") or {}
print(f"made {r['made']} · page {r['page']} · OOTRR {r['ootrr']} · build {r['build']} · app {r.get('app')}")
print(f"seed {sd.get('seed')} · generator {sd.get('generator')} · AP {bool(sd.get('ap'))}")
lv = r.get("live") or {}
print(f"live on={lv.get('on')} err={lv.get('err')!r} last read {lv.get('read')} · watch {r.get('watch')}")
print(f"room {r.get('archipelago', {}).get('state')} · {len(r.get('archipelago', {}).get('checked') or [])} checked")
print(f"last save read: {r.get('saveInfo')}")
st = r["state"]
print(f"done by hand {len(st.get('done', {}))} · auto {len(st.get('auto', {}).get('done', {}))} · unticked by hand {len(st.get('ignore', {}))}")
print("last 25 log lines:")
for x in (r.get("log") or [])[-25:]:
    print("  ", x.get("t"), x.get("what"), x.get("check", ""), x.get("from", ""), x.get("slot", ""))
print("written to", out)
