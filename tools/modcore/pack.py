"""Builds the OOTRR Tracker mod for Longshot (longshot/) and zips it as a folder mod.

Usage: python3 tools/modcore/pack.py [out folder]   (from the repository root)
The zip holds one folder, ootrr-tracker/, with mod.toml in it: players unzip it and add the folder in the launcher
(Mods > Add mods > Add a folder). It is not a package (.lsmod): the mod needs a folder of its own that the player can
put the seed in (seed/) and the game's map pictures (maps/), and a package is unpacked into Longshot's cache.
"""
import os, re, subprocess, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MOD = os.path.join(ROOT, "longshot")
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "dist")

subprocess.run(["node", "tools/modcore/build.js"], cwd=ROOT, check=True)
version = re.search(r'^version = "([^"]+)"', open(os.path.join(MOD, "mod.toml")).read(), re.M).group(1)
os.makedirs(OUT, exist_ok=True)
dest = os.path.join(OUT, f"ootrr-tracker-longshot-{version}.zip")
SKIP_DIRS = {"test", "types", "node_modules"}
SKIP_FILES = {"tsconfig.json", ".gitignore"}
n = 0
with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
    for folder, dirs, files in os.walk(MOD):
        rel = os.path.relpath(folder, MOD)
        dirs[:] = sorted(d for d in dirs if not (rel == "." and d in SKIP_DIRS) and not d.startswith("."))
        for f in sorted(files):
            if f in SKIP_FILES or f.startswith("."):
                continue
            # the player's own files stay out: seeds and the game's map pictures
            if rel in ("seed", "maps") and f != "README.txt":
                continue
            path = os.path.join(folder, f)
            name = "ootrr-tracker/" + os.path.relpath(path, MOD).replace(os.sep, "/")
            z.write(path, name)
            n += 1
print(f"{dest}: {n} files, {os.path.getsize(dest)} bytes")
