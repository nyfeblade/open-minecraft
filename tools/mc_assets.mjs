/**
 * Authentic Minecraft Java Edition procedural pixel font (.ttf) and pixel UI textures (.png)
 * Zero external dependencies — uses only Node.js built-ins (node:zlib).
 */
import zlib from 'node:zlib';

// ============================================================================
// 1. Pure-JS PNG Encoder (RGBA -> data:image/png;base64,...)
// ============================================================================
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf, start, len) {
  let c = 0xffffffff;
  for (let i = start; i < start + len; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out, 4, 4 + data.length), 8 + data.length);
  return out;
}

export function encodePngDataUri(width, height, rgba) {
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter none
    const srcOff = y * width * 4;
    for (let i = 0; i < width * 4; i++) {
      raw[y * stride + 1 + i] = rgba[srcOff + i];
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + png.toString('base64');
}

function hash2d(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clampByte(n) {
  return n < 0 ? 0 : (n > 255 ? 255 : (n | 0));
}

// ============================================================================
// 2. Authentic Minecraft Java Pixel UI Textures
// ============================================================================
function buildDirtTile(brightness) {
  const w = 16;
  const h = 16;
  const buf = new Uint8Array(w * h * 4);
  const palette = [
    [134, 96, 67],   // base dirt
    [121, 85, 58],   // mid dark
    [150, 108, 74],  // warm light
    [89, 61, 41],    // deep dirt
    [106, 74, 50],   // earthy brown
    [164, 120, 84],  // highlight fleck
    [126, 126, 126], // rare stone pebble
    [152, 152, 152], // light pebble
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = hash2d(x, y, 4219);
      let col;
      if (r < 0.045) col = palette[6];
      else if (r < 0.065) col = palette[7];
      else if (r < 0.22) col = palette[3];
      else if (r < 0.42) col = palette[4];
      else if (r < 0.65) col = palette[1];
      else if (r < 0.85) col = palette[0];
      else if (r < 0.95) col = palette[2];
      else col = palette[5];
      const o = (y * w + x) * 4;
      buf[o] = clampByte(Math.round(col[0] * brightness));
      buf[o + 1] = clampByte(Math.round(col[1] * brightness));
      buf[o + 2] = clampByte(Math.round(col[2] * brightness));
      buf[o + 3] = 255;
    }
  }
  return encodePngDataUri(w, h, buf);
}

function buildStoneTile(baseR, baseG, baseB, variance, seed) {
  const w = 16;
  const h = 16;
  const buf = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const rowBias = (hash2d(0, y, seed + 7) - 0.5) * variance * 0.65;
    for (let x = 0; x < w; x++) {
      const streak = (hash2d(x >> 1, y, seed + 19) - 0.5) * variance * 0.85;
      const grain = (hash2d(x, y, seed) - 0.5) * variance;
      const d = Math.round(rowBias + streak + grain);
      const o = (y * w + x) * 4;
      buf[o] = clampByte(baseR + d);
      buf[o + 1] = clampByte(baseG + d);
      buf[o + 2] = clampByte(baseB + d);
      buf[o + 3] = 255;
    }
  }
  return encodePngDataUri(w, h, buf);
}

function buildButtonTexture(baseR, baseG, baseB, variance, seed) {
  const w = 100;
  const h = 20;
  const buf = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    // Subtle vertical shading like real widgets.png
    const vertBias = y < 3 ? 6 : (y > h - 4 ? -7 : 0);
    for (let x = 0; x < w; x++) {
      const hStreak = (hash2d(x >> 2, y, seed + 31) - 0.5) * variance * 0.9;
      const grain = (hash2d(x, y, seed) - 0.5) * variance;
      const d = Math.round(vertBias + hStreak + grain);
      const o = (y * w + x) * 4;
      buf[o] = clampByte(baseR + d);
      buf[o + 1] = clampByte(baseG + d);
      buf[o + 2] = clampByte(baseB + d);
      buf[o + 3] = 255;
    }
  }
  return encodePngDataUri(w, h, buf);
}

// ============================================================================
// 3. 3D Blocky Stone-Extruded Pixel Logo ("OPENVOXEL")
// ============================================================================
const LOGO_LETTERS = {
  O: [
    '.######.',
    '########',
    '###..###',
    '###..###',
    '###..###',
    '###..###',
    '###..###',
    '###..###',
    '########',
    '.######.',
  ],
  P: [
    '#######.',
    '########',
    '###..###',
    '###..###',
    '########',
    '#######.',
    '###.....',
    '###.....',
    '###.....',
    '###.....',
  ],
  E: [
    '########',
    '########',
    '###.....',
    '###.....',
    '#######.',
    '#######.',
    '###.....',
    '###.....',
    '########',
    '########',
  ],
  N: [
    '###..###',
    '####.###',
    '########',
    '########',
    '###.####',
    '###..###',
    '###..###',
    '###..###',
    '###..###',
    '###..###',
  ],
  V: [
    '###..###',
    '###..###',
    '###..###',
    '###..###',
    '###..###',
    '###..###',
    '.######.',
    '.######.',
    '..####..',
    '...##...',
  ],
  X: [
    '###..###',
    '###..###',
    '.######.',
    '..####..',
    '..####..',
    '..####..',
    '.######.',
    '###..###',
    '###..###',
    '###..###',
  ],
  L: [
    '###.....',
    '###.....',
    '###.....',
    '###.....',
    '###.....',
    '###.....',
    '###.....',
    '###.....',
    '########',
    '########',
  ],
};

function buildTitleLogoPng() {
  const word = 'OPENVOXEL';
  const glyphW = 8;
  const glyphH = 10;
  const gap = 1;
  const scale = 2; // 2x crisp pixel detail for cracks & stone bevels!
  const faceW = (word.length * (glyphW + gap) - gap) * scale;
  const faceH = glyphH * scale;
  const depth = 9; // 3D downward stone extrusion in logo pixels
  const padX = 4;
  const padY = 4;
  const W = faceW + padX * 2;
  const H = faceH + depth + padY * 2;

  const frontMask = new Uint8Array(W * H);
  const extrudeMask = new Uint8Array(W * H);
  const extrudeDepth = new Uint8Array(W * H);
  const crackMask = new Uint8Array(W * H);

  // Stamp front face mask at 2x resolution
  for (let li = 0; li < word.length; li++) {
    const ch = word[li];
    const grid = LOGO_LETTERS[ch];
    const baseX = padX + li * (glyphW + gap) * scale;
    for (let gy = 0; gy < glyphH; gy++) {
      for (let gx = 0; gx < glyphW; gx++) {
        if (grid[gy][gx] !== '#') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = baseX + gx * scale + sx;
            const py = padY + gy * scale + sy;
            frontMask[py * W + px] = 1;
          }
        }
      }
    }
  }

  // Carve authentic Minecraft-style subtle pixel cracks/chips into front face
  const cracks = [
    [13, 6], [13, 7], [14, 7], [14, 8],
    [34, 4], [34, 5], [35, 5], [35, 6], [35, 7],
    [54, 15], [54, 16], [55, 16],
    [73, 5], [73, 6], [72, 6], [72, 7],
    [96, 17], [96, 18], [97, 18],
    [118, 5], [119, 5], [119, 6],
    [141, 14], [141, 15], [140, 15],
    [156, 8], [156, 9], [157, 9],
  ];
  for (const [cx, cy] of cracks) {
    if (cx >= 0 && cx < W && cy >= 0 && cy < H && frontMask[cy * W + cx]) {
      crackMask[cy * W + cx] = 1;
    }
  }

  // Build 3D downward extrusion behind front face
  for (let d = 1; d <= depth; d++) {
    for (let y = 0; y < H - d; y++) {
      for (let x = 0; x < W; x++) {
        if (frontMask[y * W + x]) {
          const idx = (y + d) * W + x;
          if (!frontMask[idx] && !extrudeMask[idx]) {
            extrudeMask[idx] = 1;
            extrudeDepth[idx] = d;
          }
        }
      }
    }
  }

  const rgba = new Uint8Array(W * H * 4);
  const setPx = (x, y, r, g, b, a = 255) => {
    const o = (y * W + x) * 4;
    rgba[o] = clampByte(r);
    rgba[o + 1] = clampByte(g);
    rgba[o + 2] = clampByte(b);
    rgba[o + 3] = clampByte(a);
  };

  // Pass 1: 1px solid black outer pixel border around combined silhouette
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (frontMask[idx] || extrudeMask[idx]) continue;
      let touches = false;
      for (let dy = -1; dy <= 1 && !touches; dy++) {
        for (let dx = -1; dx <= 1 && !touches; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && nx < W && ny >= 0 && ny < H) {
            if (frontMask[ny * W + nx] || extrudeMask[ny * W + nx]) touches = true;
          }
        }
      }
      if (touches) {
        setPx(x, y, 16, 16, 16, 255);
      }
    }
  }

  // Pass 2: Shaded cobblestone 3D extrusion
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (!extrudeMask[idx]) continue;
      const d = extrudeDepth[idx];
      const n = (hash2d(x, y, 709) - 0.5) * 18;
      // Darken smoothly from top of extrusion to bottom + cobblestone brick lines
      let v = 98 - d * 5.2 + n;
      if (d === 1) v -= 24; // sharp crease under front face
      if (d === depth) v -= 14;
      if ((y % 4 === 0 && (x % 6 === 0 || x % 6 === 1)) || (x % 7 === 0 && d > 2)) {
        v -= 14;
      }
      setPx(x, y, v, v, v + 2, 255);
    }
  }

  // Pass 3: Front face stone-block letters with bevels, cobble texture & cracks
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (!frontMask[idx]) continue;
      if (crackMask[idx]) {
        setPx(x, y, 56, 56, 60, 255);
        continue;
      }
      const up = y > 0 ? frontMask[(y - 1) * W + x] : 0;
      const down = y < H - 1 ? frontMask[(y + 1) * W + x] : 0;
      const left = x > 0 ? frontMask[y * W + (x - 1)] : 0;
      const right = x < W - 1 ? frontMask[y * W + (x + 1)] : 0;

      // Subtle mottled stone noise
      const coarse = (hash2d(x >> 1, y >> 1, 991) - 0.5) * 20;
      const fine = (hash2d(x, y, 1337) - 0.5) * 14;
      // Top-to-bottom stone gradient
      const relY = (y - padY) / Math.max(1, faceH);
      let v = 212 - relY * 44 + coarse + fine;

      // Bevel edges like iconic Minecraft stone logo
      if (!up) v = 244 + fine * 0.4;
      else if (!left) v += 20;
      else if (!down) v -= 38;
      else if (!right) v -= 18;

      // Subtle dark pixel outline along top edge of internal cutouts
      if (!down && y < H - 1 && !extrudeMask[(y + 1) * W + x]) {
        v -= 16;
      }

      setPx(x, y, v, v, v + 3, 255);
    }
  }

  return {
    dataUri: encodePngDataUri(W, H, rgba),
    width: W,
    height: H,
  };
}

// ============================================================================
// 4. Authentic Mojangles-Inspired 5x7 Pixel TrueType Font (.ttf) Builder
// ============================================================================
// Each entry: [advancePx, [row0, row1, ...]]
// Rows 0..6 are cap/body (y=6..0 above baseline); rows 7..8 are descenders (y=-1..-2)
const PIXEL_GLYPHS = {
  32: [4, []], // space
  33: [2, ['#', '#', '#', '#', '#', '.', '#']], // !
  34: [4, ['#.#', '#.#', '#.#']], // "
  35: [6, ['.#.#.', '#####', '.#.#.', '.#.#.', '#####', '.#.#.']], // #
  36: [6, ['..#..', '.####', '#.#..', '.###.', '..#.#', '####.', '..#..']], // $
  37: [6, ['##..#', '##.#.', '..#..', '.#.##', '#..##']], // %
  38: [6, ['.###.', '#...#', '.###.', '#..#.', '#..#.', '.##.#']], // &
  39: [2, ['#', '#', '#']], // '
  40: [4, ['..#', '.#.', '#..', '#..', '#..', '.#.', '..#']], // (
  41: [4, ['#..', '.#.', '..#', '..#', '..#', '.#.', '#..']], // )
  42: [5, ['....', '.#.#', '..#.', '####', '..#.', '.#.#']], // *
  43: [6, ['.....', '..#..', '..#..', '#####', '..#..', '..#..']], // +
  44: [2, ['.', '.', '.', '.', '.', '#', '#', '#']], // ,
  45: [6, ['.....', '.....', '.....', '#####']], // -
  46: [2, ['.', '.', '.', '.', '.', '.', '#']], // .
  47: [6, ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....']], // /
  48: [6, ['.###.', '#..##', '#.#.#', '#.#.#', '##..#', '#...#', '.###.']], // 0
  49: [6, ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '#####']], // 1
  50: [6, ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####']], // 2
  51: [6, ['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.']], // 3
  52: [6, ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.']], // 4
  53: [6, ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.']], // 5
  54: [6, ['.###.', '#....', '####.', '#...#', '#...#', '#...#', '.###.']], // 6
  55: [6, ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...']], // 7
  56: [6, ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.']], // 8
  57: [6, ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..']], // 9
  58: [2, ['.', '.', '#', '.', '.', '#', '.']], // :
  59: [2, ['.', '.', '#', '.', '.', '#', '#']], // ;
  60: [5, ['...#', '..#.', '.#..', '#...', '.#..', '..#.', '...#']], // <
  61: [6, ['.....', '.....', '#####', '.....', '#####']], // =
  62: [5, ['#...', '.#..', '..#.', '...#', '..#.', '.#..', '#...']], // >
  63: [6, ['.###.', '#...#', '....#', '..##.', '..#..', '.....', '..#..']], // ?
  64: [7, ['.####.', '#....#', '#.###.', '#.#.#.', '#.###.', '#.....', '.####.']], // @
  65: [6, ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#']], // A
  66: [6, ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.']], // B
  67: [6, ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.']], // C
  68: [6, ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.']], // D
  69: [6, ['#####', '#....', '#....', '####.', '#....', '#....', '#####']], // E
  70: [6, ['#####', '#....', '#....', '####.', '#....', '#....', '#....']], // F
  71: [6, ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####']], // G
  72: [6, ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#']], // H
  73: [4, ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###']], // I
  74: [6, ['#####', '...#.', '...#.', '...#.', '#..#.', '#..#.', '.##..']], // J
  75: [6, ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#']], // K
  76: [6, ['#....', '#....', '#....', '#....', '#....', '#....', '#####']], // L
  77: [6, ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#']], // M
  78: [6, ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#']], // N
  79: [6, ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.']], // O
  80: [6, ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....']], // P
  81: [6, ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#']], // Q
  82: [6, ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#']], // R
  83: [6, ['.####', '#....', '#....', '.###.', '....#', '....#', '####.']], // S
  84: [6, ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..']], // T
  85: [6, ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.']], // U
  86: [6, ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..']], // V
  87: [6, ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#']], // W
  88: [6, ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#']], // X
  89: [6, ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..']], // Y
  90: [6, ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####']], // Z
  91: [4, ['###', '#..', '#..', '#..', '#..', '#..', '###']], // [
  92: [6, ['#....', '.#...', '.#...', '..#..', '...#.', '...#.', '....#']], // \
  93: [4, ['###', '..#', '..#', '..#', '..#', '..#', '###']], // ]
  94: [6, ['..#..', '.#.#.', '#...#']], // ^
  95: [6, ['.....', '.....', '.....', '.....', '.....', '.....', '.....', '#####']], // _
  96: [3, ['#.', '.#']], // `
  97: [6, ['.....', '.....', '.###.', '....#', '.####', '#...#', '.####']], // a
  98: [6, ['#....', '#....', '####.', '#...#', '#...#', '#...#', '####.']], // b
  99: [6, ['.....', '.....', '.###.', '#...#', '#....', '#...#', '.###.']], // c
  100: [6, ['....#', '....#', '.####', '#...#', '#...#', '#...#', '.####']], // d
  101: [6, ['.....', '.....', '.###.', '#...#', '#####', '#....', '.###.']], // e
  102: [5, ['..##', '.#..', '####', '.#..', '.#..', '.#..', '.#..']], // f
  103: [6, ['.....', '.....', '.####', '#...#', '#...#', '.####', '....#', '.###.']], // g
  104: [6, ['#....', '#....', '####.', '#...#', '#...#', '#...#', '#...#']], // h
  105: [2, ['#', '.', '#', '#', '#', '#', '#']], // i
  106: [5, ['..#.', '....', '..#.', '..#.', '..#.', '..#.', '#.#.', '.#..']], // j
  107: [5, ['#...', '#...', '#..#', '#.#.', '##..', '#.#.', '#..#']], // k
  108: [3, ['##', '.#', '.#', '.#', '.#', '.#', '##']], // l
  109: [6, ['.....', '.....', '##.#.', '#.#.#', '#.#.#', '#...#', '#...#']], // m
  110: [6, ['.....', '.....', '####.', '#...#', '#...#', '#...#', '#...#']], // n
  111: [6, ['.....', '.....', '.###.', '#...#', '#...#', '#...#', '.###.']], // o
  112: [6, ['.....', '.....', '####.', '#...#', '#...#', '####.', '#....', '#....']], // p
  113: [6, ['.....', '.....', '.####', '#...#', '#...#', '.####', '....#', '....#']], // q
  114: [6, ['.....', '.....', '#.##.', '##..#', '#....', '#....', '#....']], // r
  115: [6, ['.....', '.....', '.####', '#....', '.###.', '....#', '####.']], // s
  116: [4, ['.#.', '.#.', '###', '.#.', '.#.', '.#.', '..#']], // t
  117: [6, ['.....', '.....', '#...#', '#...#', '#...#', '#...#', '.####']], // u
  118: [6, ['.....', '.....', '#...#', '#...#', '#...#', '.#.#.', '..#..']], // v
  119: [6, ['.....', '.....', '#...#', '#...#', '#.#.#', '#.#.#', '.#.#.']], // w
  120: [6, ['.....', '.....', '#...#', '.#.#.', '..#..', '.#.#.', '#...#']], // x
  121: [6, ['.....', '.....', '#...#', '#...#', '#...#', '.####', '....#', '.###.']], // y
  122: [6, ['.....', '.....', '#####', '...#.', '..#..', '.#...', '#####']], // z
  123: [4, ['..#', '.#.', '.#.', '#..', '.#.', '.#.', '..#']], // {
  124: [2, ['#', '#', '#', '#', '#', '#', '#']], // |
  125: [4, ['#..', '.#.', '.#.', '..#', '.#.', '.#.', '#..']], // }
  126: [6, ['.#.#.', '#.#.#']], // ~
  // Key typographic symbols used in UI
  176: [4, ['.#' , '#.#', '.#']], // ° (degree)
  183: [3, ['..', '..', '..', '.#']], // · (middot)
  215: [6, ['.....', '#...#', '.#.#.', '..#..', '.#.#.', '#...#']], // × (times)
  8212: [6, ['.....', '.....', '.....', '#####']], // — (em dash)
  8226: [4, ['...', '...', '.##', '.##']], // • (bullet)
  8230: [6, ['.....', '.....', '.....', '.....', '.....', '.....', '#.#.#']], // … (ellipsis)
  8594: [6, ['.....', '..#..', '...#.', '#####', '...#.', '..#..']], // → (right arrow)
};

function buildGlyphRecord(rows, unit) {
  const runs = [];
  for (let r = 0; r < rows.length; r++) {
    const line = rows[r];
    let x = 0;
    while (x < line.length) {
      if (line[x] === '#') {
        const startX = x;
        while (x < line.length && line[x] === '#') x++;
        const left = startX * unit;
        const right = x * unit;
        const top = (7 - r) * unit;
        const bottom = (6 - r) * unit;
        runs.push({ left, right, top, bottom });
      } else {
        x++;
      }
    }
  }

  if (runs.length === 0) {
    return { buf: Buffer.alloc(0), xMin: 0, yMin: 0, xMax: 0, yMax: 0, contours: 0, points: 0 };
  }

  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  const pts = [];
  const endPts = [];

  for (const run of runs) {
    if (run.left < xMin) xMin = run.left;
    if (run.right > xMax) xMax = run.right;
    if (run.bottom < yMin) yMin = run.bottom;
    if (run.top > yMax) yMax = run.top;
    // Clockwise in Y-up TrueType coordinates
    pts.push([run.left, run.bottom]);
    pts.push([run.left, run.top]);
    pts.push([run.right, run.top]);
    pts.push([run.right, run.bottom]);
    endPts.push(pts.length - 1);
  }

  const headerSize = 10;
  const endPtsSize = endPts.length * 2;
  const instrLenSize = 2;
  const flagsSize = pts.length;
  const coordsSize = pts.length * 4; // 2 bytes X + 2 bytes Y (all int16 deltas)
  const rawLen = headerSize + endPtsSize + instrLenSize + flagsSize + coordsSize;
  const paddedLen = (rawLen + 3) & ~3;
  const buf = Buffer.alloc(paddedLen);

  let off = 0;
  buf.writeInt16BE(runs.length, off); off += 2;
  buf.writeInt16BE(xMin, off); off += 2;
  buf.writeInt16BE(yMin, off); off += 2;
  buf.writeInt16BE(xMax, off); off += 2;
  buf.writeInt16BE(yMax, off); off += 2;

  for (const ep of endPts) {
    buf.writeUInt16BE(ep, off);
    off += 2;
  }
  buf.writeUInt16BE(0, off); off += 2; // instructionLength = 0

  for (let i = 0; i < pts.length; i++) {
    buf[off++] = 0x01; // on-curve, 16-bit signed dx and dy
  }

  let prevX = 0;
  for (let i = 0; i < pts.length; i++) {
    buf.writeInt16BE(pts[i][0] - prevX, off);
    prevX = pts[i][0];
    off += 2;
  }

  let prevY = 0;
  for (let i = 0; i < pts.length; i++) {
    buf.writeInt16BE(pts[i][1] - prevY, off);
    prevY = pts[i][1];
    off += 2;
  }

  return { buf, xMin, yMin, xMax, yMax, contours: runs.length, points: pts.length };
}

function tableChecksum(buf) {
  let sum = 0;
  const n = (buf.length + 3) >> 2;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const b0 = buf[o] || 0;
    const b1 = buf[o + 1] || 0;
    const b2 = buf[o + 2] || 0;
    const b3 = buf[o + 3] || 0;
    const val = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    sum = (sum + val) >>> 0;
  }
  return sum;
}

export function buildMinecraftFontDataUri() {
  const unit = 128; // 8 pixels = 1024 unitsPerEm
  const unitsPerEm = 1024;
  const ascent = 896;
  const descent = -256;
  const lineGap = 128;

  const codepoints = Object.keys(PIXEL_GLYPHS).map(Number).sort((a, b) => a - b);

  // Build glyph list: index 0 = .notdef, then each codepoint in ascending order
  const glyphs = [];
  const notdefRows = ['#####', '#...#', '#...#', '#...#', '#...#', '#...#', '#####'];
  glyphs.push({
    code: -1,
    advance: 6 * unit,
    rec: buildGlyphRecord(notdefRows, unit),
  });

  const codeToGid = new Map();
  for (const cp of codepoints) {
    const [advPx, rows] = PIXEL_GLYPHS[cp];
    const gid = glyphs.length;
    codeToGid.set(cp, gid);
    glyphs.push({
      code: cp,
      advance: advPx * unit,
      rec: buildGlyphRecord(rows, unit),
    });
  }

  const numGlyphs = glyphs.length;
  let globalXMin = 0, globalYMin = 0, globalXMax = 0, globalYMax = 0;
  let maxPoints = 0, maxContours = 0, maxAdvance = 0;
  for (const g of glyphs) {
    if (g.advance > maxAdvance) maxAdvance = g.advance;
    if (g.rec.points > maxPoints) maxPoints = g.rec.points;
    if (g.rec.contours > maxContours) maxContours = g.rec.contours;
    if (g.rec.points > 0) {
      if (g.rec.xMin < globalXMin) globalXMin = g.rec.xMin;
      if (g.rec.yMin < globalYMin) globalYMin = g.rec.yMin;
      if (g.rec.xMax > globalXMax) globalXMax = g.rec.xMax;
      if (g.rec.yMax > globalYMax) globalYMax = g.rec.yMax;
    }
  }

  // 1. glyf & loca (long 32-bit offsets)
  const locaBuf = Buffer.alloc((numGlyphs + 1) * 4);
  const glyfParts = [];
  let glyfOff = 0;
  for (let i = 0; i < numGlyphs; i++) {
    locaBuf.writeUInt32BE(glyfOff, i * 4);
    glyfParts.push(glyphs[i].rec.buf);
    glyfOff += glyphs[i].rec.buf.length;
  }
  locaBuf.writeUInt32BE(glyfOff, numGlyphs * 4);
  const glyfBuf = Buffer.concat(glyfParts);

  // 2. hmtx
  const hmtxBuf = Buffer.alloc(numGlyphs * 4);
  for (let i = 0; i < numGlyphs; i++) {
    hmtxBuf.writeUInt16BE(glyphs[i].advance, i * 4);
    hmtxBuf.writeInt16BE(glyphs[i].rec.xMin, i * 4 + 2);
  }

  // 3. cmap (Format 4 BMP)
  const segs = [];
  let sStart = codepoints[0];
  let sEnd = codepoints[0];
  let sGid = codeToGid.get(sStart);
  for (let i = 1; i < codepoints.length; i++) {
    const cp = codepoints[i];
    const gid = codeToGid.get(cp);
    if (cp === sEnd + 1 && gid === sGid + (cp - sStart)) {
      sEnd = cp;
    } else {
      segs.push({ start: sStart, end: sEnd, delta: (sGid - sStart) & 0xffff });
      sStart = cp;
      sEnd = cp;
      sGid = gid;
    }
  }
  segs.push({ start: sStart, end: sEnd, delta: (sGid - sStart) & 0xffff });
  segs.push({ start: 0xffff, end: 0xffff, delta: 1 });

  const segCount = segs.length;
  const segCountX2 = segCount * 2;
  let searchRange = 2;
  let entrySelector = 0;
  while (searchRange * 2 <= segCountX2) {
    searchRange *= 2;
    entrySelector++;
  }
  const rangeShift = segCountX2 - searchRange;
  const fmt4Len = 16 + segCount * 8;
  const cmapFmt4 = Buffer.alloc(fmt4Len);
  let co = 0;
  cmapFmt4.writeUInt16BE(4, co); co += 2;
  cmapFmt4.writeUInt16BE(fmt4Len, co); co += 2;
  cmapFmt4.writeUInt16BE(0, co); co += 2;
  cmapFmt4.writeUInt16BE(segCountX2, co); co += 2;
  cmapFmt4.writeUInt16BE(searchRange, co); co += 2;
  cmapFmt4.writeUInt16BE(entrySelector, co); co += 2;
  cmapFmt4.writeUInt16BE(rangeShift, co); co += 2;
  for (const s of segs) { cmapFmt4.writeUInt16BE(s.end, co); co += 2; }
  cmapFmt4.writeUInt16BE(0, co); co += 2; // reservedPad
  for (const s of segs) { cmapFmt4.writeUInt16BE(s.start, co); co += 2; }
  for (const s of segs) { cmapFmt4.writeUInt16BE(s.delta, co); co += 2; }
  for (let i = 0; i < segCount; i++) { cmapFmt4.writeUInt16BE(0, co); co += 2; } // idRangeOffset = 0

  // 2 encoding records pointing to same format 4 subtable: (0,3 Unicode BMP) and (3,1 Windows BMP)
  const cmapHeaderLen = 4 + 2 * 8;
  const cmapBuf = Buffer.alloc(cmapHeaderLen + fmt4Len);
  cmapBuf.writeUInt16BE(0, 0);
  cmapBuf.writeUInt16BE(2, 2);
  cmapBuf.writeUInt16BE(0, 4); cmapBuf.writeUInt16BE(3, 6); cmapBuf.writeUInt32BE(cmapHeaderLen, 8);
  cmapBuf.writeUInt16BE(3, 12); cmapBuf.writeUInt16BE(1, 14); cmapBuf.writeUInt32BE(cmapHeaderLen, 16);
  cmapFmt4.copy(cmapBuf, cmapHeaderLen);

  // 4. head (54 bytes)
  const headBuf = Buffer.alloc(54);
  headBuf.writeUInt32BE(0x00010000, 0); // version
  headBuf.writeUInt32BE(0x00010000, 4); // fontRevision
  headBuf.writeUInt32BE(0, 8);          // checkSumAdjustment (filled later)
  headBuf.writeUInt32BE(0x5f0f3cf5, 12); // magicNumber
  headBuf.writeUInt16BE(0x000b, 16);    // flags
  headBuf.writeUInt16BE(unitsPerEm, 18);
  headBuf.writeInt16BE(globalXMin, 36);
  headBuf.writeInt16BE(globalYMin, 38);
  headBuf.writeInt16BE(globalXMax, 40);
  headBuf.writeInt16BE(globalYMax, 42);
  headBuf.writeUInt16BE(0, 44);         // macStyle
  headBuf.writeUInt16BE(8, 46);         // lowestRecPPEM
  headBuf.writeInt16BE(2, 48);          // fontDirectionHint
  headBuf.writeInt16BE(1, 50);          // indexToLocFormat = 1 (long)
  headBuf.writeInt16BE(0, 52);          // glyphDataFormat

  // 5. hhea (36 bytes)
  const hheaBuf = Buffer.alloc(36);
  hheaBuf.writeUInt32BE(0x00010000, 0);
  hheaBuf.writeInt16BE(ascent, 4);
  hheaBuf.writeInt16BE(descent, 6);
  hheaBuf.writeInt16BE(lineGap, 8);
  hheaBuf.writeUInt16BE(maxAdvance, 10);
  hheaBuf.writeInt16BE(0, 12);          // minLeftSideBearing
  hheaBuf.writeInt16BE(0, 14);          // minRightSideBearing
  hheaBuf.writeInt16BE(globalXMax, 16); // xMaxExtent
  hheaBuf.writeInt16BE(1, 18);          // caretSlopeRise
  hheaBuf.writeInt16BE(0, 20);          // caretSlopeRun
  hheaBuf.writeUInt16BE(numGlyphs, 34); // numberOfHMetrics

  // 6. maxp (32 bytes, version 1.0)
  const maxpBuf = Buffer.alloc(32);
  maxpBuf.writeUInt32BE(0x00010000, 0);
  maxpBuf.writeUInt16BE(numGlyphs, 4);
  maxpBuf.writeUInt16BE(maxPoints, 6);
  maxpBuf.writeUInt16BE(maxContours, 8);
  maxpBuf.writeUInt16BE(2, 26); // maxZones

  // 7. OS/2 (version 4, 96 bytes)
  const os2Buf = Buffer.alloc(96);
  os2Buf.writeUInt16BE(4, 0);          // version
  os2Buf.writeInt16BE(6 * unit, 2);    // xAvgCharWidth
  os2Buf.writeUInt16BE(400, 4);        // usWeightClass
  os2Buf.writeUInt16BE(5, 6);          // usWidthClass
  os2Buf.writeUInt16BE(0, 8);          // fsType
  os2Buf.writeInt16BE(512, 10);        // ySubscriptXSize
  os2Buf.writeInt16BE(512, 12);        // ySubscriptYSize
  os2Buf.writeInt16BE(128, 16);        // ySubscriptYOffset
  os2Buf.writeInt16BE(512, 18);        // ySuperscriptXSize
  os2Buf.writeInt16BE(512, 20);        // ySuperscriptYSize
  os2Buf.writeInt16BE(384, 24);        // ySuperscriptYOffset
  os2Buf.writeInt16BE(128, 26);        // yStrikeoutSize
  os2Buf.writeInt16BE(384, 28);        // yStrikeoutPosition
  os2Buf.writeUInt32BE(0x00000003, 42); // ulUnicodeRange1 (Basic Latin + Latin-1)
  os2Buf.write('OVXL', 58, 4, 'ascii');
  os2Buf.writeUInt16BE(0x0040, 62);    // fsSelection = REGULAR
  os2Buf.writeUInt16BE(32, 64);        // usFirstCharIndex
  os2Buf.writeUInt16BE(8594, 66);      // usLastCharIndex
  os2Buf.writeInt16BE(ascent, 68);     // sTypoAscender
  os2Buf.writeInt16BE(descent, 70);    // sTypoDescender
  os2Buf.writeInt16BE(lineGap, 72);    // sTypoLineGap
  os2Buf.writeUInt16BE(ascent, 74);    // usWinAscent
  os2Buf.writeUInt16BE(Math.abs(descent), 76); // usWinDescent
  os2Buf.writeUInt32BE(1, 78);         // ulCodePageRange1 (Latin 1)
  os2Buf.writeInt16BE(5 * unit, 86);   // sxHeight
  os2Buf.writeInt16BE(7 * unit, 88);   // sCapHeight
  os2Buf.writeUInt16BE(0, 90);         // usDefaultChar
  os2Buf.writeUInt16BE(32, 92);        // usBreakChar
  os2Buf.writeUInt16BE(1, 94);         // usMaxContext

  // 8. name table
  const nameEntries = [
    [1, 'Minecraft'],
    [2, 'Regular'],
    [3, 'OpenVoxel-Minecraft-Pixel-1.0'],
    [4, 'Minecraft'],
    [5, 'Version 1.0'],
    [6, 'MinecraftRegular'],
  ];
  const records = [];
  const strParts = [];
  let strOff = 0;
  // Platform 1 (Mac) + Platform 3 (Windows UTF-16BE)
  for (const [id, text] of nameEntries) {
    const mac = Buffer.from(text, 'ascii');
    records.push({ platform: 1, encoding: 0, lang: 0, id, len: mac.length, off: strOff });
    strParts.push(mac);
    strOff += mac.length;
  }
  for (const [id, text] of nameEntries) {
    const u16 = Buffer.alloc(text.length * 2);
    for (let i = 0; i < text.length; i++) u16.writeUInt16BE(text.charCodeAt(i), i * 2);
    records.push({ platform: 3, encoding: 1, lang: 0x0409, id, len: u16.length, off: strOff });
    strParts.push(u16);
    strOff += u16.length;
  }
  const nameHeaderSize = 6 + records.length * 12;
  const nameBuf = Buffer.alloc(nameHeaderSize + strOff);
  nameBuf.writeUInt16BE(0, 0);
  nameBuf.writeUInt16BE(records.length, 2);
  nameBuf.writeUInt16BE(nameHeaderSize, 4);
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const o = 6 + i * 12;
    nameBuf.writeUInt16BE(r.platform, o);
    nameBuf.writeUInt16BE(r.encoding, o + 2);
    nameBuf.writeUInt16BE(r.lang, o + 4);
    nameBuf.writeUInt16BE(r.id, o + 6);
    nameBuf.writeUInt16BE(r.len, o + 8);
    nameBuf.writeUInt16BE(r.off, o + 10);
  }
  Buffer.concat(strParts).copy(nameBuf, nameHeaderSize);

  // 9. post (version 3.0, 32 bytes)
  const postBuf = Buffer.alloc(32);
  postBuf.writeUInt32BE(0x00030000, 0);
  postBuf.writeInt16BE(-128, 8); // underlinePosition
  postBuf.writeInt16BE(128, 10); // underlineThickness

  // Assemble SFNT tables sorted alphabetically by tag
  const tables = [
    ['OS/2', os2Buf],
    ['cmap', cmapBuf],
    ['glyf', glyfBuf],
    ['head', headBuf],
    ['hhea', hheaBuf],
    ['hmtx', hmtxBuf],
    ['loca', locaBuf],
    ['maxp', maxpBuf],
    ['name', nameBuf],
    ['post', postBuf],
  ].sort((a, b) => (a[0] < b[0] ? -1 : 1));

  const numTables = tables.length;
  let sr = 16;
  let es = 0;
  while (sr * 2 <= numTables * 16) {
    sr *= 2;
    es++;
  }
  const rs = numTables * 16 - sr;

  const headerBuf = Buffer.alloc(12 + numTables * 16);
  headerBuf.writeUInt32BE(0x00010000, 0); // sfntVersion = TrueType
  headerBuf.writeUInt16BE(numTables, 4);
  headerBuf.writeUInt16BE(sr, 6);
  headerBuf.writeUInt16BE(es, 8);
  headerBuf.writeUInt16BE(rs, 10);

  let dataOffset = headerBuf.length;
  const paddedTables = [];
  let headFileOffset = 0;

  for (let i = 0; i < numTables; i++) {
    const [tag, raw] = tables[i];
    const padLen = (raw.length + 3) & ~3;
    const padded = padLen === raw.length ? raw : Buffer.concat([raw, Buffer.alloc(padLen - raw.length)]);
    if (tag === 'head') headFileOffset = dataOffset;

    const dirOff = 12 + i * 16;
    headerBuf.write(tag, dirOff, 4, 'ascii');
    headerBuf.writeUInt32BE(tableChecksum(padded), dirOff + 4);
    headerBuf.writeUInt32BE(dataOffset, dirOff + 8);
    headerBuf.writeUInt32BE(raw.length, dirOff + 12);

    paddedTables.push(padded);
    dataOffset += padded.length;
  }

  const fontBuf = Buffer.concat([headerBuf, ...paddedTables]);
  const wholeChecksum = tableChecksum(fontBuf);
  const checkSumAdjustment = (0xb1b0afba - wholeChecksum) >>> 0;
  fontBuf.writeUInt32BE(checkSumAdjustment, headFileOffset + 8);

  return 'data:font/ttf;base64,' + fontBuf.toString('base64');
}

// ============================================================================
// 5. Generate Complete CSS Asset Block for Injection in build.mjs
// ============================================================================
export function generateMcAssetsCss() {
  const fontUri = buildMinecraftFontDataUri();
  const dirtBg = buildDirtTile(0.32);
  const dirtTrough = buildDirtTile(0.16);
  const btnNorm = buildButtonTexture(111, 111, 111, 18, 101);
  const btnHover = buildButtonTexture(124, 136, 190, 20, 202);
  const btnDis = buildButtonTexture(58, 58, 58, 12, 303);
  const sliderTrack = buildButtonTexture(42, 42, 42, 10, 404);
  const stoneDark = buildStoneTile(56, 56, 56, 16, 505);
  const logo = buildTitleLogoPng();

  return [
    `@font-face {`,
    `  font-family: 'Minecraft';`,
    `  src: url("${fontUri}") format('truetype');`,
    `  font-weight: normal;`,
    `  font-style: normal;`,
    `  font-display: block;`,
    `}`,
    `:root {`,
    `  --mc-tex-dirt: url("${dirtBg}");`,
    `  --mc-tex-dirt-trough: url("${dirtTrough}");`,
    `  --mc-tex-btn: url("${btnNorm}");`,
    `  --mc-tex-btn-hover: url("${btnHover}");`,
    `  --mc-tex-btn-disabled: url("${btnDis}");`,
    `  --mc-tex-slider-track: url("${sliderTrack}");`,
    `  --mc-tex-stone-dark: url("${stoneDark}");`,
    `  --mc-tex-logo: url("${logo.dataUri}");`,
    `  --mc-logo-w: ${logo.width * 3}px;`,
    `  --mc-logo-h: ${logo.height * 3}px;`,
    `}`,
  ].join('\n');
}
