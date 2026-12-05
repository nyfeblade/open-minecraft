// Spacefast Function: /api/worlds
// Authenticated Cloud World Saves listing (metadata-only) and creation/upsert backed by env.DB (MySQL).

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_WORLDS_PER_ACCOUNT = 10;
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

function normalizeTimestamp(val, now) {
  if (val === undefined || val === null || val === '') return now;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return now;
  // Never allow future-forged timestamps beyond server clock
  return Math.min(now, Math.floor(n));
}

function normalizeWorldId(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const s = String(raw).trim();
  if (!WORLD_ID_RE.test(s)) return false;
  return s;
}

function generateWorldId() {
  return `w_${randomHex(10)}`;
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
  if (raw === undefined || raw === null) {
    return { ok: false, status: 400, error: 'world_data is required' };
  }
  let serialized;
  if (typeof raw === 'string') {
    serialized = raw;
  } else if (typeof raw === 'object') {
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

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }
  const omitThumbnails = url.searchParams.get('omitThumbnails') === '1'
    || url.searchParams.get('fields') === 'meta';

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const selectCols = omitThumbnails
      ? `id, user_id, name, seed, world_mode, game_mode, day_count,
         play_time_sec, blocks_modified, payload_encoding,
         updated_at, created_at`
      : `id, user_id, name, seed, world_mode, game_mode, day_count,
         play_time_sec, blocks_modified, thumbnail, payload_encoding,
         updated_at, created_at`;

    const res = await db.prepare(
      `SELECT ${selectCols}
       FROM ov_worlds
       WHERE user_id = ?
       ORDER BY updated_at DESC`
    ).bind(me.id).all();

    const rows = Array.isArray(res && res.results) ? res.results : (Array.isArray(res) ? res : []);
    const worlds = rows.map(formatWorldMeta);

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      worlds,
      count: worlds.length,
      maxWorlds: MAX_WORLDS_PER_ACCOUNT,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/worlds GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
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

    const parsedId = normalizeWorldId(body.id);
    if (parsedId === false) {
      return jsonResponse(request, {
        ok: false,
        error: 'World id must be 1-48 characters using letters, numbers, underscores, or hyphens'
      }, 400);
    }
    const worldId = parsedId || generateWorldId();

    const thumbCheck = validateThumbnail(body.thumbnail);
    if (!thumbCheck.ok) {
      return jsonResponse(request, { ok: false, error: thumbCheck.error }, thumbCheck.status);
    }

    const rawWorldData = body.world_data !== undefined ? body.world_data : body.worldData;
    const dataCheck = serializeWorldData(rawWorldData);
    if (!dataCheck.ok) {
      return jsonResponse(request, { ok: false, error: dataCheck.error }, dataCheck.status);
    }

    const existing = await db.prepare(
      `SELECT id, user_id, name, seed, world_mode, game_mode, day_count,
              play_time_sec, blocks_modified, thumbnail, payload_encoding,
              updated_at, created_at
       FROM ov_worlds
       WHERE id = ?`
    ).bind(worldId).first();

    if (existing && existing.user_id !== me.id) {
      return jsonResponse(request, {
        ok: false,
        error: 'Cannot save world with the specified ID'
      }, 403);
    }

    const name = cleanText(
      body.name,
      80,
      existing ? existing.name : 'New World'
    );
    const seed = normalizeSeed(
      body.seed,
      existing ? Number(existing.seed) : 1
    );
    const worldMode = normalizeModeSlug(
      body.world_mode !== undefined ? body.world_mode : body.worldMode,
      existing ? existing.world_mode : 'default',
      24
    );
    const gameMode = normalizeModeSlug(
      body.game_mode !== undefined ? body.game_mode : body.gameMode,
      existing ? existing.game_mode : 'survival',
      24
    );
    const dayCount = clampInt(
      body.day_count !== undefined ? body.day_count : body.dayCount,
      1,
      1000000,
      existing ? Number(existing.day_count) : 1
    );
    const playTimeSec = clampInt(
      body.play_time_sec !== undefined ? body.play_time_sec : body.playTimeSec,
      0,
      1000000000,
      existing ? Number(existing.play_time_sec) : 0
    );
    const blocksModified = clampInt(
      body.blocks_modified !== undefined ? body.blocks_modified : body.blocksModified,
      0,
      100000000,
      existing ? Number(existing.blocks_modified) : 0
    );
    const payloadEncoding = normalizeEncoding(
      body.payload_encoding !== undefined ? body.payload_encoding : body.payloadEncoding,
      existing ? existing.payload_encoding : 'json'
    );
    const thumbnail = body.thumbnail !== undefined
      ? thumbCheck.value
      : (existing ? (existing.thumbnail || '') : '');

    const rawUpdatedAt = body.updated_at !== undefined ? body.updated_at : body.updatedAt;
    const rawCreatedAt = body.created_at !== undefined ? body.created_at : body.createdAt;
    const updatedAt = normalizeTimestamp(rawUpdatedAt, now);

    if (existing) {
      const rawExpected = body.expected_updated_at !== undefined
        ? body.expected_updated_at
        : (body.expectedUpdatedAt !== undefined ? body.expectedUpdatedAt : body.baseUpdatedAt);
      const expectedTs = rawExpected !== undefined && rawExpected !== null && rawExpected !== ''
        ? normalizeTimestamp(rawExpected, now)
        : null;
      const serverUpdatedAt = Number(existing.updated_at) || 0;
      if (!body.force && expectedTs !== null && expectedTs > 0 && serverUpdatedAt > expectedTs) {
        return jsonResponse(request, {
          ok: false,
          conflict: true,
          error: 'Cloud world has a newer version on the server',
          serverWorld: formatWorldMeta(existing),
          serverTime: now
        }, 409);
      }
      const createdAt = Number(existing.created_at) || normalizeTimestamp(rawCreatedAt, now);
      await db.prepare(
        `UPDATE ov_worlds
         SET name = ?, seed = ?, world_mode = ?, game_mode = ?, day_count = ?,
             play_time_sec = ?, blocks_modified = ?, thumbnail = ?, payload_encoding = ?,
             world_data = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).bind(
        name,
        seed,
        worldMode,
        gameMode,
        dayCount,
        playTimeSec,
        blocksModified,
        thumbnail,
        payloadEncoding,
        dataCheck.value,
        updatedAt,
        worldId,
        me.id
      ).run();

      const savedMeta = formatWorldMeta({
        id: worldId,
        user_id: me.id,
        name,
        seed,
        world_mode: worldMode,
        game_mode: gameMode,
        day_count: dayCount,
        play_time_sec: playTimeSec,
        blocks_modified: blocksModified,
        thumbnail,
        payload_encoding: payloadEncoding,
        updated_at: updatedAt,
        created_at: createdAt
      });

      return jsonResponse(request, {
        ok: true,
        dbAvailable: true,
        updated: true,
        world: savedMeta,
        syncedAt: now,
        serverTime: now
      }, 200);
    }

    // Enforce max 10 worlds per account on newly created worlds
    const countRow = await db.prepare(
      'SELECT COUNT(*) AS cnt FROM ov_worlds WHERE user_id = ?'
    ).bind(me.id).first();
    const currentCount = Number(countRow && countRow.cnt) || 0;
    if (currentCount >= MAX_WORLDS_PER_ACCOUNT) {
      return jsonResponse(request, {
        ok: false,
        code: 'QUOTA_EXCEEDED',
        error: `Cloud world limit reached (${MAX_WORLDS_PER_ACCOUNT} worlds max per account)`,
        count: currentCount,
        maxWorlds: MAX_WORLDS_PER_ACCOUNT
      }, 403);
    }

    const createdAt = normalizeTimestamp(rawCreatedAt, updatedAt);
    try {
      await db.prepare(
        `INSERT INTO ov_worlds (
          id, user_id, name, seed, world_mode, game_mode, day_count,
          play_time_sec, blocks_modified, thumbnail, payload_encoding,
          world_data, updated_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        worldId,
        me.id,
        name,
        seed,
        worldMode,
        gameMode,
        dayCount,
        playTimeSec,
        blocksModified,
        thumbnail,
        payloadEncoding,
        dataCheck.value,
        updatedAt,
        createdAt
      ).run();
    } catch (insertErr) {
      const msg = String(insertErr && insertErr.message ? insertErr.message : insertErr);
      if (/duplicate|unique|er_dup_entry/i.test(msg)) {
        return jsonResponse(request, {
          ok: false,
          conflict: true,
          error: 'A world with this ID already exists'
        }, 409);
      }
      throw insertErr;
    }

    const savedMeta = formatWorldMeta({
      id: worldId,
      user_id: me.id,
      name,
      seed,
      world_mode: worldMode,
      game_mode: gameMode,
      day_count: dayCount,
      play_time_sec: playTimeSec,
      blocks_modified: blocksModified,
      thumbnail,
      payload_encoding: payloadEncoding,
      updated_at: updatedAt,
      created_at: createdAt
    });

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      created: true,
      world: savedMeta,
      syncedAt: now,
      serverTime: now
    }, 201);
  } catch (err) {
    console.error('[api/worlds POST]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function PUT(request) {
  return jsonResponse(request, { ok: false, error: 'Use PUT /api/worlds/:id to update a world' }, 405, {
    Allow: 'GET, POST, OPTIONS'
  });
}

export async function DELETE(request) {
  return jsonResponse(request, { ok: false, error: 'Use DELETE /api/worlds/:id to delete a world' }, 405, {
    Allow: 'GET, POST, OPTIONS'
  });
}
