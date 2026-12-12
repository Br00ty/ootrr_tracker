// fake longshot/romfs: the game's UI/CustomTex/Map files from a folder of them (ROMFS_MAP, default the uploads' Map)
const file = (p) => { const m = /^UI\/CustomTex\/Map\/(.+)$/.exec(p); return m ? `${globalThis.ROMFS_MAP || "/mnt/user-data/uploads/Map"}/${m[1]}` : null; };
export function size(p) { const f = file(p); const b = f && readBytes(f); return b ? b.byteLength : null; }
export function load(p) { const f = file(p); const b = f && readBytes(f); return b ? Promise.resolve(b) : Promise.reject(new Error("UnknownNameError: " + p)); }
export default { size, load };
