// Spacefast Function: /api/rooms/:code
// Handles room lookup, WebRTC signaling exchange, HTTP relay fallback events, heartbeats, and leave/close.

const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const SIGNAL_TTL_MS = 5 * 60 * 1000; // 5 minutes
const RELAY_TTL_MS = 5 * 60 * 1000; // 5 minutes
const PEER_STALE_MS = 5 * 60 * 1000; // 5 minutes (safe across background-tab timer throttling)
const DEFAULT_MAX_PLAYERS = 8;
const MAX_ALLOWED_PLAYERS = 32;
const MAX_ROOM_BLOCK_DIFFS = 500;
const SESSION_COOKIE_NAME = 'ov_session';
const VALID_VISIBILITIES = new Set(['public', 'friends', 'private']);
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
const MAX_RELAY_BATCH = 40;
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
  // Strictly monotonic ID (no random jitter that could reorder concurrent events)
  const base = now * 1000;
  lastRelayId = base > lastRelayId ? base : lastRelayId + 1;
  return lastRelayId;
}

function clampFinite(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return n < min ? min : (n > max ? max : n);
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function sanitizePlayerState(raw, now) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const x = clampFinite(raw.x, -30000000, 30000000, NaN);
  const y = clampFinite(raw.y, -256, 512, NaN);
  const z = clampFinite(raw.z, -30000000, 30000000, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;

  const armor = [0, 0, 0, 0];
  if (Array.isArray(raw.a)) {
    for (let i = 0; i < 4; i++) {
      const aid = Number(raw.a[i]);
      armor[i] = Number.isFinite(aid) && aid > 0 ? Math.min(4095, Math.floor(aid)) : 0;
    }
  }

  return {
    x: round3(x),
    y: round3(y),
    z: round3(z),
    vx: round3(clampFinite(raw.vx, -60, 60, 0)),
    vy: round3(clampFinite(raw.vy, -80, 80, 0)),
    vz: round3(clampFinite(raw.vz, -60, 60, 0)),
    yaw: round4(clampFinite(raw.yaw, -100, 100, 0)),
    pitch: round4(clampFinite(raw.pitch, -3.2, 3.2, 0)),
    dim: normalizeDimension(raw.dim || raw.dimension),
    wp: round3(clampFinite(raw.wp, -1e6, 1e6, 0)),
    sw: round3(clampFinite(raw.sw, 0, 1, 0)),
    sn: raw.sn ? 1 : 0,
    sp: raw.sp ? 1 : 0,
    og: raw.og === 0 || raw.og === false ? 0 : 1,
    gl: raw.gl ? 1 : 0,
    fl: raw.fl ? 1 : 0,
    iw: raw.iw ? 1 : 0,
    h: Math.max(0, Math.min(4095, Math.floor(clampFinite(raw.h, 0, 4095, 0)))),
    hg: raw.hg ? 1 : 0,
    a: armor,
    ag: Math.floor(clampFinite(raw.ag, 0, 15, 0)) & 15,
    seq: Math.max(0, Math.floor(clampFinite(raw.seq, 0, 2147483647, 0))),
    ts: Number.isFinite(Number(raw.ts)) ? Math.floor(Number(raw.ts)) : now,
    updatedAt: now
  };
}

function sanitizeCosmeticsObj(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  const keys = Object.keys(raw);
  const cap = Math.min(keys.length, 24);
  for (let i = 0; i < cap; i++) {
    const k = keys[i];
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const v = raw[k];
    if (typeof v === 'string') out[k.slice(0, 48)] = v.slice(0, 256);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k.slice(0, 48)] = v;
    else if (typeof v === 'boolean') out[k.slice(0, 48)] = v;
  }
  const str = JSON.stringify(out);
  return str.length <= 2048 ? out : null;
}

function ensureRoomWorldOnHost(players, hostId) {
  let hostEntry = players.find((p) => p && (p.peerId === hostId || p.role === 'host')) || players[0];
  if (!hostEntry) return null;
  if (!hostEntry._roomWorld || typeof hostEntry._roomWorld !== 'object') {
    hostEntry._roomWorld = {
      dayTime: 0.14,
      dayCount: 1,
      weather: 'clear',
      diffSeq: 0,
      blockDiffs: []
    };
  }
  if (!Array.isArray(hostEntry._roomWorld.blockDiffs)) {
    hostEntry._roomWorld.blockDiffs = [];
  }
  if (!Number.isFinite(Number(hostEntry._roomWorld.diffSeq))) {
    hostEntry._roomWorld.diffSeq = hostEntry._roomWorld.blockDiffs.length;
  }
  return hostEntry._roomWorld;
}

function recordRoomBlockDiff(players, hostId, rawBlock, peerId, now) {
  if (!rawBlock || typeof rawBlock !== 'object') return null;
  const x = Number(rawBlock.x);
  const y = Number(rawBlock.y);
  const z = Number(rawBlock.z);
  const id = Number(rawBlock.id);
  if (
    !Number.isInteger(x) || Math.abs(x) > 30000000 ||
    !Number.isInteger(y) || y < 0 || y >= 128 ||
    !Number.isInteger(z) || Math.abs(z) > 30000000 ||
    !Number.isInteger(id) || id < 0 || id > 255
  ) {
    return null;
  }
  const rw = ensureRoomWorldOnHost(players, hostId);
  if (!rw) return null;
  const dim = normalizeDimension(rawBlock.dim || rawBlock.dimension);
  const meta = Number.isFinite(Number(rawBlock.meta)) ? (Math.floor(Number(rawBlock.meta)) & 255) : 0;
  rw.diffSeq = (Number(rw.diffSeq) || 0) + 1;
  const entry = {
    seq: rw.diffSeq,
    dim,
    x,
    y,
    z,
    id,
    meta,
    peerId: peerId || '',
    ts: now
  };
  // Coalesce repeated edits at the same block coordinate so room diff stays compact
  const existingIdx = rw.blockDiffs.findIndex(
    (d) => d && d.dim === dim && d.x === x && d.y === y && d.z === z
  );
  if (existingIdx >= 0) {
    rw.blockDiffs.splice(existingIdx, 1);
  }
  rw.blockDiffs.push(entry);
  if (rw.blockDiffs.length > MAX_ROOM_BLOCK_DIFFS) {
    rw.blockDiffs = rw.blockDiffs.slice(-MAX_ROOM_BLOCK_DIFFS);
  }
  return entry;
}

function updateRoomWorldMeta(players, hostId, worldMeta) {
  if (!worldMeta || typeof worldMeta !== 'object') return false;
  const rw = ensureRoomWorldOnHost(players, hostId);
  if (!rw) return false;
  let changed = false;
  if (typeof worldMeta.dayTime === 'number' && Number.isFinite(worldMeta.dayTime)) {
    rw.dayTime = ((worldMeta.dayTime % 1) + 1) % 1;
    changed = true;
  }
  if (typeof worldMeta.dayCount === 'number' && Number.isFinite(worldMeta.dayCount) && worldMeta.dayCount >= 1) {
    rw.dayCount = Math.min(1000000, Math.floor(worldMeta.dayCount));
    changed = true;
  }
  if (worldMeta.weather === 'clear' || worldMeta.weather === 'rain' || worldMeta.weather === 'snow') {
    rw.weather = worldMeta.weather;
    changed = true;
  }
  return changed;
}

function extractRoomWorldState(row, players, includeDiffs) {
  const hostEntry = players.find((p) => p && (p.peerId === row.host_id || p.role === 'host')) || null;
  const rw = (hostEntry && hostEntry._roomWorld && typeof hostEntry._roomWorld === 'object')
    ? hostEntry._roomWorld
    : null;
  const gameMode = row.game_mode || normalizeGameMode(row.world_mode);
  const worldMode = row.world_mode || gameMode;
  const out = {
    seed: row.seed,
    worldMode,
    gameMode,
    dimension: row.dimension || 'overworld',
    dayTime: rw && typeof rw.dayTime === 'number' ? rw.dayTime : 0.14,
    dayCount: rw && typeof rw.dayCount === 'number' ? rw.dayCount : 1,
    weather: rw && typeof rw.weather === 'string' ? rw.weather : 'clear',
    diffSeq: rw && Number.isFinite(Number(rw.diffSeq)) ? Number(rw.diffSeq) : 0
  };
  if (includeDiffs) {
    out.blockDiffs = rw && Array.isArray(rw.blockDiffs) ? rw.blockDiffs : [];
  }
  return out;
}

function extractPlayerStates(players, excludePeerId) {
  const out = [];
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p || !p.peerId || p.peerId === excludePeerId) continue;
    if (!p.state && !p.cosmetics) continue;
    const item = {
      peerId: p.peerId,
      name: p.name,
      skin: p.skin || 'steve',
      role: p.role || 'guest',
      dimension: p.dimension || 'overworld',
      joinedAt: p.joinedAt
    };
    if (p.state) item.state = p.state;
    if (p.cosmetics) item.cosmetics = p.cosmetics;
    out.push(item);
  }
  return out;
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
    const next = {
      peerId: prev.peerId,
      name: entry.name || prev.name,
      skin: entry.skin || prev.skin || 'steve',
      role: entry.role || prev.role || 'guest',
      dimension: entry.dimension || prev.dimension || 'overworld',
      joinedAt: prev.joinedAt || entry.joinedAt || now,
      lastSeenAt: now,
      tokenHash: entry.tokenHash || prev.tokenHash || ''
    };
    if (entry.state !== undefined) next.state = entry.state;
    else if (prev.state) next.state = prev.state;
    if (entry.cosmetics !== undefined) next.cosmetics = entry.cosmetics;
    else if (prev.cosmetics) next.cosmetics = prev.cosmetics;
    if (prev._roomWorld) next._roomWorld = prev._roomWorld;
    out[idx] = next;
  } else {
    const created = {
      peerId: entry.peerId,
      name: entry.name || 'Player',
      skin: entry.skin || 'steve',
      role: entry.role || 'guest',
      dimension: entry.dimension || 'overworld',
      joinedAt: entry.joinedAt || now,
      lastSeenAt: now,
      tokenHash: entry.tokenHash || ''
    };
    if (entry.state) created.state = entry.state;
    if (entry.cosmetics) created.cosmetics = entry.cosmetics;
    out.push(created);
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

function normalizeVisibility(rawVis, isPublicFallback) {
  const s = String(rawVis == null ? '' : rawVis).trim().toLowerCase();
  if (VALID_VISIBILITIES.has(s)) return s;
  if (isPublicFallback !== undefined) return Boolean(isPublicFallback) ? 'public' : 'private';
  return 'public';
}

function parseCookies(request) {
  const out = {};
  const raw = request && request.headers ? (request.headers.get('Cookie') || request.headers.get('cookie') || '') : '';
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
    }
  }
  return out;
}

function extractSessionToken(request) {
  if (!request || !request.headers) return '';
  const auth = request.headers.get('Authorization') || request.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(request);
  return cookies[SESSION_COOKIE_NAME] || '';
}

async function resolveAuthenticatedUser(request, db, now) {
  try {
    const rawToken = extractSessionToken(request);
    if (!rawToken) return null;
    const tokenHash = await sha256Hex(rawToken);
    const sess = await db.prepare(
      'SELECT token_hash, user_id, expires_at FROM ov_sessions WHERE token_hash = ?'
    ).bind(tokenHash).first();
    if (!sess || Number(sess.expires_at) <= now) return null;
    return await db.prepare(
      'SELECT id, username, friend_code FROM ov_users WHERE id = ?'
    ).bind(sess.user_id).first();
  } catch (_) {
    return null;
  }
}

async function isAcceptedMutualFriend(db, userA, userB) {
  try {
    const ab = await db.prepare(
      'SELECT status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
    ).bind(userA, userB).first();
    if (!ab || (ab.status && ab.status !== 'accepted')) return false;
    const ba = await db.prepare(
      'SELECT status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
    ).bind(userB, userA).first();
    return Boolean(ba && (!ba.status || ba.status === 'accepted'));
  } catch (_) {
    return false;
  }
}

async function hasValidRoomInvite(db, userId, code, now) {
  try {
    const inv = await db.prepare(
      `SELECT id, status, expires_at
       FROM ov_world_invites
       WHERE to_user_id = ? AND join_type = 'room' AND join_target = ? AND expires_at > ?`
    ).bind(userId, code, now).first();
    return Boolean(inv && (inv.status === 'pending' || inv.status === 'accepted'));
  } catch (_) {
    return false;
  }
}

async function checkRoomVisibilityAccess(db, row, request, now, peerId, players, rawToken) {
  const vis = normalizeVisibility(row.visibility, Number(row.is_public) === 1);
  if (vis !== 'friends' || !row.host_user_id) {
    return { allowed: true, me: null };
  }
  if (peerId && rawToken) {
    const authedPeer = await verifyPeerToken(players, peerId, rawToken);
    if (authedPeer) return { allowed: true, me: null };
  }
  const me = await resolveAuthenticatedUser(request, db, now);
  if (!me) {
    return {
      allowed: false,
      me: null,
      status: 403,
      error: 'This room is Friends Only. Sign in as a friend of the host or accept an invite to join.'
    };
  }
  if (me.id === row.host_user_id) {
    return { allowed: true, me };
  }
  if (await isAcceptedMutualFriend(db, me.id, row.host_user_id)) {
    return { allowed: true, me };
  }
  if (await hasValidRoomInvite(db, me.id, row.code, now)) {
    return { allowed: true, me };
  }
  return {
    allowed: false,
    me,
    status: 403,
    error: 'This room is Friends Only. Add the host as a friend or accept an invite to join.'
  };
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
      visibility VARCHAR(16) NOT NULL DEFAULT 'public',
      host_user_id VARCHAR(64) NOT NULL DEFAULT '',
      PRIMARY KEY (code),
      INDEX idx_ov_rooms_updated (updated_at),
      INDEX idx_ov_rooms_public (is_public, updated_at),
      INDEX idx_ov_rooms_visibility (visibility, updated_at)
    )`
  ).run();

  try {
    await db.prepare("ALTER TABLE ov_rooms ADD COLUMN visibility VARCHAR(16) NOT NULL DEFAULT 'public'").run();
  } catch (_) {}
  try {
    await db.prepare("ALTER TABLE ov_rooms ADD COLUMN host_user_id VARCHAR(64) NOT NULL DEFAULT ''").run();
  } catch (_) {}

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
    `SELECT code, host_id, host_name, seed, world_mode, game_mode, dimension, world_name, is_public, player_count, max_players, players_json, created_at, updated_at, visibility, host_user_id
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
  const visibility = normalizeVisibility(row.visibility, Number(row.is_public) === 1);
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
    visibility,
    isPublic: visibility === 'public',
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

    const access = await checkRoomVisibilityAccess(db, row, request, now, peerId, players, rawToken);
    if (!access.allowed) {
      return jsonResponse(request, {
        ok: false,
        code,
        visibility: 'friends',
        error: access.error
      }, access.status || 403);
    }

    // If peerId is provided, verify its room token before reading/consuming signals or relay events
    const signals = [];
    const relayEvents = [];
    let latestEventId = since >= 1e14 ? since : 0;
    let playerStates = null;
    let worldState = null;

    if (peerId) {
      const authed = await verifyPeerToken(players, peerId, rawToken);
      if (!authed) {
        return jsonResponse(request, {
          ok: false,
          error: 'Valid room token required to poll signals or relay events',
          code
        }, 401);
      }

      // Keep active pollers alive so background tabs / relay guests are never stale-pruned
      const peerIdx = players.findIndex((p) => p && p.peerId === peerId);
      if (peerIdx >= 0 && (now - (Number(players[peerIdx].lastSeenAt) || 0) > 15000)) {
        players[peerIdx].lastSeenAt = now;
        await db.prepare(
          'UPDATE ov_rooms SET player_count = ?, players_json = ?, updated_at = ? WHERE code = ?'
        ).bind(players.length, JSON.stringify(players), now, code).run();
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

      const includeDiffs = url.searchParams.get('includeDiffs') === '1' || since === 0;
      playerStates = extractPlayerStates(players, peerId);
      worldState = extractRoomWorldState(row, players, includeDiffs);
    }

    const roomMeta = serializeRoom(row, players, effectiveCount);
    const resp = {
      ok: true,
      ...roomMeta,
      signals,
      relayEvents,
      latestEventId,
      serverTime: now
    };
    if (playerStates) resp.playerStates = playerStates;
    if (worldState) resp.worldState = worldState;
    return jsonResponse(request, resp);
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

      // Enforce Friends Only visibility on join (host, accepted mutual friends, or invited players)
      const access = await checkRoomVisibilityAccess(db, row, request, now, peerId, currentPlayers, rawToken);
      if (!access.allowed) {
        return jsonResponse(request, {
          ok: false,
          code,
          visibility: 'friends',
          error: access.error
        }, access.status || 403);
      }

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

      const authedJoiner = access.me || await resolveAuthenticatedUser(request, db, now);
      if (authedJoiner) {
        try {
          await db.prepare('UPDATE ov_users SET last_seen_at = ?, current_room = ? WHERE id = ?')
            .bind(now, code, authedJoiner.id).run();
        } catch (_) {}
      }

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
        worldState: extractRoomWorldState(row, updatedPlayers, true),
        playerStates: extractPlayerStates(updatedPlayers, peerId),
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

      const senderIdx = currentPlayers.findIndex((p) => p && p.peerId === fromPeerId);
      if (senderIdx >= 0) {
        currentPlayers[senderIdx].lastSeenAt = now;
        await db.prepare(
          'UPDATE ov_rooms SET player_count = ?, players_json = ?, updated_at = ? WHERE code = ?'
        ).bind(currentPlayers.length, JSON.stringify(currentPlayers), now, code).run();
      } else {
        await db.prepare('UPDATE ov_rooms SET updated_at = ? WHERE code = ?').bind(now, code).run();
      }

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
    // Action: relay / sync — 1-RTT live state + reliable event relay + diff sync
    // -------------------------------------------------------------------------
    if (action === 'relay' || action === 'sync') {
      const fromPeerId = cleanString(body.fromPeerId || body.peerId, '', 64);
      if (!fromPeerId) {
        return jsonResponse(request, { ok: false, error: `${action} requires fromPeerId` }, 400);
      }

      const currentPlayers = parsePlayers(row.players_json, now);
      const authed = await verifyPeerToken(currentPlayers, fromPeerId, rawToken);
      if (!authed) {
        return jsonResponse(request, { ok: false, error: 'Valid room token required to relay events' }, 403);
      }

      let playersDirty = false;
      const senderIdx = currentPlayers.findIndex((p) => p && p.peerId === fromPeerId);
      if (senderIdx >= 0) {
        currentPlayers[senderIdx].lastSeenAt = now;
        playersDirty = true;
        if (body.state && typeof body.state === 'object') {
          const cleanState = sanitizePlayerState(body.state, now);
          if (cleanState) {
            currentPlayers[senderIdx].state = cleanState;
            currentPlayers[senderIdx].dimension = cleanState.dim;
          }
        }
        if (body.cosmetics && typeof body.cosmetics === 'object') {
          const cleanCos = sanitizeCosmeticsObj(body.cosmetics);
          if (cleanCos) currentPlayers[senderIdx].cosmetics = cleanCos;
        }
        if (body.skin) {
          currentPlayers[senderIdx].skin = normalizeSkinId(body.skin);
        }
      }

      const isHostSender = fromPeerId === row.host_id;
      if (isHostSender && body.worldMeta && typeof body.worldMeta === 'object') {
        if (updateRoomWorldMeta(currentPlayers, row.host_id, body.worldMeta)) {
          playersDirty = true;
        }
      }
      if (isHostSender && Array.isArray(body.blockDiffs)) {
        const cap = Math.min(body.blockDiffs.length, 64);
        for (let i = 0; i < cap; i++) {
          if (recordRoomBlockDiff(currentPlayers, row.host_id, body.blockDiffs[i], fromPeerId, now)) {
            playersDirty = true;
          }
        }
      }

      let incoming = [];
      if (Array.isArray(body.events)) {
        incoming = body.events.slice(0, MAX_RELAY_BATCH);
      } else if (body.type || body.eventType || body.payload !== undefined) {
        incoming = [{
          type: body.type || body.eventType || 'event',
          toPeerId: body.toPeerId || '',
          payload: body.payload !== undefined ? body.payload : null
        }];
      }

      const ids = [];
      let latestEventId = 0;

      for (const item of incoming) {
        if (!item || typeof item !== 'object') continue;
        const evtType = cleanString(item.type || item.eventType, 'event', 32);
        const toPeer = cleanString(item.toPeerId || item.to, '', 64);
        const payloadObj = item.payload !== undefined ? item.payload : null;
        const payloadStr = JSON.stringify(payloadObj);
        if (payloadStr.length > MAX_RELAY_EVENT_BYTES) {
          continue;
        }

        // Mirror live state, cosmetics, and block diffs into room snapshot for instant catch-up
        if (payloadObj && typeof payloadObj === 'object') {
          const innerType = payloadObj.type || evtType;
          if (innerType === 'block') {
            if (recordRoomBlockDiff(currentPlayers, row.host_id, payloadObj, fromPeerId, now)) {
              playersDirty = true;
            }
          } else if (innerType === 'state' && senderIdx >= 0) {
            const cleanState = sanitizePlayerState(payloadObj, now);
            if (cleanState) {
              currentPlayers[senderIdx].state = cleanState;
              currentPlayers[senderIdx].dimension = cleanState.dim;
              playersDirty = true;
            }
          } else if (innerType === 'cosmetics' && senderIdx >= 0 && payloadObj.cosmetics) {
            const cleanCos = sanitizeCosmeticsObj(payloadObj.cosmetics);
            if (cleanCos) {
              currentPlayers[senderIdx].cosmetics = cleanCos;
              playersDirty = true;
            }
          } else if (innerType === 'world_time' && isHostSender) {
            if (updateRoomWorldMeta(currentPlayers, row.host_id, payloadObj)) {
              playersDirty = true;
            }
          }
        }

        const eventId = nextRelayEventId(now);
        await db.prepare(
          `INSERT INTO ov_relay_events (id, room_code, from_peer, to_peer, evt_type, payload, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).bind(eventId, code, fromPeerId, toPeer, evtType, payloadStr, now).run();
        ids.push(eventId);
        if (eventId > latestEventId) latestEventId = eventId;
      }

      if (playersDirty) {
        await db.prepare(
          'UPDATE ov_rooms SET player_count = ?, players_json = ?, updated_at = ? WHERE code = ?'
        ).bind(currentPlayers.length, JSON.stringify(currentPlayers), now, code).run();
      } else {
        await db.prepare('UPDATE ov_rooms SET updated_at = ? WHERE code = ?').bind(now, code).run();
      }

      const wantUpdates = action === 'sync' || body.since !== undefined || body.includeUpdates === true;
      const resp = {
        ok: true,
        action,
        code,
        ids,
        count: ids.length,
        relayed: ids.length,
        latestEventId,
        serverTime: now
      };

      if (wantUpdates) {
        const sinceRaw = Number(body.since || 0);
        const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0;
        let readLatestId = Math.max(latestEventId, since >= 1e14 ? since : 0);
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
        const relayEvents = [];
        for (const r of relayRows) {
          const idNum = Number(r.id);
          if (idNum > readLatestId) readLatestId = idNum;
          if (r.from_peer === fromPeerId) continue;
          if (r.to_peer && r.to_peer !== fromPeerId) continue;
          relayEvents.push({
            id: idNum,
            fromPeerId: r.from_peer,
            toPeerId: r.to_peer || '',
            type: r.evt_type,
            payload: safeJsonParse(r.payload, null),
            createdAt: Number(r.created_at)
          });
        }

        const signals = [];
        if (body.includeSignals) {
          const sigRes = await db.prepare(
            `SELECT id, from_peer, to_peer, sig_type, payload, created_at
             FROM ov_signals
             WHERE room_code = ? AND to_peer = ?
             ORDER BY created_at ASC
             LIMIT 64`
          ).bind(code, fromPeerId).all();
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
            await db.prepare('DELETE FROM ov_signals WHERE id = ?').bind(s.id).run();
          }
        }

        resp.latestEventId = readLatestId;
        resp.players = sanitizePlayersList(currentPlayers);
        resp.playerCount = currentPlayers.length;
        resp.playerStates = extractPlayerStates(currentPlayers, fromPeerId);
        resp.worldState = extractRoomWorldState(row, currentPlayers, Boolean(body.includeDiffs));
        resp.relayEvents = relayEvents;
        if (body.includeSignals) resp.signals = signals;
      }

      return jsonResponse(request, resp);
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
      const cleanState = body.state && typeof body.state === 'object' ? sanitizePlayerState(body.state, now) : undefined;
      const cleanCos = body.cosmetics && typeof body.cosmetics === 'object' ? sanitizeCosmeticsObj(body.cosmetics) : undefined;
      players = upsertPlayer(players, {
        peerId,
        name: body.name ? cleanString(body.name, existing ? existing.name : 'Player', 48) : (existing ? existing.name : 'Player'),
        skin: body.skin ? normalizeSkinId(body.skin) : (existing ? existing.skin : 'steve'),
        role: peerId === row.host_id ? 'host' : 'guest',
        dimension: body.dimension ? normalizeDimension(body.dimension) : (cleanState ? cleanState.dim : (existing ? existing.dimension : row.dimension)),
        state: cleanState,
        cosmetics: cleanCos
      }, now);

      const isHost = peerId === row.host_id;
      if (isHost && body.worldMeta && typeof body.worldMeta === 'object') {
        updateRoomWorldMeta(players, row.host_id, body.worldMeta);
      }
      if (isHost && Array.isArray(body.blockDiffs)) {
        const cap = Math.min(body.blockDiffs.length, 64);
        for (let i = 0; i < cap; i++) {
          recordRoomBlockDiff(players, row.host_id, body.blockDiffs[i], peerId, now);
        }
      }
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
        worldState: extractRoomWorldState(row, players, false),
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
      const authedClose = await resolveAuthenticatedUser(request, db, now);
      if (authedClose) {
        try {
          await db.prepare("UPDATE ov_users SET current_room = '' WHERE id = ? AND current_room = ?")
            .bind(authedClose.id, code).run();
        } catch (_) {}
      }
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
    const authedLeave = await resolveAuthenticatedUser(request, db, now);
    if (authedLeave) {
      try {
        await db.prepare("UPDATE ov_users SET current_room = '' WHERE id = ? AND current_room = ?")
          .bind(authedLeave.id, code).run();
      } catch (_) {}
    }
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
