#!/usr/bin/env node
/**
 * OpenVoxel Multiplayer V2 API Contract, PvP Settings, Auto-Reconnect & Invite Link Suite
 * (Replaces obsolete V1 WebRTC signaling tests with real V2 handlers + _sqlite_d1_shim.mjs)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { createSqliteD1 } from './_sqlite_d1_shim.mjs';
import * as authApi from '../functions/api/auth.js';
import * as roomsApi from '../functions/api/rooms.js';
import * as roomCodeApi from '../functions/api/rooms/[code].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const UNAMBIGUOUS_ALPHABET = new Set('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.split(''));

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeReq(urlPath, { method = 'GET', token = null, roomToken = null, body = null, origin = 'https://openvoxel.space.fast' } = {}) {
  const headers = new Headers();
  if (origin) headers.set('Origin', origin);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (roomToken) headers.set('X-Room-Token', roomToken);
  let bodyStr;
  if (body !== null && method !== 'GET' && method !== 'HEAD') {
    headers.set('Content-Type', 'application/json');
    bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new Request(`https://openvoxel.space.fast${urlPath}`, {
    method,
    headers,
    body: bodyStr
  });
}

async function registerUser(db, username, password = 'Password123!') {
  const ctx = { env: { DB: db } };
  const res = await authApi.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username, password, displayName: username }
  }), ctx);
  const data = await res.json();
  assert.equal(res.status, 201, `register ${username} failed: ${JSON.stringify(data)}`);
  return { user: data.user, token: data.token };
}

function createApiFetch(db, authToken = null) {
  return async function apiFetch(url, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const u = new URL(url, 'https://openvoxel.space.fast');
    const headers = new Headers(opts.headers || {});
    headers.set('Origin', 'https://openvoxel.space.fast');
    if (authToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const req = new Request(u.toString(), {
      method,
      headers,
      body: opts.body
    });
    const ctx = { env: { DB: db }, params: {} };
    if (u.pathname === '/api/rooms' || u.pathname === '/api/rooms/') {
      if (method === 'GET') return roomsApi.GET(req, ctx);
      if (method === 'POST') return roomsApi.POST(req, ctx);
    }
    const m = u.pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (m) {
      ctx.params.code = decodeURIComponent(m[1]);
      if (method === 'GET') return roomCodeApi.GET(req, ctx);
      if (method === 'POST') return roomCodeApi.POST(req, ctx);
      if (method === 'DELETE') return roomCodeApi.DELETE(req, ctx);
    }
    return new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404 });
  };
}

class MockBroadcastChannel {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    this._closed = false;
    if (!MockBroadcastChannel._channels.has(name)) {
      MockBroadcastChannel._channels.set(name, new Set());
    }
    MockBroadcastChannel._channels.get(name).add(this);
  }
  postMessage(data) {
    if (this._closed) return;
    const peers = MockBroadcastChannel._channels.get(this.name);
    if (!peers) return;
    const cloned = JSON.parse(JSON.stringify(data));
    for (const ch of peers) {
      if (ch === this || ch._closed) continue;
      if (typeof ch.onmessage === 'function') {
        ch.onmessage({ data: cloned });
      }
    }
  }
  close() {
    this._closed = true;
    const peers = MockBroadcastChannel._channels.get(this.name);
    if (peers) peers.delete(this);
  }
}
MockBroadcastChannel._channels = new Map();

function loadMultiplayerModule() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'multiplayer.js'), 'utf8');
  const windowListeners = new Map();
  const docListeners = new Map();
  const mockWindow = {
    MC: {},
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      const list = windowListeners.get(type) || [];
      for (const fn of list) fn(ev);
    }
  };
  const mockDocument = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      const list = docListeners.get(type) || [];
      for (const fn of list) fn(ev);
    }
  };
  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Map,
    Set,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Promise,
    Error,
    Uint8Array,
    URL,
    Headers,
    Response,
    Request,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    encodeURIComponent,
    decodeURIComponent,
    BroadcastChannel: MockBroadcastChannel,
    window: mockWindow,
    document: mockDocument,
    MC: mockWindow.MC,
    globalThis: null
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox, { filename: 'src/multiplayer.js' });
  return { MC: sandbox.MC, mockWindow, mockDocument };
}

console.log('=== OpenVoxel Multiplayer V2 Contract & Seamlessness Suite (test_multiplayer_v4.mjs) ===\n');

// ---------------------------------------------------------------------------
// 1. Room creation, MySQL-safe SQL, unambiguous code, invite URL, pvpEnabled
// ---------------------------------------------------------------------------
await test('1. Room creation returns 4-char unambiguous code, invite URL, and pvpEnabled metadata', async () => {
  const db = createSqliteD1();
  const host = await registerUser(db, 'HostV4');
  const ctx = { env: { DB: db }, params: {} };

  const resDefault = await roomsApi.POST(makeReq('/api/rooms', {
    method: 'POST',
    token: host.token,
    body: {
      hostName: 'HostV4',
      playerId: 'p_host_1',
      seedInt: 4242,
      worldName: 'PvP Default World',
      visibility: 'public'
    }
  }), ctx);
  assert.equal(resDefault.status, 201);
  const d1 = await resDefault.json();
  assert.equal(d1.ok, true);
  assert.equal(d1.code.length, 4);
  for (const ch of d1.code) {
    assert.ok(UNAMBIGUOUS_ALPHABET.has(ch), `Unexpected ambiguous char "${ch}" in room code ${d1.code}`);
  }
  assert.equal(d1.url, `https://openvoxel.space.fast/?room=${d1.code}`);
  assert.equal(d1.pvpEnabled, true, 'pvpEnabled must default to true');
  assert.equal(d1.room.pvpEnabled, true);
  assert.equal(d1.room.worldOptions.pvp, true);

  // Explicit pvpEnabled: false
  const resNoPvp = await roomsApi.POST(makeReq('/api/rooms', {
    method: 'POST',
    token: host.token,
    body: {
      hostName: 'HostV4',
      playerId: 'p_host_2',
      seedInt: 9001,
      worldName: 'Peaceful Co-op',
      visibility: 'public',
      pvpEnabled: false
    }
  }), ctx);
  assert.equal(resNoPvp.status, 201);
  const d2 = await resNoPvp.json();
  assert.equal(d2.pvpEnabled, false);
  assert.equal(d2.room.pvpEnabled, false);
  assert.equal(d2.room.worldOptions.pvp, false);

  // Verify GET /api/rooms carries pvpEnabled
  const listRes = await roomsApi.GET(makeReq('/api/rooms', { token: host.token }), ctx);
  const listData = await listRes.json();
  const r1 = listData.rooms.find((r) => r.code === d1.code);
  const r2 = listData.rooms.find((r) => r.code === d2.code);
  assert.equal(r1.pvpEnabled, true);
  assert.equal(r2.pvpEnabled, false);
});

// ---------------------------------------------------------------------------
// 2. PvP toggle via update_settings & sync + permission enforcement
// ---------------------------------------------------------------------------
await test('2. Host/Owner can toggle pvpEnabled via update_settings & sync; guests get 403 and receive settings_updated', async () => {
  const db = createSqliteD1();
  const host = await registerUser(db, 'PvpHost');
  const guest = await registerUser(db, 'PvpGuest');

  const createRes = await roomsApi.POST(makeReq('/api/rooms', {
    method: 'POST',
    token: host.token,
    body: { hostName: 'PvpHost', playerId: 'p_h1', seedInt: 777, worldName: 'Arena', visibility: 'public' }
  }), { env: { DB: db } });
  const created = await createRes.json();
  const code = created.code;

  // Guest joins (also verifies unauthenticated & authenticated join both see pvpEnabled)
  const joinRes = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: guest.token,
    body: { action: 'join', playerId: 'p_g1', name: 'PvpGuest' }
  }), { env: { DB: db }, params: { code } });
  assert.equal(joinRes.status, 200);
  const joined = await joinRes.json();
  assert.equal(joined.pvpEnabled, true);
  assert.equal(joined.room.pvpEnabled, true);

  // Guest tries update_settings -> 403 Forbidden
  const guestToggleRes = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: guest.token,
    roomToken: joined.roomToken,
    body: { action: 'update_settings', playerId: 'p_g1', pvpEnabled: false }
  }), { env: { DB: db }, params: { code } });
  assert.equal(guestToggleRes.status, 403, 'Non-host guest must be blocked from toggling PvP');

  // Host disables PvP via update_settings
  const hostToggleOff = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: host.token,
    roomToken: created.roomToken,
    body: { action: 'update_settings', playerId: 'p_h1', pvpEnabled: false }
  }), { env: { DB: db }, params: { code } });
  assert.equal(hostToggleOff.status, 200);
  const offData = await hostToggleOff.json();
  assert.equal(offData.ok, true);
  assert.equal(offData.pvpEnabled, false);
  assert.equal(offData.room.pvpEnabled, false);

  // Guest syncs and receives settings_updated event + updated room.pvpEnabled
  const guestSync1 = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: guest.token,
    roomToken: joined.roomToken,
    body: { action: 'sync', playerId: 'p_g1', sinceSeq: joined.seq }
  }), { env: { DB: db }, params: { code } });
  const gs1 = await guestSync1.json();
  assert.equal(gs1.pvpEnabled, false);
  assert.equal(gs1.room.pvpEnabled, false);
  assert.ok(gs1.events.some((ev) => ev.type === 'settings_updated' && ev.payload.pvpEnabled === false));

  // Host re-enables PvP inline via sync
  const hostSyncOn = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: host.token,
    roomToken: created.roomToken,
    body: { action: 'sync', playerId: 'p_h1', sinceSeq: offData.seq, pvpEnabled: true }
  }), { env: { DB: db }, params: { code } });
  const hsOn = await hostSyncOn.json();
  assert.equal(hsOn.pvpEnabled, true);
  assert.equal(hsOn.room.pvpEnabled, true);
});

// ---------------------------------------------------------------------------
// 3. Full MC.Multiplayer session lifecycle: guest join without auth, PvP sync,
//    host migration on leave, owner rejoin, and owner close (410)
// ---------------------------------------------------------------------------
await test('3. MC.Multiplayer full V2 lifecycle: unauthenticated guest join, PvP sync, host migration, owner rejoin & close', async () => {
  const db = createSqliteD1();
  const owner = await registerUser(db, 'OwnerV4');
  const { MC } = loadMultiplayerModule();

  const hostSess = MC.Multiplayer.createSession({ fetch: createApiFetch(db, owner.token) });
  // Unauthenticated guest (no auth token!)
  const guestSess = MC.Multiplayer.createSession({ fetch: createApiFetch(db, null) });

  const guestSettingsLog = [];
  const guestClosedLog = [];
  const guestBlocks = [];
  guestSess.onSettingsChange((e) => guestSettingsLog.push(e));
  guestSess.onRoomClosed((e) => guestClosedLog.push(e));
  guestSess.onBlockEdit((b) => guestBlocks.push(b));

  const hosted = await hostSess.hostOnlineRoom({
    hostName: 'OwnerV4',
    worldName: 'Seamless Co-op',
    seedInt: 12345,
    visibility: 'public',
    pvpEnabled: true
  });
  assert.equal(hosted.ok, true);
  assert.equal(hostSess.getConnectionState(), 'connected');
  assert.equal(hostSess.isPvpEnabled(), true);

  // Unauthenticated guest joins by room code
  const joined = await guestSess.joinOnlineRoom(hosted.code, { name: 'Guest_7K2M' });
  assert.equal(joined.ok, true, `Unauthenticated guest join failed: ${JSON.stringify(joined)}`);
  assert.equal(guestSess.getConnectionState(), 'connected');
  assert.equal(guestSess.isPvpEnabled(), true);
  assert.equal(guestSess.isHost(), false);

  // Host toggles PvP OFF -> Guest receives settingsChange
  const pvpRes = await hostSess.setPvpEnabled(false);
  assert.equal(pvpRes.ok, true);
  assert.equal(hostSess.isPvpEnabled(), false);

  // Guest cannot toggle PvP
  const guestDeny = await guestSess.setPvpEnabled(true);
  assert.equal(guestDeny.ok, false);

  // Wait for guest sync tick to observe PvP OFF
  await guestSess._syncTick();
  assert.equal(guestSess.isPvpEnabled(), false);
  assert.ok(guestSettingsLog.some((e) => e.pvpEnabled === false));

  // Host places block & flushes -> Guest receives it
  hostSess.sendBlockEdit('overworld', 10, 70, 10, 41, 0);
  await hostSess._syncTick();
  await guestSess._syncTick();
  assert.ok(guestBlocks.some((b) => b.x === 10 && b.y === 70 && b.z === 10 && b.id === 41));

  // Host leaves room (does NOT close!) -> Guest migrates to host
  await hostSess.leaveRoom();
  assert.equal(hostSess.isConnected(), false);
  assert.equal(hostSess.getConnectionState(), 'disconnected');

  await guestSess._syncTick();
  assert.equal(guestSess.isConnected(), true, 'Guest must stay connected after host leaves');
  assert.equal(guestSess.isHost(), true, 'Guest must become active host after host leaves');

  // Owner rejoins -> owner keeps isOwner: true and sees current pvpEnabled=false
  const rejoined = await hostSess.joinOnlineRoom(hosted.code, { name: 'OwnerV4' });
  assert.equal(rejoined.ok, true);
  assert.equal(hostSess.isOwner(), true);
  assert.equal(hostSess.isPvpEnabled(), false);

  // Owner closes room -> Guest receives roomClosed and disconnects
  const closed = await hostSess.closeRoom(hosted.code);
  assert.equal(closed.ok, true);

  await guestSess._syncTick();
  assert.equal(guestSess.isConnected(), false);
  assert.equal(guestSess.getConnectionState(), 'disconnected');
  assert.equal(guestClosedLog.length, 1);
  assert.equal(guestClosedLog[0].reason, 'host_closed');

  // Subsequent join gets 410 ROOM_CLOSED
  const joinAfterClose = await guestSess.joinOnlineRoom(hosted.code, { name: 'LateGuest' });
  assert.equal(joinAfterClose.ok, false);
  assert.equal(joinAfterClose.status, 410);
});

// ---------------------------------------------------------------------------
// 4. Silent Auto-Reconnect & Zero-Kick Resilience (429, 502/503, network error,
//    401 silent rejoin, online/visibilitychange retry, and 12-attempt cap)
// ---------------------------------------------------------------------------
await test('4. Silent auto-reconnect survives 429, 503, network error & 401 rejoin without kicking or dropping edits', async () => {
  const db = createSqliteD1();
  const host = await registerUser(db, 'ResilientHost');
  const realFetch = createApiFetch(db, host.token);
  const { MC } = loadMultiplayerModule();

  let injectedFailures = [];
  const wrappedFetch = async (url, opts) => {
    if (opts && opts.method === 'POST' && /\/api\/rooms\/[A-Z0-9]+$/.test(url)) {
      const parsed = JSON.parse(opts.body || '{}');
      if (parsed.action === 'sync' && injectedFailures.length > 0) {
        const next = injectedFailures.shift();
        if (next === 'network') throw new Error('Simulated offline network failure');
        if (next === 429) {
          return new Response(JSON.stringify({ ok: false, error: 'Too many requests' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '1' }
          });
        }
        if (next === 503) {
          return new Response(JSON.stringify({ ok: false, error: 'Service Unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        if (next === 401) {
          return new Response(JSON.stringify({ ok: false, code: 'REJOIN_REQUIRED', error: 'Session expired' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' }
          });
        }
      }
    }
    return realFetch(url, opts);
  };

  const sess = MC.Multiplayer.createSession({
    fetch: wrappedFetch,
    backoffInitialMs: 15,
    backoffMaxMs: 40
  });
  const states = [];
  const closedEvents = [];
  sess.onConnectionStateChange((e) => states.push(e.state));
  sess.onRoomClosed((e) => closedEvents.push(e));

  const hosted = await sess.hostOnlineRoom({ hostName: 'ResilientHost', worldName: 'Storm Test', seedInt: 333 });
  assert.equal(hosted.ok, true);
  assert.equal(sess.getConnectionState(), 'connected');

  // Queue a block edit and inject 429 -> 503 -> network error
  injectedFailures = [429, 503, 'network'];
  sess.sendBlockEdit('overworld', 4, 80, 4, 57, 0);

  await sess._syncTick(); // 429
  assert.equal(sess.isConnected(), true, 'Must NOT disconnect on 429');
  assert.equal(sess.getConnectionState(), 'reconnecting');

  await sess._syncTick(); // 503
  assert.equal(sess.isConnected(), true, 'Must NOT disconnect on 503');
  assert.equal(sess.getConnectionState(), 'reconnecting');

  await sess._syncTick(); // network error
  assert.equal(sess.isConnected(), true, 'Must NOT disconnect on transient network error');
  assert.equal(sess.getConnectionState(), 'reconnecting');

  // Next tick succeeds and flushes the preserved block edit!
  await sess._syncTick();
  assert.equal(sess.isConnected(), true);
  assert.equal(sess.getConnectionState(), 'connected');
  assert.equal(closedEvents.length, 0, 'Zero kicks during transient errors');

  // Verify the requeued block edit actually reached the server DB
  const probeJoinRes = await roomCodeApi.POST(makeReq(`/api/rooms/${hosted.code}`, {
    method: 'POST',
    body: { action: 'join', playerId: 'p_probe', name: 'ProbeGuest' }
  }), {
    env: { DB: db },
    params: { code: hosted.code }
  });
  const probeInfo = await probeJoinRes.json();
  assert.ok(Array.isArray(probeInfo.blocks) && probeInfo.blocks.some((b) => b.x === 4 && b.y === 80 && b.z === 4 && b.id === 57), 'Requeued block must persist after reconnect');

  // Now simulate tab backgrounding -> 401 REJOIN_REQUIRED -> silent rejoin!
  injectedFailures = [401];
  await sess._syncTick();
  assert.equal(sess.isConnected(), true, '401 REJOIN_REQUIRED must silently rejoin without kicking');
  assert.equal(sess.getConnectionState(), 'connected');
  assert.equal(closedEvents.length, 0);

  assert.ok(states.includes('reconnecting') && states.includes('connected'));
  await sess.leaveRoom();
});

// ---------------------------------------------------------------------------
// 5. Window online / visibilitychange triggers immediate retry & 12-attempt cap
// ---------------------------------------------------------------------------
await test('5. Window online/visibilitychange retries immediately & permanent failure emits unreachable after maxReconnectAttempts', async () => {
  const db = createSqliteD1();
  const host = await registerUser(db, 'CapHost');
  const realFetch = createApiFetch(db, host.token);
  const { MC, mockWindow, mockDocument } = loadMultiplayerModule();

  // Default session uses 12 max reconnect attempts
  assert.equal(MC.Multiplayer._defaultSession._maxReconnectAttempts, 12);

  let failSyncs = true;
  let syncCalls = 0;
  const wrappedFetch = async (url, opts) => {
    if (opts && opts.method === 'POST' && /\/api\/rooms\/[A-Z0-9]+$/.test(url)) {
      const parsed = JSON.parse(opts.body || '{}');
      if (parsed.action === 'sync') {
        syncCalls++;
        if (failSyncs) {
          return new Response(JSON.stringify({ ok: false, error: 'Bad Gateway' }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' }
          });
        }
      }
    }
    return realFetch(url, opts);
  };

  // Use defaultSession (which has window/document hooks bound) with short backoff
  const sess = MC.Multiplayer.createSession({
    fetch: wrappedFetch,
    backoffInitialMs: 5000, // huge backoff so only explicit online/visibility triggers fire!
    backoffMaxMs: 5000,
    maxReconnectAttempts: 3
  });
  const closedEvents = [];
  sess.onRoomClosed((e) => closedEvents.push(e));

  const hosted = await sess.hostOnlineRoom({ hostName: 'CapHost', worldName: 'Cap Test', seedInt: 55 });
  assert.equal(hosted.ok, true);

  // Attempt 1 (502) -> reconnecting
  await sess._syncTick();
  assert.equal(sess.getConnectionState(), 'reconnecting');
  assert.equal(sess.isConnected(), true);

  // Fire online event on window -> immediate retry (attempt 2)
  const beforeOnline = syncCalls;
  mockWindow.dispatch('online');
  await sleep(25);
  assert.ok(syncCalls > beforeOnline, 'window online event must trigger immediate sync retry');

  // Fire visibilitychange visible -> immediate retry (attempt 3)
  const beforeVis = syncCalls;
  mockDocument.visibilityState = 'visible';
  mockDocument.dispatch('visibilitychange');
  await sleep(25);
  assert.ok(syncCalls > beforeVis, 'visibilitychange visible must trigger immediate sync retry');

  // Attempt 4 exceeds maxReconnectAttempts (3) -> emits roomClosed(unreachable)
  await sess._syncTick();
  assert.equal(sess.isConnected(), false);
  assert.equal(sess.getConnectionState(), 'disconnected');
  assert.equal(closedEvents.length, 1);
  assert.equal(closedEvents[0].reason, 'unreachable');
});

// ---------------------------------------------------------------------------
// 6. Local BroadcastChannel mode + PvP settings sync
// ---------------------------------------------------------------------------
await test('6. Local BroadcastChannel mode syncs blocks, chat & PvP setting changes', async () => {
  MockBroadcastChannel._channels.clear();
  const { MC } = loadMultiplayerModule();
  const host = MC.Multiplayer.createSession();
  const guest = MC.Multiplayer.createSession();

  const receivedBlocks = [];
  const receivedSettings = [];
  guest.onBlockEdit((b) => receivedBlocks.push(b));
  guest.onSettingsChange((s) => receivedSettings.push(s));

  const hRes = host.hostLocal('LAN4', 'LanHost');
  assert.equal(hRes.ok, true);
  const gRes = guest.joinLocal('LAN4', 'LanGuest');
  assert.equal(gRes.ok, true);

  host.sendBlockEdit('overworld', 2, 65, 3, 1, 0);
  assert.ok(receivedBlocks.some((b) => b.x === 2 && b.y === 65 && b.z === 3 && b.id === 1));

  await host.setPvpEnabled(false);
  assert.equal(host.isPvpEnabled(), false);
  assert.equal(guest.isPvpEnabled(), false);
  assert.ok(receivedSettings.some((s) => s.pvpEnabled === false));

  await host.leaveRoom();
  await guest.leaveRoom();
});

// ---------------------------------------------------------------------------
// 7. Static wiring verification: URL cleanup, guest auto-name, Pause PvP toggle,
//    and dead V voice UI hidden in Server-V2 mode
// ---------------------------------------------------------------------------
await test('7. Static verification: invite URL cleanup, guest auto-name, Pause PvP toggle & hidden V voice stub', async () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(ROOT, 'src', 'ui.js'), 'utf8');
  const shellHtml = fs.readFileSync(path.join(ROOT, 'src', 'shell.html'), 'utf8');
  const platSrc = fs.readFileSync(path.join(ROOT, 'src', 'online_platform.js'), 'utf8');

  assert.ok(mainSrc.includes('_cleanRoomUrlParams'), 'main.js must clean ?room=/join= via history.replaceState');
  assert.ok(mainSrc.includes('history.replaceState'), 'main.js must use history.replaceState');
  assert.ok(mainSrc.includes('openvoxel_guest_name'), 'main.js must auto-assign clean guest names for invite link guests');
  assert.ok(mainSrc.includes('onConnectionStateChange'), 'main.js must subscribe to onConnectionStateChange');
  assert.ok(mainSrc.includes('onSettingsChange'), 'main.js must subscribe to onSettingsChange');

  assert.ok(shellHtml.includes('id="pause-mp-pvp"'), 'shell.html must include #pause-mp-pvp toggle in Pause Menu strip');
  assert.ok(shellHtml.includes('id="pause-mp-vis"'), 'shell.html must include #pause-mp-vis visibility badge');
  assert.ok(shellHtml.includes('id="ctrl-row-voice"'), 'shell.html must tag Push-to-Talk Voice row for V2 hiding');

  assert.ok(uiSrc.includes('voiceDisabledV2'), 'ui.js must hide dead voice UI controls in Server-V2 mode');
  assert.ok(uiSrc.includes('_flashCopiedButton'), 'ui.js must flash Copied! visual feedback on Copy buttons');
  assert.ok(platSrc.includes('data-copy-room-link'), 'online_platform.js must render Copy Invite Link buttons');
  assert.ok(platSrc.includes("btnEl.textContent = 'Copied!'"), 'online_platform.js must flash Copied! feedback');
});

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
