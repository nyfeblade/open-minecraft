#!/usr/bin/env node
/**
 * OpenVoxel v4 Build System
 *
 * Default (`node build.mjs`):
 *   Produces a fast, minified multi-file production site in `dist/`:
 *     - dist/index.html                (tiny shell referencing ./assets/style.min.css & ./assets/game.min.js)
 *     - dist/assets/style.min.css      (extracted & minified CSS from src/shell.html)
 *     - dist/assets/game.min.js        (ordered, concatenated & minified JS modules)
 *     - dist/assets/mesh_worker.min.js (standalone minified Web Worker bundle: mesher + mesh_worker)
 *     - dist/assets/sfx/               (copied recursively from assets/sfx/ if present)
 *     - dist/functions/                (copied recursively from functions/ if present)
 *
 * Single-file mode (`node build.mjs --single-file`):
 *   Produces a self-contained offline bundle at `dist/standalone.html`.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateMcAssetsCss } from './tools/mc_assets.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_DIR = __dirname;
const SRC_DIR = path.join(PROJECT_DIR, 'src');
const SHELL_PATH = path.join(SRC_DIR, 'shell.html');
const DIST_DIR = path.join(PROJECT_DIR, 'dist');
const DIST_ASSETS_DIR = path.join(DIST_DIR, 'assets');
const DIST_HTML_OUT = path.join(DIST_DIR, 'index.html');
const DIST_CSS_OUT = path.join(DIST_ASSETS_DIR, 'style.min.css');
const DIST_JS_OUT = path.join(DIST_ASSETS_DIR, 'game.min.js');
const DIST_WORKER_OUT = path.join(DIST_ASSETS_DIR, 'mesh_worker.min.js');
const DIST_STANDALONE_OUT = path.join(DIST_DIR, 'standalone.html');

// Ordered module manifest: core v3 modules are required; v4 modules are auto-included when present.
const ORDERED_MODULES = [
  { name: 'registry.js', required: true },
  { name: 'graphics_presets.js', required: false },
  { name: 'perf_highfps.js', required: false },
  { name: 'world_modes.js', required: false },
  { name: 'noise.js', required: true },
  { name: 'worldgen.js', required: true },
  { name: 'worldgen_polish.js', required: false },
  { name: 'lighting.js', required: true },
  { name: 'fluids.js', required: true },
  { name: 'world.js', required: true },
  { name: 'block_physics.js', required: false },
  { name: 'fire.js', required: false },
  { name: 'blueprints.js', required: false },
  { name: 'mesher.js', required: true },
  { name: 'mesh_worker.js', required: false },
  { name: 'textures.js', required: true },
  { name: 'models.js', required: true },
  { name: 'atmosphere.js', required: false },
  { name: 'visual_polish.js', required: false },
  { name: 'renderer.js', required: true },
  { name: 'audio.js', required: true },
  { name: 'inventory.js', required: true },
  { name: 'advancements.js', required: true },
  { name: 'combat_ai.js', required: false },
  { name: 'entities.js', required: true },
  { name: 'combat_polish.js', required: false },
  { name: 'player.js', required: true },
  { name: 'interactions_polish.js', required: false },
  { name: 'input_polish.js', required: false },
  { name: 'storage.js', required: true },
  { name: 'mp_webrtc_fastpath.js', required: false },
  { name: 'multiplayer.js', required: true },
  { name: 'mp_coop_sync.js', required: false },
  { name: 'mp_entities_pvp.js', required: false },
  { name: 'messaging.js', required: false },
  { name: 'online_platform.js', required: false },
  { name: 'presence.js', required: false },
  { name: 'cloud_worlds.js', required: false },
  { name: 'realms.js', required: false },
  { name: 'snapshots.js', required: false },
  { name: 'replays.js', required: false },
  { name: 'worldmap.js', required: false },
  { name: 'voice.js', required: false },
  { name: 'skin_studio.js', required: false },
  { name: 'packs.js', required: false },
  { name: 'shop.js', required: false },
  { name: 'ui.js', required: true },
  { name: 'main.js', required: true },
];

const ALLOWED_XMLNS_URLS = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
]);

function countLines(text) {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function findLineNumber(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function findExternalUrls(text) {
  const hits = [];
  const urlRe = /https?:\/\/[^\s"'`<>)]+/gi;
  let match;
  while ((match = urlRe.exec(text)) !== null) {
    const url = match[0].replace(/[.,;]+$/, '');
    if (ALLOWED_XMLNS_URLS.has(url)) continue;
    hits.push({
      line: findLineNumber(text, match.index),
      value: url,
    });
  }
  return hits;
}

function stripScriptBlocks(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
}

// ===========================================================================
// Optional external minifier detection (esbuild / terser) + 100% syntax-safe
// built-in lexical JS & CSS minifiers
// ===========================================================================
function detectExternalMinifier() {
  for (const bin of ['esbuild', 'terser']) {
    try {
      execFileSync(bin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 2000 });
      return bin;
    } catch (_) {}
  }
  return null;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'case', 'throw', 'in', 'instanceof', 'typeof', 'void',
  'delete', 'new', 'do', 'else', 'yield', 'await', 'of',
]);

const CONDITION_PAREN_KEYWORDS = new Set(['if', 'for', 'while', 'with']);

function isIdentStart(ch) {
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c >= 128;
}

function isIdentPart(ch) {
  const c = ch.charCodeAt(0);
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c === 36 ||
    c >= 128
  );
}

// Punctuation where adjacent horizontal spaces can be safely stripped without
// creating merged operators (e.g. ++, --, //, /*, <!--) or breaking syntax.
const SAFE_COMPACT_PUNCT = new Set([
  '{', '}', '(', ')', '[', ']', ';', ',', ':', '?', '=', '&', '|', '^', '~', '*', '%', '<', '>', '!',
]);

function minifyJsBuiltin(source) {
  const len = source.length;
  const out = [];
  let i = 0;

  let canStartRegex = true;
  let lastWord = '';
  const parenStack = []; // true if '(' opened a condition for if/for/while/with
  const templateBraceStack = []; // nested '{' count inside each active template `${ ... }`

  let pendingSpace = false;
  let pendingNewline = false;
  let lastEmittedChar = '';

  function emitRaw(str) {
    if (!str) return;
    if (pendingNewline) {
      if (out.length > 0 && lastEmittedChar !== '\n') {
        out.push('\n');
        lastEmittedChar = '\n';
      }
      pendingNewline = false;
      pendingSpace = false;
    } else if (pendingSpace) {
      const nextCh = str[0];
      const prevCh = lastEmittedChar;
      if (prevCh && prevCh !== '\n') {
        let dropSpace = false;
        const prevSafe = SAFE_COMPACT_PUNCT.has(prevCh);
        const nextSafe = SAFE_COMPACT_PUNCT.has(nextCh);

        if (prevSafe || nextSafe) {
          // Guard against forming `<!--` or `-->` or merging `/` comments
          if (!(prevCh === '<' && nextCh === '!') && !(prevCh === '/' && (nextCh === '/' || nextCh === '*'))) {
            dropSpace = true;
          }
        } else if ((prevCh === '+' || prevCh === '-') && nextCh !== prevCh) {
          dropSpace = true;
        } else if ((nextCh === '+' || nextCh === '-') && prevCh !== nextCh && !isIdentPart(prevCh)) {
          dropSpace = true;
        }
        if (!dropSpace) {
          out.push(' ');
          lastEmittedChar = ' ';
        }
      }
      pendingSpace = false;
    }
    out.push(str);
    lastEmittedChar = str[str.length - 1];
  }

  function consumeTemplateTail() {
    let chunk = '';
    while (i < len) {
      const ch = source[i];
      if (ch === '\\' && i + 1 < len) {
        chunk += ch + source[i + 1];
        i += 2;
        continue;
      }
      if (ch === '`') {
        chunk += '`';
        i++;
        out.push(chunk);
        lastEmittedChar = '`';
        canStartRegex = false;
        lastWord = '';
        return;
      }
      if (ch === '$' && i + 1 < len && source[i + 1] === '{') {
        chunk += '${';
        i += 2;
        out.push(chunk);
        lastEmittedChar = '{';
        templateBraceStack.push(0);
        canStartRegex = true;
        lastWord = '';
        return;
      }
      chunk += ch;
      i++;
    }
    if (chunk) {
      out.push(chunk);
      lastEmittedChar = chunk[chunk.length - 1];
    }
  }

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      pendingSpace = true;
      i++;
      continue;
    }
    if (ch === '\n') {
      pendingNewline = true;
      pendingSpace = false;
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && i + 1 < len && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && i + 1 < len && source[i + 1] === '*') {
      i += 2;
      let sawNl = false;
      while (i < len) {
        if (source[i] === '\n') sawNl = true;
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          i += 2;
          break;
        }
        i++;
      }
      if (sawNl) pendingNewline = true;
      else pendingSpace = true;
      continue;
    }

    // String literals
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      let str = quote;
      i++;
      while (i < len) {
        const sc = source[i];
        if (sc === '\\' && i + 1 < len) {
          str += sc + source[i + 1];
          i += 2;
          continue;
        }
        str += sc;
        i++;
        if (sc === quote) break;
      }
      emitRaw(str);
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    // Template literal start
    if (ch === '`') {
      emitRaw('`');
      i++;
      consumeTemplateTail();
      continue;
    }

    // Regex literal vs division operator
    if (ch === '/' && canStartRegex) {
      let re = '/';
      i++;
      let inClass = false;
      while (i < len) {
        const rc = source[i];
        if (rc === '\\' && i + 1 < len) {
          re += rc + source[i + 1];
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        re += rc;
        i++;
        if (rc === '/' && !inClass) break;
      }
      while (i < len && /[a-zA-Z]/.test(source[i])) {
        re += source[i++];
      }
      emitRaw(re);
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    // Identifiers / keywords
    if (isIdentStart(ch)) {
      let start = i;
      i++;
      while (i < len && isIdentPart(source[i])) i++;
      const word = source.slice(start, i);
      emitRaw(word);
      canStartRegex = REGEX_PRECEDING_KEYWORDS.has(word);
      lastWord = word;
      continue;
    }

    // Numbers
    if (ch >= '0' && ch <= '9') {
      let start = i;
      i++;
      while (i < len) {
        const nc = source[i];
        if (isIdentPart(nc) || nc === '.') {
          i++;
        } else if ((nc === '+' || nc === '-') && (source[i - 1] === 'e' || source[i - 1] === 'E')) {
          i++;
        } else {
          break;
        }
      }
      emitRaw(source.slice(start, i));
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    // Template `${ ... }` brace tracking
    if (ch === '{') {
      if (templateBraceStack.length > 0) {
        templateBraceStack[templateBraceStack.length - 1]++;
      }
      emitRaw('{');
      i++;
      canStartRegex = true;
      lastWord = '';
      continue;
    }
    if (ch === '}') {
      if (templateBraceStack.length > 0) {
        if (templateBraceStack[templateBraceStack.length - 1] === 0) {
          templateBraceStack.pop();
          emitRaw('}');
          i++;
          consumeTemplateTail();
          continue;
        }
        templateBraceStack[templateBraceStack.length - 1]--;
      }
      emitRaw('}');
      i++;
      canStartRegex = true;
      lastWord = '';
      continue;
    }

    // Parentheses tracking for `if (...) /regex/`
    if (ch === '(') {
      parenStack.push(CONDITION_PAREN_KEYWORDS.has(lastWord));
      emitRaw('(');
      i++;
      canStartRegex = true;
      lastWord = '';
      continue;
    }
    if (ch === ')') {
      const wasCond = parenStack.length > 0 ? parenStack.pop() : false;
      emitRaw(')');
      i++;
      canStartRegex = wasCond;
      lastWord = '';
      continue;
    }

    // Increment / decrement operators (cannot precede regex)
    if ((ch === '+' || ch === '-') && i + 1 < len && source[i + 1] === ch) {
      emitRaw(ch + ch);
      i += 2;
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    // Multi-char operators that allow regex after them (=>, ===, !==, ==, !=, <=, >=, &&, ||, ??, +=, -=, etc.)
    if (ch === ']' || ch === '.') {
      emitRaw(ch);
      i++;
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    emitRaw(ch);
    i++;
    canStartRegex = true;
    lastWord = '';
  }

  return out.join('').trim() + '\n';
}

function minifyJs(source, externalTool) {
  if (externalTool === 'esbuild') {
    return execFileSync('esbuild', ['--loader=js', '--minify'], {
      input: source,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  }
  if (externalTool === 'terser') {
    return execFileSync('terser', ['--compress', '--mangle'], {
      input: source,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  }
  return minifyJsBuiltin(source);
}

// 100% syntax-safe CSS minifier (preserves strings, url(), and calc() +/- spacing)
function minifyCss(css) {
  const len = css.length;
  const out = [];
  let i = 0;
  let pendingSpace = false;
  let braceDepth = 0;
  let parenDepth = 0;

  function lastChar() {
    if (out.length === 0) return '';
    const s = out[out.length - 1];
    return s[s.length - 1];
  }

  function flushSpaceIfNeeded(nextCh) {
    if (!pendingSpace) return;
    pendingSpace = false;
    const prev = lastChar();
    if (!prev) return;
    // Always preserve spaces around + and - inside parens (e.g. calc(100% - 1px))
    if (parenDepth > 0 && (prev === '+' || prev === '-' || nextCh === '+' || nextCh === '-')) {
      out.push(' ');
      return;
    }
    if (prev === '{' || prev === '}' || prev === ';' || prev === ',' || prev === '(' || prev === '>') return;
    if (nextCh === '{' || nextCh === '}' || nextCh === ';' || nextCh === ',' || nextCh === ')' || nextCh === '>') return;
    if (braceDepth > 0 && prev === ':') return;
    out.push(' ');
  }

  while (i < len) {
    const ch = css[i];

    // Block comment
    if (ch === '/' && i + 1 < len && css[i + 1] === '*') {
      i += 2;
      while (i < len && !(css[i] === '*' && i + 1 < len && css[i + 1] === '/')) i++;
      i += 2;
      pendingSpace = true;
      continue;
    }

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f') {
      pendingSpace = true;
      i++;
      continue;
    }

    // Quoted strings
    if (ch === '\'' || ch === '"') {
      flushSpaceIfNeeded(ch);
      const q = ch;
      let str = q;
      i++;
      while (i < len) {
        const sc = css[i];
        if (sc === '\\' && i + 1 < len) {
          str += sc + css[i + 1];
          i += 2;
          continue;
        }
        str += sc;
        i++;
        if (sc === q) break;
      }
      out.push(str);
      continue;
    }

    if (ch === '}') {
      pendingSpace = false;
      // Strip redundant trailing semicolon before }
      if (lastChar() === ';') {
        const last = out.pop();
        if (last.length > 1) out.push(last.slice(0, -1));
      }
      if (braceDepth > 0) braceDepth--;
      out.push('}');
      i++;
      continue;
    }

    flushSpaceIfNeeded(ch);
    if (ch === '{') braceDepth++;
    else if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    out.push(ch);
    i++;
  }

  return out.join('').trim() + '\n';
}

function minifyHtmlShell(html) {
  return html
    .replace(/<!--(?!\s*__[A-Z_]+__\s*-->)[\s\S]*?-->/g, '')
    .replace(/^[ \t]+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim() + '\n';
}

// ===========================================================================
// Validation helpers
// ===========================================================================
function checkJsSyntax(filePath, relName, errors) {
  try {
    execFileSync(process.execPath, ['--check', filePath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const stderr = (err && err.stderr) ? String(err.stderr).trim() : String(err);
    errors.push(`${relName}: syntax check failed (node --check)\n${stderr}`);
  }
}

function validateJsSource(source, relName, errors, checkCloseScript = true) {
  if (checkCloseScript) {
    const closeScriptRe = /<\/script/gi;
    let match;
    while ((match = closeScriptRe.exec(source)) !== null) {
      errors.push(`${relName}:${findLineNumber(source, match.index)}: stray closing script tag`);
    }
  }

  const urlHits = findExternalUrls(source);
  for (const hit of urlHits) {
    errors.push(`${relName}:${hit.line}: forbidden external URL "${hit.value}"`);
  }

  const linkTagRe = /<link\b/gi;
  let match;
  while ((match = linkTagRe.exec(source)) !== null) {
    errors.push(`${relName}:${findLineNumber(source, match.index)}: forbidden <link> reference`);
  }
}

function validateHtmlOutput(html, label, allowLocalAssets, errors) {
  const urlHits = findExternalUrls(html);
  for (const hit of urlHits) {
    errors.push(`${label}:${hit.line}: forbidden external URL "${hit.value}"`);
  }

  const nonScriptHtml = stripScriptBlocks(html);
  const linkRe = /<link\b[^>]*>/gi;
  let match;
  while ((match = linkRe.exec(nonScriptHtml)) !== null) {
    const tag = match[0];
    const isInlineDataIcon =
      /\brel\s*=\s*(?:"(?:shortcut\s+)?icon"|'(?:shortcut\s+)?icon')/i.test(tag) &&
      /\bhref\s*=\s*(?:"data:[^"]*"|'data:[^']*')/i.test(tag);
    const isLocalStyle =
      allowLocalAssets &&
      /\brel\s*=\s*(?:"stylesheet"|'stylesheet')/i.test(tag) &&
      /\bhref\s*=\s*(?:"\.\/assets\/style\.min\.css"|'\.\/assets\/style\.min\.css')/i.test(tag);
    if (!isInlineDataIcon && !isLocalStyle) {
      errors.push(`${label}:${findLineNumber(nonScriptHtml, match.index)}: forbidden <link> tag "${tag}"`);
    }
  }

  const srcRe = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  while ((match = srcRe.exec(nonScriptHtml)) !== null) {
    const val = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!val.startsWith('data:')) {
      errors.push(`${label}: forbidden external/file src="${val}"`);
    }
  }

  const scriptSrcRe = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  while ((match = scriptSrcRe.exec(html)) !== null) {
    const val = (match[1] ?? match[2] ?? '').trim();
    if (!allowLocalAssets || val !== './assets/game.min.js') {
      errors.push(`${label}: forbidden script src="${val}"`);
    }
  }

  const protoRelHrefRe = /\bhref\s*=\s*(?:"(\/\/[^"]*)"|'(\/\/[^']*)')/gi;
  while ((match = protoRelHrefRe.exec(nonScriptHtml)) !== null) {
    const val = match[1] ?? match[2] ?? '';
    errors.push(`${label}: forbidden protocol-relative href="${val}"`);
  }

  const cssUrlRe = /url\(\s*["']?\s*(?:https?:|\/\/)[^)"']*["']?\s*\)/gi;
  while ((match = cssUrlRe.exec(nonScriptHtml)) !== null) {
    errors.push(`${label}: forbidden external CSS ${match[0]}`);
  }
}

// ===========================================================================
// Module resolution & Shell HTML transforms
// ===========================================================================
function resolveModuleList(errors) {
  const knownNames = new Set(ORDERED_MODULES.map((m) => m.name));
  const extraFiles = [];

  if (fs.existsSync(SRC_DIR)) {
    for (const entry of fs.readdirSync(SRC_DIR).sort()) {
      if (!entry.endsWith('.js')) continue;
      if (entry.startsWith('.') || entry.startsWith('_')) continue;
      if (!knownNames.has(entry)) extraFiles.push(entry);
    }
  }

  const resolved = [];
  const skippedOptional = [];

  for (const spec of ORDERED_MODULES) {
    // Auto-insert any additional undiscovered v4 .js files right before ui.js
    if (spec.name === 'ui.js' && extraFiles.length > 0) {
      for (const extra of extraFiles) {
        resolved.push({ name: extra, required: false, autoDiscovered: true });
      }
    }
    const filePath = path.join(SRC_DIR, spec.name);
    if (!fs.existsSync(filePath)) {
      if (spec.required) {
        errors.push(`Missing required source module: src/${spec.name}`);
      } else {
        skippedOptional.push(spec.name);
      }
      continue;
    }
    resolved.push({ name: spec.name, required: spec.required, autoDiscovered: false });
  }

  return { resolved, skippedOptional };
}

function extractInlineStyles(shellHtml) {
  const styles = [];
  let firstReplaced = false;
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;

  const htmlWithPlaceholder = shellHtml
    .replace(/<!--\s*__STYLES__\s*-->\s*/gi, '')
    .replace(styleRe, (_, cssBody) => {
      styles.push(cssBody);
      if (!firstReplaced) {
        firstReplaced = true;
        return '<!--__STYLE_SLOT__-->';
      }
      return '';
    });

  return {
    cssRaw: styles.join('\n'),
    htmlWithPlaceholder,
  };
}

function replaceScriptSlot(html, replacement) {
  const wrappedCommentMarker = /<script\b[^>]*>\s*\/\*\s*__SCRIPTS__\s*\*\/\s*<\/script>/i;
  if (wrappedCommentMarker.test(html)) {
    return html.replace(wrappedCommentMarker, () => replacement);
  }
  const htmlMarker = /<!--\s*(?:__SCRIPTS__|SCRIPTS|INJECT_SCRIPTS)\s*-->/i;
  if (htmlMarker.test(html)) {
    return html.replace(htmlMarker, () => replacement);
  }
  const bodyCloseIdx = html.search(/<\/body>/i);
  if (bodyCloseIdx === -1) {
    throw new Error('src/shell.html does not contain <!--__SCRIPTS__--> or </body>');
  }
  return html.slice(0, bodyCloseIdx) + `${replacement}\n` + html.slice(bodyCloseIdx);
}

function copyDirIfExists(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return { copied: false, files: 0 };
  fs.mkdirSync(dstDir, { recursive: true });

  let files = 0;
  function syncTree(src, dst) {
    for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
      const sPath = path.join(src, ent.name);
      const dPath = path.join(dst, ent.name);
      if (ent.isDirectory()) {
        fs.mkdirSync(dPath, { recursive: true });
        syncTree(sPath, dPath);
      } else {
        files++;
        const sStat = fs.statSync(sPath);
        let needsCopy = true;
        if (fs.existsSync(dPath)) {
          const dStat = fs.statSync(dPath);
          if (dStat.size === sStat.size && dStat.mtimeMs >= sStat.mtimeMs) {
            needsCopy = false;
          }
        }
        if (needsCopy) {
          fs.copyFileSync(sPath, dPath);
        }
      }
    }
  }
  syncTree(srcDir, dstDir);
  return { copied: true, files };
}

function buildWorkerBundleSource(modulesByName, externalTool) {
  const parts = [
    'var window=typeof window!=="undefined"?window:self;window.MC=window.MC||{};',
  ];
  // Bundle src/mesher.js before src/mesh_worker.js so the worker runs the exact 100% full mesher
  if (modulesByName.has('mesher.js')) {
    parts.push(minifyJs(modulesByName.get('mesher.js').code, externalTool));
  }
  if (modulesByName.has('mesh_worker.js')) {
    parts.push(minifyJs(modulesByName.get('mesh_worker.js').code, externalTool));
  }
  return parts.join('\n');
}

// ===========================================================================
// Main build entry
// ===========================================================================
function main() {
  const args = new Set(process.argv.slice(2));
  const singleFile = args.has('--single-file');
  const errors = [];

  if (!fs.existsSync(SHELL_PATH)) {
    errors.push(`Missing shell template: ${SHELL_PATH}`);
  }

  const { resolved, skippedOptional } = resolveModuleList(errors);
  const modules = [];
  const modulesByName = new Map();

  for (const spec of resolved) {
    const filePath = path.join(SRC_DIR, spec.name);
    const relName = `src/${spec.name}`;
    checkJsSyntax(filePath, relName, errors);
    const code = fs.readFileSync(filePath, 'utf8');
    validateJsSource(code, relName, errors, singleFile);
    const mod = {
      name: spec.name,
      relName,
      code,
      lines: countLines(code),
      bytes: Buffer.byteLength(code, 'utf8'),
      autoDiscovered: spec.autoDiscovered,
    };
    modules.push(mod);
    modulesByName.set(spec.name, mod);
  }

  if (errors.length > 0) {
    console.error('Build failed source validation:\n');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  const externalMinifier = detectExternalMinifier();
  const minifierLabel = externalMinifier || 'builtin-lexical-safe';

  const shellHtmlRaw = fs.readFileSync(SHELL_PATH, 'utf8');
  const { cssRaw: shellCssRaw, htmlWithPlaceholder } = extractInlineStyles(shellHtmlRaw);
  const cssRaw = `${generateMcAssetsCss()}\n${shellCssRaw}`;
  const cssMin = minifyCss(cssRaw);

  const rawJsConcat = modules
    .map((m) => `${m.code.replace(/\s+$/, '')};`)
    .join('\n');
  const gameJsMin = minifyJs(rawJsConcat, externalMinifier);

  fs.mkdirSync(DIST_DIR, { recursive: true });

  if (singleFile) {
    // Verify minified JS syntax via temporary file with `node --check`
    const tmpJs = path.join(os.tmpdir(), `openvoxel-standalone-check-${process.pid}.js`);
    fs.writeFileSync(tmpJs, gameJsMin, 'utf8');
    try {
      checkJsSyntax(tmpJs, 'dist/standalone.html (inline JS)', errors);
    } finally {
      try { fs.unlinkSync(tmpJs); } catch (_) {}
    }

    let standaloneHtml = htmlWithPlaceholder.replace(
      '<!--__STYLE_SLOT__-->',
      () => `<style>\n${cssMin}</style>`
    );
    standaloneHtml = replaceScriptSlot(standaloneHtml, `<script>\n${gameJsMin}</script>`);
    validateHtmlOutput(standaloneHtml, 'dist/standalone.html', false, errors);

    if (errors.length > 0) {
      console.error('Single-file build failed post-build validation:\n');
      for (const err of errors) console.error(`  - ${err}`);
      process.exit(1);
    }

    fs.writeFileSync(DIST_STANDALONE_OUT, standaloneHtml, 'utf8');

    const totalBytes = Buffer.byteLength(standaloneHtml, 'utf8');
    console.log('OpenVoxel v4 single-file build succeeded.\n');
    console.log(`Minifier:        ${minifierLabel}`);
    console.log(`Modules loaded:  ${modules.length}`);
    if (skippedOptional.length > 0) {
      console.log(`Optional skipped: ${skippedOptional.join(', ')}`);
    }
    console.log(`CSS minified:    ${formatBytes(Buffer.byteLength(cssRaw, 'utf8'))} -> ${formatBytes(Buffer.byteLength(cssMin, 'utf8'))}`);
    console.log(`JS minified:     ${formatBytes(Buffer.byteLength(rawJsConcat, 'utf8'))} -> ${formatBytes(Buffer.byteLength(gameJsMin, 'utf8'))}`);
    console.log(`Written:         ${DIST_STANDALONE_OUT} (${formatBytes(totalBytes)})`);
    return;
  }

  // Multi-file production build
  fs.mkdirSync(DIST_ASSETS_DIR, { recursive: true });

  fs.writeFileSync(DIST_CSS_OUT, cssMin, 'utf8');
  fs.writeFileSync(DIST_JS_OUT, gameJsMin, 'utf8');
  checkJsSyntax(DIST_JS_OUT, 'dist/assets/game.min.js', errors);

  let workerBytes = 0;
  let workerWritten = false;
  if (modulesByName.has('mesh_worker.js')) {
    const workerMin = buildWorkerBundleSource(modulesByName, externalMinifier);
    fs.writeFileSync(DIST_WORKER_OUT, workerMin, 'utf8');
    checkJsSyntax(DIST_WORKER_OUT, 'dist/assets/mesh_worker.min.js', errors);
    workerBytes = Buffer.byteLength(workerMin, 'utf8');
    workerWritten = true;
  }

  const CSP_META_TAG = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; font-src \'self\' data:; media-src \'self\' blob:; connect-src \'self\'; worker-src \'self\' blob:; object-src \'none\'; base-uri \'none\'">';
  let indexHtml = htmlWithPlaceholder.replace(
    '<meta charset="UTF-8">',
    () => '<meta charset="UTF-8">\n' + CSP_META_TAG
  ).replace(
    '<!--__STYLE_SLOT__-->',
    () => '<link rel="stylesheet" href="./assets/style.min.css">'
  );
  indexHtml = replaceScriptSlot(indexHtml, '<script src="./assets/game.min.js"></script>');
  indexHtml = minifyHtmlShell(indexHtml);

  validateHtmlOutput(indexHtml, 'dist/index.html', true, errors);

  if (errors.length > 0) {
    console.error('Multi-file build failed post-build validation:\n');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  fs.writeFileSync(DIST_HTML_OUT, indexHtml, 'utf8');

  const sfxCopy = copyDirIfExists(
    path.join(PROJECT_DIR, 'assets', 'sfx'),
    path.join(DIST_ASSETS_DIR, 'sfx')
  );
  const fnCopy = copyDirIfExists(
    path.join(PROJECT_DIR, 'functions'),
    path.join(DIST_DIR, 'functions')
  );

  // Copy Spacefast deployment config (sf.jsonc) and Live Web World Map portal (map.html)
  const sfConfigSrc = path.join(PROJECT_DIR, 'sf.jsonc');
  let sfConfigCopied = false;
  if (fs.existsSync(sfConfigSrc)) {
    fs.copyFileSync(sfConfigSrc, path.join(DIST_DIR, 'sf.jsonc'));
    sfConfigCopied = true;
  }
  const mapHtmlSrc = path.join(PROJECT_DIR, 'map.html');
  let mapHtmlCopied = false;
  if (fs.existsSync(mapHtmlSrc)) {
    fs.copyFileSync(mapHtmlSrc, path.join(DIST_DIR, 'map.html'));
    mapHtmlCopied = true;
  }

  const htmlBytes = Buffer.byteLength(indexHtml, 'utf8');
  const cssRawBytes = Buffer.byteLength(cssRaw, 'utf8');
  const cssMinBytes = Buffer.byteLength(cssMin, 'utf8');
  const jsRawBytes = Buffer.byteLength(rawJsConcat, 'utf8');
  const jsMinBytes = Buffer.byteLength(gameJsMin, 'utf8');
  const totalBytes = htmlBytes + cssMinBytes + jsMinBytes + workerBytes;

  console.log('OpenVoxel v4 multi-file build succeeded.\n');
  console.log(`Minifier:        ${minifierLabel}`);
  console.log('Modules (in load order):');
  for (const mod of modules) {
    const tag = mod.autoDiscovered ? ' [auto]' : '';
    const padded = (mod.relName + tag).padEnd(28);
    const lineCol = `${String(mod.lines).padStart(5)} lines`;
    const sizeCol = formatBytes(mod.bytes).padStart(9);
    console.log(`  ${padded} ${lineCol}  ${sizeCol}`);
  }
  if (skippedOptional.length > 0) {
    console.log(`\nOptional v4 modules not yet present (skipped): ${skippedOptional.join(', ')}`);
  }
  console.log('\nOutput artifacts:');
  console.log(`  dist/index.html                ${formatBytes(htmlBytes).padStart(9)}`);
  console.log(`  dist/assets/style.min.css      ${formatBytes(cssMinBytes).padStart(9)}  (raw ${formatBytes(cssRawBytes)})`);
  console.log(`  dist/assets/game.min.js        ${formatBytes(jsMinBytes).padStart(9)}  (raw ${formatBytes(jsRawBytes)})`);
  if (workerWritten) {
    console.log(`  dist/assets/mesh_worker.min.js ${formatBytes(workerBytes).padStart(9)}`);
  }
  console.log(`  Total core bundle:             ${formatBytes(totalBytes).padStart(9)}`);
  if (sfxCopy.copied) console.log(`  Copied assets/sfx/ -> dist/assets/sfx/ (${sfxCopy.files} files)`);
  if (fnCopy.copied) console.log(`  Copied functions/ -> dist/functions/ (${fnCopy.files} files)`);
  if (sfConfigCopied) console.log(`  Copied sf.jsonc -> dist/sf.jsonc`);
  if (mapHtmlCopied) console.log(`  Copied map.html -> dist/map.html`);
  console.log('\nValidations:     node --check OK (src + game.min.js + mesh_worker.min.js) | zero external URLs OK');
}

main();
