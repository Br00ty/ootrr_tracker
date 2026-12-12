// OOTRR Tracker for Longshot: the OOTRR map and item tracker (https://br00ty.github.io/ootrr_tracker/) inside the game.
// Built on REALAZK's OOTRR randomizer.
//
// The tracker's logic is the tracker page's own (src/gen/core.js, generated from it), run in a worker (src/worker.ts)
// off the game's thread. This script reads the game: every second in play, the flags the logic asks for (by name) and
// the done placements, and where Link is; the worker answers with every check's state. It keeps the tracker's state with
// the save slot (longshot/storage's save scope, which the game commits when it saves), and draws the window (a map with
// the checks' pins, the check lists, the items), a line on the HUD, and a button on the pause menu.
import { state as gameState, flags, pauseMenu, mapLoaded, saveWriting } from "longshot/game";
import player from "longshot/player";
import { save } from "longshot/storage";
import { start } from "longshot/worker";
import { action } from "longshot/input";
import { every } from "longshot/time";
import { get as getSetting } from "longshot/settings";
import romfs from "longshot/romfs";
import { global as kept } from "longshot/storage";
import { has } from "longshot";
import { toBase64 } from "./mapart.js";
import log from "longshot/log";
import {
  Box, Canvas, Icon, Pressable, Scroll, Text, Window, mount, styles, useSyncExternalStore,
} from "longshot/ui";
import type { Color, Draw, PointerEvent } from "longshot/ui";
import { Button, Column, Row, Tabs } from "longshot/ui/kit";

// ---------- the tracker's state, as the UI sees it ----------
type St = "g" | "y" | "r" | "done";
type Check = [name: string, area: string, kind: string, st: St, stAll: St];
type Tile = { n: string; label: string; max: number; group: string; actors: string[] };
type Result = {
  seed: { name: string; seed: string; generator: string } | null; total: number;
  all: Record<St, number>; areas: [area: string, g: number, y: number, r: number, done: number, n: number][];
  checks: Check[]; have: Record<string, number>; keys: [dungeon: string, small: number, max: number, boss: number | null][];
  mapAge: "child" | "adult"; here: { area: string; floor: string | null } | null; hearts: number; tokens: number;
  err?: string | null;
};
type Pin = [u: number, v: number, st: St, g: number, y: number, r: number, done: number, names: string[]];
type MapView = {
  area: string; key: string | null; floors: string[]; floor: string | null; pins: Pin[]; loose: [string, St][];
  age: "child" | "adult" | null; picture: string | null; link: [number, number] | null;
};
type Ui = {
  ready: boolean; tiles: Tile[]; overworld: string[]; dungeons: string[]; seeds: string[];
  result: Result | null; map: MapView | null; area: string; floor: Record<string, string>; pin: number;
  tab: number; err: string; slot: number | null; busy: boolean; choose: boolean; diag: string;
};
let ui: Ui = {
  ready: false, tiles: [], overworld: [], dungeons: [], seeds: [], result: null, map: null, area: "Kokiri Forest",
  floor: {}, pin: -1, tab: 0, err: "", slot: null, busy: false, choose: false, diag: "",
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
let lastHere = "";        // where Link was at the last read (area|floor)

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
      // Follow Link (the page's followLink): the map moves when Link goes into another area or floor, and stays on
      // the one the player picked while he doesn't
      let area = ui.area, floor = ui.floor;
      const here = r.here ? `${r.here.area}|${r.here.floor || ""}` : "";
      if (r.here && here !== lastHere && getSetting("follow") !== false) {
        area = r.here.area;
        if (r.here.floor) floor = { ...ui.floor, [r.here.area]: r.here.floor };
      }
      lastHere = here;
      set({ result: r, err: r.err || "", area, floor, pin: area === ui.area ? ui.pin : -1 });
      if (win.isOpen) askMap();
      break;
    }
    case "map": set({ map: m as MapView }); wantArt((m as MapView).key); break;
    case "mosaic": artDone(m.key, m.m || null, m.err || ""); break;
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
  set({ slot: save.slot(), map: null, pin: -1 });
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
    // (shown at the window's foot: what the game answered, to tell a read that finds nothing from one that isn't made)
    const diag = `Read ${reads}: ${known}/${names.length} flags known, ${set1} set; ${knownK}/${decs.length} places known, ${keys.length} done; ${s.map || "no map"}`;
    if (reads <= 3 || reads % 60 === 0) log.info(diag);
    if (diag !== ui.diag && win.isOpen) set({ diag }); else ui = { ...ui, diag };
    worker.post({ t: "read", values, keys, where: { map: s.map, pos } });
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

// ---------- the maps' pictures, from the player's own game ----------
// A map's texture (UI/CustomTex/Map/...) is read here (longshot/romfs, off the game's thread), sent to the worker in
// parts, and made into a mosaic of a few thousand rectangles there (mapart.js). Each is made once and kept (the global
// scope of the mod's storage), so it shows at once from then on.
type Art = { w: number; h: number; colors: string[]; rects: number[][] };
const ART_V = 1;
const art = new Map<string, Art | "loading" | "none">();
const artQueue: string[] = [];
let artBusy: { key: string; bytes: Uint8Array; at: number; part: number; parts: number } | null = null;
const PART = 3 * 65536;   // (bytes a message: base64 of a multiple of 3, well under the 1 MB a message)
function texPath(key: string): string | null {
  const field = /^([A-Za-z]+)_(Child|Adult)$/.exec(key);
  const tries = field ? [`UI/CustomTex/Map/Field/${key}_00.bntx.zs`]
    : ["_Main", "_State00_Main", "_Lv1_Main", "_Lv1_State00_Main", "_Lv0_Main", "_Lv0_State00_Main"].map((x) => `UI/CustomTex/Map/Dungeon/${key}${x}.bntx.zs`);
  for (const p of tries) { try { if (romfs.size(p) !== null) return p; } catch (e) { /* (not this one) */ } }
  return null;
}
function wantArt(key: string | null) {
  if (!key || art.has(key)) return;
  const saved = kept.get(`map:${ART_V}:${key}`) as Art | null;
  if (saved && saved.rects) { art.set(key, saved); set({}); return; }
  if (!has("romfs.load")) { art.set(key, "none"); return; }
  art.set(key, "loading");
  artQueue.push(key);
  nextArt();
}
async function nextArt() {
  if (artBusy || !artQueue.length) return;
  const key = artQueue.shift() as string;
  const path = texPath(key);
  if (!path) { art.set(key, "none"); set({}); nextArt(); return; }
  try {
    const bytes = new Uint8Array(await romfs.load(path));
    artBusy = { key, bytes, at: 0, part: 0, parts: Math.ceil(bytes.length / PART) };
  } catch (e) {
    log.warn(`couldn't read ${path}: ${e}`);
    art.set(key, "none"); set({}); nextArt();
  }
}
// one part a frame: base64 of 196 KB is a few ms of script
every(0.05, () => {
  const b = artBusy;
  if (!b || b.part >= b.parts) return;
  const end = Math.min(b.bytes.length, b.at + PART);
  worker.post({ t: "tex", key: b.key, part: b.part, parts: b.parts, b64: toBase64(b.bytes, b.at, end) });
  b.at = end; b.part++;
});
function artDone(key: string, m: Art | null, err: string) {
  if (artBusy && artBusy.key === key) artBusy = null;
  if (m) {
    art.set(key, m);
    try { kept.set(`map:${ART_V}:${key}`, m); } catch (e) { log.warn(`couldn't keep the map ${key}: ${e}`); }
  } else {
    art.set(key, "none");
    log.warn(`no picture for the map ${key}: ${err}`);
  }
  set({});
  nextArt();
}
// a mosaic's rectangles in a canvas's virtual px: one Float32Array a colour
const scaled = new Map<string, Float32Array[]>();
function artRects(key: string, a: Art, w: number, h: number): Float32Array[] {
  const id = `${key}|${w}|${h}`;
  let out = scaled.get(id);
  if (!out) {
    const sx = w / a.w, sy = h / a.h;
    out = a.rects.map((r) => { const f = new Float32Array(r.length); for (let i = 0; i < r.length; i += 4) { f[i] = r[i] * sx; f[i + 1] = r[i + 1] * sy; f[i + 2] = r[i + 2] * sx; f[i + 3] = r[i + 3] * sy; } return f; });
    scaled.set(id, out);
  }
  return out;
}

// ---------- the window ----------
const C: Record<St, Color> = { g: "#3fb950", y: "#e3b341", r: "#f85149", done: "#6e7681" };
const LABEL: Record<St, string> = { g: "In logic", y: "Out of logic", r: "Inaccessible", done: "Done" };
const s = styles({
  top: { flexDirection: "row", gap: 14, alignItems: "center", padding: { left: 4, right: 4 } },
  stat: { flexDirection: "row", gap: 6, alignItems: "center" },
  dot: { size: { width: 10, height: 10 }, borderRadius: 5 },
  muted: { color: "$muted" },
  danger: { color: "$danger" },
  side: { size: { width: 250 }, gap: 2 },
  list: { size: { width: 330 }, gap: 2 },
  areaRow: {
    flexDirection: "row", gap: 8, alignItems: "center", padding: { left: 8, right: 8, top: 3, bottom: 3 }, borderRadius: "$radius",
    hover: { background: "$selected" }, focus: { background: "$selected" }, selected: { background: "$selected", fontWeight: "bold" },
  },
  grow: { flexGrow: 1 },
  checkRow: {
    flexDirection: "row", gap: 8, alignItems: "center", padding: { left: 8, right: 8, top: 2, bottom: 2 }, borderRadius: "$radius",
    hover: { background: "$selected" }, focus: { background: "$selected" },
  },
  doneText: { color: "$muted" },
  map: { size: { width: 560, height: 403 } },
  tile: {
    flexDirection: "column", alignItems: "center", justifyContent: "start", gap: 2, size: { width: 92, height: 92 }, padding: 4, borderRadius: "$radius",
    hover: { background: "$selected" }, focus: { background: "$selected" },
  },
  tileIcon: { fontSize: 40, size: { width: 44, height: 44 } },
  tileLabel: { fontSize: 12, textAlign: "center", lineHeight: 1.1 },
  tileOff: { opacity: 0.3 },
  small: { fontSize: "$text.small" },
  hud: { flexDirection: "row", gap: 12, alignItems: "center", padding: { left: 10, right: 10, top: 6, bottom: 6 }, background: "$shade", borderRadius: "$radius" },
});
const Dot = ({ st }: { st: St }) => <Box style={[s.dot, { background: C[st] }]} />;

function TopBar() {
  const u = useUi(), r = u.result;
  return (
    <Box style={s.top}>
      <Text style={s.muted}>{r && r.seed ? `Seed ${r.seed.seed}` : "No seed"}</Text>
      {r ? (["done", "g", "y", "r"] as St[]).map((k) => (
        <Box key={k} style={s.stat}><Dot st={k} /><Text>{k === "done" ? `${LABEL[k]} ${r.all.done}/${r.total}` : `${LABEL[k]} ${r.all[k]}`}</Text></Box>
      )) : null}
      <Box style={s.grow} />
      <Button variant="ghost" onPress={() => { worker.post({ t: "seeds" }); set({ choose: true }); }}>Seed…</Button>
      {r ? <Button variant="ghost" onPress={() => worker.post({ t: "age", age: r.mapAge === "adult" ? "child" : "adult" })}>
        {r.mapAge === "adult" ? "Adult" : "Child"}
      </Button> : null}
    </Box>
  );
}

function AreaList() {
  const u = useUi(), r = u.result;
  const by = new Map((r ? r.areas : []).map((a) => [a[0], a]));
  // the map's areas: an area merged into another's map (Lon Lon Ranch into Hyrule Field) counts with it
  const row = (a: string) => {
    const t = by.get(a);
    const g = t ? t[1] : 0, left = t ? t[5] - t[4] : 0;
    return (
      <Pressable key={a} style={s.areaRow} selected={a === u.area} onPress={() => { set({ area: a, pin: -1 }); askMap(); }}>
        <Text style={s.grow}>{a}</Text>
        {g ? <Text style={{ color: C.g, fontWeight: "bold" }}>{String(g)}</Text> : null}
        <Text style={s.muted}>{left ? String(left) : ""}</Text>
      </Pressable>
    );
  };
  return (
    <Scroll style={s.side}>
      <Text style={s.muted}>Overworld</Text>
      {u.overworld.map(row)}
      <Text style={s.muted}>Dungeons</Text>
      {u.dungeons.map(row)}
    </Scroll>
  );
}

function CheckRow({ n, st }: { n: string; st: St }) {
  return (
    <Pressable style={s.checkRow} onPress={() => worker.post({ t: "toggle", n })} help="Tick or untick it">
      <Dot st={st} />
      <Text style={st === "done" ? s.doneText : s.grow}>{n}</Text>
    </Pressable>
  );
}

const W = 560, H = 403;
function MapPane() {
  const u = useUi(), m = u.map;
  if (!m || m.area !== u.area) return <Box style={s.map}><Text style={s.muted}>Loading the map…</Text></Box>;
  if (!m.key) return <Box style={s.map}><Text style={s.muted}>The game has no map for {u.area}: its checks are listed beside it.</Text></Box>;
  const draw = (d: Draw) => {
    const a = m.key ? art.get(m.key) : undefined;
    d.rect({ x: 0, y: 0, w: W, h: H, fill: "#161b22", stroke: "#30363d", lineWidth: 1 });
    if (m.picture) d.image(m.picture, { x: 0, y: 0, w: W, h: H, fit: "fill" });
    else if (a && typeof a === "object") artRects(m.key as string, a, W, H).forEach((f, i) => d.rects(f, { color: a.colors[i] as Color }));
    else if (a === "loading") d.text("Making the map's picture from your game…", { x: W / 2, y: H - 22, size: "small", align: "center", color: "$muted" });
    m.pins.forEach((p, i) => {
      const [u0, v0, st, g, y, r] = p, x = u0 * W, yy = v0 * H, left = g + y + r;
      const big = i === u.pin;
      d.circle({ x, y: yy, r: big ? 12 : 9, fill: C[st], stroke: big ? "#ffffff" : "#0d1117", lineWidth: 2 });
      if (left > 1) d.text(String(left), { x, y: yy + 4, size: 11, align: "center", color: "#0d1117", weight: "bold" });
    });
    if (m.link) {
      const x = m.link[0] * W, y = m.link[1] * H;
      d.path({ points: [[x, y - 10], [x + 8, y + 8], [x, y + 3], [x - 8, y + 8]], closed: true, fill: "#c8202a", stroke: "#f6e7c1", lineWidth: 2 });
    }
  };
  const pick = (e: PointerEvent) => {
    if (e.kind !== "down") return;
    let best = -1, bd = 16;
    m.pins.forEach((p, i) => { const d = Math.hypot(p[0] * W - e.x, p[1] * H - e.y); if (d < bd) { bd = d; best = i; } });
    set({ pin: best });
  };
  return <Canvas style={s.map} onDraw={draw} onPointer={pick} cursor="pointer" />;
}

function MapSide() {
  const u = useUi(), m = u.map, r = u.result;
  if (!r) return null;
  // the selected pin's checks, or the area's
  const names = m && u.pin >= 0 && m.pins[u.pin] ? new Set(m.pins[u.pin][7]) : null;
  const list = r.checks.filter((c) => (names ? names.has(c[0]) : c[1] === u.area || (m && m.loose.some((l) => l[0] === c[0]))));
  const order: Record<St, number> = { g: 0, y: 1, r: 2, done: 3 };
  list.sort((a, b) => order[a[3]] - order[b[3]] || (a[0] < b[0] ? -1 : 1));
  return (
    <Column style={s.list} gap={4}>
      <Row gap={8} align="center">
        <Text style={s.grow}>{names ? "This pin" : u.area}</Text>
        {names ? <Button variant="ghost" onPress={() => set({ pin: -1 })}>All</Button> : null}
      </Row>
      {m && m.floors.length > 1 ? (
        <Row gap={4} wrap>
          {m.floors.map((f) => <Button key={f} variant={f === m.floor ? "primary" : "ghost"} onPress={() => { set({ floor: { ...u.floor, [u.area]: f }, pin: -1 }); askMap(f); }}>{f}</Button>)}
        </Row>
      ) : null}
      <Scroll style={s.grow}>
        {list.length ? list.map((c) => <CheckRow key={c[0]} n={c[0]} st={c[3]} />) : <Text style={s.muted}>No checks here.</Text>}
      </Scroll>
    </Column>
  );
}

function ItemsPane() {
  const u = useUi(), r = u.result;
  if (!r) return null;
  const groups: [string, string][] = [["inv", "Items"], ["gear", "Equipment"], ["songs", "Songs"], ["rewards", "Dungeon rewards"], ["trade", "Trade quests"]];
  return (
    <Scroll style={s.grow}>
      <Column gap={10}>
        {groups.map(([g, title]) => (
          <Column key={g} gap={4}>
            <Text style={s.muted}>{title}</Text>
            <Row gap={4} wrap>
              {u.tiles.filter((t) => t.group === g).map((t) => {
                const v = r.have[t.n] || 0, actor = t.actors[Math.max(0, Math.min(t.actors.length, v) - 1)];
                return (
                  <Pressable key={t.n} style={s.tile} help={`${t.label}: press to count it up (back to none after ${t.max})`}
                    onPress={() => worker.post({ t: "item", n: t.n, d: v >= t.max ? -v : 1 })}>
                    {actor ? <Icon item={actor} style={[s.tileIcon, v ? null : s.tileOff]} /> : <Box style={s.tileIcon} />}
                    <Text maxLines={2} style={[s.tileLabel, v ? null : s.muted]}>{t.max > 1 && v ? `${t.label.replace(/-/g, "")} ${v}` : t.label.replace(/-/g, "")}</Text>
                  </Pressable>
                );
              })}
            </Row>
          </Column>
        ))}
        <Column gap={4}>
          <Text style={s.muted}>Dungeon keys</Text>
          {r.keys.map(([d, sk, max, bk]) => (
            <Row key={d} gap={12}><Text style={s.grow}>{d}</Text><Text>{`${sk}/${max}`}</Text>{bk === null ? null : <Text style={bk ? null : s.muted}>{bk ? "Boss Key" : "no Boss Key"}</Text>}</Row>
          ))}
        </Column>
      </Column>
    </Scroll>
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
      <Tabs titles={["Map", "Items"]} selected={u.tab} onChange={(i) => set({ tab: i })}>
        <Row gap={10} align="start"><AreaList /><MapPane /><MapSide /></Row>
        <ItemsPane />
      </Tabs>
    );
  return (
    <Window title="Map and items" width={1180} height={640} resizable popOut closeOn="open" onClose={() => set({ pin: -1 })}>
      <Column gap={8} padding={8} grow={1}>
        {u.err ? <Text style={s.danger}>{u.err}</Text> : null}
        {u.result && u.result.seed ? <TopBar /> : null}
        {body}
        {u.diag ? <Text style={[s.small, s.muted]}>{u.diag}</Text> : null}
      </Column>
    </Window>
  );
}

function askMap(floor?: string) {
  worker.post({ t: "map", area: ui.area, floor: floor || ui.floor[ui.area] || null });
}
const win = mount(<Tracker />);
function toggleWindow() {
  if (win.isOpen) { win.close(); return; }
  askMap();
  win.open();
}
action("open").pressed.on(toggleWindow);
try { pauseMenu.addButton({ label: "OOTRR Tracker" }).pressed.on(toggleWindow); }
catch (e) { log.warn(`no room for the tracker's pause menu button: ${e}`); }

// ---------- the HUD line ----------
function Hud() {
  const u = useUi(), r = u.result;
  if (!r || !r.seed || getSetting("hud") === false) return null;
  const here = r.areas.find((a) => a[0] === u.area);
  return (
    <Box style={s.hud}>
      <Text>{`OOTRR ${r.all.done}/${r.total}`}</Text>
      <Box style={s.stat}><Dot st="g" /><Text>{`${r.all.g} in logic`}</Text></Box>
      {here ? <Text style={s.muted}>{`${u.area}: ${here[1]}`}</Text> : null}
    </Box>
  );
}
mount(<Hud />, { surface: "hud", region: "top-left", id: "line", title: "OOTRR Tracker" });
