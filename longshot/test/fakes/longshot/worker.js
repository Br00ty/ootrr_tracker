import { event } from "./_host.js";
const toWorker = [], toMod = [];
const workerSide = event(), modSide = event(), errors = event();
export const parent = { message: { on: (fn) => workerSide.on(fn) }, post: (m) => toMod.push(JSON.parse(JSON.stringify(m))) };
export const posted = [];   // (qjs_worker.js's view: what the worker posted)
export function deliver(m) { workerSide.fire(JSON.parse(JSON.stringify(m))); posted.push(...toMod.splice(0)); }
let started = null;
export function start(path) {
  started = import((globalThis.MOD_DIR || "longshot") + "/" + path);
  return { running: true, post: (m) => toWorker.push(JSON.parse(JSON.stringify(m))), terminate() {}, message: { on: (fn) => modSide.on(fn) }, error: errors };
}
/** one frame's worth of messages each way (the worker first, then what it posted reaches the mod) */
export async function pump() {
  if (started) await started;
  while (toWorker.length) workerSide.fire(toWorker.shift());
  while (toMod.length) { const m = toMod.shift(); if (m && m.t === "result") lastResult = m; modSide.fire(m); }
}
/** (tests) the last result the worker sent the mod, and a doctored one sent in its place */
export let lastResult = null;
export function toMod_(m) { toMod.push(JSON.parse(JSON.stringify(m))); }
export default { start, parent };
