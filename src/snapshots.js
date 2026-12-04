(function (MC) {
  'use strict';

  var API_PATH = '/api/snapshots';
  var MODAL_ID = 'ov-snapshots-modal';
  var STYLE_ID = 'ov-snapshots-styles';
  var BANNER_ID = 'ov-spectator-banner';
  var VISIT_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
  var WORLD_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
  var SNAPSHOT_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

  var DEFAULT_AUTO_INTERVAL_MS = 5 * 60 * 1000;
  var DEFAULT_MIN_AUTO_GAP_MS = 10 * 60 * 1000;
  var SPECTATOR_WATCH_MS = 750;
  var MAX_SNAPSHOTS = 15;
  var BLOCKED_TOAST_GAP_MS = 2500;

  var config = {
    apiBase: '',
    fetchFn: null,
    getAuthToken: null,
    getGame: null,
    autoIntervalMs: DEFAULT_AUTO_INTERVAL_MS,
    minAutoGapMs: DEFAULT_MIN_AUTO_GAP_MS,
    onRollback: null,
    onSpectatorExit: null
  };

  var auto = {
    timer: null,
    running: false,
    dirty: false,
    lastAutoAt: 0,
    lastTickAt: 0,
    fingerprints: {},
    uploadedHashes: {}
  };

  var spectator = {
    active: false,
    game: null,
    meta: null,
    token: '',
    ownerName: '',
    worldName: '',
    allowFly: true,
    views: 0,
    watchTimer: null,
    originals: null,
    lastBlockedToastAt: 0,
    bannerEl: null
  };

  var ui = {
    open: false,
    loading: false,
    busy: false,
    worldId: '',
    worldName: '',
    snapshots: [],
    visitLinks: [],
    maxSnapshots: MAX_SNAPSHOTS,
    banner: null,
    confirm: null,
    ttl: '30d'
  };

  // ---------------------------------------------------------------------------
  // Environment helpers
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
    var g = getGlobal();
    if (g && typeof g.fetch === 'function') return g.fetch.bind(g);
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  function getAuthToken() {
    if (typeof config.getAuthToken === 'function') {
      try {
        var t = config.getAuthToken();
        if (t) return t;
      } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.getToken === 'function') {
      try { return MC.Platform.getToken() || null; } catch (_) {}
    }
    return null;
  }

  function getGame() {
    if (typeof config.getGame === 'function') {
      try {
        var g = config.getGame();
        if (g) return g;
      } catch (_) {}
    }
    return MC.gameInstance || null;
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
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') return undefined;
        return value;
      });
    } catch (_) {
      return fallback;
    }
  }

  function toast(game, msg) {
    var g = game || getGame();
    try {
      if (g && g.ui && typeof g.ui.showToast === 'function') g.ui.showToast(String(msg));
    } catch (_) {}
  }

  function formatBytes(n) {
    var b = Number(n) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function formatAgo(ts, now) {
    var t = Number(ts) || 0;
    if (!t) return 'unknown';
    var diff = Math.max(0, (now || Date.now()) - t);
    var sec = Math.floor(diff / 1000);
    if (sec < 45) return 'just now';
    var min = Math.floor(sec / 60);
    if (min < 60) return min + 'm ago';
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + 'h ago';
    var day = Math.floor(hr / 24);
    return day + 'd ago';
  }

  function formatDateTime(ts) {
    var t = Number(ts) || 0;
    if (!t) return '';
    try {
      return new Date(t).toLocaleString();
    } catch (_) {
      return String(t);
    }
  }

  function kindLabel(kind) {
    if (kind === 'auto') return 'AUTO';
    if (kind === 'pre_rollback') return 'SAFETY';
    return 'MANUAL';
  }

  function kindClass(kind) {
    if (kind === 'auto') return 'auto';
    if (kind === 'pre_rollback') return 'safety';
    return 'manual';
  }

  function sha256Hex(text) {
    var g = getGlobal();
    var cr = g.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (!cr || !cr.subtle || typeof cr.subtle.digest !== 'function' || typeof TextEncoder === 'undefined') {
      var h = 5381;
      var s = String(text);
      for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
      return Promise.resolve('fallback-' + (h >>> 0).toString(16) + '-' + s.length);
    }
    return cr.subtle.digest('SHA-256', new TextEncoder().encode(String(text))).then(function (buf) {
      var bytes = new Uint8Array(buf);
      var out = '';
      for (var i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
      return out;
    });
  }

  // ---------------------------------------------------------------------------
  // HTTP transport
  // ---------------------------------------------------------------------------

  function apiRequest(path, opts) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({ ok: false, networkError: true, status: 0, error: 'fetch unavailable' });
    }
    var cfg = opts || {};
    var headers = { Accept: 'application/json' };
    if (cfg.body !== undefined) headers['Content-Type'] = 'application/json';
    var token = cfg.anonymous ? null : getAuthToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;

    var fetchOpts = {
      method: cfg.method || 'GET',
      headers: headers,
      credentials: 'same-origin'
    };
    if (cfg.body !== undefined) fetchOpts.body = JSON.stringify(cfg.body);

    return Promise.resolve().then(function () {
      return fetchFn((config.apiBase || '') + path, fetchOpts);
    }).then(function (resp) {
      var status = resp.status;
      return resp.text().then(function (txt) {
        var json = txt ? safeJsonParse(txt, null) : null;
        if (!json || typeof json !== 'object' || Array.isArray(json)) {
          return { ok: false, networkError: status >= 500 || status === 0, status: status, error: 'Invalid server response' };
        }
        var out = {};
        for (var k in json) {
          if (Object.prototype.hasOwnProperty.call(json, k)) out[k] = json[k];
        }
        out.status = status;
        out.networkError = status === 503 || status === 502 || status === 504;
        if (out.ok !== true) out.ok = false;
        return out;
      }).catch(function () {
        return { ok: false, networkError: true, status: status, error: 'Failed to read server response' };
      });
    }).catch(function (err) {
      return { ok: false, networkError: true, status: 0, error: err && err.message ? err.message : 'Network error' };
    });
  }

  // ---------------------------------------------------------------------------
  // REST client
  // ---------------------------------------------------------------------------

  function listSnapshots(worldId, opts) {
    var qs = '?worldId=' + encodeURIComponent(String(worldId || ''));
    if (opts && opts.includeInactive) qs += '&includeInactive=1';
    return apiRequest(API_PATH + qs, { method: 'GET' });
  }

  function getSnapshot(snapshotId) {
    return apiRequest(API_PATH + '?snapshotId=' + encodeURIComponent(String(snapshotId || '')), { method: 'GET' });
  }

  function deleteSnapshot(snapshotId) {
    return apiRequest(API_PATH + '?snapshotId=' + encodeURIComponent(String(snapshotId || '')), { method: 'DELETE' });
  }

  function createVisitLink(worldId, opts) {
    var o = opts || {};
    var body = { action: 'create_visit_link', worldId: String(worldId || '') };
    if (o.snapshotId) body.snapshotId = o.snapshotId;
    if (o.ttl !== undefined && o.ttl !== null) body.ttl = o.ttl;
    if (o.allowFly === false) body.allowFly = false;
    return apiRequest(API_PATH, { method: 'POST', body: body }).then(function (res) {
      if (res && res.ok && res.visitLink) res.shareUrl = buildVisitUrl(res.visitLink.token);
      return res;
    });
  }

  function revokeVisitLink(token) {
    return apiRequest(API_PATH, { method: 'POST', body: { action: 'revoke_visit_link', token: String(token || '') } });
  }

  function fetchVisit(token) {
    return apiRequest(API_PATH + '?visit=' + encodeURIComponent(String(token || '')), { method: 'GET', anonymous: true });
  }

  function buildVisitUrl(token) {
    var g = getGlobal();
    var loc = g.location || null;
    var origin = loc && loc.origin && loc.origin !== 'null' ? loc.origin : '';
    return origin + '/?visit=' + encodeURIComponent(String(token || ''));
  }

  function copyText(text) {
    var g = getGlobal();
    var value = String(text == null ? '' : text);
    var nav = g.navigator || null;
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      return nav.clipboard.writeText(value).then(function () { return true; }, function () {
        return legacyCopy(value);
      });
    }
    return Promise.resolve(legacyCopy(value));
  }

  function legacyCopy(value) {
    var doc = getDocumentSafe();
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return false;
    try {
      var ta = doc.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      doc.body.appendChild(ta);
      if (typeof ta.select === 'function') ta.select();
      var ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
      doc.body.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function copyVisitLink(tokenOrUrl) {
    var v = String(tokenOrUrl || '');
    var url = VISIT_TOKEN_RE.test(v) ? buildVisitUrl(v) : v;
    return copyText(url).then(function (ok) { return { ok: ok, url: url }; });
  }

  // ---------------------------------------------------------------------------
  // Payload capture / encode / decode
  // ---------------------------------------------------------------------------

  function countChunks(payload) {
    if (!payload || typeof payload !== 'object') return 0;
    var sources = [payload.worldState, payload.modifications];
    for (var s = 0; s < sources.length; s++) {
      var src = sources[s];
      if (!src || typeof src !== 'object') continue;
      if (src.dimensions && typeof src.dimensions === 'object') {
        var total = 0;
        var dims = Object.keys(src.dimensions);
        for (var d = 0; d < dims.length; d++) {
          var dim = src.dimensions[dims[d]];
          if (dim && dim.chunks && typeof dim.chunks === 'object') total += Object.keys(dim.chunks).length;
        }
        if (total > 0) return total;
      }
      if (src.chunks && typeof src.chunks === 'object' && !Array.isArray(src.chunks)) {
        var cnt = Object.keys(src.chunks).length;
        if (cnt > 0) return cnt;
      }
    }
    return 0;
  }

  function encodePayload(payload) {
    if (MC.CloudWorlds && typeof MC.CloudWorlds.encodeWorldPayloadAsync === 'function') {
      return Promise.resolve(MC.CloudWorlds.encodeWorldPayloadAsync(payload, { gzip: true }));
    }
    var copy = {};
    for (var k in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, k) && k !== 'thumbnail') copy[k] = payload[k];
    }
    var data = JSON.stringify(copy);
    return Promise.resolve({ encoding: 'json', data: data, blocksModified: 0 });
  }

  function decodePayload(worldData, encoding) {
    if (MC.CloudWorlds && typeof MC.CloudWorlds.decodeWorldPayloadAsync === 'function') {
      return Promise.resolve(MC.CloudWorlds.decodeWorldPayloadAsync(worldData, encoding));
    }
    if (typeof worldData !== 'string' || encoding === 'gzip-b64') {
      return Promise.reject(new Error('Snapshot encoding is not supported by this client'));
    }
    var parsed = safeJsonParse(worldData, null);
    if (parsed && parsed.__ovPayload && parsed.body && typeof parsed.body === 'object') parsed = parsed.body;
    return parsed && typeof parsed === 'object'
      ? Promise.resolve(parsed)
      : Promise.reject(new Error('Snapshot payload unreadable'));
  }

  function computeFingerprint(payload) {
    var basis = {
      m: payload.modifications || null,
      i: payload.inventory || null,
      e: payload.enderChest || null,
      d: payload.dimension || 'overworld',
      c: payload.dayCount || 1
    };
    var text;
    try { text = JSON.stringify(basis); } catch (_) { text = String(Date.now()); }
    return sha256Hex(text);
  }

  function isReadOnly(game) {
    var g = game || getGame();
    if (!g) return false;
    if (spectator.active && spectator.game === g && g.currentWorldMeta && g.currentWorldMeta === spectator.meta) return true;
    return false;
  }

  function syncWorldToCloud(game) {
    if (!game || typeof game.saveCurrentWorld !== 'function') return Promise.resolve(null);
    return Promise.resolve(game.saveCurrentWorld(false)).then(function (saved) {
      if (saved && saved.cloudSyncPromise && typeof saved.cloudSyncPromise.then === 'function') {
        return saved.cloudSyncPromise.then(function () { return saved; }, function () { return saved; });
      }
      return saved;
    }).catch(function () { return null; });
  }

  function capturePayload(game) {
    if (!game || typeof game._buildSavePayload !== 'function') return null;
    try {
      return game._buildSavePayload() || null;
    } catch (_) {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Snapshot creation (manual + auto) with SHA-256 fingerprint dedupe
  // ---------------------------------------------------------------------------

  function createSnapshot(opts) {
    var o = opts || {};
    var game = o.game || getGame();
    if (isReadOnly(game)) {
      return Promise.resolve({ ok: false, readOnly: true, error: 'Snapshots are disabled in read-only spectator mode' });
    }
    var payload = capturePayload(game);
    if (!payload || !game.currentWorldMeta) {
      return Promise.resolve({ ok: false, error: 'No active world to snapshot' });
    }
    var worldId = String(game.currentWorldMeta.id || '');
    if (!WORLD_ID_RE.test(worldId)) {
      return Promise.resolve({ ok: false, error: 'Active world has no valid id' });
    }
    var kind = o.kind === 'auto' ? 'auto' : 'manual';

    return Promise.all([encodePayload(payload), computeFingerprint(payload)]).then(function (parts) {
      var encoded = parts[0];
      var fingerprint = parts[1];
      return sha256Hex(encoded.encoding + ':' + encoded.data).then(function (dataHash) {
        if (kind === 'auto' && !o.force && auto.uploadedHashes[worldId] === dataHash) {
          return { ok: true, deduped: true, local: true, snapshot: null, fingerprint: fingerprint };
        }
        var body = {
          action: 'create_snapshot',
          worldId: worldId,
          kind: kind,
          label: o.label || (kind === 'auto' ? 'Auto Snapshot' : 'Manual Snapshot'),
          encoding: encoded.encoding,
          worldData: encoded.data,
          chunkCount: countChunks(payload),
          worldMeta: {
            name: payload.name,
            seed: payload.seed,
            worldMode: payload.worldMode,
            gameMode: payload.gameMode,
            dayCount: payload.dayCount,
            playTimeSec: payload.playTimeSec,
            blocksModified: encoded.blocksModified || 0
          }
        };
        if (o.force) body.force = true;

        function post() {
          return apiRequest(API_PATH, { method: 'POST', body: body });
        }

        return post().then(function (res) {
          if (res && !res.ok && res.status === 404) {
            return syncWorldToCloud(game).then(function (synced) {
              if (!synced || synced.syncState === 'local-only') return res;
              return post();
            });
          }
          return res;
        }).then(function (res) {
          if (res && res.ok) {
            auto.uploadedHashes[worldId] = dataHash;
            auto.fingerprints[worldId] = fingerprint;
            auto.dirty = false;
            auto.consecutiveFailures = 0;
            auto.backoffUntil = 0;
            if (kind === 'auto' && !res.deduped) auto.lastAutoAt = Date.now();
          } else if (kind === 'auto' && res && (res.networkError || res.status >= 500 || res.status === 429)) {
            auto.consecutiveFailures = (auto.consecutiveFailures || 0) + 1;
            var delay = Math.min(30 * 60 * 1000, 15000 * Math.pow(2, Math.min(6, auto.consecutiveFailures - 1)));
            auto.backoffUntil = Date.now() + delay;
          }
          return res;
        });
      });
    }).catch(function (err) {
      return { ok: false, error: (err && err.message) ? err.message : 'Snapshot creation failed' };
    });
  }

  // ---------------------------------------------------------------------------
  // Auto-snapshot scheduler (throttled, only when the world is dirty)
  // ---------------------------------------------------------------------------

  function markDirty() {
    auto.dirty = true;
  }

  function autoTick(nowOverride) {
    var now = typeof nowOverride === 'number' ? nowOverride : Date.now();
    auto.lastTickAt = now;
    if (auto.running) return Promise.resolve({ ok: true, skipped: 'busy' });
    if (auto.backoffUntil && now < auto.backoffUntil) {
      return Promise.resolve({ ok: true, skipped: 'backoff' });
    }
    var game = getGame();
    if (!game || !game.world || !game.currentWorldMeta || game.isPreview) {
      return Promise.resolve({ ok: true, skipped: 'no-world' });
    }
    if (isReadOnly(game)) return Promise.resolve({ ok: true, skipped: 'read-only' });
    if (!getAuthToken()) return Promise.resolve({ ok: true, skipped: 'signed-out' });

    var payload = capturePayload(game);
    if (!payload) return Promise.resolve({ ok: true, skipped: 'no-payload' });
    var worldId = String(game.currentWorldMeta.id || '');

    auto.running = true;
    return computeFingerprint(payload).then(function (fp) {
      var prev = auto.fingerprints[worldId];
      if (prev === undefined) {
        auto.fingerprints[worldId] = fp;
        return { ok: true, skipped: 'baseline' };
      }
      var dirty = auto.dirty || prev !== fp;
      if (!dirty) return { ok: true, skipped: 'clean' };
      if (auto.lastAutoAt && now - auto.lastAutoAt < config.minAutoGapMs) {
        return { ok: true, skipped: 'throttled' };
      }
      return createSnapshot({ game: game, kind: 'auto', label: 'Auto Snapshot' });
    }).then(function (res) {
      auto.running = false;
      return res;
    }, function (err) {
      auto.running = false;
      return { ok: false, error: err && err.message ? err.message : 'Auto snapshot failed' };
    });
  }

  function startAutoSnapshots(opts) {
    var o = opts || {};
    if (o.intervalMs) config.autoIntervalMs = Math.max(1000, Number(o.intervalMs) || DEFAULT_AUTO_INTERVAL_MS);
    if (o.minGapMs !== undefined) config.minAutoGapMs = Math.max(0, Number(o.minGapMs) || 0);
    stopAutoSnapshots();
    auto.timer = setInterval(function () { autoTick(); }, config.autoIntervalMs);
    if (auto.timer && typeof auto.timer.unref === 'function') auto.timer.unref();
    return true;
  }

  function stopAutoSnapshots() {
    if (auto.timer) {
      clearInterval(auto.timer);
      auto.timer = null;
    }
  }

  function getAutoState() {
    return {
      scheduled: Boolean(auto.timer),
      dirty: auto.dirty,
      lastAutoAt: auto.lastAutoAt,
      lastTickAt: auto.lastTickAt,
      intervalMs: config.autoIntervalMs,
      minGapMs: config.minAutoGapMs
    };
  }

  // ---------------------------------------------------------------------------
  // Rollback (with automatic server-side pre_rollback safety snapshot)
  // ---------------------------------------------------------------------------

  function rollback(worldId, snapshotId, opts) {
    var o = opts || {};
    var game = o.game || getGame();
    if (isReadOnly(game)) {
      return Promise.resolve({ ok: false, readOnly: true, error: 'Rollback is disabled in read-only spectator mode' });
    }
    if (!WORLD_ID_RE.test(String(worldId || '')) || !SNAPSHOT_ID_RE.test(String(snapshotId || ''))) {
      return Promise.resolve({ ok: false, error: 'Valid worldId and snapshotId are required' });
    }
    if (o.confirmed !== true) {
      return Promise.resolve({ ok: false, needsConfirm: true, error: 'Rollback requires confirmation' });
    }

    var inWorld = Boolean(game && game.currentWorldMeta && game.currentWorldMeta.id === worldId && !game.isPreview);
    var prevTimer = null;
    if (inWorld && typeof game.autoSaveTimer === 'number') {
      prevTimer = game.autoSaveTimer;
      game.autoSaveTimer = -3600;
    }

    var prep = inWorld ? syncWorldToCloud(game) : Promise.resolve(null);
    return prep.then(function () {
      return apiRequest(API_PATH, {
        method: 'POST',
        body: { action: 'rollback', worldId: worldId, snapshotId: snapshotId }
      });
    }).then(function (res) {
      if (!res || !res.ok) {
        if (inWorld && prevTimer !== null) game.autoSaveTimer = prevTimer;
        return res;
      }
      var wm = (res.payload && res.payload.worldMeta) || {};
      var w = res.world || {};
      return decodePayload(res.payload && res.payload.worldData, res.payload && res.payload.encoding).then(function (decoded) {
        var record = {};
        var src = decoded || {};
        for (var k in src) {
          if (Object.prototype.hasOwnProperty.call(src, k)) record[k] = src[k];
        }
        record.id = worldId;
        record.name = w.name || wm.name || record.name || 'World';
        record.seed = w.seed !== undefined ? w.seed : (wm.seed !== undefined ? wm.seed : record.seed);
        record.worldMode = w.worldMode || wm.worldMode || record.worldMode || 'default';
        record.gameMode = w.gameMode || wm.gameMode || record.gameMode || 'survival';
        record.dayCount = w.dayCount || wm.dayCount || record.dayCount || 1;
        record.playTimeSec = w.playTimeSec !== undefined ? w.playTimeSec : (record.playTimeSec || 0);
        record.updatedAt = w.updatedAt || Date.now();
        record.createdAt = w.createdAt || record.createdAt || Date.now();

        var persist = (MC.CloudWorlds && typeof MC.CloudWorlds.saveWorld === 'function')
          ? Promise.resolve(MC.CloudWorlds.saveWorld(record, { localOnly: true, preserveTimestamp: true, useProvidedUpdatedAt: true })).catch(function () { return record; })
          : Promise.resolve(record);

        return persist.then(function (saved) {
          var finalRecord = saved && typeof saved === 'object' ? saved : record;
          delete auto.uploadedHashes[worldId];
          delete auto.fingerprints[worldId];
          if (inWorld && game && typeof game._startWorldInternal === 'function') {
            try {
              game._startWorldInternal(finalRecord, false);
            } catch (reloadErr) {
              if (prevTimer !== null) game.autoSaveTimer = prevTimer;
              res.reloadError = (reloadErr && reloadErr.message) ? reloadErr.message : 'Could not reload restored world';
              res.reloaded = false;
              return res;
            }
          }
          if (typeof config.onRollback === 'function') {
            try { config.onRollback(finalRecord, res); } catch (_) {}
          }
          res.record = finalRecord;
          res.reloaded = inWorld;
          return res;
        });
      }).catch(function (err) {
        if (inWorld && prevTimer !== null) game.autoSaveTimer = prevTimer;
        res.reloadError = err && err.message ? err.message : 'Could not reload restored world';
        res.reloaded = false;
        return res;
      });
    }).catch(function (err) {
      if (inWorld && prevTimer !== null) game.autoSaveTimer = prevTimer;
      return { ok: false, error: (err && err.message) ? err.message : 'Rollback request failed' };
    });
  }

  // ---------------------------------------------------------------------------
  // Read-Only Spectator Mode
  // ---------------------------------------------------------------------------

  function parseVisitToken(search) {
    var s = String(search == null ? '' : search);
    if (s.charAt(0) === '?') s = s.slice(1);
    var parts = s.split('&');
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      var key = eq === -1 ? parts[i] : parts[i].slice(0, eq);
      if (key === 'visit') {
        var raw = eq === -1 ? '' : parts[i].slice(eq + 1);
        var val = raw;
        try { val = decodeURIComponent(raw); } catch (_) {}
        return VISIT_TOKEN_RE.test(val) ? val : '';
      }
    }
    return '';
  }

  function isSpectating() {
    return spectator.active;
  }

  function getSpectatorState() {
    return {
      active: spectator.active,
      token: spectator.token,
      ownerName: spectator.ownerName,
      worldName: spectator.worldName,
      allowFly: spectator.allowFly,
      views: spectator.views
    };
  }

  function notifyBlocked(game) {
    var now = Date.now();
    if (now - spectator.lastBlockedToastAt < BLOCKED_TOAST_GAP_MS) return;
    spectator.lastBlockedToastAt = now;
    toast(game, 'Read-Only Spectator Mode: editing is disabled');
  }

  function installGameGuards(game) {
    var hasOwn = Object.prototype.hasOwnProperty;
    var originals = {
      saveOwn: hasOwn.call(game, 'saveCurrentWorld'),
      save: game.saveCurrentWorld,
      buildOwn: hasOwn.call(game, '_buildSavePayload'),
      build: game._buildSavePayload
    };
    spectator.originals = originals;
    var meta = spectator.meta;

    game.saveCurrentWorld = function (notify) {
      if (spectator.active && this.currentWorldMeta === meta) {
        return Promise.resolve(null);
      }
      return typeof originals.save === 'function' ? originals.save.apply(this, arguments) : Promise.resolve(null);
    };
    game._buildSavePayload = function () {
      if (spectator.active && this.currentWorldMeta === meta) return null;
      return typeof originals.build === 'function' ? originals.build.apply(this, arguments) : null;
    };
    game.readOnly = true;
    game.isSpectatorVisit = true;
  }

  function removeGameGuards(game) {
    var o = spectator.originals;
    if (!game || !o) return;
    if (o.saveOwn) game.saveCurrentWorld = o.save; else delete game.saveCurrentWorld;
    if (o.buildOwn) game._buildSavePayload = o.build; else delete game._buildSavePayload;
    game.readOnly = false;
    game.isSpectatorVisit = false;
    spectator.originals = null;
  }

  function installPlayerGuards(game) {
    var p = game.player;
    if (!p) return;
    var blockNoop = function () {
      notifyBlocked(game);
      return false;
    };
    var silentNoop = function () { return false; };
    p._updateMiningAndCombat = silentNoop;
    p._completeBlockBreak = blockNoop;
    p._tryAttackMob = silentNoop;
    p.interact = blockNoop;
    p.tryInteractOrPlace = blockNoop;
    p.isSpectatorVisit = true;
    if (typeof p.setGameMode === 'function') p.setGameMode('creative');
    else p.gameMode = 'creative';
    p.flying = spectator.allowFly !== false;
    if (typeof game._syncPlayerModeAliases === 'function') game._syncPlayerModeAliases();
  }

  function ensureStyles() {
    var doc = getDocumentSafe();
    if (!doc || !doc.head || typeof doc.getElementById !== 'function') return;
    if (doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '#' + BANNER_ID + ' {',
      '  position: fixed; top: 0; left: 0; right: 0; z-index: 9400;',
      '  display: flex; align-items: center; justify-content: center; gap: 14px; flex-wrap: wrap;',
      '  padding: 7px 14px; box-sizing: border-box;',
      '  background: linear-gradient(180deg, rgba(20,38,58,0.96), rgba(12,24,40,0.92));',
      '  border-bottom: 2px solid #55ffff; box-shadow: 0 3px 14px rgba(0,0,0,0.55);',
      '  font-family: var(--mc-font, "Minecraft", monospace); color: #fff; font-size: 13px;',
      '  text-shadow: 1px 1px 0 #1b1b1b; pointer-events: auto;',
      '}',
      '#' + BANNER_ID + ' .ov-spec-eye { color: #55ffff; }',
      '#' + BANNER_ID + ' .ov-spec-text { max-width: 70vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '#' + BANNER_ID + ' button {',
      '  font-family: inherit; font-size: 12px; color: #fff; cursor: pointer;',
      '  padding: 5px 12px; background: #6b8e23; border: 2px solid; border-color: #a6d054 #2c4a0c #2c4a0c #a6d054;',
      '  text-shadow: 1px 1px 0 #1b1b1b;',
      '}',
      '#' + BANNER_ID + ' button:hover { background: #7da62a; }',
      '#' + MODAL_ID + ' { position: fixed; inset: 0; z-index: 9500; display: none; align-items: center; justify-content: center;',
      '  background: rgba(10,8,6,0.84); font-family: var(--mc-font, "Minecraft", monospace); color: #fff; padding: 16px; box-sizing: border-box; }',
      '#' + MODAL_ID + '.open { display: flex; }',
      '.ov-snap-dialog { width: min(960px, 96vw); max-height: min(700px, 92vh); display: flex; flex-direction: column;',
      '  background: #2b241d; border: 4px solid; border-color: #6e6256 #1a1511 #1a1511 #6e6256; box-shadow: 0 10px 40px rgba(0,0,0,0.7); }',
      '.ov-snap-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; background: #1f1a15; border-bottom: 3px solid #0d0a08; }',
      '.ov-snap-title { font-size: 16px; color: #ffff55; text-shadow: 2px 2px 0 #3f3f15; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.ov-snap-sub { font-size: 11px; color: #aaaaaa; }',
      '.ov-snap-toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; padding: 10px 14px; border-bottom: 2px solid #15110d; }',
      '.ov-snap-btn { font-family: inherit; font-size: 12px; color: #fff; cursor: pointer; padding: 6px 12px; background: #6b6b6b; border: 2px solid; border-color: #b4b4b4 #2e2e2e #2e2e2e #b4b4b4; text-shadow: 1px 1px 0 #1b1b1b; }',
      '.ov-snap-btn:hover:not([disabled]) { background: #7d8bc8; }',
      '.ov-snap-btn[disabled] { opacity: 0.5; cursor: not-allowed; }',
      '.ov-snap-btn.green { background: #5a8a2a; border-color: #9acd5a #2a4a10 #2a4a10 #9acd5a; }',
      '.ov-snap-btn.red { background: #8a2a2a; border-color: #d85a5a #4a1010 #4a1010 #d85a5a; }',
      '.ov-snap-btn.sm { padding: 3px 8px; font-size: 11px; }',
      '.ov-snap-select { font-family: inherit; font-size: 12px; background: #1f1a15; color: #fff; border: 2px solid #555; padding: 4px; }',
      '.ov-snap-body { display: flex; gap: 12px; padding: 12px 14px; overflow: hidden; min-height: 200px; flex: 1; }',
      '.ov-snap-col { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; background: #201a15; border: 2px solid #0d0a08; }',
      '.ov-snap-col h3 { margin: 0; padding: 7px 10px; font-size: 12px; color: #aaffaa; background: #17120e; border-bottom: 2px solid #0d0a08; font-weight: normal; }',
      '.ov-snap-list { overflow-y: auto; padding: 6px; display: flex; flex-direction: column; gap: 6px; }',
      '.ov-snap-row { padding: 7px 9px; background: #342b23; border: 2px solid; border-color: #4d4136 #17120e #17120e #4d4136; font-size: 12px; }',
      '.ov-snap-row-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
      '.ov-snap-label { flex: 1 1 120px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #fff; }',
      '.ov-snap-meta { color: #aaaaaa; font-size: 11px; margin-top: 4px; display: flex; gap: 10px; flex-wrap: wrap; }',
      '.ov-snap-actions { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }',
      '.ov-badge { font-size: 10px; padding: 1px 6px; border: 1px solid; }',
      '.ov-badge.auto { color: #55ffff; border-color: #55ffff; }',
      '.ov-badge.manual { color: #ffff55; border-color: #ffff55; }',
      '.ov-badge.safety { color: #ffaa00; border-color: #ffaa00; }',
      '.ov-snap-empty { padding: 18px; color: #888; text-align: center; font-size: 12px; }',
      '.ov-snap-banner { margin: 8px 14px 0; padding: 7px 10px; font-size: 12px; border: 2px solid; }',
      '.ov-snap-banner.ok { color: #aaffaa; border-color: #3a7a3a; background: #14281a; }',
      '.ov-snap-banner.err { color: #ffaaaa; border-color: #7a3a3a; background: #2a1414; }',
      '.ov-snap-banner.info { color: #aaddff; border-color: #3a5a7a; background: #14202a; }',
      '.ov-snap-confirm { margin: 8px 14px 0; padding: 10px; background: #3a2a14; border: 2px solid #ffaa00; font-size: 12px; }',
      '.ov-snap-confirm p { margin: 0 0 8px 0; line-height: 1.5; }',
      '.ov-snap-url { font-size: 11px; color: #88ccff; word-break: break-all; margin-top: 4px; }'
    ].join('\n');
    doc.head.appendChild(style);
  }

  function showBanner(game) {
    var doc = getDocumentSafe();
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;
    ensureStyles();
    hideBanner();
    var bar = doc.createElement('div');
    bar.id = BANNER_ID;
    bar.setAttribute('role', 'status');

    var eye = doc.createElement('span');
    eye.className = 'ov-spec-eye';
    eye.textContent = '[Spectator]';
    bar.appendChild(eye);

    var text = doc.createElement('span');
    text.className = 'ov-spec-text';
    text.textContent = 'Visiting ' + spectator.ownerName + "'s " + spectator.worldName + ' \u2014 Read-Only Spectator Mode';
    bar.appendChild(text);

    var btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'ov-spec-exit';
    btn.textContent = 'Play Your Own World';
    btn.addEventListener('click', function (ev) {
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      exitSpectator(game, { toTitle: true });
    });
    bar.appendChild(btn);

    doc.body.appendChild(bar);
    spectator.bannerEl = bar;
    return bar;
  }

  function hideBanner() {
    var doc = getDocumentSafe();
    var el = spectator.bannerEl || (doc && typeof doc.getElementById === 'function' ? doc.getElementById(BANNER_ID) : null);
    if (el) {
      if (typeof el.remove === 'function') el.remove();
      else if (el.parentNode && typeof el.parentNode.removeChild === 'function') el.parentNode.removeChild(el);
    }
    spectator.bannerEl = null;
  }

  function stripVisitFromUrl() {
    var g = getGlobal();
    try {
      if (g.history && typeof g.history.replaceState === 'function' && g.location) {
        g.history.replaceState(null, '', g.location.pathname || '/');
      }
    } catch (_) {}
  }

  function teardownSpectator() {
    if (spectator.watchTimer) {
      clearInterval(spectator.watchTimer);
      spectator.watchTimer = null;
    }
    var game = spectator.game;
    hideBanner();
    removeGameGuards(game);
    spectator.active = false;
    spectator.game = null;
    spectator.meta = null;
    spectator.token = '';
  }

  function checkSpectatorState() {
    if (!spectator.active) return false;
    var g = spectator.game;
    if (!g || g.isPreview || !g.currentWorldMeta || g.currentWorldMeta !== spectator.meta) {
      teardownSpectator();
      return false;
    }
    return true;
  }

  function exitSpectator(game, opts) {
    var o = opts || {};
    var g = game || spectator.game;
    if (!spectator.active) return false;
    if (o.toTitle !== false && g && typeof g.quitToTitle === 'function') {
      try { g.quitToTitle(); } catch (_) {}
    }
    teardownSpectator();
    stripVisitFromUrl();
    if (typeof config.onSpectatorExit === 'function') {
      try { config.onSpectatorExit(g); } catch (_) {}
    }
    return true;
  }

  function visitErrorMessage(res) {
    if (res && res.code === 'LINK_REVOKED') return 'This visit link was revoked by its owner.';
    if (res && res.code === 'LINK_EXPIRED') return 'This visit link has expired.';
    if (res && res.status === 404) return 'Visit link not found.';
    if (res && res.networkError) return 'Could not reach the server to load this visit link.';
    return (res && res.error) ? String(res.error) : 'Could not load this visit link.';
  }

  function loadVisitLink(game, token) {
    var g = game || getGame();
    var tok = String(token || '');
    if (!g || typeof g._startWorldInternal !== 'function') {
      return Promise.resolve({ ok: false, error: 'Game is not ready' });
    }
    if (!VISIT_TOKEN_RE.test(tok)) {
      toast(g, 'Invalid visit link.');
      return Promise.resolve({ ok: false, error: 'Invalid visit token' });
    }

    return fetchVisit(tok).then(function (res) {
      if (!res || !res.ok || !res.visit || !res.snapshot) {
        var msg = visitErrorMessage(res);
        toast(g, msg);
        return { ok: false, status: res ? res.status : 0, code: res ? res.code : undefined, error: msg };
      }
      var visit = res.visit;
      var snap = res.snapshot;
      return decodePayload(snap.worldData, snap.encoding).then(function (decoded) {
        var prior = (g.currentWorldMeta && !g.isPreview && !isReadOnly(g) && typeof g.saveCurrentWorld === 'function')
          ? Promise.resolve(g.saveCurrentWorld(false)).catch(function () { return null; })
          : Promise.resolve(null);

        return prior.then(function () {
          if (spectator.active) teardownSpectator();

          var record = {};
          var src = decoded || {};
          for (var k in src) {
            if (Object.prototype.hasOwnProperty.call(src, k)) record[k] = src[k];
          }
          var meta = snap.worldMeta || {};
          record.id = 'visit_' + tok.slice(0, 20);
          record.name = String(visit.worldName || meta.name || 'Shared World');
          record.seed = visit.seed || meta.seed || record.seed || 1;
          record.worldMode = visit.worldMode || meta.worldMode || record.worldMode || 'default';
          record.gameMode = 'creative';
          record.thumbnail = '';
          record.advancements = null;
          if (record.worldState && typeof record.worldState === 'object') {
            record.worldState = shallowWithout(record.worldState, 'advancements');
          }
          record.createdAt = Date.now();
          record.updatedAt = Date.now();

          spectator.allowFly = visit.allowFly !== false;
          spectator.ownerName = String(visit.ownerName || 'Builder');
          spectator.worldName = record.name;
          spectator.token = tok;
          spectator.views = Number(visit.views) || 0;
          spectator.game = g;
          spectator.active = true;

          g._startWorldInternal(record, false);

          spectator.meta = g.currentWorldMeta || null;
          if (spectator.meta) {
            spectator.meta.readOnly = true;
            spectator.meta.visitToken = tok;
            spectator.meta.visitId = tok.slice(0, 20);
          }
          installGameGuards(g);
          installPlayerGuards(g);
          showBanner(g);

          if (spectator.watchTimer) clearInterval(spectator.watchTimer);
          spectator.watchTimer = setInterval(checkSpectatorState, SPECTATOR_WATCH_MS);
          if (spectator.watchTimer && typeof spectator.watchTimer.unref === 'function') spectator.watchTimer.unref();

          toast(g, 'Visiting ' + spectator.ownerName + "'s world (read-only)");
          return {
            ok: true,
            readOnly: true,
            ownerName: spectator.ownerName,
            worldName: spectator.worldName,
            allowFly: spectator.allowFly,
            views: spectator.views,
            record: record
          };
        });
      }).catch(function (err) {
        spectator.active = false;
        var msg = 'Could not open this shared world: ' + (err && err.message ? err.message : 'unreadable snapshot');
        toast(g, msg);
        return { ok: false, error: msg };
      });
    });
  }

  function shallowWithout(obj, key) {
    var out = {};
    for (var k in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, k) && k !== key) out[k] = obj[k];
    }
    return out;
  }

  function initFromUrl(game) {
    var g = getGlobal();
    var search = g.location && typeof g.location.search === 'string' ? g.location.search : '';
    var tok = parseVisitToken(search);
    if (!tok) return Promise.resolve({ ok: false, skipped: true });
    return loadVisitLink(game || getGame(), tok);
  }

  // ---------------------------------------------------------------------------
  // Time-Travel Snapshots modal
  // ---------------------------------------------------------------------------

  function renderSnapshotRowHtml(s, now) {
    var id = escHtml(s.id);
    var kind = s.kind || 'manual';
    return '<div class="ov-snap-row" data-snapshot-id="' + id + '">' +
      '<div class="ov-snap-row-top">' +
        '<span class="ov-badge ' + kindClass(kind) + '">' + escHtml(kindLabel(kind)) + '</span>' +
        '<span class="ov-snap-label" title="' + escHtml(s.label || '') + '">' + escHtml(s.label || 'Snapshot') + '</span>' +
      '</div>' +
      '<div class="ov-snap-meta">' +
        '<span title="' + escHtml(formatDateTime(s.createdAt)) + '">' + escHtml(formatDateTime(s.createdAt)) + ' (' + escHtml(formatAgo(s.createdAt, now)) + ')</span>' +
        '<span>' + escHtml(formatBytes(s.byteSize)) + '</span>' +
        '<span>' + escHtml(String(Number(s.chunkCount) || 0)) + ' chunks</span>' +
      '</div>' +
      '<div class="ov-snap-actions">' +
        '<button type="button" class="ov-snap-btn sm green" data-action="restore" data-id="' + id + '">Restore</button>' +
        '<button type="button" class="ov-snap-btn sm" data-action="share" data-id="' + id + '">Visit Link</button>' +
        '<button type="button" class="ov-snap-btn sm red" data-action="delete" data-id="' + id + '">Delete</button>' +
      '</div>' +
    '</div>';
  }

  function renderVisitRowHtml(l, now) {
    var tok = escHtml(l.token);
    var expires = l.expiresAt ? formatDateTime(l.expiresAt) : 'Never';
    return '<div class="ov-snap-row" data-token="' + tok + '">' +
      '<div class="ov-snap-row-top">' +
        '<span class="ov-snap-label">' + escHtml(l.worldName || 'World') + '</span>' +
        '<span class="ov-badge ' + (l.allowFly === false ? 'manual' : 'auto') + '">' + (l.allowFly === false ? 'WALK' : 'FLY') + '</span>' +
      '</div>' +
      '<div class="ov-snap-meta">' +
        '<span>' + escHtml(String(Number(l.views) || 0)) + ' views</span>' +
        '<span>Created ' + escHtml(formatAgo(l.createdAt, now)) + '</span>' +
        '<span>Expires: ' + escHtml(expires) + '</span>' +
      '</div>' +
      '<div class="ov-snap-url">' + escHtml(buildVisitUrl(l.token)) + '</div>' +
      '<div class="ov-snap-actions">' +
        '<button type="button" class="ov-snap-btn sm green" data-action="copy" data-token="' + tok + '">Copy</button>' +
        '<button type="button" class="ov-snap-btn sm red" data-action="revoke" data-token="' + tok + '">Revoke</button>' +
      '</div>' +
    '</div>';
  }

  function renderModalHtml(now) {
    var t = typeof now === 'number' ? now : Date.now();
    var snapRows = ui.snapshots.length
      ? ui.snapshots.map(function (s) { return renderSnapshotRowHtml(s, t); }).join('')
      : '<div class="ov-snap-empty">' + (ui.loading ? 'Loading timeline...' : 'No snapshots yet. Take one to start your timeline.') + '</div>';
    var linkRows = ui.visitLinks.length
      ? ui.visitLinks.map(function (l) { return renderVisitRowHtml(l, t); }).join('')
      : '<div class="ov-snap-empty">No active visit links.</div>';

    var banner = ui.banner
      ? '<div class="ov-snap-banner ' + escHtml(ui.banner.type) + '">' + escHtml(ui.banner.text) + '</div>'
      : '';

    var confirm = '';
    if (ui.confirm) {
      var target = null;
      for (var i = 0; i < ui.snapshots.length; i++) {
        if (ui.snapshots[i].id === ui.confirm.id) { target = ui.snapshots[i]; break; }
      }
      var name = target ? (target.label || target.id) : ui.confirm.id;
      if (ui.confirm.type === 'rollback') {
        confirm = '<div class="ov-snap-confirm"><p>Roll back <b>' + escHtml(ui.worldName) + '</b> to <b>' + escHtml(name) + '</b>' +
          (target ? ' (' + escHtml(formatDateTime(target.createdAt)) + ')' : '') + '?<br>' +
          'A <b>Pre-Rollback Safety Snapshot</b> of your current world is saved first, so you can always undo this.</p>' +
          '<button type="button" class="ov-snap-btn green" data-action="confirm-rollback">Confirm Rollback</button> ' +
          '<button type="button" class="ov-snap-btn" data-action="cancel-confirm">Cancel</button></div>';
      } else {
        confirm = '<div class="ov-snap-confirm"><p>Permanently delete snapshot <b>' + escHtml(name) + '</b>? Visit links using it will stop working.</p>' +
          '<button type="button" class="ov-snap-btn red" data-action="confirm-delete">Delete Snapshot</button> ' +
          '<button type="button" class="ov-snap-btn" data-action="cancel-confirm">Cancel</button></div>';
      }
    }

    var dis = ui.busy ? ' disabled' : '';
    return '<div class="ov-snap-dialog" role="dialog" aria-label="Time-Travel Snapshots">' +
      '<div class="ov-snap-head"><div><div class="ov-snap-title">Time-Travel Snapshots \u2014 ' + escHtml(ui.worldName || 'World') + '</div>' +
      '<div class="ov-snap-sub">' + escHtml(String(ui.snapshots.length)) + ' / ' + escHtml(String(ui.maxSnapshots)) + ' snapshots kept</div></div>' +
      '<button type="button" class="ov-snap-btn" data-action="close">Done</button></div>' +
      '<div class="ov-snap-toolbar">' +
        '<button type="button" class="ov-snap-btn green" data-action="take"' + dis + '>Take Snapshot</button>' +
        '<select class="ov-snap-select" data-role="ttl" aria-label="Visit link lifetime">' +
          ttlOption('1d', '1 day') + ttlOption('7d', '7 days') + ttlOption('30d', '30 days') + ttlOption('never', 'Never expires') +
        '</select>' +
        '<button type="button" class="ov-snap-btn" data-action="new-link"' + dis + '>Create Visit Link</button>' +
      '</div>' +
      banner + confirm +
      '<div class="ov-snap-body">' +
        '<div class="ov-snap-col"><h3>Timeline</h3><div class="ov-snap-list">' + snapRows + '</div></div>' +
        '<div class="ov-snap-col"><h3>Visit Links</h3><div class="ov-snap-list">' + linkRows + '</div></div>' +
      '</div></div>';
  }

  function ttlOption(value, label) {
    return '<option value="' + value + '"' + (ui.ttl === value ? ' selected' : '') + '>' + escHtml(label) + '</option>';
  }

  function ensureModalElement() {
    var doc = getDocumentSafe();
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;
    ensureStyles();
    var el = typeof doc.getElementById === 'function' ? doc.getElementById(MODAL_ID) : null;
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
    if (ui.open) el.classList.add('open'); else el.classList.remove('open');
  }

  function setBanner(type, text) {
    ui.banner = text ? { type: type || 'info', text: String(text) } : null;
    renderModal();
  }

  function refreshModal() {
    if (!ui.worldId) return Promise.resolve(null);
    ui.loading = true;
    renderModal();
    return listSnapshots(ui.worldId).then(function (res) {
      ui.loading = false;
      if (res && res.ok) {
        ui.snapshots = Array.isArray(res.snapshots) ? res.snapshots : [];
        ui.visitLinks = Array.isArray(res.visitLinks) ? res.visitLinks : [];
        ui.maxSnapshots = Number(res.maxSnapshots) || MAX_SNAPSHOTS;
      } else {
        ui.snapshots = [];
        ui.visitLinks = [];
        var msg = res && res.status === 401 ? 'Sign in to use Time-Travel Snapshots.'
          : (res && res.status === 404 ? 'This world is not in the cloud yet. Take a snapshot to sync it.'
          : (res && res.error) || 'Could not load snapshots.');
        ui.banner = { type: res && res.status === 404 ? 'info' : 'err', text: msg };
      }
      renderModal();
      return res;
    });
  }

  var _snapEscHandler = null;

  function openModal(worldId, worldName) {
    var game = getGame();
    var wid = worldId || (game && game.currentWorldMeta ? game.currentWorldMeta.id : '');
    var wname = worldName || (game && game.currentWorldMeta ? game.currentWorldMeta.name : '') || 'World';
    ui.open = true;
    ui.worldId = String(wid || '');
    ui.worldName = String(wname);
    ui.snapshots = [];
    ui.visitLinks = [];
    ui.banner = null;
    ui.confirm = null;
    ui.busy = false;
    if (!_snapEscHandler && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      _snapEscHandler = function (ev) {
        if (ev && ev.key === 'Escape' && ui.open) {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
          closeModal();
        }
      };
      window.addEventListener('keydown', _snapEscHandler, true);
    }
    renderModal();
    return refreshModal();
  }

  function closeModal() {
    ui.open = false;
    ui.confirm = null;
    if (_snapEscHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', _snapEscHandler, true);
      _snapEscHandler = null;
    }
    renderModal();
  }

  function runBusy(task) {
    ui.busy = true;
    renderModal();
    return Promise.resolve().then(task).then(function (v) {
      ui.busy = false;
      return v;
    }, function (e) {
      ui.busy = false;
      setBanner('err', e && e.message ? e.message : 'Action failed');
    });
  }

  function doTakeSnapshot() {
    var game = getGame();
    var activeId = game && game.currentWorldMeta ? game.currentWorldMeta.id : '';
    if (activeId !== ui.worldId) {
      setBanner('info', 'Load this world to take a snapshot of its current state.');
      return Promise.resolve(null);
    }
    return runBusy(function () {
      return createSnapshot({ game: game, kind: 'manual', label: 'Manual Snapshot' }).then(function (res) {
        if (res && res.ok) {
          ui.banner = {
            type: 'ok',
            text: res.deduped ? 'No changes since the last snapshot - nothing new to save.' : 'Snapshot saved.'
          };
          return refreshModal();
        }
        setBanner('err', (res && res.error) || 'Snapshot failed');
        return res;
      });
    });
  }

  function doRollback(snapshotId) {
    ui.confirm = null;
    return runBusy(function () {
      return rollback(ui.worldId, snapshotId, { confirmed: true }).then(function (res) {
        if (res && res.ok) {
          ui.banner = { type: 'ok', text: 'World restored. Your previous state is saved as a safety snapshot.' };
          return refreshModal();
        }
        setBanner('err', (res && res.error) || 'Rollback failed');
        return res;
      });
    });
  }

  function doDelete(snapshotId) {
    ui.confirm = null;
    return runBusy(function () {
      return deleteSnapshot(snapshotId).then(function (res) {
        if (res && res.ok) {
          delete auto.uploadedHashes[ui.worldId];
          ui.banner = { type: 'ok', text: 'Snapshot deleted.' };
          return refreshModal();
        }
        setBanner('err', (res && res.error) || 'Delete failed');
        return res;
      });
    });
  }

  function doCreateLink(snapshotId) {
    return runBusy(function () {
      return createVisitLink(ui.worldId, { snapshotId: snapshotId || undefined, ttl: ui.ttl }).then(function (res) {
        if (res && res.ok && res.visitLink) {
          return copyText(res.shareUrl).then(function (copied) {
            ui.banner = { type: 'ok', text: copied ? 'Visit link created and copied to clipboard.' : 'Visit link created. Use Copy below.' };
            return refreshModal();
          });
        }
        setBanner('err', (res && res.error) || 'Could not create visit link');
        return res;
      });
    });
  }

  function doCopy(token) {
    return copyVisitLink(token).then(function (r) {
      setBanner(r.ok ? 'ok' : 'info', r.ok ? 'Visit link copied.' : 'Copy blocked by the browser: ' + r.url);
    });
  }

  function doRevoke(token) {
    return runBusy(function () {
      return revokeVisitLink(token).then(function (res) {
        if (res && res.ok) {
          ui.banner = { type: 'ok', text: 'Visit link revoked.' };
          return refreshModal();
        }
        setBanner('err', (res && res.error) || 'Could not revoke link');
        return res;
      });
    });
  }

  function handleModalClick(ev) {
    var target = ev && ev.target;
    if (!target) return;
    if (target.id === MODAL_ID) {
      closeModal();
      return;
    }
    var node = target;
    while (node && !(node.getAttribute && node.getAttribute('data-action'))) {
      if (node.id === MODAL_ID) return;
      node = node.parentNode || node.parentElement;
    }
    if (!node) return;
    var action = node.getAttribute('data-action');
    var id = node.getAttribute('data-id') || '';
    var token = node.getAttribute('data-token') || '';
    if (ui.busy && action !== 'close' && action !== 'cancel-confirm') return;

    if (action === 'close') closeModal();
    else if (action === 'take') doTakeSnapshot();
    else if (action === 'restore') { ui.confirm = { type: 'rollback', id: id }; renderModal(); }
    else if (action === 'delete') { ui.confirm = { type: 'delete', id: id }; renderModal(); }
    else if (action === 'cancel-confirm') { ui.confirm = null; renderModal(); }
    else if (action === 'confirm-rollback' && ui.confirm) doRollback(ui.confirm.id);
    else if (action === 'confirm-delete' && ui.confirm) doDelete(ui.confirm.id);
    else if (action === 'new-link') doCreateLink('');
    else if (action === 'share') doCreateLink(id);
    else if (action === 'copy') doCopy(token);
    else if (action === 'revoke') doRevoke(token);
  }

  function handleModalChange(ev) {
    var t = ev && ev.target;
    if (t && t.getAttribute && t.getAttribute('data-role') === 'ttl') {
      ui.ttl = String(t.value || '30d');
    }
  }

  function configure(opts) {
    var o = opts || {};
    for (var k in o) {
      if (Object.prototype.hasOwnProperty.call(o, k) && Object.prototype.hasOwnProperty.call(config, k)) {
        config[k] = o[k];
      }
    }
    return config;
  }

  MC.Snapshots = {
    MAX_SNAPSHOTS: MAX_SNAPSHOTS,
    configure: configure,
    // REST client
    list: listSnapshots,
    get: getSnapshot,
    remove: deleteSnapshot,
    create: createSnapshot,
    createSnapshot: createSnapshot,
    rollback: rollback,
    createVisitLink: createVisitLink,
    revokeVisitLink: revokeVisitLink,
    fetchVisit: fetchVisit,
    buildVisitUrl: buildVisitUrl,
    copyVisitLink: copyVisitLink,
    // Auto scheduler
    startAutoSnapshots: startAutoSnapshots,
    stopAutoSnapshots: stopAutoSnapshots,
    autoTick: autoTick,
    markDirty: markDirty,
    getAutoState: getAutoState,
    // Spectator
    loadVisitLink: loadVisitLink,
    exitSpectator: exitSpectator,
    initFromUrl: initFromUrl,
    parseVisitToken: parseVisitToken,
    isSpectating: isSpectating,
    isReadOnly: isReadOnly,
    getSpectatorState: getSpectatorState,
    checkSpectatorState: checkSpectatorState,
    // Modal
    openModal: openModal,
    closeModal: closeModal,
    isOpen: function () { return !!ui.open; },
    renderModalHtml: renderModalHtml,
    renderSnapshotRowHtml: renderSnapshotRowHtml,
    renderVisitRowHtml: renderVisitRowHtml,
    escHtml: escHtml,
    formatBytes: formatBytes
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
