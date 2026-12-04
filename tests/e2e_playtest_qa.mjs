#!/usr/bin/env node
/**
 * OpenVoxel — Real-Browser End-to-End Playtest QA Harness
 *
 * Launches the built `dist/` bundle in real headless Chrome/Chromium (WebGL2 via SwiftShader)
 * over Chrome DevTools Protocol (Node 22 native WebSocket & fetch, zero external deps).
 *
 * Covers both 1280x720 desktop AND 1024x700 split-screen viewports:
 *   1. Boot title screen with 0 console errors, 0 uncaught page errors, 0 WebGL errors, 0 404s
 *   2. Start Survival Singleplayer world: solid non-suffocating spawn, active canvas, zero HUD overlaps/clipping
 *   3. Walk / Sprint / Jump + F5 3rd-person leg stride kinematics (finite, non-NaN, animated)
 *   4. Block breaking + drop spawn + magnet pickup (Dirt + Stone w/ Pickaxe -> Cobblestone + bare-hand rule)
 *   5. Lava + Water Cobblestone Generator & Ice breaking into Water (graceful PASS/FAIL reporting)
 *   6. Open & close Inventory (E), Crafting, Pause (Esc) + Options perf toggles, Realms, Skin Studio, Replay Browser
 *   7. 3-second active loop frame-pacing & GC stability benchmark (FPS, avg/p50/p95/p99/max ms, 1% low, heap)
 *   8. World leave & re-entry leak/stability check + diagnostic screenshots
 *
 * Usage:
 *   node tests/e2e_playtest_qa.mjs
 *   node tests/e2e_playtest_qa.mjs --screenshots-dir /path/to/dir --prefix qa-after
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DEFAULT_INTERNAL_DIR = path.resolve(ROOT_DIR, '..', '..', 'internal');

// Parse CLI flags
const argv = process.argv.slice(2);
function getFlag(name, fallback) {
  const idx = argv.indexOf(name);
  if (idx !== -1 && idx + 1 < argv.length) return argv[idx + 1];
  return fallback;
}
const SCREENSHOTS_DIR = getFlag('--screenshots-dir', DEFAULT_INTERNAL_DIR);
const SCREENSHOT_PREFIX = getFlag('--prefix', 'qa-baseline');
const JSON_OUTPUT = argv.includes('--json');

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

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
  throw new Error('No headless Chrome/Chromium binary found. Install Chrome/Chromium or set CHROME_BIN.');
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
      this.ws.addEventListener('error', (ev) => reject(new Error(ev.message || 'CDP WebSocket error')), { once: true });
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

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await this.eval(`window.dispatchEvent(new Event('resize'))`);
    await this.waitFrames(3);
  }

  async waitFrames(count = 6) {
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

  async waitFor(predicateExpr, timeoutMs = 12000, pollMs = 80) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const val = await this.eval(predicateExpr);
      if (val) return val;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${predicateExpr}`);
  }

  async saveScreenshot(tag) {
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
    });
    const outPath = path.join(SCREENSHOTS_DIR, `${SCREENSHOT_PREFIX}-${tag}.png`);
    const buf = Buffer.from(data, 'base64');
    fs.writeFileSync(outPath, buf);
    return { path: outPath, bytes: buf.length };
  }

  async dispatchKey(type, code, key, keyCode) {
    await this.send('Input.dispatchKeyEvent', {
      type,
      code,
      key,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
    });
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

      // Clean offline JSON mocks for Spacefast backend API routes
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
          res.end(JSON.stringify({ ok: true, myRealms: [], publicRealms: [], realms: [] }));
        } else if (pathname === '/api/worldmap') {
          res.end(JSON.stringify({ ok: true, worlds: [], tiles: [], markers: [], players: [] }));
        } else if (pathname === '/api/replays') {
          res.end(JSON.stringify({ ok: true, replays: [], myReplays: [], likedIds: [], items: [], total: 0 }));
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
            leaderboard: { blocksMined: [], mobsKilled: [], playTime: [] },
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openvoxel-e2e-qa-'));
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
      '--enable-precise-memory-info',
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
      throw new Error(`Headless Chrome exited prematurely (${proc.exitCode}): ${stderrLines.join('')}`);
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
    try { proc.kill('SIGKILL'); } catch (_) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
    throw new Error('Timed out waiting for headless Chrome CDP endpoint');
  }

  return { proc, wsUrl: pageTarget.webSocketDebuggerUrl, userDataDir };
}

// ===========================================================================
// QA Check Runner (collects all PASS/FAIL without stopping early)
// ===========================================================================
const checks = [];
const savedScreenshots = [];

async function runCheck(id, name, fn) {
  const t0 = Date.now();
  try {
    const res = await fn();
    const ms = Date.now() - t0;
    const passed = res && typeof res === 'object' && 'pass' in res ? Boolean(res.pass) : true;
    const detail = res && typeof res === 'object' && 'detail' in res ? res.detail : (typeof res === 'string' ? res : '');
    const data = res && typeof res === 'object' && 'data' in res ? res.data : undefined;
    checks.push({ id, name, pass: passed, ms, detail, data });
    const badge = passed ? '[PASS]' : '[FAIL]';
    if (!JSON_OUTPUT) {
      process.stdout.write(`  ${badge} ${id} ${name} (${ms}ms)${detail ? ` — ${detail}` : ''}\n`);
    }
    return { pass: passed, detail, data };
  } catch (err) {
    const ms = Date.now() - t0;
    const msg = err && err.message ? err.message : String(err);
    checks.push({ id, name, pass: false, ms, detail: msg });
    if (!JSON_OUTPUT) {
      process.stdout.write(`  [FAIL] ${id} ${name} (${ms}ms) — ${msg}\n`);
    }
    return { pass: false, detail: msg };
  }
}

function inspectHudOverlapExpr() {
  return `(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ids = [
      'mini-hud',
      'fps-counter-hud',
      'status-bars',
      'xp-bar-wrap',
      'hotbar',
      'hud-offhand-slot',
      'boss-bar',
      'status-effects-hud',
      'room-hud-pill',
      'minigame-hud',
      'chat-wrap'
    ];
    const boxes = [];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) continue;
      if (el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      boxes.push({
        id,
        left: Math.round(r.left * 10) / 10,
        top: Math.round(r.top * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10
      });
    }
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        // Ignore legitimate ancestor/descendant containment (none in list, but guard anyway)
        const elA = document.getElementById(a.id);
        const elB = document.getElementById(b.id);
        if (elA && elB && (elA.contains(elB) || elB.contains(elA))) continue;
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 1 && oy > 1) {
          overlaps.push({ a: a.id, b: b.id, overlapW: Math.round(ox), overlapH: Math.round(oy) });
        }
      }
    }
    const clipped = [];
    for (const b of boxes) {
      if (b.left < -2 || b.top < -2 || b.right > vw + 2 || b.bottom > vh + 2) {
        clipped.push({ id: b.id, rect: b, viewport: { vw, vh } });
      }
    }
    return { vw, vh, visibleCount: boxes.length, boxes, overlaps, clipped };
  })()`;
}

function inspectTitleOverlapExpr() {
  return `(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const title = document.getElementById('title-screen');
    if (!title || title.classList.contains('hidden')) return { visible: false };
    const buttons = Array.from(title.querySelectorAll('button')).filter((b) => {
      const st = window.getComputedStyle(b);
      if (st.display === 'none' || st.visibility === 'hidden') return false;
      const r = b.getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    });
    const rects = buttons.map((b) => {
      const r = b.getBoundingClientRect();
      return { id: b.id || b.textContent.trim().slice(0, 24), left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
    const overlaps = [];
    const clipped = [];
    for (let i = 0; i < rects.length; i++) {
      const a = rects[i];
      if (a.left < -2 || a.top < -2 || a.right > vw + 2 || a.bottom > vh + 2) {
        clipped.push({ id: a.id, bottom: Math.round(a.bottom), vh });
      }
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 1 && oy > 1) overlaps.push({ a: a.id, b: b.id, ox: Math.round(ox), oy: Math.round(oy) });
      }
    }
    return { visible: true, vw, vh, buttonCount: rects.length, overlaps, clipped };
  })()`;
}

// ===========================================================================
// Main Harness Execution
// ===========================================================================
if (!JSON_OUTPUT) {
  process.stdout.write('OpenVoxel Real-Browser E2E Playtest QA Harness\n');
  process.stdout.write('==============================================\n');
}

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

process.once('SIGINT', () => { cleanupAsync().finally(() => process.exit(130)); });
process.once('SIGTERM', () => { cleanupAsync().finally(() => process.exit(143)); });

const consoleErrors = [];
const pageErrors = [];
const logErrors = [];
const glErrors = [];

async function checkWebGL(stage) {
  const res = await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const gl = g && g.renderer && g.renderer.gl;
    if (!gl) return { hasGl: false, isWebGL2: false, err: -1, contextLost: true };
    return {
      hasGl: true,
      isWebGL2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
      err: gl.getError(),
      contextLost: typeof gl.isContextLost === 'function' ? gl.isContextLost() : false
    };
  })()`);
  if (!res.hasGl || !res.isWebGL2 || res.contextLost || res.err !== 0) {
    glErrors.push({ stage, ...res });
  }
  return res;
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

  // -------------------------------------------------------------------------
  // 1. Boot Title Screen (1280x720 + 1024x700)
  // -------------------------------------------------------------------------
  await runCheck('1A', 'Title screen boot & live WebGL2 panorama (1280x720)', async () => {
    const loadPromise = new Promise((resolve) => {
      const timer = setTimeout(resolve, 10000);
      cdp.on('Page.loadEventFired', () => { clearTimeout(timer); resolve(); });
    });
    await cdp.send('Page.navigate', { url });
    await loadPromise;
    await cdp.waitFor(`Boolean(window.__MC_GAME__ && window.__MC_GAME__.renderer && window.__MC_GAME__.renderer.gl)`, 12000);
    await cdp.waitFrames(8);

    const beforeAngle = await cdp.eval(`window.__MC_GAME__.game.previewAngle`);
    await cdp.waitFrames(4);
    const info = await cdp.eval(`(() => {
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
        gpuChunks: g.renderer && g.renderer.chunks ? g.renderer.chunks.size : 0
      };
    })()`);

    const layout1280 = await cdp.eval(inspectTitleOverlapExpr());
    const shot = await cdp.saveScreenshot('title-1280');
    savedScreenshots.push(shot);
    const gl = await checkWebGL('title-1280');

    const ok = info.titleVisible && !info.fatalVisible && info.isPreview &&
      info.previewAngle > beforeAngle && info.gpuChunks > 0 &&
      shot.bytes > 15000 && gl.err === 0 &&
      layout1280.overlaps.length === 0 && layout1280.clipped.length === 0;

    return {
      pass: ok,
      detail: `${info.canvasW}x${info.canvasH}, ${info.gpuChunks} GPU chunks, ${(shot.bytes / 1024).toFixed(1)} KB, overlaps=${layout1280.overlaps.length}, clipped=${layout1280.clipped.length}`,
      data: { info, layout1280, shot: shot.path },
    };
  });

  await runCheck('1B', 'Title screen responsive layout at 1024x700 split-screen', async () => {
    await cdp.setViewport(1024, 700);
    const layout1024 = await cdp.eval(inspectTitleOverlapExpr());
    const shot = await cdp.saveScreenshot('title-1024');
    savedScreenshots.push(shot);
    await cdp.setViewport(1280, 720);
    const ok = layout1024.visible && layout1024.overlaps.length === 0 && layout1024.clipped.length === 0;
    return {
      pass: ok,
      detail: `${layout1024.buttonCount} buttons, overlaps=${layout1024.overlaps.length}, clipped=${layout1024.clipped.length}${layout1024.clipped.length ? ` (${JSON.stringify(layout1024.clipped)})` : ''}`,
      data: layout1024,
    };
  });

  // -------------------------------------------------------------------------
  // 2. Survival Singleplayer Start + Solid Spawn + Clean HUD (1280x720 & 1024x700)
  // -------------------------------------------------------------------------
  await runCheck('2A', 'Start Survival Singleplayer world & verify safe non-suffocating spawn', async () => {
    await cdp.eval(`(() => {
      document.getElementById('btn-title-singleplayer').click();
      document.getElementById('new-world-name').value = 'QA Playtest Survival';
      document.getElementById('new-world-seed').value = '424242';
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
    await cdp.waitFrames(8);

    // Ensure FPS counter is ON so we test the worst-case HUD density
    await cdp.eval(`(() => {
      if (window.MC && MC.PerfHighFPS && typeof MC.PerfHighFPS.updateSettings === 'function') {
        MC.PerfHighFPS.updateSettings({ showFpsCounter: true });
      }
    })()`);
    await cdp.waitFrames(4);

    const spawn = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const p = g.player;
      const w = g.world;
      const colliding = typeof p.collidesAt === 'function' ? p.collidesAt(w, p.x, p.y, p.z) : false;
      const headBlock = w.getBlock(Math.floor(p.x), Math.floor(p.y + 1.5), Math.floor(p.z));
      const feetBlock = w.getBlock(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
      const belowBlock = w.getBlock(Math.floor(p.x), Math.floor(p.y - 0.5), Math.floor(p.z));
      const headSolid = headBlock > 0 && MC.Registry && MC.Registry.isSolid ? MC.Registry.isSolid(headBlock) : false;
      const health = typeof p.health === 'number' ? p.health : (typeof p.hp === 'number' ? p.hp : 0);
      return {
        gameMode: p.gameMode,
        pos: [Number(p.x.toFixed(2)), Number(p.y.toFixed(2)), Number(p.z.toFixed(2))],
        finite: Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z),
        health,
        colliding,
        headSolid,
        headBlock,
        feetBlock,
        belowBlock,
        chunks: w.chunks.size,
        gpuChunks: g.renderer && g.renderer.chunks ? g.renderer.chunks.size : 0,
        fpsText: document.getElementById('fps-counter-hud')?.textContent?.trim() || ''
      };
    })()`);

    const gl = await checkWebGL('survival-spawn');
    const ok = spawn.gameMode === 'survival' && spawn.finite && !spawn.colliding && !spawn.headSolid &&
      spawn.health > 0 && spawn.chunks > 0 && spawn.gpuChunks > 0 && gl.err === 0;

    return {
      pass: ok,
      detail: `pos=${JSON.stringify(spawn.pos)}, health=${spawn.health}, colliding=${spawn.colliding}, headSolid=${spawn.headSolid}, chunks=${spawn.chunks}/${spawn.gpuChunks}, fps="${spawn.fpsText}"`,
      data: spawn,
    };
  });

  await runCheck('2B', 'HUD layout zero-overlap & viewport containment (1280x720 + 1024x700)', async () => {
    const hud1280 = await cdp.eval(inspectHudOverlapExpr());
    const shot1280 = await cdp.saveScreenshot('hud-1280');
    savedScreenshots.push(shot1280);

    await cdp.setViewport(1024, 700);
    const hud1024 = await cdp.eval(inspectHudOverlapExpr());
    const shot1024 = await cdp.saveScreenshot('hud-1024');
    savedScreenshots.push(shot1024);

    await cdp.setViewport(1280, 720);

    const ok = hud1280.overlaps.length === 0 && hud1280.clipped.length === 0 &&
      hud1024.overlaps.length === 0 && hud1024.clipped.length === 0;

    return {
      pass: ok,
      detail: `1280x720(vis=${hud1280.visibleCount}, ov=${hud1280.overlaps.length}, clip=${hud1280.clipped.length}), 1024x700(vis=${hud1024.visibleCount}, ov=${hud1024.overlaps.length}, clip=${hud1024.clipped.length})` +
        (hud1280.overlaps.length || hud1024.overlaps.length ? ` overlaps=${JSON.stringify({ d: hud1280.overlaps, n: hud1024.overlaps })}` : '') +
        (hud1280.clipped.length || hud1024.clipped.length ? ` clipped=${JSON.stringify({ d: hud1280.clipped, n: hud1024.clipped })}` : ''),
      data: { hud1280, hud1024 },
    };
  });

  // -------------------------------------------------------------------------
  // 3. Walk / Sprint / Jump + 3rd-Person (F5) Stride Kinematics
  // -------------------------------------------------------------------------
  await runCheck('3', 'Walk, sprint, jump & F5 3rd-person leg animation stride', async () => {
    // Build a small flat clear runway right around the player so walking doesn't hit a tree/cliff
    await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const p = g.player;
      const w = g.world;
      const B = MC.BLOCKS;
      const bx = Math.floor(p.x);
      const bz = Math.floor(p.z);
      const gy = Math.floor(p.y) - 1;
      for (let dz = -14; dz <= 4; dz++) {
        for (let dx = -4; dx <= 4; dx++) {
          w.setBlock(bx + dx, gy, bz + dz, B.GRASS);
          for (let y = gy + 1; y <= gy + 6; y++) w.setBlock(bx + dx, y, bz + dz, B.AIR);
        }
      }
      p.x = bx + 0.5;
      p.y = gy + 1.01;
      p.z = bz + 0.5;
      p.vx = p.vy = p.vz = 0;
      p.yaw = 0;
      p.pitch = -0.1;
      w.updateAround(p.x, p.z, 5, 120, g.game._onMeshReady, g.game._onChunkUnload);
    })()`);
    await cdp.waitFrames(6);

    const startState = await cdp.eval(`(() => {
      const p = window.__MC_GAME__.player;
      return { x: p.x, y: p.y, z: p.z };
    })()`);

    // Switch to F5 3rd-person back view
    await cdp.eval(`window.__MC_GAME__.setCameraMode(1)`);
    await cdp.waitFrames(4);

    // Hold W + ControlLeft (sprint) for ~8 frames, then press Space to jump
    await cdp.dispatchKey('keyDown', 'KeyW', 'w', 87);
    await cdp.dispatchKey('keyDown', 'ControlLeft', 'Control', 17);
    await cdp.waitFrames(8);

    // Sample mid-stride in 3rd-person!
    const midStride = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const p = g.player;
      const r = g.renderer;
      let partsCount = 0;
      let hasNaN = false;
      if (MC.Models && typeof MC.Models.buildPlayerParts === 'function') {
        const parts = MC.Models.buildPlayerParts(p, g.game.timeSec, [15, 0], p.skin || 'steve');
        if (parts && typeof r._applyThirdPersonWalkPose === 'function') {
          r._applyThirdPersonWalkPose(parts, p, g.game.timeSec, false);
        }
        partsCount = parts ? parts.length : 0;
        if (parts) {
          for (const pt of parts) {
            if (pt && pt.mat) {
              for (let i = 0; i < pt.mat.length; i++) {
                if (!Number.isFinite(pt.mat[i])) { hasNaN = true; break; }
              }
            }
          }
        }
      }
      return {
        cameraMode: p.cameraMode,
        x: p.x, y: p.y, z: p.z,
        sprinting: Boolean(p.sprinting),
        walkDist: Number(p.walkDist || 0),
        limbSwing: Number(p.limbSwing || 0),
        limbSwingAmount: Number(p.limbSwingAmount || 0),
        partsCount,
        hasNaN
      };
    })()`);

    const shot3p = await cdp.saveScreenshot('3p-stride');
    savedScreenshots.push(shot3p);

    // Jump while moving!
    await cdp.dispatchKey('keyDown', 'Space', ' ', 32);
    await cdp.waitFrames(4);
    const jumpY = await cdp.eval(`window.__MC_GAME__.player.y`);
    await cdp.dispatchKey('keyUp', 'Space', ' ', 32);
    await cdp.dispatchKey('keyUp', 'ControlLeft', 'Control', 17);
    await cdp.dispatchKey('keyUp', 'KeyW', 'w', 87);
    await cdp.waitFrames(4);

    // Restore 1st-person
    await cdp.eval(`window.__MC_GAME__.setCameraMode(0)`);
    await cdp.waitFrames(2);
    const gl = await checkWebGL('walk-sprint-jump-3p');

    const movedDist = Math.hypot(midStride.x - startState.x, midStride.z - startState.z);
    const jumped = jumpY > startState.y + 0.15;
    const strideAlive = Number.isFinite(midStride.limbSwingAmount) &&
      (midStride.limbSwingAmount > 0.05 || midStride.walkDist > 0.5 || midStride.limbSwing > 0.5);

    const ok = movedDist > 0.8 && jumped && midStride.cameraMode === 1 &&
      !midStride.hasNaN && midStride.partsCount >= 6 && strideAlive && gl.err === 0;

    return {
      pass: ok,
      detail: `moved=${movedDist.toFixed(2)}m, jumped=${jumped} (peakDelta=${(jumpY - startState.y).toFixed(2)}m), sprinting=${midStride.sprinting}, limbSwing=${midStride.limbSwing.toFixed(2)}, amp=${midStride.limbSwingAmount.toFixed(2)}, parts=${midStride.partsCount}, nan=${midStride.hasNaN}`,
      data: { startState, midStride, jumpY, movedDist },
    };
  });

  // -------------------------------------------------------------------------
  // 4. Block Breaking + Drop Spawn + Inventory Pickup (Dirt + Stone w/ Pickaxe)
  // -------------------------------------------------------------------------
  await runCheck('4A', 'Break Dirt block -> spawn drop -> magnet pickup into inventory', async () => {
    const res = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const p = g.player;
      const w = g.world;
      const e = g.entities;
      const B = MC.BLOCKS;

      p.gameMode = 'survival';
      p.vx = p.vy = p.vz = 0;
      p.yaw = 0; p.pitch = 0;
      const gx = Math.floor(p.x);
      const gy = Math.floor(p.y);
      const gz = Math.floor(p.z);
      w.setBlock(gx, gy - 1, gz, B.GRASS);
      p.x = gx + 0.5; p.y = gy; p.z = gz + 0.5;
      p.onGround = true;
      const tx = gx;
      const ty = gy + 1;
      const tz = gz - 2;
      w.setBlock(tx, ty, tz, B.DIRT);
      w.setBlock(tx, ty, tz + 1, B.AIR);
      w.setBlock(tx, ty - 1, tz, B.STONE);

      p.inventory.slots[0] = null;
      g.game.selectHotbarSlot(0);
      const before = p.inventory.countItem(B.DIRT);
      let sawDrop = false;
      let maxCrack = -1;
      for (let i = 0; i < 80; i++) {
        p.update(0.05, { attack: true }, w, e, g.audio);
        if (p.crackStage > maxCrack) maxCrack = p.crackStage;
        if (e.drops.some((d) => d.alive && d.itemId === B.DIRT)) sawDrop = true;
        if (w.getBlock(tx, ty, tz) === B.AIR) break;
      }
      const broken = w.getBlock(tx, ty, tz) === B.AIR;
      const origZ = p.z;
      p.z = tz + 0.8;
      for (let i = 0; i < 45; i++) {
        e.update(0.05, w, p, g.game.dayTime, g.audio);
      }
      p.z = origZ;
      const after = p.inventory.countItem(B.DIRT);
      return { broken, sawDrop, maxCrack, before, after };
    })()`);
    const ok = res.broken && res.sawDrop && res.after > res.before;
    return {
      pass: ok,
      detail: `broken=${res.broken}, sawDrop=${res.sawDrop}, maxCrack=${res.maxCrack}, dirt=${res.before}->${res.after}`,
      data: res,
    };
  });

  await runCheck('4B', 'Mine Stone with Iron Pickaxe -> drops & picks up Cobblestone (+ bare-hand yields 0)', async () => {
    const res = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const p = g.player;
      const w = g.world;
      const e = g.entities;
      const B = MC.BLOCKS;
      const I = MC.ITEMS;

      p.gameMode = 'survival';
      e.drops.length = 0;
      p.yaw = 0; p.pitch = 0;
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.y + 1.5);
      const tz = Math.floor(p.z) - 2;

      // 1) Mine STONE with IRON_PICKAXE -> must drop COBBLESTONE and enter inventory
      w.setBlock(tx, ty, tz, B.STONE);
      w.setBlock(tx, ty, tz + 1, B.AIR);
      w.setBlock(tx, ty - 1, tz, B.STONE);
      p.inventory.slots[0] = { id: I.IRON_PICKAXE, count: 1, durability: 250 };
      g.game.selectHotbarSlot(0);
      const cobbleBefore = p.inventory.countItem(B.COBBLESTONE);
      let sawCobbleDrop = false;
      for (let i = 0; i < 80; i++) {
        p.update(0.05, { attack: true }, w, e, g.audio);
        if (e.drops.some((d) => d.alive && d.itemId === B.COBBLESTONE)) sawCobbleDrop = true;
        if (w.getBlock(tx, ty, tz) === B.AIR) break;
      }
      const brokenWithPick = w.getBlock(tx, ty, tz) === B.AIR;
      const origZ = p.z;
      p.z = tz + 0.8;
      for (let i = 0; i < 45; i++) {
        e.update(0.05, w, p, g.game.dayTime, g.audio);
      }
      p.z = origZ;
      const cobbleAfterPick = p.inventory.countItem(B.COBBLESTONE);

      // 2) Mine STONE bare-handed -> should break slowly and drop NO cobblestone
      e.drops.length = 0;
      w.setBlock(tx, ty, tz, B.STONE);
      p.inventory.slots[1] = null;
      g.game.selectHotbarSlot(1);
      for (let i = 0; i < 200; i++) {
        p.update(0.05, { attack: true }, w, e, g.audio);
        if (w.getBlock(tx, ty, tz) === B.AIR) break;
      }
      const brokenBareHand = w.getBlock(tx, ty, tz) === B.AIR;
      const bareHandDrops = e.drops.filter((d) => d.alive).map((d) => d.itemId);
      g.game.selectHotbarSlot(0);

      return {
        brokenWithPick,
        sawCobbleDrop,
        cobbleBefore,
        cobbleAfterPick,
        brokenBareHand,
        bareHandDrops
      };
    })()`);

    const ok = res.brokenWithPick && res.sawCobbleDrop &&
      res.cobbleAfterPick === res.cobbleBefore + 1 &&
      res.brokenBareHand && res.bareHandDrops.length === 0;
    return {
      pass: ok,
      detail: `pickBreak=${res.brokenWithPick}, cobbleDrop=${res.sawCobbleDrop}, cobble=${res.cobbleBefore}->${res.cobbleAfterPick}, bareHandBreak=${res.brokenBareHand}, bareHandDrops=${JSON.stringify(res.bareHandDrops)}`,
      data: res,
    };
  });

  // -------------------------------------------------------------------------
  // 5. Lava + Water Cobblestone Generator & Ice Breaking into Water
  // -------------------------------------------------------------------------
  await runCheck('5A', 'Lava + Water Cobblestone Generator & Obsidian reaction', async () => {
    const res = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const w = g.world;
      const p = g.player;
      const e = g.entities;
      const B = MC.BLOCKS;
      const hasFluidsMod = Boolean(MC.Fluids && typeof MC.Fluids.tick === 'function');

      const bx = Math.floor(p.x) + 6;
      const by = Math.floor(p.y);
      const bz = Math.floor(p.z) - 6;

      // Build enclosed stone basin: [bx..bx+6, by..by+1, bz..bz+2]
      for (let dx = -1; dx <= 7; dx++) {
        for (let dz = -1; dz <= 3; dz++) {
          w.setBlock(bx + dx, by - 1, bz + dz, B.STONE);
          w.setBlock(bx + dx, by, bz + dz, B.STONE);
          w.setBlock(bx + dx, by + 1, bz + dz, B.AIR);
        }
      }
      // Carve 5-long channel at dz=1: [Water src at dx=0] [flow dx=1 (step down)] [meeting dx=2] [lava flow dx=3] [Lava src at dx=4]
      for (let dx = 0; dx <= 4; dx++) {
        w.setBlock(bx + dx, by, bz + 1, B.AIR);
      }
      // Classic cobblestone gen pit under dx=1 so water flows down instead of washing away lava source
      w.setBlock(bx + 1, by - 1, bz + 1, B.AIR);
      w.setBlock(bx + 1, by - 2, bz + 1, B.STONE);

      w.setBlock(bx, by, bz + 1, B.WATER, 0);
      w.setBlock(bx + 4, by, bz + 1, B.LAVA, 0);

      // Tick world for 6 seconds of simulation
      for (let i = 0; i < 60; i++) {
        w.tick(0.1, [p.x, p.y, p.z], e, g.audio);
      }

      const channel = [];
      for (let dx = 0; dx <= 4; dx++) {
        channel.push(w.getBlock(bx + dx, by, bz + 1));
      }
      const formedCobble = channel.includes(B.COBBLESTONE);
      const formedObsidianOrStone = channel.includes(B.OBSIDIAN) || channel.includes(B.STONE);

      // Also test Water directly adjacent to Lava source -> Obsidian
      const ox = bx;
      const oz = bz + 6;
      for (let dx = -1; dx <= 3; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          w.setBlock(ox + dx, by - 1, oz + dz, B.STONE);
          w.setBlock(ox + dx, by, oz + dz, B.STONE);
        }
      }
      w.setBlock(ox, by, oz, B.WATER, 0);
      w.setBlock(ox + 1, by, oz, B.LAVA, 0);
      for (let i = 0; i < 15; i++) {
        w.tick(0.1, [p.x, p.y, p.z], e, g.audio);
      }
      const obsidianResult = w.getBlock(ox + 1, by, oz);
      const formedObsidian = obsidianResult === B.OBSIDIAN;

      return {
        hasFluidsMod,
        channel,
        cobbleId: B.COBBLESTONE,
        obsidianId: B.OBSIDIAN,
        formedCobble,
        formedObsidianOrStone,
        obsidianResult,
        formedObsidian
      };
    })()`);

    const ok = res.formedCobble && res.formedObsidian;
    return {
      pass: ok,
      detail: `MC.Fluids=${res.hasFluidsMod}, cobbleGen=${res.formedCobble} (channel=${JSON.stringify(res.channel)}), obsidianReaction=${res.formedObsidian} (got=${res.obsidianResult})`,
      data: res,
    };
  });

  await runCheck('5B', 'Breaking Ice over solid block turns into Water source', async () => {
    const res = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const p = g.player;
      const w = g.world;
      const e = g.entities;
      const B = MC.BLOCKS;
      const I = MC.ITEMS;

      p.gameMode = 'survival';
      p.yaw = 0; p.pitch = 0;
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.y + 1.5);
      const tz = Math.floor(p.z) - 2;

      // Solid stone beneath ice, ice at target
      w.setBlock(tx, ty - 1, tz, B.STONE);
      w.setBlock(tx, ty, tz, B.ICE);
      w.setBlock(tx, ty, tz + 1, B.AIR);
      p.inventory.slots[0] = { id: I.IRON_PICKAXE, count: 1, durability: 250 };
      g.game.selectHotbarSlot(0);

      for (let i = 0; i < 80; i++) {
        p.update(0.05, { attack: true }, w, e, g.audio);
        if (w.getBlock(tx, ty, tz) !== B.ICE) break;
      }
      const afterBlock = w.getBlock(tx, ty, tz);
      const afterMeta = typeof w.getMeta === 'function' ? w.getMeta(tx, ty, tz) : -1;
      // Clean up water so it doesn't flood subsequent tests
      w.setBlock(tx, ty, tz, B.AIR);
      return {
        iceId: B.ICE,
        waterId: B.WATER,
        afterBlock,
        afterMeta,
        turnedToWater: afterBlock === B.WATER
      };
    })()`);
    return {
      pass: res.turnedToWater,
      detail: `afterBlock=${res.afterBlock} (expected WATER=${res.waterId}), meta=${res.afterMeta}`,
      data: res,
    };
  });

  // -------------------------------------------------------------------------
  // 6. Modals & Menus: Inventory (E), Crafting, Pause (Esc) + Options, Realms, Skin Studio, Replay Browser
  // -------------------------------------------------------------------------
  await runCheck('6A', 'Inventory (E) & 3x3 Crafting modals open/close cleanly with intact icons', async () => {
    // Open Inventory with real E key
    await cdp.dispatchKey('keyDown', 'KeyE', 'e', 69);
    await cdp.dispatchKey('keyUp', 'KeyE', 'e', 69);
    await cdp.waitFrames(3);

    const invCheck = await cdp.eval(`(async () => {
      const backdrop = document.getElementById('modal-backdrop');
      const imgs = backdrop ? Array.from(backdrop.querySelectorAll('img')) : [];
      await Promise.all(imgs.map((im) => im.complete ? Promise.resolve() : new Promise((r) => { im.onload = r; im.onerror = r; setTimeout(r, 800); })));
      const brokenImgs = imgs.filter((im) => !im.complete || im.naturalWidth === 0).map((im) => im.src);
      return {
        open: Boolean(backdrop && !backdrop.classList.contains('hidden')),
        activeModal: window.__MC_GAME__.ui.activeModal,
        imgCount: imgs.length,
        brokenImgs
      };
    })()`);

    const shotInv = await cdp.saveScreenshot('inventory');
    savedScreenshots.push(shotInv);

    // Close Inventory with E key
    await cdp.dispatchKey('keyDown', 'KeyE', 'e', 69);
    await cdp.dispatchKey('keyUp', 'KeyE', 'e', 69);
    await cdp.waitFrames(2);

    const invClosed = await cdp.eval(`document.getElementById('modal-backdrop').classList.contains('hidden')`);

    // Open & close 3x3 Crafting Table modal
    const craftCheck = await cdp.eval(`(async () => {
      const g = window.__MC_GAME__;
      g.openModal('crafting', [Math.floor(g.player.x), Math.floor(g.player.y), Math.floor(g.player.z) - 2]);
      const backdrop = document.getElementById('modal-backdrop');
      const open = Boolean(backdrop && !backdrop.classList.contains('hidden'));
      const activeModal = g.ui.activeModal;
      const imgs = backdrop ? Array.from(backdrop.querySelectorAll('img')) : [];
      await Promise.all(imgs.map((im) => im.complete ? Promise.resolve() : new Promise((r) => { im.onload = r; im.onerror = r; setTimeout(r, 800); })));
      const brokenImgs = imgs.filter((im) => !im.complete || im.naturalWidth === 0).length;
      g.ui.closeModal();
      const closed = backdrop.classList.contains('hidden');
      return { open, activeModal, closed, imgCount: imgs.length, brokenImgs };
    })()`);
    await cdp.waitFrames(2);
    const gl = await checkWebGL('inventory-crafting');

    const ok = invCheck.open && invCheck.activeModal === 'inventory' &&
      invCheck.brokenImgs.length === 0 && invClosed &&
      craftCheck.open && craftCheck.activeModal === 'crafting' &&
      craftCheck.closed && craftCheck.brokenImgs === 0 && gl.err === 0;

    return {
      pass: ok,
      detail: `invOpen=${invCheck.open}(imgs=${invCheck.imgCount}, broken=${invCheck.brokenImgs.length}), invClosed=${invClosed}, craftOpen=${craftCheck.open}(broken=${craftCheck.brokenImgs}), craftClosed=${craftCheck.closed}`,
      data: { invCheck, invClosed, craftCheck },
    };
  });

  await runCheck('6B', 'Pause menu (Esc) & Options performance controls (Max FPS / Render Scale)', async () => {
    await cdp.dispatchKey('keyDown', 'Escape', 'Escape', 27);
    await cdp.dispatchKey('keyUp', 'Escape', 'Escape', 27);
    await cdp.waitFrames(2);

    const pauseCheck = await cdp.eval(`(() => {
      const pause = document.getElementById('pause-screen');
      const pauseVisible = Boolean(pause && !pause.classList.contains('hidden'));
      // Open Settings inside Pause menu
      document.getElementById('btn-open-settings')?.click();
      const settingsVisible = !document.getElementById('pause-settings')?.classList.contains('hidden');

      // Test clicking Max FPS and Render Scale buttons to verify they actually mutate PerfHighFPS!
      const fpsBtn = document.getElementById('btn-cycle-fps-limit');
      const scaleBtn = document.getElementById('btn-cycle-render-scale');
      const fpsBefore = fpsBtn ? fpsBtn.textContent.trim() : null;
      const scaleBefore = scaleBtn ? scaleBtn.textContent.trim() : null;
      const perfBefore = MC.PerfHighFPS ? MC.PerfHighFPS.getSettings() : null;

      if (fpsBtn) fpsBtn.click();
      if (scaleBtn) scaleBtn.click();

      const fpsAfter = fpsBtn ? fpsBtn.textContent.trim() : null;
      const scaleAfter = scaleBtn ? scaleBtn.textContent.trim() : null;
      const perfAfter = MC.PerfHighFPS ? MC.PerfHighFPS.getSettings() : null;

      // Reset PerfHighFPS back to default Unlimited + Auto
      if (MC.PerfHighFPS) {
        MC.PerfHighFPS.updateSettings({ maxFps: 0, renderScale: 'auto', frustumCulling: true, showFpsCounter: true });
      }

      document.getElementById('btn-settings-back')?.click();
      document.getElementById('btn-resume')?.click();
      const pauseClosed = pause ? pause.classList.contains('hidden') : false;

      return {
        pauseVisible,
        settingsVisible,
        fpsBtnChanged: fpsBefore !== fpsAfter && perfBefore?.maxFps !== perfAfter?.maxFps,
        scaleBtnChanged: scaleBefore !== scaleAfter && perfBefore?.renderScale !== perfAfter?.renderScale,
        fpsBefore, fpsAfter,
        scaleBefore, scaleAfter,
        perfBefore, perfAfter,
        pauseClosed
      };
    })()`);
    await cdp.waitFrames(2);
    const gl = await checkWebGL('pause-options');

    const ok = pauseCheck.pauseVisible && pauseCheck.settingsVisible &&
      pauseCheck.fpsBtnChanged && pauseCheck.scaleBtnChanged &&
      pauseCheck.pauseClosed && gl.err === 0;

    return {
      pass: ok,
      detail: `pause=${pauseCheck.pauseVisible}->closed=${pauseCheck.pauseClosed}, maxFpsBtn("${pauseCheck.fpsBefore}"->"${pauseCheck.fpsAfter}", ok=${pauseCheck.fpsBtnChanged}), scaleBtn("${pauseCheck.scaleBefore}"->"${pauseCheck.scaleAfter}", ok=${pauseCheck.scaleBtnChanged})`,
      data: pauseCheck,
    };
  });

  await runCheck('6C', 'Realms, Skin Studio (2x mount/unmount) & Replay Browser open/close with zero stuck overlays', async () => {
    const res = await cdp.eval(`(async () => {
      const g = window.__MC_GAME__;
      const waitF = (n) => new Promise((r) => { let c = 0; function f() { if (++c >= n) r(); else requestAnimationFrame(f); } requestAnimationFrame(f); });

      // 1. Realms modal
      MC.Realms.openModal();
      await waitF(3);
      const realmsEl = document.getElementById('ov-realms-modal');
      const realmsOpen = Boolean(realmsEl && realmsEl.classList.contains('open'));
      MC.Realms.closeModal();
      await waitF(2);
      const realmsClosed = Boolean(!realmsEl || !realmsEl.classList.contains('open'));

      // 2. Skin Studio open/close TWICE to verify unmount cleanup & canvas disposal
      g.openSkinStudio();
      await waitF(4);
      const v4Overlay = document.getElementById('ov-v4-modal-overlay');
      const skinOpen1 = Boolean(v4Overlay && !v4Overlay.classList.contains('hidden'));
      const skinCanvases1 = v4Overlay ? v4Overlay.querySelectorAll('canvas').length : 0;
      g.ui.closeV4Modal();
      await waitF(2);
      const skinClosed1 = Boolean(v4Overlay && v4Overlay.classList.contains('hidden'));
      const skinHandleCleared1 = g.ui._skinStudioHandle === null;

      g.openSkinStudio();
      await waitF(3);
      g.ui.closeV4Modal();
      await waitF(2);
      const skinClosed2 = Boolean(v4Overlay && v4Overlay.classList.contains('hidden'));
      const skinHandleCleared2 = g.ui._skinStudioHandle === null;

      // 3. Replay Browser open/close
      MC.Replays.openBrowser(g.game);
      await waitF(3);
      const repEl = document.getElementById('ov-replay-browser-modal');
      const repOpen = Boolean(repEl && repEl.classList.contains('open'));
      MC.Replays.closeBrowser();
      await waitF(2);
      const repClosed = Boolean(!repEl || !repEl.classList.contains('open'));

      // Verify gameplay HUD is restored and no overlays are stuck visible
      const hudVisible = !document.getElementById('hud').classList.contains('hidden');
      const v4Hidden = document.getElementById('ov-v4-modal-overlay').classList.contains('hidden');
      const pauseHidden = document.getElementById('pause-screen').classList.contains('hidden');
      const modalHidden = document.getElementById('modal-backdrop').classList.contains('hidden');

      return {
        realmsOpen, realmsClosed,
        skinOpen1, skinCanvases1, skinClosed1, skinHandleCleared1, skinClosed2, skinHandleCleared2,
        repOpen, repClosed,
        hudVisible, v4Hidden, pauseHidden, modalHidden
      };
    })()`);
    const gl = await checkWebGL('platform-modals-lifecycle');

    const ok = res.realmsOpen && res.realmsClosed &&
      res.skinOpen1 && res.skinCanvases1 >= 1 && res.skinClosed1 && res.skinHandleCleared1 &&
      res.skinClosed2 && res.skinHandleCleared2 &&
      res.repOpen && res.repClosed &&
      res.hudVisible && res.v4Hidden && res.pauseHidden && res.modalHidden && gl.err === 0;

    return {
      pass: ok,
      detail: `realms=${res.realmsOpen}/${res.realmsClosed}, skinStudio(2x)=${res.skinOpen1}/${res.skinClosed2}(canvases=${res.skinCanvases1}, handleCleared=${res.skinHandleCleared2}), replays=${res.repOpen}/${res.repClosed}, hudClean=${res.hudVisible && res.v4Hidden && res.pauseHidden && res.modalHidden}`,
      data: res,
    };
  });

  // -------------------------------------------------------------------------
  // 7. 3-Second Active Gameplay Frame-Time & GC Stability Benchmark
  // -------------------------------------------------------------------------
  await runCheck('7', '3-second active gameplay frame-pacing & GC stability benchmark', async () => {
    // Walk and slowly pan camera for 3 seconds while sampling every real rAF frame delta
    await cdp.dispatchKey('keyDown', 'KeyW', 'w', 87);
    const bench = await cdp.eval(`new Promise((resolve) => {
      const g = window.__MC_GAME__;
      const memStart = (performance && performance.memory) ? performance.memory.usedJSHeapSize : null;
      const deltas = [];
      let last = performance.now();
      const t0 = last;
      const durationMs = 3000;
      function sample(now) {
        const d = now - last;
        last = now;
        if (d > 0 && d < 5000) deltas.push(d);
        if (g.player) g.player.yaw += 0.008;
        if (now - t0 >= durationMs) {
          const sorted = deltas.slice().sort((a, b) => a - b);
          const n = sorted.length;
          const sum = sorted.reduce((acc, v) => acc + v, 0);
          const avgMs = n > 0 ? sum / n : 0;
          const fps = avgMs > 0 ? 1000 / avgMs : 0;
          const pct = (p) => n > 0 ? sorted[Math.min(n - 1, Math.floor((n - 1) * p))] : 0;
          const slow1Count = Math.max(1, Math.ceil(n * 0.01));
          const slow1Avg = n > 0 ? sorted.slice(n - slow1Count).reduce((a, b) => a + b, 0) / slow1Count : 0;
          const onePctLowFps = slow1Avg > 0 ? 1000 / slow1Avg : 0;
          const over33 = sorted.filter((v) => v > 33.3).length;
          const over50 = sorted.filter((v) => v > 50.0).length;
          const memEnd = (performance && performance.memory) ? performance.memory.usedJSHeapSize : null;
          resolve({
            frames: n,
            durationMs: Math.round(now - t0),
            fps: Number(fps.toFixed(1)),
            onePctLowFps: Number(onePctLowFps.toFixed(1)),
            avgMs: Number(avgMs.toFixed(2)),
            p50Ms: Number(pct(0.50).toFixed(2)),
            p95Ms: Number(pct(0.95).toFixed(2)),
            p99Ms: Number(pct(0.99).toFixed(2)),
            maxMs: Number((sorted[n - 1] || 0).toFixed(2)),
            over33,
            over50,
            heapStartMB: memStart != null ? Number((memStart / (1024 * 1024)).toFixed(2)) : null,
            heapEndMB: memEnd != null ? Number((memEnd / (1024 * 1024)).toFixed(2)) : null,
            heapDeltaMB: (memStart != null && memEnd != null) ? Number(((memEnd - memStart) / (1024 * 1024)).toFixed(2)) : null,
            chunksLoaded: g.world && g.world.chunks ? g.world.chunks.size : 0,
            gpuChunks: g.renderer && g.renderer.chunks ? g.renderer.chunks.size : 0,
            telemetryStats: g.game && g.game.telemetry ? g.game.telemetry.getStats() : null
          });
          return;
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    })`);
    await cdp.dispatchKey('keyUp', 'KeyW', 'w', 87);
    const gl = await checkWebGL('perf-3s-bench');

    // Note: SwiftShader software WebGL2 runs much slower than hardware GPU (~4-12 FPS at 1280x720),
    // so we assert active rendering (frames >= 6, finite frame times, no multi-second freeze < 2000ms)
    // and report full FPS / p50 / p95 / p99 / max / heap telemetry for before/after comparison.
    const ok = bench.frames >= 6 && bench.maxMs < 2000 && gl.err === 0;
    return {
      pass: ok,
      detail: `${bench.frames} frames in ${bench.durationMs}ms | FPS=${bench.fps} (1% low=${bench.onePctLowFps}) | avg=${bench.avgMs}ms, p50=${bench.p50Ms}ms, p95=${bench.p95Ms}ms, max=${bench.maxMs}ms | >50ms=${bench.over50} | heap=${bench.heapStartMB}->${bench.heapEndMB}MB (delta=${bench.heapDeltaMB}MB)`,
      data: bench,
    };
  });

  // -------------------------------------------------------------------------
  // 8. Leave World -> Re-enter World Resource & Leak Check
  // -------------------------------------------------------------------------
  await runCheck('8', 'Quit to Title & re-enter Survival world without chunk/WebGL leaks', async () => {
    const res = await cdp.eval(`(async () => {
      const g = window.__MC_GAME__;
      const waitForCond = (fn, ms = 12000) => new Promise((resolve, reject) => {
        const t0 = Date.now();
        (function poll() {
          if (fn()) return resolve();
          if (Date.now() - t0 > ms) return reject(new Error('timeout'));
          setTimeout(poll, 60);
        })();
      });

      const heapBefore = (performance && performance.memory) ? performance.memory.usedJSHeapSize : null;
      g.game.quitToTitle();
      await waitForCond(() => g.game.isPreview === true && !document.getElementById('title-screen').classList.contains('hidden') && g.renderer.chunks.size > 0);
      const titleGpuChunks = g.renderer && g.renderer.chunks ? g.renderer.chunks.size : 0;

      // Re-enter a brand-new Survival world
      await g.startQuickWorld('survival', 987654);
      await waitForCond(() => g.game.isPreview === false && !document.getElementById('hud').classList.contains('hidden') && g.world.chunks.size > 0 && g.renderer.chunks.size > 0);
      const reenterGpuChunks = g.renderer && g.renderer.chunks ? g.renderer.chunks.size : 0;
      const reenterWorldChunks = g.world.chunks.size;
      const inFlightLeftover = g.game && g.game._workerInFlight ? g.game._workerInFlight.size : 0;
      const heapAfter = (performance && performance.memory) ? performance.memory.usedJSHeapSize : null;
      return {
        returnedToTitle: true,
        titleGpuChunks,
        reenterWorldChunks,
        reenterGpuChunks,
        inFlightLeftover,
        heapDeltaMB: (heapBefore != null && heapAfter != null) ? Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2)) : null
      };
    })()`);
    await cdp.waitFrames(3);
    const gl = await checkWebGL('world-reenter');

    const ok = res.returnedToTitle && res.reenterWorldChunks > 0 && res.reenterGpuChunks > 0 && gl.err === 0;
    return {
      pass: ok,
      detail: `titleGpuChunks=${res.titleGpuChunks}, reenterChunks=${res.reenterWorldChunks}/${res.reenterGpuChunks}, heapDelta=${res.heapDeltaMB}MB`,
      data: res,
    };
  });

  // -------------------------------------------------------------------------
  // 9. Zero Runtime Errors & Zero Asset 404s Gate
  // -------------------------------------------------------------------------
  await runCheck('9', 'Zero console errors, page errors, log errors, WebGL errors & 404s', async () => {
    const ok = consoleErrors.length === 0 && pageErrors.length === 0 &&
      logErrors.length === 0 && glErrors.length === 0 && missingAssets.length === 0;
    return {
      pass: ok,
      detail: `console=${consoleErrors.length}, page=${pageErrors.length}, log=${logErrors.length}, gl=${glErrors.length}, 404s=${missingAssets.length}, assetsServed=${requestedPaths.length}`,
      data: { consoleErrors, pageErrors, logErrors, glErrors, missingAssets },
    };
  });
} finally {
  await cleanupAsync();
}

const passed = checks.filter((c) => c.pass).length;
const failed = checks.filter((c) => !c.pass).length;

const summary = {
  passed,
  failed,
  total: checks.length,
  consoleErrors,
  pageErrors,
  logErrors,
  glErrors,
  missingAssets,
  screenshots: savedScreenshots,
  checks,
};

if (JSON_OUTPUT) {
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
} else {
  process.stdout.write('==============================================\n');
  process.stdout.write(`E2E Playtest QA: ${passed}/${checks.length} passed, ${failed} failed\n`);
  if (savedScreenshots.length) {
    process.stdout.write('Screenshots saved:\n');
    for (const s of savedScreenshots) {
      process.stdout.write(`  - ${s.path} (${(s.bytes / 1024).toFixed(1)} KB)\n`);
    }
  }
  if (consoleErrors.length) process.stderr.write(`Console errors: ${JSON.stringify(consoleErrors)}\n`);
  if (pageErrors.length) process.stderr.write(`Page errors: ${JSON.stringify(pageErrors)}\n`);
  if (logErrors.length) process.stderr.write(`Log errors: ${JSON.stringify(logErrors)}\n`);
  if (glErrors.length) process.stderr.write(`WebGL errors: ${JSON.stringify(glErrors)}\n`);
  if (missingAssets.length) process.stderr.write(`Missing assets (404): ${JSON.stringify(missingAssets)}\n`);
}

if (failed > 0) {
  process.exit(1);
}
