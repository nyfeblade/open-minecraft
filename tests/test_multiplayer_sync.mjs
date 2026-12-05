#!/usr/bin/env node
/**
 * OpenVoxel Multiplayer V2 Smooth Sync & Anti-Kick Test Suite
 *
 * Covers:
 *  1. 60fps remote player interpolation, shortest-angle yaw wrap, velocity lead & locomotion flags
 *  2. 1-RTT server-authoritative join with initialBlocks ledger + canonical seedInt/worldMode/fingerprint
 *  3. Bidirectional block edits, chat, coalesced instant flush & monotonic seq deduplication
 *  4. Anti-kick stability: HTTP 429 Retry-After / exponential backoff (zero false kicks),
 *     BFCache pagehide guard, clean room_closed notification
 *  5. Realms polite defaults & HTTP 429 transient backoff
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { createSqliteD1 } from './_sqlite_d1_shim.mjs';
import * as roomsIndexApi from '../functions/api/rooms.js';
import * as roomCodeApi from '../functions/api/rooms/[code].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function createMockFetch(db, reqLog = [], interceptor = null) {
  return async function mockFetch(url, init = {}) {
    const fullUrl = url.startsWith('http') ? url : `https://openvoxel.space.fast${url}`;
    const parsed = new URL(fullUrl);
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    if (!headers.has('Origin') && method !== 'GET' && method !== 'HEAD') {
      headers.set('Origin', 'https://openvoxel.space.fast');
    }
    const bodyText = init.body !== undefined ? String(init.body) : undefined;
    const req = new Request(fullUrl, {
      method,
      headers,
      body: (method === 'GET' || method === 'HEAD') ? undefined : bodyText
    });

    let parsedBody = null;
    if (bodyText) {
      try { parsedBody = JSON.parse(bodyText); } catch (_) {}
    }

    reqLog.push({ ts: Date.now(), method, pathname: parsed.pathname, body: parsedBody });

    if (typeof interceptor === 'function') {
      const override = interceptor({ method, pathname: parsed.pathname, body: parsedBody });
      if (override) return override;
    }

    const ctx = { env: { DB: db }, params: {} };
    if (parsed.pathname === '/api/rooms') {
      if (method === 'GET') return roomsIndexApi.GET(req, ctx);
      if (method === 'POST') return roomsIndexApi.POST(req, ctx);
    }
    const m = parsed.pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]+)$/);
    if (m) {
      ctx.params.code = m[1];
      if (method === 'GET') return roomCodeApi.GET(req, ctx);
      if (method === 'POST') return roomCodeApi.POST(req, ctx);
      if (method === 'DELETE') return roomCodeApi.DELETE(req, ctx);
    }
    return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
  };
}

function loadClient(mockFetch, opts = {}) {
  const listeners = new Map();
  const beacons = [];
  const timers = new Set();

  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Promise,
    Error,
    TypeError,
    Uint8Array,
    Int32Array,
    Float32Array,
    URL,
    URLSearchParams,
    Headers,
    Response,
    Request,
    AbortController,
    fetch: mockFetch,
    performance: { now: () => Date.now() },
    setTimeout: (fn, ms) => {
      const t = setTimeout(fn, ms);
      timers.add(t);
      return t;
    },
    clearTimeout: (t) => {
      timers.delete(t);
      clearTimeout(t);
    },
    setInterval: (fn, ms) => {
      const t = setInterval(fn, ms);
      timers.add(t);
      return t;
    },
    clearInterval: (t) => {
      timers.delete(t);
      clearInterval(t);
    },
    navigator: {
      sendBeacon: (url, data) => {
        beacons.push({ url, data });
        return true;
      }
    },
    location: {
      origin: 'https://openvoxel.space.fast',
      href: 'https://openvoxel.space.fast/',
      protocol: 'https:',
      search: '',
      hash: ''
    },
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener: () => {},
    localStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
      removeItem(k) { this._m.delete(k); }
    },
    MC: {
      Platform: {
        getSessionToken: () => opts.authToken || null,
        getCurrentUser: () => opts.user || null
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const mpCode = fs.readFileSync(path.join(ROOT, 'src/multiplayer.js'), 'utf8');
  vm.runInContext(mpCode, sandbox, { filename: 'src/multiplayer.js' });

  const session = sandbox.MC.Multiplayer._defaultSession;
  return {
    MC: sandbox.MC,
    MP: sandbox.MC.Multiplayer,
    session,
    beacons,
    fireEvent(ev, payload) {
      const arr = listeners.get(ev) || [];
      for (const fn of arr) fn(payload || {});
    },
    cleanup() {
      try { session._resetState(true); } catch (_) {}
      for (const t of timers) {
        try { clearTimeout(t); clearInterval(t); } catch (_) {}
      }
      timers.clear();
    }
  };
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

console.log('\nOpenVoxel Multiplayer V2 Smooth Sync & Anti-Kick Test Suite\n');

// 1. 60fps remote player interpolation + shortest-angle yaw wrap
await test('1. 60fps interpolation smooths position, wraps yaw across -PI/+PI & tracks locomotion', async () => {
  const db = createSqliteD1();
  const c = loadClient(createMockFetch(db));
  try {
    const hostRes = await c.MP.hostOnlineRoom({
      worldName: 'InterpWorld',
      playerName: 'Host',
      seedInt: 12345,
      worldMode: 'default',
      gameMode: 'survival'
    });
    assert.equal(hostRes.ok, true);

    const p1 = {
      playerId: 'p_remote_1',
      name: 'Runner',
      x: 10, y: 70, z: 10,
      yaw: Math.PI - 0.1,
      pitch: 0.1,
      vx: 4.0, vy: 0, vz: 0,
      sneaking: false,
      swinging: false,
      dimension: 'overworld'
    };
    c.session._reconcilePeers([p1]);
    const rp = c.session._peers.get('p_remote_1');
    assert.ok(rp, 'remote player should be tracked');
    assert.equal(rp.x, 10);

    // Update target across +PI / -PI boundary and move X forward
    c.session._reconcilePeers([{
      ...p1,
      x: 12.0,
      yaw: -Math.PI + 0.1, // only +0.2 rad away across wrap!
      sneaking: true,
      swinging: true
    }]);

    // Step 10 frames at 60fps (~167ms)
    for (let i = 0; i < 10; i++) {
      c.MP.tick(1 / 60, null, null);
    }
    assert.ok(rp.x > 10.5 && rp.x <= 12.8, `interpolated x should smoothly approach target (got ${rp.x})`);
    // Shortest-angle yaw wrap MUST stay near +-PI, never swing through 0!
    assert.ok(Math.abs(rp.yaw) > 2.5, `yaw should wrap via +-PI without spinning through 0 (got ${rp.yaw})`);
    assert.equal(rp.sneaking, true);
    assert.equal(rp.swinging, true);
    assert.ok(rp.swingProgress > 0, 'swinging remote player should advance swingProgress');
  } finally {
    c.cleanup();
    db.close();
  }
});

// 2. 1-RTT server-authoritative join with initialBlocks + canonical metadata
await test('2. 1-RTT join delivers canonical seedInt/worldMode/fingerprint & all initialBlocks', async () => {
  const db = createSqliteD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);
  const host = loadClient(mockFetch);
  const guest = loadClient(mockFetch);

  try {
    const initialBlocks = [];
    for (let i = 0; i < 120; i++) {
      initialBlocks.push({ dim: 'overworld', x: i, y: 65, z: 0, id: 41 });
    }
    const hRes = await host.MP.hostOnlineRoom({
      worldName: 'BigBuild',
      playerName: 'Architect',
      seedInt: -999888,
      worldMode: 'amplified',
      gameMode: 'creative',
      spawn: { x: 4, y: 80, z: 4 },
      worldFingerprint: 'fp_bigbuild',
      initialBlocks
    });
    assert.equal(hRes.ok, true);
    assert.equal(hRes.blocks.length, 120);

    const logBeforeJoin = reqLog.length;
    const gRes = await guest.MP.joinOnlineRoom(hRes.code, { playerName: 'Visitor' });
    const joinCalls = reqLog.slice(logBeforeJoin).filter((r) => r.pathname === `/api/rooms/${hRes.code}`);
    assert.equal(joinCalls.length, 1, 'Guest join MUST complete in exactly 1 HTTP round-trip');
    assert.equal(gRes.ok, true);
    assert.equal(gRes.room.seedInt, -999888);
    assert.equal(gRes.room.worldMode, 'amplified');
    assert.equal(gRes.room.gameMode, 'creative');
    assert.equal(gRes.room.worldFingerprint, 'fp_bigbuild');
    assert.equal(gRes.blocks.length, 120);
  } finally {
    host.cleanup();
    guest.cleanup();
    db.close();
  }
});

// 3. Bidirectional live block edits + chat sync between Host and Guest
await test('3. Bidirectional block edits & chat flush immediately and sync cleanly between clients', async () => {
  const db = createSqliteD1();
  const mockFetch = createMockFetch(db);
  const host = loadClient(mockFetch);
  const guest = loadClient(mockFetch);

  try {
    const hostBlocks = [];
    const guestBlocks = [];
    const guestChats = [];
    host.MP.onBlockEdit((b) => hostBlocks.push(b));
    guest.MP.onBlockEdit((b) => guestBlocks.push(b));
    guest.MP.onChat((m) => guestChats.push(m));

    const hRes = await host.MP.hostOnlineRoom({
      worldName: 'SyncArena',
      playerName: 'Host',
      seedInt: 777,
      worldMode: 'default',
      gameMode: 'survival'
    });
    const gRes = await guest.MP.joinOnlineRoom(hRes.code, { playerName: 'Guest' });
    assert.equal(gRes.ok, true);

    // Host places a Diamond Block and sends chat
    host.MP.sendBlockEdit('overworld', 5, 70, 5, 57, 0);
    host.MP.sendChat('Hello from V2!');
    await host.session._syncTick();

    // Guest syncs & places a Gold Block back
    guest.MP.sendBlockEdit('overworld', 6, 70, 6, 41, 0);
    await guest.session._syncTick();

    // Host syncs to pick up Guest's Gold Block
    await host.session._syncTick();

    assert.ok(guestBlocks.some((b) => b.x === 5 && b.y === 70 && b.z === 5 && b.id === 57), 'Guest must receive Host block edit');
    assert.ok(guestChats.some((m) => m.text === 'Hello from V2!'), 'Guest must receive Host chat');
    assert.ok(hostBlocks.some((b) => b.x === 6 && b.y === 70 && b.z === 6 && b.id === 41), 'Host must receive Guest block edit');
  } finally {
    host.cleanup();
    guest.cleanup();
    db.close();
  }
});

// 4. Anti-kick stability: HTTP 429 Retry-After backoff, BFCache pagehide, room_closed
await test('4. HTTP 429 Retry-After backoff never kicks player, BFCache pagehide preserved, room_closed fires cleanly', async () => {
  const db = createSqliteD1();
  let inject429Count = 0;
  const mockFetch = createMockFetch(db, [], ({ method, body }) => {
    if (method === 'POST' && body && body.action === 'sync' && inject429Count > 0) {
      inject429Count--;
      return new Response(JSON.stringify({ ok: false, error: 'Rate limited' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '1' }
      });
    }
    return null;
  });

  const host = loadClient(mockFetch);
  const guest = loadClient(mockFetch);

  try {
    const hRes = await host.MP.hostOnlineRoom({ worldName: 'StableRoom', playerName: 'Host', seedInt: 101 });
    const gRes = await guest.MP.joinOnlineRoom(hRes.code, { playerName: 'Guest' });
    assert.equal(gRes.ok, true);

    // Inject 3 consecutive 429s -> guest MUST stay connected and honor Retry-After backoff
    inject429Count = 3;
    for (let i = 0; i < 3; i++) {
      await guest.session._syncTick();
    }
    assert.equal(guest.MP.isConnected(), true, 'HTTP 429 must NEVER disconnect or kick player');
    assert.ok(guest.session._backoffMs >= 1000, `Retry-After backoff should be >= 1000ms (got ${guest.session._backoffMs})`);

    // BFCache pagehide (persisted: true) must NOT send a leave beacon
    const beaconsBefore = guest.beacons.length;
    guest.fireEvent('pagehide', { persisted: true });
    assert.equal(guest.beacons.length, beaconsBefore, 'BFCache pagehide must NOT trigger leave beacon');

    // Explicit host close triggers guest onRoomClosed cleanly
    let closedFired = false;
    guest.MP.onRoomClosed(() => { closedFired = true; });
    await host.MP.closeRoom();
    await guest.session._syncTick();
    assert.equal(closedFired, true, 'Guest must receive onRoomClosed when owner closes room');
    assert.equal(guest.MP.isConnected(), false, 'Guest disconnects cleanly after room_closed');
  } finally {
    host.cleanup();
    guest.cleanup();
    db.close();
  }
});

// 5. Realms polite defaults & HTTP 429 transient backoff
await test('5. Realms client uses polite intervals & honors HTTP 429 Retry-After without throwing away lease', async () => {
  const realmsSrc = fs.readFileSync(path.join(ROOT, 'src/realms.js'), 'utf8');
  assert.match(realmsSrc, /DEFAULT_HEARTBEAT_MS\s*=\s*15000/, 'Realms heartbeat interval should be 15s');
  assert.match(realmsSrc, /DEFAULT_GUEST_POLL_MS\s*=\s*12000/, 'Realms guest poll interval should be 12s');
  assert.match(realmsSrc, /Retry-After/i, 'Realms client must honor Retry-After on 429');
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
