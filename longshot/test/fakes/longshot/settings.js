import { host } from "./_host.js";
export function get(id) { return host.settings[id] ?? null; }
export default { get };
