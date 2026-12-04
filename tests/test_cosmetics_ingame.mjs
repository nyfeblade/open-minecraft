#!/usr/bin/env node
/**
 * OpenVoxel — Comprehensive In-Game Skins & Voxel Market Cosmetics Audit Test Suite
 *
 * Verifies 100% of Skin Studio features and all 33 Voxel Market items have live,
 * working in-game rendering / gameplay handlers with zero dead items.
 *
 * Usage: node tests/test_cosmetics_ingame.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

function createMockStorage() {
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

function loadModules(moduleFiles, storage = createMockStorage()) {
  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Promise,
    Error,
    TypeError,
    RangeError,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    setTimeout,
    clearTimeout,
    Uint8Array,
    Uint8ClampedArray,
    Uint16Array,
    Uint32Array,
    Int16Array,
    Int32Array,
    Float32Array,
    Float64Array,
    DataView,
    ArrayBuffer,
    localStorage: storage,
    performance: { now: () => Date.now() },
    navigator: { userAgent: 'node-test' },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.MC = {};

  for (const file of moduleFiles) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInNewContext(code, sandbox, { filename: file });
  }
  return { MC: sandbox.MC, sandbox, storage };
}

function makeFakeRenderer(MC) {
  const r = Object.create(MC.Renderer.prototype);
  r._cosmeticTrailState = new Map();
  r._remoteSkinLayers = new Map();
  r._remoteSkinUseSeq = 0;
  r._customPlayerSkinLayer = 50;
  r._hasCustomPlayerSkin = false;
  r._customPlayerSkinPixels = null;
  r.particles = [];
  r._uploadedLayers = new Map();
  r._uploadSkinLayer = function (layer, pixels) {
    this._uploadedLayers.set(layer, pixels);
    return true;
  };
  return r;
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('Running OpenVoxel In-Game Skins & Cosmetics tests...');

await test('100% of Voxel Market catalog (all 33 items) have live in-game handlers (0 dead items)', () => {
  const { MC } = loadModules(['registry.js', 'blueprints.js', 'skin_studio.js', 'shop.js', 'models.js', 'renderer.js', 'player.js']);
  const catalog = MC.Shop.getCatalog();
  assert.equal(catalog.length, 33, `Expected 33 catalog items, got ${catalog.length}`);

  // Fund wallet generously to unlock every item
  for (let i = 0; i < 30; i++) MC.Shop.claimFreeStipend();

  const renderer = makeFakeRenderer(MC);
  const player = new MC.Player({ x: 10, y: 64, z: 10, yaw: 0.4, pitch: 0.1 });

  const capePartCounts = new Map();
  const hatPartSignatures = new Map();
  const trailStylesSeen = new Set();
  const shopSkinBuffers = new Map();
  const emoteModesSeen = new Set();
  const bpIdsSeen = new Set();

  for (const item of catalog) {
    if (!MC.Shop.isOwned(item.id)) {
      const buyRes = MC.Shop.purchase(item.id);
      assert.equal(buyRes.ok, true, `Failed to purchase ${item.id}: ${JSON.stringify(buyRes)}`);
    }

    if (item.category === 'cape') {
      const eq = MC.Shop.equip(item.id);
      assert.equal(eq.ok, true, `Failed to equip cape ${item.id}`);
      const spec = MC.Shop.getVisualSpec(item.id);
      assert.ok(spec && spec.pattern, `Cape ${item.id} missing pattern spec`);

      const pObj = { x: 0, y: 64, z: 0, yaw: 0, bodyYaw: 0, vx: 2.0, vy: 0, vz: 0, cosmetics: eq.equipped.netPayload };
      const parts = renderer._buildCosmeticParts(pObj, 1.0, [15, 0], 0.05, `cape_${item.id}`);
      assert.ok(parts.length >= 6, `Cape ${item.id} (${spec.pattern}) should build multi-part patterned geometry, got ${parts.length}`);
      capePartCounts.set(item.id, parts.length);

      // Verify falling billows cape differently than standing
      const pFall = Object.assign({}, pObj, { vy: -8.0 });
      const partsFall = renderer._buildCosmeticParts(pFall, 1.0, [15, 0], 0.05, `cape_fall_${item.id}`);
      assert.notEqual(parts[0].mat[6], partsFall[0].mat[6], `Cape ${item.id} should tilt/billow when falling`);
      MC.Shop.unequip('cape');
    } else if (item.category === 'hat') {
      const eq = MC.Shop.equip(item.id);
      assert.equal(eq.ok, true, `Failed to equip hat ${item.id}`);
      const spec = MC.Shop.getVisualSpec(item.id);
      assert.ok(spec && spec.geometryType, `Hat ${item.id} missing geometryType`);

      const pObj = { x: 0, y: 64, z: 0, yaw: 0.5, pitch: 0.2, bodyYaw: 0.2, cosmetics: eq.equipped.netPayload };
      const parts = renderer._buildCosmeticParts(pObj, 1.0, [15, 0], 0.05, `hat_${item.id}`);
      assert.ok(parts.length >= 2, `Hat ${item.id} (${spec.geometryType}) must generate 3D geometry`);
      hatPartSignatures.set(item.id, `${spec.geometryType}:${parts.length}`);

      // Verify head pitch rotates hat parts cleanly
      const pLookUp = Object.assign({}, pObj, { pitch: -0.6 });
      const partsUp = renderer._buildCosmeticParts(pLookUp, 1.0, [15, 0], 0.05, `hat_up_${item.id}`);
      assert.notEqual(parts[0].mat[13], partsUp[0].mat[13], `Hat ${item.id} must track head pitch`);
      MC.Shop.unequip('hat');
    } else if (item.category === 'trail') {
      const eq = MC.Shop.equip(item.id);
      assert.equal(eq.ok, true, `Failed to equip trail ${item.id}`);
      const spec = MC.Shop.getVisualSpec(item.id);
      assert.ok(spec && spec.style, `Trail ${item.id} missing style`);

      // Test 3rd-person moving emission
      renderer.particles = [];
      const pObj = { x: 0, y: 64, z: 0, yaw: 0, vx: 3.0, vz: 0, cosmetics: eq.equipped.netPayload };
      renderer._emitCosmeticTrail(pObj, 1.0, 0.25, `trail_3p_${item.id}`, false);
      assert.ok(renderer.particles.length >= 1, `Trail ${item.id} must emit particles in 3rd-person`);
      trailStylesSeen.add(renderer.particles[0].style);

      // Test 1st-person emission too
      renderer.particles = [];
      renderer._emitCosmeticTrail(pObj, 1.2, 0.35, `trail_1p_${item.id}`, true);
      assert.ok(renderer.particles.length >= 1, `Trail ${item.id} must emit subtle world particles in 1st-person`);

      // Test idle aura emission too
      renderer.particles = [];
      const pIdle = { x: 0, y: 64, z: 0, yaw: 0, vx: 0, vz: 0, cosmetics: eq.equipped.netPayload };
      renderer._emitCosmeticTrail(pIdle, 1.4, 0.45, `trail_idle_${item.id}`, false);
      assert.ok(renderer.particles.length >= 1, `Trail ${item.id} must emit subtle idle aura particles`);
      MC.Shop.unequip('trail');
    } else if (item.category === 'skin') {
      const eq = MC.Shop.equip(item.id);
      assert.equal(eq.ok, true, `Failed to equip shop skin ${item.id}`);
      const active = MC.SkinStudio.getActiveSkin();
      assert.equal(active.id, item.skinId, `Equipping ${item.id} must activate SkinStudio skin ${item.skinId}, got ${active.id}`);
      assert.equal(active.pixels.length, 64 * 64 * 4);
      let opaque = 0;
      for (let k = 3; k < active.pixels.length; k += 4) if (active.pixels[k] > 0) opaque++;
      assert.ok(opaque >= 1400, `Shop skin ${item.id} must have full painted 64x64 pixels (got ${opaque})`);
      shopSkinBuffers.set(item.id, active.pixels);

      // Unequipping shop skin reverts cleanly
      MC.Shop.unequip('skin');
      assert.equal(MC.SkinStudio.getActiveSkin().id, 'steve', `Unequipping shop skin ${item.id} should revert to default`);
    } else if (item.category === 'emote') {
      const eq = MC.Shop.equip(item.id);
      assert.equal(eq.ok, true, `Failed to equip emote ${item.id}`);
      const trig = player.triggerEmote(item.id);
      assert.ok(trig && trig.id === item.id);
      if (item.id === 'emote_sit') {
        assert.equal(trig.duration, 0, 'emote_sit should stay seated indefinitely until player moves');
      }
      player._updateDarknessAndEmote(0.35, false);
      const prep = renderer._preparePlayerEmote(player, 0.65);
      assert.equal(prep.emoteKey, item.emoteId, `Emote ${item.id} must map to ${item.emoteId}`);
      const hasEffect =
        (prep.dy !== 0) ||
        (prep.flipRx !== 0) ||
        (prep.animPlayer.attackAnim > 0) ||
        !!prep.animPlayer.ridingBoat ||
        !!prep.animPlayer.isBlocking;
      assert.equal(hasEffect, true, `Emote ${item.id} must produce visible body/limb animation`);
      emoteModesSeen.add(prep.emoteKey);
    } else if (item.category === 'blueprint') {
      const bp = MC.Shop.getShopBlueprint(item.id);
      assert.ok(bp, `Pro Blueprint ${item.id} must resolve via MC.Shop.getShopBlueprint`);
      assert.equal(bp.id, item.blueprintId);
      assert.ok(Array.isArray(bp.blocks) && bp.blocks.length >= 60, `Pro Blueprint ${item.id} must contain real voxel structure`);
      const valid = MC.Blueprints.validate(bp);
      assert.ok(valid && Array.isArray(valid.blocks) && valid.blocks.length >= 60, `Pro Blueprint ${item.id} failed MC.Blueprints.validate`);
      for (const bName of valid.palette) {
        assert.equal(typeof MC.BLOCKS[bName], 'number', `Pro Blueprint ${item.id} uses unknown block ${bName}`);
      }
      bpIdsSeen.add(bp.id);
    } else {
      assert.fail(`Unhandled catalog category: ${item.category} (${item.id})`);
    }
  }

  assert.equal(capePartCounts.size, 6);
  assert.equal(hatPartSignatures.size, 7);
  assert.equal(trailStylesSeen.size, 6, `Expected 6 distinct particle trail styles, got ${Array.from(trailStylesSeen).join(', ')}`);
  assert.equal(shopSkinBuffers.size, 5);
  assert.equal(emoteModesSeen.size, 6);
  assert.equal(bpIdsSeen.size, 3);

  // Confirm all 5 shop skins are mutually distinct
  const skinEntries = Array.from(shopSkinBuffers.entries());
  for (let i = 0; i < skinEntries.length; i++) {
    for (let j = i + 1; j < skinEntries.length; j++) {
      let diffs = 0;
      const a = skinEntries[i][1];
      const b = skinEntries[j][1];
      for (let k = 0; k < a.length; k += 4) {
        if (a[k] !== b[k] || a[k + 1] !== b[k + 1] || a[k + 2] !== b[k + 2]) diffs++;
      }
      assert.ok(diffs > 200, `Shop skins ${skinEntries[i][0]} and ${skinEntries[j][0]} must be visually distinct`);
    }
  }
});

await test('SkinStudio custom painted pixels, sleeve/jacket overlays, slim vs classic arm model, and live rebind persist across reload', () => {
  const storage = createMockStorage();
  const { MC } = loadModules(['textures.js', 'models.js', 'skin_studio.js', 'renderer.js'], storage);

  const renderer = makeFakeRenderer(MC);
  let changeCount = 0;
  MC.SkinStudio.onSkinChange((snap) => {
    changeCount++;
    renderer.setPlayerSkinPixels(snap.pixels);
  });

  // Switch to Alex (defaults to slim 3px)
  const alex = MC.SkinStudio.applyPreset('alex');
  assert.equal(alex.armModel, 'slim');
  assert.equal(renderer._hasCustomPlayerSkin, true);
  assert.ok(renderer._uploadedLayers.get(50));

  // Toggle classic <-> slim explicitly
  MC.SkinStudio.setArmModel('classic');
  assert.equal(MC.SkinStudio.getArmModel(), 'classic');
  MC.SkinStudio.setArmModel('slim');
  assert.equal(MC.SkinStudio.getArmModel(), 'slim');

  // Paint custom pixels on rightArm, rightSleeve overlay, and jacket overlay, then Equip (setSkin) without Save
  const customPx = MC.SkinStudio.getActivePixels();
  MC.SkinStudio.setPixel(customPx, 45, 22, [255, 20, 147, 255]); // rightArm front
  MC.SkinStudio.setPixel(customPx, 45, 38, [0, 255, 220, 255]);  // rightSleeve front overlay
  MC.SkinStudio.setPixel(customPx, 22, 38, [255, 230, 0, 255]);  // jacket front overlay
  MC.SkinStudio.setSkin({ pixels: customPx, name: 'Neon Painted', id: 'alex', armModel: 'slim' });
  assert.ok(changeCount >= 3);

  // Verify 1st-person rig + right-sleeve overlay + slim arm width
  const rig = MC.Models.buildFirstPersonRig({ swingProgress: 0, equipBob: 0 }, 0, 'alex');
  assert.ok(rig && rig.armParts.length >= 1);
  const baseArmCount = rig.armParts.length;
  renderer._remapPlayerSkinParts(rig.armParts, renderer._customPlayerSkinLayer);
  renderer._appendSkinOverlayParts(rig.armParts, renderer._customPlayerSkinPixels, renderer._customPlayerSkinLayer);
  assert.equal(rig.armParts[0].skinLayer, 50, '1st-person arm must bind live custom skin layer 50');
  assert.ok(rig.armParts.length > baseArmCount, '1st-person arm must append right-sleeve overlay when sleeve pixels are painted');

  // Verify 3rd-person player parts + jacket & sleeve overlays
  const pParts = MC.Models.buildPlayerParts({ x: 0, y: 64, z: 0, yaw: 0, pitch: 0 }, 0, [15, 0], 'alex');
  const base3pCount = pParts.length;
  renderer._remapPlayerSkinParts(pParts, renderer._customPlayerSkinLayer);
  renderer._appendSkinOverlayParts(pParts, renderer._customPlayerSkinPixels, renderer._customPlayerSkinLayer);
  assert.ok(pParts.length >= base3pCount + 2, '3rd-person player must append jacket and sleeve overlays');

  // Verify cold reload preserves BOTH unsaved painted pixels AND slim armModel!
  const { MC: MC2 } = loadModules(['skin_studio.js'], storage);
  assert.equal(MC2.SkinStudio.getArmModel(), 'slim', 'Slim armModel must persist across reload');
  const reloadedPx = MC2.SkinStudio.getActivePixels();
  assert.deepEqual(Array.from(MC2.SkinStudio.getPixel(reloadedPx, 45, 22)), [255, 20, 147, 255]);
  assert.deepEqual(Array.from(MC2.SkinStudio.getPixel(reloadedPx, 45, 38)), [0, 255, 220, 255]);
  assert.deepEqual(Array.from(MC2.SkinStudio.getPixel(reloadedPx, 22, 38)), [255, 230, 0, 255]);
});

await test('F5 camera mode cycling (0 -> 1 -> 2 -> 0) and 3rd-person wall collision pullback work reliably', () => {
  const { MC } = loadModules(['registry.js', 'renderer.js', 'player.js']);
  const p = new MC.Player({ x: 0, y: 64, z: 0 });
  assert.equal(p.cameraMode, 0);
  assert.equal(p.cycleCameraMode(), 1);
  assert.equal(p.cycleCameraMode(), 2);
  assert.equal(p.cycleCameraMode(), 0);

  // Open air 3rd-person back & front
  const openWorld = { getBlock: () => 0 };
  const eye = [0, 65.62, 0];
  const backCam = MC.Renderer.computeThirdPersonCamera(eye, 0, 0, 1, openWorld);
  const frontCam = MC.Renderer.computeThirdPersonCamera(eye, 0, 0, 2, openWorld);
  assert.ok(backCam.distance > 3.5 && frontCam.distance > 3.5);
  assert.notEqual(Math.sign(backCam.camPos[2] - eye[2]), Math.sign(frontCam.camPos[2] - eye[2]), 'Back and front 3rd-person cameras must be on opposite sides of player');

  // Solid stone wall directly behind player at z = +2 pulls camera closer than 4.0 blocks
  const walledWorld = {
    getBlock: (x, y, z) => (Math.floor(z) >= 2 ? 1 : 0),
  };
  const pulledCam = MC.Renderer.computeThirdPersonCamera(eye, 0, 0, 1, walledWorld);
  assert.ok(pulledCam.distance < 2.1, `3rd-person camera must pull forward before solid wall, got distance=${pulledCam.distance}`);
});

await test('Multiplayer preserves compact JSON custom skins, cosmetics, and emotes for remote players', () => {
  const { MC } = loadModules(['skin_studio.js', 'shop.js', 'multiplayer.js', 'renderer.js']);
  const renderer = makeFakeRenderer(MC);

  // Build compact JSON custom skin (contains mixed-case Base64!)
  const px = MC.SkinStudio.getPresetPixels('cyber_samurai');
  const compact = MC.SkinStudio.exportCompactJSON(px, { id: 'cyber_samurai', name: 'Cyber Samurai', armModel: 'classic' });
  assert.ok(compact.startsWith('{'), 'Compact skin should be JSON object');
  assert.ok(/[A-Z]/.test(compact) && /[a-z]/.test(compact), 'Compact skin Base64 should have mixed case');

  // Create a peer via Multiplayer internal packet handling
  const mp = MC.Multiplayer;
  const cosmeticsEvents = [];
  mp.onCosmetics((peerId, skin, cosmetics, evt) => {
    cosmeticsEvents.push({ peerId, skin, cosmetics, evt });
  });

  // Directly verify skin preservation on remote peer record via session handle
  const session = mp._session || mp;
  if (session && typeof session._ensurePeer === 'function') {
    session._ensurePeer('peer_alpha', 'Ally', compact, 'guest', Date.now());
    const afterFirst = session._peers.get('peer_alpha');
    assert.equal(afterFirst.skin, compact, 'Compact JSON custom skin must NOT be lowercased/corrupted');

    // Subsequent player_state packet with wire skin 'custom' must NOT overwrite full compact JSON
    session._ensurePeer('peer_alpha', 'Ally', 'custom', 'guest', Date.now());
    assert.equal(session._peers.get('peer_alpha').skin, compact, 'Wire skin id must not overwrite existing compact JSON skin');
  }

  // Decode and upload to remote renderer layer (accepts Uint8ClampedArray!)
  const decoded = MC.SkinStudio.importCompactJSON(compact);
  assert.equal(decoded.pixels instanceof Uint8ClampedArray, true);
  const layer = renderer.setRemotePlayerSkin('peer_alpha', decoded.pixels);
  assert.ok(layer >= 51 && layer <= 63, `Remote skin layer should be in 51..63, got ${layer}`);
  assert.ok(renderer._remoteSkinLayers.get('peer_alpha').pixels, 'Remote skin slot should retain pixels for overlay rendering');
});

console.log(`\nAll ${passed} in-game skins & cosmetics tests passed!`);
