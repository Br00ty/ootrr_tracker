// End to end on QuickJS-ng (the game's script engine): the mod's main script (transpiled from src/main.tsx), its worker,
// Longshot's own UI runtime and kit, over a fake game whose flags come from a player's save. Runs from the repo root:
//   FAKES=longshot/test/fakes qjsrun longshot/test/qjs_e2e.js   (after test/build_e2e.js)
import { host } from "longshot/_host";
import * as W from "longshot/worker";
import * as game from "longshot/game";
import { save } from "longshot/storage";
import { pump } from "longshot/worker";
import Auto from "../src/gen/autotrack.js";

globalThis.MOD_DIR = "longshot";
globalThis.UI_RUNTIME = "/home/claude/magicbean/longshot/game/modapi/ui/runtime.js";
globalThis.LISTING = { seed: ["seed/test-grottos.ootrr", "seed/README.txt"], maps: ["maps/README.txt"] };

let fails = 0;
const ok = (cond, what) => { print(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) fails++; };

// the UI tree as the host holds it: nodes, their parents, their texts
const nodes = new Map();   // id -> { host, props, parent, text, kids: [] }
function applyOps() {
  for (const op of host.ops.splice(0)) {
    const [k, id] = op;
    if (k === "draw") { const n = op[2].filter((c) => c[0] === "circle").length; host.lastCircles = n; if (n) { host.circles = n; host.lastDraw = op[2]; } }
    if (k === "create") nodes.set(id, { host: op[2], props: op[3], parent: 0, text: "", kids: [] });
    else if (k === "text") { const n = nodes.get(id); if (n) n.text = String(op[2]); }
    else if (k === "insert") { const p = nodes.get(id), c = nodes.get(op[2]); if (c) { c.parent = id; if (p && !p.kids.includes(op[2])) p.kids.push(op[2]); } }
    else if (k === "remove") { const gone = (i) => { const n = nodes.get(i); if (!n) return; nodes.delete(i); n.kids.forEach(gone); const p = nodes.get(n.parent); if (p) p.kids = p.kids.filter((x) => x !== i); }; gone(id); }
  }
}
const textOf = (id) => { const n = nodes.get(id); if (!n) return ""; return [n.text, ...n.kids.map(textOf)].filter(Boolean).join(" "); };
const allText = () => [...nodes.values()].map((n) => n.text).filter(Boolean);
const find = (hostName, pred) => [...nodes].filter(([id, n]) => n.host === hostName && pred(textOf(id), n)).map(([id]) => id);

async function frames(n) {
  for (let i = 0; i < n; i++) {
    host.frame++;
    const now = host.frame / 60;
    game.frame.fire({ frame: host.frame, dt: 1 / 60 });
    for (const t of [...host.timers]) if (now >= t.next) { t.next = now + t.every; t.fn(); }
    game.update.fire({ frame: host.frame, dt: 1 / 60 });
    await pump();
    if (host.flush) { const f = host.flush; host.flush = null; f(); }
    applyOps();
  }
}

// a player's save, as flags by name and done placements
const rep = JSON.parse(readFile("/mnt/user-data/uploads/e79a5f0a-ootrr-tracker-report-2026-12-12T15-16-43.json"));
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function unb64(s) { const out = new Uint8Array((s.length * 3) >> 2); let o = 0, acc = 0, bits = 0; for (const ch of s) { const v = B64.indexOf(ch); if (v < 0) continue; acc = (acc << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; } } return out.subarray(0, o); }
const full = Auto.peek(unb64(rep.save).buffer);
const byHash = new Map([...full.rows]);
// the fake game answers a flag by name from the save's rows (by its hash), and a placement from its key list
const realGetMany = game.flags.getMany;
game.flags.getMany = (names) => { realGetMany(names); return names.map((n) => { const v = byHash.get(Auto.murmur3(n)); return v === undefined ? null : v | 0; }); };
for (const k of full.keys) host.done.add(BigInt(k).toString(16).padStart(16, "0"));

const t0 = nowMs();
await import("../src/.e2e-main.js");
await frames(3);
ok(host.pause.length === 1 && host.pause[0].label === "OOTRR Tracker", "a pause menu button");
ok(host.actions.has("open"), "the open key's action");

// into a save: slot 0, child Link in Kokiri Forest
host.slot = 0; host.mode = "play"; host.map = "KokiriForest_Child"; host.age = "child"; host.pos = [-10, 0, 40];
save.loaded.fire({ slot: 0 });
await frames(90);
const hud = allText().find((t) => t.startsWith("OOTRR "));
ok(!!hud, `the HUD line: ${hud}`);
ok(host.store.has("ootrr"), `the tracker's state kept with the slot (${(host.store.get("ootrr") || "").length} bytes)`);
const kept = JSON.parse(host.store.get("ootrr") || "{}");
ok(kept.seedFile === "test-grottos.ootrr", "the slot remembers its seed file");
ok(Object.keys((kept.auto || {}).done || {}).length > 100, `checks ticked from the game: ${Object.keys((kept.auto || {}).done || {}).length}`);

// the minimap's pins: a canvas over the corner, drawing circles
const circles = () => host.circles || 0;
ok(circles() > 0, `pins drawn on the minimap (in logic, the default): ${circles()}`);
ok(host.lastDraw.some((c) => c[0] === "text" && c[3] === "?"), "the Storms Grotto's hole (Grotto Shuffle in this seed) is a \"?\" pin");
// A spot whose checks are in more than one state is a pie, as on the page: one wedge (a path) per state shown, clockwise
// from the top, then the ring. The test's seed and save have no such spot, so a result is doctored: one pin of 1 green,
// 1 yellow and 2 red, and one of 2 green and 1 red.
{ const r = JSON.parse(JSON.stringify(W.lastResult));
  const [u, v] = r.mini.pins[0];
  r.mini.pins = [[u, v, "g", 4, 1, 1, 2, 0], [u + 0.05, v, "g", 3, 2, 0, 1, 0]];
  const wedges = () => host.lastDraw.filter((c) => c[0] === "path").length;
  for (const [show, want] of [[0, 0], [1, 2], [2, 3 + 2]]) {
    host.settings.mini_show = show;
    W.toMod_(r); await frames(2);
    ok(wedges() === want, `"which pins" ${show}: ${want} wedges (${wedges()}): ${show === 0 ? "green only, plain dots" : show === 1 ? "green and yellow: the first pin a pie, the second plain green" : "every state: a three-part and a two-part pie"}`);
  }
  print("DRAW " + JSON.stringify(host.lastDraw));
  host.settings.mini_show = 0; await frames(80); }
const shown = () => host.lastCircles || 0;
const pinsBefore = shown();
host.mode = "paused"; game.paused.fire({ frame: host.frame, paused: true, game: true, mod: false }); await frames(1);
ok(pinsBefore > 0 && shown() === 0, `the pins go away the frame the game pauses (${pinsBefore} -> ${shown()})`);
host.mode = "play"; game.paused.fire({ frame: host.frame, paused: false, game: false, mod: false });
await frames(1);
ok(shown() === pinsBefore, `and come back the frame it runs again (${shown()})`);
game.flagChanged.fire({ frame: host.frame, flag: "MapIconDeactivateByAreaActor", value: 1, previous: 0 }); await frames(1);
ok(shown() === 0, "the pins go where the game hides its minimap");
game.flagChanged.fire({ frame: host.frame, flag: "MapIconDeactivateByAreaActor", value: 0, previous: 1 }); await frames(1);
ok(shown() === pinsBefore, "and come back with it");

// the window, from the pause menu
host.pause[0].pressed.fire({});
await frames(10);
const texts = allText();
ok(texts.includes("Kokiri Forest") && texts.includes("Dungeons"), "the window lists the areas");
ok(texts.some((t) => /^Done \d+\/\d+$/.test(t)), `the totals: ${texts.find((t) => /^Done /.test(t))}`);
ok(texts.some((t) => /^In logic \d+$/.test(t)) && texts.some((t) => /^Done \d+$/.test(t)), "the filter chips with their counts");
ok(texts.includes("Child") || texts.includes("Adult"), "the age tags on checks");

// tick a check by hand: press its row
const before = JSON.parse(host.store.get("ootrr"));
const rows = find("Pressable", (t) => / Chest| Rupee| Pot/.test(t) && !/^OOTRR/.test(t));
ok(rows.length > 0, `check rows in the list: ${rows.length}`);
if (rows.length) {
  host.onEvents([[rows[0], "press", null]]);
  await frames(5);
  const after = JSON.parse(host.store.get("ootrr"));
  const changed = JSON.stringify(after.done) !== JSON.stringify(before.done) || JSON.stringify(after.ignore) !== JSON.stringify(before.ignore);
  ok(changed, `pressing "${textOf(rows[0])}" ticks or unticks it`);
}

// the Done filter: off at first, on shows the done ones
const doneChip = find("Pressable", (t) => /^(Done \d+)$/.test(t.trim()) || /Done \d+/.test(t) && t.split(" ").length <= 3);
ok(doneChip.length >= 1, "the Done chip");

// another area: press Forest Temple in the area list
// (the test's tree keeps children in insert order, not the host's: a row's texts may come in any order)
const ft = find("Pressable", (t) => /Forest Temple/.test(t) && !/Chest|Key|GS|Heart/.test(t));
ok(ft.length >= 1, `Forest Temple in the area list (${ft.map(textOf).join(" | ")})`);
// (two live reads later: Follow Link keeps the area the player picked while Link stays where he is)
if (ft.length) { host.onEvents([[ft[0], "press", null]]); await frames(130); }
ok(allText().some((t) => /^Small Keys \d+\/5/.test(t)), "the Forest Temple's keys in its header");

// the Logic chip: every row's logic under it (the page's describe(): region, rule, ways in), asked of the worker once
const logicChip = find("Pressable", (t) => t.trim() === "Logic");
ok(logicChip.length === 1, "the Logic chip");
if (logicChip.length) { host.onEvents([[logicChip[0], "press", null]]); for (let i = 1; i <= 30; i++) { await frames(1); if (allText().some((t) => /^Region: /.test(t))) { print(`  (logic shown ${i} frames after the press)`); break; } } await frames(10); }
const regions = allText().filter((t) => /^Region: /.test(t));
ok(regions.length > 3 && regions.some((t) => /Forest Temple/.test(t)), `with Logic on, each Forest Temple row has its logic: ${regions.length} regions (${regions[0]})`);
{ const c = find("Pressable", (t) => t.trim() === "Logic"); if (c.length) { host.onEvents([[c[0], "press", null]]); await frames(30); } }
ok(!allText().some((t) => /^Region: /.test(t)), "and off again");
// the row the keys or pad are on shows its logic anyway
{ const rows = find("Pressable", (t, n) => n.props && /^check:/.test(n.props.focusKey || ""));
  if (rows.length) { host.onEvents([[rows[0], "focus", null]]); await frames(30); }
  ok(rows.length && allText().filter((t) => /^Region: /.test(t)).length === 1, `a focused row shows its logic (${allText().filter((t) => /^Region: /.test(t)).join(" | ") || "none"})`);
  if (rows.length) { host.onEvents([[rows[0], "blur", null]]); await frames(30); }
  ok(!allText().some((t) => /^Region: /.test(t)), "and not once the focus leaves it"); }

// Link walks into the Deku Tree: the list follows
host.map = "InsideTheDekuTree"; host.pos = [0, 50, 0];
game.mapLoaded.fire({ frame: host.frame, map: host.map, from: "KokiriForest_Child" });
await frames(20);
// (its header: the area and how many are done; done ones are hidden by the Done filter)
ok(allText().includes("Deku Tree") && allText().some((t) => /^\d+\/\d+ done$/.test(t)) && allText().some((t) => /^Deku Tree /.test(t)), "follows Link into the Deku Tree");

// the Items tab
const tabs = [...nodes].filter(([, n]) => n.host === "Tabs");
ok(tabs.length === 1, "the tabs");
if (tabs.length) { host.onEvents([[tabs[0][0], "change", 1]]); await frames(5); }
const icons = [...nodes.values()].filter((n) => n.host === "Icon");
ok(icons.length > 15 && icons.length < 40, `item tiles with the game's icons, one group at a time: ${icons.length}`);

print(`${fails ? fails + " failed" : "all passed"} (${(nowMs() - t0) | 0} ms, ${host.commits} UI batches)`);
for (const l of host.log) print("log:", JSON.stringify(l));
