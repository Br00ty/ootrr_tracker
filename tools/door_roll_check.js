// Checks the tracker's dungeon door roll (Seed.rollDoors) against OOTRR's: each argument is a seed file or an
// .apootrr's patch.json with an expected door list (a seed file's own "entrances", or <file>.expect.json beside it).
// Usage: node tools/door_roll_check.js <file>...
const fs = require("fs"), E = require("../src/engine.js"), Seed = require("../src/seed.js");
const data = require("../data/data.json");
if (!data.entr_roll) data.entr_roll = JSON.parse(fs.readFileSync(__dirname + "/out/entr_roll.json", "utf8"));
let bad = 0;
for (const f of process.argv.slice(2)) {
  const text = fs.readFileSync(f, "utf8"), j = JSON.parse(text);
  const expect = fs.existsSync(f + ".expect.json") ? JSON.parse(fs.readFileSync(f + ".expect.json", "utf8")) : j.entrances;
  const sd = Seed.parseFile(text, data);
  const w = E.buildWorld(data, Seed.applySwitches(data.settings, sd.switches), Seed.patchesOf(sd.switches));
  const souls = Seed.soulItems(sd.switches, data);
  const t0 = Date.now();
  let got;
  // the doors only when the seed shuffles them (as the page's doorsMissing); a Boss Shuffle seed alone keeps them
  const doorsOn = sd.vals && sd.vals.shuffle_entrances && sd.vals.shuffle_entrances !== "off";
  if (!doorsOn && !Object.keys(expect || {}).some((k) => k.startsWith("Boss Door "))) { console.log(`no shuffled doors  ${f}`); continue; }
  try { got = doorsOn ? Seed.rollDoors(E, data, w, sd.seed, Object.keys(sd.placements), sd.start, souls) : {}; } catch (e) { got = { error: e.message }; }
  // with Boss Shuffle, the boss doors too, rolled after the doors as the page does (withRolledBosses)
  if (!got.error && Object.keys(expect || {}).some((k) => k.startsWith("Boss Door ")) && Seed.rollBosses) {
    try {
      const w2 = E.buildWorld(data, Seed.applySwitches(data.settings, sd.switches), Seed.patchesOf(sd.switches));
      const lay = Seed.applyEntrances(w2, data.entrances, Seed.dungeonDoors(got), data.entr_roll);
      const b = Seed.rollBosses(E, data, w2, sd.seed, Object.keys(sd.placements), sd.start, souls, lay, sd.vals.boss_shuffle);
      got = { ...got, ...(b || { "Boss Door": "no pairing" }) };
    } catch (e) { got = { ...got, error: e.message }; }
  }
  const ms = Date.now() - t0;
  // (a grotto list isn't rolled here)
  const exp = Object.fromEntries(Object.entries(expect || {}).filter(([k]) => !k.startsWith("Grotto ")));
  const same = JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(exp).sort());
  if (!same) bad++;
  console.log(`${same ? "match" : "DIFFERENT"}  ${f}  (${ms} ms)`);
  if (!same) for (const k of Object.keys(expect || {})) if (got[k] !== expect[k]) console.log(`   ${k}: tracker ${got[k]}, ootrr ${expect[k]}`);
  if (got.error) console.log("   " + got.error);
}
process.exitCode = bad ? 1 : 0;
