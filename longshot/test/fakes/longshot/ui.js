// longshot/ui for the end-to-end test: Longshot's own UI runtime (game/modapi/ui/runtime.js), over a host that keeps
// the batches it commits (host.ops) and hands events back (host.onEvents).
import { host } from "./_host.js";
import * as game from "./game.js";
import * as L from "./longshot.js";
import * as P from "./permissions.js";
const make = (0, eval)("(" + readFile(globalThis.UI_RUNTIME) + ")");
const native = {
  commit(batch) { host.ops.push(...batch); host.commits++; return true; },
  notify(text) { host.log.push(["notify", text]); },
  onEvents(fn) { host.onEvents = fn; },
  frameCpuMs() { return null; },
  sliceFibers() { return 0; },
  requestFlush(fn) { host.flush = fn; },
  settings: { get: (id) => host.settings[id] ?? null, set: (id, v) => { host.settings[id] = v; }, onChange() {}, spec: () => "null" },
  measure(t) { return { width: String(t).length * 8, height: 18 }; },
  hideGameHud() { return { release() {} }; }, setHudVisibility() { return { release() {} }; }, showActionPrompt() { return { release() {} }; },
  project() { return null; }, screen() { return { width: 1920, height: 1080, scale: 1.5 }; }, actorRef() { return null; },
};
const mods = make(native, { game, longshot: L, permissions: P });
const u = mods["longshot/ui"];
export const jsxRuntime = mods["longshot/ui/jsx-runtime"];
export const { h, Fragment, mount, memo, share, styles, measure, settingSpec, useState, useReducer, useRef, useMemo, useEffect, useGame,
  useSetting, useEvent, useHost, useSyncExternalStore, useFrame, useCanvas, createCanvas, Box, Text, Image, Icon, Pressable, List,
  SliderBase, ChoiceBase, KeybindBase, TextInputBase, Scroll, Canvas, ButtonPrompt, Window, TabsBase, World, Slot, ModPage, Compare,
  hideGameHud, setHudVisibility, showActionPrompt, project, screen, notify } = u;
export default u;
