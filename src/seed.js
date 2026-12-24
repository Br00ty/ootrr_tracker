// Reading .ootrr seed files, ported from ootrando/ootrr 0.8.2:
// settings/seed.rs (file), settings/codec.rs + settings/string.rs (settings string), settings/state.rs
// (dependencies), slice/support.rs Plan::logic (which logic switches a seed turns on), start_items/give.rs.
const Seed = (() => {
  "use strict";
  const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

  function b32decode(t) {
    const out = [];
    let acc = 0, n = 0;
    for (const ch of t) {
      if (ch === "-" || /\s/.test(ch)) continue;
      const v = ALPHA.indexOf(ch.toUpperCase());
      if (v < 0) throw new Error("the settings string has a character outside its alphabet");
      acc = (acc << 5) | v; n += 5;
      if (n >= 8) { n -= 8; out.push((acc >> n) & 0xff); acc &= (1 << n) - 1; }
    }
    if (n >= 5 || acc !== 0) throw new Error("the settings string has a bad length");
    return Uint8Array.from(out);
  }

  class Rd {
    constructor(b) { this.b = b; this.i = 0; }
    left() { return this.b.length - this.i; }
    done() { return this.i >= this.b.length; }
    varint() {
      let n = 0n;
      for (let k = 0n; k < 10n; k++) {
        if (this.i >= this.b.length) throw new Error("the settings string is truncated");
        const c = this.b[this.i++];
        n |= BigInt(c & 0x7f) << (7n * k);
        if (!(c & 0x80)) return n;
      }
      throw new Error("the settings string has an oversized number");
    }
    take(n) { if (n > this.left()) throw new Error("the settings string is truncated"); const s = this.b.subarray(this.i, this.i + n); this.i += n; return s; }
  }
  const unzig = (n) => Number((n >> 1n) ^ -(n & 1n));

  // murmur3_32 over bytes, for the string's 2-byte check tag
  function murmur(b, seed) {
    let h = seed >>> 0;
    const n = b.length, nb = n & ~3, c1 = 0xcc9e2d51, c2 = 0x1b873593;
    for (let i = 0; i < nb; i += 4) {
      let k = b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
      k = Math.imul(k, c1); k = (k << 15) | (k >>> 17); k = Math.imul(k, c2);
      h ^= k; h = (h << 13) | (h >>> 19); h = (Math.imul(h, 5) + 0xe6546b64) | 0;
    }
    let k = 0;
    switch (n & 3) {
      case 3: k ^= b[nb + 2] << 16;
      case 2: k ^= b[nb + 1] << 8;
      case 1: k ^= b[nb]; k = Math.imul(k, c1); k = (k << 15) | (k >>> 17); k = Math.imul(k, c2); h ^= k;
    }
    h ^= n; h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return h >>> 0;
  }

  function holds(dep, v) {
    if ("is" in dep) return JSON.stringify(v) === JSON.stringify(dep.is);
    if ("not" in dep) return JSON.stringify(v) !== JSON.stringify(dep.not);
    if ("in" in dep) return dep.in.some((x) => JSON.stringify(x) === JSON.stringify(v));
    return true;
  }
  const enabled = (s, vals) => (s.deps || []).every((d) => d.on in vals && holds(d, vals[d.on]));

  // Schema::decode
  // Choice lists a setting had before 0.8, which a settings string's choice numbers point into
  // (0.8 dropped Kokiri Forest's Closed Deku and Kakariko's old Closed, and renamed Zelda's Letter to Closed)
  const OLD_CHOICES = { open_forest: ["open", "closed_deku", "closed"], open_kakariko: ["open", "closed", "closed"] };
  const byCode = (s, i) => (s.codes ? s.choices[s.codes.indexOf(i)] : s.choices[i]);
  function decodeSettings(text, schema, legacy, gen) {
    const m = /^OOTRR(\d+)-(.*)$/i.exec(text.trim());
    if (!m) throw new Error("the settings string must start with OOTRR and a version");
    if (m[1] !== "1") throw new Error(`settings string version ${m[1]} is newer than this tracker understands`);
    const all = b32decode(m[2]);
    if (all.length < 2) throw new Error("the settings string is too short");
    const body = all.subarray(0, all.length - 2);
    const h = murmur(body, 0x4f4f5452), tag = ((h ^ (h >>> 16)) & 0xffff);
    if (((all[all.length - 2] << 8) | all[all.length - 1]) !== tag) throw new Error("the settings string checksum does not match");
    const byNum = new Map(schema.map((s) => [s.num, s]));
    const vals = {}, warn = [], given = {}, pre5 = olderThan(gen, NIGHTLY5);
    for (const s of schema) vals[s.id] = s.wire;
    const r = new Rd(body);
    while (!r.done()) {
      const num = Number(r.varint()), len = Number(r.varint());
      const p = new Rd(r.take(len));
      const s = byNum.get(num);
      // 53 "Adult trade quest checks" (each hand in gave one extra item, the trade items stayed in their chain) was
      // folded into 171 in nightly .30 (open_world/trade_shuffle.rs merge_old); older seeds keep what it said
      if (!s && num === 53) { vals.shuffle_trade_checks = p.take(1)[0] === 1; continue; }
      // 52, the old Gold Skulltula choice (off / pinned / matched), became 220 (off / all / dungeons) in
      // 1.0.0-nightly.20261203.40: slice/skulls.rs merge_old reads 0 as off and both shuffled choices as all (a 220 in
      // the same string wins)
      if (!s && num === 52) { if (!given.shuffle_skulltulas) { vals.shuffle_skulltulas = Number(p.varint()) === 0 ? "off" : "all"; } continue; }
      if (!s) { warn.push(RETIRED[num] ? `retired:${RETIRED[num]}` : `unknown setting number ${num} ignored`); continue; }
      let v;
      switch (s.kind) {
        case "toggle": v = p.take(1)[0] === 1; break;
        // 1.0.0-nightly.69 (string.rs choice_by_wire): a choice with a code of its own (s.codes) is read by that code
        case "choice": { const i = Number(p.varint()), old = (legacy && OLD_CHOICES[s.id]) || (pre5 && PRE5_CHOICES[s.id] && PRE5_CHOICES[s.id](s.choices)); v = old ? old[i] : byCode(s, i); if (v === undefined) { warn.push(`${s.id}: unknown choice ${i}`); continue; } break; }
        case "number": v = unzig(p.varint()); break;
        case "multi": { const c = Number(p.varint()); v = []; for (let i = 0; i < c; i++) { const x = byCode(s, Number(p.varint())); if (x !== undefined) v.push(x); }
          // a "ticked" multi (1.0.0-nightly.44, string.rs) stores the boxes left unticked
          if (s.ticked) { const off = new Set(v); v = s.choices.filter((x) => !off.has(x)); }
          break; }
        case "list": { const c = Number(p.varint()); v = []; for (let i = 0; i < c; i++) { const l = Number(p.varint()); v.push(new TextDecoder().decode(p.take(l))); } break; }
        default: warn.push(`${s.id}: unknown kind ${s.kind}`); continue;
      }
      vals[s.id] = v; given[s.id] = true;
    }
    // door_gate.rs legacy(): the old Open Door of Time toggle becomes Door of Time = Open
    // (0.8.1: only when the string doesn't also choose a Door of Time; older generators always moved it)
    const chosen = !before(gen, [0, 8, 1]) && Object.prototype.hasOwnProperty.call(given, "door_of_time_condition");
    if (vals.open_door_of_time === true) { vals.open_door_of_time = false; if (!chosen) vals.door_of_time_condition = "open"; }
    // an Archipelago patch has no generator line (fromApPatch calls it .9), so a string that sets one of the settings
    // added in 0.9.0-nightly.20261127.23 (Skip Zelda Meeting 210, Weird Egg shuffle 211, Full Wallets 610) was written
    // by .23 or newer whatever the generator says: the user's AP seed (2026-11-27, Full Wallets in the string) read
    // its open gate as Skip Zelda Meeting, so Talon's chickens and Malon's song were in logic before Talon woke
    const new23 = [210, 211, 610].some((n) => byNum.has(n) && given[byNum.get(n).id]);
    if (olderThan(gen, NIGHTLY23) && !new23) {
      // before 0.9.0-nightly.20261127.23 an open Kakariko gate (with the forest open) also skipped the castle visit;
      // since then that is its own setting, Skip Zelda Meeting, and the gate only opens the gate
      if (vals.open_kakariko === "open" && vals.open_forest === "open") vals.skip_child_zelda = true;
    } else {
      // string.rs: a legacy setting always reads as its default and is never written (Time always passes: on)
      for (const s of schema) if (s.legacy && s.id !== "open_door_of_time") vals[s.id] = s.default;
    }
    // Schema::normalize: a setting whose dependency does not hold takes its off value
    for (const s of schema) if (!enabled(s, vals)) vals[s.id] = "disabled" in s ? s.disabled : s.default;
    return { vals, warn };
  }

  // settings/list.rs RETIRED: settings OOTRR has removed, which older seeds still carry (0.6.2)
  const RETIRED = { 760: "Enemy mix (before Random enemies)", 52: "Gold Skulltulas (old choice)", 153: "More owl rides", 127: "Zora's Domain ambush", 128: "Bean Seller's sales pitch", 106: "Short item get text", 130: "Special encounters", 55: "Remake chests", 59: "Shop prices", 60: "Shop price max", 61: "Shop price min", 62: "Shop deal items", 63: "Shop deal gear", 92: "Remake only pots" };
  // one plain note for the retired settings a seed carries, in place of a line each
  // "Shuffle adult trade items" (171) is on: with the NPC rewards shuffled, and (strings before nightly .30) with
  // the old trade checks (53) on too. A string from .30 on can't say 53, so only an older one turning it off counts.
  function tradeShuffle(v) { return !!v && v.shuffle_rewards === "supported" && v.adult_trade_shuffle === true && v.shuffle_trade_checks !== false; }
  function retiredNote(warn, generator) {
    const old = warn.filter((w) => w.startsWith("retired:")).map((w) => w.slice(8));
    if (!old.length) return warn;
    return [...warn.filter((w) => !w.startsWith("retired:")),
      `made with ${generator || "an older OOTRR"}: ${old.join(", ")} ${old.length > 1 ? "are settings" : "is a setting"} OOTRR has since removed, so the tracker follows what the seed placed`];
  }

  // slice/support.rs Plan::logic, with the pieces it reads (open_world.rs, qol.rs, pot_slice/plan.rs …)
  // legacy: a seed made before 0.8 (see isLegacy), whose logic had none of 0.8's new switches
  // gen: the seed's generator line, for the few switches that changed meaning between 0.8 versions
  function logicSwitches(v, legacy, gen) {
    const out = [];
    if (v.open_forest === "closed_deku") out.push(["open_forest", "closed_deku"]);
    if (v.open_forest === "open") out.push(["open_forest", "open"]);
    if (doorOpen(v)) out.push(["open_door_of_time", "open"]);
    const pre5 = olderThan(gen, NIGHTLY5), sk = v.shuffle_smallkeys;
    // slice/support.rs strict_layouts: keys that leave their dungeon (and, since 20261123.5, removed keys) make the
    // Fire, Water and Spirit key layouts strict
    if (["any_dungeon", "keysanity", "overworld", "regional"].includes(sk) || (!pre5 && sk === "remove"))
      for (const k of ["fire_key_layout", "water_key_layout", "spirit_key_layout"]) out.push([k, "shuffled"]);
    // 20261123.5: own-dungeon keys keep Water and Spirit strict when dungeon chests are shuffled, and the Fire
    // Temple's loop door starts open (FIRE_LOOP). 0.9.0-nightly.20261201.36: only Spirit stays strict (OWN_STRICT)
    else if (!pre5 && sk === "dungeon") {
      if (["dungeons", "all"].includes(v.shuffle_chests))
        for (const k of olderThan(gen, NIGHTLY36) ? ["water_key_layout", "spirit_key_layout"] : ["spirit_key_layout"]) out.push([k, "shuffled"]);
      out.push(["fire_loop_door", "open"]);
    }
    // 0.9.0-nightly.20261201.36 (WATER_NORTH): with keys that stay in the temple (own dungeon or vanilla) the Water
    // Temple's north door, to the Boss Key, starts unlocked; it still takes the Longshot to reach
    if (!olderThan(gen, NIGHTLY36) && (sk === "dungeon" || sk === "vanilla")) out.push(["water_north_door", "open"]);
    // the nightly after .56 (FOREST_FIRST): with own dungeon keys the Forest Temple's first key door (entrance room to
    // the hall) starts unlocked, and one Forest key leaves the pool
    if (!olderThan(gen, NIGHTLY57) && sk === "dungeon") out.push(["forest_first_door", "open"]);
    // 0.9.0-nightly.20261125.9 slice/bombchus.rs: Bombchus in logic is forced off for everyone (old strings still load)
    // Bombchus in logic: on before nightly.9, forced off from .9 until 1.0.0-nightly.40, live again since
    // 1.0.0-nightly.71 (support.rs Plan::logic): No Ammo Drops is limited_ammo in the logic, and takes the free Bombchu drops away
    const noAmmo = v.no_ammo_drops === true && !olderThan(gen, NIGHTLY71);
    if (noAmmo) out.push(["limited_ammo", "true"]);
    if (v.bombchus_in_logic === true && !noAmmo && (olderThan(gen, NIGHTLY9) || !olderThan(gen, NIGHTLY40))) out.push(["free_bombchu_drops", "true"]);
    // support.rs Plan::logic: the gate (open, or opened by Skip Zelda Meeting), then the skip itself
    if (v.open_kakariko === "open" || kakarikoSkip(v)) out.push(["open_kakariko", "open"]);
    if (kakarikoSkip(v)) out.push(["skip_child_zelda", "true"]);
    if (v.anju_one_cucco === true) out.push(["chicken_count", "1"]);
    if (v.big_poe_one === true) out.push(["big_poe_count", "1"]);
    if (v.zora_fountain === "open") out.push(["zora_fountain", "open"]);
    if (v.jabu_open === true) out.push(["jabu_open", "1"]);
    if (v.time_always_passes === false) out.push(["time_always_passes", "0"]);
    if (v.skip_mask_quest === true) out.push(["complete_mask_quest", "1"]);
    if (v.plant_beans === true) out.push(["plant_beans", "1"]);
    if (v.gerudo_bridge_open === true) out.push(["gerudo_bridge_open", "1"]);
    if (v.shuffle_skulltulas && v.shuffle_skulltulas !== "off") out.push(["skull_rules", "strict"]);
    if ((v.shuffle_rocks && v.shuffle_rocks !== "off") || (v.shuffle_grass && v.shuffle_grass !== "off")) out.push(["rock_spots", "on"]);
    // 0.6.2: the remake-only pots and crates come with shuffled pots or crates (pot_slice/plan.rs with_remake),
    // and the remake-only freestanding spots with Dungeons, Overworld or All (slice/pickups.rs Free::remake)
    if ((v.shuffle_pots && v.shuffle_pots !== "off") || (v.shuffle_crates && v.shuffle_crates !== "off")) out.push(["remake_pot_spots", "on"]);
    if (["all", "dungeons", "overworld"].includes(v.shuffle_freestanding_items)) out.push(["free_remake_spots", "on"]);
    // 0.7: shuffled shops open the Bombchu Shop before King Dodongo (shops/door.rs)
    if (v.shuffle_shops && v.shuffle_shops !== "off") out.push(["bombchu_shop_open", "true"]);
    const rewards = v.shuffle_rewards === "supported";
    // 0.7: Dungeon Rewards became Vanilla / Anywhere / End of dungeons (flow_extra.rs Rewards::read)
    if (rewards && ["anywhere", "dungeons"].includes(dungeonRewards(v))) out.push(["medallion_gates", "true"]);
    // 0.7: the LACS key option and a Dungeon rewards bridge count Stones and Medallions (medal_gate.rs, rainbow_bridge.rs)
    if (v.shuffle_ganon_bosskey === "lacs_dungeons") { out.push(["lacs_condition", "dungeons"]); out.push(["lacs_rewards", String(Math.max(1, Math.min(9, +(v.lacs_rewards ?? 9))))]); }
    if (v.bridge === "dungeons") { out.push(["bridge", "dungeons"]); out.push(["bridge_rewards", String(Math.max(0, Math.min(9, +(v.bridge_rewards ?? 9))))]); }
    // rainbow_bridge.rs logic: Rainbow Bridge = Medallions (0 to 6). Missing until 2026-12-05, so such a seed got
    // the vanilla bridge (Shadow and Spirit) and Ganon's Castle showed in logic too early (a player's report)
    if (v.bridge === "medallions") { out.push(["bridge", "medallions"]); out.push(["bridge_medallions", String(Math.max(0, Math.min(6, +(v.bridge_medallions ?? 6))))]); }
    if (rewards && v.shuffle_potion_shop === true) out.push(["potion_shop_checks", "on"]);
    // 1.0.0-nightly.47 (scrubs_b/logic.rs): menu scrubs as one time sales add every Business Scrub with a menu
    if (rewards && v.shuffle_scrubs_b === true && !(gen && olderThan(gen, NIGHTLY47))) out.push(["menu_scrub_checks", "on"]);
    if (legacy) return out;
    // 0.8 open_world.rs Opts::logic: Skip Epona's race (on by default) and the Gerudo Fortress choice
    if (v.skip_epona_race !== false) out.push(["skip_epona_race", "1"]);
    if (v.gerudo_fortress === "fast" || v.gerudo_fortress === "open") out.push(["gerudo_fortress", v.gerudo_fortress]);
    // 0.8 ganon_trials.rs Trials::logic: any n of the six trials (Skip = 0)
    const trials = v.skip_ganon_trials === true ? 0 : Math.max(0, Math.min(6, +(v.trials ?? 6)));
    if (trials !== 6) out.push(["trials", String(trials)]);
    // 0.8 door_gate.rs Opts::logic (read with the door's open flag from open_world.rs Gates::read)
    const open = doorOpen(v), cond = v.door_of_time_condition || "vanilla";
    let only = !open && cond === "song", song = v.door_of_time_song !== false;
    const own = open || only;
    const need = own ? (v.door_of_time_escape ?? "moat") : cond;
    if (need === "stones") out.push(["door_of_time_condition", "stones"]);
    if (own && (v.door_of_time_escape ?? "moat") === "moat") out.push(["door_of_time_escape", "moat"]);
    // 1.0.0-nightly.53 start_age.rs: an adult start (Rauru's reward free, support.rs Plan::logic) needs only the Song
    // of Time at the door (adjust), unless the door waits for the stones and they are shuffled: then it keeps its
    // requirement and needs the song too
    if (v.starting_age === "adult") {
      out.push(["starting_age", "adult"]); out.push(["skip_reward_from_rauru", "free"]);
      if (!open && !only) {
        if (need === "stones" && rewards && dungeonRewards(v) !== "vanilla") song = true;
        else { only = true; song = true; }
      }
    }
    if (only) out.push(["open_door_of_time", "sot"]);
    // Song of Time not required: 0.8.1 opens the door as soon as the requirement is met ("req"); 0.8.0 opened it
    // after Zelda's escape ("stones", the requirement plus the castle garden)
    else if (!open && !song) out.push(["open_door_of_time", before(gen, [0, 8, 1]) ? "stones" : "req"]);
    // 0.8.2 prelude_gate.rs: Prelude Trigger = Classic, Sheik teaches the Prelude once you hold the Forest Medallion
    if (v.prelude_trigger === "classic") out.push(["prelude_medallion", "true"]);
    // 0.8.3 nightly slice/skull_day.rs: Skulltulas by day, the logic no longer waits for night (the first nightly,
    // 20261122.1, has it but still calls itself "ootrr-core 0.8.2", so this isn't gated on the version)
    if (v.skulls_by_day === true) out.push(["gold_skulls_ignore_daytime", "true"]);
    if (before(gen, [0, 8, 3])) return out;
    // 0.8.3 nightly (20261122.3) open_world/trade.rs LOGIC: the adult trade items never spoil or revert, always
    out.push(["disable_trade_revert", "true"]);
    // 20261124.7 open_world/trade_shuffle.rs LOGIC: the adult trade items are their own items, found anywhere
    // (flow_extra.rs: needs the rewards; before nightly .30 also the old trade checks, 53, which it then replaced)
    if (tradeShuffle(v)) out.push(["adult_trade_shuffle", "true"]);
    if (pre5) return out;
    // 20261123.5 qol.rs Qol::logic: night Skulltulas wait for Sun's Song, the free scarecrow, no tower escape
    if (v.night_skulls_suns_song === true) out.push(["night_skulls_suns_song", "true"]);
    if (v.free_scarecrow === true) out.push(["scarecrow_behavior", "free"]);
    if (v.skip_tower_escape === true) out.push(["skip_tower_escape", "true"]);
    // medal_gate.rs lacs_goal_logic: the Light Arrows Cutscene by Medallions (1 to 6)
    if (v.shuffle_ganon_bosskey === "lacs_medallions") { out.push(["lacs_condition", "medallions"]); out.push(["lacs_medallions", String(Math.max(1, Math.min(6, +(v.lacs_medallions ?? 6))))]); }
    // 1.0.0-nightly.20261203.40 (new settings, off by default, so older seeds need no gate):
    // open_world.rs Opts::logic: the Sleeping Waterfall starts open
    if (v.sleeping_waterfall === "open") out.push(["sleeping_waterfall", "open"]);
    // support.rs Plan::logic: Bombchu Bowling opened by the Bomb Bag or the Bombchu Bag (bombchu_open.rs)
    // 1.0.0-nightly.53 (bombchu_bag.rs, bombchu_open.rs read): the Bombchu Bag (wire default "one": older strings have
    // it). Without it the logic hears bombchu_bag=off; with it a Bomb Bag alley opens with the Bombchu Bag instead.
    // Older seeds' own "bombchu_bag" choice keeps meaning what it did
    const chuBag = v.bombchu_bag !== undefined && v.bombchu_bag !== "off";
    if (v.bombchu_bag === "off") out.push(["bombchu_bag", "off"]);
    if (v.bombchu_bowling === "bombchu_bag" || (v.bombchu_bowling === "bomb_bag" && chuBag)) out.push(["bombchu_bowling", "bombchu_bag"]);
    else if (v.bombchu_bowling === "bomb_bag") out.push(["bombchu_bowling", "bomb_bag"]);
    // arrow_gimmicks.rs Opts::logic: Blue Fire Arrows (melt red ice, break mud walls) and Sunlight Arrows (sun switches)
    if (v.blue_fire_arrows === true) out.push(["blue_fire_arrows", "true"]);
    if (v.sunlight_arrows === true) out.push(["sunlight_arrows", "true"]);
    // pot_slice/strict.rs: the Temporary Logic Fix, only with pots, crates, beehives, rocks or grass shuffled
    const drops = ["shuffle_pots", "shuffle_crates", "shuffle_rocks", "shuffle_grass"].some((k) => v[k] && v[k] !== "off") || v.shuffle_beehives === true;
    if (v.sanity_logic_fix === true && drops) out.push(["sanity_logic_fix", "true"]);
    // boss_souls.rs: the bosses' souls (dungeon bosses, Ganondorf, or both); the dungeon souls need Navi's return
    const souls = (v.shuffle_boss_souls === "dungeons" ? 1 : 0) + (v.shuffle_ganon_soul === true ? 2 : 0);
    if (souls) out.push(["boss_souls", ["off", "dungeons", "ganon", "all"][souls]]);
    // master_sword.rs: the Master Sword is an item; Ganon needs it
    if (v.shuffle_master_sword === true) out.push(["shuffle_master_sword", "true"]);
    // 1.0.0-nightly.20261204.43 (new settings, off by default): Triforce Hunt (triforce.rs Hunt::logic), the bridge
    // and the Light Arrows Cutscene on Triforce Pieces (rainbow_bridge.rs / medal_gate.rs, which need the hunt on)
    const hunt = triforceHunt(v);
    if (hunt) {
      if (v.bridge === "triforce") { out.push(["bridge", "triforce"]); out.push(["bridge_triforce", String(clampN(v.bridge_triforce, 20, 1, 100))]); }
      if (v.shuffle_ganon_bosskey === "lacs_triforce") { out.push(["lacs_condition", "triforce"]); out.push(["lacs_triforce", String(clampN(v.lacs_triforce, 20, 1, 100))]); }
      out.push(["triforce_hunt", "true"]); out.push(["triforce_goal_per_world", String(hunt.goal)]);
      if (hunt.ganon) out.push(["triforce_hunt_ganon", "true"]);
      if (hunt.key) out.push(["shuffle_ganon_bosskey", "triforce"]);
    }
    // 1.0.0-nightly.47 Skulltula repeat reward (skull_repeat.rs Repeat::logic): the token count, and which wallet
    // makes a purchase wait for the 200 Rupees (Adult's = 1, Giant's = 2)
    // 1.0.0-nightly.53: always on (the 100 GS Reward itself), skull_repeat_reward gone, tokens default 100; the tokens
    // are told when not 100 or when the shops wait for it. Older seeds with skull_repeat_reward off keep none
    if (v.skull_repeat_reward !== false) {
      const t = clampN(v.skull_repeat_tokens, 100, 1, 100);
      const shops = v.skull_repeat_shops === "adult" ? "1" : v.skull_repeat_shops === "giant" ? "2" : null;
      if (t !== 100 || shops) out.push(["ootrr_skull_repeat_tokens", String(t)]);
      if (shops) out.push(["ootrr_skull_repeat_shops", shops]);
    }
    // Remove Blockages from Dungeons (nightly after .47, dungeon_blockages.rs): adult Deku Tree, adult Bottom of the
    // Well and a child's way into the Fire Temple, which the logic files test as remove_dungeon_blockages
    if (v.remove_dungeon_blockages === true) out.push(["remove_dungeon_blockages", "true"]);
    // 1.0.0-nightly.53 key_rings.rs: any keyring mode but off (no effect with vanilla small keys)
    // after .56 the Treasure Chest Game can have a ring too, kept only when its keys are shuffled (support.rs kept_rings):
    // a Selection of that ring alone is then no ring at all
    if (ringsOn(v) && v.shuffle_smallkeys !== "vanilla") out.push(["ootrr_key_rings", "on"]);
    // after .56 slice/tcg_keys.rs: Treasure Chest Game = Keys and chests shuffles its six keys (support.rs Plan::logic)
    if (v.shuffle_treasure_reward === "keys") out.push(["shuffle_tcgkeys", "any"]);
    // 1.0.0-nightly.60 (support.rs grottos): Grotto Shuffle's logic patch (two grottos as regions, spots moved in)
    if (v.grotto_shuffle === true) out.push(["grotto_shuffle_logic", "true"]);
    // 1.0.0-nightly.65 Random enemies (support.rs: difficulty.mix.on(), any mode but off; the old toggle's true reads as
    // "ground"): enemy_rando/kill_gen.rs's own can_kill_* helpers and two grotto chests' rules. Older seeds had no such rules
    if (v.enemy_randomizer !== undefined && v.enemy_randomizer !== "off" && v.enemy_randomizer !== false && !olderThan(gen, NIGHTLY65)) out.push(["enemy_kill_rules", "on"]);
    // child_wallet.rs: the Child's Wallet is an item (the wallet rules count one more, see childWallet)
    if (v.shuffle_child_wallet === true) out.push(["ootrr_child_wallet", "true"]);
    // 1.0.0-nightly.69 Shuffle Enemy Souls (enemy_souls.rs read/read_mode, support.rs Plan::logic): "true" with a soul per
    // enemy kind, "regional" with one per dungeon and area (Enemy Soul Grouping)
    if (v.shuffle_enemy_souls === true) out.push(["ootrr_enemy_souls", v.enemy_souls_mode === "regional" ? "regional" : "true"]);
    // up to .73 the enemy souls also held back the Gold Skulltulas (soul_rules.rs wrap_gs); from .76 that's the Gold
    // Skulltula Soul's job alone. The tracker's own switch keeps the old rule for older seeds (not in OOTRR's plan)
    if (v.shuffle_enemy_souls === true && olderThan(gen, NIGHTLY76)) out.push(["ootrr_souls_gs", "true"]);
    // from 1.0.0-nightly.85 the souls also hold back the flying pots (soul_rules.rs apply_flying; the mod gates their
    // spawn). Older seeds' games don't: the tracker's own switch keeps them free (not in OOTRR's plan)
    if (v.shuffle_enemy_souls === true && olderThan(gen, NIGHTLY85)) out.push(["ootrr_old_flying", "true"]);
    // 1.0.0-nightly.76 Gold Skulltula Souls (gold_souls.rs, Plan::logic) and Dampe's Tour by Day (qol.rs dampe_day)
    if (v.shuffle_gold_skulltula_souls === "one") out.push(["ootrr_gold_souls", "true"]);
    if (v.dampe_tour_any_time === true) out.push(["dampe_tour_any_time", "true"]);
    // 1.0.0-nightly.79 Ageless Items (ageless.rs Opts::logic): each item usable at both ages turns on its own logic switch
    for (const k of AGELESS) if (v[k] === true) out.push([k, "true"]);
    // 1.0.0-nightly.71 Shuffle Enemy Items (difficulty insanity; slice/generate.rs world_for adds a spot per counted enemy).
    // The tracker's own switch: OOTRR's Plan::logic has no key for it, its per-seed world adds the spots
    if (["overworld", "dungeons", "all"].includes(v.shuffle_enemy_items) && !olderThan(gen, NIGHTLY71)) out.push(["ootrr_enemy_items", v.shuffle_enemy_items]);
    // No Logic (slice/no_logic.rs) turns every rule True in OOTRR's own world (its LOGIC_KEY). The tracker keeps the
    // real logic for these seeds, as OOTRR's real_world does for their playthrough: "in logic" still means what the
    // normal logic would let you reach, which is what a player wants to see (all green would say nothing)
    return out;
  }
  // key_rings.rs read (and support.rs kept_rings): is any ring on? Selection keeps the Treasure Chest Game's ring only
  // with the game's keys shuffled; a Count outside 1 to the number of rings reads as off
  function ringsOn(v) {
    const m = v.key_rings;
    if (!m || m === "off") return false;
    if (m === "selection") return [].concat(v.key_rings_dungeons || []).some((d) => d !== "treasure_chest_game" || v.shuffle_treasure_reward === "keys");
    if (m === "count") { const n = +(v.key_rings_count ?? 1); return n >= 1 && n <= 9; }
    return true;
  }
  const clampN = (x, d, lo, hi) => { const n = Math.round(+(x ?? d)); return Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : d)); };
  // triforce.rs read / settle: the hunt (count, goal), "Also requires beating Ganon", and whether the last needed
  // piece gives Ganon's Boss Key (with the hunt for Ganon and the key on its default, own dungeon)
  function triforceHunt(v) {
    if (!v || v.triforce_hunt !== true) return null;
    const count = clampN(v.triforce_count_per_world, 30, 1, 100), goal = Math.min(count, clampN(v.triforce_goal_per_world, 20, 1, 100));
    const ganon = v.triforce_hunt_ganon === true;
    return { count, goal, ganon, key: ganon && (v.shuffle_ganon_bosskey ?? "dungeon") === "dungeon" };
  }
  // the logic's goal (spec.goal, triforce.rs goal_rule): the Triforce, or with a hunt the needed pieces (and the
  // Triforce too when Ganon must be beaten). cnt(id) gives how many of an item the search holds
  function goalOf(w, v) {
    const tri = w.items.find("Triforce"), piece = w.items.find("Triforce Piece"), h = triforceHunt(v);
    const has = (cnt, i) => i !== undefined && cnt(i) > 0;
    if (!h || piece === undefined) return (cnt) => has(cnt, tri);
    return (cnt) => cnt(piece) >= h.goal && (!h.ganon || has(cnt, tri));
  }
  // open_world.rs Gates::read: the old toggle or Door of Time = Open (door_gate.rs legacy moves the toggle there)
  function doorOpen(v) { return v.open_door_of_time === true || v.door_of_time_condition === "open"; }
  // seeds from before 0.8 keep the switches their own version used (the generator line reads "ootrr-core 0.7.3")
  // a nightly build's place in line: 0.8.3-nightly.20261123.5 → [0, 8, 3, 20261123, 5]; a release comes after
  // its own nightlies
  function genKey(g) {
    const m = /(\d+)\.(\d+)\.(\d+)(?:-nightly\.(\d+)\.(\d+))?/.exec(String(g || ""));
    return m ? [+m[1], +m[2], +m[3], m[4] ? +m[4] : 1e9, m[5] ? +m[5] : 0] : null;
  }
  // The stable tracker follows one OOTRR release (src/channel.json); the nightly tracker follows the latest nightly
  // and takes any seed. A seed from an OOTRR newer than the stable one has settings and logic it doesn't know, so
  // the stable tracker turns it away towards the Nightly tracker.
  let STABLE = null;
  function followsStable(v) { STABLE = v || null; }
  function stableVersion() { return STABLE; }
  function tooNew(generator) { return !!STABLE && !!genKey(generator) && olderThan(`ootrr-core ${STABLE}`, generator); }
  function tooNewText(generator) {
    const v = (/(\d+\.\d+\.\d+\S*)/.exec(String(generator || "")) || [])[1] || "a newer OOTRR";
    return `this seed was made with OOTRR ${v}, newer than the OOTRR ${STABLE} this tracker follows, so its settings and logic would come out wrong here. Load it on the Nightly tracker (br00ty.github.io/ootrr_tracker/nightly, or Switch to Nightly in the app)`;
  }
  function olderThan(g, than) {
    const a = genKey(g), b = genKey(than);
    if (!a) return false;
    for (let i = 0; i < 5; i++) if (a[i] !== b[i]) return a[i] < b[i];
    return false;
  }
  // 0.8.3-nightly.20261123.5: shelves named by position, Light Arrows Cutscene by medallions, own-dungeon key layouts
  const NIGHTLY5 = "0.8.3-nightly.20261123.5";
  // that build put LACS medallions second among the Ganon's Boss Key choices, so older strings count without it
  const PRE5_CHOICES = { shuffle_ganon_bosskey: (c) => c.filter((x) => x !== "lacs_medallions") };
  // 0.9.0-nightly.20261127.23: Skip Zelda Meeting split from the Kakariko gate; Time always passes became legacy (on)
  const NIGHTLY23 = "0.9.0-nightly.20261127.23";
  function isLegacy(generator) { return before(generator, [0, 8, 0]); }
  // whether a seed's generator ("ootrr-core 0.8.0") is older than version v; no version reads as current
  function before(generator, v) {
    const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(generator || ""));
    if (!m) return false;
    for (let i = 0; i < 3; i++) if (+m[i + 1] !== v[i]) return +m[i + 1] < v[i];
    return false;
  }

  // logic_val: spec() sets each switch as an integer when it parses as one, otherwise as text
  function applySwitches(base, sw) {
    const s = { ...base };
    for (const [k, v] of sw) s[k] = /^-?\d+$/.test(v) ? parseInt(v, 10) : v;
    return s;
  }
  const PATCHED = ["rock_spots=on", "remake_pot_spots=on", "free_remake_spots=on", "skull_rules=strict", "potion_shop_checks=on", "menu_scrub_checks=on", "grotto_shuffle_logic=true", "enemy_kill_rules=on"];
  const patchesOf = (sw) => sw.map(([k, v]) => `${k}=${v}`).filter((x) => PATCHED.includes(x));
  // A seed that places items in checks only a logic patch adds needs that patch, whatever its settings
  // say: seeds from an older OOTRR can carry a setting this version retired (0.6.0's shuffle_remake_pots).
  function withPlacedPatches(sw, placements, data) {
    const out = sw.slice(), have = new Set(sw.map(([k, v]) => `${k}=${v}`));
    for (const key of PATCHED) {
      if (have.has(key)) continue;
      const p = (data.patches || {})[key] || {};
      // only locations the patch adds count: 0.8 shop deals can fill Potion Shop shelves the base logic already has
      const base = new Set((data.regions || []).flatMap((r) => Object.keys(r.l || {})));
      if (Object.values(p).some((d) => Object.keys(d.l || {}).some((l) => l in placements && !base.has(l)))) { const i = key.indexOf("="); out.push([key.slice(0, i), key.slice(i + 1)]); }
    }
    return out;
  }

  // start_items/give.rs: each chosen item or song, as the logic counts it
  // slice/support.rs plan(): an open Kakariko gate skips child Zelda's story (unless the forest is closed),
  // and start_state.rs KAKARIKO_LOCATIONS' items are handed out at new game instead of in the world.
  const KAKARIKO_LOCATIONS = ["HC Zeldas Letter", "Song from Impa"];
  // Skip Zelda Meeting (decodeSettings turns an older seed's open gate into it): needs Kokiri Forest open
  function kakarikoSkip(v) { return v.skip_child_zelda === true && v.open_forest === "open"; }
  // Dungeon Rewards was a toggle before 0.7 (off = vanilla, on = anywhere), as old manual settings still store it
  function dungeonRewards(v) { const x = v.shuffle_dungeon_rewards; return x === true ? "anywhere" : x === false || x == null ? "vanilla" : x; }
  function startItems(v, table) {
    const out = {};
    for (const id of v.starting_items || []) for (const [n, c] of table[`starting_items:${id}`] || []) out[n] = Math.max(out[n] || 0, c);
    for (const id of v.starting_songs || []) for (const [n, c] of table[`starting_songs:${id}`] || []) out[n] = (out[n] || 0) + c;
    if (typeof v.starting_hearts === "number" && v.starting_hearts > 3) out["Piece of Heart"] = (v.starting_hearts - 3) * 4;
    // 0.8 slice/support.rs plan(): an open Gerudo Fortress starts with the Membership Card
    if (v.gerudo_fortress === "open") for (const [n, c] of table["starting_items:gerudo_card"] || []) out[n] = Math.max(out[n] || 0, c);
    // 1.0.0-nightly.53 start_age.rs gifts: an adult start with the Door of Time not open gets the Song of Time and an
    // Ocarina, whichever is not shuffled (songs: shuffle_songs not off; ocarinas: shuffle_ocarinas with the rewards)
    if (v.starting_age === "adult" && !doorOpen(v)) {
      if ((!v.shuffle_songs || v.shuffle_songs === "off") && !out["Song of Time"]) for (const [n, c] of table["starting_songs:song_of_time"] || []) out[n] = (out[n] || 0) + c;
      if (!(v.shuffle_ocarinas === true && v.shuffle_rewards === "supported") && !out["Ocarina"]) for (const [n, c] of table["starting_items:ocarina"] || []) out[n] = Math.max(out[n] || 0, c);
    }
    return out;
  }

  // start_reward.rs pick: "Start with a dungeon reward" gives one, rolled from "<seed>/start reward" (the tracker
  // didn't give it before 2026-12-04, so the logic missed a stone or medallion the player starts with)
  const START_STONES = ["Kokiri Emerald", "Goron Ruby", "Zora Sapphire"];
  const START_MEDALS = ["Forest Medallion", "Fire Medallion", "Water Medallion", "Shadow Medallion", "Spirit Medallion", "Light Medallion"];
  function startReward(seedText, kind) {
    const pool = kind === "stone" ? START_STONES : kind === "medal" ? START_MEDALS : kind === "any" ? [...START_STONES, ...START_MEDALS] : null;
    return pool ? pool[hintRng(`${seedText}/start reward`).below(pool.length)] : null;
  }
  function withReward(start, seedText, vals) {
    const r = startReward(seedText, vals.start_reward);
    return r ? { ...start, [r]: Math.max(start[r] || 0, 1) } : start;
  }
  // Shuffle Enemy Souls (1.0.0-nightly.69, enemy_souls.rs starting_souls_for): the souls the seed starts with, which
  // aren't in its placements (Starting Enemy Souls, drawn from the seed's text)
  function startSouls(seedText, vals, data) {
    if (!vals || vals.shuffle_enemy_souls !== true) return [];
    const all = [...(((data && data.enemy_souls) || {})[vals.enemy_souls_mode === "regional" ? "regional" : "enemies"] || [])];
    const n = Math.min(clampN(vals.starting_enemy_souls, 0, 0, all.length), all.length);
    if (!n) return [];
    hintRng(`${seedText}/starting_enemy_souls`).shuffle(all);
    return all.slice(0, n).sort();
  }
  function withSouls(start, seedText, vals, data) {
    const s = startSouls(seedText, vals, data);
    if (!s.length) return start;
    const out = { ...start };
    for (const it of s) out[it] = Math.max(out[it] || 0, 1);
    return out;
  }
  // the items of the skipped story's checks count as starting items
  function withSkipped(start, vals, placements) {
    if (!kakarikoSkip(vals)) return start;
    const out = { ...start };
    for (const l of KAKARIKO_LOCATIONS) { const it = placements[l]; if (it) out[it] = (out[it] || 0) + 1; }
    return out;
  }

  // settings/seed.rs SeedFile::from_json (the parts the tracker uses)
  // Seeds from OOTRR 0.8.2 data (0.8.2 itself and the first nightly, 0.8.3-nightly.20261122.1, which still says
  // "ootrr-core 0.8.2") on a tracker built from the 0.8.3 nightly's data: OOTRR renamed two checks and moved three
  // pairs of names to each other's objects there. The seed wrote each item to the object its own data named, so
  // the placements follow the objects: renamed, and swapped where the names swapped.
  const OLD_DATA_RENAMES = { "HF Lake Poe Chest": "LH Poe Chest", "HF Tunnel Ledge Chest": "LLR Tunnel Ledge Chest" };
  const OLD_DATA_SWAPS = [["Dodongos Cavern GS Alcove Above Stairs", "Dodongos Cavern GS Back Room"], ["Kak GS Tree", "Kak GS House Under Construction"], ["GC Maze Center Chest", "GC Maze Right Chest"]];
  // 0.9.0-nightly.20261125.9 gave the remake's rupees, hearts and several grotto checks real names (OOTRR f4e4ee4,
  // "Names + Logic for a massive amount of checks"). Each old name is the same object (the same save key), so an older
  // seed's placements, saved progress and pins move to the new name. Built from the two builds' data by save key.
  const NIGHTLY9 = "0.9.0-nightly.20261125.9";
  const RENAMES9 = {
    "HF Redead Grotto Chest": "HF Storms Grotto Near Kakariko Redead Chest",
    "HF Tektite Grotto Freestanding PoH": "HF Rocks Near Cow Grotto Chest",
    "GV Crate Freestanding PoH": "GV Ledge Chest Near Octorok Grotto",
    "DMT Rock Red Rupee": "DMT Storms Grotto Red Rupee",
    "LLR GS Rain Shed": "HF GS Lone Tree East of LLR",
    "LLR GS Back Wall": "LLR GS Tower",
    "LLR Tunnel Ledge Chest": "LLR Tower Ledge Chest",
    "HF Open Grotto Chest": "LH Gravestone Grotto Torches Chest",
    "HF GS Cow Grotto": "HF GS Grotto South of LLR Tower",
    "HF GS Near Kak Grotto": "HF GS South Gossip Stone Grotto Crate",
    "Ice Cavern GS Heart Piece Room": "Ice Cavern GS Compass Room",
    "Gerudo Training Ground Freestanding Key": "Gerudo Training Ground Maze Right Key Chest",
    "Kokiri Forest Adult Remake Rupee 1": "KF Adult Ledge Near Deku Tree Path Green Rupee 1",
    "Kokiri Forest Adult Remake Rupee 2": "KF Adult Ledge Near Deku Tree Path Green Rupee 2",
    "Kokiri Forest Adult Remake Rupee 3": "KF Adult Ledge Near Deku Tree Path Green Rupee 3",
    "Kokiri Forest Adult Remake Rupee 4": "KF Adult Ledge Near Deku Tree Path Green Rupee 4",
    "Kokiri Forest Adult Remake Rupee 5": "KF Adult Ledge Near Deku Tree Path Green Rupee 5",
    "Kokiri Forest Adult Remake Rupee 6": "KF Adult Ledge Near Deku Tree Path Green Rupee 6",
    "Kokiri Forest Adult Remake Rupee 7": "KF Adult Ledge Near Deku Tree Path Green Rupee 7",
    "Kokiri Forest Adult Remake Rupee 8": "KF Adult Ledge Near Deku Tree Path Green Rupee 8",
    "Kokiri Forest Adult Remake Rupee 9": "KF Adult Ledge Near Deku Tree Path Purple Rupee",
    "Kokiri Forest Remake Rupee 1": "KF Boulder Maze Blue Rupee",
    "Kokiri Forest Child Remake Rupee 1": "KF Child Near Fado Blue Rupee",
    "Kokiri Forest Child Remake Rupee 2": "KF Child Stream Blue Rupee 1",
    "Kokiri Forest Child Remake Rupee 3": "KF Child Stream Blue Rupee 2",
    "Kokiri Forest Child Remake Rupee 4": "KF Child Stream Blue Rupee 3",
    "Kokiri Forest Child Remake Rupee 5": "KF Child Stream Green Rupee",
    "Kokiri Forest Child Remake Rupee 6": "KF Child Shop Blue Rupee",
    "Kokiri Forest Child Remake Rupee 7": "KF Child Boulder Maze Blue Rupee",
    "Hyrule Field Adult Remake Rupee 1": "LH Adult Lakebed Water Temple Gate Blue Rupee",
    "Lake Hylia Adult Remake Rupee 1": "LH Adult Lakebed Water Temple Gate Green Rupee 1",
    "Lake Hylia Adult Remake Rupee 2": "LH Adult Lakebed Water Temple Gate Green Rupee 2",
    "Lake Hylia Adult Remake Rupee 3": "LH Adult Lakebed Water Temple Gate Green Rupee 3",
    "Lake Hylia Adult Remake Rupee 4": "LH Adult Lakebed Water Temple Gate Green Rupee 4",
    "Lake Hylia Remake Rupee 1": "HF Grotto Near Zora River Green Rupee 1",
    "Lake Hylia Remake Rupee 2": "HF Grotto Near Zora River Green Rupee 2",
    "Lake Hylia Remake Rupee 3": "HF Grotto Near Zora River Green Rupee 3",
    "Lake Hylia Child Remake Rupee 1": "HF Child Zora River Waterfall Green Rupee 1",
    "Lake Hylia Child Remake Rupee 2": "HF Child Zora River Waterfall Blue Rupee",
    "Lake Hylia Child Remake Rupee 3": "HF Child Zora River Waterfall Green Rupee 2",
    "Lake Hylia Child Remake Rupee 4": "HF Child Zora River Waterfall Green Rupee 3",
    "Lake Hylia Child Remake Rupee 5": "HF Child Zora River Waterfall Green Rupee 4",
    "Lake Hylia Child Remake Rupee 6": "HF Child Zora River Waterfall Green Rupee 5",
    "Lake Hylia Child Remake Rupee 7": "LH Child Underwater Near Rutos Letter Green Rupee 1",
    "Lake Hylia Child Remake Rupee 8": "LH Child Underwater Near Rutos Letter Green Rupee 2",
    "LH Lab Adult Remake Rupee 1": "LH Adult Scarecrow Island Red Rupee",
    "LH Lab Remake Rupee 2": "LH Lab Pool Red Rupee",
    "LH Lab Child Remake Rupee 1": "HF Child Zora River Waterfall Green Rupee 6",
    "LH Lab Child Remake Rupee 2": "HF Child Zora River Waterfall Green Rupee 7",
    "LH Lab Child Remake Rupee 3": "HF Child Zora River Waterfall Green Rupee 8",
    "LH Lab Remake Rupee 1": "LH Lab Pool Blue Rupee",
    "Death Mountain Remake Rupee 1": "DMT Storms Grotto Green Rupee 1",
    "Death Mountain Remake Rupee 2": "DMT Storms Grotto Green Rupee 2",
    "Death Mountain Remake Rupee 3": "DMT Storms Grotto Blue Rupee 1",
    "Death Mountain Remake Rupee 4": "DMT Storms Grotto Blue Rupee 2",
    "Death Mountain Remake Rupee 5": "DMT Storms Grotto Green Rupee 3",
    "DMC Central Local Remake Rupee 1": "DMC Fire Temple Entrance Green Rupee 1",
    "DMC Central Local Remake Rupee 2": "DMC Central Rock Green Rupee 1",
    "DMC Central Local Remake Rupee 3": "DMC Central Rock Green Rupee 2",
    "DMC Central Local Remake Rupee 4": "DMC Fire Temple Entrance Green Rupee 2",
    "DMC Central Local Remake Rupee 5": "DMC Central Rock Green Rupee 3",
    "DMC Central Local Remake Rupee 6": "DMC Central Rock Purple Rupee",
    "DMC Central Local Remake Rupee 7": "DMC Fire Temple Entrance Red Rupee",
    "DMC Central Local Remake Rupee 8": "DMC Central Rock Green Rupee 4",
    "DMC Central Local Remake Rupee 9": "DMC Central Rock Green Rupee 5",
    "DMC Central Local Remake Rupee 10": "DMC Central Rock Green Rupee 6",
    "Zora River Remake Rupee 1": "ZR Riverbed Below Open Grotto Green Rupee 1",
    "Zora River Remake Rupee 2": "ZR Riverbed Below Open Grotto Green Rupee 2",
    "Zora River Remake Rupee 3": "ZR Middle Waterfall Green Rupee 1",
    "Zora River Remake Rupee 4": "ZR Upper Ruins Green Rupee 1",
    "Zora River Remake Rupee 5": "ZR Upper Ruins Green Rupee 2",
    "Zora River Remake Rupee 6": "ZR Riverbank Near Bean Salesman Green Rupee 1",
    "Zora River Remake Rupee 7": "ZR Riverbed Below Heart Piece Pillar Green Rupee 1",
    "Zora River Remake Rupee 8": "ZR Upper Ruins Green Rupee 3",
    "Zora River Remake Rupee 9": "ZR Riverbed Below Heart Piece Pillar Green Rupee 2",
    "Zora River Remake Rupee 10": "ZR Riverbed Below Open Grotto Green Rupee 3",
    "Zora River Remake Rupee 11": "ZR Upper Ruins Green Rupee 4",
    "Zora River Remake Rupee 12": "ZR Riverbed Below Open Grotto Green Rupee 4",
    "Zora River Remake Rupee 13": "ZR Middle Waterfall Green Rupee 2",
    "Zora River Remake Rupee 14": "ZR Riverbed Below Heart Piece Pillar Green Rupee 3",
    "Zora River Remake Rupee 15": "ZR Riverbed Below Open Grotto Blue Rupee 1",
    "Zora River Remake Rupee 16": "ZR Riverbank Near Bean Salesman Green Rupee 2",
    "Zora River Remake Rupee 17": "ZR Riverbed Below Open Grotto Blue Rupee 2",
    "Zora River Remake Rupee 18": "ZR Upper Ruins Green Rupee 5",
    "Zora River Remake Rupee 19": "ZR Riverbed Below Open Grotto Blue Rupee 3",
    "Zora River Remake Rupee 20": "ZR Riverbed Below Open Grotto Green Rupee 5",
    "ZF Underwater Adult Remake Rupee 1": "ZF Underwater Green Rupee 1",
    "ZF Underwater Adult Remake Rupee 2": "ZF Underwater Green Rupee 2",
    "ZF Underwater Adult Remake Rupee 3": "ZF Underwater Green Rupee 3",
    "ZF Underwater Adult Remake Rupee 4": "ZF Underwater Green Rupee 4",
    "ZF Underwater Adult Remake Rupee 5": "ZF Underwater Heart Piece Ring Green Rupee 1",
    "ZF Underwater Adult Remake Rupee 6": "ZF Underwater Green Rupee 5",
    "ZF Underwater Adult Remake Rupee 7": "ZF Underwater Heart Piece Ring Green Rupee 2",
    "ZF Underwater Adult Remake Rupee 8": "ZF Underwater Heart Piece Ring Green Rupee 3",
    "ZF Underwater Adult Remake Rupee 9": "ZF Underwater Heart Piece Ring Green Rupee 4",
    "ZF Underwater Adult Remake Rupee 10": "ZF Underwater Heart Piece Ring Green Rupee 5",
    "ZF Underwater Adult Remake Rupee 11": "ZF Underwater Heart Piece Ring Green Rupee 6",
    "ZF Underwater Adult Remake Rupee 12": "ZF Underwater Green Rupee 6",
    "ZF Underwater Adult Remake Rupee 13": "ZF Underwater Heart Piece Ring Green Rupee 7",
    "ZF Underwater Adult Remake Rupee 14": "ZF Underwater Green Rupee 7",
    "ZF Underwater Adult Remake Rupee 15": "ZF Underwater Heart Piece Ring Green Rupee 8",
    "ZF Underwater Adult Remake Rupee 16": "ZF Underwater Green Rupee 8",
    "Deku Tree Before Boss Remake Heart 2": "Deku Tree Lobby Upper Ledge Recovery Heart 1",
    "Deku Tree Before Boss Remake Heart 4": "Deku Tree Lobby Upper Ledge Recovery Heart 2",
    "Deku Tree Before Boss Remake Heart 5": "Deku Tree Lobby Upper Ledge Recovery Heart 3",
    "Deku Tree Before Boss Remake Heart 1": "Deku Tree Before Boss Pool Recovery Heart 1",
    "Deku Tree Before Boss Remake Heart 3": "Deku Tree Before Boss Pool Recovery Heart 2",
    "Deku Tree Before Boss Remake Heart 6": "Deku Tree Before Boss Pool Recovery Heart 3",
    "Fire Temple Boulder Maze Upper Remake Heart 1": "Fire Temple Boulder Maze Upper Recovery Heart 1",
    "Fire Temple Boulder Maze Upper Remake Heart 2": "Fire Temple Boulder Maze Upper Recovery Heart 2"
  };
  // the hint areas those old names had where the new name's area differs (for an older seed's gossip hints)
  const OLD9_AREAS = { "LLR GS Rain Shed": "Lon Lon Ranch", "HF Open Grotto Chest": "Hyrule Field", "Hyrule Field Adult Remake Rupee 1": "Hyrule Field", "Lake Hylia Remake Rupee 1": "Lake Hylia", "Lake Hylia Remake Rupee 2": "Lake Hylia", "Lake Hylia Remake Rupee 3": "Lake Hylia", "Lake Hylia Child Remake Rupee 1": "Lake Hylia", "Lake Hylia Child Remake Rupee 2": "Lake Hylia", "Lake Hylia Child Remake Rupee 3": "Lake Hylia", "Lake Hylia Child Remake Rupee 4": "Lake Hylia", "Lake Hylia Child Remake Rupee 5": "Lake Hylia", "Lake Hylia Child Remake Rupee 6": "Lake Hylia", "LH Lab Child Remake Rupee 1": "Lake Hylia", "LH Lab Child Remake Rupee 2": "Lake Hylia", "LH Lab Child Remake Rupee 3": "Lake Hylia" };
  // 20261123.5 names shop shelves by position (shops.json slots, same order): "<shop> Item i" → "<shop> <i-th here>"
  const SHELF_NAMES = {
    "KF Shop": ["Right Side Bottom Left", "Left Side Bottom Left", "Left Side Bottom Right", "Right Side Bottom Right", "Right Side Top Left", "Left Side Top Right", "Right Side Top Right", "Left Side Top Left"],
    "Market Bazaar": ["Right Side Bottom Left", "Right Side Top Left", "Right Side Top Right", "Left Side Top Left", "Left Side Bottom Right", "Left Side Top Right", "Right Side Bottom Right", "Left Side Bottom Left"],
    "Kak Bazaar": ["Right Side Bottom Left", "Right Side Top Left", "Right Side Top Right", "Left Side Top Left", "Left Side Bottom Right", "Left Side Top Right", "Right Side Bottom Right", "Left Side Bottom Left"],
    "Market Potion Shop": ["Left Side Top Right", "Right Side Top Left", "Left Side Top Left", "Left Side Bottom Right", "Left Side Bottom Left", "Right Side Bottom Left", "Right Side Top Right", "Right Side Bottom Right"],
    "Kak Potion Shop": ["Left Side Bottom Left", "Right Side Bottom Right", "Left Side Top Left", "Left Side Top Right", "Right Side Top Left", "Right Side Bottom Left", "Right Side Top Right", "Left Side Bottom Right"],
    "Market Bombchu Shop": ["Left Side Bottom Left", "Right Side Top Left", "Left Side Top Left", "Left Side Top Right", "Right Side Bottom Left", "Left Side Bottom Right", "Right Side Top Right", "Right Side Bottom Right"],
    "GC Shop": ["Right Side Top Left", "Right Side Top Right", "Right Side Bottom Left", "Right Side Bottom Right", "Left Side Bottom Right", "Left Side Top Left", "Left Side Top Right", "Left Side Bottom Left"],
    "ZD Shop": ["Left Side Bottom Right", "Right Side Top Left", "Left Side Top Right", "Right Side Top Right", "Left Side Bottom Left", "Right Side Bottom Right", "Right Side Bottom Left", "Left Side Top Left"],
  };
  const SHOP_RENAMES = Object.fromEntries(Object.entries(SHELF_NAMES).flatMap(([sh, l]) => l.map((p, i) => [`${sh} Item ${i + 1}`, `${sh} ${p}`])));
  // 0.9.0-nightly.20261130.33 (OOTRR bf7416d "Hideout pots in the right rooms, with the right names and rules"):
  // six remake pots got their rooms' names (same save keys), and three N64 pots' objects moved one name along: the
  // object an older seed wrote "Hideout Break Room Pot 2" to is now GF Hideout Hole Pot, "Hideout 4 Torch Jail Pot 1"'s
  // is now Hideout Break Room Pot 2, and "Hideout 2 Torch Jail Pot 2"'s is now Hideout Kitchen Pot 1 (the two jail
  // pots are no longer shuffled, so a seed that has them is older).
  const NIGHTLY33 = "0.9.0-nightly.20261130.33";
  // 0.9.0-nightly.20261201.36: the Water Temple north door starts unlocked with keys kept in the temple, and own-dungeon
  // keys no longer make the Water key layout strict
  const NIGHTLY36 = "0.9.0-nightly.20261201.36";
  // 1.0.0-nightly.20261203.40: Kokiri Forest's freestanding rupees renamed (some names now mean another rupee), the
  // two Kakariko house/gate guard Skulltulas' names swapped to their real spots, and the gossip stone hints come from
  // OOTRR's new hint mix (hints/mix.rs: Way of the Hero, Foolish, jokes, spread across the stones), which the tracker
  // doesn't work out itself: a seed from .40 on gets its hints from the game's text (the Longshot mod) only
  const NIGHTLY40 = "1.0.0-nightly.20261203.40";
  const NIGHTLY43 = "1.0.0-nightly.20261204.43";
  const NIGHTLY47 = "1.0.0-nightly.20261205.47";
  // hint areas from hints/area.rs (one area per location, every spelling one name), Way of the Hero only for
  // what no route can skip (spoiler.rs pivotal), "worth a visit" from what the logic can ask for (mix.rs valuable)
  const NIGHTLY53 = "1.0.0-nightly.20261207.53";
  // any build after .56 (the Forest Temple's open first door, the Treasure Chest Game's keys): OOTRR's nightly branch
  // had those before it had a build, so this is "newer than .56" rather than a build's exact name
  const NIGHTLY57 = "1.0.0-nightly.20261208.57";
  // matched by save key: old name → new name, for seeds older than .40 (a swap and reused names, so not by presence)
  const RENAMES40 = {
    "Kak GS House Under Construction": "Kak GS Near Gate Guard",
    "Kak GS Near Gate Guard": "Kak GS House Under Construction",
    "KF Adult Ledge Near Deku Tree Path Green Rupee 1": "KF Bean Platform Green Rupee 6",
    "KF Adult Ledge Near Deku Tree Path Green Rupee 2": "KF Bean Platform Green Rupee 1",
    "KF Adult Ledge Near Deku Tree Path Green Rupee 3": "KF Bean Platform Green Rupee 4",
    "KF Adult Ledge Near Deku Tree Path Green Rupee 4": "KF Bean Platform Green Rupee 3",
    "KF Adult Ledge Near Deku Tree Path Green Rupee 5": "KF Bean Platform Green Rupee 5",
    "KF Adult Ledge Near Deku Tree Path Green Rupee 6": "KF Bean Platform Green Rupee 7",
    "KF Adult Ledge Near Deku Tree Path Green Rupee 7": "KF Bean Platform Green Rupee 8",
    "KF Adult Ledge Near Deku Tree Path Green Rupee 8": "KF Bean Platform Green Rupee 2",
    "KF Adult Ledge Near Deku Tree Path Purple Rupee": "KF Bean Platform Purple Rupee",
    "KF Boulder Maze Blue Rupee": "KF Boulder Maze Blue Rupee 1",
    "KF Child Near Fado Blue Rupee": "KF Fado's Lookout Freestanding Blue Rupee",
    "KF Child Stream Blue Rupee 1": "KF Underwater Deku Tree Access Blue Rupee",
    "KF Child Stream Blue Rupee 2": "KF Underwater Near Mido's Blue Rupee",
    "KF Child Stream Blue Rupee 3": "KF Water Platform Near Mido's Freestanding Blue Rupee",
    "KF Child Stream Green Rupee": "KF Water Platform Near Mido's Freestanding Green Rupee",
    "KF Child Shop Blue Rupee": "KF Shop Freestanding Blue Rupee",
    "KF Child Boulder Maze Blue Rupee": "KF Boulder Maze Blue Rupee 2",
  };
  // the old "KF Bean Platform Green Rupee 1-6" and "Red Rupee" had no save key and no partner in .40: their
  // placements are dropped rather than put on the rupees that took their names
  const GONE40 = ["KF Bean Platform Green Rupee 1", "KF Bean Platform Green Rupee 2", "KF Bean Platform Green Rupee 3", "KF Bean Platform Green Rupee 4", "KF Bean Platform Green Rupee 5", "KF Bean Platform Green Rupee 6", "KF Bean Platform Red Rupee"];
  function upgrade40(pl, gen) {
    if (!pl || !olderThan(gen, NIGHTLY40)) return pl;
    const out = {};
    for (const [n, it] of Object.entries(pl)) if (!GONE40.includes(n)) out[RENAMES40[n] || n] = it;
    return out;
  }
  const RENAMES33 = {
    "Hideout 1 Torch Jail Adult Remake Pot 3": "GF Hideout Hole Entrance Adult Remake Pot 1",
    "Hideout 2 Torches Jail Adult Remake Pot 1": "Hideout Kitchen Adult Remake Pot 1",
    "Hideout 4 Torches Jail Adult Remake Pot 2": "Hideout Break Room Adult Remake Pot 1",
    "Hideout Break Room Adult Remake Flying Pot 1": "GF Hideout Hole Adult Remake Flying Pot 1",
    "Hideout Break Room Adult Remake Flying Pot 2": "GF Hideout Hole Adult Remake Flying Pot 2",
    "Hideout Break Room Adult Remake Flying Pot 3": "GF Hideout Hole Adult Remake Flying Pot 3",
  };
  // after nightly .56 (pots_remake.json): the two "Lon Lon Ranch" adult crates are in the Song of Storms grotto by the
  // castle moat; the LLR child crates and Lake Hylia Child Remake Crate 1 are gone (not real spots)
  const RENAMES57 = {
    "Lon Lon Ranch Adult Remake Crate 1": "HF Storms Grotto Near Moat Adult Remake Crate 1",
    "Lon Lon Ranch Adult Remake Crate 2": "HF Storms Grotto Near Moat Adult Remake Crate 2",
  };
  // 1.0.0-nightly.65: OOTRR renamed the chest in the rocks east of the cow grotto hole (the same save key)
  const NIGHTLY65 = "1.0.0-nightly.20261211.65";
  const RENAMES65 = { "HF Rocks Near Cow Grotto Chest": "HF Paradox Chest" };
  const HIDEOUT33 = [["Hideout Break Room Pot 2", "GF Hideout Hole Pot"], ["Hideout 4 Torch Jail Pot 1", "Hideout Break Room Pot 2"], ["Hideout 2 Torch Jail Pot 2", "Hideout Kitchen Pot 1"]];
  // 1.0.0-nightly.69 ("massive overhaul for Logic") renamed about 430 checks, matched here by their save keys, and
  // renumbered some (Market Guard House Child Pot 2 is now Pot 8, and Pot 8 is Pot 38), so the map is applied all at
  // once, by the seed's generator, never chained. A classic pot whose remake twin took its name gives way to the twin
  const NIGHTLY69 = "1.0.0-nightly.20261214.69";
  const NIGHTLY71 = "1.0.0-nightly.20261215.71";
  const NIGHTLY76 = "1.0.0-nightly.20261217.76";
const NIGHTLY79 = "1.0.0-nightly.20261219.79", GIFT_LOC = "Gift from Sages";  // (triforce.rs GIFT_LOC)
  // 1.0.0-nightly.82 (hints/area.rs rooms): a boss room's checks only the settings add (grass, pots) are told by the
  // door's dungeon too (H.rooms.rooms82); older seeds tell them by their own area
  const NIGHTLY82 = "1.0.0-nightly.20261221.82";
  // 1.0.0-nightly.85: the age gates (slice/age_rules.rs) and the flying pots' souls (soul_rules.rs apply_flying)
  const NIGHTLY85 = "1.0.0-nightly.20261223.85";
// 1.0.0-nightly.79: Ageless Items (ageless.rs), in Opts::logic's order
const AGELESS = ["ageless_kokiri_sword", "ageless_master_sword", "ageless_giants_knife", "ageless_biggoron_sword", "ageless_deku_shield", "ageless_hylian_shield", "ageless_sticks", "ageless_boomerang", "ageless_hammer", "ageless_hookshot", "ageless_slingshot", "ageless_bow", "ageless_strength"];
  const RENAMES69 = {"Bottom of the Well Back Left Bombable Chest": "Bottom of the Well Back Left Fake Wall Chest", "Bottom of the Well Basement Pot 10": "Bottom of the Well Basement Beneath Keese Locked Room Pot 2", "Bottom of the Well Basement Pot 11": "Bottom of the Well Deku Baba Locked Room Pot 2", "Bottom of the Well Basement Pot 12": "Bottom of the Well Basement Near Pond Pot", "Bottom of the Well Basement Pot 4": "Bottom of the Well Center Right Underwater Pot", "Bottom of the Well Basement Pot 5": "Bottom of the Well Front Left Pot 1", "Bottom of the Well Basement Pot 6": "Bottom of the Well Basement Beneath Keese Locked Room Pot 1", "Bottom of the Well Behind Fake Walls Remake Pot 1": "Bottom of the Well Underwater Middle Left Pot", "Bottom of the Well Behind Fake Walls Remake Pot 2": "Bottom of the Well Center Skulltula Pot 1", "Bottom of the Well Behind Fake Walls Remake Pot 3": "Bottom of the Well Center Skulltula Pot 2", "Bottom of the Well Behind Fake Walls Remake Pot 4": "Bottom of the Well Underwater Near Entrance 1", "Bottom of the Well Behind Fake Walls Remake Pot 5": "Bottom of the Well Basement Exit Pot 1", "Bottom of the Well Behind Fake Walls Remake Pot 6": "Bottom of the Well Entrance Pot 1", "Bottom of the Well Behind Fake Walls Remake Pot 7": "Bottom of the Well Underwater Near Entrance 2", "Bottom of the Well Behind Fake Walls Remake Pot 8": "Bottom of the Well Front Center Underwater Pot 1", "Bottom of the Well Behind Fake Walls Remake Pot 9": "Bottom of the Well Entrance Pot 2", "Bottom of the Well Behind Locked Doors Remake Pot 1": "Bottom of the Well Like Like Room Pot 1", "Bottom of the Well Behind Locked Doors Remake Pot 2": "Bottom of the Well Deku Baba Locked Room Pot 3", "Bottom of the Well Behind Locked Doors Remake Pot 3": "Bottom of the Well Deku Baba Locked Room Pot 1", "Bottom of the Well Behind Locked Doors Remake Pot 4": "Bottom of the Well Gibdo Room Upper Left Coffin Pot", "Bottom of the Well Front Center Bombable Chest": "Bottom of the Well Front Center Crawl Underwater Chest", "Bottom of the Well Grass 1": "Bottom of the Well Basement Right of Exit Behind Boulder Grass 1", "Bottom of the Well Grass 2": "Bottom of the Well Basement Right of Exit Behind Boulder Grass 3", "Bottom of the Well Grass 3": "Bottom of the Well Basement Right of Exit Behind Boulder Grass 2", "Bottom of the Well Grass 4": "Bottom of the Well Basement Behind Boulder Near Redead Grass 1", "Bottom of the Well Grass 5": "Bottom of the Well Basement Behind Boulder Near Redead Grass 2", "Bottom of the Well Grass 6": "Bottom of the Well Basement Behind Boulder Near Redead Grass 3", "Bottom of the Well Grass 7": "Bottom of the Well Basement Behind Boulder Near Redead Grass 4", "Bottom of the Well Grass 8": "Bottom of the Well Basement Behind Boulder Near Redead Grass 5", "Bottom of the Well Grass 9": "Bottom of the Well Basement Behind Boulder Near Redead Grass 6", "Bottom of the Well Invisible Chest": "Bottom of the Well Invisible High Chest", "Bottom of the Well Main Area Remake Pot 1": "Bottom of the Well Basement Beneath Fire Keese Room Pot 1", "Bottom of the Well Main Area Remake Pot 2": "Bottom of the Well Basement Beneath Fire Keese Room Pot 2", "Bottom of the Well Main Area Remake Pot 3": "Bottom of the Well Deadhand Area Second Floor Pot 1", "Bottom of the Well Main Area Remake Pot 4": "Bottom of the Well Deadhand Area Second Floor Pot 2", "Bottom of the Well Main Area Remake Pot 5": "Bottom of the Well Gibdo Room Lower Right Coffin Pot", "Bottom of the Well Main Area Remake Pot 6": "Bottom of the Well Deadhand Area Second Floor Pot 3", "Bottom of the Well Near Entrance Pot 1": "Bottom of the Well Underwater Near Entrance 3", "Bottom of the Well Near Entrance Pot 2": "Bottom of the Well Underwater Near Entrance 4", "Bottom of the Well Underwater Left Chest": "Bottom of the Well Invisible Gap Chest", "DMC Adult Rock 1": "DMC Upper Grotto Adult Rock 1", "DMC Adult Rock 10": "DMC Upper Near Climbable Wall Adult Rock 1", "DMC Adult Rock 11": "DMC Fire Temple Entrance Adult Rock 2", "DMC Adult Rock 12": "DMC Upper Near Climbable Wall Adult Rock 2", "DMC Adult Rock 13": "DMC Fire Temple Entrance Adult Rock 3", "DMC Adult Rock 14": "DMC Fire Temple Entrance Adult Rock 1", "DMC Adult Rock 15": "DMC Upper Near Thin Bridge Adult Rock", "DMC Adult Rock 16": "DMC Upper Near Gossip Stone Adult Rock 1", "DMC Adult Rock 17": "DMC Upper Near Gossip Stone Adult Rock 2", "DMC Adult Rock 2": "DMC Upper Grotto Adult Rock 2", "DMC Adult Rock 3": "DMC Upper Grotto Adult Rock 3", "DMC Adult Rock 4": "DMC Upper Grotto Adult Rock 4", "DMC Adult Rock 5": "DMC Upper Grotto Adult Rock 5", "DMC Adult Rock 6": "DMC Outside Upper Grotto Adult Rock 1", "DMC Adult Rock 7": "DMC Upper Near Boulder Adult Rock", "DMC Adult Rock 8": "DMC Outside Upper Grotto Adult Rock 2", "DMC Adult Rock 9": "DMC Near Outside Upper Grotto Adult Rock", "DMC Central Rock Green Rupee 1": "DMC Pierre Platform Green Rupee 4", "DMC Central Rock Green Rupee 2": "DMC Pierre Platform Green Rupee 5", "DMC Central Rock Green Rupee 3": "DMC Pierre Platform Green Rupee 6", "DMC Central Rock Green Rupee 4": "DMC Pierre Platform Green Rupee 3", "DMC Central Rock Green Rupee 5": "DMC Pierre Platform Green Rupee 2", "DMC Central Rock Green Rupee 6": "DMC Pierre Platform Green Rupee 1", "DMC Central Rock Purple Rupee": "DMC Pierre Platform Purple Rupee", "DMC Child Rock 1": "DMC Upper Grotto Rock 1", "DMC Child Rock 10": "DMC Upper Near Climbable Wall Rock 1", "DMC Child Rock 12": "DMC Upper Near Climbable Wall Rock 2", "DMC Child Rock 15": "DMC Upper Near Thin Bridge Rock", "DMC Child Rock 16": "DMC Upper Near Gossip Stone Rock 1", "DMC Child Rock 17": "DMC Upper Near Gossip Stone Rock 2", "DMC Child Rock 2": "DMC Upper Grotto Rock 2", "DMC Child Rock 3": "DMC Upper Grotto Rock 3", "DMC Child Rock 4": "DMC Upper Grotto Rock 4", "DMC Child Rock 5": "DMC Upper Grotto Rock 5", "DMC Child Rock 6": "DMC Outside Upper Grotto Rock 1", "DMC Child Rock 7": "DMC Upper Near Boulder Rock", "DMC Child Rock 8": "DMC Outside Upper Grotto Rock 2", "DMC Child Rock 9": "DMC Near Outside Upper Grotto Rock", "DMC Fire Temple Entrance Green Rupee 1": "DMC Below Fire Temple Entrance Green Rupee 1", "DMC Fire Temple Entrance Green Rupee 2": "DMC Below Fire Temple Entrance Green Rupee 2", "DMC Fire Temple Entrance Red Rupee": "DMC Below Fire Temple Entrance Red Rupee", "DMC GS Crate": "DMC GS in Crate", "DMC Upper Local Child Remake Crate 1": "DMC Upper Child Crate", "DMC Upper Local Child Remake Crate 2": "DMC Upper Child GS Crate", "DMT Adult Grass 1": "DMT Cow Grotto Grass (Adult)", "DMT Adult Rock 1": "DMT Outside DC Adult Rock", "DMT Adult Rock 2": "DMT Above DC Adult Rock", "DMT Adult Rock 3": "DMT Start of Falling Rocks Path Adult Rock", "DMT Adult Rock 6": "DMT Near Cliff Adult Rock 1", "DMT Adult Rock 7": "DMT Near Cliff Adult Rock 2", "DMT Child Grass 1": "DMT Cow Grotto Grass", "DMT Child Rock 1": "DMT Outside DC Rock", "DMT Child Rock 3": "DMT Start of Falling Rocks Path Rock", "DMT Child Rock 4": "DMT Outside GF Rock 1", "DMT Child Rock 5": "DMT Outside GF Rock 2", "DMT Child Rock 6": "DMT Near Cliff Rock 1", "DMT Child Rock 7": "DMT Near Cliff Rock 2", "Deku Tree Compass Room Side Chest": "Deku Tree Compass Room Crawl Spot High Chest", "Deku Tree Grass 1": "Deku Tree Basement Back Room Grass 1", "Deku Tree Grass 10": "Deku Tree Slingshot Room Pit Grass 1", "Deku Tree Grass 11": "Deku Tree Slingshot Room Pit Grass 2", "Deku Tree Grass 12": "Deku Tree Basement Scrub Room Grass 1", "Deku Tree Grass 13": "Deku Tree Basement Scrub Room Grass 2", "Deku Tree Grass 14": "Deku Tree Basement Grass 1", "Deku Tree Grass 15": "Deku Tree Basement Grass 2", "Deku Tree Grass 16": "Deku Tree Lobby Grass 1", "Deku Tree Grass 17": "Deku Tree Lobby Grass 2", "Deku Tree Grass 18": "Deku Tree Lobby Grass 3", "Deku Tree Grass 2": "Deku Tree Basement Back Room Grass 2", "Deku Tree Grass 3": "Deku Tree Behind Compass Chest Grass 1", "Deku Tree Grass 4": "Deku Tree Behind Compass Chest Grass 2", "Deku Tree Grass 5": "Deku Tree Push Block Skulltula Room Grass", "Deku Tree Grass 6": "Deku Tree Slingshot Room Pit Grass 3", "Deku Tree Grass 7": "Deku Tree Before Boss Grass 1", "Deku Tree Grass 8": "Deku Tree Before Boss Grass 2", "Deku Tree Grass 9": "Deku Tree Before Boss Grass 3", "Deku Tree Lobby Upper Ledge Recovery Heart 1": "Deku Tree Lobby Third Floor Skulltula Recovery Heart 3", "Deku Tree Lobby Upper Ledge Recovery Heart 2": "Deku Tree Lobby Third Floor Skulltula Recovery Heart 2", "Deku Tree Lobby Upper Ledge Recovery Heart 3": "Deku Tree Lobby Third Floor Skulltula Recovery Heart 1", "Dodongos Cavern Before Boss Remake Pot 1": "Dodongos Cavern Lower Lizalfos Cave Pot 2", "Dodongos Cavern Before Boss Remake Pot 2": "Dodongos Cavern 2 Eye Switches Fire Room Pot 1", "Dodongos Cavern Before Boss Remake Pot 3": "Dodongos Cavern Lower Lizalfos Cave Pot 3", "Dodongos Cavern Before Boss Remake Pot 4": "Dodongos Cavern Torch Room Pot 3", "Dodongos Cavern Before Upper Lizalfos Remake Pot 1": "Dodongos Cavern 1 Eye Switch Fire Room Pot 1", "Dodongos Cavern Climb Remake Pot 1": "Dodongos Cavern Blade Room Behind Pushable Block Pot", "Dodongos Cavern Climb Remake Pot 2": "Dodongos Cavern Staircase Pot 4", "Dodongos Cavern Climb Remake Pot 3": "Dodongos Cavern Before Boss Upper Pot 1", "Dodongos Cavern Double Eye Switch Room Pot 2": "Dodongos Cavern 2 Eye Switches Fire Room Pot 2", "Dodongos Cavern GS Alcove Above Stairs": "Dodongos Cavern GS Before Bridge Bombable Wall", "Dodongos Cavern GS Back Room": "Dodongos Cavern GS Back Room Before Boss", "Dodongos Cavern GS Side Room Near Lower Lizalfos": "Dodongos Cavern GS Bombable Wall Baby Dodongos Room", "Dodongos Cavern GS Vines Above Stairs": "Dodongos Cavern GS Climbable Wall Above Staircase", "Dodongos Cavern Last Block Pot 4": "Dodongos Cavern Lower Lizalfos Cave Pot 1", "Dodongos Cavern Lower Right Side Remake Pot 1": "Dodongos Cavern 1 Eye Switch Fire Room Pot 2", "Dodongos Cavern Mouth Remake Pot 1": "Dodongos Cavern Before Boss Upper Pot 3", "Dodongos Cavern Right Side Pot 1": "Dodongos Cavern Blade Room Pot 3", "Dodongos Cavern Right Side Pot 3": "Dodongos Cavern Baby Dodongos Room Pot 1", "Dodongos Cavern Right Side Pot 4": "Dodongos Cavern 1 Eye Switch Fire Room Left Side Pot", "Dodongos Cavern Right Side Pot 5": "Dodongos Cavern Before Lower Lizalfos Pot 1", "Dodongos Cavern Right Side Pot 6": "Dodongos Cavern Before Lower Lizalfos Pot 2", "Dodongos Cavern Single Eye Switch Room Pot 2": "Dodongos Cavern Baby Dodongos Room Pot 2", "Dodongos Cavern Upper Lizalfos Remake Pot 1": "Dodongos Cavern Upper Lizalfos Pot 1", "Dodongos Cavern Upper Lizalfos Remake Pot 2": "Dodongos Cavern Upper Lizalfos Pot 2", "Fire Temple Big Lava Room Lower Open Door Chest": "Fire Temple Big Lava Room Lower Left Jail Chest", "Fire Temple Boulder Maze Lower Chest": "Fire Temple Boulder Maze Lower Right Jail Chest", "Fire Temple Boulder Maze Shortcut Chest": "Fire Temple Boulder Maze Shortcut Jail Chest", "Fire Temple Boulder Maze Side Room Chest": "Fire Temple Boulder Maze Lower Left Jail Chest", "Fire Temple Compass Chest": "Fire Temple Fire and Boulder Maze Outside Jail Chest", "Fire Temple GS Boss Key Loop": "Fire Temple GS Behind Hammer Boulder Before Flare Dancer BK Chest", "Fire Temple GS Boulder Maze": "Fire Temple GS Boulder Maze Bombable Wall", "Fire Temple GS Scarecrow Climb": "Fire Temple GS Scarecrow Top Climbable Wall", "Fire Temple GS Scarecrow Top": "Fire Temple GS Scarecrow Top Over Lava Pit", "Fire Temple GS Song of Time Room": "Fire Temple GS Song of Time Block Room", "Fire Temple Highest Goron Chest": "Fire Temple Highest Jail Chest", "Fire Temple Map Chest": "Fire Temple Eye Switch Door Chest", "Fire Temple Near Boss Chest": "Fire Temple Near Boss Jail Chest", "Forest Temple Block Push Room Remake Pot 1": "Forest Temple Block Push Room Left Pot 1", "Forest Temple Block Push Room Remake Pot 2": "Forest Temple Block Push Room Left Pot 2", "Forest Temple Block Push Room Remake Pot 3": "Forest Temple Block Push Room Left Pot 3", "Forest Temple Central Area Remake Pot 1": "Forest Temple First Stalfos Room Pot 1", "Forest Temple Central Area Remake Pot 2": "Forest Temple First Stalfos Room Pot 2", "Forest Temple Frozen Eye Switch Room Remake Pot 1": "Forest Temple Frozen Eye Switch Room Pot 1", "Forest Temple GS First Room": "Forest Temple GS Vine Tree", "Forest Temple GS Level Island Courtyard": "Forest Temple GS East Courtyard Upper Wall", "Forest Temple GS Raised Island Courtyard": "Forest Temple GS Scarecrow Ledge", "Forest Temple Outdoors High Balconies Remake Pot 1": "Forest Temple Outdoors Well Pot 1", "Forest Temple Outdoors High Balconies Remake Pot 2": "Forest Temple Outdoors Well Pot 2", "GC Darunia Pot 1": "GC Darunia's Room Pot 1", "GC Darunia Pot 2": "GC Near Bed Pot 1", "GC Darunia Pot 3": "GC Near Bed Pot 2", "GC GS Boulder Maze": "GC GS Boulder Maze in Crate", "GC Lower Staircase Pot 1": "GC Lower Near Boulder Maze Pot 1", "GC Lower Staircase Pot 2": "GC Near Bed Pot (Adult)", "GC Medigoron Pot": "GC Lower Near Boulder Maze Pot 2", "GC Upper Staircase Pot 1": "GC Darunia's Room Pot 2", "GC Upper Staircase Pot 2": "GC Darunia's Room Pot 3", "GC Upper Staircase Pot 3": "GC Medigoron Pot", "GF Chest": "GF Top Chest", "GV Ledge Chest Near Octorok Grotto": "GV Ledge Chest", "Graveyard Dampe Race High Rupee Chest": "Graveyard Dampe Race High Rupee Chest (Unshuffled)", "Graveyard Dampe Race Low Rupee Chest": "Graveyard Dampe Race Low Rupee Chest (Unshuffled)", "Graveyard Dampe Race Rupee 1": "Graveyard Dampe Seventh Race Rupee", "Graveyard Dampe Race Rupee 2": "Graveyard Dampe Eighth Race Rupee", "Graveyard Dampe Race Rupee 3": "Graveyard Dampe Second Race Rupee", "Graveyard Dampe Race Rupee 4": "Graveyard Dampe Sixth Race Rupee", "Graveyard Dampe Race Rupee 5": "Graveyard Dampe First Race Rupee", "Graveyard Dampe Race Rupee 6": "Graveyard Dampe Third Race Rupee", "Graveyard Dampe Race Rupee 7": "Graveyard Dampe Fourth Race Rupee", "Graveyard Dampe Race Rupee 8": "Graveyard Dampe Fifth Race Rupee", "Graveyard GS Wall": "Graveyard GS Behind Dampe's House", "Graveyard Shield Grave Chest": "Graveyard Redead Grave Chest", "HC GS Tree": "HC GS Garden Tree", "HC Storms Grotto Pot 3": "HC Entrance Gate Tower Pot 1", "HC Storms Grotto Pot 4": "HC Entrance Gate Tower Pot 2", "HC Storms Grotto Remake Pot 1": "HC Courtyard Entrance Pot 1", "HC Storms Grotto Remake Pot 2": "HC Courtyard Entrance Pot 2", "HF Adult Grass 1": "HF South West Crater Adult Grass", "HF Adult Grass 10": "HF South Scrub Area Crater Adult Grass", "HF Adult Grass 11": "HF West of Market Crater Adult Grass", "HF Adult Grass 12": "HF Wetlands Crater Adult Grass", "HF Adult Grass 13": "HF Wetlands Outside Grotto Adult Grass 1", "HF Adult Grass 14": "HF Wetlands Outside Grotto Adult Grass 2", "HF Adult Grass 15": "HF Wetlands Outside Grotto Crater Adult Grass", "HF Adult Grass 16": "HF Wetlands Outside Grotto Adult Grass 3", "HF Adult Grass 17": "HF Wetlands Outside Grotto Adult Grass 4", "HF Adult Grass 18": "HF Wetlands Outside Grotto Adult Grass 5", "HF Adult Grass 2": "LH South Small Island Adult Grass 1", "HF Adult Grass 3": "LH South Small Island Adult Grass 2", "HF Adult Grass 4": "LH South Small Island Adult Grass 3", "HF Adult Grass 5": "LH Scarecrow Island Adult Grass 1", "HF Adult Grass 6": "LH Scarecrow Island Adult Grass 2", "HF Adult Grass 7": "LH Scarecrow Island Adult Grass 3", "HF Adult Grass 8": "LH Scarecrow Island Adult Grass 4", "HF Adult Grass 9": "LH Tree Adult Grass", "HF Adult Rock 1": "HF Outside Cow Grotto Adult Rock 1", "HF Adult Rock 2": "HF Outside Cow Grotto Adult Rock 2", "HF Adult Rock 3": "HF Outside Cow Grotto Adult Rock 3", "HF Adult Rock 4": "HF Outside Cow Grotto Adult Rock 4", "HF Adult Rock 5": "HF Below South Escarpment Adult Rock 1", "HF Adult Rock 6": "HF Below South Escarpment Adult Rock 2", "HF Child Grass 13": "HF Wetlands Outside Grotto Grass 1", "HF Child Grass 14": "HF Wetlands Outside Grotto Grass 2", "HF Child Grass 16": "HF Wetlands Outside Grotto Grass 3", "HF Child Grass 17": "HF Wetlands Outside Grotto Grass 4", "HF Child Grass 18": "HF Wetlands Outside Grotto Grass 5", "HF Child Grass 19": "HF Lone Tree South of Market 1", "HF Child Grass 2": "LH South Small Island Grass 1", "HF Child Grass 20": "HF Lone Tree South of Market 2", "HF Child Grass 3": "LH South Small Island Grass 2", "HF Child Grass 4": "LH South Small Island Grass 3", "HF Child Grass 9": "LH Tree Grass", "HF Child Rock 1": "HF Outside Cow Grotto Rock 1", "HF Child Rock 2": "HF Outside Cow Grotto Rock 2", "HF Child Rock 3": "HF Outside Cow Grotto Rock 3", "HF Child Rock 4": "HF Outside Cow Grotto Rock 4", "HF Child Rock 5": "HF Below South Escarpment Rock 1", "HF Child Rock 6": "HF Below South Escarpment Rock 2", "HF Child Rock 7": "HF Outside Kak Rock 1", "HF Child Rock 8": "HF Outside Kak Rock 2", "HF Child Rock 9": "HF Outside Kak Rock 3", "HF Cow Grotto Adult Remake Crate 1": "HF Wetlands Grotto Adult Crate", "HF Deku Scrub Grotto": "HF Paradox Deku Scrub Grotto", "HF GS Grotto South of LLR Tower": "HF GS South Scrub Area Grotto", "HF GS South Gossip Stone Grotto Crate": "HF Paradox GS", "HF Storms Grotto Near Moat Adult Remake Crate 1": "HF Tektike Grotto Underwater Crate 2", "HF Storms Grotto Near Moat Adult Remake Crate 2": "HF Tektike Grotto Underwater Crate 1", "Hyrule Field Adult Remake Crate 1": "HF West of Castle Poe Camp Crate", "Jabu Jabus Belly GS Lobby Basement Upper": "Jabu Jabus Belly GS Before Octorok Room", "Jabu Jabus Belly GS Near Boss": "Jabu Jabus Belly GS Before Boss Climbable Wall", "KF Adult Grass 1": "KF Mido's House Back Yard Ledge Grass (Adult) 1", "KF Adult Grass 2": "KF Mido's House Back Yard Ledge Grass (Adult) 2", "KF Adult Grass 3": "KF Mido's House Back Yard Ledge Grass (Adult) 3", "KF Adult Grass 4": "KF Behind Shop Grass (Adult) 1", "KF Adult Grass 5": "KF Saria's Front Grass (Adult) 1", "KF Adult Grass 6": "KF Behind Shop Grass (Adult) 2", "KF Adult Grass 7": "KF Saria's Front Grass (Adult) 2", "KF Adult Grass 8": "KF Saria's Front Grass (Adult) 3", "KF Adult Rock 1": "KF Beside Mido's House Rock (Adult) 1", "KF Adult Rock 13": "KF Beside Mido's House Rock (Adult) 3", "KF Adult Rock 16": "KF Beside Mido's House Rock (Adult) 2", "KF Adult Rock 18": "KF Behind Saria's House Ledge Rock (Adult) 1", "KF Adult Rock 19": "KF Behind Saria's House Ledge Rock (Adult) 2", "KF Adult Rock 2": "KF Behind Saria's House Ledge Rock (Adult) 3", "KF Adult Rock 3": "KF Behind Saria's House Ledge Rock (Adult) 4", "KF Adult Rock 4": "KF Beside Mido's House Rock (Adult) 4", "KF Adult Rock 6": "KF Outside Mido's House Rock 3", "KF Adult Rock 9": "KF Outside Mido's House Rock 4", "KF Child Rock 1": "KF Beside Mido's House Rock 2", "KF Child Rock 10": "KF Outside Mido's House Ring Rock 4", "KF Child Rock 12": "KF Outside Mido's House Ring Rock 6", "KF Child Rock 14": "KF Outside Mido's House Ring Rock 7", "KF Child Rock 15": "KF Outside Mido's House Ring Rock 8", "KF Child Rock 17": "KF Outside Mido's House Ring Rock 9", "KF Child Rock 18": "KF Behind Saria's House Ledge Rock 1", "KF Child Rock 19": "KF Behind Saria's House Ledge Rock 2", "KF Child Rock 2": "KF Near Know it All House Rock 1", "KF Child Rock 3": "KF Near Know it All House Rock 2", "KF Child Rock 4": "KF Beside Mido's House Rock 1", "KF Child Rock 5": "KF Outside Mido's House Ring Rock 1", "KF Child Rock 7": "KF Outside Mido's House Ring Rock 2", "KF Child Rock 8": "KF Outside Mido's House Ring Rock 3", "KF House of Twins Pot 1": "KF Outside House of Twins Pot 1", "KF House of Twins Pot 2": "KF Outside House of Twins Pot 2", "KF Know it All House Pot 1": "KF Outside Know it All House Pot 2", "KF Know it All House Pot 2": "KF Outside Know it All House Pot 1", "KF West Ledge Chest": "LW Bridge Bean Chest Above Scrub", "Kak Adult Grass 1": "Kak Outside Impa's House Adult Grass 1", "Kak Child Grass 1": "Kak Outside Impa's House Child Grass 1", "Kak Hole Beehive 1": "Kak Bombable Grotto Beehive 1", "Kak Hole Beehive 2": "Kak Bombable Grotto Beehive 2", "Kak Hole Beehive 3": "Kak Bombable Grotto Beehive 3", "Kak Hole Beehive 4": "Kak Bombable Grotto Beehive 4", "Kak Hole Beehive 5": "Kak Bombable Grotto Beehive 5", "Kak Hole Beehive 6": "Kak Bombable Grotto Beehive 6", "Kak Hole Beehive 7": "Kak Bombable Grotto Beehive 7", "Kak Near Odd Medicine Building Pot 1": "Kak Outside Granny Shop Pot 1", "Kak Near Odd Medicine Building Pot 1 @ Kak Backyard": "Kak Outside Granny Shop Pot 1 @ Kak Backyard", "Kak Near Odd Medicine Building Pot 2": "Kak Outside Granny Shop Pot 2", "Kak Near Odd Medicine Building Pot 2 @ Kak Backyard": "Kak Outside Granny Shop Pot 2 @ Kak Backyard", "King Dodongo Boss Room Remake Pot 1": "King Dodongo Before Boss Lower Pot", "LH Child Underwater Near Rutos Letter Green Rupee 1": "LH Child Underwater Near Ruto's Letter Green Rupee 1", "LH Child Underwater Near Rutos Letter Green Rupee 2": "LH Child Underwater Near Ruto's Letter Green Rupee 2", "LH GS Small Island": "LH GS Crawl Spot", "LH Lab Adult Remake Crate 1": "LH Lab Adult Underwater Crate", "LH Underwater Item": "LH Ruto's Letter", "LLR Child Crate": "HF West of Castle Crate", "LLR Front Pot 3": "LH Poe Camp Pot 3", "LLR Front Pot 4": "LLR Scrub Grotto Pot 4", "LLR GS Tower": "LLR Tower Vines GS", "LLR GS Tree": "LLR Tree GS", "LLR Rain Shed Pot 1": "LLR Scrub Grotto Pot 1", "LLR Rain Shed Pot 2": "LLR Scrub Grotto Pot 2", "LLR Rain Shed Pot 3": "LLR Scrub Grotto Pot 3", "LLR Talons House Pot 1": "HF Cow Grotto Pot 1", "LLR Talons House Pot 2": "LH Poe Camp Pot 1", "LLR Talons House Pot 3": "LH Poe Camp Pot 2", "Market Dog Lady House Crate": "Market Guard House GS Crate", "Market Guard House Adult Pot 10": "Market Guard House Adult Pot 1", "Market Guard House Adult Pot 8": "Market Back Alley Pot 1", "Market Guard House Adult Pot 9": "Market Guard House Adult Pot 2", "Market Guard House Adult Remake Pot 1": "Market Guard House Adult Pot 3", "Market Guard House Child Crate 4": "Market Guard House Child Crate 1", "Market Guard House Child Pot 10": "Market Back Alley Pot 2", "Market Guard House Child Pot 11": "Market Guard House Child Pot 2", "Market Guard House Child Pot 12": "Market Terrace Above Chu Gallery Pot 1", "Market Guard House Child Pot 13": "Market Terrace Above Chu Gallery Pot 2", "Market Guard House Child Pot 14": "Market Guard House Child Pot 3", "Market Guard House Child Pot 15": "Market Terrace Above Chu Gallery Pot 3", "Market Guard House Child Pot 16": "Market Guard House Child Pot 4", "Market Guard House Child Pot 17": "Market Guard House Child Pot 5", "Market Guard House Child Pot 18": "Market Guard House Child Pot 6", "Market Guard House Child Pot 19": "Market Guard House Child Pot 7", "Market Guard House Child Pot 2": "Market Guard House Child Pot 8", "Market Guard House Child Pot 20": "Market Guard House Child Pot 9", "Market Guard House Child Pot 21": "Market Guard House Child Pot 10", "Market Guard House Child Pot 22": "Market Guard House Child Pot 11", "Market Guard House Child Pot 23": "Market Guard House Child Pot 12", "Market Guard House Child Pot 24": "Market Guard House Child Pot 13", "Market Guard House Child Pot 25": "Market Guard House Child Pot 14", "Market Guard House Child Pot 26": "Market Guard House Child Pot 15", "Market Guard House Child Pot 27": "Market Guard House Child Pot 16", "Market Guard House Child Pot 28": "Market Guard House Child Pot 17", "Market Guard House Child Pot 29": "Market Guard House Child Pot 18", "Market Guard House Child Pot 3": "Market Guard House Child Pot 19", "Market Guard House Child Pot 30": "Market Guard House Child Pot 20", "Market Guard House Child Pot 31": "Market Guard House Child Pot 21", "Market Guard House Child Pot 32": "Market Guard House Child Pot 22", "Market Guard House Child Pot 33": "Market Guard House Child Pot 23", "Market Guard House Child Pot 34": "Market Guard House Child Pot 24", "Market Guard House Child Pot 35": "Market Guard House Child Pot 25", "Market Guard House Child Pot 36": "Market Guard House Child Pot 26", "Market Guard House Child Pot 37": "Market Guard House Child Pot 27", "Market Guard House Child Pot 38": "Market Guard House Child Pot 28", "Market Guard House Child Pot 39": "Market Guard House Child Pot 29", "Market Guard House Child Pot 4": "Market Guard House Child Pot 30", "Market Guard House Child Pot 40": "Market Guard House Child Pot 31", "Market Guard House Child Pot 41": "Market Guard House Child Pot 32", "Market Guard House Child Pot 42": "Market Guard House Child Pot 33", "Market Guard House Child Pot 43": "Market Guard House Child Pot 34", "Market Guard House Child Pot 44": "Market Guard House Child Pot 35", "Market Guard House Child Pot 5": "Market Back Alley Pot 3", "Market Guard House Child Pot 6": "Market Guard House Child Pot 36", "Market Guard House Child Pot 7": "Market Guard House Child Pot 37", "Market Guard House Child Pot 8": "Market Guard House Child Pot 38", "Market Guard House Child Pot 9": "Market Guard House Child Pot 39", "Market Guard House Child Remake Crate 1": "Market Guard House Child Crate 2", "Market Guard House Child Remake Crate 2": "Market Guard House Child Crate 3", "Market Guard House Child Remake Crate 3": "Market Guard House Child Crate 4", "Market Guard House Child Remake Pot 1": "Market Guard House Child Pot 43", "Market Guard House Child Remake Pot 2": "Market Guard House Child Pot 44", "Market Guard House Child Remake Pot 3": "Market Guard House Child Pot 45", "Market Man in Green House Pot 1": "Market Guard House Child Pot 40", "Market Man in Green House Pot 2": "Market Guard House Child Pot 41", "Market Man in Green House Pot 3": "Market Guard House Child Pot 42", "SFM Adult Grass 1": "SFM Maze Grass (Adult) 1", "SFM Adult Grass 2": "SFM Maze Grass (Adult) 2", "SFM Adult Grass 3": "SFM Outside Maze Grass (Adult) 1", "SFM Adult Grass 4": "SFM Outside Maze Grass (Adult) 2", "SFM Adult Grass 5": "SFM Outside Maze Grass (Adult) 3", "SFM Adult Grass 6": "SFM Maze Grass (Adult) 3", "SFM Adult Grass 7": "SFM Maze Grass (Adult) 4", "SFM Child Grass 1": "SFM Maze Grass 1", "SFM Child Grass 2": "SFM Maze Grass 2", "SFM Child Grass 3": "SFM Outside Maze Grass 1", "SFM Child Grass 4": "SFM Outside Maze Grass 2", "SFM Child Grass 5": "SFM Outside Maze Grass 3", "SFM Child Grass 6": "SFM Maze Grass 3", "SFM Child Grass 7": "SFM Maze Grass 4", "ZD Pot 1": "ZD (Complete Water Temple) Near Diving Minigame Adult Pot 1", "ZD Pot 2": "ZD (Complete Water Temple) Near Diving Minigame Adult Pot 2", "ZD Pot 3": "ZD (Complete Water Temple) Near Diving Minigame Adult Pot 3", "ZD Pot 4": "ZD Near Diving Minigame Pot 1", "ZD Pot 5": "ZD Near Diving Minigame Pot 2", "ZF GS Above the Log": "ZF GS Upper Wall Right of Jabu Jabu", "ZR Adult Grass 1": "ZR Near Freestanding Ledge Adult Grass", "ZR Adult Rock 1": "ZR Outside Storms Grotto Adult Rock 1", "ZR Adult Rock 2": "ZR Outside Storms Grotto Adult Rock 2", "ZR Adult Rock 3": "ZR Outside Storms Grotto Adult Rock 3", "ZR Adult Rock 4": "ZR Outside Storms Grotto Adult Rock 4", "ZR Adult Rock 5": "ZR Outside Fairy Fountain Adult Rock 1", "ZR Adult Rock 6": "ZR Outside Fairy Fountain Adult Rock 2", "ZR Adult Rock 7": "ZR Outside Fairy Fountain Adult Rock 3", "ZR Adult Rock 8": "ZR Outside Fairy Fountain Adult Rock 4", "ZR Child Grass 1": "ZR Near Freestanding Ledge Grass", "ZR Child Rock 1": "ZR Outside Storms Grotto Rock 1", "ZR Child Rock 2": "ZR Outside Storms Grotto Rock 2", "ZR Child Rock 3": "ZR Outside Storms Grotto Rock 3", "ZR Child Rock 4": "ZR Outside Storms Grotto Rock 4", "ZR Child Rock 5": "ZR Outside Fairy Fountain Rock 1", "ZR Child Rock 6": "ZR Outside Fairy Fountain Rock 2", "ZR Child Rock 7": "ZR Outside Fairy Fountain Rock 3", "ZR Child Rock 8": "ZR Outside Fairy Fountain Rock 4", "ZR GS Above Bridge": "ZR GS Above Bridge Near Domain", "ZR GS Ladder": "ZR GS Vine Wall", "ZR Riverbank Near Bean Salesman Green Rupee 1": "ZR Riverbed Below Bridge Green Rupee 1", "ZR Riverbank Near Bean Salesman Green Rupee 2": "ZR Riverbed Below Bridge Green Rupee 2", "ZR Riverbed Below Heart Piece Pillar Green Rupee 1": "ZR Riverbed Below Heart Piece Pillar Green Rupee 2", "ZR Riverbed Below Heart Piece Pillar Green Rupee 2": "ZR Riverbed Below Heart Piece Pillar Green Rupee 3", "ZR Riverbed Below Heart Piece Pillar Green Rupee 3": "ZR Riverbed Below Heart Piece Pillar Green Rupee 1", "ZR Riverbed Below Open Grotto Blue Rupee 2": "ZR Riverbed Below Open Grotto Blue Rupee 3", "ZR Riverbed Below Open Grotto Blue Rupee 3": "ZR Riverbed Below Open Grotto Blue Rupee 2", "ZR Riverbed Below Open Grotto Green Rupee 1": "ZR Riverbed Below Open Grotto Green Rupee 4", "ZR Riverbed Below Open Grotto Green Rupee 2": "ZR Riverbed Below Open Grotto Green Rupee 5", "ZR Riverbed Below Open Grotto Green Rupee 3": "ZR Riverbed Below Open Grotto Green Rupee 2", "ZR Riverbed Below Open Grotto Green Rupee 4": "ZR Riverbed Below Open Grotto Green Rupee 1", "ZR Riverbed Below Open Grotto Green Rupee 5": "ZR Riverbed Below Open Grotto Green Rupee 3", "ZR Upper Ruins Green Rupee 1": "ZR Upper Ruins Rapid Green Rupee 3", "ZR Upper Ruins Green Rupee 2": "ZR Upper Ruins Rapid Green Rupee 2", "ZR Upper Ruins Green Rupee 3": "ZR Upper Ruins Rapid Green Rupee 1", "ZR Upper Ruins Green Rupee 4": "ZR Upper Ruins Rapid Left Side Green Rupee", "ZR Upper Ruins Green Rupee 5": "ZR Upper Ruins Rapid Right Side Green Rupee"};
  // and the spots .69 dropped (no save key of theirs is used any more)
  const GONE69 = ["KF Child Grass 1", "KF Child Grass 2", "KF Child Grass 3", "KF Child Grass 4", "KF Child Grass 5", "KF Child Grass 6", "KF Child Grass 7",
    "KF Child Grass 8", "Hideout Kitchen Adult Remake Pot 1", "DMC Lower Nearby Adult Remake Pot 1"];
  function upgrade69(pl, gen) {
    if (!pl || !olderThan(gen, NIGHTLY69)) return pl;
    const out = {};
    for (const [n, it] of Object.entries(pl)) if (!RENAMES69[n] && !GONE69.includes(n)) out[n] = it;
    for (const [n, it] of Object.entries(pl)) if (RENAMES69[n]) out[RENAMES69[n]] = it;
    return out;
  }
  // 1.0.0-nightly.71 renamed 226 checks by their save key, some onto names an older check had (ZF Hidden Cave Pot 2 → 1,
  // 3 → 2), so these too go all at once, a single time (v71)
  const RENAMES71 = {"Adult Spirit Temple Climb Remake Pot 1": "Spirit Temple Outside Boss Door Pot 1", "Adult Spirit Temple Climb Remake Pot 2": "Spirit Temple Outside Boss Door Pot 2", "Adult Spirit Temple Climb Remake Pot 3": "Spirit Temple Big Statue Room Child Side Lower Pot 1", "Adult Spirit Temple Climb Remake Pot 4": "Spirit Temple Big Statue Room Child Side Lower Pot 2", "Bottom of the Well Basement Near Pond Pot": "Bottom of the Well Basement Near Pond Pot 1", "Child Spirit Temple Beyond Metal Bridges Remake Pot 1": "Spirit Temple Near Top Adult Side Armos Pot 1", "Child Spirit Temple Beyond Metal Bridges Remake Pot 2": "Spirit Temple Child Anubis Room Pot 3", "Child Spirit Temple Climb Remake Pot 1": "Spirit Temple Child Anubis Room Pot 4", "Child Spirit Temple Climb Remake Pot 2": "Spirit Temple Before Child Side Climb Pot 1", "Child Spirit Temple Climb Remake Pot 3": "Spirit Temple Before Child Side Climb Pot 2", "Colossus Adult Rock 1": "Colossus Near Guay Flock Adult Rock 1", "Colossus Adult Rock 10": "Colossus High Hill Adult Ring Rock 1", "Colossus Adult Rock 11": "Colossus High Hill Adult Ring Rock 2", "Colossus Adult Rock 12": "Colossus High Hill Adult Ring Rock 3", "Colossus Adult Rock 13": "Colossus High Hill Adult Ring Rock 4", "Colossus Adult Rock 2": "Colossus Near Guay Flock Adult Rock 2", "Colossus Adult Rock 3": "Colossus Near Guay Flock Adult Rock 3", "Colossus Adult Rock 4": "Colossus Near Guay Flock Adult Rock 4", "Colossus Adult Rock 5": "Colossus Near Guay Flock Adult Rock 5", "Colossus Adult Rock 6": "Colossus Near Guay Flock Adult Rock 6", "Colossus Adult Rock 7": "Colossus High Hill Adult Ring Rock 5", "Colossus Adult Rock 8": "Colossus High Hill Adult Ring Rock 6", "Colossus Adult Rock 9": "Colossus High Hill Adult Ring Rock 7", "Colossus Child Rock 1": "Colossus Near Guay Flock Rock 1", "Colossus Child Rock 10": "Colossus High Hill Ring Rock (Unobtainable for Child) 1", "Colossus Child Rock 11": "Colossus High Hill Ring Rock (Unobtainable for Child) 2", "Colossus Child Rock 12": "Colossus High Hill Ring Rock (Unobtainable for Child) 3", "Colossus Child Rock 13": "Colossus High Hill Ring Rock (Unobtainable for Child) 4", "Colossus Child Rock 2": "Colossus Near Guay Flock Rock 2", "Colossus Child Rock 3": "Colossus Near Guay Flock Rock 3", "Colossus Child Rock 4": "Colossus Near Guay Flock Rock 4", "Colossus Child Rock 5": "Colossus Near Guay Flock Rock 5", "Colossus Child Rock 6": "Colossus Near Guay Flock Rock 6", "Colossus Child Rock 7": "Colossus High Hill Ring Rock (Unobtainable for Child) 5", "Colossus Child Rock 8": "Colossus High Hill Ring Rock (Unobtainable for Child) 6", "Colossus Child Rock 9": "Colossus High Hill Ring Rock (Unobtainable for Child) 7", "Deku Tree Push Block Skulltula Room Grass": "Deku Tree Push Block Skulltula Room Grass 1", "Fire Temple Boulder Maze Upper Recovery Heart 1": "Fire Temple Moving Fire Wall Room Upper Recovery Heart 1", "Fire Temple Boulder Maze Upper Recovery Heart 2": "Fire Temple Moving Fire Wall Room Upper Recovery Heart 2", "Fire Temple Boulder Maze Upper Remake Pot 1": "Fire Temple Block Elevator Upper Pot 1", "Fire Temple Fire and Boulder Maze Outside Jail Chest": "Fire Temple Fire and Boulder Maze Outter Jail Chest", "Fire Temple Flame Maze Remake Crate 1": "Fire Temple Flame Maze (Not breakable) Crate", "Fire Temple Flame Maze Remake Pot 1": "Fire Temple Fire and Boulder Maze Outside Jail Pot", "Fire Temple Flame Maze Remake Pot 2": "Fire Temple Fire and Boulder Maze Before Flare Dancer Pot 1", "Fire Temple Flame Maze Right Side Pot 1": "Fire Temple Fire and Boulder Maze Before Flare Dancer Pot 2", "Fire Temple Narrow Path Room Remake Pot": "Fire Temple Moving Fire Wall Room Lower Step Pot", "Fire Temple Narrow Path Room Remake Pot 2": "Fire Temple Narrow Path Room Pot 1", "Fire Temple Narrow Path Room Remake Pot 3": "Fire Temple Narrow Path Room Pot 2", "Fire Temple Near Boss Remake Pot 1": "Fire Temple Big Lava Room Upper Alcove Pot 1", "Fire Temple Near Boss Remake Pot 2": "Fire Temple Big Lava Room Upper Alcove Pot 2", "Fire Temple Near Boss Remake Pot 3": "Fire Temple Big Lava Room Upper Alcove Pot 3", "GF Hideout Hole Adult Remake Flying Pot 1": "GF Hideout Hole Flying Pot 1", "GF Hideout Hole Adult Remake Flying Pot 2": "GF Hideout Hole Flying Pot 2", "GF Hideout Hole Adult Remake Flying Pot 3": "GF Hideout Hole Flying Pot 3", "GF Hideout Hole Entrance Adult Remake Pot 1": "GF Hideout Outside Hole Pot", "GV Adult Rock 1": "GV Besides Tent Rock 1", "GV Adult Rock 2": "GV Besides Tent Rock 2", "GV Adult Rock 3": "GV Besides Tent Rock 3", "GV Adult Rock 4": "GV Rock Near Chest Ledge", "GV Adult Rock 5": "GV Below Entrance Thin Bridge Adult Rock 1", "GV Adult Rock 6": "GV Below Entrance Thin Bridge Adult Rock 2", "GV Adult Rock 7": "GV Below Entrance Thin Bridge Adult Rock 3", "GV Child Rock 5": "GV Below Entrance Thin Bridge Rock 1", "GV Child Rock 6": "GV Below Entrance Thin Bridge Rock 2", "GV Child Rock 7": "GV Below Entrance Thin Bridge Rock 3", "GV Storms Grotto Adult Remake Pot 1": "GV Storms Grotto Pot 1", "GV Storms Grotto Adult Remake Pot 2": "GV Storms Grotto Pot 2", "GV Storms Grotto Adult Remake Pot 3": "GV Storms Grotto Pot 3", "GV Storms Grotto Adult Remake Pot 4": "GV Storms Grotto Pot 4", "Ganons Castle Light Trial Boulder Room Remake Pot 1": "Ganons Castle Light Trial Fake End Pot 2", "Ganons Castle Light Trial Ending Remake Pot 1": "Ganons Castle Light Trial End Pot 1", "Ganons Castle Shadow Trial Pot 1": "Ganons Castle Shadow Trial End Pot 1", "Ganons Castle Shadow Trial Pot 2": "Ganons Castle Shadow Trial End Pot 2", "Ganons Castle Shadow Trial Remake Pot 1": "Ganons Castle Shadow Trial Like Like Pot 3", "Ganons Castle Shadow Trial Remake Pot 2": "Ganons Castle Shadow Trial Like Like Pot 4", "Ganons Castle Spirit Trial Second Room Front Remake Pot 1": "Ganons Castle Spirit Trial Pot 1", "Gerudo Fortress Adult Remake Crate 1": "GF Hideout Near Ganondorfs Chair Crate 1", "Gerudo Fortress Adult Remake Crate 10": "GF Hideout Upper Right Cell Crate", "Gerudo Fortress Adult Remake Crate 11": "GF Hideout First Cell Crate", "Gerudo Fortress Adult Remake Crate 12": "GF Hideout Near Last Upper Cell Crate 2", "Gerudo Fortress Adult Remake Crate 2": "GF Second Floor Ledge Crate 1", "Gerudo Fortress Adult Remake Crate 3": "GF Hideout Near Last Upper Cell Crate 1", "Gerudo Fortress Adult Remake Crate 4": "GF Hideout Basement Cell Crate 1", "Gerudo Fortress Adult Remake Crate 5": "GF Second Floor Ledge Crate 2", "Gerudo Fortress Adult Remake Crate 6": "GF Hideout Basement Cell Crate 2", "Gerudo Fortress Adult Remake Crate 7": "GF Hideout Near Ganondorfs Chair Crate 2", "Gerudo Fortress Adult Remake Crate 8": "GF Hideout Outside Hole Crate 1", "Gerudo Fortress Adult Remake Crate 9": "GF Hideout Outside Hole Crate 2", "Gerudo Training Ground Maze Path Final Chest": "Gerudo Training Ground Maze Ice Arrows Chest", "Gerudo Training Ground Maze Right Key Chest": "Gerudo Training Ground Maze Near Exit to Lava Room Chest", "Hideout 1 Torch Jail Adult Remake Pot 1": "GF Hideout Basement Cell Pot", "Hideout 1 Torch Jail Adult Remake Pot 2": "GF Hideout Basement Outside Cell Pot 1", "Hideout 1 Torch Jail Adult Remake Pot 4": "GF Hideout Basement Outside Cell Pot 2", "Hideout 2 Torches Jail Adult Remake Pot 2": "GF Hideout Last Cell Pot", "Hideout 3 Torches Jail Adult Remake Pot 1": "GF Hideout Double Cell Pot 1", "Hideout 3 Torches Jail Adult Remake Pot 2": "GF Hideout Double Cell Pot 2", "Hideout 3 Torches Jail Adult Remake Pot 3": "GF Hideout Double Cell Pot 3", "Hideout 4 Torches Jail Adult Remake Pot 1": "GF Hideout Outside First Cell Pot", "Hideout 4 Torches Jail Adult Remake Pot 3": "GF Hideout First Cell Pot", "Hideout Break Room Adult Remake Pot 1": "GF Hideout Near Ganondorfs Chair Pot 2", "Hideout Break Room Pot 2": "GF Hideout Near Ganondorfs Chair Pot 1", "Hideout Kitchen Pot 1": "GF Hideout Kitchen Pot 1", "Ice Cavern Behind Ice Walls Remake Pot 1": "Ice Cavern Behind Ice Walls Pot 1", "Ice Cavern Behind Ice Walls Remake Pot 2": "Ice Cavern Behind Ice Walls Pot 2", "Ice Cavern End Remake Pot 1": "Ice Cavern Exit Pot 1", "Ice Cavern Map Room Remake Pot 1": "Ice Cavern Map Room Upper Pot 2", "Ice Cavern Near End Pot 2": "Ice Cavern Before Iron Boots Pot 2", "Ice Cavern Spinning Scythe Room Remake Flying Pot 1": "Ice Cavern Spinning Scythe Room Flying Pot 1", "Ice Cavern Spinning Scythe Room Remake Flying Pot 2": "Ice Cavern Spinning Scythe Room Flying Pot 2", "Ice Cavern Spinning Scythe Room Remake Pot 1": "Ice Cavern Exit Pot 2", "Ice Cavern Spinning Scythe Room Remake Pot 2": "Ice Cavern Freezard Room Red Ice Pot 2", "Jabu Jabus Belly Before Boss Remake Crate 1": "Jabu Jabus Belly Before Boss (Not breakable) Crate 1", "Jabu Jabus Belly Main Remake Crate 1": "Jabu Jabus Belly Before Boss (Not breakable) Crate 2", "Shadow Temple After Wind Hidden Chest": "Shadow Temple After Wind Bombable Wall Hidden Chest", "Shadow Temple After Wind Pot 1": "Shadow Temple Early Silver Rupee Pot 2", "Shadow Temple Before Boss Remake Pot 1": "Shadow Temple Scarecrow After Ship Ledge Pot 3", "Shadow Temple Before Boss Remake Pot 2": "Shadow Temple Before Ship Upper Pot 1", "Shadow Temple Before Boss Remake Pot 3": "Shadow Temple Left of Breakable Pillar Pot 1", "Shadow Temple Before Boss Remake Pot 4": "Shadow Temple Before Ship Upper Pot 2", "Shadow Temple Before Boss Remake Pot 5": "Shadow Temple Before Ship Upper Pot 3", "Shadow Temple Before Boss Remake Pot 6": "Shadow Temple Scarecrow Ledge Near Ship Pot 1", "Shadow Temple Beginning Remake Pot 1": "Shadow Temple Invisible Torch Ring Pot 1", "Shadow Temple Beginning Remake Pot 2": "Shadow Temple Whispering Walls Entrance Pot 2", "Shadow Temple Beginning Remake Pot 3": "Shadow Temple After Torch Ring Room Pot 1", "Shadow Temple Beyond Boat Remake Pot 1": "Shadow Temple Before Invisible Blades Room Pot 1", "Shadow Temple Falling Spikes Remake Pot 1": "Shadow Temple Late Silver Rupees Area Pot 1", "Shadow Temple Falling Spikes Remake Pot 2": "Shadow Temple Invisible Spikes Upper Pot 1", "Shadow Temple Falling Spikes Switch Chest": "Shadow Temple Falling Spikes High Chest", "Shadow Temple Freestanding Key": "Shadow Temple Bombable Skull Freestanding Key", "Shadow Temple GS Near Ship": "Shadow Temple GS Scarecrow Ledge Near Ship", "Shadow Temple GS Single Giant Pot": "Shadow Temple GS Pit Wall Wind Room", "Shadow Temple Invisible Spikes Remake Pot 1": "Shadow Temple Wind Room Ledge Pot 1", "Shadow Temple Invisible Spikes Remake Pot 2": "Shadow Temple Wind Room Ledge Pot 2", "Shadow Temple Invisible Spikes Remake Pot 3": "Shadow Temple Invisible Torch Ring Pot 2", "Shadow Temple Near Boss Pot 2": "Shadow Temple Scarecrow After Ship Ledge Pot 1", "Shadow Temple Spike Walls Pot": "Shadow Temple Invisible Blades Room Pot 4", "Shadow Temple Whispering Walls Left Pot 1": "Shadow Temple Invisible Blades Room Pot 2", "Shadow Temple Whispering Walls Left Pot 3": "Shadow Temple Invisible Blades Room Pot 3", "Shadow Temple Whispering Walls Near Dead Hand Pot": "Shadow Temple Invisible Blades Room Pot 1", "Shadow Temple Wind Hint Chest": "Shadow Temple Wind Hint Invisible Chest", "Shadow Temple Wind Tunnel Remake Pot": "Shadow Temple Wind Redead Room Pot 1", "Spirit Temple Anubis Room Remake Pot 1": "Spirit Temple Before Boss Key Chest Room Pot 1", "Spirit Temple Beyond Anubis Room Remake Pot 1": "Spirit Temple Near Top Adult Side Armos Pot 2", "Spirit Temple Beyond Anubis Room Remake Pot 2": "Spirit Temple Near Top Adult Side Armos Pot 3", "Spirit Temple Big Mirror Flying Pot 1": "Spirit Temple Upmost Big Mirror Flying Pot 4", "Spirit Temple Big Mirror Flying Pot 4": "Spirit Temple Upmost Big Mirror Flying Pot 1", "Spirit Temple Big Mirror Flying Pot 5": "Spirit Temple Upmost Big Mirror Flying Pot 2", "Spirit Temple Big Mirror Flying Pot 6": "Spirit Temple Upmost Big Mirror Flying Pot 3", "Spirit Temple Big Mirror Room Remake Pot 1": "Spirit Temple Before Boss Key Chest Room Pot 2", "Spirit Temple Central Chamber Flying Pot 1": "Spirit Temple Big Statue Room Flying Pot 1", "Spirit Temple Child Anubis Pot 2": "Spirit Temple Child Anubis Room Pot 1", "Spirit Temple Child Anubis Pot 4": "Spirit Temple Child Anubis Room Pot 2", "Spirit Temple Child Climb North Chest": "Spirit Temple Child Side Lizalfos Chest", "Spirit Temple Compass Chest": "Spirit Temple Zelda's Lullaby Wolfos Chest", "Spirit Temple Early Adult Right Chest": "Spirit Temple Early Adult Side Silver Rupees Chest", "Spirit Temple First Mirror Left Chest": "Spirit Temple Second Fake Sun Switch Chest", "Spirit Temple First Mirror Right Chest": "Spirit Temple First Fake Sun Switch Chest", "Spirit Temple GS Hall After Sun Block Room": "Spirit Temple GS After Sun Block Room", "Spirit Temple GS Lobby": "Spirit Temple GS Scarecrow Ledge Big Statue Room", "Spirit Temple GS Sun on Floor Room": "Spirit Temple GS Lower Right Side Big Statue", "Spirit Temple Lobby Remake Flying Pot 1": "Spirit Temple Lobby Flying Pot 2", "Spirit Temple Lobby Remake Flying Pot 2": "Spirit Temple Lobby Flying Pot 3", "Spirit Temple Lobby Remake Flying Pot 3": "Spirit Temple Lobby Flying Pot 4", "Spirit Temple Lobby Remake Pot 1": "Spirit Temple Lobby Pot 2", "Spirit Temple Lobby Remake Pot 2": "Spirit Temple Lobby Pot 3", "Spirit Temple Lobby Remake Pot 3": "Spirit Temple Lobby Pot 4", "Spirit Temple Lobby Remake Pot 4": "Spirit Temple Lobby Pot 5", "Spirit Temple Lobby Remake Pot 5": "Spirit Temple Lobby Pot 6", "Spirit Temple Lobby Remake Pot 6": "Spirit Temple Lobby Pot 7", "Spirit Temple Near Four Armos Chest": "Spirit Temple Mirror Shield Sun Switch Chest", "Spirit Temple Statue Room Hand Chest": "Spirit Temple Statue Room Hand ZL Chest", "Spirit Temple Topmost Chest": "Spirit Temple Topmost Fake Sun Switch Chest", "Twinrova Boss Room Remake Pot 1": "Spirit Temple Before Twinrova's Platform Hall Pot 1", "Twinrova Boss Room Remake Pot 2": "Spirit Temple Before Twinrova's Platform Hall Pot 2", "Twinrova Boss Room Remake Pot 3": "Spirit Temple Before Twinrova's Platform Hall Pot 3", "Twinrova Boss Room Remake Pot 4": "Spirit Temple Before Twinrova's Platform Hall Pot 4", "Water Temple Before Boss Remake Pot 1": "Water Temple Outside East Second Floor Bombable Wall Pot 1", "Water Temple Before Boss Remake Pot 2": "Water Temple Outside East Second Floor Bombable Wall Pot 2", "Water Temple Behind Gate Pot 1": "Water Temple Basement South Behind Chest Pot 1", "Water Temple Behind Gate Pot 4": "Water Temple Basement South Behind Chest Pot 2", "Water Temple Central Bow Target Chest": "Water Temple North Eye Switch Chest", "Water Temple Central Bow Target Remake Pot 1": "Water Temple Above Torches Room Bombable Wall Pot 1", "Water Temple Central Pillar Chest": "Water Temple Central Structure Basement Chest", "Water Temple Compass Chest": "Water Temple Basement South Big Chest", "Water Temple Compass Room Chest": "Water Temple East Second Floor Bombable Wall Room Chest", "Water Temple Dive Remake Pot 1": "Water Temple Central Structure Basement Pot 3", "Water Temple Dive Remake Pot 2": "Water Temple Central Structure Basement Pot 4", "Water Temple GS Behind Gate": "Water Temple GS Central Structure Basement", "Water Temple GS Central Pillar": "Water Temple GS Ceiling Central Structure", "Water Temple GS Falling Platform Room": "Water Temple GS Above Torches Room Bombable Wall", "Water Temple GS Near Boss Key Chest": "Water Temple GS High Outside Boss Key Chest Room", "Water Temple GS River": "Water Temple GS On Wall Basements River", "Water Temple L1 Torch Pot 1": "Water Temple Before Torch Room Pot 1", "Water Temple L1 Torch Pot 2": "Water Temple Before Torch Room Pot 2", "Water Temple Like Like Pot 1": "Water Temple Before Dark Link Room Pot 1", "Water Temple Like Like Pot 2": "Water Temple Before Dark Link Room Pot 2", "Water Temple Main Room L2 Pot 1": "Water Temple Central Structure Basement Pot 1", "Water Temple Main Room L2 Pot 2": "Water Temple Central Structure Basement Pot 2", "Water Temple North Basement Remake Pot 1": "Water Temple Basements River Pot 4", "Water Temple North Basement Remake Pot 2": "Water Temple Basements River Pot 1", "Water Temple North Basement Remake Pot 3": "Water Temple Basements River Pot 2", "Water Temple River Pot 2": "Water Temple Basements River Pot 3", "Water Temple River Remake Pot 1": "Water Temple Above Torches Room Bombable Wall Pot 2", "Water Temple Torches Chest": "Water Temple East Basement Torches Chest", "ZF Hidden Cave Pot 2": "ZF Hidden Cave Pot 1", "ZF Hidden Cave Pot 3": "ZF Hidden Cave Pot 2", "ZF Underwater Green Rupee 1": "ZF Underwater Upper Right Ledge Green Rupee 1", "ZF Underwater Green Rupee 2": "ZF Underwater Upper Ledge Below Jabu's Position Green Rupee", "ZF Underwater Green Rupee 3": "ZF Underwater Near Heart Piece Ring Green Rupee 1", "ZF Underwater Green Rupee 4": "ZF Underwater Near Heart Piece Ring Green Rupee 2", "ZF Underwater Green Rupee 5": "ZF Underwater Near Heart Piece Ring Green Rupee 3", "ZF Underwater Green Rupee 6": "ZF Underwater Behind IC Exit Green Rupee", "ZF Underwater Green Rupee 7": "ZF Underwater Near Heart Piece Ring Green Rupee 4", "ZF Underwater Green Rupee 8": "ZF Underwater Upper Right Ledge Green Rupee 2", "Zora River Adult Remake Pot 1": "ZR Storms Grotto Adult Pot 1", "Zora River Adult Remake Pot 2": "ZR Storms Grotto Adult Pot 2", "Zora River Adult Remake Pot 3": "ZR Storms Grotto Adult Pot 3", "Zora River Adult Remake Pot 4": "ZR Storms Grotto Adult Pot 4", "Zora River Child Remake Pot 1": "ZR Storms Grotto Pot 1", "Zora River Child Remake Pot 2": "ZR Storms Grotto Pot 2", "Zora River Child Remake Pot 3": "ZR Storms Grotto Pot 3", "Zora River Child Remake Pot 4": "ZR Storms Grotto Pot 4", "Zoras Fountain Child Remake Pot 1": "ZF Before Jabu Jabu Pot 1", "Zoras Fountain Child Remake Pot 2": "ZF Before Jabu Jabu Pot 2", "Zoras Fountain Child Remake Pot 3": "ZF Before Jabu Jabu Pot 3", "Zoras Fountain Child Remake Pot 4": "ZF Before Jabu Jabu Pot 4"};
  function upgrade71(pl, gen) {
    if (!pl || !olderThan(gen, NIGHTLY71)) return pl;
    const out = {};
    for (const [n, it] of Object.entries(pl)) if (!RENAMES71[n]) out[n] = it;
    for (const [n, it] of Object.entries(pl)) if (RENAMES71[n]) out[RENAMES71[n]] = it;
    return out;
  }
  function upgradeHideout(pl) {
    if (!pl || !("Hideout 4 Torch Jail Pot 1" in pl || "Hideout 2 Torch Jail Pot 2" in pl)) return pl;
    const out = { ...pl }, moved = HIDEOUT33.map(([o]) => pl[o]);
    for (const [o] of HIDEOUT33) delete out[o];
    HIDEOUT33.forEach(([, nw], i) => { if (moved[i] !== undefined) out[nw] = moved[i]; });
    return out;
  }
  function upgradePlacements(pl, data) {
    if (!pl) return pl;
    pl = upgradeHideout(pl);
    const old = (ren) => Object.keys(ren).some((o) => o in pl && !data.checks[o] && data.checks[ren[o]]);
    const old082 = old(OLD_DATA_RENAMES), oldShops = old(SHOP_RENAMES), old9 = old(RENAMES9), old33 = old(RENAMES33), old57 = old(RENAMES57), old65 = old(RENAMES65) || old9;
    if (!old082 && !oldShops && !old9 && !old33 && !old57 && !old65) return pl;
    const ren = { ...(old082 ? OLD_DATA_RENAMES : {}), ...(oldShops ? SHOP_RENAMES : {}), ...(old9 ? RENAMES9 : {}), ...(old33 ? RENAMES33 : {}), ...(old57 ? RENAMES57 : {}), ...(old65 ? RENAMES65 : {}) }, out = {};
    // a chain of renames is followed to the end (0.8.2's HF Tunnel Ledge Chest → LLR Tunnel → LLR Tower Ledge Chest)
    for (const [n, it] of Object.entries(pl)) { let m = n; for (let i = 0; i < 4 && ren[m] && !data.checks[m]; i++) m = ren[m]; out[m] = it; }
    if (old082) for (const [a, b] of OLD_DATA_SWAPS) { const x = out[a], y = out[b]; delete out[a]; delete out[b]; if (x !== undefined) out[b] = x; if (y !== undefined) out[a] = y; }
    return out;
  }
  // the names the seed's generator used, for the hints: a 0.8.2-data seed's stones were written from its own names
  function generatorNames(pl, gen) {
    if (!pl || !olderThan(gen, NIGHTLY71)) return pl;
    // up to .70: the names before .71's renames (all at once, as upgrade71)
    { const back = Object.fromEntries(Object.entries(RENAMES71).map(([o, n]) => [n, o])), out = {}; for (const [n, it] of Object.entries(pl)) out[back[n] || n] = it; pl = out; }
    if (!olderThan(gen, NIGHTLY69)) return pl;
    // up to .68: the names before .69's renames (all at once, as upgrade69)
    { const back = Object.fromEntries(Object.entries(RENAMES69).map(([o, n]) => [n, o])), out = {}; for (const [n, it] of Object.entries(pl)) out[back[n] || n] = it; pl = out; }
    if (!olderThan(gen, NIGHTLY65)) return pl;
    // up to .64: HF Paradox Chest was HF Rocks Near Cow Grotto Chest
    { const out = { ...pl }; for (const [o, nw] of Object.entries(RENAMES65)) if (nw in out && !(o in out)) { out[o] = out[nw]; delete out[nw]; } pl = out; }
    if (!olderThan(gen, NIGHTLY57)) return pl;
    // up to .56: the grotto's two crates went by their Lon Lon Ranch names
    if (!olderThan(gen, NIGHTLY40)) { const out = { ...pl }; for (const [o, nw] of Object.entries(RENAMES57)) if (nw in out && !(o in out)) { out[o] = out[nw]; delete out[nw]; } return out; }
    const out = {};
    // before .40: the names that seed's generator used (RENAMES40 back; GONE40 placements were dropped on load)
    const back = Object.fromEntries(Object.entries(RENAMES40).map(([o, n]) => [n, o]));
    for (const [n, it] of Object.entries(pl)) out[back[n] || n] = it;
    for (const [o, nw] of Object.entries(RENAMES57)) if (nw in out && !(o in out)) { out[o] = out[nw]; delete out[nw]; }
    if (!olderThan(gen, NIGHTLY33)) return out;
    // before .33: the Hideout pots' old names (and the hint areas that went with them)
    for (const [o, nw] of Object.entries(RENAMES33)) if (nw in out && !(o in out)) { out[o] = out[nw]; delete out[nw]; }
    if (HIDEOUT33.some(([, nw]) => nw in out)) {
      const moved = HIDEOUT33.map(([, nw]) => out[nw]);
      for (const [, nw] of HIDEOUT33) delete out[nw];
      HIDEOUT33.forEach(([o], i) => { if (moved[i] !== undefined) out[o] = moved[i]; });
    }
    if (!olderThan(gen, NIGHTLY9)) return out;
    for (const [o, nw] of Object.entries(RENAMES9)) if (nw in out && !(o in out)) { out[o] = out[nw]; delete out[nw]; }
    if (!olderThan(gen, NIGHTLY5)) return out;
    for (const [o, nw] of Object.entries(SHOP_RENAMES)) if (nw in out && !(o in out)) { out[o] = out[nw]; delete out[nw]; }
    if (!before(gen, [0, 8, 3])) return out;
    for (const [a, b] of OLD_DATA_SWAPS) { const x = out[a], y = out[b]; delete out[a]; delete out[b]; if (x !== undefined) out[b] = x; if (y !== undefined) out[a] = y; }
    for (const [o, nw] of Object.entries(OLD_DATA_RENAMES)) if (nw in out && !(o in out)) { out[o] = out[nw]; delete out[nw]; }
    return out;
  }
  // An Archipelago (multiworld) player's .apootrr patch (OOTRR ap/patch.rs Patch): the same seed text, settings string
  // and placements as a seed file (ap::check builds its SeedFile from them), plus the multiworld parts. Locations that
  // hold another player's item are "AP: <key>" in placements and described in "foreign"; the tracker shows them as
  // "Archipelago: <item> (<player>)", which no logic item matches. Items from other worlds ("remote") and AP starting
  // items ("start") reach the game through the AP client, so the tracker counts them from the save like any item.
  // There's no generator line: Archipelago support came with OOTRR 0.9.0-nightly.20261125.9, so it reads as that,
  // unless the patch says which OOTRR built it ("app", from the apworld of nightly .32 on).
  function fromApPatch(j) {
    if (j.version !== 1) throw new Error(`Archipelago patch version ${j.version} is newer than this tracker understands`);
    if (j.game !== "OOTRR") throw new Error("this Archipelago patch is for another game");
    if (typeof j.settings !== "string" || !j.placements || typeof j.placements !== "object") throw new Error("the Archipelago patch has no settings or placements");
    const placements = {}, foreign = j.foreign || {};
    for (const [loc, it] of Object.entries(j.placements)) {
      const f = foreign[loc];
      placements[loc] = f && typeof it === "string" && it.startsWith("AP: ") ? `Archipelago: ${f.item || "an item"} (${f.player || "another player"})` : it;
    }
    return {
      format: "ootrr-seed", version: 1, generator: `ootrr-core ${typeof j.app === "string" && /^\d+\.\d+\.\d+/.test(j.app) ? j.app : NIGHTLY9} (Archipelago)`, seed: j.seed, settings: j.settings, game: "",
      placements, ap: { slot: String(j.slot || ""), player: j.player, seedName: String(j.seed_name || ""), foreign: Object.keys(foreign).length, remote: (j.remote || []).length,
        // the room's number for each location (Archipelago location ids), for the room connection
        ids: j.location_ids && typeof j.location_ids === "object" ? j.location_ids : null,
        // for the gossip stones (hints/mix.rs through ap/build.rs away): the other players' items at our spots,
        // with OOTRR's label for each, and our items that other worlds hold, in the patch's order
        hint: {
          foreign: Object.fromEntries(Object.entries(foreign).map(([loc, f]) => [loc, { label: String(j.placements[loc] || `AP: ${loc}`), item: String(f.item || ""), player: String(f.player || ""), progression: f.progression === true }])),
          away: (j.remote || []).map((r) => [String(r.item || ""), String(r.player || "")]),
        } },
    };
  }
  // OOTRR's race seeds (race.rs, 0.9.1 and nightly): the shared file holds only what the seed is made from (seed text,
  // settings string, game, generator) and the finished seed's checksum; where items went is in nobody's file. The
  // tracker takes its settings, like a seed's settings without the seed (manual settings).
  // ---------- race seeds and the seed hash ----------
  // The title screen's seed hash: five of the game's item icons picked from the full seed's checksum
  // (randomizer/cosmetics/src/hash_art.rs pick; OOTRR's race page has the same in race/page/racefile.js), so racers
  // can check they have the same seed. A seed file carries that checksum ("checksum"), a race file too ("hash").
  const HASH_ICONS = ["Deku Stick", "Magic Bean", "Bomb", "Slingshot", "Boomerang", "Bombchu", "Bow", "Goron's Bracelet",
    "Small Key", "Megaton Hammer", "Hookshot", "Deku Nut", "Din's Fire", "Farore's Wind", "Nayru's Love", "Fairy Ocarina",
    "Bottle", "Kokiri Sword", "Master Sword", "Giant's Wallet", "Lens of Truth", "Golden Scale", "Deku Shield", "Hylian Shield",
    "Mirror Shield", "Iron Boots", "Hover Boots", "Goron Tunic", "Zora Tunic", "Gold Skulltula Token", "Boss Key", "Gerudo Card"];
  function murmurBytes(bytes, seed) {
    const mix = (k) => Math.imul(((k = Math.imul(k, 0xcc9e2d51)) << 15) | (k >>> 17), 0x1b873593);
    let h = seed >>> 0;
    const n = bytes.length & ~3;
    for (let i = 0; i < n; i += 4) {
      h ^= mix(bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24));
      h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
    }
    let k = 0;
    const t = bytes.length & 3;
    if (t >= 3) k ^= bytes[n + 2] << 16;
    if (t >= 2) k ^= bytes[n + 1] << 8;
    if (t >= 1) { k ^= bytes[n]; h ^= mix(k); }
    h ^= bytes.length; h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  }
  // the five icon names a checksum (64 hex digits) shows, in order; null for anything else
  function hashIcons(sum) {
    if (typeof sum !== "string" || !/^[0-9a-f]{64}$/i.test(sum)) return null;
    const bytes = new TextEncoder().encode(sum);
    let v = (BigInt(murmurBytes(bytes, 0x49434f4e)) << 32n) | BigInt(murmurBytes(bytes, 0x48415348));
    const left = HASH_ICONS.map((_, i) => i), out = [];
    for (let k = 0; k < 5; k++) { const n = BigInt(left.length); out.push(HASH_ICONS[left.splice(Number(v % n), 1)[0]]); v /= n; }
    return out;
  }
  function parseRace(text, data) {
    let j;
    try { j = JSON.parse(text); } catch (e) { return null; }
    if (!j || j.format !== "ootrr-race") return null;
    if (j.version !== 1) throw new Error(`race file version ${j.version} is newer than this tracker understands`);
    if (typeof j.settings !== "string") throw new Error("the race file has no settings");
    if (tooNew(j.generator)) throw new Error(tooNewText(j.generator));
    const gen = String(j.generator || "");
    const { vals, warn } = decodeSettings(j.settings, data.schema, isLegacy(gen), gen);
    return { race: true, seed: String(j.seed || ""), hash: String(j.hash || ""), hashIcons: hashIcons(j.hash), generator: gen, settingsString: j.settings, game: String(j.game || ""), vals, warn };
  }
  function parseFile(text, data) {
    let j;
    try { j = JSON.parse(text); } catch (e) { throw new Error("this is not a seed file (not JSON)"); }
    if (j && j.format === "ootrr-ap-patch") j = fromApPatch(j);
    if (!j || j.format !== "ootrr-seed") throw new Error("this is not an ootrr seed file");
    if (j.version !== 1) throw new Error(`seed file version ${j.version} is newer than this tracker understands`);
    if (typeof j.settings !== "string" || !j.placements || typeof j.placements !== "object") throw new Error("the seed file has no settings or placements");
    if (tooNew(j.generator)) throw new Error(tooNewText(j.generator));
    const legacy = isLegacy(j.generator);
    j.placements = upgrade71(upgrade69(upgrade40(upgradePlacements(j.placements, data), String(j.generator || "")), String(j.generator || "")), String(j.generator || ""));
    if (j.ap && j.ap.ids) j.ap = { ...j.ap, ids: upgrade71(upgrade69(upgrade40(upgradePlacements(j.ap.ids, data), String(j.generator || "")), String(j.generator || "")), String(j.generator || "")) };
    const { vals, warn } = decodeSettings(j.settings, data.schema, legacy, j.generator);
    const sw = withPlacedPatches(logicSwitches(vals, legacy, j.generator), j.placements, data);
    return {
      seed: String(j.seed || ""), generator: String(j.generator || ""), v40: true, v69: true, v71: true, settingsString: j.settings, game: String(j.game || ""), ap: j.ap || null,
      placements: j.placements, shops: j.shops || {}, entrances: j.entrances || {}, hashIcons: hashIcons(j.checksum), spawns: j.spawns && typeof j.spawns === "object" ? j.spawns : {},
      hints: hintsOf(String(j.seed || ""), generatorNames(j.placements, String(j.generator || "")), vals, data, String(j.generator || "")),
      vals, warn: retiredNote(warn, String(j.generator || "")), switches: sw, start: withSouls(withReward(withSkipped(startItems(vals, data.start_items), vals, j.placements), String(j.seed || ""), vals), String(j.seed || ""), vals, data), skipped: kakarikoSkip(vals) ? KAKARIKO_LOCATIONS.filter((l) => l in j.placements) : [],
    };
  }

  // entr/logic.rs wire(): the seed's entrances map says which dungeon is behind each dungeon door
  // ({ door: dungeon }, names from entr/pools.rs). The door's way in leads to that dungeon's first room,
  // and that dungeon's way out leads back outside the door. pool: data.entrances,
  // rows [door, area, entry from, entry to, exit from, exit to]. Returns the layout { door: dungeon }.
  // T: data.entr_roll; with it the boss blue warps follow their dungeon too (entr/logic.rs wire: a warp lands where its
  // dungeon's door is). Before, they kept landing at the dungeon's own door.
  function applyEntrances(w, pool, map, T) {
    const lay = {};
    if (!pool || !map || !Object.keys(map).length) return lay;
    const row = new Map(pool.map((r) => [r[0].toLowerCase(), r]));
    const ex = new Map(w.exits.map((x, i) => [x.name, i]));
    const exit = (a, b) => { const i = ex.get(`${a} -> ${b}`); if (i === undefined) throw new Error(`the logic has no exit ${a} -> ${b}`); return i; };
    const reg = (n) => { const i = w.rix.get(n); if (i === undefined) throw new Error(`the logic has no region ${n}`); return i; };
    const seen = new Set();
    for (const [door, dun] of Object.entries(map)) {
      const s = row.get(door.toLowerCase()), d = row.get(String(dun).toLowerCase());
      if (!s || !d) throw new Error(`the seed moves an entrance the tracker doesn't know: ${door} → ${dun}`);
      if (seen.has(d[0])) throw new Error(`the seed puts ${d[0]} behind two doors`);
      seen.add(d[0]); lay[s[0]] = d[0];
    }
    // every door not named keeps its own dungeon (Layout::from_map)
    for (const r of pool) if (!(r[0] in lay)) { if (seen.has(r[0])) throw new Error(`the seed puts ${r[0]} behind two doors`); lay[r[0]] = r[0]; }
    const moves = Object.entries(lay).map(([door, dun]) => [row.get(door.toLowerCase()), row.get(dun.toLowerCase())]).map(([s, d]) => [exit(s[2], s[3]), reg(d[3]), exit(d[4], d[5]), reg(s[5])]);
    for (const [entry, inner, out, outer] of moves) { w.exits[entry].to = inner; w.exits[out].to = outer; }
    if (T) {
      const x = doorWires(w, T), names = T.doors.map((d) => d[0].toLowerCase());
      // at[door] = the dungeon behind it, as indexes into T.doors (the pool's names are OOTRR's, like T's)
      const at = T.doors.map((d, spot) => { const k = names.indexOf(String(lay[d[0]] || d[0]).toLowerCase()); return k < 0 ? spot : k; });
      for (const [d, e] of x.warp) w.exits[e].to = x.land[at.indexOf(d)];
    }
    return lay;
  }

  // ---------- Boss Shuffle (after nightly .56, boss_shuffle.rs) ----------
  // Each dungeon's boss door can lead to another dungeon's boss. The seed file lists it in its "entrances" map as
  // "Boss Door <dungeon>": "<dungeon whose boss is behind it>" (Pairing::to_map), beside the dungeon doors.
  // BOSSES: [dungeon, boss, boss room, regions before the boss door, child boss, way back out of the room (back),
  // the dungeon's own key rule sits on the door inside (gate_inside: Jabu-Jabu's)]
  const BOSS_DOOR = "Boss Door ";
  const BOSSES = [
    ["Deku Tree", "Queen Gohma", "Queen Gohma Boss Room", ["Deku Tree Before Boss"], true, true, false],
    ["Dodongos Cavern", "King Dodongo", "King Dodongo Boss Room", ["Dodongos Cavern Before Boss"], true, true, false],
    ["Jabu Jabus Belly", "Barinade", "Barinade Boss Room", ["Jabu Jabus Belly Before Boss"], true, true, true],
    ["Forest Temple", "Phantom Ganon", "Phantom Ganon Boss Room", ["Forest Temple Before Boss"], false, false, false],
    ["Fire Temple", "Volvagia", "Volvagia Boss Room", ["Fire Temple Before Boss", "Fire Temple Near Boss"], false, false, false],
    ["Water Temple", "Morpha", "Morpha Boss Room", ["Water Temple Before Boss"], false, false, false],
    ["Shadow Temple", "Bongo Bongo", "Bongo Bongo Boss Room", ["Shadow Temple Before Boss"], false, false, false],
    ["Spirit Temple", "Twinrova", "Twinrova Boss Room", ["Spirit Temple Before Boss"], false, false, false],
  ];
  const bossIndex = (d) => BOSSES.findIndex((b) => b[0].toLowerCase() === String(d).toLowerCase());
  // Pairing::from_map: to[door] = boss index, or null when the seed moves no boss
  function bossPairing(map) {
    const to = BOSSES.map((_, i) => i);
    let any = false;
    for (const [k, v] of Object.entries(map || {})) {
      if (!k.startsWith(BOSS_DOOR)) continue;
      any = true;
      const i = bossIndex(k.slice(BOSS_DOOR.length)), t = bossIndex(v);
      if (i < 0 || t < 0) throw new Error(`the seed has a boss door the tracker doesn't know: ${k} → ${v}`);
      to[i] = t;
    }
    if (!any) return null;
    if (new Set(to).size !== BOSSES.length) throw new Error("the seed's boss doors don't use every boss once");
    return to;
  }
  // the dungeon doors alone (the boss doors share the map)
  const dungeonDoors = (map) => Object.fromEntries(Object.entries(map || {}).filter(([k]) => !k.startsWith(BOSS_DOOR) && !k.startsWith("Grotto ")));
  // boss_shuffle.rs wire(): door i leads into boss to[i]'s room (rule: door i's own rule unless its key sits inside,
  // and the inside door's rule of the boss it leads to when that boss keeps its key rule inside); the boss room's way
  // back leads to the dungeon Link came from (open for the child bosses, shut for the adult ones), and the boss's blue
  // warp lands outside that dungeon's door. at: the dungeon behind each door (applyEntrances), for the warps.
  function applyBosses(E, w, to, T, lay, gen) {
    if (!to) return;
    const reg = (n) => { const i = w.rix.get(n); if (i === undefined) throw new Error(`boss shuffle: the logic has no region ${n}`); return i; };
    const room = BOSSES.map((b) => reg(b[2])), before = BOSSES.map((b) => reg(b[3][0]));
    const door = BOSSES.map((b, i) => b[3].flatMap((n) => w.regions[reg(n)].exits.filter((e) => w.exits[e].to === room[i])));
    door.forEach((d, i) => { if (!d.length) throw new Error(`boss shuffle: no exit leads into ${BOSSES[i][2]}`); });
    const back = room.map((r) => w.regions[r].exits.find((e) => !w.regions[w.exits[e].to].name.includes("Blue Warp")));
    const rule = (e) => w.exits[e].rule.node, yes = { t: "const", v: true };
    const orig = door.map((d) => d.map((e) => rule(e)));
    to.forEach((t, i) => {
      if (t === i) return;
      const inner = BOSSES[t][6] ? orig[t][0] : yes;
      // 1.0.0-nightly.76 (6b20a068, "the Jabu door keeps its own rule"): the door keeps its own rule even when its key
      // sits inside; up to .73 a gate_inside door (Jabu-Jabu's) dropped it
      const keepOwn = !gen || !olderThan(gen, NIGHTLY76);
      door[i].forEach((e, k) => E.rewire(w, e, room[t], [BOSSES[i][6] && !keepOwn ? yes : orig[i][k], inner]));
    });
    let warp = null;
    if (T) {
      const x = doorWires(w, T), names = T.doors.map((d) => d[0].toLowerCase());
      const at = T.doors.map((d, spot) => { const k = names.indexOf(String((lay || {})[d[0]] || d[0]).toLowerCase()); return k < 0 ? spot : k; });
      warp = (b, src) => {
        const d = names.indexOf(BOSSES[b][0].toLowerCase()), s = names.indexOf(BOSSES[src][0].toLowerCase());
        const wp = x.warp.find(([dd]) => dd === d);
        if (wp && s >= 0) w.exits[wp[1]].to = x.land[at.indexOf(s)];
      };
    }
    BOSSES.forEach((_, b) => {
      const src = to.indexOf(b);
      if (src === b || src < 0) return;
      if (back[b] !== undefined) E.rewire(w, back[b], before[src], [{ t: "const", v: BOSSES[b][5] }]);
      if (warp) warp(b, src);
    });
    // 1.0.0-nightly.60: a dungeon is cleared by the blue warp of the boss behind its door ("<dungeon> Cleared", an
    // event in each "<boss> Blue Warp" region, moves with the boss: wire() move_loc). Older logic has no such events
    to.forEach((t, i) => {
      if (t === i) return;
      const l = w.locs.findIndex((x) => x.event !== null && x.name === `${BOSSES[i][0]} Cleared from ${BOSSES[i][1]} Blue Warp`);
      const r = w.rix.get(`${BOSSES[t][1]} Blue Warp`);
      if (l < 0 || r === undefined) return;
      moveLoc(w, l, r);
    });
    // 1.0.0-nightly.61: when Morpha isn't behind the Water Temple's boss door, the Lake Hylia way into the Water Temple
    // also needs the Iron Boots (boss_shuffle.rs WATER_ENTRY); seeds from older nightlies were made without it
    const wt = BOSSES.findIndex((b) => b[0] === "Water Temple");
    if (wt >= 0 && to[wt] !== wt && !olderThan(gen, NIGHTLY61)) {
      const e = w.exits.findIndex((x) => x.name === "Lake Hylia -> Water Temple Lobby"), boots = w.items.find("Iron Boots");
      if (e >= 0 && boots !== undefined) E.rewire(w, e, w.exits[e].to, [w.exits[e].rule.node, { t: "has", i: boots, k: 1 }]);
    }
  }
  const NIGHTLY61 = "ootrr-core 1.0.0-nightly.20261210.61";
  // move a location (or event) to another region, as OOTRR's move_loc
  function moveLoc(w, l, to) {
    const from = w.locs[l].region;
    if (from === to) return;
    w.regions[from].locations = w.regions[from].locations.filter((x) => x !== l);
    w.regions[to].locations.push(l);
    w.locs[l].region = to;
  }

  // ---------- Grotto Shuffle (1.0.0-nightly.60, grotto_shuffle.rs, "In Dev") ----------
  // Each grotto hole leads into another grotto of the same ages; leaving takes Link back up the hole he came in by.
  // The seed's entrances map lists it as "Grotto <hole>": "<grotto>" (Pairing::to_map). GROTTOS: [name, child only]
  const GROTTO_KEY = "Grotto ";
  const GROTTOS = [["KF Storms Grotto"], ["LW Near Shortcuts Grotto"], ["Deku Theater"], ["LW Scrubs Grotto"], ["SFM Wolfos Grotto"], ["SFM Fairy Grotto"],
    ["SFM Storms Grotto"], ["HF Inside Fence Grotto"], ["HF Tektike Grotto"], ["HF Open Grotto"], ["HF Storms Grotto Near Kakariko"], ["HF Cow Grotto"],
    ["HF Grotto South of LLR Tower"], ["HF South Gossip Stone Grotto"], ["HF Grotto Near Zora River"], ["LH Grotto"], ["Kak Redead Grotto"], ["Kak Open Grotto"],
    ["DMT Storms Grotto"], ["DMT Cow Grotto"], ["GC Grotto"], ["DMC Upper Grotto"], ["DMC Hammer Grotto"], ["ZR Open Grotto"], ["ZR Storms Grotto"], ["ZR Fairy Grotto"],
    ["ZD Storms Grotto"], ["Colossus Grotto"], ["GV Octorok Grotto"], ["GV Storms Grotto"], ["HC Storms Grotto", true], ["HF Grotto South of LLR Wall", true]];
  // 1.0.0-nightly.69 renamed HF Storms Grotto Near Moat to HF Tektike Grotto (a seed from before names it the old way)
  const GROTTO_OLD = { "hf storms grotto near moat": "HF Tektike Grotto" };
  const grottoIndex = (n) => { const s = GROTTO_OLD[String(n).toLowerCase()] || String(n); return GROTTOS.findIndex((g) => g[0].toLowerCase() === s.toLowerCase()); };
  // OOTRR's grotto table (grotto_shuffle.rs GROTTOS) gives two Hyrule Field grottos each other's spots: what it calls
  // HF South Gossip Stone Grotto (-156, 338) is the grotto South of LLR Tower (the HF GS Grotto South of LLR Tower pin is
  // beside it), and what it calls HF Grotto South of LLR Tower (40, 342) is the South Gossip Stone Grotto (a gossip stone
  // and the HF GS South Gossip Stone Grotto Crate pin are beside it). The game warps by spot, so a seed's "Grotto X": "Y"
  // means the hole at X's spot leads to Y's spot; the user, 2026-12-10: DMT Cow Grotto → "HF South Gossip Stone Grotto"
  // landed in the grotto South of LLR Tower. Reported to REALAZK
  const GROTTO_SITE_SWAP = [["HF South Gossip Stone Grotto", "HF Grotto South of LLR Tower"]];
  function siteGrotto(i) {
    const n = GROTTOS[i][0];
    for (const [a, b] of GROTTO_SITE_SWAP) { if (n === a) return grottoIndex(b); if (n === b) return grottoIndex(a); }
    return i;
  }
  function grottoPairing(map) {
    const to = GROTTOS.map((_, i) => i);
    let any = false;
    for (const [k, v] of Object.entries(map || {})) {
      if (!k.startsWith(GROTTO_KEY)) continue;
      any = true;
      const i = grottoIndex(k.slice(GROTTO_KEY.length)), t = grottoIndex(v);
      if (i < 0 || t < 0) throw new Error(`the seed has a grotto the tracker doesn't know: ${k} → ${v}`);
      to[siteGrotto(i)] = siteGrotto(t);
    }
    if (!any) return null;
    if (new Set(to).size !== GROTTOS.length || to.some((t, i) => !!GROTTOS[i][1] !== !!GROTTOS[t][1])) throw new Error("the seed's grottos don't use every grotto once within its age");
    return to;
  }
  // grotto_shuffle.rs wire(): every way into grotto i (from outside the grottos) leads into grotto to[i] instead, and
  // grotto to[i]'s ways out lead to where grotto i's first way out went. Starts from the world as built (no grottos moved)
  function applyGrottos(w, to) {
    if (!to) return;
    const rooms = GROTTOS.map((g) => { const r = w.rix.get(g[0]); if (r === undefined) throw new Error(`grotto shuffle: the logic has no region ${g[0]}`); return r; });
    const set = new Set(rooms);
    const into = rooms.map((r) => w.exits.map((e, k) => (e.to === r && !set.has(e.from) ? k : -1)).filter((k) => k >= 0));
    const back = rooms.map((r) => w.regions[r].exits.filter((e) => !set.has(w.exits[e].to)));
    into.forEach((x, i) => { if (!x.length) throw new Error(`grotto shuffle: nothing in the logic leads into ${GROTTOS[i][0]}`); if (!back[i].length) throw new Error(`grotto shuffle: ${GROTTOS[i][0]} has no way out`); });
    const home = back.map((b) => w.exits[b[0]].to);
    to.forEach((t, i) => {
      if (t === i) return;
      for (const e of into[i]) w.exits[e].to = rooms[t];
      for (const e of back[t]) w.exits[e].to = home[i];
    });
  }

  // Random start locations (1.0.0-nightly.53, spawn/logic.rs wire): the seed's spawns name a spot per age
  // (spawn/pool.rs SPOTS, data.spawn_spots: spot id -> region); the logic's one exit out of "Child Spawn" /
  // "Adult Spawn" then leads to that region instead of Link's House / the Temple of Time.
  function applySpawns(w, spots, spawns) {
    if (!spawns || !spots) return;
    for (const [age, from] of [["child", "Child Spawn"], ["adult", "Adult Spawn"]]) {
      const id = spawns[age];
      if (!id) continue;
      const to = spots[id], r = w.rix.get(from), t = to && w.rix.get(to);
      if (r === undefined || t === undefined) throw new Error(`the seed starts ${age} Link at ${id}, which the tracker doesn't know`);
      const ex = w.regions[r].exits;
      if (ex.length !== 1) throw new Error(`the logic's ${from} has ${ex.length} exits, expected one`);
      w.exits[ex[0]].to = t;
    }
  }

  // ---------- rolling the dungeon doors (OOTRR entr/logic.rs pick) ----------
  // A seed file lists its dungeon doors, but an Archipelago .apootrr doesn't: OOTRR rolls them from the settings and
  // the seed text whenever it builds the mod (ap/patch.rs check → slice/generate.rs prepare → entr::choose), so the
  // tracker rolls them the same way. data.entr_roll (tools/ootrr-export/entr_export.rs) holds OOTRR's tables: the doors
  // in pool order [name, entry from, entry to, exit from, exit to, blue warp landing], the boss warps [dungeon,
  // warp region], fit[door][dungeon] (layout::ages_fit, pair by pair) and the step count.
  // E: the engine. world: built from the seed's switches as OOTRR builds it (no tracker fixes). free: the shuffled
  // locations (the seed's placements). Returns { door: dungeon } like a seed file's "entrances".
  function doorWires(w, T) {
    const ex = new Map(w.exits.map((x, i) => [x.name, i]));
    const exit = (a, b) => { const i = ex.get(`${a} -> ${b}`); if (i === undefined) throw new Error(`the logic has no exit ${a} -> ${b}`); return i; };
    const reg = (n) => { const i = w.rix.get(n); if (i === undefined) throw new Error(`the logic has no region ${n}`); return i; };
    const D = T.doors, idx = new Map(D.map((d, i) => [d[0], i]));
    return {
      entry: D.map((d) => exit(d[1], d[2])), exit: D.map((d) => exit(d[3], d[4])), inner: D.map((d) => reg(d[2])), outer: D.map((d) => reg(d[4])),
      land: D.map((d) => reg(d[5])), warp: T.warps.map(([dn, from]) => { const d = idx.get(dn); return [d, exit(from, D[d][5])]; }),
    };
  }
  // logic.rs wire(): door `spot` leads into dungeon at[spot]; its way out and its boss's blue warp lead to that door
  function wireDoors(w, x, at) {
    at.forEach((d, spot) => { w.exits[x.entry[spot]].to = x.inner[d]; w.exits[x.exit[d]].to = x.outer[spot]; });
    for (const [d, e] of x.warp) w.exits[e].to = x.land[at.indexOf(d)];
  }
  // boss_souls/pool.rs items(): the souls a seed adds to the pool, which the roll counts as held (generate.rs prepare)
  const SOUL_ITEMS = ["Queen Gohma Soul", "King Dodongo Soul", "Barinade Soul", "Phantom Ganon Soul", "Volvagia Soul", "Morpha Soul", "Bongo Bongo Soul", "Twinrova Soul"];
  function soulItems(switches, data) {
    const v = ((switches || []).find(([k]) => k === "boss_souls") || [])[1];
    const boss = v === "dungeons" ? SOUL_ITEMS : v === "ganon" ? ["Ganondorf Soul"] : v === "all" ? [...SOUL_ITEMS, "Ganondorf Soul"] : [];
    // 1.0.0-nightly.69 enemy souls (generate.rs pooled: enemy_souls::pool::add, before entr::choose): every soul of the
    // seed's grouping is in the pool too (its starting souls are start items), and since the gates' soul rules
    // (slice/enemy_rules.rs, in the tracker from .71) the doors' roll can't reach the goal without them
    const e = ((switches || []).find(([k]) => k === "ootrr_enemy_souls") || [])[1], ES = (data && data.enemy_souls) || {};
    const enemy = e === "true" || e === true ? ES.enemies || [] : e === "regional" ? ES.regional || [] : [];
    // the Gold Skulltula Soul joins the pool the same way (1.0.0-nightly.76, enemy_souls/pool.rs)
    const gold = (switches || []).some(([k, x]) => k === "ootrr_gold_souls" && (x === "true" || x === true)) && ES.gold ? [ES.gold.item] : [];
    return [...boss, ...enemy, ...gold];
  }
  function rollDoors(E, data, world, seedText, free, start, extra) {
    const T = data.entr_roll;
    if (!T) throw new Error("this tracker build has no door roll tables");
    const w = world, x = doorWires(w, T), n = T.doors.length;
    const id = (name) => w.items.find(name);
    // logic.rs have(): every unshuffled location keeps its vanilla item; the shuffled ones' progression items are held
    const fixed = new Array(w.locs.length).fill(null), freeIds = [], prog = [];
    w.locs.forEach((l, k) => { if (l.event !== null) return; const v = data.vanilla[l.name]; if (v !== undefined) { const i = id(v); if (i !== undefined) fixed[k] = i; } });
    for (const name of free) {
      const k = w.lix.get(name);
      if (k === undefined || w.locs[k].event !== null) continue;
      freeIds.push(k);
      if (fixed[k] !== null && w.items.adv[fixed[k]]) prog.push(fixed[k]);
      fixed[k] = null;
    }
    for (const name of extra || []) { const i = id(name); if (i !== undefined) prog.push(i); }
    const keys = [];
    for (const i of prog) {
      const m = /^(?:Boss|Small) Key \((.+)\)$/.exec(w.items.names[i]);
      // (1.0.0-nightly.76 entr/logic.rs key_home: only a key whose home is a dungeon of the logic, so the Treasure
      // Chest Game's keys leave the doors free)
      if (m && !keys.some((k) => k[0] === i) && w.regions.some((r) => r.dungeon === m[1])) keys.push([i, m[1]]);
    }
    const startCounts = Object.entries(start || {}).map(([nm, c]) => [id(nm), c]).filter((p) => p[0] !== undefined);
    const tri = id("Triforce"), real = [];
    w.locs.forEach((l, k) => { if (l.event === null) real.push(k); });
    const search = (items) => new E.Search(w, [...startCounts, ...items.map((i) => [i, 1])]).run(fixed);
    const reach = () => { const s = search(prog); return [tri !== undefined && s.cnt[tri] > 0, real.map((k) => s.locAccess(k))]; };
    const keysFit = () => keys.every(([k, home]) => {
      const p = prog.slice(), at = p.indexOf(k);
      if (at >= 0) { p[at] = p[p.length - 1]; p.pop(); }   // swap_remove
      const s = search(p);
      return freeIds.some((l) => w.regions[w.locs[l].region].dungeon === home && s.locAccess(l));
    });
    let cur = [...Array(n).keys()];
    wireDoors(w, x, cur);
    const [won, base] = reach();
    if (!won) throw new Error("the logic can't reach the goal even before the dungeon entrances move");
    const r = hintRng(`${seedText}/entrances`), tried = new Map();
    for (let step = 0; step < T.steps; step++) {
      const i = r.below(n), k = r.below(n - 1), j = k >= i ? k + 1 : k;
      const next = cur.slice(); [next[i], next[j]] = [next[j], next[i]];
      const key = next.join(",");
      let good = tried.get(key);
      if (good === undefined) {
        good = next.every((d, spot) => T.fit[spot][d]) && (() => {
          wireDoors(w, x, next);
          const [ok, got] = reach();
          return ok && base.every((b, q) => !b || got[q]) && keysFit();
        })();
        tried.set(key, good);
      }
      if (good) cur = next;
    }
    wireDoors(w, x, cur);
    const out = {};
    cur.forEach((d, spot) => { out[T.doors[spot][0]] = T.doors[d][0]; });
    return out;
  }

  // boss_shuffle.rs choose(): which boss each boss door leads to, as OOTRR picks it when it builds the mod (the same
  // pick for a seed file, which lists it, and an Archipelago patch, which doesn't). Run on the world as rollDoors left
  // it (doors wired, lay: the dungeon behind each door). The same checks as the doors (entr/logic.rs): the goal still
  // reached, nothing reachable before lost, every key's dungeon still open. mode: "full" or "age_restricted".
  // Returns the seed file's map ("Boss Door <dungeon>": "<dungeon>"), or null when every try failed.
  function rollBosses(E, data, world, seedText, free, start, extra, lay, mode) {
    const w = world, id = (name) => w.items.find(name);
    const fixed = new Array(w.locs.length).fill(null), freeIds = [], prog = [];
    w.locs.forEach((l, k) => { if (l.event !== null) return; const v = data.vanilla[l.name]; if (v !== undefined) { const i = id(v); if (i !== undefined) fixed[k] = i; } });
    for (const name of free) {
      const k = w.lix.get(name);
      if (k === undefined || w.locs[k].event !== null) continue;
      freeIds.push(k);
      if (fixed[k] !== null && w.items.adv[fixed[k]]) prog.push(fixed[k]);
      fixed[k] = null;
    }
    for (const name of extra || []) { const i = id(name); if (i !== undefined) prog.push(i); }
    const keys = [];
    for (const i of prog) {
      const m = /^(?:Boss|Small) Key \((.+)\)$/.exec(w.items.names[i]);
      // (1.0.0-nightly.76 entr/logic.rs key_home: only a key whose home is a dungeon of the logic, so the Treasure
      // Chest Game's keys leave the doors free)
      if (m && !keys.some((k) => k[0] === i) && w.regions.some((r) => r.dungeon === m[1])) keys.push([i, m[1]]);
    }
    const startCounts = Object.entries(start || {}).map(([nm, c]) => [id(nm), c]).filter((q) => q[0] !== undefined);
    const tri = id("Triforce"), real = [];
    w.locs.forEach((l, k) => { if (l.event === null) real.push(k); });
    const search = (items) => new E.Search(w, [...startCounts, ...items.map((i) => [i, 1])]).run(fixed);
    const reach = () => { const sr = search(prog); return [tri !== undefined && sr.cnt[tri] > 0, real.map((k) => sr.locAccess(k))]; };
    const keysFit = () => keys.every(([k, home]) => {
      const q = prog.slice(), at = q.indexOf(k);
      if (at >= 0) { q[at] = q[q.length - 1]; q.pop(); }
      const sr = search(q);
      return freeIds.some((l) => w.regions[w.locs[l].region].dungeon === home && sr.locAccess(l));
    });
    // wire() puts every boss door back before it moves them: the tracker's applyBosses starts from the world as it is,
    // so each try starts from a copy of the exits
    const snap = w.exits.map((e) => [e.to, e.rule]), lsnap = w.locs.map((l) => l.region), rsnap = w.regions.map((r) => r.locations.slice());
    const reset = () => { w.exits.forEach((e, k) => { e.to = snap[k][0]; e.rule = snap[k][1]; }); w.locs.forEach((l, k) => { l.region = lsnap[k]; }); w.regions.forEach((r, k) => { r.locations = rsnap[k].slice(); }); };
    const [won, base] = reach();
    if (!won) throw new Error("the logic can't reach the goal even before the boss doors move");
    const groups = mode === "age_restricted" ? [BOSSES.map((b, i) => (b[4] ? i : -1)).filter((i) => i >= 0), BOSSES.map((b, i) => (b[4] ? -1 : i)).filter((i) => i >= 0)] : [BOSSES.map((_, i) => i)];
    const r = hintRng(`${seedText}/bosses`);
    for (let t = 0; t < 300; t++) {
      const to = BOSSES.map((_, i) => i);
      for (const g of groups) { const left = g.slice(); for (const i of g) { const k = r.below(left.length); to[i] = left[k]; left[k] = left[left.length - 1]; left.pop(); } }
      if (to.every((v, i) => v === i)) continue;
      applyBosses(E, w, to, data.entr_roll, lay);
      const [ok, got] = reach();
      const good = ok && base.every((b, q) => !b || got[q]) && keysFit();
      if (good) return Object.fromEntries(to.map((v, i) => [BOSS_DOOR + BOSSES[i][0], BOSSES[v][0]]));
      reset();
    }
    reset();
    return null;
  }

  // ---------- OOTRR 1.0's gossip stone hints (hints/mix.rs, from 1.0.0-nightly.40) ----------
  // 40 stones share: Way of the Hero areas (an area holding something the playthrough needs, two stones each),
  // foolish areas (shuffled spots holding nothing the logic values, two each), important items (the first three on
  // two stones), junk items and jokes, topped up in turns, all shuffled by "<seed>/hints", then spread so two
  // copies of a hint never stand in one area. Way of the Hero and foolish come from OOTRR's playthrough
  // (spoiler.rs): a seed it can't beat (an Archipelago slot, or a seed OOTRR's rebuild can't finish) has neither.
  // E: the engine. Returns [{ stone, item, place, text, kind }] (item and place for item hints).
  function hintMix(E, data, sd) {
    const H = data.hints, M = H && H.mix;
    if (!M || !sd || (sd.vals && sd.vals.gossip_hints === false)) return [];
    const K = { ...(H.kinds || {}) }, N = M.n;
    // An Archipelago seed (ap/build.rs): another player's item at one of our spots is a label OOTRR registers as an
    // item (kind "Item", valued when it's progression) and names "Ami's Boomerang"; our items that other worlds hold
    // are hinted in "Ami's world". Labels here are per spot (OOTRR's "AP: <key>" are one per item too).
    const plain = (t) => { let x = String(t).replace(/[{}\\|]|[\u0000-\u001f\u007f]/g, " ").split(/\s+/).filter(Boolean).join(" "); return [...x].length <= 40 ? x : [...x].slice(0, 37).join("") + "..."; };
    const shownAs = {}, placed = { ...sd.placements };
    // 1.0.0-nightly.20261204.43 (frost.rs plain, mix.rs junk): an Ice Trap's spot holds a Rupee (1) for the hints, and
    // no junk hint names it. Before, the hints saw the item the trap looked like (the stones read from the mod show it)
    const cold = new Set();
    if (!olderThan(sd.generator, NIGHTLY43)) for (const [loc, it] of Object.entries(placed)) if (it === "Ice Trap") { placed[loc] = "Rupee (1)"; cold.add(loc); }
    const apHint = sd.ap && sd.ap.hint;
    if (apHint) for (const [loc, f] of Object.entries(apHint.foreign)) {
      const label = f.label;
      placed[loc] = label; K[label] = ["Item", f.progression ? 1 : 0, null]; shownAs[label] = `${plain(f.player)}'s ${plain(f.item)}`;
    }
    const kindOf = (item) => K[item] || null;   // [kind, adv, dungeon]
    // seeds before 1.0.0-nightly.53 keep the areas they were hinted with (H.old53: the changed ones, old prefixes)
    const n53 = !olderThan(sd.generator, NIGHTLY53), O = !n53 && H.old53;
    // 1.0.0-nightly.76 (hints/area.rs area_in): a check in a boss room is told in the dungeon whose boss door leads
    // there, one in a grotto in the area of the hole that leads there (the seed's own "Boss Door X" / "Grotto X")
    const RM = !olderThan(sd.generator, NIGHTLY76) && H.rooms, ent = sd.entrances || {}, n82 = !olderThan(sd.generator, NIGHTLY82);
    const roomArea = (loc) => {
      const room = RM && (RM.rooms[loc] || (n82 && RM.rooms82 && RM.rooms82[loc]));
      if (!room) return undefined;
      const b = RM.boss.findIndex(([r]) => r === room);
      if (b >= 0) {
        const door = Object.keys(ent).find((k) => k.startsWith(BOSS_DOOR) && ent[k] === BOSSES[b][0]);
        const i = door ? BOSSES.findIndex((x) => x[0] === door.slice(BOSS_DOOR.length)) : b;
        return i >= 0 && RM.boss[i][1] ? RM.boss[i][1] : undefined;
      }
      const hole = Object.keys(ent).find((k) => k.startsWith("Grotto ") && String(ent[k]).toLowerCase() === room.toLowerCase());
      if (!hole) return undefined;
      const g = RM.grotto.find(([n]) => n.toLowerCase() === hole.slice(7).toLowerCase());
      return g && g[1] ? g[1] : undefined;
    };
    const areaOf = (loc) => {
      const ra = roomArea(loc);
      if (ra !== undefined) return ra;
      if (O && O.areas[loc] !== undefined) return O.areas[loc];
      if (H.areas[loc] !== undefined) return H.areas[loc];
      const p = (O ? O.prefixes : H.prefixes).find(([pre]) => loc.startsWith(pre)); return p ? p[1] : null;
    };
    const itemText = (name) => {
      if (shownAs[name] !== undefined) return shownAs[name];
      let n = name === "Ice Trap" ? "Rupee (1)" : name;
      n = (H.shown[n] || n).replace(" (Out of Logic)", "").replace(" (Treasure Chest Game)", "");
      return n.startsWith("Progressive ") ? `a ${n}` : `the ${n}`;
    };
    const told = (item) => { const k = kindOf(item); return !!k && !!k[1] && !M.skip.includes(k[0]) && !M.minor.includes(item); };
    const norm = (t) => String(t).replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
    // 1.0.0-nightly.53 hints/area.rs canon / of_text: a spelling of a place to its area
    const akey = (t) => { const k = norm(t); return k.startsWith("the") ? k.slice(3) : k; };
    const canon = (t) => { const k = akey(t); const r = (H.names || []).find(([n, o]) => akey(n) === k || o.some((x) => akey(x) === k)); return r ? r[0] : null; };
    const ofText = (t) => { const c = canon(t); if (c) return c; const p = H.prefixes.find(([pre]) => `${t} `.startsWith(pre)); return p ? p[1] : null; };
    // mix.rs: what a bush, a fairy spot or a shop shelf always gives, and the bottle deeds, are no find (FIXTURES, DEEDS)
    const fixture = (item, k) => ["Drop", "Event", "Shop"].includes(k[0]) || ["Deliver Letter", "Sell Big Poe"].includes(item);
    // mix.rs home: the area a dungeon item belongs to, its dungeon or the place in its name's brackets
    const home = (item, k) => {
      const m = / \(([^()]*)\)$/.exec(item), inner = k[2] || (m ? m[1] : null);
      if (!inner) return null;
      return inner === "Treasure Chest Game" ? canon("Market") : ofText(inner);
    };
    const leads = (item, place) => {
      const k = kindOf(item);
      if (!k) return true;
      if (n53 && fixture(item, k)) return false;
      if (["Map", "Compass", "Token"].includes(k[0])) return false;
      if (M.local.includes(k[0])) {
        if (n53) { const h = home(item, k); return !!h && canon(place) !== h; }
        if (!k[2]) return false; let dn = norm(k[2]); if (dn === "ganonscastle") dn = "ganons"; return !norm(place).includes(dn);
      }
      return true;
    };
    // mix.rs valuable(item, place) (nightly.53): anything the logic can ask for, a dungeon's own keys only away from it
    const valuable = (item, place) => {
      const k = kindOf(item);
      if (!k) return true;
      if (!n53) return !!k[1] && !M.skip.includes(k[0]) && !M.minor.includes(item);
      if (!k[1] || fixture(item, k) || M.minor.includes(item)) return false;
      if (M.local.includes(k[0])) return leads(item, place);
      return !M.skip.includes(k[0]);
    };
    const locs = Object.keys(placed).sort(byteOrder);
    // 1.0.0-nightly.69 enemy souls (enemy_souls::is_item: either grouping's souls)
    // enemy_souls::is_item: every soul, the Gold Skulltula's (1.0.0-nightly.76) too
    const ES = data.enemy_souls || {}, isSoul = (i) => (ES.enemies || []).includes(i) || (ES.regional || []).includes(i) || (!!ES.gold && ES.gold.item === i);
    // enemy_insanity::check::is_check (1.0.0-nightly.71): an enemy's own item spot ("… Enemy 3") is never a junk hint, nor an
    // item hint in a seed without souls (hints.rs candidates; mix.rs regular_candidates doesn't skip them). The user,
    // 2026-12-19: a seed with Shuffle Enemy Items had 26 junk candidates too many, so every stone said something else
    const e71 = !olderThan(sd.generator, NIGHTLY71), enemySpot = (loc) => { const i = loc.lastIndexOf(" Enemy "); return e71 && i > 0 && /^\d+$/.test(loc.slice(i + 7)); };
    const hasSouls = Object.values(placed).some(isSoul) || ((apHint && apHint.away) || []).some(([i]) => isSoul(i));
    // hints.rs candidates (mix.rs regular_candidates: never a soul)
    const items = [], seenI = new Set();
    for (const loc of locs) {
      const item = placed[loc];
      if (!told(item) || isSoul(item) || (!hasSouls && enemySpot(loc))) continue;
      const place = areaOf(loc); if (place === null) continue;
      const key = `${item}\u0000${place}`; if (seenI.has(key)) continue; seenI.add(key);
      items.push({ item: itemText(item), name: item, place });
    }
    for (const [item, player] of (apHint && apHint.away) || []) {
      const place = `${plain(player)}'s world`;
      if (!told(item) || isSoul(item)) continue;
      const key = `${item}\u0000${place}`; if (seenI.has(key)) continue; seenI.add(key);
      items.push({ item: itemText(item), name: item, place });
    }
    // mix.rs junk
    const junk = [], seenJ = new Set();
    for (const loc of locs) {
      if (cold.has(loc) || enemySpot(loc)) continue;
      const item = placed[loc], k = kindOf(item);
      if (!k || k[1] || !M.junk_kinds.includes(k[0]) || M.not_junk.includes(item) || item.startsWith("Buy ")) continue;
      const place = areaOf(loc); if (place === null) continue;
      const h = { item: itemText(item), name: item, place }, key = `${h.item}\u0000${place}`;
      if (seenJ.has(key)) continue; seenJ.add(key); junk.push(h);
    }
    // (the playthrough takes no draws, so it can come first: the souls the playthrough needs are hinted before the rest)
    const areas = hintAreas(E, data, sd, areaOf, valuable, leads, n53);
    // mix.rs soul_candidates: each placed soul by its area, those at a required spot first
    const needS = [], restS = [], seenS = new Set(), req = hintAreas.requiredLocs || new Set();
    if (hasSouls) {
      for (const loc of locs) {
        const item = placed[loc];
        if (!isSoul(item)) continue;
        const place = areaOf(loc); if (place === null) continue;
        const key = `${item}\u0000${place}`; if (seenS.has(key)) continue; seenS.add(key);
        (req.has(loc) ? needS : restS).push({ item: itemText(item), name: item, place });
      }
      for (const [item, player] of (apHint && apHint.away) || []) {
        const place = `${plain(player)}'s world`;
        if (!isSoul(item)) continue;
        const key = `${item}\u0000${place}`; if (seenS.has(key)) continue; seenS.add(key);
        restS.push({ item: itemText(item), name: item, place });
      }
    }
    const rng = hintRng(`${sd.seed}/hints`);
    const varied = (v) => { rng.shuffle(v); const seen = new Set(), first = [], rest = []; for (const h of v) (seen.has(h.item) ? rest : (seen.add(h.item), first)).push(h); return [...first, ...rest]; };
    const itemsV = varied(items), soulsV = hasSouls ? [...varied(needS), ...varied(restS)] : [], junkV = varied(junk);
    hintMix.last = { areas, items: itemsV.length, junk: junkV.length, required: hintAreas.required };
    // mix.rs mix
    const hero = areas.hero.slice(), fool = areas.fool.slice(), jokes = M.jokes.slice();
    rng.shuffle(hero); rng.shuffle(fool); rng.shuffle(jokes);
    const said = {
      hero: (p) => ({ kind: "hero", place: p, text: `They say that ${p} is on the way of the hero.` }),
      fool: (p) => ({ kind: "fool", place: p, text: `They say that clearing ${p} is a foolish choice.` }),
      item: (h) => ({ kind: "item", item: h.name, place: h.place, text: `They say that ${h.item} lies in ${h.place}.` }),
      joke: (t) => ({ kind: "joke", text: t }),
    };
    const iter = (arr, f) => { let i = 0; return { next: () => (i < arr.length ? f(arr[i++]) : null) }; };
    const qHero = iter(hero, said.hero), qFool = iter(fool, said.fool), qItems = iter(itemsV, said.item), qSouls = iter(soulsV, said.item), qJunk = iter(junkV, said.item), qJokes = iter(jokes, said.joke);
    const slots = H.stones.length, rows = [];
    let room = slots;
    const add = (s, copies) => { const n = Math.min(copies, room); if (n > 0) { room -= n; rows.push([s, n]); } };
    const take = (q, k, copies) => { for (let i = 0; i < k; i++) { const s = q.next(); if (!s) break; add(s, typeof copies === "function" ? copies(i) : copies); } };
    take(qHero, N.HERO, N.COPIES); take(qFool, N.FOOL, N.COPIES);
    take(qItems, N.ITEMS, (i) => (i < N.DOUBLED ? N.COPIES : 1));
    take(qSouls, N.SOULS ?? 3, 1);
    take(qJunk, N.JUNK, 1); take(qJokes, N.JOKES, 1);
    while (room > 0) {
      let any = false;
      for (const [q, copies] of [[qHero, N.COPIES], [qFool, N.COPIES], [qJunk, 1], [qJokes, 1], [qItems, 1], [qSouls, 1]]) { const s = q.next(); if (s) { any = true; add(s, copies); } }
      if (!any) break;
    }
    for (const r of rows) { if (room === 0) break; if (r[1] < N.COPIES) { r[1]++; room--; } }
    const out = rows.flatMap(([s, n]) => Array(n).fill(s));
    const toldN = out.length;
    while (toldN > 0 && out.length < slots) out.push(out[out.length % toldN]);
    rng.shuffle(out);
    // mix.rs spread: one hint per stone label (sorted), two copies of a hint never in one area
    if (!out.length) return [];
    const labels = H.stones, n = labels.length;
    const hs = Array.from({ length: n }, (_, i) => out[i % out.length]);
    const area = (l) => { const x = l.startsWith("GOSSIP_") ? l.slice(7) : l, i = x.lastIndexOf("_"); return i < 0 ? x : x.slice(0, i); };
    const clash = (i) => { for (let k = 0; k < n; k++) if (k !== i && hs[k].text === hs[i].text && area(labels[k]) === area(labels[i])) return true; return false; };
    for (let i = 0; i < n; i++) {
      if (!clash(i)) continue;
      for (let j = 0; j < n; j++) {
        if (hs[j].text === hs[i].text) continue;
        [hs[i], hs[j]] = [hs[j], hs[i]];
        if (!clash(i) && !clash(j)) break;
        [hs[i], hs[j]] = [hs[j], hs[i]];
      }
    }
    return labels.map((stone, i) => ({ stone, ...hs[i] }));
  }
  // mix.rs areas → sort_areas, with OOTRR's playthrough (spoiler.rs): spheres from the start, then from the last
  // sphere back each location's item taken away and kept as required when the seed can't be beaten without it.
  // 1.0.0-nightly.85 gated 114 checks by age and took out 7 enemy spots on lava (DMC Central Nearby Enemy 1-4, Fire
  // Temple Boulder Maze Upper Enemy 2-4). A seed made before it was played through, and its hints picked, without
  // either. data.hints.old85: rules = [old, new] rule of each gated check (the old one goes back where a location
  // still has the new one, base regions and the switches' patches, so a switch's own change stays); gone = each
  // removed spot with its check, hash and rule, and the name it came after in each list (the picker's order);
  // newTerms = the kill gates .85 added (by index); spots = [old, new] of the enemy spots whose rule changed;
  // switchHelpers = [old, new] of the switch helpers it changed
  const OLD85 = new WeakMap();
  function withOld85(data) {
    if (OLD85.has(data)) return OLD85.get(data);
    const O = data.hints.old85.rules || {}, G = data.hints.old85.gone || {}, NT = data.hints.old85.newTerms || {}, SP = data.hints.old85.spots || {};
    const fixL = (l) => { let o = null; for (const [n, r] of Object.entries(l || {})) { const e = O[n.split(" @ ")[0]]; if (e && r === e[1]) (o = o || { ...l })[n] = e[0]; } return o || l; };
    const regions = (data.regions || []).map((r) => (r.l ? { ...r, l: fixL(r.l) } : r));
    const patches = {};
    for (const [k, v] of Object.entries(data.patches || {})) {
      const nv = {}; for (const [rn, rv] of Object.entries(v || {})) nv[rn] = rv && rv.l ? { ...rv, l: fixL(rv.l) } : rv; patches[k] = nv;
    }
    // helpers a switch turns on whose rule .85 changed (Big Octo also asks for the Shabom Soul with enemy kill rules)
    const SH = data.hints.old85.switchHelpers || {}, switch_helpers = { ...data.switch_helpers };
    for (const [sw, hs] of Object.entries(SH)) if (switch_helpers[sw]) {
      const h = { ...switch_helpers[sw] }; for (const [k, [o, n]] of Object.entries(hs)) if (h[k] === n) h[k] = o; switch_helpers[sw] = h;
    }
    const out = { ...data, regions, patches, switch_helpers };
    const es = data.enemy_static, names = Object.keys(G);
    if (es) {
      const after = (list, n, prev) => { const i = prev === null ? 0 : list.indexOf(prev) + 1; list.splice(i > 0 || prev === null ? i : list.length, 0, n); };
      const spots = {}, modes = {};
      for (const [m, obj] of Object.entries(es.spots || {})) {
        const ks = Object.keys(obj), add = {};
        for (const n of names) if (G[n].spots && G[n].spots[m] && !(n in obj)) { after(ks, n, G[n].spots[m][0]); add[n] = G[n].spots[m][1]; }
        // spots whose rule .85 changed (8 regional ones now ask for their soul): the old rule, if still the new one
        const sp = SP[m] || {};
        spots[m] = {}; for (const k of ks) spots[m][k] = k in obj ? (sp[k] && JSON.stringify(obj[k]) === JSON.stringify(sp[k][1]) ? sp[k][0] : obj[k]) : add[k];
      }
      for (const [m, ls] of Object.entries(es.modes || {})) {
        const l2 = ls.slice(); for (const n of names) if (G[n].modes && m in G[n].modes && !l2.includes(n)) after(l2, n, G[n].modes[m]); modes[m] = l2;
      }
      const hashes = { ...(es.hashes || {}) }, checks = { ...data.checks };
      for (const n of names) { if (G[n].hash && !(n in hashes)) hashes[n] = G[n].hash; if (!checks[n]) checks[n] = G[n].check; }
      // kill gates new in .85 (the False Door in front of the Spirit Temple Boss Key Chest)
      const terms = {};
      for (const [m, ls] of Object.entries(es.terms || {})) terms[m] = Array.isArray(ls) && NT[m] ? ls.filter((_, i) => !NT[m].includes(i)) : ls;
      out.enemy_static = { ...es, spots, modes, hashes, terms }; out.checks = checks;
    }
    OLD85.set(data, out);
    return out;
  }
  function hintAreas(E, data, sd, areaOf, valuable, leads, n53) {
    if (olderThan(sd.generator, NIGHTLY85) && data.hints && data.hints.old85) data = withOld85(data);
    const none = { hero: [], fool: [] };
    hintAreas.required = []; hintAreas.requiredLocs = new Set();
    let w;
    const shops = Object.entries(sd.shops || {}), vanilla = { ...data.vanilla };
    try {
      if (shops.length) {
        // shops/seed.rs layout + shops/logic.rs world: each shelf holds its layout's item (a deal its pool item),
        // and its rule gains the wallet for the price, and a bottle or King Dodongo for some goods (not on a deal)
        const S = data.hints.mix.shop || { bottle: [], bombs: [] }, extra = new Map();
        for (const [loc, e] of shops) {
          vanilla[loc] = e.deal ? e.pool : e.item;
          const more = [priceRule(e.price), !e.deal && S.bottle.includes(e.item) ? "has_bottle" : null, !e.deal && S.bombs.includes(e.item) ? "'Dodongos Cavern Cleared'" : null].filter(Boolean);
          if (more.length) extra.set(loc, more);
        }
        const regions = E.buildWorld.patched(data, patchesOf(sd.switches)).map((r) => {
          if (!r.l || !Object.keys(r.l).some((n) => extra.has(n))) return r;
          const l = { ...r.l };
          for (const n of Object.keys(l)) if (extra.has(n)) l[n] = `(${String(l[n]).trim()}) and ${extra.get(n).join(" and ")}`;
          return { ...r, l };
        });
        w = E.buildWorld({ ...data, regions }, applySwitches(data.settings, sd.switches), []);
      } else {
        // the vanilla shelves keep their rules (wallet for the price, bottle, Bombchus) in OOTRR's world since
        // 1.0.0-nightly.47 (slice/logic.rs world_with); older seeds' playthroughs ran without them
        const loc_fixes = olderThan(sd.generator, NIGHTLY47) ? {} : { ...((sd.vals && sd.vals.shuffle_child_wallet === true && data.shop_rules_cw) || data.shop_rules || {}) };
        w = E.buildWorld({ ...data, loc_fixes }, applySwitches(data.settings, sd.switches), patchesOf(sd.switches));
      }
      { const lay = applyEntrances(w, data.entrances, dungeonDoors(sd.entrances), data.entr_roll); applyBosses(E, w, bossPairing(sd.entrances), data.entr_roll, lay, sd.generator); applyGrottos(w, grottoPairing(sd.entrances)); }
      applySpawns(w, data.spawn_spots, sd.spawns);
    } catch (e) { return none; }
    const id = (n) => w.items.find(n), tri = id("Triforce");
    const real = []; w.locs.forEach((l, k) => { if (l.event === null) real.push(k); });
    // starts.rs rebuild: vanilla items, then the seed's placements
    const place = new Array(w.locs.length).fill(null);
    for (const k of real) { const v = vanilla[w.locs[k].name]; if (v !== undefined) { const i = id(v); if (i !== undefined) place[k] = i; } }
    // 1.0.0-nightly.53 (slice/edit.rs build_for_with → key_rings::prepare): the mod build hands the hints a seed whose
    // keyrings read as one plain small key, so with keyrings placed its playthrough can't win and the stones get no
    // Way of the Hero or foolish hints. The tracker follows the game's stones.
    const placed = {};
    // From 1.0.0-nightly.76 (f2cdf21c, hints/mix.rs areas: key_rings::whole) the hints read the rings as rings again,
    // so a keyring seed's stones get their Way of the Hero and foolish hints
    const ringsPlain = n53 && olderThan(sd.generator, NIGHTLY76);
    for (const [loc, item] of Object.entries(sd.placements)) placed[loc] = ringsPlain && /^Small Key Ring \(/.test(item) ? item.replace("Small Key Ring (", "Small Key (") : item;
    for (const [loc, item] of Object.entries(placed)) { const k = w.lix.get(loc), i = id(item); if (k !== undefined && i !== undefined && w.locs[k].event === null) place[k] = i; }
    // 1.0.0-nightly.79 (triforce.rs gift_key, called by starts.rs rebuild): when the last needed Triforce piece gives
    // Ganon's Boss Key, the rebuilt seed holds it on the gift spot again (the file never lists it), so its
    // playthrough beats the seed and the stones get Way of the Hero hints
    { const h = !olderThan(sd.generator, NIGHTLY79) && triforceHunt(sd.vals), k = w.lix.get(GIFT_LOC), i = id("Boss Key (Ganons Castle)");
      if (h && h.key && k !== undefined && i !== undefined && !(GIFT_LOC in placed)) place[k] = i; }
    const start = Object.entries(sd.start || {}).map(([nm, c]) => [id(nm), c]).filter((p) => p[0] !== undefined);
    // the goal (Search::won): the Triforce, or with Triforce Hunt the needed pieces (1.0.0-nightly.20261204.43)
    const goal = goalOf(w, sd.vals);
    const wins = (pl) => { const s = new E.Search(w, start).run(pl); return goal((i) => s.cnt[i] || 0); };
    // spheres_of: events count at once, a location's item from the next sphere on
    const none0 = new Array(w.locs.length).fill(null), got = new Uint8Array(w.locs.length), spheres = [];
    const have = start.slice();
    let won = false;
    for (;;) {
      const s = new E.Search(w, have).run(none0);
      if (goal((i) => s.cnt[i] || 0)) { won = true; break; }
      const found = real.filter((k) => !got[k] && s.locAccess(k));
      if (!found.length) break;
      const added = new Map();
      for (const k of found) { got[k] = 1; if (place[k] !== null) { have.push([place[k], 1]); added.set(place[k], (added.get(place[k]) || 0) + 1); } }
      spheres.push(found);
      // spheres_of: s.won() right after the sphere's items are added to what the search held
      if (goal((i) => (s.cnt[i] || 0) + (added.get(i) || 0))) { won = true; break; }
    }
    if (!won) return none;
    const keep = place.slice(), required = new Set();
    for (let a = spheres.length - 1; a >= 0; a--) for (let b = spheres[a].length - 1; b >= 0; b--) {
      const l = spheres[a][b], it = keep[l];
      if (it === null || !w.items.adv[it]) continue;   // taking nothing (or an item the logic ignores) changes nothing
      keep[l] = null;
      if (!wins(keep)) { keep[l] = it; required.add(l); }
    }
    hintAreas.required = [...required].map((k) => `${w.locs[k].name}=${w.items.names[keep[k]]}`);
    hintAreas.requiredLocs = new Set([...required].map((k) => w.locs[k].name));
    // spoiler.rs pivotal (nightly.53): of the required, only those the seed cannot be won without, with every other
    // item where it lies, put their area on the way of the hero
    let hero = required;
    if (n53) {
      hero = new Set();
      const rest = place.slice();
      for (const l of required) { const it = rest[l]; rest[l] = null; if (!wins(rest)) hero.add(l); rest[l] = it; }
    }
    // mix.rs sort_areas: what area_in can't place, the seed's own world places (area::atlas). Only enemy item spots
    // need it ("Hyrule Field Enemy 40"; exported by hint_rooms.rs, 1.0.0-nightly.71+)
    const atlas = (data.hints.rooms && data.hints.rooms.atlas) || {}, areaOfH = (n) => { const a = areaOf(n); return a !== null ? a : atlas[n] !== undefined ? atlas[n] : null; };
    const by = new Map(), covered = new Set();
    const tally = (a) => { if (!by.has(a)) by.set(a, { shuffled: 0, valuable: false, hero: false }); return by.get(a); };
    for (const k of real) {
      const name = w.locs[k].name, ar = areaOfH(name);
      if (ar === null) continue;
      covered.add(name);
      const t = tally(ar);
      if (name in placed) t.shuffled++;
      const item = name in placed ? placed[name] : place[k] !== null ? w.items.names[place[k]] : null;
      if (item === null) continue;
      const need = required.has(k);
      // nightly.53: a dungeon reward left with its boss is no find (mix.rs REWARD)
      const left = n53 && !(name in placed) && (data.hints.kinds[item] || [])[0] === "DungeonReward";
      t.valuable = t.valuable || need || (!left && valuable(item, ar));
      t.hero = t.hero || (hero.has(k) && leads(item, ar));
    }
    for (const [name, item] of Object.entries(placed)) {
      if (covered.has(name)) continue;
      const ar = areaOfH(name);
      if (ar !== null) { const t = tally(ar); if (n53) t.shuffled++; t.valuable = t.valuable || valuable(item, ar); }
    }
    const keys = [...by.keys()].sort(byteOrder);
    return { hero: keys.filter((a) => by.get(a).hero), fool: keys.filter((a) => !by.get(a).valuable && by.get(a).shuffled >= data.hints.mix.n.FOOL_SPOTS) };
  }

  // Corrections the tracker makes to OOTRR's logic (still needed in 0.8.2), where it lets you do something the game doesn't.
  // vals: the seed's (or manual) setting values. Returns a copy of data for Engine.buildWorld.
  //  1. Shops left vanilla: OOTRR adds a shop item's own requirements (a bottle for potions, fish, bugs,
  //     Poes, fairies and Blue Fire; a wallet for the price; its bomb rule for Bombchus) only when shops are
  //     shuffled (shops/logic.rs extra()). Without them the logic buys Bugs with no bottle and plants them
  //     at the bean patch Gold Skulltulas. The same rules, from OOTRR's own table, apply to the vanilla shelves.
  //  2. "Bombchus in logic (experimental)": Bombchus count without a Bomb Bag, which OOTRR's own note says
  //     didn't work in its test; the game needs a Bomb Bag. found_bombchus asks for one. Only for seeds before
  //     1.0.0-nightly.40: from .40 the Bombchu Bag is its own pouch and Bombchus work without a Bomb Bag, so
  //     OOTRR's rule (Bombs = Bomb_Bag or Bombchus with the bag) stands (the user, 2026-12-05: the Fire Temple
  //     Big Lava Room Blocked Door Chest stayed out of logic with the Bombchu Bag)
  const FIXES = [
    "Shop items that need a bottle, a bigger wallet or OOTRR's Bombchu rule require them on every shelf that keeps its normal item (OOTRR only adds these to shuffled shelves), so Bugs from a Potion Shop need a bottle.",
    "Bombchus need a Bomb Bag, even with Bombchus in logic (experimental) on (seeds before 1.0.0-nightly.40, which have no Bombchu Bag).",
    "GC Rolling Goron as Adult is adult only: OOTRR's rule only asks that he was stopped, so it let child collect the prize too.",
    "Kak Anju Trade Pocket Cucco is adult only: OOTRR's rule is the 'Cojiro Access' event, which either age can use once it has happened.",
    "LW Trade Cojiro and LW Trade Odd Potion are adult only: OOTRR's rules are trade events ('Odd Mushroom Access', 'Poachers Saw Access') either age can use once they have happened.",
    "Adult trade quest checks need the trade item you hand in there (Pocket Egg, Cojiro, Odd Mushroom, Odd Potion, Poacher's Saw, Broken Sword, Prescription, Eyeball Frog, Eyedrops), found or marked: OOTRR's logic assumes the chain from the vanilla trades.",
    "Market Bombchu Bowling Bombchus needs nothing: the alley lends you its own Bombchus. OOTRR asks for Bombchus of your own (found_bombchus).",
    "HF Ocarina of Time Item and Song from Ocarina of Time need no Ocarina when Zelda's Escape is Not Required. OOTRR asks for an Ocarina.",
    "HF GS Lone Tree East of LLR can be taken by child or adult Link, adult with a weapon of his own (a sword, the Hammer, Bombs, the Bow or Din's Fire). OOTRR has it child only.",
    "Spirit Temple Early Adult Right Chest needs Song of Time as well as the room's silver rupees.",
    "Spirit Temple GS Boulder Room doesn't need Song of Time. OOTRR has it needing it.",
    "Ganons Castle Shadow Trial Front Chest can also be reached with the Bow (OOTRR's coming fix).",
    "GF GS Top Floor needs no Gerudo Membership Card (OOTRR's strict Skulltula rules guess it does).",
    "Kak Impas House Cow is played to from the back room only (Kak Impas House Back, like the Freestanding PoH). OOTRR also allows the front room.",
    "Water Temple Map Chest needs no Zelda's Lullaby.",
    "Child can go into the HF South Gossip Stone Grotto once adult has opened it (with the Hammer or Bombs).",
    "Death Mountain Summit can't be reached on the Death Mountain bean plant (OOTRR: adult with a planted or pre-planted bean).",
    "Spirit Temple Child Climb North Chest is child only (OOTRR also lets adult take it).",
    "LH Adult Lakebed Water Temple Gate Blue Rupee and its four Green Rupees need the Iron Boots or the Silver Scale (OOTRR: the Iron Boots for the Green Rupees, nothing for the Blue Rupee).",
    "LLR Tower Vines GS can be taken by both ages: the Boomerang as child, the Hookshot as adult (OOTRR: Boomerang only).",
    "Bottom of the Well Basement Silver Rupee Behind Rocks (OOTRR: ... Ladders Top) is behind rocks you blow up, so it needs explosives. OOTRR has it with no requirement.",
  ];
  // rules the tracker uses instead of OOTRR's (confirmed in game)
  const OWN_RULES = {
    // (KF West Ledge Chest: 20261123.5 has its own bean route, is_adult and here(can_plant_bean), in the Lost
    // Woods; the tracker follows OOTRR's updated rule)
    // (DMC Below Fire Temple Entrance Green Rupee 1 and Red Rupee, were DMC Fire Temple Entrance ...: the Longshot, the
    // user 2026-11-19/22 and 12-10; 1.0.0-nightly.69 has is_adult and can_use(Longshot) for both, so ours are dropped)
    // (HF Grotto Near Zora River Green Rupee 1-3, our HF East Rupee Grotto: 0.9.0-nightly.20261125.9 put them in a
    // grotto region of their own that needs can_open_bomb_grotto, so OOTRR's logic covers the explosive)
    // confirmed in game 2026-11-21: won with the game's rental Bombchus and no Bomb Bag or Bombchus of your own
    // (OOTRR: found_bombchus; in 0.8 the alley is open from the start, the First and Second Prize are already True)
    "Market Bombchu Bowling Bombchus": "True",
    // the user, 2026-12-10: the Boomerang gets the Watchtower skulltula too (OOTRR: Slingshot or has_bombchus or the
    // trick with Sticks or the Kokiri Sword)
    "Kak GS Watchtower": "is_child and can_get_night_gs and (Slingshot or Boomerang or has_bombchus or (logic_kakariko_tower_gs and (Sticks or Kokiri_Sword)))",
    // the user, 2026-12-10: child gets the Colossus tree skulltula with the Boomerang (OOTRR: can_use(Longshot), adult only)
    "Colossus GS Tree": "can_get_night_gs and (can_use(Longshot) or can_use(Boomerang))",
    // the user, 2026-12-06 (watched live): playing Song of Storms to the frogs on its own gives this check's item
    // (OOTRR: all six frog songs, the original's ocarina game)
    "ZR Frogs Ocarina Game": "is_child and can_play(Song_of_Storms)",
    // the user, 2026-12-06: a Bombchu stops the rolling Goron too (OOTRR: is_child and Bomb_Bag)
    "GC Rolling Goron as Child": "is_child and (Bomb_Bag or has_bombchus)",
    // (DMT GS Bean Patch: a Strength upgrade, not Bombs, the user 2026-12-06; 1.0.0-nightly.69's rule is
    // (Progressive_Strength_Upgrade, 1), so the tracker follows OOTRR's)
    // (Graveyard Heart Piece Grave Chest: no Sun's Song, the user 2026-11-25; OOTRR made it True in
    // 0.9.0-nightly.20261128.27, so ours is dropped)
    // the user, 2026-11-26: with Zelda's Escape Not Required (the Ocarina of Time waiting in the moat from the start),
    // neither needs an Ocarina in hand. OOTRR asks for one either way (open_world.rs: "the Ocarina of Time cutscene
    // needs an ocarina in hand"); its rule stays for the other Zelda's Escape settings
    "HF Ocarina of Time Item": "is_child and (door_of_time_escape == 'moat' or (story_stones and Ocarina))",
    "Song from Ocarina of Time": "is_child and (door_of_time_escape == 'moat' or (story_stones and Ocarina))",
    // the user 2026-11-22: shown as HF GS Tree By KF, a Hyrule Field tree either age can bonk (OOTRR: is_child and can_bonk)
    // (0.9.0-nightly.20261125.9 renamed it from LLR GS Rain Shed and moved it to Hyrule Field, still child only).
    // The user, 2026-12-13: adult needs a weapon of his own for the Skulltula that drops (adult_attack: no Sticks)
    "HF GS Lone Tree East of LLR": "can_bonk and (is_child or adult_attack)",
    // (the six DMT rupees by the Song of Storms grotto: 0.9.0-nightly.20261125.9 names them DMT Storms Grotto ... and
    // puts them in the DMT Storms Grotto region, which needs can_open_storm_grotto, as the user found 2026-11-23)
    // (Spirit Temple's child area past the metal bridges: OOTRR's 0.9.0-nightly.20261127.23 region rule now needs the
    // Boomerang or the Early Torches silver rupees, so our Boomerang rules for its checks are dropped)
    // 2026-11-26, players' reports via the user: the chest needs Song of Time as well (OOTRR: the room's five silver
    // rupees only; it was Spirit Temple Early Adult Right Chest before 1.0.0-nightly.71)
    "Spirit Temple Early Adult Side Silver Rupees Chest": "(Silver_Rupee_Spirit_Temple_Adult_Boulders, 5) and can_play(Song_of_Time)",
    // the user, 2026-11-26: the Bow reaches it too; OOTRR will be fixing it (OOTRR: no Bow). Drop once it lands
    "Ganons Castle Shadow Trial Front Chest": "is_child or can_use(Fire_Arrows) or Hookshot or Hover_Boots or can_play(Song_of_Time) or Bow",
    // the user 2026-11-27 and again 2026-12-13: no Song of Time once in the room (OOTRR made it True in .27, then put
    // can_play(Song_of_Time) back; OOTRR now: (can_play(Song_of_Time)) and armed_any)
    "Spirit Temple GS Boulder Room": "armed_any",
    // (Bottom of the Well Front Center Crawl Underwater Chest, was ... Bombable Chest: Zelda's Lullaby, no explosives, the
    // user 2026-11-28; 1.0.0-nightly.69 has is_child and can_play(Zeldas_Lullaby), so the tracker follows OOTRR's)
    // the user, 2026-11-28: taken without Zelda's Lullaby (OOTRR: Raise_Water_Level, which needs it); the way into
    // its region (Iron Boots, Zora Tunic) still applies
    "Water Temple Map Chest": "True",
    // the user, 2026-11-28: no adult way to this chest (was Spirit Temple Child Climb North Chest before 1.0.0-nightly.71); OOTRR's rule (and its region's) also has adult with a
    // projectile and 3 keys (2 with Bombchus in logic; main: or the Spirit Temple shortcuts) and has_projectile(both)
    "Spirit Temple Child Side Lizalfos Chest": "is_child and has_projectile(child) and spirit_keys(5)",
    // the user, 2026-11-28: the lakebed rupees by the Water Temple gate need the Iron Boots or the Silver Scale
    // (OOTRR: is_adult; 1.0.0-nightly.69: is_adult and can_use(Iron_Boots) for the four Green Rupees, still is_adult for
    // the Blue Rupee. The Silver Scale reaches them too, so ours stay)
    "LH Adult Lakebed Water Temple Gate Blue Rupee": "is_adult and (can_use(Iron_Boots) or Progressive_Scale)",
    "LH Adult Lakebed Water Temple Gate Green Rupee 1": "is_adult and (can_use(Iron_Boots) or Progressive_Scale)",
    "LH Adult Lakebed Water Temple Gate Green Rupee 2": "is_adult and (can_use(Iron_Boots) or Progressive_Scale)",
    "LH Adult Lakebed Water Temple Gate Green Rupee 3": "is_adult and (can_use(Iron_Boots) or Progressive_Scale)",
    "LH Adult Lakebed Water Temple Gate Green Rupee 4": "is_adult and (can_use(Iron_Boots) or Progressive_Scale)",
    // the user, 2026-11-27: taken without the Gerudo Membership Card. OOTRR's strict Skulltula rules (on with Skulltulas
    // shuffled, slice/skull_rules.rs) add the card as a guess ("the spot may sit behind the fortress gate"); its base rule
    // (1.0.0-nightly.53 added armed_any):
    "GF GS Top Floor": "(is_adult and can_get_night_gs) and armed_any",
    // the user, 2026-11-27: both ages can take it (adult with the Hookshot); OOTRR: the Boomerang only, so child only
    "LLR Tower Vines GS": "(can_use(Boomerang) or can_use(Hookshot)) and can_get_night_gs",
    // 2026-11-21, the user: this silver rupee is behind rocks that need an explosive (shown as ... Behind Rocks)
    "Bottom of the Well Basement Silver Rupee Ladders Top": "Bombs",
    // (HF Tektite Grotto Freestanding PoH: the 0.8.3 nightly has its own rule now, is_adult in Hyrule Field; the
    // tracker followed OOTRR's updated logic, the user's call 2026-11-22)
    // (HF Rocks Near Cow Grotto Chest: ours was both ages once adult had been to Hyrule Field, the user 2026-11-28 and
    // 12-02; 1.0.0-nightly.53 made OOTRR's rule is_child, so the tracker follows OOTRR's again, the nightly policy)
  };
  // ways between regions the tracker adds to OOTRR's (an existing way gets "or" the new rule)
  const EXTRA_EXITS = {
    // (Fire Temple Near Boss → boss door with the Hover Boots, the user 2026-11-22: OOTRR added its own way in .27,
    // Fire Temple Near Boss → Volvagia Boss Room with the Boss Key, adult and the Hover Boots, so ours is dropped)
    // 2026-11-29, the user: a grotto opened as adult (the Hammer) stays open, so child walks in later. OOTRR's
    // HF GS South Gossip Stone Grotto Crate needs adult to break the crate and child to attack in that grotto; with
    // OOTRR's way in (can_open_bomb_grotto for the age going in) child needed Bombs of its own
    "Hyrule Field": { "HF South Gossip Stone Grotto": "at('Hyrule Field', is_adult and can_open_bomb_grotto)" },
  };
  // ways between regions that need something more (added to OOTRR's rule with "and")
  // 2026-12-06, the user: in the remake the Shadow Temple's torch door is inside the dungeon, not on the ledge outside
  // it. OOTRR asks for Din's Fire (or the Fire Arrows trick) on the way from the warp pad into whatever dungeon is
  // there; the tracker drops that, and the Shadow Temple's own first hall rule (Din's Fire, or Fire Arrows as adult)
  // stands for the door, wherever the temple is. (2026-12-06: ANDing the outside rule into the first hall as well
  // took adult Fire Arrows away without the trick; cloud200510's seed showed the whole temple out of logic)
  const EXIT_SET = {
    "Graveyard Warp Pad Region": { "Shadow Temple Entryway": "True" },
    // 2026-12-08, the user: in the remake the cow in Impa's House is played to from the back room only (the house's
    // front room doesn't reach it), so the cow needs Kak Impas House Back like the Freestanding PoH
    "Kak Impas House": { "Kak Impas House Near Cow": "False" },
  };
  const EXIT_AND = {
    // 2026-11-27, the user: child Link can't get past the enemy blocking the door into the area beyond the metal
    // bridges without blowing it up. Bombs (or bombchus where they count), not the Hammer: this is the child side
    "Spirit Temple Lobby": { "Child Spirit Temple Beyond Metal Bridges": "Bombs" },
    // (Death Mountain -> Summit without the bean, the user 2026-11-29: OOTRR's own rule from 1.0.0-nightly.73 on,
    // here(can_blast_or_smash), which also drops the Hover Boots trick)
  };
  // checks the tracker puts in another region than OOTRR (the rule is kept, read there)
  const MOVE_REGION = {
    // (ZR GS Tree: 20261123.5 moved it to Zora River itself, past the boulders, as the user found 2026-11-21)
    // (HF Tektite Grotto Freestanding PoH: the 0.8.3 nightly has it in Hyrule Field itself)
    // the user, 2026-12-16: it hangs in the big statue room (Central Chamber), taken as adult; OOTRR keeps it in Child
    // Spirit Temple Climb, which adult never reaches (its rule even has an adult part). Child still gets in with Bombs,
    // as the user found 2026-11-21. Reported to REALAZK
    "Spirit Temple GS Lower Right Side Big Statue": "Spirit Temple Central Chamber",
  };
  // checks that need something more for one age (added to OOTRR's rule)
  const AGE_EXTRA = {
    // 2026-11-21, the user: an adult trade check is only in logic once you have (or had) the trade item you hand in
    // there. OOTRR's rules are 'X Access' events the logic gets from the vanilla chain, so a later trade showed as
    // reachable before its item was found. The Pocket Cucco hatches from the Pocket Egg (one tracker item).
    "Kak Anju Trade Pocket Cucco": "Pocket_Egg",
    "LW Trade Cojiro": "Cojiro",
    "Kak Granny Trade Odd Mushroom": "Odd_Mushroom",
    "LW Trade Odd Potion": "Odd_Potion",
    "GV Trade Poachers Saw": "Poachers_Saw",
    "DMT Trade Broken Sword": "Broken_Sword",
    "ZD Trade Prescription": "Prescription",
    "LH Trade Eyeball Frog": "Eyeball_Frog",
    "DMT Trade Eyedrops": "Eyedrops",
    // (Spirit Temple GS Sun on Floor Room: in the 0.8.3 nightly child Spirit itself needs explosives, so OOTRR's
    // updated logic covers it)
  };
  // checks only one age can collect, though OOTRR's rule is an event either age could use once it happened
  const AGE_ONLY = {
    "GC Rolling Goron as Adult": "is_adult",
    // the user, 2026-11-29: King Zora's thank-you gift is adult only (OOTRR: the 'King Zora Thawed' event alone, which
    // adult sets with Blue Fire, so a child could collect it afterwards)
    "ZD King Zora Thawed": "is_adult",
    // the user, 2026-11-29: the windmill's Piece of Heart can't be had as child (OOTRR: the 'Dampes Windmill Access'
    // event, set by adult through Dampe's grave, lets either age take it; main also lets child use the Boomerang)
    "Kak Windmill Freestanding PoH": "is_adult",
    // confirmed by the user 2026-11-21: Anju hands over the Pocket Cucco to adult Link only (OOTRR: 'Cojiro Access')
    "Kak Anju Trade Pocket Cucco": "is_adult",
    // confirmed by the user 2026-11-21: both Lost Woods trades are adult only (OOTRR: 'Odd Mushroom Access' and
    // 'Poachers Saw Access', events either age can use once they happened)
    "LW Trade Cojiro": "is_adult",
    "LW Trade Odd Potion": "is_adult",
    // 2026-11-27, the user: every adult trade check is adult only (the rest of OOTRR's 'X Access' events too)
    "Kak Anju as Adult": "is_adult",
    "Kak Granny Trade Odd Mushroom": "is_adult",
    "GV Trade Poachers Saw": "is_adult",
    "DMT Trade Broken Sword": "is_adult",
    "ZD Trade Prescription": "is_adult",
    "LH Trade Eyeball Frog": "is_adult",
    "DMT Trade Eyedrops": "is_adult",
  };
  // placed: the seed's shuffled locations. A shelf the seed shuffles holds another item, so its vanilla
  // requirement is left off; every other shelf keeps its vanilla item and gets that item's requirement,
  // whether or not shops are shuffled (with shop deals on, most shelves stay vanilla).
  // shops: the seed's shelves ({ loc: { item, price, deal } }). A shuffled shelf (a deal) needs the wallet
  // for its price, as OOTRR's extra() asks (shops/price.rs rule(): over 200 Adult's, over 500 Giant's Wallet).
  // With Shuffle Child Wallet (1.0.0-nightly.53, price.rs need/rule_for) any price above 0 needs one wallet more.
  function priceRule(p, child) {
    const n = (p > 500 ? 2 : p > 200 ? 1 : 0) + (child && p > 0 ? 1 : 0);
    return n === 0 ? null : n === 1 ? "Progressive_Wallet" : `(Progressive_Wallet, ${n})`;
  }
  // The shelves' rules, as OOTRR's world has them (shops/logic.rs extra(), on every shelf since 1.0.0-nightly.47's
  // world_with): the wallet for the price, and for a good sold as itself a bottle (potions, bugs …) or Dodongo's
  // Cavern beaten (Bombchus). A seed's shelves (Shop Shuffle moves the goods, deals sell other items) come from its
  // shop list; without one, the vanilla shelves' rules (data.shop_rules).
  function shopFixes(data, placed, shops, child, vals) {
    const out = {}, home = (child && data.shop_rules_cw) || data.shop_rules || {};
    const list = shops && Object.keys(shops).length ? shops : null;
    if (!list) {
      // A seed with no shop list (an Archipelago .apootrr: OOTRR draws the prices when it builds the player's mod) leaves
      // a shuffled shelf's price unknown. With the Child's Wallet shuffled any price above 0 needs a wallet (price.rs
      // need()). The Affordable, Adult's and Giant's ranges never draw 0 (10, 10-500, 10-995) (the user, 2026-12-13).
      // Cheap (0-95) is the mean of two draws in steps of 5, floored to a step: 0 comes out 3 times in 400, so a Cheap
      // shelf needs the wallet too (a buddy of the user, 2026-12-16: AP seed, Cheap, no wallet, the shops in logic).
      // Set By Wallet draws a free price only when its "free" weight (shop_wallet_none) is above 0.
      const pr = vals && vals.shopsanity_prices;
      const paid = pr === "affordable" || pr === "adult" || pr === "giant" || pr === "cheap" || (pr === "wallet" && !(+vals.shop_wallet_none > 0));
      for (const [loc, rule] of Object.entries(home)) {
        if (!(placed && loc in placed)) out[loc] = rule;
        else if (child && paid) out[loc] = "Progressive_Wallet";
      }
      return out;
    }
    const goods = data.shop_goods || {}, bottle = new Set(goods.bottle || []), bombs = new Set(goods.bombs || []);
    for (const loc of Object.keys(home)) if (!(loc in list) && !(placed && loc in placed)) out[loc] = home[loc];
    for (const [loc, sh] of Object.entries(list)) {
      if (!sh) continue;
      const deal = !!sh.deal || !!(placed && loc in placed), more = [];
      const w = priceRule(+sh.price || 0, child); if (w) more.push(w);
      if (!deal && bottle.has(sh.item)) more.push("has_bottle");
      if (!deal && bombs.has(sh.item)) more.push("'Dodongos Cavern Cleared'");  // shops/logic.rs BOMBS (1.0.0-nightly.60; was 'Defeat King Dodongo')
      if (more.length) out[loc] = more.join(" and ");
    }
    return out;
  }
  function withFixes(data, vals, placed, shops, gen) {
    const helpers = { ...data.helpers };
    const bagLogic = /\bBombchu_Bag\b/.test(helpers.found_bombchus || "") && !(gen && olderThan(gen, NIGHTLY40));
    if (!bagLogic && helpers.found_bombchus) helpers.found_bombchus = `Bomb_Bag and (${helpers.found_bombchus})`;
    if (!bagLogic && helpers.has_bombchus) helpers.has_bombchus = `Bomb_Bag and (${helpers.has_bombchus})`;
    const loc_fixes = shopFixes(data, placed, shops, !!vals && vals.shuffle_child_wallet === true, vals);
    for (const [loc, age] of Object.entries(AGE_ONLY)) loc_fixes[loc] = loc_fixes[loc] ? `${loc_fixes[loc]} and ${age}` : age;
    for (const [loc, r] of Object.entries(AGE_EXTRA)) loc_fixes[loc] = loc_fixes[loc] ? `${loc_fixes[loc]} and ${r}` : r;
    // locations the tracker moves to another region, keeping their rule
    let regions = data.regions;
    if (regions) regions = regions.map((r) => {
      const add = EXTRA_EXITS[r.n];
      if (!add) return r;
      const x = { ...(r.x || {}) };
      for (const [to, q] of Object.entries(add)) x[to] = x[to] ? `(${x[to]}) or (${q})` : q;
      return { ...r, x };
    });
    if (regions) regions = regions.map((r) => {
      const set = EXIT_SET[r.n];
      if (!set || !r.x) return r;
      const x = { ...r.x };
      for (const [to, q] of Object.entries(set)) if (to in x) x[to] = q;
      return { ...r, x };
    });
    if (regions) regions = regions.map((r) => {
      const add = EXIT_AND[r.n];
      if (!add || !r.x) return r;
      const x = { ...r.x };
      for (const [to, q] of Object.entries(add)) if (x[to]) x[to] = `(${x[to]}) and (${q})`;
      return { ...r, x };
    });
    if (regions && Object.keys(MOVE_REGION).length) regions = regions.map((r) => {
      const out = Object.entries(MOVE_REGION).filter(([loc]) => r.l && loc in r.l);
      const into = Object.entries(MOVE_REGION).filter(([loc, to]) => to === r.n && !(r.l && loc in r.l));
      if (!out.length && !into.length) return r;
      const l = { ...(r.l || {}) };
      for (const [loc] of out) delete l[loc];
      for (const [loc] of into) { const from = data.regions.find((x) => x.l && loc in x.l); if (from) l[loc] = from.l[loc]; }
      return { ...r, l };
    });
    // A price fixed at 0 rupees needs no wallet (price.rs need(): the Child's Wallet only above 0). OOTRR's child_wallet
    // gate_all still asks for it at every paid spot unless the price comes from Set By Wallet (the user, 2026-12-16:
    // fixed Great Fairy price 0, DMT Great Fairy Reward done without a wallet, out of logic)
    const free0 = (mode, fixed) => vals && vals[mode] === "fixed" && +vals[fixed] === 0;
    const unpaid = new Set([
      ...(free0("fairy_prices", "fairy_price_fixed") ? (data.child_paid || []).filter((n) => / Great Fairy Reward$/.test(n)) : []),
      ...(free0("scrub_prices", "scrub_price_fixed") ? (data.child_paid || []).filter((n) => / Deku Scrub/.test(n)) : []),
      ...(free0("merchant_prices", "merchant_price_fixed") ? ["GC Medigoron", "ZR Magic Bean Salesman"] : []),
    ]);
    const child_paid = unpaid.size ? (data.child_paid || []).filter((n) => !unpaid.has(n)) : data.child_paid;
    return { ...data, regions, helpers, loc_fixes, loc_rules: { ...OWN_RULES }, child_paid };
  }

  // a seed stored by an older tracker: recompute what newer versions derive from it
  function refresh(sd, data) {
    if (!sd || !sd.vals || !sd.placements) return sd;
    sd = { ...sd, placements: upgradePlacements(sd.placements, data) };
    if (sd.ap && sd.ap.ids) sd = { ...sd, ap: { ...sd.ap, ids: upgradePlacements(sd.ap.ids, data) } };
    // a seed stored before .40's renames were applied (v40 marks a seed already moved, so it happens once)
    if (!sd.v40) {
      sd = { ...sd, placements: upgrade40(sd.placements, sd.generator), v40: true };
      if (sd.ap && sd.ap.ids) sd = { ...sd, ap: { ...sd.ap, ids: upgrade40(sd.ap.ids, sd.generator) } };
    }
    // and before .69's (v69: once; the map renumbers, so applying it twice would move a placement on again)
    if (!sd.v69) {
      sd = { ...sd, placements: upgrade69(sd.placements, sd.generator), v69: true };
      if (sd.ap && sd.ap.ids) sd = { ...sd, ap: { ...sd.ap, ids: upgrade69(sd.ap.ids, sd.generator) } };
    }
    // and .71's (v71, once, the same way)
    if (!sd.v71) {
      sd = { ...sd, placements: upgrade71(sd.placements, sd.generator), v71: true };
      if (sd.ap && sd.ap.ids) sd = { ...sd, ap: { ...sd.ap, ids: upgrade71(sd.ap.ids, sd.generator) } };
    }
    // read the settings string again with this version's schema (a stored seed keeps the values its
    // tracker version read, which can use choices OOTRR has since renamed)
    const legacy = isLegacy(sd.generator);
    // and its notes with them: a seed loaded before this version knew a setting kept "unknown setting number …"
    // (2026-12-05: 240/241, the Skulltula repeat reward, on seeds loaded before the .47 update)
    if (sd.settingsString) try { const d = decodeSettings(sd.settingsString, data.schema, legacy, sd.generator); sd = { ...sd, vals: d.vals, warn: retiredNote(d.warn, String(sd.generator || "")) }; } catch (e) { /* keep the stored values */ }
    return { ...sd, hints: hintsOf(sd.seed, generatorNames(sd.placements, sd.generator), sd.vals, data, sd.generator), switches: withPlacedPatches(logicSwitches(sd.vals, legacy, sd.generator), sd.placements, data), start: withSouls(withSkipped(startItems(sd.vals, data.start_items), sd.vals, sd.placements), sd.seed, sd.vals, data), skipped: kakarikoSkip(sd.vals) ? KAKARIKO_LOCATIONS.filter((l) => l in sd.placements) : [] };
  }

  // The locations a seed with these settings shuffles, without a seed: OOTRR's default pool, changed by what
  // each setting adds or takes away (measured with OOTRR's generator, tools/pool_matrix.py).
  function poolOf(v, data) {
    const P = data.pools;
    if (!P) return null;
    const set = new Set(P.base), adds = [], rems = [];
    for (const s of data.schema) {
      if (!enabled(s, v)) continue;
      const d = P.deltas[s.id], x = v[s.id];
      if (!d || x === undefined) continue;
      if (s.id === "shuffle_shops" && P.deals && P.deals.delta) continue;  // the deal shelves are worked out below
      const ks = Array.isArray(x) ? x.map((i) => JSON.stringify([i])) : JSON.stringify(x) === JSON.stringify(s.default) ? [] : [JSON.stringify(x)];
      for (const k of ks) if (d[k]) { adds.push(...d[k][0]); rems.push(...d[k][1]); }
    }
    for (const n of rems) set.delete(n);
    for (const n of adds) set.add(n);
    // Special deals: the first shelves in OOTRR's deal order (slot k of every shop, then k + 1), up to the number
    // per shop the setting asks for, and only as many as fit: OOTRR keeps enough shelf-able items free for other
    // spots, which other settings change (measured per setting with "4 special deals", tools/deal_room.py)
    const lv = /^deals_(\d)$/.exec(v.shuffle_shops || "") || (v.shuffle_shops === "random" ? [0, "4"] : null);
    if (lv && P.deals && P.deals.delta) {
      // 0.8 shops/rules.rs room: the data holds what the room is made of, [any_n, once_n, left, dear, stacks]
      // (deal_room.py), added up over the settings; the room is worked out from them as OOTRR does.
      // Data from before 0.8 holds the room itself as one number.
      let room;
      const add = (acc, x) => { if (Array.isArray(acc)) x.forEach((y, i) => (acc[i] += y)); else acc += x || 0; return acc; };
      let raw = Array.isArray(P.deals.base) ? P.deals.base.slice() : P.deals.base;
      for (const s of data.schema) {
        const d = P.deals.delta[s.id], x = v[s.id];
        if (!d || x === undefined || !enabled(s, v)) continue;
        const ks = Array.isArray(x) ? x.map((i) => JSON.stringify([i])) : JSON.stringify(x) === JSON.stringify(s.default) ? [] : [JSON.stringify(x)];
        for (const k of ks) if (d[k] !== undefined) raw = add(raw, d[k]);
      }
      if (Array.isArray(raw)) {
        const [anyN, onceN, left, dear, stacks] = raw.map((x) => Math.max(0, x));
        const spare = (n) => Math.max(0, n - Math.max(3, Math.floor(n / (dear ? 2 : 3))));
        const any = Math.min(spare(anyN), left);
        room = [any, stacks ? spare(onceN) : Math.min(spare(onceN), Math.max(0, left - any))];
      } else room = [raw, 0];
      // shops/layout.rs: a one-keeper shop (shops.json "once") takes a deal from "once" first, then from "any";
      // the other shops only from "any"
      const once = new Set(P.deals.once || []);
      for (const [k, n] of P.deals.order) {
        if (k >= +lv[1]) continue;
        if (once.has(n) && room[1] > 0) { set.add(n); room[1]--; } else if (room[0] > 0) { set.add(n); room[0]--; }
      }
    }
    // slice/support.rs plan(): the Bean Merchant sells a shuffled item only with Shuffle Merchants on Bean
    // Merchant Only or All and Skip Planting Beans on (a pair of settings, which the one-setting deltas can't see)
    if (["beans", "all"].includes(v.shuffle_merchants) && v.plant_beans === true && data.checks["ZR Magic Bean Salesman"]) set.add("ZR Magic Bean Salesman");
    // 0.8 slice/pick.rs: the Kokiri Sword chest joins only while overworld chests are shuffled, and the two
    // Ocarinas only while NPC rewards are (pairs again: each delta was measured with the other setting at its default)
    if (!["all", "overworld"].includes(v.shuffle_chests)) set.delete("KF Kokiri Sword Chest");
    if (v.shuffle_rewards !== "supported") for (const n of ["LW Gift from Saria", "HF Ocarina of Time Item"]) set.delete(n);
    // (The old junk_spots.rs guard, which kept the 16 skulltulas with guessed names out of a "matched" shuffle unless
    // enough junk spots were shuffled, is gone: OOTRR dropped it on 2026-11-22 (7ef19a7, before 0.9.0), and with
    // pools.junk_locs empty the tracker's copy of it hid those 16 in every matched seed. The measured "matched"
    // delta already has all 100.)
    return set;
  }

  // ---------- gossip stone hints (OOTRR core/src/hints.rs) ----------
  // OOTRR writes 40 hints into the stones' text, picked from the seed alone: every hintable item placed
  // (once per item and place), shuffled by its xoshiro256** stream seeded with fnv1a("<seed>/hints"), then
  // hint i goes to stone i in name order (more stones than hints: they repeat). Placements in the order of
  // the seed file's keys (a Rust BTreeMap: byte order). Returns [{stone, item, text, place}] or [] when the
  // tables are missing or the seed has gossip hints off.
  const M64 = (1n << 64n) - 1n;
  function hintRng(text) {
    let h = 0xCBF29CE484222325n;
    for (const b of new TextEncoder().encode(text)) { h ^= BigInt(b); h = (h * 0x100000001B3n) & M64; }
    let x = h;
    const split = () => { x = (x + 0x9E3779B97F4A7C15n) & M64; let z = x; z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64; z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64; return z ^ (z >> 31n); };
    const s = [split(), split(), split(), split()];
    const rotl = (v, k) => ((v << BigInt(k)) | (v >> BigInt(64 - k))) & M64;
    const next = () => {
      const r = (rotl((s[0] + s[3]) & M64, 23) + s[0]) & M64, t = (s[1] << 17n) & M64;
      s[2] ^= s[0]; s[3] ^= s[1]; s[1] ^= s[2]; s[0] ^= s[3]; s[2] ^= t; s[3] = rotl(s[3], 45);
      return r;
    };
    const below = (n) => { n = BigInt(n); if (n <= 1n) return 0; const zone = M64 - (M64 % n); for (;;) { const r = next(); if (r < zone) return Number(r % n); } };
    return { below, shuffle(v) { let i = v.length; while (i > 1) { const j = below(i); i--; [v[i], v[j]] = [v[j], v[i]]; } } };
  }
  const byteOrder = (a, b) => { const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b); for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]; return x.length - y.length; };
  // the items a hint could name before 0.8.3-nightly.20261123.5 made the two shields advancement items
  const PRE5_UNHINTED = ["Deku Shield", "Hylian Shield"];
  // a seed from .40 on: OOTRR's hint mix (see NIGHTLY40), read from the game's text instead
  function hintsFromModOnly(gen, vals) { return !olderThan(gen, NIGHTLY40) && !(vals && vals.gossip_hints === false); }
  function hintsOf(seedId, placements, vals, data, gen) {
    const H = data.hints;
    if (!H || !placements || (vals && vals.gossip_hints === false) || !olderThan(gen, NIGHTLY40)) return [];
    const can = new Set(H.items), seen = new Set(), all = [];
    if (olderThan(gen, NIGHTLY5)) for (const i of PRE5_UNHINTED) can.delete(i);
    for (const loc of Object.keys(placements).sort(byteOrder)) {
      const item = placements[loc];
      if (!can.has(item)) continue;
      let place = H.areas[loc] ?? OLD9_AREAS[loc] ?? (RENAMES9[loc] !== undefined ? H.areas[RENAMES9[loc]] : undefined);
      if (place === undefined) { const p = H.prefixes.find(([pre]) => loc.startsWith(pre)); if (!p) continue; place = p[1]; }
      const key = `${item}\u0000${place}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const shown = H.shown[item] || item;
      all.push({ item, place, text: `They say that ${shown.startsWith("Progressive ") ? "a" : "the"} ${shown} lies in ${place}.` });
    }
    if (!all.length) return [];
    hintRng(`${seedId}/hints`).shuffle(all);
    return H.stones.map((stone, i) => ({ stone, ...all[i % all.length] }));
  }
  // The stones as the game says them (the user, 2026-11-28: OOTRR may keep hinting Ice Traps as the item they look
  // like, which the seed file can't show): texts by stone label, read from the mod's GossipStone.msbt, turned into
  // the same { stone, item, place, text } the tracker works out itself. null if the text isn't OOTRR's hints.
  function hintsFromGame(texts, data) {
    const H = data.hints;
    if (!H || !texts) return null;
    const item = {};
    for (const [it, shown] of Object.entries(H.shown || {})) item[shown] = it;
    const out = [];
    for (const stone of H.stones) {
      const text = texts[stone];
      if (!text) continue;
      // OOTRR 1.0 (hints/mix.rs) also says Way of the Hero, foolish and joke lines, and an Archipelago item hint
      // names "Ami's Master Sword" with no "a"/"the": every stone is kept, item hints with their item and place
      const t = text.replace(/\s+/g, " ").trim();
      const m = /^They say that (?:(?:a|the) )?(.+) lies in (.+)\.$/.exec(t), hero = /^They say that (.+) is on the way of the hero\.$/.exec(t), fool = /^They say that clearing (.+) is a foolish choice\.$/.exec(t);
      if (m) out.push({ stone, kind: "item", item: item[m[1]] || m[1], place: m[2], text: t, game: true });
      else if (hero) out.push({ stone, kind: "hero", place: hero[1], text: t, game: true });
      else if (fool) out.push({ stone, kind: "fool", place: fool[1], text: t, game: true });
      else out.push({ stone, kind: "joke", text: t, game: true });
    }
    return out.length ? out : null;
  }
  return { goalOf, GROTTOS, grottoPairing, applyGrottos, rollBosses, hashIcons, BOSSES, bossPairing, dungeonDoors, applyBosses, hintMix, startReward, rollDoors, soulItems, doorWires, wireDoors, hintsFromModOnly, RENAMES40, NIGHTLY40, followsStable, stableVersion, tooNew, tooNewText, enabled, poolOf, hintsFromGame, tradeShuffle, kakarikoSkip, isLegacy, before, refresh, decodeSettings, logicSwitches, applySwitches, patchesOf, startItems, parseFile, parseRace, applyEntrances, applySpawns, withFixes, shopFixes, FIXES, hintsOf, olderThan, NIGHTLY5, NIGHTLY9, SHOP_RENAMES, RENAMES9, RENAMES33, RENAMES57, RENAMES65, NIGHTLY65, RENAMES69, NIGHTLY69, upgrade69, NIGHTLY71, RENAMES71, upgrade71, NIGHTLY76 };
})();
if (typeof module !== "undefined") module.exports = Seed;
