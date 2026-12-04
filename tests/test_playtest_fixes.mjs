#!/usr/bin/env node
/**
 * OpenVoxel — Regression Suite for 4 Live Playtest Fixes
 *
 * 1. 1st-person & 3rd-person tool grip, swing pivot, bow aim, torch stance, offhand shield rendering
 * 2. Single Sun & Single Moon across Clear -> Rain -> Clear transitions (zero duplicate moons)
 * 3. Distant village Villager + Iron Golem population independent of ambient mob caps + persistence
 * 4. Offhand Shield swap, right-click priority, frontal blocking, offhand durability, arrow reflection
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

function loadRuntime() {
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
    Float32Array,
    Int32Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    ArrayBuffer,
    DataView,
    performance: { now: () => Date.now() },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    window: null,
    self: null,
    document: {
      createElement: () => ({
        width: 16,
        height: 16,
        getContext: () => null,
        style: {}
      })
    },
    MC: {}
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);

  const files = [
    'blocks.js',
    'registry.js',
    'noise.js',
    'worldgen.js',
    'world.js',
    'inventory.js',
    'combat_polish.js',
    'atmosphere.js',
    'entities.js',
    'player.js',
    'renderer.js'
  ];

  for (const f of files) {
    const full = path.join(SRC, f);
    if (!fs.existsSync(full)) continue;
    const code = fs.readFileSync(full, 'utf8');
    vm.runInContext(code, sandbox, { filename: f });
  }
  return sandbox.MC;
}

function transformPoint(xform, vx, vy, vz) {
  const [sx, sy, sz] = xform.size;
  const px = xform.pivot ? xform.pivot[0] : 0;
  const py = xform.pivot ? xform.pivot[1] : 0;
  const pz = xform.pivot ? xform.pivot[2] : 0;

  const cx = Math.cos(xform.rotX || 0), srx = Math.sin(xform.rotX || 0);
  const cy = Math.cos(xform.rotY || 0), sry = Math.sin(xform.rotY || 0);
  const cz = Math.cos(xform.rotZ || 0), srz = Math.sin(xform.rotZ || 0);

  const r00 = cy * cz + sry * srx * srz;
  const r01 = -cy * srz + sry * srx * cz;
  const r02 = sry * cx;
  const r10 = cx * srz;
  const r11 = cx * cz;
  const r12 = -srx;
  const r20 = -sry * cz + cy * srx * srz;
  const r21 = sry * srz + cy * srx * cz;
  const r22 = cy * cx;

  const lx = vx * sx - px;
  const ly = vy * sy - py;
  const lz = vz * sz - pz;

  return [
    xform.pos[0] + px + r00 * lx + r01 * ly + r02 * lz,
    xform.pos[1] + py + r10 * lx + r11 * ly + r12 * lz,
    xform.pos[2] + pz + r20 * lx + r21 * ly + r22 * lz
  ];
}

function makeMockGL() {
  const drawLog = [];
  let activeProgram = null;
  let boundTexture = null;
  let uniformValues = new Map();
  let nextId = 1;

  const gl = {
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    ARRAY_BUFFER: 34962,
    STATIC_DRAW: 35044,
    FLOAT: 5126,
    TEXTURE_2D: 3553,
    TEXTURE0: 33984,
    RGBA: 6408,
    UNSIGNED_BYTE: 5121,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    NEAREST: 9728,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    CLAMP_TO_EDGE: 33071,
    DEPTH_TEST: 2929,
    CULL_FACE: 2884,
    BLEND: 3042,
    SRC_ALPHA: 770,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 771,
    POINTS: 0,
    TRIANGLES: 4,

    createShader: (type) => ({ id: nextId++, type, src: '' }),
    shaderSource: (s, src) => { s.src = src; },
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => ({ id: nextId++, shaders: [] }),
    attachShader: (p, s) => { p.shaders.push(s); },
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    createVertexArray: () => ({ id: nextId++ }),
    bindVertexArray: () => {},
    createBuffer: () => ({ id: nextId++ }),
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    createTexture: () => ({ id: nextId++ }),
    bindTexture: (_t, tex) => { boundTexture = tex; },
    texImage2D: () => {},
    texParameteri: () => {},
    getUniformLocation: (p, name) => ({ prog: p.id, name }),
    useProgram: (p) => { activeProgram = p; },
    activeTexture: () => {},
    uniformMatrix4fv: () => {},
    uniform1i: (loc, v) => { if (loc) uniformValues.set(loc.name, v); },
    uniform1f: (loc, v) => { if (loc) uniformValues.set(loc.name, v); },
    uniform3f: (loc, x, y, z) => { if (loc) uniformValues.set(loc.name, [x, y, z]); },
    uniform3fv: (loc, v) => { if (loc) uniformValues.set(loc.name, Array.from(v)); },
    uniform4f: (loc, r, g, b, a) => { if (loc) uniformValues.set(loc.name, [r, g, b, a]); },
    disable: () => {},
    enable: () => {},
    depthMask: () => {},
    blendFunc: () => {},
    drawArrays: (mode, first, count) => {
      drawLog.push({
        mode,
        count,
        progId: activeProgram ? activeProgram.id : -1,
        texId: boundTexture ? boundTexture.id : -1,
        uSize: uniformValues.get('uSize'),
        uTint: uniformValues.get('uTint') ? uniformValues.get('uTint').slice() : null
      });
    }
  };
  return { gl, drawLog };
}

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

const MC = loadRuntime();
console.log('=== OpenVoxel Playtest Fixes Verification ===');

// ---------------------------------------------------------------------------
// 1. Tool Grip, Swing Pivot, Bow Aim & Offhand Shield Transforms
// ---------------------------------------------------------------------------
runTest('1A. 1st-person tools (pickaxe/axe/shovel/sword/hoe) gripped by bottom handle pointing UP & FORWARD', () => {
  const I = MC.ITEMS;
  const toolIds = [
    I.DIAMOND_PICKAXE || 113,
    I.IRON_AXE || 116,
    I.IRON_SHOVEL || 120,
    I.DIAMOND_SWORD || 125,
    I.IRON_HOE || 185
  ];

  for (const id of toolIds) {
    assert.equal(MC.Renderer.classifyFirstPersonItem(id), 'tool', `Item ${id} classified as tool`);
    const idle = MC.Renderer.computeFirstPersonItemTransform(id, { side: 1, swing: 0 });
    assert.ok(idle.pivot && idle.pivot[0] < 0 && idle.pivot[1] < 0, 'Tool pivots around bottom-left handle');

    const handleIdle = transformPoint(idle, -0.34, -0.34, 0);
    const tipIdle = transformPoint(idle, 0.34, 0.34, 0);
    const axeBladeIdle = transformPoint(idle, -0.19, 0.25, 0);

    assert.ok(handleIdle[0] > 0.35 && handleIdle[1] < -0.25 && handleIdle[2] < -0.5,
      `Handle should be in bottom-right foreground, got ${handleIdle}`);
    assert.ok(tipIdle[1] > handleIdle[1] + 0.35,
      `Blade/head must point UP above handle: tipY=${tipIdle[1]} vs handleY=${handleIdle[1]}`);
    assert.ok(tipIdle[2] < handleIdle[2] - 0.05,
      `Blade/head must point FORWARD (-Z) away from camera: tipZ=${tipIdle[2]} vs handleZ=${handleIdle[2]}`);
    assert.ok(axeBladeIdle[2] < tipIdle[2],
      `Axe/hoe cutting edge must face FORWARD (-Z): bladeZ=${axeBladeIdle[2]} vs shaftTipZ=${tipIdle[2]}`);

    // Mid-swing: tip chops forward and down while handle stays anchored at hand
    const midSwing = MC.Renderer.computeFirstPersonItemTransform(id, { side: 1, swing: 0.25 });
    const tipSwing = transformPoint(midSwing, 0.34, 0.34, 0);
    assert.ok(tipSwing[2] < tipIdle[2] - 0.25,
      `Mid-swing tip must thrust forward (-Z): swingZ=${tipSwing[2]} vs idleZ=${tipIdle[2]}`);
    assert.ok(tipSwing[1] < tipIdle[1] - 0.2,
      `Mid-swing tip must chop downward: swingY=${tipSwing[1]} vs idleY=${tipIdle[1]}`);
  }
});

runTest('1B. 1st-person bow aims forward when charging & offhand shield renders on LEFT and raises on block', () => {
  const bowId = (MC.ITEMS && MC.ITEMS.BOW) || 136;
  const shieldId = (MC.ITEMS && MC.ITEMS.SHIELD) || 187;

  const bowIdle = MC.Renderer.computeFirstPersonItemTransform(bowId, { side: 1, bowPull: 0 });
  const bowDrawn = MC.Renderer.computeFirstPersonItemTransform(bowId, { side: 1, bowPull: 1.0 });
  const bowFront = transformPoint(bowDrawn, -0.35, 0, 0);
  const bowString = transformPoint(bowDrawn, 0.35, 0, 0);
  assert.ok(bowFront[2] < bowString[2] - 0.3, 'Bow front arc must face forward (-Z) and string toward player (+Z)');
  assert.ok(bowDrawn.pos[0] < bowIdle.pos[0], 'Charging bow moves closer to center');
  assert.ok(bowDrawn.pos[1] > bowIdle.pos[1], 'Charging bow raises toward eye line');

  const offIdle = MC.Renderer.computeFirstPersonItemTransform(shieldId, { side: -1, blkMix: 0 });
  const offBlock = MC.Renderer.computeFirstPersonItemTransform(shieldId, { side: -1, blkMix: 1 });
  assert.ok(offIdle.pos[0] < -0.4, `Offhand idle shield must be on left side, got x=${offIdle.pos[0]}`);
  assert.ok(offBlock.pos[0] > offIdle.pos[0] && offBlock.pos[0] < 0, 'Blocking raises offhand shield inward toward left-center');
  assert.ok(offBlock.pos[1] > offIdle.pos[1] + 0.18, 'Blocking raises offhand shield upward');
  assert.ok(offBlock.pos[2] > offIdle.pos[2] + 0.12, 'Blocking brings offhand shield closer to camera');
});

runTest('1C. 3rd-person offhand shield builder generates left-hand shield & raises when blocking', () => {
  const shieldId = (MC.ITEMS && MC.ITEMS.SHIELD) || 187;
  const fakeRenderer = Object.create(MC.Renderer.prototype);
  const basePlayer = {
    x: 10, y: 64, z: 10, yaw: 0, bodyYaw: 0, vx: 0, vz: 0,
    offhandItem: { id: shieldId },
    isBlocking: false,
    blockingHand: null
  };
  const idleParts = fakeRenderer._buildThirdPersonOffhandParts(basePlayer, 1.0, [15, 0], false);
  assert.equal(idleParts.length, 2, '3rd-person offhand shield emits plate + handle');

  const blockingPlayer = Object.assign({}, basePlayer, { isBlocking: true, blockingHand: 'offhand' });
  const blockParts = fakeRenderer._buildThirdPersonOffhandParts(blockingPlayer, 1.0, [15, 0], false);
  assert.equal(blockParts.length, 2);
  // Blocking raises shield higher (Y translation in column-major matrix index 13)
  assert.ok(blockParts[0].mat[13] > idleParts[0].mat[13] + 0.15,
    `3rd-person blocking offhand shield must raise higher: blockY=${blockParts[0].mat[13]} vs idleY=${idleParts[0].mat[13]}`);
});

// ---------------------------------------------------------------------------
// 2. Single Sun & Single Moon across Clear -> Rain -> Clear
// ---------------------------------------------------------------------------
runTest('2A. Renderer and Atmosphere share identical sun/moon orbit & SKY_FS disables duplicate celestials', () => {
  const fakeRenderer = Object.create(MC.Renderer.prototype);
  for (const t of [0.0, 0.12, 0.25, 0.5, 0.75, 0.88]) {
    const rAtmo = fakeRenderer._computeAtmosphere({ dayTime: t, weather: 'clear', dimension: 'overworld', renderDist: 6 });
    const aAtmo = MC.Atmosphere.getCelestialState(t, 1, 0);
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(rAtmo.sunDir[k] - aAtmo.sunDir[k]) < 1e-6,
        `sunDir[${k}] mismatch at t=${t}: renderer=${rAtmo.sunDir[k]} vs atmo=${aAtmo.sunDir[k]}`);
    }
  }
  const rendererSrc = fs.readFileSync(path.join(SRC, 'renderer.js'), 'utf8');
  assert.ok(rendererSrc.includes('uniform float uDrawCelestials;'), 'SKY_FS must declare uDrawCelestials');
  assert.ok(rendererSrc.includes('if (uDrawCelestials > 0.5)'), 'SKY_FS celestials must be gated behind uDrawCelestials');
  assert.ok(rendererSrc.includes('useAtmoCelestials ? 0.0 : 1.0'), 'Renderer must pass uDrawCelestials=0 when MC.Atmosphere is active');
});

runTest('2B. Clear -> Rain -> Clear night renders EXACTLY 1 moon, 0 in full rain, 1 after rain clears', () => {
  const { gl, drawLog } = makeMockGL();
  const vp = new Float32Array(16);
  vp[0] = vp[5] = vp[10] = vp[15] = 1;

  const countCelestialDraws = (startIdx) => {
    const slice = drawLog.slice(startIdx);
    const suns = slice.filter(d => d.mode === gl.TRIANGLES && d.count === 6 && d.uSize === 42.0);
    const moons = slice.filter(d => d.mode === gl.TRIANGLES && d.count === 6 && d.uSize === 32.0);
    return { suns: suns.length, moons: moons.length, moonAlpha: moons[0]?.uTint?.[3] ?? 0 };
  };

  // Clear midnight (dayTime = 0.75)
  let mark = drawLog.length;
  MC.Atmosphere.renderSkyAndClouds(gl, vp, 0.75, 2, [0, 70, 0], 0.0, 10.0);
  const c1 = countCelestialDraws(mark);
  assert.equal(c1.suns, 0, 'No sun at midnight');
  assert.equal(c1.moons, 1, 'Exactly ONE moon on clear night');

  // Full rain midnight (rain = 1.0)
  mark = drawLog.length;
  MC.Atmosphere.renderSkyAndClouds(gl, vp, 0.75, 2, [0, 70, 0], 1.0, 11.0);
  const c2 = countCelestialDraws(mark);
  assert.equal(c2.suns, 0, 'No sun in full rain');
  assert.equal(c2.moons, 0, 'Moon cleanly hidden during full rain');

  // Rain clears back to clear midnight (rain = 0.0)
  mark = drawLog.length;
  MC.Atmosphere.renderSkyAndClouds(gl, vp, 0.75, 2, [0, 70, 0], 0.0, 12.0);
  const c3 = countCelestialDraws(mark);
  assert.equal(c3.suns, 0, 'No sun after rain clears at night');
  assert.equal(c3.moons, 1, 'Exactly ONE moon after rain finishes');

  // Clear noon (dayTime = 0.25)
  mark = drawLog.length;
  MC.Atmosphere.renderSkyAndClouds(gl, vp, 0.25, 2, [0, 70, 0], 0.0, 13.0);
  const c4 = countCelestialDraws(mark);
  assert.equal(c4.suns, 1, 'Exactly ONE sun at clear noon');
  assert.equal(c4.moons, 0, 'No moon at clear noon');
});

// ---------------------------------------------------------------------------
// 3. Distant Village Population Independent of Ambient Mob Caps
// ---------------------------------------------------------------------------
runTest('3A. Distant villages (500+ & 1500+ blocks) populate with Villagers & Iron Golems even when ambient caps are full', () => {
  const world = new MC.World(424242);
  const wg = world.worldGen;
  const em = new MC.EntityManager(world, null);

  // Find two real procedural villages: one >= 500 blocks from origin, one >= 1500 blocks from origin
  function findVillageAtDistance(minDist) {
    for (let r = Math.ceil(minDist / 128); r <= Math.ceil(minDist / 128) + 18; r++) {
      for (let rz = -r; rz <= r; rz++) {
        for (let rx = -r; rx <= r; rx++) {
          if (Math.abs(rx) !== r && Math.abs(rz) !== r) continue;
          const vp = wg._getVillageInRegion(rx, rz);
          if (vp && Math.hypot(vp.wx, vp.wz) >= minDist) return vp;
        }
      }
    }
    return null;
  }

  const v500 = findVillageAtDistance(500);
  const v1500 = findVillageAtDistance(1500);
  assert.ok(v500, 'Should find a procedural village >= 500 blocks from spawn');
  assert.ok(v1500, 'Should find a procedural village >= 1500 blocks from spawn');
  assert.notEqual(`${v500.vcx},${v500.vcz}`, `${v1500.vcx},${v1500.vcz}`);

  // Completely saturate BOTH passive & hostile ambient mob caps near spawn!
  for (let i = 0; i < MC.EntityManager.MAX_PASSIVE_MOBS + 6; i++) {
    em.spawnMob('cow', i * 2, 70, 0);
  }
  for (let i = 0; i < MC.EntityManager.MAX_HOSTILE_MOBS + 4; i++) {
    em.spawnMob('zombie', i * 2, 70, 5);
  }

  // Ensure chunks around v500 are loaded, clear pendingMobSpawns to simulate previously-discarded/already-generated chunks
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      world._ensureChunkGenerated(v500.vcx + dx, v500.vcz + dz);
    }
  }
  world._pendingMobSpawns = [];

  // Teleport player to v500 & tick
  const player1 = { x: v500.wx + 12, y: v500.centerY + 2, z: v500.wz + 12, alive: true };
  em.update(0.05, world, player1, 0.25, null);

  const v500Key = `${v500.vcx},${v500.vcz}`;
  assert.ok(em.populatedVillages.has(v500Key), '500+ block village marked populated on approach');
  const v500Villagers = em.mobs.filter(m => m.alive && m.type === 'villager' && Math.hypot(m.x - v500.wx, m.z - v500.wz) <= 64);
  const v500Golems = em.mobs.filter(m => m.alive && m.type === 'iron_golem' && Math.hypot(m.x - v500.wx, m.z - v500.wz) <= 64);
  assert.ok(v500Villagers.length >= 4, `Expected >=4 villagers at 500+ block village, got ${v500Villagers.length}`);
  assert.ok(v500Golems.length >= 1, `Expected >=1 iron golem at 500+ block village, got ${v500Golems.length}`);

  // Check zero AABB penetration on spawned village mobs
  for (const m of [...v500Villagers, ...v500Golems]) {
    assert.ok(em.isAABBFree(world, m.x, m.y, m.z, m.hw, m.h),
      `Village ${m.type} must spawn in free AABB at (${m.x.toFixed(1)},${m.y.toFixed(1)},${m.z.toFixed(1)})`);
  }

  // Re-ticking around v500 does NOT double-populate
  const countBeforeRevisit = em.mobs.filter(m => m.type === 'villager' || m.type === 'iron_golem').length;
  em._villageCheckTimer = 0;
  em.update(0.05, world, { x: v500.wx + 2, y: v500.centerY + 2, z: v500.wz + 2, alive: true }, 0.25, null);
  const countAfterRevisit = em.mobs.filter(m => m.type === 'villager' || m.type === 'iron_golem').length;
  assert.equal(countAfterRevisit, countBeforeRevisit, 'Re-visiting populated village must not double-spawn');

  // Ambient mobs back at origin (500+ blocks away) should have despawned cleanly
  const ambientRemaining = em.mobs.filter(m => m.type === 'cow' || m.type === 'zombie');
  assert.equal(ambientRemaining.length, 0, 'Distant non-persistent ambient mobs (>96 blocks) must despawn cleanly');

  // Now teleport to v1500 (1500+ blocks away) with saturated ambient cap near v1500
  for (let i = 0; i < MC.EntityManager.MAX_PASSIVE_MOBS + 4; i++) {
    em.spawnMob('sheep', v1500.wx + 10, v1500.centerY + 2, v1500.wz + 10);
  }
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      world._ensureChunkGenerated(v1500.vcx + dx, v1500.vcz + dz);
    }
  }
  world._pendingMobSpawns = [];
  em.update(0.05, world, { x: v1500.wx + 10, y: v1500.centerY + 2, z: v1500.wz + 10, alive: true }, 0.25, null);

  const v1500Key = `${v1500.vcx},${v1500.vcz}`;
  assert.ok(em.populatedVillages.has(v1500Key), '1500+ block village marked populated on approach');
  const v1500Villagers = em.mobs.filter(m => m.alive && m.type === 'villager' && Math.hypot(m.x - v1500.wx, m.z - v1500.wz) <= 64);
  const v1500Golems = em.mobs.filter(m => m.alive && m.type === 'iron_golem' && Math.hypot(m.x - v1500.wx, m.z - v1500.wz) <= 64);
  assert.ok(v1500Villagers.length >= 4, `Expected >=4 villagers at 1500+ block village, got ${v1500Villagers.length}`);
  assert.ok(v1500Golems.length >= 1, `Expected >=1 iron golem at 1500+ block village, got ${v1500Golems.length}`);

  // Verify v500's villagers & iron golems stayed persistent even 1000+ blocks away!
  const v500StillAlive = em.mobs.filter(m => m.alive && m.villageKey === v500Key);
  assert.ok(v500StillAlive.length >= 5, 'Earlier village villagers & golems must remain persistent (never despawn)');

  // Verify exportState / importState round-trips populatedVillages
  const exported = em.exportState();
  const em2 = new MC.EntityManager(world, null);
  em2.importState(exported);
  assert.ok(em2.populatedVillages.has(v500Key) && em2.populatedVillages.has(v1500Key),
    'populatedVillages persists across exportState/importState');
});

// ---------------------------------------------------------------------------
// 4. Offhand Shield Swap, Blocking Priority, Durability & Arrow Reflection
// ---------------------------------------------------------------------------
runTest('4A. F-key offhand swap & save/load serialization preserve offhand Shield', () => {
  const inv = new MC.Inventory();
  const I = MC.ITEMS;
  inv.slots[0] = { id: I.SHIELD, count: 1, durability: 336, maxDurability: 336 };
  inv.slots[1] = { id: I.DIAMOND_SWORD, count: 1, durability: 1561, maxDurability: 1561 };
  inv.selectedSlot = 0;

  assert.equal(inv.swapOffhand(0), true);
  assert.equal(inv.getOffhand().id, I.SHIELD, 'Shield swapped into offhand');
  assert.equal(inv.getSelected(), null, 'Main hand is now empty');

  inv.selectedSlot = 1;
  assert.equal(inv.getSelected().id, I.DIAMOND_SWORD);

  // Serialize/deserialize round-trip
  const saved = inv.serialize();
  const inv2 = new MC.Inventory();
  inv2.deserialize(saved);
  assert.equal(inv2.getOffhand().id, I.SHIELD, 'Offhand Shield persists across inventory save/load');
  assert.equal(inv2.getOffhand().durability, 336);
});

runTest('4B. Right-click priority: Sword+Offhand Shield blocks even looking at stone; Dirt+Offhand Shield places block; Chest interacts', () => {
  const inv = new MC.Inventory();
  const I = MC.ITEMS;
  const B = MC.BLOCKS;
  inv.slots[0] = { id: I.DIAMOND_SWORD, count: 1, durability: 1561, maxDurability: 1561 };
  inv.slots[1] = { id: B.DIRT, count: 16 };
  inv.setOffhand({ id: I.SHIELD, count: 1, durability: 336, maxDurability: 336 });
  inv.selectedSlot = 0;

  const player = new MC.Player({ x: 0, y: 65, z: 0, yaw: 0, pitch: 0, gameMode: 'survival', inventory: inv });

  // 1. Holding Diamond Sword + Offhand Shield while aiming at Stone block -> BLOCKS!
  player.targetHit = { x: 0, y: 65, z: -2, blockId: B.STONE, dist: 2.0 };
  const resSword = player.onRightClickDown(null, null, null, null);
  assert.equal(resSword.action, 'shieldBlock', 'Sword main hand + Shield offhand must block even when targeting non-interactive stone');
  assert.equal(resSword.hand, 'offhand');
  assert.equal(player.isBlocking, true);
  assert.equal(player.blockingHand, 'offhand');
  player.onRightClickUp(null, null, null, null);
  assert.equal(player.isBlocking, false);

  // 2. Holding Diamond Sword + Offhand Shield while aiming at Crafting Table -> interactive block takes priority!
  player.targetHit = { x: 0, y: 65, z: -2, blockId: B.CRAFTING_TABLE, dist: 2.0 };
  const ctxInteractive = player._getShieldBlockContext(player.targetHit);
  assert.equal(ctxInteractive.canBlock, false, 'Interactive block (Crafting Table) must take right-click priority over offhand shield');

  // 3. Holding Dirt block + Offhand Shield while aiming at Stone -> block placement takes priority!
  inv.selectedSlot = 1;
  player.targetHit = { x: 0, y: 65, z: -2, blockId: B.STONE, dist: 2.0 };
  const ctxPlace = player._getShieldBlockContext(player.targetHit);
  assert.equal(ctxPlace.canBlock, false, 'Placeable block in main hand must take priority over offhand shield when aiming at a block');

  // 4. Holding Dirt block + Offhand Shield while aiming at sky (no hit) -> blocks with offhand shield!
  const ctxAir = player._getShieldBlockContext(null);
  assert.equal(ctxAir.canBlock, true, 'Offhand shield blocks when aiming into air');
});

runTest('4C. Offhand Shield blocks frontal damage/arrows, drains ONLY offhand durability, reflects arrow & respects 5s axe disable', () => {
  const inv = new MC.Inventory();
  const I = MC.ITEMS;
  inv.slots[0] = { id: I.DIAMOND_SWORD, count: 1, durability: 1561, maxDurability: 1561 };
  inv.setOffhand({ id: I.SHIELD, count: 1, durability: 336, maxDurability: 336 });
  inv.selectedSlot = 0;

  // yaw = 0 => player faces -Z (fwd = [0, -1]); frontal hit comes from -Z with knockback moving toward +Z
  const player = new MC.Player({ x: 0, y: 65, z: 0, yaw: 0, pitch: 0, gameMode: 'survival', inventory: inv });
  player.onRightClickDown(null, null, null, null);
  assert.equal(player.isBlocking, true);

  let shieldSfxCount = 0;
  const mockAudio = { playShieldBlock: () => { shieldSfxCount++; } };

  // Frontal melee hit (6 damage)
  const hpBefore = player.health;
  player.takeDamage(6, [0, 0, 1], mockAudio, 'zombie');
  assert.equal(player.health, hpBefore, 'Frontal hit blocked for 0 HP damage');
  assert.equal(player.lastHitBlocked, true);
  assert.ok(shieldSfxCount >= 1, 'Shield block SFX played');
  assert.equal(inv.getSelected().durability, 1561, 'Main-hand Diamond Sword durability MUST NOT drain when offhand Shield blocks');
  assert.ok(inv.getOffhand().durability < 336, 'Offhand Shield durability MUST drain on block');

  // Arrow reflection test via EntityManager._updateArrows
  const em = new MC.EntityManager(null, mockAudio);
  player.invulnTimer = 0;
  em.arrows.push({
    x: 0, y: 65.8, z: -0.6,
    vx: 0, vy: 0, vz: 16,
    damage: 4,
    owner: 'skeleton',
    fromPlayer: false,
    alive: true,
    stuck: false,
    age: 0
  });
  em._updateArrows(0.05, null, player, [player.x, player.y, player.z], mockAudio);
  assert.equal(player.health, hpBefore, 'Blocked skeleton arrow deals 0 damage');
  assert.equal(em.arrows.length, 1, 'Blocked arrow is reflected rather than deleted');
  assert.ok(em.arrows[0].vz < 0, `Reflected arrow must bounce back (-Z), got vz=${em.arrows[0].vz}`);
  assert.equal(em.arrows[0].owner, 'player', 'Reflected arrow becomes player-owned');

  // Frontal Axe hit triggers 5-second shield disable!
  player.invulnTimer = 0;
  player.takeDamage(5, [0, 0, 1], mockAudio, 'axe');
  assert.equal(player.isBlocking, false, 'Axe hit drops shield block');
  assert.equal(player.combatPolish.isShieldDisabled(), true, 'Axe hit triggers 5s shield cooldown');
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
