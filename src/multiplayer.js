(function (root) {
  'use strict';

  var MC = root.MC = root.MC || {};

  var CHANNEL_NAME = 'openvoxel_mp_v1';
  var DATA_CHANNEL_NAME = 'openvoxel';
  var PROTOCOL_VERSION = 1;
  var TOKEN_PREFIX = 'OV2:';
  var DEFAULT_API_BASE = '/api/rooms';

  var SYNC_INTERVAL_SEC = 1 / 20; // 20 Hz outbound player state sync
  var HEARTBEAT_INTERVAL_SEC = 2.0;
  var JOIN_RETRY_INTERVAL_SEC = 1.5;
  var PEER_TIMEOUT_SEC = 8.0;
  var RELAY_PEER_TIMEOUT_SEC = 20.0;
  var INTERP_RATE = 15.0; // Frame-rate independent exponential smoothing
  var TELEPORT_SNAP_DIST_SQ = 100.0; // Snap instead of lerping across >10-block warps
  var ICE_GATHER_TIMEOUT_MS = 2500;
  var RTC_CHUNK_LIMIT = 14000;
  var MAX_CHAT_LEN = 256;
  var MAX_NAME_LEN = 24;
  var MAX_ROOM_LEN = 40;

  // Spacefast Free-plan friendly polling & relay constants
  var ONLINE_HOST_POLL_ACTIVE_MS = 2500;
  var ONLINE_HOST_POLL_IDLE_MS = 5000;
  var ONLINE_HOST_IDLE_THRESHOLD = 3;
  var ONLINE_GUEST_HANDSHAKE_POLL_MS = 1000;
  var ONLINE_HEARTBEAT_MS = 30000;
  var ONLINE_RELAY_INTERVAL_MS = 400;
  var ONLINE_WEBRTC_TIMEOUT_MS = 8000;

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

    var seed = raw.seed !== undefined
      ? raw.seed
      : (fallbackWorld && fallbackWorld.seed !== undefined ? fallbackWorld.seed : 0);

    var dimension = normalizeDimension(
      raw.dimension || (fallbackWorld && fallbackWorld.dimension) || 'overworld'
    );

    return {
      seed: seed,
      dimension: dimension,
      worldMods: mods || null,
      dayTime: finiteOr(raw.dayTime, 0.14),
      dayCount: finiteOr(raw.dayCount, 1),
      weather: typeof raw.weather === 'string' ? raw.weather : 'clear'
    };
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
      gliding: false,

      heldId: 0,
      heldGlint: false,
      armorIds: [0, 0, 0, 0],
      armorGlintMask: 0,
      cosmetics: {},
      connState: 'connected',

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
    this._relayActive = false;
    this._relayOutbox = [];
    this._relayFlushInFlight = false;
    this._relayCursor = 0;
    this._relayPeers = new Set();
    this._onlineTimings = {
      hostPollActiveMs: ONLINE_HOST_POLL_ACTIVE_MS,
      hostPollIdleMs: ONLINE_HOST_POLL_IDLE_MS,
      guestHandshakePollMs: ONLINE_GUEST_HANDSHAKE_POLL_MS,
      heartbeatMs: ONLINE_HEARTBEAT_MS,
      relayIntervalMs: ONLINE_RELAY_INTERVAL_MS,
      webrtcTimeoutMs: ONLINE_WEBRTC_TIMEOUT_MS
    };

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
    this._bindUnloadHook();
  }

  MultiplayerSession.prototype._bindUnloadHook = function () {
    if (typeof window === 'undefined' || !window || typeof window.addEventListener !== 'function') {
      return;
    }
    var self = this;
    this._unloadBound = function () {
      try {
        if (self._mode !== 'none') {
          self._sendLeaveBestEffort();
        }
      } catch (_) {}
    };
    window.addEventListener('pagehide', this._unloadBound);
    window.addEventListener('beforeunload', this._unloadBound);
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
      isPublic: roomMeta ? !!roomMeta.isPublic : false,
      maxPlayers: roomMeta ? roomMeta.maxPlayers : 8,
      relayActive: this._relayActive,
      polling: this._pollActive,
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

  MultiplayerSession.prototype._attachDataChannel = function (link, dc) {
    var self = this;
    link.dc = dc;

    dc.onopen = function () {
      if (!self._rtcLinks.has(link.key)) return;
      link.open = true;
      self._transport = 'webrtc';
      self._connState = 'connected';
      self._needsInitialState = true;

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
            self._stopRelayFlushTimer();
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

  MultiplayerSession.prototype._bindRtcLifecycle = function (link) {
    var self = this;
    var pc = link.pc;
    pc.onconnectionstatechange = function () {
      var st = pc.connectionState;
      if (st === 'failed' || st === 'closed' || st === 'disconnected') {
        self._handleRtcLinkClosed(link);
      }
    };
    pc.oniceconnectionstatechange = function () {
      var st = pc.iceConnectionState;
      if (st === 'failed' || st === 'closed') {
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
    this._rtcLinks.delete(link.key);
    if (this._pendingOfferLink === link) {
      this._pendingOfferLink = null;
    }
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
      // Guest lost WebRTC link while still in online room -> seamlessly fall back to HTTP relay
      this._activateRelayFallback();
      return;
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

    var dc = pc.createDataChannel(DATA_CHANNEL_NAME, { ordered: true });
    this._attachDataChannel(link, dc);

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
        self._attachDataChannel(link, ev.channel);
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
    opts.headers = headers;
    return Promise.resolve()
      .then(function () { return fetchFn(url, opts); })
      .then(function (resp) {
        return resp.text().then(function (text) {
          var data = null;
          if (text && text.trim()) {
            try { data = JSON.parse(text); } catch (_) { data = null; }
          }
          return {
            ok: Boolean(resp.ok),
            status: resp.status,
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

    var dc = link.pc.createDataChannel(DATA_CHANNEL_NAME, { ordered: true });
    this._attachDataChannel(link, dc);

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
            self._attachDataChannel(link, ev.channel);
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

  MultiplayerSession.prototype._stopRelayFlushTimer = function () {
    if (this._onlineRelayTimer !== null) {
      clearInterval(this._onlineRelayTimer);
      this._activeTimers.delete(this._onlineRelayTimer);
      this._onlineRelayTimer = null;
    }
  };

  MultiplayerSession.prototype._stopRelayFallback = function () {
    this._relayActive = false;
    this._relayOutbox = [];
    this._stopRelayFlushTimer();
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
    this._startRelayFlushTimer();

    if (!this._pollActive) {
      this._startOnlinePoll(this._onlineTimings.relayIntervalMs);
    }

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
      this._emitPeerChange('connected', null);
    }
  };

  MultiplayerSession.prototype._enqueueRelayPacket = function (pkt, toPeerId) {
    if (this._mode !== 'online' || !this._onlineRoom) return false;
    var target = toPeerId || pkt.to || '';
    // Coalesce consecutive outbound player 'state' snapshots so at most one state packet per ~400ms batch
    if (pkt.type === 'state') {
      for (var i = this._relayOutbox.length - 1; i >= 0; i--) {
        if (this._relayOutbox[i].type === 'state' && this._relayOutbox[i].toPeerId === target) {
          this._relayOutbox[i].payload = pkt;
          return true;
        }
      }
    }
    this._relayOutbox.push({
      type: pkt.type || 'event',
      toPeerId: target,
      payload: pkt
    });
    if (this._relayOutbox.length > 60) {
      this._relayOutbox = this._relayOutbox.slice(-60);
    }
    return true;
  };

  MultiplayerSession.prototype._flushRelayOutbox = function () {
    if (this._relayFlushInFlight) return Promise.resolve();
    if (this._mode !== 'online' || !this._onlineRoom) return Promise.resolve();
    if (this._relayOutbox.length === 0) return Promise.resolve();

    var self = this;
    var token = this._onlineSessionToken;
    var batch = this._relayOutbox.splice(0, 40);
    this._relayFlushInFlight = true;

    return this._postRoomAction(this._onlineRoom.code, {
      action: 'relay',
      fromPeerId: this._peerId,
      events: batch
    }).then(function (res) {
      if (self._onlineSessionToken !== token) return;
      if (res && res.data && res.data.latestEventId && res.data.latestEventId > self._relayCursor) {
        // Keep cursor advancing only on received events to avoid skipping peer events
      }
    }).catch(function () {
      // Drop silently on transient error; next state/event will recover
    }).then(function () {
      self._relayFlushInFlight = false;
    });
  };

  MultiplayerSession.prototype._startRelayFlushTimer = function () {
    if (this._onlineRelayTimer !== null) return;
    var self = this;
    var interval = Math.max(100, finiteOr(this._onlineTimings.relayIntervalMs, ONLINE_RELAY_INTERVAL_MS));
    this._onlineRelayTimer = unrefTimer(setInterval(function () {
      self._flushRelayOutbox();
    }, interval));
    this._activeTimers.add(this._onlineRelayTimer);
  };

  MultiplayerSession.prototype._computeNextPollDelay = function () {
    if (this._relayActive || this._relayPeers.size > 0) {
      return Math.max(100, finiteOr(this._onlineTimings.relayIntervalMs, ONLINE_RELAY_INTERVAL_MS));
    }
    if (this._role === 'host') {
      if (this._onlineIdlePolls >= ONLINE_HOST_IDLE_THRESHOLD) {
        return Math.max(50, finiteOr(this._onlineTimings.hostPollIdleMs, ONLINE_HOST_POLL_IDLE_MS));
      }
      return Math.max(50, finiteOr(this._onlineTimings.hostPollActiveMs, ONLINE_HOST_POLL_ACTIVE_MS));
    }
    return Math.max(50, finiteOr(this._onlineTimings.guestHandshakePollMs, ONLINE_GUEST_HANDSHAKE_POLL_MS));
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
        if (res && res.status === 404) {
          self.disconnect();
        }
        return;
      }

      var data = res.data;
      if (typeof data.latestEventId === 'number' && data.latestEventId > self._relayCursor) {
        self._relayCursor = data.latestEventId;
      }

      var signals = Array.isArray(data.signals) ? data.signals : [];
      var relayEvents = Array.isArray(data.relayEvents) ? data.relayEvents : [];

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
        for (var j = 0; j < relayEvents.length; j++) {
          var ev = relayEvents[j];
          if (!ev || ev.fromPeerId === self._peerId) continue;
          if (self._role === 'host') {
            var rtcLink = self._findRtcLinkByPeerId(ev.fromPeerId);
            if (!rtcLink || !rtcLink.open) {
              self._relayPeers.add(ev.fromPeerId);
              self._relayActive = true;
              self._startRelayFlushTimer();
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
          // Always bind sender identity to server-verified ev.fromPeerId
          pkt.from = ev.fromPeerId;
          self._handlePacket(pkt, null);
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
    var payload = {
      action: 'heartbeat',
      peerId: this._peerId,
      name: this._playerName,
      skin: normalizeWireSkinId(this._localSkin),
      dimension: this._localDim
    };
    if (this._role === 'host') {
      payload.playerCount = 1 + this._peers.size;
      payload.worldMode = this._onlineRoom.worldMode;
      payload.gameMode = this._onlineRoom.gameMode;
    }
    return this._postRoomAction(this._onlineRoom.code, payload).catch(function () { return null; });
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
    this._onlineTimings = {
      hostPollActiveMs: finiteOr(opts.pollActiveMs, ONLINE_HOST_POLL_ACTIVE_MS),
      hostPollIdleMs: finiteOr(opts.pollIdleMs, ONLINE_HOST_POLL_IDLE_MS),
      guestHandshakePollMs: finiteOr(opts.handshakePollMs, ONLINE_GUEST_HANDSHAKE_POLL_MS),
      heartbeatMs: finiteOr(opts.heartbeatMs, ONLINE_HEARTBEAT_MS),
      relayIntervalMs: finiteOr(opts.relayIntervalMs, ONLINE_RELAY_INTERVAL_MS),
      webrtcTimeoutMs: finiteOr(opts.webrtcTimeoutMs, ONLINE_WEBRTC_TIMEOUT_MS)
    };

    var ws = resolveWorldState(provider, this._lastWorld);
    var hostName = normalizePlayerName(opts.name || opts.hostName || this._playerName || 'Host');
    var seed = opts.seed !== undefined && opts.seed !== null ? String(opts.seed) : String(ws.seed || '1337');
    var gameMode = normalizeGameMode(opts.gameMode || opts.worldMode || 'survival');
    var worldMode = normalizeWorldMode(opts.worldMode, gameMode);
    var dimension = normalizeDimension(opts.dimension || ws.dimension || 'overworld');
    var worldName = String(opts.worldName || (hostName + "'s World")).trim().slice(0, 96) || (hostName + "'s World");
    var isPublic = Boolean(opts.isPublic || opts.public);
    var maxPlayers = (typeof opts.maxPlayers === 'number' && isFinite(opts.maxPlayers) && opts.maxPlayers >= 2)
      ? Math.min(32, Math.floor(opts.maxPlayers))
      : 8;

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
        isPublic: isPublic,
        maxPlayers: maxPlayers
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
        isPublic: Boolean(data.isPublic),
        playerCount: data.playerCount || 1,
        maxPlayers: data.maxPlayers || maxPlayers
      };

      self._startOnlinePoll(self._onlineTimings.hostPollActiveMs);
      self._startOnlineHeartbeat();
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

  MultiplayerSession.prototype.joinOnlineRoom = function (code, options) {
    var cleanCode = normalizeRoomCode(code);
    if (!cleanCode) {
      return Promise.resolve({ ok: false, error: 'Invalid room code' });
    }

    var opts = typeof options === 'string'
      ? { name: options }
      : ((options && typeof options === 'object') ? options : {});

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
    this._onlineTimings = {
      hostPollActiveMs: finiteOr(opts.pollActiveMs, ONLINE_HOST_POLL_ACTIVE_MS),
      hostPollIdleMs: finiteOr(opts.pollIdleMs, ONLINE_HOST_POLL_IDLE_MS),
      guestHandshakePollMs: finiteOr(opts.handshakePollMs, ONLINE_GUEST_HANDSHAKE_POLL_MS),
      heartbeatMs: finiteOr(opts.heartbeatMs, ONLINE_HEARTBEAT_MS),
      relayIntervalMs: finiteOr(opts.relayIntervalMs, ONLINE_RELAY_INTERVAL_MS),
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
        maxPlayers: data.maxPlayers || 8
      };

      if (Array.isArray(data.players)) {
        for (var i = 0; i < data.players.length; i++) {
          var p = data.players[i];
          if (!p || !p.peerId || p.peerId === self._peerId) continue;
          var pe = self._ensurePeer(p.peerId, p.name, p.skin, p.role, p.joinedAt);
          if (p.dimension) pe.peer.dimension = normalizeDimension(p.dimension);
        }
      }

      self._startOnlineHeartbeat();

      if (!getRTCPeerConnectionCtor()) {
        // Immediate HTTP relay fallback when WebRTC is unavailable
        self._activateRelayFallback();
      } else {
        // Poll for host's SDP offer / ICE candidates; will STOP immediately when DC opens
        self._startOnlinePoll(0);
        self._clearWebRtcFallbackTimer();
        var fallbackMs = Math.max(50, finiteOr(self._onlineTimings.webrtcTimeoutMs, ONLINE_WEBRTC_TIMEOUT_MS));
        self._onlineWebRtcFallbackTimer = unrefTimer(setTimeout(function () {
          self._onlineWebRtcFallbackTimer = null;
          if (self._onlineSessionToken !== token || self._mode !== 'online') return;
          if (!self._hasOpenRtcLink()) {
            self._activateRelayFallback();
          }
        }, fallbackMs));
        self._activeTimers.add(self._onlineWebRtcFallbackTimer);
      }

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
        players: Array.isArray(data.players) ? data.players : []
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
    this._stopRelayFallback();
    this._clearWebRtcFallbackTimer();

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
    this._peers.clear();
    this._peerRates.clear();
    this._roomToken = null;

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
        if (link.open && link.dc && link.dc.readyState === 'open') {
          if (self._sendOverDataChannel(link.dc, pkt)) {
            sentAny = true;
          }
        }
      });
      if (this._mode === 'online' && this._onlineRoom) {
        if (this._role === 'guest' && this._relayActive && !sentAny) {
          sentAny = this._enqueueRelayPacket(pkt, '') || sentAny;
        } else if (this._role === 'host' && this._relayPeers.size > 0) {
          sentAny = this._enqueueRelayPacket(pkt, '') || sentAny;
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
      if (directLink && directLink.open && directLink.dc && directLink.dc.readyState === 'open') {
        return this._sendOverDataChannel(directLink.dc, pkt);
      }
      var sent = false;
      var self = this;
      this._rtcLinks.forEach(function (link) {
        if (link.remotePeerId === targetPeerId && link.open && link.dc && link.dc.readyState === 'open') {
          sent = self._sendOverDataChannel(link.dc, pkt) || sent;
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
      if (link.open && link.dc && link.dc.readyState === 'open') {
        self._sendOverDataChannel(link.dc, pkt);
      }
    });
    if (this._mode === 'online' && this._relayPeers.size > 0 && sourceLink) {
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
        this._sendToPeer(from, {
          type: 'welcome',
          hostId: this._peerId,
          hostName: this._playerName,
          seed: ws.seed,
          worldMode: this._onlineRoom ? this._onlineRoom.worldMode : 'survival',
          gameMode: this._onlineRoom ? this._onlineRoom.gameMode : 'survival',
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
      this._hostId = this._hostId || msg.hostId || from;
      this._welcomed = true;
      this._connState = 'connected';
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
      var bPeer = this._peers.get(from);
      if (bPeer) {
        bPeer.ageSec = 0;
        bPeer.lastSeenAt = nowMs();
      }
      var blockEvt = {
        dim: normalizeDimension(msg.dim),
        dimension: normalizeDimension(msg.dim),
        x: bx,
        y: by,
        z: bz,
        id: (msg.id | 0) & 0xff,
        meta: (msg.meta | 0) & 0xff,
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

  MultiplayerSession.prototype._applyInboundState = function (peerId, msg) {
    var res = this._ensurePeer(peerId, msg.name, msg.skin, null, msg.joinedAt);
    var p = res.peer;
    var now = nowMs();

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

    if (!p.hasState || dimChanged || distSq > TELEPORT_SNAP_DIST_SQ) {
      p.x = p.tx = nx;
      p.y = p.ty = ny;
      p.z = p.tz = nz;
      p.yaw = p.tyaw = nyaw;
      p.pitch = p.tpitch = npitch;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.hasState = true;
    } else {
      var elapsedSec = p.lastStateAt > 0 ? clamp((now - p.lastStateAt) / 1000, 0.01, 0.5) : SYNC_INTERVAL_SEC;
      p.vx = clamp(dx / elapsedSec, -40, 40);
      p.vy = clamp(dy / elapsedSec, -60, 60);
      p.vz = clamp(dz / elapsedSec, -40, 40);
      p.tx = nx;
      p.ty = ny;
      p.tz = nz;
      p.tyaw = nyaw;
      p.tpitch = npitch;
    }

    p.dimension = ndim;
    p.lastStateAt = now;

    if (typeof msg.wp === 'number' && isFinite(msg.wp)) {
      p.twalkPhase = msg.wp;
    }
    if (typeof msg.sw === 'number' && isFinite(msg.sw)) {
      p.tswing = clamp(msg.sw, 0, 1);
    }
    p.sneaking = !!msg.sn;
    p.gliding = !!msg.gl;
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

    return this._broadcast({
      type: 'state',
      name: this._playerName,
      dim: dim,
      x: round3(player.x),
      y: round3(player.y),
      z: round3(player.z),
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
      gl: (player.gliding || player.elytra) ? 1 : 0
    });
  };

  MultiplayerSession.prototype.tick = function (dt, player, world) {
    if (world) this._lastWorld = world;
    if (player) this._lastPlayer = player;
    if (this._mode === 'none') return;

    var stepDt = clamp(finiteOr(dt, 1 / 60), 0, 0.25);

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

    // 2. Presence heartbeat & Mode 1 guest join retry while awaiting welcome
    if (this.isConnected()) {
      this._hbAccum += stepDt;
      if (this._hbAccum >= HEARTBEAT_INTERVAL_SEC) {
        this._hbAccum -= HEARTBEAT_INTERVAL_SEC;
        this._broadcast({
          type: 'ping',
          role: this._role,
          hostId: this._hostId,
          name: this._playerName,
          skin: this._localSkin,
          dim: this._localDim,
          joinedAt: this._joinedAt
        });
      }

      if (this._mode === 'local' && this._role === 'guest' && !this._welcomed) {
        this._joinRetryAccum += stepDt;
        if (this._joinRetryAccum >= JOIN_RETRY_INTERVAL_SEC) {
          this._joinRetryAccum = 0;
          this._broadcast({
            type: 'join',
            name: this._playerName,
            skin: this._localSkin,
            joinedAt: this._joinedAt
          });
        }
      }
    }

    // 3. Smooth 60 fps interpolation & timeout eviction for remote peers
    var alpha = 1 - Math.exp(-INTERP_RATE * stepDt);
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
      p.x += (p.tx - p.x) * alpha;
      p.y += (p.ty - p.y) * alpha;
      p.z += (p.tz - p.z) * alpha;
      p.yaw = lerpAngle(p.yaw, p.tyaw, alpha);
      p.pitch += (p.tpitch - p.pitch) * alpha;

      var moveDist = Math.hypot(p.x - prevX, p.z - prevZ);
      var speed = stepDt > 1e-5 ? moveDist / stepDt : 0;
      var targetAmp = clamp(speed / 4.3, 0, 1);
      p.walkAmp += (targetAmp - p.walkAmp) * alpha;
      if (speed > 0.05) {
        p.walkPhase += moveDist * 2.2;
      } else if (Math.abs(p.twalkPhase - p.walkPhase) > 0.001) {
        p.walkPhase += (p.twalkPhase - p.walkPhase) * alpha;
      }

      if (p.tswing > 0.001) {
        p.swing += (p.tswing - p.swing) * clamp(alpha * 1.5, 0, 1);
      } else {
        p.swing *= Math.max(0, 1 - stepDt * 12);
        if (p.swing < 0.005) p.swing = 0;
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
    if (!this.isConnected()) return false;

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

    return this._broadcast({
      type: 'block',
      name: this._playerName,
      dim: normalizeDimension(d),
      x: bx | 0,
      y: by | 0,
      z: bz | 0,
      id: (bid | 0) & 0xff,
      meta: (bmeta | 0) & 0xff
    });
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
        elytra: p.gliding,
        gliding: p.gliding,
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
