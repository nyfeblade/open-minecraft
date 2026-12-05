// Spacefast Cron Function: GET /api/cron/cleanup (hourly)
// Purges expired sessions, stale rooms/signals, expired invites, stale presence heartbeats,
// expired/revoked visit links, and stale live map pins. Logs receipt in ov_cron_runs.

const ROOM_IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const SIGNAL_IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const PRESENCE_STALE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const VISIT_LINK_GRACE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days past expiry/revocation
const MAP_PIN_STALE_TTL_MS = 5 * 60 * 1000; // 5 minutes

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

function extractAffectedRows(res) {
  if (!res || typeof res !== 'object') return 0;
  if (res.meta && typeof res.meta.changes === 'number') return res.meta.changes;
  if (res.meta && typeof res.meta.affectedRows === 'number') return res.meta.affectedRows;
  if (typeof res.changes === 'number') return res.changes;
  if (typeof res.affectedRows === 'number') return res.affectedRows;
  return 0;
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

async function ensureCronSchema(db) {
  if (initializedDbs.has(db)) return;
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

async function runTableCleanup(db, candidates) {
  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    const { sql, params } = candidates[i];
    try {
      const stmt = db.prepare(sql);
      const res = params && params.length > 0 ? await stmt.bind(...params).run() : await stmt.run();
      return { status: 'ok', count: extractAffectedRows(res) };
    } catch (err) {
      lastErr = err;
      if (isMissingTableError(err)) {
        return { status: 'skipped', reason: 'table_not_found' };
      }
      if (isMissingColumnError(err) && i + 1 < candidates.length) {
        continue;
      }
      break;
    }
  }
  return {
    status: 'error',
    reason: String(lastErr && lastErr.message ? lastErr.message : 'cleanup_failed').slice(0, 160)
  };
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildHeaders(request) });
}

export async function GET(request, context) {
  const auth = authorizeCronRequest(request, context);
  if (!auth.ok) {
    return jsonResponse(request, { ok: false, job: 'cleanup', error: auth.error }, auth.status);
  }

  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      job: 'cleanup',
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  try {
    await ensureCronSchema(db);

    const roomCutoff = now - ROOM_IDLE_TTL_MS;
    const signalCutoff = now - SIGNAL_IDLE_TTL_MS;
    const presenceCutoff = now - PRESENCE_STALE_TTL_MS;
    const visitLinkCutoff = now - VISIT_LINK_GRACE_TTL_MS;
    const mapPinCutoff = now - MAP_PIN_STALE_TTL_MS;

    const tasks = [
      {
        key: 'ov_sessions',
        candidates: [
          { sql: 'DELETE FROM ov_sessions WHERE expires_at < ?', params: [now] }
        ]
      },
      {
        key: 'ov_rooms',
        candidates: [
          { sql: 'DELETE FROM ov_rooms WHERE updated_at < ?', params: [roomCutoff] }
        ]
      },
      {
        key: 'ov_room_signals',
        candidates: [
          { sql: 'DELETE FROM ov_room_signals WHERE created_at < ?', params: [signalCutoff] }
        ]
      },
      {
        key: 'ov_signals',
        candidates: [
          { sql: 'DELETE FROM ov_signals WHERE created_at < ?', params: [signalCutoff] }
        ]
      },
      {
        key: 'ov_relay_events',
        candidates: [
          { sql: 'DELETE FROM ov_relay_events WHERE created_at < ?', params: [signalCutoff] }
        ]
      },
      {
        key: 'ov_world_invites',
        candidates: [
          { sql: 'DELETE FROM ov_world_invites WHERE expires_at > 0 AND expires_at < ?', params: [now] },
          { sql: 'DELETE FROM ov_world_invites WHERE expires_at < ?', params: [now] }
        ]
      },
      {
        key: 'ov_presence',
        candidates: [
          { sql: "UPDATE ov_presence SET status = 'offline' WHERE status != 'offline' AND updated_at < ?", params: [presenceCutoff] },
          { sql: "UPDATE ov_presence SET status = 'offline' WHERE status != 'offline' AND last_seen_at < ?", params: [presenceCutoff] },
          { sql: "UPDATE ov_presence SET status = 'offline' WHERE status != 'offline' AND heartbeat_at < ?", params: [presenceCutoff] }
        ]
      },
      {
        key: 'ov_visit_links',
        candidates: [
          {
            sql: 'DELETE FROM ov_visit_links WHERE (expires_at > 0 AND expires_at < ?) OR (revoked = 1 AND created_at < ?)',
            params: [visitLinkCutoff, visitLinkCutoff]
          },
          {
            sql: 'DELETE FROM ov_visit_links WHERE (expires_at > 0 AND expires_at < ?) OR (revoked = 1 AND updated_at < ?)',
            params: [visitLinkCutoff, visitLinkCutoff]
          },
          {
            sql: 'DELETE FROM ov_visit_links WHERE expires_at > 0 AND expires_at < ?',
            params: [visitLinkCutoff]
          }
        ]
      },
      {
        key: 'ov_map_pins',
        candidates: [
          { sql: 'DELETE FROM ov_map_pins WHERE updated_at < ?', params: [mapPinCutoff] },
          { sql: 'DELETE FROM ov_map_pins WHERE created_at < ?', params: [mapPinCutoff] }
        ]
      }
    ];

    const counts = {};
    const skipped = [];
    const errors = {};
    let totalAffected = 0;

    for (const task of tasks) {
      const result = await runTableCleanup(db, task.candidates);
      if (result.status === 'ok') {
        counts[task.key] = result.count;
        totalAffected += result.count;
      } else if (result.status === 'skipped') {
        counts[task.key] = 'skipped';
        skipped.push(task.key);
      } else {
        counts[task.key] = 'error';
        errors[task.key] = result.reason;
      }
    }

    const errorKeys = Object.keys(errors);
    const runStatus = errorKeys.length === 0 ? 'ok' : 'partial';
    const runId = `cron_cleanup_${now}_${randomHex(4)}`;
    const summary = {
      counts,
      skipped,
      totalAffected,
      authMode: auth.mode,
      ...(errorKeys.length > 0 ? { errors } : {})
    };

    await db.prepare(
      `INSERT INTO ov_cron_runs (id, job, status, summary_json, ran_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(
      runId,
      'cleanup',
      runStatus,
      JSON.stringify(summary),
      now
    ).run();

    return jsonResponse(request, {
      ok: true,
      job: 'cleanup',
      status: runStatus,
      runId,
      ranAt: now,
      counts,
      skipped,
      totalAffected
    }, 200);
  } catch (err) {
    console.error('[api/cron/cleanup GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      job: 'cleanup',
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
