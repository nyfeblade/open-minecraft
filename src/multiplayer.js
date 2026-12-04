(function (MC) {
  'use strict';

  var CHANNEL_NAME = 'openvoxel_mp_v1';
  var DATA_CHANNEL_NAME = 'openvoxel';
  var PROTOCOL_VERSION = 1;
  var TOKEN_PREFIX = 'OV2:';

  var SYNC_INTERVAL_SEC = 1 / 20; // 20 Hz outbound player state sync
  var HEARTBEAT_INTERVAL_SEC = 2.0;
  var JOIN_RETRY_INTERVAL_SEC = 1.5;
  var PEER_TIMEOUT_SEC = 8.0;
  var INTERP_RATE = 15.0; // Frame-rate independent exponential smoothing
  var TELEPORT_SNAP_DIST_SQ = 100.0; // Snap instead of lerping across >10-block warps
  var ICE_GATHER_TIMEOUT_MS = 2500;
  var RTC_CHUNK_LIMIT = 14000;
  var MAX_CHAT_LEN = 256;
  var MAX_NAME_LEN = 24;
  var MAX_ROOM_LEN = 40;

  var VALID_DIMS = { overworld: true, nether: true, end: true };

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

  function normalizeSkin(skin) {
    if (typeof skin !== 'string') return 'steve';
    var s = skin.trim().toLowerCase();
    return s || 'steve';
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
      dimension: peer.dimension,
      role: peer.role
    };
  }

  // ---------------------------------------------------------------------------
  // MultiplayerSession (instantiated once for MC.Multiplayer, or via createSession)
  // ---------------------------------------------------------------------------

  function MultiplayerSession() {
    this._peerId = generatePeerId();
    this._mode = 'none'; // 'none' | 'local' | 'webrtc'
    this._role = 'none'; // 'none' | 'host' | 'guest'
    this._room = null;
    this._playerName = 'Player';
    this._localSkin = 'steve';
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

    // Mode 2: Serverless P2P WebRTC
    this._rtcLinks = new Map(); // linkKey -> { key, pc, dc, remotePeerId, remoteName, open, isPendingOffer }
    this._pendingOfferLink = null;
    this._rtcSeq = 0;
    this._activeTimers = new Set();
    this._chunkBuffers = new Map(); // cid -> { parts: [], received, total, createdAt }
    this._chunkSeq = 0;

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
    this._peerListeners = [];
    this._welcomeListeners = [];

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

  MultiplayerSession.prototype.onPeerChange = function (cb) {
    return this._addListener(this._peerListeners, cb);
  };

  MultiplayerSession.prototype.onWelcome = function (cb) {
    return this._addListener(this._welcomeListeners, cb);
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

  // ---------------------------------------------------------------------------
  // Status & Inspection
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype.isConnected = function () {
    if (this._mode === 'local') {
      return this._channel !== null;
    }
    if (this._mode === 'webrtc') {
      var openFound = false;
      this._rtcLinks.forEach(function (link) {
        if (link.open && link.dc && link.dc.readyState === 'open') {
          openFound = true;
        }
      });
      return openFound;
    }
    return false;
  };

  MultiplayerSession.prototype.getStatus = function () {
    var peers = [];
    this._peers.forEach(function (peer) {
      peers.push(clonePeerSummary(peer));
    });
    return {
      mode: this._mode,
      role: this._role,
      room: this._room,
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
        webRTC: !!getRTCPeerConnectionCtor()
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

  MultiplayerSession.prototype._attachDataChannel = function (link, dc) {
    var self = this;
    link.dc = dc;

    dc.onopen = function () {
      if (!self._rtcLinks.has(link.key)) return;
      link.open = true;
      self._connState = 'connected';
      self._needsInitialState = true;

      if (self._role === 'guest') {
        self._sendOverDataChannel(dc, self._wrapPacket({
          type: 'join',
          name: self._playerName,
          skin: self._localSkin,
          joinedAt: self._joinedAt
        }));
      } else if (link.remotePeerId) {
        self._ensurePeer(link.remotePeerId, link.remoteName, 'steve', 'guest', nowMs());
      }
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
  };

  MultiplayerSession.prototype._handleRtcLinkClosed = function (link) {
    if (!link || !this._rtcLinks.has(link.key)) return;
    this._rtcLinks.delete(link.key);
    if (this._pendingOfferLink === link) {
      this._pendingOfferLink = null;
    }
    try { if (link.dc) { link.dc.onopen = link.dc.onmessage = link.dc.onclose = link.dc.onerror = null; link.dc.close(); } } catch (_) {}
    try { if (link.pc) { link.pc.onconnectionstatechange = link.pc.oniceconnectionstatechange = link.pc.ondatachannel = null; link.pc.close(); } } catch (_) {}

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
      isPendingOffer: true
    };
    this._rtcLinks.set(link.key, link);
    this._pendingOfferLink = link;
    this._bindRtcLifecycle(link);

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
      isPendingOffer: false
    };
    this._rtcLinks.set(link.key, link);
    this._bindRtcLifecycle(link);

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
  // Teardown / Disconnect
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._sendLeaveBestEffort = function () {
    this._broadcast({
      type: 'leave',
      name: this._playerName,
      role: this._role
    });
  };

  MultiplayerSession.prototype.disconnect = function () {
    var wasActive = this._mode !== 'none';
    if (wasActive) {
      try {
        this._sendLeaveBestEffort();
      } catch (_) {}
    }

    this._activeTimers.forEach(function (timer) {
      clearTimeout(timer);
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
          link.pc.ondatachannel = null;
          link.pc.close();
        }
      } catch (_) {}
    });
    this._rtcLinks.clear();
    this._pendingOfferLink = null;
    this._chunkBuffers.clear();
    this._peers.clear();

    this._mode = 'none';
    this._role = 'none';
    this._room = null;
    this._hostId = null;
    this._welcomed = false;
    this._connState = 'disconnected';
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

    var entry = this._chunkBuffers.get(chunk.cid);
    if (!entry) {
      entry = { parts: new Array(tot), received: 0, total: tot, createdAt: nowMs() };
      this._chunkBuffers.set(chunk.cid, entry);
    }
    if (entry.parts[idx] === undefined) {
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
    if (this._mode === 'webrtc') {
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
    if (this._mode === 'webrtc') {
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
      return sent;
    }
    return false;
  };

  MultiplayerSession.prototype._relayWebRTCIfHost = function (pkt, sourceLink) {
    if (this._mode !== 'webrtc' || this._role !== 'host' || this._rtcLinks.size <= 1) {
      return;
    }
    var self = this;
    this._rtcLinks.forEach(function (link) {
      if (link === sourceLink) return;
      if (link.open && link.dc && link.dc.readyState === 'open') {
        self._sendOverDataChannel(link.dc, pkt);
      }
    });
  };

  // ---------------------------------------------------------------------------
  // Peer Registry & Host Migration
  // ---------------------------------------------------------------------------

  MultiplayerSession.prototype._ensurePeer = function (peerId, name, skin, role, joinedAt) {
    var existing = this._peers.get(peerId);
    if (existing) {
      if (name) existing.name = normalizePlayerName(name);
      if (skin) existing.skin = normalizeSkin(skin);
      if (role === 'host' || role === 'guest') existing.role = role;
      if (typeof joinedAt === 'number' && isFinite(joinedAt) && joinedAt > 0) {
        existing.joinedAt = joinedAt;
      }
      existing.ageSec = 0;
      existing.lastSeenAt = nowMs();
      return { peer: existing, isNew: false };
    }
    var created = createPeerRecord(peerId, name, skin, role, joinedAt);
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
    if (msg.to && msg.to !== this._peerId) return;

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
          dimension: ws.dimension,
          worldMods: ws.worldMods,
          dayTime: ws.dayTime,
          dayCount: ws.dayCount,
          weather: ws.weather,
          peers: this._serializePeerList()
        }, sourceLink);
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
      this._hostId = msg.hostId || from;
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
      var bPeer = this._peers.get(from);
      if (bPeer) {
        bPeer.ageSec = 0;
        bPeer.lastSeenAt = nowMs();
      }
      var blockEvt = {
        dim: normalizeDimension(msg.dim),
        dimension: normalizeDimension(msg.dim),
        x: msg.x | 0,
        y: msg.y | 0,
        z: msg.z | 0,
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
      var text = String(msg.text == null ? '' : msg.text).trim().slice(0, MAX_CHAT_LEN);
      if (!text) return;
      var senderName = normalizePlayerName(msg.name || (cPeer && cPeer.name) || 'Player');
      var chatEvt = {
        peerId: from,
        name: senderName,
        sender: senderName,
        text: text,
        message: text,
        ts: finiteOr(msg.ts, nowMs()),
        system: false
      };
      this._emitChat(chatEvt);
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
      skin: skin,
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
    var expired = [];

    this._peers.forEach(function (p) {
      p.ageSec += stepDt;
      if (p.ageSec > PEER_TIMEOUT_SEC) {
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
    var cleaned = String(text == null ? '' : text).trim().slice(0, MAX_CHAT_LEN);
    if (!cleaned) return false;
    return this._broadcast({
      type: 'chat',
      name: this._playerName,
      text: cleaned,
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
      getRemotePlayers: function (dimension) {
        return session.getRemotePlayers(dimension);
      },
      onBlockEdit: function (cb) {
        return session.onBlockEdit(cb);
      },
      onChat: function (cb) {
        return session.onChat(cb);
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
})(window.MC = window.MC || {});
