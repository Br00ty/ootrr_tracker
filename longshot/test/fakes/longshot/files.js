// fake longshot/files: the mod's folder is MOD_DIR (the runner's cwd-relative path); list() from LISTING
const dir = () => globalThis.MOD_DIR || "longshot";
export function textSync(p) { const t = readFile(`${dir()}/${p}`); if (t === null) throw new Error(`NotFoundError: ${p}`); return t; }
export function list(folder) { return (globalThis.LISTING || {})[folder] || []; }
export function exists(p) { return readFile(`${dir()}/${p}`) !== null; }
export default { textSync, bytesSync, list, exists };
// (bytes: readBytes gives the file's bytes as an ArrayBuffer, null when missing)
export function bytesSync(p) { const b = readBytes(`${dir()}/${p}`); if (b === null || b === undefined) throw new Error(`NotFoundError: ${p}`); return b; }
