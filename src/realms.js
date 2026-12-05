(function (MC) {
  'use strict';

  var DEFAULT_LEASE_TTL_MS = 45000;
  var DEFAULT_HEARTBEAT_MS = 15000;
  var DEFAULT_DELTA_FLUSH_MS = 3000;
  var DEFAULT_GUEST_POLL_MS = 12000;
  var DEFAULT_CHECKPOINT_MS = 5 * 60 * 1000;
  var DEFAULT_CHECKPOINT_DELTA_THRESHOLD = 120;
  var RATE_LIMIT_BASE_MS = 1000;
  var RATE_LIMIT_MAX_MS = 8000;
  var MAX_BATCH_AUTO_FLUSH = 64;
  var MAX_PENDING_QUEUE = 1024;
  var MODAL_ID = 'ov-realms-modal';
  var STYLE_ID = 'ov-realms-styles';

  // ---------------------------------------------------------------------------
  // Configuration & Active Session State
  // ---------------------------------------------------------------------------

  var config = {
    apiBase: '',
    fetchFn: null,
    getAuthToken: null,
    getUser: null,
    multiplayer: null,
    onLoadRealmWorld: null,
    onApplyDelta: null,
    getWorldSnapshot: null,
    onPlayRealm: null,
    leaseTtlMs: DEFAULT_LEASE_TTL_MS,
    heartbeatMs: DEFAULT_HEARTBEAT_MS,
    deltaFlushMs: DEFAULT_DELTA_FLUSH_MS,
    guestPollMs: DEFAULT_GUEST_POLL_MS,
    checkpointMs: DEFAULT_CHECKPOINT_MS,
    checkpointDeltaThreshold: DEFAULT_CHECKPOINT_DELTA_THRESHOLD
  };

  var session = {
    active: false,
    realmId: null,
    realm: null,
    members: [],
    myRole: '',
    isHost: false,
    hostLeaseToken: '',
    hostInfo: null,
    roomCode: '',
    lastSeq: 0,
    deltasSinceCheckpoint: 0,
    pendingOps: [],
    flushing: false,
    handoffInProgress: false,
    heartbeatTimer: null,
    flushTimer: null,
    pollTimer: null,
    checkpointTimer: null,
    unloadBound: false,
    lastHostSeenAt: 0,
    mpBlockUnsub: null,
    rateLimitHits: 0,
    rateLimitUntilMs: 0,
    lastRateLimitDelayMs: 0
  };

  var stateListeners = [];
  var handoffListeners = [];
  var deltaListeners = [];

  var uiState = {
    open: false,
    loading: false,
    tab: 'mine', // 'mine' | 'public' | 'create'
    myRealms: [],
    publicRealms: [],
    selectedRealmId: null,
    selectedDetail: null,
    banner: null, // { type: 'ok'|'err'|'info', text: '' }
    confirmDeleteId: null
  };

  // ---------------------------------------------------------------------------
  // Environment & Escaping Helpers
  // ---------------------------------------------------------------------------

  function getGlobal() {
    if (typeof window !== 'undefined' && window) return window;
    if (typeof globalThis !== 'undefined' && globalThis) return globalThis;
    return {};
  }

  function getDocumentSafe() {
    var g = getGlobal();
    return g && g.document ? g.document : null;
  }

  function getFetchFn() {
    if (typeof config.fetchFn === 'function') return config.fetchFn;
    if (typeof fetch === 'function') return fetch;
    var g = getGlobal();
    if (g && typeof g.fetch === 'function') return g.fetch;
    return null;
  }

  function getMultiplayer() {
    if (config.multiplayer) return config.multiplayer;
    return MC.Multiplayer || null;
  }

  function getAuthToken() {
    if (typeof config.getAuthToken === 'function') {
      try {
        var t = config.getAuthToken();
        if (t) return t;
      } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.getToken === 'function') {
      return MC.Platform.getToken() || null;
    }
    return null;
  }

  function getCurrentUser() {
    if (typeof config.getUser === 'function') {
      try {
        return config.getUser() || null;
      } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.getUser === 'function') {
      var u = MC.Platform.getUser();
      if (u && !u.offline) return u;
    }
    return null;
  }

  function escHtml(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/`/g, '&#96;');
  }

  function safeJsonParse(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    try {
      return JSON.parse(raw, function (key, value) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          return undefined;
        }
        return value;
      });
    } catch (_) {
      return fallback;
    }
  }

  function emitStateChange() {
    var snap = getActiveSession();
    var list = stateListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](snap); } catch (_) {}
    }
  }

  function emitHandoff(evt) {
    var list = handoffListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](evt); } catch (_) {}
    }
  }

  function emitDelta(op, meta) {
    var list = deltaListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](op, meta); } catch (_) {}
    }
  }

  // ---------------------------------------------------------------------------
  // HTTP API Transport
  // ---------------------------------------------------------------------------

  function parseRetryAfterMs(headers) {
    if (!headers || typeof headers.get !== 'function') return 0;
    var raw = headers.get('Retry-After') || headers.get('retry-after');
    if (!raw) return 0;
    var trimmed = String(raw).trim();
    if (!trimmed) return 0;
    var secs = Number(trimmed);
    if (isFinite(secs) && secs > 0) {
      return Math.min(RATE_LIMIT_MAX_MS, Math.max(RATE_LIMIT_BASE_MS, Math.ceil(secs * 1000)));
    }
    var dateMs = Date.parse(trimmed);
    if (isFinite(dateMs)) {
      var delta = dateMs - Date.now();
      if (delta > 0) {
        return Math.min(RATE_LIMIT_MAX_MS, Math.max(RATE_LIMIT_BASE_MS, delta));
      }
    }
    return 0;
  }

  function recordRateLimit(retryAfterMs) {
    session.rateLimitHits = Math.min(8, (session.rateLimitHits || 0) + 1);
    var expDelay = Math.min(RATE_LIMIT_MAX_MS, RATE_LIMIT_BASE_MS * Math.pow(2, session.rateLimitHits - 1));
    var delay = (typeof retryAfterMs === 'number' && isFinite(retryAfterMs) && retryAfterMs > 0)
      ? Math.min(RATE_LIMIT_MAX_MS, Math.max(RATE_LIMIT_BASE_MS, retryAfterMs))
      : expDelay;
    session.lastRateLimitDelayMs = delay;
    var until = Date.now() + delay;
    if (until > session.rateLimitUntilMs) {
      session.rateLimitUntilMs = until;
    }
    return delay;
  }

  function clearRateLimit() {
    session.rateLimitHits = 0;
    session.rateLimitUntilMs = 0;
    session.lastRateLimitDelayMs = 0;
  }

  function isRateLimitedNow() {
    return session.rateLimitUntilMs > Date.now();
  }

  function apiRequest(path, opts) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({ ok: false, networkError: true, status: 0, error: 'fetch unavailable' });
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
    if (cfg.leaseToken) {
      headers['X-Realm-Lease-Token'] = cfg.leaseToken;
    }

    var url = (config.apiBase || '') + path;
    var fetchOpts = {
      method: cfg.method || 'GET',
      headers: headers,
      credentials: 'same-origin'
    };
    if (cfg.body !== undefined) {
      fetchOpts.body = JSON.stringify(cfg.body);
    }
    if (cfg.keepalive) {
      fetchOpts.keepalive = true;
    }

    return fetchFn(url, fetchOpts).then(function (resp) {
      var status = resp.status;
      var retryAfterMs = status === 429 ? parseRetryAfterMs(resp.headers) : 0;
      return resp.text().then(function (txt) {
        var json = txt ? safeJsonParse(txt, null) : null;
        if (status === 429) {
          var backoffMs = recordRateLimit(retryAfterMs);
          return Object.assign({
            ok: false,
            status: 429,
            rateLimited: true,
            retryAfterMs: backoffMs,
            networkError: false,
            error: 'Rate limited; backing off'
          }, (json && typeof json === 'object') ? json : {});
        }
        if (resp.ok) {
          clearRateLimit();
        }
        if (!json || typeof json !== 'object') {
          return {
            ok: false,
            networkError: status >= 500 || status === 0,
            status: status,
            error: 'Invalid server response'
          };
        }
        return Object.assign({ status: status, networkError: false }, json);
      });
    }).catch(function (err) {
      return {
        ok: false,
        networkError: true,
        status: 0,
        error: err && err.message ? err.message : 'Network error'
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Full Realms REST API Client
  // ---------------------------------------------------------------------------

  function list() {
    return apiRequest('/api/realms', { method: 'GET' });
  }

  function create(opts) {
    var o = opts || {};
    var payload = {
      action: 'create',
      name: o.name,
      seed: o.seed,
      mode: o.mode || o.gameMode || 'survival',
      visibility: o.visibility || 'private',
      maxPlayers: o.maxPlayers
    };
    if (o.snapshot !== undefined) payload.snapshot = o.snapshot;
    if (o.encoding) payload.encoding = o.encoding;
    return apiRequest('/api/realms', { method: 'POST', body: payload });
  }

  function joinByCode(inviteCode) {
    return apiRequest('/api/realms', {
      method: 'POST',
      body: {
        action: 'join_code',
        inviteCode: String(inviteCode || '').trim()
      }
    });
  }

  function get(realmId, opts) {
    var o = opts || {};
    var q = [];
    if (o.sinceSeq !== undefined && Number(o.sinceSeq) > 0) {
      q.push('sinceSeq=' + encodeURIComponent(String(Math.floor(Number(o.sinceSeq)))));
    }
    if (o.includeSnapshot === false) {
      q.push('includeSnapshot=0');
    }
    var qs = q.length ? ('?' + q.join('&')) : '';
    return apiRequest('/api/realms/' + encodeURIComponent(String(realmId || '')) + qs, {
      method: 'GET'
    });
  }

  function claimHost(realmId, opts) {
    var o = opts || {};
    var body = { action: 'claim_host' };
    if (o.roomCode) body.roomCode = o.roomCode;
    if (o.playerCount !== undefined) body.playerCount = o.playerCount;
    return apiRequest('/api/realms/' + encodeURIComponent(String(realmId || '')), {
      method: 'POST',
      leaseToken: o.leaseToken || '',
      body: body
    });
  }

  function heartbeat(realmId, opts) {
    var o = opts || {};
    var body = { action: 'heartbeat' };
    if (o.playerCount !== undefined) body.playerCount = o.playerCount;
    if (o.roomCode !== undefined) body.roomCode = o.roomCode;
    return apiRequest('/api/realms/' + encodeURIComponent(String(realmId || '')), {
      method: 'POST',
      leaseToken: o.leaseToken || session.hostLeaseToken || '',
      body: body
    });
  }

  function releaseHost(realmId, opts) {
    var o = opts || {};
    var body = { action: 'release_host' };
    if (Array.isArray(o.deltas) && o.deltas.length > 0) {
      body.ops = o.deltas;
    } else if (Array.isArray(o.ops) && o.ops.length > 0) {
      body.ops = o.ops;
    }
    return apiRequest('/api/realms/' + encodeURIComponent(String(realmId || '')), {
      method: 'POST',
      leaseToken: o.leaseToken || session.hostLeaseToken || '',
      keepalive: Boolean(o.keepalive),
      body: body
    });
  }

  function pushDeltas(realmId, ops) {
    return apiRequest('/api/realms/' + encodeURIComponent(String(realmId || '')), {
      method: 'POST',
      body: {
        action: 'append_deltas',
        ops: Array.isArray(ops) ? ops : []
      }
    });
  }

  function checkpoint(realmId, opts) {
    var o = opts || {};
    var body = {
      action: 'checkpoint',
      snapshot: o.snapshot
    };
    if (o.encoding) body.encoding = o.encoding;
    if (o.upToSeq !== undefined) body.upToSeq = o.upToSeq;
    return apiRequest('/api/realms/' + encodeURIComponent(String(realmId || '')), {
      method: 'POST',
      leaseToken: o.leaseToken || session.hostLeaseToken || '',
      body: body
    });
  }

  function manageMember(realmId, action, payload) {
    var body = Object.assign({}, payload || {}, { action: action });
    return apiRequest('/api/realms/' + encodeURIComponent(String(realmId || '')), {
      method: 'POST',
      body: body
    });
  }

  function deleteRealm(realmId) {
    return apiRequest('/api/realms/' + encodeURIComponent(String(realmId || '')), {
      method: 'DELETE'
    });
  }

  // ---------------------------------------------------------------------------
  // Delta Batching, Coalescing & Replay
  // ---------------------------------------------------------------------------

  function normalizeDeltaOp(op) {
    if (!op || typeof op !== 'object' || Array.isArray(op)) return null;
    var type = typeof op.type === 'string'
      ? op.type.trim().toLowerCase()
      : (op.x !== undefined && op.y !== undefined && op.z !== undefined ? 'block' : '');
    if (!type) return null;
    if (type === 'block') {
      var x = Math.floor(Number(op.x));
      var y = Math.floor(Number(op.y));
      var z = Math.floor(Number(op.z));
      var id = Math.floor(Number(op.id));
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(id)) {
        return null;
      }
      return {
        type: 'block',
        dim: typeof op.dim === 'string' && op.dim ? op.dim : 'overworld',
        x: x,
        y: y,
        z: z,
        id: id,
        meta: op.meta !== undefined ? (Math.floor(Number(op.meta)) & 255) : 0,
        ts: Date.now()
      };
    }
    return Object.assign({}, op, { type: type });
  }

  function queueDelta(rawOp) {
    if (!session.active || !session.realmId) return false;
    if (session.myRole !== 'owner' && session.myRole !== 'member') return false;
    var op = normalizeDeltaOp(rawOp);
    if (!op) return false;

    // Coalesce repeated block edits at identical coordinates within the current flush window
    if (op.type === 'block') {
      for (var i = session.pendingOps.length - 1; i >= 0; i--) {
        var existing = session.pendingOps[i];
        if (
          existing.type === 'block' &&
          existing.dim === op.dim &&
          existing.x === op.x &&
          existing.y === op.y &&
          existing.z === op.z
        ) {
          session.pendingOps[i] = op;
          if (session.pendingOps.length >= MAX_BATCH_AUTO_FLUSH) {
            flushDeltas();
          }
          return true;
        }
      }
    }

    if (session.pendingOps.length >= MAX_PENDING_QUEUE) {
      session.pendingOps.shift();
    }
    session.pendingOps.push(op);

    if (session.pendingOps.length >= MAX_BATCH_AUTO_FLUSH) {
      flushDeltas();
    }
    return true;
  }

  function queueBlockEdit(dim, x, y, z, id, meta) {
    return queueDelta({
      type: 'block',
      dim: dim || 'overworld',
      x: x,
      y: y,
      z: z,
      id: id,
      meta: meta || 0
    });
  }

  function flushDeltas() {
    if (!session.active || !session.realmId) {
      return Promise.resolve({ ok: true, flushed: 0 });
    }
    if (isRateLimitedNow()) {
      return Promise.resolve({ ok: false, rateLimited: true, flushed: 0 });
    }
    if (session.flushing || session.pendingOps.length === 0) {
      return Promise.resolve({ ok: true, flushed: 0 });
    }
    if (session.myRole !== 'owner' && session.myRole !== 'member') {
      session.pendingOps.length = 0;
      return Promise.resolve({ ok: false, error: 'Read-only visitor' });
    }

    session.flushing = true;
    var batch = session.pendingOps.splice(0, 256);
    var targetRealmId = session.realmId;

    return pushDeltas(targetRealmId, batch).then(function (res) {
      session.flushing = false;
      if (res && res.ok) {
        if (res.seq && Number(res.seq) > session.lastSeq) {
          session.lastSeq = Number(res.seq);
        }
        session.deltasSinceCheckpoint += batch.length;
        if (session.isHost && session.deltasSinceCheckpoint >= config.checkpointDeltaThreshold) {
          runAutoCheckpoint();
        }
        return { ok: true, flushed: batch.length, seq: res.seq };
      }
      // Re-queue failed batch at front so edits are preserved across transient hiccups
      if (session.active && session.realmId === targetRealmId && res && res.status !== 403 && res.status !== 400) {
        session.pendingOps = batch.concat(session.pendingOps).slice(0, MAX_PENDING_QUEUE);
      }
      return { ok: false, flushed: 0, error: (res && res.error) || 'Failed to flush deltas' };
    }).catch(function (err) {
      session.flushing = false;
      if (session.active && session.realmId === targetRealmId) {
        session.pendingOps = batch.concat(session.pendingOps).slice(0, MAX_PENDING_QUEUE);
      }
      return { ok: false, flushed: 0, error: err && err.message ? err.message : 'Flush error' };
    });
  }

  function applyDeltas(deltaRecords) {
    if (!Array.isArray(deltaRecords) || deltaRecords.length === 0) return 0;
    var sorted = deltaRecords.slice().sort(function (a, b) {
      return (Number(a.seq) || 0) - (Number(b.seq) || 0);
    });
    var appliedOps = 0;
    for (var i = 0; i < sorted.length; i++) {
      var rec = sorted[i];
      var seq = Number(rec && rec.seq) || 0;
      if (seq > 0 && seq <= session.lastSeq) continue;
      var ops = Array.isArray(rec && rec.ops) ? rec.ops : [];
      for (var j = 0; j < ops.length; j++) {
        var op = ops[j];
        if (!op || typeof op !== 'object') continue;
        if (typeof config.onApplyDelta === 'function') {
          try {
            config.onApplyDelta(op, { seq: seq, authorId: rec.authorId || '', realmId: session.realmId });
          } catch (_) {}
        }
        emitDelta(op, { seq: seq, authorId: rec.authorId || '', realmId: session.realmId });
        appliedOps++;
      }
      if (seq > session.lastSeq) session.lastSeq = seq;
    }
    return appliedOps;
  }

  function decodeSnapshotData(snapshotObj) {
    if (!snapshotObj || !snapshotObj.data) return Promise.resolve(null);
    var enc = snapshotObj.encoding || 'rle-json';
    if (MC.CloudWorlds && typeof MC.CloudWorlds.decodeWorldPayloadAsync === 'function') {
      return MC.CloudWorlds.decodeWorldPayloadAsync(snapshotObj.data, enc).catch(function () {
        return safeJsonParse(snapshotObj.data, null);
      });
    }
    return Promise.resolve(safeJsonParse(snapshotObj.data, null));
  }

  function encodeSnapshotForCheckpoint(rawWorld) {
    if (!rawWorld) return Promise.resolve(null);
    if (typeof rawWorld === 'string') {
      return Promise.resolve({ data: rawWorld, encoding: 'json' });
    }
    if (MC.CloudWorlds && typeof MC.CloudWorlds.encodeWorldPayloadAsync === 'function') {
      return MC.CloudWorlds.encodeWorldPayloadAsync(rawWorld).then(function (enc) {
        return { data: enc.data, encoding: enc.encoding };
      }).catch(function () {
        return { data: JSON.stringify(rawWorld), encoding: 'json' };
      });
    }
    return Promise.resolve({ data: JSON.stringify(rawWorld), encoding: 'json' });
  }

  // ---------------------------------------------------------------------------
  // Host-Handoff Engine (Heartbeat, Checkpoint, Guest Watchdog & Promotion)
  // ---------------------------------------------------------------------------

  function clearSessionTimers() {
    if (session.heartbeatTimer) {
      clearInterval(session.heartbeatTimer);
      session.heartbeatTimer = null;
    }
    if (session.flushTimer) {
      clearInterval(session.flushTimer);
      session.flushTimer = null;
    }
    if (session.pollTimer) {
      clearInterval(session.pollTimer);
      session.pollTimer = null;
    }
    if (session.checkpointTimer) {
      clearInterval(session.checkpointTimer);
      session.checkpointTimer = null;
    }
    if (typeof session.mpBlockUnsub === 'function') {
      try { session.mpBlockUnsub(); } catch (_) {}
      session.mpBlockUnsub = null;
    }
  }

  function handlePageUnload(ev) {
    if (ev && ev.type === 'pagehide' && ev.persisted) return;
    if (!session.active || !session.realmId) return;
    if (session.isHost && session.hostLeaseToken) {
      var finalOps = session.pendingOps.splice(0, 256);
      releaseHost(session.realmId, {
        leaseToken: session.hostLeaseToken,
        ops: finalOps,
        keepalive: true
      });
    } else if (session.pendingOps.length > 0) {
      var ops = session.pendingOps.splice(0, 256);
      apiRequest('/api/realms/' + encodeURIComponent(session.realmId), {
        method: 'POST',
        keepalive: true,
        body: { action: 'append_deltas', ops: ops }
      });
    }
  }

  function bindUnloadHandlers() {
    var g = getGlobal();
    if (session.unloadBound || !g || typeof g.addEventListener !== 'function') return;
    g.addEventListener('pagehide', handlePageUnload);
    g.addEventListener('beforeunload', handlePageUnload);
    session.unloadBound = true;
  }

  function unbindUnloadHandlers() {
    var g = getGlobal();
    if (!session.unloadBound || !g || typeof g.removeEventListener !== 'function') return;
    g.removeEventListener('pagehide', handlePageUnload);
    g.removeEventListener('beforeunload', handlePageUnload);
    session.unloadBound = false;
  }

  function getConnectedPlayerCount() {
    var mp = getMultiplayer();
    if (mp && typeof mp.getPeerList === 'function') {
      try {
        var peers = mp.getPeerList();
        if (Array.isArray(peers) && peers.length > 0) return peers.length;
      } catch (_) {}
    }
    return 1;
  }

  function runAutoCheckpoint() {
    if (!session.active || !session.realmId || !session.isHost) {
      return Promise.resolve({ ok: false, skipped: true });
    }
    if (typeof config.getWorldSnapshot !== 'function') {
      return Promise.resolve({ ok: false, skipped: true });
    }
    var rawSnap;
    try {
      rawSnap = config.getWorldSnapshot(session.realm);
    } catch (_) {
      return Promise.resolve({ ok: false, skipped: true });
    }
    if (!rawSnap) return Promise.resolve({ ok: false, skipped: true });

    var targetRealmId = session.realmId;
    var upToSeq = session.lastSeq;

    return Promise.resolve(rawSnap).then(function (resolvedSnap) {
      return encodeSnapshotForCheckpoint(resolvedSnap);
    }).then(function (encoded) {
      if (!encoded || !encoded.data) return { ok: false, skipped: true };
      return checkpoint(targetRealmId, {
        snapshot: encoded.data,
        encoding: encoded.encoding,
        upToSeq: upToSeq,
        leaseToken: session.hostLeaseToken
      }).then(function (res) {
        if (res && res.ok) {
          session.deltasSinceCheckpoint = 0;
        }
        return res;
      });
    });
  }

  function openHostMultiplayerSession(realm) {
    var mp = getMultiplayer();
    if (!mp || typeof mp.hostOnlineRoom !== 'function') {
      return Promise.resolve('');
    }
    var user = getCurrentUser();
    var canonicalSeed = (MC.Noise && typeof MC.Noise.normalizeSeed === 'function')
      ? MC.Noise.normalizeSeed(realm.seed != null ? realm.seed : 1337)
      : (Number(realm.seed || 1337) | 0);
    var terrainMode = (realm.worldMode && realm.worldMode !== 'survival' && realm.worldMode !== 'creative')
      ? realm.worldMode
      : 'default';
    var opts = {
      hostName: (user && user.username) || 'Host',
      playerName: (user && user.username) || 'Host',
      seed: String(canonicalSeed),
      seedInt: canonicalSeed,
      gameMode: realm.mode || 'survival',
      worldMode: terrainMode,
      worldName: realm.name || 'OpenVoxel Realm',
      visibility: 'private',
      isPublic: false,
      maxPlayers: realm.maxPlayers || 8
    };
    return Promise.resolve(mp.hostOnlineRoom(opts, config.getWorldSnapshot || null)).then(function (roomRes) {
      var code = (roomRes && (roomRes.code || roomRes.roomCode)) || '';
      return code;
    }).catch(function () {
      return '';
    });
  }

  function joinGuestMultiplayerSession(roomCode) {
    if (!roomCode) return Promise.resolve(false);
    var mp = getMultiplayer();
    if (!mp || typeof mp.joinOnlineRoom !== 'function') {
      return Promise.resolve(false);
    }
    if (typeof mp.getStatus === 'function') {
      try {
        var st = mp.getStatus();
        if (st && st.mode === 'online' && st.roomCode === String(roomCode).trim().toUpperCase()) {
          return Promise.resolve(true);
        }
      } catch (_) {}
    }
    var user = getCurrentUser();
    return Promise.resolve(mp.joinOnlineRoom(roomCode, {
      name: (user && user.username) || 'Player'
    })).then(function () {
      return true;
    }).catch(function () {
      return false;
    });
  }

  function startHostLoops() {
    clearSessionTimers();
    bindUnloadHandlers();

    // Capture live block edits from multiplayer peers so host persists them to Realm delta log
    var mp = getMultiplayer();
    if (mp && typeof mp.onBlockEdit === 'function') {
      session.mpBlockUnsub = mp.onBlockEdit(function (evt) {
        if (!evt || !session.active || !session.isHost) return;
        queueBlockEdit(evt.dim || 'overworld', evt.x, evt.y, evt.z, evt.id, evt.meta || 0);
      });
    }

    session.heartbeatTimer = setInterval(function () {
      if (!session.active || !session.isHost || !session.realmId) return;
      if (isRateLimitedNow()) return;
      heartbeat(session.realmId, {
        leaseToken: session.hostLeaseToken,
        playerCount: getConnectedPlayerCount(),
        roomCode: session.roomCode || undefined
      }).then(function (res) {
        if (res && res.ok) {
          session.hostInfo = res.host;
          session.lastHostSeenAt = Date.now();
        } else if (res && res.status === 429) {
          // Transient rate limit: stay host and wait out backoff window cleanly
          return;
        } else if (res && res.status === 403) {
          // Lease lost (e.g., network partition >45s); fall back to guest watchdog
          session.isHost = false;
          session.hostLeaseToken = '';
          emitHandoff({ type: 'lease_lost', realmId: session.realmId });
          startGuestWatchdog();
          emitStateChange();
        }
      });
    }, config.heartbeatMs);

    session.flushTimer = setInterval(function () {
      flushDeltas();
    }, config.deltaFlushMs);

    session.checkpointTimer = setInterval(function () {
      if (session.deltasSinceCheckpoint > 0) {
        runAutoCheckpoint();
      }
    }, config.checkpointMs);
  }

  function promoteToHost(claimRes) {
    session.isHost = true;
    session.hostLeaseToken = claimRes.hostLeaseToken || '';
    session.hostInfo = claimRes.host || null;
    session.lastHostSeenAt = Date.now();

    return openHostMultiplayerSession(session.realm || {}).then(function (roomCode) {
      session.roomCode = roomCode || '';
      if (roomCode && session.hostLeaseToken) {
        return heartbeat(session.realmId, {
          leaseToken: session.hostLeaseToken,
          playerCount: getConnectedPlayerCount(),
          roomCode: roomCode
        }).then(function (hbRes) {
          if (hbRes && hbRes.ok && hbRes.host) {
            session.hostInfo = hbRes.host;
          }
          startHostLoops();
          emitStateChange();
          return { ok: true, isHost: true, roomCode: session.roomCode, host: session.hostInfo };
        });
      }
      startHostLoops();
      emitStateChange();
      return { ok: true, isHost: true, roomCode: session.roomCode, host: session.hostInfo };
    });
  }

  function pollRealmOnce() {
    if (!session.active || !session.realmId || session.isHost) {
      return Promise.resolve({ ok: true, skipped: true });
    }
    if (isRateLimitedNow()) {
      return Promise.resolve({ ok: false, rateLimited: true, skipped: true });
    }
    var targetRealmId = session.realmId;
    return get(targetRealmId, {
      sinceSeq: session.lastSeq,
      includeSnapshot: false
    }).then(function (res) {
      if (!session.active || session.realmId !== targetRealmId) return res;
      if (!res || !res.ok) return res;

      session.realm = res.realm || session.realm;
      session.members = Array.isArray(res.members) ? res.members : session.members;
      session.myRole = res.myRole || session.myRole;
      if (Array.isArray(res.deltas) && res.deltas.length > 0) {
        applyDeltas(res.deltas);
      }

      var prevHostId = session.hostInfo ? session.hostInfo.hostId : '';
      var prevRoomCode = session.roomCode || '';
      session.hostInfo = res.host || null;

      var hostActive = Boolean(res.host && res.host.active);
      var now = Date.now();
      var localStale = !hostActive || (
        res.host &&
        res.host.heartbeatAt > 0 &&
        res.serverTime &&
        (res.serverTime - res.host.heartbeatAt) > config.leaseTtlMs
      );

      if (hostActive && !localStale) {
        session.lastHostSeenAt = now;
        var nextRoom = (res.host && res.host.roomCode) || '';
        if (res.host.hostId !== prevHostId || (nextRoom && nextRoom !== prevRoomCode)) {
          session.roomCode = nextRoom;
          if (nextRoom) {
            joinGuestMultiplayerSession(nextRoom);
          }
          emitHandoff({
            type: 'host_changed',
            realmId: targetRealmId,
            host: res.host
          });
          emitStateChange();
        }
        return res;
      }

      // Host dropped / stale > 25s -> race claimHost() to promote seamlessly!
      if (
        !session.handoffInProgress &&
        (session.myRole === 'owner' || session.myRole === 'member')
      ) {
        session.handoffInProgress = true;
        return claimHost(targetRealmId, { playerCount: getConnectedPlayerCount() }).then(function (claimRes) {
          session.handoffInProgress = false;
          if (!session.active || session.realmId !== targetRealmId) return claimRes;
          if (claimRes && claimRes.ok && claimRes.claimed) {
            return promoteToHost(claimRes).then(function (prom) {
              emitHandoff({
                type: 'promoted',
                realmId: targetRealmId,
                host: session.hostInfo,
                roomCode: session.roomCode
              });
              return prom;
            });
          }
          // Another peer won the race — connect to the newly elected host
          if (claimRes && claimRes.host && claimRes.host.active) {
            session.hostInfo = claimRes.host;
            session.roomCode = claimRes.host.roomCode || '';
            if (session.roomCode) {
              joinGuestMultiplayerSession(session.roomCode);
            }
            emitHandoff({
              type: 'host_changed',
              realmId: targetRealmId,
              host: claimRes.host
            });
            emitStateChange();
          }
          return claimRes;
        }).catch(function (err) {
          session.handoffInProgress = false;
          return { ok: false, error: err && err.message ? err.message : 'Handoff failed' };
        });
      }

      return res;
    });
  }

  function startGuestWatchdog() {
    clearSessionTimers();
    bindUnloadHandlers();
    session.flushTimer = setInterval(function () {
      if (session.myRole === 'owner' || session.myRole === 'member') {
        flushDeltas();
      }
    }, config.deltaFlushMs);
    session.pollTimer = setInterval(function () {
      pollRealmOnce();
    }, config.guestPollMs);
  }

  function enterRealm(realmId, opts) {
    var o = opts || {};
    var cleanId = String(realmId || '').trim();
    if (!cleanId) {
      return Promise.resolve({ ok: false, error: 'realmId is required' });
    }

    var leavePrev = session.active ? leaveRealm() : Promise.resolve();
    return leavePrev.then(function () {
      return get(cleanId, { sinceSeq: 0, includeSnapshot: true });
    }).then(function (res) {
      if (!res || !res.ok || !res.realm) {
        return {
          ok: false,
          status: res ? res.status : 0,
          error: (res && res.error) || 'Failed to load Realm'
        };
      }

      session.active = true;
      session.realmId = res.realm.id;
      session.realm = res.realm;
      session.members = Array.isArray(res.members) ? res.members : [];
      session.myRole = res.myRole || res.realm.myRole || 'visitor';
      session.isHost = false;
      session.hostLeaseToken = '';
      session.hostInfo = res.host || null;
      session.roomCode = (res.host && res.host.roomCode) || '';
      session.lastSeq = 0;
      session.deltasSinceCheckpoint = 0;
      session.pendingOps = [];
      session.handoffInProgress = false;
      session.lastHostSeenAt = (res.host && res.host.active) ? Date.now() : 0;

      return decodeSnapshotData(res.snapshot).then(function (decodedSnapshot) {
        if (typeof config.onLoadRealmWorld === 'function') {
          try {
            config.onLoadRealmWorld(res.realm, decodedSnapshot, res.deltas || []);
          } catch (_) {}
        }
        var replayedOps = applyDeltas(res.deltas || []);
        if (res.latestSeq && Number(res.latestSeq) > session.lastSeq) {
          session.lastSeq = Number(res.latestSeq);
        }

        var canHost = (session.myRole === 'owner' || session.myRole === 'member') && o.preferGuest !== true;
        if (!canHost) {
          if (session.roomCode) {
            joinGuestMultiplayerSession(session.roomCode);
          }
          startGuestWatchdog();
          emitStateChange();
          return {
            ok: true,
            realm: session.realm,
            myRole: session.myRole,
            isHost: false,
            host: session.hostInfo,
            snapshot: decodedSnapshot,
            replayedOps: replayedOps,
            lastSeq: session.lastSeq
          };
        }

        // Try claiming host lease
        return claimHost(session.realmId, { playerCount: 1 }).then(function (claimRes) {
          if (claimRes && claimRes.ok && claimRes.claimed) {
            return promoteToHost(claimRes).then(function () {
              return {
                ok: true,
                realm: session.realm,
                myRole: session.myRole,
                isHost: true,
                host: session.hostInfo,
                roomCode: session.roomCode,
                snapshot: decodedSnapshot,
                replayedOps: replayedOps,
                lastSeq: session.lastSeq
              };
            });
          }

          // Active host already exists -> join as guest & watch lease health
          if (claimRes && claimRes.host) {
            session.hostInfo = claimRes.host;
            session.roomCode = claimRes.host.roomCode || '';
          }
          if (session.roomCode) {
            joinGuestMultiplayerSession(session.roomCode);
          }
          startGuestWatchdog();
          emitStateChange();
          return {
            ok: true,
            realm: session.realm,
            myRole: session.myRole,
            isHost: false,
            host: session.hostInfo,
            roomCode: session.roomCode,
            snapshot: decodedSnapshot,
            replayedOps: replayedOps,
            lastSeq: session.lastSeq
          };
        });
      });
    });
  }

  function leaveRealm() {
    if (!session.active) {
      return Promise.resolve({ ok: true });
    }
    var realmId = session.realmId;
    var wasHost = session.isHost;
    var leaseToken = session.hostLeaseToken;
    var finalOps = session.pendingOps.splice(0, 256);

    clearSessionTimers();
    unbindUnloadHandlers();

    session.active = false;
    session.realmId = null;
    session.realm = null;
    session.members = [];
    session.myRole = '';
    session.isHost = false;
    session.hostLeaseToken = '';
    session.hostInfo = null;
    session.roomCode = '';
    session.lastSeq = 0;
    session.deltasSinceCheckpoint = 0;
    session.handoffInProgress = false;
    clearRateLimit();

    var mp = getMultiplayer();
    if (mp && typeof mp.leaveRoom === 'function') {
      try { mp.leaveRoom(); } catch (_) {}
    }

    emitStateChange();

    if (wasHost && realmId && leaseToken) {
      return releaseHost(realmId, { leaseToken: leaseToken, ops: finalOps });
    }
    if (finalOps.length > 0 && realmId) {
      return pushDeltas(realmId, finalOps);
    }
    return Promise.resolve({ ok: true });
  }

  function getActiveSession() {
    return {
      active: session.active,
      realmId: session.realmId,
      realm: session.realm ? Object.assign({}, session.realm) : null,
      myRole: session.myRole,
      isHost: session.isHost,
      host: session.hostInfo ? Object.assign({}, session.hostInfo) : null,
      roomCode: session.roomCode,
      lastSeq: session.lastSeq,
      pendingCount: session.pendingOps.length,
      rateLimited: isRateLimitedNow(),
      rateLimitBackoffMs: session.lastRateLimitDelayMs,
      timings: {
        leaseTtlMs: config.leaseTtlMs,
        heartbeatMs: config.heartbeatMs,
        guestPollMs: config.guestPollMs,
        deltaFlushMs: config.deltaFlushMs
      }
    };
  }

  function getPendingDeltas() {
    return session.pendingOps.slice();
  }

  // ---------------------------------------------------------------------------
  // Authentic Java Edition Realms UI Modal (Self-Contained CSS + DOM)
  // ---------------------------------------------------------------------------

  function ensureModalStyles() {
    var doc = getDocumentSafe();
    if (!doc || !doc.head) return;
    if (doc.getElementById(STYLE_ID)) return;

    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '#' + MODAL_ID + ' {',
      '  position: fixed; inset: 0; z-index: 9500;',
      '  display: none; align-items: center; justify-content: center;',
      '  background: rgba(12, 10, 8, 0.84);',
      '  font-family: var(--mc-font, "Minecraft", monospace);',
      '  color: #ffffff; padding: 16px;',
      '}',
      '#' + MODAL_ID + '.open { display: flex; }',
      '.ov-realms-dialog {',
      '  width: min(940px, 96vw); max-height: min(680px, 92vh);',
      '  display: flex; flex-direction: column;',
      '  background: #2b241d;',
      '  background-image: repeating-linear-gradient(0deg, rgba(0,0,0,0.14) 0px, rgba(0,0,0,0.14) 4px, transparent 4px, transparent 8px),',
      '                    repeating-linear-gradient(90deg, rgba(255,255,255,0.03) 0px, rgba(255,255,255,0.03) 4px, transparent 4px, transparent 8px);',
      '  border: 3px solid #000000;',
      '  box-shadow: inset 3px 3px 0 #5b4c3d, inset -3px -3px 0 #16120e, 0 12px 36px rgba(0,0,0,0.75);',
      '}',
      '.ov-realms-header {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 12px;',
      '  padding: 12px 16px; background: #1e1914; border-bottom: 3px solid #000000;',
      '}',
      '.ov-realms-title {',
      '  margin: 0; font-size: 20px; letter-spacing: 0.6px; color: #ffffa0;',
      '  text-shadow: 2px 2px 0 #000000;',
      '}',
      '.ov-realms-subtitle { font-size: 12px; color: #b8b8b8; margin-top: 2px; }',
      '.ov-realms-toolbar {',
      '  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;',
      '  padding: 10px 16px; background: #26201a; border-bottom: 2px solid #000000;',
      '}',
      '.ov-realms-tabs { display: flex; gap: 6px; }',
      '.ov-realms-join-bar { display: flex; gap: 6px; align-items: center; }',
      '.ov-realms-btn {',
      '  display: inline-flex; align-items: center; justify-content: center; gap: 6px;',
      '  min-height: 34px; padding: 6px 12px;',
      '  background: #6f6f6f; color: #f0f0f0; border: 2px solid #000000;',
      '  box-shadow: inset 2px 2px 0 rgba(255,255,255,0.32), inset -2px -3px 0 rgba(0,0,0,0.48);',
      '  font-family: inherit; font-size: 13px; text-shadow: 2px 2px 0 #3a3a3a;',
      '  cursor: pointer; white-space: nowrap;',
      '}',
      '.ov-realms-btn:hover:not(:disabled) {',
      '  background: #7b86bc; color: #ffffa0; text-shadow: 2px 2px 0 #3f3f28;',
      '  box-shadow: inset 2px 2px 0 rgba(200,216,255,0.6), inset -2px -3px 0 rgba(30,38,78,0.6);',
      '}',
      '.ov-realms-btn.active {',
      '  background: #4f7f38; color: #ffffff; border-color: #c8ff9e;',
      '  box-shadow: inset 2px 2px 0 rgba(190,255,150,0.45), inset -2px -3px 0 rgba(20,46,12,0.65);',
      '}',
      '.ov-realms-btn.primary {',
      '  background: #3d7d28; color: #ffffff;',
      '  box-shadow: inset 2px 2px 0 rgba(160,255,120,0.45), inset -2px -3px 0 rgba(18,44,10,0.65);',
      '}',
      '.ov-realms-btn.primary:hover:not(:disabled) { background: #4c9a33; color: #ffffa0; }',
      '.ov-realms-btn.danger { background: #8a2c2c; color: #ffe5e5; }',
      '.ov-realms-btn.danger:hover:not(:disabled) { background: #ab3636; color: #ffffa0; }',
      '.ov-realms-btn:disabled { opacity: 0.55; cursor: default; }',
      '.ov-realms-input, .ov-realms-select {',
      '  height: 34px; padding: 4px 10px; background: #0d0d0d; color: #ffffff;',
      '  border: 2px solid #808080; font-family: inherit; font-size: 13px; outline: none;',
      '}',
      '.ov-realms-input:focus, .ov-realms-select:focus { border-color: #ffffa0; }',
      '.ov-realms-banner {',
      '  padding: 8px 16px; font-size: 13px; border-bottom: 2px solid #000000; display: none;',
      '}',
      '.ov-realms-banner.show { display: block; }',
      '.ov-realms-banner.ok { background: #1e3b18; color: #9eff7a; }',
      '.ov-realms-banner.err { background: #451818; color: #ff9c9c; }',
      '.ov-realms-banner.info { background: #1c2c44; color: #a8d4ff; }',
      '.ov-realms-body {',
      '  flex: 1; min-height: 0; display: grid; grid-template-columns: 1.15fr 1fr;',
      '  overflow: hidden;',
      '}',
      '@media (max-width: 760px) { .ov-realms-body { grid-template-columns: 1fr; } }',
      '.ov-realms-list-pane {',
      '  overflow-y: auto; padding: 12px; border-right: 2px solid #000000; background: rgba(0,0,0,0.34);',
      '}',
      '.ov-realms-detail-pane { overflow-y: auto; padding: 14px; background: rgba(20,16,12,0.65); }',
      '.ov-realm-card {',
      '  padding: 10px 12px; margin-bottom: 8px; background: #3b3b3b;',
      '  border: 2px solid #000000; cursor: pointer;',
      '  box-shadow: inset 2px 2px 0 rgba(255,255,255,0.16), inset -2px -2px 0 rgba(0,0,0,0.45);',
      '}',
      '.ov-realm-card:hover { background: #494e66; }',
      '.ov-realm-card.selected { border-color: #ffffa0; background: #485070; }',
      '.ov-realm-card-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }',
      '.ov-realm-name { font-size: 15px; color: #ffffff; text-shadow: 2px 2px 0 #1f1f1f; }',
      '.ov-realm-meta { font-size: 12px; color: #c4c4c4; margin-top: 4px; display: flex; flex-wrap: wrap; gap: 8px; }',
      '.ov-badge { display: inline-block; padding: 2px 6px; font-size: 11px; border: 1px solid #000; }',
      '.ov-badge-live { background: #266b1d; color: #a8ff96; }',
      '.ov-badge-sleep { background: #383838; color: #bdbdbd; }',
      '.ov-badge-role { background: #5a4319; color: #ffd97d; }',
      '.ov-badge-vis { background: #233852; color: #9cd2ff; }',
      '.ov-detail-section {',
      '  margin-top: 12px; padding-top: 10px; border-top: 2px solid rgba(255,255,255,0.1);',
      '}',
      '.ov-detail-label { font-size: 11px; color: #a8a8a8; text-transform: uppercase; margin-bottom: 4px; }',
      '.ov-invite-box {',
      '  display: flex; align-items: center; gap: 6px; padding: 6px 8px;',
      '  background: #121212; border: 2px solid #555555;',
      '}',
      '.ov-invite-code { font-size: 14px; letter-spacing: 1px; color: #55ffff; flex: 1; }',
      '.ov-member-row {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 8px;',
      '  padding: 6px 8px; margin-bottom: 4px; background: #222222; border: 1px solid #000;',
      '}',
      '.ov-create-form { display: flex; flex-direction: column; gap: 10px; max-width: 480px; }',
      '.ov-create-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }',
      '.ov-empty { padding: 20px; text-align: center; color: #aaaaaa; font-size: 13px; }'
    ].join('\n');
    doc.head.appendChild(style);
  }

  function renderRealmCardHtml(r, isSelected) {
    var liveBadge = r.hostActive
      ? '<span class="ov-badge ov-badge-live">LIVE &bull; ' + escHtml(r.playerCount) + '/' + escHtml(r.maxPlayers) + '</span>'
      : '<span class="ov-badge ov-badge-sleep">SLEEPING</span>';
    var roleText = r.myRole ? r.myRole.toUpperCase() : 'VISITOR';
    var hostLine = r.hostActive && r.currentHostName
      ? 'Host: ' + escHtml(r.currentHostName)
      : 'Auto-wake on join';

    return (
      '<div class="ov-realm-card' + (isSelected ? ' selected' : '') + '" data-realm-id="' + escHtml(r.id) + '">' +
        '<div class="ov-realm-card-top">' +
          '<span class="ov-realm-name">' + escHtml(r.name) + '</span>' +
          liveBadge +
        '</div>' +
        '<div class="ov-realm-meta">' +
          '<span class="ov-badge ov-badge-role">' + escHtml(roleText) + '</span>' +
          '<span class="ov-badge ov-badge-vis">' + escHtml(r.visibility) + '</span>' +
          '<span>' + escHtml(r.mode) + '</span>' +
          '<span>Owner: ' + escHtml(r.ownerName) + '</span>' +
          '<span>' + hostLine + '</span>' +
        '</div>' +
      '</div>'
    );
  }

  function renderDetailPaneHtml(detail) {
    if (!detail || !detail.realm) {
      return '<div class="ov-empty">Select a Realm on the left to inspect members, host status, invite code, or click Play Realm.</div>';
    }
    var r = detail.realm;
    var host = detail.host || {};
    var members = Array.isArray(detail.members) ? detail.members : [];
    var isOwner = detail.myRole === 'owner';
    var canPlay = Boolean(getCurrentUser()) || r.visibility === 'public';

    var hostBadge = host.active
      ? '<span class="ov-badge ov-badge-live">ONLINE &bull; Hosted by ' + escHtml(host.hostName || 'Member') + ' (' + escHtml(host.playerCount || 1) + '/' + escHtml(r.maxPlayers) + ')</span>'
      : '<span class="ov-badge ov-badge-sleep">SLEEPING &bull; Next member automatically hosts</span>';

    var inviteHtml = '';
    if (r.inviteCode) {
      inviteHtml =
        '<div class="ov-detail-section">' +
          '<div class="ov-detail-label">Realm Invite Code</div>' +
          '<div class="ov-invite-box">' +
            '<span class="ov-invite-code">' + escHtml(r.inviteCode) + '</span>' +
            '<button type="button" class="ov-realms-btn" data-action="copy-invite" data-code="' + escHtml(r.inviteCode) + '">Copy</button>' +
            (isOwner ? '<button type="button" class="ov-realms-btn" data-action="rotate-invite" data-id="' + escHtml(r.id) + '">Rotate</button>' : '') +
          '</div>' +
        '</div>';
    }

    var membersHtml = '';
    for (var i = 0; i < members.length; i++) {
      var m = members[i];
      var controls = '';
      if (isOwner && m.role !== 'owner') {
        controls =
          '<div style="display:flex;gap:4px;align-items:center;">' +
            '<select class="ov-realms-select" data-action="set-role" data-id="' + escHtml(r.id) + '" data-uid="' + escHtml(m.userId) + '">' +
              '<option value="member"' + (m.role === 'member' ? ' selected' : '') + '>Member</option>' +
              '<option value="visitor"' + (m.role === 'visitor' ? ' selected' : '') + '>Visitor (RO)</option>' +
            '</select>' +
            '<button type="button" class="ov-realms-btn danger" data-action="remove-member" data-id="' + escHtml(r.id) + '" data-uid="' + escHtml(m.userId) + '">Kick</button>' +
          '</div>';
      } else {
        controls = '<span class="ov-badge ov-badge-role">' + escHtml(String(m.role || 'member').toUpperCase()) + '</span>';
      }
      membersHtml +=
        '<div class="ov-member-row">' +
          '<span>' + escHtml(m.username) + '</span>' +
          controls +
        '</div>';
    }

    var inviteMemberForm = isOwner
      ? '<div style="display:flex;gap:6px;margin-top:8px;">' +
          '<input type="text" class="ov-realms-input" id="ov-realms-invite-user" placeholder="Username or Friend Code (OV-XXXX)..." style="flex:1;" />' +
          '<select class="ov-realms-select" id="ov-realms-invite-role">' +
            '<option value="member">Member</option>' +
            '<option value="visitor">Visitor</option>' +
          '</select>' +
          '<button type="button" class="ov-realms-btn" data-action="invite-member" data-id="' + escHtml(r.id) + '">Add</button>' +
        '</div>'
      : '';

    var deleteHtml = '';
    if (isOwner) {
      if (uiState.confirmDeleteId === r.id) {
        deleteHtml =
          '<div class="ov-detail-section" style="display:flex;gap:8px;align-items:center;">' +
            '<span style="font-size:12px;color:#ff9c9c;">Delete this Realm permanently?</span>' +
            '<button type="button" class="ov-realms-btn danger" data-action="confirm-delete" data-id="' + escHtml(r.id) + '">Confirm Delete</button>' +
            '<button type="button" class="ov-realms-btn" data-action="cancel-delete">Cancel</button>' +
          '</div>';
      } else {
        deleteHtml =
          '<div class="ov-detail-section">' +
            '<button type="button" class="ov-realms-btn danger" data-action="ask-delete" data-id="' + escHtml(r.id) + '">Delete Realm</button>' +
          '</div>';
      }
    }

    return (
      '<div>' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">' +
          '<div>' +
            '<div style="font-size:18px;color:#ffffa0;text-shadow:2px 2px 0 #000;">' + escHtml(r.name) + '</div>' +
            '<div style="font-size:12px;color:#bdbdbd;margin-top:3px;">Seed: ' + escHtml(r.seed) + ' &bull; Mode: ' + escHtml(r.mode) + ' &bull; Snapshot v' + escHtml(r.baseVersion) + '</div>' +
          '</div>' +
          '<button type="button" class="ov-realms-btn primary" data-action="play-realm" data-id="' + escHtml(r.id) + '"' + (canPlay ? '' : ' disabled') + '>Play Realm</button>' +
        '</div>' +
        '<div style="margin-top:8px;">' + hostBadge + '</div>' +
        inviteHtml +
        '<div class="ov-detail-section">' +
          '<div class="ov-detail-label">Members (' + escHtml(members.length) + '/' + escHtml(r.maxPlayers) + ')</div>' +
          (membersHtml || '<div class="ov-empty">No members listed</div>') +
          inviteMemberForm +
        '</div>' +
        deleteHtml +
      '</div>'
    );
  }

  function renderCreateFormHtml() {
    return (
      '<div class="ov-create-form" style="padding:14px;">' +
        '<div style="font-size:16px;color:#ffffa0;text-shadow:2px 2px 0 #000;">Create a Persistent Shared Realm</div>' +
        '<div>' +
          '<div class="ov-detail-label">Realm Name</div>' +
          '<input type="text" class="ov-realms-input" id="ov-realm-create-name" maxlength="80" placeholder="e.g. Emerald Kingdom" style="width:100%;" />' +
        '</div>' +
        '<div class="ov-create-row">' +
          '<div>' +
            '<div class="ov-detail-label">World Seed (optional)</div>' +
            '<input type="text" class="ov-realms-input" id="ov-realm-create-seed" placeholder="Random seed" style="width:100%;" />' +
          '</div>' +
          '<div>' +
            '<div class="ov-detail-label">Game Mode</div>' +
            '<select class="ov-realms-select" id="ov-realm-create-mode" style="width:100%;">' +
              '<option value="survival">Survival</option>' +
              '<option value="creative">Creative</option>' +
              '<option value="adventure">Adventure</option>' +
              '<option value="hardcore">Hardcore</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="ov-create-row">' +
          '<div>' +
            '<div class="ov-detail-label">Visibility</div>' +
            '<select class="ov-realms-select" id="ov-realm-create-vis" style="width:100%;">' +
              '<option value="private">Private (Invite Only)</option>' +
              '<option value="friends">Friends</option>' +
              '<option value="public">Public Featured</option>' +
            '</select>' +
          '</div>' +
          '<div>' +
            '<div class="ov-detail-label">Max Players</div>' +
            '<select class="ov-realms-select" id="ov-realm-create-max" style="width:100%;">' +
              '<option value="4">4 Players</option>' +
              '<option value="8" selected>8 Players</option>' +
              '<option value="16">16 Players</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div style="margin-top:6px;">' +
          '<button type="button" class="ov-realms-btn primary" data-action="submit-create">Create Realm</button>' +
        '</div>' +
      '</div>'
    );
  }

  function renderModalHtml() {
    var listItems = uiState.tab === 'public' ? uiState.publicRealms : uiState.myRealms;
    var listHtml = '';
    if (uiState.loading) {
      listHtml = '<div class="ov-empty">Loading Realms...</div>';
    } else if (!listItems || listItems.length === 0) {
      listHtml = uiState.tab === 'public'
        ? '<div class="ov-empty">No public Realms available yet. Create one with Public visibility!</div>'
        : '<div class="ov-empty">No Realms yet. Create a Realm or join one with an Invite Code.</div>';
    } else {
      for (var i = 0; i < listItems.length; i++) {
        listHtml += renderRealmCardHtml(listItems[i], listItems[i].id === uiState.selectedRealmId);
      }
    }

    var bodyHtml = uiState.tab === 'create'
      ? '<div style="grid-column:1 / -1;overflow-y:auto;">' + renderCreateFormHtml() + '</div>'
      : '<div class="ov-realms-list-pane">' + listHtml + '</div>' +
        '<div class="ov-realms-detail-pane">' + renderDetailPaneHtml(uiState.selectedDetail) + '</div>';

    var bannerClass = 'ov-realms-banner' + (uiState.banner ? (' show ' + escHtml(uiState.banner.type || 'info')) : '');
    var bannerText = uiState.banner ? escHtml(uiState.banner.text) : '';

    return (
      '<div class="ov-realms-dialog" role="dialog" aria-modal="true" aria-label="OpenVoxel Realms">' +
        '<div class="ov-realms-header">' +
          '<div>' +
            '<h2 class="ov-realms-title">OpenVoxel Realms</h2>' +
            '<div class="ov-realms-subtitle">Always-on persistent shared worlds with automatic host-handoff</div>' +
          '</div>' +
          '<div style="display:flex;gap:8px;align-items:center;">' +
            '<button type="button" class="ov-realms-btn" data-action="refresh">Refresh</button>' +
            '<button type="button" class="ov-realms-btn" data-action="close">Close</button>' +
          '</div>' +
        '</div>' +
        '<div class="ov-realms-toolbar">' +
          '<div class="ov-realms-tabs">' +
            '<button type="button" class="ov-realms-btn' + (uiState.tab === 'mine' ? ' active' : '') + '" data-action="tab" data-tab="mine">Your Realms (' + escHtml(uiState.myRealms.length) + ')</button>' +
            '<button type="button" class="ov-realms-btn' + (uiState.tab === 'public' ? ' active' : '') + '" data-action="tab" data-tab="public">Public Realms (' + escHtml(uiState.publicRealms.length) + ')</button>' +
            '<button type="button" class="ov-realms-btn' + (uiState.tab === 'create' ? ' active' : '') + '" data-action="tab" data-tab="create">+ Create Realm</button>' +
          '</div>' +
          '<div class="ov-realms-join-bar">' +
            '<input type="text" class="ov-realms-input" id="ov-realms-join-code" placeholder="Invite Code (XXXX-XXXX-XXXX)" style="width:190px;" />' +
            '<button type="button" class="ov-realms-btn" data-action="join-code">Join</button>' +
          '</div>' +
        '</div>' +
        '<div class="' + bannerClass + '">' + bannerText + '</div>' +
        '<div class="ov-realms-body">' + bodyHtml + '</div>' +
      '</div>'
    );
  }

  function setBanner(type, text) {
    uiState.banner = text ? { type: type || 'info', text: String(text) } : null;
    renderModal();
  }

  function ensureModalElement() {
    var doc = getDocumentSafe();
    if (!doc || !doc.body) return null;
    ensureModalStyles();
    var el = doc.getElementById(MODAL_ID);
    if (!el) {
      el = doc.createElement('div');
      el.id = MODAL_ID;
      el.addEventListener('click', handleModalClick);
      el.addEventListener('change', handleModalChange);
      doc.body.appendChild(el);
    }
    return el;
  }

  function renderModal() {
    var el = ensureModalElement();
    if (!el) return;
    el.innerHTML = renderModalHtml();
    if (uiState.open) {
      el.classList.add('open');
    } else {
      el.classList.remove('open');
    }
  }

  function selectRealmInModal(realmId) {
    uiState.selectedRealmId = realmId;
    uiState.confirmDeleteId = null;
    renderModal();
    if (!realmId) {
      uiState.selectedDetail = null;
      renderModal();
      return Promise.resolve();
    }
    return get(realmId, { sinceSeq: 0, includeSnapshot: false }).then(function (res) {
      if (res && res.ok) {
        uiState.selectedDetail = res;
      } else if (res && res.error) {
        setBanner('err', res.error);
      }
      renderModal();
    });
  }

  function refreshModalList() {
    uiState.loading = true;
    renderModal();
    return list().then(function (res) {
      uiState.loading = false;
      if (res && res.ok) {
        uiState.myRealms = Array.isArray(res.myRealms) ? res.myRealms : [];
        uiState.publicRealms = Array.isArray(res.publicRealms) ? res.publicRealms : [];
        if (uiState.selectedRealmId) {
          var stillExists = uiState.myRealms.some(function (r) { return r.id === uiState.selectedRealmId; }) ||
            uiState.publicRealms.some(function (r) { return r.id === uiState.selectedRealmId; });
          if (stillExists) {
            return selectRealmInModal(uiState.selectedRealmId);
          }
          uiState.selectedRealmId = null;
          uiState.selectedDetail = null;
        }
      } else {
        setBanner('err', (res && res.error) || 'Failed to load Realms');
      }
      renderModal();
    });
  }

  function handleModalChange(evt) {
    var target = evt.target;
    if (!target || typeof target.getAttribute !== 'function') return;
    var action = target.getAttribute('data-action');
    if (action === 'set-role') {
      var realmId = target.getAttribute('data-id');
      var uid = target.getAttribute('data-uid');
      var role = target.value;
      manageMember(realmId, 'set_role', { userId: uid, role: role }).then(function (res) {
        if (res && res.ok) {
          setBanner('ok', 'Updated member role to ' + role);
          selectRealmInModal(realmId);
        } else {
          setBanner('err', (res && res.error) || 'Could not update role');
        }
      });
    }
  }

  function handleModalClick(evt) {
    var doc = getDocumentSafe();
    var target = evt.target;
    if (target && target.id === MODAL_ID) {
      closeModal();
      return;
    }

    var actionEl = target && typeof target.closest === 'function'
      ? target.closest('[data-action]')
      : null;
    if (actionEl) {
      var action = actionEl.getAttribute('data-action');
      if (action === 'close') {
        closeModal();
        return;
      }
      if (action === 'refresh') {
        setBanner(null, '');
        refreshModalList();
        return;
      }
      if (action === 'tab') {
        uiState.tab = actionEl.getAttribute('data-tab') || 'mine';
        uiState.banner = null;
        renderModal();
        return;
      }
      if (action === 'join-code') {
        var input = doc ? doc.getElementById('ov-realms-join-code') : null;
        var code = input ? input.value.trim() : '';
        if (!code) {
          setBanner('err', 'Enter an invite code first.');
          return;
        }
        joinByCode(code).then(function (res) {
          if (res && res.ok && res.realm) {
            uiState.tab = 'mine';
            uiState.selectedRealmId = res.realm.id;
            setBanner('ok', 'Joined Realm "' + res.realm.name + '"!');
            refreshModalList();
          } else {
            setBanner('err', (res && res.error) || 'Invalid invite code');
          }
        });
        return;
      }
      if (action === 'submit-create') {
        var nameEl = doc ? doc.getElementById('ov-realm-create-name') : null;
        var seedEl = doc ? doc.getElementById('ov-realm-create-seed') : null;
        var modeEl = doc ? doc.getElementById('ov-realm-create-mode') : null;
        var visEl = doc ? doc.getElementById('ov-realm-create-vis') : null;
        var maxEl = doc ? doc.getElementById('ov-realm-create-max') : null;
        var name = nameEl ? nameEl.value.trim() : '';
        if (name.length < 2) {
          setBanner('err', 'Realm name must be at least 2 characters.');
          return;
        }
        create({
          name: name,
          seed: seedEl && seedEl.value.trim() ? seedEl.value.trim() : undefined,
          mode: modeEl ? modeEl.value : 'survival',
          visibility: visEl ? visEl.value : 'private',
          maxPlayers: maxEl ? Number(maxEl.value) : 8
        }).then(function (res) {
          if (res && res.ok && res.realm) {
            uiState.tab = 'mine';
            uiState.selectedRealmId = res.realm.id;
            setBanner('ok', 'Created Realm "' + res.realm.name + '"! Invite code: ' + (res.realm.inviteCode || ''));
            refreshModalList();
          } else {
            setBanner('err', (res && res.error) || 'Failed to create Realm');
          }
        });
        return;
      }
      if (action === 'copy-invite') {
        var inviteCode = actionEl.getAttribute('data-code') || '';
        var g = getGlobal();
        if (g.navigator && g.navigator.clipboard && typeof g.navigator.clipboard.writeText === 'function') {
          g.navigator.clipboard.writeText(inviteCode).then(function () {
            setBanner('ok', 'Invite code copied to clipboard!');
          }).catch(function () {
            setBanner('info', 'Invite code: ' + inviteCode);
          });
        } else {
          setBanner('info', 'Invite code: ' + inviteCode);
        }
        return;
      }
      if (action === 'rotate-invite') {
        var rId = actionEl.getAttribute('data-id');
        manageMember(rId, 'rotate_invite', {}).then(function (res) {
          if (res && res.ok) {
            setBanner('ok', 'Rotated invite code: ' + res.inviteCode);
            selectRealmInModal(rId);
          } else {
            setBanner('err', (res && res.error) || 'Failed to rotate invite code');
          }
        });
        return;
      }
      if (action === 'invite-member') {
        var invRealmId = actionEl.getAttribute('data-id');
        var userInput = doc ? doc.getElementById('ov-realms-invite-user') : null;
        var roleSel = doc ? doc.getElementById('ov-realms-invite-role') : null;
        var uname = userInput ? userInput.value.trim() : '';
        if (!uname) {
          setBanner('err', 'Enter a username or Friend Code to invite.');
          return;
        }
        var invitePayload = {
          username: uname,
          role: roleSel ? roleSel.value : 'member'
        };
        if (/^OV[\s_-]?[A-Z0-9]{4,8}$/i.test(uname)) {
          invitePayload.friendCode = uname;
        }
        manageMember(invRealmId, 'invite_member', invitePayload).then(function (res) {
          if (res && res.ok) {
            var addedName = (res.member && res.member.username) || uname;
            setBanner('ok', res.inviteSent ? ('Invited ' + addedName + ' to Realm (live invite sent!).') : ('Added ' + addedName + ' to Realm.'));
            selectRealmInModal(invRealmId);
          } else {
            setBanner('err', (res && res.error) || 'Could not invite player');
          }
        });
        return;
      }
      if (action === 'remove-member') {
        var remRealmId = actionEl.getAttribute('data-id');
        var remUid = actionEl.getAttribute('data-uid');
        manageMember(remRealmId, 'remove_member', { userId: remUid }).then(function (res) {
          if (res && res.ok) {
            setBanner('ok', 'Removed member from Realm.');
            selectRealmInModal(remRealmId);
          } else {
            setBanner('err', (res && res.error) || 'Could not remove member');
          }
        });
        return;
      }
      if (action === 'ask-delete') {
        uiState.confirmDeleteId = actionEl.getAttribute('data-id');
        renderModal();
        return;
      }
      if (action === 'cancel-delete') {
        uiState.confirmDeleteId = null;
        renderModal();
        return;
      }
      if (action === 'confirm-delete') {
        var delId = actionEl.getAttribute('data-id');
        deleteRealm(delId).then(function (res) {
          if (res && res.ok) {
            uiState.selectedRealmId = null;
            uiState.selectedDetail = null;
            uiState.confirmDeleteId = null;
            setBanner('ok', 'Realm deleted.');
            refreshModalList();
          } else {
            setBanner('err', (res && res.error) || 'Failed to delete Realm');
          }
        });
        return;
      }
      if (action === 'play-realm') {
        var playId = actionEl.getAttribute('data-id');
        setBanner('info', 'Entering Realm...');
        enterRealm(playId).then(function (res) {
          if (res && res.ok) {
            closeModal();
            if (typeof config.onPlayRealm === 'function') {
              try { config.onPlayRealm(res.realm || res); } catch (_) {}
            }
          } else {
            setBanner('err', (res && res.error) || 'Could not enter Realm');
          }
        });
        return;
      }
    }

    var cardEl = target && typeof target.closest === 'function'
      ? target.closest('.ov-realm-card')
      : null;
    if (cardEl) {
      var id = cardEl.getAttribute('data-realm-id');
      if (id) selectRealmInModal(id);
    }
  }

  var _realmsEscHandler = null;

  function isModalOpen() {
    return !!uiState.open;
  }

  function openModal(opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var highlightId = o.highlightRealmId || (typeof opts === 'string' ? opts : null);
    uiState.open = true;
    uiState.banner = null;
    uiState.confirmDeleteId = null;
    if (highlightId) uiState.selectedRealmId = String(highlightId);
    if (!_realmsEscHandler && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      _realmsEscHandler = function (ev) {
        if (ev && ev.key === 'Escape' && uiState.open) {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
          closeModal();
        }
      };
      window.addEventListener('keydown', _realmsEscHandler, true);
    }
    renderModal();
    return refreshModalList().then(function (res) {
      if (highlightId) {
        selectRealmInModal(String(highlightId));
      }
      return res;
    });
  }

  function closeModal() {
    uiState.open = false;
    if (_realmsEscHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', _realmsEscHandler, true);
      _realmsEscHandler = null;
    }
    var doc = getDocumentSafe();
    var el = doc ? doc.getElementById(MODAL_ID) : null;
    if (el) el.classList.remove('open');
  }

  // ---------------------------------------------------------------------------
  // Configuration & Public Export
  // ---------------------------------------------------------------------------

  function configure(opts) {
    var o = opts || {};
    if (typeof o.apiBase === 'string') config.apiBase = o.apiBase.replace(/\/+$/, '');
    if (o.fetch !== undefined) config.fetchFn = o.fetch;
    if (o.getAuthToken !== undefined) config.getAuthToken = o.getAuthToken;
    if (o.getUser !== undefined) config.getUser = o.getUser;
    if (o.multiplayer !== undefined) config.multiplayer = o.multiplayer;
    if (o.onLoadRealmWorld !== undefined) config.onLoadRealmWorld = o.onLoadRealmWorld;
    if (o.onApplyDelta !== undefined) config.onApplyDelta = o.onApplyDelta;
    if (o.getWorldSnapshot !== undefined) config.getWorldSnapshot = o.getWorldSnapshot;
    if (o.onPlayRealm !== undefined) config.onPlayRealm = o.onPlayRealm;
    if (typeof o.leaseTtlMs === 'number' && o.leaseTtlMs > 0) config.leaseTtlMs = o.leaseTtlMs;
    if (typeof o.heartbeatMs === 'number' && o.heartbeatMs > 0) config.heartbeatMs = o.heartbeatMs;
    if (typeof o.deltaFlushMs === 'number' && o.deltaFlushMs > 0) config.deltaFlushMs = o.deltaFlushMs;
    if (typeof o.guestPollMs === 'number' && o.guestPollMs > 0) config.guestPollMs = o.guestPollMs;
    if (typeof o.checkpointMs === 'number' && o.checkpointMs > 0) config.checkpointMs = o.checkpointMs;
    if (typeof o.checkpointDeltaThreshold === 'number' && o.checkpointDeltaThreshold > 0) {
      config.checkpointDeltaThreshold = o.checkpointDeltaThreshold;
    }
  }

  function onStateChange(cb) {
    if (typeof cb !== 'function') return function () {};
    stateListeners.push(cb);
    return function () {
      var idx = stateListeners.indexOf(cb);
      if (idx !== -1) stateListeners.splice(idx, 1);
    };
  }

  function onHandoff(cb) {
    if (typeof cb !== 'function') return function () {};
    handoffListeners.push(cb);
    return function () {
      var idx = handoffListeners.indexOf(cb);
      if (idx !== -1) handoffListeners.splice(idx, 1);
    };
  }

  function onDelta(cb) {
    if (typeof cb !== 'function') return function () {};
    deltaListeners.push(cb);
    return function () {
      var idx = deltaListeners.indexOf(cb);
      if (idx !== -1) deltaListeners.splice(idx, 1);
    };
  }

  MC.Realms = {
    LEASE_TTL_MS: DEFAULT_LEASE_TTL_MS,
    configure: configure,
    // API client
    list: list,
    create: create,
    joinByCode: joinByCode,
    get: get,
    claimHost: claimHost,
    heartbeat: heartbeat,
    releaseHost: releaseHost,
    pushDeltas: pushDeltas,
    checkpoint: checkpoint,
    manageMember: manageMember,
    delete: deleteRealm,
    deleteRealm: deleteRealm,
    // Auto Host-Handoff Engine
    enterRealm: enterRealm,
    leaveRealm: leaveRealm,
    queueBlockEdit: queueBlockEdit,
    queueDelta: queueDelta,
    flushDeltas: flushDeltas,
    applyDeltas: applyDeltas,
    pollRealmOnce: pollRealmOnce,
    runAutoCheckpoint: runAutoCheckpoint,
    getActiveSession: getActiveSession,
    getPendingDeltas: getPendingDeltas,
    onStateChange: onStateChange,
    onHandoff: onHandoff,
    onDelta: onDelta,
    // UI Modal & Helpers
    openModal: openModal,
    closeModal: closeModal,
    isModalOpen: isModalOpen,
    escHtml: escHtml,
    renderRealmCardHtml: renderRealmCardHtml,
    renderDetailPaneHtml: renderDetailPaneHtml
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
