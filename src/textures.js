(function (MC) {
  'use strict';

  var SIZE = 16;
  var LAYERS = Math.max(256, (MC.CONST && MC.CONST.TEX_COUNT) || 256);
  var LAYER_BYTES = SIZE * SIZE * 4;
  var SKIN_SIZE = 64;
  var SKIN_COUNT = Math.max(64, (MC.CONST && MC.CONST.SKIN_COUNT) || 64);
  var SKIN_LAYER_BYTES = SKIN_SIZE * SKIN_SIZE * 4;

  var cachedAtlas = null;
  var cachedSkinAtlas = null;
  var cachedSkinCanvases = null;
  var cachedItemPixels = null;
  var cachedIcons = null;

  function clampByte(v) {
    return v < 0 ? 0 : (v > 255 ? 255 : (v | 0));
  }

  function hash2D(x, y, seed) {
    var h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  }

  function makeRng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function setPx(buf, layer, x, y, r, g, b, a) {
    if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return;
    var i = layer * LAYER_BYTES + (y * SIZE + x) * 4;
    buf[i] = clampByte(r);
    buf[i + 1] = clampByte(g);
    buf[i + 2] = clampByte(b);
    buf[i + 3] = a === undefined ? 255 : clampByte(a);
  }

  function getPx(buf, layer, x, y) {
    var cx = ((x % SIZE) + SIZE) % SIZE;
    var cy = ((y % SIZE) + SIZE) % SIZE;
    var i = layer * LAYER_BYTES + (cy * SIZE + cx) * 4;
    return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
  }

  function copyLayer(buf, srcLayer, dstLayer) {
    var srcOff = srcLayer * LAYER_BYTES;
    var dstOff = dstLayer * LAYER_BYTES;
    for (var i = 0; i < LAYER_BYTES; i++) {
      buf[dstOff + i] = buf[srcOff + i];
    }
  }

  function fillLayer(buf, layer, fn) {
    for (var y = 0; y < SIZE; y++) {
      for (var x = 0; x < SIZE; x++) {
        var c = fn(x, y);
        setPx(buf, layer, x, y, c[0], c[1], c[2], c.length > 3 ? c[3] : 255);
      }
    }
  }

  function shade(rgb, factor) {
    return [rgb[0] * factor, rgb[1] * factor, rgb[2] * factor];
  }

  function mixRgb(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t
    ];
  }

  function drawDirt(buf, layer, seed) {
    fillLayer(buf, layer, function (x, y) {
      var n = hash2D(x, y, seed);
      var n2 = hash2D(x >> 1, y >> 1, seed + 17);
      var r = 134, g = 96, b = 67;
      var delta = (n - 0.5) * 28 + (n2 - 0.5) * 14;
      r += delta;
      g += delta * 0.82;
      b += delta * 0.65;
      if (n > 0.87) {
        r += 24; g += 20; b += 16; // small tan pebble
      } else if (n < 0.11) {
        r -= 24; g -= 19; b -= 14; // dark soil speck
      }
      return [r, g, b, 255];
    });
  }

  function drawStone(buf, layer, seed) {
    fillLayer(buf, layer, function (x, y) {
      var band = hash2D(x >> 2, y, seed + 3);
      var fine = hash2D(x, y, seed + 19);
      var streak = hash2D((x + (y >> 1)) & 15, y >> 1, seed + 41);
      var v = 124 + (band - 0.5) * 22 + (fine - 0.5) * 18 + (streak - 0.5) * 14;
      if (fine > 0.90) v += 14;
      if (fine < 0.08) v -= 16;
      return [v, v + 1, v + 3, 255];
    });
  }

  function drawOre(buf, layer, stoneLayer, seed, mainCol, hiCol, darkCol, clusterCount) {
    copyLayer(buf, stoneLayer, layer);
    var rng = makeRng(seed);
    var placed = [];
    for (var c = 0; c < clusterCount; c++) {
      var cx = 2 + Math.floor(rng() * 12);
      var cy = 2 + Math.floor(rng() * 12);
      var size = 3 + Math.floor(rng() * 3);
      var px = cx, py = cy;
      for (var k = 0; k < size; k++) {
        if (px >= 1 && px < 15 && py >= 1 && py < 15) {
          placed.push([px, py, k]);
        }
        var dir = Math.floor(rng() * 4);
        if (dir === 0) px++;
        else if (dir === 1) px--;
        else if (dir === 2) py++;
        else py--;
      }
    }
    for (var i = 0; i < placed.length; i++) {
      var x = placed[i][0], y = placed[i][1], idx = placed[i][2];
      // Subtle dark stone socket underneath for crisp contrast
      if (y + 1 < 15) {
        var under = getPx(buf, layer, x, y + 1);
        setPx(buf, layer, x, y + 1, under[0] * 0.78, under[1] * 0.78, under[2] * 0.78, 255);
      }
      var col = idx === 0 ? hiCol : (idx % 3 === 2 ? darkCol : mainCol);
      var jitter = (hash2D(x, y, seed + 99) - 0.5) * 14;
      setPx(buf, layer, x, y, col[0] + jitter, col[1] + jitter, col[2] + jitter, 255);
    }
  }

  function drawLogSide(buf, layer, base, dark, light, seed, isBirch) {
    if (isBirch) {
      fillLayer(buf, layer, function (x, y) {
        var n = hash2D(x, y, seed);
        var v = 228 + (n - 0.5) * 20;
        var rowNoise = hash2D(x >> 2, y, seed + 7);
        v += (rowNoise - 0.5) * 12;
        return [v, v - 2, v - 8, 255];
      });
      // Iconic horizontal dark birch knots
      var knots = [
        [2, 2, 4], [10, 3, 4], [5, 6, 5], [1, 9, 3], [9, 10, 5], [4, 13, 4], [12, 14, 3], [0, 14, 2]
      ];
      for (var k = 0; k < knots.length; k++) {
        var kx = knots[k][0], ky = knots[k][1], kw = knots[k][2];
        for (var dx = 0; dx < kw; dx++) {
          var xx = (kx + dx) & 15;
          var edge = (dx === 0 || dx === kw - 1);
          var c = edge ? [86, 82, 76] : [38, 36, 34];
          setPx(buf, layer, xx, ky, c[0], c[1], c[2], 255);
          if (!edge && ky + 1 < 16 && hash2D(xx, ky, seed + 55) > 0.45) {
            setPx(buf, layer, xx, ky + 1, 68, 65, 60, 255);
          }
        }
      }
      return;
    }

    fillLayer(buf, layer, function (x, y) {
      var stripe = hash2D(x, y >> 2, seed);
      var ridge = (x % 4 === 0) ? -0.35 : ((x % 4 === 2) ? 0.22 : 0.0);
      var n = hash2D(x, y, seed + 31);
      var t = Math.max(0, Math.min(1, 0.5 + ridge + (stripe - 0.5) * 0.55 + (n - 0.5) * 0.25));
      var c = t < 0.5 ? mixRgb(dark, base, t * 2) : mixRgb(base, light, (t - 0.5) * 2);
      return [c[0], c[1], c[2], 255];
    });
  }

  function drawLogTop(buf, layer, barkCol, ringA, ringB, seed) {
    fillLayer(buf, layer, function (x, y) {
      var isBorder = x === 0 || x === 15 || y === 0 || y === 15;
      var n = (hash2D(x, y, seed) - 0.5) * 18;
      if (isBorder) {
        return [barkCol[0] + n, barkCol[1] + n, barkCol[2] + n, 255];
      }
      var dx = Math.abs(x - 7.5);
      var dy = Math.abs(y - 7.5);
      var dist = Math.max(dx, dy) * 0.65 + Math.sqrt(dx * dx + dy * dy) * 0.35;
      var ring = Math.floor(dist * 1.45) % 2;
      var col = ring === 0 ? ringA : ringB;
      if (dx < 1.5 && dy < 1.5) col = shade(ringB, 0.85);
      return [col[0] + n * 0.7, col[1] + n * 0.7, col[2] + n * 0.7, 255];
    });
  }

  function drawPlanks(buf, layer, base, dark, light, seed) {
    var seams = [3, 11, 6, 14];
    fillLayer(buf, layer, function (x, y) {
      var row = y >> 2;
      var ry = y & 3;
      var isHorizSeam = (ry === 3);
      var isVertSeam = (x === seams[row]);
      var grain = hash2D(x >> 1, y, seed + row * 13);
      var fine = hash2D(x, y, seed + 71);
      var col = mixRgb(base, light, grain * 0.55);
      var j = (fine - 0.5) * 14;
      if (ry === 0) {
        col = mixRgb(col, light, 0.35);
      }
      if (isHorizSeam || isVertSeam) {
        col = shade(dark, 0.86);
      }
      return [col[0] + j, col[1] + j, col[2] + j, 255];
    });
  }

  function drawLeaves(buf, layer, dark, mid, light, seed) {
    fillLayer(buf, layer, function (x, y) {
      var cluster = hash2D(x >> 1, y >> 1, seed + 5);
      var fine = hash2D(x, y, seed + 29);
      var holeCheck = hash2D(x, y, seed + 83);
      // Authentic transparent cutouts (~22% transparent pixels)
      var isHole = (holeCheck < 0.22) && !((x === 7 || x === 8) && (y === 7 || y === 8));
      if (isHole) {
        return [dark[0], dark[1], dark[2], 0];
      }
      var t = cluster * 0.55 + fine * 0.45;
      var col = t < 0.45 ? mixRgb(dark, mid, t / 0.45) : mixRgb(mid, light, (t - 0.45) / 0.55);
      return [col[0], col[1], col[2], 255];
    });
  }

  function generateAtlas() {
    if (cachedAtlas) return cachedAtlas;
    var buf = new Uint8Array(LAYERS * LAYER_BYTES);

    // 0: GRASS_TOP
    fillLayer(buf, 0, function (x, y) {
      var n = hash2D(x, y, 101);
      var n2 = hash2D(x >> 1, y >> 1, 107);
      var g = 148 + (n - 0.5) * 32 + (n2 - 0.5) * 18;
      var r = g * 0.56 + (n - 0.5) * 8;
      var b = g * 0.36;
      if (n > 0.86) { r += 12; g += 18; b += 6; }
      if (n < 0.12) { r -= 14; g -= 20; b -= 8; }
      return [r, g, b, 255];
    });

    // 2: DIRT (generated before GRASS_SIDE so we can copy it)
    drawDirt(buf, 2, 202);

    // 1: GRASS_SIDE (dirt with ragged green overhang at y=0..4)
    copyLayer(buf, 2, 1);
    var overhang = [3, 4, 2, 3, 4, 4, 2, 3, 5, 3, 2, 4, 3, 4, 2, 3];
    for (var gx = 0; gx < SIZE; gx++) {
      var depth = overhang[gx];
      for (var gy = 0; gy < depth; gy++) {
        var gn = hash2D(gx, gy, 151);
        var gg = 144 + (gn - 0.5) * 28 - gy * 4;
        var gr = gg * 0.55;
        var gb = gg * 0.35;
        setPx(buf, 1, gx, gy, gr, gg, gb, 255);
      }
      // Subtle dark shadow lip right beneath grass fringe
      if (depth < SIZE) {
        var dp = getPx(buf, 1, gx, depth);
        setPx(buf, 1, gx, depth, dp[0] * 0.72, dp[1] * 0.72, dp[2] * 0.72, 255);
      }
    }

    // 3: STONE
    drawStone(buf, 3, 303);

    // 4: COBBLESTONE (distinct irregular rounded cobbles with dark crevices)
    var cobbleMap = [
      '0000111112222200',
      '0333144412555200',
      '0333144412555203',
      '0000000000222000',
      '6666777770000888',
      '69967AAA7BBBB8C8',
      '69967AAA7BDDD8C8',
      '666677777BBBB888',
      '0000000000000000',
      'EEE0FFFFF0GGGG0E',
      'EHE0FIIIF0GJJG0E',
      'EEE0FIIIF0GJJG0E',
      '0000FFFFF0000000',
      'KKKK0000LLLL0MMM',
      'KNNKPPPP LLL0MQM',
      'KKKKPPPP00000MMM'
    ];
    fillLayer(buf, 4, function (x, y) {
      var ch = cobbleMap[y].charAt(x);
      var n = (hash2D(x, y, 404) - 0.5) * 18;
      if (ch === '0' || ch === ' ') {
        return [64 + n * 0.5, 64 + n * 0.5, 67 + n * 0.5, 255];
      }
      var upDiff = cobbleMap[(y + 15) & 15].charAt(x) !== ch;
      var leftDiff = cobbleMap[y].charAt((x + 15) & 15) !== ch;
      var downDiff = cobbleMap[(y + 1) & 15].charAt(x) !== ch;
      var rightDiff = cobbleMap[y].charAt((x + 1) & 15) !== ch;
      var base = 112 + (ch.charCodeAt(0) % 5) * 8;
      if (upDiff || leftDiff) base += 20;
      if (downDiff || rightDiff) base -= 24;
      return [base + n, base + n, base + n + 2, 255];
    });

    // 5: SAND (authentic Java Edition warm sunlit desert sand with crisp fine quartz/ochre grain)
    fillLayer(buf, 5, function (x, y) {
      var n = hash2D(x, y, 505);
      var n2 = hash2D(x >> 1, y >> 1, 509);
      var d = (n - 0.5) * 28 + (n2 - 0.5) * 14;
      var r = 224 + d, g = 208 + d * 0.92, b = 158 + d * 0.78;
      if (n > 0.88) { r += 16; g += 15; b += 14; }
      else if (n < 0.11) { r -= 22; g -= 20; b -= 16; }
      return [r, g, b, 255];
    });

    // 6: SANDSTONE_TOP (crisp cut sandstone bevel with warm mineral speckle)
    fillLayer(buf, 6, function (x, y) {
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var inner = (x === 1 || x === 14 || y === 1 || y === 14);
      var n = (hash2D(x, y, 606) - 0.5) * 22;
      var band = (hash2D(x >> 1, y >> 1, 613) - 0.5) * 12;
      var r = 225 + n + band, g = 211 + (n + band) * 0.9, b = 160 + (n + band) * 0.78;
      if (border) { r -= 24; g -= 22; b -= 16; }
      else if (inner) { r += 12; g += 10; b += 8; }
      return [r, g, b, 255];
    });

    // 7: SANDSTONE_SIDE
    fillLayer(buf, 7, function (x, y) {
      var n = (hash2D(x, y, 707) - 0.5) * 16;
      var r = 219 + n, g = 205 + n * 0.9, b = 154 + n * 0.78;
      if (y === 0) { r += 10; g += 9; b += 8; }
      else if (y === 3 || y === 11) { r -= 26; g -= 24; b -= 18; }
      else if (y === 4 || y === 12) { r += 10; g += 8; b += 6; }
      else if (y === 1 || y === 2) {
        if ((x % 4) === 0) { r -= 18; g -= 16; b -= 12; }
      }
      return [r, g, b, 255];
    });

    // 8: GRAVEL
    fillLayer(buf, 8, function (x, y) {
      var n = hash2D(x, y, 808);
      var n2 = hash2D(x >> 1, y >> 1, 811);
      var v = 122 + (n - 0.5) * 62 + (n2 - 0.5) * 26;
      var warm = (n > 0.65) ? 9 : ((n < 0.3) ? -4 : 0);
      return [v + warm, v + warm * 0.5, v - warm * 0.3, 255];
    });

    // 9: CLAY (authentic Java Edition blue-grey river clay with layered mineral patches & crevices)
    fillLayer(buf, 9, function (x, y) {
      var n = hash2D(x, y, 909);
      var clump = hash2D(x >> 1, y >> 1, 919);
      var streak = hash2D((x + (y >> 1)) >> 1, y >> 1, 929);
      var d = (n - 0.5) * 22 + (clump - 0.5) * 20;
      var r = 156 + d, g = 162 + d, b = 178 + d;
      if (streak < 0.18) { r -= 22; g -= 20; b -= 18; }
      else if (n > 0.86) { r += 16; g += 16; b += 14; }
      return [r, g, b, 255];
    });

    // 10: SNOW (crisp Java Edition snow with subtle cool ice-blue drift shadows & frost highlights)
    fillLayer(buf, 10, function (x, y) {
      var n = hash2D(x, y, 1010);
      var drift = hash2D(x >> 1, y >> 1, 1021);
      var r = 244, g = 250, b = 255;
      if (drift < 0.28 || n < 0.16) {
        r = 222 + n * 12;
        g = 236 + n * 10;
        b = 250 + n * 5;
      } else if (n > 0.78) {
        r = 253; g = 255; b = 255;
      } else {
        var d = (n - 0.5) * 14;
        r += d * 0.9; g += d * 0.6; b += d * 0.3;
      }
      return [r, g, b, 255];
    });

    // 11: ICE (translucent frosty blue with crisp white diagonal reflections)
    fillLayer(buf, 11, function (x, y) {
      var n = (hash2D(x, y, 1111) - 0.5) * 14;
      var r = 136 + n, g = 186 + n, b = 248 + n * 0.5, a = 182;
      if (x === 0 || x === 15 || y === 0 || y === 15) {
        r += 24; g += 22; b += 12; a = 212;
      }
      var diag1 = (x + y === 6 || x + y === 7) && x >= 2 && x <= 6;
      var diag2 = (x + y === 17 || x + y === 18) && x >= 8 && x <= 13;
      var diag3 = (x + y === 12) && x >= 4 && x <= 8;
      if (diag1 || diag2 || diag3) {
        r = 228; g = 244; b = 255; a = 224;
      }
      return [r, g, b, a];
    });

    // 12: BEDROCK
    fillLayer(buf, 12, function (x, y) {
      var n = hash2D(x, y, 1212);
      var n2 = hash2D(x >> 1, y >> 1, 1217);
      var v = n < 0.28 ? 24 : (n > 0.78 ? 114 : (46 + n2 * 48));
      return [v, v, v + 2, 255];
    });

    // 13: WATER (translucent rich blue with layered wave bands)
    fillLayer(buf, 13, function (x, y) {
      var wave = Math.sin(x * 0.78 + y * 0.45) * 0.5 + Math.cos(y * 0.9 - x * 0.35) * 0.5;
      var n = (hash2D(x, y, 1313) - 0.5) * 14;
      var r = 38 + wave * 12 + n * 0.6;
      var g = 112 + wave * 20 + n;
      var b = 214 + wave * 18 + n * 0.8;
      if (wave > 0.65) { r += 26; g += 28; b += 22; }
      return [r, g, b, 192];
    });

    // 14: LAVA (bright molten orange/yellow magma + dark volcanic crust pockets)
    fillLayer(buf, 14, function (x, y) {
      var w1 = Math.sin(x * 0.62 + Math.cos(y * 0.55) * 1.6);
      var w2 = Math.cos(y * 0.72 - Math.sin(x * 0.48) * 1.4);
      var heat = (w1 + w2) * 0.25 + 0.5 + (hash2D(x, y, 1414) - 0.5) * 0.26;
      if (heat > 0.78) {
        return [255, 242, 132, 250]; // white-yellow hot core
      } else if (heat > 0.52) {
        return [252, 152 + (heat - 0.52) * 280, 26, 250]; // glowing molten orange
      } else if (heat > 0.26) {
        return [214, 68 + (heat - 0.26) * 200, 14, 250]; // crimson magma
      }
      return [116, 28, 12, 250]; // cooled crust pocket
    });

    // 15..18: OAK
    drawLogSide(buf, 15, [108, 82, 50], [66, 48, 28], [136, 106, 68], 1515, false);
    drawLogTop(buf, 16, [98, 74, 44], [186, 150, 98], [156, 122, 74], 1616);
    drawPlanks(buf, 17, [168, 134, 82], [116, 88, 50], [194, 158, 102], 1717);
    drawLeaves(buf, 18, [46, 98, 34], [74, 142, 46], [112, 176, 66], 1818);

    // 19..22: BIRCH
    drawLogSide(buf, 19, [224, 222, 214], [44, 42, 40], [244, 242, 236], 1919, true);
    drawLogTop(buf, 20, [218, 216, 208], [214, 196, 152], [186, 168, 124], 2020);
    drawPlanks(buf, 21, [208, 192, 142], [156, 140, 98], [228, 214, 166], 2121);
    drawLeaves(buf, 22, [74, 126, 48], [108, 166, 66], [148, 198, 88], 2222);

    // 23..26: SPRUCE (deep dark furrowed bark with crisp sunlit bark ridges)
    drawLogSide(buf, 23, [64, 44, 28], [30, 19, 12], [104, 74, 46], 2323, false);
    drawLogTop(buf, 24, [58, 40, 24], [134, 98, 62], [104, 74, 44], 2424);
    drawPlanks(buf, 25, [112, 80, 48], [74, 50, 28], [134, 98, 62], 2525);
    drawLeaves(buf, 26, [34, 70, 48], [52, 98, 66], [76, 128, 86], 2626);

    // 27..31: ORES
    drawOre(buf, 27, 3, 2727, [38, 38, 42], [68, 68, 74], [18, 18, 22], 7);       // COAL_ORE
    drawOre(buf, 28, 3, 2828, [216, 174, 144], [242, 212, 186], [164, 122, 96], 6); // IRON_ORE
    drawOre(buf, 29, 3, 2929, [246, 208, 54], [255, 244, 140], [198, 144, 22], 6);  // GOLD_ORE
    drawOre(buf, 30, 3, 3030, [68, 232, 234], [186, 255, 255], [32, 168, 178], 6);  // DIAMOND_ORE
    drawOre(buf, 31, 3, 3131, [224, 34, 34], [255, 114, 96], [146, 16, 16], 7);     // REDSTONE_ORE

    // 32: CRAFTING_TOP (warm oak frame + crisp 3x3 crafting grid)
    fillLayer(buf, 32, function (x, y) {
      var n = (hash2D(x, y, 3232) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      if (border) return [124 + n, 88 + n * 0.8, 52 + n * 0.6, 255];
      var gx = x - 1, gy = y - 1;
      var isGridLine = (gx === 4 || gx === 9 || gy === 4 || gy === 9);
      if (isGridLine) return [72 + n * 0.5, 48 + n * 0.5, 26 + n * 0.4, 255];
      var checker = (((gx < 4 ? 0 : (gx < 9 ? 1 : 2)) + (gy < 4 ? 0 : (gy < 9 ? 1 : 2))) & 1);
      var base = checker ? [196, 152, 98] : [182, 138, 86];
      return [base[0] + n, base[1] + n, base[2] + n, 255];
    });

    // 33: CRAFTING_SIDE (oak planks + dark header trim + hanging saw & hammer)
    copyLayer(buf, 17, 33);
    for (var cx = 0; cx < SIZE; cx++) {
      setPx(buf, 33, cx, 0, 118, 82, 48, 255);
      setPx(buf, 33, cx, 1, 96, 66, 36, 255);
      setPx(buf, 33, cx, 2, 136, 98, 58, 255);
      setPx(buf, 33, cx, 15, 98, 68, 38, 255);
    }
    for (var cy = 0; cy < SIZE; cy++) {
      setPx(buf, 33, 0, cy, 108, 74, 42, 255);
      setPx(buf, 33, 15, cy, 108, 74, 42, 255);
    }
    // Saw on left (x=3..6, y=4..12)
    setPx(buf, 33, 4, 4, 112, 66, 32, 255);
    setPx(buf, 33, 5, 4, 112, 66, 32, 255);
    setPx(buf, 33, 4, 5, 86, 50, 24, 255);
    for (var sy = 6; sy <= 12; sy++) {
      setPx(buf, 33, 4, sy, 188, 194, 202, 255);
      setPx(buf, 33, 5, sy, (sy & 1) ? 142 : 216, (sy & 1) ? 148 : 222, (sy & 1) ? 156 : 230, 255);
    }
    // Hammer on right (x=9..12, y=4..12)
    setPx(buf, 33, 9, 5, 162, 168, 176, 255);
    setPx(buf, 33, 10, 5, 204, 210, 218, 255);
    setPx(buf, 33, 11, 5, 192, 198, 206, 255);
    setPx(buf, 33, 12, 5, 136, 142, 150, 255);
    setPx(buf, 33, 10, 6, 148, 154, 162, 255);
    setPx(buf, 33, 11, 6, 148, 154, 162, 255);
    for (var hy = 7; hy <= 12; hy++) {
      setPx(buf, 33, 10, hy, 126, 84, 44, 255);
    }

    // 36: FURNACE_SIDE (dressed masonry stone)
    fillLayer(buf, 36, function (x, y) {
      var n = (hash2D(x, y, 3636) - 0.5) * 18;
      var v = 122 + n;
      if (y === 0 || y === 15 || y === 8) v -= 28;
      if (y < 8 && (x === 0 || x === 8)) v -= 22;
      if (y >= 8 && (x === 4 || x === 12)) v -= 22;
      if (y === 1 || y === 9) v += 14;
      return [v, v, v + 2, 255];
    });

    // 37: FURNACE_TOP (bordered smooth furnace stone cap)
    fillLayer(buf, 37, function (x, y) {
      var n = (hash2D(x, y, 3737) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var inner = (x === 1 || x === 14 || y === 1 || y === 14);
      var v = border ? 94 : (inner ? 142 : 126);
      return [v + n, v + n, v + n + 2, 255];
    });

    // 34: FURNACE_FRONT (stone frame + dark arched hearth + upper vent)
    copyLayer(buf, 36, 34);
    for (var fx = 2; fx <= 13; fx++) {
      // Upper dark vent slit (y=3..5)
      for (var fy = 3; fy <= 5; fy++) {
        var darkV = (fy === 3) ? 24 : 38;
        setPx(buf, 34, fx, fy, darkV, darkV, darkV + 2, 255);
      }
      // Stone divider bar (y=6..8)
      setPx(buf, 34, fx, 6, 136, 136, 140, 255);
      setPx(buf, 34, fx, 7, 118, 118, 122, 255);
      setPx(buf, 34, fx, 8, 96, 96, 100, 255);
    }
    // Lower hearth opening (x=3..12, y=9..14)
    for (var hx = 3; hx <= 12; hx++) {
      for (var hy = 9; hy <= 14; hy++) {
        if (hy === 9 && (hx === 3 || hx === 12)) continue;
        var hv = (hy === 14) ? 54 : 20;
        setPx(buf, 34, hx, hy, hv, hv, hv + 2, 255);
      }
    }

    // 35: FURNACE_LIT_FRONT (roaring glowing orange/yellow flames inside hearth)
    copyLayer(buf, 34, 35);
    for (var lx = 3; lx <= 12; lx++) {
      for (var ly = 9; ly <= 14; ly++) {
        if (ly === 9 && (lx === 3 || lx === 12)) continue;
        var distC = Math.abs(lx - 7.5);
        var fl = hash2D(lx, ly, 3535);
        if (ly >= 12 && distC < 3.6) {
          setPx(buf, 35, lx, ly, 255, 242, 136, 255); // hot yellow-white core
        } else if (ly >= 10 && distC < 4.3 + fl) {
          setPx(buf, 35, lx, ly, 255, 142 + fl * 70, 24, 255); // bright orange flame
        } else {
          setPx(buf, 35, lx, ly, 206, 58, 18, 255); // red ember glow
        }
      }
    }
    // Warm glow reflected on stone sill
    for (var rx = 2; rx <= 13; rx++) {
      var p15 = getPx(buf, 35, rx, 15);
      setPx(buf, 35, rx, 15, p15[0] + 55, p15[1] + 22, p15[2], 255);
      var p8 = getPx(buf, 35, rx, 8);
      setPx(buf, 35, rx, 8, p8[0] + 45, p8[1] + 18, p8[2], 255);
    }

    // 38..40: CHEST (FRONT, SIDE, TOP)
    function drawChestFace(layer, isFront, isTop, seed) {
      fillLayer(buf, layer, function (x, y) {
        var border = (x === 0 || x === 15 || y === 0 || y === 15);
        var innerBorder = (x === 1 || x === 14 || y === 1 || y === 14);
        var n = (hash2D(x, y, seed) - 0.5) * 14;
        var grain = hash2D(isTop ? x : (x >> 1), isTop ? (y >> 1) : y, seed + 13);
        var r = 178 + grain * 22 + n;
        var g = 122 + grain * 16 + n * 0.8;
        var b = 52 + grain * 8 + n * 0.5;
        if (border) return [64 + n * 0.4, 42 + n * 0.3, 18, 255];
        if (innerBorder) return [124 + n * 0.5, 82 + n * 0.4, 34, 255];
        if (!isTop && y === 5) return [54, 36, 16, 255]; // lid split seam
        if (!isTop && y === 6) return [136, 90, 38, 255];
        if (isFront && x >= 7 && x <= 8 && y >= 4 && y <= 7) {
          // Crisp silver/iron clasp latch
          if (y === 4) return [228, 232, 236, 255];
          if (y === 7) return [114, 118, 124, 255];
          return x === 7 ? [196, 200, 206, 255] : [162, 166, 172, 255];
        }
        return [r, g, b, 255];
      });
    }
    drawChestFace(38, true, false, 3838);
    drawChestFace(39, false, false, 3939);
    drawChestFace(40, false, true, 4040);

    // 41: TORCH (transparent bg + wooden stick + glowing flame tip)
    fillLayer(buf, 41, function () { return [0, 0, 0, 0]; });
    for (var ty = 7; ty <= 15; ty++) {
      var tn = (hash2D(7, ty, 4141) - 0.5) * 18;
      setPx(buf, 41, 7, ty, 134 + tn, 94 + tn * 0.8, 52 + tn * 0.5, 255);
      setPx(buf, 41, 8, ty, 102 + tn, 68 + tn * 0.8, 36 + tn * 0.5, 255);
    }
    // Dark charred top of stick
    setPx(buf, 41, 7, 7, 74, 52, 32, 255);
    setPx(buf, 41, 8, 7, 62, 42, 24, 255);
    // Glowing flame (y=3..6)
    setPx(buf, 41, 7, 3, 255, 160, 32, 255);
    setPx(buf, 41, 8, 3, 255, 136, 24, 255);
    setPx(buf, 41, 6, 4, 255, 118, 22, 255);
    setPx(buf, 41, 7, 4, 255, 224, 86, 255);
    setPx(buf, 41, 8, 4, 255, 212, 68, 255);
    setPx(buf, 41, 9, 4, 255, 108, 20, 255);
    setPx(buf, 41, 6, 5, 246, 102, 20, 255);
    setPx(buf, 41, 7, 5, 255, 252, 198, 255);
    setPx(buf, 41, 8, 5, 255, 246, 164, 255);
    setPx(buf, 41, 9, 5, 242, 92, 18, 255);
    setPx(buf, 41, 7, 6, 255, 196, 56, 255);
    setPx(buf, 41, 8, 6, 255, 174, 42, 255);

    // 42: GLASS (authentic Java Edition beveled cyan-white border + diagonal sparkle streaks + clear center)
    fillLayer(buf, 42, function (x, y) {
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      if (border) {
        var corner = (x === 0 || x === 15) && (y === 0 || y === 15);
        var topLeft = (x === 0 || y === 0);
        if (corner) return [134, 188, 208, 238];
        return topLeft ? [214, 244, 252, 232] : [162, 212, 228, 224];
      }
      var innerCorner = ((x === 1 || x === 14) && (y === 1 || y === 14));
      if (innerCorner) return [192, 234, 246, 176];
      var shine1 = (x + y === 6) && x >= 2 && x <= 4;
      var shine1b = (x + y === 5) && x === 2;
      var shine2 = (x + y === 15) && x >= 7 && x <= 8;
      var shine3 = (x + y === 23) && x >= 11 && x <= 13;
      var shine3b = (x + y === 24) && x === 13;
      if (shine1 || shine1b || shine2 || shine3 || shine3b) {
        return [244, 254, 255, 208];
      }
      return [200, 238, 248, 24];
    });

    // 43: BRICKS (terracotta bricks + pale gray-tan mortar)
    fillLayer(buf, 43, function (x, y) {
      var row = y >> 2;
      var ry = y & 3;
      var offX = (row & 1) ? 4 : 0;
      var bx = (x + offX) & 7;
      var isMortar = (ry === 3 || bx === 7);
      var n = (hash2D(x, y, 4343) - 0.5) * 18;
      if (isMortar) {
        return [196 + n * 0.5, 190 + n * 0.5, 178 + n * 0.5, 255];
      }
      var brickSeed = hash2D(((x + offX) >> 3) + row * 7, row, 4351);
      var r = 158 + (brickSeed - 0.5) * 28 + n;
      var g = 74 + (brickSeed - 0.5) * 16 + n * 0.6;
      var b = 56 + (brickSeed - 0.5) * 12 + n * 0.5;
      if (ry === 0) { r += 12; g += 8; b += 6; }
      return [r, g, b, 255];
    });

    // 44: TNT_TOP (4x4 bundle of dynamite ends + dark center fuses)
    fillLayer(buf, 44, function (x, y) {
      var gx = x & 3, gy = y & 3;
      var n = (hash2D(x, y, 4444) - 0.5) * 12;
      if (gx === 0 || gy === 0) return [96 + n, 24, 18, 255];
      if (gx === 2 && gy === 2) return [36, 34, 34, 255]; // dark fuse tip
      if ((gx === 1 && gy === 1) || (gx === 3 && gy === 3)) return [226, 206, 178, 255];
      return [196 + n, 46 + n * 0.5, 34, 255];
    });

    // 45: TNT_SIDE (red dynamite casing + crisp white band with black "TNT" letters!)
    fillLayer(buf, 45, function (x, y) {
      var n = (hash2D(x, y, 4545) - 0.5) * 14;
      if (y >= 5 && y <= 10) {
        var wv = (y === 5 || y === 10) ? 218 : 242;
        return [wv + n * 0.4, wv + n * 0.4, wv - 4 + n * 0.4, 255];
      }
      var seam = (x & 3) === 0;
      var r = seam ? 148 : 204;
      var g = seam ? 32 : 46;
      var b = seam ? 24 : 34;
      if (y === 0 || y === 15) { r -= 32; g -= 10; b -= 8; }
      return [r + n, g + n * 0.5, b + n * 0.4, 255];
    });
    // Pixel-art "TNT" on y=6..9
    var tntGlyph = [
      '111010010111',
      '010011010010',
      '010010110010',
      '010010010010'
    ];
    for (var ty2 = 0; ty2 < 4; ty2++) {
      for (var tx2 = 0; tx2 < 12; tx2++) {
        if (tntGlyph[ty2].charAt(tx2) === '1') {
          setPx(buf, 45, tx2 + 2, ty2 + 6, 28, 26, 28, 255);
        }
      }
    }

    // 46: TNT_BOTTOM
    fillLayer(buf, 46, function (x, y) {
      var gx = x & 3, gy = y & 3;
      var n = (hash2D(x, y, 4646) - 0.5) * 14;
      if (gx === 0 || gy === 0) return [84 + n, 22, 16, 255];
      return [178 + n, 42 + n * 0.4, 30, 255];
    });

    // 47: CACTUS_TOP
    fillLayer(buf, 47, function (x, y) {
      var n = (hash2D(x, y, 4747) - 0.5) * 14;
      var dx = Math.abs(x - 7.5), dy = Math.abs(y - 7.5);
      var edge = Math.max(dx, dy);
      if (edge > 6.4) return [42 + n, 92 + n, 36, 255];
      if (edge < 2.2) return [126 + n, 166 + n, 76, 255];
      return [76 + n, 134 + n, 54, 255];
    });

    // 48: CACTUS_SIDE (ribbed vertical green ridges + dark spines)
    fillLayer(buf, 48, function (x, y) {
      var n = (hash2D(x, y, 4848) - 0.5) * 12;
      var rib = x & 3;
      var r = 68, g = 132, b = 48;
      if (rib === 0) { r = 42; g = 92; b = 34; }
      else if (rib === 2) { r = 96; g = 158; b = 64; }
      if ((rib === 1 || rib === 3) && ((y + (x >> 2) * 3) % 5 === 1)) {
        return [24, 34, 18, 255]; // dark cactus spine
      }
      return [r + n, g + n, b + n, 255];
    });

    // 49: TALL_GRASS (transparent bg + lush curving multi-tone green blades)
    fillLayer(buf, 49, function () { return [0, 0, 0, 0]; });
    var blades = [
      [2, 15, 1, 7], [4, 15, 3, 4], [6, 15, 6, 3], [8, 15, 9, 2],
      [10, 15, 11, 5], [12, 15, 13, 4], [14, 15, 14, 8], [5, 15, 7, 6], [11, 15, 9, 7]
    ];
    for (var bi = 0; bi < blades.length; bi++) {
      var bx0 = blades[bi][0], by0 = blades[bi][1], bx1 = blades[bi][2], by1 = blades[bi][3];
      var steps = by0 - by1;
      for (var s = 0; s <= steps; s++) {
        var t = s / steps;
        var px = Math.round(bx0 + (bx1 - bx0) * t * t);
        var py = Math.round(by0 - s);
        var bright = 0.72 + t * 0.45 + (hash2D(px, py, 4949 + bi) - 0.5) * 0.14;
        setPx(buf, 49, px, py, 74 * bright, 148 * bright, 46 * bright, 255);
      }
    }

    // 50: POPPY (crimson blossom + slender green stem)
    fillLayer(buf, 50, function () { return [0, 0, 0, 0]; });
    var poppyArt = [
      '................',
      '................',
      '......RRRR......',
      '.....RHRRRR.....',
      '.....RRDDRR.....',
      '.....RRRRRR.....',
      '......RRRR......',
      '.......GG.......',
      '.......G........',
      '.....G.G..G.....',
      '......GGGg......',
      '.......G........',
      '.......g........',
      '......gG........',
      '.......G........',
      '.......g........'
    ];
    for (var py2 = 0; py2 < SIZE; py2++) {
      for (var px2 = 0; px2 < SIZE; px2++) {
        var pc = poppyArt[py2].charAt(px2);
        if (pc === 'R') setPx(buf, 50, px2, py2, 218, 28, 32, 255);
        else if (pc === 'H') setPx(buf, 50, px2, py2, 252, 86, 74, 255);
        else if (pc === 'D') setPx(buf, 50, px2, py2, 68, 18, 22, 255);
        else if (pc === 'G') setPx(buf, 50, px2, py2, 68, 142, 46, 255);
        else if (pc === 'g') setPx(buf, 50, px2, py2, 48, 108, 34, 255);
      }
    }

    // 51: DANDELION (golden yellow bloom + green stem)
    fillLayer(buf, 51, function () { return [0, 0, 0, 0]; });
    var dandArt = [
      '................',
      '................',
      '................',
      '......YYYY......',
      '.....YLWYYY.....',
      '.....YYOYYY.....',
      '......YYYY......',
      '.......GG.......',
      '.......G........',
      '......GG.G......',
      '.......GG.......',
      '.......G........',
      '.......g........',
      '.......G........',
      '......gG........',
      '.......g........'
    ];
    for (var dy2 = 0; dy2 < SIZE; dy2++) {
      for (var dx2 = 0; dx2 < SIZE; dx2++) {
        var dc = dandArt[dy2].charAt(dx2);
        if (dc === 'Y') setPx(buf, 51, dx2, dy2, 248, 214, 36, 255);
        else if (dc === 'L') setPx(buf, 51, dx2, dy2, 255, 242, 118, 255);
        else if (dc === 'W') setPx(buf, 51, dx2, dy2, 255, 250, 178, 255);
        else if (dc === 'O') setPx(buf, 51, dx2, dy2, 218, 162, 22, 255);
        else if (dc === 'G') setPx(buf, 51, dx2, dy2, 74, 152, 48, 255);
        else if (dc === 'g') setPx(buf, 51, dx2, dy2, 52, 116, 36, 255);
      }
    }

    // 52: SUGAR_CANE (3 segmented lime/jade bamboo stalks + side leaves)
    fillLayer(buf, 52, function () { return [0, 0, 0, 0]; });
    var stalks = [3, 8, 12];
    for (var si = 0; si < stalks.length; si++) {
      var sx = stalks[si];
      for (var sy2 = 0; sy2 < SIZE; sy2++) {
        var node = ((sy2 + si * 2) % 5 === 0);
        setPx(buf, 52, sx, sy2, node ? 156 : 114, node ? 216 : 186, node ? 92 : 68, 255);
        setPx(buf, 52, sx + 1, sy2, node ? 124 : 84, node ? 184 : 154, node ? 68 : 48, 255);
        if (node && sy2 > 1 && sy2 < 14) {
          var side = (si & 1) ? -1 : 2;
          setPx(buf, 52, sx + side, sy2 - 1, 134, 202, 78, 255);
        }
      }
    }

    // 53: LADDER (two wooden rails + 4 rungs on transparent bg)
    fillLayer(buf, 53, function () { return [0, 0, 0, 0]; });
    for (var ly2 = 0; ly2 < SIZE; ly2++) {
      var ln = (hash2D(2, ly2, 5353) - 0.5) * 14;
      setPx(buf, 53, 2, ly2, 158 + ln, 116 + ln * 0.8, 66 + ln * 0.5, 255);
      setPx(buf, 53, 3, ly2, 122 + ln, 86 + ln * 0.8, 46 + ln * 0.5, 255);
      setPx(buf, 53, 12, ly2, 158 + ln, 116 + ln * 0.8, 66 + ln * 0.5, 255);
      setPx(buf, 53, 13, ly2, 122 + ln, 86 + ln * 0.8, 46 + ln * 0.5, 255);
    }
    var rungs = [2, 6, 10, 14];
    for (var ri = 0; ri < rungs.length; ri++) {
      var ry2 = rungs[ri];
      for (var rx2 = 1; rx2 <= 14; rx2++) {
        var rn = (hash2D(rx2, ry2, 5361) - 0.5) * 14;
        setPx(buf, 53, rx2, ry2, 174 + rn, 130 + rn * 0.8, 76 + rn * 0.5, 255);
        setPx(buf, 53, rx2, ry2 + 1, 128 + rn, 92 + rn * 0.8, 50 + rn * 0.5, 255);
      }
    }

    // 54: WOOL (authentic Java Edition interlocking 2x2 knit-wool pixel weave)
    fillLayer(buf, 54, function (x, y) {
      var bx = x >> 1, by = y >> 1;
      var horz = ((bx + by) & 1) === 0;
      var rib = horz ? ((y & 1) === 0 ? 10 : -8) : ((x & 1) === 0 ? 8 : -10);
      var tuck = ((x & 3) === 3 && (y & 3) === 3) ? -14 : 0;
      var n = (hash2D(x, y, 5454) - 0.5) * 16;
      var v = 232 + rib + tuck + n;
      return [v, v - 1, v - 5, 255];
    });

    // 55..62: CRACK_0..CRACK_7 (8 progressive dark fracture overlays on transparent bg)
    var crackBranches = [
      [[7, 7], [8, 7], [8, 8], [7, 8], [6, 7], [9, 8]],
      [[6, 6], [5, 6], [5, 5], [9, 9], [10, 9], [10, 10], [8, 6], [7, 9]],
      [[4, 5], [4, 4], [3, 4], [11, 10], [11, 11], [12, 11], [9, 6], [10, 5], [6, 9], [5, 10]],
      [[2, 4], [2, 3], [1, 2], [12, 12], [13, 12], [14, 13], [11, 5], [12, 4], [4, 10], [3, 11], [8, 5], [7, 10]],
      [[1, 1], [0, 1], [14, 14], [15, 14], [13, 3], [14, 2], [2, 12], [1, 13], [8, 4], [9, 3], [7, 11], [6, 12], [5, 8], [4, 8]],
      [[15, 1], [15, 2], [0, 13], [0, 14], [9, 2], [10, 1], [6, 13], [5, 14], [3, 8], [2, 7], [11, 8], [12, 8], [13, 9], [6, 4], [5, 3]],
      [[10, 0], [11, 0], [5, 15], [4, 15], [1, 7], [0, 6], [14, 8], [15, 9], [4, 2], [3, 1], [12, 13], [11, 14], [13, 6], [14, 6], [3, 13], [2, 14]],
      [[0, 0], [15, 15], [15, 0], [0, 15], [7, 1], [7, 0], [8, 14], [8, 15], [1, 9], [2, 10], [13, 1], [12, 2], [6, 2], [9, 13], [4, 6], [11, 6], [10, 12], [3, 5]]
    ];
    for (var stage = 0; stage < 8; stage++) {
      var layerIdx = 55 + stage;
      fillLayer(buf, layerIdx, function () { return [0, 0, 0, 0]; });
      for (var st = 0; st <= stage; st++) {
        var pts = crackBranches[st];
        for (var pi = 0; pi < pts.length; pi++) {
          var cx2 = pts[pi][0], cy2 = pts[pi][1];
          var alpha = 175 + Math.min(60, stage * 8);
          setPx(buf, layerIdx, cx2, cy2, 16, 14, 14, alpha);
          // Thicken fractures in later stages for dramatic break feedback
          if (stage >= 4 && st <= stage - 3) {
            var nx = cx2 + ((pi & 1) ? 1 : -1);
            if (nx >= 0 && nx < SIZE) {
              var cur = getPx(buf, layerIdx, nx, cy2);
              if (cur[3] === 0) {
                setPx(buf, layerIdx, nx, cy2, 24, 22, 22, 148);
              }
            }
          }
        }
      }
    }

    // 63: solid white fallback for untextured colored mob/particle boxes
    fillLayer(buf, 63, function () { return [255, 255, 255, 255]; });

    // 64: OBSIDIAN (deep purple-black crystalline facets)
    fillLayer(buf, 64, function (x, y) {
      var n = hash2D(x, y, 6464);
      var facet = hash2D((x + (y >> 1)) >> 1, y >> 1, 6471);
      var streak = hash2D((x - y + 32) & 15, (x + y) >> 1, 6483);
      var r = 20, g = 14, b = 32;
      if (facet > 0.72 && n > 0.42) {
        r = 68; g = 38; b = 108; // violet crystal glint
        if (n > 0.80) { r = 102; g = 62; b = 152; }
      } else if (streak > 0.78) {
        r = 46; g = 26; b = 76; // deep amethyst ridge
      } else if (n < 0.22 || facet < 0.22) {
        r = 10; g = 8; b = 16; // volcanic crevice
      } else {
        r = 22 + n * 16;
        g = 15 + n * 10;
        b = 36 + n * 24;
      }
      return [r, g, b, 255];
    });

    // 65: NETHERRACK (craggy dark crimson/blood-red stone)
    fillLayer(buf, 65, function (x, y) {
      var n = hash2D(x, y, 6565);
      var clump = hash2D(x >> 1, y >> 1, 6577);
      var crack = hash2D((x + (y & 3)) & 15, y >> 1, 6589);
      var r = 108, g = 38, b = 38;
      var d = (n - 0.5) * 34 + (clump - 0.5) * 28;
      r += d;
      g += d * 0.45;
      b += d * 0.45;
      if (crack < 0.19) {
        r = 58 + n * 16; g = 18 + n * 8; b = 20 + n * 8; // dark craggy pit
      } else if (n > 0.86) {
        r = 158; g = 78; b = 70; // pale dusty quartz-blood highlight
      } else if (clump > 0.74) {
        r += 20; g += 8; b += 6;
      }
      return [r, g, b, 255];
    });

    // 66: GLOWSTONE (warm amber/gold luminous crystalline blocks)
    fillLayer(buf, 66, function (x, y) {
      var n = hash2D(x, y, 6666);
      var cell = hash2D(x >> 1, y >> 1, 6679);
      var diag = ((x * 3 + y * 5) & 7);
      var seam = (cell < 0.20) || (diag === 0 && n < 0.55);
      if (seam) {
        return [122 + n * 26, 76 + n * 18, 32 + n * 10, 255]; // dark amber mortar
      }
      if (cell > 0.72 && n > 0.48) {
        return [255, 248, 198, 255]; // incandescent pale-gold core
      }
      if (cell > 0.44 || n > 0.65) {
        return [248 + (n - 0.5) * 14, 212 + (n - 0.5) * 24, 96 + (n - 0.5) * 28, 255];
      }
      return [218 + (n - 0.5) * 24, 158 + (n - 0.5) * 22, 58 + (n - 0.5) * 16, 255];
    });

    // 67: PORTAL (vibrant swirling violet/magenta semi-transparent energy with rich pixel shimmer)
    fillLayer(buf, 67, function (x, y) {
      var dx = x - 7.5;
      var dy = y - 7.5;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var ang = Math.atan2(dy, dx);
      var swirl = Math.sin(dist * 1.15 - ang * 2.0) * 0.5 + Math.cos(x * 0.65 + y * 0.45) * 0.5;
      var n = (hash2D(x, y, 6767) - 0.5) * 0.25;
      var j = (hash2D(x, y, 6791) - 0.5) * 26;
      var t = Math.max(0, Math.min(1, swirl * 0.45 + 0.52 + n));
      var r, g, b, a;
      if (t > 0.78) {
        r = 242 + j * 0.4; g = 178 + j * 0.6; b = 255; a = 222; // bright lavender energy arc
      } else if (t > 0.48) {
        r = 186 + j * 0.7; g = 66 + j * 0.5; b = 248 + j * 0.3; a = 204; // vivid magenta-violet
      } else if (t > 0.24) {
        r = 126 + j * 0.6; g = 28 + j * 0.4; b = 204 + j * 0.6; a = 190; // deep nether purple
      } else {
        r = 74 + j * 0.5; g = 14 + j * 0.3; b = 148 + j * 0.5; a = 178; // dark indigo vortex pocket
      }
      return [r, g, b, a];
    });

    // 68: OAK_DOOR (classic wooden door with 2x2 transparent window grid & iron handle)
    fillLayer(buf, 68, function (x, y) {
      var n = (hash2D(x, y, 6868) - 0.5) * 16;
      var isWindowX = (x >= 3 && x <= 6) || (x >= 9 && x <= 12);
      var isWindowY = (y >= 2 && y <= 3) || (y >= 5 && y <= 6);
      if (isWindowX && isWindowY) {
        return [0, 0, 0, 0]; // transparent window pane
      }
      // Outer door frame & crossbars
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var frame = (x <= 1 || x >= 14 || y <= 1 || y >= 14 || y === 7 || y === 8);
      var mullion = (y >= 2 && y <= 6) && (x === 2 || x === 7 || x === 8 || x === 13 || y === 4);
      var r = 166, g = 128, b = 76;
      if (border) {
        r = 98; g = 70; b = 38;
      } else if (frame || mullion) {
        var grain = hash2D(x, y >> 1, 6871) * 18;
        r = 156 + grain; g = 118 + grain * 0.8; b = 68 + grain * 0.5;
      } else {
        // Lower recessed wooden panel (y=9..13, x=2..13)
        var panelEdge = (x === 2 || x === 13 || y === 9 || y === 13);
        var plankSeam = (x === 6 || x === 10);
        if (panelEdge) {
          r = 114; g = 84; b = 46;
        } else if (plankSeam) {
          r = 124; g = 92; b = 52;
        } else {
          r = 178; g = 140; b = 86;
        }
      }
      return [r + n, g + n * 0.8, b + n * 0.6, 255];
    });
    // Iron hinges on left edge
    setPx(buf, 68, 1, 2, 72, 76, 82, 255);
    setPx(buf, 68, 1, 3, 108, 114, 122, 255);
    setPx(buf, 68, 1, 12, 72, 76, 82, 255);
    setPx(buf, 68, 1, 13, 108, 114, 122, 255);
    // Iron door handle & latch plate on right side
    setPx(buf, 68, 11, 8, 168, 174, 182, 255);
    setPx(buf, 68, 12, 8, 98, 104, 112, 255);
    setPx(buf, 68, 12, 9, 58, 62, 68, 255);

    // 69: BED_TOP (white pillow on top + classic red wool blanket)
    fillLayer(buf, 69, function (x, y) {
      var n = (hash2D(x, y, 6969) - 0.5) * 12;
      // Wooden headboard/footboard edge trim
      if (y === 0 || y === 15) {
        return [136 + n, 98 + n * 0.8, 54 + n * 0.6, 255];
      }
      if (x === 0 || x === 15) {
        return [122 + n, 88 + n * 0.8, 48 + n * 0.6, 255];
      }
      // White pillow (y=1..4)
      if (y <= 4) {
        var pBorder = (x === 1 || x === 14 || y === 1 || y === 4);
        var v = pBorder ? 212 : 244;
        return [v + n * 0.5, v + n * 0.5, v + 4 + n * 0.4, 255];
      }
      // Folded white top sheet lip (y=5)
      if (y === 5) {
        return [232 + n * 0.4, 232 + n * 0.4, 236 + n * 0.4, 255];
      }
      // Classic red wool blanket (y=6..14)
      var weave = ((x & 1) === (y & 1)) ? 8 : -8;
      var shadow = (y === 6 || y === 14) ? -20 : 0;
      return [186 + weave + shadow + n, 32 + weave * 0.4 + n * 0.5, 34 + weave * 0.4 + n * 0.5, 255];
    });

    // 70: BED_SIDE (pillow/blanket top + red mattress + oak wooden frame)
    fillLayer(buf, 70, function (x, y) {
      var n = (hash2D(x, y, 7070) - 0.5) * 14;
      if (y <= 3) {
        if (x <= 4) {
          var pv = (y === 3 || x === 4) ? 204 : 238;
          return [pv + n * 0.4, pv + n * 0.4, pv + 4 + n * 0.4, 255]; // white pillow side
        }
        return [192 + n, 36 + n * 0.4, 36 + n * 0.4, 255]; // red blanket top edge
      }
      if (y <= 9) {
        var weave = ((x & 1) === (y & 1)) ? 7 : -7;
        var darkLip = (y === 9) ? -28 : 0;
        return [172 + weave + darkLip + n, 28 + n * 0.4, 30 + n * 0.4, 255]; // red mattress
      }
      // Wooden bedframe & corner legs (y=10..15)
      if (y === 10) {
        return [112 + n * 0.6, 80 + n * 0.5, 42 + n * 0.4, 255];
      }
      if (y >= 13 && x >= 3 && x <= 12) {
        return [78 + n * 0.4, 54 + n * 0.3, 28 + n * 0.3, 255]; // shaded under-rail recess
      }
      var post = (x <= 2 || x >= 13);
      var r = post ? 138 : 168;
      var g = post ? 100 : 128;
      var b = post ? 56 : 74;
      return [r + n, g + n * 0.8, b + n * 0.6, 255];
    });

    // 71: MOSSY_COBBLE (cobblestone mottled with rich dark green moss)
    copyLayer(buf, 4, 71);
    for (var my = 0; my < SIZE; my++) {
      for (var mx = 0; mx < SIZE; mx++) {
        var basePx = getPx(buf, 71, mx, my);
        var mossField = hash2D(mx >> 1, my >> 1, 7171) * 0.6 + hash2D(mx, my, 7183) * 0.4;
        var isCrevice = basePx[0] < 85;
        if ((isCrevice && mossField > 0.36) || mossField > 0.62) {
          var mn = (hash2D(mx, my, 7199) - 0.5) * 22;
          var darkMoss = isCrevice || mossField < 0.72;
          var mr = (darkMoss ? 48 : 74) + mn * 0.6;
          var mg = (darkMoss ? 96 : 134) + mn;
          var mb = (darkMoss ? 36 : 48) + mn * 0.5;
          setPx(buf, 71, mx, my, mr, mg, mb, 255);
        }
      }
    }

    // 72: FIRE (bright orange/yellow/white flickering flame tongues with alpha transparency)
    fillLayer(buf, 72, function () { return [0, 0, 0, 0]; });
    var fireArt = [
      '................',
      '.......R........',
      '...R..ROR....R..',
      '..ROR.ROR...RO..',
      '..ROO.OYYO..RO..',
      '.ROOYOOYYO.ROO..',
      '.ROYWOYYYYOROYO.',
      '.ROYWYYYYYOOYYO.',
      'ROYYWWYYYYYYYYOR',
      'ROYYWWWYYWYYYYOR',
      'OOYWWWWWWWWYYYOO',
      'OYYWWWWWWWWWWYYO',
      'OYYWWWWWWWWWWYYO',
      'OYYWWWWWWWWWWYYO',
      'ROYYYYWWWWYYYYOR',
      '.ROOOYYYYYYOOOR.'
    ];
    for (var fy2 = 0; fy2 < SIZE; fy2++) {
      for (var fx2 = 0; fx2 < SIZE; fx2++) {
        var fch = fireArt[fy2].charAt(fx2);
        var fn = (hash2D(fx2, fy2, 7272) - 0.5) * 18;
        if (fch === 'R') setPx(buf, 72, fx2, fy2, 228 + fn, 64 + fn * 0.5, 16, 255);
        else if (fch === 'O') setPx(buf, 72, fx2, fy2, 255, 146 + fn, 24, 255);
        else if (fch === 'Y') setPx(buf, 72, fx2, fy2, 255, 224 + fn * 0.6, 78, 255);
        else if (fch === 'W') setPx(buf, 72, fx2, fy2, 255, 252, 206 + fn * 0.5, 255);
      }
    }

    // 73: OAK_FENCE (warm oak wood grain)
    fillLayer(buf, 73, function (x, y) {
      var grain = hash2D(x, y >> 2, 7373);
      var fine = hash2D(x, y, 7381);
      var edge = (x === 0 || x === 15 || y === 0 || y === 15);
      var seam = (x === 4 || x === 11);
      var r = 166 + (grain - 0.5) * 28 + (fine - 0.5) * 14;
      var g = 130 + (grain - 0.5) * 22 + (fine - 0.5) * 12;
      var b = 78 + (grain - 0.5) * 14 + (fine - 0.5) * 8;
      if (edge) { r *= 0.78; g *= 0.78; b *= 0.78; }
      else if (seam) { r *= 0.88; g *= 0.88; b *= 0.88; }
      return [r, g, b, 255];
    });

    // 74: BOOKSHELF_SIDE (oak wood shelves + colorful book spines with gold bands)
    copyLayer(buf, 17, 74);
    var bookColors = [
      [172, 42, 42], [44, 78, 152], [46, 126, 62], [186, 138, 44],
      [118, 48, 148], [42, 132, 138], [156, 68, 38], [76, 86, 108]
    ];
    for (var shelf = 0; shelf < 2; shelf++) {
      var yTop = shelf === 0 ? 2 : 9;
      var yBot = shelf === 0 ? 6 : 13;
      // Dark interior shelf backing & top shadow
      for (var bx = 0; bx < SIZE; bx++) {
        setPx(buf, 74, bx, yTop, 54, 36, 20, 255);
        for (var by = yTop + 1; by <= yBot; by++) {
          setPx(buf, 74, bx, by, 42, 28, 16, 255);
        }
      }
      var curX = 0;
      var bookIdx = shelf * 5;
      while (curX < SIZE) {
        var bw = (hash2D(curX, shelf, 7401) > 0.55 && curX + 3 <= SIZE) ? 3 : 2;
        if (curX + bw > SIZE) bw = SIZE - curX;
        var tall = hash2D(curX, shelf + 7, 7417) > 0.35;
        var bCol = bookColors[(bookIdx + (curX & 3)) % bookColors.length];
        var bStartY = tall ? yTop : yTop + 1;
        for (var by2 = bStartY; by2 <= yBot; by2++) {
          for (var dx3 = 0; dx3 < bw; dx3++) {
            var n74 = (hash2D(curX + dx3, by2, 7433) - 0.5) * 14;
            var sh = dx3 === 0 ? 1.08 : (dx3 === bw - 1 ? 0.78 : 0.96);
            var isGoldBand = (by2 === bStartY + 1 || by2 === yBot - 1) && ((bookIdx & 1) === 0 || dx3 === 0);
            if (isGoldBand) {
              setPx(buf, 74, curX + dx3, by2, 224 + n74, 192 + n74 * 0.8, 92, 255);
            } else {
              setPx(buf, 74, curX + dx3, by2, bCol[0] * sh + n74, bCol[1] * sh + n74, bCol[2] * sh + n74, 255);
            }
          }
        }
        curX += bw;
        bookIdx++;
      }
      // Crisp oak shelf divider ledge
      for (var sx3 = 0; sx3 < SIZE; sx3++) {
        var sn74 = (hash2D(sx3, yBot + 1, 7451) - 0.5) * 12;
        setPx(buf, 74, sx3, yBot + 1, 184 + sn74, 148 + sn74 * 0.8, 92 + sn74 * 0.6, 255);
      }
    }

    // 75: LAPIS_ORE (ultramarine/cobalt blue clusters on stone)
    drawOre(buf, 75, 3, 7575, [28, 72, 196], [84, 138, 250], [16, 40, 128], 7);

    // 76: EMERALD_ORE (bright green gem clusters on stone)
    drawOre(buf, 76, 3, 7676, [24, 206, 86], [134, 255, 168], [12, 124, 46], 6);

    // 77: END_STONE (pale creamy yellow porous end stone)
    fillLayer(buf, 77, function (x, y) {
      var n = hash2D(x, y, 7777);
      var clump = hash2D(x >> 1, y >> 1, 7783);
      var pore = hash2D((x + (y >> 1)) & 15, (y + (x >> 2)) & 15, 7791);
      var r = 224, g = 226, b = 166;
      var d = (n - 0.5) * 24 + (clump - 0.5) * 18;
      if (pore < 0.22) {
        r = 178 + n * 18; g = 180 + n * 16; b = 122 + n * 12;
      } else if (pore > 0.84) {
        r = 244; g = 246; b = 198;
      } else {
        r += d; g += d; b += d * 0.85;
      }
      return [r, g, b, 255];
    });

    // 78: END_PORTAL_FRAME_TOP (teal-green stone cap with recessed dark eye socket)
    fillLayer(buf, 78, function (x, y) {
      var n = (hash2D(x, y, 7878) - 0.5) * 16;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var innerRim = (x === 1 || x === 14 || y === 1 || y === 14);
      var inSocket = (x >= 4 && x <= 11 && y >= 4 && y <= 11);
      var socketRim = (x >= 3 && x <= 12 && y >= 3 && y <= 12) && !inSocket;
      if (border) return [214 + n, 216 + n, 158 + n, 255];
      if (innerRim) return [64 + n * 0.6, 124 + n * 0.8, 108 + n * 0.8, 255];
      if (socketRim) return [42 + n * 0.5, 92 + n * 0.7, 82 + n * 0.7, 255];
      if (inSocket) return [26 + n * 0.4, 58 + n * 0.5, 56 + n * 0.5, 255];
      return [86 + n, 148 + n, 130 + n, 255];
    });

    // 79: END_PORTAL_FRAME_SIDE (teal top cap + end stone base with ornate teal arches)
    copyLayer(buf, 77, 79);
    for (var fx79 = 0; fx79 < SIZE; fx79++) {
      for (var fy79 = 0; fy79 < SIZE; fy79++) {
        var n79 = (hash2D(fx79, fy79, 7979) - 0.5) * 14;
        if (fy79 <= 3) {
          var isLip = fy79 === 3;
          setPx(buf, 79, fx79, fy79, (isLip ? 52 : 84) + n79, (isLip ? 104 : 146) + n79, (isLip ? 92 : 128) + n79, 255);
        } else if (fy79 <= 12 && (fx79 === 2 || fx79 === 3 || fx79 === 6 || fx79 === 9 || fx79 === 12 || fx79 === 13)) {
          if (fy79 >= 5 && fy79 <= 11 && (fx79 === 3 || fx79 === 12)) {
            setPx(buf, 79, fx79, fy79, 58 + n79, 114 + n79, 102 + n79, 255);
          } else if (fy79 >= 6 && fy79 <= 10 && (fx79 === 6 || fx79 === 9)) {
            setPx(buf, 79, fx79, fy79, 44 + n79, 96 + n79, 86 + n79, 255);
          }
        }
        if (fy79 === 4 && (fx79 >= 3 && fx79 <= 12)) {
          setPx(buf, 79, fx79, fy79, 46 + n79, 88 + n79, 80 + n79, 255);
        }
      }
    }

    // 80: END_PORTAL_EYE (glowing jade Ender Eye with dark obsidian slit pupil)
    fillLayer(buf, 80, function (x, y) {
      var dx = x - 7.5, dy = y - 7.5;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var n = (hash2D(x, y, 8080) - 0.5) * 14;
      if (Math.abs(dx) < 1.3 && Math.abs(dy) < 4.5) {
        return [12, 18, 22, 255]; // vertical slit pupil
      }
      if (dist < 4.5) {
        return [124 + n, 244 + n * 0.5, 198 + n, 255]; // bright jade iris
      }
      if (dist < 6.8) {
        return [38 + n, 152 + n, 128 + n, 255];
      }
      return [18 + n * 0.6, 86 + n * 0.8, 78 + n * 0.8, 255];
    });
    setPx(buf, 80, 5, 5, 224, 255, 242, 255);

    // 81: END_PORTAL_STARFIELD (deep cosmic void speckled with vibrant cyan/violet/gold stars)
    fillLayer(buf, 81, function (x, y) {
      var n = hash2D(x, y, 8181);
      var nebula = Math.sin(x * 0.65 + y * 0.45) * 0.5 + 0.5;
      if (n > 0.93) return [158, 244, 255, 255];
      if (n > 0.88) return [214, 146, 255, 255];
      if (n > 0.84) return [124, 255, 196, 255];
      if (n > 0.81) return [255, 242, 178, 255];
      return [6 + nebula * 12, 5 + nebula * 10, 16 + nebula * 24, 255];
    });

    // 82: ENCHANTING_TOP (obsidian frame + crimson velvet cloth + diamond corner gems & gold embroidery)
    copyLayer(buf, 64, 82);
    for (var ex = 2; ex <= 13; ex++) {
      for (var ey = 2; ey <= 13; ey++) {
        var n82 = (hash2D(ex, ey, 8282) - 0.5) * 14;
        var isGoldTrim = (ex === 2 || ex === 13 || ey === 2 || ey === 13);
        if (isGoldTrim) {
          setPx(buf, 82, ex, ey, 224 + n82, 178 + n82, 54 + n82 * 0.5, 255);
        } else {
          setPx(buf, 82, ex, ey, 162 + n82, 24 + n82 * 0.4, 34 + n82 * 0.4, 255);
        }
      }
    }
    var diaCorners = [[1, 1], [14, 1], [1, 14], [14, 14], [2, 2], [13, 2], [2, 13], [13, 13]];
    for (var dci = 0; dci < diaCorners.length; dci++) {
      setPx(buf, 82, diaCorners[dci][0], diaCorners[dci][1], 88, 238, 242, 255);
    }

    // 83: ENCHANTING_SIDE (obsidian pedestal with crimson cloth drape, gold fringe & diamond corner studs)
    copyLayer(buf, 64, 83);
    for (var esx = 0; esx < SIZE; esx++) {
      for (var esy = 0; esy <= 5; esy++) {
        var n83 = (hash2D(esx, esy, 8383) - 0.5) * 12;
        if (esy <= 1 && (esx <= 1 || esx >= 14)) {
          setPx(buf, 83, esx, esy, 88, 238, 242, 255); // turquoise diamond corner
        } else if (esy <= 3) {
          setPx(buf, 83, esx, esy, 162 + n83, 26 + n83 * 0.4, 34 + n83 * 0.4, 255);
        } else if (esy === 4 && (esx >= 2 && esx <= 13)) {
          setPx(buf, 83, esx, esy, 142 + n83, 20 + n83 * 0.4, 28 + n83 * 0.4, 255);
        } else if (esy === 5 && (esx >= 3 && esx <= 12)) {
          var isGold = ((esx & 1) === 0);
          setPx(buf, 83, esx, esy, isGold ? 228 : 124, isGold ? 182 : 20, isGold ? 54 : 26, 255);
        }
      }
    }

    // 84: ENCHANTING_BOTTOM
    copyLayer(buf, 64, 84);

    // 85: FARMLAND_DRY (tilled light-brown dirt with horizontal furrow ridges)
    fillLayer(buf, 85, function (x, y) {
      var n = (hash2D(x, y, 8585) - 0.5) * 18;
      var furrow = y & 3;
      var r = 142, g = 100, b = 64;
      if (furrow === 0) { r += 18; g += 14; b += 10; }
      else if (furrow === 2) { r -= 26; g -= 20; b -= 14; }
      else if (furrow === 3) { r -= 12; g -= 9; b -= 6; }
      return [r + n, g + n * 0.8, b + n * 0.6, 255];
    });

    // 86: FARMLAND_WET (dark rich moist plowed farmland)
    fillLayer(buf, 86, function (x, y) {
      var n = (hash2D(x, y, 8686) - 0.5) * 14;
      var furrow = y & 3;
      var r = 78, g = 48, b = 26;
      if (furrow === 0) { r += 12; g += 8; b += 5; }
      else if (furrow === 2) { r -= 20; g -= 14; b -= 8; }
      else if (furrow === 3) { r -= 8; g -= 6; b -= 4; }
      return [r + n, g + n * 0.75, b + n * 0.6, 255];
    });

    // 87..90: WHEAT_0 .. WHEAT_3 (progressive wheat growth stages on transparent bg)
    var wheatCols = [2, 5, 8, 11, 14];
    var wheatHeights = [4, 8, 12, 15];
    for (var ws = 0; ws < 4; ws++) {
      var wLayer = 87 + ws;
      fillLayer(buf, wLayer, function () { return [0, 0, 0, 0]; });
      var maxH = wheatHeights[ws];
      for (var wi = 0; wi < wheatCols.length; wi++) {
        var wx0 = wheatCols[wi];
        var hVar = maxH - ((wi & 1) ? 1 : 0);
        for (var wh = 0; wh < hVar; wh++) {
          var wy = 15 - wh;
          var frac = wh / Math.max(1, hVar - 1);
          var wn = (hash2D(wx0, wy, 8700 + ws * 31 + wi) - 0.5) * 16;
          var wr, wg, wb;
          if (ws === 0) {
            wr = 76; wg = 158; wb = 42;
          } else if (ws === 1) {
            wr = 82 + frac * 18; wg = 152 + frac * 14; wb = 40;
          } else if (ws === 2) {
            wr = 112 + frac * 78; wg = 158 + frac * 34; wb = 42 + frac * 16;
          } else {
            wr = 186 + frac * 54; wg = 154 + frac * 48; wb = 44 + frac * 22;
          }
          setPx(buf, wLayer, wx0, wy, wr + wn, wg + wn, wb + wn * 0.5, 255);
          if (ws >= 2 && frac > 0.58) {
            var sideDx = ((wi + wh) & 1) ? -1 : 1;
            setPx(buf, wLayer, wx0 + sideDx, wy, wr * 0.92 + wn, wg * 0.9 + wn, wb * 0.85, 255);
          } else if (ws >= 1 && wh === 2) {
            setPx(buf, wLayer, wx0 - 1, wy, wr * 0.85, wg * 0.9, wb * 0.85, 255);
          }
        }
      }
    }

    // 91: REDSTONE_WIRE_DOT (crisp binary-alpha white/grayscale dust cross-dot mask tinted by power 0..15)
    fillLayer(buf, 91, function (x, y) {
      var dx = Math.abs(x - 7.5);
      var dy = Math.abs(y - 7.5);
      var dist = Math.sqrt(dx * dx + dy * dy);
      var n = hash2D(x, y, 9191);
      if (dist < 2.9 || ((dx < 1.6 || dy < 1.6) && dist < 4.5 && n > 0.25)) {
        var v = 210 + (1 - dist / 5) * 45 + (n - 0.5) * 32;
        return [v, v, v, 255];
      }
      if (dist < 5.4 && n > 0.78) {
        var fv = 166 + (n - 0.78) * 90;
        return [fv, fv, fv, 255];
      }
      return [0, 0, 0, 0];
    });

    // 92: REDSTONE_WIRE_LINE (crisp binary-alpha straight wire strip mask tinted by power 0..15)
    fillLayer(buf, 92, function (x, y) {
      var dx = Math.abs(x - 7.5);
      var n = hash2D(x, y, 9292);
      if (dx < 1.4 || (dx < 2.2 && n > 0.35)) {
        var v = 216 + (1.4 - Math.min(1.4, dx)) * 28 + (n - 0.5) * 34;
        return [v, v, v, 255];
      }
      if (dx < 3.2 && n > 0.82) {
        var fv = 164 + (n - 0.82) * 90;
        return [fv, fv, fv, 255];
      }
      return [0, 0, 0, 0];
    });

    // 93: REDSTONE_TORCH_ON & 94: REDSTONE_TORCH_OFF
    for (var rtOn = 0; rtOn < 2; rtOn++) {
      var rtLayer = rtOn === 0 ? 93 : 94;
      fillLayer(buf, rtLayer, function () { return [0, 0, 0, 0]; });
      for (var rty = 7; rty <= 15; rty++) {
        var rtn = (hash2D(7, rty, 9300 + rtOn) - 0.5) * 16;
        setPx(buf, rtLayer, 7, rty, 132 + rtn, 92 + rtn * 0.8, 50 + rtn * 0.5, 255);
        setPx(buf, rtLayer, 8, rty, 100 + rtn, 66 + rtn * 0.8, 34 + rtn * 0.5, 255);
      }
      if (rtOn === 0) {
        // Bright glowing crimson-white redstone head
        setPx(buf, rtLayer, 7, 3, 255, 64, 48, 255);
        setPx(buf, rtLayer, 8, 3, 236, 36, 28, 255);
        setPx(buf, rtLayer, 6, 4, 242, 42, 32, 255);
        setPx(buf, rtLayer, 7, 4, 255, 226, 214, 255);
        setPx(buf, rtLayer, 8, 4, 255, 148, 132, 255);
        setPx(buf, rtLayer, 9, 4, 224, 34, 26, 255);
        setPx(buf, rtLayer, 6, 5, 214, 28, 22, 255);
        setPx(buf, rtLayer, 7, 5, 255, 118, 92, 255);
        setPx(buf, rtLayer, 8, 5, 246, 58, 42, 255);
        setPx(buf, rtLayer, 9, 5, 198, 24, 20, 255);
        setPx(buf, rtLayer, 7, 6, 178, 24, 20, 255);
        setPx(buf, rtLayer, 8, 6, 152, 20, 18, 255);
      } else {
        // Dark unlit maroon redstone head
        setPx(buf, rtLayer, 7, 4, 96, 26, 24, 255);
        setPx(buf, rtLayer, 8, 4, 78, 20, 18, 255);
        setPx(buf, rtLayer, 7, 5, 118, 32, 28, 255);
        setPx(buf, rtLayer, 8, 5, 86, 22, 20, 255);
        setPx(buf, rtLayer, 7, 6, 72, 18, 16, 255);
        setPx(buf, rtLayer, 8, 6, 60, 16, 14, 255);
      }
    }

    // 95: LEVER_BASE (cobble base plate + dark lever pivot socket)
    copyLayer(buf, 4, 95);
    for (var lvx = 5; lvx <= 10; lvx++) {
      for (var lvy = 5; lvy <= 10; lvy++) {
        var edgeLv = (lvx === 5 || lvx === 10 || lvy === 5 || lvy === 10);
        setPx(buf, 95, lvx, lvy, edgeLv ? 86 : 44, edgeLv ? 86 : 44, edgeLv ? 90 : 48, 255);
      }
    }

    // 96: REDSTONE_LAMP_OFF & 97: REDSTONE_LAMP_ON
    for (var rlOn = 0; rlOn < 2; rlOn++) {
      var rlLayer = rlOn === 0 ? 96 : 97;
      fillLayer(buf, rlLayer, function (x, y) {
        var n = (hash2D(x, y, 9600 + rlOn * 41) - 0.5) * 14;
        var border = (x === 0 || x === 15 || y === 0 || y === 15);
        var lattice = (x === 4 || x === 11 || y === 4 || y === 11);
        var corner = (x <= 1 || x >= 14) && (y <= 1 || y >= 14);
        if (border || corner) {
          return rlOn ? [126 + n, 82 + n * 0.7, 38 + n * 0.5, 255] : [62 + n, 40 + n * 0.7, 24 + n * 0.5, 255];
        }
        if (lattice) {
          return rlOn ? [168 + n, 114 + n * 0.7, 48 + n * 0.5, 255] : [82 + n, 54 + n * 0.7, 32 + n * 0.5, 255];
        }
        var distC = Math.sqrt((x - 7.5) * (x - 7.5) + (y - 7.5) * (y - 7.5)) / 10.5;
        if (rlOn) {
          var r = 255 - distC * 32 + n * 0.5;
          var g = 242 - distC * 76 + n * 0.6;
          var b = 178 - distC * 102 + n * 0.5;
          return [r, g, b, 255];
        }
        return [116 - distC * 24 + n, 82 - distC * 18 + n * 0.8, 52 - distC * 12 + n * 0.6, 255];
      });
    }

    // 98: DRAGON_EGG (deep obsidian black scales with luminous purple/magenta spots)
    fillLayer(buf, 98, function (x, y) {
      var n = hash2D(x, y, 9898);
      var spot = hash2D(x >> 1, y >> 1, 9871);
      if (spot > 0.78 && n > 0.45) {
        return n > 0.78 ? [218, 96, 255, 255] : [142, 36, 198, 255];
      }
      var v = 14 + n * 18;
      return [v + 2, v, v + 6, 255];
    });

    // 99: GRASS_TOP_GRAY (neutral high-contrast grayscale grass top for biome tinting)
    fillLayer(buf, 99, function (x, y) {
      var n = hash2D(x, y, 101);
      var n2 = hash2D(x >> 1, y >> 1, 107);
      var v = 196 + (n - 0.5) * 42 + (n2 - 0.5) * 24;
      if (n > 0.86) v += 18;
      if (n < 0.12) v -= 22;
      return [v, v, v, 255];
    });

    // 100: GRASS_SIDE_OVERLAY (transparent except ragged top grass fringe in neutral grayscale)
    fillLayer(buf, 100, function () { return [0, 0, 0, 0]; });
    for (var ogx = 0; ogx < SIZE; ogx++) {
      var oDepth = overhang[ogx];
      for (var ogy = 0; ogy < oDepth; ogy++) {
        var ogn = hash2D(ogx, ogy, 151);
        var ov = 196 + (ogn - 0.5) * 38 - ogy * 6;
        setPx(buf, 100, ogx, ogy, ov, ov, ov, 255);
      }
    }

    // 101: LEAVES_OAK_GRAY (grayscale leaves with transparent cutout holes for biome tinting)
    drawLeaves(buf, 101, [118, 118, 118], [182, 182, 182], [238, 238, 238], 1818);

    // 102: CHEST_LATCH (metallic silver clasp for 3D chest latch protrusion)
    fillLayer(buf, 102, function (x, y) {
      var n = (hash2D(x, y, 10202) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      if (border) return [82 + n, 86 + n, 92 + n, 255];
      if (y <= 3) return [236 + n * 0.5, 240 + n * 0.5, 246 + n * 0.5, 255];
      if (y >= 12) return [118 + n, 122 + n, 128 + n, 255];
      if (x >= 6 && x <= 9 && y >= 7 && y <= 10) return [56, 58, 64, 255]; // keyhole detail
      return [184 + n, 188 + n, 196 + n, 255];
    });

    // =========================================================================
    // Wave 2 Block Textures (103..203) — OpenVoxel v3 Expansion
    // =========================================================================

    // 103: ANVIL_TOP (forged charcoal iron top with worn metallic bevel and hammer dings)
    fillLayer(buf, 103, function (x, y) {
      var n = (hash2D(x, y, 10301) - 0.5) * 16;
      var outer = (x === 0 || x === 15 || y === 0 || y === 15);
      var innerRim = (x === 1 || x === 14 || y === 1 || y === 14);
      var worn = (x >= 3 && x <= 12 && y >= 2 && y <= 13);
      var v = 64;
      if (outer) v = 42;
      else if (innerRim) v = (x === 1 || y === 1) ? 94 : 52;
      else if (worn) {
        var ding = hash2D(x, y, 10319);
        v = 78 + (ding > 0.85 ? 18 : (ding < 0.14 ? -16 : 0));
      }
      return [v + n, v + 2 + n, v + 5 + n, 255];
    });

    // 104: ANVIL_SIDE (heavy dark iron side with forged step bevels & rivets)
    fillLayer(buf, 104, function (x, y) {
      var n = (hash2D(x, y, 10401) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var v = 62;
      if (border) v = 38;
      else if (y === 1 || y === 6 || y === 12) v = 90;
      else if (y === 5 || y === 11) v = 44;
      else if (y >= 2 && y <= 4) v = 74;
      else if (y >= 7 && y <= 10) v = 56;
      else v = 66;
      if ((y === 3 || y === 13) && (x === 2 || x === 13)) v += 24;
      return [v + n, v + 2 + n, v + 5 + n, 255];
    });

    // 105: BREWING_BASE (dark chiseled stone slab base with subtle bottle sockets)
    fillLayer(buf, 105, function (x, y) {
      var n = (hash2D(x, y, 10501) - 0.5) * 18;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var d1 = (x - 4) * (x - 4) + (y - 4) * (y - 4);
      var d2 = (x - 11) * (x - 11) + (y - 4) * (y - 4);
      var d3 = (x - 8) * (x - 8) + (y - 11) * (y - 11);
      var v = border ? 62 : 94;
      if (d1 <= 5 || d2 <= 5 || d3 <= 5) v = 72;
      if (x === 1 || y === 1) v += 14;
      return [v + n, v + n, v + 3 + n, 255];
    });

    // 106: BREWING_STAND (transparent cutout: blaze rod vertical shaft + iron bottle-holder arms)
    fillLayer(buf, 106, function () { return [0, 0, 0, 0]; });
    var brewStandArt = [
      '.......YY.......',
      '......YOOY......',
      '......YWWY......',
      '.....YYOOYY.....',
      '...MM.YOOY.MM...',
      '..MLLMYWWYMLLM..',
      '..M..MYOOYM..M..',
      '.....MYOOYM.....',
      '....M.YWWY.M....',
      '...M..YOOY..M...',
      '..MM..YOOY..MM..',
      '..M...YWWY...M..',
      '......YOOY......',
      '.....MYOOYM.....',
      '....MMYOOYMM....',
      '....MMMMMMMM....'
    ];
    var brewStandPal = {
      Y: [214, 134, 24], O: [248, 188, 42], W: [255, 244, 156],
      M: [86, 88, 94], L: [134, 138, 146]
    };
    for (var bsy = 0; bsy < SIZE; bsy++) {
      for (var bsx = 0; bsx < SIZE; bsx++) {
        var bsc = brewStandPal[brewStandArt[bsy].charAt(bsx)];
        if (bsc) {
          var bsn = (hash2D(bsx, bsy, 10613) - 0.5) * 16;
          setPx(buf, 106, bsx, bsy, bsc[0] + bsn, bsc[1] + bsn * 0.85, bsc[2] + bsn * 0.7, 255);
        }
      }
    }

    // 107: NETHER_BRICK (deep maroon-brown running-bond fortress bricks)
    fillLayer(buf, 107, function (x, y) {
      var row = y >> 2;
      var inRowY = y & 3;
      var ox = (x + (row & 1) * 4) & 15;
      var inBrickX = ox & 7;
      var mortar = (inRowY === 3 || inBrickX === 7);
      var n = (hash2D(x, y, 10707) - 0.5) * 14;
      if (mortar) return [28 + n * 0.4, 14 + n * 0.3, 18 + n * 0.3, 255];
      var brickVar = (hash2D(ox >> 3, row, 10719) - 0.5) * 16;
      var bevel = (inRowY === 0 || inBrickX === 0) ? 10 : ((inRowY === 2 || inBrickX === 6) ? -10 : 0);
      return [62 + brickVar + bevel + n, 30 + brickVar * 0.5 + bevel * 0.5 + n * 0.5, 36 + brickVar * 0.6 + bevel * 0.5 + n * 0.5, 255];
    });

    // 108..111: NETHER_WART_0..3 (4 crimson nether wart growth stages on transparent bg)
    var wartPatterns = [
      [
        '................', '................', '................', '................',
        '................', '................', '................', '................',
        '................', '................', '................', '................',
        '....RR....RR....', '...RHR...RHR....', '...DRD...DRD....', '...DDD...DDD....'
      ],
      [
        '................', '................', '................', '................',
        '................', '................', '................', '................',
        '................', '...RR.....RR....', '..RHHR...RHHR...', '..RRRR..RRRRR...',
        '...DRD...DRRD...', '...DDD...DDDD...', '..SDDS..SDDDS...', '..SSSS..SSSSS...'
      ],
      [
        '................', '................', '................', '................',
        '................', '................', '..RRR....RRR....', '.RHHHR..RHHHR...',
        '.RRRRR..RRRRR...', '.DRRDR..DRRDR...', '..DDDRR..DDD....', '..SDRHHR.SDD....',
        '..SSRRRRS.SS....', '..SSDRRD..SS....', '..SSSDDD..SS....', '..SSSSSS..SS....'
      ],
      [
        '................', '................', '..RRRR...RRRR...', '.RHHHHR.RHHHHR..',
        '.RRRRRR.RRRRRR..', '.DRRRRD.DRRRRD..', '..DDDD...DDDD...', '.RRSSRR.RRSSRR..',
        'RHHRSRHRHHRSRHR.', 'RRRRSSRRRRSSRRR.', 'DRRDSSDRRDSSDRD.', '.DDDSSS.DDSSDD..',
        '..SDDSSSSDDSS...', '..SSSSSSSSSSS...', '..SSSSSSSSSSS...', '...SSSSSSSSS....'
      ]
    ];
    var wartPal = {
      H: [212, 48, 56], R: [158, 22, 32], D: [108, 14, 24], S: [68, 12, 18]
    };
    for (var wi = 0; wi < 4; wi++) {
      var wLayer = 108 + wi;
      fillLayer(buf, wLayer, function () { return [0, 0, 0, 0]; });
      var wp = wartPatterns[wi];
      for (var wy2 = 0; wy2 < SIZE; wy2++) {
        for (var wx2 = 0; wx2 < SIZE; wx2++) {
          var wc = wartPal[wp[wy2].charAt(wx2)];
          if (wc) {
            var wn = (hash2D(wx2, wy2, 10800 + wi * 31) - 0.5) * 14;
            setPx(buf, wLayer, wx2, wy2, wc[0] + wn, wc[1] + wn * 0.5, wc[2] + wn * 0.5, 255);
          }
        }
      }
    }

    // 112: SOUL_SAND (dark chocolate umber soil with recessed eerie screaming faces)
    fillLayer(buf, 112, function (x, y) {
      var n = (hash2D(x, y, 11201) - 0.5) * 20;
      var lump = (hash2D(x >> 1, y >> 1, 11217) - 0.5) * 18;
      var r = 84 + n + lump;
      var g = 64 + (n + lump) * 0.8;
      var b = 52 + (n + lump) * 0.7;
      // Face 1 (top-left) and Face 2 (bottom-right) hollow eyes & open mouths
      var eye1 = ((x === 3 || x === 6) && (y === 3 || y === 4));
      var mouth1 = (x >= 4 && x <= 5 && y >= 6 && y <= 7);
      var eye2 = ((x === 10 || x === 13) && (y === 10 || y === 11));
      var mouth2 = (x >= 11 && x <= 12 && y >= 13 && y <= 14);
      var rim = ((x >= 2 && x <= 7 && y === 2) || (x >= 9 && x <= 14 && y === 9));
      if (eye1 || mouth1 || eye2 || mouth2) {
        return [32 + n * 0.3, 24 + n * 0.3, 20 + n * 0.3, 255];
      }
      if (rim) { r += 14; g += 11; b += 9; }
      return [r, g, b, 255];
    });

    // 113: STONE_BRICKS (dressed gray castle stone bricks with crisp mortar & bevels)
    fillLayer(buf, 113, function (x, y) {
      var row = y >> 3;
      var ly = y & 7;
      var ox = (x + row * 8) & 15;
      var lx = ox & 15;
      var mortar = (ly === 7 || lx === 15 || (row === 0 && x === 7) || (row === 1 && x === 15));
      // 2 bricks per row (width 8, height 8)
      var bx = (x + row * 4) & 7;
      mortar = (ly === 7 || bx === 7);
      var n = (hash2D(x, y, 11301) - 0.5) * 16;
      var bVar = (hash2D(((x + row * 4) & 15) >> 3, row, 11321) - 0.5) * 14;
      if (mortar) return [72 + n * 0.5, 74 + n * 0.5, 78 + n * 0.5, 255];
      var bevel = (ly === 0 || bx === 0) ? 16 : ((ly === 6 || bx === 6) ? -14 : 0);
      var v = 124 + bVar + bevel + n;
      return [v, v + 1, v + 3, 255];
    });

    // 114: STONE_BRICKS_MOSSY (stone bricks overgrown with creeping green moss)
    copyLayer(buf, 113, 114);
    for (var sby = 0; sby < SIZE; sby++) {
      for (var sbx = 0; sbx < SIZE; sbx++) {
        var sbPx = getPx(buf, 114, sbx, sby);
        var mf = hash2D(sbx >> 1, sby >> 1, 11411) * 0.65 + hash2D(sbx, sby, 11423) * 0.35;
        var nearSeam = (sby === 0 || sby === 7 || sby === 8 || sby === 15 || sbPx[0] < 92);
        if ((nearSeam && mf > 0.34) || mf > 0.68) {
          var mn2 = (hash2D(sbx, sby, 11437) - 0.5) * 22;
          var dk = mf < 0.58;
          setPx(buf, 114, sbx, sby, (dk ? 56 : 82) + mn2 * 0.6, (dk ? 98 : 138) + mn2, (dk ? 40 : 54) + mn2 * 0.5, 255);
        }
      }
    }

    // 115: STONE_BRICKS_CRACKED (stone bricks with deep jagged fracture lines)
    copyLayer(buf, 113, 115);
    var crackCoords = [
      [2, 1], [3, 2], [3, 3], [4, 4], [5, 4], [6, 5], [6, 6],
      [11, 2], [10, 3], [10, 4], [9, 5], [12, 3], [13, 4],
      [4, 9], [5, 10], [5, 11], [6, 12], [7, 13], [8, 13],
      [12, 10], [11, 11], [11, 12], [10, 13], [13, 11]
    ];
    for (var ci = 0; ci < crackCoords.length; ci++) {
      var ccx = crackCoords[ci][0], ccy = crackCoords[ci][1];
      setPx(buf, 115, ccx, ccy, 52, 54, 58, 255);
      if (ccx + 1 < SIZE) {
        var adj = getPx(buf, 115, ccx + 1, ccy);
        setPx(buf, 115, ccx + 1, ccy, adj[0] + 18, adj[1] + 18, adj[2] + 18, 255);
      }
    }

    // 116: STONE_BRICKS_CHISELED (carved concentric nested square relief pattern)
    fillLayer(buf, 116, function (x, y) {
      var d = Math.min(Math.min(x, 15 - x), Math.min(y, 15 - y));
      var n = (hash2D(x, y, 11601) - 0.5) * 14;
      var v = 122;
      if (d === 0 || d === 3 || d === 5) v = 74;
      else if (d === 1 || d === 4 || d === 6) v = (x <= 7 || y <= 7) ? 148 : 108;
      else if (d === 2) v = 118;
      else v = 96;
      return [v + n, v + 1 + n, v + 3 + n, 255];
    });

    // 117: IRON_BARS (transparent cutout wrought-iron grate with metallic speculars)
    fillLayer(buf, 117, function (x, y) {
      var vBar = (x === 2 || x === 3 || x === 7 || x === 8 || x === 12 || x === 13);
      var hBar = (y === 2 || y === 3 || y === 12 || y === 13);
      if (!vBar && !hBar) return [0, 0, 0, 0];
      var n = (hash2D(x, y, 11701) - 0.5) * 14;
      var hi = (x === 2 || x === 7 || x === 12 || y === 2 || y === 12);
      var cross = vBar && hBar;
      var v = cross ? 156 : (hi ? 132 : 76);
      return [v + n, v + 4 + n, v + 10 + n, 255];
    });

    // 118: WITHER_SKULL_FRONT (charred obsidian-black skull face with hollow sockets & teeth)
    fillLayer(buf, 118, function (x, y) {
      var n = (hash2D(x, y, 11801) - 0.5) * 14;
      var v = 46;
      if (x === 0 || x === 15 || y === 0 || y === 15) v = 28;
      if (y === 4 && x >= 2 && x <= 13) v = 64; // brow ridge
      var leftEye = (x >= 2 && x <= 5 && y >= 6 && y <= 9);
      var rightEye = (x >= 10 && x <= 13 && y >= 6 && y <= 9);
      var nose = (x >= 7 && x <= 8 && y >= 9 && y <= 11);
      var mouth = (x >= 3 && x <= 12 && y >= 12 && y <= 14);
      if (leftEye || rightEye) {
        if ((x === 3 || x === 4 || x === 11 || x === 12) && y === 7) return [72, 74, 82, 255];
        return [14, 14, 18, 255];
      }
      if (nose) return [18, 18, 22, 255];
      if (mouth) {
        var tooth = ((x & 1) === 1 && y === 13);
        return tooth ? [68 + n * 0.4, 68 + n * 0.4, 74 + n * 0.4, 255] : [16, 16, 20, 255];
      }
      return [v + n, v + n, v + 4 + n, 255];
    });

    // 119: WITHER_SKULL_SIDE (charred obsidian-black skull cranium side & bone cracks)
    fillLayer(buf, 119, function (x, y) {
      var n = (hash2D(x, y, 11901) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var crack = ((x === 5 && y >= 4 && y <= 9) || (y === 11 && x >= 3 && x <= 12));
      var v = border ? 26 : (crack ? 22 : 48);
      if (y <= 3 && !border) v = 56;
      return [v + n, v + n, v + 4 + n, 255];
    });

    // 120: RAIL_STRAIGHT (transparent cutout: 4 oak ties + 2 vertical iron rails)
    fillLayer(buf, 120, function (x, y) {
      var rail = (x === 2 || x === 3 || x === 12 || x === 13);
      var tie = (x >= 1 && x <= 14) && (y === 1 || y === 2 || y === 5 || y === 6 || y === 9 || y === 10 || y === 13 || y === 14);
      var n = (hash2D(x, y, 12001) - 0.5) * 14;
      if (rail) {
        var hi = (x === 2 || x === 12);
        var bolt = tie && hi;
        var rv = bolt ? 226 : (hi ? 186 : 114);
        return [rv + n * 0.6, rv + 4 + n * 0.6, rv + 10 + n * 0.6, 255];
      }
      if (tie) {
        var topEdge = (y === 1 || y === 5 || y === 9 || y === 13);
        var tr = topEdge ? 148 : 112;
        var tg = topEdge ? 108 : 78;
        var tb = topEdge ? 62 : 42;
        return [tr + n, tg + n * 0.8, tb + n * 0.5, 255];
      }
      return [0, 0, 0, 0];
    });

    // 121: RAIL_CURVED (transparent cutout: quarter-circle curved rail from +Z to +X)
    fillLayer(buf, 121, function (x, y) {
      // Center of curvature at corner (15.5, 15.5)
      var dx = 15.5 - x;
      var dy = 15.5 - y;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var n = (hash2D(x, y, 12101) - 0.5) * 14;
      var outerRail = (dist >= 12.2 && dist <= 13.8);
      var innerRail = (dist >= 2.2 && dist <= 3.8);
      if (outerRail || innerRail) {
        var hi = (dist >= 12.8 || (dist >= 2.8 && dist <= 3.3));
        var rv = hi ? 188 : 114;
        return [rv + n * 0.6, rv + 4 + n * 0.6, rv + 10 + n * 0.6, 255];
      }
      var ang = Math.atan2(dy, dx); // 0..pi/2
      var tieBand = (dist >= 1.5 && dist <= 14.5) && (Math.abs(((ang * 5.2) % 1) - 0.5) < 0.22);
      if (tieBand) {
        return [136 + n, 98 + n * 0.8, 56 + n * 0.5, 255];
      }
      return [0, 0, 0, 0];
    });

    // 122: POWERED_RAIL_OFF & 123: POWERED_RAIL_ON (golden side rails + center redstone strip)
    for (var prOn = 0; prOn <= 1; prOn++) {
      (function (lit) {
        var prLayer = 122 + lit;
        fillLayer(buf, prLayer, function (x, y) {
          var rail = (x === 2 || x === 3 || x === 12 || x === 13);
          var wire = (x === 7 || x === 8) && (y >= 1 && y <= 14);
          var clasp = ((x >= 4 && x <= 6) || (x >= 9 && x <= 11)) && (y === 5 || y === 10);
          var tie = (x >= 1 && x <= 14) && (y === 1 || y === 2 || y === 5 || y === 6 || y === 9 || y === 10 || y === 13 || y === 14);
          var n = (hash2D(x, y, 12201 + lit * 53) - 0.5) * 14;
          if (rail) {
            var hi = (x === 2 || x === 12);
            if (lit) {
              return [hi ? 255 : 214, hi ? 232 : 168, hi ? 104 : 46, 255];
            }
            return [hi ? 228 : 168, hi ? 186 : 128, hi ? 56 : 32, 255];
          }
          if (wire) {
            if (lit) {
              var hot = (y % 3 === 0);
              return [255, hot ? 168 : 54, hot ? 112 : 34, 255];
            }
            return [102 + n * 0.4, 22, 20, 255];
          }
          if (clasp) {
            return [138 + n * 0.5, 142 + n * 0.5, 150 + n * 0.5, 255];
          }
          if (tie) {
            return [134 + n, 96 + n * 0.8, 54 + n * 0.5, 255];
          }
          return [0, 0, 0, 0];
        });
      })(prOn);
    }

    // 124: PISTON_TOP (oak plank pushing face with corner iron brackets & central iron collar)
    drawPlanks(buf, 124, [168, 130, 76], [116, 84, 46], [198, 158, 100], 12401);
    for (var pty = 0; pty < SIZE; pty++) {
      for (var ptx = 0; ptx < SIZE; ptx++) {
        var border124 = (ptx === 0 || ptx === 15 || pty === 0 || pty === 15);
        var corner124 = ((ptx <= 2 || ptx >= 13) && (pty <= 2 || pty >= 13));
        var centerBox = (ptx >= 6 && ptx <= 9 && pty >= 6 && pty <= 9);
        if (border124) setPx(buf, 124, ptx, pty, 102, 74, 40, 255);
        if (corner124) {
          var cn = (hash2D(ptx, pty, 12419) - 0.5) * 14;
          setPx(buf, 124, ptx, pty, 126 + cn, 130 + cn, 136 + cn, 255);
        }
        if (centerBox) {
          var isEdge = (ptx === 6 || ptx === 9 || pty === 6 || pty === 9);
          setPx(buf, 124, ptx, pty, isEdge ? 104 : 152, isEdge ? 108 : 156, isEdge ? 114 : 162, 255);
        }
      }
    }

    // 125: PISTON_TOP_STICKY (piston top splattered with vibrant lime-green slime)
    copyLayer(buf, 124, 125);
    var slimeArt = [
      '................',
      '................',
      '....DDDDD.......',
      '...DMMMMMD..DD..',
      '..DMLMMMMMD.DMD.',
      '..DMLMMMMMMDMDD.',
      '...DMMMMMMMMMD..',
      '..DDMMMMMMMMMD..',
      '.DMLMMMMMMMMD...',
      '.DMMMMMMMMMMDD..',
      '..DMMMMMMMMMLMD.',
      '...DMMMMDMMMMD..',
      '....DDDD..DDD...',
      '.....D..........',
      '................',
      '................'
    ];
    var slimePal = { D: [76, 144, 52], M: [124, 206, 86], L: [176, 244, 134] };
    for (var sly = 0; sly < SIZE; sly++) {
      for (var slx = 0; slx < SIZE; slx++) {
        var slc = slimePal[slimeArt[sly].charAt(slx)];
        if (slc) setPx(buf, 125, slx, sly, slc[0], slc[1], slc[2], 255);
      }
    }

    // 126: PISTON_SIDE (top oak head y=0..3, iron strap y=4..5, cobblestone housing y=6..15)
    fillLayer(buf, 126, function (x, y) {
      var n = (hash2D(x, y, 12601) - 0.5) * 16;
      if (y <= 3) {
        var seam = (y === 3 || x === 0 || x === 15);
        var r = seam ? 114 : 168;
        var g = seam ? 82 : 130;
        var b = seam ? 44 : 76;
        return [r + n, g + n * 0.8, b + n * 0.6, 255];
      }
      if (y === 4 || y === 5) {
        var rivet = (y === 4 && (x === 2 || x === 7 || x === 8 || x === 13));
        var iv = rivet ? 176 : (y === 4 ? 114 : 78);
        return [iv + n * 0.5, iv + 2 + n * 0.5, iv + 6 + n * 0.5, 255];
      }
      var border = (x === 0 || x === 15 || y === 15);
      var cob = hash2D(x >> 1, y >> 1, 12617);
      var v = border ? 72 : (112 + (cob - 0.5) * 32 + n);
      if (x === 7 || x === 8) v -= 14; // center mechanical seam
      return [v, v + 1, v + 3, 255];
    });

    // 127: PISTON_BOTTOM (stone housing backplate with iron rim & center nut)
    copyLayer(buf, 4, 127);
    for (var pby = 0; pby < SIZE; pby++) {
      for (var pbx = 0; pbx < SIZE; pbx++) {
        var rim = (pbx <= 1 || pbx >= 14 || pby <= 1 || pby >= 14);
        var nut = (pbx >= 6 && pbx <= 9 && pby >= 6 && pby <= 9);
        if (rim) {
          var v127 = (pbx === 0 || pbx === 15 || pby === 0 || pby === 15) ? 62 : 98;
          setPx(buf, 127, pbx, pby, v127, v127 + 2, v127 + 5, 255);
        } else if (nut) {
          var inner = (pbx >= 7 && pbx <= 8 && pby >= 7 && pby <= 8);
          setPx(buf, 127, pbx, pby, inner ? 54 : 134, inner ? 56 : 138, inner ? 60 : 144, 255);
        }
      }
    }

    // 128: PISTON_INNER (recessed dark cavity shown when piston extends)
    fillLayer(buf, 128, function (x, y) {
      var n = (hash2D(x, y, 12801) - 0.5) * 14;
      var rim = (x <= 1 || x >= 14 || y <= 1 || y >= 14);
      var hole = (x >= 6 && x <= 9 && y >= 6 && y <= 9);
      if (rim) return [96 + n * 0.6, 98 + n * 0.6, 104 + n * 0.6, 255];
      if (hole) return [134 + n * 0.5, 96 + n * 0.4, 54 + n * 0.3, 255];
      return [54 + n, 52 + n, 56 + n, 255];
    });

    // 129: REPEATER_OFF & 130: REPEATER_ON (smooth stone slab w/ directional redstone arrow)
    for (var rpOn = 0; rpOn <= 1; rpOn++) {
      (function (lit) {
        var rpLayer = 129 + lit;
        fillLayer(buf, rpLayer, function (x, y) {
          var n = (hash2D(x, y, 12901 + lit * 41) - 0.5) * 10;
          var border = (x === 0 || x === 15 || y === 0 || y === 15);
          var groove = (x === 7 || x === 8) && (y >= 2 && y <= 13);
          var arrowHead = (y === 4 && x >= 5 && x <= 10) || (y === 3 && x >= 6 && x <= 9) || (y === 2 && (x === 7 || x === 8));
          var socket = (x >= 6 && x <= 9 && (y === 12 || y === 13 || y === 5 || y === 6));
          if (groove || arrowHead) {
            if (lit) return [248, 48 + (arrowHead ? 42 : 0), 32, 255];
            return [102 + n * 0.4, 24, 24, 255];
          }
          if (socket) return [84 + n, 86 + n, 90 + n, 255];
          var v = border ? 114 : 158;
          return [v + n, v + n, v + 3 + n, 255];
        });
      })(rpOn);
    }

    // 131: ENDER_CHEST_FRONT, 132: ENDER_CHEST_SIDE, 133: ENDER_CHEST_TOP
    fillLayer(buf, 131, function (x, y) {
      var n = (hash2D(x, y, 13101) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var lidSeam = (y === 5);
      var latch = (x >= 6 && x <= 9 && y >= 4 && y <= 8);
      if (latch) {
        var eye = (x >= 7 && x <= 8 && y >= 5 && y <= 7);
        if (eye) return (y === 6 ? [156, 255, 224, 255] : [48, 178, 152, 255]);
        return [24, 28, 36, 255];
      }
      if (border || lidSeam) return [12 + n * 0.3, 24 + n * 0.3, 28 + n * 0.3, 255];
      var glow = hash2D(x >> 1, y >> 1, 13127);
      if (glow > 0.84) return [48, 136, 128, 255];
      return [22 + n * 0.6, 48 + n * 0.8, 52 + n * 0.8, 255];
    });
    fillLayer(buf, 132, function (x, y) {
      var n = (hash2D(x, y, 13201) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15 || y === 5);
      if (border) return [12 + n * 0.3, 24 + n * 0.3, 28 + n * 0.3, 255];
      var glow = hash2D(x >> 1, y >> 1, 13219);
      if (glow > 0.86) return [44, 124, 118, 255];
      return [22 + n * 0.6, 46 + n * 0.8, 50 + n * 0.8, 255];
    });
    fillLayer(buf, 133, function (x, y) {
      var n = (hash2D(x, y, 13301) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var innerRim = (x === 2 || x === 13 || y === 2 || y === 13) && (x >= 2 && x <= 13 && y >= 2 && y <= 13);
      if (border) return [12, 24, 28, 255];
      if (innerRim) return [36 + n * 0.5, 76 + n * 0.6, 78 + n * 0.6, 255];
      var rune = ((x === 4 || x === 11) && (y === 4 || y === 11));
      if (rune) return [84, 212, 188, 255];
      return [22 + n * 0.6, 48 + n * 0.8, 52 + n * 0.8, 255];
    });

    // 134: JUKEBOX_TOP (dark mahogany wood top with crisp central vinyl record slot)
    fillLayer(buf, 134, function (x, y) {
      var n = (hash2D(x, y, 13401) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var trim = (x === 1 || x === 14 || y === 1 || y === 14);
      var slot = (x === 7 || x === 8) && (y >= 4 && y <= 11);
      var slotBevel = (x >= 6 && x <= 9 && y >= 3 && y <= 12) && !slot;
      if (slot) return [14, 10, 12, 255];
      if (slotBevel) return [64 + n * 0.5, 36 + n * 0.4, 22 + n * 0.3, 255];
      if (border) return [58 + n * 0.5, 32 + n * 0.4, 18 + n * 0.3, 255];
      if (trim) return [138 + n, 88 + n * 0.8, 56 + n * 0.6, 255];
      var grain = (hash2D(x >> 2, y, 13417) - 0.5) * 14;
      return [116 + grain + n, 70 + (grain + n) * 0.7, 44 + (grain + n) * 0.5, 255];
    });

    // 135: JUKEBOX_SIDE (rich mahogany speaker-cabinet wood siding with beveled frame)
    fillLayer(buf, 135, function (x, y) {
      var n = (hash2D(x, y, 13501) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var seam = (y === 4 || y === 8 || y === 12);
      var grain = (hash2D(x >> 1, y, 13513) - 0.5) * 16;
      if (border) return [58 + n * 0.5, 32 + n * 0.4, 18 + n * 0.3, 255];
      if (seam) return [78 + n * 0.6, 44 + n * 0.5, 26 + n * 0.4, 255];
      return [114 + grain + n, 68 + (grain + n) * 0.7, 42 + (grain + n) * 0.5, 255];
    });

    // 136: NOTE_BLOCK (warm acoustic hardwood panel with diamond resonance lattice)
    fillLayer(buf, 136, function (x, y) {
      var n = (hash2D(x, y, 13601) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var dx = Math.abs(x - 7.5);
      var dy = Math.abs(y - 7.5);
      var diamond = (dx + dy <= 4.2 && dx + dy >= 2.8);
      var core = (dx + dy < 2.2);
      if (border) return [64 + n * 0.5, 36 + n * 0.4, 22 + n * 0.3, 255];
      if (diamond) return [72 + n * 0.5, 40 + n * 0.4, 26 + n * 0.3, 255];
      if (core) return [92 + n * 0.6, 54 + n * 0.5, 36 + n * 0.4, 255];
      var slat = ((y & 3) === 0) ? -12 : 0;
      return [126 + slat + n, 76 + slat * 0.7 + n * 0.7, 50 + slat * 0.5 + n * 0.5, 255];
    });

    // 137: LANTERN_SIDE (wrought-iron cage enclosing warm glowing candle glass)
    fillLayer(buf, 137, function (x, y) {
      var n = (hash2D(x, y, 13701) - 0.5) * 12;
      var iron = (y <= 2 || y >= 13 || x <= 2 || x >= 13);
      if (iron) {
        var hi = (x === 2 || y === 2);
        var iv = hi ? 84 : 50;
        return [iv + n, iv + 4 + n, iv + 12 + n, 255];
      }
      var dist = Math.sqrt((x - 7.5) * (x - 7.5) + (y - 7.5) * (y - 7.5));
      if (dist < 2.3) return [255, 248, 204, 255];
      if (dist < 4.2) return [255, 212, 98, 255];
      return [238 + n, 152 + n, 44, 255];
    });

    // 138: LANTERN_TOP (dark iron cap with raised collar & corner glow)
    fillLayer(buf, 138, function (x, y) {
      var n = (hash2D(x, y, 13801) - 0.5) * 12;
      var outer = (x <= 1 || x >= 14 || y <= 1 || y >= 14);
      var collar = (x >= 5 && x <= 10 && y >= 5 && y <= 10);
      var ring = collar && (x === 5 || x === 10 || y === 5 || y === 10);
      if (ring) return [96 + n, 102 + n, 114 + n, 255];
      if (collar) return [42 + n, 46 + n, 54 + n, 255];
      var iv = outer ? 44 : 68;
      return [iv + n, iv + 4 + n, iv + 12 + n, 255];
    });

    // 139: CAMPFIRE_LOG (oak bark charred into glowing orange embers along inner edge)
    fillLayer(buf, 139, function (x, y) {
      var n = (hash2D(x, y, 13901) - 0.5) * 18;
      if (x >= 11) {
        var ember = hash2D(x, y, 13919);
        if (ember > 0.62) return [248, 118 + ember * 80, 26, 255];
        return [38 + n * 0.4, 30 + n * 0.4, 28 + n * 0.4, 255];
      }
      var streak = (hash2D(x, y >> 1, 13931) - 0.5) * 26;
      return [102 + streak + n, 74 + (streak + n) * 0.8, 44 + (streak + n) * 0.6, 255];
    });

    // 140: CAMPFIRE_FIRE (transparent cutout vivid roaring campfire flames)
    fillLayer(buf, 140, function () { return [0, 0, 0, 0]; });
    var campFireArt = [
      '................',
      '........O.......',
      '....O..OFO......',
      '...OFO.OFO..O...',
      '...OFOOYYO.OFO..',
      '..OFOYYYYOOYFO..',
      '..OYYYYWYYYYFO..',
      '.OFOYYWWWYOYFO..',
      '.OYYYWWRWWYYYO..',
      '.OYYWWWWWYYYYO..',
      '.OYYYYWWWWYYYO..',
      '..OYYWWWWWWYO...',
      '..OYYYYWWYYYO...',
      '...OYYYYYYYO....',
      '....OFOOOFO.....',
      '.....OOOOO......'
    ];
    var campFirePal = {
      O: [218, 62, 18], F: [248, 128, 22], Y: [255, 206, 48], W: [255, 250, 194], R: [255, 162, 34]
    };
    for (var cfy = 0; cfy < SIZE; cfy++) {
      for (var cfx = 0; cfx < SIZE; cfx++) {
        var cfc = campFirePal[campFireArt[cfy].charAt(cfx)];
        if (cfc) {
          var cfn = (hash2D(cfx, cfy, 14019) - 0.5) * 24;
          setPx(buf, 140, cfx, cfy, cfc[0] + cfn * 0.5, cfc[1] + cfn, cfc[2] + cfn * 0.7, 255);
        }
      }
    }

    // 141: CAMPFIRE_ASH (charred ash bed with bright glowing embers)
    fillLayer(buf, 141, function (x, y) {
      var n = hash2D(x, y, 14101);
      var emb = hash2D(x >> 1, y >> 1, 14117);
      if (emb > 0.72 && n > 0.42) {
        return n > 0.78 ? [255, 198, 64, 255] : [236, 86, 22, 255];
      }
      var v = 38 + n * 28;
      return [v + 2, v, v + 2, 255];
    });

    // 142: OAK_TRAPDOOR (oak plank grid with 2x2 transparent cutout windows & iron hinges)
    fillLayer(buf, 142, function (x, y) {
      var winX = (x >= 3 && x <= 5) || (x >= 10 && x <= 12);
      var winY = (y >= 3 && y <= 5) || (y >= 10 && y <= 12);
      if (winX && winY) return [0, 0, 0, 0];
      var n = (hash2D(x, y, 14201) - 0.5) * 14;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var hinge = (y === 1 && (x === 3 || x === 4 || x === 11 || x === 12));
      var handle = (y === 13 && x >= 6 && x <= 9);
      if (hinge || handle) return [124 + n * 0.5, 128 + n * 0.5, 136 + n * 0.5, 255];
      var grain = (hash2D(x >> 1, y, 14217) - 0.5) * 16;
      var r = border ? 104 : 168 + grain;
      var g = border ? 74 : 128 + grain * 0.8;
      var b = border ? 40 : 74 + grain * 0.5;
      return [r + n, g + n * 0.8, b + n * 0.5, 255];
    });

    // 143: OAK_SIGN (clean warm oak board planks for readable sign text)
    fillLayer(buf, 143, function (x, y) {
      var n = (hash2D(x, y, 14301) - 0.5) * 10;
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var seam = (y === 5 || y === 10);
      var grain = (hash2D(x >> 2, y, 14319) - 0.5) * 10;
      var r = border ? 116 : (seam ? 142 : 178 + grain);
      var g = border ? 84 : (seam ? 106 : 138 + grain * 0.8);
      var b = border ? 48 : (seam ? 62 : 84 + grain * 0.6);
      return [r + n, g + n * 0.8, b + n * 0.5, 255];
    });

    // 144: LILY_PAD (transparent cutout: classic green floating lily pad with V-notch & veins)
    fillLayer(buf, 144, function (x, y) {
      var dx = x - 7.5;
      var dy = y - 7.5;
      var r = Math.sqrt(dx * dx + dy * dy);
      if (r > 6.8) return [0, 0, 0, 0];
      // V-notch on right (+x) side
      if (dx > 0.5 && Math.abs(dy) < dx * 0.52) return [0, 0, 0, 0];
      var n = (hash2D(x, y, 14401) - 0.5) * 16;
      var edge = (r > 5.7);
      var ang = Math.atan2(dy, dx);
      var vein = (Math.abs(Math.sin(ang * 4.0)) < 0.14 && r > 1.2 && r < 5.6);
      if (edge) return [32 + n * 0.5, 86 + n * 0.6, 34 + n * 0.4, 255];
      if (vein) return [82 + n * 0.6, 162 + n * 0.8, 66 + n * 0.5, 255];
      return [48 + n * 0.6, 126 + n, 46 + n * 0.5, 255];
    });

    // 145: BAMBOO_STALK (vibrant green culm with pale segment nodes)
    fillLayer(buf, 145, function (x, y) {
      var n = (hash2D(x, y, 14501) - 0.5) * 14;
      var node = (y === 4 || y === 12);
      var nodeShad = (y === 5 || y === 13);
      var edge = (x <= 1 || x >= 14);
      var hi = (x >= 4 && x <= 7);
      if (node) return [172 + n * 0.6, 214 + n * 0.6, 98 + n * 0.5, 255];
      if (nodeShad) return [68 + n * 0.5, 114 + n * 0.6, 32 + n * 0.4, 255];
      var r = edge ? 68 : (hi ? 136 : 102);
      var g = edge ? 116 : (hi ? 196 : 162);
      var b = edge ? 30 : (hi ? 62 : 44);
      return [r + n, g + n, b + n * 0.5, 255];
    });

    // 146: BAMBOO_LEAVES (transparent cutout graceful diagonal bamboo foliage sprays)
    fillLayer(buf, 146, function () { return [0, 0, 0, 0]; });
    var bamLeafArt = [
      '................',
      '..LL........LL..',
      '.LMMLL....LLMML.',
      '..DDMML..LMMDD..',
      '....DDMLLMMDD...',
      '....LLMMMMLL....',
      '..LLMMMDDMMMLL..',
      '.LMMDD.MM.DDMML.',
      '..DD..LMMML..DD.',
      '....LLMMDMML....',
      '..LLMMM..MMMLL..',
      '.LMMDD....DDMML.',
      '..DD...MM...DD..',
      '.......MM.......',
      '................',
      '................'
    ];
    var bamLeafPal = { L: [154, 214, 78], M: [102, 168, 48], D: [64, 118, 32] };
    for (var bly = 0; bly < SIZE; bly++) {
      for (var blx = 0; blx < SIZE; blx++) {
        var blc = bamLeafPal[bamLeafArt[bly].charAt(blx)];
        if (blc) {
          var bln = (hash2D(blx, bly, 14617) - 0.5) * 20;
          setPx(buf, 146, blx, bly, blc[0] + bln * 0.8, blc[1] + bln, blc[2] + bln * 0.5, 255);
        }
      }
    }

    // 147: SOUL_FIRE (transparent cutout luminous cyan-turquoise ghostly soul flame)
    fillLayer(buf, 147, function () { return [0, 0, 0, 0]; });
    var soulFireArt = [
      '................',
      '.......C........',
      '...C..CTC....C..',
      '..CTC.CTC...CT..',
      '..CTCTTBT..CTC..',
      '.CTTBTTBT.CTTBC.',
      '.CTBBBBTTCTBBTC.',
      '.CTBBWBBBBWBBTC.',
      'CTBBWWBBBBWWBBTC',
      'CTBWWWBBBBWWWBTC',
      'CTBWWWWBBWWWWBTC',
      'CTBWWWWWWWWWWBTC',
      'CTTBBBBWWBBBBTTC',
      '.CTBBBBWWBBBBTC.',
      '..CTTTTBBTTTTC..',
      '...CCCCCCCCCC...'
    ];
    var soulFirePal = {
      C: [26, 138, 178], T: [52, 206, 232], B: [118, 244, 255], W: [224, 255, 255]
    };
    for (var sfy = 0; sfy < SIZE; sfy++) {
      for (var sfx = 0; sfx < SIZE; sfx++) {
        var sfc = soulFirePal[soulFireArt[sfy].charAt(sfx)];
        if (sfc) {
          var sfn = (hash2D(sfx, sfy, 14723) - 0.5) * 24;
          setPx(buf, 147, sfx, sfy, sfc[0] + sfn * 0.6, sfc[1] + sfn, sfc[2] + sfn * 0.5, 255);
        }
      }
    }

    // 148..151: JUNGLE_LOG_SIDE, JUNGLE_LOG_TOP, JUNGLE_PLANKS, JUNGLE_LEAVES_GRAY
    fillLayer(buf, 148, function (x, y) {
      var hStreak = hash2D(x >> 2, y, 14801);
      var ridge = (y % 4 === 0) ? -18 : ((y % 4 === 2) ? 14 : 0);
      var fine = hash2D(x, y, 14817);
      var moss = hash2D(x >> 1, y >> 1, 14833);
      var r = 98 + ridge + (hStreak - 0.5) * 34 + (fine - 0.5) * 18;
      var g = 78 + ridge * 0.8 + (hStreak - 0.5) * 26 + (fine - 0.5) * 14;
      var b = 46 + ridge * 0.5 + (hStreak - 0.5) * 18 + (fine - 0.5) * 10;
      if (moss > 0.68 && fine > 0.36) { r -= 22; g += 30; b -= 10; } // crisp mossy jungle bark flecks
      return [r, g, b, 255];
    });
    drawLogTop(buf, 149, [84, 68, 38], [176, 132, 96], [148, 108, 76], 14901);
    drawPlanks(buf, 150, [166, 118, 86], [114, 78, 52], [194, 146, 110], 15001);
    drawLeaves(buf, 151, [112, 112, 112], [182, 182, 182], [242, 242, 242], 15101);

    // 152: MELON_SIDE (classic striped lime & dark-green watermelon rind)
    fillLayer(buf, 152, function (x, y) {
      var n = (hash2D(x, y, 15201) - 0.5) * 18;
      var wobble = (hash2D(x, y >> 1, 15219) > 0.65) ? 1 : 0;
      var stripe = ((x + wobble) & 3) === 0;
      if (stripe) return [52 + n * 0.7, 98 + n, 28 + n * 0.5, 255];
      var hi = ((x & 3) === 2);
      return [(hi ? 148 : 122) + n, (hi ? 188 : 162) + n, (hi ? 48 : 40) + n * 0.5, 255];
    });

    // 153: MELON_TOP (radial sunburst melon rind with central stem scar)
    fillLayer(buf, 153, function (x, y) {
      var dx = x - 7.5;
      var dy = y - 7.5;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var n = (hash2D(x, y, 15301) - 0.5) * 16;
      if (dist < 1.6) return [82 + n * 0.5, 76 + n * 0.5, 42 + n * 0.4, 255];
      var ang = Math.atan2(dy, dx);
      var ray = (Math.sin(ang * 8.0) > 0.35);
      if (ray) return [54 + n * 0.7, 102 + n, 30 + n * 0.5, 255];
      return [132 + n, 174 + n, 44 + n * 0.5, 255];
    });

    // 154..157: ACACIA_LOG_SIDE, ACACIA_LOG_TOP, ACACIA_PLANKS, ACACIA_LEAVES_GRAY
    drawLogSide(buf, 154, [104, 98, 92], [66, 60, 56], [136, 130, 122], 15401, false);
    drawLogTop(buf, 155, [96, 90, 84], [178, 94, 52], [148, 74, 38], 15501);
    drawPlanks(buf, 156, [174, 94, 52], [122, 62, 32], [206, 118, 70], 15601);
    drawLeaves(buf, 157, [118, 118, 118], [184, 184, 184], [240, 240, 240], 15701);

    // 158..165: TERRACOTTA_0..7 (Plain, Orange, Red, Yellow, Brown, White, LightGray, DarkTerracotta)
    var terraCols = [
      [152, 94, 68],   // 158: Plain
      [162, 84, 38],   // 159: Orange
      [144, 62, 48],   // 160: Red
      [186, 134, 38],  // 161: Yellow
      [84, 54, 38],    // 162: Brown
      [210, 178, 162], // 163: White
      [136, 108, 98],  // 164: LightGray
      [62, 40, 36]     // 165: DarkTerracotta
    ];
    for (var ti = 0; ti < terraCols.length; ti++) {
      (function (idx, col) {
        fillLayer(buf, 158 + idx, function (x, y) {
          var band = (hash2D(x >> 2, y >> 1, 15800 + idx * 37) - 0.5) * 20;
          var fine = (hash2D(x, y, 15819 + idx * 37) - 0.5) * 18;
          var strata = ((y & 3) === 0) ? -7 : (((y & 3) === 2) ? 5 : 0);
          var d = band + fine + strata;
          return [col[0] + d, col[1] + d * 0.85, col[2] + d * 0.75, 255];
        });
      })(ti, terraCols[ti]);
    }

    // 166: RED_SAND (authentic rust-orange mesa desert sand with crisp ochre/quartz flecks)
    fillLayer(buf, 166, function (x, y) {
      var h = hash2D(x, y, 16601);
      var n = (h - 0.5) * 30;
      var ripple = Math.sin((x * 0.45 + y * 0.85)) * 10;
      var d = n + ripple;
      var r = 194 + d, g = 104 + d * 0.76, b = 42 + d * 0.52;
      if (h > 0.88) { r += 20; g += 16; b += 10; }
      else if (h < 0.12) { r -= 24; g -= 16; b -= 8; }
      return [r, g, b, 255];
    });

    // 167..170: CHERRY_LOG_SIDE, CHERRY_LOG_TOP, CHERRY_PLANKS, CHERRY_LEAVES
    fillLayer(buf, 167, function (x, y) {
      var n = (hash2D(x, y, 16701) - 0.5) * 14;
      var vGrain = (hash2D(x, y >> 2, 16717) - 0.5) * 16;
      // Pale horizontal lenticel dashes characteristic of cherry bark
      var dash = ((y % 4 === 1) && ((x + (y * 3)) % 7 < 3));
      if (dash) return [124 + n * 0.6, 94 + n * 0.5, 106 + n * 0.5, 255];
      return [62 + vGrain + n, 40 + (vGrain + n) * 0.7, 52 + (vGrain + n) * 0.8, 255];
    });
    drawLogTop(buf, 168, [58, 38, 48], [234, 174, 182], [208, 142, 154], 16801);
    drawPlanks(buf, 169, [228, 176, 184], [182, 130, 140], [248, 206, 212], 16901);
    // 170: CHERRY_LEAVES (fixed blossom pink, NO biome green tint!)
    drawLeaves(buf, 170, [206, 114, 146], [242, 162, 190], [255, 216, 232], 17001);
    // Accent tiny cherry blossom petals on solid leaf pixels
    for (var cly = 0; cly < SIZE; cly++) {
      for (var clx = 0; clx < SIZE; clx++) {
        var clPx = getPx(buf, 170, clx, cly);
        if (clPx[3] > 0 && hash2D(clx, cly, 17077) > 0.88) {
          setPx(buf, 170, clx, cly, 255, 240, 246, 255);
        }
      }
    }

    // 171..177: CRIMSON_NYLIUM_TOP/SIDE, CRIMSON_STEM_SIDE/TOP, CRIMSON_PLANKS, CRIMSON_WART_BLOCK, SHROOMLIGHT
    fillLayer(buf, 171, function (x, y) {
      var n = hash2D(x, y, 17101);
      var clump = hash2D(x >> 1, y >> 1, 17119);
      if (clump > 0.76 && n > 0.5) return [184, 52, 56, 255];
      if (clump < 0.22) return [92, 22, 30, 255];
      return [136 + (n - 0.5) * 28, 34 + (n - 0.5) * 14, 42 + (n - 0.5) * 16, 255];
    });
    copyLayer(buf, 65, 172);
    for (var cnx = 0; cnx < SIZE; cnx++) {
      var cnDepth = 3 + Math.floor(hash2D(cnx, 0, 17211) * 3.4);
      for (var cny = 0; cny < cnDepth; cny++) {
        var cnn = (hash2D(cnx, cny, 17229) - 0.5) * 24;
        setPx(buf, 172, cnx, cny, 142 + cnn, 34 + cnn * 0.5, 42 + cnn * 0.5, 255);
      }
    }
    fillLayer(buf, 173, function (x, y) {
      var n = (hash2D(x, y, 17301) - 0.5) * 14;
      var vein = ((x + ((y >> 2) & 1)) % 4 === 0);
      if (vein) return [158 + n, 44 + n * 0.5, 82 + n * 0.7, 255];
      var dark = (x % 4 === 2);
      return [(dark ? 68 : 96) + n, (dark ? 26 : 38) + n * 0.5, (dark ? 42 : 58) + n * 0.6, 255];
    });
    drawLogTop(buf, 174, [76, 28, 46], [142, 54, 78], [98, 36, 54], 17401);
    drawPlanks(buf, 175, [114, 52, 78], [74, 30, 50], [148, 72, 104], 17501);
    fillLayer(buf, 176, function (x, y) {
      var n = hash2D(x, y, 17601);
      var bump = hash2D(x >> 1, y >> 1, 17619);
      var d = (n - 0.5) * 26 + (bump - 0.5) * 30;
      if (bump > 0.78) return [168 + d * 0.5, 32 + d * 0.3, 42 + d * 0.3, 255];
      return [122 + d, 18 + d * 0.3, 26 + d * 0.4, 255];
    });
    fillLayer(buf, 177, function (x, y) {
      var n = hash2D(x, y, 17701);
      var pore = hash2D(x >> 1, y >> 1, 17719);
      if (pore > 0.68 && n > 0.35) return [255, 238 - (1 - n) * 40, 152, 255];
      if (pore < 0.24) return [192 + n * 24, 82 + n * 20, 26, 255];
      return [244 + (n - 0.5) * 22, 156 + (n - 0.5) * 26, 52 + (n - 0.5) * 18, 255];
    });

    // 178..183: WARPED_NYLIUM_TOP/SIDE, WARPED_STEM_SIDE/TOP, WARPED_PLANKS, WARPED_WART_BLOCK
    fillLayer(buf, 178, function (x, y) {
      var n = hash2D(x, y, 17801);
      var clump = hash2D(x >> 1, y >> 1, 17819);
      if (clump > 0.76 && n > 0.5) return [54, 178, 162, 255];
      if (clump < 0.22) return [26, 84, 88, 255];
      return [34 + (n - 0.5) * 18, 128 + (n - 0.5) * 28, 120 + (n - 0.5) * 24, 255];
    });
    copyLayer(buf, 65, 179);
    for (var wnx = 0; wnx < SIZE; wnx++) {
      var wnDepth = 3 + Math.floor(hash2D(wnx, 0, 17911) * 3.4);
      for (var wny = 0; wny < wnDepth; wny++) {
        var wnn = (hash2D(wnx, wny, 17929) - 0.5) * 22;
        setPx(buf, 179, wnx, wny, 36 + wnn * 0.5, 134 + wnn, 124 + wnn, 255);
      }
    }
    fillLayer(buf, 180, function (x, y) {
      var n = (hash2D(x, y, 18001) - 0.5) * 14;
      var vein = ((x + ((y >> 2) & 1)) % 4 === 0);
      if (vein) return [42 + n * 0.6, 162 + n, 156 + n, 255];
      var dark = (x % 4 === 2);
      return [(dark ? 32 : 46) + n * 0.6, (dark ? 54 : 78) + n * 0.8, (dark ? 64 : 88) + n * 0.8, 255];
    });
    drawLogTop(buf, 181, [34, 58, 66], [46, 132, 128], [34, 86, 92], 18101);
    drawPlanks(buf, 182, [44, 114, 110], [28, 76, 74], [68, 152, 146], 18201);
    fillLayer(buf, 183, function (x, y) {
      var n = hash2D(x, y, 18301);
      var bump = hash2D(x >> 1, y >> 1, 18319);
      var d = (n - 0.5) * 24 + (bump - 0.5) * 28;
      if (bump > 0.78) return [44 + d * 0.4, 172 + d * 0.6, 158 + d * 0.6, 255];
      return [22 + d * 0.4, 126 + d, 122 + d, 255];
    });

    // 184..185: BASALT_SIDE, BASALT_TOP (volcanic dark fluted columns)
    fillLayer(buf, 184, function (x, y) {
      var n = (hash2D(x, y, 18401) - 0.5) * 14;
      var colMod = x & 3;
      var groove = (colMod === 0);
      var ridge = (colMod === 2);
      var v = groove ? 48 : (ridge ? 92 : 70);
      v += (hash2D(x, y >> 2, 18419) - 0.5) * 14 + n;
      return [v, v, v + 7, 255];
    });
    fillLayer(buf, 185, function (x, y) {
      var n = (hash2D(x, y, 18501) - 0.5) * 14;
      var d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      var ring = (Math.floor(d) & 1) === 0;
      var v = ring ? 84 : 60;
      if (d > 6.5) v = 46;
      return [v + n, v + n, v + 6 + n, 255];
    });

    // 186..192: Colored Wool (WOOL_RED, BLUE, GREEN, YELLOW, BLACK, PURPLE, CYAN)
    var woolCols = [
      [176, 46, 38],   // 186: WOOL_RED
      [58, 72, 174],   // 187: WOOL_BLUE
      [88, 126, 42],   // 188: WOOL_GREEN
      [238, 200, 44],  // 189: WOOL_YELLOW
      [34, 34, 40],    // 190: WOOL_BLACK
      [134, 52, 184],  // 191: WOOL_PURPLE
      [30, 146, 158]   // 192: WOOL_CYAN
    ];
    for (var wci = 0; wci < woolCols.length; wci++) {
      (function (idx, col) {
        fillLayer(buf, 186 + idx, function (x, y) {
          var bx = x >> 1, by = y >> 1;
          var horz = ((bx + by) & 1) === 0;
          var rib = horz ? ((y & 1) === 0 ? 11 : -9) : ((x & 1) === 0 ? 9 : -11);
          var tuck = ((x & 3) === 3 && (y & 3) === 3) ? -14 : 0;
          var n = (hash2D(x, y, 18600 + idx * 37) - 0.5) * 18;
          var d = rib + tuck + n;
          return [col[0] + d, col[1] + d, col[2] + d, 255];
        });
      })(wci, woolCols[wci]);
    }

    // 193..200: Colored Concrete (WHITE, RED, BLUE, GREEN, YELLOW, BLACK, PURPLE, CYAN)
    var concCols = [
      [216, 220, 224], // 193: CONCRETE_WHITE
      [152, 34, 34],   // 194: CONCRETE_RED
      [46, 52, 152],   // 195: CONCRETE_BLUE
      [74, 102, 36],   // 196: CONCRETE_GREEN
      [242, 184, 30],  // 197: CONCRETE_YELLOW
      [20, 22, 28],    // 198: CONCRETE_BLACK
      [112, 36, 166],  // 199: CONCRETE_PURPLE
      [24, 128, 144]   // 200: CONCRETE_CYAN
    ];
    for (var cci = 0; cci < concCols.length; cci++) {
      (function (idx, col) {
        fillLayer(buf, 193 + idx, function (x, y) {
          var n = (hash2D(x, y, 19300 + idx * 31) - 0.5) * 14;
          var macro = (hash2D(x >> 1, y >> 1, 19347 + idx * 31) - 0.5) * 10;
          var d = n + macro;
          return [col[0] + d, col[1] + d, col[2] + d, 255];
        });
      })(cci, concCols[cci]);
    }

    // 201: GOLD_BLOCK (gleaming solid 24k gold architectural block)
    fillLayer(buf, 201, function (x, y) {
      var n = (hash2D(x, y, 20101) - 0.5) * 10;
      var outer = (x === 0 || x === 15 || y === 0 || y === 15);
      var inner = (x === 2 || x === 13 || y === 2 || y === 13) && (x >= 2 && x <= 13 && y >= 2 && y <= 13);
      var hiEdge = (x === 1 || y === 1) && !outer;
      var sheen = Math.abs((x + y) - 12) <= 1 && x >= 3 && x <= 12 && y >= 3 && y <= 12;
      if (outer) return [184 + n * 0.5, 124 + n * 0.5, 18, 255];
      if (hiEdge || sheen) return [255, 246, 158, 255];
      if (inner) return [214 + n * 0.5, 156 + n * 0.5, 28, 255];
      return [246 + n, 204 + n, 52 + n * 0.5, 255];
    });

    // 202: IRON_BLOCK (polished brushed silver-white iron block with bevel frame)
    fillLayer(buf, 202, function (x, y) {
      var n = (hash2D(x, y, 20201) - 0.5) * 8;
      var outer = (x === 0 || x === 15 || y === 0 || y === 15);
      var inner = (x === 2 || x === 13 || y === 2 || y === 13) && (x >= 2 && x <= 13 && y >= 2 && y <= 13);
      var hiEdge = (x === 1 || y === 1) && !outer;
      var diag = ((x + y) === 11 || (x + y) === 12) && x >= 3 && x <= 12 && y >= 3 && y <= 12;
      if (outer) return [142 + n, 146 + n, 154 + n, 255];
      if (hiEdge || diag) return [246 + n * 0.4, 248 + n * 0.4, 252 + n * 0.4, 255];
      if (inner) return [182 + n, 186 + n, 194 + n, 255];
      return [220 + n, 224 + n, 230 + n, 255];
    });

    // 203: DIAMOND_BLOCK (luminous faceted turquoise-diamond block)
    fillLayer(buf, 203, function (x, y) {
      var n = (hash2D(x, y, 20301) - 0.5) * 12;
      var outer = (x === 0 || x === 15 || y === 0 || y === 15);
      var inner = (x === 2 || x === 13 || y === 2 || y === 13) && (x >= 2 && x <= 13 && y >= 2 && y <= 13);
      var sparkle = ((x === 3 && y === 3) || (x === 4 && y === 3) || (x === 3 && y === 4) || (x === 10 && y === 6) || (x === 6 && y === 11));
      var hiEdge = (x === 1 || y === 1) && !outer;
      if (outer) return [36 + n * 0.5, 162 + n * 0.7, 166 + n * 0.7, 255];
      if (sparkle || hiEdge) return [204, 255, 252, 255];
      if (inner) return [54 + n * 0.6, 198 + n * 0.8, 196 + n * 0.8, 255];
      return [88 + n, 232 + n, 226 + n, 255];
    });

    // =========================================================================
    // v4 Block Textures (204..241 — strictly <= 254 for 8-bit mesher greedy mask)
    // =========================================================================

    // 204: EMERALD_BLOCK (brilliant faceted emerald gem block with octagonal bevel)
    fillLayer(buf, 204, function (x, y) {
      var n = (hash2D(x, y, 20401) - 0.5) * 14;
      var dx = Math.abs(x - 7.5), dy = Math.abs(y - 7.5);
      var oct = Math.max(dx, dy, (dx + dy) * 0.72);
      if (x === 0 || x === 15 || y === 0 || y === 15) return [18 + n * 0.4, 128 + n * 0.6, 48 + n * 0.4, 255];
      if ((x === 3 && y === 3) || (x === 4 && y === 3) || (x === 3 && y === 4) || (x === 5 && y === 5)) return [192, 255, 204, 255];
      if (oct > 5.8) return [26 + n * 0.5, 168 + n * 0.7, 68 + n * 0.5, 255];
      if (oct < 3.4) return [72 + n * 0.8, 238 + n * 0.7, 118 + n * 0.7, 255];
      return [42 + n * 0.7, 204 + n * 0.8, 86 + n * 0.6, 255];
    });

    // 205: BELL (golden hanging village bell on oak crossbeam & stone posts, cutout)
    var bellArt = [
      '................',
      '..SSOOOOOOOOSS..',
      '..SSddddddddSS..',
      '..SS...GG...SS..',
      '..SS..GGGG..SS..',
      '..SS.GLLLLG.SS..',
      '..SS.GLGGLG.SS..',
      '..SS.GLGGLG.SS..',
      '..SS.GGDDGG.SS..',
      '..SSGGGGGGGGSS..',
      '..SSGLLLLLLGSS..',
      '..SSDDDDDDDDSS..',
      '..SS...KK...SS..',
      '..SS........SS..',
      '................',
      '................'
    ];
    var bellPal = {
      S: [132, 134, 138], O: [158, 116, 66], d: [110, 76, 38],
      G: [224, 174, 34], L: [255, 232, 98], D: [168, 118, 18], K: [84, 62, 20]
    };
    fillLayer(buf, 205, function (x, y) {
      var c = bellPal[bellArt[y].charAt(x)];
      if (!c) return [0, 0, 0, 0];
      var n = (hash2D(x, y, 20501) - 0.5) * 14;
      return [c[0] + n, c[1] + n, c[2] + n, 255];
    });

    // 206: HAY_BALE_TOP (bundled golden wheat straw ends)
    fillLayer(buf, 206, function (x, y) {
      var n = (hash2D(x, y, 20601) - 0.5) * 28;
      var ring = ((x === 0 || x === 15 || y === 0 || y === 15) || ((x + y) % 3 === 0 && hash2D(x, y, 20602) > 0.6));
      if (ring) return [168 + n, 134 + n * 0.8, 32 + n * 0.4, 255];
      return [214 + n, 180 + n * 0.9, 54 + n * 0.5, 255];
    });

    // 207: HAY_BALE_SIDE (vertical golden straw stalks bound by crimson twine bands)
    fillLayer(buf, 207, function (x, y) {
      if (y === 4 || y === 11) {
        var tn = (hash2D(x, y, 20702) - 0.5) * 18;
        return [176 + tn, 44 + tn * 0.5, 36 + tn * 0.5, 255];
      }
      var stalk = (hash2D(x, Math.floor(y / 3), 20701) - 0.5) * 34;
      var pxn = (hash2D(x, y, 20703) - 0.5) * 16;
      return [208 + stalk + pxn, 174 + stalk * 0.9 + pxn * 0.8, 48 + stalk * 0.4, 255];
    });

    // 208: PATH_TOP (worn golden-ochre village dirt path with pebble speckles)
    fillLayer(buf, 208, function (x, y) {
      var n = (hash2D(x, y, 20801) - 0.5) * 24;
      var speck = hash2D(x, y, 20802);
      if (speck > 0.88) return [134 + n * 0.5, 114 + n * 0.5, 72 + n * 0.4, 255];
      if (speck < 0.12) return [188 + n * 0.5, 168 + n * 0.5, 102 + n * 0.4, 255];
      return [162 + n, 142 + n * 0.9, 86 + n * 0.7, 255];
    });

    // 209: PATH_SIDE (dirt with packed ochre path top edge)
    fillLayer(buf, 209, function (x, y) {
      var n = (hash2D(x, y, 20901) - 0.5) * 22;
      var edge = 2 + (hash2D(x, 0, 20902) > 0.55 ? 1 : 0);
      if (y < edge) return [158 + n, 138 + n * 0.9, 82 + n * 0.7, 255];
      if (y === edge) return [114 + n * 0.7, 86 + n * 0.6, 54 + n * 0.5, 255];
      return [134 + n, 96 + n * 0.8, 67 + n * 0.7, 255];
    });

    // 210: DEEPSLATE_TOP (concentric layered dark charcoal-slate)
    fillLayer(buf, 210, function (x, y) {
      var dx = x - 7.5, dy = y - 7.5;
      var ring = Math.sin(Math.hypot(dx, dy) * 1.45) * 12;
      var n = (hash2D(x, y, 21001) - 0.5) * 18;
      var v = 76 + ring + n;
      return [v, v + 2, v + 8, 255];
    });

    // 211: DEEPSLATE_SIDE (horizontal fractured dark blue-grey slate strata)
    fillLayer(buf, 211, function (x, y) {
      var strata = Math.sin(y * 1.35 + hash2D(Math.floor(x / 3), y, 21102) * 1.6) * 11;
      var n = (hash2D(x, y, 21101) - 0.5) * 18;
      var crack = ((y === 5 || y === 12) && hash2D(x, y, 21103) > 0.35) ? -18 : 0;
      var v = 74 + strata + n + crack;
      return [v, v + 2, v + 8, 255];
    });

    // 212: DEEPSLATE_DIAMOND_ORE (deepslate studded with bright turquoise diamond crystals)
    var ddPips = [[3, 3], [4, 3], [3, 4], [11, 5], [12, 5], [11, 6], [6, 11], [7, 11], [7, 12], [13, 12], [2, 10]];
    fillLayer(buf, 212, function (x, y) {
      for (var i = 0; i < ddPips.length; i++) {
        if (ddPips[i][0] === x && ddPips[i][1] === y) {
          return (i % 3 === 0) ? [174, 252, 252, 255] : [48, 224, 222, 255];
        }
      }
      var strata = Math.sin(y * 1.35) * 9;
      var n = (hash2D(x, y, 21201) - 0.5) * 18;
      var v = 72 + strata + n;
      return [v, v + 2, v + 8, 255];
    });

    // 213: DEEPSLATE_EMERALD_ORE (deepslate studded with radiant emerald crystals)
    var dePips = [[4, 3], [5, 3], [4, 4], [10, 4], [11, 5], [3, 11], [4, 11], [11, 10], [12, 11], [7, 8]];
    fillLayer(buf, 213, function (x, y) {
      for (var i = 0; i < dePips.length; i++) {
        if (dePips[i][0] === x && dePips[i][1] === y) {
          return (i % 3 === 0) ? [154, 255, 168, 255] : [32, 216, 86, 255];
        }
      }
      var strata = Math.sin(y * 1.35) * 9;
      var n = (hash2D(x, y, 21301) - 0.5) * 18;
      var v = 72 + strata + n;
      return [v, v + 2, v + 8, 255];
    });

    // 214: MOSS_BLOCK (vibrant lush cave moss carpet texture)
    fillLayer(buf, 214, function (x, y) {
      var h1 = hash2D(x, y, 21401);
      var h2 = hash2D(Math.floor(x / 2), Math.floor(y / 2), 21402);
      var n = (h1 - 0.5) * 22 + (h2 - 0.5) * 20;
      if (h1 > 0.84) return [124 + n * 0.5, 178 + n * 0.6, 56 + n * 0.4, 255];
      if (h1 < 0.18) return [64 + n * 0.5, 108 + n * 0.5, 34 + n * 0.4, 255];
      return [94 + n * 0.7, 144 + n * 0.8, 44 + n * 0.5, 255];
    });

    // 215: GLOW_BERRIES_VINE (hanging lush cave vine with warm luminous amber berries, cutout)
    var gbvArt = [
      '.....ggGgg......',
      '....ggG.Ggg.....',
      '.....gGGg.......',
      '....gGYYGg......',
      '.....GWWG.g.....',
      '.....gYYggG.....',
      '....ggG..Gg.....',
      '...gG.gGGg......',
      '......GGg.g.....',
      '....gGYYGgg.....',
      '....GYWWYG......',
      '.....GYYG.......',
      '.....gGGg.......',
      '......gGg.......',
      '.......g........',
      '................'
    ];
    var gbvPal = {
      g: [66, 122, 42], G: [98, 162, 54], Y: [248, 178, 42], W: [255, 242, 168]
    };
    fillLayer(buf, 215, function (x, y) {
      var c = gbvPal[gbvArt[y].charAt(x)];
      if (!c) return [0, 0, 0, 0];
      var n = (hash2D(x, y, 21501) - 0.5) * 14;
      return [c[0] + n, c[1] + n, c[2] + n, 255];
    });

    // 216: DRIPLEAF (broad lush cavern dripleaf pad on slender green stalk, cutout)
    var dlArt = [
      '................',
      '..ddddGGGGdddd..',
      '.dGGGGLLLLGGGGd.',
      '.dGLLLLLLLLLLGd.',
      '..ddGGGGGGGGdd..',
      '...dd..GG..dd...',
      '.......GG.......',
      '.......dG.......',
      '.......GG.......',
      '.......Gd.......',
      '.......GG.......',
      '......dGG.......',
      '.......GG.......',
      '.......Gd.......',
      '.......GG.......',
      '......dGGd......'
    ];
    var dlPal = { d: [56, 108, 36], G: [92, 158, 52], L: [134, 198, 76] };
    fillLayer(buf, 216, function (x, y) {
      var c = dlPal[dlArt[y].charAt(x)];
      if (!c) return [0, 0, 0, 0];
      var n = (hash2D(x, y, 21601) - 0.5) * 14;
      return [c[0] + n, c[1] + n, c[2] + n, 255];
    });

    // 217: SPORE_BLOSSOM (hanging pink-magenta lush cave blossom with golden stamen, cutout)
    var sbArt = [
      '....gggggggg....',
      '...gGGGGGGGGg...',
      '..gGPPMMMMPPGg..',
      '..gPPMLLLLMPPg..',
      '...PPMLYYLMPP...',
      '...PPLYYYYLPP...',
      '....PPLYYLPP....',
      '....PPPMLPPP....',
      '.....PP..PP.....',
      '......p..p......',
      '................',
      '....s......s....',
      '................',
      '.......s........',
      '................',
      '................'
    ];
    var sbPal = {
      g: [68, 122, 42], G: [108, 168, 58], P: [194, 72, 134], p: [158, 56, 108],
      M: [228, 110, 168], L: [248, 166, 206], Y: [248, 218, 92], s: [164, 232, 124]
    };
    fillLayer(buf, 217, function (x, y) {
      var c = sbPal[sbArt[y].charAt(x)];
      if (!c) return [0, 0, 0, 0];
      var n = (hash2D(x, y, 21701) - 0.5) * 12;
      return [c[0] + n, c[1] + n, c[2] + n, 255];
    });

    // 218: SMOOTH_BASALT (silky swirling dark charcoal-indigo geode shell)
    fillLayer(buf, 218, function (x, y) {
      var swirl = Math.sin(x * 0.55 + Math.cos(y * 0.48) * 1.8) * 12;
      var n = (hash2D(x, y, 21801) - 0.5) * 14;
      return [62 + swirl + n, 60 + swirl + n, 72 + swirl + n, 255];
    });

    // 219: CALCITE (creamy alabaster geode middle shell with subtle grey crystalline streaks)
    fillLayer(buf, 219, function (x, y) {
      var streak = Math.sin((x + y * 1.4) * 0.65) * 10;
      var n = (hash2D(x, y, 21901) - 0.5) * 16;
      var darkVein = hash2D(Math.floor(x / 2), y, 21902) > 0.85 ? -18 : 0;
      var v = 228 + streak + n + darkVein;
      return [v, v - 2, v - 8, 255];
    });

    // 220: AMETHYST_BLOCK (radiant faceted royal-violet crystal block)
    fillLayer(buf, 220, function (x, y) {
      var n = (hash2D(x, y, 22001) - 0.5) * 18;
      var facet = ((x * 3 + y * 5) % 11 === 0 || (x * 5 - y * 3 + 32) % 13 === 0);
      var gl = (x === 3 && y === 4) || (x === 4 && y === 3) || (x === 11 && y === 10) || (x === 10 && y === 11);
      if (gl) return [242, 214, 255, 255];
      if (facet) return [184 + n * 0.6, 126 + n * 0.6, 238 + n * 0.5, 255];
      if (x === 0 || x === 15 || y === 0 || y === 15) return [98 + n * 0.5, 54 + n * 0.5, 152 + n * 0.5, 255];
      return [136 + n, 82 + n * 0.8, 198 + n, 255];
    });

    // 221: AMETHYST_CLUSTER (spiky glowing lilac-violet amethyst crystal spikes, cutout)
    var acArt = [
      '................',
      '.......W........',
      '......WLP.......',
      '...W..LPP...W...',
      '..WL..LPP..LP...',
      '..LPP.PPP.LPP...',
      '..LPPWPPP.PPD...',
      '.WPPPLPPPPPPD...',
      '.LPPPLPPPPPPD...',
      '..PPPLPPPPPD....',
      '..PPPPPPPPDD....',
      '...PPDPPPDD.....',
      '...DDDDDDDD.....',
      '....DDDDDD......',
      '................',
      '................'
    ];
    var acPal = {
      W: [248, 232, 255], L: [204, 148, 252], P: [152, 86, 218], D: [92, 46, 144]
    };
    fillLayer(buf, 221, function (x, y) {
      var c = acPal[acArt[y].charAt(x)];
      if (!c) return [0, 0, 0, 0];
      var n = (hash2D(x, y, 22101) - 0.5) * 12;
      return [c[0] + n, c[1] + n, c[2] + n, 255];
    });

    // 222: SCULK (deep abyssal blue-black organic sculk with bioluminescent cyan speckles)
    fillLayer(buf, 222, function (x, y) {
      var h = hash2D(x, y, 22201);
      var wave = Math.sin(x * 0.7 + Math.cos(y * 0.6) * 2.0);
      if (h > 0.90) return [36, 214, 216, 255];
      if (h > 0.78 || wave > 0.65) return [18, 96, 108, 255];
      var n = (hash2D(x, y, 22202) - 0.5) * 12;
      return [10 + n, 28 + n, 38 + n, 255];
    });

    // 223: SCULK_VEIN (lacy glowing aqua sculk tendrils on transparent background)
    fillLayer(buf, 223, function (x, y) {
      var web = Math.abs(Math.sin(x * 0.8 + y * 0.5)) + Math.abs(Math.cos(x * 0.4 - y * 0.9));
      var h = hash2D(x, y, 22301);
      if (web < 0.72) {
        return h > 0.78 ? [46, 224, 226, 255] : [16, 118, 128, 255];
      }
      if (web < 1.12) {
        var n = (h - 0.5) * 10;
        return [12 + n, 30 + n, 40 + n, 255];
      }
      return [0, 0, 0, 0];
    });

    // 224: SCULK_SENSOR_TOP (dark sculk slab with 4 glowing aqua acoustic sockets)
    fillLayer(buf, 224, function (x, y) {
      var inSocket = ((x >= 2 && x <= 4) || (x >= 11 && x <= 13)) && ((y >= 2 && y <= 4) || (y >= 11 && y <= 13));
      if (inSocket) {
        var core = ((x === 3 || x === 12) && (y === 3 || y === 12));
        return core ? [126, 252, 252, 255] : [26, 162, 168, 255];
      }
      if (x === 0 || x === 15 || y === 0 || y === 15) return [186, 182, 152, 255];
      var n = (hash2D(x, y, 22401) - 0.5) * 14;
      return [14 + n, 48 + n, 58 + n, 255];
    });

    // 225: SCULK_SENSOR_SIDE (bone-capped dark sculk base with glowing cyan acoustic wave band)
    fillLayer(buf, 225, function (x, y) {
      var n = (hash2D(x, y, 22501) - 0.5) * 14;
      if (y <= 2) return [196 + n * 0.5, 192 + n * 0.5, 164 + n * 0.5, 255];
      if (y === 6 || y === 7) {
        return ((x + y) % 3 === 0) ? [72, 236, 236, 255] : [22, 134, 144, 255];
      }
      return [14 + n, 38 + n, 48 + n, 255];
    });

    // 226: SCULK_SHRIEKER_TOP (pale bone teeth ring around eerie glowing soul-cyan core)
    fillLayer(buf, 226, function (x, y) {
      var dx = Math.abs(x - 7.5), dy = Math.abs(y - 7.5);
      var dist = Math.max(dx, dy);
      var n = (hash2D(x, y, 22601) - 0.5) * 14;
      if (dist > 5.8) return [214 + n * 0.5, 210 + n * 0.5, 184 + n * 0.5, 255];
      if (dist < 2.2) return [114, 246, 248, 255];
      if (dist < 4.0) return [24, 148, 160, 255];
      return [12 + n, 32 + n, 44 + n, 255];
    });

    // 227: SCULK_SHRIEKER_SIDE (ribbed bone spires emerging from dark sculk)
    fillLayer(buf, 227, function (x, y) {
      var n = (hash2D(x, y, 22701) - 0.5) * 14;
      if (y < 5 && (x % 4 === 1 || x % 4 === 2)) return [214 + n * 0.5, 210 + n * 0.5, 182 + n * 0.5, 255];
      if (y === 8 && (x % 3 === 0)) return [58, 232, 236, 255];
      return [14 + n, 36 + n, 46 + n, 255];
    });

    // 228: REINFORCED_DEEPSLATE_TOP (pale ancient bone-slate frame surrounding dark core)
    fillLayer(buf, 228, function (x, y) {
      var n = (hash2D(x, y, 22801) - 0.5) * 14;
      if (x <= 2 || x >= 13 || y <= 2 || y >= 13) return [156 + n * 0.6, 160 + n * 0.6, 154 + n * 0.6, 255];
      if (x === 3 || x === 12 || y === 3 || y === 12) return [42 + n * 0.5, 48 + n * 0.5, 56 + n * 0.5, 255];
      return [68 + n, 74 + n, 82 + n, 255];
    });

    // 229: REINFORCED_DEEPSLATE_SIDE (ancient city dark slate reinforced with pale bone pillars)
    fillLayer(buf, 229, function (x, y) {
      var n = (hash2D(x, y, 22901) - 0.5) * 14;
      if (y <= 2 || y >= 13) return [154 + n * 0.6, 158 + n * 0.6, 152 + n * 0.6, 255];
      if (x <= 1 || x >= 14 || x === 7 || x === 8) return [134 + n * 0.5, 138 + n * 0.5, 134 + n * 0.5, 255];
      return [56 + n, 60 + n, 70 + n, 255];
    });

    // 230: SCULK_CATALYST_TOP (pale bone bloom dotted with cyan soul pores)
    fillLayer(buf, 230, function (x, y) {
      var h = hash2D(x, y, 23001);
      var n = (h - 0.5) * 18;
      if (h > 0.86) return [48, 226, 228, 255];
      if (h < 0.22) return [18, 56, 66, 255];
      return [214 + n * 0.6, 210 + n * 0.6, 184 + n * 0.6, 255];
    });

    // 231: SCULK_CATALYST_SIDE (bone cap over dark glowing sculk core)
    fillLayer(buf, 231, function (x, y) {
      var h = hash2D(x, y, 23101);
      var n = (h - 0.5) * 14;
      if (y <= 3) return [210 + n * 0.5, 206 + n * 0.5, 178 + n * 0.5, 255];
      if (h > 0.85) return [42, 222, 224, 255];
      return [14 + n, 38 + n, 48 + n, 255];
    });

    // 232: HOPPER_TOP (dark iron funnel rim descending into pitch-dark chute)
    fillLayer(buf, 232, function (x, y) {
      var n = (hash2D(x, y, 23201) - 0.5) * 12;
      var dist = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      if (dist > 6.2) return [96 + n, 98 + n, 104 + n, 255];
      if (dist > 4.2) return [64 + n, 66 + n, 72 + n, 255];
      if (dist > 2.2) return [42 + n, 44 + n, 48 + n, 255];
      return [20 + n * 0.5, 20 + n * 0.5, 24 + n * 0.5, 255];
    });

    // 233: HOPPER_SIDE (riveted dark iron funnel housing)
    fillLayer(buf, 233, function (x, y) {
      var n = (hash2D(x, y, 23301) - 0.5) * 12;
      if (y === 0 || y === 5 || y === 15 || x === 0 || x === 15) return [54 + n, 56 + n, 62 + n, 255];
      if ((y === 2 || y === 8) && (x === 3 || x === 12)) return [124, 128, 134, 255];
      if (y > 9 && (x < 3 || x > 12)) return [42 + n, 44 + n, 50 + n, 255];
      return [82 + n, 84 + n, 90 + n, 255];
    });

    // 234: OBSERVER_FRONT (iconic grumpy stone observer face)
    var obsArt = [
      'DDDDDDDDDDDDDDDD',
      'DMMLMMMMMMMMMMMD',
      'DMLLMMBBBBMMLLMD',
      'DMMMKBWWWWBKMMMD',
      'DMMMBWKKWWWBMMMD',
      'DMMMBWKKWWWBMMMD',
      'DMMMKBWWWWBKMMMD',
      'DMMMMMBBBBMMMMMD',
      'DMMMMMMMMMMMMMMD',
      'DMMMBBBBBBBBMMMD',
      'DMMBKKKKKKKKBMMD',
      'DMMBKKRRRRKKBMMD',
      'DMMBKKKKKKKKBMMD',
      'DMMMBBBBBBBBMMMD',
      'DMMMMMMMMMMMMMMD',
      'DDDDDDDDDDDDDDDD'
    ];
    var obsPal = {
      D: [74, 76, 80], M: [112, 114, 118], L: [148, 150, 154],
      B: [56, 58, 62], K: [24, 24, 28], W: [212, 214, 218], R: [216, 46, 36]
    };
    fillLayer(buf, 234, function (x, y) {
      var c = obsPal[obsArt[y].charAt(x)];
      var n = (hash2D(x, y, 23401) - 0.5) * 12;
      return [c[0] + n, c[1] + n, c[2] + n, 255];
    });

    // 235: OBSERVER_BACK (dark stone casing with glowing redstone output socket)
    fillLayer(buf, 235, function (x, y) {
      var n = (hash2D(x, y, 23501) - 0.5) * 14;
      var dx = Math.abs(x - 7.5), dy = Math.abs(y - 7.5);
      if (dx <= 1.6 && dy <= 1.6) return [242, 48, 36, 255];
      if (dx <= 2.6 && dy <= 2.6) return [124, 24, 20, 255];
      if (x === 0 || x === 15 || y === 0 || y === 15) return [64 + n, 66 + n, 70 + n, 255];
      return [102 + n, 104 + n, 108 + n, 255];
    });

    // 236: OBSERVER_SIDE (cobble-slate casing with redstone signal stripe)
    fillLayer(buf, 236, function (x, y) {
      var n = (hash2D(x, y, 23601) - 0.5) * 14;
      if (x === 0 || x === 15 || y === 0 || y === 15) return [64 + n, 66 + n, 70 + n, 255];
      if ((y === 7 || y === 8) && x >= 3 && x <= 12) return [176 + n * 0.5, 42, 34, 255];
      return [106 + n, 108 + n, 112 + n, 255];
    });

    // 237: OBSERVER_TOP (stone top with dark directional arrow)
    fillLayer(buf, 237, function (x, y) {
      var n = (hash2D(x, y, 23701) - 0.5) * 14;
      var arrow = (y >= 4 && y <= 12 && Math.abs(x - 7.5) <= (y < 8 ? (y - 3) : 1.6));
      if (arrow) return [46 + n * 0.6, 48 + n * 0.6, 52 + n * 0.6, 255];
      if (x === 0 || x === 15 || y === 0 || y === 15) return [68 + n, 70 + n, 74 + n, 255];
      return [116 + n, 118 + n, 122 + n, 255];
    });

    // 238: DISPENSER_FRONT (stone furnace casing with round dark dispenser launch hole)
    fillLayer(buf, 238, function (x, y) {
      var n = (hash2D(x, y, 23801) - 0.5) * 18;
      var dist = Math.hypot(x - 7.5, y - 6.5);
      if (dist < 2.6) return [24, 24, 28, 255];
      if (dist < 3.5) return [68 + n * 0.5, 68 + n * 0.5, 72 + n * 0.5, 255];
      if (y === 11 && x >= 5 && x <= 10) return [32, 32, 36, 255];
      if (x === 0 || x === 15 || y === 0 || y === 15) return [84 + n, 84 + n, 88 + n, 255];
      return [132 + n, 132 + n, 136 + n, 255];
    });

    // 239: DROPPER_FRONT (stone casing with smiling triangular dropper opening)
    fillLayer(buf, 239, function (x, y) {
      var n = (hash2D(x, y, 23901) - 0.5) * 18;
      var inTri = (y >= 5 && y <= 10 && Math.abs(x - 7.5) <= (10.5 - y) * 0.72);
      if (inTri) return [26, 26, 30, 255];
      if (x === 0 || x === 15 || y === 0 || y === 15) return [84 + n, 84 + n, 88 + n, 255];
      return [132 + n, 132 + n, 136 + n, 255];
    });

    // 240: COMPARATOR_TOP (smooth stone circuit plate with quartz center & 3 redstone pins)
    fillLayer(buf, 240, function (x, y) {
      var n = (hash2D(x, y, 24001) - 0.5) * 10;
      if (x === 0 || x === 15 || y === 0 || y === 15) return [102 + n, 104 + n, 108 + n, 255];
      // Front quartz comparator crystal
      if (x >= 6 && x <= 9 && y >= 2 && y <= 5) return [244, 240, 232, 255];
      // Two rear redstone torches
      if (((x >= 3 && x <= 5) || (x >= 10 && x <= 12)) && y >= 10 && y <= 12) return [242, 42, 34, 255];
      // Redstone circuit lines
      if ((y === 7 && x >= 4 && x <= 11) || (x === 7 && y >= 5 && y <= 11) || (x === 8 && y >= 5 && y <= 11)) {
        return [186, 34, 28, 255];
      }
      return [162 + n, 164 + n, 168 + n, 255];
    });

    // 241: COMPARATOR_SIDE (smooth stone base edge with redstone trace)
    fillLayer(buf, 241, function (x, y) {
      var n = (hash2D(x, y, 24101) - 0.5) * 12;
      if (y === 0) return [176, 40, 32, 255];
      return [138 + n, 140 + n, 144 + n, 255];
    });

    // 242..255: clean reserved solid defaults
    for (var resL = 242; resL < LAYERS; resL++) {
      fillLayer(buf, resL, function () { return [255, 255, 255, 255]; });
    }

    cachedAtlas = buf;
    return buf;
  }

  // Build crisp 16x16 RGBA pixel art for all items (100..135)
  function renderSpritePattern(rows, palette) {
    var out = new Uint8Array(LAYER_BYTES);
    for (var y = 0; y < SIZE; y++) {
      var row = rows[y] || '';
      for (var x = 0; x < SIZE; x++) {
        var ch = row.charAt(x);
        var col = palette[ch];
        if (col) {
          var i = (y * SIZE + x) * 4;
          out[i] = clampByte(col[0]);
          out[i + 1] = clampByte(col[1]);
          out[i + 2] = clampByte(col[2]);
          out[i + 3] = col.length > 3 ? clampByte(col[3]) : 255;
        }
      }
    }
    return out;
  }

  var TIER_PALETTES = {
    wood:    { M: [164, 124, 72], L: [198, 156, 98], D: [106, 74, 38], O: [66, 44, 22] },
    stone:   { M: [148, 150, 154], L: [188, 192, 196], D: [104, 106, 110], O: [62, 64, 68] },
    iron:    { M: [212, 216, 222], L: [248, 250, 255], D: [152, 158, 166], O: [88, 92, 98] },
    diamond: { M: [64, 224, 226], L: [168, 254, 255], D: [32, 162, 174], O: [18, 96, 108] },
    gold:    { M: [246, 206, 54], L: [255, 246, 156], D: [194, 142, 22], O: [112, 76, 14] }
  };

  var HANDLE_PAL = {
    H: [142, 98, 52],
    h: [104, 68, 34],
    K: [68, 44, 22]
  };

  function mergePal(a, b) {
    var r = {};
    var k;
    for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) r[k] = a[k];
    for (k in b) if (Object.prototype.hasOwnProperty.call(b, k)) r[k] = b[k];
    return r;
  }

  var PICKAXE_ART = [
    '................',
    '......OOOOO.....',
    '....OOLLLLMO....',
    '...OLMMMDMMLO...',
    '...OODDOOMMMO...',
    '.........OHDMO..',
    '........OHhOMO..',
    '.......OHh..OMO.',
    '......OHh....OO.',
    '.....OHh........',
    '....OHh.........',
    '...OHh..........',
    '..OHh...........',
    '..OK............',
    '................',
    '................'
  ];

  var AXE_ART = [
    '................',
    '.......OOOO.....',
    '.....OOLLLMO....',
    '....OLLMMMMLO...',
    '....OLMMMDMMO...',
    '.....OOMDHMMO...',
    '......OOHhDO....',
    '.......OHhO.....',
    '......OHh.......',
    '.....OHh........',
    '....OHh.........',
    '...OHh..........',
    '..OHh...........',
    '..OK............',
    '................',
    '................'
  ];

  var SHOVEL_ART = [
    '................',
    '..........OOO...',
    '.........OLLMO..',
    '........OLMMMO..',
    '........OLMMDO..',
    '........OHDMO...',
    '.......OHhOO....',
    '......OHh.......',
    '.....OHh........',
    '....OHh.........',
    '...OHh..........',
    '..OHh...........',
    '..OK............',
    '................',
    '................',
    '................'
  ];

  var SWORD_ART = [
    '................',
    '............OOO.',
    '...........OLLO.',
    '..........OLMLO.',
    '.........OLMMO..',
    '........OLMMO...',
    '.......OLMMO....',
    '......OLMMO.....',
    '...OO.OLMO......',
    '...ODOLMO.......',
    '....ODDO........',
    '...OHhDO........',
    '..OHh.OO........',
    '..OK............',
    '................',
    '................'
  ];

  var HOE_ART = [
    '................',
    '......OOOOO.....',
    '.....OLLLLMO....',
    '....OLMMMDMLO...',
    '.....OOODOMMO...',
    '.........OHDO...',
    '........OHhO....',
    '.......OHhO.....',
    '......OHhO......',
    '.....OHhO.......',
    '....OHhO........',
    '...OHhO.........',
    '..OHhO..........',
    '..OKO...........',
    '................',
    '................'
  ];

  function generateItemSprites() {
    if (cachedItemPixels) return cachedItemPixels;
    var items = {};

    // 100: STICK
    items[100] = renderSpritePattern([
      '................',
      '................',
      '...........OO...',
      '..........OHhO..',
      '.........OHhO...',
      '........OHhO....',
      '.......OHhO.....',
      '......OHhO......',
      '.....OHhO.......',
      '....OHhO........',
      '...OHhO.........',
      '..OHhO..........',
      '..OKO...........',
      '................',
      '................',
      '................'
    ], mergePal(HANDLE_PAL, { O: [66, 42, 20] }));

    // 101: COAL
    items[101] = renderSpritePattern([
      '................',
      '................',
      '......OOOO......',
      '....OOGGGGOO....',
      '...OGGDDDDGGO...',
      '..OGDLDDDDDDGO..',
      '..OGDDDDDDDBBO..',
      '..OGDDDGDDDBBO..',
      '..OGDDDDDDBBBO..',
      '...OGDDDBBBBO...',
      '....OOBBBBBO....',
      '.....OOOOOO.....',
      '................',
      '................',
      '................',
      '................'
    ], {
      O: [18, 18, 22], B: [28, 28, 34], D: [46, 46, 52], G: [72, 72, 80], L: [104, 104, 114]
    });

    // 102: IRON_INGOT
    var ingotArt = [
      '................',
      '................',
      '................',
      '........OOOO....',
      '......OOLLLLOO..',
      '....OOLLLLLMMLO.',
      '...OLLLLMMMMDMO.',
      '..OLLMDDDDDDMDMO',
      '..OMDDDDDDDDDMO.',
      '..OODDDDDDDDMOO.',
      '....OODDDDDMOO..',
      '......OODDMOO...',
      '........OOOO....',
      '................',
      '................',
      '................'
    ];
    items[102] = renderSpritePattern(ingotArt, {
      O: [72, 76, 82], D: [148, 152, 160], M: [204, 208, 214], L: [248, 250, 255]
    });

    // 103: GOLD_INGOT
    items[103] = renderSpritePattern(ingotArt, {
      O: [112, 76, 12], D: [204, 152, 24], M: [246, 206, 54], L: [255, 246, 158]
    });

    // 104: DIAMOND
    items[104] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '...OOLLLLLLOO...',
      '..OLLWWLLMMMDO..',
      '.OLWWLLMMMMMDDO.',
      '.OLLLMMMMMMMDDO.',
      '.OMMMMMMMMMDDDO.',
      '..OMMMMMMMDDDDO.',
      '...OMMMMMDDDDO..',
      '....OMMMDDDDO...',
      '.....OMDDDDO....',
      '......ODDDO.....',
      '.......OOO......',
      '................',
      '................'
    ], {
      O: [18, 88, 98], D: [28, 166, 178], M: [68, 228, 232], L: [164, 252, 255], W: [240, 255, 255]
    });

    // 105: REDSTONE
    items[105] = renderSpritePattern([
      '................',
      '................',
      '................',
      '.......OO.......',
      '.....OORROO.....',
      '....ORHHRRRO....',
      '...ORHRRRRRDO...',
      '..ORRRRRHHRRDO..',
      '..ORRRDDRRRRDO..',
      '.ORRRDDDDRRRRDO.',
      '.OODDDDDDDDDDOO.',
      '...OOOOOOOOOO...',
      '................',
      '................',
      '................',
      '................'
    ], {
      O: [96, 12, 12], D: [158, 18, 18], R: [224, 34, 28], H: [255, 118, 98]
    });

    // 106: BRICK_ITEM
    items[106] = renderSpritePattern(ingotArt, {
      O: [78, 32, 24], D: [134, 58, 44], M: [176, 82, 62], L: [206, 114, 90]
    });

    // 110..125: Tools (Wood, Stone, Iron, Diamond)
    var tiers = ['wood', 'stone', 'iron', 'diamond'];
    for (var ti = 0; ti < 4; ti++) {
      var pal = mergePal(HANDLE_PAL, TIER_PALETTES[tiers[ti]]);
      items[110 + ti] = renderSpritePattern(PICKAXE_ART, pal);
      items[114 + ti] = renderSpritePattern(AXE_ART, pal);
      items[118 + ti] = renderSpritePattern(SHOVEL_ART, pal);
      items[122 + ti] = renderSpritePattern(SWORD_ART, pal);
    }

    // 130: RAW_PORK & 131: COOKED_PORK
    var chopArt = [
      '................',
      '................',
      '.......OOOOO....',
      '.....OOFFFFFO...',
      '....OFMMMMMFFO..',
      '...OFMMFFMMMFO..',
      '..OFMMFFMMMMDO..',
      '..OFMMMMMMMDDDO.',
      '..OFMMMMMMDDDDO.',
      '..OODMMMMDDDDO..',
      '...OODDDDDDDO...',
      '.....OOOOOOO....',
      '................',
      '................',
      '................',
      '................'
    ];
    items[130] = renderSpritePattern(chopArt, {
      O: [138, 56, 62], D: [206, 104, 110], M: [242, 146, 150], F: [255, 212, 214]
    });
    items[131] = renderSpritePattern(chopArt, {
      O: [82, 46, 22], D: [148, 92, 46], M: [198, 136, 76], F: [236, 194, 134]
    });

    // 132: RAW_BEEF & 133: COOKED_BEEF
    var beefArt = [
      '................',
      '................',
      '......OOOOOO....',
      '....OOMMMMMMOO..',
      '...OMMFFMMMMMDO.',
      '..OMMFFMMMMMDDO.',
      '..OMMMMMFFMMDDO.',
      '..OMMMMMMMDDDDO.',
      '..ODMMMMMDDDDO..',
      '...ODDDDDDDDO...',
      '....OOOOOOOO....',
      '................',
      '................',
      '................',
      '................',
      '................'
    ];
    items[132] = renderSpritePattern(beefArt, {
      O: [98, 22, 26], D: [164, 34, 40], M: [212, 54, 58], F: [248, 218, 218]
    });
    items[133] = renderSpritePattern(beefArt, {
      O: [54, 28, 16], D: [98, 52, 28], M: [138, 78, 42], F: [176, 114, 68]
    });

    // 134: APPLE
    items[134] = renderSpritePattern([
      '................',
      '........OO......',
      '.......OSSO.OO..',
      '........OSOGGO..',
      '....OOOOOOOGOO..',
      '...ORRRRROORRO..',
      '..ORRHHRRRRRRDO.',
      '..ORHHRRRRRRRDO.',
      '..ORRRRRRRRRDDO.',
      '..ORRRRRRRRRDDO.',
      '..ORRRRRRRRDDD..',
      '...ORRRRRRRDD...',
      '....ORRRRRDD....',
      '.....OOOROO.....',
      '.......OO.......',
      '................'
    ], {
      O: [72, 16, 18], D: [158, 22, 28], R: [222, 34, 42], H: [255, 164, 168],
      S: [116, 74, 38], G: [78, 168, 52]
    });

    // 135: BREAD
    items[135] = renderSpritePattern([
      '................',
      '................',
      '................',
      '.......OOOOOO...',
      '.....OOLLLLLMO..',
      '....OLLMMMLMMDO.',
      '...OLMLMMMLMMDO.',
      '..OLMMMMMMMDMDDO',
      '..OMMMMMMMDDMDDO',
      '..OMDDDDDDDDDDO.',
      '..OODDDDDDDDOO..',
      '....OOOOOOOO....',
      '................',
      '................',
      '................',
      '................'
    ], {
      O: [84, 52, 18], D: [152, 102, 42], M: [204, 148, 68], L: [238, 194, 112]
    });

    // 136: BOW
    items[136] = renderSpritePattern([
      '................',
      '......OOOO......',
      '.....OLMMOO.....',
      '....OLMO..SO....',
      '...OLMO....S....',
      '..OLMO.....S....',
      '..OMO......S....',
      '..OMO......S....',
      '..OMO......S....',
      '..ODMO.....S....',
      '...ODMO....S....',
      '....ODMO..SO....',
      '.....ODMMOO.....',
      '......OOOO......',
      '................',
      '................'
    ], {
      O: [64, 40, 18], D: [108, 72, 34], M: [156, 112, 58], L: [194, 150, 86], S: [224, 224, 218]
    });

    // 137: ARROW
    items[137] = renderSpritePattern([
      '................',
      '...........OOOO.',
      '..........OLLMO.',
      '..........OLMMO.',
      '.........OOMMO..',
      '........OHhOO...',
      '.......OHhO.....',
      '......OHhO......',
      '.....OHhO.......',
      '....OHhO........',
      '..FOHhO.........',
      '.FFOhOF.........',
      '.OFFOFF.........',
      '..OFFO..........',
      '................',
      '................'
    ], mergePal(HANDLE_PAL, {
      O: [58, 60, 66], M: [168, 174, 182], L: [226, 232, 240], F: [242, 242, 246]
    }));

    // 138: FLINT_AND_STEEL
    items[138] = renderSpritePattern([
      '................',
      '................',
      '.....OOOO.......',
      '...OOLLMMO......',
      '..OLLMOOMMO.....',
      '..OLMO..OMO.....',
      '..OMD....O..OO..',
      '..OMD..Y...OGGO.',
      '..OMD.YWY.OGDDO.',
      '..ODMO.Y.OGDDDO.',
      '...ODMO..OGDDO..',
      '....OODMO.OGDO..',
      '......OOO..OO...',
      '................',
      '................',
      '................'
    ], {
      O: [54, 56, 62], D: [134, 140, 148], M: [194, 200, 208], L: [242, 246, 252],
      G: [78, 80, 86], Y: [255, 168, 36], W: [255, 246, 156]
    });

    // 139: BUCKET, 140: WATER_BUCKET, 141: LAVA_BUCKET
    var bucketArt = [
      '................',
      '................',
      '....OOOOOOOO....',
      '..OOLLLLLLLLOO..',
      '.OLLFFFFFFFFFFO.',
      '.OMFFFFFFFFFMMO.',
      '..OOFFFFFFFFOO..',
      '..OLMMMMMMMMDO..',
      '..OLMMMMMMMMDO..',
      '...OLMMMMMMDO...',
      '...OLMMMMMMDO...',
      '....OLMMMMDO....',
      '....OODDDDOO....',
      '......OOOO......',
      '................',
      '................'
    ];
    var bucketBase = {
      O: [64, 68, 74], D: [128, 134, 142], M: [188, 194, 204], L: [238, 242, 248]
    };
    items[139] = renderSpritePattern(bucketArt, mergePal(bucketBase, { F: [94, 98, 106] }));
    items[140] = renderSpritePattern(bucketArt, mergePal(bucketBase, { F: [46, 132, 238] }));
    items[141] = renderSpritePattern(bucketArt, mergePal(bucketBase, { F: [252, 136, 24] }));

    // 142..153: Armor (Leather, Iron, Diamond)
    var ARMOR_PALETTES = {
      leather: { O: [62, 34, 16], D: [110, 62, 30], M: [154, 88, 44], L: [194, 124, 72] },
      iron:    { O: [68, 72, 80], D: [142, 148, 158], M: [204, 210, 218], L: [248, 250, 255] },
      diamond: { O: [18, 86, 98], D: [30, 162, 176], M: [68, 228, 234], L: [172, 254, 255] }
    };

    var HELMET_ART = [
      '................',
      '................',
      '................',
      '....OOOOOOOO....',
      '...OLLLLMMMMO...',
      '..OLLMMMMMMMDO..',
      '..OLMMMMMMMMDO..',
      '..OLMMOOOOOMDO..',
      '..OLMO....OMDO..',
      '..OLMO....OMDO..',
      '..ODDO....ODDO..',
      '...OO......OO...',
      '................',
      '................',
      '................',
      '................'
    ];

    var CHESTPLATE_ART = [
      '................',
      '................',
      '..OOOO....OOOO..',
      '.OLLMMOOOOLLMDO.',
      '.OLMMMMMMMMMMDO.',
      '.OLMMMMMMMMMMDO.',
      '.OODLMMMMMMDOOO.',
      '...OLMMMMMMDO...',
      '...OLMMMMMMDO...',
      '...OLMMMMMMDO...',
      '...OLMMMMMMDO...',
      '...OLDDDDDDDO...',
      '...ODDDDDDDDO...',
      '....OOOOOOOO....',
      '................',
      '................'
    ];

    var LEGGINGS_ART = [
      '................',
      '................',
      '...OOOOOOOOOO...',
      '...OLLLLMMMMO...',
      '...OLMMMMMMDO...',
      '...OLMMMMMMDO...',
      '...OLMMOOMMDO...',
      '...OLMO..OMDO...',
      '...OLMO..OMDO...',
      '...OLMO..OMDO...',
      '...OLMO..OMDO...',
      '...OLMO..OMDO...',
      '...ODDO..ODDO...',
      '....OO....OO....',
      '................',
      '................'
    ];

    var BOOTS_ART = [
      '................',
      '................',
      '................',
      '................',
      '................',
      '...OOOO..OOOO...',
      '...OLMO..OLMO...',
      '...OLMO..OLMO...',
      '..OOLMO..OLMOO..',
      '.OLLMMO..OMMMDO.',
      '.OLMMMO..OMMMDO.',
      '.ODDDDO..ODDDDO.',
      '..OOOO....OOOO..',
      '................',
      '................',
      '................'
    ];

    var armorTiers = [
      { base: 142, pal: ARMOR_PALETTES.leather },
      { base: 146, pal: ARMOR_PALETTES.iron },
      { base: 150, pal: ARMOR_PALETTES.diamond }
    ];
    for (var ai = 0; ai < armorTiers.length; ai++) {
      var at = armorTiers[ai];
      items[at.base + 0] = renderSpritePattern(HELMET_ART, at.pal);
      items[at.base + 1] = renderSpritePattern(CHESTPLATE_ART, at.pal);
      items[at.base + 2] = renderSpritePattern(LEGGINGS_ART, at.pal);
      items[at.base + 3] = renderSpritePattern(BOOTS_ART, at.pal);
    }

    // 154: LEATHER
    items[154] = renderSpritePattern([
      '................',
      '................',
      '....OOO..OOO....',
      '...OLMOOOOLLO...',
      '...OLMMMMMMDO...',
      '..OOLMMMMMMDOO..',
      '..OLMMLLLMMMDO..',
      '..OLMMLLMMMMDO..',
      '..OLMMMMMMMMDO..',
      '...OLMMMMMMDO...',
      '...OLMMMMMMDO...',
      '..OOLMMMMMDDOO..',
      '..ODDDDOODDDDO..',
      '...OOO....OOO...',
      '................',
      '................'
    ], {
      O: [72, 38, 18], D: [122, 66, 32], M: [168, 96, 48], L: [204, 134, 78]
    });

    // 155: BONE
    items[155] = renderSpritePattern([
      '................',
      '..........OOO...',
      '.........OLLLO..',
      '........OLLMLLO.',
      '........OOMMLLO.',
      '.......OLLMDOO..',
      '......OLLMDO....',
      '.....OLLMDO.....',
      '....OLLMDO......',
      '...OLLMDO.......',
      '..OLLMDO........',
      '.OLLMOO.........',
      '.OLLMDO.........',
      '..ODDO..........',
      '................',
      '................'
    ], {
      O: [112, 110, 102], D: [188, 184, 170], M: [226, 222, 208], L: [250, 248, 238]
    });

    // 156: RAW_CHICKEN & 157: COOKED_CHICKEN
    var chickenArt = [
      '................',
      '................',
      '......OOOO......',
      '....OOLLLLOO....',
      '...OLMMMMMMDO...',
      '..OLMMLLMMMMDO..',
      '..OMMMMMMMMMDO..',
      '..OMMMMMMMMDDO..',
      '...OMMMMMMDDO...',
      '....OOMMMDDO....',
      '......OODBO.....',
      '.......OBBO.....',
      '......OBWWO.....',
      '.......OO.......',
      '................',
      '................'
    ];
    items[156] = renderSpritePattern(chickenArt, {
      O: [152, 92, 86], D: [214, 146, 138], M: [242, 184, 174], L: [255, 218, 208],
      B: [212, 204, 188], W: [248, 244, 234]
    });
    items[157] = renderSpritePattern(chickenArt, {
      O: [96, 52, 20], D: [162, 94, 38], M: [212, 136, 58], L: [244, 186, 98],
      B: [204, 194, 174], W: [246, 242, 228]
    });

    // 158: FEATHER
    items[158] = renderSpritePattern([
      '................',
      '..........OOOO..',
      '........OOLLWWO.',
      '.......OLWWWWWO.',
      '......OLWWWLWO..',
      '.....OLWWWLWO...',
      '....OLWWWLWO....',
      '....OLWMLWO.....',
      '...OLWMLWO......',
      '...OLMLOO.......',
      '....OMO.........',
      '...OMO..........',
      '..OMO...........',
      '..OO............',
      '................',
      '................'
    ], {
      O: [118, 118, 126], M: [188, 190, 198], L: [226, 228, 234], W: [252, 252, 255]
    });

    // 159: RAW_MUTTON & 160: COOKED_MUTTON
    var muttonArt = [
      '................',
      '................',
      '.......OOOOO....',
      '.....OOMMMMOO...',
      '....OMMFFMMMDO..',
      '...OMMFFMMMMDO..',
      '...OMMMMMMMDDO..',
      '..OOMMMMMDDDO...',
      '..OBBMMMDDDO....',
      '..OBWODDDDO.....',
      '...OO.OOOO......',
      '................',
      '................',
      '................',
      '................',
      '................'
    ];
    items[159] = renderSpritePattern(muttonArt, {
      O: [118, 28, 34], D: [176, 48, 54], M: [218, 76, 82], F: [248, 206, 208],
      B: [214, 208, 194], W: [248, 244, 236]
    });
    items[160] = renderSpritePattern(muttonArt, {
      O: [64, 32, 18], D: [112, 62, 34], M: [158, 92, 52], F: [204, 148, 96],
      B: [206, 198, 182], W: [246, 242, 230]
    });

    // 161: RAW_RABBIT & 162: COOKED_RABBIT
    var rabbitArt = [
      '................',
      '................',
      '.....OOO........',
      '....OLMMO.......',
      '....OMMMDO..OO..',
      '...OLMMMMDOOLLO.',
      '...OMMMMMMMMLDO.',
      '...OMMMMMMMMDDO.',
      '....OMMMMMDDDO..',
      '....OOMMMDDDO...',
      '.....OBWODDO....',
      '......OO.OO.....',
      '................',
      '................',
      '................',
      '................'
    ];
    items[161] = renderSpritePattern(rabbitArt, {
      O: [148, 84, 78], D: [204, 132, 124], M: [236, 170, 160], L: [252, 208, 198],
      B: [218, 212, 196], W: [248, 244, 236]
    });
    items[162] = renderSpritePattern(rabbitArt, {
      O: [84, 46, 20], D: [146, 82, 36], M: [196, 124, 58], L: [232, 174, 96],
      B: [208, 198, 178], W: [246, 242, 230]
    });

    // 163: ROTTEN_FLESH
    items[163] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '...OOMMMMMMOO...',
      '..OMMGGMMMMMDO..',
      '..OMGGMMMMMDDO..',
      '..OMMMMMGGMDDO..',
      '..OMMMMGGGDDDO..',
      '...OMMMMMDDDO...',
      '...ODMMDDDDDO...',
      '....OODDDDDO....',
      '......OOOOO.....',
      '................',
      '................',
      '................',
      '................'
    ], {
      O: [64, 34, 18], D: [118, 62, 32], M: [154, 84, 44], G: [104, 146, 56]
    });

    // Note: ID 164 is block MC.BLOCKS.COMPARATOR (rendered via getSpecialBlockIconPixels, not an item alias)

    // 165: STRING (rich 5-tone coiled silk thread with specular highlight & twist shadow)
    items[165] = renderSpritePattern([
      '................',
      '.........OOO....',
      '........OHWLO...',
      '.......OHS.OLO..',
      '......OWS...OLO.',
      '......OWS..OHO..',
      '.......OWOOWS...',
      '........OHWO....',
      '.......OWOOWS...',
      '......OWS..OWO..',
      '.....OHS....OLO.',
      '....OWS....OWO..',
      '...OHWO...OWS...',
      '....OOOWWWO.....',
      '.......OOO......',
      '................'
    ], {
      O: [108, 112, 122], S: [156, 160, 170], L: [198, 202, 210], W: [232, 236, 242], H: [255, 255, 255]
    });

    // 166: GUNPOWDER
    items[166] = renderSpritePattern([
      '................',
      '................',
      '................',
      '.......OO.......',
      '.....OOGGOO.....',
      '....OGLGGDGO....',
      '...OGGDDGGGDO...',
      '..OGGGLGGDDDDO..',
      '..OGDDDDGGDDDO..',
      '.OGDDDDGLDDDDDO.',
      '.OODDDDDDDDDDOO.',
      '...OOOOOOOOOO...',
      '................',
      '................',
      '................',
      '................'
    ], {
      O: [38, 38, 42], D: [72, 72, 78], G: [114, 114, 122], L: [164, 164, 174]
    });

    // 167: ENDER_PEARL
    items[167] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '...OODDDDDDOO...',
      '..ODDMLLLLMDDO..',
      '..ODMLWLLMMMDO..',
      '.ODMLWLLMMMMMDO.',
      '.ODMMMMMKKMMMDO.',
      '.ODMMMMKKKKMMDO.',
      '.ODMMMMMKKMMMDO.',
      '..ODMMMMMMMMDO..',
      '..ODDDMMMMDDDO..',
      '...OODDDDDDOO...',
      '.....OOOOOO.....',
      '................',
      '................'
    ], {
      O: [8, 28, 30], K: [12, 48, 48], D: [18, 92, 84], M: [34, 154, 136],
      L: [88, 218, 194], W: [198, 255, 242]
    });

    // 168: SLIMEBALL
    items[168] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '...OOLLLLLLOO...',
      '..OLLWLLMMMMDO..',
      '..OLWLLMMMMMDO..',
      '.OLMMMMMMMMMMDO.',
      '.OMMMMMMMMMMDDO.',
      '.OMMMMMMMMMMDDO.',
      '.OMMMMMMMMMDDDO.',
      '..OMMMMMMMDDDO..',
      '..ODDDDDDDDDDO..',
      '...OODDDDDDOO...',
      '.....OOOOOO.....',
      '................',
      '................'
    ], {
      O: [36, 98, 30], D: [68, 152, 54], M: [108, 204, 84], L: [166, 236, 134], W: [228, 255, 210]
    });

    // 169: BLAZE_ROD
    items[169] = renderSpritePattern([
      '................',
      '............OO..',
      '...........OWWO.',
      '..........OWYWO.',
      '.........OWYOO..',
      '........OWYOO...',
      '.......OWYOO....',
      '......OWYOO.....',
      '.....OWYOO......',
      '....OWYOO.......',
      '...OWYOO........',
      '..OWYOO.........',
      '..OYDO..........',
      '..ODO...........',
      '................',
      '................'
    ], {
      O: [186, 96, 16], D: [218, 128, 22], Y: [255, 206, 48], W: [255, 248, 178]
    });

    // 170: BLAZE_POWDER
    items[170] = renderSpritePattern([
      '................',
      '................',
      '.......OO.......',
      '.....OOYYOO.....',
      '....OYWWYYRO....',
      '...OYWYYYYRRO...',
      '..OYYYYWWYYRRO..',
      '..OYRYYYYYRRRO..',
      '.OYYRYYYYRRRRO..',
      '..OORRRRRRRROO..',
      '....OOOOOOOO....',
      '................',
      '................',
      '................',
      '................',
      '................'
    ], {
      O: [148, 48, 12], R: [228, 96, 18], Y: [255, 198, 42], W: [255, 246, 162]
    });

    // 171: EYE_OF_ENDER
    items[171] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '...OODDDDDDOO...',
      '..ODDMLLLLMDDO..',
      '..ODMLWKKLMGDO..',
      '.ODMLWKKKKMGGDO.',
      '.ODMMGKKKKMGGDO.',
      '.ODMMGKKKKMGGDO.',
      '.ODMMMKKKKMMMDO.',
      '..ODMMGGGGMMDO..',
      '..ODDDMMMMDDDO..',
      '...OODDDDDDOO...',
      '.....OOOOOO.....',
      '................',
      '................'
    ], {
      O: [10, 32, 28], K: [14, 18, 24], D: [22, 108, 86], M: [56, 186, 134],
      G: [132, 236, 98], L: [168, 252, 172], W: [242, 255, 246]
    });

    // 172: GHAST_TEAR
    items[172] = renderSpritePattern([
      '................',
      '.......OO.......',
      '......OLLO......',
      '.....OLWWLO.....',
      '.....OLWWLO.....',
      '....OLWLLMLO....',
      '....OLWLLMDO....',
      '...OLWLLMMMDO...',
      '...OLLMMMMMDO...',
      '...OLMMMMMDDO...',
      '....OMMMMDDO....',
      '....OODDDDOO....',
      '......OOOO......',
      '................',
      '................',
      '................'
    ], {
      O: [108, 126, 146], D: [162, 184, 206], M: [204, 224, 242], L: [234, 246, 255], W: [255, 255, 255]
    });

    // 173: MAGMA_CREAM
    items[173] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '...OORRRRRROO...',
      '..ORRYWWYYRRDO..',
      '..ORYWWYYYRRDO..',
      '.ORRYYYYYRRRRDO.',
      '.ORRRRRRYYRRRDO.',
      '.ORRRRRRRRRDDDO.',
      '.ODRRRRRRRRDDDO.',
      '..ODRRRRRRDDDO..',
      '..ODDDDDDDDDDO..',
      '...OODDDDDDOO...',
      '.....OOOOOO.....',
      '................',
      '................'
    ], {
      O: [72, 18, 12], D: [134, 34, 16], R: [216, 76, 18], Y: [255, 192, 42], W: [255, 244, 152]
    });

    // 174: INK_SAC
    items[174] = renderSpritePattern([
      '................',
      '................',
      '......OOOO......',
      '.....ODDDDO.....',
      '....ODLLLLDO....',
      '...ODLMMMDDDO...',
      '...ODMMMMDDDO...',
      '..ODMMMMDDDDDO..',
      '..ODMMMDDDDDDO..',
      '..ODDDDDDDDDDO..',
      '...ODDDDDDDDO...',
      '....OODDDDOO....',
      '......OOOO......',
      '................',
      '................',
      '................'
    ], {
      O: [10, 12, 18], D: [24, 28, 38], M: [44, 50, 66], L: [78, 86, 108]
    });

    // 175: LAPIS_LAZULI
    items[175] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '...OOLLLLMMOO...',
      '..OLLWLLMMMMDO..',
      '..OLWLLMMMMMDO..',
      '.OLMMMMMMMMMDDO.',
      '.OMMMMMMMMMDDDO.',
      '.OMMMMMMMMDDDDO.',
      '..OMMMMMMDDDDO..',
      '...OMMMMDDDDO...',
      '....OODDDDDO....',
      '......OOOO......',
      '................',
      '................',
      '................'
    ], {
      O: [12, 26, 86], D: [22, 52, 152], M: [38, 86, 212], L: [92, 146, 250], W: [194, 224, 255]
    });

    // 176: EMERALD
    items[176] = renderSpritePattern([
      '................',
      '......OOOO......',
      '....OOLLLLOO....',
      '...OLLWWLLMMO...',
      '..OLLWWLLMMMDO..',
      '..OLWLLMMMMMDO..',
      '..OLLMMMMMMMDO..',
      '..OMMMMMMMMMDO..',
      '..OMMMMMMMMDDO..',
      '..OMMMMMMMDDDO..',
      '...OMMMMMDDDO...',
      '....OMMMDDDO....',
      '.....OODDOO.....',
      '......OOOO......',
      '................',
      '................'
    ], {
      O: [10, 68, 28], D: [18, 134, 52], M: [36, 212, 92], L: [132, 252, 166], W: [224, 255, 232]
    });

    // 177: WHEAT_SEEDS
    items[177] = renderSpritePattern([
      '................',
      '................',
      '................',
      '.....OO.........',
      '....OLMO...OO...',
      '....OMDO..OLMO..',
      '.....OO...OMDO..',
      '..OO.......OO...',
      '.OLMO...OO......',
      '.OMDO..OLMO..OO.',
      '..OO...OMDO.OLMO',
      '....OO..OO..OMDO',
      '...OLMO......OO.',
      '...OMDO.........',
      '....OO..........',
      '................'
    ], {
      O: [54, 82, 28], D: [94, 136, 46], M: [138, 184, 68], L: [186, 218, 112]
    });

    // 178: WHEAT_ITEM
    items[178] = renderSpritePattern([
      '................',
      '...........OO...',
      '..........OLLO..',
      '.........OLMMO..',
      '........OLMMLO..',
      '.......OLMMMO...',
      '......OLMMLO....',
      '.....OLMMMO.....',
      '....OOMMDO......',
      '...ORRMRO.......',
      '...OORRDO.......',
      '..ODDDDO........',
      '..ODDO..........',
      '.ODO............',
      '..O.............',
      '................'
    ], {
      O: [112, 82, 22], D: [176, 136, 44], M: [222, 184, 66], L: [250, 224, 116], R: [168, 52, 34]
    });

    // 180: CARROT
    items[180] = renderSpritePattern([
      '................',
      '..........OGG...',
      '.........OGGG...',
      '........OGGOG...',
      '.......OOOG.....',
      '......OLLOO.....',
      '.....OLLMMO.....',
      '....OLMMMMO.....',
      '...OLMMMDO......',
      '..OLMMMDO.......',
      '..OMMMDO........',
      '.OMMMDO.........',
      '.OMMDO..........',
      '.OODO...........',
      '..OO............',
      '................'
    ], {
      O: [132, 54, 12], D: [204, 86, 16], M: [242, 124, 24], L: [255, 174, 62], G: [64, 152, 46]
    });

    // 181: GOLDEN_APPLE
    items[181] = renderSpritePattern([
      '................',
      '........OO......',
      '.......OSSO.OO..',
      '........OSOGGO..',
      '....OOOOOOOGOO..',
      '...OYYYYYOOYYO..',
      '..OYYWWYYYYYYDO.',
      '..OYWWYYYYYYYDO.',
      '..OYYYYYYYYYDDO.',
      '..OYYYYYYYYYDDO.',
      '..OYYYYYYYYDDD..',
      '...OYYYYYYYDD...',
      '....OYYYYYDD....',
      '.....OOOYOO.....',
      '.......OO.......',
      '................'
    ], {
      O: [116, 74, 12], D: [198, 142, 22], Y: [248, 206, 48], W: [255, 250, 186],
      S: [116, 74, 38], G: [186, 212, 68]
    });

    // 182: GOLD_SWORD
    items[182] = renderSpritePattern(SWORD_ART, mergePal(HANDLE_PAL, TIER_PALETTES.gold));

    // 183..186: Hoes (Wood, Stone, Iron, Diamond)
    for (var hi = 0; hi < 4; hi++) {
      items[183 + hi] = renderSpritePattern(HOE_ART, mergePal(HANDLE_PAL, TIER_PALETTES[tiers[hi]]));
    }

    // 187: SHIELD
    items[187] = renderSpritePattern([
      '................',
      '...OOOOOOOOOO...',
      '..OIIIIIIIIIIO..',
      '..OILLLLLLLLIO..',
      '..OILMMMMMMLIO..',
      '..OILMMIIMMLIO..',
      '..OILMMIIMMLIO..',
      '..OILMMMMMMLIO..',
      '..OILMMMMMMLIO..',
      '..OILMMMMMMDIO..',
      '...OIMMMMMDIO...',
      '...OIMMMMMDIO...',
      '....OIMMMDIO....',
      '.....OIIDIO.....',
      '......OOOO......',
      '................'
    ], {
      O: [54, 56, 62], I: [184, 190, 198], D: [118, 84, 44], M: [166, 124, 72], L: [198, 158, 98]
    });

    // 188: OAK_BOAT
    items[188] = renderSpritePattern([
      '................',
      '................',
      '................',
      '................',
      '................',
      '....OOOOOOOO....',
      '..OOLLLLLLLLOO..',
      '.OLLDDDDDDDDLLO.',
      '.OLMDDDDDDDDMLO.',
      '.OLMMMMMMMMMMLO.',
      '..OOMMMMMMMMOO..',
      '...OODDDDDDOO...',
      '.....OOOOOO.....',
      '................',
      '................',
      '................'
    ], {
      O: [68, 44, 20], D: [112, 78, 42], M: [164, 124, 72], L: [198, 158, 98]
    });

    // =========================================================================
    // Wave 2 Item Sprites (300..347) — OpenVoxel v3 Expansion
    // =========================================================================

    function parseHexRgb(hex, fallback) {
      if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) {
        return [
          parseInt(hex.slice(1, 3), 16),
          parseInt(hex.slice(3, 5), 16),
          parseInt(hex.slice(5, 7), 16)
        ];
      }
      return fallback;
    }

    // 300: NETHER_WART_ITEM (crimson bulbous nether wart cluster)
    items[300] = renderSpritePattern([
      '................',
      '................',
      '.....OOOO.......',
      '....OHHRRO.OOO..',
      '...OHRRRRROHHRO.',
      '...ORRRRRRRRRRO.',
      '..OORRRDDRRRDDO.',
      '..OHHRRDDDRDDDO.',
      '..ORRRRRDDDDDO..',
      '...ORRRDDDDDO...',
      '...ODDDSSDDDO...',
      '....OSSSSSSO....',
      '.....OSSSSO.....',
      '......OOOO......',
      '................',
      '................'
    ], {
      O: [54, 10, 16], S: [86, 16, 24], D: [128, 18, 28], R: [176, 26, 38], H: [226, 64, 72]
    });

    // 301: WITHER_SKELETON_SKULL (charred obsidian-black skull item)
    items[301] = renderSpritePattern([
      '................',
      '....OOOOOOOO....',
      '...OLLMMMMMDO...',
      '..OLLMMMMMMMDO..',
      '..OLMMMMMMMMDO..',
      '..OMMKKMMKKMDO..',
      '..OMMKKMMKKMDO..',
      '..OMMMMMMMMMDO..',
      '..OMMMKMMKMMDO..',
      '...OMMMMMMMDO...',
      '...OMKDKDKDMO...',
      '....OMKKKKMO....',
      '....ODDDDDDO....',
      '.....OOOOOO.....',
      '................',
      '................'
    ], {
      O: [14, 14, 18], K: [18, 18, 24], D: [36, 36, 42], M: [54, 54, 62], L: [78, 80, 88]
    });

    // 302: MELON_SLICE (juicy red watermelon wedge with dark seeds & green rind)
    items[302] = renderSpritePattern([
      '................',
      '................',
      '...........OO...',
      '..........ORRO..',
      '.........ORHRO..',
      '........ORRSRO..',
      '.......ORHRRRO..',
      '......ORSRRRRO..',
      '.....ORRRRSRO...',
      '....ORHRRRRGO...',
      '...ORSRRRRWGO...',
      '..ORRRRRWWGO....',
      '..OOWWWWWGGO....',
      '...OOGGGGGO.....',
      '.....OOOOO......',
      '................'
    ], {
      O: [38, 66, 22], G: [68, 144, 42], W: [178, 214, 118],
      R: [222, 54, 54], H: [252, 118, 106], S: [42, 24, 24]
    });

    // 303: GLISTERING_MELON (golden-encrusted watermelon slice)
    items[303] = renderSpritePattern([
      '................',
      '................',
      '...........OO...',
      '..........OYRO..',
      '.........ORHRO..',
      '........ORRYRO..',
      '.......ORHRRRO..',
      '......ORYRRRRO..',
      '.....ORRRRYRO...',
      '....ORHRRRRGO...',
      '...ORYRRRRWGO...',
      '..ORRRRRWWGO....',
      '..OOWWWWWYYO....',
      '...OOYYYYYO.....',
      '.....OOOOO......',
      '................'
    ], {
      O: [112, 74, 14], G: [212, 162, 34], Y: [255, 226, 78], W: [255, 248, 174],
      R: [228, 56, 56], H: [255, 132, 114]
    });

    // 304: SUGAR (sparkling white crystalline sugar mound)
    items[304] = renderSpritePattern([
      '................',
      '................',
      '................',
      '.......OO.......',
      '......OWWO......',
      '.....OWWWWO.....',
      '....OWWLLWWO....',
      '...OWWLLLLWWO...',
      '..OWWWLLLLLWWO..',
      '..OWLLLLLLLLDO..',
      '.OOWLLLLLLLLDDO.',
      '.OWLLDDDDDDDDDO.',
      '..OODDDDDDDDOO..',
      '....OOOOOOOO....',
      '................',
      '................'
    ], {
      O: [132, 138, 148], D: [194, 200, 210], L: [232, 236, 244], W: [255, 255, 255]
    });

    // 305: GOLDEN_CARROT (shining 24k gold carrot with green-gold leafy plume)
    items[305] = renderSpritePattern([
      '................',
      '..........OGG...',
      '.........OGYG...',
      '........OGGOG...',
      '.......OOOG.....',
      '......OYYOO.....',
      '.....OYWMMO.....',
      '....OYWMMMO.....',
      '...OYMMMDO......',
      '..OYMMMDO.......',
      '..OMMMDO........',
      '.OMMMDO.........',
      '.OMMDO..........',
      '.OODO...........',
      '..OO............',
      '................'
    ], {
      O: [118, 74, 12], D: [194, 138, 22], M: [244, 198, 46], Y: [255, 232, 102],
      W: [255, 252, 198], G: [92, 168, 52]
    });

    // 306: SPIDER_EYE (glossy crimson-violet spider eye with toxic green spot)
    items[306] = renderSpritePattern([
      '................',
      '................',
      '......OOOO......',
      '....OORRRROO....',
      '...ORHHRRRRDO...',
      '..ORHHHRRRDDDO..',
      '..ORRRRRRRDKDO..',
      '..ORRRKKRRDDDO..',
      '..OGRRKKRRDDO...',
      '...OGGGRRGDDO...',
      '....OOGGGDDO....',
      '.....OODDDO.....',
      '......OOOO......',
      '................',
      '................',
      '................'
    ], {
      O: [38, 12, 22], K: [18, 8, 16], D: [96, 18, 36], R: [164, 26, 48],
      H: [236, 78, 92], G: [82, 164, 54]
    });

    // 307: FERMENTED_SPIDER_EYE (dark fermented purple-brown spider eye)
    items[307] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '...OOPPPPPPOO...',
      '..OPHLPPPPPDBO..',
      '..OPHPPPPPPBBO..',
      '..OPPPKKPPPBBO..',
      '.OBPPPKKPPBBBO..',
      '.OBBPPPPPPBBBO..',
      '..OBBPPPPBBBO...',
      '...OBBBBBBBO....',
      '....OOBBBOO.....',
      '......OOOO......',
      '................',
      '................',
      '................'
    ], {
      O: [34, 14, 24], K: [18, 8, 14], B: [98, 62, 42], D: [122, 34, 62],
      P: [148, 34, 78], L: [194, 64, 118], H: [238, 128, 168]
    });

    // 308: GLASS_BOTTLE (empty rounded glass flask with cork & specular glint)
    var bottleArt = [
      '................',
      '......OOOO......',
      '......OCCO......',
      '.....OGGGGO.....',
      '......OGGO......',
      '......OGGO......',
      '.....OGWGGO.....',
      '....OGWFFGGO....',
      '...OGWFFFFGGO...',
      '...OGWFFFFDGO...',
      '...OGFFFFFFDO...',
      '...OGFFFFFDDO...',
      '....OGFFFDDO....',
      '.....OOGGOO.....',
      '.......OO.......',
      '................'
    ];
    items[308] = renderSpritePattern(bottleArt, {
      O: [82, 106, 124], C: [168, 124, 74], G: [194, 226, 242, 255],
      W: [248, 254, 255, 255], F: [198, 230, 246, 108], D: [138, 176, 198, 136]
    });

    function renderPotionBottle(itemId, fallbackHex) {
      var info = (MC.Registry && typeof MC.Registry.getItemInfo === 'function')
        ? MC.Registry.getItemInfo(itemId)
        : null;
      var col = parseHexRgb((info && info.potionColor) || fallbackHex, [56, 93, 198]);
      var hi = [
        Math.min(255, col[0] + 72),
        Math.min(255, col[1] + 72),
        Math.min(255, col[2] + 72)
      ];
      var dk = [col[0] * 0.62, col[1] * 0.62, col[2] * 0.62];
      return renderSpritePattern([
        '................',
        '......OOOO......',
        '......OCCO......',
        '.....OGGGGO.....',
        '......OGGO......',
        '......OGGO......',
        '.....OGWGGO.....',
        '....OGHFFGGO....',
        '...OGHWFFFGGO...',
        '...OGHFFFFDGO...',
        '...OGFFFFFFDO...',
        '...OGFFFFFDDO...',
        '....OGFFFDDO....',
        '.....OOGGOO.....',
        '.......OO.......',
        '................'
      ], {
        O: [72, 86, 102], C: [168, 124, 74], G: [204, 228, 242],
        W: [250, 252, 255], H: hi, F: col, D: dk
      });
    }

    // 309..318: WATER_BOTTLE & 9 Potions (colored by potionColor)
    var potionDefaults = [
      [309, '#3878e8'], // WATER_BOTTLE
      [310, '#385dc6'], // POTION_AWKWARD
      [311, '#7cafc6'], // POTION_SWIFTNESS
      [312, '#f82423'], // POTION_HEALING
      [313, '#932423'], // POTION_STRENGTH
      [314, '#e49a3a'], // POTION_FIRE_RES
      [315, '#1f1fa1'], // POTION_NIGHT_VISION
      [316, '#7f8392'], // POTION_INVISIBILITY
      [317, '#430a09'], // POTION_HARMING
      [318, '#cd5cab']  // POTION_REGEN
    ];
    for (var pi = 0; pi < potionDefaults.length; pi++) {
      items[potionDefaults[pi][0]] = renderPotionBottle(potionDefaults[pi][0], potionDefaults[pi][1]);
    }

    // 319: MILK_BUCKET (iron bucket brimming with creamy white milk)
    items[319] = renderSpritePattern(bucketArt, mergePal(bucketBase, { F: [248, 248, 252] }));

    // 320: NETHER_STAR (radiant 4-point celestial star with multi-tone lavender-cyan-gold core)
    items[320] = renderSpritePattern([
      '................',
      '.......DD.......',
      '......PWWP......',
      '......PWWP......',
      '.....PWCWWP.....',
      '....PPWWWWPP....',
      '.DPPPPWCWWPPPPD.',
      'DWWWWWWYYWWWWWWD',
      'DWWWWWYGGYWWWWWD',
      '.DPPPPWCCWPPPPD.',
      '....PPWWWWPP....',
      '.....PWWCWP.....',
      '......PWWP......',
      '......PWWP......',
      '.......DD.......',
      '................'
    ], {
      D: [148, 124, 228, 220], P: [198, 178, 255, 235], C: [212, 246, 255],
      W: [255, 252, 242], Y: [255, 238, 152], G: [255, 214, 88]
    });

    // 321: MINECART (forged iron cart tub with dark interior & bright iron rim)
    items[321] = renderSpritePattern([
      '................',
      '................',
      '................',
      '................',
      '..OOOOOOOOOOOO..',
      '.OLLLLLLLLLLLLO.',
      '.OLDDDDDDDDDDLO.',
      '.OLMDDDDDDDDMLO.',
      '.OLMMMMMMMMMMLO.',
      '..OMMMMMMMMMMO..',
      '..OMMMDDDDMMMO..',
      '...ODDDDDDDDO...',
      '....OOOOOOOO....',
      '................',
      '................',
      '................'
    ], {
      O: [44, 46, 52], D: [76, 80, 88], M: [134, 140, 148], L: [196, 202, 212]
    });

    // 322: ELYTRA (folded pair of pearlescent slate-gray glider wings)
    items[322] = renderSpritePattern([
      '................',
      '....OOO..OOO....',
      '...OLLOOOOLLO...',
      '..OLLMMOOMMLLO..',
      '..OLMMMOOMMMLO..',
      '.OOLMMDOODMMMLO.',
      '.OLMMMD..DMMMLO.',
      '.OLMMMD..DMMMLO.',
      '.OLMMMD..DMMMLO.',
      '.ODMMMD..DMMMDO.',
      '..ODMMD..DMMDO..',
      '..ODMMD..DMMDO..',
      '...ODMD..DMDO...',
      '...ODDO..ODDO...',
      '....OO....OO....',
      '................'
    ], {
      O: [48, 48, 62], D: [96, 98, 118], M: [144, 146, 168], L: [198, 200, 222]
    });

    // 323: FIREWORK_ROCKET (red-striped rocket tube with pointed nose cone & lit fuse)
    items[323] = renderSpritePattern([
      '................',
      '..........OO....',
      '.........ORRO...',
      '........ORRRO...',
      '.......OORRRRO..',
      '......OWWWRRRO..',
      '.....OWWWRRRO...',
      '....ORRWWWRRO...',
      '...ORRRWWWO.....',
      '..OWWWRRRO......',
      '..OWWRRRO.......',
      '...OORRO........',
      '...OSOO.........',
      '..OS............',
      '.OY.............',
      '................'
    ], {
      O: [64, 24, 24], R: [216, 42, 42], W: [244, 240, 232], S: [128, 92, 54], Y: [255, 224, 72]
    });

    // 324: PAPER (crisp curled cream-white parchment sheet)
    items[324] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOOO....',
      '....OWWWWWWWOO..',
      '...OWWWWWWLLWWO.',
      '...OWWWLLLLLLWO.',
      '..OWWWLLLLLLLWO.',
      '..OWWLLLLLLLLDO.',
      '..OWLLLLLLLLDDO.',
      '..OLLLLLLLLDDO..',
      '..ODLLLLLLDDO...',
      '...OODDDDDDO....',
      '.....OOOOOO.....',
      '................',
      '................',
      '................'
    ], {
      O: [122, 118, 112], D: [186, 182, 174], L: [228, 226, 220], W: [252, 250, 246]
    });

    // 325: BOOK (stitched brown leather-bound book with cream pages)
    items[325] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '....OLLMMMOO....',
      '...OLLMMMMMOO...',
      '..OLLMMMMMMMOO..',
      '..OLMMMMMMMMDO..',
      '..OMMMMMMMMDWO..',
      '..OMMMMMMMDWWWO.',
      '..ODMMMMMDWLLWO.',
      '...ODMMMDWLLDO..',
      '....ODMDWLLDO...',
      '.....OODWDO.....',
      '.......OOO......',
      '................',
      '................'
    ], {
      O: [54, 30, 16], D: [96, 54, 28], M: [142, 82, 42], L: [176, 110, 62], W: [242, 232, 204]
    });

    // 326: ENCHANTED_BOOK (glowing violet book bound with crimson ribbon & gold clasp)
    items[326] = renderSpritePattern([
      '................',
      '................',
      '.....OOOOOO.....',
      '....OVVPPPPO....',
      '...OVVPRRPPPO...',
      '..OVVPPYRPPPPO..',
      '..OVPPPRRPPPDO..',
      '..OPPPPRRPPDWO..',
      '..OPPPPRRPDWWWO.',
      '..ODPPPRRDWLLWO.',
      '...ODPPRDWLLDO..',
      '....ODPDWLLDO...',
      '.....OODWDO.....',
      '.......OOO......',
      '................',
      '................'
    ], {
      O: [48, 22, 68], D: [88, 42, 128], P: [138, 72, 198], V: [188, 128, 244],
      R: [216, 38, 46], Y: [250, 208, 62], W: [244, 236, 214], L: [204, 192, 168]
    });

    // 327: FISHING_ROD (curved wooden fishing pole with hanging line & hook)
    items[327] = renderSpritePattern([
      '................',
      '...........OO...',
      '..........OHhO..',
      '.........OHhO.S.',
      '........OHhO..S.',
      '.......OHhO...S.',
      '......OHhO....S.',
      '.....OHhO.....S.',
      '....OHhO......S.',
      '...OHhO.......S.',
      '..OHhO.......SR.',
      '..OK.........IR.',
      '............I.I.',
      '.............II.',
      '................',
      '................'
    ], {
      O: [64, 42, 20], H: [158, 114, 62], h: [112, 76, 38], K: [72, 46, 22],
      S: [228, 232, 238], I: [152, 160, 172], R: [218, 44, 44]
    });

    // 328: RAW_COD & 329: COOKED_COD
    var codArt = [
      '................',
      '................',
      '..........OOO...',
      '.........OLLMOO.',
      '........OLLMMMOO',
      '.......OLLMMKMMO',
      '......OLLMMMMMMO',
      '....OOLLMMMMMDO.',
      '...OFLMMMDMMDO..',
      '..OOFMMMMMMDO...',
      '..OFFOMMMDO.....',
      '..OO..OMDO......',
      '.......OO.......',
      '................',
      '................',
      '................'
    ];
    items[328] = renderSpritePattern(codArt, {
      O: [68, 64, 58], D: [122, 114, 98], M: [176, 164, 138], L: [218, 208, 182], F: [148, 138, 116], K: [24, 24, 28]
    });
    items[329] = renderSpritePattern(codArt, {
      O: [78, 44, 20], D: [142, 86, 42], M: [198, 134, 68], L: [236, 184, 112], F: [164, 104, 52], K: [38, 24, 16]
    });

    // 330: RAW_SALMON & 331: COOKED_SALMON
    var salmonArt = [
      '................',
      '...........OO...',
      '..........OGGO..',
      '.........OGGGKO.',
      '........OGRGGGO.',
      '.......OGRRRMGO.',
      '......OGRRRRRDO.',
      '.....OGRRRMRDDO.',
      '....OGRRRRDDDO..',
      '...OGRRRRDDDO...',
      '..OORRRDDDO.....',
      '.ORROORDDO......',
      '.ORRO..OO.......',
      '..OO............',
      '................',
      '................'
    ];
    items[330] = renderSpritePattern(salmonArt, {
      O: [46, 36, 36], G: [64, 118, 108], R: [192, 74, 68], M: [228, 118, 108], D: [142, 48, 46], K: [22, 22, 26]
    });
    items[331] = renderSpritePattern(salmonArt, {
      O: [78, 34, 18], G: [162, 78, 42], R: [218, 108, 58], M: [248, 152, 92], D: [168, 68, 36], K: [42, 20, 14]
    });

    // 332: SADDLE (stitched russet-brown leather saddle with iron stirrups)
    items[332] = renderSpritePattern([
      '................',
      '................',
      '................',
      '....OOOOOOOO....',
      '...OLLMMMMLLO...',
      '..OLLDDDDDDLLO..',
      '..OLMMMMMMMMMO..',
      '.OOMMMMMMMMMMOO.',
      '.OMMMDDDDDDMMMO.',
      '..OODMO..OMDOO..',
      '....OMO..OMO....',
      '....OIO..OIO....',
      '....OIO..OIO....',
      '....OOO..OOO....',
      '................',
      '................'
    ], {
      O: [54, 28, 14], D: [102, 52, 24], M: [158, 82, 38], L: [198, 114, 62], I: [168, 174, 184]
    });

    // 333: NAME_TAG (parchment luggage tag with iron ring & string loop)
    items[333] = renderSpritePattern([
      '................',
      '...........OOO..',
      '..........OS.SO.',
      '.........OS..SO.',
      '........OISSSO..',
      '.......OIIOO....',
      '......OPPPPO....',
      '.....OPPKPPPO...',
      '....OPPPKPPPPO..',
      '...OPPKPPKPPDO..',
      '..OPPPKPPPPDO...',
      '..OPPPPPPDDDO...',
      '...OPPPPDDDO....',
      '....OODDDDO.....',
      '......OOOO......',
      '................'
    ], {
      O: [82, 68, 52], P: [232, 220, 192], D: [188, 172, 142], K: [86, 72, 56],
      I: [168, 174, 184], S: [204, 198, 188]
    });

    // 334..341: 8 Dyes (RED, YELLOW, BLUE, GREEN, BLACK, WHITE, PURPLE, CYAN)
    var dyeArt = [
      '................',
      '................',
      '................',
      '......OOOO......',
      '....OOLLLLOO....',
      '...OLLMMMMMDO...',
      '..OLLMMMMMMMDO..',
      '..OLMMMMMMMMDO..',
      '..OMMMMMMMMMDO..',
      '..OMMMMMMMMDD...',
      '...OMMMMMMDDO...',
      '....ODDDDDDO....',
      '.....OOOOOO.....',
      '................',
      '................',
      '................'
    ];
    var dyeSpecs = [
      [334, [212, 38, 38]],   // DYE_RED
      [335, [246, 212, 42]],  // DYE_YELLOW
      [336, [48, 82, 206]],   // DYE_BLUE
      [337, [76, 138, 44]],   // DYE_GREEN
      [338, [44, 44, 52]],    // DYE_BLACK
      [339, [238, 238, 242]], // DYE_WHITE (Bone Meal)
      [340, [148, 54, 208]],  // DYE_PURPLE
      [341, [34, 172, 182]]   // DYE_CYAN
    ];
    for (var di = 0; di < dyeSpecs.length; di++) {
      var dCol = dyeSpecs[di][1];
      items[dyeSpecs[di][0]] = renderSpritePattern(dyeArt, {
        O: [dCol[0] * 0.36, dCol[1] * 0.36, dCol[2] * 0.36],
        D: [dCol[0] * 0.68, dCol[1] * 0.68, dCol[2] * 0.68],
        M: dCol,
        L: [Math.min(255, dCol[0] + 56), Math.min(255, dCol[1] + 56), Math.min(255, dCol[2] + 56)]
      });
    }

    // 342..347: 6 Collectible Music Discs (black beveled oval vinyl + distinct colored center label)
    var discArt = [
      '................',
      '................',
      '................',
      '.....OOOOOO.....',
      '...OOGKKKKGOO...',
      '..OGKKBBBBKKGO..',
      '.OGKBBLLLLBBKGO.',
      '.OKBBLCHHCLBBKO.',
      '.OKBBLHKKHLBBKO.',
      '.OGKBBLLLLBBKGO.',
      '..OGKKBBBBKKGO..',
      '...OOGKKKKGOO...',
      '.....OOOOOO.....',
      '................',
      '................',
      '................'
    ];
    var discSpecs = [
      // [id, primaryLabel, highlightLabel, rimColor]
      [342, [75, 224, 85],  [164, 255, 168], [52, 54, 62]],   // DISC_CAT (bright green)
      [343, [240, 130, 56], [255, 198, 128], [52, 54, 62]],   // DISC_BLOCKS (orange)
      [344, [217, 50, 50],  [255, 128, 128], [52, 54, 62]],   // DISC_CHIRP (crimson red)
      [345, [156, 82, 224], [218, 168, 255], [52, 54, 62]],   // DISC_MALL (violet)
      [346, [245, 184, 46], [212, 48, 42],   [198, 146, 36]], // DISC_PIGSTEP (golden-red Nether ring!)
      [347, [232, 120, 200],[255, 240, 248], [52, 54, 62]]    // DISC_MELLOHI (pink-white)
    ];
    for (var mci = 0; mci < discSpecs.length; mci++) {
      var ds = discSpecs[mci];
      items[ds[0]] = renderSpritePattern(discArt, {
        O: [12, 12, 16],
        K: [24, 24, 30],
        B: [38, 40, 48],
        G: ds[3],
        L: ds[1],
        H: ds[2],
        C: [255, 255, 255]
      });
    }

    // --- v4 Item Icons (348..351) ---
    // 348: GLOW_BERRIES (cluster of warm glowing golden berries on green cave stem)
    items[348] = renderSpritePattern([
      '................',
      '.......gg.......',
      '......gGGg......',
      '.....gg..gg.....',
      '....gOYYO..g....',
      '...gOYWWYO..g...',
      '....OYWWYO.gO...',
      '....gOYYO.OYWO..',
      '.....gOO..OYWO..',
      '.....gOYYO.OO...',
      '....gOYWWYO.....',
      '....gOYYYYO.....',
      '.....gOOOO......',
      '................',
      '................',
      '................'
    ], {
      g: [58, 112, 36], G: [98, 168, 56], O: [182, 108, 16],
      Y: [250, 186, 46], W: [255, 246, 174]
    });

    // 349: AMETHYST_SHARD (radiant faceted purple crystal shard)
    items[349] = renderSpritePattern([
      '................',
      '.........OO.....',
      '........OWLO....',
      '.......OWLLPO...',
      '......OWLLPPDO..',
      '.....OWLLPPDO...',
      '....OWLLPPDO....',
      '...OWLLPPDO.....',
      '..OWLLPPDO......',
      '..OLLPPDO.......',
      '..OLPPDO........',
      '..OPPDD.........',
      '...ODDO.........',
      '....OO..........',
      '................',
      '................'
    ], {
      O: [64, 28, 104], D: [108, 56, 166], P: [158, 92, 224],
      L: [212, 162, 255], W: [250, 236, 255]
    });

    // 350: ECHO_SHARD (deep-dark obsidian-teal sculk crystal shard with cyan core)
    items[350] = renderSpritePattern([
      '................',
      '........OO......',
      '.......OSSO.....',
      '......OSCCSO....',
      '.....OSCWCSDO...',
      '....OSCWCSDO....',
      '...OSCCCSDO.....',
      '...OSCCSDDO.....',
      '..OSCCSDO.......',
      '..OSSSDDO.......',
      '..OSDDDO........',
      '...ODDO.........',
      '....OO..........',
      '................',
      '................',
      '................'
    ], {
      O: [8, 22, 30], D: [14, 52, 66], S: [22, 114, 128],
      C: [56, 218, 222], W: [176, 254, 255]
    });

    // 351: NETHER_QUARTZ (crisp white crystalline quartz chunk)
    items[351] = renderSpritePattern([
      '................',
      '................',
      '......OOOO......',
      '....OOWWWWO.....',
      '...OWWWWWWLO....',
      '..OWWWWWLLLO....',
      '..OWWWLLLLDO....',
      '..OWWLLLLDDO....',
      '..OLLDDDDDO.....',
      '...OODDDDO......',
      '.....OOOO.......',
      '................',
      '................',
      '................',
      '................',
      '................'
    ], {
      O: [118, 110, 104], D: [178, 170, 162], L: [218, 212, 204], W: [248, 246, 242]
    });

    cachedItemPixels = items;
    return items;
  }

  // Fallback face table [top, bot, +x, -x, +z, -z] if MC.Registry is not loaded yet
  var FALLBACK_FACES = {
    1: [0, 2, 1, 1, 1, 1],
    2: [2, 2, 2, 2, 2, 2],
    3: [3, 3, 3, 3, 3, 3],
    4: [4, 4, 4, 4, 4, 4],
    5: [5, 5, 5, 5, 5, 5],
    6: [6, 6, 7, 7, 7, 7],
    7: [8, 8, 8, 8, 8, 8],
    8: [9, 9, 9, 9, 9, 9],
    9: [10, 10, 10, 10, 10, 10],
    10: [11, 11, 11, 11, 11, 11],
    11: [12, 12, 12, 12, 12, 12],
    12: [13, 13, 13, 13, 13, 13],
    13: [14, 14, 14, 14, 14, 14],
    14: [16, 16, 15, 15, 15, 15],
    15: [17, 17, 17, 17, 17, 17],
    16: [18, 18, 18, 18, 18, 18],
    17: [20, 20, 19, 19, 19, 19],
    18: [21, 21, 21, 21, 21, 21],
    19: [22, 22, 22, 22, 22, 22],
    20: [24, 24, 23, 23, 23, 23],
    21: [25, 25, 25, 25, 25, 25],
    22: [26, 26, 26, 26, 26, 26],
    23: [27, 27, 27, 27, 27, 27],
    24: [28, 28, 28, 28, 28, 28],
    25: [29, 29, 29, 29, 29, 29],
    26: [30, 30, 30, 30, 30, 30],
    27: [31, 31, 31, 31, 31, 31],
    28: [32, 17, 33, 33, 33, 33],
    29: [37, 37, 36, 36, 34, 36],
    30: [37, 37, 36, 36, 35, 36],
    31: [40, 40, 39, 39, 38, 39],
    32: [41, 41, 41, 41, 41, 41],
    33: [42, 42, 42, 42, 42, 42],
    34: [43, 43, 43, 43, 43, 43],
    35: [44, 46, 45, 45, 45, 45],
    36: [47, 47, 48, 48, 48, 48],
    37: [49, 49, 49, 49, 49, 49],
    38: [50, 50, 50, 50, 50, 50],
    39: [51, 51, 51, 51, 51, 51],
    40: [52, 52, 52, 52, 52, 52],
    41: [53, 53, 53, 53, 53, 53],
    42: [54, 54, 54, 54, 54, 54],
    43: [64, 64, 64, 64, 64, 64],
    44: [65, 65, 65, 65, 65, 65],
    45: [66, 66, 66, 66, 66, 66],
    46: [67, 67, 67, 67, 67, 67],
    47: [68, 68, 68, 68, 68, 68],
    48: [68, 68, 68, 68, 68, 68],
    49: [73, 73, 73, 73, 73, 73],
    50: [17, 17, 17, 17, 17, 17],
    51: [4, 4, 4, 4, 4, 4],
    52: [69, 17, 70, 70, 70, 70],
    53: [71, 71, 71, 71, 71, 71],
    54: [72, 72, 72, 72, 72, 72],
    55: [17, 17, 17, 17, 17, 17],
    56: [4, 4, 4, 4, 4, 4],
    57: [17, 17, 74, 74, 74, 74],
    58: [75, 75, 75, 75, 75, 75],
    59: [76, 76, 76, 76, 76, 76],
    60: [77, 77, 77, 77, 77, 77],
    61: [78, 77, 79, 79, 79, 79],
    62: [81, 81, 81, 81, 81, 81],
    63: [82, 84, 83, 83, 83, 83],
    64: [85, 2, 2, 2, 2, 2],
    65: [90, 90, 90, 90, 90, 90],
    66: [91, 91, 91, 91, 91, 91],
    67: [93, 93, 93, 93, 93, 93],
    68: [95, 95, 95, 95, 95, 95],
    69: [3, 3, 3, 3, 3, 3],
    70: [3, 3, 3, 3, 3, 3],
    71: [96, 96, 96, 96, 96, 96],
    72: [97, 97, 97, 97, 97, 97],
    73: [98, 98, 98, 98, 98, 98],
    // Wave 2 Core Blocks (74..99)
    74: [103, 104, 104, 104, 104, 104],
    75: [106, 105, 106, 106, 106, 106],
    76: [107, 107, 107, 107, 107, 107],
    77: [111, 111, 111, 111, 111, 111],
    78: [112, 112, 112, 112, 112, 112],
    79: [113, 113, 113, 113, 113, 113],
    80: [117, 117, 117, 117, 117, 117],
    81: [119, 119, 119, 119, 118, 119],
    82: [120, 120, 120, 120, 120, 120],
    83: [123, 123, 123, 123, 123, 123],
    84: [124, 127, 126, 126, 126, 126],
    85: [125, 127, 126, 126, 126, 126],
    86: [124, 124, 126, 126, 126, 126],
    87: [129, 129, 129, 129, 129, 129],
    88: [133, 133, 132, 132, 131, 132],
    89: [134, 135, 135, 135, 135, 135],
    90: [136, 136, 136, 136, 136, 136],
    91: [138, 138, 137, 137, 137, 137],
    92: [140, 139, 139, 139, 139, 139],
    93: [142, 142, 142, 142, 142, 142],
    94: [143, 143, 143, 143, 143, 143],
    95: [42, 42, 42, 42, 42, 42],
    96: [54, 54, 54, 54, 54, 54],
    97: [144, 144, 144, 144, 144, 144],
    98: [145, 145, 145, 145, 145, 145],
    99: [147, 147, 147, 147, 147, 147],
    // Wave 2 Biome, Decorative, Storage & Colored Blocks (190..237)
    190: [149, 149, 148, 148, 148, 148],
    191: [150, 150, 150, 150, 150, 150],
    192: [151, 151, 151, 151, 151, 151],
    193: [153, 153, 152, 152, 152, 152],
    194: [155, 155, 154, 154, 154, 154],
    195: [156, 156, 156, 156, 156, 156],
    196: [157, 157, 157, 157, 157, 157],
    197: [158, 158, 158, 158, 158, 158],
    198: [166, 166, 166, 166, 166, 166],
    199: [168, 168, 167, 167, 167, 167],
    200: [169, 169, 169, 169, 169, 169],
    201: [170, 170, 170, 170, 170, 170],
    202: [171, 65, 172, 172, 172, 172],
    203: [174, 174, 173, 173, 173, 173],
    204: [175, 175, 175, 175, 175, 175],
    205: [176, 176, 176, 176, 176, 176],
    206: [177, 177, 177, 177, 177, 177],
    207: [178, 65, 179, 179, 179, 179],
    208: [181, 181, 180, 180, 180, 180],
    209: [182, 182, 182, 182, 182, 182],
    210: [183, 183, 183, 183, 183, 183],
    211: [185, 185, 184, 184, 184, 184],
    212: [186, 186, 186, 186, 186, 186],
    213: [187, 187, 187, 187, 187, 187],
    214: [188, 188, 188, 188, 188, 188],
    215: [189, 189, 189, 189, 189, 189],
    216: [190, 190, 190, 190, 190, 190],
    217: [191, 191, 191, 191, 191, 191],
    218: [192, 192, 192, 192, 192, 192],
    219: [193, 193, 193, 193, 193, 193],
    220: [194, 194, 194, 194, 194, 194],
    221: [195, 195, 195, 195, 195, 195],
    222: [196, 196, 196, 196, 196, 196],
    223: [197, 197, 197, 197, 197, 197],
    224: [198, 198, 198, 198, 198, 198],
    225: [199, 199, 199, 199, 199, 199],
    226: [200, 200, 200, 200, 200, 200],
    227: [201, 201, 201, 201, 201, 201],
    228: [202, 202, 202, 202, 202, 202],
    229: [203, 203, 203, 203, 203, 203],
    230: [107, 107, 107, 107, 107, 107],
    231: [186, 186, 186, 186, 186, 186],
    232: [187, 187, 187, 187, 187, 187],
    233: [188, 188, 188, 188, 188, 188],
    234: [189, 189, 189, 189, 189, 189],
    235: [190, 190, 190, 190, 190, 190],
    236: [191, 191, 191, 191, 191, 191],
    237: [192, 192, 192, 192, 192, 192],
    // v4 Blocks
    238: [204, 204, 204, 204, 204, 204],
    239: [205, 205, 205, 205, 205, 205],
    240: [206, 206, 207, 207, 207, 207],
    241: [208, 2, 209, 209, 209, 209],
    242: [210, 210, 211, 211, 211, 211],
    243: [212, 212, 212, 212, 212, 212],
    244: [213, 213, 213, 213, 213, 213],
    245: [214, 214, 214, 214, 214, 214],
    246: [215, 215, 215, 215, 215, 215],
    247: [216, 216, 216, 216, 216, 216],
    248: [217, 217, 217, 217, 217, 217],
    249: [218, 218, 218, 218, 218, 218],
    250: [219, 219, 219, 219, 219, 219],
    251: [220, 220, 220, 220, 220, 220],
    252: [221, 221, 221, 221, 221, 221],
    253: [222, 222, 222, 222, 222, 222],
    254: [223, 223, 223, 223, 223, 223],
    107: [224, 222, 225, 225, 225, 225],
    108: [226, 222, 227, 227, 227, 227],
    109: [228, 228, 229, 229, 229, 229],
    189: [230, 222, 231, 231, 231, 231],
    126: [232, 233, 233, 233, 233, 233],
    127: [237, 237, 236, 236, 234, 235],
    128: [37, 37, 36, 36, 238, 36],
    129: [37, 37, 36, 36, 239, 36],
    164: [240, 3, 241, 241, 241, 241]
  };

  var SPRITE_BLOCKS = {
    32: true, 37: true, 38: true, 39: true, 40: true, 41: true,
    46: true, 47: true, 48: true, 49: true, 52: true, 54: true,
    62: true, 65: true, 66: true, 67: true, 68: true, 69: true, 70: true, 73: true,
    74: true, 75: true, 77: true, 80: true, 81: true, 82: true, 83: true,
    87: true, 91: true, 92: true, 93: true, 94: true, 95: true, 97: true,
    98: true, 99: true, 230: true,
    239: true, 246: true, 247: true, 248: true, 252: true, 254: true
  };

  function isBlockId(id) {
    if (MC.Registry && typeof MC.Registry.isBlock === 'function') {
      return MC.Registry.isBlock(id);
    }
    return (id > 0 && id < 100) || (id >= 190 && id <= 254);
  }

  function getBlockFaceLayers(blockId) {
    if (MC.Registry && typeof MC.Registry.getFaceTex === 'function') {
      var f0 = MC.Registry.getFaceTex(blockId, 0);
      if (f0 !== undefined && f0 !== null) {
        return [
          f0,
          MC.Registry.getFaceTex(blockId, 1),
          MC.Registry.getFaceTex(blockId, 2),
          MC.Registry.getFaceTex(blockId, 3),
          MC.Registry.getFaceTex(blockId, 4),
          MC.Registry.getFaceTex(blockId, 5)
        ];
      }
    }
    return FALLBACK_FACES[blockId] || [3, 3, 3, 3, 3, 3];
  }

  function isSpriteBlock(blockId) {
    if (SPRITE_BLOCKS[blockId]) return true;
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      var info = MC.Registry.getBlockInfo(blockId);
      if (info) {
        var cm = info.customModel;
        if (info.cross || info.climbable || info.isDoor || info.isFence || info.isBed ||
            info.isPortal || info.isEndPortal || info.isFire ||
            cm === 'rail' || cm === 'powered_rail' || cm === 'repeater' ||
            cm === 'nether_wart' || cm === 'pane' || cm === 'lantern' ||
            cm === 'campfire' || cm === 'sign' || cm === 'lily_pad' ||
            cm === 'bamboo' || cm === 'fire' || cm === 'anvil' ||
            cm === 'brewing_stand' || cm === 'wither_skull' || cm === 'trapdoor' ||
            cm === 'fence') {
          return true;
        }
      }
    }
    return false;
  }

  function isCarpetBlock(blockId) {
    if (blockId === 96 || (blockId >= 231 && blockId <= 237)) return true;
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      var info = MC.Registry.getBlockInfo(blockId);
      if (info && info.customModel === 'carpet') return true;
    }
    return false;
  }

  function isSlabBlock(blockId) {
    if (MC.Registry && typeof MC.Registry.isSlab === 'function') {
      return MC.Registry.isSlab(blockId);
    }
    return blockId === 50 || blockId === 51;
  }

  function isStairsBlock(blockId) {
    if (MC.Registry && typeof MC.Registry.isStairs === 'function') {
      return MC.Registry.isStairs(blockId);
    }
    return blockId === 55 || blockId === 56;
  }

  function getSpecialBlockIconPixels(blockId) {
    // Tall classic oak door item icon
    if (blockId === 47 || blockId === 48) {
      return renderSpritePattern([
        '....OOOOOOOO....',
        '....OLLLLLLO....',
        '....OL.OO.LO....',
        '....OL.OO.LO....',
        '....OLLLLLLO....',
        '....OL.OO.LO....',
        '....OL.OO.LO....',
        '....OLLLLLLO....',
        '....OMMMMIMO....',
        '....OMMDMMMO....',
        '....OMMDMMMO....',
        '....OMMDMMMO....',
        '....OMMDMMMO....',
        '....OMMMMMMO....',
        '....ODDDDDDO....',
        '....OOOOOOOO....'
      ], {
        O: [78, 52, 26], D: [122, 88, 48], M: [164, 124, 72], L: [192, 152, 96], I: [168, 174, 182]
      });
    }
    // Classic 2-post oak fence icon
    if (blockId === 49) {
      return renderSpritePattern([
        '................',
        '................',
        '..OOO......OOO..',
        '..OLO......OLO..',
        '.OOMOOOOOOOOOMO.',
        '.OLMMMMMMMMMMMO.',
        '.OOMOOOOOOOOOMO.',
        '..OMO......OMO..',
        '..OMO......OMO..',
        '.OOMOOOOOOOOOMO.',
        '.OLMMMMMMMMMMMO.',
        '.OOMOOOOOOOOOMO.',
        '..ODO......ODO..',
        '..ODO......ODO..',
        '..OOO......OOO..',
        '................'
      ], {
        O: [76, 50, 24], D: [122, 88, 48], M: [166, 128, 76], L: [196, 156, 98]
      });
    }
    // Iconic red bed item icon with white pillow, crimson blanket & oak legs
    if (blockId === 52) {
      return renderSpritePattern([
        '................',
        '................',
        '................',
        '................',
        '................',
        '..OOOO..........',
        '.OWWWWOOOOOOO...',
        '.OWWWWRRRRRRRO..',
        '.OORRRRRRRRRRRO.',
        '.OORRRRRRRRRRDO.',
        '.OOMMMMMMMMMMMO.',
        '.OODDDDDDDDDDDO.',
        '.OOD........ODO.',
        '.OOO........OOO.',
        '................',
        '................'
      ], {
        O: [68, 44, 22], D: [118, 82, 42], M: [166, 126, 72],
        W: [242, 244, 248], R: [194, 34, 36]
      });
    }
    // Enchanting Table icon: obsidian pedestal + crimson cloth + diamond corners + floating book
    if (blockId === 63) {
      return renderSpritePattern([
        '................',
        '.....OOOOOO.....',
        '....OBWWWWBO....',
        '....OBBGGGBO....',
        '.....OOOOOO.....',
        '................',
        '..OOCCCCCCCCOO..',
        '.ODDRRRRRRRRDDO.',
        '.ODDRRGGGGRRDDO.',
        '.OOKRRRRRRRRKOO.',
        '.OOKKGRRRRGKKOO.',
        '.OOKKKKKKKKKKOO.',
        '.OOKPKEKKKPKEOO.',
        '.OOKKKKKKKKKKOO.',
        '..OOOOOOOOOOOO..',
        '................'
      ], {
        O: [12, 8, 18], K: [28, 18, 46], P: [76, 42, 124], E: [46, 26, 76],
        R: [176, 26, 36], C: [212, 42, 52], G: [238, 194, 56], D: [88, 238, 242],
        B: [134, 32, 36], W: [242, 232, 202]
      });
    }
    // Redstone Wire icon (bright red cross dust)
    if (blockId === 66) {
      return renderSpritePattern([
        '................',
        '................',
        '.......OO.......',
        '......ORRO......',
        '......ORHO......',
        '.....OORROO.....',
        '..OOORHHRRROOO..',
        '.ORRRHHRRRRRRDO.',
        '.OORRRRRRRDDDOO.',
        '.....OODDDO.....',
        '......ORDO......',
        '......ODDO......',
        '.......OO.......',
        '................',
        '................',
        '................'
      ], {
        O: [96, 12, 12], D: [158, 18, 18], R: [228, 34, 28], H: [255, 118, 98]
      });
    }
    // Lever icon (cobblestone base + angled wooden stick handle)
    if (blockId === 68) {
      return renderSpritePattern([
        '................',
        '................',
        '...........OO...',
        '..........OHhO..',
        '.........OHhO...',
        '........OHhO....',
        '.......OHhO.....',
        '......OHhO......',
        '.....OHhO.......',
        '....OOHhOO......',
        '...OSSGGOSSO....',
        '..OSGGSSGDDGO...',
        '..OGDDDDDDDGO...',
        '..OOOOOOOOOOO...',
        '................',
        '................'
      ], {
        O: [48, 48, 52], D: [82, 84, 88], G: [122, 124, 130], S: [162, 164, 170],
        H: [162, 118, 66], h: [118, 82, 42]
      });
    }
    // Stone Button icon
    if (blockId === 69) {
      return renderSpritePattern([
        '................',
        '................',
        '................',
        '................',
        '................',
        '....OOOOOOOO....',
        '...OLLLLLLLLMO..',
        '...OLMMMMMMMMO..',
        '...OMMMMMMMMDO..',
        '...ODDDDDDDDDO..',
        '....OOOOOOOOO...',
        '................',
        '................',
        '................',
        '................',
        '................'
      ], {
        O: [58, 60, 64], D: [96, 98, 102], M: [134, 136, 142], L: [176, 178, 184]
      });
    }
    // Stone Pressure Plate icon
    if (blockId === 70) {
      return renderSpritePattern([
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '..OOOOOOOOOOOO..',
        '.OLLLLLLLLLLLLMO',
        '.OLMMMMMMMMMMMDO',
        '.ODDDDDDDDDDDDO.',
        '..OOOOOOOOOOOO..',
        '................',
        '................'
      ], {
        O: [58, 60, 64], D: [96, 98, 102], M: [134, 136, 142], L: [176, 178, 184]
      });
    }
    // Dragon Egg icon (obsidian-black egg silhouette with luminous purple/magenta spots)
    if (blockId === 73) {
      return renderSpritePattern([
        '................',
        '......OOOO......',
        '.....OKKKKO.....',
        '....OKPKKKKO....',
        '...OKKKKMKKKO...',
        '...OKKKKKKKKO...',
        '..OKKMPKKKKPKO..',
        '..OKKKKKKKKPKO..',
        '..OKPKKKMPKKKO..',
        '..OKKKKKKKKMMO..',
        '..OKKKPKKKKKKO..',
        '...OKKKKKPPKO...',
        '...OKMPKKKKKO...',
        '....OKKKKKKO....',
        '.....OOOOOO.....',
        '................'
      ], {
        O: [8, 6, 14], K: [22, 18, 30], P: [142, 36, 198], M: [218, 98, 255]
      });
    }
    // Wave 2 Special Block Icons
    // 74: ANVIL (classic forged dark-iron hourglass anvil silhouette)
    if (blockId === 74) {
      return renderSpritePattern([
        '................',
        '................',
        '.OOOOOOOOOOOOOO.',
        '.OLLLLLLLLLLLLO.',
        '.OLMMMMMMMMMMDO.',
        '..OMMMMMMMMMDO..',
        '...OODDDDDDOO...',
        '.....OMMMDO.....',
        '.....OMMMDO.....',
        '....OMMMMMDO....',
        '...OOMMMMMDOO...',
        '..OLLMMMMMMMD...',
        '..OMMMMMMMMMDO..',
        '..ODDDDDDDDDDO..',
        '..OOOOOOOOOOOO..',
        '................'
      ], {
        O: [22, 24, 28], D: [48, 50, 56], M: [78, 82, 90], L: [118, 122, 132]
      });
    }
    // 75: BREWING_STAND (golden blaze shaft + iron arms on stone base)
    if (blockId === 75) {
      return renderSpritePattern([
        '................',
        '.......OO.......',
        '......OYYO......',
        '......OWWO......',
        '.....OOYYOO.....',
        '...MM.OYYO.MM...',
        '..MLLMOYYOMLLM..',
        '..M..MOYYOM..M..',
        '.....MOWWOM.....',
        '...MM.OYYO.MM...',
        '..M...OYYO...M..',
        '.....MOYYOM.....',
        '...SSMOYYOMSS...',
        '..SLLSSSSSSLLS..',
        '..SSSSSSSSSSSS..',
        '................'
      ], {
        O: [148, 84, 14], Y: [248, 184, 42], W: [255, 244, 162],
        M: [72, 76, 84], L: [134, 138, 148], S: [88, 90, 96]
      });
    }
    // 81: WITHER_SKULL_BLOCK (charred obsidian skull icon)
    if (blockId === 81) {
      return renderSpritePattern([
        '................',
        '....OOOOOOOO....',
        '...OLLMMMMMDO...',
        '..OLLMMMMMMMDO..',
        '..OLMMMMMMMMDO..',
        '..OMMKKMMKKMDO..',
        '..OMMKKMMKKMDO..',
        '..OMMMMMMMMMDO..',
        '..OMMMKMMKMMDO..',
        '...OMMMMMMMDO...',
        '...OMKDKDKDMO...',
        '....OMKKKKMO....',
        '....ODDDDDDO....',
        '.....OOOOOO.....',
        '................',
        '................'
      ], {
        O: [14, 14, 18], K: [18, 18, 24], D: [36, 36, 42], M: [54, 54, 62], L: [78, 80, 88]
      });
    }
    // 87: REPEATER (stone slab with dual glowing redstone torches & trace)
    if (blockId === 87) {
      return renderSpritePattern([
        '................',
        '................',
        '....OO....OO....',
        '...ORRO..ORRO...',
        '...OHRO..OHRO...',
        '....OO....OO....',
        '....OW....OW....',
        '....OW....OW....',
        '..OOWWOOOOWWOO..',
        '.OLLLLRLLLRLLLO.',
        '.OLMMMRRRRRMMDO.',
        '.ODDDDDDDDDDDDO.',
        '..OOOOOOOOOOOO..',
        '................',
        '................',
        '................'
      ], {
        O: [54, 56, 62], D: [92, 94, 100], M: [138, 140, 146], L: [178, 180, 186],
        W: [128, 88, 48], R: [228, 32, 26], H: [255, 142, 98]
      });
    }
    // 164: COMPARATOR (stone slab with 2 rear redstone torches, front quartz crystal & redstone bus)
    if (blockId === 164) {
      return renderSpritePattern([
        '................',
        '.......OO.......',
        '...OO.OQQO.OO...',
        '..ORROOQQOORRO..',
        '..OHRO.OO.OHRO..',
        '...OO..OW..OO...',
        '...OW..OW..OW...',
        '...OW..OW..OW...',
        '..OOWOOWWOOWOO..',
        '.OLLLRRLLRRLLLO.',
        '.OLMMMRRRRRMMDO.',
        '.ODDDDDDDDDDDDO.',
        '..OOOOOOOOOOOO..',
        '................',
        '................',
        '................'
      ], {
        O: [54, 56, 62], D: [92, 94, 100], M: [138, 140, 146], L: [178, 180, 186],
        W: [128, 88, 48], R: [228, 32, 26], H: [255, 142, 98], Q: [244, 240, 230]
      });
    }
    // 91: LANTERN (wrought-iron cage lantern with warm golden glow)
    if (blockId === 91) {
      return renderSpritePattern([
        '................',
        '.......OO.......',
        '......OIIO......',
        '.......OO.......',
        '.....OOOOOO.....',
        '....OIIIIIIO....',
        '....OIGGGGIO....',
        '....OIGYYGIO....',
        '....OIGWYGIO....',
        '....OIGWYGIO....',
        '....OIGYYGIO....',
        '....OIGGGGIO....',
        '....OIIIIIIO....',
        '....OOOOOOOO....',
        '................',
        '................'
      ], {
        O: [28, 32, 38], I: [66, 72, 84], G: [236, 148, 38], Y: [255, 208, 78], W: [255, 250, 196]
      });
    }
    // 92: CAMPFIRE (crossed charred logs with roaring golden-orange flame)
    if (blockId === 92) {
      return renderSpritePattern([
        '................',
        '.......O........',
        '......OFO.......',
        '.....OFYFO......',
        '....OFYWYFO.....',
        '...OFYYWYYFO....',
        '...OYYWWWYYO....',
        '....OYWWYYO.....',
        '....OYYYYFO.....',
        '..BBOOOOOOBB....',
        '.BMMBEEEEBMMB...',
        '..BBBMMMMBBB....',
        '.BMMBDDDDDBMMB..',
        '..BBDDBBBDDBB...',
        '....BB...BB.....',
        '................'
      ], {
        O: [212, 56, 18], F: [248, 126, 22], Y: [255, 204, 48], W: [255, 250, 192],
        E: [246, 98, 22], B: [58, 38, 20], D: [92, 62, 34], M: [134, 92, 52]
      });
    }
    // 94: OAK_SIGN (wooden plaque mounted on vertical stick post)
    if (blockId === 94) {
      return renderSpritePattern([
        '................',
        '.OOOOOOOOOOOOOO.',
        '.OLLLLLLLLLLLLO.',
        '.OLMMMMMMMMMMDO.',
        '.OLMMDDDDDDMMDO.',
        '.OLMMMMMMMMMMDO.',
        '.OLMMDDDDDDMMDO.',
        '.OLMMMMMMMMMMDO.',
        '.ODDDDDDDDDDDDO.',
        '.OOOOOOOOOOOOOO.',
        '.......OO.......',
        '......OMDO......',
        '......OMDO......',
        '......OMDO......',
        '......ODDO......',
        '.......OO.......'
      ], {
        O: [72, 48, 24], D: [122, 86, 46], M: [168, 128, 74], L: [198, 158, 98]
      });
    }
    // 98: BAMBOO (fresh green segmented bamboo stalk with sprouting leaves)
    if (blockId === 98) {
      return renderSpritePattern([
        '................',
        '.......OO.......',
        '......OLMO..LL..',
        '..LL..OMDO.LMML.',
        '.LMML.ONNO.LDD..',
        '..DDL.OLMO......',
        '......OMDO..LL..',
        '......OMDO.LMM..',
        '......ONNO......',
        '......OLMO......',
        '......OMDO......',
        '......OMDO......',
        '......ONNO......',
        '......OLMO......',
        '......OMDO......',
        '.......OO.......'
      ], {
        O: [48, 86, 22], D: [74, 128, 34], M: [106, 168, 48], L: [148, 208, 74], N: [186, 226, 114]
      });
    }
    // 230: NETHER_BRICK_FENCE (2-post dark maroon fortress fence icon)
    if (blockId === 230) {
      return renderSpritePattern([
        '................',
        '................',
        '..OOO......OOO..',
        '..OLO......OLO..',
        '.OOMOOOOOOOOOMO.',
        '.OLMMMMMMMMMMMO.',
        '.OOMOOOOOOOOOMO.',
        '..OMO......OMO..',
        '..OMO......OMO..',
        '.OOMOOOOOOOOOMO.',
        '.OLMMMMMMMMMMMO.',
        '.OOMOOOOOOOOOMO.',
        '..OMO......OMO..',
        '..ODO......ODO..',
        '..OOO......OOO..',
        '................'
      ], {
        O: [28, 12, 16], D: [48, 22, 28], M: [68, 34, 42], L: [92, 48, 58]
      });
    }
    return null;
  }

  // Rasterize a thin 32x32 isometric carpet slice icon
  function renderIsoCarpetIcon(atlas, topLayer, sideLayer) {
    var out = new Uint8Array(32 * 32 * 4);
    var cx = 16;
    var cy = 22;
    var halfW = 13.0;
    var halfH = 6.5;
    var sideH = 3.0;

    function putPx(x, y, r, g, b, a) {
      if (x < 0 || x >= 32 || y < 0 || y >= 32 || a <= 0) return;
      var i = (y * 32 + x) * 4;
      out[i] = clampByte(r);
      out[i + 1] = clampByte(g);
      out[i + 2] = clampByte(b);
      out[i + 3] = clampByte(a);
    }

    for (var py = 0; py < 32; py++) {
      for (var px = 0; px < 32; px++) {
        var dx = px + 0.5 - cx;
        var dy = py + 0.5 - cy;
        var uTop = (dx / halfW + dy / halfH) * 0.5;
        var vTop = (dy / halfH - dx / halfW) * 0.5;
        if (uTop >= 0 && uTop <= 1 && vTop >= 0 && vTop <= 1) {
          var tx = Math.min(15, Math.max(0, Math.floor(uTop * 16)));
          var ty = Math.min(15, Math.max(0, Math.floor(vTop * 16)));
          var tc = getPx(atlas, topLayer, tx, ty);
          putPx(px, py, tc[0] * 1.04, tc[1] * 1.04, tc[2] * 1.04, tc[3]);
          continue;
        }
        if (dx >= -halfW && dx <= 0) {
          var uL = (dx + halfW) / halfW;
          var topY = cy + uL * halfH;
          if (py + 0.5 >= topY && py + 0.5 <= topY + sideH) {
            var lx = Math.min(15, Math.max(0, Math.floor(uL * 16)));
            var lc = getPx(atlas, sideLayer, lx, 14);
            putPx(px, py, lc[0] * 0.80, lc[1] * 0.80, lc[2] * 0.80, lc[3]);
            continue;
          }
        }
        if (dx > 0 && dx <= halfW) {
          var uR = dx / halfW;
          var topYR = cy + (1 - uR) * halfH;
          if (py + 0.5 >= topYR && py + 0.5 <= topYR + sideH) {
            var rx = Math.min(15, Math.max(0, Math.floor(uR * 16)));
            var rc = getPx(atlas, sideLayer, rx, 14);
            putPx(px, py, rc[0] * 0.62, rc[1] * 0.62, rc[2] * 0.62, rc[3]);
          }
        }
      }
    }
    return out;
  }

  function tintRgba32(rgba32, tr, tg, tb) {
    var out = new Uint8Array(rgba32.length);
    for (var i = 0; i < rgba32.length; i += 4) {
      out[i] = clampByte(rgba32[i] * tr);
      out[i + 1] = clampByte(rgba32[i + 1] * tg);
      out[i + 2] = clampByte(rgba32[i + 2] * tb);
      out[i + 3] = rgba32[i + 3];
    }
    return out;
  }

  // Rasterize a crisp 32x32 isometric stairs icon (lower full step + upper back half-step)
  function renderIsoStairsIcon(atlas, layer) {
    var out = renderIsoSlabIcon(atlas, layer, layer, layer);
    var cx = 16;
    var cy = 16;
    var halfW = 13.0;
    var halfH = 6.5;
    var stepH = 7.0;

    function putPx(x, y, r, g, b, a) {
      if (x < 0 || x >= 32 || y < 0 || y >= 32 || a <= 0) return;
      var i = (y * 32 + x) * 4;
      out[i] = clampByte(r);
      out[i + 1] = clampByte(g);
      out[i + 2] = clampByte(b);
      out[i + 3] = clampByte(a);
    }

    for (var py = 0; py < 32; py++) {
      for (var px = 0; px < 32; px++) {
        var sx = px + 0.5 - cx;
        var sy = py + 0.5 - cy;
        // Upper step top diamond (back-right half: uTop in [0,1], vTop in [0,0.5])
        var sSum = (sy + 13.5) / halfH;
        var sDiff = sx / halfW;
        var uTop = 0.5 * (sSum + sDiff);
        var vTop = 0.5 * (sSum - sDiff);
        if (uTop >= 0 && uTop < 1 && vTop >= 0 && vTop < 0.5) {
          var cT = getPx(atlas, layer, Math.min(15, Math.floor(uTop * 16)), Math.min(15, Math.floor(vTop * 16)));
          putPx(px, py, cT[0], cT[1], cT[2], cT[3]);
          continue;
        }
        // Upper step riser facing front-left (vTop = 0.5 line, x from -halfW/2 to +halfW/2)
        if (sx >= -halfW * 0.5 && sx <= halfW * 0.5) {
          var uF = (sx + halfW * 0.5) / halfW;
          var yTopF = -10.25 + uF * halfH;
          var vF = (sy - yTopF) / stepH;
          if (vF >= 0 && vF < 1) {
            var cF = getPx(atlas, layer, Math.min(15, Math.floor(uF * 16)), Math.min(7, Math.floor(vF * 8)));
            putPx(px, py, cF[0] * 0.80, cF[1] * 0.80, cF[2] * 0.80, cF[3]);
            continue;
          }
        }
        // Upper step right side face (x from +halfW/2 to +halfW)
        if (sx >= halfW * 0.5 && sx <= halfW) {
          var uR = (sx - halfW * 0.5) / (halfW * 0.5);
          var yTopR = -3.75 - uR * (halfH * 0.5);
          var vR = (sy - yTopR) / stepH;
          if (vR >= 0 && vR < 1) {
            var cR = getPx(atlas, layer, Math.min(15, 8 + Math.floor(uR * 8)), Math.min(7, Math.floor(vR * 8)));
            putPx(px, py, cR[0] * 0.64, cR[1] * 0.64, cR[2] * 0.64, cR[3]);
          }
        }
      }
    }
    return out;
  }

  // Rasterize a crisp 32x32 isometric half-height slab icon
  function renderIsoSlabIcon(atlas, topLayer, leftLayer, rightLayer) {
    var out = new Uint8ClampedArray(32 * 32 * 4);
    var cx = 16;
    var cy = 19;
    var halfW = 13.0;
    var halfH = 6.5;
    var sideH = 7.0;

    function blendPixel(x, y, r, g, b, a) {
      if (x < 0 || x >= 32 || y < 0 || y >= 32 || a <= 0) return;
      var i = (y * 32 + x) * 4;
      var sa = a / 255;
      var da = out[i + 3] / 255;
      var oa = sa + da * (1 - sa);
      if (oa <= 0) return;
      out[i] = clampByte((r * sa + out[i] * da * (1 - sa)) / oa);
      out[i + 1] = clampByte((g * sa + out[i + 1] * da * (1 - sa)) / oa);
      out[i + 2] = clampByte((b * sa + out[i + 2] * da * (1 - sa)) / oa);
      out[i + 3] = clampByte(oa * 255);
    }

    for (var py = 0; py < 32; py++) {
      for (var px = 0; px < 32; px++) {
        var sx = px + 0.5 - cx;
        var sy = py + 0.5 - cy;

        var sSum = (sy + 10.5) / halfH;
        var sDiff = sx / halfW;
        var uTop = 0.5 * (sSum + sDiff);
        var vTop = 0.5 * (sSum - sDiff);
        if (uTop >= 0 && uTop < 1 && vTop >= 0 && vTop < 1) {
          var tx = Math.min(15, Math.floor(uTop * 16));
          var ty = Math.min(15, Math.floor(vTop * 16));
          var cT = getPx(atlas, topLayer, tx, ty);
          blendPixel(px, py, cT[0], cT[1], cT[2], cT[3]);
          continue;
        }

        if (sx >= -halfW && sx < 0) {
          var uL = (sx + halfW) / halfW;
          var yTopL = -4.0 + uL * halfH;
          var vL = (sy - yTopL) / sideH;
          if (vL >= 0 && vL < 1) {
            var lx = Math.min(15, Math.floor(uL * 16));
            var ly = Math.min(15, 8 + Math.floor(vL * 8));
            var cL = getPx(atlas, leftLayer, lx, ly);
            blendPixel(px, py, cL[0] * 0.82, cL[1] * 0.82, cL[2] * 0.82, cL[3]);
            continue;
          }
        }

        if (sx >= 0 && sx <= halfW) {
          var uR = sx / halfW;
          var yTopR = 2.5 - uR * halfH;
          var vR = (sy - yTopR) / sideH;
          if (vR >= 0 && vR < 1) {
            var rx = Math.min(15, Math.floor(uR * 16));
            var ry = Math.min(15, 8 + Math.floor(vR * 8));
            var cR = getPx(atlas, rightLayer, rx, ry);
            blendPixel(px, py, cR[0] * 0.64, cR[1] * 0.64, cR[2] * 0.64, cR[3]);
          }
        }
      }
    }
    return out;
  }

  // Rasterize a crisp 32x32 isometric 3D block icon directly with nearest-neighbor sampling
  function renderIsoBlockIcon(atlas, topLayer, leftLayer, rightLayer) {
    var out = new Uint8ClampedArray(32 * 32 * 4);
    var cx = 16;
    var cy = 16;
    var halfW = 13.0;
    var halfH = 6.5;
    var sideH = 14.0;

    function blendPixel(x, y, r, g, b, a) {
      if (x < 0 || x >= 32 || y < 0 || y >= 32 || a <= 0) return;
      var i = (y * 32 + x) * 4;
      var sa = a / 255;
      var da = out[i + 3] / 255;
      var oa = sa + da * (1 - sa);
      if (oa <= 0) return;
      out[i] = clampByte((r * sa + out[i] * da * (1 - sa)) / oa);
      out[i + 1] = clampByte((g * sa + out[i + 1] * da * (1 - sa)) / oa);
      out[i + 2] = clampByte((b * sa + out[i + 2] * da * (1 - sa)) / oa);
      out[i + 3] = clampByte(oa * 255);
    }

    for (var py = 0; py < 32; py++) {
      for (var px = 0; px < 32; px++) {
        var sx = px + 0.5 - cx;
        var sy = py + 0.5 - cy;

        // Top diamond: top peak (0,-13.5), shoulders (+/-13,-7.0), center corner (0,-0.5)
        var sSum = (sy + 13.5) / halfH;
        var sDiff = sx / halfW;
        var uTop = 0.5 * (sSum + sDiff);
        var vTop = 0.5 * (sSum - sDiff);
        if (uTop >= 0 && uTop < 1 && vTop >= 0 && vTop < 1) {
          var tx = Math.min(15, Math.floor(uTop * 16));
          var ty = Math.min(15, Math.floor(vTop * 16));
          var cT = getPx(atlas, topLayer, tx, ty);
          blendPixel(px, py, cT[0], cT[1], cT[2], cT[3]);
          continue;
        }

        // Left face: (-13,-7.0) -> (0,-0.5) top edge, height sideH=14.0
        if (sx >= -halfW && sx < 0) {
          var uL = (sx + halfW) / halfW;
          var yTopL = -7.0 + uL * halfH;
          var vL = (sy - yTopL) / sideH;
          if (vL >= 0 && vL < 1) {
            var lx = Math.min(15, Math.floor(uL * 16));
            var ly = Math.min(15, Math.floor(vL * 16));
            var cL = getPx(atlas, leftLayer, lx, ly);
            blendPixel(px, py, cL[0] * 0.82, cL[1] * 0.82, cL[2] * 0.82, cL[3]);
            continue;
          }
        }

        // Right face: (0,-0.5) -> (+13,-7.0) top edge, height sideH=14.0
        if (sx >= 0 && sx <= halfW) {
          var uR = sx / halfW;
          var yTopR = -0.5 - uR * halfH;
          var vR = (sy - yTopR) / sideH;
          if (vR >= 0 && vR < 1) {
            var rx = Math.min(15, Math.floor(uR * 16));
            var ry = Math.min(15, Math.floor(vR * 16));
            var cR = getPx(atlas, rightLayer, rx, ry);
            blendPixel(px, py, cR[0] * 0.64, cR[1] * 0.64, cR[2] * 0.64, cR[3]);
          }
        }
      }
    }
    return out;
  }

  function scale16To32(rgba16) {
    var out = new Uint8ClampedArray(32 * 32 * 4);
    for (var y = 0; y < 16; y++) {
      for (var x = 0; x < 16; x++) {
        var si = (y * 16 + x) * 4;
        var r = rgba16[si], g = rgba16[si + 1], b = rgba16[si + 2], a = rgba16[si + 3];
        for (var dy = 0; dy < 2; dy++) {
          for (var dx = 0; dx < 2; dx++) {
            var di = ((y * 2 + dy) * 32 + (x * 2 + dx)) * 4;
            out[di] = r;
            out[di + 1] = g;
            out[di + 2] = b;
            out[di + 3] = a;
          }
        }
      }
    }
    return out;
  }

  function rgba32ToDataURL(canvas, ctx, rgba32) {
    var img = ctx.createImageData(32, 32);
    img.data.set(rgba32);
    ctx.clearRect(0, 0, 32, 32);
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function buildTextureArray(gl) {
    var data = generateAtlas();
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      gl.RGBA8,
      SIZE,
      SIZE,
      LAYERS,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data
    );
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);

    var anisoExt =
      gl.getExtension('EXT_texture_filter_anisotropic') ||
      gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic') ||
      gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
    if (anisoExt) {
      var maxAniso = gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1;
      gl.texParameterf(gl.TEXTURE_2D_ARRAY, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return tex;
  }

  // =========================================================================
  // 48-Layer 64x64 Entity / Player / Armor / Boss Skin Atlas (OpenVoxel v3)
  // =========================================================================
  var FALLBACK_SKINS = {
    STEVE: 0, ALEX: 1, KNIGHT: 2, EXPLORER: 3,
    ARMOR_LEATHER: 4, ARMOR_IRON: 5, ARMOR_DIAMOND: 6,
    PIG: 7, COW: 8, SHEEP: 9, SHEEP_WOOL: 10, CHICKEN: 11,
    WOLF: 12, WOLF_TAME: 13, HORSE: 14, RABBIT: 15, SQUID: 16,
    VILLAGER: 17, IRON_GOLEM: 18, ZOMBIE: 19, SKELETON: 20,
    SPIDER: 21, CREEPER: 22, ENDERMAN: 23, SLIME: 24, WITCH: 25,
    GHAST: 26, GHAST_SHOOTING: 27, ZOMBIFIED_PIGLIN: 28, BLAZE: 29,
    MAGMA_CUBE: 30, ENDER_DRAGON: 31, OAK_BOAT: 32, END_CRYSTAL: 33,
    SHIELD: 34, ENCHANT_BOOK: 35,
    // Wave 2 Skins (36..43)
    WITHER_SKELETON: 36, WITHER: 37, WITHER_ARMOR: 38, WITHER_SKULL: 39,
    MINECART: 40, ELYTRA: 41, BOBBER: 42, EYE_OF_ENDER_ENTITY: 43,
    // v4 Villager Professions & Warden Skins (44..49)
    VILLAGER_FARMER: 44, VILLAGER_LIBRARIAN: 45, VILLAGER_BLACKSMITH: 46,
    VILLAGER_CLERIC: 47, VILLAGER_FLETCHER: 48, WARDEN: 49
  };

  function getSkinMap() {
    var merged = {};
    var k;
    for (k in FALLBACK_SKINS) {
      if (Object.prototype.hasOwnProperty.call(FALLBACK_SKINS, k)) merged[k] = FALLBACK_SKINS[k];
    }
    if (MC.SKINS && typeof MC.SKINS === 'object') {
      for (k in MC.SKINS) {
        if (Object.prototype.hasOwnProperty.call(MC.SKINS, k)) merged[k] = MC.SKINS[k];
      }
    }
    return merged;
  }

  function resolveSkinIndex(skinId) {
    if (typeof skinId === 'number' && isFinite(skinId)) {
      return Math.max(0, Math.min(SKIN_COUNT - 1, skinId | 0));
    }
    if (typeof skinId === 'string') {
      var key = skinId.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
      var map = getSkinMap();
      if (map[key] !== undefined) return map[key];
    }
    return 0;
  }

  function skinPx(buf, layer, x, y, r, g, b, a) {
    if (x < 0 || x >= SKIN_SIZE || y < 0 || y >= SKIN_SIZE) return;
    var i = layer * SKIN_LAYER_BYTES + (y * SKIN_SIZE + x) * 4;
    buf[i] = clampByte(r);
    buf[i + 1] = clampByte(g);
    buf[i + 2] = clampByte(b);
    buf[i + 3] = a === undefined ? 255 : clampByte(a);
  }

  function skinRect(buf, layer, rx, ry, rw, rh, col, noiseAmt, seed, alpha) {
    var na = noiseAmt || 0;
    var sd = seed || 17;
    var al = alpha !== undefined ? alpha : (col.length > 3 ? col[3] : 255);
    for (var dy = 0; dy < rh; dy++) {
      var py = ry + dy;
      if (py < 0 || py >= SKIN_SIZE) continue;
      for (var dx = 0; dx < rw; dx++) {
        var px = rx + dx;
        if (px < 0 || px >= SKIN_SIZE) continue;
        var n = na ? (hash2D(px, py, sd) - 0.5) * na : 0;
        skinPx(buf, layer, px, py, col[0] + n, col[1] + n, col[2] + n, al);
      }
    }
  }

  function boxFaceOrigin(uvBox, face) {
    var u = uvBox[0], v = uvBox[1], w = uvBox[2], h = uvBox[3], d = uvBox[4];
    if (face === 'top')    return [u + d, v, w, d];
    if (face === 'bottom') return [u + d + w, v, w, d];
    if (face === 'right')  return [u, v + d, d, h];
    if (face === 'front')  return [u + d, v + d, w, h];
    if (face === 'left')   return [u + d + w, v + d, d, h];
    if (face === 'back')   return [u + 2 * d + w, v + d, w, h];
    return [u + d, v + d, w, h];
  }

  function skinBox(buf, layer, uvBox, baseCol, opts) {
    var o = opts || {};
    var noise = o.noise !== undefined ? o.noise : 14;
    var seed = o.seed || (layer * 97 + uvBox[0] * 7 + uvBox[1] * 13);
    var alpha = o.alpha !== undefined ? o.alpha : (baseCol.length > 3 ? baseCol[3] : 255);
    var faces = [
      ['top',    o.topCol    || shade(baseCol, 1.07)],
      ['bottom', o.bottomCol || shade(baseCol, 0.78)],
      ['right',  o.sideCol   || shade(baseCol, 0.94)],
      ['front',  o.frontCol  || baseCol],
      ['left',   o.sideCol   || shade(baseCol, 0.94)],
      ['back',   o.backCol   || shade(baseCol, 0.90)]
    ];
    for (var fi = 0; fi < faces.length; fi++) {
      var f = boxFaceOrigin(uvBox, faces[fi][0]);
      skinRect(buf, layer, f[0], f[1], f[2], f[3], faces[fi][1], noise, seed + fi * 19, alpha);
      if (o.borderCol) {
        var bc = o.borderCol;
        var ba = bc.length > 3 ? bc[3] : alpha;
        for (var bx = 0; bx < f[2]; bx++) {
          skinPx(buf, layer, f[0] + bx, f[1], bc[0], bc[1], bc[2], ba);
          skinPx(buf, layer, f[0] + bx, f[1] + f[3] - 1, bc[0], bc[1], bc[2], ba);
        }
        for (var by = 0; by < f[3]; by++) {
          skinPx(buf, layer, f[0], f[1] + by, bc[0], bc[1], bc[2], ba);
          skinPx(buf, layer, f[0] + f[2] - 1, f[1] + by, bc[0], bc[1], bc[2], ba);
        }
      }
    }
  }

  function skinFaceRect(buf, layer, uvBox, face, x, y, w, h, col, noiseAmt, seed, alpha) {
    var f = boxFaceOrigin(uvBox, face);
    skinRect(buf, layer, f[0] + x, f[1] + y, w, h, col, noiseAmt, seed, alpha);
  }

  function skinFacePattern(buf, layer, uvBox, face, rows, pal) {
    var f = boxFaceOrigin(uvBox, face);
    for (var py = 0; py < rows.length; py++) {
      var row = rows[py];
      for (var px = 0; px < row.length; px++) {
        var c = pal[row.charAt(px)];
        if (c) {
          skinPx(buf, layer, f[0] + px, f[1] + py, c[0], c[1], c[2], c.length > 3 ? c[3] : 255);
        }
      }
    }
  }

  function skinAllSidesBand(buf, layer, uvBox, y, h, col, noiseAmt, seed, alpha) {
    var sides = ['right', 'front', 'left', 'back'];
    for (var i = 0; i < sides.length; i++) {
      var f = boxFaceOrigin(uvBox, sides[i]);
      skinRect(buf, layer, f[0], f[1] + y, f[2], h, col, noiseAmt || 10, (seed || 31) + i * 11, alpha);
    }
  }

  function skinCopyLayer(buf, srcLayer, dstLayer) {
    var s = srcLayer * SKIN_LAYER_BYTES;
    var d = dstLayer * SKIN_LAYER_BYTES;
    for (var i = 0; i < SKIN_LAYER_BYTES; i++) buf[d + i] = buf[s + i];
  }

  function paintBipedBase(buf, layer, cfg) {
    var HEAD  = [0, 0, 8, 8, 8];
    var HAT   = [32, 0, 8, 8, 8];
    var TORSO = [16, 16, 8, 12, 4];
    var RARM  = [40, 16, 4, 12, 4];
    var LARM  = [32, 48, 4, 12, 4];
    var RLEG  = [0, 16, 4, 12, 4];
    var LLEG  = [16, 48, 4, 12, 4];

    skinBox(buf, layer, HEAD, cfg.skin, { noise: 12, seed: layer * 101 + 1 });
    if (cfg.hair) {
      skinFaceRect(buf, layer, HEAD, 'top', 0, 0, 8, 8, cfg.hair, 16, layer * 101 + 2);
      skinFaceRect(buf, layer, HEAD, 'back', 0, 0, 8, 7, cfg.hair, 16, layer * 101 + 3);
      skinFaceRect(buf, layer, HEAD, 'left', 0, 0, 8, 3, cfg.hair, 14, layer * 101 + 4);
      skinFaceRect(buf, layer, HEAD, 'right', 0, 0, 8, 3, cfg.hair, 14, layer * 101 + 5);
      skinFaceRect(buf, layer, HEAD, 'left', 4, 3, 4, 3, cfg.hair, 14, layer * 101 + 6);
      skinFaceRect(buf, layer, HEAD, 'right', 0, 3, 4, 3, cfg.hair, 14, layer * 101 + 7);
    }
    if (cfg.faceArt && cfg.facePal) {
      skinFacePattern(buf, layer, HEAD, 'front', cfg.faceArt, cfg.facePal);
    }
    if (cfg.hatBox) {
      skinBox(buf, layer, HAT, cfg.hatBox, { noise: 14, seed: layer * 101 + 9 });
      if (cfg.hatFrontArt && cfg.hatFrontPal) {
        skinFacePattern(buf, layer, HAT, 'front', cfg.hatFrontArt, cfg.hatFrontPal);
      }
    }

    // Torso
    skinBox(buf, layer, TORSO, cfg.shirt, { noise: 14, seed: layer * 101 + 11 });
    if (cfg.collar) {
      skinFaceRect(buf, layer, TORSO, 'front', 2, 0, 4, 2, cfg.collar, 8, layer * 101 + 12);
    }
    if (cfg.belt) {
      skinAllSidesBand(buf, layer, TORSO, 10, 2, cfg.belt, 10, layer * 101 + 13);
      if (cfg.buckle) {
        skinFaceRect(buf, layer, TORSO, 'front', 3, 10, 2, 2, cfg.buckle, 6, layer * 101 + 14);
      }
    }
    if (cfg.torsoArt && cfg.torsoPal) {
      skinFacePattern(buf, layer, TORSO, 'front', cfg.torsoArt, cfg.torsoPal);
    }

    // Arms (sleeves + skin forearms)
    var armBoxes = [RARM, LARM];
    var sleeveH = cfg.sleeveH !== undefined ? cfg.sleeveH : 4;
    for (var ai = 0; ai < 2; ai++) {
      skinBox(buf, layer, armBoxes[ai], cfg.armSkin || cfg.skin, { noise: 12, seed: layer * 101 + 20 + ai });
      if (sleeveH > 0) {
        skinFaceRect(buf, layer, armBoxes[ai], 'top', 0, 0, 4, 4, cfg.sleeve || cfg.shirt, 12, layer * 101 + 25 + ai);
        skinAllSidesBand(buf, layer, armBoxes[ai], 0, sleeveH, cfg.sleeve || cfg.shirt, 12, layer * 101 + 30 + ai);
      }
      if (cfg.cuff) {
        skinAllSidesBand(buf, layer, armBoxes[ai], 9, 3, cfg.cuff, 10, layer * 101 + 35 + ai);
      }
    }

    // Legs (pants + shoes)
    var legBoxes = [RLEG, LLEG];
    var shoeH = cfg.shoeH !== undefined ? cfg.shoeH : 2;
    for (var li = 0; li < 2; li++) {
      skinBox(buf, layer, legBoxes[li], cfg.pants, { noise: 14, seed: layer * 101 + 40 + li });
      if (cfg.shoes && shoeH > 0) {
        skinAllSidesBand(buf, layer, legBoxes[li], 12 - shoeH, shoeH, cfg.shoes, 10, layer * 101 + 45 + li);
        skinFaceRect(buf, layer, legBoxes[li], 'bottom', 0, 0, 4, 4, shade(cfg.shoes, 0.72), 8, layer * 101 + 50 + li);
      }
    }
  }

  function generateSkinAtlas() {
    if (cachedSkinAtlas) return cachedSkinAtlas;
    var buf = new Uint8Array(SKIN_COUNT * SKIN_LAYER_BYTES);
    var S = getSkinMap();

    // 0: STEVE (classic teal tee, indigo jeans, dark brown hair & goatee)
    paintBipedBase(buf, S.STEVE, {
      skin: [198, 150, 118],
      hair: [58, 38, 22],
      shirt: [18, 156, 160],
      collar: [198, 150, 118],
      pants: [56, 62, 138],
      shoes: [76, 76, 82],
      sleeveH: 4,
      faceArt: [
        'HHHHHHHH',
        'HHHHHHHH',
        'H......H',
        '........',
        '.WE..EW.',
        '...NN...',
        '..BMMB..',
        '..BBBB..'
      ],
      facePal: {
        H: [56, 36, 20], W: [246, 246, 250], E: [74, 62, 168],
        N: [168, 118, 88], M: [148, 88, 72], B: [82, 52, 32]
      }
    });

    // 1: ALEX (ginger hair, emerald eyes, olive tunic, leather belt, brown trousers)
    paintBipedBase(buf, S.ALEX, {
      skin: [234, 192, 160],
      hair: [194, 96, 36],
      shirt: [112, 154, 62],
      sleeve: [134, 174, 78],
      collar: [234, 192, 160],
      belt: [98, 64, 34],
      buckle: [194, 198, 206],
      pants: [98, 74, 48],
      shoes: [68, 52, 38],
      sleeveH: 5,
      faceArt: [
        'HHHHHHHH',
        'HHHHHHHh',
        'HH....h.',
        'H.......',
        '.WE..EW.',
        '........',
        '...MM...',
        '........'
      ],
      facePal: {
        H: [194, 96, 36], h: [216, 122, 52], W: [248, 248, 252],
        E: [62, 148, 56], M: [196, 128, 114]
      }
    });
    // Alex ponytail accent on back of head
    skinFaceRect(buf, S.ALEX, [0, 0, 8, 8, 8], 'back', 2, 5, 4, 3, [214, 116, 48], 12, 119);

    // 2: KNIGHT (steel visored helm, crimson crest, chainmail & breastplate)
    paintBipedBase(buf, S.KNIGHT, {
      skin: [168, 176, 188],
      hair: [138, 146, 158],
      shirt: [182, 190, 202],
      sleeve: [136, 142, 152],
      armSkin: [112, 118, 128],
      cuff: [176, 184, 196],
      belt: [118, 42, 34],
      buckle: [238, 194, 56],
      pants: [122, 128, 138],
      shoes: [82, 86, 94],
      sleeveH: 5,
      shoeH: 4,
      faceArt: [
        '..RRRR..',
        'GGGGGGGG',
        'GLLLLLLG',
        'GDDDDDDG',
        'GDEKKEDG',
        'GDDDDDDG',
        'GLLDDLLG',
        'GGGGGGGG'
      ],
      facePal: {
        R: [196, 34, 38], G: [112, 118, 128], L: [204, 212, 222],
        D: [52, 56, 64], K: [24, 26, 32], E: [108, 214, 255]
      },
      torsoArt: [
        '.L.RR.L.',
        'LLLRRLLL',
        'LLLRRLLL',
        'LLGGGGLL',
        'LLLRRLLL',
        'LLLRRLLL',
        'LLLRRLLL',
        '.DDRRDD.',
        '.DDRRDD.',
        '..RRRR..',
        'BBBBBBBB',
        'BBBYYBBB'
      ],
      torsoPal: {
        L: [212, 218, 228], D: [138, 144, 154], R: [186, 34, 38],
        G: [238, 194, 56], B: [88, 52, 28], Y: [246, 208, 64]
      }
    });
    // Knight crimson helmet crest on hat top & back
    skinFaceRect(buf, S.KNIGHT, [32, 0, 8, 8, 8], 'top', 3, 1, 2, 6, [196, 34, 38], 12, 211);
    skinFaceRect(buf, S.KNIGHT, [32, 0, 8, 8, 8], 'back', 3, 0, 2, 5, [172, 28, 32], 12, 212);

    // 3: EXPLORER (adventurer goggles hat, khaki vest, satchel strap, cargo pants)
    paintBipedBase(buf, S.EXPLORER, {
      skin: [212, 166, 132],
      hair: [88, 56, 32],
      shirt: [176, 148, 96],
      sleeve: [214, 202, 172],
      collar: [214, 202, 172],
      belt: [102, 62, 30],
      buckle: [224, 184, 58],
      pants: [66, 98, 56],
      shoes: [82, 52, 28],
      sleeveH: 5,
      shoeH: 3,
      faceArt: [
        'HHHHHHHH',
        'HBBBBBBH',
        '.GCCCCG.',
        '........',
        '.WE..EW.',
        '...NN...',
        '..MMMM..',
        '........'
      ],
      facePal: {
        H: [112, 74, 38], B: [82, 52, 26], G: [218, 176, 56], C: [92, 218, 232],
        W: [246, 246, 250], E: [84, 56, 34], N: [182, 134, 102], M: [148, 94, 72]
      },
      torsoArt: [
        'S......S',
        '.S....S.',
        '..S..S..',
        '...SS...',
        '..S..S..',
        '.S....S.',
        'S......S',
        '........',
        '.PP..PP.',
        '.PP..PP.',
        'BBBBBBBB',
        'BBBYYBBB'
      ],
      torsoPal: {
        S: [108, 66, 32], P: [146, 118, 72], B: [96, 58, 28], Y: [226, 186, 58]
      }
    });
    // Explorer leather brim hat band on HAT overlay
    skinFaceRect(buf, S.EXPLORER, [32, 0, 8, 8, 8], 'top', 0, 0, 8, 8, [118, 78, 40], 14, 311);
    skinAllSidesBand(buf, S.EXPLORER, [32, 0, 8, 8, 8], 0, 2, [108, 70, 36], 12, 312);
    skinFacePattern(buf, S.EXPLORER, [32, 0, 8, 8, 8], 'front', [
      'HHHHHHHH',
      'BBBBBBBB',
      '.GGCCGG.'
    ], { H: [118, 78, 40], B: [78, 48, 24], G: [224, 182, 58], C: [118, 234, 246] });

    // 4..6: ARMOR OVERLAYS (Leather, Iron, Diamond) — transparent outside armor plates!
    var armorConfigs = [
      { layer: S.ARMOR_LEATHER, base: [154, 88, 44], hi: [194, 126, 74], dark: [98, 52, 24], trim: [214, 174, 62] },
      { layer: S.ARMOR_IRON,    base: [204, 210, 218], hi: [244, 248, 255], dark: [128, 134, 144], trim: [96, 102, 112] },
      { layer: S.ARMOR_DIAMOND, base: [64, 224, 228], hi: [174, 254, 255], dark: [26, 148, 162], trim: [18, 102, 116] }
    ];
    for (var aci = 0; aci < armorConfigs.length; aci++) {
      var ac = armorConfigs[aci];
      var aL = ac.layer;
      // Helmet painted on both HEAD [0,0,8,8,8] and HAT [32,0,8,8,8] with open face window!
      var helmBoxes = [[0, 0, 8, 8, 8], [32, 0, 8, 8, 8]];
      for (var hbi = 0; hbi < 2; hbi++) {
        var hb = helmBoxes[hbi];
        skinBox(buf, aL, hb, ac.base, { noise: 12, borderCol: ac.dark, seed: 400 + aci * 31 + hbi });
        // Cut open face visor window on front so player eyes/face show cleanly
        skinFaceRect(buf, aL, hb, 'front', 1, 3, 6, 4, [0, 0, 0, 0], 0, 1, 0);
        // Nose guard ridge
        skinFaceRect(buf, aL, hb, 'front', 3, 2, 2, 2, ac.hi, 6, 410 + aci);
      }
      // Chestplate torso + pauldrons on arms
      skinBox(buf, aL, [16, 16, 8, 12, 4], ac.base, { noise: 12, borderCol: ac.dark, seed: 420 + aci });
      skinFaceRect(buf, aL, [16, 16, 8, 12, 4], 'front', 2, 2, 4, 3, ac.hi, 8, 425 + aci);
      skinAllSidesBand(buf, aL, [16, 16, 8, 12, 4], 9, 2, ac.dark, 8, 427 + aci);
      skinFaceRect(buf, aL, [16, 16, 8, 12, 4], 'front', 3, 9, 2, 2, ac.trim, 4, 429 + aci);
      var aArms = [[40, 16, 4, 12, 4], [32, 48, 4, 12, 4]];
      for (var aai = 0; aai < 2; aai++) {
        skinFaceRect(buf, aL, aArms[aai], 'top', 0, 0, 4, 4, ac.hi, 10, 430 + aci + aai);
        skinAllSidesBand(buf, aL, aArms[aai], 0, 6, ac.base, 10, 435 + aci + aai);
        skinAllSidesBand(buf, aL, aArms[aai], 5, 1, ac.dark, 6, 440 + aci + aai);
      }
      // Leggings & Boots on legs
      var aLegs = [[0, 16, 4, 12, 4], [16, 48, 4, 12, 4]];
      for (var ali = 0; ali < 2; ali++) {
        skinBox(buf, aL, aLegs[ali], ac.base, { noise: 12, borderCol: ac.dark, seed: 450 + aci + ali });
        skinAllSidesBand(buf, aL, aLegs[ali], 7, 1, ac.trim, 6, 455 + aci + ali);
        skinAllSidesBand(buf, aL, aLegs[ali], 8, 4, shade(ac.base, 0.88), 10, 460 + aci + ali);
      }
    }

    // 7: PIG (iconic pink hide, wide-set black/white eyes, snout w/ nostrils, subtle saddle/hoof shading)
    var pigPink = [242, 162, 162];
    skinRect(buf, S.PIG, 0, 0, 64, 64, pigPink, 16, 701);
    skinBox(buf, S.PIG, [0, 0, 8, 8, 8], pigPink, { noise: 16, topCol: [248, 174, 174], seed: 702 });
    skinFacePattern(buf, S.PIG, [0, 0, 8, 8, 8], 'front', [
      '........',
      '........',
      '........',
      'KW....WK',
      '........',
      '..PPPP..',
      '..PNNP..',
      '........'
    ], { K: [24, 22, 24], W: [248, 248, 250], P: [224, 134, 138], N: [96, 46, 52] });
    skinBox(buf, S.PIG, [16, 16, 4, 3, 1], [238, 152, 154], { noise: 10, borderCol: [212, 126, 130], seed: 703 });
    skinFacePattern(buf, S.PIG, [16, 16, 4, 3, 1], 'front', [
      '....',
      'N..N',
      '....'
    ], { N: [88, 38, 44] });
    skinBox(buf, S.PIG, [0, 32, 10, 8, 16], pigPink, { noise: 18, topCol: [248, 174, 174], bottomCol: [216, 134, 138], seed: 704 });
    skinFaceRect(buf, S.PIG, [0, 32, 10, 8, 16], 'back', 4, 2, 2, 2, [218, 130, 136], 6, 707);
    skinBox(buf, S.PIG, [0, 16, 4, 6, 4], pigPink, { noise: 14, seed: 705 });
    skinAllSidesBand(buf, S.PIG, [0, 16, 4, 6, 4], 5, 1, [168, 102, 108], 10, 706);

    // 8: COW (dark chocolate brown hide with organic creamy white patches, ivory horns, pink udder)
    var cowBrown = [74, 54, 42];
    var cowWhite = [234, 232, 226];
    skinRect(buf, S.COW, 0, 0, 64, 64, cowBrown, 14, 801);
    skinBox(buf, S.COW, [0, 0, 8, 8, 6], cowBrown, { noise: 14, seed: 802 });
    skinFacePattern(buf, S.COW, [0, 0, 8, 8, 6], 'front', [
      '..WWWW..',
      '...WW...',
      '........',
      'KW....WK',
      '........',
      '.MMMMMM.',
      '.MNMMNM.',
      '.MMMMMM.'
    ], { W: cowWhite, K: [22, 20, 22], M: [148, 130, 122], N: [48, 38, 36] });
    skinBox(buf, S.COW, [22, 0, 1, 3, 1], [192, 188, 178], { noise: 10, topCol: [142, 138, 130], seed: 803 });
    skinBox(buf, S.COW, [0, 32, 12, 10, 18], cowBrown, { noise: 16, seed: 804 });
    // Organic white cow patches mapped cleanly onto body faces (zero UV overflow/overlap)
    skinFaceRect(buf, S.COW, [0, 32, 12, 10, 18], 'top', 1, 2, 6, 6, cowWhite, 12, 805);
    skinFaceRect(buf, S.COW, [0, 32, 12, 10, 18], 'top', 5, 10, 6, 6, cowWhite, 12, 806);
    skinFaceRect(buf, S.COW, [0, 32, 12, 10, 18], 'left', 2, 1, 7, 5, cowWhite, 12, 807);
    skinFaceRect(buf, S.COW, [0, 32, 12, 10, 18], 'left', 11, 4, 6, 5, cowWhite, 12, 808);
    skinFaceRect(buf, S.COW, [0, 32, 12, 10, 18], 'right', 3, 2, 6, 6, cowWhite, 12, 813);
    skinFaceRect(buf, S.COW, [0, 32, 12, 10, 18], 'right', 11, 1, 5, 5, cowWhite, 12, 814);
    skinFaceRect(buf, S.COW, [0, 32, 12, 10, 18], 'back', 2, 2, 5, 5, cowWhite, 12, 815);
    skinBox(buf, S.COW, [52, 0, 4, 6, 1], [242, 166, 174], { noise: 10, seed: 809 });
    skinBox(buf, S.COW, [0, 16, 4, 12, 4], cowBrown, { noise: 14, seed: 810 });
    skinAllSidesBand(buf, S.COW, [0, 16, 4, 12, 4], 4, 4, cowWhite, 10, 811);
    skinAllSidesBand(buf, S.COW, [0, 16, 4, 12, 4], 10, 2, [44, 38, 36], 8, 812);

    // 9: SHEEP (peach face, dark wool cap, shorn cream body & legs)
    var sheepSkin = [226, 186, 158];
    var sheepCream = [228, 224, 212];
    skinRect(buf, S.SHEEP, 0, 0, 64, 64, sheepCream, 14, 901);
    skinBox(buf, S.SHEEP, [0, 0, 6, 6, 8], sheepSkin, { noise: 12, seed: 902 });
    skinFaceRect(buf, S.SHEEP, [0, 0, 6, 6, 8], 'top', 0, 0, 6, 8, [238, 236, 228], 16, 903);
    skinFacePattern(buf, S.SHEEP, [0, 0, 6, 6, 8], 'front', [
      'CCCCCC',
      '......',
      'KW..WK',
      '......',
      '..PP..',
      '..NN..'
    ], { C: [238, 236, 228], K: [24, 24, 28], W: [248, 248, 252], P: [236, 166, 164], N: [198, 128, 126] });
    skinBox(buf, S.SHEEP, [0, 32, 8, 6, 16], sheepCream, { noise: 16, seed: 904 });
    skinBox(buf, S.SHEEP, [0, 16, 4, 12, 4], sheepSkin, { noise: 12, seed: 905 });
    skinAllSidesBand(buf, S.SHEEP, [0, 16, 4, 12, 4], 0, 4, sheepCream, 14, 906);
    skinAllSidesBand(buf, S.SHEEP, [0, 16, 4, 12, 4], 10, 2, [74, 68, 66], 8, 907);

    // 10: SHEEP_WOOL (fluffy woven wool coat layer; transparent on front of face so sheep face shows!)
    skinBox(buf, S.SHEEP_WOOL, [0, 0, 6, 6, 8], [244, 242, 234], { noise: 22, seed: 1001 });
    skinFaceRect(buf, S.SHEEP_WOOL, [0, 0, 6, 6, 8], 'front', 0, 1, 6, 5, [0, 0, 0, 0], 0, 1, 0);
    skinBox(buf, S.SHEEP_WOOL, [0, 32, 8, 6, 16], [244, 242, 234], { noise: 24, borderCol: [224, 220, 210], seed: 1002 });
    skinBox(buf, S.SHEEP_WOOL, [0, 16, 4, 12, 4], [242, 240, 232], { noise: 20, seed: 1003 });
    skinAllSidesBand(buf, S.SHEEP_WOOL, [0, 16, 4, 12, 4], 6, 6, [0, 0, 0, 0], 0, 1, 0);

    // 11: CHICKEN (crisp white feathers, golden beak, red wattle, orange legs)
    var chickW = [246, 246, 244];
    skinBox(buf, S.CHICKEN, [0, 0, 4, 6, 3], chickW, { noise: 12, seed: 1101 });
    skinFacePattern(buf, S.CHICKEN, [0, 0, 4, 6, 3], 'front', [
      '....',
      '....',
      'K..K',
      '....',
      '....',
      '....'
    ], { K: [18, 18, 22] });
    skinBox(buf, S.CHICKEN, [14, 0, 4, 2, 2], [232, 182, 48], { noise: 10, seed: 1102 });
    skinBox(buf, S.CHICKEN, [14, 4, 2, 2, 2], [212, 36, 36], { noise: 10, seed: 1103 });
    skinBox(buf, S.CHICKEN, [0, 9, 6, 6, 8], chickW, { noise: 14, bottomCol: [218, 216, 212], seed: 1104 });
    skinBox(buf, S.CHICKEN, [28, 13, 1, 4, 6], [232, 232, 228], { noise: 14, borderCol: [208, 206, 202], seed: 1105 });
    skinBox(buf, S.CHICKEN, [26, 0, 3, 5, 3], [224, 170, 48], { noise: 10, seed: 1106 });

    // 12: WOLF & 13: WOLF_TAME (ash-gray fur + dark dorsal mane; tame adds bright red collar!)
    var wolfFur = [214, 212, 206];
    var wolfDark = [138, 134, 130];
    skinBox(buf, S.WOLF, [0, 0, 6, 6, 4], wolfFur, { noise: 16, seed: 1201 });
    skinFacePattern(buf, S.WOLF, [0, 0, 6, 6, 4], 'front', [
      'DDDDDD',
      '.DDDD.',
      'WK..KW',
      '......',
      '......',
      '......'
    ], { D: wolfDark, W: [248, 248, 250], K: [28, 24, 24] });
    skinBox(buf, S.WOLF, [16, 14, 2, 2, 1], wolfDark, { noise: 12, seed: 1202 });
    skinBox(buf, S.WOLF, [0, 10, 3, 3, 4], [198, 194, 186], { noise: 10, seed: 1203 });
    skinFaceRect(buf, S.WOLF, [0, 10, 3, 3, 4], 'front', 1, 0, 1, 1, [26, 24, 26], 0, 1204);
    skinBox(buf, S.WOLF, [21, 0, 8, 6, 7], wolfDark, { noise: 18, seed: 1205 });
    skinBox(buf, S.WOLF, [18, 14, 6, 6, 9], wolfFur, { noise: 16, topCol: wolfDark, seed: 1206 });
    skinBox(buf, S.WOLF, [0, 18, 2, 8, 2], wolfFur, { noise: 12, seed: 1207 });
    skinBox(buf, S.WOLF, [9, 18, 2, 8, 2], wolfDark, { noise: 14, seed: 1208 });
    // Copy to WOLF_TAME and add vivid red collar + golden tag
    skinCopyLayer(buf, S.WOLF, S.WOLF_TAME);
    skinFacePattern(buf, S.WOLF_TAME, [0, 0, 6, 6, 4], 'front', [
      'DDDDDD',
      '.DDDD.',
      'WB..BW'
    ], { D: wolfDark, W: [250, 250, 252], B: [48, 36, 28] });

    // 14: HORSE (chestnut coat, white forehead blaze, dark mane & tail, hooves)
    var horseCoat = [142, 82, 42];
    var horseMane = [46, 28, 18];
    skinRect(buf, S.HORSE, 0, 0, 64, 64, horseCoat, 16, 1401);
    skinBox(buf, S.HORSE, [0, 0, 10, 10, 16], horseCoat, { noise: 18, seed: 1402 });
    skinBox(buf, S.HORSE, [0, 28, 4, 12, 6], horseCoat, { noise: 16, backCol: horseMane, seed: 1403 });
    skinBox(buf, S.HORSE, [20, 28, 6, 5, 8], horseCoat, { noise: 14, seed: 1404 });
    skinFaceRect(buf, S.HORSE, [20, 28, 6, 5, 8], 'top', 2, 1, 2, 6, [242, 238, 230], 8, 1405);
    skinFaceRect(buf, S.HORSE, [20, 28, 6, 5, 8], 'front', 2, 0, 2, 4, [242, 238, 230], 8, 1406);
    skinFaceRect(buf, S.HORSE, [20, 28, 6, 5, 8], 'left', 2, 1, 2, 2, [24, 20, 20], 0, 1407);
    skinFaceRect(buf, S.HORSE, [20, 28, 6, 5, 8], 'right', 4, 1, 2, 2, [24, 20, 20], 0, 1408);
    skinBox(buf, S.HORSE, [0, 46, 4, 4, 4], [116, 72, 46], { noise: 12, seed: 1415 });
    skinFacePattern(buf, S.HORSE, [0, 46, 4, 4, 4], 'front', [
      '.WW.',
      'N..N',
      '....',
      '....'
    ], { W: [240, 236, 228], N: [42, 28, 24] });
    skinBox(buf, S.HORSE, [54, 0, 2, 3, 1], horseCoat, { noise: 10, seed: 1409 });
    skinBox(buf, S.HORSE, [48, 28, 4, 14, 4], horseCoat, { noise: 14, seed: 1410 });
    skinAllSidesBand(buf, S.HORSE, [48, 28, 4, 14, 4], 9, 2, [236, 232, 224], 8, 1411);
    skinAllSidesBand(buf, S.HORSE, [48, 28, 4, 14, 4], 11, 3, [38, 34, 32], 8, 1412);
    skinBox(buf, S.HORSE, [32, 44, 3, 12, 3], horseMane, { noise: 14, seed: 1413 });
    skinBox(buf, S.HORSE, [20, 44, 2, 12, 2], horseMane, { noise: 14, seed: 1414 });

    // 15: RABBIT (speckled warm brown fur, pink nose & inner ears, fluffy white tail)
    var rabFur = [166, 128, 86];
    skinBox(buf, S.RABBIT, [0, 0, 6, 5, 9], rabFur, { noise: 18, bottomCol: [232, 222, 204], seed: 1501 });
    skinBox(buf, S.RABBIT, [32, 0, 5, 4, 5], rabFur, { noise: 16, seed: 1502 });
    skinFacePattern(buf, S.RABBIT, [32, 0, 5, 4, 5], 'front', [
      '.....',
      'K...K',
      '..P..',
      '.WWW.'
    ], { K: [24, 18, 18], P: [232, 138, 146], W: [236, 228, 214] });
    skinBox(buf, S.RABBIT, [52, 0, 2, 5, 1], rabFur, { noise: 12, frontCol: [228, 164, 164], seed: 1503 });
    skinBox(buf, S.RABBIT, [32, 9, 1, 1, 1], [236, 134, 144], { noise: 0, seed: 1504 });
    skinBox(buf, S.RABBIT, [16, 15, 2, 4, 5], rabFur, { noise: 14, seed: 1505 });
    skinBox(buf, S.RABBIT, [8, 15, 2, 7, 2], rabFur, { noise: 14, seed: 1506 });
    skinBox(buf, S.RABBIT, [52, 6, 3, 3, 2], [242, 238, 230], { noise: 14, seed: 1507 });

    // 16: SQUID (deep ocean indigo body, pale eyes, 8 tentacles)
    var squidCol = [48, 72, 108];
    skinBox(buf, S.SQUID, [0, 0, 12, 16, 12], squidCol, { noise: 22, seed: 1601 });
    skinFaceRect(buf, S.SQUID, [0, 0, 12, 16, 12], 'front', 2, 9, 3, 3, [238, 236, 224], 4, 1602);
    skinFaceRect(buf, S.SQUID, [0, 0, 12, 16, 12], 'front', 7, 9, 3, 3, [238, 236, 224], 4, 1603);
    skinFaceRect(buf, S.SQUID, [0, 0, 12, 16, 12], 'front', 3, 10, 1, 2, [18, 22, 32], 0, 1604);
    skinFaceRect(buf, S.SQUID, [0, 0, 12, 16, 12], 'front', 8, 10, 1, 2, [18, 22, 32], 0, 1605);
    skinBox(buf, S.SQUID, [48, 0, 2, 18, 2], [42, 64, 96], { noise: 18, seed: 1606 });

    // 17: VILLAGER (classic unibrow, green eyes, big nose, brown robes & emerald buckle)
    var vilSkin = [194, 146, 118];
    var vilRobe = [118, 74, 44];
    skinBox(buf, S.VILLAGER, [0, 0, 8, 10, 8], vilSkin, { noise: 14, seed: 1701 });
    skinFacePattern(buf, S.VILLAGER, [0, 0, 8, 10, 8], 'front', [
      '........',
      '........',
      '........',
      '.BBBBBB.',
      '.WE..EW.',
      '........',
      '........',
      '..MMMM..',
      '........',
      '........'
    ], { B: [78, 52, 34], W: [246, 246, 248], E: [46, 148, 56], M: [142, 86, 68] });
    skinBox(buf, S.VILLAGER, [24, 0, 2, 4, 2], [182, 132, 104], { noise: 10, seed: 1702 });
    skinBox(buf, S.VILLAGER, [16, 20, 8, 12, 6], vilRobe, { noise: 16, seed: 1703 });
    skinAllSidesBand(buf, S.VILLAGER, [16, 20, 8, 12, 6], 6, 2, [74, 46, 26], 8, 1704);
    skinFaceRect(buf, S.VILLAGER, [16, 20, 8, 12, 6], 'front', 3, 6, 2, 2, [36, 204, 88], 6, 1705);
    skinBox(buf, S.VILLAGER, [40, 38, 8, 4, 4], shade(vilRobe, 0.92), { noise: 14, seed: 1706 });
    skinBox(buf, S.VILLAGER, [44, 22, 4, 8, 4], vilRobe, { noise: 14, seed: 1707 });
    skinBox(buf, S.VILLAGER, [0, 22, 4, 12, 4], [84, 54, 34], { noise: 12, seed: 1708 });

    // 18: IRON_GOLEM (wrought iron plates, glowing amber-red eyes, moss vines)
    var golemIron = [204, 200, 194];
    var golemMoss = [58, 118, 46];
    skinBox(buf, S.IRON_GOLEM, [0, 0, 8, 10, 8], golemIron, { noise: 16, borderCol: [148, 144, 138], seed: 1801 });
    skinFacePattern(buf, S.IRON_GOLEM, [0, 0, 8, 10, 8], 'front', [
      '..GG....',
      '........',
      '........',
      '.DDDDDD.',
      '.KR..RK.',
      '........',
      '........',
      '..DDDD..',
      '........',
      '........'
    ], { G: golemMoss, D: [122, 118, 114], K: [24, 18, 18], R: [224, 58, 42] });
    skinBox(buf, S.IRON_GOLEM, [24, 0, 2, 4, 2], [186, 182, 176], { noise: 12, seed: 1802 });
    skinBox(buf, S.IRON_GOLEM, [0, 20, 14, 12, 10], golemIron, { noise: 18, borderCol: [142, 138, 132], seed: 1803 });
    // Climbing moss vines across Iron Golem chest
    skinFacePattern(buf, S.IRON_GOLEM, [0, 20, 14, 12, 10], 'front', [
      '..GGG.........',
      '...GGG........',
      '....GG..GG....',
      '.....GGGG.....',
      '......GG......',
      '.....GG.......',
      '....GG........'
    ], { G: golemMoss });
    skinBox(buf, S.IRON_GOLEM, [0, 44, 9, 5, 6], [176, 172, 166], { noise: 14, seed: 1804 });
    skinBox(buf, S.IRON_GOLEM, [40, 0, 4, 24, 6], golemIron, { noise: 16, borderCol: [146, 142, 136], seed: 1805 });
    skinFaceRect(buf, S.IRON_GOLEM, [40, 0, 4, 24, 6], 'front', 1, 2, 2, 6, golemMoss, 14, 1806);
    skinBox(buf, S.IRON_GOLEM, [38, 42, 6, 16, 5], [188, 184, 178], { noise: 16, borderCol: [138, 134, 128], seed: 1807 });

    // 19: ZOMBIE (olive undead skin, hollow dark eyes, tattered teal shirt & indigo pants)
    paintBipedBase(buf, S.ZOMBIE, {
      skin: [98, 142, 74],
      hair: [64, 98, 48],
      shirt: [28, 134, 136],
      pants: [58, 62, 124],
      shoes: [66, 66, 72],
      sleeveH: 4,
      faceArt: [
        'DDDDDDDD',
        'DD....DD',
        '........',
        '.KK..KK.',
        '.KK..KK.',
        '...DD...',
        '..DDDD..',
        '........'
      ],
      facePal: { D: [62, 94, 46], K: [20, 28, 18] }
    });

    // 20: SKELETON (bleached bone skull, dark eye sockets, ribcage torso, slim bone limbs)
    var boneCol = [218, 218, 212];
    paintBipedBase(buf, S.SKELETON, {
      skin: boneCol,
      shirt: [188, 188, 182],
      sleeve: boneCol,
      pants: boneCol,
      shoes: [182, 182, 176],
      sleeveH: 0,
      shoeH: 1,
      faceArt: [
        '........',
        '........',
        '........',
        '.KK..KK.',
        '.KK..KK.',
        '...KK...',
        '.KDKDKD.',
        '........'
      ],
      facePal: { K: [24, 24, 28], D: [122, 122, 124] },
      torsoArt: [
        'BBBBBBBB',
        'BKKBBKKB',
        'BBBBBBBB',
        'BKKBBKKB',
        'BBBBBBBB',
        'BKKBBKKB',
        'BBBBBBBB',
        '..KBBK..',
        '..KBBK..',
        'BBBBBBBB',
        '..BBBB..',
        '........'
      ],
      torsoPal: { B: boneCol, K: [52, 52, 56] }
    });
    // Also ensure slim [2x12x2] limb UVs are crisp bone
    skinBox(buf, S.SKELETON, [0, 16, 2, 12, 2], boneCol, { noise: 12, seed: 2011 });
    skinBox(buf, S.SKELETON, [40, 16, 2, 12, 2], boneCol, { noise: 12, seed: 2012 });

    // 21: SPIDER (charcoal carapace, banded abdomen/legs, 8 glowing crimson eyes!)
    var spidDark = [38, 34, 40];
    skinBox(buf, S.SPIDER, [32, 4, 8, 8, 8], spidDark, { noise: 16, seed: 2101 });
    skinFacePattern(buf, S.SPIDER, [32, 4, 8, 8, 8], 'front', [
      '........',
      '........',
      '.R.RR.R.',
      'RHRRRHRR',
      '..R..R..',
      '.KK..KK.',
      '.K....K.',
      '........'
    ], { R: [232, 22, 28], H: [255, 134, 128], K: [18, 16, 20] });
    skinBox(buf, S.SPIDER, [0, 0, 6, 6, 6], [46, 40, 46], { noise: 16, seed: 2102 });
    skinBox(buf, S.SPIDER, [0, 12, 10, 8, 12], [42, 36, 42], { noise: 18, seed: 2103 });
    skinFaceRect(buf, S.SPIDER, [0, 12, 10, 8, 12], 'top', 2, 3, 6, 2, [68, 52, 54], 12, 2104);
    skinFaceRect(buf, S.SPIDER, [0, 12, 10, 8, 12], 'top', 2, 7, 6, 2, [68, 52, 54], 12, 2105);
    skinBox(buf, S.SPIDER, [18, 0, 16, 2, 2], [44, 38, 42], { noise: 16, seed: 2106 });

    // 22: CREEPER (iconic speckled green camo + unmistakable black frown face!)
    function paintCreeperBox(uvBox, seed) {
      var faces = ['top', 'bottom', 'right', 'front', 'left', 'back'];
      var greens = [[72, 166, 62], [116, 198, 94], [48, 124, 44], [156, 216, 140], [88, 178, 74]];
      for (var fi = 0; fi < faces.length; fi++) {
        var f = boxFaceOrigin(uvBox, faces[fi]);
        for (var dy = 0; dy < f[3]; dy++) {
          for (var dx = 0; dx < f[2]; dx++) {
            var idx = Math.floor(hash2D(f[0] + dx, f[1] + dy, seed + fi * 13) * greens.length);
            var gCol = greens[idx];
            skinPx(buf, S.CREEPER, f[0] + dx, f[1] + dy, gCol[0], gCol[1], gCol[2], 255);
          }
        }
      }
    }
    paintCreeperBox([0, 0, 8, 8, 8], 2201);
    paintCreeperBox([16, 16, 8, 12, 4], 2202);
    paintCreeperBox([0, 16, 4, 6, 4], 2203);
    skinFacePattern(buf, S.CREEPER, [0, 0, 8, 8, 8], 'front', [
      '........',
      '........',
      '.KK..KK.',
      '.KK..KK.',
      '...KK...',
      '..KKKK..',
      '..KKKK..',
      '..K..K..'
    ], { K: [14, 18, 14] });
    skinAllSidesBand(buf, S.CREEPER, [0, 16, 4, 6, 4], 5, 1, [32, 42, 32], 8, 2204);

    // 23: ENDERMAN (pitch obsidian-black + luminous magenta-purple eyes!)
    var enderBlack = [20, 18, 24];
    paintBipedBase(buf, S.ENDERMAN, {
      skin: enderBlack,
      shirt: [18, 16, 22],
      pants: [18, 16, 22],
      shoes: [16, 14, 20],
      sleeveH: 0,
      shoeH: 0,
      faceArt: [
        '........',
        '........',
        '........',
        '........',
        'LPL..LPL',
        '........',
        '........',
        '........'
      ],
      facePal: { L: [244, 186, 255], P: [192, 46, 255] }
    });
    skinBox(buf, S.ENDERMAN, [56, 0, 2, 30, 2], enderBlack, { noise: 10, seed: 2305 });

    // 24: SLIME (translucent outer lime gel + opaque inner green core w/ cute dark eyes)
    skinBox(buf, S.SLIME, [0, 0, 8, 8, 8], [108, 208, 82], { noise: 16, alpha: 148, borderCol: [148, 232, 118, 176], seed: 2401 });
    skinBox(buf, S.SLIME, [0, 16, 6, 6, 6], [84, 182, 62], { noise: 14, seed: 2402 });
    skinFacePattern(buf, S.SLIME, [0, 16, 6, 6, 6], 'front', [
      '......',
      '.K..K.',
      '.K..K.',
      '......',
      '...K..',
      '......'
    ], { K: [26, 64, 22] });
    skinBox(buf, S.SLIME, [32, 0, 2, 2, 2], [26, 64, 22], { noise: 6, seed: 2403 });

    // 25: WITCH (pale villager + wart, violet eyes, purple robes, pointed black hat!)
    var witchSkin = [184, 174, 152];
    var witchRobe = [84, 36, 118];
    skinBox(buf, S.WITCH, [0, 0, 8, 10, 8], witchSkin, { noise: 14, seed: 2501 });
    skinFacePattern(buf, S.WITCH, [0, 0, 8, 10, 8], 'front', [
      '........',
      '........',
      '........',
      '.KKKKKK.',
      '.WP..PW.',
      '........',
      '........',
      '..MMMM..',
      '........',
      '........'
    ], { K: [42, 32, 48], W: [244, 242, 248], P: [152, 42, 198], M: [112, 72, 86] });
    skinBox(buf, S.WITCH, [24, 0, 2, 4, 2], [172, 162, 140], { noise: 10, seed: 2502 });
    skinFaceRect(buf, S.WITCH, [24, 0, 2, 4, 2], 'front', 1, 2, 1, 1, [94, 128, 62], 0, 2503); // classic witch wart
    skinBox(buf, S.WITCH, [16, 20, 8, 12, 6], witchRobe, { noise: 16, seed: 2504 });
    skinFaceRect(buf, S.WITCH, [16, 20, 8, 12, 6], 'front', 3, 2, 2, 10, [48, 128, 62], 10, 2505);
    skinBox(buf, S.WITCH, [40, 38, 8, 4, 4], shade(witchRobe, 0.90), { noise: 14, seed: 2506 });
    skinBox(buf, S.WITCH, [44, 22, 4, 8, 4], witchRobe, { noise: 14, seed: 2507 });
    skinBox(buf, S.WITCH, [0, 22, 4, 12, 4], [52, 28, 72], { noise: 12, seed: 2508 });
    // Witch hat tiers (black felt + green band + silver buckle; zero UV overlap)
    skinBox(buf, S.WITCH, [0, 44, 10, 2, 10], [26, 24, 30], { noise: 10, seed: 2509 });
    skinBox(buf, S.WITCH, [36, 0, 7, 4, 7], [28, 26, 34], { noise: 10, seed: 2510 });
    skinAllSidesBand(buf, S.WITCH, [36, 0, 7, 4, 7], 2, 2, [58, 134, 52], 8, 2511);
    skinFaceRect(buf, S.WITCH, [36, 0, 7, 4, 7], 'front', 2, 2, 3, 2, [218, 214, 204], 4, 2512);
    skinBox(buf, S.WITCH, [44, 12, 4, 4, 4], [24, 22, 28], { noise: 10, seed: 2513 });

    // 26: GHAST & 27: GHAST_SHOOTING (pale ghostly cube + crying face / fiery shooting face)
    var ghastW = [242, 242, 244];
    skinBox(buf, S.GHAST, [0, 0, 16, 16, 16], ghastW, { noise: 12, bottomCol: [204, 204, 210], seed: 2601 });
    skinFacePattern(buf, S.GHAST, [0, 0, 16, 16, 16], 'front', [
      '................',
      '................',
      '................',
      '................',
      '................',
      '..KKKK....KKKK..',
      '..TKKT....TKKT..',
      '..T..T....T..T..',
      '..T..T.KK.T..T..',
      '......KDDK......',
      '......KDDK......',
      '.......KK.......',
      '................',
      '................',
      '................',
      '................'
    ], { K: [42, 40, 46], D: [78, 74, 82], T: [176, 188, 202] });
    skinBox(buf, S.GHAST, [0, 36, 2, 12, 2], [228, 228, 232], { noise: 10, seed: 2602 });
    // GHAST_SHOOTING (blazing crimson eyes & open fiery mouth!)
    skinCopyLayer(buf, S.GHAST, S.GHAST_SHOOTING);
    skinFacePattern(buf, S.GHAST_SHOOTING, [0, 0, 16, 16, 16], 'front', [
      '................',
      '................',
      '................',
      '................',
      '..RRRR....RRRR..',
      '.RYYYYR..RYYYYR.',
      '..RRRR....RRRR..',
      '................',
      '.....RRRRRR.....',
      '....RROYYORR....',
      '....RROYYORR....',
      '....RROOOORR....',
      '.....RRRRRR.....',
      '................',
      '................',
      '................'
    ], { R: [212, 34, 24], O: [255, 118, 28], Y: [255, 224, 86] });

    // 28: ZOMBIFIED_PIGLIN (half-pink pig / half-rotten-green zombie + exposed skull & loincloth)
    paintBipedBase(buf, S.ZOMBIFIED_PIGLIN, {
      skin: [228, 152, 152],
      shirt: [218, 146, 146],
      belt: [104, 66, 36],
      buckle: [236, 196, 56],
      pants: [98, 62, 34],
      shoes: [188, 122, 122],
      sleeveH: 0,
      shoeH: 4,
      faceArt: [
        '....GGGG',
        '...GGGGG',
        '....GGGG',
        'KW..GWKG',
        '....BBBB',
        '..PPBKKB',
        '..PNBBBB',
        '....GGBB'
      ],
      facePal: {
        G: [88, 134, 62], K: [24, 22, 24], W: [248, 248, 250],
        P: [214, 126, 130], N: [92, 42, 46], B: [222, 218, 204]
      }
    });
    // Rotten green patches on torso & arms
    skinFaceRect(buf, S.ZOMBIFIED_PIGLIN, [16, 16, 8, 12, 4], 'front', 4, 1, 3, 5, [88, 134, 62], 14, 2805);
    skinFaceRect(buf, S.ZOMBIFIED_PIGLIN, [16, 16, 8, 12, 4], 'front', 1, 5, 2, 3, [218, 214, 198], 10, 2806);
    skinAllSidesBand(buf, S.ZOMBIFIED_PIGLIN, [40, 16, 4, 12, 4], 2, 4, [88, 134, 62], 14, 2807);

    // 29: BLAZE (fiery molten golden head + smoky brow + glowing eyes + incandescent rods)
    skinBox(buf, S.BLAZE, [0, 0, 8, 8, 8], [234, 154, 28], { noise: 20, topCol: [142, 74, 18], seed: 2901 });
    skinFacePattern(buf, S.BLAZE, [0, 0, 8, 8, 8], 'front', [
      'SSSSSSSS',
      'SSDDDDSS',
      'SD....DS',
      'DWW..WWD',
      '........',
      '..OOOO..',
      '.OYYYYO.',
      '........'
    ], {
      S: [78, 42, 18], D: [132, 62, 18], W: [255, 252, 204],
      O: [246, 118, 22], Y: [255, 224, 78]
    });
    skinBox(buf, S.BLAZE, [0, 16, 2, 8, 2], [255, 212, 54], { noise: 14, topCol: [255, 252, 192], bottomCol: [212, 92, 18], seed: 2902 });

    // 30: MAGMA_CUBE (volcanic charred basalt crust + glowing molten orange core & eyes)
    skinBox(buf, S.MAGMA_CUBE, [0, 0, 8, 2, 8], [46, 26, 24], { noise: 16, borderCol: [186, 62, 18], seed: 3001 });
    skinFacePattern(buf, S.MAGMA_CUBE, [0, 0, 8, 2, 8], 'front', [
      '.OY..YO.',
      '..O..O..'
    ], { O: [242, 108, 18], Y: [255, 232, 78] });
    skinBox(buf, S.MAGMA_CUBE, [0, 16, 4, 4, 4], [255, 164, 28], { noise: 18, topCol: [255, 244, 138], seed: 3002 });

    // 31: ENDER_DRAGON (obsidian scales, metallic dorsal ridges, blazing magenta eyes, winged membrane)
    var dragObs = [28, 26, 34];
    var dragRidge = [94, 92, 108];
    skinRect(buf, S.ENDER_DRAGON, 0, 0, 64, 64, dragObs, 12, 3101);
    skinBox(buf, S.ENDER_DRAGON, [0, 0, 12, 12, 12], dragObs, { noise: 14, borderCol: [46, 44, 56], seed: 3102 });
    // Blazing magenta-purple dragon eyes on front of head
    skinFacePattern(buf, S.ENDER_DRAGON, [0, 0, 12, 12, 12], 'front', [
      '....RRRR....',
      '....RRRR....',
      '............',
      '............',
      '.PWP....PWP.',
      '.PWP....PWP.',
      '............',
      '............',
      '............',
      '............',
      '............',
      '............'
    ], { R: dragRidge, P: [212, 54, 255], W: [252, 206, 255] });
    skinBox(buf, S.ENDER_DRAGON, [0, 24, 8, 6, 8], [34, 32, 42], { noise: 12, seed: 3103 });
    skinFaceRect(buf, S.ENDER_DRAGON, [0, 24, 8, 6, 8], 'top', 1, 1, 2, 2, [14, 12, 18], 0, 3104);
    skinFaceRect(buf, S.ENDER_DRAGON, [0, 24, 8, 6, 8], 'top', 5, 1, 2, 2, [14, 12, 18], 0, 3105);
    skinBox(buf, S.ENDER_DRAGON, [32, 24, 8, 3, 8], [42, 38, 52], { noise: 12, seed: 3106 });
    skinBox(buf, S.ENDER_DRAGON, [0, 38, 10, 10, 10], dragObs, { noise: 16, topCol: [48, 46, 58], seed: 3107 });
    skinFaceRect(buf, S.ENDER_DRAGON, [0, 38, 10, 10, 10], 'top', 3, 0, 4, 10, dragRidge, 10, 3108);
    skinBox(buf, S.ENDER_DRAGON, [40, 0, 6, 6, 6], [34, 32, 42], { noise: 12, topCol: dragRidge, seed: 3109 });
    skinBox(buf, S.ENDER_DRAGON, [42, 38, 8, 2, 2], [58, 56, 68], { noise: 10, seed: 3110 });
    skinBox(buf, S.ENDER_DRAGON, [42, 44, 6, 2, 4], [44, 30, 56], { noise: 14, alpha: 218, borderCol: [24, 18, 32, 240], seed: 3111 });

    // 32: OAK_BOAT (warm horizontal oak planks, dark seams, wooden paddles)
    var boatOak = [166, 128, 76];
    skinBox(buf, S.OAK_BOAT, [0, 0, 16, 4, 12], boatOak, { noise: 16, borderCol: [108, 78, 42], seed: 3201 });
    skinBox(buf, S.OAK_BOAT, [0, 18, 20, 6, 2], [178, 138, 84], { noise: 16, borderCol: [104, 74, 38], seed: 3202 });
    skinBox(buf, S.OAK_BOAT, [0, 32, 12, 2, 2], [148, 110, 62], { noise: 12, seed: 3203 });

    // 33: END_CRYSTAL (translucent glass outer cube + blazing purple arcane rune core)
    skinBox(buf, S.END_CRYSTAL, [0, 0, 12, 12, 12], [228, 212, 255], {
      noise: 10, alpha: 56, borderCol: [244, 232, 255, 214], seed: 3301
    });
    skinBox(buf, S.END_CRYSTAL, [0, 26, 8, 8, 8], [204, 54, 248], {
      noise: 20, borderCol: [255, 198, 255], seed: 3302
    });
    skinFaceRect(buf, S.END_CRYSTAL, [0, 26, 8, 8, 8], 'front', 2, 2, 4, 4, [252, 212, 255], 12, 3303);

    // 34: SHIELD (oak plank shield plate with heavy iron border & central iron boss + handle)
    skinBox(buf, S.SHIELD, [0, 0, 12, 22, 1], [166, 126, 72], {
      noise: 16, borderCol: [176, 182, 192], seed: 3401
    });
    skinFaceRect(buf, S.SHIELD, [0, 0, 12, 22, 1], 'front', 1, 1, 10, 1, [196, 202, 212], 8, 3402);
    skinFaceRect(buf, S.SHIELD, [0, 0, 12, 22, 1], 'front', 1, 20, 10, 1, [132, 138, 148], 8, 3403);
    skinFaceRect(buf, S.SHIELD, [0, 0, 12, 22, 1], 'front', 4, 8, 4, 4, [188, 194, 204], 10, 3404);
    skinBox(buf, S.SHIELD, [28, 0, 2, 6, 6], [116, 82, 44], { noise: 12, seed: 3405 });

    // 35: ENCHANT_BOOK (crimson leather cover with gold filigree + cream parchment pages)
    skinBox(buf, S.ENCHANT_BOOK, [0, 0, 6, 10, 1], [148, 32, 38], {
      noise: 14, borderCol: [232, 190, 56], seed: 3501
    });
    skinBox(buf, S.ENCHANT_BOOK, [14, 0, 2, 10, 1], [126, 26, 32], {
      noise: 10, borderCol: [224, 180, 52], seed: 3502
    });
    skinBox(buf, S.ENCHANT_BOOK, [20, 0, 5, 8, 2], [238, 226, 194], {
      noise: 12, borderCol: [204, 188, 152], seed: 3503
    });
    skinFaceRect(buf, S.ENCHANT_BOOK, [20, 0, 5, 8, 2], 'front', 1, 2, 3, 1, [96, 78, 58], 0, 3504);
    skinFaceRect(buf, S.ENCHANT_BOOK, [20, 0, 5, 8, 2], 'front', 1, 4, 3, 1, [96, 78, 58], 0, 3505);

    // =========================================================================
    // Wave 2 Skins (36..43) — OpenVoxel v3 Expansion
    // =========================================================================

    // 36: WITHER_SKELETON (charred charcoal-black skeleton, same humanoid UV layout as SKELETON)
    var wBone = [46, 46, 52];
    paintBipedBase(buf, S.WITHER_SKELETON, {
      skin: wBone,
      shirt: [34, 34, 40],
      sleeve: wBone,
      pants: wBone,
      shoes: [28, 28, 34],
      sleeveH: 0,
      shoeH: 1,
      faceArt: [
        '........',
        '........',
        '.LLLLLL.',
        '.KK..KK.',
        '.KE..EK.',
        '...KK...',
        '.KDKDKD.',
        '........'
      ],
      facePal: { K: [14, 14, 18], E: [76, 78, 88], D: [28, 28, 34], L: [64, 64, 72] },
      torsoArt: [
        'BBBBBBBB',
        'BKKBBKKB',
        'BBBBBBBB',
        'BKKBBKKB',
        'BBBBBBBB',
        'BKKBBKKB',
        'BBBBBBBB',
        '..KBBK..',
        '..KBBK..',
        'BBBBBBBB',
        '..BBBB..',
        '........'
      ],
      torsoPal: { B: wBone, K: [16, 16, 20] }
    });
    skinBox(buf, S.WITHER_SKELETON, [0, 16, 2, 12, 2], wBone, { noise: 12, seed: 3611 });
    skinBox(buf, S.WITHER_SKELETON, [40, 16, 2, 12, 2], wBone, { noise: 12, seed: 3612 });

    // 37: WITHER (3-headed obsidian boss: Center Head, Side Heads, Upper Spine, Ribcage Spine, Rib Bars, Tail)
    var witherDark = [34, 34, 40];
    var witherBone = [56, 56, 66];
    // Center Head [0, 0, 8, 8, 8]
    skinBox(buf, S.WITHER, [0, 0, 8, 8, 8], witherDark, { noise: 14, borderCol: [22, 22, 28], seed: 3701 });
    skinFacePattern(buf, S.WITHER, [0, 0, 8, 8, 8], 'front', [
      '........',
      '.BBBBBB.',
      '.K....K.',
      '.GE..EG.',
      '...KK...',
      '.KBBBBK.',
      '.BKBKBK.',
      '..KKKK..'
    ], { B: witherBone, K: [14, 14, 18], G: [164, 212, 244], E: [236, 250, 255] });
    // Side Heads [32, 0, 6, 6, 6]
    skinBox(buf, S.WITHER, [32, 0, 6, 6, 6], witherDark, { noise: 14, borderCol: [22, 22, 28], seed: 3702 });
    skinFacePattern(buf, S.WITHER, [32, 0, 6, 6, 6], 'front', [
      '.BBBB.',
      '.K..K.',
      '.E..E.',
      '..KK..',
      '.KBKK.',
      '.KKKK.'
    ], { B: witherBone, K: [14, 14, 18], E: [224, 244, 255] });
    // Upper Spine [0, 16, 20, 3, 3]
    skinBox(buf, S.WITHER, [0, 16, 20, 3, 3], witherBone, { noise: 14, borderCol: [22, 22, 28], seed: 3703 });
    // Ribcage Spine [0, 22, 3, 10, 3]
    skinBox(buf, S.WITHER, [0, 22, 3, 10, 3], witherDark, { noise: 12, borderCol: [58, 58, 68], seed: 3704 });
    // Rib Bars [24, 22, 11, 2, 2]
    skinBox(buf, S.WITHER, [24, 22, 11, 2, 2], witherBone, { noise: 12, borderCol: [26, 26, 32], seed: 3705 });
    // Tail [12, 22, 3, 6, 3]
    skinBox(buf, S.WITHER, [12, 22, 3, 6, 3], [44, 44, 52], { noise: 12, borderCol: [20, 20, 26], seed: 3706 });

    // 38: WITHER_ARMOR (translucent scrolling electric blue-white arcane energy shell)
    for (var way = 0; way < SKIN_SIZE; way++) {
      for (var wax = 0; wax < SKIN_SIZE; wax++) {
        var diag1 = Math.sin((wax * 0.42 + way * 0.36) + Math.sin(way * 0.24) * 1.8);
        var diag2 = Math.cos((wax * 0.28 - way * 0.52) + Math.cos(wax * 0.22) * 1.5);
        var arc = Math.abs(diag1 + diag2 * 0.65);
        var n38 = hash2D(wax, way, 3801);
        if (arc < 0.24) {
          skinPx(buf, S.WITHER_ARMOR, wax, way, 228, 248, 255, 208);
        } else if (arc < 0.52) {
          skinPx(buf, S.WITHER_ARMOR, wax, way, 104, 194, 255, 138);
        } else if (n38 > 0.86) {
          skinPx(buf, S.WITHER_ARMOR, wax, way, 168, 228, 255, 112);
        } else {
          skinPx(buf, S.WITHER_ARMOR, wax, way, 62, 128, 218, 42);
        }
      }
    }

    // 39: WITHER_SKULL (Black Skull [0,0,6,6,6] & Blue Charged Skull [24,0,6,6,6])
    skinBox(buf, S.WITHER_SKULL, [0, 0, 6, 6, 6], [34, 34, 40], { noise: 14, borderCol: [18, 18, 24], seed: 3901 });
    skinFacePattern(buf, S.WITHER_SKULL, [0, 0, 6, 6, 6], 'front', [
      '.BBBB.',
      '.K..K.',
      '.E..E.',
      '..KK..',
      '.KBBK.',
      '.KKKK.'
    ], { B: [62, 62, 72], K: [12, 12, 16], E: [224, 240, 255] });
    skinBox(buf, S.WITHER_SKULL, [24, 0, 6, 6, 6], [64, 146, 228], { noise: 18, borderCol: [148, 224, 255], seed: 3902 });
    skinFacePattern(buf, S.WITHER_SKULL, [24, 0, 6, 6, 6], 'front', [
      '.LLLL.',
      '.D..D.',
      '.W..W.',
      '..DD..',
      '.DLLD.',
      '.DDDD.'
    ], { L: [168, 234, 255], D: [24, 62, 124], W: [244, 252, 255] });

    // 40: MINECART (Bottom [0,10,20,16,2], Long Side [0,0,20,8,2], Short Side [0,28,16,8,2], Interior Floor [44,10,16,16,2])
    var cartIron = [118, 122, 130];
    var cartDark = [54, 58, 64];
    var cartRim = [178, 184, 194];
    // Bottom [0, 10, 20, 16, 2]
    skinBox(buf, S.MINECART, [0, 10, 20, 16, 2], [92, 96, 104], { noise: 14, borderCol: cartDark, seed: 4001 });
    // Long Side [0, 0, 20, 8, 2]
    skinBox(buf, S.MINECART, [0, 0, 20, 8, 2], cartIron, { noise: 14, borderCol: cartDark, topCol: cartRim, seed: 4002 });
    skinFaceRect(buf, S.MINECART, [0, 0, 20, 8, 2], 'front', 1, 1, 18, 1, cartRim, 6, 4003);
    skinFaceRect(buf, S.MINECART, [0, 0, 20, 8, 2], 'front', 2, 5, 2, 1, cartDark, 0, 4004);
    skinFaceRect(buf, S.MINECART, [0, 0, 20, 8, 2], 'front', 16, 5, 2, 1, cartDark, 0, 4005);
    skinFaceRect(buf, S.MINECART, [0, 0, 20, 8, 2], 'back', 1, 1, 18, 1, cartRim, 6, 4006);
    // Short Side [0, 28, 16, 8, 2]
    skinBox(buf, S.MINECART, [0, 28, 16, 8, 2], cartIron, { noise: 14, borderCol: cartDark, topCol: cartRim, seed: 4007 });
    skinFaceRect(buf, S.MINECART, [0, 28, 16, 8, 2], 'front', 1, 1, 14, 1, cartRim, 6, 4008);
    skinFaceRect(buf, S.MINECART, [0, 28, 16, 8, 2], 'back', 1, 1, 14, 1, cartRim, 6, 4009);
    // Interior Floor [24, 38, 16, 16, 2]
    skinBox(buf, S.MINECART, [24, 38, 16, 16, 2], [68, 72, 78], { noise: 12, borderCol: [42, 44, 50], seed: 4010 });
    skinFaceRect(buf, S.MINECART, [24, 38, 16, 16, 2], 'front', 2, 2, 12, 12, [58, 62, 68], 10, 4011);

    // 41: ELYTRA (Wing [22, 0, 10, 20, 2] mirrored left/right on player's back)
    var elytraUv = [22, 0, 10, 20, 2];
    skinBox(buf, S.ELYTRA, elytraUv, [138, 140, 160], {
      noise: 12, borderCol: [74, 76, 94], topCol: [188, 190, 212], seed: 4101
    });
    var elytraFaceArt = [
      'OOLLLLLLOO',
      'OLLLLMMMDO',
      'OLLMMMMMDO',
      'OLMMMMMMDO',
      'OLMMLLMMDO',
      'OLMMLMMMDO',
      'OLMMMMMMDO',
      'OLMMDDDDDO',
      'OLMMMMMMDO',
      'OLMMMMMMDO',
      'ODMMMMMMDO',
      'ODMMDDDDDO',
      'ODMMMMMMDO',
      'ODMMMMMMDO',
      '.ODMMMMDO.',
      '.ODMMMMDO.',
      '..ODMMDO..',
      '..ODMMDO..',
      '...ODDO...',
      '....OO....'
    ];
    var elytraFacePal = {
      O: [54, 56, 72], D: [92, 94, 114], M: [142, 144, 166], L: [194, 196, 218]
    };
    // Clear corners to transparent on front/back wing faces for tapered glider wing shape
    var eFaces = ['front', 'back'];
    for (var efi = 0; efi < eFaces.length; efi++) {
      var efOrig = boxFaceOrigin(elytraUv, eFaces[efi]);
      for (var ey = 0; ey < 20; ey++) {
        for (var ex = 0; ex < 10; ex++) {
          var ech = elytraFaceArt[ey].charAt(ex);
          if (ech === '.') {
            skinPx(buf, S.ELYTRA, efOrig[0] + ex, efOrig[1] + ey, 0, 0, 0, 0);
          } else {
            var ec = elytraFacePal[ech];
            var en = (hash2D(ex, ey, 4111 + efi * 17) - 0.5) * 10;
            skinPx(buf, S.ELYTRA, efOrig[0] + ex, efOrig[1] + ey, ec[0] + en, ec[1] + en, ec[2] + en, 255);
          }
        }
      }
    }

    // 42: BOBBER (Red/White fishing bobber [0,0,4,4,4], Hook [16,0,2,3,1])
    var bobUv = [0, 0, 4, 4, 4];
    skinBox(buf, S.BOBBER, bobUv, [242, 242, 246], { noise: 8, topCol: [224, 40, 40], bottomCol: [220, 224, 230], seed: 4201 });
    skinAllSidesBand(buf, S.BOBBER, bobUv, 0, 2, [218, 36, 38], 10, 4202);
    skinFaceRect(buf, S.BOBBER, bobUv, 'front', 1, 0, 1, 1, [255, 134, 134], 0, 4203);
    skinBox(buf, S.BOBBER, [16, 0, 2, 3, 1], [174, 180, 190], { noise: 8, borderCol: [88, 94, 104], seed: 4204 });

    // 43: EYE_OF_ENDER_ENTITY (Glowing teal-gold orb [0,0,6,6,6])
    var eyeUv = [0, 0, 6, 6, 6];
    skinBox(buf, S.EYE_OF_ENDER_ENTITY, eyeUv, [42, 168, 144], {
      noise: 16, borderCol: [18, 92, 82], topCol: [96, 224, 192], seed: 4301
    });
    var eyePattern = [
      '.GGGG.',
      'GLLHGG',
      'GLKKLG',
      'GLKKLG',
      'GGLLGG',
      '.GGGG.'
    ];
    var eyePal = {
      G: [34, 142, 124], L: [112, 242, 206], H: [248, 236, 134], K: [14, 28, 28]
    };
    skinFacePattern(buf, S.EYE_OF_ENDER_ENTITY, eyeUv, 'front', eyePattern, eyePal);
    skinFacePattern(buf, S.EYE_OF_ENDER_ENTITY, eyeUv, 'back', eyePattern, eyePal);

    // =========================================================================
    // v4 Villager Profession Skins (44..48) — Strictly Non-Overlapping 64x64 UVs
    // =========================================================================
    function paintVillagerProfession(layer, opts) {
      var vSkin = opts.skin || [194, 146, 118];
      var vRobe = opts.robe || [118, 74, 44];
      var vBelt = opts.belt || [74, 46, 26];
      var vBuckle = opts.buckle || [36, 204, 88];
      var vLegs = opts.legs || [84, 54, 34];
      var vHatBrim = opts.hatBrim || [214, 184, 82];
      var vHatBand = opts.hatBand || [164, 48, 38];
      var vHatCrown = opts.hatCrown || shade(vHatBrim, 0.92);
      var sd = layer * 100;

      // Head [0, 0, 8, 10, 8] & Nose [24, 0, 2, 4, 2]
      skinBox(buf, layer, [0, 0, 8, 10, 8], vSkin, { noise: 12, seed: sd + 1 });
      skinFacePattern(buf, layer, [0, 0, 8, 10, 8], 'front', [
        '........',
        '........',
        '........',
        '.BBBBBB.',
        '.WE..EW.',
        '........',
        '........',
        '..MMMM..',
        '........',
        '........'
      ], {
        B: [74, 48, 30],
        W: [246, 246, 248],
        E: opts.eyeCol || [46, 148, 56],
        M: [142, 86, 68]
      });
      if (opts.headband) {
        skinAllSidesBand(buf, layer, [0, 0, 8, 10, 8], 0, 2, opts.headband, 10, sd + 2);
      }
      if (opts.glasses) {
        skinFaceRect(buf, layer, [0, 0, 8, 10, 8], 'front', 1, 3, 2, 2, [218, 188, 68], 4, sd + 3);
        skinFaceRect(buf, layer, [0, 0, 8, 10, 8], 'front', 5, 3, 2, 2, [218, 188, 68], 4, sd + 4);
        skinFaceRect(buf, layer, [0, 0, 8, 10, 8], 'front', 3, 4, 2, 1, [168, 134, 44], 0, sd + 5);
      }
      if (opts.eyepatch) {
        skinFaceRect(buf, layer, [0, 0, 8, 10, 8], 'front', 0, 3, 4, 2, [34, 34, 38], 6, sd + 6);
        skinFaceRect(buf, layer, [0, 0, 8, 10, 8], 'front', 0, 2, 8, 1, [48, 48, 54], 6, sd + 7);
      }
      skinBox(buf, layer, [24, 0, 2, 4, 2], shade(vSkin, 0.92), { noise: 10, seed: sd + 8 });

      // Torso/Robe [16, 20, 8, 12, 6]
      skinBox(buf, layer, [16, 20, 8, 12, 6], vRobe, { noise: 14, seed: sd + 9 });
      if (opts.apron) {
        skinFaceRect(buf, layer, [16, 20, 8, 12, 6], 'front', 1, 1, 6, 10, opts.apron, 12, sd + 10);
      }
      if (opts.trimCol) {
        skinFaceRect(buf, layer, [16, 20, 8, 12, 6], 'front', 3, 0, 2, 12, opts.trimCol, 8, sd + 11);
        skinFaceRect(buf, layer, [16, 20, 8, 12, 6], 'back', 2, 2, 4, 5, opts.trimCol, 8, sd + 12);
      }
      skinAllSidesBand(buf, layer, [16, 20, 8, 12, 6], 6, 2, vBelt, 8, sd + 13);
      skinFaceRect(buf, layer, [16, 20, 8, 12, 6], 'front', 3, 6, 2, 2, vBuckle, 4, sd + 14);

      // Folded Forearms [40, 38, 8, 4, 4] & Upper Arms [44, 22, 4, 8, 4]
      skinBox(buf, layer, [40, 38, 8, 4, 4], opts.sleeveCol || shade(vRobe, 0.90), { noise: 12, seed: sd + 15 });
      skinBox(buf, layer, [44, 22, 4, 8, 4], opts.sleeveCol || vRobe, { noise: 12, seed: sd + 16 });

      // Legs [0, 22, 4, 12, 4]
      skinBox(buf, layer, [0, 22, 4, 12, 4], vLegs, { noise: 12, seed: sd + 17 });
      skinAllSidesBand(buf, layer, [0, 22, 4, 12, 4], 9, 3, shade(vLegs, 0.72), 8, sd + 18);

      // Profession Hat Brim [0, 48, 12, 2, 12] & Crown/Accent [48, 48, 4, 4, 4]
      skinBox(buf, layer, [0, 48, 12, 2, 12], vHatBrim, {
        noise: 14, borderCol: vHatBand, topCol: shade(vHatBrim, 1.06), seed: sd + 19
      });
      skinBox(buf, layer, [48, 48, 4, 4, 4], vHatCrown, {
        noise: 12, borderCol: vHatBand, seed: sd + 20
      });
    }

    // 44: VILLAGER_FARMER (golden straw sun hat with crimson band, ochre farmer robe & leather apron)
    paintVillagerProfession(S.VILLAGER_FARMER, {
      robe: [128, 86, 46],
      apron: [164, 126, 72],
      belt: [86, 54, 28],
      buckle: [228, 190, 52],
      legs: [82, 56, 34],
      headband: [204, 174, 72],
      hatBrim: [226, 194, 86],
      hatBand: [176, 46, 38],
      hatCrown: [212, 178, 72]
    });

    // 45: VILLAGER_LIBRARIAN (scholarly white/cream robe, crimson tome hat, golden spectacles)
    paintVillagerProfession(S.VILLAGER_LIBRARIAN, {
      robe: [226, 222, 212],
      sleeveCol: [212, 206, 194],
      trimCol: [164, 34, 42],
      belt: [98, 34, 36],
      buckle: [236, 198, 62],
      legs: [112, 68, 46],
      glasses: true,
      headband: [158, 34, 42],
      hatBrim: [172, 36, 44],
      hatBand: [232, 196, 68],
      hatCrown: [242, 236, 216]
    });

    // 46: VILLAGER_BLACKSMITH (charcoal forge apron, dark steel visor/eyepatch, rugged iron belt)
    paintVillagerProfession(S.VILLAGER_BLACKSMITH, {
      robe: [92, 64, 44],
      apron: [44, 46, 52],
      sleeveCol: [74, 54, 40],
      belt: [54, 58, 66],
      buckle: [194, 200, 210],
      legs: [56, 54, 58],
      eyepatch: true,
      headband: [62, 66, 74],
      hatBrim: [74, 78, 86],
      hatBand: [40, 42, 48],
      hatCrown: [168, 174, 184]
    });

    // 47: VILLAGER_CLERIC (royal amethyst-purple robes with gold alchemical trim & emerald gem)
    paintVillagerProfession(S.VILLAGER_CLERIC, {
      robe: [122, 44, 146],
      sleeveCol: [106, 38, 128],
      trimCol: [222, 184, 56],
      belt: [78, 28, 96],
      buckle: [46, 224, 114],
      legs: [78, 32, 92],
      headband: [112, 42, 136],
      hatBrim: [134, 52, 162],
      hatBand: [232, 194, 62],
      hatCrown: [168, 72, 202]
    });

    // 48: VILLAGER_FLETCHER (forest ranger tunic, leather quiver sash, feathered hunter cap)
    paintVillagerProfession(S.VILLAGER_FLETCHER, {
      robe: [148, 108, 64],
      apron: [96, 124, 64],
      sleeveCol: [134, 96, 56],
      belt: [74, 52, 32],
      buckle: [224, 184, 72],
      legs: [72, 62, 44],
      headband: [82, 112, 54],
      hatBrim: [104, 134, 68],
      hatBand: [74, 52, 32],
      hatCrown: [232, 74, 62]
    });

    // =========================================================================
    // 49: WARDEN (Deep Dark Boss — Strictly Disjoint 64x64 UV Packing!)
    // Head [0,0,10,10,8] | Tendrils [38,0,5,8,2] | Soul Core [52,0,4,5,2]
    // Torso [0,18,12,14,8] | Arms [40,18,6,16,6] | Legs [0,40,6,12,6] | Pauldrons [24,40,8,6,6]
    // =========================================================================
    var wSculk = [14, 42, 52];
    var wDeep = [9, 24, 34];
    var wBone = [202, 198, 168];
    var wBoneDark = [146, 142, 118];
    var wCyan = [46, 224, 228];
    var wCyanBright = [164, 252, 255];

    // Head [0, 0, 10, 10, 8] — blind horned sculk skull with pale bone crest & gaping vertical maw
    skinBox(buf, S.WARDEN, [0, 0, 10, 10, 8], wSculk, {
      noise: 14, borderCol: wDeep, topCol: [24, 64, 76], seed: 4901
    });
    skinFacePattern(buf, S.WARDEN, [0, 0, 10, 10, 8], 'front', [
      '.BBBBBBBB.',
      'BBddddddBB',
      'BdSSSSSSdB',
      'BSSHKKHSSB',
      'BSHKKKKHSB',
      'BSHKCCKHSB',
      'BSHKKKKHSB',
      'BdSHKKHSdB',
      'BBdSSSSdBB',
      '.BBBBBBBB.'
    ], {
      B: wBone, d: wBoneDark, S: wSculk, H: [22, 92, 104], K: [8, 14, 20], C: wCyan
    });
    skinFaceRect(buf, S.WARDEN, [0, 0, 10, 10, 8], 'top', 1, 1, 8, 6, wBone, 14, 4902);
    skinFaceRect(buf, S.WARDEN, [0, 0, 10, 10, 8], 'top', 3, 2, 4, 4, wSculk, 10, 4903);

    // Acoustic Tendril Ears [38, 0, 5, 8, 2] — pulsing cyan-rimmed horn sensors
    skinBox(buf, S.WARDEN, [38, 0, 5, 8, 2], [18, 96, 108], {
      noise: 14, borderCol: wCyan, topCol: wCyanBright, seed: 4904
    });
    skinFacePattern(buf, S.WARDEN, [38, 0, 5, 8, 2], 'front', [
      '.CCC.',
      'CWCCC',
      'CSSSC',
      'CCWCC',
      'CSSSC',
      'CCWCC',
      '.SSS.',
      '.DDD.'
    ], { C: wCyan, W: wCyanBright, S: [16, 68, 78], D: wDeep });
    skinFacePattern(buf, S.WARDEN, [38, 0, 5, 8, 2], 'back', [
      '.CCC.',
      'CWCCC',
      'CSSSC',
      'CCWCC',
      'CSSSC',
      'CCWCC',
      '.SSS.',
      '.DDD.'
    ], { C: wCyan, W: wCyanBright, S: [16, 68, 78], D: wDeep });

    // Glowing Soul Heart Core [52, 0, 4, 5, 2] — radiant cyan soul energy inside ribcage
    skinBox(buf, S.WARDEN, [52, 0, 4, 5, 2], wCyan, {
      noise: 12, borderCol: [18, 126, 138], topCol: wCyanBright, seed: 4905
    });
    skinFacePattern(buf, S.WARDEN, [52, 0, 4, 5, 2], 'front', [
      'CCCC',
      'CWWC',
      'WWWW',
      'CWWC',
      'CCCC'
    ], { C: wCyan, W: wCyanBright });

    // Broad Ribcage Torso [0, 18, 12, 14, 8] — dark sculk armored chest with exposed pale ribs & glowing cyan cavity
    skinBox(buf, S.WARDEN, [0, 18, 12, 14, 8], wSculk, {
      noise: 14, borderCol: wDeep, topCol: [24, 62, 74], seed: 4906
    });
    skinFacePattern(buf, S.WARDEN, [0, 18, 12, 14, 8], 'front', [
      'BBBB....BBBB',
      'BBdSCCCCSdBB',
      'dSBBWWWWBBdS',
      'dSSCWCCWCSSd',
      'dSBBWWWWBBdS',
      'dSSCWCCWCSSd',
      'dSBBCCCCBBdS',
      'dSSSCCCSSSSd',
      'SSdSSSSSSdSS',
      'SSdSCCCCSdSS',
      'SSddSSSSddSS',
      '.SSdSSSSdSS.',
      '.BBBSSSSBBB.',
      '..DDDDDDDD..'
    ], {
      B: wBone, d: wBoneDark, S: wSculk, C: wCyan, W: wCyanBright, D: wDeep
    });
    // Back spine bone ridge
    skinFaceRect(buf, S.WARDEN, [0, 18, 12, 14, 8], 'back', 5, 1, 2, 11, wBone, 12, 4907);
    skinFaceRect(buf, S.WARDEN, [0, 18, 12, 14, 8], 'back', 3, 3, 6, 1, wBoneDark, 8, 4908);
    skinFaceRect(buf, S.WARDEN, [0, 18, 12, 14, 8], 'back', 3, 6, 6, 1, wBoneDark, 8, 4909);
    skinFaceRect(buf, S.WARDEN, [0, 18, 12, 14, 8], 'back', 4, 9, 4, 1, wCyan, 6, 4910);

    // Massive Swinging Arms [40, 18, 6, 16, 6] — bone-armored sculk gauntlets with cyan fissures
    skinBox(buf, S.WARDEN, [40, 18, 6, 16, 6], wSculk, {
      noise: 14, borderCol: wDeep, topCol: wBone, seed: 4911
    });
    skinAllSidesBand(buf, S.WARDEN, [40, 18, 6, 16, 6], 0, 3, wBone, 12, 4912);
    skinAllSidesBand(buf, S.WARDEN, [40, 18, 6, 16, 6], 6, 1, wCyan, 8, 4913);
    skinAllSidesBand(buf, S.WARDEN, [40, 18, 6, 16, 6], 11, 3, wBoneDark, 12, 4914);
    skinFaceRect(buf, S.WARDEN, [40, 18, 6, 16, 6], 'front', 2, 4, 2, 6, [20, 118, 128], 10, 4915);

    // Thick Legs [0, 40, 6, 12, 6] — heavy sculk pillars with bone knee plates
    skinBox(buf, S.WARDEN, [0, 40, 6, 12, 6], wSculk, {
      noise: 14, borderCol: wDeep, seed: 4916
    });
    skinAllSidesBand(buf, S.WARDEN, [0, 40, 6, 12, 6], 2, 3, wBone, 12, 4917);
    skinAllSidesBand(buf, S.WARDEN, [0, 40, 6, 12, 6], 9, 3, wDeep, 10, 4918);
    skinFaceRect(buf, S.WARDEN, [0, 40, 6, 12, 6], 'front', 2, 6, 2, 2, wCyan, 8, 4919);

    // Bone Shoulder Pauldrons [24, 40, 8, 6, 6] — curved hunched bone shoulder armor
    skinBox(buf, S.WARDEN, [24, 40, 8, 6, 6], wBone, {
      noise: 14, borderCol: wBoneDark, topCol: [222, 218, 190], seed: 4920
    });
    skinAllSidesBand(buf, S.WARDEN, [24, 40, 8, 6, 6], 4, 2, wSculk, 10, 4921);

    cachedSkinAtlas = buf;
    return buf;
  }

  function getSkinPixels(skinId) {
    var atlas = generateSkinAtlas();
    var idx = resolveSkinIndex(skinId);
    var start = idx * SKIN_LAYER_BYTES;
    return new Uint8ClampedArray(atlas.buffer, atlas.byteOffset + start, SKIN_LAYER_BYTES);
  }

  function getSkinCanvas(layer) {
    if (typeof document === 'undefined') return null;
    var idx = resolveSkinIndex(layer);
    if (!cachedSkinCanvases) cachedSkinCanvases = {};
    if (cachedSkinCanvases[idx]) return cachedSkinCanvases[idx];
    var canvas = document.createElement('canvas');
    canvas.width = SKIN_SIZE;
    canvas.height = SKIN_SIZE;
    var ctx = canvas.getContext('2d');
    if (ctx && 'imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = false;
    var img = ctx.createImageData(SKIN_SIZE, SKIN_SIZE);
    img.data.set(getSkinPixels(idx));
    ctx.putImageData(img, 0, 0);
    cachedSkinCanvases[idx] = canvas;
    return canvas;
  }

  function buildSkinAtlas(gl) {
    var data = generateSkinAtlas();
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      gl.RGBA8,
      SKIN_SIZE,
      SKIN_SIZE,
      SKIN_COUNT,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data
    );
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return tex;
  }

  function generateIcons() {
    if (cachedIcons) return cachedIcons;
    if (typeof document === 'undefined') return {};

    var atlas = generateAtlas();
    var items = generateItemSprites();
    var canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    var ctx = canvas.getContext('2d');
    if (ctx && 'imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = false;
    var icons = {};

    // Blocks (Wave 1: 1..73, Wave 2: 74..99 & 190..237)
    for (var id = 1; id <= 254; id++) {
      if (!isBlockId(id)) continue;
      var faces = getBlockFaceLayers(id);
      var specialPx = getSpecialBlockIconPixels(id);
      if (specialPx) {
        icons[id] = rgba32ToDataURL(canvas, ctx, scale16To32(specialPx));
      } else if (isCarpetBlock(id)) {
        icons[id] = rgba32ToDataURL(canvas, ctx, renderIsoCarpetIcon(atlas, faces[0], faces[4]));
      } else if (isSpriteBlock(id)) {
        var spriteLayer = faces[4] !== undefined ? faces[4] : faces[0];
        var sub = atlas.subarray(spriteLayer * LAYER_BYTES, (spriteLayer + 1) * LAYER_BYTES);
        icons[id] = rgba32ToDataURL(canvas, ctx, scale16To32(sub));
      } else if (isStairsBlock(id)) {
        var stLayer = faces[0];
        icons[id] = rgba32ToDataURL(canvas, ctx, renderIsoStairsIcon(atlas, stLayer));
      } else if (isSlabBlock(id)) {
        var sTop = faces[0];
        var sLeft = faces[4];
        var sRight = faces[2];
        icons[id] = rgba32ToDataURL(canvas, ctx, renderIsoSlabIcon(atlas, sTop, sLeft, sRight));
      } else {
        // faces: [top, bot, +x, -x, +z, -z] -> show front (+z) on left face, side (+x) on right face
        var topL = faces[0];
        var leftL = faces[4];
        var rightL = faces[2];
        var isoPx = renderIsoBlockIcon(atlas, topL, leftL, rightL);
        if (id === 192) isoPx = tintRgba32(isoPx, 0.28, 0.78, 0.16); // Jungle Leaves biome tint for UI icon
        else if (id === 196) isoPx = tintRgba32(isoPx, 0.68, 0.62, 0.24); // Acacia Leaves biome tint for UI icon
        icons[id] = rgba32ToDataURL(canvas, ctx, isoPx);
      }
    }

    // Items (Wave 1: 100..188, Wave 2: 300..347)
    var itemKeys = Object.keys(items);
    for (var k = 0; k < itemKeys.length; k++) {
      var itemId = Number(itemKeys[k]);
      icons[itemId] = rgba32ToDataURL(canvas, ctx, scale16To32(items[itemId]));
    }

    cachedIcons = icons;
    return icons;
  }

  function getItemIcon(id) {
    var icons = generateIcons();
    return icons[id] || null;
  }

  MC.Textures = {
    TEX_SIZE: SIZE,
    TEX_COUNT: LAYERS,
    LAYER_COUNT: LAYERS,
    SKIN_SIZE: SKIN_SIZE,
    SKIN_COUNT: SKIN_COUNT,
    SKIN_LAYERS: getSkinMap(),
    getAtlasPixels: generateAtlas,
    getLayerPixels: function (layer) {
      var atlas = generateAtlas();
      var idx = Math.max(0, Math.min(LAYERS - 1, layer | 0));
      return atlas.subarray(idx * LAYER_BYTES, (idx + 1) * LAYER_BYTES);
    },
    getItemPixels: function (itemId) {
      var items = generateItemSprites();
      return items[itemId] || null;
    },
    getSkinAtlasPixels: generateSkinAtlas,
    getSkinPixels: getSkinPixels,
    getSkinCanvas: getSkinCanvas,
    buildSkinAtlas: buildSkinAtlas,
    getBlockFaceLayers: getBlockFaceLayers,
    isSpriteBlock: isSpriteBlock,
    buildTextureArray: buildTextureArray,
    generateIcons: generateIcons,
    getItemIcon: getItemIcon,
    get itemIcons() {
      return generateIcons();
    }
  };
})(window.MC = window.MC || {});
