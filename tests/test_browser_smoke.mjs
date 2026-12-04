#!/usr/bin/env node
/**
 * OpenVoxel — Pre-Deploy Headless Browser Smoke Test
 *
 * Serves `dist/` over a local HTTP server, launches headless Chrome/Chromium via CDP,
 * and verifies end-to-end runtime integrity:
 *   1. Zero console errors, zero uncaught page errors, zero browser log errors,
 *      zero missing static assets, and zero WebGL errors across all stages
 *   2. Title screen loads and live WebGL2 panorama renders actively
 *   3. Key menus open and close cleanly: Singleplayer, Options, Voxel Market, Skin Studio
 *   4. Creating and loading a local Survival world transitions into gameplay with chunks
 *   5. `#fps-counter-hud` displays a clean rounded integer FPS (never an unrounded float)
 *      when enabled and hides cleanly when disabled
 *   6. Local HTTP server, Chrome process, and temp profile are always cleaned up on exit
 *
 * Usage:
 *   node tests/test_browser_smoke.mjs
 *   npm run test:smoke
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
  '.ttf': 'font/ttf',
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
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000 });
      return bin;
    } catch (_) {}
  }
  throw new Error(
    'No headless Chrome/Chromium binary found. Install Chrome/Chromium or set CHROME_BIN.'
  );
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener(
        'error',
        (ev) => reject(new Error(ev.message || 'CDP WebSocket error')),
        { once: true }
      );
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
          else entry.resolve(msg.result);
        }
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method);
        if (handlers) {
          for (const fn of handlers) fn(msg.params);
        }
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Runtime.evaluate exception'
      );
    }
    return res.result ? res.result.value : undefined;
  }

  async waitFrames(count = 8) {
    await this.eval(
      `new Promise((resolve) => {
        let n = 0;
        function tick() {
          if (++n >= ${Math.max(1, count | 0)}) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      })`
    );
  }

  async waitFor(predicateExpr, timeoutMs = 10000, pollMs = 80) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const val = await this.eval(predicateExpr);
      if (val) return val;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${predicateExpr}`);
  }

  close() {
    for (const entry of this.pending.values()) {
      entry.reject(new Error('CDP connection closed'));
    }
    this.pending.clear();
    try {
      this.ws?.close();
    } catch (_) {}
  }
}

function startDistServer() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error(`Missing ${path.join(DIST_DIR, 'index.html')}. Run "node build.mjs" first.`);
  }

  const missingAssets = [];
  const requestedPaths = [];

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(parsed.pathname);

      // Local mock JSON responses for Spacefast API routes during offline smoke tests
      if (pathname.startsWith('/api/')) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        if (pathname === '/api/auth') {
          res.end(JSON.stringify({ ok: true, authenticated: false, user: null }));
        } else if (pathname === '/api/profile') {
          res.end(JSON.stringify({ ok: true, profile: null, friends: [] }));
        } else if (pathname === '/api/rooms') {
          res.end(JSON.stringify({ ok: true, rooms: [] }));
        } else if (pathname === '/api/worlds') {
          res.end(JSON.stringify({ ok: true, worlds: [] }));
        } else if (pathname === '/api/gallery') {
          res.end(JSON.stringify({ ok: true, items: [], total: 0 }));
        } else if (pathname === '/api/leaderboard') {
          res.end(JSON.stringify({ ok: true, entries: [], currentUserRank: null }));
        } else if (pathname === '/api/messages') {
          res.end(JSON.stringify({ ok: true, conversations: [], messages: [], unreadCount: 0 }));
        } else if (pathname === '/api/realms' || pathname.startsWith('/api/realms/')) {
          res.end(JSON.stringify({ ok: true, realms: [] }));
        } else if (pathname === '/api/worldmap') {
          res.end(JSON.stringify({ ok: true, worlds: [], tiles: [], markers: [], players: [] }));
        } else if (pathname === '/api/replays') {
          res.end(JSON.stringify({ ok: true, replays: [], items: [], total: 0 }));
        } else if (pathname === '/api/snapshots') {
          res.end(JSON.stringify({ ok: true, snapshots: [], visitLinks: [] }));
        } else if (pathname === '/api/presence') {
          res.end(JSON.stringify({ ok: true, friends: [], invites: [], onlineCount: 0 }));
        } else if (pathname === '/api/packs') {
          res.end(JSON.stringify({ ok: true, packs: [], total: 0 }));
        } else if (pathname === '/api/featured') {
          res.end(JSON.stringify({
            ok: true,
            season: 'Season 1',
            featured: { realms: [], mapWorlds: [], replays: [], packs: [], gallery: [] },
            leaderboard: { blocksMined: [], mobsKilled: [], playTime: [] }
          }));
        } else {
          res.end(JSON.stringify({ ok: true }));
        }
        return;
      }

      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(DIST_DIR, relPath);
      if (!fullPath.startsWith(DIST_DIR + path.sep) && fullPath !== DIST_DIR) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        if (relPath === 'favicon.ico') {
          res.writeHead(204);
          res.end();
          return;
        }
        missingAssets.push(pathname);
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      requestedPaths.push(pathname);
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}/`,
        missingAssets,
        requestedPaths,
      });
    });
  });
}

async function launchHeadlessChrome(chromeBin) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openvoxel-smoke-'));
  const port = await getFreePort();
  const stderrLines = [];

  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1280,720',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  proc.stderr.on('data', (chunk) => {
    if (stderrLines.length < 40) stderrLines.push(String(chunk));
  });

  let pageTarget = null;
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (proc.exitCode !== null) {
      throw new Error(
        `Headless Chrome exited prematurely with code ${proc.exitCode}: ${stderrLines.join('')}`
      );
    }
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (resp.ok) {
        const list = await resp.json();
        pageTarget = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (pageTarget) break;
      }
    } catch (_) {}
  }

  if (!pageTarget) {
    try {
      proc.kill('SIGKILL');
    } catch (_) {}
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch (_) {}
    throw new Error('Timed out waiting for headless Chrome CDP endpoint');
  }

  return { proc, wsUrl: pageTarget.webSocketDebuggerUrl, userDataDir };
}

// ===========================================================================
// Smoke Test Runner
// ===========================================================================
const results = [];

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    results.push({ name, ok: true, ms });
    const suffix = detail ? ` — ${detail}` : '';
    process.stdout.write(`  [PASS] ${name} (${ms}ms)${suffix}\n`);
  } catch (err) {
    const ms = Date.now() - t0;
    results.push({ name, ok: false, ms, err });
    process.stdout.write(`  [FAIL] ${name} (${ms}ms)\n         ${err && err.stack ? err.stack : err}\n`);
    throw err;
  }
}

process.stdout.write('OpenVoxel Headless Browser Smoke Test\n');
process.stdout.write('=====================================\n');

const chromeBin = findChromeBinary();
const { server, url, missingAssets, requestedPaths } = await startDistServer();
const { proc, wsUrl, userDataDir } = await launchHeadlessChrome(chromeBin);
const cdp = new CDPClient(wsUrl);

let cleanedUp = false;
async function cleanupAsync() {
  if (cleanedUp) return;
  cleanedUp = true;
  cdp.close();
  try {
    if (proc.exitCode === null) {
      const exited = new Promise((resolve) => proc.once('exit', resolve));
      proc.kill('SIGKILL');
      await Promise.race([exited, new Promise((r) => setTimeout(r, 1500))]);
    }
  } catch (_) {}
  try {
    await new Promise((resolve) => server.close(() => resolve()));
  } catch (_) {}
  for (let i = 0; i < 5; i++) {
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      break;
    } catch (_) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

function cleanupSync() {
  if (cleanedUp) return;
  cleanedUp = true;
  cdp.close();
  try {
    proc.kill('SIGKILL');
  } catch (_) {}
  try {
    server.close();
  } catch (_) {}
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  } catch (_) {}
}

process.once('SIGINT', () => {
  cleanupSync();
  process.exit(130);
});
process.once('SIGTERM', () => {
  cleanupSync();
  process.exit(143);
});

const consoleErrors = [];
const pageErrors = [];
const logErrors = [];
const glErrors = [];

async function checkWebGL(stage) {
  const res = await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const gl = g && g.renderer && g.renderer.gl;
    if (!gl) return { hasGl: false, isWebGL2: false, err: -1 };
    const err = gl.getError();
    return {
      hasGl: true,
      isWebGL2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
      err,
      contextLost: typeof gl.isContextLost === 'function' ? gl.isContextLost() : false
    };
  })()`);
  if (!res.hasGl || !res.isWebGL2 || res.contextLost || res.err !== 0) {
    glErrors.push({ stage, ...res });
  }
  assert.equal(res.hasGl, true, `[${stage}] WebGL context missing`);
  assert.equal(res.isWebGL2, true, `[${stage}] Expected WebGL2RenderingContext`);
  assert.equal(res.contextLost, false, `[${stage}] WebGL context lost`);
  assert.equal(res.err, 0, `[${stage}] WebGL error code: ${res.err}`);
}

try {
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });

  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      const text = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      consoleErrors.push(text);
    }
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    pageErrors.push(
      p.exceptionDetails?.exception?.description ||
        p.exceptionDetails?.text ||
        'uncaught exception'
    );
  });
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry && p.entry.level === 'error') {
      logErrors.push(`${p.entry.source}: ${p.entry.text} (${p.entry.url || ''})`);
    }
  });

  await step('1. Load dist/ over local HTTP and render title screen panorama', async () => {
    const loadPromise = new Promise((resolve) => {
      const timer = setTimeout(resolve, 10000);
      cdp.on('Page.loadEventFired', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    await cdp.send('Page.navigate', { url });
    await loadPromise;
    await cdp.waitFor(`Boolean(window.__MC_GAME__ && window.__MC_GAME__.renderer && window.__MC_GAME__.renderer.gl)`, 10000);
    await cdp.waitFrames(18);

    const beforeAngle = await cdp.eval(`window.__MC_GAME__.game.previewAngle`);
    await cdp.waitFrames(10);
    const titleState = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const title = document.getElementById('title-screen');
      const canvas = document.getElementById('glcanvas');
      const fatal = document.getElementById('fatal-error-box');
      return {
        titleVisible: Boolean(title && !title.classList.contains('hidden')),
        fatalVisible: Boolean(fatal && !fatal.classList.contains('hidden')),
        isPreview: Boolean(g.game && g.game.isPreview),
        previewAngle: g.game ? g.game.previewAngle : 0,
        canvasW: canvas ? canvas.width : 0,
        canvasH: canvas ? canvas.height : 0,
        renderedChunks: g.renderer && g.renderer.chunks ? g.renderer.chunks.size : 0
      };
    })()`);

    assert.equal(titleState.titleVisible, true, 'Title screen should be visible on load');
    assert.equal(titleState.fatalVisible, false, 'Fatal error box must remain hidden');
    assert.equal(titleState.isPreview, true, 'Game should start in title panorama preview mode');
    assert.ok(titleState.canvasW >= 640 && titleState.canvasH >= 360, `Canvas too small: ${titleState.canvasW}x${titleState.canvasH}`);
    assert.ok(titleState.previewAngle > beforeAngle, `Title panorama camera did not advance (${beforeAngle} -> ${titleState.previewAngle})`);
    assert.ok(titleState.renderedChunks > 0, `Expected preview chunks to upload to GPU, got ${titleState.renderedChunks}`);

    // Confirm rendered frame via CDP screenshot buffer (non-blank PNG)
    const { data: pngBase64 } = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
    });
    const pngBuf = Buffer.from(pngBase64, 'base64');
    assert.equal(pngBuf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'Invalid PNG signature from title screenshot');
    assert.ok(pngBuf.length > 15000, `Title panorama PNG suspiciously small (${pngBuf.length} bytes)`);

    await checkWebGL('title-panorama');
    return `${titleState.canvasW}x${titleState.canvasH}, ${titleState.renderedChunks} chunks, ${(pngBuf.length / 1024).toFixed(1)} KB frame`;
  });

  await step('2. Open and close Singleplayer menu', async () => {
    const openState = await cdp.eval(`(() => {
      document.getElementById('btn-title-singleplayer').click();
      const sp = document.getElementById('singleplayer-screen');
      const rect = sp ? sp.getBoundingClientRect() : null;
      return {
        spVisible: Boolean(sp && !sp.classList.contains('hidden')),
        spWidth: rect ? rect.width : 0,
        spHeight: rect ? rect.height : 0,
        hasForm: Boolean(document.getElementById('create-world-form')),
        hasWorldList: Boolean(document.getElementById('world-list'))
      };
    })()`);
    await cdp.waitFrames(6);
    assert.equal(openState.spVisible, true, 'Singleplayer screen did not open');
    assert.ok(openState.spWidth > 200 && openState.spHeight > 200, `Singleplayer screen not laid out (${openState.spWidth}x${openState.spHeight})`);
    assert.equal(openState.hasForm, true, 'Create world form missing');
    assert.equal(openState.hasWorldList, true, 'World list container missing');

    const closeState = await cdp.eval(`(() => {
      document.getElementById('btn-sp-cancel').click();
      return {
        spHidden: document.getElementById('singleplayer-screen').classList.contains('hidden'),
        titleVisible: !document.getElementById('title-screen').classList.contains('hidden')
      };
    })()`);
    await cdp.waitFrames(4);
    assert.equal(closeState.spHidden, true, 'Singleplayer screen did not close');
    assert.equal(closeState.titleVisible, true, 'Title screen did not return after closing Singleplayer');
    await checkWebGL('menu-singleplayer');
  });

  await step('3. Open and close Options menu', async () => {
    const openState = await cdp.eval(`(() => {
      document.getElementById('btn-title-options').click();
      return {
        pauseVisible: !document.getElementById('pause-screen').classList.contains('hidden'),
        settingsVisible: !document.getElementById('pause-settings').classList.contains('hidden'),
        fpsBtnText: document.getElementById('btn-toggle-fps-counter')?.textContent?.trim() || ''
      };
    })()`);
    await cdp.waitFrames(6);
    assert.equal(openState.pauseVisible, true, 'Options overlay did not open');
    assert.equal(openState.settingsVisible, true, 'Options settings panel did not open');
    assert.match(openState.fpsBtnText, /^FPS Counter: (ON|OFF)$/, `Unexpected FPS toggle button label: ${openState.fpsBtnText}`);

    const closeState = await cdp.eval(`(() => {
      document.getElementById('btn-settings-back').click();
      return {
        pauseHidden: document.getElementById('pause-screen').classList.contains('hidden'),
        titleVisible: !document.getElementById('title-screen').classList.contains('hidden')
      };
    })()`);
    await cdp.waitFrames(4);
    assert.equal(closeState.pauseHidden, true, 'Options menu did not close');
    assert.equal(closeState.titleVisible, true, 'Title screen did not return after closing Options');
    await checkWebGL('menu-options');
    return openState.fpsBtnText;
  });

  await step('4. Open and close Voxel Market menu', async () => {
    await cdp.eval(`document.getElementById('btn-title-shop').click()`);
    await cdp.waitFrames(10);
    const shopState = await cdp.eval(`(() => {
      const overlay = document.getElementById('ov-v4-modal-overlay');
      const txt = overlay ? overlay.innerText : '';
      return {
        visible: Boolean(overlay && !overlay.classList.contains('hidden')),
        hasVC: txt.includes('VC'),
        textLen: txt.trim().length
      };
    })()`);
    assert.equal(shopState.visible, true, 'Voxel Market modal did not open');
    assert.equal(shopState.hasVC, true, 'Voxel Market modal missing VC currency text');
    assert.ok(shopState.textLen > 40, 'Voxel Market modal content unexpectedly empty');

    const closed = await cdp.eval(`(() => {
      const btn = document.getElementById('ov-v4-modal-close');
      if (btn) btn.click();
      else if (window.__MC_GAME__?.ui) window.__MC_GAME__.ui.closeV4Modal();
      return document.getElementById('ov-v4-modal-overlay').classList.contains('hidden');
    })()`);
    await cdp.waitFrames(4);
    assert.equal(closed, true, 'Voxel Market modal did not close');
    await checkWebGL('menu-voxel-market');
  });

  await step('5. Open and close Skin Studio menu', async () => {
    await cdp.eval(`document.getElementById('btn-title-skin-studio').click()`);
    await cdp.waitFrames(12);
    const skinState = await cdp.eval(`(() => {
      const overlay = document.getElementById('ov-v4-modal-overlay');
      return {
        visible: Boolean(overlay && !overlay.classList.contains('hidden')),
        canvasCount: overlay ? overlay.querySelectorAll('canvas').length : 0
      };
    })()`);
    assert.equal(skinState.visible, true, 'Skin Studio modal did not open');
    assert.ok(skinState.canvasCount >= 1, `Expected >= 1 canvas inside Skin Studio, found ${skinState.canvasCount}`);

    const closed = await cdp.eval(`(() => {
      const btn = document.getElementById('ov-v4-modal-close');
      if (btn) btn.click();
      else if (window.__MC_GAME__?.ui) window.__MC_GAME__.ui.closeV4Modal();
      return document.getElementById('ov-v4-modal-overlay').classList.contains('hidden');
    })()`);
    await cdp.waitFrames(4);
    assert.equal(closed, true, 'Skin Studio modal did not close');
    await checkWebGL('menu-skin-studio');
    return `${skinState.canvasCount} canvas(es)`;
  });

  await step('6. Create and load a local world from Singleplayer', async () => {
    await cdp.eval(`(() => {
      document.getElementById('btn-title-singleplayer').click();
      const nameInput = document.getElementById('new-world-name');
      const seedInput = document.getElementById('new-world-seed');
      nameInput.value = 'Smoke Test World';
      seedInput.value = '1337';
      document.getElementById('mode-survival').click();
      document.getElementById('btn-create-world').click();
    })()`);

    await cdp.waitFor(
      `Boolean(
        window.__MC_GAME__ &&
        window.__MC_GAME__.game &&
        window.__MC_GAME__.game.isPreview === false &&
        !document.getElementById('hud').classList.contains('hidden') &&
        window.__MC_GAME__.world &&
        window.__MC_GAME__.world.chunks &&
        window.__MC_GAME__.world.chunks.size > 0
      )`,
      15000
    );

    await cdp.waitFrames(24);

    const worldState = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      return {
        worldName: g.game.currentWorldMeta ? g.game.currentWorldMeta.name : null,
        gameMode: g.player ? g.player.gameMode : null,
        hudVisible: !document.getElementById('hud').classList.contains('hidden'),
        titleHidden: document.getElementById('title-screen').classList.contains('hidden'),
        spHidden: document.getElementById('singleplayer-screen').classList.contains('hidden'),
        chunksLoaded: g.world.chunks.size,
        gpuChunks: g.renderer && g.renderer.chunks ? g.renderer.chunks.size : 0,
        playerFinite: Boolean(
          g.player &&
          Number.isFinite(g.player.x) &&
          Number.isFinite(g.player.y) &&
          Number.isFinite(g.player.z)
        )
      };
    })()`);

    assert.equal(worldState.worldName, 'Smoke Test World', `Unexpected world name: ${worldState.worldName}`);
    assert.equal(worldState.gameMode, 'survival', `Expected survival mode, got ${worldState.gameMode}`);
    assert.equal(worldState.hudVisible, true, 'In-game HUD should be visible');
    assert.equal(worldState.titleHidden, true, 'Title screen should be hidden in-game');
    assert.equal(worldState.spHidden, true, 'Singleplayer screen should be hidden in-game');
    assert.ok(worldState.chunksLoaded > 0, 'Expected loaded chunks in world');
    assert.ok(worldState.gpuChunks > 0, 'Expected uploaded GPU chunk meshes');
    assert.equal(worldState.playerFinite, true, 'Player coordinates must be finite');

    await checkWebGL('in-game-world');
    return `${worldState.chunksLoaded} world chunks, ${worldState.gpuChunks} GPU chunks`;
  });

  await step('7. Verify #fps-counter-hud displays rounded integer FPS without overlapping coordinates HUD', async () => {
    // Ensure FPS counter is enabled and let live telemetry frames update HUD
    await cdp.eval(`(() => {
      if (window.MC && MC.PerfHighFPS && typeof MC.PerfHighFPS.updateSettings === 'function') {
        MC.PerfHighFPS.updateSettings({ showFpsCounter: true });
      }
    })()`);
    await cdp.waitFrames(18);

    const liveHud = await cdp.eval(`(() => {
      const el = document.getElementById('fps-counter-hud');
      const miniHud = document.getElementById('mini-hud');
      const miniCoords = document.getElementById('mini-coords');
      const miniInfo = document.getElementById('mini-info');
      const g = window.__MC_GAME__;
      const rawTelemetryFps = g && g.game && g.game.telemetry ? g.game.telemetry.getStats().fps : null;
      const toRect = (node) => {
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      };
      return {
        exists: Boolean(el),
        hidden: el ? el.classList.contains('hidden') : true,
        text: el ? el.textContent.trim() : '',
        rawTelemetryFps,
        fpsRect: toRect(el),
        miniHudRect: toRect(miniHud),
        miniCoordsRect: toRect(miniCoords),
        miniInfoRect: toRect(miniInfo)
      };
    })()`);

    assert.equal(liveHud.exists, true, '#fps-counter-hud element missing');
    assert.equal(liveHud.hidden, false, '#fps-counter-hud must be visible when enabled');
    assert.match(
      liveHud.text,
      /^\d+ FPS(?: \(\d+\.\d ms\))?$/,
      `#fps-counter-hud must display an integer FPS (no unrounded decimal), got "${liveHud.text}"`
    );

    // Assert #fps-counter-hud has non-zero bounds and does not overlap #mini-hud / coordinates HUD
    const rectsOverlap = (a, b) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    assert.ok(liveHud.fpsRect && liveHud.fpsRect.width > 0 && liveHud.fpsRect.height > 0, 'Expected visible #fps-counter-hud bounding box');
    assert.ok(liveHud.miniHudRect && liveHud.miniHudRect.width > 0 && liveHud.miniHudRect.height > 0, 'Expected visible #mini-hud bounding box');
    assert.equal(
      rectsOverlap(liveHud.fpsRect, liveHud.miniHudRect),
      false,
      `#fps-counter-hud (${JSON.stringify(liveHud.fpsRect)}) overlaps #mini-hud (${JSON.stringify(liveHud.miniHudRect)})`
    );
    if (liveHud.miniCoordsRect && liveHud.miniCoordsRect.width > 0) {
      assert.equal(
        rectsOverlap(liveHud.fpsRect, liveHud.miniCoordsRect),
        false,
        `#fps-counter-hud overlaps #mini-coords`
      );
    }
    if (liveHud.miniInfoRect && liveHud.miniInfoRect.width > 0) {
      assert.equal(
        rectsOverlap(liveHud.fpsRect, liveHud.miniInfoRect),
        false,
        `#fps-counter-hud overlaps #mini-info`
      );
    }

    // Explicitly verify fractional float FPS input rounds cleanly to integer
    const floatRoundingCheck = await cdp.eval(`(() => {
      const ui = window.__MC_GAME__.ui;
      const el = document.getElementById('fps-counter-hud');
      ui.updateHUD(0.016, { fps: 59.8473291047238 });
      const text1 = el.textContent.trim();
      ui.updateHUD(0.016, { fps: 143.412987, frameMs: 6.972 });
      const text2 = el.textContent.trim();
      MC.PerfHighFPS.updateSettings({ showFpsCounter: false });
      ui.updateHUD(0.016, { fps: 60.5 });
      const hiddenWhenOff = el.classList.contains('hidden');
      MC.PerfHighFPS.updateSettings({ showFpsCounter: true });
      ui.updateHUD(0.016, { fps: 120.2 });
      const text3 = el.textContent.trim();
      const visibleWhenOn = !el.classList.contains('hidden');
      return { text1, text2, hiddenWhenOff, text3, visibleWhenOn };
    })()`);

    assert.equal(floatRoundingCheck.text1, '60 FPS', `Expected "60 FPS" for 59.8473..., got "${floatRoundingCheck.text1}"`);
    assert.equal(floatRoundingCheck.text2, '143 FPS (7.0 ms)', `Expected "143 FPS (7.0 ms)", got "${floatRoundingCheck.text2}"`);
    assert.equal(floatRoundingCheck.hiddenWhenOff, true, '#fps-counter-hud must hide when showFpsCounter is false');
    assert.equal(floatRoundingCheck.visibleWhenOn, true, '#fps-counter-hud must reappear when showFpsCounter is true');
    assert.equal(floatRoundingCheck.text3, '120 FPS', `Expected "120 FPS", got "${floatRoundingCheck.text3}"`);

    await checkWebGL('fps-counter-hud');
    const gapPx = (liveHud.fpsRect.top - liveHud.miniHudRect.bottom).toFixed(1);
    return `live="${liveHud.text}" (raw=${liveHud.rawTelemetryFps != null ? liveHud.rawTelemetryFps.toFixed(3) : 'n/a'}, gap=${gapPx}px below #mini-hud)`;
  });

  await step('8. Verify all 6 new platform modules exist on window.MC & modals open/close cleanly', async () => {
    const mods = await cdp.eval(`(() => {
      const mc = window.MC || {};
      return {
        realms: Boolean(mc.Realms && typeof mc.Realms.openModal === 'function' && typeof mc.Realms.closeModal === 'function'),
        worldmap: Boolean(mc.WorldMap && typeof mc.WorldMap.openModal === 'function' && typeof mc.WorldMap.closeModal === 'function'),
        replays: Boolean(mc.Replays && typeof mc.Replays.openBrowser === 'function' && typeof mc.Replays.closeBrowser === 'function'),
        snapshots: Boolean(mc.Snapshots && typeof mc.Snapshots.openModal === 'function' && typeof mc.Snapshots.closeModal === 'function'),
        presence: Boolean(mc.Presence && typeof mc.Presence.init === 'function' && typeof mc.Presence.openInviteModal === 'function'),
        packs: Boolean(mc.Packs && typeof mc.Packs.openModal === 'function' && typeof mc.Packs.closeModal === 'function')
      };
    })()`);

    assert.equal(mods.realms, true, 'MC.Realms missing or incomplete');
    assert.equal(mods.worldmap, true, 'MC.WorldMap missing or incomplete');
    assert.equal(mods.replays, true, 'MC.Replays missing or incomplete');
    assert.equal(mods.snapshots, true, 'MC.Snapshots missing or incomplete');
    assert.equal(mods.presence, true, 'MC.Presence missing or incomplete');
    assert.equal(mods.packs, true, 'MC.Packs missing or incomplete');

    // Open and close Realms modal
    await cdp.eval(`window.MC.Realms.openModal()`);
    await cdp.waitFrames(6);
    await cdp.eval(`window.MC.Realms.closeModal()`);
    await cdp.waitFrames(4);

    // Open and close World Map modal
    const mapOpened = await cdp.eval(`(() => {
      window.MC.WorldMap.openModal(window.__MC_GAME__.game);
      return Boolean(window.MC.WorldMap.isOpen && window.MC.WorldMap.isOpen());
    })()`);
    assert.equal(mapOpened, true, 'MC.WorldMap modal did not open');
    await cdp.waitFrames(6);
    await cdp.eval(`window.MC.WorldMap.closeModal()`);
    await cdp.waitFrames(4);

    // Open and close Replays browser modal
    await cdp.eval(`window.MC.Replays.openBrowser(window.__MC_GAME__.game)`);
    await cdp.waitFrames(6);
    await cdp.eval(`window.MC.Replays.closeBrowser()`);
    await cdp.waitFrames(4);

    // Open and close Resource Packs modal
    const packsOpened = await cdp.eval(`(() => {
      window.MC.Packs.openModal(window.__MC_GAME__.game);
      return Boolean(window.MC.Packs.isModalOpen && window.MC.Packs.isModalOpen());
    })()`);
    assert.equal(packsOpened, true, 'MC.Packs modal did not open');
    await cdp.waitFrames(6);
    await cdp.eval(`window.MC.Packs.closeModal()`);
    await cdp.waitFrames(4);

    await checkWebGL('platform-modals');
    return 'Realms, WorldMap, Replays, Snapshots, Presence, Packs OK';
  });

  await step('9. Verify video-style Replay Player hides gameplay HUD, renders controls cleanly, captures screenshot, and restores HUD on exit', async () => {
    // Launch a rich deterministic sample replay positioned at the live player's scenic voxel overlook
    const replayInfo = await cdp.eval(`(async () => {
      const g = window.__MC_GAME__;
      const p = g.player;
      const baseX = p.x;
      const baseY = p.y;
      const baseZ = p.z;
      const sampleReplay = {
        version: 1,
        durationMs: 36000,
        header: {
          dayTime: 0.16,
          dayCount: 1,
          weather: 'clear',
          worldSeed: g.world.seed || 133742,
          worldMode: g.world.worldMode || 'default',
          dimension: g.game.dimension || 'overworld',
          playerName: 'Steve',
          skin: 'steve',
          anchor: { x: baseX, y: baseY, z: baseZ, yaw: 0.45, pitch: -0.14 }
        },
        poses: [
          { t: 0,     x: baseX,       y: baseY,     z: baseZ,       yaw: 0.45, pitch: -0.14, sneak: false, heldItem: 2, swing: 0 },
          { t: 9000,  x: baseX + 4.5, y: baseY + 1, z: baseZ - 4.0, yaw: 0.72, pitch: -0.18, sneak: false, heldItem: 2, swing: 0.2 },
          { t: 18000, x: baseX + 8.0, y: baseY + 2, z: baseZ - 9.0, yaw: 1.05, pitch: -0.12, sneak: false, heldItem: 3, swing: 0 },
          { t: 27000, x: baseX + 3.0, y: baseY + 1, z: baseZ - 11.0,yaw: 1.40, pitch: -0.10, sneak: false, heldItem: 3, swing: 0.1 },
          { t: 36000, x: baseX,       y: baseY,     z: baseZ - 6.0, yaw: 0.60, pitch: -0.14, sneak: false, heldItem: 2, swing: 0 }
        ],
        blocks: [],
        envEvents: []
      };

      const started = await window.MC.Replays.startPlayback(g.game, sampleReplay, {
        id: 'smoke-sample-replay',
        title: 'Sunset Survival Overlook — Build Timelapse',
        ownerName: 'Steve',
        views: 428,
        likes: 64
      });
      // Seek to ~38% so progress bar, time readout (0:13 / 0:36), and live interpolated POV frame look great
      window.MC.Replays.seek(13800);
      window.MC.Replays.showControls();
      const st = window.MC.Replays.getPlaybackStatus();
      return {
        started: Boolean(started && started.durationMs === 36000),
        camMode: window.MC.Replays.getCameraState().mode,
        studioOpen: window.MC.Replays.isStudioOpen(),
        playing: window.MC.Replays.isPlaying(),
        paused: st.paused
      };
    })()`);

    assert.equal(replayInfo.started, true, 'Sample replay must start');
    assert.equal(replayInfo.playing, true, 'MC.Replays.isPlaying() must be true');
    assert.equal(replayInfo.camMode, 'pov', 'Default replay camera mode must be pov');
    assert.equal(replayInfo.studioOpen, false, 'Freecam studio drawer must be tucked away by default');
    assert.equal(replayInfo.paused, false, 'Replay must autoplay immediately');

    await cdp.waitFrames(18);
    // Keep controls visible for inspection and screenshot
    await cdp.eval(`window.MC.Replays.showControls()`);
    await cdp.waitFrames(4);

    const duringPlayback = await cdp.eval(`(() => {
      const isHidden = (id) => {
        const el = document.getElementById(id);
        if (!el) return true;
        const st = window.getComputedStyle(el);
        return st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0;
      };
      const tl = document.getElementById('ov-replay-timeline');
      const topbar = document.getElementById('ov-vp-topbar');
      const studio = document.getElementById('ov-vp-studio-drawer');
      const tlRect = tl ? tl.getBoundingClientRect() : null;
      const topRect = topbar ? topbar.getBoundingClientRect() : null;
      return {
        theaterClass: document.body.classList.contains('ov-replay-theater'),
        hudHidden: isHidden('hud'),
        miniHudHidden: isHidden('mini-hud'),
        fpsHidden: isHidden('fps-counter-hud'),
        crosshairHidden: isHidden('crosshair'),
        hotbarHidden: isHidden('hotbar'),
        chatHidden: isHidden('chat-wrap'),
        timelineExists: Boolean(tl),
        timelineVisible: Boolean(tlRect && tlRect.width > 300 && tlRect.height > 40),
        topbarVisible: Boolean(topRect && topRect.width > 300 && topRect.height > 30),
        studioHidden: studio ? !studio.classList.contains('open') : true,
        timeText: document.getElementById('ov-tl-time') ? document.getElementById('ov-tl-time').textContent.trim() : '',
        camLabel: document.getElementById('ov-vp-cam-label') ? document.getElementById('ov-vp-cam-label').textContent.trim() : '',
        speedLabel: document.getElementById('ov-vp-speed-btn') ? document.getElementById('ov-vp-speed-btn').textContent.trim() : ''
      };
    })()`);

    assert.equal(duringPlayback.theaterClass, true, 'body.ov-replay-theater must be active during playback');
    assert.equal(duringPlayback.hudHidden, true, '#hud must be hidden during replay playback');
    assert.equal(duringPlayback.miniHudHidden, true, '#mini-hud must be hidden during replay playback');
    assert.equal(duringPlayback.fpsHidden, true, '#fps-counter-hud must be hidden during replay playback');
    assert.equal(duringPlayback.crosshairHidden, true, '#crosshair must be hidden during replay playback');
    assert.equal(duringPlayback.hotbarHidden, true, '#hotbar must be hidden during replay playback');
    assert.equal(duringPlayback.chatHidden, true, '#chat-wrap must be hidden during replay playback');
    assert.equal(duringPlayback.timelineExists, true, '#ov-replay-timeline must exist');
    assert.equal(duringPlayback.timelineVisible, true, '#ov-replay-timeline must be visible');
    assert.equal(duringPlayback.topbarVisible, true, '#ov-vp-topbar must be visible');
    assert.equal(duringPlayback.studioHidden, true, '3D Freecam studio drawer must stay hidden in POV mode');
    assert.equal(duringPlayback.camLabel, 'POV', `Expected POV camera label, got "${duringPlayback.camLabel}"`);
    assert.equal(duringPlayback.speedLabel, '1x', `Expected 1x speed label, got "${duringPlayback.speedLabel}"`);

    // Capture screenshot of the live video-style replay player
    const screenshotDir = path.resolve(ROOT_DIR, '..', '..', 'media');
    fs.mkdirSync(screenshotDir, { recursive: true });
    const screenshotPath = path.join(screenshotDir, 'replay-video-player.png');
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));
    assert.ok(fs.existsSync(screenshotPath) && fs.statSync(screenshotPath).size > 10000, 'Expected non-empty replay-video-player.png screenshot');

    // Stop playback and verify gameplay HUD is restored cleanly
    await cdp.eval(`window.MC.Replays.stopPlayback()`);
    await cdp.waitFrames(8);

    const afterStop = await cdp.eval(`(() => {
      const isVisible = (id) => {
        const el = document.getElementById(id);
        if (!el) return false;
        const st = window.getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden';
      };
      return {
        playing: window.MC.Replays.isPlaying(),
        theaterClass: document.body.classList.contains('ov-replay-theater'),
        hudVisible: isVisible('hud'),
        hotbarVisible: isVisible('hotbar'),
        miniHudVisible: isVisible('mini-hud'),
        fpsVisible: isVisible('fps-counter-hud'),
        playerOverlayHidden: !isVisible('ov-replay-player')
      };
    })()`);

    assert.equal(afterStop.playing, false, 'MC.Replays.isPlaying() must be false after stopPlayback');
    assert.equal(afterStop.theaterClass, false, 'body.ov-replay-theater must be removed after stopPlayback');
    assert.equal(afterStop.hudVisible, true, '#hud must be restored after stopPlayback');
    assert.equal(afterStop.hotbarVisible, true, '#hotbar must be restored after stopPlayback');
    assert.equal(afterStop.miniHudVisible, true, '#mini-hud must be restored after stopPlayback');
    assert.equal(afterStop.fpsVisible, true, '#fps-counter-hud must be restored after stopPlayback');
    assert.equal(afterStop.playerOverlayHidden, true, '#ov-replay-player overlay must be hidden on exit');

    await checkWebGL('replay-video-player');
    return `POV video player OK (${duringPlayback.timeText}), HUD hidden & restored, screenshot saved`;
  });

  await step('10. Verify /map.html loads cleanly and renders map canvas', async () => {
    const mapNav = await cdp.send('Page.navigate', { url: new URL('/map.html', url).href });
    assert.ok(!mapNav.errorText, `Failed to navigate to /map.html: ${mapNav.errorText}`);
    await cdp.waitFor(
      `Boolean(document.readyState === 'complete' && document.getElementById('map-canvas'))`,
      10000
    );
    await cdp.waitFrames(8);
    const mapState = await cdp.eval(`(() => {
      const c = document.getElementById('map-canvas');
      const r = c ? c.getBoundingClientRect() : null;
      return {
        exists: Boolean(c),
        width: c ? c.width : 0,
        height: c ? c.height : 0,
        rectW: r ? r.width : 0,
        rectH: r ? r.height : 0,
        title: document.title || ''
      };
    })()`);
    assert.equal(mapState.exists, true, '#map-canvas missing on /map.html');
    assert.ok(mapState.width > 0 && mapState.height > 0, `Expected non-zero #map-canvas dimensions, got ${mapState.width}x${mapState.height}`);
    assert.ok(mapState.rectW > 100 && mapState.rectH > 100, `Expected visible #map-canvas box, got ${mapState.rectW}x${mapState.rectH}`);
    return `/map.html canvas ${mapState.width}x${mapState.height}`;
  });

  await step('11. Assert zero console, page, log, WebGL, and asset errors', async () => {
    assert.deepEqual(consoleErrors, [], `Console errors detected: ${JSON.stringify(consoleErrors)}`);
    assert.deepEqual(pageErrors, [], `Uncaught page errors detected: ${JSON.stringify(pageErrors)}`);
    assert.deepEqual(logErrors, [], `Browser log errors detected: ${JSON.stringify(logErrors)}`);
    assert.deepEqual(glErrors, [], `WebGL errors detected: ${JSON.stringify(glErrors)}`);
    assert.deepEqual(missingAssets, [], `Missing static assets (404): ${JSON.stringify(missingAssets)}`);
    return `${requestedPaths.length} dist/ assets served cleanly`;
  });
} catch (_) {
  process.exitCode = 1;
} finally {
  await cleanupAsync();
}

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write('=====================================\n');
process.stdout.write(`Browser Smoke Test: ${passed}/${results.length} passed, ${failed} failed\n`);
if (consoleErrors.length) process.stderr.write(`Console errors: ${JSON.stringify(consoleErrors)}\n`);
if (pageErrors.length) process.stderr.write(`Page errors: ${JSON.stringify(pageErrors)}\n`);
if (logErrors.length) process.stderr.write(`Log errors: ${JSON.stringify(logErrors)}\n`);
if (glErrors.length) process.stderr.write(`WebGL errors: ${JSON.stringify(glErrors)}\n`);
if (missingAssets.length) process.stderr.write(`Missing assets: ${JSON.stringify(missingAssets)}\n`);

if (failed > 0 || process.exitCode) {
  process.exit(1);
}
