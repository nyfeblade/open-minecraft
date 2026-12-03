(function (MC) {
  'use strict';

  const CHUNK_X = 16;
  const CHUNK_Z = 16;
  const AO_CURVE = [0.58, 0.74, 0.88, 1.0];

  // Face directions: 0:+Y, 1:-Y, 2:+X, 3:-X, 4:+Z, 5:-Z
  // uAxis stays horizontal on side faces so side textures orient upright (v=0 at +Y top).
  const FACES = [
    { dir: 0, nx: 0,  ny: 1,  nz: 0,  axis: 1, off: 1, uAxis: 0, vAxis: 2, rev: true,  side: false, flipU: false },
    { dir: 1, nx: 0,  ny: -1, nz: 0,  axis: 1, off: 0, uAxis: 0, vAxis: 2, rev: false, side: false, flipU: false },
    { dir: 2, nx: 1,  ny: 0,  nz: 0,  axis: 0, off: 1, uAxis: 2, vAxis: 1, rev: true,  side: true,  flipU: true  },
    { dir: 3, nx: -1, ny: 0,  nz: 0,  axis: 0, off: 0, uAxis: 2, vAxis: 1, rev: false, side: true,  flipU: false },
    { dir: 4, nx: 0,  ny: 0,  nz: 1,  axis: 2, off: 1, uAxis: 0, vAxis: 1, rev: false, side: true,  flipU: false },
    { dir: 5, nx: 0,  ny: 0,  nz: -1, axis: 2, off: 0, uAxis: 0, vAxis: 1, rev: true,  side: true,  flipU: true  },
  ];

  // Reusable growable typed buffers to avoid per-chunk GC churn.
  function createFloatBuf(initialCap) {
    return { data: new Float32Array(initialCap), len: 0 };
  }
  function createUint32Buf(initialCap) {
    return { data: new Uint32Array(initialCap), len: 0 };
  }
  function ensureFloatCap(buf, extra) {
    const need = buf.len + extra;
    if (need <= buf.data.length) return;
    let cap = buf.data.length;
    while (cap < need) cap <<= 1;
    const next = new Float32Array(cap);
    next.set(buf.data.subarray(0, buf.len));
    buf.data = next;
  }
  function ensureUint32Cap(buf, extra) {
    const need = buf.len + extra;
    if (need <= buf.data.length) return;
    let cap = buf.data.length;
    while (cap < need) cap <<= 1;
    const next = new Uint32Array(cap);
    next.set(buf.data.subarray(0, buf.len));
    buf.data = next;
  }
  function pushQuadIndices(ibuf, base, rev, flipDiag) {
    ensureUint32Cap(ibuf, 6);
    const d = ibuf.data;
    let o = ibuf.len;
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

  // Scratch buffers reused across buildChunkMesh calls.
  const solidVBuf = createFloatBuf(65536);
  const solidIBuf = createUint32Buf(16384);
  const cutoutVBuf = createFloatBuf(32768);
  const cutoutIBuf = createUint32Buf(8192);
  const transVBuf = createFloatBuf(32768);
  const transIBuf = createUint32Buf(8192);

  let maskCap = 16 * 128;
  let maskA = new Uint32Array(maskCap);
  let maskB = new Uint32Array(maskCap);

  function ensureMaskCap(size) {
    if (size <= maskCap) return;
    maskCap = size;
    maskA = new Uint32Array(maskCap);
    maskB = new Uint32Array(maskCap);
  }

  // Cached per-block classification tables rebuilt automatically if MC.Registry changes.
  let cachedRegistry = null;
  let cachedBlocks = null;
  const isOpaqueOccluder = new Uint8Array(256);
  const isSolidGreedy = new Uint8Array(256);
  const isCutoutBlock = new Uint8Array(256);
  const isCrossBlock = new Uint8Array(256);
  const isTranslucentBlock = new Uint8Array(256);
  const isFluidBlock = new Uint8Array(256);
  const isSolidWallBlock = new Uint8Array(256);
  const isSlabBlock = new Uint8Array(256);
  const isDoorBlock = new Uint8Array(256);
  const isFenceBlock = new Uint8Array(256);
  const isBedBlock = new Uint8Array(256);
  const isFireBlock = new Uint8Array(256);
  const isPortalBlock = new Uint8Array(256);
  const isSpecialPassBlock = new Uint8Array(256);
  const blockEmitTable = new Uint8Array(256);
  const faceTexTable = new Int16Array(256 * 6);

  function refreshTables() {
    const reg = MC.Registry;
    const B = MC.BLOCKS || {};
    if (reg === cachedRegistry && B === cachedBlocks && cachedRegistry !== null) return;
    cachedRegistry = reg || null;
    cachedBlocks = B;

    isOpaqueOccluder.fill(0);
    isSolidGreedy.fill(0);
    isCutoutBlock.fill(0);
    isCrossBlock.fill(0);
    isTranslucentBlock.fill(0);
    isFluidBlock.fill(0);
    isSolidWallBlock.fill(0);
    isSlabBlock.fill(0);
    isDoorBlock.fill(0);
    isFenceBlock.fill(0);
    isBedBlock.fill(0);
    isFireBlock.fill(0);
    isPortalBlock.fill(0);
    isSpecialPassBlock.fill(0);
    blockEmitTable.fill(0);
    faceTexTable.fill(0);

    const WATER = B.WATER !== undefined ? B.WATER : 12;
    const LAVA = B.LAVA !== undefined ? B.LAVA : 13;
    const GLASS = B.GLASS !== undefined ? B.GLASS : 33;
    const ICE = B.ICE !== undefined ? B.ICE : 10;
    const CACTUS = B.CACTUS !== undefined ? B.CACTUS : 36;
    const TORCH = B.TORCH !== undefined ? B.TORCH : 32;
    const LADDER = B.LADDER !== undefined ? B.LADDER : 41;
    const TALL_GRASS = B.TALL_GRASS !== undefined ? B.TALL_GRASS : 37;
    const POPPY = B.POPPY !== undefined ? B.POPPY : 38;
    const DANDELION = B.DANDELION !== undefined ? B.DANDELION : 39;
    const SUGAR_CANE = B.SUGAR_CANE !== undefined ? B.SUGAR_CANE : 40;
    const OAK_LEAVES = B.OAK_LEAVES !== undefined ? B.OAK_LEAVES : 16;
    const BIRCH_LEAVES = B.BIRCH_LEAVES !== undefined ? B.BIRCH_LEAVES : 19;
    const SPRUCE_LEAVES = B.SPRUCE_LEAVES !== undefined ? B.SPRUCE_LEAVES : 22;
    const GLOWSTONE = B.GLOWSTONE !== undefined ? B.GLOWSTONE : 45;
    const PORTAL = B.PORTAL !== undefined ? B.PORTAL : 46;
    const OAK_DOOR_CLOSED = B.OAK_DOOR_CLOSED !== undefined ? B.OAK_DOOR_CLOSED : 47;
    const OAK_DOOR_OPEN = B.OAK_DOOR_OPEN !== undefined ? B.OAK_DOOR_OPEN : 48;
    const OAK_FENCE = B.OAK_FENCE !== undefined ? B.OAK_FENCE : 49;
    const OAK_SLAB = B.OAK_SLAB !== undefined ? B.OAK_SLAB : 50;
    const COBBLE_SLAB = B.COBBLE_SLAB !== undefined ? B.COBBLE_SLAB : 51;
    const BED = B.BED !== undefined ? B.BED : 52;
    const FIRE = B.FIRE !== undefined ? B.FIRE : 54;

    for (let id = 1; id < 256; id++) {
      const info = reg && typeof reg.getBlockInfo === 'function' ? reg.getBlockInfo(id) : null;
      if (!info) continue;

      const fluid = !!(info.fluid || id === WATER || id === LAVA);
      const portal = !!(info.isPortal || id === PORTAL);
      const translucent = !!(info.translucent || fluid || portal || id === GLASS || id === ICE);
      const fire = !!(info.isFire || id === FIRE);
      const slab = !!(info.isSlab || id === OAK_SLAB || id === COBBLE_SLAB);
      const door = !!(info.isDoor || id === OAK_DOOR_CLOSED || id === OAK_DOOR_OPEN);
      const fence = !!(info.isFence || id === OAK_FENCE);
      const bed = !!(info.isBed || id === BED);
      const cross = !fire && !!(info.cross || id === TALL_GRASS || id === POPPY || id === DANDELION || id === SUGAR_CANE);
      const leaves = (id === OAK_LEAVES || id === BIRCH_LEAVES || id === SPRUCE_LEAVES);
      const cutout = !!(info.cutout || cross || leaves || fire || door || id === TORCH || id === LADDER);

      if (fluid) isFluidBlock[id] = 1;
      if (portal) isPortalBlock[id] = 1;
      if (translucent) isTranslucentBlock[id] = 1;
      if (fire) isFireBlock[id] = 1;
      if (slab) isSlabBlock[id] = 1;
      if (door) isDoorBlock[id] = 1;
      if (fence) isFenceBlock[id] = 1;
      if (bed) isBedBlock[id] = 1;
      if (cross) isCrossBlock[id] = 1;
      if (cutout) isCutoutBlock[id] = 1;

      if (id === CACTUS || slab || fence || bed || cutout) {
        isSpecialPassBlock[id] = 1;
      }

      let emit = info.light ? (info.light & 15) : 0;
      if (id === GLOWSTONE || id === LAVA || fire) emit = 15;
      else if (id === TORCH && emit < 14) emit = 14;
      else if (portal && emit < 11) emit = 11;
      blockEmitTable[id] = emit;

      // Non-full custom blocks (cactus, slabs, fences, doors, beds) do not occlude full blocks behind them.
      if (info.opaque && !translucent && !cutout && !slab && !fence && !bed && !door && id !== CACTUS) {
        isOpaqueOccluder[id] = 1;
        isSolidGreedy[id] = 1;
      }

      if (info.solid && !info.climbable && id !== LADDER && !door && !fence && !slab && !bed) {
        isSolidWallBlock[id] = 1;
      }

      for (let f = 0; f < 6; f++) {
        let tex = 0;
        if (reg && typeof reg.getFaceTex === 'function') {
          tex = reg.getFaceTex(id, f);
        } else if (info.faces && info.faces[f] !== undefined) {
          tex = info.faces[f];
        }
        faceTexTable[id * 6 + f] = tex | 0;
      }
    }
  }

  function calcAO(s1, s2, c) {
    return (s1 && s2) ? 0 : (3 - (s1 + s2 + c));
  }

  function emitLitQuad9(vbuf, ibuf, face, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, tex, a0, a1, a2, a3, l0, l1, l2, l3) {
    const base = (vbuf.len / 9) | 0;
    ensureFloatCap(vbuf, 36);
    const d = vbuf.data;
    let o = vbuf.len;
    const dir = face.dir;
    d[o++] = x0; d[o++] = y0; d[o++] = z0; d[o++] = u0; d[o++] = v0; d[o++] = tex; d[o++] = dir; d[o++] = a0; d[o++] = l0;
    d[o++] = x1; d[o++] = y1; d[o++] = z1; d[o++] = u1; d[o++] = v1; d[o++] = tex; d[o++] = dir; d[o++] = a1; d[o++] = l1;
    d[o++] = x2; d[o++] = y2; d[o++] = z2; d[o++] = u2; d[o++] = v2; d[o++] = tex; d[o++] = dir; d[o++] = a2; d[o++] = l2;
    d[o++] = x3; d[o++] = y3; d[o++] = z3; d[o++] = u3; d[o++] = v3; d[o++] = tex; d[o++] = dir; d[o++] = a3; d[o++] = l3;
    vbuf.len = o;
    pushQuadIndices(ibuf, base, face.rev, a0 + a2 > a1 + a3);
  }

  function emitBoxFace9(vbuf, ibuf, f, x0, y0, z0, x1, y1, z1, uMin, uMax, vTop, vBot, tex, a0, a1, a2, a3, l0, l1, l2, l3) {
    const face = FACES[f];
    if (f === 0) {
      // +Y: P0=(x0,y1,z0), P1=(x1,y1,z0), P2=(x1,y1,z1), P3=(x0,y1,z1)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1,
        uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else if (f === 1) {
      // -Y: P0=(x0,y0,z0), P1=(x1,y0,z0), P2=(x1,y0,z1), P3=(x0,y0,z1)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1,
        uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else if (f === 2) {
      // +X: u=Z, v=Y, flipU=true; vTop at y1 (top), vBot at y0 (bottom)
      emitLitQuad9(vbuf, ibuf, face,
        x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0,
        uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else if (f === 3) {
      // -X: u=Z, v=Y, flipU=false; vTop at y1 (top), vBot at y0 (bottom)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0,
        uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else if (f === 4) {
      // +Z: u=X, v=Y, flipU=false; vTop at y1 (top), vBot at y0 (bottom)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
        uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else {
      // -Z: u=X, v=Y, flipU=true; vTop at y1 (top), vBot at y0 (bottom)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
        uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    }
  }

  function emitTransQuad8(vbuf, ibuf, face, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, tex, topFlag, l0, l1, l2, l3) {
    const base = (vbuf.len / 8) | 0;
    ensureFloatCap(vbuf, 32);
    const d = vbuf.data;
    let o = vbuf.len;
    d[o++] = x0; d[o++] = y0; d[o++] = z0; d[o++] = u0; d[o++] = v0; d[o++] = tex; d[o++] = topFlag; d[o++] = l0;
    d[o++] = x1; d[o++] = y1; d[o++] = z1; d[o++] = u1; d[o++] = v1; d[o++] = tex; d[o++] = topFlag; d[o++] = l1;
    d[o++] = x2; d[o++] = y2; d[o++] = z2; d[o++] = u2; d[o++] = v2; d[o++] = tex; d[o++] = topFlag; d[o++] = l2;
    d[o++] = x3; d[o++] = y3; d[o++] = z3; d[o++] = u3; d[o++] = v3; d[o++] = tex; d[o++] = topFlag; d[o++] = l3;
    vbuf.len = o;
    pushQuadIndices(ibuf, base, face.rev, true);
  }

  function emitTransBoxFace8(vbuf, ibuf, f, x0, y0, z0, x1, y1, z1, uMin, uMax, vTop, vBot, tex, topFlag, pl) {
    const face = FACES[f];
    if (f === 0) {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1,
        uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot,
        tex, topFlag, pl, pl, pl, pl);
    } else if (f === 1) {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1,
        uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot,
        tex, topFlag, pl, pl, pl, pl);
    } else if (f === 2) {
      emitTransQuad8(vbuf, ibuf, face,
        x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0,
        uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop,
        tex, topFlag, pl, pl, pl, pl);
    } else if (f === 3) {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0,
        uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop,
        tex, topFlag, pl, pl, pl, pl);
    } else if (f === 4) {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
        uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop,
        tex, topFlag, pl, pl, pl, pl);
    } else {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
        uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop,
        tex, topFlag, pl, pl, pl, pl);
    }
  }

  function maxPackedLight(a, b) {
    const s = Math.max((a >> 4) & 15, (b >> 4) & 15);
    const bl = Math.max(a & 15, b & 15);
    return (s << 4) | bl;
  }

  function buildChunkMesh(world, chunk) {
    refreshTables();

    const CONST = MC.CONST || {};
    const CHUNK_Y = CONST.CHUNK_Y || 128;
    const B = MC.BLOCKS || {};
    const BEDROCK = B.BEDROCK !== undefined ? B.BEDROCK : 11;
    const LAVA = B.LAVA !== undefined ? B.LAVA : 13;
    const TORCH = B.TORCH !== undefined ? B.TORCH : 32;
    const CACTUS = B.CACTUS !== undefined ? B.CACTUS : 36;
    const LADDER = B.LADDER !== undefined ? B.LADDER : 41;
    const OBSIDIAN = B.OBSIDIAN !== undefined ? B.OBSIDIAN : 43;
    const PORTAL = B.PORTAL !== undefined ? B.PORTAL : 46;
    const OAK_DOOR_OPEN = B.OAK_DOOR_OPEN !== undefined ? B.OAK_DOOR_OPEN : 48;

    const cx = chunk.cx | 0;
    const cz = chunk.cz | 0;
    const wx0 = cx * CHUNK_X;
    const wz0 = cz * CHUNK_Z;
    const blocks = chunk.blocks;
    const light = chunk.light || null;

    // Fast single pass to find vertical bounds per render pass and short-circuit empty chunks.
    let solidMinY = CHUNK_Y, solidMaxY = -1;
    let transMinY = CHUNK_Y, transMaxY = -1;
    let specialMinY = CHUNK_Y, specialMaxY = -1;
    let hasPortal = false;

    for (let y = 0; y < CHUNK_Y; y++) {
      const yOff = y << 8;
      let ySolid = false;
      let yTrans = false;
      let ySpecial = false;
      for (let i = yOff, end = yOff + 256; i < end; i++) {
        const id = blocks[i];
        if (id === 0) continue;
        if (isSolidGreedy[id]) {
          ySolid = true;
        } else if (isSpecialPassBlock[id]) {
          ySpecial = true;
        } else if (isTranslucentBlock[id]) {
          yTrans = true;
          if (isPortalBlock[id]) hasPortal = true;
        }
      }
      if (ySolid) {
        if (y < solidMinY) solidMinY = y;
        solidMaxY = y;
      }
      if (yTrans) {
        if (y < transMinY) transMinY = y;
        transMaxY = y;
      }
      if (ySpecial) {
        if (y < specialMinY) specialMinY = y;
        specialMaxY = y;
      }
    }

    if (solidMaxY < 0 && transMaxY < 0 && specialMaxY < 0) {
      return {
        solidVerts: new Float32Array(0),
        solidIndices: new Uint32Array(0),
        cutoutVerts: new Float32Array(0),
        cutoutIndices: new Uint32Array(0),
        transVerts: new Float32Array(0),
        transIndices: new Uint32Array(0),
        cx: cx,
        cz: cz,
      };
    }

    ensureMaskCap(CHUNK_X * CHUNK_Y);

    // Cache 3x3 neighbor chunks for fast cross-border lookups.
    const hasGetChunk = !!(world && typeof world.getChunk === 'function');
    const hasChunksMap = !!(world && world.chunks && typeof world.chunks.get === 'function');
    const hasChunkAccess = hasGetChunk || hasChunksMap;

    const nbrBlocks = new Array(9);
    const nbrLight = new Array(9);
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const idx = (oz + 1) * 3 + (ox + 1);
        if (ox === 0 && oz === 0) {
          nbrBlocks[idx] = blocks;
          nbrLight[idx] = light;
        } else if (hasGetChunk) {
          const nc = world.getChunk(cx + ox, cz + oz);
          // Only read neighbor blocks/light once generated/lit so unlit 0-filled light arrays never cause dark border seams.
          nbrBlocks[idx] = (nc && nc.blocks && nc.generated !== false) ? nc.blocks : null;
          nbrLight[idx] = (nc && nc.light && nc.lit !== false) ? nc.light : null;
        } else if (hasChunksMap) {
          const nc = world.chunks.get((cx + ox) + ',' + (cz + oz));
          nbrBlocks[idx] = (nc && nc.blocks && nc.generated !== false) ? nc.blocks : null;
          nbrLight[idx] = (nc && nc.light && nc.lit !== false) ? nc.light : null;
        } else {
          nbrBlocks[idx] = null;
          nbrLight[idx] = null;
        }
      }
    }

    function sampleBlock(lx, ly, lz, unloadedFallback) {
      if (ly < 0) return BEDROCK;
      if (ly >= CHUNK_Y) return 0;
      if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
        return blocks[(ly << 8) | (lz << 4) | lx];
      }
      if (hasChunkAccess) {
        let ox = 1, oz = 1;
        let sx = lx, sz = lz;
        if (sx < 0) { ox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { ox = 2; sx -= CHUNK_X; }
        if (sz < 0) { oz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { oz = 2; sz -= CHUNK_Z; }
        const arr = nbrBlocks[oz * 3 + ox];
        return arr ? arr[(ly << 8) | (sz << 4) | sx] : unloadedFallback;
      }
      if (world && typeof world.getBlock === 'function') {
        return world.getBlock(wx0 + lx, ly, wz0 + lz);
      }
      return unloadedFallback;
    }

    function sampleLight(lx, ly, lz) {
      if (ly >= CHUNK_Y) return 240; // sky=15, block=0
      if (ly < 0) return 0;
      if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
        return light ? light[(ly << 8) | (lz << 4) | lx] : 240;
      }
      if (hasChunkAccess) {
        let ox = 1, oz = 1;
        let sx = lx, sz = lz;
        if (sx < 0) { ox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { ox = 2; sx -= CHUNK_X; }
        if (sz < 0) { oz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { oz = 2; sz -= CHUNK_Z; }
        const larr = nbrLight[oz * 3 + ox];
        if (larr) return larr[(ly << 8) | (sz << 4) | sx];
        // Unloaded neighbor: clamp to current chunk edge to avoid black border seams.
        const clx = lx < 0 ? 0 : (lx >= CHUNK_X ? CHUNK_X - 1 : lx);
        const clz = lz < 0 ? 0 : (lz >= CHUNK_Z ? CHUNK_Z - 1 : lz);
        return light ? light[(ly << 8) | (clz << 4) | clx] : 240;
      }
      if (world) {
        if (typeof world.getPackedLight === 'function') {
          return world.getPackedLight(wx0 + lx, ly, wz0 + lz);
        }
        if (typeof world.getSkyLight === 'function' && typeof world.getBlockLight === 'function') {
          const s = world.getSkyLight(wx0 + lx, ly, wz0 + lz) & 15;
          const b = world.getBlockLight(wx0 + lx, ly, wz0 + lz) & 15;
          return (s << 4) | b;
        }
      }
      return 240;
    }

    // For AO and smooth lighting, treat unloaded neighbor chunks as air so outer borders
    // never acquire false dark occlusion creases.
    function opaqueForAO(lx, ly, lz) {
      return isOpaqueOccluder[sampleBlock(lx, ly, lz, 0)];
    }

    // Compute smooth corner light (averaging skyLight and blockLight separately over
    // the 4 adjacent non-opaque blocks around a vertex, blocking diagonal leaks when both sides are opaque).
    function smoothCornerLight(centerLight, s1Occ, lS1, s2Occ, lS2, cOcc, lC) {
      let sumSky = (centerLight >> 4) & 15;
      let sumBlk = centerLight & 15;
      let count = 1;
      if (!s1Occ) {
        sumSky += (lS1 >> 4) & 15;
        sumBlk += lS1 & 15;
        count++;
      }
      if (!s2Occ) {
        sumSky += (lS2 >> 4) & 15;
        sumBlk += lS2 & 15;
        count++;
      }
      if ((!s1Occ || !s2Occ) && !cOcc) {
        sumSky += (lC >> 4) & 15;
        sumBlk += lC & 15;
        count++;
      }
      const avgSky = Math.round(sumSky / count);
      const avgBlk = Math.round(sumBlk / count);
      return (avgSky << 4) | avgBlk;
    }

    // Reusable 8-element scratch for cornerAO[0..3] and cornerLight[0..3]
    const cAO = new Uint8Array(4);
    const cLight = new Uint8Array(4);

    function computeFaceCorners(ax, ay, az, udx, udy, udz, vdx, vdy, vdz, minBlockLight) {
      const lCenter = sampleLight(ax, ay, az);

      const um = opaqueForAO(ax - udx, ay - udy, az - udz);
      const up = opaqueForAO(ax + udx, ay + udy, az + udz);
      const vm = opaqueForAO(ax - vdx, ay - vdy, az - vdz);
      const vp = opaqueForAO(ax + vdx, ay + vdy, az + vdz);

      const c0 = opaqueForAO(ax - udx - vdx, ay - udy - vdy, az - udz - vdz);
      const c1 = opaqueForAO(ax + udx - vdx, ay + udy - vdy, az + udz - vdz);
      const c2 = opaqueForAO(ax + udx + vdx, ay + udy + vdy, az + udz + vdz);
      const c3 = opaqueForAO(ax - udx + vdx, ay - udy + vdy, az - udz + vdz);

      cAO[0] = calcAO(um, vm, c0);
      cAO[1] = calcAO(up, vm, c1);
      cAO[2] = calcAO(up, vp, c2);
      cAO[3] = calcAO(um, vp, c3);

      const lUm = um ? 0 : sampleLight(ax - udx, ay - udy, az - udz);
      const lUp = up ? 0 : sampleLight(ax + udx, ay + udy, az + udz);
      const lVm = vm ? 0 : sampleLight(ax - vdx, ay - vdy, az - vdz);
      const lVp = vp ? 0 : sampleLight(ax + vdx, ay + vdy, az + vdz);

      const lC0 = ((um && vm) || c0) ? 0 : sampleLight(ax - udx - vdx, ay - udy - vdy, az - udz - vdz);
      const lC1 = ((up && vm) || c1) ? 0 : sampleLight(ax + udx - vdx, ay + udy - vdy, az + udz - vdz);
      const lC2 = ((up && vp) || c2) ? 0 : sampleLight(ax + udx + vdx, ay + udy + vdy, az + udz + vdz);
      const lC3 = ((um && vp) || c3) ? 0 : sampleLight(ax - udx + vdx, ay - udy + vdy, az - udz + vdz);

      let p0 = smoothCornerLight(lCenter, um, lUm, vm, lVm, c0, lC0);
      let p1 = smoothCornerLight(lCenter, up, lUp, vm, lVm, c1, lC1);
      let p2 = smoothCornerLight(lCenter, up, lUp, vp, lVp, c2, lC2);
      let p3 = smoothCornerLight(lCenter, um, lUm, vp, lVp, c3, lC3);

      if (minBlockLight > 0) {
        if ((p0 & 15) < minBlockLight) p0 = (p0 & 240) | minBlockLight;
        if ((p1 & 15) < minBlockLight) p1 = (p1 & 240) | minBlockLight;
        if ((p2 & 15) < minBlockLight) p2 = (p2 & 240) | minBlockLight;
        if ((p3 & 15) < minBlockLight) p3 = (p3 & 240) | minBlockLight;
      }

      cLight[0] = p0;
      cLight[1] = p1;
      cLight[2] = p2;
      cLight[3] = p3;
    }

    solidVBuf.len = 0;
    solidIBuf.len = 0;
    cutoutVBuf.len = 0;
    cutoutIBuf.len = 0;
    transVBuf.len = 0;
    transIBuf.len = 0;

    const pos = [0, 0, 0];

    function sweepGreedy(uSize, vStart, vEnd, emitFn) {
      for (let v = vStart; v <= vEnd; v++) {
        const vRow = v * uSize;
        for (let u = 0; u < uSize; ) {
          const a = maskA[vRow + u];
          if (a === 0) {
            u++;
            continue;
          }
          const b = maskB[vRow + u];
          let w = 1;
          while (u + w < uSize && maskA[vRow + u + w] === a && maskB[vRow + u + w] === b) {
            w++;
          }
          let h = 1;
          outer: while (v + h <= vEnd) {
            const rOff = (v + h) * uSize + u;
            for (let k = 0; k < w; k++) {
              if (maskA[rOff + k] !== a || maskB[rOff + k] !== b) break outer;
            }
            h++;
          }
          for (let dv = 0; dv < h; dv++) {
            const rOff = (v + dv) * uSize + u;
            for (let du = 0; du < w; du++) {
              maskA[rOff + du] = 0;
            }
          }
          emitFn(a, b, u, v, w, h);
          u += w;
        }
      }
    }

    // =========================================================================
    // PASS 1: Solid Opaque Greedy Mesh (9 floats/vert)
    // =========================================================================
    if (solidMaxY >= 0) {
      for (let f = 0; f < 6; f++) {
        const face = FACES[f];
        const axis = face.axis, uAxis = face.uAxis, vAxis = face.vAxis;
        const nx = face.nx, ny = face.ny, nz = face.nz;
        const uSize = CHUNK_X; // uAxis is always X or Z (both 16)
        const dStart = axis === 1 ? solidMinY : 0;
        const dEnd = axis === 1 ? solidMaxY : (axis === 0 ? CHUNK_X - 1 : CHUNK_Z - 1);
        const vStart = vAxis === 1 ? solidMinY : 0;
        const vEnd = vAxis === 1 ? solidMaxY : CHUNK_Z - 1;
        const udx = uAxis === 0 ? 1 : 0, udy = uAxis === 1 ? 1 : 0, udz = uAxis === 2 ? 1 : 0;
        const vdx = vAxis === 0 ? 1 : 0, vdy = vAxis === 1 ? 1 : 0, vdz = vAxis === 2 ? 1 : 0;

        for (let d = dStart; d <= dEnd; d++) {
          let anyFace = false;
          for (let v = vStart; v <= vEnd; v++) {
            const rowOff = v * uSize;
            for (let u = 0; u < uSize; u++) {
              pos[axis] = d; pos[uAxis] = u; pos[vAxis] = v;
              const lx = pos[0], ly = pos[1], lz = pos[2];
              const id = blocks[(ly << 8) | (lz << 4) | lx];
              if (!isSolidGreedy[id]) {
                maskA[rowOff + u] = 0;
                continue;
              }
              // Unloaded neighbor chunk treated as opaque (BEDROCK) to avoid outer-edge curtain walls.
              const nid = sampleBlock(lx + nx, ly + ny, lz + nz, BEDROCK);
              if (isOpaqueOccluder[nid]) {
                maskA[rowOff + u] = 0;
                continue;
              }
              computeFaceCorners(lx + nx, ly + ny, lz + nz, udx, udy, udz, vdx, vdy, vdz, blockEmitTable[id] >= 15 ? 15 : 0);
              const tex = faceTexTable[id * 6 + f];
              maskA[rowOff + u] = (((tex + 1) & 255) | (cAO[0] << 8) | (cAO[1] << 10) | (cAO[2] << 12) | (cAO[3] << 14)) >>> 0;
              maskB[rowOff + u] = (cLight[0] | (cLight[1] << 8) | (cLight[2] << 16) | (cLight[3] << 24)) >>> 0;
              anyFace = true;
            }
          }
          if (!anyFace) continue;

          const planeD = d + face.off;
          sweepGreedy(uSize, vStart, vEnd, function (a, b, u, v, w, h) {
            const tex = (a & 255) - 1;
            const a0 = AO_CURVE[(a >>> 8) & 3];
            const a1 = AO_CURVE[(a >>> 10) & 3];
            const a2 = AO_CURVE[(a >>> 12) & 3];
            const a3 = AO_CURVE[(a >>> 14) & 3];
            const l0 = b & 255;
            const l1 = (b >>> 8) & 255;
            const l2 = (b >>> 16) & 255;
            const l3 = (b >>> 24) & 255;

            pos[axis] = planeD;
            pos[uAxis] = u;     pos[vAxis] = v;     const x0 = pos[0] + wx0, y0 = pos[1], z0 = pos[2] + wz0;
            pos[uAxis] = u + w; pos[vAxis] = v;     const x1 = pos[0] + wx0, y1 = pos[1], z1 = pos[2] + wz0;
            pos[uAxis] = u + w; pos[vAxis] = v + h; const x2 = pos[0] + wx0, y2 = pos[1], z2 = pos[2] + wz0;
            pos[uAxis] = u;     pos[vAxis] = v + h; const x3 = pos[0] + wx0, y3 = pos[1], z3 = pos[2] + wz0;

            let u0, v0, u1, v1, u2, v2, u3, v3;
            if (face.side) {
              if (face.flipU) {
                u0 = w; v0 = h; u1 = 0; v1 = h; u2 = 0; v2 = 0; u3 = w; v3 = 0;
              } else {
                u0 = 0; v0 = h; u1 = w; v1 = h; u2 = w; v2 = 0; u3 = 0; v3 = 0;
              }
            } else {
              u0 = 0; v0 = 0; u1 = w; v1 = 0; u2 = w; v2 = h; u3 = 0; v3 = h;
            }

            emitLitQuad9(
              solidVBuf, solidIBuf, face,
              x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3,
              u0, v0, u1, v1, u2, v2, u3, v3,
              tex, a0, a1, a2, a3, l0, l1, l2, l3
            );
          });
        }
      }
    }

    // =========================================================================
    // PASS 2: Custom 3D Blocks & Cutout Geometry (9 floats/vert)
    // =========================================================================
    if (specialMaxY >= 0) {
      const scanMinY = specialMinY < CHUNK_Y ? specialMinY : 0;
      const scanMaxY = specialMaxY >= 0 ? specialMaxY : CHUNK_Y - 1;

      for (let ly = scanMinY; ly <= scanMaxY; ly++) {
        const yOff = ly << 8;
        for (let lz = 0; lz < CHUNK_Z; lz++) {
          const zOff = yOff | (lz << 4);
          for (let lx = 0; lx < CHUNK_X; lx++) {
            const id = blocks[zOff | lx];
            if (id === 0 || !isSpecialPassBlock[id]) continue;

            const wx = wx0 + lx;
            const wy = ly;
            const wz = wz0 + lz;

            // Cactus: inset 1/16 (0.0625) on sides, emitted into solid opaque pass.
            if (id === CACTUS) {
              const cx0 = wx + 0.0625, cx1 = wx + 0.9375;
              const cz0 = wz + 0.0625, cz1 = wz + 0.9375;
              const cy0 = wy, cy1 = wy + 1.0;
              for (let f = 0; f < 6; f++) {
                const face = FACES[f];
                const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, BEDROCK);
                if (isOpaqueOccluder[nid]) continue;
                if ((f === 0 || f === 1) && nid === CACTUS) continue;
                const udx = face.uAxis === 0 ? 1 : 0, udy = face.uAxis === 1 ? 1 : 0, udz = face.uAxis === 2 ? 1 : 0;
                const vdx = face.vAxis === 0 ? 1 : 0, vdy = face.vAxis === 1 ? 1 : 0, vdz = face.vAxis === 2 ? 1 : 0;
                computeFaceCorners(lx + face.nx, ly + face.ny, lz + face.nz, udx, udy, udz, vdx, vdy, vdz, 0);
                const tex = faceTexTable[id * 6 + f];
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  cx0, cy0, cz0, cx1, cy1, cz1,
                  0.0, 1.0, 0.0, 1.0,
                  tex,
                  AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]],
                  cLight[0], cLight[1], cLight[2], cLight[3]
                );
              }
              continue;
            }

            // Half-height bottom slabs (OAK_SLAB, COBBLE_SLAB): solid pass, never occluding full blocks
            if (isSlabBlock[id]) {
              const sy0 = wy, sy1 = wy + 0.5;
              for (let f = 0; f < 6; f++) {
                const face = FACES[f];
                const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, BEDROCK);
                if (f === 1) {
                  if (isOpaqueOccluder[nid]) continue;
                } else if (f >= 2) {
                  if (isOpaqueOccluder[nid] || isSlabBlock[nid]) continue;
                }
                const udx = face.uAxis === 0 ? 1 : 0, udy = face.uAxis === 1 ? 1 : 0, udz = face.uAxis === 2 ? 1 : 0;
                const vdx = face.vAxis === 0 ? 1 : 0, vdy = face.vAxis === 1 ? 1 : 0, vdz = face.vAxis === 2 ? 1 : 0;
                if (f === 0) {
                  computeFaceCorners(lx, ly, lz, udx, udy, udz, vdx, vdy, vdz, 0);
                } else {
                  computeFaceCorners(lx + face.nx, ly + face.ny, lz + face.nz, udx, udy, udz, vdx, vdy, vdz, 0);
                }
                const tex = faceTexTable[id * 6 + f];
                const vTop = f >= 2 ? 0.5 : 0.0;
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  wx, sy0, wz, wx + 1.0, sy1, wz + 1.0,
                  0.0, 1.0, vTop, 1.0,
                  tex,
                  AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]],
                  cLight[0], cLight[1], cLight[2], cLight[3]
                );
              }
              continue;
            }

            // 3D Oak Fence: central 4/16 post + auto-connecting top & bottom rails
            if (isFenceBlock[id]) {
              const tex = faceTexTable[id * 6 + 2];
              const pl = sampleLight(lx, ly, lz);
              const px0 = wx + 0.375, px1 = wx + 0.625;
              const pz0 = wz + 0.375, pz1 = wz + 0.625;
              const aboveId = sampleBlock(lx, ly + 1, lz, 0);
              const belowId = sampleBlock(lx, ly - 1, lz, BEDROCK);

              // Central post
              if (!isOpaqueOccluder[aboveId] && !isFenceBlock[aboveId]) {
                emitBoxFace9(solidVBuf, solidIBuf, 0, px0, wy, pz0, px1, wy + 1.0, pz1, 0.375, 0.625, 0.375, 0.625, tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);
              }
              if (!isOpaqueOccluder[belowId] && !isFenceBlock[belowId]) {
                emitBoxFace9(solidVBuf, solidIBuf, 1, px0, wy, pz0, px1, wy + 1.0, pz1, 0.375, 0.625, 0.375, 0.625, tex, 0.9, 0.9, 0.9, 0.9, pl, pl, pl, pl);
              }
              for (let sf = 2; sf < 6; sf++) {
                emitBoxFace9(solidVBuf, solidIBuf, sf, px0, wy, pz0, px1, wy + 1.0, pz1, 0.375, 0.625, 0.0, 1.0, tex, 0.94, 0.94, 1.0, 1.0, pl, pl, pl, pl);
              }

              // Connecting horizontal rails (top: 0.75..0.9375, bottom: 0.375..0.5625, width 2/16)
              const nbPX = sampleBlock(lx + 1, ly, lz, 0);
              const nbNX = sampleBlock(lx - 1, ly, lz, 0);
              const nbPZ = sampleBlock(lx, ly, lz + 1, 0);
              const nbNZ = sampleBlock(lx, ly, lz - 1, 0);
              const railHeights = [[0.75, 0.9375], [0.375, 0.5625]];

              const emitRail = function (rx0, ry0, rz0, rx1, ry1, rz1, skipFace, uSpan) {
                for (let rf = 0; rf < 6; rf++) {
                  if (rf === skipFace) continue;
                  const uMax = (rf === 2 || rf === 3) ? (rz1 - rz0) : (rf === 4 || rf === 5 ? (rx1 - rx0) : uSpan);
                  const vMax = (rf <= 1) ? (rz1 - rz0) : (ry1 - ry0);
                  emitBoxFace9(solidVBuf, solidIBuf, rf, rx0, ry0, rz0, rx1, ry1, rz1, 0.0, uMax, 0.0, vMax, tex, 0.96, 0.96, 0.96, 0.96, pl, pl, pl, pl);
                }
              };

              if (isFenceBlock[nbPX] || isDoorBlock[nbPX] || isOpaqueOccluder[nbPX]) {
                for (let ri = 0; ri < 2; ri++) {
                  emitRail(px1, wy + railHeights[ri][0], wz + 0.4375, wx + 1.0, wy + railHeights[ri][1], wz + 0.5625, 3, 0.375);
                }
              }
              if (isFenceBlock[nbNX] || isDoorBlock[nbNX] || isOpaqueOccluder[nbNX]) {
                for (let ri = 0; ri < 2; ri++) {
                  emitRail(wx, wy + railHeights[ri][0], wz + 0.4375, px0, wy + railHeights[ri][1], wz + 0.5625, 2, 0.375);
                }
              }
              if (isFenceBlock[nbPZ] || isDoorBlock[nbPZ] || isOpaqueOccluder[nbPZ]) {
                for (let ri = 0; ri < 2; ri++) {
                  emitRail(wx + 0.4375, wy + railHeights[ri][0], pz1, wx + 0.5625, wy + railHeights[ri][1], wz + 1.0, 5, 0.125);
                }
              }
              if (isFenceBlock[nbNZ] || isDoorBlock[nbNZ] || isOpaqueOccluder[nbNZ]) {
                for (let ri = 0; ri < 2; ri++) {
                  emitRail(wx + 0.4375, wy + railHeights[ri][0], wz, wx + 0.5625, wy + railHeights[ri][1], pz0, 4, 0.125);
                }
              }
              continue;
            }

            // Blocky Minecraft Bed: 4 wooden corner legs + mattress with pillow & red blanket
            if (isBedBlock[id]) {
              const texTop = faceTexTable[id * 6 + 0];
              const texBot = faceTexTable[id * 6 + 1];
              const texSide = faceTexTable[id * 6 + 2];
              const pl = sampleLight(lx, ly, lz);
              const belowOpaque = isOpaqueOccluder[sampleBlock(lx, ly - 1, lz, BEDROCK)];

              // 4 corner legs (0..0.1875 Y, 3/16 x 3/16 footprint)
              const legOffsets = [[0, 0], [0.8125, 0], [0, 0.8125], [0.8125, 0.8125]];
              for (let li = 0; li < 4; li++) {
                const lx0 = wx + legOffsets[li][0];
                const lz0 = wz + legOffsets[li][1];
                const lx1 = lx0 + 0.1875;
                const lz1 = lz0 + 0.1875;
                if (!belowOpaque) {
                  emitBoxFace9(solidVBuf, solidIBuf, 1, lx0, wy, lz0, lx1, wy + 0.1875, lz1, 0.0, 0.1875, 0.0, 0.1875, texBot, 0.85, 0.85, 0.85, 0.85, pl, pl, pl, pl);
                }
                for (let sf = 2; sf < 6; sf++) {
                  emitBoxFace9(solidVBuf, solidIBuf, sf, lx0, wy, lz0, lx1, wy + 0.1875, lz1, 0.0, 0.1875, 0.8125, 1.0, texBot, 0.86, 0.86, 0.94, 0.94, pl, pl, pl, pl);
                }
              }

              // Mattress box (0.1875..0.5625 Y, full 0..1 X/Z)
              const my0 = wy + 0.1875, my1 = wy + 0.5625;
              emitBoxFace9(solidVBuf, solidIBuf, 0, wx, my0, wz, wx + 1.0, my1, wz + 1.0, 0.0, 1.0, 0.0, 1.0, texTop, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);
              emitBoxFace9(solidVBuf, solidIBuf, 1, wx, my0, wz, wx + 1.0, my1, wz + 1.0, 0.0, 1.0, 0.0, 1.0, texBot, 0.86, 0.86, 0.86, 0.86, pl, pl, pl, pl);
              for (let sf = 2; sf < 6; sf++) {
                const face = FACES[sf];
                const nid = sampleBlock(lx + face.nx, ly, lz + face.nz, 0);
                if (isOpaqueOccluder[nid]) continue;
                const fl = maxPackedLight(pl, sampleLight(lx + face.nx, ly, lz + face.nz));
                emitBoxFace9(solidVBuf, solidIBuf, sf, wx, my0, wz, wx + 1.0, my1, wz + 1.0, 0.0, 1.0, 0.0, 0.6875, texSide, 0.94, 0.94, 1.0, 1.0, fl, fl, fl, fl);
              }
              continue;
            }

            if (!isCutoutBlock[id]) continue;

            // Oak Door (closed & open): 3/16-thick cutout panel with transparent upper windows
            if (isDoorBlock[id]) {
              const tex = faceTexTable[id * 6 + 2];
              const baseL = sampleLight(lx, ly, lz);
              const wallX = isSolidWallBlock[sampleBlock(lx - 1, ly, lz, 0)] || isSolidWallBlock[sampleBlock(lx + 1, ly, lz, 0)];
              const wallZ = isSolidWallBlock[sampleBlock(lx, ly, lz - 1, 0)] || isSolidWallBlock[sampleBlock(lx, ly, lz + 1, 0)];
              const closedSpansZ = wallZ && !wallX;
              const isOpen = (id === OAK_DOOR_OPEN);
              const spansZ = isOpen ? !closedSpansZ : closedSpansZ;

              const dx0 = wx;
              const dx1 = spansZ ? (wx + 0.1875) : (wx + 1.0);
              const dz0 = wz;
              const dz1 = spansZ ? (wz + 1.0) : (wz + 0.1875);

              for (let f = 0; f < 6; f++) {
                const face = FACES[f];
                const fl = maxPackedLight(baseL, sampleLight(lx + face.nx, ly + face.ny, lz + face.nz));
                if (f === 0 || f === 1) {
                  // Solid wood frame strip for top/bottom edge
                  emitBoxFace9(cutoutVBuf, cutoutIBuf, f, dx0, wy, dz0, dx1, wy + 1.0, dz1, 0.0, 0.125, 0.0, 0.125, tex, 1.0, 1.0, 1.0, 1.0, fl, fl, fl, fl);
                } else {
                  const isBroad = spansZ ? (f === 2 || f === 3) : (f === 4 || f === 5);
                  const uMax = isBroad ? 1.0 : 0.125;
                  emitBoxFace9(cutoutVBuf, cutoutIBuf, f, dx0, wy, dz0, dx1, wy + 1.0, dz1, 0.0, uMax, 0.0, 1.0, tex, 1.0, 1.0, 1.0, 1.0, fl, fl, fl, fl);
                }
              }
              continue;
            }

            // Fire: crossed diagonals + angled perimeter flame sheets, full light (15,15)
            if (isFireBlock[id]) {
              const tex = faceTexTable[id * 6 + 2];
              const pl = 255; // (15 << 4) | 15
              ensureFloatCap(cutoutVBuf, 216);
              ensureUint32Cap(cutoutIBuf, 72);
              const d = cutoutVBuf.data;
              const idata = cutoutIBuf.data;
              let vo = cutoutVBuf.len;
              let io = cutoutIBuf.len;

              const pushDoubleQuad = function (ax, ay, az, bx, by, bz, cx2, cy2, cz2, dx2, dy2, dz2) {
                const b = (vo / 9) | 0;
                d[vo++] = ax;  d[vo++] = ay;  d[vo++] = az;  d[vo++] = 0.01; d[vo++] = 0.99; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = bx;  d[vo++] = by;  d[vo++] = bz;  d[vo++] = 0.99; d[vo++] = 0.99; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = cx2; d[vo++] = cy2; d[vo++] = cz2; d[vo++] = 0.99; d[vo++] = 0.02; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = dx2; d[vo++] = dy2; d[vo++] = dz2; d[vo++] = 0.01; d[vo++] = 0.02; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
                idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;
              };

              // 2 crossed diagonal flames
              pushDoubleQuad(wx + 0.08, wy, wz + 0.08, wx + 0.92, wy, wz + 0.92, wx + 0.92, wy + 1.0, wz + 0.92, wx + 0.08, wy + 1.0, wz + 0.08);
              pushDoubleQuad(wx + 0.08, wy, wz + 0.92, wx + 0.92, wy, wz + 0.08, wx + 0.92, wy + 1.0, wz + 0.08, wx + 0.08, wy + 1.0, wz + 0.92);
              // 4 slightly inward-angled perimeter flame tongues
              pushDoubleQuad(wx + 0.04, wy, wz + 0.06, wx + 0.96, wy, wz + 0.06, wx + 0.90, wy + 0.94, wz + 0.24, wx + 0.10, wy + 0.94, wz + 0.24);
              pushDoubleQuad(wx + 0.96, wy, wz + 0.94, wx + 0.04, wy, wz + 0.94, wx + 0.10, wy + 0.94, wz + 0.76, wx + 0.90, wy + 0.94, wz + 0.76);
              pushDoubleQuad(wx + 0.06, wy, wz + 0.96, wx + 0.06, wy, wz + 0.04, wx + 0.24, wy + 0.94, wz + 0.10, wx + 0.24, wy + 0.94, wz + 0.90);
              pushDoubleQuad(wx + 0.94, wy, wz + 0.04, wx + 0.94, wy, wz + 0.96, wx + 0.76, wy + 0.94, wz + 0.90, wx + 0.76, wy + 0.94, wz + 0.10);

              cutoutVBuf.len = vo;
              cutoutIBuf.len = io;
              continue;
            }

            // Cross-quad flora (TALL_GRASS, POPPY, DANDELION, SUGAR_CANE)
            if (isCrossBlock[id]) {
              const tex = faceTexTable[id * 6 + 2];
              const pl = sampleLight(lx, ly, lz);
              const x0 = wx + 0.15, x1 = wx + 0.85;
              const z0 = wz + 0.15, z1 = wz + 0.85;
              const y0 = wy, y1 = wy + 1.0;

              // Emit 2 intersecting diagonal double-sided quads (v=0 at top, v=1 at bottom)
              ensureFloatCap(cutoutVBuf, 72);
              ensureUint32Cap(cutoutIBuf, 24);
              const d = cutoutVBuf.data;
              const idata = cutoutIBuf.data;
              let vo = cutoutVBuf.len;
              let io = cutoutIBuf.len;
              let b = (vo / 9) | 0;

              // Diagonal 1: (x0,*,z0) -> (x1,*,z1)
              d[vo++] = x0; d[vo++] = y0; d[vo++] = z0; d[vo++] = 0; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y0; d[vo++] = z1; d[vo++] = 1; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y1; d[vo++] = z1; d[vo++] = 1; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x0; d[vo++] = y1; d[vo++] = z0; d[vo++] = 0; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              // Front & back
              idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
              idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

              // Diagonal 2: (x0,*,z1) -> (x1,*,z0)
              b += 4;
              d[vo++] = x0; d[vo++] = y0; d[vo++] = z1; d[vo++] = 0; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y0; d[vo++] = z0; d[vo++] = 1; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y1; d[vo++] = z0; d[vo++] = 1; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x0; d[vo++] = y1; d[vo++] = z1; d[vo++] = 0; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              // Front & back
              idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
              idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

              cutoutVBuf.len = vo;
              cutoutIBuf.len = io;
              continue;
            }

            // 3D Torch post (width 2/16 = 0.125, centered 0.4375..0.5625, height 11/16 = 0.6875)
            if (id === TORCH) {
              const tex = faceTexTable[id * 6 + 2];
              const vLight = sampleLight(lx, ly, lz);
              const sky = (vLight >> 4) & 15;
              const blk = Math.max(vLight & 15, 14);
              const pl = (sky << 4) | blk;

              const tx0 = wx + 0.4375, tx1 = wx + 0.5625;
              const ty0 = wy,          ty1 = wy + 0.6875;
              const tz0 = wz + 0.4375, tz1 = wz + 0.5625;

              // Top cap (+Y): maps to bright flame core pixels of 16x16 torch tile (x:7..9, y:4..6)
              emitBoxFace9(
                cutoutVBuf, cutoutIBuf, 0,
                tx0, ty0, tz0, tx1, ty1, tz1,
                0.4375, 0.5625, 0.25, 0.375,
                tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
              );
              // 4 vertical sides (+X, -X, +Z, -Z): maps to flame + stick (x:7..9, y:4..16) with v=0.25 at top
              for (let sf = 2; sf < 6; sf++) {
                emitBoxFace9(
                  cutoutVBuf, cutoutIBuf, sf,
                  tx0, ty0, tz0, tx1, ty1, tz1,
                  0.4375, 0.5625, 0.25, 1.0,
                  tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
                );
              }
              continue;
            }

            // Ladder: thin panel flush (0.06) against an adjacent solid wall (fallback -Z)
            if (id === LADDER) {
              const tex = faceTexTable[id * 6 + 2];
              const pl = sampleLight(lx, ly, lz);
              const wNZ = isSolidWallBlock[sampleBlock(lx, ly, lz - 1, 0)];
              const wPZ = isSolidWallBlock[sampleBlock(lx, ly, lz + 1, 0)];
              const wNX = isSolidWallBlock[sampleBlock(lx - 1, ly, lz, 0)];
              const wPX = isSolidWallBlock[sampleBlock(lx + 1, ly, lz, 0)];

              if (wNZ) {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 4, wx, wy, wz, wx + 1, wy + 1, wz + 0.06, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              } else if (wPZ) {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 5, wx, wy, wz + 0.94, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              } else if (wNX) {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 2, wx, wy, wz, wx + 0.06, wy + 1, wz + 1, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              } else if (wPX) {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 3, wx + 0.94, wy, wz, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              } else {
                // Fallback -Z (double-sided when freestanding so visible from either side)
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 4, wx, wy, wz, wx + 1, wy + 1, wz + 0.06, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 5, wx, wy, wz + 0.06, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              }
              continue;
            }

            // Fancy leaves (OAK_LEAVES, BIRCH_LEAVES, SPRUCE_LEAVES) & any other cube cutout block:
            // Emit faces exposed to any non-opaque neighbor for lush layered foliage depth.
            for (let f = 0; f < 6; f++) {
              const face = FACES[f];
              const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, BEDROCK);
              if (isOpaqueOccluder[nid]) continue;
              const udx = face.uAxis === 0 ? 1 : 0, udy = face.uAxis === 1 ? 1 : 0, udz = face.uAxis === 2 ? 1 : 0;
              const vdx = face.vAxis === 0 ? 1 : 0, vdy = face.vAxis === 1 ? 1 : 0, vdz = face.vAxis === 2 ? 1 : 0;
              computeFaceCorners(lx + face.nx, ly + face.ny, lz + face.nz, udx, udy, udz, vdx, vdy, vdz, 0);
              const tex = faceTexTable[id * 6 + f];
              emitBoxFace9(
                cutoutVBuf, cutoutIBuf, f,
                wx, wy, wz, wx + 1, wy + 1, wz + 1,
                0.0, 1.0, 0.0, 1.0,
                tex,
                AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]],
                cLight[0], cLight[1], cLight[2], cLight[3]
              );
            }
          }
        }
      }
    }

    // =========================================================================
    // PASS 3: Translucent Greedy Mesh (WATER, LAVA, GLASS, ICE) + Custom PORTAL
    // [x, y, z, u, v, texLayer, topFlag, packedLight] - 8 floats/vert
    // =========================================================================
    if (transMaxY >= 0) {
      for (let f = 0; f < 6; f++) {
        const face = FACES[f];
        const axis = face.axis, uAxis = face.uAxis, vAxis = face.vAxis;
        const nx = face.nx, ny = face.ny, nz = face.nz;
        const uSize = CHUNK_X;
        const dStart = axis === 1 ? transMinY : 0;
        const dEnd = axis === 1 ? transMaxY : (axis === 0 ? CHUNK_X - 1 : CHUNK_Z - 1);
        const vStart = vAxis === 1 ? transMinY : 0;
        const vEnd = vAxis === 1 ? transMaxY : CHUNK_Z - 1;
        const udx = uAxis === 0 ? 1 : 0, udy = uAxis === 1 ? 1 : 0, udz = uAxis === 2 ? 1 : 0;
        const vdx = vAxis === 0 ? 1 : 0, vdy = vAxis === 1 ? 1 : 0, vdz = vAxis === 2 ? 1 : 0;

        for (let d = dStart; d <= dEnd; d++) {
          let anyTrans = false;
          for (let v = vStart; v <= vEnd; v++) {
            const rowOff = v * uSize;
            for (let u = 0; u < uSize; u++) {
              pos[axis] = d; pos[uAxis] = u; pos[vAxis] = v;
              const lx = pos[0], ly = pos[1], lz = pos[2];
              const id = blocks[(ly << 8) | (lz << 4) | lx];
              if (!isTranslucentBlock[id] || isPortalBlock[id]) {
                maskA[rowOff + u] = 0;
                continue;
              }
              const fluid = isFluidBlock[id];
              // Treat unloaded neighbor chunk as same block/fluid so no outer ocean curtain walls appear.
              const nid = sampleBlock(lx + nx, ly + ny, lz + nz, id);
              if (nid === id) {
                maskA[rowOff + u] = 0;
                continue;
              }
              // For lowered fluid +Y surface, still emit even if an opaque block sits directly above
              // because the surface is lowered by 0.12. For all other faces, cull against opaque blocks.
              if (!(f === 0 && fluid) && isOpaqueOccluder[nid]) {
                maskA[rowOff + u] = 0;
                continue;
              }

              const topFlagBit = (f === 0 && fluid) ? 1 : 0;
              let loweredSideBit = 0;
              if (face.side && fluid) {
                const aboveId = sampleBlock(lx, ly + 1, lz, 0);
                if (aboveId !== id) loweredSideBit = 1;
              }

              const minBlk = (id === LAVA) ? 15 : 0;
              if (f === 0 && fluid && isOpaqueOccluder[nid]) {
                computeFaceCorners(lx, ly, lz, udx, udy, udz, vdx, vdy, vdz, minBlk);
              } else {
                computeFaceCorners(lx + nx, ly + ny, lz + nz, udx, udy, udz, vdx, vdy, vdz, minBlk);
              }
              const tex = faceTexTable[id * 6 + f];
              maskA[rowOff + u] = (((tex + 1) & 255) | (topFlagBit << 8) | (loweredSideBit << 9)) >>> 0;
              maskB[rowOff + u] = (cLight[0] | (cLight[1] << 8) | (cLight[2] << 16) | (cLight[3] << 24)) >>> 0;
              anyTrans = true;
            }
          }
          if (!anyTrans) continue;

          sweepGreedy(uSize, vStart, vEnd, function (a, b, u, v, w, h) {
            const tex = (a & 255) - 1;
            const topFlag = ((a >>> 8) & 1) ? 1.0 : 0.0;
            const loweredSide = ((a >>> 9) & 1) !== 0;

            const l0 = b & 255;
            const l1 = (b >>> 8) & 255;
            const l2 = (b >>> 16) & 255;
            const l3 = (b >>> 24) & 255;

            const planeD = topFlag > 0.5 ? (d + 0.88) : (d + face.off);
            const spanV = loweredSide ? (h - 0.12) : h;

            pos[axis] = planeD;
            pos[uAxis] = u;     pos[vAxis] = v;         const x0 = pos[0] + wx0, y0 = pos[1], z0 = pos[2] + wz0;
            pos[uAxis] = u + w; pos[vAxis] = v;         const x1 = pos[0] + wx0, y1 = pos[1], z1 = pos[2] + wz0;
            pos[uAxis] = u + w; pos[vAxis] = v + spanV; const x2 = pos[0] + wx0, y2 = pos[1], z2 = pos[2] + wz0;
            pos[uAxis] = u;     pos[vAxis] = v + spanV; const x3 = pos[0] + wx0, y3 = pos[1], z3 = pos[2] + wz0;

            let u0, v0, u1, v1, u2, v2, u3, v3;
            if (face.side) {
              if (face.flipU) {
                u0 = w; v0 = spanV; u1 = 0; v1 = spanV; u2 = 0; v2 = 0; u3 = w; v3 = 0;
              } else {
                u0 = 0; v0 = spanV; u1 = w; v1 = spanV; u2 = w; v2 = 0; u3 = 0; v3 = 0;
              }
            } else {
              u0 = 0; v0 = 0; u1 = w; v1 = 0; u2 = w; v2 = spanV; u3 = 0; v3 = spanV;
            }

            const base = (transVBuf.len / 8) | 0;
            ensureFloatCap(transVBuf, 32);
            const td = transVBuf.data;
            let o = transVBuf.len;
            td[o++] = x0; td[o++] = y0; td[o++] = z0; td[o++] = u0; td[o++] = v0; td[o++] = tex; td[o++] = topFlag; td[o++] = l0;
            td[o++] = x1; td[o++] = y1; td[o++] = z1; td[o++] = u1; td[o++] = v1; td[o++] = tex; td[o++] = topFlag; td[o++] = l1;
            td[o++] = x2; td[o++] = y2; td[o++] = z2; td[o++] = u2; td[o++] = v2; td[o++] = tex; td[o++] = topFlag; td[o++] = l2;
            td[o++] = x3; td[o++] = y3; td[o++] = z3; td[o++] = u3; td[o++] = v3; td[o++] = tex; td[o++] = topFlag; td[o++] = l3;
            transVBuf.len = o;

            const s0 = (l0 >> 4) + (l0 & 15);
            const s1 = (l1 >> 4) + (l1 & 15);
            const s2 = (l2 >> 4) + (l2 & 15);
            const s3 = (l3 >> 4) + (l3 & 15);
            pushQuadIndices(transIBuf, base, face.rev, s0 + s2 > s1 + s3);
          });
        }
      }

      // Nether Portal: 4/16-thick translucent purple pane auto-aligned along Obsidian/Portal frame axis
      if (hasPortal) {
        const isFrameNeighbor = function (lx, ly, lz) {
          const nb = sampleBlock(lx, ly, lz, 0);
          return nb === PORTAL || nb === OBSIDIAN;
        };
        for (let ly = transMinY; ly <= transMaxY; ly++) {
          const yOff = ly << 8;
          for (let lz = 0; lz < CHUNK_Z; lz++) {
            const zOff = yOff | (lz << 4);
            for (let lx = 0; lx < CHUNK_X; lx++) {
              const id = blocks[zOff | lx];
              if (!isPortalBlock[id]) continue;

              const wx = wx0 + lx;
              const wy = ly;
              const wz = wz0 + lz;
              const tex = faceTexTable[id * 6 + 2];
              const pl = (sampleLight(lx, ly, lz) & 0xF0) | 15;

              const axisX = isFrameNeighbor(lx - 1, ly, lz) || isFrameNeighbor(lx + 1, ly, lz);
              const axisZ = isFrameNeighbor(lx, ly, lz - 1) || isFrameNeighbor(lx, ly, lz + 1);
              const spanZ = axisZ && !axisX;

              const px0 = spanZ ? (wx + 0.375) : wx;
              const px1 = spanZ ? (wx + 0.625) : (wx + 1.0);
              const pz0 = spanZ ? wz : (wz + 0.375);
              const pz1 = spanZ ? (wz + 1.0) : (wz + 0.625);

              for (let pf = 0; pf < 6; pf++) {
                const face = FACES[pf];
                const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, PORTAL);
                if (nid === PORTAL) continue;
                const isBroad = spanZ ? (pf === 2 || pf === 3) : (pf === 4 || pf === 5);
                if (!isBroad && isOpaqueOccluder[nid]) continue;
                const uMax = (pf <= 1) ? (spanZ ? 0.25 : 1.0) : (isBroad ? 1.0 : 0.25);
                const vBot = (pf <= 1) ? (spanZ ? 1.0 : 0.25) : 1.0;
                emitTransBoxFace8(
                  transVBuf, transIBuf, pf,
                  px0, wy, pz0, px1, wy + 1.0, pz1,
                  0.0, uMax, 0.0, vBot,
                  tex, 2.0, pl
                );
              }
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
      cx: cx,
      cz: cz,
    };
  }

  MC.Mesher = {
    AO_CURVE: AO_CURVE,
    buildChunkMesh: buildChunkMesh,
  };
})(window.MC = window.MC || {});
