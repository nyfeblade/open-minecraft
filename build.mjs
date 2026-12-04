#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_DIR = __dirname;
const SRC_DIR = path.join(PROJECT_DIR, 'src');
const SHELL_PATH = path.join(SRC_DIR, 'shell.html');
const DIST_DIR = path.join(PROJECT_DIR, 'dist');
const DIST_OUT = path.join(DIST_DIR, 'index.html');
const DOCS_OUT = path.resolve(PROJECT_DIR, '..', 'index.html');

// Exact 18-module load order from internal/revamp-v3-wave2.md
const JS_FILES = [
  'registry.js',
  'noise.js',
  'worldgen.js',
  'lighting.js',
  'world.js',
  'mesher.js',
  'textures.js',
  'models.js',
  'renderer.js',
  'audio.js',
  'inventory.js',
  'advancements.js',
  'entities.js',
  'player.js',
  'storage.js',
  'multiplayer.js',
  'ui.js',
  'main.js',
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
  return `${(bytes / 1024).toFixed(1)} KB`;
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

function validateHtmlFragment(html, label, errors) {
  const urlHits = findExternalUrls(html);
  for (const hit of urlHits) {
    errors.push(`${label}:${hit.line}: forbidden external URL "${hit.value}"`);
  }

  const linkRe = /<link\b[^>]*>/gi;
  let match;
  while ((match = linkRe.exec(html)) !== null) {
    const tag = match[0];
    const isInlineDataIcon =
      /\brel\s*=\s*(?:"(?:shortcut\s+)?icon"|'(?:shortcut\s+)?icon')/i.test(tag) &&
      /\bhref\s*=\s*(?:"data:[^"]*"|'data:[^']*')/i.test(tag);
    if (!isInlineDataIcon) {
      errors.push(`${label}:${findLineNumber(html, match.index)}: forbidden <link> tag "${tag}"`);
    }
  }

  // Inspect HTML markup outside inline <script> bodies for external src= or protocol-relative URLs
  const nonScriptHtml = stripScriptBlocks(html);

  const srcRe = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  while ((match = srcRe.exec(nonScriptHtml)) !== null) {
    const val = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!val.startsWith('data:')) {
      errors.push(`${label}: forbidden external/file src="${val}"`);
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

function validateJsSource(source, relName, errors) {
  const closeScriptRe = /<\/script/gi;
  let match;
  while ((match = closeScriptRe.exec(source)) !== null) {
    errors.push(`${relName}:${findLineNumber(source, match.index)}: stray closing script tag`);
  }

  const urlHits = findExternalUrls(source);
  for (const hit of urlHits) {
    errors.push(`${relName}:${hit.line}: forbidden external URL "${hit.value}"`);
  }

  const linkTagRe = /<link\b/gi;
  while ((match = linkTagRe.exec(source)) !== null) {
    errors.push(`${relName}:${findLineNumber(source, match.index)}: forbidden <link> reference`);
  }
}

function buildInlineScripts(modules) {
  return modules
    .map(({ name, code }) => {
      const trimmed = code.replace(/\s+$/, '');
      return `<script data-module="src/${name}">\n${trimmed}\n</script>`;
    })
    .join('\n');
}

function buildConcatenatedJs(modules) {
  return modules
    .map(({ name, code }) => `/* === src/${name} === */\n${code.replace(/\s+$/, '')}`)
    .join('\n\n');
}

function injectScripts(shellHtml, modules) {
  const inlineScripts = buildInlineScripts(modules);
  const concatJs = buildConcatenatedJs(modules);

  // 1. Combined placeholder wrapped in <script>/*__SCRIPTS__*/</script>
  const wrappedCommentMarker = /<script\b[^>]*>\s*\/\*\s*__SCRIPTS__\s*\*\/\s*<\/script>/i;
  if (wrappedCommentMarker.test(shellHtml)) {
    return shellHtml.replace(wrappedCommentMarker, () => inlineScripts);
  }

  // 2. HTML comment placeholder <!-- __SCRIPTS__ --> or <!-- SCRIPTS -->
  const htmlMarker = /<!--\s*(?:__SCRIPTS__|SCRIPTS|INJECT_SCRIPTS)\s*-->/i;
  if (htmlMarker.test(shellHtml)) {
    return shellHtml.replace(htmlMarker, () => inlineScripts);
  }

  // 3. Raw JS placeholder /*__SCRIPTS__*/
  const rawJsMarker = /\/\*\s*__SCRIPTS__\s*\*\//i;
  if (rawJsMarker.test(shellHtml)) {
    return shellHtml.replace(rawJsMarker, () => concatJs);
  }

  // 4. Individual per-module placeholders (/*__REGISTRY_JS__*/ or <!-- __REGISTRY_JS__ -->)
  const firstToken = 'REGISTRY_JS';
  if (shellHtml.includes(`__${firstToken}__`)) {
    let out = shellHtml;
    for (const mod of modules) {
      const token = `__${mod.name.replace(/\./g, '_').toUpperCase()}__`;
      const wrappedRe = new RegExp(`<script\\b[^>]*>\\s*\\/\\*\\s*${token}\\s*\\*\\/\\s*<\\/script>`, 'i');
      const htmlRe = new RegExp(`<!--\\s*${token}\\s*-->`, 'i');
      const rawRe = new RegExp(`\\/\\*\\s*${token}\\s*\\*\\/`, 'i');
      const tag = `<script data-module="src/${mod.name}">\n${mod.code.replace(/\s+$/, '')}\n</script>`;
      if (wrappedRe.test(out)) {
        out = out.replace(wrappedRe, () => tag);
      } else if (htmlRe.test(out)) {
        out = out.replace(htmlRe, () => tag);
      } else if (rawRe.test(out)) {
        out = out.replace(rawRe, () => mod.code.replace(/\s+$/, ''));
      } else {
        throw new Error(`src/shell.html uses per-module placeholders but is missing ${token}`);
      }
    }
    return out;
  }

  // 5. Dev-mode <script src="...registry.js"></script> tags referencing the src/*.js modules
  const moduleNamesPattern = JS_FILES.map((f) => f.replace(/\./g, '\\.')).join('|');
  const devScriptRe = new RegExp(
    `[ \\t]*<script\\b[^>]*\\bsrc\\s*=\\s*["'](?:\\.\\/|src\\/|\\.\\/src\\/)?(?:${moduleNamesPattern})["'][^>]*>\\s*<\\/script>[ \\t]*\\r?\\n?`,
    'gi'
  );
  if (devScriptRe.test(shellHtml)) {
    let inserted = false;
    return shellHtml.replace(devScriptRe, () => {
      if (!inserted) {
        inserted = true;
        return `${inlineScripts}\n`;
      }
      return '';
    });
  }

  // 6. Fallback: inject right before closing </body>
  const bodyCloseIdx = shellHtml.search(/<\/body>/i);
  if (bodyCloseIdx === -1) {
    throw new Error('src/shell.html does not contain a script placeholder or </body> tag');
  }
  return (
    shellHtml.slice(0, bodyCloseIdx) +
    `${inlineScripts}\n` +
    shellHtml.slice(bodyCloseIdx)
  );
}

function main() {
  const errors = [];

  if (!fs.existsSync(SHELL_PATH)) {
    errors.push(`Missing shell template: ${SHELL_PATH}`);
  }

  const modules = [];
  for (const name of JS_FILES) {
    const filePath = path.join(SRC_DIR, name);
    const relName = `src/${name}`;
    if (!fs.existsSync(filePath)) {
      errors.push(`Missing source module: ${relName}`);
      continue;
    }
    checkJsSyntax(filePath, relName, errors);
    const code = fs.readFileSync(filePath, 'utf8');
    validateJsSource(code, relName, errors);
    modules.push({
      name,
      relName,
      code,
      lines: countLines(code),
      bytes: Buffer.byteLength(code, 'utf8'),
    });
  }

  if (errors.length > 0) {
    console.error('Build failed validation:\n');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const shellHtml = fs.readFileSync(SHELL_PATH, 'utf8');
  let bundledHtml;
  try {
    bundledHtml = injectScripts(shellHtml, modules);
  } catch (err) {
    console.error(`Build failed: ${err.message}`);
    process.exit(1);
  }

  validateHtmlFragment(bundledHtml, 'bundle', errors);

  // Confirm zero <script src=...> tags remain in the final bundle
  const remainingScriptSrc = bundledHtml.match(/<script\b[^>]*\bsrc\s*=/gi);
  if (remainingScriptSrc) {
    errors.push(`bundle: found remaining external script tag(s): ${remainingScriptSrc.join(', ')}`);
  }

  if (errors.length > 0) {
    console.error('Bundle failed post-build validation:\n');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(DIST_OUT, bundledHtml, 'utf8');
  fs.mkdirSync(path.dirname(DOCS_OUT), { recursive: true });
  fs.copyFileSync(DIST_OUT, DOCS_OUT);

  const totalBytes = Buffer.byteLength(bundledHtml, 'utf8');
  const totalLines = countLines(bundledHtml);

  console.log('OpenVoxel v3 build succeeded.\n');
  console.log('Modules (in load order):');
  for (const mod of modules) {
    const padded = mod.relName.padEnd(20);
    const lineCol = `${String(mod.lines).padStart(5)} lines`;
    const sizeCol = formatBytes(mod.bytes).padStart(9);
    console.log(`  ${padded} ${lineCol}  ${sizeCol}`);
  }
  console.log('');
  console.log(`Shell template:  ${countLines(shellHtml)} lines  (${formatBytes(Buffer.byteLength(shellHtml, 'utf8'))})`);
  console.log(`Final bundle:    ${totalLines} lines  (${formatBytes(totalBytes)}, ${totalBytes} bytes)`);
  console.log('Validations:     node --check OK | no </script> OK | zero external URLs/<link>/src OK');
  console.log(`Written:         ${DIST_OUT}`);
  console.log(`Copied to:       ${DOCS_OUT}`);
}

main();
