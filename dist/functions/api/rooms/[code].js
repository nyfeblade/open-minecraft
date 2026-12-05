// Spacefast Function: /api/rooms/:code
// Multiplayer V2 — Server-Authoritative Room Join, 1-RTT Sync, Block Ledger, Host Migration, Leave & Close.

const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const PLAYER_STALE_MS = 25 * 1000; // 25 seconds stale timeout
const DEFAULT_MAX_PLAYERS = 8;
const MAX_ALLOWED_PLAYERS = 32;
const MAX_BODY_BYTES = 262144; // 256 KB
const MAX_BLOCK_EDITS_PER_SYNC = 64;
const MAX_EVENTS_PER_SYNC = 20;
const MAX_EVENT_PAYLOAD_BYTES = 8192;
const MAX_EVENTS_KEPT_PER_ROOM = 200;
const BLOCKS_PAGE_LIMIT = 5000;
const SESSION_COOKIE_NAME = 'ov_session';
const VALID_VISIBILITIES = new Set(['public', 'friends', 'private']);
const VALID_DIMENSIONS = new Set(['overworld', 'nether', 'end']);
const VALID_WEATHERS = new Set(['clear', 'rain', 'snow', 'thunder']);
const VALID_EVENT_TYPES = new Set([
  'chat',
  'combat',
  'sound',
  'emote',
  'dm',
  'minigame',
  'block_entity',
  'block_entity_update',
  'clock_sync',
  'world_clock',
  'sleep_state',
  'sleep_skip',
  'drop_spawn',
  'drop_pickup',
  'drop_claim',
  'drop_despawn',
  'mob_snap',
  'mob_hit',
  'mob_interact',
  'rtc_offer',
  'rtc_answer',
  'rtc_ice'
]);
const VALID_GAME_MODES = new Set([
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
  if (origin) return isAllowedOrigin(origin, request);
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

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function normalizeSeedInt(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw | 0;
  if (raw === null || raw === undefined) return 1337;
  const str = String(raw).trim();
  if (str.length === 0) return 1337;
  if (/^-?\d+$/.test(str)) {
    const parsed = Number(str);
    if (Number.isFinite(parsed)) return parsed | 0;
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h | 0;
}

function cleanString(value, fallback, maxLen) {
  const s = String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function normalizeCode(raw) {
  return String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function extractRoomCode(request, context) {
  if (context && context.params && context.params.code) {
    return normalizeCode(context.params.code);
  }
  try {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const idx = parts.lastIndexOf('rooms');
    if (idx !== -1 && parts[idx + 1]) return normalizeCode(parts[idx + 1]);
  } catch (_) {}
  return '';
}

function extractRoomToken(request, body, url) {
  if (request && request.headers) {
    const hdr = request.headers.get('X-Room-Token') || request.headers.get('x-room-token');
    if (hdr && typeof hdr === 'string' && hdr.trim()) return hdr.trim().slice(0, 128);
  }
  if (body && typeof body === 'object') {
    const raw = body.roomToken || body.token || body.hostToken || body.peerToken;
    if (raw && typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 128);
  }
  if (url) {
    const q = url.searchParams.get('token') || url.searchParams.get('roomToken');
    if (q && q.trim()) return q.trim().slice(0, 128);
  }
  return '';
}

function normalizeDimension(dim) {
  const d = String(dim == null ? 'overworld' : dim).trim().toLowerCase();
  return VALID_DIMENSIONS.has(d) ? d : 'overworld';
}

function normalizeGameMode(mode) {
  const m = String(mode == null ? 'survival' : mode).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return VALID_GAME_MODES.has(m) ? m : 'survival';
}

function normalizeWorldMode(mode, fallback) {
  if (mode == null || String(mode).trim() === '') return fallback || 'default';
  const m = String(mode).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 32);
  return m || fallback || 'default';
}

function normalizeVisibility(rawVis, isPublicFallback) {
  const s = String(rawVis == null ? '' : rawVis).trim().toLowerCase();
  if (VALID_VISIBILITIES.has(s)) return s;
  if (isPublicFallback !== undefined) return Boolean(isPublicFallback) ? 'public' : 'private';
  return 'public';
}

function normalizeMaxPlayers(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 2) return DEFAULT_MAX_PLAYERS;
  return Math.min(MAX_ALLOWED_PLAYERS, Math.floor(n));
}

function normalizeSkinId(skin) {
  if (typeof skin !== 'string') return 'steve';
  const trimmed = skin.trim();
  if (!trimmed) return 'steve';
  if (/^data:image\/svg/i.test(trimmed)) return 'steve';
  if (/^data:/i.test(trimmed)) return 'custom';
  return trimmed.toLowerCase().slice(0, 32) || 'steve';
}

function sanitizeSkinPayload(rawSkin, rawCosmetics) {
  const skinId = normalizeSkinId(typeof rawSkin === 'string' ? rawSkin : (rawSkin && rawSkin.skin));
  const out = { skin: skinId };
  const cos = rawCosmetics && typeof rawCosmetics === 'object'
    ? rawCosmetics
    : (rawSkin && typeof rawSkin === 'object' && rawSkin.cosmetics && typeof rawSkin.cosmetics === 'object' ? rawSkin.cosmetics : null);
  if (cos) {
    const cleanCos = {};
    const allowedKeys = ['cape', 'hat', 'wings', 'aura', 'trail', 'color', 'badge', 'title'];
    for (const k of allowedKeys) {
      if (Object.prototype.hasOwnProperty.call(cos, k) && (typeof cos[k] === 'string' || typeof cos[k] === 'number' || typeof cos[k] === 'boolean')) {
        cleanCos[k] = typeof cos[k] === 'string' ? cos[k].slice(0, 48) : cos[k];
      }
    }
    if (Object.keys(cleanCos).length > 0) out.cosmetics = cleanCos;
  }
  return out;
}

function sanitizePlayerId(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return clean.length >= 3 ? clean : '';
}

function generatePlayerId() {
  return `p_${bytesToHex(randomBytes(6))}`;
}

function generateRoomToken() {
  return `rt_${bytesToHex(randomBytes(32))}`;
}

function clampCoord(val, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(-30000000, Math.min(30000000, n));
}

function clampVel(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-100, Math.min(100, n));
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
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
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

async function areMutualFriends(db, userA, userB) {
  if (!userA || !userB || userA === userB) return false;
  try {
    const r1 = await db.prepare(
      'SELECT status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
    ).bind(userA, userB).first();
    if (!r1 || (r1.status && r1.status !== 'accepted')) return false;
    const r2 = await db.prepare(
      'SELECT status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
    ).bind(userB, userA).first();
    return Boolean(r2 && (!r2.status || r2.status === 'accepted'));
  } catch (_) {
    return false;
  }
}

async function hasRoomInvite(db, userId, code, now) {
  if (!userId || !code) return false;
  try {
    const res = await db.prepare(
      'SELECT id, join_target, room_code, status, expires_at FROM ov_world_invites WHERE to_user_id = ?'
    ).bind(userId).all();
    const rows = Array.isArray(res && res.results) ? res.results : (Array.isArray(res) ? res : []);
    for (const inv of rows) {
      if (!inv) continue;
      const target = normalizeCode(inv.join_target || inv.room_code || '');
      if (target !== code) continue;
      if (inv.status === 'declined' || inv.status === 'expired') continue;
      if (inv.expires_at && Number(inv.expires_at) < now) continue;
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_rooms (
      code VARCHAR(8) NOT NULL,
      owner_user_id VARCHAR(64) NOT NULL DEFAULT '',
      host_id VARCHAR(64) NOT NULL DEFAULT '',
      host_name VARCHAR(64) NOT NULL DEFAULT 'Host',
      host_user_id VARCHAR(64) NOT NULL DEFAULT '',
      host_token_hash VARCHAR(128) NOT NULL DEFAULT '',
      visibility VARCHAR(16) NOT NULL DEFAULT 'public',
      is_public TINYINT NOT NULL DEFAULT 1,
      seed_int INT NOT NULL DEFAULT 1337,
      seed VARCHAR(64) NOT NULL DEFAULT '1337',
      world_mode VARCHAR(32) NOT NULL DEFAULT 'default',
      game_mode VARCHAR(32) NOT NULL DEFAULT 'survival',
      dimension VARCHAR(32) NOT NULL DEFAULT 'overworld',
      world_name VARCHAR(96) NOT NULL DEFAULT 'OpenVoxel World',
      world_options_json LONGTEXT NOT NULL,
      spawn_x DOUBLE NOT NULL DEFAULT 0,
      spawn_y DOUBLE NOT NULL DEFAULT 72,
      spawn_z DOUBLE NOT NULL DEFAULT 0,
      world_fingerprint VARCHAR(64) NOT NULL DEFAULT '',
      world_time DOUBLE NOT NULL DEFAULT 0.14,
      day_count INT NOT NULL DEFAULT 1,
      weather VARCHAR(16) NOT NULL DEFAULT 'clear',
      pvp_enabled TINYINT NOT NULL DEFAULT 1,
      seq BIGINT NOT NULL DEFAULT 0,
      status VARCHAR(16) NOT NULL DEFAULT 'open',
      player_count INT NOT NULL DEFAULT 1,
      max_players INT NOT NULL DEFAULT 8,
      players_json LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (code),
      INDEX idx_ov_rooms_updated (updated_at),
      INDEX idx_ov_rooms_public (is_public, updated_at),
      INDEX idx_ov_rooms_visibility (visibility, updated_at),
      INDEX idx_ov_rooms_owner (owner_user_id, status, updated_at)
    )`
  ).run();

  const migrations = [
    "ALTER TABLE ov_rooms ADD COLUMN owner_user_id VARCHAR(64) NOT NULL DEFAULT ''",
    "ALTER TABLE ov_rooms ADD COLUMN host_user_id VARCHAR(64) NOT NULL DEFAULT ''",
    "ALTER TABLE ov_rooms ADD COLUMN host_token_hash VARCHAR(128) NOT NULL DEFAULT ''",
    "ALTER TABLE ov_rooms ADD COLUMN visibility VARCHAR(16) NOT NULL DEFAULT 'public'",
    'ALTER TABLE ov_rooms ADD COLUMN seed_int INT NOT NULL DEFAULT 1337',
    'ALTER TABLE ov_rooms ADD COLUMN world_options_json LONGTEXT',
    'ALTER TABLE ov_rooms ADD COLUMN spawn_x DOUBLE NOT NULL DEFAULT 0',
    'ALTER TABLE ov_rooms ADD COLUMN spawn_y DOUBLE NOT NULL DEFAULT 72',
    'ALTER TABLE ov_rooms ADD COLUMN spawn_z DOUBLE NOT NULL DEFAULT 0',
    "ALTER TABLE ov_rooms ADD COLUMN world_fingerprint VARCHAR(64) NOT NULL DEFAULT ''",
    'ALTER TABLE ov_rooms ADD COLUMN world_time DOUBLE NOT NULL DEFAULT 0.14',
    'ALTER TABLE ov_rooms ADD COLUMN day_count INT NOT NULL DEFAULT 1',
    "ALTER TABLE ov_rooms ADD COLUMN weather VARCHAR(16) NOT NULL DEFAULT 'clear'",
    'ALTER TABLE ov_rooms ADD COLUMN pvp_enabled TINYINT NOT NULL DEFAULT 1',
    'ALTER TABLE ov_rooms ADD COLUMN seq BIGINT NOT NULL DEFAULT 0',
    "ALTER TABLE ov_rooms ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'open'"
  ];
  for (const sql of migrations) {
    try { await db.prepare(sql).run(); } catch (_) {}
  }

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_room_players (
      room_code VARCHAR(8) NOT NULL,
      player_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL DEFAULT '',
      token_hash VARCHAR(128) NOT NULL DEFAULT '',
      name VARCHAR(64) NOT NULL,
      dimension VARCHAR(32) NOT NULL DEFAULT 'overworld',
      x DOUBLE NOT NULL DEFAULT 0,
      y DOUBLE NOT NULL DEFAULT 72,
      z DOUBLE NOT NULL DEFAULT 0,
      yaw DOUBLE NOT NULL DEFAULT 0,
      pitch DOUBLE NOT NULL DEFAULT 0,
      vx DOUBLE NOT NULL DEFAULT 0,
      vy DOUBLE NOT NULL DEFAULT 0,
      vz DOUBLE NOT NULL DEFAULT 0,
      anim VARCHAR(32) NOT NULL DEFAULT 'idle',
      held_item VARCHAR(64) NOT NULL DEFAULT '',
      swinging TINYINT NOT NULL DEFAULT 0,
      sneaking TINYINT NOT NULL DEFAULT 0,
      skin_json LONGTEXT NOT NULL,
      joined_at BIGINT NOT NULL,
      last_seen BIGINT NOT NULL,
      PRIMARY KEY (room_code, player_id),
      INDEX idx_ov_room_players_room_seen (room_code, last_seen),
      INDEX idx_ov_room_players_user (room_code, user_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_room_blocks (
      room_code VARCHAR(8) NOT NULL,
      dim VARCHAR(16) NOT NULL DEFAULT 'overworld',
      x INT NOT NULL,
      y INT NOT NULL,
      z INT NOT NULL,
      block_id INT NOT NULL,
      meta INT NOT NULL DEFAULT 0,
      seq BIGINT NOT NULL,
      updated_by VARCHAR(64) NOT NULL DEFAULT '',
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (room_code, dim, x, y, z),
      INDEX idx_ov_room_blocks_seq (room_code, seq)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_room_events (
      id BIGINT NOT NULL AUTO_INCREMENT,
      room_code VARCHAR(8) NOT NULL,
      seq BIGINT NOT NULL,
      type VARCHAR(32) NOT NULL,
      sender_id VARCHAR(64) NOT NULL DEFAULT '',
      sender_name VARCHAR(64) NOT NULL DEFAULT '',
      target_id VARCHAR(64) NOT NULL DEFAULT '',
      payload_json LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_room_events_room_seq (room_code, seq)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_room_block_entities (
      room_code VARCHAR(8) NOT NULL,
      dim VARCHAR(16) NOT NULL DEFAULT 'overworld',
      x INT NOT NULL,
      y INT NOT NULL,
      z INT NOT NULL,
      entity_type VARCHAR(32) NOT NULL DEFAULT '',
      rev BIGINT NOT NULL DEFAULT 1,
      peer_id VARCHAR(64) NOT NULL DEFAULT '',
      data_json LONGTEXT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (room_code, dim, x, y, z),
      INDEX idx_ov_room_be_room (room_code, updated_at)
    )`
  ).run();

  initializedDbs.add(db);
}

function parseSkinJson(raw) {
  if (typeof raw === 'string' && raw) {
    try {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') return p;
    } catch (_) {}
  }
  return { skin: 'steve' };
}

function parseWorldOptionsJson(raw, worldMode) {
  if (typeof raw === 'string' && raw) {
    try {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object' && !Array.isArray(p)) return p;
    } catch (_) {}
  }
  return { worldType: worldMode || 'default' };
}

function formatPlayerRow(p, hostId) {
  const skinObj = parseSkinJson(p.skin_json);
  return {
    playerId: p.player_id,
    peerId: p.player_id,
    userId: p.user_id || '',
    name: p.name,
    role: p.player_id === hostId ? 'host' : 'guest',
    dimension: p.dimension || 'overworld',
    skin: skinObj.skin || 'steve',
    cosmetics: skinObj.cosmetics || null,
    x: Number(p.x) || 0,
    y: Number(p.y) || 72,
    z: Number(p.z) || 0,
    yaw: Number(p.yaw) || 0,
    pitch: Number(p.pitch) || 0,
    vx: Number(p.vx) || 0,
    vy: Number(p.vy) || 0,
    vz: Number(p.vz) || 0,
    anim: p.anim || 'idle',
    heldItem: p.held_item || '',
    swinging: Boolean(Number(p.swinging)),
    sneaking: Boolean(Number(p.sneaking)),
    joinedAt: Number(p.joined_at) || 0,
    lastSeen: Number(p.last_seen) || 0
  };
}

function formatRoomObject(row, activePlayers, isOwner) {
  const seedInt = row.seed_int !== undefined && row.seed_int !== null
    ? (Number(row.seed_int) | 0)
    : normalizeSeedInt(row.seed);
  const worldMode = normalizeWorldMode(row.world_mode, 'default');
  const gameMode = normalizeGameMode(row.game_mode || row.world_mode);
  const visibility = normalizeVisibility(row.visibility, Number(row.is_public) === 1);
  const maxPlayers = normalizeMaxPlayers(row.max_players);
  const worldOptions = parseWorldOptionsJson(row.world_options_json, worldMode);
  const status = row.status === 'closed' ? 'closed' : 'open';
  const ownerUserId = row.owner_user_id || row.host_user_id || '';
  const pvpEnabled = row.pvp_enabled === undefined || row.pvp_enabled === null
    ? (worldOptions.pvp !== undefined ? Boolean(worldOptions.pvp) : true)
    : Boolean(Number(row.pvp_enabled));
  worldOptions.pvp = pvpEnabled;

  return {
    code: row.code,
    ownerUserId,
    hostId: row.host_id || '',
    hostName: row.host_name || 'Host',
    seedInt,
    seed: String(seedInt),
    worldMode,
    gameMode,
    dimension: normalizeDimension(row.dimension),
    worldName: row.world_name || 'OpenVoxel World',
    name: row.world_name || 'OpenVoxel World',
    worldOptions,
    spawn: {
      x: Number.isFinite(Number(row.spawn_x)) ? Number(row.spawn_x) : 0,
      y: Number.isFinite(Number(row.spawn_y)) ? Number(row.spawn_y) : 72,
      z: Number.isFinite(Number(row.spawn_z)) ? Number(row.spawn_z) : 0
    },
    worldFingerprint: row.world_fingerprint || '',
    worldTime: Number.isFinite(Number(row.world_time)) ? Number(row.world_time) : 0.14,
    dayTime: Number.isFinite(Number(row.world_time)) ? Number(row.world_time) : 0.14,
    dayCount: Number.isFinite(Number(row.day_count)) ? Number(row.day_count) : 1,
    weather: row.weather || 'clear',
    pvpEnabled,
    seq: Number(row.seq) || 0,
    status,
    visibility,
    isPublic: visibility === 'public',
    isOwner: Boolean(isOwner),
    playerCount: activePlayers.length,
    maxPlayers,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0
  };
}

function formatEventRow(ev) {
  let payload = {};
  if (typeof ev.payload_json === 'string' && ev.payload_json) {
    try { payload = JSON.parse(ev.payload_json); } catch (_) { payload = {}; }
  }
  return {
    id: Number(ev.id) || 0,
    seq: Number(ev.seq) || 0,
    type: ev.type,
    senderId: ev.sender_id || '',
    senderName: ev.sender_name || '',
    targetId: ev.target_id || '',
    payload,
    createdAt: Number(ev.created_at) || 0
  };
}

async function fetchRoom(db, code) {
  return await db.prepare(
    `SELECT code, owner_user_id, host_id, host_name, host_user_id, host_token_hash,
            visibility, is_public, seed_int, seed, world_mode, game_mode, dimension,
            world_name, world_options_json, spawn_x, spawn_y, spawn_z, world_fingerprint,
            world_time, day_count, weather, pvp_enabled, seq, status, player_count, max_players,
            players_json, created_at, updated_at
     FROM ov_rooms WHERE code = ?`
  ).bind(code).first();
}

async function fetchActivePlayersRaw(db, code, now) {
  const cutoff = now - PLAYER_STALE_MS;
  try {
    await db.prepare(
      'DELETE FROM ov_room_players WHERE room_code = ? AND last_seen < ?'
    ).bind(code, cutoff).run();
  } catch (_) {}
  const res = await db.prepare(
    `SELECT room_code, player_id, user_id, token_hash, name, dimension,
            x, y, z, yaw, pitch, vx, vy, vz, anim, held_item, swinging, sneaking,
            skin_json, joined_at, last_seen
     FROM ov_room_players WHERE room_code = ? ORDER BY joined_at ASC`
  ).bind(code).all();
  return Array.isArray(res && res.results) ? res.results : (Array.isArray(res) ? res : []);
}

async function appendEvent(db, code, seq, type, senderId, senderName, payload, now, targetId = '') {
  await db.prepare(
    `INSERT INTO ov_room_events (room_code, seq, type, sender_id, sender_name, target_id, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    code,
    seq,
    type,
    senderId || '',
    senderName || '',
    targetId || '',
    JSON.stringify(payload || {}),
    now
  ).run();
}

async function pruneOldEvents(db, code, currentSeq) {
  // Keep latest MAX_EVENTS_KEPT_PER_ROOM events per room via sequence window
  const cutoffSeq = Math.max(0, currentSeq - MAX_EVENTS_KEPT_PER_ROOM * 3);
  if (cutoffSeq > 0) {
    try {
      await db.prepare(
        'DELETE FROM ov_room_events WHERE room_code = ? AND seq < ?'
      ).bind(code, cutoffSeq).run();
    } catch (_) {}
  }
}

async function ensureHostConsistency(db, row, pRows, seqRef, now) {
  let hostId = row.host_id || '';
  let hostName = row.host_name || 'Host';
  let hostUserId = row.host_user_id || '';
  let migrated = false;

  if (pRows.length > 0) {
    const stillActive = pRows.some((p) => p.player_id === hostId);
    if (!stillActive) {
      hostId = pRows[0].player_id;
      hostName = pRows[0].name || 'Host';
      hostUserId = pRows[0].user_id || '';
      migrated = true;
      seqRef.val += 1;
      await appendEvent(db, row.code, seqRef.val, 'host_migrated', hostId, hostName, {
        newHostId: hostId,
        newHostName: hostName
      }, now);
    }
  } else if (hostId) {
    hostId = '';
    migrated = true;
  }

  row.host_id = hostId;
  row.host_name = hostName;
  row.host_user_id = hostUserId;
  return migrated;
}

async function checkIsOwner(row, me, providedToken) {
  const ownerUid = row.owner_user_id || row.host_user_id || '';
  if (me && ownerUid && String(me.id) === String(ownerUid)) {
    return true;
  }
  if (providedToken && row.host_token_hash) {
    const h = await sha256Hex(providedToken);
    if (constantTimeEqual(h, row.host_token_hash)) return true;
  }
  return false;
}

async function checkRoomAccess(db, row, me, isOwner, activePlayersRaw, now) {
  if (isOwner) return { allowed: true };
  const visibility = normalizeVisibility(row.visibility, Number(row.is_public) === 1);
  if (visibility === 'public' || visibility === 'private') {
    // Public: anyone; Private: anyone who knows the exact room code
    return { allowed: true };
  }
  // Friends-only room
  if (!me) {
    return { allowed: false, status: 403, error: 'Sign in required to join a Friends-Only room.' };
  }
  if (activePlayersRaw.some((p) => p.user_id && String(p.user_id) === String(me.id))) {
    return { allowed: true };
  }
  const ownerUid = row.owner_user_id || row.host_user_id || '';
  if (ownerUid && await areMutualFriends(db, me.id, ownerUid)) {
    return { allowed: true };
  }
  if (await hasRoomInvite(db, me.id, row.code, now)) {
    return { allowed: true };
  }
  return { allowed: false, status: 403, error: 'This room is Friends Only. Become friends with the host or receive an invite to join.' };
}

async function handleCloseRoom(request, db, row, me, providedToken, body, now) {
  const pRows = await fetchActivePlayersRaw(db, row.code, now);
  const isOwner = await checkIsOwner(row, me, providedToken);

  // Also allow current active host with valid token if room is unauthenticated (no owner_user_id)
  let canClose = isOwner;
  if (!canClose && !row.owner_user_id && providedToken && row.host_id) {
    const hostRow = pRows.find((p) => p.player_id === row.host_id);
    if (hostRow && hostRow.token_hash) {
      const h = await sha256Hex(providedToken);
      if (constantTimeEqual(h, hostRow.token_hash)) canClose = true;
    }
  }

  if (!canClose) {
    return jsonResponse(request, { ok: false, error: 'Only the room owner can close this room.' }, 403);
  }

  const nextSeq = (Number(row.seq) || 0) + 1;
  await appendEvent(db, row.code, nextSeq, 'room_closed', (body && (body.playerId || body.peerId)) || row.host_id || '', (me && me.username) || row.host_name || 'Host', {
    reason: 'owner_closed'
  }, now);

  await db.prepare(
    "UPDATE ov_rooms SET status = 'closed', seq = ?, player_count = 0, players_json = '[]', updated_at = ? WHERE code = ?"
  ).bind(nextSeq, now, row.code).run();

  await db.prepare('DELETE FROM ov_room_players WHERE room_code = ?').bind(row.code).run();

  try {
    await db.prepare("UPDATE ov_users SET current_room = '' WHERE current_room = ?").bind(row.code).run();
  } catch (_) {}

  return jsonResponse(request, {
    ok: true,
    version: 2,
    closed: true,
    code: row.code,
    seq: nextSeq,
    serverTime: now
  });
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }
  const code = extractRoomCode(request, context);
  if (!code || code.length < 3) {
    return jsonResponse(request, { ok: false, error: 'Invalid room code' }, 400);
  }

  try {
    const now = Date.now();
    await ensureSchema(db);
    const row = await fetchRoom(db, code);
    if (!row || Number(row.updated_at) < now - ROOM_TTL_MS) {
      return jsonResponse(request, { ok: false, error: 'Room not found or expired' }, 404);
    }

    const url = new URL(request.url);
    const providedToken = extractRoomToken(request, null, url);
    const me = await resolveAuthenticatedUser(request, db, now);
    const pRows = await fetchActivePlayersRaw(db, code, now);
    const seqRef = { val: Number(row.seq) || 0 };
    const migrated = await ensureHostConsistency(db, row, pRows, seqRef, now);
    if (migrated) {
      row.seq = seqRef.val;
      await db.prepare(
        'UPDATE ov_rooms SET host_id = ?, host_name = ?, host_user_id = ?, seq = ?, player_count = ? WHERE code = ?'
      ).bind(row.host_id, row.host_name, row.host_user_id, row.seq, pRows.length, code).run();
    }

    const isOwner = await checkIsOwner(row, me, providedToken);
    const access = await checkRoomAccess(db, row, me, isOwner, pRows, now);
    if (!access.allowed) {
      return jsonResponse(request, { ok: false, error: access.error }, access.status || 403);
    }

    const players = pRows.map((p) => formatPlayerRow(p, row.host_id));
    const room = formatRoomObject(row, players, isOwner);
    const canJoin = room.status === 'open' && (isOwner || players.length < room.maxPlayers);

    return jsonResponse(request, {
      ok: true,
      version: 2,
      code: room.code,
      hostId: room.hostId,
      hostName: room.hostName,
      seedInt: room.seedInt,
      seed: room.seed,
      worldMode: room.worldMode,
      gameMode: room.gameMode,
      dimension: room.dimension,
      worldName: room.worldName,
      visibility: room.visibility,
      isPublic: room.isPublic,
      worldFingerprint: room.worldFingerprint,
      spawn: room.spawn,
      worldTime: room.worldTime,
      dayCount: room.dayCount,
      weather: room.weather,
      pvpEnabled: room.pvpEnabled,
      seq: room.seq,
      status: room.status,
      playerCount: room.playerCount,
      maxPlayers: room.maxPlayers,
      isOwner,
      canJoin,
      room,
      players,
      serverTime: now
    });
  } catch (err) {
    console.error('[api/rooms/:code GET]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function POST(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  const db = getDb(context);
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }
  const code = extractRoomCode(request, context);
  if (!code || code.length < 3) {
    return jsonResponse(request, { ok: false, error: 'Invalid room code' }, 400);
  }

  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body = {};
  try {
    const rawText = await request.text();
    if (rawText && rawText.length > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    body = rawText ? JSON.parse(rawText) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
    }
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  try {
    const now = Date.now();
    await ensureSchema(db);
    const row = await fetchRoom(db, code);
    if (!row || Number(row.updated_at) < now - ROOM_TTL_MS) {
      return jsonResponse(request, { ok: false, error: 'Room not found or expired' }, 404);
    }

    const url = new URL(request.url);
    const action = String(body.action || 'sync').trim().toLowerCase();
    const providedToken = extractRoomToken(request, body, url);
    const me = await resolveAuthenticatedUser(request, db, now);
    const isOwner = await checkIsOwner(row, me, providedToken);

    // -------------------------------------------------------------------------
    // ACTION: CLOSE
    // -------------------------------------------------------------------------
    if (action === 'close') {
      return await handleCloseRoom(request, db, row, me, providedToken, body, now);
    }

    // -------------------------------------------------------------------------
    // ACTION: UPDATE_SETTINGS (Host / Owner room settings such as PvP toggle)
    // -------------------------------------------------------------------------
    if (action === 'update_settings') {
      if (row.status === 'closed') {
        return jsonResponse(request, { ok: false, code: 'ROOM_CLOSED', error: 'This room was closed by the host.' }, 410);
      }
      const pRows = await fetchActivePlayersRaw(db, code, now);
      let canEdit = isOwner;
      const callerId = sanitizePlayerId(body.playerId || body.peerId);
      if (!canEdit && providedToken && row.host_id) {
        const hostRow = pRows.find((p) => p.player_id === row.host_id && (!callerId || p.player_id === callerId));
        if (hostRow && hostRow.token_hash) {
          const h = await sha256Hex(providedToken);
          if (constantTimeEqual(h, hostRow.token_hash)) canEdit = true;
        }
      }
      if (!canEdit) {
        return jsonResponse(request, { ok: false, error: 'Only the host or room owner can update room settings.' }, 403);
      }

      const worldOpts = parseWorldOptionsJson(row.world_options_json, row.world_mode);
      const nextPvp = body.pvpEnabled !== undefined
        ? Boolean(body.pvpEnabled)
        : (body.pvp !== undefined
          ? Boolean(body.pvp)
          : (row.pvp_enabled === undefined || row.pvp_enabled === null ? true : Boolean(Number(row.pvp_enabled))));
      const nextPvpInt = nextPvp ? 1 : 0;
      worldOpts.pvp = nextPvp;

      const nextSeq = (Number(row.seq) || 0) + 1;
      const senderId = callerId || row.host_id || '';
      const senderName = (me && me.username) || row.host_name || 'Host';
      await appendEvent(db, code, nextSeq, 'settings_updated', senderId, senderName, {
        pvpEnabled: nextPvp
      }, now);
      await pruneOldEvents(db, code, nextSeq);

      row.pvp_enabled = nextPvpInt;
      row.world_options_json = JSON.stringify(worldOpts);
      row.seq = nextSeq;
      row.updated_at = now;

      await db.prepare(
        'UPDATE ov_rooms SET pvp_enabled = ?, world_options_json = ?, seq = ?, updated_at = ? WHERE code = ?'
      ).bind(nextPvpInt, row.world_options_json, nextSeq, now, code).run();

      const players = pRows.map((p) => formatPlayerRow(p, row.host_id));
      const room = formatRoomObject(row, players, isOwner);
      return jsonResponse(request, {
        ok: true,
        version: 2,
        code,
        seq: nextSeq,
        pvpEnabled: nextPvp,
        room,
        players,
        serverTime: now
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: JOIN
    // -------------------------------------------------------------------------
    if (action === 'join') {
      if (row.status === 'closed') {
        return jsonResponse(request, {
          ok: false,
          code: 'ROOM_CLOSED',
          error: 'This room was closed by the host.'
        }, 410);
      }

      let pRows = await fetchActivePlayersRaw(db, code, now);
      const access = await checkRoomAccess(db, row, me, isOwner, pRows, now);
      if (!access.allowed) {
        return jsonResponse(request, { ok: false, error: access.error }, access.status || 403);
      }

      const requestedPlayerId = sanitizePlayerId(body.playerId || body.peerId);
      const playerId = requestedPlayerId || generatePlayerId();
      const playerName = cleanString(body.name || body.playerName || (me && me.username), 'Player', 32);
      const skinPayload = sanitizeSkinPayload(body.skin, body.cosmetics);
      const dimension = normalizeDimension(body.dimension || row.dimension);
      const userId = me ? String(me.id) : '';

      // Automatically clear any stale or duplicate player rows for this user_id or player_id!
      if (userId) {
        await db.prepare(
          'DELETE FROM ov_room_players WHERE room_code = ? AND user_id = ?'
        ).bind(code, userId).run();
        pRows = pRows.filter((p) => String(p.user_id || '') !== userId);
      }
      await db.prepare(
        'DELETE FROM ov_room_players WHERE room_code = ? AND player_id = ?'
      ).bind(code, playerId).run();
      pRows = pRows.filter((p) => p.player_id !== playerId);

      const maxPlayers = normalizeMaxPlayers(row.max_players);
      if (!isOwner && pRows.length >= maxPlayers) {
        return jsonResponse(request, { ok: false, error: 'Room is full' }, 409);
      }

      const roomToken = generateRoomToken();
      const tokenHash = await sha256Hex(roomToken);
      const spawnX = Number.isFinite(Number(row.spawn_x)) ? Number(row.spawn_x) : 0;
      const spawnY = Number.isFinite(Number(row.spawn_y)) ? Number(row.spawn_y) : 72;
      const spawnZ = Number.isFinite(Number(row.spawn_z)) ? Number(row.spawn_z) : 0;

      await db.prepare(
        `INSERT INTO ov_room_players (
          room_code, player_id, user_id, token_hash, name, dimension,
          x, y, z, yaw, pitch, vx, vy, vz, anim, held_item, swinging, sneaking,
          skin_json, joined_at, last_seen
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          user_id = VALUES(user_id), token_hash = VALUES(token_hash), name = VALUES(name),
          dimension = VALUES(dimension), x = VALUES(x), y = VALUES(y), z = VALUES(z),
          skin_json = VALUES(skin_json), joined_at = VALUES(joined_at), last_seen = VALUES(last_seen)`
      ).bind(
        code, playerId, userId, tokenHash, playerName, dimension,
        spawnX, spawnY, spawnZ, 0, 0, 0, 0, 0,
        'idle', '', 0, 0, JSON.stringify(skinPayload), now, now
      ).run();

      // Re-read active players
      const freshPlayersRaw = await fetchActivePlayersRaw(db, code, now);
      let nextSeq = (Number(row.seq) || 0) + 1;

      // Host promotion / owner reclamation:
      // - If owner rejoins, owner reclaims display/time-tick host cleanly
      // - If no current active host exists (room was empty or old host timed out), promote joiner
      const activeHostExists = freshPlayersRaw.some((p) => p.player_id === row.host_id);
      if (isOwner || !activeHostExists) {
        row.host_id = playerId;
        row.host_name = playerName;
        if (userId) row.host_user_id = userId;
      }

      await appendEvent(db, code, nextSeq, 'join', playerId, playerName, {
        playerId,
        name: playerName,
        skin: skinPayload.skin,
        isOwner,
        isHost: row.host_id === playerId
      }, now);
      await pruneOldEvents(db, code, nextSeq);

      const players = freshPlayersRaw.map((p) => formatPlayerRow(p, row.host_id));
      row.seq = nextSeq;
      row.player_count = players.length;
      row.updated_at = now;

      await db.prepare(
        'UPDATE ov_rooms SET host_id = ?, host_name = ?, host_user_id = ?, seq = ?, player_count = ?, players_json = ?, updated_at = ? WHERE code = ?'
      ).bind(
        row.host_id,
        row.host_name,
        row.host_user_id || '',
        nextSeq,
        players.length,
        JSON.stringify(players.map((p) => ({ peerId: p.playerId, name: p.name, skin: p.skin, role: p.role, dimension: p.dimension, joinedAt: p.joinedAt }))),
        now,
        code
      ).run();

      if (me) {
        try {
          await db.prepare('UPDATE ov_users SET current_room = ? WHERE id = ?').bind(code, me.id).run();
        } catch (_) {}
      }

      // Fetch authoritative block ledger (first page up to 5000 blocks)
      const bRes = await db.prepare(
        `SELECT dim, x, y, z, block_id, meta, seq FROM ov_room_blocks WHERE room_code = ? ORDER BY seq ASC LIMIT ${BLOCKS_PAGE_LIMIT + 1}`
      ).bind(code).all();
      const bRows = Array.isArray(bRes && bRes.results) ? bRes.results : (Array.isArray(bRes) ? bRes : []);
      const hasMoreBlocks = bRows.length > BLOCKS_PAGE_LIMIT;
      const sliceBlocks = hasMoreBlocks ? bRows.slice(0, BLOCKS_PAGE_LIMIT) : bRows;
      const blocks = sliceBlocks.map((b) => ({
        dim: b.dim || 'overworld',
        x: Number(b.x),
        y: Number(b.y),
        z: Number(b.z),
        id: Number(b.block_id),
        meta: Number(b.meta) || 0,
        seq: Number(b.seq) || 0
      }));
      const nextBlockSeq = hasMoreBlocks && blocks.length > 0 ? blocks[blocks.length - 1].seq : 0;

      // Fetch recent events (latest 50, excluding stale WebRTC signaling)
      const eRes = await db.prepare(
        'SELECT id, seq, type, sender_id, sender_name, target_id, payload_json, created_at FROM ov_room_events WHERE room_code = ? ORDER BY seq DESC LIMIT 50'
      ).bind(code).all();
      const eRows = (Array.isArray(eRes && eRes.results) ? eRes.results : (Array.isArray(eRes) ? eRes : [])).reverse();
      const events = eRows
        .filter((ev) => !String(ev.type || '').startsWith('rtc_'))
        .filter((ev) => !ev.target_id || ev.target_id === playerId || ev.sender_id === playerId)
        .map(formatEventRow);

      // Fetch persisted block entities (chests, furnaces, signs, brewing stands, jukeboxes, etc.)
      const beRes = await db.prepare(
        'SELECT dim, x, y, z, entity_type, rev, peer_id, data_json FROM ov_room_block_entities WHERE room_code = ? LIMIT 1000'
      ).bind(code).all();
      const beRows = Array.isArray(beRes && beRes.results) ? beRes.results : (Array.isArray(beRes) ? beRes : []);
      const blockEntities = [];
      for (const r of beRows) {
        let parsedData = null;
        try { parsedData = JSON.parse(r.data_json); } catch (_) { continue; }
        blockEntities.push({
          dim: r.dim || 'overworld',
          x: Number(r.x),
          y: Number(r.y),
          z: Number(r.z),
          type: r.entity_type || (parsedData && parsedData.type) || '',
          rev: Number(r.rev) || 1,
          peerId: r.peer_id || '',
          data: parsedData
        });
      }

      const room = formatRoomObject(row, players, isOwner);
      const isHost = row.host_id === playerId;

      return jsonResponse(request, {
        ok: true,
        version: 2,
        code,
        playerId,
        peerId: playerId,
        roomToken,
        peerToken: roomToken,
        isHost,
        isOwner,
        seq: nextSeq,
        visibility: room.visibility,
        seedInt: room.seedInt,
        seed: room.seed,
        worldMode: room.worldMode,
        gameMode: room.gameMode,
        worldName: room.worldName,
        dimension: room.dimension,
        pvpEnabled: room.pvpEnabled,
        room,
        players,
        blocks,
        blockEntities,
        hasMoreBlocks,
        nextBlockSeq,
        events,
        serverTime: now
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: BLOCKS_PAGE (Pagination for worlds with >5,000 modified blocks)
    // -------------------------------------------------------------------------
    if (action === 'blocks_page') {
      const afterSeq = Math.max(0, Math.floor(Number(body.afterSeq) || 0));
      const bRes = await db.prepare(
        `SELECT dim, x, y, z, block_id, meta, seq FROM ov_room_blocks WHERE room_code = ? AND seq > ? ORDER BY seq ASC LIMIT ${BLOCKS_PAGE_LIMIT + 1}`
      ).bind(code, afterSeq).all();
      const bRows = Array.isArray(bRes && bRes.results) ? bRes.results : (Array.isArray(bRes) ? bRes : []);
      const hasMoreBlocks = bRows.length > BLOCKS_PAGE_LIMIT;
      const sliceBlocks = hasMoreBlocks ? bRows.slice(0, BLOCKS_PAGE_LIMIT) : bRows;
      const blocks = sliceBlocks.map((b) => ({
        dim: b.dim || 'overworld',
        x: Number(b.x),
        y: Number(b.y),
        z: Number(b.z),
        id: Number(b.block_id),
        meta: Number(b.meta) || 0,
        seq: Number(b.seq) || 0
      }));
      const nextBlockSeq = hasMoreBlocks && blocks.length > 0 ? blocks[blocks.length - 1].seq : 0;
      return jsonResponse(request, {
        ok: true,
        version: 2,
        code,
        blocks,
        hasMoreBlocks,
        nextBlockSeq,
        serverTime: now
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: LEAVE (Never closes room; migrates host cleanly if needed)
    // -------------------------------------------------------------------------
    if (action === 'leave') {
      const playerId = sanitizePlayerId(body.playerId || body.peerId);
      const pRowsBefore = await fetchActivePlayersRaw(db, code, now);
      const callerRow = pRowsBefore.find((p) => p.player_id === playerId)
        || (me ? pRowsBefore.find((p) => p.user_id && String(p.user_id) === String(me.id)) : null);

      if (callerRow && callerRow.token_hash) {
        let leaveAuthed = false;
        if (providedToken) {
          const h = await sha256Hex(providedToken);
          if (constantTimeEqual(h, callerRow.token_hash)) leaveAuthed = true;
        }
        if (!leaveAuthed && me && callerRow.user_id && String(callerRow.user_id) === String(me.id)) {
          leaveAuthed = true;
        }
        if (!leaveAuthed) {
          return jsonResponse(request, { ok: false, error: 'Invalid or missing room token' }, 403);
        }
      }

      const targetId = callerRow ? callerRow.player_id : playerId;
      const targetName = callerRow ? callerRow.name : cleanString(body.name, 'Player', 32);

      if (targetId) {
        await db.prepare(
          'DELETE FROM ov_room_players WHERE room_code = ? AND player_id = ?'
        ).bind(code, targetId).run();
      }
      if (me) {
        try {
          await db.prepare("UPDATE ov_users SET current_room = '' WHERE id = ? AND current_room = ?").bind(me.id, code).run();
        } catch (_) {}
      }

      const remainingRaw = await fetchActivePlayersRaw(db, code, now);
      const seqRef = { val: (Number(row.seq) || 0) + 1 };

      if (targetId) {
        await appendEvent(db, code, seqRef.val, 'leave', targetId, targetName, {
          playerId: targetId,
          name: targetName
        }, now);
      }

      // Immediately migrate host_id to earliest-joined remaining player while keeping owner_user_id intact!
      await ensureHostConsistency(db, row, remainingRaw, seqRef, now);
      await pruneOldEvents(db, code, seqRef.val);

      const remainingPlayers = remainingRaw.map((p) => formatPlayerRow(p, row.host_id));
      await db.prepare(
        'UPDATE ov_rooms SET host_id = ?, host_name = ?, host_user_id = ?, seq = ?, player_count = ?, players_json = ?, updated_at = ? WHERE code = ?'
      ).bind(
        row.host_id,
        row.host_name,
        row.host_user_id || '',
        seqRef.val,
        remainingPlayers.length,
        JSON.stringify(remainingPlayers.map((p) => ({ peerId: p.playerId, name: p.name, skin: p.skin, role: p.role, dimension: p.dimension, joinedAt: p.joinedAt }))),
        now,
        code
      ).run();

      return jsonResponse(request, {
        ok: true,
        version: 2,
        left: true,
        closed: false,
        code,
        playerCount: remainingPlayers.length,
        newHostId: row.host_id,
        newHostName: row.host_name,
        seq: seqRef.val,
        serverTime: now
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: SYNC (Unified 1-RTT Realtime Sync Tick)
    // -------------------------------------------------------------------------
    if (action === 'sync') {
      const playerId = sanitizePlayerId(body.playerId || body.peerId);
      if (!playerId) {
        return jsonResponse(request, { ok: false, error: 'Missing playerId' }, 400);
      }

      // Room closed notification path — let polling clients exit gracefully!
      if (row.status === 'closed') {
        const closedRoom = formatRoomObject(row, [], isOwner);
        return jsonResponse(request, {
          ok: true,
          version: 2,
          closed: true,
          status: 'closed',
          seq: Number(row.seq) || 0,
          room: closedRoom,
          players: [],
          blockEdits: [],
          events: [{
            seq: Number(row.seq) || 0,
            type: 'room_closed',
            senderId: '',
            senderName: row.host_name || 'Host',
            payload: { reason: 'owner_closed' },
            createdAt: Number(row.updated_at) || now
          }],
          isHost: false,
          isOwner,
          serverTime: now
        });
      }

      const pRowsInitial = await fetchActivePlayersRaw(db, code, now);
      let callerRow = pRowsInitial.find((p) => p.player_id === playerId);

      // Verify caller identity via roomToken or authenticated user_id
      if (callerRow) {
        let authed = false;
        if (providedToken && callerRow.token_hash) {
          const h = await sha256Hex(providedToken);
          if (constantTimeEqual(h, callerRow.token_hash)) authed = true;
        }
        if (!authed && me && callerRow.user_id && String(callerRow.user_id) === String(me.id)) {
          authed = true;
        }
        if (!authed) {
          return jsonResponse(request, { ok: false, error: 'Invalid or missing room token' }, 403);
        }
      } else {
        // Player row expired briefly (e.g. background tab sleep >25s) — seamlessly re-attach if authorized!
        const access = await checkRoomAccess(db, row, me, isOwner, pRowsInitial, now);
        if (!access.allowed || (!providedToken && !me)) {
          return jsonResponse(request, { ok: false, code: 'REJOIN_REQUIRED', error: 'Player session expired; please rejoin.' }, 401);
        }
        const newHash = providedToken ? await sha256Hex(providedToken) : '';
        const fallbackName = cleanString(body.name || (me && me.username), 'Player', 32);
        const fallbackSkin = sanitizeSkinPayload(body.skin, body.cosmetics);
        await db.prepare(
          `INSERT INTO ov_room_players (
            room_code, player_id, user_id, token_hash, name, dimension,
            x, y, z, yaw, pitch, vx, vy, vz, anim, held_item, swinging, sneaking,
            skin_json, joined_at, last_seen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE last_seen = VALUES(last_seen), token_hash = VALUES(token_hash)`
        ).bind(
          code, playerId, me ? String(me.id) : '', newHash, fallbackName,
          normalizeDimension(body.dimension || row.dimension),
          Number(row.spawn_x) || 0, Number(row.spawn_y) || 72, Number(row.spawn_z) || 0,
          0, 0, 0, 0, 0, 'idle', '', 0, 0, JSON.stringify(fallbackSkin), now, now
        ).run();
        callerRow = {
          room_code: code,
          player_id: playerId,
          user_id: me ? String(me.id) : '',
          token_hash: newHash,
          name: fallbackName,
          dimension: normalizeDimension(body.dimension || row.dimension),
          x: Number(row.spawn_x) || 0,
          y: Number(row.spawn_y) || 72,
          z: Number(row.spawn_z) || 0,
          yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0,
          anim: 'idle', held_item: '', swinging: 0, sneaking: 0,
          skin_json: JSON.stringify(fallbackSkin),
          joined_at: now, last_seen: now
        };
      }

      // 1. Update caller's transform & state
      const st = (body.state && typeof body.state === 'object') ? body.state : body;
      const px = clampCoord(st.x, Number(callerRow.x) || 0);
      const py = Math.max(-64, Math.min(320, Number.isFinite(Number(st.y)) ? Number(st.y) : (Number(callerRow.y) || 72)));
      const pz = clampCoord(st.z, Number(callerRow.z) || 0);
      const yaw = Number.isFinite(Number(st.yaw)) ? Number(st.yaw) : (Number(callerRow.yaw) || 0);
      const pitch = Number.isFinite(Number(st.pitch)) ? Math.max(-Math.PI, Math.min(Math.PI, Number(st.pitch))) : (Number(callerRow.pitch) || 0);
      const vx = clampVel(st.vx);
      const vy = clampVel(st.vy);
      const vz = clampVel(st.vz);
      const anim = cleanString(st.anim, callerRow.anim || 'idle', 32);
      const heldItem = cleanString(st.heldItem !== undefined ? st.heldItem : st.held_item, callerRow.held_item || '', 48);
      const swinging = st.swinging ? 1 : 0;
      const sneaking = st.sneaking ? 1 : 0;
      const dim = normalizeDimension(st.dimension || callerRow.dimension);
      const skinJson = (body.skin !== undefined || body.cosmetics !== undefined)
        ? JSON.stringify(sanitizeSkinPayload(body.skin, body.cosmetics))
        : (callerRow.skin_json || '{"skin":"steve"}');

      await db.prepare(
        `UPDATE ov_room_players
         SET dimension = ?, x = ?, y = ?, z = ?, yaw = ?, pitch = ?,
             vx = ?, vy = ?, vz = ?, anim = ?, held_item = ?,
             swinging = ?, sneaking = ?, skin_json = ?, last_seen = ?
         WHERE room_code = ? AND player_id = ?`
      ).bind(
        dim, px, py, pz, yaw, pitch, vx, vy, vz, anim, heldItem,
        swinging, sneaking, skinJson, now, code, playerId
      ).run();

      const seqRef = { val: Number(row.seq) || 0 };

      // 2. Apply incoming block edits atomically into ov_room_blocks
      const incomingBlocks = Array.isArray(body.blockEdits) ? body.blockEdits.slice(0, MAX_BLOCK_EDITS_PER_SYNC) : [];
      for (let i = 0; i < incomingBlocks.length; i++) {
        const b = incomingBlocks[i];
        if (!b || typeof b !== 'object') continue;
        const bx = Number(b.x);
        const by = Number(b.y);
        const bz = Number(b.z);
        const bid = Number(b.id !== undefined ? b.id : b.blockId);
        if (
          !Number.isInteger(bx) || Math.abs(bx) > 30000000 ||
          !Number.isInteger(by) || by < 0 || by >= 128 ||
          !Number.isInteger(bz) || Math.abs(bz) > 30000000 ||
          !Number.isInteger(bid) || bid < 0 || bid > 255
        ) {
          continue;
        }
        const bDim = normalizeDimension(b.dim || b.dimension || dim);
        const bMeta = Number.isFinite(Number(b.meta)) ? (Math.floor(Number(b.meta)) & 255) : 0;
        seqRef.val += 1;
        await db.prepare(
          `INSERT INTO ov_room_blocks (room_code, dim, x, y, z, block_id, meta, seq, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             block_id = VALUES(block_id), meta = VALUES(meta), seq = VALUES(seq),
             updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`
        ).bind(code, bDim, bx, by, bz, bid, bMeta, seqRef.val, playerId, now).run();
      }

      // 3. Append incoming events (chat, combat, co-op, entity, WebRTC signaling, etc.)
      const incomingEvents = Array.isArray(body.events) ? body.events.slice(0, MAX_EVENTS_PER_SYNC) : [];
      for (let i = 0; i < incomingEvents.length; i++) {
        const ev = incomingEvents[i];
        if (!ev || typeof ev !== 'object') continue;
        const evType = String(ev.type || '').trim().toLowerCase();
        if (!VALID_EVENT_TYPES.has(evType)) continue;
        const payloadObj = (ev.payload && typeof ev.payload === 'object' && !Array.isArray(ev.payload)) ? ev.payload : {};
        const serialized = JSON.stringify(payloadObj);
        if (serialized.length > MAX_EVENT_PAYLOAD_BYTES) continue;
        const isTargeted =
          evType === 'dm' ||
          evType === 'rtc_offer' ||
          evType === 'rtc_answer' ||
          evType === 'rtc_ice' ||
          ((evType === 'mob_hit' || evType === 'mob_interact') && Boolean(ev.targetId || payloadObj.to));
        const targetId = isTargeted ? sanitizePlayerId(ev.targetId || payloadObj.to) : '';
        seqRef.val += 1;
        await appendEvent(db, code, seqRef.val, evType, playerId, callerRow.name, payloadObj, now, targetId);

        if (evType === 'block_entity_update' || evType === 'block_entity') {
          const beX = Number(payloadObj.x);
          const beY = Number(payloadObj.y);
          const beZ = Number(payloadObj.z);
          if (
            Number.isInteger(beX) && Math.abs(beX) <= 30000000 &&
            Number.isInteger(beY) && beY >= 0 && beY < 128 &&
            Number.isInteger(beZ) && Math.abs(beZ) <= 30000000
          ) {
            const beDim = normalizeDimension(payloadObj.dim || payloadObj.dimension || dim);
            const beRev = Math.max(1, Math.floor(Number(payloadObj.rev) || 1));
            const bePeer = sanitizePlayerId(payloadObj.peerId) || playerId;
            if (payloadObj.deleted || payloadObj.data === null) {
              await db.prepare(
                'DELETE FROM ov_room_block_entities WHERE room_code = ? AND dim = ? AND x = ? AND y = ? AND z = ?'
              ).bind(code, beDim, beX, beY, beZ).run();
            } else if (payloadObj.data && typeof payloadObj.data === 'object') {
              const dataJson = JSON.stringify(payloadObj.data);
              if (dataJson.length <= 3600) {
                const entityType = cleanString(payloadObj.type || payloadObj.data.type, '', 32);
                // Update data/type/peer_id before rev so left-to-right MySQL evaluation and SQLite snapshot match identically.
                await db.prepare(
                  `INSERT INTO ov_room_block_entities
                     (room_code, dim, x, y, z, entity_type, rev, peer_id, data_json, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON DUPLICATE KEY UPDATE
                     entity_type = CASE WHEN VALUES(rev) > rev OR (VALUES(rev) = rev AND VALUES(peer_id) >= peer_id) THEN VALUES(entity_type) ELSE entity_type END,
                     data_json = CASE WHEN VALUES(rev) > rev OR (VALUES(rev) = rev AND VALUES(peer_id) >= peer_id) THEN VALUES(data_json) ELSE data_json END,
                     peer_id = CASE WHEN VALUES(rev) > rev OR (VALUES(rev) = rev AND VALUES(peer_id) >= peer_id) THEN VALUES(peer_id) ELSE peer_id END,
                     rev = GREATEST(rev, VALUES(rev)),
                     updated_at = VALUES(updated_at)`
                ).bind(code, beDim, beX, beY, beZ, entityType, beRev, bePeer, dataJson, now).run();
              }
            }
          }
        }
      }

      // 4. Refresh active players & auto-migrate host if timed out
      const freshPlayersRaw = await fetchActivePlayersRaw(db, code, now);
      await ensureHostConsistency(db, row, freshPlayersRaw, seqRef, now);

      // 5. Update world clock / weather / room settings if caller is current host or owner
      const isHost = row.host_id === playerId;
      let worldTime = Number.isFinite(Number(row.world_time)) ? Number(row.world_time) : 0.14;
      let dayCount = Number.isFinite(Number(row.day_count)) ? Number(row.day_count) : 1;
      let weather = row.weather || 'clear';
      let pvpEnabledInt = (row.pvp_enabled === undefined || row.pvp_enabled === null) ? 1 : (Number(row.pvp_enabled) ? 1 : 0);
      let worldOptionsJson = row.world_options_json || JSON.stringify({ worldType: row.world_mode || 'default', pvp: Boolean(pvpEnabledInt) });
      if (isHost) {
        if (typeof body.worldTime === 'number' && Number.isFinite(body.worldTime)) {
          worldTime = body.worldTime;
        } else if (typeof body.dayTime === 'number' && Number.isFinite(body.dayTime)) {
          worldTime = ((body.dayTime % 1) + 1) % 1;
        }
        if (typeof body.dayCount === 'number' && Number.isFinite(body.dayCount) && body.dayCount >= 1) {
          dayCount = Math.min(1000000, Math.floor(body.dayCount));
        }
        if (VALID_WEATHERS.has(body.weather)) {
          weather = body.weather;
        }
      }
      if ((isHost || isOwner) && body.pvpEnabled !== undefined) {
        const nextPvp = Boolean(body.pvpEnabled);
        const nextPvpInt = nextPvp ? 1 : 0;
        if (nextPvpInt !== pvpEnabledInt) {
          pvpEnabledInt = nextPvpInt;
          const optsObj = parseWorldOptionsJson(worldOptionsJson, row.world_mode);
          optsObj.pvp = nextPvp;
          worldOptionsJson = JSON.stringify(optsObj);
          seqRef.val += 1;
          await appendEvent(db, code, seqRef.val, 'settings_updated', playerId, callerRow.name, {
            pvpEnabled: nextPvp
          }, now);
        }
      }

      if (incomingEvents.length > 0) {
        await pruneOldEvents(db, code, seqRef.val);
      }

      const players = freshPlayersRaw.map((p) => formatPlayerRow(p, row.host_id));
      row.seq = seqRef.val;
      row.world_time = worldTime;
      row.day_count = dayCount;
      row.weather = weather;
      row.pvp_enabled = pvpEnabledInt;
      row.world_options_json = worldOptionsJson;
      row.player_count = players.length;
      row.updated_at = now;

      await db.prepare(
        `UPDATE ov_rooms
         SET host_id = ?, host_name = ?, host_user_id = ?, world_time = ?, day_count = ?, weather = ?,
             pvp_enabled = ?, world_options_json = ?, seq = ?, player_count = ?, players_json = ?, updated_at = ?
         WHERE code = ?`
      ).bind(
        row.host_id,
        row.host_name,
        row.host_user_id || '',
        worldTime,
        dayCount,
        weather,
        pvpEnabledInt,
        worldOptionsJson,
        seqRef.val,
        players.length,
        JSON.stringify(players.map((p) => ({ peerId: p.playerId, name: p.name, skin: p.skin, role: p.role, dimension: p.dimension, joinedAt: p.joinedAt }))),
        now,
        code
      ).run();

      // 6. Query delta blockEdits & events with seq > sinceSeq
      const sinceSeq = Math.max(0, Math.floor(Number(body.sinceSeq) || 0));
      let blockEdits = [];
      let events = [];

      if (seqRef.val > sinceSeq) {
        const bRes = await db.prepare(
          'SELECT dim, x, y, z, block_id, meta, seq, updated_by FROM ov_room_blocks WHERE room_code = ? AND seq > ? ORDER BY seq ASC LIMIT 500'
        ).bind(code, sinceSeq).all();
        const bRows = Array.isArray(bRes && bRes.results) ? bRes.results : (Array.isArray(bRes) ? bRes : []);
        blockEdits = bRows.map((b) => ({
          dim: b.dim || 'overworld',
          x: Number(b.x),
          y: Number(b.y),
          z: Number(b.z),
          id: Number(b.block_id),
          meta: Number(b.meta) || 0,
          seq: Number(b.seq) || 0,
          updatedBy: b.updated_by || ''
        }));

        const eRes = await db.prepare(
          'SELECT id, seq, type, sender_id, sender_name, target_id, payload_json, created_at FROM ov_room_events WHERE room_code = ? AND seq > ? ORDER BY seq ASC LIMIT 200'
        ).bind(code, sinceSeq).all();
        const eRows = Array.isArray(eRes && eRes.results) ? eRes.results : (Array.isArray(eRes) ? eRes : []);
        events = eRows
          .filter((ev) => {
            const isRtc = String(ev.type || '').startsWith('rtc_');
            if (isRtc) return ev.target_id === playerId && ev.sender_id !== playerId;
            return !ev.target_id || ev.target_id === playerId || ev.sender_id === playerId;
          })
          .map(formatEventRow);
      }

      const room = formatRoomObject(row, players, isOwner);

      return jsonResponse(request, {
        ok: true,
        version: 2,
        seq: seqRef.val,
        pvpEnabled: room.pvpEnabled,
        room,
        players,
        blockEdits,
        events,
        isHost,
        isOwner,
        serverTime: now
      });
    }

    return jsonResponse(request, { ok: false, error: `Unsupported action: ${action}` }, 400);
  } catch (err) {
    console.error('[api/rooms/:code POST]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function DELETE(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  const db = getDb(context);
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }
  const code = extractRoomCode(request, context);
  if (!code || code.length < 3) {
    return jsonResponse(request, { ok: false, error: 'Invalid room code' }, 400);
  }

  try {
    const now = Date.now();
    await ensureSchema(db);
    const row = await fetchRoom(db, code);
    if (!row) {
      return jsonResponse(request, { ok: false, error: 'Room not found' }, 404);
    }
    const url = new URL(request.url);
    const providedToken = extractRoomToken(request, null, url);
    const me = await resolveAuthenticatedUser(request, db, now);
    return await handleCloseRoom(request, db, row, me, providedToken, null, now);
  } catch (err) {
    console.error('[api/rooms/:code DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}
