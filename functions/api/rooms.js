// Spacefast Function: /api/rooms
// Creates and lists OpenVoxel v4 online multiplayer rooms backed by env.DB (MySQL-compatible D1 binding).

const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const SIGNAL_TTL_MS = 5 * 60 * 1000; // 5 minutes
const RELAY_TTL_MS = 5 * 60 * 1000; // 5 minutes
const PEER_STALE_MS = 5 * 60 * 1000; // 5 minutes (safe across background-tab timer throttling)
const DEFAULT_MAX_PLAYERS = 8;
const MAX_ALLOWED_PLAYERS = 32;
const MAX_BODY_BYTES = 131072; // 128 KB (allows initial room world diffs on create)
const MAX_INITIAL_BLOCK_DIFFS = 500;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Excludes 0, 1, I, O
const SESSION_COOKIE_NAME = 'ov_session';
const VALID_VISIBILITIES = new Set(['public', 'friends', 'private']);
const VALID_DIMENSIONS = new Set(['overworld', 'nether', 'end']);
const VALID_MODES = new Set([
  'survival',
  'creative',
  'spleef',
  'build_battle',
  'skywars',
  'adventure',
  'spectator',
  'hardcore'
]);

const PRODUCTION_ALLOWED_ORIGINS = new Set([
  'https://openvoxel.space.fast'
]);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), payment=(), microphone=(self)',
  'Cache-Control': 'no-store'
};

const initializedDbs = new WeakSet();

function isAllowedOrigin(origin, request) {
  if (!origin || typeof origin !== 'string') return false;
  if (PRODUCTION_ALLOWED_ORIGINS.has(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(origin)) return true;
  if (request && request.url) {
    try {
      const reqOrigin = new URL(request.url).origin;
      if (reqOrigin && reqOrigin !== 'null' && origin === reqOrigin) return true;
    } catch (_) {}
  }
  return false;
}

function validateCsrfOrigin(request) {
  if (!request || !request.headers) return true;
  const origin = request.headers.get('Origin');
  if (origin) {
    return isAllowedOrigin(origin, request);
  }
  const secFetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  return true;
}

function buildCorsHeaders(request) {
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  const headers = {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Room-Token',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

function jsonResponse(request, payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request)
    }
  });
}

function getDb(context) {
  return context && context.env && context.env.DB ? context.env.DB : null;
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function randomBytes(len) {
  if (typeof crypto === 'undefined' || !crypto || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Cryptographic RNG unavailable');
  }
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function cleanString(value, fallback, maxLen) {
  const s = String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function normalizeDimension(dim) {
  const d = String(dim == null ? 'overworld' : dim).trim().toLowerCase();
  return VALID_DIMENSIONS.has(d) ? d : 'overworld';
}

function normalizeGameMode(mode) {
  const m = String(mode == null ? 'survival' : mode).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return VALID_MODES.has(m) ? m : 'survival';
}

function normalizeWorldMode(mode, fallbackGameMode) {
  if (mode == null || String(mode).trim() === '') {
    return fallbackGameMode || 'survival';
  }
  const m = String(mode).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 32);
  return m || fallbackGameMode || 'survival';
}

function normalizeSkinId(skin) {
  if (typeof skin !== 'string') return 'steve';
  const trimmed = skin.trim();
  if (!trimmed) return 'steve';
  if (/^data:/i.test(trimmed)) return 'custom';
  return trimmed.toLowerCase().slice(0, 32) || 'steve';
}

function normalizeMaxPlayers(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 2) return DEFAULT_MAX_PLAYERS;
  return Math.min(MAX_ALLOWED_PLAYERS, Math.floor(n));
}

function generateRoomCode() {
  const len = 4;
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function generatePeerId() {
  return `p_${bytesToHex(randomBytes(6))}`;
}

function sanitizeInitialWorldMeta(body, now) {
  const meta = {
    dayTime: 0.14,
    dayCount: 1,
    weather: 'clear',
    diffSeq: 0,
    blockDiffs: []
  };
  if (!body || typeof body !== 'object') return meta;
  const src = (body.worldState && typeof body.worldState === 'object') ? body.worldState : body;
  if (typeof src.dayTime === 'number' && Number.isFinite(src.dayTime)) {
    meta.dayTime = ((src.dayTime % 1) + 1) % 1;
  }
  if (typeof src.dayCount === 'number' && Number.isFinite(src.dayCount) && src.dayCount >= 1) {
    meta.dayCount = Math.min(1000000, Math.floor(src.dayCount));
  }
  if (src.weather === 'clear' || src.weather === 'rain' || src.weather === 'snow') {
    meta.weather = src.weather;
  }
  const rawDiffs = Array.isArray(src.blockDiffs) ? src.blockDiffs : [];
  if (rawDiffs.length > 0) {
    const byKey = new Map();
    const limit = Math.min(rawDiffs.length, MAX_INITIAL_BLOCK_DIFFS);
    for (let i = 0; i < limit; i++) {
      const d = rawDiffs[i];
      if (!d || typeof d !== 'object') continue;
      const x = Number(d.x);
      const y = Number(d.y);
      const z = Number(d.z);
      const id = Number(d.id);
      if (
        !Number.isInteger(x) || Math.abs(x) > 30000000 ||
        !Number.isInteger(y) || y < 0 || y >= 128 ||
        !Number.isInteger(z) || Math.abs(z) > 30000000 ||
        !Number.isInteger(id) || id < 0 || id > 255
      ) {
        continue;
      }
      const dim = normalizeDimension(d.dim || d.dimension);
      const bMeta = Number.isFinite(Number(d.meta)) ? (Math.floor(Number(d.meta)) & 255) : 0;
      const k = `${dim}:${x}:${y}:${z}`;
      meta.diffSeq++;
      byKey.set(k, { seq: meta.diffSeq, dim, x, y, z, id, meta: bMeta, ts: now });
    }
    meta.blockDiffs = Array.from(byKey.values());
  }
  return meta;
}

function generateRoomToken() {
  return `rt_${bytesToHex(randomBytes(32))}`;
}

function parsePlayersWithStats(rawJson, now) {
  let list = [];
  if (typeof rawJson === 'string' && rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) list = parsed;
    } catch (_) {
      list = [];
    }
  } else if (Array.isArray(rawJson)) {
    list = rawJson;
  }
  const cutoff = now - PEER_STALE_MS;
  const active = list.filter((p) => {
    if (!p || typeof p.peerId !== 'string') return false;
    if (p.role === 'host') return true;
    const seen = typeof p.lastSeenAt === 'number' ? p.lastSeenAt : 0;
    return seen >= cutoff;
  });
  return { players: active, stalePruned: Math.max(0, list.length - active.length) };
}

function computePlayerCount(row, players, stalePruned) {
  const stored = Number(row && row.player_count);
  if (Number.isFinite(stored) && stored > 0) {
    return Math.max(1, stored - stalePruned);
  }
  return Math.max(1, players.length);
}

function sanitizePublicPlayerEntry(p) {
  return {
    peerId: p.peerId,
    name: p.name,
    skin: p.skin,
    role: p.role,
    dimension: p.dimension || 'overworld',
    joinedAt: p.joinedAt
  };
}

function normalizeVisibility(rawVis, isPublicFallback) {
  const s = String(rawVis == null ? '' : rawVis).trim().toLowerCase();
  if (VALID_VISIBILITIES.has(s)) return s;
  if (isPublicFallback !== undefined) return Boolean(isPublicFallback) ? 'public' : 'private';
  return 'public';
}

function parseCookies(request) {
  const out = {};
  const raw = request && request.headers ? (request.headers.get('Cookie') || request.headers.get('cookie') || '') : '';
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
    }
  }
  return out;
}

function extractSessionToken(request) {
  if (!request || !request.headers) return '';
  const auth = request.headers.get('Authorization') || request.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(request);
  return cookies[SESSION_COOKIE_NAME] || '';
}

async function resolveAuthenticatedUser(request, db, now) {
  try {
    const rawToken = extractSessionToken(request);
    if (!rawToken) return null;
    const tokenHash = await sha256Hex(rawToken);
    const sess = await db.prepare(
      'SELECT token_hash, user_id, expires_at FROM ov_sessions WHERE token_hash = ?'
    ).bind(tokenHash).first();
    if (!sess || Number(sess.expires_at) <= now) return null;
    return await db.prepare(
      'SELECT id, username, friend_code FROM ov_users WHERE id = ?'
    ).bind(sess.user_id).first();
  } catch (_) {
    return null;
  }
}

async function loadAcceptedMutualFriendIds(db, userId) {
  try {
    const outRes = await db.prepare(
      'SELECT friend_id, status FROM ov_friends WHERE user_id = ?'
    ).bind(userId).all();
    const outRows = Array.isArray(outRes && outRes.results) ? outRes.results : (Array.isArray(outRes) ? outRes : []);
    const outSet = new Set();
    for (const r of outRows) {
      if (r && r.friend_id && (!r.status || r.status === 'accepted')) outSet.add(r.friend_id);
    }
    if (outSet.size === 0) return [];
    const inRes = await db.prepare(
      'SELECT user_id, status FROM ov_friends WHERE friend_id = ?'
    ).bind(userId).all();
    const inRows = Array.isArray(inRes && inRes.results) ? inRes.results : (Array.isArray(inRes) ? inRes : []);
    const mutual = [];
    for (const r of inRows) {
      if (r && r.user_id && (!r.status || r.status === 'accepted') && outSet.has(r.user_id)) {
        mutual.push(r.user_id);
      }
    }
    return mutual;
  } catch (_) {
    return [];
  }
}

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_rooms (
      code VARCHAR(8) NOT NULL,
      host_id VARCHAR(64) NOT NULL,
      host_name VARCHAR(64) NOT NULL,
      seed VARCHAR(64) NOT NULL,
      world_mode VARCHAR(32) NOT NULL DEFAULT 'survival',
      game_mode VARCHAR(32) NOT NULL DEFAULT 'survival',
      dimension VARCHAR(32) NOT NULL DEFAULT 'overworld',
      world_name VARCHAR(96) NOT NULL DEFAULT 'OpenVoxel World',
      is_public TINYINT NOT NULL DEFAULT 0,
      player_count INT NOT NULL DEFAULT 1,
      max_players INT NOT NULL DEFAULT 8,
      players_json LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      visibility VARCHAR(16) NOT NULL DEFAULT 'public',
      host_user_id VARCHAR(64) NOT NULL DEFAULT '',
      PRIMARY KEY (code),
      INDEX idx_ov_rooms_updated (updated_at),
      INDEX idx_ov_rooms_public (is_public, updated_at),
      INDEX idx_ov_rooms_visibility (visibility, updated_at)
    )`
  ).run();

  // Safe idempotent migration for pre-existing production DBs
  try {
    await db.prepare("ALTER TABLE ov_rooms ADD COLUMN visibility VARCHAR(16) NOT NULL DEFAULT 'public'").run();
  } catch (_) {}
  try {
    await db.prepare("ALTER TABLE ov_rooms ADD COLUMN host_user_id VARCHAR(64) NOT NULL DEFAULT ''").run();
  } catch (_) {}

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_signals (
      id VARCHAR(64) NOT NULL,
      room_code VARCHAR(8) NOT NULL,
      from_peer VARCHAR(64) NOT NULL,
      to_peer VARCHAR(64) NOT NULL,
      sig_type VARCHAR(24) NOT NULL,
      payload LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_signals_target (room_code, to_peer, created_at),
      INDEX idx_ov_signals_created (created_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_relay_events (
      id BIGINT NOT NULL,
      room_code VARCHAR(8) NOT NULL,
      from_peer VARCHAR(64) NOT NULL,
      to_peer VARCHAR(64) NOT NULL DEFAULT '',
      evt_type VARCHAR(32) NOT NULL,
      payload LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_relay_room_id (room_code, id),
      INDEX idx_ov_relay_created (created_at)
    )`
  ).run();

  initializedDbs.add(db);
}

async function cleanupExpired(db, now) {
  const roomCutoff = now - ROOM_TTL_MS;
  const signalCutoff = now - SIGNAL_TTL_MS;
  const relayCutoff = now - RELAY_TTL_MS;

  await db.prepare('DELETE FROM ov_rooms WHERE updated_at < ?').bind(roomCutoff).run();
  await db.prepare('DELETE FROM ov_signals WHERE created_at < ?').bind(signalCutoff).run();
  await db.prepare('DELETE FROM ov_relay_events WHERE created_at < ?').bind(relayCutoff).run();
}

function buildRoomUrl(request, code) {
  try {
    const reqUrl = new URL(request.url);
    return `${reqUrl.origin}/?room=${encodeURIComponent(code)}`;
  } catch (_) {
    return `/?room=${encodeURIComponent(code)}`;
  }
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const now = Date.now();
  const db = getDb(context);
  if (!db) {
    return jsonResponse(request, {
      ok: true,
      backend: 'spacefast',
      dbAvailable: false,
      rooms: [],
      count: 0,
      serverTime: now
    }, 200);
  }

  try {
    await ensureSchema(db);
    await cleanupExpired(db, now);

    const url = new URL(request.url);
    const healthOnly = url.searchParams.get('health') === '1' || url.searchParams.get('health') === 'true';
    if (healthOnly) {
      return jsonResponse(request, {
        ok: true,
        backend: 'spacefast',
        dbAvailable: true,
        serverTime: now
      });
    }

    const worldModeFilterRaw = url.searchParams.get('worldMode') || '';
    const gameModeFilterRaw = url.searchParams.get('gameMode') || '';
    const worldModeFilter = worldModeFilterRaw ? normalizeWorldMode(worldModeFilterRaw, '') : '';
    const gameModeFilter = gameModeFilterRaw ? normalizeGameMode(gameModeFilterRaw) : '';
    const includeFull = url.searchParams.get('includeFull') === '1' || url.searchParams.get('includeFull') === 'true';

    const roomCutoff = now - ROOM_TTL_MS;
    const res = await db.prepare(
      `SELECT code, host_id, host_name, seed, world_mode, game_mode, dimension, world_name, is_public, player_count, max_players, players_json, created_at, updated_at, visibility, host_user_id
       FROM ov_rooms
       WHERE is_public = 1 AND updated_at >= ?
       ORDER BY created_at DESC
       LIMIT 50`
    ).bind(roomCutoff).all();

    const publicRows = Array.isArray(res && res.results) ? res.results : (Array.isArray(res) ? res : []);
    const mergedByCode = new Map();
    for (const r of publicRows) {
      if (r && r.code) mergedByCode.set(r.code, r);
    }

    const me = await resolveAuthenticatedUser(request, db, now);
    const friendIdSet = new Set();
    if (me) {
      const friendIds = await loadAcceptedMutualFriendIds(db, me.id);
      for (const fid of friendIds) friendIdSet.add(fid);

      try {
        const friendsRes = await db.prepare(
          `SELECT code, host_id, host_name, seed, world_mode, game_mode, dimension, world_name, is_public, player_count, max_players, players_json, created_at, updated_at, visibility, host_user_id
           FROM ov_rooms
           WHERE visibility = 'friends' AND updated_at >= ?
           ORDER BY created_at DESC
           LIMIT 50`
        ).bind(roomCutoff).all();
        const fRows = Array.isArray(friendsRes && friendsRes.results) ? friendsRes.results : (Array.isArray(friendsRes) ? friendsRes : []);
        for (const r of fRows) {
          if (!r || !r.code || !r.host_user_id) continue;
          if (r.host_user_id === me.id || friendIdSet.has(r.host_user_id)) {
            mergedByCode.set(r.code, r);
          }
        }
      } catch (_) {}

      try {
        const mineRes = await db.prepare(
          `SELECT code, host_id, host_name, seed, world_mode, game_mode, dimension, world_name, is_public, player_count, max_players, players_json, created_at, updated_at, visibility, host_user_id
           FROM ov_rooms
           WHERE host_user_id = ? AND updated_at >= ?
           ORDER BY created_at DESC
           LIMIT 10`
        ).bind(me.id, roomCutoff).all();
        const mRows = Array.isArray(mineRes && mineRes.results) ? mineRes.results : (Array.isArray(mineRes) ? mineRes : []);
        for (const r of mRows) {
          if (r && r.code) mergedByCode.set(r.code, r);
        }
      } catch (_) {}
    }

    const rows = Array.from(mergedByCode.values()).sort((a, b) => Number(b.created_at) - Number(a.created_at));
    let rooms = rows.map((row) => {
      const { players, stalePruned } = parsePlayersWithStats(row.players_json, now);
      const maxPlayers = normalizeMaxPlayers(row.max_players);
      const playerCount = computePlayerCount(row, players, stalePruned);
      const gameMode = row.game_mode || normalizeGameMode(row.world_mode);
      const worldMode = row.world_mode || gameMode;
      const visibility = normalizeVisibility(row.visibility, Number(row.is_public) === 1);
      const isFriendRoom = Boolean(me && row.host_user_id && friendIdSet.has(row.host_user_id));
      return {
        code: row.code,
        hostName: row.host_name,
        seed: row.seed,
        worldMode,
        gameMode,
        dimension: row.dimension,
        worldName: row.world_name,
        visibility,
        isPublic: visibility === 'public',
        isFriendRoom,
        playerCount,
        maxPlayers,
        players: players.map((p) => ({
          name: p.name,
          skin: p.skin,
          role: p.role
        })),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at)
      };
    });

    if (worldModeFilter) {
      rooms = rooms.filter((r) => r.worldMode === worldModeFilter);
    }
    if (gameModeFilter) {
      rooms = rooms.filter((r) => r.gameMode === gameModeFilter);
    }
    if (!includeFull) {
      rooms = rooms.filter((r) => r.playerCount < r.maxPlayers);
    }

    return jsonResponse(request, {
      ok: true,
      backend: 'spacefast',
      rooms,
      count: rooms.length,
      serverTime: now
    });
  } catch (err) {
    console.error('[api/rooms GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      backend: 'spacefast',
      error: 'Internal server error'
    }, 500);
  }
}

export async function POST(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  const db = getDb(context);
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body = {};
  try {
    const text = await request.text();
    if (text && text.length > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    if (text && text.trim()) {
      body = JSON.parse(text);
    }
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    body = {};
  }

  const now = Date.now();
  const hostId = cleanString(body.hostId || body.peerId, generatePeerId(), 64);
  const hostName = cleanString(body.hostName || body.name, 'Host', 48);
  const seed = cleanString(body.seed != null ? String(body.seed) : '1337', '1337', 64);
  const gameMode = normalizeGameMode(body.gameMode || body.worldMode);
  const worldMode = normalizeWorldMode(body.worldMode, gameMode);
  const dimension = normalizeDimension(body.dimension);
  const worldName = cleanString(body.worldName, `${hostName}'s World`, 96);
  const skin = normalizeSkinId(body.skin);
  const explicitPub = body.isPublic !== undefined ? body.isPublic : (body.public !== undefined ? body.public : undefined);
  const visibility = normalizeVisibility(body.visibility, explicitPub);
  const isPublic = visibility === 'public' ? 1 : 0;
  const maxPlayers = normalizeMaxPlayers(body.maxPlayers);

  try {
    await ensureSchema(db);
    await cleanupExpired(db, now);

    const me = await resolveAuthenticatedUser(request, db, now);
    const hostUserId = me ? String(me.id) : '';
    const resolvedHostName = (hostName === 'Host' && me && me.username) ? me.username : hostName;

    const hostToken = generateRoomToken();
    const hostTokenHash = await sha256Hex(hostToken);
    const initialWorldMeta = sanitizeInitialWorldMeta(body, now);

    const initialPlayers = [{
      peerId: hostId,
      name: resolvedHostName,
      skin,
      role: 'host',
      dimension,
      joinedAt: now,
      lastSeenAt: now,
      tokenHash: hostTokenHash,
      _roomWorld: initialWorldMeta
    }];
    const playersJson = JSON.stringify(initialPlayers);

    let code = null;
    for (let attempt = 0; attempt < 16; attempt++) {
      const candidate = generateRoomCode();
      const existing = await db.prepare('SELECT code FROM ov_rooms WHERE code = ?').bind(candidate).first();
      if (!existing) {
        await db.prepare(
          `INSERT INTO ov_rooms
            (code, host_id, host_name, seed, world_mode, game_mode, dimension, world_name, is_public, player_count, max_players, players_json, created_at, updated_at, visibility, host_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          candidate,
          hostId,
          resolvedHostName,
          seed,
          worldMode,
          gameMode,
          dimension,
          worldName,
          isPublic,
          initialPlayers.length,
          maxPlayers,
          playersJson,
          now,
          now,
          visibility,
          hostUserId
        ).run();
        code = candidate;
        break;
      }
    }

    if (!code) {
      return jsonResponse(request, { ok: false, error: 'Could not allocate a unique room code' }, 503);
    }

    if (me) {
      try {
        await db.prepare('UPDATE ov_users SET last_seen_at = ?, current_room = ? WHERE id = ?')
          .bind(now, code, me.id).run();
      } catch (_) {}
    }

    const roomUrl = buildRoomUrl(request, code);
    return jsonResponse(request, {
      ok: true,
      code,
      roomUrl,
      hostId,
      hostToken,
      peerToken: hostToken,
      hostName: resolvedHostName,
      seed,
      worldMode,
      gameMode,
      dimension,
      worldName,
      visibility,
      isPublic: visibility === 'public',
      playerCount: initialPlayers.length,
      maxPlayers,
      players: initialPlayers.map(sanitizePublicPlayerEntry),
      worldState: {
        seed,
        worldMode,
        gameMode,
        dimension,
        dayTime: initialWorldMeta.dayTime,
        dayCount: initialWorldMeta.dayCount,
        weather: initialWorldMeta.weather,
        diffSeq: initialWorldMeta.diffSeq,
        blockDiffs: initialWorldMeta.blockDiffs
      },
      createdAt: now,
      updatedAt: now,
      serverTime: now
    }, 201);
  } catch (err) {
    console.error('[api/rooms POST]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}
