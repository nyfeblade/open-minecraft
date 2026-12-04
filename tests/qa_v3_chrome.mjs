#!/usr/bin/env node
/**
 * OpenVoxel v3 — Fast Headless Chrome WebGL2 Verification & Visual QA
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';

const STORE_ROOT = '/cursor/stores/bc-49c9700e-93ea-4b83-bf44-1ee1582a1da8';
const DIST_HTML = path.join(STORE_ROOT, 'docs', 'open-minecraft', 'dist', 'index.html');
const MEDIA_DIR = path.join(STORE_ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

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
  const html = fs.readFileSync(DIST_HTML);
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openvoxel-v3-'));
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

const { server, url } = await startServer();
const { proc, wsUrl, userDataDir } = await launchChrome();
const cdp = new CDP(wsUrl);

const consoleErrors = [];
const pageErrors = [];
const glErrors = [];

try {
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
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

  await cdp.send('Page.navigate', { url });
  await new Promise((res) => {
    const t = setTimeout(res, 6000);
    cdp.on('Page.loadEventFired', () => { clearTimeout(t); res(); });
  });
  await waitFrames(cdp, 8);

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

  // Start a quick creative world for clean daylight & instant modal/scene testing
  await cdp.eval(`(async () => {
    const g = window.__MC_GAME__;
    await g.startQuickWorld('creative', 424242);
    g.applySettings({ renderDist: 5 });
    g.setDayTime(0.25);
    g.setWeather('clear');
  })()`);
  await waitFrames(cdp, 18);
  await checkGL('world-start');

  // Test slash commands
  const cmdLog = await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const out = [];
    for (const c of [
      '/locate stronghold',
      '/effect speed 120 2',
      '/effect strength 120 1',
      '/advancement grant mine_wood',
      '/advancement grant root',
      '/biome'
    ]) {
      g.execCommand(c);
      out.push(c);
    }
    return out;
  })()`);
  await waitFrames(cdp, 6);

  // Exercise all 7 Wave 2 modals cleanly (open + close each)
  const modalResults = await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const px = Math.floor(g.player.x), py = Math.floor(g.player.y), pz = Math.floor(g.player.z);
    const B = MC.BLOCKS;
    g.world.setBlock(px + 1, py, pz, B.BREWING_STAND);
    g.world.setBlock(px + 2, py, pz, B.OAK_SIGN);
    const opened = [];
    const seq = [
      ['advancements', () => g.openAdvancements()],
      ['anvil', () => g.openAnvil()],
      ['brewing', () => g.openBrewingStand(px + 1, py, pz)],
      ['ender_chest', () => g.openEnderChest()],
      ['sign', () => g.openSignEditor(px + 2, py, pz)],
      ['multiplayer', () => g.openMultiplayer()],
      ['creative_inventory', () => g.openModal('inventory')],
    ];
    for (const [name, fn] of seq) {
      fn();
      const vis = !document.getElementById('modal-backdrop')?.classList.contains('hidden');
      opened.push({ name, vis });
      if (name !== 'creative_inventory') g.ui.closeModal();
    }
    return opened;
  })()`);
  // Trigger a fresh advancement toast right as Creative Inventory is open
  await cdp.eval(`(() => {
    MC.Advancements.unlock('mine_diamond');
  })()`);
  await waitFrames(cdp, 10);
  await checkGL('creative-modal');
  await cdp.screenshot('wave2-creative-hud.png');

  // Close modal for 3D scene screenshots
  await cdp.eval(`window.__MC_GAME__.ui.closeModal()`);
  await waitFrames(cdp, 4);

  // Screenshot 2: Daylight Wither Boss + purple Boss Bar + Wither Skeleton
  await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    g.setDayTime(0.26);
    const px = Math.floor(g.player.x), pz = Math.floor(g.player.z);
    // Find surface height around player
    let gy = 70;
    for (let y = 115; y > 10; y--) {
      if (g.world.isSolid(px, y, pz)) { gy = y + 1; break; }
    }
    g.player.x = px + 0.5; g.player.y = gy + 2.5; g.player.z = pz + 0.5;
    g.player.flying = true; g.player.vx = g.player.vy = g.player.vz = 0;
    g.player.yaw = 0; g.player.pitch = 0.04;
    // Clear existing mobs, spawn Wither + Wither Skeleton in front (-Z)
    g.entities.mobs.length = 0;
    const w = g.entities.spawnMob('wither', px + 0.5, gy + 3.2, pz - 10.5, { chargeTimer: 0 });
    if (w) { w.chargeTimer = 0; w.invulnerable = false; w.yaw = Math.PI; }
    const ws = g.entities.spawnMob('wither_skeleton', px - 3.2, gy + 0.1, pz - 7.5);
    if (ws) { ws.yaw = Math.PI; }
    g.execCommand('/spawn wither_skeleton');
    // Keep only our clean framed mobs
    if (g.entities.mobs.length > 3) g.entities.mobs.length = 3;
  })()`);
  await waitFrames(cdp, 12);
  await checkGL('wither-scene');
  await cdp.screenshot('wave2-wither.png');

  // Screenshot 3: Mechanisms & Music showcase (Rails+Minecart, Piston, Repeater, Jukebox playing, Note Block, Campfire, Lantern, Sign, Colored Concrete/Wool)
  await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const B = MC.BLOCKS, I = MC.ITEMS;
    g.entities.mobs.length = 0;
    g.entities.minecarts.length = 0;
    const bx = Math.floor(g.player.x), bz = Math.floor(g.player.z);
    const py = 92;
    // Build a clean elevated daylight showcase platform so nothing blocks the view
    for (let dx = -7; dx <= 7; dx++) {
      for (let dz = -11; dz <= 3; dz++) {
        g.world.setBlock(bx + dx, py - 1, bz + dz, B.STONE_BRICKS);
        for (let dy = 0; dy <= 6; dy++) g.world.setBlock(bx + dx, py + dy, bz + dz, B.AIR);
      }
    }
    // Colored Concrete & Wool backdrop wall
    const wallBlocks = [B.CONCRETE_RED, B.CONCRETE_YELLOW, B.CONCRETE_GREEN, B.CONCRETE_CYAN, B.CONCRETE_BLUE, B.CONCRETE_PURPLE, B.WOOL_RED, B.WOOL_YELLOW, B.WOOL_CYAN, B.WOOL_PURPLE, B.GOLD_BLOCK, B.DIAMOND_BLOCK];
    for (let i = 0; i < wallBlocks.length; i++) {
      const wx = bx - 5 + i;
      g.world.setBlock(wx, py, bz - 9, wallBlocks[i]);
      g.world.setBlock(wx, py + 1, bz - 9, wallBlocks[(i + 3) % wallBlocks.length]);
    }
    // Powered Rail track + Minecart
    for (let dx = -4; dx <= 4; dx++) {
      g.world.setBlock(bx + dx, py, bz - 4, dx % 2 === 0 ? B.POWERED_RAIL : B.RAIL);
      g.world.updateRailShape(bx + dx, py, bz - 4);
    }
    g.world.setBlock(bx - 4, py, bz - 5, B.REDSTONE_TORCH);
    g.world.updateRedstone(bx - 4, py, bz - 5);
    const cart = g.entities.spawnMinecart(bx - 0.5, py + 0.05, bz - 3.5, 0);
    if (cart) cart.vx = 0;

    // Extended Sticky Piston + Repeater + Redstone
    g.world.setBlock(bx - 4, py, bz - 7, B.REDSTONE_TORCH);
    g.world.setBlock(bx - 3, py, bz - 7, B.REPEATER, 3 | 16);
    g.world.setBlock(bx - 2, py, bz - 7, B.STICKY_PISTON, 3 | 8);
    g.world.setBlock(bx - 1, py, bz - 7, B.PISTON_HEAD, 3 | 8);
    g.world.setBlock(bx, py, bz - 7, B.DIAMOND_BLOCK);

    // Jukebox playing + Note Block + Campfire + Lantern + Sign
    g.world.setBlock(bx + 2, py, bz - 6, B.JUKEBOX, 1);
    g.world.playJukeboxDisc(bx + 2, py, bz - 6, I.DISC_PIGSTEP);
    g.ui.showActionbar('Now Playing: OpenVoxel - Pigstep', true);

    g.world.setBlock(bx + 3, py - 1, bz - 6, B.GOLD_BLOCK);
    g.world.setBlock(bx + 3, py, bz - 6, B.NOTE_BLOCK, 12);

    g.world.setBlock(bx + 1, py, bz - 6, B.CAMPFIRE, 4);
    g.world.setBlock(bx + 4, py, bz - 6, B.LANTERN, 0);
    g.world.setBlock(bx - 2, py, bz - 5, B.OAK_SIGN, 0);
    g.world.setSignLines(bx - 2, py, bz - 5, ['OpenVoxel v3', 'Mechanisms', '& Music!', 'Wave 2']);

    // Let the main loop's ambient emitter spawn rainbow music notes & campfire smoke, plus seed a couple immediately
    if (g.entities && Array.isArray(g.entities.particles)) {
      for (let i = 0; i < 6; i++) {
        g.entities.particles.push({
          x: bx + 2.5 + (i - 2.5) * 0.22, y: py + 1.3 + i * 0.24, z: bz - 5.5,
          vx: 0, vy: 0.45, vz: 0, life: 2.0, maxLife: 2.0, size: 0.22,
          color: [0.95, 0.35 + i * 0.1, 0.85 - i * 0.1, 1], gravity: 0, kind: 'note'
        });
        g.entities.particles.push({
          x: bx + 1.5, y: py + 1.1 + i * 0.35, z: bz - 5.5,
          vx: 0, vy: 0.5, vz: 0, life: 2.0, maxLife: 2.0, size: 0.3,
          color: [0.6, 0.6, 0.6, 0.75], gravity: 0, kind: 'smoke'
        });
      }
    }

    g.player.x = bx + 0.5; g.player.y = py + 2.6; g.player.z = bz + 0.8;
    g.player.flying = true; g.player.yaw = 0; g.player.pitch = -0.32;
    g.world.updateAround(g.player.x, g.player.z, 4, 200);
  })()`);
  await waitFrames(cdp, 14);
  await checkGL('mechanisms-music');
  await cdp.screenshot('wave2-mechanisms-music.png');

  // Screenshot 4: Scenic Wave 2 Biome (search for Cherry Grove first, fallback Badlands/Jungle)
  const biomeHit = await cdp.eval(`(() => {
    const g = window.__MC_GAME__;
    const wg = g.world.worldGen || new MC.WorldGen(g.world.seed);
    const targets = [MC.BIOMES.CHERRY_GROVE, MC.BIOMES.BADLANDS, MC.BIOMES.JUNGLE];
    let found = null;
    for (const target of targets) {
      for (let z = -3000; z <= 3000 && !found; z += 32) {
        for (let x = -3000; x <= 3000 && !found; x += 32) {
          const col = wg.sampleColumn(x, z);
          if (col.biome === target && col.height >= 64) {
            found = { x, z, y: col.height, biome: MC.BIOME_NAMES[target] };
          }
        }
      }
      if (found) break;
    }
    if (found) {
      g.entities.mobs.length = 0;
      g.player.x = found.x + 0.5;
      g.player.y = found.y + 12;
      g.player.z = found.z + 0.5;
      g.player.flying = true;
      g.player.yaw = 0.5;
      g.player.pitch = -0.26;
      g.setDayTime(0.22);
      g.world.updateAround(g.player.x, g.player.z, 5, 400);
    }
    return found;
  })()`);
  await waitFrames(cdp, 22);
  await checkGL('biome-scene');
  await cdp.screenshot('wave2-biomes.png');

  const files = ['wave2-creative-hud.png', 'wave2-wither.png', 'wave2-mechanisms-music.png', 'wave2-biomes.png'].map((f) => {
    const p = path.join(MEDIA_DIR, f);
    const buf = fs.readFileSync(p);
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    return { file: p, bytes: buf.length, dims: `${w}x${h}` };
  });

  console.log(JSON.stringify({
    consoleErrorsCount: consoleErrors.length,
    consoleErrors,
    pageErrorsCount: pageErrors.length,
    pageErrors,
    glErrorsCount: glErrors.length,
    glErrors,
    cmdLog,
    modalResults,
    biomeHit,
    screenshots: files,
  }, null, 2));

  if (consoleErrors.length || pageErrors.length || glErrors.length) {
    process.exitCode = 1;
  }
} catch (err) {
  console.error('QA_SCRIPT_ERROR:', err && err.stack ? err.stack : err);
  console.error('ConsoleErrors:', consoleErrors);
  console.error('PageErrors:', pageErrors);
  process.exitCode = 1;
} finally {
  cdp.close();
  try { proc.kill('SIGKILL'); } catch (_) {}
  try { server.close(); } catch (_) {}
  setTimeout(() => { try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {} }, 100);
}
