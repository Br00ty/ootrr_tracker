// Archipelago seeds in the mod: every .apootrr the players sent loads (a zip of archipelago.json and patch.json from
// OOTRR's AP world 0.3 on), as the page's parseSeedBytes reads it. FAKES=longshot/test/fakes qjsrun longshot/test/qjs_apootrr.js
import { deliver, posted } from "longshot/worker";
const FILES = ["1862ae41-P2_Brooty_2e4cPg9qQ5qADy2fBnzjFQ.apootrr", "382ec135-AP_04803451136274361468_P1_BrootyRemake.apootrr",
  "80562c1b-P2_NightLee_dviIozrYSpaiJ_KoBILxGw.apootrr", "fef3d444-AP_32127750905632263817_P6_ZOOTRR.apootrr"];
// (the files are the players', in uploads; the fake reads seed/<name> from the mod folder: this walks out to them)
const UP = "../../../../mnt/user-data/uploads/";
globalThis.LISTING = { seed: [...FILES.map((f) => `seed/${f}`), "seed/README.txt"] };
await import("../src/worker.js");
const take = () => posted.splice(0);
let fails = 0;
const ok = (c, what) => { print(`${c ? "ok  " : "FAIL"} ${what}`); if (!c) fails++; };
deliver({ t: "init" });
const [ready] = take();
ok(ready.seeds.length === FILES.length, `the seed list takes .apootrr files, and nothing else there (${ready.seeds.length})`);
for (const f of FILES) {
  deliver({ t: "load", saved: null, seedFile: `${UP}${f}` });
  const r = take().pop();
  ok(!r.err && r.seed && r.total > 0, `${f.slice(9)}: ${r.err || `seed ${r.seed && r.seed.seed}, ${r.total} checks, ${r.all.g} in logic`}`);
}
print(fails ? `${fails} FAILED` : "all passed");
