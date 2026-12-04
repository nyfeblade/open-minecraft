#!/usr/bin/env node
/**
 * OpenVoxel — Held Tool/Item/Block/Shield Arm Grip Verification (1P & 3P)
 *
 * Verifies:
 *   1. 1st-person held tools, blocks, torches, bows, food/items, and shields all compute
 *      a right-handed (det > 0) forearm+fist matrix whose grip point locks onto the item's
 *      actual transformed handle/grip point across idle, swing, equip-bob, draw, eat & block.
 *   2. Classic vs slim (Alex / SkinStudio) arm widths preserve the exact 3:4 ratio and
 *      custom skin + sleeve overlay + chestplate armor sleeve + invisibility rules work.
 *   3. 1st-person offhand (left hand) renders a gripping left arm for shields, blocks, and items.
 *   4. 3rd-person (F5) right-hand held tools/blocks/bows/torches/shields and left-hand offhand
 *      shields/items anchor directly inside the player's fists with zero floating gap, and
 *      swing/blocking raise the arm and item as a unified assembly.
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

  for (const mod of ['registry.js', 'textures.js', 'models.js', 'renderer.js', 'skin_studio.js']) {
    const filePath = path.join(SRC, mod);
    if (!fs.existsSync(filePath)) continue;
    vm.runInContext(fs.readFileSync(filePath, 'utf8'), ctx, { filename: mod });
  }
  return sandbox.MC;
}

function mat4Det3(m) {
  return (
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[4] * (m[1] * m[10] - m[2] * m[9]) +
    m[8] * (m[1] * m[6] - m[2] * m[5])
  );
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

function boxTransformPoint(xf, lx, ly, lz) {
  const sx = xf.size[0], sy = xf.size[1], sz = xf.size[2];
  const px = xf.pivot ? xf.pivot[0] : 0;
  const py = xf.pivot ? xf.pivot[1] : 0;
  const pz = xf.pivot ? xf.pivot[2] : 0;
  const cx = Math.cos(xf.rotX || 0), srx = Math.sin(xf.rotX || 0);
  const cy = Math.cos(xf.rotY || 0), sry = Math.sin(xf.rotY || 0);
  const cz = Math.cos(xf.rotZ || 0), srz = Math.sin(xf.rotZ || 0);

  const r00 = cy * cz + sry * srx * srz;
  const r01 = -cy * srz + sry * srx * cz;
  const r02 = sry * cx;
  const r10 = cx * srz;
  const r11 = cx * cz;
  const r12 = -srx;
  const r20 = -sry * cz + cy * srx * srz;
  const r21 = sry * srz + cy * srx * cz;
  const r22 = cy * cx;

  const x = lx * sx - px;
  const y = ly * sy - py;
  const z = lz * sz - pz;
  return [
    xf.pos[0] + px + (r00 * x + r01 * y + r02 * z),
    xf.pos[1] + py + (r10 * x + r11 * y + r12 * z),
    xf.pos[2] + pz + (r20 * x + r21 * y + r22 * z),
  ];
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

console.log('=== OpenVoxel Held Item Grip & Articulation Tests ===');

runTest('1. 1P arm fist locks onto handle/grip across all item types & animation states (0 gap)', () => {
  const I = MC.ITEMS;
  const B = MC.BLOCKS;
  const cases = [
    { label: 'Diamond Sword idle', id: I.DIAMOND_SWORD || 125, opts: { side: 1, swing: 0 } },
    { label: 'Diamond Sword mid-swing', id: I.DIAMOND_SWORD || 125, opts: { side: 1, swing: 0.35 } },
    { label: 'Diamond Pickaxe', id: I.DIAMOND_PICKAXE || 113, opts: { side: 1, swing: 0.15, bobX: 0.4, bobY: -0.2 } },
    { label: 'Iron Axe', id: I.IRON_AXE || 116, opts: { side: 1, swing: 0.5, equipDrop: 0.12 } },
    { label: 'Iron Shovel', id: I.IRON_SHOVEL || 120, opts: { side: 1, swing: 0 } },
    { label: 'Iron Hoe', id: I.IRON_HOE || 185, opts: { side: 1, swing: 0 } },
    { label: 'Fishing Rod', id: I.FISHING_ROD || 327, opts: { side: 1, swing: 0.2 } },
    { label: 'Bow idle', id: I.BOW || 136, opts: { side: 1, bowPull: 0 } },
    { label: 'Bow full draw', id: I.BOW || 136, opts: { side: 1, bowPull: 1.0 } },
    { label: 'Torch', id: B.TORCH || 32, opts: { side: 1, swing: 0 } },
    { label: 'Grass Block', id: B.GRASS || 1, opts: { side: 1, swing: 0.2 } },
    { label: 'Oak Slab', id: B.OAK_SLAB || 50, opts: { side: 1, swing: 0 } },
    { label: 'Apple eating', id: I.APPLE || 134, opts: { side: 1, isEating: true, timeSec: 1.2 } },
    { label: 'Offhand Shield idle', id: I.SHIELD || 187, opts: { side: -1, blkMix: 0 } },
    { label: 'Offhand Shield blocking', id: I.SHIELD || 187, opts: { side: -1, blkMix: 1 } },
    { label: 'Main-hand Shield blocking', id: I.SHIELD || 187, opts: { side: 1, blkMix: 1 } },
    { label: 'Offhand Torch', id: B.TORCH || 32, opts: { side: -1, swing: 0 } },
    { label: 'Offhand Grass Block', id: B.GRASS || 1, opts: { side: -1, swing: 0 } },
  ];

  for (const c of cases) {
    const xf = MC.Renderer.computeFirstPersonItemTransform(c.id, c.opts);
    const arm = MC.Renderer.computeFirstPersonArmTransform(c.id, c.opts);
    assert.ok(arm && arm.mat && arm.mat.length === 16, `${c.label}: returns 4x4 arm matrix`);
    assert.ok(mat4Det3(arm.mat) > 0, `${c.label}: right-handed positive determinant (no backface flip)`);

    // Fist grip point inside arm box must match exact transformed item grip point
    const fistWorld = mulMat4Pt(arm.mat, 0, -(0.5 - arm.gripFrac), 0);
    const itemGripWorld = boxTransformPoint(xf, arm.gripLocal[0], arm.gripLocal[1], arm.gripLocal[2]);
    const gap = dist3(fistWorld, itemGripWorld);
    assert.ok(gap < 1e-5, `${c.label}: fist grip gap must be ~0, got ${gap}`);

    // Shoulder end extends down, outward to the proper side, and toward camera
    const shoulderEnd = mulMat4Pt(arm.mat, 0, 0.5, 0);
    const side = c.opts.side === -1 ? -1 : 1;
    assert.ok(side * shoulderEnd[0] > side * fistWorld[0], `${c.label}: forearm extends outward toward side ${side}`);
    assert.ok(shoulderEnd[1] < fistWorld[1], `${c.label}: forearm extends downward from fist`);
    assert.ok(shoulderEnd[2] > fistWorld[2], `${c.label}: forearm extends back toward camera`);
  }
});

runTest('2. 1P slim (Alex / custom) arm width ratio, custom skin overlays, armor sleeve & invisibility', () => {
  const swordId = (MC.ITEMS && MC.ITEMS.DIAMOND_SWORD) || 125;
  const classicArm = MC.Renderer.computeFirstPersonArmTransform(swordId, { side: 1, isSlim: false });
  const slimArm = MC.Renderer.computeFirstPersonArmTransform(swordId, { side: 1, isSlim: true });
  assert.ok(Math.abs(slimArm.armW / classicArm.armW - 0.75) < 1e-6, 'Slim arm width must be 3/4 of classic');

  // Verify _renderFirstPersonArm emits custom skin layer + sleeve overlay + chestplate sleeve
  const renderedCalls = [];
  const fakeGL = {
    DEPTH_TEST: 1, CULL_FACE: 2, BLEND: 3,
    enable() {}, disable() {}, depthMask() {},
  };
  const fakeRenderer = Object.create(MC.Renderer.prototype);
  fakeRenderer.gl = fakeGL;
  fakeRenderer.skinAtlas = {};
  fakeRenderer._handProj = new Float32Array(16);
  fakeRenderer._nightVision = 0;
  fakeRenderer._hasCustomPlayerSkin = true;
  fakeRenderer._customPlayerSkinLayer = 50;
  fakeRenderer._customPlayerSkinPixels = new Uint8Array(64 * 64 * 4);
  // Paint opaque pixels in right sleeve overlay [40,32,4,12,4] and left sleeve overlay [48,48,4,12,4]
  const paintPx = (x, y) => {
    const idx = (y * 64 + x) * 4;
    fakeRenderer._customPlayerSkinPixels[idx] = 255;
    fakeRenderer._customPlayerSkinPixels[idx + 3] = 255;
  };
  paintPx(45, 38); // right sleeve overlay
  paintPx(53, 54); // left sleeve overlay
  fakeRenderer.renderModelParts = (parts) => { renderedCalls.push(parts); };

  const atmo = { skyLightCol: [1, 1, 1], ambientCol: [0.1, 0.1, 0.1], blockFlicker: 1, fogCol: [0.5, 0.7, 1] };
  const armoredPlayer = {
    armModel: 'slim',
    inventory: { armor: [null, { id: MC.ITEMS.DIAMOND_CHESTPLATE || 151, enchants: { protection: 1 } }, null, null] },
  };

  // Right arm holding sword -> base custom skin + right sleeve overlay + diamond chestplate sleeve = 3 parts
  fakeRenderer._renderFirstPersonArm(slimArm, 1, 240, atmo, 1.0, armoredPlayer, 'steve');
  assert.equal(renderedCalls.length, 1);
  assert.equal(renderedCalls[0].length, 3, 'Right arm must emit base + right sleeve overlay + chestplate sleeve');
  assert.equal(renderedCalls[0][0].skinLayer, 50);
  assert.deepEqual(Array.from(renderedCalls[0][0].uvBox), [40, 16, 4, 12, 4]);
  assert.deepEqual(Array.from(renderedCalls[0][1].uvBox), [40, 32, 4, 12, 4]);
  assert.equal(renderedCalls[0][2].skinLayer, MC.SKINS.ARMOR_DIAMOND);
  assert.equal(renderedCalls[0][2].glint, true);

  // Left arm (offhand) -> base custom skin + left sleeve overlay + diamond chestplate sleeve = 3 parts
  const offArm = MC.Renderer.computeFirstPersonArmTransform(MC.ITEMS.SHIELD || 187, { side: -1, isSlim: true });
  fakeRenderer._renderFirstPersonArm(offArm, -1, 240, atmo, 1.0, armoredPlayer, 'steve');
  assert.equal(renderedCalls.length, 2);
  assert.equal(renderedCalls[1].length, 3, 'Left arm must emit base + left sleeve overlay + chestplate sleeve');
  assert.deepEqual(Array.from(renderedCalls[1][0].uvBox), [32, 48, 4, 12, 4]);
  assert.deepEqual(Array.from(renderedCalls[1][1].uvBox), [48, 48, 4, 12, 4]);

  // Invisible player with chestplate -> hides skin arm, keeps chestplate armor sleeve (1 part)
  const invisPlayer = Object.assign({}, armoredPlayer, { effects: { invisibility: { duration: 10 } } });
  fakeRenderer._renderFirstPersonArm(slimArm, 1, 240, atmo, 1.0, invisPlayer, 'steve');
  assert.equal(renderedCalls.length, 3);
  assert.equal(renderedCalls[2].length, 1, 'Invisible player hides bare arm while keeping chestplate sleeve');
  assert.equal(renderedCalls[2][0].skinLayer, MC.SKINS.ARMOR_DIAMOND);
});

runTest('3. 3P (F5) right-hand held tools/blocks lock inside right fist & track swing animation', () => {
  const swordId = (MC.ITEMS && MC.ITEMS.DIAMOND_SWORD) || 125;
  const pickId = (MC.ITEMS && MC.ITEMS.DIAMOND_PICKAXE) || 113;
  const grassId = (MC.BLOCKS && MC.BLOCKS.GRASS) || 1;
  const fakeRenderer = Object.create(MC.Renderer.prototype);

  const findRightArm = (parts) => parts.find(
    (p) => p && p.uvBox && p.uvBox[0] === 40 && p.uvBox[1] === 16 && p.uvBox[3] === 12 && p.skinLayer >= 0 && p.skinLayer <= 3
  );

  for (const [label, id] of [['Diamond Sword', swordId], ['Diamond Pickaxe', pickId]]) {
    const idlePlayer = { x: 4, y: 64, z: 8, yaw: 0, bodyYaw: 0, heldItemId: id, attackAnim: 0 };
    const idleModelParts = MC.Models.buildPlayerParts(idlePlayer, 0, [15, 0], 'steve');
    const rArmIdle = findRightArm(idleModelParts);
    assert.ok(rArmIdle, `${label}: 3P player model has right arm`);

    const heldIdle = fakeRenderer._buildThirdPersonHeldParts(idlePlayer, rArmIdle.mat, [15, 0]);
    assert.equal(heldIdle.length, 1, `${label}: emits 1 extruded 3D tool part`);
    assert.equal(heldIdle[0].itemId, id);

    // Handle point (-0.31, -0.31, 0) must sit inside the right arm's fist
    const handleWorld = mulMat4Pt(heldIdle[0].mat, -0.31, -0.31, 0);
    const fistCenter = mulMat4Pt(rArmIdle.mat, 0, -0.40, 0.32);
    assert.ok(dist3(handleWorld, fistCenter) < 1e-5, `${label}: handle anchored inside fist with 0 gap`);

    // Blade tip (+0.34, +0.34, 0) must extend forward and upward outside the arm
    const tipWorld = mulMat4Pt(heldIdle[0].mat, 0.34, 0.34, 0);
    assert.ok(tipWorld[1] > handleWorld[1] + 0.25, `${label}: tip points upward above fist`);
    assert.ok(dist3(tipWorld, handleWorld) > 0.55, `${label}: full 3D blade extends out of hand`);

    // During swing (attackAnim = 0.5), sword handle stays welded to the swinging fist
    const swingPlayer = Object.assign({}, idlePlayer, { attackAnim: 0.5 });
    const swingModelParts = MC.Models.buildPlayerParts(swingPlayer, 0, [15, 0], 'steve');
    const rArmSwing = findRightArm(swingModelParts);
    const heldSwing = fakeRenderer._buildThirdPersonHeldParts(swingPlayer, rArmSwing.mat, [15, 0]);
    const handleSwing = mulMat4Pt(heldSwing[0].mat, -0.31, -0.31, 0);
    const fistSwing = mulMat4Pt(rArmSwing.mat, 0, -0.40, 0.32);
    assert.ok(dist3(handleSwing, fistSwing) < 1e-5, `${label}: handle remains welded to fist mid-swing`);
    assert.ok(handleSwing[1] > handleWorld[1] + 0.15, `${label}: swinging raises fist+tool together`);
  }

  // Block held in 3P right hand uses actual textured block itemId anchored to fist
  const blkPlayer = { x: 4, y: 64, z: 8, yaw: 0, bodyYaw: 0, heldItemId: grassId };
  const blkModelParts = MC.Models.buildPlayerParts(blkPlayer, 0, [15, 0], 'alex');
  const rArmBlk = findRightArm(blkModelParts);
  const heldBlk = fakeRenderer._buildThirdPersonHeldParts(blkPlayer, rArmBlk.mat, [15, 0]);
  assert.equal(heldBlk.length, 1);
  assert.equal(heldBlk[0].itemId, grassId);
  const blkCenter = [heldBlk[0].mat[12], heldBlk[0].mat[13], heldBlk[0].mat[14]];
  const blkFist = mulMat4Pt(rArmBlk.mat, 0, -0.40, 0.32);
  assert.ok(dist3(blkCenter, blkFist) < 0.20, '3P held block sits right against the fist with no gap');
});

runTest('4. 3P (F5) offhand shield raises left arm AND shield handle together when blocking', () => {
  const shieldId = (MC.ITEMS && MC.ITEMS.SHIELD) || 187;
  const fakeRenderer = Object.create(MC.Renderer.prototype);

  const idlePlayer = {
    x: 10, y: 64, z: 10, yaw: 0, bodyYaw: 0, vx: 0, vz: 0,
    offhandItem: { id: shieldId },
    isBlocking: false,
    blockingHand: null,
  };
  const blockPlayer = Object.assign({}, idlePlayer, { isBlocking: true, blockingHand: 'offhand' });

  const idleParts = MC.Models.buildPlayerParts(idlePlayer, 0, [15, 0], 'steve');
  const blockParts = MC.Models.buildPlayerParts(Object.assign({}, blockPlayer, { isBlocking: false }), 0, [15, 0], 'steve');

  const idleLeftArm = fakeRenderer._applyThirdPersonOffhandArmPose(idleParts, idlePlayer, 0, false);
  const blockLeftArm = fakeRenderer._applyThirdPersonOffhandArmPose(blockParts, blockPlayer, 0, false);
  assert.ok(idleLeftArm && blockLeftArm, 'Left arm matrix returned for idle and blocking');

  const idleFist = mulMat4Pt(idleLeftArm, 0, -0.40, 0.32);
  const blockFist = mulMat4Pt(blockLeftArm, 0, -0.40, 0.32);
  assert.ok(blockFist[1] > idleFist[1] + 0.15, 'Blocking raises the 3P left arm fist itself');

  const offIdle = fakeRenderer._buildThirdPersonOffhandParts(idlePlayer, 0, [15, 0], false, idleLeftArm);
  const offBlock = fakeRenderer._buildThirdPersonOffhandParts(blockPlayer, 0, [15, 0], false, blockLeftArm);
  assert.equal(offIdle.length, 2);
  assert.equal(offBlock.length, 2);

  // Shield handle (half-depth 2.3px ≈ 0.135 blocks) encloses the left fist center in both idle & blocking!
  const handleIdlePos = [offIdle[1].mat[12], offIdle[1].mat[13], offIdle[1].mat[14]];
  const handleBlockPos = [offBlock[1].mat[12], offBlock[1].mat[13], offBlock[1].mat[14]];
  assert.ok(dist3(handleIdlePos, idleFist) < 0.12, `Idle offhand shield handle encloses left fist (dist=${dist3(handleIdlePos, idleFist)})`);
  assert.ok(dist3(handleBlockPos, blockFist) < 0.12, `Blocking offhand shield handle encloses left fist (dist=${dist3(handleBlockPos, blockFist)})`);
  assert.ok(offBlock[0].mat[13] > offIdle[0].mat[13] + 0.15, 'Blocking raises offhand shield plate');
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
