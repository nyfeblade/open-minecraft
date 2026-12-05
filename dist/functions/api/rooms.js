// Spacefast Function: /api/rooms
// Multiplayer V2 — Server-Authoritative Room & Block-Ledger Backend (MySQL-compatible env.DB).

const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours absolute idle expiration
const OWNER_GRACE_MS = 15 * 60 * 1000; // 15 minutes owner rejoin grace period when empty
const PUBLIC_NEW_GRACE_MS = 2 * 60 * 1000; // 2 minutes grace window for newly created rooms
const PLAYER_STALE_MS = 25 * 1000; // 25 seconds stale player timeout (auto-migrates host)
const DEFAULT_MAX_PLAYERS = 8;
const MAX_ALLOWED_PLAYERS = 32;
const MAX_BODY_BYTES = 262144; // 256 KB (matches security body cap while fitting initial block diffs)
const MAX_INITIAL_BLOCKS = 5000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Excludes 0, 1, I, O
const SESSION_COOKIE_NAME = 'ov_session';
const VALID_VISIBILITIES = new Set(['public', 'friends', 'private']);
const VALID_DIMENSIONS = new Set(['overworld', 'nether', 'end']);
const VALID_WEATHERS = new Set(['clear', 'rain', 'snow', 'thunder']);
const MAX_INITIAL_BLOCK_ENTITIES = 500;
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

// Canonical 32-bit signed seed normalizer — identical to MC.Noise.normalizeSeed
function normalizeSeedInt(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw | 0;
  }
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

function normalizeDimension(dim) {
  const d = String(dim == null ? 'overworld' : dim).trim().toLowerCase();
  return VALID_DIMENSIONS.has(d) ? d : 'overworld';
}

function normalizeGameMode(mode) {
  const m = String(mode == null ? 'survival' : mode).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return VALID_GAME_MODES.has(m) ? m : 'survival';
}

function normalizeWorldMode(mode, fallback) {
  if (mode == null || String(mode).trim() === '') {
    return fallback || 'default';
  }
  const m = String(mode).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 32);
  if (!m) return fallback || 'default';
  return m;
}

function normalizeVisibility(rawVis, isPublicFallback) {
  const s = String(rawVis == null ? '' : rawVis).trim().toLowerCase();
  if (VALID_VISIBILITIES.has(s)) return s;
  if (isPublicFallback !== undefined) return Boolean(isPublicFallback) ? 'public' : 'private';
  return 'public';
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

function normalizeMaxPlayers(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 2) return DEFAULT_MAX_PLAYERS;
  return Math.min(MAX_ALLOWED_PLAYERS, Math.floor(n));
}

function normalizeWorldOptions(rawOpts, worldMode) {
  const base = { worldType: worldMode || 'default' };
  if (rawOpts && typeof rawOpts === 'object' && !Array.isArray(rawOpts)) {
    const allowed = ['worldType', 'flat', 'amplified', 'structures', 'difficulty', 'minigame', 'keepInventory', 'pvp'];
    for (const k of allowed) {
      if (Object.prototype.hasOwnProperty.call(rawOpts, k)) {
        const v = rawOpts[k];
        if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
          base[k] = v;
        } else if (typeof v === 'string') {
          base[k] = v.trim().slice(0, 48);
        }
      }
    }
  }
  return base;
}

function normalizeSpawn(rawSpawn, body) {
  const s = (rawSpawn && typeof rawSpawn === 'object') ? rawSpawn : {};
  const x = Number(s.x !== undefined ? s.x : (body && body.spawnX !== undefined ? body.spawnX : 0));
  const y = Number(s.y !== undefined ? s.y : (body && body.spawnY !== undefined ? body.spawnY : 72));
  const z = Number(s.z !== undefined ? s.z : (body && body.spawnZ !== undefined ? body.spawnZ : 0));
  return {
    x: Number.isFinite(x) && Math.abs(x) <= 30000000 ? x : 0,
    y: Number.isFinite(y) && y >= 0 && y <= 256 ? y : 72,
    z: Number.isFinite(z) && Math.abs(z) <= 30000000 ? z : 0
  };
}

function generateRoomCode() {
  const bytes = randomBytes(4);
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function generatePlayerId() {
  return `p_${bytesToHex(randomBytes(6))}`;
}

function generateRoomToken() {
  return `rt_${bytesToHex(randomBytes(32))}`;
}

function sanitizePlayerId(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return clean.length >= 3 ? clean : '';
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

  // Safe idempotent column migrations for existing live production databases
  const migrations = [
    "ALTER TABLE ov_rooms ADD COLUMN owner_user_id VARCHAR(64) NOT NULL DEFAULT ''",
    "ALTER TABLE ov_rooms ADD COLUMN host_user_id VARCHAR(64) NOT NULL DEFAULT ''",
    "ALTER TABLE ov_rooms ADD COLUMN host_token_hash VARCHAR(128) NOT NULL DEFAULT ''",
    "ALTER TABLE ov_rooms ADD COLUMN visibility VARCHAR(16) NOT NULL DEFAULT 'public'",
    'ALTER TABLE ov_rooms ADD COLUMN seed_int INT NOT NULL DEFAULT 1337',
    "ALTER TABLE ov_rooms ADD COLUMN world_options_json LONGTEXT",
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

async function cleanupExpired(db, now) {
  const roomCutoff = now - ROOM_TTL_MS;
  const closedCutoff = now - 10 * 60 * 1000; // Keep closed rooms 10m so polling guests get room_closed
  try {
    await db.prepare('DELETE FROM ov_rooms WHERE updated_at < ?').bind(roomCutoff).run();
    await db.prepare("DELETE FROM ov_rooms WHERE status = 'closed' AND updated_at < ?").bind(closedCutoff).run();
    await db.prepare('DELETE FROM ov_room_players WHERE last_seen < ?').bind(now - PLAYER_STALE_MS * 2).run();
  } catch (_) {}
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

function formatRoomSummary(row, activePlayers, extra) {
  const seedInt = row.seed_int !== undefined && row.seed_int !== null
    ? (Number(row.seed_int) | 0)
    : normalizeSeedInt(row.seed);
  const worldMode = normalizeWorldMode(row.world_mode, 'default');
  const gameMode = normalizeGameMode(row.game_mode || row.world_mode);
  const visibility = normalizeVisibility(row.visibility, Number(row.is_public) === 1);
  const maxPlayers = normalizeMaxPlayers(row.max_players);
  const worldOptions = parseWorldOptionsJson(row.world_options_json, worldMode);
  const status = row.status === 'closed' ? 'closed' : 'open';
  const pvpEnabled = row.pvp_enabled === undefined || row.pvp_enabled === null
    ? (worldOptions.pvp !== undefined ? Boolean(worldOptions.pvp) : true)
    : Boolean(Number(row.pvp_enabled));

  return {
    code: row.code,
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
    isOwner: Boolean(extra && extra.isOwner),
    isFriendRoom: Boolean(extra && extra.isFriendRoom),
    playerCount: activePlayers.length,
    maxPlayers,
    players: activePlayers.map((p) => ({
      name: p.name,
      skin: p.skin,
      role: p.role
    })),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0
  };
}

async function pruneRoomPlayersAndMigrateHost(db, row, now) {
  const cutoff = now - PLAYER_STALE_MS;
  try {
    await db.prepare(
      'DELETE FROM ov_room_players WHERE room_code = ? AND last_seen < ?'
    ).bind(row.code, cutoff).run();
  } catch (_) {}

  const pRes = await db.prepare(
    'SELECT room_code, player_id, user_id, name, dimension, x, y, z, yaw, pitch, vx, vy, vz, anim, held_item, swinging, sneaking, skin_json, joined_at, last_seen FROM ov_room_players WHERE room_code = ? ORDER BY joined_at ASC'
  ).bind(row.code).all();
  const pRows = Array.isArray(pRes && pRes.results) ? pRes.results : (Array.isArray(pRes) ? pRes : []);

  let hostId = row.host_id || '';
  let hostName = row.host_name || 'Host';
  let hostUserId = row.host_user_id || '';
  let mutated = false;

  if (pRows.length > 0) {
    const hostStillPresent = pRows.some((p) => p.player_id === hostId);
    if (!hostStillPresent) {
      hostId = pRows[0].player_id;
      hostName = pRows[0].name || 'Host';
      hostUserId = pRows[0].user_id || '';
      mutated = true;
    }
  } else if (hostId) {
    hostId = '';
    mutated = true;
  }

  const activePlayers = pRows.map((p) => formatPlayerRow(p, hostId));
  if (mutated || Number(row.player_count) !== activePlayers.length) {
    row.host_id = hostId;
    row.host_name = hostName;
    row.host_user_id = hostUserId;
    row.player_count = activePlayers.length;
    try {
      await db.prepare(
        'UPDATE ov_rooms SET host_id = ?, host_name = ?, host_user_id = ?, player_count = ?, players_json = ? WHERE code = ?'
      ).bind(
        hostId,
        hostName,
        hostUserId,
        activePlayers.length,
        JSON.stringify(activePlayers.map((p) => ({ peerId: p.playerId, name: p.name, skin: p.skin, role: p.role, dimension: p.dimension, joinedAt: p.joinedAt }))),
        row.code
      ).run();
    } catch (_) {}
  }

  return activePlayers;
}

function sanitizeInitialBlocks(body) {
  const rawList = Array.isArray(body.initialBlocks)
    ? body.initialBlocks
    : (Array.isArray(body.blocks)
      ? body.blocks
      : (body.worldState && Array.isArray(body.worldState.blockDiffs) ? body.worldState.blockDiffs : []));
  if (!rawList.length) return [];
  const byKey = new Map();
  const limit = Math.min(rawList.length, MAX_INITIAL_BLOCKS);
  for (let i = 0; i < limit; i++) {
    const d = rawList[i];
    if (!d || typeof d !== 'object') continue;
    const x = Math.floor(Number(d.x));
    const y = Math.floor(Number(d.y));
    const z = Math.floor(Number(d.z));
    const id = Math.floor(Number(d.id !== undefined ? d.id : d.blockId));
    if (
      !Number.isFinite(x) || Math.abs(x) > 30000000 ||
      !Number.isFinite(y) || y < 0 || y >= 128 ||
      !Number.isFinite(z) || Math.abs(z) > 30000000 ||
      !Number.isFinite(id) || id < 0 || id > 255
    ) {
      continue;
    }
    const dim = normalizeDimension(d.dim || d.dimension);
    const meta = Number.isFinite(Number(d.meta)) ? (Math.floor(Number(d.meta)) & 255) : 0;
    byKey.set(`${dim}:${x}:${y}:${z}`, { dim, x, y, z, id, meta });
  }
  return Array.from(byKey.values());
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
      version: 2,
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
        version: 2,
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
    const selectCols = `code, owner_user_id, host_id, host_name, host_user_id, visibility, is_public, seed_int, seed, world_mode, game_mode, dimension, world_name, world_options_json, spawn_x, spawn_y, spawn_z, world_fingerprint, world_time, day_count, weather, pvp_enabled, seq, status, player_count, max_players, players_json, created_at, updated_at`;

    const mergedByCode = new Map();

    // 1. Public open rooms
    const pubRes = await db.prepare(
      `SELECT ${selectCols} FROM ov_rooms WHERE is_public = 1 AND updated_at >= ? ORDER BY created_at DESC LIMIT 60`
    ).bind(roomCutoff).all();
    const pubRows = Array.isArray(pubRes && pubRes.results) ? pubRes.results : (Array.isArray(pubRes) ? pubRes : []);
    for (const r of pubRows) {
      if (r && r.code && r.status !== 'closed') mergedByCode.set(r.code, r);
    }

    const me = await resolveAuthenticatedUser(request, db, now);
    const friendIdSet = new Set();

    if (me) {
      const friendIds = await loadAcceptedMutualFriendIds(db, me.id);
      for (const fid of friendIds) friendIdSet.add(fid);

      // 2. Friends-only rooms of mutual friends or self
      try {
        const fRes = await db.prepare(
          `SELECT ${selectCols} FROM ov_rooms WHERE visibility = 'friends' AND updated_at >= ? ORDER BY created_at DESC LIMIT 60`
        ).bind(roomCutoff).all();
        const fRows = Array.isArray(fRes && fRes.results) ? fRes.results : (Array.isArray(fRes) ? fRes : []);
        for (const r of fRows) {
          if (!r || !r.code || r.status === 'closed') continue;
          const ownerUid = r.owner_user_id || r.host_user_id || '';
          if (ownerUid && (ownerUid === me.id || friendIdSet.has(ownerUid))) {
            mergedByCode.set(r.code, r);
          }
        }
      } catch (_) {}

      // 3. Rooms owned by caller (including private & empty within 15m grace!)
      try {
        const mineRes = await db.prepare(
          `SELECT ${selectCols} FROM ov_rooms WHERE owner_user_id = ? AND updated_at >= ? ORDER BY updated_at DESC LIMIT 15`
        ).bind(me.id, now - OWNER_GRACE_MS).all();
        const mRows = Array.isArray(mineRes && mineRes.results) ? mineRes.results : (Array.isArray(mineRes) ? mineRes : []);
        for (const r of mRows) {
          if (r && r.code && r.status !== 'closed') mergedByCode.set(r.code, r);
        }
      } catch (_) {}

      // Also check legacy rows where host_user_id was set before owner_user_id migration
      try {
        const legacyMineRes = await db.prepare(
          `SELECT ${selectCols} FROM ov_rooms WHERE host_user_id = ? AND updated_at >= ? ORDER BY updated_at DESC LIMIT 15`
        ).bind(me.id, now - OWNER_GRACE_MS).all();
        const lmRows = Array.isArray(legacyMineRes && legacyMineRes.results) ? legacyMineRes.results : (Array.isArray(legacyMineRes) ? legacyMineRes : []);
        for (const r of lmRows) {
          if (r && r.code && r.status !== 'closed') mergedByCode.set(r.code, r);
        }
      } catch (_) {}
    }

    const rooms = [];
    for (const row of mergedByCode.values()) {
      if (row.status === 'closed') continue;
      const activePlayers = await pruneRoomPlayersAndMigrateHost(db, row, now);
      const ownerUid = row.owner_user_id || row.host_user_id || '';
      const isOwner = Boolean(me && ownerUid && ownerUid === me.id);
      const isFriendRoom = Boolean(me && ownerUid && !isOwner && friendIdSet.has(ownerUid));
      const updatedAt = Number(row.updated_at) || 0;
      const createdAt = Number(row.created_at) || 0;

      // Visibility & liveness rules:
      // - Owner ALWAYS sees their open room within the 15-minute grace window (even if empty or private)
      // - Others only see rooms with active players (or brand-new within 2m grace)
      if (isOwner) {
        if (activePlayers.length === 0 && (now - updatedAt) > OWNER_GRACE_MS) continue;
      } else {
        if (activePlayers.length === 0 && (now - createdAt) > PUBLIC_NEW_GRACE_MS) continue;
      }

      const summary = formatRoomSummary(row, activePlayers, { isOwner, isFriendRoom });
      if (worldModeFilter && summary.worldMode !== worldModeFilter) continue;
      if (gameModeFilter && summary.gameMode !== gameModeFilter) continue;
      if (!includeFull && !isOwner && summary.playerCount >= summary.maxPlayers) continue;
      rooms.push(summary);
    }

    // Order: own active rooms first, then friends' rooms, then public rooms by player count & recency
    rooms.sort((a, b) => {
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
      if (a.isFriendRoom !== b.isFriendRoom) return a.isFriendRoom ? -1 : 1;
      if (a.playerCount !== b.playerCount) return b.playerCount - a.playerCount;
      return b.createdAt - a.createdAt;
    });

    return jsonResponse(request, {
      ok: true,
      backend: 'spacefast',
      version: 2,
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
    await cleanupExpired(db, now);

    const me = await resolveAuthenticatedUser(request, db, now);
    const ownerUserId = me ? String(me.id) : '';
    const hostName = cleanString(body.hostName || body.playerName || body.name || (me && me.username), 'Host', 32);
    const seedInt = normalizeSeedInt(body.seedInt !== undefined ? body.seedInt : body.seed);
    const seed = String(seedInt);
    const gameMode = normalizeGameMode(body.gameMode || body.mode);
    const worldMode = normalizeWorldMode(body.worldMode || body.worldType, 'default');
    const dimension = normalizeDimension(body.dimension);
    const worldName = cleanString(body.worldName || body.name, `${hostName}'s World`, 64);
    const visibility = normalizeVisibility(body.visibility, body.isPublic);
    const isPublic = visibility === 'public' ? 1 : 0;
    const maxPlayers = normalizeMaxPlayers(body.maxPlayers);
    const worldOptions = normalizeWorldOptions(body.worldOptions, worldMode);
    const pvpEnabled = body.pvpEnabled !== undefined
      ? Boolean(body.pvpEnabled)
      : (body.pvp !== undefined
        ? Boolean(body.pvp)
        : (worldOptions.pvp !== undefined ? Boolean(worldOptions.pvp) : true));
    const pvpEnabledInt = pvpEnabled ? 1 : 0;
    worldOptions.pvp = pvpEnabled;
    const spawn = normalizeSpawn(body.spawn, body);
    const worldFingerprint = cleanString(body.worldFingerprint, '', 64);
    const srcState = (body.worldState && typeof body.worldState === 'object') ? body.worldState : body;
    const worldTime = (typeof srcState.worldTime === 'number' && Number.isFinite(srcState.worldTime))
      ? srcState.worldTime
      : ((typeof srcState.dayTime === 'number' && Number.isFinite(srcState.dayTime)) ? (((srcState.dayTime % 1) + 1) % 1) : 0.14);
    const dayCount = (typeof srcState.dayCount === 'number' && Number.isFinite(srcState.dayCount) && srcState.dayCount >= 1)
      ? Math.min(1000000, Math.floor(srcState.dayCount))
      : 1;
    const weather = VALID_WEATHERS.has(srcState.weather) ? srcState.weather : 'clear';

    const playerId = sanitizePlayerId(body.playerId || body.peerId || body.hostId) || generatePlayerId();
    const roomToken = generateRoomToken();
    const tokenHash = await sha256Hex(roomToken);
    const skinPayload = sanitizeSkinPayload(body.skin, body.cosmetics);

    // Allocate unique 4-char room code
    let code = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = generateRoomCode();
      const existing = await db.prepare('SELECT code FROM ov_rooms WHERE code = ?').bind(candidate).first();
      if (!existing) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      return jsonResponse(request, { ok: false, error: 'Could not allocate room code, please retry' }, 503);
    }

    const initialBlocks = sanitizeInitialBlocks(body);
    const initialSeq = initialBlocks.length;

    const initialPlayersList = [{
      playerId,
      peerId: playerId,
      userId: ownerUserId,
      name: hostName,
      role: 'host',
      dimension,
      skin: skinPayload.skin,
      cosmetics: skinPayload.cosmetics || null,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      yaw: 0,
      pitch: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      anim: 'idle',
      heldItem: '',
      swinging: false,
      sneaking: false,
      joinedAt: now,
      lastSeen: now
    }];

    await db.prepare(
      `INSERT INTO ov_rooms (
        code, owner_user_id, host_id, host_name, host_user_id, host_token_hash,
        visibility, is_public, seed_int, seed, world_mode, game_mode, dimension,
        world_name, world_options_json, spawn_x, spawn_y, spawn_z, world_fingerprint,
        world_time, day_count, weather, pvp_enabled, seq, status, player_count, max_players,
        players_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      code,
      ownerUserId,
      playerId,
      hostName,
      ownerUserId,
      tokenHash,
      visibility,
      isPublic,
      seedInt,
      seed,
      worldMode,
      gameMode,
      dimension,
      worldName,
      JSON.stringify(worldOptions),
      spawn.x,
      spawn.y,
      spawn.z,
      worldFingerprint,
      worldTime,
      dayCount,
      weather,
      pvpEnabledInt,
      initialSeq,
      'open',
      1,
      maxPlayers,
      JSON.stringify([{ peerId: playerId, name: hostName, skin: skinPayload.skin, role: 'host', dimension, joinedAt: now }]),
      now,
      now
    ).run();

    await db.prepare(
      `INSERT INTO ov_room_players (
        room_code, player_id, user_id, token_hash, name, dimension,
        x, y, z, yaw, pitch, vx, vy, vz, anim, held_item, swinging, sneaking,
        skin_json, joined_at, last_seen
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        user_id = VALUES(user_id), token_hash = VALUES(token_hash), name = VALUES(name),
        dimension = VALUES(dimension), x = VALUES(x), y = VALUES(y), z = VALUES(z),
        skin_json = VALUES(skin_json), last_seen = VALUES(last_seen)`
    ).bind(
      code,
      playerId,
      ownerUserId,
      tokenHash,
      hostName,
      dimension,
      spawn.x,
      spawn.y,
      spawn.z,
      0, 0, 0, 0, 0,
      'idle',
      '',
      0,
      0,
      JSON.stringify(skinPayload),
      now,
      now
    ).run();

    // Seed initial modified blocks into ov_room_blocks ledger
    const seededBlocks = [];
    for (let i = 0; i < initialBlocks.length; i++) {
      const b = initialBlocks[i];
      const bSeq = i + 1;
      await db.prepare(
        `INSERT INTO ov_room_blocks (room_code, dim, x, y, z, block_id, meta, seq, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           block_id = VALUES(block_id), meta = VALUES(meta), seq = VALUES(seq),
           updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`
      ).bind(code, b.dim, b.x, b.y, b.z, b.id, b.meta, bSeq, playerId, now).run();
      seededBlocks.push({ dim: b.dim, x: b.x, y: b.y, z: b.z, id: b.id, meta: b.meta, seq: bSeq });
    }

    // Seed initial block entities (chests, signs, furnaces, etc.) if provided
    const seededBlockEntities = [];
    const rawInitialBEs = Array.isArray(body.initialBlockEntities)
      ? body.initialBlockEntities
      : (Array.isArray(body.blockEntities) ? body.blockEntities : []);
    for (let i = 0; i < rawInitialBEs.length && seededBlockEntities.length < MAX_INITIAL_BLOCK_ENTITIES; i++) {
      const be = rawInitialBEs[i];
      if (!be || typeof be !== 'object' || !be.data || typeof be.data !== 'object') continue;
      const beX = Number(be.x);
      const beY = Number(be.y);
      const beZ = Number(be.z);
      if (
        !Number.isInteger(beX) || Math.abs(beX) > 30000000 ||
        !Number.isInteger(beY) || beY < 0 || beY >= 128 ||
        !Number.isInteger(beZ) || Math.abs(beZ) > 30000000
      ) {
        continue;
      }
      const beDim = normalizeDimension(be.dim || be.dimension || dimension);
      const dataJson = JSON.stringify(be.data);
      if (dataJson.length > 3600) continue;
      const entityType = cleanString(be.type || be.data.type, '', 32);
      const beRev = Math.max(1, Math.floor(Number(be.rev) || 1));
      await db.prepare(
        `INSERT INTO ov_room_block_entities
           (room_code, dim, x, y, z, entity_type, rev, peer_id, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           entity_type = VALUES(entity_type),
           data_json = VALUES(data_json),
           peer_id = VALUES(peer_id),
           rev = GREATEST(rev, VALUES(rev)),
           updated_at = VALUES(updated_at)`
      ).bind(code, beDim, beX, beY, beZ, entityType, beRev, playerId, dataJson, now).run();
      seededBlockEntities.push({ dim: beDim, x: beX, y: beY, z: beZ, type: entityType, rev: beRev, peerId: playerId, data: be.data });
    }

    // Sync ov_users.current_room for presence / friend badges
    if (me) {
      try {
        await db.prepare('UPDATE ov_users SET current_room = ? WHERE id = ?').bind(code, me.id).run();
      } catch (_) {}
    }

    const roomRow = {
      code,
      owner_user_id: ownerUserId,
      host_id: playerId,
      host_name: hostName,
      host_user_id: ownerUserId,
      visibility,
      is_public: isPublic,
      seed_int: seedInt,
      seed,
      world_mode: worldMode,
      game_mode: gameMode,
      dimension,
      world_name: worldName,
      world_options_json: JSON.stringify(worldOptions),
      spawn_x: spawn.x,
      spawn_y: spawn.y,
      spawn_z: spawn.z,
      world_fingerprint: worldFingerprint,
      world_time: worldTime,
      day_count: dayCount,
      weather,
      pvp_enabled: pvpEnabledInt,
      seq: initialSeq,
      status: 'open',
      player_count: 1,
      max_players: maxPlayers,
      created_at: now,
      updated_at: now
    };
    const room = formatRoomSummary(roomRow, initialPlayersList, { isOwner: true, isFriendRoom: false });

    return jsonResponse(request, {
      ok: true,
      backend: 'spacefast',
      version: 2,
      code,
      playerId,
      peerId: playerId,
      hostId: playerId,
      hostName,
      roomToken,
      hostToken: roomToken,
      isHost: true,
      isOwner: true,
      seq: initialSeq,
      seedInt,
      seed,
      worldMode,
      gameMode,
      dimension,
      worldName,
      visibility,
      isPublic: visibility === 'public',
      pvpEnabled,
      maxPlayers,
      playerCount: 1,
      room,
      players: initialPlayersList,
      blocks: seededBlocks,
      blockEntities: seededBlockEntities,
      events: [],
      url: buildRoomUrl(request, code),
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
