import { setTimeout as sleep } from 'node:timers/promises';

const PAGE_WAIT_MS = 30000;

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

export async function waitForGamePage(port, timeout = PAGE_WAIT_MS) {
  const deadline = Date.now() + timeout;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const pages = await getJson(`http://127.0.0.1:${port}/json`);
      const page = pages.find((p) => p.type === 'page' && p.url.includes('app://game'));
      if (page?.webSocketDebuggerUrl) return page;
      last = `pages: ${pages.map((p) => p.url).join(', ')}`;
    } catch (err) {
      last = String(err?.message || err);
    }
    await sleep(300);
  }
  throw new Error(`游戏调试端口没有出现（${port}）：${last || '超时'}`);
}

export class CdpClient {
  constructor(page) {
    this.page = page;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        this.ws.removeEventListener('error', onError);
        resolve();
      };
      const onError = (err) => {
        this.ws.removeEventListener('open', onOpen);
        reject(err);
      };
      this.ws.addEventListener('open', onOpen, { once: true });
      this.ws.addEventListener('error', onError, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (!msg.id) return;
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      if (msg.error) waiter.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else waiter.resolve(msg.result);
    });
    this.ws.addEventListener('close', () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error('游戏调试连接已断开'));
      this.pending.clear();
    });
    await this.send('Runtime.enable');
    await this.send('Page.enable').catch(() => {});
    return this;
  }

  send(method, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP 未连接'));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression, { awaitPromise = true, timeout = 5000 } = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
      timeout,
    });
    if (result.exceptionDetails) {
      const ex = result.exceptionDetails;
      throw new Error(ex.exception?.description || ex.text || '页面脚本执行失败');
    }
    return result.result?.value;
  }

  close() {
    try { this.ws?.close(); } catch {}
    this.ws = null;
  }
}
