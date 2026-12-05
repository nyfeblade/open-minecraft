// Spacefast Cron Function: GET /api/cron/compact (daily)
// Compacts old realm deltas beyond each realm's compacted base_version checkpoint,
// prunes excess auto world snapshots (> 15 per world) including env.STORAGE objects,
// and trims ov_cron_runs history to the newest 90 entries.

const REALM_DELTA_SAFETY_WINDOW = 20; // Keep newest 20 compacted deltas per realm as rollback safety buffer
const MAX_SNAPSHOTS_PER_WORLD = 15;
const MAX_CRON_RUNS_HISTORY = 90;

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

function getStorage(context) {
  return context && context.env && context.env.STORAGE ? context.env.STORAGE : null;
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

async function compactRealmDeltas(db) {
  try {
    const realmsRes = await db.prepare(
      'SELECT id, base_version FROM ov_realms'
    ).all();
    const realms = extractRows(realmsRes);
    let totalPruned = 0;

    for (const realm of realms) {
      const baseVersion = Number(realm.base_version) || 0;
      if (baseVersion <= 1) continue;

      const deltaRes = await db.prepare(
        'SELECT seq FROM ov_realm_deltas WHERE realm_id = ? AND seq <= ? ORDER BY seq DESC'
      ).bind(realm.id, baseVersion).all();
      const deltas = extractRows(deltaRes);
      if (deltas.length <= REALM_DELTA_SAFETY_WINDOW) continue;

      const pruneTargets = deltas.slice(REALM_DELTA_SAFETY_WINDOW);
      const maxPruneSeq = Number(pruneTargets[0].seq);
      if (!Number.isFinite(maxPruneSeq)) continue;

      const delRes = await db.prepare(
        'DELETE FROM ov_realm_deltas WHERE realm_id = ? AND seq <= ?'
      ).bind(realm.id, maxPruneSeq).run();
      totalPruned += extractAffectedRows(delRes);
    }

    return { status: 'ok', count: totalPruned };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { status: 'skipped', reason: 'table_not_found' };
    }
    return {
      status: 'error',
      reason: String(err && err.message ? err.message : 'realm_compact_failed').slice(0, 160)
    };
  }
}

async function fetchSnapshotMetadata(db) {
  const queries = [
    'SELECT id, world_id, kind, storage_id, created_at FROM ov_world_snapshots ORDER BY created_at DESC',
    'SELECT id, world_id, kind, storage_key, created_at FROM ov_world_snapshots ORDER BY created_at DESC',
    'SELECT id, world_id, snapshot_type, storage_id, created_at FROM ov_world_snapshots ORDER BY created_at DESC',
    'SELECT id, world_id, kind, created_at FROM ov_world_snapshots ORDER BY created_at DESC'
  ];
  let lastErr = null;
  for (let i = 0; i < queries.length; i++) {
    try {
      const res = await db.prepare(queries[i]).all();
      return { status: 'ok', rows: extractRows(res) };
    } catch (err) {
      lastErr = err;
      if (isMissingTableError(err)) {
        return { status: 'skipped', reason: 'table_not_found' };
      }
      if (isMissingColumnError(err) && i + 1 < queries.length) {
        continue;
      }
      break;
    }
  }
  return {
    status: 'error',
    reason: String(lastErr && lastErr.message ? lastErr.message : 'snapshot_query_failed').slice(0, 160)
  };
}

async function compactWorldSnapshots(db, storage) {
  const fetched = await fetchSnapshotMetadata(db);
  if (fetched.status !== 'ok') {
    return fetched;
  }

  const byWorld = new Map();
  for (const row of fetched.rows) {
    const wid = String(row.world_id || '');
    if (!wid) continue;
    let list = byWorld.get(wid);
    if (!list) {
      list = [];
      byWorld.set(wid, list);
    }
    list.push(row);
  }

  let prunedCount = 0;
  let storageDeleted = 0;
  const storageErrors = [];

  for (const [, list] of byWorld.entries()) {
    if (list.length <= MAX_SNAPSHOTS_PER_WORLD) continue;

    // Sort newest first; prune oldest 'auto' snapshots until total <= MAX_SNAPSHOTS_PER_WORLD
    list.sort((a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0));
    const excess = list.length - MAX_SNAPSHOTS_PER_WORLD;

    const autoOldestFirst = list
      .filter((row) => {
        const kind = String(row.kind || row.snapshot_type || 'auto').trim().toLowerCase();
        return kind === 'auto';
      })
      .reverse();

    const toDelete = autoOldestFirst.slice(0, excess);
    const BATCH_SIZE = 20;
    for (let i = 0; i < toDelete.length; i += BATCH_SIZE) {
      const chunk = toDelete.slice(i, i + BATCH_SIZE);
      await Promise.all(chunk.map(async (snap) => {
        const storageKey = String(snap.storage_id || snap.storage_key || snap.object_key || '').trim();
        if (storageKey && storage && (typeof storage.delete === 'function' || typeof storage.remove === 'function')) {
          try {
            if (typeof storage.delete === 'function') {
              await storage.delete(storageKey);
            } else {
              await storage.remove(storageKey);
            }
            storageDeleted++;
          } catch (storageErr) {
            storageErrors.push(
              `${storageKey}: ${String(storageErr && storageErr.message ? storageErr.message : storageErr).slice(0, 80)}`
            );
          }
        }
        const delRes = await db.prepare('DELETE FROM ov_world_snapshots WHERE id = ?').bind(snap.id).run();
        prunedCount += Math.max(0, extractAffectedRows(delRes));
      }));
    }
  }

  return {
    status: 'ok',
    count: prunedCount,
    storageDeleted,
    storageErrors
  };
}

async function compactCronRunsHistory(db) {
  try {
    // Keep at most (MAX_CRON_RUNS_HISTORY - 1) prior rows so inserting this run's receipt stays <= 90 total
    const keepPrior = Math.max(0, MAX_CRON_RUNS_HISTORY - 1);
    const res = await db.prepare(
      'SELECT id, ran_at FROM ov_cron_runs ORDER BY ran_at DESC, id DESC'
    ).all();
    const rows = extractRows(res);
    if (rows.length <= keepPrior) {
      return { status: 'ok', count: 0 };
    }

    const toPrune = rows.slice(keepPrior);
    let pruned = 0;
    const BATCH_SIZE = 20;
    for (let i = 0; i < toPrune.length; i += BATCH_SIZE) {
      const chunk = toPrune.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        chunk.map((row) => db.prepare('DELETE FROM ov_cron_runs WHERE id = ?').bind(row.id).run())
      );
      for (let j = 0; j < results.length; j++) {
        pruned += extractAffectedRows(results[j]);
      }
    }
    return { status: 'ok', count: pruned };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { status: 'skipped', reason: 'table_not_found' };
    }
    return {
      status: 'error',
      reason: String(err && err.message ? err.message : 'cron_runs_compact_failed').slice(0, 160)
    };
  }
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildHeaders(request) });
}

export async function GET(request, context) {
  const auth = authorizeCronRequest(request, context);
  if (!auth.ok) {
    return jsonResponse(request, { ok: false, job: 'compact', error: auth.error }, auth.status);
  }

  const db = getDb(context);
  const storage = getStorage(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      job: 'compact',
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  try {
    await ensureCronSchema(db);

    const counts = {};
    const skipped = [];
    const errors = {};

    const realmResult = await compactRealmDeltas(db);
    if (realmResult.status === 'ok') {
      counts.ov_realm_deltas = realmResult.count;
    } else if (realmResult.status === 'skipped') {
      counts.ov_realm_deltas = 'skipped';
      skipped.push('ov_realm_deltas');
    } else {
      counts.ov_realm_deltas = 'error';
      errors.ov_realm_deltas = realmResult.reason;
    }

    const snapResult = await compactWorldSnapshots(db, storage);
    if (snapResult.status === 'ok') {
      counts.ov_world_snapshots = snapResult.count;
      counts.storage_objects_deleted = snapResult.storageDeleted;
      if (snapResult.storageErrors.length > 0) {
        errors.storage_warnings = snapResult.storageErrors.slice(0, 10);
      }
    } else if (snapResult.status === 'skipped') {
      counts.ov_world_snapshots = 'skipped';
      counts.storage_objects_deleted = 0;
      skipped.push('ov_world_snapshots');
    } else {
      counts.ov_world_snapshots = 'error';
      counts.storage_objects_deleted = 0;
      errors.ov_world_snapshots = snapResult.reason;
    }

    const cronHistoryResult = await compactCronRunsHistory(db);
    if (cronHistoryResult.status === 'ok') {
      counts.ov_cron_runs = cronHistoryResult.count;
    } else if (cronHistoryResult.status === 'skipped') {
      counts.ov_cron_runs = 'skipped';
      skipped.push('ov_cron_runs');
    } else {
      counts.ov_cron_runs = 'error';
      errors.ov_cron_runs = cronHistoryResult.reason;
    }

    const errorKeys = Object.keys(errors);
    const runStatus = errorKeys.length === 0 ? 'ok' : 'partial';
    const runId = `cron_compact_${now}_${randomHex(4)}`;
    const summary = {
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
      'compact',
      runStatus,
      JSON.stringify(summary),
      now
    ).run();

    return jsonResponse(request, {
      ok: true,
      job: 'compact',
      status: runStatus,
      runId,
      ranAt: now,
      counts,
      skipped
    }, 200);
  } catch (err) {
    console.error('[api/cron/compact GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      job: 'compact',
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
