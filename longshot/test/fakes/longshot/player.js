import { host } from "./_host.js";
export function state() { return host.mode === "title" ? null : Object.freeze({ frame: host.frame, position: host.pos ? { x: host.pos[0], y: host.pos[1], z: host.pos[2] } : null, life: 12 }); }
export default { state };
