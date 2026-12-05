// OpenVoxel Multiplayer V2 Engine
// Server-authoritative 1-RTT room sync, instant coalesced block/chat flush, smooth 60fps interpolation,
// owner-safe leave/rejoin & host migration, plus BroadcastChannel local-tab mode.
(function (MC) {
  'use strict';

  var SYNC_ACTIVE_MS = 180;
  var SYNC_IDLE_MS = 450;
  var FLUSH_COALESCE_MS = 25;
  var BACKOFF_INITIAL_MS = 500;
  var BACKOFF_MAX_MS = 5000;
  var MAX_BLOCK_COORD = 30000000;
  var MAX_BLOCK_Y = 127;
  var MAX_LOCAL_BLOCK_EDIT_LOG = 5000;
  var MAX_CHAT_LEN = 240;
  var DEFAULT_API_BASE = '/api/rooms';

  var VALID_DIMS = { overworld: true, nether: true, end: true };
  var ALLOWED_COSMETIC_KEYS = ['cape', 'hat', 'wings', 'aura', 'trail', 'color', 'badge', 'title'];

  function nowMs() {
    return Date.now();
  }

  function genId(prefix) {
    var hex = '';
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
      var arr = new Uint8Array(6);
      crypto.getRandomValues(arr);
      for (var i = 0; i < arr.length; i++) {
        hex += arr[i].toString(16).padStart(2, '0');
      }
    } else {
      hex = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0') +
        Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0');
    }
    return (prefix || 'p') + '_' + hex;
  }

  function cleanStr(val, fallback, maxLen) {
    var s = String(val == null ? '' : val).replace(/[\r\n\t]+/g, ' ').trim();
    if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
    return s || fallback || '';
  }

  function normalizeRoomCode(raw) {
    return String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }

  function normalizeDim(dim) {
    var d = String(dim == null ? 'overworld' : dim).trim().toLowerCase();
    return VALID_DIMS[d] ? d : 'overworld';
  }

  function normalizeSeedInt(raw) {
    if (MC.Noise && typeof MC.Noise.normalizeSeed === 'function') {
      return MC.Noise.normalizeSeed(raw);
    }
    if (typeof raw === 'number' && isFinite(raw)) return raw | 0;
    if (raw == null) return 1337;
    var s = String(raw).trim();
    if (!s) return 1337;
    if (/^-?\d+$/.test(s)) {
      var n = Number(s);
      if (isFinite(n)) return n | 0;
    }
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h | 0;
  }

  function sanitizeSkin(skin) {
    if (typeof skin !== 'string') return 'steve';
    var trimmed = skin.trim();
    if (!trimmed) return 'steve';
    // Reject SVG data URIs (XSS hardening)
    if (/^data:image\/svg/i.test(trimmed)) return 'steve';
    if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed)) {
      return trimmed.length <= 65536 ? trimmed : 'steve';
    }
    if (/^data:/i.test(trimmed)) return 'steve';
    return trimmed.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'steve';
  }

  function sanitizeCosmetics(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    var out = Object.create(null);
    var plain = {};
    for (var i = 0; i < ALLOWED_COSMETIC_KEYS.length; i++) {
      var k = ALLOWED_COSMETIC_KEYS[i];
      if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
      var v = raw[k];
      if (typeof v === 'string') {
        var clean = v.trim().slice(0, 48);
        out[k] = clean;
        plain[k] = clean;
      } else if (typeof v === 'number' && isFinite(v)) {
        out[k] = v;
        plain[k] = v;
      } else if (typeof v === 'boolean') {
        out[k] = v;
        plain[k] = v;
      }
    }
    return plain;
  }

  function isValidBlockEdit(x, y, z, id) {
    var ix = Number(x);
    var iy = Number(y);
    var iz = Number(z);
    var bid = Number(id);
    return (
      Number.isInteger(ix) && Math.abs(ix) <= MAX_BLOCK_COORD &&
      Number.isInteger(iy) && iy >= 0 && iy <= MAX_BLOCK_Y &&
      Number.isInteger(iz) && Math.abs(iz) <= MAX_BLOCK_COORD &&
      Number.isInteger(bid) && bid >= 0 && bid <= 255
    );
  }

  function filterChatText(text) {
    var raw = String(text == null ? '' : text).replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_CHAT_LEN);
    if (!raw) return { ok: false, text: '', blocked: true };
    if (MC.ChatFilter && typeof MC.ChatFilter.filter === 'function') {
      try {
        var res = MC.ChatFilter.filter(raw);
        if (res && typeof res === 'object') {
          return {
            ok: res.ok !== false && !res.blocked,
            text: typeof res.text === 'string' ? res.text : raw,
            blocked: Boolean(res.blocked),
            reason: res.reason || ''
          };
        }
        if (typeof res === 'string') {
          return { ok: true, text: res, blocked: false };
        }
      } catch (_) {}
    }
    return { ok: true, text: raw, blocked: false };
  }

  function isSenderBlocked(senderName, senderUserId) {
    if (!MC.Messaging || typeof MC.Messaging.isBlocked !== 'function') return false;
    try {
      if (senderName && MC.Messaging.isBlocked(senderName)) return true;
      if (senderUserId && MC.Messaging.isBlocked(senderUserId)) return true;
    } catch (_) {}
    return false;
  }

  function shortestAngleDiff(from, to) {
    var diff = (to - from) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
  }

  function lerpAngle(from, to, t) {
    return from + shortestAngleDiff(from, to) * t;
  }

  function parseRetryAfterMs(headerVal) {
    if (!headerVal) return 0;
    var s = String(headerVal).trim();
    if (/^\d+(\.\d+)?$/.test(s)) {
      var secs = Number(s);
      if (isFinite(secs) && secs >= 0) return Math.min(30000, Math.max(250, Math.round(secs * 1000)));
    }
    var dt = Date.parse(s);
    if (isFinite(dt)) {
      var delta = dt - nowMs();
      if (delta > 0) return Math.min(30000, Math.max(250, delta));
    }
    return 0;
  }

  function resolveHeldItemName(player) {
    if (!player) return '';
    if (typeof player.getSelectedItem === 'function') {
      var it = player.getSelectedItem();
      if (it && it.id !== undefined) return String(it.id);
    }
    if (player.inventory && Array.isArray(player.inventory.slots)) {
      var idx = player.selectedSlot | 0;
      var slot = player.inventory.slots[idx];
      if (slot && slot.id !== undefined) return String(slot.id);
    }
    if (player.heldItem !== undefined && player.heldItem !== null) return String(player.heldItem);
    return '';
  }

  // ===========================================================================
  // MultiplayerSession (instantiated once for MC.Multiplayer, or via createSession)
  // ===========================================================================

  function MultiplayerSession(opts) {
    opts = opts || {};
    this._apiBase = typeof opts.apiBase === 'string' && opts.apiBase ? opts.apiBase.replace(/\/+$/, '') : DEFAULT_API_BASE;
    this._fetchFn = typeof opts.fetch === 'function' ? opts.fetch : null;

    this._listeners = {
      blockEdit: [],
      chat: [],
      dm: [],
      peerChange: [],
      welcome: [],
      roomClosed: [],
      cosmetics: [],
      emote: [],
      minigame: [],
      combat: [],
      statusChange: [],
      remoteAudio: []
    };

    this._resetState();
    this._bindUnloadHooks();
  }

  MultiplayerSession.prototype._resetState = function () {
    this._connected = false;
    this._mode = 'offline'; // 'offline' | 'online' | 'local'
    this._roomCode = '';
    this._roomName = '';
    this._worldName = '';
    this._playerId = genId('p');
    this._roomToken = '';
    this._playerName = 'Player';
    this._skin = 'steve';
    this._cosmetics = {};
    this._isHost = false;
    this._isOwner = false;
    this._hostId = '';
    this._hostName = '';
    this._ownerUserId = '';
    this._seedInt = 1337;
    this._worldMode = 'default';
    this._gameMode = 'survival';
    this._dimension = 'overworld';
    this._visibility = 'public';
    this._worldOptions = {};
    this._spawn = { x: 0, y: 72, z: 0 };
    this._worldFingerprint = '';
    this._worldTime = 0.14;
    this._dayCount = 1;
    this._weather = 'clear';
    this._maxPlayers = 8;
    this._statusText = 'offline';
    this._lastError = '';
    this._seq = 0;

    // Local player transform snapshot (pushed on every sync tick)
    this._localState = {
      x: 0, y: 72, z: 0,
      yaw: 0, pitch: 0,
      vx: 0, vy: 0, vz: 0,
      anim: 'idle',
      heldItem: '',
      swinging: false,
      sneaking: false,
      dimension: 'overworld'
    };

    // Pending outbound queues (batched & flushed within 25ms)
    this._pendingBlocks = [];
    this._pendingBlockKeys = Object.create(null);
    this._pendingEvents = [];

    // Remote peers map: playerId -> interpolated peer state
    this._peers = new Map();
    this._seenEventSeq = 0;
    this._worldStateProvider = null;

    // Sync loop & request lifecycle
    this._syncTimer = null;
    this._flushTimer = null;
    this._syncInFlight = false;
    this._flushQueued = false;
    this._backoffMs = 0;
    this._abortController = null;
    this._sessionEpoch = (this._sessionEpoch || 0) + 1;

    // Local BroadcastChannel state
    this._bc = null;
    this._localBlockLog = [];
    this._localBroadcastTimer = null;
  };

  MultiplayerSession.prototype._getFetch = function () {
    if (this._fetchFn) return this._fetchFn;
    if (typeof fetch === 'function') return fetch;
    return null;
  };

  MultiplayerSession.prototype._httpJson = function (url, method, bodyObj, extraHeaders, signal) {
    var fetchFn = this._getFetch();
    if (!fetchFn) {
      return Promise.reject(new Error('Fetch API is unavailable'));
    }
    var headers = { Accept: 'application/json' };
    if (extraHeaders) {
      var ks = Object.keys(extraHeaders);
      for (var i = 0; i < ks.length; i++) headers[ks[i]] = extraHeaders[ks[i]];
    }
    var opts = {
      method: method || 'GET',
      headers: headers
    };
    opts.credentials = 'same-origin';
    if (signal) opts.signal = signal;
    if (bodyObj !== undefined && bodyObj !== null && method !== 'GET' && method !== 'HEAD') {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(bodyObj);
    }
    return fetchFn(url, opts).then(function (resp) {
      var retryAfter = resp && resp.headers && typeof resp.headers.get === 'function'
        ? parseRetryAfterMs(resp.headers.get('Retry-After'))
        : 0;
      return resp.text().then(function (txt) {
        var data = null;
        if (txt) {
          try { data = JSON.parse(txt); } catch (_) { data = { ok: false, error: txt.slice(0, 200) }; }
        } else {
          data = { ok: resp.ok };
        }
        return {
          ok: Boolean(resp.ok && data && data.ok !== false),
          status: resp.status,
          retryAfterMs: retryAfter,
          data: data || {}
        };
      });
    });
  };

  MultiplayerSession.prototype._emit = function (channel, payload) {
    var list = this._listeners[channel];
    if (!list || list.length === 0) return;
    var copy = list.slice();
    for (var i = 0; i < copy.length; i++) {
      try {
        copy[i](payload);
      } catch (err) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[Multiplayer V2 listener error:' + channel + ']', err);
        }
      }
    }
  };

  MultiplayerSession.prototype._subscribe = function (channel, fn) {
    if (typeof fn !== 'function' || !this._listeners[channel]) {
      return function () {};
    }
    var list = this._listeners[channel];
    list.push(fn);
    return function () {
      var idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    };
  };

  MultiplayerSession.prototype._cancelTimers = function () {
    if (this._syncTimer !== null) {
      clearTimeout(this._syncTimer);
      this._syncTimer = null;
    }
    if (this._flushTimer !== null) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
    if (this._localBroadcastTimer !== null) {
      clearInterval(this._localBroadcastTimer);
      this._localBroadcastTimer = null;
    }
    if (this._abortController) {
      try { this._abortController.abort(); } catch (_) {}
      this._abortController = null;
    }
  };

  MultiplayerSession.prototype._bindUnloadHooks = function () {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    if (this._unloadHooksBound) return;
    this._unloadHooksBound = true;
    var self = this;

    function sendLeaveBeacon() {
      if (!self._connected || self._mode !== 'online' || !self._roomCode || !self._playerId) return;
      var url = self._apiBase + '/' + encodeURIComponent(self._roomCode);
      var payload = JSON.stringify({
        action: 'leave',
        playerId: self._playerId,
        roomToken: self._roomToken
      });
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && typeof Blob !== 'undefined') {
          navigator.sendBeacon(url, new Blob([payload], { type: 'application/json' }));
        } else if (typeof fetch === 'function') {
          fetch(url, {
            method: 'POST',
            credentials: 'same-origin',
            keepalive: true,
            headers: {
              'Content-Type': 'application/json',
              'X-Room-Token': self._roomToken
            },
            body: payload
          }).catch(function () {});
        }
      } catch (_) {}
    }

    window.addEventListener('pagehide', function (ev) {
      // Do not tear down on BFCache persist; only notify server on real page unload
      if (ev && ev.persisted) return;
      sendLeaveBeacon();
    });

    window.addEventListener('beforeunload', function () {
      sendLeaveBeacon();
    });
  };

  // ===========================================================================
  // API Configuration & Room Discovery
  // ===========================================================================

  MultiplayerSession.prototype.setApiBase = function (url) {
    if (typeof url === 'string' && url.trim()) {
      this._apiBase = url.trim().replace(/\/+$/, '');
    }
    return this._apiBase;
  };

  MultiplayerSession.prototype.getApiBase = function () {
    return this._apiBase;
  };

  MultiplayerSession.prototype.listOnlineRooms = function (opts) {
    opts = opts || {};
    var params = [];
    if (opts.worldMode) params.push('worldMode=' + encodeURIComponent(opts.worldMode));
    if (opts.gameMode) params.push('gameMode=' + encodeURIComponent(opts.gameMode));
    if (opts.includeFull) params.push('includeFull=1');
    var url = this._apiBase + (params.length ? ('?' + params.join('&')) : '');
    return this._httpJson(url, 'GET').then(function (res) {
      if (!res.ok) {
        return { ok: false, rooms: [], count: 0, error: (res.data && res.data.error) || 'Failed to list rooms' };
      }
      var rooms = Array.isArray(res.data.rooms) ? res.data.rooms : [];
      return { ok: true, rooms: rooms, count: rooms.length, serverTime: res.data.serverTime || nowMs() };
    }).catch(function (err) {
      return { ok: false, rooms: [], count: 0, error: err && err.message ? err.message : 'Network error' };
    });
  };

  MultiplayerSession.prototype.listRooms = MultiplayerSession.prototype.listOnlineRooms;
  MultiplayerSession.prototype.listPublicRooms = MultiplayerSession.prototype.listOnlineRooms;

  MultiplayerSession.prototype.quickMatch = function (opts) {
    var self = this;
    opts = opts || {};
    return this.listOnlineRooms(opts).then(function (res) {
      if (!res || !res.ok || !Array.isArray(res.rooms)) {
        return { ok: false, error: (res && res.error) || 'No public rooms available' };
      }
      var open = null;
      for (var i = 0; i < res.rooms.length; i++) {
        var r = res.rooms[i];
        if (!r || !r.code) continue;
        if (r.maxPlayers && r.playerCount >= r.maxPlayers) continue;
        open = r;
        break;
      }
      if (!open) return { ok: false, error: 'No open public rooms available' };
      return self.joinOnlineRoom(open.code, opts);
    });
  };

  MultiplayerSession.prototype.getRoomInfo = function (code) {
    var cleanCode = normalizeRoomCode(code);
    if (!cleanCode || cleanCode.length < 3) {
      return Promise.resolve({ ok: false, error: 'Invalid room code' });
    }
    var url = this._apiBase + '/' + encodeURIComponent(cleanCode);
    var headers = {};
    if (this._roomCode === cleanCode && this._roomToken) {
      headers['X-Room-Token'] = this._roomToken;
    }
    return this._httpJson(url, 'GET', null, headers).then(function (res) {
      if (!res.ok) {
        return { ok: false, status: res.status, error: (res.data && res.data.error) || 'Room not found' };
      }
      return res.data;
    }).catch(function (err) {
      return { ok: false, error: err && err.message ? err.message : 'Network error' };
    });
  };

  // ===========================================================================
  // Online Rooms: Host (1-RTT), Join (1-RTT), Sync, Leave, Close
  // ===========================================================================

  MultiplayerSession.prototype._applyRoomMetadata = function (room) {
    if (!room || typeof room !== 'object') return;
    if (room.code) this._roomCode = normalizeRoomCode(room.code);
    if (room.ownerUserId !== undefined) this._ownerUserId = String(room.ownerUserId || '');
    if (room.hostId !== undefined) this._hostId = String(room.hostId || '');
    if (room.hostName) this._hostName = String(room.hostName);
    if (room.seedInt !== undefined && room.seedInt !== null) {
      this._seedInt = normalizeSeedInt(room.seedInt);
    } else if (room.seed !== undefined && room.seed !== null) {
      this._seedInt = normalizeSeedInt(room.seed);
    }
    if (room.worldMode) this._worldMode = String(room.worldMode);
    if (room.gameMode) this._gameMode = String(room.gameMode);
    if (room.dimension) this._dimension = normalizeDim(room.dimension);
    if (room.worldName || room.name) {
      this._worldName = String(room.worldName || room.name);
      this._roomName = this._worldName;
    }
    if (room.visibility) this._visibility = String(room.visibility);
    if (room.worldOptions && typeof room.worldOptions === 'object') this._worldOptions = room.worldOptions;
    if (room.spawn && typeof room.spawn === 'object') {
      this._spawn = {
        x: Number(room.spawn.x) || 0,
        y: Number(room.spawn.y) || 72,
        z: Number(room.spawn.z) || 0
      };
    }
    if (room.worldFingerprint !== undefined) this._worldFingerprint = String(room.worldFingerprint || '');
    if (typeof room.worldTime === 'number' && isFinite(room.worldTime)) this._worldTime = room.worldTime;
    else if (typeof room.dayTime === 'number' && isFinite(room.dayTime)) this._worldTime = room.dayTime;
    if (typeof room.dayCount === 'number' && isFinite(room.dayCount)) this._dayCount = room.dayCount;
    if (room.weather) this._weather = String(room.weather);
    if (typeof room.maxPlayers === 'number' && isFinite(room.maxPlayers)) this._maxPlayers = room.maxPlayers;
    if (typeof room.seq === 'number' && room.seq > this._seq) this._seq = room.seq;
  };

  MultiplayerSession.prototype._reconcilePeers = function (playersList) {
    if (!Array.isArray(playersList)) return;
    var now = nowMs();
    var seenIds = Object.create(null);
    var changed = false;

    for (var i = 0; i < playersList.length; i++) {
      var p = playersList[i];
      if (!p || typeof p !== 'object') continue;
      var pid = String(p.playerId || p.peerId || '');
      if (!pid || pid === this._playerId) continue;
      seenIds[pid] = true;

      var cleanSkin = sanitizeSkin(p.skin);
      var cleanCos = sanitizeCosmetics(p.cosmetics);
      var existing = this._peers.get(pid);
      var tx = Number(p.x) || 0;
      var ty = Number(p.y) || 72;
      var tz = Number(p.z) || 0;
      var tyaw = Number(p.yaw) || 0;
      var tpitch = Number(p.pitch) || 0;
      var tvx = Number(p.vx) || 0;
      var tvy = Number(p.vy) || 0;
      var tvz = Number(p.vz) || 0;

      if (!existing) {
        existing = {
          id: pid,
          peerId: pid,
          playerId: pid,
          userId: p.userId || '',
          name: cleanStr(p.name, 'Player', 32),
          role: p.role || 'guest',
          dimension: normalizeDim(p.dimension),
          skin: cleanSkin,
          cosmetics: cleanCos,
          // Live interpolated coordinates
          x: tx, y: ty, z: tz,
          yaw: tyaw, pitch: tpitch,
          headYaw: tyaw, bodyYaw: tyaw,
          // Target server coordinates
          targetX: tx, targetY: ty, targetZ: tz,
          targetYaw: tyaw, targetPitch: tpitch,
          vx: tvx, vy: tvy, vz: tvz,
          anim: p.anim || 'idle',
          heldItem: p.heldItem || '',
          heldBlockId: Number(p.heldItem) || 0,
          swinging: Boolean(p.swinging),
          swingProgress: p.swinging ? 0.5 : 0,
          sneaking: Boolean(p.sneaking),
          sprinting: p.anim === 'sprint',
          onGround: true,
          emote: '',
          emoteUntil: 0,
          joinedAt: Number(p.joinedAt) || now,
          lastUpdateAt: now
        };
        this._peers.set(pid, existing);
        changed = true;
        this._emit('peerChange', { type: 'join', peerId: pid, playerId: pid, name: existing.name, peer: existing, status: this.getStatus() });
      } else {
        // Compute velocity estimate if server velocity is zero and position moved
        var dtSec = Math.max(0.05, Math.min(1.0, (now - existing.lastUpdateAt) / 1000));
        var dx = tx - existing.targetX;
        var dy = ty - existing.targetY;
        var dz = tz - existing.targetZ;
        var distSq = dx * dx + dy * dy + dz * dz;

        existing.name = cleanStr(p.name, existing.name, 32);
        existing.role = p.role || existing.role;
        existing.userId = p.userId || existing.userId;
        var prevDim = existing.dimension;
        existing.dimension = normalizeDim(p.dimension);
        var skinChanged = existing.skin !== cleanSkin || JSON.stringify(existing.cosmetics) !== JSON.stringify(cleanCos);
        existing.skin = cleanSkin;
        existing.cosmetics = cleanCos;

        // Teleport snap on dimension switch or >16 block jump
        if (prevDim !== existing.dimension || distSq > 256) {
          existing.x = tx;
          existing.y = ty;
          existing.z = tz;
          existing.yaw = tyaw;
          existing.pitch = tpitch;
        }
        existing.targetX = tx;
        existing.targetY = ty;
        existing.targetZ = tz;
        existing.targetYaw = tyaw;
        existing.targetPitch = tpitch;
        existing.vx = (tvx !== 0 || tvy !== 0 || tvz !== 0) ? tvx : (dx / dtSec);
        existing.vy = (tvx !== 0 || tvy !== 0 || tvz !== 0) ? tvy : (dy / dtSec);
        existing.vz = (tvx !== 0 || tvy !== 0 || tvz !== 0) ? tvz : (dz / dtSec);
        existing.anim = p.anim || 'idle';
        existing.heldItem = p.heldItem || '';
        existing.heldBlockId = Number(p.heldItem) || 0;
        existing.swinging = Boolean(p.swinging);
        existing.sneaking = Boolean(p.sneaking);
        existing.sprinting = p.anim === 'sprint';
        existing.lastUpdateAt = now;

        if (skinChanged) {
          this._emit('cosmetics', { peerId: pid, playerId: pid, skin: cleanSkin, cosmetics: cleanCos });
        }
      }
    }

    // Remove departed peers
    var departed = [];
    this._peers.forEach(function (peer, pid) {
      if (!seenIds[pid]) departed.push(peer);
    });
    for (var j = 0; j < departed.length; j++) {
      this._peers.delete(departed[j].playerId);
      changed = true;
      this._emit('peerChange', {
        type: 'leave',
        peerId: departed[j].playerId,
        playerId: departed[j].playerId,
        name: departed[j].name,
        status: this.getStatus()
      });
    }

    if (changed) {
      this._emit('statusChange', this.getStatus());
    }
  };

  MultiplayerSession.prototype._processIncomingBlockEdits = function (edits) {
    if (!Array.isArray(edits) || edits.length === 0) return;
    for (var i = 0; i < edits.length; i++) {
      var b = edits[i];
      if (!b || typeof b !== 'object') continue;
      if (b.seq && b.seq > this._seq) this._seq = b.seq;
      // Skip our own echoed edits (already applied optimistically locally)
      if (b.updatedBy && b.updatedBy === this._playerId) continue;
      if (!isValidBlockEdit(b.x, b.y, b.z, b.id)) continue;
      var dim = normalizeDim(b.dim || b.dimension);
      var meta = Number.isFinite(Number(b.meta)) ? ((Number(b.meta) | 0) & 255) : 0;
      this._emit('blockEdit', {
        dim: dim,
        dimension: dim,
        x: b.x | 0,
        y: b.y | 0,
        z: b.z | 0,
        id: b.id | 0,
        meta: meta,
        seq: b.seq || 0,
        from: b.updatedBy || ''
      });
    }
  };

  MultiplayerSession.prototype._processIncomingEvents = function (events, isInitialSnapshot) {
    if (!Array.isArray(events) || events.length === 0) return;
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (!ev || typeof ev !== 'object') continue;
      var evSeq = Number(ev.seq) || 0;
      if (evSeq > 0 && evSeq <= this._seenEventSeq) continue;
      if (evSeq > this._seenEventSeq) this._seenEventSeq = evSeq;
      if (evSeq > this._seq) this._seq = evSeq;

      var payload = (ev.payload && typeof ev.payload === 'object') ? ev.payload : {};

      if (ev.type === 'room_closed') {
        this._handleRemoteRoomClosed(payload.reason || 'host_closed');
        return;
      }

      if (ev.type === 'host_migrated') {
        if (payload.newHostId) {
          this._hostId = String(payload.newHostId);
          this._hostName = String(payload.newHostName || this._hostName);
          this._isHost = (this._hostId === this._playerId);
          this._emit('peerChange', {
            type: 'host_migrated',
            hostId: this._hostId,
            hostName: this._hostName,
            isHost: this._isHost,
            status: this.getStatus()
          });
          this._emit('statusChange', this.getStatus());
        }
        continue;
      }

      // Skip replaying our own emitted events (and skip historical emote/combat from initial snapshot)
      if (ev.senderId && ev.senderId === this._playerId) continue;
      if (isInitialSnapshot && ev.type !== 'chat') continue;

      if (ev.type === 'chat') {
        if (isSenderBlocked(ev.senderName, payload.userId)) continue;
        var filtered = filterChatText(payload.text || '');
        if (!filtered.ok || !filtered.text) continue;
        this._emit('chat', {
          peerId: ev.senderId || '',
          playerId: ev.senderId || '',
          name: cleanStr(ev.senderName || payload.name, 'Player', 32),
          text: filtered.text,
          ts: ev.createdAt || nowMs(),
          seq: evSeq
        });
      } else if (ev.type === 'dm') {
        if (isSenderBlocked(ev.senderName, payload.userId)) continue;
        var dmFiltered = filterChatText(payload.text || '');
        if (!dmFiltered.ok || !dmFiltered.text) continue;
        var dmSender = cleanStr(ev.senderName || payload.fromName, 'Player', 32);
        this._emit('dm', {
          id: payload.id || ('dm_' + evSeq),
          from: dmSender,
          name: dmSender,
          fromPeerId: ev.senderId || '',
          fromName: dmSender,
          toPeerId: ev.targetId || this._playerId,
          text: dmFiltered.text,
          body: dmFiltered.text,
          ts: ev.createdAt || nowMs()
        });
      } else if (ev.type === 'emote') {
        var emPeer = this._peers.get(ev.senderId);
        var emId = cleanStr(payload.emoteId || payload.emote, '', 32);
        if (emPeer && emId) {
          emPeer.emote = emId;
          emPeer.emoteUntil = nowMs() + 3000;
        }
        if (emId) {
          this._emit('emote', { peerId: ev.senderId, playerId: ev.senderId, emoteId: emId, name: ev.senderName });
        }
      } else if (ev.type === 'minigame') {
        this._emit('minigame', {
          peerId: ev.senderId,
          subType: payload.subType || payload.action || '',
          payload: payload.data || payload
        });
      } else if (ev.type === 'combat') {
        this._emit('combat', {
          fromPeerId: ev.senderId,
          targetId: payload.targetId || '',
          damage: Number(payload.damage) || 0,
          knockback: payload.knockback || null
        });
      }
    }
  };

  MultiplayerSession.prototype._handleRemoteRoomClosed = function (reason) {
    if (!this._connected) return;
    var closedCode = this._roomCode;
    var closedName = this._worldName;
    this._cancelTimers();
    this._connected = false;
    this._mode = 'offline';
    this._statusText = 'closed';
    this._peers.clear();
    this._emit('roomClosed', {
      code: closedCode,
      worldName: closedName,
      reason: reason || 'host_closed',
      message: 'The host closed the room.'
    });
    this._emit('statusChange', this.getStatus());
  };

  MultiplayerSession.prototype._scheduleSync = function (delayMs) {
    if (!this._connected || this._mode !== 'online') return;
    if (this._syncTimer !== null) {
      clearTimeout(this._syncTimer);
      this._syncTimer = null;
    }
    var baseDelay = (typeof delayMs === 'number' && delayMs >= 0)
      ? delayMs
      : (this._peers.size > 0 ? SYNC_ACTIVE_MS : SYNC_IDLE_MS);
    var wait = Math.max(baseDelay, this._backoffMs || 0);
    var self = this;
    var epoch = this._sessionEpoch;
    this._syncTimer = setTimeout(function () {
      self._syncTimer = null;
      if (epoch !== self._sessionEpoch || !self._connected || self._mode !== 'online') return;
      self._syncTick();
    }, wait);
  };

  MultiplayerSession.prototype._requestFlush = function () {
    if (!this._connected || this._mode !== 'online') return;
    if (this._syncInFlight) {
      this._flushQueued = true;
      return;
    }
    if (this._flushTimer !== null) return;
    var self = this;
    var epoch = this._sessionEpoch;
    this._flushTimer = setTimeout(function () {
      self._flushTimer = null;
      if (epoch !== self._sessionEpoch || !self._connected || self._mode !== 'online') return;
      if (self._syncTimer !== null) {
        clearTimeout(self._syncTimer);
        self._syncTimer = null;
      }
      self._syncTick();
    }, FLUSH_COALESCE_MS);
  };

  MultiplayerSession.prototype._syncTick = function () {
    if (!this._connected || this._mode !== 'online' || !this._roomCode) return Promise.resolve(null);
    if (this._syncInFlight) {
      this._flushQueued = true;
      return Promise.resolve(null);
    }

    this._syncInFlight = true;
    this._flushQueued = false;
    var epoch = this._sessionEpoch;

    // Drain up to 64 queued block edits and 20 events for this tick
    var blockBatch = this._pendingBlocks.splice(0, 64);
    if (blockBatch.length > 0) {
      for (var i = 0; i < blockBatch.length; i++) {
        var bk = blockBatch[i].dim + ':' + blockBatch[i].x + ':' + blockBatch[i].y + ':' + blockBatch[i].z;
        delete this._pendingBlockKeys[bk];
      }
    }
    var eventBatch = this._pendingEvents.splice(0, 20);

    var payload = {
      action: 'sync',
      playerId: this._playerId,
      name: this._playerName,
      sinceSeq: this._seq,
      state: {
        x: this._localState.x,
        y: this._localState.y,
        z: this._localState.z,
        yaw: this._localState.yaw,
        pitch: this._localState.pitch,
        vx: this._localState.vx,
        vy: this._localState.vy,
        vz: this._localState.vz,
        anim: this._localState.anim,
        heldItem: this._localState.heldItem,
        swinging: Boolean(this._localState.swinging),
        sneaking: Boolean(this._localState.sneaking),
        dimension: this._localState.dimension || this._dimension
      },
      blockEdits: blockBatch,
      events: eventBatch
    };

    if (this._isHost) {
      payload.worldTime = this._worldTime;
      payload.dayCount = this._dayCount;
      payload.weather = this._weather;
    }

    if (this._dirtyProfile) {
      payload.skin = this._skin;
      payload.cosmetics = this._cosmetics;
      this._dirtyProfile = false;
    }

    var url = this._apiBase + '/' + encodeURIComponent(this._roomCode);
    var headers = {};
    if (this._roomToken) headers['X-Room-Token'] = this._roomToken;

    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    this._abortController = ac;
    var self = this;

    return this._httpJson(url, 'POST', payload, headers, ac ? ac.signal : undefined).then(function (res) {
      if (epoch !== self._sessionEpoch) return null;
      self._syncInFlight = false;
      self._abortController = null;

      if (res.status === 429) {
        // Honor Retry-After or exponential backoff — NEVER false-disconnect!
        if (blockBatch.length > 0) self._requeueFront(blockBatch, eventBatch);
        else if (eventBatch.length > 0) self._requeueFront([], eventBatch);
        self._backoffMs = res.retryAfterMs || (self._backoffMs ? Math.min(BACKOFF_MAX_MS, self._backoffMs * 2) : BACKOFF_INITIAL_MS);
        self._scheduleSync(self._backoffMs);
        return null;
      }

      if (!res.ok) {
        if (blockBatch.length > 0 || eventBatch.length > 0) {
          self._requeueFront(blockBatch, eventBatch);
        }
        if (res.status === 410 || (res.data && res.data.code === 'ROOM_CLOSED')) {
          self._handleRemoteRoomClosed('host_closed');
          return null;
        }
        if (res.status === 404) {
          self._handleRemoteRoomClosed('room_expired');
          return null;
        }
        // Transient 5xx / network error: back off smoothly without kicking
        self._backoffMs = self._backoffMs ? Math.min(BACKOFF_MAX_MS, self._backoffMs * 2) : BACKOFF_INITIAL_MS;
        self._lastError = (res.data && res.data.error) || ('HTTP ' + res.status);
        self._scheduleSync(self._backoffMs);
        return null;
      }

      // Healthy response — reset backoff
      self._backoffMs = 0;
      self._lastError = '';
      var d = res.data || {};

      if (d.closed || d.status === 'closed' || (d.room && d.room.status === 'closed')) {
        self._handleRemoteRoomClosed('host_closed');
        return d;
      }

      if (typeof d.isHost === 'boolean') self._isHost = d.isHost;
      if (typeof d.isOwner === 'boolean') self._isOwner = d.isOwner;
      if (d.room) self._applyRoomMetadata(d.room);
      if (typeof d.seq === 'number' && d.seq > self._seq) self._seq = d.seq;
      if (Array.isArray(d.players)) self._reconcilePeers(d.players);
      if (Array.isArray(d.blockEdits) && d.blockEdits.length > 0) {
        self._processIncomingBlockEdits(d.blockEdits);
      }
      if (Array.isArray(d.events) && d.events.length > 0) {
        self._processIncomingEvents(d.events, false);
      }

      // If more edits arrived while sync was in-flight, flush promptly
      if (self._connected && self._mode === 'online') {
        if (self._flushQueued || self._pendingBlocks.length > 0 || self._pendingEvents.length > 0) {
          self._scheduleSync(FLUSH_COALESCE_MS);
        } else {
          self._scheduleSync();
        }
      }
      return d;
    }).catch(function (err) {
      if (epoch !== self._sessionEpoch) return null;
      self._syncInFlight = false;
      self._abortController = null;
      if (err && err.name === 'AbortError') return null;
      if (blockBatch.length > 0 || eventBatch.length > 0) {
        self._requeueFront(blockBatch, eventBatch);
      }
      self._backoffMs = self._backoffMs ? Math.min(BACKOFF_MAX_MS, self._backoffMs * 2) : BACKOFF_INITIAL_MS;
      self._lastError = err && err.message ? err.message : 'Network error';
      if (self._connected && self._mode === 'online') {
        self._scheduleSync(self._backoffMs);
      }
      return null;
    });
  };

  MultiplayerSession.prototype._requeueFront = function (blocks, events) {
    if (Array.isArray(blocks) && blocks.length > 0) {
      for (var i = blocks.length - 1; i >= 0; i--) {
        var b = blocks[i];
        var bk = b.dim + ':' + b.x + ':' + b.y + ':' + b.z;
        if (!this._pendingBlockKeys[bk]) {
          this._pendingBlockKeys[bk] = b;
          this._pendingBlocks.unshift(b);
        }
      }
    }
    if (Array.isArray(events) && events.length > 0) {
      this._pendingEvents = events.concat(this._pendingEvents).slice(0, 64);
    }
  };

  MultiplayerSession.prototype.hostOnlineRoom = function (opts, worldStateProvider) {
    opts = opts || {};
    var self = this;

    // Cleanly disconnect any prior session first (do not close a previous room, just leave)
    if (this._connected) {
      this.leaveRoom();
    }

    this._cancelTimers();
    this._resetState();
    this._worldStateProvider = typeof worldStateProvider === 'function' ? worldStateProvider : null;

    var ws = null;
    if (this._worldStateProvider) {
      try { ws = this._worldStateProvider(); } catch (_) { ws = null; }
    }

    var seedInt = normalizeSeedInt(
      opts.seedInt !== undefined ? opts.seedInt
        : (opts.seed !== undefined ? opts.seed : (ws && ws.seed !== undefined ? ws.seed : 1337))
    );
    var worldMode = cleanStr(opts.worldMode || opts.worldType || (ws && ws.worldMode), 'default', 32);
    var gameMode = cleanStr(opts.gameMode || opts.mode || (ws && ws.gameMode), 'survival', 32);
    var dimension = normalizeDim(opts.dimension || (ws && ws.dimension) || 'overworld');
    var playerName = cleanStr(opts.hostName || opts.playerName || opts.name, 'Host', 32);
    var worldName = cleanStr(opts.worldName || (ws && ws.worldName) || (playerName + "'s World"), 'OpenVoxel World', 64);
    var visibility = cleanStr(opts.visibility || (opts.isPublic === false ? 'private' : 'public'), 'public', 16);
    var skin = sanitizeSkin(opts.skin || 'steve');
    var cosmetics = sanitizeCosmetics(opts.cosmetics);
    var spawn = opts.spawn || (ws && ws.spawn) || { x: 0, y: 72, z: 0 };
    var worldFingerprint = cleanStr(opts.worldFingerprint || (ws && ws.worldFingerprint), '', 64);
    var worldOptions = (opts.worldOptions && typeof opts.worldOptions === 'object')
      ? opts.worldOptions
      : { worldType: worldMode };
    var initialBlocks = Array.isArray(opts.initialBlocks)
      ? opts.initialBlocks
      : (ws && Array.isArray(ws.initialBlocks)
        ? ws.initialBlocks
        : (ws && Array.isArray(ws.blockDiffs) ? ws.blockDiffs : []));

    var reqBody = {
      hostName: playerName,
      playerName: playerName,
      playerId: this._playerId,
      seedInt: seedInt,
      seed: String(seedInt),
      worldMode: worldMode,
      gameMode: gameMode,
      dimension: dimension,
      worldName: worldName,
      worldOptions: worldOptions,
      spawn: spawn,
      worldFingerprint: worldFingerprint,
      visibility: visibility,
      isPublic: visibility === 'public',
      maxPlayers: Number(opts.maxPlayers) || 8,
      skin: skin,
      cosmetics: cosmetics,
      worldTime: (ws && typeof ws.dayTime === 'number') ? ws.dayTime : (typeof opts.worldTime === 'number' ? opts.worldTime : 0.14),
      dayCount: (ws && typeof ws.dayCount === 'number') ? ws.dayCount : (typeof opts.dayCount === 'number' ? opts.dayCount : 1),
      weather: (ws && ws.weather) || opts.weather || 'clear',
      initialBlocks: initialBlocks
    };

    var epoch = this._sessionEpoch;
    return this._httpJson(this._apiBase, 'POST', reqBody).then(function (res) {
      if (epoch !== self._sessionEpoch) {
        return { ok: false, error: 'Host cancelled' };
      }
      if (!res.ok) {
        var msg = (res.data && res.data.error) || ('Failed to host room (HTTP ' + res.status + ')');
        self._lastError = msg;
        return { ok: false, status: res.status, error: msg };
      }

      var d = res.data || {};
      self._connected = true;
      self._mode = 'online';
      self._statusText = 'hosting';
      self._playerId = String(d.playerId || d.peerId || self._playerId);
      self._roomToken = String(d.roomToken || d.hostToken || '');
      self._playerName = playerName;
      self._skin = skin;
      self._cosmetics = cosmetics;
      self._isHost = true;
      self._isOwner = true;
      self._seq = Number(d.seq) || 0;
      if (d.room) self._applyRoomMetadata(d.room);
      else {
        self._roomCode = normalizeRoomCode(d.code);
        self._seedInt = seedInt;
        self._worldMode = worldMode;
        self._gameMode = gameMode;
        self._dimension = dimension;
        self._worldName = worldName;
        self._roomName = worldName;
        self._visibility = visibility;
        self._worldFingerprint = worldFingerprint;
        self._spawn = spawn;
      }

      self._scheduleSync();
      self._emit('statusChange', self.getStatus());

      return {
        ok: true,
        code: self._roomCode,
        roomCode: self._roomCode,
        playerId: self._playerId,
        peerId: self._playerId,
        roomToken: self._roomToken,
        hostToken: self._roomToken,
        isHost: true,
        isOwner: true,
        seq: self._seq,
        room: d.room || self.getStatus(),
        players: d.players || [],
        blocks: d.blocks || [],
        url: d.url || ('/?room=' + encodeURIComponent(self._roomCode))
      };
    }).catch(function (err) {
      var msg = err && err.message ? err.message : 'Network error hosting room';
      self._lastError = msg;
      return { ok: false, error: msg };
    });
  };

  MultiplayerSession.prototype.host = MultiplayerSession.prototype.hostOnlineRoom;

  MultiplayerSession.prototype.joinOnlineRoom = function (code, opts) {
    opts = opts || {};
    var cleanCode = normalizeRoomCode(code);
    if (!cleanCode || cleanCode.length < 3) {
      return Promise.resolve({ ok: false, error: 'Please enter a valid room code.' });
    }

    var self = this;
    if (this._connected) {
      this.leaveRoom();
    }

    this._cancelTimers();
    this._resetState();

    var playerName = cleanStr(opts.playerName || opts.name, 'Player', 32);
    var skin = sanitizeSkin(opts.skin || 'steve');
    var cosmetics = sanitizeCosmetics(opts.cosmetics);
    var reqBody = {
      action: 'join',
      playerId: this._playerId,
      name: playerName,
      playerName: playerName,
      skin: skin,
      cosmetics: cosmetics
    };

    var url = this._apiBase + '/' + encodeURIComponent(cleanCode);
    var epoch = this._sessionEpoch;

    return this._httpJson(url, 'POST', reqBody).then(function (res) {
      if (epoch !== self._sessionEpoch) {
        return { ok: false, error: 'Join cancelled' };
      }
      if (!res.ok) {
        var errMsg = (res.data && res.data.error) || ('Unable to join room ' + cleanCode);
        self._lastError = errMsg;
        return {
          ok: false,
          status: res.status,
          code: (res.data && res.data.code) || '',
          error: errMsg
        };
      }

      var d = res.data || {};
      var allBlocks = Array.isArray(d.blocks) ? d.blocks.slice() : [];

      function finishJoin(blocks) {
        if (epoch !== self._sessionEpoch) {
          return { ok: false, error: 'Join cancelled' };
        }
        self._connected = true;
        self._mode = 'online';
        self._roomCode = normalizeRoomCode(d.code || cleanCode);
        self._playerId = String(d.playerId || d.peerId || self._playerId);
        self._roomToken = String(d.roomToken || d.peerToken || '');
        self._playerName = playerName;
        self._skin = skin;
        self._cosmetics = cosmetics;
        self._isHost = Boolean(d.isHost);
        self._isOwner = Boolean(d.isOwner);
        self._statusText = self._isHost ? 'hosting' : 'connected';
        self._seq = Number(d.seq) || 0;
        if (d.room) self._applyRoomMetadata(d.room);
        if (Array.isArray(d.players)) self._reconcilePeers(d.players);
        if (Array.isArray(d.events)) self._processIncomingEvents(d.events, true);

        // Build canonical welcome object (also emitted to onWelcome subscribers)
        var welcome = {
          code: self._roomCode,
          roomCode: self._roomCode,
          playerId: self._playerId,
          isHost: self._isHost,
          isOwner: self._isOwner,
          seedInt: self._seedInt,
          seed: self._seedInt,
          worldMode: self._worldMode,
          gameMode: self._gameMode,
          dimension: self._dimension,
          worldName: self._worldName,
          worldOptions: self._worldOptions,
          spawn: self._spawn,
          worldFingerprint: self._worldFingerprint,
          dayTime: self._worldTime,
          worldTime: self._worldTime,
          dayCount: self._dayCount,
          weather: self._weather,
          blocks: blocks,
          seq: self._seq,
          room: d.room || self.getStatus(),
          players: d.players || []
        };

        self._scheduleSync();
        self._emit('statusChange', self.getStatus());
        self._emit('welcome', welcome);

        return {
          ok: true,
          code: self._roomCode,
          roomCode: self._roomCode,
          playerId: self._playerId,
          peerId: self._playerId,
          roomToken: self._roomToken,
          isHost: self._isHost,
          isOwner: self._isOwner,
          seq: self._seq,
          room: welcome.room,
          players: welcome.players,
          blocks: blocks,
          events: d.events || [],
          welcome: welcome
        };
      }

      // Paginate blocks_page automatically only if world has >5,000 modified blocks
      if (d.hasMoreBlocks && d.nextBlockSeq > 0) {
        var fetchMore = function (afterSeq, pagesLeft) {
          if (pagesLeft <= 0 || epoch !== self._sessionEpoch) return Promise.resolve(allBlocks);
          return self._httpJson(url, 'POST', { action: 'blocks_page', afterSeq: afterSeq }, { 'X-Room-Token': String(d.roomToken || '') })
            .then(function (pRes) {
              if (!pRes.ok || !pRes.data || !Array.isArray(pRes.data.blocks)) return allBlocks;
              for (var k = 0; k < pRes.data.blocks.length; k++) allBlocks.push(pRes.data.blocks[k]);
              if (pRes.data.hasMoreBlocks && pRes.data.nextBlockSeq > afterSeq) {
                return fetchMore(pRes.data.nextBlockSeq, pagesLeft - 1);
              }
              return allBlocks;
            })
            .catch(function () { return allBlocks; });
        };
        return fetchMore(d.nextBlockSeq, 10).then(finishJoin);
      }

      return finishJoin(allBlocks);
    }).catch(function (err) {
      var msg = err && err.message ? err.message : 'Network error joining room';
      self._lastError = msg;
      return { ok: false, error: msg };
    });
  };

  MultiplayerSession.prototype.join = MultiplayerSession.prototype.joinOnlineRoom;

  MultiplayerSession.prototype.leaveRoom = function () {
    var wasOnline = this._connected && this._mode === 'online' && this._roomCode;
    var code = this._roomCode;
    var playerId = this._playerId;
    var token = this._roomToken;

    if (this._bc) {
      try {
        this._bc.postMessage({ type: 'leave', from: this._playerId, name: this._playerName });
        this._bc.close();
      } catch (_) {}
      this._bc = null;
    }

    this._cancelTimers();
    this._resetState();
    this._emit('statusChange', this.getStatus());

    if (wasOnline) {
      var url = this._apiBase + '/' + encodeURIComponent(code);
      var headers = {};
      if (token) headers['X-Room-Token'] = token;
      return this._httpJson(url, 'POST', {
        action: 'leave',
        playerId: playerId,
        roomToken: token
      }, headers).catch(function () {
        return { ok: true, left: true };
      });
    }
    return Promise.resolve({ ok: true, left: true });
  };

  MultiplayerSession.prototype.leave = MultiplayerSession.prototype.leaveRoom;
  MultiplayerSession.prototype.disconnect = MultiplayerSession.prototype.leaveRoom;

  MultiplayerSession.prototype.closeRoom = function (explicitCode) {
    var code = normalizeRoomCode(explicitCode || this._roomCode);
    if (!code) return Promise.resolve({ ok: false, error: 'No room code to close' });
    var isCurrent = (this._connected && this._mode === 'online' && this._roomCode === code);
    var playerId = this._playerId;
    var token = isCurrent ? this._roomToken : '';

    if (isCurrent) {
      this._cancelTimers();
      this._resetState();
      this._emit('statusChange', this.getStatus());
    }

    var url = this._apiBase + '/' + encodeURIComponent(code);
    var headers = {};
    if (token) headers['X-Room-Token'] = token;
    return this._httpJson(url, 'POST', {
      action: 'close',
      playerId: playerId,
      roomToken: token
    }, headers).then(function (res) {
      if (!res.ok) {
        return { ok: false, status: res.status, error: (res.data && res.data.error) || 'Failed to close room' };
      }
      return { ok: true, closed: true, code: code };
    }).catch(function (err) {
      return { ok: false, error: err && err.message ? err.message : 'Network error closing room' };
    });
  };

  // ===========================================================================
  // Local Multi-Tab Mode (BroadcastChannel — preserved for local LAN / tests)
  // ===========================================================================

  MultiplayerSession.prototype._setupLocalChannel = function (roomName) {
    if (typeof BroadcastChannel === 'undefined') {
      return null;
    }
    var chName = 'openvoxel_mp_' + String(roomName || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    var bc = new BroadcastChannel(chName);
    var self = this;

    bc.onmessage = function (ev) {
      var msg = ev && ev.data;
      if (!msg || typeof msg !== 'object' || msg.from === self._playerId) return;

      if (msg.type === 'hello') {
        var peerObj = {
          playerId: msg.from,
          peerId: msg.from,
          name: cleanStr(msg.name, 'Player', 32),
          role: msg.role || 'guest',
          dimension: normalizeDim(msg.dimension),
          skin: sanitizeSkin(msg.skin),
          x: 0, y: 72, z: 0, yaw: 0, pitch: 0
        };
        self._reconcilePeers(self._getPeerSnapshotWith(peerObj));
        if (self._isHost) {
          var ws = null;
          if (self._worldStateProvider) {
            try { ws = self._worldStateProvider(); } catch (_) {}
          }
          bc.postMessage({
            type: 'welcome',
            from: self._playerId,
            to: msg.from,
            hostName: self._playerName,
            seed: ws && ws.seed !== undefined ? normalizeSeedInt(ws.seed) : self._seedInt,
            seedInt: ws && ws.seed !== undefined ? normalizeSeedInt(ws.seed) : self._seedInt,
            worldMode: (ws && ws.worldMode) || self._worldMode,
            gameMode: (ws && ws.gameMode) || self._gameMode,
            dimension: (ws && ws.dimension) || self._dimension,
            dayTime: (ws && typeof ws.dayTime === 'number') ? ws.dayTime : self._worldTime,
            weather: (ws && ws.weather) || self._weather,
            modifications: ws && ws.modifications ? ws.modifications : null,
            blocks: self._localBlockLog.slice()
          });
        }
      } else if (msg.type === 'welcome' && (!msg.to || msg.to === self._playerId)) {
        self._seedInt = normalizeSeedInt(msg.seedInt !== undefined ? msg.seedInt : msg.seed);
        if (msg.worldMode) self._worldMode = msg.worldMode;
        if (msg.gameMode) self._gameMode = msg.gameMode;
        if (msg.dimension) self._dimension = normalizeDim(msg.dimension);
        self._hostId = msg.from;
        self._hostName = cleanStr(msg.hostName, 'Host', 32);
        self._reconcilePeers(self._getPeerSnapshotWith({
          playerId: msg.from,
          peerId: msg.from,
          name: self._hostName,
          role: 'host',
          dimension: self._dimension,
          skin: 'steve',
          x: 0, y: 72, z: 0, yaw: 0, pitch: 0
        }));
        self._emit('welcome', msg);
      } else if (msg.type === 'state') {
        var existing = self._peers.get(msg.from);
        var updated = {
          playerId: msg.from,
          peerId: msg.from,
          name: cleanStr(msg.name || (existing && existing.name), 'Player', 32),
          role: (existing && existing.role) || (msg.from === self._hostId ? 'host' : 'guest'),
          dimension: normalizeDim(msg.dimension),
          skin: sanitizeSkin(msg.skin || (existing && existing.skin) || 'steve'),
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 72,
          z: Number(msg.z) || 0,
          yaw: Number(msg.yaw) || 0,
          pitch: Number(msg.pitch) || 0,
          vx: Number(msg.vx) || 0,
          vy: Number(msg.vy) || 0,
          vz: Number(msg.vz) || 0,
          swinging: Boolean(msg.swinging),
          sneaking: Boolean(msg.sneaking),
          heldItem: msg.heldItem || ''
        };
        self._reconcilePeers(self._getPeerSnapshotWith(updated));
      } else if (msg.type === 'block') {
        if (!isValidBlockEdit(msg.x, msg.y, msg.z, msg.id)) return;
        var bDim = normalizeDim(msg.dim || msg.dimension);
        var bMeta = Number.isFinite(Number(msg.meta)) ? ((Number(msg.meta) | 0) & 255) : 0;
        if (self._isHost && self._localBlockLog.length < MAX_LOCAL_BLOCK_EDIT_LOG) {
          self._localBlockLog.push({ dim: bDim, x: msg.x | 0, y: msg.y | 0, z: msg.z | 0, id: msg.id | 0, meta: bMeta });
        }
        self._emit('blockEdit', {
          dim: bDim, dimension: bDim,
          x: msg.x | 0, y: msg.y | 0, z: msg.z | 0,
          id: msg.id | 0, meta: bMeta, from: msg.from
        });
      } else if (msg.type === 'chat') {
        if (isSenderBlocked(msg.name)) return;
        var f = filterChatText(msg.text);
        if (!f.ok || !f.text) return;
        self._emit('chat', {
          peerId: msg.from,
          playerId: msg.from,
          name: cleanStr(msg.name, 'Player', 32),
          text: f.text,
          ts: msg.ts || nowMs()
        });
      } else if (msg.type === 'dm' && (!msg.to || msg.to === self._playerId)) {
        if (isSenderBlocked(msg.name)) return;
        var dmf = filterChatText(msg.text);
        if (!dmf.ok || !dmf.text) return;
        var localDmSender = cleanStr(msg.name, 'Player', 32);
        self._emit('dm', {
          id: msg.id || genId('dm'),
          from: localDmSender,
          name: localDmSender,
          fromPeerId: msg.from,
          fromName: localDmSender,
          toPeerId: self._playerId,
          text: dmf.text,
          body: dmf.text,
          ts: msg.ts || nowMs()
        });
      } else if (msg.type === 'leave') {
        if (self._peers.has(msg.from)) {
          var leftPeer = self._peers.get(msg.from);
          self._peers.delete(msg.from);
          self._emit('peerChange', { type: 'leave', peerId: msg.from, playerId: msg.from, name: leftPeer.name, status: self.getStatus() });
        }
      }
    };

    return bc;
  };

  MultiplayerSession.prototype._getPeerSnapshotWith = function (overridePeer) {
    var list = [];
    var replaced = false;
    this._peers.forEach(function (p) {
      if (overridePeer && p.playerId === overridePeer.playerId) {
        list.push(overridePeer);
        replaced = true;
      } else {
        list.push(p);
      }
    });
    if (overridePeer && !replaced) list.push(overridePeer);
    return list;
  };

  MultiplayerSession.prototype.hostLocal = function (roomName, playerName, worldStateProvider) {
    if (this._connected) this.leaveRoom();
    this._cancelTimers();
    this._resetState();

    var rName = cleanStr(roomName, 'local-room', 48);
    var pName = cleanStr(playerName, 'Host', 32);
    var bc = this._setupLocalChannel(rName);
    if (!bc) {
      return { ok: false, error: 'BroadcastChannel is unavailable in this environment' };
    }

    this._bc = bc;
    this._connected = true;
    this._mode = 'local';
    this._isHost = true;
    this._isOwner = true;
    this._hostId = this._playerId;
    this._hostName = pName;
    this._playerName = pName;
    this._roomCode = normalizeRoomCode(rName) || 'LOCAL';
    this._roomName = rName;
    this._worldName = rName;
    this._statusText = 'hosting_local';
    this._worldStateProvider = typeof worldStateProvider === 'function' ? worldStateProvider : null;

    if (this._worldStateProvider) {
      try {
        var ws = this._worldStateProvider();
        if (ws && ws.seed !== undefined) this._seedInt = normalizeSeedInt(ws.seed);
        if (ws && ws.worldMode) this._worldMode = ws.worldMode;
      } catch (_) {}
    }

    var self = this;
    this._localBroadcastTimer = setInterval(function () {
      if (!self._bc || !self._connected) return;
      try {
        self._bc.postMessage({
          type: 'state',
          from: self._playerId,
          name: self._playerName,
          skin: self._skin,
          dimension: self._localState.dimension,
          x: self._localState.x,
          y: self._localState.y,
          z: self._localState.z,
          yaw: self._localState.yaw,
          pitch: self._localState.pitch,
          vx: self._localState.vx,
          vy: self._localState.vy,
          vz: self._localState.vz,
          swinging: self._localState.swinging,
          sneaking: self._localState.sneaking,
          heldItem: self._localState.heldItem
        });
      } catch (_) {}
    }, 100);

    bc.postMessage({ type: 'hello', from: this._playerId, name: pName, role: 'host', skin: this._skin, dimension: this._dimension });
    this._emit('statusChange', this.getStatus());
    return { ok: true, mode: 'local', role: 'host', roomName: rName, peerId: this._playerId, playerId: this._playerId };
  };

  MultiplayerSession.prototype.joinLocal = function (roomName, playerName) {
    if (this._connected) this.leaveRoom();
    this._cancelTimers();
    this._resetState();

    var rName = cleanStr(roomName, 'local-room', 48);
    var pName = cleanStr(playerName, 'Player', 32);
    var bc = this._setupLocalChannel(rName);
    if (!bc) {
      return { ok: false, error: 'BroadcastChannel is unavailable in this environment' };
    }

    this._bc = bc;
    this._connected = true;
    this._mode = 'local';
    this._isHost = false;
    this._isOwner = false;
    this._playerName = pName;
    this._roomCode = normalizeRoomCode(rName) || 'LOCAL';
    this._roomName = rName;
    this._worldName = rName;
    this._statusText = 'connected_local';

    var self = this;
    this._localBroadcastTimer = setInterval(function () {
      if (!self._bc || !self._connected) return;
      try {
        self._bc.postMessage({
          type: 'state',
          from: self._playerId,
          name: self._playerName,
          skin: self._skin,
          dimension: self._localState.dimension,
          x: self._localState.x,
          y: self._localState.y,
          z: self._localState.z,
          yaw: self._localState.yaw,
          pitch: self._localState.pitch,
          vx: self._localState.vx,
          vy: self._localState.vy,
          vz: self._localState.vz,
          swinging: self._localState.swinging,
          sneaking: self._localState.sneaking,
          heldItem: self._localState.heldItem
        });
      } catch (_) {}
    }, 100);

    bc.postMessage({ type: 'hello', from: this._playerId, name: pName, role: 'guest', skin: this._skin, dimension: this._dimension });
    this._emit('statusChange', this.getStatus());
    return { ok: true, mode: 'local', role: 'guest', roomName: rName, peerId: this._playerId, playerId: this._playerId };
  };

  // ===========================================================================
  // Realtime Actions: Block Edits, Chat, DMs, Cosmetics, Emotes, Minigames
  // ===========================================================================

  MultiplayerSession.prototype.sendBlockEdit = function (dim, x, y, z, id, meta) {
    if (!this._connected) return false;
    // Allow 4/5-arg legacy signature (x, y, z, id, meta) if first arg is numeric
    if (typeof dim === 'number') {
      meta = id;
      id = z;
      z = y;
      y = x;
      x = dim;
      dim = this._dimension || 'overworld';
    }
    var ix = Math.floor(Number(x));
    var iy = Math.floor(Number(y));
    var iz = Math.floor(Number(z));
    var bid = Math.floor(Number(id));
    if (!isValidBlockEdit(ix, iy, iz, bid)) return false;

    var targetDim = normalizeDim(dim);
    var bMeta = Number.isFinite(Number(meta)) ? ((Number(meta) | 0) & 255) : 0;

    if (this._mode === 'local' && this._bc) {
      if (this._isHost && this._localBlockLog.length < MAX_LOCAL_BLOCK_EDIT_LOG) {
        this._localBlockLog.push({ dim: targetDim, x: ix, y: iy, z: iz, id: bid, meta: bMeta });
      }
      try {
        this._bc.postMessage({
          type: 'block',
          from: this._playerId,
          dim: targetDim,
          x: ix, y: iy, z: iz,
          id: bid, meta: bMeta
        });
      } catch (_) {}
      return true;
    }

    var key = targetDim + ':' + ix + ':' + iy + ':' + iz;
    var existing = this._pendingBlockKeys[key];
    if (existing) {
      existing.id = bid;
      existing.meta = bMeta;
    } else {
      var entry = { dim: targetDim, x: ix, y: iy, z: iz, id: bid, meta: bMeta };
      this._pendingBlockKeys[key] = entry;
      this._pendingBlocks.push(entry);
    }
    this._requestFlush();
    return true;
  };

  MultiplayerSession.prototype.sendBlockChange = MultiplayerSession.prototype.sendBlockEdit;

  MultiplayerSession.prototype.sendChat = function (text) {
    if (!this._connected) return false;
    var filtered = filterChatText(text);
    if (!filtered.ok || !filtered.text) return false;
    var cleanText = filtered.text;
    var ts = nowMs();

    if (this._mode === 'local' && this._bc) {
      try {
        this._bc.postMessage({
          type: 'chat',
          from: this._playerId,
          name: this._playerName,
          text: cleanText,
          ts: ts
        });
      } catch (_) {}
      return true;
    }

    this._pendingEvents.push({
      type: 'chat',
      payload: { text: cleanText, name: this._playerName, ts: ts }
    });
    this._requestFlush();
    return true;
  };

  MultiplayerSession.prototype.sendDirectMessage = function (targetPeerId, text) {
    if (!this._connected || !targetPeerId) return { ok: false, error: 'Not connected' };
    var filtered = filterChatText(text);
    if (!filtered.ok || !filtered.text) return { ok: false, error: 'Message blocked by chat filter' };
    var cleanText = filtered.text;
    var ts = nowMs();
    var dmId = 'dm_' + this._playerId + '_' + ts + '_' + Math.floor(Math.random() * 10000);

    if (this._mode === 'local' && this._bc) {
      try {
        this._bc.postMessage({
          type: 'dm',
          id: dmId,
          from: this._playerId,
          to: String(targetPeerId),
          name: this._playerName,
          text: cleanText,
          ts: ts
        });
      } catch (_) {}
      return { ok: true, id: dmId, to: String(targetPeerId), text: cleanText, ts: ts };
    }

    this._pendingEvents.push({
      type: 'dm',
      targetId: String(targetPeerId),
      payload: { id: dmId, to: String(targetPeerId), fromName: this._playerName, text: cleanText, ts: ts }
    });
    this._requestFlush();
    return { ok: true, id: dmId, to: String(targetPeerId), text: cleanText, ts: ts };
  };

  MultiplayerSession.prototype.broadcastCosmetics = function (skin, cosmetics) {
    this._skin = sanitizeSkin(skin);
    this._cosmetics = sanitizeCosmetics(cosmetics);
    this._dirtyProfile = true;
    if (this._connected && this._mode === 'online') {
      this._requestFlush();
    }
    return true;
  };

  MultiplayerSession.prototype.broadcastEmote = function (emoteId) {
    if (!this._connected) return false;
    var clean = cleanStr(emoteId, '', 32);
    if (!clean) return false;
    this._pendingEvents.push({ type: 'emote', payload: { emoteId: clean } });
    this._requestFlush();
    return true;
  };

  MultiplayerSession.prototype.broadcastMinigame = function (subType, data) {
    if (!this._connected) return false;
    var clean = cleanStr(subType, '', 32);
    if (!clean) return false;
    this._pendingEvents.push({
      type: 'minigame',
      payload: { subType: clean, data: (data && typeof data === 'object') ? data : {} }
    });
    this._requestFlush();
    return true;
  };

  MultiplayerSession.prototype.sendCombat = function (targetId, damage, knockback) {
    if (!this._connected || !targetId) return false;
    this._pendingEvents.push({
      type: 'combat',
      payload: {
        targetId: String(targetId).slice(0, 64),
        damage: Math.max(0, Math.min(100, Number(damage) || 0)),
        knockback: knockback || null
      }
    });
    this._requestFlush();
    return true;
  };

  // ===========================================================================
  // 60fps Tick & Smooth Remote Player Interpolation
  // ===========================================================================

  MultiplayerSession.prototype.tick = function (dt, player, world) {
    var clampedDt = Math.max(0.001, Math.min(0.1, Number(dt) || 0.016));

    // Capture latest local player state for next sync tick
    if (player) {
      var pos = player.position || player.pos || player;
      var px = Number(pos.x !== undefined ? pos.x : (Array.isArray(pos) ? pos[0] : 0)) || 0;
      var py = Number(pos.y !== undefined ? pos.y : (Array.isArray(pos) ? pos[1] : 72)) || 72;
      var pz = Number(pos.z !== undefined ? pos.z : (Array.isArray(pos) ? pos[2] : 0)) || 0;
      var vel = player.velocity || player.vel || {};
      var vx = Number(vel.x !== undefined ? vel.x : (player.vx || 0)) || 0;
      var vy = Number(vel.y !== undefined ? vel.y : (player.vy || 0)) || 0;
      var vz = Number(vel.z !== undefined ? vel.z : (player.vz || 0)) || 0;
      var speedSq = vx * vx + vz * vz;
      var sneaking = Boolean(player.sneaking || player.crouching);
      var sprinting = Boolean(player.sprinting);
      var anim = sneaking ? 'sneak' : (sprinting && speedSq > 1 ? 'sprint' : (speedSq > 0.08 ? 'walk' : 'idle'));

      this._localState.x = px;
      this._localState.y = py;
      this._localState.z = pz;
      this._localState.yaw = Number(player.yaw) || 0;
      this._localState.pitch = Number(player.pitch) || 0;
      this._localState.vx = vx;
      this._localState.vy = vy;
      this._localState.vz = vz;
      this._localState.anim = anim;
      this._localState.heldItem = resolveHeldItemName(player);
      this._localState.swinging = Boolean(player.swinging || (player.swingProgress && player.swingProgress > 0));
      this._localState.sneaking = sneaking;
      if (world && world.dimension) {
        this._localState.dimension = normalizeDim(world.dimension);
      }
    }

    // Track host world clock/weather for sync
    if (this._isHost && world) {
      if (typeof world.dayTime === 'number' && isFinite(world.dayTime)) {
        this._worldTime = world.dayTime;
      }
      if (typeof world.dayCount === 'number' && isFinite(world.dayCount)) {
        this._dayCount = world.dayCount;
      }
      if (world.weather) {
        this._weather = String(world.weather);
      }
    }

    // Smooth 60fps interpolation for every remote player
    // Uses velocity-guided exponential smoothing; leaves limbSwing/limbSwingAmount unset so renderer.js animates stride natively!
    var posAlpha = 1 - Math.exp(-14 * clampedDt);
    var rotAlpha = 1 - Math.exp(-16 * clampedDt);
    var now = nowMs();

    this._peers.forEach(function (peer) {
      var ageSec = Math.min(0.22, Math.max(0, (now - peer.lastUpdateAt) / 1000));
      var leadX = peer.targetX + peer.vx * ageSec * 0.55;
      var leadY = peer.targetY + peer.vy * ageSec * 0.35;
      var leadZ = peer.targetZ + peer.vz * ageSec * 0.55;

      peer.x += (leadX - peer.x) * posAlpha;
      peer.y += (leadY - peer.y) * posAlpha;
      peer.z += (leadZ - peer.z) * posAlpha;

      peer.yaw = lerpAngle(peer.yaw, peer.targetYaw, rotAlpha);
      peer.pitch += (peer.targetPitch - peer.pitch) * rotAlpha;
      peer.headYaw = peer.yaw;
      peer.bodyYaw = lerpAngle(peer.bodyYaw, peer.yaw, rotAlpha * 0.65);

      if (peer.swinging) {
        peer.swingProgress = (peer.swingProgress + clampedDt * 4.5) % 1;
      } else {
        peer.swingProgress = Math.max(0, peer.swingProgress - clampedDt * 6);
      }

      if (peer.emote && peer.emoteUntil && now > peer.emoteUntil) {
        peer.emote = '';
        peer.emoteUntil = 0;
      }
    });
  };

  // ===========================================================================
  // State Queries & Event Subscriptions
  // ===========================================================================

  MultiplayerSession.prototype.isConnected = function () {
    return Boolean(this._connected);
  };

  MultiplayerSession.prototype.isHost = function () {
    return Boolean(this._connected && this._isHost);
  };

  MultiplayerSession.prototype.isOwner = function () {
    return Boolean(this._connected && this._isOwner);
  };

  MultiplayerSession.prototype.getPeerId = function () {
    return this._playerId;
  };

  MultiplayerSession.prototype.getPlayerId = function () {
    return this._playerId;
  };

  MultiplayerSession.prototype.getRoomCode = function () {
    return this._roomCode;
  };

  MultiplayerSession.prototype.getRemotePlayers = function (dimension) {
    var filterDim = dimension ? normalizeDim(dimension) : '';
    var out = [];
    this._peers.forEach(function (peer) {
      if (filterDim && peer.dimension !== filterDim) return;
      out.push(peer);
    });
    return out;
  };

  MultiplayerSession.prototype.getPeerList = function () {
    var out = [];
    this._peers.forEach(function (p) {
      out.push({
        peerId: p.playerId,
        playerId: p.playerId,
        userId: p.userId || '',
        name: p.name,
        role: p.role,
        skin: p.skin,
        dimension: p.dimension
      });
    });
    return out;
  };

  MultiplayerSession.prototype.findPeerByName = function (name) {
    var target = String(name || '').trim().toLowerCase();
    if (!target) return null;
    var found = null;
    this._peers.forEach(function (p) {
      if (!found && String(p.name || '').trim().toLowerCase() === target) {
        found = {
          peerId: p.playerId,
          playerId: p.playerId,
          userId: p.userId || '',
          name: p.name,
          role: p.role,
          skin: p.skin,
          dimension: p.dimension
        };
      }
    });
    return found;
  };

  MultiplayerSession.prototype.getStatus = function () {
    var peers = this.getPeerList();
    return {
      connected: Boolean(this._connected),
      mode: this._mode,
      role: this._connected ? (this._isHost ? 'host' : 'guest') : 'offline',
      isHost: Boolean(this._connected && this._isHost),
      isOwner: Boolean(this._connected && this._isOwner),
      roomCode: this._roomCode,
      code: this._roomCode,
      roomName: this._roomName,
      worldName: this._worldName,
      playerId: this._playerId,
      peerId: this._playerId,
      playerName: this._playerName,
      hostId: this._hostId,
      hostName: this._hostName,
      ownerUserId: this._ownerUserId,
      peerCount: peers.length,
      playerCount: this._connected ? (peers.length + 1) : 0,
      maxPlayers: this._maxPlayers,
      seedInt: this._seedInt,
      seed: String(this._seedInt),
      worldMode: this._worldMode,
      gameMode: this._gameMode,
      dimension: this._dimension,
      visibility: this._visibility,
      worldFingerprint: this._worldFingerprint,
      transport: this._mode === 'online' ? 'server_v2' : (this._mode === 'local' ? 'broadcast' : 'none'),
      status: this._statusText,
      seq: this._seq,
      lastError: this._lastError,
      players: peers
    };
  };

  // Event registration helpers
  MultiplayerSession.prototype.onBlockEdit = function (fn) { return this._subscribe('blockEdit', fn); };
  MultiplayerSession.prototype.onBlockChange = function (fn) { return this._subscribe('blockEdit', fn); };
  MultiplayerSession.prototype.onChat = function (fn) { return this._subscribe('chat', fn); };
  MultiplayerSession.prototype.onDirectMessage = function (fn) { return this._subscribe('dm', fn); };
  MultiplayerSession.prototype.onPeerChange = function (fn) { return this._subscribe('peerChange', fn); };
  MultiplayerSession.prototype.onWelcome = function (fn) { return this._subscribe('welcome', fn); };
  MultiplayerSession.prototype.onRoomClosed = function (fn) { return this._subscribe('roomClosed', fn); };
  MultiplayerSession.prototype.onCosmetics = function (fn) { return this._subscribe('cosmetics', fn); };
  MultiplayerSession.prototype.onEmote = function (fn) { return this._subscribe('emote', fn); };
  MultiplayerSession.prototype.onMinigame = function (fn) { return this._subscribe('minigame', fn); };
  MultiplayerSession.prototype.onCombat = function (fn) { return this._subscribe('combat', fn); };
  MultiplayerSession.prototype.onStatusChange = function (fn) { return this._subscribe('statusChange', fn); };

  // Voice chat integration hooks (clean no-ops in server-v2 mode)
  MultiplayerSession.prototype.onRemoteAudioStream = function (fn) { return this._subscribe('remoteAudio', fn); };
  MultiplayerSession.prototype.setLocalAudioStream = function () { return false; };

  // Expose singleton + factory
  var defaultSession = new MultiplayerSession();

  var facade = {
    version: 2,
    createSession: function (opts) { return new MultiplayerSession(opts); },
    setApiBase: function (url) { return defaultSession.setApiBase(url); },
    getApiBase: function () { return defaultSession.getApiBase(); },
    hostOnlineRoom: function (opts, provider) { return defaultSession.hostOnlineRoom(opts, provider); },
    host: function (opts, provider) { return defaultSession.hostOnlineRoom(opts, provider); },
    joinOnlineRoom: function (code, opts) { return defaultSession.joinOnlineRoom(code, opts); },
    join: function (code, opts) { return defaultSession.joinOnlineRoom(code, opts); },
    leaveRoom: function () { return defaultSession.leaveRoom(); },
    leave: function () { return defaultSession.leaveRoom(); },
    disconnect: function () { return defaultSession.leaveRoom(); },
    closeRoom: function (code) { return defaultSession.closeRoom(code); },
    listOnlineRooms: function (opts) { return defaultSession.listOnlineRooms(opts); },
    listRooms: function (opts) { return defaultSession.listOnlineRooms(opts); },
    listPublicRooms: function (opts) { return defaultSession.listOnlineRooms(opts); },
    quickMatch: function (opts) { return defaultSession.quickMatch(opts); },
    getRoomInfo: function (code) { return defaultSession.getRoomInfo(code); },
    hostLocal: function (r, p, w) { return defaultSession.hostLocal(r, p, w); },
    joinLocal: function (r, p) { return defaultSession.joinLocal(r, p); },
    sendBlockEdit: function (d, x, y, z, id, m) { return defaultSession.sendBlockEdit(d, x, y, z, id, m); },
    sendBlockChange: function (d, x, y, z, id, m) { return defaultSession.sendBlockEdit(d, x, y, z, id, m); },
    sendChat: function (t) { return defaultSession.sendChat(t); },
    sendDirectMessage: function (to, t) { return defaultSession.sendDirectMessage(to, t); },
    broadcastCosmetics: function (s, c) { return defaultSession.broadcastCosmetics(s, c); },
    broadcastEmote: function (e) { return defaultSession.broadcastEmote(e); },
    broadcastMinigame: function (s, d) { return defaultSession.broadcastMinigame(s, d); },
    sendCombat: function (t, dmg, kb) { return defaultSession.sendCombat(t, dmg, kb); },
    tick: function (dt, p, w) { return defaultSession.tick(dt, p, w); },
    isConnected: function () { return defaultSession.isConnected(); },
    isHost: function () { return defaultSession.isHost(); },
    isOwner: function () { return defaultSession.isOwner(); },
    getPeerId: function () { return defaultSession.getPeerId(); },
    getPlayerId: function () { return defaultSession.getPlayerId(); },
    getRoomCode: function () { return defaultSession.getRoomCode(); },
    getRemotePlayers: function (d) { return defaultSession.getRemotePlayers(d); },
    getPeerList: function () { return defaultSession.getPeerList(); },
    findPeerByName: function (n) { return defaultSession.findPeerByName(n); },
    getStatus: function () { return defaultSession.getStatus(); },
    onBlockEdit: function (fn) { return defaultSession.onBlockEdit(fn); },
    onBlockChange: function (fn) { return defaultSession.onBlockEdit(fn); },
    onChat: function (fn) { return defaultSession.onChat(fn); },
    onDirectMessage: function (fn) { return defaultSession.onDirectMessage(fn); },
    onPeerChange: function (fn) { return defaultSession.onPeerChange(fn); },
    onWelcome: function (fn) { return defaultSession.onWelcome(fn); },
    onRoomClosed: function (fn) { return defaultSession.onRoomClosed(fn); },
    onCosmetics: function (fn) { return defaultSession.onCosmetics(fn); },
    onEmote: function (fn) { return defaultSession.onEmote(fn); },
    onMinigame: function (fn) { return defaultSession.onMinigame(fn); },
    onCombat: function (fn) { return defaultSession.onCombat(fn); },
    onStatusChange: function (fn) { return defaultSession.onStatusChange(fn); },
    onRemoteAudioStream: function (fn) { return defaultSession.onRemoteAudioStream(fn); },
    setLocalAudioStream: function (s) { return defaultSession.setLocalAudioStream(s); },
    _defaultSession: defaultSession
  };

  Object.defineProperty(facade, 'roomCode', {
    enumerable: true,
    get: function () { return defaultSession.getRoomCode(); }
  });
  Object.defineProperty(facade, 'players', {
    enumerable: true,
    get: function () { return defaultSession.getPeerList(); }
  });

  MC.Multiplayer = facade;
  if (typeof window !== 'undefined') {
    window.MC = window.MC || MC;
    window.MC.Multiplayer = facade;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.MC = globalThis.MC || MC;
    globalThis.MC.Multiplayer = facade;
  }
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
