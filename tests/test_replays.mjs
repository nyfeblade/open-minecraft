#!/usr/bin/env node
/**
 * OpenVoxel — Replay Mod & Build Time-Lapse Engine Automated Test Suite
 *
 * Tests:
 *  1. Recorder pose sampling (~15 Hz), block-change capture, delta-RLE & gzip serialization, caps
 *  2. Forward & backward timeline scrubbing restoring exact block IDs & metadata
 *  3. Playback speeds (0.25x..16x), actor interpolation, Freecam / Follow / Orbit camera modes
 *  4. Catmull-Rom cubic camera keyframe interpolation & continuous yaw wraparound
 *  5. Backend /api/replays: MySQL schema, env.STORAGE private upload/get/delete + MySQL fallback
 *  6. Visibility enforcement (public / unlisted + share_token / private), view counting, pagination, sort
 *  7. Deduplicated like toggling (ov_replay_likes), owner-only delete, 25-replay account quota
 *  8. Security: SVG thumbnail rejection, 4.5 MiB payload cap, strict CORS/CSRF, security headers,
 *     prototype-safe JSON, generic 500s, and client UI XSS escaping
 *
 * Usage: node tests/test_replays.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as replaysFn from '../functions/api/replays.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// =============================================================================
// In-Memory MySQL-Compatible DB Mock (Strictly rejects SQLite-only syntax)
// =============================================================================

function createMockMySqlDB() {
  const tables = new Map();

  function assertMySqlCompatible(sql) {
    if (/\bAUTOINCREMENT\b/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax AUTOINCREMENT: ${sql}`);
    }
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax INSERT OR REPLACE: ${sql}`);
    }
    if (/\bstrftime\s*\(/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax strftime: ${sql}`);
    }
  }

  function splitTopLevel(str, delim = ',') {
    const parts = [];
    let depth = 0;
    let inStr = false;
    let cur = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === "'" && str[i - 1] !== '\\') {
        inStr = !inStr;
        cur += ch;
      } else if (!inStr && ch === '(') {
        depth++;
        cur += ch;
      } else if (!inStr && ch === ')') {
        depth--;
        cur += ch;
      } else if (!inStr && depth === 0 && ch === delim) {
        parts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  }

  function parseLiteral(tok, params, cursor) {
    const t = tok.trim();
    if (t === '?') return params[cursor.idx++];
    if (/^'(.*)'$/s.test(t)) return t.slice(1, -1).replace(/''/g, "'");
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if (/^NULL$/i.test(t)) return null;
    return t;
  }

  function makeWhere(whereSql, params, cursor) {
    if (!whereSql || !whereSql.trim()) return () => true;
    const raw = whereSql.trim();
    const andParts = raw.split(/\s+AND\s+/i);
    const preds = andParts.map((part) => {
      const m = part.trim().match(/^([A-Za-z0-9_.]+)\s*(=|!=|<>|>=|<=|>|<)\s*(.+)$/);
      if (!m) throw new Error(`Unsupported WHERE clause in mock DB: ${part}`);
      const col = m[1].trim();
      const op = m[2];
      const val = parseLiteral(m[3], params, cursor);
      return (row) => {
        const lhs = row[col];
        if (op === '=') return lhs === val;
        if (op === '!=' || op === '<>') return lhs !== val;
        if (op === '>') return Number(lhs) > Number(val);
        if (op === '<') return Number(lhs) < Number(val);
        if (op === '>=') return Number(lhs) >= Number(val);
        if (op === '<=') return Number(lhs) <= Number(val);
        return false;
      };
    });
    return (row) => preds.every((fn) => fn(row));
  }

  function execute(sqlRaw, params) {
    assertMySqlCompatible(sqlRaw);
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();
    const cursor = { idx: 0 };

    // CREATE TABLE IF NOT EXISTS
    const createM = sql.match(/^CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)\s*\((.+)\)$/i);
    if (createM) {
      const tName = createM[1];
      if (!tables.has(tName)) {
        const defs = splitTopLevel(createM[2], ',');
        const cols = [];
        let pk = [];
        for (const d of defs) {
          const pkM = d.match(/^PRIMARY KEY\s*\(([^)]+)\)/i);
          if (pkM) {
            pk = pkM[1].split(',').map((s) => s.trim());
            continue;
          }
          if (/^(?:UNIQUE\s+KEY|INDEX|KEY)\b/i.test(d)) continue;
          const colM = d.match(/^([A-Za-z0-9_]+)\s+/);
          if (colM) cols.push(colM[1]);
        }
        tables.set(tName, { cols, pk, rows: [] });
      }
      return { results: [], meta: { changes: 0 } };
    }

    // INSERT INTO
    const insM = sql.match(/^INSERT INTO\s+([A-Za-z0-9_]+)\s*\(([^)]+)\)\s*VALUES\s*\((.+)\)$/i);
    if (insM) {
      const tbl = tables.get(insM[1]);
      if (!tbl) throw new Error(`Missing table ${insM[1]}`);
      const cols = insM[2].split(',').map((s) => s.trim());
      const vals = splitTopLevel(insM[3], ',').map((tok) => parseLiteral(tok, params, cursor));
      const row = {};
      for (const c of tbl.cols) row[c] = null;
      for (let i = 0; i < cols.length; i++) row[cols[i]] = vals[i];
      if (tbl.pk.length > 0) {
        const dup = tbl.rows.find((r) => tbl.pk.every((k) => r[k] === row[k]));
        if (dup) throw new Error(`Duplicate PRIMARY KEY in ${insM[1]}`);
      }
      tbl.rows.push(row);
      return { results: [], meta: { changes: 1 } };
    }

    // UPDATE
    const updM = sql.match(/^UPDATE\s+([A-Za-z0-9_]+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
    if (updM) {
      const tbl = tables.get(updM[1]);
      if (!tbl) throw new Error(`Missing table ${updM[1]}`);
      const setParts = splitTopLevel(updM[2], ',');
      const assignments = setParts.map((sp) => {
        const eq = sp.indexOf('=');
        const col = sp.slice(0, eq).trim();
        const rhs = sp.slice(eq + 1).trim();
        const val = parseLiteral(rhs, params, cursor);
        return { col, val };
      });
      const pred = makeWhere(updM[3] || '', params, cursor);
      let changes = 0;
      for (const r of tbl.rows) {
        if (pred(r)) {
          for (const a of assignments) r[a.col] = a.val;
          changes++;
        }
      }
      return { results: [], meta: { changes } };
    }

    // DELETE
    const delM = sql.match(/^DELETE FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
    if (delM) {
      const tbl = tables.get(delM[1]);
      if (!tbl) throw new Error(`Missing table ${delM[1]}`);
      const pred = makeWhere(delM[2] || '', params, cursor);
      const before = tbl.rows.length;
      tbl.rows = tbl.rows.filter((r) => !pred(r));
      return { results: [], meta: { changes: before - tbl.rows.length } };
    }

    // SELECT
    const selM = sql.match(/^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i);
    if (selM) {
      const tbl = tables.get(selM[2]);
      if (!tbl) throw new Error(`Missing table ${selM[2]}`);
      const selectCols = selM[1].trim();
      const pred = makeWhere(selM[3] || '', params, cursor);
      let matched = tbl.rows.filter(pred);

      if (selM[4]) {
        const orderSpecs = selM[4].split(',').map((part) => {
          const p = part.trim().split(/\s+/);
          return { col: p[0], dir: (p[1] || 'ASC').toUpperCase() };
        });
        matched = matched.slice().sort((a, b) => {
          for (const os of orderSpecs) {
            const av = a[os.col];
            const bv = b[os.col];
            if (av === bv) continue;
            const cmp = av < bv ? -1 : 1;
            return os.dir === 'DESC' ? -cmp : cmp;
          }
          return 0;
        });
      }

      if (selM[5]) {
        matched = matched.slice(0, Number(selM[5]));
      }

      if (/^COUNT\(\*\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i.test(selectCols)) {
        const aliasM = selectCols.match(/AS\s+([A-Za-z0-9_]+)/i);
        const key = aliasM ? aliasM[1] : 'COUNT(*)';
        return { results: [{ [key]: matched.length }] };
      }

      const colList = selectCols === '*'
        ? tbl.cols
        : selectCols.split(',').map((c) => c.trim());

      const projected = matched.map((r) => {
        const obj = {};
        for (const c of colList) obj[c] = r[c];
        return obj;
      });
      return { results: projected };
    }

    throw new Error(`Unsupported SQL in mock DB: ${sql}`);
  }

  return {
    tables,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          const res = execute(sql, bound);
          return res.results[0] || null;
        },
        async all() {
          return execute(sql, bound);
        },
        async run() {
          return execute(sql, bound);
        }
      };
      return stmt;
    }
  };
}

// =============================================================================
// Mock Spacefast env.STORAGE (matches documented upload / get / delete API)
// =============================================================================

function createMockStorage() {
  const objects = new Map();
  let seq = 1;
  const calls = { upload: 0, get: 0, delete: 0, lastUploadOpts: null };

  return {
    objects,
    calls,
    async upload(blob, options = {}) {
      calls.upload++;
      calls.lastUploadOpts = options;
      const text = typeof blob.text === 'function' ? await blob.text() : String(blob);
      const id = (seq++).toString(16).padStart(32, '0');
      objects.set(id, {
        text,
        contentType: blob.type || 'application/octet-stream',
        public: Boolean(options && options.public)
      });
      return {
        id,
        public: Boolean(options && options.public),
        contentType: blob.type || 'application/octet-stream',
        size: Buffer.byteLength(text, 'utf8'),
        url: `/storage/${id}`
      };
    },
    async get(id) {
      calls.get++;
      const entry = objects.get(id);
      if (!entry) return null;
      return new Response(entry.text, {
        status: 200,
        headers: { 'Content-Type': entry.contentType }
      });
    },
    async delete(id) {
      calls.delete++;
      objects.delete(id);
    }
  };
}

// =============================================================================
// Helper: Load src/replays.js in an isolated VM sandbox
// =============================================================================

function loadReplaysClient(opts = {}) {
  const lsMap = new Map();
  const mockLocalStorage = {
    getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
    setItem(k, v) { lsMap.set(k, String(v)); },
    removeItem(k) { lsMap.delete(k); },
    clear() { lsMap.clear(); }
  };

  const sandbox = {
    window: null,
    globalThis: null,
    MC: {},
    console,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Set,
    Map,
    Promise,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    RangeError,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    URLSearchParams,
    localStorage: mockLocalStorage,
    document: opts.document,
    setTimeout,
    clearTimeout,
    Blob: opts.disableGzip ? undefined : Blob,
    Response: opts.disableGzip ? undefined : Response,
    CompressionStream: opts.disableGzip ? undefined : (typeof CompressionStream !== 'undefined' ? CompressionStream : undefined),
    DecompressionStream: opts.disableGzip ? undefined : (typeof DecompressionStream !== 'undefined' ? DecompressionStream : undefined)
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const code = fs.readFileSync(path.join(SRC, 'replays.js'), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: 'src/replays.js' });
  return { MC: sandbox.MC, Replays: sandbox.MC.Replays, localStorage: mockLocalStorage };
}

function createMockWorld() {
  const blocks = new Map();
  const metas = new Map();
  return {
    seed: 133742,
    worldMode: 'superflat',
    dimension: 'overworld',
    blocks,
    metas,
    getBlock(x, y, z) {
      return blocks.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) || 0;
    },
    getMeta(x, y, z) {
      return metas.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) || 0;
    },
    setBlock(x, y, z, id, metaOrOpts) {
      const k = `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
      const nextId = id & 255;
      const nextMeta = typeof metaOrOpts === 'number'
        ? (metaOrOpts & 255)
        : (metaOrOpts && typeof metaOrOpts === 'object' && typeof metaOrOpts.meta === 'number' ? (metaOrOpts.meta & 255) : 0);
      const oldId = blocks.get(k) || 0;
      const oldMeta = metas.get(k) || 0;
      if (oldId === nextId && oldMeta === nextMeta) return false;
      blocks.set(k, nextId);
      metas.set(k, nextMeta);
      return true;
    }
  };
}

function makeRequest(url, { method = 'GET', headers = {}, body = undefined } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    if (typeof body === 'string') {
      init.body = body;
    } else {
      init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  return new Request(url, init);
}

async function registerUser(db, username, password) {
  const req = makeRequest('https://openvoxel.space.fast/api/auth', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast' },
    body: { action: 'register', username, password }
  });
  const res = await authFn.POST(req, { env: { DB: db } });
  const data = await res.json();
  assert.equal(res.status, 201, `Register ${username} failed: ${JSON.stringify(data)}`);
  return { user: data.user, token: data.token };
}

// =============================================================================
// Test Runner
// =============================================================================

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
  }
}

console.log('OpenVoxel Replay Mod & Build Time-Lapse Engine Tests\n');

// -----------------------------------------------------------------------------
// 1. Recorder: pose sampling, block-change capture, delta-RLE & gzip roundtrip
// -----------------------------------------------------------------------------
await runTest('Recorder captures poses (~15 Hz), block edits (no duplicates), env, and round-trips delta-RLE + gzip', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  const player = {
    x: 10.5, y: 65, z: -4.25, yaw: 0.4, pitch: -0.1,
    heldItemId: 4, swingProgress: 0, sneaking: false, sprinting: false, flying: false,
    skin: 'knight', gameMode: 'creative'
  };
  const game = {
    world, player, dayTime: 0.2, dayCount: 1, weather: 'clear',
    settings: { playerSkin: 'knight', fovDeg: 75 },
    keys: {}
  };

  assert.equal(Replays.startRecording(game, { silent: true }), true);
  assert.equal(Replays.isRecording(), true);

  // Move player across 1.0 second (20 ticks of 50ms -> ~15 pose samples)
  for (let i = 1; i <= 20; i++) {
    player.x += 0.25;
    player.yaw += 0.05;
    player.swingProgress = (i % 4 === 0) ? 0.8 : 0;
    player.sneaking = i >= 10;
    Replays.tick(game, 0.05);
    if (i === 5) {
      // Edit via world.setBlock (auto-hooked) AND verify calling recordBlockChange with same edit does not double-record
      world.setBlock(12, 65, -4, 4, 0);
      Replays.recordBlockChange(12, 65, -4, 0, 4, 0, 0);
    }
    if (i === 12) {
      // Direct recordBlockChange with metadata
      Replays.recordBlockChange(13, 65, -4, 0, 55, 0, 3);
      game.weather = 'rain';
    }
  }

  const replay = Replays.stopRecording({ silent: true });
  assert.equal(Replays.isRecording(), false);
  assert.equal(replay.header.worldSeed, 133742);
  assert.equal(replay.header.worldMode, 'superflat');
  assert.equal(replay.header.skin, 'knight');
  assert.ok(replay.durationMs >= 950 && replay.durationMs <= 1050, `Expected ~1000ms, got ${replay.durationMs}`);
  assert.ok(replay.poses.length >= 10 && replay.poses.length <= 20, `Expected ~15 Hz pose samples, got ${replay.poses.length}`);
  assert.equal(replay.blocks.length, 2, 'Must capture exactly 2 deduplicated block edits');
  assert.equal(replay.blocks[0].prevId, 0);
  assert.equal(replay.blocks[0].nextId, 4);
  assert.equal(replay.blocks[1].nextId, 55);
  assert.equal(replay.blocks[1].nextMeta, 3);
  assert.ok(replay.envEvents.some((e) => e.weather === 'rain'), 'Weather transition recorded');

  // Compact RLE/delta round-trip
  const packed = Replays.serializeReplay(replay);
  assert.equal(packed.encoding, 'rle-json');
  const unpacked = Replays.deserializeReplay(packed.data);
  assert.equal(unpacked.header.worldSeed, 133742);
  assert.equal(unpacked.blocks.length, 2);
  assert.equal(unpacked.blocks[1].x, 13);
  assert.equal(unpacked.blocks[1].nextMeta, 3);
  assert.equal(unpacked.poses.length, replay.poses.length);

  // Gzip CompressionStream round-trip
  const compressed = await Replays.compressReplayAsync(replay, { gzip: true });
  assert.ok(compressed.encoding === 'gzip-b64' || compressed.encoding === 'rle-json');
  const decompressed = await Replays.decompressReplayAsync(compressed.data, compressed.encoding);
  assert.equal(decompressed.blocks.length, 2);
  assert.equal(decompressed.header.worldSeed, 133742);

  // Clean fallback when CompressionStream is absent
  const { Replays: NoGzipReplays } = loadReplaysClient({ disableGzip: true });
  const fallbackEncoded = await NoGzipReplays.compressReplayAsync(replay, { gzip: true });
  assert.equal(fallbackEncoded.encoding, 'rle-json');
  const fallbackDecoded = await NoGzipReplays.decompressReplayAsync(fallbackEncoded.data, fallbackEncoded.encoding);
  assert.equal(fallbackDecoded.blocks.length, 2);
});

// -----------------------------------------------------------------------------
// 2. Forward & backward timeline scrubbing restores exact block states
// -----------------------------------------------------------------------------
await runTest('Forward & backward scrubbing restores exact voxel states across overlapping edits & metadata', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  // Pre-existing terrain block at (5, 64, 5) = GRASS (1)
  world.setBlock(5, 64, 5, 1, 0);

  const replay = {
    version: 1,
    header: {
      worldSeed: 99,
      worldMode: 'default',
      dayTime: 0.1,
      weather: 'clear',
      anchor: { x: 5, y: 66, z: 5, yaw: 0, pitch: 0 },
      playerName: 'Architect',
      skin: 'alex'
    },
    durationMs: 4000,
    poses: [
      { t: 0, x: 5, y: 66, z: 5, yaw: 0, pitch: 0, heldItem: 4, swing: 0, sneak: false, sprint: false, fly: false, skin: 'alex' },
      { t: 4000, x: 9, y: 66, z: 5, yaw: 1.5, pitch: -0.2, heldItem: 17, swing: 0.5, sneak: false, sprint: true, fly: false, skin: 'alex' }
    ],
    blocks: [
      // t=500: break GRASS(1) -> AIR(0) at (5,64,5)
      { t: 500, x: 5, y: 64, z: 5, prevId: 1, nextId: 0, prevMeta: 0, nextMeta: 0 },
      // t=1000: place COBBLESTONE(4) at (5,64,5)
      { t: 1000, x: 5, y: 64, z: 5, prevId: 0, nextId: 4, prevMeta: 0, nextMeta: 0 },
      // t=1500: place OAK_STAIRS(55, meta=2) at (6,64,5)
      { t: 1500, x: 6, y: 64, z: 5, prevId: 0, nextId: 55, prevMeta: 0, nextMeta: 2 },
      // t=2500: replace COBBLESTONE(4) -> OAK_LOG(17) at (5,64,5)
      { t: 2500, x: 5, y: 64, z: 5, prevId: 4, nextId: 17, prevMeta: 0, nextMeta: 0 },
      // t=3500: rotate OAK_STAIRS meta 2 -> 6 at (6,64,5)
      { t: 3500, x: 6, y: 64, z: 5, prevId: 55, nextId: 55, prevMeta: 2, nextMeta: 6 }
    ],
    envEvents: [
      { t: 2000, dayTime: 0.65, weather: 'rain' }
    ],
    keyframes: []
  };

  const game = { world, dayTime: 0.1, weather: 'clear', keys: {}, settings: { fovDeg: 75 } };
  await Replays.startPlayback(game, replay, { startPaused: true, silent: true });

  // t=0: original terrain
  assert.equal(world.getBlock(5, 64, 5), 1);
  assert.equal(world.getBlock(6, 64, 5), 0);

  // Forward to t=1200 -> (5,64,5)=4, (6,64,5)=0
  Replays.seek(1200);
  assert.equal(world.getBlock(5, 64, 5), 4);
  assert.equal(world.getBlock(6, 64, 5), 0);
  assert.equal(game.weather, 'clear');

  // Forward to end t=4000 -> (5,64,5)=17, (6,64,5)=55 meta 6, weather=rain
  Replays.seek(4000);
  assert.equal(world.getBlock(5, 64, 5), 17);
  assert.equal(world.getBlock(6, 64, 5), 55);
  assert.equal(world.getMeta(6, 64, 5), 6);
  assert.equal(game.weather, 'rain');

  // Backward to t=2000 -> (5,64,5)=4, (6,64,5)=55 meta 2
  Replays.seek(2000);
  assert.equal(world.getBlock(5, 64, 5), 4);
  assert.equal(world.getBlock(6, 64, 5), 55);
  assert.equal(world.getMeta(6, 64, 5), 2);

  // Backward to t=700 -> (5,64,5)=0 (broken grass), (6,64,5)=0
  Replays.seek(700);
  assert.equal(world.getBlock(5, 64, 5), 0);
  assert.equal(world.getBlock(6, 64, 5), 0);
  assert.equal(game.weather, 'clear');

  // Backward to t=0 -> exact initial GRASS(1) restored!
  Replays.seek(0);
  assert.equal(world.getBlock(5, 64, 5), 1);
  assert.equal(world.getBlock(6, 64, 5), 0);

  // Forward playback at 8x speed advances 1000ms in 0.125s real dt
  Replays.setSpeed(8);
  Replays.setPaused(false);
  const override = Replays.tick(game, 0.125);
  assert.ok(override && override.active);
  assert.equal(Math.round(override.playTimeMs), 1000);
  assert.equal(world.getBlock(5, 64, 5), 4);
  assert.ok(override.actor && Math.abs(override.actor.x - 6.0) < 0.05);

  // Freecam WASD + Space flies independent of recorded actor
  Replays.setCameraMode('freecam');
  const camBefore = Replays.getCameraState();
  game.keys = { KeyW: true, Space: true };
  Replays.tick(game, 0.1);
  const camAfter = Replays.getCameraState();
  assert.ok(camAfter.y > camBefore.y + 0.5, 'Space moves freecam upward');
  assert.ok(Math.hypot(camAfter.x - camBefore.x, camAfter.z - camBefore.z) > 0.5, 'W moves freecam horizontally');

  // Follow & Orbit camera modes work cleanly
  Replays.setCameraMode('follow');
  const followOverride = Replays.tick(game, 0.05);
  assert.equal(followOverride.replayCameraMode, 'follow');
  Replays.setCameraMode('orbit');
  const orbitOverride = Replays.tick(game, 0.05);
  assert.equal(orbitOverride.replayCameraMode, 'orbit');

  // Exiting playback restores world back to t=0 state
  Replays.stopPlayback({ silent: true });
  assert.equal(Replays.isPlaying(), false);
  assert.equal(world.getBlock(5, 64, 5), 1);
});

// -----------------------------------------------------------------------------
// 3. Catmull-Rom camera keyframe interpolation & yaw wraparound
// -----------------------------------------------------------------------------
await runTest('Catmull-Rom camera keyframe spline passes through knots smoothly & unwraps yaw across ±PI', async () => {
  const { Replays } = loadReplaysClient();

  assert.equal(Replays.interpolateKeyframes([], 500), null);

  // Curved path with yaw crossing the +PI / -PI seam (3.0 -> -3.0 rad, delta = +0.283 rad!)
  const kfs = [
    { t: 0, x: 0, y: 70, z: 0, yaw: 2.9, pitch: -0.1, fov: 70 },
    { t: 1000, x: 10, y: 74, z: 0, yaw: 3.05, pitch: -0.2, fov: 75 },
    { t: 2000, x: 20, y: 74, z: 10, yaw: -3.05, pitch: -0.3, fov: 85 },
    { t: 3000, x: 30, y: 70, z: 20, yaw: -2.85, pitch: -0.15, fov: 75 }
  ];

  // Exact knot hit
  const at1000 = Replays.interpolateKeyframes(kfs, 1000);
  assert.ok(Math.abs(at1000.x - 10) < 1e-6);
  assert.ok(Math.abs(at1000.y - 74) < 1e-6);
  assert.ok(Math.abs(at1000.z - 0) < 1e-6);

  // Midpoint t=1500 between k1(10,74,0) and k2(20,74,10)
  const mid = Replays.interpolateKeyframes(kfs, 1500);
  assert.ok(Math.abs(mid.x - 15) < 0.01, `Expected smooth x ~ 15, got ${mid.x}`);
  // Catmull-Rom bows slightly above 74 due to k0.y=70, k1.y=74, k2.y=74, k3.y=70 -> y = 74.5!
  assert.ok(mid.y > 74.1 && mid.y < 75.0, `Expected Catmull-Rom cubic arch y ~ 74.5, got ${mid.y}`);
  // Yaw at midpoint across +3.05 to -3.05 must stay near ±PI (never jump through 0!)
  const distFromPi = Math.min(Math.abs(mid.yaw - Math.PI), Math.abs(mid.yaw + Math.PI));
  assert.ok(distFromPi < 0.15, `Expected continuous yaw near ±PI, got ${mid.yaw}`);

  // Clamping outside range
  const before = Replays.interpolateKeyframes(kfs, -100);
  assert.equal(before.x, 0);
  const after = Replays.interpolateKeyframes(kfs, 5000);
  assert.equal(after.x, 30);

  // Active playback with keyframes overrides camera smoothly
  const world = createMockWorld();
  const game = { world, dayTime: 0.2, weather: 'clear', keys: {}, settings: { fovDeg: 75 } };
  await Replays.startPlayback(game, {
    version: 1,
    header: { worldSeed: 1, worldMode: 'default', anchor: { x: 0, y: 70, z: 0, yaw: 0, pitch: 0 } },
    durationMs: 3000,
    poses: [],
    blocks: [],
    envEvents: [],
    keyframes: []
  }, { startPaused: true, silent: true });

  for (const kf of kfs) Replays.addKeyframe(kf);
  assert.equal(Replays.getKeyframes().length, 4);
  Replays.seek(1500);
  const cam = Replays.getCameraState();
  assert.equal(cam.useKeyframes, true);
  assert.ok(Math.abs(cam.x - mid.x) < 1e-4);
  assert.ok(Math.abs(cam.y - mid.y) < 1e-4);
  Replays.clearKeyframes();
  assert.equal(Replays.getKeyframes().length, 0);
  Replays.stopPlayback({ silent: true });
});

// -----------------------------------------------------------------------------
// 4. .ovreplay JSON export/import + prototype-pollution safety
// -----------------------------------------------------------------------------
await runTest('.ovreplay export/import preserves replay data and strips prototype-pollution keys', async () => {
  const { Replays } = loadReplaysClient();
  const sample = {
    version: 1,
    header: { worldSeed: 4242, worldMode: 'skyblock', anchor: { x: 0, y: 65, z: 0, yaw: 0, pitch: 0 }, playerName: 'Builder' },
    durationMs: 1200,
    poses: [{ t: 0, x: 0, y: 65, z: 0, yaw: 0, pitch: 0, heldItem: 1, swing: 0, sneak: false, sprint: false, fly: false, skin: 'steve' }],
    blocks: [{ t: 400, x: 1, y: 65, z: 1, prevId: 0, nextId: 4, prevMeta: 0, nextMeta: 0 }],
    envEvents: [],
    keyframes: [{ t: 0, x: 5, y: 70, z: 5, yaw: 0.5, pitch: -0.2, fov: 75 }]
  };
  const jsonStr = Replays.exportReplayJSON(sample, { title: 'Sky Island Tower', description: 'Built in 1.2s' });
  const poisoned = jsonStr.replace('{', '{"__proto__":{"ovPolluted":true},');
  const imported = Replays.importReplayJSON(poisoned);
  assert.equal(({}).ovPolluted, undefined, 'Object.prototype must never be polluted');
  assert.equal(imported.title, 'Sky Island Tower');
  assert.equal(imported.replay.header.worldSeed, 4242);
  assert.equal(imported.replay.blocks.length, 1);
  assert.equal(imported.replay.keyframes.length, 1);
});

// -----------------------------------------------------------------------------
// 5. Backend API: env.STORAGE upload/get/delete + MySQL fallback
// -----------------------------------------------------------------------------
await runTest('Backend /api/replays uses env.STORAGE (private) when present and falls back to MySQL payload_blob', async () => {
  const db = createMockMySqlDB();
  const storage = createMockStorage();
  const alice = await registerUser(db, 'AliceBuilder', 'Passw0rd123!');
  const pngThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const payloadObj = { __ovReplay: 1, h: { seed: 777, mode: 'default' }, dur: 2500, sk: ['steve'], p: [], b: [[100, 1, 64, 2, 0, 4]], e: [], k: [] };

  // 5a. Publish WITH env.STORAGE
  const pubRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: {
      title: 'Castle Gatehouse',
      description: 'Stone brick gatehouse time-lapse',
      worldSeed: 777,
      worldMode: 'default',
      durationMs: 2500,
      eventCount: 1,
      visibility: 'public',
      thumbData: pngThumb,
      payloadEncoding: 'rle-json',
      payload: JSON.stringify(payloadObj)
    }
  }), { env: { DB: db, STORAGE: storage } });

  assert.equal(pubRes.status, 201);
  const pubData = await pubRes.json();
  assert.equal(pubData.ok, true);
  assert.equal(pubData.replay.storageBackend, 'storage');
  assert.equal(storage.calls.upload, 1);
  assert.equal(storage.calls.lastUploadOpts.public, false, 'Storage object must be private');

  // Verify MySQL row has storage_id set and payload_blob empty
  const dbRow = db.tables.get('ov_replays').rows.find((r) => r.id === pubData.replay.id);
  assert.ok(dbRow.storage_id.length === 32);
  assert.equal(dbRow.payload_blob, '');

  // Fetch by id -> loads from env.STORAGE and increments views
  const getRes = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${pubData.replay.id}`),
    { env: { DB: db, STORAGE: storage } }
  );
  assert.equal(getRes.status, 200);
  const getData = await getRes.json();
  assert.equal(getData.replay.storageBackend, 'storage');
  assert.equal(getData.replay.views, 1);
  assert.deepEqual(getData.replay.payload.b, [[100, 1, 64, 2, 0, 4]]);
  assert.equal(getData.replay.shareToken, undefined, 'Non-owner GET must not leak shareToken');

  // 5b. Publish WITHOUT env.STORAGE -> MySQL payload_blob fallback
  const fallbackRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: {
      title: 'MySQL Fallback Build',
      description: 'Stored directly in payload_blob',
      worldSeed: 888,
      worldMode: 'superflat',
      durationMs: 1200,
      eventCount: 5,
      visibility: 'public',
      payloadEncoding: 'rle-json',
      payload: JSON.stringify(payloadObj)
    }
  }), { env: { DB: db } });

  assert.equal(fallbackRes.status, 201);
  const fbData = await fallbackRes.json();
  assert.equal(fbData.replay.storageBackend, 'mysql');
  const fbDbRow = db.tables.get('ov_replays').rows.find((r) => r.id === fbData.replay.id);
  assert.equal(fbDbRow.storage_id, '');
  assert.ok(fbDbRow.payload_blob.length > 20);

  // Browse listing excludes heavy payload_blob
  const listRes = await replaysFn.GET(
    makeRequest('https://openvoxel.space.fast/api/replays?sort=newest&limit=10'),
    { env: { DB: db } }
  );
  const listData = await listRes.json();
  assert.equal(listRes.status, 200);
  assert.equal(listData.replays.length, 2);
  for (const item of listData.replays) {
    assert.equal(item.payload, undefined, 'Browse list must omit heavy payload');
    assert.equal(item.payload_blob, undefined, 'Browse list must omit payload_blob');
  }

  // Owner DELETE cleans up env.STORAGE object
  const delRes = await replaysFn.DELETE(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${pubData.replay.id}`, {
      method: 'DELETE',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` }
    }),
    { env: { DB: db, STORAGE: storage } }
  );
  assert.equal(delRes.status, 200);
  const delData = await delRes.json();
  assert.equal(delData.deleted, true);
  assert.equal(delData.storageDeleted, true);
  assert.equal(storage.objects.size, 0, 'Storage object must be deleted on replay delete');
});

// -----------------------------------------------------------------------------
// 6. Visibility enforcement (public / unlisted + share_token / private) & Likes
// -----------------------------------------------------------------------------
await runTest('Visibility enforcement (public/unlisted/private), share tokens, deduplicated likes, and owner-only delete', async () => {
  const db = createMockMySqlDB();
  const alice = await registerUser(db, 'AliceVis', 'Passw0rd123!');
  const bob = await registerUser(db, 'BobViewer', 'Passw0rd456!');
  const stream = JSON.stringify({ __ovReplay: 1, h: { seed: 1 }, dur: 500, sk: ['steve'], p: [], b: [], e: [], k: [] });

  async function publishAs(user, title, visibility) {
    const r = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${user.token}` },
      body: { title, durationMs: 500, eventCount: 1, visibility, payload: stream }
    }), { env: { DB: db } });
    assert.equal(r.status, 201);
    return (await r.json()).replay;
  }

  const pubRep = await publishAs(alice, 'Public Plaza', 'public');
  const unlRep = await publishAs(alice, 'Unlisted Secret Build', 'unlisted');
  const prvRep = await publishAs(alice, 'Private Draft', 'private');

  // Public browse only shows public replay; owner's myReplays shows all 3 with shareTokens
  const bobList = await (await replaysFn.GET(
    makeRequest('https://openvoxel.space.fast/api/replays', { headers: { Authorization: `Bearer ${bob.token}` } }),
    { env: { DB: db } }
  )).json();
  assert.equal(bobList.replays.length, 1);
  assert.equal(bobList.replays[0].id, pubRep.id);
  assert.equal(bobList.replays[0].shareToken, undefined);

  const aliceList = await (await replaysFn.GET(
    makeRequest('https://openvoxel.space.fast/api/replays', { headers: { Authorization: `Bearer ${alice.token}` } }),
    { env: { DB: db } }
  )).json();
  assert.equal(aliceList.myReplays.length, 3);
  assert.ok(aliceList.myReplays.find((r) => r.id === unlRep.id).shareToken === unlRep.shareToken);

  // Unlisted: no token -> 403; wrong token -> 403; valid token -> 200; owner without token -> 200
  const unlNoTok = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${unlRep.id}`),
    { env: { DB: db } }
  );
  assert.equal(unlNoTok.status, 403);

  const unlBadTok = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${unlRep.id}&token=wrongtoken123456`),
    { env: { DB: db } }
  );
  assert.equal(unlBadTok.status, 403);

  const unlGoodTok = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${unlRep.id}&token=${unlRep.shareToken}`),
    { env: { DB: db } }
  );
  assert.equal(unlGoodTok.status, 200);

  const unlOwner = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${unlRep.id}`, {
      headers: { Authorization: `Bearer ${alice.token}` }
    }),
    { env: { DB: db } }
  );
  assert.equal(unlOwner.status, 200);

  // Private: non-owner even WITH shareToken -> 403; owner -> 200
  const prvBob = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${prvRep.id}&token=${prvRep.shareToken}`, {
      headers: { Authorization: `Bearer ${bob.token}` }
    }),
    { env: { DB: db } }
  );
  assert.equal(prvBob.status, 403);

  const prvOwner = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${prvRep.id}`, {
      headers: { Authorization: `Bearer ${alice.token}` }
    }),
    { env: { DB: db } }
  );
  assert.equal(prvOwner.status, 200);

  // Deduplicated like toggle (auth required)
  const guestLike = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast' },
    body: { action: 'like', id: pubRep.id }
  }), { env: { DB: db } });
  assert.equal(guestLike.status, 401);

  const bobLike1 = await (await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${bob.token}` },
    body: { action: 'like', id: pubRep.id }
  }), { env: { DB: db } })).json();
  assert.equal(bobLike1.liked, true);
  assert.equal(bobLike1.likes, 1);

  const aliceLike1 = await (await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: { action: 'like', id: pubRep.id }
  }), { env: { DB: db } })).json();
  assert.equal(aliceLike1.liked, true);
  assert.equal(aliceLike1.likes, 2);

  // Bob likes again -> toggles OFF cleanly (deduplicated!)
  const bobUnlike = await (await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${bob.token}` },
    body: { action: 'like', id: pubRep.id }
  }), { env: { DB: db } })).json();
  assert.equal(bobUnlike.liked, false);
  assert.equal(bobUnlike.likes, 1);

  // Non-owner cannot delete Alice's replay -> 403
  const bobDel = await replaysFn.DELETE(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${pubRep.id}`, {
      method: 'DELETE',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${bob.token}` }
    }),
    { env: { DB: db } }
  );
  assert.equal(bobDel.status, 403);
});

// -----------------------------------------------------------------------------
// 7. Security controls: SVG rejection, 4.5 MiB cap, 25 quota, CORS/CSRF, 500s
// -----------------------------------------------------------------------------
await runTest('Security: SVG thumbnail rejection, 4.5 MiB payload cap, 25-replay quota, strict CORS/CSRF & generic 500s', async () => {
  const db = createMockMySqlDB();
  const alice = await registerUser(db, 'AliceSec', 'Passw0rd123!');
  const validStream = JSON.stringify({ __ovReplay: 1, h: { seed: 1 }, dur: 100, sk: ['steve'], p: [], b: [], e: [], k: [] });

  // SVG thumbnail MUST be rejected
  const svgRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: {
      title: 'SVG Attack',
      durationMs: 100,
      thumbData: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      payload: validStream
    }
  }), { env: { DB: db } });
  assert.equal(svgRes.status, 400, 'SVG data URI thumbnail must be rejected with 400');

  // Strict 4.5 MiB payload cap -> 413
  const oversized = 'A'.repeat(Math.floor(4.6 * 1024 * 1024));
  const bigRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: {
      title: 'Oversized Replay',
      durationMs: 100,
      payloadEncoding: 'gzip-b64',
      payload: oversized
    }
  }), { env: { DB: db } });
  assert.equal(bigRes.status, 413, 'Payload > 4.5 MiB must be rejected with 413');

  // Strict CORS: allowed origin reflected, evil origin omitted + security headers present
  const optGood = await replaysFn.OPTIONS(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'OPTIONS',
    headers: { Origin: 'https://openvoxel.space.fast' }
  }));
  assert.equal(optGood.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');
  assert.equal(optGood.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(optGood.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(optGood.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  const optEvil = await replaysFn.OPTIONS(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.attacker.test' }
  }));
  assert.equal(optEvil.headers.get('Access-Control-Allow-Origin'), null, 'Disallowed origin must NOT be reflected');

  // CSRF Origin & Sec-Fetch-Site rejection on mutations
  const csrfOrigin = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://evil.attacker.test', Authorization: `Bearer ${alice.token}` },
    body: { title: 'CSRF Test', durationMs: 100, payload: validStream }
  }), { env: { DB: db } });
  assert.equal(csrfOrigin.status, 403);

  const csrfFetchSite = await replaysFn.DELETE(makeRequest('https://openvoxel.space.fast/api/replays?id=rep_12345678', {
    method: 'DELETE',
    headers: { 'Sec-Fetch-Site': 'cross-site', Authorization: `Bearer ${alice.token}` }
  }), { env: { DB: db } });
  assert.equal(csrfFetchSite.status, 403);

  // Max 25 replays per user quota
  for (let i = 0; i < 25; i++) {
    const r = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
      body: { title: `Build #${i + 1}`, durationMs: 100, payload: validStream }
    }), { env: { DB: db } });
    assert.equal(r.status, 201);
  }
  const overQuota = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: { title: 'Build #26 Over Limit', durationMs: 100, payload: validStream }
  }), { env: { DB: db } });
  assert.equal(overQuota.status, 403);
  const oqData = await overQuota.json();
  assert.equal(oqData.code, 'QUOTA_EXCEEDED');

  // Generic 500 error does NOT leak internal DB error message
  const brokenDb = {
    prepare() {
      return {
        bind() { return this; },
        async first() { throw new Error('SENSITIVE_SQL_PASSWORD_LEAK'); },
        async all() { throw new Error('SENSITIVE_SQL_PASSWORD_LEAK'); },
        async run() { throw new Error('SENSITIVE_SQL_PASSWORD_LEAK'); }
      };
    }
  };
  const errRes = await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays'), { env: { DB: brokenDb } });
  assert.equal(errRes.status, 500);
  const errText = await errRes.text();
  assert.ok(!errText.includes('SENSITIVE_SQL_PASSWORD_LEAK'), '500 response must not leak raw err.message');

  // Prototype-safe JSON parsing on backend POST
  const protoRaw = '{"__proto__":{"backendPolluted":true},"title":"Safe Replay","durationMs":100,"payload":"{\\"__ovReplay\\":1,\\"h\\":{\\"seed\\":1},\\"dur\\":100,\\"sk\\":[\\"steve\\"],\\"p\\":[],\\"b\\":[],\\"e\\":[],\\"k\\":[]}"}';
  const protoRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
    body: protoRaw
  }), { env: { DB: createMockMySqlDB() } });
  assert.equal(({}).backendPolluted, undefined, 'Backend JSON parsing must never pollute Object.prototype');
  assert.ok(protoRes.status === 401 || protoRes.status === 201);
});

// -----------------------------------------------------------------------------
// 8. Browse sorting (newest vs popular), pagination & search filtering
// -----------------------------------------------------------------------------
await runTest('Browse endpoint supports newest/popular sorting, pagination, and search query', async () => {
  const db = createMockMySqlDB();
  const alice = await registerUser(db, 'AliceSort', 'Passw0rd123!');
  const bob = await registerUser(db, 'BobSort', 'Passw0rd456!');
  const stream = JSON.stringify({ __ovReplay: 1, h: { seed: 1 }, dur: 500, sk: ['steve'], p: [], b: [], e: [], k: [] });

  async function pub(title) {
    const r = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
      body: { title, durationMs: 500, visibility: 'public', payload: stream }
    }), { env: { DB: db } });
    return (await r.json()).replay;
  }

  const r1 = await pub('Alpha Tower');
  // Adjust created_at deterministically to guarantee distinct timestamps
  db.tables.get('ov_replays').rows.find((r) => r.id === r1.id).created_at = 1000;
  const r2 = await pub('Beta Bridge');
  db.tables.get('ov_replays').rows.find((r) => r.id === r2.id).created_at = 2000;
  const r3 = await pub('Gamma Castle');
  db.tables.get('ov_replays').rows.find((r) => r.id === r3.id).created_at = 3000;

  // Like r1 twice (alice + bob) so r1 is most popular
  for (const u of [alice, bob]) {
    await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${u.token}` },
      body: { action: 'like', id: r1.id }
    }), { env: { DB: db } });
  }

  const newest = await (await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays?sort=newest&limit=2&offset=0'), { env: { DB: db } })).json();
  assert.equal(newest.replays.length, 2);
  assert.equal(newest.replays[0].id, r3.id);
  assert.equal(newest.replays[1].id, r2.id);
  assert.equal(newest.pagination.total, 3);
  assert.equal(newest.pagination.hasMore, true);

  const page2 = await (await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays?sort=newest&limit=2&offset=2'), { env: { DB: db } })).json();
  assert.equal(page2.replays.length, 1);
  assert.equal(page2.replays[0].id, r1.id);
  assert.equal(page2.pagination.hasMore, false);

  const popular = await (await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays?sort=popular&limit=3'), { env: { DB: db } })).json();
  assert.equal(popular.replays[0].id, r1.id, 'Most-liked replay must rank first under sort=popular');

  const searched = await (await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays?q=bridge'), { env: { DB: db } })).json();
  assert.equal(searched.replays.length, 1);
  assert.equal(searched.replays[0].id, r2.id);
});

// -----------------------------------------------------------------------------
// 9. Client UI XSS escaping + build.mjs static source hygiene compliance
// -----------------------------------------------------------------------------
await runTest('Client UI markup strictly escapes XSS payloads, drops SVG thumbnails, and passes build.mjs source checks', async () => {
  const { Replays } = loadReplaysClient();
  const maliciousItem = {
    id: 'rep_" onclick="alert(1)',
    title: '<script>alert("xss")</script>Castle',
    ownerName: '<img src=x onerror=alert(2)>',
    description: '"><svg onload=alert(3)>',
    worldMode: 'default<script>',
    visibility: 'public',
    durationMs: 42000,
    eventCount: 128,
    views: 5,
    likes: 2,
    thumbData: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+'
  };

  const html = Replays.renderReplayCardHtml(maliciousItem, { isMine: true, liked: false });
  assert.ok(!html.includes('<script>'), 'Raw <script> tag must never appear in card HTML');
  assert.ok(!html.includes('<img src=x'), 'Raw injected <img> tag must never appear');
  assert.ok(!html.includes('<svg'), 'Raw injected <svg> tag must never appear');
  assert.ok(!html.includes('data:image/svg+xml'), 'SVG thumbnail must be stripped/ignored');
  assert.ok(!html.includes('" onclick="alert(1)"'), 'Attribute breakout must be escaped');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;Castle'), 'Title must be HTML-escaped');
  assert.ok(html.includes('ov-rep-thumb-empty'), 'Fallback placeholder rendered instead of SVG thumb');

  // Verify build.mjs static hygiene rules on src/replays.js (zero external URLs, zero </script, zero <link)
  const srcCode = fs.readFileSync(path.join(SRC, 'replays.js'), 'utf8');
  assert.equal(/https?:\/\//i.test(srcCode), false, 'src/replays.js must not contain hardcoded external URLs');
  assert.equal(/<\/script/i.test(srcCode), false, 'src/replays.js must not contain </script tags');
  assert.equal(/<link\b/i.test(srcCode), false, 'src/replays.js must not contain <link tags');
});

// -----------------------------------------------------------------------------
// 10. Default POV mode, smooth interpolation & Freecam studio drawer toggle
// -----------------------------------------------------------------------------
await runTest('Default POV camera mode smoothly interpolates pose/yaw/eye-height, hides duplicate avatar, and toggles 3D studio drawer', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  const game = {
    world,
    player: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 },
    keys: {}
  };

  // Build a deterministic 10-second replay crossing yaw ±PI boundary and crouch transition
  const replayObj = {
    version: 1,
    durationMs: 10000,
    header: {
      dayTime: 0.25,
      dayCount: 1,
      weather: 'clear',
      worldSeed: 1,
      worldMode: 'default',
      dimension: 'overworld',
      playerName: 'Luke',
      skin: 'steve',
      anchor: { x: 10, y: 64, z: 20, yaw: 3.04, pitch: 0.1 }
    },
    poses: [
      { t: 0, x: 10, y: 64, z: 20, yaw: 3.04, pitch: 0.1, sneak: false, heldItem: 2, swing: 0 },
      { t: 5000, x: 20, y: 66, z: 30, yaw: -3.04, pitch: -0.1, sneak: true, heldItem: 2, swing: 0.5 },
      { t: 10000, x: 30, y: 68, z: 40, yaw: -2.84, pitch: 0.0, sneak: false, heldItem: 3, swing: 0 }
    ],
    blocks: [],
    envEvents: []
  };

  const started = await Replays.startPlayback(game, replayObj, { title: 'POV Smooth Test', author: 'Luke' });
  assert.ok(started && started.durationMs === 10000, 'Playback must start and resolve decoded replay');
  assert.equal(Replays.isPlaying(), true, 'isPlaying() must be true');
  assert.equal(Replays.getCameraState().mode, 'pov', 'Default camera mode must be pov');
  assert.equal(Replays.isStudioOpen(), false, 'Freecam 3D studio drawer must be closed by default');
  assert.equal(Replays.getPlaybackStatus().paused, false, 'Playback must autoplay immediately');

  // Seek halfway between sample 0 (t=0) and sample 1 (t=5000) -> t=2500
  Replays.seek(2500);
  const ov = Replays.getRenderOverride();
  assert.ok(ov && ov.active, 'Render override must be active');
  assert.equal(ov.cameraMode, 0, 'Render override forces first-person cameraMode=0 on renderer');
  assert.equal(Replays.getCameraState().mode, 'pov');
  assert.equal(ov.showActor, false, 'POV mode must hide duplicate player avatar so it never blocks camera');
  assert.equal(ov.hideActor, true);

  // Smooth linear interpolation of position + crouch eye height (1.62 -> 1.35 => 1.485 at 50%)
  assert.ok(Math.abs(ov.camPos[0] - 15) < 0.001, `Expected x=15, got ${ov.camPos[0]}`);
  assert.ok(Math.abs(ov.camPos[1] - (65 + 1.485)) < 0.005, `Expected eye y=66.485, got ${ov.camPos[1]}`);
  assert.ok(Math.abs(ov.camPos[2] - 25) < 0.001, `Expected z=25, got ${ov.camPos[2]}`);

  // Shortest-angle yaw unwrap across ±PI: 3.04 -> -3.04 wraps through PI (~3.14159), NOT 0!
  assert.ok(Math.abs(Math.abs(ov.yaw) - Math.PI) < 0.02, `Yaw must unwrap across ±PI, got ${ov.yaw}`);
  assert.ok(Math.abs(ov.pitch - 0) < 0.001, `Expected interpolated pitch=0, got ${ov.pitch}`);

  // Switching to 3rd person ('follow') reveals actor and keeps studio closed
  Replays.setCameraMode('follow');
  assert.equal(Replays.getRenderOverride().showActor, true, '3rd person mode must render the actor');
  assert.equal(Replays.isStudioOpen(), false, 'Studio drawer stays closed in 3rd person');

  // Switching to 3D Freecam opens studio drawer automatically; returning to POV closes it
  Replays.setCameraMode('freecam');
  assert.equal(Replays.getCameraState().mode, 'freecam');
  assert.equal(Replays.getRenderOverride().showActor, true, 'Freecam renders actor');
  assert.equal(Replays.isStudioOpen(), true, 'Switching to freecam opens 3D studio drawer');

  Replays.setStudioOpen(false);
  assert.equal(Replays.isStudioOpen(), false, 'setStudioOpen(false) closes drawer');
  Replays.setStudioOpen(true);
  assert.equal(Replays.isStudioOpen(), true, 'setStudioOpen(true) opens drawer');

  Replays.setCameraMode('pov');
  assert.equal(Replays.isStudioOpen(), false, 'Returning to POV hides studio drawer cleanly');
  Replays.stopPlayback();
});

// -----------------------------------------------------------------------------
// 11. Video keyboard shortcuts (Space/K, J/L, Arrows, 0-9, M mute, Esc, input guard)
// -----------------------------------------------------------------------------
await runTest('Video keyboard shortcuts handle play/pause, ±5s seek, 0-9 jump, M mute, and ignore focused inputs', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  let mutedState = false;
  const game = {
    world,
    player: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 },
    keys: {},
    audio: {
      isMuted() { return mutedState; },
      setMuted(v) { mutedState = !!v; }
    }
  };

  const replayObj = {
    version: 1,
    durationMs: 20000,
    header: {
      dayTime: 0.2,
      weather: 'clear',
      worldSeed: 1,
      worldMode: 'default',
      dimension: 'overworld',
      anchor: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 }
    },
    poses: [
      { t: 0, x: 0, y: 64, z: 0, yaw: 0, pitch: 0 },
      { t: 20000, x: 20, y: 64, z: 0, yaw: 0, pitch: 0 }
    ],
    blocks: [],
    envEvents: []
  };

  await Replays.startPlayback(game, replayObj, { title: 'Shortcut Test' });
  const mkEvt = (code, extra = {}) => {
    let prevented = false;
    return {
      code,
      key: extra.key || '',
      target: extra.target || null,
      ctrlKey: !!extra.ctrlKey,
      metaKey: !!extra.metaKey,
      altKey: !!extra.altKey,
      preventDefault() { prevented = true; },
      get prevented() { return prevented; }
    };
  };

  // Space pauses, K resumes
  let ev = mkEvt('Space');
  assert.equal(Replays.handleKeyDown(ev), true);
  assert.equal(ev.prevented, true);
  assert.equal(Replays.getPlaybackStatus().paused, true, 'Space must pause playback');

  ev = mkEvt('KeyK');
  assert.equal(Replays.handleKeyDown(ev), true);
  assert.equal(Replays.getPlaybackStatus().paused, false, 'K must resume playback');

  // ArrowRight & L seek +5s; ArrowLeft & J seek -5s
  Replays.seek(2000);
  assert.equal(Replays.handleKeyDown(mkEvt('ArrowRight')), true);
  assert.equal(Replays.getPlaybackStatus().playTimeMs, 7000, 'ArrowRight seeks +5000ms');

  assert.equal(Replays.handleKeyDown(mkEvt('KeyL')), true);
  assert.equal(Replays.getPlaybackStatus().playTimeMs, 12000, 'L seeks +5000ms');

  assert.equal(Replays.handleKeyDown(mkEvt('ArrowLeft')), true);
  assert.equal(Replays.getPlaybackStatus().playTimeMs, 7000, 'ArrowLeft seeks -5000ms');

  assert.equal(Replays.handleKeyDown(mkEvt('KeyJ')), true);
  assert.equal(Replays.getPlaybackStatus().playTimeMs, 2000, 'J seeks -5000ms');

  // Digit 0-9 jump to 0%..90%
  assert.equal(Replays.handleKeyDown(mkEvt('Digit5')), true);
  assert.equal(Replays.getPlaybackStatus().playTimeMs, 10000, 'Digit5 jumps to 50% (10000ms)');

  assert.equal(Replays.handleKeyDown(mkEvt('Digit0')), true);
  assert.equal(Replays.getPlaybackStatus().playTimeMs, 0, 'Digit0 jumps to 0% (0ms)');

  assert.equal(Replays.handleKeyDown(mkEvt('Digit9')), true);
  assert.equal(Replays.getPlaybackStatus().playTimeMs, 18000, 'Digit9 jumps to 90% (18000ms)');

  // M toggles mute without opening World Map, and stopPlayback restores prior mute state
  assert.equal(mutedState, false);
  assert.equal(Replays.handleKeyDown(mkEvt('KeyM')), true);
  assert.equal(mutedState, true, 'KeyM must mute game audio');
  assert.equal(Replays.isMuted(), true);

  // Shortcuts must be ignored when typing in an input / textarea
  const inputEv = mkEvt('Space', { target: { tagName: 'INPUT' } });
  assert.equal(Replays.handleKeyDown(inputEv), false, 'Must ignore shortcuts when an INPUT is focused');
  assert.equal(Replays.getPlaybackStatus().paused, false, 'Playback state unchanged when input focused');

  // Stop playback restores original audio mute state (false)
  Replays.stopPlayback();
  assert.equal(mutedState, false, 'stopPlayback must restore prior audio mute state');
});

// -----------------------------------------------------------------------------
// 12. Theater HUD hide/restore, auto-hide controls state, and end-screen state
// -----------------------------------------------------------------------------
await runTest('Theater mode hides gameplay HUD & releases pointer lock, restores cleanly on exit, auto-hides controls, and handles end screen', async () => {
  // Minimal mock DOM with gameplay HUD elements and classList/style tracking
  const makeClassList = () => {
    const s = new Set();
    return {
      add(c) { s.add(c); },
      remove(c) { s.delete(c); },
      contains(c) { return s.has(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (s.has(c)) { s.delete(c); return false; }
          s.add(c); return true;
        }
        if (force) s.add(c); else s.delete(c);
        return !!force;
      }
    };
  };
  const makeEl = (id, initialDisplay = '') => ({
    id,
    style: { display: initialDisplay },
    classList: makeClassList(),
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    contains() { return false; }
  });

  const hudIds = ['hud', 'hud-top-left', 'mini-hud', 'fps-counter-hud', 'crosshair', 'hotbar', 'status-bars', 'chat-wrap'];
  const elMap = new Map();
  for (const id of hudIds) elMap.set(id, makeEl(id, id === 'hud' ? 'block' : ''));
  const bodyEl = makeEl('body');
  let exitPointerLockCalls = 0;

  const mockDoc = {
    body: bodyEl,
    head: null,
    pointerLockElement: { id: 'game-canvas' },
    fullscreenElement: null,
    activeElement: null,
    exitPointerLock() {
      exitPointerLockCalls++;
      mockDoc.pointerLockElement = null;
    },
    getElementById(id) { return elMap.get(id) || null; },
    createElement() { return makeEl('dyn'); },
    addEventListener() {},
    removeEventListener() {}
  };

  const { Replays } = loadReplaysClient({ document: mockDoc });
  const world = createMockWorld();
  const game = { world, player: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 }, keys: {} };
  const replayObj = {
    version: 1,
    durationMs: 4000,
    header: {
      dayTime: 0.2,
      weather: 'clear',
      worldSeed: 1,
      worldMode: 'default',
      dimension: 'overworld',
      anchor: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 }
    },
    poses: [
      { t: 0, x: 0, y: 64, z: 0, yaw: 0, pitch: 0 },
      { t: 4000, x: 4, y: 64, z: 0, yaw: 0, pitch: 0 }
    ],
    blocks: [],
    envEvents: []
  };

  await Replays.startPlayback(game, replayObj, { title: 'Theater HUD Test' });

  // Pointer lock released & all gameplay HUD elements hidden
  assert.equal(exitPointerLockCalls, 1, 'startPlayback must release active pointer lock');
  assert.equal(bodyEl.classList.contains('ov-replay-theater'), true, 'body must have ov-replay-theater class');
  for (const id of hudIds) {
    assert.equal(elMap.get(id).style.display, 'none', `#${id} must be hidden during replay playback`);
  }

  // Controls visible initially, then auto-hide after >2.5s of playback without pointer activity
  assert.equal(Replays.areControlsVisible(), true, 'Controls visible immediately on playback start');
  for (let i = 0; i < 5; i++) Replays.tick(game, 0.2); // 1.0s elapsed
  assert.equal(Replays.areControlsVisible(), true, 'Controls remain visible at 1.0s');
  for (let i = 0; i < 9; i++) Replays.tick(game, 0.2); // 2.8s elapsed > 2.5s
  assert.equal(Replays.areControlsVisible(), false, 'Controls auto-hide after 2.5s of mouse inactivity while playing');

  // Pausing immediately reveals controls and keeps them visible
  Replays.setPaused(true);
  assert.equal(Replays.areControlsVisible(), true, 'Pausing immediately shows controls');
  for (let i = 0; i < 15; i++) Replays.tick(game, 0.2); // 3.0s while paused
  assert.equal(Replays.areControlsVisible(), true, 'Controls never auto-hide while paused');

  // Playing to the end enters ended state and reveals end-screen & controls
  Replays.setPaused(false);
  for (let i = 0; i < 10; i++) Replays.tick(game, 0.2); // advances past 4000ms
  assert.equal(Replays.isEnded(), true, 'Reaching durationMs sets ended state');
  assert.equal(Replays.getPlaybackStatus().paused, true, 'Reaching end pauses playback');
  assert.equal(Replays.areControlsVisible(), true, 'Controls remain visible on end screen');

  // Watch Again (restart) clears ended state and resumes from t=0
  Replays.restart();
  assert.equal(Replays.isEnded(), false, 'restart() clears ended state');
  assert.equal(Replays.getPlaybackStatus().paused, false, 'restart() resumes playback');
  assert.equal(Replays.getPlaybackStatus().playTimeMs, 0, 'restart() seeks back to 0ms');

  // stopPlayback restores every HUD element's exact prior inline display and removes theater class
  Replays.stopPlayback();
  assert.equal(bodyEl.classList.contains('ov-replay-theater'), false, 'ov-replay-theater class removed on stop');
  assert.equal(elMap.get('hud').style.display, 'block', '#hud prior display value restored');
  for (const id of hudIds.slice(1)) {
    assert.equal(elMap.get(id).style.display, '', `#${id} inline display restored cleanly`);
  }
});

// -----------------------------------------------------------------------------
// 13. Held items, offhand, armor, swings & v1 backwards-compatibility
// -----------------------------------------------------------------------------
await runTest('Records & plays back held items (getSelected), offhand, armor, swings, grounded/vx/vz in 1P POV & 3P actor, with v1 backwards-compat', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  let selectedSlot = { id: 162, count: 1 }; // e.g. Diamond Sword
  let offhandSlot = { id: 187, count: 1 };  // Shield
  const armorArr = [{ id: 210 }, { id: 211 }, null, { id: 213 }];

  const player = {
    x: 0, y: 64, z: 0, yaw: 0.2, pitch: -0.1,
    swingProgress: 0, sneaking: false, sprinting: false, flying: false, onGround: true, isBlocking: false,
    skin: 'steve',
    inventory: {
      getSelected() { return selectedSlot; },
      getOffhand() { return offhandSlot; },
      armor: armorArr
    }
  };
  const game = { world, player, dayTime: 0.2, weather: 'clear', settings: { fovDeg: 75 }, keys: {} };

  Replays.startRecording(game, { silent: true });
  for (let i = 1; i <= 10; i++) {
    player.x += 0.4;
    player.z += 0.2;
    player.swingProgress = i === 4 ? 0.65 : (i === 5 ? 0.9 : 0);
    player.onGround = i !== 6;
    player.sprinting = i >= 3;
    if (i === 6) {
      selectedSlot = { id: 4, count: 64 }; // Switch to Cobblestone
      offhandSlot = { id: 32, count: 16 }; // Switch offhand to Torch
      armorArr[2] = { id: 212 };           // Equip leggings
    }
    Replays.tick(game, 0.1);
  }
  const recorded = Replays.stopRecording({ silent: true });
  assert.ok(recorded.poses.length >= 6);
  assert.equal(recorded.poses[0].heldItem, 162, 'Initial heldItem read via inventory.getSelected()');
  assert.equal(recorded.poses[0].offhandItem, 187, 'Initial offhandItem read via inventory.getOffhand()');
  assert.deepEqual(Array.from(recorded.poses[0].armor), [210, 211, 0, 213], 'Initial 4-slot armor recorded');

  // Compact delta serialize & deserialize round-trip
  const packed = Replays.serializeReplay(recorded);
  const parsedRaw = JSON.parse(packed.data);
  // Most unchanged-equipment frames remain compact 10-element tuples
  assert.ok(parsedRaw.p.some((t) => Array.isArray(t) && t.length === 10), 'Unchanged equipment stays compact 10-element tuple');
  const decoded = Replays.deserializeReplay(packed.data);
  assert.equal(decoded.poses[0].heldItem, 162);
  assert.equal(decoded.poses[0].offhandItem, 187);
  assert.deepEqual(Array.from(decoded.poses[0].armor), [210, 211, 0, 213]);
  const lastDecoded = decoded.poses[decoded.poses.length - 1];
  assert.equal(lastDecoded.heldItem, 4, 'Switched heldItem preserved after round-trip');
  assert.equal(lastDecoded.offhandItem, 32, 'Switched offhandItem preserved after round-trip');
  assert.deepEqual(Array.from(lastDecoded.armor), [210, 211, 212, 213], 'Updated armor preserved after round-trip');

  // Playback exposes full 1P POV heldItem + offhandItem AND 3P actor equipment + vx/vz
  await Replays.startPlayback(game, decoded, { startPaused: true, silent: true });
  Replays.seek(420);
  const povOv = Replays.getRenderOverride();
  assert.ok(povOv.heldItem && povOv.heldItem.id === 162, 'POV heldItem matches sword ID 162');
  assert.ok(povOv.heldItem.swingProgress > 0.4, `POV swingProgress interpolated smoothly, got ${povOv.heldItem.swingProgress}`);
  assert.ok(povOv.offhandItem && povOv.offhandItem.id === 187, 'POV offhandItem matches shield ID 187');
  assert.ok(povOv.actor && povOv.actor.heldItem && povOv.actor.heldItem.id === 162, 'Actor heldItem object exposed for 3P rendering');
  assert.ok(povOv.actor.offhandItem && povOv.actor.offhandItem.id === 187, 'Actor offhandItem object exposed');
  assert.equal(povOv.actor.armor[0].id, 210);
  assert.equal(povOv.actor.armor[1].id, 211);
  assert.equal(povOv.actor.armor[2], null);
  assert.equal(povOv.actor.armor[3].id, 213);
  assert.ok(povOv.actor.vx > 1.0 && povOv.actor.vz > 0.5, `Actor velocity computed for walk anim (${povOv.actor.vx}, ${povOv.actor.vz})`);

  // Switch to 3rd person at t=800ms after item swap
  Replays.setCameraMode('follow');
  Replays.seek(800);
  const tpOv = Replays.getRenderOverride();
  assert.equal(tpOv.showActor, true);
  assert.equal(tpOv.actor.heldItem.id, 4);
  assert.equal(tpOv.actor.offhandItem.id, 32);
  assert.equal(tpOv.actor.armor[2].id, 212);
  Replays.stopPlayback({ silent: true });

  // Strict v1 backwards-compatibility: 10-element pose tuple without offhand/armor/mobs/sounds
  const legacyV1 = JSON.stringify({
    __ovReplay: 1,
    h: { seed: 7, mode: 'default', anchor: [0, 64, 0, 0, 0], player: 'OldPlayer', skin: 'steve' },
    dur: 1000,
    sk: ['steve'],
    p: [[0, 0, 6400, 0, 0, 0, 2, 0, 0, 0], [1000, 200, 0, 0, 0, 0, 2, 50, 1, 0]],
    b: [],
    e: [],
    k: []
  });
  const decV1 = Replays.deserializeReplay(legacyV1);
  assert.equal(decV1.poses.length, 2);
  assert.equal(decV1.poses[0].heldItem, 2);
  assert.equal(decV1.poses[0].offhandItem, 0);
  assert.deepEqual(Array.from(decV1.poses[0].armor), [0, 0, 0, 0]);
  assert.equal(decV1.poses[0].grounded, true, 'v1 replay defaults grounded=true when not flying');
  assert.deepEqual(Array.from(decV1.mobEvents), []);
  assert.deepEqual(Array.from(decV1.sounds), []);
});

// -----------------------------------------------------------------------------
// 14. Mob recording (~10 Hz, 48-block radius) & 60fps playback interpolation
// -----------------------------------------------------------------------------
await runTest('Records nearby mobs (~10 Hz, 48-block cap), round-trips delta stream, and interpolates 60fps playback mobs including hurt & death', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  const player = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, onGround: true };
  const pig = { id: 101, type: 'pig', x: 5, y: 64, z: 5, yaw: 3.05, pitch: 0, hurtTimer: 0, isBaby: true, alive: true, dying: false };
  const horse = { id: 102, type: 'horse', variant: 'chestnut', x: 10, y: 64, z: -4, yaw: 0.5, pitch: 0, hurtTimer: 0, saddled: true, alive: true, dying: false };
  const farCow = { id: 103, type: 'cow', x: 90, y: 64, z: 90, yaw: 0, pitch: 0, alive: true, dying: false }; // > 48 blocks away -> ignored
  const entities = { mobs: [pig, horse, farCow] };
  const game = { world, player, entities, dayTime: 0.2, weather: 'clear', settings: { fovDeg: 75 }, keys: {} };

  Replays.startRecording(game, { silent: true });

  // Advance 1.0 second in 50ms steps (10 Hz mob snapshots = ~10 samples)
  for (let i = 1; i <= 20; i++) {
    pig.x += 0.2;
    if (i === 10) pig.yaw = -3.05; // crosses ±PI
    if (i === 8) pig.hurtTimer = 0.35;
    else if (i > 8) pig.hurtTimer = Math.max(0, pig.hurtTimer - 0.05);
    if (i === 14) {
      // Horse dies at t=700ms
      horse.dying = true;
      horse.alive = false;
    }
    if (i === 18) {
      // Pig despawns at t=900ms
      entities.mobs = [horse, farCow];
    }
    Replays.tick(game, 0.05);
  }
  const recorded = Replays.stopRecording({ silent: true });
  assert.ok(recorded.mobEvents.length >= 6, `Expected mob events recorded, got ${recorded.mobEvents.length}`);
  assert.equal(recorded.mobEvents.some((e) => e.id === 103), false, 'Mobs beyond 48 blocks must not be recorded');
  assert.ok(recorded.mobEvents.some((e) => e.id === 102 && e.op === 'death'), 'Mob death event recorded');
  assert.ok(recorded.mobEvents.some((e) => e.id === 101 && e.op === 'despawn'), 'Mob despawn event recorded');

  // Round-trip serialize/deserialize
  const packed = Replays.serializeReplay(recorded);
  const unpacked = Replays.deserializeReplay(packed.data);
  assert.equal(unpacked.mobEvents.length, recorded.mobEvents.length);

  await Replays.startPlayback(game, unpacked, { startPaused: true, silent: true });

  // At t=450ms (midway between samples), pig is smoothly interpolated, baby=true, hurtFlash > 0, walking vx > 0
  const mobsMid = Replays.getPlaybackMobs(450);
  const pMid = mobsMid.find((m) => m.id === 101);
  const hMid = mobsMid.find((m) => m.id === 102);
  assert.ok(pMid, 'Pig present at t=450ms');
  assert.ok(hMid, 'Horse present at t=450ms');
  assert.equal(pMid.type, 'pig');
  assert.equal(pMid.isBaby, true);
  assert.ok(pMid.x > 6.5 && pMid.x < 7.1, `Expected smoothly interpolated pig.x ~6.8, got ${pMid.x}`);
  assert.ok(pMid.vx > 1.5, `Expected positive walking vx for pig, got ${pMid.vx}`);
  assert.ok(pMid.hurtFlash > 0.2, `Expected hurtFlash > 0.2 on pig after hit, got ${pMid.hurtFlash}`);
  assert.equal(hMid.variant, 'chestnut');
  assert.equal(hMid.saddled, true);

  // At t=450..500ms crossing ±PI yaw unwraps smoothly through ±PI (not 0)
  const pTurn = Replays.getPlaybackMobs(475).find((m) => m.id === 101);
  assert.ok(Math.abs(Math.abs(pTurn.yaw) - Math.PI) < 0.25, `Mob yaw must unwrap across ±PI, got ${pTurn.yaw}`);

  // At t=850ms: horse is mid-death animation (dying=true, deathProgress in (0,1))
  const hDying = Replays.getPlaybackMobs(850).find((m) => m.id === 102);
  assert.ok(hDying && hDying.dying === true && hDying.deathProgress > 0 && hDying.deathProgress < 1, 'Horse renders death tilt animation');

  // At t=950ms: pig has despawned and is no longer returned
  const mobsLate = Replays.getPlaybackMobs(950);
  assert.equal(mobsLate.some((m) => m.id === 101), false, 'Despawned pig is removed from getPlaybackMobs');

  // getRenderOverride().mobs mirrors getPlaybackMobs
  Replays.seek(450);
  const ov = Replays.getRenderOverride();
  assert.ok(Array.isArray(ov.mobs) && ov.mobs.length === 2, 'getRenderOverride exposes interpolated mobs array');
  Replays.stopPlayback({ silent: true });
});

// -----------------------------------------------------------------------------
// 15. Replay audio recording, synced spatial playback, mute, seek & >4x silence
// -----------------------------------------------------------------------------
await runTest('Records sound events, plays spatially in sync with timeline, respects mute, stays silent on seek & >4x speed', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  const playedLog = [];
  let mutedFlag = false;
  const mockAudio = {
    isMuted() { return mutedFlag; },
    setMuted(v) { mutedFlag = !!v; },
    playAt(sfx, x, y, z, meta) {
      playedLog.push({ fn: 'playAt', sfx, x, y, z, meta });
    },
    playMobSound(mobType, ev, x, y, z) {
      playedLog.push({ fn: 'playMobSound', mobType, ev, x, y, z });
    },
    playEffect(sfx, meta) {
      playedLog.push({ fn: 'playEffect', sfx, meta });
    }
  };
  const player = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, onGround: true };
  const game = { world, player, audio: mockAudio, dayTime: 0.2, weather: 'clear', settings: { fovDeg: 75 }, keys: {} };

  Replays.startRecording(game, { silent: true });
  Replays.tick(game, 0.2); // t=200ms
  assert.equal(Replays.recordSound('step', 1.2, 64, 2.5, { material: 'grass' }), true);
  // Duplicate within 35ms at same spot is deduplicated
  assert.equal(Replays.recordSound('step', 1.2, 64, 2.5, { material: 'grass' }), false, 'Rapid duplicate sound within 35ms deduplicated');

  Replays.tick(game, 0.2); // t=400ms
  assert.equal(Replays.recordSound('break', 3, 65, 4, { material: 'stone' }), true);

  Replays.tick(game, 0.2); // t=600ms
  assert.equal(Replays.recordSound('mob:zombie:ambient', 8, 64, -2), true);

  Replays.tick(game, 0.2); // t=800ms
  assert.equal(Replays.recordSound('pickup'), true);

  Replays.tick(game, 0.2); // t=1000ms
  const recorded = Replays.stopRecording({ silent: true });
  assert.equal(recorded.sounds.length, 4, 'Captured 4 deduplicated sound events');

  // Round-trip serialize/deserialize
  const packed = Replays.serializeReplay(recorded);
  const unpacked = Replays.deserializeReplay(packed.data);
  assert.equal(unpacked.sounds.length, 4);
  assert.equal(unpacked.sounds[0].sfx, 'step');
  assert.equal(unpacked.sounds[0].meta.material, 'grass');
  assert.equal(unpacked.sounds[2].sfx, 'mob:zombie:ambient');

  // Start playback paused so we control exact stepping
  await Replays.startPlayback(game, unpacked, { startPaused: true, silent: true });

  // Seeking forward to 500ms must NOT fire skipped sounds
  Replays.seek(500);
  assert.equal(playedLog.length, 0, 'Seeking/scrubbing must not fire skipped sounds');

  // Unpause at 1x and step 0.2s (500ms -> 700ms) -> fires ONLY mob:zombie:ambient at t=600ms
  Replays.setPaused(false);
  Replays.tick(game, 0.2);
  assert.equal(playedLog.length, 1);
  assert.equal(playedLog[0].fn, 'playMobSound');
  assert.equal(playedLog[0].mobType, 'zombie');
  assert.equal(playedLog[0].ev, 'ambient');
  assert.equal(playedLog[0].x, 8);

  // Mute (M) silences t=800ms pickup sound
  Replays.toggleMute();
  assert.equal(Replays.isMuted(), true);
  Replays.tick(game, 0.2); // 700ms -> 900ms
  assert.equal(playedLog.length, 1, 'Muted playback must not fire sound events');

  // Unmute, restart from 0, play at 8x (> 4x) -> skips audio cleanly without spam
  Replays.toggleMute();
  Replays.restart();
  playedLog.length = 0;
  Replays.setSpeed(8);
  Replays.tick(game, 0.125); // 0 -> 1000ms at 8x
  assert.equal(playedLog.length, 0, 'High-speed (>4x) playback must not spam audio');

  // Restart at 1x and step smoothly across all 4 sounds -> all 4 fire in order
  Replays.setSpeed(1);
  Replays.restart();
  for (let s = 0; s < 5; s++) Replays.tick(game, 0.2);
  assert.equal(playedLog.length, 4, 'All 4 sounds fire in sync during 1x playback');
  assert.equal(playedLog[0].sfx, 'step');
  assert.equal(playedLog[1].sfx, 'break');
  assert.equal(playedLog[2].mobType, 'zombie');
  assert.equal(playedLog[3].sfx, 'pickup');

  // recordSound during active playback is strictly ignored (no feedback loop)
  assert.equal(Replays.recordSound('explosion', 0, 64, 0), false);
  Replays.stopPlayback({ silent: true });
});

// -----------------------------------------------------------------------------
// 16. Best-effort .webm video export audio track muxing & video-only fallback
// -----------------------------------------------------------------------------
await runTest('exportVideoWebm muxes WebAudio capture track when available and falls back cleanly to video-only', async () => {
  const createdRecorders = [];
  class MockMediaStream {
    constructor(tracks) { this._tracks = tracks.slice(); }
    getTracks() { return this._tracks; }
    getVideoTracks() { return this._tracks.filter((t) => t.kind === 'video'); }
    getAudioTracks() { return this._tracks.filter((t) => t.kind === 'audio'); }
  }
  class MockMediaRecorder {
    constructor(stream, opts) {
      this.stream = stream;
      this.opts = opts;
      this.state = 'inactive';
      createdRecorders.push(this);
    }
    static isTypeSupported(mime) {
      return mime === 'video/webm;codecs=vp9,opus' || mime === 'video/webm;codecs=vp9';
    }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; if (this.onstop) this.onstop(); }
  }

  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  const replayObj = {
    version: 1,
    durationMs: 2000,
    header: { dayTime: 0.2, weather: 'clear', worldSeed: 1, worldMode: 'default', dimension: 'overworld', anchor: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 } },
    poses: [{ t: 0, x: 0, y: 64, z: 0, yaw: 0, pitch: 0 }, { t: 2000, x: 2, y: 64, z: 0, yaw: 0, pitch: 0 }],
    blocks: [],
    envEvents: []
  };

  // Inject MockMediaRecorder & MockMediaStream into a fresh sandbox
  const sandbox = {
    window: null, globalThis: null, MC: {}, console, Math, Date, JSON, Object, Array, Set, Map, Promise, Number, String, Boolean, RegExp, Error, RangeError, Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, URLSearchParams, setTimeout, clearTimeout,
    MediaStream: MockMediaStream,
    MediaRecorder: MockMediaRecorder,
    Blob
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(SRC, 'replays.js'), 'utf8'), sandbox, { filename: 'src/replays.js' });
  const R = sandbox.MC.Replays;

  const mockVideoTrack = { kind: 'video', stop() {} };
  const mockAudioTrack = { kind: 'audio', stop() {} };
  const mockCanvas = { captureStream() { return new MockMediaStream([mockVideoTrack]); } };
  const gameWithAudio = {
    world, canvas: mockCanvas, keys: {},
    audio: { getCaptureStream() { return new MockMediaStream([mockAudioTrack]); } }
  };

  await R.startPlayback(gameWithAudio, replayObj, { startPaused: true, silent: true });
  assert.equal(R.exportVideoWebm(), true, 'Export with audio starts cleanly');
  assert.equal(createdRecorders.length, 1);
  assert.equal(createdRecorders[0].stream.getVideoTracks().length, 1);
  assert.equal(createdRecorders[0].stream.getAudioTracks().length, 1, 'Audio track muxed into MediaRecorder stream');
  assert.equal(createdRecorders[0].opts.mimeType, 'video/webm;codecs=vp9,opus');
  R.cancelVideoExport();
  R.stopPlayback({ silent: true });

  // Graceful fallback to video-only when audio capture is unavailable
  const gameVideoOnly = { world, canvas: mockCanvas, keys: {}, audio: {} };
  await R.startPlayback(gameVideoOnly, replayObj, { startPaused: true, silent: true });
  assert.equal(R.exportVideoWebm(), true, 'Video-only fallback export starts cleanly');
  assert.equal(createdRecorders.length, 2);
  assert.equal(createdRecorders[1].stream.getVideoTracks().length, 1);
  assert.equal(createdRecorders[1].stream.getAudioTracks().length, 0);
  assert.equal(createdRecorders[1].opts.mimeType, 'video/webm;codecs=vp9');
  R.cancelVideoExport();
  R.stopPlayback({ silent: true });
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
