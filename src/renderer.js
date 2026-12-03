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
    '  vec3 sunDir = normalize(uSunDir + vec3(0.0, 1e-6, 0.0));',
    '  float sunDot = dot(dir, sunDir);',
    '  float clearSky = 1.0 - uRain * 0.85;',
    '',
    '  // Warm sunrise / sunset horizon glow around sun',
    '  float horizonMask = exp(-abs(up) * 5.2);',
    '  float sunAzimuth = pow(max(sunDot, 0.0), 3.0);',
    '  vec3 glowCol = mix(vec3(1.0, 0.92, 0.72), vec3(1.0, 0.44, 0.18), uTwilight);',
    '  skyCol += glowCol * (sunAzimuth * horizonMask * (0.28 + 0.62 * uTwilight) * clearSky);',
    '',
    '  // Tangent frame for crisp square Minecraft sun & moon',
    '  vec3 refAxis = abs(sunDir.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);',
    '  vec3 sunRight = normalize(cross(refAxis, sunDir));',
    '  vec3 sunUp = cross(sunDir, sunRight);',
    '',
    '  // Sun disc + soft bloom',
    '  if (sunDot > 0.0 && up > -0.15) {',
    '    float su = dot(dir, sunRight) / max(sunDot, 0.001);',
    '    float sv = dot(dir, sunUp) / max(sunDot, 0.001);',
    '    float boxDist = max(abs(su), abs(sv));',
    '    float horizonFade = smoothstep(-0.08, 0.04, up) * clearSky;',
    '    float sunHalo = exp(-boxDist * 6.5) * 0.42 * horizonFade;',
    '    skyCol += mix(vec3(1.0, 0.96, 0.82), vec3(1.0, 0.60, 0.25), uTwilight) * sunHalo;',
    '    if (boxDist < 0.082) {',
    '      vec3 sunCore = mix(vec3(1.0, 0.98, 0.86), vec3(1.0, 0.82, 0.52), uTwilight);',
    '      float edge = smoothstep(0.082, 0.072, boxDist);',
    '      skyCol = mix(skyCol, sunCore * 1.18, edge * horizonFade);',
    '    }',
    '  }',
    '',
    '  // Moon disc opposite the sun',
    '  vec3 moonDir = -sunDir;',
    '  float moonDot = dot(dir, moonDir);',
    '  if (moonDot > 0.0 && up > -0.15) {',
    '    float mu = dot(dir, sunRight) / max(moonDot, 0.001);',
    '    float mv = dot(dir, sunUp) / max(moonDot, 0.001);',
    '    float mBox = max(abs(mu), abs(mv));',
    '    float mFade = smoothstep(-0.08, 0.04, up) * (1.0 - uDayFactor * 0.88) * clearSky;',
    '    float mHalo = exp(-mBox * 9.0) * 0.22 * mFade;',
    '    skyCol += vec3(0.68, 0.78, 1.0) * mHalo;',
    '    if (mBox < 0.064) {',
    '      vec2 mGrid = floor((vec2(mu, mv) / 0.064 + 1.0) * 4.0);',
    '      float crater = hash31(vec3(mGrid, 7.0));',
    '      vec3 moonCol = mix(vec3(0.82, 0.86, 0.94), vec3(0.98, 0.99, 1.0), smoothstep(0.25, 0.75, crater));',
    '      float edge = smoothstep(0.064, 0.056, mBox);',
    '      skyCol = mix(skyCol, moonCol, edge * mFade);',
    '    }',
    '  }',
    '',
    '  // Twinkling square Minecraft stars at night (2D cube-face projection avoids polar distortion)',
    '  float starVis = (1.0 - smoothstep(-0.08, 0.16, sunDir.y)) * smoothstep(0.02, 0.20, up) * (1.0 - uRain);',
    '  if (starVis > 0.01) {',
    '    vec3 ad = abs(dir);',
    '    vec2 faceUV;',
    '    float faceId;',
    '    if (ad.x >= ad.y && ad.x >= ad.z) {',
    '      faceUV = dir.yz / max(ad.x, 0.001);',
    '      faceId = dir.x > 0.0 ? 1.0 : 2.0;',
    '    } else if (ad.y >= ad.x && ad.y >= ad.z) {',
    '      faceUV = dir.xz / max(ad.y, 0.001);',
    '      faceId = dir.y > 0.0 ? 3.0 : 4.0;',
    '    } else {',
    '      faceUV = dir.xy / max(ad.z, 0.001);',
    '      faceId = dir.z > 0.0 ? 5.0 : 6.0;',
    '    }',
    '    vec2 cell2 = floor(faceUV * 52.0);',
    '    vec2 local2 = fract(faceUV * 52.0) - 0.5;',
    '    float rnd = hash31(vec3(cell2, faceId));',
    '    if (rnd > 0.980) {',
    '      float sqDist = max(abs(local2.x), abs(local2.y));',
    '      if (sqDist < 0.24) {',
    '        float twinkle = 0.70 + 0.30 * sin(uTime * (2.2 + fract(rnd * 37.0) * 3.0) + rnd * 120.0);',
    '        float bright = (rnd - 0.980) / 0.020;',
    '        vec3 starTint = mix(vec3(0.80, 0.90, 1.0), vec3(1.0, 0.96, 0.86), fract(rnd * 91.0));',
    '        skyCol += starTint * (0.55 + 0.65 * bright) * twinkle * starVis;',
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
    'out vec3 vWorldPos;',
    'void main() {',
    '  gl_Position = uViewProj * vec4(aPos, 1.0);',
    '  vWorldPos = aPos;',
    '  vUV = aUV;',
    '  vTexLayer = aTexLayer;',
    '  vAO = mix(1.0, clamp(aAO, 0.4, 1.0), uSmoothLight);',
    '  vSky = clamp(floor(aLight / 16.0) / 15.0, 0.0, 1.0);',
    '  vBlk = clamp(mod(aLight, 16.0) / 15.0, 0.0, 1.0);',
    '  int nid = int(floor(aNormalId + 0.5));',
    '  float sh = 0.82;',
    '  if (nid == 0) sh = 1.00;',
    '  else if (nid == 1) sh = 0.56;',
    '  else if (nid == 2) sh = 0.82;',
    '  else if (nid == 3) sh = 0.78;',
    '  else if (nid == 4) sh = 0.88;',
    '  else if (nid == 5) sh = 0.72;',
    '  vShade = sh;',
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
    'in vec3 vWorldPos;',
    'out vec4 fragColor;',
    'uniform highp sampler2DArray uTexArray;',
    'uniform float uAlphaTest;',
    'uniform float uTime;',
    'uniform vec3 uSkyLightCol;',
    'uniform vec3 uAmbientCol;',
    'uniform float uBlockFlicker;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uFogCol;',
    'uniform float uFogStart;',
    'uniform float uFogEnd;',
    'void main() {',
    '  float maxLayer = float(textureSize(uTexArray, 0).z - 1);',
    '  float layer = clamp(floor(vTexLayer + 0.5), 0.0, maxLayer);',
    '  vec2 sampleUV = vUV;',
    '  bool isFire = abs(layer - 72.0) < 0.5;',
    '  if (isFire) {',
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
    '',
    '  // Self-luminous boost for torch flame, lit furnace hearth, glowstone & crackling fire',
    '  if (isFire) {',
    '    float fPulse = 1.06 + 0.14 * sin(uTime * 14.0 + vWorldPos.x * 4.1 + vWorldPos.z * 3.7);',
    '    lightCol = max(lightCol, vec3(1.24, 1.04, 0.78) * fPulse);',
    '  } else if (abs(layer - 66.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(1.12, 0.98, 0.74));',
    '  } else if (abs(layer - 41.0) < 0.5) {',
    '    lightCol = max(lightCol, vec3(1.08, 0.94, 0.76));',
    '  } else if (abs(layer - 35.0) < 0.5) {',
    '    float hot = clamp((tex.r - tex.b) * 1.6, 0.0, 1.0);',
    '    lightCol = mix(lightCol, max(lightCol, vec3(1.12, 0.92, 0.72)), hot);',
    '  }',
    '',
    '  float shadeAO = isFire ? 1.0 : (vShade * vAO);',
    '  vec3 lit = tex.rgb * lightCol * shadeAO;',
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
    'uniform vec3 uSunDir;',
    'uniform float uDayFactor;',
    'uniform float uBlockFlicker;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uFogCol;',
    'uniform float uFogStart;',
    'uniform float uFogEnd;',
    'uniform float uUnderwater;',
    'void main() {',
    '  float maxLayer = float(textureSize(uTexArray, 0).z - 1);',
    '  float layer = clamp(floor(vTexLayer + 0.5), 0.0, maxLayer);',
    '  vec3 skyL = uSkyLightCol * pow(max(vSky, 0.0), 1.12);',
    '  vec3 blkL = vec3(1.0, 0.78, 0.52) * pow(max(vBlk, 0.0), 1.3) * (1.12 * uBlockFlicker);',
    '  vec3 lightCol = max(skyL, blkL) + min(skyL, blkL) * 0.25 + uAmbientCol;',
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
    '      float nx = cos(vWorldPos.x * 2.7 + vWorldPos.z * 1.4 + uTime * 2.6) * 0.095',
    '               + cos(vWorldPos.x * 1.5 - vWorldPos.z * 3.1 + uTime * 2.1) * 0.075;',
    '      float nz = sin(vWorldPos.x * 1.9 - vWorldPos.z * 2.6 + uTime * 2.3) * 0.095',
    '               + sin(vWorldPos.x * 3.2 + vWorldPos.z * 1.2 - uTime * 1.8) * 0.075;',
    '      vec3 N = normalize(vec3(nx, 1.0, nz));',
    '      float ndotv = abs(dot(N, V));',
    '      float fresnel = pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.0);',
    '      col = mix(col, uSkyReflectCol, fresnel * 0.58 * (1.0 - uUnderwater * 0.7));',
    '      vec3 sunDir = normalize(uSunDir + vec3(0.0, 1e-6, 0.0));',
    '      vec3 H = normalize(sunDir + V + vec3(0.0, 1e-6, 0.0));',
    '      float spec = pow(max(dot(N, H), 0.0), 56.0) * uDayFactor * (1.0 - uUnderwater);',
    '      col += vec3(1.0, 0.96, 0.86) * spec * 0.65;',
    '      alpha = clamp(0.68 + fresnel * 0.24, 0.64, 0.90);',
    '    } else {',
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
    'uniform float uFlash;',
    'uniform float uIsCrack;',
    'uniform float uSharpTex;',
    'uniform float uApplyFog;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uFogCol;',
    'uniform float uFogStart;',
    'uniform float uFogEnd;',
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
    'void main() {',
    '  vNormal = normalize(mat3(uModel) * aNormal + vec3(0.0, 1e-6, 0.0));',
    '  vColor = aColor;',
    '  gl_Position = uMVP * vec4(aPos, 1.0);',
    '}'
  ].join('\n');

  var ITEM_FS = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'in vec3 vNormal;',
    'in vec3 vColor;',
    'out vec4 fragColor;',
    'uniform vec3 uSkyLightCol;',
    'uniform vec3 uAmbientCol;',
    'uniform float uLight;',
    'uniform float uBlockFlicker;',
    'uniform float uEmissive;',
    'void main() {',
    '  float sky = clamp(floor(uLight / 16.0) / 15.0, 0.0, 1.0);',
    '  float blk = clamp(mod(uLight, 16.0) / 15.0, 0.0, 1.0);',
    '  vec3 skyL = uSkyLightCol * pow(max(sky, 0.0), 1.12);',
    '  vec3 blkL = vec3(1.0, 0.78, 0.52) * pow(max(blk, 0.0), 1.3) * (1.12 * uBlockFlicker);',
    '  vec3 lightCol = max(skyL, blkL) + min(skyL, blkL) * 0.25 + max(uAmbientCol, vec3(0.09, 0.095, 0.11));',
    '  if (uEmissive > 0.5) {',
    '    lightCol = max(lightCol, vec3(1.05, 0.94, 0.78));',
    '  }',
    '  vec3 n = normalize(vNormal + vec3(0.0, 1e-6, 0.0));',
    '  float shade = 0.78 + 0.22 * max(dot(n, normalize(vec3(0.35, 0.85, 0.45))), 0.0);',
    '  fragColor = vec4(vColor * lightCol * shade, 1.0);',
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

  // =====================================================================
  // MC.Renderer
  // =====================================================================

  function Renderer(canvas) {
    this.canvas = canvas;
    var gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true
    });
    if (!gl) {
      throw new Error('WebGL2 is required for Open Minecraft');
    }
    this.gl = gl;

    // Upload procedural 16x16 pixel-art texture array (supports dynamic TEX_COUNT, e.g. 80 layers)
    this.texArray = MC.Textures.buildTextureArray(gl);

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
      'uTime', 'uDayFactor', 'uTwilight', 'uRain', 'uUnderwater', 'uIsNether'
    ]);

    this.cloudProg = createProgram(gl, CLOUD_VS, CLOUD_FS, [
      'uViewProj', 'uCloudOffset', 'uCamPos', 'uCloudCol', 'uFogCol',
      'uFogStart', 'uFogEnd', 'uCloudAlpha'
    ]);

    this.terrainProg = createProgram(gl, TERRAIN_VS, TERRAIN_FS, [
      'uViewProj', 'uSmoothLight', 'uTexArray', 'uAlphaTest', 'uTime',
      'uSkyLightCol', 'uAmbientCol', 'uBlockFlicker', 'uCamPos',
      'uFogCol', 'uFogStart', 'uFogEnd'
    ]);

    this.transProg = createProgram(gl, TRANS_VS, TRANS_FS, [
      'uViewProj', 'uTime', 'uTexArray', 'uSkyLightCol', 'uAmbientCol',
      'uSkyReflectCol', 'uSunDir', 'uDayFactor', 'uBlockFlicker',
      'uCamPos', 'uFogCol', 'uFogStart', 'uFogEnd', 'uUnderwater'
    ]);

    this.boxProg = createProgram(gl, BOX_VS, BOX_FS, [
      'uMVP', 'uModel', 'uTexArray', 'uFaceLayersA', 'uFaceLayersB', 'uColor',
      'uSkyLightCol', 'uAmbientCol', 'uLight', 'uBlockFlicker', 'uFlash',
      'uIsCrack', 'uSharpTex', 'uApplyFog', 'uCamPos', 'uFogCol',
      'uFogStart', 'uFogEnd'
    ]);

    this.itemProg = createProgram(gl, ITEM_VS, ITEM_FS, [
      'uMVP', 'uModel', 'uSkyLightCol', 'uAmbientCol', 'uLight',
      'uBlockFlicker', 'uEmissive'
    ]);

    this.lineProg = createProgram(gl, LINE_VS, LINE_FS, ['uMVP', 'uColor']);

    this.weatherProg = createProgram(gl, WEATHER_VS, WEATHER_FS, [
      'uViewProj', 'uCamPos', 'uCamRight', 'uCamUp', 'uTime', 'uIsSnow', 'uSkyLightCol'
    ]);

    this.portalOverlayProg = createProgram(gl, SKY_VS, PORTAL_OVERLAY_FS, [
      'uTexArray', 'uTime', 'uAlpha'
    ]);

    // Static geometry VAOs
    this.emptyVAO = gl.createVertexArray();
    this.unitCube = createUnitCubeVAO(gl);
    this.wireCube = createWireCubeVAO(gl);
    this.cloudsGeo = createCloudsVAO(gl);
    this.weatherGeo = createWeatherVAO(gl);

    // Dynamic caches
    this.chunks = new Map();
    this.itemMeshes = new Map();

    // Smooth camera feel state (FOV sprint kick / bow zoom)
    this._fovOffset = 0.0;
    this._lastRenderTimeSec = null;

    // Scratch matrices (zero per-frame GC churn)
    this._proj = new Float32Array(16);
    this._view = new Float32Array(16);
    this._viewProj = new Float32Array(16);
    this._handProj = new Float32Array(16);
    this._model = new Float32Array(16);
    this._mvp = new Float32Array(16);
    this._frustum = new Float32Array(24);

    this._lastLighting = {
      skyLightCol: [1.0, 0.99, 0.96],
      ambientCol: [0.036, 0.040, 0.050],
      blockFlicker: 1.0,
      camPos: [0, 70, 0],
      fogCol: [0.70, 0.85, 0.99],
      fogStart: 48.0,
      fogEnd: 96.0
    };

    gl.clearColor(0.55, 0.78, 0.98, 1.0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.frontFace(gl.CCW);
    this.resize();
  }

  Renderer.prototype.resize = function () {
    var gl = this.gl;
    var canvas = this.canvas;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cssW = canvas.clientWidth || canvas.width || 1280;
    var cssH = canvas.clientHeight || canvas.height || 720;
    var w = Math.max(1, Math.round(cssW * dpr));
    var h = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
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
      trans: trans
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
    if (itemId >= 100) {
      pixels = MC.Textures.getItemPixels(itemId);
    } else if (itemId >= 1 && itemId < 100) {
      var faces = MC.Textures.getBlockFaceLayers(itemId);
      pixels = MC.Textures.getLayerPixels(faces[4] !== undefined ? faces[4] : faces[0]);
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
    var dayTime = typeof state.dayTime === 'number' ? ((state.dayTime % 1) + 1) % 1 : 0.25;
    var weather = isNether ? 'clear' : (state.weather || 'clear');
    var rain = (weather === 'rain' || weather === 'snow') ? 1.0 : 0.0;
    var underwater = state.underwater || 0;
    var renderDist = state.renderDist || (MC.CONST ? MC.CONST.DEFAULT_RENDER_DIST : 6);
    var timeSec = state.timeSec || 0;
    var blockFlicker = 0.965 + 0.035 * Math.sin(timeSec * 7.3) * Math.sin(timeSec * 13.1);
    var viewDist = Math.max(48.0, renderDist * 16.0);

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
    var angle = dayTime * Math.PI * 2.0;
    var sx = Math.cos(angle);
    var sy = Math.sin(angle);
    var sz = -0.18;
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

    // Fog color & distances
    var fogCol = horizon.slice();
    var fogStart = viewDist * (rain > 0 ? 0.38 : 0.56);
    var fogEnd = viewDist * (rain > 0 ? 0.88 : 0.98);

    if (underwater === 1) {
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
    gl.uniform1f(u.uIsCrack, 0.0);
    gl.uniform1f(u.uSharpTex, 1.0);
    gl.uniform1f(u.uApplyFog, 1.0);
    gl.uniform3fv(u.uCamPos, lt.camPos);
    gl.uniform3fv(u.uFogCol, lt.fogCol);
    gl.uniform1f(u.uFogStart, lt.fogStart);
    gl.uniform1f(u.uFogEnd, lt.fogEnd);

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

  Renderer.prototype._renderHeldHand = function (heldItem, aspect, atmo, bowCharge, timeSec) {
    var gl = this.gl;
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    mat4Perspective(this._handProj, (68 * Math.PI) / 180, aspect, 0.03, 10.0);

    var id = heldItem && heldItem.id ? heldItem.id : 0;
    var swing = heldItem && typeof heldItem.swingProgress === 'number' ? clamp(heldItem.swingProgress, 0, 1) : 0;
    var bobX = heldItem && typeof heldItem.bobX === 'number' ? heldItem.bobX : 0;
    var bobY = heldItem && typeof heldItem.bobY === 'number' ? heldItem.bobY : 0;
    var light = heldItem && typeof heldItem.light === 'number' ? heldItem.light : 240;
    var charge = clamp(typeof bowCharge === 'number' ? bowCharge : 0, 0, 1);

    var swingSin = Math.sin(swing * Math.PI);
    var swingSqrt = Math.sin(Math.sqrt(swing) * Math.PI);

    if (id === 0) {
      // Bare blocky right arm
      var armPos = [
        0.58 + bobX * 0.08 - swingSqrt * 0.28,
        -0.56 + bobY * 0.08 + swingSin * 0.14 - swingSqrt * 0.08,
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
      gl.uniform1f(u.uFlash, 0.0);
      gl.uniform1f(u.uIsCrack, 0.0);
      gl.uniform1f(u.uSharpTex, 1.0);
      gl.uniform1f(u.uApplyFog, 0.0);
      gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
      return;
    }

    var isBlockCube = id >= 1 && id < 100 && !MC.Textures.isSpriteBlock(id);
    if (isBlockCube) {
      // Held 3D block cube in lower-right foreground (with crisp mip-0 texelFetch + nearest sampler)
      var faces = MC.Textures.getBlockFaceLayers(id);
      var isSlab = (MC.Registry && typeof MC.Registry.isSlab === 'function')
        ? MC.Registry.isSlab(id)
        : (id === 50 || id === 51);
      var blkPos = [
        0.56 + bobX * 0.08 - swingSqrt * 0.30,
        (isSlab ? -0.54 : -0.48) + bobY * 0.08 + swingSin * 0.16 - swingSqrt * 0.10,
        -1.02 - swingSin * 0.26
      ];
      mat4BoxModel(
        this._model,
        blkPos,
        [0.42, isSlab ? 0.21 : 0.42, 0.42],
        0.18 - swingSqrt * 0.95,
        -0.78 + swingSin * 0.65,
        0.08 - swingSqrt * 0.25,
        null
      );
      mat4Multiply(this._mvp, this._handProj, this._model);

      var bp2 = this.boxProg;
      var u2 = bp2.u;
      gl.useProgram(bp2.program);
      gl.bindVertexArray(this.unitCube.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
      if (this.sharpSampler && gl.bindSampler) gl.bindSampler(0, this.sharpSampler);
      gl.uniform1i(u2.uTexArray, 0);
      gl.uniformMatrix4fv(u2.uModel, false, this._model);
      gl.uniformMatrix4fv(u2.uMVP, false, this._mvp);
      gl.uniform4f(u2.uFaceLayersA, faces[0], faces[1], faces[2], faces[3]);
      gl.uniform2f(u2.uFaceLayersB, faces[4], faces[5]);
      gl.uniform4f(u2.uColor, 1.0, 1.0, 1.0, 1.0);
      gl.uniform3fv(u2.uSkyLightCol, atmo.skyLightCol);
      gl.uniform3fv(u2.uAmbientCol, atmo.ambientCol);
      gl.uniform1f(u2.uLight, light);
      gl.uniform1f(u2.uBlockFlicker, atmo.blockFlicker);
      gl.uniform1f(u2.uFlash, 0.0);
      gl.uniform1f(u2.uIsCrack, 0.0);
      gl.uniform1f(u2.uSharpTex, 1.0);
      gl.uniform1f(u2.uApplyFog, 0.0);

      // Enable blending for held translucent blocks (glass/ice/water/portal)
      if (id === 10 || id === 12 || id === 33 || id === 46) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
      gl.disable(gl.BLEND);
      if (this.sharpSampler && gl.bindSampler) gl.bindSampler(0, null);
      gl.bindVertexArray(null);
      return;
    }

    // Held extruded 3D pixel-art item / tool / torch / bow / flora
    var itemMesh = this._getItemMesh(id);
    if (!itemMesh || itemMesh.count === 0) return;

    var bowId = (MC.ITEMS && MC.ITEMS.BOW !== undefined) ? MC.ITEMS.BOW : 136;
    var isBow = (id === bowId);
    var bowPull = isBow ? charge : 0.0;
    var bowShake = (bowPull > 0.8) ? Math.sin((timeSec || 0) * 48.0) * 0.0045 * bowPull : 0.0;

    var itemPos = [
      0.56 + bobX * 0.08 - swingSqrt * 0.34 - bowPull * 0.16 + bowShake,
      -0.44 + bobY * 0.08 + swingSin * 0.14 - swingSqrt * 0.14 + bowPull * 0.06,
      -0.96 - swingSin * 0.24 + bowPull * 0.20
    ];
    mat4BoxModel(
      this._model,
      itemPos,
      [0.62, 0.62 + bowPull * 0.06, 0.62],
      -0.14 - swingSqrt * 1.15 - bowPull * 0.18,
      -1.12 + swingSin * 0.45 + bowPull * 0.34,
      -0.12 - swingSqrt * 0.32 + bowPull * 0.12,
      null
    );
    mat4Multiply(this._mvp, this._handProj, this._model);

    var ip = this.itemProg;
    var ui = ip.u;
    gl.useProgram(ip.program);
    gl.bindVertexArray(itemMesh.vao);
    gl.uniformMatrix4fv(ui.uModel, false, this._model);
    gl.uniformMatrix4fv(ui.uMVP, false, this._mvp);
    gl.uniform3fv(ui.uSkyLightCol, atmo.skyLightCol);
    gl.uniform3fv(ui.uAmbientCol, atmo.ambientCol);
    gl.uniform1f(ui.uLight, light);
    gl.uniform1f(ui.uBlockFlicker, atmo.blockFlicker);
    var emissive = (id === 32 || id === 46 || id === 54) ? 1.0 : 0.0;
    gl.uniform1f(ui.uEmissive, emissive);
    gl.drawElements(gl.TRIANGLES, itemMesh.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  };

  Renderer.prototype.render = function (state) {
    if (!state) return;
    var gl = this.gl;
    var w = this.canvas.width;
    var h = this.canvas.height;
    if (w <= 0 || h <= 0) return;
    var aspect = w / h;

    var camPos = state.camPos || [0, 70, 0];
    var yaw = state.yaw || 0;
    var pitch = state.pitch || 0;
    var timeSec = state.timeSec || 0;
    var renderDist = state.renderDist || (MC.CONST ? MC.CONST.DEFAULT_RENDER_DIST : 6);
    var settings = state.settings || {};
    var showClouds = settings.clouds !== false;
    var smoothLighting = settings.smoothLighting !== false;

    // Dynamic Minecraft camera feel: sprint FOV kick, bow draw zoom, portal wobble & damage roll tilt
    var dt = this._lastRenderTimeSec === null
      ? null
      : clamp(timeSec - this._lastRenderTimeSec, 0.0, 0.1);
    this._lastRenderTimeSec = timeSec;

    var baseFov = state.fovDeg || 70;
    var bowCharge = clamp(typeof state.bowCharge === 'number' ? state.bowCharge : 0, 0, 1);
    var portalAlpha = clamp(typeof state.portalAlpha === 'number' ? state.portalAlpha : 0, 0, 1);
    var damageTilt = typeof state.damageTilt === 'number' ? state.damageTilt : 0;

    var targetFovOffset = (state.sprinting ? 7.0 : 0.0) - (14.0 * bowCharge);
    if (dt === null || dt <= 0) {
      this._fovOffset = targetFovOffset;
    } else {
      var blend = 1.0 - Math.exp(-10.0 * dt);
      this._fovOffset += (targetFovOffset - this._fovOffset) * blend;
    }
    var portalFovWobble = portalAlpha > 0.001 ? Math.sin(timeSec * 3.4) * 5.5 * portalAlpha : 0.0;
    var fovDeg = clamp(baseFov + this._fovOffset + portalFovWobble, 30.0, 115.0);
    var fovRad = (fovDeg * Math.PI) / 180;

    // Exact camera convention from architecture.md
    var cp = Math.cos(pitch), sp = Math.sin(pitch);
    var sy = Math.sin(yaw), cy = Math.cos(yaw);
    var forward = [sy * cp, sp, -cy * cp];
    var right = [cy, 0.0, sy];
    // up = cross(right, forward)
    var up = [
      right[1] * forward[2] - right[2] * forward[1],
      right[2] * forward[0] - right[0] * forward[2],
      right[0] * forward[1] - right[1] * forward[0]
    ];

    // Apply subtle Z-roll tilt on damage hits and gentle sway inside Nether Portals
    var rollRad = (Math.abs(damageTilt) > 1e-5 ? 0.20 * Math.tanh(damageTilt * 1.4) : 0.0)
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
    extractFrustumPlanes(this._frustum, this._viewProj);

    var atmo = this._computeAtmosphere(state);
    this._lastLighting = {
      skyLightCol: atmo.skyLightCol,
      ambientCol: atmo.ambientCol,
      blockFlicker: atmo.blockFlicker,
      camPos: camPos,
      fogCol: atmo.fogCol,
      fogStart: atmo.fogStart,
      fogEnd: atmo.fogEnd
    };

    gl.viewport(0, 0, w, h);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // ===================================================================
    // PASS 1: Sky Dome + Sun + Moon + Stars (or Crimson Nether Dome)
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
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    // ===================================================================
    // PASS 2: Volumetric 3D Blocky Clouds (Overworld only)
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

    var cloudsEnabled = !atmo.isNether && showClouds && atmo.underwater === 0;
    var cloudsDeferred = cloudsEnabled && camPos[1] >= 114.0;
    if (cloudsEnabled && !cloudsDeferred) {
      drawClouds(this);
    }

    // Gather frustum-visible chunks and compute squared distance to camera
    var visible = [];
    var camX = camPos[0], camZ = camPos[2];
    this.chunks.forEach(function (ch) {
      if (!isChunkInFrustum(this._frustum, ch.minX, ch.minZ)) return;
      var dx = ch.centerX - camX;
      var dz = ch.centerZ - camZ;
      visible.push({ ch: ch, distSq: dx * dx + dz * dz });
    }, this);

    // Front-to-back sort for early-Z rejection on opaque/cutout passes
    visible.sort(function (a, b) { return a.distSq - b.distSq; });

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
    gl.uniform3fv(tu.uCamPos, camPos);
    gl.uniform3fv(tu.uFogCol, atmo.fogCol);
    gl.uniform1f(tu.uFogStart, atmo.fogStart);
    gl.uniform1f(tu.uFogEnd, atmo.fogEnd);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);
    gl.uniform1f(tu.uAlphaTest, 0.0);

    for (var i = 0; i < visible.length; i++) {
      var solid = visible[i].ch.solid;
      if (!solid) continue;
      gl.bindVertexArray(solid.vao);
      gl.drawElements(gl.TRIANGLES, solid.count, solid.indexType, 0);
    }

    // ===================================================================
    // PASS 4: Cutout Terrain Pass (leaves, flora, doors, fire, torches, ladders)
    // ===================================================================
    gl.disable(gl.CULL_FACE);
    gl.uniform1f(tu.uAlphaTest, 1.0);
    for (var j = 0; j < visible.length; j++) {
      var cutout = visible[j].ch.cutout;
      if (!cutout) continue;
      gl.bindVertexArray(cutout.vao);
      gl.drawElements(gl.TRIANGLES, cutout.count, cutout.indexType, 0);
    }
    gl.bindVertexArray(null);

    // ===================================================================
    // PASS 5: Block Crack Overlay + Wireframe Selection
    // ===================================================================
    if (state.targetBlock && state.targetBlock.length >= 3) {
      var bx = state.targetBlock[0];
      var by = state.targetBlock[1];
      var bz = state.targetBlock[2];
      var targetCenter = [bx + 0.5, by + 0.5, bz + 0.5];

      // Block breaking crack overlay
      if (typeof state.crackStage === 'number' && state.crackStage >= 0) {
        var stage = clamp(Math.floor(state.crackStage), 0, 7);
        var crackLayer = 55 + stage;
        mat4BoxModel(this._model, targetCenter, [1.004, 1.004, 1.004], 0, 0, 0, null);
        mat4Multiply(this._mvp, this._viewProj, this._model);

        var bp = this.boxProg;
        var bu = bp.u;
        gl.useProgram(bp.program);
        gl.bindVertexArray(this.unitCube.vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
        gl.uniform1i(bu.uTexArray, 0);
        gl.uniformMatrix4fv(bu.uModel, false, this._model);
        gl.uniformMatrix4fv(bu.uMVP, false, this._mvp);
        gl.uniform4f(bu.uFaceLayersA, crackLayer, crackLayer, crackLayer, crackLayer);
        gl.uniform2f(bu.uFaceLayersB, crackLayer, crackLayer);
        gl.uniform4f(bu.uColor, 1.0, 1.0, 1.0, 0.92);
        gl.uniform3fv(bu.uAmbientCol, atmo.ambientCol);
        gl.uniform1f(bu.uIsCrack, 1.0);
        gl.uniform1f(bu.uSharpTex, 1.0);
        gl.uniform1f(bu.uApplyFog, 0.0);

        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.enable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(-1.0, -1.0);
        gl.drawElements(gl.TRIANGLES, this.unitCube.count, gl.UNSIGNED_SHORT, 0);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindVertexArray(null);
      }

      // Crisp wireframe selection outline
      mat4BoxModel(this._model, targetCenter, [1.003, 1.003, 1.003], 0, 0, 0, null);
      mat4Multiply(this._mvp, this._viewProj, this._model);
      gl.useProgram(this.lineProg.program);
      gl.bindVertexArray(this.wireCube.vao);
      gl.uniformMatrix4fv(this.lineProg.u.uMVP, false, this._mvp);
      gl.uniform4f(this.lineProg.u.uColor, 0.05, 0.05, 0.05, 0.72);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.LINES, 0, this.wireCube.count);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    }

    // ===================================================================
    // PASS 6: Dynamic 3D Boxes (Mobs, Drops, TNT, Particles) + Weather
    // ===================================================================
    if (state.boxes && state.boxes.length > 0) {
      this.renderBoxes(state.boxes, this._viewProj, this._lastLighting);
    }

    if (!atmo.isNether && (state.weather === 'rain' || state.weather === 'snow') && atmo.underwater === 0) {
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
    gl.uniform3fv(tru.uSunDir, atmo.sunDir);
    gl.uniform1f(tru.uDayFactor, atmo.dayFactor);
    gl.uniform1f(tru.uBlockFlicker, atmo.blockFlicker);
    gl.uniform3fv(tru.uCamPos, camPos);
    gl.uniform3fv(tru.uFogCol, atmo.fogCol);
    gl.uniform1f(tru.uFogStart, atmo.fogStart);
    gl.uniform1f(tru.uFogEnd, atmo.fogEnd);
    gl.uniform1f(tru.uUnderwater, atmo.underwater > 0 ? 1.0 : 0.0);

    // Draw translucent chunks back-to-front
    for (var t = visible.length - 1; t >= 0; t--) {
      var trans = visible[t].ch.trans;
      if (!trans) continue;
      gl.bindVertexArray(trans.vao);
      gl.drawElements(gl.TRIANGLES, trans.count, trans.indexType, 0);
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);

    // First-person held arm / block / extruded pixel item (omitted on title preview when null)
    if (state.heldItem) {
      this._renderHeldHand(state.heldItem, aspect, atmo, bowCharge, timeSec);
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
  };

  MC.Renderer = Renderer;
})(window.MC = window.MC || {});
