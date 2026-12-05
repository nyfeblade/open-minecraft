// Spacefast Function: /api/realms/:id
// Single-Realm fetch (with stale host lease expiry, snapshot retrieval, incremental delta replay),
// atomic host-handoff lease management, delta persistence, checkpoint compaction, owner member
// management, and Realm deletion backed by env.DB (MySQL) and optional env.STORAGE.

const SESSION_COOKIE_NAME = 'ov_session';
const HOST_LEASE_TTL_MS = 45 * 1000; // 45s stale host lease expiration (matches 15s heartbeat + 429 backoff margin)
const MAX_SNAPSHOT_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MiB snapshot cap
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB outer JSON envelope cap
const MAX_DELTAS_BYTES = 131072; // 128 KB per append_deltas batch
const MAX_DELTAS_PER_BATCH = 256;
const MAX_CONTROL_BODY_BYTES = 32768; // 32 KB for non-snapshot/non-delta actions
const DEFAULT_MAX_PLAYERS = 8;
const MAX_ALLOWED_PLAYERS = 32;
const REALM_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVITE_CODE_LEN = 12;

const VALID_VISIBILITIES = new Set(['private', 'friends', 'public']);
const VALID_MODES = new Set(['survival', 'creative', 'adventure', 'hardcore', 'spectator']);
const VALID_ENCODINGS = new Set(['json', 'rle-json', 'gzip-b64']);
const VALID_MEMBER_ROLES = new Set(['member', 'visitor']);
const VALID_DIMENSIONS = new Set(['overworld', 'nether', 'end']);
const VALID_OP_TYPES = new Set(['block', 'entity', 'chest', 'sign', 'time', 'weather', 'meta']);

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

// ---------------------------------------------------------------------------
// CORS, CSRF & Security Helpers
// ---------------------------------------------------------------------------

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
  const origin = request && request.headers
    ? (request.headers.get('Origin') || request.headers.get('origin'))
    : null;
  const headers = {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Realm-Lease-Token',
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

function getStorage(context) {
  const st = context && context.env && context.env.STORAGE ? context.env.STORAGE : null;
  if (!st || typeof st.upload !== 'function' || typeof st.get !== 'function') return null;
  return st;
}

function extractRealmId(request, context) {
  let raw = context && context.params && context.params.id ? context.params.id : '';
  if (!raw) {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length >= 3 && parts[parts.length - 2] === 'realms') {
        raw = decodeURIComponent(parts[parts.length - 1]);
      } else {
        raw = decodeURIComponent(parts[parts.length - 1] || '');
      }
    } catch (_) {
      raw = '';
    }
  }
  const id = String(raw || '').trim();
  if (!REALM_ID_RE.test(id)) return null;
  return id;
}

// ---------------------------------------------------------------------------
// Crypto, Parsing & Validation Helpers
// ---------------------------------------------------------------------------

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

function randomHex(byteLength) {
  return bytesToHex(randomBytes(byteLength));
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

function generateLeaseToken() {
  return `rl_${randomHex(32)}`;
}

function generateInviteCode() {
  const bytes = randomBytes(INVITE_CODE_LEN);
  let raw = '';
  for (let i = 0; i < INVITE_CODE_LEN; i++) {
    raw += INVITE_ALPHABET[bytes[i] & 31];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length;
}

function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw, (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return undefined;
      }
      return value;
    });
  } catch (_) {
    return fallback;
  }
}

function cleanText(val, maxLen, fallback = '') {
  const s = String(val == null ? '' : val)
    .replace(/[\r\n\t\x00-\x1f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function clampInt(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return '';
  const code = raw.trim().toUpperCase();
  return ROOM_CODE_RE.test(code) ? code : '';
}

function normalizeMode(val, fallback = 'survival') {
  const s = String(val == null ? '' : val).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return VALID_MODES.has(s) ? s : fallback;
}

function normalizeVisibility(val, fallback = 'private') {
  const s = String(val == null ? '' : val).trim().toLowerCase();
  return VALID_VISIBILITIES.has(s) ? s : fallback;
}

function normalizeEncoding(val, fallback = 'rle-json') {
  const s = String(val == null ? '' : val).trim().toLowerCase();
  return VALID_ENCODINGS.has(s) ? s : fallback;
}

function rowsOf(res) {
  if (Array.isArray(res && res.results)) return res.results;
  if (Array.isArray(res)) return res;
  return [];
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
    if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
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

function extractLeaseToken(request, body) {
  if (request && request.headers) {
    const hdr = request.headers.get('X-Realm-Lease-Token') || request.headers.get('x-realm-lease-token');
    if (hdr && typeof hdr === 'string' && hdr.trim()) {
      return hdr.trim().slice(0, 128);
    }
  }
  if (body && typeof body === 'object') {
    const raw = body.hostLeaseToken || body.leaseToken;
    if (raw && typeof raw === 'string' && raw.trim()) {
      return raw.trim().slice(0, 128);
    }
  }
  return '';
}

function serializeSnapshot(raw) {
  if (raw === undefined || raw === null) {
    return { ok: false, status: 400, error: 'Snapshot payload is required' };
  }
  let serialized;
  if (typeof raw === 'string') {
    serialized = raw;
  } else if (typeof raw === 'object') {
    try {
      serialized = JSON.stringify(raw);
    } catch (_) {
      return { ok: false, status: 400, error: 'Snapshot could not be serialized as JSON' };
    }
  } else {
    return { ok: false, status: 400, error: 'Snapshot must be a string or JSON object' };
  }
  if (!serialized || serialized.length === 0) {
    return { ok: false, status: 400, error: 'Snapshot cannot be empty' };
  }
  const byteLen = utf8ByteLength(serialized);
  if (byteLen > MAX_SNAPSHOT_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Snapshot exceeds 4.5 MiB limit (${byteLen} bytes)`
    };
  }
  return { ok: true, value: serialized, bytes: byteLen };
}

function sanitizeJsonData(val, depth = 0) {
  if (depth > 6) return null;
  if (val === null || val === undefined) return null;
  if (typeof val === 'boolean' || typeof val === 'string') {
    return typeof val === 'string' ? val.slice(0, 2048) : val;
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (Array.isArray(val)) {
    const out = [];
    const cap = Math.min(val.length, 64);
    for (let i = 0; i < cap; i++) {
      out.push(sanitizeJsonData(val[i], depth + 1));
    }
    return out;
  }
  if (typeof val === 'object') {
    const out = {};
    const keys = Object.keys(val);
    const cap = Math.min(keys.length, 32);
    for (let i = 0; i < cap; i++) {
      const k = keys[i];
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k.slice(0, 64)] = sanitizeJsonData(val[k], depth + 1);
    }
    return out;
  }
  return null;
}

function validateDeltaOps(rawOps) {
  if (!Array.isArray(rawOps) || rawOps.length === 0) {
    return { ok: false, status: 400, error: 'ops must be a non-empty array' };
  }
  if (rawOps.length > MAX_DELTAS_PER_BATCH) {
    return {
      ok: false,
      status: 400,
      error: `Delta batch exceeds max ${MAX_DELTAS_PER_BATCH} operations`
    };
  }

  const cleaned = [];
  for (let i = 0; i < rawOps.length; i++) {
    const op = rawOps[i];
    if (!op || typeof op !== 'object' || Array.isArray(op)) {
      return { ok: false, status: 400, error: `Delta op at index ${i} must be an object` };
    }
    const rawType = typeof op.type === 'string'
      ? op.type.trim().toLowerCase()
      : (op.x !== undefined && op.y !== undefined && op.z !== undefined ? 'block' : '');
    if (!VALID_OP_TYPES.has(rawType)) {
      return { ok: false, status: 400, error: `Unsupported delta op type at index ${i}` };
    }

    if (rawType === 'block') {
      const x = Number(op.x);
      const y = Number(op.y);
      const z = Number(op.z);
      const id = Number(op.id);
      if (
        !Number.isInteger(x) || x < -30000000 || x > 30000000 ||
        !Number.isInteger(y) || y < -128 || y > 512 ||
        !Number.isInteger(z) || z < -30000000 || z > 30000000 ||
        !Number.isInteger(id) || id < 0 || id > 4095
      ) {
        return { ok: false, status: 400, error: `Invalid block coordinates or id at index ${i}` };
      }
      const dimRaw = typeof op.dim === 'string' ? op.dim.trim().toLowerCase() : 'overworld';
      const dim = VALID_DIMENSIONS.has(dimRaw) ? dimRaw : 'overworld';
      const meta = op.meta !== undefined ? clampInt(op.meta, 0, 255, 0) : 0;
      const entry = { type: 'block', dim, x, y, z, id, meta };
      if (op.ts !== undefined && Number.isFinite(Number(op.ts))) {
        entry.ts = Math.floor(Number(op.ts));
      }
      cleaned.push(entry);
    } else if (rawType === 'entity') {
      const action = cleanText(op.action, 24, 'upsert').toLowerCase();
      const entityId = cleanText(op.entityId || op.id, 64, '');
      const kind = cleanText(op.kind, 32, '');
      if (!entityId && !kind) {
        return { ok: false, status: 400, error: `Entity op at index ${i} requires entityId or kind` };
      }
      cleaned.push({
        type: 'entity',
        action,
        entityId,
        kind,
        dim: VALID_DIMENSIONS.has(String(op.dim || '').toLowerCase()) ? String(op.dim).toLowerCase() : 'overworld',
        data: sanitizeJsonData(op.data)
      });
    } else {
      cleaned.push({
        type: rawType,
        dim: VALID_DIMENSIONS.has(String(op.dim || '').toLowerCase()) ? String(op.dim).toLowerCase() : 'overworld',
        x: op.x !== undefined && Number.isInteger(Number(op.x)) ? Number(op.x) : undefined,
        y: op.y !== undefined && Number.isInteger(Number(op.y)) ? Number(op.y) : undefined,
        z: op.z !== undefined && Number.isInteger(Number(op.z)) ? Number(op.z) : undefined,
        data: sanitizeJsonData(op.data !== undefined ? op.data : op.value)
      });
    }
  }

  const serialized = JSON.stringify(cleaned);
  if (utf8ByteLength(serialized) > MAX_DELTAS_BYTES) {
    return { ok: false, status: 413, error: 'Delta batch exceeds 128 KB size limit' };
  }
  return { ok: true, ops: cleaned, serialized };
}

// ---------------------------------------------------------------------------
// Storage Helpers (env.STORAGE with seamless MySQL base_blob fallback)
// ---------------------------------------------------------------------------

async function storeSnapshotPayload(storage, serialized) {
  if (!serialized) {
    return { baseStorageId: '', baseBlob: '' };
  }
  if (storage) {
    try {
      const blob = typeof Blob !== 'undefined'
        ? new Blob([serialized], { type: 'application/json' })
        : serialized;
      const res = await storage.upload(blob, { public: false });
      const id = typeof res === 'string'
        ? res
        : (res && (res.id || res.objectId || res.key || res.storageId)) || '';
      if (id && typeof id === 'string') {
        return { baseStorageId: id.slice(0, 128), baseBlob: '' };
      }
    } catch (err) {
      console.error('[api/realms/:id storage upload fallback]', err && err.message ? err.message : err);
    }
  }
  return { baseStorageId: '', baseBlob: serialized };
}

async function readSnapshotPayload(storage, realm) {
  if (realm.base_storage_id && storage) {
    try {
      const obj = await storage.get(realm.base_storage_id);
      if (obj !== null && obj !== undefined) {
        if (typeof obj === 'string') return obj;
        if (typeof obj.text === 'function') return await obj.text();
        if (typeof obj.arrayBuffer === 'function') {
          const buf = await obj.arrayBuffer();
          return new TextDecoder('utf-8').decode(new Uint8Array(buf));
        }
        if (obj instanceof Uint8Array || ArrayBuffer.isView(obj)) {
          return new TextDecoder('utf-8').decode(obj);
        }
        if (obj instanceof ArrayBuffer) {
          return new TextDecoder('utf-8').decode(new Uint8Array(obj));
        }
        if (typeof obj.data === 'string') return obj.data;
        if (obj.body && typeof obj.body === 'string') return obj.body;
      }
    } catch (err) {
      console.error('[api/realms/:id storage get error]', err && err.message ? err.message : err);
    }
  }
  return realm.base_blob || '';
}

async function deleteStorageObject(storage, storageId) {
  if (!storage || !storageId || typeof storage.delete !== 'function') return;
  try {
    await storage.delete(storageId);
  } catch (err) {
    console.error('[api/realms/:id storage delete error]', err && err.message ? err.message : err);
  }
}

// ---------------------------------------------------------------------------
// MySQL Schema Auto-Initialization
// ---------------------------------------------------------------------------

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
    `CREATE TABLE IF NOT EXISTS ov_friends (
      user_id VARCHAR(64) NOT NULL,
      friend_id VARCHAR(64) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'accepted',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, friend_id),
      INDEX idx_ov_friends_friend (friend_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_blocked_users (
      user_id VARCHAR(64) NOT NULL,
      blocked_user_id VARCHAR(64) NOT NULL,
      blocked_username VARCHAR(32) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, blocked_user_id),
      INDEX idx_ov_block_blocked (blocked_user_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_realms (
      id VARCHAR(48) NOT NULL,
      name VARCHAR(80) NOT NULL,
      seed BIGINT NOT NULL,
      mode VARCHAR(24) NOT NULL DEFAULT 'survival',
      owner_id VARCHAR(64) NOT NULL,
      owner_name VARCHAR(32) NOT NULL,
      visibility VARCHAR(16) NOT NULL DEFAULT 'private',
      invite_code VARCHAR(32) NOT NULL,
      base_storage_id VARCHAR(128) NOT NULL DEFAULT '',
      base_blob MEDIUMTEXT,
      base_encoding VARCHAR(16) NOT NULL DEFAULT 'rle-json',
      base_version INT NOT NULL DEFAULT 1,
      current_host_id VARCHAR(64) NOT NULL DEFAULT '',
      current_host_name VARCHAR(32) NOT NULL DEFAULT '',
      host_lease_token_hash VARCHAR(128) NOT NULL DEFAULT '',
      host_room_code VARCHAR(16) NOT NULL DEFAULT '',
      host_heartbeat_at BIGINT NOT NULL DEFAULT 0,
      player_count INT NOT NULL DEFAULT 0,
      max_players INT NOT NULL DEFAULT 8,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_ov_realms_invite_code (invite_code),
      INDEX idx_ov_realms_owner (owner_id),
      INDEX idx_ov_realms_visibility (visibility, updated_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_realm_members (
      realm_id VARCHAR(48) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      username VARCHAR(32) NOT NULL,
      role VARCHAR(16) NOT NULL DEFAULT 'member',
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (realm_id, user_id),
      INDEX idx_ov_realm_members_user (user_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_realm_deltas (
      seq BIGINT AUTO_INCREMENT PRIMARY KEY,
      realm_id VARCHAR(48) NOT NULL,
      author_id VARCHAR(64) NOT NULL,
      ops_json MEDIUMTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      INDEX idx_ov_realm_deltas_realm_seq (realm_id, seq)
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
    'SELECT id, username, friend_code FROM ov_users WHERE id = ?'
  ).bind(sess.user_id).first();
}

async function loadRealmById(db, realmId) {
  return db.prepare(
    `SELECT id, name, seed, mode, owner_id, owner_name, visibility, invite_code,
            base_storage_id, base_blob, base_encoding, base_version,
            current_host_id, current_host_name, host_lease_token_hash, host_room_code,
            host_heartbeat_at, player_count, max_players, created_at, updated_at
     FROM ov_realms
     WHERE id = ?`
  ).bind(realmId).first();
}

async function loadMembers(db, realmId) {
  const res = await db.prepare(
    `SELECT user_id, username, role, joined_at
     FROM ov_realm_members
     WHERE realm_id = ?
     ORDER BY joined_at ASC`
  ).bind(realmId).all();
  return rowsOf(res).map((m) => ({
    userId: m.user_id,
    username: m.username,
    role: m.role || 'member',
    joinedAt: Number(m.joined_at) || 0
  }));
}

async function resolveUserRole(db, realm, me) {
  if (!me) return '';
  if (realm.owner_id === me.id) return 'owner';
  const row = await db.prepare(
    'SELECT role FROM ov_realm_members WHERE realm_id = ? AND user_id = ?'
  ).bind(realm.id, me.id).first();
  return row ? (row.role || 'member') : '';
}

function isLeaseFresh(realm, now) {
  if (!realm || !realm.current_host_id) return false;
  const hb = Number(realm.host_heartbeat_at) || 0;
  return hb > 0 && (now - hb) <= HOST_LEASE_TTL_MS;
}

async function expireStaleLeaseIfNeeded(db, realm, now) {
  if (!realm || !realm.current_host_id) return { expired: false, realm };
  if (isLeaseFresh(realm, now)) return { expired: false, realm };

  const prevHostId = realm.current_host_id;
  const prevHb = Number(realm.host_heartbeat_at) || 0;
  await db.prepare(
    `UPDATE ov_realms
     SET current_host_id = ?, current_host_name = ?, host_lease_token_hash = ?,
         host_room_code = ?, host_heartbeat_at = ?, player_count = ?
     WHERE id = ? AND current_host_id = ? AND host_heartbeat_at = ?`
  ).bind('', '', '', '', 0, 0, realm.id, prevHostId, prevHb).run();

  return {
    expired: true,
    realm: {
      ...realm,
      current_host_id: '',
      current_host_name: '',
      host_lease_token_hash: '',
      host_room_code: '',
      host_heartbeat_at: 0,
      player_count: 0
    }
  };
}

async function verifyActiveHostLease(realm, userId, rawToken, now) {
  if (!realm || !userId || !rawToken) return false;
  if (realm.current_host_id !== userId) return false;
  if (!realm.host_lease_token_hash) return false;
  if (!isLeaseFresh(realm, now)) return false;
  const providedHash = await sha256Hex(rawToken);
  return constantTimeEqual(realm.host_lease_token_hash, providedHash);
}

async function verifyHostTokenEvenIfStale(realm, userId, rawToken) {
  if (!realm || !userId || !rawToken) return false;
  if (realm.current_host_id !== userId) return false;
  if (!realm.host_lease_token_hash) return false;
  const providedHash = await sha256Hex(rawToken);
  return constantTimeEqual(realm.host_lease_token_hash, providedHash);
}

function buildHostStatus(realm, now) {
  const active = isLeaseFresh(realm, now);
  const hb = active ? Number(realm.host_heartbeat_at) : 0;
  return {
    active,
    hostId: active ? realm.current_host_id : '',
    hostName: active ? realm.current_host_name : '',
    roomCode: active ? (realm.host_room_code || '') : '',
    heartbeatAt: hb,
    leaseTtlMs: HOST_LEASE_TTL_MS,
    expiresInMs: active ? Math.max(0, HOST_LEASE_TTL_MS - (now - hb)) : 0,
    playerCount: active ? (Number(realm.player_count) || 0) : 0
  };
}

function formatRealmPublic(realm, now, role) {
  const host = buildHostStatus(realm, now);
  const seedInt = (Number(realm.seed) || 0) | 0;
  const out = {
    id: realm.id,
    name: realm.name,
    seed: seedInt,
    seedInt,
    mode: realm.mode || 'survival',
    gameMode: realm.mode || 'survival',
    worldMode: realm.world_mode || 'default',
    ownerId: realm.owner_id,
    ownerName: realm.owner_name,
    visibility: realm.visibility || 'private',
    baseVersion: Number(realm.base_version) || 1,
    baseEncoding: realm.base_encoding || 'rle-json',
    storageBacked: Boolean(realm.base_storage_id),
    hostActive: host.active,
    currentHostId: host.hostId,
    currentHostName: host.hostName,
    hostRoomCode: host.roomCode,
    hostHeartbeatAt: host.heartbeatAt,
    playerCount: host.playerCount,
    maxPlayers: clampInt(realm.max_players, 2, MAX_ALLOWED_PLAYERS, DEFAULT_MAX_PLAYERS),
    myRole: role || (realm.visibility === 'public' ? 'visitor' : ''),
    createdAt: Number(realm.created_at) || 0,
    updatedAt: Number(realm.updated_at) || 0
  };
  // Never expose invite_code to non-members/visitors; never expose host_lease_token_hash to anyone
  if (role === 'owner' || role === 'member') {
    out.inviteCode = realm.invite_code;
  }
  return out;
}

async function insertDeltaBatch(db, realmId, authorId, serializedOps, now) {
  const runRes = await db.prepare(
    `INSERT INTO ov_realm_deltas (realm_id, author_id, ops_json, created_at)
     VALUES (?, ?, ?, ?)`
  ).bind(realmId, authorId, serializedOps, now).run();

  let seq = Number(
    (runRes && runRes.meta && (runRes.meta.last_row_id || runRes.meta.insertId)) ||
    (runRes && (runRes.lastInsertRowid || runRes.insertId)) ||
    0
  );
  if (!seq) {
    const maxRow = await db.prepare(
      'SELECT MAX(seq) AS max_seq FROM ov_realm_deltas WHERE realm_id = ? AND author_id = ?'
    ).bind(realmId, authorId).first();
    seq = Number(maxRow && (maxRow.max_seq ?? maxRow['MAX(seq)'])) || 1;
  }
  return seq;
}

// ---------------------------------------------------------------------------
// Route Handlers
// ---------------------------------------------------------------------------

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  const storage = getStorage(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  const realmId = extractRealmId(request, context);
  if (!realmId) {
    return jsonResponse(request, { ok: false, error: 'Invalid realm id' }, 400);
  }

  try {
    await ensureSchema(db);
    let realm = await loadRealmById(db, realmId);
    if (!realm) {
      return jsonResponse(request, { ok: false, error: 'Realm not found' }, 404);
    }

    const me = await resolveAuthenticatedUser(request, db, now);

    // Block check if signed in
    if (me && me.id !== realm.owner_id) {
      const blocked = await db.prepare(
        'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
      ).bind(realm.owner_id, me.id).first();
      if (blocked) {
        return jsonResponse(request, { ok: false, error: 'Access to this Realm is restricted' }, 403);
      }
    }

    const role = await resolveUserRole(db, realm, me);
    const visibility = realm.visibility || 'private';

    if (visibility === 'private') {
      if (!me) {
        return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
      }
      if (!role) {
        return jsonResponse(request, { ok: false, error: 'You are not a member of this Realm' }, 403);
      }
    } else if (visibility === 'friends') {
      if (!me) {
        return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
      }
      if (!role) {
        const friendRow = await db.prepare(
          'SELECT user_id, status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
        ).bind(realm.owner_id, me.id).first();
        if (!friendRow || (friendRow.status && friendRow.status !== 'accepted')) {
          return jsonResponse(request, { ok: false, error: 'This Realm is visible to friends only' }, 403);
        }
      }
    }

    // Auto-expire stale host lease (> 25s old)
    const expiryRes = await expireStaleLeaseIfNeeded(db, realm, now);
    realm = expiryRes.realm;

    const url = new URL(request.url);
    const sinceSeqRaw = Number(url.searchParams.get('sinceSeq') || 0);
    const sinceSeq = Number.isFinite(sinceSeqRaw) && sinceSeqRaw > 0 ? Math.floor(sinceSeqRaw) : 0;
    const includeSnapshot = url.searchParams.get('includeSnapshot') !== '0';

    const members = await loadMembers(db, realmId);

    const deltaRes = await db.prepare(
      `SELECT seq, author_id, ops_json, created_at
       FROM ov_realm_deltas
       WHERE realm_id = ? AND seq > ?
       ORDER BY seq ASC
       LIMIT 500`
    ).bind(realmId, sinceSeq).all();

    const deltaRows = rowsOf(deltaRes);
    const deltas = [];
    let latestSeq = sinceSeq;
    for (let i = 0; i < deltaRows.length; i++) {
      const d = deltaRows[i];
      const seqNum = Number(d.seq) || 0;
      if (seqNum > latestSeq) latestSeq = seqNum;
      deltas.push({
        seq: seqNum,
        authorId: d.author_id,
        ops: safeJsonParse(d.ops_json, []),
        createdAt: Number(d.created_at) || 0
      });
    }

    let snapshotData;
    let hasSnapshot = Boolean(realm.base_storage_id || realm.base_blob);
    if (includeSnapshot) {
      snapshotData = await readSnapshotPayload(storage, realm);
      hasSnapshot = Boolean(snapshotData);
    }

    const effectiveRole = role || 'visitor';
    const host = buildHostStatus(realm, now);

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      realm: formatRealmPublic(realm, now, role),
      members,
      myRole: effectiveRole,
      host,
      leaseExpired: expiryRes.expired,
      snapshot: {
        version: Number(realm.base_version) || 1,
        encoding: realm.base_encoding || 'rle-json',
        storageBacked: Boolean(realm.base_storage_id),
        hasSnapshot,
        data: includeSnapshot ? snapshotData : undefined
      },
      deltas,
      latestSeq,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/realms/:id GET]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function POST(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }

  const db = getDb(context);
  const storage = getStorage(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  const realmId = extractRealmId(request, context);
  if (!realmId) {
    return jsonResponse(request, { ok: false, error: 'Invalid realm id' }, 400);
  }

  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body;
  let rawLen = 0;
  try {
    const text = await request.text();
    rawLen = text ? utf8ByteLength(text) : 0;
    if (rawLen > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    body = text && text.trim() ? safeJsonParse(text, null) : null;
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(request, { ok: false, error: 'Request body must be a JSON object' }, 400);
  }

  const action = cleanText(body.action, 24, '').toLowerCase();
  if (!action) {
    return jsonResponse(request, { ok: false, error: 'Missing action field' }, 400);
  }

  // Enforce tighter per-action payload caps
  if (action !== 'checkpoint' && action !== 'append_deltas' && action !== 'release_host' && rawLen > MAX_CONTROL_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    let realm = await loadRealmById(db, realmId);
    if (!realm) {
      return jsonResponse(request, { ok: false, error: 'Realm not found' }, 404);
    }

    if (me.id !== realm.owner_id) {
      const blocked = await db.prepare(
        'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
      ).bind(realm.owner_id, me.id).first();
      if (blocked) {
        return jsonResponse(request, { ok: false, error: 'Access to this Realm is restricted' }, 403);
      }
    }

    const myRole = await resolveUserRole(db, realm, me);
    const leaseToken = extractLeaseToken(request, body);

    // -------------------------------------------------------------------------
    // Action: claim_host — atomic host lease election (or renewal with valid token)
    // -------------------------------------------------------------------------
    if (action === 'claim_host') {
      if (myRole !== 'owner' && myRole !== 'member') {
        return jsonResponse(request, {
          ok: false,
          code: 'FORBIDDEN_HOST',
          error: 'Only Realm owners and members can host this Realm'
        }, 403);
      }

      const active = isLeaseFresh(realm, now);
      if (active) {
        const isValidSelfRenewal = await verifyActiveHostLease(realm, me.id, leaseToken, now);
        // Same authenticated user re-entering their own Realm after leave/reload cleanly reclaims lease
        const isSameAuthenticatedHost = Boolean(
          realm.current_host_id && String(realm.current_host_id) === String(me.id) && !leaseToken
        );
        if (!isValidSelfRenewal && !isSameAuthenticatedHost) {
          return jsonResponse(request, {
            ok: false,
            claimed: false,
            code: 'HOST_ACTIVE',
            error: 'Realm already has an active host',
            host: buildHostStatus(realm, now),
            serverTime: now
          }, 409);
        }
      }

      const prevHostId = realm.current_host_id || '';
      const prevHeartbeatAt = Number(realm.host_heartbeat_at) || 0;
      const newToken = generateLeaseToken();
      const newTokenHash = await sha256Hex(newToken);
      const roomCode = normalizeRoomCode(body.roomCode || body.hostRoomCode || '');
      const maxPlayers = clampInt(realm.max_players, 2, MAX_ALLOWED_PLAYERS, DEFAULT_MAX_PLAYERS);
      const playerCount = clampInt(body.playerCount, 1, maxPlayers, 1);

      await db.prepare(
        `UPDATE ov_realms
         SET current_host_id = ?, current_host_name = ?, host_lease_token_hash = ?,
             host_room_code = ?, host_heartbeat_at = ?, player_count = ?, updated_at = ?
         WHERE id = ? AND current_host_id = ? AND host_heartbeat_at = ?`
      ).bind(
        me.id,
        me.username,
        newTokenHash,
        roomCode,
        now,
        playerCount,
        now,
        realmId,
        prevHostId,
        prevHeartbeatAt
      ).run();

      // Verify atomic CAS win by reading back hash
      const fresh = await loadRealmById(db, realmId);
      if (!fresh || !constantTimeEqual(fresh.host_lease_token_hash || '', newTokenHash)) {
        return jsonResponse(request, {
          ok: false,
          claimed: false,
          code: 'HOST_RACE_LOST',
          error: 'Another member claimed host concurrently',
          host: fresh ? buildHostStatus(fresh, now) : null,
          serverTime: now
        }, 409);
      }

      return jsonResponse(request, {
        ok: true,
        action: 'claim_host',
        claimed: true,
        hostLeaseToken: newToken,
        host: buildHostStatus(fresh, now),
        realm: formatRealmPublic(fresh, now, myRole),
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Action: heartbeat — renew active host lease & player count
    // -------------------------------------------------------------------------
    if (action === 'heartbeat') {
      const validLease = await verifyActiveHostLease(realm, me.id, leaseToken, now);
      if (!validLease) {
        return jsonResponse(request, {
          ok: false,
          code: 'INVALID_LEASE',
          error: 'Valid active host lease token is required'
        }, 403);
      }

      const maxPlayers = clampInt(realm.max_players, 2, MAX_ALLOWED_PLAYERS, DEFAULT_MAX_PLAYERS);
      const nextCount = body.playerCount !== undefined
        ? clampInt(body.playerCount, 1, maxPlayers, Number(realm.player_count) || 1)
        : (Number(realm.player_count) || 1);
      const nextRoomCode = body.roomCode !== undefined || body.hostRoomCode !== undefined
        ? normalizeRoomCode(body.roomCode !== undefined ? body.roomCode : body.hostRoomCode)
        : (realm.host_room_code || '');

      await db.prepare(
        `UPDATE ov_realms
         SET host_heartbeat_at = ?, player_count = ?, host_room_code = ?, updated_at = ?
         WHERE id = ? AND host_lease_token_hash = ?`
      ).bind(now, nextCount, nextRoomCode, now, realmId, realm.host_lease_token_hash).run();

      const updated = {
        ...realm,
        host_heartbeat_at: now,
        player_count: nextCount,
        host_room_code: nextRoomCode,
        updated_at: now
      };

      return jsonResponse(request, {
        ok: true,
        action: 'heartbeat',
        host: buildHostStatus(updated, now),
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Action: release_host — flush final deltas & cleanly release host lease
    // -------------------------------------------------------------------------
    if (action === 'release_host') {
      const validToken = await verifyHostTokenEvenIfStale(realm, me.id, leaseToken);
      if (!validToken) {
        return jsonResponse(request, {
          ok: false,
          code: 'INVALID_LEASE',
          error: 'Valid host lease token is required to release host'
        }, 403);
      }

      let flushedSeq = 0;
      let flushedCount = 0;
      const finalOps = body.ops !== undefined ? body.ops : body.deltas;
      if (Array.isArray(finalOps) && finalOps.length > 0) {
        const check = validateDeltaOps(finalOps);
        if (!check.ok) {
          return jsonResponse(request, { ok: false, error: check.error }, check.status);
        }
        flushedSeq = await insertDeltaBatch(db, realmId, me.id, check.serialized, now);
        flushedCount = check.ops.length;
      }

      await db.prepare(
        `UPDATE ov_realms
         SET current_host_id = ?, current_host_name = ?, host_lease_token_hash = ?,
             host_room_code = ?, host_heartbeat_at = ?, player_count = ?, updated_at = ?
         WHERE id = ? AND host_lease_token_hash = ?`
      ).bind('', '', '', '', 0, 0, now, realmId, realm.host_lease_token_hash).run();

      return jsonResponse(request, {
        ok: true,
        action: 'release_host',
        released: true,
        flushedSeq,
        flushedCount,
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Action: append_deltas — persist validated block/entity edits (member/owner only)
    // -------------------------------------------------------------------------
    if (action === 'append_deltas') {
      if (myRole !== 'owner' && myRole !== 'member') {
        return jsonResponse(request, {
          ok: false,
          code: 'READ_ONLY_VISITOR',
          error: 'Visitors have read-only access and cannot modify this Realm'
        }, 403);
      }

      const rawOps = body.ops !== undefined ? body.ops : body.deltas;
      const check = validateDeltaOps(rawOps);
      if (!check.ok) {
        return jsonResponse(request, { ok: false, error: check.error }, check.status);
      }

      const seq = await insertDeltaBatch(db, realmId, me.id, check.serialized, now);
      await db.prepare('UPDATE ov_realms SET updated_at = ? WHERE id = ?').bind(now, realmId).run();

      return jsonResponse(request, {
        ok: true,
        action: 'append_deltas',
        seq,
        count: check.ops.length,
        serverTime: now
      }, 201);
    }

    // -------------------------------------------------------------------------
    // Action: checkpoint — store compacted base snapshot & prune deltas
    // -------------------------------------------------------------------------
    if (action === 'checkpoint') {
      const isOwner = myRole === 'owner';
      const isValidHost = await verifyActiveHostLease(realm, me.id, leaseToken, now);
      if (!isOwner && !isValidHost) {
        return jsonResponse(request, {
          ok: false,
          code: 'FORBIDDEN_CHECKPOINT',
          error: 'Checkpoint requires Realm owner or valid active host lease token'
        }, 403);
      }

      const rawSnapshot = body.snapshot !== undefined
        ? body.snapshot
        : (body.baseBlob !== undefined ? body.baseBlob : body.worldData);
      const snapCheck = serializeSnapshot(rawSnapshot);
      if (!snapCheck.ok) {
        return jsonResponse(request, { ok: false, error: snapCheck.error }, snapCheck.status);
      }

      const nextEncoding = normalizeEncoding(
        body.encoding !== undefined ? body.encoding : (body.baseEncoding || realm.base_encoding),
        'rle-json'
      );

      let pruneUpToSeq = Number(body.upToSeq || body.throughSeq || 0);
      if (!Number.isFinite(pruneUpToSeq) || pruneUpToSeq <= 0) {
        const maxRow = await db.prepare(
          'SELECT MAX(seq) AS max_seq FROM ov_realm_deltas WHERE realm_id = ?'
        ).bind(realmId).first();
        pruneUpToSeq = Number(maxRow && (maxRow.max_seq ?? maxRow['MAX(seq)'])) || 0;
      } else {
        pruneUpToSeq = Math.floor(pruneUpToSeq);
      }

      const oldStorageId = realm.base_storage_id || '';
      const { baseStorageId, baseBlob } = await storeSnapshotPayload(storage, snapCheck.value);
      const nextVersion = (Number(realm.base_version) || 1) + 1;

      await db.prepare(
        `UPDATE ov_realms
         SET base_storage_id = ?, base_blob = ?, base_encoding = ?, base_version = ?, updated_at = ?
         WHERE id = ?`
      ).bind(baseStorageId, baseBlob, nextEncoding, nextVersion, now, realmId).run();

      if (oldStorageId && oldStorageId !== baseStorageId) {
        await deleteStorageObject(storage, oldStorageId);
      }

      if (pruneUpToSeq > 0) {
        await db.prepare(
          'DELETE FROM ov_realm_deltas WHERE realm_id = ? AND seq <= ?'
        ).bind(realmId, pruneUpToSeq).run();
      }

      return jsonResponse(request, {
        ok: true,
        action: 'checkpoint',
        baseVersion: nextVersion,
        encoding: nextEncoding,
        storageBacked: Boolean(baseStorageId),
        bytes: snapCheck.bytes,
        prunedUpToSeq: pruneUpToSeq,
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Owner-Only Management Actions
    // -------------------------------------------------------------------------
    if (
      action === 'invite_member' ||
      action === 'set_role' ||
      action === 'remove_member' ||
      action === 'rotate_invite' ||
      action === 'update_settings'
    ) {
      if (myRole !== 'owner') {
        return jsonResponse(request, {
          ok: false,
          code: 'OWNER_REQUIRED',
          error: 'Only the Realm owner can perform this action'
        }, 403);
      }

      if (action === 'rotate_invite') {
        let nextCode = '';
        for (let attempt = 0; attempt < 8; attempt++) {
          const candidate = generateInviteCode();
          const collision = await db.prepare(
            'SELECT id FROM ov_realms WHERE invite_code = ?'
          ).bind(candidate).first();
          if (!collision) {
            nextCode = candidate;
            break;
          }
        }
        if (!nextCode) {
          return jsonResponse(request, { ok: false, error: 'Could not allocate unique invite code' }, 503);
        }
        await db.prepare(
          'UPDATE ov_realms SET invite_code = ?, updated_at = ? WHERE id = ?'
        ).bind(nextCode, now, realmId).run();

        return jsonResponse(request, {
          ok: true,
          action: 'rotate_invite',
          inviteCode: nextCode,
          serverTime: now
        }, 200);
      }

      if (action === 'update_settings') {
        const nextName = body.name !== undefined ? cleanText(body.name, 80, realm.name) : realm.name;
        const nextVis = body.visibility !== undefined
          ? normalizeVisibility(body.visibility, realm.visibility)
          : realm.visibility;
        const nextMode = body.mode !== undefined
          ? normalizeMode(body.mode, realm.mode)
          : realm.mode;
        const nextMax = body.maxPlayers !== undefined
          ? clampInt(body.maxPlayers, 2, MAX_ALLOWED_PLAYERS, Number(realm.max_players) || DEFAULT_MAX_PLAYERS)
          : (Number(realm.max_players) || DEFAULT_MAX_PLAYERS);

        await db.prepare(
          `UPDATE ov_realms
           SET name = ?, visibility = ?, mode = ?, max_players = ?, updated_at = ?
           WHERE id = ?`
        ).bind(nextName, nextVis, nextMode, nextMax, now, realmId).run();

        const updated = {
          ...realm,
          name: nextName,
          visibility: nextVis,
          mode: nextMode,
          max_players: nextMax,
          updated_at: now
        };
        return jsonResponse(request, {
          ok: true,
          action: 'update_settings',
          realm: formatRealmPublic(updated, now, 'owner'),
          serverTime: now
        }, 200);
      }

      // Resolve target user by userId, friendCode, or username
      const targetUsername = cleanText(body.username, 32, '');
      const targetFriendCodeRaw = cleanText(body.friendCode || body.code || '', 32, '');
      const targetUserId = cleanText(body.userId, 64, '');
      const normalizeFc = (raw) => {
        if (!raw || typeof raw !== 'string') return '';
        let c = raw.trim().toUpperCase().replace(/[\s_]+/g, '-').replace(/[^A-Z0-9-]/g, '');
        c = c.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
        if (!c) return '';
        if (c.startsWith('OV-')) return c.slice(0, 16);
        if (/^OV[A-Z0-9]{4,8}$/.test(c)) return `OV-${c.slice(2)}`.slice(0, 16);
        if (/^[A-Z0-9]{4,8}$/.test(c)) return `OV-${c}`;
        return c.slice(0, 16);
      };

      let target = null;
      if (targetUserId) {
        target = await db.prepare('SELECT id, username FROM ov_users WHERE id = ?').bind(targetUserId).first();
      }
      if (!target && (targetFriendCodeRaw || /^OV[\s_-]?[A-Z0-9]{4,8}$/i.test(targetUsername))) {
        const fc = normalizeFc(targetFriendCodeRaw || targetUsername);
        if (fc) {
          target = await db.prepare('SELECT id, username FROM ov_users WHERE friend_code = ?').bind(fc).first();
        }
      }
      if (!target && (targetUsername || targetFriendCodeRaw)) {
        const lookupName = (targetUsername || targetFriendCodeRaw).replace(/^@/, '').toLowerCase();
        target = await db.prepare('SELECT id, username FROM ov_users WHERE username_lower = ?')
          .bind(lookupName)
          .first();
      }
      if (!target && !targetUserId && !targetUsername && !targetFriendCodeRaw) {
        return jsonResponse(request, { ok: false, error: 'username, friendCode, or userId is required' }, 400);
      }

      if (!target) {
        return jsonResponse(request, { ok: false, error: 'Player not found' }, 404);
      }

      if (target.id === realm.owner_id) {
        return jsonResponse(request, { ok: false, error: 'Cannot modify or remove the Realm owner' }, 400);
      }

      if (action === 'invite_member') {
        const nextRole = cleanText(body.role, 16, 'member').toLowerCase();
        if (!VALID_MEMBER_ROLES.has(nextRole)) {
          return jsonResponse(request, { ok: false, error: 'Role must be "member" or "visitor"' }, 400);
        }

        const blocked = await db.prepare(
          'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
        ).bind(target.id, me.id).first();
        if (blocked) {
          return jsonResponse(request, { ok: false, error: 'Cannot invite this player' }, 403);
        }

        const existingMem = await db.prepare(
          'SELECT user_id FROM ov_realm_members WHERE realm_id = ? AND user_id = ?'
        ).bind(realmId, target.id).first();

        if (!existingMem) {
          const cntRow = await db.prepare(
            'SELECT COUNT(*) AS cnt FROM ov_realm_members WHERE realm_id = ?'
          ).bind(realmId).first();
          const currentCount = Number(cntRow && (cntRow.cnt ?? cntRow['COUNT(*)'])) || 0;
          const maxPlayers = clampInt(realm.max_players, 2, MAX_ALLOWED_PLAYERS, DEFAULT_MAX_PLAYERS);
          if (currentCount >= maxPlayers) {
            return jsonResponse(request, {
              ok: false,
              code: 'REALM_FULL',
              error: `Realm member limit reached (${maxPlayers} max)`
            }, 409);
          }
          await db.prepare(
            `INSERT INTO ov_realm_members (realm_id, user_id, username, role, joined_at)
             VALUES (?, ?, ?, ?, ?)`
          ).bind(realmId, target.id, target.username, nextRole, now).run();
        } else {
          await db.prepare(
            `UPDATE ov_realm_members
             SET role = ?, username = ?
             WHERE realm_id = ? AND user_id = ?`
          ).bind(nextRole, target.username, realmId, target.id).run();
        }

        // Deliver a live Realm invite toast via ov_world_invites so online friends get a 1-click Join Now banner
        let inviteSent = false;
        try {
          await db.prepare(
            `CREATE TABLE IF NOT EXISTS ov_world_invites (
              id VARCHAR(64) NOT NULL,
              from_user_id VARCHAR(64) NOT NULL,
              from_username VARCHAR(32) NOT NULL DEFAULT '',
              to_user_id VARCHAR(64) NOT NULL,
              join_type VARCHAR(16) NOT NULL,
              join_target VARCHAR(64) NOT NULL,
              world_name VARCHAR(80) NOT NULL DEFAULT '',
              message VARCHAR(160) NOT NULL DEFAULT '',
              status VARCHAR(16) NOT NULL DEFAULT 'pending',
              expires_at BIGINT NOT NULL,
              created_at BIGINT NOT NULL,
              PRIMARY KEY (id),
              INDEX idx_ov_winv_to (to_user_id, status, expires_at),
              INDEX idx_ov_winv_from (from_user_id, created_at)
            )`
          ).run();
          const invId = `rinv_${bytesToHex(randomBytes(10))}`;
          const invMsg = cleanText(body.message || '', 160, `Invited you to join Realm "${realm.name}"`);
          await db.prepare(
            `INSERT INTO ov_world_invites (
              id, from_user_id, from_username, to_user_id, join_type, join_target,
              world_name, message, status, expires_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
          ).bind(
            invId,
            me.id,
            me.username,
            target.id,
            'realm',
            realmId,
            cleanText(realm.name || 'Realm', 80, 'Realm'),
            invMsg,
            now + 15 * 60 * 1000,
            now
          ).run();
          inviteSent = true;
        } catch (_) {
          // Best-effort if table/driver restricts invite creation
        }

        const members = await loadMembers(db, realmId);
        return jsonResponse(request, {
          ok: true,
          action: 'invite_member',
          inviteSent,
          member: { userId: target.id, username: target.username, role: nextRole },
          members,
          serverTime: now
        }, 200);
      }

      if (action === 'set_role') {
        const nextRole = cleanText(body.role, 16, '').toLowerCase();
        if (!VALID_MEMBER_ROLES.has(nextRole)) {
          return jsonResponse(request, { ok: false, error: 'Role must be "member" or "visitor"' }, 400);
        }
        const existingMem = await db.prepare(
          'SELECT user_id FROM ov_realm_members WHERE realm_id = ? AND user_id = ?'
        ).bind(realmId, target.id).first();
        if (!existingMem) {
          return jsonResponse(request, { ok: false, error: 'User is not a member of this Realm' }, 404);
        }

        await db.prepare(
          'UPDATE ov_realm_members SET role = ? WHERE realm_id = ? AND user_id = ?'
        ).bind(nextRole, realmId, target.id).run();

        // If demoted to visitor while hosting, immediately revoke host lease
        if (nextRole === 'visitor' && realm.current_host_id === target.id) {
          await db.prepare(
            `UPDATE ov_realms
             SET current_host_id = ?, current_host_name = ?, host_lease_token_hash = ?,
                 host_room_code = ?, host_heartbeat_at = ?, player_count = ?, updated_at = ?
             WHERE id = ? AND current_host_id = ?`
          ).bind('', '', '', '', 0, 0, now, realmId, target.id).run();
        }

        const members = await loadMembers(db, realmId);
        return jsonResponse(request, {
          ok: true,
          action: 'set_role',
          userId: target.id,
          role: nextRole,
          members,
          serverTime: now
        }, 200);
      }

      if (action === 'remove_member') {
        await db.prepare(
          'DELETE FROM ov_realm_members WHERE realm_id = ? AND user_id = ?'
        ).bind(realmId, target.id).run();

        if (realm.current_host_id === target.id) {
          await db.prepare(
            `UPDATE ov_realms
             SET current_host_id = ?, current_host_name = ?, host_lease_token_hash = ?,
                 host_room_code = ?, host_heartbeat_at = ?, player_count = ?, updated_at = ?
             WHERE id = ? AND current_host_id = ?`
          ).bind('', '', '', '', 0, 0, now, realmId, target.id).run();
        }

        const members = await loadMembers(db, realmId);
        return jsonResponse(request, {
          ok: true,
          action: 'remove_member',
          removedUserId: target.id,
          members,
          serverTime: now
        }, 200);
      }
    }

    return jsonResponse(request, { ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    console.error('[api/realms/:id POST]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function DELETE(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }

  const db = getDb(context);
  const storage = getStorage(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  const realmId = extractRealmId(request, context);
  if (!realmId) {
    return jsonResponse(request, { ok: false, error: 'Invalid realm id' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const realm = await loadRealmById(db, realmId);
    if (!realm) {
      return jsonResponse(request, { ok: false, error: 'Realm not found' }, 404);
    }

    if (realm.owner_id !== me.id) {
      return jsonResponse(request, {
        ok: false,
        code: 'OWNER_REQUIRED',
        error: 'Only the Realm owner can delete this Realm'
      }, 403);
    }

    if (realm.base_storage_id) {
      await deleteStorageObject(storage, realm.base_storage_id);
    }

    await db.prepare('DELETE FROM ov_realm_deltas WHERE realm_id = ?').bind(realmId).run();
    await db.prepare('DELETE FROM ov_realm_members WHERE realm_id = ?').bind(realmId).run();
    await db.prepare('DELETE FROM ov_realms WHERE id = ? AND owner_id = ?').bind(realmId, me.id).run();

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      deleted: true,
      id: realmId,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/realms/:id DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}
