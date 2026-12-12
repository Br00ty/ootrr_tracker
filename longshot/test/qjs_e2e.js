// End to end on QuickJS-ng (the game's script engine): the mod's main script (transpiled from src/main.tsx), its worker,
// Longshot's own UI runtime and kit, over a fake game whose flags come from a player's save. Runs from the repo root:
//   FAKES=longshot/test/fakes qjsrun longshot/test/qjs_e2e.js   (after test/build_e2e.js)
import { host } from "longshot/_host";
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
    if (k === "draw") { const n = op[2].filter((c) => c[0] === "rects").reduce((t, c) => t + c[2], 0); if (n) host.rectsDrawn = n; }
    if (k === "create") nodes.set(id, { host: op[2], props: op[3], parent: 0, text: "", kids: [] });
    else if (k === "text") { const n = nodes.get(id); if (n) n.text = String(op[2]); }
    else if (k === "insert") { const p = nodes.get(id), c = nodes.get(op[2]); if (c) { c.parent = id; if (p && !p.kids.includes(op[2])) p.kids.push(op[2]); } }
    else if (k === "remove" || k === "destroy") { const c = nodes.get(op[2] ?? id); if (c && k === "destroy") nodes.delete(op[2] ?? id); }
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

// the window, from the pause menu
host.pause[0].pressed.fire({});
await frames(10);
const texts = allText();
ok(texts.includes("Kokiri Forest") && texts.includes("Dungeons"), "the window lists the areas");
ok(texts.some((t) => /^Done \d+\/\d+$/.test(t)), `the totals: ${texts.find((t) => /^Done /.test(t))}`);
const canvases = [...nodes.values()].filter((n) => n.host === "Canvas");
ok(canvases.length === 1, "the map canvas");

// the map's picture, made from the game's own texture (the fake romfs reads the uploads' Map folder)
await frames(40);
const drawn = () => host.drawn || [];
const lastDraw = [...nodes].length && (globalThis.__lastDraw || null);
ok(host.store.has("map:1:KokiriForest_Child"), `the Kokiri Forest map's mosaic made and kept (${(host.store.get("map:1:KokiriForest_Child") || "").length} bytes)`);
ok(host.rectsDrawn > 1000, `the map canvas draws its rectangles: ${host.rectsDrawn}`);

// tick a check by hand: press its row
const before = JSON.parse(host.store.get("ootrr"));
const rows = find("Pressable", (t) => / Chest$| Rupee| Pot/.test(t) && !/^OOTRR/.test(t));
ok(rows.length > 0, `check rows in the side list: ${rows.length}`);
if (rows.length) {
  host.onEvents([[rows[0], "press", null]]);
  await frames(5);
  const after = JSON.parse(host.store.get("ootrr"));
  const changed = JSON.stringify(after.done) !== JSON.stringify(before.done) || JSON.stringify(after.ignore) !== JSON.stringify(before.ignore);
  ok(changed, `pressing "${textOf(rows[0])}" ticks or unticks it`);
}

// another area: press Forest Temple in the area list
// (the test's tree keeps children in insert order, not the host's: a row's texts may come in any order)
const ft = find("Pressable", (t) => /^(\d+ )*Forest Temple( \d+)*$/.test(t));
ok(ft.length >= 1, `Forest Temple in the area list (${ft.map(textOf).join(" | ")})`);
// (two live reads later: Follow Link keeps the area the player picked while Link stays where he is)
if (ft.length) { host.onEvents([[ft[0], "press", null]]); await frames(130); }
ok(allText().includes("3F") && allText().includes("B2"), "the Forest Temple's floors");

// Link walks into the Deku Tree: the map follows
host.map = "InsideTheDekuTree"; host.pos = [0, 50, 0];
game.mapLoaded.fire({ frame: host.frame, map: host.map, from: "KokiriForest_Child" });
await frames(20);
ok(allText().some((t) => t === "Deku Tree") && allText().includes("This pin") === false, "follows Link into the Deku Tree");
const side = [...nodes].find(([id, n]) => n.host === "Text" && n.text === "Deku Tree" && nodes.get(n.parent) && nodes.get(n.parent).host !== "Pressable");
ok(!!side, "the side list shows the Deku Tree");

// the Items tab
const tabs = [...nodes].filter(([, n]) => n.host === "Tabs");
ok(tabs.length === 1, "the tabs");
if (tabs.length) { host.onEvents([[tabs[0][0], "change", 1]]); await frames(5); }
const icons = [...nodes.values()].filter((n) => n.host === "Icon");
ok(icons.length > 30, `item tiles with the game's icons: ${icons.length}`);

print(`${fails ? fails + " failed" : "all passed"} (${(nowMs() - t0) | 0} ms, ${host.commits} UI batches)`);
for (const l of host.log) print("log:", JSON.stringify(l));
