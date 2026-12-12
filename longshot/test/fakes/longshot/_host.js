// The fake game's shared state for the end-to-end test: events, timers, the UI's host side, the worker's queue.
export function event() {
  const ls = new Set();
  return { on(fn) { ls.add(fn); return { off() { ls.delete(fn); }, [Symbol.dispose]() { ls.delete(fn); } }; }, fire(e) { for (const f of [...ls]) f(e); }, get size() { return ls.size; } };
}
export const host = {
  frame: 0, mode: "title", map: null, age: null, pos: null,
  flags: new Map(), done: new Set(),   // flag values by name; done placements by hex id
  settings: { hud: true, follow: true, open: "F3" },
  timers: [],                          // { every, next, fn }
  flush: null, onEvents: null, ops: [], commits: 0,
  pause: [],                           // pause menu buttons
  actions: new Map(),
  store: new Map(), slot: null,
  log: [],
};
