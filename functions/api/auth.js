// Spacefast Function: /api/auth
// Real player accounts, PBKDF2-SHA256 authentication, and session management backed by env.DB (MySQL).

const SESSION_COOKIE_NAME = 'ov_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SESSION_TTL_SEC = 30 * 24 * 60 * 60;
const PBKDF2_ITERATIONS = 100000;
const DUMMY_SALT_HEX = '0123456789abcdef0123456789abcdef';
const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const MAX_JSON_FIELD_BYTES = 131072; // 128 KB per JSON blob
const MAX_BODY_BYTES = 262144; // 256 KB total request body cap
const MAX_STARTER_COINS = 2500;
const MAX_STARTER_XP = 5000;
const AUTH_RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILS_PER_WINDOW = 20;
const MAX_REGISTERS_PER_WINDOW = 10;
const MAX_RATE_BUCKETS = 2000;

const initializedDbs = new WeakSet();
const authRateBuckets = new Map();

export function resetAuthRateLimits() {
  authRateBuckets.clear();
}

function getClientIpKey(request) {
  if (!request || !request.headers) return 'local';
  const cfIp = request.headers.get('CF-Connecting-IP') || request.headers.get('cf-connecting-ip');
  if (cfIp) return String(cfIp).trim().slice(0, 64);
  const xff = request.headers.get('X-Forwarded-For') || request.headers.get('x-forwarded-for');
  if (xff) return String(xff).split(',')[0].trim().slice(0, 64);
  return 'local';
}

function checkAuthRateLimit(bucketKey, maxHits, now) {
  if (authRateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [k, stamps] of authRateBuckets.entries()) {
      const fresh = stamps.filter((t) => now - t < AUTH_RATE_WINDOW_MS);
      if (fresh.length === 0) authRateBuckets.delete(k);
      else authRateBuckets.set(k, fresh);
    }
    if (authRateBuckets.size > MAX_RATE_BUCKETS) {
      const firstKey = authRateBuckets.keys().next().value;
      if (firstKey !== undefined) authRateBuckets.delete(firstKey);
    }
  }
  const existing = (authRateBuckets.get(bucketKey) || []).filter((t) => now - t < AUTH_RATE_WINDOW_MS);
  if (existing.length >= maxHits) {
    authRateBuckets.set(bucketKey, existing);
    return false;
  }
  existing.push(now);
  authRateBuckets.set(bucketKey, existing);
  return true;
}

function isAllowedOrigin(origin, request) {
  if (!origin || typeof origin !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch (_) {
    return false;
  }
  if (parsed.origin === 'https://openvoxel.space.fast') return true;
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
  ) {
    return true;
  }
  try {
    if (request && request.url && parsed.origin === new URL(request.url).origin) {
      return true;
    }
  } catch (_) {}
  return false;
}

function validateCsrfOrigin(request) {
  if (!request || !request.headers) return true;
  const origin = request.headers.get('Origin') || request.headers.get('origin');
  if (origin) {
    return isAllowedOrigin(origin, request);
  }
  const fetchSite = String(request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }
  return true;
}

function buildCorsHeaders(request) {
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), payment=(), microphone=(self)'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

function jsonResponse(request, payload, status = 200, extraHeaders = null) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...buildCorsHeaders(request),
    ...(extraHeaders || {})
  };
  return new Response(JSON.stringify(payload), { status, headers });
}

function getDb(context) {
  return context && context.env && context.env.DB ? context.env.DB : null;
}

function isHttpsRequest(request) {
  try {
    if (request && request.headers) {
      const xfp = request.headers.get('X-Forwarded-Proto') || request.headers.get('x-forwarded-proto');
      if (xfp && String(xfp).split(',')[0].trim().toLowerCase() === 'https') {
        return true;
      }
    }
    return new URL(request.url).protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function makeSessionCookie(request, token, maxAgeSec) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttpsRequest(request)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function utf8ByteLength(str) {
  return new TextEncoder().encode(String(str)).length;
}

function parseJsonSafe(raw) {
  return JSON.parse(raw, (key, value) => (FORBIDDEN_JSON_KEYS.has(key) ? undefined : value));
}

function stripForbiddenKeys(val, depth = 0) {
  if (depth > 20 || val == null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => stripForbiddenKeys(item, depth + 1));
  const out = {};
  const keys = Object.keys(val);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (FORBIDDEN_JSON_KEYS.has(k)) continue;
    out[k] = stripForbiddenKeys(val[k], depth + 1);
  }
  return out;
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

function hexToBytes(hex) {
  const clean = String(hex || '').trim();
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) & 0xff;
  }
  return out;
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function constantTimeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function hashPasswordPBKDF2(password, saltHex) {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

function generateFriendCode() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += FRIEND_CODE_ALPHABET[bytes[i] % FRIEND_CODE_ALPHABET.length];
  }
  return `OV-${suffix}`;
}

function generateUserId() {
  return `usr_${randomHex(12)}`;
}

function clampInt(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function cleanText(val, maxLen, fallback = '') {
  const s = String(val == null ? '' : val)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function normalizeJsonBlob(val, fallbackObj) {
  if (val == null || val === '') {
    return JSON.stringify(fallbackObj);
  }
  let parsed = val;
  if (typeof val === 'string') {
    try {
      parsed = parseJsonSafe(val);
    } catch (_) {
      return JSON.stringify(fallbackObj);
    }
  } else if (typeof val === 'object') {
    parsed = stripForbiddenKeys(val);
  }
  if (!parsed || typeof parsed !== 'object') {
    return JSON.stringify(fallbackObj);
  }
  const serialized = JSON.stringify(parsed);
  if (utf8ByteLength(serialized) > MAX_JSON_FIELD_BYTES) {
    return JSON.stringify(fallbackObj);
  }
  return serialized;
}

const SAFE_RASTER_DATA_URI_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;

function normalizeAvatarSkin(val) {
  if (val == null || val === '') return 'steve';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return 'steve';
    if (/^(?:javascript|vbscript):/i.test(trimmed)) return 'steve';
    if (/^data:/i.test(trimmed) && !SAFE_RASTER_DATA_URI_RE.test(trimmed)) return 'steve';
    return utf8ByteLength(trimmed) <= MAX_JSON_FIELD_BYTES ? trimmed : 'steve';
  }
  if (typeof val === 'object') {
    const cleaned = stripForbiddenKeys(val);
    const serialized = JSON.stringify(cleaned);
    if (/(?:javascript|vbscript):|data:\s*(?:text\/html|image\/svg\+xml|application\/|text\/javascript)/i.test(serialized)) {
      return 'steve';
    }
    return utf8ByteLength(serialized) <= MAX_JSON_FIELD_BYTES ? serialized : 'steve';
  }
  return 'steve';
}

function safeJsonParse(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return parseJsonSafe(raw);
  } catch (_) {
    return fallback;
  }
}

function computeLevel(xp) {
  const safeXp = Math.max(0, Number(xp) || 0);
  return Math.max(1, Math.floor(Math.sqrt(safeXp / 50)) + 1);
}

function sanitizeUser(row) {
  if (!row) return null;
  const xp = Number(row.xp) || 0;
  const coins = Number(row.coins) || 0;
  const avatarRaw = row.avatar_skin || 'steve';
  let avatarSkin = avatarRaw;
  if (typeof avatarRaw === 'string' && (avatarRaw.startsWith('{') || avatarRaw.startsWith('['))) {
    avatarSkin = safeJsonParse(avatarRaw, avatarRaw);
  }
  return {
    id: row.id,
    username: row.username,
    friendCode: row.friend_code,
    bio: row.bio || '',
    avatarSkin,
    cosmetics: safeJsonParse(row.cosmetics_json, {}),
    shop: safeJsonParse(row.shop_json, { owned: [] }),
    stats: safeJsonParse(row.stats_json, {}),
    coins,
    xp,
    level: computeLevel(xp),
    createdAt: Number(row.created_at) || 0,
    lastSeenAt: Number(row.last_seen_at) || 0,
    currentRoom: row.current_room || ''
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
      INDEX idx_ov_users_last_seen (last_seen_at),
      INDEX idx_ov_users_created (created_at)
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

  initializedDbs.add(db);
}

async function createSession(db, userId, now) {
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = now + SESSION_TTL_MS;

  await db.prepare('DELETE FROM ov_sessions WHERE expires_at < ?').bind(now).run();
  await db.prepare(
    `INSERT INTO ov_sessions (token_hash, user_id, expires_at, created_at)
     VALUES (?, ?, ?, ?)`
  ).bind(tokenHash, userId, expiresAt, now).run();

  return { rawToken, tokenHash, expiresAt };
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

  const user = await db.prepare(
    `SELECT id, username, username_lower, friend_code, bio, avatar_skin, cosmetics_json,
            shop_json, stats_json, coins, xp, created_at, last_seen_at, current_room
     FROM ov_users
     WHERE id = ?`
  ).bind(sess.user_id).first();

  if (!user) return null;
  return { user, tokenHash };
}

async function allocateUniqueFriendCode(db) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = generateFriendCode();
    const existing = await db.prepare(
      'SELECT id FROM ov_users WHERE friend_code = ?'
    ).bind(candidate).first();
    if (!existing) return candidate;
  }
  return `OV-${randomHex(3).toUpperCase().slice(0, 6)}`;
}

async function readJsonBody(request) {
  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    const err = new Error('Request payload too large');
    err.status = 413;
    throw err;
  }
  const text = await request.text();
  if (text && utf8ByteLength(text) > MAX_BODY_BYTES) {
    const err = new Error('Request payload too large');
    err.status = 413;
    throw err;
  }
  if (!text || !text.trim()) return {};
  const parsed = parseJsonSafe(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Request body must be a JSON object');
  }
  return parsed;
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: true,
      dbAvailable: false,
      authenticated: false,
      user: null,
      serverTime: now
    }, 200);
  }

  try {
    await ensureSchema(db);
    const auth = await resolveAuthenticatedUser(request, db, now);
    if (!auth) {
      return jsonResponse(request, {
        ok: true,
        dbAvailable: true,
        authenticated: false,
        user: null,
        serverTime: now
      }, 200);
    }

    await db.prepare('UPDATE ov_users SET last_seen_at = ? WHERE id = ?')
      .bind(now, auth.user.id)
      .run();
    auth.user.last_seen_at = now;

    return jsonResponse(request, {
      ok: true,
      dbAvailable: true,
      authenticated: true,
      user: sanitizeUser(auth.user),
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/auth GET]', err && err.message ? err.message : err);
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
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  let body;
  try {
    body = await readJsonBody(request);
  } catch (err) {
    if (err && err.status === 413) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  const action = cleanText(body.action, 24).toLowerCase();
  const now = Date.now();
  const clientIp = getClientIpKey(request);

  try {
    await ensureSchema(db);

    if (action === 'register' || action === 'guest_upgrade') {
      if (!checkAuthRateLimit(`reg:${clientIp}`, MAX_REGISTERS_PER_WINDOW, now)) {
        return jsonResponse(request, {
          ok: false,
          error: 'Too many account registration attempts. Please try again later.'
        }, 429);
      }
      const username = cleanText(body.username, 32);
      const password = typeof body.password === 'string' ? body.password : '';

      if (!USERNAME_RE.test(username)) {
        return jsonResponse(request, {
          ok: false,
          error: 'Username must be 3-20 characters using letters, numbers, or underscores'
        }, 400);
      }
      if (password.length < 6 || password.length > 128) {
        return jsonResponse(request, {
          ok: false,
          error: 'Password must be between 6 and 128 characters'
        }, 400);
      }

      const usernameLower = username.toLowerCase();
      const existing = await db.prepare(
        'SELECT id FROM ov_users WHERE username_lower = ?'
      ).bind(usernameLower).first();

      if (existing) {
        return jsonResponse(request, {
          ok: false,
          error: 'Username is already taken'
        }, 409);
      }

      const guest = (body.guestData && typeof body.guestData === 'object')
        ? body.guestData
        : ((body.migrate && typeof body.migrate === 'object') ? body.migrate : body);

      const saltHex = randomHex(16);
      const passwordHash = await hashPasswordPBKDF2(password, saltHex);
      const userId = generateUserId();
      const friendCode = await allocateUniqueFriendCode(db);

      const bio = cleanText(guest.bio !== undefined ? guest.bio : body.bio, 280, '');
      const avatarSkin = normalizeAvatarSkin(
        guest.avatar_skin !== undefined ? guest.avatar_skin : (guest.avatarSkin !== undefined ? guest.avatarSkin : body.avatarSkin)
      );
      const cosmeticsJson = normalizeJsonBlob(
        guest.cosmetics_json !== undefined ? guest.cosmetics_json : (guest.cosmetics !== undefined ? guest.cosmetics : body.cosmetics),
        {}
      );
      const shopJson = normalizeJsonBlob(
        guest.shop_json !== undefined ? guest.shop_json : (guest.shop !== undefined ? guest.shop : body.shop),
        { owned: [] }
      );
      const statsJson = normalizeJsonBlob(
        guest.stats_json !== undefined ? guest.stats_json : (guest.stats !== undefined ? guest.stats : body.stats),
        {}
      );
      const coins = clampInt(guest.coins !== undefined ? guest.coins : body.coins, 0, MAX_STARTER_COINS, 0);
      const xp = clampInt(guest.xp !== undefined ? guest.xp : body.xp, 0, MAX_STARTER_XP, 0);
      const currentRoom = cleanText(
        guest.current_room !== undefined ? guest.current_room : (guest.currentRoom !== undefined ? guest.currentRoom : body.currentRoom),
        16,
        ''
      ).toUpperCase().replace(/[^A-Z0-9_-]/g, '');

      try {
        await db.prepare(
          `INSERT INTO ov_users (
            id, username, username_lower, password_hash, password_salt, friend_code,
            bio, avatar_skin, cosmetics_json, shop_json, stats_json, coins, xp,
            created_at, last_seen_at, current_room
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          userId,
          username,
          usernameLower,
          passwordHash,
          saltHex,
          friendCode,
          bio,
          avatarSkin,
          cosmeticsJson,
          shopJson,
          statsJson,
          coins,
          xp,
          now,
          now,
          currentRoom
        ).run();
      } catch (insertErr) {
        const msg = String(insertErr && insertErr.message ? insertErr.message : '');
        if (/duplicate|unique/i.test(msg)) {
          return jsonResponse(request, { ok: false, error: 'That username is already taken.' }, 409);
        }
        throw insertErr;
      }

      const session = await createSession(db, userId, now);
      const createdRow = {
        id: userId,
        username,
        friend_code: friendCode,
        bio,
        avatar_skin: avatarSkin,
        cosmetics_json: cosmeticsJson,
        shop_json: shopJson,
        stats_json: statsJson,
        coins,
        xp,
        created_at: now,
        last_seen_at: now,
        current_room: currentRoom
      };

      return jsonResponse(request, {
        ok: true,
        action,
        authenticated: true,
        migratedGuest: action === 'guest_upgrade' || Boolean(body.guestData || body.migrate),
        token: session.rawToken,
        expiresAt: session.expiresAt,
        user: sanitizeUser(createdRow),
        serverTime: now
      }, 201, {
        'Set-Cookie': makeSessionCookie(request, session.rawToken, SESSION_TTL_SEC)
      });
    }

    if (action === 'login') {
      const username = cleanText(body.username, 32);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!username || !password) {
        return jsonResponse(request, {
          ok: false,
          error: 'Username and password are required'
        }, 400);
      }
      if (password.length > 128) {
        return jsonResponse(request, {
          ok: false,
          error: 'Invalid username or password'
        }, 401);
      }

      const rateKey = `login:${clientIp}:${username.toLowerCase()}`;
      const ipRateKey = `login_ip:${clientIp}`;
      const existingFails = (authRateBuckets.get(rateKey) || []).filter((t) => now - t < AUTH_RATE_WINDOW_MS);
      const existingIpFails = (authRateBuckets.get(ipRateKey) || []).filter((t) => now - t < AUTH_RATE_WINDOW_MS);
      if (existingFails.length >= MAX_LOGIN_FAILS_PER_WINDOW || existingIpFails.length >= MAX_LOGIN_FAILS_PER_WINDOW * 3) {
        return jsonResponse(request, {
          ok: false,
          error: 'Too many failed login attempts. Please wait and try again.'
        }, 429);
      }

      const row = await db.prepare(
        `SELECT id, username, username_lower, password_hash, password_salt, friend_code,
                bio, avatar_skin, cosmetics_json, shop_json, stats_json, coins, xp,
                created_at, last_seen_at, current_room
         FROM ov_users
         WHERE username_lower = ?`
      ).bind(username.toLowerCase()).first();

      if (!row || !row.password_salt || !row.password_hash || !/^[0-9a-fA-F]+$/.test(String(row.password_salt))) {
        await hashPasswordPBKDF2(password, DUMMY_SALT_HEX);
        checkAuthRateLimit(rateKey, MAX_LOGIN_FAILS_PER_WINDOW + 1, now);
        checkAuthRateLimit(ipRateKey, MAX_LOGIN_FAILS_PER_WINDOW * 3 + 1, now);
        return jsonResponse(request, {
          ok: false,
          error: 'Invalid username or password'
        }, 401);
      }

      const derivedHash = await hashPasswordPBKDF2(password, row.password_salt);
      if (!constantTimeEqualHex(derivedHash, row.password_hash)) {
        checkAuthRateLimit(rateKey, MAX_LOGIN_FAILS_PER_WINDOW + 1, now);
        checkAuthRateLimit(ipRateKey, MAX_LOGIN_FAILS_PER_WINDOW * 3 + 1, now);
        return jsonResponse(request, {
          ok: false,
          error: 'Invalid username or password'
        }, 401);
      }
      authRateBuckets.delete(rateKey);

      await db.prepare('UPDATE ov_users SET last_seen_at = ? WHERE id = ?')
        .bind(now, row.id)
        .run();
      row.last_seen_at = now;

      const session = await createSession(db, row.id, now);
      return jsonResponse(request, {
        ok: true,
        action: 'login',
        authenticated: true,
        token: session.rawToken,
        expiresAt: session.expiresAt,
        user: sanitizeUser(row),
        serverTime: now
      }, 200, {
        'Set-Cookie': makeSessionCookie(request, session.rawToken, SESSION_TTL_SEC)
      });
    }

    if (action === 'logout') {
      const rawToken = extractSessionToken(request);
      if (rawToken) {
        const tokenHash = await sha256Hex(rawToken);
        await db.prepare('DELETE FROM ov_sessions WHERE token_hash = ?').bind(tokenHash).run();
      }
      return jsonResponse(request, {
        ok: true,
        action: 'logout',
        authenticated: false,
        user: null,
        serverTime: now
      }, 200, {
        'Set-Cookie': makeSessionCookie(request, '', 0)
      });
    }

    return jsonResponse(request, {
      ok: false,
      error: `Unsupported auth action: ${action || '(missing)'}`
    }, 400);
  } catch (err) {
    console.error('[api/auth POST]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function PUT(request) {
  return jsonResponse(request, {
    ok: false,
    error: 'Use POST /api/auth for account actions or POST /api/profile for profile updates'
  }, 405, { Allow: 'GET, POST, DELETE, OPTIONS' });
}

export async function DELETE(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  const db = getDb(context);
  const now = Date.now();
  if (db) {
    try {
      await ensureSchema(db);
      const rawToken = extractSessionToken(request);
      if (rawToken) {
        const tokenHash = await sha256Hex(rawToken);
        await db.prepare('DELETE FROM ov_sessions WHERE token_hash = ?').bind(tokenHash).run();
      }
    } catch (_) {
      // Clear cookie even if session cleanup fails
    }
  }
  return jsonResponse(request, {
    ok: true,
    action: 'logout',
    authenticated: false,
    user: null,
    serverTime: now
  }, 200, {
    'Set-Cookie': makeSessionCookie(request, '', 0)
  });
}
