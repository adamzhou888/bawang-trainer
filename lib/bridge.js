(() => {
  const game = () => window.__game || null;
  const state = () => game()?.g || null;
  const core = () => game()?.G || null;
  const data = () => {
    try { return core()?.data?.() || null; } catch { return null; }
  };
  const int = (v, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : null;
  };
  const refresh = () => {
    const g = state();
    try { game()?.strategy?.refresh?.(g); } catch {}
    try { game()?.debug?.hud?.(); } catch {}
  };
  const nameOfCity = (id) => {
    try { return core()?.cityName?.(id) || data()?.cities?.[id]?.name || `城 ${id}`; }
    catch { return `城 ${id}`; }
  };
  const nameOfOfficer = (id) => {
    try { return core()?.name?.(id) || data()?.officers?.[id]?.name || `武将 ${id}`; }
    catch { return `武将 ${id}`; }
  };
  const factionOfCity = (c) => {
    try { return c.faction == null ? '无主' : (core()?.factionName?.(state(), c.faction) || `势力 ${c.faction}`); }
    catch { return String(c.faction); }
  };
  const ownerOfOfficer = (g, o) => {
    const c = g.cities.find((x) => x.officers?.includes(o.id));
    return c ? factionOfCity(c) : '未出仕';
  };
  let buildPromise = null;
  const buildInfo = () => {
    if (!buildPromise) buildPromise = fetch('build.json').then((r) => r.ok ? r.json() : {}).catch(() => ({}));
    return buildPromise;
  };

  const cityLimits = {
    gold: [0, 999999], rice: [0, 999999], pop: [0, 9999], land: [0, 999],
    industry: [0, 999], disaster: [0, 99], gov: [0, 99], reserve: [0, 10000],
    treasure: [0, 99], wall: [0, 9999], riot: [0, 99],
  };
  const officerLimits = {
    hp: [1, 100], war: [1, 100], int: [1, 100], loyalty: [0, 100], virtue: [1, 100],
    exp: [0, 999999], soldiers: [0, 1000], level: [1, 8], weapon: [0, 23], armor: [0, 7],
  };

  function applyFields(obj, patch, limits) {
    for (const [key, range] of Object.entries(limits)) {
      if (patch[key] === undefined || patch[key] === '') continue;
      const n = int(patch[key], range[0], range[1]);
      if (n !== null) obj[key] = n;
    }
  }

  function setCity(id, patch) {
    const g = state();
    if (!g) throw new Error('还没有进入游戏记录');
    const c = g.cities[Number(id)];
    if (!c) throw new Error('城池不存在');
    applyFields(c, patch, cityLimits);
    if (patch.soldiersPerOfficer !== undefined) {
      const n = int(patch.soldiersPerOfficer, 0, 1000);
      for (const oid of c.officers || []) if (g.officers[oid]) g.officers[oid].soldiers = n;
    }
    refresh();
    return { ok: true };
  }

  function setAllCities(patch, scope = 'all') {
    const g = state();
    if (!g) throw new Error('还没有进入游戏记录');
    for (const c of g.cities) {
      if (scope === 'player' && c.faction !== g.player) continue;
      applyFields(c, patch, cityLimits);
      if (patch.soldiersPerOfficer !== undefined) {
        const n = int(patch.soldiersPerOfficer, 0, 1000);
        for (const oid of c.officers || []) if (g.officers[oid]) g.officers[oid].soldiers = n;
      }
    }
    refresh();
    return { ok: true };
  }

  function maxCities(scope = 'all') {
    return setAllCities({
      gold: 999999, rice: 999999, pop: 9999, land: 999, industry: 999,
      disaster: 99, gov: 99, reserve: 10000, treasure: 99, wall: 9999, riot: 0,
      soldiersPerOfficer: 1000,
    }, scope);
  }

  function setOfficer(id, patch) {
    const g = state();
    if (!g) throw new Error('还没有进入游戏记录');
    const o = g.officers[Number(id)];
    if (!o) throw new Error('武将不存在');
    applyFields(o, patch, officerLimits);
    refresh();
    return { ok: true };
  }

  function setAllOfficers(patch) {
    const g = state();
    if (!g) throw new Error('还没有进入游戏记录');
    for (const o of g.officers) if (o) applyFields(o, patch, officerLimits);
    refresh();
    return { ok: true };
  }

  function maxOfficers() {
    return setAllOfficers({ hp: 100, war: 100, int: 100, loyalty: 100, virtue: 100, exp: 999999, soldiers: 1000, level: 8, weapon: 23, armor: 7 });
  }

  function setGlobal(patch) {
    const g = state();
    if (!g) throw new Error('还没有进入游戏记录');
    if (patch.books !== undefined) {
      g.books = int(patch.books, 0, 999) ?? g.books;
      g.booksMax = int(patch.booksMax, 0, 999) ?? Math.max(g.booksMax || 0, g.books);
    }
    if (patch.merit !== undefined) g.merit = int(patch.merit, 0, 99999) ?? (g.merit ?? 0);
    if (patch.cheat !== undefined) g.cheat = !!patch.cheat;
    if (patch.aiFast !== undefined) {
      try { localStorage.setItem('hd2d-ai-fast', patch.aiFast ? '1' : '0'); } catch {}
    }
    refresh();
    return { ok: true };
  }

  function installClock() {
    if (window.__bwClock) return window.__bwClock;
    const pn = performance.now.bind(performance), dn = Date.now.bind(Date);
    const st = window.setTimeout.bind(window), si = window.setInterval.bind(window), raf = window.requestAnimationFrame.bind(window);
    let k = 1, realAt = pn(), virtAt = realAt, dateAt = dn();
    const now = () => virtAt + (pn() - realAt) * k;
    performance.now = now;
    Date.now = () => dateAt + (pn() - realAt) * k;
    window.setTimeout = (fn, ms = 0, ...args) => st(fn, Math.max(0, Number(ms) || 0) / k, ...args);
    window.setInterval = (fn, ms = 0, ...args) => si(fn, Math.max(1, Number(ms) || 0) / k, ...args);
    window.requestAnimationFrame = (cb) => raf(() => cb(now()));
    window.__bwClock = {
      get: () => k,
      set(n) {
        const v = now(); virtAt = v; realAt = pn(); dateAt = dn();
        k = Math.max(0.25, Math.min(8, Number(n) || 1));
      },
    };
    return window.__bwClock;
  }

  function setSpeed(scale) {
    installClock().set(Number(scale) || 1);
    return { ok: true, speed: window.__bwClock.get() };
  }

  // Hold F6 or the middle mouse button for a temporary 4× cast/battle presentation.
  // The wrapper is installed on first use, so a normal session keeps the game's own clock.
  function installHotkeys() {
    if (window.__bwHotkeysInstalled) return { ok: true, already: true };
    window.__bwHotkeysInstalled = true;
    let previous = 1;
    const on = () => {
      if (window.__bwBoost) return;
      const clock = installClock();
      previous = clock.get();
      clock.set(Math.max(4, previous));
      window.__bwBoost = true;
    };
    const off = () => {
      if (!window.__bwBoost) return;
      installClock().set(previous || 1);
      window.__bwBoost = false;
    };
    const down = (e) => {
      if (e.key === 'F6' || e.code === 'F6') {
        e.preventDefault(); e.stopPropagation(); on();
      } else if (e.type === 'mousedown' && e.button === 1) {
        e.preventDefault(); e.stopPropagation(); on();
      }
    };
    const up = (e) => {
      if (e.key === 'F6' || e.code === 'F6' || (e.type === 'mouseup' && e.button === 1)) {
        e.preventDefault(); e.stopPropagation(); off();
      }
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('mousedown', down, true);
    window.addEventListener('mouseup', up, true);
    window.addEventListener('blur', off);
    window.__bwHotkeys = { key: 'F6', mouse: 'middle', get active() { return !!window.__bwBoost; } };
    return { ok: true, key: 'F6', mouse: 'middle' };
  }

  function endTurn() {
    const words = ['结束本月', '结束本日', '结束这月', '结束回合'];
    const button = [...document.querySelectorAll('button')].find((b) => !b.disabled && words.some((w) => b.textContent.includes(w)));
    if (!button) return { ok: false, error: '当前画面没有找到结束按钮' };
    const text = button.textContent.trim().replace(/\s+/g, ' ');
    button.click();
    return { ok: true, text };
  }

  function applyLocks() {
    const g = state();
    const locks = window.__bwLocks || {};
    if (!g) return { ok: false };
    if (locks.books && g.current === g.player && !g.over) {
      g.books = Math.max(g.books || 0, 99);
      g.booksMax = Math.max(g.booksMax || 0, 99);
      if (g.officerBooks) g.acted = {};
    }
    if (locks.battle) {
      const f = game()?.war?.field;
      if (f?.pool && f.human) f.pool[f.human] = 999;
    }
    if (locks.aiFast) {
      try { localStorage.setItem('hd2d-ai-fast', '1'); } catch {}
    }
    return { ok: true };
  }

  async function snapshot() {
    const g = state(), d = data(), build = await buildInfo();
    if (!g) return { ok: true, hasGame: false, error: '还没有进入游戏记录', build, mode: game()?.mode || 'title' };
    const player = g.factions?.[g.player] || null;
    const cities = (g.cities || []).map((c) => ({
      id: c.id, name: nameOfCity(c.id), faction: c.faction, factionName: factionOfCity(c),
      gold: c.gold, rice: c.rice, pop: c.pop, land: c.land, industry: c.industry,
      disaster: c.disaster, gov: c.gov, reserve: c.reserve, treasure: c.treasure,
      wall: c.wall, riot: c.riot, officers: (c.officers || []).length,
      troops: (c.officers || []).reduce((sum, id) => sum + (g.officers[id]?.soldiers || 0), 0),
    }));
    const officers = [];
    (g.officers || []).forEach((o, id) => {
      if (!o) return;
      officers.push({
        id, name: nameOfOfficer(id), war: o.war, int: o.int, hp: o.hp, loyalty: o.loyalty,
        virtue: o.virtue, exp: o.exp, soldiers: o.soldiers, level: o.level,
        weapon: o.weapon, armor: o.armor, owner: ownerOfOfficer(g, o),
      });
    });
    const war = game()?.war || null;
    return {
      ok: true,
      hasGame: true,
      build,
      version: g.cities?.length >= 80 ? '0.7.8 / 天下' : '0.3.7 / 原版',
      mode: game()?.mode || 'unknown',
      player: player ? { id: g.player, name: core()?.factionName?.(g, g.player) || nameOfCity(player.city) } : null,
      globals: {
        year: g.year, month: g.month, books: g.books, booksMax: g.booksMax,
        merit: g.merit ?? 0,
        current: g.current, player: g.player, officerBooks: !!g.officerBooks,
        aiFast: localStorage.getItem('hd2d-ai-fast') !== '0',
      },
      war: war ? { flat: !!war.flat, human: war.field?.human, turn: war.field?.turn, day: war.field?.day, pool: war.field?.pool } : null,
      cities, officers,
      locks: window.__bwLocks || {},
      speed: window.__bwClock?.get?.() || 1,
    };
  }

  window.__bwTrainer = {
    snapshot, setCity, setAllCities, maxCities, setOfficer, setAllOfficers, maxOfficers,
    setGlobal, setSpeed, endTurn, applyLocks, installHotkeys,
  };
  return { ok: true };
})()
