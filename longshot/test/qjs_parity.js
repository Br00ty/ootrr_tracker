// Compares the mod's core (on QuickJS-ng) with the page's results (page_dump.js). qjsrun longshot/test/qjs_parity.js
import "./poly.js";
import Engine from "../src/gen/engine.js";
import Seed from "../src/gen/seed.js";
import Auto from "../src/gen/autotrack.js";
import { makeCore } from "../src/gen/core.js";
const DATA = JSON.parse(readFile("longshot/data/data.json"));
const PAGE = JSON.parse(readFile("/tmp/page_dump.json"));
const KITS = {
  none: {},
  early: { 'Kokiri Sword': 1, Slingshot: 1, Ocarina: 1, 'Zeldas Lullaby': 1, 'Sarias Song': 1, 'Bomb Bag': 1, 'Kokiri Emerald': 1 },
  mid: { 'Kokiri Sword': 1, Slingshot: 1, Ocarina: 2, 'Zeldas Lullaby': 1, 'Sarias Song': 1, 'Eponas Song': 1, 'Song of Time': 1, 'Bomb Bag': 2, Bow: 1, 'Progressive Hookshot': 1, 'Progressive Strength Upgrade': 1, 'Kokiri Emerald': 1, 'Goron Ruby': 1, 'Zora Sapphire': 1, Bottle: 1, 'Magic Meter': 1, 'Small Key (Forest Temple)': 3 },
};
const DONE = ['KF Kokiri Sword Chest', 'KF Midos Top Left Chest', 'Deku Tree Map Chest', 'LW Gift from Saria', 'HC Malon Egg'];
const core = makeCore(DATA, Engine, Seed, Auto, { state: null });
let bad = 0, cases = 0, seedNow = "", S = null;
for (const [key, page] of Object.entries(PAGE)) {
  const [s, k, d] = key.split("|");
  if (s !== seedNow) { S = JSON.parse(JSON.stringify(core.DEFAULT)); S.seed = Seed.parseFile(readFile(`tools/seeds/${s}.ootrr`), DATA); core.setState(S); seedNow = s; }
  S.items = {}; S.done = {}; S.ignore = {}; S.auto = { items: { ...KITS[k] }, done: {} };
  if (d === "done") for (const n of DONE) S.done[n] = 1;
  core.resetFound();
  const R = core.compute();
  const mine = Object.fromEntries([...R.values()].map((c) => [c.n, [c.st, c.stAll, c.L || null, c.T || null]]));
  const a = JSON.stringify(Object.keys(page).sort()), b = JSON.stringify(Object.keys(mine).sort());
  const diff = Object.keys(page).filter((n) => JSON.stringify(page[n]) !== JSON.stringify(mine[n]));
  cases++;
  if (a !== b || diff.length) { bad++; print(`${key}: ${a === b ? "" : "check lists differ; "}${diff.length} differ, e.g. ${diff.slice(0, 3).map((n) => `${n} page ${JSON.stringify(page[n])} mod ${JSON.stringify(mine[n])}`).join("; ")}`); }
}
print(bad ? `${bad} of ${cases} cases differ` : `all ${cases} cases match`);
