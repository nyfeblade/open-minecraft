#!/usr/bin/env node
/**
 * OpenVoxel v4 — Real Headless Chrome WebGL2 End-to-End & Visual QA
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

async function waitFrames(cdp, n = 6) {
  await cdp.eval(`new Promise(r => { let c = 0; function f() { if (++c >= ${n}) r(); else requestAnimationFrame(f); } requestAnimationFrame(f); })`);
}

function startServer() {
  const assetRequests = [];
  const missingAssets = [];

  const mockRooms = [
    { code: 'V4PL', worldName: 'Emerald Coast Survival', worldMode: 'survival', hostName: 'AlexBuilder', playerCount: 4, maxPlayers: 16, isPublic: true },
    { code: 'SKYW', worldName: 'Skywars Floating Isles', worldMode: 'skywars', hostName: 'VoxelAce', playerCount: 6, maxPlayers: 12, isPublic: true },
    { code: 'SPLF', worldName: 'Frostbite Spleef Arena', worldMode: 'spleef', hostName: 'IceShovel', playerCount: 3, maxPlayers: 10, isPublic: true },
  ];

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(parsed.pathname);

      // Clean local mock responses for Spacefast API endpoints during QA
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

      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(DIST_DIR, relPath);
      if (!fullPath.startsWith(DIST_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        if (relPath !== 'favicon.ico') missingAssets.push(pathname);
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }

      assetRequests.push(pathname);
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/`, assetRequests, missingAssets });
    });
  });
}

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openvoxel-v4-'));
  const port = 9300 + Math.floor(Math.random() * 400);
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

const { server, url, assetRequests, missingAssets } = await startServer();
const { proc, wsUrl, userDataDir } = await launchChrome();
const cdp = new CDP(wsUrl);

const consoleErrors = [];
const pageErrors = [];
const logErrors = [];
const glErrors = [];

try {
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      const txt = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      consoleErrors.push(txt);
    }
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
  });
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry && p.entry.level === 'error') {
      logErrors.push(`${p.entry.source}: ${p.entry.text} (${p.entry.url || ''})`);
    }
  });

  await cdp.send('Page.navigate', { url });
  await new Promise((res) => {
    const t = setTimeout(res, 8000);
    cdp.on('Page.loadEventFired', () => { clearTimeout(t); res(); });
  });
  await waitFrames(cdp, 15);

  const checkGL = async (stage) => {
    const err = await cdp.eval(`(() => {
      const g = window.__MC_GAME__;
      const gl = g && g.renderer && g.renderer.gl;
      if (!gl) return -1;
      return gl.getError();
    })()`);
    if (err !== 0) glErrors.push({ stage, err });
    return err;
  };

  // =========================================================================
  // 1. Title Screen & World Mode Pills Screenshot
  // =========================================================================
  const titleCheck = await cdp.eval(`(() => {
    const modes = Array.from(document.querySelectorAll('.ov-mode-pill')).map(el => el.dataset.worldMode);
    const hubBtn = !!document.getElementById('btn-title-online-hub');
    const skinBtn = !!document.getElementById('btn-title-skin-studio');
    const shopBtn = !!document.getElementById('btn-title-shop');
    const vcBadge = document.querySelector('#btn-title-shop .js-vc-badge')?.textContent || '';
    const workerAvail = !!(window.MC && MC.MeshWorker && MC.MeshWorker.isAvailable());
    return { modes, hubBtn, skinBtn, shopBtn, vcBadge, workerAvail };
  })()`);
  await checkGL('title-screen');
  await cdp.screenshot('v4-title-modes.png');

  // =========================================================================
  // 2. Skin Studio Modal Screenshot
  // =========================================================================
  await cdp.eval(`window.__MC_GAME__.openSkinStudio()`);
  await waitFrames(cdp, 14);
  const skinCheck = await cdp.eval(`(() => {
    const overlay = document.getElementById('ov-v4-modal-overlay');
    const visible = overlay && !overlay.classList.contains('hidden');
    const canvases = overlay ? overlay.querySelectorAll('canvas').length : 0;
    const presetCount = window.MC && MC.SkinStudio && typeof MC.SkinStudio.getBuiltInSkins === 'function'
      ? MC.SkinStudio.getBuiltInSkins().length : 0;
    return { visible, canvases, presetCount };
  })()`);
  await checkGL('skin-studio');
  await cdp.screenshot('v4-skin-studio.png');
  await cdp.eval(`window.__MC_GAME__.ui.closeV4Modal()`);
  await waitFrames(cdp, 5);

  // =========================================================================
  // 3. Voxel Market Modal Screenshot
  // =========================================================================
  await cdp.eval(`window.__MC_GAME__.openShop('featured')`);
  await waitFrames(cdp, 12);
  const shopCheck = await cdp.eval(`(() => {
    const overlay = document.getElementById('ov-v4-modal-overlay');
    const visible = overlay && !overlay.classList.contains('hidden');
    const txt = overlay ? overlay.innerText : '';
    return {
      visible,
      hasVC: txt.includes('VC'),
      hasDailyDeal: /Daily|Deal|50%/i.test(txt),
      hasFreeFaucet: /1,000|1000|Free/i.test(txt),
      balance: window.MC && MC.Shop ? MC.Shop.getBalance() : -1
    };
  })()`);
  await checkGL('voxel-market');
  await cdp.screenshot('v4-voxel-market.png');
  await cdp.eval(`window.__MC_GAME__.ui.closeV4Modal()`);
  await waitFrames(cdp, 5);

  // =========================================================================
  // 4. Online Hub Modal Screenshot
  // =========================================================================
  await cdp.eval(`window.__MC_GAME__.openOnlineHub('play')`);
  await new Promise((r) => setTimeout(r, 350));
  await waitFrames(cdp, 10);
  const hubCheck = await cdp.eval(`(() => {
    const shell = document.querySelector('.ov-hub-shell');
    const txt = shell ? shell.innerText : '';
    const tabs = Array.from(document.querySelectorAll('.ov-hub-tab')).map(t => t.textContent.trim());
    return {
      visible: !!shell,
      tabs,
      hasPublicLobbies: txt.includes('Public Lobbies'),
      hasQuickMatch: txt.includes('Quick Match'),
      hasMiniGames: /Spleef|Build Battle|Skywars/i.test(txt)
    };
  })()`);
  await checkGL('online-hub');
  await cdp.screenshot('v4-online-hub.png');
  await cdp.eval(`window.__MC_GAME__.ui.closeV4Modal()`);
  await waitFrames(cdp, 5);

  // =========================================================================
  // 5. Overworld High Preset + Reflective Water + Handheld Torch Screenshot
  //    + Verify MeshWorker active, MP3 SFX preload, Blueprints B panel
  // =========================================================================
  await cdp.eval(`(async () => {
    const g = window.__MC_GAME__;
    await g.startQuickWorld('creative', 424242);
    g.applyGraphicsPreset('high');
    g.applySettings({ renderDist: 6 });
    g.setDayTime(0.24);
    g.setWeather('clear');
    // Trigger audio unlock & MP3 preload explicitly
    if (g.audio) {
      if (typeof g.audio.unlock === 'function') g.audio.unlock();
      if (typeof g.audio.preloadSfx === 'function') g.audio.preloadSfx();
      if (typeof g.audio.playStep === 'function') g.audio.playStep('grass');
      if (typeof g.audio.playBlockBreak === 'function') g.audio.playBlockBreak('stone');
    }
  })()`);
  await new Promise((r) => setTimeout(r, 700));
  await waitFrames(cdp, 24);

  // Find a lush green scenic water coastline in Overworld!
  const waterView = await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const wg = g.world.worldGen || new MC.WorldGen(g.world.seed);
    const lushBiomes = new Set([MC.BIOMES.PLAINS, MC.BIOMES.FOREST, MC.BIOMES.BIRCH_FOREST, MC.BIOMES.HILLS, MC.BIOMES.CHERRY_GROVE, MC.BIOMES.TAIGA]);
    const sea = (MC.CONST && MC.CONST.SEA_LEVEL) || 44;
    let spot = null;
    for (let z = -1200; z <= 1200 && !spot; z += 16) {
      for (let x = -1200; x <= 1200 && !spot; x += 16) {
        const c1 = wg.sampleColumn(x, z);
        if (!lushBiomes.has(c1.biome) || c1.height < sea + 3 || c1.height > sea + 12) continue;
        // Require a wide open bay/ocean directly ahead (-Z, below sea level) AND green shoreline on the right
        const c2 = wg.sampleColumn(x, z - 14);
        const c3 = wg.sampleColumn(x, z - 28);
        const c4 = wg.sampleColumn(x - 14, z - 20);
        const c5 = wg.sampleColumn(x + 14, z - 24);
        const c6 = wg.sampleColumn(x + 22, z - 10);
        if (c2.height <= sea - 2 && c3.height <= sea - 3 && c4.height <= sea - 2 && c5.height <= sea - 2 && c6.height >= sea + 2) {
          spot = { x, z, y: c1.height, biome: MC.BIOME_NAMES[c1.biome] };
        }
      }
    }
    if (!spot) {
      for (let z = -1200; z <= 1200 && !spot; z += 16) {
        for (let x = -1200; x <= 1200 && !spot; x += 16) {
          const c1 = wg.sampleColumn(x, z);
          const c2 = wg.sampleColumn(x, z - 20);
          if (c1.height >= sea + 3 && c1.height <= sea + 14 && c2.height <= sea - 2) {
            spot = { x, z, y: c1.height, biome: MC.BIOME_NAMES[c1.biome] };
          }
        }
      }
    }
    if (spot) {
      g.world.updateAround(spot.x + 0.5, spot.z + 0.5, 6, 800, g.game._onMeshReady, g.game._onChunkUnload);
      // Elevate cleanly above any tree canopies around the camera so view is 100% unobstructed
      let clearY = spot.y + 4.5;
      for (let dz = -4; dz <= 1; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          for (let y = 110; y >= spot.y; y--) {
            if (g.world.getBlock(spot.x + dx, y, spot.z + dz) !== MC.BLOCKS.AIR) {
              if (y + 2.5 > clearY) clearY = y + 2.5;
              break;
            }
          }
        }
      }
      g.player.x = spot.x + 0.5;
      g.player.y = clearY;
      g.player.z = spot.z + 0.5;
      g.player.flying = true;
      g.player.vx = g.player.vy = g.player.vz = 0;
      g.player.yaw = 0;
      g.player.pitch = -0.24;
      // Put a Torch in the player's held hotbar slot for dynamic light + crisp first-person hand
      const slot = g.player.inventory.selected || 0;
      g.player.inventory.slots[slot] = { id: MC.BLOCKS.TORCH, count: 64 };
      g.world.updateAround(g.player.x, g.player.z, 6, 800, g.game._onMeshReady, g.game._onChunkUnload);
    }
    return spot;
  })()`);
  await new Promise((r) => setTimeout(r, 1400));
  await waitFrames(cdp, 36);
  await checkGL('overworld-water-shaders');
  await cdp.screenshot('v4-overworld-water-shaders.png');

  // Verify MeshWorker stats + Audio MP3 preloads + Blueprints (B) panel open/rotate/paste/undo
  const runtimeChecks = await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const workerAvailable = !!(MC.MeshWorker && MC.MeshWorker.isAvailable());
    const workerStats = (MC.MeshWorker && MC.MeshWorker.getStats) ? MC.MeshWorker.getStats() : null;

    // Test Blueprints panel open, select, rotate, paste, undo
    g.openBlueprintsPanel();
    const bpOverlay = document.getElementById('ov-v4-modal-overlay');
    const bpPanelVisible = !!(bpOverlay && !bpOverlay.classList.contains('hidden'));
    const builtins = MC.Blueprints.getBuiltins();
    const bp = builtins[0];
    const rotated = MC.Blueprints.rotate(bp, 1);
    const px = Math.floor(g.player.x) + 12;
    const py = 96;
    const pz = Math.floor(g.player.z) + 12;
    const pasteRes = MC.Blueprints.paste(g.world, rotated, px, py, pz);
    const undoRes = MC.Blueprints.undo(g.world, pasteRes.undoSnapshot);
    g.ui.closeV4Modal();

    return {
      workerAvailable,
      workerStats,
      graphicsPreset: g.renderer ? g.renderer._graphicsPreset : null,
      bpPanelVisible,
      bpBuiltinsCount: builtins.length,
      bpRotateOk: !!(rotated && Array.isArray(rotated.previewBlocks) && rotated.previewBlocks.length > 0),
      bpPasteCount: pasteRes && pasteRes.undoSnapshot ? pasteRes.undoSnapshot.entries.length : 0,
      bpUndoRestored: undoRes && typeof undoRes.restored === 'number' ? undoRes.restored : (undoRes ? 1 : 0),
    };
  })()`);

  // =========================================================================
  // 6. Village & Warden Showcase Screenshot
  //    Villagers (multiple professions) + Warden + Deep Dark Sculk + Amethyst + Redstone
  // =========================================================================
  await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const B = MC.BLOCKS;
    g.setDayTime(0.26); // bright clear daylight for clean mesh inspection
    g.setWeather('clear');
    g.entities.mobs.length = 0;

    const bx = Math.floor(g.player.x);
    const bz = Math.floor(g.player.z);
    const py = 104;

    // Build a clean showcase plaza in mid-air so zero trees/hills clip in
    for (let dx = -10; dx <= 10; dx++) {
      for (let dz = -14; dz <= 4; dz++) {
        // Left half: Village cobblestone / oak plaza; Right half: Deep Dark deepslate + sculk
        const floorBlock = dx < 1
          ? ((dx + dz) % 2 === 0 ? B.COBBLESTONE : B.STONE_BRICKS)
          : ((dx + dz) % 3 === 0 ? B.SCULK : B.DEEPSLATE);
        g.world.setBlock(bx + dx, py - 1, bz + dz, floorBlock);
        for (let dy = 0; dy <= 8; dy++) {
          g.world.setBlock(bx + dx, py + dy, bz + dz, B.AIR);
        }
      }
    }

    // Left village backdrop: cute oak & cobblestone stall with lanterns & bells/torches
    for (let dx = -7; dx <= -1; dx++) {
      g.world.setBlock(bx + dx, py, bz - 10, B.OAK_PLANKS);
      g.world.setBlock(bx + dx, py + 1, bz - 10, dx % 2 === 0 ? B.COBBLESTONE : B.OAK_PLANKS);
      g.world.setBlock(bx + dx, py + 2, bz - 10, B.OAK_LOG);
      g.world.setBlock(bx + dx, py + 3, bz - 10, B.OAK_SLAB);
    }
    g.world.setBlock(bx - 7, py + 1, bz - 8, B.OAK_LOG);
    g.world.setBlock(bx - 7, py + 2, bz - 8, B.LANTERN);
    g.world.setBlock(bx - 1, py + 1, bz - 8, B.OAK_LOG);
    g.world.setBlock(bx - 1, py + 2, bz - 8, B.LANTERN);
    g.world.setBlock(bx - 4, py, bz - 8, B.CRAFTING_TABLE);
    g.world.setBlock(bx - 3, py, bz - 8, B.BOOKSHELF);

    // Center redstone + amethyst crystal showcase
    g.world.setBlock(bx, py, bz - 9, B.AMETHYST_BLOCK);
    g.world.setBlock(bx, py + 1, bz - 9, B.AMETHYST_BLOCK);
    g.world.setBlock(bx, py + 2, bz - 9, B.AMETHYST_CLUSTER);
    g.world.setBlock(bx + 1, py, bz - 9, B.AMETHYST_BLOCK);
    g.world.setBlock(bx + 1, py + 1, bz - 9, B.AMETHYST_CLUSTER);

    g.world.setBlock(bx - 2, py, bz - 4, B.REDSTONE_TORCH);
    g.world.setBlock(bx - 1, py, bz - 4, B.REDSTONE_WIRE);
    g.world.setBlock(bx, py, bz - 4, B.REPEATER, 3 | 16);
    g.world.setBlock(bx + 1, py, bz - 4, B.REDSTONE_LAMP_LIT);

    // Right Deep Dark Ancient City arch + Sculk blocks
    for (let dy = 0; dy <= 4; dy++) {
      g.world.setBlock(bx + 2, py + dy, bz - 10, B.REINFORCED_DEEPSLATE);
      g.world.setBlock(bx + 7, py + dy, bz - 10, B.REINFORCED_DEEPSLATE);
    }
    for (let dx = 2; dx <= 7; dx++) {
      g.world.setBlock(bx + dx, py + 4, bz - 10, B.REINFORCED_DEEPSLATE);
    }
    g.world.setBlock(bx + 3, py, bz - 8, B.SCULK_CATALYST);
    g.world.setBlock(bx + 4, py, bz - 8, B.SCULK_SHRIEKER);
    g.world.setBlock(bx + 5, py, bz - 8, B.SCULK_SENSOR);
    g.world.setBlock(bx + 6, py, bz - 8, B.SCULK);
    g.world.setBlock(bx + 6, py + 1, bz - 8, B.SCULK_CATALYST);
    g.world.setBlock(bx + 3, py, bz - 5, B.SCULK_SENSOR);
    g.world.setBlock(bx + 5, py, bz - 5, B.SCULK_SHRIEKER);

    // Spawn 4 distinct Villager professions on the left plaza
    const profs = ['farmer', 'librarian', 'blacksmith', 'cleric'];
    for (let i = 0; i < profs.length; i++) {
      const v = g.entities.spawnMob('villager', bx - 5.2 + i * 1.45, py + 0.05, bz - 6.2 + (i % 2) * 0.6, {
        profession: profs[i]
      });
      if (v) { v.yaw = 0.25; v.vx = 0; v.vz = 0; v.aiTimer = 99; }
    }

    // Spawn Warden on the right Deep Dark plaza facing player cleanly
    const warden = g.entities.spawnMob('warden', bx + 4.3, py + 0.05, bz - 6.6, { anger: 60, roarTimer: 99 });
    if (warden) { warden.yaw = -0.35; warden.vx = 0; warden.vz = 0; warden.aiTimer = 99; warden.darknessPulseTimer = 999; }

    // Position player camera framing both Villagers + Redstone/Amethyst + Deep Dark + Warden
    g.player.x = bx + 0.3;
    g.player.y = py + 2.8;
    g.player.z = bz + 1.4;
    g.player.flying = true;
    g.player.vx = g.player.vy = g.player.vz = 0;
    g.player.yaw = 0;
    g.player.pitch = -0.22;
    // Empty hand so nothing obscures the showcase
    const slot = g.player.inventory.selected || 0;
    g.player.inventory.slots[slot] = null;

    // Pass _onMeshReady & _onChunkUnload so newly built plaza chunks immediately upload to WebGL!
    g.world.updateAround(g.player.x, g.player.z, 4, 800, g.game._onMeshReady, g.game._onChunkUnload);
  })()`);
  await new Promise((r) => setTimeout(r, 500));
  // Clear Warden darkness overlay right before capture so daylight showcase meshes/UVs are crystal-clear
  await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    if (g.entities) {
      g.entities.playerDarknessTarget = 0;
      g.entities.playerDarknessTimer = 0;
    }
    if (g.player) {
      if (typeof g.player.clearEffects === 'function') g.player.clearEffects();
      g.player.darknessStrength = 0;
      g.player.darknessTarget = 0;
      g.player.darknessTimer = 0;
    }
    if (g.renderer && typeof g.renderer.setDarknessStrength === 'function') {
      g.renderer.setDarknessStrength(0);
    }
    // Re-pose mobs cleanly facing the viewer for crisp inspection
    for (const m of g.entities.mobs) {
      m.vx = 0; m.vz = 0;
      if (m.type === 'warden') { m.yaw = -0.35; m.darknessPulseTimer = 999; }
      else if (m.type === 'villager') m.yaw = 0.25;
    }
  })()`);
  await waitFrames(cdp, 6);
  await checkGL('village-warden-showcase');
  await cdp.screenshot('v4-village-warden-showcase.png');

  // =========================================================================
  // 7. Verify Skyblock Mode Loads with Starter Chest at (0, 65, 3)
  // =========================================================================
  const skyblockCheck = await cdp.eval(`(async () => {
    const g = window.__MC_GAME__;
    await g.game.startQuickWorld('survival', 424242, 'skyblock');
    g.world.updateAround(0, 0, 2, 200);
    const chestBlock = g.world.getBlock(0, 65, 3);
    const isChest = chestBlock === MC.BLOCKS.CHEST;
    const chestData = typeof g.world.getBlockEntity === 'function' ? g.world.getBlockEntity(0, 65, 3) : null;
    const chestItems = chestData && Array.isArray(chestData.slots)
      ? chestData.slots.filter(Boolean).map(s => ({ id: s.id, count: s.count }))
      : [];
    const voidCheck = g.world.getBlock(32, 64, 32) === MC.BLOCKS.AIR;
    return {
      worldMode: g.world.worldMode,
      chestBlock,
      isChest,
      chestItemsCount: chestItems.length,
      chestItems,
      voidCheck,
      playerPos: { x: g.player.x, y: g.player.y, z: g.player.z }
    };
  })()`);
  await waitFrames(cdp, 8);
  await checkGL('skyblock-check');

  const sfxLoadedCount = assetRequests.filter((p) => p.startsWith('/assets/sfx/') && p.endsWith('.mp3')).length;
  const manifestLoaded = assetRequests.includes('/assets/sfx/manifest.json');
  const workerScriptLoaded = assetRequests.includes('/assets/mesh_worker.min.js');

  const screenshots = [
    'v4-title-modes.png',
    'v4-overworld-water-shaders.png',
    'v4-village-warden-showcase.png',
    'v4-skin-studio.png',
    'v4-voxel-market.png',
    'v4-online-hub.png',
  ].map((f) => {
    const p = path.join(MEDIA_DIR, f);
    const buf = fs.readFileSync(p);
    return { file: p, bytes: buf.length, dims: `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}` };
  });

  console.log(JSON.stringify({
    consoleErrorsCount: consoleErrors.length,
    consoleErrors,
    pageErrorsCount: pageErrors.length,
    pageErrors,
    logErrorsCount: logErrors.length,
    logErrors,
    glErrorsCount: glErrors.length,
    glErrors,
    missingAssets,
    networkChecks: {
      workerScriptLoaded,
      manifestLoaded,
      sfxLoadedCount,
      totalAssetRequests: assetRequests.length,
    },
    titleCheck,
    skinCheck,
    shopCheck,
    hubCheck,
    waterView,
    runtimeChecks,
    skyblockCheck,
    screenshots,
  }, null, 2));

  if (consoleErrors.length || pageErrors.length || logErrors.length || glErrors.length || missingAssets.length) {
    process.exitCode = 1;
  }
} catch (err) {
  console.error('QA_V4_SCRIPT_ERROR:', err && err.stack ? err.stack : err);
  console.error('ConsoleErrors:', consoleErrors);
  console.error('PageErrors:', pageErrors);
  console.error('LogErrors:', logErrors);
  process.exitCode = 1;
} finally {
  cdp.close();
  try { proc.kill('SIGKILL'); } catch (_) {}
  try { server.close(); } catch (_) {}
  setTimeout(() => { try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {} }, 100);
}
