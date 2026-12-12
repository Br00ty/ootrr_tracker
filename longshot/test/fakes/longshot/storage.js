import { host, event } from "./_host.js";
const store = () => ({ get: (k) => (host.store.has(k) ? JSON.parse(host.store.get(k)) : null), has: (k) => host.store.has(k), set: (k, v) => host.store.set(k, JSON.stringify(v)), remove: (k) => host.store.delete(k), keys: () => [...host.store.keys()] });
export const save = { ...store(), slot: () => host.slot, loaded: event() };
export const profile = store(), global = store();
export default { save, profile, global };
