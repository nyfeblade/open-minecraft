// Spacefast Function: /api/worlds/:id
// Authenticated single-world download, optimistic-locked update, and deletion backed by env.DB (MySQL).

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_WORLD_DATA_BYTES = 4 * 1024 * 1024; // 4 MB per world
const MAX_BODY_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MB outer JSON cap
const MAX_THUMBNAIL_BYTES = 65536; // 64 KB
const WORLD_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
const VALID_ENCODINGS = new Set(['json', 'rle-json', 'gzip-b64']);
const DATA_URI_IMAGE_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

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
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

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

function extractWorldId(request, context) {
  let raw = context && context.params && context.params.id ? context.params.id : '';
  if (!raw) {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length >= 3 && parts[parts.length - 2] === 'worlds') {
        raw = decodeURIComponent(parts[parts.length - 1]);
      } else {
        raw = decodeURIComponent(parts[parts.length - 1] || '');
      }
    } catch (_) {
      raw = '';
    }
  }
  const id = String(raw || '').trim();
  if (!WORLD_ID_RE.test(id)) return null;
  return id;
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

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length;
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

function normalizeSeed(val, fallback = 1) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (Number.isFinite(n)) {
    return Math.max(-9007199254740991, Math.min(9007199254740991, Math.trunc(n)));
  }
  return fallback;
}

function normalizeModeSlug(val, fallback, maxLen = 24) {
  const cleaned = String(val == null ? '' : val)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, maxLen);
  return cleaned || fallback;
}

function normalizeEncoding(val, fallback = 'json') {
  const cleaned = String(val == null ? '' : val).trim().toLowerCase();
  return VALID_ENCODINGS.has(cleaned) ? cleaned : fallback;
}

function parseOptionalTimestamp(val, now) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(now, Math.floor(n));
}

function validateThumbnail(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: '' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, status: 400, error: 'Thumbnail must be a base64 image data URI string' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: '' };
  }
  if (utf8ByteLength(trimmed) > MAX_THUMBNAIL_BYTES) {
    return { ok: false, status: 413, error: 'Thumbnail exceeds 64 KB limit' };
  }
  if (!DATA_URI_IMAGE_RE.test(trimmed)) {
    return { ok: false, status: 400, error: 'Thumbnail must be a valid base64 PNG, JPEG, or WebP data URI' };
  }
  return { ok: true, value: trimmed };
}

function serializeWorldData(raw) {
  let serialized;
  if (typeof raw === 'string') {
    serialized = raw;
  } else if (raw && typeof raw === 'object') {
    try {
      serialized = JSON.stringify(raw);
    } catch (_) {
      return { ok: false, status: 400, error: 'world_data could not be serialized as JSON' };
    }
  } else {
    return { ok: false, status: 400, error: 'world_data must be a serialized string or JSON object' };
  }
  if (!serialized || serialized.length === 0) {
    return { ok: false, status: 400, error: 'world_data cannot be empty' };
  }
  const byteLen = utf8ByteLength(serialized);
  if (byteLen > MAX_WORLD_DATA_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `World data exceeds 4 MB limit (${byteLen} bytes)`
    };
  }
  return { ok: true, value: serialized, bytes: byteLen };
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
    thumbnail: row.thumbnail || '',
    payloadEncoding: row.payload_encoding || 'json',
    updatedAt: Number(row.updated_at) || 0,
    createdAt: Number(row.created_at) || 0
  };
}

function formatWorldFull(row) {
  return {
    ...formatWorldMeta(row),
    worldData: row.world_data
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

  const worldId = extractWorldId(request, context);
  if (!worldId) {
    return jsonResponse(request, { ok: false, error: 'Invalid world id' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const row = await db.prepare(
      `SELECT id, user_id, name, seed, world_mode, game_mode, day_count,
              play_time_sec, blocks_modified, thumbnail, payload_encoding,
              world_data, updated_at, created_at
       FROM ov_worlds
       WHERE id = ? AND user_id = ?`
    ).bind(worldId, me.id).first();

    if (!row) {
      return jsonResponse(request, { ok: false, error: 'World not found' }, 404);
    }

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      world: formatWorldFull(row),
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/worlds/:id GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function PUT(request, context) {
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

  const worldId = extractWorldId(request, context);
  if (!worldId) {
    return jsonResponse(request, { ok: false, error: 'Invalid world id' }, 400);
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

    const existing = await db.prepare(
      `SELECT id, user_id, name, seed, world_mode, game_mode, day_count,
              play_time_sec, blocks_modified, thumbnail, payload_encoding,
              world_data, updated_at, created_at
       FROM ov_worlds
       WHERE id = ? AND user_id = ?`
    ).bind(worldId, me.id).first();

    if (!existing) {
      return jsonResponse(request, { ok: false, error: 'World not found' }, 404);
    }

    const force = Boolean(body.force);
    const expectedTs = parseOptionalTimestamp(
      body.expected_updated_at !== undefined
        ? body.expected_updated_at
        : (body.expectedUpdatedAt !== undefined ? body.expectedUpdatedAt : body.baseUpdatedAt),
      now
    );
    const clientUpdatedAt = parseOptionalTimestamp(
      body.updated_at !== undefined ? body.updated_at : body.updatedAt,
      now
    );

    const serverUpdatedAt = Number(existing.updated_at) || 0;
    const compareTs = expectedTs !== null ? expectedTs : clientUpdatedAt;
    if (!force && compareTs !== null && serverUpdatedAt > compareTs) {
      return jsonResponse(request, {
        ok: false,
        conflict: true,
        error: 'Cloud world has a newer version on the server',
        serverWorld: formatWorldMeta(existing),
        serverTime: now
      }, 409);
    }

    let nextThumbnail = existing.thumbnail || '';
    if (body.thumbnail !== undefined) {
      const thumbCheck = validateThumbnail(body.thumbnail);
      if (!thumbCheck.ok) {
        return jsonResponse(request, { ok: false, error: thumbCheck.error }, thumbCheck.status);
      }
      nextThumbnail = thumbCheck.value;
    }

    let nextWorldData = existing.world_data;
    const hasWorldData = body.world_data !== undefined || body.worldData !== undefined;
    if (hasWorldData) {
      const dataCheck = serializeWorldData(
        body.world_data !== undefined ? body.world_data : body.worldData
      );
      if (!dataCheck.ok) {
        return jsonResponse(request, { ok: false, error: dataCheck.error }, dataCheck.status);
      }
      nextWorldData = dataCheck.value;
    }

    const nextName = body.name !== undefined
      ? cleanText(body.name, 80, existing.name)
      : existing.name;
    const nextSeed = body.seed !== undefined
      ? normalizeSeed(body.seed, Number(existing.seed))
      : Number(existing.seed);
    const nextWorldMode = (body.world_mode !== undefined || body.worldMode !== undefined)
      ? normalizeModeSlug(
          body.world_mode !== undefined ? body.world_mode : body.worldMode,
          existing.world_mode || 'default',
          24
        )
      : (existing.world_mode || 'default');
    const nextGameMode = (body.game_mode !== undefined || body.gameMode !== undefined)
      ? normalizeModeSlug(
          body.game_mode !== undefined ? body.game_mode : body.gameMode,
          existing.game_mode || 'survival',
          24
        )
      : (existing.game_mode || 'survival');
    const nextDayCount = (body.day_count !== undefined || body.dayCount !== undefined)
      ? clampInt(
          body.day_count !== undefined ? body.day_count : body.dayCount,
          1,
          1000000,
          Number(existing.day_count) || 1
        )
      : (Number(existing.day_count) || 1);
    const nextPlayTimeSec = (body.play_time_sec !== undefined || body.playTimeSec !== undefined)
      ? clampInt(
          body.play_time_sec !== undefined ? body.play_time_sec : body.playTimeSec,
          0,
          1000000000,
          Number(existing.play_time_sec) || 0
        )
      : (Number(existing.play_time_sec) || 0);
    const nextBlocksModified = (body.blocks_modified !== undefined || body.blocksModified !== undefined)
      ? clampInt(
          body.blocks_modified !== undefined ? body.blocks_modified : body.blocksModified,
          0,
          100000000,
          Number(existing.blocks_modified) || 0
        )
      : (Number(existing.blocks_modified) || 0);
    const nextEncoding = (body.payload_encoding !== undefined || body.payloadEncoding !== undefined)
      ? normalizeEncoding(
          body.payload_encoding !== undefined ? body.payload_encoding : body.payloadEncoding,
          existing.payload_encoding || 'json'
        )
      : (existing.payload_encoding || 'json');

    const nextUpdatedAt = force
      ? Math.max(clientUpdatedAt !== null ? clientUpdatedAt : now, serverUpdatedAt + 1)
      : (clientUpdatedAt !== null ? clientUpdatedAt : now);

    await db.prepare(
      `UPDATE ov_worlds
       SET name = ?, seed = ?, world_mode = ?, game_mode = ?, day_count = ?,
           play_time_sec = ?, blocks_modified = ?, thumbnail = ?, payload_encoding = ?,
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
      nextThumbnail,
      nextEncoding,
      nextWorldData,
      nextUpdatedAt,
      worldId,
      me.id
    ).run();

    const updatedMeta = formatWorldMeta({
      id: worldId,
      user_id: me.id,
      name: nextName,
      seed: nextSeed,
      world_mode: nextWorldMode,
      game_mode: nextGameMode,
      day_count: nextDayCount,
      play_time_sec: nextPlayTimeSec,
      blocks_modified: nextBlocksModified,
      thumbnail: nextThumbnail,
      payload_encoding: nextEncoding,
      updated_at: nextUpdatedAt,
      created_at: Number(existing.created_at) || nextUpdatedAt
    });

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      world: updatedMeta,
      syncedAt: now,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/worlds/:id PUT]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function DELETE(request, context) {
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

  const worldId = extractWorldId(request, context);
  if (!worldId) {
    return jsonResponse(request, { ok: false, error: 'Invalid world id' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const existing = await db.prepare(
      'SELECT id FROM ov_worlds WHERE id = ? AND user_id = ?'
    ).bind(worldId, me.id).first();

    if (!existing) {
      return jsonResponse(request, { ok: false, error: 'World not found' }, 404);
    }

    await db.prepare(
      'DELETE FROM ov_worlds WHERE id = ? AND user_id = ?'
    ).bind(worldId, me.id).run();

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      deleted: true,
      id: worldId,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/worlds/:id DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function POST(request) {
  return jsonResponse(request, { ok: false, error: 'Use PUT /api/worlds/:id to update or POST /api/worlds to create' }, 405, {
    Allow: 'GET, PUT, DELETE, OPTIONS'
  });
}
