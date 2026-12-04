#!/usr/bin/env node
/**
 * OpenVoxel — Player Walking Kinematics & First-Person Feel Verification
 *
 * Verifies:
 *   1. Continuous walkDist / limbSwing and smoothly damped limbSwingAmount across
 *      walk, sprint, sneak, stop, and airborne jump transitions.
 *   2. Hip-pivoted legs swing in strict opposite phase (lLegRx === -rLegRx) with
 *      strong visible stride amplitude (>= 0.45 rad walking, larger sprinting),
 *      anchoring the top of each leg box to the hip joint while feet sweep forward/back.
 *   3. Shoulder-pivoted arms counter-swing opposite the legs and blend cleanly with
 *      attack swing, bow aim, held tools, and offhand shield blocking.
 *   4. Torso vertical stride bounce, natural bodyYaw follow with head separation,
 *      sneaking lean/drop, and displacement-driven stride for remote & replay actors.
 *   5. Tactile 1P walking feel: view bobbing (bobX, bobY, micro-roll), viewBobbing toggle,
 *      spring-damped landing dip, smooth sprint FOV boost, held-hand figure-8 sync,
 *      stride-phase-synced footstep crossings at the bob-arc nadir, and sprint dust crumbs.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC = path.resolve(__dirname, '..', 'src');

function loadRuntime() {
  const sandbox = {
    console, Math, Date, JSON, Number, String, Boolean, Array, Object,
    Map, Set, RegExp, Error, TypeError, RangeError,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array,
    isNaN, isFinite, parseInt, parseFloat,
    performance: { now: () => 1000 },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test' },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};
  const ctx = vm.createContext(sandbox);

  for (const mod of ['registry.js', 'textures.js', 'inventory.js', 'models.js', 'player.js', 'renderer.js']) {
    const filePath = path.join(SRC, mod);
    if (!fs.existsSync(filePath)) continue;
    vm.runInContext(fs.readFileSync(filePath, 'utf8'), ctx, { filename: mod });
  }
  return sandbox.MC;
}

function createFlatWorld(groundY = 63, groundBlock = 1) {
  return {
    getBlock(x, y, z) {
      return y <= groundY ? groundBlock : 0;
    },
    isSolid(x, y, z) {
      return y <= groundY;
    },
    isWater() { return false; },
    isLava() { return false; },
    getMeta() { return 0; },
    getPackedLight() { return 240; },
    getLight() { return 240; },
    getSkyLight() { return 15; },
    getBlockLight() { return 0; },
  };
}

function mulMat4Pt(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

const MC = loadRuntime();
let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
  }
}

console.log('=== OpenVoxel Walking Animation & First-Person Feel Tests ===');

runTest('1. limbSwing & limbSwingAmount advance smoothly while walking/sprinting/sneaking and damp to 0 at rest', () => {
  const world = createFlatWorld(63, MC.BLOCKS ? MC.BLOCKS.GRASS : 1);
  const player = new MC.Player({ x: 0.5, y: 64.0, z: 0.5, yaw: 0, pitch: 0 });
  const dt = 1 / 60;

  // Settle onto ground
  for (let i = 0; i < 10; i++) player.update(dt, {}, world, null, null, null);
  assert.equal(player.onGround, true);
  assert.equal(player.limbSwing, 0);
  assert.equal(player.limbSwingAmount, 0);

  // Walk forward smoothly for 0.8s
  const walkAmts = [];
  for (let i = 0; i < 48; i++) {
    player.update(dt, { forward: true }, world, null, null, null);
    walkAmts.push(player.limbSwingAmount);
  }
  const walkLimbSwing = player.limbSwing;
  const walkSteadyAmt = player.limbSwingAmount;
  assert.ok(walkLimbSwing > 4.0, `walk limbSwing should advance significantly, got ${walkLimbSwing}`);
  assert.ok(walkSteadyAmt > 0.65 && walkSteadyAmt <= 0.85, `steady walk limbSwingAmount expected ~0.76, got ${walkSteadyAmt}`);
  assert.ok(walkAmts[2] < walkAmts[15] && walkAmts[15] < walkSteadyAmt, 'limbSwingAmount ramps up smoothly');

  // Transition to sprint for 0.8s -> higher limbSwingAmount & continuous limbSwing
  const prevLimbSwing = player.limbSwing;
  for (let i = 0; i < 48; i++) {
    player.update(dt, { forward: true, sprint: true }, world, null, null, null);
  }
  const sprintSteadyAmt = player.limbSwingAmount;
  assert.ok(player.limbSwing > prevLimbSwing + 8.0, 'sprint advances limbSwing faster');
  assert.ok(sprintSteadyAmt > walkSteadyAmt + 0.15, `sprint limbSwingAmount (${sprintSteadyAmt}) must exceed walk (${walkSteadyAmt})`);

  // Sneak for 0.8s -> tighter smaller amplitude
  for (let i = 0; i < 48; i++) {
    player.update(dt, { forward: true, crouch: true }, world, null, null, null);
  }
  const sneakSteadyAmt = player.limbSwingAmount;
  assert.ok(sneakSteadyAmt > 0.2 && sneakSteadyAmt < walkSteadyAmt * 0.6, `sneak limbSwingAmount (${sneakSteadyAmt}) should be tighter than walk`);

  // Stop moving -> smoothly damps to exact 0
  let nonZeroRightAfterStop = false;
  for (let i = 0; i < 90; i++) {
    player.update(dt, {}, world, null, null, null);
    if (i === 1 && player.limbSwingAmount > 0.05) nonZeroRightAfterStop = true;
  }
  assert.ok(nonZeroRightAfterStop, 'limbSwingAmount damps smoothly rather than snapping on frame 1');
  assert.equal(player.limbSwingAmount, 0, 'limbSwingAmount settles cleanly to 0 at rest');
});

runTest('2. Hip-pivoted legs swing in strict opposite phase with visible stride amplitude and zero hip detachment', () => {
  const fakeRenderer = Object.create(MC.Renderer.prototype);
  const world = createFlatWorld(63, 1);
  const player = new MC.Player({ x: 4.5, y: 64.0, z: 4.5, yaw: 0, pitch: 0 });
  const dt = 1 / 60;

  for (let i = 0; i < 5; i++) player.update(dt, {}, world, null, null, null);

  let maxWalkLegRot = 0;
  let maxSprintLegRot = 0;
  let maxRightFootZDelta = 0;
  let minRightFootZDelta = 0;
  let hipDriftMax = 0;

  // Walk and sample across full stride cycles
  for (let i = 0; i < 90; i++) {
    player.update(dt, { forward: true }, world, null, null, null);
    if (i < 20) continue;
    const kin = MC.Renderer.computePlayerLimbKinematics(player, i * dt);
    assert.ok(
      Math.abs(kin.lLegRx + kin.rLegRx) < 1e-6,
      `Grounded legs must be strictly opposite phase: r=${kin.rLegRx}, l=${kin.lLegRx}`
    );
    maxWalkLegRot = Math.max(maxWalkLegRot, Math.abs(kin.rLegRx));

    const parts = MC.Models.buildPlayerParts(player, i * dt, [15, 0], 'steve');
    const pose = fakeRenderer._applyThirdPersonWalkPose(parts, player, i * dt, false);
    assert.ok(pose.rLegMat && pose.lLegMat, 'Walk pose returns hip-pivoted leg matrices');

    // Top of right leg box (local y = +0.5) must stay locked to hip joint (-2px, 12px, 0) in rig space
    const expectedHipX = player.x + (2 / 16) * 0.9375; // yaw=0 -> rotY=PI flips local -X to world +X
    const expectedHipY = player.y + kin.bodyBounce + (12 / 16) * 0.9375;
    const expectedHipZ = player.z;
    const actualHip = mulMat4Pt(pose.rLegMat, 0, 0.5, 0);
    hipDriftMax = Math.max(hipDriftMax, dist3(actualHip, [expectedHipX, expectedHipY, expectedHipZ]));

    // Bottom of right leg box (foot, local y = -0.5) must sweep forward (-Z) and backward (+Z)
    const footWorld = mulMat4Pt(pose.rLegMat, 0, -0.5, 0);
    const dz = footWorld[2] - expectedHipZ;
    maxRightFootZDelta = Math.max(maxRightFootZDelta, dz);
    minRightFootZDelta = Math.min(minRightFootZDelta, dz);
  }

  // Sprint and measure max leg rotation
  for (let i = 0; i < 60; i++) {
    player.update(dt, { forward: true, sprint: true }, world, null, null, null);
    if (i < 15) continue;
    const kin = MC.Renderer.computePlayerLimbKinematics(player, (90 + i) * dt);
    assert.ok(Math.abs(kin.lLegRx + kin.rLegRx) < 1e-6, 'Sprinting legs remain strictly opposite phase');
    maxSprintLegRot = Math.max(maxSprintLegRot, Math.abs(kin.rLegRx));
  }

  assert.ok(hipDriftMax < 1e-5, `Top of leg must stay anchored to hip joint (max drift=${hipDriftMax})`);
  assert.ok(maxWalkLegRot >= 0.45, `Steady walk leg amplitude must be >= 0.45 rad, got ${maxWalkLegRot.toFixed(3)}`);
  assert.ok(maxSprintLegRot > maxWalkLegRot + 0.15, `Sprint leg amplitude (${maxSprintLegRot.toFixed(3)}) must exceed walk (${maxWalkLegRot.toFixed(3)})`);
  assert.ok(minRightFootZDelta < -0.4 && maxRightFootZDelta > 0.4, `Foot must visibly swing both forward (${minRightFootZDelta.toFixed(3)}) and backward (${maxRightFootZDelta.toFixed(3)})`);
});

runTest('3. Arms counter-swing from shoulders opposite legs and blend seamlessly with held tool, swing & shield', () => {
  const fakeRenderer = Object.create(MC.Renderer.prototype);
  const pWalk = {
    x: 0, y: 64, z: 0, yaw: 0, bodyYaw: 0, onGround: true, airBlend: 0,
    limbSwing: 0, // cos(0) = +1 -> right leg +1.4*0.8, left leg -1.4*0.8
    limbSwingAmount: 0.8,
  };
  const kin = MC.Renderer.computePlayerLimbKinematics(pWalk, 0);
  assert.ok(kin.rLegRx > 0.9, 'Right leg swings back (+rx) at cos=1');
  assert.ok(kin.lLegRx < -0.9, 'Left leg swings forward (-rx) at cos=1');
  assert.ok(kin.rArmRx < -0.7, 'Right arm counter-swings forward (-rx) opposite right leg');
  assert.ok(kin.lArmRx > 0.7, 'Left arm counter-swings back (+rx) opposite left leg');
  assert.ok(Math.sign(kin.rArmRx) === -Math.sign(kin.rLegRx), 'Right arm opposite right leg');
  assert.ok(Math.sign(kin.lArmRx) === -Math.sign(kin.lLegRx), 'Left arm opposite left leg');

  // Verify shoulder top stays anchored while arm swings
  const parts = MC.Models.buildPlayerParts(pWalk, 0, [15, 0], 'steve');
  const pose = fakeRenderer._applyThirdPersonWalkPose(parts, pWalk, 0, false);
  const shoulderTop = mulMat4Pt(pose.rightArmMat, 0, 1 / 3, 0); // pivot is 2px below top -> (6-2)/12 = +1/3
  const expectedShoulderY = 64 + kin.bodyBounce + (22 / 16) * 0.9375;
  assert.ok(Math.abs(shoulderTop[1] - expectedShoulderY) < 1e-4, 'Arm pivots cleanly from shoulder joint');

  // Verify attack swing, bow draw, and offhand shield raise still work cleanly on top of walking
  const swordId = (MC.ITEMS && MC.ITEMS.DIAMOND_SWORD) || 125;
  const shieldId = (MC.ITEMS && MC.ITEMS.SHIELD) || 187;
  const pCombat = Object.assign({}, pWalk, {
    heldItemId: swordId,
    attackAnim: 0.5,
    offhandItem: { id: shieldId },
    isBlocking: true,
    blockingHand: 'offhand',
  });
  const kinCombat = MC.Renderer.computePlayerLimbKinematics(pCombat, 0);
  assert.ok(kinCombat.rArmRx < -1.5, 'Attack swing drives right arm forward/up');
  assert.ok(Math.abs(kinCombat.lArmRx - (-0.86)) < 1e-5, 'Offhand shield block raises left arm');

  // Verify 3P held sword remains welded to fist with 0 gap after _applyThirdPersonWalkPose
  const combatParts = MC.Models.buildPlayerParts(Object.assign({}, pCombat, { isBlocking: false }), 0, [15, 0], 'steve');
  const combatPose = fakeRenderer._applyThirdPersonWalkPose(combatParts, pCombat, 0, false);
  const heldParts = fakeRenderer._buildThirdPersonHeldParts(pCombat, combatPose.rightArmMat, [15, 0]);
  const handleWorld = mulMat4Pt(heldParts[0].mat, -0.31, -0.31, 0);
  const fistWorld = mulMat4Pt(combatPose.rightArmMat, 0, -0.40, 0.32);
  assert.ok(dist3(handleWorld, fistWorld) < 1e-5, 'Held sword handle stays welded to animated walking fist');
});

runTest('4. Torso stride bounce, sneaking lean/drop, airborne tuck, bodyYaw separation, and remote/replay actor stride', () => {
  const fakeRenderer = Object.create(MC.Renderer.prototype);
  fakeRenderer._actorWalkState = new Map();

  // Mid-stance (stridePhase = PI/2 -> |sin| = 1) produces subtle ~0.05 vertical torso bounce
  const midStance = {
    x: 0, y: 64, z: 0, yaw: 0, bodyYaw: 0, onGround: true, airBlend: 0,
    limbSwing: (Math.PI * 0.5) / 0.6662,
    limbSwingAmount: 1.0,
  };
  const kinMid = MC.Renderer.computePlayerLimbKinematics(midStance, 0);
  assert.ok(Math.abs(kinMid.bodyBounce - 0.05) < 1e-5, `Expected peak torso bounce ~0.05, got ${kinMid.bodyBounce}`);

  // Sneaking tilts torso forward & lowers hips
  const sneakingKin = MC.Renderer.computePlayerLimbKinematics(Object.assign({}, midStance, { sneaking: true }), 0);
  assert.ok(sneakingKin.torsoRx >= 0.44, `Sneaking tilts torso forward (${sneakingKin.torsoRx})`);

  // Airborne settles legs into subtle mid-air tuck instead of extreme split
  const airKin = MC.Renderer.computePlayerLimbKinematics({
    x: 0, y: 66, z: 0, yaw: 0, bodyYaw: 0, onGround: false, vy: 3.0, airBlend: 1.0,
    limbSwing: 0, limbSwingAmount: 0.1,
  }, 0);
  assert.ok(Math.abs(airKin.rLegRx) < 0.45 && Math.abs(airKin.lLegRx) < 0.45, 'Airborne legs settle into subtle tuck');

  // Natural head-turn separation (bodyYaw stays behind small head turns, follows walking direction)
  const world = createFlatWorld(63, 1);
  const pYaw = new MC.Player({ x: 0.5, y: 64, z: 0.5, yaw: 0 });
  for (let i = 0; i < 5; i++) pYaw.update(1 / 60, {}, world, null, null, null);
  pYaw.look(0.45, 0);
  pYaw.update(1 / 60, {}, world, null, null, null);
  assert.ok(Math.abs(pYaw.yaw - pYaw.bodyYaw) > 0.35, 'Small head turn separates head from torso bodyYaw');
  for (let i = 0; i < 30; i++) pYaw.update(1 / 60, { forward: true }, world, null, null, null);
  assert.ok(Math.abs(pYaw.yaw - pYaw.bodyYaw) < 0.08, 'Walking smoothly aligns bodyYaw with travel direction');

  // Replay actor WITHOUT vx/vz still gets displacement-driven limbSwing & limbSwingAmount!
  let tracked = null;
  for (let f = 0; f < 30; f++) {
    const replayActor = { id: 'replay_actor', x: 0, y: 64, z: -f * 0.072, yaw: 0 };
    tracked = fakeRenderer._resolveActorLocomotion(replayActor, 1 / 60, 'replay_actor');
  }
  assert.ok(tracked.limbSwing > 4.0, `Replay actor limbSwing must advance from displacement, got ${tracked.limbSwing}`);
  assert.ok(tracked.limbSwingAmount > 0.6, `Replay actor limbSwingAmount must ramp up, got ${tracked.limbSwingAmount}`);
  // Stopping the replay actor smoothly damps limbSwingAmount to 0
  for (let f = 0; f < 90; f++) {
    tracked = fakeRenderer._resolveActorLocomotion({ id: 'replay_actor', x: 0, y: 64, z: -29 * 0.072, yaw: 0 }, 1 / 60, 'replay_actor');
  }
  assert.equal(tracked.limbSwingAmount, 0, 'Stopped replay actor damps limbSwingAmount cleanly to 0');
});

runTest('5. 1P view bobbing (bobX, bobY, micro-roll), landing dip, sprint FOV boost, viewBobbing toggle & stride-synced footsteps', () => {
  const world = createFlatWorld(63, MC.BLOCKS ? MC.BLOCKS.GRASS : 1);
  const stepEvents = [];
  const mockAudio = {
    playStep(mat) {
      stepEvents.push({
        walkDist: player.walkDist,
        bobPhase: player.bobPhase,
        bobY: player.bobY,
        cosAbs: Math.abs(Math.cos(player.bobPhase)),
        mat,
      });
    },
  };
  const player = new MC.Player({ x: 0.5, y: 64.0, z: 0.5, yaw: 0, pitch: 0 });
  const dt = 1 / 60;

  for (let i = 0; i < 10; i++) player.update(dt, {}, world, null, mockAudio, null);

  let maxBobX = 0;
  let minBobY = 0;
  let maxBobRollRad = 0;
  let maxHandBobX = 0;

  // Walk ~6 blocks forward (~1.5s)
  for (let i = 0; i < 90; i++) {
    player.update(dt, { forward: true }, world, null, mockAudio, null);
    maxBobX = Math.max(maxBobX, Math.abs(player.bobX));
    minBobY = Math.min(minBobY, player.bobY);
    maxBobRollRad = Math.max(maxBobRollRad, Math.abs(player.bobRoll));
    maxHandBobX = Math.max(maxHandBobX, Math.abs(player.handBobX));
  }

  assert.ok(maxBobX > 0.03 && maxBobX < 0.08, `Walk bobX amplitude (${maxBobX.toFixed(4)}) should be tactile & gentle`);
  assert.ok(minBobY < -0.03 && minBobY > -0.08, `Walk bobY nadir (${minBobY.toFixed(4)}) should dip smoothly`);
  const maxRollDeg = maxBobRollRad * (180 / Math.PI);
  assert.ok(maxRollDeg >= 0.25 && maxRollDeg <= 0.6, `Micro-roll (${maxRollDeg.toFixed(2)} deg) stays subtle and non-nauseating`);
  assert.ok(maxHandBobX > 0.5, `Held-hand bobX (${maxHandBobX.toFixed(3)}) is synced & visibly scaled`);

  // Footsteps must fire at exact stride crossings near the bottom of the bob arc (|cos(bobPhase)| ~ 1)
  assert.ok(stepEvents.length >= 3, `Expected >= 3 stride footsteps over ~6 blocks, got ${stepEvents.length}`);
  for (const ev of stepEvents) {
    assert.ok(ev.cosAbs > 0.96, `Footstep must fire at bottom of bob arc (|cos|=${ev.cosAbs.toFixed(3)})`);
  }

  // Verify camera feel helper applies bobX, bobY, bobRoll, and respects viewBobbing: false
  const solvedCam = { camPos: [0.5, 65.62, 0.5], right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1] };
  const feelOn = MC.Renderer.computeFirstPersonCameraFeel({ player, fovDeg: 75, settings: { viewBobbing: true } }, solvedCam, player.sprintFovOffset);
  const feelOff = MC.Renderer.computeFirstPersonCameraFeel({ player, fovDeg: 75, settings: { viewBobbing: false } }, solvedCam, player.sprintFovOffset);
  assert.ok(Math.abs(feelOn.camPos[0] - (0.5 + player.bobX)) < 1e-6, '1P camera applies lateral bobX');
  assert.ok(Math.abs(feelOn.camPos[1] - (65.62 + player.bobY + player.landDip)) < 1e-6, '1P camera applies vertical bobY + landDip');
  assert.equal(feelOff.bobX, 0, 'viewBobbing: false disables camera bobX');
  assert.equal(feelOff.bobY, 0, 'viewBobbing: false disables camera bobY');
  assert.equal(feelOff.bobRoll, 0, 'viewBobbing: false disables camera micro-roll');

  // Sprint FOV boost eases smoothly into +8..+10 deg and eases back to 0 when stopped
  for (let i = 0; i < 45; i++) player.update(dt, { forward: true, sprint: true }, world, null, mockAudio, null);
  assert.ok(player.sprintFovOffset >= 8.0 && player.sprintFovOffset <= 10.0, `Sprint FOV boost (${player.sprintFovOffset.toFixed(2)} deg) must be in +8..+10 deg`);
  const sprintFeel = MC.Renderer.computeFirstPersonCameraFeel({ player, fovDeg: 75, settings: { viewBobbing: true } }, solvedCam, player.sprintFovOffset);
  assert.ok(sprintFeel.fovDeg >= 83.0 && sprintFeel.fovDeg <= 85.5, `Effective sprint FOV (${sprintFeel.fovDeg.toFixed(2)}) boosts cleanly`);

  // Stop & verify bobbing + sprint FOV damp cleanly to 0
  for (let i = 0; i < 90; i++) player.update(dt, {}, world, null, mockAudio, null);
  assert.equal(player.bobX, 0, 'bobX damps cleanly to 0 at rest');
  assert.equal(player.bobY, 0, 'bobY damps cleanly to 0 at rest');
  assert.equal(player.bobRoll, 0, 'bobRoll damps cleanly to 0 at rest');
  assert.equal(player.sprintFovOffset, 0, 'sprintFovOffset damps cleanly to 0 at rest');

  // Jump & land -> spring-damped downward landing dip scales cleanly and recovers to 0
  player.update(dt, { jump: true }, world, null, mockAudio, null);
  let minLandDip = 0;
  let landed = false;
  for (let i = 0; i < 90; i++) {
    const wasGrounded = player.onGround;
    player.update(dt, {}, world, null, mockAudio, null);
    if (!wasGrounded && player.onGround) landed = true;
    minLandDip = Math.min(minLandDip, player.landDip);
  }
  assert.ok(landed, 'Player completed jump and landed on ground');
  assert.ok(minLandDip < -0.02 && minLandDip >= -0.14, `Landing dip (${minLandDip.toFixed(4)}) must be weighty and clamped`);
  assert.equal(player.landDip, 0, 'Landing dip spring recovers cleanly to 0');

  // Sprint ground dust particles emit when sprinting on solid block
  const fakeRenderer = Object.create(MC.Renderer.prototype);
  fakeRenderer.particles = [];
  fakeRenderer._particleBoxes = [];
  fakeRenderer._ambientEmitAcc = 0;
  fakeRenderer._blockEntityEmitAcc = 0;
  fakeRenderer._sprintDustAcc = 0;
  fakeRenderer._lastLandDipVel = 0;
  const sprintingPlayer = {
    x: 4.5, y: 64.0, z: 4.5, vx: 0, vy: 0, vz: -5.6,
    onGround: true, sprinting: true, flying: false, inWater: false, inLava: false, dead: false,
  };
  for (let i = 0; i < 10; i++) {
    fakeRenderer._updateParticles(dt, { player: sprintingPlayer, world, settings: { particles: true } }, [4.5, 65.62, 4.5]);
  }
  const dustParts = fakeRenderer.particles.filter((p) => p.style === 'sprint_dust');
  assert.ok(dustParts.length >= 2, `Expected sprint dust particles on solid ground, got ${dustParts.length}`);
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
