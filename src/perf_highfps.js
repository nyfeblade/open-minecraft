/**
 * OpenVoxel High-FPS & Performance Optimization Module (MC.PerfHighFPS)
 *
 * Designed for native 120Hz / 144Hz / 240Hz / 360Hz / Unlimited VSync & ProMotion
 * displays with zero-allocation hot paths, frame-rate-independent physics math,
 * 6-plane Gribb-Hartmann frustum culling, front-to-back chunk sorting, adaptive
 * chunk upload budgeting, smart HiDPI resolution scaling, dirty-checked HUD writes,
 * 120-frame telemetry (FPS / avg ms / 1% low), and persisted performance settings.
 */
(function (MC) {
  'use strict';

  var STORAGE_KEY = 'openvoxel_perf_v1';
  var ALLOWED_MAX_FPS = [0, 60, 120, 144, 240];
  var ALLOWED_RENDER_SCALES = ['auto', 1.0, 0.85, 0.75, 0.5];

  var DEFAULT_SETTINGS = Object.freeze({
    maxFps: 0,           // 0 = Unlimited / Native VSync
    renderScale: 'auto', // 'auto' | 1.0 | 0.85 | 0.75 | 0.5
    frustumCulling: true,
    showFpsCounter: true
  });

  function getNowMs() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  // =========================================================================
  // 1. Frame-Rate-Independent Math & Fixed-Timestep Accumulator
  // =========================================================================

  /**
   * Exponential damping blend factor for rate `lambda` (1/s) over `dt` seconds.
   * Identical decay across 30Hz, 60Hz, 120Hz, 144Hz, 240Hz, and 360Hz.
   */
  function expDampFactor(lambda, dt) {
    if (!(dt > 0) || !(lambda > 0)) return 0;
    var f = 1.0 - Math.exp(-lambda * dt);
    return f < 0 ? 0 : (f > 1 ? 1 : f);
  }

  /**
   * Frame-rate-independent exponential smoothing from `current` toward `target`.
   * Exact analytical solution to dx/dt = lambda * (target - x).
   */
  function expDamp(current, target, lambda, dt) {
    if (!(dt > 0) || !(lambda > 0)) return current;
    return current + (target - current) * (1.0 - Math.exp(-lambda * dt));
  }

  /**
   * Zero-allocation in-place 3D vector exponential damping.
   */
  function expDampVec3(out, curX, curY, curZ, tgtX, tgtY, tgtZ, lambda, dt) {
    var f = expDampFactor(lambda, dt);
    out[0] = curX + (tgtX - curX) * f;
    out[1] = curY + (tgtY - curY) * f;
    out[2] = curZ + (tgtZ - curZ) * f;
    return out;
  }

  /**
   * Converts a per-frame multiplicative friction factor authored for 60Hz
   * (e.g. `vx *= 0.8` at 60fps) into the exact factor for arbitrary `dt`.
   */
  function scaleFriction(factorAt60Hz, dt) {
    if (!(dt > 0)) return 1.0;
    if (factorAt60Hz <= 0) return 0.0;
    if (factorAt60Hz >= 1) return 1.0;
    return Math.pow(factorAt60Hz, dt * 60.0);
  }

  function lerp(a, b, alpha) {
    return a + (b - a) * alpha;
  }

  function lerpAngle(a, b, alpha) {
    var diff = ((b - a + Math.PI) % (Math.PI * 2) + (Math.PI * 2)) % (Math.PI * 2) - Math.PI;
    return a + diff * alpha;
  }

  /**
   * Exact constant-acceleration kinematic integration (midpoint / velocity-Verlet).
   * Eliminates the -0.5*v*dt peak jump height discrepancy of semi-implicit Euler
   * across 30Hz..240Hz. Writes [nextPos, nextVel] into `out` when provided.
   */
  function integrateKinematic(pos, vel, accel, dt, out) {
    var nextPos = pos + vel * dt + 0.5 * accel * dt * dt;
    var nextVel = vel + accel * dt;
    if (out) {
      out[0] = nextPos;
      out[1] = nextVel;
      return out;
    }
    return [nextPos, nextVel];
  }

  /**
   * Optional fixed-timestep physics runner (60Hz or 120Hz) with alpha interpolation
   * and spiral-of-death cap. Zero per-frame allocations.
   */
  function FixedStepRunner(options) {
    var opts = options || {};
    this.hz = (typeof opts.hz === 'number' && opts.hz > 0) ? opts.hz : 60;
    this.fixedDt = 1.0 / this.hz;
    this.maxStepsPerFrame = (typeof opts.maxStepsPerFrame === 'number' && opts.maxStepsPerFrame >= 1)
      ? Math.floor(opts.maxStepsPerFrame)
      : 5;
    this.maxFrameDt = (typeof opts.maxFrameDt === 'number' && opts.maxFrameDt > 0)
      ? opts.maxFrameDt
      : 0.1;
    this.accumulator = 0.0;
    this.alpha = 0.0;
    this.totalSteps = 0;
    this._result = {
      steps: 0,
      alpha: 0.0,
      fixedDt: this.fixedDt,
      clampedDt: 0.0,
      droppedAccumulator: false
    };
  }

  FixedStepRunner.prototype.setHz = function (hz) {
    if (typeof hz === 'number' && hz > 0 && isFinite(hz)) {
      this.hz = hz;
      this.fixedDt = 1.0 / hz;
      this._result.fixedDt = this.fixedDt;
      if (this.accumulator > this.fixedDt) {
        this.accumulator = this.accumulator % this.fixedDt;
      }
    }
  };

  FixedStepRunner.prototype.reset = function () {
    this.accumulator = 0.0;
    this.alpha = 0.0;
    this._result.steps = 0;
    this._result.alpha = 0.0;
    this._result.clampedDt = 0.0;
    this._result.droppedAccumulator = false;
  };

  FixedStepRunner.prototype.step = function (rawDt, onFixedStep) {
    var res = this._result;
    if (!(rawDt > 0) || !isFinite(rawDt)) {
      res.steps = 0;
      res.alpha = this.alpha;
      res.fixedDt = this.fixedDt;
      res.clampedDt = 0.0;
      res.droppedAccumulator = false;
      return res;
    }

    var dt = rawDt > this.maxFrameDt ? this.maxFrameDt : rawDt;
    this.accumulator += dt;

    var steps = 0;
    var fdt = this.fixedDt;
    var eps = fdt * 1e-9;
    var maxSteps = this.maxStepsPerFrame;
    while (this.accumulator + eps >= fdt && steps < maxSteps) {
      this.accumulator -= fdt;
      if (this.accumulator < 0) this.accumulator = 0;
      steps++;
      this.totalSteps++;
      if (typeof onFixedStep === 'function') {
        onFixedStep(fdt, steps - 1);
      }
    }

    var dropped = false;
    if (this.accumulator + eps >= fdt) {
      // Spiral-of-death guard: discard excess lag while keeping sub-step phase smooth
      this.accumulator = this.accumulator % fdt;
      dropped = true;
    }

    this.alpha = clamp(this.accumulator / fdt, 0.0, 1.0);
    res.steps = steps;
    res.alpha = this.alpha;
    res.fixedDt = fdt;
    res.clampedDt = dt;
    res.droppedAccumulator = dropped;
    return res;
  };

  /**
   * High-resolution frame pacer supporting native Unlimited refresh (120/144/240/360Hz+)
   * as well as optional Max FPS capping (60 / 120 / 144 / 240) using a drift-free
   * performance.now() accumulator. Never fabricates 0.016s on duplicate rAF timestamps.
   */
  function FramePacer(options) {
    var opts = options || {};
    this.maxFps = normalizeMaxFps(opts.maxFps !== undefined ? opts.maxFps : 0);
    this.maxDtSec = (typeof opts.maxDtSec === 'number' && opts.maxDtSec > 0) ? opts.maxDtSec : 0.1;
    this.intervalMs = this.maxFps > 0 ? (1000.0 / this.maxFps) : 0.0;
    this._initialized = false;
    this._lastRenderMs = 0.0;
    this._nextTargetMs = 0.0;
    this._result = {
      shouldRender: true,
      dtSec: 0.0,
      rawDeltaMs: 0.0,
      intervalMs: this.intervalMs
    };
  }

  FramePacer.prototype.setMaxFps = function (fps) {
    var normalized = normalizeMaxFps(fps);
    if (normalized !== this.maxFps) {
      this.maxFps = normalized;
      this.intervalMs = normalized > 0 ? (1000.0 / normalized) : 0.0;
      this._result.intervalMs = this.intervalMs;
      if (this._initialized && this.intervalMs > 0) {
        this._nextTargetMs = this._lastRenderMs + this.intervalMs;
      }
    }
    return this.maxFps;
  };

  FramePacer.prototype.getMaxFps = function () {
    return this.maxFps;
  };

  FramePacer.prototype.reset = function (nowMs) {
    if (typeof nowMs === 'number' && isFinite(nowMs)) {
      this._initialized = true;
      this._lastRenderMs = nowMs;
      this._nextTargetMs = nowMs + this.intervalMs;
    } else {
      this._initialized = false;
      this._lastRenderMs = 0.0;
      this._nextTargetMs = 0.0;
    }
  };

  /**
   * Evaluate whether the current rAF tick at `nowMs` should render.
   * Returns a reused result object (zero per-frame allocations).
   */
  FramePacer.prototype.shouldRender = function (nowMs) {
    var res = this._result;
    var t = (typeof nowMs === 'number' && isFinite(nowMs)) ? nowMs : getNowMs();
    res.intervalMs = this.intervalMs;

    if (!this._initialized) {
      this._initialized = true;
      this._lastRenderMs = t;
      this._nextTargetMs = this.intervalMs > 0 ? (t + this.intervalMs) : t;
      res.shouldRender = true;
      res.dtSec = 0.0;
      res.rawDeltaMs = 0.0;
      return res;
    }

    var deltaMs = t - this._lastRenderMs;
    if (deltaMs <= 0) {
      // Duplicate or non-monotonic rAF timestamp: skip cleanly instead of fabricating 0.016s
      res.shouldRender = false;
      res.dtSec = 0.0;
      res.rawDeltaMs = 0.0;
      return res;
    }

    if (this.intervalMs > 0) {
      // Small timing slack handles sub-ms VSync phase jitter (e.g. 8.25ms on a 120Hz display)
      var slackMs = Math.min(0.45, this.intervalMs * 0.045);
      if (t + slackMs < this._nextTargetMs) {
        res.shouldRender = false;
        res.dtSec = 0.0;
        res.rawDeltaMs = deltaMs;
        return res;
      }
      // Drift-free target advance, resyncing if tab was backgrounded or stalled
      this._nextTargetMs += this.intervalMs;
      if (t - this._nextTargetMs > this.intervalMs * 1.5) {
        this._nextTargetMs = t + this.intervalMs;
      }
    }

    this._lastRenderMs = t;
    var dtSec = deltaMs * 0.001;
    if (dtSec > this.maxDtSec) dtSec = this.maxDtSec;
    res.shouldRender = true;
    res.dtSec = dtSec;
    res.rawDeltaMs = deltaMs;
    return res;
  };

  // =========================================================================
  // 2. Zero-Allocation 6-Plane Frustum Culler & Front-to-Back Chunk Sorter
  // =========================================================================

  /**
   * Extracts 6 normalized clip-space frustum planes (Left, Right, Bottom, Top,
   * Near, Far) directly from a column-major WebGL2 `viewProj` Float32Array(16)
   * using Gribb-Hartmann extraction with ZERO allocations per frame.
   */
  function FrustumCuller() {
    // 6 planes * 4 floats (a, b, c, d) = 24 floats
    this.planes = new Float32Array(24);
  }

  FrustumCuller.prototype._setPlane = function (idx, a, b, c, d) {
    var len = Math.sqrt(a * a + b * b + c * c);
    var inv = len > 1e-8 ? (1.0 / len) : 1.0;
    var off = idx * 4;
    this.planes[off]     = a * inv;
    this.planes[off + 1] = b * inv;
    this.planes[off + 2] = c * inv;
    this.planes[off + 3] = d * inv;
  };

  FrustumCuller.prototype.extractFromViewProj = function (m) {
    if (!m || m.length < 16) return this;
    var m0 = m[0],  m1 = m[1],  m2 = m[2],  m3 = m[3];
    var m4 = m[4],  m5 = m[5],  m6 = m[6],  m7 = m[7];
    var m8 = m[8],  m9 = m[9],  m10 = m[10], m11 = m[11];
    var m12 = m[12], m13 = m[13], m14 = m[14], m15 = m[15];

    // Left:   row3 + row0
    this._setPlane(0, m3 + m0, m7 + m4, m11 + m8,  m15 + m12);
    // Right:  row3 - row0
    this._setPlane(1, m3 - m0, m7 - m4, m11 - m8,  m15 - m12);
    // Bottom: row3 + row1
    this._setPlane(2, m3 + m1, m7 + m5, m11 + m9,  m15 + m13);
    // Top:    row3 - row1
    this._setPlane(3, m3 - m1, m7 - m5, m11 - m9,  m15 - m13);
    // Near:   row3 + row2
    this._setPlane(4, m3 + m2, m7 + m6, m11 + m10, m15 + m14);
    // Far:    row3 - row2
    this._setPlane(5, m3 - m2, m7 - m6, m11 - m10, m15 - m14);
    return this;
  };

  /**
   * Fast p-vertex AABB vs 6-plane frustum test. Zero allocations.
   */
  FrustumCuller.prototype.isBoxVisible = function (minX, minY, minZ, maxX, maxY, maxZ) {
    var p = this.planes;
    for (var i = 0; i < 24; i += 4) {
      var a = p[i];
      var b = p[i + 1];
      var c = p[i + 2];
      var d = p[i + 3];
      var px = a >= 0 ? maxX : minX;
      var py = b >= 0 ? maxY : minY;
      var pz = c >= 0 ? maxZ : minZ;
      if (a * px + b * py + c * pz + d < 0) {
        return false;
      }
    }
    return true;
  };

  /**
   * Convenience test for a 16x256x16 (or vertical sub-chunk) world chunk.
   */
  FrustumCuller.prototype.isChunkVisible = function (minX, minZ, minY, maxY, sizeX, sizeZ) {
    var y0 = minY !== undefined ? minY : 0;
    var y1 = maxY !== undefined ? maxY : 256;
    var sx = sizeX !== undefined ? sizeX : 16;
    var sz = sizeZ !== undefined ? sizeZ : 16;
    return this.isBoxVisible(minX, y0, minZ, minX + sx, y1, minZ + sz);
  };

  /**
   * Fast bounding-sphere vs 6-plane frustum test (useful for entities/clouds).
   */
  FrustumCuller.prototype.isSphereVisible = function (cx, cy, cz, radius) {
    var p = this.planes;
    var negR = -radius;
    for (var i = 0; i < 24; i += 4) {
      if (p[i] * cx + p[i + 1] * cy + p[i + 2] * cz + p[i + 3] < negR) {
        return false;
      }
    }
    return true;
  };

  /**
   * Zero-allocation front-to-back (opaque early-Z) & back-to-front (translucent)
   * chunk visibility collector and sorter.
   */
  function ChunkSorter(initialCapacity) {
    var cap = (typeof initialCapacity === 'number' && initialCapacity > 0)
      ? Math.floor(initialCapacity)
      : 512;
    this.capacity = cap;
    this.items = new Array(cap);
    this.distSq = new Float32Array(cap);
    this.count = 0;
    this.stats = {
      total: 0,
      visible: 0,
      culled: 0
    };

    // Pre-allocated iterative quicksort stack (handles up to 2^32 items without recursion)
    this._sortStack = new Int32Array(128);

    // Scratch state for zero-closure Map.forEach traversal
    this._camX = 0;
    this._camZ = 0;
    this._culler = null;
    this._enableCulling = true;
    this._defaultHeight = 256;
    this._prevCount = 0;

    var self = this;
    this._boundVisit = function (ch) {
      self._visitChunk(ch);
    };
  }

  ChunkSorter.prototype._ensureCapacity = function (needed) {
    if (needed <= this.capacity) return;
    var nextCap = this.capacity;
    while (nextCap < needed) nextCap *= 2;
    var nextItems = new Array(nextCap);
    var nextDist = new Float32Array(nextCap);
    for (var i = 0; i < this.count; i++) {
      nextItems[i] = this.items[i];
      nextDist[i] = this.distSq[i];
    }
    this.items = nextItems;
    this.distSq = nextDist;
    this.capacity = nextCap;
  };

  ChunkSorter.prototype._visitChunk = function (ch) {
    if (!ch || ch.empty === true) return;
    this.stats.total++;

    var minX = ch.minX !== undefined ? ch.minX : ((ch.cx || 0) * 16);
    var minZ = ch.minZ !== undefined ? ch.minZ : ((ch.cz || 0) * 16);
    var minY = ch.minY !== undefined ? ch.minY : 0;
    var maxY = ch.maxY !== undefined ? ch.maxY : this._defaultHeight;
    var sizeX = ch.sizeX !== undefined ? ch.sizeX : 16;
    var sizeZ = ch.sizeZ !== undefined ? ch.sizeZ : 16;

    if (this._enableCulling && this._culler) {
      if (!this._culler.isBoxVisible(minX, minY, minZ, minX + sizeX, maxY, minZ + sizeZ)) {
        this.stats.culled++;
        return;
      }
    }

    var idx = this.count;
    if (idx >= this.capacity) {
      this._ensureCapacity(idx + 1);
    }

    var dx = (minX + sizeX * 0.5) - this._camX;
    var dz = (minZ + sizeZ * 0.5) - this._camZ;
    this.items[idx] = ch;
    this.distSq[idx] = dx * dx + dz * dz;
    this.count = idx + 1;
  };

  /**
   * In-place iterative introsort/quicksort + insertion sort on parallel arrays
   * (items + distSq) sorted ascending (front-to-back). Zero allocations.
   */
  ChunkSorter.prototype._sortAscending = function (n) {
    if (n <= 1) return;
    var items = this.items;
    var dist = this.distSq;
    var stack = this._sortStack;

    var top = 0;
    stack[top++] = 0;
    stack[top++] = n - 1;

    while (top > 0) {
      var hi = stack[--top];
      var lo = stack[--top];

      // Insertion sort for small partitions (fast on nearly-sorted camera pans)
      if (hi - lo <= 16) {
        for (var i = lo + 1; i <= hi; i++) {
          var keyD = dist[i];
          var keyItem = items[i];
          var j = i - 1;
          while (j >= lo && dist[j] > keyD) {
            dist[j + 1] = dist[j];
            items[j + 1] = items[j];
            j--;
          }
          dist[j + 1] = keyD;
          items[j + 1] = keyItem;
        }
        continue;
      }

      // Median-of-three pivot
      var mid = (lo + hi) >> 1;
      var dLo = dist[lo], dMid = dist[mid], dHi = dist[hi];
      var pivotIdx = mid;
      if ((dLo <= dMid && dMid <= dHi) || (dHi <= dMid && dMid <= dLo)) {
        pivotIdx = mid;
      } else if ((dMid <= dLo && dLo <= dHi) || (dHi <= dLo && dLo <= dMid)) {
        pivotIdx = lo;
      } else {
        pivotIdx = hi;
      }

      var pivotVal = dist[pivotIdx];
      var l = lo;
      var r = hi;
      while (l <= r) {
        while (dist[l] < pivotVal) l++;
        while (dist[r] > pivotVal) r--;
        if (l <= r) {
          var td = dist[l]; dist[l] = dist[r]; dist[r] = td;
          var ti = items[l]; items[l] = items[r]; items[r] = ti;
          l++;
          r--;
        }
      }

      // Push larger partition first to bound stack depth to O(log n)
      if (r - lo > hi - l) {
        if (lo < r) { stack[top++] = lo; stack[top++] = r; }
        if (l < hi) { stack[top++] = l; stack[top++] = hi; }
      } else {
        if (l < hi) { stack[top++] = l; stack[top++] = hi; }
        if (lo < r) { stack[top++] = lo; stack[top++] = r; }
      }
    }
  };

  /**
   * Filters chunks by frustum (when enabled) and sorts visible chunks front-to-back.
   * Accepts either an Array of chunks or a Map<key, chunk>. Zero allocations per frame.
   */
  ChunkSorter.prototype.collectAndSort = function (
    chunksCollection,
    camX,
    camZ,
    frustumCuller,
    enableCulling,
    defaultChunkHeight
  ) {
    this._prevCount = this.count;
    this.count = 0;
    this.stats.total = 0;
    this.stats.visible = 0;
    this.stats.culled = 0;

    if (!chunksCollection) return this.stats;

    this._camX = camX || 0;
    this._camZ = camZ || 0;
    this._culler = frustumCuller || null;
    this._enableCulling = enableCulling !== false;
    this._defaultHeight = (typeof defaultChunkHeight === 'number' && defaultChunkHeight > 0)
      ? defaultChunkHeight
      : 256;

    if (Array.isArray(chunksCollection)) {
      for (var i = 0, len = chunksCollection.length; i < len; i++) {
        this._visitChunk(chunksCollection[i]);
      }
    } else if (typeof chunksCollection.forEach === 'function') {
      chunksCollection.forEach(this._boundVisit);
    }

    // Release stale references past current count so unloaded chunks can be GC'd
    for (var k = this.count; k < this._prevCount; k++) {
      this.items[k] = null;
    }

    if (this.count > 1) {
      this._sortAscending(this.count);
    }

    this.stats.visible = this.count;
    return this.stats;
  };

  ChunkSorter.prototype.forEachFrontToBack = function (fn) {
    var items = this.items;
    var dist = this.distSq;
    for (var i = 0, n = this.count; i < n; i++) {
      fn(items[i], dist[i], i);
    }
  };

  ChunkSorter.prototype.forEachBackToFront = function (fn) {
    var items = this.items;
    var dist = this.distSq;
    for (var i = this.count - 1; i >= 0; i--) {
      fn(items[i], dist[i], i);
    }
  };

  ChunkSorter.prototype.clear = function () {
    for (var i = 0; i < this.count; i++) {
      this.items[i] = null;
    }
    this.count = 0;
    this._prevCount = 0;
    this.stats.total = 0;
    this.stats.visible = 0;
    this.stats.culled = 0;
  };

  // =========================================================================
  // 3. Per-Frame Chunk Upload & Meshing Time Budgeter
  // =========================================================================

  /**
   * Computes a frame-rate-aware chunk GPU upload budget (ms).
   * - >= 200 FPS (<= 5.0 ms): 1.0 ms
   * - >= 120 FPS (<= 8.33 ms): <= 1.5 ms
   * - ~60 FPS (~16.67 ms): <= 2.5 ms
   */
  function getDynamicUploadBudgetMs(fpsOrTargetFps) {
    var fps = (typeof fpsOrTargetFps === 'number' && isFinite(fpsOrTargetFps) && fpsOrTargetFps > 0)
      ? fpsOrTargetFps
      : 60;
    if (fps >= 200) return 1.0;
    if (fps >= 120) {
      // Smoothly scales from 1.5ms at 120fps down to 1.0ms at 200fps
      var tHigh = (fps - 120) / 80.0;
      return 1.5 - 0.5 * tHigh;
    }
    if (fps >= 60) {
      // Smoothly scales from 2.5ms at 60fps down to 1.5ms at 120fps
      var tMid = (fps - 60) / 60.0;
      return 2.5 - 1.0 * tMid;
    }
    return 2.5;
  }

  /**
   * Computes a frame-rate-aware synchronous world generation/meshing budget (ms)
   * for `world.updateAround(..., budgetMs)` so 120Hz/144Hz/240Hz never stall.
   */
  function getDynamicSyncWorkBudgetMs(fpsOrTargetFps) {
    var fps = (typeof fpsOrTargetFps === 'number' && isFinite(fpsOrTargetFps) && fpsOrTargetFps > 0)
      ? fpsOrTargetFps
      : 60;
    if (fps >= 200) return 1.25;
    if (fps >= 120) {
      var tHigh = (fps - 120) / 80.0;
      return 1.75 - 0.5 * tHigh;
    }
    if (fps >= 60) {
      var tMid = (fps - 60) / 60.0;
      return 3.0 - 1.25 * tMid;
    }
    return 3.0;
  }

  /**
   * Queues completed worker chunk meshes and flushes them to WebGL2 within a
   * dynamic per-frame millisecond budget so chunk streaming never causes micro-stutters.
   */
  function ChunkBudgeter(options) {
    var opts = options || {};
    this.alwaysProcessOne = opts.alwaysProcessOne !== false;
    this.maxUploadsPerFrame = (typeof opts.maxUploadsPerFrame === 'number' && opts.maxUploadsPerFrame > 0)
      ? Math.floor(opts.maxUploadsPerFrame)
      : 16;
    this._queue = [];
    this._byKey = new Map();
    this._dirtyOrder = false;
    this._result = {
      uploaded: 0,
      remaining: 0,
      elapsedMs: 0,
      budgetMs: 1.5
    };
  }

  ChunkBudgeter.prototype.enqueueUpload = function (key, mesh, priorityDistSq, urgent) {
    var existing = this._byKey.get(key);
    var dist = (typeof priorityDistSq === 'number' && isFinite(priorityDistSq)) ? priorityDistSq : 0;
    var isUrgent = !!urgent;

    if (existing) {
      existing.mesh = mesh;
      existing.distSq = dist;
      if (isUrgent) existing.urgent = true;
      this._dirtyOrder = true;
      return this._queue.length;
    }

    var entry = {
      key: key,
      mesh: mesh,
      distSq: dist,
      urgent: isUrgent
    };
    this._byKey.set(key, entry);
    this._queue.push(entry);
    this._dirtyOrder = true;
    return this._queue.length;
  };

  ChunkBudgeter.prototype.removePending = function (key) {
    var existing = this._byKey.get(key);
    if (!existing) return false;
    this._byKey.delete(key);
    var idx = this._queue.indexOf(existing);
    if (idx !== -1) {
      this._queue.splice(idx, 1);
    }
    return true;
  };

  ChunkBudgeter.prototype.getPendingCount = function () {
    return this._queue.length;
  };

  ChunkBudgeter.prototype.clear = function () {
    this._queue.length = 0;
    this._byKey.clear();
    this._dirtyOrder = false;
  };

  ChunkBudgeter.prototype._sortQueueForPop = function () {
    if (!this._dirtyOrder || this._queue.length <= 1) {
      this._dirtyOrder = false;
      return;
    }
    // Sort so highest-priority (urgent first, then smallest distSq) sits at the END for O(1) pop()
    this._queue.sort(function (a, b) {
      if (a.urgent !== b.urgent) return a.urgent ? 1 : -1;
      return b.distSq - a.distSq;
    });
    this._dirtyOrder = false;
  };

  /**
   * Flushes queued chunk mesh uploads until `budgetMs` or `maxUploadsPerFrame` is reached.
   */
  ChunkBudgeter.prototype.flushUploads = function (uploadFn, options) {
    var opts = options || {};
    var res = this._result;
    var nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : getNowMs;
    var budgetMs = (typeof opts.budgetMs === 'number' && opts.budgetMs > 0)
      ? opts.budgetMs
      : getDynamicUploadBudgetMs(opts.currentFps || opts.targetFps || 60);
    var cap = (typeof opts.maxUploadsPerFrame === 'number' && opts.maxUploadsPerFrame > 0)
      ? Math.floor(opts.maxUploadsPerFrame)
      : this.maxUploadsPerFrame;
    var allowOne = opts.alwaysProcessOne !== undefined ? !!opts.alwaysProcessOne : this.alwaysProcessOne;

    res.uploaded = 0;
    res.budgetMs = budgetMs;
    res.elapsedMs = 0;

    if (this._queue.length === 0 || typeof uploadFn !== 'function') {
      res.remaining = this._queue.length;
      return res;
    }

    this._sortQueueForPop();

    var startMs = nowFn();
    var uploaded = 0;

    while (this._queue.length > 0 && uploaded < cap) {
      var elapsedBefore = nowFn() - startMs;
      if (elapsedBefore >= budgetMs && (!allowOne || uploaded > 0)) {
        break;
      }
      var item = this._queue.pop();
      this._byKey.delete(item.key);
      uploadFn(item.key, item.mesh);
      uploaded++;
      if (nowFn() - startMs >= budgetMs) {
        break;
      }
    }

    res.uploaded = uploaded;
    res.remaining = this._queue.length;
    res.elapsedMs = nowFn() - startMs;
    return res;
  };

  // =========================================================================
  // 4. Smart Resolution / DPR Scaling
  // =========================================================================

  /**
   * Computes optimal WebGL2 canvas backing dimensions from CSS viewport size,
   * devicePixelRatio, and renderScale ('auto' | 1.0 | 0.85 | 0.75 | 0.5).
   *
   * In 'auto' mode: caps crisp backing DPR to `Math.min(dpr, autoMaxDpr)` (default 1.5),
   * and steps down to `1.0` when `rollingFps` dips below `downshiftFps`, preventing
   * 4K/Retina laptops from burning 4x GPU fillrate unnecessarily.
   * In explicit numeric mode (1.0 / 0.85 / 0.75 / 0.5): scales from native DPR
   * (up to optional `maxDpr`), allowing users to opt into full native resolution.
   */
  function computeRenderTargetSize(cssWidth, cssHeight, devicePixelRatio, options) {
    var opts = options || {};
    var cw = Math.max(1, Math.floor(cssWidth || 1));
    var ch = Math.max(1, Math.floor(cssHeight || 1));
    var dpr = (typeof devicePixelRatio === 'number' && isFinite(devicePixelRatio) && devicePixelRatio > 0)
      ? devicePixelRatio
      : 1.0;

    var renderScale = normalizeRenderScale(opts.renderScale !== undefined ? opts.renderScale : 'auto');
    var autoMaxDpr = (typeof opts.autoMaxDpr === 'number' && opts.autoMaxDpr > 0) ? opts.autoMaxDpr : 1.5;
    var minAutoDpr = (typeof opts.minAutoDpr === 'number' && opts.minAutoDpr > 0) ? opts.minAutoDpr : 1.0;
    var explicitMaxDpr = (typeof opts.maxDpr === 'number' && opts.maxDpr > 0) ? opts.maxDpr : dpr;

    var effectiveDpr;
    if (renderScale === 'auto') {
      var cap = Math.min(dpr, autoMaxDpr);
      if (typeof opts.maxDpr === 'number' && opts.maxDpr > 0) {
        cap = Math.min(cap, opts.maxDpr);
      }
      var rollingFps = opts.rollingFps;
      var downshiftFps = (typeof opts.downshiftFps === 'number' && opts.downshiftFps > 0) ? opts.downshiftFps : 52;
      if (typeof rollingFps === 'number' && isFinite(rollingFps) && rollingFps > 0 && rollingFps < downshiftFps) {
        effectiveDpr = Math.min(cap, Math.min(dpr, minAutoDpr));
      } else {
        effectiveDpr = cap;
      }
    } else {
      effectiveDpr = Math.min(dpr, explicitMaxDpr) * renderScale;
      if (effectiveDpr < 0.5) effectiveDpr = 0.5;
    }

    var width = Math.max(1, Math.round(cw * effectiveDpr));
    var height = Math.max(1, Math.round(ch * effectiveDpr));
    var nativePixels = Math.max(1, (cw * dpr) * (ch * dpr));
    var actualPixels = width * height;

    return {
      width: width,
      height: height,
      effectiveDpr: effectiveDpr,
      renderScale: renderScale,
      fillrateRatio: actualPixels / nativePixels
    };
  }

  /**
   * Stateful DPR scaler with hysteresis & cooldown so 'auto' mode smoothly adjusts
   * resolution under sustained GPU load without resize-thrashing every frame.
   */
  function DprScaler(options) {
    var opts = options || {};
    this.autoMaxDpr = (typeof opts.autoMaxDpr === 'number' && opts.autoMaxDpr > 0) ? opts.autoMaxDpr : 1.5;
    this.minAutoDpr = (typeof opts.minAutoDpr === 'number' && opts.minAutoDpr > 0) ? opts.minAutoDpr : 1.0;
    this.downshiftFps = (typeof opts.downshiftFps === 'number' && opts.downshiftFps > 0) ? opts.downshiftFps : 52;
    this.upshiftFps = (typeof opts.upshiftFps === 'number' && opts.upshiftFps > 0) ? opts.upshiftFps : 70;
    this.cooldownMs = (typeof opts.cooldownMs === 'number' && opts.cooldownMs >= 0) ? opts.cooldownMs : 1500;
    this._autoDownshifted = false;
    this._lastShiftMs = -1e9;
    this._lastWidth = 0;
    this._lastHeight = 0;
    this._lastDpr = 1;
  }

  DprScaler.prototype.evaluate = function (cssWidth, cssHeight, devicePixelRatio, renderScale, rollingFps, nowMs, maxDpr) {
    var mode = normalizeRenderScale(renderScale !== undefined ? renderScale : 'auto');
    var t = (typeof nowMs === 'number' && isFinite(nowMs)) ? nowMs : getNowMs();

    if (mode === 'auto' && typeof rollingFps === 'number' && isFinite(rollingFps) && rollingFps > 0) {
      if (t - this._lastShiftMs >= this.cooldownMs) {
        if (!this._autoDownshifted && rollingFps < this.downshiftFps) {
          this._autoDownshifted = true;
          this._lastShiftMs = t;
        } else if (this._autoDownshifted && rollingFps >= this.upshiftFps) {
          this._autoDownshifted = false;
          this._lastShiftMs = t;
        }
      }
    } else if (mode !== 'auto') {
      this._autoDownshifted = false;
    }

    var effectiveRolling = (mode === 'auto')
      ? (this._autoDownshifted ? (this.downshiftFps - 1) : (this.upshiftFps + 1))
      : undefined;

    return computeRenderTargetSize(cssWidth, cssHeight, devicePixelRatio, {
      renderScale: mode,
      autoMaxDpr: this.autoMaxDpr,
      minAutoDpr: this.minAutoDpr,
      maxDpr: maxDpr,
      rollingFps: effectiveRolling,
      downshiftFps: this.downshiftFps
    });
  };

  DprScaler.prototype.applyToCanvas = function (canvas, cssWidth, cssHeight, devicePixelRatio, renderScale, rollingFps, nowMs, maxDpr) {
    var target = this.evaluate(cssWidth, cssHeight, devicePixelRatio, renderScale, rollingFps, nowMs, maxDpr);
    var changed = false;
    if (canvas) {
      if (canvas.width !== target.width) {
        canvas.width = target.width;
        changed = true;
      }
      if (canvas.height !== target.height) {
        canvas.height = target.height;
        changed = true;
      }
    }
    this._lastWidth = target.width;
    this._lastHeight = target.height;
    this._lastDpr = target.effectiveDpr;
    target.changed = changed;
    return target;
  };

  // =========================================================================
  // 5. Zero-Thrash Dirty-Checked HUD & 120-Frame Telemetry Ring Buffer
  // =========================================================================

  var _textCache = new WeakMap();
  var _styleCache = new WeakMap();
  var _classCache = new WeakMap();
  var _attrCache = new WeakMap();

  /**
   * Writes `el.textContent` ONLY when `text` differs from the last written value.
   * Uses a WeakMap cache so no DOM reads trigger forced layout/style recalc.
   * Returns `true` if a DOM write occurred, `false` if skipped.
   */
  function setTextIfChanged(el, text) {
    if (!el) return false;
    var str = text === undefined || text === null ? '' : String(text);
    if (_textCache.get(el) === str) return false;
    _textCache.set(el, str);
    el.textContent = str;
    return true;
  }

  /**
   * Writes `el.style[prop] = val` ONLY when changed. Zero DOM reads.
   */
  function setStyleIfChanged(el, prop, val) {
    if (!el || !el.style || !prop) return false;
    var str = val === undefined || val === null ? '' : String(val);
    var map = _styleCache.get(el);
    if (!map) {
      map = Object.create(null);
      _styleCache.set(el, map);
    }
    if (map[prop] === str) return false;
    map[prop] = str;
    el.style[prop] = str;
    return true;
  }

  /**
   * Toggles a CSS class ONLY when `enabled` state changed.
   */
  function setClassIfChanged(el, className, enabled) {
    if (!el || !el.classList || !className) return false;
    var flag = !!enabled;
    var map = _classCache.get(el);
    if (!map) {
      map = Object.create(null);
      _classCache.set(el, map);
    }
    if (map[className] === flag) return false;
    map[className] = flag;
    el.classList.toggle(className, flag);
    return true;
  }

  /**
   * Calls `el.setAttribute(attr, val)` ONLY when changed.
   */
  function setAttrIfChanged(el, attr, val) {
    if (!el || typeof el.setAttribute !== 'function' || !attr) return false;
    var str = val === undefined || val === null ? '' : String(val);
    var map = _attrCache.get(el);
    if (!map) {
      map = Object.create(null);
      _attrCache.set(el, map);
    }
    if (map[attr] === str) return false;
    map[attr] = str;
    el.setAttribute(attr, str);
    return true;
  }

  function resetDomCache(el) {
    if (!el) return;
    _textCache.delete(el);
    _styleCache.delete(el);
    _classCache.delete(el);
    _attrCache.delete(el);
  }

  /**
   * Rolling 120-frame ring buffer tracking live FPS, average frame time (ms),
   * 1% low FPS, min/max frame time, and culled/rendered chunk counts.
   * Zero allocations on `recordFrame` and `getStats`.
   */
  function FrameTelemetry(windowSize) {
    var cap = (typeof windowSize === 'number' && windowSize >= 4)
      ? Math.floor(windowSize)
      : 120;
    this.capacity = cap;
    this._samples = new Float64Array(cap);
    this._scratch = new Float64Array(cap);
    this._head = 0;
    this._count = 0;
    this._sumMs = 0.0;
    this._dirtyStats = true;
    this._lastHudUpdateMs = -1e9;

    this.stats = {
      fps: 0,
      avgFrameMs: 0,
      onePercentLowFps: 0,
      onePercentHighMs: 0,
      minFrameMs: 0,
      maxFrameMs: 0,
      sampleCount: 0,
      visibleChunks: 0,
      culledChunks: 0,
      totalChunks: 0,
      pendingUploads: 0
    };
  }

  FrameTelemetry.prototype.reset = function () {
    this._samples.fill(0);
    this._head = 0;
    this._count = 0;
    this._sumMs = 0.0;
    this._dirtyStats = true;
    this._lastHudUpdateMs = -1e9;
    var s = this.stats;
    s.fps = 0;
    s.avgFrameMs = 0;
    s.onePercentLowFps = 0;
    s.onePercentHighMs = 0;
    s.minFrameMs = 0;
    s.maxFrameMs = 0;
    s.sampleCount = 0;
  };

  /**
   * Record one rendered frame's duration in milliseconds. Zero allocations.
   */
  FrameTelemetry.prototype.recordFrame = function (frameTimeMs) {
    if (!(frameTimeMs > 0) || !isFinite(frameTimeMs)) return;
    if (this._count === this.capacity) {
      this._sumMs -= this._samples[this._head];
    } else {
      this._count++;
    }
    this._samples[this._head] = frameTimeMs;
    this._sumMs += frameTimeMs;
    this._head++;
    if (this._head >= this.capacity) this._head = 0;
    this._dirtyStats = true;
  };

  FrameTelemetry.prototype.setChunkStats = function (visible, culled, total, pendingUploads) {
    var s = this.stats;
    s.visibleChunks = visible | 0;
    s.culledChunks = culled | 0;
    s.totalChunks = (total !== undefined ? total : (visible + culled)) | 0;
    if (pendingUploads !== undefined) {
      s.pendingUploads = pendingUploads | 0;
    }
  };

  /**
   * Computes rolling FPS, avg frame ms, and exact 1% low FPS (average of slowest 1%
   * frames in the ring buffer) into the pre-allocated `this.stats` object.
   */
  FrameTelemetry.prototype.getStats = function () {
    var s = this.stats;
    var n = this._count;
    if (n === 0) return s;
    if (!this._dirtyStats) return s;

    var avgMs = this._sumMs / n;
    var scratch = this._scratch;
    var samples = this._samples;
    var minMs = Infinity;
    var maxMs = 0;

    for (var i = 0; i < n; i++) {
      var v = samples[i];
      scratch[i] = v;
      if (v < minMs) minMs = v;
      if (v > maxMs) maxMs = v;
    }

    // Insertion sort on <=120-element scratch buffer (in-place, zero allocations)
    for (var a = 1; a < n; a++) {
      var key = scratch[a];
      var b = a - 1;
      while (b >= 0 && scratch[b] > key) {
        scratch[b + 1] = scratch[b];
        b--;
      }
      scratch[b + 1] = key;
    }

    // 1% low FPS = 1000 / mean(slowest ceil(n * 0.01) frames)
    var slowCount = Math.max(1, Math.ceil(n * 0.01));
    var slowSum = 0.0;
    for (var k = n - slowCount; k < n; k++) {
      slowSum += scratch[k];
    }
    var slowAvgMs = slowSum / slowCount;

    s.avgFrameMs = avgMs;
    s.fps = avgMs > 0 ? (1000.0 / avgMs) : 0;
    s.onePercentHighMs = slowAvgMs;
    s.onePercentLowFps = slowAvgMs > 0 ? (1000.0 / slowAvgMs) : 0;
    s.minFrameMs = minMs;
    s.maxFrameMs = maxMs;
    s.sampleCount = n;
    this._dirtyStats = false;
    return s;
  };

  FrameTelemetry.prototype.formatHudText = function (includeOnePercentLow) {
    var s = this.getStats();
    var fpsInt = Math.round(s.fps);
    var msStr = s.avgFrameMs.toFixed(1);
    if (includeOnePercentLow && s.sampleCount >= 10) {
      return fpsInt + ' FPS (' + msStr + ' ms) \u00B7 1% ' + Math.round(s.onePercentLowFps);
    }
    return fpsInt + ' FPS (' + msStr + ' ms)';
  };

  FrameTelemetry.prototype.formatF3Line = function () {
    var s = this.getStats();
    return (
      'FPS: ' + Math.round(s.fps) +
      ' (1% low: ' + Math.round(s.onePercentLowFps) +
      ', ' + s.avgFrameMs.toFixed(1) + ' ms)' +
      ' | Chunks: ' + s.visibleChunks + '/' + s.totalChunks +
      ' (' + s.culledChunks + ' culled)'
    );
  };

  /**
   * Throttled, dirty-checked compact HUD FPS counter updater (zero DOM churn).
   * Returns `true` if any DOM mutation occurred.
   */
  FrameTelemetry.prototype.updateHudElement = function (el, nowMs, showFpsCounter, intervalMs) {
    if (!el) return false;
    var visible = showFpsCounter !== false;
    var visChanged = setStyleIfChanged(el, 'display', visible ? '' : 'none');
    if (!visible) return visChanged;

    var t = (typeof nowMs === 'number' && isFinite(nowMs)) ? nowMs : getNowMs();
    var period = (typeof intervalMs === 'number' && intervalMs >= 0) ? intervalMs : 200;
    if (t - this._lastHudUpdateMs < period) {
      return visChanged;
    }
    this._lastHudUpdateMs = t;
    var textChanged = setTextIfChanged(el, this.formatHudText(false));
    return visChanged || textChanged;
  };

  // =========================================================================
  // 6. Persisted Video Performance Settings (`openvoxel_perf_v1`)
  // =========================================================================

  function normalizeMaxFps(val) {
    if (val === 'unlimited' || val === 'Unlimited' || val === null || val === undefined || val === '') {
      return 0;
    }
    var n = Number(val);
    if (!isFinite(n) || n <= 0) return 0;
    // Snap to nearest supported preset if close, otherwise preserve exact preset
    for (var i = 0; i < ALLOWED_MAX_FPS.length; i++) {
      if (ALLOWED_MAX_FPS[i] === Math.round(n)) return ALLOWED_MAX_FPS[i];
    }
    // Snap arbitrary positive cap to closest allowed preset
    var best = 0;
    var bestDiff = Infinity;
    for (var j = 1; j < ALLOWED_MAX_FPS.length; j++) {
      var diff = Math.abs(ALLOWED_MAX_FPS[j] - n);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = ALLOWED_MAX_FPS[j];
      }
    }
    return best;
  }

  function normalizeRenderScale(val) {
    if (val === 'auto' || val === 'Auto' || val === null || val === undefined || val === '') {
      return 'auto';
    }
    var n = Number(val);
    if (!isFinite(n)) return 'auto';
    var best = 1.0;
    var bestDiff = Infinity;
    for (var i = 1; i < ALLOWED_RENDER_SCALES.length; i++) {
      var candidate = ALLOWED_RENDER_SCALES[i];
      var diff = Math.abs(candidate - n);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = candidate;
      }
    }
    return best;
  }

  function normalizeSettings(raw) {
    var src = (raw && typeof raw === 'object') ? raw : {};
    return {
      maxFps: normalizeMaxFps(src.maxFps !== undefined ? src.maxFps : DEFAULT_SETTINGS.maxFps),
      renderScale: normalizeRenderScale(src.renderScale !== undefined ? src.renderScale : DEFAULT_SETTINGS.renderScale),
      frustumCulling: src.frustumCulling !== undefined ? !!src.frustumCulling : DEFAULT_SETTINGS.frustumCulling,
      showFpsCounter: src.showFpsCounter !== undefined ? !!src.showFpsCounter : DEFAULT_SETTINGS.showFpsCounter
    };
  }

  function resolveStorage(explicitStorage) {
    if (explicitStorage) return explicitStorage;
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (_) {}
    return null;
  }

  var _currentSettings = normalizeSettings(DEFAULT_SETTINGS);
  var _settingsLoaded = false;
  var _listeners = [];

  function loadSettings(storage) {
    var st = resolveStorage(storage);
    var parsed = null;
    if (st && typeof st.getItem === 'function') {
      try {
        var raw = st.getItem(STORAGE_KEY);
        if (raw) parsed = JSON.parse(raw);
      } catch (_) {}
    }
    _currentSettings = normalizeSettings(parsed);
    _settingsLoaded = true;
    return {
      maxFps: _currentSettings.maxFps,
      renderScale: _currentSettings.renderScale,
      frustumCulling: _currentSettings.frustumCulling,
      showFpsCounter: _currentSettings.showFpsCounter
    };
  }

  function saveSettings(settings, storage) {
    var normalized = normalizeSettings(settings);
    _currentSettings = normalized;
    _settingsLoaded = true;
    var st = resolveStorage(storage);
    if (st && typeof st.setItem === 'function') {
      try {
        st.setItem(STORAGE_KEY, JSON.stringify(normalized));
      } catch (_) {}
    }
    for (var i = 0; i < _listeners.length; i++) {
      try { _listeners[i](normalized); } catch (_) {}
    }
    return {
      maxFps: normalized.maxFps,
      renderScale: normalized.renderScale,
      frustumCulling: normalized.frustumCulling,
      showFpsCounter: normalized.showFpsCounter
    };
  }

  function getSettings(storage) {
    if (!_settingsLoaded) {
      return loadSettings(storage);
    }
    return {
      maxFps: _currentSettings.maxFps,
      renderScale: _currentSettings.renderScale,
      frustumCulling: _currentSettings.frustumCulling,
      showFpsCounter: _currentSettings.showFpsCounter
    };
  }

  function updateSettings(patch, storage) {
    var cur = getSettings(storage);
    var merged = {
      maxFps: (patch && patch.maxFps !== undefined) ? patch.maxFps : cur.maxFps,
      renderScale: (patch && patch.renderScale !== undefined) ? patch.renderScale : cur.renderScale,
      frustumCulling: (patch && patch.frustumCulling !== undefined) ? patch.frustumCulling : cur.frustumCulling,
      showFpsCounter: (patch && patch.showFpsCounter !== undefined) ? patch.showFpsCounter : cur.showFpsCounter
    };
    return saveSettings(merged, storage);
  }

  function resetSettings(storage) {
    return saveSettings(DEFAULT_SETTINGS, storage);
  }

  function onSettingsChange(fn) {
    if (typeof fn !== 'function') return function () {};
    _listeners.push(fn);
    return function unsubscribe() {
      var idx = _listeners.indexOf(fn);
      if (idx !== -1) _listeners.splice(idx, 1);
    };
  }

  // =========================================================================
  // 7. Hardware & WebGL2 Context Recommendations
  // =========================================================================

  /**
   * Scales mesh worker pool size to available CPU cores (2..6 workers) instead
   * of staying pinned to 2 workers on modern multi-core machines.
   */
  function getRecommendedWorkerCount(hardwareConcurrency) {
    var cores = (typeof hardwareConcurrency === 'number' && hardwareConcurrency > 0)
      ? hardwareConcurrency
      : (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
          ? navigator.hardwareConcurrency
          : 4);
    return clamp(Math.floor(cores) - 1, 2, 6);
  }

  /**
   * Optimal WebGL2 context attributes for 120Hz/144Hz/240Hz presentation:
   * `preserveDrawingBuffer: false` unlocks zero-copy GPU swapchain presentation.
   */
  function getRecommendedContextAttributes(antialias) {
    return {
      antialias: !!antialias,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
      desynchronized: false
    };
  }

  // =========================================================================
  // Public API Export
  // =========================================================================

  MC.PerfHighFPS = {
    STORAGE_KEY: STORAGE_KEY,
    ALLOWED_MAX_FPS: ALLOWED_MAX_FPS.slice(),
    ALLOWED_RENDER_SCALES: ALLOWED_RENDER_SCALES.slice(),
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,

    // Frame-rate-independent math & fixed stepping
    expDamp: expDamp,
    expDampFactor: expDampFactor,
    expDampVec3: expDampVec3,
    scaleFriction: scaleFriction,
    lerp: lerp,
    lerpAngle: lerpAngle,
    integrateKinematic: integrateKinematic,
    FixedStepRunner: FixedStepRunner,
    FramePacer: FramePacer,

    // Zero-allocation frustum culling & chunk sorting
    FrustumCuller: FrustumCuller,
    ChunkSorter: ChunkSorter,

    // Dynamic chunk upload & meshing budgeting
    getDynamicUploadBudgetMs: getDynamicUploadBudgetMs,
    getDynamicSyncWorkBudgetMs: getDynamicSyncWorkBudgetMs,
    ChunkBudgeter: ChunkBudgeter,

    // Smart HiDPI / resolution scaling
    computeRenderTargetSize: computeRenderTargetSize,
    DprScaler: DprScaler,

    // Dirty-checked HUD helpers & 120-frame telemetry
    setTextIfChanged: setTextIfChanged,
    setStyleIfChanged: setStyleIfChanged,
    setClassIfChanged: setClassIfChanged,
    setAttrIfChanged: setAttrIfChanged,
    resetDomCache: resetDomCache,
    FrameTelemetry: FrameTelemetry,

    // Persisted video performance settings
    normalizeMaxFps: normalizeMaxFps,
    normalizeRenderScale: normalizeRenderScale,
    normalizeSettings: normalizeSettings,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    getSettings: getSettings,
    updateSettings: updateSettings,
    resetSettings: resetSettings,
    onSettingsChange: onSettingsChange,

    // Platform tuning helpers
    getRecommendedWorkerCount: getRecommendedWorkerCount,
    getRecommendedContextAttributes: getRecommendedContextAttributes
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
