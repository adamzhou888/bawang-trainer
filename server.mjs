import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { basename, dirname, extname, join, normalize } from 'node:path';
import { promisify } from 'node:util';
import { CdpClient, waitForGamePage } from './lib/cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, 'public');
const bridge = readFileSync(join(here, 'lib', 'bridge.js'), 'utf8');
const platform = process.platform;
const games = platform === 'darwin' ? {
  old: { label: '旧版 0.3.7', exe: join(process.env.HOME || '', 'Applications', 'BaWang HD-2D.app') },
  new: { label: '新版 0.7.8', exe: '/Applications/BaWang HD-2D.app' },
} : {
  old: { label: '旧版 0.3.7', exe: 'D:\\games\\BaWang HD-2D-0.3.6-win-x64\\BaWang HD-2D.exe' },
  new: { label: '新版 0.7.8', exe: 'D:\\games\\BaWang HD-2D-0.7.8-win-x64\\BaWang HD-2D.exe' },
};
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};
let session = null;
let lockTimer = null;
let locks = {};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);

function resolveGamePath(raw, which) {
  let p = String(raw || games[which]?.exe || '').trim().replace(/^["']|["']$/g, '');
  if (!p) return '';
  if (p === '~' || p.startsWith('~/')) p = join(process.env.HOME || '', p.slice(1));
  if (platform === 'darwin' && p.endsWith('.app')) {
    const macos = join(p, 'Contents', 'MacOS');
    const named = join(macos, basename(p, '.app'));
    if (existsSync(named)) return named;
    try {
      const first = readdirSync(macos).find((name) => {
        const f = join(macos, name);
        try { return statSync(f).isFile(); } catch { return false; }
      });
      if (first) return join(macos, first);
    } catch {}
  }
  try {
    if (existsSync(p) && statSync(p).isDirectory()) {
      const inside = join(p, platform === 'darwin' ? 'BaWang HD-2D' : 'BaWang HD-2D.exe');
      if (existsSync(inside)) return inside;
    }
  } catch {}
  return p;
}

function pathStatus(raw, which) {
  const resolved = resolveGamePath(raw, which);
  return { ok: !!resolved && existsSync(resolved) && !statSync(resolved).isDirectory(), path: resolved };
}

function openBrowser(url) {
  if (platform === 'darwin') return spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  if (platform === 'win32') return spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
}

async function runningGamePids() {
  if (platform === 'win32') {
    try {
      const { stdout } = await run('tasklist', ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq BaWang HD-2D.exe']);
      return stdout.split(/\r?\n/).map((line) => {
        const m = line.match(/^"BaWang HD-2D\.exe","(\d+)"/i);
        return m ? Number(m[1]) : null;
      }).filter(Boolean);
    } catch { return []; }
  }
  try {
    const { stdout } = await run('ps', ['-A', '-o', 'pid=,command=']);
    return stdout.split(/\r?\n/).filter((line) => /BaWang HD-2D|Three Kingdoms HD-2D/.test(line))
      .map((line) => Number(line.trim().split(/\s+/)[0])).filter(Boolean);
  } catch { return []; }
}

async function stopGameProcesses(pids) {
  for (const pid of pids) {
    try {
      if (platform === 'win32') await run('taskkill', ['/PID', String(pid), '/F', '/T']);
      else process.kill(pid, 'SIGTERM');
    } catch {}
  }
  if (platform !== 'win32') {
    await sleep(800);
    for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  }
}

function json(res, code, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function bodyOf(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('请求内容不是 JSON'); }
}

async function freePort(start = 9333) {
  for (let port = start; port < start + 40; port++) {
    const ok = await new Promise((resolve) => {
      const s = createNetServer();
      s.once('error', () => resolve(false));
      s.once('listening', () => s.close(() => resolve(true)));
      s.listen(port, '127.0.0.1');
    });
    if (ok) return port;
  }
  throw new Error('没有可用的本地调试端口');
}

function stopTimer() {
  if (lockTimer) clearInterval(lockTimer);
  lockTimer = null;
}

function stopLocks() {
  locks = {};
  stopTimer();
}

function startLocks() {
  stopTimer();
  lockTimer = setInterval(async () => {
    if (!session?.client || !Object.values(locks).some(Boolean)) return;
    try { await session.client.evaluate('window.__bwTrainer?.applyLocks()'); }
    catch { /* the next reconnect will report it */ }
  }, 500);
}

async function connect(port) {
  if (session) {
    try { session.client.close(); } catch {}
    session = null;
  }
  const page = await waitForGamePage(port);
  const client = await new CdpClient(page).connect();
  const injected = await client.evaluate(bridge, { awaitPromise: false });
  if (!injected?.ok) {
    client.close();
    throw new Error('没有找到游戏数据接口，请先在游戏里读取或开始一局');
  }
  await client.evaluate('window.__bwTrainer?.installHotkeys?.()').catch(() => {});
  session = { client, port, connectedAt: Date.now() };
  if (Object.keys(locks).length) startLocks();
  return session;
}

async function launch(which, customPath, force = false) {
  const chosen = games[which];
  if (!chosen && !customPath) throw new Error('未知的游戏版本');
  const exe = resolveGamePath(customPath, which);
  if (!exe) throw new Error('没有配置游戏路径');
  if (!existsSync(exe) || statSync(exe).isDirectory()) {
    throw new Error(`找不到游戏程序：${exe}。请在“游戏路径”里填写实际的 exe 或 .app 路径`);
  }
  const running = await runningGamePids();
  if (running.length && !force) {
    const err = new Error('游戏已经在运行，但没有带调试端口。请先保存进度，再点“重启并连接”。');
    err.code = 'GAME_RUNNING'; err.pids = running;
    throw err;
  }
  if (running.length && force) {
    await stopGameProcesses(running);
    await sleep(1200);
  }
  const port = await freePort(9333);
  const child = spawn(exe, [`--remote-debugging-port=${port}`], {
    detached: true, stdio: 'ignore', windowsHide: false,
  });
  child.unref();
  try {
    return await connect(port);
  } catch (err) {
    throw new Error(`${err.message}。如果游戏已经在运行，请先完全退出旧游戏进程，再从修改器启动。`);
  }
}

async function call(method, args = []) {
  if (!session?.client) throw new Error('还没有连接游戏');
  const payload = JSON.stringify(args);
  const value = await session.client.evaluate(`window.__bwTrainer[${JSON.stringify(method)}](...${payload})`, { timeout: 15000 });
  if (value == null) throw new Error('游戏没有返回结果');
  return value;
}

async function handleApi(req, res, pathname) {
  try {
    if (req.method === 'GET' && pathname === '/api/state') {
      if (!session) return json(res, 409, { ok: false, error: '还没有连接游戏' });
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'GET' && pathname === '/api/config') {
      return json(res, 200, {
        ok: true, platform,
        defaults: Object.fromEntries(Object.entries(games).map(([key, value]) => [key, value.exe])),
        resolved: Object.fromEntries(Object.entries(games).map(([key]) => [key, pathStatus('', key)])),
      });
    }
    if (req.method === 'POST' && pathname === '/api/check') {
      const b = await bodyOf(req);
      return json(res, 200, { ok: true, ...pathStatus(b.path, b.which) });
    }
    if (req.method === 'POST' && pathname === '/api/launch') {
      const b = await bodyOf(req);
      await launch(b.which, b.path);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/restart') {
      const b = await bodyOf(req);
      await launch(b.which, b.path, true);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/attach') {
      const b = await bodyOf(req);
      const port = Number(b.port || 9333);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口不正确');
      await connect(port);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/disconnect') {
      if (session?.client) {
        try { await session.client.evaluate('window.__bwClock?.set?.(1)'); } catch {}
        session.client.close();
      }
      session = null; stopLocks();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && pathname === '/api/city') {
      const b = await bodyOf(req);
      await call('setCity', [b.id, b.fields || {}]);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/cities') {
      const b = await bodyOf(req);
      if (b.max) await call('maxCities', [b.scope || 'all']);
      else await call('setAllCities', [b.fields || {}, b.scope || 'all']);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/officer') {
      const b = await bodyOf(req);
      await call('setOfficer', [b.id, b.fields || {}]);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/officers') {
      const b = await bodyOf(req);
      if (b.max) await call('maxOfficers');
      else await call('setAllOfficers', [b.fields || {}]);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/global') {
      const b = await bodyOf(req);
      await call('setGlobal', [b.fields || {}]);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/speed') {
      const b = await bodyOf(req);
      await call('setSpeed', [Number(b.scale) || 1]);
      return json(res, 200, await call('snapshot'));
    }
    if (req.method === 'POST' && pathname === '/api/end-turn') {
      return json(res, 200, await call('endTurn'));
    }
    if (req.method === 'POST' && pathname === '/api/locks') {
      const b = await bodyOf(req);
      locks = { ...locks, [b.name]: !!b.on };
      await session.client.evaluate(`window.__bwLocks = ${JSON.stringify(locks)}; window.__bwTrainer.applyLocks()`);
      startLocks();
      return json(res, 200, await call('snapshot'));
    }
    return json(res, 404, { ok: false, error: '接口不存在' });
  } catch (err) {
    return json(res, 500, { ok: false, error: String(err?.message || err), code: err?.code || null, pids: err?.pids || null });
  }
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = normalize(join(publicDir, rel));
  if (!file.startsWith(publicDir)) return json(res, 403, { ok: false, error: '禁止访问' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (err) {
    console.error(`static 404: ${file}: ${err?.message || err}`);
    json(res, 404, { ok: false, error: '文件不存在' });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url.pathname);
  return serveStatic(req, res, url.pathname);
});

const PORT = Number(process.env.BW_TRAINER_PORT || 8787);
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`霸王大陆 HD-2D 修改器: ${url}`);
  console.log(`public: ${publicDir}`);
  if (process.argv.includes('--open')) openBrowser(url);
});
