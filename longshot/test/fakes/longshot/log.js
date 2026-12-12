const out = (lvl) => (...a) => print(`[${lvl}] ${a.join(" ")}`);
export const debug = () => {}, info = out("info"), warn = out("warn"), error = out("error");
export default { debug, info, warn, error };
