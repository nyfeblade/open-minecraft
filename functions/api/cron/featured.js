// Spacefast Cron Function: GET /api/cron/featured (daily)
// Computes & caches the Seasonal Leaderboard Rollup (with automated anomaly flagging)
// and Rotating Featured Community Showcase into ov_featured_showcase.

const SHOWCASE_SLOT = 'showcase';
const ANOMALIES_SLOT = 'anomalies';
const TOP_LEADERBOARD_LIMIT = 10;
const FEATURED_REALMS_LIMIT = 6;
const FEATURED_MAPS_LIMIT = 6;
const FEATURED_REPLAYS_LIMIT = 6;
const FEATURED_PACKS_LIMIT = 6;
const FEATURED_GALLERY_LIMIT = 8;

// Anomaly flagging thresholds (review-only; never deletes accounts)
const ANOMALY_LIMITS = {
  maxXp: 5000000,
  maxBlocksPlaced: 2000000,
  maxBlocksMined: 2000000,
  maxMobsSlain: 250000,
  maxBossesDefeated: 2500,
  maxAdvancements: 200,
  maxCoins: 5000000,
  newAccountWindowMs: 60 * 60 * 1000, // 1 hour
  newAccountMaxXp: 100000,
  newAccountMaxBlocks: 50000,
  newAccountMaxMobs: 10000
};

const PRODUCTION_ALLOWED_ORIGINS = new Set([
  'https://openvoxel.space.fast'
]);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), payment=()',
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

function buildHeaders(request, extraHeaders = null) {
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin',
    ...(extraHeaders || {})
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(request, payload, status = 200, extraHeaders = null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: buildHeaders(request, extraHeaders)
  });
}

function constantTimeEqual(a, b) {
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

function authorizeCronRequest(request, context) {
  if (!request || !request.headers) {
    return { ok: false, status: 401, error: 'Unauthorized cron request' };
  }

  const cronHeader = request.headers.get('x-spacefast-cron') || request.headers.get('X-Spacefast-Cron');
  if (typeof cronHeader === 'string') {
    const normalized = cronHeader.trim().toLowerCase();
    if (normalized.length > 0 && normalized !== '0' && normalized !== 'false' && normalized !== 'no' && normalized !== 'off' && normalized !== 'null') {
      return { ok: true, mode: 'spacefast_header' };
    }
  }

  const envSecret = context && context.env && typeof context.env.CRON_SECRET === 'string'
    ? context.env.CRON_SECRET.trim()
    : '';
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');

  if (envSecret.length > 0 && typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) {
      const provided = match[1].trim();
      if (provided.length > 0 && constantTimeEqual(provided, envSecret)) {
        return { ok: true, mode: 'cron_secret' };
      }
      return { ok: false, status: 403, error: 'Invalid cron authorization secret' };
    }
  }

  if (authHeader) {
    return { ok: false, status: 403, error: 'Forbidden cron request' };
  }
  return { ok: false, status: 401, error: 'Unauthorized: cron header or bearer secret required' };
}

function getDb(context) {
  return context && context.env && context.env.DB ? context.env.DB : null;
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function extractRows(res) {
  if (Array.isArray(res && res.results)) return res.results;
  if (Array.isArray(res)) return res;
  return [];
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function safeJsonParse(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw, (key, value) => (FORBIDDEN_JSON_KEYS.has(key) ? undefined : value));
  } catch (_) {
    return fallback;
  }
}

function isMissingTableError(err) {
  const msg = String(err && err.message ? err.message : err || '');
  const code = String(err && err.code ? err.code : '');
  return (
    code === 'ER_NO_SUCH_TABLE' ||
    /doesn't exist|no such table|unknown table|table .* not found/i.test(msg)
  );
}

function isMissingColumnError(err) {
  const msg = String(err && err.message ? err.message : err || '');
  const code = String(err && err.code ? err.code : '');
  return (
    code === 'ER_BAD_FIELD_ERROR' ||
    /unknown column|no such column/i.test(msg)
  );
}

function computeSeasonLabel(nowMs) {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const quarter = Math.floor(d.getUTCMonth() / 3) + 1;
  return `${year}-Q${quarter}`;
}

function computeLevel(xp) {
  const safeXp = Math.max(0, Number(xp) || 0);
  return Math.max(1, Math.floor(Math.sqrt(safeXp / 50)) + 1);
}

function rotateSlice(items, limit, dayIndex) {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (items.length <= limit) return items.slice(0, limit);
  // Keep top 1 anchor item pinned, rotate remaining spotlight slots deterministically per UTC day
  const anchor = items[0];
  const pool = items.slice(1);
  const offset = Math.abs(dayIndex) % pool.length;
  const rotated = pool.slice(offset).concat(pool.slice(0, offset));
  return [anchor, ...rotated.slice(0, Math.max(0, limit - 1))];
}

async function queryWithFallbacks(db, queries) {
  let lastErr = null;
  for (let i = 0; i < queries.length; i++) {
    try {
      const res = await db.prepare(queries[i]).all();
      return { status: 'ok', rows: extractRows(res) };
    } catch (err) {
      lastErr = err;
      if (isMissingTableError(err)) {
        return { status: 'skipped', rows: [] };
      }
      if (isMissingColumnError(err) && i + 1 < queries.length) {
        continue;
      }
      break;
    }
  }
  return {
    status: 'error',
    rows: [],
    reason: String(lastErr && lastErr.message ? lastErr.message : 'query_failed').slice(0, 160)
  };
}

async function ensureSchemas(db) {
  if (initializedDbs.has(db)) return;

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_featured_showcase (
      slot VARCHAR(64) NOT NULL,
      payload_json MEDIUMTEXT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (slot),
      INDEX idx_ov_featured_updated (updated_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_cron_runs (
      id VARCHAR(64) NOT NULL,
      job VARCHAR(32) NOT NULL,
      status VARCHAR(16) NOT NULL,
      summary_json MEDIUMTEXT NOT NULL,
      ran_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_cron_runs_ran_at (ran_at),
      INDEX idx_ov_cron_runs_job_ran (job, ran_at)
    )`
  ).run();

  initializedDbs.add(db);
}

function detectStatAnomalies(entry, accountCreatedAt, now) {
  const reasons = [];
  if (entry.xp < 0 || entry.xp > ANOMALY_LIMITS.maxXp) {
    reasons.push('xp_out_of_bounds');
  }
  if (entry.blocksPlaced < 0 || entry.blocksPlaced > ANOMALY_LIMITS.maxBlocksPlaced) {
    reasons.push('blocks_placed_spike');
  }
  if (entry.blocksMined < 0 || entry.blocksMined > ANOMALY_LIMITS.maxBlocksMined) {
    reasons.push('blocks_mined_spike');
  }
  if (entry.mobsDefeated < 0 || entry.mobsDefeated > ANOMALY_LIMITS.maxMobsSlain) {
    reasons.push('mobs_defeated_spike');
  }
  if (entry.bossesDefeated < 0 || entry.bossesDefeated > ANOMALY_LIMITS.maxBossesDefeated) {
    reasons.push('bosses_defeated_spike');
  }
  if (entry.achievements < 0 || entry.achievements > ANOMALY_LIMITS.maxAdvancements) {
    reasons.push('achievements_over_cap');
  }
  if (entry.coins < 0 || entry.coins > ANOMALY_LIMITS.maxCoins) {
    reasons.push('coins_out_of_bounds');
  }
  if (
    entry.xp > 500000 &&
    entry.blocksMined === 0 &&
    entry.blocksPlaced === 0 &&
    entry.mobsDefeated === 0 &&
    entry.minigameWins === 0
  ) {
    reasons.push('xp_without_activity');
  }
  if (entry.bossesDefeated > 50 && entry.mobsDefeated < entry.bossesDefeated) {
    reasons.push('boss_to_mob_ratio_anomaly');
  }
  if (accountCreatedAt > 0 && now >= accountCreatedAt) {
    const ageMs = now - accountCreatedAt;
    if (ageMs < ANOMALY_LIMITS.newAccountWindowMs) {
      if (
        entry.xp > ANOMALY_LIMITS.newAccountMaxXp ||
        entry.blocksMined > ANOMALY_LIMITS.newAccountMaxBlocks ||
        entry.blocksPlaced > ANOMALY_LIMITS.newAccountMaxBlocks ||
        entry.mobsDefeated > ANOMALY_LIMITS.newAccountMaxMobs
      ) {
        reasons.push('impossible_new_account_velocity');
      }
    }
  }
  return reasons;
}

async function computeSeasonalLeaderboard(db, now) {
  const lbRes = await queryWithFallbacks(db, [
    `SELECT player_key, user_id, username, xp, level, badge,
            blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at
     FROM ov_leaderboard
     ORDER BY xp DESC
     LIMIT 250`
  ]);

  if (lbRes.status !== 'ok') {
    return {
      status: lbRes.status,
      reason: lbRes.reason,
      rollup: {
        topByXp: [],
        topByBlocksPlaced: [],
        topByMobsDefeated: [],
        topByAchievements: [],
        totalPlayers: 0,
        anomalyCount: 0
      },
      anomalies: []
    };
  }

  // Optionally enrich with ov_users (for blocksPlaced in stats_json & created_at velocity checks)
  const usersById = new Map();
  const usersRes = await queryWithFallbacks(db, [
    'SELECT id, stats_json, created_at FROM ov_users LIMIT 500'
  ]);
  if (usersRes.status === 'ok') {
    for (const u of usersRes.rows) {
      if (u && u.id) usersById.set(String(u.id), u);
    }
  }

  const normalized = [];
  const anomalies = [];

  for (const row of lbRes.rows) {
    const userId = String(row.user_id || '');
    const userMeta = userId ? usersById.get(userId) : null;
    const userStats = userMeta ? safeJsonParse(userMeta.stats_json, {}) : {};
    const createdAt = userMeta ? (Number(userMeta.created_at) || 0) : 0;

    const xp = Number(row.xp) || 0;
    const blocksMined = Number(row.blocks_mined) || 0;
    const rawBlocksPlaced = row.blocks_placed !== undefined
      ? Number(row.blocks_placed)
      : (userStats && userStats.blocksPlaced !== undefined ? Number(userStats.blocksPlaced) : blocksMined);
    const blocksPlaced = Number.isFinite(rawBlocksPlaced) ? rawBlocksPlaced : blocksMined;
    const mobsDefeated = Number(row.mobs_slain) || 0;
    const bossesDefeated = Number(row.bosses_defeated) || 0;
    const achievements = Number(row.advancements) || 0;
    const coins = Number(row.coins) || 0;
    const minigameWins = Number(row.minigame_wins) || 0;

    const entry = {
      playerKey: String(row.player_key || ''),
      userId,
      username: String(row.username || 'Player'),
      xp,
      level: Number(row.level) || computeLevel(xp),
      badge: String(row.badge || 'Novice'),
      blocksPlaced,
      blocksMined,
      mobsDefeated,
      bossesDefeated,
      achievements,
      coins,
      minigameWins,
      updatedAt: Number(row.updated_at) || 0
    };

    const anomalyReasons = detectStatAnomalies(entry, createdAt, now);
    if (anomalyReasons.length > 0) {
      anomalies.push({
        playerKey: entry.playerKey,
        userId: entry.userId,
        username: entry.username,
        reasons: anomalyReasons,
        snapshot: {
          xp: entry.xp,
          blocksPlaced: entry.blocksPlaced,
          blocksMined: entry.blocksMined,
          mobsDefeated: entry.mobsDefeated,
          bossesDefeated: entry.bossesDefeated,
          achievements: entry.achievements,
          coins: entry.coins
        },
        flaggedAt: now,
        action: 'review_only'
      });
      continue;
    }

    normalized.push(entry);
  }

  function pickTop(field, tieField = 'xp') {
    return normalized
      .slice()
      .sort((a, b) => (b[field] - a[field]) || (b[tieField] - a[tieField]) || (a.updatedAt - b.updatedAt))
      .slice(0, TOP_LEADERBOARD_LIMIT)
      .map((item, idx) => ({
        rank: idx + 1,
        username: item.username,
        level: item.level,
        badge: item.badge,
        score: item[field],
        xp: item.xp,
        blocksPlaced: item.blocksPlaced,
        blocksMined: item.blocksMined,
        mobsDefeated: item.mobsDefeated,
        achievements: item.achievements
      }));
  }

  return {
    status: 'ok',
    rollup: {
      topByXp: pickTop('xp', 'achievements'),
      topByBlocksPlaced: pickTop('blocksPlaced', 'xp'),
      topByMobsDefeated: pickTop('mobsDefeated', 'bossesDefeated'),
      topByAchievements: pickTop('achievements', 'xp'),
      totalPlayers: normalized.length,
      anomalyCount: anomalies.length
    },
    anomalies
  };
}

async function computeFeaturedRealms(db, dayIndex) {
  const res = await queryWithFallbacks(db, [
    `SELECT id, name, seed, mode, owner_name, visibility, base_version, player_count, max_players, updated_at
     FROM ov_realms
     WHERE visibility = 'public'
     ORDER BY player_count DESC, updated_at DESC
     LIMIT 24`
  ]);
  if (res.status !== 'ok') return { status: res.status, items: [], reason: res.reason };

  const mapped = res.rows.map((r) => ({
    id: r.id,
    name: r.name || 'Untitled Realm',
    seed: Number(r.seed) || 0,
    mode: r.mode || 'survival',
    ownerName: r.owner_name || 'Host',
    baseVersion: Number(r.base_version) || 1,
    playerCount: Number(r.player_count) || 0,
    maxPlayers: Number(r.max_players) || 8,
    updatedAt: Number(r.updated_at) || 0
  }));
  return { status: 'ok', items: rotateSlice(mapped, FEATURED_REALMS_LIMIT, dayIndex) };
}

async function computeFeaturedMapWorlds(db, dayIndex) {
  const res = await queryWithFallbacks(db, [
    `SELECT world_id, owner_name, name, seed, mode, is_public, realm_id, spawn_x, spawn_z, tile_count, updated_at
     FROM ov_map_worlds
     WHERE is_public = 1
     ORDER BY tile_count DESC, updated_at DESC
     LIMIT 24`
  ]);
  if (res.status !== 'ok') return { status: res.status, items: [], reason: res.reason };

  const mapped = res.rows.map((r) => ({
    worldId: r.world_id,
    name: r.name || 'Mapped World',
    ownerName: r.owner_name || 'Explorer',
    seed: Number(r.seed) || 0,
    mode: r.mode || 'default',
    realmId: r.realm_id || '',
    spawnX: Number(r.spawn_x) || 0,
    spawnZ: Number(r.spawn_z) || 0,
    tileCount: Number(r.tile_count) || 0,
    updatedAt: Number(r.updated_at) || 0
  }));
  return { status: 'ok', items: rotateSlice(mapped, FEATURED_MAPS_LIMIT, dayIndex) };
}

async function computeFeaturedReplays(db, dayIndex) {
  const res = await queryWithFallbacks(db, [
    `SELECT id, title, description, owner_name, world_mode, duration_ms, views, likes, created_at
     FROM ov_replays
     WHERE visibility = 'public'
     ORDER BY likes DESC, views DESC, created_at DESC
     LIMIT 24`,
    `SELECT id, title, author_name, duration_sec, views, likes, created_at
     FROM ov_replays
     WHERE is_public = 1
     ORDER BY likes DESC, views DESC, created_at DESC
     LIMIT 24`,
    `SELECT id, title, owner_name, created_at
     FROM ov_replays
     ORDER BY created_at DESC
     LIMIT 24`
  ]);
  if (res.status !== 'ok') return { status: res.status, items: [], reason: res.reason };

  const mapped = res.rows.map((r) => ({
    id: r.id,
    title: r.title || 'Community Replay',
    description: r.description || '',
    authorName: r.owner_name || r.author_name || 'Player',
    worldMode: r.world_mode || 'default',
    durationSec: r.duration_sec !== undefined
      ? (Number(r.duration_sec) || 0)
      : Math.round((Number(r.duration_ms) || 0) / 1000),
    views: Number(r.views) || 0,
    likes: Number(r.likes) || 0,
    createdAt: Number(r.created_at) || 0
  }));
  return { status: 'ok', items: rotateSlice(mapped, FEATURED_REPLAYS_LIMIT, dayIndex) };
}

async function computeFeaturedPacks(db, dayIndex) {
  const res = await queryWithFallbacks(db, [
    `SELECT id, kind, name, description, version, author_name, remix_count, downloads, likes, created_at
     FROM ov_packs
     ORDER BY likes DESC, downloads DESC, created_at DESC
     LIMIT 24`,
    `SELECT id, kind, title, description, author_name, downloads, likes, created_at
     FROM ov_packs
     WHERE is_public = 1
     ORDER BY likes DESC, downloads DESC, created_at DESC
     LIMIT 24`,
    `SELECT id, kind, name, description, author_name, downloads, likes, created_at
     FROM ov_packs
     WHERE visibility = 'public'
     ORDER BY likes DESC, downloads DESC, created_at DESC
     LIMIT 24`
  ]);
  if (res.status !== 'ok') return { status: res.status, items: [], reason: res.reason };

  const mapped = res.rows.map((r) => ({
    id: r.id,
    kind: r.kind || 'pack',
    title: r.name || r.title || 'Community Pack',
    description: r.description || '',
    version: r.version || '1.0.0',
    authorName: r.author_name || 'Creator',
    remixCount: Number(r.remix_count) || 0,
    downloads: Number(r.downloads) || 0,
    likes: Number(r.likes) || 0,
    createdAt: Number(r.created_at) || 0
  }));
  return { status: 'ok', items: rotateSlice(mapped, FEATURED_PACKS_LIMIT, dayIndex) };
}

async function computeFeaturedGallery(db, dayIndex) {
  const res = await queryWithFallbacks(db, [
    `SELECT id, kind, title, description, author_name, tags, likes, downloads, created_at
     FROM ov_gallery
     ORDER BY likes DESC, downloads DESC, created_at DESC
     LIMIT 24`
  ]);
  if (res.status !== 'ok') return { status: res.status, items: [], reason: res.reason };

  const mapped = res.rows.map((r) => ({
    id: r.id,
    kind: r.kind || 'blueprint',
    title: r.title || 'Community Build',
    description: r.description || '',
    authorName: r.author_name || 'Builder',
    tags: typeof r.tags === 'string' && r.tags ? r.tags.split(',').filter(Boolean) : [],
    likes: Number(r.likes) || 0,
    downloads: Number(r.downloads) || 0,
    createdAt: Number(r.created_at) || 0
  }));
  return { status: 'ok', items: rotateSlice(mapped, FEATURED_GALLERY_LIMIT, dayIndex) };
}

async function upsertShowcaseSlot(db, slot, payloadObj, now) {
  await db.prepare(
    `INSERT INTO ov_featured_showcase (slot, payload_json, updated_at)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE
       payload_json = VALUES(payload_json),
       updated_at = VALUES(updated_at)`
  ).bind(slot, JSON.stringify(payloadObj), now).run();
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildHeaders(request) });
}

export async function GET(request, context) {
  const auth = authorizeCronRequest(request, context);
  if (!auth.ok) {
    return jsonResponse(request, { ok: false, job: 'featured', error: auth.error }, auth.status);
  }

  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      job: 'featured',
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  try {
    await ensureSchemas(db);

    const dayIndex = Math.floor(now / (24 * 60 * 60 * 1000));
    const season = computeSeasonLabel(now);

    const counts = {};
    const skipped = [];
    const errors = {};

    const lb = await computeSeasonalLeaderboard(db, now);
    if (lb.status === 'ok') {
      counts.ov_leaderboard = lb.rollup.totalPlayers;
      counts.anomalies_flagged = lb.anomalies.length;
    } else if (lb.status === 'skipped') {
      counts.ov_leaderboard = 'skipped';
      counts.anomalies_flagged = 0;
      skipped.push('ov_leaderboard');
    } else {
      counts.ov_leaderboard = 'error';
      counts.anomalies_flagged = 0;
      errors.ov_leaderboard = lb.reason;
    }

    const realms = await computeFeaturedRealms(db, dayIndex);
    const mapWorlds = await computeFeaturedMapWorlds(db, dayIndex);
    const replays = await computeFeaturedReplays(db, dayIndex);
    const packs = await computeFeaturedPacks(db, dayIndex);
    const gallery = await computeFeaturedGallery(db, dayIndex);

    const sections = [
      ['ov_realms', realms],
      ['ov_map_worlds', mapWorlds],
      ['ov_replays', replays],
      ['ov_packs', packs],
      ['ov_gallery', gallery]
    ];

    for (const [key, res] of sections) {
      if (res.status === 'ok') {
        counts[key] = res.items.length;
      } else if (res.status === 'skipped') {
        counts[key] = 'skipped';
        skipped.push(key);
      } else {
        counts[key] = 'error';
        errors[key] = res.reason;
      }
    }

    const showcasePayload = {
      version: 1,
      season,
      rotationDay: dayIndex,
      updatedAt: now,
      leaderboard: lb.rollup,
      featured: {
        realms: realms.items,
        mapWorlds: mapWorlds.items,
        replays: replays.items,
        packs: packs.items,
        gallery: gallery.items
      }
    };

    const anomaliesPayload = {
      version: 1,
      season,
      updatedAt: now,
      count: lb.anomalies.length,
      flagged: lb.anomalies
    };

    await upsertShowcaseSlot(db, SHOWCASE_SLOT, showcasePayload, now);
    await upsertShowcaseSlot(db, ANOMALIES_SLOT, anomaliesPayload, now);

    const errorKeys = Object.keys(errors);
    const runStatus = errorKeys.length === 0 ? 'ok' : 'partial';
    const runId = `cron_featured_${now}_${randomHex(4)}`;
    const summary = {
      season,
      rotationDay: dayIndex,
      counts,
      skipped,
      authMode: auth.mode,
      ...(errorKeys.length > 0 ? { errors } : {})
    };

    await db.prepare(
      `INSERT INTO ov_cron_runs (id, job, status, summary_json, ran_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(
      runId,
      'featured',
      runStatus,
      JSON.stringify(summary),
      now
    ).run();

    return jsonResponse(request, {
      ok: true,
      job: 'featured',
      status: runStatus,
      runId,
      ranAt: now,
      season,
      rotationDay: dayIndex,
      counts,
      skipped,
      anomaliesFlagged: lb.anomalies.length
    }, 200);
  } catch (err) {
    console.error('[api/cron/featured GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      job: 'featured',
      error: 'Internal server error'
    }, 500);
  }
}

export async function POST(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed; use GET' }, 405, { Allow: 'GET, OPTIONS' });
}

export async function PUT(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed; use GET' }, 405, { Allow: 'GET, OPTIONS' });
}

export async function DELETE(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed; use GET' }, 405, { Allow: 'GET, OPTIONS' });
}
