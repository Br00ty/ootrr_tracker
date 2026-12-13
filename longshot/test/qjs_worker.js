// The worker on QuickJS-ng with fake longshot modules: init, load a seed, reads from a player's save (as flags by name),
// a tick by hand, a map view. FAKES=longshot/test/fakes qjsrun longshot/test/qjs_worker.js
import { deliver, posted } from "longshot/worker";
import Auto from "../src/gen/autotrack.js";
globalThis.LISTING = { seed: ["seed/test-grottos.ootrr"] };
await import("../src/worker.js");
const take = () => posted.splice(0);
const t0 = nowMs();
deliver({ t: "init" });
let [ready] = take();
print(`ready in ${(nowMs() - t0) | 0} ms: ${ready.tiles.length} tiles, ${ready.overworld.length} + ${ready.dungeons.length} areas, seeds ${ready.seeds}, want ${ready.want.names.length} flags ${ready.want.keys.length} placements`);
const t1 = nowMs();
deliver({ t: "load", saved: null, seedFile: "test-grottos.ootrr" });
let [r] = take();
print(`load: ${r.t} ${r.err || ""} seed ${r.seed && r.seed.seed} ${r.total} checks, in logic ${r.all.g}, ${(nowMs() - t1) | 0} ms; keep ${!!r.keep}`);
// a read: every flag the worker wants, from a player's save, with the done placements
const rep = JSON.parse(readFile("/mnt/user-data/uploads/e79a5f0a-ootrr-tracker-report-2026-12-12T15-16-43.json"));
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function unb64(s) { const out = new Uint8Array((s.length * 3) >> 2); let o = 0, acc = 0, bits = 0; for (const ch of s) { const v = B64.indexOf(ch); if (v < 0) continue; acc = (acc << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; } } return out.subarray(0, o); }
const full = Auto.peek(unb64(rep.save).buffer);
const names = new Set(ready.want.names), keys = new Set(ready.want.keys);
let reads = 0, res = null;
for (; reads < 5; reads++) {
  const t = nowMs();
  deliver({ t: "read", values: [...names].map((n) => [n, full.val(n) ?? null]), keys: [...keys].filter((k) => full.keys.has(k)), where: { map: full.map, pos: full.pos } });
  const [m] = take();
  print(`read ${reads + 1}: ${m.t} in ${(nowMs() - t) | 0} ms` + (m.t === "want" ? ` (${m.want.names.length} more flags, ${m.want.keys.length} placements)` : `: done ${m.all.done}/${m.total}, in logic ${m.all.g}, items ${Object.keys(m.have).length}`));
  if (m.t === "want") { for (const n of m.want.names) names.add(n); for (const k of m.want.keys) keys.add(k); continue; }
  res = m; break;
}
print(`result size ${JSON.stringify(res).length} bytes; keep ${JSON.stringify(res.keep || {}).length} bytes`);
deliver({ t: "toggle", n: res.checks.find((c) => c[3] === "g")[0] });
const [tg] = take(); print(`toggle: done ${tg.all.done}`);
const t2 = nowMs(); deliver({ t: "map", area: "Kokiri Forest" }); const [mv] = take();
print(`map Kokiri Forest: ${mv.key}, ${mv.pins.length} pins, ${mv.loose.length} without a pin (${(nowMs() - t2) | 0} ms)`);
deliver({ t: "map", area: "Forest Temple" }); const [mf] = take(); print(`map Forest Temple: ${mf.key} floors ${mf.floors} pins ${mf.pins.length}`);
// the minimap's pins in a place with grotto holes (Grotto Shuffle in this seed): a hole not gone down is a "?" pin
{ const read = (map, pos) => { deliver({ t: "read", values: [...names].map((n) => [n, full.val(n) ?? null]), keys: [...keys].filter((k) => full.keys.has(k)), where: { map, pos } }); return take().pop(); };
  const m = read("KakarikoVillage_Child", [-10, 0, 20]);
  const q = m.mini ? m.mini.pins.filter((p) => p[7]) : [];
  if (!q.length) throw new Error("no question-mark pin for the grotto holes");
  print(`minimap in Kakariko: ${m.mini && m.mini.key}, ${m.mini ? m.mini.pins.length : 0} pins, ${q.length} "?"; pies ${m.mini ? m.mini.pins.filter((p) => !p[7] && [p[4], p[5], p[6]].filter(Boolean).length > 1).length : 0}`);
}
