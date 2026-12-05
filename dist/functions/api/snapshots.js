// Spacefast Function: /api/snapshots
// Time-Travel World Snapshots, Atomic Rollback (with automatic pre_rollback safety snapshot),
// 15-snapshot retention with env.STORAGE blob storage + MySQL fallback, and Read-Only Visit Links.

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_SNAPSHOTS_PER_WORLD = 15;
const MAX_SNAPSHOT_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MiB compressed snapshot cap
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB outer JSON envelope cap
const WORLD_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
const SNAPSHOT_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const VISIT_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const VALID_KINDS = new Set(['auto', 'manual', 'pre_rollback']);
const VALID_ENCODINGS = new Set(['json', 'rle-json', 'gzip-b64']);
const PUBLIC_BASE_URL = 'https://openvoxel.space.fast';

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
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

const MAX_VISIT_LINKS_PER_WORLD = 50;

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

function getStorage(context) {
  return context && context.env && context.env.STORAGE ? context.env.STORAGE : null;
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

function randomVisitToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes); // 48 hex chars = 192 bits entropy
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function utf8ByteLength(str) {
  return new TextEncoder().encode(String(str)).length;
}

function isDangerousKey(k) {
  return k === '__proto__' || k === 'constructor' || k === 'prototype';
}

function safeJsonParse(raw) {
  if (typeof raw !== 'string') return null;
  return JSON.parse(raw, (key, value) => {
    if (isDangerousKey(key)) return undefined;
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

function normalizeEncoding(val, fallback = 'json') {
  const cleaned = String(val == null ? '' : val).trim().toLowerCase();
  return VALID_ENCODINGS.has(cleaned) ? cleaned : fallback;
}

function normalizeModeSlug(val, fallback = 'default', maxLen = 24) {
  const cleaned = String(val == null ? '' : val)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, maxLen);
  return cleaned || fallback;
}

function normalizeSeed(val, fallback = 1) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (Number.isFinite(n)) {
    return Math.max(-9007199254740991, Math.min(9007199254740991, Math.trunc(n)));
  }
  return fallback;
}

function countChunksInObject(obj) {
  if (!obj || typeof obj !== 'object') return 0;
  const body = obj.__ovPayload && obj.body && typeof obj.body === 'object' ? obj.body : obj;
  const sources = [body.worldState, body.modifications, body];
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    if (!src || typeof src !== 'object') continue;
    if (src.dimensions && typeof src.dimensions === 'object') {
      let total = 0;
      const dims = Object.keys(src.dimensions);
      for (let d = 0; d < dims.length; d++) {
        const dim = src.dimensions[dims[d]];
        if (dim && dim.chunks && typeof dim.chunks === 'object') {
          total += Object.keys(dim.chunks).length;
        }
      }
      if (total > 0) return total;
    }
    if (src.chunks && typeof src.chunks === 'object' && !Array.isArray(src.chunks)) {
      const cnt = Object.keys(src.chunks).length;
      if (cnt > 0) return cnt;
    }
  }
  return 0;
}

function inferChunkCount(worldDataStr, encoding, explicitCount) {
  if (explicitCount !== undefined && explicitCount !== null && explicitCount !== '') {
    const n = Number(explicitCount);
    if (Number.isFinite(n) && n >= 0) {
      return Math.min(1000000, Math.floor(n));
    }
  }
  if (encoding === 'gzip-b64' || typeof worldDataStr !== 'string') return 0;
  try {
    const parsed = safeJsonParse(worldDataStr);
    return countChunksInObject(parsed);
  } catch (_) {
    return 0;
  }
}

function serializePayloadInput(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') {
    try {
      return JSON.stringify(raw);
    } catch (_) {
      return null;
    }
  }
  return null;
}

function buildSnapshotBlobString(worldRow, worldDataStr, encoding, extraMeta) {
  const meta = extraMeta && typeof extraMeta === 'object' ? extraMeta : {};
  const envelope = {
    v: 1,
    encoding: normalizeEncoding(encoding, worldRow ? worldRow.payload_encoding : 'json'),
    worldMeta: {
      name: cleanText(meta.name !== undefined ? meta.name : (worldRow ? worldRow.name : ''), 80, 'World'),
      seed: normalizeSeed(meta.seed !== undefined ? meta.seed : (worldRow ? worldRow.seed : 1), 1),
      worldMode: normalizeModeSlug(
        meta.worldMode !== undefined ? meta.worldMode : (meta.world_mode !== undefined ? meta.world_mode : (worldRow ? worldRow.world_mode : 'default')),
        'default'
      ),
      gameMode: normalizeModeSlug(
        meta.gameMode !== undefined ? meta.gameMode : (meta.game_mode !== undefined ? meta.game_mode : (worldRow ? worldRow.game_mode : 'survival')),
        'survival'
      ),
      dayCount: clampInt(meta.dayCount !== undefined ? meta.dayCount : (meta.day_count !== undefined ? meta.day_count : (worldRow ? worldRow.day_count : 1)), 1, 1000000, 1),
      playTimeSec: clampInt(meta.playTimeSec !== undefined ? meta.playTimeSec : (meta.play_time_sec !== undefined ? meta.play_time_sec : (worldRow ? worldRow.play_time_sec : 0)), 0, 1000000000, 0),
      blocksModified: clampInt(meta.blocksModified !== undefined ? meta.blocksModified : (meta.blocks_modified !== undefined ? meta.blocks_modified : (worldRow ? worldRow.blocks_modified : 0)), 0, 100000000, 0)
    },
    worldData: worldDataStr
  };
  return JSON.stringify(envelope);
}

function parseSnapshotBlobString(rawStr) {
  if (typeof rawStr !== 'string' || !rawStr.trim()) return null;
  try {
    const parsed = safeJsonParse(rawStr);
    if (parsed && typeof parsed === 'object' && parsed.v === 1) {
      if (typeof parsed.worldData !== 'string' || !parsed.worldData) return null;
      return {
        encoding: normalizeEncoding(parsed.encoding, 'json'),
        worldMeta: parsed.worldMeta && typeof parsed.worldMeta === 'object' ? parsed.worldMeta : {},
        worldData: parsed.worldData
      };
    }
  } catch (_) {}
  return {
    encoding: 'json',
    worldMeta: {},
    worldData: rawStr
  };
}

// =============================================================================
// env.STORAGE Integration (with graceful MySQL payload_blob fallback)
// =============================================================================

async function uploadSnapshotBlob(storage, blobString) {
  if (!storage || typeof storage.upload !== 'function') {
    return { storageId: '', payloadBlob: blobString, usedStorage: false };
  }
  try {
    const blob = typeof Blob === 'function'
      ? new Blob([blobString], { type: 'application/json; charset=utf-8' })
      : blobString;
    const res = await storage.upload(blob, { public: false });
    let storageId = '';
    if (typeof res === 'string') {
      storageId = res;
    } else if (res && typeof res === 'object') {
      storageId = String(res.id || res.storageId || res.key || res.objectId || '');
    }
    storageId = cleanText(storageId, 128, '');
    if (storageId) {
      return { storageId, payloadBlob: '', usedStorage: true };
    }
  } catch (err) {
    console.error('[api/snapshots storage upload fallback]', err && err.message ? err.message : err);
  }
  return { storageId: '', payloadBlob: blobString, usedStorage: false };
}

async function readSnapshotBlob(storage, row) {
  if (row && row.storage_id && storage) {
    const sid = row.storage_id;
    try {
      let raw = null;
      if (typeof storage.get === 'function') {
        raw = await storage.get(sid);
      } else if (typeof storage.download === 'function') {
        raw = await storage.download(sid);
      } else if (typeof storage.read === 'function') {
        raw = await storage.read(sid);
      }
      if (raw !== null && raw !== undefined) {
        if (typeof raw === 'string') return raw;
        if (typeof raw.text === 'function') return await raw.text();
        if (typeof raw.arrayBuffer === 'function') {
          const ab = await raw.arrayBuffer();
          return new TextDecoder('utf-8').decode(new Uint8Array(ab));
        }
        if (raw instanceof ArrayBuffer) return new TextDecoder('utf-8').decode(new Uint8Array(raw));
        if (ArrayBuffer.isView(raw)) return new TextDecoder('utf-8').decode(raw);
        if (typeof raw.body === 'string') return raw.body;
        if (typeof raw.data === 'string') return raw.data;
        if (raw.blob && typeof raw.blob.text === 'function') return await raw.blob.text();
      }
    } catch (err) {
      console.error('[api/snapshots storage read]', err && err.message ? err.message : err);
    }
  }
  if (row && typeof row.payload_blob === 'string' && row.payload_blob.length > 0) {
    return row.payload_blob;
  }
  return null;
}

async function deleteSnapshotBlob(storage, storageId) {
  if (!storageId || !storage) return false;
  try {
    if (typeof storage.delete === 'function') {
      await storage.delete(storageId);
      return true;
    }
    if (typeof storage.remove === 'function') {
      await storage.remove(storageId);
      return true;
    }
  } catch (err) {
    console.error('[api/snapshots storage delete]', err && err.message ? err.message : err);
  }
  return false;
}

// =============================================================================
// Schema & Auth
// =============================================================================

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
    `CREATE TABLE IF NOT EXISTS ov_worlds (
      id VARCHAR(48) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      name VARCHAR(80) NOT NULL,
      seed BIGINT NOT NULL,
      world_mode VARCHAR(24) NOT NULL DEFAULT 'default',
      game_mode VARCHAR(24) NOT NULL DEFAULT 'survival',
      day_count INT NOT NULL DEFAULT 1,
      play_time_sec INT NOT NULL DEFAULT 0,
      blocks_modified INT NOT NULL DEFAULT 0,
      thumbnail MEDIUMTEXT,
      payload_encoding VARCHAR(16) NOT NULL DEFAULT 'json',
      world_data LONGTEXT NOT NULL,
      updated_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_worlds_user (user_id),
      INDEX idx_ov_worlds_user_updated (user_id, updated_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_world_snapshots (
      id VARCHAR(64) NOT NULL,
      world_id VARCHAR(48) NOT NULL,
      owner_id VARCHAR(64) NOT NULL,
      label VARCHAR(120) NOT NULL DEFAULT '',
      kind VARCHAR(16) NOT NULL DEFAULT 'manual',
      chunk_count INT NOT NULL DEFAULT 0,
      byte_size INT NOT NULL DEFAULT 0,
      sha256 VARCHAR(64) NOT NULL,
      storage_id VARCHAR(128) NOT NULL DEFAULT '',
      payload_blob MEDIUMTEXT,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_wsnap_world_created (world_id, created_at),
      INDEX idx_ov_wsnap_owner (owner_id),
      INDEX idx_ov_wsnap_world_sha (world_id, sha256)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_visit_links (
      token VARCHAR(64) NOT NULL,
      world_id VARCHAR(48) NOT NULL,
      snapshot_id VARCHAR(64) NOT NULL,
      owner_id VARCHAR(64) NOT NULL,
      owner_name VARCHAR(48) NOT NULL DEFAULT '',
      world_name VARCHAR(80) NOT NULL DEFAULT '',
      seed BIGINT NOT NULL DEFAULT 0,
      mode VARCHAR(24) NOT NULL DEFAULT 'default',
      allow_fly TINYINT NOT NULL DEFAULT 1,
      expires_at BIGINT NOT NULL DEFAULT 0,
      views INT NOT NULL DEFAULT 0,
      revoked TINYINT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (token),
      INDEX idx_ov_vlink_world (world_id, created_at),
      INDEX idx_ov_vlink_owner (owner_id),
      INDEX idx_ov_vlink_snapshot (snapshot_id),
      INDEX idx_ov_vlink_expires (expires_at)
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

function getRows(res) {
  if (Array.isArray(res && res.results)) return res.results;
  if (Array.isArray(res)) return res;
  return [];
}

function formatSnapshotMeta(row) {
  return {
    id: row.id,
    worldId: row.world_id,
    label: row.label || '',
    kind: row.kind || 'manual',
    chunkCount: Number(row.chunk_count) || 0,
    byteSize: Number(row.byte_size) || 0,
    sha256: row.sha256 || '',
    storageBacked: Boolean(row.storage_id),
    createdAt: Number(row.created_at) || 0
  };
}

function formatVisitLink(row, now) {
  const expiresAt = Number(row.expires_at) || 0;
  const revoked = Number(row.revoked) === 1;
  const expired = !revoked && expiresAt > 0 && expiresAt <= now;
  return {
    token: row.token,
    worldId: row.world_id,
    snapshotId: row.snapshot_id,
    ownerName: row.owner_name || '',
    worldName: row.world_name || '',
    seed: Number(row.seed) || 0,
    mode: row.mode || 'default',
    allowFly: Number(row.allow_fly) !== 0,
    expiresAt,
    views: Number(row.views) || 0,
    revoked,
    expired,
    active: !revoked && !expired,
    path: `/?visit=${encodeURIComponent(row.token)}`,
    url: `${PUBLIC_BASE_URL}/?visit=${encodeURIComponent(row.token)}`,
    createdAt: Number(row.created_at) || 0
  };
}

function formatWorldMeta(row) {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    seed: Number(row.seed) || 0,
    worldMode: row.world_mode || 'default',
    gameMode: row.game_mode || 'survival',
    dayCount: Number(row.day_count) || 1,
    playTimeSec: Number(row.play_time_sec) || 0,
    blocksModified: Number(row.blocks_modified) || 0,
    payloadEncoding: row.payload_encoding || 'json',
    updatedAt: Number(row.updated_at) || 0,
    createdAt: Number(row.created_at) || 0
  };
}

// =============================================================================
// Retention Pruning (Max 15 per world, preferring oldest 'auto' first)
// =============================================================================

async function pruneSnapshotsForWorld(db, storage, worldId, ownerId, protectedIds) {
  const res = await db.prepare(
    `SELECT id, kind, storage_id, created_at
     FROM ov_world_snapshots
     WHERE world_id = ? AND owner_id = ?
     ORDER BY created_at ASC, id ASC`
  ).bind(worldId, ownerId).all();

  const rows = getRows(res);
  if (rows.length <= MAX_SNAPSHOTS_PER_WORLD) {
    return [];
  }

  const keepSet = new Set(protectedIds || []);
  let excess = rows.length - MAX_SNAPSHOTS_PER_WORLD;
  const toPrune = [];
  const picked = new Set();

  // Priority order for pruning: oldest 'auto' first, then oldest 'pre_rollback', then oldest 'manual'
  const priorityKinds = ['auto', 'pre_rollback', 'manual'];
  for (let p = 0; p < priorityKinds.length && excess > 0; p++) {
    const targetKind = priorityKinds[p];
    for (let i = 0; i < rows.length && excess > 0; i++) {
      const r = rows[i];
      if (picked.has(r.id) || keepSet.has(r.id)) continue;
      if (r.kind === targetKind) {
        picked.add(r.id);
        toPrune.push(r);
        excess--;
      }
    }
  }

  // Fallback if all remaining are unknown kinds
  for (let i = 0; i < rows.length && excess > 0; i++) {
    const r = rows[i];
    if (picked.has(r.id) || keepSet.has(r.id)) continue;
    picked.add(r.id);
    toPrune.push(r);
    excess--;
  }

  const prunedIds = [];
  for (let i = 0; i < toPrune.length; i++) {
    const victim = toPrune[i];
    await db.prepare(
      'DELETE FROM ov_world_snapshots WHERE id = ? AND owner_id = ?'
    ).bind(victim.id, ownerId).run();
    await db.prepare(
      'UPDATE ov_visit_links SET revoked = 1 WHERE snapshot_id = ? AND owner_id = ?'
    ).bind(victim.id, ownerId).run();
    if (victim.storage_id) {
      await deleteSnapshotBlob(storage, victim.storage_id);
    }
    prunedIds.push(victim.id);
  }

  return prunedIds;
}

async function createSnapshotInternal(db, storage, worldRow, ownerId, opts, now) {
  const kind = VALID_KINDS.has(opts.kind) ? opts.kind : 'manual';
  const defaultLabel = kind === 'auto'
    ? 'Auto Snapshot'
    : (kind === 'pre_rollback' ? `Pre-rollback safety (${worldRow.name})` : 'Manual Snapshot');
  const label = cleanText(opts.label, 120, defaultLabel);
  const encoding = normalizeEncoding(opts.encoding, worldRow.payload_encoding || 'json');
  const worldDataStr = opts.worldDataStr;

  const blobString = buildSnapshotBlobString(worldRow, worldDataStr, encoding, opts.worldMeta);
  const byteSize = utf8ByteLength(blobString);
  if (byteSize > MAX_SNAPSHOT_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Snapshot exceeds 4.5 MiB limit (${byteSize} bytes)`
    };
  }

  const contentSha256 = await sha256Hex(`${encoding}:${worldDataStr}`);
  const force = Boolean(opts.force) || kind === 'pre_rollback';

  const latest = await db.prepare(
    `SELECT id, world_id, owner_id, label, kind, chunk_count, byte_size, sha256, storage_id, created_at
     FROM ov_world_snapshots
     WHERE world_id = ? AND owner_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 1`
  ).bind(worldRow.id, ownerId).first();

  if (!force && latest && latest.sha256 === contentSha256) {
    return {
      ok: true,
      status: 200,
      deduped: true,
      snapshot: formatSnapshotMeta(latest),
      prunedIds: []
    };
  }

  const prevTs = latest ? (Number(latest.created_at) || 0) : 0;
  const snapCreatedAt = now > prevTs ? now : prevTs + 1;

  const chunkCount = inferChunkCount(worldDataStr, encoding, opts.chunkCount);
  const snapshotId = `snap_${randomHex(10)}`;
  const stored = await uploadSnapshotBlob(storage, blobString);

  await db.prepare(
    `INSERT INTO ov_world_snapshots (
      id, world_id, owner_id, label, kind, chunk_count, byte_size,
      sha256, storage_id, payload_blob, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    snapshotId,
    worldRow.id,
    ownerId,
    label,
    kind,
    chunkCount,
    byteSize,
    contentSha256,
    stored.storageId,
    stored.payloadBlob,
    snapCreatedAt
  ).run();

  const protectedIds = [snapshotId];
  if (Array.isArray(opts.protectedIds)) {
    for (let i = 0; i < opts.protectedIds.length; i++) {
      protectedIds.push(opts.protectedIds[i]);
    }
  }
  const prunedIds = await pruneSnapshotsForWorld(db, storage, worldRow.id, ownerId, protectedIds);

  return {
    ok: true,
    status: 201,
    deduped: false,
    usedStorage: stored.usedStorage,
    snapshot: formatSnapshotMeta({
      id: snapshotId,
      world_id: worldRow.id,
      owner_id: ownerId,
      label,
      kind,
      chunk_count: chunkCount,
      byte_size: byteSize,
      sha256: contentSha256,
      storage_id: stored.storageId,
      created_at: snapCreatedAt
    }),
    prunedIds
  };
}

function resolveTtlExpiresAt(body, now) {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const MAX_TTL_MS = 365 * DAY_MS;

  if (body.ttl !== undefined && body.ttl !== null && body.ttl !== '') {
    const t = String(body.ttl).trim().toLowerCase();
    if (t === 'never' || t === 'none' || t === '0') return 0;
    const dayMatch = t.match(/^(\d{1,3})d$/);
    if (dayMatch) {
      const days = Math.max(1, Math.min(365, parseInt(dayMatch[1], 10)));
      return now + days * DAY_MS;
    }
    const hourMatch = t.match(/^(\d{1,4})h$/);
    if (hourMatch) {
      const hours = Math.max(1, Math.min(365 * 24, parseInt(hourMatch[1], 10)));
      return now + hours * 60 * 60 * 1000;
    }
  }

  if (body.ttlDays !== undefined && body.ttlDays !== null && body.ttlDays !== '') {
    const days = Number(body.ttlDays);
    if (Number.isFinite(days)) {
      if (days <= 0) return 0;
      return now + Math.min(365, days) * DAY_MS;
    }
  }

  if (body.expiresInMs !== undefined && body.expiresInMs !== null && body.expiresInMs !== '') {
    const ms = Number(body.expiresInMs);
    if (Number.isFinite(ms)) {
      if (ms <= 0) return 0;
      return now + Math.min(MAX_TTL_MS, Math.floor(ms));
    }
  }

  // Default: 30 days
  return now + 30 * DAY_MS;
}

// =============================================================================
// HTTP Handlers
// =============================================================================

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

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  const visitToken = cleanText(url.searchParams.get('visit'), 64, '');
  const snapshotId = cleanText(url.searchParams.get('snapshotId'), 64, '');
  const worldId = cleanText(url.searchParams.get('worldId'), 48, '');

  try {
    await ensureSchema(db);

    // -------------------------------------------------------------------------
    // 1. PUBLIC Read-Only Spectator Endpoint: GET /api/snapshots?visit=<token>
    // -------------------------------------------------------------------------
    if (visitToken) {
      if (!VISIT_TOKEN_RE.test(visitToken)) {
        return jsonResponse(request, { ok: false, error: 'Invalid visit token format' }, 400);
      }

      const link = await db.prepare(
        `SELECT token, world_id, snapshot_id, owner_name, world_name, seed, mode,
                allow_fly, expires_at, views, revoked, created_at
         FROM ov_visit_links
         WHERE token = ?`
      ).bind(visitToken).first();

      if (!link) {
        return jsonResponse(request, { ok: false, error: 'Visit link not found' }, 404);
      }
      if (Number(link.revoked) === 1) {
        return jsonResponse(request, {
          ok: false,
          code: 'LINK_REVOKED',
          error: 'This visit link has been revoked'
        }, 410);
      }
      const expiresAt = Number(link.expires_at) || 0;
      if (expiresAt > 0 && expiresAt <= now) {
        return jsonResponse(request, {
          ok: false,
          code: 'LINK_EXPIRED',
          error: 'This visit link has expired'
        }, 410);
      }

      const snapRow = await db.prepare(
        `SELECT id, label, kind, chunk_count, byte_size, sha256, storage_id, payload_blob, created_at
         FROM ov_world_snapshots
         WHERE id = ? AND world_id = ?`
      ).bind(link.snapshot_id, link.world_id).first();

      if (!snapRow) {
        return jsonResponse(request, { ok: false, error: 'World snapshot unavailable' }, 404);
      }

      const rawBlob = await readSnapshotBlob(storage, snapRow);
      if (!rawBlob) {
        return jsonResponse(request, { ok: false, error: 'Snapshot payload unavailable' }, 404);
      }

      const parsed = parseSnapshotBlobString(rawBlob);
      if (!parsed || !parsed.worldData) {
        return jsonResponse(request, { ok: false, error: 'Snapshot payload unreadable' }, 500);
      }

      await db.prepare(
        'UPDATE ov_visit_links SET views = views + 1 WHERE token = ?'
      ).bind(visitToken).run();

      const nextViews = (Number(link.views) || 0) + 1;

      // Public response strictly omits owner_id, storage_id, and any private account details
      return jsonResponse(request, {
        ok: true,
        readOnly: true,
        visit: {
          token: link.token,
          worldName: link.world_name || (parsed.worldMeta && parsed.worldMeta.name) || 'Shared World',
          ownerName: link.owner_name || 'Builder',
          seed: Number(link.seed) || (parsed.worldMeta ? Number(parsed.worldMeta.seed) || 0 : 0),
          worldMode: link.mode || (parsed.worldMeta && parsed.worldMeta.worldMode) || 'default',
          allowFly: Number(link.allow_fly) !== 0,
          views: nextViews,
          expiresAt,
          createdAt: Number(link.created_at) || 0
        },
        snapshot: {
          id: snapRow.id,
          label: snapRow.label || '',
          chunkCount: Number(snapRow.chunk_count) || 0,
          byteSize: Number(snapRow.byte_size) || 0,
          sha256: snapRow.sha256 || '',
          encoding: parsed.encoding,
          worldMeta: parsed.worldMeta,
          worldData: parsed.worldData,
          createdAt: Number(snapRow.created_at) || 0
        },
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Authenticated owner endpoints: ?snapshotId=<id> or ?worldId=<id>
    // -------------------------------------------------------------------------
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    // 2. Fetch full snapshot payload for owner restore/download
    if (snapshotId) {
      if (!SNAPSHOT_ID_RE.test(snapshotId)) {
        return jsonResponse(request, { ok: false, error: 'Invalid snapshotId' }, 400);
      }

      const snapRow = await db.prepare(
        `SELECT id, world_id, owner_id, label, kind, chunk_count, byte_size,
                sha256, storage_id, payload_blob, created_at
         FROM ov_world_snapshots
         WHERE id = ? AND owner_id = ?`
      ).bind(snapshotId, me.id).first();

      if (!snapRow) {
        return jsonResponse(request, { ok: false, error: 'Snapshot not found' }, 404);
      }

      const rawBlob = await readSnapshotBlob(storage, snapRow);
      if (!rawBlob) {
        return jsonResponse(request, { ok: false, error: 'Snapshot payload unavailable' }, 404);
      }
      const parsed = parseSnapshotBlobString(rawBlob);
      if (!parsed || !parsed.worldData) {
        return jsonResponse(request, { ok: false, error: 'Snapshot payload corrupted or unreadable' }, 500);
      }

      return jsonResponse(request, {
        ok: true,
        snapshot: {
          ...formatSnapshotMeta(snapRow),
          encoding: parsed.encoding,
          worldMeta: parsed.worldMeta,
          worldData: parsed.worldData
        },
        serverTime: now
      }, 200);
    }

    // 3. List snapshots & visit links for an owned world (excludes heavy payload_blob)
    if (worldId) {
      if (!WORLD_ID_RE.test(worldId)) {
        return jsonResponse(request, { ok: false, error: 'Invalid worldId' }, 400);
      }

      const worldRow = await db.prepare(
        `SELECT id, user_id, name, seed, world_mode, game_mode, day_count,
                play_time_sec, blocks_modified, payload_encoding, updated_at, created_at
         FROM ov_worlds
         WHERE id = ? AND user_id = ?`
      ).bind(worldId, me.id).first();

      if (!worldRow) {
        return jsonResponse(request, { ok: false, error: 'World not found' }, 404);
      }

      const snapRes = await db.prepare(
        `SELECT id, world_id, owner_id, label, kind, chunk_count, byte_size,
                sha256, storage_id, created_at
         FROM ov_world_snapshots
         WHERE world_id = ? AND owner_id = ?
         ORDER BY created_at DESC, id DESC`
      ).bind(worldId, me.id).all();

      const linkRes = await db.prepare(
        `SELECT token, world_id, snapshot_id, owner_name, world_name, seed, mode,
                allow_fly, expires_at, views, revoked, created_at
         FROM ov_visit_links
         WHERE world_id = ? AND owner_id = ?
         ORDER BY created_at DESC`
      ).bind(worldId, me.id).all();

      const includeInactive = url.searchParams.get('includeInactive') === '1';
      const snapshots = getRows(snapRes).map(formatSnapshotMeta);
      const formattedLinks = getRows(linkRes).map((r) => formatVisitLink(r, now));
      const visitLinks = includeInactive
        ? formattedLinks
        : formattedLinks.filter((l) => l.active);

      return jsonResponse(request, {
        ok: true,
        worldId,
        world: formatWorldMeta(worldRow),
        maxSnapshots: MAX_SNAPSHOTS_PER_WORLD,
        snapshots,
        visitLinks,
        serverTime: now
      }, 200);
    }

    return jsonResponse(request, {
      ok: false,
      error: 'Specify worldId, snapshotId, or visit query parameter'
    }, 400);
  } catch (err) {
    console.error('[api/snapshots GET]', err && err.message ? err.message : err);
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
  try {
    const text = await request.text();
    if (text && utf8ByteLength(text) > MAX_BODY_BYTES) {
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

    const action = cleanText(body.action, 32, '').toLowerCase();

    // -------------------------------------------------------------------------
    // Action: create_snapshot
    // -------------------------------------------------------------------------
    if (action === 'create_snapshot') {
      const worldId = cleanText(body.worldId !== undefined ? body.worldId : body.world_id, 48, '');
      if (!WORLD_ID_RE.test(worldId)) {
        return jsonResponse(request, { ok: false, error: 'Valid worldId is required' }, 400);
      }

      const worldRow = await db.prepare(
        `SELECT id, user_id, name, seed, world_mode, game_mode, day_count,
                play_time_sec, blocks_modified, payload_encoding, world_data,
                updated_at, created_at
         FROM ov_worlds
         WHERE id = ? AND user_id = ?`
      ).bind(worldId, me.id).first();

      if (!worldRow) {
        return jsonResponse(request, { ok: false, error: 'World not found' }, 404);
      }

      const rawPayload = body.worldData !== undefined
        ? body.worldData
        : (body.world_data !== undefined ? body.world_data : body.payload);

      let worldDataStr;
      if (rawPayload !== undefined && rawPayload !== null) {
        worldDataStr = serializePayloadInput(rawPayload);
        if (!worldDataStr) {
          return jsonResponse(request, { ok: false, error: 'Invalid snapshot payload' }, 400);
        }
      } else {
        worldDataStr = worldRow.world_data;
      }
      if (!worldDataStr || typeof worldDataStr !== 'string') {
        return jsonResponse(request, { ok: false, error: 'World has no saved data to snapshot' }, 400);
      }

      const rawKind = cleanText(body.kind, 16, 'manual').toLowerCase();
      const kind = rawKind === 'auto' ? 'auto' : 'manual';
      const encoding = normalizeEncoding(
        body.encoding !== undefined ? body.encoding : (body.payloadEncoding !== undefined ? body.payloadEncoding : body.payload_encoding),
        worldRow.payload_encoding || 'json'
      );

      const created = await createSnapshotInternal(
        db,
        storage,
        worldRow,
        me.id,
        {
          kind,
          label: body.label,
          encoding,
          worldDataStr,
          worldMeta: body.worldMeta || body.world_meta,
          chunkCount: body.chunkCount !== undefined ? body.chunkCount : body.chunk_count,
          force: Boolean(body.force)
        },
        now
      );

      if (!created.ok) {
        return jsonResponse(request, { ok: false, error: created.error }, created.status || 400);
      }

      return jsonResponse(request, {
        ok: true,
        action: 'create_snapshot',
        deduped: created.deduped,
        usedStorage: Boolean(created.usedStorage),
        snapshot: created.snapshot,
        prunedIds: created.prunedIds,
        serverTime: now
      }, created.status);
    }

    // -------------------------------------------------------------------------
    // Action: rollback (atomic: pre_rollback safety snapshot BEFORE restoring ov_worlds)
    // -------------------------------------------------------------------------
    if (action === 'rollback') {
      const worldId = cleanText(body.worldId !== undefined ? body.worldId : body.world_id, 48, '');
      const snapshotId = cleanText(body.snapshotId !== undefined ? body.snapshotId : body.snapshot_id, 64, '');
      if (!WORLD_ID_RE.test(worldId) || !SNAPSHOT_ID_RE.test(snapshotId)) {
        return jsonResponse(request, { ok: false, error: 'Valid worldId and snapshotId are required' }, 400);
      }

      const worldRow = await db.prepare(
        `SELECT id, user_id, name, seed, world_mode, game_mode, day_count,
                play_time_sec, blocks_modified, payload_encoding, world_data,
                updated_at, created_at
         FROM ov_worlds
         WHERE id = ? AND user_id = ?`
      ).bind(worldId, me.id).first();

      if (!worldRow) {
        return jsonResponse(request, { ok: false, error: 'World not found' }, 404);
      }

      const targetSnap = await db.prepare(
        `SELECT id, world_id, owner_id, label, kind, chunk_count, byte_size,
                sha256, storage_id, payload_blob, created_at
         FROM ov_world_snapshots
         WHERE id = ? AND world_id = ? AND owner_id = ?`
      ).bind(snapshotId, worldId, me.id).first();

      if (!targetSnap) {
        return jsonResponse(request, { ok: false, error: 'Target snapshot not found' }, 404);
      }

      const rawTargetBlob = await readSnapshotBlob(storage, targetSnap);
      if (!rawTargetBlob) {
        return jsonResponse(request, { ok: false, error: 'Target snapshot payload unavailable' }, 404);
      }
      const parsedTarget = parseSnapshotBlobString(rawTargetBlob);
      if (!parsedTarget || !parsedTarget.worldData) {
        return jsonResponse(request, { ok: false, error: 'Target snapshot payload is corrupted' }, 500);
      }

      // Step 1: Capture mandatory pre_rollback safety snapshot of CURRENT world state BEFORE overwriting!
      const safetySnap = await createSnapshotInternal(
        db,
        storage,
        worldRow,
        me.id,
        {
          kind: 'pre_rollback',
          label: cleanText(body.safetyLabel, 120, `Before rollback to ${targetSnap.label || targetSnap.id}`),
          encoding: worldRow.payload_encoding || 'json',
          worldDataStr: worldRow.world_data,
          force: true,
          protectedIds: [targetSnap.id]
        },
        now
      );

      if (!safetySnap.ok) {
        return jsonResponse(request, {
          ok: false,
          error: 'Could not save pre-rollback safety snapshot; world was not modified'
        }, safetySnap.status || 500);
      }

      // Step 2: Restore target snapshot into ov_worlds
      const m = parsedTarget.worldMeta || {};
      const nextName = cleanText(m.name, 80, worldRow.name);
      const nextSeed = normalizeSeed(m.seed, Number(worldRow.seed));
      const nextWorldMode = normalizeModeSlug(m.worldMode, worldRow.world_mode || 'default');
      const nextGameMode = normalizeModeSlug(m.gameMode, worldRow.game_mode || 'survival');
      const nextDayCount = clampInt(m.dayCount, 1, 1000000, Number(worldRow.day_count) || 1);
      const nextPlayTimeSec = clampInt(m.playTimeSec, 0, 1000000000, Number(worldRow.play_time_sec) || 0);
      const nextBlocksModified = clampInt(m.blocksModified, 0, 100000000, Number(worldRow.blocks_modified) || 0);
      const nextEncoding = normalizeEncoding(parsedTarget.encoding, worldRow.payload_encoding || 'json');

      const rollbackUpdatedAt = Math.max(now, (Number(worldRow.updated_at) || 0) + 1);

      await db.prepare(
        `UPDATE ov_worlds
         SET name = ?, seed = ?, world_mode = ?, game_mode = ?, day_count = ?,
             play_time_sec = ?, blocks_modified = ?, payload_encoding = ?,
             world_data = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).bind(
        nextName,
        nextSeed,
        nextWorldMode,
        nextGameMode,
        nextDayCount,
        nextPlayTimeSec,
        nextBlocksModified,
        nextEncoding,
        parsedTarget.worldData,
        rollbackUpdatedAt,
        worldId,
        me.id
      ).run();

      const updatedWorld = formatWorldMeta({
        id: worldId,
        user_id: me.id,
        name: nextName,
        seed: nextSeed,
        world_mode: nextWorldMode,
        game_mode: nextGameMode,
        day_count: nextDayCount,
        play_time_sec: nextPlayTimeSec,
        blocks_modified: nextBlocksModified,
        payload_encoding: nextEncoding,
        updated_at: rollbackUpdatedAt,
        created_at: worldRow.created_at
      });

      return jsonResponse(request, {
        ok: true,
        action: 'rollback',
        worldId,
        restoredSnapshotId: targetSnap.id,
        preRollbackSnapshot: safetySnap.snapshot,
        world: updatedWorld,
        payload: {
          encoding: nextEncoding,
          worldMeta: parsedTarget.worldMeta,
          worldData: parsedTarget.worldData
        },
        serverTime: now
      }, 200);
    }

    // -------------------------------------------------------------------------
    // Action: create_visit_link
    // -------------------------------------------------------------------------
    if (action === 'create_visit_link') {
      const worldId = cleanText(body.worldId !== undefined ? body.worldId : body.world_id, 48, '');
      if (!WORLD_ID_RE.test(worldId)) {
        return jsonResponse(request, { ok: false, error: 'Valid worldId is required' }, 400);
      }

      const worldRow = await db.prepare(
        `SELECT id, user_id, name, seed, world_mode, game_mode, day_count,
                play_time_sec, blocks_modified, payload_encoding, world_data,
                updated_at, created_at
         FROM ov_worlds
         WHERE id = ? AND user_id = ?`
      ).bind(worldId, me.id).first();

      if (!worldRow) {
        return jsonResponse(request, { ok: false, error: 'World not found' }, 404);
      }

      let targetSnapshotId = cleanText(
        body.snapshotId !== undefined ? body.snapshotId : body.snapshot_id,
        64,
        ''
      );

      if (targetSnapshotId) {
        if (!SNAPSHOT_ID_RE.test(targetSnapshotId)) {
          return jsonResponse(request, { ok: false, error: 'Invalid snapshotId' }, 400);
        }
        const ownedSnap = await db.prepare(
          'SELECT id FROM ov_world_snapshots WHERE id = ? AND world_id = ? AND owner_id = ?'
        ).bind(targetSnapshotId, worldId, me.id).first();
        if (!ownedSnap) {
          return jsonResponse(request, { ok: false, error: 'Snapshot not found' }, 404);
        }
      } else {
        const latest = await db.prepare(
          `SELECT id
           FROM ov_world_snapshots
           WHERE world_id = ? AND owner_id = ?
           ORDER BY created_at DESC, id DESC
           LIMIT 1`
        ).bind(worldId, me.id).first();

        if (latest) {
          targetSnapshotId = latest.id;
        } else {
          // Automatically capture an initial snapshot so visit link always points to a frozen state
          const autoSnap = await createSnapshotInternal(
            db,
            storage,
            worldRow,
            me.id,
            {
              kind: 'manual',
              label: `Shared Visit Snapshot (${worldRow.name})`,
              encoding: worldRow.payload_encoding || 'json',
              worldDataStr: worldRow.world_data,
              force: true
            },
            now
          );
          if (!autoSnap.ok) {
            return jsonResponse(request, { ok: false, error: autoSnap.error }, autoSnap.status || 400);
          }
          targetSnapshotId = autoSnap.snapshot.id;
        }
      }

      const activeLinksRes = await db.prepare(
        'SELECT token, expires_at FROM ov_visit_links WHERE world_id = ? AND owner_id = ? AND revoked = 0'
      ).bind(worldId, me.id).all();
      const activeRows = Array.isArray(activeLinksRes && activeLinksRes.results)
        ? activeLinksRes.results
        : (Array.isArray(activeLinksRes) ? activeLinksRes : []);
      const activeLinks = activeRows.filter((l) => !Number(l.expires_at) || Number(l.expires_at) > now);
      if (activeLinks.length >= MAX_VISIT_LINKS_PER_WORLD) {
        return jsonResponse(request, {
          ok: false,
          code: 'QUOTA_EXCEEDED',
          error: `Maximum ${MAX_VISIT_LINKS_PER_WORLD} active visit links per world reached`
        }, 403);
      }

      const token = randomVisitToken();
      const allowFly = (body.allowFly !== false && body.allow_fly !== false) ? 1 : 0;
      const expiresAt = resolveTtlExpiresAt(body, now);

      await db.prepare(
        `INSERT INTO ov_visit_links (
          token, world_id, snapshot_id, owner_id, owner_name, world_name,
          seed, mode, allow_fly, expires_at, views, revoked, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
      ).bind(
        token,
        worldRow.id,
        targetSnapshotId,
        me.id,
        cleanText(me.username, 48, 'Builder'),
        cleanText(worldRow.name, 80, 'World'),
        normalizeSeed(worldRow.seed, 1),
        normalizeModeSlug(worldRow.world_mode, 'default'),
        allowFly,
        expiresAt,
        now
      ).run();

      const visitLink = formatVisitLink({
        token,
        world_id: worldRow.id,
        snapshot_id: targetSnapshotId,
        owner_name: cleanText(me.username, 48, 'Builder'),
        world_name: cleanText(worldRow.name, 80, 'World'),
        seed: normalizeSeed(worldRow.seed, 1),
        mode: normalizeModeSlug(worldRow.world_mode, 'default'),
        allow_fly: allowFly,
        expires_at: expiresAt,
        views: 0,
        revoked: 0,
        created_at: now
      }, now);

      return jsonResponse(request, {
        ok: true,
        action: 'create_visit_link',
        visitLink,
        url: visitLink.url,
        serverTime: now
      }, 201);
    }

    // -------------------------------------------------------------------------
    // Action: revoke_visit_link
    // -------------------------------------------------------------------------
    if (action === 'revoke_visit_link') {
      const token = cleanText(body.token, 64, '');
      if (!VISIT_TOKEN_RE.test(token)) {
        return jsonResponse(request, { ok: false, error: 'Valid visit link token is required' }, 400);
      }

      const existing = await db.prepare(
        'SELECT token, owner_id FROM ov_visit_links WHERE token = ? AND owner_id = ?'
      ).bind(token, me.id).first();

      if (!existing) {
        return jsonResponse(request, { ok: false, error: 'Visit link not found' }, 404);
      }

      await db.prepare(
        'UPDATE ov_visit_links SET revoked = 1 WHERE token = ? AND owner_id = ?'
      ).bind(token, me.id).run();

      return jsonResponse(request, {
        ok: true,
        action: 'revoke_visit_link',
        token,
        revoked: true,
        serverTime: now
      }, 200);
    }

    return jsonResponse(request, {
      ok: false,
      error: `Unsupported snapshots action: ${action || '(none)'}`
    }, 400);
  } catch (err) {
    console.error('[api/snapshots POST]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function PUT(request) {
  return jsonResponse(request, {
    ok: false,
    error: 'Use POST /api/snapshots with an action (create_snapshot, rollback, create_visit_link, revoke_visit_link)'
  }, 405, { Allow: 'GET, POST, DELETE, OPTIONS' });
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

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    let snapshotId = cleanText(url.searchParams.get('snapshotId'), 64, '');
    if (!snapshotId) {
      try {
        const text = await request.text();
        if (text && utf8ByteLength(text) <= 4096 && text.trim()) {
          const parsed = safeJsonParse(text);
          if (parsed && (parsed.snapshotId || parsed.snapshot_id)) {
            snapshotId = cleanText(parsed.snapshotId || parsed.snapshot_id, 64, '');
          }
        }
      } catch (_) {}
    }

    if (!SNAPSHOT_ID_RE.test(snapshotId)) {
      return jsonResponse(request, { ok: false, error: 'Valid snapshotId is required' }, 400);
    }

    const existing = await db.prepare(
      'SELECT id, world_id, owner_id, storage_id FROM ov_world_snapshots WHERE id = ? AND owner_id = ?'
    ).bind(snapshotId, me.id).first();

    if (!existing) {
      return jsonResponse(request, { ok: false, error: 'Snapshot not found' }, 404);
    }

    await db.prepare(
      'DELETE FROM ov_world_snapshots WHERE id = ? AND owner_id = ?'
    ).bind(snapshotId, me.id).run();

    // Revoke any visit links pointing to the deleted snapshot so stale links fail cleanly
    await db.prepare(
      'UPDATE ov_visit_links SET revoked = 1 WHERE snapshot_id = ? AND owner_id = ?'
    ).bind(snapshotId, me.id).run();

    let storageCleaned = false;
    if (existing.storage_id) {
      storageCleaned = await deleteSnapshotBlob(storage, existing.storage_id);
    }

    return jsonResponse(request, {
      ok: true,
      deleted: true,
      snapshotId,
      storageCleaned,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/snapshots DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}
