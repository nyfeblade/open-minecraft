(function (MC) {
  'use strict';

  var SCHEMA_VERSION = 1;
  var POSE_SAMPLE_HZ = 15;
  var POSE_INTERVAL_MS = 1000 / POSE_SAMPLE_HZ;
  var MOB_SAMPLE_HZ = 10;
  var MOB_INTERVAL_MS = 1000 / MOB_SAMPLE_HZ;
  var MOB_RECORD_RADIUS = 48;
  var MOB_DESPAWN_RADIUS = 54;
  var MAX_EVENTS = 50000;
  var MAX_MOB_EVENTS = 25000;
  var MAX_SOUND_EVENTS = 16000;
  var MAX_SOUNDS_PER_TICK = 8;
  var SOUND_DEDUPE_MS = 35;
  var MAX_STREAM_BYTES = 4 * 1024 * 1024; // 4 MiB client recording & serialization cap
  var MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024; // 16 MiB gunzip safety ceiling
  var MAX_THUMB_BYTES = 65536;
  var LOCAL_STORAGE_KEY = 'openvoxel_replays_v1';
  var MAX_LOCAL_REPLAYS = 15;
  var STYLE_ID = 'ov-replays-styles-v1';

  var SPEED_RATES = Object.freeze([0.25, 0.5, 1, 1.5, 2, 4, 8, 16]);
  var VIDEO_SPEED_OPTIONS = Object.freeze([0.5, 1, 1.5, 2, 4, 8, 16]);
  var CAMERA_MODES = Object.freeze(['pov', 'follow', 'orbit', 'freecam']);
  var CAMERA_LABELS = Object.freeze({
    pov: 'POV',
    follow: '3rd Person',
    orbit: 'Orbit',
    freecam: '3D Freecam'
  });
  var AUTO_HIDE_DELAY_MS = 2500;
  var HUD_HIDE_IDS = Object.freeze([
    'hud',
    'hud-top-left',
    'mini-hud',
    'fps-counter-hud',
    'crosshair',
    'crosshair-cooldown',
    'bow-reticle',
    'hotbar',
    'status-bars',
    'hud-bottom',
    'chat-wrap',
    'boss-bar',
    'status-effects-hud',
    'f3-overlay',
    'world-labels-layer',
    'adv-toast-container',
    'underwater-overlay',
    'lava-overlay',
    'damage-vignette',
    'portal-overlay',
    'sleep-overlay',
    'minimap',
    'ov-room-hud-pill',
    'ov-minigame-hud',
    'title-screen',
    'singleplayer-screen',
    'pause-screen'
  ]);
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

  function formatDurationBadge(ms) {
    var totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    var mins = Math.floor(totalSec / 60);
    var secs = totalSec % 60;
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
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
    var mobEvents = Array.isArray(replay.mobEvents) ? replay.mobEvents : (Array.isArray(replay.mobs) ? replay.mobs : []);
    var sounds = Array.isArray(replay.sounds) ? replay.sounds : [];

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

    function normalizeArmor4(arr) {
      if (!Array.isArray(arr)) return [0, 0, 0, 0];
      return [
        (arr[0] && typeof arr[0] === 'object' ? (Number(arr[0].id) || 0) : (Number(arr[0]) || 0)) & 65535,
        (arr[1] && typeof arr[1] === 'object' ? (Number(arr[1].id) || 0) : (Number(arr[1]) || 0)) & 65535,
        (arr[2] && typeof arr[2] === 'object' ? (Number(arr[2].id) || 0) : (Number(arr[2]) || 0)) & 65535,
        (arr[3] && typeof arr[3] === 'object' ? (Number(arr[3].id) || 0) : (Number(arr[3]) || 0)) & 65535
      ];
    }

    // Delta-quantized + RLE pose stream
    // Base tuple (v1 compatible): [dt, dx, dy, dz, dyaw, dpitch, heldId, swingQ, flags, skinIdx(, offhandId(, [helm,chest,legs,boots]))]
    // Repeated identical zero-delta intervals compress as [-runCount, dt]
    var poseStream = [];
    var prevT = 0;
    var prevQx = 0, prevQy = 0, prevQz = 0, prevQyaw = 0, prevQpitch = 0;
    var prevHeld = 0, prevSwing = 0, prevFlags = 0, prevSkin = 0;
    var prevOffhand = 0;
    var prevArmor = [0, 0, 0, 0];

    for (var i = 0; i < poses.length && i < MAX_EVENTS; i++) {
      var p = poses[i];
      var t = Math.max(prevT, Math.round(Number(p.t) || 0));
      var qx = Math.round((Number(p.x) || 0) * 100);
      var qy = Math.round((Number(p.y) || 0) * 100);
      var qz = Math.round((Number(p.z) || 0) * 100);
      var qyaw = Math.round((Number(p.yaw) || 0) * 1000);
      var qpitch = Math.round((Number(p.pitch) || 0) * 1000);
      var held = (p.heldItem && typeof p.heldItem === 'object' ? (Number(p.heldItem.id) || 0) : (Number(p.heldItem) || 0)) & 65535;
      var offhand = (p.offhandItem && typeof p.offhandItem === 'object' ? (Number(p.offhandItem.id) || 0) : (Number(p.offhandItem) || 0)) & 65535;
      var armor4 = normalizeArmor4(p.armor);
      var swing = clamp(Math.round((Number(p.swing) || 0) * 100), 0, 100);
      var airborne = (p.grounded === false || p.onGround === false) && !p.fly;
      var flags = (p.sneak ? 1 : 0) |
        (p.sprint ? 2 : 0) |
        (p.fly ? 4 : 0) |
        (airborne ? 8 : 0) |
        (p.blocking ? 16 : 0) |
        (p.gliding ? 32 : 0);
      var skIdx = getSkinIdx(p.skin || header.skin || 'steve');

      var dt = t - prevT;
      var dx = qx - prevQx;
      var dy = qy - prevQy;
      var dz = qz - prevQz;
      var dyaw = qyaw - prevQyaw;
      var dpitch = qpitch - prevQpitch;
      var offChanged = offhand !== prevOffhand;
      var armorChanged = armor4[0] !== prevArmor[0] || armor4[1] !== prevArmor[1] || armor4[2] !== prevArmor[2] || armor4[3] !== prevArmor[3];

      if (i > 0 && dx === 0 && dy === 0 && dz === 0 && dyaw === 0 && dpitch === 0 &&
          held === prevHeld && swing === prevSwing && flags === prevFlags && skIdx === prevSkin &&
          !offChanged && !armorChanged) {
        // RLE merge idle pose ticks
        var lastEntry = poseStream[poseStream.length - 1];
        if (Array.isArray(lastEntry) && lastEntry.length === 2 && lastEntry[0] < 0) {
          lastEntry[0] -= 1;
          lastEntry[1] += dt;
        } else {
          poseStream.push([-1, dt]);
        }
      } else {
        var poseTuple = [dt, dx, dy, dz, dyaw, dpitch, held, swing, flags, skIdx];
        if (armorChanged) {
          poseTuple.push(offhand, armor4);
        } else if (offChanged) {
          poseTuple.push(offhand);
        }
        poseStream.push(poseTuple);
      }

      prevT = t;
      prevQx = qx; prevQy = qy; prevQz = qz;
      prevQyaw = qyaw; prevQpitch = qpitch;
      prevHeld = held; prevSwing = swing; prevFlags = flags; prevSkin = skIdx;
      prevOffhand = offhand;
      prevArmor = armor4;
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

    // Delta-encoded mob stream (optional, v1 backwards-compatible)
    // op: 1=spawn [dt,1,id,typeIdx,qx,qy,qz,qyaw,qpitch,hurtQ,flags,varIdx]
    //     0=move  [dt,0,id,dx,dy,dz,dyaw,dpitch,hurtQ,flags]
    //     2=despawn [dt,2,id]
    //     3=death [dt,3,id,dx,dy,dz,dyaw]
    var mobTypes = [];
    var mobTypeIdxMap = Object.create(null);
    function getMobTypeIdx(name) {
      var s = String(name || 'pig').toLowerCase().slice(0, 32);
      if (mobTypeIdxMap[s] === undefined) {
        mobTypeIdxMap[s] = mobTypes.length;
        mobTypes.push(s);
      }
      return mobTypeIdxMap[s];
    }
    var mobVariants = [''];
    var mobVarIdxMap = Object.create(null);
    mobVarIdxMap[''] = 0;
    function getMobVarIdx(v) {
      var s = v ? String(v).slice(0, 24) : '';
      if (mobVarIdxMap[s] === undefined) {
        mobVarIdxMap[s] = mobVariants.length;
        mobVariants.push(s);
      }
      return mobVarIdxMap[s];
    }

    var mobStream = [];
    var mt = 0;
    var mobPrevById = Object.create(null);
    for (var mi = 0; mi < mobEvents.length && mi < MAX_MOB_EVENTS; mi++) {
      var me = mobEvents[mi];
      if (!me || typeof me !== 'object') continue;
      var mTime = Math.max(mt, Math.round(Number(me.t) || 0));
      var mdt = mTime - mt;
      var mId = Number(me.id) | 0;
      var opStr = me.op || 'move';
      if (opStr === 'despawn' || opStr === 2) {
        mobStream.push([mdt, 2, mId]);
        delete mobPrevById[mId];
      } else if (opStr === 'death' || opStr === 3) {
        var prevD = mobPrevById[mId] || { qx: 0, qy: 0, qz: 0, qyaw: 0 };
        var dqx = typeof me.x === 'number' ? Math.round(me.x * 100) : prevD.qx;
        var dqy = typeof me.y === 'number' ? Math.round(me.y * 100) : prevD.qy;
        var dqz = typeof me.z === 'number' ? Math.round(me.z * 100) : prevD.qz;
        var dqyaw = typeof me.yaw === 'number' ? Math.round(me.yaw * 1000) : prevD.qyaw;
        mobStream.push([mdt, 3, mId, dqx - prevD.qx, dqy - prevD.qy, dqz - prevD.qz, dqyaw - prevD.qyaw]);
        mobPrevById[mId] = { qx: dqx, qy: dqy, qz: dqz, qyaw: dqyaw, qpitch: prevD.qpitch || 0 };
      } else if (opStr === 'spawn' || opStr === 1 || !mobPrevById[mId]) {
        var sqx = Math.round((Number(me.x) || 0) * 100);
        var sqy = Math.round((Number(me.y) || 0) * 100);
        var sqz = Math.round((Number(me.z) || 0) * 100);
        var sqyaw = Math.round((Number(me.yaw) || 0) * 1000);
        var sqpitch = Math.round((Number(me.pitch) || 0) * 1000);
        var shurt = clamp(Math.round((Number(me.hurtTime) || 0) * 100), 0, 100);
        var sflags = (Number(me.flags) || 0) & 255;
        var tIdx = getMobTypeIdx(me.type);
        var vIdx = getMobVarIdx(me.variant);
        var spTuple = [mdt, 1, mId, tIdx, sqx, sqy, sqz, sqyaw, sqpitch, shurt, sflags];
        if (vIdx > 0) spTuple.push(vIdx);
        mobStream.push(spTuple);
        mobPrevById[mId] = { qx: sqx, qy: sqy, qz: sqz, qyaw: sqyaw, qpitch: sqpitch };
      } else {
        var prevM = mobPrevById[mId];
        var mqx = Math.round((Number(me.x) || 0) * 100);
        var mqy = Math.round((Number(me.y) || 0) * 100);
        var mqz = Math.round((Number(me.z) || 0) * 100);
        var mqyaw = Math.round((Number(me.yaw) || 0) * 1000);
        var mqpitch = Math.round((Number(me.pitch) || 0) * 1000);
        var mhurt = clamp(Math.round((Number(me.hurtTime) || 0) * 100), 0, 100);
        var mflags = (Number(me.flags) || 0) & 255;
        mobStream.push([
          mdt, 0, mId,
          mqx - prevM.qx, mqy - prevM.qy, mqz - prevM.qz,
          mqyaw - prevM.qyaw, mqpitch - prevM.qpitch,
          mhurt, mflags
        ]);
        prevM.qx = mqx; prevM.qy = mqy; prevM.qz = mqz;
        prevM.qyaw = mqyaw; prevM.qpitch = mqpitch;
      }
      mt = mTime;
    }

    // Delta-encoded sound stream (optional, v1 backwards-compatible)
    // [dt, sfxIdx(, qx10, qy10, qz10(, metaObj))]
    var sfxTable = [];
    var sfxIdxMap = Object.create(null);
    function getSfxIdx(name) {
      var s = String(name || '').slice(0, 48);
      if (sfxIdxMap[s] === undefined) {
        sfxIdxMap[s] = sfxTable.length;
        sfxTable.push(s);
      }
      return sfxIdxMap[s];
    }
    var soundStream = [];
    var st = 0;
    for (var si = 0; si < sounds.length && si < MAX_SOUND_EVENTS; si++) {
      var snd = sounds[si];
      if (!snd || !snd.sfx) continue;
      var sTime = Math.max(st, Math.round(Number(snd.t) || 0));
      var sdt = sTime - st;
      var sIdx = getSfxIdx(snd.sfx);
      var hasPos = typeof snd.x === 'number' && isFinite(snd.x) && typeof snd.y === 'number' && isFinite(snd.y) && typeof snd.z === 'number' && isFinite(snd.z);
      var hasMeta = Boolean(snd.meta && typeof snd.meta === 'object' && Object.keys(snd.meta).length > 0);
      if (hasMeta) {
        soundStream.push([
          sdt, sIdx,
          hasPos ? Math.round(snd.x * 10) : null,
          hasPos ? Math.round(snd.y * 10) : null,
          hasPos ? Math.round(snd.z * 10) : null,
          snd.meta
        ]);
      } else if (hasPos) {
        soundStream.push([sdt, sIdx, Math.round(snd.x * 10), Math.round(snd.y * 10), Math.round(snd.z * 10)]);
      } else {
        soundStream.push([sdt, sIdx]);
      }
      st = sTime;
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
    if (mobStream.length > 0) {
      packed.mt = mobTypes;
      if (mobVariants.length > 1) packed.mv = mobVariants;
      packed.m = mobStream;
    }
    if (soundStream.length > 0) {
      packed.st = sfxTable;
      packed.s = soundStream;
    }

    var jsonStr = JSON.stringify(packed);
    var bytes = utf8ByteLength(jsonStr);
    if (bytes > MAX_STREAM_BYTES) {
      throw new RangeError('Serialized replay exceeds 4 MiB stream limit (' + bytes + ' bytes)');
    }
    return {
      encoding: 'rle-json',
      data: jsonStr,
      bytes: bytes,
      eventCount: poses.length + blocks.length + envEvents.length + mobEvents.length + sounds.length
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
      var expPoses = Array.isArray(obj.poses) ? obj.poses.slice(0, MAX_EVENTS) : [];
      var expBlocks = obj.blocks.slice(0, MAX_EVENTS);
      var expEnv = Array.isArray(obj.envEvents) ? obj.envEvents.slice(0, 4096) : [];
      var expMobs = Array.isArray(obj.mobEvents) ? obj.mobEvents.slice(0, MAX_MOB_EVENTS)
        : (Array.isArray(obj.mobs) ? obj.mobs.slice(0, MAX_MOB_EVENTS) : []);
      var expSounds = Array.isArray(obj.sounds) ? obj.sounds.slice(0, MAX_SOUND_EVENTS) : [];
      return {
        version: SCHEMA_VERSION,
        header: Object.assign({}, obj.header),
        durationMs: Math.max(0, Math.round(Number(obj.durationMs) || 0)),
        poses: expPoses,
        blocks: expBlocks,
        envEvents: expEnv,
        keyframes: Array.isArray(obj.keyframes) ? obj.keyframes.slice(0, 512) : [],
        mobEvents: expMobs,
        sounds: expSounds,
        eventCount: expPoses.length + expBlocks.length + expEnv.length + expMobs.length + expSounds.length,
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

    // Decode delta-RLE poses (backwards-compatible with 10-element v1 tuples)
    var poseStream = Array.isArray(obj.p) ? obj.p : [];
    var poses = [];
    var pt = 0, pqx = 0, pqy = 0, pqz = 0, pqyaw = 0, pqpitch = 0;
    var pHeld = 0, pOffhand = 0, pArmor = [0, 0, 0, 0], pSwing = 0, pFlags = 0, pSkinIdx = 0;
    for (var i = 0; i < poseStream.length && poses.length < MAX_EVENTS; i++) {
      var entry = poseStream[i];
      if (!Array.isArray(entry)) continue;
      if (entry.length === 2 && entry[0] < 0) {
        var runCount = Math.min(10000, -entry[0]);
        var totalDt = Math.max(0, Number(entry[1]) || 0);
        pt += totalDt;
        if (poses.length < MAX_EVENTS && runCount > 0) {
          var rFly = Boolean(pFlags & 4);
          var rAir = Boolean(pFlags & 8);
          poses.push({
            t: pt,
            x: pqx / 100,
            y: pqy / 100,
            z: pqz / 100,
            yaw: pqyaw / 1000,
            pitch: pqpitch / 1000,
            heldItem: pHeld,
            offhandItem: pOffhand,
            armor: pArmor.slice(),
            swing: pSwing / 100,
            sneak: Boolean(pFlags & 1),
            sprint: Boolean(pFlags & 2),
            fly: rFly,
            grounded: !rFly && !rAir,
            blocking: Boolean(pFlags & 16),
            gliding: Boolean(pFlags & 32),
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
      if (entry.length >= 11) {
        pOffhand = (Number(entry[10]) || 0) & 65535;
      }
      if (entry.length >= 12 && Array.isArray(entry[11])) {
        pArmor = [
          (Number(entry[11][0]) || 0) & 65535,
          (Number(entry[11][1]) || 0) & 65535,
          (Number(entry[11][2]) || 0) & 65535,
          (Number(entry[11][3]) || 0) & 65535
        ];
      }
      var isFly = Boolean(pFlags & 4);
      var isAir = Boolean(pFlags & 8);
      poses.push({
        t: pt,
        x: pqx / 100,
        y: pqy / 100,
        z: pqz / 100,
        yaw: pqyaw / 1000,
        pitch: pqpitch / 1000,
        heldItem: pHeld,
        offhandItem: pOffhand,
        armor: pArmor.slice(),
        swing: pSwing / 100,
        sneak: Boolean(pFlags & 1),
        sprint: Boolean(pFlags & 2),
        fly: isFly,
        grounded: !isFly && !isAir,
        blocking: Boolean(pFlags & 16),
        gliding: Boolean(pFlags & 32),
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

    // Decode delta mob events (optional; absent in v1 replays)
    var mobTypes = Array.isArray(obj.mt) ? obj.mt : [];
    var mobVariants = Array.isArray(obj.mv) ? obj.mv : [''];
    var mobStream = Array.isArray(obj.m) ? obj.m : [];
    var mobEvents = [];
    var mTimeDec = 0;
    var mobDecState = Object.create(null);
    for (var mi = 0; mi < mobStream.length && mobEvents.length < MAX_MOB_EVENTS; mi++) {
      var me = mobStream[mi];
      if (!Array.isArray(me) || me.length < 3) continue;
      mTimeDec += Math.max(0, Number(me[0]) || 0);
      var mOp = Number(me[1]) | 0;
      var mId = Number(me[2]) | 0;
      if (mOp === 2) {
        mobEvents.push({ t: mTimeDec, op: 'despawn', id: mId });
        delete mobDecState[mId];
      } else if (mOp === 3) {
        var dSt = mobDecState[mId] || { type: 'pig', variant: null, qx: 0, qy: 0, qz: 0, qyaw: 0, qpitch: 0 };
        dSt.qx += Number(me[3]) || 0;
        dSt.qy += Number(me[4]) || 0;
        dSt.qz += Number(me[5]) || 0;
        dSt.qyaw += Number(me[6]) || 0;
        mobEvents.push({
          t: mTimeDec,
          op: 'death',
          id: mId,
          type: dSt.type,
          x: dSt.qx / 100,
          y: dSt.qy / 100,
          z: dSt.qz / 100,
          yaw: dSt.qyaw / 1000
        });
      } else if (mOp === 1) {
        if (me.length < 11) continue;
        var mType = String(mobTypes[Number(me[3]) | 0] || 'pig').slice(0, 32);
        var sqx = Number(me[4]) || 0;
        var sqy = Number(me[5]) || 0;
        var sqz = Number(me[6]) || 0;
        var sqyaw = Number(me[7]) || 0;
        var sqpitch = Number(me[8]) || 0;
        var shurt = clamp((Number(me[9]) || 0) / 100, 0, 1);
        var sflags = (Number(me[10]) || 0) & 255;
        var svar = (me.length >= 12 && mobVariants[Number(me[11]) | 0]) ? String(mobVariants[Number(me[11]) | 0]) : null;
        mobDecState[mId] = { type: mType, variant: svar, qx: sqx, qy: sqy, qz: sqz, qyaw: sqyaw, qpitch: sqpitch };
        mobEvents.push({
          t: mTimeDec,
          op: 'spawn',
          id: mId,
          type: mType,
          variant: svar,
          x: sqx / 100,
          y: sqy / 100,
          z: sqz / 100,
          yaw: sqyaw / 1000,
          pitch: sqpitch / 1000,
          hurtTime: shurt,
          flags: sflags
        });
      } else if (mOp === 0) {
        if (me.length < 10) continue;
        var stM = mobDecState[mId];
        if (!stM) continue;
        stM.qx += Number(me[3]) || 0;
        stM.qy += Number(me[4]) || 0;
        stM.qz += Number(me[5]) || 0;
        stM.qyaw += Number(me[6]) || 0;
        stM.qpitch += Number(me[7]) || 0;
        mobEvents.push({
          t: mTimeDec,
          op: 'move',
          id: mId,
          type: stM.type,
          variant: stM.variant,
          x: stM.qx / 100,
          y: stM.qy / 100,
          z: stM.qz / 100,
          yaw: stM.qyaw / 1000,
          pitch: stM.qpitch / 1000,
          hurtTime: clamp((Number(me[8]) || 0) / 100, 0, 1),
          flags: (Number(me[9]) || 0) & 255
        });
      }
    }

    // Decode delta sound events (optional; absent in v1 replays)
    var sfxTable = Array.isArray(obj.st) ? obj.st : [];
    var soundStream = Array.isArray(obj.s) ? obj.s : [];
    var sounds = [];
    var sTimeDec = 0;
    for (var si = 0; si < soundStream.length && sounds.length < MAX_SOUND_EVENTS; si++) {
      var se = soundStream[si];
      if (!Array.isArray(se) || se.length < 2) continue;
      sTimeDec += Math.max(0, Number(se[0]) || 0);
      var sfxName = String(sfxTable[Number(se[1]) | 0] || '').slice(0, 48);
      if (!sfxName) continue;
      var hasPos = se.length >= 5 && typeof se[2] === 'number' && typeof se[3] === 'number' && typeof se[4] === 'number';
      var sMeta = (se.length >= 6 && se[5] && typeof se[5] === 'object' && !Array.isArray(se[5])) ? se[5] : null;
      sounds.push({
        t: sTimeDec,
        sfx: sfxName,
        x: hasPos ? se[2] / 10 : null,
        y: hasPos ? se[3] / 10 : null,
        z: hasPos ? se[4] / 10 : null,
        meta: sMeta
      });
    }

    var durationMs = Math.max(0, Math.round(Number(obj.dur) || 0), pt, bt, mTimeDec, sTimeDec);
    return {
      version: SCHEMA_VERSION,
      header: header,
      durationMs: durationMs,
      poses: poses,
      blocks: blocks,
      envEvents: envEvents,
      keyframes: keyframes,
      mobEvents: mobEvents,
      sounds: sounds,
      eventCount: poses.length + blocks.length + envEvents.length + mobEvents.length + sounds.length,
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
    mobAccumMs: 0,
    hudAccumMs: 0,
    poses: [],
    blocks: [],
    envEvents: [],
    keyframes: [],
    mobEvents: [],
    sounds: [],
    activeMobs: Object.create(null),
    lastSoundByKey: Object.create(null),
    lastPoseQuant: null,
    lastEnvDayTime: 0,
    lastEnvWeather: 'clear',
    estimatedBytes: 0,
    cappedOut: false,
    origSetBlock: null,
    hookedWorld: null,
    lastRecordedBlockSig: ''
  };

  function readSlotId(slot) {
    if (!slot) return 0;
    if (typeof slot === 'number') return (slot | 0) & 65535;
    if (typeof slot === 'object' && slot.id) return (Number(slot.id) | 0) & 65535;
    return 0;
  }

  function readPlayerPoseSnapshot(game, tMs) {
    var pl = game && game.player ? game.player : null;
    var heldId = 0;
    var offhandId = 0;
    var armorIds = [0, 0, 0, 0];
    if (pl) {
      var inv = pl.inventory || null;
      if (inv) {
        if (typeof inv.getSelected === 'function') {
          heldId = readSlotId(inv.getSelected());
        } else if (typeof inv.getSelectedItem === 'function') {
          heldId = readSlotId(inv.getSelectedItem());
        } else {
          var selIdx = inv.selectedSlot !== undefined ? inv.selectedSlot : (inv.selectedHotbar || 0);
          if (inv.hotbar && inv.hotbar[selIdx]) heldId = readSlotId(inv.hotbar[selIdx]);
          else if (inv.slots && inv.slots[selIdx]) heldId = readSlotId(inv.slots[selIdx]);
        }
        if (typeof inv.getOffhand === 'function') {
          offhandId = readSlotId(inv.getOffhand());
        } else if (inv.offhand) {
          offhandId = readSlotId(inv.offhand);
        }
        if (Array.isArray(inv.armor)) {
          armorIds = [
            readSlotId(inv.armor[0]),
            readSlotId(inv.armor[1]),
            readSlotId(inv.armor[2]),
            readSlotId(inv.armor[3])
          ];
        }
      }
      if (!heldId) {
        if (pl.heldItem && typeof pl.heldItem === 'object') heldId = readSlotId(pl.heldItem);
        else if (typeof pl.heldItemId === 'number') heldId = (pl.heldItemId | 0) & 65535;
        else if (typeof pl.heldItem === 'number') heldId = (pl.heldItem | 0) & 65535;
      }
      if (!offhandId) {
        if (pl.offhandItem) offhandId = readSlotId(pl.offhandItem);
        else if (pl.offhand) offhandId = readSlotId(pl.offhand);
        else if (typeof pl.offhandItemId === 'number') offhandId = (pl.offhandItemId | 0) & 65535;
      }
      if (armorIds[0] === 0 && armorIds[1] === 0 && armorIds[2] === 0 && armorIds[3] === 0 && Array.isArray(pl.armor)) {
        armorIds = [
          readSlotId(pl.armor[0]),
          readSlotId(pl.armor[1]),
          readSlotId(pl.armor[2]),
          readSlotId(pl.armor[3])
        ];
      }
    }
    var skin = (pl && (pl.skin || pl.playerSkin)) || (game && game.settings && game.settings.playerSkin) || 'steve';
    var swing = 0;
    if (pl) {
      if (typeof pl.swingProgress === 'number') swing = pl.swingProgress;
      else if (typeof pl.attackAnim === 'number') swing = pl.attackAnim;
      else if (typeof pl.armSwing === 'number') swing = pl.armSwing;
    }
    var flying = Boolean(pl && pl.flying);
    var grounded = pl && typeof pl.onGround === 'boolean'
      ? pl.onGround
      : (pl && typeof pl.grounded === 'boolean' ? pl.grounded : !flying);
    return {
      t: Math.max(0, Math.round(tMs)),
      x: pl && typeof pl.x === 'number' ? pl.x : 0.5,
      y: pl && typeof pl.y === 'number' ? pl.y : 65,
      z: pl && typeof pl.z === 'number' ? pl.z : 0.5,
      yaw: pl && typeof pl.yaw === 'number' ? pl.yaw : 0,
      pitch: pl && typeof pl.pitch === 'number' ? pl.pitch : 0,
      heldItem: heldId & 65535,
      offhandItem: offhandId & 65535,
      armor: armorIds,
      swing: clamp(swing, 0, 1),
      sneak: Boolean(pl && (pl.sneaking || pl.crouching)),
      sprint: Boolean(pl && pl.sprinting),
      fly: flying,
      grounded: grounded,
      blocking: Boolean(pl && pl.isBlocking),
      gliding: Boolean(pl && pl.gliding),
      skin: String(skin).slice(0, 48)
    };
  }

  function poseQuantKey(p) {
    var a = Array.isArray(p.armor) ? p.armor : [0, 0, 0, 0];
    return [
      Math.round(p.x * 100),
      Math.round(p.y * 100),
      Math.round(p.z * 100),
      Math.round(p.yaw * 1000),
      Math.round(p.pitch * 1000),
      p.heldItem,
      p.offhandItem || 0,
      a[0] || 0, a[1] || 0, a[2] || 0, a[3] || 0,
      Math.round(p.swing * 100),
      (p.sneak ? 1 : 0) | (p.sprint ? 2 : 0) | (p.fly ? 4 : 0) | (p.grounded === false && !p.fly ? 8 : 0) | (p.blocking ? 16 : 0) | (p.gliding ? 32 : 0),
      p.skin
    ].join('|');
  }

  function readMobFlags(m) {
    return ((m.isBaby || m.baby) ? 1 : 0) |
      (m.sheared ? 2 : 0) |
      (m.tamed ? 4 : 0) |
      (m.sitting ? 8 : 0) |
      (m.fusing ? 16 : 0) |
      ((m.dying || m.dead || m.alive === false) ? 32 : 0) |
      (m.charging ? 64 : 0) |
      (m.saddled ? 128 : 0);
  }

  function readMobHurt(m) {
    if (typeof m.hurtTime === 'number' && m.hurtTime > 0) return clamp(m.hurtTime > 1 ? m.hurtTime / 10 : m.hurtTime, 0, 1);
    if (typeof m.hurtTimer === 'number' && m.hurtTimer > 0) return clamp(m.hurtTimer / 0.35, 0, 1);
    if (typeof m.hurtFlash === 'number' && m.hurtFlash > 0) return clamp(m.hurtFlash, 0, 1);
    return 0;
  }

  function sampleNearbyMobs(game, tMs) {
    if (!rec.active || !game) return;
    if (rec.mobEvents.length >= MAX_MOB_EVENTS || rec.estimatedBytes >= MAX_STREAM_BYTES - 2048) return;
    var mobs = (game.entities && Array.isArray(game.entities.mobs)) ? game.entities.mobs : (Array.isArray(game.mobs) ? game.mobs : null);
    if (!mobs) return;

    var pl = game.player;
    var px = pl && typeof pl.x === 'number' ? pl.x : 0;
    var pz = pl && typeof pl.z === 'number' ? pl.z : 0;
    var rSq = MOB_RECORD_RADIUS * MOB_RECORD_RADIUS;
    var despawnSq = MOB_DESPAWN_RADIUS * MOB_DESPAWN_RADIUS;
    var timeMs = Math.max(0, Math.round(tMs));

    var seenIds = Object.create(null);
    for (var i = 0; i < mobs.length; i++) {
      var m = mobs[i];
      if (!m || m.removed || m.id === undefined || m.id === null) continue;
      if (typeof m.x !== 'number' || typeof m.y !== 'number' || typeof m.z !== 'number') continue;

      var id = Number(m.id) | 0;
      var dx = m.x - px;
      var dz = m.z - pz;
      var distSq = dx * dx + dz * dz;
      var prev = rec.activeMobs[id];

      // Hysteresis: spawn within 48 blocks, keep tracking until > 54 blocks away
      if (!prev && distSq > rSq) continue;
      if (prev && distSq > despawnSq) continue;

      var isDead = Boolean(m.dying || m.dead || m.alive === false);
      if (isDead) {
        if (prev && !prev.dead) {
          seenIds[id] = true;
          prev.dead = true;
          if (rec.mobEvents.length < MAX_MOB_EVENTS) {
            rec.mobEvents.push({
              t: timeMs,
              op: 'death',
              id: id,
              type: prev.type,
              x: m.x,
              y: m.y,
              z: m.z,
              yaw: typeof m.yaw === 'number' ? m.yaw : 0
            });
            rec.estimatedBytes += 28;
          }
        }
        continue;
      }

      seenIds[id] = true;
      var qx = Math.round(m.x * 100);
      var qy = Math.round(m.y * 100);
      var qz = Math.round(m.z * 100);
      var yaw = typeof m.yaw === 'number' ? m.yaw : (typeof m.bodyYaw === 'number' ? m.bodyYaw : 0);
      var pitch = typeof m.pitch === 'number' ? m.pitch : (typeof m.headPitch === 'number' ? m.headPitch : 0);
      var qyaw = Math.round(yaw * 1000);
      var qpitch = Math.round(pitch * 1000);
      var hurt = readMobHurt(m);
      var hurtQ = Math.round(hurt * 100);
      var flags = readMobFlags(m);
      var type = String(m.type || 'pig').toLowerCase().slice(0, 32);
      var variant = m.variant ? String(m.variant).slice(0, 24) : null;

      if (!prev) {
        if (rec.mobEvents.length >= MAX_MOB_EVENTS) continue;
        rec.mobEvents.push({
          t: timeMs,
          op: 'spawn',
          id: id,
          type: type,
          variant: variant,
          x: m.x,
          y: m.y,
          z: m.z,
          yaw: yaw,
          pitch: pitch,
          hurtTime: hurt,
          flags: flags
        });
        rec.activeMobs[id] = {
          type: type,
          variant: variant,
          qx: qx, qy: qy, qz: qz,
          qyaw: qyaw, qpitch: qpitch,
          hurtQ: hurtQ,
          flags: flags,
          dead: false
        };
        rec.estimatedBytes += 44;
      } else {
        var moved = Math.abs(qx - prev.qx) >= 2 || Math.abs(qy - prev.qy) >= 2 || Math.abs(qz - prev.qz) >= 2;
        var turned = Math.abs(qyaw - prev.qyaw) >= 20 || Math.abs(qpitch - prev.qpitch) >= 20;
        var stateChanged = hurtQ !== prev.hurtQ || flags !== prev.flags;
        if ((moved || turned || stateChanged) && rec.mobEvents.length < MAX_MOB_EVENTS) {
          rec.mobEvents.push({
            t: timeMs,
            op: 'move',
            id: id,
            type: prev.type,
            variant: prev.variant,
            x: m.x,
            y: m.y,
            z: m.z,
            yaw: yaw,
            pitch: pitch,
            hurtTime: hurt,
            flags: flags
          });
          prev.qx = qx; prev.qy = qy; prev.qz = qz;
          prev.qyaw = qyaw; prev.qpitch = qpitch;
          prev.hurtQ = hurtQ; prev.flags = flags;
          rec.estimatedBytes += 32;
        }
      }
    }

    // Emit despawn for mobs no longer present / out of range
    var trackedIds = Object.keys(rec.activeMobs);
    for (var ti = 0; ti < trackedIds.length; ti++) {
      var tid = trackedIds[ti];
      if (!seenIds[tid]) {
        var trk = rec.activeMobs[tid];
        if (!trk.dead && rec.mobEvents.length < MAX_MOB_EVENTS) {
          rec.mobEvents.push({ t: timeMs, op: 'despawn', id: Number(tid) | 0 });
          rec.estimatedBytes += 14;
        }
        delete rec.activeMobs[tid];
      }
    }
  }

  function sanitizeSoundMeta(meta) {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
    var out = {};
    var hasAny = false;
    if (typeof meta.material === 'string' && meta.material) { out.material = meta.material.slice(0, 24); hasAny = true; }
    else if (typeof meta.mat === 'string' && meta.mat) { out.material = meta.mat.slice(0, 24); hasAny = true; }
    if (typeof meta.mobType === 'string' && meta.mobType) { out.mobType = meta.mobType.slice(0, 32); hasAny = true; }
    else if (typeof meta.mob === 'string' && meta.mob) { out.mobType = meta.mob.slice(0, 32); hasAny = true; }
    if (typeof meta.event === 'string' && meta.event) { out.event = meta.event.slice(0, 24); hasAny = true; }
    if (typeof meta.pitch === 'number' && isFinite(meta.pitch)) { out.pitch = Math.round(clamp(meta.pitch, 0.25, 4) * 100) / 100; hasAny = true; }
    if (typeof meta.gain === 'number' && isFinite(meta.gain)) { out.gain = Math.round(clamp(meta.gain, 0, 2) * 100) / 100; hasAny = true; }
    if (typeof meta.isOpen === 'boolean') { out.isOpen = meta.isOpen; hasAny = true; }
    if (typeof meta.high === 'boolean') { out.high = meta.high; hasAny = true; }
    return hasAny ? out : null;
  }

  function recordSound(sfxName, x, y, z, meta) {
    if (!rec.active || pb.active || pb.playingSound) return false;
    if (!sfxName || typeof sfxName !== 'string') return false;
    if (rec.sounds.length >= MAX_SOUND_EVENTS || rec.estimatedBytes >= MAX_STREAM_BYTES - 1024) return false;

    var name = sfxName.trim().slice(0, 48);
    if (!name) return false;

    // Support (sfxName, metaObj) shorthand when no spatial coords are supplied
    var actualMeta = meta;
    var sx = x, sy = y, sz = z;
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      actualMeta = x;
      sx = null; sy = null; sz = null;
    }

    var hasPos = typeof sx === 'number' && isFinite(sx) && typeof sy === 'number' && isFinite(sy) && typeof sz === 'number' && isFinite(sz);
    var tMs = Math.max(0, Math.round(rec.elapsedMs));
    var cleanMeta = sanitizeSoundMeta(actualMeta);

    // Deduplicate rapid identical sound triggers within 35ms
    var dedupeKey = name + '|' + (cleanMeta && cleanMeta.material ? cleanMeta.material : '') + '|' + (cleanMeta && cleanMeta.mobType ? cleanMeta.mobType : '') + '|' + (hasPos ? (Math.round(sx) + ',' + Math.round(sy) + ',' + Math.round(sz)) : 'ns');
    var lastT = rec.lastSoundByKey[dedupeKey];
    if (lastT !== undefined && (tMs - lastT) < SOUND_DEDUPE_MS) {
      return false;
    }
    rec.lastSoundByKey[dedupeKey] = tMs;

    rec.sounds.push({
      t: tMs,
      sfx: name,
      x: hasPos ? Math.round(sx * 10) / 10 : null,
      y: hasPos ? Math.round(sy * 10) / 10 : null,
      z: hasPos ? Math.round(sz * 10) / 10 : null,
      meta: cleanMeta
    });
    rec.estimatedBytes += hasPos ? 32 : 18;
    return true;
  }

  function getTotalRecEvents() {
    return rec.poses.length + rec.blocks.length + rec.envEvents.length + rec.mobEvents.length + rec.sounds.length;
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
    rec.mobAccumMs = 0;
    rec.hudAccumMs = 0;
    rec.poses = [];
    rec.blocks = [];
    rec.envEvents = [];
    rec.keyframes = [];
    rec.mobEvents = [];
    rec.sounds = [];
    rec.activeMobs = Object.create(null);
    rec.lastSoundByKey = Object.create(null);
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

    // Sample initial pose and nearby mobs at t = 0
    var initPose = readPlayerPoseSnapshot(game, 0);
    rec.poses.push(initPose);
    rec.lastPoseQuant = poseQuantKey(initPose);
    rec.estimatedBytes += 48;
    sampleNearbyMobs(game, 0);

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

    // Emit final pose and nearby mobs so duration & end state are accurate
    if (game && game.player && getTotalRecEvents() < MAX_EVENTS) {
      var finalPose = readPlayerPoseSnapshot(game, rec.elapsedMs);
      rec.poses.push(finalPose);
    }
    if (game) {
      sampleNearbyMobs(game, rec.elapsedMs);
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
      mobEvents: rec.mobEvents.slice(),
      sounds: rec.sounds.slice(),
      eventCount: rec.poses.length + rec.blocks.length + rec.envEvents.length + rec.mobEvents.length + rec.sounds.length,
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
    rec.mobAccumMs += dtMs;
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

    // Sample nearby mobs within 48 blocks at ~10 Hz
    if (rec.mobAccumMs >= MOB_INTERVAL_MS) {
      rec.mobAccumMs = rec.mobAccumMs % MOB_INTERVAL_MS;
      sampleNearbyMobs(game || rec.game, rec.elapsedMs);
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
  // Playback, Scrubbing, POV / Follow / Orbit / Freecam & Video Player Engine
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
    ended: false,
    loop: false,
    speed: 1,
    blockCursor: 0,
    soundCursor: 0,
    playingSound: false,
    mobTracks: [],
    cameraMode: 'pov', // 'pov' | 'follow' | 'orbit' | 'freecam'
    useKeyframes: false,
    studioOpen: false,
    keyframes: [],
    cam: { x: 0.5, y: 70, z: 0.5, yaw: 0, pitch: 0, fov: 75 },
    orbit: { cx: 0.5, cy: 65, cz: 0.5, radius: 18, height: 10, angle: 0, angularSpeed: 0.35 },
    savedGameState: null,
    savedHudState: null,
    savedAudioMuted: null,
    muted: false,
    controlsVisible: true,
    inactivityMs: 0,
    hoveringControls: false,
    scrubberDragging: false,
    activePopover: null, // 'speed' | 'camera' | null
    lastActor: null,
    timelineAccumMs: 0,
    dragLookActive: false,
    dragMovedDist: 0,
    dragLastX: 0,
    dragLastY: 0,
    boundHandlers: null,
    feedbackTimer: null,
    lastFeedback: null,
    returnToSaveModal: false,
    returnToBrowser: false,
    exporting: false,
    exportRecorder: null,
    exportStream: null,
    exportChunks: [],
    exportCancelRequested: false,
    exportPrevLoop: false,
    exportPrevSpeed: 1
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

  function getBaseFov(game) {
    var f = (game && game.settings && typeof game.settings.fovDeg === 'number') ? game.settings.fovDeg : 75;
    return clamp(f, 30, 115);
  }

  function buildArmorSlots(armorArr) {
    var out = [null, null, null, null];
    if (!Array.isArray(armorArr)) return out;
    for (var i = 0; i < 4; i++) {
      var id = readSlotId(armorArr[i]);
      if (id > 0) out[i] = { id: id, count: 1 };
    }
    return out;
  }

  function buildArmorIds(armorArr) {
    if (!Array.isArray(armorArr)) return [0, 0, 0, 0];
    return [
      readSlotId(armorArr[0]),
      readSlotId(armorArr[1]),
      readSlotId(armorArr[2]),
      readSlotId(armorArr[3])
    ];
  }

  function buildActorOutput(h, fields) {
    var heldId = readSlotId(fields.heldItem);
    var offId = readSlotId(fields.offhandItem);
    var swingVal = clamp(Number(fields.swing) || 0, 0, 1);
    var grounded = fields.grounded !== undefined ? Boolean(fields.grounded) : !Boolean(fields.fly);
    var armorSlots = buildArmorSlots(fields.armor);
    var armorIds = buildArmorIds(fields.armor);
    var heldObj = heldId > 0 ? { id: heldId, count: 1, swingProgress: swingVal, attackAnim: swingVal } : null;
    var offObj = offId > 0 ? { id: offId, count: 1 } : null;
    return {
      id: 'replay_actor',
      peerId: 'replay_actor',
      name: h.playerName || 'Builder',
      x: fields.x,
      y: fields.y,
      z: fields.z,
      vx: fields.vx || 0,
      vy: fields.vy || 0,
      vz: fields.vz || 0,
      yaw: fields.yaw,
      bodyYaw: fields.yaw,
      pitch: clamp(fields.pitch, -1.55, 1.55),
      eyeHeight: fields.eyeHeight,
      fov: fields.fov,
      heldItem: heldObj,
      heldItemId: heldId,
      offhandItem: offObj,
      offhand: offObj,
      offhandItemId: offId,
      armor: armorSlots,
      armorIds: armorIds,
      swing: swingVal,
      swingProgress: swingVal,
      attackAnim: swingVal,
      sneaking: Boolean(fields.sneak),
      sprinting: Boolean(fields.sprint),
      flying: Boolean(fields.fly),
      grounded: grounded,
      onGround: grounded,
      isBlocking: Boolean(fields.blocking),
      gliding: Boolean(fields.gliding),
      walkPhase: fields.walkPhase || 0,
      bobPhase: fields.walkPhase || 0,
      skin: fields.skin || h.skin || 'steve'
    };
  }

  function getActorState(timeMs) {
    var replay = pb.replay;
    if (!replay) return null;
    var t = typeof timeMs === 'number' ? timeMs : pb.playTimeMs;
    var poses = replay.poses || [];
    var h = replay.header || {};
    var anchor = h.anchor || { x: 0.5, y: 65, z: 0.5, yaw: 0, pitch: 0 };
    var baseFov = getBaseFov(pb.game);

    if (poses.length === 0) {
      return buildActorOutput(h, {
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
        yaw: anchor.yaw,
        pitch: anchor.pitch,
        eyeHeight: 1.62,
        fov: baseFov,
        heldItem: 0,
        offhandItem: 0,
        armor: [0, 0, 0, 0],
        swing: 0,
        sneak: false,
        sprint: false,
        fly: false,
        grounded: true,
        blocking: false,
        gliding: false,
        walkPhase: 0,
        skin: h.skin || 'steve'
      });
    }

    if (poses.length === 1 || t <= poses[0].t) {
      var p0 = poses[0];
      var p0Fov = typeof p0.fov === 'number' ? p0.fov : (baseFov + (p0.sprint ? 5 : 0));
      return buildActorOutput(h, {
        x: p0.x,
        y: p0.y,
        z: p0.z,
        yaw: p0.yaw,
        pitch: p0.pitch,
        eyeHeight: p0.sneak ? 1.35 : 1.62,
        fov: clamp(p0Fov, 30, 115),
        heldItem: p0.heldItem,
        offhandItem: p0.offhandItem,
        armor: p0.armor,
        swing: p0.swing,
        sneak: p0.sneak,
        sprint: p0.sprint,
        fly: p0.fly,
        grounded: p0.grounded,
        blocking: p0.blocking,
        gliding: p0.gliding,
        walkPhase: 0,
        skin: p0.skin || h.skin || 'steve'
      });
    }

    var lastP = poses[poses.length - 1];
    if (t >= lastP.t) {
      var lastFov = typeof lastP.fov === 'number' ? lastP.fov : (baseFov + (lastP.sprint ? 5 : 0));
      return buildActorOutput(h, {
        x: lastP.x,
        y: lastP.y,
        z: lastP.z,
        yaw: lastP.yaw,
        pitch: lastP.pitch,
        eyeHeight: lastP.sneak ? 1.35 : 1.62,
        fov: clamp(lastFov, 30, 115),
        heldItem: lastP.heldItem,
        offhandItem: lastP.offhandItem,
        armor: lastP.armor,
        swing: lastP.swing,
        sneak: lastP.sneak,
        sprint: lastP.sprint,
        fly: lastP.fly,
        grounded: lastP.grounded,
        blocking: lastP.blocking,
        gliding: lastP.gliding,
        walkPhase: 0,
        skin: lastP.skin || h.skin || 'steve'
      });
    }

    // Binary search poses for smooth 60+ fps interpolation between recorded pose samples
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
    var spanSec = span > 0 ? (span / 1000) : 0.067;

    var ix = a.x + (b.x - a.x) * alpha;
    var iy = a.y + (b.y - a.y) * alpha;
    var iz = a.z + (b.z - a.z) * alpha;
    var vx = clamp((b.x - a.x) / spanSec, -20, 20);
    var vy = clamp((b.y - a.y) / spanSec, -30, 30);
    var vz = clamp((b.z - a.z) / spanSec, -20, 20);
    var iYaw = lerpAngle(a.yaw, b.yaw, alpha);
    var iPitch = a.pitch + (b.pitch - a.pitch) * alpha;
    var sneakA = a.sneak ? 1 : 0;
    var sneakB = b.sneak ? 1 : 0;
    var eyeHeight = 1.62 - 0.27 * (sneakA + (sneakB - sneakA) * alpha);
    var fovA = typeof a.fov === 'number' ? a.fov : (baseFov + (a.sprint ? 5 : 0));
    var fovB = typeof b.fov === 'number' ? b.fov : (baseFov + (b.sprint ? 5 : 0));
    var iFov = clamp(fovA + (fovB - fovA) * alpha, 30, 115);

    var aSwing = Number(a.swing) || 0;
    var bSwing = Number(b.swing) || 0;
    var iSwing;
    if (bSwing >= aSwing) {
      iSwing = aSwing + (bSwing - aSwing) * alpha;
    } else if (aSwing > 0.5 && bSwing === 0) {
      var wrapped = aSwing + (1.0 - aSwing) * alpha;
      iSwing = wrapped >= 0.99 ? 0 : wrapped;
    } else {
      iSwing = aSwing + (bSwing - aSwing) * alpha;
    }

    var horizSpeed = Math.hypot(vx, vz);
    var groundedNow = a.grounded !== undefined ? Boolean(a.grounded) : !Boolean(a.fly);
    var moving = horizSpeed > 0.15 && groundedNow && !a.fly;
    var walkPhase = moving ? ((t / 1000) * (a.sprint ? 11.5 : 8.0)) : 0;

    return buildActorOutput(h, {
      x: ix,
      y: iy,
      z: iz,
      vx: vx,
      vy: vy,
      vz: vz,
      yaw: iYaw,
      pitch: iPitch,
      eyeHeight: eyeHeight,
      fov: iFov,
      heldItem: a.heldItem,
      offhandItem: a.offhandItem,
      armor: a.armor,
      swing: iSwing,
      sneak: a.sneak,
      sprint: a.sprint,
      fly: a.fly,
      grounded: groundedNow,
      blocking: a.blocking,
      gliding: a.gliding,
      walkPhase: walkPhase,
      skin: a.skin || h.skin || 'steve'
    });
  }

  // ===========================================================================
  // Replay Mob Tracks & 60fps Interpolation
  // ===========================================================================

  function buildMobTracks(replay) {
    var evs = (replay && Array.isArray(replay.mobEvents)) ? replay.mobEvents : [];
    if (evs.length === 0) return [];
    var byId = Object.create(null);
    var tracks = [];

    for (var i = 0; i < evs.length; i++) {
      var ev = evs[i];
      if (!ev || typeof ev !== 'object') continue;
      var id = Number(ev.id) | 0;
      var op = ev.op || 'move';
      var t = Math.max(0, Number(ev.t) || 0);

      if (op === 'spawn' || (!byId[id] && op === 'move')) {
        var tr = {
          id: id,
          type: String(ev.type || 'pig').toLowerCase(),
          variant: ev.variant || null,
          spawnT: t,
          endT: null,
          deathT: null,
          frames: [{
            t: t,
            x: Number(ev.x) || 0,
            y: Number(ev.y) || 0,
            z: Number(ev.z) || 0,
            yaw: Number(ev.yaw) || 0,
            pitch: Number(ev.pitch) || 0,
            hurtTime: clamp(Number(ev.hurtTime) || 0, 0, 1),
            flags: (Number(ev.flags) || 0) & 255
          }]
        };
        byId[id] = tr;
        tracks.push(tr);
      } else if (op === 'move' && byId[id]) {
        byId[id].frames.push({
          t: t,
          x: Number(ev.x) || 0,
          y: Number(ev.y) || 0,
          z: Number(ev.z) || 0,
          yaw: Number(ev.yaw) || 0,
          pitch: Number(ev.pitch) || 0,
          hurtTime: clamp(Number(ev.hurtTime) || 0, 0, 1),
          flags: (Number(ev.flags) || 0) & 255
        });
      } else if (op === 'death' && byId[id]) {
        var dTr = byId[id];
        var lastF = dTr.frames[dTr.frames.length - 1];
        dTr.frames.push({
          t: t,
          x: typeof ev.x === 'number' ? ev.x : (lastF ? lastF.x : 0),
          y: typeof ev.y === 'number' ? ev.y : (lastF ? lastF.y : 0),
          z: typeof ev.z === 'number' ? ev.z : (lastF ? lastF.z : 0),
          yaw: typeof ev.yaw === 'number' ? ev.yaw : (lastF ? lastF.yaw : 0),
          pitch: lastF ? lastF.pitch : 0,
          hurtTime: 1,
          flags: (lastF ? lastF.flags : 0) | 32
        });
        dTr.deathT = t;
        dTr.endT = t + 650;
      } else if (op === 'despawn' && byId[id]) {
        byId[id].endT = t;
        delete byId[id];
      }
    }
    return tracks;
  }

  function getPlaybackMobs(timeMs) {
    if (!pb.active || !pb.replay) return [];
    var tracks = pb.mobTracks;
    if (!Array.isArray(tracks) || tracks.length === 0) return [];
    var t = typeof timeMs === 'number' ? timeMs : pb.playTimeMs;
    var out = [];

    for (var i = 0; i < tracks.length; i++) {
      var tr = tracks[i];
      if (t < tr.spawnT) continue;
      if (tr.endT !== null && t > tr.endT) continue;
      var frames = tr.frames;
      if (!frames || frames.length === 0) continue;

      var x, y, z, yaw, pitch, hurt, flags, vx = 0, vy = 0, vz = 0;
      if (frames.length === 1 || t <= frames[0].t) {
        var f0 = frames[0];
        x = f0.x; y = f0.y; z = f0.z;
        yaw = f0.yaw; pitch = f0.pitch;
        hurt = f0.hurtTime; flags = f0.flags;
      } else if (t >= frames[frames.length - 1].t) {
        var fL = frames[frames.length - 1];
        x = fL.x; y = fL.y; z = fL.z;
        yaw = fL.yaw; pitch = fL.pitch;
        hurt = fL.hurtTime; flags = fL.flags;
      } else {
        var lo = 0;
        var hi = frames.length - 1;
        while (lo + 1 < hi) {
          var mid = (lo + hi) >>> 1;
          if (frames[mid].t <= t) lo = mid;
          else hi = mid;
        }
        var a = frames[lo];
        var b = frames[hi];
        var span = b.t - a.t;
        var alpha = span > 0 ? clamp((t - a.t) / span, 0, 1) : 0;
        var spanSec = span > 0 ? (span / 1000) : 0.1;
        x = a.x + (b.x - a.x) * alpha;
        y = a.y + (b.y - a.y) * alpha;
        z = a.z + (b.z - a.z) * alpha;
        vx = clamp((b.x - a.x) / spanSec, -18, 18);
        vy = clamp((b.y - a.y) / spanSec, -25, 25);
        vz = clamp((b.z - a.z) / spanSec, -18, 18);
        yaw = lerpAngle(a.yaw, b.yaw, alpha);
        pitch = a.pitch + (b.pitch - a.pitch) * alpha;
        hurt = clamp(a.hurtTime + (b.hurtTime - a.hurtTime) * alpha, 0, 1);
        flags = a.flags;
      }

      var horizSpeed = Math.hypot(vx, vz);
      var walkAmp = clamp(horizSpeed * 0.32, 0, 1);
      var walkPhase = walkAmp > 0.04 ? ((t / 1000) * 7.5 + (tr.id % 13) * 0.5) : 0;
      var dying = tr.deathT !== null && t >= tr.deathT;
      var deathElapsedMs = dying ? Math.max(0, t - tr.deathT) : 0;
      var deathProgress = dying ? clamp(deathElapsedMs / 550, 0, 1) : 0;
      var isBaby = Boolean(flags & 1);

      out.push({
        id: tr.id,
        type: tr.type,
        variant: tr.variant,
        x: x,
        y: y,
        z: z,
        vx: vx,
        vy: vy,
        vz: vz,
        yaw: yaw,
        bodyYaw: yaw,
        headYaw: yaw,
        pitch: pitch,
        headPitch: pitch,
        hurtTime: hurt,
        hurtTimer: hurt * 0.35,
        hurtFlash: hurt,
        isBaby: isBaby,
        baby: isBaby,
        scale: (isBaby && tr.type !== 'baby_zombie' && tr.type !== 'chicken_jockey') ? 0.55 : 1.0,
        sheared: Boolean(flags & 2),
        tamed: Boolean(flags & 4),
        sitting: Boolean(flags & 8),
        fusing: Boolean(flags & 16),
        fuseTimer: (flags & 16) ? 0.75 : 0,
        dying: dying,
        dead: dying && deathProgress >= 1,
        alive: !dying,
        deathTimer: deathElapsedMs / 1000,
        deathDuration: 0.55,
        deathProgress: deathProgress,
        charging: Boolean(flags & 64),
        saddled: Boolean(flags & 128),
        walkPhase: walkPhase,
        walkAmp: walkAmp,
        removed: false
      });
    }
    return out;
  }

  // ===========================================================================
  // Replay Audio Timeline Sync & Spatial Dispatch
  // ===========================================================================

  function findTargetSoundCursor(sounds, targetMs) {
    if (!Array.isArray(sounds) || sounds.length === 0) return 0;
    var lo = 0;
    var hi = sounds.length;
    while (lo < hi) {
      var mid = (lo + hi) >>> 1;
      if (sounds[mid].t <= targetMs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function dispatchReplaySound(game, ev) {
    if (!ev || !ev.sfx || isMuted()) return false;
    var audio = getAudioEngine(game);
    if (!audio) return false;
    if (typeof audio.isMuted === 'function') {
      try { if (audio.isMuted()) return false; } catch (_) {}
    }

    var sfx = String(ev.sfx);
    var meta = ev.meta && typeof ev.meta === 'object' ? ev.meta : {};
    var hasPos = typeof ev.x === 'number' && isFinite(ev.x) && typeof ev.y === 'number' && isFinite(ev.y) && typeof ev.z === 'number' && isFinite(ev.z);

    pb.playingSound = true;
    try {
      // Mob vocal events: 'mob' or 'mob:<type>:<event>'
      if (sfx === 'mob' || sfx.indexOf('mob:') === 0 || meta.mobType) {
        var mobType = meta.mobType || '';
        var mobEv = meta.event || 'ambient';
        if (sfx.indexOf('mob:') === 0) {
          var parts = sfx.split(':');
          if (!mobType && parts[1]) mobType = parts[1];
          if (parts[2]) mobEv = parts[2];
        }
        if (mobType) {
          if (typeof audio.playMobSound === 'function') {
            audio.playMobSound(mobType, mobEv, hasPos ? ev.x : undefined, hasPos ? ev.y : undefined, hasPos ? ev.z : undefined);
            return true;
          }
          if (typeof audio.playMob === 'function') {
            audio.playMob(mobType, mobEv, hasPos ? ev.x : undefined, hasPos ? ev.y : undefined, hasPos ? ev.z : undefined);
            return true;
          }
        }
      }

      // Spatial dispatch via playAt / playSpatial / playEffect
      if (hasPos) {
        if (typeof audio.playAt === 'function') {
          audio.playAt(sfx, ev.x, ev.y, ev.z, meta);
          return true;
        }
        if (typeof audio.playSpatial === 'function') {
          audio.playSpatial(sfx, ev.x, ev.y, ev.z, pb.cam.x, pb.cam.y, pb.cam.z, pb.cam.yaw, meta);
          return true;
        }
        if (typeof audio.playEffect === 'function') {
          audio.playEffect(sfx, Object.assign({ x: ev.x, y: ev.y, z: ev.z }, meta));
          return true;
        }
      }

      // Material shortcuts (non-spatial)
      if (meta.material) {
        if (sfx === 'step' && typeof audio.playStep === 'function') { audio.playStep(meta.material); return true; }
        if (sfx === 'dig' && typeof audio.playDig === 'function') { audio.playDig(meta.material); return true; }
        if (sfx === 'break' && typeof audio.playBreak === 'function') { audio.playBreak(meta.material); return true; }
        if (sfx === 'place' && typeof audio.playPlace === 'function') { audio.playPlace(meta.material); return true; }
      }

      if (typeof audio.playEffect === 'function') {
        audio.playEffect(sfx, meta);
        return true;
      }
      if (typeof audio.play === 'function') {
        audio.play(sfx, meta.material || meta);
        return true;
      }
    } catch (_) {
      return false;
    } finally {
      pb.playingSound = false;
    }
    return false;
  }

  function triggerReplaySounds(game, prevMs, nextMs) {
    if (!pb.active || !pb.replay) return 0;
    var sounds = pb.replay.sounds;
    if (!Array.isArray(sounds) || sounds.length === 0) return 0;

    // Never fire sounds while paused, rewinding, or fast-forwarding above 4x speed
    if (pb.paused || nextMs < prevMs || pb.speed > 4) {
      pb.soundCursor = findTargetSoundCursor(sounds, nextMs);
      return 0;
    }

    // Ensure cursor is never behind prevMs
    if (pb.soundCursor > sounds.length) pb.soundCursor = sounds.length;
    var fired = 0;
    var mutedNow = isMuted();
    while (pb.soundCursor < sounds.length && sounds[pb.soundCursor].t <= nextMs) {
      var ev = sounds[pb.soundCursor];
      pb.soundCursor++;
      if (mutedNow) continue;
      if (fired < MAX_SOUNDS_PER_TICK) {
        if (dispatchReplaySound(game, ev)) fired++;
      }
    }
    return fired;
  }

  function updatePlaybackCamera(game, dt) {
    var actor = getActorState(pb.playTimeMs);
    pb.lastActor = actor;
    var baseFov = getBaseFov(game);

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

    // 2. Default First-Person Gameplay POV (exact smooth interpolated player eye view)
    if (pb.cameraMode === 'pov' && actor) {
      var povEyeY = actor.y + (typeof actor.eyeHeight === 'number' ? actor.eyeHeight : (actor.sneaking ? 1.35 : 1.62));
      pb.cam.x = actor.x;
      pb.cam.y = povEyeY;
      pb.cam.z = actor.z;
      pb.cam.yaw = actor.yaw;
      pb.cam.pitch = clamp(actor.pitch, -1.55, 1.55);
      pb.cam.fov = typeof actor.fov === 'number' ? actor.fov : baseFov;
      return;
    }

    // 3. Follow recorded player actor (3rd-person chase camera)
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
      pb.cam.fov = baseFov;
      return;
    }

    // 4. Orbit build time-lapse camera around centroid
    if (pb.cameraMode === 'orbit') {
      if (!pb.paused) {
        pb.orbit.angle += dt * pb.orbit.angularSpeed * Math.min(4, Math.max(0.5, Math.sqrt(pb.speed)));
      }
      var keys = game && game.keys ? game.keys : null;
      if (keys) {
        if (keys.KeyW || keys.ArrowUp) pb.orbit.radius = clamp(pb.orbit.radius - 12 * dt, 5, 80);
        if (keys.KeyS || keys.ArrowDown) pb.orbit.radius = clamp(pb.orbit.radius + 12 * dt, 5, 80);
        if (keys.KeyA) pb.orbit.angle -= 1.2 * dt;
        if (keys.KeyD) pb.orbit.angle += 1.2 * dt;
        if (keys.KeyE) pb.orbit.height = clamp(pb.orbit.height + 10 * dt, -10, 50);
        if (keys.ShiftLeft || keys.ShiftRight || keys.KeyQ) pb.orbit.height = clamp(pb.orbit.height - 10 * dt, -10, 50);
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
      pb.cam.fov = baseFov;
      return;
    }

    // 5. 3D Freecam (WASD + Space/E up, Shift/Q down fly-around independent of recorded player)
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
      if (k.KeyD) { pb.cam.x += rightX * moveSpeed; pb.cam.z += rightZ * moveSpeed; }
      if (k.KeyA) { pb.cam.x -= rightX * moveSpeed; pb.cam.z -= rightZ * moveSpeed; }
      if (k.Space || k.KeyE) pb.cam.y += moveSpeed;
      if (k.ShiftLeft || k.ShiftRight || k.KeyQ) pb.cam.y -= moveSpeed;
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

  // ===========================================================================
  // Theater HUD Hiding, Pointer Lock Release, Audio Mute, Fullscreen & Auto-Hide
  // ===========================================================================

  function releasePointerLockSafe(game) {
    if (game && typeof game._releasePointerLock === 'function') {
      try { game._releasePointerLock(); } catch (_) {}
    }
    var doc = getDocument();
    if (doc && doc.pointerLockElement && typeof doc.exitPointerLock === 'function') {
      try { doc.exitPointerLock(); } catch (_) {}
    }
  }

  function hideGameplayHud() {
    var doc = getDocument();
    if (!doc) return;
    if (pb.savedHudState) return; // Already hidden & snapshotted
    var saved = [];
    for (var i = 0; i < HUD_HIDE_IDS.length; i++) {
      var id = HUD_HIDE_IDS[i];
      var el = doc.getElementById ? doc.getElementById(id) : null;
      if (!el) continue;
      var cl = el.classList;
      saved.push({
        id: id,
        el: el,
        hadHidden: Boolean(cl && cl.contains && cl.contains('hidden')),
        hadVisible: Boolean(cl && cl.contains && cl.contains('visible')),
        hadActive: Boolean(cl && cl.contains && cl.contains('active')),
        prevDisplay: el.style ? (el.style.display || '') : ''
      });
      if (cl && cl.add) cl.add('hidden');
      if (cl && cl.remove) {
        cl.remove('visible');
        cl.remove('active');
      }
      if (el.style) el.style.display = 'none';
    }
    pb.savedHudState = saved;
    if (doc.body && doc.body.classList && doc.body.classList.add) {
      doc.body.classList.add('ov-replay-theater');
    }
    if (doc.documentElement && doc.documentElement.classList && doc.documentElement.classList.add) {
      doc.documentElement.classList.add('ov-replay-theater');
    }
  }

  function restoreGameplayHud() {
    var doc = getDocument();
    if (doc && doc.body && doc.body.classList && doc.body.classList.remove) {
      doc.body.classList.remove('ov-replay-theater');
    }
    if (doc && doc.documentElement && doc.documentElement.classList && doc.documentElement.classList.remove) {
      doc.documentElement.classList.remove('ov-replay-theater');
    }
    if (!Array.isArray(pb.savedHudState)) {
      pb.savedHudState = null;
      return;
    }
    for (var i = 0; i < pb.savedHudState.length; i++) {
      var recItem = pb.savedHudState[i];
      var el = recItem.el || (doc && doc.getElementById ? doc.getElementById(recItem.id) : null);
      if (!el) continue;
      if (el.style) el.style.display = recItem.prevDisplay;
      var cl = el.classList;
      if (cl && cl.toggle) {
        cl.toggle('hidden', recItem.hadHidden);
        cl.toggle('visible', recItem.hadVisible);
        cl.toggle('active', recItem.hadActive);
      } else if (cl && cl.add && cl.remove) {
        if (recItem.hadHidden) cl.add('hidden'); else cl.remove('hidden');
        if (recItem.hadVisible) cl.add('visible'); else cl.remove('visible');
        if (recItem.hadActive) cl.add('active'); else cl.remove('active');
      }
    }
    pb.savedHudState = null;
  }

  function getAudioEngine(game) {
    var g = game || pb.game;
    if (g && g.audio) return g.audio;
    if (MC.audio) return MC.audio;
    return null;
  }

  function isMuted() {
    var audio = getAudioEngine(pb.game);
    if (audio && typeof audio.isMuted === 'function') {
      try { return Boolean(audio.isMuted()); } catch (_) {}
    }
    return Boolean(pb.muted);
  }

  function setMuted(muted) {
    pb.muted = Boolean(muted);
    var audio = getAudioEngine(pb.game);
    if (audio && typeof audio.setMuted === 'function') {
      try { audio.setMuted(pb.muted); } catch (_) {}
    }
    updateTimelineBarUI();
    return pb.muted;
  }

  function toggleMute() {
    var next = !isMuted();
    setMuted(next);
    flashCenterFeedback(next ? 'Muted' : 'Unmuted', next ? 'mute' : 'volume');
    return next;
  }

  function isFullscreen() {
    var doc = getDocument();
    return Boolean(doc && (doc.fullscreenElement || doc.webkitFullscreenElement));
  }

  function toggleFullscreen() {
    var doc = getDocument();
    if (!doc) return false;
    if (isFullscreen()) {
      var exitFn = doc.exitFullscreen || doc.webkitExitFullscreen;
      if (typeof exitFn === 'function') {
        try {
          var p = exitFn.call(doc);
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (_) {}
      }
      updateTimelineBarUI();
      return false;
    }
    var target = doc.documentElement || doc.body;
    var reqFn = target && (target.requestFullscreen || target.webkitRequestFullscreen);
    if (typeof reqFn === 'function') {
      try {
        var rp = reqFn.call(target);
        if (rp && typeof rp.catch === 'function') rp.catch(function () {});
      } catch (_) {}
    }
    updateTimelineBarUI();
    return true;
  }

  function showControls() {
    pb.controlsVisible = true;
    pb.inactivityMs = 0;
    syncControlsVisibilityDOM();
    return true;
  }

  function hideControls() {
    if (pb.paused || pb.ended || pb.hoveringControls || pb.scrubberDragging || pb.activePopover || pb.exporting) {
      pb.controlsVisible = true;
      syncControlsVisibilityDOM();
      return false;
    }
    pb.controlsVisible = false;
    syncControlsVisibilityDOM();
    return true;
  }

  function syncControlsVisibilityDOM() {
    var doc = getDocument();
    if (!doc) return;
    var root = doc.getElementById ? doc.getElementById('ov-replay-player') : null;
    if (!root || !root.classList) return;
    var shouldHide = pb.active && !pb.controlsVisible && !pb.paused && !pb.ended && !pb.hoveringControls && !pb.scrubberDragging && !pb.activePopover && !pb.exporting;
    if (root.classList.toggle) {
      root.classList.toggle('controls-hidden', shouldHide);
    }
  }

  function setStudioOpen(open) {
    pb.studioOpen = Boolean(open);
    if (pb.studioOpen) showControls();
    updateTimelineBarUI();
    return pb.studioOpen;
  }

  function flashCenterFeedback(label, iconKey) {
    pb.lastFeedback = { text: String(label || ''), icon: String(iconKey || ''), at: Date.now() };
    var doc = getDocument();
    if (!doc) return;
    var el = doc.getElementById ? doc.getElementById('ov-vp-center-flash') : null;
    if (!el) return;
    var iconSvg = '';
    if (iconKey === 'play') iconSvg = ICON_PLAY;
    else if (iconKey === 'pause') iconSvg = ICON_PAUSE;
    else if (iconKey === 'replay') iconSvg = ICON_REPLAY;
    else if (iconKey === 'back5') iconSvg = ICON_REWIND;
    else if (iconKey === 'fwd5') iconSvg = ICON_FORWARD;
    else if (iconKey === 'mute') iconSvg = ICON_MUTE;
    else if (iconKey === 'volume') iconSvg = ICON_VOL;
    else if (iconKey === 'fs') iconSvg = ICON_FS_ENTER;
    el.innerHTML = (iconSvg ? '<span class="ov-vp-flash-ico">' + iconSvg + '</span>' : '') +
      (label ? '<span class="ov-vp-flash-txt">' + escHtml(label) + '</span>' : '');
    el.classList.remove('pop');
    // Force reflow cleanly when available so repeat taps retrigger animation
    try { void el.offsetWidth; } catch (_) {}
    el.classList.add('pop');
    if (pb.feedbackTimer) clearTimeout(pb.feedbackTimer);
    pb.feedbackTimer = setTimeout(function () {
      pb.feedbackTimer = null;
      if (el && el.classList) el.classList.remove('pop');
    }, 620);
  }

  function isTextInputFocused(e) {
    var tgt = e && e.target;
    if (tgt && tgt.tagName) {
      var tt = String(tgt.tagName).toUpperCase();
      if (tt === 'INPUT' || tt === 'TEXTAREA' || tt === 'SELECT' || tgt.isContentEditable) return true;
    }
    var doc = getDocument();
    var act = doc && doc.activeElement;
    if (act && act.tagName) {
      var at = String(act.tagName).toUpperCase();
      if (at === 'INPUT' || at === 'TEXTAREA' || at === 'SELECT' || act.isContentEditable) return true;
    }
    return false;
  }

  function isOverlayModalOpen() {
    var doc = getDocument();
    if (!doc || !doc.getElementById) return false;
    var br = doc.getElementById('ov-replay-browser-modal');
    if (br && br.classList && br.classList.contains('open')) return true;
    var sv = doc.getElementById('ov-replay-save-modal');
    if (sv && sv.classList && sv.classList.contains('open')) return true;
    return false;
  }

  function handleKeyDown(e) {
    if (!pb.active || !e) return false;
    if (e._ovReplayHandled) return true;
    if (isOverlayModalOpen()) return false;
    if (isTextInputFocused(e)) return false;

    var code = e.code || '';
    var key = typeof e.key === 'string' ? e.key : '';
    var keyLower = key.toLowerCase();

    function markHandled() {
      e._ovReplayHandled = true;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      showControls();
    }

    // Escape: close popover -> exit fullscreen -> show controls / highlight back button (NEVER open gameplay Pause Menu)
    if (code === 'Escape' || key === 'Escape') {
      markHandled();
      if (pb.activePopover) {
        pb.activePopover = null;
        updateTimelineBarUI();
        return true;
      }
      if (isFullscreen()) {
        toggleFullscreen();
        return true;
      }
      if (pb.ended) {
        stopPlayback();
        return true;
      }
      var docEsc = getDocument();
      var exitBtn = docEsc && docEsc.getElementById ? docEsc.getElementById('ov-tl-exit') : null;
      if (exitBtn && typeof exitBtn.focus === 'function') {
        try { exitBtn.focus(); } catch (_) {}
      }
      flashCenterFeedback('Press Back to exit', '');
      return true;
    }

    // Space or K: Play / Pause
    if (code === 'Space' || code === 'KeyK' || key === ' ' || keyLower === 'k') {
      markHandled();
      var nowPaused = togglePause();
      flashCenterFeedback(nowPaused ? 'Paused' : 'Playing', nowPaused ? 'pause' : 'play');
      return true;
    }

    // ArrowLeft or J: Seek -5s
    if (code === 'ArrowLeft' || code === 'KeyJ' || key === 'ArrowLeft' || keyLower === 'j') {
      markHandled();
      seek(pb.playTimeMs - 5000);
      flashCenterFeedback('-5s', 'back5');
      return true;
    }

    // ArrowRight or L: Seek +5s
    if (code === 'ArrowRight' || code === 'KeyL' || key === 'ArrowRight' || keyLower === 'l') {
      markHandled();
      seek(pb.playTimeMs + 5000);
      flashCenterFeedback('+5s', 'fwd5');
      return true;
    }

    // F: Toggle Fullscreen
    if ((code === 'KeyF' || keyLower === 'f') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      markHandled();
      var fsNow = toggleFullscreen();
      flashCenterFeedback(fsNow ? 'Fullscreen' : 'Exit Fullscreen', 'fs');
      return true;
    }

    // M: Mute / Unmute audio (never open World Map)
    if ((code === 'KeyM' || keyLower === 'm') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      markHandled();
      toggleMute();
      return true;
    }

    // 0-9: Jump to 0% - 90% of video
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      var digit = -1;
      if (code && code.length === 6 && code.indexOf('Digit') === 0) {
        digit = parseInt(code.charAt(5), 10);
      } else if (key.length === 1 && key >= '0' && key <= '9') {
        digit = parseInt(key, 10);
      }
      if (digit >= 0 && digit <= 9) {
        markHandled();
        var targetPctMs = Math.round(pb.durationMs * (digit / 10));
        seek(targetPctMs);
        flashCenterFeedback((digit * 10) + '%', '');
        return true;
      }
    }

    return false;
  }

  function bindPlaybackInputListeners() {
    var doc = getDocument();
    var g = getGlobal();
    if (!doc || pb.boundHandlers) return;
    var onDown = function (e) {
      if (!pb.active || pb.cameraMode !== 'freecam') return;
      if (e.target && e.target.closest && e.target.closest('#ov-replay-timeline, #ov-vp-topbar, #ov-vp-studio-drawer, #ov-vp-end-overlay, #ov-replay-browser-modal, #ov-replay-save-modal')) return;
      pb.dragLookActive = true;
      pb.dragMovedDist = 0;
      pb.dragLastX = e.clientX;
      pb.dragLastY = e.clientY;
    };
    var onMove = function (e) {
      if (!pb.active) return;
      showControls();
      if (!pb.dragLookActive || pb.cameraMode !== 'freecam') return;
      var dx = e.clientX - pb.dragLastX;
      var dy = e.clientY - pb.dragLastY;
      pb.dragMovedDist += Math.hypot(dx, dy);
      pb.dragLastX = e.clientX;
      pb.dragLastY = e.clientY;
      pb.cam.yaw -= dx * 0.0045;
      pb.cam.pitch = clamp(pb.cam.pitch - dy * 0.0045, -1.5, 1.5);
    };
    var onUp = function () {
      pb.dragLookActive = false;
    };
    var onKey = function (e) {
      if (!pb.active) return;
      handleKeyDown(e);
    };
    var onFsChange = function () {
      if (!pb.active) return;
      updateTimelineBarUI();
    };
    doc.addEventListener('mousedown', onDown);
    doc.addEventListener('mousemove', onMove);
    doc.addEventListener('mouseup', onUp);
    if (g && typeof g.addEventListener === 'function') {
      g.addEventListener('keydown', onKey);
    } else {
      doc.addEventListener('keydown', onKey);
    }
    doc.addEventListener('fullscreenchange', onFsChange);
    pb.boundHandlers = { onDown: onDown, onMove: onMove, onUp: onUp, onKey: onKey, onFsChange: onFsChange };
  }

  function unbindPlaybackInputListeners() {
    var doc = getDocument();
    var g = getGlobal();
    if (!doc || !pb.boundHandlers) return;
    if (typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('mousedown', pb.boundHandlers.onDown);
      doc.removeEventListener('mousemove', pb.boundHandlers.onMove);
      doc.removeEventListener('mouseup', pb.boundHandlers.onUp);
      doc.removeEventListener('fullscreenchange', pb.boundHandlers.onFsChange);
    }
    if (g && typeof g.removeEventListener === 'function') {
      g.removeEventListener('keydown', pb.boundHandlers.onKey);
    } else if (typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('keydown', pb.boundHandlers.onKey);
    }
    pb.boundHandlers = null;
    pb.dragLookActive = false;
    pb.dragMovedDist = 0;
  }

  // ===========================================================================
  // WebM Video Recording & Download (canvas.captureStream + MediaRecorder)
  // ===========================================================================

  function canExportVideo(game) {
    var g = getGlobal();
    var targetGame = game || pb.game;
    var canvas = targetGame && (targetGame.canvas || (targetGame.renderer && targetGame.renderer.canvas));
    return Boolean(
      canvas &&
      typeof canvas.captureStream === 'function' &&
      g && typeof g.MediaRecorder === 'function'
    );
  }

  function pickWebmMimeType(withAudio) {
    var g = getGlobal();
    if (!g || typeof g.MediaRecorder !== 'function') return '';
    if (typeof g.MediaRecorder.isTypeSupported !== 'function') return 'video/webm';
    var candidates = withAudio
      ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (var i = 0; i < candidates.length; i++) {
      try {
        if (g.MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      } catch (_) {}
    }
    return '';
  }

  function getAudioCaptureStream(game) {
    var audio = getAudioEngine(game);
    if (!audio) return null;
    try {
      if (typeof audio.getMediaStream === 'function') return audio.getMediaStream() || null;
      if (typeof audio.getCaptureStream === 'function') return audio.getCaptureStream() || null;
      if (typeof audio.createCaptureStream === 'function') return audio.createCaptureStream() || null;
    } catch (_) {}
    return null;
  }

  function triggerBlobDownload(blob, filename) {
    var doc = getDocument();
    var g = getGlobal();
    if (!doc || !g || !g.URL || typeof g.URL.createObjectURL !== 'function') return;
    var url = g.URL.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url;
    a.download = filename;
    doc.body.appendChild(a);
    a.click();
    doc.body.removeChild(a);
    setTimeout(function () { try { g.URL.revokeObjectURL(url); } catch (_) {} }, 1500);
  }

  function finishVideoExport(canceled) {
    var recInst = pb.exportRecorder;
    var stream = pb.exportStream;
    pb.exportCancelRequested = Boolean(canceled);
    pb.exportRecorder = null;
    pb.exportStream = null;

    if (recInst && recInst.state && recInst.state !== 'inactive') {
      try { recInst.stop(); } catch (_) {}
    } else {
      pb.exporting = false;
      pb.exportChunks = [];
      pb.loop = pb.exportPrevLoop;
      pb.speed = pb.exportPrevSpeed;
      updateTimelineBarUI();
    }
    if (stream && typeof stream.getTracks === 'function') {
      var tracks = stream.getTracks();
      for (var i = 0; i < tracks.length; i++) {
        try { tracks[i].stop(); } catch (_) {}
      }
    }
  }

  function cancelVideoExport() {
    if (!pb.exporting) return false;
    finishVideoExport(true);
    showToastSafe(pb.game, 'Video export canceled');
    return true;
  }

  function exportVideoWebm() {
    if (!pb.active || !pb.replay) return false;
    if (pb.exporting) {
      cancelVideoExport();
      return false;
    }
    if (!canExportVideo(pb.game)) {
      showToastSafe(pb.game, 'Video export (.webm) is not supported in this browser');
      return false;
    }
    var g = getGlobal();
    var canvas = pb.game && (pb.game.canvas || (pb.game.renderer && pb.game.renderer.canvas));

    try {
      var videoStream = canvas.captureStream(30);
      var stream = videoStream;
      var hasAudioTracks = false;

      // Best-effort audio track muxing when WebAudio MediaStreamDestination is exposed
      var audioStream = getAudioCaptureStream(pb.game);
      if (audioStream && typeof audioStream.getAudioTracks === 'function' && typeof g.MediaStream === 'function') {
        var aTracks = audioStream.getAudioTracks();
        if (aTracks && aTracks.length > 0) {
          var combinedTracks = videoStream.getVideoTracks().concat(aTracks);
          stream = new g.MediaStream(combinedTracks);
          hasAudioTracks = true;
        }
      }

      var mimeType = pickWebmMimeType(hasAudioTracks);
      if (!mimeType && hasAudioTracks) {
        stream = videoStream;
        hasAudioTracks = false;
        mimeType = pickWebmMimeType(false);
      }
      if (!mimeType) {
        showToastSafe(pb.game, 'No supported WebM video codec available');
        return false;
      }

      var recorder = new g.MediaRecorder(stream, { mimeType: mimeType, videoBitsPerSecond: 4000000 });
      pb.exportStream = stream;
      pb.exportRecorder = recorder;
      pb.exportChunks = [];
      pb.exportCancelRequested = false;
      pb.exportPrevLoop = pb.loop;
      pb.exportPrevSpeed = pb.speed;
      pb.exporting = true;
      pb.loop = false;
      pb.ended = false;
      pb.activePopover = null;
      showControls();

      recorder.ondataavailable = function (ev) {
        if (ev && ev.data && ev.data.size > 0) {
          pb.exportChunks.push(ev.data);
        }
      };
      recorder.onstop = function () {
        var wasCanceled = pb.exportCancelRequested;
        var chunks = pb.exportChunks.slice();
        pb.exporting = false;
        pb.exportChunks = [];
        pb.exportCancelRequested = false;
        pb.loop = pb.exportPrevLoop;
        pb.speed = pb.exportPrevSpeed;
        if (!wasCanceled && chunks.length > 0) {
          var blob = new g.Blob(chunks, { type: mimeType });
          var rawTitle = (pb.meta && pb.meta.title) || 'openvoxel_replay';
          var safeName = String(rawTitle).replace(/[^a-z0-9_-]+/gi, '_').toLowerCase().slice(0, 48) || 'openvoxel_replay';
          triggerBlobDownload(blob, safeName + '.webm');
          showToastSafe(pb.game, 'Downloaded ' + safeName + '.webm');
        }
        updateTimelineBarUI();
      };
      recorder.onerror = function () {
        finishVideoExport(true);
        showToastSafe(pb.game, 'Video export failed');
      };

      seek(0);
      pb.paused = false;
      recorder.start(250);
      updateTimelineBarUI();
      return true;
    } catch (_) {
      pb.exporting = false;
      showToastSafe(pb.game, 'Could not start .webm video export');
      return false;
    }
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
    pb.meta = Object.assign({
      id: opts.id || '',
      title: opts.title || (decoded.header && decoded.header.playerName ? decoded.header.playerName + "'s Replay" : 'Replay'),
      ownerName: opts.ownerName || opts.author || (decoded.header && decoded.header.playerName) || 'Builder',
      visibility: opts.visibility || 'public',
      views: Number(opts.views) || 0,
      likes: Number(opts.likes) || 0,
      liked: Boolean(opts.liked),
      local: Boolean(opts.local),
      shareToken: opts.shareToken || ''
    }, meta || {});
    pb.durationMs = Math.max(0, Number(decoded.durationMs) || 0);
    pb.playTimeMs = 0;
    pb.paused = Boolean(opts.startPaused);
    pb.ended = false;
    pb.loop = Boolean(opts.loop);
    pb.speed = SPEED_RATES.indexOf(opts.speed) !== -1 ? opts.speed : 1;
    pb.blockCursor = 0;
    pb.soundCursor = 0;
    pb.playingSound = false;
    pb.mobTracks = buildMobTracks(decoded);
    pb.cameraMode = CAMERA_MODES.indexOf(opts.cameraMode) !== -1 ? opts.cameraMode : 'pov';
    pb.keyframes = Array.isArray(decoded.keyframes) ? decoded.keyframes.map(function (k) { return Object.assign({}, k); }) : [];
    pb.useKeyframes = pb.keyframes.length >= 2;
    pb.studioOpen = pb.cameraMode === 'freecam' || pb.useKeyframes;
    pb.controlsVisible = true;
    pb.inactivityMs = 0;
    pb.hoveringControls = false;
    pb.scrubberDragging = false;
    pb.activePopover = null;
    pb.timelineAccumMs = 0;
    pb.returnToSaveModal = Boolean(opts.returnToSaveModal);
    pb.returnToBrowser = Boolean(opts.returnToBrowser);

    if (game) {
      pb.savedGameState = {
        dayTime: game.dayTime,
        weather: game.weather,
        cameraMode: game.player ? game.player.cameraMode : 0
      };
    } else {
      pb.savedGameState = null;
    }

    var audio = getAudioEngine(game);
    if (audio && typeof audio.isMuted === 'function') {
      try {
        pb.savedAudioMuted = Boolean(audio.isMuted());
        pb.muted = pb.savedAudioMuted;
      } catch (_) {
        pb.savedAudioMuted = null;
        pb.muted = false;
      }
    } else {
      pb.savedAudioMuted = null;
      pb.muted = false;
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
      x: anchor.x,
      y: anchor.y + 1.62,
      z: anchor.z,
      yaw: anchor.yaw || 0,
      pitch: anchor.pitch || 0,
      fov: getBaseFov(game)
    };

    // Release pointer lock & hide all gameplay HUD chrome cleanly
    releasePointerLockSafe(game);
    hideGameplayHud();

    // Ensure world starts at t=0 state and positions POV camera accurately
    seek(0);
    bindPlaybackInputListeners();

    if (!opts.silent) {
      mountTimelineBar();
      updateTimelineBarUI();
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
        views: Number(replayInput.views) || 0,
        likes: Number(replayInput.likes) || 0,
        liked: Boolean(replayInput.liked || opts.liked),
        local: Boolean(replayInput.local || opts.local),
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
    if (pb.durationMs <= 0 || target < pb.durationMs) {
      pb.ended = false;
    }
    scrubBlocksTo(target);
    // Sync sound cursor silently on seek/scrub so seeking never spams audio
    var soundsList = pb.replay && Array.isArray(pb.replay.sounds) ? pb.replay.sounds : [];
    pb.soundCursor = target <= 0 ? 0 : findTargetSoundCursor(soundsList, target);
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
    pb.speed = clamp(num, 0.25, 16);
    updateTimelineBarUI();
    return pb.speed;
  }

  function setPaused(paused) {
    pb.paused = Boolean(paused);
    if (!pb.paused) {
      pb.ended = false;
      pb.inactivityMs = 0;
    } else {
      pb.controlsVisible = true;
      pb.inactivityMs = 0;
    }
    updateTimelineBarUI();
    syncControlsVisibilityDOM();
    return pb.paused;
  }

  function restart() {
    if (!pb.active) return false;
    pb.ended = false;
    seek(0);
    setPaused(false);
    flashCenterFeedback('Watch Again', 'replay');
    return true;
  }

  function togglePause() {
    if (pb.active && (pb.ended || (pb.paused && pb.playTimeMs >= pb.durationMs && pb.durationMs > 0))) {
      pb.ended = false;
      seek(0);
      return setPaused(false);
    }
    return setPaused(!pb.paused);
  }

  function setLoop(loop) {
    pb.loop = Boolean(loop);
    updateTimelineBarUI();
    return pb.loop;
  }

  function setCameraMode(mode) {
    var m = String(mode || '').toLowerCase();
    if (CAMERA_MODES.indexOf(m) === -1) return pb.cameraMode;
    var prevMode = pb.cameraMode;
    pb.cameraMode = m;
    // Selecting a manual camera mode pauses spline path override so user controls take effect immediately
    pb.useKeyframes = false;
    // Show 3D Studio keyframe bar only when switching into Freecam; tuck away cleanly on normal viewing modes
    if (m === 'freecam') {
      pb.studioOpen = true;
      // When transitioning from POV to freecam, step slightly back if cam is at exact eye so user sees actor
      if (prevMode === 'pov' && pb.lastActor) {
        pb.cam.x = pb.lastActor.x + Math.sin(pb.lastActor.yaw) * 4.5;
        pb.cam.y = pb.lastActor.y + 3.5;
        pb.cam.z = pb.lastActor.z + Math.cos(pb.lastActor.yaw) * 4.5;
        pb.cam.pitch = clamp(pb.cam.pitch - 0.15, -1.4, 1.4);
      }
    } else {
      pb.studioOpen = false;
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
    var prevGame = pb.game;
    var prevReplay = pb.replay;
    var shouldReturnSave = !opts.silent && (opts.reopenSaveModal || pb.returnToSaveModal);
    var shouldReturnBrowser = !opts.silent && opts.reopenBrowser;

    if (pb.exporting) {
      finishVideoExport(true);
    }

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
    // Restore previous audio mute state if we modified it during playback
    if (pb.savedAudioMuted !== null) {
      var audio = getAudioEngine(pb.game);
      if (audio && typeof audio.setMuted === 'function') {
        try { audio.setMuted(pb.savedAudioMuted); } catch (_) {}
      }
      pb.muted = pb.savedAudioMuted;
      pb.savedAudioMuted = null;
    }
    if (pb.feedbackTimer) {
      clearTimeout(pb.feedbackTimer);
      pb.feedbackTimer = null;
    }

    unbindPlaybackInputListeners();
    hideTimelineBar();
    restoreGameplayHud();

    pb.active = false;
    pb.ended = false;
    pb.studioOpen = false;
    pb.activePopover = null;
    pb.controlsVisible = true;
    pb.inactivityMs = 0;
    pb.hoveringControls = false;
    pb.scrubberDragging = false;
    pb.returnToSaveModal = false;
    pb.returnToBrowser = false;
    pb.replay = null;
    pb.meta = null;
    pb.lastActor = null;
    pb.blockCursor = 0;
    pb.soundCursor = 0;
    pb.playingSound = false;
    pb.mobTracks = [];
    pb.game = null;

    if (shouldReturnBrowser) {
      openBrowser(prevGame);
    } else if (shouldReturnSave && prevReplay) {
      openSaveModal(prevGame, prevReplay);
    } else if (!opts.silent) {
      showToastSafe(prevGame, 'Exited replay playback');
    }
    return true;
  }

  function tickPlayback(game, dt) {
    if (!pb.active || !pb.replay) return null;
    var clampedDt = clamp(Number(dt) || 0, 0, 0.25);
    var g = game || pb.game;
    var justEnded = false;

    if (!pb.paused && pb.durationMs > 0) {
      var prevMs = pb.playTimeMs;
      var nextMs = prevMs + clampedDt * 1000 * pb.speed;
      if (nextMs >= pb.durationMs) {
        if (pb.exporting) {
          pb.playTimeMs = pb.durationMs;
          scrubBlocksTo(pb.durationMs);
          triggerReplaySounds(g, prevMs, pb.durationMs);
          pb.paused = true;
          pb.ended = true;
          pb.controlsVisible = true;
          justEnded = true;
          finishVideoExport(false);
        } else if (pb.loop) {
          triggerReplaySounds(g, prevMs, pb.durationMs);
          seek(0);
        } else {
          pb.playTimeMs = pb.durationMs;
          scrubBlocksTo(pb.durationMs);
          triggerReplaySounds(g, prevMs, pb.durationMs);
          pb.paused = true;
          pb.ended = true;
          pb.controlsVisible = true;
          pb.inactivityMs = 0;
          justEnded = true;
        }
      } else {
        pb.playTimeMs = nextMs;
        pb.ended = false;
        scrubBlocksTo(pb.playTimeMs);
        triggerReplaySounds(g, prevMs, pb.playTimeMs);
      }
    }

    var env = sampleEnvironmentAt(pb.replay, pb.playTimeMs);
    if (g) {
      g.dayTime = env.dayTime;
      g.weather = env.weather;
    }

    updatePlaybackCamera(g, clampedDt);

    // Auto-hide video controls after ~2.5s of inactivity while actively playing
    if (!pb.paused && !pb.ended && !pb.hoveringControls && !pb.scrubberDragging && !pb.activePopover && !pb.exporting) {
      pb.inactivityMs += clampedDt * 1000;
      if (pb.inactivityMs >= AUTO_HIDE_DELAY_MS && pb.controlsVisible) {
        pb.controlsVisible = false;
        syncControlsVisibilityDOM();
      }
    } else {
      pb.inactivityMs = 0;
      if (!pb.controlsVisible) {
        pb.controlsVisible = true;
        syncControlsVisibilityDOM();
      }
    }

    pb.timelineAccumMs += clampedDt * 1000;
    if (justEnded || pb.timelineAccumMs >= 60) {
      pb.timelineAccumMs = 0;
      updateTimelineBarUI();
    }

    return getRenderOverride();
  }

  function getRenderOverride() {
    if (!pb.active) return null;
    var env = sampleEnvironmentAt(pb.replay, pb.playTimeMs);
    var actor = pb.lastActor || getActorState(pb.playTimeMs);
    var isPov = !pb.useKeyframes && pb.cameraMode === 'pov';
    var povHeld = null;
    var povOffhand = null;
    if (isPov && actor) {
      var bobS = actor.walkPhase ? Math.sin(actor.walkPhase) * 0.045 : 0;
      var bobC = actor.walkPhase ? Math.abs(Math.cos(actor.walkPhase)) * 0.035 : 0;
      var sampledLight = 240;
      var w = pb.game && pb.game.world ? pb.game.world : null;
      if (w && typeof w.getPackedLight === 'function') {
        try {
          sampledLight = w.getPackedLight(Math.floor(pb.cam.x), Math.floor(pb.cam.y), Math.floor(pb.cam.z));
        } catch (_) {}
      }
      if (actor.offhandItemId > 0) {
        povOffhand = {
          id: actor.offhandItemId,
          bobX: bobS * 0.85,
          bobY: bobC * 0.85,
          handBobX: bobS * 0.85,
          handBobY: bobC * 0.85,
          light: sampledLight,
          isBlocking: Boolean(actor.isBlocking),
          blocking: Boolean(actor.isBlocking)
        };
      }
      povHeld = {
        id: actor.heldItemId || 0,
        swingProgress: actor.swingProgress || 0,
        attackAnim: actor.swingProgress || 0,
        bobX: bobS,
        bobY: bobC,
        handBobX: bobS,
        handBobY: bobC,
        light: sampledLight,
        isBlocking: Boolean(actor.isBlocking),
        blocking: Boolean(actor.isBlocking && !povOffhand),
        offhand: povOffhand
      };
    }
    var replayMobs = getPlaybackMobs(pb.playTimeMs);
    return {
      active: true,
      camPos: [pb.cam.x, pb.cam.y, pb.cam.z],
      yaw: pb.cam.yaw,
      pitch: pb.cam.pitch,
      fovDeg: pb.cam.fov || 75,
      cameraMode: 0, // Renderer uses exact camPos/yaw/pitch in mode 0; actor only rendered outside POV
      replayCameraMode: pb.cameraMode,
      useKeyframes: pb.useKeyframes,
      showActor: !isPov,
      hideActor: isPov,
      heldItem: povHeld,
      offhandItem: povOffhand,
      actor: actor,
      mobs: replayMobs,
      dayTime: env.dayTime,
      weather: env.weather,
      playTimeMs: pb.playTimeMs,
      durationMs: pb.durationMs,
      paused: pb.paused,
      ended: pb.ended,
      controlsVisible: pb.controlsVisible,
      studioOpen: pb.studioOpen,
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
        return startPlayback(game, rep, { cameraMode: 'pov', shareToken: token });
      });
    });
  }

  // ===========================================================================
  // UI Overlay (Recording Pill, Modern Video Player, Save Modal, Browser Modal)
  // Strict XSS escaping via escHtml() and textContent everywhere!
  // Zero external URLs (omit xmlns attributes on inline SVG icons).
  // ===========================================================================

  var ICON_PLAY = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>';
  var ICON_PAUSE = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
  var ICON_REPLAY = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>';
  var ICON_REWIND = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="11,19 2,12 11,5"/><polygon points="22,19 13,12 22,5"/></svg>';
  var ICON_FORWARD = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="13,19 22,12 13,5"/><polygon points="2,19 11,12 2,5"/></svg>';
  var ICON_VOL = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.5 9.5 0 0 1 0 14"/></svg>';
  var ICON_MUTE = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
  var ICON_CAM = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"/><polygon points="22 8 16 12 22 16 22 8" fill="currentColor"/></svg>';
  var ICON_DOWNLOAD = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
  var ICON_FS_ENTER = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  var ICON_FS_EXIT = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  var ICON_HEART = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.3l7.8-7.8 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>';
  var ICON_SHARE = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
  var ICON_BACK = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>';
  var ICON_CLOSE = '<svg class="ov-vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  function injectStyles() {
    var doc = getDocument();
    if (!doc || doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      /* Theater mode: guarantee zero gameplay HUD chrome leaks over video playback */
      'body.ov-replay-theater #hud,body.ov-replay-theater #hud-top-left,body.ov-replay-theater #mini-hud,body.ov-replay-theater #fps-counter-hud,body.ov-replay-theater #crosshair,body.ov-replay-theater #crosshair-cooldown,body.ov-replay-theater #bow-reticle,body.ov-replay-theater #hotbar,body.ov-replay-theater #status-bars,body.ov-replay-theater #hud-bottom,body.ov-replay-theater #chat-wrap,body.ov-replay-theater #boss-bar,body.ov-replay-theater #status-effects-hud,body.ov-replay-theater #f3-overlay,body.ov-replay-theater #world-labels-layer,body.ov-replay-theater #adv-toast-container,body.ov-replay-theater #underwater-overlay,body.ov-replay-theater #lava-overlay,body.ov-replay-theater #damage-vignette,body.ov-replay-theater #portal-overlay,body.ov-replay-theater #sleep-overlay,body.ov-replay-theater #minimap,body.ov-replay-theater #ov-room-hud-pill,body.ov-replay-theater #ov-minigame-hud{display:none!important;visibility:hidden!important}',

      /* Recording indicator pill */
      '#ov-replay-rec-pill{position:fixed;top:14px;right:14px;z-index:9200;display:none;align-items:center;gap:10px;padding:7px 12px;background:rgba(16,12,18,0.88);border:2px solid #ef4444;color:#ffffff;font-family:\'Minecraft\',monospace;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,0.65);pointer-events:auto}',
      '#ov-replay-rec-pill.visible{display:flex}',
      '.ov-rec-dot{width:10px;height:10px;background:#ef4444;display:inline-block;border-radius:50%!important;animation:ovRecPulse 1s infinite}',
      '@keyframes ovRecPulse{0%,100%{opacity:1}50%{opacity:0.25}}',

      /* Shared modal/browser buttons */
      '.ov-rep-btn{background:#3a3a3a;border:2px solid #000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.28),inset -2px -2px 0 rgba(0,0,0,0.45);color:#f0f0f0;padding:5px 10px;font-family:\'Minecraft\',monospace;font-size:12px;cursor:pointer;white-space:nowrap}',
      '.ov-rep-btn:hover{background:#525252;color:#ffffa0}',
      '.ov-rep-btn.active{background:#2d6a4f;border-color:#55ff55;color:#ffffff}',
      '.ov-rep-btn.danger{background:#7f1d1d;color:#fecaca}',
      '.ov-rep-btn.primary{background:#16a34a;border-color:#052e16;color:#ffffff}',
      '.ov-rep-btn.primary:hover{background:#22c55e;color:#ffffff}',

      /* Modern Video Player Overlay */
      '#ov-replay-player{position:fixed;inset:0;z-index:9300;display:none;pointer-events:none;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#ffffff;-webkit-font-smoothing:antialiased;user-select:none}',
      '#ov-replay-player.visible{display:block}',
      '#ov-replay-player.controls-hidden #ov-vp-topbar{opacity:0;transform:translateY(-10px);pointer-events:none}',
      '#ov-replay-player.controls-hidden #ov-replay-timeline{opacity:0;transform:translateY(10px);pointer-events:none}',
      '#ov-replay-player.controls-hidden #ov-vp-studio-drawer{opacity:0;pointer-events:none}',
      '#ov-replay-player.controls-hidden #ov-vp-stage{cursor:none}',

      /* Click-capture video viewport stage */
      '#ov-vp-stage{position:fixed;inset:0;z-index:1;pointer-events:auto;cursor:pointer;background:transparent}',
      '#ov-replay-player.mode-freecam #ov-vp-stage{cursor:grab}',
      '#ov-replay-player.mode-freecam #ov-vp-stage:active{cursor:grabbing}',

      /* Center Play/Pause/Seek Flash */
      '#ov-vp-center-flash{position:fixed;left:50%;top:50%;z-index:4;transform:translate(-50%,-50%) scale(0.84);opacity:0;pointer-events:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-width:74px;min-height:74px;padding:12px 18px;background:rgba(12,14,18,0.72);backdrop-filter:blur(6px);border-radius:999px!important;color:#ffffff;box-shadow:0 8px 28px rgba(0,0,0,0.45);transition:opacity 0.18s ease,transform 0.18s ease}',
      '#ov-vp-center-flash.pop{opacity:1;transform:translate(-50%,-50%) scale(1)}',
      '.ov-vp-flash-ico .ov-vp-ico{width:28px;height:28px;display:block}',
      '.ov-vp-flash-txt{font-size:13px;font-weight:600;letter-spacing:0.2px;white-space:nowrap}',

      /* Top Gradient Header Bar */
      '#ov-vp-topbar{position:fixed;top:0;left:0;right:0;z-index:5;display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:14px 20px 28px 20px;background:linear-gradient(to bottom,rgba(0,0,0,0.78) 0%,rgba(0,0,0,0.34) 62%,rgba(0,0,0,0) 100%);pointer-events:auto;transition:opacity 0.24s ease,transform 0.24s ease}',
      '.ov-vp-top-left{display:flex;align-items:center;gap:12px;min-width:0;flex:1}',
      '.ov-vp-top-right{display:flex;align-items:center;gap:8px;flex-shrink:0}',
      '.ov-vp-title-wrap{min-width:0;display:flex;flex-direction:column;gap:2px}',
      '#ov-vp-title{font-size:16px;font-weight:600;color:#ffffff;text-shadow:0 1px 4px rgba(0,0,0,0.85);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:48vw}',
      '#ov-vp-meta{font-size:12px;color:rgba(255,255,255,0.78);text-shadow:0 1px 3px rgba(0,0,0,0.85);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',

      /* Sleek Video Pill & Icon Buttons */
      '.ov-vp-pill-btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;background:rgba(18,20,26,0.62);border:1px solid rgba(255,255,255,0.16);border-radius:6px!important;color:#ffffff;font-family:inherit;font-size:13px;font-weight:500;cursor:pointer;backdrop-filter:blur(6px);transition:background 0.14s ease,border-color 0.14s ease,transform 0.1s ease;white-space:nowrap}',
      '.ov-vp-pill-btn:hover{background:rgba(255,255,255,0.2);border-color:rgba(255,255,255,0.34)}',
      '.ov-vp-pill-btn.active{background:rgba(34,197,94,0.28);border-color:#4ade80;color:#bbf7d0}',
      '.ov-vp-pill-btn.liked{background:rgba(239,68,68,0.26);border-color:#f87171;color:#fecaca}',
      '.ov-vp-pill-btn.liked svg{fill:#ef4444;stroke:#ef4444}',
      '.ov-vp-icon-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:34px;height:34px;padding:0 7px;background:transparent;border:none;border-radius:6px!important;color:rgba(255,255,255,0.92);font-family:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:background 0.14s ease,color 0.14s ease;white-space:nowrap}',
      '.ov-vp-icon-btn:hover{background:rgba(255,255,255,0.16);color:#ffffff}',
      '.ov-vp-icon-btn.active{color:#4ade80;background:rgba(34,197,94,0.16)}',
      '.ov-vp-ico{width:18px;height:18px;display:block;flex-shrink:0}',
      '.ov-vp-skip-txt{font-size:11px;font-weight:600;letter-spacing:-0.2px}',

      /* Bottom Sleek Gradient Video Control Bar (#ov-replay-timeline) */
      '#ov-replay-timeline{position:fixed;left:0;right:0;bottom:0;z-index:6;display:none;flex-direction:column;gap:6px;padding:30px 18px 12px 18px;background:linear-gradient(to top,rgba(0,0,0,0.9) 0%,rgba(0,0,0,0.56) 56%,rgba(0,0,0,0) 100%);pointer-events:auto;transition:opacity 0.24s ease,transform 0.24s ease}',
      '#ov-replay-timeline.visible{display:flex}',

      /* Full-Width Smooth Scrubber Bar */
      '.ov-vp-scrub-area{position:relative;width:100%;height:18px;display:flex;align-items:center;cursor:pointer;touch-action:none}',
      '.ov-vp-scrub-track{position:relative;width:100%;height:4px;background:rgba(255,255,255,0.26);border-radius:999px!important;overflow:visible;transition:height 0.12s ease}',
      '.ov-vp-scrub-area:hover .ov-vp-scrub-track,.ov-vp-scrub-area.dragging .ov-vp-scrub-track{height:6px}',
      '.ov-vp-scrub-hover{position:absolute;left:0;top:0;bottom:0;width:0%;background:rgba(255,255,255,0.34);border-radius:999px!important;pointer-events:none;opacity:0;transition:opacity 0.12s ease}',
      '.ov-vp-scrub-area:hover .ov-vp-scrub-hover{opacity:1}',
      '.ov-vp-scrub-fill{position:absolute;left:0;top:0;bottom:0;width:0%;background:linear-gradient(90deg,#22c55e,#4ade80);border-radius:999px!important;pointer-events:none}',
      '.ov-vp-scrub-thumb{position:absolute;top:50%;left:0%;width:14px;height:14px;background:#4ade80;border:2px solid #ffffff;border-radius:50%!important;transform:translate(-50%,-50%) scale(0);box-shadow:0 0 8px rgba(34,197,94,0.75);pointer-events:none;transition:transform 0.12s ease}',
      '.ov-vp-scrub-area:hover .ov-vp-scrub-thumb,.ov-vp-scrub-area.dragging .ov-vp-scrub-thumb{transform:translate(-50%,-50%) scale(1)}',
      '#ov-vp-scrub-tooltip{position:absolute;bottom:22px;left:0;transform:translateX(-50%);padding:3px 7px;background:rgba(12,14,18,0.92);border:1px solid rgba(255,255,255,0.16);border-radius:4px!important;color:#ffffff;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;pointer-events:none;opacity:0;transition:opacity 0.1s ease;white-space:nowrap}',
      '#ov-vp-scrub-tooltip.visible{opacity:1}',
      '#ov-tl-scrubber{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer;z-index:2}',
      '.ov-tl-kf-markers{position:absolute;left:0;right:0;top:-3px;height:10px;pointer-events:none;z-index:1}',
      '.ov-tl-kf-dot{position:absolute;width:6px;height:10px;background:#facc15;border:1px solid #000;border-radius:2px!important;transform:translateX(-3px)}',

      /* Bottom Controls Clusters */
      '.ov-vp-controls-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:nowrap}',
      '.ov-vp-cluster{display:flex;align-items:center;gap:4px}',
      '#ov-tl-time{margin-left:6px;font-size:13px;font-weight:500;color:rgba(255,255,255,0.92);font-variant-numeric:tabular-nums;letter-spacing:0.2px;white-space:nowrap}',

      /* Popovers (Speed & Camera selectors) */
      '.ov-vp-pop-wrap{position:relative;display:inline-flex;align-items:center}',
      '.ov-vp-popover{position:absolute;right:0;bottom:42px;min-width:148px;padding:6px;background:rgba(16,18,24,0.94);backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,0.16);border-radius:8px!important;box-shadow:0 10px 30px rgba(0,0,0,0.65);display:none;flex-direction:column;gap:2px;z-index:10}',
      '.ov-vp-popover.open{display:flex}',
      '.ov-vp-pop-title{padding:4px 8px 6px 8px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.6px;color:rgba(255,255,255,0.52);border-bottom:1px solid rgba(255,255,255,0.1);margin-bottom:3px}',
      '.ov-vp-pop-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:7px 10px;background:transparent;border:none;border-radius:5px!important;color:rgba(255,255,255,0.88);font-family:inherit;font-size:13px;text-align:left;cursor:pointer;white-space:nowrap}',
      '.ov-vp-pop-item:hover{background:rgba(255,255,255,0.12);color:#ffffff}',
      '.ov-vp-pop-item.active{background:rgba(34,197,94,0.22);color:#4ade80;font-weight:600}',
      '.ov-vp-pop-sep{height:1px;background:rgba(255,255,255,0.12);margin:4px 0}',

      /* 3D Freecam / Keyframe Studio Drawer (hidden during normal video viewing) */
      '#ov-vp-studio-drawer{position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:7;display:none;align-items:center;gap:8px;flex-wrap:wrap;max-width:calc(100vw - 28px);padding:7px 12px;background:rgba(14,16,22,0.88);backdrop-filter:blur(8px);border:1px solid rgba(74,222,128,0.4);border-radius:8px!important;box-shadow:0 8px 24px rgba(0,0,0,0.55);pointer-events:auto;transition:opacity 0.2s ease}',
      '#ov-vp-studio-drawer.open{display:flex}',
      '.ov-vp-studio-tag{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#4ade80;padding:2px 6px;background:rgba(34,197,94,0.16);border-radius:4px!important}',
      '.ov-vp-studio-hint{font-size:12px;color:rgba(255,255,255,0.72);margin-right:4px}',
      '.ov-vp-studio-btn{padding:4px 9px;background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.18);border-radius:5px!important;color:#ffffff;font-family:inherit;font-size:12px;cursor:pointer;white-space:nowrap}',
      '.ov-vp-studio-btn:hover{background:rgba(255,255,255,0.2)}',
      '.ov-vp-studio-btn.active{background:rgba(34,197,94,0.28);border-color:#4ade80;color:#bbf7d0}',

      /* WebM Export Progress Pill */
      '#ov-vp-export-pill{display:none;align-items:center;gap:8px;padding:4px 10px;background:rgba(22,101,52,0.85);border:1px solid #4ade80;border-radius:6px!important;font-size:12px;font-weight:500;color:#ffffff}',
      '#ov-vp-export-pill.visible{display:inline-flex}',
      '.ov-vp-exp-track{width:56px;height:5px;background:rgba(0,0,0,0.45);border-radius:999px!important;overflow:hidden}',
      '#ov-vp-exp-fill{height:100%;width:0%;background:#4ade80}',
      '#ov-vp-exp-cancel{background:rgba(0,0,0,0.4);border:none;border-radius:4px!important;color:#fecaca;font-size:11px;padding:2px 6px;cursor:pointer}',
      '#ov-vp-exp-cancel:hover{background:rgba(127,29,29,0.8)}',

      /* Video End Screen Overlay */
      '#ov-vp-end-overlay{position:fixed;inset:0;z-index:5;display:none;align-items:center;justify-content:center;background:rgba(8,10,14,0.68);backdrop-filter:blur(5px);pointer-events:auto}',
      '#ov-vp-end-overlay.visible{display:flex}',
      '.ov-vp-end-card{display:flex;flex-direction:column;align-items:center;gap:14px;padding:28px 34px;max-width:min(440px,90vw);background:rgba(18,20,26,0.92);border:1px solid rgba(255,255,255,0.16);border-radius:12px!important;box-shadow:0 16px 48px rgba(0,0,0,0.65);text-align:center}',
      '.ov-vp-end-kicker{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#4ade80}',
      '#ov-vp-end-title{font-size:20px;font-weight:700;color:#ffffff;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '#ov-vp-end-sub{font-size:13px;color:rgba(255,255,255,0.7)}',
      '.ov-vp-end-primary{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:200px;height:44px;padding:0 22px;background:#22c55e;border:none;border-radius:8px!important;color:#052e16;font-family:inherit;font-size:15px;font-weight:700;cursor:pointer;box-shadow:0 4px 16px rgba(34,197,94,0.4);transition:background 0.14s ease,transform 0.1s ease}',
      '.ov-vp-end-primary:hover{background:#4ade80;transform:translateY(-1px)}',
      '.ov-vp-end-actions{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}',

      /* Browser & Save Modals (Video-Platform Thumbnail Card Layout) */
      '.ov-tl-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between}',
      '.ov-tl-group{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.ov-rep-backdrop{position:fixed;inset:0;z-index:9600;background:rgba(10,10,14,0.84);display:none;align-items:center;justify-content:center;padding:18px;font-family:\'Minecraft\',monospace;color:#ffffff}',
      '.ov-rep-backdrop.open{display:flex}',
      '.ov-rep-dialog{width:min(980px,100%);max-height:88vh;display:flex;flex-direction:column;background:#1b1b20;border:2px solid #777;box-shadow:0 12px 40px rgba(0,0,0,0.8)}',
      '.ov-rep-dialog.compact{width:min(520px,100%)}',
      '.ov-rep-header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:2px solid #000;background:#26262e}',
      '.ov-rep-header h2{margin:0;font-size:17px;font-weight:normal;color:#ffffa0}',
      '.ov-rep-body{padding:14px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:12px}',
      '.ov-rep-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(268px,1fr));gap:14px}',
      '.ov-rep-card{background:rgba(0,0,0,0.48);border:2px solid #3f3f46;padding:0;display:flex;flex-direction:column;overflow:hidden;transition:border-color 0.14s ease,transform 0.14s ease}',
      '.ov-rep-card:hover{border-color:#4ade80;transform:translateY(-2px)}',
      '.ov-rep-thumb-wrap{position:relative;width:100%;aspect-ratio:16/9;background:#0e1016;overflow:hidden;cursor:pointer;border-bottom:2px solid #000}',
      '.ov-rep-thumb{width:100%;height:100%;object-fit:cover;display:block;transition:transform 0.2s ease}',
      '.ov-rep-card:hover .ov-rep-thumb{transform:scale(1.03)}',
      '.ov-rep-thumb-empty{width:100%;height:100%;background:linear-gradient(135deg,#1e293b,#0f172a);display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:12px}',
      '.ov-rep-dur-badge{position:absolute;right:7px;bottom:7px;padding:2px 6px;background:rgba(0,0,0,0.84);color:#ffffff;font-family:system-ui,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.3px;border-radius:3px!important;pointer-events:none}',
      '.ov-rep-thumb-play{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.28);opacity:0;transition:opacity 0.15s ease;pointer-events:none}',
      '.ov-rep-thumb-wrap:hover .ov-rep-thumb-play,.ov-rep-card:hover .ov-rep-thumb-play{opacity:1}',
      '.ov-rep-play-circle{width:46px;height:46px;border-radius:50%!important;background:rgba(22,163,74,0.92);border:2px solid #ffffff;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,0.55)}',
      '.ov-rep-play-tri{width:0;height:0;margin-left:3px;border-style:solid;border-width:8px 0 8px 14px;border-color:transparent transparent transparent #ffffff}',
      '.ov-rep-card-body{padding:10px;display:flex;flex-direction:column;gap:7px}',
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
    var root = doc.getElementById('ov-replay-player');
    if (root) {
      root.classList.add('visible');
      root.classList.remove('controls-hidden');
      var existingBar = doc.getElementById('ov-replay-timeline');
      if (existingBar) existingBar.classList.add('visible');
      return;
    }

    root = doc.createElement('div');
    root.id = 'ov-replay-player';
    root.className = 'visible mode-pov';

    var speedMenuHtml = '<div class="ov-vp-pop-title">Playback Speed</div>';
    for (var i = 0; i < VIDEO_SPEED_OPTIONS.length; i++) {
      var sp = VIDEO_SPEED_OPTIONS[i];
      speedMenuHtml += '<button type="button" class="ov-vp-pop-item" data-ov-speed="' + sp + '"><span>' + sp + 'x</span><span>' + (sp === 1 ? 'Normal' : '') + '</span></button>';
    }

    var camMenuHtml =
      '<div class="ov-vp-pop-title">Camera View</div>' +
      '<button type="button" class="ov-vp-pop-item" data-ov-cam="pov"><span>First-Person POV</span><span>Default</span></button>' +
      '<button type="button" class="ov-vp-pop-item" data-ov-cam="follow"><span>3rd Person</span><span></span></button>' +
      '<button type="button" class="ov-vp-pop-item" data-ov-cam="orbit"><span>Orbit</span><span></span></button>' +
      '<button type="button" class="ov-vp-pop-item" data-ov-cam="freecam"><span>3D Freecam</span><span>Studio</span></button>' +
      '<div class="ov-vp-pop-sep"></div>' +
      '<button type="button" class="ov-vp-pop-item" id="ov-vp-toggle-studio"><span>3D Studio Keyframes</span><span id="ov-vp-studio-state">OFF</span></button>';

    root.innerHTML =
      '<div id="ov-vp-stage" aria-label="Replay video viewport"></div>' +
      '<div id="ov-vp-center-flash" aria-hidden="true"></div>' +

      /* Top Gradient Overlay Bar */
      '<div id="ov-vp-topbar">' +
        '<div class="ov-vp-top-left">' +
          '<button type="button" class="ov-vp-pill-btn" id="ov-tl-exit" title="Back / Exit Replay">' + ICON_BACK + '<span>Back</span></button>' +
          '<div class="ov-vp-title-wrap">' +
            '<div id="ov-vp-title">Replay</div>' +
            '<div id="ov-vp-meta"></div>' +
          '</div>' +
        '</div>' +
        '<div class="ov-vp-top-right">' +
          '<button type="button" class="ov-vp-pill-btn" id="ov-vp-save-btn" style="display:none">Save / Publish</button>' +
          '<button type="button" class="ov-vp-pill-btn" id="ov-vp-like" title="Like Replay">' + ICON_HEART + '<span id="ov-vp-like-count">0</span></button>' +
          '<button type="button" class="ov-vp-pill-btn" id="ov-tl-share" title="Copy Share Link">' + ICON_SHARE + '<span>Share</span></button>' +
          '<button type="button" class="ov-vp-pill-btn" id="ov-vp-close" title="Close Player">' + ICON_CLOSE + '</button>' +
        '</div>' +
      '</div>' +

      /* Collapsible 3D Freecam / Keyframe Studio Drawer (Hidden by default) */
      '<div id="ov-vp-studio-drawer" aria-label="3D Camera Studio">' +
        '<span class="ov-vp-studio-tag">3D Studio</span>' +
        '<span class="ov-vp-studio-hint">Drag look · WASD + E/Q fly</span>' +
        '<button type="button" class="ov-vp-studio-btn" id="ov-tl-add-kf">+ Keyframe</button>' +
        '<button type="button" class="ov-vp-studio-btn" id="ov-tl-toggle-kf">Path (0): OFF</button>' +
        '<button type="button" class="ov-vp-studio-btn" id="ov-tl-clear-kf">Clear KFs</button>' +
        '<button type="button" class="ov-vp-studio-btn" id="ov-tl-loop">Loop: OFF</button>' +
        '<button type="button" class="ov-vp-studio-btn" id="ov-vp-back-pov">Back to POV</button>' +
      '</div>' +

      /* Video End Theater Overlay */
      '<div id="ov-vp-end-overlay" aria-label="Replay Finished">' +
        '<div class="ov-vp-end-card">' +
          '<div class="ov-vp-end-kicker">Replay Complete</div>' +
          '<div id="ov-vp-end-title">Replay</div>' +
          '<div id="ov-vp-end-sub"></div>' +
          '<button type="button" class="ov-vp-end-primary" id="ov-vp-end-replay">' + ICON_REPLAY + '<span>Watch Again</span></button>' +
          '<div class="ov-vp-end-actions">' +
            '<button type="button" class="ov-vp-pill-btn" id="ov-vp-end-share">' + ICON_SHARE + '<span>Copy Share Link</span></button>' +
            '<button type="button" class="ov-vp-pill-btn" id="ov-vp-end-browse">All Replays</button>' +
            '<button type="button" class="ov-vp-pill-btn" id="ov-vp-end-exit">' + ICON_BACK + '<span>Back to Game</span></button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      /* Bottom Sleek Gradient Video Control Bar */
      '<div id="ov-replay-timeline" class="visible">' +
        '<div class="ov-vp-scrub-area" id="ov-vp-scrub-area">' +
          '<div id="ov-vp-scrub-tooltip">00:00</div>' +
          '<div class="ov-vp-scrub-track">' +
            '<div class="ov-vp-scrub-hover" id="ov-vp-scrub-hover"></div>' +
            '<div class="ov-vp-scrub-fill" id="ov-vp-scrub-fill"></div>' +
            '<div class="ov-vp-scrub-thumb" id="ov-vp-scrub-thumb"></div>' +
            '<div class="ov-tl-kf-markers" id="ov-tl-kf-markers"></div>' +
          '</div>' +
          '<input type="range" id="ov-tl-scrubber" min="0" max="1000" value="0" aria-label="Seek replay timeline" />' +
        '</div>' +
        '<div class="ov-vp-controls-row">' +
          '<div class="ov-vp-cluster">' +
            '<button type="button" class="ov-vp-icon-btn" id="ov-tl-playpause" title="Play / Pause (Space / K)">' + ICON_PAUSE + '</button>' +
            '<button type="button" class="ov-vp-icon-btn" id="ov-vp-back5" title="Rewind 5s (J / Left)">' + ICON_REWIND + '<span class="ov-vp-skip-txt">-5s</span></button>' +
            '<button type="button" class="ov-vp-icon-btn" id="ov-vp-fwd5" title="Forward 5s (L / Right)"><span class="ov-vp-skip-txt">+5s</span>' + ICON_FORWARD + '</button>' +
            '<button type="button" class="ov-vp-icon-btn" id="ov-vp-mute" title="Mute / Unmute (M)">' + ICON_VOL + '</button>' +
            '<span id="ov-tl-time">00:00 / 00:00</span>' +
          '</div>' +
          '<div class="ov-vp-cluster">' +
            '<div id="ov-vp-export-pill">' +
              '<span id="ov-vp-exp-label">Exporting video... 0%</span>' +
              '<div class="ov-vp-exp-track"><div id="ov-vp-exp-fill"></div></div>' +
              '<button type="button" id="ov-vp-exp-cancel">Cancel</button>' +
            '</div>' +
            '<div class="ov-vp-pop-wrap">' +
              '<button type="button" class="ov-vp-icon-btn" id="ov-vp-speed-btn" title="Playback Speed">1x</button>' +
              '<div class="ov-vp-popover" id="ov-vp-speed-menu">' + speedMenuHtml + '</div>' +
            '</div>' +
            '<div class="ov-vp-pop-wrap">' +
              '<button type="button" class="ov-vp-icon-btn" id="ov-vp-cam-btn" title="Camera Mode">' + ICON_CAM + '<span id="ov-vp-cam-label">POV</span></button>' +
              '<div class="ov-vp-popover" id="ov-vp-cam-menu">' + camMenuHtml + '</div>' +
            '</div>' +
            '<button type="button" class="ov-vp-icon-btn" id="ov-vp-export-webm" title="Download Video (.webm)">' + ICON_DOWNLOAD + '</button>' +
            '<button type="button" class="ov-vp-icon-btn" id="ov-vp-fullscreen" title="Fullscreen (F)">' + ICON_FS_ENTER + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    doc.body.appendChild(root);

    // Stage click = Play/Pause, double-click = Fullscreen (ignore freecam drags)
    var stage = doc.getElementById('ov-vp-stage');
    if (stage) {
      stage.addEventListener('click', function () {
        if (pb.activePopover) {
          pb.activePopover = null;
          updateTimelineBarUI();
          return;
        }
        if (pb.cameraMode === 'freecam' && pb.dragMovedDist >= 6) {
          pb.dragMovedDist = 0;
          return;
        }
        showControls();
        var nowPaused = togglePause();
        flashCenterFeedback(nowPaused ? 'Paused' : 'Playing', nowPaused ? 'pause' : 'play');
      });
      stage.addEventListener('dblclick', function (e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        // Undo the second click's pause toggle so double-clicking toggles fullscreen smoothly
        togglePause();
        var fsNow = toggleFullscreen();
        flashCenterFeedback(fsNow ? 'Fullscreen' : 'Exit Fullscreen', 'fs');
      });
    }

    // Hover tracking keeps controls visible while pointer is on bars or studio drawer
    function bindHoverKeep(el) {
      if (!el) return;
      el.addEventListener('mouseenter', function () {
        pb.hoveringControls = true;
        showControls();
      });
      el.addEventListener('mouseleave', function () {
        pb.hoveringControls = false;
      });
    }
    var bar = doc.getElementById('ov-replay-timeline');
    var topbar = doc.getElementById('ov-vp-topbar');
    var studioDrawer = doc.getElementById('ov-vp-studio-drawer');
    bindHoverKeep(bar);
    bindHoverKeep(topbar);
    bindHoverKeep(studioDrawer);

    // Scrubber hover tooltip + smooth scrubbing
    var scrubArea = doc.getElementById('ov-vp-scrub-area');
    var scrubber = doc.getElementById('ov-tl-scrubber');
    var scrubTooltip = doc.getElementById('ov-vp-scrub-tooltip');
    var scrubHover = doc.getElementById('ov-vp-scrub-hover');

    function updateScrubHoverAtClientX(clientX) {
      if (!scrubArea || !scrubTooltip) return;
      var rect = scrubArea.getBoundingClientRect ? scrubArea.getBoundingClientRect() : null;
      if (!rect || rect.width <= 0) return;
      var ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      var hoverMs = Math.round(ratio * pb.durationMs);
      scrubTooltip.textContent = formatTimeMs(hoverMs);
      var clampedPct = clamp(ratio * 100, 3, 97);
      scrubTooltip.style.left = clampedPct.toFixed(2) + '%';
      scrubTooltip.classList.add('visible');
      if (scrubHover) scrubHover.style.width = (ratio * 100).toFixed(2) + '%';
    }

    if (scrubArea) {
      scrubArea.addEventListener('mousemove', function (e) {
        updateScrubHoverAtClientX(e.clientX);
      });
      scrubArea.addEventListener('mouseleave', function () {
        if (!pb.scrubberDragging && scrubTooltip) scrubTooltip.classList.remove('visible');
      });
      scrubArea.addEventListener('mousedown', function (e) {
        pb.scrubberDragging = true;
        scrubArea.classList.add('dragging');
        updateScrubHoverAtClientX(e.clientX);
      });
      doc.addEventListener('mouseup', function () {
        if (pb.scrubberDragging) {
          pb.scrubberDragging = false;
          if (scrubArea) scrubArea.classList.remove('dragging');
          if (scrubTooltip) scrubTooltip.classList.remove('visible');
        }
      });
    }

    if (scrubber) {
      scrubber.addEventListener('input', function () {
        showControls();
        seek(Number(scrubber.value) || 0);
      });
    }

    // Play / Pause / Skip / Mute buttons
    var ppBtn = doc.getElementById('ov-tl-playpause');
    if (ppBtn) {
      ppBtn.addEventListener('click', function () {
        showControls();
        var nowPaused = togglePause();
        flashCenterFeedback(nowPaused ? 'Paused' : 'Playing', nowPaused ? 'pause' : 'play');
      });
    }

    var back5Btn = doc.getElementById('ov-vp-back5');
    if (back5Btn) {
      back5Btn.addEventListener('click', function () {
        showControls();
        seek(pb.playTimeMs - 5000);
        flashCenterFeedback('-5s', 'back5');
      });
    }

    var fwd5Btn = doc.getElementById('ov-vp-fwd5');
    if (fwd5Btn) {
      fwd5Btn.addEventListener('click', function () {
        showControls();
        seek(pb.playTimeMs + 5000);
        flashCenterFeedback('+5s', 'fwd5');
      });
    }

    var muteBtn = doc.getElementById('ov-vp-mute');
    if (muteBtn) muteBtn.addEventListener('click', function () { showControls(); toggleMute(); });

    // Speed & Camera popovers
    var speedBtn = doc.getElementById('ov-vp-speed-btn');
    if (speedBtn) {
      speedBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        pb.activePopover = pb.activePopover === 'speed' ? null : 'speed';
        showControls();
        updateTimelineBarUI();
      });
    }

    var camBtn = doc.getElementById('ov-vp-cam-btn');
    if (camBtn) {
      camBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        pb.activePopover = pb.activePopover === 'camera' ? null : 'camera';
        showControls();
        updateTimelineBarUI();
      });
    }

    var speedBtns = root.querySelectorAll('[data-ov-speed]');
    for (var s = 0; s < speedBtns.length; s++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var val = Number(btn.getAttribute('data-ov-speed'));
          setSpeed(val);
          pb.activePopover = null;
          flashCenterFeedback(val + 'x', '');
          updateTimelineBarUI();
        });
      })(speedBtns[s]);
    }

    var camBtns = root.querySelectorAll('[data-ov-cam]');
    for (var c = 0; c < camBtns.length; c++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var cm = btn.getAttribute('data-ov-cam');
          setCameraMode(cm);
          pb.activePopover = null;
          flashCenterFeedback(CAMERA_LABELS[cm] || cm, '');
          updateTimelineBarUI();
        });
      })(camBtns[c]);
    }

    var toggleStudioBtn = doc.getElementById('ov-vp-toggle-studio');
    if (toggleStudioBtn) {
      toggleStudioBtn.addEventListener('click', function () {
        setStudioOpen(!pb.studioOpen);
        pb.activePopover = null;
        updateTimelineBarUI();
      });
    }

    var backPovBtn = doc.getElementById('ov-vp-back-pov');
    if (backPovBtn) {
      backPovBtn.addEventListener('click', function () {
        setCameraMode('pov');
        flashCenterFeedback('POV', '');
      });
    }

    // 3D Studio Keyframe buttons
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

    var loopBtn = doc.getElementById('ov-tl-loop');
    if (loopBtn) {
      loopBtn.addEventListener('click', function () {
        setLoop(!pb.loop);
      });
    }

    // WebM Export & Cancel
    var exportBtn = doc.getElementById('ov-vp-export-webm');
    if (exportBtn) exportBtn.addEventListener('click', function () { exportVideoWebm(); });

    var expCancelBtn = doc.getElementById('ov-vp-exp-cancel');
    if (expCancelBtn) expCancelBtn.addEventListener('click', function () { cancelVideoExport(); });

    // Fullscreen
    var fsBtn = doc.getElementById('ov-vp-fullscreen');
    if (fsBtn) fsBtn.addEventListener('click', function () { toggleFullscreen(); });

    // Top bar Like, Share, Save, Back/Close
    var likeBtn = doc.getElementById('ov-vp-like');
    if (likeBtn) {
      likeBtn.addEventListener('click', function () {
        if (!pb.meta || !pb.meta.id || pb.meta.local) {
          showToastSafe(pb.game, 'Publish replay to cloud to receive likes');
          return;
        }
        toggleLike(pb.meta.id, pb.meta.shareToken || '').then(function (res) {
          if (!res.ok || !res.data) {
            showToastSafe(pb.game, (res && res.error) || 'Sign in to like replays');
            return;
          }
          pb.meta.liked = Boolean(res.data.liked);
          if (typeof res.data.likes === 'number') pb.meta.likes = res.data.likes;
          updateTimelineBarUI();
        });
      });
    }

    function handleShareClick() {
      if (!pb.meta || !pb.meta.id || pb.meta.local) {
        showToastSafe(pb.game, 'Publish replay to cloud first to get a share link');
        return;
      }
      var url = buildShareUrl(pb.meta.id, pb.meta.visibility === 'unlisted' ? pb.meta.shareToken : '');
      copyToClipboard(url, pb.game);
    }

    var shareBtn = doc.getElementById('ov-tl-share');
    if (shareBtn) shareBtn.addEventListener('click', handleShareClick);

    var saveBtn = doc.getElementById('ov-vp-save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        stopPlayback({ reopenSaveModal: true });
      });
    }

    var exitBtn = doc.getElementById('ov-tl-exit');
    if (exitBtn) exitBtn.addEventListener('click', function () { stopPlayback(); });

    var closeTopBtn = doc.getElementById('ov-vp-close');
    if (closeTopBtn) closeTopBtn.addEventListener('click', function () { stopPlayback(); });

    // End Screen buttons
    var endReplayBtn = doc.getElementById('ov-vp-end-replay');
    if (endReplayBtn) endReplayBtn.addEventListener('click', function () { restart(); });

    var endShareBtn = doc.getElementById('ov-vp-end-share');
    if (endShareBtn) endShareBtn.addEventListener('click', handleShareClick);

    var endBrowseBtn = doc.getElementById('ov-vp-end-browse');
    if (endBrowseBtn) endBrowseBtn.addEventListener('click', function () { stopPlayback({ reopenBrowser: true }); });

    var endExitBtn = doc.getElementById('ov-vp-end-exit');
    if (endExitBtn) endExitBtn.addEventListener('click', function () { stopPlayback(); });
  }

  function hideTimelineBar() {
    var doc = getDocument();
    if (!doc) return;
    var root = doc.getElementById('ov-replay-player');
    if (root) {
      root.classList.remove('visible');
      root.classList.remove('controls-hidden');
    }
    var bar = doc.getElementById('ov-replay-timeline');
    if (bar) bar.classList.remove('visible');
    var endOv = doc.getElementById('ov-vp-end-overlay');
    if (endOv) endOv.classList.remove('visible');
    var studio = doc.getElementById('ov-vp-studio-drawer');
    if (studio) studio.classList.remove('open');
  }

  function updateTimelineBarUI() {
    var doc = getDocument();
    if (!doc) return;
    var root = doc.getElementById('ov-replay-player');
    var bar = doc.getElementById('ov-replay-timeline');
    if (!bar || !pb.active) return;

    if (root) {
      root.classList.toggle('mode-freecam', pb.cameraMode === 'freecam');
      root.classList.toggle('mode-pov', pb.cameraMode === 'pov');
    }

    // Top bar metadata
    var titleEl = doc.getElementById('ov-vp-title');
    var titleStr = (pb.meta && pb.meta.title) || 'Replay';
    if (titleEl) titleEl.textContent = titleStr;

    var metaEl = doc.getElementById('ov-vp-meta');
    var ownerStr = (pb.meta && pb.meta.ownerName) || (pb.replay && pb.replay.header && pb.replay.header.playerName) || 'Builder';
    if (metaEl) {
      var metaParts = ['by ' + ownerStr];
      if (pb.meta && !pb.meta.local && pb.meta.id) {
        metaParts.push((Number(pb.meta.views) || 0) + ' views');
        metaParts.push((Number(pb.meta.likes) || 0) + ' likes');
      } else if (pb.returnToSaveModal) {
        metaParts.push('Preview');
      } else {
        metaParts.push('Local Replay');
      }
      metaEl.textContent = metaParts.join(' · ');
    }

    var saveTopBtn = doc.getElementById('ov-vp-save-btn');
    if (saveTopBtn) {
      saveTopBtn.style.display = pb.returnToSaveModal ? 'inline-flex' : 'none';
    }

    var likeBtn = doc.getElementById('ov-vp-like');
    var likeCount = doc.getElementById('ov-vp-like-count');
    if (likeBtn) {
      var canLike = Boolean(pb.meta && pb.meta.id && !pb.meta.local);
      likeBtn.style.display = canLike ? 'inline-flex' : 'none';
      likeBtn.classList.toggle('liked', Boolean(pb.meta && pb.meta.liked));
    }
    if (likeCount) {
      likeCount.textContent = String(pb.meta ? (Number(pb.meta.likes) || 0) : 0);
    }

    // Play / Pause / Replay icon
    var ppBtn = doc.getElementById('ov-tl-playpause');
    if (ppBtn) {
      ppBtn.innerHTML = pb.ended ? ICON_REPLAY : (pb.paused ? ICON_PLAY : ICON_PAUSE);
      ppBtn.setAttribute('aria-label', pb.ended ? 'Watch Again' : (pb.paused ? 'Play' : 'Pause'));
    }

    // Mute button
    var muteBtn = doc.getElementById('ov-vp-mute');
    if (muteBtn) {
      var m = isMuted();
      muteBtn.innerHTML = m ? ICON_MUTE : ICON_VOL;
      muteBtn.classList.toggle('active', m);
      muteBtn.setAttribute('aria-label', m ? 'Unmute' : 'Mute');
    }

    // Time display & smooth scrubber progress
    var timeEl = doc.getElementById('ov-tl-time');
    if (timeEl) timeEl.textContent = formatTimeMs(pb.playTimeMs) + ' / ' + formatTimeMs(pb.durationMs);

    var dur = Math.max(1, pb.durationMs);
    var pct = clamp((pb.playTimeMs / dur) * 100, 0, 100);
    var scrubber = doc.getElementById('ov-tl-scrubber');
    if (scrubber) {
      scrubber.max = String(dur);
      scrubber.value = String(Math.round(pb.playTimeMs));
    }
    var fillEl = doc.getElementById('ov-vp-scrub-fill');
    if (fillEl) fillEl.style.width = pct.toFixed(2) + '%';
    var thumbEl = doc.getElementById('ov-vp-scrub-thumb');
    if (thumbEl) thumbEl.style.left = pct.toFixed(2) + '%';

    // Speed selector & popover
    var speedLabelBtn = doc.getElementById('ov-vp-speed-btn');
    if (speedLabelBtn) {
      speedLabelBtn.textContent = pb.speed + 'x';
      speedLabelBtn.classList.toggle('active', pb.speed !== 1 || pb.activePopover === 'speed');
    }
    var speedMenu = doc.getElementById('ov-vp-speed-menu');
    if (speedMenu) speedMenu.classList.toggle('open', pb.activePopover === 'speed');

    var speedBtns = bar.querySelectorAll('[data-ov-speed]');
    for (var i = 0; i < speedBtns.length; i++) {
      var val = Number(speedBtns[i].getAttribute('data-ov-speed'));
      speedBtns[i].classList.toggle('active', Math.abs(val - pb.speed) < 0.01);
    }

    // Camera selector & popover
    var camLabel = doc.getElementById('ov-vp-cam-label');
    if (camLabel) {
      camLabel.textContent = pb.useKeyframes ? 'Path' : (CAMERA_LABELS[pb.cameraMode] || pb.cameraMode);
    }
    var camBtn = doc.getElementById('ov-vp-cam-btn');
    if (camBtn) {
      camBtn.classList.toggle('active', pb.cameraMode !== 'pov' || pb.useKeyframes || pb.activePopover === 'camera');
    }
    var camMenu = doc.getElementById('ov-vp-cam-menu');
    if (camMenu) camMenu.classList.toggle('open', pb.activePopover === 'camera');

    var camBtns = bar.querySelectorAll('[data-ov-cam]');
    for (var j = 0; j < camBtns.length; j++) {
      var cm = camBtns[j].getAttribute('data-ov-cam');
      camBtns[j].classList.toggle('active', !pb.useKeyframes && cm === pb.cameraMode);
    }

    var studioStateEl = doc.getElementById('ov-vp-studio-state');
    if (studioStateEl) studioStateEl.textContent = pb.studioOpen ? 'ON' : 'OFF';

    // 3D Freecam / Keyframe studio drawer (only visible when explicitly opened or in Freecam)
    var studioDrawer = doc.getElementById('ov-vp-studio-drawer');
    if (studioDrawer) {
      studioDrawer.classList.toggle('open', Boolean(pb.studioOpen && !pb.ended));
    }

    var toggleKfBtn = doc.getElementById('ov-tl-toggle-kf');
    if (toggleKfBtn) {
      toggleKfBtn.textContent = 'Path (' + pb.keyframes.length + '): ' + (pb.useKeyframes ? 'ON' : 'OFF');
      toggleKfBtn.classList.toggle('active', pb.useKeyframes);
    }

    var loopBtn = doc.getElementById('ov-tl-loop');
    if (loopBtn) {
      loopBtn.textContent = 'Loop: ' + (pb.loop ? 'ON' : 'OFF');
      loopBtn.classList.toggle('active', pb.loop);
    }

    var markersEl = doc.getElementById('ov-tl-kf-markers');
    if (markersEl) {
      var html = '';
      if (pb.keyframes.length > 0 && (pb.studioOpen || pb.useKeyframes)) {
        for (var k = 0; k < pb.keyframes.length; k++) {
          var kpct = clamp((pb.keyframes[k].t / dur) * 100, 0, 100).toFixed(2);
          html += '<span class="ov-tl-kf-dot" style="left:' + kpct + '%"></span>';
        }
      }
      markersEl.innerHTML = html;
    }

    // Export WebM progress pill & button state
    var exportBtn = doc.getElementById('ov-vp-export-webm');
    if (exportBtn) {
      exportBtn.classList.toggle('active', pb.exporting);
    }
    var expPill = doc.getElementById('ov-vp-export-pill');
    if (expPill) {
      expPill.classList.toggle('visible', pb.exporting);
      if (pb.exporting) {
        var expPct = Math.round(pct);
        var expLbl = doc.getElementById('ov-vp-exp-label');
        var expFill = doc.getElementById('ov-vp-exp-fill');
        if (expLbl) expLbl.textContent = 'Exporting video... ' + expPct + '%';
        if (expFill) expFill.style.width = expPct + '%';
      }
    }

    // Fullscreen icon
    var fsBtn = doc.getElementById('ov-vp-fullscreen');
    if (fsBtn) {
      var fs = isFullscreen();
      fsBtn.innerHTML = fs ? ICON_FS_EXIT : ICON_FS_ENTER;
      fsBtn.setAttribute('aria-label', fs ? 'Exit Fullscreen' : 'Fullscreen');
    }

    // Video End Overlay
    var endOv = doc.getElementById('ov-vp-end-overlay');
    if (endOv) {
      endOv.classList.toggle('visible', Boolean(pb.ended && !pb.exporting));
      if (pb.ended) {
        var endTitle = doc.getElementById('ov-vp-end-title');
        var endSub = doc.getElementById('ov-vp-end-sub');
        if (endTitle) endTitle.textContent = titleStr;
        if (endSub) endSub.textContent = 'by ' + ownerStr + ' · ' + formatDurationBadge(pb.durationMs);
      }
    }

    syncControlsVisibilityDOM();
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
    var durBadge = escHtml(formatDurationBadge(item.durationMs || 0));
    var events = Number(item.eventCount) || 0;
    var views = Number(item.views) || 0;
    var likes = Number(item.likes) || 0;
    var isLocal = Boolean(item.local);
    var isMine = Boolean(o.isMine || isLocal);
    var liked = Boolean(o.liked);

    var thumbInner = isSafeRasterDataUrl(item.thumbData)
      ? '<img class="ov-rep-thumb" src="' + escHtml(item.thumbData) + '" alt="' + safeTitle + '" />'
      : '<div class="ov-rep-thumb-empty">' + safeMode.toUpperCase() + ' · ' + durBadge + '</div>';

    var thumbHtml =
      '<div class="ov-rep-thumb-wrap" data-ov-action="play" data-ov-id="' + safeId + '" data-ov-local="' + (isLocal ? '1' : '0') + '" title="Watch ' + safeTitle + '">' +
        thumbInner +
        '<div class="ov-rep-thumb-play"><div class="ov-rep-play-circle"><span class="ov-rep-play-tri"></span></div></div>' +
        '<span class="ov-rep-dur-badge">' + durBadge + '</span>' +
      '</div>';

    var statsLine = isLocal
      ? ('LOCAL · ' + events + ' ev')
      : (views + ' views · ' + likes + ' likes · ' + safeVis.toUpperCase());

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
        '<div class="ov-rep-card-body">' +
          '<div class="ov-rep-card-title">' + safeTitle + '</div>' +
          '<div class="ov-rep-card-meta">' +
            '<span>by ' + safeOwner + '</span>' +
            '<span>' + statsLine + '</span>' +
          '</div>' +
          (safeDesc ? '<div class="ov-rep-card-desc">' + safeDesc + '</div>' : '') +
          '<div class="ov-tl-group">' + actionsHtml + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function openSaveModal(game, replay) {
    var doc = getDocument();
    if (!doc || !replay) return;
    injectStyles();
    var modal = doc.getElementById('ov-replay-save-modal');
    if (modal) modal.remove();

    var durBadge = escHtml(formatDurationBadge(replay.durationMs || 0));
    var thumbPreviewHtml = isSafeRasterDataUrl(replay.thumbData)
      ? '<img class="ov-rep-thumb" src="' + escHtml(replay.thumbData) + '" alt="Recording preview" />'
      : '<div class="ov-rep-thumb-empty">RECORDING PREVIEW · ' + durBadge + '</div>';

    modal = doc.createElement('div');
    modal.id = 'ov-replay-save-modal';
    modal.className = 'ov-rep-backdrop open';
    modal.innerHTML =
      '<div class="ov-rep-dialog compact">' +
        '<div class="ov-rep-header">' +
          '<h2>Replay Recorded</h2>' +
          '<button type="button" class="ov-rep-btn" id="ov-save-close">Close</button>' +
        '</div>' +
        '<div class="ov-rep-body">' +
          '<div class="ov-rep-thumb-wrap" id="ov-save-thumb-play" title="Watch Preview">' +
            thumbPreviewHtml +
            '<div class="ov-rep-thumb-play" style="opacity:1"><div class="ov-rep-play-circle"><span class="ov-rep-play-tri"></span></div></div>' +
            '<span class="ov-rep-dur-badge">' + durBadge + '</span>' +
          '</div>' +
          '<div id="ov-save-summary" style="font-size:12px;color:#cbd5e1"></div>' +
          '<label>Title<input type="text" id="ov-save-title" class="ov-rep-input" maxlength="80" value="My Gameplay Clip" /></label>' +
          '<label>Description<textarea id="ov-save-desc" class="ov-rep-textarea" rows="2" maxlength="280" placeholder="Describe your clip or build..."></textarea></label>' +
          '<label>Visibility<select id="ov-save-vis" class="ov-rep-select">' +
            '<option value="public">Public (Community Browser)</option>' +
            '<option value="unlisted">Unlisted (Share Link Only)</option>' +
            '<option value="private">Private (Only Me)</option>' +
          '</select></label>' +
          '<div id="ov-save-status" style="font-size:12px;color:#93c5fd"></div>' +
          '<div class="ov-tl-group">' +
            '<button type="button" class="ov-rep-btn primary" id="ov-save-preview">Watch Clip</button>' +
            '<button type="button" class="ov-rep-btn" id="ov-save-cloud">Publish Cloud</button>' +
            '<button type="button" class="ov-rep-btn" id="ov-save-local">Save Local</button>' +
            '<button type="button" class="ov-rep-btn" id="ov-save-export">.ovreplay</button>' +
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
        title: (doc.getElementById('ov-save-title') && doc.getElementById('ov-save-title').value) || 'My Gameplay Clip',
        description: (doc.getElementById('ov-save-desc') && doc.getElementById('ov-save-desc').value) || '',
        visibility: (doc.getElementById('ov-save-vis') && doc.getElementById('ov-save-vis').value) || 'public'
      };
    }

    function launchPreview() {
      var fields = readFields();
      modal.remove();
      startPlayback(game, replay, {
        cameraMode: 'pov',
        title: fields.title,
        local: true,
        returnToSaveModal: true
      });
    }

    var statusEl = doc.getElementById('ov-save-status');
    var closeBtn = doc.getElementById('ov-save-close');
    if (closeBtn) closeBtn.addEventListener('click', function () { modal.remove(); });

    var thumbPlay = doc.getElementById('ov-save-thumb-play');
    if (thumbPlay) thumbPlay.addEventListener('click', launchPreview);

    var previewBtn = doc.getElementById('ov-save-preview');
    if (previewBtn) previewBtn.addEventListener('click', launchPreview);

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

  var _browserEscHandler = null;

  function isBrowserOpen() {
    var doc = getDocument();
    if (!doc) return false;
    var modal = doc.getElementById('ov-replay-browser-modal');
    return !!(modal && modal.classList && modal.classList.contains('open'));
  }

  function closeBrowser() {
    var doc = getDocument();
    if (!doc) return;
    var modal = doc.getElementById('ov-replay-browser-modal');
    if (modal) modal.classList.remove('open');
    if (_browserEscHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', _browserEscHandler, true);
      _browserEscHandler = null;
    }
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
            '<h2>Replays &amp; Gameplay Clips</h2>' +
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
    if (!_browserEscHandler && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      _browserEscHandler = function (ev) {
        if (ev && ev.key === 'Escape' && isBrowserOpen()) {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
          closeBrowser();
        }
      };
      window.addEventListener('keydown', _browserEscHandler, true);
    }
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
        ? 'No replays yet. Press F9 in-game to record a clip or import a .ovreplay file.'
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

  function launchReplayFromBrowser(game, replayObj, opts) {
    var o = opts || {};
    var bootWorld = Promise.resolve();
    if (game && game.isPreview && typeof game.startQuickWorld === 'function') {
      var seed = replayObj && (replayObj.worldSeed || (replayObj.header && replayObj.header.worldSeed));
      var mode = replayObj && (replayObj.worldMode || (replayObj.header && replayObj.header.worldMode));
      bootWorld = Promise.resolve(game.startQuickWorld('creative', seed, mode));
    }
    return bootWorld.then(function () {
      return startPlayback(game, replayObj, Object.assign({ cameraMode: 'pov', returnToBrowser: false }, o));
    });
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
        launchReplayFromBrowser(browserState.game, item, { local: true });
      } else if (id) {
        var token = item && item.shareToken ? item.shareToken : '';
        fetchReplayById(id, token).then(function (res) {
          if (!res.ok || !res.data || !res.data.replay) {
            showToastSafe(browserState.game, (res && res.error) || 'Could not load replay');
            return;
          }
          closeBrowser();
          launchReplayFromBrowser(browserState.game, res.data.replay, {
            shareToken: token,
            liked: browserState.likedSet.has(id)
          });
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
    VIDEO_SPEED_OPTIONS: VIDEO_SPEED_OPTIONS,
    CAMERA_MODES: CAMERA_MODES,
    AUTO_HIDE_DELAY_MS: AUTO_HIDE_DELAY_MS,
    HUD_HIDE_IDS: HUD_HIDE_IDS,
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
    recordSound: recordSound,
    isRecording: function () { return rec.active; },
    getRecordingStatus: function () {
      return {
        active: rec.active,
        elapsedMs: Math.round(rec.elapsedMs),
        poseCount: rec.poses.length,
        blockCount: rec.blocks.length,
        mobEventCount: rec.mobEvents.length,
        soundCount: rec.sounds.length,
        eventCount: getTotalRecEvents(),
        estimatedBytes: rec.estimatedBytes,
        cappedOut: rec.cappedOut
      };
    },
    getLastRecordedReplay: function () { return lastRecordedReplay; },

    // Playback & Video Player Engine
    startPlayback: startPlayback,
    stopPlayback: stopPlayback,
    seek: seek,
    setSpeed: setSpeed,
    setPaused: setPaused,
    togglePause: togglePause,
    restart: restart,
    setLoop: setLoop,
    setCameraMode: setCameraMode,
    setStudioOpen: setStudioOpen,
    isStudioOpen: function () { return pb.studioOpen; },
    showControls: showControls,
    hideControls: hideControls,
    areControlsVisible: function () { return pb.controlsVisible; },
    isEnded: function () { return pb.ended; },
    toggleMute: toggleMute,
    setMuted: setMuted,
    isMuted: isMuted,
    toggleFullscreen: toggleFullscreen,
    isFullscreen: isFullscreen,
    handleKeyDown: handleKeyDown,
    canExportVideo: canExportVideo,
    exportVideoWebm: exportVideoWebm,
    cancelVideoExport: cancelVideoExport,
    isExportingVideo: function () { return pb.exporting; },
    addKeyframe: addKeyframe,
    clearKeyframes: clearKeyframes,
    setUseKeyframes: setUseKeyframes,
    getKeyframes: function () { return pb.keyframes.slice(); },
    interpolateKeyframes: interpolateKeyframes,
    getActorState: getActorState,
    getPlaybackMobs: getPlaybackMobs,
    getPlaybackSounds: function () { return pb.replay && Array.isArray(pb.replay.sounds) ? pb.replay.sounds.slice() : []; },
    getCameraState: function () { return Object.assign({ mode: pb.cameraMode, useKeyframes: pb.useKeyframes }, pb.cam); },
    getRenderOverride: getRenderOverride,
    isPlaying: function () { return pb.active; },
    getPlaybackStatus: function () {
      return {
        active: pb.active,
        playTimeMs: Math.round(pb.playTimeMs),
        durationMs: pb.durationMs,
        paused: pb.paused,
        ended: pb.ended,
        loop: pb.loop,
        speed: pb.speed,
        cameraMode: pb.cameraMode,
        useKeyframes: pb.useKeyframes,
        studioOpen: pb.studioOpen,
        controlsVisible: pb.controlsVisible,
        muted: isMuted(),
        exporting: pb.exporting,
        lastFeedback: pb.lastFeedback,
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
    isBrowserOpen: isBrowserOpen,
    openSaveModal: openSaveModal,
    escHtml: escHtml,
    isSafeRasterDataUrl: isSafeRasterDataUrl,
    renderReplayCardHtml: renderReplayCardHtml
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
