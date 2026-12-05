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
    jacket: makeBoxUV(16, 32, 8, 12, 4, 'Jacket', true),
    rightSleeve: makeBoxUV(40, 32, 4, 12, 4, 'R. Sleeve', true),
    leftSleeve: makeBoxUV(48, 48, 4, 12, 4, 'L. Sleeve', true),
    rightPants: makeBoxUV(0, 32, 4, 12, 4, 'R. Pant', true),
    leftPants: makeBoxUV(0, 48, 4, 12, 4, 'L. Pant', true)
  };

  var PART_ORDER = ['head', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg', 'hat', 'jacket', 'rightSleeve', 'leftSleeve', 'rightPants', 'leftPants'];
  var FACE_ORDER = ['front', 'back', 'left', 'right', 'top', 'bottom'];
  var MIRROR_PART_PAIR = {
    rightArm: 'leftArm',
    leftArm: 'rightArm',
    rightLeg: 'leftLeg',
    leftLeg: 'rightLeg',
    rightSleeve: 'leftSleeve',
    leftSleeve: 'rightSleeve',
    rightPants: 'leftPants',
    leftPants: 'rightPants'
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
      if (typeof dataUrl !== 'string' || dataUrl.length > 2 * 1024 * 1024 ||
          !/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(dataUrl)) {
        reject(new Error('Invalid skin image data URL: only raster PNG/JPEG/WebP base64 images <= 2 MB are allowed'));
        return;
      }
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
    { id: 'steve', name: 'Classic Explorer', tag: 'Classic', armModel: 'classic', skin: '#c89b74', hair: '#4a301e', eye: '#3857c8', shirt: '#1fa6b8', trim: '#147a89', pants: '#3b4a9c', boots: '#5b5b60', hat: '#4a301e', hairStyle: 'short', outfit: 'tee', accent: '#7c5335' },
    { id: 'alex', name: 'Forest Ranger', tag: 'Ranger', armModel: 'slim', skin: '#e6b898', hair: '#c46224', eye: '#3c8f3b', shirt: '#5b8f42', trim: '#8a5a32', pants: '#5c4632', boots: '#3f352c', hat: '#c46224', hairStyle: 'long', outfit: 'tunic', accent: '#d9a441' },
    { id: 'knight', name: 'Iron Paladin', tag: 'Armor', armModel: 'classic', skin: '#d8ab88', hair: '#6d737d', eye: '#3e8ed0', shirt: '#9ea6b2', trim: '#d9a638', pants: '#737a86', boots: '#484d56', hat: '#b4bcc8', hairStyle: 'helmet', outfit: 'armor', accent: '#d9a638' },
    { id: 'wizard', name: 'Arcane Mage', tag: 'Magic', armModel: 'classic', skin: '#dfb896', hair: '#d8dde6', eye: '#8f4dff', shirt: '#3a2d82', trim: '#e0b341', pants: '#271e5c', boots: '#3c2a24', hat: '#4a38a8', hairStyle: 'wizard', outfit: 'robe', accent: '#7be3ff' },
    { id: 'astronaut', name: 'Starfarer', tag: 'Space', armModel: 'classic', skin: '#d4a37f', hair: '#2a2f3a', eye: '#3cc8ff', shirt: '#e6ebf2', trim: '#e8682c', pants: '#cfd7e3', boots: '#5c6675', hat: '#f0f4fa', hairStyle: 'visor', outfit: 'suit', accent: '#2596be' },
    { id: 'cyber_ninja', name: 'Neon Shinobi', tag: 'Cyber', armModel: 'slim', skin: '#cfa27e', hair: '#181c26', eye: '#00f5d4', shirt: '#1d2230', trim: '#ff2a85', pants: '#151924', boots: '#282f42', hat: '#111520', hairStyle: 'mask', outfit: 'ninja', accent: '#00f5d4' },
    { id: 'creeper_hoodie', name: 'Creeper Fan', tag: 'Street', armModel: 'classic', skin: '#e0b18c', hair: '#3b2b20', eye: '#2a9d48', shirt: '#4cb848', trim: '#1d4d1b', pants: '#2c3240', boots: '#d4d9e2', hat: '#3ea33a', hairStyle: 'hood', outfit: 'creeper', accent: '#121814' },
    { id: 'emerald_merchant', name: 'Guild Trader', tag: 'Guild', armModel: 'classic', skin: '#d19b72', hair: '#543520', eye: '#18b86a', shirt: '#19754d', trim: '#e8bf48', pants: '#4d3625', boots: '#2e2219', hat: '#145c3c', hairStyle: 'cap', outfit: 'coat', accent: '#2ee68a' },
    { id: 'deep_diver', name: 'Sculk Seeker', tag: 'Deep', armModel: 'classic', skin: '#b8947c', hair: '#152936', eye: '#1ee3cf', shirt: '#133240', trim: '#1ee3cf', pants: '#0e2430', boots: '#3a4a52', hat: '#183f4f', hairStyle: 'diver', outfit: 'diver', accent: '#0cb8a6' },
    { id: 'royal_warden', name: 'Obsidian Monarch', tag: 'Royal', armModel: 'classic', skin: '#c49c82', hair: '#21182e', eye: '#c06bff', shirt: '#2b1d3d', trim: '#f2c14e', pants: '#1c1329', boots: '#3d2c1e', hat: '#f2c14e', hairStyle: 'crown', outfit: 'monarch', accent: '#a23bff' },
    { id: 'pirate', name: 'Sky Corsair', tag: 'Sky', armModel: 'classic', skin: '#c9936a', hair: '#2b1c14', eye: '#2b4b70', shirt: '#8f2630', trim: '#e6c260', pants: '#362d2a', boots: '#241b17', hat: '#8f2630', hairStyle: 'bandana', outfit: 'corsair', accent: '#f2efe9' },
    { id: 'chef', name: 'Bakery Master', tag: 'Craft', armModel: 'classic', skin: '#e2b391', hair: '#5c3c24', eye: '#4a3525', shirt: '#f5f5f2', trim: '#c93838', pants: '#3b4252', boots: '#262930', hat: '#ffffff', hairStyle: 'toque', outfit: 'apron', accent: '#d99a4e' }
  ];

  // ---- 5 Exclusive Voxel Market Shop Skin Packs ----
  var SHOP_SKIN_SPECS = [
    { id: 'cyber_samurai', name: 'Cyber Samurai', tag: 'Shop', armModel: 'classic', skin: '#1e2433', hair: '#0c101a', eye: '#06b6d4', shirt: '#161b26', trim: '#ef4444', pants: '#111622', boots: '#0b0f18', hat: '#1f2937', hairStyle: 'visor', outfit: 'ninja', accent: '#22d3ee' },
    { id: 'warden_armor', name: 'Warden Armor', tag: 'Shop', armModel: 'classic', skin: '#0f2833', hair: '#081b24', eye: '#22d3ee', shirt: '#0c2330', trim: '#14b8a6', pants: '#091b24', boots: '#06131a', hat: '#133545', hairStyle: 'diver', outfit: 'armor', accent: '#38f8e8' },
    { id: 'crystal_golem', name: 'Amethyst Golem', tag: 'Shop', armModel: 'classic', skin: '#7c3aed', hair: '#4c1d95', eye: '#f472b6', shirt: '#5b21b6', trim: '#c084fc', pants: '#4c1d95', boots: '#3b0764', hat: '#a855f7', hairStyle: 'crown', outfit: 'monarch', accent: '#f5d0fe' },
    { id: 'shadow_phantom', name: 'Shadow Phantom', tag: 'Shop', armModel: 'slim', skin: '#141326', hair: '#090914', eye: '#818cf8', shirt: '#18182e', trim: '#4338ca', pants: '#0f0f20', boots: '#070712', hat: '#1e1b4b', hairStyle: 'hood', outfit: 'robe', accent: '#a5b4fc' },
    { id: 'solar_knight', name: 'Solar Knight', tag: 'Shop', armModel: 'classic', skin: '#e8c49a', hair: '#b45309', eye: '#fef08a', shirt: '#f59e0b', trim: '#fef9c3', pants: '#b45309', boots: '#78350f', hat: '#fbbf24', hairStyle: 'helmet', outfit: 'armor', accent: '#fffbeb' }
  ];

  function findAnyPresetSpec(id) {
    if (!id) return null;
    for (var i = 0; i < PRESET_SPECS.length; i++) {
      if (PRESET_SPECS[i].id === id) return { spec: PRESET_SPECS[i], seed: i + 1, isShop: false };
    }
    for (var j = 0; j < SHOP_SKIN_SPECS.length; j++) {
      if (SHOP_SKIN_SPECS[j].id === id) return { spec: SHOP_SKIN_SPECS[j], seed: 100 + j + 1, isShop: true };
    }
    return null;
  }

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

    // 5. Sleeves, hands, and boots + sleeve/pant overlay details
    var rsf = UV_REGIONS.rightSleeve.faces;
    var lsf = UV_REGIONS.leftSleeve.faces;
    [raf, laf].forEach(function (af, armIdx) {
      var handH = (spec.outfit === 'suit' || spec.outfit === 'armor' || spec.outfit === 'diver') ? 3 : 5;
      var handCol = (spec.outfit === 'suit' || spec.outfit === 'armor' || spec.outfit === 'ninja' || spec.outfit === 'diver') ? spec.boots : spec.skin;
      var sf = armIdx === 0 ? rsf : lsf;
      FACE_ORDER.forEach(function (fn) {
        if (fn === 'top' || fn === 'bottom') return;
        var r = af[fn];
        fillRect(buf, r.x, r.y + r.h - handH, r.w, handH, handCol);
        fillRect(buf, r.x, r.y + r.h - handH - 1, r.w, 1, spec.trim);
        // Distinct 3D sleeve cuff & shoulder pauldron on overlay layer
        if (spec.outfit === 'armor' || spec.outfit === 'monarch' || spec.outfit === 'ninja' || spec.outfit === 'suit' || spec.outfit === 'robe' || spec.outfit === 'diver') {
          var sr = sf[fn];
          fillRect(buf, sr.x, sr.y, sr.w, 3, spec.trim);
          fillRect(buf, sr.x, sr.y + sr.h - handH - 2, sr.w, 2, spec.accent);
        }
      });
      fillRect(buf, af.bottom.x, af.bottom.y, af.bottom.w, af.bottom.h, handCol);
    });
    // Distinct bespoke accents for exclusive shop skins
    if (spec.id === 'cyber_samurai') {
      fillRect(buf, hatF.front.x + 1, hatF.front.y + 3, 6, 2, '#22d3ee');
      fillRect(buf, hatF.front.x + 2, hatF.front.y, 4, 1, '#ef4444');
      fillRect(buf, jacF.front.x + 1, jacF.front.y + 2, 6, 1, '#22d3ee');
      fillRect(buf, jacF.front.x + 2, jacF.front.y + 5, 4, 1, '#ef4444');
    } else if (spec.id === 'warden_armor') {
      fillRect(buf, jacF.front.x + 1, jacF.front.y + 3, 6, 4, '#09232e');
      fillRect(buf, jacF.front.x + 2, jacF.front.y + 4, 4, 2, '#38f8e8');
      fillRect(buf, jacF.front.x + 1, jacF.front.y + 2, 6, 1, '#22d3ee');
      fillRect(buf, jacF.front.x + 1, jacF.front.y + 7, 6, 1, '#22d3ee');
    } else if (spec.id === 'crystal_golem') {
      fillRect(buf, jacF.front.x + 2, jacF.front.y + 2, 4, 5, '#e879f9');
      fillRect(buf, jacF.front.x + 3, jacF.front.y + 3, 2, 3, '#fdf4ff');
      fillRect(buf, hatF.top.x + 2, hatF.top.y + 2, 4, 4, '#f0abfc');
    } else if (spec.id === 'shadow_phantom') {
      fillRect(buf, hf.front.x + 1, hf.front.y + 4, 2, 1, '#a5b4fc');
      fillRect(buf, hf.front.x + 5, hf.front.y + 4, 2, 1, '#a5b4fc');
      fillRect(buf, jacF.front.x + 2, jacF.front.y + 1, 4, 9, '#312e81');
    } else if (spec.id === 'solar_knight') {
      fillRect(buf, jacF.front.x + 2, jacF.front.y + 2, 4, 4, '#fef08a');
      fillRect(buf, jacF.front.x + 3, jacF.front.y + 1, 2, 6, '#ffffff');
      fillRect(buf, hatF.front.x + 3, hatF.front.y, 2, 3, '#fef08a');
    }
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
      var found = findAnyPresetSpec(id);
      if (!found) return null;
      PRESET_CACHE[id] = renderPresetSkin(found.spec, found.seed);
    }
    return cloneBuffer(PRESET_CACHE[id]);
  }

  // ---- Interactive 3D Software Preview (Pure Projection + 2D Canvas Painter) ----
  var PREVIEW_BOXES = [
    { part: 'rightLeg', w: 4, h: 12, d: 4, px: -2, py: -4, pz: 0, cx: 0, cy: -6, cz: 0, swing: 1, limb: 'rightLeg', overlay: false },
    { part: 'rightPants', w: 4.5, h: 12.5, d: 4.5, px: -2, py: -4, pz: 0, cx: 0, cy: -6, cz: 0, swing: 1, limb: 'rightLeg', overlay: true },
    { part: 'leftLeg', w: 4, h: 12, d: 4, px: 2, py: -4, pz: 0, cx: 0, cy: -6, cz: 0, swing: -1, limb: 'leftLeg', overlay: false },
    { part: 'leftPants', w: 4.5, h: 12.5, d: 4.5, px: 2, py: -4, pz: 0, cx: 0, cy: -6, cz: 0, swing: -1, limb: 'leftLeg', overlay: true },
    { part: 'body', w: 8, h: 12, d: 4, px: 0, py: 2, pz: 0, cx: 0, cy: 0, cz: 0, swing: 0, limb: 'body', overlay: false },
    { part: 'jacket', w: 8.6, h: 12.6, d: 4.6, px: 0, py: 2, pz: 0, cx: 0, cy: 0, cz: 0, swing: 0, limb: 'body', overlay: true },
    { part: 'rightArm', w: 4, h: 12, d: 4, px: -6, py: 6, pz: 0, cx: 0, cy: -4, cz: 0, swing: -0.9, limb: 'rightArm', isArm: true, armSide: -1, overlay: false },
    { part: 'rightSleeve', w: 4.5, h: 12.5, d: 4.5, px: -6, py: 6, pz: 0, cx: 0, cy: -4, cz: 0, swing: -0.9, limb: 'rightArm', isArm: true, armSide: -1, overlay: true },
    { part: 'leftArm', w: 4, h: 12, d: 4, px: 6, py: 6, pz: 0, cx: 0, cy: -4, cz: 0, swing: 0.9, limb: 'leftArm', isArm: true, armSide: 1, overlay: false },
    { part: 'leftSleeve', w: 4.5, h: 12.5, d: 4.5, px: 6, py: 6, pz: 0, cx: 0, cy: -4, cz: 0, swing: 0.9, limb: 'leftArm', isArm: true, armSide: 1, overlay: true },
    { part: 'head', w: 8, h: 8, d: 8, px: 0, py: 8, pz: 0, cx: 0, cy: 4, cz: 0, swing: 0, limb: 'head', isHead: true, overlay: false },
    { part: 'hat', w: 8.9, h: 8.9, d: 8.9, px: 0, py: 8, pz: 0, cx: 0, cy: 4, cz: 0, swing: 0, limb: 'head', isHead: true, overlay: true }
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

  function resolveCosmeticSpec(specOrId) {
    if (!specOrId) return null;
    if (typeof specOrId === 'object') return specOrId;
    if (typeof specOrId === 'string' && globalScope.MC && globalScope.MC.Shop && typeof globalScope.MC.Shop.getVisualSpec === 'function') {
      return globalScope.MC.Shop.getVisualSpec(specOrId);
    }
    return null;
  }

  function computeEmotePose(emote, t) {
    var pose = {
      bodyY: 0, bodyRx: 0, bodyRz: 0,
      headRx: 0, headRy: 0,
      rArmRx: 0, rArmRz: 0,
      lArmRx: 0, lArmRz: 0,
      rLegRx: 0, lLegRx: 0,
      sitSeat: false
    };
    if (!emote) return pose;
    if (emote === 'wave') {
      pose.rArmRx = -0.35;
      pose.rArmRz = -2.45 + Math.sin(t * 9.0) * 0.35;
      pose.lArmRx = 0.12;
      pose.headRy = Math.sin(t * 4.5) * 0.12;
    } else if (emote === 'dance') {
      var beat = Math.sin(t * 7.5);
      pose.bodyY = Math.abs(Math.cos(t * 7.5)) * 1.4;
      pose.bodyRz = beat * 0.14;
      pose.rArmRx = -0.55 + beat * 0.45;
      pose.rArmRz = -2.1 + beat * 0.35;
      pose.lArmRx = -0.55 - beat * 0.45;
      pose.lArmRz = 1.6 + beat * 0.4;
      pose.rLegRx = beat * 0.55;
      pose.lLegRx = -beat * 0.55;
    } else if (emote === 'cheer') {
      var hop = Math.abs(Math.sin(t * 6.0));
      pose.bodyY = hop * 3.0;
      pose.rArmRx = -0.25;
      pose.rArmRz = -2.65 - hop * 0.18;
      pose.lArmRx = -0.25;
      pose.lArmRz = 2.65 + hop * 0.18;
      pose.rLegRx = hop * 0.35;
      pose.lLegRx = -hop * 0.35;
    } else if (emote === 'sit') {
      pose.bodyY = -3.8;
      pose.rLegRx = -1.42;
      pose.lLegRx = -1.42;
      pose.rArmRx = -0.35;
      pose.lArmRx = -0.35;
      pose.sitSeat = true;
    } else if (emote === 'backflip') {
      var phase = (t * 1.15) % 1.0;
      pose.bodyRx = -phase * Math.PI * 2;
      pose.bodyY = Math.sin(phase * Math.PI) * 5.0;
      pose.rLegRx = -0.95;
      pose.lLegRx = -0.95;
      pose.rArmRx = -0.9;
      pose.lArmRx = -0.9;
    } else if (emote === 'salute') {
      pose.rArmRx = -1.95;
      pose.rArmRz = -0.52;
      pose.lArmRx = 0.05;
      pose.headRx = -0.06;
    }
    return pose;
  }

  function buildHatVoxelBoxes(hatSpec, headY) {
    if (!hatSpec) return [];
    var boxes = [];
    var p = hexToRgba(hatSpec.primaryColor || '#facc15');
    var a = hexToRgba(hatSpec.accentColor || '#ef4444');
    var gType = hatSpec.geometryType || 'crown';
    var add = function (x, y, z, w, h, d, col, em) {
      boxes.push({ x: x, y: headY + y, z: z, w: w, h: h, d: d, color: col, emissive: em || 0, attach: 'head' });
    };
    if (gType === 'crown') {
      add(0, 8.6, 0, 8.8, 1.8, 8.8, p, 0.25);
      add(-3.4, 10.3, 3.4, 1.8, 2.2, 1.8, p, 0.3);
      add(3.4, 10.3, 3.4, 1.8, 2.2, 1.8, p, 0.3);
      add(-3.4, 10.3, -3.4, 1.8, 2.2, 1.8, p, 0.3);
      add(3.4, 10.3, -3.4, 1.8, 2.2, 1.8, p, 0.3);
      add(0, 10.8, 3.5, 2.2, 3.0, 1.6, p, 0.35);
      add(0, 9.0, 4.5, 1.8, 1.6, 0.8, a, 0.4);
    } else if (gType === 'wizard_cone') {
      add(0, 8.4, 0, 13.0, 1.2, 13.0, p, 0);
      add(0, 9.6, 0, 8.4, 1.6, 8.4, a, 0.25);
      add(0, 11.6, -0.4, 6.4, 3.2, 6.4, p, 0);
      add(0, 14.3, -1.1, 4.2, 2.8, 4.2, p, 0);
      add(0, 16.4, -2.0, 2.2, 2.2, 2.2, p, 0.25);
      add(1.8, 11.8, 3.0, 1.1, 1.1, 0.6, a, 0.5);
    } else if (gType === 'viking_helm') {
      var band = shiftColor(p, -34);
      add(0, 7.9, 0, 9.2, 2.6, 9.2, p, 0);
      add(0, 9.6, 0, 7.0, 1.6, 7.0, p, 0);
      add(0, 8.8, 0, 1.8, 3.4, 9.5, band, 0);
      add(-5.8, 8.8, 0.3, 3.0, 1.6, 1.6, a, 0);
      add(-7.2, 10.6, 0.6, 1.6, 3.2, 1.6, a, 0);
      add(5.8, 8.8, 0.3, 3.0, 1.6, 1.6, a, 0);
      add(7.2, 10.6, 0.6, 1.6, 3.2, 1.6, a, 0);
    } else if (gType === 'halo_ring') {
      add(0, 11.8, 3.9, 8.2, 1.1, 1.2, p, 0.75);
      add(0, 11.8, -3.9, 8.2, 1.1, 1.2, p, 0.75);
      add(3.9, 11.8, 0, 1.2, 1.1, 7.0, p, 0.75);
      add(-3.9, 11.8, 0, 1.2, 1.1, 7.0, p, 0.75);
    } else if (gType === 'top_hat') {
      add(0, 8.4, 0, 12.0, 1.1, 12.0, p, 0);
      add(0, 9.8, 0, 8.0, 1.6, 8.0, a, 0);
      add(0, 13.0, 0, 7.6, 5.2, 7.6, p, 0);
    } else if (gType === 'cat_ears') {
      add(0, 8.3, 0, 8.8, 1.1, 2.2, p, 0.2);
      add(-3.0, 10.2, 0.3, 2.5, 3.2, 1.6, p, 0.35);
      add(-3.0, 10.0, 1.0, 1.4, 1.8, 0.6, a, 0.65);
      add(3.0, 10.2, 0.3, 2.5, 3.2, 1.6, p, 0.35);
      add(3.0, 10.0, 1.0, 1.4, 1.8, 0.6, a, 0.65);
    } else if (gType === 'space_visor') {
      add(0, 4.2, 0, 9.6, 9.6, 9.6, [p[0], p[1], p[2], 145], 0.1);
      add(0, 4.5, 4.9, 7.6, 4.4, 0.7, [a[0], a[1], a[2], 225], 0.35);
    }
    return boxes;
  }

  var CAPE_TEX_CACHE = {};

  function buildCapeTexture(capeSpec) {
    var pat = (capeSpec && capeSpec.pattern) || 'heraldic';
    var primHex = (capeSpec && capeSpec.primaryColor) || '#b91c1c';
    var accHex = (capeSpec && capeSpec.accentColor) || '#fbbf24';
    var cacheKey = pat + '|' + primHex + '|' + accHex;
    if (CAPE_TEX_CACHE[cacheKey]) return CAPE_TEX_CACHE[cacheKey];

    var W = 10, H = 16;
    var back = new Uint8ClampedArray(W * H * 4);
    var backEm = new Float32Array(W * H);
    var front = new Uint8ClampedArray(W * H * 4);
    var side = new Uint8ClampedArray(H * 4);
    var top = new Uint8ClampedArray(W * 4);
    var bottom = new Uint8ClampedArray(W * 4);

    var p = hexToRgba(primHex);
    var a = hexToRgba(accHex);
    var pDark = shiftColor(p, -26);
    var pDeep = shiftColor(p, -44);
    var pLite = shiftColor(p, 16);
    var aDark = shiftColor(a, -48);
    var aLite = shiftColor(a, 42);
    var lining = shiftColor(p, -34);

    var put = function (x, y, col, em) {
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      var i = (y * W + x) * 4;
      back[i] = clampByte(col[0]);
      back[i + 1] = clampByte(col[1]);
      back[i + 2] = clampByte(col[2]);
      back[i + 3] = 255;
      backEm[y * W + x] = em || 0;
    };
    var rect = function (x, y, w, h, col, em) {
      for (var ry = y; ry < y + h; ry++) {
        for (var rx = x; rx < x + w; rx++) put(rx, ry, col, em);
      }
    };

    // Base woven cloth + subtle pixel shading + inner lining
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var weave = (((x * 3 + y * 5) & 3) === 0 ? -7 : (((x + y) & 1) === 0 ? 5 : 0));
        var edgeDim = (x === 0 || x === W - 1) ? -10 : 0;
        var baseCol = shiftColor(p, weave + edgeDim);
        put(x, y, baseCol, 0);

        var li = (y * W + x) * 4;
        var linCol = shiftColor(lining, ((x + y) & 1) ? -6 : 4);
        front[li] = linCol[0];
        front[li + 1] = linCol[1];
        front[li + 2] = linCol[2];
        front[li + 3] = 255;
      }
    }

    // Shoulder clasp (row 0) & bottom hem (row 15)
    rect(0, 0, W, 1, a, 0.2);
    put(0, 0, aDark, 0.1);
    put(W - 1, 0, aDark, 0.1);
    rect(0, H - 1, W, 1, aDark, 0.12);
    rect(1, H - 1, W - 2, 1, a, 0.18);

    if (pat === 'heraldic') {
      // Royal Crimson: gold royal side borders + 3-prong monarch crown + ruby center
      rect(0, 1, 1, H - 2, a, 0.18);
      rect(W - 1, 1, 1, H - 2, a, 0.18);
      rect(1, 1, 1, H - 2, pDark, 0);
      rect(W - 2, 1, 1, H - 2, pDark, 0);
      rect(2, 1, W - 4, 1, pDark, 0);
      rect(2, H - 2, W - 4, 1, pDark, 0);
      // 3-prong crown emblem
      put(2, 5, aLite, 0.35);
      put(4, 4, aLite, 0.45); put(5, 4, aLite, 0.45);
      put(7, 5, aLite, 0.35);
      rect(2, 6, 1, 3, a, 0.3);
      rect(4, 5, 2, 4, a, 0.35);
      rect(7, 6, 1, 3, a, 0.3);
      rect(2, 8, 6, 2, a, 0.3);
      rect(3, 9, 4, 1, aDark, 0.2);
      put(4, 8, [239, 68, 68, 255], 0.55);
      put(5, 8, [239, 68, 68, 255], 0.55);
      // Heraldic diamond below crown
      put(4, 11, a, 0.25); put(5, 11, a, 0.25);
      put(3, 12, a, 0.2); put(6, 12, a, 0.2);
      put(4, 12, aLite, 0.35); put(5, 12, aLite, 0.35);
      put(4, 13, a, 0.25); put(5, 13, a, 0.25);
    } else if (pat === 'starfield') {
      // Starlight Galaxy: cosmic indigo gradient + nebula wisps + radiant 4-point star
      var starWhite = [255, 252, 232, 255];
      var nebula = [88, 28, 135, 255];
      for (var sy = 1; sy < H - 1; sy++) {
        for (var sx = 0; sx < W; sx++) {
          var grad = Math.round(((sy - 8) / 8) * -12);
          var nWave = ((sx * 7 + sy * 11) % 13 === 0) ? nebula : shiftColor(p, grad + (((sx + sy) & 1) ? 4 : -4));
          put(sx, sy, nWave, 0);
        }
      }
      rect(0, 0, W, 1, a, 0.35);
      rect(0, H - 1, W, 1, a, 0.28);
      // Central 4-point star
      rect(4, 4, 2, 7, a, 0.75);
      rect(2, 6, 6, 3, a, 0.75);
      rect(3, 7, 4, 1, aLite, 0.9);
      rect(4, 6, 2, 3, starWhite, 0.98);
      // Scattered constellations
      put(1, 2, starWhite, 0.9);
      put(8, 3, aLite, 0.8);
      put(1, 10, aLite, 0.75);
      put(8, 11, starWhite, 0.9);
      put(2, 13, starWhite, 0.85);
      put(7, 13, a, 0.75);
    } else if (pat === 'dragon_scales') {
      // Ender Dragon: obsidian scale plates + glowing violet eyes + jagged wing chevrons
      var scaleA = [28, 25, 36, 255];
      var scaleB = [17, 15, 23, 255];
      var scaleEdge = [44, 34, 58, 255];
      var voidEdge = [88, 28, 135, 255];
      var eyeWhite = [253, 244, 255, 255];
      for (var dy = 1; dy < H - 1; dy++) {
        for (var dx = 0; dx < W; dx++) {
          var isScaleRim = ((dy % 3 === 0) && ((dx + (dy / 3 | 0)) % 2 === 0));
          var colD = isScaleRim ? scaleEdge : (((dx + dy) & 1) ? scaleA : scaleB);
          put(dx, dy, colD, 0);
        }
      }
      // Side void piping & clasp
      rect(0, 1, 1, H - 2, voidEdge, 0.22);
      rect(W - 1, 1, 1, H - 2, voidEdge, 0.22);
      rect(0, 0, W, 1, a, 0.5);
      put(0, 0, voidEdge, 0.25); put(W - 1, 0, voidEdge, 0.25);
      rect(0, H - 1, W, 1, voidEdge, 0.3);
      rect(2, H - 1, 6, 1, a, 0.55);
      // Ender Dragon glowing eyes (crisp symmetric slit eyes with bright pupils)
      rect(1, 4, 3, 2, a, 0.88);
      rect(6, 4, 3, 2, a, 0.88);
      put(2, 4, eyeWhite, 1.0);
      put(7, 4, eyeWhite, 1.0);
      put(2, 5, aLite, 0.92);
      put(7, 5, aLite, 0.92);
      // Dark nose bridge & brow shadow
      rect(4, 3, 2, 4, [10, 9, 14, 255], 0);
      // Draconic wing chevrons & lower void energy sigil
      rect(2, 8, 6, 1, a, 0.65);
      rect(1, 9, 2, 1, a, 0.6);
      rect(7, 9, 2, 1, a, 0.6);
      rect(3, 10, 4, 1, aLite, 0.72);
      rect(2, 11, 2, 1, a, 0.58);
      rect(6, 11, 2, 1, a, 0.58);
      rect(4, 12, 2, 2, a, 0.78);
      put(4, 12, eyeWhite, 0.95);
      put(5, 12, eyeWhite, 0.95);
    } else if (pat === 'creeper_grid') {
      // Creeper Emerald: classic Minecon mottled green camo + iconic dark Creeper face
      var crFace = [10, 28, 14, 255];
      var crDeep = [6, 18, 8, 255];
      for (var cy = 1; cy < H - 1; cy++) {
        for (var cx = 0; cx < W; cx++) {
          var h = ((cx * 17 + cy * 31 + cx * cy * 7) & 15);
          var delta = h < 4 ? -22 : (h < 8 ? -8 : (h < 12 ? 12 : 28));
          put(cx, cy, shiftColor(p, delta), 0);
        }
      }
      rect(0, 0, W, 1, a, 0.25);
      rect(0, H - 1, W, 1, a, 0.2);
      // Classic Creeper face pixels
      rect(2, 4, 2, 2, crFace, 0);
      rect(6, 4, 2, 2, crFace, 0);
      put(2, 4, crDeep, 0); put(7, 4, crDeep, 0);
      rect(4, 6, 2, 2, crFace, 0);
      rect(3, 7, 4, 2, crFace, 0);
      rect(3, 9, 1, 2, crFace, 0);
      rect(6, 9, 1, 2, crFace, 0);
      rect(4, 8, 2, 1, crDeep, 0);
    } else if (pat === 'flame_gradient') {
      // Sunset Flame: crimson-to-gold gradient + solar emblem + leaping yellow flames
      var topFire = [154, 27, 12, 255];
      var midFire = [234, 88, 12, 255];
      var hiFire = [245, 158, 11, 255];
      var hotCore = [254, 249, 195, 255];
      for (var fy = 1; fy < H - 1; fy++) {
        var rowCol = fy < 5 ? topFire : (fy < 9 ? midFire : (fy < 12 ? hiFire : a));
        var rowEm = fy < 9 ? 0.1 : (fy < 12 ? 0.35 : 0.6);
        for (var fx = 0; fx < W; fx++) {
          put(fx, fy, shiftColor(rowCol, ((fx + fy) & 1) ? 8 : -8), rowEm);
        }
      }
      // Radiant sun crest
      rect(3, 3, 4, 4, a, 0.75);
      rect(4, 4, 2, 2, hotCore, 0.95);
      put(4, 2, a, 0.65); put(5, 2, a, 0.65);
      put(2, 4, a, 0.65); put(7, 4, a, 0.65);
      // Flame tongues rising from hem
      rect(1, 10, 2, 5, a, 0.72);
      rect(4, 9, 2, 6, hotCore, 0.92);
      rect(7, 10, 2, 5, a, 0.72);
      rect(2, 12, 6, 3, a, 0.8);
      rect(3, 13, 4, 2, hotCore, 0.92);
      rect(0, 0, W, 1, a, 0.4);
      rect(0, H - 1, W, 1, hotCore, 0.85);
    } else if (pat === 'sculk_veins') {
      // Deep Dark Sculk: dark abyssal sculk + glowing Warden cyan ribs + soul core
      var scDeep = [5, 26, 40, 255];
      var scSpeck = [14, 116, 144, 255];
      var scGlow = [165, 243, 252, 255];
      for (var wy = 1; wy < H - 1; wy++) {
        for (var wx = 0; wx < W; wx++) {
          var spk = ((wx * 13 + wy * 19) % 11 === 0) ? scSpeck : (((wx + wy) & 1) ? p : scDeep);
          put(wx, wy, spk, spk === scSpeck ? 0.35 : 0);
        }
      }
      rect(0, 0, W, 1, a, 0.55);
      rect(0, H - 1, W, 1, a, 0.5);
      // Glowing rib tendrils
      rect(1, 3, 2, 1, a, 0.78); rect(7, 3, 2, 1, a, 0.78);
      rect(1, 5, 1, 2, a, 0.75); rect(8, 5, 1, 2, a, 0.75);
      rect(1, 10, 2, 1, a, 0.78); rect(7, 10, 2, 1, a, 0.78);
      rect(2, 12, 2, 1, a, 0.72); rect(6, 12, 2, 1, a, 0.72);
      // Central Warden soul core
      rect(3, 5, 4, 5, a, 0.88);
      rect(4, 6, 2, 3, scDeep, 0);
      put(4, 5, scGlow, 1.0); put(5, 5, scGlow, 1.0);
      put(4, 9, scGlow, 1.0); put(5, 9, scGlow, 1.0);
    } else {
      // Generic / Founder cape: clean bordered emblem
      rect(0, 1, 1, H - 2, a, 0.18);
      rect(W - 1, 1, 1, H - 2, a, 0.18);
      rect(3, 5, 4, 4, a, 0.45);
      rect(4, 6, 2, 2, aLite, 0.65);
    }

    // Build edge strips directly from outer pixels of the back face for seamless thickness
    for (var ey = 0; ey < H; ey++) {
      var bi = (ey * W) * 4;
      var si = ey * 4;
      side[si] = clampByte(back[bi] * 0.85);
      side[si + 1] = clampByte(back[bi + 1] * 0.85);
      side[si + 2] = clampByte(back[bi + 2] * 0.85);
      side[si + 3] = 255;
    }
    for (var ex = 0; ex < W; ex++) {
      var ti = ex * 4;
      top[ti] = back[ti]; top[ti + 1] = back[ti + 1]; top[ti + 2] = back[ti + 2]; top[ti + 3] = 255;
      var bbi = ((H - 1) * W + ex) * 4;
      bottom[ti] = back[bbi]; bottom[ti + 1] = back[bbi + 1]; bottom[ti + 2] = back[bbi + 2]; bottom[ti + 3] = 255;
    }

    var tex = { w: W, h: H, back: back, backEm: backEm, front: front, side: side, top: top, bottom: bottom };
    CAPE_TEX_CACHE[cacheKey] = tex;
    return tex;
  }

  function buildCapeVoxelBoxes(capeSpec, animTime, animMode, emotePose) {
    if (!capeSpec) return [];
    var t = Number(animTime) || 0;
    var basePitch = (animMode === 'walk') ? 0.44 : ((emotePose && emotePose.sitSeat) ? 0.30 : 0.18);
    var swayAmp = (animMode === 'walk') ? 0.07 : 0.04;
    var swayFreq = (animMode === 'walk') ? 5.2 : 2.4;
    var capePitch = basePitch + Math.sin(t * swayFreq) * swayAmp;
    var tex = buildCapeTexture(capeSpec);
    // Two seamlessly joined vertical panels (upper 10px aligns with torso center, lower 6px clears legs)
    // so Painter's depth sorting stays exact at every yaw and pitch angle without floating motif overlap.
    var capeW = 9.6;
    var capeD = 0.9;
    var pxH = 0.975;
    var upperH = 10 * pxH;
    var lowerH = 6 * pxH;
    return [
      {
        lx: 0, lyDown: upperH * 0.5, lzBack: capeD * 0.5,
        w: capeW, h: upperH, d: capeD,
        capeTex: tex, rowStart: 0, rowCount: 10,
        omitBottom: true, seamBottom: true,
        attach: 'cape', capePitch: capePitch
      },
      {
        lx: 0, lyDown: upperH + lowerH * 0.5, lzBack: capeD * 0.5,
        w: capeW, h: lowerH, d: capeD,
        capeTex: tex, rowStart: 10, rowCount: 6,
        omitTop: true, seamBottom: false,
        attach: 'cape', capePitch: capePitch
      }
    ];
  }

  function projectPreview(yaw, pitch, animTime, opts) {
    opts = opts || {};
    var width = opts.width || 240;
    var height = opts.height || 300;
    var zoom = opts.zoom || 1;
    var showOverlay = opts.showOverlay !== false;
    var animMode = opts.animMode || 'idle';
    var t = Number(animTime) || 0;
    var emotePose = opts.emote ? computeEmotePose(opts.emote, t) : null;
    var walkAmp = emotePose ? 0 : (animMode === 'walk' ? 0.62 : 0.05);
    var walkFreq = animMode === 'walk' ? 5.2 : 1.8;
    var limbAngle = Math.sin(t * walkFreq) * walkAmp;
    var headBobY = emotePose ? emotePose.bodyY : (animMode === 'walk' ? Math.abs(Math.cos(t * walkFreq)) * 0.45 : Math.sin(t * 1.6) * 0.25);
    var headYawOff = emotePose ? emotePose.headRy : (animMode === 'idle' ? Math.sin(t * 0.9) * 0.08 : 0);

    var cy = Math.cos(yaw || 0), sy = Math.sin(yaw || 0);
    var cp = Math.cos(pitch || 0), sp = Math.sin(pitch || 0);
    var camDist = 66;
    var focal = Math.min(width, height) * 1.55 * zoom;
    var light = [0.32, 0.74, 0.59]; // normalized key light
    var outFaces = [];

    var bRx = emotePose ? emotePose.bodyRx : 0;
    var bRz = emotePose ? emotePose.bodyRz : 0;
    var cbRx = Math.cos(bRx), sbRx = Math.sin(bRx);
    var cbRz = Math.cos(bRz), sbRz = Math.sin(bRz);

    function toCamera(wx, wy, wz) {
      // Optional whole-body emote rotation around torso center (0, 2, 0)
      var tx = wx, ty = wy - 2, tz = wz;
      if (bRz) {
        var rzx = tx * cbRz - ty * sbRz;
        var rzy = tx * sbRz + ty * cbRz;
        tx = rzx; ty = rzy;
      }
      if (bRx) {
        var rxy = ty * cbRx - tz * sbRx;
        var rxz = ty * sbRx + tz * cbRx;
        ty = rxy; tz = rxz;
      }
      wy = ty + 2 + headBobY;
      wx = tx; wz = tz;
      var ox = wx * cy + wz * sy;
      var oz = -wx * sy + wz * cy;
      var oy = wy * cp - oz * sp;
      var vz = wy * sp + oz * cp;
      var scale = focal / (camDist - vz);
      return { x: width * 0.5 + ox * scale, y: height * 0.52 - oy * scale, z: vz };
    }

    function projectSolidBox(cx, cyPos, cz, w, h, d, colorRgba, emissive, rx, ry, rz, pivotX, pivotY, pivotZ, fixedWorld) {
      var hx = w * 0.5, hh = h * 0.5, hd = d * 0.5;
      var crx = Math.cos(rx || 0), srx = Math.sin(rx || 0);
      var cry = Math.cos(ry || 0), sry = Math.sin(ry || 0);
      var crz = Math.cos(rz || 0), srz = Math.sin(rz || 0);
      for (var fi = 0; fi < FACE_ORDER.length; fi++) {
        var faceName = FACE_ORDER[fi];
        var corners = BOX_FACE_CORNERS[faceName];
        var pts = [];
        var depthSum = 0;
        for (var ci = 0; ci < 4; ci++) {
          var lx = cx + corners[ci][0] * hx;
          var ly = cyPos + corners[ci][1] * hh;
          var lz = cz + corners[ci][2] * hd;
          // Z -> X -> Y local rotation around joint
          var x0 = lx * crz - ly * srz;
          var y0 = lx * srz + ly * crz;
          var y1 = y0 * crx - lz * srx;
          var z1 = y0 * srx + lz * crx;
          var x2 = x0 * cry + z1 * sry;
          var z2 = -x0 * sry + z1 * cry;
          var wx = (pivotX || 0) + x2;
          var wy = (pivotY || 0) + y1;
          var wz = (pivotZ || 0) + z2;
          var pt;
          if (fixedWorld) {
            var ox = wx * cy + wz * sy;
            var oz = -wx * sy + wz * cy;
            var oy = wy * cp - oz * sp;
            var vz = wy * sp + oz * cp;
            var sc = focal / (camDist - vz);
            pt = { x: width * 0.5 + ox * sc, y: height * 0.52 - oy * sc, z: vz };
          } else {
            pt = toCamera(wx, wy, wz);
          }
          pts.push(pt);
          depthSum += pt.z;
        }
        var cross = (pts[1].x - pts[0].x) * (pts[3].y - pts[0].y) - (pts[1].y - pts[0].y) * (pts[3].x - pts[0].x);
        if (cross <= 0) continue;
        var n = FACE_NORMALS[faceName];
        var nx0 = n[0] * crz - n[1] * srz;
        var ny0 = n[0] * srz + n[1] * crz;
        var ny1 = ny0 * crx - n[2] * srx;
        var nz1 = ny0 * srx + n[2] * crx;
        var nx2 = nx0 * cry + nz1 * sry;
        var nz2 = -nx0 * sry + nz1 * cry;
        var nox = nx2 * cy + nz2 * sy;
        var noz = -nx2 * sy + nz2 * cy;
        var noy = ny1 * cp - noz * sp;
        var nvz = ny1 * sp + noz * cp;
        var ndl = Math.max(0, nox * light[0] + noy * light[1] + nvz * light[2]);
        var shade = Math.min(1.18, 0.62 + ndl * 0.42 + (emissive || 0) * 0.35);
        outFaces.push({
          part: 'cosmetic',
          face: faceName,
          isOverlay: true,
          solidColor: colorRgba,
          quad: pts,
          depth: depthSum * 0.25 + 0.12,
          shade: shade
        });
      }
    }

    // Optional grass block seat for Sit emote
    if (emotePose && emotePose.sitSeat) {
      projectSolidBox(0, -11.6, 0, 12, 6.4, 12, [125, 89, 60, 255], 0, 0, 0, 0, 0, 0, 0, true);
      projectSolidBox(0, -7.8, 0, 12.1, 1.6, 12.1, [93, 160, 56, 255], 0, 0, 0, 0, 0, 0, 0, true);
    }

    var isSlim = (opts.armModel || storeState.armModel) === 'slim';
    for (var bi = 0; bi < PREVIEW_BOXES.length; bi++) {
      var b = PREVIEW_BOXES[bi];
      if (b.overlay && !showOverlay) continue;
      var rx = b.swing ? limbAngle * b.swing : 0;
      var rz = 0;
      var hy = b.isHead ? headYawOff : 0;
      if (emotePose) {
        if (b.limb === 'rightArm') { rx = emotePose.rArmRx; rz = emotePose.rArmRz; }
        else if (b.limb === 'leftArm') { rx = emotePose.lArmRx; rz = emotePose.lArmRz; }
        else if (b.limb === 'rightLeg') { rx = emotePose.rLegRx; }
        else if (b.limb === 'leftLeg') { rx = emotePose.lLegRx; }
        else if (b.limb === 'head') { rx = emotePose.headRx; hy = emotePose.headRy; }
      }
      var crx = Math.cos(rx), srx = Math.sin(rx);
      var crz = Math.cos(rz), srz = Math.sin(rz);
      var chy = Math.cos(hy), shy = Math.sin(hy);
      var bw = (b.isArm && isSlim) ? (b.w - 1) : b.w;
      var bpx = (b.isArm && isSlim) ? (b.armSide * 5.5) : b.px;
      var hx = bw * 0.5, hh = b.h * 0.5, hd = b.d * 0.5;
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
          // Limb Z abduction then X swing around joint
          var x0 = lx * crz - ly * srz;
          var y0 = lx * srz + ly * crz;
          var y1 = y0 * crx - lz * srx;
          var z1 = y0 * srx + lz * crx;
          // Head subtle Y sway
          var x2 = x0 * chy + z1 * shy;
          var z2 = -x0 * shy + z1 * chy;
          var pt = toCamera(bpx + x2, b.py + y1, b.pz + z2);
          pts.push(pt);
          depthSum += pt.z;
        }

        // 2D signed screen area backface cull (> 0 means front-facing)
        var cross = (pts[1].x - pts[0].x) * (pts[3].y - pts[0].y) - (pts[1].y - pts[0].y) * (pts[3].x - pts[0].x);
        if (cross <= 0) continue;

        // Rotate face normal for directional voxel shading
        var n = FACE_NORMALS[faceName];
        var nx0 = n[0] * crz - n[1] * srz;
        var ny0 = n[0] * srz + n[1] * crz;
        var ny1 = ny0 * crx - n[2] * srx;
        var nz1 = ny0 * srx + n[2] * crx;
        var nx2 = nx0 * chy + nz1 * shy;
        var nz2 = -nx0 * shy + nz1 * chy;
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

    // Optional 3D Cosmetics (Cape & Hat) attached to character
    var cos = opts.cosmetics || null;
    if (cos) {
      var capeSpec = resolveCosmeticSpec(cos.cape);
      if (capeSpec) {
        var cPanels = buildCapeVoxelBoxes(capeSpec, t, animMode, emotePose);
        for (var cbi = 0; cbi < cPanels.length; cbi++) {
          var cb = cPanels[cbi];
          var cTex = cb.capeTex;
          var chx = cb.w * 0.5, chh = cb.h * 0.5, chd = cb.d * 0.5;
          var ccx = cb.lx, ccy = -cb.lyDown, ccz = -cb.lzBack;
          // Positive X rotation tilts -Y (downward cape) toward -Z (backward away from torso)
          var cRx = cb.capePitch || 0;
          var cCrx = Math.cos(cRx), cSrx = Math.sin(cRx);
          var cPivY = 7.35, cPivZ = -2.55;
          for (var cfi = 0; cfi < FACE_ORDER.length; cfi++) {
            var cFaceName = FACE_ORDER[cfi];
            if (cb.omitTop && cFaceName === 'top') continue;
            if (cb.omitBottom && cFaceName === 'bottom') continue;
            var cCorners = BOX_FACE_CORNERS[cFaceName];
            var cPts = [];
            var cDepthSum = 0;
            for (var cci = 0; cci < 4; cci++) {
              var clx = ccx + cCorners[cci][0] * chx;
              var cly = ccy + cCorners[cci][1] * chh;
              var clz = ccz + cCorners[cci][2] * chd;
              var cy1 = cly * cCrx - clz * cSrx;
              var cz1 = cly * cSrx + clz * cCrx;
              var cPt = toCamera(clx, cPivY + cy1, cPivZ + cz1);
              cPts.push(cPt);
              cDepthSum += cPt.z;
            }
            var cCross = (cPts[1].x - cPts[0].x) * (cPts[3].y - cPts[0].y) - (cPts[1].y - cPts[0].y) * (cPts[3].x - cPts[0].x);
            if (cCross <= 0) continue;
            var cn = FACE_NORMALS[cFaceName];
            var cny1 = cn[1] * cCrx - cn[2] * cSrx;
            var cnz1 = cn[1] * cSrx + cn[2] * cCrx;
            var cnox = cn[0] * cy + cnz1 * sy;
            var cnoz = -cn[0] * sy + cnz1 * cy;
            var cnoy = cny1 * cp - cnoz * sp;
            var cnvz = cny1 * sp + cnoz * cp;
            var cndl = Math.max(0, cnox * light[0] + cnoy * light[1] + cnvz * light[2]);
            var cShade = 0.62 + cndl * 0.42;

            var cTexBuf, cTexStride, cTexUv, cTexEm = null;
            if (cFaceName === 'back') {
              cTexBuf = cTex.back; cTexStride = cTex.w; cTexEm = cTex.backEm;
              cTexUv = { x: 0, y: cb.rowStart, w: cTex.w, h: cb.rowCount };
            } else if (cFaceName === 'front') {
              cTexBuf = cTex.front; cTexStride = cTex.w;
              cTexUv = { x: 0, y: cb.rowStart, w: cTex.w, h: cb.rowCount };
            } else if (cFaceName === 'left' || cFaceName === 'right') {
              cTexBuf = cTex.side; cTexStride = 1;
              cTexUv = { x: 0, y: cb.rowStart, w: 1, h: cb.rowCount };
            } else if (cFaceName === 'top') {
              cTexBuf = cTex.top; cTexStride = cTex.w;
              cTexUv = { x: 0, y: 0, w: cTex.w, h: 1 };
            } else {
              cTexBuf = cTex.bottom; cTexStride = cTex.w;
              cTexUv = { x: 0, y: 0, w: cTex.w, h: 1 };
            }

            outFaces.push({
              part: 'cape',
              face: cFaceName,
              isOverlay: false,
              texBuf: cTexBuf,
              texStride: cTexStride,
              texEm: cTexEm,
              uv: cTexUv,
              seamBottom: !!(cb.seamBottom && cFaceName !== 'top' && cFaceName !== 'bottom'),
              quad: cPts,
              depth: cDepthSum * 0.25,
              shade: cShade
            });
          }
        }
      }
      var hatSpec = resolveCosmeticSpec(cos.hat);
      if (hatSpec) {
        var hBoxes = buildHatVoxelBoxes(hatSpec, 0);
        var hRx = emotePose ? emotePose.headRx : 0;
        for (var hbi = 0; hbi < hBoxes.length; hbi++) {
          var hb = hBoxes[hbi];
          projectSolidBox(hb.x, hb.y, hb.z, hb.w, hb.h, hb.d, hb.color, hb.emissive, hRx, headYawOff, 0, 0, 8, 0, false);
        }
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

  function drawPreviewTrailParticles(ctx, width, height, trailSpec, animTime) {
    if (!trailSpec || !ctx) return;
    var cols = (Array.isArray(trailSpec.colors) && trailSpec.colors.length) ? trailSpec.colors : ['#fde047', '#f59e0b', '#ffffff'];
    var style = trailSpec.style || 'sparkle';
    var t = Number(animTime) || 0;
    var px = Math.max(2, Math.round(Math.min(width, height) / 68));
    for (var i = 0; i < 9; i++) {
      var phase = ((t * 0.55 + i * 0.111) % 1.0);
      var angle = i * 2.399 + t * 0.7;
      var rad = width * (0.24 + (i % 3) * 0.08);
      var x = Math.round(width * 0.5 + Math.cos(angle) * rad);
      var y = Math.round(height * (0.82 - phase * 0.64));
      var col = cols[i % cols.length];
      ctx.fillStyle = col;
      if (style === 'music_note') {
        ctx.fillRect(x, y, px * 2, px * 2);
        ctx.fillRect(x + px * 2, y - px * 3, px, px * 4);
        ctx.fillRect(x + px * 2, y - px * 3, px * 2, px);
      } else if (style === 'sparkle' || style === 'snowflake') {
        ctx.fillRect(x, y - px * 2, px, px * 5);
        ctx.fillRect(x - px * 2, y, px * 5, px);
        if (style === 'snowflake') {
          ctx.fillRect(x - px, y - px, px, px);
          ctx.fillRect(x + px, y + px, px, px);
        }
      } else if (style === 'ember') {
        ctx.fillRect(x, y, px * 2, px * 3);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(x, y + px, px, px);
      } else if (style === 'petal') {
        ctx.fillRect(x, y, px * 2, px);
        ctx.fillRect(x + px, y + px, px * 2, px);
      } else {
        ctx.fillRect(x, y - px, px, px * 3);
        ctx.fillRect(x - px, y, px * 3, px);
      }
    }
  }

  function getShopSkinPixels(idOrShopId) {
    if (typeof idOrShopId !== 'string' || !idOrShopId) return null;
    var key = idOrShopId.indexOf('skin_') === 0 ? idOrShopId.slice(5) : idOrShopId;
    return getPresetPixels(key);
  }

  function render3DPreview(canvas, pixels, opts) {
    opts = opts || {};
    var width = (canvas && canvas.width) || opts.width || 240;
    var height = (canvas && canvas.height) || opts.height || 300;
    var animTime = opts.animTime !== undefined ? opts.animTime : (opts.walkPhase || 0);
    var proj = projectPreview(
      opts.yaw !== undefined ? opts.yaw : 0.45,
      opts.pitch !== undefined ? opts.pitch : 0.18,
      animTime,
      {
        width: width,
        height: height,
        zoom: opts.zoom || 1,
        showOverlay: opts.showOverlay !== false,
        animMode: opts.animMode || 'idle',
        armModel: opts.armModel,
        cosmetics: opts.cosmetics,
        emote: opts.emote
      }
    );
    var ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    if (!ctx) return proj;
    if ('imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = false;
    var buf = pixels || getActivePixels();

    ctx.clearRect(0, 0, width, height);
    if (opts.background !== 'transparent') {
      ctx.fillStyle = '#181818';
      ctx.fillRect(0, 0, width, height);
      // Subtle recessed pixel stone backdrop tiles
      var tile = 16;
      for (var tyBg = 0; tyBg < height; tyBg += tile) {
        for (var txBg = 0; txBg < width; txBg += tile) {
          ctx.fillStyle = (((txBg / tile) + (tyBg / tile)) & 1) ? '#1c1c22' : '#16161b';
          ctx.fillRect(txBg, tyBg, tile, tile);
        }
      }
      // Ground shadow box
      ctx.fillStyle = 'rgba(0,0,0,0.52)';
      ctx.fillRect(Math.round(width * 0.24), Math.round(height * 0.84), Math.round(width * 0.52), Math.round(height * 0.06));
    }

    var pad = 0.03;
    for (var fi = 0; fi < proj.faces.length; fi++) {
      var f = proj.faces[fi];
      var q = f.quad;
      var sh = f.shade;
      if (f.solidColor) {
        var sc = f.solidColor;
        var sr = clampByte(Math.round(sc[0] * sh));
        var sg = clampByte(Math.round(sc[1] * sh));
        var sb = clampByte(Math.round(sc[2] * sh));
        var sa = sc.length > 3 ? sc[3] : 255;
        ctx.fillStyle = sa >= 250 ? ('rgb(' + sr + ',' + sg + ',' + sb + ')') : ('rgba(' + sr + ',' + sg + ',' + sb + ',' + (sa / 255).toFixed(2) + ')');
        ctx.beginPath();
        ctx.moveTo(q[0].x, q[0].y);
        ctx.lineTo(q[1].x, q[1].y);
        ctx.lineTo(q[2].x, q[2].y);
        ctx.lineTo(q[3].x, q[3].y);
        ctx.closePath();
        ctx.fill();
        continue;
      }
      var uv = f.uv;
      var srcBuf = f.texBuf || buf;
      var srcStride = f.texStride || SKIN_SIZE;
      var srcEm = f.texEm || null;
      for (var ty = 0; ty < uv.h; ty++) {
        var v0 = Math.max(0, ty / uv.h - pad / uv.h);
        var v1 = (f.seamBottom && ty === uv.h - 1) ? (1 + 0.015) : Math.min(1, (ty + 1) / uv.h + pad / uv.h);
        for (var tx = 0; tx < uv.w; tx++) {
          var pxIdx = (uv.y + ty) * srcStride + (uv.x + tx);
          var pi = pxIdx * 4;
          var a = srcBuf[pi + 3];
          if (a < 16) continue;
          var pxSh = srcEm ? Math.min(1.24, sh + (srcEm[pxIdx] || 0) * 0.48) : sh;
          var r = clampByte(Math.round(srcBuf[pi] * pxSh));
          var g = clampByte(Math.round(srcBuf[pi + 1] * pxSh));
          var bl = clampByte(Math.round(srcBuf[pi + 2] * pxSh));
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

    if (opts.cosmetics && opts.cosmetics.trail) {
      var trailSpec = resolveCosmeticSpec(opts.cosmetics.trail);
      if (trailSpec) drawPreviewTrailParticles(ctx, width, height, trailSpec, animTime);
    }
    return proj;
  }

  function renderHeadPreviewCanvas(canvas, pixels) {
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    if ('imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = false;
    var w = canvas.width || 16;
    var h = canvas.height || 16;
    var buf = pixels || getActivePixels();
    var cell = Math.max(1, Math.floor(Math.min(w, h) / 8));
    var ox = Math.floor((w - cell * 8) * 0.5);
    var oy = Math.floor((h - cell * 8) * 0.5);
    ctx.clearRect(0, 0, w, h);
    var hf = UV_REGIONS.head.faces.front;
    var hatf = UV_REGIONS.hat.faces.front;
    for (var y = 0; y < 8; y++) {
      for (var x = 0; x < 8; x++) {
        var bp = getPixel(buf, hf.x + x, hf.y + y);
        if (bp[3] > 0) {
          ctx.fillStyle = 'rgb(' + bp[0] + ',' + bp[1] + ',' + bp[2] + ')';
          ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
        }
        var hp = getPixel(buf, hatf.x + x, hatf.y + y);
        if (hp[3] > 20) {
          ctx.fillStyle = 'rgba(' + hp[0] + ',' + hp[1] + ',' + hp[2] + ',' + (hp[3] / 255).toFixed(2) + ')';
          ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
        }
      }
    }
  }

  // ---- Wardrobe State & localStorage Persistence ----
  var listeners = [];
  var storeState = {
    activeId: 'steve',
    activeName: 'Classic Explorer',
    activeIsPreset: true,
    armModel: 'classic',
    hasUnsavedActivePixels: false,
    activePixels: null,
    customSkins: []
  };

  function normalizeArmModel(m) {
    return m === 'slim' ? 'slim' : 'classic';
  }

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
    storeState.armModel = 'classic';
    storeState.hasUnsavedActivePixels = false;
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
        var foundPreset = findAnyPresetSpec(parsed.activeId);
        if (foundPreset) {
          storeState.activeId = foundPreset.spec.id;
          storeState.activeName = foundPreset.spec.name;
          storeState.activeIsPreset = true;
          storeState.armModel = normalizeArmModel(foundPreset.spec.armModel);
          storeState.activePixels = getPresetPixels(foundPreset.spec.id);
        } else {
          var custom = storeState.customSkins.find(function (c) { return c.id === parsed.activeId; });
          if (custom) {
            storeState.activeId = custom.id;
            storeState.activeName = custom.name;
            storeState.activeIsPreset = false;
            var decCustom = importCompactJSON(custom.data);
            storeState.activePixels = decCustom.pixels;
            storeState.armModel = normalizeArmModel(custom.armModel || (decCustom.meta && decCustom.meta.armModel));
          }
        }
      }
      if (parsed.activeCustomData) {
        var decActive = importCompactJSON(parsed.activeCustomData);
        storeState.activePixels = decActive.pixels;
        storeState.activeIsPreset = false;
        storeState.hasUnsavedActivePixels = true;
        if (parsed.activeName) storeState.activeName = String(parsed.activeName);
        else if (decActive.meta && decActive.meta.name) storeState.activeName = String(decActive.meta.name);
        if (decActive.meta && decActive.meta.armModel) storeState.armModel = normalizeArmModel(decActive.meta.armModel);
      }
      if (parsed.armModel === 'slim' || parsed.armModel === 'classic') {
        storeState.armModel = parsed.armModel;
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
        activeName: storeState.activeName,
        armModel: storeState.armModel,
        custom: storeState.customSkins.slice(0, MAX_CUSTOM_SKINS)
      };
      if (storeState.hasUnsavedActivePixels && storeState.activePixels) {
        payload.activeCustomData = exportCompactJSON(storeState.activePixels, {
          id: storeState.activeId,
          name: storeState.activeName,
          armModel: storeState.armModel
        });
      }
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
      return { id: p.id, name: p.name, tag: p.tag, armModel: normalizeArmModel(p.armModel), isPreset: true, primaryColor: p.shirt, accentColor: p.accent };
    });
  }

  function getShopPresets() {
    return SHOP_SKIN_SPECS.map(function (p) {
      return { id: p.id, name: p.name, tag: p.tag, armModel: normalizeArmModel(p.armModel), isPreset: true, isShop: true, primaryColor: p.shirt, accentColor: p.accent };
    });
  }

  function listSkins() {
    var presets = getPresets();
    var customs = storeState.customSkins.map(function (c) {
      return { id: c.id, name: c.name, tag: 'Custom', armModel: normalizeArmModel(c.armModel), isPreset: false, createdAt: c.createdAt, updatedAt: c.updatedAt };
    });
    return presets.concat(customs);
  }

  function getArmModel() {
    return normalizeArmModel(storeState.armModel);
  }

  function setArmModel(model) {
    var next = normalizeArmModel(model);
    if (storeState.armModel === next) return next;
    storeState.armModel = next;
    persistStorage();
    emitSkinChange('armModel');
    return next;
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
      armModel: getArmModel(),
      pixels: getActivePixels()
    };
  }

  function getTextureData() {
    return {
      width: SKIN_SIZE,
      height: SKIN_SIZE,
      id: storeState.activeId,
      name: storeState.activeName,
      armModel: getArmModel(),
      data: getActivePixels()
    };
  }

  function applyPreset(id) {
    var found = findAnyPresetSpec(id);
    if (!found) return null;
    var spec = found.spec;
    storeState.activeId = spec.id;
    storeState.activeName = spec.name;
    storeState.activeIsPreset = true;
    storeState.hasUnsavedActivePixels = false;
    storeState.armModel = normalizeArmModel(spec.armModel);
    storeState.activePixels = getPresetPixels(spec.id);
    persistStorage();
    emitSkinChange('preset');
    return getActiveSkin();
  }

  function selectSkin(id) {
    var foundPreset = findAnyPresetSpec(id);
    if (foundPreset) return applyPreset(id);
    var custom = storeState.customSkins.find(function (c) { return c.id === id; });
    if (!custom) return null;
    storeState.activeId = custom.id;
    storeState.activeName = custom.name;
    storeState.activeIsPreset = false;
    storeState.hasUnsavedActivePixels = false;
    var dec = importCompactJSON(custom.data);
    storeState.activePixels = dec.pixels;
    storeState.armModel = normalizeArmModel(custom.armModel || (dec.meta && dec.meta.armModel));
    persistStorage();
    emitSkinChange('select');
    return getActiveSkin();
  }

  function setSkin(data) {
    if (!data) return null;
    if (typeof data === 'string') {
      if (findAnyPresetSpec(data) || storeState.customSkins.some(function (c) { return c.id === data; })) {
        return selectSkin(data);
      }
      var decoded = importCompactJSON(data);
      storeState.activePixels = decoded.pixels;
      storeState.activeId = (decoded.meta && decoded.meta.id) || 'custom_active';
      storeState.activeName = (decoded.meta && decoded.meta.name) || 'Custom Skin';
      if (decoded.meta && decoded.meta.armModel) storeState.armModel = normalizeArmModel(decoded.meta.armModel);
      storeState.activeIsPreset = false;
      storeState.hasUnsavedActivePixels = true;
    } else if (data instanceof Uint8ClampedArray || ArrayBuffer.isView(data) || Array.isArray(data)) {
      storeState.activePixels = cloneBuffer(data);
      storeState.activeIsPreset = false;
      storeState.hasUnsavedActivePixels = true;
    } else if (typeof data === 'object' && data.pixels) {
      storeState.activePixels = cloneBuffer(data.pixels);
      if (data.id) storeState.activeId = data.id;
      if (data.name) storeState.activeName = data.name;
      if (data.armModel) storeState.armModel = normalizeArmModel(data.armModel);
      storeState.activeIsPreset = !!data.isPreset;
      storeState.hasUnsavedActivePixels = !storeState.activeIsPreset;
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
    var armModel = getArmModel();
    var record = {
      id: id,
      name: cleanName,
      armModel: armModel,
      createdAt: now,
      updatedAt: now,
      data: exportCompactJSON(buf, { id: id, name: cleanName, armModel: armModel })
    };
    storeState.customSkins.unshift(record);
    if (storeState.customSkins.length > MAX_CUSTOM_SKINS) {
      storeState.customSkins.length = MAX_CUSTOM_SKINS;
    }
    storeState.activeId = id;
    storeState.activeName = cleanName;
    storeState.activeIsPreset = false;
    storeState.hasUnsavedActivePixels = false;
    storeState.activePixels = buf;
    persistStorage();
    emitSkinChange('save');
    return { id: id, name: cleanName, armModel: armModel, isPreset: false, createdAt: now, updatedAt: now, pixels: cloneBuffer(buf) };
  }

  function deleteCustomSkin(id) {
    var idx = storeState.customSkins.findIndex(function (c) { return c.id === id; });
    if (idx < 0) return false;
    storeState.customSkins.splice(idx, 1);
    if (storeState.activeId === id) {
      storeState.activeId = 'steve';
      storeState.activeName = 'Classic Explorer';
      storeState.activeIsPreset = true;
      storeState.armModel = 'classic';
      storeState.hasUnsavedActivePixels = false;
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

  function playStudioSfx(kind) {
    try {
      var audio = globalScope.MC && globalScope.MC.Audio;
      if (!audio) return;
      if (kind === 'equip' || kind === 'save') {
        if (typeof audio.playLevelUp === 'function') { audio.playLevelUp(); return; }
      }
      if (typeof audio.playUiClick === 'function') audio.playUiClick();
    } catch (_e) {}
  }

  function getShopApi() {
    return (globalScope.MC && globalScope.MC.Shop) ? globalScope.MC.Shop : null;
  }

  function getOwnedShopSkins() {
    var shop = getShopApi();
    if (!shop || typeof shop.getCatalog !== 'function' || typeof shop.isOwned !== 'function') return [];
    var items = shop.getCatalog('skin') || [];
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it && shop.isOwned(it.id)) out.push(it);
    }
    return out;
  }

  function getOwnedShopCosmetics(category) {
    var shop = getShopApi();
    if (!shop || typeof shop.getCatalog !== 'function' || typeof shop.isOwned !== 'function') return [];
    var items = shop.getCatalog(category) || [];
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it && shop.isOwned(it.id)) out.push(it);
    }
    return out;
  }

  function syncShopSkinOnStudioChange(nextSkinId) {
    var shop = getShopApi();
    if (!shop || typeof shop.getEquipped !== 'function') return;
    try {
      var catalogSkins = typeof shop.getCatalog === 'function' ? (shop.getCatalog('skin') || []) : [];
      var matched = null;
      for (var i = 0; i < catalogSkins.length; i++) {
        if (catalogSkins[i].skinId === nextSkinId) { matched = catalogSkins[i]; break; }
      }
      var eq = shop.getEquipped();
      if (matched && typeof shop.isOwned === 'function' && shop.isOwned(matched.id)) {
        if (eq.skin !== matched.id && typeof shop.equip === 'function') {
          shop.equip(matched.id);
        }
      } else if (eq && eq.skin && typeof shop.unequip === 'function') {
        shop.unequip('skin');
      }
    } catch (_e) {}
  }

  // ---- Self-Contained Modal UI (mount) ----
  var SWATCHES = ['#1a1e28', '#ffffff', '#c89b74', '#e6b898', '#6b4423', '#d94848', '#e88a38', '#f2c14e', '#4cb848', '#1fa6b8', '#3857c8', '#8f4dff', '#ff2a85', '#9ea6b2'];

  var RARITY_COLORS = {
    common: '#ffffff',
    rare: '#55ffff',
    epic: '#ff55ff',
    legendary: '#ffaa00'
  };

  var STUDIO_CSS = [
    '.ox-skin-studio{font-family:\'Minecraft\',monospace;color:#404040;background:#c6c6c6;border:2px solid #000000;box-shadow:inset 3px 3px 0 #ffffff,inset -3px -3px 0 #555555;display:flex;flex-direction:column;gap:8px;padding:10px 12px;box-sizing:border-box;max-width:1100px;width:min(1100px,96vw);max-height:calc(100vh - 24px);overflow:hidden;user-select:none}',
    '.ox-skin-studio *{border-radius:0!important;box-sizing:border-box}',
    '.ox-ss-hdr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;border-bottom:2px solid #8b8b8b;padding-bottom:7px;flex-shrink:0}',
    '.ox-ss-title{font-weight:normal;font-size:16px;color:#404040;text-shadow:none}',
    '.ox-ss-hdr-acts{display:flex;flex-wrap:wrap;gap:5px;align-items:center}',
    '.ox-ss-input{background:#000000;border:2px solid #a0a0a0;color:#ffffff;padding:4px 7px;font-family:\'Minecraft\',monospace;font-size:12px;width:148px;outline:none}',
    '.ox-ss-input:focus{border-color:#ffffff}',
    '.ox-ss-btn{background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#e0e0e0;text-shadow:2px 2px 0 #3f3f3f;padding:4px 9px;font-family:\'Minecraft\',monospace;font-size:12px;cursor:pointer}',
    '.ox-ss-btn:hover{background-color:#7b86bc;background-image:var(--mc-tex-btn-hover);color:#ffffa0;text-shadow:2px 2px 0 #3f3f28}',
    '.ox-ss-btn.active{background-color:#7b86bc;background-image:var(--mc-tex-btn-hover);border-color:#ffffff;color:#ffffa0}',
    '.ox-ss-btn.primary{color:#55ff55;text-shadow:2px 2px 0 #153f15}',
    '.ox-ss-btn.gold{color:#ffff55;text-shadow:2px 2px 0 #3f3f00}',
    '.ox-ss-btn.danger{color:#ff8080;text-shadow:2px 2px 0 #3f1515}',
    '.ox-ss-body{display:grid;grid-template-columns:256px minmax(300px,1fr) 276px;gap:8px;align-items:stretch;flex:1;min-height:0;overflow-y:auto}',
    '@media(max-width:920px){.ox-ss-body{grid-template-columns:1fr}}',
    '.ox-ss-panel{background:#a8a8a8;border:2px solid #555555;box-shadow:inset 2px 2px 0 #d8d8d8,inset -2px -2px 0 #707070;padding:8px;display:flex;flex-direction:column;gap:6px;color:#404040;min-height:0;overflow-y:auto}',
    '.ox-ss-lbl{font-size:11px;color:#303030;font-weight:normal;text-shadow:none;display:flex;align-items:center;justify-content:space-between;gap:6px}',
    '.ox-ss-grid{display:flex;flex-wrap:wrap;gap:3px}',
    '.ox-ss-presets{display:flex;flex-wrap:wrap;gap:3px;max-height:108px;overflow-y:auto;padding:4px;background:#8b8b8b;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff}',
    '.ox-ss-owned-list{display:flex;flex-direction:column;gap:4px;max-height:152px;overflow-y:auto;padding:4px;background:#787878;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff}',
    '.ox-ss-owned-row{display:flex;align-items:center;gap:6px;padding:4px 5px;background:#555555;border:2px solid #000000;box-shadow:inset 2px 2px 0 #7a7a7a,inset -2px -2px 0 #303030;color:#ffffff;text-shadow:1px 1px 0 #000000;cursor:pointer;text-align:left;width:100%;font-family:\'Minecraft\',monospace}',
    '.ox-ss-owned-row:hover{background:#6b76a8;color:#ffffa0}',
    '.ox-ss-owned-row.active{background:#1f4d1f;border-color:#55ff55;box-shadow:inset 2px 2px 0 #55aa55,inset -2px -2px 0 #102a10}',
    '.ox-ss-head-thumb{width:24px;height:24px;flex-shrink:0;background:#1a1a1a;border:2px solid #000000;image-rendering:pixelated;display:block}',
    '.ox-ss-head-thumb-sm{width:16px;height:16px;flex-shrink:0;background:#1a1a1a;border:1px solid #000000;image-rendering:pixelated;display:inline-block;vertical-align:middle}',
    '.ox-ss-chip-with-thumb{display:inline-flex;align-items:center;gap:4px}',
    '.ox-ss-owned-meta{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}',
    '.ox-ss-owned-name{font-size:11px;color:#ffffff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ox-ss-owned-sub{display:flex;align-items:center;gap:4px;font-size:10px}',
    '.ox-ss-eq-badge{background:#123d12;border:1px solid #000000;color:#55ff55;padding:0 4px;font-size:9px;text-shadow:1px 1px 0 #000000}',
    '.ox-ss-empty-box{display:flex;flex-direction:column;gap:5px;padding:6px;background:#555555;border:2px solid #000000;color:#e0e0e0;font-size:11px;text-shadow:1px 1px 0 #000000}',
    '.ox-ss-chip{font-family:\'Minecraft\',monospace;font-size:11px;padding:3px 6px;background:#8b8b8b;border:2px solid #000000;box-shadow:inset 2px 2px 0 #b4b4b4,inset -2px -2px 0 #555555;color:#ffffff;text-shadow:2px 2px 0 #3f3f3f;cursor:pointer}',
    '.ox-ss-chip:hover{background:#7b86bc;color:#ffffa0}',
    '.ox-ss-chip.active{background:#c6c6c6;box-shadow:inset 2px 2px 0 #ffffff,inset -2px -2px 0 #555555;color:#404040;text-shadow:none}',
    '.ox-ss-swatches{display:flex;flex-wrap:wrap;gap:3px;align-items:center;padding:5px;background:#8b8b8b;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff}',
    '.ox-ss-sw{width:19px;height:19px;border:2px solid #000000;cursor:pointer;padding:0}',
    '.ox-ss-sw.active{outline:2px solid #ffffff;outline-offset:1px}',
    '.ox-ss-canvas-wrap{display:flex;justify-content:center;align-items:center;background:#181818;padding:6px;border:2px solid #000000;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff}',
    '.ox-ss-2d{image-rendering:pixelated;cursor:crosshair;max-width:100%;height:auto}',
    '.ox-ss-3d{image-rendering:pixelated;cursor:grab;width:100%;height:auto;display:block;border:2px solid #000000;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff}',
    '.ox-ss-wardrobe{display:flex;flex-direction:column;gap:3px;max-height:82px;overflow-y:auto;padding:4px;background:#8b8b8b;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff}',
    '.ox-ss-wrow{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:3px 5px;background:#c6c6c6;border:2px solid #000000;color:#404040;font-size:11px}',
    '.ox-ss-wname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;cursor:pointer}',
    '.ox-ss-cos-tabs{display:flex;gap:3px}',
    '.ox-ss-cos-tab{flex:1;font-family:\'Minecraft\',monospace;font-size:10px;padding:3px 4px;background:#8b8b8b;border:2px solid #000000;color:#ffffff;text-shadow:1px 1px 0 #3f3f3f;cursor:pointer;text-align:center}',
    '.ox-ss-cos-tab.active{background:#c6c6c6;color:#404040;text-shadow:none;box-shadow:inset 2px 2px 0 #ffffff}',
    '.ox-ss-cos-list{display:flex;flex-wrap:wrap;gap:4px;max-height:110px;overflow-y:auto;padding:4px;background:#787878;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff}',
    '.ox-ss-cos-item{display:inline-flex;align-items:center;gap:4px;padding:3px 6px;background:#555555;border:2px solid #000000;color:#ffffff;font-family:\'Minecraft\',monospace;font-size:10px;text-shadow:1px 1px 0 #000000;cursor:pointer}',
    '.ox-ss-cos-item:hover{background:#6b76a8;color:#ffffa0}',
    '.ox-ss-cos-item.active{background:#1f4d1f;border-color:#55ff55;color:#aaffaa}',
    '.ox-ss-cos-dot{width:10px;height:10px;border:1px solid #000000;display:inline-block;flex-shrink:0}'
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
      cosTab: 'cape', previewEmote: null,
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

    // Header (keep [0]=style, [1]=hdr, hdr[1]=hdrActs for unit test compatibility)
    var hdr = el('div', 'ox-ss-hdr');
    hdr.appendChild(el('div', 'ox-ss-title', '3D Skin Studio & Dressing Room'));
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
    var btnMarket = null;
    if (typeof options.onOpenShop === 'function') {
      btnMarket = el('button', 'ox-ss-btn gold', 'Voxel Market');
      hdrActs.appendChild(btnMarket);
    }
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

    // Left: Purchased Skins + Starter Skins + Body Part + Custom Wardrobe
    var leftCol = el('div', 'ox-ss-panel');

    var ownedSkinsLbl = el('div', 'ox-ss-lbl', 'Purchased Skins (0)');
    leftCol.appendChild(ownedSkinsLbl);
    var ownedSkinsList = el('div', 'ox-ss-owned-list');
    leftCol.appendChild(ownedSkinsList);

    leftCol.appendChild(el('div', 'ox-ss-lbl', 'Starter Skins (12)'));
    var presetGrid = el('div', 'ox-ss-presets');
    leftCol.appendChild(presetGrid);

    leftCol.appendChild(el('div', 'ox-ss-lbl', 'Body Part'));
    var partGrid = el('div', 'ox-ss-grid');
    leftCol.appendChild(partGrid);
    leftCol.appendChild(el('div', 'ox-ss-lbl', 'Face'));
    var faceGrid = el('div', 'ox-ss-grid');
    leftCol.appendChild(faceGrid);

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
      b.onclick = function () { playStudioSfx('click'); editor.setTool(td[0]); syncButtons(); };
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
    colorInput.style.width = '24px'; colorInput.style.height = '20px'; colorInput.style.border = 'none'; colorInput.style.background = 'none';
    colorRow.appendChild(colorInput);
    var swBtns = SWATCHES.map(function (hex) {
      var sb = el('button', 'ox-ss-sw');
      sb.style.background = hex;
      sb.title = hex;
      sb.onclick = function () { playStudioSfx('click'); editor.setColor(hex); colorInput.value = hex; syncButtons(); };
      colorRow.appendChild(sb);
      return { hex: hex, el: sb };
    });
    midCol.appendChild(colorRow);

    var canvas2dWrap = el('div', 'ox-ss-canvas-wrap');
    var canvas2d = el('canvas', 'ox-ss-2d');
    canvas2d.width = 240; canvas2d.height = 240;
    canvas2dWrap.appendChild(canvas2d);
    midCol.appendChild(canvas2dWrap);

    var ioRow = el('div', 'ox-ss-grid');
    var btnExpPng = el('button', 'ox-ss-btn', 'Export PNG');
    var btnImpPng = el('button', 'ox-ss-btn', 'Import PNG');
    var fileInput = el('input');
    fileInput.type = 'file'; fileInput.accept = 'image/png'; fileInput.style.display = 'none';
    ioRow.appendChild(btnExpPng); ioRow.appendChild(btnImpPng); ioRow.appendChild(fileInput);
    midCol.appendChild(ioRow);

    // Right: 3D Preview + Equipped Cosmetics Dressing Room
    var rightCol = el('div', 'ox-ss-panel');
    rightCol.appendChild(el('div', 'ox-ss-lbl', '3D Preview (Drag to Orbit)'));
    var canvas3d = el('canvas', 'ox-ss-3d');
    canvas3d.width = 240; canvas3d.height = 236;
    rightCol.appendChild(canvas3d);
    var pActs = el('div', 'ox-ss-grid');
    var btnAnim = el('button', 'ox-ss-btn', 'Idle');
    var btnOverlay = el('button', 'ox-ss-btn active', 'Overlay');
    var btnArmModel = el('button', 'ox-ss-btn', getArmModel() === 'slim' ? 'Slim 3px' : 'Classic 4px');
    var btnZoomIn = el('button', 'ox-ss-btn', '+');
    var btnZoomOut = el('button', 'ox-ss-btn', '-');
    var btnResetView = el('button', 'ox-ss-btn', 'Reset');
    [btnAnim, btnOverlay, btnArmModel, btnZoomIn, btnZoomOut, btnResetView].forEach(function (b) { pActs.appendChild(b); });
    rightCol.appendChild(pActs);

    // Equipped Cosmetics Wardrobe strip
    rightCol.appendChild(el('div', 'ox-ss-lbl', 'Equipped Cosmetics'));
    var cosTabsRow = el('div', 'ox-ss-cos-tabs');
    rightCol.appendChild(cosTabsRow);
    var cosListEl = el('div', 'ox-ss-cos-list');
    rightCol.appendChild(cosListEl);

    body.appendChild(leftCol);
    body.appendChild(midCol);
    body.appendChild(rightCol);
    root.appendChild(body);
    containerEl.appendChild(root);

    var OVERLAY_BASE_PART = {
      hat: 'head',
      jacket: 'body',
      rightSleeve: 'rightArm',
      leftSleeve: 'leftArm',
      rightPants: 'rightLeg',
      leftPants: 'leftLeg'
    };

    function draw2D() {
      var ctx = canvas2d.getContext && canvas2d.getContext('2d');
      if (!ctx) return;
      if ('imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = false;
      var rect = UV_REGIONS[ui.part].faces[ui.face];
      var basePart = OVERLAY_BASE_PART[ui.part];
      var baseRect = basePart ? UV_REGIONS[basePart].faces[ui.face] : null;
      var cell = Math.floor(Math.min(canvas2d.width / rect.w, canvas2d.height / rect.h));
      var ox = Math.floor((canvas2d.width - rect.w * cell) * 0.5);
      var oy = Math.floor((canvas2d.height - rect.h * cell) * 0.5);
      var buf = editor.getPixels();
      ctx.clearRect(0, 0, canvas2d.width, canvas2d.height);
      for (var y = 0; y < rect.h; y++) {
        for (var x = 0; x < rect.w; x++) {
          ctx.fillStyle = ((x + y) & 1) ? '#1b2232' : '#141926';
          ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
          if (baseRect && x < baseRect.w && y < baseRect.h) {
            var bp = getPixel(buf, baseRect.x + x, baseRect.y + y);
            if (bp[3] > 0) {
              ctx.fillStyle = 'rgba(' + bp[0] + ',' + bp[1] + ',' + bp[2] + ',0.34)';
              ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
            }
          }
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
        var st = editor.getState();
        var bs = (st.tool === 'brush' || st.tool === 'eraser' || st.tool === 'shade') ? (st.brushSize || 1) : 1;
        var bw = Math.min(bs, rect.w - ui.hoverCell.x);
        var bh = Math.min(bs, rect.h - ui.hoverCell.y);
        ctx.strokeStyle = '#2ee68a';
        ctx.lineWidth = 2;
        ctx.strokeRect(ox + ui.hoverCell.x * cell + 1, oy + ui.hoverCell.y * cell + 1, bw * cell - 2, bh * cell - 2);
        if (st.mirror) {
          var mc = getMirrorCoord(rect.x + ui.hoverCell.x, rect.y + ui.hoverCell.y);
          if (mc && mc.x >= rect.x && mc.x < rect.x + rect.w && mc.y >= rect.y && mc.y < rect.y + rect.h) {
            var mx = mc.x - rect.x;
            var my = mc.y - rect.y;
            if (mx !== ui.hoverCell.x || my !== ui.hoverCell.y) {
              ctx.strokeStyle = '#55ffff';
              ctx.strokeRect(ox + mx * cell + 1, oy + my * cell + 1, cell - 2, cell - 2);
            }
          }
        }
        ctx.lineWidth = 1;
      }
    }

    function getEquippedCosmeticsForPreview() {
      var shop = getShopApi();
      if (!shop || typeof shop.getEquipped !== 'function') return null;
      var eq = shop.getEquipped();
      if (!eq || !eq.specs) return null;
      return {
        cape: eq.specs.cape || null,
        hat: eq.specs.hat || null,
        trail: eq.specs.trail || null
      };
    }

    function draw3D() {
      render3DPreview(canvas3d, editor.getPixels(), {
        yaw: ui.yaw, pitch: ui.pitch, zoom: ui.zoom, animTime: ui.animTime,
        animMode: ui.animMode, showOverlay: ui.showOverlay, armModel: getArmModel(),
        cosmetics: getEquippedCosmeticsForPreview(),
        emote: ui.previewEmote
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
      var isSlim = getArmModel() === 'slim';
      btnArmModel.textContent = isSlim ? 'Slim 3px' : 'Classic 4px';
      btnArmModel.className = 'ox-ss-btn' + (isSlim ? ' active' : '');
    }

    function rebuildCosmeticsStrip() {
      cosTabsRow.innerHTML = '';
      cosListEl.innerHTML = '';
      var tabDefs = [
        ['cape', 'Capes'],
        ['hat', 'Hats'],
        ['trail', 'Trails'],
        ['emote', 'Emotes']
      ];
      tabDefs.forEach(function (td) {
        var b = el('button', 'ox-ss-cos-tab' + (ui.cosTab === td[0] ? ' active' : ''), td[1]);
        b.onclick = function () {
          playStudioSfx('click');
          ui.cosTab = td[0];
          if (td[0] === 'cape') ui.yaw = 2.65;
          else if (td[0] === 'hat' || td[0] === 'emote') ui.yaw = 0.45;
          rebuildCosmeticsStrip();
          draw3D();
        };
        cosTabsRow.appendChild(b);
      });

      var shop = getShopApi();
      var eq = (shop && typeof shop.getEquipped === 'function') ? shop.getEquipped() : null;
      var owned = getOwnedShopCosmetics(ui.cosTab);

      if (ui.cosTab !== 'emote') {
        var isNone = !eq || !eq[ui.cosTab];
        var noneBtn = el('button', 'ox-ss-cos-item' + (isNone ? ' active' : ''), 'None');
        noneBtn.onclick = function () {
          playStudioSfx('click');
          if (shop && typeof shop.unequip === 'function') shop.unequip(ui.cosTab);
          rebuildCosmeticsStrip();
          draw3D();
        };
        cosListEl.appendChild(noneBtn);
      } else {
        var stopEmoteBtn = el('button', 'ox-ss-cos-item' + (!ui.previewEmote ? ' active' : ''), 'Idle Pose');
        stopEmoteBtn.onclick = function () {
          playStudioSfx('click');
          ui.previewEmote = null;
          rebuildCosmeticsStrip();
          draw3D();
        };
        cosListEl.appendChild(stopEmoteBtn);
      }

      if (!owned.length) {
        var hint = el('div', 'ox-ss-empty-box');
        hint.appendChild(el('div', '', 'No ' + ui.cosTab + 's unlocked yet.'));
        if (typeof options.onOpenShop === 'function') {
          var goBtn = el('button', 'ox-ss-btn gold', 'Get in Voxel Market');
          goBtn.onclick = function () { playStudioSfx('click'); options.onOpenShop(ui.cosTab); };
          hint.appendChild(goBtn);
        }
        cosListEl.appendChild(hint);
        return;
      }

      owned.forEach(function (item) {
        var isEquipped = false;
        if (ui.cosTab === 'emote') {
          isEquipped = (ui.previewEmote === item.emoteId) || (eq && Array.isArray(eq.emoteWheel) && eq.emoteWheel.indexOf(item.id) !== -1);
        } else {
          isEquipped = !!(eq && eq[ui.cosTab] === item.id);
        }
        var btn = el('button', 'ox-ss-cos-item' + (isEquipped ? ' active' : ''));
        var dot = el('span', 'ox-ss-cos-dot');
        dot.style.background = item.primaryColor || (item.colors && item.colors[0]) || '#fbbf24';
        btn.appendChild(dot);
        btn.appendChild(el('span', '', item.name));
        btn.onclick = function () {
          playStudioSfx('click');
          if (ui.cosTab === 'emote') {
            ui.previewEmote = (ui.previewEmote === item.emoteId) ? null : item.emoteId;
            if (shop && typeof shop.equip === 'function') shop.equip(item.id);
          } else if (shop) {
            if (eq && eq[ui.cosTab] === item.id) {
              if (typeof shop.unequip === 'function') shop.unequip(ui.cosTab);
            } else if (typeof shop.equip === 'function') {
              shop.equip(item.id);
              if (ui.cosTab === 'cape') ui.yaw = 2.65;
            }
          }
          rebuildCosmeticsStrip();
          draw3D();
        };
        cosListEl.appendChild(btn);
      });
    }

    function rebuildLists() {
      // 1. Purchased Voxel Market Skins
      var ownedShopSkins = getOwnedShopSkins();
      var shop = getShopApi();
      var eqShop = (shop && typeof shop.getEquipped === 'function') ? shop.getEquipped() : null;
      ownedSkinsLbl.textContent = 'Purchased Skins (' + ownedShopSkins.length + ')';
      ownedSkinsList.innerHTML = '';

      if (!ownedShopSkins.length) {
        var emptyBox = el('div', 'ox-ss-empty-box');
        emptyBox.appendChild(el('div', '', 'No Market skins owned yet.'));
        if (typeof options.onOpenShop === 'function') {
          var shopLinkBtn = el('button', 'ox-ss-btn gold', 'Buy exclusive skins in Voxel Market');
          shopLinkBtn.onclick = function () {
            playStudioSfx('click');
            options.onOpenShop('skin');
          };
          emptyBox.appendChild(shopLinkBtn);
        }
        ownedSkinsList.appendChild(emptyBox);
      } else {
        ownedShopSkins.forEach(function (item) {
          var isEq = (storeState.activeId === item.skinId) || (eqShop && eqShop.skin === item.id && storeState.activeId === item.skinId);
          var row = el('button', 'ox-ss-owned-row' + (isEq ? ' active' : ''));
          row.type = 'button';

          var thumb = el('canvas', 'ox-ss-head-thumb');
          thumb.width = 16;
          thumb.height = 16;
          var px = getPresetPixels(item.skinId);
          if (px) renderHeadPreviewCanvas(thumb, px);
          row.appendChild(thumb);

          var meta = el('div', 'ox-ss-owned-meta');
          meta.appendChild(el('div', 'ox-ss-owned-name', item.name));
          var sub = el('div', 'ox-ss-owned-sub');
          var rarTag = el('span', '', String(item.rarity || 'rare').toUpperCase());
          rarTag.style.color = RARITY_COLORS[item.rarity] || '#55ffff';
          sub.appendChild(rarTag);
          if (isEq) {
            sub.appendChild(el('span', 'ox-ss-eq-badge', 'EQUIPPED'));
          }
          meta.appendChild(sub);
          row.appendChild(meta);

          row.onclick = function () {
            playStudioSfx('equip');
            var next = applyPreset(item.skinId);
            if (next) {
              syncShopSkinOnStudioChange(item.skinId);
              editor.setPixels(next.pixels, true);
              nameInput.value = next.name;
              if (typeof options.onEquip === 'function') options.onEquip(next);
              refresh();
            }
          };
          ownedSkinsList.appendChild(row);
        });
      }

      // 2. Body Part & Face chips
      partGrid.innerHTML = '';
      PART_ORDER.forEach(function (p) {
        var b = el('button', 'ox-ss-chip' + (ui.part === p ? ' active' : ''), UV_REGIONS[p].label);
        b.onclick = function () { playStudioSfx('click'); ui.part = p; rebuildLists(); draw2D(); };
        partGrid.appendChild(b);
      });
      faceGrid.innerHTML = '';
      FACE_ORDER.forEach(function (f) {
        var b = el('button', 'ox-ss-chip' + (ui.face === f ? ' active' : ''), f);
        b.onclick = function () { playStudioSfx('click'); ui.face = f; rebuildLists(); draw2D(); };
        faceGrid.appendChild(b);
      });

      // 3. Starter Skins (12) — with crisp pixelated 16x16 head thumbnails
      presetGrid.innerHTML = '';
      PRESET_SPECS.forEach(function (ps) {
        var b = el('button', 'ox-ss-chip ox-ss-chip-with-thumb' + (storeState.activeId === ps.id ? ' active' : ''));
        var thumb = el('canvas', 'ox-ss-head-thumb-sm');
        thumb.width = 16; thumb.height = 16;
        var pPx = getPresetPixels(ps.id);
        if (pPx) renderHeadPreviewCanvas(thumb, pPx);
        b.appendChild(thumb);
        b.appendChild(el('span', '', ps.name));
        b.onclick = function () {
          playStudioSfx('equip');
          var next = applyPreset(ps.id);
          if (next) {
            syncShopSkinOnStudioChange(ps.id);
            editor.setPixels(next.pixels, true);
            nameInput.value = next.name;
            if (typeof options.onEquip === 'function') options.onEquip(next);
            refresh();
          }
        };
        presetGrid.appendChild(b);
      });

      // 4. Custom Wardrobe — with crisp pixelated 16x16 head thumbnails
      wardrobeList.innerHTML = '';
      if (!storeState.customSkins.length) {
        wardrobeList.appendChild(el('div', 'ox-ss-lbl', 'No custom skins saved yet'));
      } else {
        storeState.customSkins.forEach(function (cs) {
          var row = el('div', 'ox-ss-wrow');
          var thumb = el('canvas', 'ox-ss-head-thumb-sm');
          thumb.width = 16; thumb.height = 16;
          if (cs.pixels) renderHeadPreviewCanvas(thumb, cs.pixels);
          var nm = el('span', 'ox-ss-wname', cs.name);
          var selectCustom = function () {
            playStudioSfx('equip');
            var next = selectSkin(cs.id);
            if (next) {
              syncShopSkinOnStudioChange(cs.id);
              editor.setPixels(next.pixels, true);
              nameInput.value = next.name;
              if (typeof options.onEquip === 'function') options.onEquip(next);
              refresh();
            }
          };
          thumb.onclick = selectCustom;
          nm.onclick = selectCustom;
          var del = el('button', 'ox-ss-btn danger', 'x');
          del.onclick = function () { playStudioSfx('click'); deleteCustomSkin(cs.id); refresh(); };
          row.appendChild(thumb); row.appendChild(nm); row.appendChild(del);
          wardrobeList.appendChild(row);
        });
      }

      // 5. Dressing Room Cosmetics Strip
      rebuildCosmeticsStrip();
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
    btnSize.onclick = function () { playStudioSfx('click'); editor.setBrushSize(editor.getState().brushSize === 1 ? 2 : 1); syncButtons(); };
    btnMirror.onclick = function () { playStudioSfx('click'); editor.setMirror(!editor.getState().mirror); syncButtons(); };
    btnShadeDir.onclick = function () { playStudioSfx('click'); editor.setShadeMode(editor.getState().shadeMode === 'darken' ? 'lighten' : 'darken'); syncButtons(); };
    btnUndo.onclick = function () { playStudioSfx('click'); if (editor.undo()) { syncButtons(); draw2D(); draw3D(); } };
    btnRedo.onclick = function () { playStudioSfx('click'); if (editor.redo()) { syncButtons(); draw2D(); draw3D(); } };
    btnAnim.onclick = function () { playStudioSfx('click'); ui.previewEmote = null; ui.animMode = ui.animMode === 'idle' ? 'walk' : 'idle'; syncButtons(); draw3D(); };
    btnOverlay.onclick = function () { playStudioSfx('click'); ui.showOverlay = !ui.showOverlay; syncButtons(); draw3D(); };
    btnArmModel.onclick = function () { playStudioSfx('click'); setArmModel(getArmModel() === 'slim' ? 'classic' : 'slim'); syncButtons(); draw3D(); };
    btnZoomIn.onclick = function () { playStudioSfx('click'); ui.zoom = Math.min(1.6, ui.zoom + 0.15); draw3D(); };
    btnZoomOut.onclick = function () { playStudioSfx('click'); ui.zoom = Math.max(0.65, ui.zoom - 0.15); draw3D(); };
    btnResetView.onclick = function () { playStudioSfx('click'); ui.yaw = 0.48; ui.pitch = 0.16; ui.zoom = 1; ui.previewEmote = null; draw3D(); };

    btnSave.onclick = function () {
      playStudioSfx('save');
      var saved = saveCustomSkin(nameInput.value || 'Custom Skin', editor.getPixels());
      syncShopSkinOnStudioChange(saved.id);
      rebuildLists();
      if (typeof options.onSave === 'function') options.onSave(saved);
    };
    btnEquip.onclick = function () {
      playStudioSfx('equip');
      var active = setSkin({
        pixels: editor.getPixels(),
        name: nameInput.value || storeState.activeName,
        id: storeState.activeId,
        armModel: getArmModel()
      });
      syncShopSkinOnStudioChange(active ? active.id : null);
      rebuildLists();
      if (typeof options.onEquip === 'function') options.onEquip(active);
    };
    if (btnMarket) {
      btnMarket.onclick = function () {
        playStudioSfx('click');
        options.onOpenShop('skin');
      };
    }
    if (btnPublish) {
      btnPublish.onclick = function () {
        playStudioSfx('click');
        options.onPublish({
          name: nameInput.value || storeState.activeName,
          pixels: editor.getPixels(),
          compactJSON: exportCompactJSON(editor.getPixels(), { name: nameInput.value || storeState.activeName }),
          pngDataUrl: exportPNGDataUrl(editor.getPixels())
        });
      };
    }
    if (btnClose) btnClose.onclick = function () { playStudioSfx('click'); options.onClose(); };

    btnExpPng.onclick = function () {
      playStudioSfx('click');
      var url = exportPNGDataUrl(editor.getPixels());
      if (doc.createElement) {
        var a = doc.createElement('a');
        a.href = url;
        a.download = (nameInput.value || 'openvoxel_skin').replace(/[^a-z0-9_-]+/gi, '_') + '.png';
        if (a.click) a.click();
      }
    };
    btnImpPng.onclick = function () { playStudioSfx('click'); if (fileInput.click) fileInput.click(); };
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

    // Live refresh if Voxel Market purchases/equips change while Skin Studio is mounted
    var unsubShop = null;
    var shopApi = getShopApi();
    if (shopApi && typeof shopApi.subscribe === 'function') {
      unsubShop = shopApi.subscribe(function () {
        if (!ui.mounted) return;
        rebuildLists();
        draw3D();
      });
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
        if (unsubShop) { try { unsubShop(); } catch (_e) {} unsubShop = null; }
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
    getShopSkinPixels: getShopSkinPixels,
    getPresets: getPresets,
    getShopPresets: getShopPresets,
    getOwnedShopSkins: getOwnedShopSkins,
    getOwnedShopCosmetics: getOwnedShopCosmetics,
    listSkins: listSkins,
    getArmModel: getArmModel,
    setArmModel: setArmModel,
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
    renderHeadPreviewCanvas: renderHeadPreviewCanvas,
    mount: mount
  };

  globalScope.MC = globalScope.MC || {};
  globalScope.MC.SkinStudio = SkinStudio;
  if (typeof window !== 'undefined' && window !== globalScope) {
    window.MC = window.MC || {};
    window.MC.SkinStudio = SkinStudio;
  }

})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
