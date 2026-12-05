#!/usr/bin/env node
/**
 * OpenVoxel Multiplayer V2 — Real 2-Browser Chromium E2E Verification
 *
 * Spins up a real local HTTP server serving `dist/` + executing the real
 * `functions/api/*` handlers against an in-memory SQLite DB (`node:sqlite`),
 * launches headless Chromium via CDP with TWO completely isolated browser
 * contexts (Host & Guest), and verifies end-to-end:
 *   1. Host creates room from live UI -> gets room code
 *   2. Guest joins by code from live UI -> enters world in 1 RTT
 *   3. Exact identical `world.seed`, `world.worldMode`, `world.getWorldFingerprint()`,
 *      and 128+ sampled `(x, y, z)` block IDs across 4 chunks!
 *   4. Bidirectional live block sync (Host places Gold -> Guest sees it;
 *      Guest places Diamond -> Host sees it)
 *   5. Host leaves via Pause Menu `#pause-mp-leave` -> Guest stays connected,
 *      auto-becomes active host, and places a 3rd block (Glowstone) while Host is away!
 *   6. Host opens Online Hub, sees pinned "Your Active Room" banner, clicks Rejoin ->
 *      loads back into the exact same world, sees Guest, and sees Guest's Glowstone block!
 *   7. Host clicks `#pause-mp-close` -> Guest receives `room_closed` and exits cleanly!
 *   8. 0 console errors, 0 uncaught page errors, 0 WebGL errors, 0 404/5xx requests
 *      across BOTH browsers!
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createSqliteD1 } from './_sqlite_d1_shim.mjs';
import * as authApi from '../functions/api/auth.js';
import * as profileApi from '../functions/api/profile.js';
import * as presenceApi from '../functions/api/presence.js';
import * as messagesApi from '../functions/api/messages.js';
import * as roomsApi from '../functions/api/rooms.js';
import * as roomCodeApi from '../functions/api/rooms/[code].js';
import * as realmsApi from '../functions/api/realms.js';
import * as realmIdApi from '../functions/api/realms/[id].js';
import * as worldsApi from '../functions/api/worlds.js';
import * as worldIdApi from '../functions/api/worlds/[id].js';
import * as featuredApi from '../functions/api/featured.js';
import * as galleryApi from '../functions/api/gallery.js';
import * as leaderboardApi from '../functions/api/leaderboard.js';
import * as packsApi from '../functions/api/packs.js';
import * as replaysApi from '../functions/api/replays.js';
import * as snapshotsApi from '../functions/api/snapshots.js';
import * as worldmapApi from '../functions/api/worldmap.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000 });
      return bin;
    } catch (_) {}
  }
  throw new Error('No headless Chrome/Chromium binary found.');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, { timeoutMs = 20000, intervalMs = 150, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastVal;
  while (Date.now() < deadline) {
    try {
      lastVal = await fn();
      if (lastVal) return lastVal;
    } catch (_) {}
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label} (last=${JSON.stringify(lastVal)})`);
}

// ---------------------------------------------------------------------------
// Local Full-Stack HTTP Server (serves dist/ + executes real functions/api/*)
// ---------------------------------------------------------------------------
function startFullStackServer(db, port) {
  const staticRoutes = new Map([
    ['/api/auth', authApi],
    ['/api/profile', profileApi],
    ['/api/presence', presenceApi],
    ['/api/messages', messagesApi],
    ['/api/rooms', roomsApi],
    ['/api/realms', realmsApi],
    ['/api/worlds', worldsApi],
    ['/api/featured', featuredApi],
    ['/api/gallery', galleryApi],
    ['/api/leaderboard', leaderboardApi],
    ['/api/packs', packsApi],
    ['/api/replays', replaysApi],
    ['/api/snapshots', snapshotsApi],
    ['/api/worldmap', worldmapApi]
  ]);

  function resolveApiHandler(pathname) {
    if (staticRoutes.has(pathname)) {
      return { mod: staticRoutes.get(pathname), params: {} };
    }
    let m = pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (m) return { mod: roomCodeApi, params: { code: decodeURIComponent(m[1]) } };
    m = pathname.match(/^\/api\/realms\/([^/]+)$/);
    if (m) return { mod: realmIdApi, params: { id: decodeURIComponent(m[1]) } };
    m = pathname.match(/^\/api\/worlds\/([^/]+)$/);
    if (m) return { mod: worldIdApi, params: { id: decodeURIComponent(m[1]) } };
    return null;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const origin = `http://127.0.0.1:${port}`;
      const urlObj = new URL(req.url || '/', origin);
      const pathname = urlObj.pathname;

      if (pathname.startsWith('/api/')) {
        const resolved = resolveApiHandler(pathname);
        if (!resolved) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Unknown API route' }));
          return;
        }
        const method = (req.method || 'GET').toUpperCase();
        const handler = resolved.mod[method];
        if (typeof handler !== 'function') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
          return;
        }

        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const bodyBuf = Buffer.concat(chunks);

        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) headers.set(k, v.join(', '));
          else headers.set(k, v);
        }

        const webReq = new Request(urlObj.toString(), {
          method,
          headers,
          body: (method === 'GET' || method === 'HEAD' || bodyBuf.length === 0) ? undefined : bodyBuf
        });

        const webRes = await handler(webReq, { env: { DB: db }, params: resolved.params });
        const resHeaders = {};
        webRes.headers.forEach((v, k) => { resHeaders[k] = v; });
        const outBuf = Buffer.from(await webRes.arrayBuffer());
        res.writeHead(webRes.status, resHeaders);
        res.end(outBuf);
        return;
      }

      // Serve static files from dist/
      let relPath = pathname === '/' ? '/index.html' : pathname;
      try { relPath = decodeURIComponent(relPath); } catch (_) {}
      const fullPath = path.resolve(DIST_DIR, '.' + relPath);
      if (!fullPath.startsWith(DIST_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      console.error('[E2E server error]', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Server error' }));
      }
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

// ---------------------------------------------------------------------------
// Minimal Native Node 22 CDP Client (supports browser-level + session targets)
// ---------------------------------------------------------------------------
class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (e) => reject(new Error(`CDP WS error: ${e.message || e}`)));
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          else res(msg.result);
        } else if (msg.method) {
          const key = (msg.sessionId || '') + ':' + msg.method;
          const arr = this.listeners.get(key) || [];
          for (const fn of arr) fn(msg.params, msg.sessionId);
        }
      });
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, fn, sessionId = '') {
    const key = sessionId + ':' + method;
    if (!this.listeners.has(key)) this.listeners.set(key, []);
    this.listeners.get(key).push(fn);
  }

  close() {
    try { this.ws && this.ws.close(); } catch (_) {}
  }
}

class BrowserPage {
  constructor(cdp, sessionId, label) {
    this.cdp = cdp;
    this.sessionId = sessionId;
    this.label = label;
    this.consoleErrors = [];
    this.pageErrors = [];
    this.failedRequests = [];
    this.webglErrors = [];
  }

  async init() {
    await this.cdp.send('Page.enable', {}, this.sessionId);
    await this.cdp.send('Runtime.enable', {}, this.sessionId);
    await this.cdp.send('Network.enable', {}, this.sessionId);
    await this.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false
    }, this.sessionId);

    this.cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        const text = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        if (/WebGL/i.test(text)) this.webglErrors.push(text);
        this.consoleErrors.push(text);
      }
    }, this.sessionId);

    this.cdp.on('Runtime.exceptionThrown', (p) => {
      const desc = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'Uncaught exception';
      this.pageErrors.push(desc);
    }, this.sessionId);

    this.cdp.on('Network.responseReceived', (p) => {
      const status = p.response?.status || 0;
      const url = p.response?.url || '';
      if (status >= 400) {
        if (url.endsWith('/favicon.ico')) return;
        if (status === 401 && url.includes('/api/auth')) return;
        if (status === 409 && url.includes('/api/worlds/')) return;
        this.failedRequests.push({ status, url });
      }
    }, this.sessionId);
  }

  async navigate(url) {
    await this.cdp.send('Page.navigate', { url }, this.sessionId);
    await waitFor(async () => {
      const state = await this.eval('document.readyState === "complete" && !!(window.MC && window.MC.gameInstance && window.MC.Multiplayer && window.MC.Platform)');
      return state === true;
    }, { timeoutMs: 25000, label: `${this.label} page load` });
  }

  async eval(expr) {
    const res = await this.cdp.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true
    }, this.sessionId);
    if (res.exceptionDetails) {
      const msg = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error';
      throw new Error(`[${this.label}] eval failed: ${msg}`);
    }
    return res.result ? res.result.value : undefined;
  }

  async click(selector) {
    const ok = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.click();
      return true;
    })()`);
    assert.equal(ok, true, `[${this.label}] element not found for click: ${selector}`);
  }

  async setInput(selector, value) {
    const ok = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.value = ${JSON.stringify(String(value))};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    assert.equal(ok, true, `[${this.label}] input not found: ${selector}`);
  }
}

async function launchChrome(chromeBin) {
  const port = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-e2e-mpv2-'));
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--headless=new',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader-webgl',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--mute-audio',
    '--window-size=1280,720',
    'about:blank'
  ];

  const proc = spawn(chromeBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const versionInfo = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`);
    if (!r.ok) return null;
    return await r.json();
  }, { timeoutMs: 15000, intervalMs: 150, label: 'Chrome DevTools endpoint' });

  return { proc, userDataDir, wsUrl: versionInfo.webSocketDebuggerUrl };
}

async function run() {
  console.log('\nOpenVoxel Multiplayer V2 — Real 2-Browser Chromium E2E Test\n');

  const chromeBin = findChromeBinary();
  const db = createSqliteD1();
  const serverPort = await getFreePort();
  const baseUrl = `http://127.0.0.1:${serverPort}`;
  const server = await startFullStackServer(db, serverPort);
  const chrome = await launchChrome(chromeBin);
  const cdp = new CDPClient(chrome.wsUrl);

  let hostPage = null;
  let guestPage = null;

  try {
    await cdp.connect();

    // Create two completely isolated browser contexts (separate cookies, localStorage, IndexedDB)
    const { browserContextId: hostCtxId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { browserContextId: guestCtxId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });

    const { targetId: hostTargetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: hostCtxId });
    const { targetId: guestTargetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: guestCtxId });

    const { sessionId: hostSessId } = await cdp.send('Target.attachToTarget', { targetId: hostTargetId, flatten: true });
    const { sessionId: guestSessId } = await cdp.send('Target.attachToTarget', { targetId: guestTargetId, flatten: true });

    hostPage = new BrowserPage(cdp, hostSessId, 'Host');
    guestPage = new BrowserPage(cdp, guestSessId, 'Guest');
    await Promise.all([hostPage.init(), guestPage.init()]);

    // Step 1: Load game in both browsers simultaneously
    await Promise.all([
      hostPage.navigate(baseUrl + '/'),
      guestPage.navigate(baseUrl + '/')
    ]);
    console.log('  [1/9] Loaded OpenVoxel in 2 isolated Chromium contexts (Host & Guest)');

    // Step 2: Register/sign in both players as real authenticated users via MC.Platform
    const [hostAuth, guestAuth] = await Promise.all([
      hostPage.eval(`MC.Platform.register('HostLuke', 'Password123!')`),
      guestPage.eval(`MC.Platform.register('GuestAlex', 'Password123!')`)
    ]);
    assert.equal(hostAuth.ok, true, `Host register failed: ${JSON.stringify(hostAuth)}`);
    assert.equal(guestAuth.ok, true, `Guest register failed: ${JSON.stringify(guestAuth)}`);
    console.log('  [2/9] Authenticated HostLuke & GuestAlex against real /api/auth + SQLite');

    // Step 3: Host opens Online Hub UI & creates a room ("V2 E2E Arena", Amplified)
    await hostPage.click('#btn-title-online-hub');
    await waitFor(() => hostPage.eval(`!!document.querySelector('#ov-hub-room-name')`), { label: 'Host Online Hub Play tab' });
    await hostPage.setInput('#ov-hub-room-name', 'V2 E2E Arena');
    await hostPage.setInput('#ov-hub-room-world-type', 'amplified');
    await hostPage.setInput('#ov-hub-room-visibility', 'public');
    await hostPage.click('[data-action="host-room"]');

    const roomCode = await waitFor(async () => {
      return await hostPage.eval(`(() => {
        const g = window.MC && window.MC.gameInstance;
        const mp = window.MC && window.MC.Multiplayer;
        if (!g || !g.world || g.isPreview || !mp || !mp.isConnected()) return null;
        return mp.getRoomCode() || null;
      })()`);
    }, { timeoutMs: 25000, label: 'Host enters world with active roomCode' });
    assert.ok(roomCode && roomCode.length >= 4, `Expected valid roomCode, got ${roomCode}`);
    console.log(`  [3/9] Host created & entered Amplified room ${roomCode} via live UI`);

    // Step 4: Guest opens Online Hub UI, enters roomCode & clicks Join Room
    await guestPage.click('#btn-title-online-hub');
    await waitFor(() => guestPage.eval(`!!document.querySelector('#ov-hub-join-code')`), { label: 'Guest Online Hub Play tab' });
    await guestPage.setInput('#ov-hub-join-code', roomCode);
    await guestPage.click('[data-action="join-code"]');

    await waitFor(async () => {
      return await guestPage.eval(`(() => {
        const g = window.MC && window.MC.gameInstance;
        const mp = window.MC && window.MC.Multiplayer;
        return Boolean(g && g.world && !g.isPreview && mp && mp.isConnected() && mp.getRoomCode() === ${JSON.stringify(roomCode)});
      })()`);
    }, { timeoutMs: 25000, label: 'Guest joins room and enters world' });
    console.log(`  [4/9] Guest joined room ${roomCode} via live UI`);

    // Step 5: Verify EXACT SAME world.seed, worldMode, worldFingerprint, AND 128+ sampled blocks across 4 chunks!
    const sampleScript = `(() => {
      const w = window.MC.gameInstance.world;
      const chunks = [[0, 0], [1, 0], [-1, 0], [0, 1]];
      for (const [cx, cz] of chunks) {
        if (typeof w._ensureChunkGenerated === 'function') w._ensureChunkGenerated(cx, cz);
      }
      const samples = [];
      for (const [cx, cz] of chunks) {
        for (let lx = 2; lx <= 14; lx += 4) {
          for (let lz = 2; lz <= 14; lz += 4) {
            const wx = cx * 16 + lx;
            const wz = cz * 16 + lz;
            for (const y of [40, 62, 72, 95]) {
              samples.push([wx, y, wz, w.getBlock(wx, y, wz)]);
            }
          }
        }
      }
      return {
        seed: w.seed,
        worldMode: w.worldMode,
        fingerprint: typeof w.getWorldFingerprint === 'function' ? w.getWorldFingerprint() : '',
        sampleCount: samples.length,
        samples
      };
    })()`;

    const [hostWorld, guestWorld] = await Promise.all([
      hostPage.eval(sampleScript),
      guestPage.eval(sampleScript)
    ]);

    assert.equal(hostWorld.seed, guestWorld.seed, `Seeds MUST match! Host=${hostWorld.seed} Guest=${guestWorld.seed}`);
    assert.equal(hostWorld.worldMode, 'amplified', `Host worldMode should be amplified (got ${hostWorld.worldMode})`);
    assert.equal(guestWorld.worldMode, hostWorld.worldMode, `worldMode MUST match! Host=${hostWorld.worldMode} Guest=${guestWorld.worldMode}`);
    assert.ok(hostWorld.fingerprint && hostWorld.fingerprint.length > 8, 'worldFingerprint must be non-empty');
    assert.equal(hostWorld.fingerprint, guestWorld.fingerprint, `worldFingerprint MUST match! Host=${hostWorld.fingerprint} Guest=${guestWorld.fingerprint}`);
    assert.ok(hostWorld.sampleCount >= 128, `Should sample >=128 blocks (got ${hostWorld.sampleCount})`);

    let mismatches = 0;
    for (let i = 0; i < hostWorld.samples.length; i++) {
      const a = hostWorld.samples[i];
      const b = guestWorld.samples[i];
      if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2] || a[3] !== b[3]) {
        mismatches++;
      }
    }
    assert.equal(mismatches, 0, `Expected 0 block mismatches across ${hostWorld.sampleCount} sampled blocks, got ${mismatches}`);
    console.log(`  [5/9] Verified 100% IDENTICAL worlds in both browsers: seed=${hostWorld.seed}, mode=${hostWorld.worldMode}, fp=${hostWorld.fingerprint}, ${hostWorld.sampleCount}/${hostWorld.sampleCount} blocks matched!`);

    // Step 6: Bidirectional live block sync (Host places Gold Block 227, Guest places Diamond Block 229)
    const testCoord1 = { x: 4, y: 105, z: 4, id: 227 }; // MC.BLOCKS.GOLD_BLOCK
    const testCoord2 = { x: 6, y: 105, z: 4, id: 229 }; // MC.BLOCKS.DIAMOND_BLOCK

    await hostPage.eval(`(() => {
      const g = window.MC.gameInstance;
      g.world.setBlock(${testCoord1.x}, ${testCoord1.y}, ${testCoord1.z}, ${testCoord1.id});
      window.MC.Multiplayer.sendBlockEdit(g.world.dimension || 'overworld', ${testCoord1.x}, ${testCoord1.y}, ${testCoord1.z}, ${testCoord1.id}, 0);
    })()`);

    await waitFor(async () => {
      const id = await guestPage.eval(`window.MC.gameInstance.world.getBlock(${testCoord1.x}, ${testCoord1.y}, ${testCoord1.z})`);
      return id === testCoord1.id;
    }, { timeoutMs: 8000, intervalMs: 120, label: 'Guest receives Host Gold Block (227)' });

    await guestPage.eval(`(() => {
      const g = window.MC.gameInstance;
      g.world.setBlock(${testCoord2.x}, ${testCoord2.y}, ${testCoord2.z}, ${testCoord2.id});
      window.MC.Multiplayer.sendBlockEdit(g.world.dimension || 'overworld', ${testCoord2.x}, ${testCoord2.y}, ${testCoord2.z}, ${testCoord2.id}, 0);
    })()`);

    await waitFor(async () => {
      const id = await hostPage.eval(`window.MC.gameInstance.world.getBlock(${testCoord2.x}, ${testCoord2.y}, ${testCoord2.z})`);
      return id === testCoord2.id;
    }, { timeoutMs: 8000, intervalMs: 120, label: 'Host receives Guest Diamond Block (229)' });
    console.log('  [6/9] Bidirectional live block sync verified (Host Gold 227 <-> Guest Diamond 229)');

    // Step 7: Host opens Pause Menu, verifies #pause-mp-strip, clicks Leave World -> Guest stays & places 3rd block!
    await hostPage.eval(`window.MC.gameInstance.pauseGame()`);
    const stripState = await waitFor(async () => {
      return await hostPage.eval(`(() => {
        const strip = document.querySelector('#pause-mp-strip');
        const codeEl = document.querySelector('#pause-mp-code');
        const closeBtn = document.querySelector('#pause-mp-close');
        if (!strip || strip.classList.contains('hidden')) return null;
        return {
          code: codeEl ? codeEl.textContent.trim() : '',
          hasCloseBtn: Boolean(closeBtn && !closeBtn.classList.contains('hidden'))
        };
      })()`);
    }, { timeoutMs: 5000, label: 'Host Pause Menu #pause-mp-strip visible' });
    assert.equal(stripState.code, roomCode, `Pause strip code mismatch: ${stripState.code}`);
    assert.equal(stripState.hasCloseBtn, true, 'Owner must see Close Room button in Pause Menu');

    await hostPage.click('#pause-mp-leave');
    await waitFor(async () => {
      return await hostPage.eval(`window.MC.gameInstance.isPreview === true && !window.MC.Multiplayer.isConnected()`);
    }, { timeoutMs: 10000, label: 'Host returned cleanly to Title Screen' });

    // Wait for Guest to observe host migration & stay connected!
    await waitFor(async () => {
      return await guestPage.eval(`(() => {
        const g = window.MC.gameInstance;
        const mp = window.MC.Multiplayer;
        return Boolean(!g.isPreview && mp.isConnected() && mp.isHost());
      })()`);
    }, { timeoutMs: 8000, intervalMs: 150, label: 'Guest stays in-world and auto-becomes active host' });

    // Guest places a 3rd block (Glowstone 45) while Host is completely gone on Title Screen!
    const testCoord3 = { x: 8, y: 105, z: 4, id: 45 }; // MC.BLOCKS.GLOWSTONE
    await guestPage.eval(`(() => {
      const g = window.MC.gameInstance;
      g.world.setBlock(${testCoord3.x}, ${testCoord3.y}, ${testCoord3.z}, ${testCoord3.id});
      window.MC.Multiplayer.sendBlockEdit(g.world.dimension || 'overworld', ${testCoord3.x}, ${testCoord3.y}, ${testCoord3.z}, ${testCoord3.id}, 0);
    })()`);
    // Wait briefly for coalesced instant flush to commit Guest's Glowstone block to server DB
    await sleep(450);
    console.log('  [7/9] Host left to Title Screen; Guest stayed connected, became active host & placed Glowstone (45)');

    // Step 8: Host opens Online Hub -> sees pinned "Your Active Room" banner -> clicks Rejoin!
    await hostPage.click('#btn-title-online-hub');
    const rejoinSelector = `[data-rejoin-room="${roomCode}"]`;
    await waitFor(async () => {
      return await hostPage.eval(`!!document.querySelector(${JSON.stringify(rejoinSelector)})`);
    }, { timeoutMs: 10000, intervalMs: 150, label: 'Host sees pinned Your Active Room Rejoin button' });

    await hostPage.click(rejoinSelector);

    await waitFor(async () => {
      return await hostPage.eval(`(() => {
        const g = window.MC.gameInstance;
        const mp = window.MC.Multiplayer;
        return Boolean(g && g.world && !g.isPreview && mp.isConnected() && mp.getRoomCode() === ${JSON.stringify(roomCode)});
      })()`);
    }, { timeoutMs: 25000, label: 'Host rejoined room cleanly' });

    const rejoinVerify = await waitFor(async () => {
      return await hostPage.eval(`(() => {
        const g = window.MC.gameInstance;
        const mp = window.MC.Multiplayer;
        const w = g.world;
        const peers = mp.getRemotePlayers ? mp.getRemotePlayers() : [];
        const b1 = w.getBlock(${testCoord1.x}, ${testCoord1.y}, ${testCoord1.z});
        const b2 = w.getBlock(${testCoord2.x}, ${testCoord2.y}, ${testCoord2.z});
        const b3 = w.getBlock(${testCoord3.x}, ${testCoord3.y}, ${testCoord3.z});
        if (peers.length < 1 || b3 !== ${testCoord3.id}) return null;
        return {
          seed: w.seed,
          worldMode: w.worldMode,
          fingerprint: w.getWorldFingerprint(),
          peerCount: peers.length,
          peerNames: peers.map((p) => p.name),
          b1, b2, b3
        };
      })()`);
    }, { timeoutMs: 10000, intervalMs: 150, label: 'Rejoined Host sees Guest & all 3 blocks' });

    assert.equal(rejoinVerify.seed, hostWorld.seed, 'Rejoined world seed must match original');
    assert.equal(rejoinVerify.fingerprint, hostWorld.fingerprint, 'Rejoined worldFingerprint must match original');
    assert.equal(rejoinVerify.b1, testCoord1.id, 'Rejoined Host must still have Gold Block (227)');
    assert.equal(rejoinVerify.b2, testCoord2.id, 'Rejoined Host must still have Diamond Block (229)');
    assert.equal(rejoinVerify.b3, testCoord3.id, 'Rejoined Host must see Glowstone (45) Guest placed while Host was away');
    assert.ok(rejoinVerify.peerNames.some((n) => /GuestAlex/i.test(n)), `Rejoined Host must see GuestAlex (peers=${JSON.stringify(rejoinVerify.peerNames)})`);
    console.log(`  [8/9] Host rejoined via pinned banner: identical fp=${rejoinVerify.fingerprint}, sees GuestAlex, AND sees Glowstone (45)!`);

    // Step 9: Host opens Pause Menu and clicks Close Room -> Guest receives room_closed and exits cleanly!
    await hostPage.eval(`window.MC.gameInstance.pauseGame()`);
    await waitFor(() => hostPage.eval(`!!document.querySelector('#pause-mp-close:not(.hidden)')`), { timeoutMs: 5000, label: 'Host #pause-mp-close visible' });
    await hostPage.click('#pause-mp-close');

    await waitFor(async () => {
      return await hostPage.eval(`window.MC.gameInstance.isPreview === true && !window.MC.Multiplayer.isConnected()`);
    }, { timeoutMs: 10000, label: 'Host exited to title after Close Room' });

    await waitFor(async () => {
      return await guestPage.eval(`window.MC.gameInstance.isPreview === true && !window.MC.Multiplayer.isConnected()`);
    }, { timeoutMs: 10000, intervalMs: 150, label: 'Guest cleanly exited after host closed room' });
    console.log('  [9/9] Host closed room -> Guest cleanly exited to Title Screen!');

    // Step 10: Assert ZERO errors across BOTH browsers!
    assert.deepEqual(hostPage.pageErrors, [], `Host uncaught page errors: ${JSON.stringify(hostPage.pageErrors)}`);
    assert.deepEqual(guestPage.pageErrors, [], `Guest uncaught page errors: ${JSON.stringify(guestPage.pageErrors)}`);
    assert.deepEqual(hostPage.webglErrors, [], `Host WebGL errors: ${JSON.stringify(hostPage.webglErrors)}`);
    assert.deepEqual(guestPage.webglErrors, [], `Guest WebGL errors: ${JSON.stringify(guestPage.webglErrors)}`);
    assert.deepEqual(hostPage.consoleErrors, [], `Host console errors: ${JSON.stringify(hostPage.consoleErrors)}`);
    assert.deepEqual(guestPage.consoleErrors, [], `Guest console errors: ${JSON.stringify(guestPage.consoleErrors)}`);
    assert.deepEqual(hostPage.failedRequests, [], `Host failed HTTP requests: ${JSON.stringify(hostPage.failedRequests)}`);
    assert.deepEqual(guestPage.failedRequests, [], `Guest failed HTTP requests: ${JSON.stringify(guestPage.failedRequests)}`);

    console.log('\nPASS: 2-Browser Chromium Multiplayer V2 E2E passed with 0 console/page/WebGL/network errors!\n');
  } catch (err) {
    if (hostPage || guestPage) {
      console.error('--- E2E Diagnostics ---');
      for (const p of [hostPage, guestPage].filter(Boolean)) {
        try {
          const st = await p.eval(`(() => ({
            isPreview: window.MC && window.MC.gameInstance ? window.MC.gameInstance.isPreview : null,
            mp: window.MC && window.MC.Multiplayer ? window.MC.Multiplayer.getStatus() : null,
            toast: document.querySelector('#toast, .ov-toast, .toast') ? document.querySelector('#toast, .ov-toast, .toast').textContent : null
          }))()`);
          console.error(`[${p.label}] state=`, JSON.stringify(st));
        } catch (_) {}
        console.error(`[${p.label}] consoleErrors=`, p.consoleErrors);
        console.error(`[${p.label}] pageErrors=`, p.pageErrors);
        console.error(`[${p.label}] failedRequests=`, p.failedRequests);
      }
    }
    throw err;
  } finally {
    cdp.close();
    try { chrome.proc.kill('SIGKILL'); } catch (_) {}
    try { fs.rmSync(chrome.userDataDir, { recursive: true, force: true }); } catch (_) {}
    server.close();
    db.close();
  }
}

run().catch((err) => {
  console.error('\nFAIL: 2-Browser Chromium Multiplayer V2 E2E failed:\n', err && err.stack ? err.stack : err);
  process.exit(1);
});
