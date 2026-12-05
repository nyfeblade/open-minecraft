// Spacefast Function: /api/messages
// Persistent cross-session direct messaging between ANY players (friends or non-friends),
// player search, per-user block lists, rate limiting, and server-side profanity/safety filtering
// backed by env.DB (MySQL).

const SESSION_COOKIE_NAME = 'ov_session';
const ONLINE_WINDOW_MS = 90 * 1000;
const MAX_MESSAGE_LENGTH = 280;
const MAX_BODY_BYTES = 32768; // 32 KB
const RATE_LIMIT_WINDOW_MS = 10 * 1000;
const RATE_LIMIT_MAX_IN_WINDOW = 8;
const MAX_RATE_BUCKETS = 2000;

const PRODUCTION_ALLOWED_ORIGINS = new Set([
  'https://openvoxel.space.fast'
]);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), payment=(), microphone=(self)',
  'Cache-Control': 'no-store'
};

const initializedDbs = new WeakSet();
const memoryRateBuckets = new Map();

// ---------------------------------------------------------------------------
// Server-Side Profanity & Safety Filter (mirrors MC.ChatFilter in src/messaging.js)
// ---------------------------------------------------------------------------

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

// Cyrillic / Greek visual homoglyphs folded to ASCII Latin before moderation checks
const HOMOGLYPH_MAP = {
  '\u0430': 'a', '\u0410': 'a', // Cyrillic а/А
  '\u0435': 'e', '\u0415': 'e', // Cyrillic е/Е
  '\u0456': 'i', '\u0406': 'i', // Cyrillic і/І
  '\u043E': 'o', '\u041E': 'o', // Cyrillic о/О
  '\u0440': 'p', '\u0420': 'p', // Cyrillic р/Р
  '\u0441': 'c', '\u0421': 'c', // Cyrillic с/С
  '\u0443': 'y', '\u0423': 'y', // Cyrillic у/У
  '\u0445': 'x', '\u0425': 'x', // Cyrillic х/Х
  '\u043A': 'k', '\u041A': 'k', // Cyrillic к/К
  '\u043C': 'm', '\u041C': 'm', // Cyrillic м/М
  '\u043D': 'h', '\u041D': 'h', // Cyrillic н/Н
  '\u0442': 't', '\u0422': 't', // Cyrillic т/Т
  '\u0455': 's', '\u0405': 's', // Cyrillic ѕ/Ѕ
  '\u0458': 'j', '\u0408': 'j', // Cyrillic ј/Ј
  '\u03B1': 'a', '\u0391': 'a', // Greek α/Α
  '\u03B5': 'e', '\u0395': 'e', // Greek ε/Ε
  '\u03B9': 'i', '\u0399': 'i', // Greek ι/Ι
  '\u03BF': 'o', '\u039F': 'o', // Greek ο/Ο
  '\u03C1': 'p', '\u03A1': 'p', // Greek ρ/Ρ
  '\u03BA': 'k', '\u039A': 'k', // Greek κ/Κ
  '\u03BD': 'v', '\u039D': 'n', // Greek ν/Ν
  '\u03C4': 't', '\u03A4': 't', // Greek τ/Τ
  '\u03C5': 'u', '\u03A5': 'y', // Greek υ/Υ
  '\u03C7': 'x', '\u03A7': 'x'  // Greek χ/Χ
};

const LEET_MAP = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  '$': 's',
  '7': 't',
  '+': 't',
  '8': 'b',
  '9': 'g',
  '(': 'c',
  '<': 'c'
};

const SAFE_WORDS = new Set([
  'grass', 'grassy', 'glass', 'glassy', 'glasses', 'classic', 'classical', 'class', 'classes',
  'classify', 'classroom', 'pass', 'passed', 'passes', 'passing', 'passion', 'passive', 'compass',
  'bypass', 'surpass', 'trespass', 'assassin', 'assassinate', 'assassins', 'mass', 'masses',
  'massive', 'brass', 'bass', 'cassette', 'embassy', 'harass', 'harassed', 'basement', 'casserole',
  'assemble', 'assembly', 'asset', 'assets', 'assign', 'assigned', 'assignment', 'assist',
  'assistant', 'assume', 'assure', 'assured', 'amass', 'carcass', 'morass', 'tassel', 'vassal',
  'obsidian', 'scrap', 'scraps', 'scrape', 'scraped', 'scraper', 'skyscraper', 'title', 'titles',
  'titled', 'subtitle', 'entitle', 'entitled', 'night', 'nights', 'nightmare', 'knight', 'knights',
  'midnight', 'tonight', 'fortnight', 'pickaxe', 'pickaxes', 'spruce', 'slime', 'slimes', 'blaze',
  'blazes', 'blazing', 'hellstone', 'bedrock', 'hello', 'shell', 'shells', 'seashell', 'eggshell',
  'nutshell', 'michelle', 'othello', 'button', 'buttons', 'butter', 'buttery', 'butterfly',
  'buttress', 'rebuttal', 'hoe', 'hoes', 'spice', 'spicy', 'spices', 'suspicious', 'auspicious',
  'despicable', 'conspicuous', 'raccoon', 'raccoons', 'cocoon', 'tycoon', 'lagoon', 'tyranny',
  'snigger', 'sniggered', 'sniggering', 'bigger', 'digger', 'trigger', 'triggered', 'jigger',
  'nugget', 'nuggets', 'vinegar', 'cockpit', 'peacock', 'hancock', 'babcock', 'shuttle', 'shirt',
  'shirts', 'shift', 'shifting', 'shiitake', 'shitake', 'mishit', 'mishap', 'dickens', 'benedict',
  'predict', 'predicted', 'verdict', 'addict', 'addicted', 'indicative', 'therapist', 'grape',
  'grapes', 'drape', 'drapes', 'trapeze', 'document', 'documents', 'circumstance', 'accumulate',
  'cucumber', 'analyze', 'analysis', 'canal', 'banal', 'final', 'penal', 'signal', 'arsenal',
  'scunthorpe', 'skys', 'skywars', 'monkeys', 'turkeys', 'donkeys', 'jockeys', 'hockeys', 'keys',
  'flag', 'flags', 'slag', 'snag', 'bag', 'tag', 'wag', 'lag', 'drag', 'crag', 'brag', 'stag',
  'pitch', 'stitch', 'witch', 'ditch', 'hitch', 'rich', 'switch', 'twitch', 'glitch', 'snitch',
  'piston', 'bastion', 'chiseled', 'polished', 'flashed', 'smashed', 'crashed', 'blasted',
  'master', 'faster', 'plaster', 'blaster', 'disaster', 'caster', 'pastor', 'dam', 'dams',
  'damage', 'damaged', 'damp', 'dampen', 'madam', 'adam', 'sextant', 'sexton', 'essex', 'sussex',
  'middlesex', 'wessex'
]);

const COMMON_SHORT_WORDS = new Set([
  'a', 'an', 'as', 'at', 'am', 'be', 'by', 'do', 'go', 'he', 'hi', 'if', 'in', 'is', 'it', 'me',
  'my', 'no', 'of', 'oh', 'ok', 'on', 'or', 'so', 'to', 'up', 'us', 'we', 'bit', 'can', 'car',
  'cat', 'cut', 'day', 'did', 'dog', 'end', 'far', 'few', 'for', 'fun', 'get', 'got', 'had', 'has',
  'hat', 'her', 'him', 'his', 'hit', 'hot', 'how', 'its', 'let', 'man', 'map', 'may', 'new', 'not',
  'now', 'off', 'old', 'one', 'our', 'out', 'own', 'put', 'ran', 'red', 'run', 'saw', 'say', 'see',
  'set', 'she', 'sit', 'six', 'sun', 'ten', 'the', 'too', 'top', 'try', 'two', 'use', 'was', 'way',
  'who', 'why', 'win', 'yes', 'yet', 'you', 'this', 'that', 'with', 'have', 'from', 'they', 'them',
  'what', 'when', 'your', 'just', 'like', 'make', 'more', 'some', 'time', 'very', 'good', 'cool',
  'nice', 'here', 'mine', 'craft', 'block', 'cheap', 'chat', 'pass', 'fast', 'last', 'cast'
]);

// Severe hate speech / slurs (hard-blocked)
const SEVERE_STEMS = [
  'nigger', 'nigga', 'niggaz', 'niggers', 'niggas', 'n1gger', 'n1gga',
  'faggot', 'faggots', 'fagget', 'faggit',
  'kike', 'kikes',
  'wetback', 'wetbacks',
  'beaner', 'beaners',
  'gook', 'gooks',
  'chink', 'chinks',
  'raghead', 'towelhead', 'sandnigger',
  'tranny', 'trannies',
  'retard', 'retards', 'retarded',
  'spastic',
  'nazism', 'neonazi'
];

const SEVERE_EXACT = new Set([
  'fag', 'fags', 'faggy',
  'spic', 'spics', 'spick', 'spicks',
  'coon', 'coons',
  'dyke', 'dykes',
  'kys', 'nazi', 'nazis'
]);

const SEVERE_PHRASES = [
  'kill yourself',
  'kill urself',
  'go kill yourself',
  'go die in a fire',
  'neck yourself',
  'hang yourself',
  'drink bleach',
  'white power',
  'heil hitler',
  'gas the jews'
];

// Standard profanity (masked with *)
const PROFANITY_STEMS = [
  'fuck', 'fuk', 'fck', 'phuck', 'fuq',
  'motherfuck', 'motherfuk', 'mofo',
  'shit', 'shyt', 'bullshit', 'dipshit', 'horseshit', 'dogshit', 'shithead', 'shitty',
  'bitch', 'biatch', 'beyotch',
  'cunt',
  'bastard',
  'asshole', 'arsehole', 'dumbass', 'jackass', 'badass', 'smartass', 'fatass', 'lardass',
  'dickhead', 'cocksuck', 'whore', 'slut', 'wanker', 'douche', 'scumbag', 'goddamn',
  'blowjob', 'handjob', 'jackoff', 'jerkoff'
];

const PROFANITY_EXACT = new Set([
  'ass', 'asses', 'arse', 'arses', 'azz',
  'cock', 'cocks', 'dick', 'dicks', 'dck',
  'pussy', 'pussies', 'twat', 'twats', 'prick', 'pricks',
  'tits', 'titty', 'titties', 'boob', 'boobs',
  'crap', 'crappy', 'damn', 'dammit', 'damnit', 'piss', 'pissed', 'pissing',
  'hell', 'cum', 'cums', 'cumming', 'jizz',
  'porn', 'porno', 'hentai', 'nude', 'nudes', 'dildo', 'penis', 'vagina', 'clit',
  'rape', 'rapist', 'horny', 'boner', 'milf', 'thot', 'skank', 'bollocks',
  'wtf', 'stfu', 'gtfo', 'lmfao', 'omfg', 'fux', 'fuc', 'sht', 'btch', 'cnt'
]);

function foldHomoglyphs(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    out += HOMOGLYPH_MAP[ch] || ch;
  }
  return out;
}

function collapseRepeats(str, maxRun) {
  if (!str) return '';
  let out = '';
  let prev = '';
  let run = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === prev) {
      run++;
      if (run <= maxRun) out += ch;
    } else {
      prev = ch;
      run = 1;
      out += ch;
    }
  }
  return out;
}

const SEVERE_EXACT_COLLAPSED1 = new Set();
for (const w of SEVERE_EXACT) {
  if (w.length >= 3) SEVERE_EXACT_COLLAPSED1.add(collapseRepeats(w, 1));
}
const SEVERE_STEMS_COLLAPSED1 = SEVERE_STEMS.map((w) => collapseRepeats(w, 1));

const PROFANITY_EXACT_COLLAPSED1 = new Set();
for (const w of PROFANITY_EXACT) {
  if (w.length >= 3) PROFANITY_EXACT_COLLAPSED1.add(collapseRepeats(w, 1));
}
const PROFANITY_STEMS_COLLAPSED1 = PROFANITY_STEMS
  .filter((w) => w.length >= 4)
  .map((w) => collapseRepeats(w, 1));

// URL / scam link detectors
const URL_SCHEME_RE = /\b(?:https?|ftp|file):\/\/[^\s]*/i;
const URL_JS_RE = /\b(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i;
const URL_WWW_RE = /\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;
const SCAM_DOMAIN_RE = /\b(?:discord\.gg|discord\.com\/invite|discordapp\.com\/invite|bit\.ly|tinyurl\.com|t\.me|grabify\.link|iplogger\.org|ngrok\.io|pastebin\.com|free-?robux|free-?nitro|free-?minecraft|free-?coins|voxelcoins-?free)\b/i;
const BARE_URL_RE = /\b[a-z0-9][a-z0-9-]{1,62}\.(?:com|net|org|io|gg|xyz|ru|cn|tk|ml|ga|cf|top|click|link|shop|site|online|club|vip|cc|ly|me|tv|info|biz|app|dev|co)(?:\/[^\s]*)?\b/i;

function normalizeCharLeet(ch, altOneAsL) {
  if (altOneAsL && ch === '1') return 'l';
  return LEET_MAP[ch] || ch;
}

function normalizeTokenVariants(raw) {
  let cleaned = foldHomoglyphs(String(raw || '').replace(ZERO_WIDTH_RE, ''));
  if (typeof cleaned.normalize === 'function') {
    cleaned = cleaned.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  }
  cleaned = cleaned.toLowerCase();

  let alphaOnly = '';
  let leetA = '';
  let leetB = '';
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch >= 'a' && ch <= 'z') {
      alphaOnly += ch;
      leetA += ch;
      leetB += ch;
    } else if (LEET_MAP[ch]) {
      leetA += normalizeCharLeet(ch, false);
      leetB += normalizeCharLeet(ch, true);
    }
  }
  return { alphaOnly, leetA, leetB };
}

function isUnsafeLink(text) {
  const cleaned = foldHomoglyphs(String(text || '').replace(ZERO_WIDTH_RE, ''));
  if (URL_SCHEME_RE.test(cleaned)) return true;
  if (URL_JS_RE.test(cleaned)) return true;
  if (URL_WWW_RE.test(cleaned)) return true;
  if (SCAM_DOMAIN_RE.test(cleaned)) return true;
  if (BARE_URL_RE.test(cleaned)) return true;
  return false;
}

function isSevereWord(variants) {
  if (variants.alphaOnly && SAFE_WORDS.has(variants.alphaOnly)) return false;
  const candidates = [variants.leetA, variants.leetB];
  for (let c = 0; c < candidates.length; c++) {
    const v = candidates[c];
    if (!v) continue;
    if (SAFE_WORDS.has(v)) continue;
    const c2 = collapseRepeats(v, 2);
    const c1 = collapseRepeats(v, 1);
    if (SEVERE_EXACT.has(v) || SEVERE_EXACT.has(c2) || SEVERE_EXACT_COLLAPSED1.has(c1)) {
      return true;
    }
    for (let i = 0; i < SEVERE_STEMS.length; i++) {
      const stem = SEVERE_STEMS[i];
      if (v.includes(stem) || c2.includes(stem)) return true;
      const stemC1 = SEVERE_STEMS_COLLAPSED1[i];
      if (stemC1.length >= 5 && c1.includes(stemC1)) return true;
    }
  }
  return false;
}

function isProfaneWord(variants) {
  if (variants.alphaOnly && SAFE_WORDS.has(variants.alphaOnly)) return false;
  const candidates = [variants.leetA, variants.leetB];
  for (let c = 0; c < candidates.length; c++) {
    const v = candidates[c];
    if (!v) continue;
    if (SAFE_WORDS.has(v)) continue;
    const c2 = collapseRepeats(v, 2);
    const c1 = collapseRepeats(v, 1);
    if (PROFANITY_EXACT.has(v) || PROFANITY_EXACT.has(c2)) return true;
    if (v !== c1 && PROFANITY_EXACT_COLLAPSED1.has(c1)) return true;

    for (let i = 0; i < PROFANITY_STEMS.length; i++) {
      const stem = PROFANITY_STEMS[i];
      if (v.includes(stem) || c2.includes(stem)) return true;
    }
    for (let i = 0; i < PROFANITY_STEMS_COLLAPSED1.length; i++) {
      const stemC1 = PROFANITY_STEMS_COLLAPSED1[i];
      if (v !== c1 && c1.includes(stemC1)) return true;
    }
  }
  return false;
}

function maskCoreToken(tok) {
  const m = tok.match(/^([.,?;:'"()[\]{}<>~]*)(.*?)([.,!?;:'"()[\]{}<>~]*)$/);
  if (!m) return '*'.repeat(Math.max(3, tok.length));
  const lead = m[1];
  const core = m[2];
  const trail = m[3];
  if (!core) return tok;
  return lead + '*'.repeat(core.length) + trail;
}

function extractCoreForCheck(tok) {
  const m = tok.match(/^([.,?;:'"()[\]{}<>~]*)(.*?)([.,!?;:'"()[\]{}<>~]*)$/);
  return m ? m[2] : tok;
}

export function filterMessage(rawText) {
  const input = String(rawText == null ? '' : rawText)
    .replace(ZERO_WIDTH_RE, '')
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
    .trim();

  if (!input) {
    return { text: '', filtered: false, blocked: false, reason: null };
  }

  if (input.length > MAX_MESSAGE_LENGTH) {
    return {
      text: input.slice(0, MAX_MESSAGE_LENGTH),
      filtered: true,
      blocked: true,
      reason: 'max_length'
    };
  }

  if (isUnsafeLink(input)) {
    return {
      text: '',
      filtered: true,
      blocked: true,
      reason: 'unsafe_link'
    };
  }

  // Phrase-level severe harassment / hate speech check
  const phraseNorm = foldHomoglyphs(input)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < SEVERE_PHRASES.length; i++) {
    if (phraseNorm.includes(SEVERE_PHRASES[i])) {
      return {
        text: '',
        filtered: true,
        blocked: true,
        reason: 'hate_speech'
      };
    }
  }

  // Tokenize preserving whitespace runs
  const parts = input.split(/(\s+)/);
  const wordIndices = [];
  const wordNorms = [];
  let filtered = false;

  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1 || !parts[i]) continue;
    const core = extractCoreForCheck(parts[i]);
    const variants = normalizeTokenVariants(core);

    if (isSevereWord(variants)) {
      return {
        text: '',
        filtered: true,
        blocked: true,
        reason: 'severe_profanity'
      };
    }

    wordIndices.push(i);
    wordNorms.push({ idx: i, core, variants });

    if (isProfaneWord(variants)) {
      parts[i] = maskCoreToken(parts[i]);
      filtered = true;
    }
  }

  // Multi-token spaced obfuscation check:
  let runStart = 0;
  while (runStart < wordNorms.length) {
    const vn = wordNorms[runStart].variants.leetA;
    if (vn.length === 1) {
      let runEnd = runStart;
      let joinedA = '';
      let joinedB = '';
      while (runEnd < wordNorms.length && wordNorms[runEnd].variants.leetA.length === 1) {
        joinedA += wordNorms[runEnd].variants.leetA;
        joinedB += wordNorms[runEnd].variants.leetB;
        runEnd++;
      }
      const runLen = runEnd - runStart;
      if (runLen >= 3) {
        const runVariants = { alphaOnly: joinedA, leetA: joinedA, leetB: joinedB };
        if (isSevereWord(runVariants)) {
          return {
            text: '',
            filtered: true,
            blocked: true,
            reason: 'severe_profanity'
          };
        }
        if (isProfaneWord(runVariants)) {
          for (let k = runStart; k < runEnd; k++) {
            parts[wordNorms[k].idx] = maskCoreToken(parts[wordNorms[k].idx]);
          }
          filtered = true;
        }
      }
      runStart = runEnd;
    } else {
      runStart++;
    }
  }

  // Adjacent 2-token split evasion
  for (let i = 0; i < wordNorms.length - 1; i++) {
    const a = wordNorms[i].variants.leetA;
    const b = wordNorms[i + 1].variants.leetA;
    if (!a || !b || a.length > 6 || b.length > 6) continue;
    if (COMMON_SHORT_WORDS.has(a) && COMMON_SHORT_WORDS.has(b)) continue;
    const joinedA = a + b;
    const joinedB = wordNorms[i].variants.leetB + wordNorms[i + 1].variants.leetB;
    if (joinedA.length < 4) continue;
    const jv = { alphaOnly: joinedA, leetA: joinedA, leetB: joinedB };
    if (isSevereWord(jv)) {
      return {
        text: '',
        filtered: true,
        blocked: true,
        reason: 'severe_profanity'
      };
    }
    if (
      PROFANITY_EXACT.has(joinedA) ||
      PROFANITY_EXACT.has(joinedB) ||
      PROFANITY_STEMS.some((s) => joinedA === s || joinedB === s)
    ) {
      parts[wordNorms[i].idx] = maskCoreToken(parts[wordNorms[i].idx]);
      parts[wordNorms[i + 1].idx] = maskCoreToken(parts[wordNorms[i + 1].idx]);
      filtered = true;
    }
  }

  return {
    text: parts.join(''),
    filtered,
    blocked: false,
    reason: filtered ? 'profanity_masked' : null
  };
}

export function isCleanMessage(text) {
  const res = filterMessage(text);
  return !res.filtered && !res.blocked;
}

// ---------------------------------------------------------------------------
// HTTP / Auth / DB Helpers
// ---------------------------------------------------------------------------

function isAllowedOrigin(origin, request) {
  if (!origin || typeof origin !== 'string') return false;
  if (PRODUCTION_ALLOWED_ORIGINS.has(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(origin)) return true;
  if (request && request.url) {
    try {
      const reqOrigin = new URL(request.url).origin;
      if (reqOrigin && reqOrigin !== 'null' && origin === reqOrigin) return true;
    } catch (_) {}
  }
  return false;
}

function validateCsrfOrigin(request) {
  if (!request || !request.headers) return true;
  const origin = request.headers.get('Origin');
  if (origin) {
    return isAllowedOrigin(origin, request);
  }
  const secFetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  return true;
}

function buildCorsHeaders(request) {
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  const headers = {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function jsonResponse(request, payload, status = 200, extraHeaders = null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request),
      ...(extraHeaders || {})
    }
  });
}

function getDb(context) {
  return context && context.env && context.env.DB ? context.env.DB : null;
}

function parseCookies(headerValue) {
  const map = Object.create(null);
  if (!headerValue || typeof headerValue !== 'string') return map;
  const pairs = headerValue.split(';');
  for (let i = 0; i < pairs.length; i++) {
    const part = pairs[i].trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key && !FORBIDDEN_JSON_KEYS.has(key)) {
      try {
        map[key] = decodeURIComponent(val);
      } catch (_) {
        map[key] = val;
      }
    }
  }
  return map;
}

function extractSessionToken(request) {
  if (!request || !request.headers) return null;
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (authHeader && typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+([A-Za-z0-9._-]{16,256})$/i);
    if (match) return match[1];
  }
  const cookieHeader = request.headers.get('Cookie') || request.headers.get('cookie');
  if (cookieHeader) {
    const cookies = parseCookies(cookieHeader);
    const token = cookies[SESSION_COOKIE_NAME];
    if (token && /^[A-Za-z0-9._-]{16,256}$/.test(token)) {
      return token;
    }
  }
  return null;
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function cleanText(val, maxLen, fallback = '') {
  const s = String(val == null ? '' : val)
    .replace(/[\r\n\t\x00-\x1f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function computeLevel(xp) {
  const safeXp = Math.max(0, Number(xp) || 0);
  return Math.max(1, Math.floor(Math.sqrt(safeXp / 50)) + 1);
}

function rowsOf(res) {
  if (Array.isArray(res && res.results)) return res.results;
  if (Array.isArray(res)) return res;
  return [];
}

function checkMemoryRateLimit(userId, now) {
  if (memoryRateBuckets.size > MAX_RATE_BUCKETS) {
    const cutoffAll = now - RATE_LIMIT_WINDOW_MS;
    for (const [k, list] of memoryRateBuckets.entries()) {
      if (!list.length || list[list.length - 1] < cutoffAll) {
        memoryRateBuckets.delete(k);
      }
    }
    if (memoryRateBuckets.size > MAX_RATE_BUCKETS) {
      const firstKey = memoryRateBuckets.keys().next().value;
      if (firstKey !== undefined) memoryRateBuckets.delete(firstKey);
    }
  }
  let arr = memoryRateBuckets.get(userId);
  if (!arr) {
    arr = [];
    memoryRateBuckets.set(userId, arr);
  }
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  while (arr.length > 0 && arr[0] < cutoff) arr.shift();
  if (arr.length >= RATE_LIMIT_MAX_IN_WINDOW) {
    return { allowed: false, retryAfterMs: Math.max(500, arr[0] + RATE_LIMIT_WINDOW_MS - now) };
  }
  arr.push(now);
  return { allowed: true, retryAfterMs: 0 };
}

export function resetServerRateLimits() {
  memoryRateBuckets.clear();
}

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_users (
      id VARCHAR(64) NOT NULL,
      username VARCHAR(32) NOT NULL,
      username_lower VARCHAR(32) NOT NULL,
      password_hash VARCHAR(128) NOT NULL,
      password_salt VARCHAR(64) NOT NULL,
      friend_code VARCHAR(16) NOT NULL,
      bio VARCHAR(280) NOT NULL DEFAULT '',
      avatar_skin LONGTEXT NOT NULL,
      cosmetics_json LONGTEXT NOT NULL,
      shop_json LONGTEXT NOT NULL,
      stats_json LONGTEXT NOT NULL,
      coins INT NOT NULL DEFAULT 0,
      xp INT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL,
      current_room VARCHAR(16) NOT NULL DEFAULT '',
      PRIMARY KEY (id),
      UNIQUE KEY uniq_ov_users_username_lower (username_lower),
      UNIQUE KEY uniq_ov_users_friend_code (friend_code),
      INDEX idx_ov_users_last_seen (last_seen_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_sessions (
      token_hash VARCHAR(128) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (token_hash),
      INDEX idx_ov_sessions_user (user_id),
      INDEX idx_ov_sessions_expires (expires_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_friends (
      user_id VARCHAR(64) NOT NULL,
      friend_id VARCHAR(64) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'accepted',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, friend_id),
      INDEX idx_ov_friends_friend (friend_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_direct_messages (
      id VARCHAR(64) NOT NULL,
      sender_id VARCHAR(64) NOT NULL,
      sender_username VARCHAR(32) NOT NULL,
      recipient_id VARCHAR(64) NOT NULL,
      recipient_username VARCHAR(32) NOT NULL,
      body VARCHAR(320) NOT NULL,
      filtered TINYINT NOT NULL DEFAULT 0,
      read_at BIGINT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_dm_sender_created (sender_id, created_at),
      INDEX idx_ov_dm_recipient_created (recipient_id, created_at),
      INDEX idx_ov_dm_recipient_unread (recipient_id, read_at, created_at),
      INDEX idx_ov_dm_pair (sender_id, recipient_id, created_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_blocked_users (
      user_id VARCHAR(64) NOT NULL,
      blocked_user_id VARCHAR(64) NOT NULL,
      blocked_username VARCHAR(32) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, blocked_user_id),
      INDEX idx_ov_block_blocked (blocked_user_id)
    )`
  ).run();

  initializedDbs.add(db);
}

async function resolveAuthenticatedUser(request, db, now) {
  const rawToken = extractSessionToken(request);
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(rawToken);
  const sess = await db.prepare(
    'SELECT token_hash, user_id, expires_at FROM ov_sessions WHERE token_hash = ?'
  ).bind(tokenHash).first();
  if (!sess) return null;
  if (Number(sess.expires_at) <= now) {
    await db.prepare('DELETE FROM ov_sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }

  return db.prepare(
    `SELECT id, username, username_lower, friend_code, xp, last_seen_at, current_room
     FROM ov_users
     WHERE id = ?`
  ).bind(sess.user_id).first();
}

async function loadBlockedList(db, userId) {
  const res = await db.prepare(
    `SELECT blocked_user_id, blocked_username, created_at
     FROM ov_blocked_users
     WHERE user_id = ?
     ORDER BY created_at DESC`
  ).bind(userId).all();
  return rowsOf(res).map((r) => ({
    userId: r.blocked_user_id,
    username: r.blocked_username || '',
    createdAt: Number(r.created_at) || 0
  }));
}

async function loadBlockedBySet(db, userId) {
  const res = await db.prepare(
    'SELECT user_id FROM ov_blocked_users WHERE blocked_user_id = ?'
  ).bind(userId).all();
  return new Set(rowsOf(res).map((r) => r.user_id));
}

function formatMessageRow(row) {
  return {
    id: row.id,
    senderId: row.sender_id,
    senderUsername: row.sender_username,
    recipientId: row.recipient_id,
    recipientUsername: row.recipient_username,
    body: row.body,
    filtered: Boolean(Number(row.filtered)),
    readAt: Number(row.read_at) || 0,
    createdAt: Number(row.created_at) || 0
  };
}

function formatPlayerResult(row, now, blockedSet, includeRoom = false) {
  const lastSeenAt = Number(row.last_seen_at) || 0;
  const online = (now - lastSeenAt) < ONLINE_WINDOW_MS;
  return {
    id: row.id,
    username: row.username,
    friendCode: row.friend_code || '',
    level: computeLevel(row.xp),
    online,
    currentRoom: (includeRoom && online) ? (row.current_room || '') : '',
    lastSeenAt,
    blockedByMe: blockedSet ? blockedSet.has(row.id) : false
  };
}

const recentClientMsgIds = new Map();
const MAX_CLIENT_MSG_CACHE = 4096;
const CLIENT_MSG_TTL_MS = 10 * 60 * 1000;
let lastMessageTs = 0;

function checkClientMsgDedupe(cacheKey, now) {
  const entry = recentClientMsgIds.get(cacheKey);
  if (entry && (now - entry.at) < CLIENT_MSG_TTL_MS) {
    return entry.saved;
  }
  if (entry) recentClientMsgIds.delete(cacheKey);
  return null;
}

function recordClientMsgDedupe(cacheKey, saved, now) {
  if (recentClientMsgIds.size >= MAX_CLIENT_MSG_CACHE) {
    for (const [k, v] of recentClientMsgIds.entries()) {
      if (now - v.at >= CLIENT_MSG_TTL_MS) recentClientMsgIds.delete(k);
    }
    if (recentClientMsgIds.size >= MAX_CLIENT_MSG_CACHE) {
      const firstKey = recentClientMsgIds.keys().next().value;
      if (firstKey !== undefined) recentClientMsgIds.delete(firstKey);
    }
  }
  recentClientMsgIds.set(cacheKey, { saved, at: now });
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function PUT(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed; use POST /api/messages' }, 405, {
    Allow: 'GET, POST, OPTIONS'
  });
}

export async function DELETE(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed; use POST /api/messages' }, 405, {
    Allow: 'GET, POST, OPTIONS'
  });
}

export async function GET(request, context) {
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const searchParam = url.searchParams.get('search');
    const withParam = cleanText(url.searchParams.get('with'), 32, '');
    const blockedUsers = await loadBlockedList(db, me.id);
    const blockedSet = new Set(blockedUsers.map((b) => b.userId));

    // 1. Player search: find players by username (excluding blocked-by-them; strips active room)
    if (searchParam !== null) {
      const q = cleanText(searchParam, 32, '').toLowerCase();
      const blockedBySet = await loadBlockedBySet(db, me.id);
      const res = await db.prepare(
        `SELECT id, username, username_lower, friend_code, xp, last_seen_at, current_room
         FROM ov_users
         ORDER BY last_seen_at DESC
         LIMIT 200`
      ).all();
      const allUsers = rowsOf(res);
      const matches = [];
      for (let i = 0; i < allUsers.length; i++) {
        const u = allUsers[i];
        if (u.id === me.id) continue;
        if (blockedBySet.has(u.id)) continue;
        const unameLower = String(u.username_lower || u.username || '').toLowerCase();
        const fcodeLower = String(u.friend_code || '').toLowerCase();
        if (!q || unameLower.includes(q) || fcodeLower.includes(q)) {
          matches.push(formatPlayerResult(u, now, blockedSet, false));
          if (matches.length >= 25) break;
        }
      }
      return jsonResponse(request, {
        ok: true,
        query: q,
        players: matches,
        serverTime: now
      }, 200);
    }

    // 2. Fetch thread with a specific player (strictly read-only GET; use POST action: 'mark_read' to mutate)
    if (withParam) {
      const partner = await db.prepare(
        `SELECT id, username, username_lower, friend_code, xp, last_seen_at, current_room
         FROM ov_users
         WHERE username_lower = ?`
      ).bind(withParam.toLowerCase()).first();

      if (!partner) {
        return jsonResponse(request, { ok: false, error: `Player "${withParam}" not found` }, 404);
      }

      const msgRes = await db.prepare(
        `SELECT id, sender_id, sender_username, recipient_id, recipient_username,
                body, filtered, read_at, created_at
         FROM ov_direct_messages
         WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
         ORDER BY created_at DESC
         LIMIT 100`
      ).bind(me.id, partner.id, partner.id, me.id).all();

      const recentMsgs = rowsOf(msgRes).slice().reverse();
      const messages = recentMsgs.map(formatMessageRow);

      const isFriendRow = await db.prepare(
        'SELECT user_id, status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
      ).bind(me.id, partner.id).first();
      const isAcceptedFriend = Boolean(isFriendRow && (!isFriendRow.status || isFriendRow.status === 'accepted'));

      return jsonResponse(request, {
        ok: true,
        partner: formatPlayerResult(partner, now, blockedSet, isAcceptedFriend),
        blockedByMe: blockedSet.has(partner.id),
        messages,
        serverTime: now
      }, 200);
    }

    // 3. List all conversations with partner summary, last message preview, and unread counts
    const dmRes = await db.prepare(
      `SELECT id, sender_id, sender_username, recipient_id, recipient_username,
              body, filtered, read_at, created_at
       FROM ov_direct_messages
       WHERE sender_id = ? OR recipient_id = ?
       ORDER BY created_at DESC
       LIMIT 500`
    ).bind(me.id, me.id).all();

    const rows = rowsOf(dmRes);
    const convMap = new Map();
    let totalUnread = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const isOutgoing = r.sender_id === me.id;
      const partnerId = isOutgoing ? r.recipient_id : r.sender_id;
      const partnerUsername = isOutgoing ? r.recipient_username : r.sender_username;
      const createdAt = Number(r.created_at) || 0;
      const isUnread = !isOutgoing && Number(r.read_at) === 0;
      if (isUnread) totalUnread++;

      let conv = convMap.get(partnerId);
      if (!conv) {
        conv = {
          partnerId,
          partnerUsername,
          partnerOnline: false,
          partnerRoom: '',
          lastMessage: r.body,
          lastMessageAt: createdAt,
          lastSenderId: r.sender_id,
          lastSenderUsername: r.sender_username,
          unreadCount: isUnread ? 1 : 0,
          blockedByMe: blockedSet.has(partnerId)
        };
        convMap.set(partnerId, conv);
      } else {
        if (isUnread) conv.unreadCount++;
        if (createdAt > conv.lastMessageAt) {
          conv.lastMessage = r.body;
          conv.lastMessageAt = createdAt;
          conv.lastSenderId = r.sender_id;
          conv.lastSenderUsername = r.sender_username;
        }
      }
    }

    // Hydrate online presence for conversation partners in batched PK queries (only share room if accepted friends)
    const friendsRes = await db.prepare(
      'SELECT friend_id, status FROM ov_friends WHERE user_id = ?'
    ).bind(me.id).all();
    const friendSet = new Set();
    for (const r of rowsOf(friendsRes)) {
      if (r && r.friend_id && (!r.status || r.status === 'accepted')) {
        friendSet.add(r.friend_id);
      }
    }

    const conversations = Array.from(convMap.values());
    if (conversations.length > 0) {
      const partnerIds = conversations.map((c) => c.partnerId);
      const userById = new Map();
      const BATCH_SIZE = 50;
      for (let start = 0; start < partnerIds.length; start += BATCH_SIZE) {
        const batch = partnerIds.slice(start, start + BATCH_SIZE);
        const whereClause = batch.map(() => 'id = ?').join(' OR ');
        const usersRes = await db.prepare(
          `SELECT id, username, last_seen_at, current_room FROM ov_users WHERE ${whereClause}`
        ).bind(...batch).all();
        for (const u of rowsOf(usersRes)) {
          if (u && u.id) userById.set(u.id, u);
        }
      }
      for (let i = 0; i < conversations.length; i++) {
        const c = conversations[i];
        const u = userById.get(c.partnerId);
        if (u) {
          const lastSeen = Number(u.last_seen_at) || 0;
          c.partnerUsername = u.username || c.partnerUsername;
          c.partnerOnline = (now - lastSeen) < ONLINE_WINDOW_MS;
          c.partnerRoom = (c.partnerOnline && friendSet.has(c.partnerId)) ? (u.current_room || '') : '';
        }
      }
    }

    conversations.sort((a, b) => b.lastMessageAt - a.lastMessageAt);

    return jsonResponse(request, {
      ok: true,
      conversations,
      totalUnread,
      blockedUsers,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/messages GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function POST(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body;
  try {
    const text = await request.text();
    const byteLen = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text || '').length : (text || '').length;
    if (byteLen > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    body = text && text.trim()
      ? JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v))
      : null;
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(request, { ok: false, error: 'Request body must be a JSON object' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const action = cleanText(body.action, 24, '').toLowerCase();

    // Mark messages from a partner as read (explicit state-changing POST)
    if (action === 'mark_read') {
      const partnerName = cleanText(body.with || body.username || body.partner, 32, '');
      const partnerIdRaw = cleanText(body.userId || body.partnerId, 64, '');
      let partner = null;
      if (partnerName) {
        partner = await db.prepare(
          'SELECT id, username FROM ov_users WHERE username_lower = ?'
        ).bind(partnerName.toLowerCase()).first();
      } else if (partnerIdRaw) {
        partner = await db.prepare(
          'SELECT id, username FROM ov_users WHERE id = ?'
        ).bind(partnerIdRaw).first();
      } else {
        return jsonResponse(request, { ok: false, error: 'with username is required' }, 400);
      }

      if (!partner) {
        return jsonResponse(request, { ok: false, error: 'Player not found' }, 404);
      }

      await db.prepare(
        `UPDATE ov_direct_messages
         SET read_at = ?
         WHERE sender_id = ? AND recipient_id = ? AND read_at = 0`
      ).bind(now, partner.id, me.id).run();

      return jsonResponse(request, {
        ok: true,
        action: 'mark_read',
        partnerId: partner.id,
        partnerUsername: partner.username,
        readAt: now,
        serverTime: now
      }, 200);
    }

    // Block / Unblock action (blocking also removes mutual friendship)
    if (action === 'block' || action === 'unblock') {
      const targetUsername = cleanText(body.username || body.to, 32, '');
      const targetIdRaw = cleanText(body.userId, 64, '');
      let target = null;
      if (targetUsername) {
        target = await db.prepare(
          'SELECT id, username FROM ov_users WHERE username_lower = ?'
        ).bind(targetUsername.toLowerCase()).first();
      } else if (targetIdRaw) {
        target = await db.prepare(
          'SELECT id, username FROM ov_users WHERE id = ?'
        ).bind(targetIdRaw).first();
      } else {
        return jsonResponse(request, { ok: false, error: 'username is required' }, 400);
      }

      if (!target) {
        return jsonResponse(request, { ok: false, error: 'Player not found' }, 404);
      }
      if (target.id === me.id) {
        return jsonResponse(request, { ok: false, error: 'Cannot block yourself' }, 400);
      }

      if (action === 'block') {
        await db.prepare(
          `INSERT INTO ov_blocked_users (user_id, blocked_user_id, blocked_username, created_at)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             blocked_username = VALUES(blocked_username),
             created_at = VALUES(created_at)`
        ).bind(me.id, target.id, target.username, now).run();

        // Automatically sever mutual friendship on block
        await db.prepare('DELETE FROM ov_friends WHERE user_id = ? AND friend_id = ?')
          .bind(me.id, target.id)
          .run();
        await db.prepare('DELETE FROM ov_friends WHERE user_id = ? AND friend_id = ?')
          .bind(target.id, me.id)
          .run();
      } else {
        await db.prepare(
          'DELETE FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
        ).bind(me.id, target.id).run();
      }

      const blockedUsers = await loadBlockedList(db, me.id);
      return jsonResponse(request, {
        ok: true,
        action,
        username: target.username,
        userId: target.id,
        blocked: action === 'block',
        blockedUsers,
        serverTime: now
      }, 200);
    }

    // Reject unknown explicit actions instead of silently falling through to send a DM
    if (action && action !== 'send') {
      return jsonResponse(request, { ok: false, error: `Unsupported message action: ${action}` }, 400);
    }

    // Send Direct Message to ANY existing player (friends or non-friends)
    const toRaw = cleanText(body.to || body.recipient || body.username, 32, '');
    const rawMsgBody = body.body !== undefined ? body.body : (body.text !== undefined ? body.text : body.message);
    const clientMsgId = cleanText(body.clientMsgId || body.client_msg_id || '', 64, '');

    if (!toRaw) {
      return jsonResponse(request, { ok: false, error: 'Recipient username ("to") is required' }, 400);
    }
    if (typeof rawMsgBody !== 'string' || !rawMsgBody.trim()) {
      return jsonResponse(request, { ok: false, error: 'Message body cannot be empty' }, 400);
    }

    const recipient = await db.prepare(
      'SELECT id, username, username_lower FROM ov_users WHERE username_lower = ?'
    ).bind(toRaw.toLowerCase()).first();

    if (!recipient) {
      return jsonResponse(request, { ok: false, error: `Player "${toRaw}" not found` }, 404);
    }
    if (recipient.id === me.id) {
      return jsonResponse(request, { ok: false, error: 'Cannot send a direct message to yourself' }, 400);
    }

    // Check mutual block list
    const myBlock = await db.prepare(
      'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
    ).bind(me.id, recipient.id).first();
    if (myBlock) {
      return jsonResponse(request, {
        ok: false,
        code: 'BLOCKED_BY_YOU',
        error: `You have blocked ${recipient.username}. Unblock them first to send messages.`
      }, 403);
    }

    const theirBlock = await db.prepare(
      'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
    ).bind(recipient.id, me.id).first();
    if (theirBlock) {
      return jsonResponse(request, {
        ok: false,
        code: 'BLOCKED_BY_RECIPIENT',
        error: `Cannot send message to ${recipient.username}.`
      }, 403);
    }

    const dedupeKey = clientMsgId ? `${me.id}:${recipient.id}:${clientMsgId}` : '';
    if (dedupeKey) {
      const prior = checkClientMsgDedupe(dedupeKey, now);
      if (prior) {
        return jsonResponse(request, {
          ok: true,
          deduped: true,
          message: prior,
          filtered: Boolean(prior.filtered),
          serverTime: now
        }, 200);
      }
    }

    // Enforce per-sender rate limit (both in-memory and DB sliding window)
    const memLimit = checkMemoryRateLimit(me.id, now);
    if (!memLimit.allowed) {
      return jsonResponse(request, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterMs: memLimit.retryAfterMs,
        error: 'You are sending messages too fast. Please wait a moment.'
      }, 429);
    }

    const windowStart = now - RATE_LIMIT_WINDOW_MS;
    const recentCountRow = await db.prepare(
      'SELECT COUNT(*) AS cnt FROM ov_direct_messages WHERE sender_id = ? AND created_at >= ?'
    ).bind(me.id, windowStart).first();
    const recentCount = Number(recentCountRow && recentCountRow.cnt) || 0;
    if (recentCount >= RATE_LIMIT_MAX_IN_WINDOW) {
      return jsonResponse(request, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterMs: 2000,
        error: 'You are sending messages too fast. Please wait a moment.'
      }, 429);
    }

    // Server-side profanity & safety filter (cannot be bypassed)
    const filteredRes = filterMessage(rawMsgBody);
    if (filteredRes.blocked) {
      let errMsg = 'Message blocked by chat safety filter.';
      if (filteredRes.reason === 'max_length') {
        errMsg = `Message exceeds maximum length of ${MAX_MESSAGE_LENGTH} characters.`;
      } else if (filteredRes.reason === 'unsafe_link') {
        errMsg = 'External URLs and scam links are not allowed in direct messages.';
      } else if (filteredRes.reason === 'severe_profanity' || filteredRes.reason === 'hate_speech') {
        errMsg = 'Message blocked due to severe profanity or hate speech.';
      }
      return jsonResponse(request, {
        ok: false,
        blocked: true,
        reason: filteredRes.reason,
        error: errMsg
      }, 400);
    }

    const msgId = `dm_${randomHex(10)}`;
    const storedBody = filteredRes.text;
    const wasFiltered = filteredRes.filtered ? 1 : 0;
    const msgCreatedAt = now > lastMessageTs ? now : (lastMessageTs + 1);
    lastMessageTs = msgCreatedAt;

    await db.prepare(
      `INSERT INTO ov_direct_messages (
        id, sender_id, sender_username, recipient_id, recipient_username,
        body, filtered, read_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      msgId,
      me.id,
      me.username,
      recipient.id,
      recipient.username,
      storedBody,
      wasFiltered,
      0,
      msgCreatedAt
    ).run();

    const saved = {
      id: msgId,
      senderId: me.id,
      senderUsername: me.username,
      recipientId: recipient.id,
      recipientUsername: recipient.username,
      body: storedBody,
      filtered: Boolean(wasFiltered),
      readAt: 0,
      createdAt: msgCreatedAt
    };

    if (dedupeKey) {
      recordClientMsgDedupe(dedupeKey, saved, now);
    }

    return jsonResponse(request, {
      ok: true,
      message: saved,
      filtered: Boolean(wasFiltered),
      serverTime: now
    }, 201);
  } catch (err) {
    console.error('[api/messages POST]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}
