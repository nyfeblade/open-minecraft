(function (MC) {
  'use strict';

  var SIZE = 16;
  var LAYERS = 80;
  var LAYER_BYTES = SIZE * SIZE * 4;

  var cachedAtlas = null;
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

    // 5: SAND
    fillLayer(buf, 5, function (x, y) {
      var n = hash2D(x, y, 505);
      var n2 = hash2D(x >> 1, y >> 1, 509);
      var d = (n - 0.5) * 20 + (n2 - 0.5) * 10;
      return [222 + d, 207 + d * 0.92, 160 + d * 0.78, 255];
    });

    // 6: SANDSTONE_TOP
    fillLayer(buf, 6, function (x, y) {
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      var inner = (x === 1 || x === 14 || y === 1 || y === 14);
      var n = (hash2D(x, y, 606) - 0.5) * 16;
      var r = 224 + n, g = 211 + n * 0.9, b = 162 + n * 0.8;
      if (border) { r -= 16; g -= 15; b -= 12; }
      else if (inner) { r += 8; g += 7; b += 6; }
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

    // 9: CLAY
    fillLayer(buf, 9, function (x, y) {
      var n = hash2D(x, y, 909);
      var n2 = hash2D(x >> 1, y >> 1, 919);
      var d = (n - 0.5) * 14 + (n2 - 0.5) * 12;
      return [158 + d, 164 + d, 178 + d, 255];
    });

    // 10: SNOW
    fillLayer(buf, 10, function (x, y) {
      var n = hash2D(x, y, 1010);
      var d = (n - 0.5) * 10;
      return [244 + d * 0.6, 249 + d * 0.5, 254, 255];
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

    // 23..26: SPRUCE
    drawLogSide(buf, 23, [64, 44, 28], [38, 25, 16], [88, 62, 40], 2323, false);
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

    // 42: GLASS (crisp cyan-tinted border + diagonal shine + very clear center)
    fillLayer(buf, 42, function (x, y) {
      var border = (x === 0 || x === 15 || y === 0 || y === 15);
      if (border) {
        var corner = (x === 0 || x === 15) && (y === 0 || y === 15);
        return corner ? [146, 198, 214, 232] : [182, 228, 242, 218];
      }
      var shine1 = (x + y === 6) && x >= 2 && x <= 4;
      var shine2 = (x + y === 15) && x >= 7 && x <= 8;
      var shine3 = (x + y === 23) && x >= 11 && x <= 13;
      if (shine1 || shine2 || shine3) {
        return [238, 252, 255, 196];
      }
      return [200, 238, 248, 26];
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

    // 54: WOOL (soft creamy-white woven cross-hatch)
    fillLayer(buf, 54, function (x, y) {
      var weave = ((x & 1) === (y & 1)) ? 6 : -6;
      var n = (hash2D(x, y, 5454) - 0.5) * 14;
      var v = 234 + weave + n;
      return [v, v - 1, v - 4, 255];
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

    // 67: PORTAL (vibrant swirling violet/magenta semi-transparent energy)
    fillLayer(buf, 67, function (x, y) {
      var dx = x - 7.5;
      var dy = y - 7.5;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var ang = Math.atan2(dy, dx);
      var swirl = Math.sin(dist * 1.15 - ang * 2.0) * 0.5 + Math.cos(x * 0.65 + y * 0.45) * 0.5;
      var n = (hash2D(x, y, 6767) - 0.5) * 0.25;
      var t = Math.max(0, Math.min(1, swirl * 0.45 + 0.52 + n));
      var r, g, b, a;
      if (t > 0.78) {
        r = 242; g = 178; b = 255; a = 222; // bright lavender energy arc
      } else if (t > 0.48) {
        r = 186; g = 66; b = 248; a = 204; // vivid magenta-violet
      } else if (t > 0.24) {
        r = 126; g = 28; b = 204; a = 190; // deep nether purple
      } else {
        r = 74; g = 14; b = 148; a = 178; // dark indigo vortex pocket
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

    // 74..79: clean reserved solid defaults
    for (var resL = 74; resL < LAYERS; resL++) {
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
    diamond: { M: [64, 224, 226], L: [168, 254, 255], D: [32, 162, 174], O: [18, 96, 108] }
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
    54: [72, 72, 72, 72, 72, 72]
  };

  var SPRITE_BLOCKS = {
    32: true, 37: true, 38: true, 39: true, 40: true, 41: true,
    46: true, 47: true, 48: true, 49: true, 52: true, 54: true
  };

  function getBlockFaceLayers(blockId) {
    if (MC.Registry && typeof MC.Registry.getFaceTex === 'function') {
      return [
        MC.Registry.getFaceTex(blockId, 0),
        MC.Registry.getFaceTex(blockId, 1),
        MC.Registry.getFaceTex(blockId, 2),
        MC.Registry.getFaceTex(blockId, 3),
        MC.Registry.getFaceTex(blockId, 4),
        MC.Registry.getFaceTex(blockId, 5)
      ];
    }
    return FALLBACK_FACES[blockId] || [3, 3, 3, 3, 3, 3];
  }

  function isSpriteBlock(blockId) {
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      var info = MC.Registry.getBlockInfo(blockId);
      if (info && (info.cross || info.climbable || info.isDoor || info.isFence || info.isBed || info.isPortal || info.isFire || blockId === 32)) {
        return true;
      }
    }
    return !!SPRITE_BLOCKS[blockId];
  }

  function isSlabBlock(blockId) {
    if (MC.Registry && typeof MC.Registry.isSlab === 'function') {
      return MC.Registry.isSlab(blockId);
    }
    return blockId === 50 || blockId === 51;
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
    return null;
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

  function generateIcons() {
    if (cachedIcons) return cachedIcons;
    if (typeof document === 'undefined') return {};

    var atlas = generateAtlas();
    var items = generateItemSprites();
    var canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    var ctx = canvas.getContext('2d');
    var icons = {};

    // Blocks 1..54
    for (var id = 1; id <= 54; id++) {
      var faces = getBlockFaceLayers(id);
      var specialPx = getSpecialBlockIconPixels(id);
      if (specialPx) {
        icons[id] = rgba32ToDataURL(canvas, ctx, scale16To32(specialPx));
      } else if (isSpriteBlock(id)) {
        var spriteLayer = faces[4] !== undefined ? faces[4] : faces[0];
        var sub = atlas.subarray(spriteLayer * LAYER_BYTES, (spriteLayer + 1) * LAYER_BYTES);
        icons[id] = rgba32ToDataURL(canvas, ctx, scale16To32(sub));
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
        icons[id] = rgba32ToDataURL(canvas, ctx, renderIsoBlockIcon(atlas, topL, leftL, rightL));
      }
    }

    // Items 100..155
    var itemKeys = Object.keys(items);
    for (var k = 0; k < itemKeys.length; k++) {
      var itemId = Number(itemKeys[k]);
      icons[itemId] = rgba32ToDataURL(canvas, ctx, scale16To32(items[itemId]));
    }

    cachedIcons = icons;
    return icons;
  }

  MC.Textures = {
    TEX_SIZE: SIZE,
    LAYER_COUNT: LAYERS,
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
    getBlockFaceLayers: getBlockFaceLayers,
    isSpriteBlock: isSpriteBlock,
    buildTextureArray: buildTextureArray,
    generateIcons: generateIcons
  };
})(window.MC = window.MC || {});
