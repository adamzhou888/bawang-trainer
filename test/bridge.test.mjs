import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../lib/bridge.js', import.meta.url), 'utf8');

function fakeGame(cityCount = 30) {
  const cities = Array.from({ length: cityCount }, (_, id) => ({
    id, faction: id === 1 ? 1 : 0, gold: 10, rice: 20, pop: 30, land: 40,
    industry: 50, disaster: 60, gov: 70, reserve: 80, treasure: 0, wall: 0, riot: 0,
    officers: id === 0 ? [0] : [],
  }));
  const officers = [{ id: 0, hp: 50, war: 50, int: 50, loyalty: 50, virtue: 50, exp: 0, soldiers: 10, level: 1, weapon: 0, armor: 0, loc: 0, city: 0 }];
  const data = {
    cities: cities.map((c) => ({ name: `城${c.id}` })),
    officers: [{ name: '测试武将' }],
    factions: [{ name: '测试势力' }, { name: '敌军' }],
  };
  const g = {
    player: 0, current: 0, year: 193, month: 1, books: 3, booksMax: 5,
    cities, officers, factions: [{ id: 0, ruler: 0, city: 0 }, { id: 1, ruler: null, city: 1 }],
  };
  const G = {
    data: () => data,
    cityName: (id) => data.cities[id]?.name || `城${id}`,
    name: (id) => data.officers[id]?.name || `武将${id}`,
    factionName: (_g, f) => data.factions[f]?.name || `势力${f}`,
  };
  const window = {
    __game: { g, G, mode: 'strategy', strategy: { refresh() {} }, debug: { hud() {} } },
    setTimeout, setInterval, clearTimeout, clearInterval,
  };
  const localStorage = { getItem: () => null, setItem() {} };
  const context = {
    window, localStorage, performance, Date, setTimeout, setInterval, clearTimeout, clearInterval,
    requestAnimationFrame: () => 0, fetch: async () => ({ ok: true, json: async () => ({ version: 'test' }) }),
  };
  vm.runInNewContext(source, context);
  return { window, g, G };
}

for (const count of [30, 83]) {
  const { window, g } = fakeGame(count);
  const t = window.__bwTrainer;
  assert.ok(t, `bridge ${count}`);

  t.setCity(0, { gold: 5000, rice: 6000, soldiersPerOfficer: 800 });
  assert.equal(g.cities[0].gold, 5000);
  assert.equal(g.cities[0].rice, 6000);
  assert.equal(g.officers[0].soldiers, 800);

  t.setOfficer(0, { war: 100, int: 99, soldiers: 999 });
  assert.equal(g.officers[0].war, 100);
  assert.equal(g.officers[0].int, 99);
  assert.equal(g.officers[0].soldiers, 999);

  t.maxCities('player');
  assert.equal(g.cities[0].gold, 999999);
  assert.equal(g.cities[1].gold, 10, 'enemy city left alone');

  t.maxOfficers();
  assert.equal(g.officers[0].war, 100);
  assert.equal(g.officers[0].level, 8);

  t.setGlobal({ merit: 43210 });
  assert.equal(g.merit, 43210);

  window.__bwLocks = { books: true, battle: true };
  window.__game.war = { field: { human: 'att', pool: { att: 2, def: 2 } } };
  t.applyLocks();
  assert.equal(g.books, 99);
  assert.equal(window.__game.war.field.pool.att, 999);

  const snap = await t.snapshot();
  assert.equal(snap.hasGame, true);
  assert.equal(snap.cities.length, count);
  assert.equal(snap.version, count >= 80 ? '0.7.8 / 天下' : '0.3.7 / 原版');
  assert.equal(snap.globals.merit, 43210);
  assert.equal(typeof t.installHotkeys, 'function');
}

console.log('bridge tests passed');
