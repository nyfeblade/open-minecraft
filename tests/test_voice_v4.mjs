#!/usr/bin/env node
/**
 * OpenVoxel v4 — 3D Spatial Proximity Voice Chat Test Suite
 *
 * Usage: node tests/test_voice_v4.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const VOICE_PATH = path.join(SRC, 'voice.js');

// ---------------------------------------------------------------------------
// Mock Web Audio, MediaStream, DOM, and Multiplayer harness
// ---------------------------------------------------------------------------

function createMockAudioParam(initial = 0) {
  return {
    value: initial,
    calls: [],
    setValueAtTime(v, t) {
      this.value = v;
      this.calls.push({ op: 'setValueAtTime', v, t });
    },
    setTargetAtTime(v, t, tc) {
      this.value = v;
      this.calls.push({ op: 'setTargetAtTime', v, t, tc });
    },
  };
}

function createMockAudioNode(type, extra = {}) {
  const node = {
    type,
    connections: [],
    disconnected: false,
    connect(dest) {
      this.connections.push(dest);
      return dest;
    },
    disconnect() {
      this.disconnected = true;
      this.connections = [];
    },
    ...extra,
  };
  return node;
}

function createMockAudioContext(opts = {}) {
  const legacyListener = !!opts.legacyListener;
  const legacyPanner = !!opts.legacyPanner;
  const byteOnlyAnalyser = !!opts.byteOnlyAnalyser;

  const createdNodes = {
    gains: [],
    panners: [],
    analysers: [],
    sources: [],
  };

  const listener = legacyListener
    ? {
        position: [0, 0, 0],
        orientation: [0, 0, -1, 0, 1, 0],
        setPosition(x, y, z) {
          this.position = [x, y, z];
        },
        setOrientation(fx, fy, fz, ux, uy, uz) {
          this.orientation = [fx, fy, fz, ux, uy, uz];
        },
      }
    : {
        positionX: createMockAudioParam(0),
        positionY: createMockAudioParam(0),
        positionZ: createMockAudioParam(0),
        forwardX: createMockAudioParam(0),
        forwardY: createMockAudioParam(0),
        forwardZ: createMockAudioParam(-1),
        upX: createMockAudioParam(0),
        upY: createMockAudioParam(1),
        upZ: createMockAudioParam(0),
      };

  const ctx = {
    state: opts.initialState || 'running',
    currentTime: 1.5,
    resumedCount: 0,
    closed: false,
    destination: createMockAudioNode('destination'),
    listener,
    createdNodes,
    resume() {
      this.resumedCount++;
      this.state = 'running';
      return Promise.resolve();
    },
    close() {
      this.closed = true;
      this.state = 'closed';
      return Promise.resolve();
    },
    createGain() {
      const node = createMockAudioNode('gain', {
        gain: createMockAudioParam(1.0),
      });
      createdNodes.gains.push(node);
      return node;
    },
    createPanner() {
      const pannerExtra = {
        panningModel: 'equalpower',
        distanceModel: 'inverse',
        refDistance: 1,
        maxDistance: 10000,
        rolloffFactor: 1,
        coneInnerAngle: 360,
        coneOuterAngle: 360,
        coneOuterGain: 0,
      };
      if (legacyPanner) {
        pannerExtra.position = [0, 0, 0];
        pannerExtra.setPosition = function (x, y, z) {
          this.position = [x, y, z];
        };
      } else {
        pannerExtra.positionX = createMockAudioParam(0);
        pannerExtra.positionY = createMockAudioParam(0);
        pannerExtra.positionZ = createMockAudioParam(0);
      }
      const node = createMockAudioNode('panner', pannerExtra);
      createdNodes.panners.push(node);
      return node;
    },
    createAnalyser() {
      const node = createMockAudioNode('analyser', {
        fftSize: 2048,
        smoothingTimeConstant: 0.8,
        _mockAmplitude: 0,
        setMockAmplitude(amp) {
          this._mockAmplitude = amp;
        },
      });
      if (!byteOnlyAnalyser) {
        node.getFloatTimeDomainData = function (buf) {
          for (let i = 0; i < buf.length; i++) {
            buf[i] = this._mockAmplitude * (i % 2 === 0 ? 1 : -1);
          }
        };
      }
      node.getByteTimeDomainData = function (buf) {
        for (let i = 0; i < buf.length; i++) {
          const signed = this._mockAmplitude * (i % 2 === 0 ? 1 : -1);
          buf[i] = Math.max(0, Math.min(255, Math.round(128 + signed * 128)));
        }
      };
      createdNodes.analysers.push(node);
      return node;
    },
    createMediaStreamSource(stream) {
      const node = createMockAudioNode('mediaStreamSource', { mediaStream: stream });
      createdNodes.sources.push(node);
      return node;
    },
  };

  return ctx;
}

function createMockMediaStream(id = 'stream_1', trackCount = 1) {
  const tracks = [];
  for (let i = 0; i < trackCount; i++) {
    tracks.push({
      id: `${id}_audio_${i}`,
      kind: 'audio',
      enabled: true,
      stopped: false,
      onended: null,
      stop() {
        this.stopped = true;
      },
    });
  }
  return {
    id,
    tracks,
    getTracks() {
      return tracks.slice();
    },
    getAudioTracks() {
      return tracks.filter((t) => t.kind === 'audio');
    },
  };
}

function createMockDocument() {
  const bodyChildren = [];
  const body = {
    children: bodyChildren,
    appendChild(el) {
      el.parentNode = body;
      bodyChildren.push(el);
      return el;
    },
    removeChild(el) {
      const idx = bodyChildren.indexOf(el);
      if (idx !== -1) bodyChildren.splice(idx, 1);
      el.parentNode = null;
      return el;
    },
  };

  const createdAudio = [];
  return {
    body,
    createdAudio,
    createElement(tag) {
      const el = {
        tagName: String(tag).toUpperCase(),
        muted: false,
        autoplay: false,
        playsInline: false,
        srcObject: null,
        style: {},
        attrs: {},
        parentNode: null,
        playCalls: 0,
        pauseCalls: 0,
        setAttribute(k, v) {
          this.attrs[k] = String(v);
        },
        play() {
          this.playCalls++;
          return Promise.resolve();
        },
        pause() {
          this.pauseCalls++;
        },
      };
      if (String(tag).toLowerCase() === 'audio') {
        createdAudio.push(el);
      }
      return el;
    },
  };
}

function createMockMultiplayer() {
  const remoteStreamListeners = [];
  const peerChangeListeners = [];
  const localStreamHistory = [];

  return {
    localStreamHistory,
    setLocalAudioStream(stream) {
      localStreamHistory.push(stream);
    },
    onRemoteAudioStream(cb) {
      remoteStreamListeners.push(cb);
      return () => {
        const i = remoteStreamListeners.indexOf(cb);
        if (i !== -1) remoteStreamListeners.splice(i, 1);
      };
    },
    onPeerChange(cb) {
      peerChangeListeners.push(cb);
      return () => {
        const i = peerChangeListeners.indexOf(cb);
        if (i !== -1) peerChangeListeners.splice(i, 1);
      };
    },
    emitRemoteAudioStream(arg1, arg2) {
      for (const cb of remoteStreamListeners.slice()) {
        if (arguments.length >= 2) cb(arg1, arg2);
        else cb(arg1);
      }
    },
    emitPeerChange(evt) {
      for (const cb of peerChangeListeners.slice()) cb(evt);
    },
  };
}

function loadVoiceSandbox(opts = {}) {
  const mockDoc = opts.withDocument === false ? undefined : createMockDocument();
  const mockAudioContexts = [];
  let AudioContextCtor = undefined;
  if (opts.withAudioContext !== false) {
    AudioContextCtor = function MockAudioContext() {
      const ctx = createMockAudioContext(opts.audioCtxOpts || {});
      mockAudioContexts.push(ctx);
      return ctx;
    };
  }

  const getUserMediaCalls = [];
  const mediaDevices =
    opts.withMediaDevices === false
      ? undefined
      : {
          getUserMedia(constraints) {
            getUserMediaCalls.push(constraints);
            if (typeof opts.onGetUserMedia === 'function') {
              return opts.onGetUserMedia(constraints);
            }
            return Promise.resolve(createMockMediaStream(`mic_${getUserMediaCalls.length}`));
          },
        };

  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    TypeError,
    RangeError,
    Promise,
    Float32Array,
    Uint8Array,
    isNaN,
    isFinite,
    setTimeout,
    clearTimeout,
    navigator: mediaDevices ? { mediaDevices } : {},
    document: mockDoc,
    AudioContext: AudioContextCtor,
  };

  if (opts.noWindow) {
    sandbox.globalThis = sandbox;
  } else {
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
  }

  sandbox.MC = {};
  if (opts.multiplayer) {
    sandbox.MC.Multiplayer = opts.multiplayer;
  }

  const ctx = vm.createContext(sandbox);
  const code = fs.readFileSync(VOICE_PATH, 'utf8');
  vm.runInContext(code, ctx, { filename: 'src/voice.js' });

  return {
    MC: ctx.MC,
    Voice: ctx.MC.Voice,
    sandbox: ctx,
    mockDoc,
    mockAudioContexts,
    getUserMediaCalls,
  };
}

function approxEqual(actual, expected, eps = 1e-5, msg = '') {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg ? msg + ': ' : ''}expected ${actual} to be within ${eps} of ${expected}`
  );
}

const plain = (v) => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------

const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}

async function test(name, fn) {
  const full = currentSuite ? `${currentSuite} :: ${name}` : name;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name: full, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  [PASS] ${full} (${Date.now() - t0}ms)\n`);
  } catch (err) {
    results.push({ name: full, ok: false, err, ms: Date.now() - t0 });
    process.stdout.write(`  [FAIL] ${full}\n         ${err && err.stack ? err.stack : err}\n`);
  }
}

// ===========================================================================
// 1. MODULE ATTACHMENT & HYGIENE
// ===========================================================================
suite('1. Module Attachment & Build Hygiene');

await test('attaches to both window.MC.Voice and globalThis.MC.Voice (browser & Node)', () => {
  const browserEnv = loadVoiceSandbox();
  assert.ok(browserEnv.sandbox.window.MC.Voice, 'window.MC.Voice should exist');
  assert.equal(browserEnv.sandbox.globalThis.MC.Voice, browserEnv.sandbox.window.MC.Voice);

  const nodeEnv = loadVoiceSandbox({ noWindow: true, withDocument: false });
  assert.ok(nodeEnv.sandbox.globalThis.MC.Voice, 'globalThis.MC.Voice should exist without window');
  assert.equal(typeof nodeEnv.Voice.enable, 'function');
  assert.equal(typeof nodeEnv.Voice.createInstance, 'function');
});

await test('voice.js adheres to bundle hygiene (no </script, <link, or external URLs)', () => {
  const src = fs.readFileSync(VOICE_PATH, 'utf8');
  assert.equal(/<\/script/i.test(src), false, 'src/voice.js must not contain </script');
  assert.equal(/<link\b/i.test(src), false, 'src/voice.js must not contain <link');
  assert.equal(/https?:\/\//i.test(src), false, 'src/voice.js must not contain http(s) URLs');
});

// ===========================================================================
// 2. SPATIAL MATH & LISTENER ORIENTATION
// ===========================================================================
suite('2. Spatial Math & Listener Orientation');

await test('computeListenerOrientation matches OpenVoxel right-handed basis (forward x up = right)', () => {
  const { Voice } = loadVoiceSandbox();

  // yaw = 0, pitch = 0 -> looking along -Z, up = +Y, right = +X
  const o0 = Voice.computeListenerOrientation(0, 0);
  approxEqual(o0.forwardX, 0);
  approxEqual(o0.forwardY, 0);
  approxEqual(o0.forwardZ, -1);
  approxEqual(o0.upX, 0);
  approxEqual(o0.upY, 1);
  approxEqual(o0.upZ, 0);

  // yaw = PI/2, pitch = 0 -> looking along +X, up = +Y, right = +Z
  const oEast = Voice.computeListenerOrientation(Math.PI / 2, 0);
  approxEqual(oEast.forwardX, 1);
  approxEqual(oEast.forwardY, 0);
  approxEqual(oEast.forwardZ, 0);
  approxEqual(oEast.upX, 0);
  approxEqual(oEast.upY, 1);
  approxEqual(oEast.upZ, 0);

  // Arbitrary yaw & pitch -> unit length, orthogonal, right = forward x up = [cos(yaw), 0, sin(yaw)]
  for (const yaw of [-2.4, -0.7, 0.35, 1.8, Math.PI]) {
    for (const pitch of [-1.1, -0.4, 0, 0.55, 1.2]) {
      const o = Voice.computeListenerOrientation(yaw, pitch);
      const fLen = Math.hypot(o.forwardX, o.forwardY, o.forwardZ);
      const uLen = Math.hypot(o.upX, o.upY, o.upZ);
      const dot = o.forwardX * o.upX + o.forwardY * o.upY + o.forwardZ * o.upZ;
      approxEqual(fLen, 1, 1e-5, 'forward unit length');
      approxEqual(uLen, 1, 1e-5, 'up unit length');
      approxEqual(dot, 0, 1e-5, 'forward orthogonal to up');

      // Web Audio right = forward x up
      const rx = o.forwardY * o.upZ - o.forwardZ * o.upY;
      const ry = o.forwardZ * o.upX - o.forwardX * o.upZ;
      const rz = o.forwardX * o.upY - o.forwardY * o.upX;
      approxEqual(rx, Math.cos(yaw), 1e-5, 'right.x');
      approxEqual(ry, 0, 1e-5, 'right.y');
      approxEqual(rz, Math.sin(yaw), 1e-5, 'right.z');
    }
  }
});

await test('updateSpatial updates both modern AudioParam listener and legacy setPosition/setOrientation', async () => {
  // Modern AudioParam API
  const env1 = loadVoiceSandbox();
  await env1.Voice.enable({ mode: 'open' });
  const ctx1 = env1.mockAudioContexts[0];
  env1.Voice.updateSpatial({ x: 12.5, y: 65.6, z: -8.25 }, Math.PI / 2, 0.25, new Map());

  approxEqual(ctx1.listener.positionX.value, 12.5);
  approxEqual(ctx1.listener.positionY.value, 65.6);
  approxEqual(ctx1.listener.positionZ.value, -8.25);
  const expOrient = env1.Voice.computeListenerOrientation(Math.PI / 2, 0.25);
  approxEqual(ctx1.listener.forwardX.value, expOrient.forwardX);
  approxEqual(ctx1.listener.forwardY.value, expOrient.forwardY);
  approxEqual(ctx1.listener.forwardZ.value, expOrient.forwardZ);
  approxEqual(ctx1.listener.upX.value, expOrient.upX);
  approxEqual(ctx1.listener.upY.value, expOrient.upY);
  approxEqual(ctx1.listener.upZ.value, expOrient.upZ);

  // Legacy setPosition / setOrientation API + legacy PannerNode.setPosition
  const env2 = loadVoiceSandbox({
    audioCtxOpts: { legacyListener: true, legacyPanner: true },
  });
  await env2.Voice.enable({ mode: 'open' });
  const ctx2 = env2.mockAudioContexts[0];
  env2.Voice.attachRemoteStream('peer_legacy', createMockMediaStream('rem_legacy'));
  env2.Voice.updateSpatial([3, 70, -4], Math.PI, -0.3, {
    peer_legacy: { x: 8, y: 70, z: -4, dimension: 'overworld' },
  });

  assert.deepEqual(ctx2.listener.position, [3, 70, -4]);
  const expOrient2 = env2.Voice.computeListenerOrientation(Math.PI, -0.3);
  approxEqual(ctx2.listener.orientation[0], expOrient2.forwardX);
  approxEqual(ctx2.listener.orientation[1], expOrient2.forwardY);
  approxEqual(ctx2.listener.orientation[2], expOrient2.forwardZ);
  approxEqual(ctx2.listener.orientation[3], expOrient2.upX);
  approxEqual(ctx2.listener.orientation[4], expOrient2.upY);
  approxEqual(ctx2.listener.orientation[5], expOrient2.upZ);
  assert.deepEqual(ctx2.createdNodes.panners[0].position, [8, 70, -4]);
});

// ===========================================================================
// 3. MIC CAPTURE, PTT/OPEN MODES, MUTE GATING & MULTIPLAYER HANDOFF
// ===========================================================================
suite('3. Mic Capture, PTT/Mute Gating & Multiplayer Handoff');

await test('enable() captures mic with AEC/NS/AGC, registers with Multiplayer, and never routes mic to destination', async () => {
  const mp = createMockMultiplayer();
  const env = loadVoiceSandbox({
    multiplayer: mp,
    audioCtxOpts: { initialState: 'suspended' },
  });

  const res = await env.Voice.enable({ mode: 'ptt' });
  assert.equal(res.ok, true);
  assert.equal(env.getUserMediaCalls.length, 1);
  assert.deepEqual(plain(env.getUserMediaCalls[0]), {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  // Resumed suspended AudioContext
  const ctx = env.mockAudioContexts[0];
  assert.equal(ctx.state, 'running');
  assert.equal(ctx.resumedCount >= 1, true);

  // Handed local stream to MC.Multiplayer.setLocalAudioStream
  assert.equal(mp.localStreamHistory.length, 1);
  assert.equal(mp.localStreamHistory[0], res.stream);

  // Local mic graph: source -> localAnalyser, NOT connected to destination
  assert.equal(ctx.createdNodes.sources.length, 1);
  assert.equal(ctx.createdNodes.analysers.length, 1);
  const localSource = ctx.createdNodes.sources[0];
  const localAnalyser = ctx.createdNodes.analysers[0];
  assert.equal(localSource.connections[0], localAnalyser);
  assert.equal(localAnalyser.connections.length, 0, 'Local mic analyser must not connect to destination');
});

await test('PTT & mute gating toggle audioTrack.enabled without renegotiating', async () => {
  const mp = createMockMultiplayer();
  const env = loadVoiceSandbox({ multiplayer: mp });
  const { Voice } = env;

  const res = await Voice.enable({ mode: 'ptt' });
  const track = res.stream.tracks[0];

  // Default PTT inactive -> mic track disabled immediately (no hot-mic leak)
  assert.equal(track.enabled, false);
  assert.equal(Voice.isTransmitting(), false);

  // Hold PTT -> track enabled
  Voice.setPushToTalkActive(true);
  assert.equal(track.enabled, true);
  assert.equal(Voice.isTransmitting(), true);

  // Mute overrides PTT
  Voice.setMuted(true);
  assert.equal(track.enabled, false);
  assert.equal(Voice.isTransmitting(), false);

  // Toggle mute off while PTT still held -> resumes transmitting
  assert.equal(Voice.toggleMute(), false);
  assert.equal(track.enabled, true);

  // Release PTT -> track disabled
  Voice.setPushToTalkActive(false);
  assert.equal(track.enabled, false);

  // Switch to open mic -> track enabled without re-calling getUserMedia or setLocalAudioStream
  Voice.setMode('open');
  assert.equal(track.enabled, true);
  assert.equal(Voice.isTransmitting(), true);

  // Mute in open mode -> disabled
  Voice.setMuted(true);
  assert.equal(track.enabled, false);
  Voice.setMuted(false);
  assert.equal(track.enabled, true);

  // Switch back to ptt -> disabled since pttActive is false
  Voice.setMode('ptt');
  assert.equal(track.enabled, false);

  // Verify zero renegotiation occurred
  assert.equal(env.getUserMediaCalls.length, 1);
  assert.equal(mp.localStreamHistory.length, 1);
});

await test('disable() stops tracks, clears Multiplayer stream, and cleans up remote audio graphs', async () => {
  const mp = createMockMultiplayer();
  const env = loadVoiceSandbox({ multiplayer: mp });
  const { Voice, mockDoc } = env;

  Voice.init();
  const res = await Voice.enable({ mode: 'open' });
  const localTrack = res.stream.tracks[0];
  const ctx = env.mockAudioContexts[0];

  // Attach remote stream via Multiplayer event
  const remStream = createMockMediaStream('peer_a_stream');
  mp.emitRemoteAudioStream('peer_a', remStream);
  assert.equal(Voice.getState().peers.length, 1);
  assert.equal(mockDoc.body.children.length, 1);

  Voice.disable();

  assert.equal(localTrack.stopped, true, 'Local mic track must be stopped');
  assert.equal(mp.localStreamHistory[mp.localStreamHistory.length - 1], null, 'Multiplayer stream cleared');
  assert.equal(Voice.getState().enabled, false);
  assert.equal(Voice.getState().peers.length, 0);
  assert.equal(mockDoc.body.children.length, 0, 'Hidden audio element removed from DOM');
  assert.equal(ctx.createdNodes.panners[0].disconnected, true, 'PannerNode disconnected');
  assert.equal(ctx.createdNodes.sources[0].disconnected, true, 'Local MediaStreamSource disconnected');
  assert.equal(ctx.createdNodes.sources[1].disconnected, true, 'Remote MediaStreamSource disconnected');
});

await test('disable() during in-flight getUserMedia stops resolved tracks without leaking mic', async () => {
  let resolveMic;
  const env = loadVoiceSandbox({
    onGetUserMedia: () => new Promise((resolve) => { resolveMic = resolve; }),
  });

  const enablePromise = env.Voice.enable({ mode: 'open' });
  assert.equal(env.Voice.getState().status, 'enabling');

  env.Voice.disable();
  const lateStream = createMockMediaStream('late_mic');
  resolveMic(lateStream);

  const res = await enablePromise;
  assert.equal(res.ok, false);
  assert.equal(lateStream.tracks[0].stopped, true, 'Canceled stream track must be stopped immediately');
  assert.equal(env.Voice.getState().enabled, false);
});

await test('permission denial fails gracefully without throwing', async () => {
  const env = loadVoiceSandbox({
    onGetUserMedia: () => Promise.reject(new Error('Permission denied by user')),
  });

  const res = await env.Voice.enable({ mode: 'open' });
  assert.equal(res.ok, false);
  assert.match(res.error, /Permission denied/);
  assert.equal(env.Voice.getState().enabled, false);
  assert.equal(env.Voice.getState().status, 'error');
});

// ===========================================================================
// 4. 3D SPATIAL AUDIO GRAPH & CHROME HIDDEN AUDIO WORKAROUND
// ===========================================================================
suite('4. Remote 3D Spatial Audio Graph & Chrome Workaround');

await test('attachRemoteStream builds exact HRTF node chain and hidden muted <audio> workaround', async () => {
  const mp = createMockMultiplayer();
  const env = loadVoiceSandbox({ multiplayer: mp });
  const { Voice, mockDoc } = env;

  Voice.init();
  const stream = createMockMediaStream('remote_1');
  assert.equal(Voice.attachRemoteStream('p_alice', stream), true);

  const ctx = env.mockAudioContexts[0];
  // Master gain + per-peer gain = 2 gains
  assert.equal(ctx.createdNodes.gains.length, 2);
  const masterGain = ctx.createdNodes.gains[0];
  const peerGain = ctx.createdNodes.gains[1];
  const peerSource = ctx.createdNodes.sources[0];
  const peerPanner = ctx.createdNodes.panners[0];
  const peerAnalyser = ctx.createdNodes.analysers[0];

  // Exact graph: source -> peerGain -> panner -> analyser -> masterGain -> destination
  assert.equal(peerSource.connections[0], peerGain);
  assert.equal(peerGain.connections[0], peerPanner);
  assert.equal(peerPanner.connections[0], peerAnalyser);
  assert.equal(peerAnalyser.connections[0], masterGain);
  assert.equal(masterGain.connections[0], ctx.destination);

  // Exact PannerNode HRTF parameters
  assert.equal(peerPanner.panningModel, 'HRTF');
  assert.equal(peerPanner.distanceModel, 'inverse');
  assert.equal(peerPanner.refDistance, 5);
  assert.equal(peerPanner.maxDistance, 32);
  approxEqual(peerPanner.rolloffFactor, 1.4);

  // Chrome hidden muted <audio> workaround
  assert.equal(mockDoc.createdAudio.length, 1);
  const el = mockDoc.createdAudio[0];
  assert.equal(el.muted, true);
  assert.equal(el.autoplay, true);
  assert.equal(el.playsInline, true);
  assert.equal(el.style.display, 'none');
  assert.equal(el.srcObject, stream);
  assert.equal(el.playCalls, 1);
  assert.equal(el.parentNode, mockDoc.body);

  // Detach cleans up element & nodes
  assert.equal(Voice.detachRemoteStream('p_alice'), true);
  assert.equal(el.pauseCalls, 1);
  assert.equal(el.srcObject, null);
  assert.equal(el.parentNode, null);
  assert.equal(peerSource.disconnected, true);
  assert.equal(peerGain.disconnected, true);
  assert.equal(peerPanner.disconnected, true);
  assert.equal(peerAnalyser.disconnected, true);
  assert.equal(Voice.getState().peers.length, 0);
});

await test('init() auto-subscribes to Multiplayer onRemoteAudioStream (both signatures) and onPeerChange', () => {
  const mp = createMockMultiplayer();
  const env = loadVoiceSandbox({ multiplayer: mp });
  const { Voice } = env;

  Voice.init();

  // Signature 1: (peerId, stream)
  mp.emitRemoteAudioStream('p_one', createMockMediaStream('s1'));
  // Signature 2: ({ peerId, stream })
  mp.emitRemoteAudioStream({ peerId: 'p_two', stream: createMockMediaStream('s2') });
  assert.equal(Voice.getState().peers.length, 2);

  // Peer leaves -> auto-detaches only that peer
  mp.emitPeerChange({ type: 'leave', peer: { peerId: 'p_one' } });
  assert.deepEqual(
    plain(Voice.getState().peers.map((p) => p.peerId)),
    ['p_two']
  );

  // Null stream removes peer
  mp.emitRemoteAudioStream('p_two', null);
  assert.equal(Voice.getState().peers.length, 0);

  // Disconnect clears all remote peers
  mp.emitRemoteAudioStream('p_three', createMockMediaStream('s3'));
  mp.emitRemoteAudioStream('p_four', createMockMediaStream('s4'));
  assert.equal(Voice.getState().peers.length, 2);
  mp.emitPeerChange({ type: 'disconnected', peer: null });
  assert.equal(Voice.getState().peers.length, 0);
});

// ===========================================================================
// 5. DISTANCE ATTENUATION, DIMENSION ISOLATION & PER-PEER CONTROLS
// ===========================================================================
suite('5. Distance Attenuation, Dimension Isolation & Per-Peer Controls');

await test('distance gating, smooth edge fade, and dimension isolation mute peers cleanly', () => {
  const env = loadVoiceSandbox();
  const { Voice } = env;

  Voice.attachRemoteStream('p_bob', createMockMediaStream('bob_s'));
  const ctx = env.mockAudioContexts[0];
  const peerGain = ctx.createdNodes.gains[1];
  const peerPanner = ctx.createdNodes.panners[0];
  const peerAnalyser = ctx.createdNodes.analysers[0];
  peerAnalyser.setMockAmplitude(0.25);

  const listenerPos = { x: 0, y: 64, z: 0, dimension: 'overworld' };

  // 1. Close (distance 10 <= 27.2 fadeStart): full gain = 1.0, speaking = true
  Voice.updateSpatial(listenerPos, 0, 0, new Map([
    ['p_bob', { x: 10, y: 64, z: 0, dimension: 'overworld' }],
  ]));
  approxEqual(peerPanner.positionX.value, 10);
  approxEqual(peerPanner.positionY.value, 64);
  approxEqual(peerPanner.positionZ.value, 0);
  approxEqual(peerGain.gain.value, 1.0);
  assert.equal(Voice.isPeerSpeaking('p_bob'), true);
  assert.deepEqual(plain(Voice.getSpeakingPeers()), ['p_bob']);
  approxEqual(Voice.getPeerState('p_bob').distance, 10);

  // 2. Smooth fade zone (distance 29.6 is midpoint of 27.2..32): gain ~ 0.5
  Voice.updateSpatial(listenerPos, 0, 0, new Map([
    ['p_bob', { x: 29.6, y: 64, z: 0, dimension: 'overworld' }],
  ]));
  approxEqual(peerGain.gain.value, 0.5, 1e-3);
  assert.equal(Voice.getPeerState('p_bob').inRange, true);

  // 3. Beyond maxDistance (35 > 32): cleanly muted (gain = 0, speaking = false)
  Voice.updateSpatial(listenerPos, 0, 0, new Map([
    ['p_bob', { x: 35, y: 64, z: 0, dimension: 'overworld' }],
  ]));
  approxEqual(peerGain.gain.value, 0);
  assert.equal(Voice.getPeerState('p_bob').inRange, false);
  assert.equal(Voice.isPeerSpeaking('p_bob'), false);
  assert.equal(Voice.getPeerLevel('p_bob'), 0);

  // 4. Same coordinates (distance 0) but different dimension ('nether' vs 'overworld'): cleanly muted!
  Voice.updateSpatial(listenerPos, 0, 0, [
    { peerId: 'p_bob', x: 0, y: 64, z: 0, dimension: 'nether' },
  ]);
  approxEqual(peerGain.gain.value, 0);
  assert.equal(Voice.getPeerState('p_bob').sameDimension, false);
  assert.equal(Voice.getPeerState('p_bob').inRange, false);
  assert.equal(Voice.isPeerSpeaking('p_bob'), false);

  // 5. Listener enters Nether too -> audible again!
  Voice.updateSpatial({ x: 0, y: 64, z: 0, dimension: 'nether' }, 0, 0, {
    p_bob: { x: 3, y: 64, z: 4, dimension: 'nether' },
  });
  approxEqual(Voice.getPeerState('p_bob').distance, 5);
  approxEqual(peerGain.gain.value, 1.0);
  assert.equal(Voice.getPeerState('p_bob').sameDimension, true);
  assert.equal(Voice.isPeerSpeaking('p_bob'), true);
});

await test('per-peer volume/mute, master volume, and dynamic maxDistance/refDistance updates', () => {
  const env = loadVoiceSandbox();
  const { Voice } = env;

  // Set per-peer preferences BEFORE stream attaches
  assert.equal(Voice.setPeerVolume('p_carol', 1.6), 1.6);
  assert.equal(Voice.setPeerVolume('p_carol', 99), 2.0, 'peer volume clamps at 2.0');
  assert.equal(Voice.setPeerVolume('p_carol', -5), 0, 'peer volume clamps at 0');
  Voice.setPeerVolume('p_carol', 1.5);
  Voice.setPeerMuted('p_carol', true);

  Voice.attachRemoteStream('p_carol', createMockMediaStream('carol_s'));
  const ctx = env.mockAudioContexts[0];
  const masterGain = ctx.createdNodes.gains[0];
  const peerGain = ctx.createdNodes.gains[1];
  const peerPanner = ctx.createdNodes.panners[0];
  const peerAnalyser = ctx.createdNodes.analysers[0];
  peerAnalyser.setMockAmplitude(0.3);

  // Muted -> gain 0 even when adjacent
  Voice.updateSpatial({ x: 0, y: 64, z: 0 }, 0, 0, { p_carol: { x: 2, y: 64, z: 0 } });
  approxEqual(peerGain.gain.value, 0);
  assert.equal(Voice.isPeerSpeaking('p_carol'), false);

  // Unmute -> restored to saved 1.5 peer volume
  Voice.setPeerMuted('p_carol', false);
  approxEqual(peerGain.gain.value, 1.5);
  Voice.updateSpatial({ x: 0, y: 64, z: 0 }, 0, 0, { p_carol: { x: 2, y: 64, z: 0 } });
  assert.equal(Voice.isPeerSpeaking('p_carol'), true);

  // Master volume clamping (0..1.5)
  assert.equal(Voice.setMasterVolume(1.35), 1.35);
  approxEqual(masterGain.gain.value, 1.35);
  assert.equal(Voice.setMasterVolume(5.0), 1.5);
  approxEqual(masterGain.gain.value, 1.5);
  assert.equal(Voice.setMasterVolume(-1), 0);
  approxEqual(masterGain.gain.value, 0);

  // Dynamic setMaxDistance / setRefDistance updates active panners and gating immediately
  Voice.updateSpatial({ x: 0, y: 64, z: 0 }, 0, 0, { p_carol: { x: 20, y: 64, z: 0 } });
  assert.equal(Voice.getPeerState('p_carol').inRange, true);
  assert.equal(Voice.isPeerSpeaking('p_carol'), true);

  Voice.setMaxDistance(15);
  assert.equal(peerPanner.maxDistance, 15);
  assert.equal(Voice.getPeerState('p_carol').inRange, false);
  assert.equal(Voice.isPeerSpeaking('p_carol'), false);
  approxEqual(peerGain.gain.value, 0);

  Voice.setRefDistance(3);
  assert.equal(peerPanner.refDistance, 3);
});

// ===========================================================================
// 6. LOCAL SPEAKING RMS, NOISE GATE & STATE EVENTS
// ===========================================================================
suite('6. Speaking Detection, Noise Gate & onStateChange Events');

await test('local RMS speaking detection (float & byte fallback) obeys noise gate & transmitting state', async () => {
  // Float time-domain path
  const env = loadVoiceSandbox();
  const { Voice } = env;

  await Voice.enable({ mode: 'ptt' });
  const localAnalyser = env.mockAudioContexts[0].createdNodes.analysers[0];
  Voice.setNoiseGateThreshold(0.05);

  // Loud signal, but PTT inactive -> NOT speaking
  localAnalyser.setMockAmplitude(0.4);
  Voice.updateSpatial({ x: 0, y: 64, z: 0 }, 0, 0, null);
  assert.equal(Voice.isLocalSpeaking(), false);
  assert.equal(Voice.getLocalLevel(), 0);

  // Hold PTT with signal below noise gate -> NOT speaking, level measured
  Voice.setPushToTalkActive(true);
  localAnalyser.setMockAmplitude(0.02);
  Voice.updateSpatial({ x: 0, y: 64, z: 0 }, 0, 0, null);
  assert.equal(Voice.isLocalSpeaking(), false);
  approxEqual(Voice.getLocalLevel(), 0.02, 1e-3);

  // Signal above noise gate -> speaking!
  localAnalyser.setMockAmplitude(0.25);
  Voice.updateSpatial({ x: 0, y: 64, z: 0 }, 0, 0, null);
  assert.equal(Voice.isLocalSpeaking(), true);
  approxEqual(Voice.getLocalLevel(), 0.25, 1e-3);

  // Byte time-domain fallback path (no getFloatTimeDomainData)
  const byteEnv = loadVoiceSandbox({ audioCtxOpts: { byteOnlyAnalyser: true } });
  await byteEnv.Voice.enable({ mode: 'open' });
  const byteAnalyser = byteEnv.mockAudioContexts[0].createdNodes.analysers[0];
  byteAnalyser.setMockAmplitude(0.5);
  byteEnv.Voice.updateSpatial({ x: 0, y: 64, z: 0 }, 0, 0, null);
  assert.equal(byteEnv.Voice.isLocalSpeaking(), true);
  approxEqual(byteEnv.Voice.getLocalLevel(), 0.5, 0.02);
});

await test('onStateChange fires snapshots on transitions, supports unsubscribe, and isolates listener errors', async () => {
  const env = loadVoiceSandbox();
  const { Voice } = env;
  const snapshots = [];

  Voice.onStateChange(() => {
    throw new Error('Faulty UI listener must not break voice engine');
  });
  const unsub = Voice.onStateChange((st) => snapshots.push(st));

  await Voice.enable({ mode: 'ptt' });
  Voice.setPushToTalkActive(true);
  Voice.setMuted(true);

  const countBeforeUnsub = snapshots.length;
  assert.ok(countBeforeUnsub >= 3, `Expected >=3 state change events, got ${countBeforeUnsub}`);

  const last = snapshots[snapshots.length - 1];
  assert.equal(last.supported, true);
  assert.equal(last.enabled, true);
  assert.equal(last.muted, true);
  assert.equal(last.mode, 'ptt');
  assert.equal(last.pttActive, true);
  assert.equal(last.localSpeaking, false);
  assert.equal(last.localLevel, 0);
  assert.ok(Array.isArray(last.peers));

  unsub();
  Voice.setMuted(false);
  assert.equal(snapshots.length, countBeforeUnsub, 'Unsubscribed listener must not receive further events');
});

// ===========================================================================
// 7. GRACEFUL FALLBACK WHEN MEDIA DEVICES OR AUDIOCONTEXT ARE ABSENT
// ===========================================================================
suite('7. Graceful Fallback Without MediaDevices or AudioContext');

await test('zero crashes when navigator.mediaDevices is absent', async () => {
  const env = loadVoiceSandbox({ withMediaDevices: false, withDocument: false });
  const { Voice } = env;

  assert.equal(Voice.isSupported(), false);
  assert.equal(Voice.getState().supported, false);

  const res = await Voice.enable({ mode: 'open' });
  assert.equal(res.ok, false);
  assert.match(res.error, /getUserMedia/i);
  assert.equal(Voice.getState().status, 'unsupported');
  assert.equal(Voice.getState().enabled, false);

  // Controls and spatial updates remain completely safe
  Voice.setMuted(true);
  Voice.toggleMute();
  Voice.setMode('ptt');
  Voice.setPushToTalkActive(true);
  Voice.setMasterVolume(0.8);
  Voice.setMaxDistance(24);
  Voice.setRefDistance(4);
  Voice.setPeerMuted('p_x', true);
  Voice.setPeerVolume('p_x', 0.5);
  Voice.updateSpatial({ x: 1, y: 64, z: 2 }, 0, 0, { p_x: { x: 5, y: 64, z: 2 } });
  Voice.disable();
});

await test('zero crashes when AudioContext is absent', async () => {
  const env = loadVoiceSandbox({ withAudioContext: false, withDocument: false });
  const { Voice } = env;

  assert.equal(Voice.isSupported(), false);
  const res = await Voice.enable({ mode: 'ptt' });
  assert.equal(res.ok, false);
  assert.match(res.error, /AudioContext/i);
  assert.equal(Voice.getState().status, 'unsupported');

  // Remote peer tracking & distance computation still run without crashing
  assert.equal(Voice.attachRemoteStream('p_noctx', createMockMediaStream('s_noctx')), true);
  Voice.updateSpatial({ x: 0, y: 64, z: 0, dimension: 'overworld' }, 0, 0, {
    p_noctx: { x: 6, y: 64, z: 8, dimension: 'overworld' },
  });
  approxEqual(Voice.getPeerState('p_noctx').distance, 10);
  assert.equal(Voice.getPeerState('p_noctx').inRange, true);
  assert.equal(Voice.detachRemoteStream('p_noctx'), true);
});

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Voice v4 Test Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
