# Longshot mod: where it was left (2026-12-13)

Parked by the user ("lets stop worrying about this mod for now"). Version 0.1.0, nothing released.
The project doc `claude/longshot-mod.md` has the full design. This file is the short list of what's open.

## Works (tested on QuickJS with fake longshot modules; the user played with it)
- Location Tracker on F3: area list, checks with filters, Logic chip, focused-row logic, Items tab (one group at a time).
- Pins on the game's minimap, measured per area from the user's screenshots (`MINI_AT` in src/main.tsx).
  - Pins are pies when a spot mixes states, and "?" for unknown dungeon doors, grotto holes and boss doors.
  - They hide on pause and where the game hides its minimap.
- Seeds: .ootrr, and Archipelago .apootrr. A same-seed .ootrr beside an .apootrr adds its doors and shop deals.

## Open
- **Some .apootrr seeds stop the worker** ("ran past the 10000 ms of CPU", the user's AP_72512094667717754160_P1_Brooty).
  - Loading takes about 21 s under QuickJS for NightLee's and ZOOTRR's .apootrr, about 0.45 s for the others. The time
    is all in `computeNow()` (`setSeed` takes about 30 ms).
  - Likely `ensureWorlds()` → `withRolledDoors` / `withRolledBosses` / `withMixHints`: an AP patch has no door list, so
    the tracker rolls the doors. That is fast with the page's JIT, slow in QuickJS.
  - Not profiled further. Next:
    1. time `core.ensureWorlds()` alone and see which roll runs;
    2. then cache the rolled seed in the save scope (it is kept in S.seed already), or split the work over several
       worker messages, or have the user drop in the slot's Seed.ootrr, whose door list means no roll.
- Minimap spots still to measure: most adult maps, the `_01` story-state pictures (Kakariko, Graveyard, adult LH, ZD,
  ZF, Colossus, adult GV, child KF) and every dungeon floor. One screenshot each: `python3 /tmp/mmfit/one.py <Area_Age> <png>`.
- A shuffled boss door becomes known only once a check in its room is done (as on the page), not when Link walks in.
- Grotto drops are seen from once-a-second reads (plus a read on each map load): a fast drop might be missed.
- Item icons one group at a time and the HUD line: never confirmed in game.
- Mouse hover can't show a check's logic: Longshot gives mods no hover event.

## Tests (from the repo root)
`FAKES=longshot/test/fakes /home/claude/qjs/qjsrun longshot/test/<t>.js` for qjs_parity, qjs_autoparity,
qjs_worker, qjs_shuffles, qjs_apootrr and qjs_e2e. Run `node longshot/test/build_e2e.js` before qjs_e2e. Also tsc.
