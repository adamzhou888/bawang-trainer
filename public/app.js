const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
let state = null;
let cityId = null;
let officerId = null;

function log(text, kind = '') {
  const el = $('#log');
  const time = new Date().toLocaleTimeString();
  el.textContent += `\n[${time}] ${text}`;
  el.scrollTop = el.scrollHeight;
  const msg = $('#message');
  msg.textContent = text;
  msg.className = `message ${kind}`;
}

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.code = data.code; err.pids = data.pids;
    throw err;
  }
  return data;
}

function loadPaths(config) {
  const fallback = config?.defaults || {};
  for (const which of ['old', 'new']) {
    const key = `bw-path-${which}`;
    const el = $(which === 'old' ? '#pathOld' : '#pathNew');
    el.value = localStorage.getItem(key) || fallback[which] || '';
    el.addEventListener('input', () => localStorage.setItem(key, el.value));
  }
  $('#platform').textContent = config?.platform === 'darwin' ? 'macOS' : config?.platform === 'win32' ? 'Windows' : (config?.platform || '');
}

async function loadConfig() {
  try { loadPaths(await api('/api/config')); }
  catch (err) { log(err.message, 'error'); }
}

function option(select, value, text) {
  const o = document.createElement('option');
  o.value = String(value); o.textContent = text;
  select.append(o);
}

function fillSelect(select, rows, selected, label) {
  select.replaceChildren();
  for (const row of rows) option(select, row.id, label(row));
  if (selected != null && rows.some((r) => r.id === selected)) select.value = String(selected);
  else if (rows.length) select.value = String(rows[0].id);
}

function render() {
  const connected = !!state?.ok;
  $('#status').textContent = connected ? (state.port ? `已连接 :${state.port}` : '已连接') : '未连接';
  $('#status').className = `status ${connected ? 'on' : 'off'}`;
  $('#sumVersion').textContent = state?.version || '—';
  $('#sumMode').textContent = state?.mode === 'war' ? '战场' : state?.mode === 'strategy' ? '战略地图' : state?.mode || '—';
  $('#sumPlayer').textContent = state?.player?.name || '—';
  $('#sumBooks').textContent = state?.globals ? `${state.globals.books ?? '—'} / ${state.globals.booksMax ?? '—'}` : '—';
  $('#sumMerit').textContent = state?.globals?.merit ?? '—';
  $('#meritInput').value = state?.globals?.merit ?? '';
  $('#sumSpeed').textContent = state?.speed ? `${state.speed}×` : '—';
  const cities = state?.cities || [];
  const officers = state?.officers || [];
  fillSelect($('#citySelect'), cities, cityId, (c) => `${c.name} · ${c.factionName}`);
  fillSelect($('#officerSelect'), officers, officerId, (o) => `${o.name} · ${o.owner}`);
  cityId = Number($('#citySelect').value);
  officerId = Number($('#officerSelect').value);
  const c = cities.find((x) => x.id === cityId);
  if (c) {
    for (const el of $$('[data-city]')) {
      const key = el.dataset.city;
      el.value = key === 'soldiersPerOfficer' ? '' : (c[key] ?? '');
    }
    $('#cityTroops').textContent = c.troops ?? '—';
  }
  const o = officers.find((x) => x.id === officerId);
  if (o) {
    for (const el of $$('[data-officer]')) el.value = o[el.dataset.officer] ?? '';
    $('#officerOwner').textContent = o.owner || '—';
  }
  const locks = state?.locks || {};
  $('#lockBooks').checked = !!locks.books;
  $('#lockBattle').checked = !!locks.battle;
  $('#lockAiFast').checked = !!locks.aiFast;
}

async function refresh(showError = true) {
  try {
    state = await api('/api/state');
    render();
    return true;
  } catch (err) {
    if (showError) log(err.message, 'error');
    return false;
  }
}

async function doPost(path, body, message) {
  try {
    const data = await api(path, body);
    if (data?.cities || data?.officers) { state = data; render(); }
    else await refresh(false);
    log(message, 'ok');
  } catch (err) { log(err.message, 'error'); }
}

function fields(selector) {
  const out = {};
  for (const el of $$(selector)) {
    if (el.value === '') continue;
    out[el.dataset[selector.includes('city') ? 'city' : 'officer']] = Number(el.value);
  }
  return out;
}

$$('[data-launch]').forEach((b) => b.addEventListener('click', async () => {
  try {
    log(`正在启动 ${b.textContent}……`);
    const path = $(b.dataset.launch === 'old' ? '#pathOld' : '#pathNew').value.trim();
    state = await api('/api/launch', { which: b.dataset.launch, path });
    render(); log('已连接游戏', 'ok');
  } catch (err) { log(err.message, 'error'); }
}));

$$('[data-restart]').forEach((b) => b.addEventListener('click', async () => {
  const which = b.dataset.restart;
  if (!confirm(`重启${which === 'old' ? '旧版' : '新版'}游戏并连接？\n\n会关闭当前正在运行的游戏，未保存的进度会丢失。`)) return;
  try {
    const path = $(which === 'old' ? '#pathOld' : '#pathNew').value.trim();
    log('正在重启游戏并连接……');
    state = await api('/api/restart', { which, path });
    render(); log('游戏已重启并连接', 'ok');
  } catch (err) { log(err.message, 'error'); }
}));

$('#checkPaths').addEventListener('click', async () => {
  for (const which of ['old', 'new']) {
    const path = $(which === 'old' ? '#pathOld' : '#pathNew').value.trim();
    try {
      const r = await api('/api/check', { which, path });
      log(`${which === 'old' ? '旧版' : '新版'}路径：${r.ok ? '可用' : '不可用'} ${r.path}`, r.ok ? 'ok' : 'error');
    } catch (err) { log(err.message, 'error'); }
  }
});

$('#attach').addEventListener('click', async () => {
  try { state = await api('/api/attach', { port: Number($('#port').value) }); render(); log('已连接游戏', 'ok'); }
  catch (err) { log(err.message, 'error'); }
});
$('#disconnect').addEventListener('click', async () => {
  try { await api('/api/disconnect', {}); state = null; render(); log('已断开', 'ok'); }
  catch (err) { log(err.message, 'error'); }
});
$('#refresh').addEventListener('click', () => refresh());

$$('.tabs button').forEach((b) => b.addEventListener('click', () => {
  $$('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
  $$('.tab').forEach((x) => x.classList.toggle('active', x.id === `tab-${b.dataset.tab}`));
}));

$('#citySelect').addEventListener('change', () => { cityId = Number($('#citySelect').value); render(); });
$('#officerSelect').addEventListener('change', () => { officerId = Number($('#officerSelect').value); render(); });
$('#cityApply').addEventListener('click', () => doPost('/api/city', { id: cityId, fields: fields('[data-city]') }, '城池数据已应用'));
$('#cityMax').addEventListener('click', () => { if (confirm('把当前城池拉满？')) doPost('/api/city', { id: cityId, fields: { gold: 999999, rice: 999999, pop: 9999, land: 999, industry: 999, disaster: 99, gov: 99, reserve: 10000, treasure: 99, wall: 9999, soldiersPerOfficer: 1000 } }, '当前城池已拉满'); });
$('#citiesMaxPlayer').addEventListener('click', () => { if (confirm('把玩家全部城池拉满？')) doPost('/api/cities', { max: true, scope: 'player' }, '玩家全城已拉满'); });
$('#citiesMaxAll').addEventListener('click', () => { if (confirm('把包括敌方在内的全部城池拉满？')) doPost('/api/cities', { max: true, scope: 'all' }, '全部城池已拉满'); });
$('#officerApply').addEventListener('click', () => doPost('/api/officer', { id: officerId, fields: fields('[data-officer]') }, '武将数据已应用'));
$('#officerMax').addEventListener('click', () => { if (confirm('把当前武将拉满？')) doPost('/api/officer', { id: officerId, fields: { war: 100, int: 100, hp: 100, loyalty: 100, virtue: 100, exp: 999999, soldiers: 1000, level: 8, weapon: 23, armor: 7 } }, '当前武将已拉满'); });
$('#officersMaxAll').addEventListener('click', () => { if (confirm('把全部武将拉满？')) doPost('/api/officers', { max: true }, '全部武将已拉满'); });
$('#globalMaxCities').addEventListener('click', () => { if (confirm('全部城池拉满？')) doPost('/api/cities', { max: true, scope: 'all' }, '全部城池已拉满'); });
$('#globalMaxOfficers').addEventListener('click', () => { if (confirm('全部武将拉满？')) doPost('/api/officers', { max: true }, '全部武将已拉满'); });
$('#endTurn').addEventListener('click', async () => { try { const r = await api('/api/end-turn', {}); log(r.ok ? `已点击 ${r.text}` : r.error, r.ok ? 'ok' : 'error'); } catch (err) { log(err.message, 'error'); } });
$('#meritApply').addEventListener('click', () => doPost('/api/global', { fields: { merit: Number($('#meritInput').value) } }, '军功已修改'));
$('#meritMax').addEventListener('click', () => doPost('/api/global', { fields: { merit: 99999 } }, '军功已拉满'));
$('#meritInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#meritApply').click(); });
$('#meritInput').addEventListener('change', () => $('#meritApply').click());
$('#sumMeritCard').addEventListener('click', () => {
  $$('.tabs button').find((b) => b.dataset.tab === 'global')?.click();
  $('#meritInput').focus();
  $('#meritInput').select();
});

for (const el of $$('[data-speed]')) el.addEventListener('click', () => doPost('/api/speed', { scale: Number(el.dataset.speed) }, `游戏速度设为 ${el.dataset.speed}×`));
for (const [id, name] of [['lockBooks', 'books'], ['lockBattle', 'battle'], ['lockAiFast', 'aiFast']]) {
  $('#' + id).addEventListener('change', (e) => doPost('/api/locks', { name, on: e.target.checked }, `${name} ${e.target.checked ? '开' : '关'}`));
}

setInterval(() => { if (state?.ok) refresh(false); }, 5000);
loadConfig();
refresh(false);
