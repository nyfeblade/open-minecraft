#!/usr/bin/env node
/**
 * OpenVoxel Multiplayer Entities, Bosses, Projectiles, PvP Combat & Seamless HUD Test Suite
 * Tests `src/mp_entities_pvp.js` (`MC.MPEntitiesPvP`).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MODULE_PATH = path.join(ROOT, 'src', 'mp_entities_pvp.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error('       ', err && err.stack ? err.stack : err);
  }
}

function loadModule(extraGlobals = {}) {
  const code = fs.readFileSync(MODULE_PATH, 'utf8');
  const sandbox = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Map,
    Set,
    WeakMap,
    isFinite,
    parseInt,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    ...extraGlobals
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = sandbox.MC || {};
  vm.runInNewContext(code, sandbox, { filename: MODULE_PATH });
  return { MC: sandbox.MC, MPEntitiesPvP: sandbox.MC.MPEntitiesPvP, sandbox };
}

function createMockEntityManager() {
  return {
    _nextId: 1,
    world: { dimension: 'overworld' },
    mobs: [],
    arrows: [],
    projectiles: [],
    witherSkulls: [],
    tnts: [],
    spawnMob(type, x, y, z, opts = {}) {
      const isBoss = type === 'ender_dragon' || type === 'wither' || type === 'warden';
      const maxHp = type === 'ender_dragon' ? 200 : (type === 'wither' ? 300 : (type === 'warden' ? 500 : 20));
      const mob = {
        id: this._nextId++,
        type,
        x,
        y,
        z,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: typeof opts.yaw === 'number' ? opts.yaw : 0,
        targetYaw: 0,
        headYaw: 0,
        hp: maxHp,
        maxHp,
        hurtTimer: 0,
        hurtCooldown: 0,
        hurtFlash: 0,
        fireTimer: 0,
        isBoss,
        isBaby: Boolean(opts.isBaby),
        alive: true,
        dying: false,
        deathProgress: 0,
        tamed: Boolean(opts.tamed),
        sitting: Boolean(opts.sitting),
        angry: Boolean(opts.angry),
        sheared: false,
        customName: opts.customName || null,
        walkPhase: 0,
        walkAmp: 0,
        invulnerable: false,
        witherArmor: false,
        anger: type === 'warden' ? 40 : 0,
        sonicCharge: 0,
        dragonPhase: type === 'ender_dragon' ? 'orbit' : undefined,
        profession: type === 'villager' ? 'librarian' : null,
        trades: type === 'villager' ? [{ buy: 'emerald', sell: 'enchanted_book' }] : null
      };
      this.mobs.push(mob);
      return mob;
    }
  };
}

function createMockDom() {
  const elementsById = new Map();
  const listeners = new Map();

  function makeEl(tagName) {
    const el = {
      tagName: String(tagName).toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      style: {},
      children: [],
      parentNode: null,
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        child.parentNode = null;
        if (child.id) elementsById.delete(child.id);
        return child;
      }
    };
    return el;
  }

  const head = makeEl('head');
  const body = makeEl('body');
  const doc = {
    head,
    body,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => elementsById.get(id) || null
  };

  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.get(type).delete(fn);
    },
    dispatch(type, evt) {
      const set = listeners.get(type);
      if (!set) return;
      for (const fn of set) fn(evt);
    },
    listenerCount(type) {
      return listeners.has(type) ? listeners.get(type).size : 0;
    }
  };

  return { doc, win, elementsById };
}

console.log('\nRunning MC.MPEntitiesPvP Test Suite...\n');

// ---------------------------------------------------------------------------
// 1. Static safety & module export checks
// ---------------------------------------------------------------------------
test('1. Module syntax check, exports & build.mjs static safety (no external URLs / script tags)', () => {
  execFileSync(process.execPath, ['--check', MODULE_PATH], { stdio: 'pipe' });
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  assert.equal(/https?:\/\//i.test(src), false, 'Must not contain external http(s):// URLs');
  assert.equal(/<\/script/i.test(src), false, 'Must not contain </script');
  assert.equal(/<link\b/i.test(src), false, 'Must not contain <link');

  const { MPEntitiesPvP } = loadModule();
  assert.ok(MPEntitiesPvP, 'MC.MPEntitiesPvP must be exported');
  const requiredFns = [
    'buildEntitySnapshot',
    'applyEntitySnapshot',
    'isGuestManaged',
    'interpolateEntities',
    'sendMobHit',
    'sendMobInteract',
    'handleHostEntityIntent',
    'getSyncedBossInfo',
    'onHostChanged',
    'checkPvpHit',
    'applyIncomingPvpHit',
    'initHud',
    'destroyHud',
    'setConnectionState',
    'getRemotePlayerVisualState',
    'buildTabListData',
    'formatConnectionPill'
  ];
  for (const fn of requiredFns) {
    assert.equal(typeof MPEntitiesPvP[fn], 'function', `Expected function MC.MPEntitiesPvP.${fn}`);
  }
});

// ---------------------------------------------------------------------------
// 2. Host Snapshot -> Guest Mirror -> 60fps Interpolation -> Entity Removal
// ---------------------------------------------------------------------------
test('2. Host snapshot builds stable netIds for mobs, bosses, projectiles & primed TNT with capping & rounding', () => {
  const { MPEntitiesPvP } = loadModule();
  const host = MPEntitiesPvP.create({ isHost: true });
  const hostEm = createMockEntityManager();

  const dragon = hostEm.spawnMob('ender_dragon', 120.126, 82.456, -110.789);
  dragon.hp = 165.4;
  dragon.dragonPhase = 'strafe';

  const zombie = hostEm.spawnMob('zombie', 4.1234, 64.0, -3.5678);
  zombie.vx = 1.256;
  zombie.fireTimer = 3.0;
  zombie.hurtTimer = 0.42;

  // Far mob outside radius should be culled, while distant boss is ALWAYS included
  hostEm.spawnMob('cow', 250, 64, 250);

  hostEm.arrows.push({ id: 101, x: 5.5, y: 65.2, z: -2.1, vx: 18, vy: 1, vz: 0, owner: 'player', damage: 6, alive: true });
  hostEm.projectiles.push({ id: 102, kind: 'ender_pearl', x: 8, y: 67, z: -4, vx: 10, vy: 4, vz: -2, owner: 'player', alive: true });
  hostEm.projectiles.push({ id: 103, kind: 'trident', x: 9, y: 66, z: -1, vx: 12, vy: 0, vz: 3, owner: 'player', damage: 8, alive: true });
  hostEm.tnts.push({ id: 104, x: 2.345, y: 64.5, z: 1.678, vx: 0.2, vy: 1.5, vz: -0.1, fuse: 2.756, maxFuse: 3.5, alive: true });

  const snap1 = host.buildEntitySnapshot(hostEm, {
    nowMs: 1000,
    players: [{ x: 0, y: 64, z: 0 }],
    maxRadius: 96
  });
  assert.ok(snap1, 'Initial snapshot must be built');
  assert.equal(snap1.seq, 1);
  assert.equal(snap1.mobs.length, 2, 'Boss + nearby zombie included; distant cow culled');
  assert.equal(snap1.projectiles.length, 3, 'Arrow + ender_pearl + trident included');
  assert.equal(snap1.primedTnt.length, 1, 'Primed TNT included');

  const zSnap = snap1.mobs.find((m) => m.type === 'zombie');
  assert.equal(zSnap.x, 4.12);
  assert.equal(zSnap.z, -3.57);
  assert.equal(zSnap.onFire, true);
  assert.equal(zSnap.hurtTimer, 0.42);
  assert.equal(zSnap.netId, zombie.netId);

  const dSnap = snap1.mobs.find((m) => m.type === 'ender_dragon');
  assert.equal(dSnap.isBoss, true);
  assert.equal(dSnap.state, 'strafe');
  assert.equal(snap1.boss.type, 'ender_dragon');
  assert.equal(snap1.boss.hp, 166);
  assert.equal(snap1.boss.maxHp, 200);

  assert.equal(snap1.primedTnt[0].fuse, 2.76);

  // 8Hz throttle check: +50ms returns null, +130ms builds seq 2 with same stable netIds
  assert.equal(host.buildEntitySnapshot(hostEm, { nowMs: 1050 }), null, 'Should throttle within 125ms window');
  const snap2 = host.buildEntitySnapshot(hostEm, { nowMs: 1130, players: [{ x: 0, y: 64, z: 0 }] });
  assert.equal(snap2.seq, 2);
  assert.equal(snap2.mobs.find((m) => m.type === 'zombie').netId, zSnap.netId, 'netId must remain stable across snapshots');
});

test('3. Guest mirror apply, stale seq drop, 60fps smooth interpolation, TNT fuse countdown & vanished entity removal', () => {
  const { MPEntitiesPvP } = loadModule();
  const host = MPEntitiesPvP.create({ isHost: true });
  const guest = MPEntitiesPvP.create({ isHost: false });
  const hostEm = createMockEntityManager();
  const guestEm = createMockEntityManager();

  const zombie = hostEm.spawnMob('zombie', 10, 64, 0, { yaw: 0 });
  const pig = hostEm.spawnMob('pig', 2, 64, 2);
  hostEm.arrows.push({ id: 50, x: 0, y: 66, z: 0, vx: 20, vy: 0, vz: 0, owner: 'skeleton', alive: true });
  hostEm.tnts.push({ id: 51, x: 5, y: 64, z: 5, vx: 0, vy: 0, vz: 0, fuse: 3.0, maxFuse: 3.5, alive: true });

  const snap1 = host.buildEntitySnapshot(hostEm, { nowMs: 1000, force: true });
  const apply1 = guest.applyEntitySnapshot(guestEm, snap1, 1000);
  assert.equal(apply1.applied, true);
  assert.equal(guest.isGuestManaged(), true);
  assert.equal(guestEm._mpGuestManaged, true);
  assert.equal(guestEm.mobs.length, 2);
  assert.equal(guestEm.arrows.length, 1);
  assert.equal(guestEm.tnts.length, 1);

  // Move zombie + yaw on host, advance arrow, drop pig
  zombie.x = 14;
  zombie.yaw = Math.PI / 2;
  hostEm.arrows[0].x = 2;
  hostEm.mobs = hostEm.mobs.filter((m) => m.type !== 'pig');

  const snap2 = host.buildEntitySnapshot(hostEm, { nowMs: 1150, force: true });
  const apply2 = guest.applyEntitySnapshot(guestEm, snap2, 1150);
  assert.equal(apply2.applied, true);
  assert.equal(apply2.mobsRemoved, 1, 'Vanished pig must be removed on guest');
  assert.equal(guestEm.mobs.length, 1);

  // Stale snapshot (seq 1) must be rejected
  const stale = guest.applyEntitySnapshot(guestEm, snap1, 1200);
  assert.equal(stale.applied, false);
  assert.equal(stale.reason, 'stale_seq');

  // 60fps interpolation moves guest zombie smoothly from 10 toward 14 (not instant snap!)
  const gZombie = guestEm.mobs[0];
  assert.equal(gZombie.x, 10, 'Before interpolation, position starts at previous coord');
  guest.interpolateEntities(guestEm, 0.016);
  assert.ok(gZombie.x > 10 && gZombie.x < 14, `Expected smooth intermediate x, got ${gZombie.x}`);
  assert.ok(gZombie.yaw > 0 && gZombie.yaw < Math.PI / 2, `Expected smooth intermediate yaw, got ${gZombie.yaw}`);
  assert.ok(gZombie.walkPhase > 0 && gZombie.walkAmp > 0, 'Walking stride animates from interpolation');

  // After ~20 frames at 60fps, converges close to target & TNT fuse counts down smoothly
  for (let i = 0; i < 20; i++) {
    guest.interpolateEntities(guestEm, 0.016);
  }
  assert.ok(Math.abs(gZombie.x - 14) < 0.15, `Expected convergence near 14, got ${gZombie.x}`);
  assert.ok(guestEm.tnts[0].fuse < 2.75, `Expected TNT fuse countdown, got ${guestEm.tnts[0].fuse}`);
});

test('4. Boss bar sync for Wither, Ender Dragon & Warden across host -> guest, and clearing on death', () => {
  const { MPEntitiesPvP } = loadModule();
  const host = MPEntitiesPvP.create({ isHost: true });
  const guest = MPEntitiesPvP.create({ isHost: false });
  const hostEm = createMockEntityManager();
  const guestEm = createMockEntityManager();

  const wither = hostEm.spawnMob('wither', 0, 75, -20);
  wither.hp = 140;
  wither.witherArmor = true;

  const snap1 = host.buildEntitySnapshot(hostEm, { nowMs: 2000, force: true });
  guest.applyEntitySnapshot(guestEm, snap1, 2000);

  const bossInfo = guest.getSyncedBossInfo(guestEm);
  assert.ok(bossInfo);
  assert.equal(bossInfo.type, 'wither');
  assert.equal(bossInfo.name, 'Wither');
  assert.equal(bossInfo.hp, 140);
  assert.equal(bossInfo.maxHp, 300);
  assert.equal(bossInfo.witherArmor, true);

  // Warden anger & sonicCharge sync
  hostEm.mobs.length = 0;
  const warden = hostEm.spawnMob('warden', 10, 20, 10);
  warden.hp = 420;
  warden.anger = 110;
  warden.sonicCharge = 0.75;

  const snap2 = host.buildEntitySnapshot(hostEm, { nowMs: 2200, force: true });
  guest.applyEntitySnapshot(guestEm, snap2, 2200);
  const wInfo = guest.getSyncedBossInfo(guestEm);
  assert.equal(wInfo.type, 'warden');
  assert.equal(wInfo.hp, 420);
  assert.equal(wInfo.anger, 110);
  assert.equal(wInfo.sonicCharge, 0.75);

  // Boss dies -> next snapshot clears boss bar on guest
  warden.alive = false;
  warden.hp = 0;
  const snap3 = host.buildEntitySnapshot(hostEm, { nowMs: 2400, force: true });
  guest.applyEntitySnapshot(guestEm, snap3, 2400);
  assert.equal(guest.getSyncedBossInfo(guestEm), null, 'Boss bar must clear when boss dies');
});

test('5. Host migration promotes guest to authoritative simulator preserving all netIds with zero despawn or ID collision', () => {
  const { MPEntitiesPvP } = loadModule();
  const oldHost = MPEntitiesPvP.create({ isHost: true });
  const promotedGuest = MPEntitiesPvP.create({ isHost: false });
  const hostEm = createMockEntityManager();
  const guestEm = createMockEntityManager();

  const dragon = hostEm.spawnMob('ender_dragon', 0, 80, 0);
  const creeper = hostEm.spawnMob('creeper', 6, 64, -4);
  hostEm.tnts.push({ id: 70, x: 3, y: 64, z: 3, vx: 0, vy: 0, vz: 0, fuse: 2.2, maxFuse: 3.5, alive: true });

  const snap = oldHost.buildEntitySnapshot(hostEm, { nowMs: 3000, force: true });
  promotedGuest.applyEntitySnapshot(guestEm, snap, 3000);

  const preMigrationIds = guestEm.mobs.map((m) => m.netId).concat(guestEm.tnts.map((t) => t.netId));
  assert.equal(preMigrationIds.length, 3);
  assert.equal(promotedGuest.isGuestManaged(), true);

  // Old host leaves -> promote guest to host!
  const migRes = promotedGuest.onHostChanged(true, guestEm);
  assert.equal(migRes.isHost, true);
  assert.equal(migRes.guestManaged, false);
  assert.equal(migRes.preservedCount, 3);
  assert.equal(promotedGuest.isGuestManaged(), false);
  assert.equal(guestEm._mpGuestManaged, false);
  assert.equal(guestEm.mobs.length, 2, 'No mobs despawned during host migration');
  assert.equal(guestEm.mobs[0]._mpMirrored, false, 'Mirrored flag cleared so local AI resumes');

  const postMigrationIds = guestEm.mobs.map((m) => m.netId).concat(guestEm.tnts.map((t) => t.netId));
  assert.deepEqual(postMigrationIds, preMigrationIds, 'All existing netIds must remain identical');

  // Spawn a brand-new mob on the new host and ensure its netId does not collide
  const newSheep = guestEm.spawnMob('sheep', 1, 64, 1);
  const newSnap = promotedGuest.buildEntitySnapshot(guestEm, { nowMs: 3050 });
  assert.ok(newSnap, 'Promoted host should immediately emit a fresh keyframe snapshot');
  assert.equal(newSnap.full, true);
  assert.ok(newSheep.netId && !preMigrationIds.includes(newSheep.netId), 'Newly spawned mob netId must not collide');
  assert.ok(newSnap.mobs.some((m) => m.netId === dragon.netId));
  assert.ok(newSnap.mobs.some((m) => m.netId === creeper.netId));
});

// ---------------------------------------------------------------------------
// 6. Guest-to-Host Mob Hit & Mob Interact Intents
// ---------------------------------------------------------------------------
test('6. Guest mob hit & mob interact intents execute authoritatively on host (combat, Fire Aspect, tame, shear, milk, breed, trade)', () => {
  const { MPEntitiesPvP } = loadModule();
  const sentIntents = [];
  const guest = MPEntitiesPvP.create({
    isHost: false,
    guestManaged: true,
    sendIntent: (intent) => sentIntents.push(intent)
  });
  const host = MPEntitiesPvP.create({ isHost: true });
  const hostEm = createMockEntityManager();

  const zombie = hostEm.spawnMob('zombie', 5, 64, 0);
  const wolf = hostEm.spawnMob('wolf', 2, 64, 0);
  const sheep = hostEm.spawnMob('sheep', 3, 64, 0);
  const cow = hostEm.spawnMob('cow', 4, 64, 0);
  const villager = hostEm.spawnMob('villager', 6, 64, 0);
  host.assignNetIds(hostEm);

  // Guest sends hit intent with Fire Aspect II
  const hitSend = guest.sendMobHit(zombie.netId, 9, [2.5, 3.0, 0], 'diamond_sword', 2);
  assert.equal(hitSend.ok, true);
  assert.equal(hitSend.sent, true);
  assert.equal(sentIntents.length, 1);

  // Host rejects out-of-range melee hit
  const farRes = host.handleHostEntityIntent(sentIntents[0], 'peer-guest-1', hostEm, {
    peerPos: { x: 100, y: 64, z: 100 }
  });
  assert.equal(farRes.ok, false);
  assert.equal(farRes.reason, 'out_of_range');

  // Host applies valid melee hit
  const hitRes = host.handleHostEntityIntent(sentIntents[0], 'peer-guest-1', hostEm, {
    peerPos: { x: 3, y: 64, z: 0 }
  });
  assert.equal(hitRes.ok, true);
  assert.equal(hitRes.hp, 11);
  assert.equal(hitRes.onFire, true);
  assert.ok(zombie.vx > 0 && zombie.vy >= 3.0, 'Knockback applied on host');

  // Non-host controller must refuse handleHostEntityIntent
  const nonHostRes = guest.handleHostEntityIntent(sentIntents[0], 'peer-guest-1', hostEm);
  assert.equal(nonHostRes.ok, false);
  assert.equal(nonHostRes.reason, 'not_host');

  // Killing blow on host
  zombie.hurtCooldown = 0;
  const killSend = guest.sendMobHit(zombie.netId, 15, [1, 2, 0], 'diamond_sword', 0);
  const killRes = host.handleHostEntityIntent(killSend.intent, 'peer-guest-1', hostEm);
  assert.equal(killRes.ok, true);
  assert.equal(killRes.killed, true);
  assert.equal(zombie.alive, false);

  // Interactions: tame wolf, shear sheep, milk cow, breed cow, trade villager
  const tameSend = guest.sendMobInteract(wolf.netId, 'tame', 164);
  const tameRes = host.handleHostEntityIntent(tameSend.intent, 'peer-guest-1', hostEm);
  assert.equal(tameRes.ok, true);
  assert.equal(wolf.tamed, true);
  assert.equal(wolf.owner, 'peer-guest-1');

  const shearSend = guest.sendMobInteract(sheep.netId, 'shear', 210);
  const shearRes = host.handleHostEntityIntent(shearSend.intent, 'peer-guest-1', hostEm);
  assert.equal(shearRes.ok, true);
  assert.equal(sheep.sheared, true);

  const milkSend = guest.sendMobInteract(cow.netId, 'milk', 139);
  const milkRes = host.handleHostEntityIntent(milkSend.intent, 'peer-guest-1', hostEm);
  assert.equal(milkRes.ok, true);
  assert.equal(milkRes.action, 'milk');

  const breedSend = guest.sendMobInteract(cow.netId, 'breed', 142);
  const breedRes = host.handleHostEntityIntent(breedSend.intent, 'peer-guest-1', hostEm);
  assert.equal(breedRes.ok, true);
  assert.ok(cow.loveTimer > 0);

  const tradeSend = guest.sendMobInteract(villager.netId, 'trade', null);
  const tradeRes = host.handleHostEntityIntent(tradeSend.intent, 'peer-guest-1', hostEm);
  assert.equal(tradeRes.ok, true);
  assert.equal(tradeRes.action, 'trade');
  assert.equal(tradeRes.result.trades.length, 1);
});

// ---------------------------------------------------------------------------
// 7. PvP Melee & Arrow Hit Detection + pvpEnabled Gate
// ---------------------------------------------------------------------------
test('7. PvP melee raycast/cone & projectile AABB hit detection (standing vs crouching) + pvpEnabled:false actionbar block', () => {
  const { MPEntitiesPvP } = loadModule();
  const sentCombat = [];
  const notices = [];
  let pvpFlag = true;

  const mockMp = {
    isPvpEnabled: () => pvpFlag,
    sendCombat: (targetId, damage, kb, meta) => {
      sentCombat.push({ targetId, damage, kb, meta });
      return true;
    }
  };
  const mockUi = {
    showActionbar: (msg) => notices.push(msg)
  };

  const ctrl = MPEntitiesPvP.create({ multiplayer: mockMp, ui: mockUi });
  // OpenVoxel camera convention: yaw=0 looks along -Z
  const attacker = { playerId: 'p1', name: 'Alex', x: 0, y: 64, z: 0, yaw: 0, pitch: 0, dimension: 'overworld' };
  const targetStanding = { playerId: 'p2', name: 'Steve', x: 0, y: 64, z: -2.2, sneaking: false, dimension: 'overworld' };
  const targetOutOfReach = { playerId: 'p3', name: 'Far', x: 0, y: 64, z: -8.0, sneaking: false, dimension: 'overworld' };

  // Melee hit succeeds when PvP is ON
  const meleeHit = ctrl.checkPvpHit(attacker, [attacker, targetStanding, targetOutOfReach], {
    damage: 7,
    weapon: 'iron_sword',
    fireAspect: 1
  });
  assert.equal(meleeHit.hit, true);
  assert.equal(meleeHit.blocked, false);
  assert.equal(meleeHit.targetId, 'p2');
  assert.equal(sentCombat.length, 1);
  assert.equal(sentCombat[0].damage, 7);
  assert.equal(sentCombat[0].meta.fireAspect, 1);

  // Crouching height (1.5 vs 1.8): arrow passing at y = 65.65 hits standing player, misses crouching player!
  const highArrow = { x: 0, y: 65.65, z: -2.2, prevX: 0, prevY: 65.65, prevZ: -1.0, vx: 0, vy: 0, vz: -18, damage: 6, radius: 0.05, ownerId: 'p1' };
  const hitStandingArrow = ctrl.checkPvpHit(attacker, [targetStanding], { mode: 'projectile', projectile: highArrow, send: false });
  assert.equal(hitStandingArrow.hit, true, 'Arrow at y+1.65 hits standing 1.8m player');

  const targetCrouching = { playerId: 'p2', name: 'Steve', x: 0, y: 64, z: -2.2, sneaking: true, dimension: 'overworld' };
  const missCrouchArrow = ctrl.checkPvpHit(attacker, [targetCrouching], { mode: 'projectile', projectile: highArrow, send: false });
  assert.equal(missCrouchArrow.hit, false, 'Arrow at y+1.65 flies over crouching 1.5m player');

  const chestArrow = { x: 0, y: 64.9, z: -2.2, prevX: 0, prevY: 64.9, prevZ: -1.0, vx: 0, vy: 0, vz: -18, damage: 6, radius: 0.1, ownerId: 'p1' };
  const hitCrouchArrow = ctrl.checkPvpHit(attacker, [targetCrouching], { mode: 'projectile', projectile: chestArrow });
  assert.equal(hitCrouchArrow.hit, true);
  assert.equal(hitCrouchArrow.combatEvent.isArrow, true);

  // Turn PvP OFF: melee hit is cleanly blocked with subtle actionbar notice and does NOT sendCombat
  pvpFlag = false;
  const countBefore = sentCombat.length;
  const blockedHit = ctrl.checkPvpHit(attacker, [targetStanding], { damage: 7, nowMs: 5000 });
  assert.equal(blockedHit.hit, true);
  assert.equal(blockedHit.blocked, true);
  assert.equal(blockedHit.reason, 'pvp_disabled');
  assert.equal(blockedHit.notice, 'PvP is disabled in this room');
  assert.equal(sentCombat.length, countBefore, 'sendCombat must NOT be called when PvP is disabled');
  assert.deepEqual(notices, ['PvP is disabled in this room']);
});

// ---------------------------------------------------------------------------
// 8. Incoming PvP Combat: 500ms i-frames, Shield Block, Fire Aspect, Death Chat
// ---------------------------------------------------------------------------
test('8. Incoming PvP hit enforces 500ms i-frames, frontal shield block + recoil + axe disable, Fire Aspect & death messages', () => {
  const { MPEntitiesPvP } = loadModule();
  const chatLogs = [];
  const sounds = [];
  const recoils = [];

  const mockUi = { addChatMessage: (msg, kind) => chatLogs.push({ msg, kind }) };
  const mockAudio = {
    playShieldBlock: () => sounds.push('shield_block'),
    playHurt: () => sounds.push('hurt')
  };
  const ctrl = MPEntitiesPvP.create({ ui: mockUi, audio: mockAudio });

  // Defender faces -Z (yaw = 0)
  const victim = {
    name: 'Steve',
    x: 0,
    y: 64,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    health: 20,
    maxHealth: 20,
    invulnTimer: 0,
    hurtFlash: 0,
    damageTilt: 0,
    fireTimer: 0,
    isBlocking: true,
    dead: false,
    gameMode: 'survival'
  };

  // A. Frontal attack while raising shield -> 0 damage, shield sound, attacker knocked back!
  const frontalBlock = ctrl.applyIncomingPvpHit(victim, {
    attackerId: 'p1',
    attackerName: 'Alex',
    attackerPos: [0, 64, -2], // directly in front (-Z)
    damage: 8,
    knockback: [0, 3, 5],
    weapon: 'diamond_sword'
  }, { nowMs: 1000, onShieldRecoil: (r) => recoils.push(r) });

  assert.equal(frontalBlock.applied, true);
  assert.equal(frontalBlock.blockedByShield, true);
  assert.equal(frontalBlock.damage, 0);
  assert.equal(victim.health, 20);
  assert.equal(sounds[0], 'shield_block');
  assert.equal(recoils.length, 1);
  assert.ok(recoils[0].knockback[2] < 0, 'Attacker recoil knocks attacker back toward -Z');

  // B. Axe hit into frontal shield disables shield for 5s
  const axeBlock = ctrl.applyIncomingPvpHit(victim, {
    attackerId: 'p1',
    attackerName: 'Alex',
    attackerPos: [0, 64, -2],
    damage: 9,
    knockback: [0, 3, 5],
    weapon: 'iron_axe'
  }, { nowMs: 1300 });
  assert.equal(axeBlock.blockedByShield, true);
  assert.equal(axeBlock.shieldDisabled, true);
  assert.equal(victim.shieldDisabled, true);
  assert.equal(victim.isBlocking, false);

  // C. Re-enable shield, attack from BEHIND (+Z) bypasses shield and deals full damage + Fire Aspect!
  victim.shieldDisabled = false;
  victim.isBlocking = true;
  const prevVz = victim.vz;
  const backstab = ctrl.applyIncomingPvpHit(victim, {
    attackerId: 'p1',
    attackerName: 'Alex',
    attackerPos: [0, 64, 2], // behind defender (+Z)
    damage: 8,
    knockback: [0, 3.5, -5],
    weapon: 'diamond_sword',
    fireAspect: 2
  }, { nowMs: 2000 });

  assert.equal(backstab.applied, true);
  assert.equal(backstab.blockedByShield, false);
  assert.equal(victim.health, 12);
  assert.equal(victim.hurtFlash, 1.0);
  assert.notEqual(victim.damageTilt, 0);
  assert.equal(backstab.ignited, true);
  assert.equal(victim.fireTimer, 8.0);
  assert.equal(victim.vz, prevVz - 5, 'Directional knockback delta applied');

  // D. Authentic 500ms invulnerability frames block rapid follow-up at +200ms
  const tooSoon = ctrl.applyIncomingPvpHit(victim, {
    attackerId: 'p1',
    attackerName: 'Alex',
    attackerPos: [0, 64, 2],
    damage: 8
  }, { nowMs: 2200 });
  assert.equal(tooSoon.applied, false);
  assert.equal(tooSoon.reason, 'invulnerable');
  assert.equal(victim.health, 12);

  // E. After 500ms (+550ms), lethal melee hit kills victim with authentic chat message
  const lethalMelee = ctrl.applyIncomingPvpHit(victim, {
    attackerId: 'p1',
    attackerName: 'Alex',
    attackerPos: [0, 64, 2],
    damage: 14,
    weapon: 'diamond_sword'
  }, { nowMs: 2550 });
  assert.equal(lethalMelee.applied, true);
  assert.equal(lethalMelee.died, true);
  assert.equal(victim.dead, true);
  assert.equal(lethalMelee.deathMessage, 'Steve was slain by Alex');
  assert.equal(chatLogs[0].msg, 'Steve was slain by Alex');

  // F. Lethal arrow death message ("was shot by")
  const archerVictim = { name: 'Hero', x: 0, y: 64, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, health: 5, maxHealth: 20, dead: false };
  const lethalArrow = ctrl.applyIncomingPvpHit(archerVictim, {
    attackerId: 'p9',
    attackerName: 'Robin',
    damage: 6,
    isArrow: true,
    source: 'arrow'
  }, { nowMs: 4000 });
  assert.equal(lethalArrow.died, true);
  assert.equal(lethalArrow.deathMessage, 'Hero was shot by Robin');
});

// ---------------------------------------------------------------------------
// 9. Remote Player Visual Polish State Normalization
// ---------------------------------------------------------------------------
test('9. Remote player visual state normalizes crouch, sinusoidal swing curve, offhand shield, hurt flash & burning', () => {
  const { MPEntitiesPvP } = loadModule();

  const standing = MPEntitiesPvP.getRemotePlayerVisualState({
    sneaking: false,
    swingProgress: 0,
    heldItem: 'diamond_sword',
    offhandItem: 'shield',
    isBlocking: false,
    hurtFlash: 0,
    burning: false
  }, 1000);
  assert.equal(standing.crouching, false);
  assert.equal(standing.eyeHeight, 1.62);
  assert.equal(standing.bodyHeight, 1.8);
  assert.equal(standing.nametagAlpha, 1.0);
  assert.equal(standing.hasOffhandShield, true);
  assert.equal(standing.offhandPose, 'shield_idle');
  assert.equal(standing.swingAngle, 0);
  assert.equal(standing.isHurt, false);
  assert.equal(standing.burning, false);

  const combatPose = MPEntitiesPvP.getRemotePlayerVisualState({
    crouching: true,
    swingProgress: 0.25, // sqrt(0.25) = 0.5 -> sin(PI/2) = 1.0 peak swing!
    heldItem: 'netherite_sword',
    offhand: { id: 187, name: 'Shield' },
    isBlocking: true,
    hurtAt: 1100, // 100ms ago at now=1200 -> ~0.71 flash
    fireTimer: 3.5
  }, 1200);
  assert.equal(combatPose.crouching, true);
  assert.equal(combatPose.eyeHeight, 1.35);
  assert.equal(combatPose.bodyHeight, 1.5);
  assert.equal(combatPose.nametagYOffset, 1.88);
  assert.ok(combatPose.nametagAlpha < 0.7, 'Crouching dims nametag');
  assert.ok(Math.abs(combatPose.swingAngle - 1.0) < 0.01, `Expected peak swing curve ~1.0, got ${combatPose.swingAngle}`);
  assert.equal(combatPose.offhandPose, 'blocking');
  assert.equal(combatPose.isHurt, true);
  assert.ok(combatPose.hurtFlash > 0.6 && combatPose.hurtFlash < 0.8);
  assert.equal(combatPose.burning, true);
  assert.ok(combatPose.flameIntensity > 0);
});

// ---------------------------------------------------------------------------
// 10. Tab Player List Data, Connection Pill & DOM Lifecycle
// ---------------------------------------------------------------------------
test('10. Tab player list overlay formatting, P2P/HTTP/Reconnecting pill & DOM lifecycle', () => {
  const { MPEntitiesPvP } = loadModule();

  const status = {
    connected: true,
    roomCode: 'VOXEL7',
    maxPlayers: 8,
    pvpEnabled: false,
    playerId: 'p2',
    playerName: 'GuestBob',
    isHost: false,
    hostId: 'p1',
    players: [
      { playerId: 'p1', name: 'HostAlice', role: 'host' },
      { playerId: 'p3', name: 'Charly', role: 'guest' }
    ]
  };
  const transportStats = {
    transport: 'hybrid',
    connectedPeers: 1,
    totalPeers: 2,
    avgRttMs: 28.4,
    peerStats: {
      p1: { state: 'open', rttMs: 28.4 },
      p3: { state: 'http', rttMs: null }
    }
  };

  const tabData = MPEntitiesPvP.buildTabListData(status, transportStats);
  assert.equal(tabData.roomCode, 'VOXEL7');
  assert.equal(tabData.playerCount, 3);
  assert.equal(tabData.pvpLabel, 'PvP OFF');
  assert.equal(tabData.players[0].name, 'HostAlice', 'Host sorted first');
  assert.equal(tabData.players[0].isHost, true);
  assert.equal(tabData.players[0].transportBadge, 'P2P 28ms');
  assert.equal(tabData.players[0].pingBars, 5);
  const charly = tabData.players.find((p) => p.name === 'Charly');
  assert.equal(charly.transportBadge, 'HTTP');

  // Connection pill states
  const p2pPill = MPEntitiesPvP.formatConnectionPill('connected', { transport: 'p2p', avgRttMs: 24.2, connectedPeers: 2, totalPeers: 2 });
  assert.equal(p2pPill.visible, true);
  assert.equal(p2pPill.tone, 'good');
  assert.equal(p2pPill.label, 'P2P 24ms');

  const httpPill = MPEntitiesPvP.formatConnectionPill('connected', { transport: 'http', avgRttMs: null });
  assert.equal(httpPill.tone, 'http');
  assert.equal(httpPill.label, 'HTTP');

  const reconPill = MPEntitiesPvP.formatConnectionPill('reconnecting', { transport: 'http' });
  assert.equal(reconPill.tone, 'warn');
  assert.equal(reconPill.label, 'Reconnecting...');

  // Mock DOM HUD lifecycle (Tab opens/closes overlay, typing in INPUT does NOT open overlay, destroyHud cleans up)
  const { doc, win, elementsById } = createMockDom();
  const ctrl = MPEntitiesPvP.create();
  const initRes = ctrl.initHud({
    document: doc,
    window: win,
    isInGame: () => true,
    getStatus: () => status,
    multiplayer: { getTransportStats: () => transportStats }
  });
  assert.equal(initRes.mounted, true);

  ctrl.setConnectionState('reconnecting', transportStats);
  const pillEl = elementsById.get('ov-mp-conn-pill');
  assert.ok(pillEl.innerHTML.includes('Reconnecting...'));
  assert.ok(pillEl.className.includes('tone-warn'));

  // Typing in an INPUT ignores Tab
  let prevented = false;
  win.dispatch('keydown', { key: 'Tab', target: { tagName: 'INPUT' }, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
  const tabEl = elementsById.get('ov-mp-tab-overlay');
  assert.notEqual(tabEl.style.display, 'block');

  // In-game Tab opens overlay with room code, Host tag, PvP OFF & P2P 28ms
  win.dispatch('keydown', { key: 'Tab', target: { tagName: 'CANVAS' }, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(tabEl.style.display, 'block');
  assert.ok(tabEl.innerHTML.includes('VOXEL7'));
  assert.ok(tabEl.innerHTML.includes('(Host)'));
  assert.ok(tabEl.innerHTML.includes('PvP OFF'));
  assert.ok(tabEl.innerHTML.includes('P2P 28ms'));

  // Keyup hides overlay
  win.dispatch('keyup', { key: 'Tab' });
  assert.equal(tabEl.style.display, 'none');

  // destroyHud removes DOM elements & listeners cleanly
  ctrl.destroyHud();
  assert.equal(elementsById.size, 0);
  assert.equal(win.listenerCount('keydown'), 0);
});

// ---------------------------------------------------------------------------
// 11. Compact Delta Snapshot & Removal Sync
// ---------------------------------------------------------------------------
test('11. Delta snapshot mode omits unchanged entities, tracks removed netIds & syncs guest cleanly', () => {
  const { MPEntitiesPvP } = loadModule();
  const host = MPEntitiesPvP.create({ isHost: true });
  const guest = MPEntitiesPvP.create({ isHost: false });
  const hostEm = createMockEntityManager();
  const guestEm = createMockEntityManager();

  const cow = hostEm.spawnMob('cow', 0, 64, 0);
  const pig = hostEm.spawnMob('pig', 4, 64, 0);

  // First snapshot is always a full keyframe
  const s1 = host.buildEntitySnapshot(hostEm, { nowMs: 1000, delta: true, force: true });
  assert.equal(s1.full, true);
  assert.equal(s1.mobs.length, 2);
  guest.applyEntitySnapshot(guestEm, s1, 1000);
  assert.equal(guestEm.mobs.length, 2);

  // Move only cow, remove pig -> delta snapshot contains only cow + pig in removed[]
  cow.x = 2.5;
  const pigNetId = pig.netId;
  hostEm.mobs = hostEm.mobs.filter((m) => m !== pig);

  const s2 = host.buildEntitySnapshot(hostEm, { nowMs: 1150, delta: true, force: true });
  assert.equal(s2.full, false);
  assert.equal(s2.mobs.length, 1);
  assert.equal(s2.mobs[0].netId, cow.netId);
  assert.deepEqual(Array.from(s2.removed), [pigNetId]);

  const applied = guest.applyEntitySnapshot(guestEm, s2, 1150);
  assert.equal(applied.applied, true);
  assert.equal(applied.mobsRemoved, 1);
  assert.equal(guestEm.mobs.length, 1);
  assert.equal(guestEm.mobs[0].netId, cow.netId);
});

// ---------------------------------------------------------------------------
// 12. Native EntityManager.damageMob & interactMob delegation
// ---------------------------------------------------------------------------
test('12. Host intent handler delegates to EntityManager.damageMob & interactMob with exact OpenVoxel signatures', () => {
  const { MPEntitiesPvP } = loadModule();
  const host = MPEntitiesPvP.create({ isHost: true });
  const hostEm = createMockEntityManager();
  const calls = [];

  hostEm.damageMob = (mob, dmg, kb, audio, opts) => {
    calls.push({ fn: 'damageMob', netId: mob.netId, dmg, kb, opts });
    mob.hp -= dmg;
    if (opts.fireAspectLevel > 0) mob.fireTimer = opts.fireAspectLevel * 4;
    return true;
  };
  hostEm.interactMob = (mob, player, itemId, audio, opts) => {
    calls.push({ fn: 'interactMob', netId: mob.netId, playerId: player.playerId, itemId, opts });
    mob.customName = opts.customName;
    return { action: 'named', consumed: true, mob };
  };

  const boss = hostEm.spawnMob('ender_dragon', 0, 80, 0);
  host.assignNetIds(hostEm);

  const hitRes = host.handleHostEntityIntent(
    { type: 'mob_hit', netId: boss.netId, damage: 12, knockback: [0, 1, 2], weapon: 'bow', fireAspect: 1, isArrow: true },
    'peer-archer',
    hostEm
  );
  assert.equal(hitRes.ok, true);
  assert.equal(hitRes.hp, 188);
  assert.equal(calls[0].fn, 'damageMob');
  assert.equal(calls[0].opts.isArrow, true);
  assert.equal(calls[0].opts.fireAspectLevel, 1);

  const sheep = hostEm.spawnMob('sheep', 1, 64, 1);
  host.assignNetIds(hostEm);
  const nameRes = host.handleHostEntityIntent(
    { type: 'mob_interact', netId: sheep.netId, action: 'name', itemId: 333, customName: 'jeb_' },
    'peer-builder',
    hostEm
  );
  assert.equal(nameRes.ok, true);
  assert.equal(nameRes.action, 'named');
  assert.equal(sheep.customName, 'jeb_');
  assert.equal(calls[1].fn, 'interactMob');
  assert.equal(calls[1].playerId, 'peer-builder');
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log(`\nResults: ${passed} passed, ${failed} failed (total ${passed + failed})\n`);
if (failed > 0) process.exit(1);
