# OOTRR Tracker for Longshot

The [OOTRR Tracker](https://br00ty.github.io/ootrr_tracker/) inside the game, as a Longshot mod. Built on REALAZK's
OOTRR randomizer.

- **In the game:** press **F3** (or **OOTRR Tracker** on the pause menu's System page) for the tracker's window:
  - every area with what's in logic;
  - the area's map with its pins (green in logic, yellow out of logic, red inaccessible, grey done);
  - the checks under a pin or in the area (press one to tick or untick it);
  - your items, with the game's own icons.
- **On screen:** a line with checks done, how many are in logic, and how many in logic in the area you're in.
  Hide it in the Mods tab (Show the tracker's line on screen).
- **Tracked from the game itself:** the checks you make and the items you get are read from the game's own data each
  second, the same rules the tracker app uses with your save. No helper program.
- **The same logic as the tracker app:** this mod runs the tracker page's own logic code (generated from it), off the
  game's thread.
- **Each save slot keeps its own tracking**, saved with the game's save.
- **The game's own maps:** the mod reads each map's picture from your copy of the game (it ships none) and draws it
  in the tracker's window. A map takes a few seconds the first time it is shown, then shows at once.

## Install

1. Unzip the download. You get a folder `ootrr-tracker` with `mod.toml` in it.
2. In the Longshot launcher: **Mods → Add mods → Add a folder**, and pick that folder. (Don't add the zip as a file:
   the mod needs a folder you can put your seed in.)
3. Allow what it asks: see what happens in your game, see the items you find, keep its own data, draw on screen, a
   window, a pause menu button, the key that opens it, and read the game's own files (for its maps).
4. Put your seed in: copy the `Seed.ootrr` from your OOTRR seed's mod folder into this mod's `seed` folder. To find
   it, use **Open mods folder** in the launcher: it's `br00ty/ootrr-tracker/seed` there, or the folder you added.

## Settings (Mods tab)

- **Open the tracker:** F3 by default (on a controller, - and the right stick pressed in).
- **Show the tracker's line on screen:** on by default.
- **Follow Link:** the map shows the area Link is in. On by default.

## Notes

- Script mods are a preview in Longshot (its API 0.x): a Longshot update may need a new version of this mod.
- Grotto, boss and dungeon entrance shuffles: the map hides what's behind a shuffled grotto or boss door, as the
  tracker app does. The app's other extras aren't in this first version (gossip stone hints, Archipelago, item marks).

## For developers

The mod's logic is generated from the tracker page: `node tools/modcore/build.js` writes `src/gen/` and `data/`
from `src/ui.html`, `src/engine.js`, `src/seed.js`, `src/autotrack.js` and `data/data.json`.
`python3 tools/modcore/pack.py` builds and zips the mod. The tests run on QuickJS-ng (Longshot's script engine)
with fake game modules; see `longshot/test/README.md`.
