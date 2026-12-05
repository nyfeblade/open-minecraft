#!/usr/bin/env node
/**
 * Comprehensive OpenVoxel Assets & Audio Verification Suite
 *
 * Verifies:
 *  1. Every block ID & item ID has a valid 16x16 pixel-art texture/sprite with zero
 *     missing/undefined layers, clean cutout alpha, and rich pixel-art contrast.
 *  2. SELF_LUMINOUS_LAYERS in src/visual_polish.js matches MC.TEX 1:1.
 *  3. Zero smooth vector <svg> primitives in src/shop.js; every shop item & quest icon
 *     uses crisp pixel-grid art or chunky 3D voxel canvas renders; distinct artwork per item.
 *  4. Skin Studio previews enforce imageSmoothingEnabled = false, support getShopSkinPixels
 *     for every shop skin, render pixelated head thumbs, and support overlay ghost underlays.
 *  5. Every SFX file referenced in src/audio.js exists on disk under assets/sfx/.
 *  6. Every material category & required interaction sound works cleanly with volume
 *     controls, cooldown throttling, global polyphony capping, and capture stream export.
 *  7. `node --check` passes on every asset/audio source file.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function test(name, fn) {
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

function loadScripts(relPaths, extraGlobals = {}) {
  const ctx = {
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
    Promise,
    Uint8Array,
    Uint8ClampedArray,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    Float32Array,
    ArrayBuffer,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    MC: {},
    ...extraGlobals,
  };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const rel of relPaths) {
    const abs = path.join(ROOT, rel);
    const code = fs.readFileSync(abs, 'utf8');
    vm.runInContext(code, ctx, { filename: abs });
  }
  return ctx;
}

function createFakeAudioContext(initialTime = 1.0) {
  let currentTime = initialTime;
  const createdNodes = [];
  let startedSources = 0;

  function makeParam(initial = 1) {
    return {
      value: initial,
      setValueAtTime(v) { this.value = v; },
      linearRampToValueAtTime(v) { this.value = v; },
      exponentialRampToValueAtTime(v) { this.value = v; },
      setTargetAtTime(v) { this.value = v; },
      cancelScheduledValues() {},
    };
  }
  function makeNode(type) {
    const n = {
      type,
      connectedTo: [],
      connect(dest) { this.connectedTo.push(dest); return dest; },
      disconnect() {},
    };
    createdNodes.push(n);
    return n;
  }

  const audioCtx = {
    state: 'running',
    sampleRate: 44100,
    get currentTime() { return currentTime; },
    set currentTime(t) { currentTime = t; },
    destination: makeNode('destination'),
    resume() { return Promise.resolve(); },
    createGain() {
      const n = makeNode('gain');
      n.gain = makeParam(1);
      return n;
    },
    createBiquadFilter() {
      const n = makeNode('biquad');
      n.frequency = makeParam(1000);
      n.Q = makeParam(1);
      n.gain = makeParam(0);
      return n;
    },
    createDynamicsCompressor() {
      const n = makeNode('compressor');
      n.threshold = makeParam(-12);
      n.knee = makeParam(18);
      n.ratio = makeParam(6);
      n.attack = makeParam(0.003);
      n.release = makeParam(0.15);
      return n;
    },
    createConvolver() {
      const n = makeNode('convolver');
      n.buffer = null;
      return n;
    },
    createStereoPanner() {
      const n = makeNode('panner');
      n.pan = makeParam(0);
      return n;
    },
    createOscillator() {
      const n = makeNode('oscillator');
      n.frequency = makeParam(440);
      n.detune = makeParam(0);
      n.start = () => { startedSources++; };
      n.stop = () => {};
      return n;
    },
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData(c) { return data[c]; },
      };
    },
    createBufferSource() {
      const n = makeNode('bufferSource');
      n.buffer = null;
      n.loop = false;
      n.playbackRate = makeParam(1);
      n.start = () => { startedSources++; };
      n.stop = () => {};
      return n;
    },
    createMediaStreamDestination() {
      const n = makeNode('mediaStreamDest');
      n.stream = { id: 'fake-capture-stream', getAudioTracks: () => [{ kind: 'audio' }] };
      return n;
    },
    _getStartedCount() { return startedSources; },
    _resetStartedCount() { startedSources = 0; },
  };
  return audioCtx;
}

function makeMockCanvas(w = 150, h = 184) {
  const ops = [];
  const ctx = {
    imageSmoothingEnabled: true,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    clearRect(...a) { ops.push(['clearRect', ...a]); },
    fillRect(...a) { ops.push(['fillRect', ...a]); },
    strokeRect(...a) { ops.push(['strokeRect', ...a]); },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() { ops.push(['fill', this.fillStyle]); },
    createImageData(cw, ch) { return { width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }; },
    putImageData() { ops.push(['putImageData']); },
    _ops: ops,
  };
  return {
    width: w,
    height: h,
    style: {},
    className: '',
    getContext(kind) { return kind === '2d' ? ctx : null; },
    toDataURL() { return 'data:image/png;base64,AA=='; },
    addEventListener() {},
    removeEventListener() {},
    _ctx: ctx,
  };
}

function layerStats(atlas, layer) {
  const off = layer * 16 * 16 * 4;
  let opaque = 0;
  let semi = 0;
  let transparent = 0;
  let sumL = 0;
  const lums = [];
  const colors = new Set();
  for (let i = 0; i < 256; i++) {
    const r = atlas[off + i * 4];
    const g = atlas[off + i * 4 + 1];
    const b = atlas[off + i * 4 + 2];
    const a = atlas[off + i * 4 + 3];
    assert.ok(Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) && Number.isFinite(a), `NaN pixel in layer ${layer}`);
    if (a === 0) { transparent++; continue; }
    if (a === 255) opaque++;
    else semi++;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    sumL += lum;
    lums.push(lum);
    colors.add(`${r},${g},${b}`);
  }
  const n = lums.length || 1;
  const mean = sumL / n;
  let variance = 0;
  for (const l of lums) variance += (l - mean) * (l - mean);
  const std = Math.sqrt(variance / n);
  return { opaque, semi, transparent, mean, std, colors: colors.size };
}

console.log('\n=== OpenVoxel Assets & Audio Comprehensive Audit Tests ===\n');

// ---------------------------------------------------------------------------
// 1. Block & Item Textures + Visual Polish
// ---------------------------------------------------------------------------
console.log('1. Block & Item Textures + Visual Polish');

test('Every registered block ID & item ID has a valid 16x16 texture/sprite with zero missing or flat fallbacks', () => {
  const ctx = loadScripts(['src/registry.js', 'src/textures.js', 'src/visual_polish.js']);
  const MC = ctx.MC;
  const atlas = MC.Textures.getAtlasPixels();
  assert.equal(atlas.length, 256 * 16 * 16 * 4, 'Atlas should be 256 16x16 RGBA layers');

  // Check every registered non-air block
  const blockIds = Object.values(MC.BLOCKS).filter((id) => typeof id === 'number' && id > 0);
  assert.ok(blockIds.length >= 170, `Expected >=170 blocks, got ${blockIds.length}`);
  for (const id of blockIds) {
    const faces = MC.Textures.getBlockFaceLayers(id);
    assert.ok(Array.isArray(faces) && faces.length === 6, `Block ${id} must have 6 face layers`);
    for (let f = 0; f < 6; f++) {
      const layer = faces[f];
      assert.ok(Number.isInteger(layer) && layer >= 0 && layer < 256, `Block ${id} face ${f} out-of-bounds layer ${layer}`);
      const st = layerStats(atlas, layer);
      assert.ok(st.opaque + st.semi > 0, `Block ${id} face ${f} (layer ${layer}) is completely blank`);
      assert.ok(st.colors >= 4, `Block ${id} face ${f} (layer ${layer}) has too few colors (${st.colors})`);
    }
  }

  // Check every registered item sprite
  const itemIds = Object.values(MC.ITEMS).filter((id) => typeof id === 'number');
  assert.ok(itemIds.length >= 130, `Expected >=130 items, got ${itemIds.length}`);
  for (const id of itemIds) {
    const px = MC.Textures.getItemPixels(id);
    assert.ok(px && px.length === 16 * 16 * 4, `Item ${id} missing 16x16 sprite`);
    let nonEmpty = 0;
    const cols = new Set();
    for (let i = 0; i < 256; i++) {
      const a = px[i * 4 + 3];
      if (a > 0) {
        nonEmpty++;
        cols.add(`${px[i * 4]},${px[i * 4 + 1]},${px[i * 4 + 2]}`);
      }
    }
    assert.ok(nonEmpty >= 20, `Item ${id} sprite is too sparse (${nonEmpty} px)`);
    assert.ok(cols.size >= 3, `Item ${id} sprite is flat (${cols.size} colors)`);
  }
});

test('Upgraded textures have crisp pixel-art contrast and binary cutout alpha on REDSTONE_WIRE', () => {
  const ctx = loadScripts(['src/registry.js', 'src/textures.js', 'src/visual_polish.js']);
  const MC = ctx.MC;
  const atlas = MC.Textures.getAtlasPixels();
  const T = MC.TEX;

  // Binary alpha strictly enforced on REDSTONE_WIRE_DOT & REDSTONE_WIRE_LINE
  for (const name of ['REDSTONE_WIRE_DOT', 'REDSTONE_WIRE_LINE']) {
    const st = layerStats(atlas, T[name]);
    assert.equal(st.semi, 0, `${name} must have 0 semi-alpha pixels in cutout pass (got ${st.semi})`);
    assert.ok(st.opaque >= 30, `${name} must have crisp opaque dust pixels`);
  }

  // Upgraded terrain textures must have genuine pixel-art tonal contrast (not flat solid color)
  const upgradedMinStd = {
    SNOW: 4.5,
    CLAY: 7.5,
    SAND: 8.5,
    RED_SAND: 9.0,
    WOOL: 9.0,
    WOOL_RED: 10.0,
    WOOL_BLUE: 10.0,
    TERRACOTTA_0: 6.5,
    CONCRETE_WHITE: 4.5,
    SPRUCE_LOG_SIDE: 12.0,
    JUNGLE_LOG_SIDE: 12.0,
  };
  for (const [name, minStd] of Object.entries(upgradedMinStd)) {
    const st = layerStats(atlas, T[name]);
    assert.ok(st.std >= minStd, `${name} contrast std=${st.std.toFixed(2)} should be >= ${minStd}`);
  }

  // Upgraded sprite layers have rich tonal variation (>12 unique colors)
  for (const name of ['CAMPFIRE_FIRE', 'SOUL_FIRE', 'BAMBOO_LEAVES', 'BREWING_STAND', 'PORTAL']) {
    const st = layerStats(atlas, T[name]);
    assert.ok(st.colors >= 12, `${name} should have rich pixel shading (>=12 colors, got ${st.colors})`);
  }

  // GLASS keeps crisp beveled frame + translucent interior
  const glassSt = layerStats(atlas, T.GLASS);
  assert.ok(glassSt.semi > 100, 'GLASS must stay cleanly semi-transparent');
  assert.ok(glassSt.colors >= 5, `GLASS should have multi-tone beveled border + sparkle (got ${glassSt.colors})`);

  // Upgraded sparse items: STRING, GLASS_BOTTLE, NETHER_STAR
  const countColors = (px) => {
    const s = new Set();
    let op = 0;
    for (let i = 0; i < 256; i++) {
      if (px[i * 4 + 3] > 0) {
        if (px[i * 4 + 3] === 255) op++;
        s.add(`${px[i * 4]},${px[i * 4 + 1]},${px[i * 4 + 2]}`);
      }
    }
    return { colors: s.size, opaque: op };
  };
  assert.ok(countColors(MC.Textures.getItemPixels(MC.ITEMS.STRING)).colors >= 5, 'STRING sprite should have 5+ silk shading tones');
  assert.ok(countColors(MC.Textures.getItemPixels(MC.ITEMS.GLASS_BOTTLE)).opaque >= 40, 'GLASS_BOTTLE rim & outline should be crisp');
  assert.ok(countColors(MC.Textures.getItemPixels(MC.ITEMS.NETHER_STAR)).colors >= 5, 'NETHER_STAR should have multi-tone celestial core');
});

test('SELF_LUMINOUS_LAYERS matches MC.TEX 1:1 and textures.js sets imageSmoothingEnabled = false', () => {
  const ctx = loadScripts(['src/registry.js', 'src/textures.js', 'src/visual_polish.js']);
  const { TEX, VisualPolish } = ctx.MC;
  const sl = VisualPolish.SELF_LUMINOUS_LAYERS;
  for (const [k, v] of Object.entries(sl)) {
    assert.equal(TEX[k], v, `SELF_LUMINOUS_LAYERS.${k} (${v}) must equal MC.TEX.${k} (${TEX[k]})`);
  }
  assert.equal(sl.LAVA, TEX.LAVA);
  assert.equal(sl.PORTAL, TEX.PORTAL);
  assert.equal(sl.END_PORTAL_STARFIELD, TEX.END_PORTAL_STARFIELD);

  // Verify nearest-neighbor discipline in generateIcons & getSkinCanvas
  const created = [];
  const domCtx = loadScripts(['src/registry.js', 'src/textures.js'], {
    document: {
      createElement(tag) {
        const c = makeMockCanvas(32, 32);
        created.push(c);
        return c;
      },
    },
  });
  domCtx.MC.Textures.getSkinCanvas(0);
  domCtx.MC.Textures.generateIcons();
  assert.ok(created.length >= 2);
  for (const c of created) {
    assert.equal(c._ctx.imageSmoothingEnabled, false, 'Texture canvas context must set imageSmoothingEnabled = false');
  }
});

// ---------------------------------------------------------------------------
// 2. Shop & Skin Studio Pixel-Art / 3D Voxel Previews
// ---------------------------------------------------------------------------
console.log('\n2. Shop & Skin Studio Previews');

test('Zero smooth vector SVG primitives in src/shop.js and unique crisp pixel-art sprites per item/quest', () => {
  const shopSrc = fs.readFileSync(path.join(ROOT, 'src/shop.js'), 'utf8');
  const smoothTagRe = /<(path|circle|ellipse|polygon|polyline|line)\b/i;
  assert.equal(smoothTagRe.test(shopSrc), false, 'src/shop.js must not contain any smooth vector SVG primitives');

  const ctx = loadScripts(['src/shop.js']);
  const Shop = ctx.MC.Shop;
  const catalog = Shop.getCatalog();
  assert.ok(catalog.length >= 25, `Expected >=25 shop items, got ${catalog.length}`);

  const byCat = { skin: new Set(), emote: new Set(), trail: new Set(), blueprint: new Set() };
  for (const item of catalog) {
    const svg = Shop.renderItemArtworkSvg(item);
    assert.ok(svg.includes('<svg') && svg.includes('shape-rendering="crispEdges"'), `${item.id} must render crispEdges pixel SVG`);
    assert.equal(smoothTagRe.test(svg), false, `${item.id} SVG must only use pixel <rect> elements`);
    if (byCat[item.category]) byCat[item.category].add(svg);
  }
  assert.equal(byCat.skin.size, Shop.getCatalog('skin').length, 'Every shop skin must have unique pixel-art artwork');
  assert.equal(byCat.emote.size, Shop.getCatalog('emote').length, 'Every shop emote must have a distinct pixel-art pose');
  assert.equal(byCat.trail.size, Shop.getCatalog('trail').length, 'Every shop trail must have a distinct pixel-art pattern');
  assert.equal(byCat.blueprint.size, Shop.getCatalog('blueprint').length, 'Every blueprint must have unique voxel architecture art');

  // Quest icons
  const questIcons = ['pickaxe', 'sword', 'craft', 'emerald', 'globe', 'star', 'trophy', 'blueprint'];
  const qSvgs = new Set();
  for (const icon of questIcons) {
    const qSvg = Shop.renderQuestIconSvg(icon, 20);
    assert.ok(qSvg.includes('shape-rendering="crispEdges"'), `Quest icon ${icon} must use crispEdges`);
    assert.equal(smoothTagRe.test(qSvg), false, `Quest icon ${icon} must not use smooth vector tags`);
    qSvgs.add(qSvg);
  }
  assert.equal(qSvgs.size, questIcons.length, 'Every quest icon must be unique');
});

test('Skin Studio exports getShopSkinPixels, enforces pixelated canvas rendering, and powers Shop 3D Try-On', () => {
  const ctx = loadScripts(['src/shop.js', 'src/skin_studio.js']);
  const { Shop, SkinStudio } = ctx.MC;

  assert.equal(typeof SkinStudio.getShopSkinPixels, 'function', 'MC.SkinStudio.getShopSkinPixels must be exported');
  for (const skinItem of Shop.getCatalog('skin')) {
    const px = SkinStudio.getShopSkinPixels(skinItem.id);
    assert.ok(px instanceof Uint8ClampedArray && px.length === 64 * 64 * 4, `getShopSkinPixels(${skinItem.id}) must return 64x64 RGBA buffer`);
    let opaque = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i] > 0) opaque++;
    assert.ok(opaque > 400, `Shop skin ${skinItem.id} buffer must contain non-blank pixels`);
  }

  // Verify render3DPreview & renderHeadPreviewCanvas set imageSmoothingEnabled = false
  const c3d = makeMockCanvas(150, 184);
  const proj = SkinStudio.render3DPreview(c3d, SkinStudio.getShopSkinPixels('skin_warden_armor'), {
    yaw: -0.4,
    pitch: 0.14,
    walkPhase: 0.4,
    cosmetics: {
      cape: Shop.getItem('cape_ender_dragon'),
      hat: Shop.getItem('hat_golden_crown'),
      trail: Shop.getItem('trail_blaze_embers'),
    },
    emote: 'cheer',
  });
  assert.equal(c3d._ctx.imageSmoothingEnabled, false, 'render3DPreview must disable image smoothing');
  assert.ok(proj && proj.faces && proj.faces.length > 0, 'render3DPreview must project 3D voxel faces');

  const cHead = makeMockCanvas(16, 16);
  SkinStudio.renderHeadPreviewCanvas(cHead, SkinStudio.getShopSkinPixels('skin_cyber_samurai'));
  assert.equal(cHead._ctx.imageSmoothingEnabled, false, 'renderHeadPreviewCanvas must disable image smoothing');
  assert.ok(cHead._ctx._ops.some((op) => op[0] === 'fillRect'), 'renderHeadPreviewCanvas must draw head pixels');

  // Verify no smooth SVG tags exist in skin_studio.js
  const skinSrc = fs.readFileSync(path.join(ROOT, 'src/skin_studio.js'), 'utf8');
  assert.equal(/<svg\b/i.test(skinSrc), false, 'src/skin_studio.js should use pixelated canvas renders, not SVGs');
});

// ---------------------------------------------------------------------------
// 3. Audio & SFX Completeness, Material Coverage, Polyphony & Volume Staging
// ---------------------------------------------------------------------------
console.log('\n3. Audio & SFX Completeness');

test('Every SFX file referenced in src/audio.js exists on disk under assets/sfx/ and matches manifest.json', () => {
  const ctx = loadScripts(['src/audio.js']);
  const manifest = ctx.MC.Audio.getSfxManifest();
  const diskManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/sfx/manifest.json'), 'utf8'));
  const diskFiles = new Set(fs.readdirSync(path.join(ROOT, 'assets/sfx')).filter((f) => f.endsWith('.mp3')));

  const clipEntries = Object.entries(manifest.clips);
  assert.ok(clipEntries.length >= 60, `Expected >=60 SFX clips, got ${clipEntries.length}`);
  for (const [clipName, info] of clipEntries) {
    const abs = path.join(ROOT, 'assets/sfx', info.file);
    assert.ok(fs.existsSync(abs), `Missing SFX file on disk: assets/sfx/${info.file} (clip ${clipName})`);
    const stat = fs.statSync(abs);
    assert.ok(stat.size > 500, `SFX file assets/sfx/${info.file} is unexpectedly tiny (${stat.size} B)`);
    assert.ok(diskManifest.clips[clipName], `Clip ${clipName} missing from assets/sfx/manifest.json`);
  }
  for (const file of diskFiles) {
    const clipName = file.replace(/\.mp3$/, '');
    assert.ok(manifest.clips[clipName], `Orphan MP3 on disk not registered in src/audio.js: ${file}`);
  }
});

test('Every material category (stone, wood, grass, dirt, sand, gravel, glass, metal, snow, wool, leaves, water, lava, fire, netherrack, amethyst, sculk, slime) plays cleanly', () => {
  const fakeCtx = createFakeAudioContext(2.0);
  const ctx = loadScripts(['src/audio.js'], { AudioContext: function () { return fakeCtx; } });
  const Audio = ctx.MC.Audio;
  Audio.init();

  const materials = [
    'stone', 'wood', 'grass', 'dirt', 'sand', 'gravel', 'glass', 'metal',
    'snow', 'wool', 'leaves', 'water', 'lava', 'fire', 'netherrack',
    'amethyst', 'sculk', 'slime',
  ];
  for (const mat of materials) {
    for (const mode of ['Step', 'Dig', 'Break', 'Place']) {
      fakeCtx.currentTime += 0.25; // advance past cooldowns & polyphony
      fakeCtx._resetStartedCount();
      Audio['play' + mode](mat);
      assert.ok(fakeCtx._getStartedCount() > 0, `Material '${mat}' play${mode} produced no audio sources`);
    }
  }
});

test('Every required gameplay interaction sound exists and triggers audio cleanly', () => {
  const fakeCtx = createFakeAudioContext(2.0);
  const ctx = loadScripts(['src/audio.js'], { AudioContext: function () { return fakeCtx; } });
  const Audio = ctx.MC.Audio;
  Audio.init();

  const calls = [
    ['playFlint', () => Audio.playFlint()],
    ['playFlintSteel', () => Audio.playFlintSteel()],
    ['playFireIgnite', () => Audio.playFireIgnite()],
    ['playFireCrackle', () => Audio.playFireCrackle()],
    ['playFireExtinguish', () => Audio.playFireExtinguish()],
    ['playDoor(true)', () => Audio.playDoor(true)],
    ['playDoorOpen', () => Audio.playDoorOpen()],
    ['playDoorClose', () => Audio.playDoorClose()],
    ['playTrapdoor(true)', () => Audio.playTrapdoor(true)],
    ['playTrapdoor(false)', () => Audio.playTrapdoor(false)],
    ['playFenceGate(true)', () => Audio.playFenceGate(true)],
    ['playFenceGate(false)', () => Audio.playFenceGate(false)],
    ['playChestOpen', () => Audio.playChestOpen(true)],
    ['playChestClose', () => Audio.playChestClose()],
    ['playLeverClick', () => Audio.playLeverClick(true)],
    ['playButtonClick', () => Audio.playButtonClick(false)],
    ['playTntFuse', () => Audio.playTntFuse()],
    ['playExplosion', () => Audio.playExplosion()],
    ['playBowDraw', () => Audio.playBowDraw()],
    ['playBow', () => Audio.playBow()],
    ['playBowRelease', () => Audio.playBowRelease()],
    ['playArrowHit', () => Audio.playArrowHit()],
    ['playEat', () => Audio.playEat()],
    ['playEatCrunch', () => Audio.playEatCrunch()],
    ['playDrink', () => Audio.playDrink()],
    ['playBucketFill(water)', () => Audio.playBucketFill('water')],
    ['playBucketEmpty(water)', () => Audio.playBucketEmpty('water')],
    ['playBucketFill(lava)', () => Audio.playBucketFill('lava')],
    ['playBucketEmpty(lava)', () => Audio.playBucketEmpty('lava')],
    ['playAnvilClang', () => Audio.playAnvilClang()],
    ['playSplash', () => Audio.playSplash()],
    ['playSwim', () => Audio.playSwim()],
    ['playMobHurt(zombie)', () => Audio.playMobHurt('zombie')],
    ['playMobAmbient(cow)', () => Audio.playMobAmbient('cow')],
    ['playMobDeath(skeleton)', () => Audio.playMobDeath('skeleton')],
    ['playXpOrb', () => Audio.playXpOrb()],
    ['playLevelUp', () => Audio.playLevelUp()],
    ['playShieldBlock', () => Audio.playShieldBlock()],
    ['playClick', () => Audio.playClick()],
    ['playUiClick', () => Audio.playUiClick()],
  ];

  for (const [label, fn] of calls) {
    fakeCtx.currentTime += 0.35;
    fakeCtx._resetStartedCount();
    fn();
    assert.ok(fakeCtx._getStartedCount() > 0, `Interaction sound ${label} produced no audio sources`);
  }

  // Verify spatial playAt works for new interaction aliases too (listener defaults to y=64)
  Audio.updateListener(0, 64, 0, 0, 0);
  for (const cue of ['fireIgnite', 'fireCrackle', 'fireExtinguish', 'doorClose', 'trapdoor', 'fenceGate', 'leverClick', 'buttonClick', 'bowDraw', 'bucketFill', 'bucketEmpty', 'anvilClang', 'tntFuse']) {
    fakeCtx.currentTime += 0.35;
    fakeCtx._resetStartedCount();
    Audio.playAt(cue, 2, 64, 2);
    assert.ok(fakeCtx._getStartedCount() > 0, `playAt('${cue}', 2, 64, 2) produced no audio sources`);
  }

  // Capture stream export (used by src/replays.js)
  assert.equal(typeof Audio.createCaptureStream, 'function', 'createCaptureStream must be exported');
  const stream = Audio.createCaptureStream();
  assert.ok(stream && stream.id === 'fake-capture-stream', 'createCaptureStream must return MediaStream');
});

test('Volume staging, mute gating, and global polyphony cap prevent clipping/overload', () => {
  const fakeCtx = createFakeAudioContext(10.0);
  const ctx = loadScripts(['src/audio.js'], { AudioContext: function () { return fakeCtx; } });
  const Audio = ctx.MC.Audio;
  Audio.init();

  Audio.setVolumes({ master: 0.75, sfx: 0.65, music: 0.30 });
  const vols = Audio.getVolumes();
  assert.equal(vols.master, 0.75);
  assert.equal(vols.sfx, 0.65);
  assert.equal(vols.music, 0.30);

  // Mute stops all triggers
  Audio.setMuted(true);
  fakeCtx._resetStartedCount();
  Audio.playExplosion();
  assert.equal(fakeCtx._getStartedCount(), 0, 'Muted audio must not emit sources');
  Audio.setMuted(false);

  // Flood 40 simultaneous non-priority material breaks at same timestamp => capped at 24 active slots
  const mats = ['stone', 'wood', 'grass', 'dirt', 'sand', 'gravel', 'snow', 'wool', 'leaves', 'lava', 'netherrack', 'slime'];
  for (let i = 0; i < 40; i++) {
    Audio.playBreak(mats[i % mats.length]);
  }
  const stats = Audio.getPolyphonyStats();
  assert.equal(stats.max, 24, 'Global polyphony cap should be 24');
  assert.ok(stats.active <= 24, `Active voices (${stats.active}) must not exceed cap (24)`);
  assert.ok(stats.dropped > 0, 'Excess simultaneous non-priority voices must be cleanly dropped by polyphony cap');

  // Priority cue (explosion) still plays even while polyphony slots are saturated!
  fakeCtx._resetStartedCount();
  Audio.playExplosion();
  assert.ok(fakeCtx._getStartedCount() > 0, 'Priority explosion cue must still fire under polyphony load');

  // Advancing time frees expired voice slots cleanly
  fakeCtx.currentTime += 5.0;
  const after = Audio.getPolyphonyStats();
  assert.equal(after.active, 0, 'Expired voices must prune cleanly as AudioContext time advances');
});

// ---------------------------------------------------------------------------
// 4. Syntax Validation (node --check)
// ---------------------------------------------------------------------------
console.log('\n4. Syntax Validation');

test('node --check passes on every modified asset & audio module', () => {
  const files = [
    'src/textures.js',
    'src/visual_polish.js',
    'src/audio.js',
    'src/shop.js',
    'src/skin_studio.js',
  ];
  for (const rel of files) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
