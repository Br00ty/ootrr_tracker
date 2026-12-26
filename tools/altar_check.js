// Checks the tracker's Temple of Time altar (Seed.altarLines) against OOTRR's own text (altar_dump.rs) for every seed
// given. A seed whose Character hints don't tick the altar is checked as if they did (the text would be the same),
// and the tracker must say nothing for it as it is.
// Usage: node tools/altar_check.js <altar_dump> <seed.ootrr>...
const Seed = require("../src/seed.js"), data = require("../data/data.json"), fs = require("fs"), cp = require("child_process");
const [DUMP, ...files] = process.argv.slice(2);
let bad = 0;
const lines = cp.execFileSync(DUMP, files, { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n");
for (const line of lines) {
  const [f, on, text] = line.split("\t");
  const sd = Seed.parseFile(fs.readFileSync(f, "utf8"), data);
  const theirs = Seed.altarFromGame(text.replace(/\|/g, " ")) || [];
  const asIs = Seed.altarLines(data, sd);
  const forced = Seed.altarLines(data, { ...sd, vals: { ...sd.vals, misc_hints: [...(sd.vals.misc_hints || []), "altar"] } }) || [];
  const fmt = (a) => a.map((x) => `${x.item}: ${x.place}`).join(" | ");
  const problems = [];
  if ((on === "on") !== !!asIs) problems.push(`altar ${on} in OOTRR, tracker ${asIs ? "tells" : "doesn't tell"}`);
  if (fmt(forced) !== fmt(theirs)) problems.push(`tracker ${fmt(forced)}\n      ootrr   ${fmt(theirs)}`);
  if (problems.length) { bad++; console.log(`DIFF ${f.split("/").pop()}: ${problems.join("; ")}`); }
}
console.log(`${lines.length} seeds, ${bad} differ`);
process.exitCode = bad ? 1 : 0;
