(function (MC) {
  'use strict';

  var SCHEMA_VERSION = 1;
  var POSE_SAMPLE_HZ = 15;
  var POSE_INTERVAL_MS = 1000 / POSE_SAMPLE_HZ;
  var MAX_EVENTS = 50000;
  var MAX_STREAM_BYTES = 4 * 1024 * 1024; // 4 MiB client recording & serialization cap
  var MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024; // 16 MiB gunzip safety ceiling
  var MAX_THUMB_BYTES = 65536;
  var LOCAL_STORAGE_KEY = 'openvoxel_replays_v1';
  var MAX_LOCAL_REPLAYS = 15;
  var STYLE_ID = 'ov-replays-styles-v1';

  var SPEED_RATES = Object.freeze([0.25, 0.5, 1, 2, 4, 8, 16]);
  var CAMERA_MODES = Object.freeze(['freecam', 'follow', 'orbit']);
  var WEATHER_TO_CODE = { clear: 0, rain: 1, snow: 2 };
  var CODE_TO_WEATHER = ['clear', 'rain', 'snow'];
  var RASTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
  var FORBIDDEN_KEYS = { __proto__: true, constructor: true, prototype: true };

  var config = {
    apiBase: '',
    fetchFn: null,
    getAuthToken: null,
    preferGzip: true
  };

  // ===========================================================================
  // Utility, Math, Safety & Compression Helpers
  // ===========================================================================

  function getGlobal() {
    if (typeof window !== 'undefined' && window) return window;
    if (typeof globalThis !== 'undefined' && globalThis) return globalThis;
    return {};
  }

  function getDocument() {
    var g = getGlobal();
    return (g && g.document && typeof g.document.createElement === 'function') ? g.document : null;
  }

  function getLocalStorageSafe() {
    try {
      var g = getGlobal();
      var ls = g && g.localStorage;
      if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') return null;
      return ls;
    } catch (_) {
      return null;
    }
  }

  function getFetchFn() {
    if (typeof config.fetchFn === 'function') return config.fetchFn;
    if (typeof fetch === 'function') return fetch;
    var g = getGlobal();
    if (g && typeof g.fetch === 'function') return g.fetch;
    return null;
  }

  function getAuthToken() {
    if (typeof config.getAuthToken === 'function') {
      try {
        var t = config.getAuthToken();
        if (t) return String(t);
      } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.getAuthToken === 'function') {
      try {
        var pt = MC.Platform.getAuthToken();
        if (pt) return String(pt);
      } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.getToken === 'function') {
      try {
        var pt2 = MC.Platform.getToken();
        if (pt2) return String(pt2);
      } catch (_) {}
    }
    return '';
  }

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isSafeRasterDataUrl(raw) {
    if (typeof raw !== 'string') return false;
    var trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_THUMB_BYTES) return false;
    if (/svg/i.test(trimmed.slice(0, 64))) return false;
    return RASTER_DATA_URL_RE.test(trimmed);
  }

  function prototypeSafeJsonParse(text) {
    return JSON.parse(String(text), function (key, value) {
      if (FORBIDDEN_KEYS[key]) return undefined;
      return value;
    });
  }

  function utf8ByteLength(str) {
    var s = String(str == null ? '' : str);
    if (typeof TextEncoder !== 'undefined') {
      try {
        return new TextEncoder().encode(s).length;
      } catch (_) {}
    }
    return s.length;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function formatTimeMs(ms) {
    var totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    var mins = Math.floor(totalSec / 60);
    var secs = totalSec % 60;
    return (mins < 10 ? '0' : '') + mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  function wrapAngleDelta(fromRad, toRad) {
    var diff = (toRad - fromRad) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
  }

  function lerpAngle(a, b, t) {
    return a + wrapAngleDelta(a, b) * t;
  }

  function catmullRom(p0, p1, p2, p3, u) {
    var u2 = u * u;
    var u3 = u2 * u;
    return 0.5 * (
      (2 * p1) +
      (-p0 + p2) * u +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * u3
    );
  }

  function interpolateKeyframes(keyframes, timeMs) {
    if (!Array.isArray(keyframes) || keyframes.length === 0) return null;
    if (keyframes.length === 1) {
      var only = keyframes[0];
      return {
        t: timeMs,
        x: Number(only.x) || 0,
        y: Number(only.y) || 0,
        z: Number(only.z) || 0,
        yaw: Number(only.yaw) || 0,
        pitch: clamp(Number(only.pitch) || 0, -1.55, 1.55),
        fov: clamp(Number(only.fov) || 75, 30, 115)
      };
    }

    var sorted = keyframes.slice().sort(function (a, b) { return a.t - b.t; });
    if (timeMs <= sorted[0].t) {
      var first = sorted[0];
      return {
        t: timeMs,
        x: first.x,
        y: first.y,
        z: first.z,
        yaw: first.yaw,
        pitch: clamp(first.pitch, -1.55, 1.55),
        fov: clamp(first.fov || 75, 30, 115)
      };
    }
    var last = sorted[sorted.length - 1];
    if (timeMs >= last.t) {
      return {
        t: timeMs,
        x: last.x,
        y: last.y,
        z: last.z,
        yaw: last.yaw,
        pitch: clamp(last.pitch, -1.55, 1.55),
        fov: clamp(last.fov || 75, 30, 115)
      };
    }

    var segIdx = 0;
    for (var i = 0; i < sorted.length - 1; i++) {
      if (timeMs >= sorted[i].t && timeMs <= sorted[i + 1].t) {
        segIdx = i;
        break;
      }
    }

    var k0 = sorted[Math.max(0, segIdx - 1)];
    var k1 = sorted[segIdx];
    var k2 = sorted[segIdx + 1];
    var k3 = sorted[Math.min(sorted.length - 1, segIdx + 2)];

    var span = k2.t - k1.t;
    var u = span > 0 ? clamp((timeMs - k1.t) / span, 0, 1) : 0;

    // Unwrap yaw continuously across all 4 control points to avoid ±PI spin snaps
    var yaw0 = k0.yaw;
    var yaw1 = yaw0 + wrapAngleDelta(yaw0, k1.yaw);
    var yaw2 = yaw1 + wrapAngleDelta(yaw1, k2.yaw);
    var yaw3 = yaw2 + wrapAngleDelta(yaw2, k3.yaw);

    return {
      t: timeMs,
      x: catmullRom(k0.x, k1.x, k2.x, k3.x, u),
      y: catmullRom(k0.y, k1.y, k2.y, k3.y, u),
      z: catmullRom(k0.z, k1.z, k2.z, k3.z, u),
      yaw: catmullRom(yaw0, yaw1, yaw2, yaw3, u),
      pitch: clamp(catmullRom(k0.pitch, k1.pitch, k2.pitch, k3.pitch, u), -1.55, 1.55),
      fov: clamp(catmullRom(k0.fov || 75, k1.fov || 75, k2.fov || 75, k3.fov || 75, u), 30, 115)
    };
  }

  // Pure-JS Base64 encode/decode (browser, worker, Node VM compatible)
  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function uint8ToBase64(bytes) {
    var out = '';
    var len = bytes.length;
    for (var i = 0; i < len; i += 3) {
      var b0 = bytes[i];
      var b1 = i + 1 < len ? bytes[i + 1] : 0;
      var b2 = i + 2 < len ? bytes[i + 2] : 0;
      var triplet = (b0 << 16) | (b1 << 8) | b2;
      out += B64_CHARS[(triplet >> 18) & 63];
      out += B64_CHARS[(triplet >> 12) & 63];
      out += i + 1 < len ? B64_CHARS[(triplet >> 6) & 63] : '=';
      out += i + 2 < len ? B64_CHARS[triplet & 63] : '=';
    }
    return out;
  }

  function base64ToUint8(b64) {
    var clean = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
    var len = clean.length;
    var pad = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
    var byteLen = Math.max(0, ((len * 3) >> 2) - pad);
    var out = new Uint8Array(byteLen);
    var p = 0;
    for (var i = 0; i < len; i += 4) {
      var c0 = B64_CHARS.indexOf(clean[i]);
      var c1 = B64_CHARS.indexOf(clean[i + 1]);
      var c2 = clean[i + 2] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 2]);
      var c3 = clean[i + 3] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 3]);
      var triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
      if (p < byteLen) out[p++] = (triplet >> 16) & 255;
      if (p < byteLen) out[p++] = (triplet >> 8) & 255;
      if (p < byteLen) out[p++] = triplet & 255;
    }
    return out;
  }

  function hasGzipStreams() {
    var g = getGlobal();
    return typeof g.CompressionStream === 'function' &&
      typeof g.DecompressionStream === 'function' &&
      typeof g.Response === 'function' &&
      typeof g.Blob === 'function';
  }

  function gzipStringToBase64(text) {
    var g = getGlobal();
    var stream = new g.Blob([String(text)]).stream().pipeThrough(new g.CompressionStream('gzip'));
    return new g.Response(stream).arrayBuffer().then(function (buf) {
      return uint8ToBase64(new Uint8Array(buf));
    });
  }

  function gunzipBase64ToString(b64) {
    var g = getGlobal();
    var bytes = base64ToUint8(b64);
    var stream = new g.Blob([bytes]).stream().pipeThrough(new g.DecompressionStream('gzip'));
    var reader = stream.getReader();
    var chunks = [];
    var total = 0;

    function pump() {
      return reader.read().then(function (step) {
        if (step.done) {
          var combined = new Uint8Array(total);
          var offset = 0;
          for (var i = 0; i < chunks.length; i++) {
            combined.set(chunks[i], offset);
            offset += chunks[i].byteLength;
          }
          if (typeof g.TextDecoder === 'function') {
            return new g.TextDecoder('utf-8').decode(combined);
          }
          var str = '';
          for (var j = 0; j < combined.length; j++) str += String.fromCharCode(combined[j]);
          return str;
        }
        var part = step.value instanceof Uint8Array ? step.value : new Uint8Array(step.value);
        total += part.byteLength;
        if (total > MAX_DECOMPRESSED_BYTES) {
          try { reader.cancel(); } catch (_) {}
          throw new RangeError('Decompressed replay stream exceeds 16 MiB safety cap');
        }
        chunks.push(part);
        return pump();
      });
    }
    return pump();
  }

  function captureThumbnail(game) {
    try {
      var canvas = game && (game.canvas || (game.renderer && game.renderer.canvas));
      if (!canvas || typeof canvas.width !== 'number' || canvas.width <= 0 || canvas.height <= 0) return '';
      var doc = getDocument();
      if (!doc) return '';
      var thumb = doc.createElement('canvas');
      thumb.width = 160;
      thumb.height = 90;
      var ctx = thumb.getContext && thumb.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(canvas, 0, 0, 160, 90);
      var url = thumb.toDataURL('image/jpeg', 0.65);
      if (isSafeRasterDataUrl(url)) return url;
    } catch (_) {}
    return '';
  }

  function showToastSafe(game, msg) {
    if (game && game.ui && typeof game.ui.showToast === 'function') {
      try { game.ui.showToast(msg); } catch (_) {}
    }
  }

  // ===========================================================================
  // Compact Deterministic Delta / RLE Serializer & Deserializer
  // ===========================================================================

  function serializeReplay(replay) {
    if (!replay || typeof replay !== 'object') {
      throw new Error('Replay object is required for serialization');
    }
    var header = replay.header || {};
    var poses = Array.isArray(replay.poses) ? replay.poses : [];
    var blocks = Array.isArray(replay.blocks) ? replay.blocks : [];
    var envEvents = Array.isArray(replay.envEvents) ? replay.envEvents : [];
    var keyframes = Array.isArray(replay.keyframes) ? replay.keyframes : [];

    // Skin palette
    var skins = [];
    var skinIdxMap = Object.create(null);
    function getSkinIdx(name) {
      var s = String(name || 'steve').slice(0, 48);
      if (skinIdxMap[s] === undefined) {
        skinIdxMap[s] = skins.length;
        skins.push(s);
      }
      return skinIdxMap[s];
    }

    // Delta-quantized + RLE pose stream
    // Each pose tuple: [dt, dx, dy, dz, dyaw, dpitch, heldId, swingQ, flags, skinIdx]
    // Repeated identical zero-delta intervals compress as [-runCount, dt]
    var poseStream = [];
    var prevT = 0;
    var prevQx = 0, prevQy = 0, prevQz = 0, prevQyaw = 0, prevQpitch = 0;
    var prevHeld = 0, prevSwing = 0, prevFlags = 0, prevSkin = 0;

    for (var i = 0; i < poses.length && i < MAX_EVENTS; i++) {
      var p = poses[i];
      var t = Math.max(prevT, Math.round(Number(p.t) || 0));
      var qx = Math.round((Number(p.x) || 0) * 100);
      var qy = Math.round((Number(p.y) || 0) * 100);
      var qz = Math.round((Number(p.z) || 0) * 100);
      var qyaw = Math.round((Number(p.yaw) || 0) * 1000);
      var qpitch = Math.round((Number(p.pitch) || 0) * 1000);
      var held = (Number(p.heldItem) || 0) & 65535;
      var swing = clamp(Math.round((Number(p.swing) || 0) * 100), 0, 100);
      var flags = (p.sneak ? 1 : 0) | (p.sprint ? 2 : 0) | (p.fly ? 4 : 0);
      var skIdx = getSkinIdx(p.skin || header.skin || 'steve');

      var dt = t - prevT;
      var dx = qx - prevQx;
      var dy = qy - prevQy;
      var dz = qz - prevQz;
      var dyaw = qyaw - prevQyaw;
      var dpitch = qpitch - prevQpitch;

      if (i > 0 && dx === 0 && dy === 0 && dz === 0 && dyaw === 0 && dpitch === 0 &&
          held === prevHeld && swing === prevSwing && flags === prevFlags && skIdx === prevSkin) {
        // RLE merge idle pose ticks
        var lastEntry = poseStream[poseStream.length - 1];
        if (Array.isArray(lastEntry) && lastEntry.length === 2 && lastEntry[0] < 0) {
          lastEntry[0] -= 1;
          lastEntry[1] += dt;
        } else {
          poseStream.push([-1, dt]);
        }
      } else {
        poseStream.push([dt, dx, dy, dz, dyaw, dpitch, held, swing, flags, skIdx]);
      }

      prevT = t;
      prevQx = qx; prevQy = qy; prevQz = qz;
      prevQyaw = qyaw; prevQpitch = qpitch;
      prevHeld = held; prevSwing = swing; prevFlags = flags; prevSkin = skIdx;
    }

    // Delta-encoded block change stream: [dt, dx, dy, dz, prevId, nextId(, prevMeta, nextMeta)]
    var blockStream = [];
    var bt = 0, bx = 0, by = 0, bz = 0;
    for (var bi = 0; bi < blocks.length && bi < MAX_EVENTS; bi++) {
      var b = blocks[bi];
      var bTime = Math.max(bt, Math.round(Number(b.t) || 0));
      var ix = Math.floor(Number(b.x) || 0);
      var iy = Math.floor(Number(b.y) || 0);
      var iz = Math.floor(Number(b.z) || 0);
      var pId = (Number(b.prevId) || 0) & 255;
      var nId = (Number(b.nextId) || 0) & 255;
      var pMeta = (Number(b.prevMeta) || 0) & 255;
      var nMeta = (Number(b.nextMeta) || 0) & 255;

      var tuple = [bTime - bt, ix - bx, iy - by, iz - bz, pId, nId];
      if (pMeta !== 0 || nMeta !== 0) {
        tuple.push(pMeta, nMeta);
      }
      blockStream.push(tuple);
      bt = bTime;
      bx = ix; by = iy; bz = iz;
    }

    // Environment stream: [dt, dayTimeQ10000, weatherCode]
    var envStream = [];
    var et = 0;
    for (var ei = 0; ei < envEvents.length && ei < 4096; ei++) {
      var ev = envEvents[ei];
      var eTime = Math.max(et, Math.round(Number(ev.t) || 0));
      var dtQ = Math.round((((Number(ev.dayTime) || 0) % 1 + 1) % 1) * 10000);
      var wCode = WEATHER_TO_CODE[ev.weather] !== undefined ? WEATHER_TO_CODE[ev.weather] : 0;
      envStream.push([eTime - et, dtQ, wCode]);
      et = eTime;
    }

    // Camera keyframes: [tMs, qx, qy, qz, qyaw, qpitch, fov]
    var kfStream = [];
    var sortedKf = keyframes.slice().sort(function (a, b) { return a.t - b.t; });
    for (var ki = 0; ki < sortedKf.length && ki < 512; ki++) {
      var kf = sortedKf[ki];
      kfStream.push([
        Math.max(0, Math.round(Number(kf.t) || 0)),
        Math.round((Number(kf.x) || 0) * 100),
        Math.round((Number(kf.y) || 0) * 100),
        Math.round((Number(kf.z) || 0) * 100),
        Math.round((Number(kf.yaw) || 0) * 1000),
        Math.round((Number(kf.pitch) || 0) * 1000),
        Math.round(clamp(Number(kf.fov) || 75, 30, 115))
      ]);
    }

    var anchor = header.anchor || { x: 0.5, y: 65, z: 0.5, yaw: 0, pitch: 0 };
    var packed = {
      __ovReplay: SCHEMA_VERSION,
      h: {
        seed: Number(header.worldSeed) || 1,
        mode: String(header.worldMode || 'default').slice(0, 24),
        gameMode: String(header.gameMode || 'creative').slice(0, 16),
        dim: String(header.dimension || 'overworld').slice(0, 16),
        dayTime: typeof header.dayTime === 'number' ? Number(header.dayTime.toFixed(4)) : 0.14,
        dayCount: Math.max(1, Math.floor(Number(header.dayCount) || 1)),
        weather: WEATHER_TO_CODE[header.weather] !== undefined ? header.weather : 'clear',
        anchor: [
          Math.round((Number(anchor.x) || 0) * 100) / 100,
          Math.round((Number(anchor.y) || 0) * 100) / 100,
          Math.round((Number(anchor.z) || 0) * 100) / 100,
          Math.round((Number(anchor.yaw) || 0) * 1000) / 1000,
          Math.round((Number(anchor.pitch) || 0) * 1000) / 1000
        ],
        player: String(header.playerName || 'Builder').slice(0, 48),
        skin: String(header.skin || 'steve').slice(0, 48),
        recordedAt: Number(header.recordedAt) || Date.now()
      },
      dur: Math.max(0, Math.round(Number(replay.durationMs) || 0)),
      sk: skins,
      p: poseStream,
      b: blockStream,
      e: envStream,
      k: kfStream
    };

    var jsonStr = JSON.stringify(packed);
    var bytes = utf8ByteLength(jsonStr);
    if (bytes > MAX_STREAM_BYTES) {
      throw new RangeError('Serialized replay exceeds 4 MiB stream limit (' + bytes + ' bytes)');
    }
    return {
      encoding: 'rle-json',
      data: jsonStr,
      bytes: bytes,
      eventCount: poses.length + blocks.length + envEvents.length
    };
  }

  function deserializeReplay(rawInput) {
    var obj = rawInput;
    if (typeof obj === 'string') {
      obj = prototypeSafeJsonParse(obj);
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('Invalid replay stream object');
    }

    // Already expanded format
    if (!obj.__ovReplay && obj.header && Array.isArray(obj.blocks)) {
      return {
        version: SCHEMA_VERSION,
        header: Object.assign({}, obj.header),
        durationMs: Math.max(0, Math.round(Number(obj.durationMs) || 0)),
        poses: Array.isArray(obj.poses) ? obj.poses.slice(0, MAX_EVENTS) : [],
        blocks: obj.blocks.slice(0, MAX_EVENTS),
        envEvents: Array.isArray(obj.envEvents) ? obj.envEvents.slice(0, 4096) : [],
        keyframes: Array.isArray(obj.keyframes) ? obj.keyframes.slice(0, 512) : [],
        eventCount: (Array.isArray(obj.poses) ? obj.poses.length : 0) + obj.blocks.length + (Array.isArray(obj.envEvents) ? obj.envEvents.length : 0),
        thumbData: isSafeRasterDataUrl(obj.thumbData) ? obj.thumbData : ''
      };
    }

    var h = obj.h || {};
    var anchorArr = Array.isArray(h.anchor) ? h.anchor : [0.5, 65, 0.5, 0, 0];
    var header = {
      worldSeed: Number(h.seed) || 1,
      worldMode: String(h.mode || 'default').slice(0, 24),
      gameMode: String(h.gameMode || 'creative').slice(0, 16),
      dimension: String(h.dim || 'overworld').slice(0, 16),
      dayTime: typeof h.dayTime === 'number' ? h.dayTime : 0.14,
      dayCount: Math.max(1, Math.floor(Number(h.dayCount) || 1)),
      weather: WEATHER_TO_CODE[h.weather] !== undefined ? h.weather : 'clear',
      anchor: {
        x: Number(anchorArr[0]) || 0.5,
        y: Number(anchorArr[1]) || 65,
        z: Number(anchorArr[2]) || 0.5,
        yaw: Number(anchorArr[3]) || 0,
        pitch: Number(anchorArr[4]) || 0
      },
      playerName: String(h.player || 'Builder').slice(0, 48),
      skin: String(h.skin || 'steve').slice(0, 48),
      recordedAt: Number(h.recordedAt) || 0
    };

    var skins = Array.isArray(obj.sk) ? obj.sk : ['steve'];

    // Decode delta-RLE poses
    var poseStream = Array.isArray(obj.p) ? obj.p : [];
    var poses = [];
    var pt = 0, pqx = 0, pqy = 0, pqz = 0, pqyaw = 0, pqpitch = 0;
    var pHeld = 0, pSwing = 0, pFlags = 0, pSkinIdx = 0;
    for (var i = 0; i < poseStream.length && poses.length < MAX_EVENTS; i++) {
      var entry = poseStream[i];
      if (!Array.isArray(entry)) continue;
      if (entry.length === 2 && entry[0] < 0) {
        var runCount = Math.min(10000, -entry[0]);
        var totalDt = Math.max(0, Number(entry[1]) || 0);
        pt += totalDt;
        if (poses.length < MAX_EVENTS && runCount > 0) {
          poses.push({
            t: pt,
            x: pqx / 100,
            y: pqy / 100,
            z: pqz / 100,
            yaw: pqyaw / 1000,
            pitch: pqpitch / 1000,
            heldItem: pHeld,
            swing: pSwing / 100,
            sneak: Boolean(pFlags & 1),
            sprint: Boolean(pFlags & 2),
            fly: Boolean(pFlags & 4),
            skin: skins[pSkinIdx] || header.skin
          });
        }
        continue;
      }
      if (entry.length < 6) continue;
      pt += Math.max(0, Number(entry[0]) || 0);
      pqx += Number(entry[1]) || 0;
      pqy += Number(entry[2]) || 0;
      pqz += Number(entry[3]) || 0;
      pqyaw += Number(entry[4]) || 0;
      pqpitch += Number(entry[5]) || 0;
      pHeld = (Number(entry[6]) || 0) & 65535;
      pSwing = clamp(Number(entry[7]) || 0, 0, 100);
      pFlags = Number(entry[8]) || 0;
      pSkinIdx = Number(entry[9]) || 0;
      poses.push({
        t: pt,
        x: pqx / 100,
        y: pqy / 100,
        z: pqz / 100,
        yaw: pqyaw / 1000,
        pitch: pqpitch / 1000,
        heldItem: pHeld,
        swing: pSwing / 100,
        sneak: Boolean(pFlags & 1),
        sprint: Boolean(pFlags & 2),
        fly: Boolean(pFlags & 4),
        skin: skins[pSkinIdx] || header.skin
      });
    }

    // Decode delta block changes
    var blockStream = Array.isArray(obj.b) ? obj.b : [];
    var blocks = [];
    var bt = 0, bx = 0, by = 0, bz = 0;
    for (var bi = 0; bi < blockStream.length && blocks.length < MAX_EVENTS; bi++) {
      var b = blockStream[bi];
      if (!Array.isArray(b) || b.length < 6) continue;
      bt += Math.max(0, Number(b[0]) || 0);
      bx += Number(b[1]) || 0;
      by += Number(b[2]) || 0;
      bz += Number(b[3]) || 0;
      blocks.push({
        t: bt,
        x: bx,
        y: by,
        z: bz,
        prevId: (Number(b[4]) || 0) & 255,
        nextId: (Number(b[5]) || 0) & 255,
        prevMeta: b.length >= 7 ? ((Number(b[6]) || 0) & 255) : 0,
        nextMeta: b.length >= 8 ? ((Number(b[7]) || 0) & 255) : 0
      });
    }

    // Decode env events
    var envStream = Array.isArray(obj.e) ? obj.e : [];
    var envEvents = [];
    var et = 0;
    for (var ei = 0; ei < envStream.length && envEvents.length < 4096; ei++) {
      var ev = envStream[ei];
      if (!Array.isArray(ev) || ev.length < 3) continue;
      et += Math.max(0, Number(ev[0]) || 0);
      envEvents.push({
        t: et,
        dayTime: clamp((Number(ev[1]) || 0) / 10000, 0, 1),
        weather: CODE_TO_WEATHER[ev[2]] || 'clear'
      });
    }

    // Decode camera keyframes
    var kfStream = Array.isArray(obj.k) ? obj.k : [];
    var keyframes = [];
    for (var ki = 0; ki < kfStream.length && keyframes.length < 512; ki++) {
      var kf = kfStream[ki];
      if (!Array.isArray(kf) || kf.length < 6) continue;
      keyframes.push({
        t: Math.max(0, Number(kf[0]) || 0),
        x: (Number(kf[1]) || 0) / 100,
        y: (Number(kf[2]) || 0) / 100,
        z: (Number(kf[3]) || 0) / 100,
        yaw: (Number(kf[4]) || 0) / 1000,
        pitch: clamp((Number(kf[5]) || 0) / 1000, -1.55, 1.55),
        fov: clamp(kf.length >= 7 ? (Number(kf[6]) || 75) : 75, 30, 115)
      });
    }

    var durationMs = Math.max(0, Math.round(Number(obj.dur) || 0), pt, bt);
    return {
      version: SCHEMA_VERSION,
      header: header,
      durationMs: durationMs,
      poses: poses,
      blocks: blocks,
      envEvents: envEvents,
      keyframes: keyframes,
      eventCount: poses.length + blocks.length + envEvents.length,
      thumbData: ''
    };
  }

  function compressReplayAsync(replay, options) {
    var opts = options || {};
    var serialized;
    try {
      serialized = serializeReplay(replay);
    } catch (err) {
      return Promise.reject(err);
    }
    var wantGzip = opts.gzip !== undefined ? Boolean(opts.gzip) : Boolean(config.preferGzip);
    if (!wantGzip || !hasGzipStreams() || serialized.bytes < 256) {
      return Promise.resolve(serialized);
    }
    return gzipStringToBase64(serialized.data).then(function (b64) {
      var gzBytes = utf8ByteLength(b64);
      if (gzBytes < serialized.bytes && gzBytes <= MAX_STREAM_BYTES) {
        return {
          encoding: 'gzip-b64',
          data: b64,
          bytes: gzBytes,
          rawBytes: serialized.bytes,
          eventCount: serialized.eventCount
        };
      }
      return serialized;
    }).catch(function () {
      return serialized;
    });
  }

  function decompressReplayAsync(rawInput, encoding) {
    var payload = rawInput;
    var enc = encoding || '';
    if (payload && typeof payload === 'object' && typeof payload.data === 'string' && typeof payload.encoding === 'string') {
      enc = payload.encoding;
      payload = payload.data;
    }
    if (enc === 'gzip-b64' && typeof payload === 'string') {
      if (!hasGzipStreams()) {
        return Promise.reject(new Error('Browser does not support gzip decompression for this replay'));
      }
      return gunzipBase64ToString(payload).then(function (jsonStr) {
        return deserializeReplay(jsonStr);
      });
    }
    try {
      return Promise.resolve(deserializeReplay(payload));
    } catch (err) {
      return Promise.reject(err);
    }
  }

  // ===========================================================================
  // Recorder State & Engine
  // ===========================================================================

  var rec = {
    active: false,
    game: null,
    header: null,
    elapsedMs: 0,
    poseAccumMs: 0,
    hudAccumMs: 0,
    poses: [],
    blocks: [],
    envEvents: [],
    keyframes: [],
    lastPoseQuant: null,
    lastEnvDayTime: 0,
    lastEnvWeather: 'clear',
    estimatedBytes: 0,
    cappedOut: false,
    origSetBlock: null,
    hookedWorld: null,
    lastRecordedBlockSig: ''
  };

  function readPlayerPoseSnapshot(game, tMs) {
    var pl = game && game.player ? game.player : null;
    var heldId = 0;
    if (pl) {
      if (pl.inventory && typeof pl.inventory.getSelectedItem === 'function') {
        var sel = pl.inventory.getSelectedItem();
        if (sel && sel.id) heldId = sel.id | 0;
      } else if (typeof pl.heldItemId === 'number') {
        heldId = pl.heldItemId | 0;
      }
    }
    var skin = (pl && pl.skin) || (game && game.settings && game.settings.playerSkin) || 'steve';
    var swing = 0;
    if (pl) {
      if (typeof pl.swingProgress === 'number') swing = pl.swingProgress;
      else if (typeof pl.armSwing === 'number') swing = pl.armSwing;
    }
    return {
      t: Math.max(0, Math.round(tMs)),
      x: pl && typeof pl.x === 'number' ? pl.x : 0.5,
      y: pl && typeof pl.y === 'number' ? pl.y : 65,
      z: pl && typeof pl.z === 'number' ? pl.z : 0.5,
      yaw: pl && typeof pl.yaw === 'number' ? pl.yaw : 0,
      pitch: pl && typeof pl.pitch === 'number' ? pl.pitch : 0,
      heldItem: heldId & 65535,
      swing: clamp(swing, 0, 1),
      sneak: Boolean(pl && (pl.sneaking || pl.crouching)),
      sprint: Boolean(pl && pl.sprinting),
      fly: Boolean(pl && pl.flying),
      skin: String(skin).slice(0, 48)
    };
  }

  function poseQuantKey(p) {
    return [
      Math.round(p.x * 100),
      Math.round(p.y * 100),
      Math.round(p.z * 100),
      Math.round(p.yaw * 1000),
      Math.round(p.pitch * 1000),
      p.heldItem,
      Math.round(p.swing * 100),
      (p.sneak ? 1 : 0) | (p.sprint ? 2 : 0) | (p.fly ? 4 : 0),
      p.skin
    ].join('|');
  }

  function getTotalRecEvents() {
    return rec.poses.length + rec.blocks.length + rec.envEvents.length;
  }

  function unhookWorldSetBlock() {
    if (rec.hookedWorld && rec.origSetBlock) {
      try {
        rec.hookedWorld.setBlock = rec.origSetBlock;
      } catch (_) {}
    }
    rec.hookedWorld = null;
    rec.origSetBlock = null;
  }

  function startRecording(game, options) {
    if (pb.active) {
      stopPlayback({ silent: true });
    }
    if (rec.active) {
      stopRecording({ silent: true });
    }
    var opts = options || {};
    var world = game && game.world ? game.world : null;
    var pl = game && game.player ? game.player : null;
    var meta = game && game.currentWorldMeta ? game.currentWorldMeta : {};
    var user = (MC.Platform && typeof MC.Platform.getUser === 'function') ? MC.Platform.getUser() : null;

    var seed = (world && typeof world.seed === 'number') ? world.seed : (Number(meta.seed) || 1);
    var worldMode = (world && world.worldMode) || meta.worldMode || 'default';
    var skin = (pl && pl.skin) || (game && game.settings && game.settings.playerSkin) || 'steve';

    rec.active = true;
    rec.game = game || null;
    rec.elapsedMs = 0;
    rec.poseAccumMs = 0;
    rec.hudAccumMs = 0;
    rec.poses = [];
    rec.blocks = [];
    rec.envEvents = [];
    rec.keyframes = [];
    rec.lastPoseQuant = null;
    rec.estimatedBytes = 512;
    rec.cappedOut = false;
    rec.lastRecordedBlockSig = '';

    rec.header = {
      worldSeed: seed,
      worldMode: String(worldMode).slice(0, 24),
      gameMode: (pl && pl.gameMode) || meta.gameMode || 'creative',
      dimension: (world && world.dimension) || 'overworld',
      dayTime: (game && typeof game.dayTime === 'number') ? game.dayTime : 0.14,
      dayCount: (game && typeof game.dayCount === 'number') ? game.dayCount : 1,
      weather: (game && game.weather) || 'clear',
      anchor: {
        x: pl && typeof pl.x === 'number' ? pl.x : 0.5,
        y: pl && typeof pl.y === 'number' ? pl.y : 65,
        z: pl && typeof pl.z === 'number' ? pl.z : 0.5,
        yaw: pl && typeof pl.yaw === 'number' ? pl.yaw : 0,
        pitch: pl && typeof pl.pitch === 'number' ? pl.pitch : 0
      },
      playerName: (user && user.username) || (opts.playerName) || 'Builder',
      skin: String(skin).slice(0, 48),
      recordedAt: Date.now()
    };

    rec.lastEnvDayTime = rec.header.dayTime;
    rec.lastEnvWeather = rec.header.weather;

    // Sample initial pose at t = 0
    var initPose = readPlayerPoseSnapshot(game, 0);
    rec.poses.push(initPose);
    rec.lastPoseQuant = poseQuantKey(initPose);
    rec.estimatedBytes += 48;

    // Optionally wrap world.setBlock so block edits are automatically captured
    if (opts.autoHookWorld !== false && world && typeof world.setBlock === 'function' && !pb.applyingBlock) {
      rec.hookedWorld = world;
      rec.origSetBlock = world.setBlock;
      world.setBlock = function (wx, wy, wz, id, metaOrOpts, maybeOpts) {
        if (!rec.active || pb.applyingBlock) {
          return rec.origSetBlock.apply(world, arguments);
        }
        var ix = Math.floor(wx);
        var iy = Math.floor(wy);
        var iz = Math.floor(wz);
        var prevId = typeof world.getBlock === 'function' ? world.getBlock(ix, iy, iz) : 0;
        var prevMeta = typeof world.getMeta === 'function' ? world.getMeta(ix, iy, iz) : 0;
        var changed = rec.origSetBlock.apply(world, arguments);
        if (changed) {
          var nextMeta = 0;
          if (typeof metaOrOpts === 'number') nextMeta = metaOrOpts & 255;
          else if (metaOrOpts && typeof metaOrOpts === 'object' && typeof metaOrOpts.meta === 'number') nextMeta = metaOrOpts.meta & 255;
          recordBlockChange(ix, iy, iz, prevId, id & 255, prevMeta, nextMeta);
        }
        return changed;
      };
    }

    if (!opts.silent) {
      updateRecHudPill();
      showToastSafe(game, 'Replay recording started');
    }
    return true;
  }

  function recordBlockChange(x, y, z, prevId, nextId, prevMeta, nextMeta) {
    if (!rec.active || pb.applyingBlock) return false;
    var pId = (Number(prevId) || 0) & 255;
    var nId = (Number(nextId) || 0) & 255;
    var pMeta = (Number(prevMeta) || 0) & 255;
    var nMeta = (Number(nextMeta) || 0) & 255;
    if (pId === nId && pMeta === nMeta) return false;

    if (getTotalRecEvents() >= MAX_EVENTS || rec.estimatedBytes >= MAX_STREAM_BYTES - 1024) {
      rec.cappedOut = true;
      stopRecording({ reason: 'limit' });
      return false;
    }

    var tMs = Math.max(0, Math.round(rec.elapsedMs));
    var ix = Math.floor(Number(x) || 0);
    var iy = Math.floor(Number(y) || 0);
    var iz = Math.floor(Number(z) || 0);

    // Prevent duplicate recording when both world.setBlock wrapper and explicit hook fire on the exact same edit
    var sig = tMs + ':' + ix + ',' + iy + ',' + iz + ':' + pId + '>' + nId + ':' + pMeta + '>' + nMeta;
    if (sig === rec.lastRecordedBlockSig && rec.blocks.length > 0) {
      return false;
    }
    rec.lastRecordedBlockSig = sig;

    rec.blocks.push({
      t: tMs,
      x: ix,
      y: iy,
      z: iz,
      prevId: pId,
      nextId: nId,
      prevMeta: pMeta,
      nextMeta: nMeta
    });
    rec.estimatedBytes += 36;
    updateRecHudPill();
    return true;
  }

  function stopRecording(options) {
    if (!rec.active) return null;
    var opts = options || {};
    var game = rec.game;

    // Emit final pose so duration & end state are accurate
    if (game && game.player && getTotalRecEvents() < MAX_EVENTS) {
      var finalPose = readPlayerPoseSnapshot(game, rec.elapsedMs);
      rec.poses.push(finalPose);
    }

    unhookWorldSetBlock();
    rec.active = false;
    hideRecHudPill();

    var replay = {
      version: SCHEMA_VERSION,
      header: Object.assign({}, rec.header),
      durationMs: Math.max(0, Math.round(rec.elapsedMs)),
      poses: rec.poses.slice(),
      blocks: rec.blocks.slice(),
      envEvents: rec.envEvents.slice(),
      keyframes: rec.keyframes.slice(),
      eventCount: rec.poses.length + rec.blocks.length + rec.envEvents.length,
      thumbData: captureThumbnail(game)
    };

    lastRecordedReplay = replay;

    if (!opts.silent) {
      if (opts.reason === 'limit') {
        showToastSafe(game, 'Replay recording stopped (memory/event limit reached)');
      } else {
        showToastSafe(game, 'Replay recorded (' + formatTimeMs(replay.durationMs) + ' · ' + replay.blocks.length + ' edits)');
      }
      if (opts.openSaveDialog) {
        openSaveModal(game, replay);
      }
    }
    return replay;
  }

  function tickRecording(game, dt) {
    if (!rec.active) return;
    var clampedDt = clamp(Number(dt) || 0, 0, 0.25);
    var dtMs = clampedDt * 1000;
    rec.elapsedMs += dtMs;
    rec.poseAccumMs += dtMs;
    rec.hudAccumMs += dtMs;
    rec.lastRecordedBlockSig = '';

    // Sample poses at ~15 Hz
    if (rec.poseAccumMs >= POSE_INTERVAL_MS) {
      rec.poseAccumMs = rec.poseAccumMs % POSE_INTERVAL_MS;
      if (getTotalRecEvents() >= MAX_EVENTS || rec.estimatedBytes >= MAX_STREAM_BYTES - 1024) {
        rec.cappedOut = true;
        stopRecording({ reason: 'limit' });
        return;
      }
      var snap = readPlayerPoseSnapshot(game || rec.game, rec.elapsedMs);
      var qKey = poseQuantKey(snap);
      if (qKey !== rec.lastPoseQuant) {
        rec.poses.push(snap);
        rec.lastPoseQuant = qKey;
        rec.estimatedBytes += 44;
      }
    }

    // Track environment changes (weather or significant time-of-day jump)
    var g = game || rec.game;
    if (g) {
      var curWeather = g.weather || 'clear';
      var curDayTime = typeof g.dayTime === 'number' ? g.dayTime : rec.lastEnvDayTime;
      if (curWeather !== rec.lastEnvWeather || Math.abs(curDayTime - rec.lastEnvDayTime) >= 0.025) {
        if (rec.envEvents.length < 4096 && getTotalRecEvents() < MAX_EVENTS) {
          rec.envEvents.push({
            t: Math.round(rec.elapsedMs),
            dayTime: curDayTime,
            weather: curWeather
          });
          rec.estimatedBytes += 20;
        }
        rec.lastEnvWeather = curWeather;
        rec.lastEnvDayTime = curDayTime;
      }
    }

    if (rec.hudAccumMs >= 250) {
      rec.hudAccumMs = 0;
      updateRecHudPill();
    }
  }

  // ===========================================================================
  // Playback, Scrubbing, Freecam, Follow, Orbit & Keyframe Path Engine
  // ===========================================================================

  var pb = {
    active: false,
    applyingBlock: false,
    game: null,
    replay: null,
    meta: null,
    playTimeMs: 0,
    durationMs: 0,
    paused: false,
    loop: false,
    speed: 1,
    blockCursor: 0,
    cameraMode: 'freecam', // 'freecam' | 'follow' | 'orbit'
    useKeyframes: false,
    keyframes: [],
    cam: { x: 0.5, y: 70, z: 0.5, yaw: 0, pitch: -0.25, fov: 75 },
    orbit: { cx: 0.5, cy: 65, cz: 0.5, radius: 18, height: 10, angle: 0, angularSpeed: 0.35 },
    savedGameState: null,
    lastActor: null,
    timelineAccumMs: 0,
    dragLookActive: false,
    dragLastX: 0,
    dragLastY: 0,
    boundHandlers: null
  };

  var lastRecordedReplay = null;

  function computeBuildCentroid(replay) {
    var anchor = (replay && replay.header && replay.header.anchor) || { x: 0.5, y: 65, z: 0.5 };
    var blocks = replay && Array.isArray(replay.blocks) ? replay.blocks : [];
    if (blocks.length === 0) {
      return { cx: anchor.x, cy: anchor.y + 1, cz: anchor.z, radius: 14 };
    }
    var minX = Infinity, maxX = -Infinity;
    var minY = Infinity, maxY = -Infinity;
    var minZ = Infinity, maxZ = -Infinity;
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b.x < minX) minX = b.x;
      if (b.x > maxX) maxX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.y > maxY) maxY = b.y;
      if (b.z < minZ) minZ = b.z;
      if (b.z > maxZ) maxZ = b.z;
    }
    var spanX = maxX - minX + 1;
    var spanY = maxY - minY + 1;
    var spanZ = maxZ - minZ + 1;
    var radius = clamp(Math.max(spanX, spanZ, spanY) * 1.15 + 6, 8, 64);
    return {
      cx: (minX + maxX) * 0.5 + 0.5,
      cy: (minY + maxY) * 0.5 + 0.5,
      cz: (minZ + maxZ) * 0.5 + 0.5,
      radius: radius
    };
  }

  function findTargetBlockCursor(blocks, targetMs) {
    // Upper bound: count of blocks with b.t <= targetMs
    var lo = 0;
    var hi = blocks.length;
    while (lo < hi) {
      var mid = (lo + hi) >>> 1;
      if (blocks[mid].t <= targetMs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  function applyBlockToWorld(world, x, y, z, blockId, blockMeta) {
    if (!world || typeof world.setBlock !== 'function') return;
    pb.applyingBlock = true;
    try {
      world.setBlock(x, y, z, blockId & 255, blockMeta & 255, { recordMod: false, ensureChunk: true });
    } finally {
      pb.applyingBlock = false;
    }
  }

  function scrubBlocksTo(targetMs) {
    if (!pb.replay) return 0;
    var blocks = pb.replay.blocks || [];
    var world = pb.game && pb.game.world ? pb.game.world : null;
    var targetCursor = findTargetBlockCursor(blocks, targetMs);
    var cur = pb.blockCursor;
    var applied = 0;

    if (targetCursor > cur) {
      // Forward scrub: apply nextId in chronological order
      for (var i = cur; i < targetCursor; i++) {
        var ev = blocks[i];
        applyBlockToWorld(world, ev.x, ev.y, ev.z, ev.nextId, ev.nextMeta || 0);
        applied++;
      }
    } else if (targetCursor < cur) {
      // Backward scrub: revert prevId in exact reverse chronological order
      for (var j = cur - 1; j >= targetCursor; j--) {
        var rev = blocks[j];
        applyBlockToWorld(world, rev.x, rev.y, rev.z, rev.prevId, rev.prevMeta || 0);
        applied++;
      }
    }

    pb.blockCursor = targetCursor;
    return applied;
  }

  function sampleEnvironmentAt(replay, timeMs) {
    var h = (replay && replay.header) || {};
    var dayTime = typeof h.dayTime === 'number' ? h.dayTime : 0.14;
    var weather = h.weather || 'clear';
    var evs = replay && Array.isArray(replay.envEvents) ? replay.envEvents : [];
    for (var i = 0; i < evs.length; i++) {
      if (evs[i].t <= timeMs) {
        dayTime = evs[i].dayTime;
        weather = evs[i].weather;
      } else {
        break;
      }
    }
    return { dayTime: dayTime, weather: weather };
  }

  function getActorState(timeMs) {
    var replay = pb.replay;
    if (!replay) return null;
    var t = typeof timeMs === 'number' ? timeMs : pb.playTimeMs;
    var poses = replay.poses || [];
    var h = replay.header || {};
    var anchor = h.anchor || { x: 0.5, y: 65, z: 0.5, yaw: 0, pitch: 0 };

    if (poses.length === 0) {
      return {
        id: 'replay_actor',
        peerId: 'replay_actor',
        name: h.playerName || 'Builder',
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
        yaw: anchor.yaw,
        bodyYaw: anchor.yaw,
        pitch: anchor.pitch,
        heldItem: 0,
        swingProgress: 0,
        sneaking: false,
        sprinting: false,
        flying: false,
        walkPhase: 0,
        bobPhase: 0,
        skin: h.skin || 'steve'
      };
    }

    if (poses.length === 1 || t <= poses[0].t) {
      var p0 = poses[0];
      return {
        id: 'replay_actor',
        peerId: 'replay_actor',
        name: h.playerName || 'Builder',
        x: p0.x,
        y: p0.y,
        z: p0.z,
        yaw: p0.yaw,
        bodyYaw: p0.yaw,
        pitch: p0.pitch,
        heldItem: p0.heldItem ? { id: p0.heldItem, count: 1 } : null,
        heldItemId: p0.heldItem || 0,
        swingProgress: p0.swing || 0,
        sneaking: Boolean(p0.sneak),
        sprinting: Boolean(p0.sprint),
        flying: Boolean(p0.fly),
        walkPhase: 0,
        bobPhase: 0,
        skin: p0.skin || h.skin || 'steve'
      };
    }

    var lastP = poses[poses.length - 1];
    if (t >= lastP.t) {
      return {
        id: 'replay_actor',
        peerId: 'replay_actor',
        name: h.playerName || 'Builder',
        x: lastP.x,
        y: lastP.y,
        z: lastP.z,
        yaw: lastP.yaw,
        bodyYaw: lastP.yaw,
        pitch: lastP.pitch,
        heldItem: lastP.heldItem ? { id: lastP.heldItem, count: 1 } : null,
        heldItemId: lastP.heldItem || 0,
        swingProgress: lastP.swing || 0,
        sneaking: Boolean(lastP.sneak),
        sprinting: Boolean(lastP.sprint),
        flying: Boolean(lastP.fly),
        walkPhase: 0,
        bobPhase: 0,
        skin: lastP.skin || h.skin || 'steve'
      };
    }

    // Binary search poses
    var lo = 0;
    var hi = poses.length - 1;
    while (lo + 1 < hi) {
      var mid = (lo + hi) >>> 1;
      if (poses[mid].t <= t) lo = mid;
      else hi = mid;
    }
    var a = poses[lo];
    var b = poses[hi];
    var span = b.t - a.t;
    var alpha = span > 0 ? clamp((t - a.t) / span, 0, 1) : 0;

    var ix = a.x + (b.x - a.x) * alpha;
    var iy = a.y + (b.y - a.y) * alpha;
    var iz = a.z + (b.z - a.z) * alpha;
    var iYaw = lerpAngle(a.yaw, b.yaw, alpha);
    var iPitch = a.pitch + (b.pitch - a.pitch) * alpha;
    var distMoved = Math.hypot(b.x - a.x, b.z - a.z);
    var moving = distMoved > 0.015;
    var walkPhase = moving ? ((t / 1000) * (a.sprint ? 11.5 : 8.0)) : 0;

    return {
      id: 'replay_actor',
      peerId: 'replay_actor',
      name: h.playerName || 'Builder',
      x: ix,
      y: iy,
      z: iz,
      yaw: iYaw,
      bodyYaw: iYaw,
      pitch: clamp(iPitch, -1.55, 1.55),
      heldItem: a.heldItem ? { id: a.heldItem, count: 1 } : null,
      heldItemId: a.heldItem || 0,
      swingProgress: a.swing + (b.swing - a.swing) * alpha,
      sneaking: Boolean(a.sneak),
      sprinting: Boolean(a.sprint),
      flying: Boolean(a.fly),
      walkPhase: walkPhase,
      bobPhase: walkPhase,
      skin: a.skin || h.skin || 'steve'
    };
  }

  function updatePlaybackCamera(game, dt) {
    var actor = getActorState(pb.playTimeMs);
    pb.lastActor = actor;

    // 1. Keyframe Catmull-Rom Spline override when enabled and 2+ keyframes exist
    if (pb.useKeyframes && pb.keyframes.length >= 2) {
      var kfPose = interpolateKeyframes(pb.keyframes, pb.playTimeMs);
      if (kfPose) {
        pb.cam.x = kfPose.x;
        pb.cam.y = kfPose.y;
        pb.cam.z = kfPose.z;
        pb.cam.yaw = kfPose.yaw;
        pb.cam.pitch = kfPose.pitch;
        pb.cam.fov = kfPose.fov;
        return;
      }
    }

    // 2. Follow recorded player actor (3rd-person chase camera)
    if (pb.cameraMode === 'follow' && actor) {
      var followDist = 4.6;
      var eyeY = actor.y + (actor.sneaking ? 1.35 : 1.62);
      var sinY = Math.sin(actor.yaw);
      var cosY = Math.cos(actor.yaw);
      pb.cam.x = actor.x + sinY * followDist;
      pb.cam.y = eyeY + 1.4;
      pb.cam.z = actor.z + cosY * followDist;
      pb.cam.yaw = actor.yaw;
      pb.cam.pitch = clamp(actor.pitch - 0.12, -1.35, 1.35);
      return;
    }

    // 3. Orbit build time-lapse camera around centroid
    if (pb.cameraMode === 'orbit') {
      if (!pb.paused) {
        pb.orbit.angle += dt * pb.orbit.angularSpeed * Math.min(4, Math.max(0.5, Math.sqrt(pb.speed)));
      }
      var keys = game && game.keys ? game.keys : null;
      if (keys) {
        if (keys.KeyW || keys.ArrowUp) pb.orbit.radius = clamp(pb.orbit.radius - 12 * dt, 5, 80);
        if (keys.KeyS || keys.ArrowDown) pb.orbit.radius = clamp(pb.orbit.radius + 12 * dt, 5, 80);
        if (keys.KeyA || keys.ArrowLeft) pb.orbit.angle -= 1.2 * dt;
        if (keys.KeyD || keys.ArrowRight) pb.orbit.angle += 1.2 * dt;
        if (keys.Space) pb.orbit.height = clamp(pb.orbit.height + 10 * dt, -10, 50);
        if (keys.ShiftLeft || keys.ShiftRight) pb.orbit.height = clamp(pb.orbit.height - 10 * dt, -10, 50);
      }
      var ox = pb.orbit.cx + Math.sin(pb.orbit.angle) * pb.orbit.radius;
      var oz = pb.orbit.cz + Math.cos(pb.orbit.angle) * pb.orbit.radius;
      var oy = pb.orbit.cy + pb.orbit.height;
      var dx = pb.orbit.cx - ox;
      var dy = pb.orbit.cy - oy;
      var dz = pb.orbit.cz - oz;
      var horiz = Math.hypot(dx, dz) || 0.001;
      pb.cam.x = ox;
      pb.cam.y = oy;
      pb.cam.z = oz;
      pb.cam.yaw = Math.atan2(-dx, -dz);
      pb.cam.pitch = clamp(Math.atan2(dy, horiz), -1.45, 1.45);
      return;
    }

    // 4. Freecam (WASD + Space/Shift fly-around independent of recorded player)
    var k = game && game.keys ? game.keys : null;
    if (k && dt > 0) {
      var boost = (k.ControlLeft || k.ControlRight) ? 2.2 : 1.0;
      var moveSpeed = 12.0 * boost * dt;
      var sinYaw = Math.sin(pb.cam.yaw);
      var cosYaw = Math.cos(pb.cam.yaw);
      var fwdX = -sinYaw;
      var fwdZ = -cosYaw;
      var rightX = cosYaw;
      var rightZ = -sinYaw;

      if (k.KeyW || k.ArrowUp) { pb.cam.x += fwdX * moveSpeed; pb.cam.z += fwdZ * moveSpeed; }
      if (k.KeyS || k.ArrowDown) { pb.cam.x -= fwdX * moveSpeed; pb.cam.z -= fwdZ * moveSpeed; }
      if (k.KeyD || k.ArrowRight) { pb.cam.x += rightX * moveSpeed; pb.cam.z += rightZ * moveSpeed; }
      if (k.KeyA || k.ArrowLeft) { pb.cam.x -= rightX * moveSpeed; pb.cam.z -= rightZ * moveSpeed; }
      if (k.Space) pb.cam.y += moveSpeed;
      if (k.ShiftLeft || k.ShiftRight) pb.cam.y -= moveSpeed;
      pb.cam.y = clamp(pb.cam.y, 1, 250);
    }
    if (game && typeof game._pendingLookDx === 'number' && typeof game._pendingLookDy === 'number') {
      if (game._pendingLookDx !== 0 || game._pendingLookDy !== 0) {
        pb.cam.yaw -= game._pendingLookDx * 0.0024;
        pb.cam.pitch = clamp(pb.cam.pitch - game._pendingLookDy * 0.0024, -1.5, 1.5);
        game._pendingLookDx = 0;
        game._pendingLookDy = 0;
      }
    }
  }

  function bindFreecamDragListeners() {
    var doc = getDocument();
    if (!doc || pb.boundHandlers) return;
    var onDown = function (e) {
      if (!pb.active || pb.cameraMode !== 'freecam') return;
      if (e.target && e.target.closest && e.target.closest('#ov-replay-timeline, #ov-replay-browser-modal, #ov-replay-save-modal')) return;
      pb.dragLookActive = true;
      pb.dragLastX = e.clientX;
      pb.dragLastY = e.clientY;
    };
    var onMove = function (e) {
      if (!pb.active || !pb.dragLookActive) return;
      var dx = e.clientX - pb.dragLastX;
      var dy = e.clientY - pb.dragLastY;
      pb.dragLastX = e.clientX;
      pb.dragLastY = e.clientY;
      pb.cam.yaw -= dx * 0.0045;
      pb.cam.pitch = clamp(pb.cam.pitch - dy * 0.0045, -1.5, 1.5);
    };
    var onUp = function () {
      pb.dragLookActive = false;
    };
    doc.addEventListener('mousedown', onDown);
    doc.addEventListener('mousemove', onMove);
    doc.addEventListener('mouseup', onUp);
    pb.boundHandlers = { onDown: onDown, onMove: onMove, onUp: onUp };
  }

  function unbindFreecamDragListeners() {
    var doc = getDocument();
    if (!doc || !pb.boundHandlers) return;
    doc.removeEventListener('mousedown', pb.boundHandlers.onDown);
    doc.removeEventListener('mousemove', pb.boundHandlers.onMove);
    doc.removeEventListener('mouseup', pb.boundHandlers.onUp);
    pb.boundHandlers = null;
    pb.dragLookActive = false;
  }

  function initPlaybackWithDecoded(game, decoded, meta, options) {
    var opts = options || {};
    if (rec.active) {
      stopRecording({ silent: true });
    }
    if (pb.active) {
      stopPlayback({ silent: true });
    }

    pb.active = true;
    pb.game = game || null;
    pb.replay = decoded;
    pb.meta = meta || {
      id: opts.id || '',
      title: opts.title || (decoded.header && decoded.header.playerName ? decoded.header.playerName + "'s Replay" : 'Replay'),
      shareToken: opts.shareToken || ''
    };
    pb.durationMs = Math.max(0, Number(decoded.durationMs) || 0);
    pb.playTimeMs = 0;
    pb.paused = Boolean(opts.startPaused);
    pb.loop = Boolean(opts.loop);
    pb.speed = SPEED_RATES.indexOf(opts.speed) !== -1 ? opts.speed : 1;
    pb.blockCursor = 0;
    pb.cameraMode = CAMERA_MODES.indexOf(opts.cameraMode) !== -1 ? opts.cameraMode : 'freecam';
    pb.keyframes = Array.isArray(decoded.keyframes) ? decoded.keyframes.map(function (k) { return Object.assign({}, k); }) : [];
    pb.useKeyframes = pb.keyframes.length >= 2;
    pb.timelineAccumMs = 0;

    if (game) {
      pb.savedGameState = {
        dayTime: game.dayTime,
        weather: game.weather,
        cameraMode: game.player ? game.player.cameraMode : 0
      };
    } else {
      pb.savedGameState = null;
    }

    var centroid = computeBuildCentroid(decoded);
    pb.orbit.cx = centroid.cx;
    pb.orbit.cy = centroid.cy;
    pb.orbit.cz = centroid.cz;
    pb.orbit.radius = centroid.radius;
    pb.orbit.height = Math.max(5, centroid.radius * 0.45);
    pb.orbit.angle = 0.6;

    var anchor = (decoded.header && decoded.header.anchor) || { x: 0.5, y: 65, z: 0.5, yaw: 0, pitch: 0 };
    pb.cam = {
      x: anchor.x + Math.sin(anchor.yaw || 0) * 6,
      y: anchor.y + 4.5,
      z: anchor.z + Math.cos(anchor.yaw || 0) * 6,
      yaw: anchor.yaw || 0,
      pitch: -0.25,
      fov: (game && game.settings && game.settings.fovDeg) || 75
    };

    // Ensure world starts at t=0 state
    seek(0);
    bindFreecamDragListeners();

    if (!opts.silent) {
      mountTimelineBar();
      updateTimelineBarUI();
      showToastSafe(game, 'Replay playback started (' + formatTimeMs(pb.durationMs) + ')');
    }
    return true;
  }

  function startPlayback(game, replayInput, options) {
    var opts = options || {};
    if (!replayInput) return Promise.reject(new Error('Replay data is required'));

    var meta = null;
    var payload = replayInput;
    var encoding = opts.encoding || '';

    // Support API response objects `{ replay: { ..., payload, payloadEncoding } }` or direct metadata wrapper
    if (replayInput && typeof replayInput === 'object' && replayInput.payload !== undefined) {
      meta = {
        id: replayInput.id || opts.id || '',
        title: replayInput.title || opts.title || 'Replay',
        ownerName: replayInput.ownerName || '',
        visibility: replayInput.visibility || 'public',
        shareToken: replayInput.shareToken || opts.shareToken || ''
      };
      payload = replayInput.payload;
      encoding = replayInput.payloadEncoding || replayInput.encoding || encoding;
    }

    // Synchronous path for already-decoded replay objects (convenient for tests and direct callers)
    if (payload && typeof payload === 'object' && !Array.isArray(payload) && (payload.blocks || payload.__ovReplay) && encoding !== 'gzip-b64') {
      var decoded = deserializeReplay(payload);
      initPlaybackWithDecoded(game, decoded, meta, opts);
      return Promise.resolve(decoded);
    }

    return decompressReplayAsync(payload, encoding).then(function (decoded) {
      initPlaybackWithDecoded(game, decoded, meta, opts);
      return decoded;
    });
  }

  function seek(timeMs) {
    if (!pb.active || !pb.replay) return 0;
    var target = clamp(Number(timeMs) || 0, 0, pb.durationMs);
    pb.playTimeMs = target;
    scrubBlocksTo(target);
    var env = sampleEnvironmentAt(pb.replay, target);
    if (pb.game) {
      pb.game.dayTime = env.dayTime;
      pb.game.weather = env.weather;
    }
    updatePlaybackCamera(pb.game, 0);
    updateTimelineBarUI();
    return pb.playTimeMs;
  }

  function setSpeed(rate) {
    var num = Number(rate);
    if (!Number.isFinite(num) || num <= 0) return pb.speed;
    // Snap to closest valid speed or clamp within [0.25, 16]
    pb.speed = clamp(num, 0.25, 16);
    updateTimelineBarUI();
    return pb.speed;
  }

  function setPaused(paused) {
    pb.paused = Boolean(paused);
    updateTimelineBarUI();
    return pb.paused;
  }

  function togglePause() {
    if (pb.active && pb.paused && pb.playTimeMs >= pb.durationMs && pb.durationMs > 0) {
      seek(0);
    }
    return setPaused(!pb.paused);
  }

  function setLoop(loop) {
    pb.loop = Boolean(loop);
    return pb.loop;
  }

  function setCameraMode(mode) {
    var m = String(mode || '').toLowerCase();
    if (CAMERA_MODES.indexOf(m) === -1) return pb.cameraMode;
    pb.cameraMode = m;
    // Selecting a manual camera mode pauses spline path override so user controls take effect immediately
    if (m === 'freecam' || m === 'follow' || m === 'orbit') {
      pb.useKeyframes = false;
    }
    updatePlaybackCamera(pb.game, 0);
    updateTimelineBarUI();
    return pb.cameraMode;
  }

  function addKeyframe(customKf) {
    if (!pb.active && !customKf) return null;
    var kf = customKf ? {
      t: Math.max(0, Math.round(Number(customKf.t) || 0)),
      x: Number(customKf.x) || 0,
      y: Number(customKf.y) || 0,
      z: Number(customKf.z) || 0,
      yaw: Number(customKf.yaw) || 0,
      pitch: clamp(Number(customKf.pitch) || 0, -1.55, 1.55),
      fov: clamp(Number(customKf.fov) || 75, 30, 115)
    } : {
      t: Math.round(pb.playTimeMs),
      x: pb.cam.x,
      y: pb.cam.y,
      z: pb.cam.z,
      yaw: pb.cam.yaw,
      pitch: pb.cam.pitch,
      fov: pb.cam.fov || 75
    };

    // Replace existing keyframe within 50ms of the same timestamp
    var replaced = false;
    for (var i = 0; i < pb.keyframes.length; i++) {
      if (Math.abs(pb.keyframes[i].t - kf.t) <= 50) {
        pb.keyframes[i] = kf;
        replaced = true;
        break;
      }
    }
    if (!replaced && pb.keyframes.length < 512) {
      pb.keyframes.push(kf);
    }
    pb.keyframes.sort(function (a, b) { return a.t - b.t; });
    if (pb.replay) pb.replay.keyframes = pb.keyframes.slice();
    if (pb.keyframes.length >= 2) {
      pb.useKeyframes = true;
    }
    updateTimelineBarUI();
    return kf;
  }

  function clearKeyframes() {
    pb.keyframes = [];
    pb.useKeyframes = false;
    if (pb.replay) pb.replay.keyframes = [];
    updateTimelineBarUI();
  }

  function setUseKeyframes(enabled) {
    pb.useKeyframes = Boolean(enabled) && pb.keyframes.length >= 2;
    updateTimelineBarUI();
    return pb.useKeyframes;
  }

  function stopPlayback(options) {
    if (!pb.active) return false;
    var opts = options || {};
    // Revert any applied replay block modifications cleanly unless caller requests keeping world state
    if (!opts.keepWorldState && pb.replay) {
      scrubBlocksTo(0);
    }
    if (pb.game && pb.savedGameState) {
      if (typeof pb.savedGameState.dayTime === 'number') pb.game.dayTime = pb.savedGameState.dayTime;
      if (pb.savedGameState.weather) pb.game.weather = pb.savedGameState.weather;
      if (pb.game.player && typeof pb.savedGameState.cameraMode === 'number') {
        pb.game.player.cameraMode = pb.savedGameState.cameraMode;
      }
    }
    unbindFreecamDragListeners();
    hideTimelineBar();
    pb.active = false;
    pb.replay = null;
    pb.meta = null;
    pb.lastActor = null;
    pb.blockCursor = 0;
    if (!opts.silent) {
      showToastSafe(pb.game, 'Exited replay playback');
    }
    pb.game = null;
    return true;
  }

  function tickPlayback(game, dt) {
    if (!pb.active || !pb.replay) return null;
    var clampedDt = clamp(Number(dt) || 0, 0, 0.25);
    var g = game || pb.game;

    if (!pb.paused && pb.durationMs > 0) {
      var nextMs = pb.playTimeMs + clampedDt * 1000 * pb.speed;
      if (nextMs >= pb.durationMs) {
        if (pb.loop) {
          seek(0);
        } else {
          pb.playTimeMs = pb.durationMs;
          scrubBlocksTo(pb.durationMs);
          pb.paused = true;
        }
      } else {
        pb.playTimeMs = nextMs;
        scrubBlocksTo(pb.playTimeMs);
      }
    }

    var env = sampleEnvironmentAt(pb.replay, pb.playTimeMs);
    if (g) {
      g.dayTime = env.dayTime;
      g.weather = env.weather;
    }

    updatePlaybackCamera(g, clampedDt);

    pb.timelineAccumMs += clampedDt * 1000;
    if (pb.timelineAccumMs >= 80) {
      pb.timelineAccumMs = 0;
      updateTimelineBarUI();
    }

    return getRenderOverride();
  }

  function getRenderOverride() {
    if (!pb.active) return null;
    var env = sampleEnvironmentAt(pb.replay, pb.playTimeMs);
    return {
      active: true,
      camPos: [pb.cam.x, pb.cam.y, pb.cam.z],
      yaw: pb.cam.yaw,
      pitch: pb.cam.pitch,
      fovDeg: pb.cam.fov || 75,
      cameraMode: 0, // Renderer uses exact camPos/yaw/pitch in mode 0 while rendering actor via remotePlayers
      replayCameraMode: pb.cameraMode,
      useKeyframes: pb.useKeyframes,
      actor: pb.lastActor || getActorState(pb.playTimeMs),
      dayTime: env.dayTime,
      weather: env.weather,
      playTimeMs: pb.playTimeMs,
      durationMs: pb.durationMs,
      paused: pb.paused,
      speed: pb.speed
    };
  }

  function tick(game, dt) {
    if (rec.active) {
      tickRecording(game, dt);
      return null;
    }
    if (pb.active) {
      return tickPlayback(game, dt);
    }
    return null;
  }

  // ===========================================================================
  // Local Storage, .ovreplay Export/Import & Cloud API Client
  // ===========================================================================

  function listLocalReplays() {
    var ls = getLocalStorageSafe();
    if (!ls) return [];
    try {
      var raw = ls.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return [];
      var parsed = prototypeSafeJsonParse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeLocalReplays(list) {
    var ls = getLocalStorageSafe();
    if (!ls) return false;
    try {
      ls.setItem(LOCAL_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_LOCAL_REPLAYS)));
      return true;
    } catch (_) {
      return false;
    }
  }

  function saveLocalReplay(replay, meta) {
    var m = meta || {};
    var serialized = serializeReplay(replay);
    var id = m.id || ('local_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7));
    var entry = {
      id: id,
      local: true,
      title: String(m.title || 'Untitled Replay').trim().slice(0, 80) || 'Untitled Replay',
      description: String(m.description || '').trim().slice(0, 280),
      ownerName: (replay.header && replay.header.playerName) || 'Local Builder',
      worldSeed: (replay.header && replay.header.worldSeed) || 1,
      worldMode: (replay.header && replay.header.worldMode) || 'default',
      durationMs: replay.durationMs || 0,
      eventCount: serialized.eventCount,
      blockCount: Array.isArray(replay.blocks) ? replay.blocks.length : 0,
      visibility: 'private',
      thumbData: isSafeRasterDataUrl(m.thumbData || replay.thumbData) ? (m.thumbData || replay.thumbData) : '',
      views: 0,
      likes: 0,
      createdAt: Date.now(),
      payloadEncoding: serialized.encoding,
      payload: serialized.data
    };
    var list = listLocalReplays().filter(function (x) { return x && x.id !== id; });
    list.unshift(entry);
    writeLocalReplays(list);
    return entry;
  }

  function deleteLocalReplay(id) {
    var list = listLocalReplays().filter(function (x) { return x && x.id !== id; });
    writeLocalReplays(list);
    return true;
  }

  function exportReplayJSON(replay, meta) {
    var m = meta || {};
    var serialized = serializeReplay(replay);
    return JSON.stringify({
      format: 'ovreplay',
      version: SCHEMA_VERSION,
      title: String(m.title || 'OpenVoxel Replay').slice(0, 80),
      description: String(m.description || '').slice(0, 280),
      durationMs: replay.durationMs || 0,
      eventCount: serialized.eventCount,
      thumbData: isSafeRasterDataUrl(m.thumbData || replay.thumbData) ? (m.thumbData || replay.thumbData) : '',
      encoding: serialized.encoding,
      stream: prototypeSafeJsonParse(serialized.data)
    }, null, 2);
  }

  function importReplayJSON(jsonStr) {
    var parsed = typeof jsonStr === 'string' ? prototypeSafeJsonParse(jsonStr) : jsonStr;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid .ovreplay JSON');
    }
    var streamSource = parsed.stream || parsed.payload || parsed;
    var decoded = deserializeReplay(streamSource);
    if (isSafeRasterDataUrl(parsed.thumbData)) {
      decoded.thumbData = parsed.thumbData;
    }
    return {
      title: String(parsed.title || 'Imported Replay').slice(0, 80),
      description: String(parsed.description || '').slice(0, 280),
      replay: decoded
    };
  }

  function apiRequest(path, opts) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({ ok: false, status: 0, networkError: true, error: 'fetch unavailable' });
    }
    var cfg = opts || {};
    var headers = { Accept: 'application/json' };
    if (cfg.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    var token = getAuthToken();
    if (token) {
      headers['Authorization'] = 'Bearer ' + token;
    }
    return fetchFn((config.apiBase || '') + path, {
      method: cfg.method || 'GET',
      headers: headers,
      credentials: 'same-origin',
      body: cfg.body !== undefined ? JSON.stringify(cfg.body) : undefined
    }).then(function (resp) {
      return resp.text().then(function (txt) {
        var json = null;
        try {
          json = txt ? prototypeSafeJsonParse(txt) : null;
        } catch (_) {
          json = null;
        }
        return {
          ok: resp.ok && Boolean(json && json.ok),
          status: resp.status,
          data: json,
          error: (json && json.error) || (!resp.ok ? ('HTTP ' + resp.status) : null)
        };
      });
    }).catch(function (err) {
      return {
        ok: false,
        status: 0,
        networkError: true,
        error: err && err.message ? err.message : 'Network error'
      };
    });
  }

  function publishReplay(replay, meta) {
    var m = meta || {};
    return compressReplayAsync(replay).then(function (encoded) {
      var body = {
        action: 'publish',
        title: String(m.title || 'Build Time-Lapse').trim().slice(0, 80),
        description: String(m.description || '').trim().slice(0, 280),
        worldSeed: (replay.header && replay.header.worldSeed) || 1,
        worldMode: (replay.header && replay.header.worldMode) || 'default',
        durationMs: Math.max(0, Math.round(Number(replay.durationMs) || 0)),
        eventCount: encoded.eventCount,
        visibility: m.visibility || 'public',
        thumbData: isSafeRasterDataUrl(m.thumbData || replay.thumbData) ? (m.thumbData || replay.thumbData) : '',
        payloadEncoding: encoded.encoding,
        payload: encoded.data
      };
      return apiRequest('/api/replays', { method: 'POST', body: body });
    });
  }

  function fetchReplays(opts) {
    var o = opts || {};
    var params = [];
    if (o.sort) params.push('sort=' + encodeURIComponent(o.sort));
    if (o.limit) params.push('limit=' + encodeURIComponent(o.limit));
    if (o.offset) params.push('offset=' + encodeURIComponent(o.offset));
    if (o.q) params.push('q=' + encodeURIComponent(o.q));
    var qs = params.length ? ('?' + params.join('&')) : '';
    return apiRequest('/api/replays' + qs, { method: 'GET' });
  }

  function fetchReplayById(id, token) {
    var qs = '?id=' + encodeURIComponent(id);
    if (token) qs += '&token=' + encodeURIComponent(token);
    return apiRequest('/api/replays' + qs, { method: 'GET' });
  }

  function toggleLike(id, token) {
    return apiRequest('/api/replays', {
      method: 'POST',
      body: { action: 'like', id: id, token: token || '' }
    });
  }

  function deleteCloudReplay(id) {
    return apiRequest('/api/replays?id=' + encodeURIComponent(id), { method: 'DELETE' });
  }

  function buildShareUrl(id, shareToken) {
    var g = getGlobal();
    var base = (g && g.location && g.location.origin && g.location.origin !== 'null')
      ? (g.location.origin + (g.location.pathname || '/'))
      : '/';
    var url = base + '?replay=' + encodeURIComponent(String(id || ''));
    if (shareToken) {
      url += '&token=' + encodeURIComponent(String(shareToken));
    }
    return url;
  }

  function checkUrlForReplay(game) {
    var g = getGlobal();
    if (!g || !g.location || !g.location.search) return Promise.resolve(null);
    var params;
    try {
      params = new URLSearchParams(g.location.search);
    } catch (_) {
      return Promise.resolve(null);
    }
    var replayId = params.get('replay');
    if (!replayId) return Promise.resolve(null);
    var token = params.get('token') || '';
    return fetchReplayById(replayId, token).then(function (res) {
      if (!res.ok || !res.data || !res.data.replay) {
        showToastSafe(game, (res && res.error) || 'Failed to load shared replay');
        return null;
      }
      var rep = res.data.replay;
      var bootWorld = Promise.resolve();
      if (game && game.isPreview && typeof game.startQuickWorld === 'function') {
        bootWorld = Promise.resolve(game.startQuickWorld('creative', rep.worldSeed, rep.worldMode));
      }
      return bootWorld.then(function () {
        return startPlayback(game, rep, { cameraMode: 'orbit', shareToken: token });
      });
    });
  }

  // ===========================================================================
  // UI Overlay (Recording Pill, Timeline Bar, Save Modal, Browser Modal)
  // Strict XSS escaping via escHtml() and textContent everywhere!
  // ===========================================================================

  function injectStyles() {
    var doc = getDocument();
    if (!doc || doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '#ov-replay-rec-pill{position:fixed;top:14px;right:14px;z-index:9200;display:none;align-items:center;gap:10px;padding:7px 12px;background:rgba(16,12,18,0.88);border:2px solid #ef4444;color:#ffffff;font-family:\'Minecraft\',monospace;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,0.65);pointer-events:auto}',
      '#ov-replay-rec-pill.visible{display:flex}',
      '.ov-rec-dot{width:10px;height:10px;background:#ef4444;display:inline-block;animation:ovRecPulse 1s infinite}',
      '@keyframes ovRecPulse{0%,100%{opacity:1}50%{opacity:0.25}}',
      '.ov-rep-btn{background:#3a3a3a;border:2px solid #000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.28),inset -2px -2px 0 rgba(0,0,0,0.45);color:#f0f0f0;padding:5px 10px;font-family:\'Minecraft\',monospace;font-size:12px;cursor:pointer;white-space:nowrap}',
      '.ov-rep-btn:hover{background:#525252;color:#ffffa0}',
      '.ov-rep-btn.active{background:#2d6a4f;border-color:#55ff55;color:#ffffff}',
      '.ov-rep-btn.danger{background:#7f1d1d;color:#fecaca}',
      '.ov-rep-btn.primary{background:#1d4ed8;color:#ffffff}',
      '#ov-replay-timeline{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);width:min(960px,calc(100vw - 24px));z-index:9300;display:none;flex-direction:column;gap:8px;padding:10px 14px;background:rgba(14,16,22,0.92);border:2px solid #555555;color:#ffffff;font-family:\'Minecraft\',monospace;font-size:12px;box-shadow:0 8px 28px rgba(0,0,0,0.75);pointer-events:auto}',
      '#ov-replay-timeline.visible{display:flex}',
      '.ov-tl-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between}',
      '.ov-tl-group{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.ov-tl-scrub-wrap{position:relative;flex:1;min-width:180px;display:flex;align-items:center}',
      '.ov-tl-range{width:100%;accent-color:#55ff55;cursor:pointer}',
      '.ov-tl-kf-markers{position:absolute;left:0;right:0;top:-4px;height:6px;pointer-events:none}',
      '.ov-tl-kf-dot{position:absolute;width:6px;height:6px;background:#facc15;border:1px solid #000;transform:translateX(-3px)}',
      '.ov-rep-backdrop{position:fixed;inset:0;z-index:9600;background:rgba(10,10,14,0.84);display:none;align-items:center;justify-content:center;padding:18px;font-family:\'Minecraft\',monospace;color:#ffffff}',
      '.ov-rep-backdrop.open{display:flex}',
      '.ov-rep-dialog{width:min(980px,100%);max-height:88vh;display:flex;flex-direction:column;background:#1b1b20;border:2px solid #777;box-shadow:0 12px 40px rgba(0,0,0,0.8)}',
      '.ov-rep-dialog.compact{width:min(500px,100%)}',
      '.ov-rep-header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:2px solid #000;background:#26262e}',
      '.ov-rep-header h2{margin:0;font-size:17px;font-weight:normal;color:#ffffa0}',
      '.ov-rep-body{padding:14px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:12px}',
      '.ov-rep-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}',
      '.ov-rep-card{background:rgba(0,0,0,0.45);border:2px solid #444;padding:10px;display:flex;flex-direction:column;gap:8px}',
      '.ov-rep-thumb{width:100%;aspect-ratio:16/9;background:#0e1016;border:1px solid #333;object-fit:cover;display:block}',
      '.ov-rep-thumb-empty{width:100%;aspect-ratio:16/9;background:linear-gradient(135deg,#1e293b,#0f172a);border:1px solid #333;display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:12px}',
      '.ov-rep-card-title{font-size:14px;color:#ffffff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ov-rep-card-meta{font-size:11px;color:#a0a0a0;display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap}',
      '.ov-rep-card-desc{font-size:11px;color:#cbd5e1;line-height:1.35;max-height:3em;overflow:hidden}',
      '.ov-rep-input,.ov-rep-select,.ov-rep-textarea{width:100%;background:#000;border:2px solid #777;color:#fff;padding:7px 9px;font-family:\'Minecraft\',monospace;font-size:13px;box-sizing:border-box}'
    ].join('\n');
    (doc.head || doc.body || doc.documentElement).appendChild(style);
  }

  function updateRecHudPill() {
    var doc = getDocument();
    if (!doc) return;
    injectStyles();
    var pill = doc.getElementById('ov-replay-rec-pill');
    if (!pill) {
      pill = doc.createElement('div');
      pill.id = 'ov-replay-rec-pill';
      pill.innerHTML =
        '<span class="ov-rec-dot"></span>' +
        '<span id="ov-replay-rec-label">REC 00:00 · 0 edits</span>' +
        '<button type="button" class="ov-rep-btn danger" id="ov-replay-rec-stop">Stop &amp; Save</button>';
      doc.body.appendChild(pill);
      var stopBtn = doc.getElementById('ov-replay-rec-stop');
      if (stopBtn) {
        stopBtn.addEventListener('click', function () {
          stopRecording({ openSaveDialog: true });
        });
      }
    }
    var lbl = doc.getElementById('ov-replay-rec-label');
    if (lbl) {
      lbl.textContent = 'REC ' + formatTimeMs(rec.elapsedMs) + ' · ' + rec.blocks.length + ' edits';
    }
    if (rec.active) {
      pill.classList.add('visible');
    } else {
      pill.classList.remove('visible');
    }
  }

  function hideRecHudPill() {
    var doc = getDocument();
    if (!doc) return;
    var pill = doc.getElementById('ov-replay-rec-pill');
    if (pill) pill.classList.remove('visible');
  }

  function mountTimelineBar() {
    var doc = getDocument();
    if (!doc) return;
    injectStyles();
    var bar = doc.getElementById('ov-replay-timeline');
    if (bar) {
      bar.classList.add('visible');
      return;
    }
    bar = doc.createElement('div');
    bar.id = 'ov-replay-timeline';

    var speedHtml = '';
    for (var i = 0; i < SPEED_RATES.length; i++) {
      speedHtml += '<button type="button" class="ov-rep-btn" data-ov-speed="' + SPEED_RATES[i] + '">' + SPEED_RATES[i] + 'x</button>';
    }

    bar.innerHTML =
      '<div class="ov-tl-row">' +
        '<div class="ov-tl-group">' +
          '<button type="button" class="ov-rep-btn primary" id="ov-tl-playpause">Pause</button>' +
          '<span id="ov-tl-time">00:00 / 00:00</span>' +
        '</div>' +
        '<div class="ov-tl-scrub-wrap">' +
          '<div class="ov-tl-kf-markers" id="ov-tl-kf-markers"></div>' +
          '<input type="range" class="ov-tl-range" id="ov-tl-scrubber" min="0" max="1000" value="0" />' +
        '</div>' +
        '<div class="ov-tl-group">' +
          '<button type="button" class="ov-rep-btn" id="ov-tl-share">Share Link</button>' +
          '<button type="button" class="ov-rep-btn danger" id="ov-tl-exit">Exit</button>' +
        '</div>' +
      '</div>' +
      '<div class="ov-tl-row">' +
        '<div class="ov-tl-group" id="ov-tl-speeds">' + speedHtml + '</div>' +
        '<div class="ov-tl-group">' +
          '<button type="button" class="ov-rep-btn" data-ov-cam="freecam">Freecam</button>' +
          '<button type="button" class="ov-rep-btn" data-ov-cam="follow">Follow</button>' +
          '<button type="button" class="ov-rep-btn" data-ov-cam="orbit">Orbit</button>' +
          '<button type="button" class="ov-rep-btn" id="ov-tl-add-kf">+ Keyframe</button>' +
          '<button type="button" class="ov-rep-btn" id="ov-tl-toggle-kf">Path: OFF</button>' +
          '<button type="button" class="ov-rep-btn" id="ov-tl-clear-kf">Clear KFs</button>' +
        '</div>' +
      '</div>';

    doc.body.appendChild(bar);
    bar.classList.add('visible');

    var ppBtn = doc.getElementById('ov-tl-playpause');
    if (ppBtn) ppBtn.addEventListener('click', function () { togglePause(); });

    var scrubber = doc.getElementById('ov-tl-scrubber');
    if (scrubber) {
      scrubber.addEventListener('input', function () {
        seek(Number(scrubber.value) || 0);
      });
    }

    var speedBtns = bar.querySelectorAll('[data-ov-speed]');
    for (var s = 0; s < speedBtns.length; s++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          setSpeed(Number(btn.getAttribute('data-ov-speed')));
        });
      })(speedBtns[s]);
    }

    var camBtns = bar.querySelectorAll('[data-ov-cam]');
    for (var c = 0; c < camBtns.length; c++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          setCameraMode(btn.getAttribute('data-ov-cam'));
        });
      })(camBtns[c]);
    }

    var addKfBtn = doc.getElementById('ov-tl-add-kf');
    if (addKfBtn) {
      addKfBtn.addEventListener('click', function () {
        addKeyframe();
        showToastSafe(pb.game, 'Camera keyframe added at ' + formatTimeMs(pb.playTimeMs));
      });
    }

    var toggleKfBtn = doc.getElementById('ov-tl-toggle-kf');
    if (toggleKfBtn) {
      toggleKfBtn.addEventListener('click', function () {
        if (pb.keyframes.length < 2) {
          showToastSafe(pb.game, 'Add at least 2 keyframes to enable spline path');
          return;
        }
        setUseKeyframes(!pb.useKeyframes);
      });
    }

    var clearKfBtn = doc.getElementById('ov-tl-clear-kf');
    if (clearKfBtn) {
      clearKfBtn.addEventListener('click', function () {
        clearKeyframes();
        showToastSafe(pb.game, 'Camera keyframes cleared');
      });
    }

    var shareBtn = doc.getElementById('ov-tl-share');
    if (shareBtn) {
      shareBtn.addEventListener('click', function () {
        if (!pb.meta || !pb.meta.id) {
          showToastSafe(pb.game, 'Publish replay to cloud first to get a share link');
          return;
        }
        var url = buildShareUrl(pb.meta.id, pb.meta.visibility === 'unlisted' ? pb.meta.shareToken : '');
        copyToClipboard(url, pb.game);
      });
    }

    var exitBtn = doc.getElementById('ov-tl-exit');
    if (exitBtn) exitBtn.addEventListener('click', function () { stopPlayback(); });
  }

  function hideTimelineBar() {
    var doc = getDocument();
    if (!doc) return;
    var bar = doc.getElementById('ov-replay-timeline');
    if (bar) bar.classList.remove('visible');
  }

  function updateTimelineBarUI() {
    var doc = getDocument();
    if (!doc) return;
    var bar = doc.getElementById('ov-replay-timeline');
    if (!bar || !pb.active) return;

    var ppBtn = doc.getElementById('ov-tl-playpause');
    if (ppBtn) ppBtn.textContent = pb.paused ? 'Play' : 'Pause';

    var timeEl = doc.getElementById('ov-tl-time');
    if (timeEl) timeEl.textContent = formatTimeMs(pb.playTimeMs) + ' / ' + formatTimeMs(pb.durationMs);

    var scrubber = doc.getElementById('ov-tl-scrubber');
    if (scrubber) {
      scrubber.max = String(Math.max(1, pb.durationMs));
      scrubber.value = String(Math.round(pb.playTimeMs));
    }

    var speedBtns = bar.querySelectorAll('[data-ov-speed]');
    for (var i = 0; i < speedBtns.length; i++) {
      var val = Number(speedBtns[i].getAttribute('data-ov-speed'));
      speedBtns[i].classList.toggle('active', Math.abs(val - pb.speed) < 0.01);
    }

    var camBtns = bar.querySelectorAll('[data-ov-cam]');
    for (var j = 0; j < camBtns.length; j++) {
      var cm = camBtns[j].getAttribute('data-ov-cam');
      camBtns[j].classList.toggle('active', !pb.useKeyframes && cm === pb.cameraMode);
    }

    var toggleKfBtn = doc.getElementById('ov-tl-toggle-kf');
    if (toggleKfBtn) {
      toggleKfBtn.textContent = 'Path (' + pb.keyframes.length + '): ' + (pb.useKeyframes ? 'ON' : 'OFF');
      toggleKfBtn.classList.toggle('active', pb.useKeyframes);
    }

    var markersEl = doc.getElementById('ov-tl-kf-markers');
    if (markersEl) {
      var dur = Math.max(1, pb.durationMs);
      var html = '';
      for (var k = 0; k < pb.keyframes.length; k++) {
        var pct = clamp((pb.keyframes[k].t / dur) * 100, 0, 100).toFixed(2);
        html += '<span class="ov-tl-kf-dot" style="left:' + pct + '%"></span>';
      }
      markersEl.innerHTML = html;
    }
  }

  function copyToClipboard(text, game) {
    var g = getGlobal();
    if (g && g.navigator && g.navigator.clipboard && typeof g.navigator.clipboard.writeText === 'function') {
      g.navigator.clipboard.writeText(text).then(function () {
        showToastSafe(game, 'Share link copied!');
      }).catch(function () {
        showToastSafe(game, 'Share link: ' + text);
      });
    } else {
      showToastSafe(game, 'Share link: ' + text);
    }
  }

  function renderReplayCardHtml(item, opts) {
    var o = opts || {};
    var safeId = escHtml(item.id || '');
    var safeTitle = escHtml(item.title || 'Untitled Replay');
    var safeOwner = escHtml(item.ownerName || 'Builder');
    var safeDesc = escHtml(item.description || '');
    var safeMode = escHtml(item.worldMode || 'default');
    var safeVis = escHtml(item.visibility || 'public');
    var dur = escHtml(formatTimeMs(item.durationMs || 0));
    var events = Number(item.eventCount) || 0;
    var views = Number(item.views) || 0;
    var likes = Number(item.likes) || 0;
    var isLocal = Boolean(item.local);
    var isMine = Boolean(o.isMine || isLocal);
    var liked = Boolean(o.liked);

    var thumbHtml = isSafeRasterDataUrl(item.thumbData)
      ? '<img class="ov-rep-thumb" src="' + escHtml(item.thumbData) + '" alt="' + safeTitle + '" />'
      : '<div class="ov-rep-thumb-empty">' + safeMode.toUpperCase() + ' · ' + dur + '</div>';

    var badges = isLocal
      ? 'LOCAL'
      : (safeVis.toUpperCase() + ' · ' + views + ' views');

    var actionsHtml =
      '<button type="button" class="ov-rep-btn primary" data-ov-action="play" data-ov-id="' + safeId + '" data-ov-local="' + (isLocal ? '1' : '0') + '">Watch</button>';

    if (!isLocal) {
      actionsHtml +=
        '<button type="button" class="ov-rep-btn' + (liked ? ' active' : '') + '" data-ov-action="like" data-ov-id="' + safeId + '">Like (' + likes + ')</button>' +
        '<button type="button" class="ov-rep-btn" data-ov-action="share" data-ov-id="' + safeId + '">Share</button>';
    }
    actionsHtml +=
      '<button type="button" class="ov-rep-btn" data-ov-action="export" data-ov-id="' + safeId + '" data-ov-local="' + (isLocal ? '1' : '0') + '">.ovreplay</button>';

    if (isMine) {
      actionsHtml +=
        '<button type="button" class="ov-rep-btn danger" data-ov-action="delete" data-ov-id="' + safeId + '" data-ov-local="' + (isLocal ? '1' : '0') + '">Delete</button>';
    }

    return (
      '<div class="ov-rep-card" data-replay-id="' + safeId + '">' +
        thumbHtml +
        '<div class="ov-rep-card-title">' + safeTitle + '</div>' +
        '<div class="ov-rep-card-meta">' +
          '<span>by ' + safeOwner + '</span>' +
          '<span>' + dur + ' · ' + events + ' ev</span>' +
        '</div>' +
        '<div class="ov-rep-card-meta"><span>' + badges + '</span></div>' +
        (safeDesc ? '<div class="ov-rep-card-desc">' + safeDesc + '</div>' : '') +
        '<div class="ov-tl-group">' + actionsHtml + '</div>' +
      '</div>'
    );
  }

  function openSaveModal(game, replay) {
    var doc = getDocument();
    if (!doc || !replay) return;
    injectStyles();
    var modal = doc.getElementById('ov-replay-save-modal');
    if (modal) modal.remove();

    modal = doc.createElement('div');
    modal.id = 'ov-replay-save-modal';
    modal.className = 'ov-rep-backdrop open';
    modal.innerHTML =
      '<div class="ov-rep-dialog compact">' +
        '<div class="ov-rep-header">' +
          '<h2>Save Build Time-Lapse</h2>' +
          '<button type="button" class="ov-rep-btn" id="ov-save-close">Close</button>' +
        '</div>' +
        '<div class="ov-rep-body">' +
          '<div id="ov-save-summary"></div>' +
          '<label>Title<input type="text" id="ov-save-title" class="ov-rep-input" maxlength="80" value="My Build Time-Lapse" /></label>' +
          '<label>Description<textarea id="ov-save-desc" class="ov-rep-textarea" rows="3" maxlength="280" placeholder="Describe your build..."></textarea></label>' +
          '<label>Visibility<select id="ov-save-vis" class="ov-rep-select">' +
            '<option value="public">Public (Community Browser)</option>' +
            '<option value="unlisted">Unlisted (Share Link Only)</option>' +
            '<option value="private">Private (Only Me)</option>' +
          '</select></label>' +
          '<div id="ov-save-status" style="font-size:12px;color:#93c5fd"></div>' +
          '<div class="ov-tl-group">' +
            '<button type="button" class="ov-rep-btn primary" id="ov-save-cloud">Publish Cloud</button>' +
            '<button type="button" class="ov-rep-btn" id="ov-save-local">Save Local</button>' +
            '<button type="button" class="ov-rep-btn" id="ov-save-export">Download .ovreplay</button>' +
            '<button type="button" class="ov-rep-btn" id="ov-save-preview">Watch Now</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    doc.body.appendChild(modal);

    var summary = doc.getElementById('ov-save-summary');
    if (summary) {
      summary.textContent = 'Duration: ' + formatTimeMs(replay.durationMs) + ' · Block edits: ' + (replay.blocks ? replay.blocks.length : 0) + ' · Poses: ' + (replay.poses ? replay.poses.length : 0);
    }

    function readFields() {
      return {
        title: (doc.getElementById('ov-save-title') && doc.getElementById('ov-save-title').value) || 'Build Time-Lapse',
        description: (doc.getElementById('ov-save-desc') && doc.getElementById('ov-save-desc').value) || '',
        visibility: (doc.getElementById('ov-save-vis') && doc.getElementById('ov-save-vis').value) || 'public'
      };
    }

    var statusEl = doc.getElementById('ov-save-status');
    var closeBtn = doc.getElementById('ov-save-close');
    if (closeBtn) closeBtn.addEventListener('click', function () { modal.remove(); });

    var localBtn = doc.getElementById('ov-save-local');
    if (localBtn) {
      localBtn.addEventListener('click', function () {
        saveLocalReplay(replay, readFields());
        if (statusEl) statusEl.textContent = 'Saved locally!';
        showToastSafe(game, 'Replay saved locally');
      });
    }

    var exportBtn = doc.getElementById('ov-save-export');
    if (exportBtn) {
      exportBtn.addEventListener('click', function () {
        var fields = readFields();
        triggerDownload(exportReplayJSON(replay, fields), fields.title);
      });
    }

    var previewBtn = doc.getElementById('ov-save-preview');
    if (previewBtn) {
      previewBtn.addEventListener('click', function () {
        modal.remove();
        startPlayback(game, replay, { cameraMode: 'orbit' });
      });
    }

    var cloudBtn = doc.getElementById('ov-save-cloud');
    if (cloudBtn) {
      cloudBtn.addEventListener('click', function () {
        var fields = readFields();
        if (statusEl) statusEl.textContent = 'Uploading replay...';
        publishReplay(replay, fields).then(function (res) {
          if (!res.ok || !res.data || !res.data.replay) {
            if (statusEl) statusEl.textContent = res.error || 'Upload failed (sign in required)';
            return;
          }
          var rep = res.data.replay;
          var link = buildShareUrl(rep.id, rep.visibility === 'unlisted' ? rep.shareToken : '');
          if (statusEl) statusEl.textContent = 'Published! Share URL copied.';
          copyToClipboard(link, game);
        });
      });
    }
  }

  function triggerDownload(jsonStr, title) {
    var doc = getDocument();
    var g = getGlobal();
    if (!doc || !g || !g.URL || typeof g.URL.createObjectURL !== 'function') return;
    var safeName = String(title || 'replay').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase().slice(0, 48) || 'replay';
    var blob = new g.Blob([jsonStr], { type: 'application/json' });
    var url = g.URL.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url;
    a.download = safeName + '.ovreplay';
    doc.body.appendChild(a);
    a.click();
    doc.body.removeChild(a);
    setTimeout(function () { try { g.URL.revokeObjectURL(url); } catch (_) {} }, 1000);
  }

  var browserState = {
    game: null,
    tab: 'community', // 'community' | 'mine'
    sort: 'newest',
    query: '',
    community: [],
    myCloud: [],
    likedSet: new Set()
  };

  function closeBrowser() {
    var doc = getDocument();
    if (!doc) return;
    var modal = doc.getElementById('ov-replay-browser-modal');
    if (modal) modal.classList.remove('open');
  }

  function openBrowser(game, options) {
    var doc = getDocument();
    if (!doc) return Promise.resolve();
    injectStyles();
    browserState.game = game || browserState.game;
    if (options && options.tab) browserState.tab = options.tab;

    var modal = doc.getElementById('ov-replay-browser-modal');
    if (!modal) {
      modal = doc.createElement('div');
      modal.id = 'ov-replay-browser-modal';
      modal.className = 'ov-rep-backdrop';
      modal.innerHTML =
        '<div class="ov-rep-dialog">' +
          '<div class="ov-rep-header">' +
            '<h2>Replays &amp; Build Time-Lapses</h2>' +
            '<div class="ov-tl-group">' +
              '<button type="button" class="ov-rep-btn" id="ov-br-import">Import .ovreplay</button>' +
              '<input type="file" id="ov-br-file" accept=".ovreplay,.json" style="display:none" />' +
              '<button type="button" class="ov-rep-btn" id="ov-br-close">Close</button>' +
            '</div>' +
          '</div>' +
          '<div class="ov-rep-body">' +
            '<div class="ov-tl-row">' +
              '<div class="ov-tl-group">' +
                '<button type="button" class="ov-rep-btn" id="ov-br-tab-community">Community Replays</button>' +
                '<button type="button" class="ov-rep-btn" id="ov-br-tab-mine">My Replays</button>' +
              '</div>' +
              '<div class="ov-tl-group">' +
                '<select id="ov-br-sort" class="ov-rep-select" style="width:auto">' +
                  '<option value="newest">Newest</option>' +
                  '<option value="popular">Popular</option>' +
                '</select>' +
                '<input type="text" id="ov-br-search" class="ov-rep-input" style="width:200px" placeholder="Search replays..." />' +
              '</div>' +
            '</div>' +
            '<div id="ov-br-status" style="font-size:12px;color:#94a3b8"></div>' +
            '<div class="ov-rep-grid" id="ov-br-grid"></div>' +
          '</div>' +
        '</div>';
      doc.body.appendChild(modal);

      var closeBtn = doc.getElementById('ov-br-close');
      if (closeBtn) closeBtn.addEventListener('click', closeBrowser);

      var tabComm = doc.getElementById('ov-br-tab-community');
      if (tabComm) tabComm.addEventListener('click', function () { browserState.tab = 'community'; renderBrowserGrid(); });

      var tabMine = doc.getElementById('ov-br-tab-mine');
      if (tabMine) tabMine.addEventListener('click', function () { browserState.tab = 'mine'; renderBrowserGrid(); });

      var sortSel = doc.getElementById('ov-br-sort');
      if (sortSel) {
        sortSel.addEventListener('change', function () {
          browserState.sort = sortSel.value === 'popular' ? 'popular' : 'newest';
          refreshBrowserData();
        });
      }

      var searchIn = doc.getElementById('ov-br-search');
      if (searchIn) {
        searchIn.addEventListener('input', function () {
          browserState.query = searchIn.value || '';
          refreshBrowserData();
        });
      }

      var importBtn = doc.getElementById('ov-br-import');
      var fileIn = doc.getElementById('ov-br-file');
      if (importBtn && fileIn) {
        importBtn.addEventListener('click', function () { fileIn.click(); });
        fileIn.addEventListener('change', function () {
          var f = fileIn.files && fileIn.files[0];
          if (!f) return;
          f.text().then(function (txt) {
            var imported = importReplayJSON(txt);
            saveLocalReplay(imported.replay, { title: imported.title, description: imported.description });
            browserState.tab = 'mine';
            renderBrowserGrid();
            showToastSafe(browserState.game, 'Imported "' + imported.title + '"');
          }).catch(function () {
            showToastSafe(browserState.game, 'Invalid .ovreplay file');
          });
          fileIn.value = '';
        });
      }

      var grid = doc.getElementById('ov-br-grid');
      if (grid) {
        grid.addEventListener('click', handleBrowserGridClick);
      }
    }

    modal.classList.add('open');
    return refreshBrowserData();
  }

  function refreshBrowserData() {
    var doc = getDocument();
    var statusEl = doc && doc.getElementById('ov-br-status');
    if (statusEl) statusEl.textContent = 'Loading replays...';
    return fetchReplays({ sort: browserState.sort, q: browserState.query, limit: 24 }).then(function (res) {
      if (res.ok && res.data) {
        browserState.community = Array.isArray(res.data.replays) ? res.data.replays : [];
        browserState.myCloud = Array.isArray(res.data.myReplays) ? res.data.myReplays : [];
        browserState.likedSet = new Set(Array.isArray(res.data.likedIds) ? res.data.likedIds : []);
        if (statusEl) statusEl.textContent = '';
      } else {
        browserState.community = [];
        browserState.myCloud = [];
        if (statusEl) statusEl.textContent = 'Offline mode: showing local replays only.';
      }
      renderBrowserGrid();
    });
  }

  function renderBrowserGrid() {
    var doc = getDocument();
    if (!doc) return;
    var tabComm = doc.getElementById('ov-br-tab-community');
    var tabMine = doc.getElementById('ov-br-tab-mine');
    if (tabComm) tabComm.classList.toggle('active', browserState.tab === 'community');
    if (tabMine) tabMine.classList.toggle('active', browserState.tab === 'mine');

    var grid = doc.getElementById('ov-br-grid');
    if (!grid) return;

    var items;
    if (browserState.tab === 'mine') {
      var locals = listLocalReplays();
      items = browserState.myCloud.concat(locals);
    } else {
      items = browserState.community;
    }

    if (!items.length) {
      grid.innerHTML = '';
      var empty = doc.createElement('div');
      empty.style.color = '#94a3b8';
      empty.textContent = browserState.tab === 'mine'
        ? 'No replays yet. Press REC to capture a build time-lapse or import a .ovreplay file.'
        : 'No community replays published yet.';
      grid.appendChild(empty);
      return;
    }

    var myCloudIds = new Set(browserState.myCloud.map(function (r) { return r.id; }));
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      html += renderReplayCardHtml(it, {
        isMine: Boolean(it.local || myCloudIds.has(it.id)),
        liked: browserState.likedSet.has(it.id)
      });
    }
    grid.innerHTML = html;
  }

  function findItemInBrowser(id, isLocal) {
    if (isLocal) {
      var locals = listLocalReplays();
      for (var i = 0; i < locals.length; i++) {
        if (locals[i].id === id) return locals[i];
      }
      return null;
    }
    var all = browserState.myCloud.concat(browserState.community);
    for (var j = 0; j < all.length; j++) {
      if (all[j].id === id) return all[j];
    }
    return null;
  }

  function handleBrowserGridClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-ov-action]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-ov-action');
    var id = btn.getAttribute('data-ov-id');
    var isLocal = btn.getAttribute('data-ov-local') === '1';
    var item = findItemInBrowser(id, isLocal);

    if (action === 'play') {
      if (isLocal && item) {
        closeBrowser();
        startPlayback(browserState.game, item, { cameraMode: 'orbit' });
      } else if (id) {
        var token = item && item.shareToken ? item.shareToken : '';
        fetchReplayById(id, token).then(function (res) {
          if (!res.ok || !res.data || !res.data.replay) {
            showToastSafe(browserState.game, (res && res.error) || 'Could not load replay');
            return;
          }
          closeBrowser();
          startPlayback(browserState.game, res.data.replay, { cameraMode: 'orbit', shareToken: token });
        });
      }
    } else if (action === 'like' && id) {
      var likeToken = item && item.shareToken ? item.shareToken : '';
      toggleLike(id, likeToken).then(function (res) {
        if (!res.ok) {
          showToastSafe(browserState.game, res.error || 'Sign in to like replays');
          return;
        }
        refreshBrowserData();
      });
    } else if (action === 'share' && id) {
      var shareUrl = buildShareUrl(id, item && item.visibility === 'unlisted' ? item.shareToken : '');
      copyToClipboard(shareUrl, browserState.game);
    } else if (action === 'export' && id) {
      if (isLocal && item) {
        decompressReplayAsync(item.payload, item.payloadEncoding).then(function (dec) {
          triggerDownload(exportReplayJSON(dec, item), item.title);
        });
      } else {
        var expToken = item && item.shareToken ? item.shareToken : '';
        fetchReplayById(id, expToken).then(function (res) {
          if (res.ok && res.data && res.data.replay) {
            var r = res.data.replay;
            decompressReplayAsync(r.payload, r.payloadEncoding).then(function (dec) {
              triggerDownload(exportReplayJSON(dec, r), r.title);
            });
          }
        });
      }
    } else if (action === 'delete' && id) {
      if (isLocal) {
        deleteLocalReplay(id);
        renderBrowserGrid();
      } else {
        deleteCloudReplay(id).then(function (res) {
          if (!res.ok) {
            showToastSafe(browserState.game, res.error || 'Delete failed');
            return;
          }
          refreshBrowserData();
        });
      }
    }
  }

  // ===========================================================================
  // Public API Export: MC.Replays
  // ===========================================================================

  MC.Replays = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    POSE_SAMPLE_HZ: POSE_SAMPLE_HZ,
    MAX_EVENTS: MAX_EVENTS,
    MAX_STREAM_BYTES: MAX_STREAM_BYTES,
    SPEED_RATES: SPEED_RATES,
    CAMERA_MODES: CAMERA_MODES,
    LOCAL_STORAGE_KEY: LOCAL_STORAGE_KEY,

    configure: function (opts) {
      if (!opts || typeof opts !== 'object') return;
      if (opts.apiBase !== undefined) config.apiBase = String(opts.apiBase || '');
      if (opts.fetchFn !== undefined) config.fetchFn = opts.fetchFn;
      if (opts.getAuthToken !== undefined) config.getAuthToken = opts.getAuthToken;
      if (opts.preferGzip !== undefined) config.preferGzip = Boolean(opts.preferGzip);
    },

    // Recorder
    startRecording: startRecording,
    stopRecording: stopRecording,
    recordBlockChange: recordBlockChange,
    isRecording: function () { return rec.active; },
    getRecordingStatus: function () {
      return {
        active: rec.active,
        elapsedMs: Math.round(rec.elapsedMs),
        poseCount: rec.poses.length,
        blockCount: rec.blocks.length,
        eventCount: getTotalRecEvents(),
        estimatedBytes: rec.estimatedBytes,
        cappedOut: rec.cappedOut
      };
    },
    getLastRecordedReplay: function () { return lastRecordedReplay; },

    // Playback & Time-Lapse Engine
    startPlayback: startPlayback,
    stopPlayback: stopPlayback,
    seek: seek,
    setSpeed: setSpeed,
    setPaused: setPaused,
    togglePause: togglePause,
    setLoop: setLoop,
    setCameraMode: setCameraMode,
    addKeyframe: addKeyframe,
    clearKeyframes: clearKeyframes,
    setUseKeyframes: setUseKeyframes,
    getKeyframes: function () { return pb.keyframes.slice(); },
    interpolateKeyframes: interpolateKeyframes,
    getActorState: getActorState,
    getCameraState: function () { return Object.assign({ mode: pb.cameraMode, useKeyframes: pb.useKeyframes }, pb.cam); },
    getRenderOverride: getRenderOverride,
    isPlaying: function () { return pb.active; },
    getPlaybackStatus: function () {
      return {
        active: pb.active,
        playTimeMs: Math.round(pb.playTimeMs),
        durationMs: pb.durationMs,
        paused: pb.paused,
        loop: pb.loop,
        speed: pb.speed,
        cameraMode: pb.cameraMode,
        useKeyframes: pb.useKeyframes,
        keyframeCount: pb.keyframes.length,
        blockCursor: pb.blockCursor
      };
    },

    // Unified per-frame tick (recording or playback)
    tick: tick,

    // Compact Serializer / Compression
    serializeReplay: serializeReplay,
    deserializeReplay: deserializeReplay,
    compressReplayAsync: compressReplayAsync,
    decompressReplayAsync: decompressReplayAsync,

    // Cloud & Local Persistence + Sharing + Export/Import
    publishReplay: publishReplay,
    fetchReplays: fetchReplays,
    fetchReplayById: fetchReplayById,
    toggleLike: toggleLike,
    deleteCloudReplay: deleteCloudReplay,
    saveLocalReplay: saveLocalReplay,
    listLocalReplays: listLocalReplays,
    deleteLocalReplay: deleteLocalReplay,
    exportReplayJSON: exportReplayJSON,
    importReplayJSON: importReplayJSON,
    buildShareUrl: buildShareUrl,
    checkUrlForReplay: checkUrlForReplay,

    // UI Modals & Safe Rendering
    openBrowser: openBrowser,
    closeBrowser: closeBrowser,
    openSaveModal: openSaveModal,
    escHtml: escHtml,
    isSafeRasterDataUrl: isSafeRasterDataUrl,
    renderReplayCardHtml: renderReplayCardHtml
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
