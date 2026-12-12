// The tracker's logic, off the game's thread: a worker of the mod (longshot/worker). It holds the tracker page's own logic
// (src/gen/core.js, generated from src/ui.html) and its state, and answers the mod's messages:
//
//   { t: "init" }                         → { t: "ready", tiles, areas, seeds, book }
//   { t: "load", saved, seedFile }          a save slot's tracker state (null: none yet) and its seed (in seed/)
//   { t: "seed", seedFile }                 another seed for this slot (a new run)
//   { t: "read", values, keys, where }      what the mod read from the game: flags by name, done placements, Link
//   { t: "toggle", n }                      the player ticked (or unticked) a check
//   { t: "item", n, d }                     the player added (d 1) or took (d -1) an item tile
//   { t: "age", age }                       the Child / Adult switch
//   { t: "map", area, floor }               the map view of an area (its pins)
//   { t: "tex", key, part, parts, b64 }     a map's texture file, in parts (base64) → { t: "mosaic", key, m | err }
//
// Every answer but "ready" is { t: "result", ... } with the checks' states, the counts and items, the flags and
// placements to read from now on (`want`), and the state to keep with the save slot (`keep`) when it changed.
import { parent } from "longshot/worker";
import log from "longshot/log";
import DATA from "../data/data.json" with { type: "json" };
import FLAGBOOK from "../data/flagbook.json" with { type: "json" };
import Engine from "./gen/engine.js";
import Seed from "./gen/seed.js";
import Auto from "./gen/autotrack.js";
import { makeCore } from "./gen/core.js";
import { makeFlagBook, makeReader } from "./reader.js";
import TexDec from "./gen/texdec.js";
import { mosaic, fromBase64 } from "./mapart.js";
import files from "longshot/files";

const book = makeFlagBook(Auto.murmur3);
const texParts = new Map();
const host = { state: null, console: { log() {}, warn: (...a) => log.warn(a.join(" ")), error: (...a) => log.error(a.join(" ")) } };
let core = null;
let S = null;
let keptJson = "";
let where = { map: null, pos: null, child: false };

// the state kept with the save slot: what the player did and what the auto-tracking found (not the seed: its file is
// read again from the mod's seed folder)
const KEEP = ["done", "ignore", "items", "auto", "mapAge", "reveal", "bossSeen", "grottoSeen", "fixes", "runSeed", "seedFile"];
function fresh() {
  const s = JSON.parse(JSON.stringify(core.DEFAULT));
  // (the page's one-time fixes of older saved state: a new state has nothing to fix)
  s.fixes = { kfWestLedgePin: 1, lwGrottoChest: 1, bossUntick: 1, labDive: 1, labDive2: 1, fairyPaid: 1, fairyOwn: 1, saria0150: 1, pohCap2: 1, junkHearts: 1 };
  return s;
}
function keep() {
  const out = {};
  for (const k of KEEP) if (S[k] !== undefined) out[k] = S[k];
  const j = JSON.stringify(out);
  if (j === keptJson) return null;
  keptJson = j;
  return out;
}

// map pictures the player's own game gave (maps/<map key>.png, written by the desktop app): the tracker ships none
let pictures = new Set();
function readPictures() {
  // (list gives paths from the mod's folder: "maps/KokiriForest_Child.png")
  try { pictures = new Set(files.list("maps").filter((n) => /^maps\/[^/]+\.png$/i.test(n)).map((n) => n.slice(5, -4))); } catch (e) { pictures = new Set(); }
}
// where Link is: the area (as the map tracker names its maps) and, in a dungeon, his floor
function hereOf() {
  if (!where.map) return null;
  const area = Auto.areaOf(where.map, DATA.maps, where.pos);
  if (!area) return null;
  const mapArea = core.mapAreaOf(area), id = core.MAP_DUNGEONS[mapArea];
  const floor = id && where.pos ? core.floorAt(id, where.pos[1], where.pos) : null;
  return { area: mapArea, floor };
}
// Link's spot on a map (the page's linkSpot): on the map of the place he is in, on his floor in a dungeon
function linkOn(area, key) {
  if (!key || !where.pos || !where.map) return null;
  const fl = core.FLOOR_KEY.exec(key), place = fl ? fl[1] : key.replace(/_(Child|Adult)$/, "");
  const here = hereOf(), livePlace = where.map.replace(/_(Child|Adult)$/, "");
  if (fl) { if (!here || here.area !== area || here.floor !== fl[2]) return null; }
  else if ((!here || here.area !== area) && livePlace !== place) return null;
  const c = core.capOf(place);
  if (!c) return null;
  const u = 0.5 + (where.pos[0] - c[0]) / c[2], v = 0.5 + ((where.pos[2] - c[1]) / c[2]) * (2000 / 1440);
  return u < -0.02 || u > 1.02 || v < -0.02 || v > 1.02 ? null : [Math.round(u * 10000) / 10000, Math.round(v * 10000) / 10000];
}

function seedFiles() {
  try { return files.list("seed").filter((n) => /^seed\/[^/]+\.(ootrr|json)$/i.test(n)).map((n) => n.slice(5)).sort(); } catch (e) { return []; }
}
function parseSeed(text) {
  return Seed.parseRace(text, DATA) || Seed.parseFile(text, DATA);
}
const seedId = (sd) => `${sd.seed}|${sd.settingsString}|${sd.game}`;

function setSeed(file) {
  if (!file) { S.seed = null; S.seedFile = null; return null; }
  let sd;
  try { sd = parseSeed(files.textSync(`seed/${file}`)); }
  catch (e) { return `Couldn't read ${file}: ${e.message}`; }
  if (sd && sd.race) { S.race = sd; S.seed = null; S.seedFile = file; return null; }
  const id = seedId(sd);
  if (S.runSeed && S.runSeed !== id) {
    // a different seed than this slot's run: a new run (the page's useSeed and newRun)
    const keepAge = S.mapAge;
    S = fresh(); S.mapAge = keepAge; core.setState(S);
  }
  S.seed = Seed.refresh(sd, DATA);
  S.runSeed = id;
  S.seedFile = file;
  return null;
}

// ---------- what the mod shows ----------
function tiles() {
  // (each tile's pictures, a tier each, as the tracker page shows them: its ICON table, the game's UI/Tex/Icon names)
  // (the actor names worked in the game for these, 2026-12-12; for the rest the page's names: Deku Sticks, the swords,
  //  the tunics, the boots and others showed no picture by their actor names)
  const ACTORS_WORK = new Set(["Ocarina", "Bomb Bag", "Boomerang", "Progressive Hookshot", "Megaton Hammer", "Magic Meter", "Dins Fire",
    "Farores Wind", "Nayrus Love", "Magic Bean", "Rutos Letter", "Bottle", "Fire Arrows", "Ice Arrows", "Light Arrows", "Progressive Scale",
    "Progressive Wallet", "Gerudo Membership Card"]);
  const actorsOf = (n) => (DATA.item_actors[n] || {}).a || [];
  const pics = (n) => { const p = core.ICON[n]; return ACTORS_WORK.has(n) && actorsOf(n).length ? actorsOf(n) : p ? [].concat(p) : actorsOf(n); };
  const list = (rows, group) => rows.map((t) => ({ n: t[0], label: t[1], max: typeof t[2] === "number" ? t[2] : 1, group, actors: pics(t[0]) }));
  return [
    ...list(core.INV, "inv"), ...list(core.ARROWS, "inv"), ...list(core.GEAR, "gear"), ...list(core.SONGS, "songs"),
    ...list(core.REWARDS, "rewards"), ...list(core.CHILD_TRADE, "trade"), ...list(core.ADULT_TRADE, "trade"),
  ];
}
function result(extra) {
  const R = core.R;
  const checks = [];
  const areaT = new Map();
  const all = { g: 0, y: 0, r: 0, done: 0 };
  for (const c of R.values()) {
    const area = core.listArea ? core.listArea(c) : c.a;
    if (area === null) continue;   // (a shuffled grotto not found yet: hidden, as on the page)
    checks.push([c.n, area, c.k, c.st, c.stAll || c.st]);
    all[c.stAll || c.st]++;
    const t = areaT.get(area) || { g: 0, y: 0, r: 0, done: 0, n: 0 };
    t[c.st]++; t.n++;
    areaT.set(area, t);
  }
  const have = {};
  for (const t of tiles()) { const v = core.have(t.n); if (v) have[t.n] = v; }
  const keys = core.keyRows().map(([d, sk, max, bk]) => [d, core.have(sk), max, bk ? core.have(bk) : null]);
  return {
    t: "result",
    seed: S.seed ? { name: S.seedFile || "", seed: S.seed.seed, generator: S.seed.generator || "" } : null,
    total: R.size, all, areas: [...areaT].map(([a, t]) => [a, t.g, t.y, t.r, t.done, t.n]),
    checks, have, keys, mapAge: S.mapAge, here: hereOf(),
    hearts: core.have("Piece of Heart"), tokens: core.have("Gold Skulltula Token"),
    want: { names: book.takeFresh(), keys: book.takeFreshKeys() },
    keep: keep(),
    ...extra,
  };
}
function computeNow() {
  core.resetFound();
  core.setR(core.compute());
}

// the map of an area: its maps (ages, floors) and its pins, grouped as the page groups them (pinGroups)
const ORDER = { g: 0, y: 1, r: 2, done: 3 };
function floorsOf(id) {
  const fl = new Set();
  for (const ps of Object.values(core.PINS || {})) for (const p of ps) if (p[0] === id && p[3]) fl.add(p[3]);
  const rank = (f) => { const m = /^B(\d)$/.exec(f); if (m) return -Number(m[1]); const n = /^(\d)F$/.exec(f); return n ? Number(n[1]) : 0; };
  return [...fl].sort((a, b) => rank(b) - rank(a));
}
function mapView(area, floorWanted) {
  const R = core.R;
  const dungeon = core.MAP_DUNGEONS[area];
  let key, floors = [], floor = null, note = "";
  const ageName = core.mapAgeOf(area) === "adult" ? "Adult" : "Child";
  if (dungeon) {
    floors = floorsOf(dungeon);
    floor = floors.includes(floorWanted) ? floorWanted : floors.includes("1F") ? "1F" : floors[0] || null;
    key = floor ? `${dungeon}_${floor}` : null;
  } else if (core.MAP_ZONES[area]) {
    key = `${core.MAP_ZONES[area]}_${ageName}`;
  } else key = null;
  const age = /_(Child|Adult)$/.exec(key || ""), ai = age ? (age[1] === "Child" ? 0 : 1) : dungeon ? (S.mapAge === "adult" ? 1 : 0) : -1;
  const forAge = (c) => (ai < 0 ? c : { ...c, st: core.ageSt(c, ai) });
  const list = [...R.values()].filter((c) => core.inMapArea(area, core.mapAreaOfCheck(c))).map(forAge);
  const copies = (core.MAP_ALSO[area] || []).filter((n) => R.has(n)).map((n) => ({ ...forAge(R.get(n)), pk: `${n} @${area}` }));
  let shown = age ? [...list, ...copies].filter((c) => { const a = core.ageOf(c.n); return !a || a === age[1].toLowerCase(); }) : [...list, ...copies];
  shown = shown.filter((c) => { const i = core.bossMoved(area); return i < 0 || core.bossOfCheck(c.n) !== i; })
    .filter((c) => !core.grottoShuffled() || core.grottoOfCheck(c.n) < 0);
  const groups = [], loose = [];
  if (key) for (const c of shown) {
    const p = core.pinOf(core.pinKey(c), key);
    if (!p) { loose.push(c); continue; }
    let g = groups.find((x) => Math.hypot(x.u - p[1], (x.v - p[2]) / 1.5) < 0.02);
    if (!g) { g = { u: p[1], v: p[2], cs: [] }; groups.push(g); }
    g.cs.push(c);
  }
  const pins = groups.map((g) => {
    g.cs.sort((a, b) => ORDER[a.st] - ORDER[b.st]);
    const n = { g: 0, y: 0, r: 0, done: 0 };
    for (const c of g.cs) n[c.st]++;
    return [Math.round(g.u * 10000) / 10000, Math.round(g.v * 10000) / 10000, g.cs[0].st, n.g, n.y, n.r, n.done, g.cs.map((c) => c.n)];
  });
  return { t: "map", area, key, floors, floor, note, pins, loose: loose.map((c) => [c.n, c.st]), age: ai < 0 ? null : ai === 0 ? "child" : "adult",
    picture: key && pictures.has(key) ? `maps/${key}.png` : null, link: linkOn(area, key) };
}

function makeS() {
  core = makeCore(DATA, Engine, Seed, Auto, host);
  S = fresh(); core.setState(S);
}

parent.message.on((m) => {
  try {
    switch (m.t) {
      case "init": {
        makeS();
        readPictures();
        // the flags and placements the logic is known to ask for (data/flagbook.json, from players' saves), and those
        // a read of nothing asks for: read from the first read on
        book.addAll(FLAGBOOK.names || []);
        for (const k of FLAGBOOK.keys || []) book.keyIds.add(String(k));
        { const dry = fresh(); core.setState(dry); core.applyPeek(makeReader(book, new Map(), new Set(), where), "dry"); core.setState(S); }
        book.takeFresh(); book.takeFreshKeys();
        parent.post({ t: "ready", want: { names: [...book.names], keys: [...book.keyIds] }, tiles: tiles(), overworld: core.MAP_OVERWORLD, dungeons: core.DUNGEON_AREAS, seeds: seedFiles(), generator: DATA.generator });
        break;
      }
      case "seeds": readPictures(); parent.post({ t: "seeds", seeds: seedFiles() }); break;
      case "load": {
        S = fresh();
        if (m.saved) for (const k of KEEP) if (m.saved[k] !== undefined) S[k] = m.saved[k];
        if (!S.auto) S.auto = { items: {}, done: {} };
        keptJson = "";
        core.setState(S);
        const err = setSeed(m.seedFile || S.seedFile || null);
        computeNow();
        parent.post(result({ err }));
        break;
      }
      case "seed": {
        const err = setSeed(m.seedFile);
        core.setState(S);
        computeNow();
        parent.post(result({ err }));
        break;
      }
      case "read": {
        where = m.where || where;
        const values = new Map(m.values);
        const keys = new Set(m.keys.map(String));
        // a dry run first, on a copy of what a read changes: a flag or placement the logic asks for that wasn't read
        // would read as unset, and the auto-tracking keeps counts from one read to the next (small keys), so such a
        // read is not applied: the mod reads again at once with the new names
        const real = S;
        const dry = { ...S, ...JSON.parse(JSON.stringify({ auto: S.auto, fixes: S.fixes, items: S.items, done: S.done, ignore: S.ignore })) };
        core.setState(dry);
        try { core.applyPeek(makeReader(book, values, keys, where), "dry"); } finally { S = real; core.setState(S); }
        const want = { names: book.takeFresh(), keys: book.takeFreshKeys() };
        if (want.names.length || want.keys.length) { parent.post({ t: "want", want }); break; }
        core.applyPeek(makeReader(book, values, keys, where), "live");
        computeNow();
        parent.post(result());
        break;
      }
      case "toggle": {
        // the page's tick: a check done by hand comes off by hand; one the save ticked is ignored (and back)
        const n = m.n;
        if (S.done[n]) delete S.done[n];
        else if (S.auto.done[n] && !S.ignore[n]) S.ignore[n] = 1;
        else if (S.ignore[n]) delete S.ignore[n];
        else S.done[n] = 1;
        computeNow();
        parent.post(result());
        break;
      }
      case "item": {
        S.items[m.n] = Math.max(0, (S.items[m.n] || 0) + m.d);
        if (!S.items[m.n]) delete S.items[m.n];
        computeNow();
        parent.post(result());
        break;
      }
      case "age": S.mapAge = m.age === "adult" ? "adult" : "child"; computeNow(); parent.post(result()); break;
      case "map": parent.post(mapView(m.area, m.floor)); break;
      case "tex": {
        // a map picture's file from the game, in parts: the mosaic once the last is here
        const got = texParts.get(m.key) || [];
        got[m.part] = m.b64;
        texParts.set(m.key, got);
        if (got.filter((x) => x !== undefined).length < m.parts) break;
        texParts.delete(m.key);
        try { parent.post({ t: "mosaic", key: m.key, m: mosaic(TexDec, fromBase64(got)) }); }
        catch (e) { parent.post({ t: "mosaic", key: m.key, err: String(e && e.message || e) }); }
        break;
      }
      default: log.warn(`worker: unknown message ${m.t}`);
    }
  } catch (e) {
    log.error(`worker: ${m.t} failed: ${e && e.stack || e}`);
    parent.post({ t: "error", of: m.t, message: String(e && e.message || e) });
  }
});
