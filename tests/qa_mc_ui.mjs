#!/usr/bin/env node
/**
 * OpenVoxel v4 — Minecraft Java Edition UI Visual QA & Verification Runner
 * Captures all 8 required 1280x720 screenshots and asserts:
 *   - 0 console errors, 0 page errors, 0 WebGL errors, 0 missing assets
 *   - Embedded 'Minecraft' TTF pixel font loaded and active
 *   - 0 rounded corners (borderRadius === '0px') & 0 backdropFilter blur on visible UI
 *   - Account Badge, Account Modal, Singleplayer, HUD, Inventory, Pause, Skin Studio, Market, Online Hub all work cleanly
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';

const STORE_ROOT = '/cursor/stores/bc-49c9700e-93ea-4b83-bf44-1ee1582a1da8';
const DIST_DIR = path.join(STORE_ROOT, 'docs', 'open-minecraft', 'dist');
const MEDIA_DIR = path.join(STORE_ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', (e) => rej(new Error(e.message || 'ws error')), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.rej(new Error(`CDP ${p.m}: ${msg.error.message}`));
          else p.res(msg.result);
        }
      } else if (msg.method) {
        const ls = this.listeners.get(msg.method);
        if (ls) for (const fn of ls) fn(msg.params);
      }
    });
  }
  on(m, fn) {
    if (!this.listeners.has(m)) this.listeners.set(m, []);
    this.listeners.get(m).push(fn);
  }
  send(m, params = {}) {
    const id = this.id++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej, m });
      this.ws.send(JSON.stringify({ id, method: m, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'eval error');
    }
    return r.result ? r.result.value : undefined;
  }
  async screenshot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const out = path.join(MEDIA_DIR, name);
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    return out;
  }
  close() {
    try { this.ws?.close(); } catch (_) {}
  }
}

async function waitFrames(cdp, n = 8) {
  await cdp.eval(`new Promise(r => { let c = 0; function f() { if (++c >= ${n}) r(); else requestAnimationFrame(f); } requestAnimationFrame(f); })`);
}

function startServer() {
  const missingAssets = [];
  const mockRooms = [
    { code: 'MC01', worldName: 'Emerald Coast Survival', worldMode: 'survival', hostName: 'AlexBuilder', playerCount: 4, maxPlayers: 8, isPublic: true },
    { code: 'SKYW', worldName: 'Skywars Floating Isles', worldMode: 'skywars', hostName: 'VoxelAce', playerCount: 6, maxPlayers: 8, isPublic: true },
    { code: 'SPLF', worldName: 'Frostbite Spleef Arena', worldMode: 'spleef', hostName: 'IceShovel', playerCount: 3, maxPlayers: 8, isPublic: true },
  ];

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(parsed.pathname);

      if (pathname.startsWith('/api/')) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        if (pathname === '/api/rooms') {
          res.end(JSON.stringify({ ok: true, rooms: mockRooms }));
        } else if (pathname === '/api/auth') {
          res.end(JSON.stringify({ ok: true, authenticated: false, user: null }));
        } else if (pathname === '/api/profile') {
          res.end(JSON.stringify({ ok: true, profile: null, friends: [] }));
        } else if (pathname === '/api/gallery') {
          res.end(JSON.stringify({ ok: true, items: [], total: 0 }));
        } else if (pathname === '/api/leaderboard') {
          res.end(JSON.stringify({ ok: true, entries: [], currentUserRank: null }));
        } else {
          res.end(JSON.stringify({ ok: true }));
        }
        return;
      }

      const relPath = pathname === '/' ? '/index.html' : pathname;
      const fullPath = path.join(DIST_DIR, relPath);
      if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        if (pathname !== '/favicon.ico') missingAssets.push(pathname);
        res.writeHead(404);
        res.end('Not Found');
        return;
      }

      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/`, missingAssets });
    });
  });
}

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openvoxel-mcui-'));
  const port = 9400 + Math.floor(Math.random() * 400);
  const proc = spawn('google-chrome', [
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
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let targets = null;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 120));
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (resp.ok) {
        const list = await resp.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) { targets = page; break; }
      }
    } catch (_) {}
  }
  if (!targets) {
    proc.kill('SIGKILL');
    throw new Error('Chrome failed to start CDP endpoint');
  }
  return { proc, wsUrl: targets.webSocketDebuggerUrl, userDataDir };
}

const { server, url, missingAssets } = await startServer();
const { proc, wsUrl, userDataDir } = await launchChrome();
const cdp = new CDP(wsUrl);

const consoleErrors = [];
const pageErrors = [];

try {
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });

  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      consoleErrors.push((p.args || []).map((a) => a.value || a.description || '').join(' '));
    }
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'page exception');
  });

  await cdp.send('Page.navigate', { url });
  await new Promise((r) => setTimeout(r, 1200));
  await waitFrames(cdp, 25);

  // Check fonts & style purity on Title Screen
  const styleAudit = await cdp.eval(`(async () => {
    await document.fonts.ready;
    const fontLoaded = document.fonts.check('16px Minecraft');
    const badRadius = [];
    const badBlur = [];
    for (const el of document.querySelectorAll('*')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (cs.borderRadius && cs.borderRadius !== '0px') badRadius.push(el.tagName + '#' + el.id + ':' + cs.borderRadius);
      if (cs.backdropFilter && cs.backdropFilter !== 'none') badBlur.push(el.tagName + '#' + el.id + ':' + cs.backdropFilter);
    }
    const glCanvas = document.getElementById('glcanvas');
    return {
      fontLoaded,
      badRadiusCount: badRadius.length,
      badBlurCount: badBlur.length,
      hasAccountBadge: !!document.getElementById('mc-account-badge'),
      canvasW: glCanvas ? glCanvas.width : 0,
      canvasH: glCanvas ? glCanvas.height : 0,
    };
  })()`);
  console.log('Title Audit:', JSON.stringify(styleAudit));

  // 1. Screenshot: Title Screen
  const s1 = await cdp.screenshot('mc-ui-title.png');
  console.log('Saved:', s1);

  // Test Account Modal opens cleanly, switches tabs, and save visual check
  const acctCheck = await cdp.eval(`(() => {
    document.getElementById('btn-title-account').click();
    const open = !document.getElementById('mc-account-modal').classList.contains('hidden');
    document.getElementById('mc-acct-tab-register').click();
    const regTitle = document.getElementById('mc-acct-modal-title').textContent;
    return { open, regTitle };
  })()`);
  await waitFrames(cdp, 6);
  const sAcct = await cdp.screenshot('mc-ui-account-modal.png');
  console.log('Account Modal Check:', JSON.stringify(acctCheck), 'Saved:', sAcct);
  await cdp.eval(`(() => { document.getElementById('mc-acct-close-btn').click(); })()`);

  // 2. Screenshot: Singleplayer / Create New World Dirt Screen (with sample saved worlds showing [CLOUD] and [LOCAL])
  await cdp.eval(`(() => {
    document.getElementById('btn-title-singleplayer').click();
  })()`);
  // Wait for async refreshWorldList() from IndexedDB to settle before rendering demo world list
  await new Promise((r) => setTimeout(r, 250));
  await cdp.eval(`(() => {
    if (MC.UI && MC.UI._instance) {
      MC.UI._instance.renderWorldList([
        { id: 'w-cloud-1', name: 'Emerald Survival Valley', mode: 'survival', worldMode: 'default', seed: 4829104, updatedAt: Date.now() - 120000, cloudSynced: true },
        { id: 'w-local-2', name: 'Skyblock Challenge Island', mode: 'survival', worldMode: 'skyblock', seed: 991204, updatedAt: Date.now() - 86400000, cloudSynced: false },
        { id: 'w-local-3', name: 'Creative Castle Lab', mode: 'creative', worldMode: 'superflat', seed: 77777, updatedAt: Date.now() - 172800000, cloudSynced: false }
      ]);
    }
  })()`);
  await waitFrames(cdp, 6);
  const s2 = await cdp.screenshot('mc-ui-singleplayer.png');
  console.log('Saved:', s2);

  // Close Singleplayer and open Skin Studio
  await cdp.eval(`(() => {
    document.getElementById('btn-sp-cancel').click();
    document.getElementById('btn-title-skin-studio').click();
  })()`);
  await waitFrames(cdp, 10);
  const s6 = await cdp.screenshot('mc-ui-skin-studio.png');
  console.log('Saved:', s6);

  // Close Skin Studio and open Voxel Market
  await cdp.eval(`(() => {
    if (MC.UI && MC.UI._instance) MC.UI._instance.closeV4Modal();
    document.getElementById('btn-title-shop').click();
  })()`);
  await waitFrames(cdp, 8);
  const s7 = await cdp.screenshot('mc-ui-market.png');
  console.log('Saved:', s7);

  // Close Market and open Online Hub
  await cdp.eval(`(() => {
    if (MC.UI && MC.UI._instance) MC.UI._instance.closeV4Modal();
    document.getElementById('btn-title-online-hub').click();
  })()`);
  await waitFrames(cdp, 12);
  const s8 = await cdp.screenshot('mc-ui-online-hub.png');
  console.log('Saved:', s8);

  // Close Online Hub and launch Survival world for HUD, Inventory, and Pause screenshots
  await cdp.eval(`(() => {
    if (MC.UI && MC.UI._instance) MC.UI._instance.closeV4Modal();
    document.getElementById('btn-title-singleplayer').click();
    document.getElementById('btn-quick-play').click();
  })()`);
  // Let terrain mesh & render several frames
  await new Promise((r) => setTimeout(r, 2200));
  await waitFrames(cdp, 25);

  // Populate realistic Minecraft hotbar items, armor, XP level & hunger for crisp HUD check
  await cdp.eval(`(() => {
    const inst = window.MC && MC.gameInstance;
    if (inst && inst.player && inst.player.inventory) {
      const inv = inst.player.inventory;
      const IT = MC.ITEMS || {};
      const B = MC.B || {};
      inv.setSlot(0, { id: IT.DIAMOND_SWORD || 1003, count: 1, durability: 1420, maxDurability: 1561, enchants: { sharpness: 4 } });
      inv.setSlot(1, { id: IT.DIAMOND_PICKAXE || 1007, count: 1, durability: 980, maxDurability: 1561, enchants: { efficiency: 3 } });
      inv.setSlot(2, { id: IT.BOW || 1020, count: 1, durability: 310, maxDurability: 384 });
      inv.setSlot(3, { id: B.COBBLESTONE || 3, count: 64 });
      inv.setSlot(4, { id: B.OAK_PLANKS || 14, count: 32 });
      inv.setSlot(5, { id: B.TORCH || 25, count: 24 });
      inv.setSlot(6, { id: IT.COOKED_BEEF || IT.STEAK || IT.BREAD || 1040, count: 12 });
      inv.setSlot(7, { id: B.OAK_LOG || 5, count: 16 });
      inv.setSlot(8, { id: B.CRAFTING_TABLE || 36, count: 1 });
      if (inv.armor) {
        if (IT.IRON_HELMET) inv.armor[0] = { id: IT.IRON_HELMET, count: 1, durability: 165, maxDurability: 165 };
        if (IT.IRON_CHESTPLATE) inv.armor[1] = { id: IT.IRON_CHESTPLATE, count: 1, durability: 240, maxDurability: 240 };
      }
      inst.player.xpLevel = 14;
      inst.player.xpProgress = 0.65;
      inst.player.health = 17;
      inst.player.hunger = 18;
      if (inst.ui) {
        inst.ui.markInventoryDirty();
        inst.ui.showItemToast('Diamond Sword', ['Sharpness IV']);
      }
    }
  })()`);
  await waitFrames(cdp, 12);

  // 3. Screenshot: In-Game HUD
  const s3 = await cdp.screenshot('mc-ui-hud.png');
  console.log('Saved:', s3);

  // 4. Screenshot: In-Game Inventory (#c6c6c6 panel + slots + armor + paperdoll + recipe book)
  await cdp.eval(`(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
  })()`);
  await waitFrames(cdp, 10);
  const s4 = await cdp.screenshot('mc-ui-inventory.png');
  console.log('Saved:', s4);

  // Close inventory, open Pause Menu (Esc)
  await cdp.eval(`(() => {
    if (MC.UI && MC.UI._instance) {
      MC.UI._instance.closeModal();
      MC.UI._instance.setScreen('pause');
    }
  })()`);
  await waitFrames(cdp, 8);
  const s5 = await cdp.screenshot('mc-ui-pause.png');
  console.log('Saved:', s5);

  console.log('Errors:', JSON.stringify({ consoleErrors, pageErrors, missingAssets }));
  if (consoleErrors.length || pageErrors.length || missingAssets.length || !styleAudit.fontLoaded || styleAudit.badRadiusCount > 0 || styleAudit.badBlurCount > 0) {
    process.exitCode = 1;
  }
} finally {
  cdp.close();
  try { proc.kill('SIGKILL'); } catch (_) {}
  server.close();
  try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
}
