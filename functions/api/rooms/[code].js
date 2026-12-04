// Spacefast Function: /api/rooms/:code
// Handles room lookup, WebRTC signaling exchange, HTTP relay fallback events, heartbeats, and leave/close.

const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const SIGNAL_TTL_MS = 5 * 60 * 1000; // 5 minutes
const RELAY_TTL_MS = 2 * 60 * 1000; // 2 minutes
const PEER_STALE_MS = 90 * 1000; // 90 seconds (3x 30s heartbeat)
const DEFAULT_MAX_PLAYERS = 8;
const MAX_ALLOWED_PLAYERS = 32;
const VALID_DIMENSIONS = new Set(['overworld', 'nether', 'end']);
const VALID_MODES = new Set([
  'survival',
  'creative',
  'spleef',
  'build_battle',
  'skywars',
  'adventure',
  'spectator',
  'hardcore'
]);
const VALID_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice', 'peer_join', 'peer_leave', 'renegotiate']);
const MAX_RELAY_BATCH = 20;
const MAX_RELAY_EVENT_BYTES = 16384; // 16 KB per event
const MAX_SIGNAL_PAYLOAD_BYTES = 65536; // 64 KB per signal
const MAX_BODY_BYTES = 262144; // 256 KB request body cap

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
let lastRelayId = 0;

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
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Room-Token',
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

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function randomBytes(len) {
  if (typeof crypto === 'undefined' || !crypto || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Cryptographic RNG unavailable');
  }
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function generateRoomToken() {
  return `rt_${bytesToHex(randomBytes(32))}`;
}

function extractRoomToken(request, body, url) {
  if (request && request.headers) {
    const hdr = request.headers.get('X-Room-Token') || request.headers.get('x-room-token');
    if (hdr && typeof hdr === 'string' && hdr.trim()) return hdr.trim().slice(0, 128);
  }
  if (body && typeof body === 'object') {
    const raw = body.roomToken || body.token || body.hostToken || body.peerToken;
    if (raw && typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 128);
  }
  if (url) {
    const q = url.searchParams.get('token') || url.searchParams.get('roomToken');
    if (q && q.trim()) return q.trim().slice(0, 128);
  }
  return '';
}

async function verifyPeerToken(players, peerId, rawToken) {
  if (!peerId || !rawToken) return false;
  const entry = players.find((p) => p && p.peerId === peerId);
  if (!entry || typeof entry.tokenHash !== 'string' || !entry.tokenHash) return false;
  const providedHash = await sha256Hex(rawToken);
  return constantTimeEqual(entry.tokenHash, providedHash);
}

function extractRoomCode(request, context) {
  let raw = context && context.params && context.params.code ? context.params.code : '';
  if (!raw) {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split('/').filter(Boolean);
      raw = parts[parts.length - 1] || '';
    } catch (_) {
      raw = '';
    }
  }
  const code = String(raw).trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) return null;
  return code;
}

function cleanString(value, fallback, maxLen) {
  const s = String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function normalizeDimension(dim) {
  const d = String(dim == null ? 'overworld' : dim).trim().toLowerCase();
  return VALID_DIMENSIONS.has(d) ? d : 'overworld';
}

function normalizeGameMode(mode) {
  const m = String(mode == null ? 'survival' : mode).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return VALID_MODES.has(m) ? m : 'survival';
}

function normalizeWorldMode(mode, fallbackGameMode) {
  if (mode == null || String(mode).trim() === '') {
    return fallbackGameMode || 'survival';
  }
  const m = String(mode).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 32);
  return m || fallbackGameMode || 'survival';
}

function normalizeSkinId(skin) {
  if (typeof skin !== 'string') return 'steve';
  const trimmed = skin.trim();
  if (!trimmed) return 'steve';
  if (/^data:/i.test(trimmed)) return 'custom';
  return trimmed.toLowerCase().slice(0, 32) || 'steve';
}

function normalizeMaxPlayers(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 2) return DEFAULT_MAX_PLAYERS;
  return Math.min(MAX_ALLOWED_PLAYERS, Math.floor(n));
}

function makeSignalId(now) {
  return `sig_${now}_${bytesToHex(randomBytes(6))}`;
}

function nextRelayEventId(now) {
  const randByte = randomBytes(2);
  const jitter = ((randByte[0] << 8) | randByte[1]) % 500;
  const candidate = now * 1000 + jitter;
  lastRelayId = candidate > lastRelayId ? candidate : lastRelayId + 1;
  return lastRelayId;
}

function safeJsonParse(raw, fallback) {
  if (raw == null) return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function parsePlayersWithStats(rawJson, now) {
  const parsed = safeJsonParse(rawJson, []);
  if (!Array.isArray(parsed)) return { players: [], stalePruned: 0 };
  const cutoff = now - PEER_STALE_MS;
  const active = parsed.filter((p) => {
    if (!p || typeof p.peerId !== 'string') return false;
    if (p.role === 'host') return true;
    const seen = typeof p.lastSeenAt === 'number' ? p.lastSeenAt : 0;
    return seen >= cutoff;
  });
  return { players: active, stalePruned: Math.max(0, parsed.length - active.length) };
}

function parsePlayers(rawJson, now) {
  return parsePlayersWithStats(rawJson, now).players;
}

function computePlayerCount(row, players, stalePruned) {
  const stored = Number(row && row.player_count);
  if (Number.isFinite(stored) && stored > 0) {
    return Math.max(1, stored - stalePruned);
  }
  return Math.max(1, players.length);
}

function upsertPlayer(players, entry, now) {
  const out = players.slice();
  const idx = out.findIndex((p) => p.peerId === entry.peerId);
  if (idx >= 0) {
    const prev = out[idx];
    out[idx] = {
      peerId: prev.peerId,
      name: entry.name || prev.name,
      skin: entry.skin || prev.skin || 'steve',
      role: entry.role || prev.role || 'guest',
      dimension: entry.dimension || prev.dimension || 'overworld',
      joinedAt: prev.joinedAt || entry.joinedAt || now,
      lastSeenAt: now,
      tokenHash: entry.tokenHash || prev.tokenHash || ''
    };
  } else {
    out.push({
      peerId: entry.peerId,
      name: entry.name || 'Player',
      skin: entry.skin || 'steve',
      role: entry.role || 'guest',
      dimension: entry.dimension || 'overworld',
      joinedAt: entry.joinedAt || now,
      lastSeenAt: now,
      tokenHash: entry.tokenHash || ''
    });
  }
  return out;
}

function sanitizePlayersList(players) {
  return players.map((p) => ({
    peerId: p.peerId,
    name: p.name,
    skin: p.skin,
    role: p.role,
    dimension: p.dimension || 'overworld',
    joinedAt: p.joinedAt
  }));
}

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_rooms (
      code VARCHAR(8) NOT NULL,
      host_id VARCHAR(64) NOT NULL,
      host_name VARCHAR(64) NOT NULL,
      seed VARCHAR(64) NOT NULL,
      world_mode VARCHAR(32) NOT NULL DEFAULT 'survival',
      game_mode VARCHAR(32) NOT NULL DEFAULT 'survival',
      dimension VARCHAR(32) NOT NULL DEFAULT 'overworld',
      world_name VARCHAR(96) NOT NULL DEFAULT 'OpenVoxel World',
      is_public TINYINT NOT NULL DEFAULT 0,
      player_count INT NOT NULL DEFAULT 1,
      max_players INT NOT NULL DEFAULT 8,
      players_json LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (code),
      INDEX idx_ov_rooms_updated (updated_at),
      INDEX idx_ov_rooms_public (is_public, updated_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_signals (
      id VARCHAR(64) NOT NULL,
      room_code VARCHAR(8) NOT NULL,
      from_peer VARCHAR(64) NOT NULL,
      to_peer VARCHAR(64) NOT NULL,
      sig_type VARCHAR(24) NOT NULL,
      payload LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_signals_target (room_code, to_peer, created_at),
      INDEX idx_ov_signals_created (created_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_relay_events (
      id BIGINT NOT NULL,
      room_code VARCHAR(8) NOT NULL,
      from_peer VARCHAR(64) NOT NULL,
      to_peer VARCHAR(64) NOT NULL DEFAULT '',
      evt_type VARCHAR(32) NOT NULL,
      payload LONGTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_relay_room_id (room_code, id),
      INDEX idx_ov_relay_created (created_at)
    )`
  ).run();

  initializedDbs.add(db);
}

async function cleanupExpired(db, now) {
  const roomCutoff = now - ROOM_TTL_MS;
  const signalCutoff = now - SIGNAL_TTL_MS;
  const relayCutoff = now - RELAY_TTL_MS;

  await db.prepare('DELETE FROM ov_rooms WHERE updated_at < ?').bind(roomCutoff).run();
  await db.prepare('DELETE FROM ov_signals WHERE created_at < ?').bind(signalCutoff).run();
  await db.prepare('DELETE FROM ov_relay_events WHERE created_at < ?').bind(relayCutoff).run();
}

async function loadActiveRoom(db, code, now) {
  const row = await db.prepare(
    `SELECT code, host_id, host_name, seed, world_mode, game_mode, dimension, world_name, is_public, player_count, max_players, players_json, created_at, updated_at
     FROM ov_rooms
     WHERE code = ?`
  ).bind(code).first();

  if (!row) return null;
  if (Number(row.updated_at) < now - ROOM_TTL_MS) {
    await db.prepare('DELETE FROM ov_rooms WHERE code = ?').bind(code).run();
    await db.prepare('DELETE FROM ov_signals WHERE room_code = ?').bind(code).run();
    await db.prepare('DELETE FROM ov_relay_events WHERE room_code = ?').bind(code).run();
    return null;
  }
  return row;
}

function serializeRoom(row, players, explicitCount) {
  const maxPlayers = normalizeMaxPlayers(row.max_players);
  const gameMode = row.game_mode || normalizeGameMode(row.world_mode);
  const worldMode = row.world_mode || gameMode;
  const playerCount = explicitCount !== undefined ? explicitCount : players.length;
  return {
    code: row.code,
    seed: row.seed,
    worldMode,
    gameMode,
    dimension: row.dimension,
    worldName: row.world_name,
    hostId: row.host_id,
    hostName: row.host_name,
    isPublic: Boolean(Number(row.is_public)),
    playerCount,
    maxPlayers,
    players: sanitizePlayersList(players),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  };
}

async function performGuestLeave(db, row, code, peerId, now) {
  const currentPlayers = parsePlayers(row.players_json, now);
  const departing = currentPlayers.find((p) => p.peerId === peerId) || null;
  const remaining = currentPlayers.filter((p) => p.peerId !== peerId);

  await db.prepare(
    'UPDATE ov_rooms SET player_count = ?, players_json = ?, updated_at = ? WHERE code = ?'
  ).bind(remaining.length, JSON.stringify(remaining), now, code).run();

  await db.prepare(
    'DELETE FROM ov_signals WHERE room_code = ? AND to_peer = ?'
  ).bind(code, peerId).run();

  const leaveSigId = makeSignalId(now);
  await db.prepare(
    `INSERT INTO ov_signals (id, room_code, from_peer, to_peer, sig_type, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    leaveSigId,
    code,
    peerId,
    row.host_id,
    'peer_leave',
    JSON.stringify({ peerId, name: departing ? departing.name : 'Player' }),
    now
  ).run();

  const leaveRelayId = nextRelayEventId(now);
  await db.prepare(
    `INSERT INTO ov_relay_events (id, room_code, from_peer, to_peer, evt_type, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    leaveRelayId,
    code,
    peerId,
    '',
    'leave',
    JSON.stringify({
      type: 'leave',
      from: peerId,
      name: departing ? departing.name : 'Player',
      role: 'guest'
    }),
    now
  ).run();

  return { departing, remaining };
}

async function closeRoomAndCleanup(db, code) {
  await db.prepare('DELETE FROM ov_rooms WHERE code = ?').bind(code).run();
  await db.prepare('DELETE FROM ov_signals WHERE room_code = ?').bind(code).run();
  await db.prepare('DELETE FROM ov_relay_events WHERE room_code = ?').bind(code).run();
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }

  const code = extractRoomCode(request, context);
  if (!code) {
    return jsonResponse(request, { ok: false, error: 'Invalid room code' }, 400);
  }

  const now = Date.now();
  try {
    await ensureSchema(db);
    await cleanupExpired(db, now);

    const row = await loadActiveRoom(db, code, now);
    if (!row) {
      return jsonResponse(request, { ok: false, error: 'Room not found or expired', code }, 404);
    }

    const url = new URL(request.url);
    const peerId = cleanString(url.searchParams.get('peerId'), '', 64);
    const sinceRaw = Number(url.searchParams.get('since') || 0);
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0;
    const consumeSignals = url.searchParams.get('consume') !== '0';
    const rawToken = extractRoomToken(request, null, url);

    const { players, stalePruned } = parsePlayersWithStats(row.players_json, now);
    const effectiveCount = computePlayerCount(row, players, stalePruned);

    // If peerId is provided, verify its room token before reading/consuming signals or relay events
    const signals = [];
    const relayEvents = [];
    let latestEventId = since >= 1e14 ? since : 0;

    if (peerId) {
      const authed = await verifyPeerToken(players, peerId, rawToken);
      if (!authed) {
        return jsonResponse(request, {
          ok: false,
          error: 'Valid room token required to poll signals or relay events',
          code
        }, 401);
      }

      const sigRes = await db.prepare(
        `SELECT id, from_peer, to_peer, sig_type, payload, created_at
         FROM ov_signals
         WHERE room_code = ? AND to_peer = ?
         ORDER BY created_at ASC
         LIMIT 64`
      ).bind(code, peerId).all();

      const sigRows = Array.isArray(sigRes && sigRes.results) ? sigRes.results : (Array.isArray(sigRes) ? sigRes : []);
      for (const s of sigRows) {
        signals.push({
          id: s.id,
          fromPeerId: s.from_peer,
          toPeerId: s.to_peer,
          type: s.sig_type,
          payload: safeJsonParse(s.payload, null),
          createdAt: Number(s.created_at)
        });
        if (consumeSignals) {
          await db.prepare('DELETE FROM ov_signals WHERE id = ?').bind(s.id).run();
        }
      }

      let relayRes;
      if (since > 0 && since < 1e14) {
        relayRes = await db.prepare(
          `SELECT id, from_peer, to_peer, evt_type, payload, created_at
           FROM ov_relay_events
           WHERE room_code = ? AND created_at > ?
           ORDER BY id ASC
           LIMIT 100`
        ).bind(code, since).all();
      } else if (since >= 1e14) {
        relayRes = await db.prepare(
          `SELECT id, from_peer, to_peer, evt_type, payload, created_at
           FROM ov_relay_events
           WHERE room_code = ? AND id > ?
           ORDER BY id ASC
           LIMIT 100`
        ).bind(code, since).all();
      } else {
        relayRes = await db.prepare(
          `SELECT id, from_peer, to_peer, evt_type, payload, created_at
           FROM ov_relay_events
           WHERE room_code = ?
           ORDER BY id ASC
           LIMIT 100`
        ).bind(code).all();
      }

      const relayRows = Array.isArray(relayRes && relayRes.results)
        ? relayRes.results
        : (Array.isArray(relayRes) ? relayRes : []);

      for (const r of relayRows) {
        const idNum = Number(r.id);
        if (idNum > latestEventId) latestEventId = idNum;
        if (r.from_peer === peerId) continue;
        if (r.to_peer && r.to_peer !== peerId) continue;
        relayEvents.push({
          id: idNum,
          fromPeerId: r.from_peer,
          toPeerId: r.to_peer || '',
          type: r.evt_type,
          payload: safeJsonParse(r.payload, null),
          createdAt: Number(r.created_at)
        });
      }
    }

    const roomMeta = serializeRoom(row, players, effectiveCount);
    return jsonResponse(request, {
      ok: true,
      ...roomMeta,
      signals,
      relayEvents,
      latestEventId,
      serverTime: now
    });
  } catch (err) {
    console.error('[api/rooms/:code GET]', err && err.message ? err.message : err);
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
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }

  const code = extractRoomCode(request, context);
  if (!code) {
    return jsonResponse(request, { ok: false, error: 'Invalid room code' }, 400);
  }

  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body;
  try {
    const text = await request.text();
    if (text && text.length > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    body = text && text.trim() ? JSON.parse(text) : null;
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(request, { ok: false, error: 'Request body must be a JSON object' }, 400);
  }

  const action = cleanString(body.action, '', 24).toLowerCase();
  if (!action) {
    return jsonResponse(request, { ok: false, error: 'Missing action field' }, 400);
  }

  const url = new URL(request.url);
  const rawToken = extractRoomToken(request, body, url);
  const now = Date.now();
  try {
    await ensureSchema(db);
    await cleanupExpired(db, now);

    const row = await loadActiveRoom(db, code, now);
    if (!row) {
      return jsonResponse(request, { ok: false, error: 'Room not found or expired', code }, 404);
    }

    // -------------------------------------------------------------------------
    // Action: join — guest registers and receives a secret peerToken
    // -------------------------------------------------------------------------
    if (action === 'join') {
      const peerId = cleanString(body.peerId || body.fromPeerId, '', 64);
      if (!peerId) {
        return jsonResponse(request, { ok: false, error: 'join requires peerId' }, 400);
      }
      const name = cleanString(body.name || body.playerName, 'Player', 48);
      const skin = normalizeSkinId(body.skin);
      const dimension = normalizeDimension(body.dimension || row.dimension);
      const maxPlayers = normalizeMaxPlayers(row.max_players);

      const currentPlayers = parsePlayers(row.players_json, now);
      const existingEntry = currentPlayers.find((p) => p.peerId === peerId) || null;

      // Prevent hijacking the host or an already-connected peerId
      if (peerId === row.host_id) {
        const isValidHost = await verifyPeerToken(currentPlayers, row.host_id, rawToken);
        if (!isValidHost) {
          return jsonResponse(request, { ok: false, error: 'Cannot join with the host peerId without host token' }, 403);
        }
      } else if (existingEntry) {
        const isSamePeer = await verifyPeerToken(currentPlayers, peerId, rawToken);
        if (!isSamePeer) {
          return jsonResponse(request, { ok: false, error: 'Peer ID is already in use in this room' }, 409);
        }
      }

      if (!existingEntry && currentPlayers.length >= maxPlayers) {
        return jsonResponse(request, {
          ok: false,
          error: 'Room is full',
          full: true,
          code,
          playerCount: currentPlayers.length,
          maxPlayers
        }, 409);
      }

      const role = peerId === row.host_id ? 'host' : 'guest';
      let issuedToken = rawToken;
      let tokenHash = existingEntry ? existingEntry.tokenHash : '';
      if (!existingEntry) {
        issuedToken = generateRoomToken();
        tokenHash = await sha256Hex(issuedToken);
      }

      const updatedPlayers = upsertPlayer(currentPlayers, {
        peerId,
        name,
        skin,
        role,
        dimension,
        joinedAt: now,
        tokenHash
      }, now);

      await db.prepare(
        'UPDATE ov_rooms SET player_count = ?, players_json = ?, updated_at = ? WHERE code = ?'
      ).bind(updatedPlayers.length, JSON.stringify(updatedPlayers), now, code).run();

      // Notify host via signaling table so host automatically opens an RTCPeerConnection offer
      let joinSignalId = null;
      if (peerId !== row.host_id) {
        joinSignalId = makeSignalId(now);
        const signalPayload = JSON.stringify({
          peerId,
          name,
          skin,
          dimension,
          joinedAt: now
        });
        await db.prepare(
          `INSERT INTO ov_signals (id, room_code, from_peer, to_peer, sig_type, payload, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).bind(joinSignalId, code, peerId, row.host_id, 'peer_join', signalPayload, now).run();
      }

      const roomMeta = serializeRoom(row, updatedPlayers);
      return jsonResponse(request, {
        ok: true,
        action: 'join',
        peerToken: issuedToken,
        signalId: joinSignalId,
        ...roomMeta,
        serverTime: now
      });
    }

    // -------------------------------------------------------------------------
    // Action: signal — store WebRTC offer/answer/ice signaling payload
    // -------------------------------------------------------------------------
    if (action === 'signal') {
      const fromPeerId = cleanString(body.fromPeerId || body.peerId, '', 64);
      const toPeerId = cleanString(body.toPeerId, '', 64);
      const sigType = cleanString(body.type || body.sigType, '', 24).toLowerCase();

      if (!fromPeerId || !toPeerId || !sigType) {
        return jsonResponse(request, { ok: false, error: 'signal requires fromPeerId, toPeerId, and type' }, 400);
      }
      if (!VALID_SIGNAL_TYPES.has(sigType)) {
        return jsonResponse(request, { ok: false, error: `Unsupported signal type: ${sigType}` }, 400);
      }

      const currentPlayers = parsePlayers(row.players_json, now);
      const authed = await verifyPeerToken(currentPlayers, fromPeerId, rawToken);
      if (!authed) {
        return jsonResponse(request, { ok: false, error: 'Valid room token required to send signals' }, 403);
      }

      const payloadStr = JSON.stringify(body.payload !== undefined ? body.payload : null);
      if (payloadStr.length > MAX_SIGNAL_PAYLOAD_BYTES) {
        return jsonResponse(request, { ok: false, error: 'Signal payload exceeds size limit' }, 413);
      }

      const id = makeSignalId(now);
      await db.prepare(
        `INSERT INTO ov_signals (id, room_code, from_peer, to_peer, sig_type, payload, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, code, fromPeerId, toPeerId, sigType, payloadStr, now).run();

      await db.prepare('UPDATE ov_rooms SET updated_at = ? WHERE code = ?').bind(now, code).run();

      return jsonResponse(request, {
        ok: true,
        action: 'signal',
        id,
        code,
        fromPeerId,
        toPeerId,
        type: sigType,
        serverTime: now
      });
    }

    // -------------------------------------------------------------------------
    // Action: relay — store HTTP-relay fallback gameplay events (single or batch)
    // -------------------------------------------------------------------------
    if (action === 'relay') {
      const fromPeerId = cleanString(body.fromPeerId || body.peerId, '', 64);
      if (!fromPeerId) {
        return jsonResponse(request, { ok: false, error: 'relay requires fromPeerId' }, 400);
      }

      const currentPlayers = parsePlayers(row.players_json, now);
      const authed = await verifyPeerToken(currentPlayers, fromPeerId, rawToken);
      if (!authed) {
        return jsonResponse(request, { ok: false, error: 'Valid room token required to relay events' }, 403);
      }

      const incoming = Array.isArray(body.events)
        ? body.events.slice(0, MAX_RELAY_BATCH)
        : [{
            type: body.type || body.eventType || 'event',
            toPeerId: body.toPeerId || '',
            payload: body.payload !== undefined ? body.payload : null
          }];

      const ids = [];
      let latestEventId = 0;

      for (const item of incoming) {
        if (!item || typeof item !== 'object') continue;
        const evtType = cleanString(item.type || item.eventType, 'event', 32);
        const toPeer = cleanString(item.toPeerId || item.to, '', 64);
        const payloadStr = JSON.stringify(item.payload !== undefined ? item.payload : null);
        if (payloadStr.length > MAX_RELAY_EVENT_BYTES) {
          continue;
        }
        const eventId = nextRelayEventId(now);
        await db.prepare(
          `INSERT INTO ov_relay_events (id, room_code, from_peer, to_peer, evt_type, payload, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).bind(eventId, code, fromPeerId, toPeer, evtType, payloadStr, now).run();
        ids.push(eventId);
        if (eventId > latestEventId) latestEventId = eventId;
      }

      await db.prepare('UPDATE ov_rooms SET updated_at = ? WHERE code = ?').bind(now, code).run();

      return jsonResponse(request, {
        ok: true,
        action: 'relay',
        code,
        ids,
        count: ids.length,
        latestEventId,
        serverTime: now
      });
    }

    // -------------------------------------------------------------------------
    // Action: leave — guest departs or host closes room
    // -------------------------------------------------------------------------
    if (action === 'leave') {
      const peerId = cleanString(body.peerId || body.fromPeerId || body.hostId, '', 64);
      if (!peerId) {
        return jsonResponse(request, { ok: false, error: 'leave requires peerId' }, 400);
      }

      const currentPlayers = parsePlayers(row.players_json, now);

      if (peerId === row.host_id) {
        const isHost = await verifyPeerToken(currentPlayers, row.host_id, rawToken);
        if (!isHost) {
          return jsonResponse(request, { ok: false, error: 'Only the authenticated host can close this room' }, 403);
        }
        await closeRoomAndCleanup(db, code);
        return jsonResponse(request, {
          ok: true,
          action: 'leave',
          closed: true,
          hostLeft: true,
          code,
          serverTime: now
        });
      }

      const isSelf = await verifyPeerToken(currentPlayers, peerId, rawToken);
      const isHost = !isSelf && await verifyPeerToken(currentPlayers, row.host_id, rawToken);
      if (!isSelf && !isHost) {
        return jsonResponse(request, { ok: false, error: 'Valid room token required to leave or remove a peer' }, 403);
      }

      const { departing, remaining } = await performGuestLeave(db, row, code, peerId, now);
      return jsonResponse(request, {
        ok: true,
        action: 'leave',
        closed: false,
        removed: Boolean(departing),
        peerId,
        playerCount: remaining.length,
        maxPlayers: normalizeMaxPlayers(row.max_players),
        players: sanitizePlayersList(remaining),
        code,
        serverTime: now
      });
    }

    // -------------------------------------------------------------------------
    // Action: heartbeat — keep room and peer alive
    // -------------------------------------------------------------------------
    if (action === 'heartbeat') {
      const peerId = cleanString(body.peerId || body.fromPeerId, '', 64);
      if (!peerId) {
        return jsonResponse(request, { ok: false, error: 'heartbeat requires peerId' }, 400);
      }

      const maxPlayers = normalizeMaxPlayers(row.max_players);
      let players = parsePlayers(row.players_json, now);

      const authed = await verifyPeerToken(players, peerId, rawToken);
      if (!authed) {
        return jsonResponse(request, { ok: false, error: 'Valid room token required for heartbeat' }, 403);
      }

      const existing = players.find((p) => p.peerId === peerId);
      players = upsertPlayer(players, {
        peerId,
        name: body.name ? cleanString(body.name, existing ? existing.name : 'Player', 48) : (existing ? existing.name : 'Player'),
        skin: body.skin ? normalizeSkinId(body.skin) : (existing ? existing.skin : 'steve'),
        role: peerId === row.host_id ? 'host' : 'guest',
        dimension: body.dimension ? normalizeDimension(body.dimension) : (existing ? existing.dimension : row.dimension)
      }, now);

      const isHost = peerId === row.host_id;
      const nextDim = (isHost && body.dimension)
        ? normalizeDimension(body.dimension)
        : row.dimension;
      const currentGameMode = row.game_mode || normalizeGameMode(row.world_mode);
      const nextGameMode = (isHost && body.gameMode)
        ? normalizeGameMode(body.gameMode)
        : currentGameMode;
      const nextWorldMode = (isHost && body.worldMode)
        ? normalizeWorldMode(body.worldMode, nextGameMode)
        : row.world_mode;

      let nextPlayerCount = players.length;
      if (isHost && body.playerCount !== undefined && Number.isFinite(Number(body.playerCount))) {
        nextPlayerCount = Math.min(maxPlayers, Math.max(1, Math.floor(Number(body.playerCount))));
      }

      await db.prepare(
        'UPDATE ov_rooms SET world_mode = ?, game_mode = ?, dimension = ?, player_count = ?, players_json = ?, updated_at = ? WHERE code = ?'
      ).bind(nextWorldMode, nextGameMode, nextDim, nextPlayerCount, JSON.stringify(players), now, code).run();

      return jsonResponse(request, {
        ok: true,
        action: 'heartbeat',
        code,
        worldMode: nextWorldMode,
        gameMode: nextGameMode,
        dimension: nextDim,
        playerCount: nextPlayerCount,
        maxPlayers,
        updatedAt: now,
        players: sanitizePlayersList(players),
        serverTime: now
      });
    }

    return jsonResponse(request, { ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    console.error('[api/rooms/:code POST]', err && err.message ? err.message : err);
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
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }

  const code = extractRoomCode(request, context);
  if (!code) {
    return jsonResponse(request, { ok: false, error: 'Invalid room code' }, 400);
  }

  const url = new URL(request.url);
  let peerId = cleanString(url.searchParams.get('peerId'), '', 64);
  let hostId = cleanString(url.searchParams.get('hostId'), '', 64);
  let body = null;

  try {
    const text = await request.text();
    if (text && text.length <= MAX_BODY_BYTES && text.trim()) {
      body = JSON.parse(text);
      if (body && typeof body === 'object') {
        if (!peerId) peerId = cleanString(body.peerId || body.fromPeerId, '', 64);
        if (!hostId) hostId = cleanString(body.hostId, '', 64);
      }
    }
  } catch (_) {
    // Ignore empty/non-JSON body on DELETE
  }

  const rawToken = extractRoomToken(request, body, url);
  const now = Date.now();
  try {
    await ensureSchema(db);
    await cleanupExpired(db, now);

    const row = await loadActiveRoom(db, code, now);
    if (!row) {
      return jsonResponse(request, { ok: true, closed: true, removed: false, code, serverTime: now });
    }

    const currentPlayers = parsePlayers(row.players_json, now);
    const actorId = hostId || peerId;
    if (!actorId) {
      return jsonResponse(request, {
        ok: false,
        closed: false,
        error: 'hostId or peerId is required to close or leave a room',
        code
      }, 403);
    }

    // Explicit hostId mismatch is always forbidden
    if (hostId && hostId !== row.host_id) {
      return jsonResponse(request, {
        ok: false,
        closed: false,
        error: 'Only the host can close this room',
        code
      }, 403);
    }

    // Close the entire room when the host matches AND presents valid host token
    if (actorId === row.host_id) {
      const isHost = await verifyPeerToken(currentPlayers, row.host_id, rawToken);
      if (!isHost) {
        return jsonResponse(request, {
          ok: false,
          closed: false,
          error: 'Valid host token required to close this room',
          code
        }, 403);
      }
      await closeRoomAndCleanup(db, code);
      return jsonResponse(request, {
        ok: true,
        closed: true,
        hostLeft: true,
        code,
        serverTime: now
      });
    }

    // Guest leaving via DELETE: only allowed for an authenticated member (or host kicking)
    const isSelf = await verifyPeerToken(currentPlayers, peerId, rawToken);
    const isHost = !isSelf && await verifyPeerToken(currentPlayers, row.host_id, rawToken);
    if (!isSelf && !isHost) {
      return jsonResponse(request, {
        ok: false,
        closed: false,
        error: 'Valid room token required to leave this room',
        code
      }, 403);
    }

    const { departing, remaining } = await performGuestLeave(db, row, code, peerId, now);
    return jsonResponse(request, {
      ok: true,
      closed: false,
      removed: Boolean(departing),
      peerId,
      playerCount: remaining.length,
      maxPlayers: normalizeMaxPlayers(row.max_players),
      players: sanitizePlayersList(remaining),
      code,
      serverTime: now
    });
  } catch (err) {
    console.error('[api/rooms/:code DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}
