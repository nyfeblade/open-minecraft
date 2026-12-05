(function (MC) {
  'use strict';

  var SQRT2 = Math.SQRT2;
  var INV_SQRT2 = Math.SQRT1_2;

  // 8 unit-length 2D gradient directions (flat pairs for zero-allocation lookup)
  var GRAD2_X = new Float64Array([1, -1, 0, 0, INV_SQRT2, -INV_SQRT2, INV_SQRT2, -INV_SQRT2]);
  var GRAD2_Y = new Float64Array([0, 0, 1, -1, INV_SQRT2, INV_SQRT2, -INV_SQRT2, -INV_SQRT2]);

  // 16 entries wrapping Perlin's 12 3D edge-center gradients for bitmask (& 15) indexing
  var GRAD3_X = new Float64Array([1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, -1, 0, 0]);
  var GRAD3_Y = new Float64Array([1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, 1, -1, -1]);
  var GRAD3_Z = new Float64Array([0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 0, 1, -1]);

  function normalizeSeed(raw) {
    if (typeof raw === 'number' && isFinite(raw)) {
      return raw | 0;
    }
    if (raw === null || raw === undefined) {
      return 1337;
    }
    var str = String(raw).trim();
    if (str.length === 0) {
      return 1337;
    }
    if (/^-?\d+$/.test(str)) {
      var parsed = Number(str);
      if (isFinite(parsed)) {
        return parsed | 0;
      }
    }
    // FNV-1a 32-bit hash with Murmur3 finalizer mix (canonical signed 32-bit int)
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h | 0;
  }

  function stringToSeed(input) {
    return normalizeSeed(input);
  }

  function mulberry32(seed) {
    var a = (typeof seed === 'number' ? (seed | 0) : normalizeSeed(seed)) >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash2D(x, z, seed) {
    var h = (seed | 0) ^ Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function hash3D(x, y, z, seed) {
    var h = (seed | 0) ^
      Math.imul(x | 0, 0x27d4eb2d) ^
      Math.imul(y | 0, 0x165667b1) ^
      Math.imul(z | 0, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function Perlin(seed) {
    this.seed = normalizeSeed(seed);
    var perm = new Uint8Array(512);
    var base = new Uint8Array(256);
    var i;
    for (i = 0; i < 256; i++) {
      base[i] = i;
    }
    var rand = mulberry32(this.seed);
    for (i = 255; i > 0; i--) {
      var j = (rand() * (i + 1)) | 0;
      var tmp = base[i];
      base[i] = base[j];
      base[j] = tmp;
    }
    for (i = 0; i < 512; i++) {
      perm[i] = base[i & 255];
    }
    this.perm = perm;
  }

  Perlin.prototype.noise2D = function (x, z) {
    var perm = this.perm;
    var xi = Math.floor(x);
    var zi = Math.floor(z);
    var xf = x - xi;
    var zf = z - zi;

    var X = xi & 255;
    var Z = zi & 255;

    var u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    var v = zf * zf * zf * (zf * (zf * 6 - 15) + 10);

    var aa = perm[perm[X] + Z] & 7;
    var ab = perm[perm[X] + Z + 1] & 7;
    var ba = perm[perm[X + 1] + Z] & 7;
    var bb = perm[perm[X + 1] + Z + 1] & 7;

    var gAA = GRAD2_X[aa] * xf + GRAD2_Y[aa] * zf;
    var gBA = GRAD2_X[ba] * (xf - 1) + GRAD2_Y[ba] * zf;
    var gAB = GRAD2_X[ab] * xf + GRAD2_Y[ab] * (zf - 1);
    var gBB = GRAD2_X[bb] * (xf - 1) + GRAD2_Y[bb] * (zf - 1);

    var x1 = gAA + u * (gBA - gAA);
    var x2 = gAB + u * (gBB - gAB);
    var val = (x1 + v * (x2 - x1)) * SQRT2;
    return val > 1 ? 1 : (val < -1 ? -1 : val);
  };

  Perlin.prototype.noise3D = function (x, y, z) {
    var perm = this.perm;
    var xi = Math.floor(x);
    var yi = Math.floor(y);
    var zi = Math.floor(z);
    var xf = x - xi;
    var yf = y - yi;
    var zf = z - zi;

    var X = xi & 255;
    var Y = yi & 255;
    var Z = zi & 255;

    var u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    var v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    var w = zf * zf * zf * (zf * (zf * 6 - 15) + 10);

    var A = perm[X] + Y;
    var AA = perm[A] + Z;
    var AB = perm[A + 1] + Z;
    var B = perm[X + 1] + Y;
    var BA = perm[B] + Z;
    var BB = perm[B + 1] + Z;

    var h000 = perm[AA] & 15;
    var h100 = perm[BA] & 15;
    var h010 = perm[AB] & 15;
    var h110 = perm[BB] & 15;
    var h001 = perm[AA + 1] & 15;
    var h101 = perm[BA + 1] & 15;
    var h011 = perm[AB + 1] & 15;
    var h111 = perm[BB + 1] & 15;

    var xf1 = xf - 1;
    var yf1 = yf - 1;
    var zf1 = zf - 1;

    var g000 = GRAD3_X[h000] * xf + GRAD3_Y[h000] * yf + GRAD3_Z[h000] * zf;
    var g100 = GRAD3_X[h100] * xf1 + GRAD3_Y[h100] * yf + GRAD3_Z[h100] * zf;
    var g010 = GRAD3_X[h010] * xf + GRAD3_Y[h010] * yf1 + GRAD3_Z[h010] * zf;
    var g110 = GRAD3_X[h110] * xf1 + GRAD3_Y[h110] * yf1 + GRAD3_Z[h110] * zf;
    var g001 = GRAD3_X[h001] * xf + GRAD3_Y[h001] * yf + GRAD3_Z[h001] * zf1;
    var g101 = GRAD3_X[h101] * xf1 + GRAD3_Y[h101] * yf + GRAD3_Z[h101] * zf1;
    var g011 = GRAD3_X[h011] * xf + GRAD3_Y[h011] * yf1 + GRAD3_Z[h011] * zf1;
    var g111 = GRAD3_X[h111] * xf1 + GRAD3_Y[h111] * yf1 + GRAD3_Z[h111] * zf1;

    var x00 = g000 + u * (g100 - g000);
    var x10 = g010 + u * (g110 - g010);
    var x01 = g001 + u * (g101 - g001);
    var x11 = g011 + u * (g111 - g011);

    var y0 = x00 + v * (x10 - x00);
    var y1 = x01 + v * (x11 - x01);
    var val = y0 + w * (y1 - y0);
    return val > 1 ? 1 : (val < -1 ? -1 : val);
  };

  Perlin.prototype.fbm2D = function (x, z, octaves, lacunarity, gain) {
    var oct = octaves || 4;
    var lac = lacunarity || 2.0;
    var g = gain || 0.5;
    var sum = 0;
    var amp = 1.0;
    var freq = 1.0;
    var maxAmp = 0;
    for (var i = 0; i < oct; i++) {
      sum += this.noise2D(x * freq, z * freq) * amp;
      maxAmp += amp;
      amp *= g;
      freq *= lac;
    }
    return sum / maxAmp;
  };

  Perlin.prototype.fbm3D = function (x, y, z, octaves, lacunarity, gain) {
    var oct = octaves || 3;
    var lac = lacunarity || 2.0;
    var g = gain || 0.5;
    var sum = 0;
    var amp = 1.0;
    var freq = 1.0;
    var maxAmp = 0;
    for (var i = 0; i < oct; i++) {
      sum += this.noise3D(x * freq, y * freq, z * freq) * amp;
      maxAmp += amp;
      amp *= g;
      freq *= lac;
    }
    return sum / maxAmp;
  };

  Perlin.prototype.ridged2D = function (x, z, octaves, lacunarity, gain) {
    var oct = octaves || 4;
    var lac = lacunarity || 2.0;
    var g = gain || 0.5;
    var sum = 0;
    var amp = 1.0;
    var freq = 1.0;
    var maxAmp = 0;
    for (var i = 0; i < oct; i++) {
      var n = 1.0 - Math.abs(this.noise2D(x * freq, z * freq));
      sum += (n * n) * amp;
      maxAmp += amp;
      amp *= g;
      freq *= lac;
    }
    return sum / maxAmp;
  };

  var defaultNoise = new Perlin(1337);

  function createNoiseSet(seed) {
    var baseSeed = normalizeSeed(seed);
    var rand = mulberry32(baseSeed);
    function nextSeed() {
      return (rand() * 4294967296) | 0;
    }
    return {
      seed: baseSeed,
      continentalness: new Perlin(nextSeed()),
      erosion: new Perlin(nextSeed()),
      peaksValleys: new Perlin(nextSeed()),
      temperature: new Perlin(nextSeed()),
      humidity: new Perlin(nextSeed()),
      caves: new Perlin(nextSeed()),
      cavesSecondary: new Perlin(nextSeed()),
      oreVeins: new Perlin(nextSeed()),
      detail: new Perlin(nextSeed())
    };
  }

  MC.Noise = {
    Perlin: Perlin,
    create: function (seed) {
      return new Perlin(seed);
    },
    mulberry32: mulberry32,
    hash2D: hash2D,
    hash3D: hash3D,
    normalizeSeed: normalizeSeed,
    stringToSeed: stringToSeed,
    noise2D: function (x, z) {
      return defaultNoise.noise2D(x, z);
    },
    noise3D: function (x, y, z) {
      return defaultNoise.noise3D(x, y, z);
    },
    fbm2D: function (x, z, octaves, lacunarity, gain) {
      return defaultNoise.fbm2D(x, z, octaves, lacunarity, gain);
    },
    fbm3D: function (x, y, z, octaves, lacunarity, gain) {
      return defaultNoise.fbm3D(x, y, z, octaves, lacunarity, gain);
    },
    ridged2D: function (x, z, octaves, lacunarity, gain) {
      return defaultNoise.ridged2D(x, z, octaves, lacunarity, gain);
    },
    createNoiseSet: createNoiseSet
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
