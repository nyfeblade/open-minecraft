(function (root) {
  'use strict';

  var MC = root.MC = root.MC || {};

  var HEARTBEAT_INTERVAL_MS = 30 * 1000;
  var POLL_INTERVAL_MS = 15 * 1000;
  var SSE_RECONNECT_DELAY_MS = 350;
  var SSE_FAILURE_THRESHOLD = 2;
  var SSE_RETRY_AFTER_POLLS = 4;
  var RATE_LIMIT_MIN_BACKOFF_MS = 10 * 1000;
  var RATE_LIMIT_MAX_BACKOFF_MS = 60 * 1000;
  var TOAST_LIFETIME_MS = 10 * 1000;
  var TOAST_DEDUP_WINDOW_MS = 15 * 1000;
  var MAX_TOASTS = 3;
  var VISIBILITY_STORAGE_KEY = 'openvoxel_presence_v1_visibility';
  var STYLE_ID = 'ov-presence-styles-v1';
  var TOAST_STACK_ID = 'ov-presence-toast-stack';
  var INVITE_MODAL_ID = 'ov-presence-invite-modal';

  var VALID_VISIBILITIES = { friends: true, public: true, invisible: true };

  var state = {
    initialized: false,
    running: false,
    mode: 'idle', // 'idle' | 'sse' | 'poll' | 'paused'
    game: null,
    visibility: 'friends',
    friends: [],
    invites: [],
    unreadDmCount: 0,
    cursor: 0,
    selfPresence: null,
    sseFailures: 0,
    pollCyclesSinceSse: 0,
    rateLimitUntilMs: 0,
    rateLimitBackoffMs: 0,
    sseAbortController: null,
    eventSource: null,
    pollTimer: null,
    heartbeatTimer: null,
    reconnectTimer: null,
    boundVisibilityHandler: null,
    boundPageHideHandler: null,
    platformAuthUnsub: null,
    seenInviteIds: Object.create(null),
    seenDmIds: Object.create(null),
    recentToastKeys: Object.create(null),
    inviteModalCloseFn: null,
    toastTimers: [],
    mountedBadgeContainers: [],
    listeners: {
      friends: [],
      invite: [],
      dm: [],
      state: []
    },
    callbacks: {
      onJoinInvite: null,
      onQuickReply: null,
      onEnsureJoinTarget: null
    },
    env: {
      fetchFn: null,
      EventSourceCtor: null,
      documentRef: null,
      windowRef: null
    },
    pollIntervalMs: POLL_INTERVAL_MS,
    heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
    sseReconnectDelayMs: SSE_RECONNECT_DELAY_MS
  };

  // ---------------------------------------------------------------------------
  // Safe Environment & Escaping Helpers
  // ---------------------------------------------------------------------------

  function getWin() {
    if (state.env.windowRef) return state.env.windowRef;
    if (typeof window !== 'undefined' && window) return window;
    return root || null;
  }

  function getDoc() {
    if (state.env.documentRef) return state.env.documentRef;
    var w = getWin();
    if (w && w.document) return w.document;
    if (typeof document !== 'undefined' && document) return document;
    return null;
  }

  function getFetchFn() {
    if (typeof state.env.fetchFn === 'function') return state.env.fetchFn;
    var w = getWin();
    if (w && typeof w.fetch === 'function') return w.fetch.bind(w);
    if (typeof fetch === 'function') return fetch;
    if (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function') return globalThis.fetch;
    return null;
  }

  function getEventSourceCtor() {
    if (state.env.EventSourceCtor !== undefined) return state.env.EventSourceCtor;
    var w = getWin();
    if (w && typeof w.EventSource === 'function') return w.EventSource;
    if (typeof EventSource === 'function') return EventSource;
    return null;
  }

  function getStorage() {
    try {
      var w = getWin();
      var ls = (w && w.localStorage) || (typeof localStorage !== 'undefined' ? localStorage : null);
      if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') return ls;
    } catch (_) {}
    return null;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCurrentUser() {
    if (MC.Platform && typeof MC.Platform.getUser === 'function') {
      return MC.Platform.getUser();
    }
    return null;
  }

  function getAuthToken() {
    if (MC.Platform && typeof MC.Platform.getToken === 'function') {
      return MC.Platform.getToken();
    }
    return null;
  }

  function isPlatformOnline() {
    if (MC.Platform && typeof MC.Platform.isOnline === 'function') {
      return Boolean(MC.Platform.isOnline());
    }
    return Boolean(getAuthToken());
  }

  function isTabHidden() {
    var doc = getDoc();
    if (!doc) return false;
    if (typeof doc.visibilityState === 'string') {
      return doc.visibilityState === 'hidden';
    }
    return Boolean(doc.hidden);
  }

  function buildAuthHeaders(extra) {
    var headers = Object.assign({ Accept: 'application/json' }, extra || {});
    var token = getAuthToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    return headers;
  }

  function parseRetryAfterMs(headers) {
    if (!headers || typeof headers.get !== 'function') return 0;
    var raw = headers.get('Retry-After') || headers.get('retry-after');
    if (!raw) return 0;
    var secs = Number(raw);
    if (isFinite(secs) && secs > 0) {
      return Math.min(RATE_LIMIT_MAX_BACKOFF_MS, Math.max(1000, Math.ceil(secs * 1000)));
    }
    var dt = Date.parse(raw);
    if (isFinite(dt)) {
      return Math.min(RATE_LIMIT_MAX_BACKOFF_MS, Math.max(1000, dt - Date.now()));
    }
    return 0;
  }

  function recordRateLimit(retryAfterMs) {
    var nextBackoff = state.rateLimitBackoffMs > 0
      ? Math.min(RATE_LIMIT_MAX_BACKOFF_MS, state.rateLimitBackoffMs * 2)
      : Math.min(RATE_LIMIT_MAX_BACKOFF_MS, Math.max(RATE_LIMIT_MIN_BACKOFF_MS, state.pollIntervalMs || RATE_LIMIT_MIN_BACKOFF_MS));
    if (retryAfterMs && retryAfterMs > nextBackoff) {
      nextBackoff = Math.min(RATE_LIMIT_MAX_BACKOFF_MS, retryAfterMs);
    }
    state.rateLimitBackoffMs = nextBackoff;
    state.rateLimitUntilMs = Date.now() + nextBackoff;
    return nextBackoff;
  }

  function clearRateLimit() {
    state.rateLimitBackoffMs = 0;
    state.rateLimitUntilMs = 0;
  }

  function getRateLimitRemainingMs() {
    if (!state.rateLimitUntilMs) return 0;
    return Math.max(0, state.rateLimitUntilMs - Date.now());
  }

  function apiRequest(path, opts) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({ ok: false, offline: true, status: 0, data: null, error: 'Fetch unavailable' });
    }
    var o = opts || {};
    var headers = buildAuthHeaders(o.headers);
    var reqInit = {
      method: o.method || 'GET',
      headers: headers,
      credentials: 'same-origin'
    };
    if (o.keepalive) reqInit.keepalive = true;
    if (o.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      reqInit.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
    }
    return Promise.resolve()
      .then(function () { return fetchFn(path, reqInit); })
      .then(function (res) {
        var retryAfterMs = (res && res.status === 429) ? parseRetryAfterMs(res.headers) : 0;
        if (res && res.status === 429) {
          recordRateLimit(retryAfterMs);
        } else if (res && res.ok) {
          clearRateLimit();
        }
        return res.text().then(function (txt) {
          var parsed = null;
          try { parsed = txt ? JSON.parse(txt) : null; } catch (_) {}
          return {
            ok: Boolean(res.ok && (!parsed || parsed.ok !== false)),
            status: res.status,
            retryAfterMs: retryAfterMs,
            data: parsed,
            error: (parsed && parsed.error) || (!res.ok ? ('HTTP ' + res.status) : null)
          };
        });
      })
      .catch(function (err) {
        return {
          ok: false,
          offline: true,
          status: 0,
          data: null,
          error: (err && err.message) || 'Network unavailable'
        };
      });
  }

  function emitListeners(kind, payload) {
    var list = (state.listeners[kind] || []).slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](payload); } catch (_) {}
    }
  }

  function setMode(nextMode) {
    if (state.mode === nextMode) return;
    state.mode = nextMode;
    emitListeners('state', getState());
  }

  // ---------------------------------------------------------------------------
  // Activity & Join Target Auto-Detection
  // ---------------------------------------------------------------------------

  function formatModeTitle(raw) {
    var key = String(raw || '').trim().toLowerCase();
    if (!key || key === 'default' || key === 'survival') return 'Survival';
    if (key === 'creative') return 'Creative';
    if (key === 'hardcore') return 'Hardcore';
    if (key === 'adventure') return 'Adventure';
    if (key === 'spectator') return 'Spectator';
    if (key === 'skyblock') return 'Skyblock';
    if (key === 'superflat') return 'Superflat';
    if (key === 'spleef') return 'Spleef Arena';
    if (key === 'build_battle') return 'Build Battle';
    if (key === 'skywars') return 'Skywars';
    return key.charAt(0).toUpperCase() + key.slice(1).replace(/[_-]+/g, ' ');
  }

  function deriveActivity(gameArg) {
    var game = gameArg || state.game || null;

    // 1. Skin Studio open?
    var skinStudioOpen = false;
    if (game && game.ui && (game.ui.skinStudioOpen || game.ui.activeOverlay === 'skin_studio')) {
      skinStudioOpen = true;
    } else if (MC.SkinStudio && typeof MC.SkinStudio.isOpen === 'function') {
      try { skinStudioOpen = Boolean(MC.SkinStudio.isOpen()); } catch (_) {}
    }
    if (skinStudioOpen) {
      return {
        status: 'online',
        activity_text: 'In Skin Studio',
        world_mode: '',
        day_num: 0,
        join_type: null,
        join_target: null,
        world_name: ''
      };
    }

    // 2. Active Realm?
    var activeRealm = null;
    if (game && game.activeRealm) {
      activeRealm = (game.activeRealm.id || game.activeRealm.code || game.activeRealm.name)
        ? game.activeRealm
        : (game.activeRealm.realm || null);
    }
    if (!activeRealm && MC.Realms && typeof MC.Realms.getActiveSession === 'function') {
      try {
        var rSess = MC.Realms.getActiveSession();
        if (rSess && rSess.active && rSess.realm) activeRealm = rSess.realm;
      } catch (_) {}
    }
    if (activeRealm && (activeRealm.id || activeRealm.code || activeRealm.name)) {
      var realmName = String(activeRealm.name || 'Realm').trim().slice(0, 60);
      var realmTarget = String(activeRealm.id || activeRealm.code || '').trim().slice(0, 64);
      var realmMode = String(activeRealm.worldMode || activeRealm.gameMode || activeRealm.mode || 'survival');
      var realmDay = Math.max(1, Math.floor(Number(activeRealm.dayNum || (game && (game.dayNum || game.dayCount)) || 1) || 1));
      return {
        status: 'in_realm',
        activity_text: 'In Realm: ' + realmName,
        world_mode: realmMode.slice(0, 32),
        day_num: realmDay,
        join_type: realmTarget ? 'realm' : null,
        join_target: realmTarget || null,
        world_name: realmName
      };
    }

    // 3. Active World / Multiplayer Room?
    var mpStatus = null;
    if (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') {
      try { mpStatus = MC.Multiplayer.getStatus(); } catch (_) {}
    }
    var roomCode = (mpStatus && mpStatus.connected && mpStatus.roomCode)
      ? String(mpStatus.roomCode).trim().toUpperCase()
      : '';

    var isTitleOrPreview = Boolean(
      !game ||
      game.isPreview === true ||
      (game.ui && game.ui.screen === 'title') ||
      game.state === 'title' ||
      game.state === 'menu' ||
      game.onTitleScreen === true
    );
    var inWorld = Boolean(
      game &&
      !isTitleOrPreview &&
      (game.inWorld === true || game.world || game.currentWorldMeta)
    );

    if (inWorld || roomCode) {
      var gmRaw = (game && game.player && game.player.gameMode) ||
        (game && game.currentWorldMeta && (game.currentWorldMeta.gameMode || game.currentWorldMeta.worldMode)) ||
        (game && game.world && game.world.worldMode) ||
        (mpStatus && mpStatus.worldMode) ||
        'survival';
      var modeLabel = formatModeTitle(gmRaw);

      var rawDay = 1;
      if (game) {
        if (typeof game.dayNum === 'number' && isFinite(game.dayNum) && game.dayNum >= 1) {
          rawDay = Math.floor(game.dayNum);
        } else if (typeof game.dayCount === 'number' && isFinite(game.dayCount) && game.dayCount >= 1) {
          rawDay = Math.floor(game.dayCount);
        } else if (game.world && typeof game.world.dayNum === 'number' && isFinite(game.world.dayNum) && game.world.dayNum >= 1) {
          rawDay = Math.floor(game.world.dayNum);
        } else if (game.currentWorldMeta && typeof game.currentWorldMeta.dayNum === 'number' && game.currentWorldMeta.dayNum >= 1) {
          rawDay = Math.floor(game.currentWorldMeta.dayNum);
        }
      }

      var worldName = (game && game.currentWorldMeta && game.currentWorldMeta.name) ||
        (mpStatus && mpStatus.worldName) ||
        (modeLabel + ' World');

      var joinType = null;
      var joinTarget = null;
      if (roomCode) {
        joinType = 'room';
        joinTarget = roomCode;
      } else if (game && game.currentWorldMeta && (game.currentWorldMeta.visitId || game.currentWorldMeta.shareId)) {
        joinType = 'visit';
        joinTarget = String(game.currentWorldMeta.visitId || game.currentWorldMeta.shareId);
      }

      return {
        status: 'in_world',
        activity_text: 'In ' + modeLabel + ' \u00b7 Day ' + rawDay,
        world_mode: String(gmRaw).slice(0, 32),
        day_num: rawDay,
        join_type: joinType,
        join_target: joinTarget,
        world_name: String(worldName).slice(0, 80)
      };
    }

    // 4. Default online status
    return {
      status: 'online',
      activity_text: 'Online',
      world_mode: '',
      day_num: 0,
      join_type: null,
      join_target: null,
      world_name: ''
    };
  }

  // ---------------------------------------------------------------------------
  // Heartbeat & Offline Beacon
  // ---------------------------------------------------------------------------

  function sendHeartbeat(override) {
    var user = getCurrentUser();
    if (!user && !getAuthToken()) {
      return Promise.resolve({ ok: false, skipped: true, error: 'Not signed in' });
    }
    var derived = deriveActivity(state.game);
    var ov = override || {};
    var payload = {
      action: 'heartbeat',
      status: ov.status !== undefined ? ov.status : derived.status,
      activity_text: ov.activity_text !== undefined ? ov.activity_text : (ov.activityText !== undefined ? ov.activityText : derived.activity_text),
      world_mode: ov.world_mode !== undefined ? ov.world_mode : (ov.worldMode !== undefined ? ov.worldMode : derived.world_mode),
      day_num: ov.day_num !== undefined ? ov.day_num : (ov.dayNum !== undefined ? ov.dayNum : derived.day_num),
      join_type: ov.join_type !== undefined ? ov.join_type : (ov.joinType !== undefined ? ov.joinType : derived.join_type),
      join_target: ov.join_target !== undefined ? ov.join_target : (ov.joinTarget !== undefined ? ov.joinTarget : derived.join_target),
      visibility: ov.visibility !== undefined ? ov.visibility : state.visibility
    };

    return apiRequest('/api/presence', {
      method: 'POST',
      body: payload
    }).then(function (r) {
      if (r.ok && r.data && r.data.presence) {
        state.selfPresence = r.data.presence;
      }
      return r;
    });
  }

  function sendOfflineBeacon() {
    var user = getCurrentUser();
    if (!user && !getAuthToken()) return false;
    var bodyStr = JSON.stringify({
      action: 'heartbeat',
      status: 'offline',
      visibility: state.visibility
    });

    var fetchFn = getFetchFn();
    if (fetchFn) {
      try {
        var headers = buildAuthHeaders({ 'Content-Type': 'application/json' });
        var p = fetchFn('/api/presence', {
          method: 'POST',
          headers: headers,
          credentials: 'same-origin',
          keepalive: true,
          body: bodyStr
        });
        if (p && typeof p.catch === 'function') p.catch(function () {});
        return true;
      } catch (_) {}
    }

    var w = getWin();
    var nav = (w && w.navigator) || (typeof navigator !== 'undefined' ? navigator : null);
    if (nav && typeof nav.sendBeacon === 'function') {
      try {
        var blob = typeof Blob === 'function' ? new Blob([bodyStr], { type: 'application/json' }) : bodyStr;
        return Boolean(nav.sendBeacon('/api/presence', blob));
      } catch (_) {}
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Delta Application & Push Event Handling
  // ---------------------------------------------------------------------------

  function applyFriendsList(friends) {
    if (!Array.isArray(friends)) return;
    state.friends = friends.slice();
    emitListeners('friends', state.friends.slice());
    refreshMountedBadgeWidgets();
  }

  function applyInvitesList(invites, explicitNew) {
    if (!Array.isArray(invites)) return;
    state.invites = invites.slice();
    var toNotify = Array.isArray(explicitNew) ? explicitNew : invites;
    for (var i = 0; i < toNotify.length; i++) {
      var inv = toNotify[i];
      if (!inv || !inv.id) continue;
      if (!state.seenInviteIds[inv.id]) {
        state.seenInviteIds[inv.id] = true;
        emitListeners('invite', inv);
        showInviteToast(inv);
      }
    }
  }

  var _dmToastDeduper = null;
  function getDmToastDeduper() {
    if (!_dmToastDeduper && MC.BlockPhysics && typeof MC.BlockPhysics.createDmToastDeduplicator === 'function') {
      _dmToastDeduper = MC.BlockPhysics.createDmToastDeduplicator({ windowMs: 12000 });
    }
    return _dmToastDeduper;
  }

  function applyDmDelta(dms) {
    if (!dms || typeof dms !== 'object') return;
    if (typeof dms.unreadCount === 'number' && isFinite(dms.unreadCount)) {
      state.unreadDmCount = Math.max(0, Math.floor(dms.unreadCount));
    }
    var latest = Array.isArray(dms.latest) ? dms.latest : [];
    var deduper = getDmToastDeduper();
    for (var i = 0; i < latest.length; i++) {
      var dm = latest[i];
      if (!dm || !dm.id) continue;
      if (dm.createdAt && dm.createdAt > state.cursor) {
        state.cursor = dm.createdAt;
      }
      if (dm.readAt && Number(dm.readAt) > 0) {
        state.seenDmIds[dm.id] = true;
        continue;
      }
      if (!state.seenDmIds[dm.id]) {
        state.seenDmIds[dm.id] = true;
        emitListeners('dm', dm);
        if (!deduper || deduper.shouldShow(dm)) {
          showDmToast(dm);
        }
      }
    }
  }

  function applyFullSnapshot(data) {
    if (!data || typeof data !== 'object') return;
    if (data.self) state.selfPresence = data.self;
    if (Array.isArray(data.friends)) applyFriendsList(data.friends);
    if (Array.isArray(data.invites)) applyInvitesList(data.invites);
    if (data.dms) applyDmDelta(data.dms);
    if (typeof data.cursor === 'number' && data.cursor > state.cursor) {
      state.cursor = data.cursor;
    } else if (typeof data.serverTime === 'number' && data.serverTime > state.cursor) {
      state.cursor = data.serverTime;
    }
  }

  function fetchDelta() {
    var user = getCurrentUser();
    if (!user && !getAuthToken()) {
      return Promise.resolve({ ok: false, skipped: true, error: 'Not signed in' });
    }
    var qs = state.cursor > 0 ? ('?since=' + encodeURIComponent(String(state.cursor))) : '';
    return apiRequest('/api/presence' + qs, { method: 'GET' }).then(function (r) {
      if (r.ok && r.data) {
        applyFullSnapshot(r.data);
      }
      return r;
    });
  }

  // ---------------------------------------------------------------------------
  // Adaptive SSE + Polling Transport Engine
  // ---------------------------------------------------------------------------

  function stopTransportOnly() {
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
    if (state.sseAbortController) {
      try { state.sseAbortController.abort(); } catch (_) {}
      state.sseAbortController = null;
    }
    if (state.eventSource) {
      try { state.eventSource.close(); } catch (_) {}
      state.eventSource = null;
    }
  }

  function stopHeartbeatTimer() {
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = null;
    }
  }

  function startHeartbeatTimer() {
    stopHeartbeatTimer();
    state.heartbeatTimer = setInterval(function () {
      if (!state.running || isTabHidden()) return;
      if (getRateLimitRemainingMs() > 0) return;
      sendHeartbeat();
    }, state.heartbeatIntervalMs);
  }

  function handleSseFrame(eventName, eventId, dataText) {
    if (eventId) {
      var idNum = Number(eventId);
      if (isFinite(idNum) && idNum > state.cursor) state.cursor = idNum;
    }
    if (!dataText) return;
    var parsed = null;
    try { parsed = JSON.parse(dataText); } catch (_) { return; }

    if (eventName === 'presence') {
      if (parsed.self) state.selfPresence = parsed.self;
      if (Array.isArray(parsed.friends)) applyFriendsList(parsed.friends);
    } else if (eventName === 'invite') {
      applyInvitesList(parsed.invites || [], parsed.newInvites);
    } else if (eventName === 'dm') {
      applyDmDelta(parsed);
    } else if (eventName === 'reconnect') {
      if (typeof parsed.cursor === 'number' && parsed.cursor > state.cursor) {
        state.cursor = parsed.cursor;
      }
    }
  }

  function parseSseBuffer(buffer, onFrame) {
    var normalized = buffer.replace(/\r\n/g, '\n');
    var idx;
    while ((idx = normalized.indexOf('\n\n')) !== -1) {
      var rawBlock = normalized.slice(0, idx);
      normalized = normalized.slice(idx + 2);
      if (!rawBlock.trim()) continue;
      var lines = rawBlock.split('\n');
      var evName = 'message';
      var evId = null;
      var dataParts = [];
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        if (!line || line.charAt(0) === ':') continue;
        var colon = line.indexOf(':');
        var field = colon === -1 ? line : line.slice(0, colon);
        var val = colon === -1 ? '' : line.slice(colon + 1);
        if (val.charAt(0) === ' ') val = val.slice(1);
        if (field === 'event') evName = val;
        else if (field === 'id') evId = val;
        else if (field === 'data') dataParts.push(val);
      }
      if (dataParts.length > 0) {
        onFrame(evName, evId, dataParts.join('\n'));
      }
    }
    return normalized;
  }

  function schedulePollCycle(immediate, initialDelayMs) {
    stopTransportOnly();
    if (!state.running || isTabHidden()) {
      setMode('paused');
      return;
    }
    setMode('poll');

    function runOnce() {
      if (!state.running || isTabHidden()) {
        setMode('paused');
        return;
      }
      var rlWait = getRateLimitRemainingMs();
      if (rlWait > 0) {
        state.pollTimer = setTimeout(runOnce, rlWait);
        return;
      }
      fetchDelta().then(function (r) {
        if (!state.running || isTabHidden()) {
          setMode('paused');
          return;
        }
        if (r && r.status === 429) {
          var delay = Math.max(state.pollIntervalMs, getRateLimitRemainingMs() || RATE_LIMIT_MIN_BACKOFF_MS);
          state.pollTimer = setTimeout(runOnce, delay);
          return;
        }
        state.pollCyclesSinceSse++;
        if (state.pollCyclesSinceSse >= SSE_RETRY_AFTER_POLLS) {
          state.pollCyclesSinceSse = 0;
          state.sseFailures = 0;
          connectSse();
          return;
        }
        state.pollTimer = setTimeout(runOnce, state.pollIntervalMs);
      });
    }

    var startWait = Math.max(initialDelayMs || 0, getRateLimitRemainingMs());
    if (immediate && startWait === 0) {
      runOnce();
    } else {
      state.pollTimer = setTimeout(runOnce, startWait > 0 ? startWait : state.pollIntervalMs);
    }
  }

  function handleSseFailure(opts) {
    if (!state.running || isTabHidden()) return;
    if (opts && opts.rateLimited) {
      var backoff = recordRateLimit(opts.retryAfterMs || 0);
      state.sseFailures = SSE_FAILURE_THRESHOLD;
      state.pollCyclesSinceSse = 0;
      schedulePollCycle(false, backoff);
      return;
    }
    state.sseFailures++;
    if (state.sseFailures >= SSE_FAILURE_THRESHOLD) {
      state.pollCyclesSinceSse = 0;
      schedulePollCycle(true);
    } else {
      state.reconnectTimer = setTimeout(function () {
        if (state.running && !isTabHidden()) connectSse();
      }, state.sseReconnectDelayMs * 2);
    }
  }

  function connectSseViaFetch(url) {
    var fetchFn = getFetchFn();
    if (!fetchFn) return false;
    var rlRem = getRateLimitRemainingMs();
    if (rlRem > 0) {
      schedulePollCycle(false, rlRem);
      return true;
    }
    var ac = typeof AbortController === 'function' ? new AbortController() : null;
    state.sseAbortController = ac;
    setMode('sse');

    var headers = buildAuthHeaders({ Accept: 'text/event-stream' });
    if (state.cursor > 0) headers['Last-Event-ID'] = String(state.cursor);

    Promise.resolve()
      .then(function () {
        return fetchFn(url, {
          method: 'GET',
          headers: headers,
          credentials: 'same-origin',
          signal: ac ? ac.signal : undefined
        });
      })
      .then(function (res) {
        if (!state.running || isTabHidden() || (ac && ac.signal.aborted)) return;
        if (res && res.status === 429) {
          handleSseFailure({ rateLimited: true, retryAfterMs: parseRetryAfterMs(res.headers) });
          return;
        }
        var ct = (res && res.headers && typeof res.headers.get === 'function')
          ? String(res.headers.get('Content-Type') || '').toLowerCase()
          : '';
        if (!res || !res.ok || ct.indexOf('text/event-stream') === -1 || !res.body || typeof res.body.getReader !== 'function') {
          handleSseFailure();
          return;
        }

        clearRateLimit();
        state.sseFailures = 0;
        var reader = res.body.getReader();
        var decoder = typeof TextDecoder === 'function' ? new TextDecoder() : null;
        var buf = '';

        function pump() {
          return reader.read().then(function (chunk) {
            if (!state.running || isTabHidden() || (ac && ac.signal.aborted)) {
              try { reader.cancel(); } catch (_) {}
              return;
            }
            if (chunk.done) {
              if (buf) parseSseBuffer(buf + '\n\n', handleSseFrame);
              state.sseAbortController = null;
              if (state.running && !isTabHidden()) {
                state.reconnectTimer = setTimeout(function () {
                  if (state.running && !isTabHidden()) connectSse();
                }, state.sseReconnectDelayMs);
              }
              return;
            }
            var str = '';
            if (typeof chunk.value === 'string') {
              str = chunk.value;
            } else if (decoder && chunk.value) {
              str = decoder.decode(chunk.value, { stream: true });
            }
            buf = parseSseBuffer(buf + str, handleSseFrame);
            return pump();
          });
        }

        return pump().catch(function () {
          if (ac && ac.signal.aborted) return;
          handleSseFailure();
        });
      })
      .catch(function () {
        if (ac && ac.signal.aborted) return;
        handleSseFailure();
      });

    return true;
  }

  function connectSseViaEventSource(url) {
    var ESCtor = getEventSourceCtor();
    if (!ESCtor) return false;
    try {
      var es = new ESCtor(url, { withCredentials: true });
      state.eventSource = es;
      setMode('sse');

      var attach = function (name) {
        es.addEventListener(name, function (ev) {
          state.sseFailures = 0;
          handleSseFrame(name, ev.lastEventId || null, ev.data || '');
        });
      };
      attach('presence');
      attach('invite');
      attach('dm');
      attach('reconnect');

      es.onerror = function () {
        try { es.close(); } catch (_) {}
        if (state.eventSource === es) state.eventSource = null;
        handleSseFailure();
      };
      return true;
    } catch (_) {
      return false;
    }
  }

  function connectSse() {
    stopTransportOnly();
    if (!state.running) {
      setMode('idle');
      return;
    }
    if (isTabHidden()) {
      setMode('paused');
      return;
    }
    var user = getCurrentUser();
    if (!user && !getAuthToken()) {
      setMode('idle');
      return;
    }

    var qs = '?stream=1' + (state.cursor > 0 ? ('&since=' + encodeURIComponent(String(state.cursor))) : '');
    var url = '/api/presence' + qs;

    // Prefer fetch-based SSE when Bearer token is present or ReadableStream is available;
    // otherwise try native EventSource; finally fall back to 15s polling.
    var hasToken = Boolean(getAuthToken());
    if (hasToken && getFetchFn()) {
      if (connectSseViaFetch(url)) return;
    } else if (!hasToken && getEventSourceCtor()) {
      if (connectSseViaEventSource(url)) return;
    } else if (getFetchFn()) {
      if (connectSseViaFetch(url)) return;
    }
    schedulePollCycle(true);
  }

  function handleVisibilityChange() {
    if (!state.running) return;
    if (isTabHidden()) {
      stopTransportOnly();
      stopHeartbeatTimer();
      setMode('paused');
    } else {
      state.sseFailures = 0;
      sendHeartbeat();
      startHeartbeatTimer();
      connectSse();
    }
  }

  function handlePageHide() {
    sendOfflineBeacon();
  }

  function attachBrowserHooks() {
    var doc = getDoc();
    var w = getWin();
    if (doc && typeof doc.addEventListener === 'function' && !state.boundVisibilityHandler) {
      state.boundVisibilityHandler = handleVisibilityChange;
      doc.addEventListener('visibilitychange', state.boundVisibilityHandler);
    }
    if (w && typeof w.addEventListener === 'function' && !state.boundPageHideHandler) {
      state.boundPageHideHandler = handlePageHide;
      w.addEventListener('pagehide', state.boundPageHideHandler);
    }
  }

  function detachBrowserHooks() {
    var doc = getDoc();
    var w = getWin();
    if (doc && typeof doc.removeEventListener === 'function' && state.boundVisibilityHandler) {
      doc.removeEventListener('visibilitychange', state.boundVisibilityHandler);
      state.boundVisibilityHandler = null;
    }
    if (w && typeof w.removeEventListener === 'function' && state.boundPageHideHandler) {
      w.removeEventListener('pagehide', state.boundPageHideHandler);
      state.boundPageHideHandler = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Invite & Privacy API Actions
  // ---------------------------------------------------------------------------

  function setVisibility(vis) {
    var v = String(vis || '').trim().toLowerCase();
    if (!VALID_VISIBILITIES[v]) {
      return Promise.resolve({ ok: false, error: 'Invalid visibility' });
    }
    state.visibility = v;
    var ls = getStorage();
    if (ls) {
      try { ls.setItem(VISIBILITY_STORAGE_KEY, v); } catch (_) {}
    }
    return sendHeartbeat({ visibility: v });
  }

  function getVisibility() {
    return state.visibility;
  }

  function sendInvite(opts) {
    var o = opts || {};
    var derived = deriveActivity(o.game || state.game);
    var joinType = o.joinType || o.join_type || derived.join_type;
    var joinTarget = o.joinTarget || o.join_target || derived.join_target;
    var worldName = o.worldName || o.world_name || derived.world_name || 'OpenVoxel World';

    if (!joinType || !joinTarget) {
      return Promise.resolve({
        ok: false,
        code: 'NO_JOIN_TARGET',
        error: 'Host a room or join a realm before inviting friends.'
      });
    }

    var body = {
      action: 'send_invite',
      join_type: joinType,
      join_target: joinTarget,
      world_name: worldName,
      message: o.message || o.note || ''
    };
    if (o.toUserId || o.to_user_id) body.to_user_id = o.toUserId || o.to_user_id;
    else if (o.to || o.toUsername || o.username) body.to = o.to || o.toUsername || o.username;

    return apiRequest('/api/presence', {
      method: 'POST',
      body: body
    });
  }

  function respondInvite(inviteId, response) {
    var id = String(inviteId || '').trim();
    if (!id) return Promise.resolve({ ok: false, error: 'inviteId is required' });
    return apiRequest('/api/presence', {
      method: 'POST',
      body: {
        action: 'respond_invite',
        invite_id: id,
        response: response
      }
    }).then(function (r) {
      if (r.ok) {
        state.invites = state.invites.filter(function (inv) { return inv.id !== id; });
      }
      return r;
    });
  }

  function dispatchJoinInvite(invite) {
    if (!invite) return;
    if (typeof state.callbacks.onJoinInvite === 'function') {
      try {
        state.callbacks.onJoinInvite(invite);
        return;
      } catch (_) {}
    }
    var g = state.game;
    if (invite.joinType === 'room') {
      if (g && typeof g.joinOnlineRoom === 'function') {
        g.joinOnlineRoom(invite.joinTarget);
      } else if (MC.Multiplayer && typeof MC.Multiplayer.joinOnlineRoom === 'function') {
        MC.Multiplayer.joinOnlineRoom(invite.joinTarget);
      }
    } else if (invite.joinType === 'realm') {
      if (MC.Realms && typeof MC.Realms.enterRealm === 'function') {
        MC.Realms.enterRealm(invite.joinTarget);
      } else if (g && typeof g.openRealms === 'function') {
        g.openRealms(invite.joinTarget);
      }
    } else if (invite.joinType === 'visit') {
      if (MC.Snapshots && typeof MC.Snapshots.openVisitToken === 'function') {
        MC.Snapshots.openVisitToken(invite.joinTarget, g);
      } else if (MC.CloudWorlds && typeof MC.CloudWorlds.visitWorld === 'function') {
        MC.CloudWorlds.visitWorld(invite.joinTarget);
      } else if (g && typeof g.joinOnlineRoom === 'function') {
        g.joinOnlineRoom(invite.joinTarget);
      }
    }
  }

  function dispatchQuickReply(senderUsername, dm) {
    if (typeof state.callbacks.onQuickReply === 'function') {
      try {
        state.callbacks.onQuickReply(senderUsername, dm);
        return;
      } catch (_) {}
    }
    if (state.game && typeof state.game.openOnlineHub === 'function') {
      try {
        state.game.openOnlineHub('messages', senderUsername ? { messageTarget: senderUsername } : undefined);
        return;
      } catch (_) {}
    }
    if (state.game && typeof state.game.openMessages === 'function') {
      try { state.game.openMessages(senderUsername); return; } catch (_) {}
    }
    if (state.game && state.game.onlineHub && typeof state.game.onlineHub.openMessages === 'function') {
      try { state.game.onlineHub.openMessages(senderUsername); return; } catch (_) {}
    }
  }

  // ---------------------------------------------------------------------------
  // Minecraft-Styled Toast Popups, Live Friends Badges & Invite Modal
  // ---------------------------------------------------------------------------

  function injectStyles(doc) {
    if (!doc || typeof doc.getElementById !== 'function' || doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.ov-pres-toast-stack{position:fixed;bottom:16px;right:14px;z-index:9990;display:flex;flex-direction:column-reverse;gap:8px;width:min(312px,calc(100vw - 28px));pointer-events:none;font-family:\'Minecraft\',monospace}',
      '@media(max-width:1360px){.ov-pres-toast-stack{bottom:120px}}',
      '.ov-pres-toast{pointer-events:auto;background:rgba(16,16,16,0.95);border:2px solid #ffff55;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.14),0 6px 20px rgba(0,0,0,0.75);padding:10px 12px;color:#ffffff;display:flex;flex-direction:column;gap:6px;border-radius:0}',
      '.ov-pres-toast.dm{border-color:#55ffff}',
      '.ov-pres-toast-hdr{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:#ffffa0;text-shadow:1px 1px 0 #000000}',
      '.ov-pres-toast.dm .ov-pres-toast-hdr{color:#55ffff}',
      '.ov-pres-toast-body{font-size:13px;color:#ffffff;text-shadow:1px 1px 0 #000000;line-height:1.35;word-break:break-word}',
      '.ov-pres-toast-note{font-size:11px;color:#cccccc;background:rgba(255,255,255,0.06);padding:4px 6px;border-left:2px solid #888888;word-break:break-word}',
      '.ov-pres-toast-actions{display:flex;gap:6px;justify-content:flex-end;margin-top:2px}',
      '.ov-pres-btn{background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#e0e0e0;text-shadow:2px 2px 0 #3f3f3f;padding:5px 10px;font-family:\'Minecraft\',monospace;font-size:12px;cursor:pointer;white-space:nowrap;border-radius:0}',
      '.ov-pres-btn:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0}',
      '.ov-pres-btn.green{color:#55ff55;text-shadow:2px 2px 0 #153f15}',
      '.ov-pres-btn.cyan{color:#55ffff;text-shadow:2px 2px 0 #153f3f}',
      '.ov-pres-btn.active{border-color:#ffff55;color:#ffffa0}',
      '.ov-pres-friends-list{display:flex;flex-direction:column;gap:6px;font-family:\'Minecraft\',monospace;color:#ffffff}',
      '.ov-pres-friend-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;background:rgba(0,0,0,0.62);border:2px solid #444444;border-radius:0}',
      '.ov-pres-friend-meta{display:flex;align-items:center;gap:8px;min-width:0;flex:1}',
      '.ov-pres-dot{width:10px;height:10px;flex-shrink:0;border:2px solid #000000;display:inline-block}',
      '.ov-pres-dot.online{background:#55ff55}',
      '.ov-pres-dot.away{background:#ffaa00}',
      '.ov-pres-dot.offline{background:#777777}',
      '.ov-pres-friend-text{display:flex;flex-direction:column;min-width:0}',
      '.ov-pres-friend-name{font-size:13px;color:#ffffff;text-shadow:1px 1px 0 #000000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ov-pres-friend-act{font-size:11px;color:#aaaaaa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ov-pres-friend-btns{display:flex;gap:5px;flex-shrink:0}',
      '.ov-pres-empty{font-size:12px;color:#aaaaaa;padding:8px 4px}',
      '.ov-pres-modal-backdrop{position:fixed;inset:0;z-index:9995;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:16px;font-family:\'Minecraft\',monospace}',
      '.ov-pres-modal{width:min(520px,100%);max-height:84vh;background:#1a1a1a;border:3px solid #555555;box-shadow:0 12px 36px rgba(0,0,0,0.85);color:#ffffff;display:flex;flex-direction:column;overflow:hidden;border-radius:0}',
      '.ov-pres-modal-hdr{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:#0d0d0d;border-bottom:2px solid #3f3f3f}',
      '.ov-pres-modal-title{font-size:15px;color:#ffffa0;text-shadow:2px 2px 0 #3f3f28}',
      '.ov-pres-modal-body{padding:12px;display:flex;flex-direction:column;gap:10px;overflow-y:auto}',
      '.ov-pres-input{width:100%;background:#000000;border:2px solid #a0a0a0;color:#ffffff;padding:6px 8px;font-family:\'Minecraft\',monospace;font-size:12px;outline:none;box-sizing:border-box;border-radius:0}',
      '.ov-pres-vis-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:6px 8px;background:rgba(0,0,0,0.5);border:1px solid #3a3a3a;font-size:11px}',
      '.ov-pres-notice{padding:6px 8px;font-size:12px;background:#000000;border:2px solid #55ff55;color:#aaffaa}',
      '.ov-pres-notice.err{border-color:#ff5555;color:#ffaaaa}'
    ].join('');
    var parent = doc.head || doc.documentElement;
    if (parent && typeof parent.appendChild === 'function') {
      parent.appendChild(style);
    }
  }

  function isDuplicateToast(stack, idAttr, idVal, contentKey) {
    var now = Date.now();
    // Prune expired entries occasionally
    var keys = Object.keys(state.recentToastKeys);
    if (keys.length > 64) {
      for (var k = 0; k < keys.length; k++) {
        if (now - state.recentToastKeys[keys[k]] > TOAST_DEDUP_WINDOW_MS) {
          delete state.recentToastKeys[keys[k]];
        }
      }
    }
    if (stack && stack.children) {
      for (var i = 0; i < stack.children.length; i++) {
        var child = stack.children[i];
        if (!child || typeof child.getAttribute !== 'function') continue;
        if (idVal && child.getAttribute(idAttr) === idVal) return true;
        if (contentKey && child.getAttribute('data-toast-key') === contentKey) return true;
      }
    }
    if (idVal) {
      var idKey = idAttr + ':' + idVal;
      if (state.recentToastKeys[idKey] && (now - state.recentToastKeys[idKey]) < TOAST_DEDUP_WINDOW_MS) {
        return true;
      }
      state.recentToastKeys[idKey] = now;
    }
    if (contentKey) {
      if (state.recentToastKeys[contentKey] && (now - state.recentToastKeys[contentKey]) < TOAST_DEDUP_WINDOW_MS) {
        return true;
      }
      state.recentToastKeys[contentKey] = now;
    }
    return false;
  }

  function isMessagesViewActive(doc) {
    if (!doc || typeof doc.getElementById !== 'function') return false;
    var mount = doc.getElementById('ov-hub-messages-mount');
    if (!mount) return false;
    var p = mount.parentNode;
    while (p) {
      if (p.className && String(p.className).indexOf('open') !== -1) return true;
      p = p.parentNode;
    }
    return false;
  }

  function ensureToastStack(doc) {
    if (!doc) return null;
    injectStyles(doc);
    var stack = typeof doc.getElementById === 'function' ? doc.getElementById(TOAST_STACK_ID) : null;
    if (!stack) {
      stack = doc.createElement('div');
      stack.id = TOAST_STACK_ID;
      stack.className = 'ov-pres-toast-stack';
      var host = doc.body || doc.documentElement;
      if (host && typeof host.appendChild === 'function') {
        host.appendChild(stack);
      }
    }
    while (stack.children && stack.children.length >= MAX_TOASTS) {
      var oldest = stack.children[0];
      if (oldest && typeof oldest.__ovRemove === 'function') {
        oldest.__ovRemove();
      } else {
        stack.removeChild(oldest);
      }
    }
    return stack;
  }

  function showInviteToast(invite) {
    var doc = getDoc();
    if (!doc || !invite) return null;
    var idStr = invite.id ? String(invite.id) : '';
    var contentKey = 'inv:' + String(invite.fromUsername || '').trim().toLowerCase() + '|' +
      String(invite.joinType || '').trim().toLowerCase() + '|' +
      String(invite.joinTarget || '').trim().toLowerCase();
    var existingStack = typeof doc.getElementById === 'function' ? doc.getElementById(TOAST_STACK_ID) : null;
    if (isDuplicateToast(existingStack, 'data-invite-id', idStr, contentKey)) return null;
    var stack = ensureToastStack(doc);
    if (!stack) return null;

    var el = doc.createElement('div');
    el.className = 'ov-pres-toast invite';
    el.setAttribute('data-invite-id', idStr);
    el.setAttribute('data-toast-key', contentKey);

    var fromName = escapeHtml(invite.fromUsername || 'Friend');
    var worldName = escapeHtml(invite.worldName || 'World');
    var noteHtml = invite.message
      ? '<div class="ov-pres-toast-note">&ldquo;' + escapeHtml(invite.message) + '&rdquo;</div>'
      : '';

    el.innerHTML =
      '<div class="ov-pres-toast-hdr"><span>WORLD INVITE</span><span>' + escapeHtml(String(invite.joinType || 'world').toUpperCase()) + '</span></div>' +
      '<div class="ov-pres-toast-body"><strong>' + fromName + '</strong> invited you to &ldquo;' + worldName + '&rdquo;</div>' +
      noteHtml +
      '<div class="ov-pres-toast-actions">' +
        '<button type="button" class="ov-pres-btn green" data-pres-toast="join">Join Now</button>' +
        '<button type="button" class="ov-pres-btn" data-pres-toast="dismiss">Dismiss</button>' +
      '</div>';

    var removed = false;
    var timer = null;
    function removeEl() {
      if (removed) return;
      removed = true;
      if (timer) {
        clearTimeout(timer);
        var ti = state.toastTimers.indexOf(timer);
        if (ti !== -1) state.toastTimers.splice(ti, 1);
        timer = null;
      }
      if (el.parentNode) el.parentNode.removeChild(el);
    }
    el.__ovRemove = removeEl;

    timer = setTimeout(removeEl, TOAST_LIFETIME_MS);
    state.toastTimers.push(timer);

    el.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-pres-toast');
      if (act === 'join') {
        removeEl();
        respondInvite(invite.id, 'accepted').then(function (r) {
          if (r.ok || r.offline) {
            dispatchJoinInvite(invite);
          } else if (state.game && state.game.ui && typeof state.game.ui.showToast === 'function') {
            state.game.ui.showToast(r.error || 'Invite expired or unavailable.');
          }
        });
      } else if (act === 'dismiss') {
        removeEl();
        respondInvite(invite.id, 'declined');
      }
    });

    stack.appendChild(el);
    return el;
  }

  function showDmToast(dm) {
    var doc = getDoc();
    if (!doc || !dm) return null;
    if (isMessagesViewActive(doc)) return null;
    var idStr = dm.id ? String(dm.id) : '';
    var rawBody = String(dm.preview || dm.body || '').trim().toLowerCase();
    var contentKey = 'dm:' + String(dm.senderUsername || '').trim().toLowerCase() + '|' + rawBody;
    var existingStack = typeof doc.getElementById === 'function' ? doc.getElementById(TOAST_STACK_ID) : null;
    if (isDuplicateToast(existingStack, 'data-dm-id', idStr, contentKey)) return null;
    var stack = ensureToastStack(doc);
    if (!stack) return null;

    var el = doc.createElement('div');
    el.className = 'ov-pres-toast dm';
    el.setAttribute('data-dm-id', idStr);
    el.setAttribute('data-toast-key', contentKey);

    var sender = escapeHtml(dm.senderUsername || 'Player');
    var preview = escapeHtml(dm.preview || dm.body || '');

    el.innerHTML =
      '<div class="ov-pres-toast-hdr"><span>DIRECT MESSAGE</span><span>NEW</span></div>' +
      '<div class="ov-pres-toast-body"><strong>' + sender + '</strong>: ' + preview + '</div>' +
      '<div class="ov-pres-toast-actions">' +
        '<button type="button" class="ov-pres-btn cyan" data-pres-dm-toast="reply">Reply</button>' +
        '<button type="button" class="ov-pres-btn" data-pres-dm-toast="dismiss">Dismiss</button>' +
      '</div>';

    var removed = false;
    var timer = null;
    function removeEl() {
      if (removed) return;
      removed = true;
      if (timer) {
        clearTimeout(timer);
        var ti = state.toastTimers.indexOf(timer);
        if (ti !== -1) state.toastTimers.splice(ti, 1);
        timer = null;
      }
      if (el.parentNode) el.parentNode.removeChild(el);
    }
    el.__ovRemove = removeEl;

    timer = setTimeout(removeEl, TOAST_LIFETIME_MS);
    state.toastTimers.push(timer);

    el.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-pres-dm-toast');
      removeEl();
      if (act === 'reply') {
        dispatchQuickReply(dm.senderUsername || '', dm);
      }
    });

    stack.appendChild(el);
    return el;
  }

  function statusDotClass(friend) {
    if (!friend || !friend.online || friend.status === 'offline') return 'offline';
    if (friend.status === 'away') return 'away';
    return 'online';
  }

  function buildFriendBadgesHtml(friends, opts) {
    var o = opts || {};
    var list = Array.isArray(friends) ? friends : state.friends;
    if (!list || list.length === 0) {
      return '<div class="ov-pres-friends-list"><div class="ov-pres-empty">No friends currently online.</div></div>';
    }
    var rows = list.map(function (f) {
      var dotCls = statusDotClass(f);
      var uname = escapeHtml(f.username || 'Friend');
      var actText = escapeHtml(f.activityText || (dotCls === 'away' ? 'Away' : (dotCls === 'online' ? 'Online' : 'Offline')));
      var joinBtn = (f.online && f.joinType && f.joinTarget)
        ? '<button type="button" class="ov-pres-btn green" data-pres-join-type="' + escapeHtml(f.joinType) + '" data-pres-join-target="' + escapeHtml(f.joinTarget) + '" data-pres-friend-name="' + uname + '">Join</button>'
        : '';
      var inviteBtn = o.hideInviteButton
        ? ''
        : '<button type="button" class="ov-pres-btn" data-pres-invite-user="' + escapeHtml(f.userId || f.username || '') + '" data-pres-invite-name="' + uname + '">Invite to World</button>';
      var dmBtn = o.hideDmButton
        ? ''
        : '<button type="button" class="ov-pres-btn cyan" data-pres-dm-user="' + uname + '">DM</button>';
      return (
        '<div class="ov-pres-friend-row">' +
          '<div class="ov-pres-friend-meta">' +
            '<span class="ov-pres-dot ' + dotCls + '" title="' + escapeHtml(f.status || dotCls) + '"></span>' +
            '<div class="ov-pres-friend-text">' +
              '<span class="ov-pres-friend-name">' + uname + '</span>' +
              '<span class="ov-pres-friend-act">' + actText + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="ov-pres-friend-btns">' + joinBtn + inviteBtn + dmBtn + '</div>' +
        '</div>'
      );
    }).join('');
    return '<div class="ov-pres-friends-list">' + rows + '</div>';
  }

  function renderFriendBadges(containerEl, opts) {
    var o = opts || {};
    var list = Array.isArray(o.friends) ? o.friends : state.friends;
    var html = buildFriendBadgesHtml(list, o);
    if (!containerEl) return html;

    var doc = containerEl.ownerDocument || getDoc();
    if (doc) injectStyles(doc);
    containerEl.innerHTML = html;

    if (!containerEl.__ovPresBound) {
      containerEl.__ovPresBound = true;
      containerEl.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
        if (!btn) return;
        var joinTarget = btn.getAttribute('data-pres-join-target');
        var joinType = btn.getAttribute('data-pres-join-type');
        if (joinTarget && joinType) {
          dispatchJoinInvite({
            joinType: joinType,
            joinTarget: joinTarget,
            fromUsername: btn.getAttribute('data-pres-friend-name') || ''
          });
          return;
        }
        var inviteUserId = btn.getAttribute('data-pres-invite-user');
        var inviteName = btn.getAttribute('data-pres-invite-name');
        if (inviteUserId || inviteName) {
          if (typeof o.onInviteClick === 'function') {
            o.onInviteClick({ userId: inviteUserId, username: inviteName });
          } else {
            sendInvite({ toUserId: inviteUserId, to: inviteName, game: o.game || state.game }).then(function (r) {
              var uiRef = (o.game && o.game.ui) || (state.game && state.game.ui) || null;
              if (r && r.ok) {
                if (uiRef && typeof uiRef.showToast === 'function') {
                  uiRef.showToast('World invite sent to ' + (inviteName || 'friend') + '!');
                }
              } else if (r && r.code === 'NO_JOIN_TARGET') {
                openInviteModal(o.game || state.game);
              } else if (uiRef && typeof uiRef.showToast === 'function') {
                uiRef.showToast((r && r.error) || 'Could not send world invite.');
              }
            });
          }
          return;
        }
        var dmUser = btn.getAttribute('data-pres-dm-user');
        if (dmUser) {
          dispatchQuickReply(dmUser, null);
        }
      });
    }

    if (!o.friends && state.mountedBadgeContainers.indexOf(containerEl) === -1) {
      state.mountedBadgeContainers.push(containerEl);
    }
    return html;
  }

  function refreshMountedBadgeWidgets() {
    var active = [];
    for (var i = 0; i < state.mountedBadgeContainers.length; i++) {
      var el = state.mountedBadgeContainers[i];
      if (!el || (el.isConnected === false)) continue;
      el.innerHTML = buildFriendBadgesHtml(state.friends, {});
      active.push(el);
    }
    state.mountedBadgeContainers = active;
  }

  function openInviteModal(gameArg, opts) {
    var doc = getDoc();
    if (!doc) return null;
    injectStyles(doc);
    var game = gameArg || state.game || null;
    var o = opts || {};

    var existing = typeof doc.getElementById === 'function' ? doc.getElementById(INVITE_MODAL_ID) : null;
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    if (typeof state.inviteModalCloseFn === 'function') {
      try { state.inviteModalCloseFn(); } catch (_) {}
      state.inviteModalCloseFn = null;
    }

    var backdrop = doc.createElement('div');
    backdrop.id = INVITE_MODAL_ID;
    backdrop.className = 'ov-pres-modal-backdrop';

    var notice = null;
    var modalFriends = Array.isArray(o.friends) ? o.friends.slice() : state.friends.slice();
    var win = getWin();

    function onModalKeyDown(ev) {
      if (ev && ev.key === 'Escape') {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
        close();
      }
    }

    function close() {
      if (win && typeof win.removeEventListener === 'function') {
        try { win.removeEventListener('keydown', onModalKeyDown, true); } catch (_) {}
      }
      if (state.inviteModalCloseFn === close) state.inviteModalCloseFn = null;
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    }
    state.inviteModalCloseFn = close;
    if (win && typeof win.addEventListener === 'function') {
      try { win.addEventListener('keydown', onModalKeyDown, true); } catch (_) {}
    }

    function renderModal() {
      var activity = deriveActivity(game);
      var targetLabel = activity.join_target
        ? (String(activity.join_type || 'room').toUpperCase() + ': ' + activity.join_target + (activity.world_name ? (' (' + activity.world_name + ')') : ''))
        : 'Not currently hosting a joinable room or realm';

      var noticeHtml = notice
        ? '<div class="ov-pres-notice ' + (notice.err ? 'err' : '') + '">' + escapeHtml(notice.text) + '</div>'
        : '';

      var visBtns = ['friends', 'public', 'invisible'].map(function (v) {
        var label = v === 'friends' ? 'Friends Only' : (v === 'public' ? 'Public' : 'Invisible');
        var activeCls = state.visibility === v ? ' active' : '';
        return '<button type="button" class="ov-pres-btn' + activeCls + '" data-pres-vis="' + v + '">' + label + '</button>';
      }).join('');

      var rowsHtml = modalFriends.length === 0
        ? '<div class="ov-pres-empty">No online friends available to invite right now.</div>'
        : modalFriends.map(function (f) {
          var dotCls = statusDotClass(f);
          var uname = escapeHtml(f.username || 'Friend');
          var act = escapeHtml(f.activityText || 'Online');
          return (
            '<div class="ov-pres-friend-row">' +
              '<div class="ov-pres-friend-meta">' +
                '<span class="ov-pres-dot ' + dotCls + '"></span>' +
                '<div class="ov-pres-friend-text">' +
                  '<span class="ov-pres-friend-name">' + uname + '</span>' +
                  '<span class="ov-pres-friend-act">' + act + '</span>' +
                '</div>' +
              '</div>' +
              '<div class="ov-pres-friend-btns">' +
                '<button type="button" class="ov-pres-btn green" data-pres-modal-invite="' + escapeHtml(f.userId || '') + '" data-pres-modal-name="' + uname + '">Invite</button>' +
              '</div>' +
            '</div>'
          );
        }).join('');

      var currentNoteEl = backdrop.querySelector ? backdrop.querySelector('#ov-pres-invite-note') : null;
      var savedNote = currentNoteEl ? currentNoteEl.value : '';

      backdrop.innerHTML =
        '<div class="ov-pres-modal" role="dialog" aria-label="Invite Friends to World">' +
          '<div class="ov-pres-modal-hdr">' +
            '<span class="ov-pres-modal-title">Invite Friends to World</span>' +
            '<button type="button" class="ov-pres-btn" data-pres-modal="close">Close</button>' +
          '</div>' +
          '<div class="ov-pres-modal-body">' +
            '<div class="ov-pres-vis-bar"><span>Presence Visibility:</span><div style="display:flex;gap:4px">' + visBtns + '</div></div>' +
            '<div style="font-size:12px;color:#cccccc">Target: <strong style="color:#55ff55">' + escapeHtml(targetLabel) + '</strong></div>' +
            '<input id="ov-pres-invite-note" class="ov-pres-input" maxlength="160" placeholder="Optional note (e.g. Come check out my base!)..." value="' + escapeHtml(savedNote) + '" />' +
            noticeHtml +
            '<div class="ov-pres-friends-list">' + rowsHtml + '</div>' +
          '</div>' +
        '</div>';
    }

    backdrop.addEventListener('click', function (ev) {
      if (ev.target === backdrop) {
        close();
        return;
      }
      var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!btn) return;
      if (btn.getAttribute('data-pres-modal') === 'close') {
        close();
        return;
      }
      var vis = btn.getAttribute('data-pres-vis');
      if (vis) {
        setVisibility(vis).then(function (r) {
          notice = r.ok
            ? { text: 'Visibility updated to ' + vis + '.', err: false }
            : { text: r.error || 'Could not update visibility.', err: true };
          renderModal();
        });
        return;
      }
      var targetUid = btn.getAttribute('data-pres-modal-invite');
      var targetName = btn.getAttribute('data-pres-modal-name');
      if (targetUid || targetName) {
        var noteEl = backdrop.querySelector ? backdrop.querySelector('#ov-pres-invite-note') : null;
        var note = noteEl ? noteEl.value : '';
        sendInvite({
          toUserId: targetUid || undefined,
          to: targetName || undefined,
          message: note,
          game: game,
          joinType: o.joinType,
          joinTarget: o.joinTarget,
          worldName: o.worldName
        }).then(function (r) {
          notice = r.ok
            ? { text: 'Invite sent to ' + (targetName || 'friend') + '!', err: false }
            : { text: r.error || 'Could not send invite.', err: true };
          renderModal();
        });
      }
    });

    renderModal();
    var host = doc.body || doc.documentElement;
    if (host && typeof host.appendChild === 'function') {
      host.appendChild(backdrop);
    }

    return {
      element: backdrop,
      close: close,
      refresh: renderModal
    };
  }

  // ---------------------------------------------------------------------------
  // Lifecycle & Subscriptions
  // ---------------------------------------------------------------------------

  function init(opts) {
    var o = opts || {};
    if (o.game !== undefined) state.game = o.game;
    if (typeof o.onJoinInvite === 'function') state.callbacks.onJoinInvite = o.onJoinInvite;
    if (typeof o.onQuickReply === 'function') state.callbacks.onQuickReply = o.onQuickReply;
    if (typeof o.onEnsureJoinTarget === 'function') state.callbacks.onEnsureJoinTarget = o.onEnsureJoinTarget;
    if (typeof o.onFriendsChange === 'function') onFriendsChange(o.onFriendsChange);
    if (typeof o.onInvite === 'function') onInvite(o.onInvite);
    if (typeof o.onIncomingDm === 'function') onIncomingDm(o.onIncomingDm);

    if (o.fetchFn !== undefined) state.env.fetchFn = o.fetchFn;
    if (o.EventSourceCtor !== undefined) state.env.EventSourceCtor = o.EventSourceCtor;
    if (o.documentRef !== undefined) state.env.documentRef = o.documentRef;
    if (o.windowRef !== undefined) state.env.windowRef = o.windowRef;

    if (typeof o.pollIntervalMs === 'number' && o.pollIntervalMs >= 10) {
      state.pollIntervalMs = o.pollIntervalMs;
    }
    if (typeof o.heartbeatIntervalMs === 'number' && o.heartbeatIntervalMs >= 10) {
      state.heartbeatIntervalMs = o.heartbeatIntervalMs;
    }
    if (typeof o.sseReconnectDelayMs === 'number' && o.sseReconnectDelayMs >= 5) {
      state.sseReconnectDelayMs = o.sseReconnectDelayMs;
    }

    // Load saved visibility preference
    var ls = getStorage();
    if (ls) {
      try {
        var savedVis = ls.getItem(VISIBILITY_STORAGE_KEY);
        if (savedVis && VALID_VISIBILITIES[savedVis]) {
          state.visibility = savedVis;
        }
      } catch (_) {}
    }

    // Hook into MC.Platform auth changes automatically
    if (!state.platformAuthUnsub && MC.Platform && typeof MC.Platform.onAuthChange === 'function') {
      state.platformAuthUnsub = MC.Platform.onAuthChange(function (user) {
        if (user) {
          start();
        } else {
          stop();
        }
      });
    }

    state.initialized = true;
    return Presence;
  }

  function start() {
    if (!state.initialized) init();
    state.running = true;
    attachBrowserHooks();

    if (isTabHidden()) {
      setMode('paused');
      return Presence;
    }

    if (!getCurrentUser() && !getAuthToken()) {
      setMode('idle');
      return Presence;
    }

    sendHeartbeat();
    startHeartbeatTimer();
    connectSse();
    return Presence;
  }

  function stop() {
    state.running = false;
    stopTransportOnly();
    stopHeartbeatTimer();
    setMode('idle');
    return Presence;
  }

  function destroy() {
    stop();
    detachBrowserHooks();
    if (state.platformAuthUnsub) {
      try { state.platformAuthUnsub(); } catch (_) {}
      state.platformAuthUnsub = null;
    }
    for (var t = 0; t < state.toastTimers.length; t++) {
      clearTimeout(state.toastTimers[t]);
    }
    state.toastTimers = [];
    var doc = getDoc();
    if (doc && typeof doc.getElementById === 'function') {
      var stack = doc.getElementById(TOAST_STACK_ID);
      if (stack && stack.parentNode) stack.parentNode.removeChild(stack);
      var modal = doc.getElementById(INVITE_MODAL_ID);
      if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
    }
    state.mountedBadgeContainers = [];
    state.initialized = false;
  }

  function addListener(kind, cb) {
    if (typeof cb !== 'function') return function () {};
    var arr = state.listeners[kind];
    if (arr.indexOf(cb) === -1) arr.push(cb);
    return function () {
      var idx = arr.indexOf(cb);
      if (idx !== -1) arr.splice(idx, 1);
    };
  }

  function onFriendsChange(cb) { return addListener('friends', cb); }
  function onInvite(cb) { return addListener('invite', cb); }
  function onIncomingDm(cb) { return addListener('dm', cb); }
  function onStateChange(cb) { return addListener('state', cb); }

  function getState() {
    return {
      initialized: state.initialized,
      running: state.running,
      mode: state.mode,
      visibility: state.visibility,
      friendCount: state.friends.length,
      inviteCount: state.invites.length,
      unreadDmCount: state.unreadDmCount,
      cursor: state.cursor,
      sseFailures: state.sseFailures,
      rateLimitUntilMs: state.rateLimitUntilMs,
      rateLimitBackoffMs: state.rateLimitBackoffMs
    };
  }

  function reset() {
    destroy();
    state.game = null;
    state.visibility = 'friends';
    state.friends = [];
    state.invites = [];
    state.unreadDmCount = 0;
    state.cursor = 0;
    state.selfPresence = null;
    state.sseFailures = 0;
    state.pollCyclesSinceSse = 0;
    state.rateLimitUntilMs = 0;
    state.rateLimitBackoffMs = 0;
    state.seenInviteIds = Object.create(null);
    state.seenDmIds = Object.create(null);
    state.recentToastKeys = Object.create(null);
    if (typeof state.inviteModalCloseFn === 'function') {
      try { state.inviteModalCloseFn(); } catch (_) {}
      state.inviteModalCloseFn = null;
    }
    state.listeners = { friends: [], invite: [], dm: [], state: [] };
    state.callbacks = { onJoinInvite: null, onQuickReply: null, onEnsureJoinTarget: null };
    state.env = { fetchFn: null, EventSourceCtor: null, documentRef: null, windowRef: null };
    state.pollIntervalMs = POLL_INTERVAL_MS;
    state.heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS;
    state.sseReconnectDelayMs = SSE_RECONNECT_DELAY_MS;
  }

  var Presence = {
    init: init,
    start: start,
    stop: stop,
    destroy: destroy,
    reset: reset,
    sendHeartbeat: sendHeartbeat,
    sendOfflineBeacon: sendOfflineBeacon,
    sendInvite: sendInvite,
    respondInvite: respondInvite,
    fetchDelta: fetchDelta,
    deriveActivity: deriveActivity,
    setVisibility: setVisibility,
    getVisibility: getVisibility,
    getFriends: function () { return state.friends.slice(); },
    getInvites: function () { return state.invites.slice(); },
    getUnreadDmCount: function () { return state.unreadDmCount; },
    getState: getState,
    onFriendsChange: onFriendsChange,
    onInvite: onInvite,
    onIncomingDm: onIncomingDm,
    onStateChange: onStateChange,
    renderFriendBadges: renderFriendBadges,
    openInviteModal: openInviteModal,
    closeInviteModal: function () {
      if (typeof state.inviteModalCloseFn === 'function') {
        state.inviteModalCloseFn();
        return true;
      }
      var doc = getDoc();
      var el = doc && typeof doc.getElementById === 'function' ? doc.getElementById(INVITE_MODAL_ID) : null;
      if (el && el.parentNode) {
        el.parentNode.removeChild(el);
        return true;
      }
      return false;
    },
    isInviteModalOpen: function () {
      var doc = getDoc();
      return !!(doc && typeof doc.getElementById === 'function' && doc.getElementById(INVITE_MODAL_ID));
    },
    showInviteToast: showInviteToast,
    showDmToast: showDmToast,
    escapeHtml: escapeHtml
  };

  MC.Presence = Presence;
  if (typeof window !== 'undefined' && window) {
    window.MC = window.MC || MC;
    window.MC.Presence = Presence;
  }
  if (typeof globalThis !== 'undefined' && globalThis) {
    globalThis.MC = globalThis.MC || MC;
    globalThis.MC.Presence = Presence;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
