// OOTRR logic engine, ported to JavaScript from realazk/ootrr (crates/core/src: rule_ast.rs, rules.rs, world.rs, search.rs).
// Rules are the OoTR Python-subset strings in data/logic, as ootrr-core 0.6.2 assembles them.
const Engine = (() => {
  "use strict";
  const DAY = 1, DAMPE = 2;
  const AGES = ["adult", "child"];

  // ---------- lexer / parser (rule_ast.rs) ----------
  function lex(t) {
    const out = [];
    let i = 0;
    const SYM2 = ["==", "!=", "<=", ">=", "//"];
    while (i < t.length) {
      const c = t[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[A-Za-z_]/.test(c)) {
        let j = i; while (j < t.length && /[A-Za-z0-9_]/.test(t[j])) j++;
        out.push({ k: "n", v: t.slice(i, j) }); i = j; continue;
      }
      if (/[0-9]/.test(c)) {
        let j = i; while (j < t.length && /[0-9.]/.test(t[j])) j++;
        const s = t.slice(i, j);
        out.push(s.includes(".") ? { k: "f", v: parseFloat(s) } : { k: "i", v: parseInt(s, 10) }); i = j; continue;
      }
      if (c === "'" || c === '"') {
        let j = i + 1, s = "";
        while (j < t.length && t[j] !== c) { if (t[j] === "\\") { j++; } s += t[j]; j++; }
        if (j >= t.length) throw new Error("unterminated string");
        out.push({ k: "s", v: s }); i = j + 1; continue;
      }
      const two = t.slice(i, i + 2);
      if (SYM2.includes(two)) { out.push({ k: "y", v: two }); i += 2; continue; }
      if ("()[],+-*/%<>".includes(c)) { out.push({ k: "y", v: c }); i++; continue; }
      throw new Error("bad char " + c);
    }
    out.push({ k: "end" });
    return out;
  }

  function parse(text) {
    const t = lex(text); let i = 0;
    const peek = () => t[i];
    const sym = (s) => { if (t[i].k === "y" && t[i].v === s) { i++; return true; } return false; };
    const kw = (s) => { if (t[i].k === "n" && t[i].v === s) { i++; return true; } return false; };
    const need = (s) => { if (!sym(s)) throw new Error("expected " + s); };
    function expr() {
      const a = orE();
      if (kw("if")) { const c = orE(); if (!kw("else")) throw new Error("expected else"); const b = expr(); return { t: "if", c, a, b }; }
      return a;
    }
    function orE() { const v = [andE()]; while (kw("or")) { const x = andE(); if (x.t === "or") v.push(...x.v); else v.push(x); } return v.length === 1 ? v[0] : { t: "or", v }; }
    function andE() { const v = [notE()]; while (kw("and")) { const x = notE(); if (x.t === "and") v.push(...x.v); else v.push(x); } return v.length === 1 ? v[0] : { t: "and", v }; }
    function notE() { if (kw("not")) return { t: "not", x: notE() }; return cmpE(); }
    function cmpOp() {
      const p = peek(), nx = t[i + 1];
      const nextIs = (w) => nx && nx.k === "n" && nx.v === w;
      let o = null, n = 1;
      if (p.k === "y" && ["==", "!=", "<", "<=", ">", ">="].includes(p.v)) o = p.v;
      else if (p.k === "n" && p.v === "in") o = "in";
      else if (p.k === "n" && p.v === "is") { if (nextIs("not")) { o = "!="; n = 2; } else o = "=="; }
      else if (p.k === "n" && p.v === "not" && nextIs("in")) { o = "notin"; n = 2; }
      if (o) i += n;
      return o;
    }
    function cmpE() { const l = arith(); const r = []; let o; while ((o = cmpOp())) r.push([o, arith()]); return r.length ? { t: "cmp", l, r } : l; }
    function arith() { let l = term(); for (;;) { let op = sym("+") ? "+" : sym("-") ? "-" : null; if (!op) return l; l = { t: "bin", op, a: l, b: term() }; } }
    function term() { let l = unary(); for (;;) { let op = sym("*") ? "*" : sym("//") ? "//" : sym("/") ? "/" : sym("%") ? "%" : null; if (!op) return l; l = { t: "bin", op, a: l, b: unary() }; } }
    function unary() { if (sym("-")) return { t: "neg", x: unary() }; return post(); }
    function args() { const v = []; if (sym(")")) return v; for (;;) { v.push(expr()); if (sym(",")) { if (sym(")")) return v; continue; } need(")"); return v; } }
    function post() {
      const a = atom();
      if (a.t === "name") {
        if (sym("(")) return { t: "call", n: a.v, v: args() };
        if (sym("[")) { const x = expr(); need("]"); return { t: "index", n: a.v, x }; }
      }
      return a;
    }
    function atom() {
      const k = t[i++];
      if (k.k === "n") {
        if (k.v === "True") return { t: "bool", v: true };
        if (k.v === "False" || k.v === "None") return { t: "bool", v: false };
        if (["and", "or", "not", "in", "is", "if", "else"].includes(k.v)) throw new Error("unexpected keyword " + k.v);
        return { t: "name", v: k.v };
      }
      if (k.k === "s") return { t: "str", v: k.v };
      if (k.k === "i") return { t: "int", v: k.v };
      if (k.k === "f") return { t: "float", v: k.v };
      if (k.k === "y" && k.v === "(") {
        if (sym(")")) return { t: "tuple", v: [] };
        const first = expr();
        if (sym(",")) { const v = [first]; while (!sym(")")) { v.push(expr()); if (!sym(",")) { need(")"); break; } } return { t: "tuple", v }; }
        need(")"); return first;
      }
      if (k.k === "y" && k.v === "[") { const v = []; while (!sym("]")) { v.push(expr()); if (!sym(",")) { need("]"); break; } } return { t: "list", v }; }
      throw new Error("unexpected token");
    }
    const a = expr();
    if (peek().k !== "end") throw new Error("trailing input");
    return a;
  }

  // ---------- values (logic_val.rs) ----------
  const isNum = (v) => typeof v === "number" || typeof v === "boolean";
  const num = (v) => (typeof v === "boolean" ? (v ? 1 : 0) : v);
  function truthy(v) {
    if (typeof v === "boolean") return v;
    if (typeof v === "number") return v !== 0;
    if (typeof v === "string") return v.length > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (v && typeof v === "object") return Object.keys(v).length > 0;
    return false;
  }
  function same(a, b) {
    if (isNum(a) && isNum(b)) return num(a) === num(b);
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, k) => same(x, b[k]));
    return a === b;
  }
  function member(a, b) {
    if (Array.isArray(b)) return b.some((x) => same(a, x));
    if (typeof b === "string") return typeof a === "string" && b.includes(a);
    if (b && typeof b === "object") return typeof a === "string" && a in b;
    return false;
  }
  function compare(op, a, b) {
    switch (op) {
      case "==": return same(a, b);
      case "!=": return !same(a, b);
      case "in": return member(a, b);
      case "notin": return !member(a, b);
    }
    let o;
    if (isNum(a) && isNum(b)) o = num(a) - num(b);
    else if (typeof a === "string" && typeof b === "string") o = a < b ? -1 : a > b ? 1 : 0;
    else return false;
    return op === "<" ? o < 0 : op === "<=" ? o <= 0 : op === ">" ? o > 0 : o >= 0;
  }
  function arith(op, a, b) {
    if (typeof a === "string" && typeof b === "string" && op === "+") return a + b;
    if (!isNum(a) || !isNum(b)) return undefined;
    const x = num(a), y = num(b);
    switch (op) {
      case "+": return x + y;
      case "-": return x - y;
      case "*": return x * y;
      case "/": return y === 0 ? undefined : x / y;
      case "//": return y === 0 ? undefined : Math.floor(x / y);
      case "%": return y === 0 ? undefined : x - y * Math.floor(x / y);
    }
  }

  // ---------- items ----------
  const escape = (n) => n.replace(/ /g, "_").replace(/['()\[\]\-]/g, "");
  class Items {
    constructor() { this.names = []; this.adv = []; this.event = []; this.ix = new Map(); }
    add(name, adv) { const e = escape(name); if (this.ix.has(e)) return this.ix.get(e); const id = this.names.length; this.names.push(name); this.adv.push(adv); this.event.push(false); this.ix.set(e, id); return id; }
    find(name) { return this.ix.get(escape(name)); }
    findEsc(e) { return this.ix.get(e); }
    eventNamed(name) { const f = this.find(name); if (f !== undefined) return f; const id = this.names.length; this.names.push(name); this.adv.push(true); this.event.push(true); this.ix.set(escape(name), id); return id; }
  }

  // ---------- compiler (rules.rs) ----------
  const C = (v) => ({ t: "const", v });
  const eventLike = (n) => /^[A-Z]/.test(n);
  function subst(a, m) {
    switch (a.t) {
      case "name": return m.has(a.v) ? m.get(a.v) : a;
      case "tuple": case "list": case "and": case "or": return { ...a, v: a.v.map((x) => subst(x, m)) };
      case "call": return { ...a, v: a.v.map((x) => subst(x, m)) };
      case "index": return { ...a, x: subst(a.x, m) };
      case "not": case "neg": return { ...a, x: subst(a.x, m) };
      case "cmp": return { t: "cmp", l: subst(a.l, m), r: a.r.map(([o, x]) => [o, subst(x, m)]) };
      case "bin": return { ...a, a: subst(a.a, m), b: subst(a.b, m) };
      case "if": return { t: "if", c: subst(a.c, m), a: subst(a.a, m), b: subst(a.b, m) };
      default: return a;
    }
  }

  class Compiler {
    constructor(items, settings, aliases, groups) {
      this.items = items; this.settings = settings; this.aliases = aliases; this.groups = groups;
      this.subs = []; this.subIx = new Map(); this.subN = new Map(); this.warn = [];
    }
    setting(n) { return Object.prototype.hasOwnProperty.call(this.settings, n) ? this.settings[n] : undefined; }
    rule(text, sp) { return this.ruleAst(typeof text === "string" ? parse(text) : text, sp); }
    ruleAst(a, sp) { const node = this.comp(a, sp, 0); return mkRule(node); }
    comp(a, sp, d) {
      if (d > 64) throw new Error("expansion too deep");
      switch (a.t) {
        case "bool": case "int": case "float": return C(a.v);
        case "str": return { t: "has", i: this.items.eventNamed(a.v), k: 1 };
        case "name": return this.name(a.v, sp, d);
        case "tuple": return this.tuple(a.v, sp, d);
        case "list": return this.opnd(a, sp, d);
        case "call": return this.call(a.n, a.v, sp, d);
        case "index": return this.index(a.n, a.x, sp, d);
        case "not": { const n = this.comp(a.x, sp, d + 1); return n.t === "const" ? C(!truthy(n.v)) : { t: "not", x: n }; }
        case "neg": case "bin": return this.opnd(a, sp, d);
        case "and": return this.boolop(false, a.v, sp, d);
        case "or": return this.boolop(true, a.v, sp, d);
        case "cmp": return this.cmp(a.l, a.r, sp, d);
        case "if": {
          const c = this.comp(a.c, sp, d + 1);
          if (c.t === "const") return truthy(c.v) ? this.comp(a.a, sp, d + 1) : this.comp(a.b, sp, d + 1);
          return { t: "if", c, a: this.comp(a.a, sp, d + 1), b: this.comp(a.b, sp, d + 1) };
        }
      }
      throw new Error("bad ast " + a.t);
    }
    known(n) { return this.setting(n) !== undefined || this.aliases.has(n) || ["age", "at_day", "at_night", "at_dampe_time"].includes(n) || eventLike(n); }
    opnd(a, sp, d) {
      switch (a.t) {
        case "str": return C(a.v);
        case "name": {
          const i = this.items.findEsc(a.v);
          if (i !== undefined && this.setting(a.v) === undefined) return C(this.items.names[i]);
          return this.known(a.v) ? this.comp(a, sp, d + 1) : C(a.v);
        }
        case "tuple": case "list": {
          const out = a.v.map((x) => this.opnd(x, sp, d + 1));
          return out.every((x) => x.t === "const") ? C(out.map((x) => x.v)) : { t: "list", v: out };
        }
        case "neg": {
          const n = this.opnd(a.x, sp, d + 1);
          if (n.t === "const") { if (!isNum(n.v)) throw new Error("cannot negate"); return C(-num(n.v)); }
          return { t: "neg", x: n };
        }
        case "bin": {
          const l = this.opnd(a.a, sp, d + 1), r = this.opnd(a.b, sp, d + 1);
          if (l.t === "const" && r.t === "const") { const v = arith(a.op, l.v, r.v); if (v === undefined) throw new Error("invalid arithmetic"); return C(v); }
          return { t: "bin", op: a.op, a: l, b: r };
        }
      }
      return this.comp(a, sp, d + 1);
    }
    name(n, sp, d) {
      if (n === "at_day" || n === "at_night" || n === "at_dampe_time") return this.tod(n, sp, d);
      if (n === "age") return { t: "age" };
      const al = this.aliases.get(n);
      if (al) { if (al.params.length) throw new Error("expected args for " + n); return this.comp(al.body, sp, d + 1); }
      const i = this.items.findEsc(n);
      if (i !== undefined) return { t: "has", i, k: 1 };
      const s = this.setting(n);
      if (s !== undefined) return C(s);
      if (eventLike(n)) return { t: "has", i: this.items.eventNamed(n.replace(/_/g, " ")), k: 1 };
      this.warn.push("invalid name " + n);
      return C(false);
    }
    tod(w, sp, d) {
      if (!truthy(this.setting("ensure_tod_access"))) return C(true);
      const [flag, skip] = w === "at_day" ? [DAY, "skip_to_day"] : w === "at_night" ? [DAMPE, "skip_to_night"] : [DAMPE, "skip_to_dampe"];
      const sn = this.aliases.has(skip) ? this.comp({ t: "name", v: skip }, sp, d + 1) : C(false);
      return { t: "tod", f: flag, s: sn };
    }
    itemArg(a) {
      if (a.t === "str") return this.items.eventNamed(a.v);
      if (a.t === "name") {
        const i = this.items.findEsc(a.v);
        if (i !== undefined) return i;
        if (eventLike(a.v)) return this.items.eventNamed(a.v.replace(/_/g, " "));
      }
      throw new Error("invalid item " + JSON.stringify(a));
    }
    itemsArg(v) { const flat = v.length === 1 && (v[0].t === "tuple" || v[0].t === "list") ? v[0].v : v; return flat.map((x) => this.itemArg(x)); }
    constInt(a, sp, d) { const n = this.opnd(a, sp, d + 1); if (n.t === "const" && isNum(n.v) && Number.isInteger(num(n.v))) return num(n.v); throw new Error("expected a number"); }
    tuple(v, sp, d) {
      if (v.length !== 2) throw new Error("tuple must have 2 values");
      const i = this.itemArg(v[0]); const k = this.constInt(v[1], sp, d);
      return k <= 0 ? C(true) : { t: "has", i, k };
    }
    at(region, body) {
      const key = region + "\u0000" + JSON.stringify(body);
      if (this.subIx.has(key)) return { t: "has", i: this.subIx.get(key), k: 1 };
      const n = (this.subN.get(region) || 0) + 1; this.subN.set(region, n);
      const name = `${region} Subrule ${n}`;
      const item = this.items.eventNamed(name);
      this.subIx.set(key, item);
      this.subs.push({ region, ast: body, item, name });
      return { t: "has", i: item, k: 1 };
    }
    call(n, v, sp, d) {
      if (n === "at") { if (v[0] && v[0].t === "str" && v[1]) return this.at(v[0].v, v[1]); throw new Error("invalid at()"); }
      if (n === "here") return this.at(sp.region, v[0]);
      if (n === "at_day" || n === "at_night" || n === "at_dampe_time") return this.tod(n, sp, d);
      const al = this.aliases.get(n);
      if (al) {
        if (al.params.length !== v.length) throw new Error(`expected ${al.params.length} args for ${n}`);
        const m = new Map();
        al.params.forEach((p, k) => {
          const x = v[k];
          if (!["name", "str", "int", "float", "bool"].includes(x.t)) throw new Error("invalid argument for " + n);
          m.set(p, x);
        });
        return this.comp(subst(al.body, m), sp, d + 1);
      }
      switch (n) {
        case "has": { const i = this.itemArg(v[0]); const k = v[1] ? this.constInt(v[1], sp, d) : 1; return k <= 0 ? C(true) : { t: "has", i, k }; }
        case "has_any_of": return { t: "any", v: this.itemsArg(v) };
        case "has_all_of": return { t: "all", v: this.itemsArg(v) };
        case "item_count": case "count": return { t: "item", i: this.itemArg(v[0]) };
        case "count_distinct": return { t: "distinct", v: this.itemsArg(v) };
        case "count_group": case "has_group": {
          const g = v[0] && (v[0].t === "name" || v[0].t === "str") ? v[0].v : null;
          const ids = this.groups.get(g) || [];
          if (n === "count_group") return { t: "distinct", v: ids };
          const k = v[1] ? this.constInt(v[1], sp, d) : 1;
          return { t: "cmp", op: ">=", a: { t: "distinct", v: ids }, b: C(k) };
        }
      }
      this.warn.push("unknown function " + n);
      return C(false);
    }
    index(n, x, sp, d) {
      let key;
      if (x.t === "name") key = x.v.replace(/_/g, " ");
      else if (x.t === "str") key = x.v;
      else { const o = this.opnd(x, sp, d + 1); if (o.t === "const" && typeof o.v === "string") key = o.v; else throw new Error("unsupported subscript"); }
      const m = this.setting(n);
      if (m && typeof m === "object" && !Array.isArray(m) && key in m) return C(m[key]);
      this.warn.push(`no key ${key} in ${n}`);
      return C(false);
    }
    boolop(isOr, v, sp, d) {
      const rest = [];
      for (const x of v) {
        const n = this.comp(x, sp, d + 1);
        if (n.t === "const") { if (truthy(n.v) === isOr) return C(isOr); continue; }
        if (isOr && n.t === "or") rest.push(...n.v);
        else if (!isOr && n.t === "and") rest.push(...n.v);
        else rest.push(n);
      }
      if (!rest.length) return C(!isOr);
      if (rest.length === 1) return rest[0];
      return { t: isOr ? "or" : "and", v: rest };
    }
    pair(op, l, r) {
      if (l.t === "const" && r.t === "const") return C(compare(op, l.v, r.v));
      if (op === "==" || op === "!=") {
        let s = null;
        if (l.t === "age" && r.t === "const" && typeof r.v === "string") s = r.v;
        if (r.t === "age" && l.t === "const" && typeof l.v === "string") s = l.v;
        if (s === "adult" || s === "child") { const t = { t: "ageis", a: s }; return op === "==" ? t : { t: "not", x: t }; }
      }
      return { t: "cmp", op, a: l, b: r };
    }
    cmp(l, r, sp, d) {
      if (r.length === 1 && r[0][0] === "==" && l.t === "name" && r[0][1].t === "name" && this.setting(l.v) === undefined && this.setting(r[0][1].v) === undefined) return C(l.v === r[0][1].v);
      let prev = this.opnd(l, sp, d + 1);
      const parts = [];
      for (const [op, x] of r) { const nx = this.opnd(x, sp, d + 1); parts.push(this.pair(op, prev, nx)); prev = nx; }
      if (parts.length === 1) return parts[0];
      const all = [];
      for (const p of parts) { if (p.t === "const") { if (!truthy(p.v)) return C(false); } else all.push(p); }
      return all.length === 0 ? C(true) : all.length === 1 ? all[0] : { t: "and", v: all };
    }
  }

  function collect(n, deps, st) {
    switch (n.t) {
      case "has": case "item": deps.add(n.i); break;
      case "any": case "all": case "distinct": n.v.forEach((i) => deps.add(i)); break;
      case "tod": st.tod = true; collect(n.s, deps, st); break;
      case "not": case "neg": collect(n.x, deps, st); break;
      case "and": case "or": case "list": n.v.forEach((x) => collect(x, deps, st)); break;
      case "cmp": case "bin": collect(n.a, deps, st); collect(n.b, deps, st); break;
      case "if": collect(n.c, deps, st); collect(n.a, deps, st); collect(n.b, deps, st); break;
    }
  }
  function mkRule(node) {
    const deps = new Set(), st = { tod: false };
    collect(node, deps, st);
    return { node, deps: [...deps], tod: st.tod, always: node.t === "const" && truthy(node.v), never: node.t === "const" && !truthy(node.v) };
  }

  // ---------- eval ----------
  function evalN(n, c) {
    switch (n.t) {
      case "const": return truthy(n.v);
      case "has": return c.cnt[n.i] >= n.k;
      case "any": return n.v.some((i) => c.cnt[i] > 0);
      case "all": return n.v.every((i) => c.cnt[i] > 0);
      case "ageis": return c.age === n.a;
      case "tod":
        if (c.tod) return (c.tod & n.f) !== 0;
        if (evalN(n.s, c)) return true;
        if (!c.q) return false;
        if (c.age) return c.q.reachTod(c.region, c.age, n.f);
        return AGES.some((a) => c.q.reachTod(c.region, a, n.f));
      case "not": return !evalN(n.x, c);
      case "and": return n.v.every((x) => evalN(x, c));
      case "or": return n.v.some((x) => evalN(x, c));
    }
    return truthy(value(n, c));
  }
  function value(n, c) {
    switch (n.t) {
      case "const": return n.v;
      case "item": return c.cnt[n.i];
      case "distinct": return n.v.filter((i) => c.cnt[i] > 0).length;
      case "age": return c.age || false;
      case "neg": { const v = value(n.x, c); return isNum(v) ? -num(v) : false; }
      case "bin": { const v = arith(n.op, value(n.a, c), value(n.b, c)); return v === undefined ? false : v; }
      case "cmp": return compare(n.op, value(n.a, c), value(n.b, c));
      case "if": return evalN(n.c, c) ? value(n.a, c) : value(n.b, c);
      case "list": return n.v.map((x) => value(x, c));
    }
    return evalN(n, c);
  }

  // ---------- world (world.rs) ----------
  function loadAliases(obj, map) {
    for (const [k, text] of Object.entries(obj)) {
      let name = k.trim(), params = [];
      const p = k.indexOf("(");
      if (p >= 0) { name = k.slice(0, p).trim(); params = k.slice(p + 1).replace(/\)\s*$/, "").split(",").map((s) => s.trim()).filter(Boolean); }
      map.set(name, { params, body: parse(text) });
    }
  }

  // data: the tracker bundle (regions, patches, helpers, groups, items, root) exported from ootrr-core.
  // switches: logic switches like "rock_spots=on" whose region changes are applied, as spec() does.
  // ---------- the Temporary Logic Fix (pot_slice/strict.rs, 1.0.0-nightly.40) ----------
  // With setting 212 on and pots, crates, beehives, rocks or grass shuffled, OOTRR rewrites the drop spots' rules for
  // each seed: a dungeon's drop spots also wait for an event "Temporary Logic Fix <dungeon> Done", which needs every
  // chest and boss-room check of that dungeon that's reachable at all (with every item) to be reachable; an
  // overworld drop spot also needs its area's rule (AREAS). The tracker applies it the same way, to the region list
  // after the switches' patches (where slice/logic.rs applies it).
  const STRICT_BOSSES = { "Queen Gohma Boss Room": "Deku Tree", "King Dodongo Boss Room": "Dodongos Cavern", "Barinade Boss Room": "Jabu Jabus Belly",
    "Phantom Ganon Boss Room": "Forest Temple", "Volvagia Boss Room": "Fire Temple", "Morpha Boss Room": "Water Temple",
    "Bongo Bongo Boss Room": "Shadow Temple", "Twinrova Boss Room": "Spirit Temple" };
  const STRICT_TOWER = ["Ganons Castle Tower", "Ganons Castle Tower Below Boss"];
  const STRICT_AREAS = [
    [["kokiriforest"], "Bombs and can_play(Song_of_Storms)"],
    [["lostwoods", "sacredforestmeadow", "hyrulecastle", "deathmountaintrail"], "Bombs"],
    [["hyrulefield", "lakehylia", "lonlonranch"], "Bombs and can_dive and (is_child or can_use(Hookshot))"],
    [["market", "zorasdomain", "zoradomain", "hauntedwasteland"], "True"],
    [["kakarikovillage"], "Bombs and (is_child or can_use(Hookshot))"],
    [["graveyard"], "Bombs and can_play(Suns_Song) and can_play(Zeldas_Lullaby)"],
    [["deathmountaincrater"], "Bombs and (is_child or (can_use(Goron_Tunic) and can_use(Hookshot)))"],
    [["goroncity"], "Bombs and (is_child or can_use(Silver_Gauntlets))"],
    [["zorasriver", "zorariver"], "Bombs and (is_child or can_use(Hover_Boots))"],
    [["zorasfountain", "zorafountain"], "(is_child and can_dive) or can_use(Iron_Boots)"],
    [["gerudovalley"], "Bombs and ((is_child and can_dive) or (can_use(Megaton_Hammer) and can_use(Hookshot)))"],
    [["gerudosfortress", "gerudofortress", "thieveshideout"], "is_adult and can_use(Hookshot) and Gerudo_Membership_Card"],
    [["desertcolossus"], "Bombs and (is_child or can_use(Longshot))"],
    [["templeoftime", "castlegrounds", "outsideganonscastle"], "True"],
  ];
  const DROP_KINDS = new Set(["pot", "crate", "hive", "rock", "grass"]);
  function strictOn(settings) { const v = settings && settings.sanity_logic_fix; return v === true || v === "true"; }
  function strictRegions(data, regionList, settings) {
    const isDrop = (n) => !!(data.checks && data.checks[n] && DROP_KINDS.has(data.checks[n][1]));
    const isChest = (n) => (data.checks && data.checks[n] && data.checks[n][1] === "chest") || n.endsWith(" Chest");
    const dungeonOf = (r) => r.d || STRICT_BOSSES[r.n] || (STRICT_TOWER.includes(r.n) ? "Ganons Castle" : null);
    // what's reachable at all: OOTRR searches with 120 of every item
    const w0 = buildWorld({ ...data, regions: regionList }, { ...settings, sanity_logic_fix: false, boss_souls: "off" }, []);
    const counts = []; for (let i = 0; i < data.items.length; i++) counts.push([i, 120]);
    const s0 = new Search(w0, counts).run({});
    const reach = new Set();
    w0.locs.forEach((l, i) => { if (l.event === null && s0.locAccess(i)) reach.add(l.name); });
    const needs = new Map();
    for (const r of regionList) {
      const dn = dungeonOf(r); if (!dn) continue;
      for (const [ln, rule] of Object.entries(r.l || {})) {
        if (isDrop(ln) || !reach.has(ln) || !(STRICT_BOSSES[r.n] || isChest(ln))) continue;
        if (!needs.has(dn)) needs.set(dn, new Map());
        const m = needs.get(dn); if (!m.has(ln)) m.set(ln, []);
        m.get(ln).push(`at('${r.n}', (${rule}))`);
      }
    }
    const ev = (dn) => `Temporary Logic Fix ${dn} Done`;
    const flat = (a) => String(a || "").replace(/[^A-Za-z0-9]/g, "").toLowerCase();
    const areaRule = (area) => { const k = flat(area); const hit = STRICT_AREAS.find(([ns]) => ns.includes(k)); return hit ? hit[1] : null; };
    const root = data.root || "Root";
    return regionList.map((r) => {
      let out = r;
      if (r.n === root) {
        const e = { ...(r.e || {}) };
        for (const [dn, m] of needs) e[ev(dn)] = [...m.values()].map((alts) => `(${alts.join(" or ")})`).join(" and ");
        out = { ...out, e };
      }
      const dn = dungeonOf(r);
      let l = null;
      for (const [ln, rule] of Object.entries(r.l || {})) {
        if (!isDrop(ln)) continue;
        const more = dn ? (needs.has(dn) ? `'${ev(dn)}'` : null) : (() => { const a = areaRule(data.checks[ln][0]); return a && a !== "True" ? a : null; })();
        if (!more) continue;
        if (!l) l = { ...(r.l || {}) };
        l[ln] = `(${rule}) and (${more})`;
      }
      return l ? { ...out, l } : out;
    });
  }

  // ---------- boss souls (boss_souls/logic.rs, 1.0.0-nightly.40) ----------
  // With the souls on, each boss's defeat (an event; Ganon's is the location "Ganon") also needs its soul
  const SOULS = [["Defeat Queen Gohma", "Queen Gohma Soul"], ["Defeat King Dodongo", "King Dodongo Soul"], ["Defeat Barinade", "Barinade Soul"],
    ["Defeat Phantom Ganon", "Phantom Ganon Soul"], ["Defeat Volvagia", "Volvagia Soul"], ["Defeat Morpha", "Morpha Soul"],
    ["Defeat Bongo Bongo", "Bongo Bongo Soul"], ["Defeat Twinrova", "Twinrova Soul"]];
  const GANON_SOUL = ["Ganon", "Ganondorf Soul"];
  function soulsOf(settings) {
    const v = settings && settings.boss_souls;
    return v === "dungeons" ? SOULS : v === "ganon" ? [GANON_SOUL] : v === "all" ? [...SOULS, GANON_SOUL] : [];
  }
  function soulRegions(regionList, souls) {
    const tok = (item) => item.replace(/ /g, "_");
    const ev = new Map(souls.filter(([n]) => n !== "Ganon").map(([n, i]) => [n, tok(i)]));
    const loc = new Map(souls.filter(([n]) => n === "Ganon").map(([n, i]) => [n, tok(i)]));
    return regionList.map((r) => {
      let out = r;
      for (const [n, t] of ev) if (r.e && n in r.e) out = { ...out, e: { ...out.e, [n]: `(${String(r.e[n]).trim()}) and ${t}` } };
      for (const [n, t] of loc) if (r.l && n in r.l) out = { ...out, l: { ...out.l, [n]: `(${String(r.l[n]).trim()}) and ${t}` } };
      return out;
    });
  }

  // Flying pots (1.0.0-nightly.85, soul_rules.rs apply_flying): with the enemy souls on, each flying pot's rule ends in
  // "and Flying_Pot_Soul" (by enemy) or its map's region soul (by region; data.enemy_souls.flying gives it), after the
  // spots and the boss souls are in. A location keeps its name wherever a switch moved it ("name @ region" too)
  function flyingRegions(regionList, flying, mode) {
    return regionList.map((r) => {
      if (!r.l) return r;
      let l = null;
      for (const [n, rule] of Object.entries(r.l)) {
        const tok = flying[n.split(" @ ")[0]];
        if (tok === undefined || typeof rule !== "string") continue;
        (l = l || { ...r.l })[n] = `(${rule.trim()}) and ${mode === "regional" ? tok : "Flying_Pot_Soul"}`;
      }
      return l ? { ...r, l } : r;
    });
  }

  // ---------- enemy souls (1.0.0-nightly.69, enemy_souls.rs, slice/soul_rules.rs) ----------
  // The logic switch ootrr_enemy_souls is "true" (a soul per enemy kind) or "regional" (a soul per dungeon and area).
  // By kind: every Gold Skulltula location needs the Skulltula soul, the Deku Baba stick and nut drops the Deku Baba
  // soul, the 5 Big Poes the Poe soul and LW Skull Kid the Skull Kid soul (apply), and each helper's has_soul(X) becomes
  // the item X_Soul (text). By region: every Gold Skulltula location, and every rule that uses a can_kill_* helper (not
  // can_kill_scrub), needs its region's soul; the regions' souls come from OOTRR (data.enemy_souls). Both happen after the
  // Skulltula rules and the enemy kill rules' grotto chests, before the other switches add their spots (slice/logic.rs)
  const soulMode = (st) => { const v = st && st.ootrr_enemy_souls; return v === true || v === "true" ? "enemies" : v === "regional" ? "regional" : null; };
  const SOUL_EARLY = ["enemy_kill_rules=on", "skull_rules=strict"];
  const SOUL_BABA = [["Deku Tree Lobby", "Deku_Tree_Soul"], ["Forest Temple NW Outdoors", "Forest_Temple_Soul"], ["Forest Temple NE Outdoors", "Forest_Temple_Soul"], ["KF Outside Deku Tree", "Kokiri_Forest_Soul"]];
  const SOUL_EVENTS = ["Deku Baba Sticks", "Deku Baba Nuts"];
  const SOUL_LOCS = [["Market Guard House", "Market 5 Big Poes", "Poe_Soul", "Hyrule_Field_Soul"], ["Lost Woods", "LW Skull Kid", "Skull_Kid_Soul", "Lost_Woods_Soul"]];
  const soulGs = (n) => { const b = n.split(" @ ")[0]; return b.includes(" GS ") || b.endsWith(" GS"); };
  const soulKill = (r) => String(r).split(/[^A-Za-z0-9_]/).some((t) => t.startsWith("can_kill_") && t !== "can_kill_scrub");
  // what needs which soul, read from the world with only the early switches: "l|loc", "e|region|event", "x|region|to"
  // opt (1.0.0-nightly.76): gs, the Gold Skulltulas need the Skulltula soul (by kind) or their region's soul, as up to
  // .73 (soul_rules.rs wrap_gs; from .76 the enemy souls leave them alone); gold, the Gold Skulltula Soul's locations
  // (slice/gold_rules.rs, applied after the enemy souls: "and Gold_Skulltula_Soul" last). mode may be null (gold alone)
  function soulWraps(data, switches, mode, opt = { gs: true, gold: null }) {
    const early = buildWorld.patched(data, switches.filter((s) => SOUL_EARLY.includes(s)));
    const S = data.enemy_souls || {}, out = new Map(), reg = mode === "regional";
    // toks: the souls in the order OOTRR adds them (by region, a Deku Baba drop or the Poes / Skull Kid first, then a
    // kill rule's region soul on top, as apply_regional's later pass sees the wrapped rule)
    const add = (k, rule, toks) => { toks = toks.filter(Boolean); if (toks.length && typeof rule === "string") out.set(k, { rule, toks }); };
    const kill = (rule, r, first) => reg && soulKill(rule) ? (S.regions || {})[r.n] : null;
    for (const r of early) {
      const baba = SOUL_BABA.find(([n]) => n === r.n), extra = SOUL_LOCS.filter(([n]) => n === r.n);
      for (const [n, rule] of Object.entries(r.l || {})) {
        const b = n.split(" @ ")[0];
        const gold = opt.gold && opt.gold.has(b) ? "Gold_Skulltula_Soul" : null;
        if (soulGs(n) && (!mode || opt.gs)) { add(`l|${n}`, rule, [mode && opt.gs ? (reg ? (S.gs || {})[b] : "Skulltula_Soul") : null, gold]); continue; }
        if (!mode) { add(`l|${n}`, rule, [gold]); continue; }
        const x = extra.find(([, l]) => l === b);
        const first = baba && SOUL_EVENTS.includes(b) ? (reg ? baba[1] : "Deku_Baba_Soul") : x ? (reg ? x[3] : x[2]) : null;
        add(`l|${n}`, rule, [first, kill(rule, r), gold]);
      }
      if (!mode) continue;
      for (const [n, rule] of Object.entries(r.e || {})) add(`e|${r.n}|${n}`, rule, [baba && SOUL_EVENTS.includes(n) ? (reg ? baba[1] : "Deku_Baba_Soul") : null, kill(rule, r)]);
      for (const [to, rule] of Object.entries(r.x || {})) add(`x|${r.n}|${to}`, rule, [kill(rule, r)]);
    }
    return out;
  }
  // wraps the rules that are still the early world's (a later switch that changes one brings its own); a check the
  // grotto switch moves keeps its rule, so locations go by name wherever they are
  function soulApply(by, wraps) {
    const w = (k, rule) => { const x = wraps.get(k); return x && x.rule === rule ? x.toks.reduce((s, t) => `(${String(s).trim()}) and ${t}`, rule) : rule; };
    for (const r of by.values()) {
      for (const [n, rule] of Object.entries(r.l || {})) r.l[n] = w(`l|${n}`, rule);
      for (const [n, rule] of Object.entries(r.e || {})) r.e[n] = w(`e|${r.n}|${n}`, rule);
      for (const [to, rule] of Object.entries(r.x || {})) r.x[to] = w(`x|${r.n}|${to}`, rule);
    }
  }
  // text(): has_soul(X) in the helpers becomes the item X_Soul (by kind only)
  function soulText(helpers) {
    const out = {};
    for (const [k, v] of Object.entries(helpers || {})) out[k] = typeof v === "string" ? v.replace(/has_soul\(\s*([A-Za-z0-9_]+)\s*\)/g, "$1_Soul") : v;
    return out;
  }

  // Shuffle Child Wallet (1.0.0-nightly.53, child_wallet.rs): the Child's Wallet is the first Progressive_Wallet,
  // so every rule counts one more (shift: a bare Progressive_Wallet asks for 2, (Progressive_Wallet, n) for n + 1),
  // the helpers too, and the locations and events that cost rupees (data.child_paid, PAID) also need one (gate_all;
  // exits are only shifted). The shops' price rules come child-aware from Seed (data.shop_rules_cw).
  const childOn = (st) => st.ootrr_child_wallet === true || st.ootrr_child_wallet === "true";
  function childShift(rule) {
    const W = "Progressive_Wallet";
    if (typeof rule !== "string" || !rule.includes(W)) return rule;
    let out = "", rest = rule, i;
    while ((i = rest.indexOf(W)) >= 0) {
      const after = rest.slice(i + W.length), close = after.indexOf(")");
      const m = rest.slice(0, i).trimEnd().endsWith("(") && close >= 0 ? /^[,\s]*(\d+)\s*$/.exec(after.slice(0, close)) : null;
      if (m) { out += rest.slice(0, i) + `${W}, ${+m[1] + 1})`; rest = after.slice(close + 1); }
      else { out += rest.slice(0, i) + `(${W}, 2)`; rest = after; }
    }
    return out + rest;
  }
  function childRegions(list, paid) {
    const gate = (o, isPaid) => {
      if (!o) return o;
      const r = {};
      for (const [k, v] of Object.entries(o)) {
        let t = childShift(v);
        if (isPaid && typeof t === "string" && paid.has(k.split(" @ ")[0])) t = `(${t}) and Progressive_Wallet`;
        r[k] = t;
      }
      return r;
    };
    return list.map((r) => ({ ...r, l: gate(r.l, true), e: gate(r.e, true), x: gate(r.x, false) }));
  }

  // Skulltula repeat reward (1.0.0-nightly.47, skull_repeat.rs): with the token count the father in the House of
  // Skulltula gives 200 Rupees every time ('Skulltula Rupees'), and the 100 token reward needs that count (apply).
  // "Pricey purchases need it" (1 = Adult's Wallet or bigger, 2 = Giant's Wallet): every rule asking for that many
  // Progressive_Wallet also asks for the event (gate / gate_all, the helpers too, and the shops' price rules)
  const SKULL_EVENT = "'Skulltula Rupees'";
  function skullGate(rule, min) {
    const W = "Progressive_Wallet", need = ` and ${SKULL_EVENT}`;
    if (typeof rule !== "string" || !rule.includes(W)) return rule;
    let out = "", rest = rule, i;
    while ((i = rest.indexOf(W)) >= 0) {
      if (rest.slice(0, i).trimEnd().endsWith("(")) {
        const open = rest.slice(0, i).lastIndexOf("("), after = rest.slice(i + W.length), close = after.indexOf(")");
        const n = close >= 0 ? parseInt(after.slice(0, close).replace(/^[,\s]+/, "").trim(), 10) : NaN;
        if (close >= 0 && /^[,\s]*\d+\s*$/.test(after.slice(0, close))) {
          const end = i + W.length + close + 1;
          out += rest.slice(0, open);
          out += n >= min ? `(${rest.slice(open, end)}${need})` : rest.slice(open, end);
          rest = rest.slice(end);
          continue;
        }
      }
      out += rest.slice(0, i) + (1 >= min ? `(${W}${need})` : W);
      rest = rest.slice(i + W.length);
    }
    return out + rest;
  }
  const skullTokens = (st) => Number.isInteger(st.ootrr_skull_repeat_tokens) ? st.ootrr_skull_repeat_tokens : null;
  const skullWallets = (st) => Number.isInteger(st.ootrr_skull_repeat_shops) ? st.ootrr_skull_repeat_shops : null;
  function skullRegions(list, n, m) {
    const map = (o) => { if (!o) return o; const r = {}; for (const [k, v] of Object.entries(o)) r[k] = skullGate(v, m); return r; };
    return list.map((r) => {
      let out = r;
      if (n !== null && r.n === "Kak House of Skulltula") {
        const rule = `(Gold_Skulltula_Token, ${n})`;
        out = { ...out, l: { ...(out.l || {}), "Kak 100 Gold Skulltula Reward": rule }, e: { ...(out.e || {}), "Skulltula Rupees": rule } };
      }
      if (m !== null) out = { ...out, l: map(out.l), e: map(out.e), x: map(out.x) };
      return out;
    });
  }

  // 1.0.0-nightly.65 Random enemies (enemy_rando/kill_gen.rs): the base helpers without can_kill_*, then OOTRR's own
  // generated set (exported as switch_helpers), after the Child's Wallet and Skulltula gates as slice/logic.rs has it
  const KILLS = "enemy_kill_rules=on";
  function killHelpers(helpers, set) {
    const out = {};
    for (const [k, v] of Object.entries(helpers || {})) if (!k.startsWith("can_kill_")) out[k] = v;
    return Object.assign(out, set);
  }
  // OOTRR's per-seed world (slice/generate.rs world_for) when no enemy changes kind: with Shuffle Enemy Souls the gates'
  // soul terms (slice/enemy_rules.rs terms_mode_for), with Shuffle Enemy Items (1.0.0-nightly.71) a spot per counted
  // enemy (enemy_insanity apply::spots_mode); both with kill_gen's helpers on. Exported by enemy_static.rs. With Random
  // enemies the seed's own picks change these, which the tracker can't roll: it keeps the enemies' vanilla kinds
  const itemsMode = (st) => { const v = st && st.ootrr_enemy_items; return ["overworld", "dungeons", "all"].includes(v) ? v : null; };
  function enemyRegions(list, terms, spots) {
    const by = new Map(list.map((r) => [r.n, { ...r, l: { ...(r.l || {}) }, e: { ...(r.e || {}) }, x: { ...(r.x || {}) } }]));
    const and = (rule, term) => `(${String(rule).trim()}) and (${term})`;
    for (const t of terms || []) {
      for (const n of t.locations) {
        let hit = 0;
        for (const r of by.values()) for (const f of ["l", "e"]) if (n in r[f]) { r[f][n] = and(r[f][n], t.term); hit++; }
        if (hit !== 1) throw new Error(`enemy rules: ${n} matched ${hit} logic spots instead of one`);
      }
      for (const [a, b] of t.exits) {
        const r = by.get(a);
        if (!r || !(b in r.x)) throw new Error(`enemy rules: no exit ${a} -> ${b}`);
        r.x[b] = and(r.x[b], t.term);
      }
    }
    for (const s of spots || []) {
      const r = by.get(s.region);
      if (!r) throw new Error(`enemy items: no region ${s.region}`);
      r.l[s.name] = s.rule;
    }
    return [...by.values()];
  }
  function buildWorld(data, settings, switches = []) {
    const es = data.enemy_static, eMode = soulMode(settings), iMode = itemsMode(settings);
    const eTerms = es && eMode ? es.terms[eMode] : null;
    const eSpots = es && iMode ? es.modes[iMode].map((n) => { const [region, rule] = es.spots[eMode || "off"][n]; return { name: n, region, rule }; }) : null;
    if ((eTerms || eSpots) && !switches.includes(KILLS)) switches = [...switches, KILLS];
    const souls = soulsOf(settings), skN = skullTokens(settings), child = childOn(settings);
    const skM = skullWallets(settings) === null ? null : skullWallets(settings) + (child ? 1 : 0);
    const kills = switches.includes(KILLS) && data.switch_helpers && data.switch_helpers[KILLS];
    // the souls' rules: the enemy souls' grouping, and (1.0.0-nightly.76) whether the Gold Skulltulas need the Skulltula
    // soul too (ootrr_souls_gs, the tracker's own switch for seeds made before .76) and the Gold Skulltula Soul
    const gsOld = settings.ootrr_souls_gs === true || settings.ootrr_souls_gs === "true";
    const goldOn = (settings.ootrr_gold_souls === true || settings.ootrr_gold_souls === "true") && !!(data.enemy_souls && data.enemy_souls.gold);
    const eSouls = soulMode(settings) || goldOn ? { mode: soulMode(settings), gs: gsOld, gold: goldOn ? new Set(data.enemy_souls.gold.locations) : null } : null;
    if (strictOn(settings) || souls.length || skN !== null || skM !== null || child || kills || eSouls || eSpots) {
      // as slice/logic.rs: the switches' patches, then the boss souls, then the Skulltula repeat reward, then the
      // Temporary Logic Fix, then the world
      let list = buildWorld.patched(data, switches, eSouls);
      if (souls.length) list = soulRegions(list, souls);
      const oldFlying = settings.ootrr_old_flying === true || settings.ootrr_old_flying === "true";
      if (eSouls && eSouls.mode && !oldFlying && data.enemy_souls && data.enemy_souls.flying) list = flyingRegions(list, data.enemy_souls.flying, eSouls.mode);
      let d = data;
      if (child) {
        // the tracker's own location rules (data.loc_rules) stand for OOTRR's, so they get the same treatment
        const paid = new Set(data.child_paid || []);
        list = childRegions(list, paid);
        const helpers = {}; for (const [k, v] of Object.entries(data.helpers || {})) helpers[k] = childShift(v);
        const loc_rules = {}; for (const [k, v] of Object.entries(data.loc_rules || {})) loc_rules[k] = paid.has(k.split(" @ ")[0]) ? `(${childShift(v)}) and Progressive_Wallet` : childShift(v);
        d = { ...d, helpers, loc_rules };
      }
      if (skN !== null || skM !== null) {
        list = skullRegions(list, skN, skM);
        if (skM !== null) {
          const helpers = {}; for (const [k, v] of Object.entries(d.helpers || {})) helpers[k] = skullGate(v, skM);
          const loc_fixes = {}; for (const [k, v] of Object.entries(d.loc_fixes || {})) loc_fixes[k] = skullGate(v, skM);
          const loc_rules = {}; for (const [k, v] of Object.entries(d.loc_rules || {})) loc_rules[k] = skullGate(v, skM);
          d = { ...d, helpers, loc_fixes, loc_rules };
        }
      }
      if (kills) d = { ...d, helpers: killHelpers(d.helpers, kills) };
      if (eSouls && eSouls.mode === "enemies") d = { ...d, helpers: soulText(d.helpers) };
      if (strictOn(settings)) list = strictRegions(d, list, settings);
      if (eTerms || eSpots) list = enemyRegions(list, eTerms, eSpots);
      // The tracker's own location rules (data.loc_rules) stand for OOTRR's base rule only: what the souls, the
      // Temporary Logic Fix and the enemy gates add on top of it stays (the user, 2026-12-16: Spirit Temple GS Boulder
      // Room, our own rule, was in logic without the Skulltula soul). Each own rule takes the place of the base rule
      // inside the finished one.
      if (Object.keys(d.loc_rules || {}).length && (eSouls || souls.length || strictOn(settings) || eTerms)) {
        let plain = buildWorld.patched(data, switches);
        if (child) plain = childRegions(plain, new Set(data.child_paid || []));
        if (skN !== null || skM !== null) plain = skullRegions(plain, skN, skM);
        const rulesOf = (L) => { const m = new Map(); for (const r of L) for (const [n, x] of Object.entries(r.l || {})) if (typeof x === "string") m.set(n, x.trim()); return m; };
        const before = rulesOf(plain), after = rulesOf(list), lr = { ...d.loc_rules };
        for (const [n, own] of Object.entries(d.loc_rules)) {
          const a = before.get(n), b = after.get(n);
          if (!a || !b || a === b) continue;
          const i = b.indexOf(a);
          if (i >= 0) lr[n] = `${b.slice(0, i)}(${own})${b.slice(i + a.length)}`;
        }
        d = { ...d, loc_rules: lr };
      }
      return buildWorld({ ...d, regions: list }, { ...settings, sanity_logic_fix: false, boss_souls: "off", ootrr_skull_repeat_tokens: null, ootrr_skull_repeat_shops: null, ootrr_child_wallet: null, ootrr_enemy_souls: null, ootrr_enemy_items: null, ootrr_gold_souls: null, ootrr_souls_gs: null }, []);
    }
    const items = new Items();
    for (const [n, adv] of data.items) items.add(n, !!adv);
    const groups = new Map();
    for (const [g, names] of Object.entries(data.groups || {})) groups.set(g, names.map((n) => { const i = items.find(n); if (i === undefined) throw new Error("group item " + n); return i; }));
    const aliases = new Map();
    loadAliases(data.helpers, aliases);
    // Each switch's patch adds, changes or removes single locations, events and exits, so patches
    // of several switches that touch the same region combine.
    const regionList = buildWorld.patched(data, switches);
    const cmp = new Compiler(items, settings, aliases, groups);
    const regions = [], rix = new Map();
    regionList.forEach((r) => { rix.set(r.n, regions.length); regions.push({ name: r.n, dungeon: r.d || null, provides: r.t || 0, locations: [], exits: [] }); });
    const locs = [], lix = new Map(), exits = [];
    regionList.forEach((r, rid) => {
      for (const [n, base] of Object.entries(r.l || {})) {
        // data.loc_fixes: extra requirements the tracker adds to single locations (see Seed.withFixes)
        // data.loc_rules: a rule the tracker uses instead of OOTRR's, where OOTRR's is wrong for the remake
        const more = data.loc_fixes && data.loc_fixes[n], own = data.loc_rules && data.loc_rules[n];
        const text = more ? `(${own || base}) and ${more}` : own || base;
        const rule = cmp.rule(text, { region: r.n, name: n });
        lix.set(n, locs.length); regions[rid].locations.push(locs.length);
        locs.push({ name: n, region: rid, rule, event: null, text });
      }
      for (const [ev, text] of Object.entries(r.e || {})) {
        const n = `${ev} from ${r.n}`;
        const rule = cmp.rule(text, { region: r.n, name: n });
        const item = items.eventNamed(ev);
        if (rule.never) continue;
        regions[rid].locations.push(locs.length);
        locs.push({ name: n, region: rid, rule, event: item });
      }
      for (const [to, text] of Object.entries(r.x || {})) {
        const n = `${r.n} -> ${to}`;
        const rule = cmp.rule(text, { region: r.n, name: n });
        const tid = rix.get(to);
        if (tid === undefined) throw new Error("unknown region " + to);
        regions[rid].exits.push(exits.length);
        exits.push({ name: n, from: rid, to: tid, rule });
      }
    });
    for (let k = 0; k < cmp.subs.length; k++) {
      const s = cmp.subs[k];
      const rid = rix.get(s.region);
      if (rid === undefined) throw new Error("at(): unknown region " + s.region);
      const rule = cmp.ruleAst(s.ast, { region: s.region, name: s.name });
      if (rule.never) continue;
      regions[rid].locations.push(locs.length);
      locs.push({ name: s.name, region: rid, rule, event: s.item });
    }
    const users = Array.from({ length: items.names.length }, () => []);
    const todUsers = [];
    const ne = exits.length;
    const index = (r, spot) => { r.deps.forEach((i) => users[i].push(spot)); if (r.tod) todUsers.push(spot); };
    exits.forEach((x, e) => index(x.rule, e));
    locs.forEach((l, k) => index(l.rule, ne + k));
    const root = rix.get(data.root || "Root");
    // keyrings (1.0.0-nightly.53, key_rings.rs counts() with ootrr_key_rings on; World::counts_as): a ring counts as
    // all of its dungeon's small keys, so Search adds them with it
    const countsAs = new Array(items.names.length).fill(null);
    if (settings.ootrr_key_rings === "on") for (const [ring, key, k] of data.key_rings || []) {
      const a = items.find(ring), b = items.find(key);
      if (a !== undefined && b !== undefined && a !== b && countsAs[b] === null) countsAs[a] = [b, k];
    }
    return { regions, exits, locs, items, users, todUsers, root, rix, lix, countsAs, warn: cmp.warn };
  }

  // the region list with the switches' patches: each switch's patch adds, changes or removes single locations,
  // events and exits, so patches of several switches that touch the same region combine
  buildWorld.patched = function (data, switches = [], eSouls = null) {
    if (!switches.length && !eSouls) return data.regions;
      const wraps = eSouls ? soulWraps(data, switches, eSouls.mode, eSouls) : null;
      const by = new Map(data.regions.map((r) => [r.n, { ...r, l: { ...(r.l || {}) }, e: { ...(r.e || {}) }, x: { ...(r.x || {}) } }]));
      for (const sw of switches) {
        for (const [n, d] of Object.entries((data.patches || {})[sw] || {})) {
          if (d.new) { if (!by.has(n)) by.set(n, { ...d.new, l: { ...(d.new.l || {}) }, e: { ...(d.new.e || {}) }, x: { ...(d.new.x || {}) } }); continue; }
          const r = by.get(n);
          if (!r) continue;
          for (const f of ["l", "e", "x"]) {
            Object.assign(r[f], d[f] || {});
            for (const k of d[f + "-"] || []) delete r[f][k];
          }
          if ("d" in d) r.d = d.d;
          if ("t" in d) r.t = d.t;
        }
      }
      if (wraps) soulApply(by, wraps);
      // Grotto Shuffle (1.0.0-nightly.60, grotto_shuffle.rs prepare MOVES/MORE_MOVES): spots inside a grotto move into
      // its region. OOTRR moves them after the other spot switches have added theirs (slice/logic.rs), so the grotto
      // patch alone can't carry the remake spots: they're moved here, once every patch is in (take(): every copy of the
      // spot goes, its rules joined with "or")
      if (switches.includes("grotto_shuffle_logic=true")) {
        for (const [loc, to] of GROTTO_MOVES) {
          const rules = [];
          for (const r of by.values()) if (r.l && loc in r.l) { rules.push(r.l[loc]); delete r.l[loc]; }
          if (!rules.length) continue;
          const t = by.get(to);
          if (!t) throw new Error(`grotto shuffle: the logic has no region ${to}`);
          t.l[loc] = rules.length === 1 ? rules[0] : rules.map((x) => `(${x})`).join(" or ");
        }
        // spots OOTRR's grotto patch moves into a grotto that are out in the open (GROTTO_KEEP): back to their area
        for (const [loc, home] of GROTTO_KEEP) {
          const t = by.get(home);
          if (!t) continue;
          for (const r of by.values()) if (r !== t && r.l && loc in r.l) { t.l = t.l || {}; t.l[loc] = r.l[loc]; delete r.l[loc]; }
        }
        // inside a grotto, opening a hole is the way in, not part of a check: with grottos shuffled, the hole Link went
        // down has its own opener on its exit. OOTRR's moves keep the overworld rule whole (HF Storms Grotto Near
        // Kakariko Redead Chest: can_open_storm_grotto and can_kill_redead; the user, 2026-12-12: got it without the
        // Song of Storms through another hole), so the opener goes from every check in a grotto region (reported to REALAZK)
        for (const r of by.values()) if (r.l && GROTTO_ROOMS.has(r.n)) for (const [loc, rule] of Object.entries(r.l)) r.l[loc] = dropOpener(rule);
      }
      return [...by.values()];
      };
  // (LH GS Small Island, now LH GS Crawl Spot: the user, 2026-12-10, it's out on the lake, not in the HF South Gossip
  // Stone Grotto; 1.0.0-nightly.69 dropped OOTRR's move into the grotto, so nothing is kept back now)
  const GROTTO_KEEP = [];
  // the 32 grotto rooms of OOTRR's Grotto Shuffle (grotto_shuffle.rs GROTTOS, as Seed.GROTTOS)
  const GROTTO_ROOMS = new Set(["KF Storms Grotto", "LW Near Shortcuts Grotto", "Deku Theater", "LW Scrubs Grotto", "SFM Wolfos Grotto", "SFM Fairy Grotto", "SFM Storms Grotto", "HF Inside Fence Grotto", "HF Tektike Grotto", "HF Open Grotto", "HF Storms Grotto Near Kakariko", "HF Cow Grotto", "HF Grotto South of LLR Tower", "HF South Gossip Stone Grotto", "HF Grotto Near Zora River", "LH Grotto", "Kak Redead Grotto", "Kak Open Grotto", "DMT Storms Grotto", "DMT Cow Grotto", "GC Grotto", "DMC Upper Grotto", "DMC Hammer Grotto", "ZR Open Grotto", "ZR Storms Grotto", "ZR Fairy Grotto", "ZD Storms Grotto", "Colossus Grotto", "GV Octorok Grotto", "GV Storms Grotto", "HC Storms Grotto", "HF Grotto South of LLR Wall"]);
  const GROTTO_OPENER = /^can_open_(storm|bomb)_grotto$/;
  // drops a grotto opener that's a top-level "and" term of a rule (an opener inside brackets or an "or" stays)
  function dropOpener(rule) {
    if (typeof rule !== "string" || !/can_open_(storm|bomb)_grotto/.test(rule)) return rule;
    const parts = [], s = rule.trim();
    let depth = 0, from = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (depth === 0 && s.startsWith(" or ", i)) return rule;
      else if (depth === 0 && s.startsWith(" and ", i)) { parts.push(s.slice(from, i).trim()); from = i + 5; i += 4; }
    }
    parts.push(s.slice(from).trim());
    const keep = parts.filter((x) => !GROTTO_OPENER.test(x));
    return keep.length === parts.length ? rule : keep.length ? keep.join(" and ") : "True";
  }
  const GROTTO_MOVES = [
    ["HF Storms Grotto Near Kakariko Redead Chest", "HF Storms Grotto Near Kakariko"], ["SFM Wolfos Grotto Chest", "SFM Wolfos Grotto"],
    ["SFM Time Block Grotto Chest", "SFM Storms Grotto"],
    ...[1, 2, 3, 4, 5, 6, 7].map((i) => [`Kak Bombable Grotto Beehive ${i}`, "Kak Redead Grotto"]),
    // (not OOTRR's LH GS Small Island into HF South Gossip Stone Grotto: the user, 2026-12-10: it's out on the lake, where
    // its Lake Hylia pin is, not in a grotto. Reported to REALAZK)
    // (not OOTRR's HF Child Zora River Waterfall Blue Rupee and Green Rupee 1-8 into HF Grotto Near Zora River: the user,
    // 2026-12-10: they're out in Hyrule Field by the waterfall, not in the grotto, so they stay in Hyrule Field; the
    // grotto's own rupees, HF Grotto Near Zora River Green Rupee 1-3, are in its region already. Reported to REALAZK)
    // 1.0.0-nightly.69 renamed the pots OOTRR moved by save key, and put them in their own regions: HF Cow Grotto Pot 1
    // (was LLR Talons House Pot 1) in the HF Cow Grotto, LLR Scrub Grotto Pot 1-4 (were LLR Front Pot 4 and LLR Rain Shed
    // Pot 1-3) in the ranch's own LLR Grotto. OOTRR's move list still has the old names, which are now other, real Lon
    // Lon Ranch pots, so it moves those into the grottos; the tracker doesn't (reported to REALAZK).
    // (nor HF Wetlands Grotto Adult Crate, was HF Cow Grotto Adult Remake Crate 1: .69 has it in the HF Cow Grotto and
    // dropped its move; nor the four SFM grass, now SFM Maze Grass, in the meadow's maze, not the fairy grotto)
    ...[1, 2, 3, 4].map((i) => [`Zora River Adult Remake Pot ${i}`, "ZR Storms Grotto"]),
    ...[1, 2, 3, 4].map((i) => [`Zora River Child Remake Pot ${i}`, "ZR Storms Grotto"]),
  ];

  // ---------- search (search.rs) ----------
  class Search {
    constructor(w, counts) {
      this.w = w;
      const n = w.exits.length + w.locs.length, r = w.regions.length;
      this.cnt = new Array(w.items.names.length).fill(0);
      for (const [i, c] of counts) { this.cnt[i] += c; const to = w.countsAs && w.countsAs[i]; if (to) this.cnt[to[0]] += c * to[1]; }
      this.visited = new Uint8Array(w.locs.length);
      this.reached = [new Uint8Array(r), new Uint8Array(r)];
      this.tods = [new Uint8Array(r), new Uint8Array(r)];
      this.open = [new Uint8Array(n), new Uint8Array(n)];
      this.queued = [new Uint8Array(n), new Uint8Array(n)];
      this.queue = [[], []];
      this.dirty = false;
      this.place = null;
    }
    add(i, n) {
      this.cnt[i] += n; this.dirty = true; for (const s of this.w.users[i]) for (let a = 0; a < 2; a++) this.push(a, s, false);
      const to = this.w.countsAs && this.w.countsAs[i]; if (to) this.add(to[0], n * to[1]);
    }
    push(a, s, open) { if (open) this.open[a][s] = 1; if (this.open[a][s] && !this.queued[a][s]) { this.queued[a][s] = 1; this.queue[a].push(s); } }
    wanted(l) { if (this.visited[l]) return false; if (this.w.locs[l].event !== null) return true; const p = this.place[l]; return p !== undefined && p !== null && this.w.items.adv[p]; }
    reach(a, r) {
      if (this.reached[a][r]) return;
      this.reached[a][r] = 1; this.dirty = true;
      const w = this.w;
      this.tods[a][r] = w.regions[r].provides;
      for (const e of w.regions[r].exits) if (!this.reached[a][w.exits[e].to]) this.push(a, e, true);
      const ne = w.exits.length;
      for (const l of w.regions[r].locations) if (this.wanted(l)) this.push(a, ne + l, true);
    }
    test(rule, a, region) {
      if (rule.always) return true;
      if (rule.never) return false;
      return evalN(rule.node, { cnt: this.cnt, age: AGES[a], tod: 0, region, q: this });
    }
    step(a, s) {
      if (!this.open[a][s]) return;
      const w = this.w, ne = w.exits.length;
      if (s < ne) {
        const x = w.exits[s];
        if (this.reached[a][x.to]) { this.open[a][s] = 0; return; }
        if (this.test(x.rule, a, x.from)) { this.open[a][s] = 0; this.reach(a, x.to); }
        return;
      }
      const l = s - ne;
      if (this.visited[l]) { this.open[a][s] = 0; return; }
      const lc = w.locs[l];
      if (!this.test(lc.rule, a, lc.region)) return;
      this.visited[l] = 1; this.open[0][s] = 0; this.open[1][s] = 0; this.dirty = true;
      if (lc.event !== null) this.add(lc.event, 1);
      else { const p = this.place[l]; if (p !== undefined && p !== null) this.add(p, 1); }
    }
    pop() { for (let a = 0; a < 2; a++) { if (this.queue[a].length) { const s = this.queue[a].pop(); this.queued[a][s] = 0; return [a, s]; } } return null; }
    requeueTod() {
      let any = false;
      for (const s of this.w.todUsers) for (let a = 0; a < 2; a++) if (this.open[a][s] && !this.queued[a][s]) { this.push(a, s, false); any = true; }
      return any;
    }
    run(place) {
      this.place = place;
      for (let a = 0; a < 2; a++) this.reach(a, this.w.root);
      for (;;) {
        let p;
        while ((p = this.pop())) this.step(p[0], p[1]);
        if (this.dirty && this.w.todUsers.length) { this.dirty = false; if (this.requeueTod()) continue; }
        break;
      }
      return this;
    }
    locAccess(l, a) {
      const lc = this.w.locs[l];
      const ages = a === undefined ? [0, 1] : [a];
      return ages.some((x) => this.reached[x][lc.region] && this.test(lc.rule, x, lc.region));
    }
    expandTod(goal, a, flag) {
      const w = this.w, t = Uint8Array.from(this.tods[a]);
      const q = [];
      t.forEach((f, r) => { if (f & flag) q.push(...w.regions[r].exits); });
      let hit = false;
      for (let k = 0; k < q.length; k++) {
        const x = w.exits[q[k]];
        if (!this.reached[a][x.to] || (flag & ~t[x.to]) === 0) continue;
        const ok = x.rule.always || (!x.rule.never && evalN(x.rule.node, { cnt: this.cnt, age: AGES[a], tod: flag, region: x.from, q: null }));
        if (ok) { t[x.to] |= flag; if (x.to === goal) { hit = true; break; } q.push(...w.regions[x.to].exits); }
      }
      this.tods[a] = t;
      return hit;
    }
    reachTod(region, age, flag) {
      const a = AGES.indexOf(age);
      if (!this.reached[a][region]) return false;
      if (this.tods[a][region] & flag) return true;
      return this.expandTod(region, a, flag);
    }
  }

  // point exit e at region `to` with a rule built from rule nodes (all of them must hold; none: always), as OOTRR's
  // boss_shuffle.rs wire() does. The search finds an exit to retest by the items in its rule, so the new rule's items
  // are added to that index (an item the old rule had and the new one hasn't only costs a needless retest)
  function rewire(w, e, to, nodes) {
    const v = (nodes || []).filter((n) => !(n.t === "const" && truthy(n.v)));
    const rule = mkRule(v.length === 0 ? { t: "const", v: true } : v.length === 1 ? v[0] : { t: "and", v });
    w.exits[e].to = to; w.exits[e].rule = rule;
    for (const i of rule.deps) if (!w.users[i].includes(e)) w.users[i].push(e);
    if (rule.tod && !w.todUsers.includes(e)) w.todUsers.push(e);
  }
  return { parse, buildWorld, Search, escape, rewire };
})();
if (typeof module !== "undefined") module.exports = Engine;
