// Builds longshot/src/gen/core.js: the tracker page's own logic (src/ui.html), pulled out by name with everything it
// needs, for the Longshot mod. The page stays the one place this logic is written: the mod gets its fixes with each
// build. Top-level declarations are taken whole (in the page's order), and so are the plain top-level statements that
// only fill them in (MAX's loops, AREA_OF.set); the page's DOM, its storage and its renderers stay out (STOP), and the
// mod gives the few the logic calls (render, save, followLink...) as no-ops or its own.
//
// Usage: node tools/modcore/build.js [src/ui.html] [longshot/src/gen/core.js]
const ts = require("/opt/npm-tools/node_modules/typescript");
const fs = require("fs");
const path = require("path");
const [IN = "src/ui.html", OUT = "longshot/src/gen/core.js"] = process.argv.slice(2);

// What the mod asks of the page's logic
const ROOTS = [
  "DEFAULT", "compute", "applyPeek", "autoTick", "ensureWorlds", "tally", "ageSt", "ageOf", "pinOf", "floorOfCheck",
  "mapAreaOf", "mapAreaOfCheck", "inMapArea", "mapAgeOf", "isDone", "have", "MAP_ZONES", "MAP_DUNGEONS", "ZONE_AGE",
  "MAP_ALSO", "OVERWORLD", "DUNGEON_AREAS", "MAP_OVERWORLD", "INV", "ARROWS", "GEAR", "SONGS", "REWARDS", "CHILD_TRADE",
  "ADULT_TRADE", "SOULS", "MASTER_SWORD", "DUNGEONS", "TCG_ROW", "keyRows", "COUNTERS", "shownCounters", "maxOf",
  "triforceHunt", "TRIFORCE", "areaName", "listArea", "grottoShuffled", "bossMoved", "bossOfCheck", "grottoOfCheck",
  "gotFromChecks", "heartContainersGot", "catOf", "excludedSet", "trackedNames", "HIDDEN_CHECKS", "FLOORS", "RENAMES", "CAPS",
  "PINS", "capOf", "floorAt", "FLOOR_KEY", "MAP_DUNGEON_IDS", "realName", "pinKey", "ICON",
  // the doors, holes and boss doors of the map pins ("?" until known), and the grotto drops that make a hole known
  "doorsOn", "pinOwn", "doorKey", "doorHidden", "behindDoor", "holesIn", "holeOnMap", "holeSpot", "grottoKnown",
  "grottoChecks", "holeName", "bossRoomDone", "grottoHold", "entrancesShuffled", "DUNGEON_AREAS",
  // a check's logic, as the page's describe() shows it (the Location Tracker's Logic)
  "crossNotes", "renamed", "gpg", "ruleShown", "waysIn", "shownName",
];
// Where the page's DOM, storage, network and renderers start: never pulled in. The mod defines the ones the logic calls.
const STOP = new Set([
  "S", "load", "render", "save", "h", "$", "K", "paintAuto", "paintSeed", "noteFound", "renderBroadcast", "diagLog",
  "diagSave", "followLink", "openIcons", "renderMap", "renderAreas", "renderChecks", "renderItems", "renderStats",
  "renderMode", "mapsLoad", "mapDb", "idb", "apPaint", "apConnect", "liveStart", "liveStop", "livePoll", "copyText",
  "itemPic", "showSeen", "seenBadge", "DIAG",
]);
// what the mod gives the core itself (makeCore's parameters): a statement may use them
const HOST = new Set(["DATA", "Engine", "Seed", "Auto"]);
// globals that mean a browser: a statement that runs one of these at the top level is left out
const BROWSER = new Set(["document", "window", "location", "localStorage", "navigator", "indexedDB", "BroadcastChannel",
  "setInterval", "setTimeout", "fetch", "URLSearchParams", "Blob", "URL", "alert", "prompt", "matchMedia", "requestAnimationFrame"]);

const html = fs.readFileSync(IN, "utf8");
const src = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).sort((a, b) => b.length - a.length)[0];
const sf = ts.createSourceFile("ui.js", src, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);

const declsOf = (st) => {
  const names = [];
  if (ts.isFunctionDeclaration(st) && st.name) names.push(st.name.text);
  else if (ts.isClassDeclaration(st) && st.name) names.push(st.name.text);
  else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
    if (ts.isIdentifier(d.name)) names.push(d.name.text);
    else if (d.name.elements) for (const e of d.name.elements) if (e.name && ts.isIdentifier(e.name)) names.push(e.name.text);
  }
  return names;
};
const decl = new Map();
for (const st of sf.statements) for (const n of declsOf(st)) decl.set(n, st);

// the identifiers a node reads (not property names)
function refs(node, topOnly = false) {
  const out = new Set();
  const visit = (n) => {
    if (topOnly && n !== node && (ts.isFunctionLike(n))) return;   // (a function's body runs later, not at load)
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const prop = p && ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) ||
        (ts.isMethodDeclaration(p) && p.name === n) || (ts.isShorthandPropertyAssignment(p) && false));
      if (!prop) out.add(n.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

const need = new Set();
const queue = [...ROOTS];
while (queue.length) {
  const n = queue.pop();
  if (need.has(n) || STOP.has(n) || HOST.has(n) || !decl.has(n)) continue;
  need.add(n);
  for (const r of refs(decl.get(n))) if (decl.has(r) && !need.has(r) && !STOP.has(r)) queue.push(r);
}

const taken = [], problems = [];
for (const st of sf.statements) {
  const names = declsOf(st);
  if (names.length) {
    if (!names.some((n) => need.has(n))) continue;
    const top = ts.isFunctionDeclaration(st) ? new Set() : refs(st, true);
    const bad = [...top].filter((r) => BROWSER.has(r) || (STOP.has(r) && r !== "S"));
    if (bad.length) problems.push(`${names.join(",")}: runs ${bad.join(", ")} at load`);
    taken.push(st);
    continue;
  }
  // a plain statement: taken when it only fills in what is taken (and runs nothing of the browser's)
  const r = refs(st);
  const mine = [...r].filter((x) => decl.has(x) && !HOST.has(x));
  if (!mine.length || !mine.every((x) => need.has(x))) continue;
  if ([...r].some((x) => BROWSER.has(x) || STOP.has(x))) continue;
  if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) continue;
  taken.push(st);
}
if (problems.length) { console.error("These run the browser at load:\n  " + problems.join("\n  ")); process.exit(1); }

const body = taken.map((st) => st.getFullText().replace(/^\n+/, "")).join("\n");
const names = [...need].sort();
const out = `// Generated by tools/modcore/build.js from src/ui.html: the tracker page's own logic for the Longshot mod. Do not edit.
// ${taken.length} statements, ${names.length} names.
// The host gives: DATA, Engine, Seed, Auto, and the page functions the logic calls that the mod does its own way
// (render, save, followLink, diagLog...).
export function makeCore(DATA, Engine, Seed, Auto, host) {
  "use strict";
  let S = host.state;
  const render = host.render || (() => {}), save = host.save || (() => {}), followLink = host.followLink || (() => false),
    diagLog = host.diagLog || (() => {}), diagSave = () => {}, paintAuto = () => {}, paintSeed = () => {}, noteFound = () => {},
    renderBroadcast = () => {}, DIAG = { log: [], src: "" };
  const console = host.console || { log() {}, warn() {}, error() {} };
${body}
  return {
    // (the logic's worlds are kept: ensureWorlds builds them again when the seed or its settings change)
    setState(s) { S = s; KEYS_FOUND = null; ITEMS_FOUND = null; },
    get state() { return S; },
    get R() { return R; },
    setR(r) { R = r; },
    resetFound() { KEYS_FOUND = null; ITEMS_FOUND = null; },
${names.map((n) => `    get ${n}() { return ${n}; },`).join("\n")}
  };
}
`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, out);
console.log(`${OUT}: ${taken.length} statements, ${names.length} names, ${out.length} bytes`);

// the page's other scripts, as ES modules for the mod (they are plain scripts that make one global each)
for (const [file, name] of [["src/engine.js", "Engine"], ["src/seed.js", "Seed"], ["src/autotrack.js", "Auto"]]) {
  const text = fs.readFileSync(file, "utf8").replace(/^if \(typeof module !== "undefined"\) module\.exports = \w+;\s*$/m, "");
  const to = path.join(path.dirname(OUT), path.basename(file));
  // (the game's script engine has no TextEncoder or TextDecoder: text.js gives them)
  const text2 = /\bText(En|De)coder\b/.test(text) ? `import { TextEncoder, TextDecoder } from "../text.js";\n${text}` : text;
  fs.writeFileSync(to, `// Generated by tools/modcore/build.js from ${file}. Do not edit.\n${text2}\nexport default ${name};\n`);
}
// the tracker's data, minified (the page's data/data.json)
fs.mkdirSync("longshot/data", { recursive: true });
fs.writeFileSync("longshot/data/data.json", JSON.stringify(JSON.parse(fs.readFileSync("data/data.json", "utf8"))));
