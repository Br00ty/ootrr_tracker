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

import files from "longshot/files";
import { TextDecoder } from "./text.js";

const book = makeFlagBook(Auto.murmur3);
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
  try { return files.list("seed").filter((n) => /^seed\/[^/]+\.(ootrr|apootrr|json)$/i.test(n)).map((n) => n.slice(5)).sort(); } catch (e) { return []; }
}
function parseSeed(text) {
  return Seed.parseRace(text, DATA) || Seed.parseFile(text, DATA);
}
const seedId = (sd) => `${sd.seed}|${sd.settingsString}|${sd.game}`;

// An Archipelago .apootrr (the page's parseSeedBytes): from OOTRR's Archipelago world 0.3 on a zip holding
// archipelago.json (the room's server, the player's name) and patch.json (the seed, as an .ootrr has it); older ones
// are the JSON itself. The zips OOTRR writes are stored, not compressed (every one the players sent, 2026-11-29 to
// 12-05); a compressed one is refused with a message (QuickJS has no inflate).
function unzipJson(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), out = {}, dec = new TextDecoder();
  let e = b.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip file");
  let o = dv.getUint32(e + 16, true);
  for (let i = dv.getUint16(e + 10, true); i > 0; i--) {
    if (dv.getUint32(o, true) !== 0x02014b50) throw new Error("damaged zip file");
    const method = dv.getUint16(o + 10, true), size = dv.getUint32(o + 20, true), nl = dv.getUint16(o + 28, true), at = dv.getUint32(o + 42, true);
    const name = dec.decode(b.subarray(o + 46, o + 46 + nl));
    o += 46 + nl + dv.getUint16(o + 30, true) + dv.getUint16(o + 32, true);
    if (!/\.json$/i.test(name)) continue;
    if (method !== 0) throw new Error(`its ${name} is compressed (zip method ${method}); the mod reads only stored .apootrr files`);
    const start = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true);
    out[name] = dec.decode(b.subarray(start, start + size));
  }
  return out;
}
function parseApootrr(buf) {
  const b = new Uint8Array(buf);
  if (!(b[0] === 0x50 && b[1] === 0x4b)) return parseSeed(new TextDecoder().decode(b));
  const zf = unzipJson(b);
  const name = "patch.json" in zf ? "patch.json" : Object.keys(zf).find((n) => n !== "archipelago.json");
  if (!name) throw new Error("the archive holds no patch");
  const sd = Seed.parseFile(zf[name], DATA);
  let man = null;
  try { man = zf["archipelago.json"] ? JSON.parse(zf["archipelago.json"]) : null; } catch (e) { /* no manifest */ }
  if (man && sd.ap) sd.ap = { ...sd.ap, server: String(man.server || ""), slot: sd.ap.slot || String(man.player_name || "") };
  return sd;
}
// An Archipelago patch has no door list or shop deals: OOTRR rolls them when it builds the player's mod and writes them
// into that mod's Seed.ootrr (same seed). The page adds them when that file is loaded too (addModParts); here any
// .ootrr beside it in the seed folder with the same seed adds them.
function addModParts(sd, file) {
  if (!sd.ap) return sd;
  let ent = sd.entrances || {}, shops = sd.shops || {};
  for (const f of seedFiles()) {
    if (f === file || !/\.ootrr$/i.test(f)) continue;
    let o;
    try { o = parseSeed(files.textSync(`seed/${f}`)); } catch (e) { continue; }
    if (!o || o.race || o.ap || o.seed !== sd.seed) continue;
    if (!Object.keys(ent).length) ent = o.entrances || {};
    if (!Object.keys(shops).length) shops = o.shops || {};
  }
  return { ...sd, entrances: ent, shops };
}

function setSeed(file) {
  if (!file) { S.seed = null; S.seedFile = null; return null; }
  let sd;
  try { sd = /\.apootrr$/i.test(file) ? addModParts(parseApootrr(files.bytesSync(`seed/${file}`)), file) : parseSeed(files.textSync(`seed/${file}`)); }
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
    checks.push([c.n, area, c.k, c.st, c.stAll || c.st, c.child || "", c.adult || ""]);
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
    checks, have, keys, mapAge: S.mapAge, here: hereOf(), mini: miniPins(),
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
function mapView(area, floorWanted, keyWanted) {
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
  // (the minimap's: the map Link is on, whatever the Child / Adult switch says)
  if (keyWanted) { key = keyWanted; const fl = core.FLOOR_KEY.exec(keyWanted); if (fl) floor = fl[2]; }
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
    link: linkOn(area, key) };
}

// The pins on the game's own minimap: the map tracker's pins of the area Link is in (mapView: that area's checks, the
// copies other areas show there), on the map he is on (its age's map, or his floor of a dungeon), done ones left out.
// (Every check with a spot on the map was taken at first: the spot finder also places a check by its world position
// inside the map's frame, so checks of other scenes showed up all over a map, 2026-12-12.)
function miniPins() {
  if (!where.map || !core.R || !core.R.size) return null;
  const here = hereOf();
  if (!here) return null;
  const id = core.MAP_DUNGEONS[here.area];
  // The tracker's maps put Lon Lon Ranch on Hyrule Field's (here.area says Hyrule Field there), but the game's
  // minimap has the ranch's own picture: the area Link is in, before that merge, decides.
  const raw = Auto.areaOf(where.map, DATA.maps, where.pos);
  const area = raw && raw !== here.area && core.MAP_ZONES[raw] && !id ? raw : here.area;
  let key;
  if (id) { if (!here.floor) return null; key = `${id}_${here.floor}`; }
  else {
    // The game loads Lake Hylia and Lon Lon Ranch as parts of Hyrule Field (where.map says HyruleField_...), but in
    // each the minimap shows the area's own picture (the player's screenshots, 2026-12-12): the area Link is in
    // decides the picture, the map its age.
    // (Hyrule Castle's map has no age in its name, "HyruleCastle": then Link's age says)
    const m = /^([A-Za-z]+?)(?:_(Child|Adult))?(?:_|$)/.exec(where.map); if (!m) return null;
    const age = m[2] || (where.age === "adult" ? "Adult" : where.age === "child" ? "Child" : null);
    if (!age) return null;
    key = `${core.MAP_ZONES[area] || m[1]}_${age}`;
  }
  const v = mapView(area, here.floor, key);
  // a pin: [u, v, best state, checks left, green, yellow, red, unknown]. The counts make a pin with checks in more than
  // one state a pie (the page's pieOf); unknown is a door, hole or boss door whose other side isn't known yet: a "?".
  const pins = [];
  for (const p of v.pins) {
    const [u, vv, , g, y, r] = p, left = g + y + r;
    if (!left) continue;
    pins.push([u, vv, g ? "g" : y ? "y" : "r", left, g, y, r, 0]);
  }
  // The page's door pins (mapPins): a shuffled dungeon door, a grotto hole (Grotto Shuffle) and a shuffled boss door are
  // each one pin with the checks behind it, or "?" until Link has been through. One with nothing left goes, like the
  // done pins.
  const R = core.R, ag = /_(Child|Adult)$/.exec(key);
  // (unknown says which: 1 a dungeon door, 2 a grotto hole, 3 a boss door)
  const add = (p, hid, all, kind) => {
    const n = { g: 0, y: 0, r: 0 };
    for (const c of all) if (c.st in n) n[c.st]++;
    const left = n.g + n.y + n.r;
    if (!hid && !left) return;
    pins.push([p[1], p[2], hid ? "q" : n.g ? "g" : n.y ? "y" : "r", left, n.g, n.y, n.r, hid ? kind : 0]);
  };
  for (const d of core.doorsOn(key)) {
    const p = core.pinOwn(core.doorKey(d), key);
    if (!p) continue;
    const hid = core.doorHidden(d), dun = core.behindDoor(d);
    add(p, hid, hid ? [] : [...R.values()].filter((c) => c.a === dun), 1);
  }
  if (core.grottoShuffled()) for (const i of core.holesIn(area).filter((k) => core.holeOnMap(k, key))) {
    const p = core.holeSpot(i, key);
    if (!p) continue;
    const hid = !core.grottoKnown(i);
    add(p, hid, hid ? [] : core.grottoChecks(core.GROTTO_TO[i]).map((c) => (ag ? { ...c, st: core.ageSt(c, ag[1] === "Child" ? 0 : 1) } : c)), 2);
  }
  { const i = core.bossMoved(area);
    const p = i >= 0 ? [...R.values()].filter((c) => core.bossOfCheck(c.n) === i).map((c) => core.pinOf(core.pinKey(c), key)).find(Boolean) : null;
    if (p) {
      const hid = !(S.bossSeen[area] || core.bossRoomDone(area));
      add(p, hid, hid ? [] : [...R.values()].filter((c) => core.bossOfCheck(c.n) === core.BOSS_TO[i]), 3);
    } }
  return { key, pins };
}

// What the page's followLink learns from where Link is: inside a dungeon, its shuffled door is no secret any more; and a
// grotto drop (Grotto Shuffle) makes its hole known (grottoHold: the map turning to the grotto's while he stands at the
// hole, or a drop at its centre). Both are kept in the save scope with the rest of S.
function noteWhere() {
  if (!where.map || !where.pos) return;
  try { core.grottoHold(where.map, where.pos); } catch { /* no seed yet */ }
  const area = Auto.areaOf(where.map, DATA.maps, where.pos);
  if (area && core.DUNGEON_AREAS.includes(area) && core.entrancesShuffled()) S.reveal[area] = true;
}

function logicOf(n) {
  const c = DATA.checks[n];
  if (!c) return null;
  const [area, , region, rule] = c;
  const notes = core.crossNotes(n).map((x) => `${x.first === "child" ? "C" : "A"}→${x.then === "child" ? "C" : "A"}  ${x.text}`);
  const sn = (DATA.skull_notes || {})[n];
  if (sn && sn[0] !== "release") notes.push(`GS  ${sn[0] === "tour" ? "This name is OOTRR's placeholder for a remake Skulltula" : "OOTRR thinks this name fits this remake Skulltula, but it isn't settled"}: ${String(sn[1]).replace(/^placeholder, /, "")}.`);
  if (core.renamed(n)) notes.push(`OOTRR name: ${n}`);
  const ways = core.DUNGEON_AREAS.includes(area) ? [] : core.waysIn(region);
  return { notes, region: core.gpg(region), rule: core.ruleShown(n, rule) || "True",
    ways: ways.slice(0, 6).map(([from, q]) => [core.gpg(from), String(q)]), more: Math.max(0, ways.length - 6) };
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
        // the flags and placements the logic is known to ask for (data/flagbook.json, from players' saves), and those
        // a read of nothing asks for: read from the first read on
        book.addAll(FLAGBOOK.names || []);
        for (const k of FLAGBOOK.keys || []) book.keyIds.add(String(k));
        { const dry = fresh(); core.setState(dry); core.applyPeek(makeReader(book, new Map(), new Set(), where), "dry"); core.setState(S); }
        book.takeFresh(); book.takeFreshKeys();
        parent.post({ t: "ready", want: { names: [...book.names], keys: [...book.keyIds] }, tiles: tiles(), overworld: core.MAP_OVERWORLD, dungeons: core.DUNGEON_AREAS, seeds: seedFiles(), generator: DATA.generator });
        break;
      }
      case "seeds": parent.post({ t: "seeds", seeds: seedFiles() }); break;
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
        noteWhere();
        computeNow();
        parent.post(result());
        break;
      }
      case "logic": {
        // a check's logic, as the page's describe() shows it: its notes (one age first, then the other; OOTRR's note on
        // a remake Skulltula's name; OOTRR's own name), its region, the rule the logic uses (after the seed's patches and
        // the tracker's fixes) and, outside the dungeons, the ways into the region (6 at most, and how many more)
        const out = {};
        for (const n of (m.ns || []).slice(0, 200)) out[n] = logicOf(n);
        parent.post({ t: "logic", logic: out });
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
      default: log.warn(`worker: unknown message ${m.t}`);
    }
  } catch (e) {
    log.error(`worker: ${m.t} failed: ${e && e.stack || e}`);
    parent.post({ t: "error", of: m.t, message: String(e && e.message || e) });
  }
});
