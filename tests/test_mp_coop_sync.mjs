#!/usr/bin/env node
/**
 * OpenVoxel Multiplayer Co-op Sync Engine Test Suite (`src/mp_coop_sync.js`)
 *
 * Tests:
 *  1. Module API, idempotency, and build.mjs static safety checks
 *  2. Continuous Day/Night clock wraparound convergence (24000-tick / 400-tick snap) & Weather sync
 *  3. Collaborative Sleep sync (Overworld count, action-bar text, host dawn skip, cancel, peer leave)
 *  4. Shared Block Entities (chest, furnace, brewing_stand, hopper, dispenser, dropper, jukebox, sign)
 *     - Deterministic serialization, validation, payload cap clamping
 *     - Live conflict-safe revision/peerId convergence, off-dim storage, join hydration
 *     - Open-container live UI refresh (chest, furnace, brewing, sign labels)
 *  5. Shared Q-Dropped Items (drop_spawn, drop_pickup, drop_despawn) & dual-pickup anti-duplication race
 *  6. Host-authoritative secondary world physics broadcasts (echo suppression, host-only gating,
 *     real Fluids lava+water->obsidian, real BlockPhysics falling sand/sponge/TNT, coalescing, migration)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

function loadRuntime() {
  const sandbox = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    JSON,
    RegExp,
    Error,
    TypeError,
    Uint8Array,
    Int32Array,
    Float32Array,
    ArrayBuffer,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => Date.now() },
    window: null,
    globalThis: null
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  const modules = [
    'src/registry.js',
    'src/noise.js',
    'src/worldgen.js',
    'src/lighting.js',
    'src/fluids.js',
    'src/world.js',
    'src/block_physics.js',
    'src/inventory.js',
    'src/entities.js',
    'src/mp_coop_sync.js'
  ];

  vm.createContext(sandbox);
  for (const rel of modules) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox;
}

function createFakeWorld(MC) {
  const world = new MC.World(1337, 'flat');
  // Generate a small 3x3 chunk area around (0, 0) so block edits/fluids/physics work immediately
  for (let cx = -1; cx <= 1; cx++) {
    for (let cz = -1; cz <= 1; cz++) {
      world._ensureChunkGenerated(cx, cz);
    }
  }
  return world;
}

function createMockInventory() {
  const slots = new Array(36).fill(null);
  return {
    slots,
    offhand: null,
    dirty: false,
    addItem(id, count, meta) {
      let rem = count;
      for (let i = 0; i < slots.length && rem > 0; i++) {
        if (!slots[i]) {
          const entry = { id, count: rem };
          if (meta && meta.durability !== undefined) entry.durability = meta.durability;
          if (meta && meta.enchants) entry.enchants = Object.assign({}, meta.enchants);
          if (meta && meta.customName) entry.customName = meta.customName;
          slots[i] = entry;
          rem = 0;
        } else if (slots[i].id === id && !slots[i].enchants && !(meta && meta.enchants) && !slots[i].customName && !(meta && meta.customName)) {
          const space = Math.max(0, 64 - slots[i].count);
          const add = Math.min(space, rem);
          slots[i].count += add;
          rem -= add;
        }
      }
      this.dirty = true;
      return count - rem;
    },
    countItem(id) {
      let total = 0;
      for (let i = 0; i < slots.length; i++) {
        if (slots[i] && slots[i].id === id) total += slots[i].count;
      }
      if (this.offhand && this.offhand.id === id) total += this.offhand.count;
      return total;
    }
  };
}

function createMockPeerEnv(MC, { peerId, name, isHost, world, entities, remotePeers = [] }) {
  const sentEvents = [];
  const sentBlocks = [];
  const actionbars = [];
  const chatMessages = [];
  const uiCounters = { dirty: 0, modalRender: 0, furnaceLive: 0, brewingLive: 0, closed: 0, signRefresh: 0, syncedCallbacks: [] };

  let connected = true;
  let hostFlag = Boolean(isHost);
  let peerList = remotePeers.slice();

  const listeners = {
    peerChange: [],
    roomClosed: [],
    statusChange: [],
    welcome: [],
    minigame: []
  };

  const mp = {
    isConnected: () => connected,
    isHost: () => connected && hostFlag,
    getPeerId: () => peerId,
    getPlayerId: () => peerId,
    getStatus: () => ({ connected, isHost: hostFlag, playerId: peerId, playerName: name }),
    getRemotePlayers: (dim) => dim ? peerList.filter((p) => (p.dimension || 'overworld') === dim) : peerList.slice(),
    getPeerList: () => peerList.slice(),
    sendBlockChange: (dim, x, y, z, id, meta) => {
      sentBlocks.push({ dim, x, y, z, id, meta });
      return true;
    },
    sendBlockEdit: (dim, x, y, z, id, meta) => {
      sentBlocks.push({ dim, x, y, z, id, meta });
      return true;
    },
    onPeerChange: (fn) => { listeners.peerChange.push(fn); return () => {}; },
    onRoomClosed: (fn) => { listeners.roomClosed.push(fn); return () => {}; },
    onStatusChange: (fn) => { listeners.statusChange.push(fn); return () => {}; },
    onWelcome: (fn) => { listeners.welcome.push(fn); return () => {}; },
    onMinigame: (fn) => { listeners.minigame.push(fn); return () => {}; },
    _setConnected(v) { connected = v; },
    _setHost(v) { hostFlag = v; },
    _setPeers(list) { peerList = list.slice(); },
    _emitPeerChange(evt) { listeners.peerChange.forEach((f) => f(evt)); }
  };

  const transport = {
    send(type, payload) {
      sentEvents.push({ type, senderId: peerId, payload: JSON.parse(JSON.stringify(payload)) });
    },
    sendBlockChange(dim, x, y, z, id, meta) {
      sentBlocks.push({ dim, x, y, z, id, meta });
    }
  };

  const ui = {
    activeModal: null,
    activeBlockPos: null,
    el: {
      signLine0: { value: '' },
      signLine1: { value: '' },
      signLine2: { value: '' },
      signLine3: { value: '' }
    },
    showActionbar(text) { actionbars.push(text); },
    addChatMessage(msg) { chatMessages.push(msg); },
    markInventoryDirty() { uiCounters.dirty++; },
    _renderModalContents() { uiCounters.modalRender++; },
    updateLiveFurnace() { uiCounters.furnaceLive++; },
    updateLiveBrewing() { uiCounters.brewingLive++; },
    closeModal() { uiCounters.closed++; this.activeModal = null; this.activeBlockPos = null; },
    onBlockEntitySynced(x, y, z, entity) { uiCounters.syncedCallbacks.push({ x, y, z, entity }); },
    _setSlotItem(container, index, item) {
      if (!this.activeBlockPos || !world) return;
      const [bx, by, bz] = this.activeBlockPos;
      const be = world.getBlockEntity(bx, by, bz);
      if (!be) return;
      if (container === 'chest' && be.slots) be.slots[index] = item;
      else if (container === 'furnace') {
        if (index === 0) be.input = item;
        else if (index === 1) be.fuel = item;
        else if (index === 2) be.output = item;
      } else if (container === 'brewingIng') be.ingredient = item;
      else if (container === 'brewingFuel') be.fuel = item;
      else if (container === 'brewingBottle' && be.bottles) be.bottles[index] = item;
    },
    _saveSignEditor() {
      if (!this.activeBlockPos || !world) return;
      const [bx, by, bz] = this.activeBlockPos;
      const lines = [
        this.el.signLine0.value,
        this.el.signLine1.value,
        this.el.signLine2.value,
        this.el.signLine3.value
      ];
      world.setBlockEntity(bx, by, bz, { type: 'sign', lines });
    }
  };

  const player = {
    name,
    x: 0,
    y: 5,
    z: 0,
    health: 14,
    maxHealth: 20,
    dead: false,
    sleepFade: 0,
    inventory: createMockInventory(),
    heal(n) { this.health = Math.min(this.maxHealth, this.health + n); }
  };

  const game = {
    dayTime: 0.14,
    dayCount: 1,
    weather: 'clear',
    weatherTimer: 240,
    isPreview: false,
    gamerules: { doDaylightCycle: true, doWeatherCycle: true },
    world,
    entities: entities || new MC.EntityManager(),
    player,
    ui,
    renderer: {
      refreshSignLabels() { uiCounters.signRefresh++; }
    },
    triggerSleep() {
      this._localSoloSleepCalled = true;
      return true;
    }
  };

  return { game, mp, transport, sentEvents, sentBlocks, actionbars, chatMessages, uiCounters };
}

function relayPendingEvents(peers) {
  let delivered = 0;
  let guard = 0;
  while (guard++ < 10) {
    let any = false;
    for (const src of peers) {
      while (src.env.sentEvents.length > 0) {
        any = true;
        const ev = src.env.sentEvents.shift();
        for (const dst of peers) {
          if (dst === src) continue;
          dst.ctrl.handleIncomingEvent(ev);
          delivered++;
        }
      }
    }
    if (!any) break;
  }
  return delivered;
}

// ===========================================================================
// Run Suite
// ===========================================================================

console.log('Running OpenVoxel Multiplayer Co-op Sync Engine Tests...\n');

// ---------------------------------------------------------------------------
// 1. Module Loading, Static Safety & Idempotency
// ---------------------------------------------------------------------------

await test('1.1 Static build.mjs safety invariants (zero external URLs, zero </script or <link)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/mp_coop_sync.js'), 'utf8');
  assert.equal(/https?:\/\//i.test(src), false, 'src/mp_coop_sync.js must contain zero external URLs');
  assert.equal(/<\/script/i.test(src), false, 'src/mp_coop_sync.js must contain zero </script tags');
  assert.equal(/<link\b/i.test(src), false, 'src/mp_coop_sync.js must contain zero <link tags');
});

await test('1.2 MC.MPCoopSync exports complete API & install/attach/wrapPhysicsBroadcasts are idempotent', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;
  assert.ok(Sync, 'MC.MPCoopSync exported');
  const requiredFns = [
    'install', 'attach', 'detach', 'createController', 'getController',
    'normalizeDayTime', 'normalizeWeather', 'dayTimeToTicks', 'ticksToDayTime',
    'shortestDayTimeDiff', 'shortestTickDiff', 'convergeDayTime',
    'sanitizeItemSlot', 'serializeBlockEntity', 'deserializeBlockEntity', 'hashBlockEntity',
    'wrapPhysicsBroadcasts', 'tick', 'isApplyingRemote', 'withRemoteApply',
    'enterBed', 'leaveBed', 'getSleepStatus', 'syncBlockEntity', 'notifyBlockEntityRemoved',
    'hydrateBlockEntities', 'exportBlockEntitiesSnapshot',
    'broadcastDropSpawn', 'claimDropPickup', 'broadcastDropDespawn',
    'handleIncomingEvent', 'handleWelcomeSnapshot', 'flushPhysicsBroadcasts', 'getStats'
  ];
  for (const fn of requiredFns) {
    assert.equal(typeof Sync[fn], 'function', `Expected MC.MPCoopSync.${fn} to be a function`);
  }

  const world = createFakeWorld(sb.MC);
  const env = createMockPeerEnv(sb.MC, { peerId: 'p_1', name: 'Host', isHost: true, world });
  Sync.install(sb.MC);
  Sync.install(sb.MC);
  const c1 = Sync.attach(env.game, { multiplayer: env.mp, transport: env.transport });
  const c2 = Sync.attach(env.game, { multiplayer: env.mp, transport: env.transport });
  assert.equal(c1, c2, 'attach(game) must be idempotent and return the same controller');
  const h1 = Sync.wrapPhysicsBroadcasts(world, env.game, c1);
  const h2 = Sync.wrapPhysicsBroadcasts(world, env.game, c1);
  assert.equal(h1, h2, 'wrapPhysicsBroadcasts must be idempotent on the same world');
  Sync.detach();
});

// ---------------------------------------------------------------------------
// 2. Clock Wraparound Convergence & Weather Sync
// ---------------------------------------------------------------------------

await test('2.1 Clock wraparound convergence across 24000-tick boundary (0.995 -> 0.005 smooth, no backward jump)', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  // +240 ticks across midnight (<= 400 tick threshold -> smooth forward convergence)
  const diff = Sync.shortestDayTimeDiff(0.995, 0.005);
  assert.ok(Math.abs(diff - 0.01) < 1e-9, `expected +0.01 shortest diff, got ${diff}`);

  let cur = 0.995;
  const target = 0.005;
  for (let i = 0; i < 20; i++) {
    const step = Sync.convergeDayTime(cur, target, 0.05);
    assert.equal(step.snapped, false, '240-tick wraparound diff must converge smoothly without snapping');
    // Must stay near 0/1 boundary (either >= 0.994 or <= 0.006), never jump through 0.5!
    assert.ok(step.dayTime >= 0.994 || step.dayTime <= 0.006, `unexpected jump to ${step.dayTime}`);
    cur = step.dayTime;
  }
  assert.ok(Math.abs(Sync.shortestDayTimeDiff(cur, target)) * 24000 < 5, 'should converge within 5 ticks after 1s');

  // Backward wraparound (-240 ticks: 0.005 -> 0.995)
  const backStep = Sync.convergeDayTime(0.005, 0.995, 0.1);
  assert.equal(backStep.snapped, false);
  assert.ok(backStep.dayTime < 0.005 || backStep.dayTime > 0.994, `expected backward wraparound step, got ${backStep.dayTime}`);
});

await test('2.2 Clock snaps immediately when diff > 400 ticks (e.g. /time set or dawn skip)', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  // 720 ticks (> 400) -> must snap immediately
  const res = Sync.convergeDayTime(0.10, 0.13, 0.016);
  assert.equal(res.snapped, true, '720-tick jump must snap immediately');
  assert.ok(Math.abs(res.dayTime - 0.13) < 1e-9);

  // Night (0.65) -> Dawn (0.0) -> 8400 ticks -> must snap immediately
  const dawn = Sync.convergeDayTime(0.65, 0.0, 0.016);
  assert.equal(dawn.snapped, true);
  assert.equal(dawn.dayTime, 0);
});

await test('2.3 Host mirrors dayTime/dayCount/weather onto world, emits on change & every ~2s; guest converges', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  let fakeNow = 10000;
  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);

  const hostEnv = createMockPeerEnv(sb.MC, {
    peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld,
    remotePeers: [{ peerId: 'p_guest', playerId: 'p_guest', name: 'Guest', dimension: 'overworld' }]
  });
  const guestEnv = createMockPeerEnv(sb.MC, {
    peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld,
    remotePeers: [{ peerId: 'p_host', playerId: 'p_host', name: 'Host', dimension: 'overworld' }]
  });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport, now: () => fakeNow });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport, now: () => fakeNow });

  // Initial host tick emits clock_sync and mirrors onto hostWorld
  hostEnv.game.dayTime = 0.25;
  hostEnv.game.dayCount = 3;
  hostEnv.game.weather = 'rain';
  hostCtrl.tick(0.05);

  assert.equal(hostWorld.dayTime, 0.25, 'host mirrors dayTime onto world');
  assert.equal(hostWorld.dayCount, 3, 'host mirrors dayCount onto world');
  assert.equal(hostWorld.weather, 'rain', 'host mirrors weather onto world');
  assert.equal(hostEnv.sentEvents.length, 1);
  assert.equal(hostEnv.sentEvents[0].type, 'clock_sync');

  // Deliver to guest (guest was at 0.14, diff = 0.11 * 24000 = 2640 ticks > 400 -> snaps)
  relayPendingEvents([{ env: hostEnv, ctrl: hostCtrl }, { env: guestEnv, ctrl: guestCtrl }]);
  assert.ok(Math.abs(guestEnv.game.dayTime - 0.25) < 1e-6);
  assert.equal(guestEnv.game.dayCount, 3);
  assert.equal(guestEnv.game.weather, 'rain');
  assert.equal(guestWorld.weather, 'rain');

  // Within 1s with no change -> host does NOT spam clock_sync
  fakeNow += 1000;
  hostEnv.game.dayTime = (0.25 + 1 / 600) % 1;
  hostCtrl.tick(0.05);
  assert.equal(hostEnv.sentEvents.length, 0, 'should not re-emit before 2s interval without change');

  // Weather change -> emits immediately
  fakeNow += 200;
  hostEnv.game.weather = 'thunder';
  hostCtrl.tick(0.05);
  assert.equal(hostEnv.sentEvents.length, 1, 'weather change emits immediately');
  assert.equal(hostEnv.sentEvents[0].payload.weather, 'thunder');
  relayPendingEvents([{ env: hostEnv, ctrl: hostCtrl }, { env: guestEnv, ctrl: guestCtrl }]);
  assert.equal(guestEnv.game.weather, 'thunder');

  // After 2.0s elapsed -> periodic heartbeat emits
  fakeNow += 2050;
  hostEnv.game.dayTime = (hostEnv.game.dayTime + 0.005) % 1; // +120 ticks drift
  hostCtrl.tick(0.05);
  assert.equal(hostEnv.sentEvents.length, 1, '2s periodic clock_sync emits');
  const beforeGuestTime = guestEnv.game.dayTime;
  relayPendingEvents([{ env: hostEnv, ctrl: hostCtrl }, { env: guestEnv, ctrl: guestCtrl }]);
  // Small drift (<= 400 ticks) does not snap instantaneously on receive, converges smoothly over ticks
  guestCtrl.tick(0.1);
  assert.notEqual(guestEnv.game.dayTime, beforeGuestTime);

  hostCtrl.detach();
  guestCtrl.detach();
});

// ---------------------------------------------------------------------------
// 3. Collaborative Sleep Sync
// ---------------------------------------------------------------------------

await test('3.1 Collaborative sleep: 1/2 waits, 2/2 shows exact action-bar & host skips to dawn + clears storm + wakes all', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);

  const hostEnv = createMockPeerEnv(sb.MC, {
    peerId: 'p_host', name: 'Alice', isHost: true, world: hostWorld,
    remotePeers: [{ peerId: 'p_guest', playerId: 'p_guest', name: 'Bob', dimension: 'overworld' }]
  });
  const guestEnv = createMockPeerEnv(sb.MC, {
    peerId: 'p_guest', name: 'Bob', isHost: false, world: guestWorld,
    remotePeers: [{ peerId: 'p_host', playerId: 'p_host', name: 'Alice', dimension: 'overworld' }]
  });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport, sleepSkipDelaySec: 0.5 });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport, sleepSkipDelaySec: 0.5 });
  const peers = [{ env: hostEnv, ctrl: hostCtrl }, { env: guestEnv, ctrl: guestCtrl }];

  // Day time rejects sleep
  hostEnv.game.dayTime = 0.2;
  hostEnv.game.weather = 'clear';
  assert.equal(hostCtrl.enterBed([2, 5, 2]), false, 'cannot sleep during clear daytime');

  // Set night + storm on both
  hostEnv.game.dayTime = 0.72;
  hostEnv.game.dayCount = 4;
  hostEnv.game.weather = 'thunder';
  guestEnv.game.dayTime = 0.72;
  guestEnv.game.dayCount = 4;
  guestEnv.game.weather = 'thunder';

  // Guest enters bed -> 1/2 players sleeping, no skip yet
  assert.equal(guestCtrl.enterBed([4, 5, 4]), true);
  relayPendingEvents(peers);
  assert.equal(hostCtrl.getSleepStatus().sleepingCount, 1);
  assert.equal(hostCtrl.getSleepStatus().totalOverworld, 2);
  assert.equal(hostCtrl.getSleepStatus().readyToSkip, false);
  assert.equal(hostEnv.actionbars[hostEnv.actionbars.length - 1], '1/2 players sleeping');

  // Host enters bed -> 2/2 players sleeping — skipping to morning
  assert.equal(hostCtrl.enterBed([2, 5, 2]), true);
  relayPendingEvents(peers);
  assert.equal(hostCtrl.getSleepStatus().readyToSkip, true);
  assert.equal(hostEnv.actionbars[hostEnv.actionbars.length - 1], '2/2 players sleeping \u2014 skipping to morning');
  assert.equal(guestEnv.actionbars[guestEnv.actionbars.length - 1], '2/2 players sleeping \u2014 skipping to morning');

  // Advance host sleep transition >= 0.5s -> skips to dawn
  hostCtrl.tick(0.25);
  hostCtrl.tick(0.30);
  relayPendingEvents(peers);

  // Verify both host & guest skipped cleanly to dawn (dayTime = 0, dayCount = 5, weather = clear) and woke up + healed
  assert.equal(hostEnv.game.dayTime, 0, 'host dayTime reset to 0 (dawn)');
  assert.equal(hostEnv.game.dayCount, 5, 'host dayCount incremented');
  assert.equal(hostEnv.game.weather, 'clear', 'host storm cleared');
  assert.equal(hostEnv.game._mpSleeping, false, 'host woke up cleanly');
  assert.equal(hostEnv.game._sleepAlpha, 0);
  assert.equal(hostEnv.game.player.health, 18, 'sleeping host healed +4 HP (14 -> 18)');

  assert.equal(guestEnv.game.dayTime, 0, 'guest dayTime synced to 0 (dawn)');
  assert.equal(guestEnv.game.dayCount, 5, 'guest dayCount synced to 5');
  assert.equal(guestEnv.game.weather, 'clear', 'guest storm cleared');
  assert.equal(guestEnv.game._mpSleeping, false, 'guest woke up cleanly');
  assert.equal(guestEnv.game._sleepAlpha, 0);
  assert.equal(guestEnv.game.player.health, 18, 'sleeping guest healed +4 HP (14 -> 18)');

  hostCtrl.detach();
  guestCtrl.detach();
});

await test('3.2 Collaborative sleep ignores Nether players and handles peer leave / bed exit cleanly', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const hostWorld = createFakeWorld(sb.MC);
  const hostEnv = createMockPeerEnv(sb.MC, {
    peerId: 'p_host', name: 'Alice', isHost: true, world: hostWorld,
    remotePeers: [
      { peerId: 'p_nether', playerId: 'p_nether', name: 'NetherMiner', dimension: 'nether' },
      { peerId: 'p_guest', playerId: 'p_guest', name: 'Bob', dimension: 'overworld' }
    ]
  });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport, sleepSkipDelaySec: 0 });
  hostEnv.game.dayTime = 0.75;
  hostEnv.game.dayCount = 1;

  // Host sleeps: 1/2 Overworld players (NetherMiner excluded!)
  hostCtrl.enterBed([0, 5, 0]);
  const st1 = hostCtrl.getSleepStatus();
  assert.equal(st1.totalOverworld, 2, 'Nether player must not count toward Overworld total');
  assert.equal(st1.sleepingCount, 1);
  assert.equal(st1.readyToSkip, false);

  // Leave bed cancels sleep
  hostCtrl.leaveBed();
  assert.equal(hostCtrl.getSleepStatus().sleepingCount, 0);

  // Re-enter bed, then Bob leaves the room -> now 1/1 Overworld players sleeping -> immediate skip!
  hostCtrl.enterBed([0, 5, 0]);
  hostEnv.mp._setPeers([{ peerId: 'p_nether', playerId: 'p_nether', name: 'NetherMiner', dimension: 'nether' }]);
  hostEnv.mp._emitPeerChange({ type: 'leave', peerId: 'p_guest', playerId: 'p_guest' });
  assert.equal(hostEnv.game.dayTime, 0, 'skip triggers when remaining Overworld players are all sleeping');
  assert.equal(hostEnv.game.dayCount, 2);

  hostCtrl.detach();
});

// ---------------------------------------------------------------------------
// 4. Shared Block Entities (Containers & Signs) — Serialization, Live Sync & UI Refresh
// ---------------------------------------------------------------------------

await test('4.1 Deterministic serialization & validation for all 8 block entity types + payload caps', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  // Chest (27 slots, clamping extra slots, invalid items, overflow counts, prototype pollution)
  const rawChest = {
    type: 'chest',
    slots: new Array(40).fill(null)
  };
  rawChest.slots[0] = { id: 104, count: 999, enchants: { sharpness: 5, __proto__: 9 }, customName: 'Excalibur\x00\nBlade' };
  rawChest.slots[1] = { id: -5, count: 10 }; // invalid id -> stripped to null
  rawChest.slots[2] = { id: 4, count: 0 };   // zero count -> stripped to null
  const serChest = Sync.serializeBlockEntity(rawChest);
  assert.equal(serChest.type, 'chest');
  assert.equal(serChest.slots.length, 27, 'chest slots clamped strictly to 27');
  assert.ok(serChest.slots[0].count <= 64, 'slot count clamped to valid maxStack');
  assert.equal(serChest.slots[0].enchants.sharpness, 5);
  assert.equal(Object.prototype.hasOwnProperty.call(serChest.slots[0].enchants, '__proto__'), false);
  assert.equal(serChest.slots[1], null);
  assert.equal(serChest.slots[2], null);

  // Furnace
  const serFurnace = Sync.serializeBlockEntity({
    type: 'furnace',
    input: { id: 15, count: 8 },
    fuel: { id: 101, count: 4 },
    output: { id: 102, count: 2 },
    burnTime: 12.5,
    maxBurnTime: 80,
    cookTime: 3.25,
    maxCookTime: 10
  });
  assert.equal(serFurnace.type, 'furnace');
  assert.equal(serFurnace.input.id, 15);
  assert.equal(serFurnace.burnTime, 12.5);
  assert.equal(serFurnace.burnMax, 80);
  assert.equal(serFurnace.maxBurnTime, 80);
  assert.equal(serFurnace.cookTime, 3.25);

  // Brewing stand (accepts both 'brewing_stand' and 'brewing', ingredients & brewTime aliases)
  const serBrew = Sync.serializeBlockEntity({
    type: 'brewing_stand',
    ingredients: { id: 300, count: 3 },
    bottles: [{ id: 310, count: 1 }, null, { id: 310, count: 1 }],
    fuel: { id: 170, count: 2 },
    fuelCharges: 19,
    brewTime: 4.5
  });
  assert.equal(serBrew.type, 'brewing');
  assert.equal(serBrew.ingredient.id, 300);
  assert.equal(serBrew.bottles.length, 3);
  assert.equal(serBrew.fuel.id, 170);
  assert.equal(serBrew.fuelCharges, 19);
  assert.equal(serBrew.progress, 4.5);
  assert.equal(serBrew.brewTime, 4.5);

  // Hopper, Dispenser, Dropper
  assert.equal(Sync.serializeBlockEntity({ type: 'hopper', slots: [{ id: 4, count: 5 }], cooldown: 0.2 }).slots.length, 5);
  assert.equal(Sync.serializeBlockEntity({ type: 'dispenser', slots: [{ id: 137, count: 16 }], powered: true }).slots.length, 9);
  assert.equal(Sync.serializeBlockEntity({ type: 'dropper', slots: [{ id: 4, count: 1 }], powered: false }).slots.length, 9);

  // Jukebox
  assert.equal(Sync.serializeBlockEntity({ type: 'jukebox', disc: 342 }).discId, 342);

  // Sign (4 lines sanitized & clamped)
  const serSign = Sync.serializeBlockEntity({ type: 'sign', lines: ['Hello\nWorld', 'Line 2', 'A'.repeat(100)] });
  assert.equal(serSign.type, 'sign');
  assert.equal(serSign.lines.length, 4);
  assert.equal(serSign.lines[0], 'Hello World');
  assert.equal(serSign.lines[2].length, 48);
  assert.equal(serSign.lines[3], '');

  // Unknown type rejected
  assert.equal(Sync.serializeBlockEntity({ type: 'malicious_entity', payload: 'x' }), null);

  // Oversized chest payload stays strictly within MAX_BE_PAYLOAD_BYTES
  const hugeChest = { type: 'chest', slots: [] };
  for (let i = 0; i < 27; i++) {
    hugeChest.slots.push({
      id: 104,
      count: 1,
      customName: 'SuperLongEnchantedLegendaryItemName_' + i,
      enchants: { sharpness: 5, looting: 3, unbreaking: 3, fire_aspect: 2, mending: 1, sweeping: 3 }
    });
  }
  const capped = Sync.serializeBlockEntity(hugeChest);
  assert.ok(JSON.stringify(capped).length <= Sync.MAX_BE_PAYLOAD_BYTES, 'serialized payload must obey byte cap');
});

await test('4.2 Live chest/furnace/brewing/sign sync, open-container UI refresh, conflict-safe merge & join hydration', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);
  const lateWorld = createFakeWorld(sb.MC);

  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_alpha', name: 'Alice', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_zulu', name: 'Bob', isHost: false, world: guestWorld });
  const lateEnv = createMockPeerEnv(sb.MC, { peerId: 'p_late', name: 'Carol', isHost: false, world: lateWorld });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport });
  const lateCtrl = Sync.createController(lateEnv.game, { multiplayer: lateEnv.mp, transport: lateEnv.transport });
  const activePeers = [{ env: hostEnv, ctrl: hostCtrl }, { env: guestEnv, ctrl: guestCtrl }];

  // Create chest at (2, 5, 2) on both
  hostWorld.setBlockEntity(2, 5, 2, { type: 'chest', slots: new Array(27).fill(null) });
  guestWorld.setBlockEntity(2, 5, 2, { type: 'chest', slots: new Array(27).fill(null) });

  // Guest opens the chest modal BEFORE Host puts Diamonds in slot 0
  guestEnv.game.ui.activeModal = 'chest';
  guestEnv.game.ui.activeBlockPos = [2, 5, 2];

  // Host puts 12 Diamonds into slot 0 via UI._setSlotItem
  hostEnv.game.ui.activeModal = 'chest';
  hostEnv.game.ui.activeBlockPos = [2, 5, 2];
  hostEnv.game.ui._setSlotItem('chest', 0, { id: 104, count: 12 });

  relayPendingEvents(activePeers);

  // Guest's chest updated AND open container modal refreshed live!
  const guestChest = guestWorld.getBlockEntity(2, 5, 2);
  assert.equal(guestChest.slots[0].id, 104);
  assert.equal(guestChest.slots[0].count, 12);
  assert.ok(guestEnv.uiCounters.dirty >= 1, 'guest inventory marked dirty');
  assert.ok(guestEnv.uiCounters.modalRender >= 1, 'guest open chest modal re-rendered live');

  // Sign edit sync + live renderer.refreshSignLabels()
  hostWorld.setBlockEntity(4, 5, 4, { type: 'sign', lines: ['', '', '', ''] });
  hostEnv.game.ui.activeModal = 'sign';
  hostEnv.game.ui.activeBlockPos = [4, 5, 4];
  hostEnv.game.ui.el.signLine0.value = 'Base Camp';
  hostEnv.game.ui.el.signLine1.value = 'Free Gear!';
  hostEnv.game.ui._saveSignEditor();

  relayPendingEvents(activePeers);
  const guestSign = guestWorld.getBlockEntity(4, 5, 4);
  assert.deepEqual(Array.from(guestSign.lines.slice(0, 2)), ['Base Camp', 'Free Gear!']);
  assert.ok(guestEnv.uiCounters.signRefresh >= 1, 'guest sign labels refreshed live');

  // Furnace & Brewing stand open-container live UI refresh
  hostWorld.setBlockEntity(6, 5, 6, { type: 'furnace', input: { id: 15, count: 4 }, fuel: { id: 101, count: 2 }, output: null, burnTime: 10, burnMax: 80, cookTime: 4, cookMax: 8 });
  guestWorld.setBlockEntity(6, 5, 6, { type: 'furnace', input: null, fuel: null, output: null, burnTime: 0, burnMax: 0, cookTime: 0, cookMax: 8 });
  guestEnv.game.ui.activeModal = 'furnace';
  guestEnv.game.ui.activeBlockPos = [6, 5, 6];
  hostCtrl.syncBlockEntity('overworld', 6, 5, 6);
  relayPendingEvents(activePeers);
  assert.equal(guestWorld.getBlockEntity(6, 5, 6).input.id, 15);
  assert.ok(guestEnv.uiCounters.furnaceLive >= 1, 'guest open furnace UI refreshed live');

  hostWorld.setBlockEntity(7, 5, 7, { type: 'brewing', ingredient: { id: 300, count: 1 }, bottles: [{ id: 310, count: 1 }, null, null], fuel: { id: 170, count: 1 }, fuelCharges: 20, progress: 5 });
  guestWorld.setBlockEntity(7, 5, 7, { type: 'brewing', ingredient: null, bottles: [null, null, null], fuel: null, fuelCharges: 0, progress: 0 });
  guestEnv.game.ui.activeModal = 'brewing';
  guestEnv.game.ui.activeBlockPos = [7, 5, 7];
  hostCtrl.syncBlockEntity('overworld', 7, 5, 7);
  relayPendingEvents(activePeers);
  assert.equal(guestWorld.getBlockEntity(7, 5, 7).ingredient.id, 300);
  assert.equal(guestWorld.getBlockEntity(7, 5, 7).progress, 5);
  assert.ok(guestEnv.uiCounters.brewingLive >= 1, 'guest open brewing UI refreshed live');

  // Off-dimension block entity sync (Nether chest synced while guest is in Overworld)
  hostCtrl.syncBlockEntity('nether', 10, 60, 10, { type: 'chest', slots: [{ id: 104, count: 3 }].concat(new Array(26).fill(null)) });
  relayPendingEvents(activePeers);
  const guestNetherChest = guestWorld._dimStores.nether.blockEntities.get('10,60,10');
  assert.ok(guestNetherChest, 'off-dim Nether chest persisted on guest');
  assert.equal(guestNetherChest.slots[0].id, 104);

  // Deleting an open container closes the remote peer's modal cleanly
  hostCtrl.notifyBlockEntityRemoved('overworld', 7, 5, 7);
  relayPendingEvents(activePeers);
  assert.equal(guestWorld.getBlockEntity(7, 5, 7), null);
  assert.ok(guestEnv.uiCounters.closed >= 1, 'deleting open brewing stand closes remote modal');

  // Conflict safety: stale rev rejected; equal rev resolves deterministically by peerId (p_zulu > p_alpha)
  const staleRes = guestCtrl.applyRemoteBlockEntityUpdate({
    dim: 'overworld', x: 2, y: 5, z: 2, rev: 1, peerId: 'p_alpha',
    data: { type: 'chest', slots: new Array(27).fill(null) }
  }, 'p_alpha');
  assert.equal(staleRes.applied, false, 'duplicate/stale same-rev same-peer must be rejected');

  // Simultaneous rev 2 edit from both peers -> p_zulu wins deterministically on BOTH peers!
  const alphaRev2 = {
    dim: 'overworld', x: 2, y: 5, z: 2, rev: 2, peerId: 'p_alpha',
    data: { type: 'chest', slots: [{ id: 4, count: 64 }].concat(new Array(26).fill(null)) }
  };
  const zuluRev2 = {
    dim: 'overworld', x: 2, y: 5, z: 2, rev: 2, peerId: 'p_zulu',
    data: { type: 'chest', slots: [{ id: 102, count: 32 }].concat(new Array(26).fill(null)) }
  };
  hostCtrl.applyRemoteBlockEntityUpdate(alphaRev2, 'p_alpha');
  hostCtrl.applyRemoteBlockEntityUpdate(zuluRev2, 'p_zulu');
  guestCtrl.applyRemoteBlockEntityUpdate(zuluRev2, 'p_zulu');
  guestCtrl.applyRemoteBlockEntityUpdate(alphaRev2, 'p_alpha');

  assert.equal(hostWorld.getBlockEntity(2, 5, 2).slots[0].id, 102, 'host converged to deterministic tie-break winner');
  assert.equal(guestWorld.getBlockEntity(2, 5, 2).slots[0].id, 102, 'guest converged to identical winner');

  // Stale rev 1 rejected when at rev 2
  const lowerRevRes = hostCtrl.applyRemoteBlockEntityUpdate({
    dim: 'overworld', x: 2, y: 5, z: 2, rev: 1, peerId: 'p_zulu',
    data: { type: 'chest', slots: new Array(27).fill(null) }
  }, 'p_zulu');
  assert.equal(lowerRevRes.applied, false);
  assert.equal(lowerRevRes.reason, 'stale_rev');

  // Late-joining peer hydration from exported snapshot
  const snapshot = hostCtrl.exportBlockEntitiesSnapshot(hostWorld);
  assert.ok(snapshot.length >= 2, 'exported snapshot includes chest & sign');
  const hydrated = lateCtrl.handleWelcomeSnapshot({
    dayTime: 0.42,
    dayCount: 7,
    weather: 'snow',
    blockEntities: snapshot
  });
  assert.ok(hydrated.hydratedBlockEntities >= 2);
  assert.equal(lateWorld.getBlockEntity(2, 5, 2).slots[0].id, 102, 'late joiner hydrated chest contents');
  assert.equal(lateWorld.getBlockEntity(4, 5, 4).lines[0], 'Base Camp', 'late joiner hydrated sign text');
  assert.equal(lateEnv.sentEvents.length, 0, 'hydration must NOT echo block_entity_update events');

  hostCtrl.detach();
  guestCtrl.detach();
  lateCtrl.detach();
});

// ---------------------------------------------------------------------------
// 5. Shared Q-Dropped Items & Dual-Pickup Anti-Duplication Race
// ---------------------------------------------------------------------------

await test('5.1 Q-drop spawn replicates to peers with enchants/customName & zero echo loop', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);
  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport });
  const peers = [{ env: hostEnv, ctrl: hostCtrl }, { env: guestEnv, ctrl: guestCtrl }];

  // Host tosses an enchanted sword with Q
  const drop = hostEnv.game.entities.spawnDrop(2.5, 5.5, 2.5, 117, 1, {
    vx: 3.1, vy: 2.0, vz: -1.4,
    pickupDelay: 1.5,
    durability: 1400,
    enchants: { sharpness: 4, unbreaking: 3 },
    customName: 'Friend Blade'
  });

  assert.equal(drop.netId, 'p_host:1', 'assigned globally unique peerId:seq dropId');
  assert.equal(hostEnv.sentEvents.length, 1);
  assert.equal(hostEnv.sentEvents[0].type, 'drop_spawn');

  relayPendingEvents(peers);

  // Guest received the drop without echoing drop_spawn back!
  assert.equal(guestEnv.game.entities.drops.length, 1);
  const gDrop = guestEnv.game.entities.drops[0];
  assert.equal(gDrop.netId, 'p_host:1');
  assert.equal(gDrop.itemId, 117);
  assert.equal(gDrop.durability, 1400);
  assert.equal(gDrop.enchants.sharpness, 4);
  assert.equal(gDrop.customName, 'Friend Blade');
  assert.ok(gDrop.pickupDelay <= 0.25, 'friend catching tossed item gets short catch delay');
  assert.equal(guestEnv.sentEvents.length, 0, 'receiving remote drop_spawn must never echo');

  hostCtrl.detach();
  guestCtrl.detach();
});

await test('5.2 Dual-pickup anti-duplication race (Host + 2 Guests): first claim wins, loser rolls back cleanly', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const hostWorld = createFakeWorld(sb.MC);
  const g1World = createFakeWorld(sb.MC);
  const g2World = createFakeWorld(sb.MC);

  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const g1Env = createMockPeerEnv(sb.MC, { peerId: 'p_g1', name: 'Guest1', isHost: false, world: g1World });
  const g2Env = createMockPeerEnv(sb.MC, { peerId: 'p_g2', name: 'Guest2', isHost: false, world: g2World });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const g1Ctrl = Sync.createController(g1Env.game, { multiplayer: g1Env.mp, transport: g1Env.transport });
  const g2Ctrl = Sync.createController(g2Env.game, { multiplayer: g2Env.mp, transport: g2Env.transport });
  const allPeers = [
    { env: hostEnv, ctrl: hostCtrl },
    { env: g1Env, ctrl: g1Ctrl },
    { env: g2Env, ctrl: g2Ctrl }
  ];

  // Host spawns 1 Diamond (id: 104)
  hostEnv.game.entities.spawnDrop(0.5, 5.2, 0.5, 104, 1, { vx: 0, vy: 0, vz: 0, pickupDelay: 0 });
  relayPendingEvents(allPeers);

  assert.equal(g1Env.game.entities.drops.length, 1);
  assert.equal(g2Env.game.entities.drops.length, 1);

  // RACE! Both Guest 1 and Guest 2 walk over the same drop BEFORE either pickup event arrives!
  const claim1 = g1Ctrl.claimDropPickup('p_host:1', 1, { claimedAt: 5000 });
  const claim2 = g2Ctrl.claimDropPickup('p_host:1', 1, { claimedAt: 5005 });
  assert.equal(claim1.ok, true);
  assert.equal(claim2.ok, true);
  // Temporarily both have 1 diamond locally before network reconciliation
  assert.equal(g1Env.game.player.inventory.countItem(104), 1);
  assert.equal(g2Env.game.player.inventory.countItem(104), 1);

  // Deliver events across Host, Guest 1, and Guest 2
  relayPendingEvents(allPeers);

  // Host locked Guest 1 as authoritative first claim -> Guest 2 rolled back its tentative Diamond!
  const totalDiamonds =
    hostEnv.game.player.inventory.countItem(104) +
    g1Env.game.player.inventory.countItem(104) +
    g2Env.game.player.inventory.countItem(104);

  assert.equal(totalDiamonds, 1, 'ZERO item duplication allowed across all players');
  assert.equal(g1Env.game.player.inventory.countItem(104), 1, 'first claimer (Guest1) keeps the Diamond');
  assert.equal(g2Env.game.player.inventory.countItem(104), 0, 'losing racer (Guest2) rolled back cleanly');
  assert.equal(g2Ctrl.getStats().dropRollbacks, 1, 'rollback telemetry incremented');
  assert.equal(hostEnv.game.entities.drops.length, 0, 'drop removed from host');
  assert.equal(g1Env.game.entities.drops.length, 0, 'drop removed from Guest1');
  assert.equal(g2Env.game.entities.drops.length, 0, 'drop removed from Guest2');

  // Late second pickup attempt on already-claimed drop is rejected
  const lateAttempt = hostCtrl.claimDropPickup('p_host:1', 1);
  assert.equal(lateAttempt.ok, false);
  assert.equal(lateAttempt.reason, 'already_claimed');

  hostCtrl.detach();
  g1Ctrl.detach();
  g2Ctrl.detach();
});

await test('5.3 Drop despawn event removes drop cleanly across peers', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);
  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport });
  const peers = [{ env: hostEnv, ctrl: hostCtrl }, { env: guestEnv, ctrl: guestCtrl }];

  hostEnv.game.entities.spawnDrop(1, 5, 1, 4, 3, { pickupDelay: 0 });
  relayPendingEvents(peers);
  assert.equal(guestEnv.game.entities.drops.length, 1);

  hostCtrl.broadcastDropDespawn('p_host:1', 'overworld', 'expired');
  relayPendingEvents(peers);
  assert.equal(hostEnv.game.entities.drops.length, 0);
  assert.equal(guestEnv.game.entities.drops.length, 0);

  hostCtrl.detach();
  guestCtrl.detach();
});

await test('5.4 Native EntityManager._updateDrops magnetic pickup & void/age despawn sync', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);
  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport });
  const peers = [{ env: hostEnv, ctrl: hostCtrl }, { env: guestEnv, ctrl: guestCtrl }];

  // Spawn drop right at Guest's feet (0.5, 5.2, 0.5)
  hostEnv.game.entities.spawnDrop(0.5, 5.2, 0.5, 102, 5, { vx: 0, vy: 0, vz: 0, pickupDelay: 0 });
  relayPendingEvents(peers);
  assert.equal(guestEnv.game.entities.drops.length, 1);

  // Guest runs native EntityManager._updateDrops right on top of the drop
  guestEnv.game.entities._updateDrops(0.05, guestWorld, guestEnv.game.player, [0.5, 5.0, 0.5], null);
  assert.equal(guestEnv.game.player.inventory.countItem(102), 5, 'guest picked up 5 iron ingots natively');
  relayPendingEvents(peers);
  assert.equal(hostEnv.game.entities.drops.length, 0, 'host removed drop after guest native pickup');

  // Spawn a second drop that ages past maxAge -> emits drop_despawn
  const d2 = hostEnv.game.entities.spawnDrop(9.5, 5.5, 9.5, 4, 2, { vx: 0, vy: 0, vz: 0, pickupDelay: 0 });
  relayPendingEvents(peers);
  assert.equal(guestEnv.game.entities.drops.length, 1);
  d2.age = 301;
  hostEnv.game.entities._updateDrops(0.05, hostWorld, hostEnv.game.player, [0, 5, 0], null);
  relayPendingEvents(peers);
  assert.equal(guestEnv.game.entities.drops.length, 0, 'expired drop despawned on guest');

  hostCtrl.detach();
  guestCtrl.detach();
});

await test('5.5 Direct 2-peer simultaneous equal-timestamp drop claim tie-breaks deterministically', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const wA = createFakeWorld(sb.MC);
  const wB = createFakeWorld(sb.MC);
  const envA = createMockPeerEnv(sb.MC, { peerId: 'p_alpha', name: 'A', isHost: false, world: wA });
  const envB = createMockPeerEnv(sb.MC, { peerId: 'p_beta', name: 'B', isHost: false, world: wB });
  const ctrlA = Sync.createController(envA.game, { multiplayer: envA.mp, transport: envA.transport });
  const ctrlB = Sync.createController(envB.game, { multiplayer: envB.mp, transport: envB.transport });
  const peers = [{ env: envA, ctrl: ctrlA }, { env: envB, ctrl: ctrlB }];

  // Both receive the same drop spawn
  const spawnEv = { type: 'drop_spawn', senderId: 'p_other', payload: { dropId: 'p_other:7', ownerPeerId: 'p_other', dim: 'overworld', x: 1, y: 5, z: 1, vx: 0, vy: 0, vz: 0, itemId: 104, count: 1, pickupDelay: 0 } };
  ctrlA.handleIncomingEvent(spawnEv);
  ctrlB.handleIncomingEvent(spawnEv);

  // Exact same timestamp 9999 -> lexicographically smaller peerId ('p_alpha') wins deterministically!
  ctrlA.claimDropPickup('p_other:7', 1, { claimedAt: 9999 });
  ctrlB.claimDropPickup('p_other:7', 1, { claimedAt: 9999 });
  relayPendingEvents(peers);

  assert.equal(envA.game.player.inventory.countItem(104), 1, 'p_alpha wins deterministic tie-break');
  assert.equal(envB.game.player.inventory.countItem(104), 0, 'p_beta rolls back cleanly');

  ctrlA.detach();
  ctrlB.detach();
});

// ---------------------------------------------------------------------------
// 6. Host-Authoritative Secondary World Physics Broadcasts (Loop-Free)
// ---------------------------------------------------------------------------

await test('6.1 Echo suppression: applyRemoteBlockEdit & withRemoteApply NEVER re-broadcast', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;
  const B = sb.MC.BLOCKS;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);
  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport });

  // Apply a remote Stone block edit on Host & Guest
  hostWorld.applyRemoteBlockEdit('overworld', 3, 10, 3, B.STONE, 0);
  guestWorld.applyRemoteBlockEdit('overworld', 3, 10, 3, B.STONE, 0);

  assert.equal(hostWorld.getBlock(3, 10, 3), B.STONE);
  assert.equal(guestWorld.getBlock(3, 10, 3), B.STONE);
  assert.equal(hostEnv.sentBlocks.length, 0, 'host must NOT echo remote Stone edit');
  assert.equal(guestEnv.sentBlocks.length, 0, 'guest must NOT echo remote Stone edit');
  assert.ok(hostCtrl.getStats().physicsEchoSuppressed >= 1);

  hostCtrl.detach();
  guestCtrl.detach();
});

await test('6.2 Host-authoritative Fluids (Lava + Water -> Obsidian) broadcasts on Host and defers on Guest', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;
  const B = sb.MC.BLOCKS;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);
  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport });

  // Seed lava source at (5, 10, 5) on both worlds using remote apply (clean setup)
  hostCtrl.withRemoteApply(() => hostWorld.setBlock(5, 10, 5, B.LAVA, 0, { recordMod: true }));
  guestCtrl.withRemoteApply(() => guestWorld.setBlock(5, 10, 5, B.LAVA, 0, { recordMod: true }));
  hostEnv.sentBlocks.length = 0;
  guestEnv.sentBlocks.length = 0;

  // Guest places Water next to Lava -> guest defers fluid reaction (no broadcast, no fighting)
  guestWorld.setBlock(6, 10, 5, B.WATER, 0, { recordMod: true });
  sb.MC.Fluids.tick(guestWorld, 0.5, [6, 10, 5]);
  assert.equal(guestEnv.sentBlocks.length, 0, 'guest must NEVER broadcast secondary fluid reactions');
  assert.equal(guestWorld.getBlock(5, 10, 5), B.LAVA, 'guest deferred lava->obsidian reaction to host');

  // Host receives guest's Water block edit via applyRemoteBlockEdit!
  // Host must NOT echo the Water at (6,10,5), and MUST resolve Lava->Obsidian at (5,10,5) and broadcast Obsidian!
  hostWorld.applyRemoteBlockEdit('overworld', 6, 10, 5, B.WATER, 0);
  assert.equal(hostWorld.getBlock(5, 10, 5), B.OBSIDIAN, 'host converted lava source to obsidian');
  const obsidianEdit = hostEnv.sentBlocks.find((b) => b.x === 5 && b.y === 10 && b.z === 5 && b.id === B.OBSIDIAN);
  assert.ok(obsidianEdit, 'host broadcasted secondary Obsidian block change');
  const echoedWater = hostEnv.sentBlocks.find((b) => b.x === 6 && b.y === 10 && b.z === 5 && b.id === B.WATER);
  assert.equal(echoedWater, undefined, 'host must NOT echo the guest Water block back');

  // Guest applies Host's Obsidian delta cleanly
  guestWorld.applyRemoteBlockEdit(obsidianEdit.dim, obsidianEdit.x, obsidianEdit.y, obsidianEdit.z, obsidianEdit.id, obsidianEdit.meta);
  assert.equal(guestWorld.getBlock(5, 10, 5), B.OBSIDIAN);
  assert.equal(guestEnv.sentBlocks.length, 0);

  hostCtrl.detach();
  guestCtrl.detach();
});

await test('6.3 Host-authoritative Falling Sand, Sponge, TNT & Coalescing + Host Migration activation', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;
  const B = sb.MC.BLOCKS;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);
  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport });

  // Build floor at y=8 and air at y=9..12
  hostCtrl.withRemoteApply(() => {
    for (let y = 9; y <= 14; y++) hostWorld.setBlock(2, y, 2, B.AIR, 0, { recordMod: true });
    hostWorld.setBlock(2, 8, 2, B.STONE, 0, { recordMod: true });
  });
  hostEnv.sentBlocks.length = 0;

  // Guest places Sand in mid-air at (2, 11, 2) -> host receives remote edit -> host drops Sand to (2, 9, 2) and broadcasts AIR + SAND!
  hostWorld.applyRemoteBlockEdit('overworld', 2, 11, 2, B.SAND, 0);
  for (let step = 0; step < 30; step++) {
    hostWorld.tick(0.05, [2, 10, 2], hostEnv.game.entities, null);
  }
  assert.equal(hostWorld.getBlock(2, 11, 2), B.AIR, 'sand left original mid-air block on host');
  assert.equal(hostWorld.getBlock(2, 9, 2), B.SAND, 'sand landed at y=9 on host');
  assert.ok(hostEnv.sentBlocks.some((b) => b.x === 2 && b.y === 11 && b.z === 2 && b.id === B.AIR), 'host broadcast sand takeoff AIR');
  assert.ok(hostEnv.sentBlocks.some((b) => b.x === 2 && b.y === 9 && b.z === 2 && b.id === B.SAND), 'host broadcast sand landing SAND');

  // Batch coalescing check: multiple writes to same cell inside one physics scope coalesce into 1 sendBlockChange
  hostEnv.sentBlocks.length = 0;
  hostCtrl._withPhysicsScope(() => {
    hostWorld.setBlock(8, 12, 8, B.DIRT, 0, { recordMod: true });
    hostWorld.setBlock(8, 12, 8, B.COBBLESTONE, 0, { recordMod: true });
    hostWorld.setBlock(8, 12, 8, B.STONE, 0, { recordMod: true });
  });
  const coalesced = hostEnv.sentBlocks.filter((b) => b.x === 8 && b.y === 12 && b.z === 8);
  assert.equal(coalesced.length, 1, 'multiple physics mutations to same block coalesce into 1 broadcast');
  assert.equal(coalesced[0].id, B.STONE);

  // Guest TNT explode is deferred while guest, then activates immediately after Host Migration!
  guestCtrl.withRemoteApply(() => {
    guestWorld.setBlock(4, 10, 4, B.DIRT, 0, { recordMod: true });
    guestWorld.setBlock(5, 10, 4, B.DIRT, 0, { recordMod: true });
  });
  guestEnv.sentBlocks.length = 0;
  guestWorld.explode(4.5, 10.5, 4.5, 3.0, guestEnv.game.entities);
  assert.equal(guestWorld.getBlock(4, 10, 4), B.DIRT, 'guest defers TNT crater explosion to host');
  assert.equal(guestEnv.sentBlocks.length, 0);

  // Simulate host migration: Guest promoted to Host!
  guestEnv.mp._setHost(true);
  guestEnv.mp._emitPeerChange({ type: 'host_migrated', hostId: 'p_guest', isHost: true });
  guestWorld.explode(4.5, 10.5, 4.5, 3.0, guestEnv.game.entities);
  assert.equal(guestWorld.getBlock(4, 10, 4), B.AIR, 'newly promoted host executes TNT explosion');
  assert.ok(guestEnv.sentBlocks.some((b) => b.x === 4 && b.y === 10 && b.z === 4 && b.id === B.AIR), 'newly promoted host broadcasts explosion blocks');

  hostCtrl.detach();
  guestCtrl.detach();
});

await test('6.4 Sponge water absorption broadcasts on Host and defers on Guest', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;
  const B = sb.MC.BLOCKS;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);
  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld });

  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostEnv.mp, transport: hostEnv.transport });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestEnv.mp, transport: guestEnv.transport });

  const SPONGE = B.SPONGE || (B.SPONGE = 130);
  const WET_SPONGE = B.WET_SPONGE || (B.WET_SPONGE = 131);

  // Put water beside (10, 10, 10) on both worlds
  hostCtrl.withRemoteApply(() => {
    hostWorld.setBlock(10, 10, 10, SPONGE, 0, { recordMod: true });
    hostWorld.setBlock(11, 10, 10, B.WATER, 0, { recordMod: true });
  });
  guestCtrl.withRemoteApply(() => {
    guestWorld.setBlock(10, 10, 10, SPONGE, 0, { recordMod: true });
    guestWorld.setBlock(11, 10, 10, B.WATER, 0, { recordMod: true });
  });
  hostEnv.sentBlocks.length = 0;
  guestEnv.sentBlocks.length = 0;

  // Guest defers sponge absorption
  const gAbsorbed = sb.MC.BlockPhysics.absorbWaterWithSponge(guestWorld, 10, 10, 10);
  assert.equal(gAbsorbed.absorbed, 0, 'guest defers sponge absorption');
  assert.equal(guestWorld.getBlock(11, 10, 10), B.WATER);
  assert.equal(guestEnv.sentBlocks.length, 0);

  // Host absorbs water & broadcasts AIR + WET_SPONGE
  const hAbsorbed = sb.MC.BlockPhysics.absorbWaterWithSponge(hostWorld, 10, 10, 10);
  assert.ok(hAbsorbed && hAbsorbed.absorbed >= 1, 'host absorbed adjacent water');
  assert.equal(hostWorld.getBlock(11, 10, 10), B.AIR);
  assert.equal(hostWorld.getBlock(10, 10, 10), WET_SPONGE);
  assert.ok(hostEnv.sentBlocks.some((b) => b.x === 11 && b.y === 10 && b.z === 10 && b.id === B.AIR), 'host broadcast absorbed water AIR');
  assert.ok(hostEnv.sentBlocks.some((b) => b.x === 10 && b.y === 10 && b.z === 10 && b.id === WET_SPONGE), 'host broadcast WET_SPONGE');

  hostCtrl.detach();
  guestCtrl.detach();
});

await test('7.1 Zero-edit Multiplayer V2 minigame transport fallback ("coop:" prefix) works end-to-end', () => {
  const sb = loadRuntime();
  const Sync = sb.MC.MPCoopSync;

  const hostWorld = createFakeWorld(sb.MC);
  const guestWorld = createFakeWorld(sb.MC);

  const mgBus = [];
  let guestMgHandler = null;

  const hostMp = {
    isConnected: () => true,
    isHost: () => true,
    getPeerId: () => 'p_host',
    getStatus: () => ({ connected: true, isHost: true, playerId: 'p_host', playerName: 'Host' }),
    getRemotePlayers: () => [{ peerId: 'p_guest', dimension: 'overworld' }],
    broadcastMinigame: (subType, data) => { mgBus.push({ peerId: 'p_host', subType, payload: data }); return true; },
    onMinigame: () => () => {}
  };
  const guestMp = {
    isConnected: () => true,
    isHost: () => false,
    getPeerId: () => 'p_guest',
    getStatus: () => ({ connected: true, isHost: false, playerId: 'p_guest', playerName: 'Guest' }),
    getRemotePlayers: () => [{ peerId: 'p_host', dimension: 'overworld' }],
    broadcastMinigame: (subType, data) => { mgBus.push({ peerId: 'p_guest', subType, payload: data }); return true; },
    onMinigame: (fn) => { guestMgHandler = fn; return () => {}; }
  };

  const hostEnv = createMockPeerEnv(sb.MC, { peerId: 'p_host', name: 'Host', isHost: true, world: hostWorld });
  const guestEnv = createMockPeerEnv(sb.MC, { peerId: 'p_guest', name: 'Guest', isHost: false, world: guestWorld });

  // No custom transport passed -> automatically uses broadcastMinigame('coop:...') fallback!
  const hostCtrl = Sync.createController(hostEnv.game, { multiplayer: hostMp });
  const guestCtrl = Sync.createController(guestEnv.game, { multiplayer: guestMp });

  hostEnv.game.weather = 'snow';
  hostEnv.game.dayTime = 0.8;
  hostCtrl.broadcastClockState(true);
  assert.equal(mgBus.length, 1);
  assert.equal(mgBus[0].subType, 'coop:clock_sync');

  // Deliver via guest's onMinigame listener
  guestMgHandler(mgBus.shift());
  assert.equal(guestEnv.game.weather, 'snow');
  assert.ok(Math.abs(guestEnv.game.dayTime - 0.8) < 1e-6);

  hostCtrl.detach();
  guestCtrl.detach();
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log(`\nResults: ${passed} passed, ${failed} failed (total ${passed + failed})`);
if (failed > 0) {
  process.exit(1);
}
