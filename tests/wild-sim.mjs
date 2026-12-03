// Dev only: `node tests/wild-sim.mjs` (nothing to install). Never loaded by the app.
//
// Kindlekeep's Wild lands (js/keep-wild.js):
//   0. The rules row in sql/2026-12-kindlekeep-wild.sql is wildRules().
//   1. Every village the generator can make is a camp the server accepts:
//      each slot at powers 1-70 and 12 seeds: exactly the counts its power
//      asks for, at the right level, inside the plot, nothing overlapping,
//      walls under wallsMax, guards at real guard posts, somewhere to land.
//   2. The balance: the three attackers of tests/raid-balance.mjs (careless,
//      sensible, smart) against every tier, for a town hall 1, 3 and 5
//      attacker (0, 300 and 1000 trophies), 12 seeds a row. The aims (AIMS):
//      a careless attack gets little past the outpost; the best planned
//      attack takes the camp and the outpost, two stars off the fort, one or
//      two off the bone keep and the citadel, and next to nothing off the
//      Warlord.
//   3. Raids on a camp replay exactly.
//
// --seeds N, --quick (skips the balance), --tier <slot>.

process.argv.push('--lib');
const lib = await import('./raid-balance.mjs');
const { BALANCE, raidSeconds, clockText } = await import('../js/keep-balance.js');
const { createBattle, createReplay } = await import('../js/keep-sim.js');
const { wildLayout, wildSpec, wildPower, WILD_SLOTS, sizeOf, topLevel, wildName } = await import('../js/keep-wild.js');

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const SEEDS = Number(arg('--seeds', 12));
const ONLY = arg('--tier', null);
const W = BALANCE.wild;
let fails = 0;
const check = (ok, label) => { if (!ok) { fails += 1; console.log(`  FAIL  ${label}`); } };
const WEEK = '2026-11-30';

console.log(`Kindlekeep Wild lands · BALANCE v${BALANCE.version} · wild v${W.version}\n`);
console.log('0. The rules row in sql/2026-12-kindlekeep-wild.sql\n');
{
  const { rulesInSql } = await import('../tools/wild-rules.mjs');
  const { wildRulesMatch } = await import('../js/keep-balance.js');
  const same = wildRulesMatch(rulesInSql());
  check(same, 'the SQL rules match wildRules(): run node tools/wild-rules.mjs');
  console.log(`  ${same ? 'match' : 'DIFFER'}\n`);
}
console.log('1. Every camp is one the server accepts\n');
let camps = 0;
const sizes = {};
for (const slot of WILD_SLOTS) {
  if (ONLY && slot !== ONLY) continue;
  for (let power = 1; power <= 70; power += 3) {
    for (let s = 0; s < SEEDS; s += 1) {
      const seed = 1000 + s * 7919 + power;
      const v = { slot, power, seed, week: WEEK };
      const { layout, defenders, spec } = wildLayout(v);
      camps += 1;
      const tag = `${slot} power ${power} seed ${seed}`;
      const counts = {};
      for (const b of layout) counts[b.type] = (counts[b.type] ?? 0) + 1;
      for (const [type, n] of Object.entries(spec.counts)) check(counts[type] === n, `${tag}: ${type} ${counts[type] ?? 0} of ${n}`);
      for (const type of Object.keys(counts)) check(type === 'townhall' || type === 'wall' || spec.counts[type], `${tag}: no ${type} expected`);
      check(counts.townhall === 1, `${tag}: one town hall`);
      if (spec.walls !== null) check((counts.wall ?? 0) === spec.walls, `${tag}: camp walls ${counts.wall} of ${spec.walls}`);
      check((counts.wall ?? 0) <= W.wallsMax, `${tag}: walls ${counts.wall} over ${W.wallsMax}`);
      const ids = new Set();
      for (const b of layout) {
        const [w, h] = sizeOf(b.type);
        check(b.w === w && b.h === h, `${tag}: ${b.id} size`);
        check(b.level === Math.min(spec.level, topLevel(b.type)), `${tag}: ${b.id} level ${b.level}`);
        check(b.x >= 0 && b.y >= 0 && b.x + b.w <= BALANCE.land.grid && b.y + b.h <= BALANCE.land.grid, `${tag}: ${b.id} outside the plot`);
        check(!ids.has(b.id), `${tag}: ${b.id} twice`);
        ids.add(b.id);
      }
      for (let i = 0; i < layout.length; i += 1) {
        for (let j = i + 1; j < layout.length; j += 1) {
          const a = layout[i]; const b = layout[j];
          if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) check(false, `${tag}: ${a.id} overlaps ${b.id}`);
        }
      }
      const posts = new Set(layout.filter((b) => b.type === 'guardpost').map((b) => b.id));
      for (const d of defenders) check(d.id === 'hero' ? slot === 'warlord' : posts.has(d.post), `${tag}: ${d.id} at a real post`);
      check(defenders.filter((d) => d.id !== 'hero').length === posts.size * spec.guardsPerPost, `${tag}: guards`);
      const b = createBattle({ layout, seed: 1, deck: [{ key: 'knight', level: 1 }], defenders });
      let land = false;
      for (let y = 0.5; y < b.field && !land; y += 1) for (let x = 0.5; x < b.field && !land; x += 1) land = b.canDrop(x, y);
      check(land, `${tag}: somewhere to land`);
      const key = `${slot}`;
      sizes[key] = sizes[key] ?? { min: Infinity, max: 0, time: new Set() };
      sizes[key].min = Math.min(sizes[key].min, layout.length);
      sizes[key].max = Math.max(sizes[key].max, layout.length);
      sizes[key].time.add(raidSeconds(layout));
    }
  }
}
console.log(`  ${camps} camps checked`);
for (const [k, v] of Object.entries(sizes)) console.log(`  ${k.padEnd(9)} ${String(v.min).padStart(3)}-${String(v.max).padEnd(3)} buildings · raid time ${[...v.time].sort((a, b) => a - b).map(clockText).join(', ')}`);

if (!process.argv.includes('--quick')) {
  console.log('\n2. The balance: careless / sensible / smart against every tier (rank I)\n');
  const ATTACKERS = [
    { th: 1, trophies: 0, deck: lib.ROWS[0].deck },
    { th: 3, trophies: 300, deck: lib.ROWS[1].deck },
    { th: 5, trophies: 1000, deck: lib.ROWS[2].deck },
  ];
  // What each tier is meant to be, by average stars: a careless attack at most `careless`; the best
  // planned one (sensible or smart: the bots' tactics suit some layouts better than others) in `best`.
  const AIMS = {
    bandit: { careless: 3, best: [2.5, 3] },
    skeleton: { careless: 2.5, best: [2.2, 3] },
    raider: { careless: 1.5, best: [1.8, 3] },
    bone: { careless: 0.5, best: [1.3, 2.7] },
    citadel: { careless: 0.5, best: [0.8, 2.2] },
    warlord: { careless: 0.25, best: [0, 1.2] },
  };
  const head = ['attacker', 'village', 'power', 'time', 'careless', 'sensible', 'smart', 'aim', ''];
  const rows = [];
  let off = 0;
  const t0 = Date.now();
  for (const A of ATTACKERS) {
    for (const slot of WILD_SLOTS) {
      if (ONLY && slot !== ONLY) continue;
      const power = wildPower({ th: A.th, trophies: A.trophies, slot, rank: 1 });
      const cells = [];
      let time = 0;
      const avgs = {};
      for (const plan of ['careless', 'sensible', 'smart']) {
        let stars = 0;
        for (let s = 0; s < SEEDS; s += 1) {
          const { layout, defenders } = wildLayout({ slot, power, seed: 500 + s * 31, week: WEEK });
          time = raidSeconds(layout);
          const battle = createBattle({ layout, seed: 77 + s, deck: A.deck, defenders, tools: { th: A.th } });
          const p = lib[plan](77 + s);
          while (!battle.state.over) { p(battle); battle.step(); }
          stars += battle.result().stars;
        }
        avgs[plan] = stars / SEEDS;
        cells.push(avgs[plan].toFixed(2));
      }
      const aim = AIMS[slot];
      const best = Math.max(avgs.sensible, avgs.smart);
      const ok = avgs.careless <= aim.careless + 0.01 && best >= aim.best[0] - 0.01 && best <= aim.best[1] + 0.01;
      if (!ok) off += 1;
      rows.push([`TH${A.th} ${A.trophies}🏆`, wildName(slot, 1, WEEK), String(power), clockText(time), ...cells, `≤${aim.careless} · ${aim.best[0]}-${aim.best[1]}`, ok ? 'ok' : 'off']);
    }
  }
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (r) => `  ${r.map((c, i) => String(c).padEnd(w[i])).join('  ')}`;
  console.log(line(head));
  console.log(`  ${w.map((n) => '-'.repeat(n)).join('  ')}`);
  for (const r of rows) console.log(line(r));
  console.log(`\n  ${Math.round((Date.now() - t0) / 1000)}s · ${off ? `${off} row(s) off their aim` : 'every row on its aim'}`);
  console.log('  aim: careless at most · the best of sensible and smart between (average stars)');
  if (off) fails += 1;
}

console.log('\n3. Raids on a camp replay exactly\n');
for (const slot of ['raider', 'warlord']) {
  const power = wildPower({ th: 5, trophies: 600, slot, rank: 1 });
  const { layout, defenders } = wildLayout({ slot, power, seed: 4242, week: WEEK });
  const deck = lib.ROWS[2].deck;
  const live = createBattle({ layout, seed: 9, deck, defenders, tools: { th: 5 } });
  const p = lib.smart(9);
  while (!live.state.over) { p(live); live.step(); }
  const a = live.result();
  const replay = createReplay({ layout, seed: 9, deck, defenders, deploys: live.state.deploys, tools: { th: 5 } });
  while (!replay.state.over && replay.state.tick < a.ticks) replay.step();
  if (!replay.state.over) replay.retreat();
  const b = replay.result();
  const same = a.stars === b.stars && a.destruction === b.destruction && JSON.stringify(a.destroyed) === JSON.stringify(b.destroyed);
  check(same, `${slot}: replay matches`);
  console.log(`  ${wildName(slot, 1, WEEK)}: ${a.stars}★ ${a.destruction}%, ${live.state.deploys.length} entries, replay ${same ? 'matches' : 'DIFFERS'}`);
}

console.log(fails ? `\n${fails} check(s) failed.` : '\nAll checks passed.');
process.exit(fails ? 1 : 0);
