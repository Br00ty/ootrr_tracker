# OOTRR Tracker for Longshot

The [OOTRR Tracker](https://br00ty.github.io/ootrr_tracker/) inside the game, as a Longshot mod. Built on REALAZK's
OOTRR randomizer.

- **On the minimap:** the checks still to get, as pins on the game's own minimap (green in logic, yellow out of logic,
  red inaccessible), for the map and floor Link is on.
- **The Location Tracker:** press **F3** (or **OOTRR Tracker** on the pause menu's System page):
  - every area with what's in logic (green), out of logic (yellow) and left;
  - the area's checks, with which age can get them, filters by state, and its dungeon keys (press one to tick or
    untick it);
  - your items, with the game's own icons.
- **On screen:** a line with checks done, how many are in logic, and how many in logic in the area you're in.
  Hide it in the Mods tab (Show the tracker's line on screen).
- **Tracked from the game itself:** the checks you make and the items you get are read from the game's own data each
  second, the same rules the tracker app uses with your save. No helper program.
- **The same logic as the tracker app:** this mod runs the tracker page's own logic code (generated from it), off the
  game's thread.
- **Each save slot keeps its own tracking**, saved with the game's save.

## Install

1. Unzip the download. You get a folder `ootrr-tracker` with `mod.toml` in it.
2. In the Longshot launcher: **Mods → Add mods → Add a folder**, and pick that folder. (Don't add the zip as a file:
   the mod needs a folder you can put your seed in.)
3. Allow what it asks: see what happens in your game, see the items you find, keep its own data, draw on screen, a
   window, a pause menu button, and the key that opens it.
4. Put your seed in: copy the `Seed.ootrr` from your OOTRR seed's mod folder into this mod's `seed` folder. To find
   it, use **Open mods folder** in the launcher: it's `br00ty/ootrr-tracker/seed` there, or the folder you added.
   For an **Archipelago** game, put your `.apootrr` there instead (the one you got for your slot). If your game
   shuffles dungeon entrances, copy the `Seed.ootrr` from the mod OOTRR built for that slot in too: the `.apootrr` has
   no door list, and the tracker takes the doors from that file.

## Settings (Mods tab)

- **Open the tracker:** F3 by default (on a controller, - and the right stick pressed in).
- **Show the tracker's line on screen:** on by default.
- **Follow Link:** the Location Tracker shows the area Link goes into. On by default.
- **Pins on the minimap**, and three sliders to line them up if they sit beside the minimap's spots on your screen.

## Notes

- Script mods are a preview in Longshot (its API 0.x): a Longshot update may need a new version of this mod.
- Grotto, boss and dungeon entrance shuffles: the map hides what's behind a shuffled grotto or boss door, as the
  tracker app does. The app's other extras aren't in this first version (gossip stone hints, Archipelago, item marks).

## For developers

The mod's logic is generated from the tracker page: `node tools/modcore/build.js` writes `src/gen/` and `data/`
from `src/ui.html`, `src/engine.js`, `src/seed.js`, `src/autotrack.js` and `data/data.json`.
`python3 tools/modcore/pack.py` builds and zips the mod. The tests run on QuickJS-ng (Longshot's script engine)
with fake game modules; see `longshot/test/README.md`.
