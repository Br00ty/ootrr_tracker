// Checks the tracker's gossip stone hints (Seed.hintMix, OOTRR 1.0's mix) against OOTRR's, stone by stone.
// Usage: node tools/hint_check.js <hint_mix example> <labels.json> <seed.ootrr>...
const fs = require("fs"), cp = require("child_process"), E = require("../src/engine.js"), Seed = require("../src/seed.js");
const data = require("../data/data.json");
const [exe, labels, ...files] = process.argv.slice(2);
let bad = 0;
for (const f of files) {
  const o = JSON.parse(cp.execFileSync(exe, [f, labels], { encoding: "utf8", maxBuffer: 1 << 26 }));
  const sd = Seed.parseFile(fs.readFileSync(f, "utf8"), data);
  if (sd.vals.gossip_hints === false) { console.log(`hints off  ${f}`); continue; }
  const t0 = Date.now(), mine = Seed.hintMix(E, data, sd), ms = Date.now() - t0;
  const diff = mine.map((m, i) => (m.text === o.stones[i] ? null : [i, m.stone, m.text, o.stones[i]])).filter(Boolean);
  if (diff.length || mine.length !== o.stones.length) bad++;
  console.log(`${diff.length ? "DIFFERENT" : "match"}  ${f}  (${ms} ms, hero ${o.hero.length}, fool ${o.fool.length}: ${o.why.split(":")[0]})`);
  for (const d of diff.slice(0, 6)) console.log(`   ${d[1]}: tracker "${d[2]}" | ootrr "${d[3]}"`);
}
process.exitCode = bad ? 1 : 0;
