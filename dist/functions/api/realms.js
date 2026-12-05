// Spacefast Function: /api/realms
// Shared Persistent Realms listing, creation (max 5 per user), and invite-code join
// backed by env.DB (MySQL) and optional env.STORAGE for compressed world snapshots.

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_REALMS_PER_USER = 5;
const HOST_LEASE_TTL_MS = 45 * 1000; // 45s stale host lease expiration (aligned with /api/realms/:id & client 15s heartbeat)
const MAX_SNAPSHOT_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MiB snapshot cap
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB outer JSON envelope cap
const MAX_JOIN_BODY_BYTES = 16384; // 16 KB cap for join_code action
const DEFAULT_MAX_PLAYERS = 8;
const MAX_ALLOWED_PLAYERS = 32;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars, excludes 0/1/I/O
const INVITE_CODE_LEN = 12; // 60 bits of entropy formatted XXXX-XXXX-XXXX

const VALID_VISIBILITIES = new Set(['private', 'friends', 'public']);
const VALID_MODES = new Set(['survival', 'creative', 'adventure', 'hardcore', 'spectator']);
const VALID_ENCODINGS = new Set(['json', 'rle-json', 'gzip-b64']);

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

function generateRealmId() {
  return `rlm_${randomHex(10)}`;
}

function generateInviteCode() {
  const bytes = randomBytes(INVITE_CODE_LEN);
  let raw = '';
  for (let i = 0; i < INVITE_CODE_LEN; i++) {
    raw += INVITE_ALPHABET[bytes[i] & 31];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function normalizeInviteCodeInput(raw) {
  if (typeof raw !== 'string') return '';
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length < 8 || compact.length > 24) return '';
  if (compact.length === 12) {
    return `${compact.slice(0, 4)}-${compact.slice(4, 8)}-${compact.slice(8, 12)}`;
  }
  return compact;
}

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length;
}

function safeJsonParse(raw) {
  if (typeof raw !== 'string') return null;
  return JSON.parse(raw, (key, value) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return undefined;
    }
    return value;
  });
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

function normalizeSeed(val) {
  if (val === undefined || val === null || val === '') {
    const b = randomBytes(4);
    const n = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) | 0;
    return n || 1337;
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val | 0;
  }
  const str = String(val).trim();
  if (!str) {
    const b = randomBytes(4);
    const n = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) | 0;
    return n || 1337;
  }
  if (/^-?\d+$/.test(str)) {
    const parsed = Number(str);
    if (Number.isFinite(parsed)) return parsed | 0;
  }
  // Canonical FNV-1a + Murmur3 finalizer — identical to MC.Noise.normalizeSeed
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

function serializeSnapshot(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: '', bytes: 0 };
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

// ---------------------------------------------------------------------------
// Storage Upload Helper (env.STORAGE with seamless MySQL base_blob fallback)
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
      console.error('[api/realms storage upload fallback]', err && err.message ? err.message : err);
    }
  }
  return { baseStorageId: '', baseBlob: serialized };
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
      world_mode VARCHAR(32) NOT NULL DEFAULT 'default',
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

  try {
    await db.prepare(`ALTER TABLE ov_realms ADD COLUMN world_mode VARCHAR(32) NOT NULL DEFAULT 'default'`).run();
  } catch (_) {}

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

function isHostLeaseActive(row, now) {
  if (!row || !row.current_host_id) return false;
  const hb = Number(row.host_heartbeat_at) || 0;
  return hb > 0 && (now - hb) <= HOST_LEASE_TTL_MS;
}

function formatRealmSummary(row, now, opts = {}) {
  const hostActive = isHostLeaseActive(row, now);
  const role = opts.role || '';
  const includeInvite = Boolean(opts.includeInvite);
  const seedInt = (Number(row.seed) || 0) | 0;
  const out = {
    id: row.id,
    name: row.name,
    seed: seedInt,
    seedInt,
    mode: row.mode || 'survival',
    gameMode: row.mode || 'survival',
    worldMode: row.world_mode || 'default',
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    visibility: row.visibility || 'private',
    baseVersion: Number(row.base_version) || 1,
    storageBacked: Boolean(row.base_storage_id),
    hostActive,
    currentHostId: hostActive ? row.current_host_id : '',
    currentHostName: hostActive ? row.current_host_name : '',
    hostRoomCode: hostActive ? (row.host_room_code || '') : '',
    hostHeartbeatAt: hostActive ? Number(row.host_heartbeat_at) : 0,
    playerCount: hostActive ? (Number(row.player_count) || 0) : 0,
    maxPlayers: clampInt(row.max_players, 2, MAX_ALLOWED_PLAYERS, DEFAULT_MAX_PLAYERS),
    memberCount: opts.memberCount !== undefined ? Number(opts.memberCount) : undefined,
    myRole: role || (row.visibility === 'public' ? 'visitor' : ''),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0
  };
  // Never leak invite codes to non-members or host_lease_token_hash to anyone
  if (includeInvite && (role === 'owner' || role === 'member')) {
    out.inviteCode = row.invite_code;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Route Handlers
// ---------------------------------------------------------------------------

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

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);

    const blockedOwnerSet = new Set();
    const myRoleByRealm = new Map();
    const myRealmRows = [];
    const seenMyIds = new Set();

    if (me) {
      const blkRes = await db.prepare(
        'SELECT user_id FROM ov_blocked_users WHERE blocked_user_id = ?'
      ).bind(me.id).all();
      for (const b of rowsOf(blkRes)) {
        if (b && b.user_id) blockedOwnerSet.add(b.user_id);
      }

      // Membership rows for this user
      const memRes = await db.prepare(
        'SELECT realm_id, role FROM ov_realm_members WHERE user_id = ?'
      ).bind(me.id).all();
      for (const m of rowsOf(memRes)) {
        if (m && m.realm_id) {
          myRoleByRealm.set(m.realm_id, m.role || 'member');
        }
      }

      // Owned realms
      const ownedRes = await db.prepare(
        `SELECT id, name, seed, mode, owner_id, owner_name, visibility, invite_code,
                base_storage_id, base_version, current_host_id, current_host_name,
                host_room_code, host_heartbeat_at, player_count, max_players,
                created_at, updated_at
         FROM ov_realms
         WHERE owner_id = ?
         ORDER BY updated_at DESC`
      ).bind(me.id).all();
      for (const r of rowsOf(ownedRes)) {
        if (!r || !r.id || seenMyIds.has(r.id)) continue;
        seenMyIds.add(r.id);
        myRoleByRealm.set(r.id, 'owner');
        myRealmRows.push(r);
      }

      // Joined realms (where not owner)
      for (const [realmId] of myRoleByRealm.entries()) {
        if (seenMyIds.has(realmId)) continue;
        const row = await db.prepare(
          `SELECT id, name, seed, mode, owner_id, owner_name, visibility, invite_code,
                  base_storage_id, base_version, current_host_id, current_host_name,
                  host_room_code, host_heartbeat_at, player_count, max_players,
                  created_at, updated_at
           FROM ov_realms
           WHERE id = ?`
        ).bind(realmId).first();
        if (row && !blockedOwnerSet.has(row.owner_id)) {
          seenMyIds.add(row.id);
          myRealmRows.push(row);
        }
      }

      // Friends-visibility realms owned by accepted mutual friends
      const outFrRes = await db.prepare(
        'SELECT friend_id, status FROM ov_friends WHERE user_id = ?'
      ).bind(me.id).all();
      const outFrSet = new Set();
      for (const fr of rowsOf(outFrRes)) {
        if (fr && fr.friend_id && (!fr.status || fr.status === 'accepted') && !blockedOwnerSet.has(fr.friend_id)) {
          outFrSet.add(fr.friend_id);
        }
      }
      const mutualFriendIds = new Set();
      if (outFrSet.size > 0) {
        const inFrRes = await db.prepare(
          'SELECT user_id, status FROM ov_friends WHERE friend_id = ?'
        ).bind(me.id).all();
        for (const fr of rowsOf(inFrRes)) {
          if (fr && fr.user_id && (!fr.status || fr.status === 'accepted') && outFrSet.has(fr.user_id)) {
            mutualFriendIds.add(fr.user_id);
          }
        }
      }
      if (mutualFriendIds.size > 0) {
        const frRealmsRes = await db.prepare(
          `SELECT id, name, seed, mode, owner_id, owner_name, visibility, invite_code,
                  base_storage_id, base_version, current_host_id, current_host_name,
                  host_room_code, host_heartbeat_at, player_count, max_players,
                  created_at, updated_at
           FROM ov_realms
           WHERE visibility = ?
           ORDER BY updated_at DESC
           LIMIT 100`
        ).bind('friends').all();
        for (const r of rowsOf(frRealmsRes)) {
          if (!r || !r.id || seenMyIds.has(r.id)) continue;
          if (!mutualFriendIds.has(r.owner_id) || blockedOwnerSet.has(r.owner_id)) continue;
          seenMyIds.add(r.id);
          if (!myRoleByRealm.has(r.id)) myRoleByRealm.set(r.id, 'visitor');
          myRealmRows.push(r);
        }
      }
    }

    // Public featured realms
    const pubRes = await db.prepare(
      `SELECT id, name, seed, mode, owner_id, owner_name, visibility, invite_code,
              base_storage_id, base_version, current_host_id, current_host_name,
              host_room_code, host_heartbeat_at, player_count, max_players,
              created_at, updated_at
       FROM ov_realms
       WHERE visibility = ?
       ORDER BY updated_at DESC
       LIMIT 50`
    ).bind('public').all();

    const myRealms = [];
    for (const r of myRealmRows) {
      const role = myRoleByRealm.get(r.id) || (me && r.owner_id === me.id ? 'owner' : 'member');
      const cntRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_realm_members WHERE realm_id = ?'
      ).bind(r.id).first();
      myRealms.push(formatRealmSummary(r, now, {
        role,
        includeInvite: role === 'owner' || role === 'member',
        memberCount: Number(cntRow && (cntRow.cnt ?? cntRow['COUNT(*)'])) || 1
      }));
    }
    myRealms.sort((a, b) => (b.hostActive - a.hostActive) || (b.updatedAt - a.updatedAt));

    const publicRealms = [];
    for (const r of rowsOf(pubRes)) {
      if (!r || !r.id) continue;
      if (blockedOwnerSet.has(r.owner_id)) continue;
      const role = myRoleByRealm.get(r.id) || '';
      const cntRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_realm_members WHERE realm_id = ?'
      ).bind(r.id).first();
      publicRealms.push(formatRealmSummary(r, now, {
        role,
        includeInvite: role === 'owner' || role === 'member',
        memberCount: Number(cntRow && (cntRow.cnt ?? cntRow['COUNT(*)'])) || 1
      }));
    }
    publicRealms.sort((a, b) =>
      (b.hostActive - a.hostActive) ||
      (b.playerCount - a.playerCount) ||
      (b.updatedAt - a.updatedAt)
    );

    const ownedCount = me
      ? myRealms.filter((r) => r.ownerId === me.id).length
      : 0;

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      authenticated: Boolean(me),
      realms: myRealms,
      myRealms,
      publicRealms,
      ownedCount,
      maxRealms: MAX_REALMS_PER_USER,
      hostLeaseTtlMs: HOST_LEASE_TTL_MS,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/realms GET]', err && err.message ? err.message : err);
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
    body = text && text.trim() ? safeJsonParse(text) : null;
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

    const action = cleanText(body.action, 24, 'create').toLowerCase();

    // -------------------------------------------------------------------------
    // Action: join_code — join an existing Realm using its high-entropy invite code
    // -------------------------------------------------------------------------
    if (action === 'join_code') {
      if (rawLen > MAX_JOIN_BODY_BYTES) {
        return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
      }
      const rawCode = body.inviteCode !== undefined
        ? body.inviteCode
        : (body.invite_code !== undefined ? body.invite_code : body.code);
      const code = normalizeInviteCodeInput(rawCode);
      if (!code) {
        return jsonResponse(request, { ok: false, error: 'Valid invite code is required' }, 400);
      }

      const realm = await db.prepare(
        `SELECT id, name, seed, mode, owner_id, owner_name, visibility, invite_code,
                base_storage_id, base_version, current_host_id, current_host_name,
                host_room_code, host_heartbeat_at, player_count, max_players,
                created_at, updated_at
         FROM ov_realms
         WHERE invite_code = ?`
      ).bind(code).first();

      if (!realm) {
        return jsonResponse(request, { ok: false, error: 'Invalid invite code' }, 404);
      }

      // Check blocklist between owner and joining player
      const blockedByOwner = await db.prepare(
        'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
      ).bind(realm.owner_id, me.id).first();
      if (blockedByOwner) {
        return jsonResponse(request, {
          ok: false,
          code: 'BLOCKED',
          error: 'You cannot join this Realm'
        }, 403);
      }

      const blockedOwner = await db.prepare(
        'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
      ).bind(me.id, realm.owner_id).first();
      if (blockedOwner) {
        return jsonResponse(request, {
          ok: false,
          code: 'BLOCKED',
          error: 'Unblock the Realm owner before joining'
        }, 403);
      }

      const existingMember = await db.prepare(
        'SELECT realm_id, user_id, username, role, joined_at FROM ov_realm_members WHERE realm_id = ? AND user_id = ?'
      ).bind(realm.id, me.id).first();

      const cntRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_realm_members WHERE realm_id = ?'
      ).bind(realm.id).first();
      const memberCount = Number(cntRow && (cntRow.cnt ?? cntRow['COUNT(*)'])) || 0;
      const maxPlayers = clampInt(realm.max_players, 2, MAX_ALLOWED_PLAYERS, DEFAULT_MAX_PLAYERS);

      if (existingMember) {
        const role = realm.owner_id === me.id ? 'owner' : (existingMember.role || 'member');
        return jsonResponse(request, {
          ok: true,
          action: 'join_code',
          alreadyMember: true,
          realm: formatRealmSummary(realm, now, {
            role,
            includeInvite: role === 'owner' || role === 'member',
            memberCount
          }),
          serverTime: now
        }, 200);
      }

      if (memberCount >= maxPlayers) {
        return jsonResponse(request, {
          ok: false,
          code: 'REALM_FULL',
          error: `Realm member limit reached (${maxPlayers} max)`,
          memberCount,
          maxPlayers
        }, 409);
      }

      await db.prepare(
        `INSERT INTO ov_realm_members (realm_id, user_id, username, role, joined_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(realm.id, me.id, me.username, 'member', now).run();

      return jsonResponse(request, {
        ok: true,
        action: 'join_code',
        joined: true,
        realm: formatRealmSummary(realm, now, {
          role: 'member',
          includeInvite: true,
          memberCount: memberCount + 1
        }),
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Action: create — create a new Persistent Realm (max 5 owned per user)
    // -------------------------------------------------------------------------
    if (action !== 'create') {
      return jsonResponse(request, { ok: false, error: `Unsupported action: ${action}` }, 400);
    }

    const ownedRow = await db.prepare(
      'SELECT COUNT(*) AS cnt FROM ov_realms WHERE owner_id = ?'
    ).bind(me.id).first();
    const ownedCount = Number(ownedRow && (ownedRow.cnt ?? ownedRow['COUNT(*)'])) || 0;
    if (ownedCount >= MAX_REALMS_PER_USER) {
      return jsonResponse(request, {
        ok: false,
        code: 'QUOTA_EXCEEDED',
        error: `Realm limit reached (${MAX_REALMS_PER_USER} Realms max per account)`,
        ownedCount,
        maxRealms: MAX_REALMS_PER_USER
      }, 403);
    }

    const name = cleanText(body.name, 80, '');
    if (name.length < 2) {
      return jsonResponse(request, { ok: false, error: 'Realm name must be at least 2 characters' }, 400);
    }

    const seed = normalizeSeed(body.seedInt !== undefined ? body.seedInt : body.seed);
    const mode = normalizeMode(body.mode !== undefined ? body.mode : body.gameMode, 'survival');
    const worldMode = cleanText(body.worldMode || body.world_mode || body.worldType || 'default', 32, 'default').toLowerCase();
    const visibility = normalizeVisibility(body.visibility, 'private');
    const maxPlayers = clampInt(
      body.maxPlayers !== undefined ? body.maxPlayers : body.max_players,
      2,
      MAX_ALLOWED_PLAYERS,
      DEFAULT_MAX_PLAYERS
    );
    const baseEncoding = normalizeEncoding(
      body.encoding !== undefined ? body.encoding : (body.baseEncoding || body.payload_encoding),
      'rle-json'
    );

    const rawSnapshot = body.snapshot !== undefined
      ? body.snapshot
      : (body.baseBlob !== undefined ? body.baseBlob : body.worldData);
    const snapCheck = serializeSnapshot(rawSnapshot);
    if (!snapCheck.ok) {
      return jsonResponse(request, { ok: false, error: snapCheck.error }, snapCheck.status);
    }

    const { baseStorageId, baseBlob } = await storeSnapshotPayload(storage, snapCheck.value);

    const realmId = generateRealmId();
    let inviteCode = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = generateInviteCode();
      const collision = await db.prepare(
        'SELECT id FROM ov_realms WHERE invite_code = ?'
      ).bind(candidate).first();
      if (!collision) {
        inviteCode = candidate;
        break;
      }
    }
    if (!inviteCode) {
      return jsonResponse(request, { ok: false, error: 'Could not allocate unique invite code' }, 503);
    }

    await db.prepare(
      `INSERT INTO ov_realms (
        id, name, seed, mode, world_mode, owner_id, owner_name, visibility, invite_code,
        base_storage_id, base_blob, base_encoding, base_version,
        current_host_id, current_host_name, host_lease_token_hash, host_room_code,
        host_heartbeat_at, player_count, max_players, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      realmId,
      name,
      seed,
      mode,
      worldMode,
      me.id,
      me.username,
      visibility,
      inviteCode,
      baseStorageId,
      baseBlob,
      baseEncoding,
      1,
      '',
      '',
      '',
      '',
      0,
      0,
      maxPlayers,
      now,
      now
    ).run();

    await db.prepare(
      `INSERT INTO ov_realm_members (realm_id, user_id, username, role, joined_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(realmId, me.id, me.username, 'owner', now).run();

    const createdRealm = formatRealmSummary({
      id: realmId,
      name,
      seed,
      mode,
      world_mode: worldMode,
      owner_id: me.id,
      owner_name: me.username,
      visibility,
      invite_code: inviteCode,
      base_storage_id: baseStorageId,
      base_version: 1,
      current_host_id: '',
      current_host_name: '',
      host_room_code: '',
      host_heartbeat_at: 0,
      player_count: 0,
      max_players: maxPlayers,
      created_at: now,
      updated_at: now
    }, now, { role: 'owner', includeInvite: true, memberCount: 1 });

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      created: true,
      realm: createdRealm,
      storageBacked: Boolean(baseStorageId),
      serverTime: now
    }, 201);
  } catch (err) {
    console.error('[api/realms POST]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}
