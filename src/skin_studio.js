(function (globalScope) {
  'use strict';

  var SKIN_SIZE = 64;
  var PIXEL_COUNT = SKIN_SIZE * SKIN_SIZE;
  var BYTE_LENGTH = PIXEL_COUNT * 4;
  var MAX_HISTORY = 40;
  var MAX_CUSTOM_SKINS = 20;
  var STORAGE_KEY = 'openvoxel_skins_v1';

  // Standard 64x64 biped UV layout matching src/models.js box UV unfolding [u, v, w, h, d]
  function makeBoxUV(u, v, w, h, d, label, overlay) {
    return {
      label: label,
      overlay: !!overlay,
      box: [u, v, w, h, d],
      faces: {
        top: { x: u + d, y: v, w: w, h: d },
        bottom: { x: u + d + w, y: v, w: w, h: d },
        right: { x: u, y: v + d, w: d, h: h },
        front: { x: u + d, y: v + d, w: w, h: h },
        left: { x: u + d + w, y: v + d, w: d, h: h },
        back: { x: u + d + w + d, y: v + d, w: w, h: h }
      }
    };
  }

  var UV_REGIONS = {
    head: makeBoxUV(0, 0, 8, 8, 8, 'Head', false),
    body: makeBoxUV(16, 16, 8, 12, 4, 'Body', false),
    rightArm: makeBoxUV(40, 16, 4, 12, 4, 'R. Arm', false),
    leftArm: makeBoxUV(32, 48, 4, 12, 4, 'L. Arm', false),
    rightLeg: makeBoxUV(0, 16, 4, 12, 4, 'R. Leg', false),
    leftLeg: makeBoxUV(16, 48, 4, 12, 4, 'L. Leg', false),
    hat: makeBoxUV(32, 0, 8, 8, 8, 'Hat', true),
    jacket: makeBoxUV(16, 32, 8, 12, 4, 'Jacket', true)
  };

  var PART_ORDER = ['head', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg', 'hat', 'jacket'];
  var FACE_ORDER = ['front', 'back', 'left', 'right', 'top', 'bottom'];
  var MIRROR_PART_PAIR = {
    rightArm: 'leftArm',
    leftArm: 'rightArm',
    rightLeg: 'leftLeg',
    leftLeg: 'rightLeg'
  };

  function clampByte(n) {
    return n < 0 ? 0 : (n > 255 ? 255 : (n | 0));
  }

  function hexToRgba(hex, alpha) {
    if (Array.isArray(hex)) {
      return [clampByte(hex[0]), clampByte(hex[1]), clampByte(hex[2]), hex.length > 3 ? clampByte(hex[3]) : (alpha !== undefined ? clampByte(alpha) : 255)];
    }
    var s = String(hex || '#000000').replace(/^#/, '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s.slice(0, 6), 16);
    if (isNaN(n)) n = 0;
    var a = s.length >= 8 ? parseInt(s.slice(6, 8), 16) : (alpha !== undefined ? alpha : 255);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, clampByte(a)];
  }

  function rgbaToHex(r, g, b) {
    return '#' + ((1 << 24) + (clampByte(r) << 16) + (clampByte(g) << 8) + clampByte(b)).toString(16).slice(1);
  }

  function shiftColor(rgba, delta) {
    return [clampByte(rgba[0] + delta), clampByte(rgba[1] + delta), clampByte(rgba[2] + delta), rgba[3]];
  }

  function createEmptyBuffer() {
    return new Uint8ClampedArray(BYTE_LENGTH);
  }

  function cloneBuffer(src) {
    var out = new Uint8ClampedArray(BYTE_LENGTH);
    if (src && src.length) out.set(src.subarray ? src.subarray(0, BYTE_LENGTH) : src.slice(0, BYTE_LENGTH));
    return out;
  }

  function getPixel(buf, x, y) {
    if (x < 0 || x >= SKIN_SIZE || y < 0 || y >= SKIN_SIZE) return [0, 0, 0, 0];
    var i = (y * SKIN_SIZE + x) * 4;
    return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
  }

  function setPixel(buf, x, y, rgba) {
    if (x < 0 || x >= SKIN_SIZE || y < 0 || y >= SKIN_SIZE) return;
    var i = (y * SKIN_SIZE + x) * 4;
    buf[i] = clampByte(rgba[0]);
    buf[i + 1] = clampByte(rgba[1]);
    buf[i + 2] = clampByte(rgba[2]);
    buf[i + 3] = clampByte(rgba[3] !== undefined ? rgba[3] : 255);
  }

  function fillRect(buf, x, y, w, h, rgba) {
    var col = hexToRgba(rgba);
    for (var dy = 0; dy < h; dy++) {
      for (var dx = 0; dx < w; dx++) {
        setPixel(buf, x + dx, y + dy, col);
      }
    }
  }

  function locateUV(x, y) {
    for (var pi = 0; pi < PART_ORDER.length; pi++) {
      var part = PART_ORDER[pi];
      var faces = UV_REGIONS[part].faces;
      for (var fi = 0; fi < FACE_ORDER.length; fi++) {
        var face = FACE_ORDER[fi];
        var r = faces[face];
        if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) {
          return { part: part, face: face, rect: r };
        }
      }
    }
    return null;
  }

  function getMirrorCoord(x, y) {
    var loc = locateUV(x, y);
    if (!loc) return { x: SKIN_SIZE - 1 - x, y: y };
    var rx = x - loc.rect.x;
    var ry = y - loc.rect.y;
    var paired = MIRROR_PART_PAIR[loc.part];
    if (paired) {
      var targetFace = loc.face === 'left' ? 'right' : (loc.face === 'right' ? 'left' : loc.face);
      var tr = UV_REGIONS[paired].faces[targetFace];
      return { x: tr.x + (tr.w - 1 - rx), y: tr.y + ry };
    }
    if (loc.face === 'left' || loc.face === 'right') {
      var oppFace = loc.face === 'left' ? 'right' : 'left';
      var or = UV_REGIONS[loc.part].faces[oppFace];
      return { x: or.x + (or.w - 1 - rx), y: or.y + ry };
    }
    return { x: loc.rect.x + (loc.rect.w - 1 - rx), y: loc.rect.y + ry };
  }

  function floodFill(buf, startX, startY, rgba, bounds) {
    if (startX < 0 || startX >= SKIN_SIZE || startY < 0 || startY >= SKIN_SIZE) return 0;
    var loc = !bounds ? locateUV(startX, startY) : null;
    var b = bounds || (loc ? loc.rect : { x: 0, y: 0, w: SKIN_SIZE, h: SKIN_SIZE });
    var target = getPixel(buf, startX, startY);
    var col = hexToRgba(rgba);
    if (target[0] === col[0] && target[1] === col[1] && target[2] === col[2] && target[3] === col[3]) return 0;
    var stack = [startX, startY];
    var visited = new Uint8Array(PIXEL_COUNT);
    var filled = 0;
    while (stack.length) {
      var cy = stack.pop();
      var cx = stack.pop();
      if (cx < b.x || cx >= b.x + b.w || cy < b.y || cy >= b.y + b.h) continue;
      var vi = cy * SKIN_SIZE + cx;
      if (visited[vi]) continue;
      visited[vi] = 1;
      var pi = vi * 4;
      if (buf[pi] !== target[0] || buf[pi + 1] !== target[1] || buf[pi + 2] !== target[2] || buf[pi + 3] !== target[3]) continue;
      buf[pi] = col[0]; buf[pi + 1] = col[1]; buf[pi + 2] = col[2]; buf[pi + 3] = col[3];
      filled++;
      stack.push(cx + 1, cy, cx - 1, cy, cx, cy + 1, cx, cy - 1);
    }
    return filled;
  }

  function applyToolAt(buf, tool, x, y, opts) {
    opts = opts || {};
    if (x < 0 || x >= SKIN_SIZE || y < 0 || y >= SKIN_SIZE) return null;
    if (tool === 'eyedropper') {
      var p = getPixel(buf, x, y);
      return { rgba: p, hex: rgbaToHex(p[0], p[1], p[2]), alpha: p[3] };
    }
    var size = opts.brushSize === 2 ? 2 : 1;
    var loc = locateUV(x, y);
    var bounds = opts.bounds || (loc ? loc.rect : { x: 0, y: 0, w: SKIN_SIZE, h: SKIN_SIZE });
    var paintOne = function (px, py, bnd) {
      if (tool === 'fill') {
        floodFill(buf, px, py, opts.color || '#ffffff', bnd);
        return;
      }
      for (var dy = 0; dy < size; dy++) {
        for (var dx = 0; dx < size; dx++) {
          var tx = px + dx, ty = py + dy;
          if (tx < bnd.x || tx >= bnd.x + bnd.w || ty < bnd.y || ty >= bnd.y + bnd.h) continue;
          if (tool === 'pencil') {
            setPixel(buf, tx, ty, hexToRgba(opts.color || '#ffffff'));
          } else if (tool === 'eraser') {
            setPixel(buf, tx, ty, [0, 0, 0, 0]);
          } else if (tool === 'shade') {
            var cur = getPixel(buf, tx, ty);
            if (cur[3] === 0) continue;
            var step = opts.shadeMode === 'lighten' ? (opts.shadeStep || 20) : -(opts.shadeStep || 20);
            setPixel(buf, tx, ty, shiftColor(cur, step));
          }
        }
      }
    };
    paintOne(x, y, bounds);
    if (opts.mirror) {
      var mc = getMirrorCoord(x, y);
      if (mc.x !== x || mc.y !== y) {
        var mLoc = locateUV(mc.x, mc.y);
        paintOne(mc.x, mc.y, mLoc ? mLoc.rect : { x: 0, y: 0, w: SKIN_SIZE, h: SKIN_SIZE });
      }
    }
    return { x: x, y: y, tool: tool };
  }

  function createHistory(initialBuf) {
    var undoStack = [];
    var redoStack = [];
    var current = cloneBuffer(initialBuf);
    return {
      getPixels: function () { return current; },
      setPixels: function (nextBuf, pushUndo) {
        if (pushUndo) {
          undoStack.push(cloneBuffer(current));
          if (undoStack.length > MAX_HISTORY) undoStack.shift();
          redoStack.length = 0;
        }
        current = cloneBuffer(nextBuf);
      },
      pushSnapshot: function () {
        undoStack.push(cloneBuffer(current));
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        redoStack.length = 0;
      },
      undo: function () {
        if (!undoStack.length) return false;
        redoStack.push(cloneBuffer(current));
        current = undoStack.pop();
        return true;
      },
      redo: function () {
        if (!redoStack.length) return false;
        undoStack.push(cloneBuffer(current));
        current = redoStack.pop();
        return true;
      },
      canUndo: function () { return undoStack.length > 0; },
      canRedo: function () { return redoStack.length > 0; },
      clear: function () { undoStack.length = 0; redoStack.length = 0; },
      depth: function () { return { undo: undoStack.length, redo: redoStack.length }; }
    };
  }

  // ---- Pure-JS Base64 & Compact RLE+Base64 JSON Serialization (< 8 KB) ----
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var B64_INV = (function () {
    var t = new Int16Array(128);
    t.fill(-1);
    for (var i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
    return t;
  })();

  function bytesToBase64(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var a = bytes[i];
      var b = i + 1 < bytes.length ? bytes[i + 1] : 0;
      var c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      var n = (a << 16) | (b << 8) | c;
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] +
        (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') +
        (i + 2 < bytes.length ? B64[n & 63] : '=');
    }
    return out;
  }

  function base64ToBytes(str) {
    var s = String(str || '').replace(/[^A-Za-z0-9+/=]/g, '');
    var pad = s.endsWith('==') ? 2 : (s.endsWith('=') ? 1 : 0);
    var out = new Uint8Array(((s.length * 3) >> 2) - pad);
    var o = 0;
    for (var i = 0; i < s.length; i += 4) {
      var a = B64_INV[s.charCodeAt(i)] || 0;
      var b = B64_INV[s.charCodeAt(i + 1)] || 0;
      var c = s[i + 2] === '=' ? 0 : (B64_INV[s.charCodeAt(i + 2)] || 0);
      var d = s[i + 3] === '=' ? 0 : (B64_INV[s.charCodeAt(i + 3)] || 0);
      var n = (a << 18) | (b << 12) | (c << 6) | d;
      if (o < out.length) out[o++] = (n >> 16) & 255;
      if (o < out.length) out[o++] = (n >> 8) & 255;
      if (o < out.length) out[o++] = n & 255;
    }
    return out;
  }

  function exportCompactJSON(pixels, meta) {
    var buf = pixels || createEmptyBuffer();
    var palMap = new Map();
    var palList = [];
    var indices = new Uint16Array(PIXEL_COUNT);
    for (var i = 0; i < PIXEL_COUNT; i++) {
      var o = i * 4;
      var key = ((buf[o] << 24) >>> 0) + (buf[o + 1] << 16) + (buf[o + 2] << 8) + buf[o + 3];
      var idx = palMap.get(key);
      if (idx === undefined) {
        idx = palMap.size;
        palMap.set(key, idx);
        palList.push(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
      }
      indices[i] = idx;
    }
    var runs = [];
    var mode = palMap.size <= 255 ? 'p8' : 'p16';
    var pos = 0;
    while (pos < PIXEL_COUNT) {
      var val = indices[pos];
      var len = 1;
      while (pos + len < PIXEL_COUNT && indices[pos + len] === val && len < 256) len++;
      runs.push(len - 1);
      if (mode === 'p8') runs.push(val & 255);
      else { runs.push((val >> 8) & 255, val & 255); }
      pos += len;
    }
    var payload = {
      v: 1,
      w: SKIN_SIZE,
      h: SKIN_SIZE,
      m: mode,
      p: bytesToBase64(new Uint8Array(palList)),
      r: bytesToBase64(new Uint8Array(runs))
    };
    if (meta && typeof meta === 'object') payload.meta = meta;
    return JSON.stringify(payload);
  }

  function importCompactJSON(input) {
    var obj = typeof input === 'string' ? JSON.parse(input) : input;
    if (!obj || obj.v !== 1 || !obj.p || !obj.r) throw new Error('Invalid compact skin JSON');
    var pal = base64ToBytes(obj.p);
    var runs = base64ToBytes(obj.r);
    var buf = createEmptyBuffer();
    var step = obj.m === 'p16' ? 3 : 2;
    var px = 0;
    for (var i = 0; i + step - 1 < runs.length && px < PIXEL_COUNT; i += step) {
      var count = runs[i] + 1;
      var idx = step === 3 ? ((runs[i + 1] << 8) | runs[i + 2]) : runs[i + 1];
      var po = idx * 4;
      var r = pal[po] || 0, g = pal[po + 1] || 0, b = pal[po + 2] || 0, a = pal[po + 3] || 0;
      for (var k = 0; k < count && px < PIXEL_COUNT; k++, px++) {
        var o = px * 4;
        buf[o] = r; buf[o + 1] = g; buf[o + 2] = b; buf[o + 3] = a;
      }
    }
    return { pixels: buf, meta: obj.meta || {} };
  }

  // ---- Pure-JS PNG Data URL Export/Import (works in Browser + Node) ----
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes, start, len) {
    var c = 0xffffffff;
    for (var i = start; i < start + len; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function makePngChunk(type, data) {
    var out = new Uint8Array(12 + data.length);
    var dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (var i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out, 4, 4 + data.length));
    return out;
  }

  function encodeRawPNGDataUrl(buf) {
    var rowStride = 1 + SKIN_SIZE * 4;
    var raw = new Uint8Array(rowStride * SKIN_SIZE);
    var s1 = 1, s2 = 0;
    for (var y = 0; y < SKIN_SIZE; y++) {
      var ro = y * rowStride;
      raw[ro] = 0;
      s1 = (s1 + 0) % 65521; s2 = (s2 + s1) % 65521;
      for (var x = 0; x < SKIN_SIZE * 4; x++) {
        var v = buf[y * SKIN_SIZE * 4 + x];
        raw[ro + 1 + x] = v;
        s1 = (s1 + v) % 65521; s2 = (s2 + s1) % 65521;
      }
    }
    // Zlib stream with stored (uncompressed) deflate block
    var z = new Uint8Array(2 + 5 + raw.length + 4);
    z[0] = 0x78; z[1] = 0x01;
    z[2] = 0x01; // final stored block
    z[3] = raw.length & 255; z[4] = (raw.length >> 8) & 255;
    z[5] = (~raw.length) & 255; z[6] = ((~raw.length) >> 8) & 255;
    z.set(raw, 7);
    var adler = (((s2 << 16) | s1) >>> 0);
    var zdv = new DataView(z.buffer);
    zdv.setUint32(7 + raw.length, adler);

    var ihdr = new Uint8Array(13);
    var idv = new DataView(ihdr.buffer);
    idv.setUint32(0, SKIN_SIZE); idv.setUint32(4, SKIN_SIZE);
    ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
    var sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    var c1 = makePngChunk('IHDR', ihdr);
    var c2 = makePngChunk('IDAT', z);
    var c3 = makePngChunk('IEND', new Uint8Array(0));
    var total = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
    var off = 0;
    [sig, c1, c2, c3].forEach(function (part) { total.set(part, off); off += part.length; });
    return 'data:image/png;base64,' + bytesToBase64(total);
  }

  function exportPNGDataUrl(pixels) {
    var buf = pixels || getActivePixels();
    if (typeof document !== 'undefined' && document.createElement) {
      try {
        var cv = document.createElement('canvas');
        cv.width = SKIN_SIZE; cv.height = SKIN_SIZE;
        var ctx = cv.getContext && cv.getContext('2d');
        if (ctx && typeof ctx.createImageData === 'function') {
          var img = ctx.createImageData(SKIN_SIZE, SKIN_SIZE);
          img.data.set(buf);
          ctx.putImageData(img, 0, 0);
          var url = cv.toDataURL('image/png');
          if (url && url.indexOf('data:image/png') === 0) return url;
        }
      } catch (_e) {}
    }
    return encodeRawPNGDataUrl(buf);
  }

  function decodeStoredPNG(dataUrl) {
    var b64 = String(dataUrl || '').split(',')[1] || '';
    var bytes = base64ToBytes(b64);
    if (bytes.length < 33 || bytes[0] !== 137 || bytes[1] !== 80) throw new Error('Invalid PNG data URL');
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var pos = 8;
    var idatChunks = [];
    while (pos + 8 <= bytes.length) {
      var len = dv.getUint32(pos);
      var type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
      if (type === 'IDAT') idatChunks.push(bytes.subarray(pos + 8, pos + 8 + len));
      pos += 12 + len;
      if (type === 'IEND') break;
    }
    var zLen = idatChunks.reduce(function (a, c) { return a + c.length; }, 0);
    var z = new Uint8Array(zLen);
    var zo = 0;
    idatChunks.forEach(function (c) { z.set(c, zo); zo += c.length; });
    if ((z[2] & 0x06) !== 0) throw new Error('Compressed PNG decode requires browser canvas');
    var raw = z.subarray(7, 7 + (1 + SKIN_SIZE * 4) * SKIN_SIZE);
    var out = createEmptyBuffer();
    var stride = 1 + SKIN_SIZE * 4;
    for (var y = 0; y < SKIN_SIZE; y++) {
      out.set(raw.subarray(y * stride + 1, (y + 1) * stride), y * SKIN_SIZE * 4);
    }
    return out;
  }

  function importPNGDataUrl(dataUrl) {
    return new Promise(function (resolve, reject) {
      if (typeof Image !== 'undefined' && typeof document !== 'undefined' && document.createElement) {
        var img = new Image();
        img.onload = function () {
          try {
            var cv = document.createElement('canvas');
            cv.width = SKIN_SIZE; cv.height = SKIN_SIZE;
            var ctx = cv.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, 0, 0, SKIN_SIZE, SKIN_SIZE);
            resolve(new Uint8ClampedArray(ctx.getImageData(0, 0, SKIN_SIZE, SKIN_SIZE).data));
          } catch (err) { reject(err); }
        };
        img.onerror = function () { reject(new Error('Failed to decode PNG image')); };
        img.src = dataUrl;
        return;
      }
      try { resolve(decodeStoredPNG(dataUrl)); } catch (err) { reject(err); }
    });
  }

  // ---- 12 Data-Driven Built-in Starter Skins ----
  var PRESET_SPECS = [
    { id: 'steve', name: 'Classic Explorer', tag: 'Classic', skin: '#c89b74', hair: '#4a301e', eye: '#3857c8', shirt: '#1fa6b8', trim: '#147a89', pants: '#3b4a9c', boots: '#5b5b60', hat: '#4a301e', hairStyle: 'short', outfit: 'tee', accent: '#7c5335' },
    { id: 'alex', name: 'Forest Ranger', tag: 'Ranger', skin: '#e6b898', hair: '#c46224', eye: '#3c8f3b', shirt: '#5b8f42', trim: '#8a5a32', pants: '#5c4632', boots: '#3f352c', hat: '#c46224', hairStyle: 'long', outfit: 'tunic', accent: '#d9a441' },
    { id: 'knight', name: 'Iron Paladin', tag: 'Armor', skin: '#d8ab88', hair: '#6d737d', eye: '#3e8ed0', shirt: '#9ea6b2', trim: '#d9a638', pants: '#737a86', boots: '#484d56', hat: '#b4bcc8', hairStyle: 'helmet', outfit: 'armor', accent: '#d9a638' },
    { id: 'wizard', name: 'Arcane Mage', tag: 'Magic', skin: '#dfb896', hair: '#d8dde6', eye: '#8f4dff', shirt: '#3a2d82', trim: '#e0b341', pants: '#271e5c', boots: '#3c2a24', hat: '#4a38a8', hairStyle: 'wizard', outfit: 'robe', accent: '#7be3ff' },
    { id: 'astronaut', name: 'Starfarer', tag: 'Space', skin: '#d4a37f', hair: '#2a2f3a', eye: '#3cc8ff', shirt: '#e6ebf2', trim: '#e8682c', pants: '#cfd7e3', boots: '#5c6675', hat: '#f0f4fa', hairStyle: 'visor', outfit: 'suit', accent: '#2596be' },
    { id: 'cyber_ninja', name: 'Neon Shinobi', tag: 'Cyber', skin: '#cfa27e', hair: '#181c26', eye: '#00f5d4', shirt: '#1d2230', trim: '#ff2a85', pants: '#151924', boots: '#282f42', hat: '#111520', hairStyle: 'mask', outfit: 'ninja', accent: '#00f5d4' },
    { id: 'creeper_hoodie', name: 'Creeper Fan', tag: 'Street', skin: '#e0b18c', hair: '#3b2b20', eye: '#2a9d48', shirt: '#4cb848', trim: '#1d4d1b', pants: '#2c3240', boots: '#d4d9e2', hat: '#3ea33a', hairStyle: 'hood', outfit: 'creeper', accent: '#121814' },
    { id: 'emerald_merchant', name: 'Guild Trader', tag: 'Guild', skin: '#d19b72', hair: '#543520', eye: '#18b86a', shirt: '#19754d', trim: '#e8bf48', pants: '#4d3625', boots: '#2e2219', hat: '#145c3c', hairStyle: 'cap', outfit: 'coat', accent: '#2ee68a' },
    { id: 'deep_diver', name: 'Sculk Seeker', tag: 'Deep', skin: '#b8947c', hair: '#152936', eye: '#1ee3cf', shirt: '#133240', trim: '#1ee3cf', pants: '#0e2430', boots: '#3a4a52', hat: '#183f4f', hairStyle: 'diver', outfit: 'diver', accent: '#0cb8a6' },
    { id: 'royal_warden', name: 'Obsidian Monarch', tag: 'Royal', skin: '#c49c82', hair: '#21182e', eye: '#c06bff', shirt: '#2b1d3d', trim: '#f2c14e', pants: '#1c1329', boots: '#3d2c1e', hat: '#f2c14e', hairStyle: 'crown', outfit: 'monarch', accent: '#a23bff' },
    { id: 'pirate', name: 'Sky Corsair', tag: 'Sky', skin: '#c9936a', hair: '#2b1c14', eye: '#2b4b70', shirt: '#8f2630', trim: '#e6c260', pants: '#362d2a', boots: '#241b17', hat: '#8f2630', hairStyle: 'bandana', outfit: 'corsair', accent: '#f2efe9' },
    { id: 'chef', name: 'Bakery Master', tag: 'Craft', skin: '#e2b391', hair: '#5c3c24', eye: '#4a3525', shirt: '#f5f5f2', trim: '#c93838', pants: '#3b4252', boots: '#262930', hat: '#ffffff', hairStyle: 'toque', outfit: 'apron', accent: '#d99a4e' }
  ];

  function paintShadedFace(buf, rect, baseHex, seed) {
    var base = hexToRgba(baseHex);
    for (var dy = 0; dy < rect.h; dy++) {
      for (var dx = 0; dx < rect.w; dx++) {
        var h = ((dx * 73 + dy * 139 + seed * 31) ^ (dx * 17)) & 7;
        var edge = (dx === 0 || dy === 0) ? 8 : (dx === rect.w - 1 || dy === rect.h - 1 ? -10 : 0);
        var jitter = (h - 3) * 3 + edge;
        setPixel(buf, rect.x + dx, rect.y + dy, shiftColor(base, jitter));
      }
    }
  }

  function paintBoxAll(buf, partName, hex, seed) {
    var faces = UV_REGIONS[partName].faces;
    for (var i = 0; i < FACE_ORDER.length; i++) {
      var f = FACE_ORDER[i];
      var shadeBias = f === 'top' ? 12 : (f === 'bottom' ? -16 : (f === 'back' ? -6 : 0));
      paintShadedFace(buf, faces[f], shiftColor(hexToRgba(hex), shadeBias), seed + i * 11);
    }
  }

  function renderPresetSkin(spec, seedIndex) {
    var buf = createEmptyBuffer();
    var s = (seedIndex || 1) * 13 + 7;
    var hf = UV_REGIONS.head.faces;
    var bf = UV_REGIONS.body.faces;
    var raf = UV_REGIONS.rightArm.faces;
    var laf = UV_REGIONS.leftArm.faces;
    var rlf = UV_REGIONS.rightLeg.faces;
    var llf = UV_REGIONS.leftLeg.faces;
    var hatF = UV_REGIONS.hat.faces;
    var jacF = UV_REGIONS.jacket.faces;

    // 1. Base head, body, arms, legs
    paintBoxAll(buf, 'head', spec.skin, s);
    paintBoxAll(buf, 'body', spec.shirt, s + 3);
    paintBoxAll(buf, 'rightArm', spec.shirt, s + 5);
    paintBoxAll(buf, 'leftArm', spec.shirt, s + 7);
    paintBoxAll(buf, 'rightLeg', spec.pants, s + 9);
    paintBoxAll(buf, 'leftLeg', spec.pants, s + 11);

    // 2. Hair / Headgear on base head + hat overlay
    paintShadedFace(buf, hf.top, spec.hair, s + 15);
    paintShadedFace(buf, hf.back, spec.hair, s + 17);
    fillRect(buf, hf.front.x, hf.front.y, 8, 2, spec.hair);
    fillRect(buf, hf.left.x, hf.left.y, 8, 3, spec.hair);
    fillRect(buf, hf.right.x, hf.right.y, 8, 3, spec.hair);
    if (spec.hairStyle === 'long') {
      fillRect(buf, hf.left.x, hf.left.y, 5, 7, spec.hair);
      fillRect(buf, hf.right.x + 3, hf.right.y, 5, 7, spec.hair);
      fillRect(buf, hf.front.x, hf.front.y + 2, 1, 4, spec.hair);
      fillRect(buf, hf.front.x + 7, hf.front.y + 2, 1, 4, spec.hair);
    } else if (spec.hairStyle === 'helmet' || spec.hairStyle === 'visor' || spec.hairStyle === 'diver') {
      paintBoxAll(buf, 'hat', spec.hat, s + 21);
      fillRect(buf, hatF.front.x + 1, hatF.front.y + 2, 6, 4, [0, 0, 0, 0]);
      if (spec.hairStyle === 'visor') {
        fillRect(buf, hatF.front.x + 1, hatF.front.y + 2, 6, 3, hexToRgba(spec.accent, 210));
        setPixel(buf, hatF.front.x + 2, hatF.front.y + 2, hexToRgba('#ffffff', 220));
      } else if (spec.hairStyle === 'diver') {
        fillRect(buf, hatF.front.x + 1, hatF.front.y + 3, 6, 2, hexToRgba(spec.eye, 210));
        fillRect(buf, hatF.front.x + 2, hatF.front.y + 1, 4, 1, spec.trim);
      } else {
        fillRect(buf, hatF.front.x + 3, hatF.front.y, 2, 3, spec.trim);
      }
    } else if (spec.hairStyle === 'crown') {
      fillRect(buf, hatF.front.x, hatF.front.y + 1, 8, 2, spec.hat);
      fillRect(buf, hatF.back.x, hatF.back.y + 1, 8, 2, spec.hat);
      fillRect(buf, hatF.left.x, hatF.left.y + 1, 8, 2, spec.hat);
      fillRect(buf, hatF.right.x, hatF.right.y + 1, 8, 2, spec.hat);
      [0, 3, 4, 7].forEach(function (px) { setPixel(buf, hatF.front.x + px, hatF.front.y, hexToRgba(spec.hat)); });
      setPixel(buf, hatF.front.x + 3, hatF.front.y + 1, hexToRgba(spec.accent));
      setPixel(buf, hatF.front.x + 4, hatF.front.y + 1, hexToRgba(spec.accent));
    } else if (spec.hairStyle === 'hood' || spec.hairStyle === 'wizard' || spec.hairStyle === 'toque' || spec.hairStyle === 'cap') {
      paintShadedFace(buf, hatF.top, spec.hat, s + 23);
      fillRect(buf, hatF.front.x, hatF.front.y, 8, spec.hairStyle === 'toque' ? 3 : 2, spec.hat);
      fillRect(buf, hatF.back.x, hatF.back.y, 8, spec.hairStyle === 'hood' ? 7 : 3, spec.hat);
      fillRect(buf, hatF.left.x, hatF.left.y, 8, spec.hairStyle === 'hood' ? 6 : 3, spec.hat);
      fillRect(buf, hatF.right.x, hatF.right.y, 8, spec.hairStyle === 'hood' ? 6 : 3, spec.hat);
      if (spec.hairStyle === 'wizard' || spec.hairStyle === 'cap') {
        fillRect(buf, hatF.front.x, hatF.front.y + 2, 8, 1, spec.trim);
      }
    } else if (spec.hairStyle === 'bandana' || spec.hairStyle === 'mask') {
      fillRect(buf, hatF.front.x, hatF.front.y + 1, 8, 2, spec.hat);
      fillRect(buf, hatF.left.x, hatF.left.y + 1, 8, 2, spec.hat);
      fillRect(buf, hatF.right.x, hatF.right.y + 1, 8, 2, spec.hat);
      fillRect(buf, hatF.back.x, hatF.back.y + 1, 8, 2, spec.hat);
      if (spec.hairStyle === 'mask') {
        fillRect(buf, hf.front.x, hf.front.y + 5, 8, 3, spec.hat);
        fillRect(buf, hatF.front.x + 1, hatF.front.y + 1, 6, 1, spec.trim);
      }
    }

    // 3. Facial features (eyes, whites, mouth/beard/eyepatch)
    var fx = hf.front.x, fy = hf.front.y;
    setPixel(buf, fx + 1, fy + 4, hexToRgba('#f4f6f8'));
    setPixel(buf, fx + 2, fy + 4, hexToRgba(spec.eye));
    setPixel(buf, fx + 5, fy + 4, hexToRgba(spec.eye));
    setPixel(buf, fx + 6, fy + 4, hexToRgba('#f4f6f8'));
    if (spec.hairStyle === 'bandana') {
      fillRect(buf, fx + 5, fy + 4, 2, 2, '#18181c');
      fillRect(buf, fx + 4, fy + 3, 4, 1, '#18181c');
    }
    if (spec.hairStyle !== 'mask') {
      var mouthCol = spec.id === 'steve' || spec.id === 'wizard' ? spec.hair : shiftColor(hexToRgba(spec.skin), -36);
      fillRect(buf, fx + 3, fy + 6, 2, 1, mouthCol);
      if (spec.id === 'wizard') fillRect(buf, fx + 2, fy + 6, 4, 2, spec.hair);
    }

    // 4. Outfit details on torso & jacket overlay
    var bx = bf.front.x, by = bf.front.y;
    fillRect(buf, bx, by + 9, 8, 2, spec.trim); // belt
    fillRect(buf, bf.back.x, bf.back.y + 9, 8, 2, spec.trim);
    fillRect(buf, bx + 3, by + 9, 2, 2, spec.accent); // buckle
    if (spec.outfit === 'creeper') {
      fillRect(buf, bx + 1, by + 2, 2, 2, spec.accent);
      fillRect(buf, bx + 5, by + 2, 2, 2, spec.accent);
      fillRect(buf, bx + 3, by + 4, 2, 3, spec.accent);
      fillRect(buf, bx + 2, by + 5, 1, 3, spec.accent);
      fillRect(buf, bx + 5, by + 5, 1, 3, spec.accent);
    } else if (spec.outfit === 'armor' || spec.outfit === 'monarch' || spec.outfit === 'suit') {
      fillRect(buf, bx + 2, by + 2, 4, 5, spec.trim);
      fillRect(buf, bx + 3, by + 3, 2, 3, spec.accent);
      fillRect(buf, jacF.front.x, jacF.front.y, 8, 2, spec.trim);
    } else if (spec.outfit === 'robe' || spec.outfit === 'coat' || spec.outfit === 'corsair') {
      fillRect(buf, bx + 3, by, 2, 12, spec.accent);
      fillRect(buf, jacF.front.x, jacF.front.y, 2, 10, spec.trim);
      fillRect(buf, jacF.front.x + 6, jacF.front.y, 2, 10, spec.trim);
    } else if (spec.outfit === 'apron') {
      fillRect(buf, bx + 1, by + 1, 6, 10, '#ffffff');
      fillRect(buf, bx + 2, by + 1, 4, 2, spec.trim);
      fillRect(buf, bx + 2, by + 6, 4, 2, spec.accent);
    } else if (spec.outfit === 'ninja' || spec.outfit === 'diver') {
      for (var d = 0; d < 6; d++) setPixel(buf, bx + 1 + d, by + 1 + d, hexToRgba(spec.accent));
      fillRect(buf, jacF.front.x + 1, jacF.front.y + 8, 6, 2, spec.trim);
    } else {
      fillRect(buf, bx + 2, by, 4, 2, spec.skin); // collar
    }

    // 5. Sleeves, hands, and boots
    [raf, laf].forEach(function (af) {
      var handH = (spec.outfit === 'suit' || spec.outfit === 'armor' || spec.outfit === 'diver') ? 3 : 5;
      var handCol = (spec.outfit === 'suit' || spec.outfit === 'armor' || spec.outfit === 'ninja' || spec.outfit === 'diver') ? spec.boots : spec.skin;
      FACE_ORDER.forEach(function (fn) {
        if (fn === 'top' || fn === 'bottom') return;
        var r = af[fn];
        fillRect(buf, r.x, r.y + r.h - handH, r.w, handH, handCol);
        fillRect(buf, r.x, r.y + r.h - handH - 1, r.w, 1, spec.trim);
      });
      fillRect(buf, af.bottom.x, af.bottom.y, af.bottom.w, af.bottom.h, handCol);
    });
    [rlf, llf].forEach(function (lf) {
      FACE_ORDER.forEach(function (fn) {
        if (fn === 'top' || fn === 'bottom') return;
        var r = lf[fn];
        fillRect(buf, r.x, r.y + r.h - 4, r.w, 4, spec.boots);
        fillRect(buf, r.x, r.y + r.h - 4, r.w, 1, spec.trim);
      });
      fillRect(buf, lf.bottom.x, lf.bottom.y, lf.bottom.w, lf.bottom.h, shiftColor(hexToRgba(spec.boots), -18));
    });
    return buf;
  }

  var PRESET_CACHE = {};
  function getPresetPixels(id) {
    if (!PRESET_CACHE[id]) {
      var idx = PRESET_SPECS.findIndex(function (p) { return p.id === id; });
      if (idx < 0) return null;
      PRESET_CACHE[id] = renderPresetSkin(PRESET_SPECS[idx], idx + 1);
    }
    return cloneBuffer(PRESET_CACHE[id]);
  }

  // ---- Interactive 3D Software Preview (Pure Projection + 2D Canvas Painter) ----
  var PREVIEW_BOXES = [
    { part: 'rightLeg', w: 4, h: 12, d: 4, px: -2, py: -4, pz: 0, cx: 0, cy: -6, cz: 0, swing: 1, overlay: false },
    { part: 'leftLeg', w: 4, h: 12, d: 4, px: 2, py: -4, pz: 0, cx: 0, cy: -6, cz: 0, swing: -1, overlay: false },
    { part: 'body', w: 8, h: 12, d: 4, px: 0, py: 2, pz: 0, cx: 0, cy: 0, cz: 0, swing: 0, overlay: false },
    { part: 'jacket', w: 8.6, h: 12.6, d: 4.6, px: 0, py: 2, pz: 0, cx: 0, cy: 0, cz: 0, swing: 0, overlay: true },
    { part: 'rightArm', w: 4, h: 12, d: 4, px: -6, py: 6, pz: 0, cx: 0, cy: -4, cz: 0, swing: -0.9, overlay: false },
    { part: 'leftArm', w: 4, h: 12, d: 4, px: 6, py: 6, pz: 0, cx: 0, cy: -4, cz: 0, swing: 0.9, overlay: false },
    { part: 'head', w: 8, h: 8, d: 8, px: 0, py: 8, pz: 0, cx: 0, cy: 4, cz: 0, swing: 0, isHead: true, overlay: false },
    { part: 'hat', w: 8.9, h: 8.9, d: 8.9, px: 0, py: 8, pz: 0, cx: 0, cy: 4, cz: 0, swing: 0, isHead: true, overlay: true }
  ];

  var BOX_FACE_CORNERS = {
    front:  [[-1,  1,  1], [ 1,  1,  1], [ 1, -1,  1], [-1, -1,  1]],
    back:   [[ 1,  1, -1], [-1,  1, -1], [-1, -1, -1], [ 1, -1, -1]],
    right:  [[-1,  1, -1], [-1,  1,  1], [-1, -1,  1], [-1, -1, -1]],
    left:   [[ 1,  1,  1], [ 1,  1, -1], [ 1, -1, -1], [ 1, -1,  1]],
    top:    [[-1,  1, -1], [ 1,  1, -1], [ 1,  1,  1], [-1,  1,  1]],
    bottom: [[-1, -1,  1], [ 1, -1,  1], [ 1, -1, -1], [-1, -1, -1]]
  };

  var FACE_NORMALS = {
    front: [0, 0, 1], back: [0, 0, -1], right: [-1, 0, 0], left: [1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0]
  };

  function projectPreview(yaw, pitch, animTime, opts) {
    opts = opts || {};
    var width = opts.width || 240;
    var height = opts.height || 300;
    var zoom = opts.zoom || 1;
    var showOverlay = opts.showOverlay !== false;
    var animMode = opts.animMode || 'idle';
    var t = Number(animTime) || 0;
    var walkAmp = animMode === 'walk' ? 0.62 : 0.05;
    var walkFreq = animMode === 'walk' ? 5.2 : 1.8;
    var limbAngle = Math.sin(t * walkFreq) * walkAmp;
    var headBobY = animMode === 'walk' ? Math.abs(Math.cos(t * walkFreq)) * 0.45 : Math.sin(t * 1.6) * 0.25;
    var headYawOff = animMode === 'idle' ? Math.sin(t * 0.9) * 0.08 : 0;

    var cy = Math.cos(yaw || 0), sy = Math.sin(yaw || 0);
    var cp = Math.cos(pitch || 0), sp = Math.sin(pitch || 0);
    var camDist = 66;
    var focal = Math.min(width, height) * 1.55 * zoom;
    var light = [0.32, 0.74, 0.59]; // normalized key light
    var outFaces = [];

    for (var bi = 0; bi < PREVIEW_BOXES.length; bi++) {
      var b = PREVIEW_BOXES[bi];
      if (b.overlay && !showOverlay) continue;
      var rx = b.swing ? limbAngle * b.swing : 0;
      var crx = Math.cos(rx), srx = Math.sin(rx);
      var hy = b.isHead ? headYawOff : 0;
      var chy = Math.cos(hy), shy = Math.sin(hy);
      var hx = b.w * 0.5, hh = b.h * 0.5, hd = b.d * 0.5;
      var uvFaces = UV_REGIONS[b.part].faces;

      for (var fi = 0; fi < FACE_ORDER.length; fi++) {
        var faceName = FACE_ORDER[fi];
        var corners = BOX_FACE_CORNERS[faceName];
        var pts = [];
        var depthSum = 0;

        for (var ci = 0; ci < 4; ci++) {
          var lx = b.cx + corners[ci][0] * hx;
          var ly = b.cy + corners[ci][1] * hh;
          var lz = b.cz + corners[ci][2] * hd;
          // Limb X swing around joint
          var y1 = ly * crx - lz * srx;
          var z1 = ly * srx + lz * crx;
          // Head subtle Y sway
          var x2 = lx * chy + z1 * shy;
          var z2 = -lx * shy + z1 * chy;
          // Translate to character space
          var wx = b.px + x2;
          var wy = b.py + y1 + headBobY;
          var wz = b.pz + z2;
          // Orbit yaw (Y) then pitch (X)
          var ox = wx * cy + wz * sy;
          var oz = -wx * sy + wz * cy;
          var oy = wy * cp - oz * sp;
          var vz = wy * sp + oz * cp;

          var scale = focal / (camDist - vz);
          pts.push({ x: width * 0.5 + ox * scale, y: height * 0.52 - oy * scale, z: vz });
          depthSum += vz;
        }

        // 2D signed screen area backface cull (> 0 means front-facing)
        var cross = (pts[1].x - pts[0].x) * (pts[3].y - pts[0].y) - (pts[1].y - pts[0].y) * (pts[3].x - pts[0].x);
        if (cross <= 0) continue;

        // Rotate face normal for directional voxel shading
        var n = FACE_NORMALS[faceName];
        var ny1 = n[1] * crx - n[2] * srx;
        var nz1 = n[1] * srx + n[2] * crx;
        var nx2 = n[0] * chy + nz1 * shy;
        var nz2 = -n[0] * shy + nz1 * chy;
        var nox = nx2 * cy + nz2 * sy;
        var noz = -nx2 * sy + nz2 * cy;
        var noy = ny1 * cp - noz * sp;
        var nvz = ny1 * sp + noz * cp;
        var ndl = Math.max(0, nox * light[0] + noy * light[1] + nvz * light[2]);
        var shade = 0.62 + ndl * 0.42;

        outFaces.push({
          part: b.part,
          face: faceName,
          isOverlay: b.overlay,
          uv: uvFaces[faceName],
          quad: pts,
          depth: depthSum * 0.25 + (b.overlay ? 0.08 : 0),
          shade: shade
        });
      }
    }

    outFaces.sort(function (a, b) { return a.depth - b.depth; });
    return { width: width, height: height, yaw: yaw || 0, pitch: pitch || 0, animTime: t, faces: outFaces };
  }

  function bilerp(q, u, v) {
    var tx0 = q[0].x + (q[1].x - q[0].x) * u;
    var ty0 = q[0].y + (q[1].y - q[0].y) * u;
    var tx1 = q[3].x + (q[2].x - q[3].x) * u;
    var ty1 = q[3].y + (q[2].y - q[3].y) * u;
    return [tx0 + (tx1 - tx0) * v, ty0 + (ty1 - ty0) * v];
  }

  function render3DPreview(canvas, pixels, opts) {
    opts = opts || {};
    var width = (canvas && canvas.width) || opts.width || 240;
    var height = (canvas && canvas.height) || opts.height || 300;
    var proj = projectPreview(
      opts.yaw !== undefined ? opts.yaw : 0.45,
      opts.pitch !== undefined ? opts.pitch : 0.18,
      opts.animTime || 0,
      { width: width, height: height, zoom: opts.zoom || 1, showOverlay: opts.showOverlay !== false, animMode: opts.animMode || 'idle' }
    );
    var ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    if (!ctx) return proj;
    var buf = pixels || getActivePixels();

    ctx.clearRect(0, 0, width, height);
    if (opts.background !== 'transparent') {
      var grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#121826');
      grad.addColorStop(1, '#090d16');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      // Ground shadow ellipse
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.beginPath();
      ctx.ellipse(width * 0.5, height * 0.87, width * 0.22 * (opts.zoom || 1), height * 0.045 * (opts.zoom || 1), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    var pad = 0.03;
    for (var fi = 0; fi < proj.faces.length; fi++) {
      var f = proj.faces[fi];
      var uv = f.uv;
      var q = f.quad;
      var sh = f.shade;
      for (var ty = 0; ty < uv.h; ty++) {
        var v0 = Math.max(0, ty / uv.h - pad / uv.h);
        var v1 = Math.min(1, (ty + 1) / uv.h + pad / uv.h);
        for (var tx = 0; tx < uv.w; tx++) {
          var pi = ((uv.y + ty) * SKIN_SIZE + (uv.x + tx)) * 4;
          var a = buf[pi + 3];
          if (a < 16) continue;
          var r = clampByte(Math.round(buf[pi] * sh));
          var g = clampByte(Math.round(buf[pi + 1] * sh));
          var bl = clampByte(Math.round(buf[pi + 2] * sh));
          var u0 = Math.max(0, tx / uv.w - pad / uv.w);
          var u1 = Math.min(1, (tx + 1) / uv.w + pad / uv.w);
          var c0 = bilerp(q, u0, v0);
          var c1 = bilerp(q, u1, v0);
          var c2 = bilerp(q, u1, v1);
          var c3 = bilerp(q, u0, v1);
          ctx.fillStyle = a >= 250 ? ('rgb(' + r + ',' + g + ',' + bl + ')') : ('rgba(' + r + ',' + g + ',' + bl + ',' + (a / 255).toFixed(2) + ')');
          ctx.beginPath();
          ctx.moveTo(c0[0], c0[1]);
          ctx.lineTo(c1[0], c1[1]);
          ctx.lineTo(c2[0], c2[1]);
          ctx.lineTo(c3[0], c3[1]);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
    return proj;
  }

  // ---- Wardrobe State & localStorage Persistence ----
  var listeners = [];
  var storeState = {
    activeId: 'steve',
    activeName: 'Classic Explorer',
    activeIsPreset: true,
    activePixels: null,
    customSkins: []
  };

  function getStorage() {
    try {
      return (globalScope && globalScope.localStorage) ? globalScope.localStorage : null;
    } catch (_e) { return null; }
  }

  function loadStorage() {
    storeState.customSkins = [];
    storeState.activeId = 'steve';
    storeState.activeName = 'Classic Explorer';
    storeState.activeIsPreset = true;
    storeState.activePixels = getPresetPixels('steve');
    var ls = getStorage();
    if (!ls) return;
    try {
      var raw = ls.getItem(STORAGE_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      if (Array.isArray(parsed.custom)) {
        storeState.customSkins = parsed.custom.slice(0, MAX_CUSTOM_SKINS).filter(function (s) {
          return s && s.id && s.name && s.data;
        });
      }
      if (parsed.activeId) {
        var preset = PRESET_SPECS.find(function (p) { return p.id === parsed.activeId; });
        if (preset) {
          storeState.activeId = preset.id;
          storeState.activeName = preset.name;
          storeState.activeIsPreset = true;
          storeState.activePixels = getPresetPixels(preset.id);
        } else {
          var custom = storeState.customSkins.find(function (c) { return c.id === parsed.activeId; });
          if (custom) {
            storeState.activeId = custom.id;
            storeState.activeName = custom.name;
            storeState.activeIsPreset = false;
            storeState.activePixels = importCompactJSON(custom.data).pixels;
          }
        }
      }
      if (parsed.activeCustomData) {
        storeState.activePixels = importCompactJSON(parsed.activeCustomData).pixels;
      }
    } catch (_e) {}
  }

  function persistStorage() {
    var ls = getStorage();
    if (!ls) return;
    try {
      var payload = {
        v: 1,
        activeId: storeState.activeId,
        custom: storeState.customSkins.slice(0, MAX_CUSTOM_SKINS)
      };
      ls.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_e) {}
  }

  function emitSkinChange(reason) {
    var snapshot = getActiveSkin();
    snapshot.reason = reason || 'change';
    listeners.slice().forEach(function (cb) {
      try { cb(snapshot); } catch (_e) {}
    });
  }

  function getPresets() {
    return PRESET_SPECS.map(function (p) {
      return { id: p.id, name: p.name, tag: p.tag, isPreset: true, primaryColor: p.shirt, accentColor: p.accent };
    });
  }

  function listSkins() {
    var presets = getPresets();
    var customs = storeState.customSkins.map(function (c) {
      return { id: c.id, name: c.name, tag: 'Custom', isPreset: false, createdAt: c.createdAt, updatedAt: c.updatedAt };
    });
    return presets.concat(customs);
  }

  function getActivePixels() {
    if (!storeState.activePixels) storeState.activePixels = getPresetPixels('steve');
    return cloneBuffer(storeState.activePixels);
  }

  function getActiveSkin() {
    return {
      id: storeState.activeId,
      name: storeState.activeName,
      isPreset: storeState.activeIsPreset,
      pixels: getActivePixels()
    };
  }

  function getTextureData() {
    return {
      width: SKIN_SIZE,
      height: SKIN_SIZE,
      id: storeState.activeId,
      name: storeState.activeName,
      data: getActivePixels()
    };
  }

  function applyPreset(id) {
    var spec = PRESET_SPECS.find(function (p) { return p.id === id; });
    if (!spec) return null;
    storeState.activeId = spec.id;
    storeState.activeName = spec.name;
    storeState.activeIsPreset = true;
    storeState.activePixels = getPresetPixels(spec.id);
    persistStorage();
    emitSkinChange('preset');
    return getActiveSkin();
  }

  function selectSkin(id) {
    var preset = PRESET_SPECS.find(function (p) { return p.id === id; });
    if (preset) return applyPreset(id);
    var custom = storeState.customSkins.find(function (c) { return c.id === id; });
    if (!custom) return null;
    storeState.activeId = custom.id;
    storeState.activeName = custom.name;
    storeState.activeIsPreset = false;
    storeState.activePixels = importCompactJSON(custom.data).pixels;
    persistStorage();
    emitSkinChange('select');
    return getActiveSkin();
  }

  function setSkin(data) {
    if (!data) return null;
    if (typeof data === 'string') {
      if (PRESET_SPECS.some(function (p) { return p.id === data; }) || storeState.customSkins.some(function (c) { return c.id === data; })) {
        return selectSkin(data);
      }
      var decoded = importCompactJSON(data);
      storeState.activePixels = decoded.pixels;
      storeState.activeId = (decoded.meta && decoded.meta.id) || 'custom_active';
      storeState.activeName = (decoded.meta && decoded.meta.name) || 'Custom Skin';
      storeState.activeIsPreset = false;
    } else if (data instanceof Uint8ClampedArray || ArrayBuffer.isView(data) || Array.isArray(data)) {
      storeState.activePixels = cloneBuffer(data);
      storeState.activeIsPreset = false;
    } else if (typeof data === 'object' && data.pixels) {
      storeState.activePixels = cloneBuffer(data.pixels);
      if (data.id) storeState.activeId = data.id;
      if (data.name) storeState.activeName = data.name;
      storeState.activeIsPreset = !!data.isPreset;
    } else {
      return null;
    }
    persistStorage();
    emitSkinChange('set');
    return getActiveSkin();
  }

  function saveCustomSkin(name, pixels) {
    var cleanName = String(name || 'Custom Skin').trim().slice(0, 40) || 'Custom Skin';
    var buf = pixels ? cloneBuffer(pixels) : getActivePixels();
    var now = Date.now();
    var id = 'custom_' + now.toString(36) + '_' + Math.floor(Math.random() * 1e6).toString(36);
    var record = {
      id: id,
      name: cleanName,
      createdAt: now,
      updatedAt: now,
      data: exportCompactJSON(buf, { id: id, name: cleanName })
    };
    storeState.customSkins.unshift(record);
    if (storeState.customSkins.length > MAX_CUSTOM_SKINS) {
      storeState.customSkins.length = MAX_CUSTOM_SKINS;
    }
    storeState.activeId = id;
    storeState.activeName = cleanName;
    storeState.activeIsPreset = false;
    storeState.activePixels = buf;
    persistStorage();
    emitSkinChange('save');
    return { id: id, name: cleanName, isPreset: false, createdAt: now, updatedAt: now, pixels: cloneBuffer(buf) };
  }

  function deleteCustomSkin(id) {
    var idx = storeState.customSkins.findIndex(function (c) { return c.id === id; });
    if (idx < 0) return false;
    storeState.customSkins.splice(idx, 1);
    if (storeState.activeId === id) {
      storeState.activeId = 'steve';
      storeState.activeName = 'Classic Explorer';
      storeState.activeIsPreset = true;
      storeState.activePixels = getPresetPixels('steve');
    }
    persistStorage();
    emitSkinChange('delete');
    return true;
  }

  function onSkinChange(cb) {
    if (typeof cb !== 'function') return function () {};
    listeners.push(cb);
    return function unsubscribe() {
      var idx = listeners.indexOf(cb);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  }

  function createEditor(initialPixels) {
    var history = createHistory(initialPixels || getActivePixels());
    var state = { tool: 'pencil', color: '#2ee68a', brushSize: 1, mirror: false, shadeMode: 'darken' };
    return {
      getPixels: function () { return cloneBuffer(history.getPixels()); },
      setPixels: function (buf, recordUndo) { history.setPixels(buf, recordUndo !== false); },
      getState: function () { return Object.assign({}, state, history.depth()); },
      setTool: function (t) { state.tool = t; },
      setColor: function (c) { state.color = c; },
      setBrushSize: function (s) { state.brushSize = s === 2 ? 2 : 1; },
      setMirror: function (m) { state.mirror = !!m; },
      setShadeMode: function (m) { state.shadeMode = m === 'lighten' ? 'lighten' : 'darken'; },
      beginStroke: function () { history.pushSnapshot(); },
      applyAt: function (x, y, overrideOpts) {
        var o = Object.assign({}, state, overrideOpts || {});
        if (o.tool !== 'eyedropper' && (!overrideOpts || !overrideOpts.inStroke)) history.pushSnapshot();
        var res = applyToolAt(history.getPixels(), o.tool, x, y, o);
        if (o.tool === 'eyedropper' && res && res.alpha > 0) state.color = res.hex;
        return res;
      },
      undo: function () { return history.undo(); },
      redo: function () { return history.redo(); },
      canUndo: function () { return history.canUndo(); },
      canRedo: function () { return history.canRedo(); }
    };
  }

  loadStorage();

  // ---- Self-Contained Modal UI (mount) ----
  var SWATCHES = ['#1a1e28', '#ffffff', '#c89b74', '#e6b898', '#6b4423', '#d94848', '#e88a38', '#f2c14e', '#4cb848', '#1fa6b8', '#3857c8', '#8f4dff', '#ff2a85', '#9ea6b2'];

  var STUDIO_CSS = [
    '.ox-skin-studio{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#e8eef8;background:rgba(11,16,28,0.92);backdrop-filter:blur(14px);border:1px solid rgba(148,180,255,0.22);border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,0.6);display:flex;flex-direction:column;gap:12px;padding:14px;box-sizing:border-box;max-width:1040px;width:100%;user-select:none}',
    '.ox-ss-hdr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid rgba(255,255,255,0.09);padding-bottom:10px}',
    '.ox-ss-title{font-weight:700;font-size:15px;letter-spacing:0.3px;color:#8ef6c2}',
    '.ox-ss-hdr-acts{display:flex;flex-wrap:wrap;gap:6px;align-items:center}',
    '.ox-ss-input{background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.16);border-radius:7px;color:#fff;padding:5px 9px;font-size:12px;width:150px}',
    '.ox-ss-btn{background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.14);color:#e6edf7;border-radius:7px;padding:5px 9px;font-size:12px;cursor:pointer;transition:background .15s}',
    '.ox-ss-btn:hover{background:rgba(255,255,255,0.16)}',
    '.ox-ss-btn.active{background:rgba(46,230,138,0.24);border-color:#2ee68a;color:#a8ffd5}',
    '.ox-ss-btn.primary{background:#1c9c62;border-color:#2ee68a;color:#fff;font-weight:600}',
    '.ox-ss-btn.danger{background:rgba(220,56,72,0.22);border-color:rgba(255,95,110,0.45);color:#ffb3bc}',
    '.ox-ss-body{display:grid;grid-template-columns:220px 1fr 250px;gap:12px;align-items:start}',
    '@media(max-width:860px){.ox-ss-body{grid-template-columns:1fr}}',
    '.ox-ss-panel{background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:8px}',
    '.ox-ss-lbl{font-size:11px;text-transform:uppercase;letter-spacing:0.7px;color:#93a4c3;font-weight:600}',
    '.ox-ss-grid{display:flex;flex-wrap:wrap;gap:4px}',
    '.ox-ss-chip{font-size:11px;padding:4px 7px;border-radius:6px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:#d8e3f5;cursor:pointer}',
    '.ox-ss-chip.active{background:rgba(46,230,138,0.2);border-color:#2ee68a;color:#fff}',
    '.ox-ss-swatches{display:flex;flex-wrap:wrap;gap:4px;align-items:center}',
    '.ox-ss-sw{width:18px;height:18px;border-radius:4px;border:1px solid rgba(255,255,255,0.3);cursor:pointer;padding:0}',
    '.ox-ss-sw.active{outline:2px solid #2ee68a;outline-offset:1px}',
    '.ox-ss-canvas-wrap{display:flex;justify-content:center;align-items:center;background:#090d16;border-radius:8px;padding:8px;border:1px solid rgba(255,255,255,0.1)}',
    '.ox-ss-2d{image-rendering:pixelated;cursor:crosshair;max-width:100%}',
    '.ox-ss-3d{cursor:grab;border-radius:8px;width:100%;height:auto;display:block}',
    '.ox-ss-wardrobe{display:flex;flex-direction:column;gap:4px;max-height:135px;overflow-y:auto}',
    '.ox-ss-wrow{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:4px 6px;border-radius:6px;background:rgba(255,255,255,0.05);font-size:12px}',
    '.ox-ss-wname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;cursor:pointer}'
  ].join('');

  function mount(containerEl, options) {
    if (!containerEl) throw new Error('SkinStudio.mount requires a container element');
    options = options || {};
    var doc = containerEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc || !doc.createElement) throw new Error('DOM document unavailable');

    var editor = createEditor(options.initialPixels || getActivePixels());
    var ui = {
      part: 'head', face: 'front',
      yaw: 0.48, pitch: 0.16, zoom: 1, animMode: 'idle', showOverlay: true,
      animTime: 0, dragging3d: false, lastX: 0, lastY: 0, painting: false,
      hoverCell: null, skinName: storeState.activeName || 'Custom Skin', mounted: true, rafId: 0
    };

    var root = doc.createElement('div');
    root.className = 'ox-skin-studio';
    var styleEl = doc.createElement('style');
    styleEl.textContent = STUDIO_CSS;
    root.appendChild(styleEl);

    function el(tag, cls, text) {
      var n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    }

    // Header
    var hdr = el('div', 'ox-ss-hdr');
    hdr.appendChild(el('div', 'ox-ss-title', '3D Skin Studio & Wardrobe'));
    var hdrActs = el('div', 'ox-ss-hdr-acts');
    var nameInput = el('input', 'ox-ss-input');
    nameInput.type = 'text';
    nameInput.value = ui.skinName;
    nameInput.placeholder = 'Skin name';
    var btnSave = el('button', 'ox-ss-btn primary', 'Save');
    var btnEquip = el('button', 'ox-ss-btn', 'Equip');
    hdrActs.appendChild(nameInput);
    hdrActs.appendChild(btnSave);
    hdrActs.appendChild(btnEquip);
    var btnPublish = null;
    if (typeof options.onPublish === 'function') {
      btnPublish = el('button', 'ox-ss-btn', 'Publish');
      hdrActs.appendChild(btnPublish);
    }
    var btnClose = null;
    if (typeof options.onClose === 'function') {
      btnClose = el('button', 'ox-ss-btn', 'Close');
      hdrActs.appendChild(btnClose);
    }
    hdr.appendChild(hdrActs);
    root.appendChild(hdr);

    // Body 3-column layout
    var body = el('div', 'ox-ss-body');

    // Left: Presets & Wardrobe
    var leftCol = el('div', 'ox-ss-panel');
    leftCol.appendChild(el('div', 'ox-ss-lbl', 'Body Part'));
    var partGrid = el('div', 'ox-ss-grid');
    leftCol.appendChild(partGrid);
    leftCol.appendChild(el('div', 'ox-ss-lbl', 'Face'));
    var faceGrid = el('div', 'ox-ss-grid');
    leftCol.appendChild(faceGrid);
    leftCol.appendChild(el('div', 'ox-ss-lbl', 'Starter Skins (12)'));
    var presetGrid = el('div', 'ox-ss-grid');
    leftCol.appendChild(presetGrid);
    leftCol.appendChild(el('div', 'ox-ss-lbl', 'Custom Wardrobe'));
    var wardrobeList = el('div', 'ox-ss-wardrobe');
    leftCol.appendChild(wardrobeList);

    // Center: 2D Pixel Editor + Tools
    var midCol = el('div', 'ox-ss-panel');
    var toolRow = el('div', 'ox-ss-grid');
    var toolDefs = [['pencil', 'Pencil'], ['eraser', 'Eraser'], ['fill', 'Fill'], ['eyedropper', 'Pick'], ['shade', 'Shade']];
    var toolBtns = {};
    toolDefs.forEach(function (td) {
      var b = el('button', 'ox-ss-btn', td[1]);
      b.onclick = function () { editor.setTool(td[0]); syncButtons(); };
      toolBtns[td[0]] = b;
      toolRow.appendChild(b);
    });
    var btnSize = el('button', 'ox-ss-btn', '1px');
    var btnMirror = el('button', 'ox-ss-btn', 'Mirror');
    var btnShadeDir = el('button', 'ox-ss-btn', 'Darken');
    var btnUndo = el('button', 'ox-ss-btn', 'Undo');
    var btnRedo = el('button', 'ox-ss-btn', 'Redo');
    [btnSize, btnMirror, btnShadeDir, btnUndo, btnRedo].forEach(function (b) { toolRow.appendChild(b); });
    midCol.appendChild(toolRow);

    var colorRow = el('div', 'ox-ss-swatches');
    var colorInput = el('input');
    colorInput.type = 'color';
    colorInput.value = editor.getState().color;
    colorInput.style.width = '26px'; colorInput.style.height = '22px'; colorInput.style.border = 'none'; colorInput.style.background = 'none';
    colorRow.appendChild(colorInput);
    var swBtns = SWATCHES.map(function (hex) {
      var sb = el('button', 'ox-ss-sw');
      sb.style.background = hex;
      sb.title = hex;
      sb.onclick = function () { editor.setColor(hex); colorInput.value = hex; syncButtons(); };
      colorRow.appendChild(sb);
      return { hex: hex, el: sb };
    });
    midCol.appendChild(colorRow);

    var canvas2dWrap = el('div', 'ox-ss-canvas-wrap');
    var canvas2d = el('canvas', 'ox-ss-2d');
    canvas2d.width = 256; canvas2d.height = 256;
    canvas2dWrap.appendChild(canvas2d);
    midCol.appendChild(canvas2dWrap);

    var ioRow = el('div', 'ox-ss-grid');
    var btnExpPng = el('button', 'ox-ss-btn', 'Export PNG');
    var btnImpPng = el('button', 'ox-ss-btn', 'Import PNG');
    var fileInput = el('input');
    fileInput.type = 'file'; fileInput.accept = 'image/png'; fileInput.style.display = 'none';
    ioRow.appendChild(btnExpPng); ioRow.appendChild(btnImpPng); ioRow.appendChild(fileInput);
    midCol.appendChild(ioRow);

    // Right: 3D Preview
    var rightCol = el('div', 'ox-ss-panel');
    rightCol.appendChild(el('div', 'ox-ss-lbl', '3D Preview (Drag to Orbit)'));
    var canvas3d = el('canvas', 'ox-ss-3d');
    canvas3d.width = 230; canvas3d.height = 290;
    rightCol.appendChild(canvas3d);
    var pActs = el('div', 'ox-ss-grid');
    var btnAnim = el('button', 'ox-ss-btn', 'Idle');
    var btnOverlay = el('button', 'ox-ss-btn active', 'Overlay');
    var btnZoomIn = el('button', 'ox-ss-btn', '+');
    var btnZoomOut = el('button', 'ox-ss-btn', '-');
    var btnResetView = el('button', 'ox-ss-btn', 'Reset');
    [btnAnim, btnOverlay, btnZoomIn, btnZoomOut, btnResetView].forEach(function (b) { pActs.appendChild(b); });
    rightCol.appendChild(pActs);

    body.appendChild(leftCol);
    body.appendChild(midCol);
    body.appendChild(rightCol);
    root.appendChild(body);
    containerEl.appendChild(root);

    function draw2D() {
      var ctx = canvas2d.getContext && canvas2d.getContext('2d');
      if (!ctx) return;
      var rect = UV_REGIONS[ui.part].faces[ui.face];
      var cell = Math.floor(Math.min(canvas2d.width / rect.w, canvas2d.height / rect.h));
      var ox = Math.floor((canvas2d.width - rect.w * cell) * 0.5);
      var oy = Math.floor((canvas2d.height - rect.h * cell) * 0.5);
      var buf = editor.getPixels();
      ctx.clearRect(0, 0, canvas2d.width, canvas2d.height);
      for (var y = 0; y < rect.h; y++) {
        for (var x = 0; x < rect.w; x++) {
          ctx.fillStyle = ((x + y) & 1) ? '#1b2232' : '#141926';
          ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
          var p = getPixel(buf, rect.x + x, rect.y + y);
          if (p[3] > 0) {
            ctx.fillStyle = 'rgba(' + p[0] + ',' + p[1] + ',' + p[2] + ',' + (p[3] / 255).toFixed(3) + ')';
            ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
          }
          ctx.strokeStyle = 'rgba(255,255,255,0.09)';
          ctx.strokeRect(ox + x * cell + 0.5, oy + y * cell + 0.5, cell - 1, cell - 1);
        }
      }
      if (ui.hoverCell) {
        ctx.strokeStyle = '#2ee68a';
        ctx.lineWidth = 2;
        ctx.strokeRect(ox + ui.hoverCell.x * cell + 1, oy + ui.hoverCell.y * cell + 1, cell - 2, cell - 2);
        ctx.lineWidth = 1;
      }
    }

    function draw3D() {
      render3DPreview(canvas3d, editor.getPixels(), {
        yaw: ui.yaw, pitch: ui.pitch, zoom: ui.zoom, animTime: ui.animTime,
        animMode: ui.animMode, showOverlay: ui.showOverlay
      });
    }

    function syncButtons() {
      var st = editor.getState();
      Object.keys(toolBtns).forEach(function (k) {
        toolBtns[k].className = 'ox-ss-btn' + (st.tool === k ? ' active' : '');
      });
      btnSize.textContent = st.brushSize + 'px';
      btnMirror.className = 'ox-ss-btn' + (st.mirror ? ' active' : '');
      btnShadeDir.textContent = st.shadeMode === 'lighten' ? 'Lighten' : 'Darken';
      btnUndo.disabled = !editor.canUndo();
      btnRedo.disabled = !editor.canRedo();
      colorInput.value = st.color;
      swBtns.forEach(function (s) { s.el.className = 'ox-ss-sw' + (s.hex.toLowerCase() === st.color.toLowerCase() ? ' active' : ''); });
      btnAnim.textContent = ui.animMode === 'walk' ? 'Walk' : 'Idle';
      btnAnim.className = 'ox-ss-btn' + (ui.animMode === 'walk' ? ' active' : '');
      btnOverlay.className = 'ox-ss-btn' + (ui.showOverlay ? ' active' : '');
    }

    function rebuildLists() {
      partGrid.innerHTML = '';
      PART_ORDER.forEach(function (p) {
        var b = el('button', 'ox-ss-chip' + (ui.part === p ? ' active' : ''), UV_REGIONS[p].label);
        b.onclick = function () { ui.part = p; rebuildLists(); draw2D(); };
        partGrid.appendChild(b);
      });
      faceGrid.innerHTML = '';
      FACE_ORDER.forEach(function (f) {
        var b = el('button', 'ox-ss-chip' + (ui.face === f ? ' active' : ''), f);
        b.onclick = function () { ui.face = f; rebuildLists(); draw2D(); };
        faceGrid.appendChild(b);
      });
      presetGrid.innerHTML = '';
      PRESET_SPECS.forEach(function (ps) {
        var b = el('button', 'ox-ss-chip' + (storeState.activeId === ps.id ? ' active' : ''), ps.name);
        b.onclick = function () {
          var next = applyPreset(ps.id);
          if (next) {
            editor.setPixels(next.pixels, true);
            nameInput.value = next.name;
            refresh();
          }
        };
        presetGrid.appendChild(b);
      });
      wardrobeList.innerHTML = '';
      if (!storeState.customSkins.length) {
        wardrobeList.appendChild(el('div', 'ox-ss-lbl', 'No custom skins saved yet'));
      } else {
        storeState.customSkins.forEach(function (cs) {
          var row = el('div', 'ox-ss-wrow');
          var nm = el('span', 'ox-ss-wname', cs.name);
          nm.onclick = function () {
            var next = selectSkin(cs.id);
            if (next) { editor.setPixels(next.pixels, true); nameInput.value = next.name; refresh(); }
          };
          var del = el('button', 'ox-ss-btn danger', 'x');
          del.onclick = function () { deleteCustomSkin(cs.id); refresh(); };
          row.appendChild(nm); row.appendChild(del);
          wardrobeList.appendChild(row);
        });
      }
    }

    function cellFromPointer(ev) {
      var rect = UV_REGIONS[ui.part].faces[ui.face];
      var cell = Math.floor(Math.min(canvas2d.width / rect.w, canvas2d.height / rect.h));
      var ox = Math.floor((canvas2d.width - rect.w * cell) * 0.5);
      var oy = Math.floor((canvas2d.height - rect.h * cell) * 0.5);
      var box = canvas2d.getBoundingClientRect ? canvas2d.getBoundingClientRect() : { left: 0, top: 0, width: canvas2d.width, height: canvas2d.height };
      var sx = (ev.clientX - box.left) * (canvas2d.width / (box.width || canvas2d.width));
      var sy = (ev.clientY - box.top) * (canvas2d.height / (box.height || canvas2d.height));
      var gx = Math.floor((sx - ox) / cell);
      var gy = Math.floor((sy - oy) / cell);
      if (gx < 0 || gx >= rect.w || gy < 0 || gy >= rect.h) return null;
      return { x: gx, y: gy, ux: rect.x + gx, uy: rect.y + gy };
    }

    canvas2d.onmousedown = function (ev) {
      var c = cellFromPointer(ev);
      if (!c) return;
      ui.painting = true;
      if (editor.getState().tool !== 'eyedropper') editor.beginStroke();
      editor.applyAt(c.ux, c.uy, { inStroke: true });
      syncButtons(); draw2D(); draw3D();
    };
    canvas2d.onmousemove = function (ev) {
      var c = cellFromPointer(ev);
      ui.hoverCell = c ? { x: c.x, y: c.y } : null;
      if (ui.painting && c) {
        editor.applyAt(c.ux, c.uy, { inStroke: true });
        draw3D();
      }
      draw2D();
    };
    var stopPaint = function () { ui.painting = false; ui.dragging3d = false; };
    canvas2d.onmouseleave = function () { ui.hoverCell = null; ui.painting = false; draw2D(); };

    canvas3d.onmousedown = function (ev) { ui.dragging3d = true; ui.lastX = ev.clientX; ui.lastY = ev.clientY; };
    canvas3d.onmousemove = function (ev) {
      if (!ui.dragging3d) return;
      ui.yaw += (ev.clientX - ui.lastX) * 0.014;
      ui.pitch = Math.max(-1.1, Math.min(1.1, ui.pitch + (ev.clientY - ui.lastY) * 0.012));
      ui.lastX = ev.clientX; ui.lastY = ev.clientY;
      draw3D();
    };
    canvas3d.onmouseup = stopPaint;
    canvas3d.onmouseleave = stopPaint;
    canvas2d.onmouseup = stopPaint;

    colorInput.oninput = function () { editor.setColor(colorInput.value); syncButtons(); };
    btnSize.onclick = function () { editor.setBrushSize(editor.getState().brushSize === 1 ? 2 : 1); syncButtons(); };
    btnMirror.onclick = function () { editor.setMirror(!editor.getState().mirror); syncButtons(); };
    btnShadeDir.onclick = function () { editor.setShadeMode(editor.getState().shadeMode === 'darken' ? 'lighten' : 'darken'); syncButtons(); };
    btnUndo.onclick = function () { if (editor.undo()) { syncButtons(); draw2D(); draw3D(); } };
    btnRedo.onclick = function () { if (editor.redo()) { syncButtons(); draw2D(); draw3D(); } };
    btnAnim.onclick = function () { ui.animMode = ui.animMode === 'idle' ? 'walk' : 'idle'; syncButtons(); draw3D(); };
    btnOverlay.onclick = function () { ui.showOverlay = !ui.showOverlay; syncButtons(); draw3D(); };
    btnZoomIn.onclick = function () { ui.zoom = Math.min(1.6, ui.zoom + 0.15); draw3D(); };
    btnZoomOut.onclick = function () { ui.zoom = Math.max(0.65, ui.zoom - 0.15); draw3D(); };
    btnResetView.onclick = function () { ui.yaw = 0.48; ui.pitch = 0.16; ui.zoom = 1; draw3D(); };

    btnSave.onclick = function () {
      var saved = saveCustomSkin(nameInput.value || 'Custom Skin', editor.getPixels());
      rebuildLists();
      if (typeof options.onSave === 'function') options.onSave(saved);
    };
    btnEquip.onclick = function () {
      var active = setSkin({ pixels: editor.getPixels(), name: nameInput.value || storeState.activeName, id: storeState.activeId });
      if (typeof options.onEquip === 'function') options.onEquip(active);
    };
    if (btnPublish) {
      btnPublish.onclick = function () {
        options.onPublish({
          name: nameInput.value || storeState.activeName,
          pixels: editor.getPixels(),
          compactJSON: exportCompactJSON(editor.getPixels(), { name: nameInput.value || storeState.activeName }),
          pngDataUrl: exportPNGDataUrl(editor.getPixels())
        });
      };
    }
    if (btnClose) btnClose.onclick = function () { options.onClose(); };

    btnExpPng.onclick = function () {
      var url = exportPNGDataUrl(editor.getPixels());
      if (doc.createElement) {
        var a = doc.createElement('a');
        a.href = url;
        a.download = (nameInput.value || 'openvoxel_skin').replace(/[^a-z0-9_-]+/gi, '_') + '.png';
        if (a.click) a.click();
      }
    };
    btnImpPng.onclick = function () { if (fileInput.click) fileInput.click(); };
    fileInput.onchange = function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file || typeof FileReader === 'undefined') return;
      var fr = new FileReader();
      fr.onload = function () {
        importPNGDataUrl(String(fr.result || '')).then(function (rgba) {
          editor.setPixels(rgba, true);
          refresh();
        }).catch(function () {});
      };
      fr.readAsDataURL(file);
    };

    function refresh() {
      rebuildLists();
      syncButtons();
      draw2D();
      draw3D();
    }

    var lastTick = Date.now();
    var raf = typeof globalScope.requestAnimationFrame === 'function' ? globalScope.requestAnimationFrame.bind(globalScope) : null;
    var caf = typeof globalScope.cancelAnimationFrame === 'function' ? globalScope.cancelAnimationFrame.bind(globalScope) : null;
    function tick() {
      if (!ui.mounted) return;
      var now = Date.now();
      ui.animTime += Math.min(0.1, (now - lastTick) / 1000);
      lastTick = now;
      draw3D();
      if (raf) ui.rafId = raf(tick);
    }

    refresh();
    if (raf) ui.rafId = raf(tick);

    return {
      unmount: function () {
        ui.mounted = false;
        if (caf && ui.rafId) caf(ui.rafId);
        if (root.parentNode) root.parentNode.removeChild(root);
      },
      refresh: refresh,
      getPixels: function () { return editor.getPixels(); },
      setPixels: function (rgba) { editor.setPixels(rgba, true); refresh(); }
    };
  }

  var SkinStudio = {
    SKIN_SIZE: SKIN_SIZE,
    MAX_HISTORY: MAX_HISTORY,
    MAX_CUSTOM_SKINS: MAX_CUSTOM_SKINS,
    STORAGE_KEY: STORAGE_KEY,
    UV_REGIONS: UV_REGIONS,
    PART_ORDER: PART_ORDER,
    FACE_ORDER: FACE_ORDER,

    // Pixel & Tool Helpers
    createEmptyBuffer: createEmptyBuffer,
    cloneBuffer: cloneBuffer,
    hexToRgba: hexToRgba,
    rgbaToHex: rgbaToHex,
    getPixel: getPixel,
    setPixel: setPixel,
    locateUV: locateUV,
    getMirrorCoord: getMirrorCoord,
    floodFill: floodFill,
    applyToolAt: applyToolAt,
    createHistory: createHistory,
    createEditor: createEditor,

    // Serialization
    exportPNGDataUrl: exportPNGDataUrl,
    importPNGDataUrl: importPNGDataUrl,
    exportCompactJSON: exportCompactJSON,
    importCompactJSON: importCompactJSON,

    // Presets & Wardrobe
    getPresetPixels: getPresetPixels,
    getPresets: getPresets,
    listSkins: listSkins,
    getActiveSkin: getActiveSkin,
    getActivePixels: getActivePixels,
    getTextureData: getTextureData,
    applyPreset: applyPreset,
    selectSkin: selectSkin,
    setSkin: setSkin,
    saveCustomSkin: saveCustomSkin,
    deleteCustomSkin: deleteCustomSkin,
    onSkinChange: onSkinChange,
    reloadStorage: loadStorage,

    // 3D Preview & UI
    projectPreview: projectPreview,
    render3DPreview: render3DPreview,
    mount: mount
  };

  globalScope.MC = globalScope.MC || {};
  globalScope.MC.SkinStudio = SkinStudio;
  if (typeof window !== 'undefined' && window !== globalScope) {
    window.MC = window.MC || {};
    window.MC.SkinStudio = SkinStudio;
  }

})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
