// Runs the generated core on QuickJS-ng (the game's own engine): node-free smoke test and timing.
// qjsrun longshot/test/qjs_core.js  (from the repo root; SEED=<name> picks tools/seeds/<name>.ootrr)
import "./poly.js";
import Engine from "../src/gen/engine.js";
import Seed from "../src/gen/seed.js";
import Auto from "../src/gen/autotrack.js";
import { makeCore } from "../src/gen/core.js";
const DATA = JSON.parse(readFile("longshot/data/data.json"));
const name = globalThis.SEED_NAME || "default";
const t0 = nowMs();
const state = JSON.parse(JSON.stringify(null));
const core = makeCore(DATA, Engine, Seed, Auto, { state: null });
const S = JSON.parse(JSON.stringify(core.DEFAULT));
S.seed = Seed.parseFile(readFile(`tools/seeds/${name}.ootrr`), DATA);
core.setState(S);
const t1 = nowMs();
const R = core.compute();
const t2 = nowMs();
const t = core.tally([...R.values()]);
print(`${name}: ${R.size} checks, in logic ${t.g}, out ${t.y}, inaccessible ${t.r}, done ${t.done}  (seed ${(t1 - t0) | 0} ms, compute ${(t2 - t1) | 0} ms)`);
S.auto.items = { "Kokiri Sword": 1, Slingshot: 1, Ocarina: 1, "Zeldas Lullaby": 1, "Bomb Bag": 1 };
core.resetFound();
const t3 = nowMs(); const R2 = core.compute(); const t4 = nowMs();
const u = core.tally([...R2.values()]);
print(`  with a few items: in logic ${u.g}, out ${u.y}, inaccessible ${u.r}  (compute again ${(t4 - t3) | 0} ms)`);
