import { host, event } from "./_host.js";
export function action(id) { if (!host.actions.has(id)) host.actions.set(id, { pressed: event(), released: event(), held: () => false }); return host.actions.get(id); }
export default { action };
