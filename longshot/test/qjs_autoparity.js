// Auto-tracking from flags read by name (the mod's way) against reading the whole save (the page's), on players' saves
// from bug reports. qjsrun longshot/test/qjs_autoparity.js  (REPORTS: a JSON list of report paths, in /tmp/reports.json)
import "./poly.js";
import Engine from "../src/gen/engine.js";
import Seed from "../src/gen/seed.js";
import Auto from "../src/gen/autotrack.js";
import { makeCore } from "../src/gen/core.js";
import { makeFlagBook, makeReader } from "../src/reader.js";
const DATA = JSON.parse(readFile("longshot/data/data.json"));
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function unb64(s) { const out = new Uint8Array((s.length * 3) >> 2); let o = 0, acc = 0, bits = 0;
  for (const ch of s) { const v = B64.indexOf(ch); if (v < 0) continue; acc = (acc << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; } } return out.subarray(0, o); }
const core = makeCore(DATA, Engine, Seed, Auto, { state: null });
const detectKeys = new Set(); for (const rules of Object.values(DATA.detect)) for (const r of rules) for (const k of r.k || []) detectKeys.add(String(k));
const book = makeFlagBook(Auto.murmur3);
let bad = 0;
const snap = (S) => JSON.stringify({ items: S.auto.items, done: Object.keys(S.auto.done).sort(), pend: S.auto.pend || {}, held: S.auto.held || {} });
for (const path of JSON.parse(readFile("/tmp/reports.json"))) {
  const rep = JSON.parse(readFile(path));
  const buf = unb64(rep.save);
  const full = Auto.peek(buf.buffer);
  const fresh = () => { const S = JSON.parse(JSON.stringify(core.DEFAULT)); S.fixes = {}; S.seed = Seed.refresh(rep.seed, DATA); core.setState(S); return S; };
  let S = fresh(); core.applyPeek(full, "full"); const want = snap(S);
  let got = "", rounds = 0;
  for (; rounds < 8; rounds++) {
    S = fresh();
    const values = new Map([...book.names].map((n) => [n, full.val(n) ?? null]));
    const keys = new Set([...full.keys].filter((k) => book.keyIds.has(k)));
    core.applyPeek(makeReader(book, values, keys, { map: full.map, pos: full.pos }), "mod");
    got = snap(S);
    { const a = book.takeFresh().length, b = book.takeFreshKeys().length; if (!a && !b) break; }
  }
  const ok = got === want;
  if (!ok) bad++;
  print(`${path.split("/").pop()}: ${ok ? "same" : "DIFFERENT"} after ${rounds + 1} reads; ${Object.keys(S.auto.done).length} checks done, ${Object.keys(S.auto.items).length} items; book ${book.names.size} names`);
  if (!ok) { const a = JSON.parse(want), b = JSON.parse(got);
    for (const f of ["items", "pend", "held"]) for (const k of new Set([...Object.keys(a[f]), ...Object.keys(b[f])])) if (a[f][k] !== b[f][k]) print(`  ${f} ${k}: page ${a[f][k]} mod ${b[f][k]}`);
    print("  done only page: " + a.done.filter((x) => !b.done.includes(x)).join(", ") + " | only mod: " + b.done.filter((x) => !a.done.includes(x)).join(", ")); }
}
print(bad ? `${bad} differ` : "all the same");
print("FLAGBOOK " + JSON.stringify({ names: [...book.names].sort(), keys: [...book.keyIds].sort() }));

