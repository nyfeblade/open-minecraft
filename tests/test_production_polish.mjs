#!/usr/bin/env node
/**
 * OpenVoxel Production Polish Verification Suite
 *
 * Tests:
 *   - src/combat_polish.js (MC.CombatPolish)
 *   - src/atmosphere.js (MC.Atmosphere)
 *
 * Usage: node tests/test_production_polish.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const REGISTRY_PATH = path.join(ROOT, 'src', 'registry.js');
const COMBAT_PATH = path.join(ROOT, 'src', 'combat_polish.js');
const ATMOSPHERE_PATH = path.join(ROOT, 'src', 'atmosphere.js');

// ===========================================================================
// Sandbox Loader + Mock AudioContext & Mock WebGL2 Context
// ===========================================================================

function loadModulesInSandbox() {
  const win = { MC: {} };
  const sandbox = {
    window: win,
    globalThis: win,
    console,
    Math,
    Date,
    Number,
    String,
    Array,
    Object,
    Float32Array,
    Uint8Array,
    Uint16Array,
    Int32Array,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);

  // Load registry.js first so MC.BLOCKS, MC.ITEMS, MC.BIOMES, MC.Registry exist
  vm.runInContext(fs.readFileSync(REGISTRY_PATH, 'utf8'), ctx, { filename: 'src/registry.js' });
  vm.runInContext(fs.readFileSync(COMBAT_PATH, 'utf8'), ctx, { filename: 'src/combat_polish.js' });
  vm.runInContext(fs.readFileSync(ATMOSPHERE_PATH, 'utf8'), ctx, { filename: 'src/atmosphere.js' });

  return win.MC;
}

function createMockAudioContext() {
  const stats = {
    oscillators: [],
    gains: [],
    filters: [],
    delays: [],
  };

  function makeParam(initial = 0) {
    return {
      value: initial,
      setValueAtTime(v) { this.value = v; },
      linearRampToValueAtTime(v) { this.value = v; },
      exponentialRampToValueAtTime(v) { this.value = v; },
      setTargetAtTime(v) { this.value = v; },
    };
  }

  class MockAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = 'running';
      this.destination = { connect() {} };
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    createGain() {
      const node = { gain: makeParam(1), connect() {}, disconnect() {} };
      stats.gains.push(node);
      return node;
    }
    createBiquadFilter() {
      const node = { type: 'lowpass', frequency: makeParam(1000), Q: makeParam(1), connect() {}, disconnect() {} };
      stats.filters.push(node);
      return node;
    }
    createDelay(maxDelay) {
      const node = { maxDelay, delayTime: makeParam(0.3), connect() {}, disconnect() {} };
      stats.delays.push(node);
      return node;
    }
    createOscillator() {
      const node = {
        type: 'sine',
        frequency: makeParam(440),
        started: false,
        stopped: false,
        connect() {},
        start() { this.started = true; },
        stop() { this.stopped = true; },
      };
      stats.oscillators.push(node);
      return node;
    }
  }

  return { ctx: new MockAudioContext(), stats };
}

function createMockWebGL2() {
  const calls = { drawArrays: 0, drawArraysInstanced: 0, programs: 0, textures: 0 };
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    TRIANGLES: 0x0004,
    POINTS: 0x0000,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_2D_ARRAY: 0x8c1a,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812f,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    POLYGON_OFFSET_FILL: 0x8037,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => { calls.programs++; return {}; },
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: () => {},
    useProgram: () => {},
    getUniformLocation: (_p, name) => ({ name }),
    uniform1i: () => {},
    uniform1f: () => {},
    uniform3f: () => {},
    uniform3fv: () => {},
    uniform4f: () => {},
    uniformMatrix4fv: () => {},
    createVertexArray: () => ({}),
    bindVertexArray: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    bufferSubData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribDivisor: () => {},
    createTexture: () => { calls.textures++; return {}; },
    activeTexture: () => {},
    bindTexture: () => {},
    texStorage3D: () => {},
    texSubImage3D: () => {},
    texImage2D: () => {},
    texParameteri: () => {},
    enable: () => {},
    disable: () => {},
    depthMask: () => {},
    blendFunc: () => {},
    polygonOffset: () => {},
    drawArrays: () => { calls.drawArrays++; },
    drawArraysInstanced: () => { calls.drawArraysInstanced++; },
  };
  return { gl, calls };
}

// ===========================================================================
// Lightweight Test Runner
// ===========================================================================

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
    console.error(`        ${err && err.stack ? err.stack : err}`);
  }
}

const MC = loadModulesInSandbox();
const CP = MC.CombatPolish;
const AT = MC.Atmosphere;

console.log('\n=== OpenVoxel Production Polish Test Suite ===\n');

// ===========================================================================
// Hygiene & Exports
// ===========================================================================

test('Build hygiene: no external URLs, </script>, or <link> in new modules', () => {
  for (const file of [COMBAT_PATH, ATMOSPHERE_PATH]) {
    const src = fs.readFileSync(file, 'utf8');
    assert.equal(/https?:\/\//i.test(src), false, `External URL found in ${file}`);
    assert.equal(/<\/script>/i.test(src), false, `</script> found in ${file}`);
    assert.equal(/<link\b/i.test(src), false, `<link> found in ${file}`);
  }
  assert.ok(CP, 'MC.CombatPolish exported');
  assert.ok(AT, 'MC.Atmosphere exported');
  assert.ok(AT.Music, 'MC.Atmosphere.Music exported');
});

// ===========================================================================
// Module 1: MC.CombatPolish Tests
// ===========================================================================

test('Attack cooldown: authentic per-weapon speeds (Sword, Axes, Pickaxe, Shovel, Fist)', () => {
  const I = MC.ITEMS;
  assert.equal(CP.getAttackSpeed(I.DIAMOND_SWORD), 1.6);
  assert.equal(CP.getAttackSpeed(I.WOOD_SWORD), 1.6);
  assert.equal(CP.getAttackSpeed(I.WOOD_AXE), 0.8);
  assert.equal(CP.getAttackSpeed(I.STONE_AXE), 0.8);
  assert.equal(CP.getAttackSpeed(I.IRON_AXE), 0.9);
  assert.equal(CP.getAttackSpeed(I.DIAMOND_AXE), 1.0);
  assert.equal(CP.getAttackSpeed(I.IRON_PICKAXE), 1.2);
  assert.equal(CP.getAttackSpeed(I.DIAMOND_SHOVEL), 1.0);
  assert.equal(CP.getAttackSpeed(null), 4.0);
  assert.equal(CP.getAttackSpeed('fist'), 4.0);
});

test('Attack cooldown: Java damage multiplier formula (0.2 + p^2 * 0.8) & crosshair indicator', () => {
  assert.ok(Math.abs(CP.computeDamageMultiplier(0.0) - 0.2) < 1e-6);
  assert.ok(Math.abs(CP.computeDamageMultiplier(0.5) - 0.4) < 1e-6);
  assert.ok(Math.abs(CP.computeDamageMultiplier(1.0) - 1.0) < 1e-6);

  const ctrl = CP.createController({ initialItem: MC.ITEMS.DIAMOND_SWORD });
  assert.equal(ctrl.getChargeProgress(), 1.0);
  assert.equal(ctrl.getCrosshairState(false).visible, false, 'Crosshair bar hides when full');

  // Spam click resets cooldown
  ctrl.resetCooldown(MC.ITEMS.DIAMOND_SWORD);
  assert.equal(ctrl.getChargeProgress(), 0.0);
  const spamMult = ctrl.getDamageMultiplier();
  assert.ok(Math.abs(spamMult - 0.2) < 1e-6, 'Immediate spam click deals 20% damage');

  const midBar = ctrl.getCrosshairState(true);
  assert.equal(midBar.visible, true);
  assert.equal(midBar.width, 16);
  assert.equal(midBar.height, 4);

  // Recharge halfway (sword cooldown = 1/1.6 = 0.625s)
  ctrl.update(0.3125);
  assert.ok(Math.abs(ctrl.getChargeProgress() - 0.5) < 1e-3);
  assert.ok(Math.abs(ctrl.getDamageMultiplier() - 0.4) < 1e-3);

  // Recharge to full
  ctrl.update(0.4);
  assert.equal(ctrl.getChargeProgress(), 1.0);
  assert.equal(ctrl.getDamageMultiplier(), 1.0);
  assert.equal(ctrl.getCrosshairState(false).visible, false);
});

test('Critical hits: falling vs grounded vs in-water vs on-ladder vs low charge', () => {
  const fallingPlayer = { vy: -0.2, onGround: false, inWater: false, onLadder: false };
  const groundedPlayer = { vy: 0, onGround: true, inWater: false, onLadder: false };
  const waterPlayer = { vy: -0.2, onGround: false, inWater: true, onLadder: false };
  const ladderPlayer = { vy: -0.2, onGround: false, inWater: false, onLadder: true };

  assert.equal(CP.checkCriticalHit(fallingPlayer, 1.0), true);
  assert.equal(CP.checkCriticalHit(fallingPlayer, 0.9), true);
  assert.equal(CP.checkCriticalHit(fallingPlayer, 0.85), false, 'Charge < 0.9 cannot crit');
  assert.equal(CP.checkCriticalHit(groundedPlayer, 1.0), false, 'Grounded player cannot crit');
  assert.equal(CP.checkCriticalHit(waterPlayer, 1.0), false, 'In-water player cannot crit');
  assert.equal(CP.checkCriticalHit(ladderPlayer, 1.0), false, 'On-ladder player cannot crit');

  // Full attack resolution with crit particles & sound hook
  const ctrl = CP.createController({ initialItem: MC.ITEMS.DIAMOND_SWORD });
  const particles = AT.createParticlePool(64);
  let critSoundCount = 0;
  const mockAudio = { playCrit() { critSoundCount++; } };
  const target = { x: 2, y: 64, z: 0, height: 1.8, hp: 20, alive: true };

  const res = ctrl.resolveMeleeAttack({
    player: fallingPlayer,
    target,
    item: MC.ITEMS.DIAMOND_SWORD,
    baseDamage: 7,
    atmosphere: { particles },
    audio: mockAudio,
  });

  assert.equal(res.isCrit, true);
  assert.equal(res.damage, 10.5, '7 * 1.5 = 10.5 crit damage');
  assert.equal(critSoundCount, 1, 'Crit sound hook fired');
  assert.ok(particles.getActiveCount() >= 10, 'Crit burst particles spawned');
});

test('Sprint knockback extra impulse + sprint reset & Sword Sweep AoE targeting', () => {
  const ctrl = CP.createController({ initialItem: MC.ITEMS.IRON_SWORD });
  const sprintingPlayer = { x: 0, y: 64, z: 0, yaw: 0, vx: 0, vy: 0, vz: -5.6, onGround: true, sprinting: true };
  const primary = { x: 0, y: 64, z: -2.0, hp: 20, alive: true, passive: false };

  const sprintRes = ctrl.resolveMeleeAttack({
    player: sprintingPlayer,
    target: primary,
    item: MC.ITEMS.IRON_SWORD,
    baseDamage: 6,
  });
  assert.equal(sprintRes.sprintKnockback, true);
  assert.equal(sprintingPlayer.sprinting, false, 'Sprint resets after sprint-attack');
  assert.ok(Math.hypot(sprintRes.knockback[0], sprintRes.knockback[2]) > 1.7, 'Extra horizontal knockback applied');
  assert.equal(sprintRes.sweepTriggered, false, 'Sprinting does not trigger sword sweep');

  // Recharge to full and test Sword Sweep while standing/walking on ground
  ctrl.update(1.0);
  const walkingPlayer = { x: 0, y: 64, z: 0, yaw: 0, vx: 0, vy: 0, vz: -2.0, onGround: true, sprinting: false };
  const nearHostile = { x: 1.0, y: 64, z: -2.2, hp: 20, alive: true, passive: false };
  const farHostile = { x: 4.0, y: 64, z: -2.0, hp: 20, alive: true, passive: false };
  const nearPassive = { x: -0.8, y: 64, z: -2.0, hp: 10, alive: true, passive: true };
  const particles = AT.createParticlePool(64);

  const sweepRes = ctrl.resolveMeleeAttack({
    player: walkingPlayer,
    target: primary,
    mobs: [primary, nearHostile, farHostile, nearPassive],
    item: MC.ITEMS.IRON_SWORD,
    baseDamage: 6,
    atmosphere: { particles },
  });

  assert.equal(sweepRes.sweepTriggered, true);
  assert.equal(sweepRes.sweepTargets.length, 1, 'Only nearby hostile mob within 1.5 blocks swept');
  assert.equal(sweepRes.sweepTargets[0], nearHostile);
  assert.ok(nearHostile.hp < 20, 'Swept mob took sweeping damage');
  assert.equal(farHostile.hp, 20, 'Out-of-range mob untouched');
  assert.equal(nearPassive.hp, 10, 'Passive mob excluded by default');
  assert.ok(particles.getActiveCount() > 0, 'Crescent sweep particles spawned');
});

test('Shield blocking: frontal 100% negation vs rear hit + axe 5s disable', () => {
  const ctrl = CP.createController();
  // Player at origin facing -Z (yaw = 0 -> fwd = [0, 0, -1])
  const player = { x: 0, y: 64, z: 0, yaw: 0 };
  let blockSounds = 0;
  let durConsumed = 0;
  const audio = { playShieldBlock() { blockSounds++; } };
  const inventory = {
    damageSelectedTool(n) { durConsumed += n; return { broken: false }; },
  };

  assert.equal(ctrl.setShieldInput(true, true), true);
  assert.equal(ctrl.isBlocking, true);
  assert.ok(ctrl.getMovementSpeedMultiplier() < 0.5, 'Blocking slows movement');
  ctrl.update(0.2);
  assert.ok(ctrl.getShieldViewmodelOffset().raise > 0.8, 'Shield raises smoothly');

  // Frontal hit (attacker at z = -3, in front of player)
  const frontRes = ctrl.resolveIncomingHit({
    player,
    damage: 6,
    source: 'mob',
    attackerPos: [0, 64, -3],
    audio,
    inventory,
  });
  assert.equal(frontRes.blocked, true);
  assert.equal(frontRes.damageTaken, 0, '100% damage negated');
  assert.ok(frontRes.attackerKnockback && frontRes.attackerKnockback[2] < 0, 'Attacker knocked back');
  assert.ok(durConsumed > 0, 'Shield durability consumed');
  assert.equal(blockSounds, 1);

  // Rear hit (attacker at z = +3, behind player)
  const rearRes = ctrl.resolveIncomingHit({
    player,
    damage: 6,
    source: 'mob',
    attackerPos: [0, 64, 3],
    audio,
    inventory,
  });
  assert.equal(rearRes.blocked, false, 'Rear hit bypasses shield');
  assert.equal(rearRes.damageTaken, 6);

  // Frontal axe hit disables shield for 5s
  const axeRes = ctrl.resolveIncomingHit({
    player,
    damage: 7,
    source: 'mob',
    attackerPos: [0, 64, -2],
    isAxe: true,
    audio,
    inventory,
  });
  assert.equal(axeRes.blocked, true);
  assert.equal(axeRes.shieldDisabled, true);
  assert.equal(axeRes.shieldDisableRemaining, 5.0);
  assert.equal(ctrl.isBlocking, false);
  assert.equal(ctrl.setShieldInput(true, true), false, 'Cannot raise shield while disabled');

  // Advance 4.5s -> still disabled
  for (let i = 0; i < 45; i++) ctrl.update(0.1);
  assert.equal(ctrl.isShieldDisabled(), true);
  assert.equal(ctrl.setShieldInput(true, true), false);

  // Advance remaining 0.6s -> re-enabled
  for (let i = 0; i < 6; i++) ctrl.update(0.1);
  assert.equal(ctrl.isShieldDisabled(), false);
  assert.equal(ctrl.setShieldInput(true, true), true);
});

test('Bow draw curve, subtle -10% FOV zoom & full-draw critical arrow', () => {
  const ctrl = CP.createController();
  ctrl.setBowInput(true, true);

  // Half draw (0.5s)
  for (let i = 0; i < 10; i++) ctrl.update(0.05);
  assert.ok(Math.abs(ctrl.bowDrawProgress - 0.5) < 1e-3);
  const halfStats = CP.computeArrowStats(ctrl.bowDrawProgress, 0);
  assert.equal(halfStats.isCritArrow, false);

  // Full draw (1.0s total + settle FOV)
  for (let i = 0; i < 20; i++) ctrl.update(0.05);
  assert.equal(ctrl.bowDrawProgress, 1.0);
  const fovMult = ctrl.getFovMultiplier();
  assert.ok(Math.abs(fovMult - 0.90) < 0.015, `Expected ~0.90 FOV mult at full draw, got ${fovMult}`);
  assert.ok(ctrl.getEffectiveFov(70) < 64.0, 'Effective FOV zoomed in by ~10%');

  const particles = AT.createParticlePool(64);
  const fullShot = ctrl.releaseBow({
    origin: [0, 65, 0],
    forward: [0, 0, -1],
    atmosphere: { particles },
  });
  assert.equal(fullShot.fired, true);
  assert.equal(fullShot.isCritArrow, true);
  assert.equal(fullShot.critTrail, true);
  assert.ok(fullShot.speed > halfStats.speed, 'Full draw arrow faster than half draw');
  assert.ok(fullShot.damage > halfStats.damage, 'Full draw arrow deals more damage');
  assert.ok(particles.getActiveCount() > 0, 'Crit star trail spawned');
});

test('Eating / drinking 1.6s completion timer, crunch ticks, burp & damage tilt decay', () => {
  const ctrl = CP.createController();
  const particles = AT.createParticlePool(64);
  let crunchCount = 0;
  let burpCount = 0;
  const audio = {
    playEatCrunch() { crunchCount++; },
    playBurp() { burpCount++; },
  };
  const player = { x: 0, y: 64, z: 0, yaw: 0 };

  ctrl.startConsume(MC.ITEMS.COOKED_BEEF, false);
  let completed = false;
  for (let i = 0; i < 15; i++) {
    const ev = ctrl.update(0.1, { consumeHeld: true, player, audio, atmosphere: { particles } });
    assert.equal(ev.consumeCompleted, false, `Should not finish at ${(i + 1) * 0.1}s`);
  }
  const vmOff = ctrl.getConsumeViewmodelOffset();
  assert.equal(vmOff.active, true);
  assert.ok(crunchCount >= 4, `Expected periodic crunch ticks, got ${crunchCount}`);
  assert.ok(particles.getActiveCount() > 0, 'Mouth crumb particles spawned');

  // Crossing 1.6s completes eating
  const doneEv = ctrl.update(0.15, { consumeHeld: true, player, audio, atmosphere: { particles } });
  completed = doneEv.consumeCompleted;
  assert.equal(completed, true);
  assert.equal(burpCount, 1, 'Burp played on completion');
  assert.equal(ctrl.isConsuming, false);

  // Damage camera roll tilt (±6 deg kick) + exponential decay
  ctrl.triggerDamageFeedback(1, 1.0);
  const kick = ctrl.getDamageCameraState();
  assert.ok(Math.abs(kick.tiltDeg - 6.0) < 1e-6);
  assert.ok(kick.hurtTintAlpha > 0.3);

  ctrl.update(0.2);
  const mid = ctrl.getDamageCameraState();
  assert.ok(mid.tiltDeg > 0 && mid.tiltDeg < kick.tiltDeg, 'Tilt decays smoothly');
  assert.ok(mid.hurtTintAlpha < kick.hurtTintAlpha, 'Hurt tint decays smoothly');

  for (let i = 0; i < 30; i++) ctrl.update(0.1);
  const end = ctrl.getDamageCameraState();
  assert.equal(end.tiltDeg, 0, 'Tilt decays cleanly to 0');
  assert.equal(end.hurtTintAlpha, 0, 'Hurt tint decays cleanly to 0');
});

test('Magnetic XP orbs: splitting, gravity, 7-block attraction, pickup & rising chime pitch', () => {
  const pool = CP.createXPOrbPool(64);
  const parts = Array.from(CP.splitXpValue(12));
  assert.deepEqual(parts, [7, 3, 1, 1]);

  const spawned = pool.spawnXPOrbs(4.0, 65.0, 0.0, 12, { pickupDelay: 0.0, vx: 0, vy: 0, vz: 0 });
  assert.equal(spawned.length, 4);
  assert.equal(pool.getActiveCount(), 4);

  let grantedXp = 0;
  const pitches = [];
  const player = {
    x: 0, y: 64, z: 0, dead: false,
    addXP(val) { grantedXp += val; },
  };

  // Orbs are 4 blocks away (< 7 block magnetic radius) -> verify attraction & collection
  const initialX = spawned[0].x;
  pool.update(0.1, player, null, { groundY: 64, onPickup(ev) { pitches.push(ev.pitch); } });
  assert.ok(spawned[0].x < initialX, 'XP orb accelerates magnetically toward player within 7 blocks');

  // Simulate until all orbs reach player
  for (let i = 0; i < 80 && pool.getActiveCount() > 0; i++) {
    pool.update(0.05, player, null, { groundY: 64, onPickup(ev) { pitches.push(ev.pitch); } });
  }

  assert.equal(pool.getActiveCount(), 0, 'All XP orbs collected');
  assert.equal(grantedXp, 12, 'Exact total XP granted');
  assert.equal(pitches.length, 4);
  assert.ok(pitches[0] >= 0.55 && pitches[pitches.length - 1] <= 1.15, 'Chime pitch within 0.55..1.15');
  assert.ok(pitches[pitches.length - 1] > pitches[0], 'Chime pitch rises across consecutive pickups');

  // Verify WebGL2 mock render & renderBoxes
  pool.spawnXPOrbs(1, 65, 1, 5);
  assert.ok(pool.collectRenderBoxes(1.0).length > 0);
  const { gl, calls } = createMockWebGL2();
  const drawn = pool.render(gl, new Float32Array(16), [1, 0, 0], [0, 1, 0], 1.0);
  assert.ok(drawn > 0);
  assert.equal(calls.drawArraysInstanced, 1);
});

// ===========================================================================
// Module 2: MC.Atmosphere Tests
// ===========================================================================

test('Crack stages (0..9): mapping & strictly monotonic pixel density progression', () => {
  assert.equal(AT.getCrackStage(-0.1), -1);
  assert.equal(AT.getCrackStage(0.0), 0);
  assert.equal(AT.getCrackStage(0.09), 0);
  assert.equal(AT.getCrackStage(0.10), 1);
  assert.equal(AT.getCrackStage(0.55), 5);
  assert.equal(AT.getCrackStage(0.95), 9);
  assert.equal(AT.getCrackStage(1.0), 9);

  const textures = AT.generateCrackTextures();
  assert.equal(textures.length, 10, 'Generates all 10 stages (0..9)');

  let prevDark = 0;
  let prevTotal = 0;
  for (let s = 0; s < 10; s++) {
    const tex = textures[s];
    assert.equal(tex.stage, s);
    assert.equal(tex.name, `destroy_stage_${s}`);
    assert.equal(tex.width, 16);
    assert.equal(tex.height, 16);
    assert.equal(tex.data.length, 16 * 16 * 4);
    assert.ok(tex.darkPixelCount > prevDark, `Stage ${s} dark pixel count (${tex.darkPixelCount}) > stage ${s - 1} (${prevDark})`);
    assert.ok(tex.pixelCount > prevTotal, `Stage ${s} total crack pixels (${tex.pixelCount}) > stage ${s - 1} (${prevTotal})`);
    prevDark = tex.darkPixelCount;
    prevTotal = tex.pixelCount;
  }

  // Verify WebGL2 overlay draw helper
  const { gl, calls } = createMockWebGL2();
  const ok = AT.renderBlockCrack(gl, new Float32Array(16), 10, 64, -5, 0.72);
  assert.equal(ok, true);
  assert.equal(calls.drawArrays, 1);
});

test('Celestial sky: 8-phase moon cycle, sunrise/sunset glow curve, starfield & 3D clouds at Y=192', () => {
  const expectedNames = [
    'Full Moon', 'Waning Gibbous', 'Third Quarter', 'Waning Crescent',
    'New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous',
  ];
  for (let d = 0; d < 16; d++) {
    const phase = AT.getMoonPhase(d);
    assert.equal(phase.index, d % 8);
    assert.equal(phase.name, expectedNames[d % 8]);
  }

  // Full moon texture has far more bright pixels than New Moon
  const fullMoonTex = AT.generateMoonPhaseTexture(0);
  const newMoonTex = AT.generateMoonPhaseTexture(4);
  let fullBright = 0;
  let newBright = 0;
  for (let i = 0; i < fullMoonTex.data.length; i += 4) {
    if (fullMoonTex.data[i] > 150) fullBright++;
    if (newMoonTex.data[i] > 150) newBright++;
  }
  assert.ok(fullBright > 100 && newBright === 0, 'Full Moon fully lit vs New Moon dark');

  // Sunrise (0.0) and Sunset (0.5) have strong warm twilight glow; Noon (0.25) & Midnight (0.75) low
  const sunrise = AT.getCelestialState(0.0, 0, 0);
  const noon = AT.getCelestialState(0.25, 0, 0);
  const sunset = AT.getCelestialState(0.5, 0, 0);
  const midnight = AT.getCelestialState(0.75, 0, 0);
  const rainySunset = AT.getCelestialState(0.5, 0, 1.0);

  assert.ok(sunrise.twilightGlow > 0.85, `Sunrise glow high (${sunrise.twilightGlow})`);
  assert.ok(sunset.twilightGlow > 0.85, `Sunset glow high (${sunset.twilightGlow})`);
  assert.ok(noon.twilightGlow < 0.05, `Noon glow low (${noon.twilightGlow})`);
  assert.ok(midnight.twilightGlow < 0.05, `Midnight glow low (${midnight.twilightGlow})`);
  assert.ok(rainySunset.twilightGlow < sunset.twilightGlow * 0.4, 'Rain damps twilight glow');
  assert.ok(midnight.starVisibility > 0.9 && noon.starVisibility === 0, 'Stars visible only at night');

  // Deterministic starfield
  const starsA = AT.generateStarfield(120, 10842);
  const starsB = AT.generateStarfield(120, 10842);
  assert.equal(starsA.length, 120);
  assert.deepEqual(starsA[17], starsB[17], 'Deterministic seeded star positions');

  // 3D clouds at Y = 192
  const cloudMesh = AT.buildCloudMeshData();
  assert.equal(cloudMesh.cloudHeight, 192);
  assert.ok(cloudMesh.vertexCount > 100);

  // WebGL2 sky & clouds draw helper
  const { gl, calls } = createMockWebGL2();
  AT.renderSkyAndClouds(gl, new Float32Array(16), 0.75, 2, [0, 70, 0], 0, 12.5);
  assert.ok(calls.drawArrays >= 3, 'Rendered stars, moon, and 3D clouds');
});

test('Biome color blending: smooth transition across sharp biome boundary', () => {
  // Verify all requested biome palettes exist with grass, foliage & water channels
  const requiredBiomes = [
    'plains', 'forest', 'birch_forest', 'taiga', 'swamp', 'savanna',
    'jungle', 'desert', 'snowy', 'badlands', 'meadow', 'cherry', 'lush', 'mushroom', 'ocean',
  ];
  for (const name of requiredBiomes) {
    const g = AT.getBiomeColor(name, 'grass');
    const f = AT.getBiomeColor(name, 'foliage');
    const w = AT.getBiomeColor(name, 'water');
    assert.equal(g.length, 3, `${name} grass`);
    assert.equal(f.length, 3, `${name} foliage`);
    assert.equal(w.length, 3, `${name} water`);
  }

  // Sharp boundary at x = 0: x < 0 is Desert (6), x >= 0 is Jungle (11)
  const getBiomeAt = (x) => (x < 0 ? MC.BIOMES.DESERT : MC.BIOMES.JUNGLE);

  const deepDesert = AT.sampleBlendedBiomeColor(getBiomeAt, -10, 0, 'grass', 2);
  const borderLeft = AT.sampleBlendedBiomeColor(getBiomeAt, -1, 0, 'grass', 2);
  const borderRight = AT.sampleBlendedBiomeColor(getBiomeAt, 0, 0, 'grass', 2);
  const deepJungle = AT.sampleBlendedBiomeColor(getBiomeAt, 10, 0, 'grass', 2);

  // Red channel transitions smoothly from warm Desert (~0.75) to lush Jungle (~0.35)
  assert.ok(deepDesert[0] > borderLeft[0], 'Smooth gradient approaching border from Desert');
  assert.ok(borderLeft[0] > borderRight[0], 'Smooth step across x=0 boundary');
  assert.ok(borderRight[0] > deepJungle[0], 'Smooth gradient leaving border into Jungle');

  // Swamp vs Ocean water tint blending
  const getWaterBiome = (x) => (x < 0 ? 'swamp' : 'ocean');
  const swampWater = AT.sampleBlendedBiomeColor(getWaterBiome, -8, 0, 'water', 2);
  const edgeWater = AT.sampleBlendedBiomeColor(getWaterBiome, 0, 0, 'water', 2);
  const oceanWater = AT.sampleBlendedBiomeColor(getWaterBiome, 8, 0, 'water', 2);
  assert.ok(swampWater[2] < edgeWater[2] && edgeWater[2] < oceanWater[2], 'Smooth water blue channel blend');
});

test('Particle pool: all 11 types, hard cap enforcement (max 400), update, expiry & WebGL2 render', () => {
  const pool = AT.createParticlePool(400);
  const expectedTypes = [
    'block_break', 'crit_star', 'sweep', 'flame', 'smoke',
    'portal', 'heart', 'splash', 'bubble', 'crumb', 'sculk_soul',
  ];

  for (const type of expectedTypes) {
    assert.ok(AT.PARTICLE_PRESETS[type], `Preset exists for ${type}`);
    pool.spawn(type, 0, 65, 0, { maxAge: 0.4 });
  }
  assert.equal(pool.getActiveCount(), expectedTypes.length);

  // Overflow past 400 -> hard cap enforced
  pool.spawnBurst('block_break', 2, 65, 2, 500, { maxAge: 0.5 });
  assert.equal(pool.getActiveCount(), 400, 'Hard cap at 400 particles enforced');

  // Update moves particles & mock WebGL2 renders them
  const world = { isSolid: (_x, y) => y < 64 };
  pool.update(0.1, world);
  const { gl, calls } = createMockWebGL2();
  const drawn = pool.render(gl, new Float32Array(16), [1, 0, 0], [0, 1, 0]);
  assert.equal(drawn, 400);
  assert.equal(calls.drawArraysInstanced, 1);

  // Advance past maxAge -> all expire cleanly
  for (let i = 0; i < 6; i++) pool.update(0.1, world);
  assert.equal(pool.getActiveCount(), 0, 'All expired particles cleared cleanly');
});

test('C418 Music engine: scales per dimension, phrase->rest cycle, volume/mute/visibility & mock Web Audio', () => {
  const { ctx, stats } = createMockAudioContext();
  const music = AT.createMusicEngine({
    audioContext: ctx,
    musicVolume: 0.6,
    phraseDurationMin: 20,
    phraseDurationMax: 20,
    restDurationMin: 45,
    restDurationMax: 45,
  });

  // Scale selection across Overworld, Nether, Deep Dark, The End
  music.setDimension('overworld');
  music.setBiome('plains');
  assert.equal(music.getActiveScale().voice, 'felt_piano');
  assert.ok(['C Lydian', 'F Maj7', 'A min9'].includes(music.getActiveScale().mode));

  music.setDimension('nether');
  assert.equal(music.getActiveScale().voice, 'dark_drone');

  music.setDimension('overworld');
  music.setBiome('deep_dark');
  assert.equal(music.getActiveScale().id, 'deep_dark');

  music.setBiome('plains');
  music.setDimension('end');
  assert.equal(music.getActiveScale().voice, 'crystal_chime');

  // Start in Overworld & simulate a full phrase -> rest -> next phrase cycle
  music.setDimension('overworld');
  music.start();
  // Stop real setInterval immediately so test drives time deterministically via tick()
  if (music._timerId) {
    clearInterval(music._timerId);
    music._timerId = null;
  }

  assert.equal(music.state, 'playing_phrase');
  const firstScale = music.getActiveScale().id;

  // Tick 10 seconds -> synthesizes felt-piano notes via Web Audio oscillators + delay reverb
  for (let i = 0; i < 20; i++) music.tick(0.5);
  assert.ok(stats.oscillators.length >= 2, 'Web Audio oscillators created and started');
  assert.ok(stats.filters.length >= 1, 'Lowpass warmth filter created');
  assert.ok(stats.delays.length >= 1, 'Algorithmic delay reverb created');
  assert.ok(music.getState().notesPlayedCount > 0);

  // Mute & hidden tab prevent note synthesis
  const beforeMuteCount = music.getState().notesPlayedCount;
  music.setMuted(true);
  music.tick(5.0);
  assert.equal(music.getState().notesPlayedCount, beforeMuteCount, 'Muted prevents notes');
  music.setMuted(false);

  music.setTabVisible(false);
  music.tick(5.0);
  assert.equal(music.getState().notesPlayedCount, beforeMuteCount, 'Hidden tab pauses music');
  music.setTabVisible(true);

  // Finish the 20s phrase -> transitions into 45s silent rest
  for (let i = 0; i < 25; i++) music.tick(0.5);
  assert.equal(music.state, 'resting', 'Transitions from phrase to silent rest');
  const restStartNotes = music.getState().notesPlayedCount;

  // During rest, zero notes play
  for (let i = 0; i < 80; i++) music.tick(0.5); // 40s
  assert.equal(music.state, 'resting');
  assert.equal(music.getState().notesPlayedCount, restStartNotes, 'Silent during rest period');

  // Crossing 45s rest starts next phrase with rotated Overworld modal scale
  for (let i = 0; i < 12; i++) music.tick(0.5);
  assert.equal(music.state, 'playing_phrase', 'Returns to playing_phrase after rest');
  assert.notEqual(music.getActiveScale().id, firstScale, 'Rotates modal scale between phrases');

  music.setMusicVolume(0.25);
  assert.equal(music.getState().musicVolume, 0.25);

  music.stop();
  assert.equal(music.state, 'stopped');
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exit(1);
}
