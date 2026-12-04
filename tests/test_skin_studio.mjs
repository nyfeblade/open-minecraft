import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcPath = path.join(rootDir, 'src', 'skin_studio.js');
const srcCode = fs.readFileSync(srcPath, 'utf8');

function createMockStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    _map: map
  };
}

function createMockDOM() {
  const makeCtx = () => {
    let drawCalls = 0;
    return {
      get drawCalls() { return drawCalls; },
      clearRect() { drawCalls++; },
      fillRect() { drawCalls++; },
      strokeRect() { drawCalls++; },
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      ellipse() {},
      fill() { drawCalls++; },
      createLinearGradient() { return { addColorStop() {} }; },
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1
    };
  };
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      value: '',
      type: '',
      placeholder: '',
      title: '',
      disabled: false,
      style: {},
      children: [],
      parentNode: null,
      width: 0,
      height: 0,
      _ctx: tag === 'canvas' ? makeCtx() : null,
      ownerDocument: null,
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const i = this.children.indexOf(child);
        if (i >= 0) {
          this.children.splice(i, 1);
          child.parentNode = null;
        }
        return child;
      },
      getContext(type) { return type === '2d' ? this._ctx : null; },
      getBoundingClientRect() { return { left: 0, top: 0, width: this.width || 256, height: this.height || 256 }; },
      set innerHTML(val) { if (val === '') this.children = []; },
      get innerHTML() { return ''; }
    };
    return el;
  };
  const doc = {
    createElement(tag) {
      const el = makeEl(tag);
      el.ownerDocument = doc;
      return el;
    }
  };
  const container = doc.createElement('div');
  return { doc, container };
}

function loadStudio(storage = createMockStorage()) {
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
    Promise,
    Error,
    Uint8Array,
    Uint8ClampedArray,
    Uint16Array,
    Uint32Array,
    Int16Array,
    DataView,
    ArrayBuffer,
    localStorage: storage
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(srcCode, sandbox, { filename: 'skin_studio.js' });
  return { SkinStudio: sandbox.MC.SkinStudio, window: sandbox, storage };
}

let passed = 0;
function plain(v) { return JSON.parse(JSON.stringify(v)); }
function assertBytesEqual(a, b, msg) {
  assert.equal(a.length, b.length, msg || 'Buffer length mismatch');
  assert.equal(Buffer.from(a).equals(Buffer.from(b)), true, msg || 'Buffer bytes mismatch');
}
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('Running OpenVoxel Skin Studio tests...');

await test('build.mjs hygiene: zero http://, https://, </script>, <link>', () => {
  assert.equal(/https?:\/\//i.test(srcCode), false, 'Found http:// or https:// URL');
  assert.equal(/<\/script>/i.test(srcCode), false, 'Found </script> tag');
  assert.equal(/<link\b/i.test(srcCode), false, 'Found <link> tag');
});

await test('attaches to both globalThis.MC.SkinStudio and window.MC.SkinStudio', () => {
  const { SkinStudio, window } = loadStudio();
  assert.ok(SkinStudio);
  assert.strictEqual(window.MC.SkinStudio, SkinStudio);
  assert.strictEqual(window.globalThis.MC.SkinStudio, SkinStudio);
});

await test('UV_REGIONS has 6 base parts + 2 overlays, 6 faces each, strictly inside 0..63', () => {
  const { SkinStudio } = loadStudio();
  const requiredParts = ['head', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg', 'hat', 'jacket'];
  const requiredFaces = ['front', 'back', 'left', 'right', 'top', 'bottom'];
  const seenBase = new Set();

  for (const part of requiredParts) {
    const region = SkinStudio.UV_REGIONS[part];
    assert.ok(region, `Missing UV region: ${part}`);
    for (const face of requiredFaces) {
      const r = region.faces[face];
      assert.ok(r, `Missing face ${part}.${face}`);
      assert.ok(r.x >= 0 && r.y >= 0, `${part}.${face} negative coords`);
      assert.ok(r.w > 0 && r.h > 0, `${part}.${face} non-positive size`);
      assert.ok(r.x + r.w <= 64 && r.y + r.h <= 64, `${part}.${face} exceeds 64x64: ${JSON.stringify(r)}`);
      if (!region.overlay) {
        for (let y = r.y; y < r.y + r.h; y++) {
          for (let x = r.x; x < r.x + r.w; x++) {
            const k = `${x},${y}`;
            assert.equal(seenBase.has(k), false, `Base UV overlap at ${k} (${part}.${face})`);
            seenBase.add(k);
          }
        }
      }
    }
  }
  // Confirm head front matches src/models.js [0,0,8,8,8]
  assert.deepEqual(plain(SkinStudio.UV_REGIONS.head.faces.front), { x: 8, y: 8, w: 8, h: 8 });
  assert.deepEqual(plain(SkinStudio.UV_REGIONS.hat.faces.front), { x: 40, y: 8, w: 8, h: 8 });
  assert.deepEqual(plain(SkinStudio.UV_REGIONS.body.faces.front), { x: 20, y: 20, w: 8, h: 12 });
  assert.deepEqual(plain(SkinStudio.UV_REGIONS.rightArm.faces.front), { x: 44, y: 20, w: 4, h: 12 });
  assert.deepEqual(plain(SkinStudio.UV_REGIONS.leftArm.faces.front), { x: 36, y: 52, w: 4, h: 12 });
  assert.deepEqual(plain(SkinStudio.UV_REGIONS.rightLeg.faces.front), { x: 4, y: 20, w: 4, h: 12 });
  assert.deepEqual(plain(SkinStudio.UV_REGIONS.leftLeg.faces.front), { x: 20, y: 52, w: 4, h: 12 });
});

await test('all 12 built-in starter skins exist, are non-blank, and mutually distinct', () => {
  const { SkinStudio } = loadStudio();
  const expected = [
    ['steve', 'Classic Explorer'],
    ['alex', 'Forest Ranger'],
    ['knight', 'Iron Paladin'],
    ['wizard', 'Arcane Mage'],
    ['astronaut', 'Starfarer'],
    ['cyber_ninja', 'Neon Shinobi'],
    ['creeper_hoodie', 'Creeper Fan'],
    ['emerald_merchant', 'Guild Trader'],
    ['deep_diver', 'Sculk Seeker'],
    ['royal_warden', 'Obsidian Monarch'],
    ['pirate', 'Sky Corsair'],
    ['chef', 'Bakery Master']
  ];
  const presets = SkinStudio.getPresets();
  assert.equal(presets.length, 12);

  const buffers = [];
  for (const [id, name] of expected) {
    const p = presets.find((x) => x.id === id);
    assert.ok(p, `Missing preset ${id}`);
    assert.equal(p.name, name);
    const buf = SkinStudio.getPresetPixels(id);
    assert.equal(buf.length, 64 * 64 * 4);
    let opaqueCount = 0;
    const uniqueColors = new Set();
    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i + 3] > 0) {
        opaqueCount++;
        uniqueColors.add((buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2]);
      }
    }
    assert.ok(opaqueCount >= 1400, `Preset ${id} has too few painted pixels (${opaqueCount})`);
    assert.ok(uniqueColors.size >= 10, `Preset ${id} has too few colors (${uniqueColors.size})`);
    buffers.push({ id, buf });
  }

  for (let i = 0; i < buffers.length; i++) {
    for (let j = i + 1; j < buffers.length; j++) {
      let diffs = 0;
      for (let k = 0; k < buffers[i].buf.length; k += 4) {
        if (
          buffers[i].buf[k] !== buffers[j].buf[k] ||
          buffers[i].buf[k + 1] !== buffers[j].buf[k + 1] ||
          buffers[i].buf[k + 2] !== buffers[j].buf[k + 2]
        ) diffs++;
      }
      assert.ok(diffs > 200, `Presets ${buffers[i].id} and ${buffers[j].id} are too similar (${diffs} diffs)`);
    }
  }
});

await test('all 6 tools (pencil 1px/2px, eraser, fill, eyedropper, shade) + mirror + undo/redo up to 40 steps', () => {
  const { SkinStudio } = loadStudio();
  const ed = SkinStudio.createEditor(SkinStudio.createEmptyBuffer());

  // 1. Pencil 1px + mirror on head.front (x=8..15, y=8..15)
  ed.setTool('pencil');
  ed.setBrushSize(1);
  ed.setColor('#ff3366');
  ed.setMirror(true);
  ed.applyAt(9, 10);
  let buf = ed.getPixels();
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 9, 10)), [255, 51, 102, 255]);
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 14, 10)), [255, 51, 102, 255]);

  // Mirror across rightArm.front (x=44..47, y=20..31) -> leftArm.front (x=36..39, y=52..63)
  ed.applyAt(45, 22);
  buf = ed.getPixels();
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 45, 22)), [255, 51, 102, 255]);
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 38, 54)), [255, 51, 102, 255]);

  // 2. Pencil 2px without mirror
  ed.setMirror(false);
  ed.setBrushSize(2);
  ed.setColor('#22aa44');
  ed.applyAt(20, 20); // body.front top-left
  buf = ed.getPixels();
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 20, 20)), [34, 170, 68, 255]);
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 21, 21)), [34, 170, 68, 255]);

  // 3. Eyedropper
  ed.setTool('eyedropper');
  const picked = ed.applyAt(20, 20);
  assert.equal(picked.hex, '#22aa44');
  assert.equal(ed.getState().color, '#22aa44');

  // 4. Shade (lighten & darken)
  ed.setTool('shade');
  ed.setBrushSize(1);
  ed.setShadeMode('lighten');
  ed.applyAt(20, 20);
  buf = ed.getPixels();
  assert.ok(SkinStudio.getPixel(buf, 20, 20)[1] > 170, 'Shade lighten should increase channel');
  ed.setShadeMode('darken');
  ed.applyAt(20, 20);
  ed.applyAt(20, 20);
  buf = ed.getPixels();
  assert.ok(SkinStudio.getPixel(buf, 20, 20)[1] < 170, 'Shade darken should decrease channel');

  // 5. Bounded flood fill inside body.front (x=20..27, y=20..31)
  ed.setTool('fill');
  ed.setColor('#1122cc');
  ed.applyAt(25, 25); // empty area in body.front
  buf = ed.getPixels();
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 25, 25)), [17, 34, 204, 255]);
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 27, 31)), [17, 34, 204, 255]);
  // Adjacent face body.left (x=28, y=25) must NOT be filled
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 28, 25)), [0, 0, 0, 0]);

  // 6. Eraser
  ed.setTool('eraser');
  ed.setBrushSize(1);
  ed.applyAt(25, 25);
  buf = ed.getPixels();
  assert.deepEqual(plain(SkinStudio.getPixel(buf, 25, 25)), [0, 0, 0, 0]);

  // 7. Undo / Redo + 40-step cap
  assert.equal(ed.canUndo(), true);
  assert.equal(ed.undo(), true);
  assert.deepEqual(plain(SkinStudio.getPixel(ed.getPixels(), 25, 25)), [17, 34, 204, 255]);
  assert.equal(ed.canRedo(), true);
  assert.equal(ed.redo(), true);
  assert.deepEqual(plain(SkinStudio.getPixel(ed.getPixels(), 25, 25)), [0, 0, 0, 0]);

  // Push 45 edits and verify history caps at 40
  ed.setTool('pencil');
  for (let step = 0; step < 45; step++) {
    ed.setColor(SkinStudio.rgbaToHex(step * 5, 100, 150));
    ed.applyAt(8, 8);
  }
  assert.equal(ed.getState().undo, 40);
  let undoCount = 0;
  while (ed.undo()) undoCount++;
  assert.equal(undoCount, 40);
});

await test('compact JSON round-trip is lossless and < 8 KB for all 12 presets (+ >255 color p16 test)', () => {
  const { SkinStudio } = loadStudio();
  for (const preset of SkinStudio.getPresets()) {
    const orig = SkinStudio.getPresetPixels(preset.id);
    const jsonStr = SkinStudio.exportCompactJSON(orig, { id: preset.id, name: preset.name });
    assert.ok(jsonStr.length < 8192, `Preset ${preset.id} JSON too large: ${jsonStr.length} bytes`);
    const decoded = SkinStudio.importCompactJSON(jsonStr);
    assert.equal(decoded.meta.id, preset.id);
    assertBytesEqual(decoded.pixels, orig, `Round-trip mismatch for ${preset.id}`);
  }

  // > 255 unique colors fallback (p16)
  const noisy = SkinStudio.createEmptyBuffer();
  for (let i = 0; i < 400; i++) {
    SkinStudio.setPixel(noisy, i % 64, Math.floor(i / 64), [i & 255, (i * 3) & 255, (i * 7) & 255, 255]);
  }
  const p16Str = SkinStudio.exportCompactJSON(noisy);
  const p16Decoded = SkinStudio.importCompactJSON(p16Str);
  assertBytesEqual(p16Decoded.pixels, noisy);
});

await test('PNG data URL export/import round-trip works in Node', async () => {
  const { SkinStudio } = loadStudio();
  const orig = SkinStudio.getPresetPixels('cyber_ninja');
  const url = SkinStudio.exportPNGDataUrl(orig);
  assert.ok(url.startsWith('data:image/png;base64,'));
  const imported = await SkinStudio.importPNGDataUrl(url);
  assert.equal(imported.length, 64 * 64 * 4);
  assertBytesEqual(imported, orig);
});

await test('wardrobe localStorage persistence (save, reload, select, delete, cap at 20) & onSkinChange', () => {
  const storage = createMockStorage();
  const { SkinStudio } = loadStudio(storage);

  const events = [];
  const unsub = SkinStudio.onSkinChange((ev) => events.push(ev));

  const wizard = SkinStudio.applyPreset('wizard');
  assert.equal(wizard.id, 'wizard');
  assert.equal(SkinStudio.getActiveSkin().id, 'wizard');
  assert.equal(SkinStudio.getTextureData().width, 64);
  assert.equal(SkinStudio.getTextureData().height, 64);
  assert.equal(events.length, 1);

  // Modify pixel & save custom skin
  const customPixels = SkinStudio.getActivePixels();
  SkinStudio.setPixel(customPixels, 10, 10, [10, 240, 120, 255]);
  const saved = SkinStudio.saveCustomSkin('Emerald Wizard', customPixels);
  assert.equal(saved.name, 'Emerald Wizard');
  assert.equal(saved.isPreset, false);
  assert.ok(storage.getItem('openvoxel_skins_v1'), 'Must persist under openvoxel_skins_v1');

  // Verify cold reload into a fresh instance reads saved custom skin and active selection
  const { SkinStudio: SkinStudio2 } = loadStudio(storage);
  assert.equal(SkinStudio2.getActiveSkin().id, saved.id);
  assert.deepEqual(plain(SkinStudio2.getPixel(SkinStudio2.getActivePixels(), 10, 10)), [10, 240, 120, 255]);
  assert.equal(SkinStudio2.listSkins().length, 13);

  // Select preset then select custom back
  SkinStudio2.selectSkin('pirate');
  assert.equal(SkinStudio2.getActiveSkin().id, 'pirate');
  SkinStudio2.selectSkin(saved.id);
  assert.equal(SkinStudio2.getActiveSkin().id, saved.id);

  // setSkin with raw Uint8ClampedArray
  const raw = SkinStudio2.getPresetPixels('chef');
  SkinStudio2.setSkin(raw);
  assertBytesEqual(SkinStudio2.getActivePixels(), raw);

  // Delete active custom skin -> falls back cleanly
  assert.equal(SkinStudio2.deleteCustomSkin(saved.id), true);
  assert.equal(SkinStudio2.deleteCustomSkin('nonexistent'), false);
  assert.equal(SkinStudio2.listSkins().length, 12);

  // Save 25 custom skins -> capped strictly at 20
  for (let i = 0; i < 25; i++) {
    SkinStudio2.saveCustomSkin(`Hero ${i}`, raw);
  }
  assert.equal(SkinStudio2.listSkins().filter((s) => !s.isPreset).length, 20);

  // Unsubscribe stops notifications
  const before = events.length;
  unsub();
  SkinStudio.applyPreset('knight');
  assert.equal(events.length, before);
});

await test('3D preview projection & render3DPreview painter works cleanly', () => {
  const { SkinStudio } = loadStudio();
  const projWithOverlay = SkinStudio.projectPreview(0.5, 0.2, 1.2, { width: 240, height: 300, zoom: 1, showOverlay: true, animMode: 'walk' });
  const projNoOverlay = SkinStudio.projectPreview(0.5, 0.2, 1.2, { width: 240, height: 300, zoom: 1, showOverlay: false, animMode: 'idle' });

  assert.ok(projWithOverlay.faces.length > projNoOverlay.faces.length);
  assert.ok(projNoOverlay.faces.length >= 12, 'Should have visible faces for biped');
  // Verify painter's algorithm back-to-front depth sorting
  for (let i = 1; i < projWithOverlay.faces.length; i++) {
    assert.ok(projWithOverlay.faces[i].depth >= projWithOverlay.faces[i - 1].depth, 'Faces must be sorted back-to-front');
  }

  // Render onto mock canvas
  const { doc } = createMockDOM();
  const cv = doc.createElement('canvas');
  cv.width = 230; cv.height = 290;
  SkinStudio.render3DPreview(cv, SkinStudio.getPresetPixels('royal_warden'), { yaw: 0.4, pitch: 0.15, animTime: 0.5, animMode: 'walk' });
  assert.ok(cv._ctx.drawCalls > 100, `Expected texel draw calls, got ${cv._ctx.drawCalls}`);
});

await test('mount() smoke test: renders UI, handles callbacks, getPixels/setPixels, refresh, unmount', () => {
  const { SkinStudio } = loadStudio();
  const { container } = createMockDOM();
  let savedSkin = null;
  let equippedSkin = null;
  let publishedData = null;
  let closed = false;

  const handle = SkinStudio.mount(container, {
    onSave: (s) => { savedSkin = s; },
    onEquip: (s) => { equippedSkin = s; },
    onPublish: (d) => { publishedData = d; },
    onClose: () => { closed = true; }
  });

  assert.equal(container.children.length, 1);
  assert.equal(handle.getPixels().length, 64 * 64 * 4);

  // Trigger header action buttons (Save, Equip, Publish, Close)
  const root = container.children[0];
  const hdr = root.children[1]; // [0]=style, [1]=hdr
  const hdrActs = hdr.children[1];
  const buttons = hdrActs.children.filter((c) => c.tagName === 'BUTTON');
  buttons.forEach((b) => { if (b.onclick) b.onclick(); });

  assert.ok(savedSkin, 'onSave should have fired');
  assert.ok(equippedSkin, 'onEquip should have fired');
  assert.ok(publishedData && publishedData.pngDataUrl.startsWith('data:image/png;base64,'), 'onPublish should have fired');
  assert.equal(closed, true, 'onClose should have fired');

  // setPixels + refresh
  const astro = SkinStudio.getPresetPixels('astronaut');
  handle.setPixels(astro);
  assertBytesEqual(handle.getPixels(), astro);
  handle.refresh();

  // unmount removes DOM root cleanly
  handle.unmount();
  assert.equal(container.children.length, 0);
});

console.log(`\nAll ${passed} tests passed!`);
