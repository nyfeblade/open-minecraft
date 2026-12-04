import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import * as roomsHandler from '../functions/api/rooms.js';
import * as roomCodeHandler from '../functions/api/rooms/[code].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const ROOMS_JS_PATH = path.join(ROOT, 'functions', 'api', 'rooms.js');
const ROOM_CODE_JS_PATH = path.join(ROOT, 'functions', 'api', 'rooms', '[code].js');
const MULTIPLAYER_JS_PATH = path.join(ROOT, 'src', 'multiplayer.js');

const UNAMBIGUOUS_ALPHABET = new Set('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.split(''));

// ---------------------------------------------------------------------------
// Mock MySQL-compatible D1 database binding (context.env.DB)
// ---------------------------------------------------------------------------

class MockMySqlD1 {
  constructor() {
    this.tables = {
      ov_rooms: new Map(), // code -> row
      ov_signals: new Map(), // id -> row
      ov_relay_events: new Map() // id -> row
    };
    this.sqlLog = [];
  }

  prepare(sql) {
    const db = this;
    const normalized = String(sql).replace(/\s+/g, ' ').trim();
    db.sqlLog.push(normalized);

    // Enforce MySQL-compatible SQL (forbid SQLite-only syntax)
    assert.ok(!/\bAUTOINCREMENT\b/i.test(normalized), `SQLite-only AUTOINCREMENT found in SQL: ${normalized}`);
    assert.ok(!/\bINSERT\s+OR\s+REPLACE\b/i.test(normalized), `SQLite-only INSERT OR REPLACE found in SQL: ${normalized}`);
    assert.ok(!/\bstrftime\s*\(/i.test(normalized), `SQLite-only strftime() found in SQL: ${normalized}`);

    let boundParams = [];

    const stmt = {
      bind(...params) {
        boundParams = params;
        return stmt;
      },
      async run() {
        return db._exec(normalized, boundParams, 'run');
      },
      async first() {
        const res = db._exec(normalized, boundParams, 'first');
        return res;
      },
      async all() {
        const rows = db._exec(normalized, boundParams, 'all');
        return { results: rows };
      }
    };
    return stmt;
  }

  _exec(sql, params, mode) {
    if (/^CREATE TABLE IF NOT EXISTS /i.test(sql)) {
      return { success: true };
    }

    // DELETE statements
    if (/^DELETE FROM ov_rooms WHERE updated_at < \?$/i.test(sql)) {
      const [cutoff] = params;
      for (const [k, row] of this.tables.ov_rooms.entries()) {
        if (Number(row.updated_at) < Number(cutoff)) this.tables.ov_rooms.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_rooms WHERE code = \?$/i.test(sql)) {
      this.tables.ov_rooms.delete(params[0]);
      return { success: true };
    }
    if (/^DELETE FROM ov_signals WHERE created_at < \?$/i.test(sql)) {
      const [cutoff] = params;
      for (const [k, row] of this.tables.ov_signals.entries()) {
        if (Number(row.created_at) < Number(cutoff)) this.tables.ov_signals.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_signals WHERE room_code = \?$/i.test(sql)) {
      const [code] = params;
      for (const [k, row] of this.tables.ov_signals.entries()) {
        if (row.room_code === code) this.tables.ov_signals.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_signals WHERE room_code = \? AND to_peer = \?$/i.test(sql)) {
      const [code, toPeer] = params;
      for (const [k, row] of this.tables.ov_signals.entries()) {
        if (row.room_code === code && row.to_peer === toPeer) this.tables.ov_signals.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_signals WHERE id = \?$/i.test(sql)) {
      this.tables.ov_signals.delete(params[0]);
      return { success: true };
    }
    if (/^DELETE FROM ov_relay_events WHERE created_at < \?$/i.test(sql)) {
      const [cutoff] = params;
      for (const [k, row] of this.tables.ov_relay_events.entries()) {
        if (Number(row.created_at) < Number(cutoff)) this.tables.ov_relay_events.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_relay_events WHERE room_code = \?$/i.test(sql)) {
      const [code] = params;
      for (const [k, row] of this.tables.ov_relay_events.entries()) {
        if (row.room_code === code) this.tables.ov_relay_events.delete(k);
      }
      return { success: true };
    }

    // INSERT statements
    if (/^INSERT INTO ov_rooms /i.test(sql)) {
      const [
        code, host_id, host_name, seed, world_mode, game_mode, dimension,
        world_name, is_public, player_count, max_players, players_json,
        created_at, updated_at
      ] = params;
      this.tables.ov_rooms.set(code, {
        code, host_id, host_name, seed, world_mode, game_mode, dimension,
        world_name, is_public, player_count, max_players, players_json,
        created_at, updated_at
      });
      return { success: true };
    }
    if (/^INSERT INTO ov_signals /i.test(sql)) {
      const [id, room_code, from_peer, to_peer, sig_type, payload, created_at] = params;
      this.tables.ov_signals.set(id, { id, room_code, from_peer, to_peer, sig_type, payload, created_at });
      return { success: true };
    }
    if (/^INSERT INTO ov_relay_events /i.test(sql)) {
      const [id, room_code, from_peer, to_peer, evt_type, payload, created_at] = params;
      this.tables.ov_relay_events.set(id, { id, room_code, from_peer, to_peer, evt_type, payload, created_at });
      return { success: true };
    }

    // UPDATE statements
    if (/^UPDATE ov_rooms SET player_count = \?, players_json = \?, updated_at = \? WHERE code = \?$/i.test(sql)) {
      const [player_count, players_json, updated_at, code] = params;
      const row = this.tables.ov_rooms.get(code);
      if (row) {
        row.player_count = player_count;
        row.players_json = players_json;
        row.updated_at = updated_at;
      }
      return { success: true };
    }
    if (/^UPDATE ov_rooms SET updated_at = \? WHERE code = \?$/i.test(sql)) {
      const [updated_at, code] = params;
      const row = this.tables.ov_rooms.get(code);
      if (row) row.updated_at = updated_at;
      return { success: true };
    }
    if (/^UPDATE ov_rooms SET world_mode = \?, game_mode = \?, dimension = \?, player_count = \?, players_json = \?, updated_at = \? WHERE code = \?$/i.test(sql)) {
      const [world_mode, game_mode, dimension, player_count, players_json, updated_at, code] = params;
      const row = this.tables.ov_rooms.get(code);
      if (row) {
        row.world_mode = world_mode;
        row.game_mode = game_mode;
        row.dimension = dimension;
        row.player_count = player_count;
        row.players_json = players_json;
        row.updated_at = updated_at;
      }
      return { success: true };
    }

    // SELECT statements
    if (/^SELECT code FROM ov_rooms WHERE code = \?$/i.test(sql)) {
      const row = this.tables.ov_rooms.get(params[0]);
      return row ? { code: row.code } : null;
    }
    if (/^SELECT .* FROM ov_rooms WHERE code = \?$/i.test(sql)) {
      const row = this.tables.ov_rooms.get(params[0]);
      return row ? { ...row } : null;
    }
    if (/^SELECT .* FROM ov_rooms WHERE is_public = 1 AND updated_at >= \? ORDER BY created_at DESC LIMIT 50$/i.test(sql)) {
      const [cutoff] = params;
      const rows = Array.from(this.tables.ov_rooms.values())
        .filter((r) => Number(r.is_public) === 1 && Number(r.updated_at) >= Number(cutoff))
        .sort((a, b) => Number(b.created_at) - Number(a.created_at))
        .slice(0, 50)
        .map((r) => ({ ...r }));
      return mode === 'first' ? (rows[0] || null) : rows;
    }
    if (/^SELECT .* FROM ov_signals WHERE room_code = \? AND to_peer = \? ORDER BY created_at ASC LIMIT 64$/i.test(sql)) {
      const [code, toPeer] = params;
      const rows = Array.from(this.tables.ov_signals.values())
        .filter((r) => r.room_code === code && r.to_peer === toPeer)
        .sort((a, b) => Number(a.created_at) - Number(b.created_at))
        .slice(0, 64)
        .map((r) => ({ ...r }));
      return rows;
    }
    if (/^SELECT .* FROM ov_relay_events WHERE room_code = \? AND created_at > \? ORDER BY id ASC LIMIT 100$/i.test(sql)) {
      const [code, since] = params;
      return Array.from(this.tables.ov_relay_events.values())
        .filter((r) => r.room_code === code && Number(r.created_at) > Number(since))
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, 100)
        .map((r) => ({ ...r }));
    }
    if (/^SELECT .* FROM ov_relay_events WHERE room_code = \? AND id > \? ORDER BY id ASC LIMIT 100$/i.test(sql)) {
      const [code, since] = params;
      return Array.from(this.tables.ov_relay_events.values())
        .filter((r) => r.room_code === code && Number(r.id) > Number(since))
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, 100)
        .map((r) => ({ ...r }));
    }
    if (/^SELECT .* FROM ov_relay_events WHERE room_code = \? ORDER BY id ASC LIMIT 100$/i.test(sql)) {
      const [code] = params;
      return Array.from(this.tables.ov_relay_events.values())
        .filter((r) => r.room_code === code)
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, 100)
        .map((r) => ({ ...r }));
    }

    throw new Error(`MockMySqlD1 unhandled SQL: ${sql}`);
  }
}

// ---------------------------------------------------------------------------
// Router mock fetch that dispatches directly to the Spacefast Function exports
// ---------------------------------------------------------------------------

function createMockFetch(db, requestLog = []) {
  return async function mockFetch(urlInput, init = {}) {
    const rawUrl = String(urlInput);
    const fullUrl = rawUrl.startsWith('http') ? rawUrl : `https://openvoxel.local${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
    const parsed = new URL(fullUrl);
    const method = (init.method || 'GET').toUpperCase();
    const bodyText = init.body != null ? String(init.body) : undefined;

    requestLog.push({
      method,
      pathname: parsed.pathname,
      search: parsed.search,
      body: bodyText ? (() => { try { return JSON.parse(bodyText); } catch (_) { return bodyText; } })() : null,
      ts: Date.now()
    });

    const req = new Request(fullUrl, {
      method,
      headers: init.headers || {},
      body: (method === 'GET' || method === 'HEAD') ? undefined : bodyText
    });

    if (parsed.pathname === '/api/rooms') {
      const handler = roomsHandler[method];
      assert.ok(handler, `No /api/rooms handler for ${method}`);
      return handler(req, { env: { DB: db }, params: {} });
    }

    const match = parsed.pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (match) {
      const code = decodeURIComponent(match[1]);
      const handler = roomCodeHandler[method];
      assert.ok(handler, `No /api/rooms/[code] handler for ${method}`);
      return handler(req, { env: { DB: db }, params: { code } });
    }

    return new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404 });
  };
}

// ---------------------------------------------------------------------------
// Mock BroadcastChannel & paired Mock RTCPeerConnection (with DataChannel + Audio Tracks)
// ---------------------------------------------------------------------------

class MockBroadcastChannel {
  static channels = new Map();
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    this.closed = false;
    if (!MockBroadcastChannel.channels.has(name)) {
      MockBroadcastChannel.channels.set(name, new Set());
    }
    MockBroadcastChannel.channels.get(name).add(this);
  }
  postMessage(data) {
    if (this.closed) return;
    const set = MockBroadcastChannel.channels.get(this.name);
    if (!set) return;
    const clone = JSON.parse(JSON.stringify(data));
    for (const ch of set) {
      if (ch !== this && !ch.closed && typeof ch.onmessage === 'function') {
        ch.onmessage({ data: clone });
      }
    }
  }
  close() {
    this.closed = true;
    const set = MockBroadcastChannel.channels.get(this.name);
    if (set) set.delete(this);
  }
}

function createMockRtcEnvironment({ failDataChannel = false } = {}) {
  const peersBySdpId = new Map();
  let nextPcId = 1;

  class MockDataChannel {
    constructor(label, ownerPc) {
      this.label = label;
      this.ownerPc = ownerPc;
      this.remote = null;
      this.readyState = 'connecting';
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
    }
    _open() {
      if (this.readyState === 'open' || this.readyState === 'closed') return;
      this.readyState = 'open';
      if (typeof this.onopen === 'function') this.onopen();
    }
    send(data) {
      if (this.readyState !== 'open') throw new Error('DataChannel not open');
      if (this.remote && this.remote.readyState === 'open' && typeof this.remote.onmessage === 'function') {
        const remoteDc = this.remote;
        queueMicrotask(() => {
          if (remoteDc.readyState === 'open' && typeof remoteDc.onmessage === 'function') {
            remoteDc.onmessage({ data });
          }
        });
      }
    }
    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      if (typeof this.onclose === 'function') this.onclose();
    }
  }

  class MockRTCPeerConnection {
    constructor(config = {}) {
      this.id = `pc_${nextPcId++}`;
      this.config = config;
      this.localDescription = null;
      this.remoteDescription = null;
      this.iceGatheringState = 'complete';
      this.connectionState = 'new';
      this.iceConnectionState = 'new';
      this.onicecandidate = null;
      this.onicegatheringstatechange = null;
      this.onconnectionstatechange = null;
      this.oniceconnectionstatechange = null;
      this.ondatachannel = null;
      this.ontrack = null;
      this._dc = null;
      this._remotePc = null;
      this._senders = [];
      this._iceCandidatesAdded = [];
      this._offerCount = 0;
      peersBySdpId.set(this.id, this);
    }

    createDataChannel(label) {
      const dc = new MockDataChannel(label, this);
      this._dc = dc;
      return dc;
    }

    addTrack(track, stream) {
      const sender = {
        track,
        stream,
        replacedTracks: [],
        replaceTrack(nextTrack) {
          this.track = nextTrack;
          this.replacedTracks.push(nextTrack);
          return Promise.resolve();
        }
      };
      this._senders.push(sender);
      return sender;
    }

    removeTrack(sender) {
      const idx = this._senders.indexOf(sender);
      if (idx !== -1) this._senders.splice(idx, 1);
    }

    async createOffer() {
      this._offerCount++;
      const audioTag = this._senders.length > 0 ? 'a=audio-track\r\n' : '';
      return {
        type: 'offer',
        sdp: `v=0\r\no=- ${this.id} ${this._offerCount} IN IP4 127.0.0.1\r\n${audioTag}`
      };
    }

    async createAnswer() {
      const audioTag = this._senders.length > 0 ? 'a=audio-track\r\n' : '';
      return {
        type: 'answer',
        sdp: `v=0\r\no=- ${this.id} 1 IN IP4 127.0.0.1\r\n${audioTag}`
      };
    }

    async setLocalDescription(desc) {
      this.localDescription = desc;
      if (typeof this.onicecandidate === 'function') {
        const self = this;
        queueMicrotask(() => {
          if (typeof self.onicecandidate === 'function') {
            self.onicecandidate({ candidate: { candidate: `candidate:${self.id}`, sdpMid: '0', sdpMLineIndex: 0 } });
            self.onicecandidate({ candidate: null });
          }
        });
      }
    }

    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      const match = String(desc && desc.sdp || '').match(/o=- (pc_\d+)/);
      if (match) {
        const other = peersBySdpId.get(match[1]);
        if (other && other !== this) {
          this._remotePc = other;
          other._remotePc = this;
          this._syncTracksToRemote(other);
          other._syncTracksToRemote(this);
          if (!failDataChannel && desc.type === 'answer') {
            this._connectChannels(other);
          }
        }
      }
    }

    async addIceCandidate(cand) {
      this._iceCandidatesAdded.push(cand);
    }

    _syncTracksToRemote(other) {
      if (!other || typeof other.ontrack !== 'function') return;
      for (const s of this._senders) {
        if (!s.track || s._notifiedRemote === other) continue;
        s._notifiedRemote = other;
        const stream = s.stream || {
          id: `stream_${this.id}`,
          tracks: [s.track],
          getAudioTracks: () => [s.track],
          getTracks: () => [s.track]
        };
        queueMicrotask(() => {
          if (typeof other.ontrack === 'function') {
            other.ontrack({ track: s.track, streams: [stream] });
          }
        });
      }
    }

    _connectChannels(other) {
      if (this._dc && !this._dc.remote) {
        const guestDc = new MockDataChannel(this._dc.label, other);
        this._dc.remote = guestDc;
        guestDc.remote = this._dc;
        other._dc = guestDc;
        this.connectionState = 'connected';
        other.connectionState = 'connected';
        queueMicrotask(() => {
          if (typeof other.ondatachannel === 'function') {
            other.ondatachannel({ channel: guestDc });
          }
          this._dc._open();
          guestDc._open();
        });
      }
    }

    close() {
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
      if (this._dc) this._dc.close();
    }
  }

  return { MockRTCPeerConnection, peersBySdpId };
}

function createMockMediaStream(id = 'mic_1', trackId = 'audio_track_1') {
  const track = { id: trackId, kind: 'audio', enabled: true };
  return {
    id,
    tracks: [track],
    getAudioTracks() { return [track]; },
    getTracks() { return [track]; }
  };
}

function loadMultiplayerInSandbox({ fetchFn, RTCPeerConnectionCtor, BroadcastChannelCtor } = {}) {
  const src = fs.readFileSync(MULTIPLAYER_JS_PATH, 'utf8');
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    TextEncoder,
    TextDecoder,
    Buffer,
    btoa,
    atob,
    crypto: globalThis.crypto,
    fetch: fetchFn,
    RTCPeerConnection: RTCPeerConnectionCtor,
    BroadcastChannel: BroadcastChannelCtor
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'src/multiplayer.js' });
  return sandbox;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 2500, stepMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await wait(stepMs);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Test Runner
// ---------------------------------------------------------------------------

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// 1. Build & SQL Hygiene
test('build.mjs hygiene & Spacefast Function SQL/import rules', async () => {
  const mpSrc = fs.readFileSync(MULTIPLAYER_JS_PATH, 'utf8');
  const roomsSrc = fs.readFileSync(ROOMS_JS_PATH, 'utf8');
  const codeSrc = fs.readFileSync(ROOM_CODE_JS_PATH, 'utf8');

  // src/multiplayer.js: zero external URLs, zero </script>, zero <link>
  assert.ok(!/https?:\/\//i.test(mpSrc), 'src/multiplayer.js must contain zero http(s):// external URLs');
  assert.ok(!/wss?:\/\//i.test(mpSrc), 'src/multiplayer.js must contain zero ws(s):// external URLs');
  assert.ok(!/stun:|turn:/i.test(mpSrc), 'src/multiplayer.js must contain zero stun:/turn: URLs');
  assert.ok(!/<\/script>/i.test(mpSrc), 'src/multiplayer.js must contain zero </script> tags');
  assert.ok(!/<link\b/i.test(mpSrc), 'src/multiplayer.js must contain zero <link> tags');

  // Spacefast Functions: zero node: imports, zero SQLite-only syntax
  for (const [label, src] of [['rooms.js', roomsSrc], ['[code].js', codeSrc]]) {
    assert.ok(!/from\s+['"]node:/i.test(src) && !/require\s*\(\s*['"]node:/i.test(src), `${label} must not import node:* modules`);
    assert.ok(!/\bAUTOINCREMENT\b/i.test(src), `${label} must not use SQLite AUTOINCREMENT`);
    assert.ok(!/\bINSERT\s+OR\s+REPLACE\b/i.test(src), `${label} must not use SQLite INSERT OR REPLACE`);
    assert.ok(!/\bstrftime\s*\(/i.test(src), `${label} must not use SQLite strftime`);
  }

  // Dual export verification: both window.MC.Multiplayer AND globalThis.MC.Multiplayer
  const sandbox = loadMultiplayerInSandbox({});
  assert.ok(sandbox.window.MC && sandbox.window.MC.Multiplayer, 'window.MC.Multiplayer must exist');
  assert.ok(sandbox.globalThis.MC && sandbox.globalThis.MC.Multiplayer, 'globalThis.MC.Multiplayer must exist');
  assert.strictEqual(sandbox.window.MC.Multiplayer, sandbox.globalThis.MC.Multiplayer);

  // Also works when window is undefined (pure globalThis / Node)
  const nodeOnlySandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    URL, TextEncoder, TextDecoder, Buffer, btoa, atob, crypto: globalThis.crypto
  };
  nodeOnlySandbox.globalThis = nodeOnlySandbox;
  vm.createContext(nodeOnlySandbox);
  vm.runInContext(mpSrc, nodeOnlySandbox, { filename: 'src/multiplayer.js' });
  assert.ok(nodeOnlySandbox.globalThis.MC && nodeOnlySandbox.globalThis.MC.Multiplayer, 'globalThis.MC.Multiplayer works without window');
});

// 2. Spacefast Functions API: room creation, gameMode/worldMode, listing, join, leave, heartbeat, close, TTL
test('Spacefast Functions: create, list, filter, join, heartbeat, leave, close, TTL cleanup', async () => {
  const db = new MockMySqlD1();
  const mockFetch = createMockFetch(db);

  // Create 3 rooms with different modes/visibility
  const r1Resp = await mockFetch('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({
      hostId: 'host_1',
      hostName: 'Alice',
      seed: '4242',
      worldMode: 'default',
      gameMode: 'survival',
      dimension: 'overworld',
      worldName: 'Survival Haven',
      isPublic: true,
      maxPlayers: 2
    })
  });
  assert.strictEqual(r1Resp.status, 201);
  const r1 = await r1Resp.json();
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.code.length, 4);
  for (const ch of r1.code) {
    assert.ok(UNAMBIGUOUS_ALPHABET.has(ch), `Room code char ${ch} must be unambiguous`);
  }
  assert.strictEqual(r1.worldMode, 'default');
  assert.strictEqual(r1.gameMode, 'survival');
  assert.strictEqual(r1.maxPlayers, 2);

  await wait(5);
  const r2Resp = await mockFetch('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({
      hostId: 'host_2',
      hostName: 'Bob',
      seed: '9999',
      worldMode: 'flat',
      gameMode: 'spleef',
      dimension: 'overworld',
      worldName: 'Spleef Arena',
      isPublic: true,
      maxPlayers: 8
    })
  });
  const r2 = await r2Resp.json();
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.worldMode, 'flat');
  assert.strictEqual(r2.gameMode, 'spleef');

  await wait(5);
  const r3Resp = await mockFetch('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({
      hostId: 'host_3',
      hostName: 'Charlie',
      seed: '777',
      gameMode: 'skywars',
      isPublic: false
    })
  });
  const r3 = await r3Resp.json();
  assert.strictEqual(r3.ok, true);
  assert.strictEqual(r3.maxPlayers, 8); // default 8

  // List public rooms -> sorted newest first (r2 then r1), private r3 excluded
  const listAll = await (await mockFetch('/api/rooms')).json();
  assert.strictEqual(listAll.ok, true);
  assert.deepEqual(listAll.rooms.map((r) => r.code), [r2.code, r1.code]);

  // Filter by ?gameMode=spleef and ?worldMode=flat
  const listSpleef = await (await mockFetch('/api/rooms?gameMode=spleef')).json();
  assert.deepEqual(listSpleef.rooms.map((r) => r.code), [r2.code]);
  const listFlat = await (await mockFetch('/api/rooms?worldMode=flat&gameMode=spleef')).json();
  assert.deepEqual(listFlat.rooms.map((r) => r.code), [r2.code]);

  // Join r1 (fills maxPlayers=2)
  const join1 = await (await mockFetch(`/api/rooms/${r1.code}`, {
    method: 'POST',
    body: JSON.stringify({ action: 'join', peerId: 'guest_1', name: 'Guest1' })
  })).json();
  assert.strictEqual(join1.ok, true);
  assert.strictEqual(join1.playerCount, 2);

  // Room r1 is now full -> excluded from default GET /api/rooms and rejects 3rd player with 409
  const listOpen = await (await mockFetch('/api/rooms')).json();
  assert.deepEqual(listOpen.rooms.map((r) => r.code), [r2.code]);

  const joinFullResp = await mockFetch(`/api/rooms/${r1.code}`, {
    method: 'POST',
    body: JSON.stringify({ action: 'join', peerId: 'guest_2', name: 'Guest2' })
  });
  assert.strictEqual(joinFullResp.status, 409);

  // Heartbeat updates playerCount & updated_at (authenticated with hostToken)
  const hb = await (await mockFetch(`/api/rooms/${r2.code}`, {
    method: 'POST',
    headers: { 'X-Room-Token': r2.hostToken },
    body: JSON.stringify({ action: 'heartbeat', peerId: 'host_2', playerCount: 4, gameMode: 'build_battle', dimension: 'nether' })
  })).json();
  assert.strictEqual(hb.ok, true);
  assert.strictEqual(hb.playerCount, 4);
  assert.strictEqual(hb.gameMode, 'build_battle');
  assert.strictEqual(hb.dimension, 'nether');
  assert.ok(hb.updatedAt > 0);

  // POST action='leave' for guest_1 frees slot in r1 and signals host_1 (authenticated with peerToken)
  const leaveGuest = await (await mockFetch(`/api/rooms/${r1.code}`, {
    method: 'POST',
    headers: { 'X-Room-Token': join1.peerToken },
    body: JSON.stringify({ action: 'leave', peerId: 'guest_1' })
  })).json();
  assert.strictEqual(leaveGuest.ok, true);
  assert.strictEqual(leaveGuest.closed, false);
  assert.strictEqual(leaveGuest.playerCount, 1);

  const hostSignals = await (await mockFetch(`/api/rooms/${r1.code}?peerId=host_1`, {
    headers: { 'X-Room-Token': r1.hostToken }
  })).json();
  assert.ok(hostSignals.signals.some((s) => s.type === 'peer_leave' && s.fromPeerId === 'guest_1'));

  // DELETE with mismatched hostId returns 403 and keeps room open
  const badDelResp = await mockFetch(`/api/rooms/${r1.code}?hostId=intruder`, { method: 'DELETE' });
  assert.strictEqual(badDelResp.status, 403);
  const stillOpen = await mockFetch(`/api/rooms/${r1.code}`);
  assert.strictEqual(stillOpen.status, 200);

  // DELETE with matching hostId + hostToken closes room
  const goodDel = await (await mockFetch(`/api/rooms/${r1.code}?hostId=host_1`, {
    method: 'DELETE',
    headers: { 'X-Room-Token': r1.hostToken }
  })).json();
  assert.strictEqual(goodDel.ok, true);
  assert.strictEqual(goodDel.closed, true);
  const goneResp = await mockFetch(`/api/rooms/${r1.code}`);
  assert.strictEqual(goneResp.status, 404);

  // TTL cleanup removes expired rooms
  const expiredRow = db.tables.ov_rooms.get(r2.code);
  expiredRow.updated_at = Date.now() - 3 * 60 * 60 * 1000; // 3 hours ago (> 2h TTL)
  const afterTtl = await (await mockFetch('/api/rooms')).json();
  assert.strictEqual(afterTtl.rooms.length, 0);
});

// 3. Online Multiplayer: WebRTC signaling, guest polling stops on DC open, host gentle polling, quickMatch
test('Online multiplayer: WebRTC handshake, guest stops polling on DC open, quickMatch', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);
  const { MockRTCPeerConnection } = createMockRtcEnvironment();

  const sandbox = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: MockRTCPeerConnection
  });

  const host = sandbox.globalThis.MC.Multiplayer.createSession();
  const guest = sandbox.globalThis.MC.Multiplayer.createSession();

  // quickMatch returns { noneFound: true } when no public rooms exist
  const emptyMatch = await guest.quickMatch({ name: 'Steve', gameMode: 'spleef' });
  assert.strictEqual(emptyMatch.noneFound, true);

  // Host creates public spleef room
  const hostRes = await host.hostOnlineRoom({
    name: 'HostAlice',
    seed: '555123',
    worldMode: 'flat',
    gameMode: 'spleef',
    dimension: 'overworld',
    worldName: 'Spleef Stadium',
    isPublic: true,
    maxPlayers: 6,
    pollActiveMs: 40,
    pollIdleMs: 120,
    heartbeatMs: 30000
  });
  assert.strictEqual(hostRes.ok, true);
  assert.strictEqual(hostRes.gameMode, 'spleef');

  // Verify listPublicRooms finds it
  const listed = await guest.listPublicRooms({ gameMode: 'spleef' });
  assert.strictEqual(listed.ok, true);
  assert.strictEqual(listed.rooms.length, 1);
  assert.strictEqual(listed.rooms[0].code, hostRes.code);

  // Guest joins via quickMatch
  let welcomedData = null;
  guest.onWelcome((w) => { welcomedData = w; });

  const matchRes = await guest.quickMatch({
    name: 'GuestBob',
    gameMode: 'spleef',
    handshakePollMs: 40,
    heartbeatMs: 30000,
    webrtcTimeoutMs: 4000
  });
  assert.strictEqual(matchRes.ok, true);
  assert.strictEqual(matchRes.code, hostRes.code);

  // Wait for WebRTC handshake + DataChannel open + welcome packet
  const connected = await waitFor(() => guest.isConnected() && welcomedData !== null, 2000);
  assert.ok(connected, 'Guest should connect via WebRTC DataChannel and receive welcome');
  assert.strictEqual(guest.getStatus().transport, 'webrtc');
  assert.strictEqual(guest.getStatus().polling, false, 'Guest MUST stop polling GET /api/rooms/:code once DataChannel connects');
  assert.strictEqual(welcomedData.gameMode, 'spleef');

  // Verify ZERO additional GET polls from guest after DC open
  const guestPeerId = guest.getStatus().peerId;
  const countGuestGets = () => reqLog.filter(
    (r) => r.method === 'GET' && r.pathname === `/api/rooms/${hostRes.code}` && r.search.includes(guestPeerId)
  ).length;
  const getsRightAfterConnect = countGuestGets();
  await wait(220);
  const getsLater = countGuestGets();
  assert.strictEqual(getsLater, getsRightAfterConnect, 'Guest must make zero GET /api/rooms/:code calls after WebRTC DataChannel connects');

  // Verify block edit and chat work over WebRTC DataChannel
  const receivedBlocks = [];
  const receivedChats = [];
  guest.onBlockEdit((evt) => receivedBlocks.push(evt));
  host.onChat((msg) => receivedChats.push(msg));

  assert.strictEqual(host.sendBlockEdit('overworld', 10, 65, -4, 3, 1), true);
  assert.strictEqual(guest.sendChat('Hello Spleef!'), true);

  const delivered = await waitFor(() => receivedBlocks.length === 1 && receivedChats.length === 1, 1000);
  assert.ok(delivered, 'Block edit and chat should deliver over WebRTC DataChannel');
  assert.strictEqual(receivedBlocks[0].x, 10);
  assert.strictEqual(receivedBlocks[0].id, 3);
  assert.strictEqual(receivedChats[0].text, 'Hello Spleef!');

  // Clean leaveRoom
  const guestLeave = await guest.leaveRoom();
  assert.strictEqual(guestLeave.ok, true);
  assert.strictEqual(guest.isConnected(), false);

  const hostLeave = await host.leaveRoom();
  assert.strictEqual(hostLeave.ok, true);
  assert.strictEqual(hostLeave.closed, true);
});

// 4. HTTP Relay Fallback when WebRTC DataChannel fails
test('HTTP relay fallback: activates only on WebRTC failure and delivers throttled events', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);
  // WebRTC DataChannel deliberately never opens
  const { MockRTCPeerConnection } = createMockRtcEnvironment({ failDataChannel: true });

  const sandbox = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: MockRTCPeerConnection
  });

  const host = sandbox.globalThis.MC.Multiplayer.createSession();
  const guest = sandbox.globalThis.MC.Multiplayer.createSession();

  const hostRes = await host.hostOnlineRoom({
    name: 'RelayHost',
    seed: '777',
    gameMode: 'survival',
    isPublic: true,
    pollActiveMs: 40,
    pollIdleMs: 80,
    relayIntervalMs: 110,
    heartbeatMs: 30000
  });
  assert.strictEqual(hostRes.ok, true);

  let welcomed = null;
  guest.onWelcome((w) => { welcomed = w; });

  const joinRes = await guest.joinOnlineRoom(hostRes.code, {
    name: 'RelayGuest',
    handshakePollMs: 40,
    relayIntervalMs: 110,
    webrtcTimeoutMs: 120,
    heartbeatMs: 30000
  });
  assert.strictEqual(joinRes.ok, true);

  // Relay should NOT be active before webrtcTimeoutMs expires
  assert.strictEqual(guest.getStatus().relayActive, false);

  // Wait for fallback to engage and host to welcome guest via relay
  const relayReady = await waitFor(() => guest.getStatus().relayActive && welcomed !== null, 2000);
  assert.ok(relayReady, 'Guest should fall back to HTTP relay and receive welcome from host');
  assert.strictEqual(guest.getStatus().transport, 'relay');

  // Verify chat & block edits work over HTTP relay
  const hostChats = [];
  const guestBlocks = [];
  host.onChat((m) => hostChats.push(m));
  guest.onBlockEdit((b) => guestBlocks.push(b));

  guest.sendChat('Relay message!');
  host.sendBlockEdit('overworld', 2, 64, 5, 1, 0);

  const relayDelivered = await waitFor(() => hostChats.length === 1 && guestBlocks.length === 1, 1500);
  assert.ok(relayDelivered, 'Chat and block edits should flow over HTTP relay fallback');
  assert.strictEqual(hostChats[0].text, 'Relay message!');
  assert.strictEqual(guestBlocks[0].id, 1);

  const relayPosts = reqLog.filter((r) => r.method === 'POST' && r.body && r.body.action === 'relay');
  assert.ok(relayPosts.length >= 2, 'Expected relay POST actions when fallback is active');

  await guest.leaveRoom();
  await host.leaveRoom();
});

// 5. WebRTC Audio Track hooks for MC.Voice + getPeerList()
test('WebRTC audio tracks: setLocalAudioStream attach/replace/remove + renegotiation + onRemoteAudioStream + getPeerList', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);
  const { MockRTCPeerConnection } = createMockRtcEnvironment();

  const sandbox = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: MockRTCPeerConnection
  });

  const host = sandbox.globalThis.MC.Multiplayer.createSession();
  const guest = sandbox.globalThis.MC.Multiplayer.createSession();

  const hostRemoteStreams = [];
  const guestRemoteStreams = [];
  const unsubGuestAudio = guest.onRemoteAudioStream((peerId, stream) => {
    guestRemoteStreams.push({ peerId, stream });
  });
  host.onRemoteAudioStream((peerId, stream) => {
    hostRemoteStreams.push({ peerId, stream });
  });

  const hostRes = await host.hostOnlineRoom({
    name: 'VoiceHost',
    gameMode: 'creative',
    isPublic: true,
    pollActiveMs: 35,
    pollIdleMs: 100,
    heartbeatMs: 30000
  });
  await guest.joinOnlineRoom(hostRes.code, {
    name: 'VoiceGuest',
    handshakePollMs: 35,
    heartbeatMs: 30000
  });

  assert.ok(await waitFor(() => guest.isConnected() && host.getPeerList().length === 1, 2000), 'Peers should connect');

  // Verify getPeerList() shape
  const hostPeers = host.getPeerList();
  assert.strictEqual(hostPeers.length, 1);
  assert.strictEqual(hostPeers[0].name, 'VoiceGuest');
  assert.strictEqual(hostPeers[0].state, 'connected');
  assert.ok(typeof hostPeers[0].skin === 'string');
  assert.ok(hostPeers[0].cosmetics && typeof hostPeers[0].cosmetics === 'object');

  // Attach local audio stream on host AFTER DataChannel is open -> triggers clean renegotiation via signal
  const hostMic1 = createMockMediaStream('host_mic_1', 'host_track_1');
  const setRes = await host.setLocalAudioStream(hostMic1);
  assert.strictEqual(setRes.ok, true);
  assert.strictEqual(setRes.hasStream, true);

  // Guest should receive remote audio stream via pc.ontrack (even though guest stopped polling!)
  const gotGuestAudio = await waitFor(() => guestRemoteStreams.length >= 1, 1500);
  assert.ok(gotGuestAudio, 'Guest onRemoteAudioStream must fire when host attaches audio and renegotiates');
  assert.strictEqual(guestRemoteStreams[0].peerId, hostRes.hostId);
  assert.strictEqual(guestRemoteStreams[0].stream.id, 'host_mic_1');

  // Verify renegotiation signal was sent via POST /api/rooms/:code action='signal'
  const renegSignals = reqLog.filter(
    (r) => r.method === 'POST' && r.body && r.body.action === 'signal' && r.body.payload && r.body.payload.renegotiate === true
  );
  assert.ok(renegSignals.length >= 1, 'Renegotiation must send signal via /api/rooms/:code');

  // Replace local audio stream on host
  const hostMic2 = createMockMediaStream('host_mic_2', 'host_track_2');
  await host.setLocalAudioStream(hostMic2);

  // Verify auto-attach to future peers: guest2 joins AFTER host already has local audio stream
  const guest2 = sandbox.globalThis.MC.Multiplayer.createSession();
  const guest2RemoteStreams = [];
  guest2.onRemoteAudioStream((peerId, stream) => guest2RemoteStreams.push({ peerId, stream }));

  await guest2.joinOnlineRoom(hostRes.code, {
    name: 'VoiceGuest2',
    handshakePollMs: 35,
    heartbeatMs: 30000
  });

  const guest2GotAudio = await waitFor(() => guest2.isConnected() && guest2RemoteStreams.length >= 1, 2000);
  assert.ok(guest2GotAudio, 'Future peer must automatically receive existing local audio stream');
  assert.strictEqual(guest2RemoteStreams[0].peerId, hostRes.hostId);

  // Remove local audio stream with null
  const clearRes = await host.setLocalAudioStream(null);
  assert.strictEqual(clearRes.ok, true);
  assert.strictEqual(clearRes.hasStream, false);

  // Unsubscribe works cleanly
  unsubGuestAudio();
  const prevCount = guestRemoteStreams.length;
  await guest.setLocalAudioStream(createMockMediaStream('guest_mic', 'guest_track'));
  await wait(80);
  assert.strictEqual(guestRemoteStreams.length, prevCount);
  assert.ok(await waitFor(() => hostRemoteStreams.length >= 1, 1500), 'Host should receive guest remote audio stream');

  await guest2.leaveRoom();
  await guest.leaveRoom();
  await host.leaveRoom();
});

// 6. DataChannel Broadcast Helpers: Cosmetics (with auto-send on connect), Emote, Minigame
test('DataChannel broadcasts: cosmetics (auto-send + custom data URL), emote, minigame', async () => {
  const db = new MockMySqlD1();
  const mockFetch = createMockFetch(db);
  const { MockRTCPeerConnection } = createMockRtcEnvironment();

  const sandbox = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: MockRTCPeerConnection
  });

  const host = sandbox.globalThis.MC.Multiplayer.createSession();
  const guest = sandbox.globalThis.MC.Multiplayer.createSession();

  const customSkinUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  const hostCosmetics = { cape: 'elytra_gold', hat: 'crown', trail: 'flame' };

  // Pre-configure host cosmetics BEFORE guest connects -> must auto-send on peer connect
  host.broadcastCosmetics(customSkinUrl, hostCosmetics);

  const guestReceivedCosmetics = [];
  const guestReceivedEmotes = [];
  const hostReceivedEmotes = [];
  const guestReceivedMinigame = [];

  guest.onCosmetics((peerId, skin, cosmetics) => {
    guestReceivedCosmetics.push({ peerId, skin, cosmetics });
  });
  guest.onEmote((peerId, emoteId) => {
    guestReceivedEmotes.push({ peerId, emoteId });
  });
  host.onEmote((evt) => {
    hostReceivedEmotes.push(evt);
  });
  guest.onMinigame((eventType, payload, peerId) => {
    guestReceivedMinigame.push({ eventType, payload, peerId });
  });

  const hostRes = await host.hostOnlineRoom({
    name: 'CosHost',
    gameMode: 'build_battle',
    isPublic: true,
    pollActiveMs: 35,
    heartbeatMs: 30000
  });
  await guest.joinOnlineRoom(hostRes.code, {
    name: 'CosGuest',
    handshakePollMs: 35,
    heartbeatMs: 30000
  });

  const autoCosmeticsOk = await waitFor(() => guest.isConnected() && guestReceivedCosmetics.length >= 1, 2000);
  assert.ok(autoCosmeticsOk, 'Host cosmetics must auto-send when guest connects');
  assert.strictEqual(guestReceivedCosmetics[0].skin, customSkinUrl);
  assert.deepEqual(JSON.parse(JSON.stringify(guestReceivedCosmetics[0].cosmetics)), hostCosmetics);

  // Ensure normal 20Hz state tick does not clobber custom data URL skin
  host.tick(0.1, { x: 5, y: 65, z: 5, yaw: 0, pitch: 0, skin: 'custom' }, { dimension: 'overworld' });
  await wait(50);
  const peerEntry = guest.getPeerList().find((p) => p.peerId === hostRes.hostId);
  assert.ok(peerEntry, 'Host should be in guest peer list');
  assert.strictEqual(peerEntry.skin, customSkinUrl, 'Custom data URL skin must be preserved across state ticks');
  assert.deepEqual(JSON.parse(JSON.stringify(peerEntry.cosmetics)), hostCosmetics);

  // Emotes & Minigame events
  assert.strictEqual(host.broadcastEmote('wave'), true);
  assert.strictEqual(guest.broadcastEmote('dance_victory'), true);
  assert.strictEqual(host.broadcastMinigame('round_start', { theme: 'Castle', durationSec: 180 }), true);

  const allBroadcasts = await waitFor(
    () => guestReceivedEmotes.length === 1 && hostReceivedEmotes.length === 1 && guestReceivedMinigame.length === 1,
    1500
  );
  assert.ok(allBroadcasts, 'Emote and minigame broadcasts must deliver cleanly');
  assert.strictEqual(guestReceivedEmotes[0].emoteId, 'wave');
  assert.strictEqual(hostReceivedEmotes[0].emoteId, 'dance_victory');
  assert.strictEqual(guestReceivedMinigame[0].eventType, 'round_start');
  assert.deepEqual(JSON.parse(JSON.stringify(guestReceivedMinigame[0].payload)), { theme: 'Castle', durationSec: 180 });

  await guest.leaveRoom();
  await host.leaveRoom();
});

// 7. Backward compatibility: BroadcastChannel local mode & manual WebRTC offer/answer
test('Preserved legacy APIs: BroadcastChannel hostLocal/joinLocal & manual WebRTC offer/answer', async () => {
  const { MockRTCPeerConnection } = createMockRtcEnvironment();
  const sandbox = loadMultiplayerInSandbox({
    RTCPeerConnectionCtor: MockRTCPeerConnection,
    BroadcastChannelCtor: MockBroadcastChannel
  });

  // BroadcastChannel local mode
  const localHost = sandbox.MC.Multiplayer.createSession();
  const localGuest = sandbox.MC.Multiplayer.createSession();
  let localWelcome = null;
  localGuest.onWelcome((w) => { localWelcome = w; });

  assert.strictEqual(localHost.hostLocal('my-room', 'LocalHost', () => ({ seed: 101, dimension: 'overworld' })).ok, true);
  assert.strictEqual(localGuest.joinLocal('my-room', 'LocalGuest').ok, true);
  assert.ok(localWelcome !== null, 'BroadcastChannel guest should receive welcome immediately');
  assert.strictEqual(localWelcome.seed, 101);
  localHost.disconnect();
  localGuest.disconnect();

  // Manual WebRTC offer/answer
  const p2pHost = sandbox.MC.Multiplayer.createSession();
  const p2pGuest = sandbox.MC.Multiplayer.createSession();
  let p2pWelcome = null;
  p2pGuest.onWelcome((w) => { p2pWelcome = w; });

  const offerCode = await p2pHost.createWebRTCOffer('P2PHost', () => ({ seed: 202, dimension: 'overworld' }));
  assert.ok(offerCode.startsWith('OV2:'));
  const answerCode = await p2pGuest.acceptWebRTCOffer(offerCode, 'P2PGuest');
  assert.ok(answerCode.startsWith('OV2:'));
  await p2pHost.completeWebRTCAnswer(answerCode);

  const p2pReady = await waitFor(() => p2pHost.isConnected() && p2pGuest.isConnected() && p2pWelcome !== null, 1500);
  assert.ok(p2pReady, 'Manual WebRTC offer/answer handshake must still work');
  assert.strictEqual(p2pWelcome.seed, 202);
  p2pHost.disconnect();
  p2pGuest.disconnect();
});

// 8. Host gentle polling backoff (active -> idle)
test('Host polling backoff: switches from active interval to slower idle interval when no activity', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);

  const sandbox = loadMultiplayerInSandbox({ fetchFn: mockFetch });
  const host = sandbox.globalThis.MC.Multiplayer.createSession();

  const hostRes = await host.hostOnlineRoom({
    name: 'BackoffHost',
    gameMode: 'survival',
    isPublic: false,
    pollActiveMs: 60,
    pollIdleMs: 220,
    heartbeatMs: 30000
  });
  assert.strictEqual(hostRes.ok, true);

  // Wait for 4 polls: first 3 spaced ~60ms apart, 4th spaced ~220ms after 3rd
  const got4 = await waitFor(() => reqLog.filter((r) => r.method === 'GET').length >= 4, 1500);
  assert.ok(got4, 'Host should complete 4 polls including idle backoff');

  const getTimes = reqLog.filter((r) => r.method === 'GET').map((r) => r.ts);
  const activeDelta = getTimes[1] - getTimes[0];
  const idleDelta = getTimes[3] - getTimes[2];
  assert.ok(idleDelta > activeDelta + 80, `Expected idle backoff interval (${idleDelta}ms) > active interval (${activeDelta}ms)`);

  await host.leaveRoom();
});

// ---------------------------------------------------------------------------
// Execute all tests
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;

for (const t of tests) {
  try {
    await t.fn();
    passed++;
    console.log(`PASS: ${t.name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${t.name}`);
    console.error(err && err.stack ? err.stack : err);
  }
}

console.log(`\nSummary: ${passed}/${tests.length} tests passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
