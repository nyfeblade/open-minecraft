// Spacefast Function: /api/worldmap
// Live Web World Map Portal ("Dynmap / BlueMap" style) backend backed by env.DB (MySQL).

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_BODY_BYTES = 512 * 1024; // 512 KB outer JSON cap
const MAX_TILES_PER_BATCH = 32;
const MAX_TILES_PER_QUERY = 128;
const MAX_MARKERS_PER_WORLD = 50;
const MAX_WORLDS_PER_OWNER = 50;
const PIN_TTL_MS = 90 * 1000; // 90 seconds fresh player pin window
const PIN_STALE_PURGE_MS = 10 * 60 * 1000; // 10 minutes
const PIN_RATE_WINDOW_MS = 60 * 1000;
const MAX_PINS_PER_MIN = 60;
const MAX_RATE_BUCKETS = 2000;

const WORLD_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MARKER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const REALM_ID_RE = /^[A-Za-z0-9_-]{0,64}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_MARKER_ICONS = new Set(['home', 'village', 'portal', 'castle', 'mine', 'pin']);
const VALID_DIMENSIONS = new Set(['overworld', 'nether', 'end']);
const VALID_MODES = new Set(['default', 'superflat', 'skyblock', 'amplified', 'creative', 'survival']);

const MAX_SURFACE_B64_LEN = 4096;
const MAX_HEIGHT_B64_LEN = 2048;
const MAX_BIOME_B64_LEN = 1024;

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
const pinRateBuckets = new Map();

export function resetWorldMapRateLimits() {
  pinRateBuckets.clear();
}

function isAllowedOrigin(origin, request) {
  if (!origin || typeof origin !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch (_) {
    return false;
  }
  if (PRODUCTION_ALLOWED_ORIGINS.has(parsed.origin)) return true;
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
  ) {
    return true;
  }
  if (request && request.url) {
    try {
      const reqOrigin = new URL(request.url).origin;
      if (reqOrigin && reqOrigin !== 'null' && parsed.origin === reqOrigin) return true;
    } catch (_) {}
  }
  return false;
}

function validateCsrfOrigin(request) {
  if (!request || !request.headers) return true;
  const origin = request.headers.get('Origin') || request.headers.get('origin');
  if (origin) {
    return isAllowedOrigin(origin, request);
  }
  const secFetchSite = String(request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  return true;
}

function buildCorsHeaders(request) {
  const origin = request && request.headers ? (request.headers.get('Origin') || request.headers.get('origin')) : null;
  const headers = {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

function jsonResponse(request, payload, status = 200, extraHeaders = null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request),
      ...(extraHeaders || {})
    }
  });
}

function getDb(context) {
  return context && context.env && context.env.DB ? context.env.DB : null;
}

function parseCookies(headerValue) {
  const map = Object.create(null);
  if (!headerValue || typeof headerValue !== 'string') return map;
  const pairs = headerValue.split(';');
  for (let i = 0; i < pairs.length; i++) {
    const part = pairs[i].trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key && !FORBIDDEN_JSON_KEYS.has(key)) {
      try {
        map[key] = decodeURIComponent(val);
      } catch (_) {
        map[key] = val;
      }
    }
  }
  return map;
}

function extractSessionToken(request) {
  if (!request || !request.headers) return null;
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (authHeader && typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+([A-Za-z0-9._-]{16,256})$/i);
    if (match) return match[1];
  }
  const cookieHeader = request.headers.get('Cookie') || request.headers.get('cookie');
  if (cookieHeader) {
    const cookies = parseCookies(cookieHeader);
    const token = cookies[SESSION_COOKIE_NAME];
    if (token && /^[A-Za-z0-9._-]{16,256}$/.test(token)) {
      return token;
    }
  }
  return null;
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function cleanText(val, maxLen, fallback = '') {
  const s = String(val == null ? '' : val)
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function clampInt(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function parseStrictInt(val, min, max) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
  if (n < min || n > max) return null;
  return n;
}

function parseFiniteNum(val, min, max) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  return n;
}

function normalizeSeed(val, fallback = 1) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (Number.isFinite(n)) {
    return Math.max(-9007199254740991, Math.min(9007199254740991, Math.trunc(n)));
  }
  return fallback;
}

function normalizeMode(val, fallback = 'default') {
  const s = String(val == null ? '' : val)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 24);
  if (!s) return fallback;
  return VALID_MODES.has(s) ? s : s;
}

function normalizeBoolFlag(val, fallback = 1) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val ? 1 : 0;
  const s = String(val).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes') return 1;
  if (s === '0' || s === 'false' || s === 'no') return 0;
  return fallback;
}

function rowsOf(res) {
  if (Array.isArray(res && res.results)) return res.results;
  if (Array.isArray(res)) return res;
  return [];
}

function checkPinRateLimit(key, now) {
  if (pinRateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [k, stamps] of pinRateBuckets.entries()) {
      const fresh = stamps.filter((t) => now - t < PIN_RATE_WINDOW_MS);
      if (fresh.length === 0) pinRateBuckets.delete(k);
      else pinRateBuckets.set(k, fresh);
    }
    if (pinRateBuckets.size > MAX_RATE_BUCKETS) {
      const firstKey = pinRateBuckets.keys().next().value;
      if (firstKey !== undefined) pinRateBuckets.delete(firstKey);
    }
  }
  const existing = (pinRateBuckets.get(key) || []).filter((t) => now - t < PIN_RATE_WINDOW_MS);
  if (existing.length >= MAX_PINS_PER_MIN) {
    pinRateBuckets.set(key, existing);
    return false;
  }
  existing.push(now);
  pinRateBuckets.set(key, existing);
  return true;
}

function validateBase64Field(raw, maxLen, allowEmpty = false) {
  if (raw === undefined || raw === null || raw === '') {
    return allowEmpty ? { ok: true, value: '' } : { ok: false, error: 'Missing required base64 tile payload' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Tile payload must be a base64 string' };
  }
  const s = raw.trim();
  if (!s) {
    return allowEmpty ? { ok: true, value: '' } : { ok: false, error: 'Tile payload cannot be empty' };
  }
  if (s.length > maxLen) {
    return { ok: false, error: `Tile payload exceeds ${maxLen} character limit`, status: 413 };
  }
  if (!BASE64_RE.test(s)) {
    return { ok: false, error: 'Tile payload contains invalid base64 characters' };
  }
  return { ok: true, value: s };
}

function formatWorldRow(row) {
  return {
    worldId: row.world_id,
    ownerId: row.owner_id,
    ownerName: row.owner_name || 'Unknown',
    name: row.name,
    seed: Number(row.seed) || 0,
    mode: row.mode || 'default',
    isPublic: Number(row.is_public) === 1,
    realmId: row.realm_id || '',
    spawnX: Number(row.spawn_x) || 0,
    spawnZ: Number(row.spawn_z) || 0,
    tileCount: Number(row.tile_count) || 0,
    updatedAt: Number(row.updated_at) || 0
  };
}

function formatTileRow(row) {
  return {
    tx: Number(row.tx) || 0,
    tz: Number(row.tz) || 0,
    surface_b64: row.surface_b64 || '',
    height_b64: row.height_b64 || '',
    biome_b64: row.biome_b64 || '',
    updatedAt: Number(row.updated_at) || 0
  };
}

function formatMarkerRow(row) {
  return {
    id: row.id,
    worldId: row.world_id,
    authorId: row.author_id,
    label: row.label,
    icon: row.icon || 'pin',
    x: Number(row.x) || 0,
    y: Number(row.y) || 0,
    z: Number(row.z) || 0,
    color: row.color || '#ffd54f',
    createdAt: Number(row.created_at) || 0
  };
}

function formatPinRow(row) {
  return {
    worldId: row.world_id,
    userId: row.user_id,
    username: row.username || 'Player',
    x: Number(row.x) || 0,
    y: Number(row.y) || 0,
    z: Number(row.z) || 0,
    yaw: Number(row.yaw) || 0,
    dimension: row.dimension || 'overworld',
    updatedAt: Number(row.updated_at) || 0
  };
}

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_users (
      id VARCHAR(64) NOT NULL,
      username VARCHAR(32) NOT NULL,
      username_lower VARCHAR(32) NOT NULL,
      password_hash VARCHAR(128) NOT NULL,
      password_salt VARCHAR(64) NOT NULL,
      friend_code VARCHAR(16) NOT NULL,
      bio VARCHAR(280) NOT NULL DEFAULT '',
      avatar_skin LONGTEXT NOT NULL,
      cosmetics_json LONGTEXT NOT NULL,
      shop_json LONGTEXT NOT NULL,
      stats_json LONGTEXT NOT NULL,
      coins INT NOT NULL DEFAULT 0,
      xp INT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL,
      current_room VARCHAR(16) NOT NULL DEFAULT '',
      PRIMARY KEY (id),
      UNIQUE KEY uniq_ov_users_username_lower (username_lower),
      UNIQUE KEY uniq_ov_users_friend_code (friend_code),
      INDEX idx_ov_users_last_seen (last_seen_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_sessions (
      token_hash VARCHAR(128) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (token_hash),
      INDEX idx_ov_sessions_user (user_id),
      INDEX idx_ov_sessions_expires (expires_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_map_worlds (
      world_id VARCHAR(64) NOT NULL,
      owner_id VARCHAR(64) NOT NULL,
      owner_name VARCHAR(32) NOT NULL DEFAULT '',
      name VARCHAR(80) NOT NULL,
      seed BIGINT NOT NULL DEFAULT 1,
      mode VARCHAR(24) NOT NULL DEFAULT 'default',
      is_public TINYINT(1) NOT NULL DEFAULT 1,
      realm_id VARCHAR(64) NOT NULL DEFAULT '',
      spawn_x INT NOT NULL DEFAULT 0,
      spawn_z INT NOT NULL DEFAULT 0,
      tile_count INT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (world_id),
      INDEX idx_ov_map_worlds_owner (owner_id),
      INDEX idx_ov_map_worlds_public_updated (is_public, updated_at),
      INDEX idx_ov_map_worlds_realm (realm_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_map_tiles (
      world_id VARCHAR(64) NOT NULL,
      tx INT NOT NULL,
      tz INT NOT NULL,
      surface_b64 MEDIUMTEXT NOT NULL,
      height_b64 MEDIUMTEXT NOT NULL,
      biome_b64 TEXT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (world_id, tx, tz),
      INDEX idx_ov_map_tiles_world_updated (world_id, updated_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_map_markers (
      id VARCHAR(64) NOT NULL,
      world_id VARCHAR(64) NOT NULL,
      author_id VARCHAR(64) NOT NULL,
      label VARCHAR(64) NOT NULL,
      icon VARCHAR(16) NOT NULL DEFAULT 'pin',
      x INT NOT NULL,
      y INT NOT NULL,
      z INT NOT NULL,
      color VARCHAR(16) NOT NULL DEFAULT '#ffd54f',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_map_markers_world (world_id, created_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_map_pins (
      world_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      username VARCHAR(32) NOT NULL,
      x DOUBLE NOT NULL,
      y DOUBLE NOT NULL,
      z DOUBLE NOT NULL,
      yaw DOUBLE NOT NULL DEFAULT 0,
      dimension VARCHAR(16) NOT NULL DEFAULT 'overworld',
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (world_id, user_id),
      INDEX idx_ov_map_pins_world_updated (world_id, updated_at),
      INDEX idx_ov_map_pins_updated (updated_at)
    )`
  ).run();

  initializedDbs.add(db);
}

async function resolveAuthenticatedUser(request, db, now) {
  const rawToken = extractSessionToken(request);
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(rawToken);
  const sess = await db.prepare(
    'SELECT token_hash, user_id, expires_at FROM ov_sessions WHERE token_hash = ?'
  ).bind(tokenHash).first();
  if (!sess) return null;
  if (Number(sess.expires_at) <= now) {
    await db.prepare('DELETE FROM ov_sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }

  return db.prepare(
    `SELECT id, username, friend_code
     FROM ov_users
     WHERE id = ?`
  ).bind(sess.user_id).first();
}

async function isRealmMember(db, realmId, userId) {
  if (!realmId || !userId) return false;
  try {
    const member = await db.prepare(
      'SELECT user_id FROM ov_realm_members WHERE realm_id = ? AND user_id = ?'
    ).bind(realmId, userId).first();
    return Boolean(member);
  } catch (_) {
    // ov_realm_members may not exist yet if Realms table has not been initialized
    return false;
  }
}

async function canWriteWorld(db, worldRow, user) {
  if (!worldRow || !user) return false;
  if (worldRow.owner_id === user.id) return true;
  if (worldRow.realm_id) {
    return isRealmMember(db, worldRow.realm_id, user.id);
  }
  return false;
}

async function canReadWorld(db, worldRow, user) {
  if (!worldRow) return false;
  if (Number(worldRow.is_public) === 1) return true;
  if (!user) return false;
  if (worldRow.owner_id === user.id) return true;
  if (worldRow.realm_id) {
    return isRealmMember(db, worldRow.realm_id, user.id);
  }
  return false;
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    const rawWorldId = url.searchParams.get('worldId') || url.searchParams.get('world');

    // Mode A: List public mapped worlds + authenticated user's own mapped worlds
    if (!rawWorldId) {
      let worldRows;
      if (me) {
        const res = await db.prepare(
          `SELECT world_id, owner_id, owner_name, name, seed, mode, is_public,
                  realm_id, spawn_x, spawn_z, tile_count, updated_at
           FROM ov_map_worlds
           WHERE is_public = 1 OR owner_id = ?
           ORDER BY updated_at DESC
           LIMIT 100`
        ).bind(me.id).all();
        worldRows = rowsOf(res);
      } else {
        const res = await db.prepare(
          `SELECT world_id, owner_id, owner_name, name, seed, mode, is_public,
                  realm_id, spawn_x, spawn_z, tile_count, updated_at
           FROM ov_map_worlds
           WHERE is_public = 1
           ORDER BY updated_at DESC
           LIMIT 100`
        ).all();
        worldRows = rowsOf(res);
      }

      return jsonResponse(request, {
        ok: true,
        dbAvailable: true,
        authenticated: Boolean(me),
        user: me ? { id: me.id, username: me.username } : null,
        worlds: worldRows.map(formatWorldRow),
        count: worldRows.length,
        serverTime: now
      }, 200);
    }

    // Mode B: Inspect specific mapped world (metadata + manifest/tiles + markers + fresh pins)
    const worldId = String(rawWorldId).trim();
    if (!WORLD_ID_RE.test(worldId)) {
      return jsonResponse(request, { ok: false, error: 'Invalid worldId format' }, 400);
    }

    const worldRow = await db.prepare(
      `SELECT world_id, owner_id, owner_name, name, seed, mode, is_public,
              realm_id, spawn_x, spawn_z, tile_count, updated_at
       FROM ov_map_worlds
       WHERE world_id = ?`
    ).bind(worldId).first();

    if (!worldRow) {
      return jsonResponse(request, { ok: false, error: 'Mapped world not found' }, 404);
    }

    const readable = await canReadWorld(db, worldRow, me);
    if (!readable) {
      return jsonResponse(request, {
        ok: false,
        private: true,
        error: 'This world map is private'
      }, 403);
    }

    const editable = await canWriteWorld(db, worldRow, me);

    // Tile manifest (lightweight coordinate list + bounds)
    const manifestRes = await db.prepare(
      `SELECT tx, tz, updated_at
       FROM ov_map_tiles
       WHERE world_id = ?
       ORDER BY tx ASC, tz ASC`
    ).bind(worldId).all();
    const manifestRows = rowsOf(manifestRes);

    let minTileX = null;
    let maxTileX = null;
    let minTileZ = null;
    let maxTileZ = null;
    const manifest = manifestRows.map((r) => {
      const tx = Number(r.tx) || 0;
      const tz = Number(r.tz) || 0;
      if (minTileX === null || tx < minTileX) minTileX = tx;
      if (maxTileX === null || tx > maxTileX) maxTileX = tx;
      if (minTileZ === null || tz < minTileZ) minTileZ = tz;
      if (maxTileZ === null || tz > maxTileZ) maxTileZ = tz;
      return { tx, tz, updatedAt: Number(r.updated_at) || 0 };
    });

    const manifestOnly = url.searchParams.get('manifestOnly') === '1';
    const hasViewport =
      url.searchParams.has('minTx') ||
      url.searchParams.has('maxTx') ||
      url.searchParams.has('minTz') ||
      url.searchParams.has('maxTz');

    let tiles = [];
    if (!manifestOnly) {
      if (hasViewport) {
        const minTx = parseStrictInt(url.searchParams.get('minTx'), -100000, 100000);
        const maxTx = parseStrictInt(url.searchParams.get('maxTx'), -100000, 100000);
        const minTz = parseStrictInt(url.searchParams.get('minTz'), -100000, 100000);
        const maxTz = parseStrictInt(url.searchParams.get('maxTz'), -100000, 100000);
        if (minTx === null || maxTx === null || minTz === null || maxTz === null || minTx > maxTx || minTz > maxTz) {
          return jsonResponse(request, {
            ok: false,
            error: 'Invalid viewport bounds (minTx, maxTx, minTz, maxTz must be valid integers)'
          }, 400);
        }
        const tileRes = await db.prepare(
          `SELECT tx, tz, surface_b64, height_b64, biome_b64, updated_at
           FROM ov_map_tiles
           WHERE world_id = ? AND tx >= ? AND tx <= ? AND tz >= ? AND tz <= ?
           ORDER BY updated_at DESC
           LIMIT 128`
        ).bind(worldId, minTx, maxTx, minTz, maxTz).all();
        tiles = rowsOf(tileRes).map(formatTileRow);
      } else {
        const tileRes = await db.prepare(
          `SELECT tx, tz, surface_b64, height_b64, biome_b64, updated_at
           FROM ov_map_tiles
           WHERE world_id = ?
           ORDER BY updated_at DESC
           LIMIT 128`
        ).bind(worldId).all();
        tiles = rowsOf(tileRes).map(formatTileRow);
      }
    }

    const markerRes = await db.prepare(
      `SELECT id, world_id, author_id, label, icon, x, y, z, color, created_at
       FROM ov_map_markers
       WHERE world_id = ?
       ORDER BY created_at ASC`
    ).bind(worldId).all();
    const markers = rowsOf(markerRes).map(formatMarkerRow);

    const pinCutoff = now - PIN_TTL_MS;
    const pinRes = await db.prepare(
      `SELECT world_id, user_id, username, x, y, z, yaw, dimension, updated_at
       FROM ov_map_pins
       WHERE world_id = ? AND updated_at >= ?
       ORDER BY updated_at DESC`
    ).bind(worldId, pinCutoff).all();
    const pins = rowsOf(pinRes).map(formatPinRow);

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      authenticated: Boolean(me),
      user: me ? { id: me.id, username: me.username } : null,
      canEdit: editable,
      world: formatWorldRow(worldRow),
      bounds: manifest.length > 0
        ? { minTx: minTileX, maxTx: maxTileX, minTz: minTileZ, maxTz: maxTileZ }
        : null,
      manifest,
      tiles,
      maxTilesPerQuery: MAX_TILES_PER_QUERY,
      markers,
      pins,
      pinTtlMs: PIN_TTL_MS,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/worldmap GET]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function POST(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }

  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body;
  try {
    const text = await request.text();
    const byteLen = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text || '').length : (text || '').length;
    if (byteLen > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    body = text && text.trim()
      ? JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v))
      : null;
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(request, { ok: false, error: 'Request body must be a JSON object' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const action = String(body.action || '').trim().toLowerCase();

    // -------------------------------------------------------------------------
    // Action 1: register_world
    // -------------------------------------------------------------------------
    if (action === 'register_world') {
      const rawId = body.worldId !== undefined ? body.worldId : body.world_id;
      const worldId = rawId !== undefined && rawId !== null && String(rawId).trim() !== ''
        ? String(rawId).trim()
        : `map_${randomHex(10)}`;

      if (!WORLD_ID_RE.test(worldId)) {
        return jsonResponse(request, {
          ok: false,
          error: 'worldId must be 1-64 characters using letters, numbers, underscores, or hyphens'
        }, 400);
      }

      const rawRealm = body.realmId !== undefined ? body.realmId : (body.realm_id !== undefined ? body.realm_id : '');
      const realmId = String(rawRealm || '').trim();
      if (!REALM_ID_RE.test(realmId)) {
        return jsonResponse(request, { ok: false, error: 'Invalid realmId format' }, 400);
      }

      const existing = await db.prepare(
        `SELECT world_id, owner_id, owner_name, name, seed, mode, is_public,
                realm_id, spawn_x, spawn_z, tile_count, updated_at
         FROM ov_map_worlds
         WHERE world_id = ?`
      ).bind(worldId).first();

      if (existing && existing.owner_id !== me.id) {
        return jsonResponse(request, { ok: false, error: 'Only the world owner can modify this world map' }, 403);
      }

      const name = cleanText(body.name, 80, existing ? existing.name : 'OpenVoxel World');
      const seed = normalizeSeed(body.seed, existing ? Number(existing.seed) : 1);
      const mode = normalizeMode(body.mode, existing ? existing.mode : 'default');
      const rawPublic = body.isPublic !== undefined ? body.isPublic : body.is_public;
      const isPublic = normalizeBoolFlag(rawPublic, existing ? Number(existing.is_public) : 1);
      const spawnX = clampInt(
        body.spawnX !== undefined ? body.spawnX : body.spawn_x,
        -30000000,
        30000000,
        existing ? Number(existing.spawn_x) : 0
      );
      const spawnZ = clampInt(
        body.spawnZ !== undefined ? body.spawnZ : body.spawn_z,
        -30000000,
        30000000,
        existing ? Number(existing.spawn_z) : 0
      );
      const finalRealmId = (body.realmId !== undefined || body.realm_id !== undefined)
        ? realmId
        : (existing ? (existing.realm_id || '') : '');

      // Verify realm membership when linking a world map to a realm
      if (finalRealmId && (!existing || existing.realm_id !== finalRealmId)) {
        const isMember = await isRealmMember(db, finalRealmId, me.id);
        if (!isMember) {
          return jsonResponse(request, {
            ok: false,
            error: 'You must be a member of the specified realm to link a world map'
          }, 403);
        }
      }

      if (existing) {
        await db.prepare(
          `UPDATE ov_map_worlds
           SET owner_name = ?, name = ?, seed = ?, mode = ?, is_public = ?,
               realm_id = ?, spawn_x = ?, spawn_z = ?, updated_at = ?
           WHERE world_id = ? AND owner_id = ?`
        ).bind(
          me.username,
          name,
          seed,
          mode,
          isPublic,
          finalRealmId,
          spawnX,
          spawnZ,
          now,
          worldId,
          me.id
        ).run();

        const updatedWorld = formatWorldRow({
          world_id: worldId,
          owner_id: me.id,
          owner_name: me.username,
          name,
          seed,
          mode,
          is_public: isPublic,
          realm_id: finalRealmId,
          spawn_x: spawnX,
          spawn_z: spawnZ,
          tile_count: Number(existing.tile_count) || 0,
          updated_at: now
        });

        return jsonResponse(request, {
          ok: true,
          updated: true,
          world: updatedWorld,
          serverTime: now
        }, 200);
      }

      const ownedCountRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_map_worlds WHERE owner_id = ?'
      ).bind(me.id).first();
      const ownedCount = Number(ownedCountRow && ownedCountRow.cnt) || 0;
      if (ownedCount >= MAX_WORLDS_PER_OWNER) {
        return jsonResponse(request, {
          ok: false,
          code: 'QUOTA_EXCEEDED',
          error: `Maximum ${MAX_WORLDS_PER_OWNER} mapped worlds per account reached`
        }, 403);
      }

      await db.prepare(
        `INSERT INTO ov_map_worlds (
          world_id, owner_id, owner_name, name, seed, mode, is_public,
          realm_id, spawn_x, spawn_z, tile_count, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        worldId,
        me.id,
        me.username,
        name,
        seed,
        mode,
        isPublic,
        finalRealmId,
        spawnX,
        spawnZ,
        0,
        now
      ).run();

      const createdWorld = formatWorldRow({
        world_id: worldId,
        owner_id: me.id,
        owner_name: me.username,
        name,
        seed,
        mode,
        is_public: isPublic,
        realm_id: finalRealmId,
        spawn_x: spawnX,
        spawn_z: spawnZ,
        tile_count: 0,
        updated_at: now
      });

      return jsonResponse(request, {
        ok: true,
        created: true,
        world: createdWorld,
        serverTime: now
      }, 201);
    }

    // All remaining actions require a valid worldId
    const rawWorldId = body.worldId !== undefined ? body.worldId : body.world_id;
    const worldId = String(rawWorldId || '').trim();
    if (!WORLD_ID_RE.test(worldId)) {
      return jsonResponse(request, { ok: false, error: 'Valid worldId is required' }, 400);
    }

    const worldRow = await db.prepare(
      `SELECT world_id, owner_id, owner_name, name, seed, mode, is_public,
              realm_id, spawn_x, spawn_z, tile_count, updated_at
       FROM ov_map_worlds
       WHERE world_id = ?`
    ).bind(worldId).first();

    if (!worldRow) {
      return jsonResponse(request, { ok: false, error: 'Mapped world not found' }, 404);
    }

    // -------------------------------------------------------------------------
    // Action 2: upload_tiles
    // -------------------------------------------------------------------------
    if (action === 'upload_tiles') {
      const allowed = await canWriteWorld(db, worldRow, me);
      if (!allowed) {
        return jsonResponse(request, { ok: false, error: 'Not authorized to upload tiles to this world' }, 403);
      }

      const tiles = body.tiles;
      if (!Array.isArray(tiles) || tiles.length === 0) {
        return jsonResponse(request, { ok: false, error: 'tiles must be a non-empty array' }, 400);
      }
      if (tiles.length > MAX_TILES_PER_BATCH) {
        return jsonResponse(request, {
          ok: false,
          error: `At most ${MAX_TILES_PER_BATCH} tiles may be uploaded per batch`
        }, 400);
      }

      const validated = [];
      for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i];
        if (!t || typeof t !== 'object') {
          return jsonResponse(request, { ok: false, error: `Tile at index ${i} must be an object` }, 400);
        }
        const tx = parseStrictInt(t.tx, -100000, 100000);
        const tz = parseStrictInt(t.tz, -100000, 100000);
        if (tx === null || tz === null) {
          return jsonResponse(request, { ok: false, error: `Tile at index ${i} has invalid tx/tz coordinates` }, 400);
        }
        const surfCheck = validateBase64Field(
          t.surface_b64 !== undefined ? t.surface_b64 : t.surfaceB64,
          MAX_SURFACE_B64_LEN,
          false
        );
        if (!surfCheck.ok) {
          return jsonResponse(request, { ok: false, error: `Tile ${i} surface_b64: ${surfCheck.error}` }, surfCheck.status || 400);
        }
        const heightCheck = validateBase64Field(
          t.height_b64 !== undefined ? t.height_b64 : t.heightB64,
          MAX_HEIGHT_B64_LEN,
          false
        );
        if (!heightCheck.ok) {
          return jsonResponse(request, { ok: false, error: `Tile ${i} height_b64: ${heightCheck.error}` }, heightCheck.status || 400);
        }
        const biomeCheck = validateBase64Field(
          t.biome_b64 !== undefined ? t.biome_b64 : t.biomeB64,
          MAX_BIOME_B64_LEN,
          true
        );
        if (!biomeCheck.ok) {
          return jsonResponse(request, { ok: false, error: `Tile ${i} biome_b64: ${biomeCheck.error}` }, biomeCheck.status || 400);
        }
        validated.push({
          tx,
          tz,
          surface_b64: surfCheck.value,
          height_b64: heightCheck.value,
          biome_b64: biomeCheck.value
        });
      }

      await Promise.all(validated.map((t) => db.prepare(
        `INSERT INTO ov_map_tiles (
          world_id, tx, tz, surface_b64, height_b64, biome_b64, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          surface_b64 = VALUES(surface_b64),
          height_b64 = VALUES(height_b64),
          biome_b64 = VALUES(biome_b64),
          updated_at = VALUES(updated_at)`
      ).bind(
        worldId,
        t.tx,
        t.tz,
        t.surface_b64,
        t.height_b64,
        t.biome_b64,
        now
      ).run()));

      const countRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_map_tiles WHERE world_id = ?'
      ).bind(worldId).first();
      const tileCount = Number(countRow && countRow.cnt) || 0;

      await db.prepare(
        'UPDATE ov_map_worlds SET tile_count = ?, updated_at = ? WHERE world_id = ?'
      ).bind(tileCount, now, worldId).run();

      return jsonResponse(request, {
        ok: true,
        worldId,
        uploaded: validated.length,
        tileCount,
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Action 3: upsert_marker
    // -------------------------------------------------------------------------
    if (action === 'upsert_marker') {
      const allowed = await canWriteWorld(db, worldRow, me);
      if (!allowed) {
        return jsonResponse(request, { ok: false, error: 'Not authorized to edit markers on this world' }, 403);
      }

      const label = cleanText(body.label, 48, '');
      if (!label) {
        return jsonResponse(request, { ok: false, error: 'Marker label is required (1-48 characters)' }, 400);
      }

      const icon = String(body.icon || 'pin').trim().toLowerCase();
      if (!VALID_MARKER_ICONS.has(icon)) {
        return jsonResponse(request, {
          ok: false,
          error: 'Marker icon must be one of: home, village, portal, castle, mine, pin'
        }, 400);
      }

      const color = String(body.color || '#ffd54f').trim();
      if (!HEX_COLOR_RE.test(color)) {
        return jsonResponse(request, { ok: false, error: 'Marker color must be a valid #RRGGBB hex color' }, 400);
      }

      const x = parseStrictInt(body.x, -30000000, 30000000);
      const y = parseStrictInt(body.y !== undefined ? body.y : 64, -64, 512);
      const z = parseStrictInt(body.z, -30000000, 30000000);
      if (x === null || y === null || z === null) {
        return jsonResponse(request, { ok: false, error: 'Marker x, y, z must be valid integer coordinates' }, 400);
      }

      const rawMarkerId = body.id !== undefined && body.id !== null ? String(body.id).trim() : '';
      if (rawMarkerId && !MARKER_ID_RE.test(rawMarkerId)) {
        return jsonResponse(request, { ok: false, error: 'Invalid marker id format' }, 400);
      }
      const markerId = rawMarkerId || `mk_${randomHex(10)}`;

      const existingMarker = await db.prepare(
        'SELECT id, world_id, author_id, created_at FROM ov_map_markers WHERE id = ?'
      ).bind(markerId).first();

      if (existingMarker) {
        if (existingMarker.world_id !== worldId) {
          return jsonResponse(request, { ok: false, error: 'Marker belongs to a different world' }, 403);
        }
        await db.prepare(
          `UPDATE ov_map_markers
           SET label = ?, icon = ?, x = ?, y = ?, z = ?, color = ?
           WHERE id = ? AND world_id = ?`
        ).bind(label, icon, x, y, z, color, markerId, worldId).run();

        return jsonResponse(request, {
          ok: true,
          updated: true,
          marker: formatMarkerRow({
            id: markerId,
            world_id: worldId,
            author_id: existingMarker.author_id,
            label,
            icon,
            x,
            y,
            z,
            color,
            created_at: Number(existingMarker.created_at) || now
          }),
          serverTime: now
        }, 200);
      }

      const countRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_map_markers WHERE world_id = ?'
      ).bind(worldId).first();
      const markerCount = Number(countRow && countRow.cnt) || 0;
      if (markerCount >= MAX_MARKERS_PER_WORLD) {
        return jsonResponse(request, {
          ok: false,
          code: 'MARKER_LIMIT',
          error: `Marker limit reached (${MAX_MARKERS_PER_WORLD} max per world)`
        }, 400);
      }

      await db.prepare(
        `INSERT INTO ov_map_markers (
          id, world_id, author_id, label, icon, x, y, z, color, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(markerId, worldId, me.id, label, icon, x, y, z, color, now).run();

      return jsonResponse(request, {
        ok: true,
        created: true,
        marker: formatMarkerRow({
          id: markerId,
          world_id: worldId,
          author_id: me.id,
          label,
          icon,
          x,
          y,
          z,
          color,
          created_at: now
        }),
        serverTime: now
      }, 201);
    }

    // -------------------------------------------------------------------------
    // Action 4: delete_marker
    // -------------------------------------------------------------------------
    if (action === 'delete_marker') {
      const markerId = String(body.id || body.markerId || '').trim();
      if (!MARKER_ID_RE.test(markerId)) {
        return jsonResponse(request, { ok: false, error: 'Valid marker id is required' }, 400);
      }

      const existingMarker = await db.prepare(
        'SELECT id, world_id, author_id FROM ov_map_markers WHERE id = ? AND world_id = ?'
      ).bind(markerId, worldId).first();

      if (!existingMarker) {
        return jsonResponse(request, { ok: false, error: 'Marker not found' }, 404);
      }

      const allowed = (existingMarker.author_id === me.id) || (await canWriteWorld(db, worldRow, me));
      if (!allowed) {
        return jsonResponse(request, { ok: false, error: 'Not authorized to delete this marker' }, 403);
      }

      await db.prepare(
        'DELETE FROM ov_map_markers WHERE id = ? AND world_id = ?'
      ).bind(markerId, worldId).run();

      return jsonResponse(request, {
        ok: true,
        deleted: true,
        id: markerId,
        worldId,
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Action 5: heartbeat_pin
    // -------------------------------------------------------------------------
    if (action === 'heartbeat_pin') {
      const readable = await canReadWorld(db, worldRow, me);
      if (!readable) {
        return jsonResponse(request, { ok: false, error: 'Not authorized to share live pin in this world' }, 403);
      }

      if (!checkPinRateLimit(`${me.id}:${worldId}`, now)) {
        return jsonResponse(request, { ok: false, error: 'Live pin heartbeat rate limit exceeded' }, 429);
      }

      const x = parseFiniteNum(body.x, -30000000, 30000000);
      const y = parseFiniteNum(body.y !== undefined ? body.y : 64, -64, 512);
      const z = parseFiniteNum(body.z, -30000000, 30000000);
      if (x === null || y === null || z === null) {
        return jsonResponse(request, { ok: false, error: 'Invalid player coordinates' }, 400);
      }
      const rawYaw = parseFiniteNum(body.yaw !== undefined ? body.yaw : 0, -1000, 1000);
      const yaw = rawYaw === null ? 0 : rawYaw;
      const dimension = String(body.dimension || 'overworld').trim().toLowerCase();
      if (!VALID_DIMENSIONS.has(dimension)) {
        return jsonResponse(request, { ok: false, error: 'Dimension must be overworld, nether, or end' }, 400);
      }

      const roundedX = Math.round(x * 100) / 100;
      const roundedY = Math.round(y * 100) / 100;
      const roundedZ = Math.round(z * 100) / 100;
      const roundedYaw = Math.round(yaw * 1000) / 1000;

      await db.prepare(
        `INSERT INTO ov_map_pins (
          world_id, user_id, username, x, y, z, yaw, dimension, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          username = VALUES(username),
          x = VALUES(x),
          y = VALUES(y),
          z = VALUES(z),
          yaw = VALUES(yaw),
          dimension = VALUES(dimension),
          updated_at = VALUES(updated_at)`
      ).bind(
        worldId,
        me.id,
        me.username,
        roundedX,
        roundedY,
        roundedZ,
        roundedYaw,
        dimension,
        now
      ).run();

      // Opportunistic cleanup of old stale pins
      await db.prepare(
        'DELETE FROM ov_map_pins WHERE world_id = ? AND updated_at < ?'
      ).bind(worldId, now - PIN_STALE_PURGE_MS).run();

      return jsonResponse(request, {
        ok: true,
        pin: formatPinRow({
          world_id: worldId,
          user_id: me.id,
          username: me.username,
          x: roundedX,
          y: roundedY,
          z: roundedZ,
          yaw: roundedYaw,
          dimension,
          updated_at: now
        }),
        serverTime: now
      }, 200);
    }

    return jsonResponse(request, {
      ok: false,
      error: 'Unknown action. Expected: register_world, upload_tiles, upsert_marker, delete_marker, heartbeat_pin'
    }, 400);
  } catch (err) {
    console.error('[api/worldmap POST]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function PUT(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed' }, 405, {
    Allow: 'GET, POST, OPTIONS'
  });
}

export async function DELETE(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed' }, 405, {
    Allow: 'GET, POST, OPTIONS'
  });
}
