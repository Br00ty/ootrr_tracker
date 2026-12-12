// (Longshot is GPL: its kit is transpiled here for the test, never kept in this repository.)
// Transpiles what the end-to-end test runs as the game would compile it (TSX, the jsx runtime from longshot/ui):
// src/main.tsx to src/.e2e-main.js (beside it, for its own imports; a dot file, never packed), and Longshot's UI kit (game/modapi/ui/kit.tsx) into the fakes.
// node longshot/test/build_e2e.js <Longshot checkout>
const esb = require("/opt/npm-tools/node_modules/esbuild");
const LS = process.argv[2] || "/home/claude/magicbean/longshot";
const o = { format: "esm", jsx: "automatic", jsxImportSource: "longshot/ui", target: "es2022", bundle: false };
esb.buildSync({ ...o, entryPoints: [`${LS}/game/modapi/ui/kit.tsx`], outfile: `${__dirname}/fakes/longshot/ui/kit.js` });
esb.buildSync({ ...o, entryPoints: [`${__dirname}/../src/main.tsx`], outfile: `${__dirname}/../src/.e2e-main.js` });
console.log("built");
