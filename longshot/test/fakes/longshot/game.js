import { host, event } from "./_host.js";
export const update = event(), frame = event(), mapLoaded = event(), saveWriting = event(), paused = event(), flagChanged = event();
export function state() { return Object.freeze({ frame: host.frame, mode: host.mode, map: host.map, age: host.age, loading: false }); }
export const flags = {
  get(n) { return host.flags.get(n) ?? 0; }, has(n) { return host.flags.has(n); },
  getMany(names) { if (names.length > 4096) throw new Error("ArgumentError: more than 4096"); return names.map((n) => (host.flags.has(n) ? host.flags.get(n) : null)); },
  placements(ids) { if (ids.length > 4096) throw new Error("ArgumentError: more than 4096"); for (const i of ids) if (!/^(0x)?[0-9a-f]{16}$/.test(i)) throw new Error("ArgumentError: id " + i); return ids.map((i) => host.done.has(i.replace(/^0x/, ""))); },
};
export const pauseMenu = { addButton(o) { const b = { label: o.label, pressed: event() }; host.pause.push(b); return b; } };
export default { update, frame, mapLoaded, saveWriting, paused, flagChanged, state, flags, pauseMenu };
