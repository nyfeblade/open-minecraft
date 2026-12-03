(function (MC) {
  'use strict';

  var TWO_PI = Math.PI * 2;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function randRange(lo, hi) {
    return lo + Math.random() * (hi - lo);
  }

  function pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function normalizeMaterial(material) {
    if (!material || typeof material !== 'string') return 'stone';
    var m = material.toLowerCase();
    if (m === 'grass' || m === 'dirt' || m === 'clay' || m === 'farmland') return 'grass';
    if (m === 'stone' || m === 'rock' || m === 'ore' || m === 'metal' || m === 'iron' || m === 'brick' || m === 'bedrock') return 'stone';
    if (m === 'sand' || m === 'sandstone') return 'sand';
    if (m === 'wood' || m === 'planks' || m === 'log' || m === 'chest' || m === 'ladder') return 'wood';
    if (m === 'snow' || m === 'wool' || m === 'cloth') return 'snow';
    if (m === 'gravel') return 'gravel';
    if (m === 'water' || m === 'fluid' || m === 'lava') return 'water';
    if (m === 'leaves' || m === 'plant' || m === 'foliage' || m === 'cactus') return 'leaves';
    if (m === 'glass' || m === 'ice') return 'glass';
    return 'stone';
  }

  // C-major / A-minor pentatonic & major-7th ambient palette (Hz)
  var MUSIC_NOTES = [
    130.81, // C3
    164.81, // E3
    196.00, // G3
    220.00, // A3
    246.94, // B3
    261.63, // C4
    293.66, // D4
    329.63, // E4
    392.00, // G4
    440.00, // A4
    493.88, // B4
    523.25, // C5
    587.33, // D5
    659.25  // E5
  ];

  // Peaceful Minecraft-inspired chord voicings (indices into MUSIC_NOTES)
  var MUSIC_CHORDS = [
    [0, 2, 5, 7],   // Cmaj
    [3, 5, 7, 10],  // Am7
    [0, 4, 6, 8],   // Cmaj9/G
    [1, 3, 7, 9],   // Am/E
    [2, 5, 7, 11],  // C/G
    [3, 6, 8, 12]   // Am11
  ];

  function createAudioEngine() {
    var ctx = null;
    var masterGain = null;
    var sfxGain = null;
    var musicGain = null;
    var reverbNode = null;
    var reverbWet = null;
    var compressor = null;

    var whiteBuffer = null;
    var pinkBuffer = null;
    var brownBuffer = null;

    var unlocked = false;
    var gestureListenersAttached = false;
    var masterVolume = 0.8;
    var sfxVolume = 1.0;
    var musicVolume = 0.30;
    var muted = false;

    var musicEnabled = true;
    var musicRunning = false;
    var musicTimer = null;
    var chordIndex = 0;
    var phraseRemaining = 0;
    var lastNoteIdx = 5;

    function getAudioContextCtor() {
      if (typeof window === 'undefined') return null;
      return window.AudioContext || window.webkitAudioContext || null;
    }

    function generateNoiseBuffers(audioCtx) {
      var sampleRate = audioCtx.sampleRate || 44100;
      var length = Math.floor(sampleRate * 1.5);

      whiteBuffer = audioCtx.createBuffer(1, length, sampleRate);
      var wData = whiteBuffer.getChannelData(0);
      for (var i = 0; i < length; i++) {
        wData[i] = Math.random() * 2 - 1;
      }

      pinkBuffer = audioCtx.createBuffer(1, length, sampleRate);
      var pData = pinkBuffer.getChannelData(0);
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (var j = 0; j < length; j++) {
        var white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        pData[j] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11, -1, 1);
        b6 = white * 0.115926;
      }

      brownBuffer = audioCtx.createBuffer(1, length, sampleRate);
      var brData = brownBuffer.getChannelData(0);
      var lastOut = 0;
      for (var k = 0; k < length; k++) {
        var w = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.02 * w) / 1.02;
        brData[k] = clamp(lastOut * 3.5, -1, 1);
      }

      // Soft stereo impulse response for ambient piano reverb
      var irLen = Math.floor(sampleRate * 2.4);
      var irBuffer = audioCtx.createBuffer(2, irLen, sampleRate);
      for (var ch = 0; ch < 2; ch++) {
        var chData = irBuffer.getChannelData(ch);
        var lp = 0;
        for (var n = 0; n < irLen; n++) {
          var t = n / irLen;
          var env = Math.pow(1 - t, 2.8);
          var raw = (Math.random() * 2 - 1) * env;
          lp = lp * 0.65 + raw * 0.35;
          chData[n] = lp * 0.55;
        }
      }

      if (typeof audioCtx.createConvolver === 'function') {
        reverbNode = audioCtx.createConvolver();
        reverbNode.buffer = irBuffer;
        reverbWet = audioCtx.createGain();
        reverbWet.gain.value = 0.42;
        reverbNode.connect(reverbWet);
        reverbWet.connect(musicGain);
      }
    }

    function applyVolumes() {
      if (!ctx || !masterGain) return;
      var now = ctx.currentTime;
      var mVol = muted ? 0 : masterVolume;
      masterGain.gain.setTargetAtTime(mVol, now, 0.02);
      if (sfxGain) sfxGain.gain.setTargetAtTime(sfxVolume, now, 0.02);
      if (musicGain) musicGain.gain.setTargetAtTime(musicEnabled ? musicVolume : 0, now, 0.08);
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

      var Ctor = getAudioContextCtor();
      if (!Ctor) return null;

      try {
        ctx = new Ctor();
        masterGain = ctx.createGain();
        sfxGain = ctx.createGain();
        musicGain = ctx.createGain();

        masterGain.gain.value = muted ? 0 : masterVolume;
        sfxGain.gain.value = sfxVolume;
        musicGain.gain.value = musicEnabled ? musicVolume : 0;

        if (typeof ctx.createDynamicsCompressor === 'function') {
          compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -10;
          compressor.knee.value = 18;
          compressor.ratio.value = 6;
          compressor.attack.value = 0.005;
          compressor.release.value = 0.15;
          sfxGain.connect(compressor);
          musicGain.connect(compressor);
          compressor.connect(masterGain);
        } else {
          sfxGain.connect(masterGain);
          musicGain.connect(masterGain);
        }

        masterGain.connect(ctx.destination);
        generateNoiseBuffers(ctx);
        unlocked = true;

        if (musicRunning && musicEnabled && !musicTimer) {
          scheduleNextMusicEvent(900);
        }
        return ctx;
      } catch (_) {
        ctx = null;
        return null;
      }
    }

    function onUserGesture() {
      if (unlocked && ctx && ctx.state === 'running') {
        detachGestureListeners();
        return;
      }
      var audioCtx = ensureContext();
      if (audioCtx && audioCtx.state === 'running') {
        detachGestureListeners();
      }
    }

    function attachGestureListeners() {
      if (gestureListenersAttached || typeof window === 'undefined' || !window.addEventListener) return;
      gestureListenersAttached = true;
      var events = ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click'];
      for (var i = 0; i < events.length; i++) {
        window.addEventListener(events[i], onUserGesture, { passive: true });
      }
    }

    function detachGestureListeners() {
      if (!gestureListenersAttached || typeof window === 'undefined' || !window.removeEventListener) return;
      gestureListenersAttached = false;
      var events = ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click'];
      for (var i = 0; i < events.length; i++) {
        window.removeEventListener(events[i], onUserGesture);
      }
    }

    attachGestureListeners();

    function readyForSfx() {
      if (muted || masterVolume <= 0.001 || sfxVolume <= 0.001) return null;
      var audioCtx = ensureContext();
      if (!audioCtx || audioCtx.state === 'closed') return null;
      return audioCtx;
    }

    function playNoiseBurst(audioCtx, opts) {
      var buffer = opts.noise === 'brown' ? brownBuffer : opts.noise === 'pink' ? pinkBuffer : whiteBuffer;
      if (!buffer) return;
      var now = audioCtx.currentTime + (opts.delay || 0);
      var dur = opts.duration || 0.1;

      var src = audioCtx.createBufferSource();
      src.buffer = buffer;
      var maxStart = Math.max(0, buffer.duration - dur - 0.05);
      var offset = maxStart > 0 ? Math.random() * maxStart : 0;

      var filter = audioCtx.createBiquadFilter();
      filter.type = opts.filterType || 'bandpass';
      filter.frequency.setValueAtTime(opts.freqStart || 1000, now);
      if (opts.freqEnd && opts.freqEnd !== opts.freqStart) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), now + dur);
      }
      if (opts.q !== undefined) filter.Q.setValueAtTime(opts.q, now);

      var gain = audioCtx.createGain();
      var peak = opts.gain !== undefined ? opts.gain : 0.25;
      var attack = opts.attack !== undefined ? opts.attack : 0.006;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(opts.dest || sfxGain);

      src.start(now, offset, dur + 0.02);
      src.stop(now + dur + 0.03);
    }

    function playTone(audioCtx, opts) {
      var now = audioCtx.currentTime + (opts.delay || 0);
      var dur = opts.duration || 0.1;

      var osc = audioCtx.createOscillator();
      osc.type = opts.type || 'sine';
      osc.frequency.setValueAtTime(Math.max(20, opts.freqStart || 220), now);
      if (opts.freqEnd && opts.freqEnd !== opts.freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), now + dur);
      }

      var gain = audioCtx.createGain();
      var peak = opts.gain !== undefined ? opts.gain : 0.2;
      var attack = opts.attack !== undefined ? opts.attack : 0.005;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      var out = gain;
      if (opts.filterFreq) {
        var lp = audioCtx.createBiquadFilter();
        lp.type = opts.filterType || 'lowpass';
        lp.frequency.setValueAtTime(opts.filterFreq, now);
        osc.connect(lp);
        lp.connect(gain);
      } else {
        osc.connect(gain);
      }
      out.connect(opts.dest || sfxGain);

      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    // Material-aware synthesizer core used by step/dig/break/place
    function triggerMaterialSound(material, mode) {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;

      var mat = normalizeMaterial(material);
      var pitch = randRange(0.88, 1.14);
      var scale = mode === 'step' ? 0.62 : mode === 'dig' ? 0.85 : mode === 'place' ? 0.95 : 1.18;
      var durMul = mode === 'step' ? 0.78 : mode === 'dig' ? 0.85 : mode === 'place' ? 0.9 : 1.15;

      try {
        if (mat === 'grass') {
          playNoiseBurst(audioCtx, {
            noise: 'pink',
            filterType: 'bandpass',
            freqStart: 620 * pitch,
            freqEnd: 380 * pitch,
            q: 1.4,
            duration: 0.095 * durMul,
            gain: 0.24 * scale
          });
          playTone(audioCtx, {
            type: 'triangle',
            freqStart: 115 * pitch,
            freqEnd: 58 * pitch,
            duration: 0.065 * durMul,
            gain: 0.14 * scale
          });
        } else if (mat === 'stone') {
          playNoiseBurst(audioCtx, {
            noise: 'white',
            filterType: 'bandpass',
            freqStart: 1450 * pitch,
            freqEnd: 900 * pitch,
            q: 2.0,
            duration: 0.075 * durMul,
            gain: 0.22 * scale
          });
          playTone(audioCtx, {
            type: 'triangle',
            freqStart: (mode === 'place' ? 210 : 280) * pitch,
            freqEnd: 95 * pitch,
            duration: 0.06 * durMul,
            gain: 0.20 * scale
          });
          if (mode === 'dig' || mode === 'break') {
            playTone(audioCtx, {
              type: 'sine',
              freqStart: 1680 * pitch,
              freqEnd: 1100 * pitch,
              duration: 0.045,
              gain: 0.07 * scale
            });
          }
        } else if (mat === 'sand') {
          playNoiseBurst(audioCtx, {
            noise: 'white',
            filterType: 'highpass',
            freqStart: 1900 * pitch,
            freqEnd: 1200 * pitch,
            q: 0.8,
            duration: 0.09 * durMul,
            gain: 0.19 * scale
          });
          playNoiseBurst(audioCtx, {
            noise: 'pink',
            filterType: 'bandpass',
            freqStart: 850 * pitch,
            freqEnd: 520 * pitch,
            q: 1.2,
            duration: 0.08 * durMul,
            gain: 0.12 * scale
          });
        } else if (mat === 'wood') {
          playTone(audioCtx, {
            type: 'triangle',
            freqStart: (mode === 'place' ? 165 : 215) * pitch,
            freqEnd: 108 * pitch,
            duration: 0.085 * durMul,
            gain: 0.28 * scale
          });
          playTone(audioCtx, {
            type: 'sine',
            freqStart: 390 * pitch,
            freqEnd: 260 * pitch,
            duration: 0.055 * durMul,
            gain: 0.10 * scale
          });
          playNoiseBurst(audioCtx, {
            noise: 'pink',
            filterType: 'bandpass',
            freqStart: 780 * pitch,
            freqEnd: 460 * pitch,
            q: 1.8,
            duration: 0.06 * durMul,
            gain: 0.15 * scale
          });
        } else if (mat === 'snow') {
          playNoiseBurst(audioCtx, {
            noise: 'white',
            filterType: 'bandpass',
            freqStart: 2200 * pitch,
            freqEnd: 1400 * pitch,
            q: 1.3,
            duration: 0.085 * durMul,
            gain: 0.18 * scale
          });
          playNoiseBurst(audioCtx, {
            noise: 'pink',
            filterType: 'bandpass',
            freqStart: 1100 * pitch,
            freqEnd: 700 * pitch,
            q: 1.5,
            duration: 0.07 * durMul,
            delay: 0.025,
            gain: 0.12 * scale
          });
        } else if (mat === 'gravel') {
          playNoiseBurst(audioCtx, {
            noise: 'white',
            filterType: 'bandpass',
            freqStart: 1200 * pitch,
            freqEnd: 650 * pitch,
            q: 1.6,
            duration: 0.08 * durMul,
            gain: 0.24 * scale
          });
          playNoiseBurst(audioCtx, {
            noise: 'white',
            filterType: 'bandpass',
            freqStart: 2500 * pitch,
            freqEnd: 1700 * pitch,
            q: 2.2,
            duration: 0.065 * durMul,
            delay: 0.022,
            gain: 0.16 * scale
          });
        } else if (mat === 'water') {
          playNoiseBurst(audioCtx, {
            noise: 'pink',
            filterType: 'bandpass',
            freqStart: 420 * pitch,
            freqEnd: 1150 * pitch,
            q: 2.0,
            duration: 0.12 * durMul,
            gain: 0.22 * scale
          });
          playTone(audioCtx, {
            type: 'sine',
            freqStart: 320 * pitch,
            freqEnd: 680 * pitch,
            duration: 0.075 * durMul,
            delay: 0.015,
            gain: 0.11 * scale
          });
        } else if (mat === 'leaves') {
          playNoiseBurst(audioCtx, {
            noise: 'white',
            filterType: 'bandpass',
            freqStart: 2900 * pitch,
            freqEnd: 1900 * pitch,
            q: 1.4,
            duration: 0.095 * durMul,
            gain: 0.17 * scale
          });
        } else if (mat === 'glass') {
          if (mode === 'break') {
            for (var s = 0; s < 3; s++) {
              playTone(audioCtx, {
                type: 'triangle',
                freqStart: randRange(1800, 3600),
                freqEnd: randRange(900, 1500),
                duration: randRange(0.06, 0.12),
                delay: s * 0.025,
                gain: 0.14 * scale
              });
            }
            playNoiseBurst(audioCtx, {
              noise: 'white',
              filterType: 'highpass',
              freqStart: 3000,
              duration: 0.11,
              gain: 0.20 * scale
            });
          } else {
            playTone(audioCtx, {
              type: 'sine',
              freqStart: 1950 * pitch,
              freqEnd: 1450 * pitch,
              duration: 0.055 * durMul,
              gain: 0.12 * scale
            });
          }
        }
      } catch (_) {}
    }

    function playStep(material) {
      triggerMaterialSound(material, 'step');
    }

    function playDig(material) {
      triggerMaterialSound(material, 'dig');
    }

    function playBreak(material) {
      triggerMaterialSound(material, 'break');
    }

    function playPlace(material) {
      triggerMaterialSound(material, 'place');
    }

    function playPickup() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var base = randRange(500, 660);
        playTone(audioCtx, {
          type: 'sine',
          freqStart: base,
          freqEnd: base * 2.1,
          duration: 0.075,
          attack: 0.004,
          gain: 0.22
        });
        playTone(audioCtx, {
          type: 'triangle',
          freqStart: base * 1.5,
          freqEnd: base * 2.6,
          duration: 0.055,
          delay: 0.015,
          attack: 0.003,
          gain: 0.09
        });
      } catch (_) {}
    }

    function playHurt() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var pitch = randRange(0.9, 1.1);
        playTone(audioCtx, {
          type: 'sawtooth',
          freqStart: 155 * pitch,
          freqEnd: 52 * pitch,
          duration: 0.14,
          filterFreq: 520,
          gain: 0.28
        });
        playNoiseBurst(audioCtx, {
          noise: 'pink',
          filterType: 'bandpass',
          freqStart: 700 * pitch,
          freqEnd: 280 * pitch,
          q: 1.2,
          duration: 0.11,
          gain: 0.24
        });
      } catch (_) {}
    }

    function playHit() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var pitch = randRange(0.92, 1.12);
        playTone(audioCtx, {
          type: 'triangle',
          freqStart: 195 * pitch,
          freqEnd: 68 * pitch,
          duration: 0.095,
          gain: 0.30
        });
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'bandpass',
          freqStart: 1350 * pitch,
          freqEnd: 550 * pitch,
          q: 1.3,
          duration: 0.065,
          gain: 0.22
        });
      } catch (_) {}
    }

    function playEat() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        for (var i = 0; i < 3; i++) {
          var delay = i * 0.075;
          var p = randRange(0.88, 1.15);
          playNoiseBurst(audioCtx, {
            noise: 'white',
            filterType: 'bandpass',
            freqStart: 1100 * p,
            freqEnd: 1750 * p,
            q: 1.8,
            duration: 0.055,
            delay: delay,
            gain: 0.18
          });
          playTone(audioCtx, {
            type: 'triangle',
            freqStart: 160 * p,
            freqEnd: 95 * p,
            duration: 0.045,
            delay: delay,
            gain: 0.10
          });
        }
      } catch (_) {}
    }

    function playSplash() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var p = randRange(0.9, 1.1);
        playNoiseBurst(audioCtx, {
          noise: 'pink',
          filterType: 'bandpass',
          freqStart: 320 * p,
          freqEnd: 1350 * p,
          q: 1.1,
          duration: 0.18,
          gain: 0.30
        });
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'bandpass',
          freqStart: 1600 * p,
          freqEnd: 520 * p,
          q: 1.5,
          duration: 0.24,
          delay: 0.05,
          gain: 0.22
        });
        for (var b = 0; b < 3; b++) {
          var bf = randRange(360, 740);
          playTone(audioCtx, {
            type: 'sine',
            freqStart: bf,
            freqEnd: bf * 1.9,
            duration: 0.065,
            delay: 0.03 + b * 0.045,
            gain: 0.09
          });
        }
      } catch (_) {}
    }

    function playClick() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        playTone(audioCtx, {
          type: 'square',
          freqStart: 920,
          freqEnd: 540,
          duration: 0.025,
          attack: 0.002,
          filterFreq: 2400,
          gain: 0.14
        });
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'highpass',
          freqStart: 2200,
          duration: 0.018,
          attack: 0.001,
          gain: 0.10
        });
      } catch (_) {}
    }

    function playFuse() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var now = audioCtx.currentTime;
        var dur = 0.75;
        if (!whiteBuffer) return;

        var src = audioCtx.createBufferSource();
        src.buffer = whiteBuffer;

        var bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2400, now);
        bp.frequency.exponentialRampToValueAtTime(4600, now + dur);
        bp.Q.setValueAtTime(1.4, now);

        var gain = audioCtx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.28, now + 0.06);
        gain.gain.setValueAtTime(0.25, now + dur * 0.65);
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

        // Subtle crackle AM via fast LFO
        var lfo = audioCtx.createOscillator();
        var lfoGain = audioCtx.createGain();
        lfo.frequency.value = 34;
        lfoGain.gain.value = 0.07;
        lfo.connect(lfoGain);
        lfoGain.connect(gain.gain);

        src.connect(bp);
        bp.connect(gain);
        gain.connect(sfxGain);

        src.start(now, 0, dur + 0.05);
        src.stop(now + dur + 0.06);
        lfo.start(now);
        lfo.stop(now + dur + 0.06);
      } catch (_) {}
    }

    function playExplosion() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        // Sub-bass punch
        playTone(audioCtx, {
          type: 'sine',
          freqStart: 118,
          freqEnd: 24,
          duration: 0.85,
          attack: 0.004,
          gain: 0.58
        });
        playTone(audioCtx, {
          type: 'triangle',
          freqStart: 78,
          freqEnd: 20,
          duration: 0.65,
          attack: 0.006,
          gain: 0.34
        });
        // Deep low-pass explosion rumble
        playNoiseBurst(audioCtx, {
          noise: 'brown',
          filterType: 'lowpass',
          freqStart: 950,
          freqEnd: 95,
          q: 0.9,
          duration: 1.25,
          attack: 0.008,
          gain: 0.58
        });
        // Mid-high initial blast crack
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'bandpass',
          freqStart: 1400,
          freqEnd: 260,
          q: 0.7,
          duration: 0.24,
          attack: 0.003,
          gain: 0.36
        });
      } catch (_) {}
    }

    function playBow() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var p = randRange(0.93, 1.08);
        playTone(audioCtx, {
          type: 'triangle',
          freqStart: 255 * p,
          freqEnd: 125 * p,
          duration: 0.13,
          attack: 0.003,
          gain: 0.24
        });
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'bandpass',
          freqStart: 2100 * p,
          freqEnd: 780 * p,
          q: 1.6,
          duration: 0.12,
          attack: 0.005,
          gain: 0.16
        });
      } catch (_) {}
    }

    function playXpOrb() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var pitch = randRange(0.84, 1.24);
        var base = 1320 * pitch;
        playTone(audioCtx, {
          type: 'sine',
          freqStart: base,
          freqEnd: base * 1.18,
          duration: 0.14,
          attack: 0.003,
          gain: 0.20
        });
        playTone(audioCtx, {
          type: 'triangle',
          freqStart: base * 1.5,
          freqEnd: base * 1.72,
          duration: 0.11,
          delay: 0.012,
          attack: 0.003,
          gain: 0.09
        });
      } catch (_) {}
    }

    function playLevelUp() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
        for (var i = 0; i < notes.length; i++) {
          var delay = i * 0.075;
          var dur = i === notes.length - 1 ? 0.42 : 0.22;
          playTone(audioCtx, {
            type: 'triangle',
            freqStart: notes[i],
            freqEnd: notes[i] * 1.01,
            duration: dur,
            delay: delay,
            attack: 0.008,
            filterFreq: 3200,
            gain: 0.20
          });
          playTone(audioCtx, {
            type: 'sine',
            freqStart: notes[i] * 2,
            freqEnd: notes[i] * 2,
            duration: dur * 0.8,
            delay: delay + 0.01,
            attack: 0.006,
            gain: 0.07
          });
        }
      } catch (_) {}
    }

    function playDoor() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var p = randRange(0.92, 1.08);
        // Wooden latch click
        playTone(audioCtx, {
          type: 'square',
          freqStart: 480 * p,
          freqEnd: 240 * p,
          duration: 0.03,
          attack: 0.002,
          filterFreq: 1400,
          gain: 0.14
        });
        // Resonant wooden hinge creak + thud
        playTone(audioCtx, {
          type: 'triangle',
          freqStart: 195 * p,
          freqEnd: 112 * p,
          duration: 0.14,
          delay: 0.018,
          attack: 0.008,
          filterFreq: 720,
          gain: 0.25
        });
        playNoiseBurst(audioCtx, {
          noise: 'pink',
          filterType: 'bandpass',
          freqStart: 620 * p,
          freqEnd: 340 * p,
          q: 2.2,
          duration: 0.11,
          delay: 0.015,
          gain: 0.16
        });
      } catch (_) {}
    }

    function playFizz() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var p = randRange(0.90, 1.12);
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'bandpass',
          freqStart: 3600 * p,
          freqEnd: 1350 * p,
          q: 1.1,
          duration: 0.34,
          attack: 0.008,
          gain: 0.26
        });
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'highpass',
          freqStart: 2800 * p,
          freqEnd: 1800 * p,
          q: 0.7,
          duration: 0.24,
          delay: 0.04,
          attack: 0.01,
          gain: 0.14
        });
      } catch (_) {}
    }

    function playPortal() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var now = audioCtx.currentTime;
        var dur = 1.15;
        var lp = audioCtx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(220, now);
        lp.frequency.exponentialRampToValueAtTime(1650, now + dur * 0.45);
        lp.frequency.exponentialRampToValueAtTime(260, now + dur);
        lp.Q.setValueAtTime(4.2, now);

        var env = audioCtx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.24, now + 0.25);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        var freqs = [110, 165.4, 221.2];
        for (var i = 0; i < freqs.length; i++) {
          var osc = audioCtx.createOscillator();
          osc.type = i === 0 ? 'sawtooth' : 'triangle';
          osc.frequency.setValueAtTime(freqs[i], now);
          osc.frequency.exponentialRampToValueAtTime(freqs[i] * (i === 1 ? 1.12 : 0.94), now + dur);
          osc.connect(lp);
          osc.start(now);
          osc.stop(now + dur + 0.04);
        }

        lp.connect(env);
        env.connect(sfxGain);

        playNoiseBurst(audioCtx, {
          noise: 'pink',
          filterType: 'bandpass',
          freqStart: 320,
          freqEnd: 1200,
          q: 1.8,
          duration: 0.95,
          attack: 0.22,
          gain: 0.14
        });
      } catch (_) {}
    }

    function playFlint() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var p = randRange(0.92, 1.12);
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'highpass',
          freqStart: 3200 * p,
          freqEnd: 2200 * p,
          q: 1.0,
          duration: 0.065,
          attack: 0.002,
          gain: 0.26
        });
        playTone(audioCtx, {
          type: 'triangle',
          freqStart: 2950 * p,
          freqEnd: 1700 * p,
          duration: 0.045,
          attack: 0.001,
          gain: 0.18
        });
        playTone(audioCtx, {
          type: 'sine',
          freqStart: 4200 * p,
          freqEnd: 2400 * p,
          duration: 0.055,
          delay: 0.015,
          attack: 0.002,
          gain: 0.12
        });
      } catch (_) {}
    }

    function playBowRelease() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var p = randRange(0.92, 1.10);
        // Taut string twang
        playTone(audioCtx, {
          type: 'triangle',
          freqStart: 320 * p,
          freqEnd: 128 * p,
          duration: 0.14,
          attack: 0.002,
          gain: 0.28
        });
        playTone(audioCtx, {
          type: 'sine',
          freqStart: 540 * p,
          freqEnd: 210 * p,
          duration: 0.075,
          attack: 0.002,
          gain: 0.12
        });
        // Air whoosh
        playNoiseBurst(audioCtx, {
          noise: 'white',
          filterType: 'bandpass',
          freqStart: 2450 * p,
          freqEnd: 820 * p,
          q: 1.5,
          duration: 0.14,
          delay: 0.01,
          attack: 0.004,
          gain: 0.19
        });
      } catch (_) {}
    }

    function playSleep() {
      var audioCtx = readyForSfx();
      if (!audioCtx) return;
      try {
        var notes = [392.00, 329.63, 261.63]; // G4 -> E4 -> C4 warm descending lullaby
        for (var i = 0; i < notes.length; i++) {
          var delay = i * 0.16;
          playTone(audioCtx, {
            type: 'sine',
            freqStart: notes[i],
            freqEnd: notes[i] * 0.995,
            duration: 0.85,
            delay: delay,
            attack: 0.08,
            filterFreq: 1100,
            gain: 0.16
          });
          playTone(audioCtx, {
            type: 'triangle',
            freqStart: notes[i] * 0.5,
            freqEnd: notes[i] * 0.5,
            duration: 0.9,
            delay: delay,
            attack: 0.1,
            filterFreq: 600,
            gain: 0.08
          });
        }
      } catch (_) {}
    }

    // Generative Minecraft-inspired ambient Rhodes/piano note
    function playAmbientPianoNote(audioCtx, freq, velocity, duration, delay) {
      var now = audioCtx.currentTime + (delay || 0);
      var dur = duration || 4.2;

      var lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(2600, freq * 5.2), now);
      lp.frequency.exponentialRampToValueAtTime(Math.max(360, freq * 1.8), now + dur * 0.7);

      var env = audioCtx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(velocity, now + 0.035);
      env.gain.exponentialRampToValueAtTime(velocity * 0.42, now + 0.45);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      // Warm fundamental sine
      var osc1 = audioCtx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(freq, now);

      // Soft 2nd harmonic Rhodes body
      var osc2 = audioCtx.createOscillator();
      var g2 = audioCtx.createGain();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(freq * 2, now);
      g2.gain.setValueAtTime(0.18, now);
      g2.gain.exponentialRampToValueAtTime(0.015, now + Math.min(1.6, dur * 0.5));

      // Delicate bell-like attack shimmer (3rd harmonic)
      var osc3 = audioCtx.createOscillator();
      var g3 = audioCtx.createGain();
      osc3.type = 'sine';
      osc3.frequency.setValueAtTime(freq * 3, now);
      g3.gain.setValueAtTime(0.05, now);
      g3.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);

      osc1.connect(lp);
      osc2.connect(g2);
      g2.connect(lp);
      osc3.connect(g3);
      g3.connect(lp);

      lp.connect(env);
      env.connect(musicGain);
      if (reverbNode) env.connect(reverbNode);

      osc1.start(now);
      osc2.start(now);
      osc3.start(now);
      osc1.stop(now + dur + 0.05);
      osc2.stop(now + dur + 0.05);
      osc3.stop(now + dur + 0.05);
    }

    function playAmbientPad(audioCtx, chord) {
      var now = audioCtx.currentTime;
      var dur = 7.5;
      for (var i = 0; i < Math.min(3, chord.length); i++) {
        var freq = MUSIC_NOTES[chord[i]];
        var osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);

        var env = audioCtx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.045, now + 2.2);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        osc.connect(env);
        env.connect(musicGain);
        if (reverbNode) env.connect(reverbNode);

        osc.start(now);
        osc.stop(now + dur + 0.05);
      }
    }

    function scheduleNextMusicEvent(ms) {
      if (musicTimer) {
        clearTimeout(musicTimer);
        musicTimer = null;
      }
      if (!musicRunning || !musicEnabled) return;
      musicTimer = setTimeout(runMusicTick, ms);
      if (musicTimer && typeof musicTimer.unref === 'function') {
        musicTimer.unref();
      }
    }

    function runMusicTick() {
      musicTimer = null;
      if (!musicRunning || !musicEnabled) return;

      if (!ctx || ctx.state !== 'running' || muted || masterVolume <= 0.001) {
        scheduleNextMusicEvent(3000);
        return;
      }

      try {
        if (phraseRemaining <= 0) {
          chordIndex = (chordIndex + 1 + Math.floor(Math.random() * 2)) % MUSIC_CHORDS.length;
          phraseRemaining = 3 + Math.floor(Math.random() * 4);
          var chord = MUSIC_CHORDS[chordIndex];
          // Soft bass root + occasional warm pad swell
          playAmbientPianoNote(ctx, MUSIC_NOTES[chord[0]], 0.14, 5.4, 0);
          if (Math.random() < 0.6) {
            playAmbientPad(ctx, chord);
          }
          var topNote = MUSIC_NOTES[chord[chord.length - 1]];
          playAmbientPianoNote(ctx, topNote, 0.12, 4.6, randRange(0.45, 0.95));
          lastNoteIdx = chord[chord.length - 1];
          scheduleNextMusicEvent(Math.floor(randRange(2600, 4800)));
          return;
        }

        phraseRemaining--;
        // Gentle stepwise or pentatonic leap melody note
        var step = pickRandom([-2, -1, 1, 2, 3, -3]);
        var nextIdx = clamp(lastNoteIdx + step, 3, MUSIC_NOTES.length - 1);
        lastNoteIdx = nextIdx;
        var vel = randRange(0.09, 0.16);
        var dur = randRange(3.4, 5.2);
        playAmbientPianoNote(ctx, MUSIC_NOTES[nextIdx], vel, dur, 0);

        // Occasional delicate 2-note grace pair
        if (Math.random() < 0.35) {
          var harmonyIdx = clamp(nextIdx + pickRandom([2, 3, -2]), 2, MUSIC_NOTES.length - 1);
          playAmbientPianoNote(ctx, MUSIC_NOTES[harmonyIdx], vel * 0.72, dur * 0.9, randRange(0.55, 1.1));
        }

        // Leave restful silence after each short phrase
        var nextDelay = phraseRemaining === 0
          ? Math.floor(randRange(6500, 12500))
          : Math.floor(randRange(2100, 4600));
        scheduleNextMusicEvent(nextDelay);
      } catch (_) {
        scheduleNextMusicEvent(5000);
      }
    }

    function startMusic() {
      musicRunning = true;
      if (!musicEnabled) return;
      if (ctx && ctx.state === 'running' && !musicTimer) {
        scheduleNextMusicEvent(600);
      } else if (!musicTimer) {
        scheduleNextMusicEvent(2500);
      }
    }

    function stopMusic() {
      musicRunning = false;
      if (musicTimer) {
        clearTimeout(musicTimer);
        musicTimer = null;
      }
    }

    function setMusicEnabled(enabled) {
      musicEnabled = !!enabled;
      applyVolumes();
      if (!musicEnabled) {
        if (musicTimer) {
          clearTimeout(musicTimer);
          musicTimer = null;
        }
      } else if (musicRunning && !musicTimer) {
        scheduleNextMusicEvent(800);
      }
    }

    function setMasterVolume(vol) {
      if (typeof vol !== 'number' || !isFinite(vol)) return;
      masterVolume = clamp(vol, 0, 1);
      applyVolumes();
    }

    function setSfxVolume(vol) {
      if (typeof vol !== 'number' || !isFinite(vol)) return;
      sfxVolume = clamp(vol, 0, 1);
      applyVolumes();
    }

    function setMusicVolume(vol) {
      if (typeof vol !== 'number' || !isFinite(vol)) return;
      musicVolume = clamp(vol, 0, 1);
      applyVolumes();
    }

    function setMuted(isMuted) {
      muted = !!isMuted;
      applyVolumes();
    }

    return {
      unlock: ensureContext,
      resume: ensureContext,
      playStep: playStep,
      playDig: playDig,
      playBreak: playBreak,
      playPlace: playPlace,
      playPickup: playPickup,
      playHurt: playHurt,
      playHit: playHit,
      playEat: playEat,
      playSplash: playSplash,
      playClick: playClick,
      playFuse: playFuse,
      playExplosion: playExplosion,
      playBow: playBow,
      playXpOrb: playXpOrb,
      playLevelUp: playLevelUp,
      playDoor: playDoor,
      playFizz: playFizz,
      playPortal: playPortal,
      playFlint: playFlint,
      playBowRelease: playBowRelease,
      playSleep: playSleep,
      startMusic: startMusic,
      stopMusic: stopMusic,
      setMusicEnabled: setMusicEnabled,
      isMusicEnabled: function () { return musicEnabled; },
      setMasterVolume: setMasterVolume,
      getMasterVolume: function () { return masterVolume; },
      setSfxVolume: setSfxVolume,
      setMusicVolume: setMusicVolume,
      setMuted: setMuted,
      isMuted: function () { return muted; }
    };
  }

  // Expose MC.Audio so callers can use BOTH MC.Audio.playX() directly AND new MC.Audio()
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
