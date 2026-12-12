// Dumps the tracker page's own results (R) for seeds and item kits, for parity.js to compare the mod's core with.
// node longshot/test/page_dump.js <out.json>  (from the repo root, after tools/assemble.py)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const SEEDS = (process.env.SEEDS || 'default,keysanity,wild,dungeons,rewards,bosses,grottos,enemies,tcg,night13,bridge6').split(',');
const KITS = {
  none: {},
  early: { 'Kokiri Sword': 1, Slingshot: 1, Ocarina: 1, 'Zeldas Lullaby': 1, 'Sarias Song': 1, 'Bomb Bag': 1, 'Kokiri Emerald': 1 },
  mid: { 'Kokiri Sword': 1, Slingshot: 1, Ocarina: 2, 'Zeldas Lullaby': 1, 'Sarias Song': 1, 'Eponas Song': 1, 'Song of Time': 1, 'Bomb Bag': 2, Bow: 1, 'Progressive Hookshot': 1, 'Progressive Strength Upgrade': 1, 'Kokiri Emerald': 1, 'Goron Ruby': 1, 'Zora Sapphire': 1, Bottle: 1, 'Magic Meter': 1, 'Small Key (Forest Temple)': 3 },
};
const DONE = ['KF Kokiri Sword Chest', 'KF Midos Top Left Chest', 'Deku Tree Map Chest', 'LW Gift from Saria', 'HC Malon Egg'];
(async () => {
  const b = await chromium.launch(); const pg = await (await b.newContext()).newPage();
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.goto('file://' + process.cwd() + '/index.html'); await pg.waitForTimeout(800);
  const out = {};
  for (const s of SEEDS) {
    await pg.setInputFiles('#seedFile', `tools/seeds/${s}.ootrr`); await pg.waitForTimeout(1500);
    await pg.evaluate(() => { try { document.querySelector('#dlg').close(); } catch (e) {} });
    for (const [k, items] of Object.entries(KITS)) for (const withDone of [false, true]) {
      const r = await pg.evaluate(([items, done]) => {
        S.items = {}; S.done = {}; S.ignore = {}; S.auto = { items: { ...items }, done: {} };
        for (const n of done) S.done[n] = 1;
        render();
        return Object.fromEntries([...R.values()].map((c) => [c.n, [c.st, c.stAll, c.L || null, c.T || null]]));
      }, [items, withDone ? DONE : []]);
      out[`${s}|${k}|${withDone ? 'done' : '-'}`] = r;
    }
  }
  fs.writeFileSync(process.argv[2], JSON.stringify(out));
  console.log('page cases', Object.keys(out).length, 'errors', errs.slice(0, 3));
  await b.close();
})();
