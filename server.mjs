import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, normalize } from 'node:path';
import { CdpClient, waitForGamePage } from './lib/cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, 'public');
const bridge = readFileSync(join(here, 'lib', 'bridge.js'), 'utf8');
const games = {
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
  session = { client, port, connectedAt: Date.now() };
  if (Object.keys(locks).length) startLocks();
  return session;
}

async function launch(which, customPath) {
  const chosen = games[which];
  if (!chosen && !customPath) throw new Error('未知的游戏版本');
  const exe = customPath || chosen.exe;
  if (!exe) throw new Error('没有配置游戏路径');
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
    if (req.method === 'POST' && pathname === '/api/launch') {
      const b = await bodyOf(req);
      await launch(b.which, b.path);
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
    return json(res, 500, { ok: false, error: String(err?.message || err) });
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
  if (process.argv.includes('--open')) {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
});
