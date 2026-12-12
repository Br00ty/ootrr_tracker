// Lists the top-level declarations of src/ui.html's main script that the given roots need (transitively).
const ts = require('/opt/npm-tools/node_modules/typescript');
const fs = require('fs');
const html = fs.readFileSync(process.argv[2], 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const src = scripts.sort((a, b) => b.length - a.length)[0];
const sf = ts.createSourceFile('ui.js', src, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
const decls = new Map(); // name -> statement
const order = [];
for (const st of sf.statements) {
  const names = [];
  if (ts.isFunctionDeclaration(st) && st.name) names.push(st.name.text);
  else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) { if (ts.isIdentifier(d.name)) names.push(d.name.text); else d.name.elements?.forEach((e) => e.name && ts.isIdentifier(e.name) && names.push(e.name.text)); }
  else if (ts.isClassDeclaration(st) && st.name) names.push(st.name.text);
  for (const n of names) decls.set(n, st);
  order.push(st);
}
function refs(node, out = new Set()) {
  const visit = (n) => { if (ts.isIdentifier(n)) { const p = n.parent; if (!(p && ts.isPropertyAccessExpression(p) && p.name === n) && !(p && ts.isPropertyAssignment(p) && p.name === n)) out.add(n.text); } ts.forEachChild(n, visit); };
  visit(node); return out;
}
const roots = process.argv[3].split(','), stop = new Set((process.argv[4] || '').split(',').filter(Boolean));
const need = new Set(), queue = [...roots];
while (queue.length) { const n = queue.pop(); if (need.has(n) || stop.has(n) || !decls.has(n)) continue; need.add(n); for (const r of refs(decls.get(n))) if (decls.has(r) && !need.has(r)) queue.push(r); }
const sts = order.filter((s) => [...need].some((n) => decls.get(n) === s));
console.log(JSON.stringify({ count: need.size, bytes: sts.reduce((t, s) => t + s.getFullText().length, 0), names: [...need].sort() }));
