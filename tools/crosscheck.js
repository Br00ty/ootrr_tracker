// Compares the tracker's logic with ootrr's own Search (tools/ootrr-export/tracker_check.rs).
// Usage: node tools/crosscheck.js <folder with default, keysanity, wild, dungeons, dungeons_plain, rewards, rewards_own .ootrr> <path to tracker_check> [<path to plan_switches>]
// With plan_switches it also checks that the tracker's logic switches equal OOTRR's own plan for each seed.
// REBUILD=<rebuild_check> compares with OOTRR's world rebuilt for each seed (slice/starts.rs rebuild), which carries the
// seed's enemy rules (souls, Shuffle Enemy Items, Random enemies); FULL=1 prints each kit's differences as JSON.
const [SEEDS, CHECK, PLAN] = process.argv.slice(2);
const E=require('../src/engine.js'),Seed=require('../src/seed.js'),data=require('../data/data.json'),fs=require('fs'),cp=require('child_process');
const always={'Ocarina A Button':1,'Ocarina C up Button':1,'Ocarina C down Button':1,'Ocarina C left Button':1,'Ocarina C right Button':1};
const kits={none:{},early:{'Kokiri Sword':1,'Slingshot':1,'Ocarina':1,'Zeldas Lullaby':1,'Sarias Song':1,'Bomb Bag':1,'Kokiri Emerald':1},
  mid:{'Kokiri Sword':1,'Slingshot':1,'Ocarina':2,'Zeldas Lullaby':1,'Sarias Song':1,'Eponas Song':1,'Song of Time':1,'Bomb Bag':2,'Bow':1,'Progressive Hookshot':1,'Progressive Strength Upgrade':1,'Kokiri Emerald':1,'Goron Ruby':1,'Zora Sapphire':1,'Bottle':1,'Rutos Letter':1,'Magic Meter':1,'Dins Fire':1,'Small Key (Forest Temple)':3},
  late:{'Kokiri Sword':1,'Slingshot':1,'Ocarina':2,'Zeldas Lullaby':1,'Sarias Song':1,'Eponas Song':1,'Song of Time':1,'Suns Song':1,'Song of Storms':1,'Minuet of Forest':1,'Bolero of Fire':1,'Serenade of Water':1,'Requiem of Spirit':1,'Nocturne of Shadow':1,'Prelude of Light':1,'Bomb Bag':3,'Bow':3,'Progressive Hookshot':2,'Progressive Strength Upgrade':3,'Progressive Scale':2,'Kokiri Emerald':1,'Goron Ruby':1,'Zora Sapphire':1,'Forest Medallion':1,'Fire Medallion':1,'Water Medallion':1,'Bottle':2,'Rutos Letter':1,'Magic Meter':2,'Dins Fire':1,'Fire Arrows':1,'Lens of Truth':1,'Megaton Hammer':1,'Iron Boots':1,'Hover Boots':1,'Mirror Shield':1,'Goron Tunic':1,'Zora Tunic':1,'Progressive Wallet':2},
  // 1.0.0-nightly.43: late as adult (Time Travel) plus 12 Triforce Pieces: night13's bridge opens on 12, so Ganon's
  // Castle comes in only if the bridge rule works
  pieces:null};
kits.pieces={...kits.late,'Triforce Piece':12,'Light Arrows':1,'Time Travel':1};
// 1.0.0-nightly.53: late as adult with every keyring, which count as their dungeon's keys only with keyrings on
kits.rings={...kits.late,'Time Travel':1};
for (const d of ['Forest Temple','Fire Temple','Water Temple','Spirit Temple','Shadow Temple','Bottom of the Well','Gerudo Training Ground']) kits.rings[`Small Key Ring (${d})`]=1;
// 1.0.0-nightly.61: late as adult without the Iron Boots (Longshot and Gold Scale): with Boss Shuffle moving Morpha, the
// Lake Hylia way into the Water Temple needs the boots
kits.noboots={...kits.late,'Time Travel':1}; delete kits.noboots['Iron Boots'];
// 1.0.0-nightly.65 Random enemies: OOTRR's own can_kill_* helpers (enemy_rando/kill_gen.rs) differ from the base ones mostly
// for weapon-poor kits, so two of those: a child with no sword, and an adult with no sword use beyond the Master Sword
kits.childtools={'Boomerang':1,'Slingshot':1,'Deku Shield':1,'Bomb Bag':1,'Deku Stick Capacity':1};
kits.adulttools={'Time Travel':1,'Megaton Hammer':1,'Bow':1,'Progressive Hookshot':1,'Hylian Shield':1,'Dins Fire':1,'Magic Meter':1};
// found by trying random kits (/tmp/p/killdiff.js): here the kill rules shut KF Storms Grotto Chest (has_shield)
kits.killkit={'Kokiri Sword':1,'Megaton Hammer':1,'Hylian Shield':1,'Magic Meter':1,'Iron Boots':1,'Ocarina':1,'Zeldas Lullaby':1,'Song of Storms':1,'Mirror Shield':1,'Lens of Truth':1};
// a child with only Deku Sticks (and the Song of Storms): the old can_kill_redead lets Sticks kill a Redead, OOTRR's
// kill rules don't (HF Storms Grotto Near Kakariko Redead Chest). Turning the kill helpers off fails this one
kits.sticks={'Ocarina':1,'Song of Storms':1,'Deku Stick Drop':1,'Buy Deku Stick (1)':1};
// 1.0.0-nightly.69 Shuffle Enemy Souls: late as adult with every soul (by kind and by region), and with half of them,
// so a soul's rules show in both directions
kits.souls={...kits.late,'Time Travel':1}; for (const n of [...data.enemy_souls.enemies,...data.enemy_souls.regional]) kits.souls[n]=1;
kits.halfsouls={...kits.late,'Time Travel':1}; [...data.enemy_souls.enemies,...data.enemy_souls.regional].forEach((n,i)=>{ if(i%2===0) kits.halfsouls[n]=1; });
let bad=0;
const LIST=['default','keysanity','wild','dungeons','dungeons_plain','rewards','rewards_own','door08a','door08b','door08c','prel08','night1','night2','night3','night4','night5','night6','night7','night8','night9','night10','night11','night12','night13','night14','night15','night16','night17','bridge6','bridge3','block1','block2','night18','night19','night20','night21','night22','night23','bosses','bosses_age','tcg','grottos','grottos_er','souls','souls_regional','souls_kills','enemy_items','enemy_items_souls','limited_ammo','enemies','enemies_grottos','enemies_sword','enemy_items_plain','enemy_items_regional','gold_souls','gold_regional','gold_souls_er','dampe_day','ageless_all','ageless_some','ageless_child'];
// every seed in the folder: the list's order first, then any the list doesn't name (the hint seeds were left out)
const ALL=[...LIST, ...fs.readdirSync(SEEDS).filter((x)=>x.endsWith('.ootrr')).map((x)=>x.slice(0,-6)).filter((x)=>!LIST.includes(x)).sort()].filter((x)=>fs.existsSync(`${SEEDS}/${x}.ootrr`));
for (const f of (process.env.ONLY ? process.env.ONLY.split(',') : ALL)) {
  const text=fs.readFileSync(`${SEEDS}/${f}.ootrr`,'utf8'); const sd=Seed.parseFile(text,data);
  const settings=Seed.applySwitches(data.settings,sd.switches);
  if (PLAN) {
    const mine=sd.switches.filter(([k])=>k!=='ootrr_enemy_items'&&k!=='ootrr_souls_gs'&&!['ootrr_old_flying','ootrr_old_spots','ootrr_enemy_gates'].includes(k)).map(([k,v])=>`${k}=${v}`).sort(), theirs=cp.execFileSync(PLAN,[`${SEEDS}/${f}.ootrr`],{encoding:'utf8'}).trim().split('\n').filter(Boolean).sort();
    const a=mine.filter(x=>!theirs.includes(x)), b=theirs.filter(x=>!mine.includes(x));
    if (a.length||b.length) { bad++; console.log(f.padEnd(10),'switches: only tracker',a,'only ootrr',b); } else console.log(f.padEnd(10),'switches match',theirs.length);
  }
  // the shops' rules as the page adds them (Seed.shopFixes): since 1.0.0-nightly.47 OOTRR's world has them on every
  // shelf (slice/logic.rs world_with; shops/logic.rs world with the seed's shelves)
  const loc_fixes=Seed.shopFixes(data,sd.placements,sd.shops,sd.vals&&sd.vals.shuffle_child_wallet===true);
  // PAGE=1: the world the page builds, with the tracker's own corrections to OOTRR's logic (Seed.withFixes), to list
  // where the page parts from OOTRR on purpose
  const w=process.env.PAGE?E.buildWorld(Seed.withFixes(data,sd.vals,sd.placements,sd.shops,sd.generator),settings,Seed.patchesOf(sd.switches)):E.buildWorld({...data,loc_fixes},settings,Seed.patchesOf(sd.switches));
  // the dungeon doors, then (after nightly .56) the boss doors, which share the seed's entrances map
  { const lay=Seed.applyEntrances(w,data.entrances,Seed.dungeonDoors(sd.entrances),data.entr_roll); Seed.applyBosses(E,w,Seed.bossPairing(sd.entrances),data.entr_roll,lay,sd.generator); Seed.applyGrottos(w,Seed.grottoPairing(sd.entrances)); }
  Seed.applySpawns(w,data.spawn_spots,sd.spawns);
  const placed=new Set(Object.keys(sd.placements));
  const p=new Array(w.locs.length).fill(null);
  w.locs.forEach((l,k)=>{if(l.event!==null||placed.has(l.name))return;const v=(sd.shops&&sd.shops[l.name]&&sd.shops[l.name].item)||data.vanilla[l.name];if(v!==undefined){const i=w.items.find(v);if(i!==undefined)p[k]=i;}});
  for (const [kn,kit] of Object.entries(kits)) {
    const inv={...always}; for (const [n,c] of Object.entries(sd.start)) inv[n]=Math.max(inv[n]||0,c); for (const [n,c] of Object.entries(kit)) inv[n]=Math.max(inv[n]||0,c);
    // OOTRR's world has only the seed's own grouping of enemy souls as items
    const souls=sd.vals.shuffle_enemy_souls===true?data.enemy_souls[sd.vals.enemy_souls_mode==='regional'?'regional':'enemies']:[];
    for (const n of [...data.enemy_souls.enemies,...data.enemy_souls.regional]) if (!souls.includes(n)) delete inv[n];
    const counts=Object.entries(inv).map(([n,c])=>[w.items.find(n),c]).filter(x=>x[0]!==undefined);
    const s=new E.Search(w,counts).run(p);
    const js=[...placed].filter(n=>w.lix.has(n)&&s.locAccess(w.lix.get(n))).sort();
    const over=sd.switches.map(([k,v])=>`${k}=${v}`).join(',');
    const itemsArg=Object.entries(inv).map(([n,c])=>`${n}*${c}`).join(',');
    // REBUILD=<rebuild_check>: OOTRR's world rebuilt for the seed itself (slice/starts.rs rebuild), with the seed's
    // own enemy placements (1.0.0-nightly.71: per-placement kill rules), instead of the plain logic with its switches
    const rs=(process.env.REBUILD?cp.execFileSync(process.env.REBUILD,[`${SEEDS}/${f}.ootrr`,itemsArg],{encoding:'utf8'}):cp.execFileSync(CHECK,[`${SEEDS}/${f}.ootrr`,over,itemsArg],{encoding:'utf8'})).trim().split('\n').filter(Boolean).sort();
    const onlyJs=js.filter(x=>!rs.includes(x)), onlyRs=rs.filter(x=>!js.includes(x));
    if(onlyJs.length||onlyRs.length) bad++;
    if (process.env.FULL) console.log(JSON.stringify({seed:f,kit:kn,onlyJs,onlyRs})); else console.log(f.padEnd(10),kn.padEnd(6),'tracker',String(js.length).padStart(3),'ootrr',String(rs.length).padStart(3),'only tracker',onlyJs.slice(0,4),'only ootrr',onlyRs.slice(0,4));
  }
}
console.log(bad?`${bad} mismatches`:"all match");
process.exitCode = bad ? 1 : 0;
