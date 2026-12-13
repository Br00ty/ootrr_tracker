// The minimap's door pins with every shuffle the page draws them for, on QuickJS-ng with the fake longshot modules:
// Dungeon Entrance Shuffle (a dungeon door is "?" until Link has been inside), Boss Shuffle (a boss door is "?" until its
// room is known) and Grotto Shuffle (a hole is "?" until Link has gone down it), and each one's pin once it is known.
// The seed: test-grottos.ootrr (OOTRR nightly .65, grottos shuffled) with the dungeon doors of a player's nightly .53
// seed and three child boss doors moved round (test-shuffles.ootrr).
// FAKES=longshot/test/fakes qjsrun longshot/test/qjs_shuffles.js
import { deliver, posted } from "longshot/worker";
globalThis.LISTING = { seed: [] };
await import("../src/worker.js");
const take = () => posted.splice(0);
let fails = 0;
const ok = (c, what) => { print(`${c ? "ok  " : "FAIL"} ${what}`); if (!c) fails++; };

deliver({ t: "init" });
const [ready] = take();
deliver({ t: "load", saved: null, seedFile: "../test/test-shuffles.ootrr" });
const [ld] = take();
ok(!ld.err && ld.total > 0, `the seed loads: ${ld.err || `${ld.total} checks`}`);

// a fresh save: every flag the worker asks for is unset
const names = new Set(ready.want.names);
function read(map, pos, age = "child") {
  for (let i = 0; i < 6; i++) {
    deliver({ t: "read", values: [...names].map((n) => [n, null]), keys: [], where: { map, pos, age } });
    const m = take().pop();
    if (m.t === "want") { for (const n of m.want.names) names.add(n); continue; }
    return m;
  }
  throw new Error("the worker kept asking for flags");
}
const pinsOf = (m) => (m.mini ? m.mini.pins : []);
const qs = (m, kind) => pinsOf(m).filter((p) => (kind ? p[7] === kind : p[7]));
const DOOR = 1, HOLE = 2, BOSS = 3;
const near = (m, u, v) => pinsOf(m).find((p) => Math.hypot(p[0] - u, p[1] - v) < 0.002);

// --- Dungeon Entrance Shuffle: the Deku Tree's door in Kokiri Forest leads into the Shadow Temple
let m = read("KokiriForest_Child", [0, 0, 0]);
ok(m.mini && m.mini.key === "KokiriForest_Child", `Kokiri Forest's minimap: ${m.mini && m.mini.key}`);
const kfQ = qs(m, DOOR);
ok(kfQ.length === 1, `one dungeon door "?" in Kokiri Forest, the Deku Tree's (${kfQ.length}; and ${qs(m, HOLE).length} grotto hole "?": the Storms Grotto)`);
const door = kfQ[0];
// Link goes in: the map he's on is the dungeon behind the door, the Shadow Temple's
read("ShadowTemple", [0, 0, 0]);
m = read("KokiriForest_Child", [0, 0, 0]);
const known = door && near(m, door[0], door[1]);
ok(known && !known[7] && known[3] > 0, `after Link has been in, the door's pin shows the Shadow Temple's checks: ${known ? `${known[3]} left (${known[4]} green, ${known[5]} yellow, ${known[6]} red)` : "gone"}`);
ok(qs(m, DOOR).length === 0, `and no dungeon door "?" is left in Kokiri Forest (${qs(m, DOOR).length})`);

// --- Grotto Shuffle: Kakariko's two holes
m = read("KakarikoVillage_Child", [0, 0, 0]);
const kq = qs(m, HOLE);
ok(kq.length === 2, `two grotto hole "?" pins in Kakariko (${kq.length}; and ${qs(m, DOOR).length} dungeon door: the Bottom of the Well's)`);
// Link drops down the Open Grotto's hole: he stands at its centre, then drops (the page's grottoHold: within 1 unit,
// 0.4 lower than the read before)
const OPEN = [-26.8, 12.4];
read("KakarikoVillage_Child", [OPEN[0], 5, OPEN[1]]);
read("KakarikoVillage_Child", [OPEN[0] + 0.3, 4.2, OPEN[1]]);
// he comes out again and walks off
read("KakarikoVillage_Child", [OPEN[0] + 6, 5, OPEN[1] + 6]);
m = read("KakarikoVillage_Child", [0, 0, 0]);
ok(qs(m, HOLE).length === 1, `after the drop one hole is known, one still "?" (${qs(m, HOLE).length})`);
const both = kq.map((p) => near(m, p[0], p[1]));
ok(both.some((p) => p && !p[7]) || both.some((p) => !p), `the known hole shows its grotto's checks (or nothing, when its grotto has none left): ${JSON.stringify(both.map((p) => p && p.slice(2, 8)))}`);
// the other way in: the map name turns to the grotto's own map while Link stands still at the hole
const REDEAD = [-20.0, 66.0];
read("KakarikoVillage_Child", [REDEAD[0], 5, REDEAD[1]]);
// In this seed the Redead Grotto's hole leads into the HF Open Grotto, whose hole is on Hyrule Field's map: inside,
// the game names Hyrule Field's map while Link's position stays at the hole he went down
read("HyruleField_Child", [REDEAD[0], 5, REDEAD[1]]);
read("KakarikoVillage_Child", [REDEAD[0] + 6, 5, REDEAD[1] + 6]);
m = read("KakarikoVillage_Child", [0, 0, 0]);
ok(qs(m, HOLE).length === 0, `after going down the Redead Grotto's hole too (the map turning while he stands still), no hole "?" is left in Kakariko (${qs(m, HOLE).length})`);

// --- Boss Shuffle: the Deku Tree's boss door leads to King Dodongo. The Deku Tree is behind the Shadow Temple's door
// here, so Link is in it on its own map; its boss room is on B2 (the basement floor the boss checks are pinned on)
m = read("InsideTheDekuTree", [0, -60, 0]);
const bossQ = qs(m);
print(`  Deku Tree minimap: ${m.mini ? m.mini.key : "none"}, ${pinsOf(m).length} pins, ${bossQ.length} "?"`);
// find the floor with the boss door: walk the floors' heights until a "?" shows
let found = null;
for (let y = 20; y >= -80 && !found; y -= 2) {
  const r = read("InsideTheDekuTree", [0, y, 0]);
  if (qs(r).length) found = [y, r];
}
if (found) ok(qs(found[1], BOSS).length === 1, "it is the boss door's (kind 3)");
ok(!!found, `the Deku Tree's boss door is a "?" pin on its floor${found ? ` (${found[1].mini.key})` : ""}`);
if (found) {
  const [y, r] = found;
  const p = qs(r)[0];
  // Link beats the boss behind it: King Dodongo's checks done by hand (the page's bossRoomDone counts the room as known)
  const kd = ld.checks.filter((c) => /King Dodongo/.test(c[0]));
  for (const c of kd) { deliver({ t: "toggle", n: c[0] }); take(); }
  const r2 = read("InsideTheDekuTree", [0, y, 0]);
  const after = near(r2, p[0], p[1]);
  ok(kd.length > 0 && (!after || !after[7]), `with King Dodongo's ${kd.length} checks done the boss door is known (${after ? JSON.stringify(after.slice(2, 8)) : "its pin went: nothing left"})`);
}

print(fails ? `${fails} FAILED` : "all passed");
