// Spacefast Function: /api/profile
// Authenticated player profile sync, presence heartbeat, friend code lookup, and friends list backed by env.DB (MySQL).

const SESSION_COOKIE_NAME = 'ov_session';
const ONLINE_WINDOW_MS = 90 * 1000; // 90 seconds
const MAX_JSON_FIELD_BYTES = 131072; // 128 KB
const MAX_BODY_BYTES = 262144; // 256 KB
const CODE_LOOKUP_WINDOW_MS = 60 * 1000;
const CODE_LOOKUP_MAX = 30;
const MAX_LOOKUP_BUCKETS = 2000;

const STAT_CAPS = {
  blocksMined: 5000000,
  mobsSlain: 1000000,
  bossesDefeated: 10000,
  minigameWins: 100000,
  advancements: 200
};

const MAX_STAT_DELTA_PER_SYNC = {
  blocksMined: 50000,
  mobsSlain: 10000,
  bossesDefeated: 100,
  minigameWins: 250,
  advancements: 100
};

const MAX_COINS_INCREASE_PER_SYNC = 5000;
const MAX_XP_INCREASE_PER_SYNC = 5000;
const MAX_COINS_TOTAL = 10000000;
const MAX_XP_TOTAL = 10000000;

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
const codeLookupBuckets = new Map();

export function resetProfileRateLimits() {
  codeLookupBuckets.clear();
}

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

function getClientIpKey(request) {
  if (!request || !request.headers) return 'local';
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim().slice(0, 64);
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim().slice(0, 64);
  return 'local';
}

function checkCodeLookupLimit(ipKey, now) {
  if (codeLookupBuckets.size > MAX_LOOKUP_BUCKETS) {
    const cutoffAll = now - CODE_LOOKUP_WINDOW_MS;
    for (const [k, arr] of codeLookupBuckets.entries()) {
      if (!arr.length || arr[arr.length - 1] < cutoffAll) {
        codeLookupBuckets.delete(k);
      }
    }
    if (codeLookupBuckets.size > MAX_LOOKUP_BUCKETS) {
      const firstKey = codeLookupBuckets.keys().next().value;
      if (firstKey !== undefined) codeLookupBuckets.delete(firstKey);
    }
  }
  let arr = codeLookupBuckets.get(ipKey);
  if (!arr) {
    arr = [];
    codeLookupBuckets.set(ipKey, arr);
  }
  const cutoff = now - CODE_LOOKUP_WINDOW_MS;
  while (arr.length > 0 && arr[0] < cutoff) arr.shift();
  if (arr.length >= CODE_LOOKUP_MAX) {
    return false;
  }
  arr.push(now);
  return true;
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_PROFILE_ACTIONS = new Set([
  '',
  'sync',
  'update',
  'heartbeat',
  'add_friend',
  'request_friend',
  'accept_friend',
  'decline_friend',
  'remove_friend'
]);
const SAFE_RASTER_DATA_URI_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;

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

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function cleanText(val, maxLen, fallback = '') {
  const s = String(val == null ? '' : val)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function clampInt(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function boundStatIncrease(existingVal, incomingVal, cap, maxDelta) {
  const prev = Math.max(0, Math.floor(Number(existingVal) || 0));
  const target = clampInt(incomingVal, 0, cap, prev);
  if (target <= prev) return prev;
  return Math.min(cap, prev + Math.min(maxDelta, target - prev));
}

function boundCoinsUpdate(existingCoins, incomingCoins) {
  const prev = Math.max(0, Math.floor(Number(existingCoins) || 0));
  const target = clampInt(incomingCoins, 0, MAX_COINS_TOTAL, prev);
  if (target <= prev) return target; // Spending coins downward is permitted
  return Math.min(MAX_COINS_TOTAL, prev + Math.min(MAX_COINS_INCREASE_PER_SYNC, target - prev));
}

function boundXpUpdate(existingXp, incomingXp) {
  const prev = Math.max(0, Math.floor(Number(existingXp) || 0));
  const target = clampInt(incomingXp, 0, MAX_XP_TOTAL, prev);
  if (target <= prev) return prev;
  return Math.min(MAX_XP_TOTAL, prev + Math.min(MAX_XP_INCREASE_PER_SYNC, target - prev));
}

function mergeBoundedStatsJson(existingJsonStr, incomingRaw) {
  const prev = safeJsonParse(existingJsonStr, {});
  const prevObj = (prev && typeof prev === 'object' && !Array.isArray(prev)) ? prev : {};
  let incoming = incomingRaw;
  if (typeof incoming === 'string') {
    incoming = safeJsonParse(incoming, null);
  }
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return existingJsonStr || '{}';
  }

  const next = Object.create(null);
  // Copy existing keys safely
  for (const k of Object.keys(prevObj)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    next[k] = prevObj[k];
  }
  // Apply incoming keys with anti-cheat delta bounds on leaderboard stats
  const STAT_ALIAS_MAP = {
    mobsKilled: 'mobsSlain',
    bossesKilled: 'bossesDefeated'
  };
  for (const rawKey of Object.keys(incoming)) {
    if (rawKey === '__proto__' || rawKey === 'constructor' || rawKey === 'prototype') continue;
    const k = STAT_ALIAS_MAP[rawKey] || rawKey;
    if (Object.prototype.hasOwnProperty.call(STAT_CAPS, k)) {
      const currentBase = Math.max(Number(prevObj[k]) || 0, Number(next[k]) || 0);
      next[k] = boundStatIncrease(currentBase, incoming[rawKey], STAT_CAPS[k], MAX_STAT_DELTA_PER_SYNC[k]);
    } else if (typeof incoming[rawKey] === 'number' && Number.isFinite(incoming[rawKey])) {
      next[k] = Math.max(0, Math.min(100000000, Math.floor(incoming[rawKey])));
    } else if (typeof incoming[rawKey] === 'string') {
      next[k] = incoming[rawKey].slice(0, 64);
    } else if (typeof incoming[rawKey] === 'boolean') {
      next[k] = incoming[rawKey];
    }
  }
  const serialized = JSON.stringify(next);
  return serialized.length <= MAX_JSON_FIELD_BYTES ? serialized : (existingJsonStr || '{}');
}

function extractShopCounterFloor(shopRaw) {
  const shop = safeJsonParse(shopRaw, null);
  const events = (shop && typeof shop === 'object' && shop.counters && typeof shop.counters === 'object' && shop.counters.events && typeof shop.counters.events === 'object')
    ? shop.counters.events
    : {};
  return {
    blocksMined: clampInt(events.block_mine, 0, STAT_CAPS.blocksMined, 0),
    mobsSlain: clampInt(events.mob_kill, 0, STAT_CAPS.mobsSlain, 0),
    bossesDefeated: clampInt(events.boss_kill, 0, STAT_CAPS.bossesDefeated, 0),
    advancements: clampInt(events.advancement, 0, STAT_CAPS.advancements, 0)
  };
}

function normalizeFriendCode(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let cleaned = raw.trim().toUpperCase().replace(/[\s_]+/g, '-').replace(/[^A-Z0-9-]/g, '');
  cleaned = cleaned.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('OV-')) return cleaned.slice(0, 16);
  if (/^OV[A-Z0-9]{4,8}$/.test(cleaned)) return `OV-${cleaned.slice(2)}`.slice(0, 16);
  if (/^[A-Z0-9]{4,8}$/.test(cleaned)) return `OV-${cleaned}`;
  return cleaned.slice(0, 16);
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

function normalizeJsonBlob(val, fallbackStr) {
  if (val == null) return fallbackStr;
  let parsed = val;
  if (typeof val === 'string') {
    try {
      parsed = parseJsonSafe(val);
    } catch (_) {
      return fallbackStr;
    }
  } else if (typeof val === 'object') {
    parsed = stripForbiddenKeys(val);
  }
  if (!parsed || typeof parsed !== 'object') return fallbackStr;
  const out = JSON.stringify(parsed);
  return utf8ByteLength(out) <= MAX_JSON_FIELD_BYTES ? out : fallbackStr;
}

function normalizeAvatarSkin(val, fallbackStr) {
  if (val == null) return fallbackStr;
  if (typeof val === 'string') {
    const t = val.trim();
    if (!t) return fallbackStr;
    if (/^data:/i.test(t) && !SAFE_RASTER_DATA_URI_RE.test(t)) {
      return fallbackStr;
    }
    if (/^(?:javascript|vbscript):/i.test(t)) return fallbackStr;
    return utf8ByteLength(t) <= MAX_JSON_FIELD_BYTES ? t : fallbackStr;
  }
  if (typeof val === 'object') {
    const cleaned = stripForbiddenKeys(val);
    const out = JSON.stringify(cleaned);
    if (/(?:javascript|vbscript):|data:\s*(?:text\/html|image\/svg\+xml|application\/|text\/javascript)/i.test(out)) {
      return fallbackStr;
    }
    return utf8ByteLength(out) <= MAX_JSON_FIELD_BYTES ? out : fallbackStr;
  }
  return fallbackStr;
}

function computeLevel(xp) {
  const safeXp = Math.max(0, Number(xp) || 0);
  return Math.max(1, Math.floor(Math.sqrt(safeXp / 50)) + 1);
}

function computeBadge(level, bossesDefeated = 0, minigameWins = 0) {
  if (level >= 50 || bossesDefeated >= 10) return 'Mythic';
  if (level >= 35 || bossesDefeated >= 5) return 'Legend';
  if (level >= 22 || minigameWins >= 25) return 'Master';
  if (level >= 14 || minigameWins >= 10) return 'Champion';
  if (level >= 8) return 'Explorer';
  if (level >= 3) return 'Builder';
  return 'Novice';
}

function parseAvatarValue(raw) {
  const str = raw || 'steve';
  if (typeof str === 'string' && (str.startsWith('{') || str.startsWith('['))) {
    return safeJsonParse(str, str);
  }
  return str;
}

function sanitizeSelfUser(row) {
  const xp = Number(row.xp) || 0;
  return {
    id: row.id,
    username: row.username,
    friendCode: row.friend_code,
    bio: row.bio || '',
    avatarSkin: parseAvatarValue(row.avatar_skin),
    cosmetics: safeJsonParse(row.cosmetics_json, {}),
    shop: safeJsonParse(row.shop_json, { owned: [] }),
    stats: safeJsonParse(row.stats_json, {}),
    coins: Number(row.coins) || 0,
    xp,
    level: computeLevel(xp),
    createdAt: Number(row.created_at) || 0,
    lastSeenAt: Number(row.last_seen_at) || 0,
    currentRoom: row.current_room || ''
  };
}

function sanitizePublicPlayer(row, now, status = null, includePresenceDetails = true) {
  const xp = Number(row.xp) || 0;
  const lastSeenAt = Number(row.last_seen_at) || 0;
  const online = (now - lastSeenAt) < ONLINE_WINDOW_MS;
  const out = {
    username: row.username,
    friendCode: row.friend_code,
    bio: row.bio || '',
    avatarSkin: parseAvatarValue(row.avatar_skin),
    cosmetics: safeJsonParse(row.cosmetics_json, {}),
    stats: safeJsonParse(row.stats_json, {}),
    xp,
    level: computeLevel(xp),
    online
  };
  if (includePresenceDetails) {
    out.id = row.id;
    out.currentRoom = online ? (row.current_room || '') : '';
    out.lastSeenAt = lastSeenAt;
  }
  if (status) out.status = status;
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
    `CREATE TABLE IF NOT EXISTS ov_leaderboard (
      player_key VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL DEFAULT '',
      username VARCHAR(32) NOT NULL,
      xp INT NOT NULL DEFAULT 0,
      level INT NOT NULL DEFAULT 1,
      badge VARCHAR(32) NOT NULL DEFAULT 'Novice',
      blocks_mined INT NOT NULL DEFAULT 0,
      mobs_slain INT NOT NULL DEFAULT 0,
      bosses_defeated INT NOT NULL DEFAULT 0,
      coins INT NOT NULL DEFAULT 0,
      minigame_wins INT NOT NULL DEFAULT 0,
      advancements INT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (player_key),
      INDEX idx_ov_lb_xp (xp),
      INDEX idx_ov_lb_username (username),
      INDEX idx_ov_lb_user (user_id),
      INDEX idx_ov_lb_blocks (blocks_mined),
      INDEX idx_ov_lb_mobs (mobs_slain),
      INDEX idx_ov_lb_bosses (bosses_defeated),
      INDEX idx_ov_lb_coins (coins),
      INDEX idx_ov_lb_minigames (minigame_wins),
      INDEX idx_ov_lb_advancements (advancements)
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
    `SELECT id, username, username_lower, friend_code, bio, avatar_skin, cosmetics_json,
            shop_json, stats_json, coins, xp, created_at, last_seen_at, current_room
     FROM ov_users
     WHERE id = ?`
  ).bind(sess.user_id).first();
}

async function loadFriendsData(db, userId, now) {
  const res = await db.prepare(
    `SELECT f.friend_id, f.status, f.created_at,
            u.id, u.username, u.friend_code, u.bio, u.avatar_skin,
            u.cosmetics_json, u.stats_json, u.xp, u.last_seen_at, u.current_room
     FROM ov_friends f
     INNER JOIN ov_users u ON u.id = f.friend_id
     WHERE f.user_id = ?
     ORDER BY u.last_seen_at DESC`
  ).bind(userId).all();

  const rows = Array.isArray(res && res.results) ? res.results : (Array.isArray(res) ? res : []);
  const friends = [];
  const pendingRequests = [];
  const outgoingRequests = [];
  for (const r of rows) {
    const st = r.status || 'accepted';
    if (st === 'pending_in') {
      pendingRequests.push(sanitizePublicPlayer(r, now, 'pending_in', true));
    } else if (st === 'pending_out') {
      outgoingRequests.push(sanitizePublicPlayer(r, now, 'pending_out', false));
    } else {
      friends.push(sanitizePublicPlayer(r, now, 'accepted', true));
    }
  }
  return { friends, pendingRequests, outgoingRequests };
}

async function loadFriendsList(db, userId, now) {
  const data = await loadFriendsData(db, userId, now);
  return data.friends;
}

async function syncUserLeaderboardRow(db, userRow, now) {
  const playerKey = `u:${userRow.id}`;
  const stats = safeJsonParse(userRow.stats_json, {});
  const shopFloor = extractShopCounterFloor(userRow.shop_json);

  let existing = null;
  try {
    existing = await db.prepare(
      `SELECT xp, level, badge, blocks_mined, mobs_slain, bosses_defeated,
              coins, minigame_wins, advancements
       FROM ov_leaderboard
       WHERE player_key = ?`
    ).bind(playerKey).first();
  } catch (_) {
    existing = null;
  }

  const statBlocks = clampInt(stats.blocksMined, 0, STAT_CAPS.blocksMined, 0);
  const statMobs = Math.max(
    clampInt(stats.mobsSlain, 0, STAT_CAPS.mobsSlain, 0),
    clampInt(stats.mobsKilled, 0, STAT_CAPS.mobsSlain, 0)
  );
  const statBosses = Math.max(
    clampInt(stats.bossesDefeated, 0, STAT_CAPS.bossesDefeated, 0),
    clampInt(stats.bossesKilled, 0, STAT_CAPS.bossesDefeated, 0)
  );
  const statWins = clampInt(stats.minigameWins, 0, STAT_CAPS.minigameWins, 0);
  const statAdv = clampInt(stats.advancements, 0, STAT_CAPS.advancements, 0);

  const blocksMined = Math.max(
    existing ? clampInt(existing.blocks_mined, 0, STAT_CAPS.blocksMined, 0) : 0,
    statBlocks,
    shopFloor.blocksMined
  );
  const mobsSlain = Math.max(
    existing ? clampInt(existing.mobs_slain, 0, STAT_CAPS.mobsSlain, 0) : 0,
    statMobs,
    shopFloor.mobsSlain
  );
  const bossesDefeated = Math.max(
    existing ? clampInt(existing.bosses_defeated, 0, STAT_CAPS.bossesDefeated, 0) : 0,
    statBosses,
    shopFloor.bossesDefeated
  );
  const minigameWins = Math.max(
    existing ? clampInt(existing.minigame_wins, 0, STAT_CAPS.minigameWins, 0) : 0,
    statWins
  );
  const advancements = Math.max(
    existing ? clampInt(existing.advancements, 0, STAT_CAPS.advancements, 0) : 0,
    statAdv,
    shopFloor.advancements
  );
  const derivedFloorXp = clampInt(
    blocksMined + mobsSlain * 5 + bossesDefeated * 250 + minigameWins * 100,
    0,
    MAX_XP_TOTAL,
    0
  );
  const xp = Math.max(
    existing ? clampInt(existing.xp, 0, MAX_XP_TOTAL, 0) : 0,
    clampInt(userRow.xp, 0, MAX_XP_TOTAL, 0),
    derivedFloorXp
  );
  const level = Math.max(
    existing ? clampInt(existing.level, 1, 10000, 1) : 1,
    computeLevel(xp)
  );
  const badge = computeBadge(level, bossesDefeated, minigameWins);
  const coins = clampInt(userRow.coins, 0, MAX_COINS_TOTAL, 0);

  await db.prepare(
    `INSERT INTO ov_leaderboard (
      player_key, user_id, username, xp, level, badge,
      blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      username = VALUES(username),
      xp = GREATEST(xp, VALUES(xp)),
      level = GREATEST(level, VALUES(level)),
      badge = VALUES(badge),
      blocks_mined = GREATEST(blocks_mined, VALUES(blocks_mined)),
      mobs_slain = GREATEST(mobs_slain, VALUES(mobs_slain)),
      bosses_defeated = GREATEST(bosses_defeated, VALUES(bosses_defeated)),
      coins = VALUES(coins),
      minigame_wins = GREATEST(minigame_wins, VALUES(minigame_wins)),
      advancements = GREATEST(advancements, VALUES(advancements)),
      updated_at = VALUES(updated_at)`
  ).bind(
    playerKey,
    userRow.id,
    userRow.username,
    xp,
    level,
    badge,
    blocksMined,
    mobsSlain,
    bossesDefeated,
    coins,
    minigameWins,
    advancements,
    now
  ).run();
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  try {
    await ensureSchema(db);
    const lookupCodeRaw = url.searchParams.get('code') || url.searchParams.get('friendCode');

    if (lookupCodeRaw) {
      const ipKey = getClientIpKey(request);
      if (!checkCodeLookupLimit(ipKey, now)) {
        return jsonResponse(request, { ok: false, error: 'Too many friend code lookups. Please wait a moment.' }, 429);
      }
      const code = normalizeFriendCode(lookupCodeRaw);
      if (!code) {
        return jsonResponse(request, { ok: false, error: 'Invalid friend code' }, 400);
      }
      const target = await db.prepare(
        `SELECT id, username, friend_code, bio, avatar_skin, cosmetics_json,
                stats_json, xp, last_seen_at, current_room
         FROM ov_users
         WHERE friend_code = ?`
      ).bind(code).first();

      if (!target) {
        return jsonResponse(request, { ok: false, error: 'Player not found for friend code', code }, 404);
      }

      // Only reveal currentRoom / internal id if requester is an authenticated friend
      let includePresenceDetails = false;
      const viewer = await resolveAuthenticatedUser(request, db, now);
      if (viewer) {
        if (viewer.id === target.id) {
          includePresenceDetails = true;
        } else {
          const isFriend = await db.prepare(
            'SELECT user_id, status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
          ).bind(viewer.id, target.id).first();
          includePresenceDetails = Boolean(isFriend && (!isFriend.status || isFriend.status === 'accepted'));
        }
      }

      return jsonResponse(request, {
        ok: true,
        player: sanitizePublicPlayer(target, now, null, includePresenceDetails),
        serverTime: now
      }, 200);
    }

    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    await db.prepare('UPDATE ov_users SET last_seen_at = ? WHERE id = ?')
      .bind(now, me.id)
      .run();
    me.last_seen_at = now;

    const friendsData = await loadFriendsData(db, me.id, now);
    const friends = friendsData.friends;
    return jsonResponse(request, {
      ok: true,
      user: sanitizeSelfUser(me),
      friends,
      pendingRequests: friendsData.pendingRequests,
      outgoingRequests: friendsData.outgoingRequests,
      friendCount: friends.length,
      onlineFriendCount: friends.filter((f) => f.online).length,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/profile GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

async function handleProfileWrite(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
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
      : {};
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

    const action = cleanText(body.action, 24, 'sync').toLowerCase();

    if (action === 'add_friend' || action === 'request_friend') {
      const rawQuery = cleanText(body.query || '', 32, '');
      const rawCode = cleanText(body.friendCode || body.code || '', 32, '');
      const code = normalizeFriendCode(rawCode || rawQuery);
      const targetUsername = cleanText(body.username || '', 32, '');
      const targetIdRaw = cleanText(body.friendId || '', 64, '');

      if (!rawCode && !rawQuery && !targetUsername && !targetIdRaw) {
        return jsonResponse(request, { ok: false, error: 'Provide friendCode, username, or friendId' }, 400);
      }

      let target = null;
      if (targetIdRaw) {
        target = await db.prepare(
          `SELECT id, username, friend_code, bio, avatar_skin, cosmetics_json,
                  stats_json, xp, last_seen_at, current_room
           FROM ov_users WHERE id = ?`
        ).bind(targetIdRaw).first();
      }
      if (!target && code && (rawCode || rawQuery)) {
        target = await db.prepare(
          `SELECT id, username, friend_code, bio, avatar_skin, cosmetics_json,
                  stats_json, xp, last_seen_at, current_room
           FROM ov_users WHERE friend_code = ?`
        ).bind(code).first();
      }
      if (!target && (targetUsername || rawQuery || rawCode)) {
        const unameCandidate = (targetUsername || rawQuery || rawCode).replace(/^@/, '').trim().toLowerCase();
        if (unameCandidate) {
          target = await db.prepare(
            `SELECT id, username, friend_code, bio, avatar_skin, cosmetics_json,
                    stats_json, xp, last_seen_at, current_room
             FROM ov_users WHERE username_lower = ?`
          ).bind(unameCandidate).first();
        }
      }

      if (!target) {
        return jsonResponse(request, { ok: false, error: 'Player not found' }, 404);
      }
      if (target.id === me.id) {
        return jsonResponse(request, { ok: false, error: 'Cannot add yourself as a friend' }, 400);
      }

      // Check bidirectional blocklist before creating friendship
      const myBlock = await db.prepare(
        'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
      ).bind(me.id, target.id).first();
      const theirBlock = await db.prepare(
        'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
      ).bind(target.id, me.id).first();
      if (myBlock || theirBlock) {
        return jsonResponse(request, {
          ok: false,
          error: 'Cannot add friend: user is blocked'
        }, 403);
      }

      // Check if an incoming pending request from target already exists (auto-accept on mutual request)
      const existingMine = await db.prepare(
        'SELECT status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
      ).bind(me.id, target.id).first();
      const wantsPending = (action === 'request_friend' || body.requireApproval === true) &&
        !(existingMine && (existingMine.status === 'pending_in' || existingMine.status === 'accepted'));

      const myStatus = wantsPending ? 'pending_out' : 'accepted';
      const theirStatus = wantsPending ? 'pending_in' : 'accepted';

      await db.prepare(
        `INSERT INTO ov_friends (user_id, friend_id, status, created_at)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE status = VALUES(status)`
      ).bind(me.id, target.id, myStatus, now).run();

      await db.prepare(
        `INSERT INTO ov_friends (user_id, friend_id, status, created_at)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE status = VALUES(status)`
      ).bind(target.id, me.id, theirStatus, now).run();

      const friendsData = await loadFriendsData(db, me.id, now);
      return jsonResponse(request, {
        ok: true,
        action,
        status: myStatus,
        pending: myStatus === 'pending_out',
        friend: sanitizePublicPlayer(target, now, myStatus, myStatus === 'accepted'),
        friends: friendsData.friends,
        pendingRequests: friendsData.pendingRequests,
        outgoingRequests: friendsData.outgoingRequests,
        serverTime: now
      }, 200);
    }

    if (action === 'accept_friend' || action === 'decline_friend') {
      let targetId = cleanText(body.friendId || '', 64, '');
      if (!targetId && (body.friendCode || body.code)) {
        const code = normalizeFriendCode(body.friendCode || body.code);
        const found = await db.prepare('SELECT id FROM ov_users WHERE friend_code = ?').bind(code).first();
        if (found) targetId = found.id;
      } else if (!targetId && body.username) {
        const found = await db.prepare('SELECT id FROM ov_users WHERE username_lower = ?')
          .bind(cleanText(body.username, 32).replace(/^@/, '').toLowerCase())
          .first();
        if (found) targetId = found.id;
      }
      if (!targetId) {
        return jsonResponse(request, { ok: false, error: 'Friend request target not found' }, 400);
      }

      const pendingRow = await db.prepare(
        'SELECT status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
      ).bind(me.id, targetId).first();

      if (action === 'accept_friend') {
        if (!pendingRow) {
          return jsonResponse(request, { ok: false, error: 'No pending friend request from this player' }, 404);
        }
        if (pendingRow.status === 'pending_out') {
          return jsonResponse(request, { ok: false, error: 'Cannot accept your own outgoing friend request' }, 403);
        }
        if (pendingRow.status && pendingRow.status !== 'pending_in' && pendingRow.status !== 'accepted') {
          return jsonResponse(request, { ok: false, error: 'Invalid friend request state' }, 409);
        }
        const blockedByMe = await db.prepare(
          'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
        ).bind(me.id, targetId).first();
        const blockedByTarget = await db.prepare(
          'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
        ).bind(targetId, me.id).first();
        if (blockedByMe || blockedByTarget) {
          return jsonResponse(request, { ok: false, error: 'Cannot accept friend request from this player' }, 403);
        }
        await db.prepare(
          `INSERT INTO ov_friends (user_id, friend_id, status, created_at)
           VALUES (?, ?, 'accepted', ?)
           ON DUPLICATE KEY UPDATE status = VALUES(status)`
        ).bind(me.id, targetId, now).run();
        await db.prepare(
          `INSERT INTO ov_friends (user_id, friend_id, status, created_at)
           VALUES (?, ?, 'accepted', ?)
           ON DUPLICATE KEY UPDATE status = VALUES(status)`
        ).bind(targetId, me.id, now).run();
      } else {
        await db.prepare('DELETE FROM ov_friends WHERE user_id = ? AND friend_id = ?')
          .bind(me.id, targetId).run();
        await db.prepare('DELETE FROM ov_friends WHERE user_id = ? AND friend_id = ?')
          .bind(targetId, me.id).run();
      }

      const friendsData = await loadFriendsData(db, me.id, now);
      return jsonResponse(request, {
        ok: true,
        action,
        friendId: targetId,
        friends: friendsData.friends,
        pendingRequests: friendsData.pendingRequests,
        outgoingRequests: friendsData.outgoingRequests,
        serverTime: now
      }, 200);
    }

    if (action === 'remove_friend') {
      let targetId = cleanText(body.friendId, 64, '');
      if (!targetId && (body.friendCode || body.code)) {
        const code = normalizeFriendCode(body.friendCode || body.code);
        const found = await db.prepare('SELECT id FROM ov_users WHERE friend_code = ?').bind(code).first();
        if (found) targetId = found.id;
      } else if (!targetId && body.username) {
        const found = await db.prepare('SELECT id FROM ov_users WHERE username_lower = ?')
          .bind(cleanText(body.username, 32).toLowerCase())
          .first();
        if (found) targetId = found.id;
      }

      if (!targetId) {
        return jsonResponse(request, { ok: false, error: 'Friend not specified or not found' }, 400);
      }

      await db.prepare('DELETE FROM ov_friends WHERE user_id = ? AND friend_id = ?')
        .bind(me.id, targetId)
        .run();
      await db.prepare('DELETE FROM ov_friends WHERE user_id = ? AND friend_id = ?')
        .bind(targetId, me.id)
        .run();

      const friends = await loadFriendsList(db, me.id, now);
      return jsonResponse(request, {
        ok: true,
        action: 'remove_friend',
        removedFriendId: targetId,
        friends,
        serverTime: now
      }, 200);
    }

    if (!ALLOWED_PROFILE_ACTIONS.has(action)) {
      return jsonResponse(request, { ok: false, error: `Unsupported profile action: ${action}` }, 400);
    }

    // Default: sync / update / heartbeat with server-side progression bounds
    const nextBio = body.bio !== undefined ? cleanText(body.bio, 280, '') : (me.bio || '');
    const nextAvatar = (body.avatar_skin !== undefined || body.avatarSkin !== undefined)
      ? normalizeAvatarSkin(body.avatar_skin !== undefined ? body.avatar_skin : body.avatarSkin, me.avatar_skin || 'steve')
      : (me.avatar_skin || 'steve');
    const nextCosmetics = (body.cosmetics_json !== undefined || body.cosmetics !== undefined)
      ? normalizeJsonBlob(body.cosmetics_json !== undefined ? body.cosmetics_json : body.cosmetics, me.cosmetics_json || '{}')
      : (me.cosmetics_json || '{}');
    const nextShop = (body.shop_json !== undefined || body.shop !== undefined)
      ? normalizeJsonBlob(body.shop_json !== undefined ? body.shop_json : body.shop, me.shop_json || '{"owned":[]}')
      : (me.shop_json || '{"owned":[]}');
    const nextStats = (body.stats_json !== undefined || body.stats !== undefined)
      ? mergeBoundedStatsJson(me.stats_json || '{}', body.stats_json !== undefined ? body.stats_json : body.stats)
      : (me.stats_json || '{}');
    const nextCoins = body.coins !== undefined
      ? boundCoinsUpdate(me.coins, body.coins)
      : (Number(me.coins) || 0);
    const nextXp = body.xp !== undefined
      ? boundXpUpdate(me.xp, body.xp)
      : (Number(me.xp) || 0);
    const nextRoom = (body.current_room !== undefined || body.currentRoom !== undefined)
      ? cleanText(body.current_room !== undefined ? body.current_room : body.currentRoom, 16, '').toUpperCase().replace(/[^A-Z0-9_-]/g, '')
      : (me.current_room || '');

    await db.prepare(
      `UPDATE ov_users
       SET bio = ?, avatar_skin = ?, cosmetics_json = ?, shop_json = ?, stats_json = ?,
           coins = ?, xp = ?, last_seen_at = ?, current_room = ?
       WHERE id = ?`
    ).bind(
      nextBio,
      nextAvatar,
      nextCosmetics,
      nextShop,
      nextStats,
      nextCoins,
      nextXp,
      now,
      nextRoom,
      me.id
    ).run();

    const updatedRow = {
      ...me,
      bio: nextBio,
      avatar_skin: nextAvatar,
      cosmetics_json: nextCosmetics,
      shop_json: nextShop,
      stats_json: nextStats,
      coins: nextCoins,
      xp: nextXp,
      last_seen_at: now,
      current_room: nextRoom
    };

    await syncUserLeaderboardRow(db, updatedRow, now);

    return jsonResponse(request, {
      ok: true,
      action,
      user: sanitizeSelfUser(updatedRow),
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/profile WRITE]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function POST(request, context) {
  return handleProfileWrite(request, context);
}

export async function PUT(request, context) {
  return handleProfileWrite(request, context);
}

export async function DELETE(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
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

    let friendId = cleanText(url.searchParams.get('friendId'), 64, '');
    if (!friendId) {
      try {
        const text = await request.text();
        if (text && utf8ByteLength(text) <= 4096 && text.trim()) {
          const parsed = parseJsonSafe(text);
          if (parsed && typeof parsed === 'object' && parsed.friendId) {
            friendId = cleanText(parsed.friendId, 64, '');
          }
        }
      } catch (_) {}
    }

    if (!friendId) {
      return jsonResponse(request, { ok: false, error: 'friendId is required' }, 400);
    }

    await db.prepare('DELETE FROM ov_friends WHERE user_id = ? AND friend_id = ?')
      .bind(me.id, friendId)
      .run();
    await db.prepare('DELETE FROM ov_friends WHERE user_id = ? AND friend_id = ?')
      .bind(friendId, me.id)
      .run();

    const friends = await loadFriendsList(db, me.id, now);
    return jsonResponse(request, {
      ok: true,
      action: 'remove_friend',
      removedFriendId: friendId,
      friends,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/profile DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}
