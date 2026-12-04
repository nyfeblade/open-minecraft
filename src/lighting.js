(function (MC) {
  'use strict';

  const CONST = MC.CONST || {
    CHUNK_X: 16,
    CHUNK_Y: 128,
    CHUNK_Z: 16,
    SEA_LEVEL: 44,
    MAX_LIGHT: 15,
  };

  const CHUNK_X = CONST.CHUNK_X;
  const CHUNK_Y = CONST.CHUNK_Y;
  const CHUNK_Z = CONST.CHUNK_Z;
  const MAX_LIGHT = CONST.MAX_LIGHT || 15;
  const NETHER_AMBIENT_SKY = 6;

  function isNetherDimension(world, chunk) {
    return (world && world.dimension === 'nether') || (chunk && chunk.dimension === 'nether');
  }

  const DIRS = [
    1, 0, 0,
    -1, 0, 0,
    0, 1, 0,
    0, -1, 0,
    0, 0, 1,
    0, 0, -1,
  ];

  // Reusable auto-growing Int32Array ring-buffer queue (zero per-node allocations)
  function createRingQueue(stride, initialNodes) {
    let cap = 1;
    while (cap < initialNodes) cap <<= 1;
    let mask = cap - 1;
    let data = new Int32Array(cap * stride);
    let head = 0;
    let tail = 0;
    let size = 0;

    function grow() {
      const newCap = cap << 1;
      const newData = new Int32Array(newCap * stride);
      const firstCount = Math.min(size, cap - head);
      newData.set(data.subarray(head * stride, (head + firstCount) * stride), 0);
      const secondCount = size - firstCount;
      if (secondCount > 0) {
        newData.set(data.subarray(0, secondCount * stride), firstCount * stride);
      }
      data = newData;
      cap = newCap;
      mask = cap - 1;
      head = 0;
      tail = size;
    }

    return {
      clear() {
        head = 0;
        tail = 0;
        size = 0;
      },
      isEmpty() {
        return size === 0;
      },
      push3(x, y, z) {
        if (size === cap) grow();
        const o = tail * 3;
        data[o] = x;
        data[o + 1] = y;
        data[o + 2] = z;
        tail = (tail + 1) & mask;
        size++;
      },
      push4(x, y, z, v) {
        if (size === cap) grow();
        const o = tail * 4;
        data[o] = x;
        data[o + 1] = y;
        data[o + 2] = z;
        data[o + 3] = v;
        tail = (tail + 1) & mask;
        size++;
      },
      popOffset() {
        const o = head * stride;
        head = (head + 1) & mask;
        size--;
        return o;
      },
      buffer() {
        return data;
      },
    };
  }

  const skyAddQ = createRingQueue(3, 8192);
  const skyRemQ = createRingQueue(4, 4096);
  const blkAddQ = createRingQueue(3, 8192);
  const blkRemQ = createRingQueue(4, 4096);

  // Lazy lookup tables built from MC.Registry & MC.BLOCKS
  let tablesBuilt = false;
  const opacityTable = new Uint8Array(256);
  const emissionTable = new Uint8Array(256);

  function ensureTables() {
    if (tablesBuilt) return;
    const BLK = MC.BLOCKS || {};
    const reg = MC.Registry;

    for (let id = 0; id < 256; id++) {
      let op = 15;
      let emit = 0;
      const info = reg && typeof reg.getBlockInfo === 'function' ? reg.getBlockInfo(id) : null;
      if (id === 0) {
        op = 0;
        emit = 0;
      } else if (info) {
        emit = info.light ? (info.light & 15) : 0;
        if (info.opaque) {
          op = 15;
        } else if (id === BLK.LAVA) {
          op = 15;
        } else if (id === BLK.WATER || id === BLK.ICE) {
          op = 2;
        } else if (
          id === BLK.OAK_LEAVES || id === BLK.BIRCH_LEAVES || id === BLK.SPRUCE_LEAVES ||
          id === (BLK.JUNGLE_LEAVES || 192) || id === (BLK.ACACIA_LEAVES || 196) || id === (BLK.CHERRY_LEAVES || 201)
        ) {
          op = 1;
        } else {
          op = 0;
        }
      } else {
        // Fallback defaults for Wave 1 & Wave 2 blocks if registry is minimal
        if (id === 62 || id === 72 || id === 91 || id === 92 || id === 206) emit = 15;
        else if (id === 99) emit = 10;
        else if (id === 63 || id === 67 || id === 88) emit = 7;
        else if (id === 73) emit = 4;
        else if (id === 75) emit = 1;
        if (id === 192 || id === 196 || id === 201) {
          op = 1;
        } else if (
            id === 55 || id === 56 || id === 61 || id === 62 || id === 63 ||
            id === 64 || id === 65 || id === 66 || id === 67 || id === 68 ||
            id === 69 || id === 70 || id === 73 ||
            id === 74 || id === 75 || id === 77 || id === 80 || id === 81 ||
            id === 82 || id === 83 || id === 84 || id === 85 || id === 86 ||
            id === 87 || id === 88 || id === 91 || id === 92 || id === 93 ||
            id === 94 || id === 95 || id === 96 || id === 97 || id === 98 ||
            id === 99 || id === 230 || (id >= 231 && id <= 237)
        ) {
          op = 0;
        }
      }
      // Guarantee Wave 2 light emitters always carry canonical light levels
      if (emit === 0) {
        if (id === (BLK.BREWING_STAND || 75)) emit = 1;
        else if (id === (BLK.ENDER_CHEST || 88)) emit = 7;
        else if (id === (BLK.LANTERN || 91) || id === (BLK.CAMPFIRE || 92) || id === (BLK.SHROOMLIGHT || 206)) emit = 15;
        else if (id === (BLK.SOUL_FIRE || 99)) emit = 10;
      }
      opacityTable[id] = op;
      emissionTable[id] = emit;
    }
    tablesBuilt = true;
  }

  function getOpacity(id) {
    ensureTables();
    return opacityTable[id & 255];
  }

  function getEmission(id, meta) {
    ensureTables();
    const blkId = id & 255;
    const BLK = MC.BLOCKS || {};
    if (blkId === (BLK.REDSTONE_TORCH || 67) && ((meta || 0) & 8)) {
      return 0;
    }
    if (blkId === (BLK.CAMPFIRE || 92)) {
      return ((meta || 0) & 4) ? (emissionTable[blkId] || 15) : 0;
    }
    return emissionTable[blkId];
  }

  function getChunkFor(world, wx, wz) {
    const cx = wx >> 4;
    const cz = wz >> 4;
    return world.getChunk(cx, cz);
  }

  function touchAffected(wx, wz, affected) {
    if (!affected) return;
    const cx = wx >> 4;
    const cz = wz >> 4;
    affected.add(cx + ',' + cz);
    const lx = wx & 15;
    const lz = wz & 15;
    const dx = lx === 0 ? -1 : (lx === 15 ? 1 : 0);
    const dz = lz === 0 ? -1 : (lz === 15 ? 1 : 0);
    if (dx !== 0) affected.add((cx + dx) + ',' + cz);
    if (dz !== 0) affected.add(cx + ',' + (cz + dz));
    if (dx !== 0 && dz !== 0) affected.add((cx + dx) + ',' + (cz + dz));
  }

  function getSkyFast(world, wx, wy, wz) {
    if (wy >= CHUNK_Y) return MAX_LIGHT;
    if (wy < 0) return 0;
    const chunk = getChunkFor(world, wx, wz);
    if (!chunk) return 0;
    const idx = (wy << 8) | ((wz & 15) << 4) | (wx & 15);
    return (chunk.light[idx] >> 4) & 15;
  }

  function setSkyFast(world, wx, wy, wz, val, affected) {
    if (wy < 0 || wy >= CHUNK_Y) return false;
    const chunk = getChunkFor(world, wx, wz);
    if (!chunk) return false;
    const idx = (wy << 8) | ((wz & 15) << 4) | (wx & 15);
    const cur = chunk.light[idx];
    const next = ((val & 15) << 4) | (cur & 15);
    if (cur === next) return false;
    chunk.light[idx] = next;
    touchAffected(wx, wz, affected);
    return true;
  }

  function getBlkFast(world, wx, wy, wz) {
    if (wy < 0 || wy >= CHUNK_Y) return 0;
    const chunk = getChunkFor(world, wx, wz);
    if (!chunk) return 0;
    const idx = (wy << 8) | ((wz & 15) << 4) | (wx & 15);
    return chunk.light[idx] & 15;
  }

  function setBlkFast(world, wx, wy, wz, val, affected) {
    if (wy < 0 || wy >= CHUNK_Y) return false;
    const chunk = getChunkFor(world, wx, wz);
    if (!chunk) return false;
    const idx = (wy << 8) | ((wz & 15) << 4) | (wx & 15);
    const cur = chunk.light[idx];
    const next = (cur & 0xF0) | (val & 15);
    if (cur === next) return false;
    chunk.light[idx] = next;
    touchAffected(wx, wz, affected);
    return true;
  }

  function propagateSky(world, queue, affected) {
    while (!queue.isEmpty()) {
      const o = queue.popOffset();
      const buf = queue.buffer();
      const x = buf[o];
      const y = buf[o + 1];
      const z = buf[o + 2];

      const srcChunk = getChunkFor(world, x, z);
      if (!srcChunk) continue;
      const srcIdx = (y << 8) | ((z & 15) << 4) | (x & 15);
      const curSky = (srcChunk.light[srcIdx] >> 4) & 15;
      if (curSky <= 1) continue;

      for (let d = 0; d < 18; d += 3) {
        const dx = DIRS[d];
        const dy = DIRS[d + 1];
        const dz = DIRS[d + 2];
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        if (ny < 0 || ny >= CHUNK_Y) continue;

        const nChunk = (nx >> 4) === srcChunk.cx && (nz >> 4) === srcChunk.cz
          ? srcChunk
          : getChunkFor(world, nx, nz);
        if (!nChunk || !nChunk.generated || !nChunk.lit) continue;

        const nIdx = (ny << 8) | ((nz & 15) << 4) | (nx & 15);
        const nOp = opacityTable[nChunk.blocks[nIdx]];
        if (nOp >= 15) continue;

        let nextSky;
        if (dy === -1 && curSky === MAX_LIGHT) {
          nextSky = nOp === 0 ? MAX_LIGHT : (MAX_LIGHT - nOp);
        } else {
          const step = nOp > 1 ? nOp : 1;
          nextSky = curSky - step;
        }
        if (nextSky <= 0) continue;

        const nLight = nChunk.light[nIdx];
        const nSky = (nLight >> 4) & 15;
        if (nextSky > nSky) {
          nChunk.light[nIdx] = (nextSky << 4) | (nLight & 15);
          touchAffected(nx, nz, affected);
          if (nextSky > 1 || (nextSky === MAX_LIGHT && ny > 0)) {
            queue.push3(nx, ny, nz);
          }
        }
      }
    }
  }

  function propagateBlock(world, queue, affected) {
    while (!queue.isEmpty()) {
      const o = queue.popOffset();
      const buf = queue.buffer();
      const x = buf[o];
      const y = buf[o + 1];
      const z = buf[o + 2];

      const srcChunk = getChunkFor(world, x, z);
      if (!srcChunk) continue;
      const srcIdx = (y << 8) | ((z & 15) << 4) | (x & 15);
      const curBlk = srcChunk.light[srcIdx] & 15;
      if (curBlk <= 1) continue;

      for (let d = 0; d < 18; d += 3) {
        const nx = x + DIRS[d];
        const ny = y + DIRS[d + 1];
        const nz = z + DIRS[d + 2];
        if (ny < 0 || ny >= CHUNK_Y) continue;

        const nChunk = (nx >> 4) === srcChunk.cx && (nz >> 4) === srcChunk.cz
          ? srcChunk
          : getChunkFor(world, nx, nz);
        if (!nChunk || !nChunk.generated || !nChunk.lit) continue;

        const nIdx = (ny << 8) | ((nz & 15) << 4) | (nx & 15);
        const nOp = opacityTable[nChunk.blocks[nIdx]];
        if (nOp >= 15) continue;

        const step = nOp > 1 ? nOp : 1;
        const nextBlk = curBlk - step;
        if (nextBlk <= 0) continue;

        const nLight = nChunk.light[nIdx];
        const nBlk = nLight & 15;
        if (nextBlk > nBlk) {
          nChunk.light[nIdx] = (nLight & 0xF0) | nextBlk;
          touchAffected(nx, nz, affected);
          if (nextBlk > 1) {
            queue.push3(nx, ny, nz);
          }
        }
      }
    }
  }

  function removeSky(world, remQ, addQ, affected) {
    while (!remQ.isEmpty()) {
      const o = remQ.popOffset();
      const buf = remQ.buffer();
      const x = buf[o];
      const y = buf[o + 1];
      const z = buf[o + 2];
      const val = buf[o + 3];

      for (let d = 0; d < 18; d += 3) {
        const dy = DIRS[d + 1];
        const nx = x + DIRS[d];
        const ny = y + dy;
        const nz = z + DIRS[d + 2];
        if (ny < 0 || ny >= CHUNK_Y) continue;

        const nChunk = getChunkFor(world, nx, nz);
        if (!nChunk || !nChunk.generated) continue;

        const nIdx = (ny << 8) | ((nz & 15) << 4) | (nx & 15);
        const nLight = nChunk.light[nIdx];
        const nSky = (nLight >> 4) & 15;
        if (nSky === 0) continue;

        if ((dy === -1 && val === MAX_LIGHT && nSky === MAX_LIGHT) || nSky < val) {
          nChunk.light[nIdx] = nLight & 15;
          touchAffected(nx, nz, affected);
          remQ.push4(nx, ny, nz, nSky);
        } else if (nSky >= val) {
          addQ.push3(nx, ny, nz);
        }
      }
    }
  }

  function removeBlock(world, remQ, addQ, affected) {
    const emitters = [];
    while (!remQ.isEmpty()) {
      const o = remQ.popOffset();
      const buf = remQ.buffer();
      const x = buf[o];
      const y = buf[o + 1];
      const z = buf[o + 2];
      const val = buf[o + 3];

      for (let d = 0; d < 18; d += 3) {
        const nx = x + DIRS[d];
        const ny = y + DIRS[d + 1];
        const nz = z + DIRS[d + 2];
        if (ny < 0 || ny >= CHUNK_Y) continue;

        const nChunk = getChunkFor(world, nx, nz);
        if (!nChunk || !nChunk.generated) continue;

        const nIdx = (ny << 8) | ((nz & 15) << 4) | (nx & 15);
        const nLight = nChunk.light[nIdx];
        const nBlk = nLight & 15;
        if (nBlk === 0) continue;

        if (nBlk < val) {
          nChunk.light[nIdx] = nLight & 0xF0;
          touchAffected(nx, nz, affected);
          remQ.push4(nx, ny, nz, nBlk);
          const nEmit = getEmission(nChunk.blocks[nIdx], nChunk.meta ? nChunk.meta[nIdx] : 0);
          if (nEmit > 0) {
            emitters.push(nx, ny, nz, nEmit);
          }
        } else if (nBlk >= val) {
          addQ.push3(nx, ny, nz);
        }
      }
    }

    // Restore any light emitters cleared during removal so they re-flood cleanly
    for (let i = 0; i < emitters.length; i += 4) {
      const ex = emitters[i];
      const ey = emitters[i + 1];
      const ez = emitters[i + 2];
      const em = emitters[i + 3];
      setBlkFast(world, ex, ey, ez, em, affected);
      addQ.push3(ex, ey, ez);
    }
  }

  function computeInitialLight(world, chunk) {
    ensureTables();
    const blocks = chunk.blocks;
    const light = chunk.light;
    const x0 = chunk.cx * CHUNK_X;
    const z0 = chunk.cz * CHUNK_Z;
    const nether = isNetherDimension(world, chunk);

    light.fill(0);
    skyAddQ.clear();
    blkAddQ.clear();

    // Track lowest direct-15 y per column to skip unnecessary open-sky BFS checks
    const colSkyStop = new Uint8Array(256);

    // 1. Vertical sky-light column pass (or warm Nether cave ambient) + collect local block-light emitters
    if (nether) {
      for (let lz = 0; lz < CHUNK_Z; lz++) {
        for (let lx = 0; lx < CHUNK_X; lx++) {
          const ci = (lz << 4) | lx;
          const wx = x0 + lx;
          const wz = z0 + lz;
          for (let y = CHUNK_Y - 1; y >= 0; y--) {
            const idx = (y << 8) | ci;
            const id = blocks[idx];
            const op = opacityTable[id];
            const sky = op < 15 ? Math.max(0, NETHER_AMBIENT_SKY - op) : 0;
            const emit = getEmission(id, chunk.meta ? chunk.meta[idx] : 0);
            if (sky > 0 || emit > 0) {
              light[idx] = (sky << 4) | emit;
            }
            if (emit > 0) {
              blkAddQ.push3(wx, y, wz);
            }
          }
        }
      }
    } else {
      for (let lz = 0; lz < CHUNK_Z; lz++) {
        for (let lx = 0; lx < CHUNK_X; lx++) {
          const ci = (lz << 4) | lx;
          const wx = x0 + lx;
          const wz = z0 + lz;
          let sky = MAX_LIGHT;
          let stopY = 0;

          for (let y = CHUNK_Y - 1; y >= 0; y--) {
            const idx = (y << 8) | ci;
            const id = blocks[idx];
            const op = opacityTable[id];

            if (sky > 0) {
              if (op >= 15) {
                sky = 0;
                if (y > stopY) stopY = y;
              } else if (op > 0) {
                if (y > stopY) stopY = y;
                sky = sky - op;
                if (sky < 0) sky = 0;
              } else if (sky < MAX_LIGHT) {
                sky = sky - 1;
              }
            }

            const emit = getEmission(id, chunk.meta ? chunk.meta[idx] : 0);
            if (sky > 0 || emit > 0) {
              light[idx] = (sky << 4) | emit;
            }
            if (emit > 0) {
              blkAddQ.push3(wx, y, wz);
            }
          }
          colSkyStop[ci] = stopY;
        }
      }
    }

    // 2. Seed sky BFS only where a sunlit voxel borders a darker non-opaque horizontal neighbor (Overworld only)
    if (!nether) {
      let maxStop = 0;
      for (let i = 0; i < 256; i++) {
        if (colSkyStop[i] > maxStop) maxStop = colSkyStop[i];
      }
      const scanMaxY = Math.min(CHUNK_Y - 1, maxStop + 2);

      for (let lz = 0; lz < CHUNK_Z; lz++) {
        for (let lx = 0; lx < CHUNK_X; lx++) {
          const ci = (lz << 4) | lx;
          const wx = x0 + lx;
          const wz = z0 + lz;

          for (let y = 0; y <= scanMaxY; y++) {
            const idx = (y << 8) | ci;
            const curSky = (light[idx] >> 4) & 15;
            if (curSky <= 1) continue;

            // Check 4 horizontal neighbors inside chunk
            let needPush = false;
            if (lx > 0) {
              const ni = idx - 1;
              const nOp = opacityTable[blocks[ni]];
              if (nOp < 15 && ((light[ni] >> 4) & 15) < curSky - (nOp > 1 ? nOp : 1)) needPush = true;
            }
            if (!needPush && lx < 15) {
              const ni = idx + 1;
              const nOp = opacityTable[blocks[ni]];
              if (nOp < 15 && ((light[ni] >> 4) & 15) < curSky - (nOp > 1 ? nOp : 1)) needPush = true;
            }
            if (!needPush && lz > 0) {
              const ni = idx - 16;
              const nOp = opacityTable[blocks[ni]];
              if (nOp < 15 && ((light[ni] >> 4) & 15) < curSky - (nOp > 1 ? nOp : 1)) needPush = true;
            }
            if (!needPush && lz < 15) {
              const ni = idx + 16;
              const nOp = opacityTable[blocks[ni]];
              if (nOp < 15 && ((light[ni] >> 4) & 15) < curSky - (nOp > 1 ? nOp : 1)) needPush = true;
            }
            if (needPush) {
              skyAddQ.push3(wx, y, wz);
            }
          }
        }
      }
    }

    // 3. Bleed sky & block light both ways across already-loaded/lit chunk borders
    const borderSpecs = [
      { ncx: chunk.cx - 1, ncz: chunk.cz, myAxis: 'x', myVal: 0, nbVal: 15 },
      { ncx: chunk.cx + 1, ncz: chunk.cz, myAxis: 'x', myVal: 15, nbVal: 0 },
      { ncx: chunk.cx, ncz: chunk.cz - 1, myAxis: 'z', myVal: 0, nbVal: 15 },
      { ncx: chunk.cx, ncz: chunk.cz + 1, myAxis: 'z', myVal: 15, nbVal: 0 },
    ];

    const affected = new Set();

    for (let b = 0; b < 4; b++) {
      const spec = borderSpecs[b];
      const nb = world.getChunk(spec.ncx, spec.ncz);
      if (!nb || !nb.lit) continue;
      const nbX0 = nb.cx * CHUNK_X;
      const nbZ0 = nb.cz * CHUNK_Z;

      for (let t = 0; t < 16; t++) {
        const mlX = spec.myAxis === 'x' ? spec.myVal : t;
        const mlZ = spec.myAxis === 'x' ? t : spec.myVal;
        const nlX = spec.myAxis === 'x' ? spec.nbVal : t;
        const nlZ = spec.myAxis === 'x' ? t : spec.nbVal;
        const myCol = (mlZ << 4) | mlX;
        const nbCol = (nlZ << 4) | nlX;
        const mwx = x0 + mlX;
        const mwz = z0 + mlZ;
        const nwx = nbX0 + nlX;
        const nwz = nbZ0 + nlZ;

        for (let y = 0; y < CHUNK_Y; y++) {
          const mIdx = (y << 8) | myCol;
          const nIdx = (y << 8) | nbCol;
          const mOp = opacityTable[blocks[mIdx]];
          const nOp = opacityTable[nb.blocks[nIdx]];
          const mL = light[mIdx];
          const nL = nb.light[nIdx];
          const mSky = (mL >> 4) & 15;
          const nSky = (nL >> 4) & 15;
          const mBlk = mL & 15;
          const nBlk = nL & 15;

          // Pull from neighbor into chunk
          if (mOp < 15) {
            const step = mOp > 1 ? mOp : 1;
            if (!nether && nSky - step > mSky) skyAddQ.push3(nwx, y, nwz);
            if (nBlk - step > mBlk) blkAddQ.push3(nwx, y, nwz);
          }
          // Push from chunk out into already-lit neighbor
          if (nOp < 15) {
            const step = nOp > 1 ? nOp : 1;
            if (!nether && mSky - step > nSky) skyAddQ.push3(mwx, y, mwz);
            if (mBlk - step > nBlk) blkAddQ.push3(mwx, y, mwz);
          }
        }
      }
    }

    // 4. Flood-fill channels (mark lit before BFS so propagateSky/Block can traverse this chunk
    // without spilling into unlit neighboring chunks that have not yet run computeInitialLight)
    chunk.lit = true;
    if (!nether) propagateSky(world, skyAddQ, affected);
    propagateBlock(world, blkAddQ, affected);

    chunk.dirty = true;

    // Mark all 8 adjacent lit neighbors dirty so any neighbor meshed before this chunk was lit
    // refreshes its boundary light/AO without black cliff seams, plus any farther affected chunks.
    const selfKey = chunk.cx + ',' + chunk.cz;
    for (let ndz = -1; ndz <= 1; ndz++) {
      for (let ndx = -1; ndx <= 1; ndx++) {
        if (ndx === 0 && ndz === 0) continue;
        const adj = world.getChunk(chunk.cx + ndx, chunk.cz + ndz);
        if (adj && adj.lit) {
          adj.dirty = true;
          affected.add((chunk.cx + ndx) + ',' + (chunk.cz + ndz));
        }
      }
    }
    affected.forEach((key) => {
      if (key === selfKey) return;
      const parts = key.split(',');
      const nb = world.getChunk(parts[0] | 0, parts[1] | 0);
      if (nb && nb.lit) nb.dirty = true;
    });

    return affected;
  }

  function relightAt(world, wx, wy, wz, oldId, newId) {
    ensureTables();
    wx = Math.floor(wx);
    wy = Math.floor(wy);
    wz = Math.floor(wz);

    const affected = new Set();
    if (wy < 0 || wy >= CHUNK_Y) return affected;
    const chunk = getChunkFor(world, wx, wz);
    if (!chunk || !chunk.lit) return affected;

    touchAffected(wx, wz, affected);

    const oldOp = opacityTable[oldId & 255];
    const newOp = opacityTable[newId & 255];
    const curIdx = (wy << 8) | ((wz & 15) << 4) | (wx & 15);
    const curMeta = chunk.meta ? chunk.meta[curIdx] : 0;
    const newEmit = getEmission(newId & 255, curMeta);

    // --- 1. Incremental Block Light ---
    blkAddQ.clear();
    blkRemQ.clear();

    const oldBlk = getBlkFast(world, wx, wy, wz);
    if (oldBlk > 0 && (newEmit < oldBlk || newOp >= 15)) {
      setBlkFast(world, wx, wy, wz, 0, affected);
      blkRemQ.push4(wx, wy, wz, oldBlk);
      removeBlock(world, blkRemQ, blkAddQ, affected);
    }

    if (newEmit > 0) {
      if (newEmit > getBlkFast(world, wx, wy, wz)) {
        setBlkFast(world, wx, wy, wz, newEmit, affected);
        blkAddQ.push3(wx, wy, wz);
      }
    }

    if (newOp < 15) {
      // Allow surrounding light sources to shine into the opened/transparent voxel
      for (let d = 0; d < 18; d += 3) {
        const nx = wx + DIRS[d];
        const ny = wy + DIRS[d + 1];
        const nz = wz + DIRS[d + 2];
        if (ny < 0 || ny >= CHUNK_Y) continue;
        if (getBlkFast(world, nx, ny, nz) > 1) {
          blkAddQ.push3(nx, ny, nz);
        }
      }
    }

    propagateBlock(world, blkAddQ, affected);

    // --- 2. Incremental Sky Light ---
    if (isNetherDimension(world, chunk)) {
      const netherSky = newOp < 15 ? Math.max(0, NETHER_AMBIENT_SKY - newOp) : 0;
      setSkyFast(world, wx, wy, wz, netherSky, affected);
      return affected;
    }

    skyAddQ.clear();
    skyRemQ.clear();

    const oldSky = getSkyFast(world, wx, wy, wz);
    if (newOp > oldOp) {
      if (oldSky > 0) {
        setSkyFast(world, wx, wy, wz, 0, affected);
        skyRemQ.push4(wx, wy, wz, oldSky);
        removeSky(world, skyRemQ, skyAddQ, affected);
      }
      if (newOp < 15) {
        // Partially transparent block placed (leaves/water/ice)
        if (wy + 1 >= CHUNK_Y) {
          const direct = Math.max(0, MAX_LIGHT - newOp);
          if (direct > 0) {
            setSkyFast(world, wx, wy, wz, direct, affected);
            skyAddQ.push3(wx, wy, wz);
          }
        }
        for (let d = 0; d < 18; d += 3) {
          const nx = wx + DIRS[d];
          const ny = wy + DIRS[d + 1];
          const nz = wz + DIRS[d + 2];
          if (ny < 0 || ny >= CHUNK_Y) continue;
          if (getSkyFast(world, nx, ny, nz) > 0) {
            skyAddQ.push3(nx, ny, nz);
          }
        }
      }
    } else if (newOp < oldOp) {
      const aboveSky = wy + 1 >= CHUNK_Y ? MAX_LIGHT : getSkyFast(world, wx, wy + 1, wz);
      if (aboveSky === MAX_LIGHT) {
        const direct = newOp === 0 ? MAX_LIGHT : Math.max(0, MAX_LIGHT - newOp);
        if (direct > getSkyFast(world, wx, wy, wz)) {
          setSkyFast(world, wx, wy, wz, direct, affected);
          skyAddQ.push3(wx, wy, wz);
        }
      }
      for (let d = 0; d < 18; d += 3) {
        const nx = wx + DIRS[d];
        const ny = wy + DIRS[d + 1];
        const nz = wz + DIRS[d + 2];
        if (ny < 0 || ny >= CHUNK_Y) continue;
        if (getSkyFast(world, nx, ny, nz) > 0) {
          skyAddQ.push3(nx, ny, nz);
        }
      }
    }

    propagateSky(world, skyAddQ, affected);

    return affected;
  }

  // Batch relight helper (used by explosions carving many blocks at once)
  function relightBatch(world, changes) {
    const allAffected = new Set();
    const sorted = changes.slice().sort((a, b) => b.y - a.y);
    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i];
      const part = relightAt(world, c.x, c.y, c.z, c.oldId, c.newId);
      part.forEach((k) => allAffected.add(k));
    }
    return allAffected;
  }

  MC.Lighting = {
    getOpacity,
    getEmission,
    computeInitialLight,
    relightAt,
    relightBatch,
    invalidateTables() {
      tablesBuilt = false;
    },
  };
})(window.MC = window.MC || {});
