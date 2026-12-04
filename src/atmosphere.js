(function (MC) {
  'use strict';

  var TWO_PI = Math.PI * 2;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function safeNum(v, fallback) {
    return (typeof v === 'number' && isFinite(v)) ? v : fallback;
  }

  function smoothstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function mix(a, b, t) {
    return a + (b - a) * t;
  }

  function mix3(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t
    ];
  }

  function mulberry32(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function compileProgram(gl, vsSrc, fsSrc) {
    var vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc);
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      gl.deleteShader(vs);
      return null;
    }
    var fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }

  // =========================================================================
  // 1. Block-Breaking Crack Stages (0..9) + WebGL2 Overlay Helper
  // =========================================================================

  var CRACK_STAGE_COUNT = 10;

  // 10 progressive jagged fracture segments (each stage adds new pixels on top of previous stages)
  var CRACK_PATHS = [
    // Stage 0: subtle central fracture
    [[7, 7], [8, 7], [8, 8], [7, 8], [9, 8]],
    // Stage 1: first short cracks radiating out
    [[6, 7], [6, 6], [9, 7], [10, 7], [7, 9], [6, 9], [8, 9]],
    // Stage 2: diagonal branches
    [[5, 6], [5, 5], [10, 6], [11, 6], [10, 9], [11, 10], [6, 10], [5, 10]],
    // Stage 3: deeper fracture arms
    [[4, 5], [4, 4], [11, 5], [12, 4], [11, 11], [12, 11], [5, 11], [4, 12], [8, 6], [8, 5]],
    // Stage 4: reaching toward borders + secondary forks
    [[3, 4], [2, 3], [12, 3], [13, 3], [12, 12], [13, 13], [3, 12], [2, 13], [8, 4], [7, 3], [9, 10], [9, 11], [5, 8], [4, 8]],
    // Stage 5: cross-fractures & edge cracks
    [[1, 3], [1, 2], [13, 2], [14, 1], [14, 13], [14, 14], [2, 14], [1, 14], [7, 2], [6, 1], [9, 12], [10, 13], [3, 8], [2, 7], [11, 8], [12, 8]],
    // Stage 6: spiderweb sub-branches
    [[0, 2], [14, 2], [15, 1], [15, 14], [0, 14], [6, 0], [10, 14], [11, 15], [1, 7], [0, 6], [13, 8], [14, 9], [4, 6], [10, 4], [10, 11], [5, 13], [3, 10], [12, 6]],
    // Stage 7: widening central shatter & dense web
    [[6, 8], [9, 6], [7, 6], [9, 9], [5, 7], [10, 8], [7, 10], [8, 10], [4, 3], [11, 3], [13, 11], [3, 13], [2, 5], [13, 5], [13, 10], [2, 11], [8, 2], [8, 13], [6, 4], [10, 12]],
    // Stage 8: heavy fracturing across all quadrants
    [[3, 2], [4, 1], [12, 1], [11, 2], [14, 5], [15, 6], [15, 10], [14, 11], [12, 14], [13, 15], [4, 14], [3, 15], [1, 10], [0, 10], [1, 5], [0, 4], [6, 5], [9, 5], [6, 11], [11, 9], [5, 9], [11, 7], [7, 4], [7, 12]],
    // Stage 9: imminent shatter (dense dark voids + crisp edge fractures)
    [[2, 1], [3, 0], [5, 2], [9, 1], [10, 0], [13, 0], [15, 3], [14, 4], [14, 7], [15, 8], [14, 12], [15, 12], [12, 15], [8, 15], [6, 14], [5, 15], [1, 15], [0, 12], [1, 12], [0, 8], [2, 9], [3, 6], [5, 4], [10, 5], [12, 7], [12, 10], [8, 11], [6, 12]]
  ];

  var _cachedCrackTextures = null;

  function getCrackStage(breakProgress) {
    if (typeof breakProgress !== 'number' || !isFinite(breakProgress) || breakProgress < 0) {
      return -1;
    }
    if (breakProgress >= 1.0) return 9;
    return clamp(Math.floor(breakProgress * CRACK_STAGE_COUNT), 0, CRACK_STAGE_COUNT - 1);
  }

  function generateCrackTextures() {
    if (_cachedCrackTextures) return _cachedCrackTextures;
    var stages = new Array(CRACK_STAGE_COUNT);

    for (var s = 0; s < CRACK_STAGE_COUNT; s++) {
      var data = new Uint8Array(16 * 16 * 4);
      var occupied = new Uint8Array(256);

      // Accumulate all fracture paths up to stage s
      for (var k = 0; k <= s; k++) {
        var pts = CRACK_PATHS[k];
        var depthShade = k <= Math.max(0, s - 4) ? 10 : 22;
        var alpha = clamp(165 + s * 9 + (k <= s - 3 ? 20 : 0), 165, 248);

        for (var p = 0; p < pts.length; p++) {
          var x = pts[p][0] & 15;
          var y = pts[p][1] & 15;
          var idx = (y << 4) | x;
          occupied[idx] = 1;
          var o = idx * 4;
          data[o]     = depthShade;
          data[o + 1] = depthShade;
          data[o + 2] = depthShade + 2;
          data[o + 3] = alpha;
        }
      }

      // Add subtle light bevel highlights adjacent to deep cracks for Minecraft pixel-art crispness
      for (var y2 = 0; y2 < 16; y2++) {
        for (var x2 = 0; x2 < 16; x2++) {
          var i2 = (y2 << 4) | x2;
          if (!occupied[i2]) continue;
          if (x2 + 1 < 16 && y2 + 1 < 16) {
            var diag = ((y2 + 1) << 4) | (x2 + 1);
            if (!occupied[diag] && ((x2 * 7 + y2 * 13) & 3) === 0) {
              var doff = diag * 4;
              if (data[doff + 3] === 0) {
                data[doff]     = 72;
                data[doff + 1] = 72;
                data[doff + 2] = 76;
                data[doff + 3] = clamp(70 + s * 8, 70, 145);
              }
            }
          }
        }
      }

      var pixelCount = 0;
      var darkPixelCount = 0;
      for (var n = 0; n < 256; n++) {
        if (occupied[n]) darkPixelCount++;
        if (data[n * 4 + 3] > 0) pixelCount++;
      }

      stages[s] = {
        stage: s,
        name: 'destroy_stage_' + s,
        width: 16,
        height: 16,
        data: data,
        darkPixelCount: darkPixelCount,
        pixelCount: pixelCount
      };
    }

    _cachedCrackTextures = stages;
    return stages;
  }

  function createCrackAtlasCanvas() {
    if (typeof document === 'undefined' || !document.createElement) return null;
    var stages = generateCrackTextures();
    var canvas = document.createElement('canvas');
    canvas.width = 16 * CRACK_STAGE_COUNT;
    canvas.height = 16;
    var ctx = canvas.getContext('2d');
    if (!ctx) return null;

    for (var s = 0; s < CRACK_STAGE_COUNT; s++) {
      var img = ctx.createImageData(16, 16);
      img.data.set(stages[s].data);
      ctx.putImageData(img, s * 16, 0);
    }
    return canvas;
  }

  var CRACK_VS = [
    '#version 300 es',
    'precision highp float;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in vec2 aUV;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uBlockPos;',
    'uniform vec3 uBoxMin;',
    'uniform vec3 uBoxSize;',
    'out vec2 vUV;',
    'void main() {',
    '  vec3 local = uBoxMin + aPos * uBoxSize;',
    '  vec3 worldPos = uBlockPos + local;',
    '  vUV = aUV;',
    '  gl_Position = uViewProj * vec4(worldPos, 1.0);',
    '}'
  ].join('\n');

  var CRACK_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp sampler2DArray;',
    'in vec2 vUV;',
    'uniform sampler2DArray uCrackTex;',
    'uniform float uStage;',
    'out vec4 fragColor;',
    'void main() {',
    '  vec4 tex = texture(uCrackTex, vec3(vUV, uStage));',
    '  if (tex.a < 0.05) discard;',
    '  fragColor = tex;',
    '}'
  ].join('\n');

  // Unit cube [0..1] with per-face UVs (36 verts)
  var UNIT_CRACK_CUBE = new Float32Array([
    // +Z
    0, 0, 1, 0, 1,  1, 0, 1, 1, 1,  1, 1, 1, 1, 0,
    0, 0, 1, 0, 1,  1, 1, 1, 1, 0,  0, 1, 1, 0, 0,
    // -Z
    1, 0, 0, 0, 1,  0, 0, 0, 1, 1,  0, 1, 0, 1, 0,
    1, 0, 0, 0, 1,  0, 1, 0, 1, 0,  1, 1, 0, 0, 0,
    // +X
    1, 0, 1, 0, 1,  1, 0, 0, 1, 1,  1, 1, 0, 1, 0,
    1, 0, 1, 0, 1,  1, 1, 0, 1, 0,  1, 1, 1, 0, 0,
    // -X
    0, 0, 0, 0, 1,  0, 0, 1, 1, 1,  0, 1, 1, 1, 0,
    0, 0, 0, 0, 1,  0, 1, 1, 1, 0,  0, 1, 0, 0, 0,
    // +Y
    0, 1, 1, 0, 1,  1, 1, 1, 1, 1,  1, 1, 0, 1, 0,
    0, 1, 1, 0, 1,  1, 1, 0, 1, 0,  0, 1, 0, 0, 0,
    // -Y
    0, 0, 0, 0, 1,  1, 0, 0, 1, 1,  1, 0, 1, 1, 0,
    0, 0, 0, 0, 1,  1, 0, 1, 1, 0,  0, 0, 1, 0, 0
  ]);

  function createCrackTextureArray(gl) {
    if (!gl) return null;
    var stages = generateCrackTextures();
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 16, 16, CRACK_STAGE_COUNT);
    for (var s = 0; s < CRACK_STAGE_COUNT; s++) {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, s, 16, 16, 1, gl.RGBA, gl.UNSIGNED_BYTE, stages[s].data);
    }
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return tex;
  }

  var _crackGlCache = null;

  function renderBlockCrack(gl, viewProj, bx, by, bz, breakProgressOrStage, subBoxes) {
    if (!gl || !viewProj) return false;
    if (typeof breakProgressOrStage !== 'number' || isNaN(breakProgressOrStage) || breakProgressOrStage < 0) {
      return false;
    }
    // Integer values 0..9 represent discrete crack stages (matching renderer.js state.crackStage);
    // fractional values in (0, 1) represent normalized break progress.
    var stage = (Number.isInteger(breakProgressOrStage) && breakProgressOrStage >= 0 && breakProgressOrStage <= 9)
      ? breakProgressOrStage
      : getCrackStage(breakProgressOrStage);
    if (stage < 0) return false;

    if (!_crackGlCache || _crackGlCache.gl !== gl) {
      var prog = compileProgram(gl, CRACK_VS, CRACK_FS);
      if (!prog) return false;
      var tex = createCrackTextureArray(gl);
      var vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      var vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, UNIT_CRACK_CUBE, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
      gl.bindVertexArray(null);
      _crackGlCache = {
        gl: gl,
        prog: prog,
        tex: tex,
        vao: vao,
        uViewProj: gl.getUniformLocation(prog, 'uViewProj'),
        uBlockPos: gl.getUniformLocation(prog, 'uBlockPos'),
        uBoxMin: gl.getUniformLocation(prog, 'uBoxMin'),
        uBoxSize: gl.getUniformLocation(prog, 'uBoxSize'),
        uCrackTex: gl.getUniformLocation(prog, 'uCrackTex'),
        uStage: gl.getUniformLocation(prog, 'uStage')
      };
    }

    var c = _crackGlCache;
    var boxes = (Array.isArray(subBoxes) && subBoxes.length > 0) ? subBoxes : [[0, 0, 0, 1, 1, 1]];

    gl.useProgram(c.prog);
    gl.bindVertexArray(c.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, c.tex);
    gl.uniform1i(c.uCrackTex, 0);
    gl.uniformMatrix4fv(c.uViewProj, false, viewProj);
    gl.uniform3f(c.uBlockPos, Math.floor(bx), Math.floor(by), Math.floor(bz));
    gl.uniform1f(c.uStage, stage);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-1.0, -1.0);

    var pad = 0.004;
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      gl.uniform3f(c.uBoxMin, b[0] - pad, b[1] - pad, b[2] - pad);
      gl.uniform3f(c.uBoxSize, (b[3] - b[0]) + pad * 2, (b[4] - b[1]) + pad * 2, (b[5] - b[2]) + pad * 2);
      gl.drawArrays(gl.TRIANGLES, 0, 36);
    }

    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthMask(true);
    gl.bindVertexArray(null);
    return true;
  }

  // =========================================================================
  // 2. Biome Color Blending Helper
  // =========================================================================

  var BIOME_PALETTES = {
    plains:           { id: 2,  name: 'Plains',           grass: [0.569, 0.741, 0.349], foliage: [0.467, 0.671, 0.184], water: [0.247, 0.463, 0.894] },
    forest:           { id: 3,  name: 'Forest',           grass: [0.475, 0.753, 0.353], foliage: [0.349, 0.682, 0.188], water: [0.247, 0.463, 0.894] },
    birch_forest:     { id: 4,  name: 'Birch Forest',     grass: [0.533, 0.733, 0.404], foliage: [0.502, 0.655, 0.333], water: [0.247, 0.463, 0.894] },
    taiga:            { id: 5,  name: 'Taiga',            grass: [0.525, 0.718, 0.514], foliage: [0.408, 0.643, 0.424], water: [0.157, 0.439, 0.522] },
    swamp:            { id: 12, name: 'Swamp',            grass: [0.416, 0.439, 0.224], foliage: [0.416, 0.439, 0.224], water: [0.380, 0.482, 0.392] },
    savanna:          { id: 13, name: 'Savanna',          grass: [0.749, 0.718, 0.333], foliage: [0.682, 0.643, 0.165], water: [0.247, 0.463, 0.894] },
    jungle:           { id: 11, name: 'Jungle',           grass: [0.349, 0.788, 0.235], foliage: [0.188, 0.733, 0.043], water: [0.247, 0.463, 0.894] },
    desert:           { id: 6,  name: 'Desert',           grass: [0.749, 0.718, 0.333], foliage: [0.682, 0.643, 0.165], water: [0.247, 0.463, 0.894] },
    snowy:            { id: 7,  name: 'Snowy',            grass: [0.502, 0.706, 0.592], foliage: [0.376, 0.631, 0.482], water: [0.224, 0.220, 0.788] },
    mountains:        { id: 7,  name: 'Mountains',        grass: [0.541, 0.714, 0.537], foliage: [0.427, 0.639, 0.424], water: [0.247, 0.463, 0.894] },
    badlands:         { id: 14, name: 'Badlands',         grass: [0.565, 0.506, 0.302], foliage: [0.620, 0.506, 0.302], water: [0.247, 0.463, 0.894] },
    meadow:           { id: 19, name: 'Meadow',           grass: [0.514, 0.733, 0.427], foliage: [0.388, 0.663, 0.318], water: [0.055, 0.306, 0.753] },
    cherry:           { id: 15, name: 'Cherry Grove',     grass: [0.714, 0.859, 0.380], foliage: [0.969, 0.718, 0.820], water: [0.365, 0.737, 0.820] },
    cherry_grove:     { id: 15, name: 'Cherry Grove',     grass: [0.714, 0.859, 0.380], foliage: [0.969, 0.718, 0.820], water: [0.365, 0.737, 0.820] },
    lush:             { id: 20, name: 'Lush Caves',       grass: [0.451, 0.769, 0.318], foliage: [0.365, 0.722, 0.243], water: [0.263, 0.835, 0.933] },
    mushroom:         { id: 21, name: 'Mushroom Fields',  grass: [0.333, 0.788, 0.247], foliage: [0.169, 0.749, 0.012], water: [0.247, 0.463, 0.894] },
    ocean:            { id: 0,  name: 'Ocean',            grass: [0.557, 0.725, 0.443], foliage: [0.443, 0.655, 0.302], water: [0.247, 0.463, 0.894] },
    beach:            { id: 1,  name: 'Beach',            grass: [0.569, 0.741, 0.349], foliage: [0.467, 0.671, 0.184], water: [0.247, 0.463, 0.894] },
    river:            { id: 8,  name: 'River',            grass: [0.557, 0.725, 0.443], foliage: [0.443, 0.655, 0.302], water: [0.247, 0.463, 0.894] },
    nether:           { id: 9,  name: 'The Nether',       grass: [0.580, 0.680, 0.450], foliage: [0.480, 0.600, 0.380], water: [0.565, 0.349, 0.349] },
    the_end:          { id: 10, name: 'The End',          grass: [0.557, 0.725, 0.443], foliage: [0.443, 0.655, 0.302], water: [0.384, 0.322, 0.608] },
    crimson_forest:   { id: 16, name: 'Crimson Forest',   grass: [0.580, 0.200, 0.220], foliage: [0.640, 0.160, 0.180], water: [0.565, 0.349, 0.349] },
    warped_forest:    { id: 17, name: 'Warped Forest',    grass: [0.160, 0.560, 0.520], foliage: [0.120, 0.620, 0.560], water: [0.220, 0.480, 0.560] },
    soul_sand_valley: { id: 18, name: 'Soul Sand Valley', grass: [0.380, 0.340, 0.320], foliage: [0.380, 0.340, 0.320], water: [0.310, 0.400, 0.460] }
  };

  var BIOME_ID_LOOKUP = {
    0: BIOME_PALETTES.ocean,
    1: BIOME_PALETTES.beach,
    2: BIOME_PALETTES.plains,
    3: BIOME_PALETTES.forest,
    4: BIOME_PALETTES.birch_forest,
    5: BIOME_PALETTES.taiga,
    6: BIOME_PALETTES.desert,
    7: BIOME_PALETTES.snowy,
    8: BIOME_PALETTES.river,
    9: BIOME_PALETTES.nether,
    10: BIOME_PALETTES.the_end,
    11: BIOME_PALETTES.jungle,
    12: BIOME_PALETTES.swamp,
    13: BIOME_PALETTES.savanna,
    14: BIOME_PALETTES.badlands,
    15: BIOME_PALETTES.cherry_grove,
    16: BIOME_PALETTES.crimson_forest,
    17: BIOME_PALETTES.warped_forest,
    18: BIOME_PALETTES.soul_sand_valley,
    19: BIOME_PALETTES.meadow,
    20: BIOME_PALETTES.lush,
    21: BIOME_PALETTES.mushroom
  };

  function resolveBiomePalette(biomeIdOrName) {
    if (typeof biomeIdOrName === 'number') {
      return BIOME_ID_LOOKUP[biomeIdOrName] || BIOME_PALETTES.plains;
    }
    if (typeof biomeIdOrName === 'string') {
      var key = biomeIdOrName.toLowerCase().trim().replace(/[\s-]+/g, '_');
      if (BIOME_PALETTES[key]) return BIOME_PALETTES[key];
      if (key.indexOf('cherry') >= 0) return BIOME_PALETTES.cherry_grove;
      if (key.indexOf('lush') >= 0) return BIOME_PALETTES.lush;
      if (key.indexOf('snow') >= 0 || key.indexOf('ice') >= 0) return BIOME_PALETTES.snowy;
      if (key.indexOf('mushroom') >= 0) return BIOME_PALETTES.mushroom;
      if (key.indexOf('birch') >= 0) return BIOME_PALETTES.birch_forest;
    }
    return BIOME_PALETTES.plains;
  }

  function getBiomeColor(biomeIdOrName, channel) {
    var pal = resolveBiomePalette(biomeIdOrName);
    var ch = (channel === 'foliage' || channel === 'water') ? channel : 'grass';
    var col = pal[ch] || pal.grass;
    return [col[0], col[1], col[2]];
  }

  function sampleBlendedBiomeColor(getBiomeAt, x, z, channel, radius) {
    var ch = (channel === 'foliage' || channel === 'water') ? channel : 'grass';
    var r = Math.max(0, Math.min(8, Math.floor(safeNum(radius, 2))));
    var cx = Math.floor(safeNum(x, 0));
    var cz = Math.floor(safeNum(z, 0));
    var getter = typeof getBiomeAt === 'function' ? getBiomeAt : function () { return 2; };

    var sumR = 0;
    var sumG = 0;
    var sumB = 0;
    var count = 0;

    for (var dz = -r; dz <= r; dz++) {
      for (var dx = -r; dx <= r; dx++) {
        var b = getter(cx + dx, cz + dz);
        var pal = resolveBiomePalette(b);
        var c = pal[ch] || pal.grass;
        sumR += c[0];
        sumG += c[1];
        sumB += c[2];
        count++;
      }
    }

    if (count === 0) return [0.569, 0.741, 0.349];
    return [sumR / count, sumG / count, sumB / count];
  }

  function packRGB555(r, g, b) {
    var ri = clamp(Math.round(r * 31), 0, 31);
    var gi = clamp(Math.round(g * 31), 0, 31);
    var bi = clamp(Math.round(b * 31), 0, 31);
    return (bi << 10) | (gi << 5) | ri;
  }

  // =========================================================================
  // 3. Celestial Sky (Sun, 8-Phase Moon, Starfield) & Drifting 3D Clouds
  // =========================================================================

  var MOON_PHASES = [
    { index: 0, name: 'Full Moon',       illumination: 1.00 },
    { index: 1, name: 'Waning Gibbous',  illumination: 0.75 },
    { index: 2, name: 'Third Quarter',   illumination: 0.50 },
    { index: 3, name: 'Waning Crescent', illumination: 0.25 },
    { index: 4, name: 'New Moon',        illumination: 0.00 },
    { index: 5, name: 'Waxing Crescent', illumination: 0.25 },
    { index: 6, name: 'First Quarter',   illumination: 0.50 },
    { index: 7, name: 'Waxing Gibbous',  illumination: 0.75 }
  ];

  var CLOUD_HEIGHT = 192;
  var CLOUD_THICKNESS = 4.0;
  var CLOUD_CELL_SIZE = 12.0;
  var CLOUD_DRIFT_SPEED = 0.6;

  function getMoonPhase(dayCount) {
    var d = Math.floor(safeNum(dayCount, 0));
    var idx = ((d % 8) + 8) % 8;
    var entry = MOON_PHASES[idx];
    return {
      index: entry.index,
      name: entry.name,
      illumination: entry.illumination,
      phaseAngle: (idx / 8) * TWO_PI
    };
  }

  function generateSunTexture() {
    var data = new Uint8Array(16 * 16 * 4);
    for (var y = 0; y < 16; y++) {
      for (var x = 0; x < 16; x++) {
        var o = ((y << 4) | x) * 4;
        var dx = Math.abs(x - 7.5);
        var dy = Math.abs(y - 7.5);
        var box = Math.max(dx, dy);
        if (box <= 4.5) {
          // Bright crisp Minecraft square sun core
          data[o]     = 255;
          data[o + 1] = 250;
          data[o + 2] = 212;
          data[o + 3] = 255;
        } else if (box <= 6.5) {
          // Warm golden rim
          data[o]     = 255;
          data[o + 1] = 224;
          data[o + 2] = 122;
          data[o + 3] = 220;
        } else {
          // Subtle outer glow
          data[o]     = 255;
          data[o + 1] = 190;
          data[o + 2] = 84;
          data[o + 3] = 68;
        }
      }
    }
    return { width: 16, height: 16, data: data };
  }

  function generateMoonPhaseTexture(phaseIndex) {
    var idx = ((Math.floor(safeNum(phaseIndex, 0)) % 8) + 8) % 8;
    var data = new Uint8Array(16 * 16 * 4);
    var rand = mulberry32(41201);
    var craters = new Float32Array(256);
    for (var c = 0; c < 256; c++) craters[c] = rand();

    // Inner 12x12 pixel square moon (2..13 inclusive)
    for (var y = 2; y <= 13; y++) {
      for (var x = 2; x <= 13; x++) {
        var u = (x - 2) / 11; // 0 (left) .. 1 (right)
        var lit = false;
        if (idx === 0) lit = true;                   // Full Moon
        else if (idx === 1) lit = (u <= 0.78);       // Waning Gibbous
        else if (idx === 2) lit = (u <= 0.50);       // Third Quarter
        else if (idx === 3) lit = (u <= 0.24);       // Waning Crescent
        else if (idx === 4) lit = false;             // New Moon
        else if (idx === 5) lit = (u >= 0.76);       // Waxing Crescent
        else if (idx === 6) lit = (u >= 0.50);       // First Quarter
        else if (idx === 7) lit = (u >= 0.22);       // Waxing Gibbous

        var ci = (y << 4) | x;
        var crater = craters[ci];
        var o = ci * 4;

        if (lit) {
          var shade = crater < 0.24 ? 0.78 : (crater > 0.78 ? 1.0 : 0.91);
          data[o]     = Math.round(230 * shade);
          data[o + 1] = Math.round(238 * shade);
          data[o + 2] = Math.round(255 * shade);
          data[o + 3] = 255;
        } else {
          // Dark shadowed side (barely visible silhouette like Minecraft)
          data[o]     = 24;
          data[o + 1] = 28;
          data[o + 2] = 42;
          data[o + 3] = 175;
        }
      }
    }
    return { phaseIndex: idx, phaseName: MOON_PHASES[idx].name, width: 16, height: 16, data: data };
  }

  function generateStarfield(count, seed) {
    var n = Math.max(1, Math.floor(safeNum(count, 280)));
    var rand = mulberry32(safeNum(seed, 10842));
    var stars = new Array(n);
    for (var i = 0; i < n; i++) {
      // Uniform upper-hemisphere distribution
      var u = rand();
      var v = rand();
      var theta = u * TWO_PI;
      var y = 0.06 + v * 0.94;
      var r = Math.sqrt(Math.max(0, 1 - y * y));
      var x = Math.cos(theta) * r;
      var z = Math.sin(theta) * r;
      var warm = rand();
      stars[i] = {
        x: x,
        y: y,
        z: z,
        size: 0.75 + rand() * 1.45,
        brightness: 0.45 + rand() * 0.55,
        phase: rand() * TWO_PI,
        speed: 1.2 + rand() * 2.8,
        color: warm > 0.65 ? [1.0, 0.95, 0.84] : [0.82, 0.90, 1.0]
      };
    }
    return stars;
  }

  // Matches OpenVoxel dayTime convention: 0.0=sunrise, 0.25=noon, 0.5=sunset, 0.75=midnight
  function getCelestialState(timeOfDay, dayCount, rainFactor) {
    var t = ((safeNum(timeOfDay, 0.25) % 1) + 1) % 1;
    var rain = clamp(safeNum(rainFactor, 0), 0, 1);
    var angle = t * TWO_PI;

    var sx = Math.cos(angle);
    var sy = Math.sin(angle);
    var sz = Math.cos(angle) * 0.22;
    var sLen = Math.hypot(sx, sy, sz) || 1.0;
    var sunDir = [sx / sLen, sy / sLen, sz / sLen];
    var moonDir = [-sunDir[0], -sunDir[1], -sunDir[2]];
    var sunElev = sunDir[1];

    var dayFactor = smoothstep(-0.18, 0.24, sunElev);
    var nightFactor = 1.0 - dayFactor;

    // Warm sunrise/sunset glow peaks strongly around sunElev == 0 (t=0.0 & t=0.5)
    var twilightRaw = Math.exp(-Math.pow((sunElev - 0.0) / 0.17, 2.0));
    var twilightGlow = clamp(twilightRaw * (1.0 - rain * 0.75), 0, 1);

    var starVisibility = clamp((1.0 - smoothstep(-0.10, 0.14, sunElev)) * (1.0 - rain), 0, 1);
    var moonPhase = getMoonPhase(dayCount);

    var skyZenith = mix3([0.02, 0.03, 0.08], [0.47, 0.66, 1.0], dayFactor);
    skyZenith = mix3(skyZenith, [0.30, 0.22, 0.36], twilightGlow * 0.42);
    if (rain > 0) skyZenith = mix3(skyZenith, [0.34, 0.38, 0.44], rain * 0.65);

    var skyHorizon = mix3([0.05, 0.07, 0.14], [0.75, 0.85, 1.0], dayFactor);
    var horizonGlowColor = [1.0, 0.42, 0.18];
    skyHorizon = mix3(skyHorizon, horizonGlowColor, twilightGlow * 0.72);
    if (rain > 0) skyHorizon = mix3(skyHorizon, [0.46, 0.50, 0.56], rain * 0.72);

    var cloudColor = mix3([0.14, 0.17, 0.26], [0.99, 0.99, 1.0], dayFactor);
    cloudColor = mix3(cloudColor, [1.0, 0.64, 0.42], twilightGlow * 0.68);
    if (rain > 0) cloudColor = mix3(cloudColor, [0.52, 0.55, 0.60], rain * 0.75);

    return {
      timeOfDay: t,
      dayCount: Math.floor(safeNum(dayCount, 0)),
      rainFactor: rain,
      sunDir: sunDir,
      moonDir: moonDir,
      sunElevation: sunElev,
      dayFactor: dayFactor,
      nightFactor: nightFactor,
      twilightGlow: twilightGlow,
      horizonGlowColor: horizonGlowColor,
      skyZenithColor: skyZenith,
      skyHorizonColor: skyHorizon,
      cloudColor: cloudColor,
      moonPhase: moonPhase,
      starVisibility: starVisibility,
      cloudHeight: CLOUD_HEIGHT
    };
  }

  // Deterministic tileable 32x32 3D extruded Minecraft blocky cloud mesh at Y = 192
  function buildCloudMeshData(gridSize, cellSize, thickness) {
    var gs = Math.max(8, Math.floor(safeNum(gridSize, 32)));
    var cs = safeNum(cellSize, CLOUD_CELL_SIZE);
    var th = safeNum(thickness, CLOUD_THICKNESS);
    var halfSpan = (gs * cs) * 0.5;

    var mask = new Uint8Array(gs * gs);
    for (var z = 0; z < gs; z++) {
      for (var x = 0; x < gs; x++) {
        var u = (x / gs) * TWO_PI;
        var v = (z / gs) * TWO_PI;
        var w =
          Math.sin(u * 2.0 + 0.4) * Math.cos(v * 2.0 - 0.3) * 0.45 +
          Math.sin(u * 3.0 - v * 2.0 + 1.1) * 0.32 +
          Math.cos(u * 5.0 + v * 3.0) * 0.23;
        mask[z * gs + x] = w > 0.18 ? 1 : 0;
      }
    }

    var verts = []; // x, y, z, shade
    function pushQuad(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, shade) {
      verts.push(
        x0, y0, z0, shade,  x1, y1, z1, shade,  x2, y2, z2, shade,
        x0, y0, z0, shade,  x2, y2, z2, shade,  x3, y3, z3, shade
      );
    }

    for (var cz = 0; cz < gs; cz++) {
      for (var cx = 0; cx < gs; cx++) {
        if (!mask[cz * gs + cx]) continue;
        var x0 = cx * cs - halfSpan;
        var x1 = x0 + cs;
        var z0 = cz * cs - halfSpan;
        var z1 = z0 + cs;
        var y0 = CLOUD_HEIGHT;
        var y1 = CLOUD_HEIGHT + th;

        // Top & bottom faces
        pushQuad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 1.00);
        pushQuad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0.72);

        // Exposed extruded side faces
        if (!mask[cz * gs + ((cx + 1) % gs)]) {
          pushQuad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, 0.86);
        }
        if (!mask[cz * gs + ((cx + gs - 1) % gs)]) {
          pushQuad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, 0.86);
        }
        if (!mask[((cz + 1) % gs) * gs + cx]) {
          pushQuad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0.79);
        }
        if (!mask[((cz + gs - 1) % gs) * gs + cx]) {
          pushQuad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, 0.79);
        }
      }
    }

    return {
      vertices: new Float32Array(verts),
      vertexCount: verts.length / 4,
      cloudHeight: CLOUD_HEIGHT,
      cellSize: cs,
      gridSize: gs,
      tileSpan: gs * cs
    };
  }

  var CELESTIAL_VS = [
    '#version 300 es',
    'precision highp float;',
    'layout(location = 0) in vec2 aCorner;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uCenter;',
    'uniform vec3 uRight;',
    'uniform vec3 uUp;',
    'uniform float uSize;',
    'out vec2 vUV;',
    'void main() {',
    '  vec3 worldPos = uCenter + (uRight * aCorner.x + uUp * aCorner.y) * uSize;',
    '  vUV = aCorner + 0.5;',
    '  gl_Position = uViewProj * vec4(worldPos, 1.0);',
    '}'
  ].join('\n');

  var CELESTIAL_FS = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 vUV;',
    'uniform sampler2D uTex;',
    'uniform vec4 uTint;',
    'out vec4 fragColor;',
    'void main() {',
    '  vec4 tex = texture(uTex, vUV);',
    '  if (tex.a < 0.05) discard;',
    '  fragColor = tex * uTint;',
    '}'
  ].join('\n');

  var STAR_VS = [
    '#version 300 es',
    'precision highp float;',
    'layout(location = 0) in vec3 aDir;',
    'layout(location = 1) in vec3 aMeta;', // size, phase, speed
    'layout(location = 2) in vec3 aColor;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uCamPos;',
    'uniform float uTime;',
    'uniform float uStarVis;',
    'out vec4 vColor;',
    'void main() {',
    '  vec3 pos = uCamPos + aDir * 240.0;',
    '  float tw = 0.62 + 0.38 * sin(uTime * aMeta.z + aMeta.y);',
    '  vColor = vec4(aColor, uStarVis * tw);',
    '  gl_PointSize = aMeta.x * 2.2;',
    '  gl_Position = uViewProj * vec4(pos, 1.0);',
    '}'
  ].join('\n');

  var STAR_FS = [
    '#version 300 es',
    'precision highp float;',
    'in vec4 vColor;',
    'out vec4 fragColor;',
    'void main() {',
    '  if (vColor.a < 0.02) discard;',
    '  fragColor = vColor;',
    '}'
  ].join('\n');

  var ATMO_CLOUD_VS = [
    '#version 300 es',
    'precision highp float;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in float aShade;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uOffset;',
    'uniform vec3 uCamPos;',
    'out float vShade;',
    'out float vDist;',
    'void main() {',
    '  vec3 wp = aPos + uOffset;',
    '  vDist = length(wp.xz - uCamPos.xz);',
    '  vShade = aShade;',
    '  gl_Position = uViewProj * vec4(wp, 1.0);',
    '}'
  ].join('\n');

  var ATMO_CLOUD_FS = [
    '#version 300 es',
    'precision highp float;',
    'in float vShade;',
    'in float vDist;',
    'uniform vec3 uCloudCol;',
    'uniform vec3 uFogCol;',
    'uniform float uAlpha;',
    'out vec4 fragColor;',
    'void main() {',
    '  float fade = 1.0 - smoothstep(110.0, 210.0, vDist);',
    '  if (fade <= 0.01) discard;',
    '  vec3 col = mix(uFogCol, uCloudCol * vShade, fade);',
    '  fragColor = vec4(col, uAlpha * fade);',
    '}'
  ].join('\n');

  function uploadRgbaTexture2D(gl, width, height, data) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  function makeTangentBasis(dir) {
    var refX = Math.abs(dir[2]) > 0.9 ? 1 : 0;
    var refZ = Math.abs(dir[2]) > 0.9 ? 0 : 1;
    // right = normalize(cross(ref, dir))
    var rx = 0 * dir[2] - refZ * dir[1];
    var ry = refZ * dir[0] - refX * dir[2];
    var rz = refX * dir[1] - 0 * dir[0];
    var rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen; ry /= rLen; rz /= rLen;
    var ux = dir[1] * rz - dir[2] * ry;
    var uy = dir[2] * rx - dir[0] * rz;
    var uz = dir[0] * ry - dir[1] * rx;
    return { right: [rx, ry, rz], up: [ux, uy, uz] };
  }

  var _skyGlCache = null;

  function renderSkyAndClouds(gl, viewProj, timeOfDay, dayCount, camPos, rainFactor, timeSec, options) {
    var celestial = getCelestialState(timeOfDay, dayCount, rainFactor);
    if (!gl || !viewProj) return celestial;
    var drawClouds = !(options && options.drawClouds === false);

    var cx = camPos ? safeNum(camPos[0], 0) : 0;
    var cy = camPos ? safeNum(camPos[1], 70) : 70;
    var cz = camPos ? safeNum(camPos[2], 0) : 0;
    var tSec = safeNum(timeSec, 0);

    if (!_skyGlCache || _skyGlCache.gl !== gl) {
      var celProg = compileProgram(gl, CELESTIAL_VS, CELESTIAL_FS);
      var starProg = compileProgram(gl, STAR_VS, STAR_FS);
      var cloudProg = compileProgram(gl, ATMO_CLOUD_VS, ATMO_CLOUD_FS);
      if (!celProg || !starProg || !cloudProg) return celestial;

      // Quad VAO for sun/moon
      var quadVao = gl.createVertexArray();
      gl.bindVertexArray(quadVao);
      var quadVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        -0.5, -0.5,  0.5, -0.5,  0.5,  0.5,
        -0.5, -0.5,  0.5,  0.5, -0.5,  0.5
      ]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      // Stars VAO
      var stars = generateStarfield(280, 10842);
      var starData = new Float32Array(stars.length * 9);
      for (var i = 0; i < stars.length; i++) {
        var st = stars[i];
        var so = i * 9;
        starData[so]     = st.x;
        starData[so + 1] = st.y;
        starData[so + 2] = st.z;
        starData[so + 3] = st.size;
        starData[so + 4] = st.phase;
        starData[so + 5] = st.speed;
        starData[so + 6] = st.color[0] * st.brightness;
        starData[so + 7] = st.color[1] * st.brightness;
        starData[so + 8] = st.color[2] * st.brightness;
      }
      var starVao = gl.createVertexArray();
      gl.bindVertexArray(starVao);
      var starVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, starVbo);
      gl.bufferData(gl.ARRAY_BUFFER, starData, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 36, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 36, 24);

      // 3D Cloud VAO at Y = 192
      var cloudMesh = buildCloudMeshData(32, CLOUD_CELL_SIZE, CLOUD_THICKNESS);
      var cloudVao = gl.createVertexArray();
      gl.bindVertexArray(cloudVao);
      var cloudVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, cloudVbo);
      gl.bufferData(gl.ARRAY_BUFFER, cloudMesh.vertices, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
      gl.bindVertexArray(null);

      // Sun & 8-Phase Moon pixel textures
      var sunImg = generateSunTexture();
      var sunTex = uploadRgbaTexture2D(gl, 16, 16, sunImg.data);
      var moonTextures = new Array(8);
      for (var mp = 0; mp < 8; mp++) {
        var mImg = generateMoonPhaseTexture(mp);
        moonTextures[mp] = uploadRgbaTexture2D(gl, 16, 16, mImg.data);
      }

      _skyGlCache = {
        gl: gl,
        celProg: celProg,
        starProg: starProg,
        cloudProg: cloudProg,
        quadVao: quadVao,
        starVao: starVao,
        starCount: stars.length,
        cloudVao: cloudVao,
        cloudVertCount: cloudMesh.vertexCount,
        cloudTileSpan: cloudMesh.tileSpan,
        sunTex: sunTex,
        moonTextures: moonTextures,
        celU: {
          uViewProj: gl.getUniformLocation(celProg, 'uViewProj'),
          uCenter: gl.getUniformLocation(celProg, 'uCenter'),
          uRight: gl.getUniformLocation(celProg, 'uRight'),
          uUp: gl.getUniformLocation(celProg, 'uUp'),
          uSize: gl.getUniformLocation(celProg, 'uSize'),
          uTex: gl.getUniformLocation(celProg, 'uTex'),
          uTint: gl.getUniformLocation(celProg, 'uTint')
        },
        starU: {
          uViewProj: gl.getUniformLocation(starProg, 'uViewProj'),
          uCamPos: gl.getUniformLocation(starProg, 'uCamPos'),
          uTime: gl.getUniformLocation(starProg, 'uTime'),
          uStarVis: gl.getUniformLocation(starProg, 'uStarVis')
        },
        cloudU: {
          uViewProj: gl.getUniformLocation(cloudProg, 'uViewProj'),
          uOffset: gl.getUniformLocation(cloudProg, 'uOffset'),
          uCamPos: gl.getUniformLocation(cloudProg, 'uCamPos'),
          uCloudCol: gl.getUniformLocation(cloudProg, 'uCloudCol'),
          uFogCol: gl.getUniformLocation(cloudProg, 'uFogCol'),
          uAlpha: gl.getUniformLocation(cloudProg, 'uAlpha')
        }
      };
    }

    var cache = _skyGlCache;

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);

    // 1. Twinkling Stars at Night
    if (celestial.starVisibility > 0.01) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.useProgram(cache.starProg);
      gl.bindVertexArray(cache.starVao);
      gl.uniformMatrix4fv(cache.starU.uViewProj, false, viewProj);
      gl.uniform3f(cache.starU.uCamPos, cx, cy, cz);
      gl.uniform1f(cache.starU.uTime, tSec);
      gl.uniform1f(cache.starU.uStarVis, celestial.starVisibility);
      gl.drawArrays(gl.POINTS, 0, cache.starCount);
    }

    // 2. Pixel-Art Sun & 8-Phase Moon
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(cache.celProg);
    gl.bindVertexArray(cache.quadVao);
    gl.uniformMatrix4fv(cache.celU.uViewProj, false, viewProj);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(cache.celU.uTex, 0);

    var clearVis = clamp(1.0 - celestial.rainFactor, 0.0, 1.0);
    var sunHorizonFade = smoothstep(-0.16, 0.04, celestial.sunDir[1]);
    var sunAlpha = clearVis * sunHorizonFade;
    if (celestial.sunDir[1] > -0.18 && sunAlpha > 0.01) {
      var sb = makeTangentBasis(celestial.sunDir);
      gl.bindTexture(gl.TEXTURE_2D, cache.sunTex);
      gl.uniform3f(cache.celU.uCenter, cx + celestial.sunDir[0] * 220, cy + celestial.sunDir[1] * 220, cz + celestial.sunDir[2] * 220);
      gl.uniform3fv(cache.celU.uRight, sb.right);
      gl.uniform3fv(cache.celU.uUp, sb.up);
      gl.uniform1f(cache.celU.uSize, 42.0);
      gl.uniform4f(cache.celU.uTint, 1.0, mix(1.0, 0.72, celestial.twilightGlow), mix(1.0, 0.45, celestial.twilightGlow), sunAlpha);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    var moonHorizonFade = smoothstep(-0.16, 0.04, celestial.moonDir[1]);
    var moonAlpha = clearVis * moonHorizonFade * (1.0 - celestial.dayFactor * 0.85);
    if (celestial.moonDir[1] > -0.18 && moonAlpha > 0.01) {
      var mb = makeTangentBasis(celestial.moonDir);
      gl.bindTexture(gl.TEXTURE_2D, cache.moonTextures[celestial.moonPhase.index]);
      gl.uniform3f(cache.celU.uCenter, cx + celestial.moonDir[0] * 220, cy + celestial.moonDir[1] * 220, cz + celestial.moonDir[2] * 220);
      gl.uniform3fv(cache.celU.uRight, mb.right);
      gl.uniform3fv(cache.celU.uUp, mb.up);
      gl.uniform1f(cache.celU.uSize, 32.0);
      gl.uniform4f(cache.celU.uTint, 0.94, 0.97, 1.0, moonAlpha * 0.96);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    // 3. Drifting 3D Blocky White Clouds at Y = 192
    if (drawClouds) {
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.useProgram(cache.cloudProg);
      gl.bindVertexArray(cache.cloudVao);
      var drift = (tSec * CLOUD_DRIFT_SPEED) % cache.cloudTileSpan;
      var snapX = Math.floor(cx / CLOUD_CELL_SIZE) * CLOUD_CELL_SIZE - drift;
      var snapZ = Math.floor(cz / CLOUD_CELL_SIZE) * CLOUD_CELL_SIZE;
      gl.uniformMatrix4fv(cache.cloudU.uViewProj, false, viewProj);
      gl.uniform3f(cache.cloudU.uOffset, snapX, 0, snapZ);
      gl.uniform3f(cache.cloudU.uCamPos, cx, cy, cz);
      gl.uniform3fv(cache.cloudU.uCloudCol, celestial.cloudColor);
      gl.uniform3fv(cache.cloudU.uFogCol, celestial.skyHorizonColor);
      gl.uniform1f(cache.cloudU.uAlpha, mix(0.86, 0.94, celestial.rainFactor));
      gl.drawArrays(gl.TRIANGLES, 0, cache.cloudVertCount);
    }

    gl.depthMask(true);
    gl.bindVertexArray(null);
    return celestial;
  }

  // =========================================================================
  // 4. Rich Minecraft Particle Pool (max 400, zero allocations per frame)
  // =========================================================================

  var DEFAULT_MAX_PARTICLES = 400;

  var PARTICLE_PRESETS = {
    block_break: { gravity: 18.0, bounce: 0.25, drag: 1.8, sizeMin: 0.08, sizeMax: 0.16, lifeMin: 0.40, lifeMax: 0.85, color: [0.62, 0.56, 0.48, 1.0], spread: 3.4, vyMin: 1.8, vyMax: 4.8 },
    crit_star:   { gravity: 3.0,  bounce: 0.0,  drag: 4.5, sizeMin: 0.10, sizeMax: 0.17, lifeMin: 0.25, lifeMax: 0.50, color: [1.00, 0.92, 0.36, 1.0], spread: 4.2, vyMin: 0.8, vyMax: 3.2 },
    sweep:       { gravity: 0.0,  bounce: 0.0,  drag: 3.0, sizeMin: 0.28, sizeMax: 0.44, lifeMin: 0.18, lifeMax: 0.30, color: [0.95, 0.97, 1.00, 0.92], spread: 2.0, vyMin: -0.1, vyMax: 0.1 },
    flame:       { gravity: -0.9, bounce: 0.0,  drag: 2.2, sizeMin: 0.07, sizeMax: 0.13, lifeMin: 0.35, lifeMax: 0.70, color: [1.00, 0.58, 0.12, 0.95], spread: 0.35, vyMin: 0.35, vyMax: 0.95 },
    smoke:       { gravity: -1.1, bounce: 0.0,  drag: 1.4, sizeMin: 0.12, sizeMax: 0.24, lifeMin: 0.60, lifeMax: 1.35, color: [0.42, 0.42, 0.44, 0.72], spread: 0.45, vyMin: 0.55, vyMax: 1.25 },
    portal:      { gravity: 0.0,  bounce: 0.0,  drag: 1.2, sizeMin: 0.08, sizeMax: 0.16, lifeMin: 0.65, lifeMax: 1.40, color: [0.68, 0.22, 0.96, 0.92], spread: 1.2, vyMin: -0.4, vyMax: 0.8 },
    heart:       { gravity: -0.7, bounce: 0.0,  drag: 1.6, sizeMin: 0.16, sizeMax: 0.22, lifeMin: 0.75, lifeMax: 1.20, color: [0.96, 0.18, 0.24, 1.0], spread: 0.6, vyMin: 0.6, vyMax: 1.3 },
    splash:      { gravity: 15.0, bounce: 0.0,  drag: 1.2, sizeMin: 0.07, sizeMax: 0.13, lifeMin: 0.30, lifeMax: 0.65, color: [0.36, 0.70, 0.98, 0.88], spread: 2.6, vyMin: 2.0, vyMax: 4.5 },
    bubble:      { gravity: -2.6, bounce: 0.0,  drag: 2.4, sizeMin: 0.06, sizeMax: 0.11, lifeMin: 0.45, lifeMax: 1.05, color: [0.70, 0.92, 1.00, 0.78], spread: 0.55, vyMin: 0.8, vyMax: 1.8 },
    crumb:       { gravity: 14.0, bounce: 0.15, drag: 1.5, sizeMin: 0.05, sizeMax: 0.09, lifeMin: 0.28, lifeMax: 0.55, color: [0.76, 0.55, 0.30, 1.0], spread: 1.6, vyMin: 0.5, vyMax: 2.1 },
    sculk_soul:  { gravity: -0.8, bounce: 0.0,  drag: 1.3, sizeMin: 0.11, sizeMax: 0.20, lifeMin: 0.90, lifeMax: 1.75, color: [0.10, 0.86, 0.82, 0.90], spread: 0.65, vyMin: 0.6, vyMax: 1.4 }
  };

  var PARTICLE_TYPES = Object.keys(PARTICLE_PRESETS);

  var PARTICLE_VS = [
    '#version 300 es',
    'precision highp float;',
    'layout(location = 0) in vec2 aCorner;',
    'layout(location = 1) in vec4 aPosSize;',
    'layout(location = 2) in vec4 aColor;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uCamRight;',
    'uniform vec3 uCamUp;',
    'out vec4 vColor;',
    'void main() {',
    '  vec3 wp = aPosSize.xyz + (uCamRight * aCorner.x + uCamUp * aCorner.y) * aPosSize.w;',
    '  vColor = aColor;',
    '  gl_Position = uViewProj * vec4(wp, 1.0);',
    '}'
  ].join('\n');

  var PARTICLE_FS = [
    '#version 300 es',
    'precision highp float;',
    'in vec4 vColor;',
    'out vec4 fragColor;',
    'void main() {',
    '  if (vColor.a < 0.02) discard;',
    '  fragColor = vColor;',
    '}'
  ].join('\n');

  function ParticlePool(maxParticles) {
    this.maxParticles = Math.max(16, Math.floor(safeNum(maxParticles, DEFAULT_MAX_PARTICLES)));
    // Struct-of-arrays: zero object allocations in update() and render()
    this._active   = new Uint8Array(this.maxParticles);
    this._typeIdx  = new Uint8Array(this.maxParticles);
    this._x        = new Float32Array(this.maxParticles);
    this._y        = new Float32Array(this.maxParticles);
    this._z        = new Float32Array(this.maxParticles);
    this._vx       = new Float32Array(this.maxParticles);
    this._vy       = new Float32Array(this.maxParticles);
    this._vz       = new Float32Array(this.maxParticles);
    this._gravity  = new Float32Array(this.maxParticles);
    this._bounce   = new Float32Array(this.maxParticles);
    this._drag     = new Float32Array(this.maxParticles);
    this._size     = new Float32Array(this.maxParticles);
    this._age      = new Float32Array(this.maxParticles);
    this._maxAge   = new Float32Array(this.maxParticles);
    this._r        = new Float32Array(this.maxParticles);
    this._g        = new Float32Array(this.maxParticles);
    this._b        = new Float32Array(this.maxParticles);
    this._a        = new Float32Array(this.maxParticles);
    this._phase    = new Float32Array(this.maxParticles);

    this._cursor = 0;
    this.activeCount = 0;
    this._instanceData = new Float32Array(this.maxParticles * 8);
    this._glCache = null;
  }

  ParticlePool.prototype._acquireIndex = function () {
    var cap = this.maxParticles;
    for (var i = 0; i < cap; i++) {
      var idx = (this._cursor + i) % cap;
      if (this._active[idx] === 0) {
        this._cursor = (idx + 1) % cap;
        return idx;
      }
    }
    // Pool at capacity: recycle oldest slot (enforces hard cap without allocations)
    var oldestIdx = 0;
    var oldestRatio = -1;
    for (var j = 0; j < cap; j++) {
      var ratio = this._maxAge[j] > 0 ? (this._age[j] / this._maxAge[j]) : 1;
      if (ratio > oldestRatio) {
        oldestRatio = ratio;
        oldestIdx = j;
      }
    }
    return oldestIdx;
  };

  ParticlePool.prototype.spawn = function (type, x, y, z, opts) {
    var key = PARTICLE_PRESETS[type] ? type : 'block_break';
    var preset = PARTICLE_PRESETS[key];
    var o = opts || {};

    var idx = this._acquireIndex();
    var wasActive = this._active[idx] === 1;
    this._active[idx] = 1;
    this._typeIdx[idx] = PARTICLE_TYPES.indexOf(key);

    this._x[idx] = safeNum(x, 0);
    this._y[idx] = safeNum(y, 0);
    this._z[idx] = safeNum(z, 0);

    var spread = safeNum(o.spread, preset.spread);
    this._vx[idx] = typeof o.vx === 'number' ? o.vx : (Math.random() - 0.5) * 2.0 * spread;
    this._vy[idx] = typeof o.vy === 'number' ? o.vy : (preset.vyMin + Math.random() * (preset.vyMax - preset.vyMin));
    this._vz[idx] = typeof o.vz === 'number' ? o.vz : (Math.random() - 0.5) * 2.0 * spread;

    // Special horizontal crescent arc velocity for sweep
    if (key === 'sweep' && typeof o.vx !== 'number' && typeof o.vz !== 'number') {
      var baseAng = Math.atan2(safeNum(o.dirZ, 0), safeNum(o.dirX, 1));
      var arcOffset = (Math.random() - 0.5) * 1.4;
      var spd = 1.6 + Math.random() * 1.4;
      this._vx[idx] = Math.cos(baseAng + arcOffset) * spd;
      this._vz[idx] = Math.sin(baseAng + arcOffset) * spd;
    }

    this._gravity[idx] = typeof o.gravity === 'number' ? o.gravity : preset.gravity;
    this._bounce[idx]  = typeof o.bounce === 'number' ? o.bounce : preset.bounce;
    this._drag[idx]    = typeof o.drag === 'number' ? o.drag : preset.drag;
    this._size[idx]    = typeof o.size === 'number'
      ? o.size
      : (preset.sizeMin + Math.random() * (preset.sizeMax - preset.sizeMin));
    this._age[idx]     = 0;
    this._maxAge[idx]  = typeof o.maxAge === 'number'
      ? Math.max(0.02, o.maxAge)
      : (preset.lifeMin + Math.random() * (preset.lifeMax - preset.lifeMin));

    var col = Array.isArray(o.color) && o.color.length >= 3 ? o.color : preset.color;
    var jitter = 0.88 + Math.random() * 0.24;
    this._r[idx] = clamp(col[0] * jitter, 0, 1);
    this._g[idx] = clamp(col[1] * jitter, 0, 1);
    this._b[idx] = clamp(col[2] * jitter, 0, 1);
    this._a[idx] = col.length >= 4 ? clamp(col[3], 0, 1) : 1.0;
    this._phase[idx] = Math.random() * TWO_PI;

    if (!wasActive) this.activeCount++;
    return idx;
  };

  ParticlePool.prototype.spawnBurst = function (type, x, y, z, count, opts) {
    var n = Math.max(1, Math.floor(safeNum(count, 8)));
    for (var i = 0; i < n; i++) {
      this.spawn(type, x, y, z, opts);
    }
    return this.activeCount;
  };

  ParticlePool.prototype.clear = function () {
    this._active.fill(0);
    this.activeCount = 0;
    this._cursor = 0;
  };

  ParticlePool.prototype.getActiveCount = function () {
    return this.activeCount;
  };

  ParticlePool.prototype.update = function (dt, world) {
    var step = clamp(safeNum(dt, 0), 0, 0.25);
    var cap = this.maxParticles;
    var hasWorld = !!(world && typeof world.isSolid === 'function');
    var alive = 0;

    var active = this._active;
    var typeIdx = this._typeIdx;
    var px = this._x, py = this._y, pz = this._z;
    var vx = this._vx, vy = this._vy, vz = this._vz;
    var grav = this._gravity, bounce = this._bounce, drag = this._drag;
    var age = this._age, maxAge = this._maxAge, phase = this._phase;

    var bubbleIdx = PARTICLE_TYPES.indexOf('bubble');
    var portalIdx = PARTICLE_TYPES.indexOf('portal');
    var sculkIdx  = PARTICLE_TYPES.indexOf('sculk_soul');

    for (var i = 0; i < cap; i++) {
      if (active[i] === 0) continue;

      var nextAge = age[i] + step;
      if (nextAge >= maxAge[i]) {
        active[i] = 0;
        continue;
      }
      age[i] = nextAge;

      // Apply gravity & exponential air drag
      vy[i] -= grav[i] * step;
      var damp = Math.exp(-drag[i] * step);
      vx[i] *= damp;
      vz[i] *= damp;

      // Subtle authentic motion signatures
      var ti = typeIdx[i];
      if (ti === bubbleIdx || ti === sculkIdx) {
        var w = Math.sin(nextAge * 6.5 + phase[i]) * 0.45 * step;
        vx[i] += w;
        vz[i] -= w * 0.7;
      } else if (ti === portalIdx) {
        vx[i] += Math.cos(nextAge * 4.0 + phase[i]) * 0.6 * step;
        vz[i] += Math.sin(nextAge * 4.0 + phase[i]) * 0.6 * step;
      }

      var nx = px[i] + vx[i] * step;
      var ny = py[i] + vy[i] * step;
      var nz = pz[i] + vz[i] * step;

      if (hasWorld && bounce[i] > 0 && vy[i] < 0) {
        var bx = Math.floor(nx);
        var by = Math.floor(ny);
        var bz = Math.floor(nz);
        if (world.isSolid(bx, by, bz)) {
          ny = by + 1.005;
          vy[i] = -vy[i] * bounce[i];
          vx[i] *= 0.65;
          vz[i] *= 0.65;
        }
      }

      px[i] = nx;
      py[i] = ny;
      pz[i] = nz;
      alive++;
    }

    this.activeCount = alive;
    return alive;
  };

  // Zero-allocation WebGL2 instanced pixel-square billboard renderer
  ParticlePool.prototype.render = function (gl, viewProj, camRight, camUp) {
    if (!gl || !viewProj || this.activeCount === 0) return 0;

    if (!this._glCache || this._glCache.gl !== gl) {
      var prog = compileProgram(gl, PARTICLE_VS, PARTICLE_FS);
      if (!prog) return 0;
      var vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      var quadVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        -0.5, -0.5,  0.5, -0.5,  0.5,  0.5,
        -0.5, -0.5,  0.5,  0.5, -0.5,  0.5
      ]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      var instVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this._instanceData.byteLength, gl.DYNAMIC_DRAW);

      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
      gl.vertexAttribDivisor(1, 1);

      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
      gl.vertexAttribDivisor(2, 1);
      gl.bindVertexArray(null);

      this._glCache = {
        gl: gl,
        prog: prog,
        vao: vao,
        instVbo: instVbo,
        uViewProj: gl.getUniformLocation(prog, 'uViewProj'),
        uCamRight: gl.getUniformLocation(prog, 'uCamRight'),
        uCamUp: gl.getUniformLocation(prog, 'uCamUp')
      };
    }

    var cap = this.maxParticles;
    var active = this._active;
    var px = this._x, py = this._y, pz = this._z;
    var size = this._size, age = this._age, maxAge = this._maxAge;
    var cr = this._r, cg = this._g, cb = this._b, ca = this._a;
    var buf = this._instanceData;
    var count = 0;

    for (var i = 0; i < cap; i++) {
      if (active[i] === 0) continue;
      var lifeFrac = maxAge[i] > 0 ? clamp(1.0 - age[i] / maxAge[i], 0, 1) : 0;
      var fade = lifeFrac < 0.25 ? (lifeFrac / 0.25) : 1.0;
      var off = count * 8;
      buf[off]     = px[i];
      buf[off + 1] = py[i];
      buf[off + 2] = pz[i];
      buf[off + 3] = size[i] * (0.65 + 0.35 * lifeFrac);
      buf[off + 4] = cr[i];
      buf[off + 5] = cg[i];
      buf[off + 6] = cb[i];
      buf[off + 7] = ca[i] * fade;
      count++;
    }

    if (count === 0) return 0;

    var c = this._glCache;
    gl.useProgram(c.prog);
    gl.uniformMatrix4fv(c.uViewProj, false, viewProj);
    gl.uniform3fv(c.uCamRight, camRight);
    gl.uniform3fv(c.uCamUp, camUp);

    gl.bindVertexArray(c.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.instVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf.subarray(0, count * 8));

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    gl.depthMask(true);
    gl.bindVertexArray(null);
    return count;
  };

  // =========================================================================
  // 5. C418-Inspired Generative Ambient Piano Music Engine (Pure Web Audio)
  // =========================================================================

  function midiToHz(midi) {
    return 440.0 * Math.pow(2.0, (midi - 69) / 12.0);
  }

  var MUSIC_SCALES = {
    // Classic peaceful Overworld modal palettes (C Lydian, F Maj7, A min9)
    overworld_c_lydian: {
      id: 'overworld_c_lydian',
      dimension: 'overworld',
      mode: 'C Lydian',
      notes: [60, 62, 64, 66, 67, 69, 71, 72, 74, 76], // C4..E5 with F#4
      bass:  [48, 53, 55, 57],                          // C3, F3, G3, A3
      voice: 'felt_piano',
      noteSpacing: [1.9, 4.1],
      noteDuration: [2.6, 4.4]
    },
    overworld_f_maj7: {
      id: 'overworld_f_maj7',
      dimension: 'overworld',
      mode: 'F Maj7',
      notes: [53, 57, 60, 64, 65, 67, 69, 72, 76],     // F3..E5
      bass:  [41, 45, 48, 50],
      voice: 'felt_piano',
      noteSpacing: [2.0, 4.2],
      noteDuration: [2.8, 4.6]
    },
    overworld_a_min9: {
      id: 'overworld_a_min9',
      dimension: 'overworld',
      mode: 'A min9',
      notes: [57, 59, 60, 64, 67, 69, 71, 72, 76],     // A3..E5
      bass:  [45, 48, 50, 52],
      voice: 'felt_piano',
      noteSpacing: [2.1, 4.3],
      noteDuration: [2.8, 4.8]
    },
    // Nether & Deep Dark: sparse haunting dark minor / Phrygian drone
    nether: {
      id: 'nether',
      dimension: 'nether',
      mode: 'D Phrygian Drone',
      notes: [38, 39, 41, 45, 46, 50, 53, 57],         // D2..A3
      bass:  [26, 29, 33, 34],
      voice: 'dark_drone',
      noteSpacing: [3.2, 6.0],
      noteDuration: [4.5, 7.5]
    },
    deep_dark: {
      id: 'deep_dark',
      dimension: 'deep_dark',
      mode: 'Deep Dark Sub-Minor',
      notes: [36, 39, 43, 44, 48, 51, 55],             // C2..G3
      bass:  [24, 27, 31],
      voice: 'dark_drone',
      noteSpacing: [3.6, 6.5],
      noteDuration: [5.0, 8.0]
    },
    // The End: crystalline sparse high chimes
    end: {
      id: 'end',
      dimension: 'end',
      mode: 'E Ethereal Chimes',
      notes: [64, 66, 68, 71, 73, 75, 76, 80, 83],     // E4..B5
      bass:  [52, 56, 59],
      voice: 'crystal_chime',
      noteSpacing: [2.4, 4.8],
      noteDuration: [3.2, 5.4]
    }
  };

  var OVERWORLD_SCALE_KEYS = ['overworld_c_lydian', 'overworld_f_maj7', 'overworld_a_min9'];

  function MusicEngine(opts) {
    var o = opts || {};
    this._ctx = o.audioContext || null;
    this._masterGain = null;
    this._dryGain = null;
    this._delayNode = null;
    this._feedbackGain = null;
    this._reverbFilter = null;
    this._graphReady = false;

    this.musicVolume = clamp(safeNum(o.musicVolume, 0.55), 0, 1);
    this.muted = !!o.muted;
    this.tabVisible = true;
    this.dimension = String(o.dimension || 'overworld').toLowerCase();
    this.biome = String(o.biome || 'plains').toLowerCase();

    this.state = 'stopped'; // 'stopped' | 'playing_phrase' | 'resting'
    this.phraseDurationMin = safeNum(o.phraseDurationMin, 20.0);
    this.phraseDurationMax = safeNum(o.phraseDurationMax, 35.0);
    this.restDurationMin = safeNum(o.restDurationMin, 45.0);
    this.restDurationMax = safeNum(o.restDurationMax, 90.0);

    this.stateElapsed = 0;
    this.stateDuration = 0;
    this._nextNoteIn = 0;
    this._overworldScaleIdx = 0;
    this._lastNoteIdx = 2;
    this._notesPlayedCount = 0;
    this._timerId = null;
    this._visibilityHandler = null;
  }

  MusicEngine.prototype._ensureAudioGraph = function () {
    if (this._graphReady && this._ctx) return true;
    if (!this._ctx) {
      var Ctor = (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext))
        || (typeof globalThis !== 'undefined' && (globalThis.AudioContext || globalThis.webkitAudioContext));
      if (!Ctor) return false;
      try {
        this._ctx = new Ctor();
      } catch (_) {
        return false;
      }
    }

    var ctx = this._ctx;
    try {
      this._masterGain = ctx.createGain();
      this._dryGain = ctx.createGain();
      this._dryGain.gain.value = 0.78;
      this._dryGain.connect(this._masterGain);

      // Subtle algorithmic feedback delay reverb
      if (typeof ctx.createDelay === 'function') {
        this._delayNode = ctx.createDelay(1.0);
        this._delayNode.delayTime.value = 0.34;
        this._feedbackGain = ctx.createGain();
        this._feedbackGain.gain.value = 0.32;
        this._reverbFilter = ctx.createBiquadFilter();
        this._reverbFilter.type = 'lowpass';
        this._reverbFilter.frequency.value = 1400;

        var wetGain = ctx.createGain();
        wetGain.gain.value = 0.34;

        this._dryGain.connect(this._delayNode);
        this._delayNode.connect(this._reverbFilter);
        this._reverbFilter.connect(this._feedbackGain);
        this._feedbackGain.connect(this._delayNode);
        this._reverbFilter.connect(wetGain);
        wetGain.connect(this._masterGain);
      }

      this._masterGain.connect(ctx.destination);
      this._graphReady = true;
      this._applyGain();
      return true;
    } catch (_) {
      return false;
    }
  };

  MusicEngine.prototype._applyGain = function () {
    if (!this._masterGain || !this._ctx) return;
    var activeVol = (this.muted || !this.tabVisible || this.state === 'stopped') ? 0.0 : (this.musicVolume * 0.45);
    var now = safeNum(this._ctx.currentTime, 0);
    if (typeof this._masterGain.gain.setTargetAtTime === 'function') {
      this._masterGain.gain.setTargetAtTime(activeVol, now, 0.15);
    } else {
      this._masterGain.gain.value = activeVol;
    }
  };

  MusicEngine.prototype.getActiveScale = function () {
    var dim = this.dimension;
    var bio = this.biome;
    if (bio === 'deep_dark' || dim === 'deep_dark') return MUSIC_SCALES.deep_dark;
    if (dim === 'nether') return MUSIC_SCALES.nether;
    if (dim === 'end' || dim === 'the_end') return MUSIC_SCALES.end;
    var key = OVERWORLD_SCALE_KEYS[this._overworldScaleIdx % OVERWORLD_SCALE_KEYS.length];
    return MUSIC_SCALES[key];
  };

  MusicEngine.prototype.setDimension = function (dim) {
    var next = String(dim || 'overworld').toLowerCase();
    if (next === 'the_end') next = 'end';
    this.dimension = next;
  };

  MusicEngine.prototype.setBiome = function (biome) {
    this.biome = String(biome || 'plains').toLowerCase().replace(/[\s-]+/g, '_');
  };

  MusicEngine.prototype.setMusicVolume = function (vol) {
    this.musicVolume = clamp(safeNum(vol, 0.55), 0, 1);
    this._applyGain();
  };

  MusicEngine.prototype.setMuted = function (muted) {
    this.muted = !!muted;
    this._applyGain();
  };

  MusicEngine.prototype.setTabVisible = function (visible) {
    this.tabVisible = !!visible;
    this._applyGain();
  };

  MusicEngine.prototype._pickPhraseDuration = function () {
    return this.phraseDurationMin + Math.random() * Math.max(0, this.phraseDurationMax - this.phraseDurationMin);
  };

  MusicEngine.prototype._pickRestDuration = function () {
    return this.restDurationMin + Math.random() * Math.max(0, this.restDurationMax - this.restDurationMin);
  };

  MusicEngine.prototype._synthesizeNote = function (midi, durationSec, velocity, voiceType) {
    if (this.muted || !this.tabVisible || this.musicVolume <= 0.001) return false;
    if (!this._ensureAudioGraph()) return false;
    var ctx = this._ctx;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try { ctx.resume(); } catch (_) {}
    }

    var now = safeNum(ctx.currentTime, 0);
    var freq = midiToHz(midi);
    var dur = clamp(safeNum(durationSec, 3.2), 0.5, 9.0);
    var vel = clamp(safeNum(velocity, 0.22), 0.02, 0.6);

    try {
      var filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      var env = ctx.createGain();

      var osc1 = ctx.createOscillator();
      var osc2 = ctx.createOscillator();
      var osc2Gain = ctx.createGain();

      if (voiceType === 'dark_drone') {
        osc1.type = 'triangle';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(freq, now);
        osc2.frequency.setValueAtTime(freq * 0.5, now); // deep sub-octave
        osc2Gain.gain.value = 0.55;
        filter.frequency.setValueAtTime(520, now);
        filter.frequency.exponentialRampToValueAtTime(190, now + dur);
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(vel * 0.75, now + 0.55);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      } else if (voiceType === 'crystal_chime') {
        osc1.type = 'sine';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(freq, now);
        osc2.frequency.setValueAtTime(freq * 2.0, now); // crystalline 2nd harmonic
        osc2Gain.gain.value = 0.24;
        filter.frequency.setValueAtTime(3200, now);
        filter.frequency.exponentialRampToValueAtTime(1100, now + dur);
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(vel * 0.65, now + 0.018);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      } else {
        // Warm nostalgic C418-style felt/electric piano (soft triangle + gentle sine harmonic)
        osc1.type = 'triangle';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(freq, now);
        osc2.frequency.setValueAtTime(freq * 2.0, now);
        osc2Gain.gain.value = 0.16;
        filter.frequency.setValueAtTime(1650, now);
        filter.frequency.exponentialRampToValueAtTime(460, now + dur);
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(vel, now + 0.032);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      }

      osc1.connect(filter);
      osc2.connect(osc2Gain);
      osc2Gain.connect(filter);
      filter.connect(env);
      env.connect(this._dryGain);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + dur + 0.08);
      osc2.stop(now + dur + 0.08);

      this._notesPlayedCount++;
      return true;
    } catch (_) {
      return false;
    }
  };

  MusicEngine.prototype._playMotifStep = function () {
    var scale = this.getActiveScale();
    var notes = scale.notes;
    // Gentle stepwise wandering with occasional expressive fifth/octave leap
    var step = Math.random() < 0.72
      ? ((Math.random() < 0.5 ? -1 : 1) * (1 + (Math.random() < 0.35 ? 1 : 0)))
      : ((Math.random() < 0.5 ? -3 : 3));
    var nextIdx = clamp(this._lastNoteIdx + step, 0, notes.length - 1);
    this._lastNoteIdx = nextIdx;

    var dur = scale.noteDuration[0] + Math.random() * (scale.noteDuration[1] - scale.noteDuration[0]);
    var vel = 0.16 + Math.random() * 0.10;
    var played = this._synthesizeNote(notes[nextIdx], dur, vel, scale.voice);

    // Occasional soft bass root or warm dyad harmony (~35% of steps)
    if (played && Math.random() < 0.35 && scale.bass && scale.bass.length > 0) {
      var bassMidi = scale.bass[Math.floor(Math.random() * scale.bass.length)];
      this._synthesizeNote(bassMidi, dur * 1.25, vel * 0.72, scale.voice);
    }

    this._nextNoteIn = scale.noteSpacing[0] + Math.random() * (scale.noteSpacing[1] - scale.noteSpacing[0]);
    return played;
  };

  // Deterministic scheduler advance (used by internal timer AND headless tests)
  MusicEngine.prototype.tick = function (dt) {
    var step = Math.max(0, safeNum(dt, 0));
    if (this.state === 'stopped' || !this.tabVisible || this.muted) {
      return this.getState();
    }

    this.stateElapsed += step;

    if (this.state === 'playing_phrase') {
      this._nextNoteIn -= step;
      if (this._nextNoteIn <= 0) {
        this._playMotifStep();
      }
      if (this.stateElapsed >= this.stateDuration) {
        // Transition to authentic Minecraft silent rest (45..90s)
        this.state = 'resting';
        this.stateElapsed = 0;
        this.stateDuration = this._pickRestDuration();
      }
    } else if (this.state === 'resting') {
      if (this.stateElapsed >= this.stateDuration) {
        // Rotate overworld modal scale and start a new gentle phrase (20..35s)
        this._overworldScaleIdx = (this._overworldScaleIdx + 1) % OVERWORLD_SCALE_KEYS.length;
        this.state = 'playing_phrase';
        this.stateElapsed = 0;
        this.stateDuration = this._pickPhraseDuration();
        this._nextNoteIn = 0.25;
      }
    }

    return this.getState();
  };

  MusicEngine.prototype.start = function () {
    if (this.state !== 'stopped') return;
    this.state = 'playing_phrase';
    this.stateElapsed = 0;
    this.stateDuration = this._pickPhraseDuration();
    this._nextNoteIn = 0.2;
    this._applyGain();

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && !this._visibilityHandler) {
      var self = this;
      this.tabVisible = document.visibilityState !== 'hidden';
      this._visibilityHandler = function () {
        self.setTabVisible(document.visibilityState !== 'hidden');
      };
      document.addEventListener('visibilitychange', this._visibilityHandler);
    }

    if (!this._timerId && typeof setInterval === 'function') {
      var engine = this;
      this._timerId = setInterval(function () {
        engine.tick(0.25);
      }, 250);
    }
  };

  MusicEngine.prototype.stop = function () {
    this.state = 'stopped';
    this.stateElapsed = 0;
    this.stateDuration = 0;
    if (this._timerId) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
    if (this._visibilityHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._visibilityHandler);
      this._visibilityHandler = null;
    }
    this._applyGain();
  };

  MusicEngine.prototype.getState = function () {
    var scale = this.getActiveScale();
    return {
      state: this.state,
      dimension: this.dimension,
      biome: this.biome,
      scaleId: scale.id,
      scaleMode: scale.mode,
      voice: scale.voice,
      musicVolume: this.musicVolume,
      muted: this.muted,
      tabVisible: this.tabVisible,
      stateElapsed: this.stateElapsed,
      stateDuration: this.stateDuration,
      notesPlayedCount: this._notesPlayedCount
    };
  };

  // =========================================================================
  // Public Namespace Export: MC.Atmosphere
  // =========================================================================

  var defaultParticles = new ParticlePool(DEFAULT_MAX_PARTICLES);
  var defaultMusic = new MusicEngine();

  MC.Atmosphere = {
    // Block-breaking crack stages (0..9)
    CRACK_STAGE_COUNT: CRACK_STAGE_COUNT,
    getCrackStage: getCrackStage,
    generateCrackTextures: generateCrackTextures,
    createCrackAtlasCanvas: createCrackAtlasCanvas,
    createCrackTextureArray: createCrackTextureArray,
    renderBlockCrack: renderBlockCrack,

    // Smooth biome color blending
    BIOME_PALETTES: BIOME_PALETTES,
    getBiomeColor: getBiomeColor,
    sampleBlendedBiomeColor: sampleBlendedBiomeColor,
    packRGB555: packRGB555,

    // Celestial sky, 8-phase moon, starfield & 3D drifting clouds
    MOON_PHASES: MOON_PHASES,
    CLOUD_HEIGHT: CLOUD_HEIGHT,
    getMoonPhase: getMoonPhase,
    generateSunTexture: generateSunTexture,
    generateMoonPhaseTexture: generateMoonPhaseTexture,
    generateStarfield: generateStarfield,
    getCelestialState: getCelestialState,
    buildCloudMeshData: buildCloudMeshData,
    renderSkyAndClouds: renderSkyAndClouds,

    // Rich Minecraft particle pool
    PARTICLE_TYPES: PARTICLE_TYPES,
    PARTICLE_PRESETS: PARTICLE_PRESETS,
    ParticlePool: ParticlePool,
    createParticlePool: function (maxParticles) { return new ParticlePool(maxParticles); },
    particles: defaultParticles,

    // C418-inspired generative ambient piano music
    MUSIC_SCALES: MUSIC_SCALES,
    MusicEngine: MusicEngine,
    createMusicEngine: function (opts) { return new MusicEngine(opts); },
    Music: defaultMusic
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
