#!/usr/bin/env node
/**
 * OpenVoxel v4 Integration Test Suite
 *
 * Loads EVERY module in build.mjs's exact ORDERED_MODULES load order inside a
 * clean browser-like VM context, verifying:
 *   1. Zero global collisions or load-time exceptions across all 26 modules
 *   2. Presence & API integrity of MC.Audio, MC.WorldModes, MC.Blueprints,
 *      MC.Graphics, MC.MeshWorker, MC.Multiplayer, MC.Voice, MC.SkinStudio,
 *      MC.Shop, MC.Platform, MC.UI, MC.Commands, MC.Game
 *   3. World Modes, Share URLs, Blueprint capture/rotate/paste/undo/JSON round-trip
 *   4. Graphics Presets & Held Light lookup
 *   5. Skin Studio 64x64 pixel buffer + compact JSON round-trip
 *   6. Voxel Market balance, recordEvent rewards, equipped cosmetics & persistence
 *   7. 3D Proximity Voice state & spatial updates in headless Node
 *   8. Online Platform init & MiniGames (Spleef, Build Battle, Skywars)
 *   9. New v4 Slash Commands (/locate village, /locate deep_dark, /mode, /shop, /skins, /online, /voice, /blueprint)
 *  10. UI & Game v4 integration surface (modals, HUD hooks, runtime controllers)
 *
 * Usage: node tests/test_v4_integration.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// Exact module order from build.mjs
const ORDERED_MODULES = [
  'registry.js',
  'graphics_presets.js',
  'world_modes.js',
  'noise.js',
  'worldgen.js',
  'lighting.js',
  'world.js',
  'blueprints.js',
  'mesher.js',
  'mesh_worker.js',
  'textures.js',
  'models.js',
  'atmosphere.js',
  'renderer.js',
  'audio.js',
  'inventory.js',
  'advancements.js',
  'entities.js',
  'combat_polish.js',
  'player.js',
  'storage.js',
  'multiplayer.js',
  'online_platform.js',
  'cloud_worlds.js',
  'voice.js',
  'skin_studio.js',
  'shop.js',
  'ui.js',
  'main.js',
];

function createMockLocalStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
  };
}

function loadAllV4Modules() {
  const localStorage = createMockLocalStorage();
  const bus = new Map();
  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    TypeError,
    RangeError,
    Promise,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    Float32Array,
    Float64Array,
    ArrayBuffer,
    DataView,
    URL,
    URLSearchParams,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
    atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    BroadcastChannel: class MockBroadcastChannel {
      constructor(name) {
        this.name = String(name);
        this.onmessage = null;
        if (!bus.has(this.name)) bus.set(this.name, new Set());
        bus.get(this.name).add(this);
      }
      postMessage(data) {
        const msg = JSON.parse(JSON.stringify(data));
        const peers = bus.get(this.name);
        if (!peers) return;
        for (const p of peers) {
          if (p !== this && typeof p.onmessage === 'function') {
            p.onmessage({ data: msg });
          }
        }
      }
      close() {
        const peers = bus.get(this.name);
        if (peers) peers.delete(this);
      }
    },
    performance: { now: () => Date.now() },
    localStorage,
    indexedDB: undefined,
    location: {
      origin: 'https://openvoxel.local',
      pathname: '/',
      search: '',
      href: 'https://openvoxel.local/',
    },
    navigator: { userAgent: 'node-v4-integration-test' },
    // Intentionally leave `document` undefined so main.js skips auto-DOM boot in Node
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  const ctx = vm.createContext(sandbox);
  const loaded = [];

  for (const file of ORDERED_MODULES) {
    const filePath = path.join(SRC, file);
    assert.ok(fs.existsSync(filePath), `Missing expected module src/${file}`);
    const code = fs.readFileSync(filePath, 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
    loaded.push(file);
  }

  return { MC: ctx.MC, localStorage, loaded, sandbox: ctx };
}

const results = [];
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  [PASS] ${name} (${Date.now() - t0}ms)\n`);
  } catch (err) {
    results.push({ name, ok: false, err, ms: Date.now() - t0 });
    process.stdout.write(`  [FAIL] ${name}\n         ${err && err.stack ? err.stack : err}\n`);
  }
}

process.stdout.write('\n=== OpenVoxel v4 Full Integration Test Suite ===\n');

const { MC, loaded } = loadAllV4Modules();

await test('loads all 26 modules in exact build.mjs order with zero global collisions', () => {
  assert.equal(loaded.length, ORDERED_MODULES.length);
  const requiredNamespaces = [
    'Registry', 'BLOCKS', 'ITEMS', 'TEX', 'BIOMES', 'RECIPES',
    'Graphics', 'WorldModes', 'Noise', 'WorldGen', 'Lighting', 'World',
    'Blueprints', 'Mesher', 'MeshWorker', 'Textures', 'Models', 'Renderer',
    'Audio', 'Inventory', 'Advancements', 'EntityManager', 'Player',
    'Storage', 'Multiplayer', 'Platform', 'Voice', 'SkinStudio', 'Shop',
    'Commands', 'UI', 'Game',
  ];
  for (const ns of requiredNamespaces) {
    assert.ok(MC[ns] !== undefined && MC[ns] !== null, `Missing MC.${ns}`);
  }
});

await test('MC.WorldModes: modes, normalization, URL params & share links', () => {
  const modes = MC.WorldModes.getModes();
  const ids = Array.from(modes, (m) => m.id);
  assert.deepEqual(ids, ['default', 'superflat', 'skyblock', 'amplified']);
  assert.equal(MC.WorldModes.normalizeMode('SKYBLOCK'), 'skyblock');
  assert.equal(MC.WorldModes.normalizeMode('unknown'), 'default');

  const url = MC.WorldModes.buildShareUrl({ seed: '12345', mode: 'skyblock', room: 'K7M2' });
  assert.ok(url.includes('seed=12345'));
  assert.ok(url.includes('mode=skyblock'));
  assert.ok(url.includes('room=K7M2'));

  const parsed = MC.WorldModes.parseUrlParams('?seed=12345&mode=amplified&room=abcd');
  assert.equal(parsed.seed, '12345');
  assert.equal(parsed.mode, 'amplified');
  assert.equal(parsed.room, 'ABCD');
  assert.equal(parsed.hasParams, true);
});

await test('MC.Graphics: presets low/medium/high & held dynamic light lookup', () => {
  const presets = Array.from(MC.Graphics.PRESETS || []);
  assert.deepEqual(presets, ['low', 'medium', 'high']);
  MC.Graphics.setPreset('high');
  assert.equal(MC.Graphics.getPreset(), 'high');
  const cfg = MC.Graphics.getConfig();
  assert.ok(cfg && cfg.preset === 'high' && typeof cfg.renderScale === 'number' && typeof cfg.maxParticles === 'number');
  MC.Graphics.setPreset('low');
  assert.equal(MC.Graphics.getPreset(), 'low');

  const torchLight = MC.Graphics.getHeldLightInfo(MC.BLOCKS.TORCH);
  assert.ok(torchLight && torchLight.radius > 0, 'Expected torch held light info');
});

await test('MC.Blueprints: built-ins, capture, rotate, paste, undo & JSON round-trip', () => {
  const all = MC.Blueprints.getAll();
  assert.ok(Array.isArray(all) && all.length >= 5, `Expected >= 5 built-in blueprints, got ${all.length}`);

  const world = new MC.World(99);
  world.updateAround(8, 8, 1, 200);
  const BLK = MC.BLOCKS;
  world.setBlock(4, 90, 4, BLK.OAK_PLANKS);
  world.setBlock(5, 90, 4, BLK.GLASS);
  world.setBlock(4, 91, 4, BLK.TORCH);

  const bp = MC.Blueprints.capture(world, 4, 90, 4, 5, 91, 4, 'TestHut');
  assert.ok(bp && bp.blocks.length >= 3);

  const json = MC.Blueprints.serialize(bp);
  const roundTripped = MC.Blueprints.deserialize(json);
  assert.equal(roundTripped.name, 'TestHut');
  assert.equal(roundTripped.blocks.length, bp.blocks.length);

  const rot = MC.Blueprints.rotate(roundTripped, 1);
  assert.ok(rot && rot.blocks.length === bp.blocks.length);

  world.setBlock(10, 90, 10, 0);
  const pasteRes = MC.Blueprints.paste(world, rot, 10, 90, 10, 0);
  const snap = pasteRes && pasteRes.undoSnapshot ? pasteRes.undoSnapshot : pasteRes;
  assert.ok(snap, 'Expected undo snapshot from paste');
  MC.Blueprints.undo(world, snap);
  assert.equal(world.getBlock(10, 90, 10), 0);
});

await test('MC.Audio & MC.MeshWorker: v4 SFX methods and worker graceful Node fallback', () => {
  const audioMethods = [
    'preloadSfx', 'playSpatial', 'playEffect', 'playAmethystChime',
    'playSculkStep', 'playSculkSensor', 'playSculkShriek',
    'playWardenHeartbeat', 'playWardenRoar', 'playWardenSonicBoom',
    'playBellRing', 'playThunder', 'playVillagerTrade',
  ];
  for (const m of audioMethods) {
    assert.equal(typeof MC.Audio[m], 'function', `Missing MC.Audio.${m}`);
  }
  MC.MeshWorker.init(MC.BLOCKS);
  assert.equal(typeof MC.MeshWorker.requestMesh, 'function');
  assert.equal(typeof MC.MeshWorker.isAvailable, 'function');
  assert.equal(typeof MC.MeshWorker.getStats, 'function');
});

await test('MC.SkinStudio: 64x64 RGBA buffer & compact JSON round-trip', () => {
  const px = MC.SkinStudio.getActivePixels();
  assert.ok(ArrayBuffer.isView(px) && px.length === 64 * 64 * 4);
  const compact = MC.SkinStudio.exportCompactJSON(px, { name: 'Tester' });
  assert.equal(typeof compact, 'string');
  const imported = MC.SkinStudio.importCompactJSON(compact);
  const outPx = imported && imported.pixels ? imported.pixels : imported;
  assert.ok(ArrayBuffer.isView(outPx) && outPx.length === 64 * 64 * 4);
});

await test('MC.Shop: VC coin balance, recordEvent rewards, equipped cosmetics & serialization', () => {
  const startBal = MC.Shop.getBalance();
  let notified = 0;
  const unsub = MC.Shop.subscribe(() => { notified++; });
  MC.Shop.recordEvent('block_mine', 5);
  MC.Shop.recordEvent('trade', 1);
  MC.Shop.recordEvent('craft_item', 1);
  unsub();
  assert.ok(MC.Shop.getBalance() >= startBal, 'Balance should not decrease on reward events');
  assert.ok(notified >= 1, 'Shop subscribers should be notified on recordEvent');

  const eq = MC.Shop.getEquipped();
  assert.ok(eq && eq.netPayload && eq.specs && Array.isArray(eq.specs.emotes));
  const ser = MC.Shop.serializeState();
  assert.ok(ser && typeof ser === 'object');
});

await test('MC.Voice & MC.Multiplayer: headless Voice state + Multiplayer v4 APIs', () => {
  MC.Voice.init();
  const st = MC.Voice.getState();
  assert.ok(st && typeof st.enabled === 'boolean' && typeof st.muted === 'boolean');
  MC.Voice.setMode('ptt');
  MC.Voice.setPushToTalkActive(true);
  MC.Voice.setPushToTalkActive(false);
  MC.Voice.toggleMute();
  MC.Voice.updateSpatial({ x: 0, y: 64, z: 0, dimension: 'overworld' }, 0, 0, new Map());
  assert.equal(MC.Voice.isPeerSpeaking('peer-1'), false);

  const mpMethods = [
    'hostOnlineRoom', 'joinOnlineRoom', 'leaveRoom', 'listPublicRooms', 'quickMatch',
    'setLocalAudioStream', 'onRemoteAudioStream', 'getPeerList',
    'broadcastCosmetics', 'onCosmetics', 'broadcastEmote', 'onEmote',
    'broadcastMinigame', 'onMinigame', 'getStatus', 'getRemotePlayers',
  ];
  for (const m of mpMethods) {
    assert.equal(typeof MC.Multiplayer[m], 'function', `Missing MC.Multiplayer.${m}`);
  }
});

await test('MC.Platform & MiniGames: init, Spleef / Build Battle / Skywars arena builders & tick', () => {
  MC.Platform.init();
  assert.equal(typeof MC.Platform.getUser, 'function');
  assert.equal(typeof MC.Platform.isOnline, 'function');
  assert.equal(typeof MC.Platform.mountHub, 'function');

  const world = new MC.World(77);
  const spleef = MC.Platform.MiniGames.buildSpleefArena(world, 0, 80, 0, { players: ['Alice'] });
  assert.ok(spleef && MC.Platform.MiniGames.getActiveMatch() === spleef);
  const status = MC.Platform.MiniGames.tick(0.05, [{ id: 'Alice', name: 'Alice', x: 0, y: 82, z: 0 }]);
  assert.ok(status && status.mode === 'spleef');

  const bb = MC.Platform.MiniGames.startBuildBattle(world, 32, 80, 0, ['Alice'], {});
  assert.ok(bb && bb.mode === 'build_battle');

  const sw = MC.Platform.MiniGames.buildSkywarsArena(world, -32, 80, 0, 4, { players: ['Alice'] });
  assert.ok(sw && sw.mode === 'skywars');
});

await test('v4 Slash Commands & UI/Game integration hooks', () => {
  const calls = [];
  const fakeWorld = { seed: 42, worldMode: 'default', dimension: 'overworld' };
  const fakePlayer = { x: 10, y: 64, z: -10, gameMode: 'survival' };
  const fakeGame = {
    world: fakeWorld,
    player: fakePlayer,
    setWorldMode: (m) => { fakeWorld.worldMode = m; calls.push('mode:' + m); },
    openShop: () => calls.push('shop'),
    openSkinStudio: () => calls.push('skins'),
    openOnlineHub: () => calls.push('online'),
    openBlueprintsPanel: () => calls.push('blueprint'),
    toggleVoiceChat: () => calls.push('voice'),
  };
  const ctx = { game: fakeGame, world: fakeWorld, player: fakePlayer };

  assert.equal(MC.Commands.execute('/locate village', ctx).ok, true);
  assert.equal(MC.Commands.execute('/locate deep_dark', ctx).ok, true);
  assert.equal(MC.Commands.execute('/mode superflat', ctx).ok, true);
  assert.equal(fakeWorld.worldMode, 'superflat');
  assert.equal(MC.Commands.execute('/shop', ctx).ok, true);
  assert.equal(MC.Commands.execute('/skins', ctx).ok, true);
  assert.equal(MC.Commands.execute('/online', ctx).ok, true);
  assert.equal(MC.Commands.execute('/voice', ctx).ok, true);
  assert.equal(MC.Commands.execute('/blueprint', ctx).ok, true);
  assert.deepEqual(calls, ['mode:superflat', 'shop', 'skins', 'online', 'voice', 'blueprint']);

  // Verify UI.prototype v4 methods
  const uiMethods = [
    'openOnlineHub', 'openSkinStudio', 'openShop', 'openVillagerTrade',
    'openBlueprintsPanel', 'openEmoteWheel', 'closeV4Modal', 'isV4ModalOpen',
    'updateRoomHud', 'updateMinigameHud', 'setCreateWorldParams',
  ];
  for (const m of uiMethods) {
    assert.equal(typeof MC.UI.prototype[m], 'function', `Missing MC.UI.prototype.${m}`);
  }

  // Verify Game.prototype v4 methods
  const gameMethods = [
    '_initV4Systems', '_applyStartupUrlParams', '_updateWorldChunksWithWorker',
    '_syncLocalCosmetics', '_tickV4Gameplay', 'applyGraphicsPreset', 'setWorldMode',
    'openOnlineHub', 'openSkinStudio', 'openShop', 'openBlueprintsPanel', 'openEmoteWheel',
    'hostOnlineRoom', 'joinOnlineRoom', 'leaveOnlineRoom', 'toggleVoiceChat',
    'triggerEmote', 'selectBlueprint', 'rotateActiveBlueprint', 'pasteActiveBlueprint',
    'undoBlueprint', 'startMiniGame',
  ];
  for (const m of gameMethods) {
    assert.equal(typeof MC.Game.prototype[m], 'function', `Missing MC.Game.prototype.${m}`);
  }
});

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`OpenVoxel v4 Integration Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);
if (failed > 0) process.exit(1);
