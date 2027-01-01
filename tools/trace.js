// The tracker's side of tools/ootrr-export/rule_dump.rs: the world crosscheck.js builds for a seed, printed for the
// locations and regions named, in the same form, so the two can be compared line by line.
//   node tools/trace.js <seed.ootrr> "<name>|<name>..." [<kit name from crosscheck.js>]
// With a kit it also prints the items string to give rule_dump, and what each named place reaches.
const E = require("../src/engine.js"), Seed = require("../src/seed.js"), data = require("../data/data.json"), fs = require("fs");
const [file, names, kitName] = process.argv.slice(2);
const sd = Seed.parseFile(fs.readFileSync(file, "utf8"), data);
const settings = Seed.applySwitches(data.settings, sd.switches);
const loc_fixes = Seed.shopFixes(data, sd.placements, sd.shops, sd.vals && sd.vals.shuffle_child_wallet === true);
// PAGE=1: the page's world, with the tracker's own corrections (Seed.withFixes)
const w = process.env.PAGE ? E.buildWorld(Seed.withFixes(data, sd.vals, sd.placements, sd.shops, sd.generator), settings, Seed.patchesOf(sd.switches)) : E.buildWorld({ ...data, loc_fixes }, settings, Seed.patchesOf(sd.switches));
{ const lay = Seed.applyEntrances(w, data.entrances, Seed.dungeonDoors(sd.entrances), data.entr_roll); Seed.applyBosses(E, w, Seed.bossPairing(sd.entrances), data.entr_roll, lay, sd.generator); Seed.applyGrottos(w, Seed.grottoPairing(sd.entrances), data.entr_roll, sd.generator); }
Seed.applySpawns(w, data.spawn_spots, sd.spawns);
const it = (i) => w.items.names[i] || `#${i}`;
function show(n) {
  switch (n.t) {
    case "const": return String(n.v);
    case "has": return n.k === 1 ? it(n.i) : `${it(n.i)}*${n.k}`;
    case "item": return it(n.i);
    case "any": return `any(${n.v.map(it).join(", ")})`;
    case "all": return `all(${n.v.map(it).join(", ")})`;
    case "distinct": return `distinct(${n.v.map(it).join(", ")})`;
    case "age": return "age";
    case "ageis": return `is_${n.a}`;
    case "tod": return `tod${n.f}(${show(n.s)})`;
    case "not": return `not ${show(n.x)}`;
    case "neg": return `-${show(n.x)}`;
    case "and": return `(${n.v.map(show).join(" and ")})`;
    case "or": return `(${n.v.map(show).join(" or ")})`;
    case "cmp": return `(${show(n.a)} ${n.op} ${show(n.b)})`;
    case "bin": return `(${show(n.a)} ${n.op} ${show(n.b)})`;
    case "if": return `(if ${show(n.c)} then ${show(n.a)} else ${show(n.b)})`;
    case "list": return `[${n.v.map(show).join(", ")}]`;
  }
  return JSON.stringify(n);
}
let s = null;
if (kitName) {
  // the same inventory crosscheck.js gives this kit (its kits table, read from the file)
  const src = fs.readFileSync(__dirname + "/crosscheck.js", "utf8");
  const head = src.slice(0, src.indexOf("let bad=0;")).replace(/^const \[SEEDS, CHECK, PLAN\].*$/m, "").replace(/^const E=require.*$/m, "");
  const kits = new Function("data", head + "; return {always, kits};")(data);
  const inv = { ...kits.always };
  for (const [n, c] of Object.entries(sd.start)) inv[n] = Math.max(inv[n] || 0, c);
  // "<kit>-<item>-<item>": the kit without those items (e.g. late-Hover Boots)
  const [kit0, ...drop] = kitName.split("-");
  for (const [n, c] of Object.entries(kits.kits[kit0])) inv[n] = Math.max(inv[n] || 0, c);
  for (const n of drop) delete inv[n];
  const souls = sd.vals.shuffle_enemy_souls === true ? data.enemy_souls[sd.vals.enemy_souls_mode === "regional" ? "regional" : "enemies"] : [];
  for (const n of [...data.enemy_souls.enemies, ...data.enemy_souls.regional]) if (!souls.includes(n)) delete inv[n];
  console.log("ITEMS " + Object.entries(inv).map(([n, c]) => `${n}*${c}`).join(","));
  const placed = new Set(Object.keys(sd.placements));
  const p = new Array(w.locs.length).fill(null);
  w.locs.forEach((l, k) => { if (l.event !== null || placed.has(l.name)) return; const v = (sd.shops && sd.shops[l.name] && sd.shops[l.name].item) || data.vanilla[l.name]; if (v !== undefined) { const i = w.items.find(v); if (i !== undefined) p[k] = i; } });
  s = new E.Search(w, Object.entries(inv).map(([n, c]) => [w.items.find(n), c]).filter((x) => x[0] !== undefined)).run(p);
}
const reach = (r) => (s ? `  [child ${!!s.reached[1][r]} adult ${!!s.reached[0][r]}]` : "");
for (const n of names.split("|").filter(Boolean)) {
  if (w.lix.has(n)) {
    const k = w.lix.get(n), l = w.locs[k];
    console.log(`LOC ${n}${s ? `  [access ${s.locAccess(k)}]` : ""}\n  in ${w.regions[l.region].name}${reach(l.region)}\n  rule ${show(l.rule.node)}`);
  } else if (w.rix.has(n)) {
    const r = w.rix.get(n);
    console.log(`REGION ${n}${reach(r)}`);
    for (const e of w.exits) if (e.to === r) console.log(`  <- ${w.regions[e.from].name}${reach(e.from)}: ${show(e.rule.node)}`);
    for (const e of w.regions[r].exits) console.log(`  -> ${w.regions[w.exits[e].to].name}: ${show(w.exits[e].rule.node)}`);
  } else console.log(`?? ${n}`);
}
