// Spacefast Function: /api/leaderboard
// Global Top-50 Leaderboards with indexed MySQL score columns, user rank lookup, and anti-spam bounds.

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_BODY_BYTES = 65536; // 64 KB

const METRIC_COLUMNS = {
  blocksMined: 'blocks_mined',
  mobsSlain: 'mobs_slain',
  bossesDefeated: 'bosses_defeated',
  coins: 'coins',
  minigameWins: 'minigame_wins',
  advancements: 'advancements'
};

const STAT_CAPS = {
  blocksMined: 5000000,
  mobsSlain: 1000000,
  bossesDefeated: 10000,
  coins: 10000000,
  minigameWins: 100000,
  advancements: 200,
  xp: 10000000
};

// Maximum single-submission delta (applies on BOTH first submission and subsequent updates)
const MAX_DELTA_PER_POST = {
  blocksMined: 50000,
  mobsSlain: 10000,
  bossesDefeated: 100,
  coins: 50000,
  minigameWins: 250,
  advancements: 100,
  xp: 50000
};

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
const LB_RATE_WINDOW_MS = 5 * 60 * 1000;
const LB_MAX_GUEST_WRITES_PER_WINDOW = 30;
const LB_MAX_USER_WRITES_PER_WINDOW = 60;
const LB_MAX_RATE_BUCKETS = 2048;
const lbRateBuckets = new Map();

function getClientIpKey(request) {
  if (!request || !request.headers) return 'unknown';
  const raw = request.headers.get('CF-Connecting-IP')
    || request.headers.get('X-Forwarded-For')
    || request.headers.get('X-Real-IP')
    || 'unknown';
  return String(raw).split(',')[0].trim().slice(0, 64) || 'unknown';
}

function checkLeaderboardRateLimit(key, maxHits, now) {
  if (lbRateBuckets.size > LB_MAX_RATE_BUCKETS) {
    const cutoffAll = now - LB_RATE_WINDOW_MS;
    for (const [k, list] of lbRateBuckets.entries()) {
      if (!list.length || list[list.length - 1] < cutoffAll) lbRateBuckets.delete(k);
    }
    if (lbRateBuckets.size > LB_MAX_RATE_BUCKETS) {
      const oldest = lbRateBuckets.keys().next().value;
      if (oldest !== undefined) lbRateBuckets.delete(oldest);
    }
  }
  let arr = lbRateBuckets.get(key);
  if (!arr) {
    arr = [];
    lbRateBuckets.set(key, arr);
  }
  const cutoff = now - LB_RATE_WINDOW_MS;
  while (arr.length > 0 && arr[0] < cutoff) arr.shift();
  if (arr.length >= maxHits) return false;
  arr.push(now);
  return true;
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

function clampStat(val, cap, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(cap, Math.floor(n)));
}

function safeJsonParse(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
  } catch (_) {
    return fallback;
  }
}

function extractShopCounterFloor(shopRaw) {
  const shop = safeJsonParse(shopRaw, null);
  const events = (shop && typeof shop === 'object' && shop.counters && typeof shop.counters === 'object' && shop.counters.events && typeof shop.counters.events === 'object')
    ? shop.counters.events
    : {};
  return {
    blocksMined: clampStat(events.block_mine, STAT_CAPS.blocksMined, 0),
    mobsSlain: clampStat(events.mob_kill, STAT_CAPS.mobsSlain, 0),
    bossesDefeated: clampStat(events.boss_kill, STAT_CAPS.bossesDefeated, 0),
    advancements: clampStat(events.advancement, STAT_CAPS.advancements, 0)
  };
}

function extractUserStatsFloor(userRow) {
  const stats = safeJsonParse(userRow && userRow.stats_json, {});
  const safeStats = (stats && typeof stats === 'object' && !Array.isArray(stats)) ? stats : {};
  const shopFloor = extractShopCounterFloor(userRow && userRow.shop_json);
  const blocksMined = Math.max(
    clampStat(safeStats.blocksMined, STAT_CAPS.blocksMined, 0),
    shopFloor.blocksMined
  );
  const mobsSlain = Math.max(
    clampStat(safeStats.mobsSlain, STAT_CAPS.mobsSlain, 0),
    clampStat(safeStats.mobsKilled, STAT_CAPS.mobsSlain, 0),
    shopFloor.mobsSlain
  );
  const bossesDefeated = Math.max(
    clampStat(safeStats.bossesDefeated, STAT_CAPS.bossesDefeated, 0),
    clampStat(safeStats.bossesKilled, STAT_CAPS.bossesDefeated, 0),
    shopFloor.bossesDefeated
  );
  const minigameWins = clampStat(safeStats.minigameWins, STAT_CAPS.minigameWins, 0);
  const advancements = Math.max(
    clampStat(safeStats.advancements, STAT_CAPS.advancements, 0),
    shopFloor.advancements
  );
  const xp = clampStat(userRow && userRow.xp, STAT_CAPS.xp, 0);
  const coins = clampStat(userRow && userRow.coins, STAT_CAPS.coins, 0);
  return {
    rawStats: safeStats,
    blocksMined,
    mobsSlain,
    bossesDefeated,
    minigameWins,
    advancements,
    xp,
    coins
  };
}

function boundIncrement(existingVal, incomingVal, cap, maxDelta) {
  const prev = Math.max(0, Math.floor(Number(existingVal) || 0));
  const safeIncoming = clampStat(incomingVal, cap, prev);
  if (safeIncoming <= prev) return prev;
  return Math.min(cap, prev + Math.min(maxDelta, safeIncoming - prev));
}

function applyStatUpdate(existingVal, incomingVal, cap, maxDelta, isDelta) {
  const prev = clampStat(existingVal, cap, 0);
  if (incomingVal === undefined || incomingVal === null) return prev;
  const n = Number(incomingVal);
  if (!Number.isFinite(n) || n <= 0) return prev;
  if (isDelta) {
    const add = Math.min(Math.floor(n), maxDelta);
    return Math.min(cap, prev + add);
  }
  return boundIncrement(prev, n, cap, maxDelta);
}

function computeLevel(xp) {
  const safeXp = Math.max(0, Number(xp) || 0);
  return Math.max(1, Math.floor(Math.sqrt(safeXp / 50)) + 1);
}

function computeBadge(level, bossesDefeated, minigameWins) {
  if (level >= 50 || bossesDefeated >= 20) return 'Mythic';
  if (level >= 35 || minigameWins >= 50) return 'Legend';
  if (level >= 22 || bossesDefeated >= 5) return 'Master';
  if (level >= 14 || minigameWins >= 10) return 'Champion';
  if (level >= 8) return 'Explorer';
  if (level >= 3) return 'Builder';
  return 'Novice';
}

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;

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

async function tryResolveUser(request, db, now) {
  const rawToken = extractSessionToken(request);
  if (!rawToken) return null;
  try {
    const tokenHash = await sha256Hex(rawToken);
    const sess = await db.prepare(
      'SELECT user_id, expires_at FROM ov_sessions WHERE token_hash = ?'
    ).bind(tokenHash).first();
    if (!sess) return null;
    if (Number(sess.expires_at) <= now) {
      await db.prepare('DELETE FROM ov_sessions WHERE token_hash = ?').bind(tokenHash).run();
      return null;
    }
    const user = await db.prepare(
      'SELECT id, username, coins, xp, stats_json, shop_json FROM ov_users WHERE id = ?'
    ).bind(sess.user_id).first();
    return user || null;
  } catch (_) {
    return null;
  }
}

function serializeEntry(row, rank, metricCol) {
  return {
    rank,
    playerKey: row.player_key,
    userId: row.user_id || '',
    username: row.username,
    isRegistered: Boolean(row.user_id),
    xp: Number(row.xp) || 0,
    level: Number(row.level) || computeLevel(row.xp),
    badge: row.badge || 'Novice',
    score: Number(row[metricCol]) || 0,
    stats: {
      blocksMined: Number(row.blocks_mined) || 0,
      mobsSlain: Number(row.mobs_slain) || 0,
      bossesDefeated: Number(row.bosses_defeated) || 0,
      coins: Number(row.coins) || 0,
      minigameWins: Number(row.minigame_wins) || 0,
      advancements: Number(row.advancements) || 0
    },
    updatedAt: Number(row.updated_at) || 0
  };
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

    const metricRaw = cleanText(url.searchParams.get('metric'), 32, 'blocksMined');
    const metric = Object.prototype.hasOwnProperty.call(METRIC_COLUMNS, metricRaw)
      ? metricRaw
      : 'blocksMined';
    const col = METRIC_COLUMNS[metric];

    const limitRaw = Number(url.searchParams.get('limit') || 50);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.floor(limitRaw))) : 50;

    const authUser = await tryResolveUser(request, db, now);
    const queryPlayerKey = cleanText(url.searchParams.get('playerKey'), 64, '');
    const queryUsername = cleanText(url.searchParams.get('username'), 32, '');

    // Self-heal authenticated user's leaderboard row if shop_json/stats_json has progress that was zeroed out
    if (authUser) {
      const floor = extractUserStatsFloor(authUser);
      const hasFloorProgress = floor.blocksMined > 0 || floor.mobsSlain > 0 || floor.bossesDefeated > 0 || floor.minigameWins > 0 || floor.advancements > 0 || floor.xp > 0;
      if (hasFloorProgress) {
        const curRow = await db.prepare(
          `SELECT player_key, user_id, username, xp, level, badge,
                  blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at
           FROM ov_leaderboard WHERE player_key = ?`
        ).bind(`u:${authUser.id}`).first();
        const needsHeal = !curRow ||
          (Number(curRow.blocks_mined) || 0) < floor.blocksMined ||
          (Number(curRow.mobs_slain) || 0) < floor.mobsSlain ||
          (Number(curRow.bosses_defeated) || 0) < floor.bossesDefeated ||
          (Number(curRow.minigame_wins) || 0) < floor.minigameWins ||
          (Number(curRow.advancements) || 0) < floor.advancements ||
          (Number(curRow.xp) || 0) < floor.xp;
        if (needsHeal) {
          const hBlocks = Math.max(curRow ? (Number(curRow.blocks_mined) || 0) : 0, floor.blocksMined);
          const hMobs = Math.max(curRow ? (Number(curRow.mobs_slain) || 0) : 0, floor.mobsSlain);
          const hBosses = Math.max(curRow ? (Number(curRow.bosses_defeated) || 0) : 0, floor.bossesDefeated);
          const hWins = Math.max(curRow ? (Number(curRow.minigame_wins) || 0) : 0, floor.minigameWins);
          const hAdv = Math.max(curRow ? (Number(curRow.advancements) || 0) : 0, floor.advancements);
          const hCoins = curRow ? (Number(curRow.coins) || 0) : floor.coins;
          const hXp = Math.max(
            curRow ? (Number(curRow.xp) || 0) : 0,
            floor.xp,
            hBlocks + hMobs * 5 + hBosses * 250 + hWins * 100
          );
          const hLevel = Math.max(curRow ? (Number(curRow.level) || 1) : 1, computeLevel(hXp));
          const hBadge = computeBadge(hLevel, hBosses, hWins);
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
            `u:${authUser.id}`, authUser.id, authUser.username, hXp, hLevel, hBadge,
            hBlocks, hMobs, hBosses, hCoins, hWins, hAdv, now
          ).run();
        }
      }
    }

    const res = await db.prepare(
      `SELECT player_key, user_id, username, xp, level, badge,
              blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at
       FROM ov_leaderboard
       ORDER BY ${col} DESC, xp DESC, updated_at ASC
       LIMIT ${limit}`
    ).all();

    const rows = Array.isArray(res && res.results) ? res.results : (Array.isArray(res) ? res : []);
    const entries = rows.map((row, idx) => serializeEntry(row, idx + 1, col));

    const totalRow = await db.prepare('SELECT COUNT(*) AS cnt FROM ov_leaderboard').first();
    const total = totalRow ? Number(totalRow.cnt || totalRow['COUNT(*)'] || entries.length) : entries.length;

    let myRow = null;
    if (authUser) {
      myRow = await db.prepare(
        `SELECT player_key, user_id, username, xp, level, badge,
                blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at
         FROM ov_leaderboard WHERE player_key = ?`
      ).bind(`u:${authUser.id}`).first();
    } else if (queryPlayerKey) {
      myRow = await db.prepare(
        `SELECT player_key, user_id, username, xp, level, badge,
                blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at
         FROM ov_leaderboard WHERE player_key = ?`
      ).bind(queryPlayerKey).first();
    } else if (queryUsername) {
      myRow = await db.prepare(
        `SELECT player_key, user_id, username, xp, level, badge,
                blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at
         FROM ov_leaderboard WHERE username = ?`
      ).bind(queryUsername).first();
    }

    let currentUserRank = null;
    if (myRow) {
      const myScore = Number(myRow[col]) || 0;
      const myXp = Number(myRow.xp) || 0;
      const aheadRow = await db.prepare(
        `SELECT COUNT(*) AS cnt FROM ov_leaderboard
         WHERE ${col} > ? OR (${col} = ? AND xp > ?)`
      ).bind(myScore, myScore, myXp).first();
      const ahead = aheadRow ? Number(aheadRow.cnt || aheadRow['COUNT(*)'] || 0) : 0;
      currentUserRank = serializeEntry(myRow, ahead + 1, col);
    }

    return jsonResponse(request, {
      ok: true,
      metric,
      availableMetrics: Object.keys(METRIC_COLUMNS),
      entries,
      count: entries.length,
      total,
      currentUserRank,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/leaderboard GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

async function handleLeaderboardUpsert(request, context) {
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
    const authUser = await tryResolveUser(request, db, now);

    let playerKey;
    let userId = '';
    let username;

    if (authUser) {
      if (!checkLeaderboardRateLimit(`u:${authUser.id}`, LB_MAX_USER_WRITES_PER_WINDOW, now)) {
        return jsonResponse(request, { ok: false, error: 'Too many leaderboard updates. Please wait a moment.' }, 429);
      }
      playerKey = `u:${authUser.id}`;
      userId = authUser.id;
      username = authUser.username;
    } else {
      const ipKey = getClientIpKey(request);
      if (!checkLeaderboardRateLimit(`g:${ipKey}`, LB_MAX_GUEST_WRITES_PER_WINDOW, now)) {
        return jsonResponse(request, { ok: false, error: 'Too many guest leaderboard submissions. Please wait a moment.' }, 429);
      }
      username = cleanText(body.username || body.name, 32, '');
      if (username.length < 2) {
        return jsonResponse(request, {
          ok: false,
          error: 'Sign in or provide a username (2-32 characters) to submit leaderboard stats'
        }, 400);
      }
      const guestSlug = cleanText(body.guestId || username.toLowerCase().replace(/[^a-z0-9_-]/g, ''), 48, 'guest');
      playerKey = `g:${guestSlug}`;
    }

    const existing = await db.prepare(
      `SELECT player_key, user_id, username, xp, level, badge,
              blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at
       FROM ov_leaderboard WHERE player_key = ?`
    ).bind(playerKey).first();

    // Prevent unauthenticated callers from overwriting an existing guest leaderboard entry
    if (!authUser && existing) {
      return jsonResponse(request, {
        ok: false,
        error: 'Sign in to update an existing leaderboard record'
      }, 403);
    }

    const src = (body.stats && typeof body.stats === 'object' && !Array.isArray(body.stats))
      ? { ...body.stats, ...body }
      : body;
    const isDelta = cleanText(body.mode || src.mode, 16, '').toLowerCase() === 'delta';

    const userFloor = authUser ? extractUserStatsFloor(authUser) : null;

    const prevBlocks = Math.max(existing ? (Number(existing.blocks_mined) || 0) : 0, userFloor ? userFloor.blocksMined : 0);
    const prevMobs = Math.max(existing ? (Number(existing.mobs_slain) || 0) : 0, userFloor ? userFloor.mobsSlain : 0);
    const prevBosses = Math.max(existing ? (Number(existing.bosses_defeated) || 0) : 0, userFloor ? userFloor.bossesDefeated : 0);
    const prevCoins = existing ? (Number(existing.coins) || 0) : (userFloor ? userFloor.coins : 0);
    const prevWins = Math.max(existing ? (Number(existing.minigame_wins) || 0) : 0, userFloor ? userFloor.minigameWins : 0);
    const prevAdv = Math.max(existing ? (Number(existing.advancements) || 0) : 0, userFloor ? userFloor.advancements : 0);
    const prevXp = Math.max(existing ? (Number(existing.xp) || 0) : 0, userFloor ? userFloor.xp : 0);

    const rawMobs = src.mobsSlain !== undefined ? src.mobsSlain : src.mobsKilled;
    const rawBosses = src.bossesDefeated !== undefined ? src.bossesDefeated : src.bossesKilled;

    const blocksMined = src.blocksMined !== undefined
      ? applyStatUpdate(prevBlocks, src.blocksMined, STAT_CAPS.blocksMined, MAX_DELTA_PER_POST.blocksMined, isDelta)
      : prevBlocks;
    const mobsSlain = rawMobs !== undefined
      ? applyStatUpdate(prevMobs, rawMobs, STAT_CAPS.mobsSlain, MAX_DELTA_PER_POST.mobsSlain, isDelta)
      : prevMobs;
    const bossesDefeated = rawBosses !== undefined
      ? applyStatUpdate(prevBosses, rawBosses, STAT_CAPS.bossesDefeated, MAX_DELTA_PER_POST.bossesDefeated, isDelta)
      : prevBosses;
    const coins = src.coins !== undefined
      ? applyStatUpdate(prevCoins, src.coins, STAT_CAPS.coins, MAX_DELTA_PER_POST.coins, isDelta)
      : prevCoins;
    const minigameWins = src.minigameWins !== undefined
      ? applyStatUpdate(prevWins, src.minigameWins, STAT_CAPS.minigameWins, MAX_DELTA_PER_POST.minigameWins, isDelta)
      : prevWins;
    const advancements = src.advancements !== undefined
      ? applyStatUpdate(prevAdv, src.advancements, STAT_CAPS.advancements, MAX_DELTA_PER_POST.advancements, isDelta)
      : prevAdv;
    const derivedXp = blocksMined + mobsSlain * 5 + bossesDefeated * 250 + minigameWins * 100;
    const xp = src.xp !== undefined
      ? Math.max(applyStatUpdate(prevXp, src.xp, STAT_CAPS.xp, MAX_DELTA_PER_POST.xp, isDelta), derivedXp)
      : Math.max(prevXp, derivedXp);

    const level = Math.max(existing ? (Number(existing.level) || 1) : 1, computeLevel(xp));
    const badge = computeBadge(level, bossesDefeated, minigameWins);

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
      userId,
      username,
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

    // Persist merged monotonic stats back to ov_users so ov_users and ov_leaderboard never drift
    if (authUser) {
      const mergedUserStats = {
        ...(userFloor ? userFloor.rawStats : {}),
        blocksMined,
        mobsSlain,
        bossesDefeated,
        minigameWins,
        advancements
      };
      const nextUserXp = Math.max(Number(authUser.xp) || 0, xp);
      try {
        await db.prepare(
          'UPDATE ov_users SET stats_json = ?, xp = ?, last_seen_at = ? WHERE id = ?'
        ).bind(JSON.stringify(mergedUserStats), nextUserXp, now, authUser.id).run();
      } catch (_) {}
    }

    const savedRow = {
      player_key: playerKey,
      user_id: userId,
      username,
      xp,
      level,
      badge,
      blocks_mined: blocksMined,
      mobs_slain: mobsSlain,
      bosses_defeated: bossesDefeated,
      coins,
      minigame_wins: minigameWins,
      advancements,
      updated_at: now
    };

    return jsonResponse(request, {
      ok: true,
      entry: serializeEntry(savedRow, null, 'blocks_mined'),
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/leaderboard WRITE]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function POST(request, context) {
  return handleLeaderboardUpsert(request, context);
}

export async function PUT(request, context) {
  return handleLeaderboardUpsert(request, context);
}

export async function DELETE(request) {
  return jsonResponse(request, { ok: false, error: 'Deleting leaderboard records is not supported' }, 405, {
    Allow: 'GET, POST, PUT, OPTIONS'
  });
}
