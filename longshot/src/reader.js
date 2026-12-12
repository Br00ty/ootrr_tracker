// The save reader the tracker's auto-tracking reads (Auto.peek's shape: val, on, int, keys, map, pos, child), made from
// the flags the mod reads from the game by name (longshot/game flags.getMany and flags.placements), not from a save file.
//
// Which flags to read: the names the tracker's logic asks for (every val/on/int call goes through `asked`), kept from
// one read to the next. A name asked for the first time reads as unset once, and is read from the game from then on
// (the next read is a second later): the list grows to what the seed and the run need.

/** @param {(s: string) => number} murmur3 the game's flag hash (Auto.murmur3) */
export function makeFlagBook(murmur3) {
  const names = new Set(), fresh = new Set(), keyIds = new Set(), freshKeys = new Set();
  const hashOf = new Map();
  const hash = (n) => { let h = hashOf.get(n); if (h === undefined) { h = murmur3(n); hashOf.set(n, h); } return h; };
  return {
    names, hash, keyIds,
    /** names asked since the last call (to read from the game from now on) */
    takeFresh() { const out = [...fresh]; fresh.clear(); return out; },
    ask(n) { if (!names.has(n)) { names.add(n); fresh.add(n); } },
    /** placements (decimal ids) asked since the last call */
    takeFreshKeys() { const out = [...freshKeys]; freshKeys.clear(); return out; },
    askKey(k) { if (!keyIds.has(k)) { keyIds.add(k); freshKeys.add(k); } },
    addAll(list) { for (const n of list) names.add(n); },
  };
}

/**
 * A reader over values read from the game.
 * @param book makeFlagBook's
 * @param values Map of flag name to value (a whole number, an enum's hash, or null when the game has no such flag)
 * @param keys Set of the done placements' ids, as decimal strings (Bool64bitKey, as the save's key list)
 * @param where { map, pos: [x, y, z] | null, child }
 */
export function makeReader(book, values, keys, where) {
  const rows = new Map();
  for (const [n, v] of values) if (v !== null && v !== undefined) rows.set(book.hash(n), v >>> 0);
  const val = (n) => { book.ask(n); const v = values.get(n); return v === null || v === undefined ? undefined : v >>> 0; };
  return {
    rows, val,
    // (the logic asks the key list with has(): the ids it asks are read from the game from then on)
    keys: { has: (k) => { k = String(k); book.askKey(k); return keys.has(k); }, get size() { return keys.size; }, [Symbol.iterator]: () => keys[Symbol.iterator]() },
    on: (n) => (val(n) || 0) !== 0,
    int: (n) => Math.max(0, Math.min(999, (val(n) || 0) | 0)),
    // (Link's age as the save keeps it, as Auto.peek reads it)
    map: where.map || null, pos: where.pos || null, child: (val("Sequence_IsChildhood") || 0) !== 0, size: 0,
  };
}

/** a placement id, decimal (the save's key list, the tracker's rules) → 16 hex digits (the API's) */
export function hexId(dec) {
  return BigInt(dec).toString(16).padStart(16, "0");
}
