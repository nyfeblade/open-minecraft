#!/usr/bin/env node
/**
 * OpenVoxel v4 — Real Sound Effects Engine Verification Suite
 *
 * Verifies:
 *   1. assets/sfx/manifest.json completeness, valid MP3 headers, non-empty files, total size <= 900 KB
 *   2. src/audio.js build hygiene (no external URLs, no </script>, no <link>)
 *   3. Full preservation of every v3 MC.Audio public method + all new v4 helpers
 *   4. Safe headless execution in Node (no AudioContext, no fetch) without throwing
 *   5. End-to-end sample preload, round-robin non-repeating variations, pitch jitter [0.92..1.08],
 *      StereoPannerNode + distance attenuation via playSpatial, rain_loop ambient bed, and
 *      graceful procedural fallback under file:// / offline conditions.
 *
 * Usage: node tests/test_audio_v4.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SFX_DIR = path.join(ROOT, 'assets', 'sfx');
const MANIFEST_PATH = path.join(SFX_DIR, 'manifest.json');
const AUDIO_SRC_PATH = path.join(ROOT, 'src', 'audio.js');

const REQUIRED_CLIPS = [
  // Footsteps & block break/place by material
  'grass_1', 'grass_2', 'grass_3',
  'stone_1', 'stone_2', 'stone_3',
  'wood_1', 'wood_2', 'wood_3',
  'sand_1', 'sand_2',
  'gravel_1', 'gravel_2',
  'snow_1', 'snow_2',
  'glass_break', 'amethyst_chime', 'sculk_step', 'sculk_sensor', 'sculk_shriek',
  'water_splash', 'swim',
  // Tools & combat
  'swing', 'hit_flesh', 'hit_crit', 'shield_block', 'bow_shoot', 'arrow_hit',
  'hurt', 'explode', 'creeper_fuse', 'firework_launch', 'firework_blast',
  // Items & UI
  'eat', 'drink', 'burp', 'pickup', 'xp_orb', 'level_up', 'ui_click',
  'chest_open', 'chest_close', 'door_open', 'anvil_use', 'brew_bubble',
  'bell_ring', 'elytra_whoosh', 'portal_travel', 'totem_or_advancement',
  // Mobs
  'pig_idle', 'cow_idle', 'sheep_idle', 'chicken_idle', 'wolf_bark',
  'villager_hmm', 'villager_trade', 'zombie_groan', 'skeleton_rattle',
  'enderman_warp', 'wither_spawn', 'warden_heartbeat', 'warden_roar',
  'warden_sonic_boom', 'iron_golem_hit',
  // Weather / ambient
  'thunder', 'rain_loop',
];

const V3_PRESERVED_METHODS = [
  'init', 'unlock', 'resume',
  'setEnabled', 'isEnabled', 'setMuted', 'isMuted',
  'setVolume', 'setMasterVolume', 'getMasterVolume',
  'setSfxVolume', 'getSfxVolume', 'setMusicVolume', 'getMusicVolume',
  'setVolumes', 'setMusicEnabled', 'isMusicEnabled',
  'setUnderwater', 'setCaveReverb', 'setDimension', 'setWeather', 'setAmbientState',
  'updateListener', 'playAt', 'playMobSound',
  'playStep', 'playDig', 'playBreak', 'playPlace',
  'playPickup', 'playPop', 'playHurt', 'playHit', 'playMobHurt', 'playCrit', 'playShieldBlock',
  'playEat', 'playEatCrunch', 'playBurp', 'playSplash', 'playClick', 'playRedstoneClick',
  'playHoeTill', 'playBoatPaddle', 'playChestOpen', 'playEnchant', 'playVillagerTrade', 'playBreedHearts',
  'playFuse', 'playExplosion', 'playCrystalBreak', 'playEndPortalOpen',
  'playDragonRoar', 'playDragonWing', 'playDragonDeath',
  'playBow', 'playBowRelease', 'playBowShoot', 'playXpOrb', 'playLevelUp',
  'playDoor', 'playFizz', 'playPortal', 'playFlint', 'playFlintSteel', 'playSleep',
  'playAnvilUse', 'playBrewFinish', 'playDrink', 'playPiston', 'playMinecartRoll',
  'playWitherSpawn', 'playWitherShoot', 'playWitherDeath', 'playEyeThrow', 'playEnderChestOpen',
  'playElytraWind', 'playFireworkLaunch', 'playFishingCast', 'playFishingSplash', 'playFishingReel',
  'playCampfireCrackle', 'playToastAdvancement',
  'playDisc', 'stopDisc', 'getActiveDisc', 'playNoteBlock', 'startMusic', 'stopMusic',
];

const V4_NEW_METHODS = [
  'preloadSfx', 'setSfxBasePath', 'getSfxStatus', 'getSfxManifest', 'hasLoadedSfx',
  'selectClipVariation', 'computeSpatial',
  'play', 'playEffect', 'playSpatial', 'playMob', 'playAdvancement', 'playTotem',
  'playSwing', 'playArrowHit', 'playSwim', 'playFireworkBlast', 'playBellRing',
  'playAmethystChime', 'playSculkStep', 'playSculkSensor', 'playSculkShriek',
  'playWardenHeartbeat', 'playWardenRoar', 'playWardenSonicBoom', 'playIronGolemHit',
  'playThunder',
];

function isValidMp3Header(buf) {
  if (!buf || buf.length < 4) return false;
  // ID3v2 tag ("ID3")
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  // Raw MPEG audio frame sync (11 set bits: 0xFF followed by >= 0xE0)
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  return false;
}

function createMockAudioContext() {
  const events = {
    bufferSources: [],
    oscillators: [],
    panners: [],
    gains: [],
    decodedCount: 0,
  };

  function makeParam(initial = 0) {
    return {
      value: initial,
      setValueAtTime(v) { this.value = v; },
      linearRampToValueAtTime(v) { this.value = v; },
      exponentialRampToValueAtTime(v) { this.value = v; },
      setTargetAtTime(v) { this.value = v; },
    };
  }

  class MockAudioContext {
    constructor() {
      this.sampleRate = 44100;
      this.currentTime = 0;
      this.state = 'running';
      this.destination = { connect() {} };
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createGain() {
      const g = { gain: makeParam(1), connectedTo: [], connect(d) { this.connectedTo.push(d); }, disconnect() {} };
      events.gains.push(g);
      return g;
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: makeParam(1000),
        Q: makeParam(1),
        connect() {},
        disconnect() {},
      };
    }
    createDynamicsCompressor() {
      return {
        threshold: makeParam(-12),
        knee: makeParam(18),
        ratio: makeParam(4),
        attack: makeParam(0.005),
        release: makeParam(0.15),
        connect() {},
      };
    }
    createConvolver() {
      return { buffer: null, connect() {} };
    }
    createStereoPanner() {
      const p = { pan: makeParam(0), connectedTo: [], connect(d) { this.connectedTo.push(d); }, disconnect() {} };
      events.panners.push(p);
      return p;
    }
    createBuffer(channels, length, sr) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        getChannelData(ch) { return data[ch]; },
      };
    }
    createBufferSource() {
      const s = {
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        playbackRate: makeParam(1),
        started: false,
        stopped: false,
        connectedTo: [],
        connect(d) { this.connectedTo.push(d); },
        start() { this.started = true; },
        stop() { this.stopped = true; },
      };
      events.bufferSources.push(s);
      return s;
    }
    createOscillator() {
      const o = {
        type: 'sine',
        frequency: makeParam(440),
        started: false,
        connect() {},
        start() { this.started = true; },
        stop() {},
      };
      events.oscillators.push(o);
      return o;
    }
    decodeAudioData(ab) {
      events.decodedCount++;
      const bytes = ab ? ab.byteLength : 1024;
      const dur = Math.max(0.25, bytes / 10000);
      return Promise.resolve({
        __decodedMp3: true,
        byteLength: bytes,
        duration: dur,
        sampleRate: 44100,
        numberOfChannels: 1,
        length: Math.floor(dur * 44100),
      });
    }
  }

  return { MockAudioContext, events };
}

function loadAudioInSandbox(extra = {}) {
  const code = fs.readFileSync(AUDIO_SRC_PATH, 'utf8');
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
    Promise,
    Error,
    Uint8Array,
    Float32Array,
    ArrayBuffer,
    isFinite,
    isNaN,
    setTimeout,
    clearTimeout,
    MC: {},
    ...extra,
  };
  if (extra.withWindow) {
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.addEventListener = () => {};
    sandbox.removeEventListener = () => {};
  } else {
    sandbox.globalThis = sandbox;
  }
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx, { filename: 'src/audio.js' });
  return ctx.MC.Audio;
}

const results = [];
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  [PASS] ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err && err.stack ? err.stack : err}`);
  }
}

console.log('\n=== OpenVoxel v4 Real SFX Engine Tests ===');

await test('1. assets/sfx/manifest.json exists, lists all 66 required clips, valid MP3s & under 900 KB', () => {
  assert.ok(fs.existsSync(MANIFEST_PATH), 'manifest.json must exist');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  assert.equal(manifest.version, 4);
  assert.equal(manifest.format, 'mp3');
  assert.ok(manifest.clips && typeof manifest.clips === 'object');

  for (const clip of REQUIRED_CLIPS) {
    assert.ok(manifest.clips[clip], `Missing required clip in manifest: ${clip}`);
  }

  const clipNames = Object.keys(manifest.clips);
  assert.equal(clipNames.length, REQUIRED_CLIPS.length, `Expected ${REQUIRED_CLIPS.length} clips, got ${clipNames.length}`);
  assert.equal(manifest.totalFiles, clipNames.length);

  let computedBytes = 0;
  for (const name of clipNames) {
    const entry = manifest.clips[name];
    const fullPath = path.join(SFX_DIR, entry.file);
    assert.ok(fs.existsSync(fullPath), `Missing audio file on disk: ${entry.file}`);
    const data = fs.readFileSync(fullPath);
    assert.ok(data.length > 500, `Audio file too small / empty: ${entry.file} (${data.length} B)`);
    assert.equal(data.length, entry.bytes, `Byte size mismatch for ${entry.file}`);
    assert.ok(isValidMp3Header(data), `Invalid MP3 header in ${entry.file}: ${data.subarray(0, 4).toString('hex')}`);
    assert.ok(typeof entry.duration === 'number' && entry.duration > 0.03, `Invalid duration for ${entry.file}`);
    computedBytes += data.length;
  }

  assert.equal(computedBytes, manifest.totalBytes, 'manifest.totalBytes must match sum of file sizes');
  assert.ok(computedBytes < 900 * 1024, `Total SFX size ${(computedBytes / 1024).toFixed(1)} KB exceeds 900 KB budget`);

  // Check no orphan mp3s exist
  const diskMp3s = fs.readdirSync(SFX_DIR).filter((f) => f.endsWith('.mp3'));
  assert.equal(diskMp3s.length, clipNames.length, 'Disk MP3 count must match manifest clip count');
});

await test('2. src/audio.js passes build.mjs hygiene rules (no external URLs, </script, <link)', () => {
  const src = fs.readFileSync(AUDIO_SRC_PATH, 'utf8');
  assert.equal(/https?:\/\//i.test(src), false, 'src/audio.js must not contain http(s):// URLs');
  assert.equal(/<\/script/i.test(src), false, 'src/audio.js must not contain </script');
  assert.equal(/<link\b/i.test(src), false, 'src/audio.js must not contain <link');
});

await test('3. Headless Node mode: exports every v3 + v4 method and never throws without Web Audio', () => {
  const Audio = loadAudioInSandbox({ withWindow: false });
  assert.equal(typeof Audio, 'function');
  const inst = new Audio();

  for (const m of [...V3_PRESERVED_METHODS, ...V4_NEW_METHODS]) {
    assert.equal(typeof Audio[m], 'function', `Missing static MC.Audio.${m}`);
    assert.equal(typeof inst[m], 'function', `Missing instance audio.${m}`);
  }

  // Exercise volume/mute/env controls
  Audio.setVolumes({ master: 0.6, sfx: 0.8, music: 0.4 });
  assert.equal(Audio.getMasterVolume(), 0.6);
  assert.equal(Audio.getSfxVolume(), 0.8);
  assert.equal(Audio.getMusicVolume(), 0.4);
  Audio.setMuted(true);
  assert.equal(Audio.isMuted(), true);
  assert.equal(Audio.isEnabled(), false);
  Audio.setMuted(false);
  assert.equal(Audio.isEnabled(), true);
  Audio.setMusicEnabled(false);
  assert.equal(Audio.isMusicEnabled(), false);
  Audio.setMusicEnabled(true);

  // Exercise playback calls in headless Node (must safely no-op without throwing)
  Audio.updateListener(10, 64, 10, 0, 0);
  Audio.playStep('grass');
  Audio.playDig('stone');
  Audio.playBreak('glass');
  Audio.playPlace('wood');
  Audio.playBreak('amethyst');
  Audio.playStep('sculk');
  Audio.playMob('warden', 'roar', { x: 14, y: 64, z: 10 });
  Audio.playMob('pig', 'idle', 12, 64, 10);
  Audio.playMobSound('villager', 'trade', 11, 64, 10);
  Audio.playEffect('explode');
  Audio.playSpatial('bell_ring', 15, 64, 10, 10, 64, 10, 0);
  Audio.playAdvancement(true);
  Audio.playNoteBlock(12, 'bell', 10, 64, 10);
  const disc = Audio.playDisc('pigstep', 10, 64, 10);
  assert.equal(disc.discId, 'pigstep');
  assert.equal(Audio.getActiveDisc().discId, 'pigstep');
  Audio.stopDisc(10, 64, 10);
  assert.equal(Audio.getActiveDisc(), null);
  Audio.setWeather('rain');
  Audio.setWeather('clear');
  Audio.startMusic();
  Audio.stopMusic();
});

await test('4. Round-robin variation selection cycles all variants and never repeats consecutively', () => {
  const Audio = loadAudioInSandbox({ withWindow: false });
  const multiGroups = [
    ['grass', 3],
    ['stone', 3],
    ['wood', 3],
    ['sand', 2],
    ['gravel', 2],
    ['snow', 2],
  ];
  for (const [grp, count] of multiGroups) {
    const seen = new Set();
    let prev = null;
    for (let i = 0; i < 30; i++) {
      const picked = Audio.selectClipVariation(grp);
      assert.ok(picked && picked.startsWith(`${grp}_`), `Unexpected clip ${picked} for group ${grp}`);
      assert.notEqual(picked, prev, `Consecutive repeat "${picked}" in group "${grp}"`);
      seen.add(picked);
      prev = picked;
    }
    assert.equal(seen.size, count, `Expected all ${count} variations of ${grp} to be visited`);
  }
});

await test('5. Mock Web Audio + real MP3 preload, pitch jitter [0.92..1.08], StereoPannerNode spatialization & rain_loop', async () => {
  const { MockAudioContext, events } = createMockAudioContext();

  const mockFetch = async (url) => {
    const rel = String(url).replace(/^assets\/sfx\//, '');
    const filePath = path.join(SFX_DIR, rel);
    if (!fs.existsSync(filePath)) {
      return { ok: false, status: 404 };
    }
    const raw = fs.readFileSync(filePath);
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(raw.toString('utf8')),
      arrayBuffer: async () => raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
    };
  };

  const Audio = loadAudioInSandbox({
    withWindow: true,
    AudioContext: MockAudioContext,
    fetch: mockFetch,
    location: { protocol: 'http:', pathname: '/open-minecraft/' },
  });

  const status = await Audio.preloadSfx();
  assert.equal(status.loaded, REQUIRED_CLIPS.length, `Expected all ${REQUIRED_CLIPS.length} clips loaded, got ${status.loaded}`);
  assert.equal(status.failed, 0);
  assert.equal(status.sampleMode, 'samples');
  assert.equal(events.decodedCount, REQUIRED_CLIPS.length);

  // Trigger real sample effects and verify decoded MP3 AudioBuffer + pitch jitter [0.92..1.08]
  const beforeSrc = events.bufferSources.length;
  for (let i = 0; i < 12; i++) {
    const ok = Audio.playEffect('hit_flesh');
    assert.equal(ok, true);
  }
  const played = events.bufferSources.slice(beforeSrc);
  assert.equal(played.length, 12);
  for (const s of played) {
    assert.equal(s.started, true);
    assert.ok(s.buffer && s.buffer.__decodedMp3, 'Expected decoded MP3 AudioBuffer');
    assert.ok(
      s.playbackRate.value >= 0.92 && s.playbackRate.value <= 1.08,
      `Pitch jitter out of [0.92..1.08]: ${s.playbackRate.value}`
    );
  }

  // Test playSpatial with explicit listener position & yaw
  const rightSp = Audio.computeSpatial(10, 64, 0, 0, 64, 0, 0, 28);
  const leftSp = Audio.computeSpatial(-10, 64, 0, 0, 64, 0, 0, 28);
  const farSp = Audio.computeSpatial(50, 64, 0, 0, 64, 0, 0, 28);
  assert.ok(rightSp.pan > 0.8, `Expected right pan > 0.8, got ${rightSp.pan}`);
  assert.ok(leftSp.pan < -0.8, `Expected left pan < -0.8, got ${leftSp.pan}`);
  assert.equal(farSp.att, 0, 'Beyond maxDist should attenuate to 0');

  const pannersBefore = events.panners.length;
  const okSpatial = Audio.playSpatial('warden_roar', 12, 64, 0, 0, 64, 0, 0);
  assert.equal(okSpatial, true);
  assert.ok(events.panners.length > pannersBefore, 'playSpatial must create a StereoPannerNode');
  assert.ok(events.panners[events.panners.length - 1].pan.value > 0.8, 'StereoPannerNode pan should match listener right');

  // Out-of-range spatial sound should cull gracefully
  const culled = Audio.playSpatial('ui_click', 100, 64, 0, 0, 64, 0, 0);
  assert.equal(culled, false);

  // Test material helpers & mob helper using real decoded buffers
  const beforeHelpers = events.bufferSources.length;
  Audio.playStep('grass');
  Audio.playBreak('glass');
  Audio.playPlace('wood');
  Audio.playBreak('amethyst');
  Audio.playStep('sculk');
  Audio.playMob('cow', 'idle', { x: 2, y: 64, z: 0 });
  Audio.playMob('warden', 'sonic_boom', { x: 5, y: 64, z: 0 });
  Audio.playAdvancement(true);
  const helperSrcs = events.bufferSources.slice(beforeHelpers);
  assert.ok(helperSrcs.length >= 8, `Expected >= 8 decoded sample playbacks, got ${helperSrcs.length}`);
  assert.ok(helperSrcs.every((s) => s.buffer && s.buffer.__decodedMp3), 'All helper playbacks should use decoded MP3 buffers');

  // Test rain_loop ambient bed uses decoded seamless buffer with loopStart/loopEnd trim
  const beforeRain = events.bufferSources.length;
  Audio.setWeather('rain');
  const rainSrc = events.bufferSources[beforeRain];
  assert.ok(rainSrc && rainSrc.buffer && rainSrc.buffer.__decodedMp3, 'Rain bed should use decoded rain_loop MP3');
  assert.equal(rainSrc.loop, true);
  assert.ok(rainSrc.loopStart > 0 && rainSrc.loopEnd < rainSrc.buffer.duration, 'rain_loop should trim MP3 frame edges for seamless looping');
  Audio.setWeather('clear');
});

await test('6. Graceful procedural Web Audio fallback under file:// or offline conditions', async () => {
  const { MockAudioContext, events } = createMockAudioContext();
  const Audio = loadAudioInSandbox({
    withWindow: true,
    AudioContext: MockAudioContext,
    fetch: async () => { throw new Error('offline'); },
    location: { protocol: 'file:', pathname: '/index.html' },
  });

  const st = await Audio.preloadSfx();
  assert.equal(st.sampleMode, 'procedural');
  assert.equal(st.loaded, 0);

  const oscBefore = events.oscillators.length;
  Audio.playStep('stone');
  Audio.playEffect('explode');
  Audio.playMob('zombie', 'idle', { x: 3, y: 64, z: 0 });
  Audio.playAdvancement(false);
  Audio.playNoteBlock(7, 'harp', 0, 64, 0);
  assert.ok(events.oscillators.length > oscBefore, 'Procedural fallback must synthesize oscillators when offline/file://');
});

const failed = results.filter((r) => !r.ok);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length > 0) {
  process.exit(1);
}
