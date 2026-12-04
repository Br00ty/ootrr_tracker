"""Builds index.html: src/ui.html with the scripts and data/data.json inlined, one file that runs offline.

One source builds both trackers. src/channel.json says which this branch builds and which OOTRR it follows:
{"channel": "nightly" | "stable", "ootrr": "<version>"}. The nightly tracker (branch nightly, served at /nightly/)
has its own progress key and a NIGHTLY badge; the stable one (branch main) turns away seeds from a newer OOTRR."""
import json, os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
r = lambda p: open(p, encoding="utf-8").read()
page = r("src/ui.html")
for mark, path in (("/*ENGINE*/", "src/engine.js"), ("/*AUTO*/", "src/autotrack.js"), ("/*SEED*/", "src/seed.js"), ("/*TEX*/", "src/texdec.js")):
    page = page.replace(mark, r(path))
# data/data.json is written one entry per line (tools/jsonfmt.py) for readable diffs; the page gets it minified
data = json.dumps(json.loads(r("data/data.json")), separators=(",", ":"))
page = page.replace("/*DATA*/", data.replace("</", "<\\/"))
ch = json.loads(r("src/channel.json"))
if ch["channel"] not in ("nightly", "stable"):
    raise SystemExit("src/channel.json: channel must be nightly or stable")
nightly = ch["channel"] == "nightly"
# {{BUILD}}: this build, for addresses a browser must not answer from an older copy (the popout)
build = __import__("hashlib").sha1(page.encode("utf-8")).hexdigest()[:10]
marks = {
    "{{BUILD}}": build,
    "{{CHANNEL}}": ch["channel"],
    "{{OOTRR}}": ch["ootrr"],
    "{{TITLE}}": "OOTRR Tracker (Nightly)" if nightly else "OOTRR Tracker",
    "{{BADGE}}": f' <span style="color:var(--gold)" title="Follows OOTRR {ch['ootrr']}">NIGHTLY</span>' if nightly else "",
}
for k, v in marks.items():
    page = page.replace(k, v)
open("index.html", "w", encoding="utf-8").write(page)
print("index.html written,", len(page), "bytes")
