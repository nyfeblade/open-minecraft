(function (root) {
  'use strict';

  var MC = root.MC = root.MC || {};

  var CHANNEL_NAME = 'openvoxel_mp_v1';
  var DATA_CHANNEL_NAME = 'openvoxel';
  var STATE_CHANNEL_NAME = 'openvoxel-state';
  var PROTOCOL_VERSION = 1;
  var TOKEN_PREFIX = 'OV2:';
  var DEFAULT_API_BASE = '/api/rooms';

  var SYNC_INTERVAL_SEC = 1 / 20; // 20 Hz outbound player state sync
  var HEARTBEAT_INTERVAL_SEC = 2.0;
  var JOIN_RETRY_INTERVAL_SEC = 1.5;
  var PEER_TIMEOUT_SEC = 30.0;
  var RELAY_PEER_TIMEOUT_SEC = 60.0;
  var INTERP_RATE = 15.0; // Frame-rate independent smoothing fallback
  var INTERP_DELAY_WEBRTC_MS = 90; // ~90ms jitter buffer for 20 Hz snapshots
  var INTERP_DELAY_RELAY_MS = 620; // Smooth buffer matching ~600ms polite HTTP live-sync fallback
  var MAX_EXTRAPOLATION_MS = 150; // Velocity dead-reckoning cap on packet loss
  var SNAPSHOT_BUFFER_MAX = 24;
  var TELEPORT_SNAP_DIST_SQ = 100.0; // Snap instead of lerping across >10-block warps
  var ICE_GATHER_TIMEOUT_MS = 2500;
  var ICE_DISCONNECT_GRACE_MS = 5000; // Wait 5s on transient ICE 'disconnected' before failover
  var RTC_CHUNK_LIMIT = 14000;
  var RELAY_CHUNK_LIMIT = 11000; // Safe chunk size under 16KB server relay cap
  var MAX_CHAT_LEN = 256;
  var MAX_NAME_LEN = 24;
  var MAX_ROOM_LEN = 40;
  var MAX_CONSECUTIVE_404 = 3;
  var RATE_LIMIT_BASE_MS = 1000;
  var RATE_LIMIT_MAX_MS = 8000;

  // Spacefast Free-plan friendly polling & polite batched HTTP live-sync fallback constants
  var ONLINE_HOST_POLL_ACTIVE_MS = 2500;
  var ONLINE_HOST_POLL_IDLE_MS = 5000;
  var ONLINE_HOST_IDLE_THRESHOLD = 3;
  var ONLINE_GUEST_HANDSHAKE_POLL_MS = 750;
  var ONLINE_HEARTBEAT_MS = 30000;
  var ONLINE_RELAY_INTERVAL_MS = 600; // ~600ms polite active batched HTTP live-sync (prevents 429s)
  var ONLINE_RELAY_IDLE_MS = 1500; // ~1500ms relaxed interval when idle
  var ONLINE_WEBRTC_TIMEOUT_MS = 4500;
  var PAUSE_KEEPALIVE_MS = 4000;

  var VALID_DIMS = { overworld: true, nether: true, end: true };
  var VALID_GAME_MODES = {
    survival: true,
    creative: true,
    spleef: true,
    build_battle: true,
    skywars: true,
    adventure: true,
    spectator: true,
    hardcore: true
  };

  // ---------------------------------------------------------------------------
  // Utility helpers (zero external dependencies, browser + Node safe)
  // ---------------------------------------------------------------------------

  function nowMs() {
    return Date.now();
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function finiteOr(v, fallback) {
    return (typeof v === 'number' && isFinite(v)) ? v : fallback;
  }

  function round3(n) {
    return Math.round(finiteOr(n, 0) * 1000) / 1000;
  }

  function round4(n) {
    return Math.round(finiteOr(n, 0) * 10000) / 10000;
  }

  function lerpAngle(a, b, t) {
    var diff = (b - a + Math.PI) % (Math.PI * 2);
    if (diff < 0) diff += Math.PI * 2;
    diff -= Math.PI;
    return a + diff * t;
  }

  function generatePeerId() {
    var hex = '';
    try {
      if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
        var bytes = new Uint8Array(6);
        crypto.getRandomValues(bytes);
        for (var i = 0; i < bytes.length; i++) {
          hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
        }
        return 'p_' + hex;
      }
    } catch (_) {}
    hex = Math.floor(Math.random() * 0xffffffff).toString(16);
    while (hex.length < 8) hex = '0' + hex;
    return 'p_' + hex + (nowMs() & 0xffff).toString(16);
  }

  function normalizeRoom(roomName) {
    var cleaned = String(roomName == null ? 'default' : roomName)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, MAX_ROOM_LEN);
    return cleaned || 'default';
  }

  function normalizePlayerName(name) {
    var cleaned = String(name == null ? 'Player' : name)
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, MAX_NAME_LEN);
    return cleaned || 'Player';
  }

  function normalizeDimension(dim) {
    var d = typeof dim === 'string' ? dim.trim().toLowerCase() : 'overworld';
    return VALID_DIMS[d] ? d : 'overworld';
  }

  function isCustomSkinPayload(trimmed) {
    return typeof trimmed === 'string' && (/^data:/i.test(trimmed) || trimmed.charAt(0) === '{');
  }

  function isSafeCustomSkinPayload(trimmed) {
    if (typeof trimmed !== 'string' || trimmed.length > 32768) return false;
    if (/^data:/i.test(trimmed)) {
      return /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
    }
    if (trimmed.charAt(0) === '{') return true;
    return false;
  }

  function normalizeSkin(skin) {
    if (typeof skin !== 'string') return 'steve';
    var trimmed = skin.trim();
    if (!trimmed) return 'steve';
    if (isCustomSkinPayload(trimmed)) {
      return isSafeCustomSkinPayload(trimmed) ? trimmed : 'steve';
    }
    return trimmed.toLowerCase().slice(0, 64) || 'steve';
  }

  function normalizeWireSkinId(skin) {
    if (typeof skin !== 'string') return 'steve';
    var trimmed = skin.trim();
    if (!trimmed) return 'steve';
    if (isCustomSkinPayload(trimmed)) return 'custom';
    return trimmed.toLowerCase().slice(0, 32) || 'steve';
  }

  function normalizeGameMode(mode) {
    var m = String(mode == null ? 'survival' : mode).trim().toLowerCase().replace(/[\s-]+/g, '_');
    return VALID_GAME_MODES[m] ? m : 'survival';
  }

  function normalizeWorldMode(mode, fallbackGameMode) {
    if (mode == null || String(mode).trim() === '') {
      return fallbackGameMode || 'survival';
    }
    var m = String(mode).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 32);
    return m || fallbackGameMode || 'survival';
  }

  function normalizeRoomCode(code) {
    var cleaned = String(code == null ? '' : code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return (cleaned.length >= 4 && cleaned.length <= 8) ? cleaned : '';
  }

  function sanitizePlainValue(val, depth) {
    if (depth > 8 || val == null) return val == null ? null : undefined;
    var t = typeof val;
    if (t === 'string' || t === 'number' || t === 'boolean') return val;
    if (Array.isArray(val)) {
      var arr = [];
      for (var i = 0; i < val.length; i++) {
        arr.push(sanitizePlainValue(val[i], depth + 1));
      }
      return arr;
    }
    if (t === 'object') {
      var out = {};
      var keys = Object.keys(val);
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j];
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        out[k] = sanitizePlainValue(val[k], depth + 1);
      }
      return out;
    }
    return undefined;
  }

  function clonePlainObject(obj) {
    if (!obj || typeof obj !== 'object') return {};
    return sanitizePlainValue(obj, 0) || {};
  }

  function getFetchFn() {
    if (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function') {
      return globalThis.fetch.bind(globalThis);
    }
    if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
      return window.fetch.bind(window);
    }
    if (typeof fetch === 'function') {
      return fetch;
    }
    return null;
  }

  function extractAudioTracks(stream) {
    if (!stream) return [];
    if (typeof stream.getAudioTracks === 'function') {
      var audioTracks = stream.getAudioTracks();
      return Array.isArray(audioTracks) ? audioTracks.slice() : [];
    }
    if (typeof stream.getTracks === 'function') {
      var allTracks = stream.getTracks();
      if (!Array.isArray(allTracks)) return [];
      return allTracks.filter(function (t) { return !t.kind || t.kind === 'audio'; });
    }
    if (Array.isArray(stream.tracks)) {
      return stream.tracks.filter(function (t) { return !t.kind || t.kind === 'audio'; });
    }
    return [];
  }

  function unrefTimer(timer) {
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
    return timer;
  }

  function getBroadcastChannelCtor() {
    if (typeof BroadcastChannel === 'function') return BroadcastChannel;
    if (typeof globalThis !== 'undefined' && typeof globalThis.BroadcastChannel === 'function') {
      return globalThis.BroadcastChannel;
    }
    if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
      return window.BroadcastChannel;
    }
    return null;
  }

  function getRTCPeerConnectionCtor() {
    if (typeof RTCPeerConnection === 'function') return RTCPeerConnection;
    if (typeof webkitRTCPeerConnection === 'function') return webkitRTCPeerConnection;
    if (typeof globalThis !== 'undefined') {
      if (typeof globalThis.RTCPeerConnection === 'function') return globalThis.RTCPeerConnection;
      if (typeof globalThis.webkitRTCPeerConnection === 'function') return globalThis.webkitRTCPeerConnection;
    }
    if (typeof window !== 'undefined') {
      if (typeof window.RTCPeerConnection === 'function') return window.RTCPeerConnection;
      if (typeof window.webkitRTCPeerConnection === 'function') return window.webkitRTCPeerConnection;
    }
    return null;
  }

  function utf8ToBase64(str) {
    if (typeof btoa === 'function') {
      if (typeof TextEncoder === 'function') {
        var bytes = new TextEncoder().encode(str);
        var bin = '';
        for (var i = 0; i < bytes.length; i++) {
          bin += String.fromCharCode(bytes[i]);
        }
        return btoa(bin);
      }
      return btoa(unescape(encodeURIComponent(str)));
    }
    if (typeof Buffer === 'function') {
      return Buffer.from(str, 'utf8').toString('base64');
    }
    throw new Error('Base64 encoding is unavailable in this environment');
  }

  function base64ToUtf8(b64) {
    if (typeof atob === 'function') {
      var bin = atob(b64);
      if (typeof TextDecoder === 'function') {
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        return new TextDecoder().decode(bytes);
      }
      return decodeURIComponent(escape(bin));
    }
    if (typeof Buffer === 'function') {
      return Buffer.from(b64, 'base64').toString('utf8');
    }
    throw new Error('Base64 decoding is unavailable in this environment');
  }

  function normalizeSdp(sdp) {
    var text = String(sdp || '').replace(/\r?\n/g, '\r\n');
    if (text && text.slice(-2) !== '\r\n') text += '\r\n';
    return text;
  }

  function encodeSignalToken(type, sdp, peerId, playerName) {
    var payload = {
      v: 2,
      t: type === 'answer' ? 'a' : 'o',
      p: peerId,
      n: playerName,
      s: normalizeSdp(sdp)
    };
    return TOKEN_PREFIX + utf8ToBase64(JSON.stringify(payload));
  }

  function decodeSignalToken(rawCode, expectedType) {
    if (typeof rawCode !== 'string' || !rawCode.trim()) {
      throw new Error('Empty WebRTC signaling code');
    }
    var trimmed = rawCode.trim();
    var parsed = null;

    if (trimmed.charAt(0) === '{') {
      try {
        parsed = JSON.parse(trimmed);
      } catch (_) {
        throw new Error('Invalid JSON WebRTC signaling code');
      }
    } else {
      var compact = trimmed.replace(/\s+/g, '');
      if (compact.slice(0, TOKEN_PREFIX.length).toUpperCase() === TOKEN_PREFIX) {
        compact = compact.slice(TOKEN_PREFIX.length);
      }
      try {
        parsed = JSON.parse(base64ToUtf8(compact));
      } catch (_) {
        throw new Error('Corrupted or invalid OpenVoxel WebRTC token');
      }
    }

    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Malformed WebRTC signaling payload');
    }

    var type = parsed.t === 'a' || parsed.type === 'answer'
      ? 'answer'
      : (parsed.t === 'o' || parsed.type === 'offer' ? 'offer' : '');
    var sdp = normalizeSdp(parsed.s || parsed.sdp || '');

    if (!type || !sdp) {
      throw new Error('Signaling token missing SDP or type');
    }
    if (expectedType && type !== expectedType) {
      throw new Error('Expected WebRTC ' + expectedType + ' token, but received ' + type);
    }

    return {
      type: type,
      sdp: sdp,
      peerId: typeof parsed.p === 'string' && parsed.p ? parsed.p : null,
      playerName: typeof parsed.n === 'string' && parsed.n ? normalizePlayerName(parsed.n) : 'Player'
    };
  }

  function extractArmorWire(player) {
    var ids = [0, 0, 0, 0];
    var glintMask = 0;
    var src = null;
    if (player) {
      if (player.inventory && Array.isArray(player.inventory.armor)) {
        src = player.inventory.armor;
      } else if (Array.isArray(player.armor)) {
        src = player.armor;
      }
    }
    if (src) {
      for (var i = 0; i < 4; i++) {
        var slot = src[i];
        if (!slot) continue;
        if (typeof slot === 'number') {
          ids[i] = slot > 0 ? (slot | 0) : 0;
        } else if (typeof slot === 'object' && slot.id > 0) {
          ids[i] = slot.id | 0;
          if (slot.enchants && typeof slot.enchants === 'object' && Object.keys(slot.enchants).length > 0) {
            glintMask |= (1 << i);
          }
        }
      }
    }
    return { ids: ids, glintMask: glintMask };
  }

  function buildArmorSlots(ids, glintMask) {
    var out = [null, null, null, null];
    var g = glintMask | 0;
    if (!Array.isArray(ids)) return out;
    for (var i = 0; i < 4; i++) {
      var id = ids[i] | 0;
      if (id > 0) {
        var slot = { id: id, count: 1 };
        if (g & (1 << i)) {
          slot.enchants = { protection: 1 };
        }
        out[i] = slot;
      }
    }
    return out;
  }

  function extractHeldWire(player) {
    var id = 0;
    var glint = false;
    if (!player) return { id: 0, glint: false };

    var sel = null;
    if (player.inventory && typeof player.inventory.getSelected === 'function') {
      try { sel = player.inventory.getSelected(); } catch (_) { sel = null; }
    } else if (player.heldItem && typeof player.heldItem === 'object') {
      sel = player.heldItem;
    }

    if (sel && sel.id > 0) {
      id = sel.id | 0;
      glint = !!(sel.enchants && typeof sel.enchants === 'object' && Object.keys(sel.enchants).length > 0);
    } else if (typeof player.heldId === 'number' && player.heldId > 0) {
      id = player.heldId | 0;
    } else if (typeof player.heldItem === 'number' && player.heldItem > 0) {
      id = player.heldItem | 0;
    }
    return { id: id, glint: glint };
  }

  function resolveWorldState(provider, fallbackWorld) {
    var raw = null;
    if (typeof provider === 'function') {
      try { raw = provider(); } catch (_) { raw = null; }
    } else if (provider && typeof provider === 'object') {
      raw = provider;
    }
    if (!raw && fallbackWorld && typeof fallbackWorld === 'object') {
      raw = fallbackWorld;
    }
    raw = raw || {};

    var mods = null;
    if (raw.worldMods !== undefined) {
      mods = raw.worldMods;
    } else if (raw.modifications !== undefined) {
      mods = raw.modifications;
    } else if (typeof raw.exportModifications === 'function') {
      try { mods = raw.exportModifications(); } catch (_) { mods = null; }
    } else if (fallbackWorld && typeof fallbackWorld.exportModifications === 'function') {
      try { mods = fallbackWorld.exportModifications(); } catch (_) { mods = null; }
    }

    var seed = raw.seed !== undefined && raw.seed !== null
      ? raw.seed
      : (fallbackWorld && fallbackWorld.seed !== undefined && fallbackWorld.seed !== null ? fallbackWorld.seed : 0);

    var dimension = normalizeDimension(
      raw.dimension || (fallbackWorld && fallbackWorld.dimension) || 'overworld'
    );

    var gameMode = raw.gameMode
      ? normalizeGameMode(raw.gameMode)
      : (fallbackWorld && fallbackWorld.gameMode ? normalizeGameMode(fallbackWorld.gameMode) : null);

    var worldMode = raw.worldMode
      ? normalizeWorldMode(raw.worldMode, gameMode || 'survival')
      : (fallbackWorld && fallbackWorld.worldMode ? normalizeWorldMode(fallbackWorld.worldMode, gameMode || 'survival') : null);

    return {
      seed: seed,
      worldMode: worldMode,
      gameMode: gameMode,
      dimension: dimension,
      worldMods: mods || null,
      dayTime: finiteOr(raw.dayTime, 0.14),
      dayCount: finiteOr(raw.dayCount, 1),
      weather: typeof raw.weather === 'string' ? raw.weather : 'clear'
    };
  }

  function extractDimChunksDiffs(dimName, dimObj, out, cap) {
    if (!dimObj || typeof dimObj !== 'object' || !dimObj.chunks || typeof dimObj.chunks !== 'object') return;
    var chunksIn = dimObj.chunks;
    var metaIn = dimObj.chunkMeta || {};
    var chunkKeys = Object.keys(chunksIn);
    for (var i = 0; i < chunkKeys.length && out.length < cap; i++) {
      var ck = chunkKeys[i];
      var cp = ck.split(',');
      if (cp.length < 2) continue;
      var x0 = (parseInt(cp[0], 10) | 0) * 16;
      var z0 = (parseInt(cp[1], 10) | 0) * 16;
      var metaMap = {};
      var mp = metaIn[ck];
      if (Array.isArray(mp)) {
        for (var m = 0; m + 1 < mp.length; m += 2) {
          metaMap[mp[m] | 0] = mp[m + 1] & 255;
        }
      }
      var pairs = chunksIn[ck];
      if (Array.isArray(pairs)) {
        for (var j = 0; j + 1 < pairs.length && out.length < cap; j += 2) {
          var idx = pairs[j] | 0;
          var rawVal = pairs[j + 1];
          var bid = (rawVal && typeof rawVal === 'object') ? (rawVal.id & 255) : (rawVal & 255);
          var bmeta = (rawVal && typeof rawVal === 'object' && typeof rawVal.meta === 'number')
            ? (rawVal.meta & 255)
            : (metaMap[idx] || 0);
          var wy = idx >> 8;
          var lz = (idx >> 4) & 15;
          var lx = idx & 15;
          if (wy >= 0 && wy < 128) {
            out.push({ dim: dimName, x: x0 + lx, y: wy, z: z0 + lz, id: bid, meta: bmeta });
          }
        }
      }
    }
  }

  function extractCompactBlockDiffs(worldMods, limit) {
    var out = [];
    var cap = limit || 500;
    if (!worldMods) return out;
    if (Array.isArray(worldMods)) {
      for (var i = 0; i < worldMods.length && out.length < cap; i++) {
        var e = worldMods[i];
        if (!e || typeof e !== 'object') continue;
        if (typeof e.x === 'number' && typeof e.y === 'number' && typeof e.z === 'number' && typeof e.id === 'number') {
          out.push({
            dim: normalizeDimension(e.dim || e.dimension),
            x: e.x | 0,
            y: e.y | 0,
            z: e.z | 0,
            id: (e.id | 0) & 0xff,
            meta: (e.meta | 0) & 0xff
          });
        }
      }
      return out;
    }
    if (typeof worldMods === 'object') {
      // Native OpenVoxel World v4 exportModifications() format
      if (worldMods.dimensions && typeof worldMods.dimensions === 'object') {
        extractDimChunksDiffs('overworld', worldMods.dimensions.overworld, out, cap);
        extractDimChunksDiffs('nether', worldMods.dimensions.nether, out, cap);
        extractDimChunksDiffs('end', worldMods.dimensions.end, out, cap);
        if (out.length > 0) return out;
      } else if (worldMods.chunks && typeof worldMods.chunks === 'object') {
        extractDimChunksDiffs(normalizeDimension(worldMods.dimension), worldMods, out, cap);
        if (out.length > 0) return out;
      }
      var dims = Object.keys(worldMods);
      // Also supports { "x,y,z": id } or { overworld: { "x,y,z": id }, ... }
      for (var d = 0; d < dims.length && out.length < cap; d++) {
        var key = dims[d];
        var val = worldMods[key];
        if (VALID_DIMS[key] && val && typeof val === 'object') {
          var coords = Object.keys(val);
          for (var c = 0; c < coords.length && out.length < cap; c++) {
            var parts = coords[c].split(',');
            if (parts.length !== 3) continue;
            var bx = parseInt(parts[0], 10);
            var by = parseInt(parts[1], 10);
            var bz = parseInt(parts[2], 10);
            var entry = val[coords[c]];
            var bid = typeof entry === 'number' ? entry : (entry && typeof entry.id === 'number' ? entry.id : -1);
            var bmeta = entry && typeof entry.meta === 'number' ? entry.meta : 0;
            if (isFinite(bx) && isFinite(by) && isFinite(bz) && bid >= 0) {
              out.push({ dim: key, x: bx | 0, y: by | 0, z: bz | 0, id: bid & 0xff, meta: bmeta & 0xff });
            }
          }
        } else if (key.indexOf(',') !== -1) {
          var p2 = key.split(',');
          if (p2.length !== 3) continue;
          var x2 = parseInt(p2[0], 10);
          var y2 = parseInt(p2[1], 10);
          var z2 = parseInt(p2[2], 10);
          var id2 = typeof val === 'number' ? val : (val && typeof val.id === 'number' ? val.id : -1);
          var meta2 = val && typeof val.meta === 'number' ? val.meta : 0;
          if (isFinite(x2) && isFinite(y2) && isFinite(z2) && id2 >= 0) {
            out.push({ dim: 'overworld', x: x2 | 0, y: y2 | 0, z: z2 | 0, id: id2 & 0xff, meta: meta2 & 0xff });
          }
        }
      }
    }
    return out;
  }

  function createPeerRecord(peerId, name, skin, role, joinedAt) {
    return {
      peerId: peerId,
      name: normalizePlayerName(name),
      skin: normalizeSkin(skin),
      role: role === 'host' ? 'host' : 'guest',
      joinedAt: finiteOr(joinedAt, nowMs()),
      dimension: 'overworld',

      hasState: false,
      x: 0.5,
      y: 64.0,
      z: 0.5,
      tx: 0.5,
      ty: 64.0,
      tz: 0.5,
      vx: 0,
      vy: 0,
      vz: 0,

      yaw: 0,
      pitch: 0,
      tyaw: 0,
      tpitch: 0,

      walkPhase: 0,
      twalkPhase: 0,
      walkAmp: 0,

      swing: 0,
      tswing: 0,
      sneaking: false,
      sprinting: false,
      onGround: true,
      gliding: false,
      flying: false,
      inWater: false,

      heldId: 0,
      heldGlint: false,
      armorIds: [0, 0, 0, 0],
      armorGlintMask: 0,
      cosmetics: {},
      connState: 'connected',

      // Snapshot interpolation & velocity dead-reckoning buffer
      snapshots: [],
      interpDelayMs: INTERP_DELAY_WEBRTC_MS,
      lastStateSeq: 0,
      lastRemoteTs: 0,
      lastSnapLocalTs: 0,

      ageSec: 0,
      lastSeenAt: nowMs(),
      lastStateAt: 0
    };
  }

  function clonePeerSummary(peer) {
    if (!peer) return null;
    return {
      peerId: peer.peerId,
      name: peer.name,
      skin: peer.skin,
      cosmetics: clonePlainObject(peer.cosmetics),
      state: peer.connState || 'connected',
      dimension: peer.dimension,
      role: peer.role
    };
  }

  // ---------------------------------------------------------------------------
  // MultiplayerSession (instantiated once for MC.Multiplayer, or via createSession)
  // ---------------------------------------------------------------------------

  function MultiplayerSession() {
    this._peerId = generatePeerId();
    this._mode = 'none'; // 'none' | 'local' | 'webrtc' | 'online'
    this._role = 'none'; // 'none' | 'host' | 'guest'
    this._transport = 'none'; // 'none' | 'broadcast' | 'webrtc' | 'relay'
    this._room = null;
    this._playerName = 'Player';
    this._localSkin = 'steve';
    this._localCosmeticsSkin = null;
    this._localCosmetics = null;
    this._localDim = 'overworld';
    this._hostId = null;
    this._joinedAt = 0;
    this._welcomed = false;
    this._connState = 'disconnected';

    this._worldStateProvider = null;
    this._lastWorld = null;
    this._lastPlayer = null;

    // Mode 1: BroadcastChannel
    this._channel = null;

    // Mode 2 & 3: P2P WebRTC (manual & online signaled)
    this._rtcLinks = new Map(); // linkKey -> { key, pc, dc, remotePeerId, remoteName, open, isPendingOffer, online, audioSenders, pendingIce, renegotiating, pendingRenegotiate, remoteAudioStream }
    this._pendingOfferLink = null;
    this._rtcSeq = 0;
    this._activeTimers = new Set();
    this._chunkBuffers = new Map(); // cid -> { parts: [], received, total, createdAt }
    this._chunkSeq = 0;
    this._seenSignalIds = new Set();

    // Mode 3: Spacefast Online Multiplayer state
    this._apiBase = DEFAULT_API_BASE;
    this._iceServers = [];
    this._onlineRoom = null;
    this._roomToken = null;
    this._peerRates = new Map();
    this._onlineSessionToken = 0;
    this._onlinePollTimer = null;
    this._onlinePollInFlight = false;
    this._pollActive = false;
    this._onlineIdlePolls = 0;
    this._onlineHeartbeatTimer = null;
    this._onlineRelayTimer = null;
    this._onlineWebRtcFallbackTimer = null;
    this._pauseKeepaliveTimer = null;
    this._welcomeFallbackTimer = null;
    this._relayActive = false;
    this._relayOutbox = [];
    this._relayFlushInFlight = false;
    this._relayImmediateTimer = null;
    this._relayCursor = 0;
    this._seenRelayEventIds = new Set();
    this._relayPeers = new Set();
    this._relayMoving = false;
    this._consecutive404s = 0;
    this._rejoinInFlight = false;
    this._rateLimitHits = 0;
    this._rateLimitUntilMs = 0;
    this._lastRateLimitDelayMs = 0;
    this._customRelayInterval = false;
    this._onlineTimings = {
      hostPollActiveMs: ONLINE_HOST_POLL_ACTIVE_MS,
      hostPollIdleMs: ONLINE_HOST_POLL_IDLE_MS,
      guestHandshakePollMs: ONLINE_GUEST_HANDSHAKE_POLL_MS,
      heartbeatMs: ONLINE_HEARTBEAT_MS,
      relayIntervalMs: ONLINE_RELAY_INTERVAL_MS,
      relayIdleMs: ONLINE_RELAY_IDLE_MS,
      webrtcTimeoutMs: ONLINE_WEBRTC_TIMEOUT_MS
    };

    // State sequence, interpolation clock, optimistic block ordering & dedupe
    this._stateSeq = 0;
    this._interpClockMs = 0;
    this._lastLocalState = null;
    this._lastLocalStateDirty = false;
    this._lastWorldMeta = null;
    this._localBlockSeq = 0;
    this._seenBlockEditIds = new Set();
    this._pendingBlockEdits = [];
    this._pendingHostDiffs = [];

    // WebRTC Audio Track hooks for MC.Voice
    this._localAudioStream = null;
    this._remoteAudioStreams = new Map(); // peerId -> MediaStream

    // Remote peers keyed by peerId
    this._peers = new Map();

    // Sync / heartbeat / join retry accumulators
    this._syncAccum = 0;
    this._hbAccum = 0;
    this._joinRetryAccum = 0;
    this._needsInitialState = false;

    // Event listener registries (preserved across reconnects)
    this._blockListeners = [];
    this._chatListeners = [];
    this._dmListeners = [];
    this._peerListeners = [];
    this._welcomeListeners = [];
    this._remoteAudioListeners = [];
    this._cosmeticsListeners = [];
    this._emoteListeners = [];
    this._minigameListeners = [];

    this._unloadBound = null;
    this._visibilityBound = null;
    this._bindUnloadHook();
  }

  MultiplayerSession.prototype._bindUnloadHook = function () {
    if (typeof window === 'undefined' || !window || typeof window.addEventListener !== 'function') {
      return;
    }
    var self = this;
    this._unloadBound = function (ev) {
      // Never kill the room or leave when Safari/mobile puts the tab into BFCache
      if (ev && ev.type === 'pagehide' && ev.persisted) return;
      try {
        if (self._mode !== 'none') {
          self._sendLeaveBestEffort();
        }
      } catch (_) {}
    };
    window.addEventListener('pagehide', this._unloadBound);
    window.addEventListener('beforeunload', this._unloadBound);

    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      this._visibilityBound = function () {
        try {
          if (document.visibilityState === 'visible' && self._mode === 'online' && self._onlineRoom) {
            self._sendOnlineHeartbeat();
            if (self._relayActive || self._relayPeers.size > 0) {
              self._flushRelayOutbox(true);
            } else if (self._pollActive) {
              self._pollOnlineRoomOnce();
            }
          }
        } catch (_) {}
      };
      document.addEventListener('visibilitychange', this._visibilityBound);
    }
  };

  MultiplayerSession.prototype._addListener = function (list, cb) {
    if (typeof cb !== 'function') {
      return function () {};
    }
    if (list.indexOf(cb) === -1) {
      list.push(cb);
    }
    return function unsubscribe() {
      var idx = list.indexOf(cb);
      if (idx !== -1) list.splice(idx, 1);
    };
  };

  MultiplayerSession.prototype.onBlockEdit = function (cb) {
    return this._addListener(this._blockListeners, cb);
  };

  MultiplayerSession.prototype.onChat = function (cb) {
    return this._addListener(this._chatListeners, cb);
  };

  MultiplayerSession.prototype.onDirectMessage = function (cb) {
    return this._addListener(this._dmListeners, cb);
  };

  MultiplayerSession.prototype.onPeerChange = function (cb) {
    return this._addListener(this._peerListeners, cb);
  };

  MultiplayerSession.prototype.onWelcome = function (cb) {
    return this._addListener(this._welcomeListeners, cb);
  };

  MultiplayerSession.prototype.onRemoteAudioStream = function (cb) {
    return this._addListener(this._remoteAudioListeners, cb);
  };

  MultiplayerSession.prototype.onCosmetics = function (cb) {
    return this._addListener(this._cosmeticsListeners, cb);
  };

  MultiplayerSession.prototype.onEmote = function (cb) {
    return this._addListener(this._emoteListeners, cb);
  };

  MultiplayerSession.prototype.onMinigame = function (cb) {
    return this._addListener(this._minigameListeners, cb);
  };

  MultiplayerSession.prototype._emitBlockEdit = function (evt) {
    var list = this._blockListeners.slice();
    for (var i = 0; i < list.length; i++) {
      var cb = list[i];
      try {
        if (cb.length >= 4) {
          cb(evt.dim, evt.x, evt.y, evt.z, evt.id, evt.meta, evt.peerId);
        } else {
          cb(evt);
        }
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype._emitChat = function (msg) {
    var list = this._chatListeners.slice();
    for (var i = 0; i < list.length; i++) {
      var cb = list[i];
      try {
        if (cb.length >= 2) {
          cb(msg.name, msg.text, msg.peerId, msg);
        } else {
          cb(msg);
        }
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype._emitDirectMessage = function (msg) {
    var list = this._dmListeners.slice();
    for (var i = 0; i < list.length; i++) {
      var cb = list[i];
      try {
        if (cb.length >= 2) {
          cb(msg.from, msg.body, msg.peerId, msg);
        } else {
          cb(msg);
        }
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype.filterChat = function (text) {
    if (MC.ChatFilter && typeof MC.ChatFilter.filter === 'function') {
      return MC.ChatFilter.filter(text);
    }
    var cleaned = String(text == null ? '' : text).trim().slice(0, MAX_CHAT_LEN);
    return { text: cleaned, filtered: false, blocked: false, reason: null };
  };

  MultiplayerSession.prototype.findPeerByName = function (nameOrPeerId) {
    if (!nameOrPeerId) return null;
    var raw = String(nameOrPeerId).trim();
    if (!raw) return null;
    if (this._peers.has(raw)) {
      return clonePeerSummary(this._peers.get(raw));
    }
    var lower = raw.toLowerCase();
    var found = null;
    this._peers.forEach(function (p) {
      if (!found && p && p.name && p.name.toLowerCase() === lower) {
        found = clonePeerSummary(p);
      }
    });
    return found;
  };

  MultiplayerSession.prototype._emitPeerChange = function (eventType, peerSummary) {
    var status = this.getStatus();
    var payload = {
      type: eventType,
      peer: peerSummary || null,
      status: status,
      mode: status.mode,
      role: status.role,
      room: status.room,
      peerCount: status.peerCount,
      peers: status.peers
    };
    var list = this._peerListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](payload);
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype._emitWelcome = function (data) {
    var list = this._welcomeListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](data);
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype._emitRemoteAudioStream = function (peerId, stream) {
    var list = this._remoteAudioListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](peerId, stream);
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype._emitCosmetics = function (evt) {
    var list = this._cosmeticsListeners.slice();
    for (var i = 0; i < list.length; i++) {
      var cb = list[i];
      try {
        if (cb.length >= 2) {
          cb(evt.peerId, evt.skin, evt.cosmetics, evt);
        } else {
          cb(evt);
        }
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype._emitEmote = function (evt) {
    var list = this._emoteListeners.slice();
    for (var i = 0; i < list.length; i++) {
      var cb = list[i];
      try {
        if (cb.length >= 2) {
          cb(evt.peerId, evt.emoteId, evt);
        } else {
          cb(evt);
        }
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype._emitMinigame = function (evt) {
    var list = this._minigameListeners.slice();
    for (var i = 0; i < list.length; i++) {
      var cb = list[i];
      try {
        if (cb.length >= 2) {
          cb(evt.eventType, evt.payload, evt.peerId, evt);
        } else {
          cb(evt);
        }
      } catch (_) {}
    }
  };

  // ---------------------------------------------------------------------------
  // Status & Inspection
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._hasOpenRtcLink = function () {
    var openFound = false;
    this._rtcLinks.forEach(function (link) {
      if (link.open && link.dc && link.dc.readyState === 'open') {
        openFound = true;
      }
    });
    return openFound;
  };

  MultiplayerSession.prototype._computePeerConnState = function (peerId) {
    if (this._mode === 'local') {
      return this._channel ? 'connected' : 'disconnected';
    }
    if (this._mode === 'webrtc' || this._mode === 'online') {
      var foundOpen = false;
      var foundConnecting = false;
      this._rtcLinks.forEach(function (link) {
        if (link.remotePeerId === peerId) {
          if (link.open && link.dc && link.dc.readyState === 'open') {
            foundOpen = true;
          } else {
            foundConnecting = true;
          }
        }
      });
      if (foundOpen) return 'connected';
      if (this._relayPeers.has(peerId) || this._relayActive) return 'relay';
      if (foundConnecting) return 'connecting';
      if (this._mode === 'online' && this._onlineRoom) return 'connecting';
    }
    return 'disconnected';
  };

  MultiplayerSession.prototype.isConnected = function () {
    if (this._mode === 'local') {
      return this._channel !== null;
    }
    if (this._mode === 'webrtc') {
      return this._hasOpenRtcLink();
    }
    if (this._mode === 'online') {
      if (this._role === 'host') {
        return this._onlineRoom !== null;
      }
      return this._hasOpenRtcLink() || this._relayActive;
    }
    return false;
  };

  MultiplayerSession.prototype.getPeerList = function () {
    var self = this;
    var list = [];
    this._peers.forEach(function (peer) {
      var state = self._computePeerConnState(peer.peerId);
      peer.connState = state;
      list.push({
        peerId: peer.peerId,
        name: peer.name,
        skin: peer.skin,
        cosmetics: clonePlainObject(peer.cosmetics),
        state: state,
        role: peer.role,
        dimension: peer.dimension
      });
    });
    return list;
  };

  MultiplayerSession.prototype.getStatus = function () {
    var peers = this.getPeerList();
    var roomMeta = this._onlineRoom;
    return {
      mode: this._mode,
      role: this._role,
      transport: this._transport,
      room: this._room,
      roomCode: roomMeta ? roomMeta.code : null,
      roomUrl: roomMeta ? roomMeta.roomUrl : null,
      worldName: roomMeta ? roomMeta.worldName : null,
      worldMode: roomMeta ? roomMeta.worldMode : null,
      gameMode: roomMeta ? roomMeta.gameMode : null,
      visibility: roomMeta ? (roomMeta.visibility || (roomMeta.isPublic ? 'public' : 'private')) : null,
      isPublic: roomMeta ? !!roomMeta.isPublic : false,
      maxPlayers: roomMeta ? roomMeta.maxPlayers : 8,
      relayActive: this._relayActive,
      polling: this._pollActive,
      rateLimited: this._rateLimitRemainingMs() > 0,
      rateLimitBackoffMs: this._lastRateLimitDelayMs,
      peerId: this._peerId,
      playerName: this._playerName,
      hostId: this._hostId,
      connected: this.isConnected(),
      welcomed: this._welcomed,
      state: this._connState,
      peerCount: peers.length,
      peers: peers,
      capabilities: {
        broadcastChannel: !!getBroadcastChannelCtor(),
        webRTC: !!getRTCPeerConnectionCtor(),
        online: !!getFetchFn()
      }
    };
  };

  // ---------------------------------------------------------------------------
  // Mode 1: Instant Multi-Tab / Local Room via BroadcastChannel('openvoxel_mp_v1')
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype.hostLocal = function (roomName, playerName, worldStateProvider) {
    this.disconnect();

    var BC = getBroadcastChannelCtor();
    if (!BC) {
      return {
        ok: false,
        error: 'BroadcastChannel is unavailable in this environment',
        status: this.getStatus()
      };
    }

    var self = this;
    this._mode = 'local';
    this._role = 'host';
    this._transport = 'broadcast';
    this._room = normalizeRoom(roomName);
    this._playerName = normalizePlayerName(playerName);
    this._worldStateProvider = worldStateProvider || null;
    this._hostId = this._peerId;
    this._joinedAt = nowMs();
    this._welcomed = true;
    this._connState = 'hosting';
    this._syncAccum = 0;
    this._hbAccum = 0;
    this._needsInitialState = true;

    try {
      this._channel = new BC(CHANNEL_NAME);
    } catch (err) {
      this._mode = 'none';
      this._role = 'none';
      this._room = null;
      this._hostId = null;
      this._welcomed = false;
      this._connState = 'disconnected';
      return {
        ok: false,
        error: err && err.message ? err.message : 'Failed to open BroadcastChannel',
        status: this.getStatus()
      };
    }

    this._channel.onmessage = function (ev) {
      var data = ev && ev.data !== undefined ? ev.data : ev;
      self._handlePacket(data, null);
    };

    this._broadcast({
      type: 'host_announce',
      hostId: this._peerId,
      name: this._playerName,
      skin: this._localSkin,
      joinedAt: this._joinedAt
    });

    this._emitPeerChange('connected', null);

    return {
      ok: true,
      mode: 'local',
      role: 'host',
      room: this._room,
      peerId: this._peerId
    };
  };

  MultiplayerSession.prototype.joinLocal = function (roomName, playerName) {
    this.disconnect();

    var BC = getBroadcastChannelCtor();
    if (!BC) {
      return {
        ok: false,
        error: 'BroadcastChannel is unavailable in this environment',
        status: this.getStatus()
      };
    }

    var self = this;
    this._mode = 'local';
    this._role = 'guest';
    this._transport = 'broadcast';
    this._room = normalizeRoom(roomName);
    this._playerName = normalizePlayerName(playerName);
    this._worldStateProvider = null;
    this._hostId = null;
    this._joinedAt = nowMs();
    this._welcomed = false;
    this._connState = 'joining';
    this._syncAccum = 0;
    this._hbAccum = 0;
    this._joinRetryAccum = 0;
    this._needsInitialState = true;

    try {
      this._channel = new BC(CHANNEL_NAME);
    } catch (err) {
      this._mode = 'none';
      this._role = 'none';
      this._room = null;
      this._connState = 'disconnected';
      return {
        ok: false,
        error: err && err.message ? err.message : 'Failed to open BroadcastChannel',
        status: this.getStatus()
      };
    }

    this._channel.onmessage = function (ev) {
      var data = ev && ev.data !== undefined ? ev.data : ev;
      self._handlePacket(data, null);
    };

    this._broadcast({
      type: 'join',
      name: this._playerName,
      skin: this._localSkin,
      joinedAt: this._joinedAt
    });

    this._emitPeerChange('connected', null);

    return {
      ok: true,
      mode: 'local',
      role: 'guest',
      room: this._room,
      peerId: this._peerId
    };
  };

  // ---------------------------------------------------------------------------
  // Mode 2: Serverless Cross-Device P2P WebRTC (iceServers: [])
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._waitForIceGathering = function (pc) {
    var self = this;
    if (!pc || pc.iceGatheringState === 'complete') {
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      var settled = false;
      var timer = null;

      function done() {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          self._activeTimers.delete(timer);
          timer = null;
        }
        if (pc) {
          pc.onicecandidate = null;
          pc.onicegatheringstatechange = null;
        }
        resolve();
      }

      pc.onicecandidate = function (ev) {
        if (!ev || ev.candidate === null) {
          done();
        }
      };
      pc.onicegatheringstatechange = function () {
        if (pc.iceGatheringState === 'complete') {
          done();
        }
      };

      timer = setTimeout(done, ICE_GATHER_TIMEOUT_MS);
      if (timer && typeof timer.unref === 'function') {
        timer.unref();
      }
      self._activeTimers.add(timer);
    });
  };

  MultiplayerSession.prototype._sendCosmeticsToLink = function (link) {
    if (this._localCosmeticsSkin === null && this._localCosmetics === null) return false;
    var pkt = this._wrapPacket({
      type: 'cosmetics',
      name: this._playerName,
      skin: this._localCosmeticsSkin !== null ? this._localCosmeticsSkin : this._localSkin,
      cosmetics: clonePlainObject(this._localCosmetics)
    });
    if (link && link.open && link.dc && link.dc.readyState === 'open') {
      return this._sendOverDataChannel(link.dc, pkt);
    }
    return false;
  };

  MultiplayerSession.prototype._startPauseKeepalive = function () {
    if (this._pauseKeepaliveTimer !== null) return;
    var self = this;
    this._pauseKeepaliveTimer = unrefTimer(setInterval(function () {
      if (self._mode === 'none') return;
      // Send lightweight P2P-only ping over open DataChannels / BroadcastChannel so pausing
      // (when main rAF stops calling tick) NEVER triggers peer inactivity eviction.
      if (self._mode === 'local' && self._channel) {
        try {
          self._channel.postMessage(self._wrapPacket({
            type: 'ping',
            role: self._role,
            hostId: self._hostId,
            name: self._playerName,
            skin: self._localSkin,
            dim: self._localDim,
            joinedAt: self._joinedAt
          }));
        } catch (_) {}
      } else if ((self._mode === 'webrtc' || self._mode === 'online') && self._hasOpenRtcLink()) {
        var pkt = self._wrapPacket({
          type: 'ping',
          role: self._role,
          hostId: self._hostId,
          name: self._playerName,
          skin: normalizeWireSkinId(self._localSkin),
          dim: self._localDim,
          joinedAt: self._joinedAt
        });
        self._rtcLinks.forEach(function (link) {
          if (link.open && link.dc && link.dc.readyState === 'open') {
            self._sendOverDataChannel(link.dc, pkt);
          }
        });
      }
    }, PAUSE_KEEPALIVE_MS));
    this._activeTimers.add(this._pauseKeepaliveTimer);
  };

  MultiplayerSession.prototype._stopPauseKeepalive = function () {
    if (this._pauseKeepaliveTimer !== null) {
      clearInterval(this._pauseKeepaliveTimer);
      this._activeTimers.delete(this._pauseKeepaliveTimer);
      this._pauseKeepaliveTimer = null;
    }
  };

  MultiplayerSession.prototype._flushPendingBlockEdits = function () {
    if (!this._pendingBlockEdits || this._pendingBlockEdits.length === 0) return;
    if (!this.isConnected()) return;
    var queued = this._pendingBlockEdits.splice(0, this._pendingBlockEdits.length);
    for (var i = 0; i < queued.length; i++) {
      this._broadcast(queued[i]);
    }
  };

  MultiplayerSession.prototype._attachStateChannel = function (link, stateDc) {
    if (!link || !stateDc) return;
    var self = this;
    link.stateDc = stateDc;

    stateDc.onopen = function () {
      if (!self._rtcLinks.has(link.key)) return;
      link.stateOpen = true;
      self._needsInitialState = true;
    };

    stateDc.onmessage = function (ev) {
      if (!self._rtcLinks.has(link.key)) return;
      var raw = ev && ev.data !== undefined ? ev.data : ev;
      var packet = null;
      if (typeof raw === 'string') {
        try { packet = JSON.parse(raw); } catch (_) { return; }
      } else if (raw && typeof raw === 'object') {
        packet = raw;
      }
      if (!packet) return;
      if (packet.from && !link.remotePeerId) {
        link.remotePeerId = packet.from;
      }
      if (link.remotePeerId) {
        packet.from = link.remotePeerId;
      }
      self._handlePacket(packet, link);
    };

    stateDc.onclose = function () {
      link.stateOpen = false;
    };

    stateDc.onerror = function () {
      link.stateOpen = false;
    };

    if (stateDc.readyState === 'open') {
      stateDc.onopen();
    }
  };

  MultiplayerSession.prototype._openDualDataChannels = function (link) {
    if (!link || !link.pc || typeof link.pc.createDataChannel !== 'function') return;
    // IMPORTANT: create unreliable state channel FIRST and reliable 'openvoxel' channel SECOND
    // so single-channel test mocks keep their primary dc slot on 'openvoxel', while real browsers
    // and multi-channel mocks open both channels simultaneously.
    try {
      var stateDc = link.pc.createDataChannel(STATE_CHANNEL_NAME, { ordered: false, maxRetransmits: 0 });
      if (stateDc) {
        this._attachStateChannel(link, stateDc);
      }
    } catch (_) {}
    var dc = link.pc.createDataChannel(DATA_CHANNEL_NAME, { ordered: true });
    this._attachDataChannel(link, dc);
  };

  MultiplayerSession.prototype._attachIncomingDataChannel = function (link, dc) {
    if (!link || !dc) return;
    if (dc.label === STATE_CHANNEL_NAME) {
      this._attachStateChannel(link, dc);
    } else {
      this._attachDataChannel(link, dc);
    }
  };

  MultiplayerSession.prototype._attachDataChannel = function (link, dc) {
    var self = this;
    link.dc = dc;

    dc.onopen = function () {
      if (!self._rtcLinks.has(link.key)) return;
      if (link.disconnectTimer !== null && link.disconnectTimer !== undefined) {
        clearTimeout(link.disconnectTimer);
        self._activeTimers.delete(link.disconnectTimer);
        link.disconnectTimer = null;
      }
      link.open = true;
      self._transport = 'webrtc';
      self._connState = 'connected';
      self._needsInitialState = true;
      self._startPauseKeepalive();

      // Online mode cost-efficiency: once a guest's WebRTC DataChannel connects,
      // immediately stop polling GET /api/rooms/:code (keep only 30s heartbeat)
      // and disable HTTP relay fallback.
      if (self._mode === 'online') {
        if (self._role === 'guest') {
          self._clearWebRtcFallbackTimer();
          self._stopRelayFallback();
          self._stopOnlinePoll();
        } else if (link.remotePeerId) {
          self._relayPeers.delete(link.remotePeerId);
          if (self._relayPeers.size === 0) {
            self._relayActive = false;
            self._stopRelayFlushTimer();
            if (!self._pollActive) {
              self._startOnlinePoll(self._computeNextPollDelay());
            }
          }
        }
      }

      if (self._role === 'guest') {
        self._sendOverDataChannel(dc, self._wrapPacket({
          type: 'join',
          name: self._playerName,
          skin: normalizeWireSkinId(self._localSkin),
          joinedAt: self._joinedAt
        }));
      } else if (link.remotePeerId) {
        self._ensurePeer(link.remotePeerId, link.remoteName, 'steve', 'guest', nowMs());
      }

      self._flushPendingBlockEdits();
      self._sendCosmeticsToLink(link);
      self._emitPeerChange('connected', link.remotePeerId ? clonePeerSummary(self._peers.get(link.remotePeerId)) : null);
    };

    dc.onmessage = function (ev) {
      if (!self._rtcLinks.has(link.key)) return;
      var raw = ev && ev.data !== undefined ? ev.data : ev;
      var packet = null;
      if (typeof raw === 'string') {
        try { packet = JSON.parse(raw); } catch (_) { return; }
      } else if (raw && typeof raw === 'object') {
        packet = raw;
      }
      if (!packet) return;

      if (packet.type === '_chunk') {
        packet = self._reassembleChunk(packet);
        if (!packet) return;
      }

      if (packet.from && !link.remotePeerId) {
        link.remotePeerId = packet.from;
        if (link.remoteAudioStream && !self._remoteAudioStreams.has(packet.from)) {
          self._remoteAudioStreams.set(packet.from, link.remoteAudioStream);
        }
      }
      // Enforce transport-bound sender identity on host/P2P links
      if (link.remotePeerId) {
        packet.from = link.remotePeerId;
      }

      if (packet.type === '_rtc_signal') {
        self._handleRtcSignalingMessage(
          packet.from || link.remotePeerId,
          packet.sigType,
          packet.payload,
          link
        );
        return;
      }

      self._handlePacket(packet, link);
    };

    dc.onclose = function () {
      self._handleRtcLinkClosed(link);
    };

    dc.onerror = function () {
      // Let onclose or connectionstatechange handle teardown cleanly
    };

    if (dc.readyState === 'open') {
      dc.onopen();
    }
  };

  MultiplayerSession.prototype._clearLinkDisconnectTimer = function (link) {
    if (link && link.disconnectTimer !== null && link.disconnectTimer !== undefined) {
      clearTimeout(link.disconnectTimer);
      this._activeTimers.delete(link.disconnectTimer);
      link.disconnectTimer = null;
    }
  };

  MultiplayerSession.prototype._scheduleLinkDisconnectGrace = function (link) {
    if (!link || !this._rtcLinks.has(link.key)) return;
    if (link.disconnectTimer !== null && link.disconnectTimer !== undefined) return;
    var self = this;
    link.disconnectTimer = unrefTimer(setTimeout(function () {
      link.disconnectTimer = null;
      if (!self._rtcLinks.has(link.key)) return;
      var st = link.pc ? link.pc.connectionState : 'closed';
      var iceSt = link.pc ? link.pc.iceConnectionState : 'closed';
      if (st === 'connected' || iceSt === 'connected' || iceSt === 'completed') {
        return;
      }
      self._handleRtcLinkClosed(link);
    }, ICE_DISCONNECT_GRACE_MS));
    this._activeTimers.add(link.disconnectTimer);
  };

  MultiplayerSession.prototype._bindRtcLifecycle = function (link) {
    var self = this;
    var pc = link.pc;
    pc.onconnectionstatechange = function () {
      var st = pc.connectionState;
      if (st === 'connected') {
        self._clearLinkDisconnectTimer(link);
      } else if (st === 'disconnected') {
        // Transient ICE blips often self-heal within 1-3s; never kick immediately
        self._scheduleLinkDisconnectGrace(link);
      } else if (st === 'failed' || st === 'closed') {
        self._clearLinkDisconnectTimer(link);
        self._handleRtcLinkClosed(link);
      }
    };
    pc.oniceconnectionstatechange = function () {
      var st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        self._clearLinkDisconnectTimer(link);
      } else if (st === 'disconnected') {
        self._scheduleLinkDisconnectGrace(link);
      } else if (st === 'failed' || st === 'closed') {
        self._clearLinkDisconnectTimer(link);
        self._handleRtcLinkClosed(link);
      }
    };
    pc.ontrack = function (ev) {
      if (!ev) return;
      var stream = (ev.streams && ev.streams[0]) ? ev.streams[0] : null;
      if (!stream && ev.track) {
        if (typeof MediaStream === 'function') {
          try { stream = new MediaStream([ev.track]); } catch (_) { stream = null; }
        }
        if (!stream) {
          var singleTrack = ev.track;
          stream = {
            id: 'remote_' + (link.remotePeerId || link.key),
            tracks: [singleTrack],
            getAudioTracks: function () { return [singleTrack]; },
            getTracks: function () { return [singleTrack]; }
          };
        }
      }
      if (!stream) return;
      var peerId = link.remotePeerId || self._hostId || link.key;
      link.remoteAudioStream = stream;
      self._remoteAudioStreams.set(peerId, stream);
      self._emitRemoteAudioStream(peerId, stream);
    };
  };

  MultiplayerSession.prototype._handleRtcLinkClosed = function (link) {
    if (!link || !this._rtcLinks.has(link.key)) return;
    this._clearLinkDisconnectTimer(link);
    this._rtcLinks.delete(link.key);
    if (this._pendingOfferLink === link) {
      this._pendingOfferLink = null;
    }
    try { if (link.stateDc) { link.stateDc.onopen = link.stateDc.onmessage = link.stateDc.onclose = link.stateDc.onerror = null; link.stateDc.close(); } } catch (_) {}
    try { if (link.dc) { link.dc.onopen = link.dc.onmessage = link.dc.onclose = link.dc.onerror = null; link.dc.close(); } } catch (_) {}
    try {
      if (link.pc) {
        link.pc.onicecandidate = link.pc.onicegatheringstatechange = null;
        link.pc.onconnectionstatechange = link.pc.oniceconnectionstatechange = null;
        link.pc.ondatachannel = link.pc.ontrack = null;
        link.pc.close();
      }
    } catch (_) {}

    if (link.remotePeerId) {
      this._remoteAudioStreams.delete(link.remotePeerId);
    }

    if (this._mode === 'online' && this._role === 'guest' && this._onlineRoom && this._rtcLinks.size === 0) {
      // Guest lost WebRTC link while still in online room -> seamlessly fail over to HTTP live-sync
      this._activateRelayFallback();
      return;
    }

    // Host in online mode: if a guest's WebRTC link drops without an explicit leave,
    // seamlessly transition that guest to HTTP relay instead of kicking them!
    if (this._mode === 'online' && this._role === 'host' && this._onlineRoom && link.remotePeerId && !link.explicitLeave) {
      var peerRec = this._peers.get(link.remotePeerId);
      if (peerRec) {
        this._relayPeers.add(link.remotePeerId);
        this._relayActive = true;
        peerRec.connState = 'relay';
        peerRec.interpDelayMs = INTERP_DELAY_RELAY_MS;
        // Single batched POST per tick handles both state/events and signals in relay mode
        this._stopOnlinePoll();
        this._startRelayFlushTimer();
        return;
      }
    }

    var removedPeer = null;
    if (link.remotePeerId && this._peers.has(link.remotePeerId)) {
      removedPeer = clonePeerSummary(this._peers.get(link.remotePeerId));
      this._peers.delete(link.remotePeerId);
    }

    if (this._role === 'guest' && this._rtcLinks.size === 0) {
      this._connState = 'disconnected';
      this._emitPeerChange('disconnected', removedPeer);
    } else if (removedPeer) {
      this._emitPeerChange('leave', removedPeer);
    }
  };

  // ---------------------------------------------------------------------------
  // WebRTC Audio Track Hooks (for MC.Voice)
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._attachLocalAudioTracks = function (link) {
    if (!link || !link.pc || !this._localAudioStream) return false;
    var tracks = extractAudioTracks(this._localAudioStream);
    if (tracks.length === 0) return false;
    if (typeof link.pc.addTrack !== 'function') return false;

    var added = false;
    if (!Array.isArray(link.audioSenders)) link.audioSenders = [];
    for (var i = 0; i < tracks.length; i++) {
      try {
        var sender = link.pc.addTrack(tracks[i], this._localAudioStream);
        link.audioSenders.push(sender || { track: tracks[i] });
        added = true;
      } catch (_) {}
    }
    return added;
  };

  MultiplayerSession.prototype._syncLocalAudioOnLink = function (link, shouldRenegotiate) {
    if (!link || !link.pc) return Promise.resolve(false);
    if (!Array.isArray(link.audioSenders)) link.audioSenders = [];
    var pc = link.pc;
    var tracks = extractAudioTracks(this._localAudioStream);
    var needsRenegotiate = false;

    if (tracks.length === 0) {
      if (link.audioSenders.length === 0) return Promise.resolve(false);
      for (var r = 0; r < link.audioSenders.length; r++) {
        var remSender = link.audioSenders[r];
        try {
          if (typeof pc.removeTrack === 'function') {
            pc.removeTrack(remSender);
            needsRenegotiate = true;
          } else if (remSender && typeof remSender.replaceTrack === 'function') {
            remSender.replaceTrack(null);
            needsRenegotiate = true;
          }
        } catch (_) {}
      }
      link.audioSenders = [];
    } else if (link.audioSenders.length > 0) {
      var replacedAll = true;
      var shared = Math.min(link.audioSenders.length, tracks.length);
      for (var i = 0; i < shared; i++) {
        var s = link.audioSenders[i];
        if (s && typeof s.replaceTrack === 'function') {
          try { s.replaceTrack(tracks[i]); } catch (_) { replacedAll = false; }
        } else {
          replacedAll = false;
        }
      }
      if (!replacedAll) {
        for (var d = 0; d < link.audioSenders.length; d++) {
          try { if (typeof pc.removeTrack === 'function') pc.removeTrack(link.audioSenders[d]); } catch (_) {}
        }
        link.audioSenders = [];
        for (var a = 0; a < tracks.length; a++) {
          try {
            if (typeof pc.addTrack === 'function') {
              link.audioSenders.push(pc.addTrack(tracks[a], this._localAudioStream) || { track: tracks[a] });
            }
          } catch (_) {}
        }
        needsRenegotiate = true;
      } else {
        // Handle track count delta
        if (tracks.length > shared && typeof pc.addTrack === 'function') {
          for (var e = shared; e < tracks.length; e++) {
            try {
              link.audioSenders.push(pc.addTrack(tracks[e], this._localAudioStream) || { track: tracks[e] });
              needsRenegotiate = true;
            } catch (_) {}
          }
        } else if (link.audioSenders.length > tracks.length) {
          for (var x = tracks.length; x < link.audioSenders.length; x++) {
            try { if (typeof pc.removeTrack === 'function') pc.removeTrack(link.audioSenders[x]); } catch (_) {}
          }
          link.audioSenders = link.audioSenders.slice(0, tracks.length);
          needsRenegotiate = true;
        }
      }
    } else {
      for (var n = 0; n < tracks.length; n++) {
        try {
          if (typeof pc.addTrack === 'function') {
            link.audioSenders.push(pc.addTrack(tracks[n], this._localAudioStream) || { track: tracks[n] });
            needsRenegotiate = true;
          }
        } catch (_) {}
      }
    }

    if (needsRenegotiate && shouldRenegotiate) {
      return this._renegotiateLink(link);
    }
    return Promise.resolve(true);
  };

  MultiplayerSession.prototype._sendSignalPayload = function (targetPeerId, sigType, payload, link) {
    var sigId = (payload && payload.sigId) ? payload.sigId : ('rsig_' + this._peerId + '_' + (++this._rtcSeq) + '_' + nowMs());
    var enriched = payload && typeof payload === 'object' ? clonePlainObject(payload) : { data: payload };
    enriched.sigId = sigId;

    // Mirror over open DataChannel so guests who stopped HTTP polling receive renegotiations immediately
    if (link && link.open && link.dc && link.dc.readyState === 'open') {
      this._sendOverDataChannel(link.dc, this._wrapPacket({
        type: '_rtc_signal',
        to: targetPeerId,
        sigType: sigType,
        payload: enriched
      }));
    }

    if (this._mode === 'online' && this._onlineRoom && targetPeerId) {
      return this._postRoomAction(this._onlineRoom.code, {
        action: 'signal',
        fromPeerId: this._peerId,
        toPeerId: targetPeerId,
        type: sigType,
        payload: enriched
      }).catch(function () { return null; });
    }
    return Promise.resolve(null);
  };

  MultiplayerSession.prototype._renegotiateLink = function (link) {
    var self = this;
    if (!link || !link.pc || !link.remotePeerId) {
      return Promise.resolve(false);
    }
    if (link.renegotiating) {
      link.pendingRenegotiate = true;
      return Promise.resolve(true);
    }
    link.renegotiating = true;
    link.pendingRenegotiate = false;

    var pc = link.pc;
    return Promise.resolve()
      .then(function () { return pc.createOffer(); })
      .then(function (offer) {
        return Promise.resolve(pc.setLocalDescription(offer)).then(function () { return offer; });
      })
      .then(function (offer) {
        var desc = pc.localDescription || offer;
        return self._sendSignalPayload(link.remotePeerId, 'offer', {
          type: (desc && desc.type) || 'offer',
          sdp: desc && desc.sdp ? desc.sdp : '',
          renegotiate: true,
          name: self._playerName,
          skin: normalizeWireSkinId(self._localSkin)
        }, link);
      })
      .then(function () { return true; })
      .catch(function () {
        link.renegotiating = false;
        return false;
      });
  };

  MultiplayerSession.prototype.setLocalAudioStream = function (mediaStream) {
    this._localAudioStream = mediaStream || null;
    var self = this;
    var tasks = [];
    this._rtcLinks.forEach(function (link) {
      if (!link || !link.pc) return;
      var canRenegotiate = Boolean(link.remotePeerId && (link.open || self._mode === 'online'));
      tasks.push(self._syncLocalAudioOnLink(link, canRenegotiate));
    });
    return Promise.all(tasks).then(function () {
      return { ok: true, activeLinks: tasks.length, hasStream: !!self._localAudioStream };
    });
  };

  MultiplayerSession.prototype.createWebRTCOffer = function (playerName, worldStateProvider) {
    var self = this;
    var RTCPC = getRTCPeerConnectionCtor();
    if (!RTCPC) {
      return Promise.reject(new Error('WebRTC (RTCPeerConnection) is unavailable in this environment'));
    }

    // If switching from local or guest mode, cleanly disconnect first.
    // If already hosting in webrtc mode, allow adding another guest (closing any stale pending offer).
    if (this._mode !== 'webrtc' || this._role !== 'host') {
      this.disconnect();
      this._mode = 'webrtc';
      this._role = 'host';
      this._transport = 'webrtc';
      this._room = 'p2p-' + this._peerId.slice(-6);
      this._hostId = this._peerId;
      this._joinedAt = nowMs();
      this._welcomed = true;
      this._connState = 'offering';
    } else if (this._pendingOfferLink) {
      this._handleRtcLinkClosed(this._pendingOfferLink);
    }

    if (playerName !== undefined) {
      this._playerName = normalizePlayerName(playerName);
    }
    if (worldStateProvider !== undefined) {
      this._worldStateProvider = worldStateProvider;
    }

    var pc;
    try {
      pc = new RTCPC({ iceServers: [] });
    } catch (err) {
      return Promise.reject(err);
    }

    var link = {
      key: 'rtc_' + (++this._rtcSeq),
      pc: pc,
      dc: null,
      stateDc: null,
      stateOpen: false,
      disconnectTimer: null,
      explicitLeave: false,
      remotePeerId: null,
      remoteName: 'Guest',
      open: false,
      isPendingOffer: true,
      online: false,
      audioSenders: [],
      pendingIce: [],
      renegotiating: false,
      pendingRenegotiate: false,
      remoteAudioStream: null
    };
    this._rtcLinks.set(link.key, link);
    this._pendingOfferLink = link;
    this._bindRtcLifecycle(link);
    this._attachLocalAudioTracks(link);

    this._openDualDataChannels(link);

    return Promise.resolve()
      .then(function () { return pc.createOffer(); })
      .then(function (offer) { return pc.setLocalDescription(offer); })
      .then(function () { return self._waitForIceGathering(pc); })
      .then(function () {
        var localDesc = pc.localDescription;
        if (!localDesc || !localDesc.sdp) {
          throw new Error('Failed to generate WebRTC local offer SDP');
        }
        return encodeSignalToken('offer', localDesc.sdp, self._peerId, self._playerName);
      })
      .catch(function (err) {
        self._handleRtcLinkClosed(link);
        throw err;
      });
  };

  MultiplayerSession.prototype.acceptWebRTCOffer = function (offerCode, playerName) {
    var self = this;
    var RTCPC = getRTCPeerConnectionCtor();
    if (!RTCPC) {
      return Promise.reject(new Error('WebRTC (RTCPeerConnection) is unavailable in this environment'));
    }

    var decoded;
    try {
      decoded = decodeSignalToken(offerCode, 'offer');
    } catch (err) {
      return Promise.reject(err);
    }

    this.disconnect();
    this._mode = 'webrtc';
    this._role = 'guest';
    this._transport = 'webrtc';
    this._room = 'p2p-' + (decoded.peerId ? decoded.peerId.slice(-6) : 'host');
    this._playerName = normalizePlayerName(playerName);
    this._worldStateProvider = null;
    this._hostId = decoded.peerId || null;
    this._joinedAt = nowMs();
    this._welcomed = false;
    this._connState = 'answering';

    var pc;
    try {
      pc = new RTCPC({ iceServers: [] });
    } catch (err) {
      this._mode = 'none';
      this._role = 'none';
      this._transport = 'none';
      this._connState = 'disconnected';
      return Promise.reject(err);
    }

    var link = {
      key: 'rtc_' + (++this._rtcSeq),
      pc: pc,
      dc: null,
      stateDc: null,
      stateOpen: false,
      disconnectTimer: null,
      explicitLeave: false,
      remotePeerId: decoded.peerId,
      remoteName: decoded.playerName,
      open: false,
      isPendingOffer: false,
      online: false,
      audioSenders: [],
      pendingIce: [],
      renegotiating: false,
      pendingRenegotiate: false,
      remoteAudioStream: null
    };
    this._rtcLinks.set(link.key, link);
    this._bindRtcLifecycle(link);
    this._attachLocalAudioTracks(link);

    pc.ondatachannel = function (ev) {
      if (ev && ev.channel) {
        self._attachIncomingDataChannel(link, ev.channel);
      }
    };

    return Promise.resolve()
      .then(function () {
        return pc.setRemoteDescription({ type: 'offer', sdp: decoded.sdp });
      })
      .then(function () {
        return pc.createAnswer();
      })
      .then(function (answer) {
        return pc.setLocalDescription(answer);
      })
      .then(function () {
        return self._waitForIceGathering(pc);
      })
      .then(function () {
        var localDesc = pc.localDescription;
        if (!localDesc || !localDesc.sdp) {
          throw new Error('Failed to generate WebRTC local answer SDP');
        }
        return encodeSignalToken('answer', localDesc.sdp, self._peerId, self._playerName);
      })
      .catch(function (err) {
        self._handleRtcLinkClosed(link);
        self._mode = 'none';
        self._role = 'none';
        self._connState = 'disconnected';
        throw err;
      });
  };

  MultiplayerSession.prototype.completeWebRTCAnswer = function (answerCode) {
    var link = this._pendingOfferLink;
    if (!link || !link.pc) {
      return Promise.reject(new Error('No pending WebRTC offer waiting for an answer'));
    }

    var decoded;
    try {
      decoded = decodeSignalToken(answerCode, 'answer');
    } catch (err) {
      return Promise.reject(err);
    }

    if (decoded.peerId) {
      link.remotePeerId = decoded.peerId;
    }
    if (decoded.playerName) {
      link.remoteName = decoded.playerName;
    }
    link.isPendingOffer = false;
    this._pendingOfferLink = null;
    this._connState = 'connecting';

    return Promise.resolve()
      .then(function () {
        return link.pc.setRemoteDescription({ type: 'answer', sdp: decoded.sdp });
      });
  };

  // ---------------------------------------------------------------------------
  // Mode 3: Spacefast-Hosted Online Multiplayer (Signaled WebRTC + HTTP Relay Fallback)
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._apiUrl = function (suffix, baseOverride) {
    var base = (typeof baseOverride === 'string' && baseOverride) ? baseOverride : (this._apiBase || DEFAULT_API_BASE);
    base = base.replace(/\/+$/, '');
    if (!suffix) return base;
    return base + (suffix.charAt(0) === '/' ? suffix : ('/' + suffix));
  };

  function parseRetryAfterMs(headers) {
    if (!headers || typeof headers.get !== 'function') return 0;
    var raw = headers.get('Retry-After') || headers.get('retry-after');
    if (!raw) return 0;
    var trimmed = String(raw).trim();
    if (!trimmed) return 0;
    var secs = Number(trimmed);
    if (isFinite(secs) && secs > 0) {
      return clamp(Math.ceil(secs * 1000), RATE_LIMIT_BASE_MS, RATE_LIMIT_MAX_MS);
    }
    var dateMs = Date.parse(trimmed);
    if (isFinite(dateMs)) {
      var delta = dateMs - nowMs();
      if (delta > 0) return clamp(delta, RATE_LIMIT_BASE_MS, RATE_LIMIT_MAX_MS);
    }
    return 0;
  }

  MultiplayerSession.prototype._recordRateLimit = function (retryAfterMs) {
    this._rateLimitHits = Math.min(8, (this._rateLimitHits || 0) + 1);
    var expDelay = Math.min(RATE_LIMIT_MAX_MS, RATE_LIMIT_BASE_MS * Math.pow(2, this._rateLimitHits - 1));
    var delay = (typeof retryAfterMs === 'number' && isFinite(retryAfterMs) && retryAfterMs > 0)
      ? clamp(retryAfterMs, RATE_LIMIT_BASE_MS, RATE_LIMIT_MAX_MS)
      : expDelay;
    this._lastRateLimitDelayMs = delay;
    var until = nowMs() + delay;
    if (until > this._rateLimitUntilMs) {
      this._rateLimitUntilMs = until;
    }
    return delay;
  };

  MultiplayerSession.prototype._clearRateLimit = function () {
    this._rateLimitHits = 0;
    this._rateLimitUntilMs = 0;
    this._lastRateLimitDelayMs = 0;
  };

  MultiplayerSession.prototype._rateLimitRemainingMs = function () {
    if (!this._rateLimitUntilMs) return 0;
    var rem = this._rateLimitUntilMs - nowMs();
    return rem > 0 ? rem : 0;
  };

  MultiplayerSession.prototype._fetchJson = function (url, options) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.reject(new Error('fetch is unavailable in this environment'));
    }
    var opts = options ? Object.assign({}, options) : {};
    var headers = opts.headers ? Object.assign({}, opts.headers) : {};
    if (this._roomToken && !headers['X-Room-Token']) {
      headers['X-Room-Token'] = this._roomToken;
    }
    if (!headers['Authorization'] && !headers['authorization'] && MC.Platform && typeof MC.Platform.getToken === 'function') {
      try {
        var authTok = MC.Platform.getToken();
        if (authTok) headers['Authorization'] = 'Bearer ' + authTok;
      } catch (_) {}
    }
    if (opts.credentials === undefined) {
      opts.credentials = 'same-origin';
    }
    opts.headers = headers;
    return Promise.resolve()
      .then(function () { return fetchFn(url, opts); })
      .then(function (resp) {
        var retryAfterMs = resp.status === 429 ? parseRetryAfterMs(resp.headers) : 0;
        return resp.text().then(function (text) {
          var data = null;
          if (text && text.trim()) {
            try { data = JSON.parse(text); } catch (_) { data = null; }
          }
          return {
            ok: Boolean(resp.ok),
            status: resp.status,
            retryAfterMs: retryAfterMs,
            data: data || { ok: Boolean(resp.ok) }
          };
        });
      });
  };

  MultiplayerSession.prototype._postRoomAction = function (code, payload) {
    return this._fetchJson(this._apiUrl(encodeURIComponent(code)), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  };

  MultiplayerSession.prototype._findRtcLinkByPeerId = function (peerId) {
    var match = null;
    this._rtcLinks.forEach(function (link) {
      if (!match && link.remotePeerId === peerId) {
        match = link;
      }
    });
    return match;
  };

  MultiplayerSession.prototype._createOnlineRtcLink = function (remotePeerId, remoteName) {
    var RTCPC = getRTCPeerConnectionCtor();
    if (!RTCPC) return null;

    var self = this;
    var pc = new RTCPC({ iceServers: Array.isArray(this._iceServers) ? this._iceServers : [] });
    var link = {
      key: 'rtc_' + (++this._rtcSeq),
      pc: pc,
      dc: null,
      stateDc: null,
      stateOpen: false,
      disconnectTimer: null,
      explicitLeave: false,
      remotePeerId: remotePeerId,
      remoteName: remoteName || 'Player',
      open: false,
      isPendingOffer: false,
      online: true,
      audioSenders: [],
      pendingIce: [],
      renegotiating: false,
      pendingRenegotiate: false,
      remoteAudioStream: null
    };

    this._rtcLinks.set(link.key, link);
    this._bindRtcLifecycle(link);
    this._attachLocalAudioTracks(link);

    pc.onicecandidate = function (ev) {
      if (!ev || !ev.candidate) return;
      if (self._mode !== 'online' || !self._onlineRoom || !link.remotePeerId) return;
      var cand = typeof ev.candidate.toJSON === 'function' ? ev.candidate.toJSON() : ev.candidate;
      self._sendSignalPayload(link.remotePeerId, 'ice', cand, link);
    };

    return link;
  };

  MultiplayerSession.prototype._flushPendingIce = function (link) {
    if (!link || !link.pc || !Array.isArray(link.pendingIce) || link.pendingIce.length === 0) return;
    if (typeof link.pc.addIceCandidate !== 'function') {
      link.pendingIce = [];
      return;
    }
    var list = link.pendingIce.splice(0, link.pendingIce.length);
    for (var i = 0; i < list.length; i++) {
      try {
        Promise.resolve(link.pc.addIceCandidate(list[i])).catch(function () {});
      } catch (_) {}
    }
  };

  MultiplayerSession.prototype._initiateOnlineOfferToGuest = function (guestPeerId, guestName, guestSkin) {
    var self = this;
    var sessionToken = this._onlineSessionToken;
    var existing = this._findRtcLinkByPeerId(guestPeerId);
    if (existing) {
      existing.explicitLeave = true;
      this._handleRtcLinkClosed(existing);
    }

    this._ensurePeer(guestPeerId, guestName || 'Guest', guestSkin || 'steve', 'guest', nowMs());
    var link = this._createOnlineRtcLink(guestPeerId, guestName || 'Guest');
    if (!link) {
      // Host cannot create RTCPeerConnection -> allow HTTP relay for this peer
      this._relayPeers.add(guestPeerId);
      this._relayActive = true;
      this._startRelayFlushTimer();
      return Promise.resolve(false);
    }

    this._openDualDataChannels(link);

    return Promise.resolve()
      .then(function () { return link.pc.createOffer(); })
      .then(function (offer) {
        return Promise.resolve(link.pc.setLocalDescription(offer)).then(function () { return offer; });
      })
      .then(function (offer) {
        if (self._onlineSessionToken !== sessionToken || self._mode !== 'online') return false;
        var desc = link.pc.localDescription || offer;
        return self._sendSignalPayload(guestPeerId, 'offer', {
          type: (desc && desc.type) || 'offer',
          sdp: desc && desc.sdp ? desc.sdp : '',
          name: self._playerName,
          skin: normalizeWireSkinId(self._localSkin)
        }, null).then(function () { return true; });
      })
      .catch(function () {
        self._handleRtcLinkClosed(link);
        return false;
      });
  };

  MultiplayerSession.prototype._rememberSignalId = function (sigId) {
    if (!sigId) return true;
    if (this._seenSignalIds.has(sigId)) return false;
    this._seenSignalIds.add(sigId);
    if (this._seenSignalIds.size > 200) {
      var first = this._seenSignalIds.values().next().value;
      if (first !== undefined) this._seenSignalIds.delete(first);
    }
    return true;
  };

  MultiplayerSession.prototype._handleRtcSignalingMessage = function (fromPeerId, sigType, payload, existingLink) {
    if (!fromPeerId || !sigType) return Promise.resolve();
    var self = this;
    var sigId = payload && typeof payload === 'object' ? payload.sigId : null;
    if (sigId && !this._rememberSignalId(sigId)) {
      return Promise.resolve();
    }

    if (sigType === 'peer_join') {
      if (this._role !== 'host') return Promise.resolve();
      var gName = payload && payload.name ? payload.name : 'Guest';
      var gSkin = payload && payload.skin ? payload.skin : 'steve';
      return this._initiateOnlineOfferToGuest(fromPeerId, gName, gSkin);
    }

    if (sigType === 'peer_leave') {
      var leavingLink = this._findRtcLinkByPeerId(fromPeerId);
      if (leavingLink) {
        leavingLink.explicitLeave = true;
        this._handleRtcLinkClosed(leavingLink);
      } else {
        this._relayPeers.delete(fromPeerId);
        this._removePeer(fromPeerId, 'guest');
      }
      return Promise.resolve();
    }

    if (sigType === 'offer' || sigType === 'renegotiate') {
      var sdp = payload && payload.sdp ? payload.sdp : '';
      if (!sdp) return Promise.resolve();

      var link = existingLink || this._findRtcLinkByPeerId(fromPeerId);
      if (!link) {
        link = this._createOnlineRtcLink(fromPeerId, (payload && payload.name) || 'Peer');
        if (!link) {
          if (this._mode === 'online' && this._role === 'guest') {
            this._activateRelayFallback();
          }
          return Promise.resolve();
        }
        link.pc.ondatachannel = function (ev) {
          if (ev && ev.channel) {
            self._attachIncomingDataChannel(link, ev.channel);
          }
        };
      }

      if (payload && payload.name) {
        link.remoteName = payload.name;
      }

      return Promise.resolve()
        .then(function () {
          return link.pc.setRemoteDescription({ type: 'offer', sdp: sdp });
        })
        .then(function () {
          self._flushPendingIce(link);
          return link.pc.createAnswer();
        })
        .then(function (answer) {
          return Promise.resolve(link.pc.setLocalDescription(answer)).then(function () { return answer; });
        })
        .then(function (answer) {
          var desc = link.pc.localDescription || answer;
          return self._sendSignalPayload(fromPeerId, 'answer', {
            type: (desc && desc.type) || 'answer',
            sdp: desc && desc.sdp ? desc.sdp : '',
            renegotiate: Boolean(payload && payload.renegotiate),
            name: self._playerName,
            skin: normalizeWireSkinId(self._localSkin)
          }, link);
        })
        .catch(function () {
          if (self._mode === 'online' && self._role === 'guest' && !link.open) {
            self._activateRelayFallback();
          }
        });
    }

    if (sigType === 'answer') {
      var ansSdp = payload && payload.sdp ? payload.sdp : '';
      var ansLink = existingLink || this._findRtcLinkByPeerId(fromPeerId);
      if (!ansLink || !ansLink.pc || !ansSdp) return Promise.resolve();
      return Promise.resolve()
        .then(function () {
          return ansLink.pc.setRemoteDescription({ type: 'answer', sdp: ansSdp });
        })
        .then(function () {
          self._flushPendingIce(ansLink);
          ansLink.renegotiating = false;
          if (ansLink.pendingRenegotiate) {
            ansLink.pendingRenegotiate = false;
            return self._renegotiateLink(ansLink);
          }
        })
        .catch(function () {
          ansLink.renegotiating = false;
        });
    }

    if (sigType === 'ice') {
      var iceLink = existingLink || this._findRtcLinkByPeerId(fromPeerId);
      if (!iceLink || !iceLink.pc || !payload) return Promise.resolve();
      if (!iceLink.pc.remoteDescription) {
        iceLink.pendingIce.push(payload);
        return Promise.resolve();
      }
      if (typeof iceLink.pc.addIceCandidate === 'function') {
        return Promise.resolve(iceLink.pc.addIceCandidate(payload)).catch(function () {});
      }
      return Promise.resolve();
    }

    return Promise.resolve();
  };

  MultiplayerSession.prototype._clearWebRtcFallbackTimer = function () {
    if (this._onlineWebRtcFallbackTimer !== null) {
      clearTimeout(this._onlineWebRtcFallbackTimer);
      this._activeTimers.delete(this._onlineWebRtcFallbackTimer);
      this._onlineWebRtcFallbackTimer = null;
    }
  };

  MultiplayerSession.prototype._stopOnlinePoll = function () {
    this._pollActive = false;
    if (this._onlinePollTimer !== null) {
      clearTimeout(this._onlinePollTimer);
      this._activeTimers.delete(this._onlinePollTimer);
      this._onlinePollTimer = null;
    }
  };

  MultiplayerSession.prototype._stopOnlineHeartbeat = function () {
    if (this._onlineHeartbeatTimer !== null) {
      clearInterval(this._onlineHeartbeatTimer);
      this._activeTimers.delete(this._onlineHeartbeatTimer);
      this._onlineHeartbeatTimer = null;
    }
  };

  MultiplayerSession.prototype._clearWelcomeFallbackTimer = function () {
    if (this._welcomeFallbackTimer !== null) {
      clearTimeout(this._welcomeFallbackTimer);
      this._activeTimers.delete(this._welcomeFallbackTimer);
      this._welcomeFallbackTimer = null;
    }
  };

  MultiplayerSession.prototype._stopRelayFlushTimer = function () {
    if (this._onlineRelayTimer !== null) {
      clearTimeout(this._onlineRelayTimer);
      clearInterval(this._onlineRelayTimer);
      this._activeTimers.delete(this._onlineRelayTimer);
      this._onlineRelayTimer = null;
    }
    if (this._relayImmediateTimer !== null) {
      clearTimeout(this._relayImmediateTimer);
      this._activeTimers.delete(this._relayImmediateTimer);
      this._relayImmediateTimer = null;
    }
  };

  MultiplayerSession.prototype._stopRelayFallback = function () {
    this._relayActive = false;
    this._relayOutbox = [];
    this._stopRelayFlushTimer();
  };

  MultiplayerSession.prototype._attemptOnlineRejoin = function () {
    if (this._rejoinInFlight || this._mode !== 'online' || !this._onlineRoom || this._role !== 'guest') {
      return Promise.resolve(false);
    }
    var self = this;
    var token = this._onlineSessionToken;
    var code = this._onlineRoom.code;
    this._rejoinInFlight = true;
    return this._postRoomAction(code, {
      action: 'join',
      peerId: this._peerId,
      name: this._playerName,
      skin: normalizeWireSkinId(this._localSkin),
      dimension: this._localDim
    }).then(function (res) {
      if (self._onlineSessionToken !== token || self._mode !== 'online') return false;
      if (res && res.ok && res.data && res.data.ok) {
        if (res.data.peerToken) self._roomToken = res.data.peerToken;
        self._consecutive404s = 0;
        self._needsInitialState = true;
        return true;
      }
      return false;
    }).catch(function () {
      return false;
    }).then(function (ok) {
      self._rejoinInFlight = false;
      return ok;
    });
  };

  MultiplayerSession.prototype._applyServerPlayerStates = function (playerStates) {
    if (!Array.isArray(playerStates) || playerStates.length === 0) return false;
    var anyMoving = false;
    for (var i = 0; i < playerStates.length; i++) {
      var ps = playerStates[i];
      if (!ps || !ps.peerId || ps.peerId === this._peerId) continue;
      var ensured = this._ensurePeer(ps.peerId, ps.name, ps.skin, ps.role, ps.joinedAt);
      if (ps.cosmetics && typeof ps.cosmetics === 'object') {
        ensured.peer.cosmetics = clonePlainObject(ps.cosmetics);
      }
      if (ps.state && typeof ps.state === 'object') {
        var st = Object.assign({}, ps.state, {
          type: 'state',
          from: ps.peerId,
          name: ps.name || ensured.peer.name,
          skin: ps.skin || ensured.peer.skin
        });
        this._applyInboundState(ps.peerId, st, true);
        if (Math.abs(finiteOr(ps.state.vx, 0)) > 0.05 || Math.abs(finiteOr(ps.state.vz, 0)) > 0.05 || Math.abs(finiteOr(ps.state.vy, 0)) > 0.05) {
          anyMoving = true;
        }
      }
      if (ensured.isNew) {
        this._emitPeerChange('join', clonePeerSummary(ensured.peer));
      }
    }
    return anyMoving;
  };

  MultiplayerSession.prototype._ingestServerRelayEvents = function (relayEvents) {
    if (!Array.isArray(relayEvents) || relayEvents.length === 0) return false;
    var sawAny = false;
    for (var j = 0; j < relayEvents.length; j++) {
      var ev = relayEvents[j];
      if (!ev || ev.fromPeerId === this._peerId) continue;
      if (ev.id !== undefined && ev.id !== null) {
        if (this._seenRelayEventIds.has(ev.id)) continue;
        this._seenRelayEventIds.add(ev.id);
        if (this._seenRelayEventIds.size > 512) {
          var oldestRelay = this._seenRelayEventIds.values().next().value;
          if (oldestRelay !== undefined) this._seenRelayEventIds.delete(oldestRelay);
        }
      }
      sawAny = true;
      if (this._role === 'host') {
        var rtcLink = this._findRtcLinkByPeerId(ev.fromPeerId);
        if (!rtcLink || !rtcLink.open) {
          this._relayPeers.add(ev.fromPeerId);
          this._relayActive = true;
          // Switch to single batched POST sync per tick instead of running GET + POST in parallel
          this._stopOnlinePoll();
          this._startRelayFlushTimer();
        }
      }
      var pkt = (ev.payload && typeof ev.payload === 'object' && ev.payload.type)
        ? ev.payload
        : {
            type: ev.type,
            from: ev.fromPeerId,
            to: ev.toPeerId || undefined,
            payload: ev.payload
          };
      // Reassemble chunked relay packets (e.g. large welcome with worldMods > 16KB)
      if (pkt && pkt.type === '_chunk') {
        pkt = this._reassembleChunk(pkt);
        if (!pkt) continue;
      }
      // Always bind sender identity to server-verified ev.fromPeerId
      pkt.from = ev.fromPeerId;
      this._handlePacket(pkt, null);
    }
    return sawAny;
  };

  MultiplayerSession.prototype._activateRelayFallback = function () {
    if (this._mode !== 'online' || !this._onlineRoom) return;
    if (this._role === 'guest' && this._hasOpenRtcLink()) return;

    this._clearWebRtcFallbackTimer();
    var wasRelay = this._relayActive;
    this._relayActive = true;
    this._transport = 'relay';
    this._connState = 'relay';
    this._needsInitialState = true;
    this._startPauseKeepalive();
    // Eliminate redundant GET polling in relay mode: single batched POST action=relay
    // sends local state + events AND receives peer states + events + signals in 1 RTT!
    this._stopOnlinePoll();
    this._startRelayFlushTimer();

    // Update peer interpolation buffers for smooth HTTP relay timing
    this._peers.forEach(function (p) {
      p.interpDelayMs = INTERP_DELAY_RELAY_MS;
    });

    if (!wasRelay && this._role === 'guest') {
      this._enqueueRelayPacket(this._wrapPacket({
        type: 'join',
        name: this._playerName,
        skin: normalizeWireSkinId(this._localSkin),
        joinedAt: this._joinedAt
      }), this._hostId || '');
      if (this._localCosmeticsSkin !== null || this._localCosmetics !== null) {
        this._enqueueRelayPacket(this._wrapPacket({
          type: 'cosmetics',
          name: this._playerName,
          skin: this._localCosmeticsSkin !== null ? this._localCosmeticsSkin : this._localSkin,
          cosmetics: clonePlainObject(this._localCosmetics)
        }), '');
      }
      this._flushPendingBlockEdits();
      this._emitPeerChange('connected', null);
    }
  };

  MultiplayerSession.prototype._scheduleImmediateRelayFlush = function () {
    if (this._relayImmediateTimer !== null || this._relayFlushInFlight) return;
    var self = this;
    var token = this._onlineSessionToken;
    // Coalesce burst edits (~40ms) and strictly honor any active HTTP 429 backoff window
    var waitMs = Math.max(40, this._rateLimitRemainingMs());
    this._relayImmediateTimer = unrefTimer(setTimeout(function () {
      self._relayImmediateTimer = null;
      if (self._onlineSessionToken !== token || self._mode !== 'online') return;
      self._flushRelayOutbox(false);
    }, waitMs));
    this._activeTimers.add(this._relayImmediateTimer);
  };

  MultiplayerSession.prototype._enqueueRelayPacket = function (pkt, toPeerId) {
    if (this._mode !== 'online' || !this._onlineRoom) return false;
    var target = toPeerId || pkt.to || '';

    // Coalesce consecutive outbound player 'state' snapshots so at most one state packet per batch
    if (pkt.type === 'state') {
      for (var i = this._relayOutbox.length - 1; i >= 0; i--) {
        if (this._relayOutbox[i].type === 'state' && this._relayOutbox[i].toPeerId === target) {
          this._relayOutbox[i].payload = pkt;
          return true;
        }
      }
    }

    // Chunk oversized packets (such as welcome with large worldMods) so they never get
    // silently dropped by the server's 16 KB per-event relay limit!
    var serialized = '';
    try { serialized = JSON.stringify(pkt); } catch (_) { return false; }

    if (serialized.length > RELAY_CHUNK_LIMIT) {
      var cid = this._peerId + '_r_' + (++this._chunkSeq);
      var total = Math.ceil(serialized.length / RELAY_CHUNK_LIMIT);
      if (total > 64) return false;
      for (var idx = 0; idx < total; idx++) {
        var slice = serialized.slice(idx * RELAY_CHUNK_LIMIT, (idx + 1) * RELAY_CHUNK_LIMIT);
        this._relayOutbox.push({
          type: '_chunk',
          toPeerId: target,
          payload: {
            v: PROTOCOL_VERSION,
            room: this._room,
            from: pkt.from || this._peerId,
            to: target || undefined,
            type: '_chunk',
            cid: cid,
            idx: idx,
            tot: total,
            data: slice
          }
        });
      }
    } else {
      this._relayOutbox.push({
        type: pkt.type || 'event',
        toPeerId: target,
        payload: pkt
      });
    }

    if (this._relayOutbox.length > 96) {
      this._relayOutbox = this._relayOutbox.slice(-96);
    }

    // Flush urgent reliable gameplay events (block edits, chat, join, welcome, dm) immediately
    if (pkt.type === 'block' || pkt.type === 'chat' || pkt.type === 'welcome' || pkt.type === 'join' || pkt.type === 'dm') {
      this._scheduleImmediateRelayFlush();
    }
    return true;
  };

  MultiplayerSession.prototype._computeRelayIntervalMs = function () {
    var base = Math.max(80, finiteOr(this._onlineTimings.relayIntervalMs, ONLINE_RELAY_INTERVAL_MS));
    var chosen = base;
    if (!this._customRelayInterval) {
      var idle = Math.max(base, finiteOr(this._onlineTimings.relayIdleMs, ONLINE_RELAY_IDLE_MS));
      chosen = (this._relayMoving || this._lastLocalStateDirty || this._relayOutbox.length > 0) ? base : idle;
    }
    var rlWait = this._rateLimitRemainingMs();
    return rlWait > chosen ? rlWait : chosen;
  };

  MultiplayerSession.prototype._flushRelayOutbox = function (forceSync) {
    if (this._relayFlushInFlight) return Promise.resolve();
    if (this._mode !== 'online' || !this._onlineRoom) return Promise.resolve();
    if (this._rateLimitRemainingMs() > 0) {
      // Wait out active Spacefast 429 backoff window cleanly without dropping events
      if (this._relayOutbox.length > 0) {
        this._scheduleImmediateRelayFlush();
      }
      return Promise.resolve();
    }
    var hasEvents = this._relayOutbox.length > 0;
    var hasState = this._lastLocalStateDirty && this._lastLocalState !== null;
    if (!hasEvents && !hasState && !forceSync) return Promise.resolve();

    var self = this;
    var token = this._onlineSessionToken;
    var batch = this._relayOutbox.splice(0, 40);
    var statePayload = this._lastLocalState;
    this._lastLocalStateDirty = false;
    this._relayFlushInFlight = true;

    var reqBody = {
      action: 'relay',
      fromPeerId: this._peerId,
      events: batch,
      since: this._relayCursor,
      includeUpdates: true,
      includeSignals: this._role === 'host' || !this._hasOpenRtcLink()
    };
    if (statePayload) {
      reqBody.state = statePayload;
    }
    if (this._role === 'host' && this._lastWorldMeta) {
      reqBody.worldMeta = this._lastWorldMeta;
    }
    if (this._role === 'host' && this._pendingHostDiffs.length > 0) {
      reqBody.blockDiffs = this._pendingHostDiffs.splice(0, 64);
    }

    return this._postRoomAction(this._onlineRoom.code, reqBody).then(function (res) {
      if (self._onlineSessionToken !== token || self._mode !== 'online') return;
      if (!res || !res.ok || !res.data || !res.data.ok) {
        if (res && res.status === 429) {
          // Transient Spacefast rate limit: honor Retry-After / exponential backoff, NEVER kick!
          self._recordRateLimit(res.retryAfterMs);
        } else if (res && res.status === 404) {
          self._consecutive404s++;
          if (self._consecutive404s >= MAX_CONSECUTIVE_404) {
            self.disconnect();
          }
        } else if (res && (res.status === 401 || res.status === 403)) {
          self._attemptOnlineRejoin();
        }
        // Re-queue critical reliable events (block/chat/welcome/join) on transient failure / 429
        for (var r = batch.length - 1; r >= 0; r--) {
          var item = batch[r];
          if (item && item.type !== 'state') {
            self._relayOutbox.unshift(item);
          }
        }
        if (hasState) self._lastLocalStateDirty = true;
        return;
      }

      self._consecutive404s = 0;
      self._clearRateLimit();
      var data = res.data;
      var hasBidirectionalSync = Array.isArray(data.relayEvents) ||
        Array.isArray(data.playerStates) ||
        typeof data.latestEventId === 'number';
      if (!hasBidirectionalSync && self._onlinePollTimer === null) {
        self._startOnlinePoll();
        self._pollOnlineRoomOnce();
      }
      if (typeof data.latestEventId === 'number' && data.latestEventId > self._relayCursor) {
        self._relayCursor = data.latestEventId;
      }

      var moving = false;
      if (Array.isArray(data.playerStates)) {
        moving = self._applyServerPlayerStates(data.playerStates) || moving;
      }
      if (Array.isArray(data.relayEvents) && data.relayEvents.length > 0) {
        self._ingestServerRelayEvents(data.relayEvents);
        moving = true;
      }
      if (Array.isArray(data.signals) && data.signals.length > 0) {
        var sigChain = Promise.resolve();
        for (var s = 0; s < data.signals.length; s++) {
          (function (sig) {
            sigChain = sigChain.then(function () {
              if (self._onlineSessionToken !== token || self._mode !== 'online') return;
              return self._handleRtcSignalingMessage(sig.fromPeerId, sig.type, sig.payload, null);
            });
          })(data.signals[s]);
        }
      }
      self._relayMoving = moving || hasState || batch.length > 0;
    }).catch(function () {
      // Transient network hiccup: re-queue critical non-state events so block edits/welcomes never vanish
      for (var r = batch.length - 1; r >= 0; r--) {
        var item = batch[r];
        if (item && item.type !== 'state') {
          self._relayOutbox.unshift(item);
        }
      }
      if (hasState) self._lastLocalStateDirty = true;
    }).then(function () {
      self._relayFlushInFlight = false;
      if (self._relayOutbox.length > 0 && self._mode === 'online' && self._onlineSessionToken === token) {
        self._scheduleImmediateRelayFlush();
      }
    });
  };

  MultiplayerSession.prototype._startRelayFlushTimer = function () {
    if (this._onlineRelayTimer !== null) return;
    var self = this;
    var token = this._onlineSessionToken;
    function scheduleNext() {
      if (self._onlineSessionToken !== token || self._mode !== 'online') return;
      if (!self._relayActive && self._relayPeers.size === 0) {
        self._onlineRelayTimer = null;
        return;
      }
      var interval = self._computeRelayIntervalMs();
      self._onlineRelayTimer = unrefTimer(setTimeout(function () {
        self._onlineRelayTimer = null;
        if (self._onlineSessionToken !== token || self._mode !== 'online') return;
        self._flushRelayOutbox(self._relayActive || self._relayPeers.size > 0).then(function () {
          if (self._onlineSessionToken === token && (self._relayActive || self._relayPeers.size > 0)) {
            scheduleNext();
          }
        });
      }, interval));
      self._activeTimers.add(self._onlineRelayTimer);
    }
    scheduleNext();
  };

  MultiplayerSession.prototype._computeNextPollDelay = function () {
    var baseDelay;
    if (this._relayActive || this._relayPeers.size > 0) {
      baseDelay = this._computeRelayIntervalMs();
    } else if (this._role === 'host') {
      if (this._onlineIdlePolls >= ONLINE_HOST_IDLE_THRESHOLD) {
        baseDelay = Math.max(50, finiteOr(this._onlineTimings.hostPollIdleMs, ONLINE_HOST_POLL_IDLE_MS));
      } else {
        baseDelay = Math.max(50, finiteOr(this._onlineTimings.hostPollActiveMs, ONLINE_HOST_POLL_ACTIVE_MS));
      }
    } else {
      baseDelay = Math.max(50, finiteOr(this._onlineTimings.guestHandshakePollMs, ONLINE_GUEST_HANDSHAKE_POLL_MS));
    }
    var rlWait = this._rateLimitRemainingMs();
    return rlWait > baseDelay ? rlWait : baseDelay;
  };

  MultiplayerSession.prototype._scheduleNextOnlinePoll = function (delayMs) {
    if (!this._pollActive || this._mode !== 'online' || !this._onlineRoom) return;
    // Hard guard: guest with open WebRTC DataChannel NEVER schedules another GET poll
    if (this._role === 'guest' && this._hasOpenRtcLink()) {
      this._stopOnlinePoll();
      return;
    }
    if (this._onlinePollTimer !== null) {
      clearTimeout(this._onlinePollTimer);
      this._activeTimers.delete(this._onlinePollTimer);
      this._onlinePollTimer = null;
    }
    var self = this;
    var token = this._onlineSessionToken;
    var waitMs = delayMs !== undefined ? delayMs : this._computeNextPollDelay();
    this._onlinePollTimer = unrefTimer(setTimeout(function () {
      self._onlinePollTimer = null;
      if (!self._pollActive || self._onlineSessionToken !== token) return;
      self._pollOnlineRoomOnce().then(function () {
        if (self._pollActive && self._onlineSessionToken === token) {
          self._scheduleNextOnlinePoll();
        }
      });
    }, waitMs));
    this._activeTimers.add(this._onlinePollTimer);
  };

  MultiplayerSession.prototype._startOnlinePoll = function (initialDelayMs) {
    if (this._mode !== 'online' || !this._onlineRoom) return;
    if (this._role === 'guest' && this._hasOpenRtcLink()) {
      this._stopOnlinePoll();
      return;
    }
    this._pollActive = true;
    this._onlineIdlePolls = 0;
    this._scheduleNextOnlinePoll(initialDelayMs !== undefined ? initialDelayMs : 0);
  };

  MultiplayerSession.prototype._pollOnlineRoomOnce = function () {
    if (this._onlinePollInFlight) return Promise.resolve();
    if (this._mode !== 'online' || !this._onlineRoom) return Promise.resolve();
    if (this._role === 'guest' && this._hasOpenRtcLink()) {
      this._stopOnlinePoll();
      return Promise.resolve();
    }

    var self = this;
    var token = this._onlineSessionToken;
    var code = this._onlineRoom.code;
    var qs = '?peerId=' + encodeURIComponent(this._peerId);
    if (this._relayCursor > 0) {
      qs += '&since=' + encodeURIComponent(String(this._relayCursor));
    }

    this._onlinePollInFlight = true;
    return this._fetchJson(this._apiUrl(encodeURIComponent(code) + qs), {
      method: 'GET'
    }).then(function (res) {
      if (self._onlineSessionToken !== token || self._mode !== 'online') return;
      if (!res || !res.ok || !res.data || !res.data.ok) {
        if (res && res.status === 429) {
          self._recordRateLimit(res.retryAfterMs);
        } else if (res && res.status === 404) {
          self._consecutive404s++;
          if (self._consecutive404s >= MAX_CONSECUTIVE_404) {
            self.disconnect();
          }
        } else if (res && (res.status === 401 || res.status === 403)) {
          self._attemptOnlineRejoin();
        }
        return;
      }

      self._consecutive404s = 0;
      self._clearRateLimit();
      var data = res.data;
      if (typeof data.latestEventId === 'number' && data.latestEventId > self._relayCursor) {
        self._relayCursor = data.latestEventId;
      }

      var signals = Array.isArray(data.signals) ? data.signals : [];
      var relayEvents = Array.isArray(data.relayEvents) ? data.relayEvents : [];
      var playerStates = Array.isArray(data.playerStates) ? data.playerStates : [];

      if (signals.length > 0 || relayEvents.length > 0) {
        self._onlineIdlePolls = 0;
      } else {
        self._onlineIdlePolls++;
      }

      var chain = Promise.resolve();
      for (var i = 0; i < signals.length; i++) {
        (function (sig) {
          chain = chain.then(function () {
            if (self._onlineSessionToken !== token || self._mode !== 'online') return;
            return self._handleRtcSignalingMessage(sig.fromPeerId, sig.type, sig.payload, null);
          });
        })(signals[i]);
      }

      return chain.then(function () {
        if (self._onlineSessionToken !== token || self._mode !== 'online') return;
        if (playerStates.length > 0 && (self._relayActive || self._relayPeers.size > 0)) {
          self._applyServerPlayerStates(playerStates);
        }
        if (relayEvents.length > 0) {
          self._ingestServerRelayEvents(relayEvents);
        }
      });
    }).catch(function () {
      // Transient network hiccup; next poll retries
    }).then(function () {
      self._onlinePollInFlight = false;
    });
  };

  MultiplayerSession.prototype._sendOnlineHeartbeat = function () {
    if (this._mode !== 'online' || !this._onlineRoom) return Promise.resolve();
    if (this._rateLimitRemainingMs() > 0) return Promise.resolve(null);
    var self = this;
    var token = this._onlineSessionToken;
    var payload = {
      action: 'heartbeat',
      peerId: this._peerId,
      name: this._playerName,
      skin: normalizeWireSkinId(this._localSkin),
      dimension: this._localDim
    };
    if (this._lastLocalState) {
      payload.state = this._lastLocalState;
    }
    if (this._role === 'host') {
      payload.playerCount = 1 + this._peers.size;
      payload.worldMode = this._onlineRoom.worldMode;
      payload.gameMode = this._onlineRoom.gameMode;
      if (this._lastWorldMeta) {
        payload.worldMeta = this._lastWorldMeta;
      }
      if (this._pendingHostDiffs.length > 0) {
        payload.blockDiffs = this._pendingHostDiffs.splice(0, 64);
      }
    }
    return this._postRoomAction(this._onlineRoom.code, payload).then(function (res) {
      if (self._onlineSessionToken !== token || self._mode !== 'online') return null;
      if (res && res.ok) {
        self._consecutive404s = 0;
        self._clearRateLimit();
      } else if (res && res.status === 429) {
        self._recordRateLimit(res.retryAfterMs);
      } else if (res && (res.status === 401 || res.status === 403)) {
        self._attemptOnlineRejoin();
      } else if (res && res.status === 404) {
        self._consecutive404s++;
        if (self._consecutive404s >= MAX_CONSECUTIVE_404) {
          self.disconnect();
        }
      }
      return res;
    }).catch(function () { return null; });
  };

  MultiplayerSession.prototype._startOnlineHeartbeat = function () {
    this._stopOnlineHeartbeat();
    var self = this;
    var interval = Math.max(250, finiteOr(this._onlineTimings.heartbeatMs, ONLINE_HEARTBEAT_MS));
    this._onlineHeartbeatTimer = unrefTimer(setInterval(function () {
      self._sendOnlineHeartbeat();
    }, interval));
    this._activeTimers.add(this._onlineHeartbeatTimer);
  };

  MultiplayerSession.prototype.hostOnlineRoom = function (options, worldStateProvider) {
    var opts = (options && typeof options === 'object') ? options : {};
    var provider = opts.worldStateProvider || worldStateProvider || null;

    this.disconnect();

    if (!getFetchFn()) {
      return Promise.resolve({
        ok: false,
        error: 'fetch is unavailable in this environment'
      });
    }

    var self = this;
    var token = ++this._onlineSessionToken;
    this._apiBase = (typeof opts.apiBase === 'string' && opts.apiBase) ? opts.apiBase : DEFAULT_API_BASE;
    this._iceServers = Array.isArray(opts.iceServers) ? opts.iceServers.slice() : [];
    this._customRelayInterval = opts.relayIntervalMs !== undefined && isFinite(Number(opts.relayIntervalMs));
    this._onlineTimings = {
      hostPollActiveMs: finiteOr(opts.pollActiveMs, ONLINE_HOST_POLL_ACTIVE_MS),
      hostPollIdleMs: finiteOr(opts.pollIdleMs, ONLINE_HOST_POLL_IDLE_MS),
      guestHandshakePollMs: finiteOr(opts.handshakePollMs, ONLINE_GUEST_HANDSHAKE_POLL_MS),
      heartbeatMs: finiteOr(opts.heartbeatMs, ONLINE_HEARTBEAT_MS),
      relayIntervalMs: finiteOr(opts.relayIntervalMs, ONLINE_RELAY_INTERVAL_MS),
      relayIdleMs: finiteOr(opts.relayIdleMs, ONLINE_RELAY_IDLE_MS),
      webrtcTimeoutMs: finiteOr(opts.webrtcTimeoutMs, ONLINE_WEBRTC_TIMEOUT_MS)
    };

    var ws = resolveWorldState(provider, this._lastWorld);
    var hostName = normalizePlayerName(opts.name || opts.hostName || opts.playerName || this._playerName || 'Host');
    var seed = opts.seed !== undefined && opts.seed !== null ? String(opts.seed) : String(ws.seed !== undefined ? ws.seed : '1337');
    var gameMode = normalizeGameMode(opts.gameMode || ws.gameMode || opts.worldMode || 'survival');
    var worldMode = normalizeWorldMode(opts.worldMode || ws.worldMode, gameMode);
    var dimension = normalizeDimension(opts.dimension || ws.dimension || 'overworld');
    var worldName = String(opts.worldName || (hostName + "'s World")).trim().slice(0, 96) || (hostName + "'s World");
    var rawVis = String(opts.visibility || '').trim().toLowerCase();
    var visibility = (rawVis === 'public' || rawVis === 'friends' || rawVis === 'private')
      ? rawVis
      : ((opts.isPublic !== undefined || opts.public !== undefined) ? (Boolean(opts.isPublic || opts.public) ? 'public' : 'private') : 'public');
    var isPublic = visibility === 'public';
    var maxPlayers = (typeof opts.maxPlayers === 'number' && isFinite(opts.maxPlayers) && opts.maxPlayers >= 2)
      ? Math.min(32, Math.floor(opts.maxPlayers))
      : 8;
    var initialDiffs = extractCompactBlockDiffs(ws.worldMods, 400);
    this._lastWorldMeta = {
      dayTime: ws.dayTime,
      dayCount: ws.dayCount,
      weather: ws.weather
    };

    this._mode = 'online';
    this._role = 'host';
    this._transport = 'webrtc';
    this._playerName = hostName;
    if (opts.skin) this._localSkin = normalizeSkin(opts.skin);
    this._localDim = dimension;
    this._worldStateProvider = provider;
    this._hostId = this._peerId;
    this._joinedAt = nowMs();
    this._welcomed = true;
    this._connState = 'creating';
    this._relayCursor = 0;
    this._relayActive = false;
    this._relayOutbox = [];
    this._relayPeers.clear();
    this._consecutive404s = 0;

    return this._fetchJson(this._apiUrl(''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hostId: this._peerId,
        hostName: hostName,
        seed: seed,
        worldMode: worldMode,
        gameMode: gameMode,
        dimension: dimension,
        worldName: worldName,
        skin: normalizeWireSkinId(this._localSkin),
        visibility: visibility,
        isPublic: isPublic,
        maxPlayers: maxPlayers,
        worldState: {
          dayTime: ws.dayTime,
          dayCount: ws.dayCount,
          weather: ws.weather,
          blockDiffs: initialDiffs
        }
      })
    }).then(function (res) {
      if (self._onlineSessionToken !== token) {
        return { ok: false, error: 'Session superseded' };
      }
      if (!res || !res.ok || !res.data || !res.data.ok || !res.data.code) {
        var errMsg = (res && res.data && res.data.error) ? res.data.error : 'Failed to create online room';
        self.disconnect();
        return { ok: false, error: errMsg, status: res ? res.status : 0 };
      }

      var data = res.data;
      self._room = data.code;
      self._roomToken = data.hostToken || data.peerToken || null;
      self._connState = 'hosting';
      var resolvedVis = data.visibility || visibility;
      self._onlineRoom = {
        code: data.code,
        roomUrl: data.roomUrl || ('/?room=' + encodeURIComponent(data.code)),
        hostId: data.hostId || self._peerId,
        hostName: data.hostName || hostName,
        seed: data.seed || seed,
        worldMode: data.worldMode || worldMode,
        gameMode: data.gameMode || gameMode,
        dimension: data.dimension || dimension,
        worldName: data.worldName || worldName,
        visibility: resolvedVis,
        isPublic: resolvedVis === 'public',
        playerCount: data.playerCount || 1,
        maxPlayers: data.maxPlayers || maxPlayers,
        worldState: data.worldState || null
      };

      self._startOnlinePoll(self._onlineTimings.hostPollActiveMs);
      self._startOnlineHeartbeat();
      self._startPauseKeepalive();
      self._emitPeerChange('connected', null);

      return {
        ok: true,
        mode: 'online',
        role: 'host',
        peerId: self._peerId,
        code: self._onlineRoom.code,
        roomCode: self._onlineRoom.code,
        roomUrl: self._onlineRoom.roomUrl,
        hostId: self._onlineRoom.hostId,
        hostName: self._onlineRoom.hostName,
        seed: self._onlineRoom.seed,
        worldMode: self._onlineRoom.worldMode,
        gameMode: self._onlineRoom.gameMode,
        dimension: self._onlineRoom.dimension,
        worldName: self._onlineRoom.worldName,
        visibility: self._onlineRoom.visibility,
        isPublic: self._onlineRoom.isPublic,
        playerCount: self._onlineRoom.playerCount,
        maxPlayers: self._onlineRoom.maxPlayers
      };
    }).catch(function (err) {
      if (self._onlineSessionToken === token) {
        self.disconnect();
      }
      return {
        ok: false,
        error: err && err.message ? err.message : 'Failed to create online room'
      };
    });
  };

  MultiplayerSession.prototype._buildWorldModsFromServerDiffs = function (blockDiffs, seed, worldMode, dimension) {
    if (!Array.isArray(blockDiffs) || blockDiffs.length === 0) return null;
    var dims = {
      overworld: { chunks: {}, chunkMeta: {}, blockEntities: {} },
      nether: { chunks: {}, chunkMeta: {}, blockEntities: {} },
      end: { chunks: {}, chunkMeta: {}, blockEntities: {} }
    };
    for (var i = 0; i < blockDiffs.length; i++) {
      var d = blockDiffs[i];
      if (!d || typeof d !== 'object') continue;
      var dim = normalizeDimension(d.dim || d.dimension);
      var bx = d.x | 0;
      var by = d.y | 0;
      var bz = d.z | 0;
      if (by < 0 || by >= 128) continue;
      var cx = Math.floor(bx / 16);
      var cz = Math.floor(bz / 16);
      var lx = ((bx % 16) + 16) % 16;
      var lz = ((bz % 16) + 16) % 16;
      var idx = (by << 8) | (lz << 4) | lx;
      var ck = cx + ',' + cz;
      var store = dims[dim];
      if (!store.chunks[ck]) store.chunks[ck] = [];
      store.chunks[ck].push(idx, (d.id | 0) & 0xff);
      var bmeta = (d.meta | 0) & 0xff;
      if (bmeta !== 0) {
        if (!store.chunkMeta[ck]) store.chunkMeta[ck] = [];
        store.chunkMeta[ck].push(idx, bmeta);
      }
    }
    return {
      version: 4,
      seed: seed,
      worldMode: worldMode || 'default',
      dimension: normalizeDimension(dimension),
      chunks: dims.overworld.chunks,
      chunkMeta: dims.overworld.chunkMeta,
      blockEntities: dims.overworld.blockEntities,
      dimensions: dims
    };
  };

  MultiplayerSession.prototype._emitServerFallbackWelcomeIfNeeded = function () {
    if (this._welcomed || this._mode !== 'online' || this._role !== 'guest' || !this._onlineRoom) return;
    var room = this._onlineRoom;
    var ws = room.worldState || {};
    var diffs = Array.isArray(ws.blockDiffs) ? ws.blockDiffs : [];
    var resolvedSeed = ws.seed !== undefined ? ws.seed : room.seed;
    var resolvedWorldMode = ws.worldMode || room.worldMode || 'survival';
    var resolvedDim = normalizeDimension(ws.dimension || room.dimension || 'overworld');
    var mods = this._buildWorldModsFromServerDiffs(diffs, resolvedSeed, resolvedWorldMode, resolvedDim);
    this._welcomed = true;
    this._needsInitialState = true;
    var hostEntry = room.hostId
      ? this._ensurePeer(room.hostId, room.hostName || 'Host', 'steve', 'host', nowMs())
      : null;
    var welcomePayload = {
      seed: ws.seed !== undefined ? ws.seed : room.seed,
      worldMode: ws.worldMode || room.worldMode || 'survival',
      gameMode: ws.gameMode || room.gameMode || 'survival',
      dimension: normalizeDimension(ws.dimension || room.dimension || 'overworld'),
      worldMods: mods,
      modifications: mods,
      blockDiffs: diffs,
      dayTime: finiteOr(ws.dayTime, 0.14),
      dayCount: finiteOr(ws.dayCount, 1),
      weather: typeof ws.weather === 'string' ? ws.weather : 'clear',
      hostId: room.hostId,
      hostName: normalizePlayerName(room.hostName || 'Host'),
      room: this._room,
      mode: this._mode,
      fromServerSnapshot: true,
      peers: this.getStatus().peers
    };
    this._emitWelcome(welcomePayload);
    if (hostEntry && hostEntry.isNew) {
      this._emitPeerChange('join', clonePeerSummary(hostEntry.peer));
    }
  };

  MultiplayerSession.prototype.joinOnlineRoom = function (code, options) {
    var cleanCode = normalizeRoomCode(code);
    if (!cleanCode) {
      return Promise.resolve({ ok: false, error: 'Invalid room code' });
    }

    var opts = typeof options === 'string'
      ? { name: options }
      : ((options && typeof options === 'object') ? options : {});

    // Guard against redundant duplicate joins to the exact same active room (e.g. Realms re-sync)
    if (!opts.force && this._mode === 'online' && this._onlineRoom && this._onlineRoom.code === cleanCode) {
      return Promise.resolve({
        ok: true,
        alreadyConnected: true,
        mode: 'online',
        role: this._role,
        peerId: this._peerId,
        code: this._onlineRoom.code,
        roomCode: this._onlineRoom.code,
        roomUrl: this._onlineRoom.roomUrl,
        hostId: this._onlineRoom.hostId,
        hostName: this._onlineRoom.hostName,
        seed: this._onlineRoom.seed,
        worldMode: this._onlineRoom.worldMode,
        gameMode: this._onlineRoom.gameMode,
        dimension: this._onlineRoom.dimension,
        worldName: this._onlineRoom.worldName,
        isPublic: this._onlineRoom.isPublic,
        playerCount: this._onlineRoom.playerCount,
        maxPlayers: this._onlineRoom.maxPlayers,
        worldState: this._onlineRoom.worldState || null
      });
    }

    this.disconnect();

    if (!getFetchFn()) {
      return Promise.resolve({
        ok: false,
        error: 'fetch is unavailable in this environment'
      });
    }

    var self = this;
    var token = ++this._onlineSessionToken;
    this._apiBase = (typeof opts.apiBase === 'string' && opts.apiBase) ? opts.apiBase : DEFAULT_API_BASE;
    this._iceServers = Array.isArray(opts.iceServers) ? opts.iceServers.slice() : [];
    this._customRelayInterval = opts.relayIntervalMs !== undefined && isFinite(Number(opts.relayIntervalMs));
    this._onlineTimings = {
      hostPollActiveMs: finiteOr(opts.pollActiveMs, ONLINE_HOST_POLL_ACTIVE_MS),
      hostPollIdleMs: finiteOr(opts.pollIdleMs, ONLINE_HOST_POLL_IDLE_MS),
      guestHandshakePollMs: finiteOr(opts.handshakePollMs, ONLINE_GUEST_HANDSHAKE_POLL_MS),
      heartbeatMs: finiteOr(opts.heartbeatMs, ONLINE_HEARTBEAT_MS),
      relayIntervalMs: finiteOr(opts.relayIntervalMs, ONLINE_RELAY_INTERVAL_MS),
      relayIdleMs: finiteOr(opts.relayIdleMs, ONLINE_RELAY_IDLE_MS),
      webrtcTimeoutMs: finiteOr(opts.webrtcTimeoutMs, ONLINE_WEBRTC_TIMEOUT_MS)
    };

    var playerName = normalizePlayerName(opts.name || opts.playerName || this._playerName || 'Player');
    if (opts.skin) this._localSkin = normalizeSkin(opts.skin);
    var dimension = normalizeDimension(opts.dimension || this._localDim || 'overworld');

    this._mode = 'online';
    this._role = 'guest';
    this._transport = 'webrtc';
    this._room = cleanCode;
    this._playerName = playerName;
    this._localDim = dimension;
    this._worldStateProvider = null;
    this._hostId = null;
    this._joinedAt = nowMs();
    this._welcomed = false;
    this._connState = 'joining';
    this._relayCursor = 0;
    this._relayActive = false;
    this._relayOutbox = [];
    this._relayPeers.clear();
    this._consecutive404s = 0;

    return this._postRoomAction(cleanCode, {
      action: 'join',
      peerId: this._peerId,
      name: playerName,
      skin: normalizeWireSkinId(this._localSkin),
      dimension: dimension
    }).then(function (res) {
      if (self._onlineSessionToken !== token) {
        return { ok: false, error: 'Session superseded' };
      }
      if (!res || !res.ok || !res.data || !res.data.ok) {
        var errMsg = (res && res.data && res.data.error) ? res.data.error : 'Failed to join online room';
        var isFull = Boolean(res && res.data && res.data.full);
        self.disconnect();
        return { ok: false, error: errMsg, full: isFull, status: res ? res.status : 0 };
      }

      var data = res.data;
      self._hostId = data.hostId || null;
      self._connState = 'connecting';
      self._roomToken = data.peerToken || null;
      self._onlineRoom = {
        code: data.code || cleanCode,
        roomUrl: '/?room=' + encodeURIComponent(data.code || cleanCode),
        hostId: data.hostId || null,
        hostName: data.hostName || 'Host',
        seed: data.seed || '1337',
        worldMode: data.worldMode || data.gameMode || 'survival',
        gameMode: data.gameMode || data.worldMode || 'survival',
        dimension: data.dimension || 'overworld',
        worldName: data.worldName || 'OpenVoxel World',
        isPublic: Boolean(data.isPublic),
        playerCount: data.playerCount || 1,
        maxPlayers: data.maxPlayers || 8,
        worldState: data.worldState || null
      };

      if (Array.isArray(data.players)) {
        for (var i = 0; i < data.players.length; i++) {
          var p = data.players[i];
          if (!p || !p.peerId || p.peerId === self._peerId) continue;
          var pe = self._ensurePeer(p.peerId, p.name, p.skin, p.role, p.joinedAt);
          if (p.dimension) pe.peer.dimension = normalizeDimension(p.dimension);
        }
      }
      if (Array.isArray(data.playerStates)) {
        self._applyServerPlayerStates(data.playerStates);
      }

      self._startOnlineHeartbeat();

      var fallbackMs = Math.max(50, finiteOr(self._onlineTimings.webrtcTimeoutMs, ONLINE_WEBRTC_TIMEOUT_MS));
      if (!getRTCPeerConnectionCtor()) {
        // Immediate HTTP relay fallback when WebRTC is unavailable
        self._activateRelayFallback();
      } else {
        // Poll for host's SDP offer / ICE candidates; will STOP immediately when DC opens
        self._startOnlinePoll(0);
        self._clearWebRtcFallbackTimer();
        self._onlineWebRtcFallbackTimer = unrefTimer(setTimeout(function () {
          self._onlineWebRtcFallbackTimer = null;
          if (self._onlineSessionToken !== token || self._mode !== 'online') return;
          if (!self._hasOpenRtcLink()) {
            self._activateRelayFallback();
          }
        }, fallbackMs));
        self._activeTimers.add(self._onlineWebRtcFallbackTimer);
      }

      // Safety net: if host's P2P/relay welcome hasn't arrived after handshake + grace,
      // emit host-authoritative worldState from the room API so the guest NEVER loads a wrong world!
      self._clearWelcomeFallbackTimer();
      self._welcomeFallbackTimer = unrefTimer(setTimeout(function () {
        self._welcomeFallbackTimer = null;
        if (self._onlineSessionToken !== token || self._mode !== 'online') return;
        self._emitServerFallbackWelcomeIfNeeded();
      }, Math.min(3500, fallbackMs + 1200)));
      self._activeTimers.add(self._welcomeFallbackTimer);

      return {
        ok: true,
        mode: 'online',
        role: 'guest',
        peerId: self._peerId,
        code: self._onlineRoom.code,
        roomCode: self._onlineRoom.code,
        roomUrl: self._onlineRoom.roomUrl,
        hostId: self._onlineRoom.hostId,
        hostName: self._onlineRoom.hostName,
        seed: self._onlineRoom.seed,
        worldMode: self._onlineRoom.worldMode,
        gameMode: self._onlineRoom.gameMode,
        dimension: self._onlineRoom.dimension,
        worldName: self._onlineRoom.worldName,
        isPublic: self._onlineRoom.isPublic,
        playerCount: self._onlineRoom.playerCount,
        maxPlayers: self._onlineRoom.maxPlayers,
        players: Array.isArray(data.players) ? data.players : [],
        worldState: data.worldState || null
      };
    }).catch(function (err) {
      if (self._onlineSessionToken === token) {
        self.disconnect();
      }
      return {
        ok: false,
        error: err && err.message ? err.message : 'Failed to join online room'
      };
    });
  };

  MultiplayerSession.prototype.leaveRoom = function () {
    var code = this._onlineRoom ? this._onlineRoom.code : null;
    var peerId = this._peerId;
    var role = this._role;
    var apiBase = this._apiBase;
    var roomToken = this._roomToken;
    var wasOnline = this._mode === 'online' && Boolean(code);

    // Clear local state immediately (skip duplicate best-effort beacon inside disconnect)
    this._skipOnlineLeaveOnDisconnect = true;
    this.disconnect();
    this._skipOnlineLeaveOnDisconnect = false;

    if (!wasOnline) {
      return Promise.resolve({ ok: true, left: true, online: false });
    }

    var query = role === 'host'
      ? ('?hostId=' + encodeURIComponent(peerId) + '&peerId=' + encodeURIComponent(peerId))
      : ('?peerId=' + encodeURIComponent(peerId));

    return this._fetchJson(this._apiUrl(encodeURIComponent(code) + query, apiBase), {
      method: 'DELETE',
      headers: roomToken ? { 'X-Room-Token': roomToken } : undefined
    }).then(function (res) {
      return {
        ok: Boolean(res && res.ok && res.data && res.data.ok),
        left: true,
        online: true,
        code: code,
        closed: Boolean(res && res.data && res.data.closed)
      };
    }).catch(function () {
      return { ok: true, left: true, online: true, code: code, closed: role === 'host' };
    });
  };

  MultiplayerSession.prototype.listPublicRooms = function (options) {
    var opts = (options && typeof options === 'object') ? options : {};
    var params = [];
    if (opts.worldMode) {
      params.push('worldMode=' + encodeURIComponent(String(opts.worldMode)));
    }
    if (opts.gameMode) {
      params.push('gameMode=' + encodeURIComponent(String(opts.gameMode)));
    }
    if (opts.includeFull) {
      params.push('includeFull=1');
    }
    var url = this._apiUrl('', opts.apiBase) + (params.length > 0 ? ('?' + params.join('&')) : '');

    return this._fetchJson(url, { method: 'GET' }).then(function (res) {
      if (!res || !res.ok || !res.data || !res.data.ok) {
        return {
          ok: false,
          rooms: [],
          count: 0,
          error: (res && res.data && res.data.error) ? res.data.error : 'Failed to list public rooms'
        };
      }
      var rooms = Array.isArray(res.data.rooms) ? res.data.rooms : [];
      return {
        ok: true,
        rooms: rooms,
        count: rooms.length,
        serverTime: res.data.serverTime || nowMs()
      };
    }).catch(function (err) {
      return {
        ok: false,
        rooms: [],
        count: 0,
        error: err && err.message ? err.message : 'Failed to list public rooms'
      };
    });
  };

  MultiplayerSession.prototype.quickMatch = function (options) {
    var opts = (options && typeof options === 'object') ? options : {};
    var self = this;

    return this.listPublicRooms({
      worldMode: opts.worldMode,
      gameMode: opts.gameMode,
      apiBase: opts.apiBase
    }).then(function (listRes) {
      if (!listRes || !listRes.ok || !Array.isArray(listRes.rooms)) {
        return { ok: false, noneFound: true, error: listRes && listRes.error ? listRes.error : undefined };
      }

      var openRooms = listRes.rooms.filter(function (r) {
        return r && r.code && Number(r.playerCount || 0) < Number(r.maxPlayers || 8);
      });

      if (openRooms.length === 0) {
        return { ok: false, noneFound: true, rooms: [] };
      }

      // Already sorted newest first by GET /api/rooms; try in order if top room fills up mid-flight
      var idx = 0;
      function tryNext() {
        if (idx >= openRooms.length) {
          return Promise.resolve({ ok: false, noneFound: true, rooms: [] });
        }
        var target = openRooms[idx++];
        return self.joinOnlineRoom(target.code, opts).then(function (joinRes) {
          if (joinRes && joinRes.ok) {
            joinRes.matchedRoom = target;
            return joinRes;
          }
          if (joinRes && (joinRes.full || joinRes.status === 404 || joinRes.status === 409)) {
            return tryNext();
          }
          return joinRes || { ok: false, noneFound: true };
        });
      }

      return tryNext();
    });
  };

  // ---------------------------------------------------------------------------
  // Teardown / Disconnect
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._sendLeaveBestEffort = function () {
    this._broadcast({
      type: 'leave',
      name: this._playerName,
      role: this._role
    });

    if (this._mode === 'online' && this._onlineRoom && this._onlineRoom.code && !this._skipOnlineLeaveOnDisconnect) {
      var leaveUrl = this._apiUrl(encodeURIComponent(this._onlineRoom.code));
      var leavePayload = {
        action: 'leave',
        peerId: this._peerId
      };
      if (this._roomToken) {
        leavePayload.token = this._roomToken;
      }
      var leaveBody = JSON.stringify(leavePayload);
      try {
        if (typeof navigator !== 'undefined' && navigator && typeof navigator.sendBeacon === 'function' && typeof Blob === 'function') {
          navigator.sendBeacon(leaveUrl, new Blob([leaveBody], { type: 'application/json' }));
          return;
        }
      } catch (_) {}
      var fetchFn = getFetchFn();
      if (fetchFn) {
        try {
          var leaveHeaders = { 'Content-Type': 'application/json' };
          if (this._roomToken) leaveHeaders['X-Room-Token'] = this._roomToken;
          Promise.resolve(fetchFn(leaveUrl, {
            method: 'POST',
            headers: leaveHeaders,
            body: leaveBody,
            keepalive: true
          })).catch(function () {});
        } catch (_) {}
      }
    }
  };

  MultiplayerSession.prototype.disconnect = function () {
    var wasActive = this._mode !== 'none';
    if (wasActive) {
      try {
        this._sendLeaveBestEffort();
      } catch (_) {}
    }

    this._onlineSessionToken++;
    this._stopOnlinePoll();
    this._stopOnlineHeartbeat();
    this._stopPauseKeepalive();
    this._stopRelayFallback();
    this._clearWebRtcFallbackTimer();
    this._clearWelcomeFallbackTimer();

    this._activeTimers.forEach(function (timer) {
      clearTimeout(timer);
      clearInterval(timer);
    });
    this._activeTimers.clear();

    if (this._channel) {
      try {
        this._channel.onmessage = null;
        this._channel.close();
      } catch (_) {}
      this._channel = null;
    }

    this._rtcLinks.forEach(function (link) {
      try {
        if (link.disconnectTimer !== null && link.disconnectTimer !== undefined) {
          clearTimeout(link.disconnectTimer);
          link.disconnectTimer = null;
        }
      } catch (_) {}
      try {
        if (link.stateDc) {
          link.stateDc.onopen = link.stateDc.onmessage = link.stateDc.onclose = link.stateDc.onerror = null;
          link.stateDc.close();
        }
      } catch (_) {}
      try {
        if (link.dc) {
          link.dc.onopen = link.dc.onmessage = link.dc.onclose = link.dc.onerror = null;
          link.dc.close();
        }
      } catch (_) {}
      try {
        if (link.pc) {
          link.pc.onicecandidate = link.pc.onicegatheringstatechange = null;
          link.pc.onconnectionstatechange = link.pc.oniceconnectionstatechange = null;
          link.pc.ondatachannel = link.pc.ontrack = null;
          link.pc.close();
        }
      } catch (_) {}
    });
    this._rtcLinks.clear();
    this._pendingOfferLink = null;
    this._chunkBuffers.clear();
    this._seenSignalIds.clear();
    this._remoteAudioStreams.clear();
    this._relayPeers.clear();
    this._seenRelayEventIds.clear();
    this._peers.clear();
    this._peerRates.clear();
    this._seenBlockEditIds.clear();
    this._pendingBlockEdits = [];
    this._pendingHostDiffs = [];
    this._roomToken = null;
    this._lastLocalState = null;
    this._lastLocalStateDirty = false;
    this._lastWorldMeta = null;
    this._consecutive404s = 0;
    this._rejoinInFlight = false;
    this._rateLimitHits = 0;
    this._rateLimitUntilMs = 0;
    this._lastRateLimitDelayMs = 0;
    this._relayMoving = false;
    this._interpClockMs = 0;

    this._mode = 'none';
    this._role = 'none';
    this._transport = 'none';
    this._room = null;
    this._onlineRoom = null;
    this._hostId = null;
    this._welcomed = false;
    this._connState = 'disconnected';
    this._relayCursor = 0;
    this._onlineIdlePolls = 0;
    this._syncAccum = 0;
    this._hbAccum = 0;
    this._joinRetryAccum = 0;
    this._needsInitialState = false;

    if (wasActive) {
      this._emitPeerChange('disconnected', null);
    }
  };

  // ---------------------------------------------------------------------------
  // Transport Sending & Chunking
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._wrapPacket = function (fields) {
    var pkt = {};
    var keys = Object.keys(fields);
    for (var i = 0; i < keys.length; i++) {
      pkt[keys[i]] = fields[keys[i]];
    }
    pkt.v = PROTOCOL_VERSION;
    pkt.room = this._room;
    pkt.from = fields.from || this._peerId;
    return pkt;
  };

  MultiplayerSession.prototype._sendOverDataChannel = function (dc, pkt) {
    if (!dc || dc.readyState !== 'open') return false;
    var serialized;
    try {
      serialized = JSON.stringify(pkt);
    } catch (_) {
      return false;
    }

    try {
      if (serialized.length <= RTC_CHUNK_LIMIT) {
        dc.send(serialized);
      } else {
        var cid = this._peerId + '_' + (++this._chunkSeq);
        var total = Math.ceil(serialized.length / RTC_CHUNK_LIMIT);
        for (var idx = 0; idx < total; idx++) {
          var slice = serialized.slice(idx * RTC_CHUNK_LIMIT, (idx + 1) * RTC_CHUNK_LIMIT);
          dc.send(JSON.stringify({
            v: PROTOCOL_VERSION,
            room: this._room,
            from: pkt.from || this._peerId,
            type: '_chunk',
            cid: cid,
            idx: idx,
            tot: total,
            data: slice
          }));
        }
      }
      return true;
    } catch (_) {
      return false;
    }
  };

  MultiplayerSession.prototype._reassembleChunk = function (chunk) {
    if (!chunk || typeof chunk.cid !== 'string' || typeof chunk.data !== 'string') return null;
    var tot = chunk.tot | 0;
    var idx = chunk.idx | 0;
    if (tot <= 0 || tot > 256 || idx < 0 || idx >= tot) return null;
    if (chunk.data.length > 32768) return null;

    var now = nowMs();
    // Evict stale chunk buffers (>15s TTL)
    if (this._chunkBuffers.size > 0) {
      this._chunkBuffers.forEach(function (val, key, map) {
        if (!val || (now - val.createdAt) > 15000) map.delete(key);
      });
    }

    var entry = this._chunkBuffers.get(chunk.cid);
    if (!entry) {
      if (this._chunkBuffers.size >= 16) return null;
      entry = { parts: new Array(tot), received: 0, total: tot, totalChars: 0, createdAt: now };
      this._chunkBuffers.set(chunk.cid, entry);
    }
    if (entry.parts[idx] === undefined) {
      entry.totalChars += chunk.data.length;
      if (entry.totalChars > 262144) {
        this._chunkBuffers.delete(chunk.cid);
        return null;
      }
      entry.parts[idx] = chunk.data;
      entry.received++;
    }
    if (entry.received >= entry.total) {
      this._chunkBuffers.delete(chunk.cid);
      try {
        return JSON.parse(entry.parts.join(''));
      } catch (_) {
        return null;
      }
    }
    return null;
  };

  MultiplayerSession.prototype._allowPeerRate = function (peerId, kind, maxCount, windowMs) {
    var key = String(peerId || '') + ':' + kind;
    var now = nowMs();
    var arr = this._peerRates.get(key);
    if (!arr) {
      arr = [];
      this._peerRates.set(key, arr);
    }
    var cutoff = now - windowMs;
    while (arr.length > 0 && arr[0] < cutoff) arr.shift();
    if (arr.length >= maxCount) return false;
    arr.push(now);
    if (this._peerRates.size > 512) {
      var oldest = this._peerRates.keys().next().value;
      if (oldest !== undefined) this._peerRates.delete(oldest);
    }
    return true;
  };

  MultiplayerSession.prototype._sendLinkPacket = function (link, pkt) {
    if (!link) return false;
    // Route high-frequency player movement snapshots over the unreliable/unordered DataChannel
    // so a single lost packet NEVER causes head-of-line blocking!
    if (pkt && pkt.type === 'state' && link.stateOpen && link.stateDc && link.stateDc.readyState === 'open') {
      if (this._sendOverDataChannel(link.stateDc, pkt)) {
        return true;
      }
    }
    if (link.open && link.dc && link.dc.readyState === 'open') {
      return this._sendOverDataChannel(link.dc, pkt);
    }
    return false;
  };

  MultiplayerSession.prototype._broadcast = function (fields, excludeLink) {
    var pkt = this._wrapPacket(fields);
    if (this._mode === 'local') {
      if (!this._channel) return false;
      try {
        this._channel.postMessage(pkt);
        return true;
      } catch (_) {
        return false;
      }
    }
    if (this._mode === 'webrtc' || this._mode === 'online') {
      var sentAny = false;
      var self = this;
      this._rtcLinks.forEach(function (link) {
        if (excludeLink && link === excludeLink) return;
        if (self._sendLinkPacket(link, pkt)) {
          sentAny = true;
        }
      });
      if (this._mode === 'online' && this._onlineRoom) {
        if (this._role === 'guest' && this._relayActive && !sentAny) {
          // For live state over HTTP relay, piggyback on the adaptive sync payload instead of
          // flooding ov_relay_events; keep reliable events in the relay outbox.
          if (pkt.type === 'state') {
            this._lastLocalStateDirty = true;
            sentAny = true;
          } else {
            sentAny = this._enqueueRelayPacket(pkt, '') || sentAny;
          }
        } else if (this._role === 'host' && this._relayPeers.size > 0) {
          if (pkt.type === 'state') {
            this._lastLocalStateDirty = true;
            sentAny = true;
          } else {
            sentAny = this._enqueueRelayPacket(pkt, '') || sentAny;
          }
        }
      }
      return sentAny;
    }
    return false;
  };

  MultiplayerSession.prototype._sendToPeer = function (targetPeerId, fields, directLink) {
    var pkt = this._wrapPacket(fields);
    pkt.to = targetPeerId;
    if (this._mode === 'local') {
      if (!this._channel) return false;
      try {
        this._channel.postMessage(pkt);
        return true;
      } catch (_) {
        return false;
      }
    }
    if (this._mode === 'webrtc' || this._mode === 'online') {
      if (directLink && this._sendLinkPacket(directLink, pkt)) {
        return true;
      }
      var sent = false;
      var self = this;
      this._rtcLinks.forEach(function (link) {
        if (link.remotePeerId === targetPeerId && self._sendLinkPacket(link, pkt)) {
          sent = true;
        }
      });
      if (!sent && this._mode === 'online' && this._onlineRoom && (this._relayActive || this._relayPeers.has(targetPeerId))) {
        sent = this._enqueueRelayPacket(pkt, targetPeerId);
      }
      return sent;
    }
    return false;
  };

  MultiplayerSession.prototype._relayWebRTCIfHost = function (pkt, sourceLink) {
    if ((this._mode !== 'webrtc' && this._mode !== 'online') || this._role !== 'host') {
      return;
    }
    var self = this;
    this._rtcLinks.forEach(function (link) {
      if (link === sourceLink) return;
      self._sendLinkPacket(link, pkt);
    });
    if (this._mode === 'online' && this._relayPeers.size > 0 && sourceLink && pkt && pkt.type !== 'state') {
      this._enqueueRelayPacket(pkt, '');
    }
  };

  // ---------------------------------------------------------------------------
  // Peer Registry & Host Migration
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._ensurePeer = function (peerId, name, skin, role, joinedAt) {
    var existing = this._peers.get(peerId);
    if (existing) {
      if (name) existing.name = normalizePlayerName(name);
      if (skin) {
        var nextSkin = normalizeSkin(skin);
        var hasCustomDataSkin = isCustomSkinPayload(existing.skin);
        if (!hasCustomDataSkin || isCustomSkinPayload(nextSkin)) {
          existing.skin = nextSkin;
        }
      }
      if (role === 'host' || role === 'guest') existing.role = role;
      if (typeof joinedAt === 'number' && isFinite(joinedAt) && joinedAt > 0) {
        existing.joinedAt = joinedAt;
      }
      existing.ageSec = 0;
      existing.lastSeenAt = nowMs();
      existing.connState = this._computePeerConnState(peerId);
      return { peer: existing, isNew: false };
    }
    var created = createPeerRecord(peerId, name, skin, role, joinedAt);
    created.connState = this._computePeerConnState(peerId);
    this._peers.set(peerId, created);
    return { peer: created, isNew: true };
  };

  MultiplayerSession.prototype._serializePeerList = function () {
    var list = [{
      peerId: this._peerId,
      name: this._playerName,
      skin: this._localSkin,
      role: this._role,
      dimension: this._localDim,
      joinedAt: this._joinedAt
    }];
    this._peers.forEach(function (p) {
      list.push({
        peerId: p.peerId,
        name: p.name,
        skin: p.skin,
        role: p.role,
        dimension: p.dimension,
        joinedAt: p.joinedAt
      });
    });
    return list;
  };

  MultiplayerSession.prototype._removePeer = function (peerId, explicitRole) {
    var existing = this._peers.get(peerId);
    if (!existing) return;
    var wasHost = (peerId === this._hostId) || existing.role === 'host' || explicitRole === 'host';
    var summary = clonePeerSummary(existing);
    this._peers.delete(peerId);

    this._emitPeerChange('leave', summary);

    if (wasHost && this._mode === 'local' && this._channel) {
      this._electNewLocalHost();
    }
  };

  MultiplayerSession.prototype._electNewLocalHost = function () {
    var candidates = [{ peerId: this._peerId, joinedAt: this._joinedAt }];
    this._peers.forEach(function (p) {
      candidates.push({ peerId: p.peerId, joinedAt: p.joinedAt });
    });

    candidates.sort(function (a, b) {
      if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
      return a.peerId < b.peerId ? -1 : (a.peerId > b.peerId ? 1 : 0);
    });

    var winner = candidates[0];
    if (!winner) return;

    this._hostId = winner.peerId;
    if (winner.peerId === this._peerId) {
      this._role = 'host';
      this._welcomed = true;
      this._connState = 'hosting';
      this._broadcast({
        type: 'host_migrate',
        hostId: this._peerId,
        name: this._playerName,
        skin: this._localSkin,
        joinedAt: this._joinedAt
      });
      this._emitPeerChange('host_migrated', null);
    } else {
      this._role = 'guest';
      var hostPeer = this._peers.get(winner.peerId);
      if (hostPeer) hostPeer.role = 'host';
      this._emitPeerChange('host_migrated', clonePeerSummary(hostPeer));
    }
  };

  // ---------------------------------------------------------------------------
  // Inbound Packet Handling
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._handlePacket = function (msg, sourceLink) {
    if (!msg || typeof msg !== 'object') return;
    if (this._mode === 'none') return;
    if (msg.from === this._peerId) return;
    if (this._mode === 'local' && msg.room !== this._room) return;
    if (msg.to && msg.to !== this._peerId) {
      // Host privately routes peer-to-peer DMs between two guests in star-topology WebRTC rooms
      if (msg.type === 'dm' && this._role === 'host' && (this._mode === 'webrtc' || this._mode === 'online')) {
        var targetId = String(msg.to);
        if (this._peers.has(targetId)) {
          var fwdSent = false;
          var self = this;
          this._rtcLinks.forEach(function (link) {
            if (link !== sourceLink && link.remotePeerId === targetId && link.open && link.dc && link.dc.readyState === 'open') {
              fwdSent = self._sendOverDataChannel(link.dc, msg) || fwdSent;
            }
          });
          if (!fwdSent && this._mode === 'online' && this._onlineRoom && (this._relayActive || this._relayPeers.has(targetId))) {
            this._enqueueRelayPacket(msg, targetId);
          }
        }
      }
      return;
    }

    var from = typeof msg.from === 'string' ? msg.from : null;
    if (!from) return;

    var type = msg.type;

    if (type === 'join') {
      var joined = this._ensurePeer(from, msg.name, msg.skin, 'guest', msg.joinedAt);
      if (this._role === 'host') {
        var ws = resolveWorldState(this._worldStateProvider, this._lastWorld);
        var hostSeed = (ws.seed !== undefined && ws.seed !== null && ws.seed !== 0)
          ? ws.seed
          : (this._onlineRoom && this._onlineRoom.seed !== undefined ? this._onlineRoom.seed : ws.seed);
        var hostGameMode = ws.gameMode || (this._onlineRoom ? this._onlineRoom.gameMode : 'survival');
        var hostWorldMode = ws.worldMode || (this._onlineRoom ? this._onlineRoom.worldMode : hostGameMode);
        this._sendToPeer(from, {
          type: 'welcome',
          hostId: this._peerId,
          hostName: this._playerName,
          seed: hostSeed,
          worldMode: hostWorldMode,
          gameMode: hostGameMode,
          dimension: ws.dimension,
          worldMods: ws.worldMods,
          dayTime: ws.dayTime,
          dayCount: ws.dayCount,
          weather: ws.weather,
          peers: this._serializePeerList()
        }, sourceLink);
        if (this._localCosmeticsSkin !== null || this._localCosmetics !== null) {
          this._sendToPeer(from, {
            type: 'cosmetics',
            name: this._playerName,
            skin: this._localCosmeticsSkin !== null ? this._localCosmeticsSkin : this._localSkin,
            cosmetics: clonePlainObject(this._localCosmetics)
          }, sourceLink);
        }
        if (this._lastPlayer) {
          this._sendPlayerStateNow(this._lastPlayer, this._lastWorld);
        }
      }
      if (joined.isNew) {
        this._emitPeerChange('join', clonePeerSummary(joined.peer));
      }
      return;
    }

    if (type === 'host_announce') {
      var announcedHost = this._ensurePeer(from, msg.name, msg.skin, 'host', msg.joinedAt);
      if (this._role === 'guest') {
        this._hostId = msg.hostId || from;
        if (!this._welcomed) {
          this._broadcast({
            type: 'join',
            name: this._playerName,
            skin: this._localSkin,
            joinedAt: this._joinedAt
          });
        }
      }
      if (announcedHost.isNew) {
        this._emitPeerChange('join', clonePeerSummary(announcedHost.peer));
      }
      return;
    }

    if (type === 'host_migrate') {
      // Only permit unauthenticated host migration in local BroadcastChannel tabs
      if (this._mode !== 'local') return;
      var newHostId = msg.hostId || from;
      this._hostId = newHostId;
      var migratedHost = this._ensurePeer(from, msg.name, msg.skin, 'host', msg.joinedAt);
      if (newHostId !== this._peerId) {
        this._role = 'guest';
      }
      this._peers.forEach(function (p) {
        p.role = (p.peerId === newHostId) ? 'host' : 'guest';
      });
      this._emitPeerChange('host_migrated', clonePeerSummary(migratedHost.peer));
      return;
    }

    if (type === 'welcome') {
      // Reject duplicate welcomes or welcomes from non-host peers
      if (this._welcomed) return;
      if (this._hostId && from !== this._hostId) return;
      this._clearWelcomeFallbackTimer();
      this._hostId = this._hostId || msg.hostId || from;
      this._welcomed = true;
      this._connState = this._relayActive ? 'relay' : 'connected';
      this._needsInitialState = true;

      var hostEntry = this._ensurePeer(this._hostId, msg.hostName || msg.name, null, 'host', msg.joinedAt);
      if (Array.isArray(msg.peers)) {
        for (var i = 0; i < msg.peers.length; i++) {
          var pInfo = msg.peers[i];
          if (!pInfo || !pInfo.peerId || pInfo.peerId === this._peerId) continue;
          var pe = this._ensurePeer(pInfo.peerId, pInfo.name, pInfo.skin, pInfo.role, pInfo.joinedAt);
          if (pInfo.dimension) pe.peer.dimension = normalizeDimension(pInfo.dimension);
        }
      }

      var welcomePayload = {
        seed: msg.seed,
        worldMode: msg.worldMode || (this._onlineRoom && this._onlineRoom.worldMode) || 'survival',
        gameMode: msg.gameMode || (this._onlineRoom && this._onlineRoom.gameMode) || 'survival',
        dimension: normalizeDimension(msg.dimension || 'overworld'),
        worldMods: msg.worldMods || null,
        modifications: msg.worldMods || null,
        dayTime: finiteOr(msg.dayTime, 0.14),
        dayCount: finiteOr(msg.dayCount, 1),
        weather: typeof msg.weather === 'string' ? msg.weather : 'clear',
        hostId: this._hostId,
        hostName: normalizePlayerName(msg.hostName || 'Host'),
        room: this._room,
        mode: this._mode,
        peers: this.getStatus().peers
      };
      this._emitWelcome(welcomePayload);
      if (this._localCosmeticsSkin !== null || this._localCosmetics !== null) {
        this._sendToPeer(this._hostId, {
          type: 'cosmetics',
          name: this._playerName,
          skin: this._localCosmeticsSkin !== null ? this._localCosmeticsSkin : this._localSkin,
          cosmetics: clonePlainObject(this._localCosmetics)
        }, sourceLink);
      }
      this._emitPeerChange('join', clonePeerSummary(hostEntry.peer));
      return;
    }

    if (type === 'ping') {
      var pingPeer = this._ensurePeer(from, msg.name, msg.skin, msg.role, msg.joinedAt);
      if (msg.dim) pingPeer.peer.dimension = normalizeDimension(msg.dim);
      if (this._role === 'guest' && msg.role === 'host' && !this._hostId) {
        this._hostId = from;
      }
      if (pingPeer.isNew) {
        this._emitPeerChange('join', clonePeerSummary(pingPeer.peer));
      }
      return;
    }

    if (type === 'leave') {
      this._removePeer(from, msg.role);
      this._relayWebRTCIfHost(msg, sourceLink);
      return;
    }

    if (type === 'state') {
      this._applyInboundState(from, msg);
      this._relayWebRTCIfHost(msg, sourceLink);
      return;
    }

    if (type === 'block') {
      if (!Number.isFinite(Number(msg.x)) || !Number.isFinite(Number(msg.y)) || !Number.isFinite(Number(msg.z))) {
        return;
      }
      var bx = msg.x | 0;
      var by = msg.y | 0;
      var bz = msg.z | 0;
      if (by < 0 || by >= 128 || Math.abs(bx) > 30000000 || Math.abs(bz) > 30000000) {
        return;
      }
      if (!this._allowPeerRate(from, 'block', 60, 1000)) {
        return;
      }
      // Conflict-free deduplication so edits mirrored across WebRTC + HTTP relay never double-apply
      var editId = typeof msg.editId === 'string' && msg.editId ? msg.editId.slice(0, 96) : '';
      if (editId) {
        if (this._seenBlockEditIds.has(editId)) return;
        this._seenBlockEditIds.add(editId);
        if (this._seenBlockEditIds.size > 512) {
          var oldestEdit = this._seenBlockEditIds.values().next().value;
          if (oldestEdit !== undefined) this._seenBlockEditIds.delete(oldestEdit);
        }
      }
      var bPeer = this._peers.get(from);
      if (bPeer) {
        bPeer.ageSec = 0;
        bPeer.lastSeenAt = nowMs();
      }
      var bDim = normalizeDimension(msg.dim);
      var bId = (msg.id | 0) & 0xff;
      var bMeta = (msg.meta | 0) & 0xff;
      if (this._role === 'host' && this._mode === 'online') {
        this._pendingHostDiffs.push({ dim: bDim, x: bx, y: by, z: bz, id: bId, meta: bMeta });
        if (this._pendingHostDiffs.length > 256) {
          this._pendingHostDiffs = this._pendingHostDiffs.slice(-256);
        }
      }
      var blockEvt = {
        dim: bDim,
        dimension: bDim,
        x: bx,
        y: by,
        z: bz,
        id: bId,
        meta: bMeta,
        editId: editId || undefined,
        seq: typeof msg.seq === 'number' && isFinite(msg.seq) ? (msg.seq | 0) : undefined,
        peerId: from,
        name: bPeer ? bPeer.name : normalizePlayerName(msg.name)
      };
      this._emitBlockEdit(blockEvt);
      this._relayWebRTCIfHost(msg, sourceLink);
      return;
    }

    if (type === 'chat') {
      var cPeer = this._peers.get(from);
      if (cPeer) {
        cPeer.ageSec = 0;
        cPeer.lastSeenAt = nowMs();
      }
      var senderName = normalizePlayerName(msg.name || (cPeer && cPeer.name) || 'Player');
      if (MC.Messaging && typeof MC.Messaging.isBlocked === 'function' && MC.Messaging.isBlocked(senderName, from)) {
        return;
      }
      if (!this._allowPeerRate(from, 'chat', 10, 10000)) {
        return;
      }
      var rawChat = String(msg.text == null ? '' : msg.text).trim().slice(0, MAX_CHAT_LEN);
      if (!rawChat) return;
      var chatFilter = this.filterChat(rawChat);
      if (chatFilter.blocked || !chatFilter.text) return;
      var chatEvt = {
        peerId: from,
        name: senderName,
        sender: senderName,
        text: chatFilter.text,
        message: chatFilter.text,
        filtered: Boolean(msg.filtered || chatFilter.filtered),
        ts: finiteOr(msg.ts, nowMs()),
        system: false
      };
      this._emitChat(chatEvt);
      this._relayWebRTCIfHost(msg, sourceLink);
      return;
    }

    if (type === 'dm') {
      var dPeer = this._peers.get(from);
      if (dPeer) {
        dPeer.ageSec = 0;
        dPeer.lastSeenAt = nowMs();
      }
      var dmSender = normalizePlayerName(msg.name || (dPeer && dPeer.name) || 'Player');
      if (MC.Messaging && typeof MC.Messaging.isBlocked === 'function' && MC.Messaging.isBlocked(dmSender, from)) {
        return;
      }
      if (!this._allowPeerRate(from, 'dm', 10, 10000)) {
        return;
      }
      var rawDm = String(msg.text == null ? (msg.body == null ? '' : msg.body) : msg.text).trim().slice(0, 280);
      if (!rawDm) return;
      var dmFilter = this.filterChat(rawDm);
      if (dmFilter.blocked || !dmFilter.text) return;
      var dmTs = finiteOr(msg.ts, nowMs());
      var dmEvt = {
        id: msg.id || ('p2p_' + from + '_' + dmTs),
        peerId: from,
        from: dmSender,
        sender: dmSender,
        name: dmSender,
        to: this._playerName,
        toPeerId: this._peerId,
        body: dmFilter.text,
        text: dmFilter.text,
        filtered: Boolean(msg.filtered || dmFilter.filtered),
        transport: 'p2p',
        room: this._room,
        ts: dmTs
      };
      this._emitDirectMessage(dmEvt);
      return;
    }

    if (type === 'cosmetics') {
      var cosRes = this._ensurePeer(from, msg.name, null, null, msg.joinedAt);
      var cosPeer = cosRes.peer;
      if (typeof msg.skin === 'string' && msg.skin.trim()) {
        cosPeer.skin = normalizeSkin(msg.skin);
      }
      if (msg.cosmetics && typeof msg.cosmetics === 'object') {
        cosPeer.cosmetics = clonePlainObject(msg.cosmetics);
      }
      var cosEvt = {
        peerId: from,
        name: cosPeer.name,
        skin: cosPeer.skin,
        cosmetics: clonePlainObject(cosPeer.cosmetics)
      };
      this._emitCosmetics(cosEvt);
      if (cosRes.isNew) {
        this._emitPeerChange('join', clonePeerSummary(cosPeer));
      }
      this._relayWebRTCIfHost(msg, sourceLink);
      return;
    }

    if (type === 'emote') {
      var emRes = this._ensurePeer(from, msg.name, null, null, msg.joinedAt);
      var emPeer = emRes.peer;
      var emoteId = String(msg.emoteId == null ? (msg.emote == null ? '' : msg.emote) : msg.emoteId).trim().slice(0, 64);
      if (!emoteId) return;
      var emEvt = {
        peerId: from,
        name: emPeer.name,
        emoteId: emoteId,
        emote: emoteId,
        ts: finiteOr(msg.ts, nowMs())
      };
      this._emitEmote(emEvt);
      this._relayWebRTCIfHost(msg, sourceLink);
      return;
    }

    if (type === 'minigame') {
      var mgRes = this._ensurePeer(from, msg.name, null, null, msg.joinedAt);
      var mgPeer = mgRes.peer;
      var eventType = String(msg.eventType == null ? '' : msg.eventType).trim().slice(0, 64);
      if (!eventType) return;
      var mgEvt = {
        peerId: from,
        name: mgPeer.name,
        eventType: eventType,
        payload: msg.payload !== undefined ? msg.payload : null,
        ts: finiteOr(msg.ts, nowMs())
      };
      this._emitMinigame(mgEvt);
      this._relayWebRTCIfHost(msg, sourceLink);
      return;
    }
  };

  function hermiteInterp(p0, v0, p1, v1, dtSec, u) {
    var chord = p1 - p0;
    var linear = p0 + chord * u;
    if (dtSec <= 0.001 || dtSec > 0.6) return linear;
    // Guard against overshoot when velocity disagrees strongly with chord
    var avgV = chord / dtSec;
    if (Math.abs(v0 - avgV) > Math.max(6, Math.abs(avgV) * 1.5) ||
        Math.abs(v1 - avgV) > Math.max(6, Math.abs(avgV) * 1.5)) {
      return linear;
    }
    var u2 = u * u;
    var u3 = u2 * u;
    var h00 = 2 * u3 - 3 * u2 + 1;
    var h10 = u3 - 2 * u2 + u;
    var h01 = -2 * u3 + 3 * u2;
    var h11 = u3 - u2;
    return h00 * p0 + h10 * (v0 * dtSec) + h01 * p1 + h11 * (v1 * dtSec);
  }

  MultiplayerSession.prototype._applyInboundState = function (peerId, msg, fromRelay) {
    var res = this._ensurePeer(peerId, msg.name, msg.skin, null, msg.joinedAt);
    var p = res.peer;
    var wallNow = nowMs();
    if (this._interpClockMs === 0) {
      this._interpClockMs = wallNow;
    } else if (wallNow > this._interpClockMs) {
      this._interpClockMs = wallNow;
    }
    var clockNow = this._interpClockMs;

    // Drop stale out-of-order packets arriving on the unreliable/unordered state channel
    var seq = typeof msg.seq === 'number' && isFinite(msg.seq) ? (msg.seq | 0) : 0;
    if (seq > 0 && p.lastStateSeq > 0 && seq <= p.lastStateSeq && (p.lastStateSeq - seq) < 10000) {
      return;
    }
    if (seq > 0) {
      p.lastStateSeq = seq;
    }

    var nx = finiteOr(msg.x, p.tx);
    var ny = finiteOr(msg.y, p.ty);
    var nz = finiteOr(msg.z, p.tz);
    var nyaw = finiteOr(msg.yaw, p.tyaw);
    var npitch = finiteOr(msg.pitch, p.tpitch);
    var ndim = normalizeDimension(msg.dim || p.dimension);

    var dimChanged = p.dimension !== ndim;
    var dx = nx - p.tx;
    var dy = ny - p.ty;
    var dz = nz - p.tz;
    var distSq = dx * dx + dy * dy + dz * dz;

    // Build jitter-smoothed monotonic snapshot timestamp using sender ts delta when valid
    var snapTime = clockNow;
    var remoteTs = typeof msg.ts === 'number' && isFinite(msg.ts) ? msg.ts : 0;
    if (remoteTs > 0 && p.lastRemoteTs > 0 && p.lastSnapLocalTs > 0) {
      var remoteDelta = remoteTs - p.lastRemoteTs;
      if (remoteDelta > 5 && remoteDelta < 1000) {
        var predicted = p.lastSnapLocalTs + remoteDelta;
        // Softly pull toward local clock to avoid long-term clock drift while smoothing jitter
        snapTime = predicted + clamp(clockNow - predicted, -40, 40);
      }
    }
    if (p.snapshots.length > 0 && snapTime <= p.snapshots[p.snapshots.length - 1].t) {
      snapTime = p.snapshots[p.snapshots.length - 1].t + 1;
    }
    if (remoteTs > 0) p.lastRemoteTs = remoteTs;
    p.lastSnapLocalTs = snapTime;

    var hasExplicitVel = (typeof msg.vx === 'number' && isFinite(msg.vx)) ||
      (typeof msg.vy === 'number' && isFinite(msg.vy)) ||
      (typeof msg.vz === 'number' && isFinite(msg.vz));
    var nvx = 0;
    var nvy = 0;
    var nvz = 0;
    if (hasExplicitVel) {
      nvx = clamp(finiteOr(msg.vx, 0), -40, 40);
      nvy = clamp(finiteOr(msg.vy, 0), -60, 60);
      nvz = clamp(finiteOr(msg.vz, 0), -40, 40);
    } else if (p.hasState && !dimChanged && distSq <= TELEPORT_SNAP_DIST_SQ) {
      var prevSnap = p.snapshots.length > 0 ? p.snapshots[p.snapshots.length - 1] : null;
      var elapsedSec = prevSnap
        ? clamp((snapTime - prevSnap.t) / 1000, 0.015, 0.6)
        : (p.lastStateAt > 0 ? clamp((wallNow - p.lastStateAt) / 1000, 0.015, 0.6) : SYNC_INTERVAL_SEC);
      nvx = clamp(dx / elapsedSec, -40, 40);
      nvy = clamp(dy / elapsedSec, -60, 60);
      nvz = clamp(dz / elapsedSec, -40, 40);
    }

    var nwp = (typeof msg.wp === 'number' && isFinite(msg.wp)) ? msg.wp : p.twalkPhase;
    var nsw = (typeof msg.sw === 'number' && isFinite(msg.sw)) ? clamp(msg.sw, 0, 1) : p.tswing;
    var nsn = !!msg.sn;
    var nsp = !!msg.sp;
    var nog = msg.og === undefined ? p.onGround : !(msg.og === 0 || msg.og === false);
    var ngl = !!msg.gl;
    var nfl = !!msg.fl;
    var niw = !!msg.iw;

    var isRelay = Boolean(fromRelay || (this._mode === 'online' && (this._relayActive || this._relayPeers.has(peerId))));
    p.interpDelayMs = isRelay ? INTERP_DELAY_RELAY_MS : INTERP_DELAY_WEBRTC_MS;

    var snap = {
      t: snapTime,
      x: nx,
      y: ny,
      z: nz,
      vx: nvx,
      vy: nvy,
      vz: nvz,
      yaw: nyaw,
      pitch: npitch,
      wp: nwp,
      sw: nsw,
      sn: nsn,
      sp: nsp,
      og: nog,
      gl: ngl,
      fl: nfl,
      iw: niw
    };

    if (!p.hasState || dimChanged || distSq > TELEPORT_SNAP_DIST_SQ) {
      p.x = p.tx = nx;
      p.y = p.ty = ny;
      p.z = p.tz = nz;
      p.yaw = p.tyaw = nyaw;
      p.pitch = p.tpitch = npitch;
      p.vx = nvx;
      p.vy = nvy;
      p.vz = nvz;
      p.hasState = true;
      p.snapshots = [snap];
    } else {
      p.tx = nx;
      p.ty = ny;
      p.tz = nz;
      p.tyaw = nyaw;
      p.tpitch = npitch;
      p.vx = nvx;
      p.vy = nvy;
      p.vz = nvz;
      p.snapshots.push(snap);
      if (p.snapshots.length > SNAPSHOT_BUFFER_MAX) {
        p.snapshots.splice(0, p.snapshots.length - SNAPSHOT_BUFFER_MAX);
      }
    }

    p.dimension = ndim;
    p.lastStateAt = wallNow;
    p.twalkPhase = nwp;
    p.tswing = nsw;
    p.sneaking = nsn;
    p.sprinting = nsp;
    p.onGround = nog;
    p.gliding = ngl;
    p.flying = nfl;
    p.inWater = niw;
    p.heldId = (msg.h | 0) > 0 ? (msg.h | 0) : 0;
    p.heldGlint = !!msg.hg;

    if (Array.isArray(msg.a)) {
      p.armorIds = [
        (msg.a[0] | 0) > 0 ? (msg.a[0] | 0) : 0,
        (msg.a[1] | 0) > 0 ? (msg.a[1] | 0) : 0,
        (msg.a[2] | 0) > 0 ? (msg.a[2] | 0) : 0,
        (msg.a[3] | 0) > 0 ? (msg.a[3] | 0) : 0
      ];
    }
    p.armorGlintMask = (msg.ag | 0) & 15;

    if (res.isNew) {
      this._emitPeerChange('join', clonePeerSummary(p));
    }
  };

  // ---------------------------------------------------------------------------
  // Outbound State, Block Edit & Chat APIs
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._sendPlayerStateNow = function (player, world) {
    if (!player || !this.isConnected()) return false;

    var skin = normalizeSkin(player.skin || player.playerSkin || this._localSkin);
    this._localSkin = skin;

    var dim = normalizeDimension((world && world.dimension) || player.dimension || this._localDim);
    this._localDim = dim;

    var armorWire = extractArmorWire(player);
    var heldWire = extractHeldWire(player);
    var swing = typeof player.swingProgress === 'number'
      ? clamp(player.swingProgress, 0, 1)
      : (typeof player.swing === 'number' ? clamp(player.swing, 0, 1) : (player.swinging ? 0.5 : 0));

    var vx = round3(finiteOr(player.vx, 0));
    var vy = round3(finiteOr(player.vy, 0));
    var vz = round3(finiteOr(player.vz, 0));
    var stateFields = {
      type: 'state',
      name: this._playerName,
      dim: dim,
      x: round3(player.x),
      y: round3(player.y),
      z: round3(player.z),
      vx: vx,
      vy: vy,
      vz: vz,
      yaw: round4(player.yaw),
      pitch: round4(player.pitch),
      skin: normalizeWireSkinId(skin),
      a: armorWire.ids,
      ag: armorWire.glintMask,
      h: heldWire.id,
      hg: heldWire.glint ? 1 : 0,
      wp: round3(player.walkPhase),
      sw: round3(swing),
      sn: (player.sneaking || player.crouching) ? 1 : 0,
      sp: player.sprinting ? 1 : 0,
      og: player.onGround === false ? 0 : 1,
      gl: (player.gliding || player.elytra) ? 1 : 0,
      fl: player.flying ? 1 : 0,
      iw: (player.inWater || player.swimming) ? 1 : 0,
      seq: ++this._stateSeq,
      ts: nowMs()
    };

    var prevLocal = this._lastLocalState;
    var moved = !prevLocal ||
      Math.abs(stateFields.x - prevLocal.x) > 0.004 ||
      Math.abs(stateFields.y - prevLocal.y) > 0.004 ||
      Math.abs(stateFields.z - prevLocal.z) > 0.004 ||
      Math.abs(stateFields.yaw - prevLocal.yaw) > 0.004 ||
      Math.abs(stateFields.pitch - prevLocal.pitch) > 0.004 ||
      stateFields.sw !== prevLocal.sw ||
      stateFields.sn !== prevLocal.sn ||
      stateFields.sp !== prevLocal.sp ||
      stateFields.h !== prevLocal.h;
    this._lastLocalState = stateFields;
    if (moved) {
      this._lastLocalStateDirty = true;
      this._relayMoving = true;
    }

    if (this._role === 'host' && world && typeof world === 'object') {
      this._lastWorldMeta = {
        dayTime: finiteOr(world.dayTime, 0.14),
        dayCount: finiteOr(world.dayCount, 1),
        weather: typeof world.weather === 'string' ? world.weather : 'clear'
      };
    }

    return this._broadcast(stateFields);
  };

  MultiplayerSession.prototype.tick = function (dt, player, world) {
    if (world) this._lastWorld = world;
    if (player) this._lastPlayer = player;
    if (this._mode === 'none') return;

    var stepDt = clamp(finiteOr(dt, 1 / 60), 0, 0.25);
    var wallNow = nowMs();
    if (this._interpClockMs === 0) {
      this._interpClockMs = wallNow;
    } else {
      var stepped = this._interpClockMs + stepDt * 1000;
      if (wallNow > stepped + 250) {
        this._interpClockMs = wallNow;
      } else {
        this._interpClockMs = Math.max(wallNow, stepped);
      }
    }
    var clockNow = this._interpClockMs;

    // 1. Outbound 20 Hz state sync
    if (player && this.isConnected()) {
      this._syncAccum += stepDt;
      if (this._needsInitialState || this._syncAccum >= SYNC_INTERVAL_SEC) {
        this._needsInitialState = false;
        this._syncAccum = this._syncAccum >= SYNC_INTERVAL_SEC
          ? (this._syncAccum % SYNC_INTERVAL_SEC)
          : 0;
        this._sendPlayerStateNow(player, world);
      }
    }

    // 2. Presence heartbeat & guest join retry while awaiting welcome (ALL modes!)
    if (this.isConnected()) {
      this._hbAccum += stepDt;
      if (this._hbAccum >= HEARTBEAT_INTERVAL_SEC) {
        this._hbAccum -= HEARTBEAT_INTERVAL_SEC;
        this._broadcast({
          type: 'ping',
          role: this._role,
          hostId: this._hostId,
          name: this._playerName,
          skin: normalizeWireSkinId(this._localSkin),
          dim: this._localDim,
          joinedAt: this._joinedAt
        });
      }

      if (this._role === 'guest' && !this._welcomed) {
        this._joinRetryAccum += stepDt;
        if (this._joinRetryAccum >= JOIN_RETRY_INTERVAL_SEC) {
          this._joinRetryAccum = 0;
          this._broadcast({
            type: 'join',
            name: this._playerName,
            skin: normalizeWireSkinId(this._localSkin),
            joinedAt: this._joinedAt
          });
        }
      }
    }

    // 3. Smooth 60 fps snapshot interpolation, velocity dead-reckoning & timeout eviction
    var alpha = 1 - Math.exp(-INTERP_RATE * stepDt);
    var snapBlend = 1 - Math.exp(-28.0 * stepDt);
    var timeoutSec = (this._mode === 'online' && (this._relayActive || this._relayPeers.size > 0))
      ? RELAY_PEER_TIMEOUT_SEC
      : PEER_TIMEOUT_SEC;
    var expired = [];

    this._peers.forEach(function (p) {
      p.ageSec += stepDt;
      if (p.ageSec > timeoutSec) {
        expired.push(p.peerId);
        return;
      }

      if (!p.hasState) return;

      var prevX = p.x;
      var prevZ = p.z;
      var snaps = p.snapshots;

      if (snaps && snaps.length > 0) {
        var renderTime = clockNow - p.interpDelayMs;
        var targetX = p.tx;
        var targetY = p.ty;
        var targetZ = p.tz;
        var targetYaw = p.tyaw;
        var targetPitch = p.tpitch;
        var targetSwing = p.tswing;
        var targetWalkPhase = p.twalkPhase;

        // Prune snapshots far behind renderTime (keep at least 1 anchor before renderTime)
        while (snaps.length > 2 && snaps[1].t <= renderTime) {
          snaps.shift();
        }

        var first = snaps[0];
        var last = snaps[snaps.length - 1];

        if (snaps.length >= 2 && renderTime >= first.t && renderTime <= last.t) {
          // Find bracketing pair [s0, s1] around renderTime
          var s0 = first;
          var s1 = snaps[1];
          for (var k = 0; k < snaps.length - 1; k++) {
            if (snaps[k].t <= renderTime && renderTime <= snaps[k + 1].t) {
              s0 = snaps[k];
              s1 = snaps[k + 1];
              break;
            }
          }
          var spanMs = Math.max(1, s1.t - s0.t);
          var spanSec = spanMs / 1000;
          var u = clamp((renderTime - s0.t) / spanMs, 0, 1);

          targetX = hermiteInterp(s0.x, s0.vx, s1.x, s1.vx, spanSec, u);
          targetY = hermiteInterp(s0.y, s0.vy, s1.y, s1.vy, spanSec, u);
          targetZ = hermiteInterp(s0.z, s0.vz, s1.z, s1.vz, spanSec, u);
          targetYaw = lerpAngle(s0.yaw, s1.yaw, u);
          targetPitch = s0.pitch + (s1.pitch - s0.pitch) * u;
          targetSwing = s0.sw + (s1.sw - s0.sw) * u;
          targetWalkPhase = s0.wp + (s1.wp - s0.wp) * u;

          p.vx = s0.vx + (s1.vx - s0.vx) * u;
          p.vy = s0.vy + (s1.vy - s0.vy) * u;
          p.vz = s0.vz + (s1.vz - s0.vz) * u;
          var activeS = u < 0.5 ? s0 : s1;
          p.sneaking = activeS.sn;
          p.sprinting = activeS.sp;
          p.onGround = activeS.og;
          p.gliding = activeS.gl;
          p.flying = activeS.fl;
          p.inWater = activeS.iw;

          p.x += (targetX - p.x) * snapBlend;
          p.y += (targetY - p.y) * snapBlend;
          p.z += (targetZ - p.z) * snapBlend;
          p.yaw = lerpAngle(p.yaw, targetYaw, snapBlend);
          p.pitch += (targetPitch - p.pitch) * snapBlend;
        } else if (renderTime > last.t) {
          // Velocity-aware dead-reckoning strictly clamped to MAX_EXTRAPOLATION_MS (~150ms)
          var extrapMs = Math.min(renderTime - last.t, MAX_EXTRAPOLATION_MS);
          var extrapSec = extrapMs / 1000;
          var damp = 1 - 0.35 * (extrapMs / MAX_EXTRAPOLATION_MS);

          targetX = last.x + last.vx * extrapSec * damp;
          targetY = last.y + last.vy * extrapSec * damp;
          targetZ = last.z + last.vz * extrapSec * damp;
          targetYaw = last.yaw;
          targetPitch = last.pitch;
          targetSwing = last.sw;
          targetWalkPhase = last.wp;

          p.sneaking = last.sn;
          p.sprinting = last.sp;
          p.onGround = last.og;
          p.gliding = last.gl;
          p.flying = last.fl;
          p.inWater = last.iw;

          p.x += (targetX - p.x) * alpha;
          p.y += (targetY - p.y) * alpha;
          p.z += (targetZ - p.z) * alpha;
          p.yaw = lerpAngle(p.yaw, targetYaw, alpha);
          p.pitch += (targetPitch - p.pitch) * alpha;
        } else {
          // Buffer warmup (renderTime < first.t): ease smoothly toward first snapshot
          targetX = first.x;
          targetY = first.y;
          targetZ = first.z;
          targetYaw = first.yaw;
          targetPitch = first.pitch;
          targetSwing = first.sw;
          targetWalkPhase = first.wp;

          p.x += (targetX - p.x) * alpha;
          p.y += (targetY - p.y) * alpha;
          p.z += (targetZ - p.z) * alpha;
          p.yaw = lerpAngle(p.yaw, targetYaw, alpha);
          p.pitch += (targetPitch - p.pitch) * alpha;
        }

        if (targetSwing > 0.001) {
          p.swing += (targetSwing - p.swing) * clamp(alpha * 1.5, 0, 1);
        } else {
          p.swing *= Math.max(0, 1 - stepDt * 12);
          if (p.swing < 0.005) p.swing = 0;
        }

        var moveDist = Math.hypot(p.x - prevX, p.z - prevZ);
        var renderedSpeed = stepDt > 1e-5 ? moveDist / stepDt : 0;
        var velSpeed = Math.hypot(p.vx, p.vz);
        var blendedSpeed = renderedSpeed > 0.05 ? renderedSpeed : velSpeed * 0.5;
        var targetAmp = clamp(blendedSpeed / 4.3, 0, 1);
        p.walkAmp += (targetAmp - p.walkAmp) * alpha;
        if (renderedSpeed > 0.05) {
          p.walkPhase += moveDist * 2.2;
        } else if (Math.abs(targetWalkPhase - p.walkPhase) > 0.001) {
          p.walkPhase += (targetWalkPhase - p.walkPhase) * alpha;
        }
      } else {
        p.x += (p.tx - p.x) * alpha;
        p.y += (p.ty - p.y) * alpha;
        p.z += (p.tz - p.z) * alpha;
        p.yaw = lerpAngle(p.yaw, p.tyaw, alpha);
        p.pitch += (p.tpitch - p.pitch) * alpha;

        var fallbackDist = Math.hypot(p.x - prevX, p.z - prevZ);
        var fallbackSpeed = stepDt > 1e-5 ? fallbackDist / stepDt : 0;
        var fallbackAmp = clamp(fallbackSpeed / 4.3, 0, 1);
        p.walkAmp += (fallbackAmp - p.walkAmp) * alpha;
        if (fallbackSpeed > 0.05) {
          p.walkPhase += fallbackDist * 2.2;
        } else if (Math.abs(p.twalkPhase - p.walkPhase) > 0.001) {
          p.walkPhase += (p.twalkPhase - p.walkPhase) * alpha;
        }

        if (p.tswing > 0.001) {
          p.swing += (p.tswing - p.swing) * clamp(alpha * 1.5, 0, 1);
        } else {
          p.swing *= Math.max(0, 1 - stepDt * 12);
          if (p.swing < 0.005) p.swing = 0;
        }
      }
    });

    for (var i = 0; i < expired.length; i++) {
      this._removePeer(expired[i], null);
    }

    // 4. Prune stale incomplete WebRTC chunk buffers (>10s old)
    if (this._chunkBuffers.size > 0) {
      var cutoff = nowMs() - 10000;
      var staleIds = [];
      this._chunkBuffers.forEach(function (entry, cid) {
        if (entry.createdAt < cutoff) staleIds.push(cid);
      });
      for (var c = 0; c < staleIds.length; c++) {
        this._chunkBuffers.delete(staleIds[c]);
      }
    }
  };

  MultiplayerSession.prototype.sendBlockEdit = function (dim, x, y, z, id, meta) {
    var d = dim;
    var bx = x;
    var by = y;
    var bz = z;
    var bid = id;
    var bmeta = meta;

    // Defensive fallback if caller omits dimension: sendBlockEdit(x, y, z, id, meta)
    if (typeof dim === 'number') {
      bmeta = id;
      bid = z;
      bz = y;
      by = x;
      bx = dim;
      d = this._localDim;
    }

    var normDim = normalizeDimension(d);
    var ix = bx | 0;
    var iy = by | 0;
    var iz = bz | 0;
    var iid = (bid | 0) & 0xff;
    var imeta = (bmeta | 0) & 0xff;
    var seq = ++this._localBlockSeq;
    var editId = this._peerId + ':' + seq;

    var fields = {
      type: 'block',
      name: this._playerName,
      dim: normDim,
      x: ix,
      y: iy,
      z: iz,
      id: iid,
      meta: imeta,
      seq: seq,
      editId: editId,
      ts: nowMs()
    };

    if (this._role === 'host' && this._mode === 'online' && this._onlineRoom) {
      this._pendingHostDiffs.push({ dim: normDim, x: ix, y: iy, z: iz, id: iid, meta: imeta });
      if (this._pendingHostDiffs.length > 256) {
        this._pendingHostDiffs = this._pendingHostDiffs.slice(-256);
      }
    }

    if (!this.isConnected()) {
      // Queue optimistic local block edits while online handshake/failover completes
      if (this._mode === 'online' && this._onlineRoom) {
        this._pendingBlockEdits.push(fields);
        if (this._pendingBlockEdits.length > 128) {
          this._pendingBlockEdits = this._pendingBlockEdits.slice(-128);
        }
        return true;
      }
      return false;
    }

    return this._broadcast(fields);
  };

  MultiplayerSession.prototype.sendChat = function (text) {
    if (!this.isConnected()) return false;
    var fRes = this.filterChat(text);
    if (fRes.blocked) return false;
    var cleaned = String(fRes.text || '').trim().slice(0, MAX_CHAT_LEN);
    if (!cleaned) return false;
    return this._broadcast({
      type: 'chat',
      name: this._playerName,
      text: cleaned,
      filtered: Boolean(fRes.filtered),
      ts: nowMs()
    });
  };

  MultiplayerSession.prototype.sendDirectMessage = function (targetPeerIdOrName, text) {
    if (!this.isConnected()) {
      return { ok: false, delivered: false, reason: 'not_connected' };
    }
    var peer = this.findPeerByName(targetPeerIdOrName);
    if (!peer) {
      return { ok: false, delivered: false, reason: 'peer_not_in_room' };
    }
    var fRes = this.filterChat(text);
    if (fRes.blocked) {
      return { ok: false, delivered: false, blocked: true, reason: fRes.reason || 'blocked' };
    }
    var cleaned = String(fRes.text || '').trim().slice(0, 280);
    if (!cleaned) {
      return { ok: false, delivered: false, reason: 'empty' };
    }
    var ts = nowMs();
    var dmId = 'p2p_' + this._peerId + '_' + ts + '_' + Math.floor(Math.random() * 10000);
    var fields = {
      type: 'dm',
      id: dmId,
      name: this._playerName,
      toName: peer.name,
      text: cleaned,
      filtered: Boolean(fRes.filtered),
      ts: ts
    };

    var sent = this._sendToPeer(peer.peerId, fields);
    // In star-topology WebRTC rooms where guest has no direct link to another guest, route privately through host
    if (!sent && this._role === 'guest' && this._hostId && (this._mode === 'webrtc' || this._mode === 'online')) {
      var pkt = this._wrapPacket(fields);
      pkt.to = peer.peerId;
      var self = this;
      this._rtcLinks.forEach(function (link) {
        if (!sent && link.remotePeerId === self._hostId && link.open && link.dc && link.dc.readyState === 'open') {
          sent = self._sendOverDataChannel(link.dc, pkt);
        }
      });
    }

    return {
      ok: Boolean(sent),
      delivered: Boolean(sent),
      transport: 'p2p',
      id: dmId,
      peerId: peer.peerId,
      targetName: peer.name,
      text: cleaned,
      filtered: Boolean(fRes.filtered),
      ts: ts
    };
  };

  MultiplayerSession.prototype.broadcastCosmetics = function (skinDataUrlOrId, cosmeticsObj) {
    if (skinDataUrlOrId !== undefined && skinDataUrlOrId !== null && String(skinDataUrlOrId).trim() !== '') {
      this._localCosmeticsSkin = normalizeSkin(skinDataUrlOrId);
      if (!/^data:/i.test(this._localCosmeticsSkin)) {
        this._localSkin = this._localCosmeticsSkin;
      }
    }
    if (cosmeticsObj !== undefined) {
      this._localCosmetics = clonePlainObject(cosmeticsObj);
    } else if (this._localCosmetics === null) {
      this._localCosmetics = {};
    }

    if (!this.isConnected()) return false;
    return this._broadcast({
      type: 'cosmetics',
      name: this._playerName,
      skin: this._localCosmeticsSkin !== null ? this._localCosmeticsSkin : this._localSkin,
      cosmetics: clonePlainObject(this._localCosmetics)
    });
  };

  MultiplayerSession.prototype.broadcastEmote = function (emoteId) {
    if (!this.isConnected()) return false;
    var cleaned = String(emoteId == null ? '' : emoteId).trim().slice(0, 64);
    if (!cleaned) return false;
    return this._broadcast({
      type: 'emote',
      name: this._playerName,
      emoteId: cleaned,
      ts: nowMs()
    });
  };

  MultiplayerSession.prototype.broadcastMinigame = function (eventType, payload) {
    if (!this.isConnected()) return false;
    var cleaned = String(eventType == null ? '' : eventType).trim().slice(0, 64);
    if (!cleaned) return false;
    return this._broadcast({
      type: 'minigame',
      name: this._playerName,
      eventType: cleaned,
      payload: payload !== undefined ? payload : null,
      ts: nowMs()
    });
  };

  MultiplayerSession.prototype.getRemotePlayers = function (dimension) {
    var filterDim = (dimension !== undefined && dimension !== null && dimension !== '')
      ? normalizeDimension(dimension)
      : null;
    var out = [];

    this._peers.forEach(function (p) {
      if (filterDim && p.dimension !== filterDim) return;
      var armorSlots = buildArmorSlots(p.armorIds, p.armorGlintMask);
      var heldObj = p.heldId > 0
        ? (p.heldGlint ? { id: p.heldId, count: 1, enchants: { sharpness: 1 } } : { id: p.heldId, count: 1 })
        : null;

      out.push({
        peerId: p.peerId,
        name: p.name,
        skin: p.skin,
        cosmetics: clonePlainObject(p.cosmetics),
        dimension: p.dimension,
        x: p.x,
        y: p.y,
        z: p.z,
        vx: p.vx,
        vy: p.vy,
        vz: p.vz,
        yaw: p.yaw,
        pitch: p.pitch,
        walkPhase: p.walkPhase,
        walkAmp: p.walkAmp,
        swing: p.swing,
        swingProgress: p.swing,
        swinging: p.swing > 0.001,
        sneaking: p.sneaking,
        sprinting: p.sprinting,
        onGround: p.onGround,
        elytra: p.gliding,
        gliding: p.gliding,
        flying: p.flying,
        inWater: p.inWater,
        heldId: p.heldId,
        heldItem: heldObj,
        armor: armorSlots,
        inventory: {
          armor: armorSlots,
          getSelected: function () { return heldObj; }
        }
      });
    });

    return out;
  };

  // ---------------------------------------------------------------------------
  // Public Facade
  // ---------------------------------------------------------------------------

  function createFacade(session) {
    return {
      CHANNEL_NAME: CHANNEL_NAME,
      DATA_CHANNEL_NAME: DATA_CHANNEL_NAME,
      STATE_CHANNEL_NAME: STATE_CHANNEL_NAME,
      TOKEN_PREFIX: TOKEN_PREFIX,
      hostLocal: function (roomName, playerName, worldStateProvider) {
        return session.hostLocal(roomName, playerName, worldStateProvider);
      },
      joinLocal: function (roomName, playerName) {
        return session.joinLocal(roomName, playerName);
      },
      createWebRTCOffer: function (playerName, worldStateProvider) {
        return session.createWebRTCOffer(playerName, worldStateProvider);
      },
      acceptWebRTCOffer: function (offerCode, playerName) {
        return session.acceptWebRTCOffer(offerCode, playerName);
      },
      completeWebRTCAnswer: function (answerCode) {
        return session.completeWebRTCAnswer(answerCode);
      },
      hostOnlineRoom: function (options, worldStateProvider) {
        return session.hostOnlineRoom(options, worldStateProvider);
      },
      joinOnlineRoom: function (code, options) {
        return session.joinOnlineRoom(code, options);
      },
      leaveRoom: function () {
        return session.leaveRoom();
      },
      listPublicRooms: function (options) {
        return session.listPublicRooms(options);
      },
      quickMatch: function (options) {
        return session.quickMatch(options);
      },
      setLocalAudioStream: function (mediaStream) {
        return session.setLocalAudioStream(mediaStream);
      },
      onRemoteAudioStream: function (cb) {
        return session.onRemoteAudioStream(cb);
      },
      getPeerList: function () {
        return session.getPeerList();
      },
      broadcastCosmetics: function (skinDataUrlOrId, cosmeticsObj) {
        return session.broadcastCosmetics(skinDataUrlOrId, cosmeticsObj);
      },
      onCosmetics: function (cb) {
        return session.onCosmetics(cb);
      },
      broadcastEmote: function (emoteId) {
        return session.broadcastEmote(emoteId);
      },
      onEmote: function (cb) {
        return session.onEmote(cb);
      },
      broadcastMinigame: function (eventType, payload) {
        return session.broadcastMinigame(eventType, payload);
      },
      onMinigame: function (cb) {
        return session.onMinigame(cb);
      },
      disconnect: function () {
        return session.disconnect();
      },
      isConnected: function () {
        return session.isConnected();
      },
      getStatus: function () {
        return session.getStatus();
      },
      tick: function (dt, player, world) {
        return session.tick(dt, player, world);
      },
      sendBlockEdit: function (dim, x, y, z, id, meta) {
        return session.sendBlockEdit(dim, x, y, z, id, meta);
      },
      sendChat: function (text) {
        return session.sendChat(text);
      },
      sendDirectMessage: function (targetPeerIdOrName, text) {
        return session.sendDirectMessage(targetPeerIdOrName, text);
      },
      filterChat: function (text) {
        return session.filterChat(text);
      },
      findPeerByName: function (nameOrPeerId) {
        return session.findPeerByName(nameOrPeerId);
      },
      getRemotePlayers: function (dimension) {
        return session.getRemotePlayers(dimension);
      },
      onBlockEdit: function (cb) {
        return session.onBlockEdit(cb);
      },
      onChat: function (cb) {
        return session.onChat(cb);
      },
      onDirectMessage: function (cb) {
        return session.onDirectMessage(cb);
      },
      onPeerChange: function (cb) {
        return session.onPeerChange(cb);
      },
      onWelcome: function (cb) {
        return session.onWelcome(cb);
      }
    };
  }

  var defaultFacade = createFacade(new MultiplayerSession());
  defaultFacade.createSession = function () {
    return createFacade(new MultiplayerSession());
  };

  MC.Multiplayer = defaultFacade;
  if (typeof window !== 'undefined' && window) {
    window.MC = window.MC || MC;
    window.MC.Multiplayer = defaultFacade;
  }
  if (typeof globalThis !== 'undefined' && globalThis) {
    globalThis.MC = globalThis.MC || MC;
    globalThis.MC.Multiplayer = defaultFacade;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
