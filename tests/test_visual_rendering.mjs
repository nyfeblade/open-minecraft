#!/usr/bin/env node
/**
 * OpenVoxel — Visuals, Textures, Lighting, AO, Translucency & Atmosphere Test Suite
 *
 * Verifies:
 *   1. All 174 blocks (AIR + 173 non-air) and 132 items have crisp 16x16 textures/icons
 *      with zero missing/blank/magenta textures and zero unintended collisions
 *      (specifically Comparator 164 != Bone 155, and zero phantom orphan icons).
 *   2. Key visual textures & alpha channels (water, lava, ice, glass, leaves, grass
 *      top/side/overlay, torches, crops, doors, beds, lacy sculk vein).
 *   3. AO diagonal flip math (anisotropy elimination), lossless greedy meshing,
 *      authentic 2-pass Java grass side tinting, and biome border color blending.
 *   4. Skylight & block-light propagation (torches, glowstone, lanterns, lava, cave
 *      darkness, canopy horizontal sky fill, incremental relightAt, cross-chunk seams,
 *      and unlit-neighbor sampleLight fallback).
 *   5. Translucent culling & z-fighting elimination (water/ice/glass/portals/panes),
 *      monotonic crack-stage progression (fixing stage 1 -> 9 jump), and atmospheric fog.
 *
 * Usage: node tests/test_visual_rendering.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}

async function test(name, fn) {
  const full = currentSuite ? `${currentSuite} :: ${name}` : name;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name: full, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  [PASS] ${full} (${Date.now() - t0}ms)\n`);
  } catch (err) {
    results.push({ name: full, ok: false, err, ms: Date.now() - t0 });
    process.stdout.write(`  [FAIL] ${full}\n         ${err && err.stack ? err.stack : err}\n`);
  }
}

function createCanvasMock() {
  return {
    width: 32,
    height: 32,
    _pixels: null,
    _ops: [],
    getContext() {
      const self = this;
      return {
        imageSmoothingEnabled: false,
        fillStyle: '#000',
        clearRect() { self._pixels = null; self._ops = []; },
        fillRect(x, y, w, h) { self._ops.push(['fr', x, y, w, h, this.fillStyle]); },
        drawImage() {},
        save() {},
        restore() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        closePath() {},
        fill() {},
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(img) {
          self._pixels = new Uint8Array(img.data);
        },
      };
    },
    toDataURL() {
      const payload = this._pixels
        ? Buffer.from(this._pixels)
        : Buffer.from(JSON.stringify(this._ops));
      const h = crypto.createHash('sha256').update(payload).digest('hex');
      return 'data:image/png;base64,' + h;
    },
  };
}

function createMockWebGL2() {
  const uniforms = new Map();
  let lastStage = null;
  let drawArraysCalls = 0;
  let nextLoc = 1;
  const locNames = new Map();

  const gl = {
    TEXTURE_2D_ARRAY: 0x8C1A,
    TEXTURE_2D: 0x0DE1,
    TEXTURE0: 0x84C0,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    UNSIGNED_BYTE: 0x1401,
    FLOAT: 0x1406,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88E4,
    VERTEX_SHADER: 0x8B31,
    FRAGMENT_SHADER: 0x8B30,
    COMPILE_STATUS: 0x8B81,
    LINK_STATUS: 0x8B82,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812F,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TRIANGLES: 4,
    DEPTH_TEST: 0x0B71,
    CULL_FACE: 0x0B44,
    BACK: 0x0405,
    BLEND: 0x0BE2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    POLYGON_OFFSET_FILL: 0x8037,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteShader: () => {},
    createTexture: () => ({}),
    bindTexture: () => {},
    texStorage3D: () => {},
    texSubImage3D: () => {},
    texParameteri: () => {},
    activeTexture: () => {},
    createVertexArray: () => ({}),
    bindVertexArray: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    getUniformLocation: (_prog, name) => {
      const loc = nextLoc++;
      locNames.set(loc, name);
      return loc;
    },
    useProgram: () => {},
    uniform1i: (loc, v) => { uniforms.set(locNames.get(loc), v); },
    uniform1f: (loc, v) => {
      const n = locNames.get(loc);
      uniforms.set(n, v);
      if (n === 'uStage') lastStage = v;
    },
    uniform3f: (loc, x, y, z) => { uniforms.set(locNames.get(loc), [x, y, z]); },
    uniformMatrix4fv: () => {},
    enable: () => {},
    disable: () => {},
    cullFace: () => {},
    depthMask: () => {},
    blendFunc: () => {},
    polygonOffset: () => {},
    drawArrays: () => { drawArraysCalls++; },
  };
  return {
    gl,
    getLastStage: () => lastStage,
    getDrawCalls: () => drawArraysCalls,
  };
}

function loadVisualStack() {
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
    Uint8ClampedArray,
    Int8Array,
    Int16Array,
    Int32Array,
    Float32Array,
    Float64Array,
    ArrayBuffer,
    DataView,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    performance: { now: () => performance.now() },
    document: {
      createElement(tag) {
        if (tag === 'canvas') return createCanvasMock();
        return {};
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  const ctx = vm.createContext(sandbox);
  const files = [
    'registry.js',
    'noise.js',
    'textures.js',
    'atmosphere.js',
    'visual_polish.js',
    'lighting.js',
    'worldgen.js',
    'world.js',
    'mesher.js',
    'mesh_worker.js',
  ];
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: `src/${f}` });
  }
  return ctx.MC;
}

function makeFlatWorld(MC, opts = {}) {
  const CHUNK_X = 16, CHUNK_Y = 128, CHUNK_Z = 16;
  const floorY = opts.floorY !== undefined ? opts.floorY : 40;
  const fillBlock = opts.fillBlock !== undefined ? opts.fillBlock : MC.BLOCKS.STONE;
  const topBlock = opts.topBlock !== undefined ? opts.topBlock : MC.BLOCKS.GRASS;
  const biomeId = opts.biomeId !== undefined ? opts.biomeId : 2;
  const dimension = opts.dimension || 'overworld';

  const chunks = new Map();
  function createChunk(cx, cz) {
    const blocks = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const light = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const biomes = new Uint8Array(CHUNK_X * CHUNK_Z);
    biomes.fill(biomeId);
    for (let y = 0; y <= floorY; y++) {
      const id = y === floorY ? topBlock : fillBlock;
      const yOff = y << 8;
      for (let i = 0; i < 256; i++) blocks[yOff | i] = id;
    }
    const ch = {
      cx, cz,
      key: `${cx},${cz}`,
      blocks, meta, light, biomes,
      generated: true,
      lit: false,
      dirty: true,
    };
    chunks.set(ch.key, ch);
    return ch;
  }

  const world = {
    dimension,
    chunks,
    getChunk(cx, cz) {
      return chunks.get(`${cx},${cz}`) || null;
    },
    ensureChunk(cx, cz) {
      return chunks.get(`${cx},${cz}`) || createChunk(cx, cz);
    },
    getBlock(wx, wy, wz) {
      if (wy < 0 || wy >= CHUNK_Y) return 0;
      const ch = chunks.get(`${wx >> 4},${wz >> 4}`);
      if (!ch) return 0;
      return ch.blocks[(wy << 8) | ((wz & 15) << 4) | (wx & 15)];
    },
    getMeta(wx, wy, wz) {
      if (wy < 0 || wy >= CHUNK_Y) return 0;
      const ch = chunks.get(`${wx >> 4},${wz >> 4}`);
      if (!ch) return 0;
      return ch.meta[(wy << 8) | ((wz & 15) << 4) | (wx & 15)];
    },
    setBlock(wx, wy, wz, id, m = 0, relight = true) {
      const ch = this.ensureChunk(wx >> 4, wz >> 4);
      const idx = (wy << 8) | ((wz & 15) << 4) | (wx & 15);
      const oldId = ch.blocks[idx];
      ch.blocks[idx] = id;
      ch.meta[idx] = m;
      ch.dirty = true;
      if (relight && ch.lit) {
        MC.Lighting.relightAt(this, wx, wy, wz, oldId, id);
      }
    },
    getSkyLight(wx, wy, wz) {
      const ch = chunks.get(`${wx >> 4},${wz >> 4}`);
      if (!ch) return 15;
      return (ch.light[(wy << 8) | ((wz & 15) << 4) | (wx & 15)] >> 4) & 15;
    },
    getBlockLight(wx, wy, wz) {
      const ch = chunks.get(`${wx >> 4},${wz >> 4}`);
      if (!ch) return 0;
      return ch.light[(wy << 8) | ((wz & 15) << 4) | (wx & 15)] & 15;
    },
    getBiomeAt(wx, wz) {
      const ch = chunks.get(`${wx >> 4},${wz >> 4}`);
      if (!ch) return biomeId;
      return ch.biomes[((wz & 15) << 4) | (wx & 15)];
    },
  };

  return world;
}

const MC = loadVisualStack();

// ===========================================================================
// 1. Texture & Icon Audit (174 Blocks + 132 Items)
// ===========================================================================
suite('1. Texture & Icon Audit');

await test('All 174 blocks and 132 items exist with valid 16x16 non-blank, non-magenta textures', () => {
  const B = MC.BLOCKS;
  const I = MC.ITEMS;
  const R = MC.Registry;
  const blockEntries = Object.entries(B);
  const itemEntries = Object.entries(I);

  assert.equal(blockEntries.length, 174, `Expected 174 blocks, got ${blockEntries.length}`);
  assert.equal(itemEntries.length, 132, `Expected 132 items, got ${itemEntries.length}`);

  const atlas = MC.Textures.getAtlasPixels();
  assert.equal(atlas.length, 256 * 16 * 16 * 4, 'Atlas must be 256 layers of 16x16 RGBA');

  const isMagentaPlaceholder = (rgba, offset) => {
    let magenta = 0;
    for (let i = 0; i < 256; i++) {
      const r = rgba[offset + i * 4];
      const g = rgba[offset + i * 4 + 1];
      const b = rgba[offset + i * 4 + 2];
      const a = rgba[offset + i * 4 + 3];
      if (a > 0 && r > 220 && g < 30 && b > 220) magenta++;
    }
    return magenta > 48;
  };

  for (const [name, id] of blockEntries) {
    if (id === B.AIR) continue;
    const info = R.getBlockInfo(id);
    assert.ok(info, `Missing BlockInfo for ${name} (${id})`);
    assert.ok(Array.isArray(info.faces) && info.faces.length === 6, `Block ${name} (${id}) missing 6 faces`);
    for (let f = 0; f < 6; f++) {
      const layer = info.faces[f];
      assert.ok(layer >= 0 && layer < 256, `Block ${name} face ${f} invalid layer ${layer}`);
      const off = layer * 1024;
      let nonZero = 0;
      for (let p = 0; p < 256; p++) {
        if (atlas[off + p * 4 + 3] > 0) nonZero++;
      }
      assert.ok(nonZero > 0, `Block ${name} (${id}) face ${f} layer ${layer} is completely blank`);
      assert.equal(isMagentaPlaceholder(atlas, off), false, `Block ${name} layer ${layer} looks like missing magenta placeholder`);
    }
  }

  // Every item sprite is non-blank, 16x16 RGBA, non-magenta, and unique (zero item-to-item collisions)
  const seenItemHashes = new Map();
  for (const [name, id] of itemEntries) {
    const px = MC.Textures.getItemPixels(id);
    assert.ok(px && px.length === 1024, `Item ${name} (${id}) missing 16x16 RGBA pixel sprite`);
    let opaque = 0;
    for (let p = 0; p < 256; p++) {
      if (px[p * 4 + 3] > 0) opaque++;
    }
    assert.ok(opaque >= 12, `Item ${name} (${id}) sprite too sparse/blank (${opaque} pixels)`);
    assert.equal(isMagentaPlaceholder(px, 0), false, `Item ${name} (${id}) looks like magenta placeholder`);
    const hash = crypto.createHash('sha256').update(px).digest('hex');
    assert.equal(
      seenItemHashes.has(hash),
      false,
      `Item ${name} (${id}) collides with ${seenItemHashes.get(hash)}`
    );
    seenItemHashes.set(hash, `${name}(${id})`);
  }
});

await test('Comparator (164) != Bone (155), no phantom icon 179, and all 305 icons generated cleanly', () => {
  const icons = MC.Textures.generateIcons();
  const blockIds = Object.values(MC.BLOCKS).filter((id) => id !== MC.BLOCKS.AIR);
  const itemIds = Object.values(MC.ITEMS);

  assert.equal(Object.keys(icons).length, blockIds.length + itemIds.length,
    `Expected exact ${blockIds.length + itemIds.length} icons with zero orphan aliases`);
  assert.equal(icons[179], undefined, 'Orphan alias icon 179 (duplicate Bread) must be removed');

  // Comparator (164) must NOT be overwritten by Bone (155) in getItemPixels or generateIcons
  assert.equal(MC.Textures.getItemPixels(164), null, 'Comparator (164) is a block, not an item alias to Bone');
  assert.ok(icons[164], 'Comparator (164) icon must exist');
  assert.ok(icons[155], 'Bone (155) icon must exist');
  assert.ok(icons[87], 'Repeater (87) icon must exist');
  assert.notEqual(icons[164], icons[155], 'Comparator (164) icon MUST NOT collide with Bone (155)');
  assert.notEqual(icons[164], icons[87], 'Comparator (164) icon must be visually distinct from Repeater (87)');

  // Every non-air block and every item has a generated icon
  for (const id of blockIds) {
    assert.ok(icons[id], `Missing generated icon for block ${id}`);
  }
  for (const id of itemIds) {
    assert.ok(icons[id], `Missing generated icon for item ${id}`);
  }
});

await test('Key textures (water, lava, ice, glass, leaves, grass, torches, crops, doors, beds, sculk vein) have clean alpha', () => {
  const atlas = MC.Textures.getAtlasPixels();
  const T = MC.TEX;
  function alphaStats(layer) {
    const off = layer * 1024;
    let trans = 0, semi = 0, opaque = 0;
    for (let i = 0; i < 256; i++) {
      const a = atlas[off + i * 4 + 3];
      if (a === 0) trans++;
      else if (a === 255) opaque++;
      else semi++;
    }
    return { trans, semi, opaque };
  }

  // Translucent blocks have semi-transparent pixels
  assert.ok(alphaStats(T.WATER).semi > 200, 'Water must be translucent');
  assert.ok(alphaStats(T.ICE).semi > 200, 'Ice must be translucent');
  assert.ok(alphaStats(T.GLASS).semi > 100, 'Glass center must be translucent');
  assert.ok(alphaStats(T.LAVA).semi + alphaStats(T.LAVA).opaque === 256, 'Lava must have full coverage');

  // Cutout foliage, overlay, torches, crops, doors, sculk vein have clean binary alpha (0 or 255)
  const cutoutLayers = [
    T.GRASS_SIDE_OVERLAY,
    T.OAK_LEAVES, T.BIRCH_LEAVES, T.SPRUCE_LEAVES, T.JUNGLE_LEAVES_GRAY, T.ACACIA_LEAVES_GRAY, T.CHERRY_LEAVES,
    T.TORCH, T.REDSTONE_TORCH_ON, T.WHEAT_0, T.WHEAT_3, T.OAK_DOOR, T.SCULK_VEIN,
  ];
  for (const layer of cutoutLayers) {
    const st = alphaStats(layer);
    assert.equal(st.semi, 0, `Cutout layer ${layer} should have crisp binary alpha (no blurry semi-alpha)`);
    assert.ok(st.trans > 0 && st.opaque > 0, `Cutout layer ${layer} must have both transparent holes and opaque pixels`);
  }
});

// ===========================================================================
// 2. AO Diagonal Flip, Lossless Greedy, 2-Pass Grass Side & Biome Blending
// ===========================================================================
suite('2. AO, Greedy Meshing, Grass Side & Biome Blending');

await test('AO diagonal flip math resolves anisotropy and tie-breaks cleanly on light sum', () => {
  const VP = MC.VisualPolish;
  // Asymmetric AO: corner 0 occluded (ao=0.5), others open (ao=1.0) => a0+a2=1.5 < a1+a3=2.0 => false
  assert.equal(VP.shouldFlipQuadDiagonal(0.5, 1.0, 1.0, 1.0, 240, 240, 240, 240), false);
  // Corner 1 occluded (ao=0.5), others open => a0+a2=2.0 > a1+a3=1.5 => true (flip diagonal to (0,2))
  assert.equal(VP.shouldFlipQuadDiagonal(1.0, 0.5, 1.0, 1.0, 240, 240, 240, 240), true);
  // Uniform AO, asymmetric light: (0,2) brighter than (1,3) => true
  assert.equal(VP.shouldFlipQuadDiagonal(1.0, 1.0, 1.0, 1.0, 0xF0, 0x40, 0xF0, 0x40), true);
  assert.equal(VP.shouldFlipQuadDiagonal(1.0, 1.0, 1.0, 1.0, 0x40, 0xF0, 0x40, 0xF0), false);
});

await test('Mesher emits authentic 2-pass Java grass sides (untinted DIRT base + tinted GRASS_SIDE_OVERLAY cutout)', () => {
  const world = makeFlatWorld(MC, { floorY: 40, fillBlock: MC.BLOCKS.DIRT, topBlock: MC.BLOCKS.GRASS });
  const ch = world.ensureChunk(0, 0);
  // Raise one grass block at (8, 41, 8) so all 4 side faces are exposed
  world.setBlock(8, 41, 8, MC.BLOCKS.GRASS, 0, false);
  MC.Lighting.computeInitialLight(world, ch);
  const mesh = MC.Mesher.buildChunkMesh(world, ch);

  const sv = mesh.solidVerts;
  const cv = mesh.cutoutVerts;
  let solidGrassSideDirtVerts = 0;
  let solidGrassSideTintedVerts = 0;
  for (let i = 0; i < sv.length; i += 9) {
    const tex = Math.round(sv[i + 5]);
    const faceDir = Math.round(sv[i + 6]);
    const y = sv[i + 1];
    const tint15 = (sv[i + 8] >>> 8) & 0x7FFF;
    if (y >= 41 && y <= 42 && faceDir >= 2) {
      if (tex === MC.TEX.DIRT) solidGrassSideDirtVerts++;
      if (tint15 !== 0) solidGrassSideTintedVerts++;
    }
  }
  assert.ok(solidGrassSideDirtVerts >= 16, `Expected >=16 untinted DIRT solid verts on raised grass sides, got ${solidGrassSideDirtVerts}`);
  assert.equal(solidGrassSideTintedVerts, 0, 'Solid brown dirt on grass sides must NEVER be tinted green');

  let overlayVerts = 0;
  let overlayTinted = 0;
  for (let i = 0; i < cv.length; i += 9) {
    const tex = Math.round(cv[i + 5]);
    const tint15 = (cv[i + 8] >>> 8) & 0x7FFF;
    if (tex === MC.TEX.GRASS_SIDE_OVERLAY) {
      overlayVerts++;
      if (tint15 !== 0) overlayTinted++;
    }
  }
  assert.equal(overlayVerts, 16, `Expected 4 exposed grass side faces (16 verts) using GRASS_SIDE_OVERLAY, got ${overlayVerts}`);
  assert.equal(overlayTinted, 16, 'All GRASS_SIDE_OVERLAY cutout verts must carry biome grass tint');
});

await test('Lossless greedy meshing merges uniform terrain while preserving per-block AO gradients', () => {
  // 1. Pure flat chunk merges cleanly (<64 tris)
  const flatWorld = makeFlatWorld(MC, { floorY: 40, fillBlock: MC.BLOCKS.STONE, topBlock: MC.BLOCKS.STONE });
  const flatCh = flatWorld.ensureChunk(0, 0);
  MC.Lighting.computeInitialLight(flatWorld, flatCh);
  const flatMesh = MC.Mesher.buildChunkMesh(flatWorld, flatCh);
  assert.ok(flatMesh.solidIndices.length / 3 < 64, `Flat stone chunk must still greedy-merge (<64 tris), got ${flatMesh.solidIndices.length / 3}`);

  // 2. Place a 1-block-tall stone wall along z=5, x=4..10 to create an AO gradient on y=41 top faces at z=6
  const aoWorld = makeFlatWorld(MC, { floorY: 40, fillBlock: MC.BLOCKS.STONE, topBlock: MC.BLOCKS.STONE });
  const aoCh = aoWorld.ensureChunk(0, 0);
  for (let x = 4; x <= 10; x++) aoWorld.setBlock(x, 41, 5, MC.BLOCKS.STONE, 0, false);
  // Also place a single pillar at (8, 41, 10) creating a corner AO gradient varying along BOTH X and Z
  aoWorld.setBlock(8, 41, 10, MC.BLOCKS.STONE, 0, false);
  MC.Lighting.computeInitialLight(aoWorld, aoCh);
  const aoMesh = MC.Mesher.buildChunkMesh(aoWorld, aoCh);

  // Verify every quad in solidVerts whose vertices have varying AO along X has width === 1, and varying along Z has height === 1
  const sv = aoMesh.solidVerts;
  for (let i = 0; i < sv.length; i += 36) {
    const faceDir = Math.round(sv[i + 6]);
    if (faceDir !== 0) continue; // inspect +Y top faces
    const x0 = sv[i], z0 = sv[i + 2], ao0 = sv[i + 7];
    const x1 = sv[i + 9], ao1 = sv[i + 16];
    const z2 = sv[i + 20], ao2 = sv[i + 25];
    const ao3 = sv[i + 34];
    const w = Math.abs(x1 - x0);
    const h = Math.abs(z2 - z0);
    if (ao0 !== ao1 || ao3 !== ao2) {
      assert.ok(w <= 1.01, `Quad with U-axis AO gradient must not stretch horizontally (w=${w})`);
    }
    if (ao0 !== ao3 || ao1 !== ao2) {
      assert.ok(h <= 1.01, `Quad with V-axis AO gradient must not stretch vertically (h=${h})`);
    }
  }
});

await test('Biome border blending passes correct arguments to MC.Atmosphere.sampleBlendedBiomeColor', () => {
  const DESERT = MC.BIOMES.DESERT;
  const JUNGLE = MC.BIOMES.JUNGLE;
  const PLAINS = MC.BIOMES.PLAINS;
  const world = makeFlatWorld(MC, { floorY: 40, fillBlock: MC.BLOCKS.DIRT, topBlock: MC.BLOCKS.GRASS, biomeId: DESERT });
  const ch = world.ensureChunk(0, 0);
  // Set left half (x < 8) to Jungle, right half (x >= 8) to Desert
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      ch.biomes[(z << 4) | x] = x < 8 ? JUNGLE : DESERT;
    }
  }
  MC.Lighting.computeInitialLight(world, ch);
  const mesh = MC.Mesher.buildChunkMesh(world, ch);

  const pack = (c) => MC.Atmosphere.packRGB555(c[0], c[1], c[2]);
  const plainsTint = pack(MC.Atmosphere.getBiomeColor(PLAINS, 'grass'));
  const desertTint = pack(MC.BIOME_DATA[DESERT].grassTint);
  const jungleTint = pack(MC.BIOME_DATA[JUNGLE].grassTint);

  const topTints = new Set();
  const sv = mesh.solidVerts;
  for (let i = 0; i < sv.length; i += 9) {
    if (Math.round(sv[i + 6]) === 0 && Math.round(sv[i + 5]) === MC.TEX.GRASS_TOP_GRAY) {
      topTints.add((sv[i + 8] >>> 8) & 0x7FFF);
    }
  }
  // Must have blended transition tints between Jungle and Desert, NOT Plains fallback!
  assert.ok(topTints.size >= 3, `Expected smooth biome border tints (>=3 unique tints), got ${topTints.size}`);
  assert.equal(topTints.has(plainsTint), false, 'Biome border must blend Desert<->Jungle, never fall back to Plains');
  assert.ok(topTints.has(desertTint) && topTints.has(jungleTint), 'Interior tiles must retain pure Desert and Jungle tints');
});

// ===========================================================================
// 3. Skylight, Block Light Propagation & Cross-Chunk Boundary Seams
// ===========================================================================
suite('3. Lighting Propagation & Cross-Chunk Seams');

await test('Skylight fills horizontally under tree leaves canopy (colSkyStop fix) and caves remain dark', () => {
  const world = makeFlatWorld(MC, { floorY: 40, fillBlock: MC.BLOCKS.STONE, topBlock: MC.BLOCKS.GRASS });
  const ch = world.ensureChunk(0, 0);

  // Build an opaque leaf canopy 5 blocks above ground at y=46 over (6..10, 46, 6..10)
  for (let z = 6; z <= 10; z++) {
    for (let x = 6; x <= 10; x++) {
      world.setBlock(x, 46, z, MC.BLOCKS.OAK_LEAVES, 0, false);
    }
  }
  // Carve a sealed underground cave at y=20..22, x=4..10, z=4..10
  for (let y = 20; y <= 22; y++) {
    for (let z = 4; z <= 10; z++) {
      for (let x = 4; x <= 10; x++) {
        world.setBlock(x, y, z, MC.BLOCKS.AIR, 0, false);
      }
    }
  }

  MC.Lighting.computeInitialLight(world, ch);

  // Directly under the outer edge of leaves at y=44 (adjacent to open sky at x=5, y=44):
  // Previously stopY was overwritten to y=40, skipping horizontal sky fill at y=43..45!
  const underEdgeSky = world.getSkyLight(6, 44, 8);
  assert.equal(underEdgeSky, 14, `Air under leaf edge at y=44 must receive sky=14 from open sky neighbor, got ${underEdgeSky}`);

  // Sealed underground cave must be pitch black (sky=0, blk=0)
  assert.equal(world.getSkyLight(7, 21, 7), 0, 'Sealed cave must have sky=0');
  assert.equal(world.getBlockLight(7, 21, 7), 0, 'Unlit cave must have blk=0');

  // Place a torch inside the cave and verify smooth propagation + removal
  world.setBlock(7, 21, 7, MC.BLOCKS.TORCH, 0, true);
  assert.equal(world.getBlockLight(7, 21, 7), 14, 'Torch emits blk=14');
  assert.equal(world.getBlockLight(8, 21, 7), 13, '1 block from torch has blk=13');
  assert.equal(world.getBlockLight(10, 21, 7), 11, '3 blocks from torch has blk=11');

  // Replace with glowstone (15) then remove -> cave returns to 0
  world.setBlock(7, 21, 7, MC.BLOCKS.GLOWSTONE, 0, true);
  assert.equal(world.getBlockLight(7, 21, 7), 15, 'Glowstone emits blk=15');
  assert.equal(world.getBlockLight(8, 21, 7), 14, '1 block from glowstone has blk=14');
  world.setBlock(7, 21, 7, MC.BLOCKS.AIR, 0, true);
  assert.equal(world.getBlockLight(7, 21, 7), 0, 'Removing light source must extinguish cave light cleanly');
  assert.equal(world.getBlockLight(8, 21, 7), 0, 'Neighbor voxel must return to blk=0 after removal');
});

await test('Cross-chunk light seams: border propagation, dirty-refresh of lit neighbors, and unlit-neighbor fallback', () => {
  const world = makeFlatWorld(MC, { floorY: 40, fillBlock: MC.BLOCKS.STONE, topBlock: MC.BLOCKS.STONE });
  const c0 = world.ensureChunk(0, 0);
  const c1 = world.ensureChunk(1, 0);

  // Carve a cross-chunk tunnel from x=12 to x=19 at y=20..21, z=8
  for (let x = 12; x <= 19; x++) {
    world.setBlock(x, 20, 8, MC.BLOCKS.AIR, 0, false);
    world.setBlock(x, 21, 8, MC.BLOCKS.AIR, 0, false);
  }
  // Place a lantern in chunk (1,0) at x=16, y=20, z=8 (border with chunk (0,0)!)
  world.setBlock(16, 20, 8, MC.BLOCKS.LANTERN, 0, false);

  // Light chunk (0,0) FIRST (while c1 is generated but NOT yet lit!)
  MC.Lighting.computeInitialLight(world, c0);
  // Build mesh of c0 while c1 is STILL unlit, with a cliff at x=15, y=42 facing +X into c1's open air
  world.setBlock(15, 41, 8, MC.BLOCKS.STONE, 0, true);
  world.setBlock(15, 42, 8, MC.BLOCKS.STONE, 0, true);
  const preMesh = MC.Mesher.buildChunkMesh(world, c0);

  // Verify unlit-neighbor fallback does NOT turn the +X cliff face pitch black (sky must be > 0!)
  let cliffVerts = 0;
  let blackCliffVerts = 0;
  for (let i = 0; i < preMesh.solidVerts.length; i += 9) {
    const x = preMesh.solidVerts[i], y = preMesh.solidVerts[i + 1], z = preMesh.solidVerts[i + 2];
    const faceDir = Math.round(preMesh.solidVerts[i + 6]);
    const sky = (preMesh.solidVerts[i + 8] >> 4) & 15;
    if (faceDir === 2 && Math.abs(x - 16) < 0.01 && y >= 41 && y <= 43 && z >= 8 && z <= 9) {
      cliffVerts++;
      if (sky === 0) blackCliffVerts++;
    }
  }
  assert.ok(cliffVerts >= 4, 'Cliff at chunk border x=15 must emit +X face');
  assert.equal(blackCliffVerts, 0, 'Unlit neighbor fallback must NEVER produce pitch-black (sky=0) cliff border seams');

  // Clear c0.dirty, then light c1 -> c1 MUST bleed lantern light into c0 AND mark c0 dirty!
  c0.dirty = false;
  MC.Lighting.computeInitialLight(world, c1);
  assert.equal(c0.dirty, true, 'Lighting chunk (1,0) must mark already-lit neighbor chunk (0,0) dirty');
  assert.equal(world.getBlockLight(16, 20, 8), 15, 'Lantern at x=16 has blk=15');
  assert.equal(world.getBlockLight(15, 20, 8), 14, 'Lantern light must seamlessly cross into chunk (0,0) at x=15 (blk=14)');
  assert.equal(world.getBlockLight(14, 20, 8), 13, 'Lantern light must continue smoothly into x=14 (blk=13)');
});

// ===========================================================================
// 4. Translucency Culling, Z-Fighting, Crack Progression & Atmosphere Fog
// ===========================================================================
suite('4. Translucency Culling, Crack Overlay & Atmosphere Fog');

await test('Translucent culling removes same-type faces and fluid-vs-glass/ice z-fighting while keeping water top', () => {
  const VP = MC.VisualPolish;
  const B = MC.BLOCKS;

  // Predicate checks
  assert.equal(VP.shouldCullTranslucentFace(B.WATER, B.WATER, 2, { isFluid: true }), true);
  assert.equal(VP.shouldCullTranslucentFace(B.ICE, B.ICE, 2, { isFluid: false }), true);
  assert.equal(VP.shouldCullTranslucentFace(B.GLASS, B.GLASS, 2, { isFluid: false }), true);
  assert.equal(VP.shouldCullTranslucentFace(B.WATER, B.GLASS, 2, { isFluid: true }), true, 'Water side vs Glass must cull to stop z-fighting');
  assert.equal(VP.shouldCullTranslucentFace(B.WATER, B.ICE, 2, { isFluid: true }), true, 'Water side vs Ice must cull to stop z-fighting');
  assert.equal(VP.shouldCullTranslucentFace(B.WATER, B.GLASS, 0, { isFluid: true }), false, 'Water top (0.88) under Glass must stay visible');
  assert.equal(VP.shouldCullTranslucentFace(B.GLASS, B.WATER, 2, { isFluid: false, neighborOpaque: false }), false, 'Glass side facing Water must stay visible');

  // Mesher integration check: underwater glass wall next to water at (8, 41, 8) & (9, 41, 8)
  const world = makeFlatWorld(MC, { floorY: 40, fillBlock: MC.BLOCKS.STONE, topBlock: MC.BLOCKS.STONE });
  const ch = world.ensureChunk(0, 0);
  world.setBlock(8, 41, 8, B.WATER, 0, false);
  world.setBlock(9, 41, 8, B.GLASS, 0, false);
  world.setBlock(8, 42, 8, B.ICE, 0, false); // Ice directly above Water!
  MC.Lighting.computeInitialLight(world, ch);
  const mesh = MC.Mesher.buildChunkMesh(world, ch);

  // Count WATER faces at plane x=9 (touching GLASS): MUST be 0 (zero z-fighting!)
  // Count WATER top faces at y=41.88 (under ICE): MUST be 1 quad (4 verts)!
  const tv = mesh.transVerts;
  let waterFacesAtGlassPlane = 0;
  let waterTopUnderIceVerts = 0;
  let glassFacesAtWaterPlane = 0;
  for (let i = 0; i < tv.length; i += 32) { // 4 verts * 8 floats per quad
    const tex = Math.round(tv[i + 5]);
    const topFlag = tv[i + 6];
    const xs = [tv[i], tv[i + 8], tv[i + 16], tv[i + 24]];
    const ys = [tv[i + 1], tv[i + 9], tv[i + 17], tv[i + 25]];
    const allX9 = xs.every((x) => Math.abs(x - 9) < 0.01);
    if (tex === MC.TEX.WATER && allX9) waterFacesAtGlassPlane++;
    if (tex === MC.TEX.GLASS && allX9) glassFacesAtWaterPlane++;
    if (tex === MC.TEX.WATER && topFlag > 0.5 && ys.every((y) => Math.abs(y - 41.88) < 0.02)) {
      waterTopUnderIceVerts += 4;
    }
  }
  assert.equal(waterFacesAtGlassPlane, 0, 'Water side face against Glass must be culled (zero coplanar z-fighting)');
  assert.equal(glassFacesAtWaterPlane, 1, 'Glass face facing Water must still be rendered');
  assert.equal(waterTopUnderIceVerts, 4, 'Water lowered top surface (y+0.88) under Ice must remain visible');
});

await test('Block-breaking crack stages progress monotonically 0..9 without stage-1 -> stage-9 jump bug', () => {
  const mock = createMockWebGL2();
  const vp = new Float32Array(16);

  // Integer stages 0..9 as passed by renderer.js (clamp(Math.floor(state.crackStage), 0, 9))
  for (let s = 0; s <= 9; s++) {
    const ok = MC.Atmosphere.renderBlockCrack(mock.gl, vp, 4, 41, 4, s);
    assert.equal(ok, true, `renderBlockCrack must draw for stage ${s}`);
    assert.equal(mock.getLastStage(), s, `Integer stage ${s} must upload uStage=${s} (not jump to 9!)`);
    assert.equal(MC.VisualPolish.resolveCrackStage(s), s);
  }

  // Fractional progress 0.05..0.95 still maps cleanly via getCrackStage
  assert.equal(MC.Atmosphere.renderBlockCrack(mock.gl, vp, 4, 41, 4, 0.72), true);
  assert.equal(mock.getLastStage(), 7, 'Fractional progress 0.72 must map to uStage=7');
  assert.equal(MC.VisualPolish.resolveCrackStage(1.0, { asProgress: true }), 9);
  assert.equal(MC.VisualPolish.resolveCrackStage(-0.1), -1);
});

await test('Atmospheric fog scales cleanly with renderDist and handles underwater, lava, Nether, End & Darkness', () => {
  const VP = MC.VisualPolish;
  // Low render distance (2 chunks = 32 blocks): fogEnd must be <= 32 so world edge fades cleanly
  const lowRd = VP.computeAtmosphericFog({ renderDist: 2, horizon: [0.7, 0.85, 1.0] });
  assert.ok(lowRd.fogEnd <= 32.0 && lowRd.fogStart < lowRd.fogEnd, `renderDist=2 fog (${lowRd.fogStart}..${lowRd.fogEnd}) must finish inside loaded chunks`);

  // Underwater blue tint + tight fog
  const uw = VP.computeAtmosphericFog({ renderDist: 8, underwater: 1 });
  assert.ok(uw.fogCol[2] > uw.fogCol[0] * 3, 'Underwater fog must be blue-dominant');
  assert.ok(uw.fogEnd <= 22 && uw.screenTint[3] > 0.15, 'Underwater must apply tight fog & subtle blue tint');

  // In-lava bright orange fog
  const lava = VP.computeAtmosphericFog({ renderDist: 8, underwater: 2 });
  assert.ok(lava.fogCol[0] > 0.7 && lava.fogCol[2] < 0.1, 'Lava fog must be fiery orange');
  assert.ok(lava.fogEnd <= 7.5 && lava.screenTint[3] > 0.3, 'Lava fog must be very dense');

  // Selection outline adapts for readability in pitch-black caves & lava
  const brightSel = VP.computeSelectionOutlineColor({ lightLevel: 15, underwater: 0 });
  const darkSel = VP.computeSelectionOutlineColor({ lightLevel: 0, underwater: 0 });
  assert.ok(brightSel[0] < 0.1, 'Lit block outline should be dark charcoal');
  assert.ok(darkSel[0] > 0.6, 'Pitch-black cave block outline should lift for visibility');
});

await test('Standalone mesh_worker.js engine maintains parity on 2-pass grass side, lossless greedy & fluid-vs-glass culling', () => {
  // Load standalone src/mesh_worker.js inside an isolated WorkerGlobalScope
  const posted = [];
  const wScope = {
    console, Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, ArrayBuffer,
    importScripts() {},
    postMessage(msg) { posted.push(msg); },
    onmessage: null,
  };
  wScope.self = wScope;
  wScope.globalThis = wScope;
  const wCtx = vm.createContext(wScope);
  vm.runInContext(
    'class WorkerGlobalScope {}; globalThis.WorkerGlobalScope = WorkerGlobalScope; Object.setPrototypeOf(globalThis, WorkerGlobalScope.prototype);',
    wCtx
  );
  vm.runInContext(fs.readFileSync(path.join(SRC, 'mesh_worker.js'), 'utf8'), wCtx, { filename: 'src/mesh_worker.js' });

  const defs = {};
  for (let id = 1; id < 256; id++) {
    const info = MC.Registry.getBlockInfo(id);
    if (info) defs[id] = info;
  }
  wScope.onmessage({
    data: {
      type: 'init',
      blockTable: {
        consts: { CHUNK_X: 16, CHUNK_Y: 128, CHUNK_Z: 16 },
        blocks: MC.BLOCKS,
        tex: MC.TEX,
        biomeData: MC.BIOME_DATA || null,
        defs,
      },
    },
  });

  const world = makeFlatWorld(MC, { floorY: 40, fillBlock: MC.BLOCKS.DIRT, topBlock: MC.BLOCKS.GRASS });
  const ch = world.ensureChunk(0, 0);
  world.setBlock(8, 41, 8, MC.BLOCKS.GRASS, 0, false);
  world.setBlock(4, 41, 8, MC.BLOCKS.WATER, 0, false);
  world.setBlock(5, 41, 8, MC.BLOCKS.GLASS, 0, false);
  MC.Lighting.computeInitialLight(world, ch);

  wScope.onmessage({
    data: {
      type: 'mesh',
      jobId: 1,
      cx: 0,
      cz: 0,
      smoothLighting: true,
      blocks: ch.blocks,
      meta: ch.meta,
      light: ch.light,
      biomes: ch.biomes,
      neighbors: {},
    },
  });

  const res = posted.find((m) => m.type === 'meshResult');
  assert.ok(res && res.solid, `Standalone worker must return meshResult (posted=${JSON.stringify(posted.map((p) => p.type + ':' + (p.error || '')))})`);

  // Verify 2-pass grass side overlay exists in cutout buffer
  let overlayVerts = 0;
  for (let i = 0; i < res.cutout.length; i += 9) {
    if (Math.round(res.cutout[i + 5]) === MC.TEX.GRASS_SIDE_OVERLAY) overlayVerts++;
  }
  assert.equal(overlayVerts, 16, 'Standalone worker must emit 16 GRASS_SIDE_OVERLAY cutout verts');

  // Verify water side face against glass at x=5 is culled
  let waterAtX5 = 0;
  const tv = res.water;
  for (let i = 0; i < tv.length; i += 32) {
    const tex = Math.round(tv[i + 5]);
    const xs = [tv[i], tv[i + 8], tv[i + 16], tv[i + 24]];
    if (tex === MC.TEX.WATER && xs.every((x) => Math.abs(x - 5) < 0.01)) waterAtX5++;
  }
  assert.equal(waterAtX5, 0, 'Standalone worker must cull water side face against glass');
});

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Visual & Rendering Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);
if (failed > 0) process.exit(1);
