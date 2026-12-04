(function (globalScope) {
  'use strict';

  // Self-contained worker engine factory (zero outer-scope references so it can
  // also be serialized via .toString() for Blob-URL fallback in single-file builds).
  function createWorkerEngine() {
    var CHUNK_X = 16;
    var CHUNK_Z = 16;
    var AO_CURVE = [0.45, 0.65, 0.83, 1.0];

    var FACES = [
      { dir: 0, nx: 0,  ny: 1,  nz: 0,  axis: 1, off: 1, uAxis: 0, vAxis: 2, rev: true,  side: false, flipU: false },
      { dir: 1, nx: 0,  ny: -1, nz: 0,  axis: 1, off: 0, uAxis: 0, vAxis: 2, rev: false, side: false, flipU: false },
      { dir: 2, nx: 1,  ny: 0,  nz: 0,  axis: 0, off: 1, uAxis: 2, vAxis: 1, rev: true,  side: true,  flipU: true  },
      { dir: 3, nx: -1, ny: 0,  nz: 0,  axis: 0, off: 0, uAxis: 2, vAxis: 1, rev: false, side: true,  flipU: false },
      { dir: 4, nx: 0,  ny: 0,  nz: 1,  axis: 2, off: 1, uAxis: 0, vAxis: 1, rev: false, side: true,  flipU: false },
      { dir: 5, nx: 0,  ny: 0,  nz: -1, axis: 2, off: 0, uAxis: 0, vAxis: 1, rev: true,  side: true,  flipU: true  },
    ];
    var FACING_TO_FACE = [4, 5, 3, 2];

    var DEFAULT_GRASS_TINTS = [
      [0.56, 0.76, 0.40], [0.56, 0.76, 0.40], [0.57, 0.78, 0.35], [0.47, 0.75, 0.35],
      [0.53, 0.76, 0.40], [0.52, 0.69, 0.52], [0.75, 0.72, 0.42], [0.54, 0.71, 0.48],
      [0.56, 0.76, 0.40], [0.58, 0.68, 0.45], [0.58, 0.68, 0.45], [0.35, 0.80, 0.24],
      [0.42, 0.44, 0.22], [0.75, 0.70, 0.33], [0.56, 0.51, 0.30], [0.71, 0.86, 0.42],
      [0.58, 0.20, 0.22], [0.16, 0.56, 0.52], [0.38, 0.34, 0.32],
    ];
    var DEFAULT_FOLIAGE_TINTS = [
      [0.45, 0.69, 0.30], [0.45, 0.69, 0.30], [0.47, 0.72, 0.25], [0.35, 0.68, 0.24],
      [0.50, 0.72, 0.34], [0.38, 0.56, 0.42], [0.68, 0.65, 0.34], [0.43, 0.64, 0.36],
      [0.45, 0.69, 0.30], [0.48, 0.60, 0.38], [0.48, 0.60, 0.38], [0.19, 0.73, 0.09],
      [0.42, 0.44, 0.22], [0.68, 0.62, 0.24], [0.62, 0.51, 0.28], [0.97, 0.72, 0.82],
      [0.64, 0.16, 0.18], [0.12, 0.62, 0.56], [0.38, 0.34, 0.32],
    ];

    function packTintRGB555(r, g, b) {
      var r5 = Math.round(r * 31);
      if (r5 < 0) r5 = 0; else if (r5 > 31) r5 = 31;
      var g5 = Math.round(g * 31);
      if (g5 < 0) g5 = 0; else if (g5 > 31) g5 = 31;
      var b5 = Math.round(b * 31);
      if (b5 < 0) b5 = 0; else if (b5 > 31) b5 = 31;
      var v = (b5 << 10) | (g5 << 5) | r5;
      return v === 0 ? 1 : v;
    }

    var SUBMERGED_BIT = 0x800000;

    function packLightTint(pl8, tint15, submerged) {
      return ((submerged ? 1 : 0) << 23) | ((tint15 & 0x7FFF) << 8) | (pl8 & 255);
    }

    function createFloatBuf(cap) { return { data: new Float32Array(cap), len: 0 }; }
    function createUint32Buf(cap) { return { data: new Uint32Array(cap), len: 0 }; }
    function ensureFloatCap(buf, extra) {
      var need = buf.len + extra;
      if (need <= buf.data.length) return;
      var cap = buf.data.length;
      while (cap < need) cap <<= 1;
      var next = new Float32Array(cap);
      next.set(buf.data.subarray(0, buf.len));
      buf.data = next;
    }
    function ensureUint32Cap(buf, extra) {
      var need = buf.len + extra;
      if (need <= buf.data.length) return;
      var cap = buf.data.length;
      while (cap < need) cap <<= 1;
      var next = new Uint32Array(cap);
      next.set(buf.data.subarray(0, buf.len));
      buf.data = next;
    }

    function pushQuadIndices(ibuf, base, rev, flipDiag) {
      ensureUint32Cap(ibuf, 6);
      var d = ibuf.data;
      var o = ibuf.len;
      if (flipDiag) {
        if (rev) {
          d[o++] = base;     d[o++] = base + 3; d[o++] = base + 2;
          d[o++] = base;     d[o++] = base + 2; d[o++] = base + 1;
        } else {
          d[o++] = base;     d[o++] = base + 1; d[o++] = base + 2;
          d[o++] = base;     d[o++] = base + 2; d[o++] = base + 3;
        }
      } else {
        if (rev) {
          d[o++] = base + 1; d[o++] = base;     d[o++] = base + 3;
          d[o++] = base + 1; d[o++] = base + 3; d[o++] = base + 2;
        } else {
          d[o++] = base + 1; d[o++] = base + 2; d[o++] = base + 3;
          d[o++] = base + 1; d[o++] = base + 3; d[o++] = base;
        }
      }
      ibuf.len = o;
    }

    function emitLitQuad9(vbuf, ibuf, face, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, tex, a0, a1, a2, a3, l0, l1, l2, l3) {
      var base = (vbuf.len / 9) | 0;
      ensureFloatCap(vbuf, 36);
      var d = vbuf.data;
      var o = vbuf.len;
      var dir = face.dir;
      d[o++] = x0; d[o++] = y0; d[o++] = z0; d[o++] = u0; d[o++] = v0; d[o++] = tex; d[o++] = dir; d[o++] = a0; d[o++] = l0;
      d[o++] = x1; d[o++] = y1; d[o++] = z1; d[o++] = u1; d[o++] = v1; d[o++] = tex; d[o++] = dir; d[o++] = a1; d[o++] = l1;
      d[o++] = x2; d[o++] = y2; d[o++] = z2; d[o++] = u2; d[o++] = v2; d[o++] = tex; d[o++] = dir; d[o++] = a2; d[o++] = l2;
      d[o++] = x3; d[o++] = y3; d[o++] = z3; d[o++] = u3; d[o++] = v3; d[o++] = tex; d[o++] = dir; d[o++] = a3; d[o++] = l3;
      vbuf.len = o;

      var ao02 = a0 + a2;
      var ao13 = a1 + a3;
      var flipDiag;
      if (Math.abs(ao02 - ao13) > 1e-5) {
        flipDiag = ao02 > ao13;
      } else {
        var ls0 = ((l0 & 240) >> 4) + (l0 & 15);
        var ls1 = ((l1 & 240) >> 4) + (l1 & 15);
        var ls2 = ((l2 & 240) >> 4) + (l2 & 15);
        var ls3 = ((l3 & 240) >> 4) + (l3 & 15);
        flipDiag = (ls0 + ls2) > (ls1 + ls3);
      }
      pushQuadIndices(ibuf, base, face.rev, flipDiag);
    }

    function emitBoxFace9(vbuf, ibuf, f, x0, y0, z0, x1, y1, z1, uMin, uMax, vTop, vBot, tex, a0, a1, a2, a3, l0, l1, l2, l3) {
      var face = FACES[f];
      if (f === 0) {
        emitLitQuad9(vbuf, ibuf, face, x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1, uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot, tex, a0, a1, a2, a3, l0, l1, l2, l3);
      } else if (f === 1) {
        emitLitQuad9(vbuf, ibuf, face, x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot, tex, a0, a1, a2, a3, l0, l1, l2, l3);
      } else if (f === 2) {
        emitLitQuad9(vbuf, ibuf, face, x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0, uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop, tex, a0, a1, a2, a3, l0, l1, l2, l3);
      } else if (f === 3) {
        emitLitQuad9(vbuf, ibuf, face, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop, tex, a0, a1, a2, a3, l0, l1, l2, l3);
      } else if (f === 4) {
        emitLitQuad9(vbuf, ibuf, face, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop, tex, a0, a1, a2, a3, l0, l1, l2, l3);
      } else {
        emitLitQuad9(vbuf, ibuf, face, x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop, tex, a0, a1, a2, a3, l0, l1, l2, l3);
      }
    }

    function emitTransQuad8(vbuf, ibuf, face, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, tex, topFlag, l0, l1, l2, l3) {
      var base = (vbuf.len / 8) | 0;
      ensureFloatCap(vbuf, 32);
      var d = vbuf.data;
      var o = vbuf.len;
      d[o++] = x0; d[o++] = y0; d[o++] = z0; d[o++] = u0; d[o++] = v0; d[o++] = tex; d[o++] = topFlag; d[o++] = l0;
      d[o++] = x1; d[o++] = y1; d[o++] = z1; d[o++] = u1; d[o++] = v1; d[o++] = tex; d[o++] = topFlag; d[o++] = l1;
      d[o++] = x2; d[o++] = y2; d[o++] = z2; d[o++] = u2; d[o++] = v2; d[o++] = tex; d[o++] = topFlag; d[o++] = l2;
      d[o++] = x3; d[o++] = y3; d[o++] = z3; d[o++] = u3; d[o++] = v3; d[o++] = tex; d[o++] = topFlag; d[o++] = l3;
      vbuf.len = o;
      var s0 = (l0 >> 4) + (l0 & 15);
      var s1 = (l1 >> 4) + (l1 & 15);
      var s2 = (l2 >> 4) + (l2 & 15);
      var s3 = (l3 >> 4) + (l3 & 15);
      pushQuadIndices(ibuf, base, face.rev, s0 + s2 > s1 + s3);
    }

    function emitTransBoxFace8(vbuf, ibuf, f, x0, y0, z0, x1, y1, z1, uMin, uMax, vTop, vBot, tex, topFlag, pl) {
      var face = FACES[f];
      if (f === 0) emitTransQuad8(vbuf, ibuf, face, x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1, uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot, tex, topFlag, pl, pl, pl, pl);
      else if (f === 1) emitTransQuad8(vbuf, ibuf, face, x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot, tex, topFlag, pl, pl, pl, pl);
      else if (f === 2) emitTransQuad8(vbuf, ibuf, face, x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0, uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop, tex, topFlag, pl, pl, pl, pl);
      else if (f === 3) emitTransQuad8(vbuf, ibuf, face, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop, tex, topFlag, pl, pl, pl, pl);
      else if (f === 4) emitTransQuad8(vbuf, ibuf, face, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop, tex, topFlag, pl, pl, pl, pl);
      else emitTransQuad8(vbuf, ibuf, face, x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop, tex, topFlag, pl, pl, pl, pl);
    }

    var solidVBuf = createFloatBuf(65536);
    var solidIBuf = createUint32Buf(16384);
    var cutoutVBuf = createFloatBuf(32768);
    var cutoutIBuf = createUint32Buf(8192);
    var transVBuf = createFloatBuf(32768);
    var transIBuf = createUint32Buf(8192);
    var maskCap = 16 * 128;
    var maskA = new Uint32Array(maskCap);
    var maskB = new Uint32Array(maskCap);

    var isOpaqueOccluder = new Uint8Array(256);
    var isSolidGreedy = new Uint8Array(256);
    var isDirectionalBlock = new Uint8Array(256);
    var isCutoutBlock = new Uint8Array(256);
    var isCrossBlock = new Uint8Array(256);
    var isTranslucentBlock = new Uint8Array(256);
    var isFluidBlock = new Uint8Array(256);
    var isSolidWallBlock = new Uint8Array(256);
    var isSlabBlock = new Uint8Array(256);
    var isPortalBlock = new Uint8Array(256);
    var isEndPortalBlock = new Uint8Array(256);
    var blockEmitTable = new Uint8Array(256);
    var faceTexTable = new Int16Array(256 * 6);
    var biomeGrassTint15 = new Uint16Array(32);
    var biomeFoliageTint15 = new Uint16Array(32);
    var biomeTallGrassTint15 = new Uint16Array(32);

    var state = {
      initialized: false,
      blockTable: null,
      consts: { CHUNK_X: 16, CHUNK_Y: 128, CHUNK_Z: 16 },
      blocksMap: {},
      texMap: {},
      biomeData: null,
      defs: {},
    };

    function rebuildStandaloneTables(table) {
      var B = (table && table.blocks) || {};
      var BD = (table && table.biomeData) || null;
      var defs = (table && table.defs) || {};
      state.consts = (table && table.consts) || { CHUNK_X: 16, CHUNK_Y: 128, CHUNK_Z: 16 };
      state.blocksMap = B;
      state.texMap = (table && table.tex) || {};
      state.biomeData = BD;
      state.defs = defs;

      var plainsDef = (BD && BD[2] && BD[2].grassTint) ? BD[2].grassTint : DEFAULT_GRASS_TINTS[2];
      var pr = plainsDef[0] || 0.57;
      var pg = plainsDef[1] || 0.78;
      var pb = plainsDef[2] || 0.35;
      for (var b = 0; b < 32; b++) {
        var entry = BD && BD[b];
        var gt = (entry && entry.grassTint) ? entry.grassTint : (DEFAULT_GRASS_TINTS[b] || DEFAULT_GRASS_TINTS[2]);
        var ft = (entry && entry.foliageTint) ? entry.foliageTint : (DEFAULT_FOLIAGE_TINTS[b] || DEFAULT_FOLIAGE_TINTS[2]);
        biomeGrassTint15[b] = packTintRGB555(gt[0], gt[1], gt[2]);
        biomeFoliageTint15[b] = packTintRGB555(ft[0], ft[1], ft[2]);
        var nr = Math.min(1.0, Math.max(0.50, (gt[0] / pr) * 0.92));
        var ng = Math.min(1.0, Math.max(0.50, (gt[1] / pg) * 0.96));
        var nb = Math.min(1.0, Math.max(0.50, (gt[2] / pb) * 0.92));
        biomeTallGrassTint15[b] = packTintRGB555(nr, ng, nb);
      }

      isOpaqueOccluder.fill(0);
      isSolidGreedy.fill(0);
      isDirectionalBlock.fill(0);
      isCutoutBlock.fill(0);
      isCrossBlock.fill(0);
      isTranslucentBlock.fill(0);
      isFluidBlock.fill(0);
      isSolidWallBlock.fill(0);
      isSlabBlock.fill(0);
      isPortalBlock.fill(0);
      isEndPortalBlock.fill(0);
      blockEmitTable.fill(0);
      faceTexTable.fill(0);

      var WATER = B.WATER !== undefined ? B.WATER : 12;
      var LAVA = B.LAVA !== undefined ? B.LAVA : 13;
      var GLASS = B.GLASS !== undefined ? B.GLASS : 33;
      var ICE = B.ICE !== undefined ? B.ICE : 10;
      var FURNACE = B.FURNACE !== undefined ? B.FURNACE : 29;
      var FURNACE_LIT = B.FURNACE_LIT !== undefined ? B.FURNACE_LIT : 30;
      var TORCH = B.TORCH !== undefined ? B.TORCH : 32;
      var TALL_GRASS = B.TALL_GRASS !== undefined ? B.TALL_GRASS : 37;
      var POPPY = B.POPPY !== undefined ? B.POPPY : 38;
      var DANDELION = B.DANDELION !== undefined ? B.DANDELION : 39;
      var SUGAR_CANE = B.SUGAR_CANE !== undefined ? B.SUGAR_CANE : 40;
      var LADDER = B.LADDER !== undefined ? B.LADDER : 41;
      var OAK_LEAVES = B.OAK_LEAVES !== undefined ? B.OAK_LEAVES : 16;
      var BIRCH_LEAVES = B.BIRCH_LEAVES !== undefined ? B.BIRCH_LEAVES : 19;
      var SPRUCE_LEAVES = B.SPRUCE_LEAVES !== undefined ? B.SPRUCE_LEAVES : 22;
      var GLOWSTONE = B.GLOWSTONE !== undefined ? B.GLOWSTONE : 45;
      var PORTAL = B.PORTAL !== undefined ? B.PORTAL : 46;
      var OAK_SLAB = B.OAK_SLAB !== undefined ? B.OAK_SLAB : 50;
      var COBBLE_SLAB = B.COBBLE_SLAB !== undefined ? B.COBBLE_SLAB : 51;
      var END_PORTAL = B.END_PORTAL !== undefined ? B.END_PORTAL : 62;
      var JUNGLE_LEAVES = B.JUNGLE_LEAVES !== undefined ? B.JUNGLE_LEAVES : 192;
      var ACACIA_LEAVES = B.ACACIA_LEAVES !== undefined ? B.ACACIA_LEAVES : 196;
      var CHERRY_LEAVES = B.CHERRY_LEAVES !== undefined ? B.CHERRY_LEAVES : 201;

      for (var id = 1; id < 256; id++) {
        var info = defs[id] || null;
        if (!info) continue;
        var cm = info.customModel || null;
        var fluid = !!(info.fluid || id === WATER || id === LAVA);
        var portal = !!(info.isPortal || id === PORTAL);
        var endPortal = !!(cm === 'end_portal' || id === END_PORTAL);
        var translucent = !!(info.translucent || fluid || portal || endPortal || id === GLASS || id === ICE);
        var slab = !!(info.isSlab || id === OAK_SLAB || id === COBBLE_SLAB);
        var cross = !info.isFire && !!(info.cross || id === TALL_GRASS || id === POPPY || id === DANDELION || id === SUGAR_CANE);
        var leaves = !!(cm === 'leaves' || id === OAK_LEAVES || id === BIRCH_LEAVES || id === SPRUCE_LEAVES || id === JUNGLE_LEAVES || id === ACACIA_LEAVES || id === CHERRY_LEAVES);
        var cutout = !!(info.cutout || cross || leaves || id === TORCH || id === LADDER);

        if (fluid) isFluidBlock[id] = 1;
        if (portal) isPortalBlock[id] = 1;
        if (endPortal) isEndPortalBlock[id] = 1;
        if (translucent) isTranslucentBlock[id] = 1;
        if (slab) isSlabBlock[id] = 1;
        if (cross) isCrossBlock[id] = 1;
        if (cutout) isCutoutBlock[id] = 1;
        if (info.directional || id === FURNACE || id === FURNACE_LIT) isDirectionalBlock[id] = 1;

        var emit = info.light ? (info.light & 15) : 0;
        if (id === GLOWSTONE || id === LAVA || endPortal) emit = 15;
        else if (id === TORCH && emit < 14) emit = 14;
        else if (id === FURNACE_LIT && emit < 13) emit = 13;
        blockEmitTable[id] = emit;

        var nonFull = !!(slab || cutout || info.isDoor || info.isFence || info.isBed || cm);
        if (info.opaque && !translucent && !nonFull) {
          isOpaqueOccluder[id] = 1;
          isSolidGreedy[id] = 1;
        }
        if (info.solid && !info.climbable && id !== LADDER && !nonFull) {
          isSolidWallBlock[id] = 1;
        }
        var faces = info.faces;
        for (var f = 0; f < 6; f++) {
          faceTexTable[id * 6 + f] = (faces && faces[f] !== undefined) ? (faces[f] | 0) : 0;
        }
      }
    }

    function hydrateMcShim(scope, table) {
      if (!scope) return;
      var mc = scope.MC || (scope.MC = {});
      var defs = (table && table.defs) || {};
      var defsArr = new Array(256);
      for (var k in defs) {
        if (Object.prototype.hasOwnProperty.call(defs, k)) {
          var id = k | 0;
          if (id >= 0 && id < 256) defsArr[id] = defs[k];
        }
      }
      mc.CONST = (table && table.consts) || { CHUNK_X: 16, CHUNK_Y: 128, CHUNK_Z: 16 };
      mc.BLOCKS = (table && table.blocks) || {};
      mc.TEX = (table && table.tex) || {};
      mc.BIOME_DATA = (table && table.biomeData) || null;
      mc.BLOCK_DEFS = defsArr;
      mc.Registry = {
        isBlock: function (id) { return !!(id > 0 && id < 256 && defsArr[id]); },
        getBlockInfo: function (id) { return (id >= 0 && id < 256) ? (defsArr[id] || null) : null; },
        getFaceTex: function (blockId, faceDir) {
          var info = defsArr[blockId];
          if (!info || !info.faces) return 0;
          var dir = (faceDir >= 0 && faceDir < 6) ? faceDir : 0;
          return info.faces[dir] | 0;
        },
      };
    }

    function normalizeNeighborChunk(entry) {
      if (!entry || !entry.blocks) return null;
      return {
        blocks: entry.blocks,
        meta: entry.meta || null,
        light: entry.light || null,
        biomes: entry.biomes || null,
        generated: entry.generated !== false,
        lit: entry.lit !== false,
      };
    }

    function createNeighborWorldAdapter(cx, cz, selfChunk, neighbors) {
      var grid = new Array(9);
      grid[4] = selfChunk;
      if (neighbors) {
        if (Array.isArray(neighbors)) {
          for (var i = 0; i < 9; i++) {
            if (i !== 4 && neighbors[i]) grid[i] = normalizeNeighborChunk(neighbors[i]);
          }
        } else if (typeof neighbors === 'object') {
          var specs = [
            [0, -1, -1, ['nxnz', 'nw', '-1,-1']],
            [1,  0, -1, ['nz',   'n',  '0,-1']],
            [2,  1, -1, ['pxnz', 'ne', '1,-1', '+1,-1']],
            [3, -1,  0, ['nx',   'w',  '-1,0']],
            [5,  1,  0, ['px',   'e',  '1,0',  '+1,0']],
            [6, -1,  1, ['nxpz', 'sw', '-1,1', '-1,+1']],
            [7,  0,  1, ['pz',   's',  '0,1',  '0,+1']],
            [8,  1,  1, ['pxpz', 'se', '1,1',  '+1,+1']],
          ];
          for (var s = 0; s < specs.length; s++) {
            var idx = specs[s][0];
            var ox = specs[s][1];
            var oz = specs[s][2];
            var aliases = specs[s][3];
            var found = neighbors[(cx + ox) + ',' + (cz + oz)];
            if (!found) {
              for (var a = 0; a < aliases.length; a++) {
                if (neighbors[aliases[a]]) { found = neighbors[aliases[a]]; break; }
              }
            }
            if (found) grid[idx] = normalizeNeighborChunk(found);
          }
        }
      }
      return {
        getChunk: function (qx, qz) {
          var ox = (qx | 0) - cx;
          var oz = (qz | 0) - cz;
          if (ox < -1 || ox > 1 || oz < -1 || oz > 1) return null;
          return grid[(oz + 1) * 3 + (ox + 1)] || null;
        },
      };
    }

    function standaloneBuildChunkMesh(worldAdapter, chunk, smoothLighting) {
      var CHUNK_Y = (state.consts && state.consts.CHUNK_Y) || 128;
      var B = state.blocksMap || {};
      var T = state.texMap || {};
      var GRASS = B.GRASS !== undefined ? B.GRASS : 1;
      var ICE = B.ICE !== undefined ? B.ICE : 10;
      var BEDROCK = B.BEDROCK !== undefined ? B.BEDROCK : 11;
      var WATER = B.WATER !== undefined ? B.WATER : 12;
      var LAVA = B.LAVA !== undefined ? B.LAVA : 13;
      var OAK_LEAVES = B.OAK_LEAVES !== undefined ? B.OAK_LEAVES : 16;
      var FURNACE_LIT = B.FURNACE_LIT !== undefined ? B.FURNACE_LIT : 30;
      var TORCH = B.TORCH !== undefined ? B.TORCH : 32;
      var GLASS = B.GLASS !== undefined ? B.GLASS : 33;
      var TALL_GRASS = B.TALL_GRASS !== undefined ? B.TALL_GRASS : 37;
      var LADDER = B.LADDER !== undefined ? B.LADDER : 41;
      var OBSIDIAN = B.OBSIDIAN !== undefined ? B.OBSIDIAN : 43;
      var PORTAL = B.PORTAL !== undefined ? B.PORTAL : 46;
      var STONE_BRICKS = B.STONE_BRICKS !== undefined ? B.STONE_BRICKS : 79;
      var JUNGLE_LEAVES = B.JUNGLE_LEAVES !== undefined ? B.JUNGLE_LEAVES : 192;
      var ACACIA_LEAVES = B.ACACIA_LEAVES !== undefined ? B.ACACIA_LEAVES : 196;
      var TERRACOTTA = B.TERRACOTTA !== undefined ? B.TERRACOTTA : 197;
      var CHERRY_LEAVES = B.CHERRY_LEAVES !== undefined ? B.CHERRY_LEAVES : 201;

      var hasGrayGrassTop = T.GRASS_TOP_GRAY !== undefined;
      var hasGrassSideOverlay = T.GRASS_SIDE_OVERLAY !== undefined;
      var hasGrayOakLeaves = T.LEAVES_OAK_GRAY !== undefined;
      var TEX_DIRT = T.DIRT !== undefined ? T.DIRT : 2;
      var TEX_GRASS_TOP_GRAY = hasGrayGrassTop ? T.GRASS_TOP_GRAY : 0;
      var TEX_GRASS_SIDE_OVERLAY = hasGrassSideOverlay ? T.GRASS_SIDE_OVERLAY : 100;
      var TEX_LEAVES_OAK_GRAY = hasGrayOakLeaves ? T.LEAVES_OAK_GRAY : 18;
      var TEX_JUNGLE_LEAVES_GRAY = T.JUNGLE_LEAVES_GRAY !== undefined ? T.JUNGLE_LEAVES_GRAY : 151;
      var TEX_ACACIA_LEAVES_GRAY = T.ACACIA_LEAVES_GRAY !== undefined ? T.ACACIA_LEAVES_GRAY : 157;
      var TEX_CHERRY_LEAVES = T.CHERRY_LEAVES !== undefined ? T.CHERRY_LEAVES : 170;
      var TEX_END_PORTAL = T.END_PORTAL_STARFIELD !== undefined ? T.END_PORTAL_STARFIELD : 81;

      var cx = chunk.cx | 0;
      var cz = chunk.cz | 0;
      var wx0 = cx * CHUNK_X;
      var wz0 = cz * CHUNK_Z;
      var blocks = chunk.blocks;
      var meta = chunk.meta || null;
      var light = chunk.light || null;
      var biomes = chunk.biomes || null;

      var solidMinY = CHUNK_Y, solidMaxY = -1;
      var transMinY = CHUNK_Y, transMaxY = -1;
      var specialMinY = CHUNK_Y, specialMaxY = -1;
      var hasPortal = false;
      var hasEndPortal = false;

      for (var y = 0; y < CHUNK_Y; y++) {
        var yOff = y << 8;
        var ySolid = false, yTrans = false, ySpecial = false;
        for (var i = yOff, end = yOff + 256; i < end; i++) {
          var bid = blocks[i];
          if (bid === 0) continue;
          if (isSolidGreedy[bid]) {
            ySolid = true;
          } else if (isCutoutBlock[bid] || isSlabBlock[bid]) {
            ySpecial = true;
          } else if (isTranslucentBlock[bid]) {
            yTrans = true;
            if (isPortalBlock[bid]) hasPortal = true;
            if (isEndPortalBlock[bid]) hasEndPortal = true;
          } else {
            ySpecial = true;
          }
        }
        if (ySolid) { if (y < solidMinY) solidMinY = y; solidMaxY = y; }
        if (yTrans) { if (y < transMinY) transMinY = y; transMaxY = y; }
        if (ySpecial) { if (y < specialMinY) specialMinY = y; specialMaxY = y; }
      }

      if (solidMaxY < 0 && transMaxY < 0 && specialMaxY < 0) {
        return {
          solidVerts: new Float32Array(0), solidIndices: new Uint32Array(0),
          cutoutVerts: new Float32Array(0), cutoutIndices: new Uint32Array(0),
          transVerts: new Float32Array(0), transIndices: new Uint32Array(0),
          enchantTables: null, cx: cx, cz: cz,
        };
      }

      if (CHUNK_X * CHUNK_Y > maskCap) {
        maskCap = CHUNK_X * CHUNK_Y;
        maskA = new Uint32Array(maskCap);
        maskB = new Uint32Array(maskCap);
      }

      var nbrBlocks = new Array(9);
      var nbrMeta = new Array(9);
      var nbrLight = new Array(9);
      var nbrBiomes = new Array(9);
      for (var oz = -1; oz <= 1; oz++) {
        for (var ox = -1; ox <= 1; ox++) {
          var nIdx = (oz + 1) * 3 + (ox + 1);
          var nc = worldAdapter ? worldAdapter.getChunk(cx + ox, cz + oz) : (ox === 0 && oz === 0 ? chunk : null);
          var ready = !!(nc && nc.blocks && nc.generated !== false);
          nbrBlocks[nIdx] = ready ? nc.blocks : null;
          nbrMeta[nIdx] = (ready && nc.meta) ? nc.meta : null;
          nbrLight[nIdx] = (nc && nc.light && nc.lit !== false) ? nc.light : null;
          nbrBiomes[nIdx] = (ready && nc.biomes) ? nc.biomes : null;
        }
      }

      function sampleBlock(lx, ly, lz, fallback) {
        if (ly < 0) return BEDROCK;
        if (ly >= CHUNK_Y) return 0;
        if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
          return blocks[(ly << 8) | (lz << 4) | lx];
        }
        var sox = 1, soz = 1, sx = lx, sz = lz;
        if (sx < 0) { sox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { sox = 2; sx -= CHUNK_X; }
        if (sz < 0) { soz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { soz = 2; sz -= CHUNK_Z; }
        var arr = nbrBlocks[soz * 3 + sox];
        return arr ? arr[(ly << 8) | (sz << 4) | sx] : fallback;
      }

      function sampleMeta(lx, ly, lz) {
        if (ly < 0 || ly >= CHUNK_Y) return 0;
        if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
          return meta ? meta[(ly << 8) | (lz << 4) | lx] : 0;
        }
        var sox = 1, soz = 1, sx = lx, sz = lz;
        if (sx < 0) { sox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { sox = 2; sx -= CHUNK_X; }
        if (sz < 0) { soz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { soz = 2; sz -= CHUNK_Z; }
        var marr = nbrMeta[soz * 3 + sox];
        return marr ? marr[(ly << 8) | (sz << 4) | sx] : 0;
      }

      function sampleBiome(lx, lz) {
        if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
          return biomes ? (biomes[(lz << 4) | lx] & 31) : 2;
        }
        var sox = 1, soz = 1, sx = lx, sz = lz;
        if (sx < 0) { sox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { sox = 2; sx -= CHUNK_X; }
        if (sz < 0) { soz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { soz = 2; sz -= CHUNK_Z; }
        var barr = nbrBiomes[soz * 3 + sox];
        return barr ? (barr[(sz << 4) | sx] & 31) : 2;
      }

      function sampleLight(lx, ly, lz) {
        if (ly >= CHUNK_Y) return 240;
        if (ly < 0) return 0;
        if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
          return light ? light[(ly << 8) | (lz << 4) | lx] : 240;
        }
        var sox = 1, soz = 1, sx = lx, sz = lz;
        if (sx < 0) { sox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { sox = 2; sx -= CHUNK_X; }
        if (sz < 0) { soz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { soz = 2; sz -= CHUNK_Z; }
        var larr = nbrLight[soz * 3 + sox];
        if (larr) return larr[(ly << 8) | (sz << 4) | sx];
        var clx = lx < 0 ? 0 : (lx >= CHUNK_X ? CHUNK_X - 1 : lx);
        var clz = lz < 0 ? 0 : (lz >= CHUNK_Z ? CHUNK_Z - 1 : lz);
        if (!light) return 240;
        var cIdx = (ly << 8) | (clz << 4) | clx;
        if (!isOpaqueOccluder[blocks[cIdx]]) return light[cIdx];
        if (ly + 1 < CHUNK_Y) {
          var upIdx = ((ly + 1) << 8) | (clz << 4) | clx;
          if (!isOpaqueOccluder[blocks[upIdx]]) return light[upIdx];
        }
        return 240;
      }

      function calcAO(s1, s2, c) { return (s1 && s2) ? 0 : (3 - (s1 + s2 + c)); }
      function opaqueForAO(lx, ly, lz) { return isOpaqueOccluder[sampleBlock(lx, ly, lz, 0)]; }
      function smoothCornerLight(cL, s1O, lS1, s2O, lS2, cO, lC) {
        var sumSky = (cL >> 4) & 15, sumBlk = cL & 15, count = 1;
        if (!s1O) { sumSky += (lS1 >> 4) & 15; sumBlk += lS1 & 15; count++; }
        if (!s2O) { sumSky += (lS2 >> 4) & 15; sumBlk += lS2 & 15; count++; }
        if ((!s1O || !s2O) && !cO) { sumSky += (lC >> 4) & 15; sumBlk += lC & 15; count++; }
        return (Math.round(sumSky / count) << 4) | Math.round(sumBlk / count);
      }

      var cAO = new Uint8Array(4);
      var cLight = new Uint8Array(4);
      function computeFaceCorners(ax, ay, az, udx, udy, udz, vdx, vdy, vdz, minBlk) {
        var lCenter = sampleLight(ax, ay, az);
        if (!smoothLighting) {
          var flat = lCenter;
          if (minBlk > 0 && (flat & 15) < minBlk) flat = (flat & 240) | minBlk;
          cAO[0] = 3; cAO[1] = 3; cAO[2] = 3; cAO[3] = 3;
          cLight[0] = flat; cLight[1] = flat; cLight[2] = flat; cLight[3] = flat;
          return;
        }
        var um = opaqueForAO(ax - udx, ay - udy, az - udz);
        var up = opaqueForAO(ax + udx, ay + udy, az + udz);
        var vm = opaqueForAO(ax - vdx, ay - vdy, az - vdz);
        var vp = opaqueForAO(ax + vdx, ay + vdy, az + vdz);
        var c0 = opaqueForAO(ax - udx - vdx, ay - udy - vdy, az - udz - vdz);
        var c1 = opaqueForAO(ax + udx - vdx, ay + udy - vdy, az + udz - vdz);
        var c2 = opaqueForAO(ax + udx + vdx, ay + udy + vdy, az + udz + vdz);
        var c3 = opaqueForAO(ax - udx + vdx, ay - udy + vdy, az - udz + vdz);
        cAO[0] = calcAO(um, vm, c0);
        cAO[1] = calcAO(up, vm, c1);
        cAO[2] = calcAO(up, vp, c2);
        cAO[3] = calcAO(um, vp, c3);

        var lUm = um ? 0 : sampleLight(ax - udx, ay - udy, az - udz);
        var lUp = up ? 0 : sampleLight(ax + udx, ay + udy, az + udz);
        var lVm = vm ? 0 : sampleLight(ax - vdx, ay - vdy, az - vdz);
        var lVp = vp ? 0 : sampleLight(ax + vdx, ay + vdy, az + vdz);
        var lC0 = ((um && vm) || c0) ? 0 : sampleLight(ax - udx - vdx, ay - udy - vdy, az - udz - vdz);
        var lC1 = ((up && vm) || c1) ? 0 : sampleLight(ax + udx - vdx, ay + udy - vdy, az + udz - vdz);
        var lC2 = ((up && vp) || c2) ? 0 : sampleLight(ax + udx + vdx, ay + udy + vdy, az + udz + vdz);
        var lC3 = ((um && vp) || c3) ? 0 : sampleLight(ax - udx + vdx, ay - udy + vdy, az - udz + vdz);

        var p0 = smoothCornerLight(lCenter, um, lUm, vm, lVm, c0, lC0);
        var p1 = smoothCornerLight(lCenter, up, lUp, vm, lVm, c1, lC1);
        var p2 = smoothCornerLight(lCenter, up, lUp, vp, lVp, c2, lC2);
        var p3 = smoothCornerLight(lCenter, um, lUm, vp, lVp, c3, lC3);
        if (minBlk > 0) {
          if ((p0 & 15) < minBlk) p0 = (p0 & 240) | minBlk;
          if ((p1 & 15) < minBlk) p1 = (p1 & 240) | minBlk;
          if ((p2 & 15) < minBlk) p2 = (p2 & 240) | minBlk;
          if ((p3 & 15) < minBlk) p3 = (p3 & 240) | minBlk;
        }
        cLight[0] = p0; cLight[1] = p1; cLight[2] = p2; cLight[3] = p3;
      }

      function sweepGreedy(uSize, vStart, vEnd, emitFn, checkAO) {
        for (var v = vStart; v <= vEnd; v++) {
          var vRow = v * uSize;
          for (var u = 0; u < uSize;) {
            var a = maskA[vRow + u];
            if (a === 0) { u++; continue; }
            var b = maskB[vRow + u];
            var l0 = b & 255, l1 = (b >>> 8) & 255, l2 = (b >>> 16) & 255, l3 = (b >>> 24) & 255;
            var canMergeU = (l0 === l1 && l3 === l2);
            var canMergeV = (l0 === l3 && l1 === l2);
            if (checkAO) {
              var ao0 = (a >>> 8) & 3, ao1 = (a >>> 10) & 3, ao2 = (a >>> 12) & 3, ao3 = (a >>> 14) & 3;
              if (ao0 !== ao1 || ao3 !== ao2) canMergeU = false;
              if (ao0 !== ao3 || ao1 !== ao2) canMergeV = false;
            }
            var w = 1;
            if (canMergeU) {
              while (u + w < uSize && maskA[vRow + u + w] === a && maskB[vRow + u + w] === b) w++;
            }
            var h = 1;
            if (canMergeV) {
              outer: while (v + h <= vEnd) {
                var rOff = (v + h) * uSize + u;
                for (var k = 0; k < w; k++) {
                  if (maskA[rOff + k] !== a || maskB[rOff + k] !== b) break outer;
                }
                h++;
              }
            }
            for (var dv = 0; dv < h; dv++) {
              var cOff = (v + dv) * uSize + u;
              for (var du = 0; du < w; du++) maskA[cOff + du] = 0;
            }
            emitFn(a, b, u, v, w, h);
            u += w;
          }
        }
      }

      solidVBuf.len = 0; solidIBuf.len = 0;
      cutoutVBuf.len = 0; cutoutIBuf.len = 0;
      transVBuf.len = 0; transIBuf.len = 0;
      var pos = [0, 0, 0];

      // Pass 1: Solid Opaque Greedy Mesh (9 floats/vert)
      if (solidMaxY >= 0) {
        for (var f = 0; f < 6; f++) {
          var face = FACES[f];
          var axis = face.axis, uAxis = face.uAxis, vAxis = face.vAxis;
          var nx = face.nx, ny = face.ny, nz = face.nz;
          var uSize = CHUNK_X;
          var dStart = axis === 1 ? solidMinY : 0;
          var dEnd = axis === 1 ? solidMaxY : (axis === 0 ? CHUNK_X - 1 : CHUNK_Z - 1);
          var vStart = vAxis === 1 ? solidMinY : 0;
          var vEnd = vAxis === 1 ? solidMaxY : CHUNK_Z - 1;
          var udx = uAxis === 0 ? 1 : 0, udy = uAxis === 1 ? 1 : 0, udz = uAxis === 2 ? 1 : 0;
          var vdx = vAxis === 0 ? 1 : 0, vdy = vAxis === 1 ? 1 : 0, vdz = vAxis === 2 ? 1 : 0;

          for (var d = dStart; d <= dEnd; d++) {
            var anyFace = false;
            for (var v = vStart; v <= vEnd; v++) {
              var rowOff = v * uSize;
              for (var u = 0; u < uSize; u++) {
                pos[axis] = d; pos[uAxis] = u; pos[vAxis] = v;
                var lx = pos[0], ly = pos[1], lz = pos[2];
                var idx = (ly << 8) | (lz << 4) | lx;
                var id = blocks[idx];
                if (!isSolidGreedy[id]) { maskA[rowOff + u] = 0; continue; }
                var nid = sampleBlock(lx + nx, ly + ny, lz + nz, BEDROCK);
                if (isOpaqueOccluder[nid]) { maskA[rowOff + u] = 0; continue; }

                var tex = faceTexTable[id * 6 + f];
                var tint15 = 0;
                var minBlk = blockEmitTable[id] >= 15 ? 15 : 0;
                if (isDirectionalBlock[id] && f >= 2) {
                  var m = meta ? meta[idx] : 0;
                  var frontFace = FACING_TO_FACE[m & 3];
                  if (f === frontFace) {
                    tex = faceTexTable[id * 6 + 4];
                    if (id === FURNACE_LIT) minBlk = 14;
                  } else {
                    tex = faceTexTable[id * 6 + 2];
                  }
                }
                var grassSideOverlayTint = 0;
                if (id === GRASS) {
                  if (f === 0 && hasGrayGrassTop) {
                    tex = TEX_GRASS_TOP_GRAY;
                    tint15 = biomeGrassTint15[sampleBiome(lx, lz)];
                  } else if (f >= 2 && hasGrassSideOverlay) {
                    tex = TEX_DIRT;
                    tint15 = 0;
                    grassSideOverlayTint = biomeGrassTint15[sampleBiome(lx, lz)];
                  }
                } else if (id === STONE_BRICKS && T.STONE_BRICKS !== undefined) {
                  tex = (T.STONE_BRICKS | 0) + ((meta ? meta[idx] : 0) & 3);
                } else if (id === TERRACOTTA && T.TERRACOTTA_0 !== undefined) {
                  tex = (T.TERRACOTTA_0 | 0) + ((meta ? meta[idx] : 0) & 7);
                }

                computeFaceCorners(lx + nx, ly + ny, lz + nz, udx, udy, udz, vdx, vdy, vdz, minBlk);
                var submerged = (nid === WATER) ? 1 : 0;
                if (grassSideOverlayTint !== 0) {
                  var oPlaneD = d + face.off + (nx + nz) * 0.0015;
                  var oSub = submerged ? SUBMERGED_BIT : 0;
                  var oTintShift = (grassSideOverlayTint & 0x7FFF) << 8;
                  var oPos = [0, 0, 0];
                  oPos[axis] = oPlaneD;
                  oPos[uAxis] = u;     oPos[vAxis] = v;     var ox0 = oPos[0] + wx0, oy0 = oPos[1], oz0 = oPos[2] + wz0;
                  oPos[uAxis] = u + 1; oPos[vAxis] = v;     var ox1 = oPos[0] + wx0, oy1 = oPos[1], oz1 = oPos[2] + wz0;
                  oPos[uAxis] = u + 1; oPos[vAxis] = v + 1; var ox2 = oPos[0] + wx0, oy2 = oPos[1], oz2 = oPos[2] + wz0;
                  oPos[uAxis] = u;     oPos[vAxis] = v + 1; var ox3 = oPos[0] + wx0, oy3 = oPos[1], oz3 = oPos[2] + wz0;
                  var ou0 = face.flipU ? 1 : 0, ou1 = face.flipU ? 0 : 1;
                  emitLitQuad9(cutoutVBuf, cutoutIBuf, face, ox0, oy0, oz0, ox1, oy1, oz1, ox2, oy2, oz2, ox3, oy3, oz3, ou0, 1, ou1, 1, ou1, 0, ou0, 0, TEX_GRASS_SIDE_OVERLAY, AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]], oSub | oTintShift | cLight[0], oSub | oTintShift | cLight[1], oSub | oTintShift | cLight[2], oSub | oTintShift | cLight[3]);
                }
                maskA[rowOff + u] = (((tex + 1) & 255) | (cAO[0] << 8) | (cAO[1] << 10) | (cAO[2] << 12) | (cAO[3] << 14) | ((tint15 & 0x7FFF) << 16) | (submerged << 31)) >>> 0;
                maskB[rowOff + u] = (cLight[0] | (cLight[1] << 8) | (cLight[2] << 16) | (cLight[3] << 24)) >>> 0;
                anyFace = true;
              }
            }
            if (!anyFace) continue;
            var planeD = d + face.off;
            sweepGreedy(uSize, vStart, vEnd, function (a, b, su, sv, w, h) {
              var gTex = (a & 255) - 1;
              var a0 = AO_CURVE[(a >>> 8) & 3], a1 = AO_CURVE[(a >>> 10) & 3], a2 = AO_CURVE[(a >>> 12) & 3], a3 = AO_CURVE[(a >>> 14) & 3];
              var tintShift = ((a >>> 16) & 0x7FFF) << 8;
              var submergedShift = (a >>> 31) ? SUBMERGED_BIT : 0;
              var l0 = submergedShift | tintShift | (b & 255), l1 = submergedShift | tintShift | ((b >>> 8) & 255), l2 = submergedShift | tintShift | ((b >>> 16) & 255), l3 = submergedShift | tintShift | ((b >>> 24) & 255);
              pos[axis] = planeD;
              pos[uAxis] = su;     pos[vAxis] = sv;     var x0 = pos[0] + wx0, y0 = pos[1], z0 = pos[2] + wz0;
              pos[uAxis] = su + w; pos[vAxis] = sv;     var x1 = pos[0] + wx0, y1 = pos[1], z1 = pos[2] + wz0;
              pos[uAxis] = su + w; pos[vAxis] = sv + h; var x2 = pos[0] + wx0, y2 = pos[1], z2 = pos[2] + wz0;
              pos[uAxis] = su;     pos[vAxis] = sv + h; var x3 = pos[0] + wx0, y3 = pos[1], z3 = pos[2] + wz0;
              var u0, v0, u1, v1, u2, v2, u3, v3;
              if (face.side) {
                if (face.flipU) { u0 = w; v0 = h; u1 = 0; v1 = h; u2 = 0; v2 = 0; u3 = w; v3 = 0; }
                else { u0 = 0; v0 = h; u1 = w; v1 = h; u2 = w; v2 = 0; u3 = 0; v3 = 0; }
              } else {
                u0 = 0; v0 = 0; u1 = w; v1 = 0; u2 = w; v2 = h; u3 = 0; v3 = h;
              }
              emitLitQuad9(solidVBuf, solidIBuf, face, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, gTex, a0, a1, a2, a3, l0, l1, l2, l3);
            }, true);
          }
        }
      }

      // Pass 2: Cutout / Flora / Torch / Ladder / Leaves / Slabs (9 floats/vert)
      if (specialMaxY >= 0) {
        for (var sy = specialMinY; sy <= specialMaxY; sy++) {
          var syOff = sy << 8;
          for (var sz = 0; sz < CHUNK_Z; sz++) {
            var szOff = syOff | (sz << 4);
            for (var sx = 0; sx < CHUNK_X; sx++) {
              var sIdx = szOff | sx;
              var sid = blocks[sIdx];
              if (sid === 0 || isSolidGreedy[sid] || (isTranslucentBlock[sid] && !isCutoutBlock[sid])) continue;
              var wx = wx0 + sx, wy = sy, wz = wz0 + sz;
              var sm = meta ? meta[sIdx] : 0;

              if (isCrossBlock[sid]) {
                var cTex = faceTexTable[sid * 6 + 2];
                var baseL = sampleLight(sx, sy, sz);
                var pl = (sid === TALL_GRASS) ? packLightTint(baseL, biomeTallGrassTint15[sampleBiome(sx, sz)]) : baseL;
                var cx0 = wx + 0.15, cx1 = wx + 0.85, cz0 = wz + 0.15, cz1 = wz + 0.85;
                ensureFloatCap(cutoutVBuf, 72);
                ensureUint32Cap(cutoutIBuf, 24);
                var cd = cutoutVBuf.data, cid = cutoutIBuf.data;
                var vo = cutoutVBuf.len, io = cutoutIBuf.len, vb = (vo / 9) | 0;
                cd[vo++] = cx0; cd[vo++] = wy;     cd[vo++] = cz0; cd[vo++] = 0; cd[vo++] = 1; cd[vo++] = cTex; cd[vo++] = 0; cd[vo++] = 1.0; cd[vo++] = pl;
                cd[vo++] = cx1; cd[vo++] = wy;     cd[vo++] = cz1; cd[vo++] = 1; cd[vo++] = 1; cd[vo++] = cTex; cd[vo++] = 0; cd[vo++] = 1.0; cd[vo++] = pl;
                cd[vo++] = cx1; cd[vo++] = wy + 1; cd[vo++] = cz1; cd[vo++] = 1; cd[vo++] = 0; cd[vo++] = cTex; cd[vo++] = 0; cd[vo++] = 1.0; cd[vo++] = pl;
                cd[vo++] = cx0; cd[vo++] = wy + 1; cd[vo++] = cz0; cd[vo++] = 0; cd[vo++] = 0; cd[vo++] = cTex; cd[vo++] = 0; cd[vo++] = 1.0; cd[vo++] = pl;
                cid[io++] = vb; cid[io++] = vb + 1; cid[io++] = vb + 2; cid[io++] = vb; cid[io++] = vb + 2; cid[io++] = vb + 3;
                cid[io++] = vb; cid[io++] = vb + 2; cid[io++] = vb + 1; cid[io++] = vb; cid[io++] = vb + 3; cid[io++] = vb + 2;
                vb += 4;
                cd[vo++] = cx0; cd[vo++] = wy;     cd[vo++] = cz1; cd[vo++] = 0; cd[vo++] = 1; cd[vo++] = cTex; cd[vo++] = 0; cd[vo++] = 1.0; cd[vo++] = pl;
                cd[vo++] = cx1; cd[vo++] = wy;     cd[vo++] = cz0; cd[vo++] = 1; cd[vo++] = 1; cd[vo++] = cTex; cd[vo++] = 0; cd[vo++] = 1.0; cd[vo++] = pl;
                cd[vo++] = cx1; cd[vo++] = wy + 1; cd[vo++] = cz0; cd[vo++] = 1; cd[vo++] = 0; cd[vo++] = cTex; cd[vo++] = 0; cd[vo++] = 1.0; cd[vo++] = pl;
                cd[vo++] = cx0; cd[vo++] = wy + 1; cd[vo++] = cz1; cd[vo++] = 0; cd[vo++] = 0; cd[vo++] = cTex; cd[vo++] = 0; cd[vo++] = 1.0; cd[vo++] = pl;
                cid[io++] = vb; cid[io++] = vb + 1; cid[io++] = vb + 2; cid[io++] = vb; cid[io++] = vb + 2; cid[io++] = vb + 3;
                cid[io++] = vb; cid[io++] = vb + 2; cid[io++] = vb + 1; cid[io++] = vb; cid[io++] = vb + 3; cid[io++] = vb + 2;
                cutoutVBuf.len = vo; cutoutIBuf.len = io;
                continue;
              }

              if (sid === TORCH) {
                var tTex = faceTexTable[sid * 6 + 2];
                var vLight = sampleLight(sx, sy, sz);
                var tpl = (vLight & 240) | Math.max(vLight & 15, 14);
                var tx0 = wx + 0.4375, tx1 = wx + 0.5625, ty0 = wy, ty1 = wy + 0.6875, tz0 = wz + 0.4375, tz1 = wz + 0.5625;
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 0, tx0, ty0, tz0, tx1, ty1, tz1, 0.4375, 0.5625, 0.25, 0.375, tTex, 1, 1, 1, 1, tpl, tpl, tpl, tpl);
                for (var sf = 2; sf < 6; sf++) {
                  emitBoxFace9(cutoutVBuf, cutoutIBuf, sf, tx0, ty0, tz0, tx1, ty1, tz1, 0.4375, 0.5625, 0.25, 1.0, tTex, 1, 1, 1, 1, tpl, tpl, tpl, tpl);
                }
                continue;
              }

              if (sid === LADDER) {
                var lTex = faceTexTable[sid * 6 + 2];
                var lpl = sampleLight(sx, sy, sz);
                var wNZ = isSolidWallBlock[sampleBlock(sx, sy, sz - 1, 0)];
                var wPZ = isSolidWallBlock[sampleBlock(sx, sy, sz + 1, 0)];
                var wNX = isSolidWallBlock[sampleBlock(sx - 1, sy, sz, 0)];
                var wPX = isSolidWallBlock[sampleBlock(sx + 1, sy, sz, 0)];
                var side = 0;
                if (sm > 0) { var lf = sm & 3; side = lf === 0 ? 1 : (lf === 1 ? 2 : (lf === 2 ? 4 : 3)); }
                else if (wNZ) side = 1; else if (wPZ) side = 2; else if (wNX) side = 3; else if (wPX) side = 4;
                if (side === 1) emitBoxFace9(cutoutVBuf, cutoutIBuf, 4, wx, wy, wz, wx + 1, wy + 1, wz + 0.06, 0, 1, 0, 1, lTex, 1, 1, 1, 1, lpl, lpl, lpl, lpl);
                else if (side === 2) emitBoxFace9(cutoutVBuf, cutoutIBuf, 5, wx, wy, wz + 0.94, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, lTex, 1, 1, 1, 1, lpl, lpl, lpl, lpl);
                else if (side === 3) emitBoxFace9(cutoutVBuf, cutoutIBuf, 2, wx, wy, wz, wx + 0.06, wy + 1, wz + 1, 0, 1, 0, 1, lTex, 1, 1, 1, 1, lpl, lpl, lpl, lpl);
                else if (side === 4) emitBoxFace9(cutoutVBuf, cutoutIBuf, 3, wx + 0.94, wy, wz, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, lTex, 1, 1, 1, 1, lpl, lpl, lpl, lpl);
                else {
                  emitBoxFace9(cutoutVBuf, cutoutIBuf, 4, wx, wy, wz, wx + 1, wy + 1, wz + 0.06, 0, 1, 0, 1, lTex, 1, 1, 1, 1, lpl, lpl, lpl, lpl);
                  emitBoxFace9(cutoutVBuf, cutoutIBuf, 5, wx, wy, wz + 0.06, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, lTex, 1, 1, 1, 1, lpl, lpl, lpl, lpl);
                }
                continue;
              }

              if (isSlabBlock[sid]) {
                var topSlab = (sm & 8) !== 0;
                var sy0 = topSlab ? wy + 0.5 : wy;
                var sy1 = topSlab ? wy + 1.0 : wy + 0.5;
                for (var slf = 0; slf < 6; slf++) {
                  var sFace = FACES[slf];
                  var slNid = sampleBlock(sx + sFace.nx, sy + sFace.ny, sz + sFace.nz, BEDROCK);
                  var slSub = (slNid === WATER) ? SUBMERGED_BIT : 0;
                  var slTex = faceTexTable[sid * 6 + slf];
                  var sUdx = sFace.uAxis === 0 ? 1 : 0, sUdy = sFace.uAxis === 1 ? 1 : 0, sUdz = sFace.uAxis === 2 ? 1 : 0;
                  var sVdx = sFace.vAxis === 0 ? 1 : 0, sVdy = sFace.vAxis === 1 ? 1 : 0, sVdz = sFace.vAxis === 2 ? 1 : 0;
                  computeFaceCorners(sx + sFace.nx, sy + sFace.ny, sz + sFace.nz, sUdx, sUdy, sUdz, sVdx, sVdy, sVdz, 0);
                  emitBoxFace9(solidVBuf, solidIBuf, slf, wx, sy0, wz, wx + 1, sy1, wz + 1, 0, 1, slf >= 2 ? (topSlab ? 0 : 0.5) : 0, slf >= 2 ? (topSlab ? 0.5 : 1) : 1, slTex, AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]], slSub | cLight[0], slSub | cLight[1], slSub | cLight[2], slSub | cLight[3]);
                }
                continue;
              }

              // Leaves & generic cutout/custom block fallback
              var useOakTint = (sid === OAK_LEAVES && hasGrayOakLeaves);
              var useJungleTint = (sid === JUNGLE_LEAVES);
              var useAcaciaTint = (sid === ACACIA_LEAVES);
              var isCherryLeaves = (sid === CHERRY_LEAVES);
              var leafTintShift = (!isCherryLeaves && (useOakTint || useJungleTint || useAcaciaTint)) ? (biomeFoliageTint15[sampleBiome(sx, sz)] << 8) : 0;
              var targetV = isCutoutBlock[sid] ? cutoutVBuf : solidVBuf;
              var targetI = isCutoutBlock[sid] ? cutoutIBuf : solidIBuf;
              for (var cf = 0; cf < 6; cf++) {
                var cFace = FACES[cf];
                var cnid = sampleBlock(sx + cFace.nx, sy + cFace.ny, sz + cFace.nz, BEDROCK);
                if (isOpaqueOccluder[cnid]) continue;
                var cSub = (cnid === WATER) ? SUBMERGED_BIT : 0;
                var cUdx = cFace.uAxis === 0 ? 1 : 0, cUdy = cFace.uAxis === 1 ? 1 : 0, cUdz = cFace.uAxis === 2 ? 1 : 0;
                var cVdx = cFace.vAxis === 0 ? 1 : 0, cVdy = cFace.vAxis === 1 ? 1 : 0, cVdz = cFace.vAxis === 2 ? 1 : 0;
                computeFaceCorners(sx + cFace.nx, sy + cFace.ny, sz + cFace.nz, cUdx, cUdy, cUdz, cVdx, cVdy, cVdz, 0);
                var boxTex = useOakTint ? TEX_LEAVES_OAK_GRAY : (useJungleTint ? TEX_JUNGLE_LEAVES_GRAY : (useAcaciaTint ? TEX_ACACIA_LEAVES_GRAY : (isCherryLeaves ? TEX_CHERRY_LEAVES : faceTexTable[sid * 6 + cf])));
                emitBoxFace9(targetV, targetI, cf, wx, wy, wz, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, boxTex, AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]], cSub | leafTintShift | cLight[0], cSub | leafTintShift | cLight[1], cSub | leafTintShift | cLight[2], cSub | leafTintShift | cLight[3]);
              }
            }
          }
        }
      }

      // Pass 3: Translucent Greedy Mesh (Water, Lava, Glass, Ice) + Portals (8 floats/vert)
      if (transMaxY >= 0) {
        var hasCustomFluid = false;
        var isCustomFluidCell = function (lx, ly, lz, id) {
          if ((sampleMeta(lx, ly, lz) & 15) !== 0) return true;
          if (sampleBlock(lx, ly + 1, lz, 0) !== id) {
            for (var coz = -1; coz <= 1; coz++) {
              for (var cox = -1; cox <= 1; cox++) {
                if ((cox !== 0 || coz !== 0) && sampleBlock(lx + cox, ly + 1, lz + coz, 0) === id) return true;
              }
            }
          }
          return false;
        };
        var computeFluidCornerY = function (fcx, fcy, fcz, id) {
          var sum = 0, count = 0;
          for (var foz = -1; foz <= 0; foz++) {
            for (var fox = -1; fox <= 0; fox++) {
              var fbx = fcx + fox, fbz = fcz + foz;
              if (sampleBlock(fbx, fcy + 1, fbz, 0) === id) return 1.0;
              if (sampleBlock(fbx, fcy, fbz, 0) === id) {
                var fm = sampleMeta(fbx, fcy, fbz) & 15;
                if (fm === 0) return 0.88;
                var fh = (fm & 8) ? 0.88 : Math.max(0.11, 0.88 - (fm & 7) * 0.11);
                sum += fh;
                count++;
              }
            }
          }
          return count > 0 ? (sum / count) : 0.88;
        };

        for (var tf = 0; tf < 6; tf++) {
          var tFace = FACES[tf];
          var tAxis = tFace.axis, tUAxis = tFace.uAxis, tVAxis = tFace.vAxis;
          var tnx = tFace.nx, tny = tFace.ny, tnz = tFace.nz;
          var tUSize = CHUNK_X;
          var tDStart = tAxis === 1 ? transMinY : 0;
          var tDEnd = tAxis === 1 ? transMaxY : (tAxis === 0 ? CHUNK_X - 1 : CHUNK_Z - 1);
          var tVStart = tVAxis === 1 ? transMinY : 0;
          var tVEnd = tVAxis === 1 ? transMaxY : CHUNK_Z - 1;
          var tUdx = tUAxis === 0 ? 1 : 0, tUdy = tUAxis === 1 ? 1 : 0, tUdz = tUAxis === 2 ? 1 : 0;
          var tVdx = tVAxis === 0 ? 1 : 0, tVdy = tVAxis === 1 ? 1 : 0, tVdz = tVAxis === 2 ? 1 : 0;

          for (var td = tDStart; td <= tDEnd; td++) {
            var anyTrans = false;
            for (var tv = tVStart; tv <= tVEnd; tv++) {
              var tRow = tv * tUSize;
              for (var tu = 0; tu < tUSize; tu++) {
                pos[tAxis] = td; pos[tUAxis] = tu; pos[tVAxis] = tv;
                var tlx = pos[0], tly = pos[1], tlz = pos[2];
                var tid = blocks[(tly << 8) | (tlz << 4) | tlx];
                if (!isTranslucentBlock[tid] || isPortalBlock[tid] || isEndPortalBlock[tid]) { maskA[tRow + tu] = 0; continue; }
                var fluid = isFluidBlock[tid];
                if (fluid && isCustomFluidCell(tlx, tly, tlz, tid)) {
                  hasCustomFluid = true;
                  maskA[tRow + tu] = 0;
                  continue;
                }
                var tnid = sampleBlock(tlx + tnx, tly + tny, tlz + tnz, tid);
                if (tnid === tid) { maskA[tRow + tu] = 0; continue; }
                if (fluid && tf !== 0 && (tnid === GLASS || tnid === ICE)) { maskA[tRow + tu] = 0; continue; }
                if (!(tf === 0 && fluid) && isOpaqueOccluder[tnid]) { maskA[tRow + tu] = 0; continue; }

                var topFlagBit = (tf === 0 && fluid) ? 1 : 0;
                var loweredSideBit = 0;
                if (tFace.side && fluid && sampleBlock(tlx, tly + 1, tlz, 0) !== tid) loweredSideBit = 1;
                var tMinBlk = (tid === LAVA) ? 15 : 0;
                if (tf === 0 && fluid && isOpaqueOccluder[tnid]) {
                  computeFaceCorners(tlx, tly, tlz, tUdx, tUdy, tUdz, tVdx, tVdy, tVdz, tMinBlk);
                } else {
                  computeFaceCorners(tlx + tnx, tly + tny, tlz + tnz, tUdx, tUdy, tUdz, tVdx, tVdy, tVdz, tMinBlk);
                }
                var tTex = faceTexTable[tid * 6 + tf];
                maskA[tRow + tu] = (((tTex + 1) & 255) | (topFlagBit << 8) | (loweredSideBit << 9)) >>> 0;
                maskB[tRow + tu] = (cLight[0] | (cLight[1] << 8) | (cLight[2] << 16) | (cLight[3] << 24)) >>> 0;
                anyTrans = true;
              }
            }
            if (!anyTrans) continue;
            sweepGreedy(tUSize, tVStart, tVEnd, function (a, b, su, sv, w, h) {
              var gTex = (a & 255) - 1;
              var topFlag = ((a >>> 8) & 1) ? 1.0 : 0.0;
              var loweredSide = ((a >>> 9) & 1) !== 0;
              var l0 = b & 255, l1 = (b >>> 8) & 255, l2 = (b >>> 16) & 255, l3 = (b >>> 24) & 255;
              var planeD = topFlag > 0.5 ? (td + 0.88) : (td + tFace.off);
              var spanV = loweredSide ? (h - 0.12) : h;
              pos[tAxis] = planeD;
              pos[tUAxis] = su;     pos[tVAxis] = sv;         var x0 = pos[0] + wx0, y0 = pos[1], z0 = pos[2] + wz0;
              pos[tUAxis] = su + w; pos[tVAxis] = sv;         var x1 = pos[0] + wx0, y1 = pos[1], z1 = pos[2] + wz0;
              pos[tUAxis] = su + w; pos[tVAxis] = sv + spanV; var x2 = pos[0] + wx0, y2 = pos[1], z2 = pos[2] + wz0;
              pos[tUAxis] = su;     pos[tVAxis] = sv + spanV; var x3 = pos[0] + wx0, y3 = pos[1], z3 = pos[2] + wz0;
              var u0, v0, u1, v1, u2, v2, u3, v3;
              if (tFace.side) {
                if (tFace.flipU) { u0 = w; v0 = spanV; u1 = 0; v1 = spanV; u2 = 0; v2 = 0; u3 = w; v3 = 0; }
                else { u0 = 0; v0 = spanV; u1 = w; v1 = spanV; u2 = w; v2 = 0; u3 = 0; v3 = 0; }
              } else {
                u0 = 0; v0 = 0; u1 = w; v1 = 0; u2 = w; v2 = spanV; u3 = 0; v3 = spanV;
              }
              emitTransQuad8(transVBuf, transIBuf, tFace, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, gTex, topFlag, l0, l1, l2, l3);
            });
          }
        }

        if (hasCustomFluid) {
          for (var cfy = transMinY; cfy <= transMaxY; cfy++) {
            var cfyOff = cfy << 8;
            for (var cfz = 0; cfz < CHUNK_Z; cfz++) {
              var cfzOff = cfyOff | (cfz << 4);
              for (var cfx = 0; cfx < CHUNK_X; cfx++) {
                var cfid = blocks[cfzOff | cfx];
                if (!isFluidBlock[cfid] || !isCustomFluidCell(cfx, cfy, cfz, cfid)) continue;
                var fwx = wx0 + cfx, fwy = cfy, fwz = wz0 + cfz;
                var fMinBlk = (cfid === LAVA) ? 15 : 0;
                var fh00 = computeFluidCornerY(cfx, cfy, cfz, cfid);
                var fh10 = computeFluidCornerY(cfx + 1, cfy, cfz, cfid);
                var fh11 = computeFluidCornerY(cfx + 1, cfy, cfz + 1, cfid);
                var fh01 = computeFluidCornerY(cfx, cfy, cfz + 1, cfid);
                for (var ff = 0; ff < 6; ff++) {
                  var fFace = FACES[ff];
                  var fnid = sampleBlock(cfx + fFace.nx, cfy + fFace.ny, cfz + fFace.nz, cfid);
                  if (fnid === cfid) continue;
                  if (ff !== 0 && (fnid === GLASS || fnid === ICE)) continue;
                  if (ff !== 0 && isOpaqueOccluder[fnid]) continue;
                  var fUdx = fFace.uAxis === 0 ? 1 : 0, fUdy = fFace.uAxis === 1 ? 1 : 0, fUdz = fFace.uAxis === 2 ? 1 : 0;
                  var fVdx = fFace.vAxis === 0 ? 1 : 0, fVdy = fFace.vAxis === 1 ? 1 : 0, fVdz = fFace.vAxis === 2 ? 1 : 0;
                  if (ff === 0 && isOpaqueOccluder[fnid]) {
                    computeFaceCorners(cfx, cfy, cfz, fUdx, fUdy, fUdz, fVdx, fVdy, fVdz, fMinBlk);
                  } else {
                    computeFaceCorners(cfx + fFace.nx, cfy + fFace.ny, cfz + fFace.nz, fUdx, fUdy, fUdz, fVdx, fVdy, fVdz, fMinBlk);
                  }
                  var fTex = faceTexTable[cfid * 6 + ff];
                  if (ff === 0) {
                    emitTransQuad8(transVBuf, transIBuf, fFace, fwx, fwy + fh00, fwz, fwx + 1, fwy + fh10, fwz, fwx + 1, fwy + fh11, fwz + 1, fwx, fwy + fh01, fwz + 1, 0, 0, 1, 0, 1, 1, 0, 1, fTex, 1.0, cLight[0], cLight[1], cLight[2], cLight[3]);
                  } else if (ff === 1) {
                    emitTransQuad8(transVBuf, transIBuf, fFace, fwx, fwy, fwz, fwx + 1, fwy, fwz, fwx + 1, fwy, fwz + 1, fwx, fwy, fwz + 1, 0, 0, 1, 0, 1, 1, 0, 1, fTex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]);
                  } else if (ff === 2) {
                    emitTransQuad8(transVBuf, transIBuf, fFace, fwx + 1, fwy, fwz, fwx + 1, fwy, fwz + 1, fwx + 1, fwy + fh11, fwz + 1, fwx + 1, fwy + fh10, fwz, 1, fh10, 0, fh11, 0, 0, 1, 0, fTex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]);
                  } else if (ff === 3) {
                    emitTransQuad8(transVBuf, transIBuf, fFace, fwx, fwy, fwz, fwx, fwy, fwz + 1, fwx, fwy + fh01, fwz + 1, fwx, fwy + fh00, fwz, 0, fh00, 1, fh01, 1, 0, 0, 0, fTex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]);
                  } else if (ff === 4) {
                    emitTransQuad8(transVBuf, transIBuf, fFace, fwx, fwy, fwz + 1, fwx + 1, fwy, fwz + 1, fwx + 1, fwy + fh11, fwz + 1, fwx, fwy + fh01, fwz + 1, 0, fh01, 1, fh11, 1, 0, 0, 0, fTex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]);
                  } else {
                    emitTransQuad8(transVBuf, transIBuf, fFace, fwx, fwy, fwz, fwx + 1, fwy, fwz, fwx + 1, fwy + fh10, fwz, fwx, fwy + fh00, fwz, 1, fh00, 0, fh10, 0, 0, 1, 0, fTex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]);
                  }
                }
              }
            }
          }
        }

        if (hasPortal) {
          for (var py = transMinY; py <= transMaxY; py++) {
            var pyOff = py << 8;
            for (var pz = 0; pz < CHUNK_Z; pz++) {
              var pzOff = pyOff | (pz << 4);
              for (var px = 0; px < CHUNK_X; px++) {
                var pid = blocks[pzOff | px];
                if (!isPortalBlock[pid]) continue;
                var pwx = wx0 + px, pwz = wz0 + pz;
                var pTex = faceTexTable[pid * 6 + 2];
                var ppl = (sampleLight(px, py, pz) & 0xF0) | 15;
                var nbXM = sampleBlock(px - 1, py, pz, 0), nbXP = sampleBlock(px + 1, py, pz, 0);
                var nbZM = sampleBlock(px, py, pz - 1, 0), nbZP = sampleBlock(px, py, pz + 1, 0);
                var axisX = nbXM === PORTAL || nbXM === OBSIDIAN || nbXP === PORTAL || nbXP === OBSIDIAN;
                var axisZ = nbZM === PORTAL || nbZM === OBSIDIAN || nbZP === PORTAL || nbZP === OBSIDIAN;
                var spanZ = axisZ && !axisX;
                var px0 = spanZ ? (pwx + 0.375) : pwx, px1 = spanZ ? (pwx + 0.625) : (pwx + 1.0);
                var pz0 = spanZ ? pwz : (pwz + 0.375), pz1 = spanZ ? (pwz + 1.0) : (pwz + 0.625);
                for (var pf = 0; pf < 6; pf++) {
                  var pFace = FACES[pf];
                  var pnid = sampleBlock(px + pFace.nx, py + pFace.ny, pz + pFace.nz, PORTAL);
                  if (pnid === PORTAL) continue;
                  var isBroad = spanZ ? (pf === 2 || pf === 3) : (pf === 4 || pf === 5);
                  if (!isBroad && isOpaqueOccluder[pnid]) continue;
                  var uMax = (pf <= 1) ? (spanZ ? 0.25 : 1.0) : (isBroad ? 1.0 : 0.25);
                  var vBot = (pf <= 1) ? (spanZ ? 1.0 : 0.25) : 1.0;
                  emitTransBoxFace8(transVBuf, transIBuf, pf, px0, py, pz0, px1, py + 1.0, pz1, 0.0, uMax, 0.0, vBot, pTex, 2.0, ppl);
                }
              }
            }
          }
        }

        if (hasEndPortal) {
          for (var ey = transMinY; ey <= transMaxY; ey++) {
            var eyOff = ey << 8;
            for (var ez = 0; ez < CHUNK_Z; ez++) {
              var ezOff = eyOff | (ez << 4);
              for (var ex = 0; ex < CHUNK_X; ex++) {
                if (!isEndPortalBlock[blocks[ezOff | ex]]) continue;
                var ewx = wx0 + ex, ewy = ey + 0.75, ewz = wz0 + ez;
                emitTransQuad8(transVBuf, transIBuf, FACES[0], ewx, ewy, ewz, ewx + 1, ewy, ewz, ewx + 1, ewy, ewz + 1, ewx, ewy, ewz + 1, 0, 0, 1, 0, 1, 1, 0, 1, TEX_END_PORTAL, 3.0, 255, 255, 255, 255);
                emitTransQuad8(transVBuf, transIBuf, FACES[1], ewx, ewy - 0.01, ewz, ewx + 1, ewy - 0.01, ewz, ewx + 1, ewy - 0.01, ewz + 1, ewx, ewy - 0.01, ewz + 1, 0, 0, 1, 0, 1, 1, 0, 1, TEX_END_PORTAL, 3.0, 255, 255, 255, 255);
              }
            }
          }
        }
      }

      return {
        solidVerts: solidVBuf.data.slice(0, solidVBuf.len),
        solidIndices: solidIBuf.data.slice(0, solidIBuf.len),
        cutoutVerts: cutoutVBuf.data.slice(0, cutoutVBuf.len),
        cutoutIndices: cutoutIBuf.data.slice(0, cutoutIBuf.len),
        transVerts: transVBuf.data.slice(0, transVBuf.len),
        transIndices: transIBuf.data.slice(0, transIBuf.len),
        enchantTables: null,
        cx: cx,
        cz: cz,
      };
    }

    function meshPayload(scope, msg) {
      var cx = msg.cx | 0;
      var cz = msg.cz | 0;
      var selfChunk = {
        cx: cx,
        cz: cz,
        blocks: msg.blocks,
        meta: msg.meta || null,
        light: msg.light || null,
        biomes: msg.biomes || null,
        generated: true,
        lit: true,
      };
      var worldAdapter = createNeighborWorldAdapter(cx, cz, selfChunk, msg.neighbors || null);
      var smooth = msg.smoothLighting !== undefined ? !!msg.smoothLighting : true;

      var mc = scope && scope.MC;
      if (mc && mc.Mesher && typeof mc.Mesher.buildChunkMesh === 'function') {
        return mc.Mesher.buildChunkMesh(worldAdapter, selfChunk, { smoothLighting: smooth });
      }
      return standaloneBuildChunkMesh(worldAdapter, selfChunk, smooth);
    }

    function collectUniqueBuffers(arrays) {
      var seen = [];
      for (var i = 0; i < arrays.length; i++) {
        var arr = arrays[i];
        if (!arr || !arr.buffer) continue;
        var buf = arr.buffer;
        var dup = false;
        for (var j = 0; j < seen.length; j++) {
          if (seen[j] === buf) { dup = true; break; }
        }
        if (!dup) seen.push(buf);
      }
      return seen;
    }

    return {
      init: function (scope, blockTable) {
        state.blockTable = blockTable || {};
        state.initialized = true;
        rebuildStandaloneTables(state.blockTable);
        hydrateMcShim(scope, state.blockTable);
      },
      mesh: function (scope, msg) {
        return meshPayload(scope, msg);
      },
      attach: function (scope) {
        var selfEngine = this;
        scope.onmessage = function (ev) {
          var msg = ev && ev.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'init') {
            try {
              selfEngine.init(scope, msg.blockTable);
              scope.postMessage({ type: 'ready' });
            } catch (err) {
              scope.postMessage({
                type: 'initError',
                error: String(err && err.message ? err.message : err),
              });
            }
            return;
          }
          if (msg.type === 'mesh') {
            var t0 = (typeof performance !== 'undefined' && typeof performance.now === 'function')
              ? performance.now()
              : Date.now();
            try {
              var mesh = selfEngine.mesh(scope, msg);
              var elapsedMs = ((typeof performance !== 'undefined' && typeof performance.now === 'function')
                ? performance.now()
                : Date.now()) - t0;

              var solid = (mesh.solidVerts instanceof Float32Array) ? mesh.solidVerts : new Float32Array(0);
              var cutout = (mesh.cutoutVerts instanceof Float32Array) ? mesh.cutoutVerts : new Float32Array(0);
              var water = (mesh.transVerts instanceof Float32Array) ? mesh.transVerts : new Float32Array(0);
              var solidIndices = (mesh.solidIndices instanceof Uint32Array || mesh.solidIndices instanceof Uint16Array)
                ? mesh.solidIndices
                : new Uint32Array(0);
              var cutoutIndices = (mesh.cutoutIndices instanceof Uint32Array || mesh.cutoutIndices instanceof Uint16Array)
                ? mesh.cutoutIndices
                : new Uint32Array(0);
              var transIndices = (mesh.transIndices instanceof Uint32Array || mesh.transIndices instanceof Uint16Array)
                ? mesh.transIndices
                : new Uint32Array(0);

              var transferables = collectUniqueBuffers([
                solid, cutout, water, solidIndices, cutoutIndices, transIndices,
              ]);

              scope.postMessage({
                type: 'meshResult',
                jobId: msg.jobId,
                cx: msg.cx | 0,
                cz: msg.cz | 0,
                solid: solid,
                cutout: cutout,
                water: water,
                solidIndices: solidIndices,
                cutoutIndices: cutoutIndices,
                transIndices: transIndices,
                enchantTables: mesh.enchantTables || null,
                elapsedMs: elapsedMs,
              }, transferables);
            } catch (err) {
              scope.postMessage({
                type: 'meshError',
                jobId: msg.jobId,
                cx: msg.cx | 0,
                cz: msg.cz | 0,
                error: String(err && err.message ? err.message : err),
              });
            }
          }
        };
      },
    };
  }

  // Dual-mode detection: Web Worker global scope vs main browser thread
  var IS_WORKER = (
    typeof self !== 'undefined' &&
    typeof WorkerGlobalScope !== 'undefined' &&
    self instanceof WorkerGlobalScope
  );

  if (IS_WORKER) {
    createWorkerEngine().attach(self);
    return;
  }

  // ===========================================================================
  // Main Thread API: window.MC.MeshWorker
  // ===========================================================================
  var root = (typeof window !== 'undefined') ? window : globalScope;
  var MC = root.MC = root.MC || {};

  var DEFAULT_WORKER_URL = './assets/mesh_worker.min.js';
  var DEFAULT_POOL_SIZE = 2;

  var pool = [];
  var jobQueue = [];
  var inFlightById = new Map();
  var latestJobIdByKey = new Map();
  var nextJobId = 1;
  var activeMode = 'disabled'; // 'disabled' | 'url' | 'blob'
  var currentBlockTable = null;
  var activeBlobUrl = null;
  var desiredWorkerUrl = DEFAULT_WORKER_URL;
  var desiredPoolSize = DEFAULT_POOL_SIZE;
  var fallbackAttempted = false;
  var statsCompleted = 0;
  var statsTotalMs = 0;
  var localFallbackEngine = null;

  function nowMs() {
    return (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
  }

  function compactBlockDef(def) {
    if (!def || typeof def !== 'object') return null;
    var out = {
      opaque: !!def.opaque,
      solid: !!def.solid,
      transparent: !!def.transparent,
      cutout: !!def.cutout,
      translucent: !!def.translucent,
      fluid: !!def.fluid,
      cross: !!def.cross,
      climbable: !!def.climbable,
      directional: !!def.directional,
      light: def.light ? (def.light & 15) : 0,
      faces: Array.isArray(def.faces)
        ? [def.faces[0] | 0, def.faces[1] | 0, def.faces[2] | 0, def.faces[3] | 0, def.faces[4] | 0, def.faces[5] | 0]
        : [0, 0, 0, 0, 0, 0],
    };
    if (def.customModel) out.customModel = def.customModel;
    if (def.isPortal) out.isPortal = true;
    if (def.isFire) out.isFire = true;
    if (def.isSlab) out.isSlab = true;
    if (def.isDoor) out.isDoor = true;
    if (def.isFence) out.isFence = true;
    if (def.isBed) out.isBed = true;
    return out;
  }

  function buildBlockTable(blockDefs) {
    var srcDefs = blockDefs;
    if (!srcDefs) {
      srcDefs = MC.BLOCK_DEFS || MC.BLOCK_DATA || null;
    }
    var defsOut = {};
    var defCount = 0;
    function collectFrom(src) {
      if (!src || typeof src !== 'object') return false;
      if (Array.isArray(src)) {
        for (var i = 1; i < Math.min(256, src.length); i++) {
          if (src[i] && typeof src[i] === 'object') {
            defsOut[i] = compactBlockDef(src[i]);
            defCount++;
          }
        }
      } else {
        var keys = Object.keys(src);
        for (var k = 0; k < keys.length; k++) {
          var id = parseInt(keys[k], 10);
          if (id > 0 && id < 256 && src[keys[k]] && typeof src[keys[k]] === 'object') {
            defsOut[id] = compactBlockDef(src[keys[k]]);
            defCount++;
          }
        }
      }
      return defCount > 0;
    }

    if (srcDefs && typeof srcDefs === 'object') {
      if (srcDefs.defs && typeof srcDefs.defs === 'object' && srcDefs.blocks) {
        return srcDefs;
      }
      collectFrom(srcDefs);
    }
    if (defCount === 0) {
      collectFrom(MC.BLOCK_DEFS || MC.BLOCK_DATA || null);
    }
    if (defCount === 0 && MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      for (var rId = 1; rId < 256; rId++) {
        var info = MC.Registry.getBlockInfo(rId);
        if (info) {
          defsOut[rId] = compactBlockDef(info);
          defCount++;
        }
      }
    }

    var biomeDataOut = null;
    if (MC.BIOME_DATA && Array.isArray(MC.BIOME_DATA)) {
      biomeDataOut = new Array(MC.BIOME_DATA.length);
      for (var b = 0; b < MC.BIOME_DATA.length; b++) {
        var bd = MC.BIOME_DATA[b];
        if (bd) {
          biomeDataOut[b] = {
            grassTint: bd.grassTint ? [bd.grassTint[0], bd.grassTint[1], bd.grassTint[2]] : null,
            foliageTint: bd.foliageTint ? [bd.foliageTint[0], bd.foliageTint[1], bd.foliageTint[2]] : null,
          };
        }
      }
    }

    var C = MC.CONST || {};
    return {
      consts: {
        CHUNK_X: C.CHUNK_X || 16,
        CHUNK_Y: C.CHUNK_Y || 128,
        CHUNK_Z: C.CHUNK_Z || 16,
      },
      blocks: MC.BLOCKS ? Object.assign({}, MC.BLOCKS) : {},
      tex: MC.TEX ? Object.assign({}, MC.TEX) : {},
      biomeData: biomeDataOut,
      defs: defsOut,
    };
  }

  function createBlobWorkerUrl() {
    if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return null;
    }
    var src = '(' + createWorkerEngine.toString() + ')().attach(self);';
    var blob = new Blob([src], { type: 'application/javascript' });
    return URL.createObjectURL(blob);
  }

  function revokeBlobUrl() {
    if (activeBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(activeBlobUrl); } catch (_) {}
    }
    activeBlobUrl = null;
  }

  function cloneU8(arr, transferList, allowZeroCopy) {
    if (!arr) return null;
    var view = (arr instanceof Uint8Array) ? arr : new Uint8Array(arr);
    var out = allowZeroCopy ? view : new Uint8Array(view);
    if (out.buffer && transferList) transferList.push(out.buffer);
    return out;
  }

  function extractChunkPayload(chunkData) {
    var transferList = [];
    var allowDirect = !!(chunkData && chunkData.transferInputs === true);
    var chunk = (chunkData && chunkData.chunk) ? chunkData.chunk : chunkData;
    var world = (chunkData && chunkData.world) ? chunkData.world : null;
    var cx = (chunk && chunk.cx !== undefined) ? (chunk.cx | 0) : 0;
    var cz = (chunk && chunk.cz !== undefined) ? (chunk.cz | 0) : 0;

    var blocks = cloneU8(chunk.blocks, transferList, allowDirect);
    var meta = cloneU8(chunk.meta, transferList, allowDirect);
    var light = cloneU8(chunk.light, transferList, allowDirect);
    var biomes = cloneU8(chunk.biomes, transferList, allowDirect);

    var neighborsOut = null;
    if (chunkData && chunkData.neighbors) {
      var rawNbr = chunkData.neighbors;
      if (Array.isArray(rawNbr)) {
        neighborsOut = new Array(9);
        for (var i = 0; i < 9; i++) {
          if (i === 4 || !rawNbr[i] || !rawNbr[i].blocks) continue;
          neighborsOut[i] = {
            blocks: cloneU8(rawNbr[i].blocks, transferList, allowDirect),
            meta: cloneU8(rawNbr[i].meta, transferList, allowDirect),
            light: cloneU8(rawNbr[i].light, transferList, allowDirect),
            biomes: cloneU8(rawNbr[i].biomes, transferList, allowDirect),
            generated: rawNbr[i].generated !== false,
            lit: rawNbr[i].lit !== false,
          };
        }
      } else if (typeof rawNbr === 'object') {
        neighborsOut = {};
        var nKeys = Object.keys(rawNbr);
        for (var k = 0; k < nKeys.length; k++) {
          var nk = nKeys[k];
          var nv = rawNbr[nk];
          if (!nv || !nv.blocks) continue;
          neighborsOut[nk] = {
            blocks: cloneU8(nv.blocks, transferList, allowDirect),
            meta: cloneU8(nv.meta, transferList, allowDirect),
            light: cloneU8(nv.light, transferList, allowDirect),
            biomes: cloneU8(nv.biomes, transferList, allowDirect),
            generated: nv.generated !== false,
            lit: nv.lit !== false,
          };
        }
      }
    } else if (world && (typeof world.getChunk === 'function' || (world.chunks && typeof world.chunks.get === 'function'))) {
      neighborsOut = new Array(9);
      for (var oz = -1; oz <= 1; oz++) {
        for (var ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oz === 0) continue;
          var nc = typeof world.getChunk === 'function'
            ? world.getChunk(cx + ox, cz + oz)
            : world.chunks.get((cx + ox) + ',' + (cz + oz));
          if (!nc || !nc.blocks || nc.generated === false) continue;
          neighborsOut[(oz + 1) * 3 + (ox + 1)] = {
            blocks: cloneU8(nc.blocks, transferList, false),
            meta: cloneU8(nc.meta, transferList, false),
            light: (nc.light && nc.lit !== false) ? cloneU8(nc.light, transferList, false) : null,
            biomes: cloneU8(nc.biomes, transferList, false),
            generated: true,
            lit: nc.lit !== false,
          };
        }
      }
    }

    var smoothLighting = (chunkData && chunkData.smoothLighting !== undefined)
      ? !!chunkData.smoothLighting
      : (MC.Mesher && MC.Mesher.smoothLighting !== undefined ? !!MC.Mesher.smoothLighting : true);

    return {
      cx: cx,
      cz: cz,
      blocks: blocks,
      meta: meta,
      light: light,
      biomes: biomes,
      neighbors: neighborsOut,
      smoothLighting: smoothLighting,
      transferList: transferList,
    };
  }

  function formatMeshResult(cx, cz, raw) {
    var solid = (raw.solid instanceof Float32Array)
      ? raw.solid
      : ((raw.solidVerts instanceof Float32Array) ? raw.solidVerts : new Float32Array(0));
    var cutout = (raw.cutout instanceof Float32Array)
      ? raw.cutout
      : ((raw.cutoutVerts instanceof Float32Array) ? raw.cutoutVerts : new Float32Array(0));
    var water = (raw.water instanceof Float32Array)
      ? raw.water
      : ((raw.transVerts instanceof Float32Array) ? raw.transVerts : new Float32Array(0));
    var solidIndices = raw.solidIndices || new Uint32Array(0);
    var cutoutIndices = raw.cutoutIndices || new Uint32Array(0);
    var transIndices = raw.transIndices || new Uint32Array(0);
    return {
      cx: cx,
      cz: cz,
      solid: solid,
      cutout: cutout,
      water: water,
      solidVerts: solid,
      solidIndices: solidIndices,
      cutoutVerts: cutout,
      cutoutIndices: cutoutIndices,
      transVerts: water,
      transIndices: transIndices,
      enchantTables: raw.enchantTables || null,
    };
  }

  function runSyncFallback(chunkData) {
    var t0 = nowMs();
    var chunk = (chunkData && chunkData.chunk) ? chunkData.chunk : chunkData;
    var cx = (chunk && chunk.cx !== undefined) ? (chunk.cx | 0) : 0;
    var cz = (chunk && chunk.cz !== undefined) ? (chunk.cz | 0) : 0;
    var smoothLighting = (chunkData && chunkData.smoothLighting !== undefined)
      ? !!chunkData.smoothLighting
      : (MC.Mesher && MC.Mesher.smoothLighting !== undefined ? !!MC.Mesher.smoothLighting : true);

    var raw;
    if (MC.Mesher && typeof MC.Mesher.buildChunkMesh === 'function') {
      var worldObj = (chunkData && chunkData.world) ? chunkData.world : null;
      if (!worldObj && chunkData && chunkData.neighbors) {
        if (!localFallbackEngine) {
          localFallbackEngine = createWorkerEngine();
          localFallbackEngine.init(null, currentBlockTable || buildBlockTable());
        }
        raw = localFallbackEngine.mesh(root, {
          cx: cx,
          cz: cz,
          blocks: chunk.blocks,
          meta: chunk.meta || null,
          light: chunk.light || null,
          biomes: chunk.biomes || null,
          neighbors: chunkData.neighbors,
          smoothLighting: smoothLighting,
        });
      } else {
        raw = MC.Mesher.buildChunkMesh(worldObj, {
          cx: cx,
          cz: cz,
          blocks: chunk.blocks,
          meta: chunk.meta || null,
          light: chunk.light || null,
          biomes: chunk.biomes || null,
        }, { smoothLighting: smoothLighting });
      }
    } else {
      if (!localFallbackEngine) {
        localFallbackEngine = createWorkerEngine();
        localFallbackEngine.init(null, currentBlockTable || buildBlockTable());
      }
      raw = localFallbackEngine.mesh(null, {
        cx: cx,
        cz: cz,
        blocks: chunk.blocks,
        meta: chunk.meta || null,
        light: chunk.light || null,
        biomes: chunk.biomes || null,
        neighbors: (chunkData && chunkData.neighbors) || null,
        smoothLighting: smoothLighting,
      });
    }

    statsCompleted++;
    statsTotalMs += (nowMs() - t0);
    return formatMeshResult(cx, cz, raw);
  }

  function dispatchNext() {
    if (activeMode === 'disabled' || pool.length === 0 || jobQueue.length === 0) return;

    for (var w = 0; w < pool.length && jobQueue.length > 0; w++) {
      var slot = pool[w];
      if (slot.busy) continue;

      // Pick highest-priority job (FIFO among equal priorities)
      var bestIdx = 0;
      var bestPri = jobQueue[0].priority;
      for (var i = 1; i < jobQueue.length; i++) {
        if (jobQueue[i].priority > bestPri) {
          bestPri = jobQueue[i].priority;
          bestIdx = i;
        }
      }
      var job = jobQueue.splice(bestIdx, 1)[0];

      // Skip if superseded while queued
      if (latestJobIdByKey.get(job.key) !== job.jobId) {
        job.resolve(null);
        w--;
        continue;
      }

      slot.busy = true;
      slot.currentJob = job;
      job.startedAt = nowMs();
      inFlightById.set(job.jobId, job);

      var snap = extractChunkPayload(job.chunkData);
      try {
        slot.worker.postMessage({
          type: 'mesh',
          jobId: job.jobId,
          cx: snap.cx,
          cz: snap.cz,
          blocks: snap.blocks,
          meta: snap.meta,
          light: snap.light,
          biomes: snap.biomes,
          neighbors: snap.neighbors,
          smoothLighting: snap.smoothLighting,
        }, snap.transferList);
      } catch (err) {
        slot.busy = false;
        slot.currentJob = null;
        inFlightById.delete(job.jobId);
        // Retry cleanly via sync fallback if postMessage failed
        try {
          job.resolve(runSyncFallback(job.chunkData));
        } catch (fbErr) {
          job.reject(fbErr);
        }
      }
    }
  }

  function handleWorkerStartupFailure() {
    if (activeMode === 'url' && !fallbackAttempted) {
      fallbackAttempted = true;
      var requeueJobs = [];
      for (var i = 0; i < pool.length; i++) {
        if (pool[i].currentJob) {
          requeueJobs.push(pool[i].currentJob);
          inFlightById.delete(pool[i].currentJob.jobId);
        }
        try { pool[i].worker.terminate(); } catch (_) {}
      }
      pool = [];
      for (var r = requeueJobs.length - 1; r >= 0; r--) {
        jobQueue.unshift(requeueJobs[r]);
      }
      if (spawnPool('blob')) {
        dispatchNext();
        return;
      }
    }

    // Graceful disabled mode: resolve remaining queued/in-flight jobs via sync fallback
    activeMode = 'disabled';
    var remaining = [];
    for (var p = 0; p < pool.length; p++) {
      if (pool[p].currentJob) {
        remaining.push(pool[p].currentJob);
        inFlightById.delete(pool[p].currentJob.jobId);
      }
      try { pool[p].worker.terminate(); } catch (_) {}
    }
    pool = [];
    revokeBlobUrl();
    while (jobQueue.length > 0) remaining.push(jobQueue.shift());
    for (var k = 0; k < remaining.length; k++) {
      var rj = remaining[k];
      if (latestJobIdByKey.get(rj.key) !== rj.jobId) {
        rj.resolve(null);
      } else {
        try { rj.resolve(runSyncFallback(rj.chunkData)); } catch (e) { rj.reject(e); }
      }
    }
  }

  function attachWorkerHandlers(slot) {
    slot.worker.onmessage = function (ev) {
      var msg = ev && ev.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ready') {
        slot.ready = true;
        return;
      }
      if (msg.type === 'initError') {
        if (!slot.ready) handleWorkerStartupFailure();
        return;
      }
      if (msg.type === 'meshResult' || msg.type === 'meshError') {
        var job = inFlightById.get(msg.jobId) || slot.currentJob;
        inFlightById.delete(msg.jobId);
        slot.busy = false;
        slot.currentJob = null;

        if (job) {
          var isStale = latestJobIdByKey.get(job.key) !== job.jobId;
          if (msg.type === 'meshResult') {
            var dt = (typeof msg.elapsedMs === 'number' && isFinite(msg.elapsedMs))
              ? msg.elapsedMs
              : (nowMs() - (job.startedAt || nowMs()));
            statsCompleted++;
            statsTotalMs += dt;
            if (isStale) {
              job.resolve(null);
            } else {
              job.resolve(formatMeshResult(msg.cx | 0, msg.cz | 0, msg));
            }
          } else {
            if (isStale) {
              job.resolve(null);
            } else {
              job.reject(new Error(msg.error || 'Mesh worker failed'));
            }
          }
        }
        dispatchNext();
      }
    };

    slot.worker.onerror = function (ev) {
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      if (!slot.ready) {
        handleWorkerStartupFailure();
        return;
      }
      var failedJob = slot.currentJob;
      slot.busy = false;
      slot.currentJob = null;
      if (failedJob) {
        inFlightById.delete(failedJob.jobId);
        if (latestJobIdByKey.get(failedJob.key) !== failedJob.jobId) {
          failedJob.resolve(null);
        } else {
          try {
            failedJob.resolve(runSyncFallback(failedJob.chunkData));
          } catch (e) {
            failedJob.reject(e);
          }
        }
      }
      dispatchNext();
    };
  }

  function spawnPool(mode) {
    if (typeof Worker === 'undefined') return false;
    var url = null;
    if (mode === 'url') {
      url = desiredWorkerUrl;
    } else {
      revokeBlobUrl();
      activeBlobUrl = createBlobWorkerUrl();
      url = activeBlobUrl;
    }
    if (!url) return false;

    var created = [];
    try {
      for (var i = 0; i < desiredPoolSize; i++) {
        var w = new Worker(url);
        var slot = { worker: w, busy: false, ready: false, currentJob: null };
        attachWorkerHandlers(slot);
        created.push(slot);
      }
    } catch (_) {
      for (var j = 0; j < created.length; j++) {
        try { created[j].worker.terminate(); } catch (__) {}
      }
      if (mode === 'blob') revokeBlobUrl();
      return false;
    }

    pool = created;
    activeMode = mode;
    for (var k = 0; k < pool.length; k++) {
      pool[k].worker.postMessage({ type: 'init', blockTable: currentBlockTable });
    }
    return true;
  }

  function terminatePool() {
    for (var i = 0; i < pool.length; i++) {
      try { pool[i].worker.terminate(); } catch (_) {}
    }
    pool = [];
    activeMode = 'disabled';
    revokeBlobUrl();
    inFlightById.forEach(function (job) { job.resolve(null); });
    inFlightById.clear();
    while (jobQueue.length > 0) {
      var q = jobQueue.shift();
      q.resolve(null);
    }
    latestJobIdByKey.clear();
  }

  function init(blockDefs, options) {
    var opts = options || {};
    terminatePool();
    currentBlockTable = buildBlockTable(blockDefs);
    desiredWorkerUrl = opts.workerUrl || DEFAULT_WORKER_URL;
    desiredPoolSize = Math.max(1, (opts.workerCount | 0) || DEFAULT_POOL_SIZE);
    fallbackAttempted = false;
    statsCompleted = 0;
    statsTotalMs = 0;
    localFallbackEngine = null;

    if (typeof Worker === 'undefined') {
      activeMode = 'disabled';
      return false;
    }

    var isFileOrigin = (typeof location !== 'undefined' && location && location.protocol === 'file:');
    if (!opts.forceBlob && !isFileOrigin) {
      if (spawnPool('url')) return true;
    }
    fallbackAttempted = true;
    if (spawnPool('blob')) return true;

    activeMode = 'disabled';
    return false;
  }

  function requestMesh(chunkData, priority) {
    if (!chunkData) {
      return Promise.reject(new Error('MC.MeshWorker.requestMesh requires chunkData'));
    }
    var chunk = chunkData.chunk ? chunkData.chunk : chunkData;
    var cx = (chunk && chunk.cx !== undefined) ? (chunk.cx | 0) : 0;
    var cz = (chunk && chunk.cz !== undefined) ? (chunk.cz | 0) : 0;
    var key = cx + ',' + cz;
    var pri = (typeof priority === 'boolean') ? (priority ? 10 : 0) : (Number(priority) || 0);

    if (activeMode === 'disabled' || pool.length === 0) {
      return new Promise(function (resolve, reject) {
        try {
          resolve(runSyncFallback(chunkData));
        } catch (err) {
          reject(err);
        }
      });
    }

    var jobId = nextJobId++;
    latestJobIdByKey.set(key, jobId);

    // Deduplicate & cancel any queued stale job for the same (cx, cz)
    for (var i = jobQueue.length - 1; i >= 0; i--) {
      if (jobQueue[i].key === key) {
        var stale = jobQueue.splice(i, 1)[0];
        stale.resolve(null);
      }
    }

    return new Promise(function (resolve, reject) {
      jobQueue.push({
        jobId: jobId,
        key: key,
        cx: cx,
        cz: cz,
        priority: pri,
        chunkData: chunkData,
        resolve: resolve,
        reject: reject,
        startedAt: 0,
      });
      dispatchNext();
    });
  }

  function isAvailable() {
    return activeMode !== 'disabled' && pool.length > 0;
  }

  function getStats() {
    return {
      workers: pool.length,
      pending: jobQueue.length + inFlightById.size,
      completed: statsCompleted,
      avgMs: statsCompleted > 0 ? Math.round((statsTotalMs / statsCompleted) * 100) / 100 : 0,
    };
  }

  MC.MeshWorker = {
    init: init,
    requestMesh: requestMesh,
    isAvailable: isAvailable,
    getStats: getStats,
    terminate: terminatePool,
    buildBlockTable: buildBlockTable,
    _createWorkerEngine: createWorkerEngine,
  };
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));
