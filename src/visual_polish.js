(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var MC = root.MC = root.MC || {};

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function mix(a, b, t) {
    return a + (b - a) * t;
  }

  function mix3(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
  }

  function smoothstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  /**
   * Canonical Minecraft Java Edition quad diagonal flip predicate to prevent
   * AO interpolation anisotropy artifacts on concave corners.
   *
   * Vertices are ordered (0, 1, 2, 3) around the quad.
   * Returns true when splitting along diagonal (1, 3) (flipDiag=false => (0,2)
   * when a0+a2 > a1+a3, or tie-break on combined light sum ls0+ls2 > ls1+ls3).
   * Matches MC.Mesher.emitLitQuad9 / pushQuadIndices convention:
   *   flipDiag = (a0 + a2 > a1 + a3) || (a0 + a2 === a1 + a3 && ls0 + ls2 > ls1 + ls3)
   */
  function shouldFlipQuadDiagonal(a0, a1, a2, a3, l0, l1, l2, l3) {
    var aoDiag02 = a0 + a2;
    var aoDiag13 = a1 + a3;
    if (aoDiag02 !== aoDiag13) {
      return aoDiag02 > aoDiag13;
    }
    var ls0 = ((l0 >>> 4) & 15) + (l0 & 15);
    var ls1 = ((l1 >>> 4) & 15) + (l1 & 15);
    var ls2 = ((l2 >>> 4) & 15) + (l2 & 15);
    var ls3 = ((l3 >>> 4) & 15) + (l3 & 15);
    return (ls0 + ls2) > (ls1 + ls3);
  }

  /**
   * Canonical translucent face culling rules (WATER, LAVA, GLASS, ICE, PORTAL):
   *  - Always cull against identical translucent block ID (water-water, ice-ice, glass-glass).
   *  - For fluids (WATER, LAVA):
   *      * Keep top face (faceIndex === 0) even under opaque/glass/ice because fluid surface sits at y+0.88.
   *      * Cull side/bottom faces (faceIndex !== 0) against opaque blocks AND against GLASS/ICE
   *        to prevent coplanar z-fighting and double-alpha overdraw on aquariums & frozen lakes.
   *  - For non-fluid translucent blocks (GLASS, ICE):
   *      * Cull against any opaque occluder on all 6 faces.
   *      * Keep face against fluids so underwater views through glass/ice remain crisp.
   */
  function shouldCullTranslucentFace(blockId, neighborId, faceIndex, opts) {
    if (neighborId === blockId) return true;
    var o = opts || {};
    var isFluid = !!o.isFluid;
    var neighborOpaque = !!o.neighborOpaque;
    var glassId = o.glassId !== undefined ? o.glassId : 33;
    var iceId = o.iceId !== undefined ? o.iceId : 10;

    if (isFluid) {
      if (faceIndex === 0) return false;
      if (neighborOpaque) return true;
      if (neighborId === glassId || neighborId === iceId) return true;
      return false;
    }

    return neighborOpaque;
  }

  /**
   * Bug-free block breaking crack stage resolver (0..9, or -1 if hidden).
   * Fixes the stage-1 jump bug where integer stage `1` was misread as 100% progress -> stage 9.
   *
   * - Integer values 0..9 map directly to discrete stages 0..9 unless `opts.asProgress === true`.
   * - Fractional values in [0, 1) map monotonically via floor(p * 10) clamped 0..9.
   */
  function resolveCrackStage(breakProgressOrStage, opts) {
    if (typeof breakProgressOrStage !== 'number' || isNaN(breakProgressOrStage) || breakProgressOrStage < 0) {
      return -1;
    }
    var asProgress = !!(opts && opts.asProgress);
    if (!asProgress && Number.isInteger(breakProgressOrStage) && breakProgressOrStage >= 0 && breakProgressOrStage <= 9) {
      return breakProgressOrStage;
    }
    var p = clamp(breakProgressOrStage, 0, 1);
    return clamp(Math.floor(p * 10), 0, 9);
  }

  /**
   * Calibrated horizon fog & underwater/in-lava/dimension atmosphere parameters.
   * Ensures terrain smoothly dissolves into horizon fog BEFORE chunk-unload distance
   * even at low render distances (renderDist = 2..4), eliminating hard world cutoff cliffs.
   */
  function computeAtmosphericFog(opts) {
    var o = opts || {};
    var dimension = o.dimension || 'overworld';
    var isNether = dimension === 'nether';
    var isEnd = dimension === 'end';
    var renderDist = clamp(typeof o.renderDist === 'number' ? o.renderDist : 6, 2, 32);
    var rain = clamp(typeof o.rain === 'number' ? o.rain : 0, 0, 1);
    var underwater = o.underwater | 0; // 0=air, 1=water, 2=lava
    var darkness = clamp(typeof o.darkness === 'number' ? o.darkness : 0, 0, 1);
    var horizon = Array.isArray(o.horizon) ? o.horizon : [0.71, 0.86, 0.99];

    // Effective loaded radius is ~(renderDist - 0.35) chunks to the corner edge;
    // keep fogEnd safely inside loaded chunks so distant borders never pop harshly.
    var effectiveDist = Math.max(24.0, (renderDist - 0.35) * 16.0);

    var fogCol;
    var fogStart;
    var fogEnd;
    var screenTint = [0.0, 0.0, 0.0, 0.0];

    if (isEnd) {
      fogCol = [0.07, 0.035, 0.12];
      fogStart = Math.min(effectiveDist * 0.34, 38.0);
      fogEnd = Math.min(effectiveDist * 0.90, 112.0);
    } else if (isNether) {
      fogCol = [0.22, 0.04, 0.04];
      fogStart = Math.min(effectiveDist * 0.22, 22.0);
      fogEnd = Math.min(effectiveDist * 0.72, 74.0);
    } else {
      fogCol = [horizon[0], horizon[1], horizon[2]];
      fogStart = effectiveDist * mix(0.58, 0.36, rain);
      fogEnd = effectiveDist * mix(0.95, 0.84, rain);
    }

    if (underwater === 1) {
      fogCol = [0.055, 0.265, 0.485];
      fogStart = 1.2;
      fogEnd = 20.0;
      screenTint = [0.05, 0.26, 0.52, 0.22];
    } else if (underwater === 2) {
      fogCol = [0.80, 0.22, 0.035];
      fogStart = 0.35;
      fogEnd = 6.5;
      screenTint = [0.88, 0.24, 0.04, 0.44];
    }

    if (darkness > 0.001) {
      var darkFactor = smoothstep(0.0, 1.0, darkness);
      fogCol = mix3(fogCol, [0.02, 0.015, 0.035], darkFactor * 0.85);
      fogStart = mix(fogStart, Math.min(fogStart, 3.0), darkFactor);
      fogEnd = mix(fogEnd, Math.min(fogEnd, 14.0), darkFactor);
    }

    return {
      fogCol: fogCol,
      fogStart: fogStart,
      fogEnd: fogEnd,
      screenTint: screenTint,
    };
  }

  /**
   * Crisp Java Edition block selection wireframe RGBA.
   * Uses classic dark charcoal on lit blocks and lifts slightly in pitch-black caves or lava
   * so the targeted block outline always remains cleanly readable.
   */
  function computeSelectionOutlineColor(opts) {
    var o = opts || {};
    var lightLevel = clamp(typeof o.lightLevel === 'number' ? o.lightLevel : 15, 0, 15);
    var underwater = o.underwater | 0;
    if (underwater === 2) {
      return [1.0, 0.92, 0.72, 0.78];
    }
    if (lightLevel <= 2) {
      return [0.78, 0.82, 0.88, 0.52];
    }
    return [0.04, 0.04, 0.04, 0.68];
  }

  /**
   * Authoritative self-luminous terrain texture layers for TERRAIN_FS glow boost.
   * Verified 1:1 against MC.TEX indices in src/textures.js.
   */
  var SELF_LUMINOUS_LAYERS = Object.freeze({
    LAVA: 14,
    FURNACE_LIT_FRONT: 35,
    TORCH: 41,
    GLOWSTONE: 66,
    PORTAL: 67,
    FIRE: 72,
    END_PORTAL_EYE: 80,
    END_PORTAL_STARFIELD: 81,
    REDSTONE_TORCH_ON: 93,
    REDSTONE_LAMP_ON: 97,
    POWERED_RAIL_ON: 123,
    REPEATER_ON: 130,
    LANTERN_SIDE: 137,
    LANTERN_TOP: 138,
    CAMPFIRE_FIRE: 140,
    SOUL_FIRE: 147,
    SHROOMLIGHT: 177,
    GLOW_BERRIES_VINE: 215,
    AMETHYST_CLUSTER: 221,
    SCULK_SENSOR_TOP: 224,
    SCULK_SHRIEKER_TOP: 226,
    SCULK_CATALYST_TOP: 230,
  });

  MC.VisualPolish = {
    shouldFlipQuadDiagonal: shouldFlipQuadDiagonal,
    shouldCullTranslucentFace: shouldCullTranslucentFace,
    resolveCrackStage: resolveCrackStage,
    computeAtmosphericFog: computeAtmosphericFog,
    computeSelectionOutlineColor: computeSelectionOutlineColor,
    SELF_LUMINOUS_LAYERS: SELF_LUMINOUS_LAYERS,
  };
})();
