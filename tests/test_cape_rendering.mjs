#!/usr/bin/env node
/**
 * OpenVoxel — Cape Geometry, Drape Angle & Depth-Sorting Regression Tests
 *
 * Verifies zero torso/jacket/armor clipping and correct back-to-front depth sorting
 * across both the software 3D preview renderer (src/skin_studio.js: Voxel Market
 * 3D Try-On, Skin Studio, Inventory paperdoll) and the WebGL in-game third-person
 * cosmetic builder (src/renderer.js).
 *
 * Usage: node tests/test_cape_rendering.mjs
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

function loadModules(files) {
  const storage = createMockStorage();
  const sandbox = {
    console, Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean,
    RegExp, Promise, Error, TypeError, RangeError, isNaN, isFinite, parseInt, parseFloat,
    setTimeout, clearTimeout,
    Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Int16Array, Int32Array,
    Float32Array, Float64Array, DataView, ArrayBuffer,
    localStorage: storage,
    performance: { now: () => Date.now() },
    navigator: { userAgent: 'node-test' },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.MC = {};
  for (const f of files) {
    vm.runInNewContext(fs.readFileSync(path.join(SRC, f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox.MC;
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('Running OpenVoxel Cape Rendering & Anti-Clipping tests...');

const MC = loadModules(['registry.js', 'skin_studio.js', 'shop.js', 'renderer.js']);
const ALL_CAPES = MC.Shop.getCatalog('cape');
const FALLBACK_CAPE = { id: 'cape_founder', name: 'Founder', pattern: 'founder', primaryColor: '#1d4ed8', accentColor: '#facc15' };
const TEST_CAPES = [...ALL_CAPES, FALLBACK_CAPE];

await test('Software 3D preview: all capes drape behind torso and sort strictly in front of body/jacket from back views', () => {
  const backAngles = [
    { label: 'pure-back', yaw: Math.PI, pitch: 0.14, animMode: 'idle' },
    { label: 'market-tryon', yaw: Math.PI - 0.38, pitch: 0.14, animMode: 'idle' },
    { label: 'skin-studio-cape', yaw: 2.65, pitch: 0.16, animMode: 'idle' },
    { label: 'steep-top-back', yaw: Math.PI - 0.25, pitch: 0.72, animMode: 'idle' },
    { label: 'level-back', yaw: Math.PI, pitch: 0.0, animMode: 'idle' },
    { label: 'walk-back', yaw: Math.PI - 0.45, pitch: 0.16, animMode: 'walk' },
  ];

  for (const cape of TEST_CAPES) {
    for (const ang of backAngles) {
      const proj = MC.SkinStudio.projectPreview(ang.yaw, ang.pitch, 0.65, {
        width: 150, height: 184, zoom: 1, showOverlay: true, animMode: ang.animMode,
        cosmetics: { cape }
      });

      // Strictly monotonic Painter's algorithm sort
      for (let i = 1; i < proj.faces.length; i++) {
        assert.ok(
          proj.faces[i].depth >= proj.faces[i - 1].depth,
          `${cape.id} (${ang.label}): faces not sorted back-to-front`
        );
      }

      const capeBackFaces = proj.faces.filter((f) => f.part === 'cape' && f.face === 'back');
      const bodyBackFaces = proj.faces.filter((f) => (f.part === 'body' || f.part === 'jacket') && f.face === 'back');
      const legBackFaces = proj.faces.filter((f) => (f.part === 'leftLeg' || f.part === 'rightLeg' || f.part === 'leftPants' || f.part === 'rightPants') && f.face === 'back');
      assert.equal(capeBackFaces.length, 2, `${cape.id} (${ang.label}): expected 2 seamless textured cape back panels`);
      assert.ok(bodyBackFaces.length >= 1, `${cape.id} (${ang.label}): expected visible body/jacket back face`);
      assert.ok(legBackFaces.length >= 1, `${cape.id} (${ang.label}): expected visible leg/pants back face`);

      const upperCape = capeBackFaces.find((f) => f.uv && f.uv.y === 0);
      const lowerCape = capeBackFaces.find((f) => f.uv && f.uv.y === 10);
      assert.ok(upperCape && lowerCape, `${cape.id} (${ang.label}): expected upper (y=0) and lower (y=10) cape panels`);

      const maxBodyDepth = Math.max(...bodyBackFaces.map((f) => f.depth));
      const maxLegDepth = Math.max(...legBackFaces.map((f) => f.depth));

      for (const cf of capeBackFaces) {
        assert.ok(cf.texBuf && cf.uv && cf.uv.w === 10, `${cape.id}: cape back face must have crisp 10px-wide pixel buffer`);
      }

      assert.ok(
        upperCape.depth > maxBodyDepth + 0.5,
        `${cape.id} (${ang.label}): upper cape back depth (${upperCape.depth.toFixed(3)}) must clear body/jacket back depth (${maxBodyDepth.toFixed(3)})`
      );
      assert.ok(
        lowerCape.depth > maxLegDepth + 0.5,
        `${cape.id} (${ang.label}): lower cape back depth (${lowerCape.depth.toFixed(3)}) must clear leg/pants back depth (${maxLegDepth.toFixed(3)})`
      );
      if (ang.pitch <= 0.25) {
        assert.ok(
          lowerCape.depth > maxBodyDepth + 0.5,
          `${cape.id} (${ang.label}): lower cape back depth (${lowerCape.depth.toFixed(3)}) must also clear body/jacket at normal pitch (${maxBodyDepth.toFixed(3)})`
        );
      }

      // Lower cape panel must also hang farther back (closer to back camera at pitch=0) than upper panel
      if (ang.pitch === 0 && ang.yaw === Math.PI) {
        assert.ok(
          lowerCape.depth > upperCape.depth,
          `${cape.id}: lower cape panel must drape outward away from legs (not forward into torso)`
        );
      }
    }
  }
});

await test('Software 3D preview: capes stay strictly behind torso/jacket from front views (paperdoll & front try-on)', () => {
  const frontAngles = [
    { label: 'front', yaw: 0, pitch: 0.14 },
    { label: 'market-default', yaw: -0.42, pitch: 0.14 },
    { label: 'studio-default', yaw: 0.48, pitch: 0.16 },
    { label: 'paperdoll', yaw: 0.28, pitch: 0.08 },
  ];

  for (const cape of TEST_CAPES) {
    for (const ang of frontAngles) {
      const proj = MC.SkinStudio.projectPreview(ang.yaw, ang.pitch, 0.3, {
        width: 150, height: 184, zoom: 1, showOverlay: true, animMode: 'idle',
        cosmetics: { cape }
      });

      const capeFaces = proj.faces.filter((f) => f.part === 'cape');
      const torsoFront = proj.faces.filter((f) => (f.part === 'body' || f.part === 'jacket') && f.face === 'front');
      assert.ok(torsoFront.length >= 1);
      const minTorsoFrontDepth = Math.min(...torsoFront.map((f) => f.depth));
      for (const cf of capeFaces) {
        assert.ok(
          cf.depth < minTorsoFrontDepth - 1.0,
          `${cape.id} (${ang.label}): cape face depth (${cf.depth.toFixed(3)}) must remain behind torso front (${minTorsoFrontDepth.toFixed(3)})`
        );
      }
    }
  }
});

await test('WebGL in-game renderer: cape front face clears torso, jacket, and chestplate armor and tilts outward', () => {
  const r = Object.create(MC.Renderer.prototype);
  r._cosmeticTrailState = new Map();
  r.particles = [];

  for (const cape of TEST_CAPES) {
    // Player facing +Z when bodyYaw = Math.PI -> bodyRotY = 0 (local -Z is world -Z)
    const standing = { x: 0, y: 64, z: 0, yaw: Math.PI, bodyYaw: Math.PI, vx: 0, vy: 0, vz: 0, cosmetics: { cape } };
    const parts = r._buildCosmeticParts(standing, 0, [15, 0], 0.05, `st_${cape.id}`);
    assert.ok(parts.length >= 4, `${cape.id}: expected multi-part WebGL cape geometry`);

    // Main cloak matrix (parts[0].mat): column 3 is world translation, local -Z is back of player
    const mainM = parts[0].mat;
    const cloakCenterZ = mainM[14];
    assert.ok(cloakCenterZ < -0.22, `${cape.id}: standing cape center Z (${cloakCenterZ.toFixed(3)}) must be behind torso/jacket (-0.131)`);

    // With diamond chestplate armor, cape shifts farther back to clear chestplate (-0.167)
    const armored = Object.assign({}, standing, { armor: [null, { id: 300 }, null, null] });
    const armParts = r._buildCosmeticParts(armored, 0, [15, 0], 0.05, `arm_${cape.id}`);
    assert.ok(
      armParts[0].mat[14] < mainM[14] - 0.02,
      `${cape.id}: armored cape (${armParts[0].mat[14].toFixed(3)}) must offset behind chestplate vs unarmored (${mainM[14].toFixed(3)})`
    );

    // Walking/running billows cape further backward (-Z)
    const running = Object.assign({}, standing, { vx: 4.5 });
    const runParts = r._buildCosmeticParts(running, 0, [15, 0], 0.05, `run_${cape.id}`);
    assert.ok(
      runParts[0].mat[14] < mainM[14] - 0.05,
      `${cape.id}: running cape must billow further back (${runParts[0].mat[14].toFixed(3)} vs ${mainM[14].toFixed(3)})`
    );

    // Gliding with Elytra hides cape so it never clips through Elytra wings
    const gliding = Object.assign({}, standing, { gliding: true });
    const glideParts = r._buildCosmeticParts(gliding, 0, [15, 0], 0.05, `glide_${cape.id}`);
    assert.equal(glideParts.length, 0, `${cape.id}: cape should hide while gliding with Elytra`);
  }
});

console.log(`\nAll ${passed} cape rendering tests passed!`);
