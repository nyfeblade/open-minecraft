// Spacefast Function: /api/replays
// Replay Mod & Build Time-Lapse Engine backend backed by env.DB (MySQL) + env.STORAGE (private objects with MySQL fallback).

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_REPLAYS_PER_ACCOUNT = 25;
const MAX_PAYLOAD_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MiB strict replay stream cap
const MAX_THUMBNAIL_BYTES = 65536; // 64 KiB raster thumbnail cap
const MAX_BODY_BYTES = MAX_PAYLOAD_BYTES + MAX_THUMBNAIL_BYTES + 16384; // 4.5 MiB + metadata/thumb headroom
const MAX_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_EVENT_COUNT = 250000;

const REPLAY_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const VALID_VISIBILITIES = new Set(['public', 'unlisted', 'private']);
const VALID_ENCODINGS = new Set(['json', 'rle-json', 'gzip-b64']);
const RASTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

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
  const st = context && context.env && context.env.STORAGE ? context.env.STORAGE : null;
  if (!st || typeof st.upload !== 'function' || typeof st.get !== 'function') return null;
  return st;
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
    if (key && !FORBIDDEN_KEYS.has(key)) {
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

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a.length || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function utf8ByteLength(str) {
  return new TextEncoder().encode(String(str)).length;
}

function prototypeSafeJsonParse(text) {
  return JSON.parse(text, (key, value) => {
    if (FORBIDDEN_KEYS.has(key)) return undefined;
    return value;
  });
}

function stripDangerousKeys(val, depth = 0) {
  if (depth > 32 || val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => stripDangerousKeys(item, depth + 1));
  }
  const out = {};
  const keys = Object.keys(val);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = stripDangerousKeys(val[k], depth + 1);
  }
  return out;
}

function cleanText(val, maxLen, fallback = '') {
  const s = String(val == null ? '' : val)
    .replace(/[\r\n\t\x00-\x1f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function normalizeSeed(val, fallback = 1) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (Number.isFinite(n)) {
    return Math.max(-9007199254740991, Math.min(9007199254740991, Math.trunc(n)));
  }
  return fallback;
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

function validateThumbData(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: '' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, status: 400, error: 'thumb_data must be a base64 PNG, JPEG, or WebP data URI string' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: '' };
  }
  if (/svg/i.test(trimmed.slice(0, 64))) {
    return { ok: false, status: 400, error: 'SVG thumbnails are not permitted; use PNG, JPEG, or WebP' };
  }
  if (utf8ByteLength(trimmed) > MAX_THUMBNAIL_BYTES) {
    return { ok: false, status: 413, error: 'Thumbnail exceeds 64 KB limit' };
  }
  if (!RASTER_DATA_URL_RE.test(trimmed)) {
    return { ok: false, status: 400, error: 'thumb_data must be a valid base64 PNG, JPEG, or WebP data URI' };
  }
  return { ok: true, value: trimmed };
}

function validateStreamPayload(rawPayload, rawEncoding) {
  if (rawPayload === undefined || rawPayload === null || rawPayload === '') {
    return { ok: false, status: 400, error: 'Replay payload is required' };
  }

  let encoding = cleanText(rawEncoding, 16, '').toLowerCase();
  let dataStr = '';

  if (typeof rawPayload === 'string') {
    dataStr = rawPayload;
    if (!encoding) {
      const trimmed = dataStr.trim();
      encoding = trimmed.startsWith('{') || trimmed.startsWith('[') ? 'json' : 'gzip-b64';
    }
    if (!VALID_ENCODINGS.has(encoding)) {
      return { ok: false, status: 400, error: 'Unsupported replay payload encoding' };
    }
    if (encoding === 'gzip-b64') {
      if (!/^[A-Za-z0-9+/=]+$/.test(dataStr)) {
        return { ok: false, status: 400, error: 'Invalid base64 replay stream' };
      }
    } else {
      // Ensure JSON strings are valid, prototype-safe JSON
      try {
        const parsed = prototypeSafeJsonParse(dataStr);
        if (!parsed || typeof parsed !== 'object') {
          return { ok: false, status: 400, error: 'Replay JSON payload must be an object' };
        }
        dataStr = JSON.stringify(parsed);
      } catch (_) {
        return { ok: false, status: 400, error: 'Replay payload contains invalid JSON' };
      }
    }
  } else if (typeof rawPayload === 'object' && !Array.isArray(rawPayload)) {
    if (!encoding) encoding = 'json';
    if (!VALID_ENCODINGS.has(encoding) || encoding === 'gzip-b64') {
      encoding = 'json';
    }
    try {
      dataStr = JSON.stringify(stripDangerousKeys(rawPayload));
    } catch (_) {
      return { ok: false, status: 400, error: 'Replay payload could not be serialized' };
    }
  } else {
    return { ok: false, status: 400, error: 'Replay payload must be a JSON object or encoded string' };
  }

  const rawBytes = utf8ByteLength(dataStr);
  if (rawBytes <= 0) {
    return { ok: false, status: 400, error: 'Replay payload cannot be empty' };
  }
  if (rawBytes > MAX_PAYLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Replay payload exceeds 4.5 MiB limit (${rawBytes} bytes)`
    };
  }

  const envelope = JSON.stringify({
    v: 1,
    encoding,
    data: dataStr
  });
  const envBytes = utf8ByteLength(envelope);
  if (envBytes > MAX_PAYLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Encoded replay stream exceeds 4.5 MiB limit (${envBytes} bytes)`
    };
  }

  return {
    ok: true,
    encoding,
    envelope,
    bytes: envBytes
  };
}

function unwrapStoredPayload(storedText) {
  if (!storedText || typeof storedText !== 'string') {
    return { encoding: 'json', payload: null };
  }
  try {
    const parsed = prototypeSafeJsonParse(storedText);
    if (parsed && typeof parsed === 'object' && typeof parsed.encoding === 'string' && typeof parsed.data === 'string') {
      if (parsed.encoding === 'gzip-b64') {
        return { encoding: 'gzip-b64', payload: parsed.data };
      }
      try {
        return { encoding: parsed.encoding, payload: prototypeSafeJsonParse(parsed.data) };
      } catch (_) {
        return { encoding: parsed.encoding, payload: parsed.data };
      }
    }
    return { encoding: 'json', payload: parsed };
  } catch (_) {
    return { encoding: 'gzip-b64', payload: storedText };
  }
}

async function readStorageResponseText(storageRes) {
  if (!storageRes) return null;
  if (typeof storageRes === 'string') return storageRes;
  if (typeof storageRes.text === 'function') {
    return storageRes.text();
  }
  if (storageRes instanceof Uint8Array) {
    return new TextDecoder('utf-8').decode(storageRes);
  }
  if (storageRes instanceof ArrayBuffer) {
    return new TextDecoder('utf-8').decode(new Uint8Array(storageRes));
  }
  return null;
}

function serializeReplayMeta(row, viewerUserId) {
  const isOwner = Boolean(viewerUserId && row.owner_id === viewerUserId);
  const out = {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_name || 'Anonymous',
    title: row.title,
    description: row.description || '',
    worldSeed: Number(row.world_seed) || 0,
    worldMode: row.world_mode || 'default',
    durationMs: Number(row.duration_ms) || 0,
    eventCount: Number(row.event_count) || 0,
    visibility: row.visibility || 'public',
    hasStorage: Boolean(row.storage_id),
    thumbData: row.thumb_data || '',
    views: Number(row.views) || 0,
    likes: Number(row.likes) || 0,
    createdAt: Number(row.created_at) || 0
  };
  if (isOwner) {
    out.shareToken = row.share_token || '';
  }
  return out;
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
    `CREATE TABLE IF NOT EXISTS ov_replays (
      id VARCHAR(64) NOT NULL,
      owner_id VARCHAR(64) NOT NULL,
      owner_name VARCHAR(48) NOT NULL DEFAULT 'Anonymous',
      title VARCHAR(80) NOT NULL,
      description VARCHAR(280) NOT NULL DEFAULT '',
      world_seed BIGINT NOT NULL DEFAULT 1,
      world_mode VARCHAR(24) NOT NULL DEFAULT 'default',
      duration_ms INT NOT NULL DEFAULT 0,
      event_count INT NOT NULL DEFAULT 0,
      visibility VARCHAR(16) NOT NULL DEFAULT 'public',
      share_token VARCHAR(64) NOT NULL DEFAULT '',
      storage_id VARCHAR(64) NOT NULL DEFAULT '',
      payload_blob MEDIUMTEXT,
      thumb_data TEXT,
      views INT NOT NULL DEFAULT 0,
      likes INT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_replays_vis_created (visibility, created_at),
      INDEX idx_ov_replays_vis_likes (visibility, likes),
      INDEX idx_ov_replays_vis_views (visibility, views),
      INDEX idx_ov_replays_owner_created (owner_id, created_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_replay_likes (
      replay_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (replay_id, user_id),
      INDEX idx_ov_replay_likes_user (user_id)
    )`
  ).run();

  initializedDbs.add(db);
}

async function resolveAuthenticatedUser(request, db, now) {
  const rawToken = extractSessionToken(request);
  if (!rawToken) return null;
  try {
    const tokenHash = await sha256Hex(rawToken);
    const sess = await db.prepare(
      'SELECT token_hash, user_id, expires_at FROM ov_sessions WHERE token_hash = ?'
    ).bind(tokenHash).first();
    if (!sess) return null;
    if (Number(sess.expires_at) <= now) {
      await db.prepare('DELETE FROM ov_sessions WHERE token_hash = ?').bind(tokenHash).run();
      return null;
    }
    const user = await db.prepare(
      'SELECT id, username FROM ov_users WHERE id = ?'
    ).bind(sess.user_id).first();
    return user || null;
  } catch (_) {
    return null;
  }
}

function canReadReplay(row, user, providedToken) {
  const vis = row.visibility || 'public';
  const isOwner = Boolean(user && row.owner_id === user.id);
  if (isOwner) return true;
  if (vis === 'public') return true;
  if (vis === 'unlisted') {
    if (!providedToken || !row.share_token) return false;
    return constantTimeEqual(providedToken, row.share_token);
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
    const user = await resolveAuthenticatedUser(request, db, now);
    const viewerId = user ? user.id : null;

    const idParam = cleanText(url.searchParams.get('id'), 64, '');
    if (idParam) {
      if (!REPLAY_ID_RE.test(idParam)) {
        return jsonResponse(request, { ok: false, error: 'Invalid replay id' }, 400);
      }

      const row = await db.prepare(
        `SELECT id, owner_id, owner_name, title, description, world_seed, world_mode,
                duration_ms, event_count, visibility, share_token, storage_id,
                payload_blob, thumb_data, views, likes, created_at
         FROM ov_replays
         WHERE id = ?`
      ).bind(idParam).first();

      if (!row) {
        return jsonResponse(request, { ok: false, error: 'Replay not found' }, 404);
      }

      const tokenParam = cleanText(url.searchParams.get('token'), 64, '');
      if (!canReadReplay(row, user, tokenParam)) {
        return jsonResponse(request, {
          ok: false,
          error: 'Access denied: replay is private or requires a valid share token'
        }, 403);
      }

      let likedByMe = false;
      if (user) {
        const likeRow = await db.prepare(
          'SELECT replay_id FROM ov_replay_likes WHERE replay_id = ? AND user_id = ?'
        ).bind(row.id, user.id).first();
        likedByMe = Boolean(likeRow);
      }

      let storedText = null;
      let storageBackend = 'mysql';
      const storage = getStorage(context);
      if (row.storage_id && storage) {
        try {
          const objRes = await storage.get(row.storage_id);
          storedText = await readStorageResponseText(objRes);
          if (storedText !== null) {
            storageBackend = 'storage';
          }
        } catch (stErr) {
          console.error('[api/replays GET storage]', stErr && stErr.message ? stErr.message : stErr);
        }
      }
      if (storedText === null && row.payload_blob) {
        storedText = row.payload_blob;
        storageBackend = 'mysql';
      }

      if (storedText === null) {
        return jsonResponse(request, { ok: false, error: 'Replay stream data is unavailable' }, 404);
      }

      const nextViews = (Number(row.views) || 0) + 1;
      await db.prepare(
        'UPDATE ov_replays SET views = ? WHERE id = ?'
      ).bind(nextViews, row.id).run();
      row.views = nextViews;

      const unwrapped = unwrapStoredPayload(storedText);
      const meta = serializeReplayMeta(row, viewerId);

      return jsonResponse(request, {
        ok: true,
        replay: {
          ...meta,
          likedByMe,
          payloadEncoding: unwrapped.encoding,
          payload: unwrapped.payload,
          storageBackend
        },
        serverTime: now
      }, 200);
    }

    // Browse public replays (excluding heavy payload_blob) + authenticated user's own replays
    const sortRaw = cleanText(url.searchParams.get('sort'), 16, 'newest').toLowerCase();
    const sort = sortRaw === 'popular' ? 'popular' : 'newest';
    const q = cleanText(url.searchParams.get('q'), 80, '').toLowerCase();
    const limitRaw = Number(url.searchParams.get('limit') || 20);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.floor(limitRaw))) : 20;
    const pageRaw = Number(url.searchParams.get('page') || 0);
    const offsetParam = url.searchParams.get('offset');
    let offset = 0;
    if (offsetParam !== null && offsetParam !== '') {
      const parsedOff = Number(offsetParam);
      if (Number.isFinite(parsedOff) && parsedOff >= 0) offset = Math.min(10000, Math.floor(parsedOff));
    } else if (Number.isFinite(pageRaw) && pageRaw >= 1) {
      offset = Math.min(10000, (Math.floor(pageRaw) - 1) * limit);
    }

    const orderBy = sort === 'popular'
      ? 'likes DESC, views DESC, created_at DESC'
      : 'created_at DESC';
    const omitThumbnails = url.searchParams.get('omitThumbnails') === '1'
      || url.searchParams.get('fields') === 'meta';
    const listCols = omitThumbnails
      ? `id, owner_id, owner_name, title, description, world_seed, world_mode,
         duration_ms, event_count, visibility, share_token, storage_id,
         views, likes, created_at`
      : `id, owner_id, owner_name, title, description, world_seed, world_mode,
         duration_ms, event_count, visibility, share_token, storage_id,
         thumb_data, views, likes, created_at`;
    const fetchLimit = q ? 500 : Math.min(500, offset + limit + 1);

    const pubRes = await db.prepare(
      `SELECT ${listCols}
       FROM ov_replays
       WHERE visibility = ?
       ORDER BY ${orderBy}
       LIMIT ${fetchLimit}`
    ).bind('public').all();

    const pubRows = Array.isArray(pubRes && pubRes.results) ? pubRes.results : (Array.isArray(pubRes) ? pubRes : []);
    let publicItems = pubRows.map((r) => serializeReplayMeta(r, viewerId));

    let total;
    if (q) {
      publicItems = publicItems.filter((it) => {
        const hay = `${it.title} ${it.description} ${it.ownerName} ${it.worldMode}`.toLowerCase();
        return hay.includes(q);
      });
      total = publicItems.length;
    } else {
      const cntRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_replays WHERE visibility = ?'
      ).bind('public').first();
      total = cntRow ? Number(cntRow.cnt || cntRow['COUNT(*)'] || publicItems.length) : publicItems.length;
    }

    const pagedItems = publicItems.slice(offset, offset + limit);

    let myReplays = [];
    let likedIds = [];
    if (user) {
      const myRes = await db.prepare(
        `SELECT ${listCols}
         FROM ov_replays
         WHERE owner_id = ?
         ORDER BY created_at DESC
         LIMIT 50`
      ).bind(user.id).all();
      const myRows = Array.isArray(myRes && myRes.results) ? myRes.results : (Array.isArray(myRes) ? myRes : []);
      myReplays = myRows.map((r) => serializeReplayMeta(r, viewerId));

      const likesRes = await db.prepare(
        'SELECT replay_id FROM ov_replay_likes WHERE user_id = ?'
      ).bind(user.id).all();
      const likeRows = Array.isArray(likesRes && likesRes.results) ? likesRes.results : (Array.isArray(likesRes) ? likesRes : []);
      likedIds = likeRows.map((r) => r.replay_id).filter(Boolean);
    }

    return jsonResponse(request, {
      ok: true,
      sort,
      query: q,
      replays: pagedItems,
      myReplays,
      likedIds,
      pagination: {
        limit,
        offset,
        total,
        hasMore: offset + pagedItems.length < total
      },
      maxReplays: MAX_REPLAYS_PER_ACCOUNT,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/replays GET]', err && err.message ? err.message : err);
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
    body = text && text.trim() ? prototypeSafeJsonParse(text) : null;
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(request, { ok: false, error: 'Request body must be a JSON object' }, 400);
  }

  const action = cleanText(body.action, 24, 'publish').toLowerCase();

  try {
    await ensureSchema(db);
    const user = await resolveAuthenticatedUser(request, db, now);
    if (!user) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    if (action === 'like') {
      const id = cleanText(body.id, 64, '');
      if (!id || !REPLAY_ID_RE.test(id)) {
        return jsonResponse(request, { ok: false, error: 'Valid replay id is required' }, 400);
      }

      const existing = await db.prepare(
        `SELECT id, owner_id, visibility, share_token, likes
         FROM ov_replays
         WHERE id = ?`
      ).bind(id).first();

      if (!existing) {
        return jsonResponse(request, { ok: false, error: 'Replay not found' }, 404);
      }

      const providedToken = cleanText(body.token || body.shareToken, 64, '');
      if (!canReadReplay(existing, user, providedToken)) {
        return jsonResponse(request, { ok: false, error: 'Cannot like a replay you cannot access' }, 403);
      }

      const prevLike = await db.prepare(
        'SELECT replay_id FROM ov_replay_likes WHERE replay_id = ? AND user_id = ?'
      ).bind(id, user.id).first();

      let liked;
      let nextLikes;
      if (prevLike) {
        await db.prepare(
          'DELETE FROM ov_replay_likes WHERE replay_id = ? AND user_id = ?'
        ).bind(id, user.id).run();
        nextLikes = Math.max(0, (Number(existing.likes) || 0) - 1);
        await db.prepare(
          'UPDATE ov_replays SET likes = ? WHERE id = ?'
        ).bind(nextLikes, id).run();
        liked = false;
      } else {
        let inserted = true;
        try {
          await db.prepare(
            'INSERT INTO ov_replay_likes (replay_id, user_id, created_at) VALUES (?, ?, ?)'
          ).bind(id, user.id, now).run();
        } catch (likeErr) {
          const msg = String(likeErr && likeErr.message ? likeErr.message : '');
          if (/duplicate|unique/i.test(msg)) {
            inserted = false;
          } else {
            throw likeErr;
          }
        }
        nextLikes = inserted ? (Number(existing.likes) || 0) + 1 : (Number(existing.likes) || 0);
        if (inserted) {
          await db.prepare(
            'UPDATE ov_replays SET likes = ? WHERE id = ?'
          ).bind(nextLikes, id).run();
        }
        liked = true;
      }

      return jsonResponse(request, {
        ok: true,
        action: 'like',
        id,
        liked,
        likes: nextLikes,
        serverTime: now
      }, 200);
    }

    if (action === 'publish') {
      const countRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_replays WHERE owner_id = ?'
      ).bind(user.id).first();
      const currentCount = Number(countRow && (countRow.cnt !== undefined ? countRow.cnt : countRow['COUNT(*)'])) || 0;
      if (currentCount >= MAX_REPLAYS_PER_ACCOUNT) {
        return jsonResponse(request, {
          ok: false,
          code: 'QUOTA_EXCEEDED',
          error: `Replay limit reached (${MAX_REPLAYS_PER_ACCOUNT} replays max per account)`,
          count: currentCount,
          maxReplays: MAX_REPLAYS_PER_ACCOUNT
        }, 403);
      }

      const rawTitle = String(body.title == null ? '' : body.title).replace(/[\r\n\t\x00-\x1f]+/g, ' ').trim();
      if (rawTitle.length < 2 || rawTitle.length > 80) {
        return jsonResponse(request, { ok: false, error: 'Title must be between 2 and 80 characters' }, 400);
      }
      const title = rawTitle;

      const rawDescription = String(body.description == null ? '' : body.description).replace(/[\r\n\t\x00-\x1f]+/g, ' ').trim();
      if (rawDescription.length > 280) {
        return jsonResponse(request, { ok: false, error: 'Description must be 280 characters or fewer' }, 400);
      }
      const description = rawDescription;

      const rawDuration = body.durationMs !== undefined ? body.durationMs : body.duration_ms;
      const durationMsNum = Number(rawDuration);
      if (!Number.isFinite(durationMsNum) || durationMsNum < 0 || durationMsNum > MAX_DURATION_MS) {
        return jsonResponse(request, { ok: false, error: 'duration_ms must be between 0 and 86400000' }, 400);
      }
      const durationMs = Math.floor(durationMsNum);

      const rawEventCount = body.eventCount !== undefined ? body.eventCount : body.event_count;
      const eventCountNum = rawEventCount !== undefined ? Number(rawEventCount) : 0;
      if (!Number.isFinite(eventCountNum) || eventCountNum < 0 || eventCountNum > MAX_EVENT_COUNT) {
        return jsonResponse(request, { ok: false, error: 'event_count is out of valid bounds' }, 400);
      }
      const eventCount = Math.floor(eventCountNum);

      const visibilityRaw = cleanText(body.visibility, 16, 'public').toLowerCase();
      if (!VALID_VISIBILITIES.has(visibilityRaw)) {
        return jsonResponse(request, { ok: false, error: 'visibility must be "public", "unlisted", or "private"' }, 400);
      }

      const thumbCheck = validateThumbData(
        body.thumbData !== undefined ? body.thumbData : body.thumb_data
      );
      if (!thumbCheck.ok) {
        return jsonResponse(request, { ok: false, error: thumbCheck.error }, thumbCheck.status);
      }

      const rawPayload = body.payload !== undefined ? body.payload : (body.stream !== undefined ? body.stream : body.payload_blob);
      const rawEncoding = body.payloadEncoding !== undefined ? body.payloadEncoding : (body.encoding || body.payload_encoding);
      const streamCheck = validateStreamPayload(rawPayload, rawEncoding);
      if (!streamCheck.ok) {
        return jsonResponse(request, { ok: false, error: streamCheck.error }, streamCheck.status);
      }

      const worldSeed = normalizeSeed(
        body.worldSeed !== undefined ? body.worldSeed : body.world_seed,
        1
      );
      const worldMode = normalizeModeSlug(
        body.worldMode !== undefined ? body.worldMode : body.world_mode,
        'default',
        24
      );

      const id = `rep_${randomHex(8)}`;
      const shareToken = randomHex(16);

      let storageId = '';
      let payloadBlob = '';
      let storageBackend = 'mysql';

      const storage = getStorage(context);
      if (storage) {
        try {
          const blob = new Blob([streamCheck.envelope], { type: 'application/json' });
          const uploaded = await storage.upload(blob, { public: false });
          if (uploaded && typeof uploaded.id === 'string' && uploaded.id.length > 0 && uploaded.id.length <= 64) {
            storageId = uploaded.id;
            payloadBlob = '';
            storageBackend = 'storage';
          } else {
            payloadBlob = streamCheck.envelope;
          }
        } catch (uploadErr) {
          console.error('[api/replays POST storage upload fallback]', uploadErr && uploadErr.message ? uploadErr.message : uploadErr);
          payloadBlob = streamCheck.envelope;
        }
      } else {
        payloadBlob = streamCheck.envelope;
      }

      try {
        await db.prepare(
          `INSERT INTO ov_replays (
            id, owner_id, owner_name, title, description, world_seed, world_mode,
            duration_ms, event_count, visibility, share_token, storage_id,
            payload_blob, thumb_data, views, likes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
        ).bind(
          id,
          user.id,
          user.username,
          title,
          description,
          worldSeed,
          worldMode,
          durationMs,
          eventCount,
          visibilityRaw,
          shareToken,
          storageId,
          payloadBlob,
          thumbCheck.value,
          now
        ).run();
      } catch (insertErr) {
        if (storageId && storage && typeof storage.delete === 'function') {
          try { await storage.delete(storageId); } catch (_) {}
        }
        throw insertErr;
      }

      const meta = serializeReplayMeta({
        id,
        owner_id: user.id,
        owner_name: user.username,
        title,
        description,
        world_seed: worldSeed,
        world_mode: worldMode,
        duration_ms: durationMs,
        event_count: eventCount,
        visibility: visibilityRaw,
        share_token: shareToken,
        storage_id: storageId,
        thumb_data: thumbCheck.value,
        views: 0,
        likes: 0,
        created_at: now
      }, user.id);

      return jsonResponse(request, {
        ok: true,
        action: 'publish',
        replay: {
          ...meta,
          payloadEncoding: streamCheck.encoding,
          storageBackend
        },
        serverTime: now
      }, 201);
    }

    return jsonResponse(request, { ok: false, error: 'Unsupported replay action' }, 400);
  } catch (err) {
    console.error('[api/replays POST]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function PUT(request) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  return jsonResponse(request, { ok: false, error: 'Use POST /api/replays to publish or like replays' }, 405, {
    Allow: 'GET, POST, DELETE, OPTIONS'
  });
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

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  try {
    await ensureSchema(db);
    const user = await resolveAuthenticatedUser(request, db, now);
    if (!user) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    let id = cleanText(url.searchParams.get('id'), 64, '');
    if (!id) {
      try {
        const text = await request.text();
        if (text && utf8ByteLength(text) <= 4096 && text.trim()) {
          const parsed = prototypeSafeJsonParse(text);
          if (parsed && typeof parsed.id === 'string') {
            id = cleanText(parsed.id, 64, '');
          }
        }
      } catch (_) {}
    }

    if (!id || !REPLAY_ID_RE.test(id)) {
      return jsonResponse(request, { ok: false, error: 'Valid replay id is required' }, 400);
    }

    const existing = await db.prepare(
      'SELECT id, owner_id, storage_id FROM ov_replays WHERE id = ?'
    ).bind(id).first();

    if (!existing) {
      return jsonResponse(request, { ok: false, error: 'Replay not found' }, 404);
    }
    if (existing.owner_id !== user.id) {
      return jsonResponse(request, { ok: false, error: 'You can only delete your own replays' }, 403);
    }

    await db.prepare('DELETE FROM ov_replay_likes WHERE replay_id = ?').bind(id).run();
    await db.prepare('DELETE FROM ov_replays WHERE id = ? AND owner_id = ?').bind(id, user.id).run();

    let storageDeleted = false;
    const storage = getStorage(context);
    if (existing.storage_id && storage && typeof storage.delete === 'function') {
      try {
        await storage.delete(existing.storage_id);
        storageDeleted = true;
      } catch (delErr) {
        console.error('[api/replays DELETE storage]', delErr && delErr.message ? delErr.message : delErr);
      }
    }

    return jsonResponse(request, {
      ok: true,
      deleted: true,
      id,
      storageDeleted,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/replays DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}
