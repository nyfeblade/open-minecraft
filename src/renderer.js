(function (MC) {
  'use strict';

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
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

  // Column-major 4x4 matrix helpers
  function mat4Identity(out) {
    out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = 1; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = 1; out[11] = 0;
    out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
    return out;
  }

  function mat4Multiply(out, a, b) {
    var a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    var a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    var a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    var a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

    for (var i = 0; i < 4; i++) {
      var off = i * 4;
      var b0 = b[off], b1 = b[off + 1], b2 = b[off + 2], b3 = b[off + 3];
      out[off]     = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
      out[off + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
      out[off + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
      out[off + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
    }
    return out;
  }

  function mat4Perspective(out, fovRad, aspect, near, far) {
    var f = 1.0 / Math.tan(fovRad * 0.5);
    var nf = 1.0 / (near - far);
    out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
    out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
    return out;
  }

  function mat4ViewFromBasis(out, eye, right, up, forward) {
    var rx = right[0], ry = right[1], rz = right[2];
    var ux = up[0], uy = up[1], uz = up[2];
    var fx = forward[0], fy = forward[1], fz = forward[2];
    var ex = eye[0], ey = eye[1], ez = eye[2];

    out[0] = rx;  out[1] = ux;  out[2] = -fx;  out[3] = 0;
    out[4] = ry;  out[5] = uy;  out[6] = -fy;  out[7] = 0;
    out[8] = rz;  out[9] = uz;  out[10] = -fz; out[11] = 0;
    out[12] = -(rx * ex + ry * ey + rz * ez);
    out[13] = -(ux * ex + uy * ey + uz * ez);
    out[14] =  (fx * ex + fy * ey + fz * ez);
    out[15] = 1;
    return out;
  }

  // Build M = T(pos) * T(pivot) * Ry(rotY) * Rx(rotX) * Rz(rotZ) * T(-pivot) * S(size)
  function mat4BoxModel(out, pos, size, rotX, rotY, rotZ, pivot) {
    var sx = size[0], sy = size[1], sz = size[2];
    var px = pivot ? pivot[0] : 0;
    var py = pivot ? pivot[1] : 0;
    var pz = pivot ? pivot[2] : 0;

    var cx = Math.cos(rotX || 0), srx = Math.sin(rotX || 0);
    var cy = Math.cos(rotY || 0), sry = Math.sin(rotY || 0);
    var cz = Math.cos(rotZ || 0), srz = Math.sin(rotZ || 0);

    // R = Ry * Rx * Rz
    var r00 = cy * cz + sry * srx * srz;
    var r01 = -cy * srz + sry * srx * cz;
    var r02 = sry * cx;

    var r10 = cx * srz;
    var r11 = cx * cz;
    var r12 = -srx;

    var r20 = -sry * cz + cy * srx * srz;
    var r21 = sry * srz + cy * srx * cz;
    var r22 = cy * cx;

    out[0] = r00 * sx; out[1] = r10 * sx; out[2] = r20 * sx; out[3] = 0;
    out[4] = r01 * sy; out[5] = r11 * sy; out[6] = r21 * sy; out[7] = 0;
    out[8] = r02 * sz; out[9] = r12 * sz; out[10] = r22 * sz; out[11] = 0;

    // Translation = pos + pivot - R * pivot
    out[12] = pos[0] + px - (r00 * px + r01 * py + r02 * pz);
    out[13] = pos[1] + py - (r10 * px + r11 * py + r12 * pz);
    out[14] = pos[2] + pz - (r20 * px + r21 * py + r22 * pz);
    out[15] = 1;
    return out;
  }

  function extractFrustumPlanes(planes, m) {
    // 6 planes: L, R, B, T, N, F (each 4 floats)
    var defs = [
      [m[3] + m[0], m[7] + m[4], m[11] + m[8],  m[15] + m[12]],
      [m[3] - m[0], m[7] - m[4], m[11] - m[8],  m[15] - m[12]],
      [m[3] + m[1], m[7] + m[5], m[11] + m[9],  m[15] + m[13]],
      [m[3] - m[1], m[7] - m[5], m[11] - m[9],  m[15] - m[13]],
      [m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]],
      [m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]]
    ];
    for (var i = 0; i < 6; i++) {
      var a = defs[i][0], b = defs[i][1], c = defs[i][2], d = defs[i][3];
      var invLen = 1.0 / (Math.hypot(a, b, c) || 1.0);
      var o = i * 4;
      planes[o]     = a * invLen;
      planes[o + 1] = b * invLen;
      planes[o + 2] = c * invLen;
      planes[o + 3] = d * invLen;
    }
  }

  function isChunkInFrustum(planes, minX, minZ) {
    var maxX = minX + 16.0;
    var maxZ = minZ + 16.0;
    for (var i = 0; i < 6; i++) {
      var o = i * 4;
      var a = planes[o], b = planes[o + 1], c = planes[o + 2], d = planes[o + 3];
      var px = a >= 0 ? maxX : minX;
      var py = b >= 0 ? 128.0 : 0.0;
      var pz = c >= 0 ? maxZ : minZ;
      if (a * px + b * py + c * pz + d < -0.5) return false;
    }
    return true;
  }

  function isBlockId(id) {
    if (MC.Registry && typeof MC.Registry.isBlock === 'function') {
      return !!MC.Registry.isBlock(id);
    }
    return (id > 0 && id < 100) || (id >= 190 && id <= 254);
  }

  function hasPlayerEffect(player, effectId) {
    if (!player) return false;
    if (typeof player.hasEffect === 'function') return !!player.hasEffect(effectId);
    return !!(player.effects && player.effects[effectId] && player.effects[effectId].duration > 0);
  }

  function hslToRgb(h, s, l) {
    var hue = ((h % 1) + 1) % 1;
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs(((hue * 6) % 2) - 1));
    var m = l - c * 0.5;
    var r = 0, g = 0, b = 0;
    var sector = Math.floor(hue * 6);
    if (sector === 0) { r = c; g = x; }
    else if (sector === 1) { r = x; g = c; }
    else if (sector === 2) { g = c; b = x; }
    else if (sector === 3) { g = x; b = c; }
    else if (sector === 4) { r = x; b = c; }
    else { r = c; b = x; }
    return [r + m, g + m, b + m];
  }

  function projectWorldToScreen(vp, wx, wy, wz, width, height) {
    var cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
    var cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
    var cz = vp[2] * wx + vp[6] * wy + vp[10] * wz + vp[14];
    var cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
    if (cw <= 0.05) return null;
    var invW = 1.0 / cw;
    var ndcX = cx * invW;
    var ndcY = cy * invW;
    var ndcZ = cz * invW;
    if (ndcX < -1.18 || ndcX > 1.18 || ndcY < -1.18 || ndcY > 1.18 || ndcZ < -1.0 || ndcZ > 1.0) return null;
    return {
      x: (ndcX * 0.5 + 0.5) * width,
      y: (0.5 - ndcY * 0.5) * height,
      w: cw
    };
  }

  function canPaneConnect(neighborId) {
    if (!neighborId || neighborId <= 0) return false;
    var B = MC.BLOCKS || {};
    var GLASS_PANE = B.GLASS_PANE !== undefined ? B.GLASS_PANE : 95;
    var IRON_BARS = B.IRON_BARS !== undefined ? B.IRON_BARS : 80;
    var GLASS = B.GLASS !== undefined ? B.GLASS : 33;
    if (neighborId === GLASS_PANE || neighborId === IRON_BARS || neighborId === GLASS) return true;
    var reg = MC.Registry;
    if (reg && typeof reg.getBlockInfo === 'function') {
      var ni = reg.getBlockInfo(neighborId);
      if (!ni) return false;
      return !!(ni.opaque || ni.customModel === 'pane');
    }
    return isSolidCameraBlocker(neighborId);
  }

  // Accurate local [0..1] bounding box(es) matching mesher.js non-cube block shapes
  function getBlockSelectionBoxes(blockId, meta, world, bx, by, bz) {
    var m = meta || 0;
    var B = MC.BLOCKS || {};
    var reg = MC.Registry;
    var info = (reg && typeof reg.getBlockInfo === 'function') ? reg.getBlockInfo(blockId) : null;
    var cm = info ? info.customModel : null;

    var CHEST = B.CHEST !== undefined ? B.CHEST : 31;
    var TORCH = B.TORCH !== undefined ? B.TORCH : 32;
    var CACTUS = B.CACTUS !== undefined ? B.CACTUS : 36;
    var TALL_GRASS = B.TALL_GRASS !== undefined ? B.TALL_GRASS : 37;
    var POPPY = B.POPPY !== undefined ? B.POPPY : 38;
    var DANDELION = B.DANDELION !== undefined ? B.DANDELION : 39;
    var LADDER = B.LADDER !== undefined ? B.LADDER : 41;
    var OAK_DOOR_CLOSED = B.OAK_DOOR_CLOSED !== undefined ? B.OAK_DOOR_CLOSED : 47;
    var OAK_DOOR_OPEN = B.OAK_DOOR_OPEN !== undefined ? B.OAK_DOOR_OPEN : 48;
    var OAK_FENCE = B.OAK_FENCE !== undefined ? B.OAK_FENCE : 49;
    var OAK_SLAB = B.OAK_SLAB !== undefined ? B.OAK_SLAB : 50;
    var COBBLE_SLAB = B.COBBLE_SLAB !== undefined ? B.COBBLE_SLAB : 51;
    var BED = B.BED !== undefined ? B.BED : 52;
    var OAK_STAIRS = B.OAK_STAIRS !== undefined ? B.OAK_STAIRS : 55;
    var COBBLE_STAIRS = B.COBBLE_STAIRS !== undefined ? B.COBBLE_STAIRS : 56;
    var END_PORTAL_FRAME = B.END_PORTAL_FRAME !== undefined ? B.END_PORTAL_FRAME : 61;
    var END_PORTAL = B.END_PORTAL !== undefined ? B.END_PORTAL : 62;
    var ENCHANTING_TABLE = B.ENCHANTING_TABLE !== undefined ? B.ENCHANTING_TABLE : 63;
    var FARMLAND = B.FARMLAND !== undefined ? B.FARMLAND : 64;
    var WHEAT = B.WHEAT !== undefined ? B.WHEAT : 65;
    var REDSTONE_WIRE = B.REDSTONE_WIRE !== undefined ? B.REDSTONE_WIRE : 66;
    var REDSTONE_TORCH = B.REDSTONE_TORCH !== undefined ? B.REDSTONE_TORCH : 67;
    var LEVER = B.LEVER !== undefined ? B.LEVER : 68;
    var STONE_BUTTON = B.STONE_BUTTON !== undefined ? B.STONE_BUTTON : 69;
    var PRESSURE_PLATE = B.PRESSURE_PLATE !== undefined ? B.PRESSURE_PLATE : 70;
    var DRAGON_EGG = B.DRAGON_EGG !== undefined ? B.DRAGON_EGG : 73;

    // Wave 2 non-cube blocks
    var ANVIL = B.ANVIL !== undefined ? B.ANVIL : 74;
    var BREWING_STAND = B.BREWING_STAND !== undefined ? B.BREWING_STAND : 75;
    var NETHER_WART = B.NETHER_WART !== undefined ? B.NETHER_WART : 77;
    var IRON_BARS = B.IRON_BARS !== undefined ? B.IRON_BARS : 80;
    var WITHER_SKULL_BLOCK = B.WITHER_SKULL_BLOCK !== undefined ? B.WITHER_SKULL_BLOCK : 81;
    var RAIL = B.RAIL !== undefined ? B.RAIL : 82;
    var POWERED_RAIL = B.POWERED_RAIL !== undefined ? B.POWERED_RAIL : 83;
    var PISTON_HEAD = B.PISTON_HEAD !== undefined ? B.PISTON_HEAD : 86;
    var REPEATER = B.REPEATER !== undefined ? B.REPEATER : 87;
    var ENDER_CHEST = B.ENDER_CHEST !== undefined ? B.ENDER_CHEST : 88;
    var LANTERN = B.LANTERN !== undefined ? B.LANTERN : 91;
    var CAMPFIRE = B.CAMPFIRE !== undefined ? B.CAMPFIRE : 92;
    var OAK_TRAPDOOR = B.OAK_TRAPDOOR !== undefined ? B.OAK_TRAPDOOR : 93;
    var OAK_SIGN = B.OAK_SIGN !== undefined ? B.OAK_SIGN : 94;
    var GLASS_PANE = B.GLASS_PANE !== undefined ? B.GLASS_PANE : 95;
    var CARPET = B.CARPET !== undefined ? B.CARPET : 96;
    var LILY_PAD = B.LILY_PAD !== undefined ? B.LILY_PAD : 97;
    var BAMBOO = B.BAMBOO !== undefined ? B.BAMBOO : 98;
    var SOUL_FIRE = B.SOUL_FIRE !== undefined ? B.SOUL_FIRE : 99;
    var NETHER_BRICK_FENCE = B.NETHER_BRICK_FENCE !== undefined ? B.NETHER_BRICK_FENCE : 230;
    var isColoredCarpet = (blockId >= 231 && blockId <= 237);

    if ((info && info.isSlab) || blockId === OAK_SLAB || blockId === COBBLE_SLAB) {
      return (m & 4) ? [[0, 0.5, 0, 1, 1, 1]] : [[0, 0, 0, 1, 0.5, 1]];
    }
    if (cm === 'stairs' || blockId === OAK_STAIRS || blockId === COBBLE_STAIRS) {
      var facing = m & 3;
      var upsideDown = (m & 4) !== 0;
      var baseY0 = upsideDown ? 0.5 : 0.0;
      var baseY1 = upsideDown ? 1.0 : 0.5;
      var stepY0 = upsideDown ? 0.0 : 0.5;
      var stepY1 = upsideDown ? 0.5 : 1.0;
      var sx0 = 0, sx1 = 1, sz0 = 0, sz1 = 1;
      if (facing === 0) { sz0 = 0.5; sz1 = 1.0; }
      else if (facing === 1) { sz0 = 0.0; sz1 = 0.5; }
      else if (facing === 2) { sx0 = 0.0; sx1 = 0.5; }
      else { sx0 = 0.5; sx1 = 1.0; }
      return [
        [0, baseY0, 0, 1, baseY1, 1],
        [sx0, stepY0, sz0, sx1, stepY1, sz1]
      ];
    }
    if (cm === 'chest' || cm === 'ender_chest' || blockId === CHEST || blockId === ENDER_CHEST) {
      return [[0.0625, 0.0, 0.0625, 0.9375, 0.875, 0.9375]];
    }
    if (cm === 'anvil' || blockId === ANVIL) {
      var af = m & 3;
      if (af === 2 || af === 3) {
        return [
          [0.125, 0.0, 0.125, 0.875, 0.25, 0.875],
          [0.25, 0.25, 0.1875, 0.75, 0.625, 0.8125],
          [0.0, 0.625, 0.1875, 1.0, 1.0, 0.8125]
        ];
      }
      return [
        [0.125, 0.0, 0.125, 0.875, 0.25, 0.875],
        [0.1875, 0.25, 0.25, 0.8125, 0.625, 0.75],
        [0.1875, 0.625, 0.0, 0.8125, 1.0, 1.0]
      ];
    }
    if (cm === 'brewing_stand' || blockId === BREWING_STAND) {
      return [
        [0.0625, 0.0, 0.0625, 0.9375, 0.125, 0.9375],
        [0.4375, 0.125, 0.4375, 0.5625, 0.875, 0.5625]
      ];
    }
    if (cm === 'rail' || cm === 'powered_rail' || blockId === RAIL || blockId === POWERED_RAIL) {
      var rShape = (blockId === POWERED_RAIL || cm === 'powered_rail') ? (m & 7) : (m & 15);
      if (rShape >= 2 && rShape <= 5) {
        return [[0.0, 0.0, 0.0, 1.0, 0.5, 1.0]];
      }
      return [[0.0, 0.0, 0.0, 1.0, 0.125, 1.0]];
    }
    if (cm === 'repeater' || blockId === REPEATER) {
      return [[0.0, 0.0, 0.0, 1.0, 0.125, 1.0]];
    }
    if (cm === 'lantern' || blockId === LANTERN) {
      if (m & 1) {
        return [
          [0.3125, 0.0625, 0.3125, 0.6875, 0.625, 0.6875],
          [0.375, 0.625, 0.375, 0.625, 1.0, 0.625]
        ];
      }
      return [[0.3125, 0.0, 0.3125, 0.6875, 0.5625, 0.6875]];
    }
    if (cm === 'campfire' || blockId === CAMPFIRE) {
      return [[0.0, 0.0, 0.0, 1.0, 0.4375, 1.0]];
    }
    if (cm === 'trapdoor' || blockId === OAK_TRAPDOOR) {
      var tdOpen = (m & 4) !== 0;
      if (!tdOpen) {
        return (m & 8) ? [[0.0, 0.8125, 0.0, 1.0, 1.0, 1.0]] : [[0.0, 0.0, 0.0, 1.0, 0.1875, 1.0]];
      }
      var tdf = m & 3;
      if (tdf === 0) return [[0.0, 0.0, 0.0, 1.0, 1.0, 0.1875]];
      if (tdf === 1) return [[0.0, 0.0, 0.8125, 1.0, 1.0, 1.0]];
      if (tdf === 2) return [[0.8125, 0.0, 0.0, 1.0, 1.0, 1.0]];
      return [[0.0, 0.0, 0.0, 0.1875, 1.0, 1.0]];
    }
    if (cm === 'sign' || blockId === OAK_SIGN) {
      var sgWall = (m & 4) !== 0;
      var sgf = m & 3;
      if (sgWall) {
        if (sgf === 0) return [[0.0, 0.25, 0.0, 1.0, 0.78125, 0.125]];
        if (sgf === 1) return [[0.0, 0.25, 0.875, 1.0, 0.78125, 1.0]];
        if (sgf === 2) return [[0.875, 0.25, 0.0, 1.0, 0.78125, 1.0]];
        return [[0.0, 0.25, 0.0, 0.125, 0.78125, 1.0]];
      }
      if (sgf === 2 || sgf === 3) {
        return [
          [0.4375, 0.0, 0.4375, 0.5625, 0.5625, 0.5625],
          [0.4375, 0.5625, 0.0, 0.5625, 1.0, 1.0]
        ];
      }
      return [
        [0.4375, 0.0, 0.4375, 0.5625, 0.5625, 0.5625],
        [0.0, 0.5625, 0.4375, 1.0, 1.0, 0.5625]
      ];
    }
    if (cm === 'carpet' || blockId === CARPET || isColoredCarpet) {
      return [[0.0, 0.0, 0.0, 1.0, 0.0625, 1.0]];
    }
    if (cm === 'lily_pad' || blockId === LILY_PAD) {
      return [[0.0625, 0.0, 0.0625, 0.9375, 0.09375, 0.9375]];
    }
    if (cm === 'bamboo' || blockId === BAMBOO) {
      return [[0.3125, 0.0, 0.3125, 0.6875, 1.0, 0.6875]];
    }
    if (cm === 'pane' || blockId === GLASS_PANE || blockId === IRON_BARS) {
      if (world && typeof world.getBlock === 'function' && typeof bx === 'number') {
        var px0 = 0.4375, px1 = 0.5625, pz0 = 0.4375, pz1 = 0.5625;
        var connN = canPaneConnect(world.getBlock(bx, by, bz - 1));
        var connS = canPaneConnect(world.getBlock(bx, by, bz + 1));
        var connW = canPaneConnect(world.getBlock(bx - 1, by, bz));
        var connE = canPaneConnect(world.getBlock(bx + 1, by, bz));
        if (connN) pz0 = 0.0;
        if (connS) pz1 = 1.0;
        if (connW) px0 = 0.0;
        if (connE) px1 = 1.0;
        if ((connN || connS) && (connW || connE)) {
          return [
            [0.4375, 0.0, pz0, 0.5625, 1.0, pz1],
            [px0, 0.0, 0.4375, px1, 1.0, 0.5625]
          ];
        }
        return [[px0, 0.0, pz0, px1, 1.0, pz1]];
      }
      return [[0.4375, 0.0, 0.4375, 0.5625, 1.0, 0.5625]];
    }
    if (cm === 'wither_skull' || blockId === WITHER_SKULL_BLOCK) {
      return [[0.25, 0.0, 0.25, 0.75, 0.5, 0.75]];
    }
    if (cm === 'nether_wart' || blockId === NETHER_WART) {
      return [[0.06, 0.0, 0.06, 0.94, 0.3125 + (m & 3) * 0.18, 0.94]];
    }
    if (cm === 'piston_head' || blockId === PISTON_HEAD) {
      var pf = m & 7;
      if (pf === 0) return [[0, 0, 0.75, 1, 1, 1], [0.375, 0.375, 0, 0.625, 0.625, 0.75]];
      if (pf === 1) return [[0, 0, 0, 1, 1, 0.25], [0.375, 0.375, 0.25, 0.625, 0.625, 1]];
      if (pf === 2) return [[0, 0, 0, 0.25, 1, 1], [0.25, 0.375, 0.375, 1, 0.625, 0.625]];
      if (pf === 3) return [[0.75, 0, 0, 1, 1, 1], [0, 0.375, 0.375, 0.75, 0.625, 0.625]];
      if (pf === 4) return [[0, 0.75, 0, 1, 1, 1], [0.375, 0, 0.375, 0.625, 0.75, 0.625]];
      return [[0, 0, 0, 1, 0.25, 1], [0.375, 0.25, 0.375, 0.625, 1, 0.625]];
    }
    if ((info && info.isBed) || blockId === BED) {
      return [[0.0, 0.0, 0.0, 1.0, 0.5625, 1.0]];
    }
    if (cm === 'enchanting_table' || blockId === ENCHANTING_TABLE) {
      return [[0.0, 0.0, 0.0, 1.0, 0.75, 1.0]];
    }
    if (cm === 'farmland' || blockId === FARMLAND) {
      return [[0.0, 0.0, 0.0, 1.0, 0.9375, 1.0]];
    }
    if (cm === 'end_portal_frame' || blockId === END_PORTAL_FRAME) {
      if (m & 4) {
        return [
          [0.0, 0.0, 0.0, 1.0, 0.8125, 1.0],
          [0.25, 0.8125, 0.25, 0.75, 1.0, 0.75]
        ];
      }
      return [[0.0, 0.0, 0.0, 1.0, 0.8125, 1.0]];
    }
    if (cm === 'end_portal' || blockId === END_PORTAL) {
      return [[0.0, 0.68, 0.0, 1.0, 0.78, 1.0]];
    }
    if (blockId === TORCH || blockId === REDSTONE_TORCH || cm === 'redstone_torch') {
      var mount = m & 7;
      if (mount === 1) return [[0.35, 0.18, 0.0, 0.65, 0.82, 0.32]];
      if (mount === 2) return [[0.35, 0.18, 0.68, 0.65, 0.82, 1.0]];
      if (mount === 3) return [[0.0, 0.18, 0.35, 0.32, 0.82, 0.65]];
      if (mount === 4) return [[0.68, 0.18, 0.35, 1.0, 0.82, 0.65]];
      return [[0.375, 0.0, 0.375, 0.625, 0.625, 0.625]];
    }
    if ((info && info.isDoor) || blockId === OAK_DOOR_CLOSED || blockId === OAK_DOOR_OPEN) {
      var isOpen = (blockId === OAK_DOOR_OPEN);
      var df = m & 3;
      if (df === 0) return [isOpen ? [0, 0, 0, 0.1875, 1, 1] : [0, 0, 0, 1, 1, 0.1875]];
      if (df === 1) return [isOpen ? [0.8125, 0, 0, 1, 1, 1] : [0, 0, 0.8125, 1, 1, 1]];
      if (df === 2) return [isOpen ? [0, 0, 0, 1, 1, 0.1875] : [0.8125, 0, 0, 1, 1, 1]];
      return [isOpen ? [0, 0, 0.8125, 1, 1, 1] : [0, 0, 0, 0.1875, 1, 1]];
    }
    if (cm === 'pressure_plate' || blockId === PRESSURE_PLATE) {
      return [[0.0625, 0.0, 0.0625, 0.9375, (m & 1) ? 0.04 : 0.08, 0.9375]];
    }
    if (cm === 'redstone_wire' || blockId === REDSTONE_WIRE) {
      return [[0.06, 0.0, 0.06, 0.94, 0.0625, 0.94]];
    }
    if (cm === 'lever' || blockId === LEVER) {
      var lm = m & 7;
      if (lm === 1) return [[0.3125, 0.25, 0.0, 0.6875, 0.75, 0.38]];
      if (lm === 2) return [[0.3125, 0.25, 0.62, 0.6875, 0.75, 1.0]];
      if (lm === 3) return [[0.0, 0.25, 0.3125, 0.38, 0.75, 0.6875]];
      if (lm === 4) return [[0.62, 0.25, 0.3125, 1.0, 0.75, 0.6875]];
      return [[0.25, 0.0, 0.25, 0.75, 0.56, 0.75]];
    }
    if (cm === 'button' || blockId === STONE_BUTTON) {
      var bm = m & 7;
      var depth = (m & 8) ? 0.08 : 0.15;
      if (bm === 1) return [[0.3125, 0.375, 0.0, 0.6875, 0.625, depth]];
      if (bm === 2) return [[0.3125, 0.375, 1.0 - depth, 0.6875, 0.625, 1.0]];
      if (bm === 3) return [[0.0, 0.375, 0.3125, depth, 0.625, 0.6875]];
      if (bm === 4) return [[1.0 - depth, 0.375, 0.3125, 1.0, 0.625, 0.6875]];
      return [[0.3125, 0.0, 0.3125, 0.6875, depth, 0.6875]];
    }
    if (blockId === LADDER) {
      var lf = m & 3;
      if (lf === 1) return [[0.0, 0.0, 0.0, 1.0, 1.0, 0.14]];
      if (lf === 2) return [[0.0, 0.0, 0.0, 0.14, 1.0, 1.0]];
      if (lf === 3) return [[0.86, 0.0, 0.0, 1.0, 1.0, 1.0]];
      return [[0.0, 0.0, 0.86, 1.0, 1.0, 1.0]];
    }
    if ((info && info.isFence) || cm === 'fence' || blockId === OAK_FENCE || blockId === NETHER_BRICK_FENCE) {
      return [[0.375, 0.0, 0.375, 0.625, 1.0, 0.625]];
    }
    if (blockId === CACTUS) {
      return [[0.0625, 0.0, 0.0625, 0.9375, 1.0, 0.9375]];
    }
    if (cm === 'wheat' || blockId === WHEAT) {
      var st = m & 3;
      return [[0.06, 0.0, 0.06, 0.94, 0.25 + st * 0.22, 0.94]];
    }
    if (cm === 'dragon_egg' || blockId === DRAGON_EGG) {
      return [[0.125, 0.0, 0.125, 0.875, 1.0, 0.875]];
    }
    if (cm === 'fire' || blockId === SOUL_FIRE || blockId === 54) {
      return [[0.0, 0.0, 0.0, 1.0, 0.0625, 1.0]];
    }
    if ((info && info.cross) || blockId === TALL_GRASS || blockId === POPPY || blockId === DANDELION) {
      return [[0.14, 0.0, 0.14, 0.86, 0.82, 0.86]];
    }
    return [[0.0, 0.0, 0.0, 1.0, 1.0, 1.0]];
  }

  function getBlockTopHeight(blockId, meta) {
    var boxes = getBlockSelectionBoxes(blockId, meta);
    var maxY = 0.0;
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i][4] > maxY) maxY = boxes[i][4];
    }
    return maxY > 0 ? maxY : 1.0;
  }

  function isSolidCameraBlocker(id) {
    if (!id || id <= 0) return false;
    if (MC.Registry && typeof MC.Registry.isSolid === 'function') {
      return !!MC.Registry.isSolid(id);
    }
    if (id >= 231 && id <= 237) return false;
    return id !== 12 && id !== 13 && id !== 32 && id !== 37 && id !== 38 && id !== 39 &&
      id !== 46 && id !== 54 && id !== 62 && id !== 77 && id !== 82 && id !== 83 &&
      id !== 87 && id !== 91 && id !== 94 && id !== 96 && id !== 99;
  }

  // F5 / V 3-Mode camera solver with multi-ray voxel wall-clip clamping
  function computeThirdPersonCamera(eyePos, yaw, pitch, cameraMode, world) {
    var cp = Math.cos(pitch), sp = Math.sin(pitch);
    var sy = Math.sin(yaw), cy = Math.cos(yaw);
    var lookForward = [sy * cp, sp, -cy * cp];
    var lookRight = [cy, 0.0, sy];
    var lookUp = [
      lookRight[1] * lookForward[2] - lookRight[2] * lookForward[1],
      lookRight[2] * lookForward[0] - lookRight[0] * lookForward[2],
      lookRight[0] * lookForward[1] - lookRight[1] * lookForward[0]
    ];

    if (cameraMode !== 1 && cameraMode !== 2) {
      return {
        camPos: [eyePos[0], eyePos[1], eyePos[2]],
        forward: lookForward,
        right: lookRight,
        up: lookUp,
        distance: 0.0
      };
    }

    var sign = (cameraMode === 1) ? -1.0 : 1.0;
    var rayDir = [lookForward[0] * sign, lookForward[1] * sign, lookForward[2] * sign];
    var maxDist = 4.0;
    var minDist = 0.6;
    var margin = 0.25;
    var bestDist = maxDist;

    if (world && typeof world.getBlock === 'function') {
      var offsets = [
        [0, 0],
        [0.14, 0.14],
        [-0.14, 0.14],
        [0.14, -0.14],
        [-0.14, -0.14]
      ];
      var step = 0.1;
      for (var oi = 0; oi < offsets.length; oi++) {
        var ox = lookRight[0] * offsets[oi][0] + lookUp[0] * offsets[oi][1];
        var oy = lookRight[1] * offsets[oi][0] + lookUp[1] * offsets[oi][1];
        var oz = lookRight[2] * offsets[oi][0] + lookUp[2] * offsets[oi][1];
        for (var d = 0.2; d <= bestDist; d += step) {
          var sx = eyePos[0] + ox + rayDir[0] * d;
          var sy2 = eyePos[1] + oy + rayDir[1] * d;
          var sz = eyePos[2] + oz + rayDir[2] * d;
          var bid = world.getBlock(Math.floor(sx), Math.floor(sy2), Math.floor(sz));
          if (isSolidCameraBlocker(bid)) {
            var clamped = d - margin;
            if (clamped < bestDist) bestDist = clamped;
            break;
          }
        }
      }
    }

    bestDist = clamp(bestDist, minDist, maxDist);
    var pos = [
      eyePos[0] + rayDir[0] * bestDist,
      eyePos[1] + rayDir[1] * bestDist,
      eyePos[2] + rayDir[2] * bestDist
    ];

    if (cameraMode === 2) {
      var frontForward = [-lookForward[0], -lookForward[1], -lookForward[2]];
      var frontRight = [-lookRight[0], -lookRight[1], -lookRight[2]];
      var frontUp = [
        frontRight[1] * frontForward[2] - frontRight[2] * frontForward[1],
        frontRight[2] * frontForward[0] - frontRight[0] * frontForward[2],
        frontRight[0] * frontForward[1] - frontRight[1] * frontForward[0]
      ];
      return {
        camPos: pos,
        forward: frontForward,
        right: frontRight,
        up: frontUp,
        distance: bestDist
      };
    }

    return {
      camPos: pos,
      forward: lookForward,
      right: lookRight,
      up: lookUp,
      distance: bestDist
    };
  }

  // =====================================================================
  // WebGL2 #version 300 es Shaders
  // =====================================================================

  var SKY_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'out vec2 vNDC;',
    'void main() {',
    '  float x = (gl_VertexID == 1) ? 3.0 : -1.0;',
    '  float y = (gl_VertexID == 2) ? 3.0 : -1.0;',
    '  vNDC = vec2(x, y);',
    '  gl_Position = vec4(x, y, 0.9999, 1.0);',
    '}'
  ].join('\n');

  var SKY_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in vec2 vNDC;',
    'out vec4 fragColor;',
    'uniform vec3 uCamForward;',
    'uniform vec3 uCamRight;',
    'uniform vec3 uCamUp;',
    'uniform float uTanHalfFov;',
    'uniform float uAspect;',
    'uniform vec3 uSunDir;',
    'uniform vec3 uZenithCol;',
    'uniform vec3 uHorizonCol;',
    'uniform vec3 uGroundCol;',
    'uniform vec3 uFogCol;',
    'uniform float uTime;',
    'uniform float uDayFactor;',
    'uniform float uTwilight;',
    'uniform float uRain;',
    'uniform float uUnderwater;',
    'uniform float uIsNether;',
    'uniform float uIsEnd;',
    'uniform float uDrawCelestials;',
    '',
    'float hash31(vec3 p) {',
    '  vec3 q = fract(p * 0.1031);',
    '  q += dot(q, q.yzx + 33.33);',
    '  return fract((q.x + q.y) * q.z);',
    '}',
    '',
    'void main() {',
    '  vec3 ray = uCamForward + vNDC.x * uAspect * uTanHalfFov * uCamRight + vNDC.y * uTanHalfFov * uCamUp;',
    '  vec3 dir = normalize(ray + vec3(0.0, 1e-6, 0.0));',
    '',
    '  if (uUnderwater > 0.5) {',
    '    float grad = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);',
    '    vec3 col = mix(uFogCol * 0.65, uFogCol * 1.15, grad);',
    '    fragColor = vec4(col, 1.0);',
    '    return;',
    '  }',
    '',
    '  float up = dir.y;',
    '  vec3 skyCol;',
    '  if (up >= 0.0) {',
    '    float h = pow(clamp(up, 0.0, 1.0), 0.52);',
    '    skyCol = mix(uHorizonCol, uZenithCol, h);',
    '  } else {',
    '    float d = pow(clamp(-up, 0.0, 1.0), 0.45);',
    '    skyCol = mix(uHorizonCol, uGroundCol, d);',
    '  }',
    '',
    '  if (uIsNether > 0.5) {',
    '    float emberBand = exp(-abs(up) * 4.4);',
    '    skyCol += vec3(0.12, 0.025, 0.01) * emberBand;',
    '    fragColor = vec4(skyCol, 1.0);',
    '    return;',
    '  }',
    '',
    '  if (uIsEnd > 0.5) {',
    '    // Iconic dark violet-black End void with subtle cosmic static & twinkling purple stars',
    '    vec3 ad = abs(dir);',
    '    vec2 fUV;',
    '    float fId;',
    '    if (ad.x >= ad.y && ad.x >= ad.z) { fUV = dir.yz / max(ad.x, 0.001); fId = dir.x > 0.0 ? 1.0 : 2.0; }',
    '    else if (ad.y >= ad.x && ad.y >= ad.z) { fUV = dir.xz / max(ad.y, 0.001); fId = dir.y > 0.0 ? 3.0 : 4.0; }',
    '    else { fUV = dir.xy / max(ad.z, 0.001); fId = dir.z > 0.0 ? 5.0 : 6.0; }',
    '    float grain = hash31(vec3(floor(fUV * 26.0), fId + 11.0));',
    '    float nebula = exp(-abs(up) * 3.2);',
    '    skyCol += vec3(0.09, 0.035, 0.14) * nebula + vec3(0.05, 0.02, 0.09) * grain * 0.65;',
    '    vec2 eCell = floor(fUV * 44.0);',
    '    vec2 eLoc = fract(fUV * 44.0) - 0.5;',
    '    float ernd = hash31(vec3(eCell, fId + 31.0));',
    '    if (ernd > 0.968 && max(abs(eLoc.x), abs(eLoc.y)) < 0.24) {',
    '      float tw = 0.65 + 0.35 * sin(uTime * (1.8 + fract(ernd * 41.0) * 2.5) + ernd * 90.0);',
    '      vec3 sCol = mix(vec3(0.68, 0.42, 0.98), vec3(0.76, 0.92, 1.0), fract(ernd * 73.0));',
    '      skyCol += sCol * (0.45 + 0.55 * ((ernd - 0.968) / 0.032)) * tw;',
    '    }',
    '    fragColor = vec4(skyCol, 1.0);',
    '    return;',
    '  }',
    '',
    '  vec3 sunDir = normalize(uSunDir + vec3(0.0, 1e-6, 0.0));',
    '  float sunDot = dot(dir, sunDir);',
    '  float clearSky = clamp(1.0 - uRain, 0.0, 1.0);',
    '',
    '  // Warm sunrise / sunset horizon glow around sun',
    '  float horizonMask = exp(-abs(up) * 5.2);',
    '  float sunAzimuth = pow(max(sunDot, 0.0), 3.0);',
    '  vec3 glowCol = mix(vec3(1.0, 0.92, 0.72), vec3(1.0, 0.44, 0.18), uTwilight);',
    '  skyCol += glowCol * (sunAzimuth * horizonMask * (0.28 + 0.62 * uTwilight) * clearSky);',
    '',
    '  // Fallback Sun, Moon & Stars (disabled when MC.Atmosphere renders celestials so only ONE sun & ONE moon exist)',
    '  if (uDrawCelestials > 0.5) {',
    '    vec3 refAxis = abs(sunDir.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);',
    '    vec3 sunRight = normalize(cross(refAxis, sunDir));',
    '    vec3 sunUp = cross(sunDir, sunRight);',
    '',
    '    if (sunDot > 0.0 && up > -0.15) {',
    '      float su = dot(dir, sunRight) / max(sunDot, 0.001);',
    '      float sv = dot(dir, sunUp) / max(sunDot, 0.001);',
    '      float boxDist = max(abs(su), abs(sv));',
    '      float horizonFade = smoothstep(-0.08, 0.04, up) * clearSky;',
    '      float sunHalo = exp(-boxDist * 6.5) * 0.42 * horizonFade;',
    '      skyCol += mix(vec3(1.0, 0.96, 0.82), vec3(1.0, 0.60, 0.25), uTwilight) * sunHalo;',
    '      if (boxDist < 0.082) {',
    '        vec3 sunCore = mix(vec3(1.0, 0.98, 0.86), vec3(1.0, 0.82, 0.52), uTwilight);',
    '        float edge = smoothstep(0.082, 0.072, boxDist);',
    '        skyCol = mix(skyCol, sunCore * 1.18, edge * horizonFade);',
    '      }',
    '    }',
    '',
    '    vec3 moonDir = -sunDir;',
    '    float moonDot = dot(dir, moonDir);',
    '    if (moonDot > 0.0 && up > -0.15) {',
    '      float mu = dot(dir, sunRight) / max(moonDot, 0.001);',
    '      float mv = dot(dir, sunUp) / max(moonDot, 0.001);',
    '      float mBox = max(abs(mu), abs(mv));',
    '      float mFade = smoothstep(-0.08, 0.04, up) * (1.0 - uDayFactor * 0.88) * clearSky;',
    '      float mHalo = exp(-mBox * 9.0) * 0.22 * mFade;',
    '      skyCol += vec3(0.68, 0.78, 1.0) * mHalo;',
    '      if (mBox < 0.064) {',
    '        vec2 mGrid = floor((vec2(mu, mv) / 0.064 + 1.0) * 4.0);',
    '        float crater = hash31(vec3(mGrid, 7.0));',
    '        vec3 moonCol = mix(vec3(0.82, 0.86, 0.94), vec3(0.98, 0.99, 1.0), smoothstep(0.25, 0.75, crater));',
    '        float edge = smoothstep(0.064, 0.056, mBox);',
    '        skyCol = mix(skyCol, moonCol, edge * mFade);',
    '      }',
    '    }',
    '',
    '    float starVis = (1.0 - smoothstep(-0.08, 0.16, sunDir.y)) * smoothstep(0.02, 0.20, up) * clearSky;',
    '    if (starVis > 0.01) {',
    '      vec3 ad = abs(dir);',
    '      vec2 faceUV;',
    '      float faceId;',
    '      if (ad.x >= ad.y && ad.x >= ad.z) {',
    '        faceUV = dir.yz / max(ad.x, 0.001);',
    '        faceId = dir.x > 0.0 ? 1.0 : 2.0;',
    '      } else if (ad.y >= ad.x && ad.y >= ad.z) {',
    '        faceUV = dir.xz / max(ad.y, 0.001);',
    '        faceId = dir.y > 0.0 ? 3.0 : 4.0;',
    '      } else {',
    '        faceUV = dir.xy / max(ad.z, 0.001);',
    '        faceId = dir.z > 0.0 ? 5.0 : 6.0;',
    '      }',
    '      vec2 cell2 = floor(faceUV * 52.0);',
    '      vec2 local2 = fract(faceUV * 52.0) - 0.5;',
    '      float rnd = hash31(vec3(cell2, faceId));',
    '      if (rnd > 0.980) {',
    '        float sqDist = max(abs(local2.x), abs(local2.y));',
    '        if (sqDist < 0.24) {',
    '          float twinkle = 0.70 + 0.30 * sin(uTime * (2.2 + fract(rnd * 37.0) * 3.0) + rnd * 120.0);',
    '          float bright = (rnd - 0.980) / 0.020;',
    '          vec3 starTint = mix(vec3(0.80, 0.90, 1.0), vec3(1.0, 0.96, 0.86), fract(rnd * 91.0));',
    '          skyCol += starTint * (0.55 + 0.65 * bright) * twinkle * starVis;',
    '        }',
    '      }',
    '    }',
    '  }',
    '',
    '  fragColor = vec4(skyCol, 1.0);',
    '}'
  ].join('\n');

  var CLOUD_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in float aShade;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uCloudOffset;',
    'uniform vec3 uCamPos;',
    'out float vShade;',
    'out float vDist;',
    'void main() {',
    '  vec3 worldPos = aPos + uCloudOffset;',
    '  vec2 d = worldPos.xz - uCamPos.xz;',
    '  vDist = length(d);',
    '  vShade = aShade;',
    '  gl_Position = uViewProj * vec4(worldPos, 1.0);',
    '}'
  ].join('\n');

  var CLOUD_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in float vShade;',
    'in float vDist;',
    'out vec4 fragColor;',
    'uniform vec3 uCloudCol;',
    'uniform vec3 uFogCol;',
    'uniform float uFogStart;',
    'uniform float uFogEnd;',
    'uniform float uCloudAlpha;',
    'void main() {',
    '  float fade = 1.0 - smoothstep(uFogStart * 0.9, max(uFogEnd * 1.45, 220.0), vDist);',
    '  if (fade <= 0.005) discard;',
    '  vec3 col = mix(uFogCol, uCloudCol * vShade, fade);',
    '  fragColor = vec4(col, uCloudAlpha * fade);',
    '}'
  ].join('\n');

  var TERRAIN_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in vec2 aUV;',
    'layout(location = 2) in float aTexLayer;',
    'layout(location = 3) in float aNormalId;',
    'layout(location = 4) in float aAO;',
    'layout(location = 5) in float aLight;',
    'uniform mat4 uViewProj;',
    'uniform float uSmoothLight;',
    'out vec2 vUV;',
    'out float vTexLayer;',
    'out float vShade;',
    'out float vAO;',
    'out float vSky;',
    'out float vBlk;',
    'out vec3 vTint;',
    'out vec3 vWorldPos;',
    'out float vUpFactor;',
    'out float vSubmerged;',
    'void main() {',
    '  gl_Position = uViewProj * vec4(aPos, 1.0);',
    '  vWorldPos = aPos;',
    '  vUV = aUV;',
    '  vTexLayer = aTexLayer;',
    '  vAO = mix(1.0, clamp(aAO, 0.4, 1.0), uSmoothLight);',
    '  int packed = int(round(aLight));',
    '  vSky = clamp(float((packed >> 4) & 15) / 15.0, 0.0, 1.0);',
    '  vBlk = clamp(float(packed & 15) / 15.0, 0.0, 1.0);',
    '  vSubmerged = float((packed >> 23) & 1);',
    '  int tint15 = (packed >> 8) & 32767;',
    '  if (tint15 > 0) {',
    '    vTint = vec3(',
    '      float(tint15 & 31) / 31.0,',
    '      float((tint15 >> 5) & 31) / 31.0,',
    '      float((tint15 >> 10) & 31) / 31.0',
    '    );',
    '  } else {',
    '    vTint = vec3(1.0);',
    '  }',
    '  int nid = int(floor(aNormalId + 0.5));',
    '  float sh = 0.82;',
    '  float upF = 0.45;',
    '  if (nid == 0) { sh = 1.00; upF = 1.00; }',
    '  else if (nid == 1) { sh = 0.56; upF = 0.06; }',
    '  else if (nid == 2) sh = 0.82;',
    '  else if (nid == 3) sh = 0.78;',
    '  else if (nid == 4) sh = 0.88;',
    '  else if (nid == 5) sh = 0.72;',
    '  vShade = sh;',
    '  vUpFactor = upF;',
    '}'
  ].join('\n');

  var TERRAIN_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2DArray;',
    'in vec2 vUV;',
    'in float vTexLayer;',
    'in float vShade;',
    'in float vAO;',
    'in float vSky;',
    'in float vBlk;',
    'in vec3 vTint;',
    'in vec3 vWorldPos;',
    'in float vUpFactor;',
    'in float vSubmerged;',
    'out vec4 fragColor;',
    'uniform highp sampler2DArray uTexArray;',
    'uniform float uAlphaTest;',
    'uniform float uTime;',
    'uniform vec3 uSkyLightCol;',
    'uniform vec3 uAmbientCol;',
    'uniform float uBlockFlicker;',
    'uniform float uNightVision;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uFogCol;',
    'uniform float uFogStart;',
    'uniform float uFogEnd;',
    'uniform vec3 uDynLightPos;',
    'uniform vec3 uDynLightColor;',
    'uniform float uDynLightRadius;',
    'uniform float uWaterCaustics;',
    'uniform float uWaterLevel;',
    'uniform float uDayFactor;',
    'uniform float uUnderwater;',
    'float causticHash(vec2 p) {',
    '  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);',
    '}',
    'float causticVoronoi(vec2 p, float t) {',
    '  vec2 n = floor(p);',
    '  vec2 f = fract(p);',
    '  float md = 8.0;',
    '  float md2 = 8.0;',
    '  for (int j = -1; j <= 1; j++) {',
    '    for (int i = -1; i <= 1; i++) {',
    '      vec2 g = vec2(float(i), float(j));',
    '      float h = causticHash(n + g);',
    '      vec2 o = 0.5 + 0.38 * sin(t * 1.15 + 6.2831 * vec2(h, fract(h * 17.3)));',
    '      vec2 r = g + o - f;',
    '      float d = dot(r, r);',
    '      if (d < md) { md2 = md; md = d; }',
    '      else if (d < md2) { md2 = d; }',
    '    }',
    '  }',
    '  float edge = sqrt(md2) - sqrt(md);',
    '  return smoothstep(0.24, 0.0, edge);',
    '}',
    'void main() {',
    '  float maxLayer = float(textureSize(uTexArray, 0).z - 1);',
    '  float layer = clamp(floor(vTexLayer + 0.5), 0.0, maxLayer);',
    '  vec2 sampleUV = vUV;',
    '  bool isFire = abs(layer - 72.0) < 0.5 || abs(layer - 140.0) < 0.5;',
    '  bool isSoulFire = abs(layer - 147.0) < 0.5;',
    '  if (isFire || isSoulFire) {',
    '    float sway = sin(uTime * 11.5 + vWorldPos.x * 3.7 + vWorldPos.z * 2.9 + vUV.y * 5.2) * 0.065 * (1.0 - vUV.y);',
    '    float rise = fract(uTime * 1.45 + vWorldPos.x * 0.37 + vWorldPos.z * 0.53);',
    '    float flick = sin(rise * 6.28318 + vUV.x * 6.0) * 0.045 * (1.0 - vUV.y);',
    '    sampleUV.x = fract(vUV.x + sway);',
    '    sampleUV.y = clamp(vUV.y + flick, 0.0, 0.999);',
    '  }',
    '  vec4 tex = texture(uTexArray, vec3(sampleUV, layer));',
    '  if (uAlphaTest > 0.5 && tex.a < 0.5) discard;',
    '',
    '  vec3 skyL = uSkyLightCol * pow(max(vSky, 0.0), 1.12);',
    '  vec3 blkL = vec3(1.0, 0.78, 0.52) * pow(max(vBlk, 0.0), 1.3) * (1.12 * uBlockFlicker);',
    '  vec3 lightCol = max(skyL, blkL) + min(skyL, blkL) * 0.25 + uAmbientCol;',
    '  if (uDynLightRadius > 0.01) {',
    '    vec3 dVec = vWorldPos - uDynLightPos;',
    '    float dDist = length(dVec);',
    '    if (dDist < uDynLightRadius) {',
    '      float normD = dDist / uDynLightRadius;',
    '      float smoothEdge = clamp(1.0 - normD * normD, 0.0, 1.0);',
    '      float invSq = 1.0 / (1.0 + 0.18 * dDist * dDist);',
    '      float dynFlick = 1.0 + sin(uTime * 7.3) * 0.03 + sin(uTime * 13.7) * 0.014;',
    '      float atten = smoothEdge * smoothEdge * invSq * dynFlick;',
    '      vec3 dynL = uDynLightColor * (atten * 1.22);',
    '      lightCol = max(lightCol, dynL) + min(lightCol, dynL) * 0.16;',
    '    }',
    '  }',
    '  if (uWaterCaustics > 0.5 && vSubmerged > 0.5 && !isFire && !isSoulFire && vSky > 0.04 && uDayFactor > 0.04) {',
    '    float depth = (vWorldPos.y < uWaterLevel + 0.20)',
    '      ? max(0.0, uWaterLevel - vWorldPos.y)',
    '      : max(0.6, (1.0 - vSky) * 7.5);',
    '    float skyWaterMask = (uUnderwater > 0.5)',
    '      ? smoothstep(0.03, 0.18, vSky)',
    '      : smoothstep(0.04, 0.22, vSky);',
    '    float depthFade = smoothstep(0.0, 0.35, depth) * exp(-depth * 0.055);',
    '    float cStrength = vSubmerged * skyWaterMask * depthFade * uDayFactor * vUpFactor;',
    '    if (cStrength > 0.005) {',
    '      vec2 cuv = vWorldPos.xz * 0.52 + vec2(vWorldPos.y * 0.14, -vWorldPos.y * 0.11);',
    '      float vRidge = causticVoronoi(cuv + vec2(uTime * 0.16, uTime * 0.11), uTime);',
    '      float waveInterf = 0.5 + 0.5 * sin(cuv.x * 5.2 + uTime * 1.9 + cos(cuv.y * 4.6 - uTime * 1.4));',
    '      float caustic = clamp(vRidge * 0.78 + vRidge * waveInterf * 0.38, 0.0, 1.0);',
    '      lightCol += vec3(0.46, 0.86, 1.0) * (caustic * 0.44 * cStrength);',
    '    }',
    '  }',
    '  if (uNightVision > 0.001) {',
    '    vec3 nvFloor = vec3(0.88, 0.92, 1.02);',
    '    lightCol = mix(lightCol, max(lightCol, nvFloor), clamp(uNightVision, 0.0, 1.0));',
    '  }',
    '',
    '  // Self-luminous boost for torch flame, lit furnace hearth, glowstone, fire, soul fire, lantern, shroomlight, redstone & End eye',
    '  if (isSoulFire) {',
    '    float sfPulse = 1.06 + 0.14 * sin(uTime * 13.0 + vWorldPos.x * 3.9 + vWorldPos.z * 3.5);',
    '    lightCol = max(lightCol, vec3(0.56, 1.16, 1.32) * sfPulse);',
    '  } else if (isFire) {',
    '    float fPulse = 1.06 + 0.14 * sin(uTime * 14.0 + vWorldPos.x * 4.1 + vWorldPos.z * 3.7);',
    '    lightCol = max(lightCol, vec3(1.24, 1.04, 0.78) * fPulse);',
    '  } else if (abs(layer - 66.0) < 0.5 || abs(layer - 97.0) < 0.5 || abs(layer - 177.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(1.14, 0.98, 0.74));',
    '  } else if (abs(layer - 41.0) < 0.5 || abs(layer - 137.0) < 0.5 || abs(layer - 138.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(1.10, 0.95, 0.74));',
    '  } else if (abs(layer - 215.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(1.06, 0.88, 0.56));',
    '  } else if (abs(layer - 221.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(0.86, 0.64, 1.12));',
    '  } else if (abs(layer - 224.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(0.36, 0.92, 1.02));',
    '  } else if (abs(layer - 93.0) < 0.5 || abs(layer - 123.0) < 0.5 || abs(layer - 130.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(1.14, 0.44, 0.38));',
    '  } else if (abs(layer - 80.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(0.74, 1.08, 0.88));',
    '  } else if (abs(layer - 35.0) < 0.5) {',
    '    float hot = clamp((tex.r - tex.b) * 1.6, 0.0, 1.0);',
    '    lightCol = mix(lightCol, max(lightCol, vec3(1.12, 0.92, 0.72)), hot);',
    '  }',
    '',
    '  float shadeAO = (isFire || isSoulFire) ? 1.0 : (vShade * vAO);',
    '  vec3 lit = (tex.rgb * vTint) * lightCol * shadeAO;',
    '  float dist = length(vWorldPos - uCamPos);',
    '  float fogF = clamp((dist - uFogStart) / max(uFogEnd - uFogStart, 0.001), 0.0, 1.0);',
    '  fogF = fogF * fogF * (3.0 - 2.0 * fogF);',
    '  fragColor = vec4(mix(lit, uFogCol, fogF), 1.0);',
    '}'
  ].join('\n');

  var TRANS_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in vec2 aUV;',
    'layout(location = 2) in float aTexLayer;',
    'layout(location = 3) in float aTopFlag;',
    'layout(location = 4) in float aLight;',
    'uniform mat4 uViewProj;',
    'uniform float uTime;',
    'out vec2 vUV;',
    'out float vTexLayer;',
    'out float vTopFlag;',
    'out float vSky;',
    'out float vBlk;',
    'out vec3 vWorldPos;',
    'void main() {',
    '  vec3 pos = aPos;',
    '  float layer = floor(aTexLayer + 0.5);',
    '  // Spatially uniform tide avoids T-junction cracks between greedy quads across chunk borders.',
    '  if (aTopFlag > 0.5 && aTopFlag < 1.5) {',
    '    if (abs(layer - 13.0) < 0.5) {',
    '      pos.y += sin(uTime * 1.8) * 0.008;',
    '    } else if (abs(layer - 14.0) < 0.5) {',
    '      pos.y += sin(uTime * 1.3) * 0.006;',
    '    }',
    '  }',
    '  vWorldPos = pos;',
    '  vUV = aUV;',
    '  vTexLayer = aTexLayer;',
    '  vTopFlag = aTopFlag;',
    '  vSky = clamp(floor(aLight / 16.0) / 15.0, 0.0, 1.0);',
    '  vBlk = clamp(mod(aLight, 16.0) / 15.0, 0.0, 1.0);',
    '  gl_Position = uViewProj * vec4(pos, 1.0);',
    '}'
  ].join('\n');

  var TRANS_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2DArray;',
    'in vec2 vUV;',
    'in float vTexLayer;',
    'in float vTopFlag;',
    'in float vSky;',
    'in float vBlk;',
    'in vec3 vWorldPos;',
    'out vec4 fragColor;',
    'uniform highp sampler2DArray uTexArray;',
    'uniform float uTime;',
    'uniform vec3 uSkyLightCol;',
    'uniform vec3 uAmbientCol;',
    'uniform vec3 uSkyReflectCol;',
    'uniform vec3 uZenithCol;',
    'uniform vec3 uCloudCol;',
    'uniform vec3 uSunDir;',
    'uniform float uDayFactor;',
    'uniform float uTwilight;',
    'uniform float uRain;',
    'uniform float uBlockFlicker;',
    'uniform float uNightVision;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uFogCol;',
    'uniform float uFogStart;',
    'uniform float uFogEnd;',
    'uniform float uUnderwater;',
    'uniform float uWaterReflections;',
    'uniform vec3 uDynLightPos;',
    'uniform vec3 uDynLightColor;',
    'uniform float uDynLightRadius;',
    'void main() {',
    '  float maxLayer = float(textureSize(uTexArray, 0).z - 1);',
    '  float layer = clamp(floor(vTexLayer + 0.5), 0.0, maxLayer);',
    '  vec3 skyL = uSkyLightCol * pow(max(vSky, 0.0), 1.12);',
    '  vec3 blkL = vec3(1.0, 0.78, 0.52) * pow(max(vBlk, 0.0), 1.3) * (1.12 * uBlockFlicker);',
    '  vec3 lightCol = max(skyL, blkL) + min(skyL, blkL) * 0.25 + uAmbientCol;',
    '  if (uDynLightRadius > 0.01) {',
    '    vec3 dVec = vWorldPos - uDynLightPos;',
    '    float dDist = length(dVec);',
    '    if (dDist < uDynLightRadius) {',
    '      float normD = dDist / uDynLightRadius;',
    '      float smoothEdge = clamp(1.0 - normD * normD, 0.0, 1.0);',
    '      float invSq = 1.0 / (1.0 + 0.18 * dDist * dDist);',
    '      float dynFlick = 1.0 + sin(uTime * 7.3) * 0.03 + sin(uTime * 13.7) * 0.014;',
    '      float atten = smoothEdge * smoothEdge * invSq * dynFlick;',
    '      vec3 dynL = uDynLightColor * (atten * 1.18);',
    '      lightCol = max(lightCol, dynL) + min(lightCol, dynL) * 0.16;',
    '    }',
    '  }',
    '  if (uNightVision > 0.001) {',
    '    lightCol = mix(lightCol, max(lightCol, vec3(0.88, 0.92, 1.02)), clamp(uNightVision, 0.0, 1.0));',
    '  }',
    '  vec3 V = normalize(uCamPos - vWorldPos + vec3(0.0, 1e-5, 0.0));',
    '',
    '  vec3 col;',
    '  float alpha;',
    '',
    '  if (abs(layer - 13.0) < 0.5) {',
    '    // Water: continuous world-space UVs for zero seams across greedy quads & chunk borders',
    '    vec2 wuv = (vTopFlag > 0.5) ? vWorldPos.xz : vec2(vWorldPos.x + vWorldPos.z, -vWorldPos.y);',
    '    vec2 uvA = wuv + uTime * vec2(0.055, 0.037);',
    '    vec2 uvB = wuv * 1.25 + uTime * vec2(-0.041, 0.059);',
    '    vec4 tA = texture(uTexArray, vec3(uvA, 13.0));',
    '    vec4 tB = texture(uTexArray, vec3(uvB, 13.0));',
    '    vec3 waterBase = mix(tA.rgb, tB.rgb, 0.45) * lightCol;',
    '    float shade = (vTopFlag > 0.5) ? 1.0 : 0.82;',
    '    col = waterBase * shade;',
    '    if (vTopFlag > 0.5) {',
    '      if (uWaterReflections > 0.5) {',
    '        vec2 wp = vWorldPos.xz;',
    '        // Dual-octave animated wave normals (broad swells + crisp cross-ripples)',
    '        float nx1 = cos(wp.x * 1.45 + wp.y * 0.85 + uTime * 1.95) * 0.075',
    '                  + cos(wp.x * 0.95 - wp.y * 1.65 + uTime * 1.55) * 0.055;',
    '        float nz1 = sin(wp.x * 1.10 - wp.y * 1.45 + uTime * 1.75) * 0.075',
    '                  + sin(wp.x * 1.55 + wp.y * 0.80 - uTime * 1.35) * 0.055;',
    '        float nx2 = cos(wp.x * 3.85 - wp.y * 2.40 + uTime * 3.25) * 0.048',
    '                  + cos(wp.x * 2.75 + wp.y * 4.10 - uTime * 2.85) * 0.036;',
    '        float nz2 = sin(wp.x * 2.65 + wp.y * 3.70 + uTime * 3.05) * 0.048',
    '                  + sin(wp.x * 4.25 - wp.y * 2.15 - uTime * 2.55) * 0.036;',
    '        vec3 N = normalize(vec3(nx1 + nx2, 1.0, nz1 + nz2));',
    '        float ndotv = abs(dot(N, V));',
    '        float fresnel = clamp(0.04 + 0.96 * pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.4), 0.0, 1.0);',
    '        // Depth absorption shift: richer ocean depth looking straight down, lighter turquoise at shallow angles',
    '        vec3 deepWater = waterBase * vec3(0.76, 0.89, 1.06);',
    '        vec3 shallowWater = waterBase * vec3(0.95, 1.05, 1.04);',
    '        col = mix(shallowWater, deepWater, clamp(ndotv * 0.85, 0.0, 1.0));',
    '        // Fresnel sky + procedural cloud reflection tinting',
    '        vec3 R = reflect(-V, N);',
    '        float ry = clamp(R.y, 0.0, 1.0);',
    '        vec3 reflSky = mix(uSkyReflectCol, uZenithCol, pow(ry, 0.58));',
    '        vec2 cloudProj = R.xz / max(ry + 0.22, 0.22) * 0.55 + vec2(uTime * 0.035, 0.0);',
    '        float cWaveA = sin(cloudProj.x * 1.8 + cos(cloudProj.y * 1.4));',
    '        float cWaveB = cos(cloudProj.y * 2.3 - sin(cloudProj.x * 1.6));',
    '        float cloudMask = smoothstep(0.32, 0.78, 0.5 + 0.5 * (cWaveA * 0.55 + cWaveB * 0.45));',
    '        float cloudVis = (1.0 - uUnderwater) * (1.0 - uRain * 0.65) * smoothstep(0.02, 0.25, ry);',
    '        reflSky = mix(reflSky, uCloudCol, cloudMask * 0.34 * cloudVis);',
    '        col = mix(col, reflSky, fresnel * 0.68 * (1.0 - uUnderwater * 0.72));',
    '        // Shimmering sun path & wave-crest specular highlights',
    '        vec3 sunDir = normalize(uSunDir + vec3(0.0, 1e-6, 0.0));',
    '        vec3 H = normalize(sunDir + V + vec3(0.0, 1e-6, 0.0));',
    '        float ndoth = max(dot(N, H), 0.0);',
    '        float specTight = pow(ndoth, 88.0);',
    '        float rippleSpark = 0.65 + 0.35 * sin(wp.x * 6.5 - wp.y * 5.2 + uTime * 4.4);',
    '        float specPath = pow(ndoth, 18.0) * 0.24 * rippleSpark;',
    '        vec3 sunTint = mix(vec3(1.0, 0.96, 0.86), vec3(1.0, 0.68, 0.38), uTwilight);',
    '        float sunVis = uDayFactor * (1.0 - uUnderwater) * (1.0 - uRain * 0.82);',
    '        col += sunTint * (specTight * 0.78 + specPath) * sunVis;',
    '        // Subtle shoreline / wave-crest foam',
    '        float crest = smoothstep(0.11, 0.20, abs(nx1 + nx2) + abs(nz1 + nz2));',
    '        float foamNoise = 0.5 + 0.5 * sin(wp.x * 5.3 + wp.y * 4.7 + uTime * 2.2);',
    '        float edgeFoam = crest * foamNoise * 0.14 * (0.45 + 0.55 * uDayFactor) * (1.0 - uUnderwater);',
    '        col = mix(col, vec3(0.92, 0.97, 1.0) * max(lightCol, vec3(0.35)), edgeFoam);',
    '        alpha = clamp(0.62 + fresnel * 0.30 + edgeFoam * 0.25, 0.60, 0.92);',
    '      } else {',
    '        float ndotv = abs(V.y);',
    '        float fresnel = pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.0);',
    '        col = mix(col, uSkyReflectCol, fresnel * 0.35 * (1.0 - uUnderwater * 0.7));',
    '        alpha = clamp(0.68 + fresnel * 0.18, 0.64, 0.88);',
    '      }',
    '    } else {',
    '      if (uWaterReflections > 0.5) {',
    '        float lipFoam = smoothstep(0.74, 0.94, fract(vWorldPos.y)) * (0.45 + 0.55 * sin(vWorldPos.x * 4.2 + vWorldPos.z * 4.2 + uTime * 3.1));',
    '        col = mix(col, vec3(0.90, 0.96, 1.0) * max(lightCol, vec3(0.35)), clamp(lipFoam * 0.22, 0.0, 0.24));',
    '      }',
    '      alpha = 0.72;',
    '    }',
    '  } else if (abs(layer - 14.0) < 0.5) {',
    '    // Lava: seamless world-space slow glowing bubbling scroll',
    '    vec2 lwuv = (vTopFlag > 0.5) ? vWorldPos.xz : vec2(vWorldPos.x + vWorldPos.z, -vWorldPos.y);',
    '    vec2 luvA = lwuv + uTime * vec2(0.022, 0.015);',
    '    vec2 luvB = lwuv * 0.85 + uTime * vec2(-0.014, 0.024);',
    '    vec4 lA = texture(uTexArray, vec3(luvA, 14.0));',
    '    vec4 lB = texture(uTexArray, vec3(luvB, 14.0));',
    '    float pulse = 0.94 + 0.08 * sin(uTime * 2.4 + vWorldPos.x * 1.3 + vWorldPos.z * 1.1);',
    '    col = mix(lA.rgb, lB.rgb, 0.42) * vec3(1.16, 1.04, 0.88) * pulse;',
    '    alpha = 0.96;',
    '  } else if (vTopFlag > 2.5 || abs(layer - 81.0) < 0.5) {',
    '    // End Portal: deep multi-layer parallax cosmic starfield',
    '    vec2 pv = vWorldPos.xz - V.xz * (0.45 / max(abs(V.y), 0.18));',
    '    vec2 p1 = pv * 0.45 + vec2(uTime * 0.03, -uTime * 0.02);',
    '    vec2 p2 = pv * 0.92 + vec2(-uTime * 0.05, uTime * 0.035);',
    '    vec4 sA = texture(uTexArray, vec3(p1, layer));',
    '    vec4 sB = texture(uTexArray, vec3(p2, layer));',
    '    float st1 = fract(sin(dot(floor(p1 * 18.0), vec2(127.1, 311.7))) * 43758.5453);',
    '    float st2 = fract(sin(dot(floor(p2 * 26.0), vec2(269.5, 183.3))) * 43758.5453);',
    '    vec3 cosmos = vec3(0.02, 0.015, 0.05) + sA.rgb * vec3(0.45, 0.55, 0.85) + sB.rgb * vec3(0.55, 0.35, 0.85);',
    '    if (st1 > 0.965) cosmos += vec3(0.55, 0.95, 0.92) * 0.9;',
    '    if (st2 > 0.972) cosmos += vec3(0.85, 0.55, 1.0) * 0.9;',
    '    col = cosmos;',
    '    alpha = 0.98;',
    '  } else if (abs(layer - 67.0) < 0.5 || vTopFlag > 1.5) {',
    '    // Nether Portal: animated swirling violet energy + luminous pulse',
    '    vec2 puv = vUV;',
    '    vec2 c = puv - 0.5;',
    '    float r = length(c);',
    '    float ang = atan(c.y, c.x) + uTime * 1.5 - r * 3.4;',
    '    vec2 swirlUV = vec2(cos(ang), sin(ang)) * r + 0.5;',
    '    vec2 distUV = mix(puv, swirlUV, 0.48) + vec2(sin(puv.y * 6.283 + uTime * 2.7), cos(puv.x * 6.283 - uTime * 2.2)) * 0.045;',
    '    vec4 pA = texture(uTexArray, vec3(distUV, 67.0));',
    '    vec4 pB = texture(uTexArray, vec3(puv * 1.25 - uTime * vec2(0.14, 0.22), 67.0));',
    '    float pulse = 0.90 + 0.16 * sin(uTime * 3.4 + vWorldPos.x * 0.9 + vWorldPos.y * 1.3 + vWorldPos.z * 0.9);',
    '    col = mix(pA.rgb, pB.rgb, 0.42) * vec3(1.18, 0.86, 1.34) * pulse;',
    '    alpha = clamp(0.76 + 0.06 * sin(uTime * 2.8 + r * 6.0), 0.72, 0.84);',
    '  } else {',
    '    // Glass, Ice, and other translucent blocks',
    '    vec4 tex = texture(uTexArray, vec3(vUV, layer));',
    '    if (tex.a < 0.02) discard;',
    '    float shade = (vTopFlag > 0.5) ? 1.0 : 0.88;',
    '    col = tex.rgb * lightCol * shade;',
    '    if (abs(layer - 11.0) < 0.5) {',
    '      float fres = pow(clamp(1.0 - abs(V.y), 0.0, 1.0), 3.0);',
    '      col = mix(col, uSkyReflectCol * 0.95, fres * 0.25);',
    '    }',
    '    alpha = tex.a;',
    '  }',
    '',
    '  float dist = length(vWorldPos - uCamPos);',
    '  float fogF = clamp((dist - uFogStart) / max(uFogEnd - uFogStart, 0.001), 0.0, 1.0);',
    '  fogF = fogF * fogF * (3.0 - 2.0 * fogF);',
    '  fragColor = vec4(mix(col, uFogCol, fogF), alpha);',
    '}'
  ].join('\n');

  var BOX_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in vec2 aUV;',
    'layout(location = 2) in float aNormalId;',
    'layout(location = 3) in vec3 aNormal;',
    'uniform mat4 uMVP;',
    'uniform mat4 uModel;',
    'out vec2 vUV;',
    'out float vNormalId;',
    'out vec3 vWorldNormal;',
    'out vec3 vWorldPos;',
    'void main() {',
    '  vec4 wp = uModel * vec4(aPos, 1.0);',
    '  vWorldPos = wp.xyz;',
    '  vWorldNormal = normalize(mat3(uModel) * aNormal + vec3(0.0, 1e-6, 0.0));',
    '  vUV = aUV;',
    '  vNormalId = aNormalId;',
    '  gl_Position = uMVP * vec4(aPos, 1.0);',
    '}'
  ].join('\n');

  var BOX_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2DArray;',
    'in vec2 vUV;',
    'in float vNormalId;',
    'in vec3 vWorldNormal;',
    'in vec3 vWorldPos;',
    'out vec4 fragColor;',
    'uniform highp sampler2DArray uTexArray;',
    'uniform vec4 uFaceLayersA;',
    'uniform vec2 uFaceLayersB;',
    'uniform vec4 uColor;',
    'uniform vec3 uSkyLightCol;',
    'uniform vec3 uAmbientCol;',
    'uniform float uLight;',
    'uniform float uBlockFlicker;',
    'uniform float uNightVision;',
    'uniform float uFlash;',
    'uniform float uIsCrack;',
    'uniform float uSharpTex;',
    'uniform float uApplyFog;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uFogCol;',
    'uniform float uFogStart;',
    'uniform float uFogEnd;',
    'uniform float uTime;',
    'uniform vec3 uDynLightPos;',
    'uniform vec3 uDynLightColor;',
    'uniform float uDynLightRadius;',
    'void main() {',
    '  int nid = int(floor(vNormalId + 0.5));',
    '  float layer = uFaceLayersA.x;',
    '  if (nid == 1) layer = uFaceLayersA.y;',
    '  else if (nid == 2) layer = uFaceLayersA.z;',
    '  else if (nid == 3) layer = uFaceLayersA.w;',
    '  else if (nid == 4) layer = uFaceLayersB.x;',
    '  else if (nid == 5) layer = uFaceLayersB.y;',
    '  ivec3 tdim = textureSize(uTexArray, 0);',
    '  float maxLayer = float(tdim.z - 1);',
    '  layer = clamp(floor(layer + 0.5), 0.0, maxLayer);',
    '',
    '  vec4 tex;',
    '  if (uSharpTex > 0.5) {',
    '    ivec2 tc = clamp(ivec2(floor(fract(vUV) * vec2(tdim.xy))), ivec2(0), tdim.xy - ivec2(1));',
    '    tex = texelFetch(uTexArray, ivec3(tc, int(layer)), 0);',
    '  } else {',
    '    tex = texture(uTexArray, vec3(vUV, layer));',
    '  }',
    '  if (uIsCrack > 0.5) {',
    '    if (tex.a < 0.05) discard;',
    '    fragColor = vec4(tex.rgb * uColor.rgb, tex.a * uColor.a);',
    '    return;',
    '  }',
    '  if (tex.a < 0.05) discard;',
    '',
    '  float sky = clamp(floor(uLight / 16.0) / 15.0, 0.0, 1.0);',
    '  float blk = clamp(mod(uLight, 16.0) / 15.0, 0.0, 1.0);',
    '  vec3 skyL = uSkyLightCol * pow(max(sky, 0.0), 1.12);',
    '  vec3 blkL = vec3(1.0, 0.78, 0.52) * pow(max(blk, 0.0), 1.3) * (1.12 * uBlockFlicker);',
    '  vec3 lightCol = max(skyL, blkL) + min(skyL, blkL) * 0.25 + max(uAmbientCol, vec3(0.06, 0.065, 0.075));',
    '  if (uDynLightRadius > 0.01) {',
    '    vec3 dVec = vWorldPos - uDynLightPos;',
    '    float dDist = length(dVec);',
    '    if (dDist < uDynLightRadius) {',
    '      float normD = dDist / uDynLightRadius;',
    '      float smoothEdge = clamp(1.0 - normD * normD, 0.0, 1.0);',
    '      float invSq = 1.0 / (1.0 + 0.18 * dDist * dDist);',
    '      float dynFlick = 1.0 + sin(uTime * 7.3) * 0.03 + sin(uTime * 13.7) * 0.014;',
    '      float atten = smoothEdge * smoothEdge * invSq * dynFlick;',
    '      vec3 dynL = uDynLightColor * (atten * 1.22);',
    '      lightCol = max(lightCol, dynL) + min(lightCol, dynL) * 0.16;',
    '    }',
    '  }',
    '  if (uNightVision > 0.001) {',
    '    lightCol = mix(lightCol, max(lightCol, vec3(0.88, 0.92, 1.02)), clamp(uNightVision, 0.0, 1.0));',
    '  }',
    '  if (abs(layer - 66.0) < 0.5 || abs(layer - 67.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(1.08, 0.96, 0.80));',
    '  }',
    '',
    '  vec3 n = normalize(vWorldNormal + vec3(0.0, 1e-6, 0.0));',
    '  float dirShade = 0.76 + 0.24 * max(n.y, 0.0) - 0.16 * max(-n.y, 0.0) + 0.06 * abs(n.z);',
    '  vec3 col = tex.rgb * uColor.rgb * lightCol * dirShade;',
    '',
    '  // Damage flash (red hurt flash for 0..1; bright white flash if flash < 0)',
    '  if (uFlash > 0.001) {',
    '    float f = clamp(uFlash, 0.0, 1.0);',
    '    col = mix(col, vec3(1.0, 0.24, 0.20), f * 0.65) + vec3(0.30, 0.05, 0.04) * f;',
    '  } else if (uFlash < -0.001) {',
    '    float wf = clamp(-uFlash, 0.0, 1.0);',
    '    col = mix(col, vec3(1.0, 1.0, 1.0), wf * 0.85);',
    '  }',
    '',
    '  if (uApplyFog > 0.5) {',
    '    float dist = length(vWorldPos - uCamPos);',
    '    float fogF = clamp((dist - uFogStart) / max(uFogEnd - uFogStart, 0.001), 0.0, 1.0);',
    '    fogF = fogF * fogF * (3.0 - 2.0 * fogF);',
    '    col = mix(col, uFogCol, fogF);',
    '  }',
    '  fragColor = vec4(col, tex.a * uColor.a);',
    '}'
  ].join('\n');

  var ITEM_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in vec3 aNormal;',
    'layout(location = 2) in vec3 aColor;',
    'uniform mat4 uMVP;',
    'uniform mat4 uModel;',
    'out vec3 vNormal;',
    'out vec3 vColor;',
    'out vec2 vLocalUV;',
    'void main() {',
    '  vNormal = normalize(mat3(uModel) * aNormal + vec3(0.0, 1e-6, 0.0));',
    '  vColor = aColor;',
    '  vLocalUV = aPos.xy + 0.5;',
    '  gl_Position = uMVP * vec4(aPos, 1.0);',
    '}'
  ].join('\n');

  var ITEM_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in vec3 vNormal;',
    'in vec3 vColor;',
    'in vec2 vLocalUV;',
    'out vec4 fragColor;',
    'uniform vec3 uSkyLightCol;',
    'uniform vec3 uAmbientCol;',
    'uniform float uLight;',
    'uniform float uBlockFlicker;',
    'uniform float uNightVision;',
    'uniform float uEmissive;',
    'uniform float uGlint;',
    'uniform float uTime;',
    'void main() {',
    '  float sky = clamp(floor(uLight / 16.0) / 15.0, 0.0, 1.0);',
    '  float blk = clamp(mod(uLight, 16.0) / 15.0, 0.0, 1.0);',
    '  vec3 skyL = uSkyLightCol * pow(max(sky, 0.0), 1.12);',
    '  vec3 blkL = vec3(1.0, 0.78, 0.52) * pow(max(blk, 0.0), 1.3) * (1.12 * uBlockFlicker);',
    '  vec3 lightCol = max(skyL, blkL) + min(skyL, blkL) * 0.25 + max(uAmbientCol, vec3(0.09, 0.095, 0.11));',
    '  if (uNightVision > 0.001) {',
    '    lightCol = mix(lightCol, max(lightCol, vec3(0.88, 0.92, 1.02)), clamp(uNightVision, 0.0, 1.0));',
    '  }',
    '  if (uEmissive > 0.5) {',
    '    lightCol = max(lightCol, vec3(1.05, 0.94, 0.78));',
    '  }',
    '  vec3 n = normalize(vNormal + vec3(0.0, 1e-6, 0.0));',
    '  float shade = 0.78 + 0.22 * max(dot(n, normalize(vec3(0.35, 0.85, 0.45))), 0.0);',
    '  vec3 col = vColor * lightCol * shade;',
    '  if (uGlint > 0.5) {',
    '    float g1 = sin((vLocalUV.x * 7.0 + vLocalUV.y * 9.0) - uTime * 3.8);',
    '    float g2 = sin((vLocalUV.x * -5.0 + vLocalUV.y * 8.0) - uTime * 2.4 + 1.5);',
    '    float gWave = smoothstep(0.30, 0.96, 0.5 + 0.5 * (g1 * 0.6 + g2 * 0.4));',
    '    col += vec3(0.64, 0.24, 1.0) * (0.22 + 0.50 * gWave);',
    '  }',
    '  fragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  var MOB_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in vec2 aUV;',
    'layout(location = 2) in float aNormalId;',
    'layout(location = 3) in vec3 aNormal;',
    'uniform mat4 uMVP;',
    'uniform mat4 uModel;',
    'out vec2 vUV;',
    'out float vNormalId;',
    'out vec3 vWorldNormal;',
    'out vec3 vWorldPos;',
    'void main() {',
    '  vec4 wp = uModel * vec4(aPos, 1.0);',
    '  vWorldPos = wp.xyz;',
    '  vWorldNormal = normalize(mat3(uModel) * aNormal + vec3(0.0, 1e-6, 0.0));',
    '  vUV = aUV;',
    '  vNormalId = aNormalId;',
    '  gl_Position = uMVP * vec4(aPos, 1.0);',
    '}'
  ].join('\n');

  var MOB_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2DArray;',
    'in vec2 vUV;',
    'in float vNormalId;',
    'in vec3 vWorldNormal;',
    'in vec3 vWorldPos;',
    'out vec4 fragColor;',
    'uniform highp sampler2DArray uSkinAtlas;',
    'uniform float uSkinLayer;',
    'uniform vec4 uUvBoxA;',
    'uniform float uUvBoxD;',
    'uniform vec4 uTint;',
    'uniform float uFlash;',
    'uniform vec3 uFlashColor;',
    'uniform float uEmissive;',
    'uniform float uGlint;',
    'uniform float uTime;',
    'uniform vec3 uSkyLightCol;',
    'uniform vec3 uAmbientCol;',
    'uniform vec2 uLight;',
    'uniform float uBlockFlicker;',
    'uniform float uNightVision;',
    'uniform vec2 uUvScroll;',
    'uniform float uApplyFog;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uFogCol;',
    'uniform float uFogStart;',
    'uniform float uFogEnd;',
    'uniform vec3 uDynLightPos;',
    'uniform vec3 uDynLightColor;',
    'uniform float uDynLightRadius;',
    'void main() {',
    '  vec4 tex = vec4(1.0);',
    '  if (uSkinLayer >= -0.25) {',
    '    int nid = int(floor(vNormalId + 0.5));',
    '    float u0 = uUvBoxA.x;',
    '    float v0 = uUvBoxA.y;',
    '    float bw = max(uUvBoxA.z, 0.001);',
    '    float bh = max(uUvBoxA.w, 0.001);',
    '    float bd = max(uUvBoxD, 0.001);',
    '    vec2 pxOrig;',
    '    vec2 pxSize;',
    '    if (nid == 0) { pxOrig = vec2(u0 + bd, v0); pxSize = vec2(bw, bd); }',
    '    else if (nid == 1) { pxOrig = vec2(u0 + bd + bw, v0); pxSize = vec2(bw, bd); }',
    '    else if (nid == 2) { pxOrig = vec2(u0 + bd + bw, v0 + bd); pxSize = vec2(bd, bh); }',
    '    else if (nid == 3) { pxOrig = vec2(u0, v0 + bd); pxSize = vec2(bd, bh); }',
    '    else if (nid == 4) { pxOrig = vec2(u0 + bd, v0 + bd); pxSize = vec2(bw, bh); }',
    '    else { pxOrig = vec2(u0 + 2.0 * bd + bw, v0 + bd); pxSize = vec2(bw, bh); }',
    '    ivec3 sdim = textureSize(uSkinAtlas, 0);',
    '    vec2 localUV = (abs(uUvScroll.x) > 0.0001 || abs(uUvScroll.y) > 0.0001)',
    '      ? fract(vUV + uUvScroll)',
    '      : clamp(vUV, 0.0, 0.9999);',
    '    ivec2 tc = clamp(ivec2(floor(pxOrig + localUV * pxSize)), ivec2(0), sdim.xy - ivec2(1));',
    '    int layer = clamp(int(floor(uSkinLayer + 0.5)), 0, sdim.z - 1);',
    '    tex = texelFetch(uSkinAtlas, ivec3(tc, layer), 0);',
    '  }',
    '  float alpha = tex.a * uTint.a;',
    '  if (alpha < 0.05) discard;',
    '',
    '  float sky = clamp(uLight.x / 15.0, 0.0, 1.0);',
    '  float blk = clamp(uLight.y / 15.0, 0.0, 1.0);',
    '  vec3 skyL = uSkyLightCol * pow(max(sky, 0.0), 1.12);',
    '  vec3 blkL = vec3(1.0, 0.78, 0.52) * pow(max(blk, 0.0), 1.3) * (1.12 * uBlockFlicker);',
    '  vec3 lightCol = max(skyL, blkL) + min(skyL, blkL) * 0.25 + max(uAmbientCol, vec3(0.08, 0.085, 0.095));',
    '  vec3 n = normalize(vWorldNormal + vec3(0.0, 1e-6, 0.0));',
    '  if (uDynLightRadius > 0.01) {',
    '    vec3 dVec = vWorldPos - uDynLightPos;',
    '    float dDist = length(dVec);',
    '    if (dDist < uDynLightRadius) {',
    '      float normD = dDist / uDynLightRadius;',
    '      float smoothEdge = clamp(1.0 - normD * normD, 0.0, 1.0);',
    '      float invSq = 1.0 / (1.0 + 0.18 * dDist * dDist);',
    '      float dynFlick = 1.0 + sin(uTime * 7.3) * 0.03 + sin(uTime * 13.7) * 0.014;',
    '      vec3 toLight = normalize(uDynLightPos - vWorldPos + vec3(0.0, 1e-5, 0.0));',
    '      float ndl = 0.68 + 0.32 * max(dot(n, toLight), 0.0);',
    '      float atten = smoothEdge * smoothEdge * invSq * dynFlick * ndl;',
    '      vec3 dynL = uDynLightColor * (atten * 1.24);',
    '      lightCol = max(lightCol, dynL) + min(lightCol, dynL) * 0.18;',
    '    }',
    '  }',
    '  if (uNightVision > 0.001) {',
    '    lightCol = mix(lightCol, max(lightCol, vec3(0.88, 0.92, 1.02)), clamp(uNightVision, 0.0, 1.0));',
    '  }',
    '  float dirShade = 0.74 + 0.26 * max(n.y, 0.0) - 0.16 * max(-n.y, 0.0) + 0.07 * abs(n.z);',
    '  vec3 effLight = mix(lightCol * dirShade, vec3(1.16, 1.12, 1.16), clamp(uEmissive, 0.0, 1.0));',
    '  vec3 col = tex.rgb * uTint.rgb * effLight;',
    '',
    '  if (uFlash > 0.001) {',
    '    float f = clamp(uFlash, 0.0, 1.0);',
    '    col = mix(col, uFlashColor, f * 0.72) + uFlashColor * (0.18 * f);',
    '  }',
    '',
    '  if (uGlint > 0.5) {',
    '    vec2 guv = vUV * 1.4 + vWorldPos.xz * 0.25;',
    '    float b1 = sin((guv.x * 5.0 + guv.y * 7.0) - uTime * 3.6);',
    '    float b2 = sin((guv.x * -4.0 + guv.y * 6.0) - uTime * 2.3 + 1.7);',
    '    float gWave = smoothstep(0.32, 0.96, 0.5 + 0.5 * (b1 * 0.6 + b2 * 0.4));',
    '    col += vec3(0.66, 0.26, 1.0) * (0.24 + 0.50 * gWave);',
    '  }',
    '',
    '  if (uApplyFog > 0.5) {',
    '    float dist = length(vWorldPos - uCamPos);',
    '    float fogF = clamp((dist - uFogStart) / max(uFogEnd - uFogStart, 0.001), 0.0, 1.0);',
    '    fogF = fogF * fogF * (3.0 - 2.0 * fogF);',
    '    col = mix(col, uFogCol, fogF);',
    '  }',
    '  fragColor = vec4(col, alpha);',
    '}'
  ].join('\n');

  var SHADOW_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec2 aQuad;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uCenter;',
    'uniform float uRadius;',
    'out vec2 vLocal;',
    'void main() {',
    '  vLocal = aQuad;',
    '  vec3 wp = uCenter + vec3(aQuad.x * uRadius, 0.0, aQuad.y * uRadius);',
    '  gl_Position = uViewProj * vec4(wp, 1.0);',
    '}'
  ].join('\n');

  var SHADOW_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in vec2 vLocal;',
    'out vec4 fragColor;',
    'uniform float uAlpha;',
    'uniform float uShadowSoftness;',
    'void main() {',
    '  float r2 = dot(vLocal, vLocal);',
    '  if (r2 > 1.0) discard;',
    '  float fall = 1.0 - r2;',
    '  float a;',
    '  if (uShadowSoftness < 0.5) {',
    '    a = fall * uAlpha * 0.92;',
    '  } else if (uShadowSoftness > 1.5) {',
    '    a = smoothstep(1.0, 0.0, r2) * fall * uAlpha * 1.04;',
    '  } else {',
    '    a = fall * fall * uAlpha;',
    '  }',
    '  fragColor = vec4(0.02, 0.02, 0.04, a);',
    '}'
  ].join('\n');

  var BEAM_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aPos;',
    'layout(location = 1) in vec2 aUV;',
    'uniform mat4 uMVP;',
    'out vec2 vUV;',
    'void main() {',
    '  vUV = aUV;',
    '  gl_Position = uMVP * vec4(aPos, 1.0);',
    '}'
  ].join('\n');

  var BEAM_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in vec2 vUV;',
    'out vec4 fragColor;',
    'uniform float uTime;',
    'uniform float uLength;',
    'void main() {',
    '  float edge = 1.0 - abs(vUV.x * 2.0 - 1.0);',
    '  float core = smoothstep(0.0, 0.65, edge);',
    '  float stripe = 0.5 + 0.5 * sin((vUV.y * uLength * 2.6 - uTime * 9.0) + abs(vUV.x - 0.5) * 6.0);',
    '  vec3 col = mix(vec3(0.72, 0.20, 0.98), vec3(1.0, 0.88, 1.0), core * (0.45 + 0.55 * stripe));',
    '  float alpha = edge * (0.55 + 0.45 * stripe);',
    '  fragColor = vec4(col, alpha);',
    '}'
  ].join('\n');

  var PORTAL_OVERLAY_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2DArray;',
    'in vec2 vNDC;',
    'out vec4 fragColor;',
    'uniform highp sampler2DArray uTexArray;',
    'uniform float uTime;',
    'uniform float uAlpha;',
    'void main() {',
    '  vec2 uv = vNDC * 0.5 + 0.5;',
    '  vec2 c = uv - 0.5;',
    '  float r = length(c);',
    '  float ang = atan(c.y, c.x) + uTime * 1.4 - r * 3.8;',
    '  vec2 swirl = vec2(cos(ang), sin(ang)) * r + 0.5;',
    '  vec2 sampleUV = mix(uv, swirl, 0.55) * 2.5 + vec2(sin(uTime * 1.3), cos(uTime * 1.1)) * 0.12;',
    '  float maxLayer = float(textureSize(uTexArray, 0).z - 1);',
    '  float pLayer = min(67.0, maxLayer);',
    '  vec4 tA = texture(uTexArray, vec3(sampleUV, pLayer));',
    '  vec4 tB = texture(uTexArray, vec3(sampleUV * 0.7 - uTime * 0.18, pLayer));',
    '  vec3 col = mix(tA.rgb, tB.rgb, 0.45) * vec3(1.15, 0.75, 1.35);',
    '  float vig = smoothstep(0.15, 0.95, r) * 0.45 + 0.55;',
    '  fragColor = vec4(col, clamp(uAlpha * vig * 0.72, 0.0, 0.78));',
    '}'
  ].join('\n');

  var SUN_SHAFT_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in vec2 vNDC;',
    'out vec4 fragColor;',
    'uniform vec2 uSunScreenPos;',
    'uniform float uAspect;',
    'uniform float uTime;',
    'uniform float uIntensity;',
    'uniform vec3 uSunColor;',
    'uniform float uUnderwater;',
    'void main() {',
    '  vec2 uv = vNDC * 0.5 + 0.5;',
    '  vec2 delta = (uv - uSunScreenPos) * vec2(uAspect, 1.0);',
    '  float r = length(delta);',
    '  float ang = atan(delta.y, delta.x);',
    '  float ray1 = 0.5 + 0.5 * sin(ang * 8.0 + uTime * 0.18);',
    '  float ray2 = 0.5 + 0.5 * sin(ang * 15.0 - uTime * 0.13 + 1.6);',
    '  float ray3 = 0.5 + 0.5 * sin(ang * 23.0 + uTime * 0.09 + 3.1);',
    '  float shafts = pow(clamp(ray1 * 0.48 + ray2 * 0.34 + ray3 * 0.18, 0.0, 1.0), 2.1);',
    '  float coreGlow = exp(-r * 3.8) * 0.34;',
    '  float beamGlow = exp(-r * 1.55) * shafts * 0.46;',
    '  float outerScatter = exp(-r * 0.95) * 0.10;',
    '  float total = (coreGlow + beamGlow + outerScatter) * uIntensity;',
    '  vec3 tint = (uUnderwater > 0.5) ? mix(uSunColor, vec3(0.42, 0.86, 1.0), 0.75) : uSunColor;',
    '  vec3 col = min(tint * total, vec3(0.30, 0.26, 0.22));',
    '  float a = clamp(max(col.r, max(col.g, col.b)), 0.0, 0.32);',
    '  if (a < 0.002) discard;',
    '  fragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  var DARKNESS_OVERLAY_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in vec2 vNDC;',
    'out vec4 fragColor;',
    'uniform float uTime;',
    'uniform float uDarkness;',
    'uniform float uAspect;',
    'void main() {',
    '  vec2 p = vec2(vNDC.x * min(uAspect, 1.8) * 0.72, vNDC.y);',
    '  float r = length(p);',
    '  float ang = atan(p.y, p.x);',
    '  float pulse = 0.5 + 0.5 * sin(uTime * 1.35);',
    '  float tendril = sin(ang * 5.0 + uTime * 0.65) * 0.045 + cos(ang * 9.0 - uTime * 1.05) * 0.025;',
    '  float innerEdge = mix(0.54, 0.22, pulse) * (1.0 - 0.18 * uDarkness);',
    '  float outerEdge = mix(1.22, 0.86, pulse);',
    '  float vig = smoothstep(innerEdge, outerEdge, r + tendril);',
    '  float baseVeil = (0.10 + 0.20 * pulse) * uDarkness;',
    '  float alpha = clamp(baseVeil + vig * (0.72 + 0.20 * pulse) * uDarkness, 0.0, 0.94);',
    '  if (alpha < 0.002) discard;',
    '  vec3 col = mix(vec3(0.036, 0.014, 0.072), vec3(0.008, 0.004, 0.016), smoothstep(0.15, 0.95, vig));',
    '  fragColor = vec4(col, alpha);',
    '}'
  ].join('\n');

  var LINE_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aPos;',
    'uniform mat4 uMVP;',
    'void main() {',
    '  gl_Position = uMVP * vec4(aPos, 1.0);',
    '}'
  ].join('\n');

  var LINE_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'uniform vec4 uColor;',
    'out vec4 fragColor;',
    'void main() {',
    '  fragColor = uColor;',
    '}'
  ].join('\n');

  var WEATHER_VS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'layout(location = 0) in vec3 aSeed;',
    'layout(location = 1) in vec2 aCorner;',
    'layout(location = 2) in float aPhase;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uCamRight;',
    'uniform vec3 uCamUp;',
    'uniform float uTime;',
    'uniform float uIsSnow;',
    'out vec2 vUV;',
    'out float vAlpha;',
    'void main() {',
    '  vec3 boxSize = vec3(32.0, 26.0, 32.0);',
    '  float fallSpeed = mix(22.0, 2.7, uIsSnow);',
    '  float sway = uIsSnow * sin(uTime * 1.4 + aPhase * 6.2831) * 1.2;',
    '  vec3 raw = aSeed * boxSize;',
    '  raw.y -= uTime * fallSpeed * (0.85 + 0.3 * aPhase);',
    '  raw.x += sway;',
    '  raw.z += uIsSnow * cos(uTime * 1.1 + aPhase * 6.2831) * 0.9;',
    '  vec3 rel = mod(raw - uCamPos, boxSize) - boxSize * 0.5;',
    '  vec3 worldCenter = uCamPos + rel;',
    '',
    '  float width = mix(0.028, 0.085, uIsSnow);',
    '  float height = mix(0.82, 0.085, uIsSnow);',
    '  vec3 upAxis = mix(vec3(0.0, 1.0, 0.0), uCamUp, uIsSnow);',
    '  vec3 worldPos = worldCenter + uCamRight * (aCorner.x * width) + upAxis * (aCorner.y * height);',
    '',
    '  float horizDist = length(rel.xz);',
    '  float nearFade = smoothstep(0.9, 2.5, horizDist);',
    '  float farFade = 1.0 - smoothstep(11.0, 16.0, horizDist);',
    '  float vertFade = 1.0 - smoothstep(9.0, 13.0, abs(rel.y));',
    '  vAlpha = nearFade * farFade * vertFade;',
    '  vUV = aCorner + 0.5;',
    '  gl_Position = uViewProj * vec4(worldPos, 1.0);',
    '}'
  ].join('\n');

  var WEATHER_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in vec2 vUV;',
    'in float vAlpha;',
    'out vec4 fragColor;',
    'uniform float uIsSnow;',
    'uniform vec3 uSkyLightCol;',
    'void main() {',
    '  if (vAlpha <= 0.01) discard;',
    '  if (uIsSnow > 0.5) {',
    '    vec3 col = clamp(uSkyLightCol * 0.85 + vec3(0.28), 0.18, 1.0);',
    '    fragColor = vec4(col, vAlpha * 0.86);',
    '  } else {',
    '    float tip = 1.0 - abs(vUV.y * 2.0 - 1.0);',
    '    vec3 col = clamp(uSkyLightCol * vec3(0.68, 0.78, 0.96) + vec3(0.14, 0.18, 0.24), 0.15, 0.95);',
    '    fragColor = vec4(col, vAlpha * tip * 0.52);',
    '  }',
    '}'
  ].join('\n');

  // =====================================================================
  // Shader Compilation & Static Geometry Builders
  // =====================================================================

  function compileShader(gl, type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      var info = gl.getShaderInfoLog(sh) || 'unknown error';
      gl.deleteShader(sh);
      throw new Error('Shader compile error: ' + info);
    }
    return sh;
  }

  function createProgram(gl, vsSrc, fsSrc, uniformNames) {
    var vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    var fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      var info = gl.getProgramInfoLog(prog) || 'unknown error';
      gl.deleteProgram(prog);
      throw new Error('Program link error: ' + info);
    }
    var u = {};
    for (var i = 0; i < uniformNames.length; i++) {
      u[uniformNames[i]] = gl.getUniformLocation(prog, uniformNames[i]);
    }
    return { program: prog, u: u };
  }

  // Unit cube [-0.5..0.5]^3 with 24 vertices: pos(3), uv(2), normalId(1), normal(3) = 9 floats
  function createUnitCubeVAO(gl) {
    // Faces: 0:+Y, 1:-Y, 2:+X, 3:-X, 4:+Z, 5:-Z (all CCW looking from outside, v=0 at top)
    var faces = [
      // +Y
      { nid: 0, n: [0, 1, 0], v: [[-0.5, 0.5, -0.5, 0, 0], [-0.5, 0.5, 0.5, 0, 1], [0.5, 0.5, 0.5, 1, 1], [0.5, 0.5, -0.5, 1, 0]] },
      // -Y
      { nid: 1, n: [0, -1, 0], v: [[-0.5, -0.5, 0.5, 0, 0], [-0.5, -0.5, -0.5, 0, 1], [0.5, -0.5, -0.5, 1, 1], [0.5, -0.5, 0.5, 1, 0]] },
      // +X
      { nid: 2, n: [1, 0, 0], v: [[0.5, 0.5, 0.5, 0, 0], [0.5, -0.5, 0.5, 0, 1], [0.5, -0.5, -0.5, 1, 1], [0.5, 0.5, -0.5, 1, 0]] },
      // -X
      { nid: 3, n: [-1, 0, 0], v: [[-0.5, 0.5, -0.5, 0, 0], [-0.5, -0.5, -0.5, 0, 1], [-0.5, -0.5, 0.5, 1, 1], [-0.5, 0.5, 0.5, 1, 0]] },
      // +Z
      { nid: 4, n: [0, 0, 1], v: [[-0.5, 0.5, 0.5, 0, 0], [-0.5, -0.5, 0.5, 0, 1], [0.5, -0.5, 0.5, 1, 1], [0.5, 0.5, 0.5, 1, 0]] },
      // -Z
      { nid: 5, n: [0, 0, -1], v: [[0.5, 0.5, -0.5, 0, 0], [0.5, -0.5, -0.5, 0, 1], [-0.5, -0.5, -0.5, 1, 1], [-0.5, 0.5, -0.5, 1, 0]] }
    ];

    var verts = [];
    var indices = [];
    for (var f = 0; f < 6; f++) {
      var face = faces[f];
      var base = f * 4;
      for (var k = 0; k < 4; k++) {
        var pt = face.v[k];
        verts.push(pt[0], pt[1], pt[2], pt[3], pt[4], face.nid, face.n[0], face.n[1], face.n[2]);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    var vao = gl.createVertexArray();
    var vbo = gl.createBuffer();
    var ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    var stride = 9 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 20);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, stride, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao: vao, vbo: vbo, ibo: ibo, count: indices.length };
  }

  function createWireCubeVAO(gl) {
    var h = 0.5;
    var lines = new Float32Array([
      -h, -h, -h,  h, -h, -h,   h, -h, -h,  h, -h,  h,   h, -h,  h, -h, -h,  h,  -h, -h,  h, -h, -h, -h,
      -h,  h, -h,  h,  h, -h,   h,  h, -h,  h,  h,  h,   h,  h,  h, -h,  h,  h,  -h,  h,  h, -h,  h, -h,
      -h, -h, -h, -h,  h, -h,   h, -h, -h,  h,  h, -h,   h, -h,  h,  h,  h,  h,  -h, -h,  h, -h,  h,  h
    ]);
    var vao = gl.createVertexArray();
    var vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, lines, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
    return { vao: vao, vbo: vbo, count: 24 };
  }

  // Tileable 32x32 volumetric blocky cloud pattern tiled over a 64x64 cell slab mesh
  function createCloudsVAO(gl) {
    var PERIOD = 32;
    var CELL = 14.0;
    var THICK = 4.0;
    var grid = new Uint8Array(PERIOD * PERIOD);

    function hashP(x, z) {
      var xx = ((x % PERIOD) + PERIOD) % PERIOD;
      var zz = ((z % PERIOD) + PERIOD) % PERIOD;
      var h = (xx * 374761393 + zz * 668265263 + 918273) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    function smoothNoise(x, z, scale) {
      var fx = x / scale;
      var fz = z / scale;
      var ix = Math.floor(fx), iz = Math.floor(fz);
      var tx = fx - ix, tz = fz - iz;
      tx = tx * tx * (3 - 2 * tx);
      tz = tz * tz * (3 - 2 * tz);
      var p = Math.max(1, Math.round(PERIOD / scale));
      function h2(a, b) {
        return hashP(((a % p) + p) % p, ((b % p) + p) % p);
      }
      var a = h2(ix, iz), b = h2(ix + 1, iz), c = h2(ix, iz + 1), d = h2(ix + 1, iz + 1);
      return mix(mix(a, b, tx), mix(c, d, tx), tz);
    }

    for (var z = 0; z < PERIOD; z++) {
      for (var x = 0; x < PERIOD; x++) {
        var v = smoothNoise(x, z, 4) * 0.65 + smoothNoise(x, z, 2) * 0.35;
        grid[z * PERIOD + x] = v > 0.56 ? 1 : 0;
      }
    }

    function solidAt(gx, gz) {
      var wx = ((gx % PERIOD) + PERIOD) % PERIOD;
      var wz = ((gz % PERIOD) + PERIOD) % PERIOD;
      return grid[wz * PERIOD + wx] === 1;
    }

    var verts = [];
    var indices = [];
    var vCount = 0;
    function pushQuad(p0, p1, p2, p3, shade) {
      verts.push(
        p0[0], p0[1], p0[2], shade,
        p1[0], p1[1], p1[2], shade,
        p2[0], p2[1], p2[2], shade,
        p3[0], p3[1], p3[2], shade
      );
      indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3);
      vCount += 4;
    }

    var HALF = 32; // [-32..31] = 64 cells = 896 units wide
    for (var cz = -HALF; cz < HALF; cz++) {
      for (var cx = -HALF; cx < HALF; cx++) {
        if (!solidAt(cx, cz)) continue;
        var x0 = cx * CELL, x1 = x0 + CELL;
        var z0 = cz * CELL, z1 = z0 + CELL;
        var y0 = 0.0, y1 = THICK;

        // Top (+Y)
        pushQuad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], 1.0);
        // Bottom (-Y)
        pushQuad([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], 0.72);
        // Exposed side walls
        if (!solidAt(cx + 1, cz)) pushQuad([x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], 0.86);
        if (!solidAt(cx - 1, cz)) pushQuad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], 0.82);
        if (!solidAt(cx, cz + 1)) pushQuad([x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], 0.90);
        if (!solidAt(cx, cz - 1)) pushQuad([x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], 0.78);
      }
    }

    var vao = gl.createVertexArray();
    var vbo = gl.createBuffer();
    var ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao: vao, vbo: vbo, ibo: ibo, count: indices.length, tilePeriod: PERIOD * CELL };
  }

  function createWeatherVAO(gl) {
    var COUNT = 1200;
    var verts = new Float32Array(COUNT * 4 * 6); // seed(3) + corner(2) + phase(1)
    var indices = new Uint16Array(COUNT * 6);
    var s = 1234567;
    function rnd() {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    var corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    var vi = 0, ii = 0;
    for (var i = 0; i < COUNT; i++) {
      var sx = rnd(), sy = rnd(), sz = rnd(), ph = rnd();
      var base = i * 4;
      for (var c = 0; c < 4; c++) {
        verts[vi++] = sx; verts[vi++] = sy; verts[vi++] = sz;
        verts[vi++] = corners[c][0]; verts[vi++] = corners[c][1];
        verts[vi++] = ph;
      }
      indices[ii++] = base; indices[ii++] = base + 1; indices[ii++] = base + 2;
      indices[ii++] = base; indices[ii++] = base + 2; indices[ii++] = base + 3;
    }

    var vao = gl.createVertexArray();
    var vbo = gl.createBuffer();
    var ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    var stride = 6 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 20);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao: vao, vbo: vbo, ibo: ibo, count: indices.length };
  }

  // Build an extruded 3D pixel-art mesh from any 16x16 RGBA sprite for crisp first-person held items
  function buildExtrudedSpriteVAO(gl, rgba16) {
    var verts = [];
    var indices = [];
    var vCount = 0;
    var step = 1.0 / 16.0;
    var halfD = 0.032;

    function isOpaque(x, y) {
      if (x < 0 || x >= 16 || y < 0 || y >= 16) return false;
      return rgba16[(y * 16 + x) * 4 + 3] >= 128;
    }

    function pushQuad(p0, p1, p2, p3, nx, ny, nz, r, g, b) {
      verts.push(
        p0[0], p0[1], p0[2], nx, ny, nz, r, g, b,
        p1[0], p1[1], p1[2], nx, ny, nz, r, g, b,
        p2[0], p2[1], p2[2], nx, ny, nz, r, g, b,
        p3[0], p3[1], p3[2], nx, ny, nz, r, g, b
      );
      indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3);
      vCount += 4;
    }

    for (var y = 0; y < 16; y++) {
      for (var x = 0; x < 16; x++) {
        if (!isOpaque(x, y)) continue;
        var i = (y * 16 + x) * 4;
        var r = rgba16[i] / 255.0;
        var g = rgba16[i + 1] / 255.0;
        var b = rgba16[i + 2] / 255.0;

        var x0 = x * step - 0.5;
        var x1 = x0 + step;
        var y1 = 0.5 - y * step;
        var y0 = y1 - step;

        // Front (+Z) & Back (-Z)
        pushQuad([x0, y1, halfD], [x0, y0, halfD], [x1, y0, halfD], [x1, y1, halfD], 0, 0, 1, r, g, b);
        pushQuad([x1, y1, -halfD], [x1, y0, -halfD], [x0, y0, -halfD], [x0, y1, -halfD], 0, 0, -1, r, g, b);

        // Exposed extruded edges
        if (!isOpaque(x, y - 1)) pushQuad([x0, y1, -halfD], [x0, y1, halfD], [x1, y1, halfD], [x1, y1, -halfD], 0, 1, 0, r, g, b);
        if (!isOpaque(x, y + 1)) pushQuad([x0, y0, halfD], [x0, y0, -halfD], [x1, y0, -halfD], [x1, y0, halfD], 0, -1, 0, r, g, b);
        if (!isOpaque(x - 1, y)) pushQuad([x0, y1, -halfD], [x0, y0, -halfD], [x0, y0, halfD], [x0, y1, halfD], -1, 0, 0, r, g, b);
        if (!isOpaque(x + 1, y)) pushQuad([x1, y1, halfD], [x1, y0, halfD], [x1, y0, -halfD], [x1, y1, -halfD], 1, 0, 0, r, g, b);
      }
    }

    var vao = gl.createVertexArray();
    var vbo = gl.createBuffer();
    var ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    var stride = 9 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao: vao, vbo: vbo, ibo: ibo, count: indices.length };
  }

  function createShadowQuadVAO(gl) {
    var verts = new Float32Array([
      -1, -1,  1, -1,  1,  1,
      -1, -1,  1,  1, -1,  1
    ]);
    var vao = gl.createVertexArray();
    var vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindVertexArray(null);
    return { vao: vao, vbo: vbo, count: 6 };
  }

  // Two crossed vertical quads along local +Y [0..1] for glowing End Crystal healing beams
  function createBeamRibbonVAO(gl) {
    var h = 0.24;
    var verts = new Float32Array([
      // Quad 1 (XY plane)
      -h, 0, 0, 0, 0,   h, 0, 0, 1, 0,   h, 1, 0, 1, 1,
      -h, 0, 0, 0, 0,   h, 1, 0, 1, 1,  -h, 1, 0, 0, 1,
      // Quad 2 (ZY plane)
       0, 0,-h, 0, 0,   0, 0, h, 1, 0,   0, 1, h, 1, 1,
       0, 0,-h, 0, 0,   0, 1, h, 1, 1,   0, 1,-h, 0, 1
    ]);
    var vao = gl.createVertexArray();
    var vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    var stride = 5 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 12);
    gl.bindVertexArray(null);
    return { vao: vao, vbo: vbo, count: 12 };
  }

  function createFallbackSkinAtlas(gl) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return tex;
  }

  // =====================================================================
  // MC.Renderer
  // =====================================================================

  function Renderer(canvas) {
    this.canvas = canvas;
    var ctxAttrs = (MC.PerfHighFPS && typeof MC.PerfHighFPS.getRecommendedContextAttributes === 'function')
      ? MC.PerfHighFPS.getRecommendedContextAttributes(true)
      : {
          antialias: true,
          alpha: false,
          depth: true,
          stencil: false,
          powerPreference: 'high-performance',
          preserveDrawingBuffer: false
        };
    var gl = canvas.getContext('webgl2', ctxAttrs);
    if (!gl) {
      throw new Error('WebGL2 is required for Open Minecraft');
    }
    this.gl = gl;

    // Upload procedural 16x16 pixel-art texture array (supports dynamic TEX_COUNT, e.g. 128 layers)
    this.texArray = MC.Textures.buildTextureArray(gl);

    // Upload 64x64 mob/player/armor/boss skin atlas (safe fallback if Textures doesn't expose it yet)
    this.skinAtlas = (MC.Textures && typeof MC.Textures.buildSkinAtlas === 'function')
      ? MC.Textures.buildSkinAtlas(gl)
      : null;
    this._fallbackSkinAtlas = createFallbackSkinAtlas(gl);

    // Dedicated nearest-neighbor sampler (no mipmaps / no anisotropy) for razor-sharp held 3D blocks
    this.sharpSampler = gl.createSampler ? gl.createSampler() : null;
    if (this.sharpSampler) {
      gl.samplerParameteri(this.sharpSampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.samplerParameteri(this.sharpSampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.samplerParameteri(this.sharpSampler, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.samplerParameteri(this.sharpSampler, gl.TEXTURE_WRAP_T, gl.REPEAT);
    }

    // Compile all shader programs
    this.skyProg = createProgram(gl, SKY_VS, SKY_FS, [
      'uCamForward', 'uCamRight', 'uCamUp', 'uTanHalfFov', 'uAspect',
      'uSunDir', 'uZenithCol', 'uHorizonCol', 'uGroundCol', 'uFogCol',
      'uTime', 'uDayFactor', 'uTwilight', 'uRain', 'uUnderwater', 'uIsNether', 'uIsEnd',
      'uDrawCelestials'
    ]);

    this.cloudProg = createProgram(gl, CLOUD_VS, CLOUD_FS, [
      'uViewProj', 'uCloudOffset', 'uCamPos', 'uCloudCol', 'uFogCol',
      'uFogStart', 'uFogEnd', 'uCloudAlpha'
    ]);

    this.terrainProg = createProgram(gl, TERRAIN_VS, TERRAIN_FS, [
      'uViewProj', 'uSmoothLight', 'uTexArray', 'uAlphaTest', 'uTime',
      'uSkyLightCol', 'uAmbientCol', 'uBlockFlicker', 'uNightVision', 'uCamPos',
      'uFogCol', 'uFogStart', 'uFogEnd',
      'uDynLightPos', 'uDynLightColor', 'uDynLightRadius',
      'uWaterCaustics', 'uWaterLevel', 'uDayFactor', 'uUnderwater'
    ]);

    this.transProg = createProgram(gl, TRANS_VS, TRANS_FS, [
      'uViewProj', 'uTime', 'uTexArray', 'uSkyLightCol', 'uAmbientCol',
      'uSkyReflectCol', 'uZenithCol', 'uCloudCol', 'uSunDir', 'uDayFactor',
      'uTwilight', 'uRain', 'uBlockFlicker', 'uNightVision',
      'uCamPos', 'uFogCol', 'uFogStart', 'uFogEnd', 'uUnderwater',
      'uWaterReflections', 'uDynLightPos', 'uDynLightColor', 'uDynLightRadius'
    ]);

    this.boxProg = createProgram(gl, BOX_VS, BOX_FS, [
      'uMVP', 'uModel', 'uTexArray', 'uFaceLayersA', 'uFaceLayersB', 'uColor',
      'uSkyLightCol', 'uAmbientCol', 'uLight', 'uBlockFlicker', 'uNightVision', 'uFlash',
      'uIsCrack', 'uSharpTex', 'uApplyFog', 'uCamPos', 'uFogCol',
      'uFogStart', 'uFogEnd', 'uTime',
      'uDynLightPos', 'uDynLightColor', 'uDynLightRadius'
    ]);

    this.mobProg = createProgram(gl, MOB_VS, MOB_FS, [
      'uMVP', 'uModel', 'uSkinAtlas', 'uSkinLayer', 'uUvBoxA', 'uUvBoxD',
      'uTint', 'uFlash', 'uFlashColor', 'uEmissive', 'uGlint', 'uTime',
      'uSkyLightCol', 'uAmbientCol', 'uLight', 'uBlockFlicker', 'uNightVision', 'uUvScroll',
      'uApplyFog', 'uCamPos', 'uFogCol', 'uFogStart', 'uFogEnd',
      'uDynLightPos', 'uDynLightColor', 'uDynLightRadius'
    ]);

    this.itemProg = createProgram(gl, ITEM_VS, ITEM_FS, [
      'uMVP', 'uModel', 'uSkyLightCol', 'uAmbientCol', 'uLight',
      'uBlockFlicker', 'uNightVision', 'uEmissive', 'uGlint', 'uTime'
    ]);

    this.shadowProg = createProgram(gl, SHADOW_VS, SHADOW_FS, [
      'uViewProj', 'uCenter', 'uRadius', 'uAlpha', 'uShadowSoftness'
    ]);

    this.beamProg = createProgram(gl, BEAM_VS, BEAM_FS, [
      'uMVP', 'uTime', 'uLength'
    ]);

    this.lineProg = createProgram(gl, LINE_VS, LINE_FS, ['uMVP', 'uColor']);

    this.weatherProg = createProgram(gl, WEATHER_VS, WEATHER_FS, [
      'uViewProj', 'uCamPos', 'uCamRight', 'uCamUp', 'uTime', 'uIsSnow', 'uSkyLightCol'
    ]);

    this.portalOverlayProg = createProgram(gl, SKY_VS, PORTAL_OVERLAY_FS, [
      'uTexArray', 'uTime', 'uAlpha'
    ]);

    this.sunShaftProg = createProgram(gl, SKY_VS, SUN_SHAFT_FS, [
      'uSunScreenPos', 'uAspect', 'uTime', 'uIntensity', 'uSunColor', 'uUnderwater'
    ]);

    this.darknessProg = createProgram(gl, SKY_VS, DARKNESS_OVERLAY_FS, [
      'uTime', 'uDarkness', 'uAspect'
    ]);

    // Static geometry VAOs
    this.emptyVAO = gl.createVertexArray();
    this.unitCube = createUnitCubeVAO(gl);
    this.wireCube = createWireCubeVAO(gl);
    this.cloudsGeo = createCloudsVAO(gl);
    this.weatherGeo = createWeatherVAO(gl);
    this.shadowQuad = createShadowQuadVAO(gl);
    this.beamRibbon = createBeamRibbonVAO(gl);

    // Dynamic line-strip VAO for curved 3D fishing lines
    this._lineStripVAO = gl.createVertexArray();
    this._lineStripVBO = gl.createBuffer();
    this._lineStripData = new Float32Array(24 * 3);
    gl.bindVertexArray(this._lineStripVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._lineStripVBO);
    gl.bufferData(gl.ARRAY_BUFFER, this._lineStripData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);

    // Dynamic caches
    this.chunks = new Map();
    this.itemMeshes = new Map();

    // Wave 2 renderer particle pool & ambient emission timers
    this.particles = [];
    this._ambientEmitAcc = 0.0;
    this._blockEntityEmitAcc = 0.0;
    this._particleBoxes = [];

    // Lightweight 2D overlay canvas for floating nametags & in-world sign text plates
    this._overlayCanvas = null;
    this._overlayCtx = null;
    this._overlayHadContent = false;

    // Smooth camera feel & status-effect visual state
    this._fovOffset = 0.0;
    this._nightVision = 0.0;
    this._lastRenderTimeSec = null;
    this._lastViewBobEnabled = true;
    this._actorWalkState = new Map();
    this._sprintDustAcc = 0.0;
    this._lastLandDipVel = 0.0;

    // v4 Graphics preset, handheld dynamic light & Warden Darkness state
    this._baseCanvasWidth = canvas.clientWidth || canvas.width || 1280;
    this._baseCanvasHeight = canvas.clientHeight || canvas.height || 720;
    this._graphicsPreset = 'medium';
    this._graphicsConfig = this._resolveGraphicsConfig(
      (MC.Graphics && typeof MC.Graphics.getPreset === 'function') ? MC.Graphics.getPreset() : 'medium'
    );
    this._graphicsPreset = this._graphicsConfig.preset;
    this._unsubscribeGraphics = null;
    if (MC.Graphics && typeof MC.Graphics.onChange === 'function') {
      var selfRenderer = this;
      this._unsubscribeGraphics = MC.Graphics.onChange(function (presetName, cfg) {
        selfRenderer._syncGraphicsConfig(presetName, cfg);
      });
    }

    this._dynLightManual = false;
    this._dynLightPos = new Float32Array([0.0, 0.0, 0.0]);
    this._dynLightColor = new Float32Array([0.0, 0.0, 0.0]);
    this._dynLightRadius = 0.0;
    this._activeDynLightPos = new Float32Array([0.0, 0.0, 0.0]);
    this._activeDynLightColor = new Float32Array([0.0, 0.0, 0.0]);
    this._activeDynLightRadius = 0.0;

    this._darknessManual = false;
    this._darknessStrength = 0.0;

    // v4 Custom Skins (layers 50..63), 3D Cosmetics/Trails & Blueprint Ghost Preview
    this._hasCustomPlayerSkin = false;
    this._customPlayerSkinLayer = 50;
    this._customPlayerSkinPixels = null;
    this._remoteSkinLayers = new Map(); // peerId -> { layer, lastUsed }
    this._remoteSkinUseSeq = 0;
    this._cosmeticTrailState = new Map(); // key -> { x, y, z, acc }
    this._blueprintPreview = null;

    // Scratch matrices (zero per-frame GC churn)
    this._proj = new Float32Array(16);
    this._view = new Float32Array(16);
    this._viewProj = new Float32Array(16);
    this._handProj = new Float32Array(16);
    this._model = new Float32Array(16);
    this._mvp = new Float32Array(16);
    this._beamMat = new Float32Array(16);
    this._frustum = new Float32Array(24);
    this._frustumCuller = (MC.PerfHighFPS && typeof MC.PerfHighFPS.FrustumCuller === 'function')
      ? new MC.PerfHighFPS.FrustumCuller()
      : null;
    this._chunkSorter = (MC.PerfHighFPS && typeof MC.PerfHighFPS.ChunkSorter === 'function')
      ? new MC.PerfHighFPS.ChunkSorter(512)
      : null;
    this._dprScaler = (MC.PerfHighFPS && typeof MC.PerfHighFPS.DprScaler === 'function')
      ? new MC.PerfHighFPS.DprScaler()
      : null;
    this.lastChunkStats = { visible: 0, culled: 0, total: 0 };
    this._lastRenderState = null;

    this._lastLighting = {
      skyLightCol: [1.0, 0.99, 0.96],
      ambientCol: [0.036, 0.040, 0.050],
      blockFlicker: 1.0,
      nightVision: 0.0,
      timeSec: 0.0,
      camPos: [0, 70, 0],
      fogCol: [0.70, 0.85, 0.99],
      fogStart: 48.0,
      fogEnd: 96.0,
      dynLightPos: this._activeDynLightPos,
      dynLightColor: this._activeDynLightColor,
      dynLightRadius: 0.0
    };

    gl.clearColor(0.55, 0.78, 0.98, 1.0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.frontFace(gl.CCW);
    this.resize();
  }

  Renderer.prototype._resolveGraphicsConfig = function (presetName) {
    if (MC.Graphics && typeof MC.Graphics.getConfig === 'function') {
      return MC.Graphics.getConfig(presetName);
    }
    var p = typeof presetName === 'string' ? presetName.trim().toLowerCase() : 'medium';
    if (p === 'low') {
      return {
        preset: 'low',
        dynamicLight: false,
        waterReflections: false,
        waterCaustics: false,
        sunShafts: false,
        shadowSoftness: 0,
        renderScale: 0.85,
        maxParticles: 120
      };
    }
    if (p === 'high') {
      var dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      return {
        preset: 'high',
        dynamicLight: true,
        waterReflections: true,
        waterCaustics: true,
        sunShafts: true,
        shadowSoftness: 2,
        renderScale: Math.min(dpr, 2),
        maxParticles: 600
      };
    }
    return {
      preset: 'medium',
      dynamicLight: true,
      waterReflections: true,
      waterCaustics: true,
      sunShafts: true,
      shadowSoftness: 1,
      renderScale: 1.0,
      maxParticles: 300
    };
  };

  Renderer.prototype._syncGraphicsConfig = function (presetName, cfg) {
    var resolved = cfg ? Object.assign({}, cfg) : this._resolveGraphicsConfig(presetName);
    this._graphicsConfig = resolved;
    this._graphicsPreset = resolved.preset || presetName || this._graphicsPreset;
    if (this.particles && resolved.maxParticles && this.particles.length > resolved.maxParticles) {
      this.particles.splice(0, this.particles.length - resolved.maxParticles);
    }
    this.resize();
    return this._graphicsConfig;
  };

  Renderer.prototype.applyGraphicsPreset = function (presetName) {
    var norm = typeof presetName === 'string' ? presetName.trim().toLowerCase() : null;
    if (MC.Graphics && typeof MC.Graphics.setPreset === 'function' && norm) {
      var prev = MC.Graphics.getPreset();
      MC.Graphics.setPreset(norm);
      if (MC.Graphics.getPreset() !== prev && this._unsubscribeGraphics) {
        return this._graphicsConfig;
      }
      return this._syncGraphicsConfig(MC.Graphics.getPreset(), MC.Graphics.getConfig());
    }
    return this._syncGraphicsConfig(norm || this._graphicsPreset, null);
  };

  Renderer.prototype.getGraphicsConfig = function () {
    return Object.assign({}, this._graphicsConfig);
  };

  Renderer.prototype.setDynamicLight = function (x, y, z, r, g, b, radius) {
    if (x === null || x === undefined) {
      this._dynLightManual = false;
      this._dynLightRadius = 0.0;
      this._dynLightColor[0] = 0.0;
      this._dynLightColor[1] = 0.0;
      this._dynLightColor[2] = 0.0;
      return;
    }
    this._dynLightManual = true;
    this._dynLightPos[0] = Number(x) || 0.0;
    this._dynLightPos[1] = Number(y) || 0.0;
    this._dynLightPos[2] = Number(z) || 0.0;
    this._dynLightColor[0] = clamp(Number(r) || 0.0, 0.0, 2.0);
    this._dynLightColor[1] = clamp(Number(g) || 0.0, 0.0, 2.0);
    this._dynLightColor[2] = clamp(Number(b) || 0.0, 0.0, 2.0);
    this._dynLightRadius = Math.max(0.0, Number(radius) || 0.0);
  };

  Renderer.prototype.clearDynamicLight = function () {
    this.setDynamicLight(null);
  };

  Renderer.prototype.setDarknessStrength = function (val) {
    if (val === null || val === undefined) {
      this._darknessManual = false;
      this._darknessStrength = 0.0;
      return;
    }
    this._darknessManual = true;
    this._darknessStrength = clamp(Number(val) || 0.0, 0.0, 1.0);
  };

  Renderer.prototype.getDarknessStrength = function () {
    return this._darknessStrength;
  };

  function normalizeSkinPixels64(rgba) {
    if (!rgba) return null;
    var expected = 64 * 64 * 4;
    if (rgba instanceof Uint8Array && rgba.byteLength === expected) {
      return rgba;
    }
    if (typeof Uint8ClampedArray !== 'undefined' && rgba instanceof Uint8ClampedArray && rgba.byteLength === expected) {
      return new Uint8Array(rgba.buffer, rgba.byteOffset, expected);
    }
    if (Array.isArray(rgba) || (typeof rgba.length === 'number' && rgba.length >= expected)) {
      var out = new Uint8Array(expected);
      for (var i = 0; i < expected; i++) {
        out[i] = rgba[i] & 255;
      }
      return out;
    }
    return null;
  }

  function parseCosmeticHexColor(hex, alpha) {
    var a = typeof alpha === 'number' ? alpha : 1.0;
    if (typeof hex !== 'string') return [1.0, 1.0, 1.0, a];
    var s = hex.trim();
    if (s.charAt(0) === '#') s = s.slice(1);
    if (s.length === 3) {
      var r3 = parseInt(s.charAt(0) + s.charAt(0), 16);
      var g3 = parseInt(s.charAt(1) + s.charAt(1), 16);
      var b3 = parseInt(s.charAt(2) + s.charAt(2), 16);
      if (!isNaN(r3) && !isNaN(g3) && !isNaN(b3)) return [r3 / 255, g3 / 255, b3 / 255, a];
    } else if (s.length >= 6) {
      var r6 = parseInt(s.slice(0, 2), 16);
      var g6 = parseInt(s.slice(2, 4), 16);
      var b6 = parseInt(s.slice(4, 6), 16);
      if (!isNaN(r6) && !isNaN(g6) && !isNaN(b6)) return [r6 / 255, g6 / 255, b6 / 255, a];
    }
    return [1.0, 1.0, 1.0, a];
  }

  function resolveCosmeticSpec(val) {
    if (!val) return null;
    if (typeof val === 'object') return val;
    if (typeof val === 'string') {
      if (MC.Shop && typeof MC.Shop.getVisualSpec === 'function') {
        var spec = MC.Shop.getVisualSpec(val);
        if (spec) return spec;
      }
      return { id: val };
    }
    return null;
  }

  function normalizeEmoteKey(raw) {
    if (!raw) return null;
    var s = String(raw).trim().toLowerCase();
    if (!s) return null;
    if (s.indexOf('emote_') === 0) return s.slice(6);
    return s;
  }

  function makeBoxPart(pos, size, rotX, rotY, rotZ, pivot, tint, lightPair, emissive) {
    var m = new Float32Array(16);
    mat4BoxModel(m, pos, size, rotX || 0, rotY || 0, rotZ || 0, pivot || null);
    var part = {
      mat: m,
      skinLayer: -1,
      tint: tint || [1, 1, 1, 1],
      light: lightPair || [15, 0]
    };
    if (emissive && emissive > 0) part.emissive = emissive;
    if (tint && tint.length > 3 && tint[3] < 0.99) part.translucent = true;
    return part;
  }

  function mat4Translate(out, x, y, z) {
    mat4Identity(out);
    out[12] = x;
    out[13] = y;
    out[14] = z;
    return out;
  }

  function mat4RotX(out, rad) {
    mat4Identity(out);
    var c = Math.cos(rad);
    var s = Math.sin(rad);
    out[5] = c;  out[6] = s;
    out[9] = -s; out[10] = c;
    return out;
  }

  function mat4RotY(out, rad) {
    mat4Identity(out);
    var c = Math.cos(rad);
    var s = Math.sin(rad);
    out[0] = c;  out[2] = -s;
    out[8] = s;  out[10] = c;
    return out;
  }

  Renderer.prototype._ensureSkinAtlas = function () {
    if (this.skinAtlas) return this.skinAtlas;
    var gl = this.gl;
    if (!gl) return null;
    if (MC.Textures && typeof MC.Textures.buildSkinAtlas === 'function') {
      this.skinAtlas = MC.Textures.buildSkinAtlas(gl);
      if (this.skinAtlas) return this.skinAtlas;
    }
    var tex = gl.createTexture();
    var layerCount = (MC.Textures && typeof MC.Textures.SKIN_COUNT === 'number')
      ? Math.max(64, MC.Textures.SKIN_COUNT)
      : 64;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 64, 64, layerCount);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    this.skinAtlas = tex;
    return tex;
  };

  Renderer.prototype._uploadSkinLayer = function (layerIndex, rgba64x64) {
    var pixels = normalizeSkinPixels64(rgba64x64);
    if (!pixels) return false;
    var tex = this._ensureSkinAtlas();
    if (!tex || !this.gl) return false;
    var gl = this.gl;
    var layer = Math.max(0, Math.min(63, layerIndex | 0));
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      0,
      0,
      layer,
      64,
      64,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixels
    );
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return true;
  };

  Renderer.prototype.setPlayerSkinPixels = function (rgba64x64) {
    if (!rgba64x64) {
      this._hasCustomPlayerSkin = false;
      this._customPlayerSkinPixels = null;
      return false;
    }
    var pixels = normalizeSkinPixels64(rgba64x64);
    if (!pixels) return false;
    this._customPlayerSkinPixels = pixels;
    var ok = this._uploadSkinLayer(this._customPlayerSkinLayer, pixels);
    this._hasCustomPlayerSkin = ok;
    return ok;
  };

  Renderer.prototype.setRemotePlayerSkin = function (peerId, rgba64x64) {
    if (!peerId) return -1;
    var key = String(peerId);
    if (!rgba64x64) {
      this._remoteSkinLayers.delete(key);
      return -1;
    }
    var pixels = normalizeSkinPixels64(rgba64x64);
    if (!pixels) return -1;

    var MIN_LAYER = 51;
    var MAX_LAYER = 63;
    var entry = this._remoteSkinLayers.get(key);
    var layer = -1;

    if (entry) {
      layer = entry.layer;
      entry.lastUsed = ++this._remoteSkinUseSeq;
      entry.pixels = pixels;
    } else {
      var used = {};
      this._remoteSkinLayers.forEach(function (v) { used[v.layer] = true; });
      for (var cand = MIN_LAYER; cand <= MAX_LAYER; cand++) {
        if (!used[cand]) {
          layer = cand;
          break;
        }
      }
      if (layer === -1) {
        var oldestKey = null;
        var oldestSeq = Infinity;
        this._remoteSkinLayers.forEach(function (v, k) {
          if (v.lastUsed < oldestSeq) {
            oldestSeq = v.lastUsed;
            oldestKey = k;
          }
        });
        if (oldestKey !== null) {
          layer = this._remoteSkinLayers.get(oldestKey).layer;
          this._remoteSkinLayers.delete(oldestKey);
        } else {
          layer = MIN_LAYER;
        }
      }
      this._remoteSkinLayers.set(key, { layer: layer, lastUsed: ++this._remoteSkinUseSeq, pixels: pixels });
    }

    if (!this._uploadSkinLayer(layer, pixels)) {
      return -1;
    }
    return layer;
  };

  Renderer.prototype.setBlueprintPreview = function (previewBlocks, ox, oy, oz) {
    if (!previewBlocks || !Array.isArray(previewBlocks) || previewBlocks.length === 0) {
      this._blueprintPreview = null;
      return;
    }
    this._blueprintPreview = {
      blocks: previewBlocks,
      ox: Math.floor(ox || 0),
      oy: Math.floor(oy || 0),
      oz: Math.floor(oz || 0)
    };
  };

  Renderer.prototype._renderBlueprintPreview = function (viewProj, timeSec) {
    var bp = this._blueprintPreview;
    if (!bp || !bp.blocks || bp.blocks.length === 0) return;

    var gl = this.gl;
    var blocks = bp.blocks;
    var ox = bp.ox;
    var oy = bp.oy;
    var oz = bp.oz;
    var pulse = 0.05 * Math.sin((timeSec || 0) * 4.5);
    var lt = this._lastLighting;

    // 1. Translucent cyan ghost boxes
    var boxP = this.boxProg;
    var bu = boxP.u;
    gl.useProgram(boxP.program);
    gl.bindVertexArray(this.unitCube.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
    gl.uniform1i(bu.uTexArray, 0);
    gl.uniform3fv(bu.uSkyLightCol, lt.skyLightCol);
    gl.uniform3fv(bu.uAmbientCol, lt.ambientCol || [0.036, 0.040, 0.050]);
    gl.uniform1f(bu.uBlockFlicker, 1.0);
    gl.uniform1f(bu.uNightVision, 0.0);
    gl.uniform1f(bu.uIsCrack, 0.0);
    gl.uniform1f(bu.uSharpTex, 1.0);
    gl.uniform1f(bu.uApplyFog, 1.0);
    gl.uniform3fv(bu.uCamPos, lt.camPos);
    gl.uniform3fv(bu.uFogCol, lt.fogCol);
    gl.uniform1f(bu.uFogStart, lt.fogStart);
    gl.uniform1f(bu.uFogEnd, lt.fogEnd);
    gl.uniform1f(bu.uTime, timeSec || 0.0);
    gl.uniform3fv(bu.uDynLightPos, this._activeDynLightPos);
    gl.uniform3fv(bu.uDynLightColor, this._activeDynLightColor);
    gl.uniform1f(bu.uDynLightRadius, 0.0);
    gl.uniform4f(bu.uFaceLayersA, 63, 63, 63, 63);
    gl.uniform2f(bu.uFaceLayersB, 63, 63);
    gl.uniform4f(bu.uColor, 0.14, 0.86, 1.0, 0.26 + pulse);
    gl.uniform1f(bu.uLight, 240.0);
    gl.uniform1f(bu.uFlash, 0.0);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    var maxSolid = Math.min(blocks.length, 4096);
    var sizeGhost = [0.992, 0.992, 0.992];
    for (var i = 0; i < maxSolid; i++) {
      var blk = blocks[i];
      if (!blk) continue;
      var bx = ox + (blk.x || 0) + 0.5;
      var by = oy + (blk.y || 0) + 0.5;
      var bz = oz + (blk.z || 0) + 0.5;
      mat4BoxModel(this._model, [bx, by, bz], sizeGhost, 0, 0, 0, null);
      mat4Multiply(this._mvp, viewProj, this._model);
      gl.uniformMatrix4fv(bu.uModel, false, this._model);
      gl.uniformMatrix4fv(bu.uMVP, false, this._mvp);
      gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null);

    // 2. Crisp cyan wireframe outlines
    gl.useProgram(this.lineProg.program);
    gl.bindVertexArray(this.wireCube.vao);
    gl.uniform4f(this.lineProg.u.uColor, 0.28, 0.96, 1.0, 0.80 + pulse);
    var maxWire = Math.min(blocks.length, 1500);
    var wireStep = blocks.length > maxWire ? Math.ceil(blocks.length / maxWire) : 1;
    var sizeWire = [1.003, 1.003, 1.003];
    for (var j = 0; j < blocks.length; j += wireStep) {
      var wb = blocks[j];
      if (!wb) continue;
      var wx = ox + (wb.x || 0) + 0.5;
      var wy = oy + (wb.y || 0) + 0.5;
      var wz = oz + (wb.z || 0) + 0.5;
      mat4BoxModel(this._model, [wx, wy, wz], sizeWire, 0, 0, 0, null);
      mat4Multiply(this._mvp, viewProj, this._model);
      gl.uniformMatrix4fv(this.lineProg.u.uMVP, false, this._mvp);
      gl.drawArrays(gl.LINES, 0, this.wireCube.count);
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
  };

  Renderer.prototype._remapPlayerSkinParts = function (parts, customLayer) {
    if (!parts || typeof customLayer !== 'number' || customLayer < 0) return;
    for (var i = 0; i < parts.length; i++) {
      var pt = parts[i];
      if (pt && typeof pt.skinLayer === 'number' && pt.skinLayer >= 0 && pt.skinLayer <= 3) {
        pt.skinLayer = customLayer;
      }
    }
  };

  function hasOverlayPixelsInRegion(pixels, u, v, w, h, d) {
    if (!pixels || pixels.length < 64 * 64 * 4) return false;
    var x0 = Math.max(0, u);
    var y0 = Math.max(0, v);
    var x1 = Math.min(64, u + 2 * d + 2 * w);
    var y1 = Math.min(64, v + d + h);
    for (var y = y0; y < y1; y++) {
      var rowOff = y * 64;
      for (var x = x0; x < x1; x++) {
        if (pixels[(rowOff + x) * 4 + 3] > 16) return true;
      }
    }
    return false;
  }

  Renderer.prototype._appendSkinOverlayParts = function (parts, skinPixels, skinLayer) {
    if (!parts || parts.length === 0 || !skinPixels || skinPixels.length < 64 * 64 * 4) return;
    var baseLen = parts.length;
    for (var i = 0; i < baseLen; i++) {
      var pt = parts[i];
      if (!pt || !pt.uvBox || !pt.mat) continue;
      if (typeof pt.skinLayer !== 'number') continue;
      if (pt.skinLayer !== skinLayer && (pt.skinLayer < 0 || pt.skinLayer > 3)) continue;
      var ub = pt.uvBox;
      var ov = null;
      var sx = 1.09, sy = 1.045, sz = 1.11;
      if (ub[0] === 16 && ub[1] === 16 && ub[2] === 8 && ub[3] === 12) {
        ov = [16, 32, 8, 12, 4]; // jacket overlay
        sx = 1.065; sy = 1.045; sz = 1.12;
      } else if (ub[0] === 40 && ub[1] === 16 && ub[3] === 12) {
        ov = [40, 32, 4, 12, 4]; // right sleeve overlay
      } else if (ub[0] === 32 && ub[1] === 48 && ub[3] === 12) {
        ov = [48, 48, 4, 12, 4]; // left sleeve overlay
      } else if (ub[0] === 0 && ub[1] === 16 && ub[3] === 12) {
        ov = [0, 32, 4, 12, 4]; // right pants overlay
      } else if (ub[0] === 16 && ub[1] === 48 && ub[3] === 12) {
        ov = [0, 48, 4, 12, 4]; // left pants overlay
      }
      if (!ov) continue;
      if (!hasOverlayPixelsInRegion(skinPixels, ov[0], ov[1], ov[2], ov[3], ov[4])) continue;
      var m = new Float32Array(pt.mat);
      m[0] *= sx; m[1] *= sx; m[2] *= sx;
      m[4] *= sy; m[5] *= sy; m[6] *= sy;
      m[8] *= sz; m[9] *= sz; m[10] *= sz;
      parts.push({
        mat: m,
        skinLayer: pt.skinLayer,
        uvBox: ov,
        tint: pt.tint || [1, 1, 1, 1],
        light: pt.light || [15, 0],
        flash: pt.flash || 0,
        flashColor: pt.flashColor,
        translucent: true
      });
    }
  };

  Renderer.prototype._preparePlayerEmote = function (playerObj, timeSec) {
    var rawEmote = (playerObj && (playerObj.emote || (typeof playerObj.activeEmote === 'string' ? playerObj.activeEmote : (playerObj.activeEmote && playerObj.activeEmote.id)))) || null;
    var emoteKey = normalizeEmoteKey(rawEmote);
    if (!emoteKey) {
      return { animPlayer: playerObj, emoteKey: null, dy: 0, flipRx: 0, pivotY: 0.9 };
    }

    var elapsed = (playerObj.activeEmote && typeof playerObj.activeEmote.elapsed === 'number')
      ? playerObj.activeEmote.elapsed
      : (timeSec || 0);
    var duration = (playerObj.activeEmote && typeof playerObj.activeEmote.duration === 'number' && playerObj.activeEmote.duration > 0)
      ? playerObj.activeEmote.duration
      : 1.4;

    var animPlayer = Object.assign({}, playerObj);
    var dy = 0;
    var flipRx = 0;
    var pivotY = 0.92;

    if (emoteKey === 'wave') {
      animPlayer.attackAnim = 0.45 + 0.50 * (0.5 + 0.5 * Math.sin(timeSec * 14.0));
      animPlayer.swingProgress = animPlayer.attackAnim;
      animPlayer.pitch = -0.14 + Math.sin(timeSec * 5.0) * 0.08;
    } else if (emoteKey === 'dance') {
      dy = Math.abs(Math.sin(timeSec * 8.5)) * 0.18;
      animPlayer.bodyYaw = (animPlayer.bodyYaw !== undefined ? animPlayer.bodyYaw : (animPlayer.yaw || 0)) + Math.sin(timeSec * 6.5) * 0.48;
      animPlayer.attackAnim = 0.5 + 0.45 * Math.sin(timeSec * 9.0);
      animPlayer.swingProgress = animPlayer.attackAnim;
      animPlayer.walkDist = (animPlayer.walkDist || 0) + Math.sin(timeSec * 8.5) * 0.55;
      animPlayer.limbSwing = animPlayer.walkDist * WALK_LIMB_PER_BLOCK;
      animPlayer.limbSwingAmount = 0.55;
      animPlayer.vx = 1.6;
    } else if (emoteKey === 'cheer') {
      dy = Math.abs(Math.sin(timeSec * 8.0)) * 0.42;
      animPlayer.attackAnim = 0.72 + 0.26 * Math.sin(timeSec * 16.0);
      animPlayer.swingProgress = animPlayer.attackAnim;
      animPlayer.pitch = -0.22;
    } else if (emoteKey === 'sit') {
      animPlayer.ridingBoat = true;
      animPlayer.sneaking = false;
      animPlayer.crouching = false;
      dy = -0.52;
    } else if (emoteKey === 'backflip') {
      var u = (elapsed % duration) / duration;
      dy = Math.sin(u * Math.PI) * 1.05;
      flipRx = -u * Math.PI * 2.0;
    } else if (emoteKey === 'salute') {
      animPlayer.isBlocking = true;
      animPlayer.pitch = -0.06;
    }

    return {
      animPlayer: animPlayer,
      emoteKey: emoteKey,
      dy: dy,
      flipRx: flipRx,
      pivotY: pivotY
    };
  };

  Renderer.prototype._applyEmoteTransformToParts = function (parts, px, py, pz, bodyYaw, emoteInfo) {
    if (!parts || parts.length === 0 || !emoteInfo || (!emoteInfo.dy && !emoteInfo.flipRx)) return;
    var dy = emoteInfo.dy || 0;
    var flipRx = emoteInfo.flipRx || 0;
    if (Math.abs(flipRx) < 1e-4) {
      for (var i = 0; i < parts.length; i++) {
        if (parts[i] && parts[i].mat) parts[i].mat[13] += dy;
      }
      return;
    }

    var rotY = Math.PI - (bodyYaw || 0);
    var pivY = py + (emoteInfo.pivotY || 0.92);
    var mT1 = new Float32Array(16);
    var mT2 = new Float32Array(16);
    var mRy = new Float32Array(16);
    var mRyInv = new Float32Array(16);
    var mRx = new Float32Array(16);
    var mTmpA = new Float32Array(16);
    var mTmpB = new Float32Array(16);
    var mTotal = new Float32Array(16);

    mat4Translate(mT1, px, pivY + dy, pz);
    mat4RotY(mRy, rotY);
    mat4RotX(mRx, flipRx);
    mat4RotY(mRyInv, -rotY);
    mat4Translate(mT2, -px, -pivY, -pz);

    mat4Multiply(mTmpA, mT1, mRy);
    mat4Multiply(mTmpB, mTmpA, mRx);
    mat4Multiply(mTmpA, mTmpB, mRyInv);
    mat4Multiply(mTotal, mTmpA, mT2);

    for (var j = 0; j < parts.length; j++) {
      var pt = parts[j];
      if (!pt || !pt.mat) continue;
      var nextM = new Float32Array(16);
      mat4Multiply(nextM, mTotal, pt.mat);
      pt.mat = nextM;
    }
  };

  Renderer.prototype._buildCosmeticParts = function (playerObj, timeSec, lightPair, dt, trailKey) {
    var out = [];
    if (!playerObj) return out;
    var cos = playerObj.cosmetics;
    if (!cos || typeof cos !== 'object') return out;

    var px = playerObj.x || 0;
    var py = playerObj.y || 0;
    var pz = playerObj.z || 0;
    var yaw = playerObj.yaw || 0;
    var bodyYaw = playerObj.bodyYaw !== undefined ? playerObj.bodyYaw : yaw;
    var pitch = clamp(playerObj.pitch || 0, -1.45, 1.45);
    var crouching = !!(playerObj.sneaking || playerObj.crouching);
    var crouchDrop = crouching ? 0.14 : 0.0;
    var bodyRotY = Math.PI - bodyYaw;
    var headRotY = Math.PI - yaw;
    var cosB = Math.cos(bodyRotY);
    var sinB = Math.sin(bodyRotY);

    var vx = playerObj.vx || 0;
    var vz = playerObj.vz || 0;
    var speed = Math.sqrt(vx * vx + vz * vz);

    // Track position delta for remote players without explicit vx/vz
    var tKey = trailKey || playerObj.peerId || playerObj.id || 'local';
    var prevTr = this._cosmeticTrailState.get(tKey);
    var movedDist = 0;
    if (prevTr) {
      var mdx = px - prevTr.x;
      var mdy = py - prevTr.y;
      var mdz = pz - prevTr.z;
      movedDist = Math.sqrt(mdx * mdx + mdy * mdy + mdz * mdz);
      if (speed < 0.05 && dt > 0.001) {
        speed = Math.min(10.0, movedDist / dt);
      }
      prevTr.x = px;
      prevTr.y = py;
      prevTr.z = pz;
    } else {
      prevTr = { x: px, y: py, z: pz, acc: 0 };
      this._cosmeticTrailState.set(tKey, prevTr);
    }

    // 1. 3D Cape quad behind torso with pattern-specific voxel motifs + walking/falling sway
    var capeSpec = resolveCosmeticSpec(cos.cape);
    if (capeSpec && !(playerObj.gliding || playerObj.isGliding)) {
      var cPrim = parseCosmeticHexColor(capeSpec.primaryColor || '#b91c1c', 1.0);
      var cAcc = parseCosmeticHexColor(capeSpec.accentColor || '#fbbf24', 1.0);
      var cDark = [cPrim[0] * 0.55, cPrim[1] * 0.55, cPrim[2] * 0.55, 1.0];
      var vy = playerObj.vy || 0;
      var fallLift = vy < -0.8 ? Math.min(0.65, (-vy - 0.8) * 0.06) : (vy > 1.2 ? Math.min(0.24, vy * 0.03) : 0);
      var sway = Math.sin((timeSec || 0) * (3.2 + Math.min(5.0, speed * 1.2))) * (0.045 + Math.min(0.08, speed * 0.015));
      var capePitch = 0.16 + (crouching ? 0.38 : 0.0) + Math.min(0.62, speed * 0.095) + fallLift + sway;

      var armorArr = (playerObj.inventory && Array.isArray(playerObj.inventory.armor))
        ? playerObj.inventory.armor
        : (Array.isArray(playerObj.armor) ? playerObj.armor : null);
      var hasChestArmor = !!(armorArr && armorArr[1] && (typeof armorArr[1] === 'number' ? armorArr[1] > 0 : armorArr[1].id > 0));

      // Anchor shoulder hinge strictly behind torso/jacket/chestplate so front face of cape never clips back
      var shBack = crouching ? (hasChestArmor ? -0.05 : -0.02) : (hasChestArmor ? -0.185 : -0.155);
      var shX = px + shBack * sinB;
      var shY = py + (crouching ? 1.26 : 1.36);
      var shZ = pz + shBack * cosB;
      var capeLen = 0.96;

      // Helper placing a local voxel plate on the cape frame (lx right, ly down from shoulder, lz back >= 0)
      var addCapeBox = function (lx, lyDown, lzBack, sx, sy, sz, col, em) {
        var mSh = new Float32Array(16);
        mat4BoxModel(mSh, [shX, shY, shZ], [1, 1, 1], capePitch, bodyRotY, 0, null);
        var mLoc = new Float32Array(16);
        mat4BoxModel(mLoc, [lx, -lyDown, -lzBack], [sx, sy, sz], 0, 0, 0, null);
        var mOut = new Float32Array(16);
        mat4Multiply(mOut, mSh, mLoc);
        var pt = { mat: mOut, skinLayer: -1, tint: col, light: lightPair || [15, 0] };
        if (em && em > 0) pt.emissive = em;
        out.push(pt);
      };

      // Main cloak body (front face sits at lzBack=0, back face at lzBack=0.046) + shoulder clasp + bottom hem
      addCapeBox(0, capeLen * 0.5, 0.023, 0.58, capeLen, 0.046, cPrim, 0);
      addCapeBox(0, 0.045, 0.029, 0.61, 0.085, 0.056, cAcc, 0.18);
      addCapeBox(0, capeLen - 0.042, 0.036, 0.58, 0.072, 0.036, cAcc, 0.14);

      var pat = capeSpec.pattern || 'heraldic';
      if (pat === 'heraldic') {
        // Royal Crimson: golden 3-prong crown emblem + vertical royal border stripes
        addCapeBox(-0.255, capeLen * 0.5, 0.050, 0.062, capeLen - 0.15, 0.014, cAcc, 0.15);
        addCapeBox(0.255, capeLen * 0.5, 0.050, 0.062, capeLen - 0.15, 0.014, cAcc, 0.15);
        addCapeBox(0, 0.50, 0.052, 0.30, 0.10, 0.016, cAcc, 0.28);
        addCapeBox(-0.11, 0.39, 0.053, 0.07, 0.12, 0.016, cAcc, 0.28);
        addCapeBox(0, 0.36, 0.053, 0.08, 0.18, 0.016, cAcc, 0.35);
        addCapeBox(0.11, 0.39, 0.053, 0.07, 0.12, 0.016, cAcc, 0.28);
      } else if (pat === 'starfield') {
        // Starlight Galaxy: glowing central 4-point star + scattered cosmic stars (distinct Z tiers to prevent Z-fighting)
        var starWhite = [1.0, 0.98, 0.85, 1.0];
        addCapeBox(0, 0.46, 0.052, 0.08, 0.32, 0.014, cAcc, 0.78);
        addCapeBox(0, 0.46, 0.054, 0.28, 0.08, 0.014, cAcc, 0.78);
        addCapeBox(0, 0.46, 0.058, 0.10, 0.10, 0.014, starWhite, 0.95);
        addCapeBox(-0.16, 0.22, 0.052, 0.06, 0.06, 0.014, starWhite, 0.85);
        addCapeBox(0.17, 0.28, 0.052, 0.05, 0.05, 0.014, cAcc, 0.80);
        addCapeBox(-0.14, 0.70, 0.052, 0.06, 0.06, 0.014, cAcc, 0.80);
        addCapeBox(0.15, 0.68, 0.052, 0.05, 0.05, 0.014, starWhite, 0.90);
      } else if (pat === 'dragon_scales') {
        // Ender Dragon: glowing violet eyes with bright pupils + jagged wing chevrons
        var eyeGlow = [0.99, 0.95, 1.0, 1.0];
        addCapeBox(-0.13, 0.31, 0.053, 0.15, 0.09, 0.016, cAcc, 0.90);
        addCapeBox(0.13, 0.31, 0.053, 0.15, 0.09, 0.016, cAcc, 0.90);
        addCapeBox(-0.13, 0.30, 0.060, 0.06, 0.05, 0.012, eyeGlow, 1.0);
        addCapeBox(0.13, 0.30, 0.060, 0.06, 0.05, 0.012, eyeGlow, 1.0);
        addCapeBox(0, 0.52, 0.052, 0.36, 0.06, 0.014, cAcc, 0.60);
        addCapeBox(-0.17, 0.62, 0.052, 0.14, 0.07, 0.014, cAcc, 0.55);
        addCapeBox(0.17, 0.62, 0.052, 0.14, 0.07, 0.014, cAcc, 0.55);
        addCapeBox(0, 0.74, 0.053, 0.20, 0.08, 0.014, cAcc, 0.68);
      } else if (pat === 'creeper_grid') {
        // Creeper Emerald: iconic Creeper face pixels on back (non-overlapping boxes)
        var crDark = [0.05, 0.13, 0.06, 1.0];
        addCapeBox(-0.12, 0.32, 0.053, 0.12, 0.12, 0.016, crDark, 0);
        addCapeBox(0.12, 0.32, 0.053, 0.12, 0.12, 0.016, crDark, 0);
        addCapeBox(0, 0.45, 0.053, 0.12, 0.14, 0.016, crDark, 0);
        addCapeBox(-0.105, 0.56, 0.053, 0.08, 0.18, 0.016, crDark, 0);
        addCapeBox(0.105, 0.56, 0.053, 0.08, 0.18, 0.016, crDark, 0);
        addCapeBox(0, 0.56, 0.053, 0.12, 0.08, 0.016, crDark, 0);
        addCapeBox(0, 0.18, 0.051, 0.44, 0.05, 0.014, cAcc, 0.25);
      } else if (pat === 'flame_gradient') {
        // Sunset Flame: blazing amber/gold flame tiers + radiant solar disc
        var midFlame = [0.96, 0.48, 0.08, 1.0];
        addCapeBox(0, 0.31, 0.053, 0.22, 0.22, 0.016, cAcc, 0.78);
        addCapeBox(0, 0.58, 0.051, 0.52, 0.18, 0.014, midFlame, 0.45);
        addCapeBox(-0.17, 0.75, 0.054, 0.14, 0.22, 0.014, cAcc, 0.68);
        addCapeBox(0, 0.73, 0.056, 0.16, 0.26, 0.014, cAcc, 0.85);
        addCapeBox(0.17, 0.75, 0.054, 0.14, 0.22, 0.014, cAcc, 0.68);
      } else if (pat === 'sculk_veins') {
        // Deep Dark Sculk: glowing bioluminescent cyan core + Warden rib veins
        addCapeBox(0, 0.46, 0.053, 0.18, 0.24, 0.016, cAcc, 0.90);
        addCapeBox(0, 0.46, 0.060, 0.08, 0.12, 0.012, cDark, 0);
        addCapeBox(-0.18, 0.30, 0.052, 0.14, 0.05, 0.014, cAcc, 0.75);
        addCapeBox(0.18, 0.30, 0.052, 0.14, 0.05, 0.014, cAcc, 0.75);
        addCapeBox(-0.18, 0.62, 0.052, 0.14, 0.05, 0.014, cAcc, 0.75);
        addCapeBox(0.18, 0.62, 0.052, 0.14, 0.05, 0.014, cAcc, 0.75);
      } else {
        addCapeBox(0, 0.46, 0.052, 0.28, 0.28, 0.016, cAcc, 0.25);
      }
    }

    // 2. 3D Hat voxel geometry on top of head (tracks yaw, pitch, and crouch forward offset)
    var hatSpec = resolveCosmeticSpec(cos.hat);
    if (hatSpec) {
      var hPrim = parseCosmeticHexColor(hatSpec.primaryColor || '#facc15', 1.0);
      var hAcc = parseCosmeticHexColor(hatSpec.accentColor || '#ef4444', 1.0);
      var hEmissive = hatSpec.glowColor ? 0.55 : 0.0;
      var gType = hatSpec.geometryType || 'crown';
      var neckY = py + (crouching ? 1.22 : 1.406);
      var crouchFwd = crouching ? 0.21 : 0.0;
      var neckX = px + crouchFwd * sinB;
      var neckZ = pz + crouchFwd * cosB;
      var hPitch = -pitch;

      // Helper to attach a local-head-space voxel box (lx, ly, lz from neck pivot)
      var addHeadBox = function (lx, ly, lz, sx, sy, sz, col, em) {
        var mNeck = new Float32Array(16);
        mat4BoxModel(mNeck, [neckX, neckY, neckZ], [1, 1, 1], hPitch, headRotY, 0, null);
        var mLocal = new Float32Array(16);
        mat4BoxModel(mLocal, [lx, ly, lz], [sx, sy, sz], 0, 0, 0, null);
        var mOut = new Float32Array(16);
        mat4Multiply(mOut, mNeck, mLocal);
        var pt = { mat: mOut, skinLayer: -1, tint: col, light: lightPair || [15, 0] };
        if (em && em > 0) pt.emissive = em;
        if (col && col.length > 3 && col[3] < 0.99) pt.translucent = true;
        out.push(pt);
      };

      if (gType === 'crown') {
        // Golden headband + 4 raised spires + front ruby gem
        addHeadBox(0, 0.50, 0, 0.52, 0.10, 0.52, hPrim, hEmissive * 0.4);
        addHeadBox(-0.21, 0.60, 0.21, 0.10, 0.14, 0.10, hPrim, hEmissive * 0.5);
        addHeadBox(0.21, 0.60, 0.21, 0.10, 0.14, 0.10, hPrim, hEmissive * 0.5);
        addHeadBox(-0.21, 0.60, -0.21, 0.10, 0.14, 0.10, hPrim, hEmissive * 0.5);
        addHeadBox(0.21, 0.60, -0.21, 0.10, 0.14, 0.10, hPrim, hEmissive * 0.5);
        addHeadBox(0, 0.63, 0.22, 0.12, 0.18, 0.08, hPrim, hEmissive * 0.5);
        addHeadBox(0, 0.52, 0.27, 0.10, 0.09, 0.04, hAcc, 0.45);
      } else if (gType === 'wizard_cone') {
        addHeadBox(0, 0.49, 0, 0.78, 0.07, 0.78, hPrim, 0);
        addHeadBox(0, 0.56, 0, 0.48, 0.09, 0.48, hAcc, 0.3);
        addHeadBox(0, 0.69, -0.02, 0.38, 0.20, 0.38, hPrim, 0);
        addHeadBox(0, 0.86, -0.06, 0.24, 0.18, 0.24, hPrim, 0);
        addHeadBox(0, 1.00, -0.11, 0.12, 0.14, 0.12, hPrim, hEmissive * 0.4);
      } else if (gType === 'viking_helm') {
        addHeadBox(0, 0.47, 0, 0.54, 0.16, 0.54, hPrim, 0);
        addHeadBox(0, 0.57, 0, 0.40, 0.09, 0.40, hPrim, 0);
        // Left & right curved voxel horns
        addHeadBox(-0.34, 0.52, 0.02, 0.18, 0.09, 0.09, hAcc, 0);
        addHeadBox(-0.42, 0.63, 0.04, 0.09, 0.18, 0.09, hAcc, 0);
        addHeadBox(0.34, 0.52, 0.02, 0.18, 0.09, 0.09, hAcc, 0);
        addHeadBox(0.42, 0.63, 0.04, 0.09, 0.18, 0.09, hAcc, 0);
      } else if (gType === 'halo_ring') {
        var bobH = 0.68 + Math.sin((timeSec || 0) * 3.5) * 0.035;
        addHeadBox(0, bobH, 0.24, 0.48, 0.06, 0.07, hPrim, 0.9);
        addHeadBox(0, bobH, -0.24, 0.48, 0.06, 0.07, hPrim, 0.9);
        addHeadBox(0.24, bobH, 0, 0.07, 0.06, 0.42, hPrim, 0.9);
        addHeadBox(-0.24, bobH, 0, 0.07, 0.06, 0.42, hPrim, 0.9);
      } else if (gType === 'top_hat') {
        addHeadBox(0, 0.49, 0, 0.70, 0.06, 0.70, hPrim, 0);
        addHeadBox(0, 0.57, 0, 0.46, 0.09, 0.46, hAcc, 0);
        addHeadBox(0, 0.76, 0, 0.44, 0.30, 0.44, hPrim, 0);
      } else if (gType === 'cat_ears') {
        addHeadBox(0, 0.49, 0, 0.52, 0.06, 0.12, hPrim, hEmissive * 0.4);
        addHeadBox(-0.18, 0.60, 0.02, 0.14, 0.18, 0.09, hPrim, hEmissive * 0.5);
        addHeadBox(-0.18, 0.59, 0.05, 0.08, 0.11, 0.04, hAcc, 0.7);
        addHeadBox(0.18, 0.60, 0.02, 0.14, 0.18, 0.09, hPrim, hEmissive * 0.5);
        addHeadBox(0.18, 0.59, 0.05, 0.08, 0.11, 0.04, hAcc, 0.7);
      } else if (gType === 'space_visor') {
        addHeadBox(0, 0.26, 0, 0.56, 0.56, 0.56, [hPrim[0], hPrim[1], hPrim[2], 0.42], 0.1);
        addHeadBox(0, 0.28, 0.29, 0.44, 0.26, 0.04, [hAcc[0], hAcc[1], hAcc[2], 0.85], 0.45);
      } else {
        addHeadBox(0, 0.50, 0, 0.54, 0.14, 0.54, hPrim, hEmissive * 0.3);
        addHeadBox(0, 0.48, 0.30, 0.50, 0.05, 0.16, hAcc, 0);
      }
    }

    // 3. Emit Cosmetic Trail & Aura Particles
    this._emitCosmeticTrail(playerObj, timeSec, dt, trailKey, false);

    return out;
  };

  Renderer.prototype._emitCosmeticTrail = function (playerObj, timeSec, dt, trailKey, isFirstPerson) {
    if (!playerObj || !dt || dt <= 0) return;
    var cos = playerObj.cosmetics;
    if (!cos || typeof cos !== 'object') return;
    var trailSpec = resolveCosmeticSpec(cos.trail);
    if (!trailSpec) return;

    var px = playerObj.x || 0;
    var py = playerObj.y || 0;
    var pz = playerObj.z || 0;
    var bodyYaw = playerObj.bodyYaw !== undefined ? playerObj.bodyYaw : (playerObj.yaw || 0);
    var bodyRotY = Math.PI - bodyYaw;
    var cosB = Math.cos(bodyRotY);
    var sinB = Math.sin(bodyRotY);

    var vx = playerObj.vx || 0;
    var vz = playerObj.vz || 0;
    var speed = Math.sqrt(vx * vx + vz * vz);

    var tKey = trailKey || playerObj.peerId || playerObj.id || 'local';
    var prevTr = this._cosmeticTrailState.get(tKey);
    var movedDist = 0;
    if (prevTr) {
      var mdx = px - prevTr.x;
      var mdy = py - prevTr.y;
      var mdz = pz - prevTr.z;
      movedDist = Math.sqrt(mdx * mdx + mdy * mdy + mdz * mdz);
      if (speed < 0.05 && dt > 0.001) speed = Math.min(10.0, movedDist / dt);
      prevTr.x = px;
      prevTr.y = py;
      prevTr.z = pz;
    } else {
      prevTr = { x: px, y: py, z: pz, acc: 0 };
      this._cosmeticTrailState.set(tKey, prevTr);
    }

    var isMoving = (speed > 0.30 || movedDist > 0.012);
    var baseRate = typeof trailSpec.rate === 'number' ? clamp(trailSpec.rate, 6, 22) : 12;
    var rate = isMoving ? baseRate : (isFirstPerson ? baseRate * 0.25 : baseRate * 0.42);
    prevTr.acc = (prevTr.acc || 0) + dt * rate;
    var emitCount = Math.min(4, Math.floor(prevTr.acc));
    if (emitCount <= 0) return;
    prevTr.acc -= emitCount;

    var cols = (Array.isArray(trailSpec.colors) && trailSpec.colors.length > 0)
      ? trailSpec.colors
      : ['#fde047', '#ffffff'];
    var pSize = typeof trailSpec.size === 'number' ? clamp(trailSpec.size * 0.95, 0.08, 0.22) : 0.13;
    var pGrav = typeof trailSpec.gravity === 'number' ? trailSpec.gravity : -0.15;
    var styleId = trailSpec.style || 'sparkle';

    for (var ti = 0; ti < emitCount; ti++) {
      var hexCol = cols[Math.floor(Math.random() * cols.length)];
      var rgbaCol = parseCosmeticHexColor(hexCol, 0.95);
      var ex, ey, ez;
      if (isFirstPerson) {
        // Spawn behind/around feet so subtle trail motes appear when moving or looking down without obstructing crosshair
        var fpBack = isMoving ? (0.45 + Math.random() * 0.35) : (0.55 + Math.random() * 0.35);
        var fpSide = (Math.random() - 0.5) * 0.85;
        ex = px - sinB * fpBack + cosB * fpSide;
        ey = py + 0.12 + Math.random() * 0.52;
        ez = pz - cosB * fpBack - sinB * fpSide;
      } else if (isMoving) {
        var backDist = 0.26 + Math.random() * 0.28;
        ex = px - sinB * backDist + (Math.random() - 0.5) * 0.50;
        ey = py + 0.18 + Math.random() * 0.95;
        ez = pz - cosB * backDist + (Math.random() - 0.5) * 0.50;
      } else {
        // Gentle ambient aura ring around player when standing still
        var ang = ((timeSec || 0) * 2.2) + Math.random() * Math.PI * 2;
        var rad = 0.48 + Math.random() * 0.26;
        ex = px + Math.cos(ang) * rad;
        ey = py + 0.18 + Math.random() * 1.15;
        ez = pz + Math.sin(ang) * rad;
      }
      this.spawnParticle(styleId, ex, ey, ez, {
        vx: (Math.random() - 0.5) * 0.35,
        vy: 0.22 + Math.random() * 0.35 - pGrav * 0.45,
        vz: (Math.random() - 0.5) * 0.35,
        size: pSize,
        maxAge: 0.75 + Math.random() * 0.55,
        color: rgbaCol,
        fullBright: true
      });
    }
  };

  Renderer.prototype._ensureOverlayCanvas = function () {
    if (this._overlayCanvas && this._overlayCtx) return this._overlayCtx;
    if (typeof document === 'undefined' || !this.canvas || !this.canvas.parentNode) return null;
    var existing = document.getElementById('world-overlay-2d');
    var ov = existing || document.createElement('canvas');
    if (!existing) {
      ov.id = 'world-overlay-2d';
      ov.style.position = 'fixed';
      ov.style.left = '0';
      ov.style.top = '0';
      ov.style.width = '100%';
      ov.style.height = '100%';
      ov.style.pointerEvents = 'none';
      ov.style.zIndex = '3';
      this.canvas.parentNode.insertBefore(ov, this.canvas.nextSibling);
    }
    ov.width = this.canvas.width || 1280;
    ov.height = this.canvas.height || 720;
    this._overlayCanvas = ov;
    this._overlayCtx = ov.getContext ? ov.getContext('2d') : null;
    return this._overlayCtx;
  };

  Renderer.prototype.resize = function (rollingFps) {
    var gl = this.gl;
    var canvas = this.canvas;
    var cfg = this._graphicsConfig;
    if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      this._baseCanvasWidth = canvas.clientWidth;
      this._baseCanvasHeight = canvas.clientHeight;
    }
    var cssW = this._baseCanvasWidth || 1280;
    var cssH = this._baseCanvasHeight || 720;
    var dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    var w, h;

    if (this._dprScaler && MC.PerfHighFPS) {
      var perfCfg = (typeof MC.PerfHighFPS.getSettings === 'function')
        ? MC.PerfHighFPS.getSettings()
        : null;
      var renderScale = perfCfg ? perfCfg.renderScale : 'auto';
      if (renderScale === 'auto' && cfg && cfg.preset !== 'high' && typeof cfg.renderScale === 'number' && cfg.renderScale > 0 && cfg.renderScale < 1.0) {
        renderScale = cfg.renderScale;
      }
      var target = this._dprScaler.applyToCanvas(canvas, cssW, cssH, dpr, renderScale, rollingFps);
      w = target.width;
      h = target.height;
    } else {
      var scale;
      if (cfg && typeof cfg.renderScale === 'number' && cfg.renderScale > 0) {
        scale = (cfg.preset === 'high')
          ? Math.min(dpr, 2)
          : cfg.renderScale;
      } else {
        scale = Math.min(dpr, 2);
      }
      w = Math.max(1, Math.round(cssW * scale));
      h = Math.max(1, Math.round(cssH * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }
    if (this._overlayCanvas && (this._overlayCanvas.width !== w || this._overlayCanvas.height !== h)) {
      this._overlayCanvas.width = w;
      this._overlayCanvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  };

  Renderer.prototype.renderFreshForCapture = function () {
    if (!this._lastRenderState) return false;
    this.render(this._lastRenderState);
    if (this.gl && typeof this.gl.finish === 'function') {
      try { this.gl.finish(); } catch (_) {}
    }
    return true;
  };

  Renderer.prototype._uploadSubMesh = function (verts, indices, isTranslucent) {
    if (!verts || !indices || indices.length === 0) return null;
    var gl = this.gl;
    var vao = gl.createVertexArray();
    var vbo = gl.createBuffer();
    var ibo = gl.createBuffer();

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    if (isTranslucent) {
      // 8-float VAO: aPos(3), aUV(2), aTexLayer(1), aTopFlag(1), aLight(1)
      var strideT = 8 * 4;
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, strideT, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, strideT, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, strideT, 20);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, strideT, 24);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, strideT, 28);
    } else {
      // 9-float VAO: aPos(3), aUV(2), aTexLayer(1), aNormalId(1), aAO(1), aLight(1)
      var strideS = 9 * 4;
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, strideS, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, strideS, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, strideS, 20);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, strideS, 24);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, strideS, 28);
      gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 1, gl.FLOAT, false, strideS, 32);
    }

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    var indexType = (indices instanceof Uint16Array) ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    return { vao: vao, vbo: vbo, ibo: ibo, count: indices.length, indexType: indexType };
  };

  Renderer.prototype._destroySubMesh = function (sub) {
    if (!sub) return;
    var gl = this.gl;
    gl.deleteVertexArray(sub.vao);
    gl.deleteBuffer(sub.vbo);
    gl.deleteBuffer(sub.ibo);
  };

  Renderer.prototype.uploadChunkMesh = function (key, meshData) {
    this.deleteChunkMesh(key);
    if (!meshData) return;

    var parts = String(key).split(',');
    var cx = parseInt(parts[0], 10) || 0;
    var cz = parseInt(parts[1], 10) || 0;

    var solid = this._uploadSubMesh(meshData.solidVerts, meshData.solidIndices, false);
    var cutout = this._uploadSubMesh(meshData.cutoutVerts, meshData.cutoutIndices, false);
    var trans = this._uploadSubMesh(meshData.transVerts, meshData.transIndices, true);

    if (!solid && !cutout && !trans) return;

    this.chunks.set(key, {
      cx: cx,
      cz: cz,
      minX: cx * 16,
      minZ: cz * 16,
      centerX: cx * 16 + 8,
      centerZ: cz * 16 + 8,
      solid: solid,
      cutout: cutout,
      trans: trans,
      enchantTables: (meshData.enchantTables && meshData.enchantTables.length > 0) ? meshData.enchantTables : null
    });
  };

  Renderer.prototype.deleteChunkMesh = function (key) {
    var existing = this.chunks.get(key);
    if (!existing) return;
    this._destroySubMesh(existing.solid);
    this._destroySubMesh(existing.cutout);
    this._destroySubMesh(existing.trans);
    this.chunks.delete(key);
  };

  Renderer.prototype.clearAllChunks = function () {
    var self = this;
    this.chunks.forEach(function (chunk) {
      self._destroySubMesh(chunk.solid);
      self._destroySubMesh(chunk.cutout);
      self._destroySubMesh(chunk.trans);
    });
    this.chunks.clear();
  };

  Renderer.prototype.getIcons = function () {
    return MC.Textures.generateIcons();
  };

  Renderer.prototype._getItemMesh = function (itemId) {
    if (this.itemMeshes.has(itemId)) return this.itemMeshes.get(itemId);
    var pixels = null;
    if (isBlockId(itemId)) {
      var faces = MC.Textures.getBlockFaceLayers(itemId);
      pixels = MC.Textures.getLayerPixels(faces[4] !== undefined ? faces[4] : faces[0]);
      if (!pixels && typeof MC.Textures.getItemPixels === 'function') {
        pixels = MC.Textures.getItemPixels(itemId);
      }
    } else if (itemId > 0) {
      pixels = MC.Textures.getItemPixels(itemId);
    }
    if (!pixels) {
      this.itemMeshes.set(itemId, null);
      return null;
    }
    var mesh = buildExtrudedSpriteVAO(this.gl, pixels);
    this.itemMeshes.set(itemId, mesh);
    return mesh;
  };

  Renderer.prototype._computeAtmosphere = function (state) {
    var isNether = state.dimension === 'nether';
    var isEnd = state.dimension === 'end';
    var dayTime = typeof state.dayTime === 'number' ? ((state.dayTime % 1) + 1) % 1 : 0.25;
    var weather = (isNether || isEnd) ? 'clear' : (state.weather || 'clear');
    var rain = (weather === 'rain' || weather === 'snow') ? 1.0 : 0.0;
    var underwater = state.underwater || 0;
    var renderDist = state.renderDist || (MC.CONST ? MC.CONST.DEFAULT_RENDER_DIST : 6);
    var timeSec = state.timeSec || 0;
    var blockFlicker = 0.965 + 0.035 * Math.sin(timeSec * 7.3) * Math.sin(timeSec * 13.1);
    var viewDist = Math.max(24.0, (renderDist - 0.35) * 16.0);

    if (isEnd) {
      var eZenith = [0.035, 0.018, 0.075];
      var eHorizon = [0.085, 0.042, 0.145];
      var eGround = [0.02, 0.01, 0.045];
      var eFogCol = [0.07, 0.035, 0.12];
      var eFogStart = Math.min(viewDist * 0.34, 38.0);
      var eFogEnd = Math.min(viewDist * 0.90, 112.0);
      if (underwater === 2) {
        eFogCol = [0.78, 0.22, 0.04];
        eFogStart = 0.4;
        eFogEnd = 7.5;
      } else if (underwater === 1) {
        eFogCol = [0.06, 0.27, 0.49];
        eFogStart = 1.5;
        eFogEnd = 22.0;
      }
      return {
        isNether: false,
        isEnd: true,
        sunDir: [0.0, 1.0, 0.0],
        dayFactor: 0.25,
        twilight: 0.0,
        rain: 0.0,
        underwater: underwater,
        zenith: eZenith,
        horizon: eHorizon,
        groundCol: eGround,
        skyLightCol: [0.76, 0.68, 0.88],
        ambientCol: [0.16, 0.13, 0.21],
        skyReflectCol: [0.14, 0.08, 0.22],
        cloudCol: [0.12, 0.06, 0.18],
        fogCol: eFogCol,
        fogStart: eFogStart,
        fogEnd: eFogEnd,
        blockFlicker: blockFlicker
      };
    }

    if (isNether) {
      var nHorizon = [0.24, 0.04, 0.04];
      var nZenith = [0.11, 0.02, 0.02];
      var nGround = [0.15, 0.03, 0.025];
      var nFogCol = [0.22, 0.04, 0.04];
      var nFogStart = Math.min(viewDist * 0.22, 22.0);
      var nFogEnd = Math.min(viewDist * 0.72, 74.0);
      if (underwater === 2) {
        nFogCol = [0.78, 0.22, 0.04];
        nFogStart = 0.4;
        nFogEnd = 7.5;
      } else if (underwater === 1) {
        nFogCol = [0.06, 0.27, 0.49];
        nFogStart = 1.5;
        nFogEnd = 22.0;
      }
      return {
        isNether: true,
        isEnd: false,
        sunDir: [0.0, -1.0, 0.0],
        dayFactor: 0.0,
        twilight: 0.0,
        rain: 0.0,
        underwater: underwater,
        zenith: nZenith,
        horizon: nHorizon,
        groundCol: nGround,
        skyLightCol: [0.46, 0.22, 0.16],
        ambientCol: [0.22, 0.10, 0.08],
        skyReflectCol: [0.26, 0.06, 0.05],
        cloudCol: [0.24, 0.04, 0.04],
        fogCol: nFogCol,
        fogStart: nFogStart,
        fogEnd: nFogEnd,
        blockFlicker: blockFlicker
      };
    }

    // 0: sunrise (+X), 0.25: noon (+Y), 0.5: sunset (-X), 0.75: midnight (-Y)
    // Matches MC.Atmosphere.getCelestialState sun/moon orbit identically
    var angle = dayTime * Math.PI * 2.0;
    var sx = Math.cos(angle);
    var sy = Math.sin(angle);
    var sz = Math.cos(angle) * 0.22;
    var sLen = Math.hypot(sx, sy, sz) || 1.0;
    var sunDir = [sx / sLen, sy / sLen, sz / sLen];
    var sunElev = sunDir[1];

    var dayFactor = smoothstep(-0.18, 0.26, sunElev);
    var twilight = Math.exp(-Math.pow((sunElev - 0.01) / 0.16, 2.0));

    // Sky palette
    var dayZenith = [0.33, 0.62, 0.98];
    var dayHorizon = [0.71, 0.86, 0.99];
    var nightZenith = [0.022, 0.036, 0.095];
    var nightHorizon = [0.055, 0.082, 0.165];
    var duskZenith = [0.22, 0.25, 0.50];
    var duskHorizon = [0.96, 0.52, 0.27];

    var zenith = mix3(nightZenith, dayZenith, dayFactor);
    var horizon = mix3(nightHorizon, dayHorizon, dayFactor);
    zenith = mix3(zenith, duskZenith, twilight * 0.55);
    horizon = mix3(horizon, duskHorizon, twilight * 0.82);

    // Rain / snow overcast desaturation
    if (rain > 0) {
      var overcastZ = mix3([0.05, 0.06, 0.09], [0.38, 0.44, 0.51], dayFactor);
      var overcastH = mix3([0.07, 0.09, 0.12], [0.54, 0.59, 0.65], dayFactor);
      zenith = mix3(zenith, overcastZ, 0.76 * rain);
      horizon = mix3(horizon, overcastH, 0.76 * rain);
    }

    var groundCol = mix3([0.03, 0.04, 0.07], [0.46, 0.58, 0.70], dayFactor);
    groundCol = mix3(groundCol, [horizon[0] * 0.7, horizon[1] * 0.7, horizon[2] * 0.7], 0.4);

    // Sky light color driving terrain & entity lighting
    var skyLightCol = mix3([0.15, 0.19, 0.34], [1.0, 0.99, 0.95], dayFactor);
    skyLightCol = mix3(skyLightCol, [0.96, 0.70, 0.48], twilight * 0.58);
    if (rain > 0) {
      skyLightCol = mix3(skyLightCol, [skyLightCol[0] * 0.74, skyLightCol[1] * 0.78, skyLightCol[2] * 0.86], rain);
    }

    // Cloud color
    var cloudCol = mix3([0.13, 0.16, 0.25], [0.98, 0.99, 1.0], dayFactor);
    cloudCol = mix3(cloudCol, [1.0, 0.68, 0.46], twilight * 0.65);
    if (rain > 0) {
      cloudCol = mix3(cloudCol, mix3([0.12, 0.14, 0.18], [0.58, 0.62, 0.68], dayFactor), rain * 0.78);
    }

    // Fog color & distances (render-distance-aware so chunk horizon blends seamlessly)
    var fogCol = horizon.slice();
    var fogStart = viewDist * (rain > 0 ? 0.38 : 0.56);
    var fogEnd = viewDist * (rain > 0 ? 0.88 : 0.98);
    if (MC.VisualPolish && typeof MC.VisualPolish.computeAtmosphericFog === 'function') {
      var vpFog = MC.VisualPolish.computeAtmosphericFog({
        renderDist: renderDist,
        dimension: 'overworld',
        dayFactor: dayFactor,
        rain: rain,
        underwater: underwater,
        horizon: horizon
      });
      if (vpFog) {
        fogCol = vpFog.fogCol || fogCol;
        fogStart = vpFog.fogStart;
        fogEnd = vpFog.fogEnd;
      }
    } else if (underwater === 1) {
      fogCol = [0.06, 0.27, 0.49];
      fogStart = 1.5;
      fogEnd = 22.0;
    } else if (underwater === 2) {
      fogCol = [0.78, 0.22, 0.04];
      fogStart = 0.4;
      fogEnd = 7.5;
    }

    return {
      isNether: false,
      isEnd: false,
      sunDir: sunDir,
      dayFactor: dayFactor,
      twilight: twilight,
      rain: rain,
      underwater: underwater,
      zenith: zenith,
      horizon: horizon,
      groundCol: groundCol,
      skyLightCol: skyLightCol,
      ambientCol: [0.036, 0.040, 0.050],
      skyReflectCol: mix3(horizon, zenith, 0.35),
      cloudCol: cloudCol,
      fogCol: fogCol,
      fogStart: fogStart,
      fogEnd: fogEnd,
      blockFlicker: blockFlicker
    };
  };

  Renderer.prototype.renderBoxes = function (boxes, viewProj, lighting) {
    if (!boxes || boxes.length === 0) return;
    var gl = this.gl;
    var bp = this.boxProg;
    var u = bp.u;
    var lt = lighting || this._lastLighting;

    gl.useProgram(bp.program);
    gl.bindVertexArray(this.unitCube.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
    gl.uniform1i(u.uTexArray, 0);
    gl.uniform3fv(u.uSkyLightCol, lt.skyLightCol);
    gl.uniform3fv(u.uAmbientCol, lt.ambientCol || [0.036, 0.040, 0.050]);
    gl.uniform1f(u.uBlockFlicker, lt.blockFlicker);
    gl.uniform1f(u.uNightVision, typeof lt.nightVision === 'number' ? lt.nightVision : 0.0);
    gl.uniform1f(u.uIsCrack, 0.0);
    gl.uniform1f(u.uSharpTex, 1.0);
    gl.uniform1f(u.uApplyFog, 1.0);
    gl.uniform3fv(u.uCamPos, lt.camPos);
    gl.uniform3fv(u.uFogCol, lt.fogCol);
    gl.uniform1f(u.uFogStart, lt.fogStart);
    gl.uniform1f(u.uFogEnd, lt.fogEnd);
    gl.uniform1f(u.uTime, typeof lt.timeSec === 'number' ? lt.timeSec : 0.0);
    gl.uniform3fv(u.uDynLightPos, lt.dynLightPos || this._activeDynLightPos);
    gl.uniform3fv(u.uDynLightColor, lt.dynLightColor || this._activeDynLightColor);
    gl.uniform1f(u.uDynLightRadius, typeof lt.dynLightRadius === 'number' ? lt.dynLightRadius : this._activeDynLightRadius);

    // Split opaque vs translucent boxes so smoke/splash particles blend properly over opaque mobs
    var opaqueIdx = [];
    var transIdx = [];
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      if (!b || !b.pos || !b.size) continue;
      var a = (b.color && b.color.length > 3) ? b.color[3] : 1.0;
      if (a < 0.99) transIdx.push(i);
      else opaqueIdx.push(i);
    }

    var drawList = function (list, self) {
      for (var k = 0; k < list.length; k++) {
        var box = boxes[list[k]];
        mat4BoxModel(self._model, box.pos, box.size, box.rotX || 0, box.rotY || 0, box.rotZ || 0, box.pivot);
        mat4Multiply(self._mvp, viewProj, self._model);
        gl.uniformMatrix4fv(u.uModel, false, self._model);
        gl.uniformMatrix4fv(u.uMVP, false, self._mvp);

        if (box.faces && box.faces.length === 6) {
          gl.uniform4f(u.uFaceLayersA, box.faces[0], box.faces[1], box.faces[2], box.faces[3]);
          gl.uniform2f(u.uFaceLayersB, box.faces[4], box.faces[5]);
        } else {
          var layer = (typeof box.texLayer === 'number' && box.texLayer >= 0) ? box.texLayer : 63;
          gl.uniform4f(u.uFaceLayersA, layer, layer, layer, layer);
          gl.uniform2f(u.uFaceLayersB, layer, layer);
        }

        var c = box.color;
        if (c) {
          gl.uniform4f(u.uColor, c[0], c[1], c[2], c.length > 3 ? c[3] : 1.0);
        } else {
          gl.uniform4f(u.uColor, 1.0, 1.0, 1.0, 1.0);
        }
        gl.uniform1f(u.uLight, typeof box.light === 'number' ? box.light : 240.0);
        gl.uniform1f(u.uFlash, typeof box.flash === 'number' ? box.flash : 0.0);
        gl.drawElements(gl.TRIANGLES, self.unitCube.count, gl.UNSIGNED_SHORT, 0);
      }
    };

    if (opaqueIdx.length > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      drawList(opaqueIdx, this);
    }

    if (transIdx.length > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      drawList(transIdx, this);
      gl.depthMask(true);
    }

    gl.bindVertexArray(null);
  };

  Renderer.prototype._sampleLightPair = function (world, x, y, z, fallbackLight) {
    if (world && typeof world.getLight === 'function') {
      var packed = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return [(packed >> 4) & 15, packed & 15];
    }
    if (Array.isArray(fallbackLight) && fallbackLight.length >= 2) return fallbackLight;
    if (typeof fallbackLight === 'number') return [(fallbackLight >> 4) & 15, fallbackLight & 15];
    return [15, 0];
  };

  Renderer.prototype._findGroundY = function (world, x, y, z, maxDrop) {
    var limit = maxDrop || 5;
    if (!world || typeof world.getBlock !== 'function') {
      return { groundY: Math.floor(y), dist: Math.max(0, y - Math.floor(y)) };
    }
    var bx = Math.floor(x);
    var bz = Math.floor(z);
    var startY = Math.floor(y + 0.05);
    for (var dy = 0; dy <= limit; dy++) {
      var gy = startY - dy;
      if (gy < 0) break;
      var id = world.getBlock(bx, gy, bz);
      if (isSolidCameraBlocker(id)) {
        var meta = (typeof world.getMeta === 'function') ? world.getMeta(bx, gy, bz) : 0;
        var topY = gy + getBlockTopHeight(id, meta);
        if (topY <= y + 0.35) {
          return { groundY: topY, dist: Math.max(0, y - topY) };
        }
      }
    }
    return null;
  };

  Renderer.prototype.renderModelParts = function (parts, viewProj, lighting, applyFog, timeSec, world) {
    if (!parts || parts.length === 0) return;
    var gl = this.gl;
    var mp = this.mobProg;
    var u = mp.u;
    var lt = lighting || this._lastLighting;
    var useFog = (applyFog === undefined) ? 1.0 : (applyFog ? 1.0 : 0.0);
    var tSec = typeof timeSec === 'number' ? timeSec : 0.0;
    var hasAtlas = !!this.skinAtlas;

    var opaqueIdx = [];
    var transIdx = [];
    var itemIdx = [];
    var camX = lt.camPos ? lt.camPos[0] : 0;
    var camY = lt.camPos ? lt.camPos[1] : 0;
    var camZ = lt.camPos ? lt.camPos[2] : 0;
    var witherArmorLayer = (MC.SKINS && MC.SKINS.WITHER_ARMOR !== undefined) ? MC.SKINS.WITHER_ARMOR : 38;
    var nvVal = typeof lt.nightVision === 'number' ? lt.nightVision : 0.0;

    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p || !p.mat) continue;
      if (p.itemId && p.itemId > 0) {
        itemIdx.push(i);
        continue;
      }
      var alpha = (p.tint && p.tint.length > 3) ? p.tint[3] : 1.0;
      var isWitherArmor = (typeof p.skinLayer === 'number' && p.skinLayer === witherArmorLayer);
      if (p.translucent || isWitherArmor || alpha < 0.99) {
        var dx = p.mat[12] - camX;
        var dy = p.mat[13] - camY;
        var dz = p.mat[14] - camZ;
        transIdx.push({ idx: i, distSq: dx * dx + dy * dy + dz * dz });
      } else {
        opaqueIdx.push(i);
      }
    }

    if (opaqueIdx.length > 0 || transIdx.length > 0) {
      gl.useProgram(mp.program);
      gl.bindVertexArray(this.unitCube.vao);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, hasAtlas ? this.skinAtlas : this._fallbackSkinAtlas);
      gl.uniform1i(u.uSkinAtlas, 1);
      gl.uniform1f(u.uTime, tSec);
      gl.uniform3fv(u.uSkyLightCol, lt.skyLightCol);
      gl.uniform3fv(u.uAmbientCol, lt.ambientCol || [0.036, 0.040, 0.050]);
      gl.uniform1f(u.uBlockFlicker, lt.blockFlicker);
      gl.uniform1f(u.uNightVision, nvVal);
      gl.uniform1f(u.uApplyFog, useFog);
      gl.uniform3fv(u.uCamPos, lt.camPos);
      gl.uniform3fv(u.uFogCol, lt.fogCol);
      gl.uniform1f(u.uFogStart, lt.fogStart);
      gl.uniform1f(u.uFogEnd, lt.fogEnd);
      gl.uniform3fv(u.uDynLightPos, lt.dynLightPos || this._activeDynLightPos);
      gl.uniform3fv(u.uDynLightColor, lt.dynLightColor || this._activeDynLightColor);
      gl.uniform1f(u.uDynLightRadius, useFog > 0.5 ? (typeof lt.dynLightRadius === 'number' ? lt.dynLightRadius : this._activeDynLightRadius) : 0.0);

      var drawPart = function (part, isTranslucentPass, self) {
        var m = part.mat;
        mat4Multiply(self._mvp, viewProj, m);
        gl.uniformMatrix4fv(u.uModel, false, m);
        gl.uniformMatrix4fv(u.uMVP, false, self._mvp);

        var sl = (typeof part.skinLayer === 'number' && part.skinLayer >= 0 && hasAtlas && part.uvBox && part.uvBox.length >= 5)
          ? part.skinLayer
          : -1.0;
        gl.uniform1f(u.uSkinLayer, sl);
        if (sl >= 0) {
          var ub = part.uvBox;
          gl.uniform4f(u.uUvBoxA, ub[0], ub[1], ub[2], ub[3]);
          gl.uniform1f(u.uUvBoxD, ub[4]);
        } else {
          gl.uniform4f(u.uUvBoxA, 0, 0, 1, 1);
          gl.uniform1f(u.uUvBoxD, 1);
        }

        if (part.uvScroll && part.uvScroll.length >= 2) {
          gl.uniform2f(u.uUvScroll, part.uvScroll[0], part.uvScroll[1]);
        } else if (sl === witherArmorLayer) {
          gl.uniform2f(u.uUvScroll, tSec * 0.35, tSec * 0.22);
        } else {
          gl.uniform2f(u.uUvScroll, 0.0, 0.0);
        }

        var tn = part.tint;
        if (tn) {
          gl.uniform4f(u.uTint, tn[0], tn[1], tn[2], tn.length > 3 ? tn[3] : (sl === witherArmorLayer ? 0.62 : 1.0));
        } else if (sl === witherArmorLayer) {
          gl.uniform4f(u.uTint, 0.78, 0.90, 1.0, 0.62);
        } else {
          gl.uniform4f(u.uTint, 1.0, 1.0, 1.0, 1.0);
        }

        var fl = typeof part.flash === 'number' ? part.flash : 0.0;
        var fc = part.flashColor;
        if (fl < -0.001) {
          fl = -fl;
          fc = [1.0, 1.0, 1.0];
        }
        gl.uniform1f(u.uFlash, fl);
        if (fc && fc.length >= 3) {
          gl.uniform3f(u.uFlashColor, fc[0], fc[1], fc[2]);
        } else {
          gl.uniform3f(u.uFlashColor, 1.0, 0.20, 0.18);
        }

        var em = typeof part.emissive === 'number' ? part.emissive : (part.emissive ? 1.0 : (sl === witherArmorLayer ? 0.65 : 0.0));
        gl.uniform1f(u.uEmissive, em);
        gl.uniform1f(u.uGlint, part.glint ? 1.0 : 0.0);

        var lp;
        if (Array.isArray(part.light) && part.light.length >= 2) {
          lp = part.light;
        } else if (typeof part.light === 'number') {
          lp = [(part.light >> 4) & 15, part.light & 15];
        } else {
          lp = self._sampleLightPair(world, m[12], m[13], m[14]);
        }
        gl.uniform2f(u.uLight, lp[0], lp[1]);

        if (!isTranslucentPass) {
          // Guard against negative-scale mirrored parts flipping backface winding
          var det = m[0] * (m[5] * m[10] - m[6] * m[9])
                  - m[4] * (m[1] * m[10] - m[2] * m[9])
                  + m[8] * (m[1] * m[6]  - m[2] * m[5]);
          if (det < 0) gl.disable(gl.CULL_FACE);
          else gl.enable(gl.CULL_FACE);
        }
        gl.drawElements(gl.TRIANGLES, self.unitCube.count, gl.UNSIGNED_SHORT, 0);
      };

      if (opaqueIdx.length > 0) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.disable(gl.BLEND);
        for (var oi = 0; oi < opaqueIdx.length; oi++) {
          drawPart(parts[opaqueIdx[oi]], false, this);
        }
      }

      if (transIdx.length > 0) {
        transIdx.sort(function (a, b) { return b.distSq - a.distSq; });
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        for (var ti = 0; ti < transIdx.length; ti++) {
          drawPart(parts[transIdx[ti].idx], true, this);
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(null);
    }

    // Optional extruded 3D item parts attached to mobs / third-person player hands
    if (itemIdx.length > 0) {
      var ip = this.itemProg;
      var ui = ip.u;
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.useProgram(ip.program);
      gl.uniform3fv(ui.uSkyLightCol, lt.skyLightCol);
      gl.uniform3fv(ui.uAmbientCol, lt.ambientCol || [0.036, 0.040, 0.050]);
      gl.uniform1f(ui.uBlockFlicker, lt.blockFlicker);
      gl.uniform1f(ui.uNightVision, nvVal);
      gl.uniform1f(ui.uTime, tSec);

      for (var ii = 0; ii < itemIdx.length; ii++) {
        var ipart = parts[itemIdx[ii]];
        var iid = ipart.itemId;
        var isBlockCube = isBlockId(iid) && MC.Textures && !MC.Textures.isSpriteBlock(iid);
        if (isBlockCube) {
          var faces = MC.Textures.getBlockFaceLayers(iid);
          var bp = this.boxProg;
          var bu = bp.u;
          gl.useProgram(bp.program);
          gl.bindVertexArray(this.unitCube.vao);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
          gl.uniform1i(bu.uTexArray, 0);
          mat4Multiply(this._mvp, viewProj, ipart.mat);
          gl.uniformMatrix4fv(bu.uModel, false, ipart.mat);
          gl.uniformMatrix4fv(bu.uMVP, false, this._mvp);
          gl.uniform4f(bu.uFaceLayersA, faces[0], faces[1], faces[2], faces[3]);
          gl.uniform2f(bu.uFaceLayersB, faces[4], faces[5]);
          gl.uniform4f(bu.uColor, 1, 1, 1, 1);
          gl.uniform3fv(bu.uSkyLightCol, lt.skyLightCol);
          gl.uniform3fv(bu.uAmbientCol, lt.ambientCol || [0.036, 0.040, 0.050]);
          var bLp = Array.isArray(ipart.light) ? ((ipart.light[0] << 4) | ipart.light[1]) : (typeof ipart.light === 'number' ? ipart.light : 240);
          gl.uniform1f(bu.uLight, bLp);
          gl.uniform1f(bu.uBlockFlicker, lt.blockFlicker);
          gl.uniform1f(bu.uNightVision, nvVal);
          gl.uniform1f(bu.uFlash, 0.0);
          gl.uniform1f(bu.uIsCrack, 0.0);
          gl.uniform1f(bu.uSharpTex, 1.0);
          gl.uniform1f(bu.uApplyFog, useFog);
          gl.uniform3fv(bu.uCamPos, lt.camPos);
          gl.uniform3fv(bu.uFogCol, lt.fogCol);
          gl.uniform1f(bu.uFogStart, lt.fogStart);
          gl.uniform1f(bu.uFogEnd, lt.fogEnd);
          gl.uniform1f(bu.uTime, tSec);
          gl.uniform3fv(bu.uDynLightPos, lt.dynLightPos || this._activeDynLightPos);
          gl.uniform3fv(bu.uDynLightColor, lt.dynLightColor || this._activeDynLightColor);
          gl.uniform1f(bu.uDynLightRadius, useFog > 0.5 ? (typeof lt.dynLightRadius === 'number' ? lt.dynLightRadius : this._activeDynLightRadius) : 0.0);
          gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
          gl.useProgram(ip.program);
          continue;
        }
        var imesh = this._getItemMesh(iid);
        if (!imesh || imesh.count === 0) continue;
        mat4Multiply(this._mvp, viewProj, ipart.mat);
        gl.bindVertexArray(imesh.vao);
        gl.uniformMatrix4fv(ui.uModel, false, ipart.mat);
        gl.uniformMatrix4fv(ui.uMVP, false, this._mvp);
        var iLp = Array.isArray(ipart.light) ? ((ipart.light[0] << 4) | ipart.light[1]) : (typeof ipart.light === 'number' ? ipart.light : 240);
        gl.uniform1f(ui.uLight, iLp);
        gl.uniform1f(ui.uEmissive, (iid === 32 || iid === 46 || iid === 54 || iid === 91 || iid === 99 || iid === 206 || iid === 320 || ipart.emissive) ? 1.0 : 0.0);
        gl.uniform1f(ui.uGlint, ipart.glint ? 1.0 : 0.0);
        gl.drawElements(gl.TRIANGLES, imesh.count, gl.UNSIGNED_SHORT, 0);
      }
      gl.bindVertexArray(null);
    }
  };

  Renderer.prototype._renderGroundShadows = function (state, viewProj, camPos, remotePlayers) {
    var world = state.world || null;
    var decals = [];
    var maxDistSq = 48.0 * 48.0;

    var pushEntityShadow = function (x, y, z, baseRadius, maxDrop, self) {
      var dx = x - camPos[0];
      var dz = z - camPos[2];
      if (dx * dx + dz * dz > maxDistSq) return;
      var hit = self._findGroundY(world, x, y, z, maxDrop);
      if (!hit) return;
      var fade = clamp(1.0 - hit.dist / (maxDrop || 5.0), 0.0, 1.0);
      if (fade <= 0.04) return;
      var rad = baseRadius * (0.65 + 0.35 * fade);
      var alpha = 0.44 * fade * fade;
      decals.push({ x: x, y: hit.groundY + 0.015, z: z, r: rad, a: alpha });
    };

    var ent = state.entities || (world && world.entities) || null;
    var mobs = state.mobs || (ent && ent.mobs) || null;
    if (mobs && mobs.length > 0) {
      for (var i = 0; i < mobs.length; i++) {
        var m = mobs[i];
        if (!m || m.dead || m.removed) continue;
        if (m.type === 'squid') continue;
        var br = m.shadowRadius || (
          m.type === 'ender_dragon' ? 2.6 :
          m.type === 'wither' ? 1.4 :
          m.type === 'ghast' ? 1.9 :
          m.type === 'iron_golem' ? 0.85 :
          m.type === 'wither_skeleton' ? 0.54 :
          m.type === 'spider' || m.type === 'horse' ? 0.82 :
          m.type === 'slime' || m.type === 'magma_cube' ? (0.35 * (m.size || 2)) :
          (m.type === 'chicken' || m.type === 'rabbit' || m.type === 'baby_zombie') ? 0.34 :
          Math.max(0.38, (m.halfW || 0.36) * 1.45)
        );
        var md = (m.type === 'ender_dragon' || m.type === 'ghast' || m.type === 'wither') ? 16 : 5;
        pushEntityShadow(m.x, m.y, m.z, br, md, this);
      }
    }

    var boats = state.boats || (ent && ent.boats) || null;
    if (boats && boats.length > 0) {
      for (var bi = 0; bi < boats.length; bi++) {
        var bt = boats[bi];
        if (!bt || bt.dead || bt.removed) continue;
        pushEntityShadow(bt.x, bt.y, bt.z, 0.88, 4, this);
      }
    }

    var minecarts = state.minecarts || (ent && ent.minecarts) || (world && world.entities && world.entities.minecarts) || null;
    if (minecarts && minecarts.length > 0) {
      for (var mci = 0; mci < minecarts.length; mci++) {
        var mc = minecarts[mci];
        if (!mc || mc.dead || mc.removed) continue;
        pushEntityShadow(mc.x, mc.y, mc.z, 0.68, 4, this);
      }
    }

    var drops = state.drops || (ent && ent.drops) || null;
    if (drops && drops.length > 0) {
      for (var di = 0; di < drops.length; di++) {
        var dr = drops[di];
        if (!dr || dr.dead || dr.removed) continue;
        pushEntityShadow(dr.x, dr.y, dr.z, 0.24, 3, this);
      }
    }

    if (state.player && typeof state.player.x === 'number' && !hasPlayerEffect(state.player, 'invisibility')) {
      pushEntityShadow(state.player.x, state.player.y, state.player.z, 0.50, 5, this);
    }

    if (remotePlayers && remotePlayers.length > 0) {
      for (var rpi = 0; rpi < remotePlayers.length; rpi++) {
        var rp = remotePlayers[rpi];
        if (!rp || typeof rp.x !== 'number') continue;
        pushEntityShadow(rp.x, rp.y, rp.z, 0.50, 5, this);
      }
    }

    if (state.shadows && state.shadows.length > 0) {
      for (var si = 0; si < state.shadows.length; si++) {
        var sh = state.shadows[si];
        if (!sh) continue;
        decals.push({
          x: sh.x,
          y: sh.y + 0.015,
          z: sh.z,
          r: sh.radius || 0.5,
          a: typeof sh.alpha === 'number' ? sh.alpha : 0.42
        });
      }
    }

    if (decals.length === 0) return;

    var gl = this.gl;
    var sp = this.shadowProg;
    var su = sp.u;
    var softness = (this._graphicsConfig && typeof this._graphicsConfig.shadowSoftness === 'number')
      ? this._graphicsConfig.shadowSoftness
      : 1;
    var radScale = softness >= 2 ? 1.12 : (softness <= 0 ? 0.92 : 1.0);
    gl.useProgram(sp.program);
    gl.bindVertexArray(this.shadowQuad.vao);
    gl.uniformMatrix4fv(su.uViewProj, false, viewProj);
    gl.uniform1f(su.uShadowSoftness, softness);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-2.0, -2.0);

    for (var k = 0; k < decals.length; k++) {
      var dc = decals[k];
      gl.uniform3f(su.uCenter, dc.x, dc.y, dc.z);
      gl.uniform1f(su.uRadius, dc.r * radScale);
      gl.uniform1f(su.uAlpha, dc.a);
      gl.drawArrays(gl.TRIANGLES, 0, this.shadowQuad.count);
    }

    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  };

  Renderer.prototype._renderCrystalBeams = function (state, viewProj, timeSec) {
    var beams = [];
    var explicit = state.dragonBeams || state.crystalBeams;
    if (explicit && explicit.length > 0) {
      for (var i = 0; i < explicit.length; i++) {
        if (explicit[i] && explicit[i].from && explicit[i].to) beams.push(explicit[i]);
      }
    }

    if (beams.length === 0) {
      var mobs = state.mobs || (state.entities && state.entities.mobs) || null;
      var crystals = state.endCrystals || state.crystals || (state.entities && state.entities.endCrystals) || null;
      if (mobs && crystals && crystals.length > 0) {
        for (var mi = 0; mi < mobs.length; mi++) {
          var dr = mobs[mi];
          if (!dr || dr.dead || dr.removed || dr.type !== 'ender_dragon') continue;
          var targetCrystal = dr.healingCrystal || null;
          if (!targetCrystal || targetCrystal.dead || targetCrystal.removed) {
            var bestD2 = 38.0 * 38.0;
            targetCrystal = null;
            for (var ci = 0; ci < crystals.length; ci++) {
              var cr = crystals[ci];
              if (!cr || cr.dead || cr.removed) continue;
              var dx = cr.x - dr.x, dy = cr.y - dr.y, dz = cr.z - dr.z;
              var d2 = dx * dx + dy * dy + dz * dz;
              if (d2 < bestD2) {
                bestD2 = d2;
                targetCrystal = cr;
              }
            }
          }
          if (targetCrystal) {
            beams.push({
              from: [targetCrystal.x, targetCrystal.y + 0.85, targetCrystal.z],
              to: [dr.x, dr.y + 1.2, dr.z]
            });
          }
        }
      }
    }

    if (beams.length === 0) return;

    var gl = this.gl;
    var bp = this.beamProg;
    var bu = bp.u;
    gl.useProgram(bp.program);
    gl.bindVertexArray(this.beamRibbon.vao);
    gl.uniform1f(bu.uTime, timeSec);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);

    var bm = this._beamMat;
    for (var b = 0; b < beams.length; b++) {
      var f = beams[b].from;
      var t = beams[b].to;
      var vx = t[0] - f[0], vy = t[1] - f[1], vz = t[2] - f[2];
      var len = Math.hypot(vx, vy, vz);
      if (len < 0.05) continue;
      var ux = vx / len, uy = vy / len, uz = vz / len;
      // Pick arbitrary perpendicular axis
      var refX = Math.abs(uy) > 0.9 ? 1.0 : 0.0;
      var refY = Math.abs(uy) > 0.9 ? 0.0 : 1.0;
      var refZ = 0.0;
      // rx = cross(ref, u)
      var rx = refY * uz - refZ * uy;
      var ry = refZ * ux - refX * uz;
      var rz = refX * uy - refY * ux;
      var rLen = Math.hypot(rx, ry, rz) || 1.0;
      rx /= rLen; ry /= rLen; rz /= rLen;
      // zx = cross(u, r)
      var zx = uy * rz - uz * ry;
      var zy = uz * rx - ux * rz;
      var zz = ux * ry - uy * rx;

      bm[0] = rx;   bm[1] = ry;   bm[2] = rz;   bm[3] = 0;
      bm[4] = vx;   bm[5] = vy;   bm[6] = vz;   bm[7] = 0;
      bm[8] = zx;   bm[9] = zy;   bm[10] = zz;  bm[11] = 0;
      bm[12] = f[0]; bm[13] = f[1]; bm[14] = f[2]; bm[15] = 1;

      mat4Multiply(this._mvp, viewProj, bm);
      gl.uniformMatrix4fv(bu.uMVP, false, this._mvp);
      gl.uniform1f(bu.uLength, len);
      gl.drawArrays(gl.TRIANGLES, 0, this.beamRibbon.count);
    }

    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  };

  Renderer.prototype._buildFallbackPlayerParts = function (player, timeSec, lightPair) {
    var kin = computePlayerLimbKinematics(player, timeSec || 0);
    var px = player.x || 0;
    var py = (player.y || 0) + kin.bodyBounce;
    var pz = player.z || 0;
    var s = 0.9375;
    var u = 1.0 / 16.0;
    var crouch = kin.crouching ? 1 : 0;
    var rootDrop = crouch ? (-2.0 * u) : 0;
    var parts = [];
    var pushBox = function (jointM, cx, cy, cz, sx, sy, sz, tint) {
      var m = new Float32Array(jointM);
      if (cx || cy || cz) tpMatTr(m, cx, cy, cz);
      tpMatSc(m, sx, sy, sz);
      parts.push({ mat: m, skinLayer: -1, tint: tint, light: lightPair });
    };

    var rootM = tpMatIdent();
    tpMatTr(rootM, px, py, pz);
    tpMatRY(rootM, Math.PI - kin.bodyYaw);
    tpMatSc(rootM, s, s, s);
    if (rootDrop) tpMatTr(rootM, 0, rootDrop, 0);

    // Hip-pivoted Right (-X) & Left (+X) legs
    var rLegJ = new Float32Array(rootM);
    tpMatTr(rLegJ, -2 * u, 12 * u, crouch ? -2 * u : 0);
    tpMatRY(rLegJ, kin.rLegRy);
    tpMatRX(rLegJ, kin.rLegRx);
    pushBox(rLegJ, 0, -6 * u, 0, 4 * u, 12 * u, 4 * u, [0.22, 0.26, 0.56, 1]);

    var lLegJ = new Float32Array(rootM);
    tpMatTr(lLegJ, 2 * u, 12 * u, crouch ? -2 * u : 0);
    tpMatRY(lLegJ, kin.lLegRy);
    tpMatRX(lLegJ, kin.lLegRx);
    pushBox(lLegJ, 0, -6 * u, 0, 4 * u, 12 * u, 4 * u, [0.22, 0.26, 0.56, 1]);

    // Waist-pivoted Torso, Head & Shoulder-pivoted Arms
    var upperM = new Float32Array(rootM);
    tpMatTr(upperM, 0, 12 * u, crouch ? -1.5 * u : 0);
    tpMatRY(upperM, kin.torsoRy);
    tpMatRX(upperM, kin.torsoRx);
    pushBox(upperM, 0, 6 * u, 0, 8 * u, 12 * u, 4 * u, [0.18, 0.62, 0.72, 1]);

    var headJ = new Float32Array(upperM);
    tpMatTr(headJ, 0, 12 * u, 0);
    tpMatRY(headJ, kin.headYaw);
    tpMatRX(headJ, -kin.headPitch - kin.torsoRx * 0.65);
    pushBox(headJ, 0, 4 * u, 0, 8 * u, 8 * u, 8 * u, [0.85, 0.66, 0.52, 1]);

    var rArmJ = new Float32Array(upperM);
    tpMatTr(rArmJ, -6 * u, 10 * u, 0);
    tpMatRY(rArmJ, kin.rArmRy);
    tpMatRX(rArmJ, kin.rArmRx);
    tpMatRZ(rArmJ, kin.rArmRz);
    pushBox(rArmJ, 0, -4 * u, 0, 4 * u, 12 * u, 4 * u, [0.85, 0.66, 0.52, 1]);

    var lArmJ = new Float32Array(upperM);
    tpMatTr(lArmJ, 6 * u, 10 * u, 0);
    tpMatRY(lArmJ, kin.lArmRy);
    tpMatRX(lArmJ, kin.lArmRx);
    tpMatRZ(lArmJ, kin.lArmRz);
    pushBox(lArmJ, 0, -4 * u, 0, 4 * u, 12 * u, 4 * u, [0.85, 0.66, 0.52, 1]);

    return parts;
  };

  // =====================================================================
  // Wave 2 Particle Engine (Cherry Petals, Campfire Smoke, Rainbow Notes,
  // Ender/Portal Sparks, Firework Trails, Wither Smoke, Nether Spores)
  // =====================================================================
  var MAX_RENDERER_PARTICLES = 260;

  var FIREWORK_PALETTE = [
    [1.00, 0.25, 0.25, 0.98],
    [1.00, 0.85, 0.20, 0.98],
    [0.24, 0.95, 0.42, 0.98],
    [0.22, 0.82, 1.00, 0.98],
    [0.94, 0.34, 1.00, 0.98],
    [1.00, 0.98, 0.92, 0.98]
  ];

  Renderer.prototype.clearParticles = function () {
    this.particles.length = 0;
  };

  Renderer.prototype.spawnParticle = function (typeOrOpts, x, y, z, opts) {
    var cfg = (typeof typeOrOpts === 'object' && typeOrOpts !== null) ? typeOrOpts : (opts || {});
    var style = String((typeof typeOrOpts === 'string' ? typeOrOpts : (cfg.style || cfg.type || 'ender'))).toLowerCase();
    var px = typeof x === 'number' ? x : (cfg.x || 0);
    var py = typeof y === 'number' ? y : (cfg.y || 0);
    var pz = typeof z === 'number' ? z : (cfg.z || 0);

    var maxParticles = (this._graphicsConfig && typeof this._graphicsConfig.maxParticles === 'number' && this._graphicsConfig.maxParticles > 0)
      ? this._graphicsConfig.maxParticles
      : MAX_RENDERER_PARTICLES;
    while (this.particles.length >= maxParticles) {
      this.particles.shift();
    }

    var p = {
      style: style,
      x: px,
      y: py,
      z: pz,
      vx: typeof cfg.vx === 'number' ? cfg.vx : 0,
      vy: typeof cfg.vy === 'number' ? cfg.vy : 0,
      vz: typeof cfg.vz === 'number' ? cfg.vz : 0,
      gravity: 0,
      drag: 0.98,
      age: 0,
      maxAge: typeof cfg.maxAge === 'number' ? cfg.maxAge : 2.0,
      size: typeof cfg.size === 'number' ? cfg.size : 0.14,
      sizeYScale: 1.0,
      sizeZScale: 1.0,
      growRate: 0.0,
      rotX: Math.random() * 6.283,
      rotY: Math.random() * 6.283,
      rotZ: Math.random() * 6.283,
      spinX: 0,
      spinY: 0,
      spinZ: 0,
      swayAmp: 0,
      swayFreq: 1.8,
      phase: Math.random() * 6.283,
      color: cfg.color ? cfg.color.slice() : [1, 1, 1, 0.9],
      fullBright: !!cfg.fullBright,
      isNote: false
    };

    if (style === 'cherry_petal' || style === 'cherry_petals' || style === 'petal') {
      p.style = 'cherry_petal';
      if (cfg.color) {
        p.color = cfg.color.slice();
      } else {
        var pinkMix = Math.random();
        p.color = [
          mix(0.99, 1.00, pinkMix),
          mix(0.68, 0.84, pinkMix),
          mix(0.80, 0.92, pinkMix),
          0.95
        ];
      }
      p.size = cfg.size || (0.09 + Math.random() * 0.06);
      p.sizeYScale = 0.22;
      p.sizeZScale = 0.72;
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.35;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : -(0.38 + Math.random() * 0.32);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.35;
      p.swayAmp = 0.65 + Math.random() * 0.55;
      p.swayFreq = 1.6 + Math.random() * 1.2;
      p.spinX = (Math.random() - 0.5) * 3.8;
      p.spinY = (Math.random() - 0.5) * 4.2;
      p.spinZ = (Math.random() - 0.5) * 3.4;
      p.maxAge = cfg.maxAge || (4.2 + Math.random() * 2.4);
    } else if (style === 'sparkle') {
      p.style = 'sparkle';
      p.color = cfg.color ? cfg.color.slice() : [0.99, 0.88, 0.28, 0.96];
      p.size = cfg.size || (0.10 + Math.random() * 0.05);
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.4;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (0.35 + Math.random() * 0.35);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.4;
      p.swayAmp = 0.28;
      p.swayFreq = 3.8;
      p.spinX = 4.2;
      p.spinY = 5.4;
      p.spinZ = 3.6;
      p.fullBright = true;
      p.maxAge = cfg.maxAge || (0.75 + Math.random() * 0.45);
    } else if (style === 'ember') {
      p.style = 'ember';
      p.color = cfg.color ? cfg.color.slice() : [0.98, 0.45, 0.09, 0.98];
      p.size = cfg.size || (0.11 + Math.random() * 0.05);
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.48;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (0.75 + Math.random() * 0.65);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.48;
      p.gravity = 0.35;
      p.swayAmp = 0.32;
      p.swayFreq = 5.0;
      p.spinX = 5.5;
      p.spinY = 6.0;
      p.fullBright = true;
      p.maxAge = cfg.maxAge || (0.7 + Math.random() * 0.45);
    } else if (style === 'void_orb') {
      p.style = 'void_orb';
      p.color = cfg.color ? cfg.color.slice() : [0.75, 0.32, 0.98, 0.94];
      p.size = cfg.size || (0.12 + Math.random() * 0.06);
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.55;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (0.15 + Math.random() * 0.35);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.55;
      p.swayAmp = 0.55;
      p.swayFreq = 4.2;
      p.spinX = 3.2;
      p.spinY = 4.8;
      p.fullBright = true;
      p.maxAge = cfg.maxAge || (0.95 + Math.random() * 0.55);
    } else if (style === 'snowflake') {
      p.style = 'snowflake';
      p.color = cfg.color ? cfg.color.slice() : [0.88, 0.95, 1.0, 0.94];
      p.size = cfg.size || (0.11 + Math.random() * 0.05);
      p.sizeYScale = 0.32;
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.30;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : -(0.22 + Math.random() * 0.25);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.30;
      p.swayAmp = 0.52;
      p.swayFreq = 2.4;
      p.spinX = 1.8;
      p.spinY = 3.6;
      p.spinZ = 2.2;
      p.fullBright = true;
      p.maxAge = cfg.maxAge || (1.2 + Math.random() * 0.6);
    } else if (style === 'campfire_smoke' || style === 'smoke_campfire') {
      p.style = 'campfire_smoke';
      var gShade = 0.42 + Math.random() * 0.16;
      p.color = [gShade, gShade, gShade + 0.02, 0.62];
      p.size = cfg.size || (0.24 + Math.random() * 0.12);
      p.growRate = 0.22;
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.18;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (0.85 + Math.random() * 0.45);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.18;
      p.swayAmp = 0.24;
      p.swayFreq = 1.1;
      p.spinY = (Math.random() - 0.5) * 0.9;
      p.maxAge = cfg.maxAge || (3.2 + Math.random() * 1.6);
    } else if (style === 'note' || style === 'music_note' || style === 'rainbow_note') {
      p.style = 'music_note';
      var hue = (typeof cfg.pitch === 'number')
        ? ((cfg.pitch % 25) / 24.0) * (300.0 / 360.0)
        : Math.random();
      var rgb = cfg.color ? cfg.color : hslToRgb(hue, 0.95, 0.58);
      p.color = [rgb[0], rgb[1], rgb[2], 0.98];
      p.size = cfg.size || 0.20;
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.22;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (1.15 + Math.random() * 0.35);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.22;
      p.drag = 0.92;
      p.swayAmp = 0.18;
      p.swayFreq = 4.5;
      p.fullBright = true;
      p.isNote = true;
      p.maxAge = cfg.maxAge || 1.35;
    } else if (style === 'ender' || style === 'portal' || style === 'ender_spark' || style === 'portal_spark') {
      p.style = 'ender_spark';
      var eMix = Math.random();
      p.color = [
        mix(0.54, 0.86, eMix),
        mix(0.14, 0.32, eMix),
        mix(0.92, 1.00, eMix),
        0.92
      ];
      p.size = cfg.size || (0.08 + Math.random() * 0.06);
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.7;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (Math.random() - 0.35) * 0.65;
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.7;
      p.swayAmp = 0.35;
      p.swayFreq = 3.2;
      p.spinY = 3.0;
      p.fullBright = true;
      p.maxAge = cfg.maxAge || (1.1 + Math.random() * 0.8);
    } else if (style === 'firework' || style === 'firework_trail' || style === 'firework_spark') {
      p.style = 'firework_trail';
      var fwCol = cfg.color || FIREWORK_PALETTE[(Math.random() * FIREWORK_PALETTE.length) | 0];
      p.color = [fwCol[0], fwCol[1], fwCol[2], fwCol.length > 3 ? fwCol[3] : 0.98];
      p.size = cfg.size || (0.10 + Math.random() * 0.06);
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 2.2;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (Math.random() - 0.2) * 1.8;
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 2.2;
      p.gravity = -3.6;
      p.drag = 0.94;
      p.spinX = 4.5;
      p.spinY = 5.0;
      p.fullBright = true;
      p.maxAge = cfg.maxAge || (0.75 + Math.random() * 0.55);
    } else if (style === 'wither' || style === 'wither_smoke') {
      p.style = 'wither_smoke';
      var dk = 0.07 + Math.random() * 0.09;
      p.color = [dk, dk * 0.85, dk * 1.25, 0.84];
      p.size = cfg.size || (0.18 + Math.random() * 0.14);
      p.growRate = 0.18;
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.65;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (0.35 + Math.random() * 0.55);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.65;
      p.spinX = 1.6;
      p.spinY = 2.0;
      p.maxAge = cfg.maxAge || (1.2 + Math.random() * 0.8);
    } else if (style === 'soul_spore' || style === 'soul_ash' || style === 'soul_sand_valley') {
      p.style = 'soul_spore';
      var isCyanSpark = Math.random() < 0.22;
      p.color = isCyanSpark
        ? [0.30, 0.90, 0.98, 0.86]
        : [0.68, 0.72, 0.76, 0.62];
      p.fullBright = isCyanSpark;
      p.size = cfg.size || (isCyanSpark ? 0.09 : 0.075);
      p.sizeYScale = isCyanSpark ? 1.0 : 0.45;
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.45;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (isCyanSpark ? 0.45 : -(0.22 + Math.random() * 0.22));
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.45;
      p.swayAmp = 0.5;
      p.swayFreq = 1.3;
      p.maxAge = cfg.maxAge || (3.2 + Math.random() * 2.0);
    } else if (style === 'crimson_spore' || style === 'crimson') {
      p.style = 'crimson_spore';
      p.color = [0.92, 0.22 + Math.random() * 0.14, 0.26 + Math.random() * 0.12, 0.80];
      p.size = cfg.size || (0.065 + Math.random() * 0.045);
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.35;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (0.08 + Math.random() * 0.22);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.35;
      p.swayAmp = 0.42;
      p.swayFreq = 1.5;
      p.fullBright = true;
      p.maxAge = cfg.maxAge || (3.0 + Math.random() * 1.8);
    } else if (style === 'warped_spore' || style === 'warped') {
      p.style = 'warped_spore';
      p.color = [0.16, 0.84 + Math.random() * 0.14, 0.82 + Math.random() * 0.14, 0.84];
      p.size = cfg.size || (0.065 + Math.random() * 0.045);
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.35;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (0.14 + Math.random() * 0.24);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.35;
      p.swayAmp = 0.45;
      p.swayFreq = 1.7;
      p.fullBright = true;
      p.maxAge = cfg.maxAge || (3.0 + Math.random() * 1.8);
    } else if (style === 'sprint_dust' || style === 'step_dust') {
      p.style = 'sprint_dust';
      var shade = 0.82 + Math.random() * 0.30;
      if (cfg.color) {
        p.color = [
          clamp(cfg.color[0] * shade, 0, 1),
          clamp(cfg.color[1] * shade, 0, 1),
          clamp(cfg.color[2] * shade, 0, 1),
          cfg.color.length > 3 ? cfg.color[3] : 0.92
        ];
      } else {
        p.color = [0.56 * shade, 0.49 * shade, 0.38 * shade, 0.90];
      }
      p.size = cfg.size || (0.062 + Math.random() * 0.042);
      p.gravity = -9.6;
      p.drag = 0.93;
      p.vx = typeof cfg.vx === 'number' ? cfg.vx : (Math.random() - 0.5) * 0.9;
      p.vy = typeof cfg.vy === 'number' ? cfg.vy : (0.95 + Math.random() * 0.95);
      p.vz = typeof cfg.vz === 'number' ? cfg.vz : (Math.random() - 0.5) * 0.9;
      p.spinX = (Math.random() - 0.5) * 8.0;
      p.spinY = (Math.random() - 0.5) * 8.0;
      p.spinZ = (Math.random() - 0.5) * 6.0;
      p.fullBright = false;
      p.maxAge = cfg.maxAge || (0.30 + Math.random() * 0.22);
    }

    this.particles.push(p);
    return p;
  };

  Renderer.prototype.spawnBurst = function (type, x, y, z, count, opts) {
    var n = Math.max(1, Math.min(count || 8, 48));
    for (var i = 0; i < n; i++) {
      this.spawnParticle(type, x, y, z, opts);
    }
  };

  Renderer.prototype._updateParticles = function (dt, state, camPos, activeMobs, activeSkulls, activeEyes) {
    var settings = state.settings || {};
    if (settings.particles === false) {
      if (this.particles.length > 0) this.particles.length = 0;
      return;
    }

    var safeDt = (dt && dt > 0) ? clamp(dt, 0.001, 0.1) : 0.016;
    var world = state.world || null;

    // 1. Advance existing renderer particles
    for (var i = this.particles.length - 1; i >= 0; i--) {
      var p = this.particles[i];
      p.age += safeDt;
      if (p.age >= p.maxAge) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.gravity !== 0) p.vy += p.gravity * safeDt;
      if (p.drag < 0.999) {
        var dMul = Math.pow(p.drag, safeDt * 60.0);
        p.vx *= dMul;
        p.vz *= dMul;
      }
      var swX = p.swayAmp ? Math.sin(p.age * p.swayFreq + p.phase) * p.swayAmp : 0;
      var swZ = p.swayAmp ? Math.cos(p.age * p.swayFreq * 0.85 + p.phase) * p.swayAmp : 0;
      p.x += (p.vx + swX) * safeDt;
      p.y += p.vy * safeDt;
      p.z += (p.vz + swZ) * safeDt;
      p.rotX += p.spinX * safeDt;
      p.rotY += p.spinY * safeDt;
      p.rotZ += p.spinZ * safeDt;
    }

    // 2. Ambient biome & block probes around camera
    this._ambientEmitAcc += safeDt;
    if (this._ambientEmitAcc >= 0.09) {
      this._ambientEmitAcc = 0.0;
      var B = MC.BLOCKS || {};
      var CHERRY_LEAVES = B.CHERRY_LEAVES !== undefined ? B.CHERRY_LEAVES : 201;
      var CAMPFIRE = B.CAMPFIRE !== undefined ? B.CAMPFIRE : 92;
      var ENDER_CHEST = B.ENDER_CHEST !== undefined ? B.ENDER_CHEST : 88;
      var SOUL_FIRE = B.SOUL_FIRE !== undefined ? B.SOUL_FIRE : 99;

      var biomeId = (world && typeof world.getBiome === 'function')
        ? world.getBiome(Math.floor(camPos[0]), Math.floor(camPos[2]))
        : -1;
      var BIOMES = MC.BIOMES || {};
      var bCherry = BIOMES.CHERRY_GROVE !== undefined ? BIOMES.CHERRY_GROVE : 15;
      var bCrimson = BIOMES.CRIMSON_FOREST !== undefined ? BIOMES.CRIMSON_FOREST : 16;
      var bWarped = BIOMES.WARPED_FOREST !== undefined ? BIOMES.WARPED_FOREST : 17;
      var bSoul = BIOMES.SOUL_SAND_VALLEY !== undefined ? BIOMES.SOUL_SAND_VALLEY : 18;

      if (biomeId === bCherry && state.dimension !== 'nether' && state.dimension !== 'end') {
        this.spawnParticle('cherry_petal',
          camPos[0] + (Math.random() - 0.5) * 18.0,
          camPos[1] + 2.5 + Math.random() * 6.5,
          camPos[2] + (Math.random() - 0.5) * 18.0
        );
      } else if (biomeId === bCrimson || (state.dimension === 'nether' && biomeId === 16)) {
        this.spawnParticle('crimson_spore',
          camPos[0] + (Math.random() - 0.5) * 16.0,
          camPos[1] + (Math.random() - 0.4) * 8.0,
          camPos[2] + (Math.random() - 0.5) * 16.0
        );
      } else if (biomeId === bWarped || (state.dimension === 'nether' && biomeId === 17)) {
        this.spawnParticle('warped_spore',
          camPos[0] + (Math.random() - 0.5) * 16.0,
          camPos[1] + (Math.random() - 0.4) * 8.0,
          camPos[2] + (Math.random() - 0.5) * 16.0
        );
      } else if (biomeId === bSoul || (state.dimension === 'nether' && biomeId === 18)) {
        this.spawnParticle('soul_spore',
          camPos[0] + (Math.random() - 0.5) * 16.0,
          camPos[1] + (Math.random() - 0.3) * 8.0,
          camPos[2] + (Math.random() - 0.5) * 16.0
        );
      }

      // Lightweight stochastic neighborhood probe for Cherry Leaves, Campfires, Ender Chests, Soul Fire
      if (world && typeof world.getBlock === 'function') {
        for (var pr = 0; pr < 10; pr++) {
          var rx = Math.floor(camPos[0] + (Math.random() - 0.5) * 18.0);
          var ry = Math.floor(camPos[1] + (Math.random() - 0.45) * 12.0);
          var rz = Math.floor(camPos[2] + (Math.random() - 0.5) * 18.0);
          if (ry < 1 || ry >= 127) continue;
          var bid = world.getBlock(rx, ry, rz);
          if (bid === CHERRY_LEAVES && world.getBlock(rx, ry - 1, rz) === 0) {
            this.spawnParticle('cherry_petal', rx + Math.random(), ry - 0.08, rz + Math.random());
          } else if (bid === CAMPFIRE) {
            var cMeta = typeof world.getMeta === 'function' ? world.getMeta(rx, ry, rz) : 4;
            if (cMeta & 4) {
              this.spawnParticle('campfire_smoke', rx + 0.35 + Math.random() * 0.3, ry + 0.55, rz + 0.35 + Math.random() * 0.3);
            }
          } else if (bid === ENDER_CHEST) {
            this.spawnParticle('ender_spark', rx + 0.5 + (Math.random() - 0.5) * 0.9, ry + 0.3 + Math.random() * 0.8, rz + 0.5 + (Math.random() - 0.5) * 0.9);
          } else if (bid === SOUL_FIRE) {
            this.spawnParticle('soul_spore', rx + 0.3 + Math.random() * 0.4, ry + 0.35, rz + 0.3 + Math.random() * 0.4);
          }
        }
      }
    }

    // 3. Deterministic block-entity emitters (Campfires & playing Jukeboxes)
    this._blockEntityEmitAcc += safeDt;
    if (this._blockEntityEmitAcc >= 0.32 && world && world.blockEntities) {
      this._blockEntityEmitAcc = 0.0;
      var B2 = MC.BLOCKS || {};
      var CAMPFIRE_ID = B2.CAMPFIRE !== undefined ? B2.CAMPFIRE : 92;
      var JUKEBOX_ID = B2.JUKEBOX !== undefined ? B2.JUKEBOX : 89;
      var self = this;
      var emitFromBE = function (be, key) {
        if (!be) return;
        var parts = String(key).split(',');
        var bx = parts.length >= 3 ? parseInt(parts[0], 10) : (be.x | 0);
        var by = parts.length >= 3 ? parseInt(parts[1], 10) : (be.y | 0);
        var bz = parts.length >= 3 ? parseInt(parts[2], 10) : (be.z | 0);
        var dx = bx + 0.5 - camPos[0];
        var dy = by + 0.5 - camPos[1];
        var dz = bz + 0.5 - camPos[2];
        if (dx * dx + dy * dy + dz * dz > 24.0 * 24.0) return;
        var bid = typeof world.getBlock === 'function' ? world.getBlock(bx, by, bz) : 0;
        var bmeta = typeof world.getMeta === 'function' ? world.getMeta(bx, by, bz) : 0;
        if (bid === CAMPFIRE_ID && (bmeta & 4)) {
          self.spawnParticle('campfire_smoke', bx + 0.4 + Math.random() * 0.2, by + 0.62, bz + 0.4 + Math.random() * 0.2);
        } else if (bid === JUKEBOX_ID && ((bmeta & 1) || be.discId)) {
          if (Math.random() < 0.68) {
            self.spawnParticle('music_note', bx + 0.35 + Math.random() * 0.3, by + 1.15, bz + 0.35 + Math.random() * 0.3);
          }
        }
      };
      if (typeof world.blockEntities.forEach === 'function') {
        world.blockEntities.forEach(emitFromBE);
      } else if (typeof world.blockEntities === 'object') {
        var bKeys = Object.keys(world.blockEntities);
        for (var bk = 0; bk < bKeys.length; bk++) {
          emitFromBE(world.blockEntities[bKeys[bk]], bKeys[bk]);
        }
      }
    }

    // 4. Active Wave 2 entity trails (Wither, Wither Skulls, Thrown Eyes, Elytra Firework Boost)
    if (activeMobs && activeMobs.length > 0) {
      for (var mi = 0; mi < activeMobs.length; mi++) {
        var m = activeMobs[mi];
        if (!m || m.dead || m.removed || m.type !== 'wither') continue;
        if (Math.random() < safeDt * 18.0) {
          this.spawnParticle('wither_smoke',
            m.x + (Math.random() - 0.5) * 1.4,
            m.y + 0.6 + Math.random() * 2.2,
            m.z + (Math.random() - 0.5) * 1.4
          );
        }
      }
    }
    if (activeSkulls && activeSkulls.length > 0) {
      for (var si = 0; si < activeSkulls.length; si++) {
        var sk = activeSkulls[si];
        if (!sk || sk.dead || sk.removed || sk.alive === false) continue;
        if (Math.random() < safeDt * 24.0) {
          this.spawnParticle('wither_smoke', sk.x, sk.y, sk.z, { size: 0.14, maxAge: 0.7 });
        }
      }
    }
    if (activeEyes && activeEyes.length > 0) {
      for (var ei = 0; ei < activeEyes.length; ei++) {
        var eye = activeEyes[ei];
        if (!eye || eye.dead || eye.removed || eye.alive === false) continue;
        if (Math.random() < safeDt * 30.0) {
          this.spawnParticle('ender_spark', eye.x, eye.y, eye.z, { size: 0.10, maxAge: 0.85 });
        }
      }
    }
    if (state.player && state.player.gliding && ((state.player.fireworkBoostTimer || 0) > 0 || (state.player.boostTimer || 0) > 0)) {
      if (Math.random() < safeDt * 38.0) {
        this.spawnParticle('firework_trail', state.player.x, state.player.y + 0.6, state.player.z);
      }
    }

    // 5. Tactile ground block dust crumbs when sprinting or landing on solid blocks
    if (state.player && !state.isReplayCamera && world && typeof world.getBlock === 'function' &&
        state.player.onGround && !state.player.flying && !state.player.inWater && !state.player.inLava &&
        !state.player.dead && !hasPlayerEffect(state.player, 'invisibility')) {
      var pl = state.player;
      var belowBid = world.getBlock(Math.floor(pl.x), Math.floor(pl.y - 0.1), Math.floor(pl.z));
      var belowSolid = belowBid > 0 && (typeof world.isSolid === 'function'
        ? world.isSolid(Math.floor(pl.x), Math.floor(pl.y - 0.1), Math.floor(pl.z))
        : (belowBid !== 12 && belowBid !== 13));
      if (belowSolid) {
        var bInfo = (MC.BLOCK_DATA && MC.BLOCK_DATA[belowBid]) || null;
        var dustCol = (bInfo && Array.isArray(bInfo.mapColor))
          ? [bInfo.mapColor[0] / 255, bInfo.mapColor[1] / 255, bInfo.mapColor[2] / 255, 0.92]
          : [0.54, 0.47, 0.36, 0.90];
        var hSpd = Math.hypot(pl.vx || 0, pl.vz || 0);
        if (pl.sprinting && hSpd > 3.2) {
          this._sprintDustAcc = (this._sprintDustAcc || 0) + safeDt;
          if (this._sprintDustAcc >= 0.068) {
            this._sprintDustAcc = 0;
            var dirX = (pl.vx || 0) / hSpd;
            var dirZ = (pl.vz || 0) / hSpd;
            for (var sdi = 0; sdi < 2; sdi++) {
              this.spawnParticle('sprint_dust',
                pl.x - dirX * 0.22 + (Math.random() - 0.5) * 0.34,
                pl.y + 0.06,
                pl.z - dirZ * 0.22 + (Math.random() - 0.5) * 0.34,
                {
                  color: dustCol,
                  vx: -dirX * (0.65 + Math.random() * 0.85) + (Math.random() - 0.5) * 0.7,
                  vy: 1.05 + Math.random() * 0.85,
                  vz: -dirZ * (0.65 + Math.random() * 0.85) + (Math.random() - 0.5) * 0.7
                }
              );
            }
          }
        } else {
          this._sprintDustAcc = 0;
        }
        var curLandVel = typeof pl.landDipVel === 'number' ? pl.landDipVel : 0;
        if (curLandVel < -1.3 && (this._lastLandDipVel || 0) >= -1.3) {
          for (var ldi = 0; ldi < 4; ldi++) {
            var ang = (ldi / 4) * Math.PI * 2 + Math.random() * 0.8;
            this.spawnParticle('sprint_dust',
              pl.x + Math.cos(ang) * 0.22,
              pl.y + 0.05,
              pl.z + Math.sin(ang) * 0.22,
              {
                color: dustCol,
                vx: Math.cos(ang) * (0.85 + Math.random() * 0.65),
                vy: 0.9 + Math.random() * 0.75,
                vz: Math.sin(ang) * (0.85 + Math.random() * 0.65),
                size: 0.075 + Math.random() * 0.035
              }
            );
          }
        }
        this._lastLandDipVel = curLandVel;
      } else {
        this._sprintDustAcc = 0;
        this._lastLandDipVel = typeof pl.landDipVel === 'number' ? pl.landDipVel : 0;
      }
    } else {
      this._sprintDustAcc = 0;
      this._lastLandDipVel = (state.player && typeof state.player.landDipVel === 'number') ? state.player.landDipVel : 0;
    }
  };

  Renderer.prototype._collectParticleBoxes = function (world) {
    var out = this._particleBoxes;
    out.length = 0;
    for (var i = 0; i < this.particles.length; i++) {
      var p = this.particles[i];
      var t = clamp(p.age / p.maxAge, 0, 1);
      var life = 1.0 - t;
      var fade = Math.min(1.0, life * 2.4) * Math.min(1.0, t * 7.0 + 0.25);
      var sz = p.size * (1.0 + p.growRate * p.age) * (p.growRate > 0 ? 1.0 : (0.55 + 0.45 * life));
      var lp = p.fullBright
        ? 255
        : (world && typeof world.getLight === 'function' ? world.getLight(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)) : 240);

      out.push({
        kind: 'particle',
        pos: [p.x, p.y, p.z],
        size: [sz, sz * p.sizeYScale, sz * p.sizeZScale],
        rotX: p.rotX,
        rotY: p.rotY,
        rotZ: p.rotZ,
        color: [p.color[0], p.color[1], p.color[2], p.color[3] * fade],
        light: lp,
        flash: 0
      });

      // Add classic musical note stem + flag detail for Jukebox/Note Block particles
      if (p.isNote) {
        out.push({
          kind: 'particle',
          pos: [p.x + sz * 0.32, p.y + sz * 0.72, p.z],
          size: [sz * 0.28, sz * 1.15, sz * 0.28],
          rotX: 0,
          rotY: p.rotY,
          rotZ: 0.14,
          color: [p.color[0], p.color[1], p.color[2], p.color[3] * fade],
          light: 255,
          flash: 0
        });
      }
    }
    return out;
  };

  // Smooth 3D curved catenary fishing line from player hand / rod tip to active Fishing Bobber(s)
  Renderer.prototype._renderFishingLines = function (state, viewProj, camPos, forward, right, up, cameraMode, timeSec, bobbers) {
    if (!bobbers || bobbers.length === 0) return;
    var gl = this.gl;
    var segs = 16;
    var pts = segs + 1;
    var buf = this._lineStripData;
    var player = state.player || null;

    gl.useProgram(this.lineProg.program);
    gl.bindVertexArray(this._lineStripVAO);
    gl.uniformMatrix4fv(this.lineProg.u.uMVP, false, viewProj);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    for (var bi = 0; bi < bobbers.length; bi++) {
      var b = bobbers[bi];
      if (!b || b.dead || b.removed || b.alive === false) continue;

      var sx, sy, sz;
      var isLocal = !b.owner || (player && (b.owner === player || b === player.fishingBobber));
      if (isLocal && cameraMode === 0) {
        sx = camPos[0] + forward[0] * 0.68 + right[0] * 0.34 - up[0] * 0.24;
        sy = camPos[1] + forward[1] * 0.68 + right[1] * 0.34 - up[1] * 0.24;
        sz = camPos[2] + forward[2] * 0.68 + right[2] * 0.34 - up[2] * 0.24;
      } else {
        var owner = (b.owner && typeof b.owner.x === 'number') ? b.owner : player;
        if (!owner || typeof owner.x !== 'number') continue;
        var oYaw = owner.bodyYaw !== undefined ? owner.bodyYaw : (owner.yaw || 0);
        var oPitch = owner.pitch || 0;
        var rX = Math.cos(oYaw), rZ = Math.sin(oYaw);
        var fX = Math.sin(oYaw), fZ = -Math.cos(oYaw);
        var crouchDrop = (owner.sneaking || owner.crouching) ? 0.24 : 0.0;
        sx = owner.x + rX * 0.42 + fX * 0.68;
        sy = owner.y + 1.28 - crouchDrop + Math.sin(oPitch) * 0.35;
        sz = owner.z + rZ * 0.42 + fZ * 0.68;
      }

      var ex = b.x;
      var ey = b.y + 0.14;
      var ez = b.z;
      var dist = Math.hypot(ex - sx, ey - sy, ez - sz);
      if (dist < 0.05) continue;

      var biting = !!(b.biting || b.hooked || b.biteTimer > 0);
      var maxSag = Math.min(1.65, dist * 0.14 + 0.16) * (biting ? 0.32 : 1.0);
      var vibAmp = biting ? 0.035 : 0.0;

      for (var k = 0; k < pts; k++) {
        var t = k / segs;
        var sag = Math.sin(Math.PI * t) * maxSag;
        var vib = vibAmp ? Math.sin(timeSec * 38.0 + t * 14.0) * vibAmp * Math.sin(Math.PI * t) : 0.0;
        var off = k * 3;
        buf[off]     = sx + (ex - sx) * t + vib;
        buf[off + 1] = sy + (ey - sy) * t - sag;
        buf[off + 2] = sz + (ez - sz) * t;
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, this._lineStripVBO);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf.subarray(0, pts * 3));
      gl.uniform4f(this.lineProg.u.uColor, biting ? 0.92 : 0.12, biting ? 0.94 : 0.12, biting ? 0.98 : 0.14, 0.90);
      gl.drawArrays(gl.LINE_STRIP, 0, pts);
    }

    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  };

  // Projected 2D overlay for Remote Player Nametags, Custom Mob Nametags & In-World Oak Sign Plates
  Renderer.prototype._renderWorldOverlay2D = function (state, viewProj, camPos, forward, remotePlayers, mobsList) {
    var drawItems = [];
    var w = this.canvas.width;
    var h = this.canvas.height;
    var dpr = (this.canvas.clientWidth > 0)
      ? clamp(w / this.canvas.clientWidth, 0.5, 2.0)
      : Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);

    // 1. Remote Multiplayer Player Nametags
    if (remotePlayers && remotePlayers.length > 0) {
      var overlayNowMs = Date.now();
      for (var ri = 0; ri < remotePlayers.length; ri++) {
        var rp = remotePlayers[ri];
        if (!rp || typeof rp.x !== 'number') continue;
        var label = String(rp.name || 'Player').trim();
        if (!label) continue;
        var rdx = rp.x - camPos[0];
        var rdy = (rp.y + 2.0) - camPos[1];
        var rdz = rp.z - camPos[2];
        var rDistSq = rdx * rdx + rdy * rdy + rdz * rdz;
        if (rDistSq > 48.0 * 48.0) continue;
        var rpVisTag = (MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.getRemotePlayerVisualState === 'function')
          ? MC.MPEntitiesPvP.getRemotePlayerVisualState(rp, overlayNowMs)
          : null;
        var rPosY = rp.y + (rpVisTag ? rpVisTag.nametagYOffset : (rp.sneaking ? 1.88 : 2.18));
        var rProj = projectWorldToScreen(viewProj, rp.x, rPosY, rp.z, w, h);
        if (!rProj) continue;
        var rDist = Math.sqrt(rDistSq);
        var rAlpha = clamp((48.0 - rDist) / 12.0, 0.0, 1.0) * (rpVisTag ? rpVisTag.nametagAlpha : (rp.sneaking ? 0.65 : 1.0));
        var rSpeaking = !!(rp.speaking || rp.isSpeaking);
        if (!rSpeaking && MC.Voice && typeof MC.Voice.isPeerSpeaking === 'function') {
          var vPeerKey = rp.peerId || rp.id;
          if (vPeerKey) {
            try { rSpeaking = !!MC.Voice.isPeerSpeaking(vPeerKey); } catch (_) {}
          }
        }
        var rpTitle = '';
        if (rp.title) {
          rpTitle = String(rp.title).trim();
        } else if (rp.cosmetics && MC.Shop && typeof MC.Shop.getItem === 'function') {
          var rpHatItem = rp.cosmetics.hat ? MC.Shop.getItem(typeof rp.cosmetics.hat === 'string' ? rp.cosmetics.hat : rp.cosmetics.hat.id) : null;
          var rpCapeItem = rp.cosmetics.cape ? MC.Shop.getItem(typeof rp.cosmetics.cape === 'string' ? rp.cosmetics.cape : rp.cosmetics.cape.id) : null;
          if (rpHatItem && rpHatItem.rarity === 'legendary') rpTitle = '[' + rpHatItem.name + '] ';
          else if (rpCapeItem && rpCapeItem.rarity === 'legendary') rpTitle = '[' + rpCapeItem.name + '] ';
        }
        drawItems.push({
          kind: 'nametag',
          x: rProj.x,
          y: rProj.y,
          depth: rProj.w,
          dist: rDist,
          alpha: rAlpha,
          text: rpTitle + label,
          speaking: rSpeaking
        });
      }
    }

    // 2. Name-Tagged Mobs (mob.customName)
    if (mobsList && mobsList.length > 0) {
      for (var mi = 0; mi < mobsList.length; mi++) {
        var mob = mobsList[mi];
        if (!mob || mob.dead || mob.removed) continue;
        if (!mob.customName) continue;
        var mLabel = String(mob.customName).trim();
        if (!mLabel) continue;
        var mdx = mob.x - camPos[0];
        var mdy = (mob.y + 1.5) - camPos[1];
        var mdz = mob.z - camPos[2];
        var mDistSq = mdx * mdx + mdy * mdy + mdz * mdz;
        if (mDistSq > 28.0 * 28.0) continue;
        var mH = mob.height || mob.h || (
          mob.type === 'wither' ? 3.5 :
          mob.type === 'ender_dragon' ? 4.0 :
          mob.type === 'enderman' ? 2.9 :
          mob.type === 'iron_golem' ? 2.7 :
          mob.type === 'wither_skeleton' ? 2.4 :
          mob.type === 'pig' || mob.type === 'sheep' || mob.type === 'wolf' ? 1.15 :
          mob.type === 'chicken' || mob.type === 'rabbit' ? 0.85 : 1.9
        );
        var mProj = projectWorldToScreen(viewProj, mob.x, mob.y + mH + 0.35, mob.z, w, h);
        if (!mProj) continue;
        var mDist = Math.sqrt(mDistSq);
        drawItems.push({
          kind: 'nametag',
          x: mProj.x,
          y: mProj.y,
          depth: mProj.w,
          dist: mDist,
          alpha: clamp((28.0 - mDist) / 7.0, 0.0, 1.0),
          text: mLabel
        });
      }
    }

    // 3. Nearby In-World OAK_SIGN Text Plates (within 18 blocks and in front of camera)
    var world = state.world || null;
    if (world && world.blockEntities) {
      var B = MC.BLOCKS || {};
      var OAK_SIGN = B.OAK_SIGN !== undefined ? B.OAK_SIGN : 94;
      var inspectSign = function (be, key) {
        if (!be) return;
        if (be.type !== 'sign' && !Array.isArray(be.lines)) return;
        var lines = Array.isArray(be.lines) ? be.lines : [];
        var hasText = false;
        for (var li = 0; li < lines.length && li < 4; li++) {
          if (lines[li] && String(lines[li]).trim().length > 0) { hasText = true; break; }
        }
        if (!hasText) return;

        var parts = String(key).split(',');
        var bx = parts.length >= 3 ? parseInt(parts[0], 10) : (be.x | 0);
        var by = parts.length >= 3 ? parseInt(parts[1], 10) : (be.y | 0);
        var bz = parts.length >= 3 ? parseInt(parts[2], 10) : (be.z | 0);
        if (typeof world.getBlock === 'function' && world.getBlock(bx, by, bz) !== OAK_SIGN) return;

        var sMeta = typeof world.getMeta === 'function' ? world.getMeta(bx, by, bz) : 0;
        var wall = (sMeta & 4) !== 0;
        var facing = sMeta & 3;
        var sx = bx + 0.5;
        var sy = by + (wall ? 0.52 : 0.78);
        var sz = bz + 0.5;
        if (wall) {
          if (facing === 0) sz = bz + 0.14;
          else if (facing === 1) sz = bz + 0.86;
          else if (facing === 2) sx = bx + 0.86;
          else sx = bx + 0.14;
        }

        var dx = sx - camPos[0];
        var dy = sy - camPos[1];
        var dz = sz - camPos[2];
        var dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > 18.0 * 18.0 || dSq < 0.15) return;
        // Must be in front of camera
        if (dx * forward[0] + dy * forward[1] + dz * forward[2] <= 0.1) return;

        var sProj = projectWorldToScreen(viewProj, sx, sy, sz, w, h);
        if (!sProj) return;
        var dist = Math.sqrt(dSq);
        drawItems.push({
          kind: 'sign',
          x: sProj.x,
          y: sProj.y,
          depth: sProj.w,
          dist: dist,
          alpha: clamp((18.0 - dist) / 4.0, 0.0, 1.0),
          lines: lines.slice(0, 4)
        });
      };

      if (typeof world.blockEntities.forEach === 'function') {
        world.blockEntities.forEach(inspectSign);
      } else if (typeof world.blockEntities === 'object') {
        var keys = Object.keys(world.blockEntities);
        for (var ki = 0; ki < keys.length; ki++) {
          inspectSign(world.blockEntities[keys[ki]], keys[ki]);
        }
      }
    }

    var showFireOverlay = !!(MC.Fire && typeof MC.Fire.renderPlayerFireOverlay === 'function' &&
      state.player && !state.player.dead &&
      Math.max(state.player.fireTicks || 0, state.player.burnTimer || 0) > 0 &&
      !state.isReplayCamera);

    if (drawItems.length === 0 && !showFireOverlay) {
      if (this._overlayHadContent && this._overlayCtx && this._overlayCanvas) {
        this._overlayCtx.clearRect(0, 0, this._overlayCanvas.width, this._overlayCanvas.height);
        this._overlayHadContent = false;
      }
      return;
    }

    var ctx = this._ensureOverlayCanvas();
    if (!ctx || !this._overlayCanvas) return;
    if (this._overlayCanvas.width !== w || this._overlayCanvas.height !== h) {
      this._overlayCanvas.width = w;
      this._overlayCanvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);
    this._overlayHadContent = true;

    // Sort back-to-front so closer plates draw cleanly over farther ones
    drawItems.sort(function (a, b) { return b.depth - a.depth; });

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (var i = 0; i < drawItems.length; i++) {
      var it = drawItems[i];
      if (it.alpha <= 0.02) continue;

      if (it.kind === 'nametag') {
        var fontPx = Math.round(clamp(15.0 * (8.5 / Math.max(4.5, it.dist)), 11.0, 18.0) * dpr);
        ctx.font = 'bold ' + fontPx + 'px "Courier New", monospace';
        var displayText = it.speaking ? (it.text + ' [MIC]') : it.text;
        var tw = ctx.measureText(displayText).width;
        var dotR = it.speaking ? Math.max(3, Math.round(fontPx * 0.24)) : 0;
        var dotSpace = it.speaking ? (dotR * 2 + Math.round(6 * dpr)) : 0;
        var padX = Math.round(7 * dpr);
        var padY = Math.round(3.5 * dpr);
        var boxW = tw + dotSpace + padX * 2;
        var boxH = fontPx + padY * 2;
        var boxLeft = Math.round(it.x - boxW * 0.5);
        var boxTop = Math.round(it.y - boxH * 0.5);

        ctx.save();
        ctx.globalAlpha = it.alpha;
        ctx.fillStyle = it.speaking ? 'rgba(6, 36, 18, 0.68)' : 'rgba(0, 0, 0, 0.44)';
        ctx.fillRect(boxLeft, boxTop, Math.round(boxW), Math.round(boxH));
        if (it.speaking) {
          ctx.strokeStyle = 'rgba(74, 222, 128, 0.92)';
          ctx.lineWidth = Math.max(1.2, 1.5 * dpr);
          ctx.strokeRect(boxLeft, boxTop, Math.round(boxW), Math.round(boxH));
          var dotX = boxLeft + padX + dotR;
          var dotY = it.y;
          ctx.beginPath();
          ctx.arc(dotX, dotY, dotR + 1.5 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(74, 222, 128, 0.35)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
          ctx.fillStyle = '#4ade80';
          ctx.fill();
        }
        var textCenterX = it.x + dotSpace * 0.5;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillText(displayText, textCenterX + dpr, it.y + dpr);
        ctx.fillStyle = it.speaking ? '#bbf7d0' : '#ffffff';
        ctx.fillText(displayText, textCenterX, it.y);
        ctx.restore();
      } else if (it.kind === 'sign') {
        var sScale = clamp(7.5 / Math.max(1.8, it.dist), 0.48, 1.32);
        var sFontPx = Math.max(9, Math.round(13.0 * sScale * dpr));
        ctx.font = 'bold ' + sFontPx + 'px "Courier New", monospace';
        var lineH = Math.round(sFontPx * 1.24);
        var maxTW = Math.round(64 * sScale * dpr);
        var cleanLines = [];
        for (var sl = 0; sl < it.lines.length; sl++) {
          var txt = String(it.lines[sl] || '').slice(0, 20);
          cleanLines.push(txt);
          var lw = ctx.measureText(txt).width;
          if (lw > maxTW) maxTW = lw;
        }
        var sPadX = Math.round(10 * sScale * dpr);
        var sPadY = Math.round(6 * sScale * dpr);
        var plateW = Math.round(maxTW + sPadX * 2);
        var plateH = Math.round(lineH * 4 + sPadY * 2);
        var left = Math.round(it.x - plateW * 0.5);
        var top = Math.round(it.y - plateH * 0.5);

        ctx.save();
        ctx.globalAlpha = it.alpha;
        ctx.fillStyle = 'rgba(176, 141, 88, 0.90)';
        ctx.fillRect(left, top, plateW, plateH);
        ctx.strokeStyle = 'rgba(72, 48, 22, 0.94)';
        ctx.lineWidth = Math.max(1.5, 2.0 * sScale * dpr);
        ctx.strokeRect(left, top, plateW, plateH);
        ctx.fillStyle = '#1d130a';
        for (var dl = 0; dl < cleanLines.length; dl++) {
          if (!cleanLines[dl]) continue;
          ctx.fillText(cleanLines[dl], it.x, top + sPadY + lineH * (dl + 0.5));
        }
        ctx.restore();
      }
    }

    // 4. Java 1.9+ Crosshair Attack Cooldown Indicator
    if (MC.CombatPolish && typeof MC.CombatPolish.renderCrosshairIndicator === 'function' && state.player && state.player.combatPolish && !state.isReplayCamera) {
      var cpState = typeof state.player.combatPolish.getCrosshairState === 'function'
        ? state.player.combatPolish.getCrosshairState()
        : null;
      if (cpState && cpState.show) {
        MC.CombatPolish.renderCrosshairIndicator(ctx, w * 0.5, h * 0.5, cpState, dpr);
      }
    }

    // 5. First-person burning flame overlay
    if (showFireOverlay) {
      MC.Fire.renderPlayerFireOverlay(ctx, w, h, state.player, state.timeSec || 0);
    }
  };

  function classifyFirstPersonItem(id) {
    if (!id || id <= 0) return 'empty';
    var I = MC.ITEMS || {};
    var B = MC.BLOCKS || {};
    var shieldId = I.SHIELD !== undefined ? I.SHIELD : 187;
    var bowId = I.BOW !== undefined ? I.BOW : 136;
    if (id === shieldId) return 'shield';
    if (id === bowId) return 'bow';
    if (id === (B.TORCH || 32) || id === (B.REDSTONE_TORCH || 67)) return 'torch';
    if (id === (I.FISHING_ROD || 327)) return 'tool';
    if (id === (I.GOLD_SWORD || 182) || (id >= 110 && id <= 125) || (id >= 183 && id <= 186)) return 'tool';
    var info = (MC.ITEM_DATA && MC.ITEM_DATA[id]) || (MC.BLOCK_DATA && MC.BLOCK_DATA[id]) || null;
    var tt = info && (info.toolType || info.tool);
    if (tt === 'sword' || tt === 'pickaxe' || tt === 'axe' || tt === 'shovel' || tt === 'hoe' || tt === 'fishing_rod') {
      return 'tool';
    }
    if (isBlockId(id) && !(MC.Textures && typeof MC.Textures.isSpriteBlock === 'function' && MC.Textures.isSpriteBlock(id))) {
      return 'block';
    }
    return 'item';
  }

  // Computes Java-Edition-authentic 1st-person transform (pos, size, rotX, rotY, rotZ, pivot)
  // Camera space: +X right, +Y up, -Z forward.
  // Diagonal tool sprites have handle at (-0.34, -0.34, 0) and tip/blade at (+0.34, +0.34, 0),
  // with axe/hoe cutting blades on the (-X, +Y) side of the shaft diagonal.
  function computeFirstPersonItemTransform(id, opts) {
    opts = opts || {};
    var kind = classifyFirstPersonItem(id);
    var side = opts.side === -1 ? -1 : 1; // +1 right hand, -1 left/offhand
    var swing = clamp(opts.swing || 0, 0, 1);
    var swingSin = Math.sin(swing * Math.PI);
    var swingSqrt = Math.sin(Math.sqrt(swing) * Math.PI);
    var bobX = opts.bobX || 0;
    var bobY = opts.bobY || 0;
    var equipDrop = opts.equipDrop || 0;
    var bowPull = clamp(opts.bowPull || 0, 0, 1);
    var timeSec = opts.timeSec || 0;
    var isEating = !!opts.isEating;
    var blkMix = clamp(opts.blkMix || 0, 0, 1);

    if (kind === 'shield') {
      var shPos = [
        side * mix(0.56, 0.22, blkMix) + bobX * 0.04 - side * swingSqrt * 0.12,
        mix(-0.50, -0.22, blkMix) - equipDrop + bobY * 0.04,
        mix(-0.96, -0.74, blkMix) - swingSin * 0.08
      ];
      return {
        kind: 'shield',
        pos: shPos,
        size: [0.44, 0.80, 0.06],
        rotX: mix(0.06, -0.05, blkMix) - swingSqrt * 0.28,
        rotY: side * mix(-0.48, -0.16, blkMix),
        rotZ: side * mix(0.05, 0.18, blkMix),
        pivot: null
      };
    }

    if (kind === 'block') {
      var isSlab = (MC.Registry && typeof MC.Registry.isSlab === 'function')
        ? MC.Registry.isSlab(id)
        : (id === 50 || id === 51);
      return {
        kind: 'block',
        isSlab: isSlab,
        pos: [
          side * (0.48 - swingSqrt * 0.26) + bobX * 0.08,
          (isSlab ? -0.40 : -0.33) - equipDrop + bobY * 0.08 + swingSin * 0.14 - swingSqrt * 0.10,
          -0.96 - swingSin * 0.24
        ],
        size: [0.40, isSlab ? 0.20 : 0.40, 0.40],
        rotX: 0.18 - swingSqrt * 0.90,
        rotY: side * (-0.78 + swingSin * 0.62),
        rotZ: side * (0.08 - swingSqrt * 0.24),
        pivot: null
      };
    }

    if (kind === 'tool') {
      // Grip at bottom wooden handle (-0.34, -0.34) in lower-right foreground so the forearm & fist
      // visibly clasp the handle; Rz(+1.05) stands the 45-deg diagonal upright & leans forward,
      // Ry(-1.36) aligns -X -> -Z forward so blades point forward & up and chop down from the grip!
      var scale = 0.68;
      var piv = [-0.34 * scale, -0.34 * scale, 0];
      var gripX = side * (0.48 - swingSqrt * 0.16) + bobX * 0.06;
      var gripY = -0.35 - equipDrop + bobY * 0.06 + swingSin * 0.08 - swingSqrt * 0.06;
      var gripZ = -0.80 - swingSin * 0.16;
      return {
        kind: 'tool',
        pos: [gripX - piv[0], gripY - piv[1], gripZ],
        size: [scale, scale, scale],
        rotX: -0.10 - swingSqrt * 0.22,
        rotY: side > 0 ? (-1.36 + swingSin * 0.28) : (1.36 - swingSin * 0.28),
        rotZ: side > 0 ? (1.05 + swingSqrt * 1.15) : (1.05 - swingSqrt * 0.85),
        pivot: piv
      };
    }

    if (kind === 'bow') {
      // Bow sprite has wooden arc on -X and string on +X; Ry(-1.38) aims -X straight forward (-Z)
      var bowShake = (bowPull > 0.8) ? Math.sin(timeSec * 48.0) * 0.0045 * bowPull : 0.0;
      return {
        kind: 'bow',
        pos: [
          side * mix(0.50, 0.26, bowPull) + bobX * 0.05 + bowShake,
          mix(-0.36, -0.14, bowPull) - equipDrop + bobY * 0.05,
          mix(-0.88, -0.70, bowPull)
        ],
        size: [0.64 + bowPull * 0.08, 0.64, 0.64],
        rotX: -0.06 - bowPull * 0.08,
        rotY: side * mix(-1.32, -1.48, bowPull),
        rotZ: side * mix(0.06, 0.02, bowPull),
        pivot: null
      };
    }

    if (kind === 'torch') {
      var tScale = 0.56;
      var tPiv = [0, -0.36 * tScale, 0];
      var tGripX = side * (0.48 - swingSqrt * 0.18) + bobX * 0.06;
      var tGripY = -0.35 - equipDrop + bobY * 0.06 + swingSin * 0.10;
      var tGripZ = -0.82 - swingSin * 0.18;
      return {
        kind: 'torch',
        pos: [tGripX - tPiv[0], tGripY - tPiv[1], tGripZ],
        size: [tScale, tScale, tScale],
        rotX: -0.14 - swingSqrt * 0.72,
        rotY: side * (-0.42 + swingSin * 0.25),
        rotZ: side * (0.10 - swingSqrt * 0.18),
        pivot: tPiv
      };
    }

    // Food / generic flat item
    var eatX = 0, eatY = 0, eatZ = 0, eatRotX = 0, eatRotY = 0;
    if (isEating) {
      var crunch = Math.sin(timeSec * 26.0);
      eatX = -side * 0.32 + crunch * 0.025;
      eatY = 0.20 + Math.abs(crunch) * 0.065;
      eatZ = 0.24;
      eatRotX = 0.35 + crunch * 0.14;
      eatRotY = side * 0.65;
    }
    return {
      kind: 'item',
      pos: [
        side * (0.48 - swingSqrt * 0.22) + bobX * 0.06 + eatX,
        -0.35 - equipDrop + bobY * 0.06 + swingSin * 0.12 - swingSqrt * 0.10 + eatY,
        -0.86 - swingSin * 0.20 + eatZ
      ],
      size: [0.54, 0.54, 0.54],
      rotX: -0.12 - swingSqrt * 0.85 + eatRotX,
      rotY: side * (-0.52 + swingSin * 0.35) + eatRotY,
      rotZ: side * (0.06 - swingSqrt * 0.22),
      pivot: null
    };
  }

  function transformPointByMat4(m, x, y, z) {
    return [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14]
    ];
  }

  // Build an orthonormal right-handed arm model matrix whose fist (local y = -(0.5 - gripFrac))
  // sits directly on handPos and whose sleeve end (local y = +0.5) extends toward shoulderPos.
  function buildFirstPersonArmMatrix(handPos, shoulderPos, side, isSlim, gripFrac, rollRad) {
    var armL = 0.74;
    var armW = isSlim ? 0.165 : 0.22;
    var armD = 0.21;
    var gf = typeof gripFrac === 'number' ? gripFrac : 0.11;
    var roll = typeof rollRad === 'number' ? rollRad : (side * 0.24);

    var dx = shoulderPos[0] - handPos[0];
    var dy = shoulderPos[1] - handPos[1];
    var dz = shoulderPos[2] - handPos[2];
    var dLen = Math.hypot(dx, dy, dz) || 1.0;
    var uy0 = dx / dLen, uy1 = dy / dLen, uy2 = dz / dLen;

    // ux = normalize(cross(uy, [0, 1, 0])) = normalize([-uy2, 0, uy0])
    var uxLen = Math.hypot(uy2, uy0);
    var ux0, ux1, ux2;
    if (uxLen > 1e-4) {
      ux0 = -uy2 / uxLen; ux1 = 0; ux2 = uy0 / uxLen;
    } else {
      ux0 = 1; ux1 = 0; ux2 = 0;
    }
    // uz = cross(ux, uy) -> always points generally +Y (upward), det([ux, uy, uz]) === +1
    var uz0 = ux1 * uy2 - ux2 * uy1;
    var uz1 = ux2 * uy0 - ux0 * uy2;
    var uz2 = ux0 * uy1 - ux1 * uy0;

    var cr = Math.cos(roll), sr = Math.sin(roll);
    var rx0 = ux0 * cr + uz0 * sr;
    var rx1 = ux1 * cr + uz1 * sr;
    var rx2 = ux2 * cr + uz2 * sr;
    var rz0 = -ux0 * sr + uz0 * cr;
    var rz1 = -ux1 * sr + uz1 * cr;
    var rz2 = -ux2 * sr + uz2 * cr;

    var off = armL * (0.5 - gf);
    var cx = handPos[0] + uy0 * off;
    var cy = handPos[1] + uy1 * off;
    var cz = handPos[2] + uy2 * off;

    var mat = new Float32Array([
      rx0 * armW, rx1 * armW, rx2 * armW, 0,
      uy0 * armL, uy1 * armL, uy2 * armL, 0,
      rz0 * armD, rz1 * armD, rz2 * armD, 0,
      cx, cy, cz, 1
    ]);

    return {
      mat: mat,
      handPos: [handPos[0], handPos[1], handPos[2]],
      shoulderPos: [shoulderPos[0], shoulderPos[1], shoulderPos[2]],
      gripFrac: gf,
      armW: armW,
      armL: armL,
      armD: armD
    };
  }

  // Computes the 1st-person skinned forearm+fist transform anchored directly to a held item's grip.
  function computeFirstPersonArmTransform(id, opts) {
    opts = opts || {};
    var side = opts.side === -1 ? -1 : 1;
    var xform = opts.xform || computeFirstPersonItemTransform(id, opts);
    var kind = xform.kind;
    var swing = clamp(opts.swing || 0, 0, 1);
    var swingSin = Math.sin(swing * Math.PI);
    var swingSqrt = Math.sin(Math.sqrt(swing) * Math.PI);
    var bobX = opts.bobX || 0;
    var bobY = opts.bobY || 0;
    var equipDrop = opts.equipDrop || 0;
    var bowPull = clamp(opts.bowPull || 0, 0, 1);
    var blkMix = clamp(opts.blkMix || 0, 0, 1);
    var timeSec = opts.timeSec || 0;
    var isEating = !!opts.isEating;
    var isSlim = !!opts.isSlim;

    var itemMat = opts.itemMat;
    if (!itemMat) {
      itemMat = new Float32Array(16);
      mat4BoxModel(itemMat, xform.pos, xform.size, xform.rotX, xform.rotY, xform.rotZ, xform.pivot);
    }

    var gripLocal, shoulderPos, gripFrac, rollRad;
    if (kind === 'tool') {
      gripLocal = [-0.325, -0.325, 0];
      shoulderPos = [
        side * (0.94 - swingSqrt * 0.08) + bobX * 0.04,
        -0.70 - equipDrop * 0.6 + bobY * 0.04 - swingSqrt * 0.06,
        -0.32 - swingSin * 0.08
      ];
      gripFrac = 0.095;
      rollRad = side * 0.26;
    } else if (kind === 'block') {
      gripLocal = [side * 0.36, -0.38, 0.16];
      shoulderPos = [
        side * (0.94 - swingSqrt * 0.10) + bobX * 0.04,
        -0.74 - equipDrop * 0.6 + bobY * 0.04 - swingSqrt * 0.08,
        -0.36 - swingSin * 0.10
      ];
      gripFrac = 0.10;
      rollRad = side * 0.20;
    } else if (kind === 'shield') {
      gripLocal = [0, -0.08, 1.48];
      shoulderPos = [
        side * mix(0.94, 0.72, blkMix) + bobX * 0.03 - side * swingSqrt * 0.05,
        mix(-0.76, -0.58, blkMix) - equipDrop * 0.6 + bobY * 0.03,
        mix(-0.34, -0.30, blkMix) - swingSin * 0.04
      ];
      gripFrac = 0.11;
      rollRad = side * 0.22;
    } else if (kind === 'bow') {
      gripLocal = [-0.28, -0.04, 0];
      shoulderPos = [
        side * mix(0.94, 0.72, bowPull) + bobX * 0.03,
        mix(-0.72, -0.56, bowPull) - equipDrop * 0.6 + bobY * 0.03,
        -0.34
      ];
      gripFrac = 0.10;
      rollRad = side * 0.24;
    } else if (kind === 'torch') {
      gripLocal = [0, -0.26, 0];
      shoulderPos = [
        side * (0.94 - swingSqrt * 0.08) + bobX * 0.04,
        -0.72 - equipDrop * 0.6 + bobY * 0.04 - swingSqrt * 0.06,
        -0.34 - swingSin * 0.08
      ];
      gripFrac = 0.11;
      rollRad = side * 0.22;
    } else {
      var eatX = 0, eatY = 0, eatZ = 0;
      if (isEating) {
        var crunch = Math.sin(timeSec * 26.0);
        eatX = -side * 0.32 + crunch * 0.025;
        eatY = 0.20 + Math.abs(crunch) * 0.065;
        eatZ = 0.24;
      }
      gripLocal = [0, -0.22, 0.06];
      shoulderPos = [
        side * (0.94 - swingSqrt * 0.10) + bobX * 0.04 + eatX * 0.35,
        -0.72 - equipDrop * 0.6 + bobY * 0.04 - swingSqrt * 0.06 + eatY * 0.35,
        -0.34 - swingSin * 0.08 + eatZ * 0.25
      ];
      gripFrac = 0.10;
      rollRad = side * 0.22;
    }

    var handPos = transformPointByMat4(itemMat, gripLocal[0], gripLocal[1], gripLocal[2]);
    var arm = buildFirstPersonArmMatrix(handPos, shoulderPos, side, isSlim, gripFrac, rollRad);
    arm.kind = kind;
    arm.side = side;
    arm.isSlim = isSlim;
    arm.gripLocal = gripLocal;
    return arm;
  }

  function resolvePlayerChestplateSleeve(player) {
    var armor = player && player.inventory ? player.inventory.armor : (player && player.armor);
    if (!armor) return null;
    var chest = Array.isArray(armor) ? armor[1] : (armor.chestplate || armor.chest || armor[1]);
    if (!chest) return null;
    var cid = typeof chest === 'object' ? chest.id : chest;
    var S = MC.SKINS || {};
    var I = MC.ITEMS || {};
    var skinLayer = -1;
    if (typeof cid === 'string') {
      var s = cid.toLowerCase();
      if (s.indexOf('diamond') >= 0) skinLayer = S.ARMOR_DIAMOND !== undefined ? S.ARMOR_DIAMOND : 6;
      else if (s.indexOf('iron') >= 0) skinLayer = S.ARMOR_IRON !== undefined ? S.ARMOR_IRON : 5;
      else if (s.indexOf('leather') >= 0) skinLayer = S.ARMOR_LEATHER !== undefined ? S.ARMOR_LEATHER : 4;
    } else if (cid === (I.DIAMOND_CHESTPLATE || 151)) {
      skinLayer = S.ARMOR_DIAMOND !== undefined ? S.ARMOR_DIAMOND : 6;
    } else if (cid === (I.IRON_CHESTPLATE || 147)) {
      skinLayer = S.ARMOR_IRON !== undefined ? S.ARMOR_IRON : 5;
    } else if (cid === (I.LEATHER_CHESTPLATE || 143)) {
      skinLayer = S.ARMOR_LEATHER !== undefined ? S.ARMOR_LEATHER : 4;
    }
    if (skinLayer < 0) return null;
    var glint = !!(chest && typeof chest === 'object' && (chest.glint || chest.enchanted || (chest.enchants && Object.keys(chest.enchants).length > 0)));
    return { skinLayer: skinLayer, glint: glint };
  }

  Renderer.classifyFirstPersonItem = classifyFirstPersonItem;
  Renderer.computeFirstPersonItemTransform = computeFirstPersonItemTransform;
  Renderer.computeFirstPersonArmTransform = computeFirstPersonArmTransform;

  Renderer.prototype._resolveFirstPersonArmInfo = function (player, skinName) {
    var activeArmModel = (player && player.armModel) ||
      (MC.SkinStudio && typeof MC.SkinStudio.getArmModel === 'function' ? MC.SkinStudio.getArmModel() : 'classic');
    var rawSkin = skinName || (player && (player.skinName || player.skin)) || 'steve';
    var isSlim = activeArmModel === 'slim' || String(rawSkin).toLowerCase() === 'alex';
    var skKey = String(rawSkin).toUpperCase();
    var skinIdx = this._hasCustomPlayerSkin
      ? this._customPlayerSkinLayer
      : ((MC.SKINS && MC.SKINS[skKey] !== undefined) ? MC.SKINS[skKey] : ((MC.SKINS && MC.SKINS.STEVE !== undefined) ? MC.SKINS.STEVE : 0));
    return { isSlim: isSlim, skinIdx: skinIdx };
  };

  Renderer.prototype._renderFirstPersonArm = function (armTransform, side, light, atmo, timeSec, player, skinName) {
    if (!armTransform || !armTransform.mat) return;
    var gl = this.gl;
    var nvVal = this._nightVision || 0.0;
    var isInvisible = hasPlayerEffect(player, 'invisibility');
    var armInfo = this._resolveFirstPersonArmInfo(player, skinName);
    var chestArmor = resolvePlayerChestplateSleeve(player);
    var lp = [(light >> 4) & 15, light & 15];
    var uvBox = side < 0 ? [32, 48, 4, 12, 4] : [40, 16, 4, 12, 4];

    if (this.skinAtlas && MC.SKINS) {
      var armParts = [];
      if (!isInvisible) {
        armParts.push({
          mat: new Float32Array(armTransform.mat),
          skinLayer: armInfo.skinIdx,
          uvBox: uvBox,
          tint: [1, 1, 1, 1],
          light: lp
        });
        if (this._hasCustomPlayerSkin) {
          this._remapPlayerSkinParts(armParts, this._customPlayerSkinLayer);
          this._appendSkinOverlayParts(armParts, this._customPlayerSkinPixels, this._customPlayerSkinLayer);
        }
      }
      if (chestArmor) {
        var armorMat = new Float32Array(armTransform.mat);
        armorMat[0] *= 1.12; armorMat[1] *= 1.12; armorMat[2] *= 1.12;
        armorMat[4] *= 1.04; armorMat[5] *= 1.04; armorMat[6] *= 1.04;
        armorMat[8] *= 1.12; armorMat[9] *= 1.12; armorMat[10] *= 1.12;
        armParts.push({
          mat: armorMat,
          skinLayer: chestArmor.skinLayer,
          uvBox: uvBox,
          tint: [1, 1, 1, 1],
          glint: chestArmor.glint,
          light: lp
        });
      }
      if (armParts.length > 0) {
        this.renderModelParts(armParts, this._handProj, {
          skyLightCol: atmo.skyLightCol,
          ambientCol: atmo.ambientCol,
          blockFlicker: atmo.blockFlicker,
          nightVision: nvVal,
          camPos: [0, 0, 0],
          fogCol: atmo.fogCol,
          fogStart: 1000,
          fogEnd: 2000
        }, false, timeSec || 0, null);
      }
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      return;
    }

    if (isInvisible) return;
    mat4Multiply(this._mvp, this._handProj, armTransform.mat);
    var bp = this.boxProg;
    var u = bp.u;
    gl.useProgram(bp.program);
    gl.bindVertexArray(this.unitCube.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
    gl.uniform1i(u.uTexArray, 0);
    gl.uniformMatrix4fv(u.uModel, false, armTransform.mat);
    gl.uniformMatrix4fv(u.uMVP, false, this._mvp);
    gl.uniform4f(u.uFaceLayersA, 63, 63, 63, 63);
    gl.uniform2f(u.uFaceLayersB, 63, 63);
    gl.uniform4f(u.uColor, 0.84, 0.65, 0.50, 1.0);
    gl.uniform3fv(u.uSkyLightCol, atmo.skyLightCol);
    gl.uniform3fv(u.uAmbientCol, atmo.ambientCol);
    gl.uniform1f(u.uLight, light);
    gl.uniform1f(u.uBlockFlicker, atmo.blockFlicker);
    gl.uniform1f(u.uNightVision, nvVal);
    gl.uniform1f(u.uFlash, 0.0);
    gl.uniform1f(u.uIsCrack, 0.0);
    gl.uniform1f(u.uSharpTex, 1.0);
    gl.uniform1f(u.uApplyFog, 0.0);
    gl.uniform1f(u.uTime, timeSec || 0.0);
    gl.uniform3fv(u.uDynLightPos, this._activeDynLightPos);
    gl.uniform3fv(u.uDynLightColor, this._activeDynLightColor);
    gl.uniform1f(u.uDynLightRadius, 0.0);
    gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  };

  Renderer.prototype._renderFirstPersonShield = function (side, blkMix, swing, bobX, bobY, equipDrop, light, hasGlint, atmo, timeSec, player, skinName) {
    var gl = this.gl;
    var nvVal = this._nightVision || 0.0;
    var shieldId = (MC.ITEMS && MC.ITEMS.SHIELD !== undefined) ? MC.ITEMS.SHIELD : 187;
    var armInfo = this._resolveFirstPersonArmInfo(player, skinName);
    var opts = {
      side: side,
      blkMix: blkMix,
      swing: swing,
      bobX: bobX,
      bobY: bobY,
      equipDrop: equipDrop,
      timeSec: timeSec,
      isSlim: armInfo.isSlim
    };
    var xform = computeFirstPersonItemTransform(shieldId, opts);
    mat4BoxModel(this._model, xform.pos, xform.size, xform.rotX, xform.rotY, xform.rotZ, xform.pivot);
    var plateMat = new Float32Array(this._model);

    opts.xform = xform;
    opts.itemMat = plateMat;
    var armTransform = computeFirstPersonArmTransform(shieldId, opts);
    this._renderFirstPersonArm(armTransform, side, light, atmo, timeSec, player, skinName);

    // Inner wooden grip handle mounted on the player-facing (+Z) side of the shield plate
    var handleMat = new Float32Array(plateMat);
    var hx = 0, hy = -0.06, hz = 0.92;
    handleMat[12] += handleMat[0] * hx + handleMat[4] * hy + handleMat[8] * hz;
    handleMat[13] += handleMat[1] * hx + handleMat[5] * hy + handleMat[9] * hz;
    handleMat[14] += handleMat[2] * hx + handleMat[6] * hy + handleMat[10] * hz;
    handleMat[0] *= 0.18; handleMat[1] *= 0.18; handleMat[2] *= 0.18;
    handleMat[4] *= 0.28; handleMat[5] *= 0.28; handleMat[6] *= 0.28;
    handleMat[8] *= 1.50; handleMat[9] *= 1.50; handleMat[10] *= 1.50;

    if (this.skinAtlas && MC.SKINS && MC.SKINS.SHIELD !== undefined) {
      var lp = [(light >> 4) & 15, light & 15];
      this.renderModelParts([{
        mat: plateMat,
        skinLayer: MC.SKINS.SHIELD,
        uvBox: [0, 0, 12, 22, 1],
        tint: [1, 1, 1, 1],
        glint: hasGlint,
        light: lp
      }, {
        mat: handleMat,
        skinLayer: MC.SKINS.SHIELD,
        uvBox: [28, 0, 2, 6, 6],
        tint: [1, 1, 1, 1],
        glint: hasGlint,
        light: lp
      }], this._handProj, {
        skyLightCol: atmo.skyLightCol,
        ambientCol: atmo.ambientCol,
        blockFlicker: atmo.blockFlicker,
        nightVision: nvVal,
        camPos: [0, 0, 0],
        fogCol: atmo.fogCol,
        fogStart: 1000,
        fogEnd: 2000
      }, false, timeSec || 0, null);
      return;
    }

    // Fallback blocky wooden shield when skinAtlas is unavailable
    mat4Multiply(this._mvp, this._handProj, plateMat);
    var bp = this.boxProg;
    var u = bp.u;
    gl.useProgram(bp.program);
    gl.bindVertexArray(this.unitCube.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
    gl.uniform1i(u.uTexArray, 0);
    gl.uniformMatrix4fv(u.uModel, false, plateMat);
    gl.uniformMatrix4fv(u.uMVP, false, this._mvp);
    gl.uniform4f(u.uFaceLayersA, 63, 63, 63, 63);
    gl.uniform2f(u.uFaceLayersB, 63, 63);
    gl.uniform4f(u.uColor, 0.62, 0.45, 0.25, 1.0);
    gl.uniform3fv(u.uSkyLightCol, atmo.skyLightCol);
    gl.uniform3fv(u.uAmbientCol, atmo.ambientCol);
    gl.uniform1f(u.uLight, light);
    gl.uniform1f(u.uBlockFlicker, atmo.blockFlicker);
    gl.uniform1f(u.uNightVision, nvVal);
    gl.uniform1f(u.uFlash, 0.0);
    gl.uniform1f(u.uIsCrack, 0.0);
    gl.uniform1f(u.uSharpTex, 1.0);
    gl.uniform1f(u.uApplyFog, 0.0);
    gl.uniform1f(u.uTime, timeSec || 0.0);
    gl.uniform3fv(u.uDynLightPos, this._activeDynLightPos);
    gl.uniform3fv(u.uDynLightColor, this._activeDynLightColor);
    gl.uniform1f(u.uDynLightRadius, 0.0);
    gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  };

  Renderer.prototype._renderOffhandHand = function (offhandItem, aspect, atmo, timeSec, player, skinName) {
    if (!offhandItem || !offhandItem.id) return;
    var gl = this.gl;
    var id = offhandItem.id;
    var nvVal = this._nightVision || 0.0;
    var viewBobOn = this._lastViewBobEnabled !== false && !(player && player.viewBobbing === false);
    var landDip = (player && typeof player.landDip === 'number') ? player.landDip : (typeof offhandItem.landDip === 'number' ? offhandItem.landDip : 0);
    var bobX = viewBobOn
      ? (typeof offhandItem.handBobX === 'number'
        ? offhandItem.handBobX
        : (player && typeof player.handBobX === 'number'
          ? player.handBobX * 0.85
          : (typeof offhandItem.bobX === 'number' ? offhandItem.bobX : (player && player.bobX ? player.bobX : 0))))
      : 0;
    var bobY = viewBobOn
      ? (typeof offhandItem.handBobY === 'number'
        ? offhandItem.handBobY
        : (player && typeof player.handBobY === 'number'
          ? player.handBobY * 0.85
          : (typeof offhandItem.bobY === 'number' ? offhandItem.bobY : (player && player.bobY ? player.bobY : 0))))
      : (landDip * 3.8);
    var light = typeof offhandItem.light === 'number' ? offhandItem.light : 240;
    var hasGlint = !!(
      offhandItem.glint || offhandItem.enchanted ||
      (offhandItem.enchants && Object.keys(offhandItem.enchants).length > 0)
    );
    var shieldId = (MC.ITEMS && MC.ITEMS.SHIELD !== undefined) ? MC.ITEMS.SHIELD : 187;
    var isBlockingOff = !!(
      offhandItem.blocking || offhandItem.isBlocking ||
      (player && player.isBlocking && player.blockingHand !== 'main' && id === shieldId)
    );

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    mat4Perspective(this._handProj, (68 * Math.PI) / 180, aspect, 0.03, 10.0);

    if (id === shieldId) {
      var blkMix = (player && player.combatPolish && typeof player.combatPolish.shieldRaise === 'number')
        ? clamp(player.combatPolish.shieldRaise, 0, 1)
        : (isBlockingOff ? 1.0 : 0.0);
      this._renderFirstPersonShield(-1, blkMix, 0, bobX, bobY, 0, light, hasGlint, atmo, timeSec, player, skinName);
      return;
    }

    var armInfo = this._resolveFirstPersonArmInfo(player, skinName);
    var offOpts = {
      side: -1,
      swing: 0,
      bobX: bobX,
      bobY: bobY,
      equipDrop: 0,
      timeSec: timeSec || 0,
      isSlim: armInfo.isSlim
    };
    var xform = computeFirstPersonItemTransform(id, offOpts);
    mat4BoxModel(this._model, xform.pos, xform.size, xform.rotX, xform.rotY, xform.rotZ, xform.pivot);
    var itemMat = new Float32Array(this._model);

    offOpts.xform = xform;
    offOpts.itemMat = itemMat;
    var armTransform = computeFirstPersonArmTransform(id, offOpts);
    this._renderFirstPersonArm(armTransform, -1, light, atmo, timeSec, player, skinName);

    var isBlockCube = isBlockId(id) && !(MC.Textures && typeof MC.Textures.isSpriteBlock === 'function' && MC.Textures.isSpriteBlock(id));
    if (isBlockCube) {
      var faces = MC.Textures.getBlockFaceLayers(id);
      mat4Multiply(this._mvp, this._handProj, itemMat);
      var bp2 = this.boxProg;
      var u2 = bp2.u;
      gl.useProgram(bp2.program);
      gl.bindVertexArray(this.unitCube.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
      if (this.sharpSampler && gl.bindSampler) gl.bindSampler(0, this.sharpSampler);
      gl.uniform1i(u2.uTexArray, 0);
      gl.uniformMatrix4fv(u2.uModel, false, itemMat);
      gl.uniformMatrix4fv(u2.uMVP, false, this._mvp);
      gl.uniform4f(u2.uFaceLayersA, faces[0], faces[1], faces[2], faces[3]);
      gl.uniform2f(u2.uFaceLayersB, faces[4], faces[5]);
      gl.uniform4f(u2.uColor, 1.0, 1.0, 1.0, 1.0);
      gl.uniform3fv(u2.uSkyLightCol, atmo.skyLightCol);
      gl.uniform3fv(u2.uAmbientCol, atmo.ambientCol);
      gl.uniform1f(u2.uLight, light);
      gl.uniform1f(u2.uBlockFlicker, atmo.blockFlicker);
      gl.uniform1f(u2.uNightVision, nvVal);
      gl.uniform1f(u2.uFlash, 0.0);
      gl.uniform1f(u2.uIsCrack, 0.0);
      gl.uniform1f(u2.uSharpTex, 1.0);
      gl.uniform1f(u2.uApplyFog, 0.0);
      gl.uniform1f(u2.uTime, timeSec || 0.0);
      gl.uniform3fv(u2.uDynLightPos, this._activeDynLightPos);
      gl.uniform3fv(u2.uDynLightColor, this._activeDynLightColor);
      gl.uniform1f(u2.uDynLightRadius, 0.0);
      var blkInfo = (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') ? MC.Registry.getBlockInfo(id) : null;
      if (id === 10 || id === 12 || id === 33 || id === 46 || id === 62 || id === 95 || (blkInfo && blkInfo.translucent)) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
      gl.disable(gl.BLEND);
      if (this.sharpSampler && gl.bindSampler) gl.bindSampler(0, null);
      gl.bindVertexArray(null);
      return;
    }

    var itemMesh = this._getItemMesh(id);
    if (!itemMesh || itemMesh.count === 0) return;
    mat4Multiply(this._mvp, this._handProj, itemMat);
    var ip = this.itemProg;
    var ui = ip.u;
    gl.useProgram(ip.program);
    gl.bindVertexArray(itemMesh.vao);
    gl.uniformMatrix4fv(ui.uModel, false, itemMat);
    gl.uniformMatrix4fv(ui.uMVP, false, this._mvp);
    gl.uniform3fv(ui.uSkyLightCol, atmo.skyLightCol);
    gl.uniform3fv(ui.uAmbientCol, atmo.ambientCol);
    gl.uniform1f(ui.uLight, light);
    gl.uniform1f(ui.uBlockFlicker, atmo.blockFlicker);
    gl.uniform1f(ui.uNightVision, nvVal);
    var emissive = (id === 32 || id === 46 || id === 54 || id === 67 || id === 75 || id === 88 || id === 91 || id === 92 || id === 99 || id === 169 || id === 170 || id === 171 || id === 206 || id === 320) ? 1.0 : 0.0;
    gl.uniform1f(ui.uEmissive, emissive);
    gl.uniform1f(ui.uGlint, hasGlint ? 1.0 : 0.0);
    gl.uniform1f(ui.uTime, timeSec || 0);
    gl.drawElements(gl.TRIANGLES, itemMesh.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  };

  function tpMatIdent() {
    var m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }
  function tpMatTr(m, x, y, z) {
    m[12] += m[0] * x + m[4] * y + m[8] * z;
    m[13] += m[1] * x + m[5] * y + m[9] * z;
    m[14] += m[2] * x + m[6] * y + m[10] * z;
    return m;
  }
  function tpMatSc(m, x, y, z) {
    m[0] *= x; m[1] *= x; m[2] *= x;
    m[4] *= y; m[5] *= y; m[6] *= y;
    m[8] *= z; m[9] *= z; m[10] *= z;
    return m;
  }
  function tpMatRX(m, a) {
    if (!a) return m;
    var c = Math.cos(a), sn = Math.sin(a);
    var a4 = m[4], a5 = m[5], a6 = m[6], a8 = m[8], a9 = m[9], a10 = m[10];
    m[4] = a4 * c + a8 * sn; m[5] = a5 * c + a9 * sn; m[6] = a6 * c + a10 * sn;
    m[8] = a8 * c - a4 * sn; m[9] = a9 * c - a5 * sn; m[10] = a10 * c - a6 * sn;
    return m;
  }
  function tpMatRY(m, a) {
    if (!a) return m;
    var c = Math.cos(a), sn = Math.sin(a);
    var a0 = m[0], a1 = m[1], a2 = m[2], a8 = m[8], a9 = m[9], a10 = m[10];
    m[0] = a0 * c - a8 * sn; m[1] = a1 * c - a9 * sn; m[2] = a2 * c - a10 * sn;
    m[8] = a0 * sn + a8 * c; m[9] = a1 * sn + a9 * c; m[10] = a2 * sn + a10 * c;
    return m;
  }
  function tpMatRZ(m, a) {
    if (!a) return m;
    var c = Math.cos(a), sn = Math.sin(a);
    var a0 = m[0], a1 = m[1], a2 = m[2], a4 = m[4], a5 = m[5], a6 = m[6];
    m[0] = a0 * c + a4 * sn; m[1] = a1 * c + a5 * sn; m[2] = a2 * c + a6 * sn;
    m[4] = a4 * c - a0 * sn; m[5] = a5 * c - a1 * sn; m[6] = a6 * c - a2 * sn;
    return m;
  }

  function extractThirdPersonHeldSlot(playerObj) {
    if (!playerObj) return null;
    if (playerObj.inventory) {
      if (typeof playerObj.inventory.getSelected === 'function') return playerObj.inventory.getSelected();
      if (typeof playerObj.inventory.getSelectedItem === 'function') return playerObj.inventory.getSelectedItem();
      var idx = playerObj.inventory.selectedSlot !== undefined ? playerObj.inventory.selectedSlot : (playerObj.inventory.selectedHotbar || 0);
      if (playerObj.inventory.hotbar && playerObj.inventory.hotbar[idx]) return playerObj.inventory.hotbar[idx];
      if (playerObj.inventory.slots && playerObj.inventory.slots[idx]) return playerObj.inventory.slots[idx];
    }
    if (playerObj.heldItem && typeof playerObj.heldItem === 'object') return playerObj.heldItem;
    if (playerObj.heldItemId) return { id: playerObj.heldItemId, enchants: playerObj.heldEnchanted ? { glint: 1 } : null };
    return null;
  }

  function extractThirdPersonOffhandSlot(playerObj) {
    if (!playerObj) return null;
    if (playerObj.offhandItem && playerObj.offhandItem.id) return playerObj.offhandItem;
    if (playerObj.offhand && playerObj.offhand.id) return playerObj.offhand;
    if (playerObj.inventory && typeof playerObj.inventory.getOffhand === 'function') return playerObj.inventory.getOffhand();
    if (playerObj.inventory && playerObj.inventory.offhand) return playerObj.inventory.offhand;
    return null;
  }

  // Extract orthonormal hand frame centered inside the player's fist from an arm part matrix
  function buildThirdPersonFistFrame(armMat) {
    var wLen = Math.hypot(armMat[0], armMat[1], armMat[2]) || 1;
    var hLen = Math.hypot(armMat[4], armMat[5], armMat[6]) || 1;
    var dLen = Math.hypot(armMat[8], armMat[9], armMat[10]) || 1;
    var ex0 = armMat[0] / wLen, ex1 = armMat[1] / wLen, ex2 = armMat[2] / wLen;
    var ey0 = armMat[4] / hLen, ey1 = armMat[5] / hLen, ey2 = armMat[6] / hLen;
    var ez0 = armMat[8] / dLen, ez1 = armMat[9] / dLen, ez2 = armMat[10] / dLen;

    // Arm spans local Y in [-0.5, +0.5] (12px); fist fingers sit near uy = -0.40, uz = +0.32
    var fy = -0.40 * hLen;
    var fz = 0.32 * dLen;
    var fx = armMat[12] + ey0 * fy + ez0 * fz;
    var fpy = armMat[13] + ey1 * fy + ez1 * fz;
    var fpz = armMat[14] + ey2 * fy + ez2 * fz;

    return new Float32Array([
      ex0, ex1, ex2, 0,
      ey0, ey1, ey2, 0,
      ez0, ez1, ez2, 0,
      fx, fpy, fpz, 1
    ]);
  }

  function buildThirdPersonHandItemParts(itemSlot, fistFrame, side, lightPair, isBlocking) {
    if (!itemSlot || !itemSlot.id || !fistFrame) return [];
    var id = itemSlot.id;
    var kind = classifyFirstPersonItem(id);
    var hasGlint = !!(itemSlot.glint || itemSlot.enchanted || (itemSlot.enchants && Object.keys(itemSlot.enchants).length > 0));
    var px = 0.9375 / 16.0;
    var out = [];

    if (kind === 'shield') {
      var shieldSkin = (MC.SKINS && MC.SKINS.SHIELD !== undefined) ? MC.SKINS.SHIELD : -1;
      var m = new Float32Array(fistFrame);
      // Anchor shield handle squarely inside the fist with the plate directly in front of the forearm
      tpMatTr(m, side < 0 ? (0.5 * px) : (-0.5 * px), 0.5 * px, 1.8 * px);
      tpMatRY(m, side < 0 ? (isBlocking ? -0.35 : 0.22) : (isBlocking ? 0.35 : -0.22));
      tpMatRX(m, isBlocking ? 0.12 : 0.16);
      var plateMat = new Float32Array(m);
      tpMatSc(plateMat, 12 * px, 22 * px, 1 * px);
      out.push({
        mat: plateMat,
        skinLayer: shieldSkin,
        uvBox: [0, 0, 12, 22, 1],
        tint: shieldSkin >= 0 ? [1, 1, 1, 1] : [0.64, 0.48, 0.28, 1],
        glint: hasGlint,
        light: lightPair
      });
      var handleMat = new Float32Array(m);
      tpMatTr(handleMat, 0, 0, -2.3 * px);
      tpMatSc(handleMat, 2 * px, 6 * px, 4.6 * px);
      out.push({
        mat: handleMat,
        skinLayer: shieldSkin,
        uvBox: [28, 0, 2, 6, 6],
        tint: shieldSkin >= 0 ? [1, 1, 1, 1] : [0.46, 0.31, 0.16, 1],
        glint: hasGlint,
        light: lightPair
      });
      return out;
    }

    if (kind === 'tool') {
      // Lock wooden handle (-0.31, -0.31, 0) squarely in the fist; Rx(1.32) clears the forearm before
      // the crossguard and projects the blade forward (+eZ) & upward (+eY) in classic Minecraft stance!
      var tm = new Float32Array(fistFrame);
      tpMatRX(tm, 1.32);
      tpMatRY(tm, -Math.PI * 0.5);
      tpMatRZ(tm, Math.PI * 0.25);
      tpMatSc(tm, 0.72, 0.72, 0.72);
      tpMatTr(tm, 0.31, 0.31, 0);
      out.push({ mat: tm, itemId: id, glint: hasGlint, light: lightPair });
      return out;
    }

    if (kind === 'bow') {
      // Lock curved wooden grip (-0.30, -0.02, 0) at fist center; bow arc faces forward (+eZ)
      var bm = new Float32Array(fistFrame);
      tpMatTr(bm, 0, 0, 0.04);
      tpMatRX(bm, 0.22);
      tpMatRY(bm, -Math.PI * 0.5);
      tpMatSc(bm, 0.62, 0.62, 0.62);
      tpMatTr(bm, 0.30, 0.02, 0);
      out.push({ mat: bm, itemId: id, glint: hasGlint, light: lightPair });
      return out;
    }

    if (kind === 'torch') {
      var trm = new Float32Array(fistFrame);
      tpMatRX(trm, 0.58);
      tpMatSc(trm, 0.52, 0.52, 0.52);
      tpMatTr(trm, 0, 0.28, 0);
      out.push({ mat: trm, itemId: id, emissive: 1.0, glint: hasGlint, light: lightPair });
      return out;
    }

    if (kind === 'block') {
      var isSlab = (MC.Registry && typeof MC.Registry.isSlab === 'function')
        ? MC.Registry.isSlab(id)
        : (id === 50 || id === 51);
      var bkm = new Float32Array(fistFrame);
      tpMatTr(bkm, 0, -0.02, 0.16);
      tpMatRX(bkm, 0.32);
      tpMatRY(bkm, side < 0 ? -0.45 : 0.45);
      tpMatSc(bkm, 0.32, isSlab ? 0.16 : 0.32, 0.32);
      out.push({ mat: bkm, itemId: id, glint: hasGlint, light: lightPair });
      return out;
    }

    // Food / generic flat item anchored in fist
    var im = new Float32Array(fistFrame);
    tpMatRX(im, 0.55);
    tpMatRY(im, side < 0 ? 0.35 : -0.35);
    tpMatSc(im, 0.42, 0.42, 0.42);
    tpMatTr(im, 0, 0.18, 0);
    out.push({ mat: im, itemId: id, glint: hasGlint, light: lightPair });
    return out;
  }

  Renderer.prototype._buildThirdPersonHeldParts = function (playerObj, rightArmMat, lightPair) {
    if (!playerObj || !rightArmMat) return [];
    var heldSlot = extractThirdPersonHeldSlot(playerObj);
    if (!heldSlot || !heldSlot.id) return [];
    var fistFrame = buildThirdPersonFistFrame(rightArmMat);
    var isBlockingMain = !!(playerObj.isBlocking && playerObj.blockingHand === 'main');
    return buildThirdPersonHandItemParts(heldSlot, fistFrame, 1, lightPair, isBlockingMain);
  };

  var WALK_STEP_STRIDE = 1.65;
  var WALK_LIMB_FREQ = 0.6662;
  var WALK_LIMB_PER_BLOCK = Math.PI / (WALK_STEP_STRIDE * WALK_LIMB_FREQ);
  var SPRINT_FOV_BOOST_DEG = 9.0;

  function wrapAngleRad(a) {
    var twoPi = Math.PI * 2;
    return (((a + Math.PI) % twoPi) + twoPi) % twoPi - Math.PI;
  }

  // Authentic Java Edition hip- & shoulder-pivoted biped limb kinematics
  function computePlayerLimbKinematics(playerObj, timeSec) {
    playerObj = playerObj || {};
    var t = timeSec || 0;
    var vx = playerObj.vx || 0;
    var vy = playerObj.vy || 0;
    var vz = playerObj.vz || 0;
    var speed = Math.hypot(vx, vz);
    var sprinting = !!playerObj.sprinting;
    var crouching = !!(playerObj.sneaking || playerObj.crouching);
    var swimming = !!(playerObj.swimming || (playerObj.inWater && speed > 0.3));
    var riding = !!(playerObj.ridingBoat || playerObj.ridingMinecart || playerObj.riding || playerObj.inBoat || playerObj.inMinecart);
    var gliding = !!(playerObj.gliding || playerObj.isGliding);
    var flying = !!playerObj.flying;
    var onGround = playerObj.onGround !== undefined ? !!playerObj.onGround : true;
    var airBlend = typeof playerObj.airBlend === 'number'
      ? clamp(playerObj.airBlend, 0, 1)
      : ((!onGround && !flying && !swimming && !gliding && !riding) ? 1.0 : 0.0);

    var limbSwing;
    if (typeof playerObj.limbSwing === 'number' && isFinite(playerObj.limbSwing)) {
      limbSwing = playerObj.limbSwing;
    } else if (typeof playerObj.walkDist === 'number' && isFinite(playerObj.walkDist)) {
      limbSwing = playerObj.walkDist * WALK_LIMB_PER_BLOCK;
    } else if (typeof playerObj.bobPhase === 'number' && isFinite(playerObj.bobPhase)) {
      limbSwing = playerObj.bobPhase / WALK_LIMB_FREQ;
    } else if (typeof playerObj.walkPhase === 'number' && isFinite(playerObj.walkPhase)) {
      limbSwing = playerObj.walkPhase / WALK_LIMB_FREQ;
    } else {
      limbSwing = t * (sprinting ? 14.0 : 10.5);
    }

    var limbSwingAmount;
    if (typeof playerObj.limbSwingAmount === 'number' && isFinite(playerObj.limbSwingAmount)) {
      limbSwingAmount = clamp(playerObj.limbSwingAmount, 0, 1.15);
    } else if (flying || riding || gliding) {
      limbSwingAmount = 0;
    } else if (!onGround && !swimming) {
      limbSwingAmount = 0;
    } else if (crouching) {
      limbSwingAmount = clamp((speed / 1.55) * 0.36, 0, 0.42);
    } else if (sprinting) {
      limbSwingAmount = clamp(speed / 5.612, 0, 1.0);
    } else {
      limbSwingAmount = clamp((speed / 4.317) * 0.76, 0, 0.85);
    }

    var stridePhase = limbSwing * WALK_LIMB_FREQ;
    var legCos = Math.cos(stridePhase);
    var strideSinAbs = Math.abs(Math.sin(stridePhase));

    // Legs pivot strictly from hip joints in opposite phase
    var rLegRx = legCos * 1.4 * limbSwingAmount;
    var lLegRx = -legCos * 1.4 * limbSwingAmount;
    var rLegRy = 0;
    var lLegRy = 0;

    // Graceful mid-air tuck/stride blend when airborne/jumping
    if (airBlend > 0.001 && !riding && !gliding && !swimming && !flying) {
      var airTuck = clamp(-vy * 0.04, -0.18, 0.22);
      var airDamp = 1.0 - airBlend * 0.65;
      rLegRx = rLegRx * airDamp + (airTuck - 0.14) * airBlend;
      lLegRx = lLegRx * airDamp + (airTuck + 0.14) * airBlend;
    }

    var idleSway = Math.sin(t * 2.4) * 0.04;
    var idleRoll = Math.cos(t * 1.8) * 0.025;
    // Arms counter-swing from shoulder joints opposite the legs
    var rArmRx = -legCos * 1.0 * limbSwingAmount + idleSway;
    var lArmRx = legCos * 1.0 * limbSwingAmount - idleSway;
    var rArmRy = 0;
    var lArmRy = 0;
    var rArmRz = -0.05 - idleRoll;
    var lArmRz = 0.05 + idleRoll;

    var torsoRx = (crouching ? 0.45 : 0) + ((sprinting && !crouching) ? 0.12 * limbSwingAmount : 0);
    var torsoRy = 0;
    var bodyBounce = (!riding && !swimming && !gliding && !flying)
      ? (strideSinAbs * (crouching ? 0.02 : 0.05) * limbSwingAmount * (1.0 - airBlend))
      : 0;

    var yaw = playerObj.yaw || 0;
    var bodyYaw = playerObj.bodyYaw !== undefined ? playerObj.bodyYaw : yaw;
    var headYaw = clamp(wrapAngleRad(bodyYaw - yaw), -1.1, 1.1);
    var headPitch = clamp(playerObj.pitch || 0, -1.45, 1.45);

    var heldSlot = extractThirdPersonHeldSlot(playerObj);
    var heldId = heldSlot ? (heldSlot.id || 0) : 0;
    var offSlot = extractThirdPersonOffhandSlot(playerObj);
    var offId = offSlot ? (offSlot.id || 0) : 0;
    var shieldId = (MC.ITEMS && MC.ITEMS.SHIELD !== undefined) ? MC.ITEMS.SHIELD : 187;
    var blockingMain = !!(playerObj.isBlocking && playerObj.blockingHand === 'main');
    var blockingOff = !!(offId === shieldId && playerObj.isBlocking && playerObj.blockingHand !== 'main');
    var attack = clamp(playerObj.attackAnim || playerObj.swingProgress || 0, 0, 1);
    var bowCharge = clamp(playerObj.bowCharge || 0, 0, 1);
    var eating = (playerObj.eatingTimer || 0) > 0;

    if (riding) {
      rLegRx = -1.28; lLegRx = -1.28; rLegRy = -0.22; lLegRy = 0.22;
      rArmRx = -0.55; lArmRx = -0.55;
      torsoRx = 0;
    } else if (gliding) {
      var gWave = Math.sin(t * 6.0) * 0.04;
      rLegRx = 0.08 + gWave; lLegRx = 0.08 - gWave;
      rArmRx = -0.22; lArmRx = -0.22;
      rArmRz = -0.18; lArmRz = 0.18;
    } else if (swimming) {
      var swimPh = Math.sin(t * 7.5);
      rLegRx = swimPh * 0.55; lLegRx = -swimPh * 0.55;
      rArmRx = -2.2 + Math.cos(t * 5.5) * 0.5;
      lArmRx = -2.2 - Math.cos(t * 5.5) * 0.5;
    }

    if (heldId > 0) {
      rArmRx = rArmRx * 0.5 - 0.28;
    }
    if (bowCharge > 0) {
      rArmRx = -Math.PI * 0.5 - headPitch;
      rArmRy = -0.12;
      lArmRx = -Math.PI * 0.5 - headPitch + 0.1;
      lArmRy = 0.55;
    } else {
      if (blockingMain) {
        rArmRx = -0.88;
        rArmRy = 0.52;
      } else if (eating) {
        rArmRx = -1.15 + Math.sin(t * 28) * 0.12;
        rArmRy = 0.48;
      } else if (attack > 0) {
        var sArc = Math.sin(attack * Math.PI);
        rArmRx -= sArc * 1.45;
        rArmRy += sArc * 0.45;
        torsoRy -= sArc * 0.22;
      }
      if (!riding && !swimming && !gliding) {
        if (blockingOff) {
          lArmRx = -0.86;
          lArmRy = -0.56;
        } else if (offId === shieldId) {
          lArmRx = lArmRx * 0.45 - 0.22;
        } else if (offId > 0) {
          lArmRx = lArmRx * 0.5 - 0.26;
        }
      }
    }

    return {
      limbSwing: limbSwing,
      limbSwingAmount: limbSwingAmount,
      stridePhase: stridePhase,
      airBlend: airBlend,
      rLegRx: rLegRx,
      lLegRx: lLegRx,
      rLegRy: rLegRy,
      lLegRy: lLegRy,
      rArmRx: rArmRx,
      rArmRy: rArmRy,
      rArmRz: rArmRz,
      lArmRx: lArmRx,
      lArmRy: lArmRy,
      lArmRz: lArmRz,
      torsoRx: torsoRx,
      torsoRy: torsoRy,
      bodyBounce: bodyBounce,
      bodyYaw: bodyYaw,
      headYaw: headYaw,
      headPitch: headPitch,
      crouching: crouching,
      sprinting: sprinting,
      riding: riding,
      swimming: swimming,
      gliding: gliding,
      blockingOff: blockingOff
    };
  }

  // First-person camera view bobbing, grounded landing impact dip, micro-roll & FOV feel
  function computeFirstPersonCameraFeel(state, solvedCam, fovOffset) {
    state = state || {};
    var settings = state.settings || {};
    var player = state.player || null;
    var cameraMode = (player && typeof player.cameraMode === 'number')
      ? player.cameraMode
      : (typeof state.cameraMode === 'number' ? state.cameraMode : 0);
    var isReplay = !!state.isReplayCamera;
    var isFirstPerson = (cameraMode === 0 && !isReplay);
    var viewBobEnabled = isFirstPerson && settings.viewBobbing !== false && !(player && player.viewBobbing === false);

    var bobX = (viewBobEnabled && player && typeof player.bobX === 'number') ? player.bobX : 0;
    var bobY = (viewBobEnabled && player && typeof player.bobY === 'number') ? player.bobY : 0;
    var bobRoll = (viewBobEnabled && player && typeof player.bobRoll === 'number') ? player.bobRoll : 0;
    var landDip = (isFirstPerson && player && typeof player.landDip === 'number') ? player.landDip : 0;

    var basePos = (solvedCam && solvedCam.camPos) ? solvedCam.camPos : [0, 0, 0];
    var right = (solvedCam && solvedCam.right) ? solvedCam.right.slice() : [1, 0, 0];
    var up = (solvedCam && solvedCam.up) ? solvedCam.up.slice() : [0, 1, 0];
    var forward = (solvedCam && solvedCam.forward) ? solvedCam.forward.slice() : [0, 0, -1];

    var camPos = [
      basePos[0] + right[0] * bobX,
      basePos[1] + bobY + landDip,
      basePos[2] + right[2] * bobX
    ];

    var baseFov = state.fovDeg || 70;
    var portalAlpha = clamp(typeof state.portalAlpha === 'number' ? state.portalAlpha : 0, 0, 1);
    var timeSec = state.timeSec || 0;
    var portalFovWobble = portalAlpha > 0.001 ? Math.sin(timeSec * 3.4) * 5.5 * portalAlpha : 0.0;
    var combatPolish = player && player.combatPolish ? player.combatPolish : null;
    var effectiveBaseFov = (combatPolish && typeof combatPolish.getEffectiveFov === 'function')
      ? combatPolish.getEffectiveFov(baseFov)
      : baseFov;
    var fovDeg = clamp(effectiveBaseFov + (fovOffset || 0) + portalFovWobble, 30.0, 115.0);

    return {
      camPos: camPos,
      right: right,
      up: up,
      forward: forward,
      bobX: bobX,
      bobY: bobY,
      bobRoll: bobRoll,
      landDip: landDip,
      fovDeg: fovDeg,
      viewBobEnabled: viewBobEnabled
    };
  }

  Renderer.computePlayerLimbKinematics = computePlayerLimbKinematics;
  Renderer.computeFirstPersonCameraFeel = computeFirstPersonCameraFeel;

  // Displacement-driven stride tracking for remote multiplayer players and replay actors
  Renderer.prototype._resolveActorLocomotion = function (actor, dt, actorKey) {
    if (!actor || typeof actor.x !== 'number') return actor;
    if (typeof actor.limbSwing === 'number' && typeof actor.limbSwingAmount === 'number') {
      return actor;
    }
    if (!this._actorWalkState) this._actorWalkState = new Map();
    var key = String(actorKey || actor.peerId || actor.id || 'actor');
    var st = this._actorWalkState.get(key);
    var safeDt = (dt && dt > 0) ? clamp(dt, 0.001, 0.1) : 0.016;
    var curYaw = actor.yaw || 0;
    if (!st) {
      st = {
        x: actor.x || 0,
        y: actor.y || 0,
        z: actor.z || 0,
        walkDist: typeof actor.walkDist === 'number' ? actor.walkDist : 0,
        limbSwing: 0,
        limbSwingAmount: 0,
        bodyYaw: actor.bodyYaw !== undefined ? actor.bodyYaw : curYaw,
        airBlend: 0
      };
      this._actorWalkState.set(key, st);
    } else {
      var dx = (actor.x || 0) - st.x;
      var dy = (actor.y || 0) - st.y;
      var dz = (actor.z || 0) - st.z;
      var horizDist = Math.hypot(dx, dz);
      if (horizDist > 4.0) {
        dx = 0; dz = 0; horizDist = 0;
        st.bodyYaw = actor.bodyYaw !== undefined ? actor.bodyYaw : curYaw;
      }
      var horizSpeed = horizDist / safeDt;
      var vyEst = typeof actor.vy === 'number' ? actor.vy : (dy / safeDt);
      var grounded = actor.onGround !== undefined
        ? !!actor.onGround
        : (!actor.flying && !actor.gliding && Math.abs(vyEst) < 2.0);
      var crouching = !!(actor.sneaking || actor.crouching);
      var sprinting = !!actor.sprinting || (!crouching && horizSpeed > 4.8);

      if (grounded && !actor.flying && !actor.gliding && !actor.ridingBoat && !actor.ridingMinecart && horizDist > 1e-4) {
        st.walkDist += horizDist;
      } else if (actor.inWater && !actor.flying && horizDist > 1e-4) {
        st.walkDist += horizDist * 0.65;
      }
      st.limbSwing = st.walkDist * WALK_LIMB_PER_BLOCK;

      var targetAmt = 0;
      if (grounded && !actor.flying && !actor.gliding && !actor.ridingBoat && !actor.ridingMinecart && horizSpeed > 0.08) {
        if (crouching) {
          targetAmt = clamp((horizSpeed / 1.55) * 0.36, 0, 0.42);
        } else if (sprinting) {
          targetAmt = clamp(0.78 + Math.max(0, (horizSpeed - 4.317) / 1.295) * 0.22, 0.78, 1.0);
        } else {
          targetAmt = clamp((horizSpeed / 4.317) * 0.76, 0, 0.85);
        }
      }
      var dampRate = (targetAmt > st.limbSwingAmount) ? 14.0 : (grounded ? 11.0 : 8.5);
      st.limbSwingAmount += (targetAmt - st.limbSwingAmount) * (1.0 - Math.exp(-dampRate * safeDt));
      if (targetAmt === 0 && st.limbSwingAmount < 1e-4) st.limbSwingAmount = 0;

      var targetAir = (!grounded && !actor.flying && !actor.inWater && !actor.gliding && !actor.ridingBoat && !actor.ridingMinecart) ? 1.0 : 0.0;
      st.airBlend += (targetAir - st.airBlend) * (1.0 - Math.exp(-10.0 * safeDt));
      if (targetAir === 0 && st.airBlend < 1e-4) st.airBlend = 0;

      if (horizDist > 0.002 && !actor.flying) {
        var moveYaw = Math.atan2(dx, -dz);
        var relMove = wrapAngleRad(moveYaw - curYaw);
        var targetBodyYaw = Math.abs(relMove) > Math.PI * 0.65 ? wrapAngleRad(moveYaw + Math.PI) : moveYaw;
        st.bodyYaw = wrapAngleRad(st.bodyYaw + wrapAngleRad(targetBodyYaw - st.bodyYaw) * (1.0 - Math.exp(-10.0 * safeDt)));
      } else {
        var hd = wrapAngleRad(curYaw - st.bodyYaw);
        if (Math.abs(hd) > 0.72) {
          var ex = hd - (hd > 0 ? 0.72 : -0.72);
          st.bodyYaw = wrapAngleRad(st.bodyYaw + ex * (1.0 - Math.exp(-12.0 * safeDt)));
        }
      }
      var clampedHd = wrapAngleRad(curYaw - st.bodyYaw);
      if (clampedHd > 1.05) st.bodyYaw = wrapAngleRad(curYaw - 1.05);
      else if (clampedHd < -1.05) st.bodyYaw = wrapAngleRad(curYaw + 1.05);

      st.x = actor.x || 0;
      st.y = actor.y || 0;
      st.z = actor.z || 0;
    }

    return Object.assign({}, actor, {
      walkDist: st.walkDist,
      limbSwing: st.limbSwing,
      limbSwingAmount: st.limbSwingAmount,
      bodyYaw: st.bodyYaw,
      airBlend: st.airBlend,
      vx: actor.vx !== undefined ? actor.vx : 0,
      vz: actor.vz !== undefined ? actor.vz : 0
    });
  };

  // Apply hip- & shoulder-pivoted biped walking pose to MC.Models.buildPlayerParts output
  Renderer.prototype._applyThirdPersonWalkPose = function (parts, playerObj, timeSec, isSlim) {
    var kin = computePlayerLimbKinematics(playerObj, timeSec);
    var rightArmMat = null;
    var leftArmMat = null;
    var rLegMat = null;
    var lLegMat = null;

    if (!parts || parts.length === 0 || kin.riding || kin.gliding || kin.swimming) {
      if (parts) {
        for (var fi = 0; fi < parts.length; fi++) {
          var fp = parts[fi];
          if (!fp || !fp.uvBox || typeof fp.skinLayer !== 'number') continue;
          var isSkin = (fp.skinLayer >= 0 && fp.skinLayer <= 3) || fp.skinLayer === this._customPlayerSkinLayer || fp.skinLayer >= 50;
          if (!isSkin) continue;
          if (!rightArmMat && fp.uvBox[0] === 40 && fp.uvBox[1] === 16 && fp.uvBox[3] === 12) rightArmMat = fp.mat;
          else if (!leftArmMat && fp.uvBox[0] === 32 && fp.uvBox[1] === 48 && fp.uvBox[3] === 12) leftArmMat = fp.mat;
          else if (!rLegMat && fp.uvBox[0] === 0 && fp.uvBox[1] === 16 && fp.uvBox[3] === 12) rLegMat = fp.mat;
          else if (!lLegMat && fp.uvBox[0] === 16 && fp.uvBox[1] === 48 && fp.uvBox[3] === 12) lLegMat = fp.mat;
        }
      }
      return { rightArmMat: rightArmMat, leftArmMat: leftArmMat, rLegMat: rLegMat, lLegMat: lLegMat, kinematics: kin };
    }

    var s = 0.9375;
    var px = 1.0 / 16.0;
    var armW = isSlim ? 3 : 4;
    var shoulderX = (4 + armW * 0.5) * px;
    var crouch = kin.crouching ? 1 : 0;
    var rootDrop = crouch ? (-2.0 * px) : 0;

    var rootM = tpMatIdent();
    tpMatTr(rootM, playerObj.x || 0, (playerObj.y || 0) + kin.bodyBounce, playerObj.z || 0);
    tpMatRY(rootM, Math.PI - kin.bodyYaw);
    tpMatSc(rootM, s, s, s);
    if (rootDrop) tpMatTr(rootM, 0, rootDrop, 0);

    // Hip joints (exact top of each 12px leg box)
    var rLegJoint = new Float32Array(rootM);
    tpMatTr(rLegJoint, -2 * px, 12 * px, crouch ? (-2.0 * px) : 0);
    tpMatRY(rLegJoint, kin.rLegRy);
    tpMatRX(rLegJoint, kin.rLegRx);

    var lLegJoint = new Float32Array(rootM);
    tpMatTr(lLegJoint, 2 * px, 12 * px, crouch ? (-2.0 * px) : 0);
    tpMatRY(lLegJoint, kin.lLegRy);
    tpMatRX(lLegJoint, kin.lLegRx);

    var buildLegBox = function (jointM, cyPx, wPx, hPx, dPx, infPx) {
      var m = new Float32Array(jointM);
      tpMatTr(m, 0, cyPx * px, 0);
      tpMatSc(m, (wPx + infPx * 2) * px, (hPx + infPx * 2) * px, (dPx + infPx * 2) * px);
      return m;
    };
    rLegMat = buildLegBox(rLegJoint, -6, 4, 12, 4, 0);
    lLegMat = buildLegBox(lLegJoint, -6, 4, 12, 4, 0);

    // Waist-pivoted upper body (torso, head, shoulders & folded elytra)
    var upperM = new Float32Array(rootM);
    tpMatTr(upperM, 0, 12 * px, crouch ? (-1.5 * px) : 0);
    tpMatRY(upperM, kin.torsoRy);
    tpMatRX(upperM, kin.torsoRx);

    var headJoint = new Float32Array(upperM);
    tpMatTr(headJoint, 0, 12 * px, 0);
    tpMatRY(headJoint, kin.headYaw);
    tpMatRX(headJoint, -kin.headPitch - kin.torsoRx * 0.65);

    var rArmJoint = new Float32Array(upperM);
    tpMatTr(rArmJoint, -shoulderX, 10 * px, 0);
    tpMatRY(rArmJoint, kin.rArmRy);
    tpMatRX(rArmJoint, kin.rArmRx);
    tpMatRZ(rArmJoint, kin.rArmRz);

    var lArmJoint = new Float32Array(upperM);
    tpMatTr(lArmJoint, shoulderX, 10 * px, 0);
    tpMatRY(lArmJoint, kin.lArmRy);
    tpMatRX(lArmJoint, kin.lArmRx);
    tpMatRZ(lArmJoint, kin.lArmRz);

    rightArmMat = buildLegBox(rArmJoint, -4, armW, 12, 4, 0);
    leftArmMat = buildLegBox(lArmJoint, -4, armW, 12, 4, 0);

    var elytraSkin = (MC.SKINS && MC.SKINS.ELYTRA !== undefined) ? MC.SKINS.ELYTRA : 41;
    var elytraIdx = 0;

    for (var pi = 0; pi < parts.length; pi++) {
      var pt = parts[pi];
      if (!pt || !pt.uvBox) continue;
      var ub = pt.uvBox;
      var sl = typeof pt.skinLayer === 'number' ? pt.skinLayer : -1;
      var isArmor = (sl >= 4 && sl <= 6);

      if (ub[0] === 0 && ub[1] === 16 && ub[3] === 12) {
        // Right leg / leggings / boots
        if (isArmor) {
          var rOrigH = Math.hypot(pt.mat[4], pt.mat[5], pt.mat[6]);
          pt.mat = rOrigH < 0.48
            ? buildLegBox(rLegJoint, -9.5, 4, 5, 4, 0.85)
            : buildLegBox(rLegJoint, -12 * 0.38, 4, 12 * 0.72, 4, 0.55);
        } else {
          pt.mat = rLegMat;
        }
      } else if (ub[0] === 16 && ub[1] === 48 && ub[3] === 12) {
        // Left leg / leggings / boots
        if (isArmor) {
          var lOrigH = Math.hypot(pt.mat[4], pt.mat[5], pt.mat[6]);
          pt.mat = lOrigH < 0.48
            ? buildLegBox(lLegJoint, -9.5, 4, 5, 4, 0.85)
            : buildLegBox(lLegJoint, -12 * 0.38, 4, 12 * 0.72, 4, 0.55);
        } else {
          pt.mat = lLegMat;
        }
      } else if (ub[0] === 16 && ub[1] === 16 && ub[2] === 8 && ub[3] === 12) {
        // Torso / chestplate
        pt.mat = buildLegBox(upperM, 6, 8, 12, 4, isArmor ? 0.85 : 0);
      } else if (ub[0] === 16 && ub[1] === 24 && ub[2] === 8 && ub[3] === 4) {
        // Waist leggings band
        pt.mat = buildLegBox(upperM, 2, 8, 4, 4, 0.55);
      } else if (ub[0] === 0 && ub[1] === 0 && ub[2] === 8 && ub[3] === 8) {
        // Head / helmet
        pt.mat = buildLegBox(headJoint, 4, 8, 8, 8, isArmor ? 0.9 : 0);
      } else if (ub[0] === 32 && ub[1] === 0 && ub[2] === 8 && ub[3] === 8) {
        // Hat overlay
        pt.mat = buildLegBox(headJoint, 4, 8, 8, 8, 0.5);
      } else if (ub[0] === 40 && ub[1] === 16 && ub[3] === 12) {
        // Right arm / right chestplate sleeve
        pt.mat = isArmor ? buildLegBox(rArmJoint, -4, armW, 12, 4, 0.8) : rightArmMat;
      } else if (ub[0] === 32 && ub[1] === 48 && ub[3] === 12) {
        // Left arm / left chestplate sleeve
        pt.mat = isArmor ? buildLegBox(lArmJoint, -4, armW, 12, 4, 0.8) : leftArmMat;
      } else if (sl === elytraSkin) {
        // Folded Elytra wing mounted on upper back
        var eSide = (elytraIdx % 2 === 0) ? -1 : 1;
        elytraIdx++;
        var eSwing = Math.abs(Math.cos(kin.stridePhase) * kin.limbSwingAmount);
        var wRx = 0.22 + crouch * 0.34 + eSwing * 0.08;
        var wRy = 0.10;
        var wRz = 0.18 + crouch * 0.14 + Math.sin((timeSec || 0) * 2.2) * 0.02;
        var em = new Float32Array(upperM);
        tpMatTr(em, eSide * 1.5 * px, 11.5 * px, -2.5 * px);
        tpMatRY(em, eSide * wRy);
        tpMatRX(em, wRx);
        tpMatRZ(em, eSide * wRz);
        if (eSide < 0) {
          tpMatRY(em, Math.PI);
          tpMatTr(em, 4.5 * px, -9.5 * px, 1.0 * px);
        } else {
          tpMatTr(em, 4.5 * px, -9.5 * px, -1.0 * px);
        }
        tpMatSc(em, 10 * px, 20 * px, 2 * px);
        pt.mat = em;
      }
    }

    return {
      rightArmMat: rightArmMat,
      leftArmMat: leftArmMat,
      rLegMat: rLegMat,
      lLegMat: lLegMat,
      kinematics: kin
    };
  };

  // Compute left-arm shoulder pose for 3rd-person offhand item/shield and sync the left arm mesh in parts
  Renderer.prototype._applyThirdPersonOffhandArmPose = function (parts, playerObj, timeSec, isSlim) {
    var leftArmMat = null;
    if (parts) {
      for (var fi = 0; fi < parts.length; fi++) {
        var fp = parts[fi];
        if (fp && fp.uvBox && fp.uvBox[0] === 32 && fp.uvBox[1] === 48 && fp.uvBox[3] === 12 &&
            typeof fp.skinLayer === 'number' &&
            ((fp.skinLayer >= 0 && fp.skinLayer <= 3) || fp.skinLayer === this._customPlayerSkinLayer || fp.skinLayer >= 50)) {
          leftArmMat = fp.mat;
          break;
        }
      }
    }

    var offSlot = extractThirdPersonOffhandSlot(playerObj);
    if (!offSlot || !offSlot.id) return leftArmMat;

    var kin = computePlayerLimbKinematics(playerObj, timeSec);
    if (kin.swimming || kin.gliding || kin.riding) return leftArmMat;
    if (clamp(playerObj.bowCharge || 0, 0, 1) > 0) return leftArmMat;

    var s = 0.9375;
    var px = 1.0 / 16.0;
    var armW = isSlim ? 3 : 4;
    var shoulderX = (4 + armW * 0.5) * px;
    var crouch = kin.crouching ? 1 : 0;
    var rootDrop = crouch ? (-2.0 * px) : 0;

    var baseM = tpMatIdent();
    tpMatTr(baseM, playerObj.x || 0, (playerObj.y || 0) + kin.bodyBounce, playerObj.z || 0);
    tpMatRY(baseM, Math.PI - kin.bodyYaw);
    tpMatSc(baseM, s, s, s);
    if (rootDrop) tpMatTr(baseM, 0, rootDrop, 0);
    tpMatTr(baseM, 0, 12 * px, crouch ? (-1.5 * px) : 0);
    tpMatRY(baseM, kin.torsoRy);
    tpMatRX(baseM, kin.torsoRx);
    tpMatTr(baseM, shoulderX, 10 * px, 0);
    tpMatRY(baseM, kin.lArmRy);
    tpMatRX(baseM, kin.lArmRx);
    tpMatRZ(baseM, kin.lArmRz);

    var newArmMat = new Float32Array(baseM);
    tpMatTr(newArmMat, 0, -4 * px, 0);
    tpMatSc(newArmMat, armW * px, 12 * px, 4 * px);

    if (parts) {
      for (var pi = 0; pi < parts.length; pi++) {
        var pt = parts[pi];
        if (!pt || !pt.uvBox || pt.uvBox[0] !== 32 || pt.uvBox[1] !== 48 || pt.uvBox[3] !== 12) continue;
        if (typeof pt.skinLayer === 'number' && pt.skinLayer >= 4 && pt.skinLayer <= 6) {
          var armorM = new Float32Array(baseM);
          tpMatTr(armorM, 0, -4 * px, 0);
          tpMatSc(armorM, (armW + 1.6) * px, 13.6 * px, 5.6 * px);
          pt.mat = armorM;
        } else {
          pt.mat = newArmMat;
        }
      }
    }
    return newArmMat;
  };

  // Build 3rd-person left-hand offhand item parts (Shield with blocking raise, Torch, Block, Item)
  Renderer.prototype._buildThirdPersonOffhandParts = function (playerObj, timeSec, lightPair, isSlim, leftArmMat) {
    if (!playerObj) return [];
    var offSlot = extractThirdPersonOffhandSlot(playerObj);
    if (!offSlot || !offSlot.id) return [];

    var id = offSlot.id;
    var shieldId = (MC.ITEMS && MC.ITEMS.SHIELD !== undefined) ? MC.ITEMS.SHIELD : 187;
    var isShield = (id === shieldId);
    var blockingOff = !!(isShield && playerObj.isBlocking && playerObj.blockingHand !== 'main');

    var fistFrame = null;
    if (leftArmMat) {
      fistFrame = buildThirdPersonFistFrame(leftArmMat);
    } else {
      var kinOff = computePlayerLimbKinematics(playerObj, timeSec);
      var s = 0.9375;
      var px = 1.0 / 16.0;
      var armW = isSlim ? 3 : 4;
      var shoulderX = (4 + armW * 0.5) * px;
      var crouch = (kinOff.crouching && !kinOff.riding) ? 1 : 0;
      var rootDrop = crouch ? (-2.0 * px) : 0;

      var armM = tpMatIdent();
      tpMatTr(armM, playerObj.x || 0, (playerObj.y || 0) + (kinOff.riding ? 0.18 : kinOff.bodyBounce), playerObj.z || 0);
      tpMatRY(armM, Math.PI - kinOff.bodyYaw);
      tpMatSc(armM, s, s, s);
      if (rootDrop) tpMatTr(armM, 0, rootDrop, 0);
      tpMatTr(armM, 0, 12 * px, crouch ? (-1.5 * px) : 0);
      tpMatRY(armM, kinOff.torsoRy);
      tpMatRX(armM, kinOff.torsoRx);
      tpMatTr(armM, shoulderX, 10 * px, 0);
      tpMatRY(armM, kinOff.lArmRy);
      tpMatRX(armM, kinOff.lArmRx);
      tpMatRZ(armM, kinOff.lArmRz);
      tpMatTr(armM, 0, -4 * px, 0);
      tpMatSc(armM, armW * px, 12 * px, 4 * px);
      fistFrame = buildThirdPersonFistFrame(armM);
    }

    return buildThirdPersonHandItemParts(offSlot, fistFrame, -1, lightPair, blockingOff);
  };

  Renderer.prototype._renderHeldHand = function (heldItem, aspect, atmo, bowCharge, timeSec, player, skinName) {
    var gl = this.gl;
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    mat4Perspective(this._handProj, (68 * Math.PI) / 180, aspect, 0.03, 10.0);

    var id = heldItem && heldItem.id ? heldItem.id : 0;
    var isInvisible = hasPlayerEffect(player, 'invisibility');
    if (id === 0 && isInvisible) {
      return;
    }
    var nvVal = this._nightVision || 0.0;
    var swing = heldItem && typeof heldItem.swingProgress === 'number' ? clamp(heldItem.swingProgress, 0, 1) : 0;
    if (swing === 0 && player && typeof player.attackAnim === 'number') swing = clamp(player.attackAnim, 0, 1);
    var viewBobOn = this._lastViewBobEnabled !== false && !(player && player.viewBobbing === false);
    var landDip = (player && typeof player.landDip === 'number') ? player.landDip : (heldItem && typeof heldItem.landDip === 'number' ? heldItem.landDip : 0);
    var bobX = viewBobOn
      ? (heldItem && typeof heldItem.handBobX === 'number'
        ? heldItem.handBobX
        : (player && typeof player.handBobX === 'number'
          ? player.handBobX
          : (heldItem && typeof heldItem.bobX === 'number' ? heldItem.bobX : 0)))
      : 0;
    var bobY = viewBobOn
      ? (heldItem && typeof heldItem.handBobY === 'number'
        ? heldItem.handBobY
        : (player && typeof player.handBobY === 'number'
          ? player.handBobY
          : (heldItem && typeof heldItem.bobY === 'number' ? heldItem.bobY : 0)))
      : (landDip * 4.5);
    var equipBob = (heldItem && typeof heldItem.equipBob === 'number')
      ? heldItem.equipBob
      : (player && typeof player.equipBob === 'number' ? player.equipBob : 0);
    var light = heldItem && typeof heldItem.light === 'number' ? heldItem.light : 240;
    var charge = clamp(typeof bowCharge === 'number' ? bowCharge : (player && player.bowCharge ? player.bowCharge : 0), 0, 1);
    var eatingTimer = (heldItem && typeof heldItem.eatingTimer === 'number')
      ? heldItem.eatingTimer
      : (player && typeof player.eatingTimer === 'number' ? player.eatingTimer : 0);
    var isEating = eatingTimer > 0.001;
    var isBlocking = !!(
      (heldItem && heldItem.blocking) ||
      (player && player.isBlocking)
    );
    var hasGlint = !!(
      (heldItem && (heldItem.glint || heldItem.enchanted)) ||
      (heldItem && heldItem.enchants && Object.keys(heldItem.enchants).length > 0)
    );

    var swingSin = Math.sin(swing * Math.PI);
    var swingSqrt = Math.sin(Math.sqrt(swing) * Math.PI);
    var equipDrop = equipBob * 0.36;

    // Optional first-person arm rig from MC.Models when bare-handed (or when rig supplies skinned arm)
    if (id === 0) {
      if (MC.Models && typeof MC.Models.buildFirstPersonRig === 'function' && this.skinAtlas) {
        var fpPlayer;
        if (player) {
          var canBareBob = viewBobOn && player.onGround !== false && !player.flying;
          var syncedPhase = typeof player.bobPhase === 'number'
            ? (player.bobPhase - Math.PI * 0.5)
            : (typeof player.walkPhase === 'number' ? (player.walkPhase - Math.PI * 0.5) : 0);
          var bareSpeedScale = canBareBob ? (typeof player.walkAmp === 'number' ? player.walkAmp * 4.5 : Math.hypot(player.vx || 0, player.vz || 0)) : 0;
          fpPlayer = Object.assign({}, player, {
            bobPhase: syncedPhase,
            vx: bareSpeedScale,
            vz: 0
          });
        } else {
          var replayBobOn = state.viewBobbing !== false;
          var replayBobPhase = (typeof state.walkPhase === 'number' && isFinite(state.walkPhase))
            ? (state.walkPhase - Math.PI * 0.5)
            : 0;
          var replayMoveSpd = replayBobOn && typeof state.walkAmp === 'number' ? state.walkAmp * 4.5 : 0;
          fpPlayer = {
            swingProgress: swing,
            attackAnim: swing,
            equipBob: equipBob,
            bobPhase: replayBobPhase,
            vx: replayMoveSpd,
            vz: 0
          };
        }
        var activeArmModel = (player && player.armModel) ||
          (MC.SkinStudio && typeof MC.SkinStudio.getArmModel === 'function' ? MC.SkinStudio.getArmModel() : 'classic');
        var rigSkinKey = activeArmModel === 'slim' ? 'alex' : (skinName || 'steve');
        var rig = MC.Models.buildFirstPersonRig(fpPlayer, timeSec || 0, rigSkinKey);
        if (rig && rig.armParts && rig.armParts.length > 0) {
          var armLt = {
            skyLightCol: atmo.skyLightCol,
            ambientCol: atmo.ambientCol,
            blockFlicker: atmo.blockFlicker,
            nightVision: nvVal,
            camPos: [0, 0, 0],
            fogCol: atmo.fogCol,
            fogStart: 1000.0,
            fogEnd: 2000.0
          };
          var lpArm = [(light >> 4) & 15, light & 15];
          var bareLandShift = landDip * 0.42;
          for (var ai = 0; ai < rig.armParts.length; ai++) {
            if (!rig.armParts[ai].light) rig.armParts[ai].light = lpArm;
            if (bareLandShift && rig.armParts[ai].mat) {
              rig.armParts[ai].mat[13] += bareLandShift;
            }
          }
          if (this._hasCustomPlayerSkin) {
            this._remapPlayerSkinParts(rig.armParts, this._customPlayerSkinLayer);
            this._appendSkinOverlayParts(rig.armParts, this._customPlayerSkinPixels, this._customPlayerSkinLayer);
          }
          this.renderModelParts(rig.armParts, this._handProj, armLt, false, timeSec || 0, null);
          return;
        }
      }

      // Bare blocky right arm (skinned via skinAtlas when loaded, fallback tan otherwise)
      var armPos = [
        0.58 + bobX * 0.08 - swingSqrt * 0.28,
        -0.56 - equipDrop + bobY * 0.08 + swingSin * 0.14 - swingSqrt * 0.08,
        -0.88 - swingSin * 0.24
      ];
      mat4BoxModel(
        this._model,
        armPos,
        [0.24, 0.24, 0.72],
        0.34 - swingSqrt * 0.85,
        -0.42 + swingSin * 0.52,
        0.22 - swingSqrt * 0.35,
        null
      );

      if (this.skinAtlas && MC.SKINS) {
        var skKey = String(skinName || 'steve').toUpperCase();
        var skinIdx = this._hasCustomPlayerSkin
          ? this._customPlayerSkinLayer
          : ((MC.SKINS[skKey] !== undefined) ? MC.SKINS[skKey] : MC.SKINS.STEVE);
        var armModel = new Float32Array(this._model);
        this.renderModelParts([{
          mat: armModel,
          skinLayer: skinIdx,
          uvBox: [40, 16, skKey === 'ALEX' ? 3 : 4, 12, 4],
          tint: [1, 1, 1, 1],
          light: [(light >> 4) & 15, light & 15]
        }], this._handProj, {
          skyLightCol: atmo.skyLightCol,
          ambientCol: atmo.ambientCol,
          blockFlicker: atmo.blockFlicker,
          nightVision: nvVal,
          camPos: [0, 0, 0],
          fogCol: atmo.fogCol,
          fogStart: 1000,
          fogEnd: 2000
        }, false, timeSec || 0, null);
        return;
      }

      mat4Multiply(this._mvp, this._handProj, this._model);
      var bp = this.boxProg;
      var u = bp.u;
      gl.useProgram(bp.program);
      gl.bindVertexArray(this.unitCube.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
      gl.uniform1i(u.uTexArray, 0);
      gl.uniformMatrix4fv(u.uModel, false, this._model);
      gl.uniformMatrix4fv(u.uMVP, false, this._mvp);
      gl.uniform4f(u.uFaceLayersA, 63, 63, 63, 63);
      gl.uniform2f(u.uFaceLayersB, 63, 63);
      gl.uniform4f(u.uColor, 0.84, 0.65, 0.50, 1.0);
      gl.uniform3fv(u.uSkyLightCol, atmo.skyLightCol);
      gl.uniform3fv(u.uAmbientCol, atmo.ambientCol);
      gl.uniform1f(u.uLight, light);
      gl.uniform1f(u.uBlockFlicker, atmo.blockFlicker);
      gl.uniform1f(u.uNightVision, nvVal);
      gl.uniform1f(u.uFlash, 0.0);
      gl.uniform1f(u.uIsCrack, 0.0);
      gl.uniform1f(u.uSharpTex, 1.0);
      gl.uniform1f(u.uApplyFog, 0.0);
      gl.uniform1f(u.uTime, timeSec || 0.0);
      gl.uniform3fv(u.uDynLightPos, this._activeDynLightPos);
      gl.uniform3fv(u.uDynLightColor, this._activeDynLightColor);
      gl.uniform1f(u.uDynLightRadius, 0.0);
      gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
      return;
    }

    // Held 3D Shield in Main Hand (with smooth blocking raise stance & gripping right arm)
    var shieldId = (MC.ITEMS && MC.ITEMS.SHIELD !== undefined) ? MC.ITEMS.SHIELD : 187;
    if (id === shieldId) {
      var mainBlkMix = (player && player.combatPolish && typeof player.combatPolish.shieldRaise === 'number')
        ? clamp(player.combatPolish.shieldRaise, 0, 1)
        : (isBlocking ? 1.0 : 0.0);
      this._renderFirstPersonShield(1, mainBlkMix, swing, bobX, bobY, equipDrop, light, hasGlint, atmo, timeSec, player, skinName);
      return;
    }

    var armInfo = this._resolveFirstPersonArmInfo(player, skinName);
    var bowId = (MC.ITEMS && MC.ITEMS.BOW !== undefined) ? MC.ITEMS.BOW : 136;
    var isBow = (id === bowId);
    var bowPull = isBow ? charge : 0.0;
    var fpOpts = {
      side: 1,
      swing: swing,
      bobX: bobX,
      bobY: bobY,
      equipDrop: equipDrop,
      bowPull: bowPull,
      timeSec: timeSec || 0,
      isEating: isEating,
      blkMix: (isBlocking && (!player || player.blockingHand === 'main')) ? 1.0 : 0.0,
      isSlim: armInfo.isSlim
    };
    var xform = computeFirstPersonItemTransform(id, fpOpts);
    mat4BoxModel(
      this._model,
      xform.pos,
      xform.size,
      xform.rotX,
      xform.rotY,
      xform.rotZ,
      xform.pivot
    );
    var itemMat = new Float32Array(this._model);

    fpOpts.xform = xform;
    fpOpts.itemMat = itemMat;
    var armTransform = computeFirstPersonArmTransform(id, fpOpts);
    this._renderFirstPersonArm(armTransform, 1, light, atmo, timeSec, player, skinName);

    var isBlockCube = isBlockId(id) && !MC.Textures.isSpriteBlock(id);
    if (isBlockCube) {
      // Held 3D block cube cradled in player's right hand (with crisp mip-0 texelFetch + nearest sampler)
      var faces = MC.Textures.getBlockFaceLayers(id);
      mat4Multiply(this._mvp, this._handProj, itemMat);

      var bp2 = this.boxProg;
      var u2 = bp2.u;
      gl.useProgram(bp2.program);
      gl.bindVertexArray(this.unitCube.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
      if (this.sharpSampler && gl.bindSampler) gl.bindSampler(0, this.sharpSampler);
      gl.uniform1i(u2.uTexArray, 0);
      gl.uniformMatrix4fv(u2.uModel, false, itemMat);
      gl.uniformMatrix4fv(u2.uMVP, false, this._mvp);
      gl.uniform4f(u2.uFaceLayersA, faces[0], faces[1], faces[2], faces[3]);
      gl.uniform2f(u2.uFaceLayersB, faces[4], faces[5]);
      gl.uniform4f(u2.uColor, 1.0, 1.0, 1.0, 1.0);
      gl.uniform3fv(u2.uSkyLightCol, atmo.skyLightCol);
      gl.uniform3fv(u2.uAmbientCol, atmo.ambientCol);
      gl.uniform1f(u2.uLight, light);
      gl.uniform1f(u2.uBlockFlicker, atmo.blockFlicker);
      gl.uniform1f(u2.uNightVision, nvVal);
      gl.uniform1f(u2.uFlash, 0.0);
      gl.uniform1f(u2.uIsCrack, 0.0);
      gl.uniform1f(u2.uSharpTex, 1.0);
      gl.uniform1f(u2.uApplyFog, 0.0);
      gl.uniform1f(u2.uTime, timeSec || 0.0);
      gl.uniform3fv(u2.uDynLightPos, this._activeDynLightPos);
      gl.uniform3fv(u2.uDynLightColor, this._activeDynLightColor);
      gl.uniform1f(u2.uDynLightRadius, 0.0);

      // Enable blending for held translucent blocks (glass/ice/water/portal/glass pane)
      var blkInfo = (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') ? MC.Registry.getBlockInfo(id) : null;
      if (id === 10 || id === 12 || id === 33 || id === 46 || id === 62 || id === 95 || (blkInfo && blkInfo.translucent)) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
      gl.disable(gl.BLEND);
      if (this.sharpSampler && gl.bindSampler) gl.bindSampler(0, null);
      gl.bindVertexArray(null);
      return;
    }

    // Held extruded 3D pixel-art item / tool / torch / bow / food / flora gripped in right hand
    var itemMesh = this._getItemMesh(id);
    if (!itemMesh || itemMesh.count === 0) return;

    mat4Multiply(this._mvp, this._handProj, itemMat);

    var ip = this.itemProg;
    var ui = ip.u;
    gl.useProgram(ip.program);
    gl.bindVertexArray(itemMesh.vao);
    gl.uniformMatrix4fv(ui.uModel, false, itemMat);
    gl.uniformMatrix4fv(ui.uMVP, false, this._mvp);
    gl.uniform3fv(ui.uSkyLightCol, atmo.skyLightCol);
    gl.uniform3fv(ui.uAmbientCol, atmo.ambientCol);
    gl.uniform1f(ui.uLight, light);
    gl.uniform1f(ui.uBlockFlicker, atmo.blockFlicker);
    gl.uniform1f(ui.uNightVision, nvVal);
    var emissive = (id === 32 || id === 46 || id === 54 || id === 67 || id === 75 || id === 88 || id === 91 || id === 92 || id === 99 || id === 169 || id === 170 || id === 171 || id === 206 || id === 320) ? 1.0 : 0.0;
    gl.uniform1f(ui.uEmissive, emissive);
    gl.uniform1f(ui.uGlint, hasGlint ? 1.0 : 0.0);
    gl.uniform1f(ui.uTime, timeSec || 0);
    gl.drawElements(gl.TRIANGLES, itemMesh.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  };

  Renderer.prototype.render = function (state) {
    if (!state) return;
    var gl = this.gl;
    var w = this.canvas.width;
    var h = this.canvas.height;
    if (w <= 0 || h <= 0) return;
    this._lastRenderState = state;
    var aspect = w / h;

    var eyePos = state.camPos || [0, 70, 0];
    var yaw = state.yaw || 0;
    var pitch = state.pitch || 0;
    var timeSec = state.timeSec || 0;
    var renderDist = state.renderDist || (MC.CONST ? MC.CONST.DEFAULT_RENDER_DIST : 6);
    var settings = state.settings || {};
    var showClouds = settings.clouds !== false;
    var smoothLighting = settings.smoothLighting !== false;
    var cameraMode = (state.player && typeof state.player.cameraMode === 'number')
      ? state.player.cameraMode
      : (typeof state.cameraMode === 'number' ? state.cameraMode : 0);
    var skinName = state.playerSkin || settings.playerSkin || (state.player && state.player.skin) || 'steve';

    // Dynamic Minecraft camera feel: sprint FOV kick, bow draw zoom, portal wobble & damage roll tilt
    var dt = this._lastRenderTimeSec === null
      ? null
      : clamp(timeSec - this._lastRenderTimeSec, 0.0, 0.1);
    this._lastRenderTimeSec = timeSec;

    var baseFov = state.fovDeg || 70;
    var bowCharge = clamp(typeof state.bowCharge === 'number' ? state.bowCharge : 0, 0, 1);
    var portalAlpha = clamp(typeof state.portalAlpha === 'number' ? state.portalAlpha : 0, 0, 1);
    var damageTilt = typeof state.damageTilt === 'number' ? state.damageTilt : 0;
    var combatPolish = state.player && state.player.combatPolish ? state.player.combatPolish : null;

    var effectiveBaseFov = (combatPolish && typeof combatPolish.getEffectiveFov === 'function')
      ? combatPolish.getEffectiveFov(baseFov)
      : baseFov;
    var targetFovOffset = (state.sprinting ? SPRINT_FOV_BOOST_DEG : 0.0) - (combatPolish ? 0.0 : (14.0 * bowCharge));
    if (dt === null || dt <= 0) {
      this._fovOffset = targetFovOffset;
    } else {
      var blend = 1.0 - Math.exp(-10.0 * dt);
      this._fovOffset += (targetFovOffset - this._fovOffset) * blend;
    }

    // Smooth Night Vision status effect shader boost (with authentic <10s expiration flicker)
    var targetNV = 0.0;
    if (typeof state.nightVision === 'number') {
      targetNV = clamp(state.nightVision, 0.0, 1.0);
    } else if (hasPlayerEffect(state.player, 'night_vision')) {
      targetNV = 1.0;
      var nvEff = state.player && state.player.effects && state.player.effects.night_vision;
      if (nvEff && typeof nvEff.duration === 'number' && nvEff.duration > 0 && nvEff.duration < 10.0) {
        targetNV = 0.62 + 0.38 * Math.sin(timeSec * 12.0);
      }
    }
    if (dt === null || dt <= 0) {
      this._nightVision = targetNV;
    } else {
      var nvBlend = 1.0 - Math.exp(-8.0 * dt);
      this._nightVision += (targetNV - this._nightVision) * nvBlend;
    }

    // F5 / V 3-mode camera (0: FP, 1: 3P Back w/ raycast clamp, 2: 3P Front w/ raycast clamp)
    var solvedCam = computeThirdPersonCamera(eyePos, yaw, pitch, cameraMode, state.world);
    var camFeel = computeFirstPersonCameraFeel(state, solvedCam, this._fovOffset);
    this._lastViewBobEnabled = camFeel.viewBobEnabled;
    var fovDeg = camFeel.fovDeg;
    var fovRad = (fovDeg * Math.PI) / 180;
    var camPos = camFeel.camPos;
    var forward = camFeel.forward;
    var right = camFeel.right;
    var up = camFeel.up;

    // Apply directional ±6° camera roll on damage hits (MC.CombatPolish) + walking micro-roll + Nether Portal sway
    var damageRollRad = 0.0;
    if (combatPolish && typeof combatPolish.getDamageCameraState === 'function') {
      var camDmg = combatPolish.getDamageCameraState();
      if (camDmg && typeof camDmg.tiltRad === 'number') {
        damageRollRad = camDmg.tiltRad;
      }
    } else if (Math.abs(damageTilt) > 1e-5) {
      damageRollRad = 0.20 * Math.tanh(damageTilt * 1.4);
    }
    var rollRad = damageRollRad
      + camFeel.bobRoll
      + (portalAlpha > 0.001 ? Math.cos(timeSec * 2.7) * 0.035 * portalAlpha : 0.0);
    if (Math.abs(rollRad) > 1e-5) {
      var cr = Math.cos(rollRad), sr = Math.sin(rollRad);
      var r0 = right[0], r1 = right[1], r2 = right[2];
      var u0 = up[0], u1 = up[1], u2 = up[2];
      right = [r0 * cr + u0 * sr, r1 * cr + u1 * sr, r2 * cr + u2 * sr];
      up    = [u0 * cr - r0 * sr, u1 * cr - r1 * sr, u2 * cr - r2 * sr];
    }

    var farPlane = Math.max(320.0, renderDist * 16.0 + 220.0);
    mat4Perspective(this._proj, fovRad, aspect, 0.08, farPlane);
    mat4ViewFromBasis(this._view, camPos, right, up, forward);
    mat4Multiply(this._viewProj, this._proj, this._view);
    if (this._frustumCuller) {
      this._frustumCuller.extractFromViewProj(this._viewProj);
    } else {
      extractFrustumPlanes(this._frustum, this._viewProj);
    }

    var atmo = this._computeAtmosphere(state);
    var gfxCfg = this._graphicsConfig || this._resolveGraphicsConfig('medium');

    // Resolve Warden Darkness effect (explicit setDarknessStrength(), state.darknessStrength, or player effect)
    var darkness = 0.0;
    if (this._darknessManual) {
      darkness = this._darknessStrength;
    } else if (typeof state.darknessStrength === 'number') {
      darkness = clamp(state.darknessStrength, 0.0, 1.0);
      this._darknessStrength = darkness;
    } else if (state.player && typeof state.player.darknessStrength === 'number' && state.player.darknessStrength > 0.001) {
      darkness = clamp(state.player.darknessStrength, 0.0, 1.0);
      this._darknessStrength = darkness;
    } else if (hasPlayerEffect(state.player, 'darkness')) {
      darkness = 1.0;
      var dkEff = state.player && state.player.effects && state.player.effects.darkness;
      if (dkEff && typeof dkEff.duration === 'number' && dkEff.duration > 0 && dkEff.duration < 2.0) {
        darkness = clamp(dkEff.duration * 0.5, 0.0, 1.0);
      }
      this._darknessStrength = darkness;
    } else {
      this._darknessStrength = 0.0;
    }

    if (darkness > 0.001) {
      var darkPulseWave = 0.5 + 0.5 * Math.sin(timeSec * 1.35);
      var darkContract = darkness * (0.55 + 0.45 * darkPulseWave);
      var deepDarkCol = [0.018, 0.012, 0.032];
      atmo.fogCol = mix3(atmo.fogCol, deepDarkCol, clamp(darkness * 0.92, 0.0, 1.0));
      atmo.zenith = mix3(atmo.zenith, [0.012, 0.008, 0.024], clamp(darkness * 0.88, 0.0, 1.0));
      atmo.horizon = mix3(atmo.horizon, deepDarkCol, clamp(darkness * 0.92, 0.0, 1.0));
      atmo.groundCol = mix3(atmo.groundCol, [0.010, 0.006, 0.020], clamp(darkness * 0.92, 0.0, 1.0));
      var targetFogStart = mix(6.0, 1.8, darkPulseWave);
      var targetFogEnd = mix(17.0, 7.5, darkPulseWave);
      atmo.fogStart = mix(atmo.fogStart, Math.min(atmo.fogStart, targetFogStart), darkContract);
      atmo.fogEnd = mix(atmo.fogEnd, Math.min(atmo.fogEnd, targetFogEnd), darkContract);
      var dimFactor = 1.0 - darkContract * 0.45;
      atmo.skyLightCol = [
        atmo.skyLightCol[0] * dimFactor,
        atmo.skyLightCol[1] * dimFactor,
        atmo.skyLightCol[2] * dimFactor
      ];
      atmo.ambientCol = [
        atmo.ambientCol[0] * (1.0 - darkContract * 0.55),
        atmo.ambientCol[1] * (1.0 - darkContract * 0.55),
        atmo.ambientCol[2] * (1.0 - darkContract * 0.40)
      ];
    }

    // Resolve active Handheld Dynamic Light (gated by graphics preset dynamicLight)
    this._activeDynLightRadius = 0.0;
    if (gfxCfg.dynamicLight) {
      if (this._dynLightManual) {
        this._activeDynLightPos[0] = this._dynLightPos[0];
        this._activeDynLightPos[1] = this._dynLightPos[1];
        this._activeDynLightPos[2] = this._dynLightPos[2];
        this._activeDynLightColor[0] = this._dynLightColor[0];
        this._activeDynLightColor[1] = this._dynLightColor[1];
        this._activeDynLightColor[2] = this._dynLightColor[2];
        this._activeDynLightRadius = this._dynLightRadius;
      } else if (state.dynamicLight && state.dynamicLight.radius > 0) {
        var dl = state.dynamicLight;
        var dlPos = dl.pos || [dl.x || 0, dl.y || 0, dl.z || 0];
        var dlCol = dl.color || [dl.r || 1, dl.g || 0.8, dl.b || 0.5];
        this._activeDynLightPos[0] = dlPos[0];
        this._activeDynLightPos[1] = dlPos[1];
        this._activeDynLightPos[2] = dlPos[2];
        this._activeDynLightColor[0] = dlCol[0];
        this._activeDynLightColor[1] = dlCol[1];
        this._activeDynLightColor[2] = dlCol[2];
        this._activeDynLightRadius = dl.radius;
      } else if (MC.Graphics && typeof MC.Graphics.getHeldLightInfo === 'function' && state.heldItem && state.heldItem.id) {
        var heldInfo = MC.Graphics.getHeldLightInfo(state.heldItem.id);
        if (heldInfo && heldInfo.radius > 0) {
          this._activeDynLightPos[0] = eyePos[0] + forward[0] * 0.45 + right[0] * 0.25 - up[0] * 0.14;
          this._activeDynLightPos[1] = eyePos[1] + forward[1] * 0.45 + right[1] * 0.25 - up[1] * 0.14;
          this._activeDynLightPos[2] = eyePos[2] + forward[2] * 0.45 + right[2] * 0.25 - up[2] * 0.14;
          this._activeDynLightColor[0] = heldInfo.r;
          this._activeDynLightColor[1] = heldInfo.g;
          this._activeDynLightColor[2] = heldInfo.b;
          this._activeDynLightRadius = heldInfo.radius;
        }
      }
    }

    // Resolve water surface height for underwater caustics (SEA_LEVEL + 0.88, or probed lake surface when submerged)
    var seaLevel = (MC.CONST && typeof MC.CONST.SEA_LEVEL === 'number') ? MC.CONST.SEA_LEVEL : 44;
    var waterLevel = seaLevel + 0.88;
    if (atmo.underwater === 1 && state.world && typeof state.world.getBlock === 'function') {
      var Bw = MC.BLOCKS || {};
      var WATER_ID = Bw.WATER !== undefined ? Bw.WATER : 12;
      var wbx = Math.floor(camPos[0]);
      var wby = Math.floor(camPos[1]);
      var wbz = Math.floor(camPos[2]);
      var topWaterY = wby;
      for (var wk = 0; wk <= 16; wk++) {
        if (state.world.getBlock(wbx, wby + wk, wbz) === WATER_ID) {
          topWaterY = wby + wk;
        } else if (wk > 0) {
          break;
        }
      }
      waterLevel = Math.max(waterLevel, topWaterY + 0.88);
    }
    var waterCausticsEnabled = (!atmo.isNether && !atmo.isEnd && atmo.underwater !== 2 && gfxCfg.waterCaustics) ? 1.0 : 0.0;

    this._lastLighting = {
      skyLightCol: atmo.skyLightCol,
      ambientCol: atmo.ambientCol,
      blockFlicker: atmo.blockFlicker,
      nightVision: this._nightVision,
      timeSec: timeSec,
      camPos: camPos,
      fogCol: atmo.fogCol,
      fogStart: atmo.fogStart,
      fogEnd: atmo.fogEnd,
      dynLightPos: this._activeDynLightPos,
      dynLightColor: this._activeDynLightColor,
      dynLightRadius: this._activeDynLightRadius
    };

    var activeDim = state.dimension || (state.world && state.world.dimension) || 'overworld';
    var remotePlayers = Array.isArray(state.remotePlayers)
      ? state.remotePlayers
      : ((MC.Multiplayer && typeof MC.Multiplayer.getRemotePlayers === 'function')
        ? MC.Multiplayer.getRemotePlayers(activeDim)
        : null);

    gl.viewport(0, 0, w, h);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // ===================================================================
    // PASS 1: Sky Dome + Sun + Moon + Stars (or Nether / The End Void)
    var hasAtmoSky = !!(MC.Atmosphere && typeof MC.Atmosphere.renderSkyAndClouds === 'function');
    var useAtmoCelestials = hasAtmoSky && !atmo.isNether && !atmo.isEnd && atmo.underwater === 0;

    // ===================================================================
    // PASS 1: Sky Dome (gradient + horizon glow; celestials disabled when MC.Atmosphere draws them)
    // ===================================================================
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    {
      var spg = this.skyProg;
      var su = spg.u;
      gl.useProgram(spg.program);
      gl.bindVertexArray(this.emptyVAO);
      gl.uniform3fv(su.uCamForward, forward);
      gl.uniform3fv(su.uCamRight, right);
      gl.uniform3fv(su.uCamUp, up);
      gl.uniform1f(su.uTanHalfFov, Math.tan(fovRad * 0.5));
      gl.uniform1f(su.uAspect, aspect);
      gl.uniform3fv(su.uSunDir, atmo.sunDir);
      gl.uniform3fv(su.uZenithCol, atmo.zenith);
      gl.uniform3fv(su.uHorizonCol, atmo.horizon);
      gl.uniform3fv(su.uGroundCol, atmo.groundCol);
      gl.uniform3fv(su.uFogCol, atmo.fogCol);
      gl.uniform1f(su.uTime, timeSec);
      gl.uniform1f(su.uDayFactor, atmo.dayFactor);
      gl.uniform1f(su.uTwilight, atmo.twilight);
      gl.uniform1f(su.uRain, atmo.rain);
      gl.uniform1f(su.uUnderwater, atmo.underwater > 0 ? 1.0 : 0.0);
      gl.uniform1f(su.uIsNether, atmo.isNether ? 1.0 : 0.0);
      gl.uniform1f(su.uIsEnd, atmo.isEnd ? 1.0 : 0.0);
      if (su.uDrawCelestials !== undefined && su.uDrawCelestials !== null) {
        gl.uniform1f(su.uDrawCelestials, useAtmoCelestials ? 0.0 : 1.0);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    // ===================================================================
    // PASS 2: Volumetric 3D Blocky Clouds & Single Celestial Pass (Overworld only)
    // ===================================================================
    var drawClouds = function (self) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      var cp2 = self.cloudProg;
      var cu = cp2.u;
      var period = self.cloudsGeo.tilePeriod;
      var drift = timeSec * 1.45;
      var offX = Math.round((camPos[0] + drift) / period) * period - drift;
      var offZ = Math.round(camPos[2] / period) * period;

      gl.useProgram(cp2.program);
      gl.bindVertexArray(self.cloudsGeo.vao);
      gl.uniformMatrix4fv(cu.uViewProj, false, self._viewProj);
      gl.uniform3f(cu.uCloudOffset, offX, 112.0, offZ);
      gl.uniform3fv(cu.uCamPos, camPos);
      gl.uniform3fv(cu.uCloudCol, atmo.cloudCol);
      gl.uniform3fv(cu.uFogCol, atmo.fogCol);
      gl.uniform1f(cu.uFogStart, atmo.fogStart);
      gl.uniform1f(cu.uFogEnd, atmo.fogEnd);
      gl.uniform1f(cu.uCloudAlpha, 0.84);
      gl.drawElements(gl.TRIANGLES, self.cloudsGeo.count, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    };

    var cloudsEnabled = !atmo.isNether && !atmo.isEnd && showClouds && atmo.underwater === 0;
    var cloudsDeferred = !hasAtmoSky && cloudsEnabled && camPos[1] >= 114.0;
    if (useAtmoCelestials) {
      MC.Atmosphere.renderSkyAndClouds(
        gl,
        this._viewProj,
        typeof state.dayTime === 'number' ? state.dayTime : 0.25,
        typeof state.dayCount === 'number' ? state.dayCount : 1,
        camPos,
        atmo.rain,
        timeSec,
        { drawClouds: !!showClouds }
      );
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindVertexArray(null);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    } else if (cloudsEnabled && !cloudsDeferred) {
      drawClouds(this);
    }

    // Gather frustum-visible chunks and sort front-to-back (zero-alloc via MC.PerfHighFPS)
    var camX = camPos[0], camZ = camPos[2];
    var visibleItems;
    var visibleCount = 0;
    if (this._chunkSorter && this._frustumCuller) {
      var enableFrustum = !(MC.PerfHighFPS && typeof MC.PerfHighFPS.getSettings === 'function' && MC.PerfHighFPS.getSettings().frustumCulling === false);
      var chunkStats = this._chunkSorter.collectAndSort(
        this.chunks, camX, camZ, this._frustumCuller, enableFrustum, 256
      );
      visibleItems = this._chunkSorter.items;
      visibleCount = this._chunkSorter.count;
      this.lastChunkStats.visible = chunkStats.visible;
      this.lastChunkStats.culled = chunkStats.culled;
      this.lastChunkStats.total = chunkStats.total;
    } else {
      var visFallback = [];
      var totalChunks = 0;
      this.chunks.forEach(function (ch) {
        totalChunks++;
        if (!isChunkInFrustum(this._frustum, ch.minX, ch.minZ)) return;
        var dx = ch.centerX - camX;
        var dz = ch.centerZ - camZ;
        visFallback.push({ ch: ch, distSq: dx * dx + dz * dz });
      }, this);
      visFallback.sort(function (a, b) { return a.distSq - b.distSq; });
      visibleItems = visFallback.map(function (entry) { return entry.ch; });
      visibleCount = visibleItems.length;
      this.lastChunkStats.visible = visibleCount;
      this.lastChunkStats.culled = totalChunks - visibleCount;
      this.lastChunkStats.total = totalChunks;
    }

    // ===================================================================
    // PASS 3: Opaque Terrain Pass
    // ===================================================================
    var tp = this.terrainProg;
    var tu = tp.u;
    gl.useProgram(tp.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
    gl.uniform1i(tu.uTexArray, 0);
    gl.uniformMatrix4fv(tu.uViewProj, false, this._viewProj);
    gl.uniform1f(tu.uSmoothLight, smoothLighting ? 1.0 : 0.0);
    gl.uniform1f(tu.uTime, timeSec);
    gl.uniform3fv(tu.uSkyLightCol, atmo.skyLightCol);
    gl.uniform3fv(tu.uAmbientCol, atmo.ambientCol);
    gl.uniform1f(tu.uBlockFlicker, atmo.blockFlicker);
    gl.uniform1f(tu.uNightVision, this._nightVision);
    gl.uniform3fv(tu.uCamPos, camPos);
    gl.uniform3fv(tu.uFogCol, atmo.fogCol);
    gl.uniform1f(tu.uFogStart, atmo.fogStart);
    gl.uniform1f(tu.uFogEnd, atmo.fogEnd);
    gl.uniform3fv(tu.uDynLightPos, this._activeDynLightPos);
    gl.uniform3fv(tu.uDynLightColor, this._activeDynLightColor);
    gl.uniform1f(tu.uDynLightRadius, this._activeDynLightRadius);
    gl.uniform1f(tu.uWaterCaustics, waterCausticsEnabled);
    gl.uniform1f(tu.uWaterLevel, waterLevel);
    gl.uniform1f(tu.uDayFactor, atmo.dayFactor);
    gl.uniform1f(tu.uUnderwater, atmo.underwater === 1 ? 1.0 : 0.0);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);
    gl.uniform1f(tu.uAlphaTest, 0.0);

    for (var i = 0; i < visibleCount; i++) {
      var solid = visibleItems[i].solid;
      if (!solid) continue;
      gl.bindVertexArray(solid.vao);
      gl.drawElements(gl.TRIANGLES, solid.count, solid.indexType, 0);
    }

    // ===================================================================
    // PASS 4: Cutout Terrain Pass (leaves, flora, doors, fire, torches, ladders)
    // ===================================================================
    gl.disable(gl.CULL_FACE);
    gl.uniform1f(tu.uAlphaTest, 1.0);
    for (var j = 0; j < visibleCount; j++) {
      var cutout = visibleItems[j].cutout;
      if (!cutout) continue;
      gl.bindVertexArray(cutout.vao);
      gl.drawElements(gl.TRIANGLES, cutout.count, cutout.indexType, 0);
    }
    gl.bindVertexArray(null);

    // ===================================================================
    // PASS 4.5: Ground Contact Shadow Decals (mobs, player, remote players, boats, minecarts, drops)
    // ===================================================================
    this._renderGroundShadows(state, this._viewProj, camPos, remotePlayers);

    // ===================================================================
    // PASS 5: Non-Cube Accurate Block Crack Overlay + Wireframe Selection
    // ===================================================================
    if (state.targetBlock && state.targetBlock.length >= 3) {
      var bx = state.targetBlock[0];
      var by = state.targetBlock[1];
      var bz = state.targetBlock[2];
      var targetId = typeof state.targetBlockId === 'number'
        ? state.targetBlockId
        : (state.world && typeof state.world.getBlock === 'function' ? state.world.getBlock(bx, by, bz) : 0);
      var targetMeta = typeof state.targetBlockMeta === 'number'
        ? state.targetBlockMeta
        : (state.world && typeof state.world.getMeta === 'function' ? state.world.getMeta(bx, by, bz) : 0);
      var selBoxes = targetId > 0 ? getBlockSelectionBoxes(targetId, targetMeta, state.world, bx, by, bz) : [[0, 0, 0, 1, 1, 1]];

      // Block breaking crack overlay matching exact sub-boxes (10-stage 0..9 via MC.Atmosphere)
      if (typeof state.crackStage === 'number' && state.crackStage >= 0) {
        if (MC.Atmosphere && typeof MC.Atmosphere.renderBlockCrack === 'function') {
          MC.Atmosphere.renderBlockCrack(gl, this._viewProj, bx, by, bz, clamp(Math.floor(state.crackStage), 0, 9), selBoxes);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
          gl.bindVertexArray(null);
          gl.depthMask(true);
          gl.enable(gl.DEPTH_TEST);
        } else {
          var stage = clamp(Math.floor(state.crackStage), 0, 7);
          var crackLayer = 55 + stage;
          var bp = this.boxProg;
          var bu = bp.u;
          gl.useProgram(bp.program);
          gl.bindVertexArray(this.unitCube.vao);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
          gl.uniform1i(bu.uTexArray, 0);
          gl.uniform4f(bu.uFaceLayersA, crackLayer, crackLayer, crackLayer, crackLayer);
          gl.uniform2f(bu.uFaceLayersB, crackLayer, crackLayer);
          gl.uniform4f(bu.uColor, 1.0, 1.0, 1.0, 0.92);
          gl.uniform3fv(bu.uAmbientCol, atmo.ambientCol);
          gl.uniform1f(bu.uNightVision, this._nightVision);
          gl.uniform1f(bu.uIsCrack, 1.0);
          gl.uniform1f(bu.uSharpTex, 1.0);
          gl.uniform1f(bu.uApplyFog, 0.0);
          gl.uniform1f(bu.uTime, timeSec);
          gl.uniform3fv(bu.uDynLightPos, this._activeDynLightPos);
          gl.uniform3fv(bu.uDynLightColor, this._activeDynLightColor);
          gl.uniform1f(bu.uDynLightRadius, 0.0);

          gl.enable(gl.DEPTH_TEST);
          gl.depthMask(false);
          gl.enable(gl.CULL_FACE);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(-1.0, -1.0);

          for (var cbi = 0; cbi < selBoxes.length; cbi++) {
            var cb = selBoxes[cbi];
            var cCenter = [bx + (cb[0] + cb[3]) * 0.5, by + (cb[1] + cb[4]) * 0.5, bz + (cb[2] + cb[5]) * 0.5];
            var cSize = [(cb[3] - cb[0]) + 0.004, (cb[4] - cb[1]) + 0.004, (cb[5] - cb[2]) + 0.004];
            mat4BoxModel(this._model, cCenter, cSize, 0, 0, 0, null);
            mat4Multiply(this._mvp, this._viewProj, this._model);
            gl.uniformMatrix4fv(bu.uModel, false, this._model);
            gl.uniformMatrix4fv(bu.uMVP, false, this._mvp);
            gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
          }
          gl.disable(gl.POLYGON_OFFSET_FILL);
          gl.bindVertexArray(null);
        }
      }

      // Crisp wireframe selection outline matching exact block bounding box(es)
      var selCol = [0.05, 0.05, 0.05, 0.72];
      if (MC.VisualPolish && typeof MC.VisualPolish.computeSelectionOutlineColor === 'function') {
        var selLight = (state.world && typeof state.world.getLight === 'function') ? state.world.getLight(bx, by, bz) : 240;
        var selSky = (selLight >> 4) & 15;
        var selBlk = selLight & 15;
        var selEffLight = Math.max(selBlk, Math.round(selSky * (atmo.dayFactor !== undefined ? atmo.dayFactor : 1.0)));
        selCol = MC.VisualPolish.computeSelectionOutlineColor({ lightLevel: selEffLight, underwater: atmo.underwater || 0 });
      }
      gl.useProgram(this.lineProg.program);
      gl.bindVertexArray(this.wireCube.vao);
      gl.uniform4f(this.lineProg.u.uColor, selCol[0], selCol[1], selCol[2], selCol[3]);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      for (var wbi = 0; wbi < selBoxes.length; wbi++) {
        var wb = selBoxes[wbi];
        var wCenter = [bx + (wb[0] + wb[3]) * 0.5, by + (wb[1] + wb[4]) * 0.5, bz + (wb[2] + wb[5]) * 0.5];
        var wSize = [(wb[3] - wb[0]) + 0.003, (wb[4] - wb[1]) + 0.003, (wb[5] - wb[2]) + 0.003];
        mat4BoxModel(this._model, wCenter, wSize, 0, 0, 0, null);
        mat4Multiply(this._mvp, this._viewProj, this._model);
        gl.uniformMatrix4fv(this.lineProg.u.uMVP, false, this._mvp);
        gl.drawArrays(gl.LINES, 0, this.wireCube.count);
      }
      gl.bindVertexArray(null);
      gl.depthMask(true);
    }

    // PASS 5b: Blueprint Ghost Placement Preview (translucent cyan boxes + wireframes)
    if (this._blueprintPreview) {
      this._renderBlueprintPreview(this._viewProj, timeSec);
    }

    // ===================================================================
    // PASS 6: Box-UV 3D Models (Mobs, Player, Remote Players, Boats, Minecarts,
    //         Wither Skulls, Thrown Eyes, Bobbers, Crystals, Enchant Books)
    //         + Dynamic 3D Boxes (Drops, TNT, Particles) + Fishing Lines + Beams + Weather
    // ===================================================================
    var entSrc = state.entities || (state.world && state.world.entities) || null;
    var worldEntSrc = (state.world && state.world.entities && state.world.entities !== entSrc) ? state.world.entities : null;
    var mobsList = state.mobs || (entSrc && entSrc.mobs) || (worldEntSrc && worldEntSrc.mobs) || null;
    var minecartsList = state.minecarts || (entSrc && entSrc.minecarts) || (worldEntSrc && worldEntSrc.minecarts) || null;

    // Collect Wither Skulls (explicit array + typed projectiles/arrows)
    var witherSkullsList = [];
    var rawSkulls = state.witherSkulls || (entSrc && entSrc.witherSkulls) || (worldEntSrc && worldEntSrc.witherSkulls) || null;
    if (rawSkulls) {
      for (var wsi = 0; wsi < rawSkulls.length; wsi++) {
        if (rawSkulls[wsi]) witherSkullsList.push(rawSkulls[wsi]);
      }
    }
    var projLists = [
      state.projectiles,
      entSrc && entSrc.projectiles,
      worldEntSrc && worldEntSrc.projectiles,
      entSrc && entSrc.arrows,
      worldEntSrc && worldEntSrc.arrows
    ];
    for (var pli = 0; pli < projLists.length; pli++) {
      var plist = projLists[pli];
      if (!plist) continue;
      for (var pki = 0; pki < plist.length; pki++) {
        var pr = plist[pki];
        if (!pr) continue;
        if ((pr.type === 'wither_skull' || pr.kind === 'wither_skull') && witherSkullsList.indexOf(pr) < 0) {
          witherSkullsList.push(pr);
        }
      }
    }

    // Collect Thrown Eyes of Ender
    var thrownEyesList = [];
    var rawEyes = state.thrownEyes || (entSrc && entSrc.thrownEyes) || (worldEntSrc && worldEntSrc.thrownEyes) || null;
    if (rawEyes) {
      for (var tei = 0; tei < rawEyes.length; tei++) {
        if (rawEyes[tei]) thrownEyesList.push(rawEyes[tei]);
      }
    }
    for (var eli = 0; eli < 3; eli++) {
      var eplist = projLists[eli];
      if (!eplist) continue;
      for (var epi = 0; epi < eplist.length; epi++) {
        var epr = eplist[epi];
        if (epr && (epr.type === 'eye_of_ender' || epr.kind === 'eye_of_ender') && thrownEyesList.indexOf(epr) < 0) {
          thrownEyesList.push(epr);
        }
      }
    }

    // Collect Active Fishing Bobbers (player.fishingBobber + world/entity bobbers)
    var activeBobbers = [];
    if (state.player && state.player.fishingBobber) {
      var pBob = state.player.fishingBobber;
      if (!pBob.dead && !pBob.removed && pBob.alive !== false) activeBobbers.push(pBob);
    }
    var rawBobbers = state.bobbers || (entSrc && entSrc.bobbers) || (worldEntSrc && worldEntSrc.bobbers) || null;
    if (rawBobbers) {
      for (var rbi = 0; rbi < rawBobbers.length; rbi++) {
        var rb = rawBobbers[rbi];
        if (!rb || rb.dead || rb.removed || rb.alive === false) continue;
        if (activeBobbers.indexOf(rb) < 0) activeBobbers.push(rb);
      }
    }

    var allModelParts = [];
    var prebuiltParts = state.modelParts || state.renderParts;
    var modelsActive = !!(MC.Models && typeof MC.Models.buildMobParts === 'function');
    if (prebuiltParts && prebuiltParts.length > 0) {
      for (var pi = 0; pi < prebuiltParts.length; pi++) allModelParts.push(prebuiltParts[pi]);
    } else if (MC.Models) {
      if (mobsList && typeof MC.Models.buildMobParts === 'function') {
        for (var mi = 0; mi < mobsList.length; mi++) {
          var mob = mobsList[mi];
          if (!mob || mob.removed || (mob.alive === false && !mob.dying)) continue;
          var ml = this._sampleLightPair(state.world, mob.x, mob.y + 0.6, mob.z);
          var mParts = MC.Models.buildMobParts(mob, timeSec, ml);
          if (mParts) {
            for (var mp2 = 0; mp2 < mParts.length; mp2++) allModelParts.push(mParts[mp2]);
          }
        }
      }
      var boatsList = state.boats || (entSrc && entSrc.boats) || (worldEntSrc && worldEntSrc.boats) || null;
      if (boatsList && typeof MC.Models.buildBoatParts === 'function') {
        for (var bi2 = 0; bi2 < boatsList.length; bi2++) {
          var boat = boatsList[bi2];
          if (!boat || boat.dead || boat.removed) continue;
          var bl = this._sampleLightPair(state.world, boat.x, boat.y + 0.5, boat.z);
          var bParts = MC.Models.buildBoatParts(boat, timeSec, bl);
          if (bParts) {
            for (var bp3 = 0; bp3 < bParts.length; bp3++) allModelParts.push(bParts[bp3]);
          }
        }
      }
      var crystalsList = state.endCrystals || state.crystals || (entSrc && entSrc.endCrystals) || (worldEntSrc && worldEntSrc.endCrystals) || null;
      if (crystalsList && typeof MC.Models.buildEndCrystalParts === 'function') {
        for (var ci2 = 0; ci2 < crystalsList.length; ci2++) {
          var cr = crystalsList[ci2];
          if (!cr || cr.dead || cr.removed) continue;
          var cParts = MC.Models.buildEndCrystalParts(cr, timeSec);
          if (cParts) {
            for (var cp3 = 0; cp3 < cParts.length; cp3++) allModelParts.push(cParts[cp3]);
          }
        }
      }
    }

    // Wave 2 3D Entities: Minecarts, Wither Skulls, Thrown Eyes of Ender & Fishing Bobbers
    if (MC.Models) {
      if (minecartsList && typeof MC.Models.buildMinecartParts === 'function') {
        for (var mci2 = 0; mci2 < minecartsList.length; mci2++) {
          var cart = minecartsList[mci2];
          if (!cart || cart.dead || cart.removed || cart.alive === false) continue;
          var cartLight = this._sampleLightPair(state.world, cart.x, cart.y + 0.5, cart.z);
          var mcParts = MC.Models.buildMinecartParts(cart, timeSec, cartLight);
          if (mcParts) {
            for (var mcp = 0; mcp < mcParts.length; mcp++) allModelParts.push(mcParts[mcp]);
          }
        }
      }
      if (witherSkullsList.length > 0 && typeof MC.Models.buildWitherSkullParts === 'function') {
        for (var ski = 0; ski < witherSkullsList.length; ski++) {
          var skull = witherSkullsList[ski];
          if (!skull || skull.dead || skull.removed || skull.alive === false) continue;
          var skParts = MC.Models.buildWitherSkullParts(skull, timeSec);
          if (skParts) {
            for (var skp = 0; skp < skParts.length; skp++) allModelParts.push(skParts[skp]);
          }
        }
      }
      if (thrownEyesList.length > 0 && typeof MC.Models.buildEyeOfEnderParts === 'function') {
        for (var eyi = 0; eyi < thrownEyesList.length; eyi++) {
          var tEye = thrownEyesList[eyi];
          if (!tEye || tEye.dead || tEye.removed || tEye.alive === false) continue;
          var eyeParts = MC.Models.buildEyeOfEnderParts(tEye, timeSec);
          if (eyeParts) {
            for (var eyp = 0; eyp < eyeParts.length; eyp++) allModelParts.push(eyeParts[eyp]);
          }
        }
      }
      if (activeBobbers.length > 0 && typeof MC.Models.buildBobberParts === 'function') {
        for (var bbi = 0; bbi < activeBobbers.length; bbi++) {
          var bobParts = MC.Models.buildBobberParts(activeBobbers[bbi], timeSec);
          if (bobParts) {
            for (var bbp = 0; bbp < bobParts.length; bbp++) allModelParts.push(bobParts[bbp]);
          }
        }
      }
    }

    // Floating animated Enchanting Table books from visible chunks
    if (MC.Models && typeof MC.Models.buildEnchantBookParts === 'function') {
      var refPX = state.player ? state.player.x : eyePos[0];
      var refPZ = state.player ? state.player.z : eyePos[2];
      for (var vi = 0; vi < visibleCount; vi++) {
        var ets = visibleItems[vi].enchantTables;
        if (!ets) continue;
        for (var ei = 0; ei < ets.length; ei++) {
          var et = ets[ei];
          var edx = et[0] + 0.5 - camPos[0];
          var edz = et[2] + 0.5 - camPos[2];
          if (edx * edx + edz * edz > 38.0 * 38.0) continue;
          var ebParts = MC.Models.buildEnchantBookParts(et[0], et[1], et[2], refPX, refPZ, timeSec);
          if (ebParts) {
            for (var ebi = 0; ebi < ebParts.length; ebi++) allModelParts.push(ebParts[ebi]);
          }
        }
      }
    }

    // Remote Multiplayer 3D Articulated Avatars (Pillar 7 + v4 Custom Skins, Cosmetics & Emotes)
    if (remotePlayers && remotePlayers.length > 0) {
      for (var rpi2 = 0; rpi2 < remotePlayers.length; rpi2++) {
        var rp = remotePlayers[rpi2];
        if (!rp || typeof rp.x !== 'number') continue;
        var rpVis = (MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.getRemotePlayerVisualState === 'function')
          ? MC.MPEntitiesPvP.getRemotePlayerVisualState(rp, timeSec * 1000)
          : null;
        if (rpVis) {
          rp = Object.assign({}, rp, {
            sneaking: rpVis.crouching,
            swingProgress: rpVis.swingProgress,
            isBlocking: rpVis.isBlocking,
            hurtFlash: rpVis.hurtFlash,
            fireTimer: rpVis.burning ? 1.0 : 0
          });
        }
        var rpLight = this._sampleLightPair(state.world, rp.x, rp.y + 1.0, rp.z);
        var rpPeerKey = rp.peerId || rp.id || null;
        var rpObj = this._resolveActorLocomotion(rp, dt, rpPeerKey ? ('remote_' + rpPeerKey) : ('remote_' + rpi2));
        if (rpObj.bobPhase === undefined && rpObj.walkPhase !== undefined) {
          rpObj = Object.assign({}, rpObj, { bobPhase: rpObj.walkPhase });
        }
        var rpEmote = this._preparePlayerEmote(rpObj, timeSec);
        var rpAnimForModels = rpEmote.animPlayer;
        var rpOffhand = rpObj.offhandItem || rpObj.offhand || null;
        if (rpAnimForModels && rpAnimForModels.isBlocking && rpOffhand && rpOffhand.id === ((MC.ITEMS && MC.ITEMS.SHIELD) || 187) && rpObj.blockingHand !== 'main') {
          rpAnimForModels = Object.assign({}, rpAnimForModels, { isBlocking: false });
        }
        var rpParts = (MC.Models && typeof MC.Models.buildPlayerParts === 'function')
          ? MC.Models.buildPlayerParts(rpAnimForModels, timeSec, rpLight, rp.skin || 'steve')
          : this._buildFallbackPlayerParts(rpAnimForModels, timeSec, rpLight);
        var rpIsSlim = rp.armModel === 'slim' || rp.skin === 'alex';
        var rpPose = this._applyThirdPersonWalkPose(rpParts, rpEmote.animPlayer, timeSec, rpIsSlim);
        var rpRightArmMat = rpPose.rightArmMat;
        var rpLeftArmMat = rpPose.leftArmMat;
        if (rpParts && rpPeerKey && this._remoteSkinLayers.has(String(rpPeerKey))) {
          var rpSkinSlot = this._remoteSkinLayers.get(String(rpPeerKey));
          rpSkinSlot.lastUsed = ++this._remoteSkinUseSeq;
          this._remapPlayerSkinParts(rpParts, rpSkinSlot.layer);
          if (rpSkinSlot.pixels) {
            this._appendSkinOverlayParts(rpParts, rpSkinSlot.pixels, rpSkinSlot.layer);
          }
        }
        var rpHeldParts = this._buildThirdPersonHeldParts(rpEmote.animPlayer, rpRightArmMat, rpLight);
        var rpShieldSkin = (MC.SKINS && MC.SKINS.SHIELD !== undefined) ? MC.SKINS.SHIELD : 34;
        var rpCosParts = this._buildCosmeticParts(rpEmote.animPlayer, timeSec, rpLight, dt, rpPeerKey ? ('remote_' + rpPeerKey) : ('remote_' + rpi2));
        var rpOffParts = this._buildThirdPersonOffhandParts(rpEmote.animPlayer, timeSec, rpLight, rpIsSlim, rpLeftArmMat);
        var rpCombined = [];
        if (rpParts) {
          for (var rpi3 = 0; rpi3 < rpParts.length; rpi3++) {
            var rpt = rpParts[rpi3];
            if (rpHeldParts.length > 0 && rpt && (rpt.skinLayer === -1 || rpt.skinLayer === rpShieldSkin)) continue;
            rpCombined.push(rpt);
          }
        }
        for (var rhpi = 0; rhpi < rpHeldParts.length; rhpi++) rpCombined.push(rpHeldParts[rhpi]);
        for (var ropi = 0; ropi < rpOffParts.length; ropi++) rpCombined.push(rpOffParts[ropi]);
        for (var rcpi = 0; rcpi < rpCosParts.length; rcpi++) rpCombined.push(rpCosParts[rcpi]);
        this._applyEmoteTransformToParts(
          rpCombined,
          rpObj.x || 0,
          rpObj.y || 0,
          rpObj.z || 0,
          rpEmote.animPlayer.bodyYaw !== undefined ? rpEmote.animPlayer.bodyYaw : (rpObj.yaw || 0),
          rpEmote
        );
        for (var rpp = 0; rpp < rpCombined.length; rpp++) allModelParts.push(rpCombined[rpp]);
      }
    }

    // Emit local cosmetic trail particles in 1st-person too (subtle world-space motes around feet)
    if (cameraMode === 0 && state.player && !hasPlayerEffect(state.player, 'invisibility')) {
      this._emitCosmeticTrail(state.player, timeSec, dt, 'local_player', true);
    }

    // Full 3D articulated Player + armor + held item + v4 Custom Skin, Cosmetics & Emotes in F5/V Modes 1 & 2
    // When Invisibility effect is active, hide body mesh parts while keeping armor/elytra/held item visible
    if ((cameraMode === 1 || cameraMode === 2) && state.player && !state.playerPartsIncluded) {
      var plInvisible = hasPlayerEffect(state.player, 'invisibility');
      var plLight = this._sampleLightPair(state.world, state.player.x, state.player.y + 1.0, state.player.z);
      var plTracked = this._resolveActorLocomotion(state.player, dt, 'local_player');
      var plEmote = this._preparePlayerEmote(plTracked, timeSec);
      var plArmModel = (state.player && state.player.armModel) ||
        (MC.SkinStudio && typeof MC.SkinStudio.getArmModel === 'function' ? MC.SkinStudio.getArmModel() : 'classic');
      var plIsSlim = plArmModel === 'slim' || String(skinName || '').toLowerCase() === 'alex';
      var plBuildSkin = plArmModel === 'slim' ? 'alex' : skinName;
      var plAnimForModels = plEmote.animPlayer;
      if (plAnimForModels && plAnimForModels.isBlocking && plAnimForModels.blockingHand === 'offhand') {
        // Keep right arm free to hold/swing sword while left arm raises the offhand shield!
        plAnimForModels = Object.assign({}, plAnimForModels, { isBlocking: false });
      }
      var pParts = (MC.Models && typeof MC.Models.buildPlayerParts === 'function')
        ? MC.Models.buildPlayerParts(plAnimForModels, timeSec, plLight, plBuildSkin)
        : (plInvisible ? [] : this._buildFallbackPlayerParts(plAnimForModels, timeSec, plLight));
      var plPose = this._applyThirdPersonWalkPose(pParts, plEmote.animPlayer, timeSec, plIsSlim);
      var plRightArmMat = plPose.rightArmMat;
      var plLeftArmMat = plPose.leftArmMat;
      if (pParts && this._hasCustomPlayerSkin) {
        this._remapPlayerSkinParts(pParts, this._customPlayerSkinLayer);
        this._appendSkinOverlayParts(pParts, this._customPlayerSkinPixels, this._customPlayerSkinLayer);
      }
      var plHeldParts = this._buildThirdPersonHeldParts(plEmote.animPlayer, plRightArmMat, plLight);
      var plShieldSkin = (MC.SKINS && MC.SKINS.SHIELD !== undefined) ? MC.SKINS.SHIELD : 34;
      var plCombined = [];
      if (pParts) {
        for (var ppi = 0; ppi < pParts.length; ppi++) {
          var pPart = pParts[ppi];
          if (plHeldParts.length > 0 && pPart && (pPart.skinLayer === -1 || pPart.skinLayer === plShieldSkin)) {
            continue;
          }
          if (plInvisible && pPart && typeof pPart.skinLayer === 'number' &&
              ((pPart.skinLayer >= 0 && pPart.skinLayer <= 3) || pPart.skinLayer === this._customPlayerSkinLayer)) {
            continue;
          }
          plCombined.push(pPart);
        }
      }
      for (var phpi = 0; phpi < plHeldParts.length; phpi++) plCombined.push(plHeldParts[phpi]);
      var plOffParts = this._buildThirdPersonOffhandParts(plEmote.animPlayer, timeSec, plLight, plIsSlim, plLeftArmMat);
      for (var popi = 0; popi < plOffParts.length; popi++) plCombined.push(plOffParts[popi]);
      if (!plInvisible) {
        var plCosParts = this._buildCosmeticParts(plEmote.animPlayer, timeSec, plLight, dt, 'local_player');
        for (var pcpi = 0; pcpi < plCosParts.length; pcpi++) plCombined.push(plCosParts[pcpi]);
      }
      this._applyEmoteTransformToParts(
        plCombined,
        state.player.x || 0,
        state.player.y || 0,
        state.player.z || 0,
        plEmote.animPlayer.bodyYaw !== undefined ? plEmote.animPlayer.bodyYaw : (state.player.yaw || 0),
        plEmote
      );
      for (var pfi = 0; pfi < plCombined.length; pfi++) allModelParts.push(plCombined[pfi]);
    }

    if (allModelParts.length > 0) {
      this.renderModelParts(allModelParts, this._viewProj, this._lastLighting, true, timeSec, state.world);
    }

    // Wave 2 ambient & effect particles update + render alongside entity boxes
    this._updateParticles(dt, state, camPos, mobsList, witherSkullsList, thrownEyesList);
    var wave2ParticleBoxes = this._collectParticleBoxes(state.world);

    if (state.boxes && state.boxes.length > 0) {
      if (modelsActive || (prebuiltParts && prebuiltParts.length > 0)) {
        var filteredBoxes = [];
        for (var fbi = 0; fbi < state.boxes.length; fbi++) {
          var fbBox = state.boxes[fbi];
          if (!fbBox) continue;
          var k = fbBox.kind;
          if (
            fbBox.isMob || k === 'mob' ||
            fbBox.isBoat || k === 'boat' ||
            fbBox.isCrystal || k === 'crystal' ||
            fbBox.isMinecart || k === 'minecart' ||
            fbBox.isWitherSkull || k === 'wither_skull' ||
            fbBox.isThrownEye || k === 'thrown_eye' ||
            fbBox.isBobber || k === 'bobber'
          ) {
            continue;
          }
          filteredBoxes.push(fbBox);
        }
        if (filteredBoxes.length > 0) {
          this.renderBoxes(filteredBoxes, this._viewProj, this._lastLighting);
        }
      } else {
        this.renderBoxes(state.boxes, this._viewProj, this._lastLighting);
      }
    }
    if (wave2ParticleBoxes.length > 0) {
      this.renderBoxes(wave2ParticleBoxes, this._viewProj, this._lastLighting);
    }

    // Living atmosphere particles + animated glowing XP orbs (instanced WebGL2 billboards)
    if (state.particles !== false && MC.Atmosphere && MC.Atmosphere.particles && typeof MC.Atmosphere.particles.render === 'function') {
      MC.Atmosphere.particles.render(gl, this._viewProj, right, up);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
    }
    if (MC.CombatPolish && MC.CombatPolish.xpOrbs && typeof MC.CombatPolish.xpOrbs.render === 'function') {
      MC.CombatPolish.xpOrbs.render(gl, this._viewProj, right, up, timeSec);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
    }

    // 3D curved catenary fishing line(s) from rod tip to bobber
    if (activeBobbers.length > 0) {
      this._renderFishingLines(state, this._viewProj, camPos, forward, right, up, cameraMode, timeSec, activeBobbers);
    }

    // End Crystal -> Ender Dragon healing beams
    this._renderCrystalBeams(state, this._viewProj, timeSec);

    if (!atmo.isNether && !atmo.isEnd && (state.weather === 'rain' || state.weather === 'snow') && atmo.underwater === 0) {
      var wp = this.weatherProg;
      var wu = wp.u;
      gl.useProgram(wp.program);
      gl.bindVertexArray(this.weatherGeo.vao);
      gl.uniformMatrix4fv(wu.uViewProj, false, this._viewProj);
      gl.uniform3fv(wu.uCamPos, camPos);
      gl.uniform3fv(wu.uCamRight, right);
      gl.uniform3fv(wu.uCamUp, up);
      gl.uniform1f(wu.uTime, timeSec);
      gl.uniform1f(wu.uIsSnow, state.weather === 'snow' ? 1.0 : 0.0);
      gl.uniform3fv(wu.uSkyLightCol, atmo.skyLightCol);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawElements(gl.TRIANGLES, this.weatherGeo.count, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
    }

    // ===================================================================
    // PASS 7: Translucent Water / Lava / Glass / Ice / Portal + Held Hand
    // ===================================================================
    if (cloudsDeferred) {
      drawClouds(this);
    }

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    var trp = this.transProg;
    var tru = trp.u;
    gl.useProgram(trp.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
    gl.uniform1i(tru.uTexArray, 0);
    gl.uniformMatrix4fv(tru.uViewProj, false, this._viewProj);
    gl.uniform1f(tru.uTime, timeSec);
    gl.uniform3fv(tru.uSkyLightCol, atmo.skyLightCol);
    gl.uniform3fv(tru.uAmbientCol, atmo.ambientCol);
    gl.uniform3fv(tru.uSkyReflectCol, atmo.skyReflectCol);
    gl.uniform3fv(tru.uZenithCol, atmo.zenith);
    gl.uniform3fv(tru.uCloudCol, atmo.cloudCol);
    gl.uniform3fv(tru.uSunDir, atmo.sunDir);
    gl.uniform1f(tru.uDayFactor, atmo.dayFactor);
    gl.uniform1f(tru.uTwilight, atmo.twilight);
    gl.uniform1f(tru.uRain, atmo.rain);
    gl.uniform1f(tru.uBlockFlicker, atmo.blockFlicker);
    gl.uniform1f(tru.uNightVision, this._nightVision);
    gl.uniform3fv(tru.uCamPos, camPos);
    gl.uniform3fv(tru.uFogCol, atmo.fogCol);
    gl.uniform1f(tru.uFogStart, atmo.fogStart);
    gl.uniform1f(tru.uFogEnd, atmo.fogEnd);
    gl.uniform1f(tru.uUnderwater, atmo.underwater > 0 ? 1.0 : 0.0);
    gl.uniform1f(tru.uWaterReflections, gfxCfg.waterReflections ? 1.0 : 0.0);
    gl.uniform3fv(tru.uDynLightPos, this._activeDynLightPos);
    gl.uniform3fv(tru.uDynLightColor, this._activeDynLightColor);
    gl.uniform1f(tru.uDynLightRadius, this._activeDynLightRadius);

    // Draw translucent chunks back-to-front
    for (var t = visibleCount - 1; t >= 0; t--) {
      var trans = visibleItems[t].trans;
      if (!trans) continue;
      gl.bindVertexArray(trans.vao);
      gl.drawElements(gl.TRIANGLES, trans.count, trans.indexType, 0);
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);

    // ===================================================================
    // PASS 7.5: Atmospheric Sun Shafts / Radial God-Ray Glow
    // ===================================================================
    if (gfxCfg.sunShafts && !atmo.isNether && !atmo.isEnd && atmo.underwater !== 2 && atmo.sunDir[1] > -0.06 && atmo.rain < 0.95 && darkness < 0.85) {
      var sunFwd = atmo.sunDir[0] * forward[0] + atmo.sunDir[1] * forward[1] + atmo.sunDir[2] * forward[2];
      if (sunFwd > 0.12) {
        var sunRightDot = atmo.sunDir[0] * right[0] + atmo.sunDir[1] * right[1] + atmo.sunDir[2] * right[2];
        var sunUpDot = atmo.sunDir[0] * up[0] + atmo.sunDir[1] * up[1] + atmo.sunDir[2] * up[2];
        var tanHalf = Math.tan(fovRad * 0.5);
        var sunNdcX = sunRightDot / (sunFwd * aspect * tanHalf);
        var sunNdcY = sunUpDot / (sunFwd * tanHalf);
        var sunScreenX = sunNdcX * 0.5 + 0.5;
        var sunScreenY = sunNdcY * 0.5 + 0.5;

        var elevFade = smoothstep(-0.06, 0.14, atmo.sunDir[1]);
        var faceFade = smoothstep(0.12, 0.72, sunFwd);
        var clearFade = 1.0 - atmo.rain * 0.85;
        var darkFade = 1.0 - darkness;
        var uwMul = atmo.underwater === 1 ? 0.58 : 1.0;
        var shaftStrength = elevFade * faceFade * clearFade * darkFade * uwMul * (0.28 + 0.44 * atmo.twilight);

        if (shaftStrength > 0.005) {
          var sunShaftCol = mix3([1.0, 0.94, 0.78], [1.0, 0.56, 0.24], atmo.twilight);
          gl.disable(gl.DEPTH_TEST);
          gl.depthMask(false);
          gl.disable(gl.CULL_FACE);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);

          var ssp = this.sunShaftProg;
          var ssu = ssp.u;
          gl.useProgram(ssp.program);
          gl.bindVertexArray(this.emptyVAO);
          gl.uniform2f(ssu.uSunScreenPos, sunScreenX, sunScreenY);
          gl.uniform1f(ssu.uAspect, aspect);
          gl.uniform1f(ssu.uTime, timeSec);
          gl.uniform1f(ssu.uIntensity, shaftStrength);
          gl.uniform3fv(ssu.uSunColor, sunShaftCol);
          gl.uniform1f(ssu.uUnderwater, atmo.underwater === 1 ? 1.0 : 0.0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.bindVertexArray(null);
          gl.disable(gl.BLEND);
          gl.depthMask(true);
        }
      }
    }

    // First-person held arm / block / extruded pixel item + offhand item/shield (Mode 0 only)
    if (cameraMode === 0 && state.heldItem) {
      this._renderHeldHand(state.heldItem, aspect, atmo, bowCharge, timeSec, state.player, skinName);
      var offhandItem = state.offhandItem || state.heldItem.offhand || null;
      if (!offhandItem && state.player && typeof state.player.getOffhandItemState === 'function') {
        offhandItem = state.player.getOffhandItemState(state.world);
      }
      if (offhandItem && offhandItem.id) {
        this._renderOffhandHand(offhandItem, aspect, atmo, timeSec, state.player, skinName);
      }
    }

    // Translucent swirling violet Nether Portal screen overlay when standing inside a portal
    if (portalAlpha > 0.005) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      var pop = this.portalOverlayProg;
      var pou = pop.u;
      gl.useProgram(pop.program);
      gl.bindVertexArray(this.emptyVAO);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
      gl.uniform1i(pou.uTexArray, 0);
      gl.uniform1f(pou.uTime, timeSec);
      gl.uniform1f(pou.uAlpha, portalAlpha);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    }

    // Warden Darkness pulsing purple-black peripheral vignette overlay
    if (darkness > 0.002) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      var dkp = this.darknessProg;
      var dku = dkp.u;
      gl.useProgram(dkp.program);
      gl.bindVertexArray(this.emptyVAO);
      gl.uniform1f(dku.uTime, timeSec);
      gl.uniform1f(dku.uDarkness, darkness);
      gl.uniform1f(dku.uAspect, aspect);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
    }

    // PASS 8: Lightweight 2D Overlay (Remote Player Nametags, Mob customName, Nearby Oak Sign Plates)
    this._renderWorldOverlay2D(state, this._viewProj, camPos, forward, remotePlayers, mobsList);
  };

  Renderer.getBlockSelectionBoxes = getBlockSelectionBoxes;
  Renderer.computeThirdPersonCamera = computeThirdPersonCamera;
  Renderer.prototype.computeThirdPersonCamera = computeThirdPersonCamera;

  MC.Renderer = Renderer;
})(window.MC = window.MC || {});
