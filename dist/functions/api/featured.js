// Spacefast Function: GET /api/featured
// Public read-only cached endpoint serving the precomputed featured community showcase
// and seasonal leaderboard rollup from ov_featured_showcase.

const SHOWCASE_SLOT = 'showcase';
const PUBLIC_CACHE_HEADER = 'public, max-age=300';

const PRODUCTION_ALLOWED_ORIGINS = new Set([
  'https://openvoxel.space.fast'
]);

const BASE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), payment=()'
};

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

function buildHeaders(request, cacheControl, extraHeaders = null) {
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...BASE_SECURITY_HEADERS,
    'Cache-Control': cacheControl,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
    ...(extraHeaders || {})
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(request, payload, status = 200, cacheControl = PUBLIC_CACHE_HEADER, extraHeaders = null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: buildHeaders(request, cacheControl, extraHeaders)
  });
}

function getDb(context) {
  return context && context.env && context.env.DB ? context.env.DB : null;
}

function computeSeasonLabel(nowMs) {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const quarter = Math.floor(d.getUTCMonth() / 3) + 1;
  return `${year}-Q${quarter}`;
}

function buildEmptyShowcase(now) {
  return {
    version: 1,
    season: computeSeasonLabel(now),
    rotationDay: Math.floor(now / (24 * 60 * 60 * 1000)),
    updatedAt: 0,
    leaderboard: {
      topByXp: [],
      topByBlocksPlaced: [],
      topByMobsDefeated: [],
      topByAchievements: [],
      totalPlayers: 0,
      anomalyCount: 0
    },
    featured: {
      realms: [],
      mapWorlds: [],
      replays: [],
      packs: [],
      gallery: []
    }
  };
}

function isMissingTableError(err) {
  const msg = String(err && err.message ? err.message : err || '');
  const code = String(err && err.code ? err.code : '');
  return (
    code === 'ER_NO_SUCH_TABLE' ||
    /doesn't exist|no such table|unknown table|table .* not found/i.test(msg)
  );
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

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildHeaders(request, 'no-store') });
}

export async function GET(request, context) {
  const db = getDb(context);
  const now = Date.now();

  if (!db) {
    return jsonResponse(request, {
      ok: true,
      dbAvailable: false,
      generated: false,
      ...buildEmptyShowcase(now),
      serverTime: now
    }, 200, PUBLIC_CACHE_HEADER);
  }

  try {
    let row = null;
    try {
      row = await db.prepare(
        'SELECT slot, payload_json, updated_at FROM ov_featured_showcase WHERE slot = ?'
      ).bind(SHOWCASE_SLOT).first();
    } catch (err) {
      if (!isMissingTableError(err)) {
        throw err;
      }
      row = null;
    }

    if (!row || !row.payload_json) {
      return jsonResponse(request, {
        ok: true,
        dbAvailable: true,
        generated: false,
        ...buildEmptyShowcase(now),
        serverTime: now
      }, 200, PUBLIC_CACHE_HEADER);
    }

    const parsed = safeJsonParse(row.payload_json, null);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse(request, {
        ok: true,
        dbAvailable: true,
        generated: false,
        ...buildEmptyShowcase(now),
        serverTime: now
      }, 200, PUBLIC_CACHE_HEADER);
    }

    const empty = buildEmptyShowcase(now);
    const payload = {
      ok: true,
      dbAvailable: true,
      generated: true,
      version: Number(parsed.version) || 1,
      season: typeof parsed.season === 'string' && parsed.season ? parsed.season : empty.season,
      rotationDay: Number.isFinite(Number(parsed.rotationDay)) ? Number(parsed.rotationDay) : empty.rotationDay,
      updatedAt: Number(row.updated_at || parsed.updatedAt) || 0,
      leaderboard: {
        ...empty.leaderboard,
        ...(parsed.leaderboard && typeof parsed.leaderboard === 'object' && !Array.isArray(parsed.leaderboard) ? parsed.leaderboard : {})
      },
      featured: {
        ...empty.featured,
        ...(parsed.featured && typeof parsed.featured === 'object' && !Array.isArray(parsed.featured) ? parsed.featured : {})
      },
      serverTime: now
    };

    return jsonResponse(request, payload, 200, PUBLIC_CACHE_HEADER);
  } catch (err) {
    console.error('[api/featured GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500, 'no-store');
  }
}

export async function POST(request) {
  return jsonResponse(request, { ok: false, error: 'Read-only endpoint; use GET /api/featured' }, 405, 'no-store', { Allow: 'GET, OPTIONS' });
}

export async function PUT(request) {
  return jsonResponse(request, { ok: false, error: 'Read-only endpoint; use GET /api/featured' }, 405, 'no-store', { Allow: 'GET, OPTIONS' });
}

export async function DELETE(request) {
  return jsonResponse(request, { ok: false, error: 'Read-only endpoint; use GET /api/featured' }, 405, 'no-store', { Allow: 'GET, OPTIONS' });
}
