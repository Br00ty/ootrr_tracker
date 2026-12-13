// OOTRR Tracker for Longshot: the OOTRR tracker (https://br00ty.github.io/ootrr_tracker/) inside the game. Built on
// REALAZK's OOTRR randomizer.
//
// The tracker's logic is the tracker page's own (src/gen/core.js, generated from it), run in a worker (src/worker.js)
// off the game's thread. This script reads the game: every second in play, the flags the logic asks for (by name) and
// the done placements, and where Link is; the worker answers with every check's state. It keeps the tracker's state with
// the save slot (longshot/storage's save scope, which the game commits when it saves), and draws:
//   - the checks' pins over the game's own minimap (a HUD root over its corner);
//   - the Location Tracker and the items in a window (F3, or the pause menu's System page);
//   - a line on the HUD with the counts.
import { state as gameState, flags, pauseMenu, mapLoaded, saveWriting, paused as gamePaused, flagChanged } from "longshot/game";
import player from "longshot/player";
import { save } from "longshot/storage";
import { start } from "longshot/worker";
import { action } from "longshot/input";
import { every } from "longshot/time";
import { get as getSetting } from "longshot/settings";
import log from "longshot/log";
import { Box, Canvas, Icon, Pressable, Scroll, Text, Window, createCanvas, mount, screen, styles, useSyncExternalStore } from "longshot/ui";
import type { Color, Draw } from "longshot/ui";
import { Button, Column, Row, Tabs } from "longshot/ui/kit";

// ---------- the tracker's state, as the UI sees it ----------
type St = "g" | "y" | "r" | "done";
// (child, adult: "ok" in logic for that age, "ol" out of logic, "" not at all)
type Check = [name: string, area: string, kind: string, st: St, stAll: St, child: string, adult: string];
type Tile = { n: string; label: string; max: number; group: string; actors: string[] };
// [u, v, best state ("q": a door, hole or boss door not known yet), checks left, green, yellow, red, unknown]
type MiniPin = [number, number, St | "q", number, number, number, number, number];
// a check's logic as the page's describe() shows it (the worker's logicOf)
type Logic = { notes: string[]; region: string; rule: string; ways: [from: string, rule: string][]; more: number };
type Result = {
  seed: { name: string; seed: string; generator: string } | null; total: number;
  all: Record<St, number>; areas: [area: string, g: number, y: number, r: number, done: number, n: number][];
  checks: Check[]; have: Record<string, number>; keys: [dungeon: string, small: number, max: number, boss: number | null][];
  mapAge: "child" | "adult"; here: { area: string; floor: string | null } | null; hearts: number; tokens: number;
  mini: { key: string; pins: MiniPin[] } | null;
  err?: string | null;
};
type Ui = {
  ready: boolean; tiles: Tile[]; overworld: string[]; dungeons: string[]; seeds: string[];
  result: Result | null; area: string; show: Record<St, boolean>;
  tab: number; items: number; err: string; slot: number | null; choose: boolean; diag: string; paused: boolean; mapHidden: boolean;
  // the Location Tracker's logic: every row's (the Logic chip), or the row the keys or pad are on; the worker's text
  showLogic: boolean; focusCheck: string | null; logic: Record<string, Logic | null>;
};
let ui: Ui = {
  ready: false, tiles: [], overworld: [], dungeons: [], seeds: [], result: null, area: "Kokiri Forest",
  show: { g: true, y: true, r: true, done: false }, tab: 0, items: 0, err: "", slot: null, choose: false, diag: "", paused: false, mapHidden: false,
  showLogic: false, focusCheck: null, logic: {},
};
const watchers = new Set<() => void>();
function set(patch: Partial<Ui>) {
  ui = { ...ui, ...patch };
  for (const w of watchers) w();
}
const useUi = () => useSyncExternalStore((fn) => { watchers.add(fn); return () => watchers.delete(fn); }, () => ui);

// ---------- the worker ----------
const worker = start("src/worker.js");
worker.error.on((e) => { log.error(`tracker worker: ${e.message}`); set({ err: `The tracker's logic stopped: ${e.message}` }); });
// what to read from the game (the worker says: the flags its logic asks for, the placements its rules name)
const wantNames = new Set<string>(), wantKeys = new Set<string>();
const hexOf = new Map<string, string>();
const hex = (dec: string) => { let h = hexOf.get(dec); if (!h) { h = BigInt(dec).toString(16).padStart(16, "0"); hexOf.set(dec, h); } return h; };
let waiting = false;      // a read is with the worker
let again = false;        // read again as soon as the worker answers
let loaded = false;       // the slot's state is with the worker
let lastHere = "";        // where Link was at the last read

// the checks whose logic was asked of the worker (each once a seed)
const asked = new Set<string>();
let logicSeed = "";
function needLogic(ns: string[]) {
  const want = ns.filter((n) => !asked.has(n));
  if (!want.length) return;
  for (const n of want) asked.add(n);
  worker.post({ t: "logic", ns: want });
}
worker.message.on((m: any) => {
  switch (m.t) {
    case "ready":
      for (const n of m.want.names) wantNames.add(n);
      for (const k of m.want.keys) wantKeys.add(k);
      set({ ready: true, tiles: m.tiles, overworld: m.overworld, dungeons: m.dungeons, seeds: m.seeds });
      loadSlot();
      break;
    case "seeds": set({ seeds: m.seeds }); break;
    case "want":
      for (const n of m.want.names) wantNames.add(n);
      for (const k of m.want.keys) wantKeys.add(k);
      waiting = false; again = true;
      break;
    case "result": {
      waiting = false;
      for (const n of m.want.names) wantNames.add(n);
      for (const k of m.want.keys) wantKeys.add(k);
      if (m.want.names.length || m.want.keys.length) again = true;
      if (m.keep) keepSlot(m.keep);
      const r = m as Result;
      // Follow Link: the list moves to the area Link goes into, and stays on the one the player picked while he doesn't
      let area = ui.area;
      const here = r.here ? r.here.area : "";
      if (here && here !== lastHere && getSetting("follow") !== false) area = here;
      lastHere = here;
      // (the logic text is the seed's: a new seed asks again)
      const seedId = r.seed ? `${r.seed.name}|${r.seed.seed}` : "";
      if (seedId !== logicSeed) { logicSeed = seedId; asked.clear(); set({ result: r, err: r.err || "", area, logic: {} }); }
      else set({ result: r, err: r.err || "", area });
      break;
    }
    case "logic": set({ logic: { ...ui.logic, ...m.logic } }); break;
    case "error": waiting = false; set({ err: `The tracker's logic failed (${m.of}): ${m.message}` }); break;
  }
});
worker.post({ t: "init" });

// ---------- the save slot ----------
const KEY = "ootrr";
function loadSlot() {
  if (!ui.ready) return;
  const saved = save.get(KEY) as any;
  const seedFile = (saved && saved.seedFile) || (ui.seeds.length === 1 ? ui.seeds[0] : null);
  worker.post({ t: "load", saved: saved || null, seedFile });
  loaded = true; again = true;
  set({ slot: save.slot() });
}
function keepSlot(k: any) {
  try { save.set(KEY, k); } catch (e) { log.warn(`couldn't keep the tracker's state: ${e}`); }
}
save.loaded.on(() => loadSlot());

// ---------- reading the game ----------
const inPlay = () => { const s = gameState(); return s.mode === "play" || s.mode === "paused"; };
let reads = 0, lastErr = "";
function read() {
  if (!loaded || waiting || !inPlay()) return;
  try {
    const names = [...wantNames], values: [string, number | null][] = [];
    let set1 = 0, known = 0;
    for (let i = 0; i < names.length; i += 4096) {
      const part = names.slice(i, i + 4096), got = flags.getMany(part) as (number | null)[];
      part.forEach((n, j) => { const v = got[j] ?? null; if (v !== null) { known++; if (v) set1++; } values.push([n, v]); });
    }
    const decs = [...wantKeys], keys: string[] = [];
    let knownK = 0;
    for (let i = 0; i < decs.length; i += 4096) {
      const part = decs.slice(i, i + 4096), got = flags.placements(part.map(hex)) as (boolean | null)[];
      part.forEach((d, j) => { if (got[j] !== null && got[j] !== undefined) knownK++; if (got[j] === true) keys.push(d); });
    }
    const s = gameState(), p = player.state();
    const pos = p && p.position ? [p.position.x, p.position.y, p.position.z] : null;
    waiting = true; again = false; reads++;
    // (in the log, and at the window's foot while it is open: what the game answered)
    const diag = `Read ${reads}: ${known}/${names.length} flags known, ${set1} set; ${knownK}/${decs.length} places known, ${keys.length} done; ${s.map || "no map"}`;
    if (reads <= 3 || reads % 60 === 0) log.info(diag);
    if (diag !== ui.diag && win.isOpen) set({ diag }); else ui = { ...ui, diag };
    worker.post({ t: "read", values, keys, where: { map: s.map, pos, age: s.age } });
  } catch (e) {
    const msg = `Reading the game failed: ${e}`;
    if (msg !== lastErr) { lastErr = msg; log.error(msg); set({ err: msg }); }
  }
}
every(1, read);
// right away after a map loads or the game saves (a new area to follow, a check made just before)
mapLoaded.on(() => { again = true; });
saveWriting.on(() => { again = true; });
every(0.1, () => { if (again) read(); });
// The pins go away while the game's pause menu is open, and come back as it closes: the game's paused event, told at
// the first frame its pause manager says so (a mod's pause() leaves them; the game's own pause is `game`).
gamePaused.on((e) => { if (e.game !== ui.paused) set({ paused: e.game }); });
// (the pause as it was when the mod started is not told: read it once)
if (gameState().mode === "paused") set({ paused: true });
// The game hides its minimap in some places (a saved switch its areas set while Link is in them): the pins go and come
// back with it, the frame the switch changes. Read once too at the start and after each load (a listener's first read
// tells nothing).
const MAP_OFF = "MapIconDeactivateByAreaActor";
flagChanged.on((e) => { const h = !!e.value; if (h !== ui.mapHidden) set({ mapHidden: h }); }, { flag: MAP_OFF });
function readMapOff() { try { const h = !!(flags.getMany([MAP_OFF]) as (number | null)[])[0]; if (h !== ui.mapHidden) set({ mapHidden: h }); } catch { /* not in a game yet */ } }
readMapOff();
mapLoaded.on(() => readMapOff());
save.loaded.on(() => readMapOff());

// The game's minimap (MapMenu_00 small) draws the area's Mini_ picture, north up, at a fixed size: 0.45 virtual px per
// pixel of a 1067x1067 Mini_ picture, 0.3375 per pixel of a 2000x2000 one (Death Mountain Trail, Gerudo's Fortress,
// Sacred Forest Meadow). Where it puts that picture is the area's own: no rule found in the game's map tables
// (MapMenuInfo, MapCaptureInfo, MapParam), and it doesn't follow Link (Kakariko: Link moved, the picture didn't). So each
// area's spot is measured from the players' screenshots (the Mini_ picture matched against the screen, 2026-12-12) and
// kept in MINI_AT; an area not measured yet uses MINI_GUESS, Goron City's. Positions are virtual px of the game's 1920x1080
// picture, the Mini_ picture's top-left corner. The mods' virtual px are the height over 1080, over the whole window:
// with black bars beside a 16:9 picture, the picture (and the minimap) starts one bar in.
// A Mini_ picture is the area's 2000x1440 map picture shrunk to fit its width and centred: (x, y) of the map picture is
// (x * f + ox, y * f + oy) of the Mini_ one; Lost Woods and the Haunted Wasteland are shrunk more (measured).
// [x, y] of the Mini_ picture's top-left, and its virtual px per Mini_ pixel where it isn't the usual (0.45; 0.3375 for
// a 2000x2000 one): Gerudo's Fortress draws larger, and outside Ganon's Castle the game shows its second picture (the
// castle and its bridge, the first one shrunk to 0.45 inside it at (310.4, 481.2)), folded in here as a spot and a size.
type MiniAt = [number, number, number?];
const MINI_AT: Record<string, MiniAt> = {
  KokiriForest_Child: [1416.0, 687.0],
  KakarikoVillage_Child: [1474.8, 649.4],
  GoronCity_Child: [1490.0, 652.4],
  HyruleField_Child: [1464.8, 662.1],
  ZoraRiver_Child: [1405.0, 683.7],
  LakeHylia_Child: [1465.0, 661.8],
  GerudoValley_Child: [1470.4, 624.8],
  LonLonRanch_Child: [1464.4, 661.2],
  Market_Child: [1459.0, 641.3],
  Market_Adult: [1459.1, 641.3],
  HyruleCastle_Child: [1505.4, 647.5],
  Graveyard_Child: [1409.9, 722.5],
  GerudoValley_Adult: [1470.2, 624.8],
  LakeHylia_Adult: [1465.1, 662.6],
  GerudoFortress_Adult: [1450.8, 525.7, 0.4331],
  GanonCastle_Adult: [1530.2 + 310.4 * 0.45, 657.5 + 481.2 * 0.45, 0.45 * 0.45],
  DeathMountainTrail_Child: [1460.6, 490.0],
};
const MINI_GUESS: MiniAt = [1490.0, 652.4];
const BIG = /^(DeathMountainTrail|GerudoFortress|SacredForestMeadow)_/;
const SHRUNK: Record<string, [number, number, number]> = { LostWood: [0.4237, 109.8, 227.3], HountedWasteland: [0.4225, 111.3, 229.4] };
/** where a map picture's point (u, v of its 2000x1440) is on the game's picture: virtual px, no bar */
function miniPlace(key: string): ((u: number, v: number) => [number, number]) {
  const big = BIG.test(key), place = key.replace(/_(Child|Adult).*$/, "");
  const n = big ? 2000 : 1067;
  const [f, ox, oy] = SHRUNK[place] || [n / 2000, 0, (n - 1440 * (n / 2000)) / 2];
  // the adult map's spot, until measured: the child's
  const at = MINI_AT[key] || MINI_AT[key.replace("_Adult", "_Child")] || MINI_GUESS;
  const px = at[2] ?? (big ? 0.3375 : 0.45);
  return (u, v) => [at[0] + (u * 2000 * f + ox) * px, at[1] + (v * 1440 * f + oy) * px];
}
// The HUD root's canvas runs from (MINI_X, MINI_Y) of the picture to the window's bottom-right corner: it is one bar
// wider than 1920 - MINI_X, and its left edge is the picture's MINI_X (the bar to its left is outside it), so a point of
// the picture is at (x - MINI_X) of the canvas with or without bars.
const MINI_X = 1300, MINI_Y = 420, MINI_H = 1080 - MINI_Y;
/** the black bar beside the game's 16:9 picture, virtual px (0 without) */
function sideBar(): number {
  const sc = screen();
  if (!sc || !sc.scale) return 0;
  return Math.max(0, (sc.width / sc.scale - 1920) / 2);
}

// ---------- looks ----------
const C: Record<St, Color> = { g: "#3fb950", y: "#e3b341", r: "#f85149", done: "#6e7681" };
const LABEL: Record<St, string> = { g: "In logic", y: "Out of logic", r: "Inaccessible", done: "Done" };
const ORDER: Record<St, number> = { g: 0, y: 1, r: 2, done: 3 };
const KIND: Record<string, string> = { chest: "Chest", gs: "Skulltula", npc: "NPC", song: "Song", boss: "Boss", scrub: "Scrub", shop: "Shop",
  cow: "Cow", pot: "Pot", crate: "Crate", rupee: "Rupee", heart: "Heart", key: "Key", grass: "Grass", rock: "Rock", beehive: "Beehive", fairy: "Fairy" };
const s = styles({
  top: { flexDirection: "row", gap: 18, alignItems: "center", padding: { left: 4, right: 4 } },
  stat: { flexDirection: "row", gap: 6, alignItems: "center", flexShrink: 0 },
  one: { textWrapMode: "noWrap", flexShrink: 0 },
  dot: { size: { width: 10, height: 10 }, borderRadius: 5 },
  muted: { color: "$muted" },
  danger: { color: "$danger" },
  side: { size: { width: 330 }, flexShrink: 0, minSize: { height: 0 }, gap: 1 },
  fill: { flexGrow: 1, flexShrink: 1, minSize: { height: 0, width: 0 } },
  head: { color: "$muted", padding: { top: 8, bottom: 2, left: 8 } },
  areaRow: {
    flexDirection: "row", gap: 8, alignItems: "center", minSize: { height: 30 }, padding: { left: 8, right: 8, top: 2, bottom: 2 }, borderRadius: "$radius",
    hover: { background: "$selected" }, focus: { background: "$selected" }, selected: { background: "$selected", fontWeight: "bold" },
  },
  grow: { flexGrow: 1 },
  name: { flexGrow: 1, flexShrink: 1, minSize: { width: 0 }, textWrapMode: "noWrap" },
  title: { fontSize: "$text.large", fontWeight: "bold", textWrapMode: "noWrap", flexShrink: 0 },
  pane: { flexGrow: 1, flexShrink: 1, minSize: { width: 0, height: 0 }, gap: 8 },
  count: { fontVariantNumeric: "tabular", fontWeight: "bold" },
  checkRow: {
    flexDirection: "row", gap: 10, alignItems: "center", minSize: { height: 32 }, padding: { left: 8, right: 8, top: 2, bottom: 2 }, borderRadius: "$radius",
    hover: { background: "$selected" }, focus: { background: "$selected" },
  },
  doneText: { color: "$muted" },
  logic: { gap: 2, margin: { left: 30, right: 8, bottom: 6 }, padding: { left: 10, right: 10, top: 6, bottom: 6 }, borderRadius: "$radius", background: "$shade" },
  logicText: { fontSize: 14, color: "$muted" },
  logicNote: { fontSize: 14, color: "#e3b341" },
  rule: { fontSize: 14, color: "#a5d6ff" },
  tag: { fontSize: 13, color: "$muted", padding: { left: 6, right: 6 }, borderRadius: 4, background: "$shade", textWrapMode: "noWrap", flexShrink: 0 },
  ageOk: { fontSize: 13, color: "#3fb950", textWrapMode: "noWrap", flexShrink: 0 },
  ageOl: { fontSize: 13, color: "#e3b341", textWrapMode: "noWrap", flexShrink: 0 },
  chip: {
    flexDirection: "row", gap: 6, alignItems: "center", flexShrink: 0, padding: { left: 10, right: 10, top: 3, bottom: 3 }, borderRadius: 14,
    border: 1, borderColor: "$border", hover: { background: "$selected" }, focus: { borderColor: "$focus" },
  },
  chipOff: { opacity: 0.45 },
  tile: {
    flexDirection: "column", alignItems: "center", justifyContent: "start", gap: 2, size: { width: 92, height: 92 }, padding: 4, borderRadius: "$radius",
    hover: { background: "$selected" }, focus: { background: "$selected" },
  },
  tileIcon: { fontSize: 40, size: { width: 44, height: 44 } },
  tileLabel: { fontSize: 12, textAlign: "center", lineHeight: 1.1 },
  tileOff: { opacity: 0.3 },
  small: { fontSize: "$text.small" },
  // (a window draws no fill of its own: the game showed through the lists)
  win: { background: "#10141ae6", borderRadius: "$radius" },
  hud: { flexDirection: "row", gap: 10, alignItems: "center", padding: { left: 8, right: 8, top: 2, bottom: 2 }, background: "$shade", borderRadius: "$radius", fontSize: 18 },

});
const Dot = ({ st }: { st: St }) => <Box style={[s.dot, { background: C[st] }]} />;

// ---------- the window: the Location Tracker and the items ----------
function TopBar() {
  const u = useUi(), r = u.result;
  if (!r) return null;
  return (
    <Box style={s.top}>
      <Text style={[s.muted, s.one]}>{r.seed ? `Seed ${r.seed.seed}` : "No seed"}</Text>
      {(["done", "g", "y", "r"] as St[]).map((k) => (
        <Box key={k} style={s.stat}><Dot st={k} /><Text style={s.one}>{k === "done" ? `${LABEL[k]} ${r.all.done}/${r.total}` : `${LABEL[k]} ${r.all[k]}`}</Text></Box>
      ))}
      <Box style={s.grow} />
      <Button variant="ghost" onPress={() => { worker.post({ t: "seeds" }); set({ choose: true }); }}>Seed…</Button>
      <Button variant="ghost" help="The ages' logic the lists follow" onPress={() => worker.post({ t: "age", age: r.mapAge === "adult" ? "child" : "adult" })}>
        {r.mapAge === "adult" ? "Adult" : "Child"}
      </Button>
    </Box>
  );
}

function AreaList() {
  const u = useUi(), r = u.result;
  const by = new Map((r ? r.areas : []).map((a) => [a[0], a]));
  const row = (a: string) => {
    const t = by.get(a);
    if (!t) return null;   // (no checks there with this seed)
    const [, g, y, , done, n] = t, left = n - done;
    return (
      <Pressable key={a} style={s.areaRow} selected={a === u.area} onPress={() => set({ area: a })}>
        <Text maxLines={1} style={[s.name, left ? null : s.doneText]}>{a === (r && r.here && r.here.area) ? `${a}  •` : a}</Text>
        {g ? <Text style={[s.count, s.one, { color: C.g }]}>{String(g)}</Text> : null}
        {y ? <Text style={[s.count, s.one, { color: C.y }]}>{String(y)}</Text> : null}
        <Text style={[s.count, s.one, s.muted]}>{left ? `${left}` : "✓"}</Text>
      </Pressable>
    );
  };
  const extra = r ? r.areas.map((a) => a[0]).filter((a) => !u.overworld.includes(a) && !u.dungeons.includes(a)) : [];
  return (
    <Scroll style={s.side}>
      {r && r.here ? <Button variant="ghost" onPress={() => set({ area: (r.here as { area: string }).area })}>Where Link is</Button> : null}
      <Text style={s.head}>Overworld</Text>
      {[...u.overworld, ...extra].map(row)}
      <Text style={s.head}>Dungeons</Text>
      {u.dungeons.map(row)}
    </Scroll>
  );
}

function CheckRow({ c }: { c: Check }) {
  const u = useUi();
  const [n, , kind, st, , child, adult] = c;
  const age = (who: string, v: string) => (v === "ok" ? <Text style={s.ageOk}>{who}</Text> : v === "ol" ? <Text style={s.ageOl}>{who}</Text> : null);
  const open = u.showLogic || u.focusCheck === n;
  if (open) needLogic([n]);
  const lg = open ? u.logic[n] : undefined;
  return (
    <Column>
      <Pressable style={s.checkRow} focusKey={`check:${n}`} onPress={() => worker.post({ t: "toggle", n })}
        onFocus={() => { if (ui.focusCheck !== n) set({ focusCheck: n }); }}
        onBlur={() => { if (ui.focusCheck === n) set({ focusCheck: null }); }}
        help={st === "done" ? "Done: press to take the tick off" : "Press to tick it"}>
        <Dot st={st} />
        <Text maxLines={1} style={[s.name, st === "done" ? s.doneText : null]}>{n}</Text>
        {st !== "done" ? age("Child", child) : null}
        {st !== "done" ? age("Adult", adult) : null}
        {KIND[kind] ? <Text style={s.tag}>{KIND[kind]}</Text> : null}
      </Pressable>
      {open ? <LogicBox lg={lg} /> : null}
    </Column>
  );
}

// a check's logic, under its row: the page's describe() (its notes, region, the rule the logic uses, the ways in)
function LogicBox({ lg }: { lg: Logic | null | undefined }) {
  if (lg === undefined) return <Box style={s.logic}><Text style={s.muted}>…</Text></Box>;
  if (lg === null) return <Box style={s.logic}><Text style={s.muted}>No logic for this check in the tracker's data.</Text></Box>;
  return (
    <Column style={s.logic}>
      {lg.notes.map((t, i) => <Text key={`n${i}`} style={s.logicNote}>{t}</Text>)}
      <Text style={s.logicText}>{`Region: ${lg.region}`}</Text>
      <Text style={s.rule}>{lg.rule}</Text>
      {lg.ways.length ? <Text style={s.logicText}>{`Way in (${lg.ways.length + lg.more === 1 ? "1 entrance" : `${lg.ways.length + lg.more} entrances`}):`}</Text> : null}
      {lg.ways.map(([from, q], i) => <Text key={`w${i}`} style={s.rule}>{`${from} → ${q}`}</Text>)}
      {lg.more ? <Text style={s.muted}>{`+ ${lg.more} more`}</Text> : null}
    </Column>
  );
}

function Chips() {
  const u = useUi(), r = u.result;
  const t = { g: 0, y: 0, r: 0, done: 0 } as Record<St, number>;
  if (r) for (const c of r.checks) if (c[1] === u.area) t[c[3]]++;
  return (
    <Row gap={8} wrap>
      {(["g", "y", "r", "done"] as St[]).map((k) => (
        <Pressable key={k} style={[s.chip, u.show[k] ? null : s.chipOff]} onPress={() => set({ show: { ...ui.show, [k]: !ui.show[k] } })}>
          <Dot st={k} /><Text style={s.one}>{`${LABEL[k]} ${t[k]}`}</Text>
        </Pressable>
      ))}
      <Pressable style={[s.chip, u.showLogic ? null : s.chipOff]} onPress={() => set({ showLogic: !ui.showLogic })}
        help="Show every check's logic under it (the row the keys or pad are on shows its logic anyway)">
        <Text style={s.one}>Logic</Text>
      </Pressable>
    </Row>
  );
}

function AreaChecks() {
  const u = useUi(), r = u.result;
  if (!r) return null;
  const all = r.checks.filter((c) => c[1] === u.area);
  const list = all.filter((c) => u.show[c[3]]).sort((a, b) => ORDER[a[3]] - ORDER[b[3]] || (a[0] < b[0] ? -1 : 1));
  // (every row's logic in one ask, not a message a row)
  if (u.showLogic) needLogic(list.map((c) => c[0]));
  const t = r.areas.find((a) => a[0] === u.area);
  const key = r.keys.find((k) => k[0] === u.area);
  return (
    <Column style={s.pane}>
      <Row gap={14} align="center">
        <Text style={s.title}>{u.area}</Text>
        {t ? <Text style={[s.muted, s.one]}>{`${t[4]}/${t[5]} done`}</Text> : null}
        {key ? <Text style={[s.muted, s.one]}>{`Small Keys ${key[1]}/${key[2]}${key[3] === null ? "" : key[3] ? " · Boss Key" : " · no Boss Key"}`}</Text> : null}
      </Row>
      <Chips />
      <Scroll style={s.fill}>
        {list.length ? list.map((c) => <CheckRow key={c[0]} c={c} />)
          : <Text style={s.muted}>{all.length ? "Nothing to show with these filters." : "No checks here with this seed."}</Text>}
      </Scroll>
    </Column>
  );
}

// (one group of tiles at a time: a mod shows at most 64 pictures at once, 16 MB of them together, and the game's item
//  icons count; every tile at once, about 70, left some without their picture, 2026-12-12)
const GROUPS: [string, string[]][] = [["Items", ["inv"]], ["Equipment", ["gear"]], ["Songs", ["songs"]], ["Quest", ["rewards", "trade"]], ["Keys", []]];
function ItemsPane() {
  const u = useUi(), r = u.result;
  if (!r) return null;
  const at = Math.min(u.items, GROUPS.length - 1), [, groups] = GROUPS[at];
  return (
    <Column style={s.pane}>
      <Row gap={8}>
        {GROUPS.map(([title], i) => (
          <Pressable key={title} style={[s.chip, i === at ? null : s.chipOff]} onPress={() => set({ items: i })}><Text style={s.one}>{title}</Text></Pressable>
        ))}
      </Row>
      <Scroll style={s.fill}>
        {groups.length ? (
          <Row gap={4} wrap>
            {u.tiles.filter((t) => groups.includes(t.group)).map((t) => {
              const v = r.have[t.n] || 0, actor = t.actors[Math.max(0, Math.min(t.actors.length, v) - 1)];
              const label = t.label.replace(/-/g, "");
              return (
                <Pressable key={t.n} style={s.tile} help={`${label}: press to count it up (back to none after ${t.max})`}
                  onPress={() => worker.post({ t: "item", n: t.n, d: v >= t.max ? -v : 1 })}>
                  {actor ? <Icon item={actor} style={[s.tileIcon, v ? null : s.tileOff]} /> : <Box style={s.tileIcon} />}
                  <Text maxLines={2} style={[s.tileLabel, v ? null : s.muted]}>{t.max > 1 && v ? `${label} ${v}` : label}</Text>
                </Pressable>
              );
            })}
          </Row>
        ) : (
          <Column gap={6}>
            {r.keys.map(([d, sk, max, bk]) => (
              <Row key={d} gap={12}><Text style={s.name}>{d}</Text><Text style={s.one}>{`Small Keys ${sk}/${max}`}</Text>{bk === null ? null : <Text style={[s.one, bk ? null : s.muted]}>{bk ? "Boss Key" : "no Boss Key"}</Text>}</Row>
            ))}
          </Column>
        )}
      </Scroll>
    </Column>
  );
}

function NoSeed() {
  const u = useUi(), cur = u.result && u.result.seed;
  return (
    <Column gap={8} padding={12}>
      <Text>{cur ? `This save tracks seed ${cur.seed} (${cur.name}). Pick another to start a new run:` : "No seed loaded for this save."}</Text>
      <Text style={s.muted}>Copy your seed's Seed.ootrr (OOTRR puts one in the seed's own mod folder) into this mod's "seed" folder, then pick it here. Rename it to tell seeds apart.</Text>
      {u.seeds.map((f) => <Button key={f} onPress={() => { worker.post({ t: "seed", seedFile: f }); set({ choose: false }); }}>{f}</Button>)}
      {u.seeds.length ? null : <Text style={s.danger}>The seed folder has no .ootrr file yet.</Text>}
      <Row gap={8}>
        <Button variant="ghost" onPress={() => worker.post({ t: "seeds" })}>Look again</Button>
        {cur ? <Button variant="ghost" onPress={() => set({ choose: false })}>Back</Button> : null}
      </Row>
    </Column>
  );
}

function Tracker() {
  const u = useUi();
  const body = !u.ready ? <Text style={s.muted}>Starting…</Text>
    : !u.result || !u.result.seed || u.choose ? <NoSeed />
    : (
      <Tabs titles={["Locations", "Items"]} selected={u.tab} onChange={(i) => set({ tab: i })} style={s.fill}>
        <Row gap={14} align="stretch" grow={1} style={s.fill}><AreaList /><AreaChecks /></Row>
        <ItemsPane />
      </Tabs>
    );
  return (
    <Window title="Location Tracker" style={s.win} width={1280} height={760} density={0.8} resizable popOut closeOn="open">
      <Column gap={8} padding={8} grow={1} style={s.fill}>
        {u.err ? <Text style={s.danger}>{u.err}</Text> : null}
        {u.result && u.result.seed && !u.choose ? <TopBar /> : null}
        {body}
        {u.diag ? <Text style={[s.small, s.muted]}>{u.diag}</Text> : null}
      </Column>
    </Window>
  );
}

const win = mount(<Tracker />);
function toggleWindow() {
  if (win.isOpen) win.close(); else win.open();
}
action("open").pressed.on(toggleWindow);
try { pauseMenu.addButton({ label: "OOTRR Tracker" }).pressed.on(toggleWindow); }
catch (e) { log.warn(`no room for the tracker's pause menu button: ${e}`); }

// ---------- the pins on the game's minimap ----------
// A HUD root in the bottom-right corner covers the minimap from its top-left to the screen's edges, and draws each pin
// where the map tracker has it on the map's picture (MINI_*, above). It hides with the game's HUD.
/** what the pins draw now (null: no pins to show) */
function pinsDraw(): ((d: Draw) => void) | null {
  const r = ui.result;
  if (!r || !r.mini || !r.mini.pins.length || getSetting("mini") === false) return null;
  // which pins: 0 in logic, 1 in and out of logic, 2 every check left
  const show = Number(getSetting("mini_show") ?? 0);
  // (a "?" pin shows whatever the filter: there's something to find behind it)
  const pins = r.mini.pins.filter((p) => p[7] || (show >= 2 ? true : show === 1 ? p[4] + p[5] > 0 : p[4] > 0));
  if (!pins.length) return null;
  const dx = Number(getSetting("mini_x") || 0), dy = Number(getSetting("mini_y") || 0), k = Number(getSetting("mini_size") || 100) / 100;
  const at = miniPlace(r.mini.key);
  // (the size setting grows the pins' spread about the picture's bottom-right corner, where the minimap sits)
  return (d: Draw) => {
    for (const [pu, pv, , n, g, y, rr, q] of pins) {
      const [x, yy] = at(pu, pv);
      const cx = 1920 - (1920 - x) * k - MINI_X + dx, cy = 1080 - (1080 - yy) * k - MINI_Y + dy;
      if (q) {
        // a door, hole or boss door not known yet: the page's grey "?"
        d.circle({ x: cx, y: cy, r: 7.5, fill: "#30363d", stroke: "#0d1117", lineWidth: 1.5 });
        d.text("?", { x: cx, y: cy - 7, size: 12, weight: "bold", align: "center", color: "#e6edf3" });
        continue;
      }
      // the states shown (the filter), as the page's pie: green, yellow, red clockwise from the top, by how many
      const parts = ([["g", g], ["y", show >= 1 ? y : 0], ["r", show >= 2 ? rr : 0]] as [St, number][]).filter(([, c]) => c > 0);
      const total = parts.reduce((a, [, c]) => a + c, 0);
      const rad = n > 1 ? 6 : 4.5;
      if (parts.length < 2) d.circle({ x: cx, y: cy, r: rad, fill: C[parts.length ? parts[0][0] : "r"], stroke: "#0d1117", lineWidth: 1.5 });
      else {
        let from = -Math.PI / 2;
        for (const [st, c] of parts) {
          const to = from + (c / total) * Math.PI * 2, steps = Math.max(2, Math.ceil(((to - from) / (Math.PI * 2)) * 24));
          const pts: [number, number][] = [[cx, cy]];
          for (let i = 0; i <= steps; i++) { const a = from + ((to - from) * i) / steps; pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]); }
          d.path({ points: pts, closed: true, fill: C[st] });
          from = to;
        }
        d.circle({ x: cx, y: cy, r: rad, stroke: "#0d1117", lineWidth: 1.5 });
      }
    }
  };
}
// The pins are drawn through a canvas handle, not by rendering: redraw() sends the drawing at once, so a pause takes
// them away and an unpause brings them back in the same frame (a render waited a frame or two). Every change of the
// UI's state redraws them; while the game is paused, or hides its minimap, they draw nothing.
const pinCanvas = createCanvas();
const noPins = (_d: Draw) => {};
function redrawPins() { const f = pinsDraw(); pinCanvas.redraw(f && !ui.paused && !ui.mapHidden ? f : noPins); }
watchers.add(redrawPins);
function Mini() {
  useUi();
  if (!pinsDraw()) return null;
  const bar = sideBar(), w = 1920 - MINI_X + bar;
  return <Canvas canvas={pinCanvas} style={{ size: { width: w, height: MINI_H } }} />;
}
mount(<Mini />, { surface: "hud", region: "bottom-right", anchor: "end", margin: 0, id: "minimap", title: "OOTRR pins on the minimap" });

// ---------- the HUD line ----------
function Hud() {
  const u = useUi(), r = u.result;
  if (!r || !r.seed || getSetting("hud") === false) return null;
  const here = r.here ? r.areas.find((a) => a[0] === (r.here as { area: string }).area) : null;
  return (
    <Box style={s.hud}>
      <Text>{`OOTRR ${r.all.done}/${r.total}`}</Text>
      <Box style={s.stat}><Dot st="g" /><Text>{`${r.all.g} in logic`}</Text></Box>
      {here ? <Text style={s.muted}>{`${here[0]}: ${here[1]}`}</Text> : null}
    </Box>
  );
}
// (small, at the very top: the game's hearts start about 70 virtual px down)
mount(<Hud />, { surface: "hud", region: "top-left", margin: 6, id: "line", title: "OOTRR Tracker" });
