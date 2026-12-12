// The map mosaics on QuickJS-ng, from game map files (MAPDIR: a folder of the game's UI/CustomTex/Map): rects, time.
// qjsrun longshot/test/qjs_mapart.js   (prints JSON lines "MOSAIC <name> {...}" for a preview)
import T from "../src/gen/texdec.js";
import { mosaic, toBase64, fromBase64 } from "../src/mapart.js";
const dir = globalThis.MAPDIR || "/mnt/user-data/uploads/Map";
for (const f of ["Field/KokiriForest_Child_00", "Field/HyruleField_Adult_00", "Field/LostWood_Child_00", "Dungeon/ForestTemple_1F_Main", "Dungeon/WaterTemple_2F_Lv1_Main"]) {
  const raw = new Uint8Array(readBytes(`${dir}/${f}.bntx.zs`));
  // through base64 and back, as the mod sends it
  const parts = []; for (let i = 0; i < raw.length; i += 3 * 40000) parts.push(toBase64(raw, i, Math.min(raw.length, i + 3 * 40000)));
  const back = fromBase64(parts);
  const same = back.length === raw.length && back.every((v, i) => v === raw[i]);
  const t = nowMs(); const m = mosaic(T, back); const ms = nowMs() - t;
  print(`${f}: ${m.w}x${m.h}, ${m.colors.length} colours, ${m.count} rects, ${ms | 0} ms, base64 ${same ? "same" : "DIFFERENT"}, ${JSON.stringify(m).length} bytes`);
  print("MOSAIC " + f.split("/")[1] + " " + JSON.stringify(m));
}
