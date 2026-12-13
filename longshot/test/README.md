# The mod's tests

They run on QuickJS-ng, Longshot's own script engine, built from Longshot's `third_party/quickjs-ng` with a small
runner (`qjsrun`: modules, JSON imports, `print`, `readFile`, `nowMs`; with `FAKES=<dir>` the `longshot/...` modules
come from `<dir>/longshot/...js`). Run them from the repository root after `node tools/modcore/build.js`, with a seed
in `longshot/seed/test-grottos.ootrr` (a copy of `tools/seeds/grottos.ootrr`).

| Test | What it checks |
|---|---|
| `qjs_parity.js` | the generated core against the tracker page itself (`page_dump.js` writes the page's results with Playwright): every check's state, 11 seeds × 3 item sets × with and without ticked checks |
| `qjs_autoparity.js` | auto-tracking from flags read by name (the mod's way) against reading the whole save (the page's), on players' saves from bug reports; it also writes `data/flagbook.json` |
| `qjs_worker.js` | the worker with fake `longshot/worker`, `log`, `files`: init, a seed, reads, a tick, map views |
| `qjs_e2e.js` | everything together (the minimap's pins, the Location Tracker, ticks, filters, Follow Link, the items): `src/main.tsx` (transpiled by `build_e2e.js`), the worker, Longshot's own UI runtime and kit (`game/modapi/ui`), over a fake game whose flags are a player's save |

Type checks: `tsc -p longshot/tsconfig.json` against Longshot's UI types and `test/types/longshot-min.d.ts` (the
parts of the API the mod uses, written from Longshot's reference; `Longshot.exe mod types` writes the game's own).

## qjs_shuffles.js
The minimap's door pins with Dungeon Entrance, Boss and Grotto Shuffle: a dungeon door, boss door or grotto hole is a
"?" until Link has been through, then a pin with the checks behind it. Its seed, `test/test-shuffles.ootrr` (not in
git, like the other seeds), is seed/test-grottos.ootrr with the dungeon doors of a nightly .53 seed added and three
child boss doors moved round ("Boss Door Deku Tree": "Dodongos Cavern", "Boss Door Dodongos Cavern": "Jabu Jabus
Belly", "Boss Door Jabu Jabus Belly": "Deku Tree").
