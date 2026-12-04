(function (MC) {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
  function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }
  function midiHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // Normalize block/surface material names into granular foley families
  var MAT_ALIAS = {
    grass: 'grass', dirt: 'grass', clay: 'grass', farmland: 'grass', moss: 'grass', podzol: 'grass',
    stone: 'stone', rock: 'stone', ore: 'stone', brick: 'stone', bedrock: 'stone', obsidian: 'stone', end_stone: 'stone', cobble: 'stone',
    metal: 'metal', iron: 'metal', gold: 'metal', anvil: 'metal', chain: 'metal',
    sand: 'sand', sandstone: 'sand', soul_sand: 'sand',
    wood: 'wood', planks: 'wood', log: 'wood', chest: 'wood', ladder: 'wood', door: 'wood', bookshelf: 'wood', stairs: 'wood',
    snow: 'snow', wool: 'snow', cloth: 'snow', bed: 'snow',
    gravel: 'gravel',
    water: 'water', fluid: 'water', lava: 'water',
    leaves: 'leaves', plant: 'leaves', foliage: 'leaves', cactus: 'leaves', wheat: 'leaves', crop: 'leaves',
    glass: 'glass', ice: 'glass', crystal: 'glass',
    netherrack: 'netherrack', basalt: 'netherrack',
    slime: 'slime'
  };

  function normMat(m) {
    if (!m || typeof m !== 'string') return 'stone';
    return MAT_ALIAS[m.toLowerCase()] || 'stone';
  }

  // Granular foley recipes: [noiseType, filterType, fStart, fEnd, q, nGain, toneType, tStart, tEnd, tGain, grains]
  var MAT_FOLEY = {
    grass:      ['pink',  'bandpass',  640,  340, 1.4, 0.24, 'triangle', 118,  56, 0.14, 2],
    stone:      ['white', 'bandpass', 1520,  860, 2.0, 0.22, 'triangle', 275,  92, 0.20, 2],
    metal:      ['white', 'bandpass', 2400, 1450, 3.2, 0.16, 'triangle', 520, 290, 0.24, 2],
    sand:       ['white', 'highpass', 1950, 1180, 0.9, 0.20, 'sine',     220, 140, 0.04, 3],
    wood:       ['pink',  'bandpass',  790,  440, 1.9, 0.16, 'triangle', 210, 105, 0.28, 2],
    snow:       ['white', 'bandpass', 2250, 1320, 1.3, 0.19, 'sine',     170,  95, 0.05, 3],
    gravel:     ['white', 'bandpass', 1300,  620, 1.7, 0.25, 'triangle', 310, 140, 0.08, 4],
    water:      ['pink',  'bandpass',  440, 1180, 2.0, 0.22, 'sine',     330, 690, 0.11, 2],
    leaves:     ['white', 'bandpass', 2950, 1850, 1.4, 0.18, 'sine',     420, 260, 0.03, 3],
    glass:      ['white', 'highpass', 3000, 2100, 1.1, 0.18, 'triangle', 2250, 1450, 0.14, 3],
    netherrack: ['pink',  'bandpass',  980,  420, 1.6, 0.24, 'sawtooth', 165,  72, 0.14, 3],
    slime:      ['pink',  'bandpass',  540, 1320, 2.8, 0.20, 'sine',     190, 460, 0.18, 2]
  };

  // 24-Mob vocalization table:
  // { style, f0, f1, f2, dur, wave, vibRate, vibDepth, maxDist, stepMat }
  var MOB_VOICES = {
    pig:              { style: 'formant', f0: 215, f1: 540,  f2: 1120, dur: 0.20, wave: 'sawtooth', vibRate: 18, vibDepth: 14, stepMat: 'grass' },
    cow:              { style: 'formant', f0: 112, f1: 310,  f2: 720,  dur: 0.62, wave: 'sawtooth', vibRate: 5,  vibDepth: 6,  stepMat: 'grass' },
    sheep:            { style: 'formant', f0: 265, f1: 680,  f2: 1450, dur: 0.44, wave: 'sawtooth', vibRate: 24, vibDepth: 22, stepMat: 'grass' },
    chicken:          { style: 'cluck',   f0: 540, f1: 1180, f2: 2150, dur: 0.09, wave: 'triangle', vibRate: 30, vibDepth: 25, stepMat: 'grass' },
    wolf:             { style: 'bark',    f0: 290, f1: 620,  f2: 1380, dur: 0.18, wave: 'sawtooth', vibRate: 14, vibDepth: 18, stepMat: 'grass' },
    horse:            { style: 'whinny',  f0: 460, f1: 920,  f2: 1950, dur: 0.52, wave: 'sawtooth', vibRate: 22, vibDepth: 32, stepMat: 'stone' },
    rabbit:           { style: 'chirp',   f0: 980, f1: 1850, f2: 3100, dur: 0.09, wave: 'sine',     vibRate: 28, vibDepth: 40, stepMat: 'snow' },
    squid:            { style: 'squish',  f0: 190, f1: 420,  f2: 880,  dur: 0.22, wave: 'sine',     vibRate: 9,  vibDepth: 12, stepMat: 'water' },
    villager:         { style: 'hmm',     f0: 168, f1: 480,  f2: 1280, dur: 0.34, wave: 'sawtooth', vibRate: 6,  vibDepth: 5,  stepMat: 'wood' },
    iron_golem:       { style: 'metal',   f0: 84,  f1: 240,  f2: 680,  dur: 0.36, wave: 'sawtooth', vibRate: 4,  vibDepth: 4,  stepMat: 'metal' },
    zombie:           { style: 'groan',   f0: 108, f1: 360,  f2: 860,  dur: 0.56, wave: 'sawtooth', vibRate: 7,  vibDepth: 10, stepMat: 'stone' },
    baby_zombie:      { style: 'groan',   f0: 195, f1: 620,  f2: 1480, dur: 0.36, wave: 'sawtooth', vibRate: 11, vibDepth: 15, stepMat: 'stone' },
    chicken_jockey:   { style: 'jockey',  f0: 205, f1: 650,  f2: 1520, dur: 0.34, wave: 'sawtooth', vibRate: 12, vibDepth: 16, stepMat: 'grass' },
    skeleton:         { style: 'bone',    f0: 1250,f1: 2200, f2: 3400, dur: 0.14, wave: 'triangle', vibRate: 0,  vibDepth: 0,  stepMat: 'stone' },
    spider:           { style: 'chitin',  f0: 760, f1: 1680, f2: 2950, dur: 0.16, wave: 'square',   vibRate: 38, vibDepth: 45, stepMat: 'leaves' },
    creeper:          { style: 'hiss',    f0: 2600,f1: 3800, f2: 4800, dur: 0.42, wave: 'sawtooth', vibRate: 30, vibDepth: 20, stepMat: 'grass' },
    enderman:         { style: 'warp',    f0: 145, f1: 520,  f2: 1900, dur: 0.48, wave: 'sawtooth', vibRate: 16, vibDepth: 28, stepMat: 'stone', maxDist: 42 },
    slime:            { style: 'squish',  f0: 220, f1: 640,  f2: 1350, dur: 0.18, wave: 'sine',     vibRate: 12, vibDepth: 20, stepMat: 'slime' },
    witch:            { style: 'cackle',  f0: 320, f1: 860,  f2: 1960, dur: 0.42, wave: 'sawtooth', vibRate: 15, vibDepth: 24, stepMat: 'wood' },
    ghast:            { style: 'wail',    f0: 680, f1: 1380, f2: 2600, dur: 0.95, wave: 'triangle', vibRate: 9,  vibDepth: 36, stepMat: 'snow', maxDist: 64 },
    zombified_piglin: { style: 'groan',   f0: 148, f1: 450,  f2: 1020, dur: 0.40, wave: 'sawtooth', vibRate: 16, vibDepth: 14, stepMat: 'netherrack' },
    blaze:            { style: 'blaze',   f0: 280, f1: 960,  f2: 2450, dur: 0.34, wave: 'sawtooth', vibRate: 26, vibDepth: 24, stepMat: 'metal' },
    magma_cube:       { style: 'squish',  f0: 120, f1: 380,  f2: 920,  dur: 0.24, wave: 'sawtooth', vibRate: 10, vibDepth: 12, stepMat: 'netherrack' },
    ender_dragon:     { style: 'dragon',  f0: 66,  f1: 210,  f2: 590,  dur: 1.25, wave: 'sawtooth', vibRate: 8,  vibDepth: 12, stepMat: 'stone', maxDist: 64 },
    wither_skeleton:  { style: 'bone',    f0: 780, f1: 1450, f2: 2400, dur: 0.18, wave: 'triangle', vibRate: 0,  vibDepth: 0,  stepMat: 'stone' },
    wither:           { style: 'wither',  f0: 58,  f1: 185,  f2: 540,  dur: 0.85, wave: 'sawtooth', vibRate: 14, vibDepth: 14, stepMat: 'stone', maxDist: 64 }
  };

  // Multi-track procedural music definitions (MIDI note arrays)
  var MUSIC_TRACKS = {
    meadow: {
      mode: 'overworld', padChance: 0.65, celestaChance: 0.25, gapMin: 1800, gapMax: 3800, restMin: 5500, restMax: 10500,
      chords: [[48,55,60,64],[45,52,57,60,64],[53,57,60,64],[43,50,55,59,62],[48,55,62,64],[45,52,59,60]],
      melody: [60,62,64,67,69,71,72,74,76]
    },
    twilight: {
      mode: 'overworld', padChance: 0.72, celestaChance: 0.45, gapMin: 2000, gapMax: 4200, restMin: 6000, restMax: 11000,
      chords: [[53,57,60,64],[50,57,60,64],[48,55,59,64],[45,52,57,62]],
      melody: [60,62,64,65,67,69,71,72,76]
    },
    forest: {
      mode: 'overworld', padChance: 0.55, celestaChance: 0.35, gapMin: 1600, gapMax: 3400, restMin: 5000, restMax: 9500,
      chords: [[43,50,55,59],[40,47,52,55,59],[48,55,60,62],[50,54,57,62]],
      melody: [59,62,64,66,67,69,71,74,76]
    },
    glacier: {
      mode: 'overworld', padChance: 0.78, celestaChance: 0.55, gapMin: 2200, gapMax: 4400, restMin: 6500, restMax: 12000,
      chords: [[45,52,57,60],[53,57,60,64],[48,55,60,67],[43,50,57,59]],
      melody: [64,67,69,71,72,74,76,79,81]
    },
    title: {
      mode: 'title', padChance: 0.80, celestaChance: 0.55, gapMin: 1500, gapMax: 2900, restMin: 3600, restMax: 6500,
      chords: [[48,55,60,64,67],[43,50,55,59,62],[45,52,57,60,64],[53,57,60,64,69]],
      melody: [60,64,67,69,71,72,74,76,79]
    },
    nether: {
      mode: 'nether', padChance: 0.85, celestaChance: 0.15, gapMin: 2600, gapMax: 5200, restMin: 5500, restMax: 9500,
      chords: [[38,45,50,53],[39,46,51,55],[36,43,48,51],[38,44,50,53]],
      melody: [50,51,53,55,57,58,62,63]
    },
    end: {
      mode: 'end', padChance: 0.90, celestaChance: 0.60, gapMin: 2400, gapMax: 4800, restMin: 5000, restMax: 9000,
      chords: [[42,48,54,58],[44,50,56,60],[40,46,52,57],[45,51,57,61]],
      melody: [60,62,64,66,68,70,74,78]
    },
    boss: {
      mode: 'boss', padChance: 0.45, celestaChance: 0.20, gapMin: 360, gapMax: 440, restMin: 500, restMax: 750,
      chords: [[38,45,50,53],[38,45,50,56],[36,43,48,51],[34,41,46,50]],
      melody: [50,53,55,56,57,60,62,65,67]
    }
  };
  var OVERWORLD_TRACKS = ['meadow', 'twilight', 'forest', 'glacier'];

  // 6 Jukebox music discs: 16-step looping patterns (null = rest)
  var DISCS = {
    cat: {
      bpm: 112, leadWave: 'triangle', bassWave: 'sine', swing: 0.04,
      lead: [72,null,76,79,null,76,74,null, 72,null,69,72,74,null,76,null],
      bass: [48,null,55,null,53,null,55,null, 45,null,52,null,50,null,55,null],
      arp:  [64,67,null,64,65,69,null,65, 60,64,null,60,62,67,null,67],
      kick: [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      hat:  [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,1,1,0]
    },
    blocks: {
      bpm: 120, leadWave: 'square', bassWave: 'triangle', swing: 0.06,
      lead: [69,null,72,null,74,76,null,72, 77,null,76,74,null,72,69,null],
      bass: [41,null,48,41,45,null,50,null, 46,null,53,46,48,null,52,48],
      arp:  [65,69,72,null,65,69,72,null, 62,65,70,null,64,67,72,null],
      kick: [1,0,0,1, 0,0,1,0, 1,0,0,1, 0,1,0,0],
      hat:  [1,0,1,0, 1,0,1,1, 1,0,1,0, 1,1,1,0]
    },
    chirp: {
      bpm: 106, leadWave: 'sine', bassWave: 'triangle', swing: 0.03,
      lead: [79,null,76,74,71,null,74,null, 76,null,74,71,67,null,71,null],
      bass: [43,null,null,50,47,null,50,null, 48,null,null,55,50,null,54,null],
      arp:  [67,71,null,74,67,71,null,74, 64,67,null,72,66,69,null,74],
      kick: [1,0,0,1, 0,0,1,0, 1,0,0,1, 0,0,1,0],
      hat:  [0,1,0,1, 0,1,0,1, 0,1,0,1, 0,1,1,1]
    },
    mall: {
      bpm: 84, leadWave: 'sine', bassWave: 'sine', swing: 0,
      lead: [75,null,79,null,82,null,79,77, 75,null,72,null,74,null,null,null],
      bass: [39,null,46,null,51,null,46,null, 44,null,51,null,46,null,53,null],
      arp:  [63,67,70,67,63,67,70,67, 60,63,68,63,62,65,70,65],
      kick: [1,0,0,0, 0,0,0,0, 1,0,0,0, 0,0,0,0],
      hat:  [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0]
    },
    pigstep: {
      bpm: 96, leadWave: 'sawtooth', bassWave: 'sawtooth', swing: 0.05,
      lead: [62,null,65,69,null,68,69,null, 74,null,72,69,null,65,64,null],
      bass: [38,38,null,41,38,null,45,null, 36,null,39,null,41,null,40,38],
      arp:  [50,null,57,null,53,null,57,null, 48,null,55,null,53,null,52,null],
      kick: [1,0,0,1, 0,0,1,0, 1,0,1,0, 0,1,0,0],
      hat:  [1,1,0,1, 1,0,1,1, 1,1,0,1, 1,0,1,1]
    },
    mellohi: {
      bpm: 108, leadWave: 'triangle', bassWave: 'sine', swing: 0,
      lead: [69,null,72,76,null,75, 76,null,72,69,null,68, 69,null,71,72],
      bass: [45,null,null,52,null,52, 44,null,null,52,null,52, 45,null,50,null],
      arp:  [null,60,64,null,60,64, null,59,64,null,59,64, null,60,64,69],
      kick: [1,0,0,0,0,0, 1,0,0,0,0,0, 1,0,0,0],
      hat:  [0,0,1,0,1,0, 0,0,1,0,1,0, 0,0,1,0]
    }
  };

  // 10 Note Block instruments
  var NOTE_INSTRUMENTS = {
    harp:      { wave: 'triangle', oct: 0, dur: 0.65, atk: 0.005, lp: 2800, gain: 0.24, harm: 2 },
    piano:     { wave: 'triangle', oct: 0, dur: 0.65, atk: 0.005, lp: 2800, gain: 0.24, harm: 2 },
    bass:      { wave: 'triangle', oct: -1,dur: 0.55, atk: 0.006, lp: 720,  gain: 0.30, harm: 2 },
    snare:     { perc: 'snare',    oct: 0, dur: 0.16, atk: 0.002, lp: 3200, gain: 0.26 },
    hat:       { perc: 'hat',      oct: 0, dur: 0.07, atk: 0.001, lp: 6000, gain: 0.22 },
    basedrum:  { perc: 'kick',     oct: -2,dur: 0.22, atk: 0.002, lp: 420,  gain: 0.34 },
    bell:      { wave: 'sine',     oct: 1, dur: 1.10, atk: 0.003, lp: 5600, gain: 0.20, harm: 2.76 },
    flute:     { wave: 'sine',     oct: 1, dur: 0.58, atk: 0.045, lp: 2400, gain: 0.21, breath: true },
    chime:     { wave: 'sine',     oct: 2, dur: 0.85, atk: 0.002, lp: 7200, gain: 0.17, harm: 3.01 },
    guitar:    { wave: 'sawtooth', oct: 0, dur: 0.52, atk: 0.004, lp: 1950, gain: 0.20, pluck: true },
    xylophone: { wave: 'sine',     oct: 2, dur: 0.34, atk: 0.002, lp: 6400, gain: 0.22, harm: 3.98 }
  };

  function createAudioEngine() {
    var ctx = null;
    var masterGain = null;
    var masterFilter = null;
    var sfxGain = null;
    var musicGain = null;
    var ambientGain = null;
    var compressor = null;
    var reverbNode = null;
    var musicReverbWet = null;
    var sfxReverbSend = null;
    var sfxReverbWet = null;

    var whiteBuf = null;
    var pinkBuf = null;
    var brownBuf = null;

    var unlocked = false;
    var gestureAttached = false;
    var masterVolume = 0.75;
    var sfxVolume = 0.85;
    var musicVolume = 0.55;
    var muted = false;
    var musicEnabled = true;

    // 3D listener state
    var listener = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, rightX: 1, rightZ: 0 };

    // Environmental / ambient state
    var env = {
      underwater: false,
      caveReverb: 0,
      dimension: 'overworld',
      weather: 'clear',
      dragonActive: false
    };

    // Weather / dimension continuous bed
    var ambSrc = null;
    var ambFilter = null;
    var ambBedGain = null;
    var ambMode = 'none';
    var thunderTimer = null;

    // Procedural music state
    var musicRunning = false;
    var musicTimer = null;
    var trackKey = 'meadow';
    var overworldIdx = 0;
    var chordIdx = 0;
    var phraseLeft = 0;
    var lastMelIdx = 3;
    var bossStep = 0;

    // Jukebox disc state
    var activeDisc = null; // { discId, x, y, z, startedAt, step, timer, gainNode, pannerNode }

    // Continuous SFX throttles (ms)
    var lastMinecartRollMs = 0;
    var lastElytraWindMs = 0;

    function getAudioCtor() {
      if (typeof window === 'undefined') return null;
      return window.AudioContext || window.webkitAudioContext || null;
    }

    function unrefTimer(t) {
      if (t && typeof t.unref === 'function') t.unref();
      return t;
    }

    function buildBuffers(audioCtx) {
      var sr = audioCtx.sampleRate || 44100;
      var len = Math.floor(sr * 1.6);

      whiteBuf = audioCtx.createBuffer(1, len, sr);
      var wd = whiteBuf.getChannelData(0);
      for (var i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;

      pinkBuf = audioCtx.createBuffer(1, len, sr);
      var pd = pinkBuf.getChannelData(0);
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (var j = 0; j < len; j++) {
        var w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        pd[j] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11, -1, 1);
        b6 = w * 0.115926;
      }

      brownBuf = audioCtx.createBuffer(1, len, sr);
      var bd = brownBuf.getChannelData(0);
      var last = 0;
      for (var k = 0; k < len; k++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        bd[k] = clamp(last * 3.5, -1, 1);
      }

      // Procedural stereo impulse response shared by music & cave SFX reverb
      var irLen = Math.floor(sr * 2.5);
      var ir = audioCtx.createBuffer(2, irLen, sr);
      for (var ch = 0; ch < 2; ch++) {
        var cd = ir.getChannelData(ch);
        var lp = 0;
        for (var n = 0; n < irLen; n++) {
          var t = n / irLen;
          var decay = Math.pow(1 - t, 2.7);
          var raw = (Math.random() * 2 - 1) * decay;
          lp = lp * 0.62 + raw * 0.38;
          cd[n] = lp * 0.52;
        }
      }

      if (typeof audioCtx.createConvolver === 'function') {
        reverbNode = audioCtx.createConvolver();
        reverbNode.buffer = ir;

        musicReverbWet = audioCtx.createGain();
        musicReverbWet.gain.value = 0.44;
        reverbNode.connect(musicReverbWet);
        musicReverbWet.connect(musicGain);

        sfxReverbSend = audioCtx.createGain();
        sfxReverbSend.gain.value = 0;
        sfxReverbWet = audioCtx.createGain();
        sfxReverbWet.gain.value = 0.48;
        sfxReverbSend.connect(reverbNode);
        reverbNode.connect(sfxReverbWet);
        sfxReverbWet.connect(sfxGain);
      }
    }

    function applyAudioParams() {
      if (!ctx || !masterGain) return;
      var now = ctx.currentTime;
      masterGain.gain.setTargetAtTime(muted ? 0 : masterVolume, now, 0.025);
      if (sfxGain) sfxGain.gain.setTargetAtTime(sfxVolume, now, 0.025);
      var discDuck = activeDisc ? 0.06 : 1.0;
      if (musicGain) musicGain.gain.setTargetAtTime(musicEnabled ? musicVolume * 0.55 * discDuck : 0, now, 0.12);
      if (masterFilter) {
        masterFilter.frequency.setTargetAtTime(env.underwater ? 440 : 21000, now, 0.08);
        masterFilter.Q.setTargetAtTime(env.underwater ? 1.4 : 0.7, now, 0.08);
      }
      if (sfxReverbSend) {
        var cav = clamp(env.caveReverb, 0, 1);
        if (env.dimension === 'nether') cav = Math.max(cav, 0.32);
        if (env.dimension === 'end') cav = Math.max(cav, 0.48);
        if (env.underwater) cav = Math.max(cav, 0.22);
        sfxReverbSend.gain.setTargetAtTime(cav * 0.55, now, 0.15);
      }
      if (ambientGain) {
        ambientGain.gain.setTargetAtTime(sfxVolume * (env.underwater ? 0.45 : 1.0), now, 0.12);
      }
    }

    function ensureContext() {
      if (ctx) {
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          try {
            var p = ctx.resume();
            if (p && typeof p.catch === 'function') p.catch(function () {});
          } catch (_) {}
        }
        return ctx;
      }
      var Ctor = getAudioCtor();
      if (!Ctor) return null;
      try {
        ctx = new Ctor();
        masterGain = ctx.createGain();
        sfxGain = ctx.createGain();
        musicGain = ctx.createGain();
        ambientGain = ctx.createGain();
        masterFilter = ctx.createBiquadFilter();
        masterFilter.type = 'lowpass';
        masterFilter.frequency.value = env.underwater ? 440 : 21000;

        if (typeof ctx.createDynamicsCompressor === 'function') {
          compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -11;
          compressor.knee.value = 18;
          compressor.ratio.value = 5.5;
          compressor.attack.value = 0.005;
          compressor.release.value = 0.16;
          sfxGain.connect(compressor);
          musicGain.connect(compressor);
          ambientGain.connect(compressor);
          compressor.connect(masterFilter);
        } else {
          sfxGain.connect(masterFilter);
          musicGain.connect(masterFilter);
          ambientGain.connect(masterFilter);
        }
        masterFilter.connect(masterGain);
        masterGain.connect(ctx.destination);

        buildBuffers(ctx);
        applyAudioParams();
        unlocked = true;

        syncAmbientBed();
        if (musicRunning && musicEnabled && !musicTimer) scheduleMusic(700);
        if (activeDisc && !activeDisc.gainNode) attachDiscNodes();
        return ctx;
      } catch (_) {
        ctx = null;
        return null;
      }
    }

    function onGesture() {
      if (unlocked && ctx && ctx.state === 'running') {
        detachGestures();
        return;
      }
      var c = ensureContext();
      if (c && c.state === 'running') detachGestures();
    }

    function attachGestures() {
      if (gestureAttached || typeof window === 'undefined' || !window.addEventListener) return;
      gestureAttached = true;
      var evs = ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click'];
      for (var i = 0; i < evs.length; i++) window.addEventListener(evs[i], onGesture, { passive: true });
    }

    function detachGestures() {
      if (!gestureAttached || typeof window === 'undefined' || !window.removeEventListener) return;
      gestureAttached = false;
      var evs = ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click'];
      for (var i = 0; i < evs.length; i++) window.removeEventListener(evs[i], onGesture);
    }
    attachGestures();

    function readySfx() {
      if (muted || masterVolume <= 0.001 || sfxVolume <= 0.001) return null;
      var c = ensureContext();
      if (!c || c.state === 'closed') return null;
      return c;
    }

    // --- 3D Spatial Audio ---
    function updateListener(x, y, z, yaw, pitch) {
      if (typeof x === 'number' && isFinite(x)) listener.x = x;
      if (typeof y === 'number' && isFinite(y)) listener.y = y;
      if (typeof z === 'number' && isFinite(z)) listener.z = z;
      if (typeof yaw === 'number' && isFinite(yaw)) {
        listener.yaw = yaw;
        listener.rightX = Math.cos(yaw);
        listener.rightZ = -Math.sin(yaw);
      }
      if (typeof pitch === 'number' && isFinite(pitch)) listener.pitch = pitch;
      updateDiscSpatial();
    }

    function calcSpatial(wx, wy, wz, maxDist) {
      var dx = wx - listener.x;
      var dy = wy - listener.y;
      var dz = wz - listener.z;
      var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      var md = maxDist || 28;
      if (dist >= md) return { att: 0, pan: 0, dist: dist };
      var norm = clamp(1 - dist / md, 0, 1);
      var att = (norm * norm) / (1 + dist * 0.08);
      var horiz = Math.sqrt(dx * dx + dz * dz);
      var pan = 0;
      if (horiz > 0.05) {
        var dot = (dx * listener.rightX + dz * listener.rightZ) / horiz;
        pan = clamp(dot, -1, 1) * clamp(dist / 2.2, 0, 1);
      }
      return { att: clamp(att, 0, 1), pan: pan, dist: dist };
    }

    function makeSpatialDest(audioCtx, wx, wy, wz, maxDist, gainMul) {
      if (typeof wx !== 'number' || !isFinite(wx)) return sfxGain;
      var sp = calcSpatial(wx, wy || 0, wz || 0, maxDist || 28);
      if (sp.att <= 0.004) return null;
      var g = audioCtx.createGain();
      g.gain.value = sp.att * (gainMul !== undefined ? gainMul : 1);
      if (typeof audioCtx.createStereoPanner === 'function') {
        var p = audioCtx.createStereoPanner();
        p.pan.value = sp.pan;
        g.connect(p);
        p.connect(sfxGain);
        if (sfxReverbSend) p.connect(sfxReverbSend);
      } else {
        g.connect(sfxGain);
        if (sfxReverbSend) g.connect(sfxReverbSend);
      }
      return g;
    }

    function connectSfxOut(node, dest) {
      var target = dest || sfxGain;
      node.connect(target);
      if (target === sfxGain && sfxReverbSend) node.connect(sfxReverbSend);
    }

    // --- Core Synthesis Primitives ---
    function playNoise(audioCtx, o) {
      var buf = o.noise === 'brown' ? brownBuf : o.noise === 'pink' ? pinkBuf : whiteBuf;
      if (!buf) return;
      var now = audioCtx.currentTime + (o.delay || 0);
      var dur = o.duration || 0.1;
      var src = audioCtx.createBufferSource();
      src.buffer = buf;
      var maxOff = Math.max(0, buf.duration - dur - 0.05);
      var off = maxOff > 0 ? Math.random() * maxOff : 0;

      var flt = audioCtx.createBiquadFilter();
      flt.type = o.filterType || 'bandpass';
      flt.frequency.setValueAtTime(Math.max(25, o.freqStart || 1000), now);
      if (o.freqEnd && o.freqEnd !== o.freqStart) {
        flt.frequency.exponentialRampToValueAtTime(Math.max(25, o.freqEnd), now + dur);
      }
      if (o.q !== undefined) flt.Q.setValueAtTime(o.q, now);

      var g = audioCtx.createGain();
      var peak = o.gain !== undefined ? o.gain : 0.22;
      var atk = o.attack !== undefined ? o.attack : 0.005;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(flt);
      flt.connect(g);
      connectSfxOut(g, o.dest);
      src.start(now, off, dur + 0.02);
      src.stop(now + dur + 0.03);
    }

    function playTone(audioCtx, o) {
      var now = audioCtx.currentTime + (o.delay || 0);
      var dur = o.duration || 0.1;
      var osc = audioCtx.createOscillator();
      osc.type = o.type || 'sine';
      osc.frequency.setValueAtTime(Math.max(20, o.freqStart || 220), now);
      if (o.freqEnd && o.freqEnd !== o.freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), now + dur);
      }

      var g = audioCtx.createGain();
      var peak = o.gain !== undefined ? o.gain : 0.2;
      var atk = o.attack !== undefined ? o.attack : 0.005;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      if (o.filterFreq) {
        var f = audioCtx.createBiquadFilter();
        f.type = o.filterType || 'lowpass';
        f.frequency.setValueAtTime(Math.max(30, o.filterFreq), now);
        if (o.filterEnd) f.frequency.exponentialRampToValueAtTime(Math.max(30, o.filterEnd), now + dur);
        if (o.q !== undefined) f.Q.setValueAtTime(o.q, now);
        osc.connect(f);
        f.connect(g);
      } else {
        osc.connect(g);
      }

      if (o.vibRate && o.vibDepth) {
        var lfo = audioCtx.createOscillator();
        var lg = audioCtx.createGain();
        lfo.frequency.value = o.vibRate;
        lg.gain.value = o.vibDepth;
        lfo.connect(lg);
        lg.connect(osc.frequency);
        lfo.start(now);
        lfo.stop(now + dur + 0.03);
      }

      connectSfxOut(g, o.dest);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    // Formant vocalization helper (dual bandpass resonators)
    function playFormant(audioCtx, o) {
      var now = audioCtx.currentTime + (o.delay || 0);
      var dur = o.duration || 0.3;
      var osc = audioCtx.createOscillator();
      osc.type = o.wave || 'sawtooth';
      osc.frequency.setValueAtTime(Math.max(24, o.f0), now);
      if (o.f0End && o.f0End !== o.f0) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(24, o.f0End), now + dur);
      }
      if (o.vibRate && o.vibDepth) {
        var lfo = audioCtx.createOscillator();
        var lg = audioCtx.createGain();
        lfo.frequency.value = o.vibRate;
        lg.gain.value = o.vibDepth;
        lfo.connect(lg);
        lg.connect(osc.frequency);
        lfo.start(now);
        lfo.stop(now + dur + 0.04);
      }

      var b1 = audioCtx.createBiquadFilter();
      b1.type = 'bandpass';
      b1.frequency.setValueAtTime(o.f1 || 500, now);
      b1.frequency.exponentialRampToValueAtTime(Math.max(60, (o.f1 || 500) * (o.fShift || 0.85)), now + dur);
      b1.Q.value = o.q1 || 3.2;

      var b2 = audioCtx.createBiquadFilter();
      b2.type = 'bandpass';
      b2.frequency.setValueAtTime(o.f2 || 1200, now);
      b2.frequency.exponentialRampToValueAtTime(Math.max(120, (o.f2 || 1200) * (o.fShift || 0.9)), now + dur);
      b2.Q.value = o.q2 || 4.0;

      var g = audioCtx.createGain();
      var peak = o.gain !== undefined ? o.gain : 0.24;
      var atk = o.attack !== undefined ? o.attack : 0.025;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + atk);
      g.gain.exponentialRampToValueAtTime(peak * 0.55, now + dur * 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(b1);
      osc.connect(b2);
      b1.connect(g);
      b2.connect(g);
      connectSfxOut(g, o.dest);
      osc.start(now);
      osc.stop(now + dur + 0.04);
    }

    // --- Granular Material Foley ---
    function triggerMaterial(material, mode, dest) {
      var audioCtx = readySfx();
      if (!audioCtx) return;
      var mat = normMat(material);
      var sp = MAT_FOLEY[mat] || MAT_FOLEY.stone;
      var pitch = rand(0.88, 1.14);
      var scale = mode === 'step' ? 0.60 : mode === 'dig' ? 0.84 : mode === 'place' ? 0.96 : 1.18;
      var durMul = mode === 'step' ? 0.78 : mode === 'dig' ? 0.86 : mode === 'place' ? 0.92 : 1.16;
      var grains = mode === 'break' ? sp[10] : mode === 'step' ? 1 : Math.min(2, sp[10]);

      try {
        for (var i = 0; i < grains; i++) {
          var gp = pitch * rand(0.90, 1.12);
          var dl = i * rand(0.014, 0.028);
          playNoise(audioCtx, {
            noise: sp[0], filterType: sp[1],
            freqStart: sp[2] * gp, freqEnd: sp[3] * gp, q: sp[4],
            duration: (0.078 * durMul) / (1 + i * 0.12),
            delay: dl, gain: sp[5] * scale * (i === 0 ? 1 : 0.65), dest: dest
          });
        }
        playTone(audioCtx, {
          type: sp[6],
          freqStart: sp[7] * pitch * (mode === 'place' ? 0.85 : 1),
          freqEnd: sp[8] * pitch,
          duration: 0.068 * durMul, gain: sp[9] * scale, dest: dest
        });
        if (mat === 'glass' && mode === 'break') {
          for (var s = 0; s < 3; s++) {
            playTone(audioCtx, {
              type: 'triangle', freqStart: rand(1900, 3800), freqEnd: rand(950, 1600),
              duration: rand(0.06, 0.12), delay: s * 0.022, gain: 0.14 * scale, dest: dest
            });
          }
        } else if (mat === 'metal' && (mode === 'break' || mode === 'place')) {
          playTone(audioCtx, {
            type: 'sine', freqStart: 1240 * pitch, freqEnd: 1180 * pitch,
            duration: 0.18, gain: 0.12 * scale, dest: dest
          });
        }
      } catch (_) {}
    }

    function playStep(mat, dest) { triggerMaterial(mat, 'step', dest); }
    function playDig(mat, dest) { triggerMaterial(mat, 'dig', dest); }
    function playBreak(mat, dest) { triggerMaterial(mat, 'break', dest); }
    function playPlace(mat, dest) { triggerMaterial(mat, 'place', dest); }

    // --- Core & v3 Gameplay SFX ---
    function playPickup(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var b = rand(510, 670);
        playTone(c, { type: 'sine', freqStart: b, freqEnd: b * 2.1, duration: 0.075, attack: 0.003, gain: 0.21, dest: dest });
        playTone(c, { type: 'triangle', freqStart: b * 1.5, freqEnd: b * 2.6, duration: 0.055, delay: 0.015, attack: 0.003, gain: 0.09, dest: dest });
      } catch (_) {}
    }

    function playHurt(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.9, 1.1);
        playTone(c, { type: 'sawtooth', freqStart: 158 * p, freqEnd: 52 * p, duration: 0.14, filterFreq: 520, gain: 0.28, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 720 * p, freqEnd: 280 * p, q: 1.2, duration: 0.11, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playHit(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.12);
        playTone(c, { type: 'triangle', freqStart: 198 * p, freqEnd: 68 * p, duration: 0.095, gain: 0.30, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1380 * p, freqEnd: 540 * p, q: 1.3, duration: 0.065, gain: 0.22, dest: dest });
      } catch (_) {}
    }

    function playMobHurt(mobType, dest) {
      if (typeof mobType === 'string' && MOB_VOICES[mobType]) {
        playMobSound(mobType, 'hurt');
        return;
      }
      playHit(dest);
    }

    function playCrit(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.95, 1.08);
        playTone(c, { type: 'triangle', freqStart: 280 * p, freqEnd: 74 * p, duration: 0.12, attack: 0.002, gain: 0.34, dest: dest });
        playTone(c, { type: 'sawtooth', freqStart: 1180 * p, freqEnd: 460 * p, duration: 0.09, attack: 0.002, filterFreq: 2600, gain: 0.18, dest: dest });
        playTone(c, { type: 'sine', freqStart: 1760 * p, freqEnd: 2340 * p, duration: 0.08, delay: 0.01, attack: 0.002, gain: 0.13, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2400 * p, freqEnd: 850 * p, q: 1.5, duration: 0.08, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playShieldBlock(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.94, 1.08);
        playTone(c, { type: 'triangle', freqStart: 165 * p, freqEnd: 78 * p, duration: 0.15, attack: 0.002, gain: 0.36, dest: dest });
        playTone(c, { type: 'sine', freqStart: 880 * p, freqEnd: 790 * p, duration: 0.24, attack: 0.002, gain: 0.16, dest: dest });
        playTone(c, { type: 'sine', freqStart: 1420 * p, freqEnd: 1310 * p, duration: 0.18, attack: 0.002, gain: 0.10, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 920 * p, freqEnd: 380 * p, q: 1.8, duration: 0.09, gain: 0.22, dest: dest });
      } catch (_) {}
    }

    function playEatCrunch(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.86, 1.18);
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1180 * p, freqEnd: 1920 * p, q: 1.9, duration: 0.06, gain: 0.20, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 175 * p, freqEnd: 92 * p, duration: 0.048, gain: 0.12, dest: dest });
      } catch (_) {}
    }

    function playEat(dest) {
      var c = readySfx(); if (!c) return;
      try {
        for (var i = 0; i < 3; i++) {
          var p = rand(0.88, 1.15), d = i * 0.075;
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1120 * p, freqEnd: 1800 * p, q: 1.8, duration: 0.055, delay: d, gain: 0.18, dest: dest });
          playTone(c, { type: 'triangle', freqStart: 162 * p, freqEnd: 94 * p, duration: 0.045, delay: d, gain: 0.10, dest: dest });
        }
      } catch (_) {}
    }

    function playBurp(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.08);
        playFormant(c, { f0: 94 * p, f0End: 68 * p, f1: 360 * p, f2: 780 * p, fShift: 0.72, duration: 0.34, wave: 'sawtooth', vibRate: 26, vibDepth: 12, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playSplash(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.9, 1.1);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 320 * p, freqEnd: 1380 * p, q: 1.1, duration: 0.18, gain: 0.30, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1620 * p, freqEnd: 520 * p, q: 1.5, duration: 0.24, delay: 0.05, gain: 0.22, dest: dest });
        for (var b = 0; b < 3; b++) {
          var bf = rand(360, 740);
          playTone(c, { type: 'sine', freqStart: bf, freqEnd: bf * 1.9, duration: 0.065, delay: 0.03 + b * 0.045, gain: 0.09, dest: dest });
        }
      } catch (_) {}
    }

    function playClick(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playTone(c, { type: 'square', freqStart: 920, freqEnd: 540, duration: 0.025, attack: 0.002, filterFreq: 2400, gain: 0.14, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 2200, duration: 0.018, attack: 0.001, gain: 0.10, dest: dest });
      } catch (_) {}
    }

    function playRedstoneClick(high, dest) {
      var c = readySfx(); if (!c) return;
      try {
        var m = high ? 1.24 : 0.88;
        playTone(c, { type: 'square', freqStart: 1120 * m, freqEnd: 620 * m, duration: 0.022, attack: 0.001, filterFreq: 2800, gain: 0.15, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2600 * m, freqEnd: 1400 * m, q: 2.0, duration: 0.02, attack: 0.001, gain: 0.12, dest: dest });
      } catch (_) {}
    }

    function playHoeTill(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.9, 1.12);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 780 * p, freqEnd: 340 * p, q: 1.5, duration: 0.12, gain: 0.25, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 165 * p, freqEnd: 74 * p, duration: 0.09, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playBoatPaddle(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.88, 1.12);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 360 * p, freqEnd: 920 * p, q: 1.6, duration: 0.19, attack: 0.025, gain: 0.20, dest: dest });
        playTone(c, { type: 'sine', freqStart: 220 * p, freqEnd: 145 * p, duration: 0.12, attack: 0.015, gain: 0.08, dest: dest });
      } catch (_) {}
    }

    function playChestOpen(isOpen, dest) {
      var c = readySfx(); if (!c) return;
      try {
        var open = isOpen !== false;
        playTone(c, { type: 'sawtooth', freqStart: open ? 155 : 290, freqEnd: open ? 320 : 120, duration: 0.22, attack: 0.015, filterFreq: 760, gain: 0.16, dest: dest });
        playTone(c, { type: 'triangle', freqStart: open ? 240 : 185, freqEnd: open ? 140 : 88, duration: 0.08, delay: open ? 0.01 : 0.15, gain: 0.22, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 580, freqEnd: 340, q: 2.2, duration: 0.16, gain: 0.12, dest: dest });
      } catch (_) {}
    }

    function playEnchant(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var notes = [659.25, 783.99, 987.77, 1318.5, 1567.98];
        for (var i = 0; i < notes.length; i++) {
          playTone(c, { type: 'sine', freqStart: notes[i], freqEnd: notes[i] * 1.015, duration: 0.45, delay: i * 0.055, attack: 0.008, gain: 0.15, dest: dest });
          playTone(c, { type: 'triangle', freqStart: notes[i] * 2, freqEnd: notes[i] * 2, duration: 0.30, delay: i * 0.055 + 0.01, attack: 0.006, gain: 0.06, dest: dest });
        }
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 3200, freqEnd: 5600, q: 2.5, duration: 0.45, attack: 0.06, gain: 0.08, dest: dest });
      } catch (_) {}
    }

    function playVillagerTrade(accepted, dest) {
      var c = readySfx(); if (!c) return;
      try {
        var ok = accepted !== false;
        playFormant(c, {
          f0: ok ? 162 : 178, f0End: ok ? 218 : 124, f1: 490, f2: 1320,
          duration: ok ? 0.26 : 0.32, wave: 'sawtooth', gain: 0.22, dest: dest
        });
        if (ok) {
          playTone(c, { type: 'sine', freqStart: 1046.5, freqEnd: 1318.5, duration: 0.16, delay: 0.08, attack: 0.004, gain: 0.14, dest: dest });
        }
      } catch (_) {}
    }

    function playBreedHearts(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playTone(c, { type: 'sine', freqStart: 587.33, freqEnd: 783.99, duration: 0.16, attack: 0.005, gain: 0.16, dest: dest });
        playTone(c, { type: 'sine', freqStart: 880, freqEnd: 1174.66, duration: 0.22, delay: 0.09, attack: 0.005, gain: 0.16, dest: dest });
      } catch (_) {}
    }

    function playFuse(dest) {
      var c = readySfx(); if (!c || !whiteBuf) return;
      try {
        var now = c.currentTime, dur = 0.75;
        var src = c.createBufferSource(); src.buffer = whiteBuf;
        var bp = c.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.setValueAtTime(2400, now);
        bp.frequency.exponentialRampToValueAtTime(4600, now + dur); bp.Q.value = 1.4;
        var g = c.createGain();
        g.gain.setValueAtTime(0.001, now); g.gain.linearRampToValueAtTime(0.28, now + 0.06);
        g.gain.setValueAtTime(0.25, now + dur * 0.65); g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        var lfo = c.createOscillator(), lg = c.createGain();
        lfo.frequency.value = 34; lg.gain.value = 0.07; lfo.connect(lg); lg.connect(g.gain);
        src.connect(bp); bp.connect(g); connectSfxOut(g, dest);
        src.start(now, 0, dur + 0.05); src.stop(now + dur + 0.06);
        lfo.start(now); lfo.stop(now + dur + 0.06);
      } catch (_) {}
    }

    function playExplosion(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playTone(c, { type: 'sine', freqStart: 118, freqEnd: 24, duration: 0.85, attack: 0.004, gain: 0.56, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 78, freqEnd: 20, duration: 0.65, attack: 0.006, gain: 0.34, dest: dest });
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 950, freqEnd: 95, q: 0.9, duration: 1.25, attack: 0.008, gain: 0.56, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1400, freqEnd: 260, q: 0.7, duration: 0.24, attack: 0.003, gain: 0.36, dest: dest });
      } catch (_) {}
    }

    function playCrystalBreak(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playExplosion(dest);
        for (var i = 0; i < 5; i++) {
          playTone(c, { type: 'triangle', freqStart: rand(1800, 4200), freqEnd: rand(750, 1500), duration: rand(0.14, 0.28), delay: i * 0.025, gain: 0.16, dest: dest });
        }
      } catch (_) {}
    }

    function playEndPortalOpen(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var chord = [110, 164.81, 220, 277.18, 329.63, 440];
        for (var i = 0; i < chord.length; i++) {
          playTone(c, { type: i < 2 ? 'sawtooth' : 'triangle', freqStart: chord[i] * 0.96, freqEnd: chord[i], duration: 1.8, delay: i * 0.07, attack: 0.18, filterFreq: 1600, gain: 0.14, dest: dest });
        }
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 240, freqEnd: 1850, q: 2.2, duration: 1.6, attack: 0.3, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playDragonRoar(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.08);
        playFormant(c, { f0: 72 * p, f0End: 46 * p, f1: 230 * p, f2: 640 * p, fShift: 0.72, duration: 1.35, wave: 'sawtooth', vibRate: 11, vibDepth: 10, attack: 0.08, gain: 0.44, dest: dest });
        playFormant(c, { f0: 142 * p, f0End: 88 * p, f1: 480 * p, f2: 1280 * p, fShift: 0.76, duration: 1.15, delay: 0.04, wave: 'sawtooth', vibRate: 16, vibDepth: 16, attack: 0.06, gain: 0.24, dest: dest });
        playNoise(c, { noise: 'brown', filterType: 'bandpass', freqStart: 540 * p, freqEnd: 160 * p, q: 1.1, duration: 1.25, attack: 0.08, gain: 0.32, dest: dest });
      } catch (_) {}
    }

    function playDragonWing(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.9, 1.12);
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 420 * p, freqEnd: 110 * p, q: 1.2, duration: 0.42, attack: 0.04, gain: 0.34, dest: dest });
        playTone(c, { type: 'sine', freqStart: 88 * p, freqEnd: 38 * p, duration: 0.32, attack: 0.02, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playDragonDeath(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playDragonRoar(dest);
        playTone(c, { type: 'sawtooth', freqStart: 95, freqEnd: 28, duration: 2.4, attack: 0.1, filterFreq: 750, gain: 0.34, dest: dest });
        var chime = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
        for (var i = 0; i < chime.length; i++) {
          playTone(c, { type: 'sine', freqStart: chime[i], freqEnd: chime[i] * 1.02, duration: 1.4, delay: 0.45 + i * 0.14, attack: 0.05, gain: 0.14, dest: dest });
        }
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1800, freqEnd: 260, q: 0.9, duration: 2.1, delay: 0.35, attack: 0.15, gain: 0.28, dest: dest });
      } catch (_) {}
    }

    function playBow(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.93, 1.08);
        playTone(c, { type: 'triangle', freqStart: 255 * p, freqEnd: 125 * p, duration: 0.13, attack: 0.003, gain: 0.24, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2100 * p, freqEnd: 780 * p, q: 1.6, duration: 0.12, attack: 0.005, gain: 0.16, dest: dest });
      } catch (_) {}
    }

    function playBowRelease(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.10);
        playTone(c, { type: 'triangle', freqStart: 320 * p, freqEnd: 128 * p, duration: 0.14, attack: 0.002, gain: 0.28, dest: dest });
        playTone(c, { type: 'sine', freqStart: 540 * p, freqEnd: 210 * p, duration: 0.075, attack: 0.002, gain: 0.12, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2450 * p, freqEnd: 820 * p, q: 1.5, duration: 0.14, delay: 0.01, attack: 0.004, gain: 0.19, dest: dest });
      } catch (_) {}
    }

    function playXpOrb(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var base = 1320 * rand(0.84, 1.24);
        playTone(c, { type: 'sine', freqStart: base, freqEnd: base * 1.18, duration: 0.14, attack: 0.003, gain: 0.20, dest: dest });
        playTone(c, { type: 'triangle', freqStart: base * 1.5, freqEnd: base * 1.72, duration: 0.11, delay: 0.012, attack: 0.003, gain: 0.09, dest: dest });
      } catch (_) {}
    }

    function playLevelUp(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var notes = [523.25, 659.25, 783.99, 1046.50];
        for (var i = 0; i < notes.length; i++) {
          var d = i * 0.075, dur = i === 3 ? 0.42 : 0.22;
          playTone(c, { type: 'triangle', freqStart: notes[i], freqEnd: notes[i] * 1.01, duration: dur, delay: d, attack: 0.008, filterFreq: 3200, gain: 0.20, dest: dest });
          playTone(c, { type: 'sine', freqStart: notes[i] * 2, freqEnd: notes[i] * 2, duration: dur * 0.8, delay: d + 0.01, attack: 0.006, gain: 0.07, dest: dest });
        }
      } catch (_) {}
    }

    function playDoor(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.08);
        playTone(c, { type: 'square', freqStart: 480 * p, freqEnd: 240 * p, duration: 0.03, attack: 0.002, filterFreq: 1400, gain: 0.14, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 195 * p, freqEnd: 112 * p, duration: 0.14, delay: 0.018, attack: 0.008, filterFreq: 720, gain: 0.25, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 620 * p, freqEnd: 340 * p, q: 2.2, duration: 0.11, delay: 0.015, gain: 0.16, dest: dest });
      } catch (_) {}
    }

    function playFizz(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.90, 1.12);
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 3600 * p, freqEnd: 1350 * p, q: 1.1, duration: 0.34, attack: 0.008, gain: 0.26, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 2800 * p, freqEnd: 1800 * p, q: 0.7, duration: 0.24, delay: 0.04, attack: 0.01, gain: 0.14, dest: dest });
      } catch (_) {}
    }

    function playPortal(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var now = c.currentTime, dur = 1.15;
        var lp = c.createBiquadFilter(); lp.type = 'lowpass';
        lp.frequency.setValueAtTime(220, now); lp.frequency.exponentialRampToValueAtTime(1650, now + dur * 0.45);
        lp.frequency.exponentialRampToValueAtTime(260, now + dur); lp.Q.value = 4.2;
        var e = c.createGain(); e.gain.setValueAtTime(0.0001, now); e.gain.linearRampToValueAtTime(0.24, now + 0.25); e.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        var freqs = [110, 165.4, 221.2];
        for (var i = 0; i < freqs.length; i++) {
          var o = c.createOscillator(); o.type = i === 0 ? 'sawtooth' : 'triangle';
          o.frequency.setValueAtTime(freqs[i], now);
          o.frequency.exponentialRampToValueAtTime(freqs[i] * (i === 1 ? 1.12 : 0.94), now + dur);
          o.connect(lp); o.start(now); o.stop(now + dur + 0.04);
        }
        lp.connect(e); connectSfxOut(e, dest);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 320, freqEnd: 1200, q: 1.8, duration: 0.95, attack: 0.22, gain: 0.14, dest: dest });
      } catch (_) {}
    }

    function playFlint(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.12);
        playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 3200 * p, freqEnd: 2200 * p, q: 1.0, duration: 0.065, attack: 0.002, gain: 0.26, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 2950 * p, freqEnd: 1700 * p, duration: 0.045, attack: 0.001, gain: 0.18, dest: dest });
        playTone(c, { type: 'sine', freqStart: 4200 * p, freqEnd: 2400 * p, duration: 0.055, delay: 0.015, attack: 0.002, gain: 0.12, dest: dest });
      } catch (_) {}
    }

    function playSleep(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var notes = [392.00, 329.63, 261.63];
        for (var i = 0; i < notes.length; i++) {
          var d = i * 0.16;
          playTone(c, { type: 'sine', freqStart: notes[i], freqEnd: notes[i] * 0.995, duration: 0.85, delay: d, attack: 0.08, filterFreq: 1100, gain: 0.16, dest: dest });
          playTone(c, { type: 'triangle', freqStart: notes[i] * 0.5, freqEnd: notes[i] * 0.5, duration: 0.9, delay: d, attack: 0.1, filterFreq: 600, gain: 0.08, dest: dest });
        }
      } catch (_) {}
    }

    // --- Wave 2 Procedural SFX (17 methods) ---
    function resolveDestOrSpatial(audioCtx, wxOrDest, wy, wz, maxDist) {
      if (typeof wxOrDest === 'number' && isFinite(wxOrDest)) {
        return makeSpatialDest(audioCtx, wxOrDest, wy || 0, wz || 0, maxDist || 28, 1.0);
      }
      return wxOrDest || sfxGain;
    }

    function playAnvilUse(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.95, 1.06);
        playTone(c, { type: 'triangle', freqStart: 150 * p, freqEnd: 78 * p, duration: 0.16, attack: 0.002, gain: 0.34, dest: dest });
        playTone(c, { type: 'sine', freqStart: 620 * p, freqEnd: 595 * p, duration: 0.55, attack: 0.002, gain: 0.24, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 1180 * p, freqEnd: 1135 * p, duration: 0.42, attack: 0.002, gain: 0.18, dest: dest });
        playTone(c, { type: 'sine', freqStart: 1860 * p, freqEnd: 1810 * p, duration: 0.30, delay: 0.006, attack: 0.002, gain: 0.12, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 3200 * p, freqEnd: 1400 * p, q: 2.8, duration: 0.075, attack: 0.001, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playBrewFinish(dest) {
      var c = readySfx(); if (!c) return;
      try {
        for (var i = 0; i < 5; i++) {
          var bf = 340 + i * 95 + rand(-25, 25);
          playTone(c, { type: 'sine', freqStart: bf, freqEnd: bf * 1.65, duration: 0.085, delay: i * 0.055, attack: 0.004, gain: 0.14, dest: dest });
        }
        playTone(c, { type: 'sine', freqStart: 1567.98, freqEnd: 1567.98 * 1.01, duration: 0.36, delay: 0.24, attack: 0.01, gain: 0.12, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 2093.0, freqEnd: 2093.0, duration: 0.30, delay: 0.29, attack: 0.01, gain: 0.08, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1800, freqEnd: 3400, q: 2.0, duration: 0.26, delay: 0.08, attack: 0.03, gain: 0.10, dest: dest });
      } catch (_) {}
    }

    function playDrink(dest) {
      var c = readySfx(); if (!c) return;
      try {
        for (var i = 0; i < 3; i++) {
          var p = rand(0.90, 1.12), d = i * 0.095;
          playTone(c, { type: 'sine', freqStart: 185 * p, freqEnd: 375 * p, duration: 0.055, delay: d, attack: 0.006, gain: 0.19, dest: dest });
          playTone(c, { type: 'sine', freqStart: 360 * p, freqEnd: 205 * p, duration: 0.045, delay: d + 0.042, attack: 0.004, gain: 0.14, dest: dest });
          playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 620 * p, freqEnd: 1120 * p, q: 2.4, duration: 0.06, delay: d, gain: 0.13, dest: dest });
        }
      } catch (_) {}
    }

    function playPiston(extend, wxOrDest, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wxOrDest, wy, wz, 28);
      if (dest === null) return;
      try {
        var ext = extend !== false;
        var p = rand(0.94, 1.07);
        playNoise(c, {
          noise: 'brown', filterType: 'bandpass',
          freqStart: (ext ? 320 : 860) * p, freqEnd: (ext ? 960 : 250) * p, q: 1.7,
          duration: 0.19, attack: 0.008, gain: 0.30, dest: dest
        });
        playTone(c, {
          type: 'triangle',
          freqStart: (ext ? 185 : 145) * p, freqEnd: (ext ? 92 : 62) * p,
          duration: 0.13, attack: 0.004, gain: 0.28, dest: dest
        });
        playTone(c, {
          type: 'square',
          freqStart: (ext ? 760 : 620) * p, freqEnd: (ext ? 420 : 320) * p,
          duration: 0.035, delay: ext ? 0.14 : 0.01, attack: 0.002, filterFreq: 1600, gain: 0.14, dest: dest
        });
      } catch (_) {}
    }

    function playMinecartRoll(speed, wx, wy, wz) {
      var spd = typeof speed === 'number' && isFinite(speed) ? Math.abs(speed) : 0;
      if (spd < 0.2) return;
      var nowMs = Date.now();
      if (nowMs - lastMinecartRollMs < 115) return;
      lastMinecartRollMs = nowMs;
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wx, wy, wz, 28);
      if (dest === null) return;
      try {
        var k = clamp(spd / 12, 0.15, 1.0);
        var p = 0.85 + k * 0.45 + rand(-0.04, 0.04);
        playNoise(c, {
          noise: 'brown', filterType: 'bandpass',
          freqStart: 240 * p, freqEnd: 460 * p, q: 1.5,
          duration: 0.15, attack: 0.015, gain: 0.16 * k, dest: dest
        });
        playTone(c, {
          type: 'triangle', freqStart: 920 * p, freqEnd: 560 * p,
          duration: 0.045, attack: 0.002, gain: 0.08 * k, dest: dest
        });
        playNoise(c, {
          noise: 'white', filterType: 'highpass',
          freqStart: 2400 * p, duration: 0.032, delay: 0.055, attack: 0.002, gain: 0.06 * k, dest: dest
        });
      } catch (_) {}
    }

    function playWitherSpawn(dest) {
      var c = readySfx(); if (!c) return;
      try {
        // Subterranean shockwave + dissonant dark brass awakening chord
        playTone(c, { type: 'sine', freqStart: 82, freqEnd: 24, duration: 2.2, attack: 0.03, gain: 0.48, dest: dest });
        var chord = [73.42, 110.0, 146.83, 155.56, 220.0];
        for (var i = 0; i < chord.length; i++) {
          playTone(c, {
            type: 'sawtooth', freqStart: chord[i] * 0.94, freqEnd: chord[i],
            duration: 1.9, delay: i * 0.045, attack: 0.14,
            filterFreq: 240, filterEnd: 1450, q: 1.8,
            vibRate: 7 + i, vibDepth: 3.5, gain: 0.14, dest: dest
          });
        }
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 640, freqEnd: 85, q: 1.0, duration: 2.0, attack: 0.06, gain: 0.44, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 420, freqEnd: 2150, q: 2.4, duration: 1.35, delay: 0.15, attack: 0.18, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playWitherShoot(wx, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wx, wy, wz, 48);
      if (dest === null) return;
      try {
        var p = rand(0.90, 1.12);
        playTone(c, { type: 'sawtooth', freqStart: 520 * p, freqEnd: 135 * p, duration: 0.24, attack: 0.006, filterFreq: 1650, vibRate: 28, vibDepth: 26, gain: 0.24, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 168 * p, freqEnd: 54 * p, duration: 0.15, attack: 0.003, gain: 0.28, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1850 * p, freqEnd: 420 * p, q: 1.5, duration: 0.26, attack: 0.005, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playWitherDeath(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playExplosion(dest);
        playFormant(c, { f0: 92, f0End: 38, f1: 280, f2: 860, fShift: 0.62, duration: 1.45, wave: 'sawtooth', vibRate: 14, vibDepth: 16, attack: 0.05, gain: 0.36, dest: dest });
        playFormant(c, { f0: 148, f0End: 56, f1: 420, f2: 1240, fShift: 0.65, duration: 1.2, delay: 0.08, wave: 'sawtooth', vibRate: 18, vibDepth: 20, attack: 0.04, gain: 0.22, dest: dest });
        var starChime = [587.33, 880.0, 1174.66, 1760.0];
        for (var i = 0; i < starChime.length; i++) {
          playTone(c, { type: 'sine', freqStart: starChime[i], freqEnd: starChime[i] * 1.015, duration: 1.15, delay: 0.45 + i * 0.12, attack: 0.03, gain: 0.14, dest: dest });
        }
      } catch (_) {}
    }

    function playEyeThrow(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.94, 1.08);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 480 * p, freqEnd: 2250 * p, q: 1.8, duration: 0.24, attack: 0.012, gain: 0.18, dest: dest });
        playTone(c, { type: 'sine', freqStart: 660 * p, freqEnd: 1320 * p, duration: 0.22, attack: 0.008, gain: 0.20, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 990 * p, freqEnd: 1980 * p, duration: 0.26, delay: 0.03, attack: 0.01, gain: 0.12, dest: dest });
      } catch (_) {}
    }

    function playEnderChestOpen(isOpen, wxOrDest, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wxOrDest, wy, wz, 28);
      if (dest === null) return;
      try {
        var open = isOpen !== false;
        playNoise(c, {
          noise: 'pink', filterType: 'bandpass',
          freqStart: open ? 420 : 680, freqEnd: open ? 780 : 280, q: 2.0,
          duration: 0.22, attack: 0.015, gain: 0.16, dest: dest
        });
        playTone(c, { type: 'triangle', freqStart: open ? 160 : 210, freqEnd: open ? 95 : 70, duration: 0.14, delay: open ? 0.01 : 0.12, gain: 0.20, dest: dest });
        playTone(c, { type: 'sine', freqStart: open ? 220 : 480, freqEnd: open ? 330 : 240, duration: 0.36, attack: 0.02, gain: 0.16, dest: dest });
        playTone(c, { type: 'sine', freqStart: open ? 440 : 720, freqEnd: open ? 660 : 360, duration: 0.42, delay: 0.04, attack: 0.02, gain: 0.11, dest: dest });
      } catch (_) {}
    }

    function playElytraWind(speed) {
      var nowMs = Date.now();
      if (nowMs - lastElytraWindMs < 150) return;
      lastElytraWindMs = nowMs;
      var c = readySfx(); if (!c) return;
      try {
        var spd = clamp((typeof speed === 'number' && isFinite(speed) ? Math.abs(speed) : 10) / 24, 0.15, 1.0);
        playNoise(c, {
          noise: 'pink', filterType: 'bandpass',
          freqStart: 260 + spd * 460, freqEnd: 180 + spd * 320, q: 1.5,
          duration: 0.28, attack: 0.06, gain: 0.06 + spd * 0.14
        });
        playNoise(c, {
          noise: 'white', filterType: 'bandpass',
          freqStart: 1350 + spd * 950, freqEnd: 1100 + spd * 650, q: 2.4,
          duration: 0.22, attack: 0.05, gain: 0.02 + spd * 0.04
        });
      } catch (_) {}
    }

    function playFireworkLaunch(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.10);
        playTone(c, { type: 'sine', freqStart: 520 * p, freqEnd: 2180 * p, duration: 0.36, attack: 0.015, gain: 0.19, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 2600 * p, freqEnd: 4600 * p, q: 0.9, duration: 0.42, attack: 0.01, gain: 0.24, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 220 * p, freqEnd: 68 * p, duration: 0.12, delay: 0.33, attack: 0.003, gain: 0.22, dest: dest });
        for (var i = 0; i < 3; i++) {
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: rand(2400, 4800), freqEnd: 1400, q: 2.2, duration: 0.05, delay: 0.34 + i * 0.035, attack: 0.002, gain: 0.14, dest: dest });
        }
      } catch (_) {}
    }

    function playFishingCast(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.10);
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 920 * p, freqEnd: 2750 * p, q: 1.7, duration: 0.14, attack: 0.008, gain: 0.18, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 390 * p, freqEnd: 165 * p, duration: 0.095, attack: 0.003, gain: 0.17, dest: dest });
        playTone(c, { type: 'square', freqStart: 1280 * p, freqEnd: 920 * p, duration: 0.018, delay: 0.075, attack: 0.001, filterFreq: 2400, gain: 0.07, dest: dest });
        playTone(c, { type: 'square', freqStart: 1420 * p, freqEnd: 980 * p, duration: 0.018, delay: 0.11, attack: 0.001, filterFreq: 2400, gain: 0.06, dest: dest });
      } catch (_) {}
    }

    function playFishingSplash(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.12);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 380 * p, freqEnd: 1750 * p, q: 1.2, duration: 0.22, attack: 0.006, gain: 0.30, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2100 * p, freqEnd: 680 * p, q: 1.6, duration: 0.20, delay: 0.04, gain: 0.20, dest: dest });
        for (var i = 0; i < 4; i++) {
          var bf = rand(420, 780) * p;
          playTone(c, { type: 'sine', freqStart: bf, freqEnd: bf * 2.05, duration: 0.07, delay: 0.02 + i * 0.042, attack: 0.003, gain: 0.12, dest: dest });
        }
      } catch (_) {}
    }

    function playFishingReel(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.94, 1.08);
        for (var i = 0; i < 5; i++) {
          var rf = (880 + i * 145) * p;
          playTone(c, { type: 'triangle', freqStart: rf, freqEnd: rf * 0.72, duration: 0.026, delay: i * 0.032, attack: 0.001, gain: 0.14, dest: dest });
        }
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 620 * p, freqEnd: 1380 * p, q: 1.6, duration: 0.15, delay: 0.03, attack: 0.008, gain: 0.15, dest: dest });
      } catch (_) {}
    }

    function playCampfireCrackle(wx, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wx, wy, wz, 20);
      if (dest === null) return;
      try {
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 340, freqEnd: 190, q: 0.9, duration: 0.24, attack: 0.03, gain: 0.08, dest: dest });
        var pops = 2 + ((Math.random() * 2) | 0);
        for (var i = 0; i < pops; i++) {
          var dl = rand(0.0, 0.18);
          playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: rand(2800, 5200), duration: rand(0.014, 0.026), delay: dl, attack: 0.001, gain: rand(0.08, 0.16), dest: dest });
          playTone(c, { type: 'triangle', freqStart: rand(1400, 2600), freqEnd: 620, duration: 0.018, delay: dl, attack: 0.001, gain: 0.06, dest: dest });
        }
      } catch (_) {}
    }

    function playToastAdvancement(isChallenge, dest) {
      var c = readySfx(); if (!c) return;
      try {
        if (isChallenge) {
          var chNotes = [587.33, 739.99, 880.00, 1174.66, 1479.98];
          for (var i = 0; i < chNotes.length; i++) {
            var d = i * 0.095;
            var dur = i === chNotes.length - 1 ? 0.85 : 0.34;
            playTone(c, { type: 'triangle', freqStart: chNotes[i], freqEnd: chNotes[i] * 1.006, duration: dur, delay: d, attack: 0.008, filterFreq: 4200, gain: 0.20, dest: dest });
            playTone(c, { type: 'sine', freqStart: chNotes[i] * 0.5, freqEnd: chNotes[i] * 0.5, duration: dur * 1.1, delay: d, attack: 0.015, gain: 0.10, dest: dest });
            if (i >= 2) {
              playTone(c, { type: 'sine', freqStart: chNotes[i] * 2, freqEnd: chNotes[i] * 2, duration: dur * 0.75, delay: d + 0.015, attack: 0.006, gain: 0.06, dest: dest });
            }
          }
        } else {
          var notes = [523.25, 659.25, 783.99];
          for (var j = 0; j < notes.length; j++) {
            var dj = j * 0.075;
            var durj = j === 2 ? 0.42 : 0.20;
            playTone(c, { type: 'triangle', freqStart: notes[j], freqEnd: notes[j] * 1.005, duration: durj, delay: dj, attack: 0.006, filterFreq: 3400, gain: 0.18, dest: dest });
            playTone(c, { type: 'sine', freqStart: notes[j] * 2, freqEnd: notes[j] * 2, duration: durj * 0.7, delay: dj + 0.01, attack: 0.005, gain: 0.055, dest: dest });
          }
        }
      } catch (_) {}
    }

    // --- 24-Mob Vocalization Engine ---
    function playMobSound(mobType, event, wx, wy, wz) {
      var c = readySfx(); if (!c) return;
      var spec = MOB_VOICES[mobType] || MOB_VOICES.zombie;
      var ev = event === 'say' || event === 'idle' || !event ? 'ambient' : event;
      var dest = makeSpatialDest(c, wx, wy, wz, spec.maxDist || 28, 1.0);
      if (dest === null) return;

      try {
        if (ev === 'step') {
          triggerMaterial(spec.stepMat || 'stone', 'step', dest);
          return;
        }
        if (spec.style === 'dragon') {
          if (ev === 'death') { playDragonDeath(dest); return; }
          if (ev === 'attack') { playDragonWing(dest); return; }
          playDragonRoar(dest);
          return;
        }
        if (spec.style === 'wither') {
          if (ev === 'death') { playWitherDeath(dest); return; }
          if (ev === 'attack') { playWitherShoot(wx, wy, wz); return; }
          var wp = rand(0.92, 1.08);
          playFormant(c, { f0: (ev === 'hurt' ? 76 : 58) * wp, f0End: 38 * wp, f1: 195 * wp, f2: 560 * wp, fShift: 0.72, duration: ev === 'hurt' ? 0.36 : 0.78, wave: 'sawtooth', vibRate: 14, vibDepth: 14, attack: 0.03, gain: 0.34, dest: dest });
          playNoise(c, { noise: 'brown', filterType: 'bandpass', freqStart: 420 * wp, freqEnd: 150 * wp, q: 1.3, duration: 0.45, attack: 0.03, gain: 0.22, dest: dest });
          return;
        }
        var p = rand(0.90, 1.12);
        var pMul = ev === 'hurt' ? 1.24 : ev === 'death' ? 0.72 : ev === 'attack' ? 1.15 : 1.0;
        var dur = spec.dur * (ev === 'death' ? 1.45 : ev === 'hurt' ? 0.72 : 1.0);
        var st = spec.style;

        if (st === 'bone') {
          var cnt = ev === 'death' ? 5 : ev === 'hurt' ? 3 : 2;
          for (var i = 0; i < cnt; i++) {
            playTone(c, { type: 'triangle', freqStart: rand(950, 2100) * pMul, freqEnd: rand(420, 900), duration: 0.032, delay: i * 0.038, attack: 0.001, gain: 0.17, dest: dest });
            playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2600 * p, freqEnd: 1500, q: 3.0, duration: 0.025, delay: i * 0.038, gain: 0.14, dest: dest });
          }
        } else if (st === 'chitin') {
          var taps = ev === 'attack' ? 4 : 3;
          for (var s = 0; s < taps; s++) {
            playTone(c, { type: 'square', freqStart: spec.f0 * p * pMul * rand(0.85, 1.2), freqEnd: 280, duration: 0.028, delay: s * 0.032, filterFreq: 2400, gain: 0.14, dest: dest });
          }
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 3200 * p, freqEnd: 1400, q: 2.2, duration: 0.14, gain: 0.16, dest: dest });
        } else if (st === 'hiss') {
          if (ev === 'attack' || ev === 'ambient') {
            playFuse(dest);
          } else {
            playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1500 * pMul, freqEnd: 520, q: 1.6, duration: 0.18, gain: 0.24, dest: dest });
            playTone(c, { type: 'triangle', freqStart: 240 * pMul, freqEnd: 90, duration: 0.14, gain: 0.14, dest: dest });
          }
        } else if (st === 'squish') {
          playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: spec.f1 * p, freqEnd: spec.f2 * pMul, q: 3.0, duration: dur, gain: 0.20, dest: dest });
          playTone(c, { type: 'sine', freqStart: spec.f0 * p, freqEnd: spec.f0 * p * (ev === 'death' ? 0.5 : 2.1), duration: dur * 0.85, gain: 0.20, dest: dest });
        } else if (st === 'cluck') {
          var n = ev === 'hurt' ? 3 : 2;
          for (var k = 0; k < n; k++) {
            playFormant(c, { f0: spec.f0 * p * pMul * (k === 1 ? 1.18 : 1), f0End: spec.f0 * 0.72 * pMul, f1: spec.f1, f2: spec.f2, duration: 0.075, delay: k * 0.09, wave: 'triangle', gain: 0.20, dest: dest });
          }
        } else if (st === 'cackle') {
          for (var w = 0; w < 3; w++) {
            var wf = spec.f0 * p * pMul * (1.15 - w * 0.12);
            playFormant(c, { f0: wf, f0End: wf * 0.82, f1: spec.f1, f2: spec.f2, duration: 0.11, delay: w * 0.115, wave: 'sawtooth', vibRate: 14, vibDepth: 16, gain: 0.19, dest: dest });
          }
        } else if (st === 'warp') {
          playFormant(c, { f0: spec.f0 * p * pMul, f0End: spec.f0 * (ev === 'attack' ? 3.2 : 0.45), f1: spec.f1 * pMul, f2: spec.f2, fShift: 1.45, duration: dur, wave: 'sawtooth', vibRate: 20, vibDepth: 34, gain: 0.26, dest: dest });
          playTone(c, { type: 'sine', freqStart: 120 * p, freqEnd: 520 * pMul, duration: dur * 0.9, gain: 0.12, dest: dest });
        } else if (st === 'wail') {
          playFormant(c, { f0: spec.f0 * p * pMul, f0End: spec.f0 * 0.52 * pMul, f1: spec.f1, f2: spec.f2, fShift: 0.65, duration: dur, wave: 'triangle', vibRate: 9, vibDepth: 38, attack: 0.09, gain: 0.30, dest: dest });
          if (ev === 'attack') playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1600, freqEnd: 520, q: 1.5, duration: 0.28, gain: 0.22, dest: dest });
        } else if (st === 'blaze') {
          playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1400 * p, freqEnd: 580 * p, q: 1.6, duration: dur, gain: 0.22, dest: dest });
          playTone(c, { type: 'sawtooth', freqStart: spec.f0 * p * pMul, freqEnd: spec.f0 * 0.62, duration: dur * 0.8, filterFreq: 1600, gain: 0.18, dest: dest });
          playTone(c, { type: 'sine', freqStart: 1380 * p, freqEnd: 920 * p, duration: 0.16, gain: 0.10, dest: dest });
        } else if (st === 'metal') {
          playTone(c, { type: 'triangle', freqStart: spec.f0 * p * pMul, freqEnd: 46, duration: dur, gain: 0.30, dest: dest });
          playTone(c, { type: 'sine', freqStart: 620 * p * pMul, freqEnd: 480 * p, duration: 0.24, gain: 0.15, dest: dest });
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1850, freqEnd: 780, q: 2.5, duration: 0.14, gain: 0.16, dest: dest });
        } else if (st === 'jockey') {
          playFormant(c, { f0: spec.f0 * p * pMul, f0End: spec.f0 * 0.78 * pMul, f1: spec.f1, f2: spec.f2, duration: dur, wave: 'sawtooth', vibRate: 12, vibDepth: 15, gain: 0.20, dest: dest });
          playFormant(c, { f0: 560 * p, f0End: 420 * p, f1: 1200, f2: 2200, duration: 0.08, delay: 0.09, wave: 'triangle', gain: 0.15, dest: dest });
        } else {
          // formant, bark, whinny, chirp, hmm, groan
          var endRatio = ev === 'hurt' ? 0.68 : ev === 'death' ? 0.48 : st === 'hmm' ? 1.06 : st === 'whinny' ? 0.56 : 0.80;
          playFormant(c, {
            f0: spec.f0 * p * pMul, f0End: spec.f0 * p * pMul * endRatio,
            f1: spec.f1 * p, f2: spec.f2 * p, fShift: ev === 'death' ? 0.65 : 0.86,
            duration: dur, wave: spec.wave, vibRate: spec.vibRate, vibDepth: spec.vibDepth,
            gain: st === 'chirp' ? 0.14 : 0.24, dest: dest
          });
        }
      } catch (_) {}
    }

    // --- Spatial Dispatch (`playAt`) ---
    var LARGE_RANGE = {
      explosion: 64, dragonRoar: 64, dragonDeath: 64, dragonWing: 64,
      crystalBreak: 64, endPortalOpen: 64, thunder: 64,
      witherSpawn: 64, witherDeath: 64, witherShoot: 48, fireworkLaunch: 48
    };

    function playAt(sound, wx, wy, wz, opts) {
      var c = readySfx(); if (!c) return;
      var o = opts || {};
      var maxDist = o.maxDist || (typeof sound === 'string' && LARGE_RANGE[sound]) || 28;
      var dest = makeSpatialDest(c, wx, wy, wz, maxDist, o.gain !== undefined ? o.gain : 1.0);
      if (dest === null) return;

      if (typeof sound === 'function') {
        try { sound(c, dest); } catch (_) {}
        return;
      }
      switch (sound) {
        case 'step':          playStep(o.material, dest); break;
        case 'dig':           playDig(o.material, dest); break;
        case 'break':         playBreak(o.material, dest); break;
        case 'place':         playPlace(o.material, dest); break;
        case 'pickup':
        case 'pop':           playPickup(dest); break;
        case 'hurt':          playHurt(dest); break;
        case 'hit':
        case 'mobHurt':       playHit(dest); break;
        case 'crit':          playCrit(dest); break;
        case 'shieldBlock':   playShieldBlock(dest); break;
        case 'eat':           playEat(dest); break;
        case 'eatCrunch':     playEatCrunch(dest); break;
        case 'burp':          playBurp(dest); break;
        case 'splash':        playSplash(dest); break;
        case 'click':         playClick(dest); break;
        case 'redstone':
        case 'redstoneClick': playRedstoneClick(!!o.high, dest); break;
        case 'hoe':
        case 'hoeTill':       playHoeTill(dest); break;
        case 'boat':
        case 'boatPaddle':    playBoatPaddle(dest); break;
        case 'chest':
        case 'chestOpen':     playChestOpen(o.isOpen !== false, dest); break;
        case 'enchant':       playEnchant(dest); break;
        case 'trade':
        case 'villagerTrade': playVillagerTrade(o.accepted !== false, dest); break;
        case 'breed':
        case 'breedHearts':   playBreedHearts(dest); break;
        case 'fuse':          playFuse(dest); break;
        case 'explosion':     playExplosion(dest); break;
        case 'crystalBreak':  playCrystalBreak(dest); break;
        case 'endPortalOpen': playEndPortalOpen(dest); break;
        case 'dragonRoar':    playDragonRoar(dest); break;
        case 'dragonWing':    playDragonWing(dest); break;
        case 'dragonDeath':   playDragonDeath(dest); break;
        case 'bow':           playBow(dest); break;
        case 'bowRelease':
        case 'bowShoot':      playBowRelease(dest); break;
        case 'xp':
        case 'xpOrb':         playXpOrb(dest); break;
        case 'levelUp':       playLevelUp(dest); break;
        case 'door':          playDoor(dest); break;
        case 'fizz':          playFizz(dest); break;
        case 'portal':        playPortal(dest); break;
        case 'flint':
        case 'flintSteel':    playFlint(dest); break;
        case 'sleep':         playSleep(dest); break;
        case 'thunder':       playThunder(dest); break;
        case 'mob':           playMobSound(o.mobType || 'zombie', o.event || 'ambient', wx, wy, wz); break;
        case 'note':
        case 'noteBlock':       playNoteBlock(o.pitch || 0, o.instrument || 'harp', wx, wy, wz); break;
        case 'anvil':
        case 'anvilUse':        playAnvilUse(dest); break;
        case 'brew':
        case 'brewFinish':      playBrewFinish(dest); break;
        case 'drink':           playDrink(dest); break;
        case 'piston':          playPiston(o.extend !== false, dest); break;
        case 'minecartRoll':    playMinecartRoll(o.speed || 4, wx, wy, wz); break;
        case 'witherSpawn':     playWitherSpawn(dest); break;
        case 'witherShoot':     playWitherShoot(wx, wy, wz); break;
        case 'witherDeath':     playWitherDeath(dest); break;
        case 'eyeThrow':        playEyeThrow(dest); break;
        case 'enderChest':
        case 'enderChestOpen':  playEnderChestOpen(o.isOpen !== false, dest); break;
        case 'elytraWind':      playElytraWind(o.speed || 12); break;
        case 'firework':
        case 'fireworkLaunch':  playFireworkLaunch(dest); break;
        case 'fishingCast':     playFishingCast(dest); break;
        case 'fishingSplash':   playFishingSplash(dest); break;
        case 'fishingReel':     playFishingReel(dest); break;
        case 'campfire':
        case 'campfireCrackle': playCampfireCrackle(wx, wy, wz); break;
        case 'advancement':
        case 'toastAdvancement': playToastAdvancement(!!o.isChallenge, dest); break;
        default:                playClick(dest); break;
      }
    }

    function playThunder(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 420, freqEnd: 58, q: 0.8, duration: 2.6, attack: 0.04, gain: 0.42, dest: dest });
        playTone(c, { type: 'sine', freqStart: 74, freqEnd: 26, duration: 1.5, attack: 0.05, gain: 0.26, dest: dest });
      } catch (_) {}
    }

    // --- Weather & Dimension Ambient Bed ---
    function desiredAmbientMode() {
      if (env.dimension === 'nether') return 'nether';
      if (env.dimension === 'end') return 'end';
      if (env.weather === 'rain' || env.weather === 'thunder') return env.weather;
      return 'none';
    }

    function stopThunderLoop() {
      if (thunderTimer) { clearTimeout(thunderTimer); thunderTimer = null; }
    }

    function scheduleThunder() {
      stopThunderLoop();
      if (env.weather !== 'thunder' || env.dimension !== 'overworld') return;
      thunderTimer = unrefTimer(setTimeout(function () {
        thunderTimer = null;
        if (env.weather !== 'thunder' || env.dimension !== 'overworld') return;
        if (ctx && ctx.state === 'running' && !muted) playThunder();
        scheduleThunder();
      }, Math.floor(rand(9000, 22000))));
    }

    function syncAmbientBed() {
      var mode = desiredAmbientMode();
      if (mode === 'thunder') {
        if (!thunderTimer) scheduleThunder();
      } else {
        stopThunderLoop();
      }
      if (!ctx || !ambientGain || !pinkBuf || !brownBuf) return;
      if (mode === ambMode && ambSrc) return;

      var now = ctx.currentTime;
      if (ambBedGain && ambSrc) {
        try {
          ambBedGain.gain.setTargetAtTime(0.0001, now, 0.25);
          var oldSrc = ambSrc;
          unrefTimer(setTimeout(function () { try { oldSrc.stop(); } catch (_) {} }, 900));
        } catch (_) {}
        ambSrc = null; ambFilter = null; ambBedGain = null;
      }
      ambMode = mode;
      if (mode === 'none') return;

      try {
        var src = ctx.createBufferSource();
        src.buffer = (mode === 'rain' || mode === 'thunder') ? pinkBuf : brownBuf;
        src.loop = true;

        var flt = ctx.createBiquadFilter();
        flt.type = mode === 'rain' || mode === 'thunder' ? 'bandpass' : 'lowpass';
        flt.frequency.value = mode === 'thunder' ? 1450 : mode === 'rain' ? 1180 : mode === 'nether' ? 165 : 120;
        flt.Q.value = mode === 'end' ? 3.2 : 0.7;

        var g = ctx.createGain();
        var level = mode === 'thunder' ? 0.14 : mode === 'rain' ? 0.10 : mode === 'nether' ? 0.12 : 0.08;
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(level, now + 0.8);

        src.connect(flt); flt.connect(g); g.connect(ambientGain);
        src.start(now);
        ambSrc = src; ambFilter = flt; ambBedGain = g;
      } catch (_) {}
    }

    // --- Lush Procedural Multi-Track Music ---
    function selectTrackForState() {
      if (env.dragonActive && env.dimension === 'end') return 'boss';
      if (env.dimension === 'title') return 'title';
      if (env.dimension === 'nether') return 'nether';
      if (env.dimension === 'end') return 'end';
      return OVERWORLD_TRACKS[overworldIdx % OVERWORLD_TRACKS.length];
    }

    function playFeltPiano(audioCtx, freq, vel, dur, delay) {
      var now = audioCtx.currentTime + (delay || 0);
      var d = dur || 4.0;
      var lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(2400, freq * 4.8), now);
      lp.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.6), now + d * 0.72);

      var envG = audioCtx.createGain();
      envG.gain.setValueAtTime(0.0001, now);
      envG.gain.linearRampToValueAtTime(vel, now + 0.022);
      envG.gain.exponentialRampToValueAtTime(vel * 0.42, now + 0.42);
      envG.gain.exponentialRampToValueAtTime(0.0001, now + d);

      // Fundamental + warm detuned felt body + subtle 3rd harmonic
      var o1 = audioCtx.createOscillator(); o1.type = 'sine'; o1.frequency.setValueAtTime(freq, now);
      var o2 = audioCtx.createOscillator(), g2 = audioCtx.createGain();
      o2.type = 'triangle'; o2.frequency.setValueAtTime(freq * 2.001, now);
      g2.gain.setValueAtTime(0.16, now); g2.gain.exponentialRampToValueAtTime(0.012, now + Math.min(1.5, d * 0.45));
      var o3 = audioCtx.createOscillator(), g3 = audioCtx.createGain();
      o3.type = 'sine'; o3.frequency.setValueAtTime(freq * 3, now);
      g3.gain.setValueAtTime(0.045, now); g3.gain.exponentialRampToValueAtTime(0.0001, now + 0.30);

      o1.connect(lp); o2.connect(g2); g2.connect(lp); o3.connect(g3); g3.connect(lp);
      lp.connect(envG); envG.connect(musicGain);
      if (reverbNode) envG.connect(reverbNode);

      // Soft felt hammer thump
      if (pinkBuf) {
        var hSrc = audioCtx.createBufferSource(); hSrc.buffer = pinkBuf;
        var hFlt = audioCtx.createBiquadFilter(); hFlt.type = 'lowpass'; hFlt.frequency.value = 540;
        var hG = audioCtx.createGain();
        hG.gain.setValueAtTime(vel * 0.14, now); hG.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
        hSrc.connect(hFlt); hFlt.connect(hG); hG.connect(musicGain);
        hSrc.start(now, rand(0, 0.5), 0.04); hSrc.stop(now + 0.045);
      }

      o1.start(now); o2.start(now); o3.start(now);
      o1.stop(now + d + 0.05); o2.stop(now + d + 0.05); o3.stop(now + d + 0.05);
    }

    function playWarmPad(audioCtx, midiChord, dur, dark) {
      var now = audioCtx.currentTime;
      var d = dur || 7.2;
      var lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(dark ? 320 : 620, now);
      lp.frequency.linearRampToValueAtTime(dark ? 540 : 1080, now + d * 0.45);
      lp.frequency.linearRampToValueAtTime(dark ? 260 : 520, now + d);

      var envG = audioCtx.createGain();
      envG.gain.setValueAtTime(0.0001, now);
      envG.gain.linearRampToValueAtTime(dark ? 0.065 : 0.048, now + d * 0.30);
      envG.gain.exponentialRampToValueAtTime(0.0001, now + d);

      lp.connect(envG); envG.connect(musicGain);
      if (reverbNode) envG.connect(reverbNode);

      var count = Math.min(3, midiChord.length);
      for (var i = 0; i < count; i++) {
        var f = midiHz(midiChord[i]);
        for (var det = -1; det <= 1; det += 2) {
          var o = audioCtx.createOscillator();
          o.type = dark ? 'sawtooth' : 'triangle';
          o.frequency.setValueAtTime(f * (1 + det * 0.0022), now);
          o.connect(lp); o.start(now); o.stop(now + d + 0.05);
        }
      }
    }

    function playCelesta(audioCtx, freq, vel, delay) {
      var now = audioCtx.currentTime + (delay || 0);
      var d = 2.4;
      var g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vel, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + d);

      var o1 = audioCtx.createOscillator(); o1.type = 'sine'; o1.frequency.setValueAtTime(freq, now);
      var o2 = audioCtx.createOscillator(), g2 = audioCtx.createGain();
      o2.type = 'sine'; o2.frequency.setValueAtTime(freq * 2.756, now);
      g2.gain.setValueAtTime(0.14, now); g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

      o1.connect(g); o2.connect(g2); g2.connect(g);
      g.connect(musicGain);
      if (reverbNode) g.connect(reverbNode);
      o1.start(now); o2.start(now); o1.stop(now + d + 0.04); o2.stop(now + d + 0.04);
    }

    function scheduleMusic(ms) {
      if (musicTimer) { clearTimeout(musicTimer); musicTimer = null; }
      if (!musicRunning || !musicEnabled) return;
      musicTimer = unrefTimer(setTimeout(runMusicTick, ms));
    }

    function runMusicTick() {
      musicTimer = null;
      if (!musicRunning || !musicEnabled) return;
      if (!ctx || ctx.state !== 'running' || muted || masterVolume <= 0.001 || activeDisc) {
        scheduleMusic(2000);
        return;
      }

      try {
        var wanted = selectTrackForState();
        if (wanted !== trackKey) {
          trackKey = wanted;
          chordIdx = 0;
          phraseLeft = 0;
          bossStep = 0;
        }
        var tr = MUSIC_TRACKS[trackKey] || MUSIC_TRACKS.meadow;

        // Driving rhythmic boss ostinato
        if (tr.mode === 'boss') {
          var ch = tr.chords[Math.floor(bossStep / 8) % tr.chords.length];
          var bassMidi = ch[0] + ((bossStep % 4 === 2) ? 7 : 0);
          playFeltPiano(ctx, midiHz(bassMidi), 0.22, 0.55, 0);
          if (bossStep % 8 === 0) playWarmPad(ctx, ch, 3.6, true);
          if (bossStep % 2 === 0) {
            var mNote = tr.melody[(bossStep * 3 + Math.floor(Math.random() * 2)) % tr.melody.length];
            playFeltPiano(ctx, midiHz(mNote + 12), 0.14, 0.7, 0.02);
          }
          if (bossStep % 4 === 0) playCelesta(ctx, midiHz(ch[ch.length - 1] + 24), 0.07, 0);
          bossStep = (bossStep + 1) % 32;
          scheduleMusic(340);
          return;
        }

        if (phraseLeft <= 0) {
          chordIdx = (chordIdx + 1) % tr.chords.length;
          if (chordIdx === 0 && tr.mode === 'overworld') {
            overworldIdx = (overworldIdx + 1) % OVERWORLD_TRACKS.length;
            trackKey = OVERWORLD_TRACKS[overworldIdx];
            tr = MUSIC_TRACKS[trackKey];
          }
          phraseLeft = 3 + ((Math.random() * 4) | 0);
          var chord = tr.chords[chordIdx];
          var dark = tr.mode === 'nether' || tr.mode === 'end';
          playFeltPiano(ctx, midiHz(chord[0]), dark ? 0.15 : 0.16, 5.4, 0);
          if (Math.random() < tr.padChance) playWarmPad(ctx, chord, dark ? 8.5 : 7.2, dark);
          var top = chord[chord.length - 1];
          playFeltPiano(ctx, midiHz(top), 0.13, 4.6, rand(0.4, 0.85));
          if (Math.random() < tr.celestaChance) {
            playCelesta(ctx, midiHz(top + 12), 0.075, rand(0.7, 1.3));
          }
          scheduleMusic(Math.floor(rand(tr.gapMin + 500, tr.gapMax + 800)));
          return;
        }

        phraseLeft--;
        var step = pick([-2, -1, 1, 2, 3, -3]);
        lastMelIdx = clamp(lastMelIdx + step, 0, tr.melody.length - 1);
        var freq = midiHz(tr.melody[lastMelIdx]);
        var vel = rand(0.09, 0.16);
        var dur = rand(3.2, 5.0);
        playFeltPiano(ctx, freq, vel, dur, 0);

        if (Math.random() < 0.36) {
          var hIdx = clamp(lastMelIdx + pick([2, 3, -2]), 0, tr.melody.length - 1);
          playFeltPiano(ctx, midiHz(tr.melody[hIdx]), vel * 0.72, dur * 0.9, rand(0.45, 0.95));
        }
        if (Math.random() < tr.celestaChance * 0.65) {
          playCelesta(ctx, freq * 2, vel * 0.52, rand(0.25, 0.75));
        }

        var nextMs = phraseLeft === 0
          ? Math.floor(rand(tr.restMin, tr.restMax))
          : Math.floor(rand(tr.gapMin, tr.gapMax));
        scheduleMusic(nextMs);
      } catch (_) {
        scheduleMusic(4500);
      }
    }

    // --- Jukebox Music Disc Synth ---
    function attachDiscNodes() {
      if (!activeDisc || !ctx || !masterFilter) return;
      var g = ctx.createGain();
      g.gain.value = 0.001;
      var p = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (p) { g.connect(p); p.connect(sfxGain); if (sfxReverbSend) p.connect(sfxReverbSend); }
      else { g.connect(sfxGain); }
      activeDisc.gainNode = g;
      activeDisc.pannerNode = p;
      updateDiscSpatial();
    }

    function updateDiscSpatial() {
      if (!activeDisc || !activeDisc.gainNode || !ctx) return;
      var now = ctx.currentTime;
      if (typeof activeDisc.x === 'number' && isFinite(activeDisc.x)) {
        var sp = calcSpatial(activeDisc.x, activeDisc.y || 0, activeDisc.z || 0, 64);
        var level = sp.att * (musicEnabled ? Math.max(0.25, musicVolume) : 0.75);
        activeDisc.gainNode.gain.setTargetAtTime(level, now, 0.06);
        if (activeDisc.pannerNode) activeDisc.pannerNode.pan.setTargetAtTime(sp.pan, now, 0.06);
      } else {
        activeDisc.gainNode.gain.setTargetAtTime(0.75, now, 0.06);
      }
    }

    function tickDisc() {
      if (!activeDisc) return;
      var d = DISCS[activeDisc.discId] || DISCS.cat;
      var stepMs = (60000 / d.bpm) / 2; // eighth-note grid
      var idx = activeDisc.step % d.lead.length;
      activeDisc.step = (activeDisc.step + 1) % d.lead.length;

      if (ctx && ctx.state === 'running' && !muted && masterVolume > 0.001) {
        if (!activeDisc.gainNode) attachDiscNodes();
        var dest = activeDisc.gainNode;
        if (dest) {
          try {
            var leadM = d.lead[idx];
            var bassM = d.bass[idx];
            var arpM = d.arp[idx];
            var sd = (idx % 2 === 1) ? d.swing * (stepMs / 1000) : 0;
            if (leadM != null) {
              playTone(ctx, { type: d.leadWave, freqStart: midiHz(leadM), duration: (stepMs / 1000) * 1.45, delay: sd, attack: 0.008, filterFreq: d.leadWave === 'sawtooth' ? 1850 : 2800, gain: 0.20, dest: dest });
            }
            if (bassM != null) {
              playTone(ctx, { type: d.bassWave, freqStart: midiHz(bassM), duration: (stepMs / 1000) * 1.6, delay: sd, attack: 0.006, filterFreq: 560, gain: 0.24, dest: dest });
            }
            if (arpM != null) {
              playTone(ctx, { type: 'sine', freqStart: midiHz(arpM), duration: (stepMs / 1000) * 1.2, delay: sd, attack: 0.006, gain: 0.11, dest: dest });
            }
            if (d.kick[idx]) {
              playTone(ctx, { type: 'sine', freqStart: 132, freqEnd: 42, duration: 0.14, delay: sd, attack: 0.002, gain: 0.28, dest: dest });
            }
            if (d.hat[idx]) {
              playNoise(ctx, { noise: 'white', filterType: 'highpass', freqStart: 5400, duration: 0.045, delay: sd, attack: 0.001, gain: 0.10, dest: dest });
            }
          } catch (_) {}
        }
      }
      activeDisc.timer = unrefTimer(setTimeout(tickDisc, stepMs));
    }

    function playDisc(discId, wx, wy, wz) {
      stopDisc();
      var raw = typeof discId === 'string' ? discId.toLowerCase() : 'cat';
      if (raw.indexOf('disc_') === 0) raw = raw.slice(5);
      var key = DISCS[raw] ? raw : 'cat';
      activeDisc = {
        discId: key,
        x: typeof wx === 'number' ? wx : null,
        y: typeof wy === 'number' ? wy : null,
        z: typeof wz === 'number' ? wz : null,
        startedAt: Date.now(),
        step: 0,
        timer: null,
        gainNode: null,
        pannerNode: null
      };
      var c = ensureContext();
      if (c) attachDiscNodes();
      applyAudioParams();
      tickDisc();
      return getActiveDisc();
    }

    function stopDisc(wx, wy, wz) {
      if (!activeDisc) return;
      if (typeof wx === 'number' && typeof activeDisc.x === 'number') {
        if (Math.abs(wx - activeDisc.x) > 0.6 || Math.abs((wy || 0) - (activeDisc.y || 0)) > 0.6 || Math.abs((wz || 0) - (activeDisc.z || 0)) > 0.6) {
          return;
        }
      }
      if (activeDisc.timer) clearTimeout(activeDisc.timer);
      if (activeDisc.gainNode && ctx) {
        try {
          activeDisc.gainNode.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
          var gn = activeDisc.gainNode, pn = activeDisc.pannerNode;
          unrefTimer(setTimeout(function () {
            try { gn.disconnect(); if (pn) pn.disconnect(); } catch (_) {}
          }, 250));
        } catch (_) {}
      }
      activeDisc = null;
      applyAudioParams();
    }

    function getActiveDisc() {
      if (!activeDisc) return null;
      return {
        discId: activeDisc.discId,
        x: activeDisc.x,
        y: activeDisc.y,
        z: activeDisc.z,
        startedAt: activeDisc.startedAt
      };
    }

    // --- Note Block Synth (10 Instruments, 0..24 Semitones from F#3) ---
    function playNoteBlock(pitch0to24, instrument, wx, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = makeSpatialDest(c, wx, wy, wz, 48, 1.0);
      if (dest === null) return;
      var semi = clamp(Math.round(pitch0to24 || 0), 0, 24);
      var key = typeof instrument === 'string' ? instrument.toLowerCase() : 'harp';
      var spec = NOTE_INSTRUMENTS[key] || NOTE_INSTRUMENTS.harp;
      var freq = 184.9972 * Math.pow(2, (semi + (spec.oct || 0) * 12) / 12);

      try {
        if (spec.perc === 'kick') {
          playTone(c, { type: 'sine', freqStart: Math.max(70, freq * 2.4), freqEnd: 38, duration: spec.dur, attack: 0.002, gain: spec.gain, dest: dest });
          playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 320, freqEnd: 80, duration: 0.08, gain: 0.16, dest: dest });
        } else if (spec.perc === 'snare') {
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1800 + semi * 90, freqEnd: 900, q: 1.3, duration: spec.dur, attack: 0.002, gain: spec.gain, dest: dest });
          playTone(c, { type: 'triangle', freqStart: freq * 0.85, freqEnd: freq * 0.45, duration: 0.09, attack: 0.002, gain: 0.16, dest: dest });
        } else if (spec.perc === 'hat') {
          playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 4200 + semi * 160, duration: spec.dur, attack: 0.001, gain: spec.gain, dest: dest });
        } else {
          playTone(c, {
            type: spec.wave, freqStart: freq, freqEnd: freq,
            duration: spec.dur, attack: spec.atk,
            filterFreq: spec.lp, filterEnd: spec.pluck ? Math.max(260, freq * 1.4) : undefined,
            gain: spec.gain, dest: dest
          });
          if (spec.harm) {
            playTone(c, { type: 'sine', freqStart: freq * spec.harm, duration: spec.dur * 0.45, attack: 0.003, gain: spec.gain * 0.34, dest: dest });
          }
          if (spec.breath) {
            playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: freq * 2, freqEnd: freq * 1.8, q: 4.5, duration: spec.dur * 0.65, attack: 0.04, gain: 0.05, dest: dest });
          }
        }
      } catch (_) {}
    }

    // --- Lifecycle & Control Setters ---
    function startMusic() {
      musicRunning = true;
      if (!musicEnabled) return;
      if (!musicTimer) scheduleMusic(ctx && ctx.state === 'running' ? 500 : 2000);
    }

    function stopMusic() {
      musicRunning = false;
      if (musicTimer) { clearTimeout(musicTimer); musicTimer = null; }
    }

    function setMusicEnabled(enabled) {
      musicEnabled = !!enabled;
      applyAudioParams();
      if (!musicEnabled) {
        if (musicTimer) { clearTimeout(musicTimer); musicTimer = null; }
      } else if (musicRunning && !musicTimer) {
        scheduleMusic(600);
      }
    }

    function setMasterVolume(v) {
      if (typeof v !== 'number' || !isFinite(v)) return;
      masterVolume = clamp(v, 0, 1);
      applyAudioParams();
    }

    function setSfxVolume(v) {
      if (typeof v !== 'number' || !isFinite(v)) return;
      sfxVolume = clamp(v, 0, 1);
      applyAudioParams();
    }

    function setMusicVolume(v) {
      if (typeof v !== 'number' || !isFinite(v)) return;
      musicVolume = clamp(v, 0, 1);
      applyAudioParams();
      updateDiscSpatial();
    }

    function setVolumes(vols) {
      if (!vols || typeof vols !== 'object') return;
      if (typeof vols.master === 'number' && isFinite(vols.master)) masterVolume = clamp(vols.master, 0, 1);
      if (typeof vols.sfx === 'number' && isFinite(vols.sfx)) sfxVolume = clamp(vols.sfx, 0, 1);
      if (typeof vols.music === 'number' && isFinite(vols.music)) musicVolume = clamp(vols.music, 0, 1);
      applyAudioParams();
      updateDiscSpatial();
    }

    function setMuted(isMuted) { muted = !!isMuted; applyAudioParams(); }
    function setEnabled(enabled) { muted = !enabled; applyAudioParams(); }

    function setUnderwater(flag) {
      var u = !!flag;
      if (env.underwater === u) return;
      env.underwater = u;
      applyAudioParams();
    }

    function setCaveReverb(amount) {
      if (typeof amount !== 'number' || !isFinite(amount)) return;
      env.caveReverb = clamp(amount, 0, 1);
      applyAudioParams();
    }

    function setDimension(dim) {
      if (!dim || typeof dim !== 'string') return;
      var d = dim.toLowerCase();
      if (d !== 'overworld' && d !== 'nether' && d !== 'end' && d !== 'title') d = 'overworld';
      if (env.dimension === d) return;
      env.dimension = d;
      applyAudioParams();
      syncAmbientBed();
      if (musicRunning && musicEnabled) {
        phraseLeft = 0;
        if (musicTimer) scheduleMusic(450);
      }
    }

    function setWeather(w) {
      if (!w || typeof w !== 'string') return;
      var nw = w.toLowerCase();
      if (env.weather === nw) return;
      env.weather = nw;
      syncAmbientBed();
    }

    function setAmbientState(st) {
      if (!st || typeof st !== 'object') return;
      var changedBed = false;
      var changedTrack = false;
      if (st.underwater !== undefined) env.underwater = !!st.underwater;
      if (typeof st.caveDepth === 'number' && isFinite(st.caveDepth)) env.caveReverb = clamp(st.caveDepth, 0, 1);
      if (typeof st.caveReverb === 'number' && isFinite(st.caveReverb)) env.caveReverb = clamp(st.caveReverb, 0, 1);

      var nextDim = env.dimension;
      if (typeof st.dimension === 'string') nextDim = st.dimension.toLowerCase();
      else if (st.inTitle) nextDim = 'title';
      else if (st.inEnd) nextDim = 'end';
      else if (st.inNether) nextDim = 'nether';
      else if (st.inNether === false && st.inEnd === false && st.inTitle !== true) nextDim = 'overworld';

      if (nextDim !== env.dimension) {
        env.dimension = nextDim;
        changedBed = true;
        changedTrack = true;
      }
      if (typeof st.weather === 'string' && st.weather.toLowerCase() !== env.weather) {
        env.weather = st.weather.toLowerCase();
        changedBed = true;
      }
      if (st.dragonActive !== undefined && !!st.dragonActive !== env.dragonActive) {
        env.dragonActive = !!st.dragonActive;
        changedTrack = true;
      }
      applyAudioParams();
      if (changedBed) syncAmbientBed();
      if (changedTrack && musicRunning && musicEnabled) {
        phraseLeft = 0;
        if (musicTimer) scheduleMusic(400);
      }
    }

    return {
      init: ensureContext,
      unlock: ensureContext,
      resume: ensureContext,
      setEnabled: setEnabled,
      isEnabled: function () { return !muted; },
      setMuted: setMuted,
      isMuted: function () { return muted; },
      setVolume: setMasterVolume,
      setMasterVolume: setMasterVolume,
      getMasterVolume: function () { return masterVolume; },
      setSfxVolume: setSfxVolume,
      getSfxVolume: function () { return sfxVolume; },
      setMusicVolume: setMusicVolume,
      getMusicVolume: function () { return musicVolume; },
      setVolumes: setVolumes,
      setMusicEnabled: setMusicEnabled,
      isMusicEnabled: function () { return musicEnabled; },
      setUnderwater: setUnderwater,
      setCaveReverb: setCaveReverb,
      setDimension: setDimension,
      setWeather: setWeather,
      setAmbientState: setAmbientState,
      updateListener: updateListener,
      playAt: playAt,
      playMobSound: playMobSound,
      playStep: playStep,
      playDig: playDig,
      playBreak: playBreak,
      playPlace: playPlace,
      playPickup: playPickup,
      playPop: playPickup,
      playHurt: playHurt,
      playHit: playHit,
      playMobHurt: playMobHurt,
      playCrit: playCrit,
      playShieldBlock: playShieldBlock,
      playEat: playEat,
      playEatCrunch: playEatCrunch,
      playBurp: playBurp,
      playSplash: playSplash,
      playClick: playClick,
      playRedstoneClick: playRedstoneClick,
      playHoeTill: playHoeTill,
      playBoatPaddle: playBoatPaddle,
      playChestOpen: playChestOpen,
      playEnchant: playEnchant,
      playVillagerTrade: playVillagerTrade,
      playBreedHearts: playBreedHearts,
      playFuse: playFuse,
      playExplosion: playExplosion,
      playCrystalBreak: playCrystalBreak,
      playEndPortalOpen: playEndPortalOpen,
      playDragonRoar: playDragonRoar,
      playDragonWing: playDragonWing,
      playDragonDeath: playDragonDeath,
      playBow: playBow,
      playBowRelease: playBowRelease,
      playBowShoot: playBowRelease,
      playXpOrb: playXpOrb,
      playLevelUp: playLevelUp,
      playDoor: playDoor,
      playFizz: playFizz,
      playPortal: playPortal,
      playFlint: playFlint,
      playFlintSteel: playFlint,
      playSleep: playSleep,
      playAnvilUse: playAnvilUse,
      playBrewFinish: playBrewFinish,
      playDrink: playDrink,
      playPiston: playPiston,
      playMinecartRoll: playMinecartRoll,
      playWitherSpawn: playWitherSpawn,
      playWitherShoot: playWitherShoot,
      playWitherDeath: playWitherDeath,
      playEyeThrow: playEyeThrow,
      playEnderChestOpen: playEnderChestOpen,
      playElytraWind: playElytraWind,
      playFireworkLaunch: playFireworkLaunch,
      playFishingCast: playFishingCast,
      playFishingSplash: playFishingSplash,
      playFishingReel: playFishingReel,
      playCampfireCrackle: playCampfireCrackle,
      playToastAdvancement: playToastAdvancement,
      playDisc: playDisc,
      stopDisc: stopDisc,
      getActiveDisc: getActiveDisc,
      playNoteBlock: playNoteBlock,
      startMusic: startMusic,
      stopMusic: stopMusic
    };
  }

  var engine = createAudioEngine();

  function AudioFacade() {
    if (!(this instanceof AudioFacade)) return singleton;
    return singleton;
  }

  var methodNames = Object.keys(engine);
  for (var i = 0; i < methodNames.length; i++) {
    var name = methodNames[i];
    AudioFacade.prototype[name] = engine[name];
    AudioFacade[name] = engine[name];
  }

  var singleton = Object.create(AudioFacade.prototype);
  MC.Audio = AudioFacade;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
