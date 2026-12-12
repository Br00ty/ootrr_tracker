import { host } from "./_host.js";
export function every(s, fn) { const t = { every: s, next: host.frame / 60 + s, fn }; host.timers.push(t); return { off() { host.timers.splice(host.timers.indexOf(t), 1); } }; }
export default { every };
