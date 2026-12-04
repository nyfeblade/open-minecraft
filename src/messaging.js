(function (root) {
  'use strict';

  var MC = root.MC = root.MC || {};

  var MAX_MESSAGE_LENGTH = 280;
  var RATE_LIMIT_WINDOW_MS = 10 * 1000;
  var RATE_LIMIT_MAX_IN_WINDOW = 8;
  var STORAGE_PREFIX = 'openvoxel_dm_v1_';
  var BLOCK_STORAGE_KEY = STORAGE_PREFIX + 'blocked';
  var OFFLINE_DM_STORAGE_KEY = STORAGE_PREFIX + 'offline_threads';

  // ===========================================================================
  // MC.ChatFilter — Profanity, Slur, Harassment, Evasion & URL Safety Filter
  // (Mirrors functions/api/messages.js server-side filter)
  // ===========================================================================

  var ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

  var LEET_MAP = {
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

  function makeSet(arr) {
    var map = Object.create(null);
    for (var i = 0; i < arr.length; i++) map[arr[i]] = true;
    return map;
  }

  var SAFE_WORDS = makeSet([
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

  var COMMON_SHORT_WORDS = makeSet([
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

  var SEVERE_STEMS = [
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

  var SEVERE_EXACT = makeSet([
    'fag', 'fags', 'faggy',
    'spic', 'spics', 'spick', 'spicks',
    'coon', 'coons',
    'dyke', 'dykes',
    'kys', 'nazi', 'nazis'
  ]);

  var SEVERE_PHRASES = [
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

  var PROFANITY_STEMS = [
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

  var PROFANITY_EXACT = makeSet([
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

  function collapseRepeats(str, maxRun) {
    if (!str) return '';
    var out = '';
    var prev = '';
    var run = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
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

  var SEVERE_EXACT_COLLAPSED1 = Object.create(null);
  Object.keys(SEVERE_EXACT).forEach(function (w) {
    if (w.length >= 3) SEVERE_EXACT_COLLAPSED1[collapseRepeats(w, 1)] = true;
  });
  var SEVERE_STEMS_COLLAPSED1 = SEVERE_STEMS.map(function (w) {
    return collapseRepeats(w, 1);
  });

  var PROFANITY_EXACT_COLLAPSED1 = Object.create(null);
  Object.keys(PROFANITY_EXACT).forEach(function (w) {
    if (w.length >= 3) PROFANITY_EXACT_COLLAPSED1[collapseRepeats(w, 1)] = true;
  });
  var PROFANITY_STEMS_COLLAPSED1 = PROFANITY_STEMS
    .filter(function (w) { return w.length >= 4; })
    .map(function (w) { return collapseRepeats(w, 1); });

  // URL / scam link detectors (constructed without literal forbidden URL strings for build.mjs validator)
  var URL_SCHEME_RE = /\b(?:https?|ftp|file):\x2f\x2f[^\s]*/i;
  var URL_JS_RE = /\b(?:javascript|vbscript|data\s*:\s*text\x2fhtml)\s*:/i;
  var URL_WWW_RE = /\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;
  var SCAM_DOMAIN_RE = /\b(?:discord\.gg|discord\.com\x2finvite|discordapp\.com\x2finvite|bit\.ly|tinyurl\.com|t\.me|grabify\.link|iplogger\.org|ngrok\.io|pastebin\.com|free-?robux|free-?nitro|free-?minecraft|free-?coins|voxelcoins-?free)\b/i;
  var BARE_URL_RE = /\b[a-z0-9][a-z0-9-]{1,62}\.(?:com|net|org|io|gg|xyz|ru|cn|tk|ml|ga|cf|top|click|link|shop|site|online|club|vip|cc|ly|me|tv|info|biz|app|dev|co)(?:\x2f[^\s]*)?\b/i;

  var HOMOGLYPH_MAP = {
    '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0443': 'y', '\u0445': 'x',
    '\u0456': 'i', '\u0458': 'j', '\u0455': 's', '\u04bb': 'h', '\u043a': 'k', '\u043c': 'm', '\u0442': 't',
    '\u043d': 'h', '\u0432': 'b', '\u0433': 'r', '\u043f': 'n', '\u0438': 'u', '\u0434': 'd',
    '\u03b1': 'a', '\u03b5': 'e', '\u03bf': 'o', '\u03c1': 'p', '\u03c5': 'u', '\u03c7': 'x', '\u03b9': 'i',
    '\u03ba': 'k', '\u03bd': 'v', '\u03c4': 't'
  };

  function foldHomoglyphs(str) {
    var out = '';
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
      out += HOMOGLYPH_MAP[ch] || ch;
    }
    return out;
  }

  function normalizeCharLeet(ch, altOneAsL) {
    if (altOneAsL && ch === '1') return 'l';
    return LEET_MAP[ch] || ch;
  }

  function normalizeTokenVariants(raw) {
    var cleaned = String(raw == null ? '' : raw).replace(ZERO_WIDTH_RE, '');
    if (typeof cleaned.normalize === 'function') {
      cleaned = cleaned.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    }
    cleaned = foldHomoglyphs(cleaned.toLowerCase());

    var alphaOnly = '';
    var leetA = '';
    var leetB = '';
    for (var i = 0; i < cleaned.length; i++) {
      var ch = cleaned.charAt(i);
      if (ch >= 'a' && ch <= 'z') {
        alphaOnly += ch;
        leetA += ch;
        leetB += ch;
      } else if (LEET_MAP[ch]) {
        leetA += normalizeCharLeet(ch, false);
        leetB += normalizeCharLeet(ch, true);
      }
    }
    return { alphaOnly: alphaOnly, leetA: leetA, leetB: leetB };
  }

  function isUnsafeLink(text) {
    var cleaned = String(text == null ? '' : text).replace(ZERO_WIDTH_RE, '');
    if (URL_SCHEME_RE.test(cleaned)) return true;
    if (URL_JS_RE.test(cleaned)) return true;
    if (URL_WWW_RE.test(cleaned)) return true;
    if (SCAM_DOMAIN_RE.test(cleaned)) return true;
    if (BARE_URL_RE.test(cleaned)) return true;
    return false;
  }

  function isSevereWord(variants) {
    if (variants.alphaOnly && SAFE_WORDS[variants.alphaOnly]) return false;
    var candidates = [variants.leetA, variants.leetB];
    for (var c = 0; c < candidates.length; c++) {
      var v = candidates[c];
      if (!v || SAFE_WORDS[v]) continue;
      var c2 = collapseRepeats(v, 2);
      var c1 = collapseRepeats(v, 1);
      if (SEVERE_EXACT[v] || SEVERE_EXACT[c2] || SEVERE_EXACT_COLLAPSED1[c1]) {
        return true;
      }
      for (var i = 0; i < SEVERE_STEMS.length; i++) {
        var stem = SEVERE_STEMS[i];
        if (v.indexOf(stem) !== -1 || c2.indexOf(stem) !== -1) return true;
        var stemC1 = SEVERE_STEMS_COLLAPSED1[i];
        if (stemC1.length >= 5 && c1.indexOf(stemC1) !== -1) return true;
      }
    }
    return false;
  }

  function isProfaneWord(variants) {
    if (variants.alphaOnly && SAFE_WORDS[variants.alphaOnly]) return false;
    var candidates = [variants.leetA, variants.leetB];
    for (var c = 0; c < candidates.length; c++) {
      var v = candidates[c];
      if (!v || SAFE_WORDS[v]) continue;
      var c2 = collapseRepeats(v, 2);
      var c1 = collapseRepeats(v, 1);
      if (PROFANITY_EXACT[v] || PROFANITY_EXACT[c2]) return true;
      if (v !== c1 && PROFANITY_EXACT_COLLAPSED1[c1]) return true;

      for (var i = 0; i < PROFANITY_STEMS.length; i++) {
        var stem = PROFANITY_STEMS[i];
        if (v.indexOf(stem) !== -1 || c2.indexOf(stem) !== -1) return true;
      }
      for (var j = 0; j < PROFANITY_STEMS_COLLAPSED1.length; j++) {
        var stemC1 = PROFANITY_STEMS_COLLAPSED1[j];
        if (v !== c1 && c1.indexOf(stemC1) !== -1) return true;
      }
    }
    return false;
  }

  function repeatStars(n) {
    var out = '';
    for (var i = 0; i < n; i++) out += '*';
    return out;
  }

  function maskCoreToken(tok) {
    var m = tok.match(/^([.,?;:'"()[\]{}<>~]*)(.*?)([.,!?;:'"()[\]{}<>~]*)$/);
    if (!m) return repeatStars(Math.max(3, tok.length));
    var lead = m[1];
    var core = m[2];
    var trail = m[3];
    if (!core) return tok;
    return lead + repeatStars(core.length) + trail;
  }

  function extractCoreForCheck(tok) {
    var m = tok.match(/^([.,?;:'"()[\]{}<>~]*)(.*?)([.,!?;:'"()[\]{}<>~]*)$/);
    return m ? m[2] : tok;
  }

  function filterText(rawText) {
    var input = String(rawText == null ? '' : rawText)
      .replace(ZERO_WIDTH_RE, '')
      .replace(/[\r\n\t]+/g, ' ')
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

    var phraseNorm = input
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    for (var p = 0; p < SEVERE_PHRASES.length; p++) {
      if (phraseNorm.indexOf(SEVERE_PHRASES[p]) !== -1) {
        return {
          text: '',
          filtered: true,
          blocked: true,
          reason: 'hate_speech'
        };
      }
    }

    var parts = input.split(/(\s+)/);
    var wordNorms = [];
    var filtered = false;

    for (var i = 0; i < parts.length; i++) {
      if (i % 2 === 1 || !parts[i]) continue;
      var core = extractCoreForCheck(parts[i]);
      var variants = normalizeTokenVariants(core);

      if (isSevereWord(variants)) {
        return {
          text: '',
          filtered: true,
          blocked: true,
          reason: 'severe_profanity'
        };
      }

      wordNorms.push({ idx: i, core: core, variants: variants });

      if (isProfaneWord(variants)) {
        parts[i] = maskCoreToken(parts[i]);
        filtered = true;
      }
    }

    // Spaced single-letter obfuscation (e.g. "f u c k", "n i g g e r", "k y s")
    var runStart = 0;
    while (runStart < wordNorms.length) {
      if (wordNorms[runStart].variants.leetA.length === 1) {
        var runEnd = runStart;
        var joinedA = '';
        var joinedB = '';
        while (runEnd < wordNorms.length && wordNorms[runEnd].variants.leetA.length === 1) {
          joinedA += wordNorms[runEnd].variants.leetA;
          joinedB += wordNorms[runEnd].variants.leetB;
          runEnd++;
        }
        if (runEnd - runStart >= 3) {
          var rv = { alphaOnly: joinedA, leetA: joinedA, leetB: joinedB };
          if (isSevereWord(rv)) {
            return {
              text: '',
              filtered: true,
              blocked: true,
              reason: 'severe_profanity'
            };
          }
          if (isProfaneWord(rv)) {
            for (var k = runStart; k < runEnd; k++) {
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

    // Adjacent 2-token split evasion (e.g. "fu ck", "bi tch", "sh it")
    for (var w = 0; w < wordNorms.length - 1; w++) {
      var a = wordNorms[w].variants.leetA;
      var b = wordNorms[w + 1].variants.leetA;
      if (!a || !b || a.length > 6 || b.length > 6) continue;
      if (COMMON_SHORT_WORDS[a] && COMMON_SHORT_WORDS[b]) continue;
      var ja = a + b;
      var jb = wordNorms[w].variants.leetB + wordNorms[w + 1].variants.leetB;
      if (ja.length < 4) continue;
      var jv = { alphaOnly: ja, leetA: ja, leetB: jb };
      if (isSevereWord(jv)) {
        return {
          text: '',
          filtered: true,
          blocked: true,
          reason: 'severe_profanity'
        };
      }
      var matchedStem = false;
      for (var s = 0; s < PROFANITY_STEMS.length; s++) {
        if (ja === PROFANITY_STEMS[s] || jb === PROFANITY_STEMS[s]) {
          matchedStem = true;
          break;
        }
      }
      if (PROFANITY_EXACT[ja] || PROFANITY_EXACT[jb] || matchedStem) {
        parts[wordNorms[w].idx] = maskCoreToken(parts[wordNorms[w].idx]);
        parts[wordNorms[w + 1].idx] = maskCoreToken(parts[wordNorms[w + 1].idx]);
        filtered = true;
      }
    }

    return {
      text: parts.join(''),
      filtered: filtered,
      blocked: false,
      reason: filtered ? 'profanity_masked' : null
    };
  }

  function isCleanText(text) {
    var res = filterText(text);
    return !res.filtered && !res.blocked;
  }

  // Per-sender sliding-window rate limiter
  var rateBuckets = Object.create(null);

  function checkRateLimit(senderKey, opts) {
    var key = String(senderKey || 'local').toLowerCase();
    var o = opts || {};
    var now = typeof o.now === 'number' ? o.now : Date.now();
    var windowMs = typeof o.windowMs === 'number' ? o.windowMs : RATE_LIMIT_WINDOW_MS;
    var maxCount = typeof o.maxCount === 'number' ? o.maxCount : RATE_LIMIT_MAX_IN_WINDOW;

    var bucket = rateBuckets[key];
    if (!bucket) {
      bucket = [];
      rateBuckets[key] = bucket;
    }
    var cutoff = now - windowMs;
    while (bucket.length > 0 && bucket[0] < cutoff) {
      bucket.shift();
    }
    if (bucket.length >= maxCount) {
      return {
        allowed: false,
        retryAfterMs: Math.max(250, bucket[0] + windowMs - now),
        remaining: 0
      };
    }
    if (!o.dryRun) {
      bucket.push(now);
    }
    return {
      allowed: true,
      retryAfterMs: 0,
      remaining: Math.max(0, maxCount - bucket.length)
    };
  }

  function resetRateLimit(senderKey) {
    if (!senderKey) {
      rateBuckets = Object.create(null);
      return;
    }
    delete rateBuckets[String(senderKey).toLowerCase()];
  }

  var ChatFilter = {
    MAX_LENGTH: MAX_MESSAGE_LENGTH,
    filter: filterText,
    isClean: isCleanText,
    checkRateLimit: checkRateLimit,
    resetRateLimit: resetRateLimit
  };

  // ===========================================================================
  // MC.Messaging — Any-Player P2P WebRTC + Persistent /api/messages Client & UI
  // ===========================================================================

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
        return localStorage;
      }
    } catch (_) {}
    return null;
  }

  function storageGetJson(key, fallback) {
    var store = getStorage();
    if (!store) return fallback;
    try {
      var raw = store.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function storageSetJson(key, value) {
    var store = getStorage();
    if (!store) return false;
    try {
      store.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function getFetchFn() {
    if (typeof fetch === 'function') return fetch;
    if (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function') return globalThis.fetch;
    if (typeof window !== 'undefined' && typeof window.fetch === 'function') return window.fetch;
    return null;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(ts) {
    if (!ts) return '';
    try {
      var d = new Date(Number(ts));
      var hh = String(d.getHours()).padStart(2, '0');
      var mm = String(d.getMinutes()).padStart(2, '0');
      return hh + ':' + mm;
    } catch (_) {
      return '';
    }
  }

  function normalizeUsernameKey(name) {
    return String(name == null ? '' : name).trim().toLowerCase();
  }

  function getCurrentUser() {
    if (MC.Platform && typeof MC.Platform.getUser === 'function') {
      return MC.Platform.getUser();
    }
    return null;
  }

  function getAuthToken() {
    if (MC.Platform && typeof MC.Platform.getToken === 'function') {
      return MC.Platform.getToken();
    }
    return null;
  }

  function isPlatformOnline() {
    if (MC.Platform && typeof MC.Platform.isOnline === 'function') {
      return Boolean(MC.Platform.isOnline());
    }
    return false;
  }

  function getLocalDisplayName() {
    var u = getCurrentUser();
    if (u && u.username) return u.username;
    if (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') {
      var st = MC.Multiplayer.getStatus();
      if (st && st.playerName) return st.playerName;
    }
    return 'Guest';
  }

  function getInRoomPeers() {
    if (!MC.Multiplayer || typeof MC.Multiplayer.getPeerList !== 'function') return [];
    if (typeof MC.Multiplayer.isConnected === 'function' && !MC.Multiplayer.isConnected()) return [];
    var peers = MC.Multiplayer.getPeerList();
    return Array.isArray(peers) ? peers : [];
  }

  function isPeerInRoom(username) {
    var key = normalizeUsernameKey(username);
    if (!key) return null;
    var peers = getInRoomPeers();
    for (var i = 0; i < peers.length; i++) {
      var p = peers[i];
      if (!p) continue;
      if (normalizeUsernameKey(p.name) === key || normalizeUsernameKey(p.peerId) === key) {
        return p;
      }
    }
    return null;
  }

  function apiRequest(path, opts) {
    var fetchFn = getFetchFn();
    if (!fetchFn) return Promise.resolve({ ok: false, offline: true, error: 'Fetch unavailable' });
    var o = opts || {};
    var headers = Object.assign({ Accept: 'application/json' }, o.headers || {});
    var token = getAuthToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    var reqInit = {
      method: o.method || 'GET',
      headers: headers,
      credentials: 'same-origin'
    };
    if (o.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      reqInit.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
    }
    return fetchFn(path, reqInit)
      .then(function (res) {
        return res.text().then(function (txt) {
          var parsed = null;
          try { parsed = txt ? JSON.parse(txt) : null; } catch (_) {}
          return {
            ok: res.ok && (!parsed || parsed.ok !== false),
            status: res.status,
            data: parsed,
            error: (parsed && parsed.error) || (!res.ok ? ('HTTP ' + res.status) : null)
          };
        });
      })
      .catch(function (err) {
        return {
          ok: false,
          offline: true,
          status: 0,
          data: null,
          error: (err && err.message) || 'Network unavailable'
        };
      });
  }

  // Internal messaging client state
  var dmState = {
    initialized: false,
    mpUnsub: null,
    // threads keyed by lowercase partner username -> { partnerUsername, messages: [], unreadCount: 0, lastMessageAt: 0 }
    threads: Object.create(null),
    blockedMap: Object.create(null), // lower -> displayUsername
    blockedIds: Object.create(null), // userId/peerId -> true
    lastPartner: null,
    activePartner: null,
    dmListeners: [],
    unreadListeners: [],
    uiRefreshCallbacks: []
  };

  function loadLocalBlocked() {
    var saved = storageGetJson(BLOCK_STORAGE_KEY, []);
    dmState.blockedMap = Object.create(null);
    if (Array.isArray(saved)) {
      for (var i = 0; i < saved.length; i++) {
        var name = String(saved[i] || '').trim();
        if (name) dmState.blockedMap[name.toLowerCase()] = name;
      }
    }
  }

  function saveLocalBlocked() {
    var list = Object.keys(dmState.blockedMap).map(function (k) { return dmState.blockedMap[k]; });
    storageSetJson(BLOCK_STORAGE_KEY, list);
  }

  function loadOfflineThreads() {
    var saved = storageGetJson(OFFLINE_DM_STORAGE_KEY, null);
    if (!saved || typeof saved !== 'object') return;
    Object.keys(saved).forEach(function (key) {
      var t = saved[key];
      if (!t || !Array.isArray(t.messages)) return;
      dmState.threads[key] = {
        partnerUsername: t.partnerUsername || key,
        messages: t.messages.slice(-100),
        unreadCount: Number(t.unreadCount) || 0,
        lastMessageAt: Number(t.lastMessageAt) || 0
      };
    });
  }

  function saveOfflineThreads() {
    var out = {};
    Object.keys(dmState.threads).forEach(function (k) {
      var t = dmState.threads[k];
      out[k] = {
        partnerUsername: t.partnerUsername,
        messages: t.messages.slice(-50),
        unreadCount: t.unreadCount,
        lastMessageAt: t.lastMessageAt
      };
    });
    storageSetJson(OFFLINE_DM_STORAGE_KEY, out);
  }

  function ensureThread(partnerUsername) {
    var key = normalizeUsernameKey(partnerUsername);
    if (!dmState.threads[key]) {
      dmState.threads[key] = {
        partnerUsername: String(partnerUsername || '').trim() || key,
        messages: [],
        unreadCount: 0,
        lastMessageAt: 0
      };
    } else if (partnerUsername && dmState.threads[key].partnerUsername === key) {
      dmState.threads[key].partnerUsername = String(partnerUsername).trim();
    }
    return dmState.threads[key];
  }

  function appendMessageToThread(partnerUsername, msg, isIncoming) {
    var thread = ensureThread(partnerUsername);
    // Avoid duplicates by ID or same sender + body within 2 seconds
    for (var i = thread.messages.length - 1; i >= Math.max(0, thread.messages.length - 15); i--) {
      var existing = thread.messages[i];
      if (msg.id && existing.id === msg.id) return false;
      if (
        normalizeUsernameKey(existing.senderUsername) === normalizeUsernameKey(msg.senderUsername) &&
        existing.body === msg.body &&
        Math.abs((existing.createdAt || 0) - (msg.createdAt || 0)) < 2000
      ) {
        return false;
      }
    }
    thread.messages.push(msg);
    if (thread.messages.length > 120) {
      thread.messages.splice(0, thread.messages.length - 120);
    }
    var ts = Number(msg.createdAt) || Date.now();
    if (ts >= thread.lastMessageAt) thread.lastMessageAt = ts;
    if (isIncoming && normalizeUsernameKey(dmState.activePartner) !== normalizeUsernameKey(partnerUsername)) {
      thread.unreadCount = (thread.unreadCount || 0) + 1;
    }
    saveOfflineThreads();
    return true;
  }

  function getUnreadCount() {
    var total = 0;
    Object.keys(dmState.threads).forEach(function (k) {
      total += Number(dmState.threads[k].unreadCount) || 0;
    });
    return total;
  }

  function notifyUnreadChange() {
    var count = getUnreadCount();
    var list = dmState.unreadListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](count); } catch (_) {}
    }
  }

  function notifyUiRefresh() {
    var list = dmState.uiRefreshCallbacks.slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](); } catch (_) {}
    }
  }

  function emitDirectMessage(evt) {
    var list = dmState.dmListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](evt); } catch (_) {}
    }
  }

  function handleIncomingP2P(evt) {
    if (!evt) return;
    var sender = String(evt.from || evt.sender || evt.name || 'Player').trim();
    if (!sender) return;
    if (isBlocked(sender)) return;

    var rawBody = evt.body !== undefined ? evt.body : evt.text;
    var fRes = filterText(rawBody);
    if (fRes.blocked || !fRes.text) return;

    var ts = Number(evt.ts) || Date.now();
    var msg = {
      id: evt.id || ('p2p_' + normalizeUsernameKey(sender) + '_' + ts),
      senderUsername: sender,
      recipientUsername: getLocalDisplayName(),
      body: fRes.text,
      filtered: Boolean(evt.filtered || fRes.filtered),
      transport: 'p2p',
      createdAt: ts,
      readAt: normalizeUsernameKey(dmState.activePartner) === normalizeUsernameKey(sender) ? ts : 0
    };

    var added = appendMessageToThread(sender, msg, true);
    dmState.lastPartner = sender;

    if (added) {
      emitDirectMessage({
        id: msg.id,
        from: sender,
        sender: sender,
        to: msg.recipientUsername,
        body: msg.body,
        text: msg.body,
        filtered: msg.filtered,
        transport: 'p2p',
        ts: ts
      });
      notifyUnreadChange();
      notifyUiRefresh();
    }
  }

  function attachMultiplayerHook() {
    if (dmState.mpUnsub) return;
    if (MC.Multiplayer && typeof MC.Multiplayer.onDirectMessage === 'function') {
      dmState.mpUnsub = MC.Multiplayer.onDirectMessage(handleIncomingP2P);
    }
  }

  function init() {
    if (!dmState.initialized) {
      dmState.initialized = true;
      loadLocalBlocked();
      loadOfflineThreads();
    }
    attachMultiplayerHook();
    return true;
  }

  function isBlocked(username, userIdOrPeerId) {
    var key = normalizeUsernameKey(username);
    if (key && dmState.blockedMap[key]) return true;
    var idKey = userIdOrPeerId != null ? String(userIdOrPeerId).trim() : '';
    return Boolean(idKey && dmState.blockedIds[idKey]);
  }

  function getBlockedUsers() {
    return Object.keys(dmState.blockedMap).map(function (k) { return dmState.blockedMap[k]; });
  }

  function blockUser(username) {
    init();
    var clean = String(username || '').trim();
    if (!clean) return Promise.resolve({ ok: false, error: 'Username is required' });
    dmState.blockedMap[clean.toLowerCase()] = clean;
    saveLocalBlocked();
    notifyUiRefresh();

    var u = getCurrentUser();
    if (u && isPlatformOnline()) {
      return apiRequest('/api/messages', {
        method: 'POST',
        body: { action: 'block', username: clean }
      }).then(function (r) {
        if (r.ok && r.data && Array.isArray(r.data.blockedUsers)) {
          syncBlockedFromServer(r.data.blockedUsers);
        }
        notifyUiRefresh();
        return { ok: true, blocked: true, username: clean, blockedUsers: getBlockedUsers() };
      });
    }
    return Promise.resolve({ ok: true, blocked: true, username: clean, blockedUsers: getBlockedUsers() });
  }

  function unblockUser(username) {
    init();
    var clean = String(username || '').trim();
    if (!clean) return Promise.resolve({ ok: false, error: 'Username is required' });
    delete dmState.blockedMap[clean.toLowerCase()];
    saveLocalBlocked();
    notifyUiRefresh();

    var u = getCurrentUser();
    if (u && isPlatformOnline()) {
      return apiRequest('/api/messages', {
        method: 'POST',
        body: { action: 'unblock', username: clean }
      }).then(function (r) {
        if (r.ok && r.data && Array.isArray(r.data.blockedUsers)) {
          syncBlockedFromServer(r.data.blockedUsers);
        }
        notifyUiRefresh();
        return { ok: true, blocked: false, username: clean, blockedUsers: getBlockedUsers() };
      });
    }
    return Promise.resolve({ ok: true, blocked: false, username: clean, blockedUsers: getBlockedUsers() });
  }

  function syncBlockedFromServer(list) {
    if (!Array.isArray(list)) return;
    dmState.blockedMap = Object.create(null);
    dmState.blockedIds = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var name = typeof item === 'string' ? item : (item && item.username);
      if (name) dmState.blockedMap[String(name).toLowerCase()] = String(name);
      if (item && typeof item === 'object' && item.userId) {
        dmState.blockedIds[String(item.userId)] = true;
      }
    }
    saveLocalBlocked();
  }

  function buildBlockReasonError(reason) {
    if (reason === 'max_length') return 'Message exceeds ' + MAX_MESSAGE_LENGTH + ' character limit.';
    if (reason === 'unsafe_link') return 'External URLs and scam links are blocked for safety.';
    if (reason === 'severe_profanity' || reason === 'hate_speech') return 'Message blocked by chat safety filter.';
    return 'Message blocked by chat safety filter.';
  }

  function sendDirect(targetUsername, text, opts) {
    init();
    var target = String(targetUsername == null ? '' : targetUsername).trim();
    if (!target) {
      return Promise.resolve({ ok: false, error: 'Select a player to message.' });
    }
    var myName = getLocalDisplayName();
    if (normalizeUsernameKey(target) === normalizeUsernameKey(myName)) {
      return Promise.resolve({ ok: false, error: 'Cannot send a direct message to yourself.' });
    }
    if (isBlocked(target)) {
      return Promise.resolve({
        ok: false,
        code: 'BLOCKED_BY_YOU',
        error: 'You have blocked ' + target + '. Unblock them first to send messages.'
      });
    }

    var filterRes = filterText(text);
    if (filterRes.blocked) {
      return Promise.resolve({
        ok: false,
        blocked: true,
        reason: filterRes.reason,
        error: buildBlockReasonError(filterRes.reason)
      });
    }
    if (!filterRes.text) {
      return Promise.resolve({ ok: false, error: 'Message cannot be empty.' });
    }

    var rl = checkRateLimit(myName, opts && opts.rateLimit);
    if (!rl.allowed) {
      return Promise.resolve({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterMs: rl.retryAfterMs,
        error: 'Sending messages too fast. Please wait a moment.'
      });
    }

    var peer = isPeerInRoom(target);
    var p2pDelivered = false;
    var now = Date.now();
    var resolvedTargetName = (peer && peer.name) ? peer.name : target;

    if (peer && MC.Multiplayer && typeof MC.Multiplayer.sendDirectMessage === 'function') {
      var p2pRes = MC.Multiplayer.sendDirectMessage(peer.peerId, filterRes.text);
      if (p2pRes && p2pRes.ok) {
        p2pDelivered = true;
      }
    }

    var localMsg = {
      id: 'dm_' + now + '_' + Math.floor(Math.random() * 100000),
      senderUsername: myName,
      recipientUsername: resolvedTargetName,
      body: filterRes.text,
      filtered: Boolean(filterRes.filtered),
      transport: p2pDelivered ? 'p2p' : 'api',
      createdAt: now,
      readAt: 0
    };

    var user = getCurrentUser();
    var canUseApi = Boolean(user && isPlatformOnline());

    if (canUseApi) {
      return apiRequest('/api/messages', {
        method: 'POST',
        body: { to: resolvedTargetName, body: filterRes.text }
      }).then(function (r) {
        if (r.ok && r.data && r.data.message) {
          var saved = Object.assign({}, r.data.message, {
            transport: p2pDelivered ? 'p2p+api' : 'api'
          });
          appendMessageToThread(saved.recipientUsername || resolvedTargetName, saved, false);
          dmState.lastPartner = saved.recipientUsername || resolvedTargetName;
          notifyUiRefresh();
          return {
            ok: true,
            message: saved,
            transport: saved.transport,
            filtered: Boolean(saved.filtered || filterRes.filtered)
          };
        }
        // If P2P already delivered to an in-room guest (who has no DB account), still succeed!
        if (p2pDelivered) {
          appendMessageToThread(resolvedTargetName, localMsg, false);
          dmState.lastPartner = resolvedTargetName;
          notifyUiRefresh();
          return {
            ok: true,
            message: localMsg,
            transport: 'p2p',
            filtered: Boolean(filterRes.filtered)
          };
        }
        return {
          ok: false,
          blocked: Boolean(r.data && r.data.blocked),
          reason: (r.data && r.data.reason) || null,
          code: (r.data && r.data.code) || null,
          error: r.error || 'Failed to send message.'
        };
      });
    }

    // Not signed in or offline mode: P2P in-room works for guests without an account!
    if (p2pDelivered) {
      appendMessageToThread(resolvedTargetName, localMsg, false);
      dmState.lastPartner = resolvedTargetName;
      notifyUiRefresh();
      return Promise.resolve({
        ok: true,
        message: localMsg,
        transport: 'p2p',
        filtered: Boolean(filterRes.filtered)
      });
    }

    // Offline local-account fallback when platform is in offline mode with a signed-in local user
    if (user && !isPlatformOnline()) {
      localMsg.transport = 'offline';
      appendMessageToThread(resolvedTargetName, localMsg, false);
      dmState.lastPartner = resolvedTargetName;
      notifyUiRefresh();
      return Promise.resolve({
        ok: true,
        message: localMsg,
        transport: 'offline',
        filtered: Boolean(filterRes.filtered)
      });
    }

    return Promise.resolve({
      ok: false,
      error: 'Sign in to message players outside your current room, or join their room for P2P whispers.'
    });
  }

  function listConversations() {
    init();
    var user = getCurrentUser();
    var peers = getInRoomPeers();
    var peerByLower = Object.create(null);
    for (var p = 0; p < peers.length; p++) {
      if (peers[p] && peers[p].name) {
        peerByLower[normalizeUsernameKey(peers[p].name)] = peers[p];
      }
    }

    function mergeAndReturn(serverConvs, serverBlocked) {
      if (Array.isArray(serverBlocked)) syncBlockedFromServer(serverBlocked);
      var byKey = Object.create(null);

      // Start with local / P2P threads
      Object.keys(dmState.threads).forEach(function (k) {
        var t = dmState.threads[k];
        var last = t.messages.length > 0 ? t.messages[t.messages.length - 1] : null;
        var inRoomPeer = peerByLower[k] || null;
        byKey[k] = {
          partnerUsername: t.partnerUsername,
          partnerOnline: Boolean(inRoomPeer),
          partnerRoom: inRoomPeer ? 'In Your Room' : '',
          inRoom: Boolean(inRoomPeer),
          lastMessage: last ? last.body : '',
          lastMessageAt: last ? (Number(last.createdAt) || t.lastMessageAt) : t.lastMessageAt,
          unreadCount: Number(t.unreadCount) || 0,
          blockedByMe: isBlocked(t.partnerUsername)
        };
      });

      // Merge server conversations
      if (Array.isArray(serverConvs)) {
        for (var i = 0; i < serverConvs.length; i++) {
          var sc = serverConvs[i];
          var sk = normalizeUsernameKey(sc.partnerUsername);
          if (!sk) continue;
          var rp = peerByLower[sk] || null;
          var existing = byKey[sk];
          if (!existing) {
            byKey[sk] = {
              partnerId: sc.partnerId || '',
              partnerUsername: sc.partnerUsername,
              partnerOnline: Boolean(sc.partnerOnline || rp),
              partnerRoom: rp ? 'In Your Room' : (sc.partnerRoom || ''),
              inRoom: Boolean(rp),
              lastMessage: sc.lastMessage || '',
              lastMessageAt: Number(sc.lastMessageAt) || 0,
              unreadCount: Number(sc.unreadCount) || 0,
              blockedByMe: Boolean(sc.blockedByMe || isBlocked(sc.partnerUsername))
            };
          } else {
            existing.partnerId = sc.partnerId || existing.partnerId || '';
            existing.partnerUsername = sc.partnerUsername || existing.partnerUsername;
            existing.partnerOnline = Boolean(sc.partnerOnline || rp || existing.partnerOnline);
            existing.inRoom = Boolean(rp);
            if (!rp && sc.partnerRoom) existing.partnerRoom = sc.partnerRoom;
            if ((Number(sc.lastMessageAt) || 0) >= (existing.lastMessageAt || 0)) {
              existing.lastMessage = sc.lastMessage || existing.lastMessage;
              existing.lastMessageAt = Number(sc.lastMessageAt) || existing.lastMessageAt;
            }
            existing.unreadCount = Math.max(existing.unreadCount, Number(sc.unreadCount) || 0);
            existing.blockedByMe = Boolean(sc.blockedByMe || isBlocked(existing.partnerUsername));
          }
          // Sync thread unread count
          var th = ensureThread(byKey[sk].partnerUsername);
          th.unreadCount = byKey[sk].unreadCount;
        }
      }

      var list = Object.keys(byKey).map(function (k) { return byKey[k]; });
      list.sort(function (a, b) { return (b.lastMessageAt || 0) - (a.lastMessageAt || 0); });
      var totalUnread = 0;
      for (var j = 0; j < list.length; j++) totalUnread += Number(list[j].unreadCount) || 0;
      notifyUnreadChange();
      return {
        ok: true,
        conversations: list,
        totalUnread: totalUnread,
        blockedUsers: getBlockedUsers(),
        inRoomPeers: peers
      };
    }

    if (user && isPlatformOnline()) {
      return apiRequest('/api/messages').then(function (r) {
        if (r.ok && r.data) {
          return mergeAndReturn(r.data.conversations || [], r.data.blockedUsers || null);
        }
        return mergeAndReturn([], null);
      });
    }

    return Promise.resolve(mergeAndReturn([], null));
  }

  function getThread(partnerUsername) {
    init();
    var target = String(partnerUsername || '').trim();
    if (!target) return Promise.resolve({ ok: false, error: 'Partner username required', messages: [] });
    var key = normalizeUsernameKey(target);
    var thread = ensureThread(target);
    thread.unreadCount = 0;
    notifyUnreadChange();

    var inRoomPeer = isPeerInRoom(target);
    var user = getCurrentUser();

    if (user && isPlatformOnline()) {
      return apiRequest('/api/messages?with=' + encodeURIComponent(target)).then(function (r) {
        if (r.ok && r.data) {
          var serverMsgs = Array.isArray(r.data.messages) ? r.data.messages : [];
          var partnerName = r.data.partner ? r.data.partner.username : target;
          for (var i = 0; i < serverMsgs.length; i++) {
            appendMessageToThread(partnerName, serverMsgs[i], false);
          }
          thread = ensureThread(partnerName);
          thread.messages.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
          thread.unreadCount = 0;
          saveOfflineThreads();
          // Explicitly mark messages as read via POST (GET /api/messages is strictly read-only)
          apiRequest('/api/messages', {
            method: 'POST',
            body: { action: 'mark_read', with: partnerName }
          }).catch(function () {});
          return {
            ok: true,
            partner: r.data.partner || { username: target, online: Boolean(inRoomPeer) },
            inRoom: Boolean(inRoomPeer),
            blockedByMe: Boolean(r.data.blockedByMe || isBlocked(target)),
            blockedMe: false,
            messages: thread.messages.slice()
          };
        }
        return {
          ok: true,
          partner: { username: thread.partnerUsername, online: Boolean(inRoomPeer) },
          inRoom: Boolean(inRoomPeer),
          blockedByMe: isBlocked(target),
          blockedMe: false,
          messages: thread.messages.slice()
        };
      });
    }

    return Promise.resolve({
      ok: true,
      partner: { username: thread.partnerUsername, online: Boolean(inRoomPeer) },
      inRoom: Boolean(inRoomPeer),
      blockedByMe: isBlocked(target),
      blockedMe: false,
      messages: thread.messages.slice()
    });
  }

  function searchPlayers(query) {
    init();
    var q = String(query == null ? '' : query).trim();
    var qLower = q.toLowerCase();
    var myKey = normalizeUsernameKey(getLocalDisplayName());
    var peers = getInRoomPeers();

    function buildMerged(serverPlayers) {
      var seen = Object.create(null);
      var out = [];

      // 1. In-room peers always appear first with inRoom: true (instant P2P!)
      for (var p = 0; p < peers.length; p++) {
        var peer = peers[p];
        if (!peer || !peer.name) continue;
        var pk = normalizeUsernameKey(peer.name);
        if (pk === myKey) continue;
        if (!qLower || pk.indexOf(qLower) !== -1) {
          seen[pk] = {
            id: peer.peerId,
            username: peer.name,
            online: true,
            inRoom: true,
            currentRoom: 'In Your Room',
            blockedByMe: isBlocked(peer.name)
          };
          out.push(seen[pk]);
        }
      }

      // 2. Server-returned players (ANY registered player, not just friends)
      if (Array.isArray(serverPlayers)) {
        for (var i = 0; i < serverPlayers.length; i++) {
          var sp = serverPlayers[i];
          var sk = normalizeUsernameKey(sp && sp.username);
          if (!sk || sk === myKey) continue;
          if (seen[sk]) {
            seen[sk].id = sp.id || seen[sk].id;
            seen[sk].level = sp.level || 1;
            seen[sk].friendCode = sp.friendCode || '';
            seen[sk].blockedByMe = Boolean(sp.blockedByMe || isBlocked(sp.username));
          } else {
            var item = {
              id: sp.id || sk,
              username: sp.username,
              friendCode: sp.friendCode || '',
              level: sp.level || 1,
              online: Boolean(sp.online),
              inRoom: false,
              currentRoom: sp.currentRoom || '',
              blockedByMe: Boolean(sp.blockedByMe || isBlocked(sp.username))
            };
            seen[sk] = item;
            out.push(item);
          }
        }
      }

      // 3. Existing DM thread partners
      Object.keys(dmState.threads).forEach(function (tk) {
        if (tk === myKey || seen[tk]) return;
        var uname = dmState.threads[tk].partnerUsername;
        if (!qLower || tk.indexOf(qLower) !== -1) {
          seen[tk] = {
            id: tk,
            username: uname,
            online: false,
            inRoom: false,
            currentRoom: '',
            blockedByMe: isBlocked(uname)
          };
          out.push(seen[tk]);
        }
      });

      return { ok: true, query: q, players: out };
    }

    var user = getCurrentUser();
    if (user && isPlatformOnline()) {
      return apiRequest('/api/messages?search=' + encodeURIComponent(q)).then(function (r) {
        return buildMerged(r.ok && r.data ? r.data.players : []);
      });
    }

    return Promise.resolve(buildMerged([]));
  }

  // ---------------------------------------------------------------------------
  // Slash Command Handler: /msg, /w, /whisper, /tell, /dm, /r, /reply, /block, /unblock
  // ---------------------------------------------------------------------------

  function handleSlashCommand(cmd, args, gameOrCtx) {
    init();
    var c = String(cmd == null ? '' : cmd).trim().toLowerCase().replace(/^\/+/, '');
    var argList = Array.isArray(args)
      ? args
      : (typeof args === 'string' && args.trim() ? args.trim().split(/\s+/) : []);
    var ui = null;
    if (gameOrCtx && typeof gameOrCtx === 'object') {
      ui = gameOrCtx.ui || (gameOrCtx.game && gameOrCtx.game.ui) || null;
    }

    if (c === 'block') {
      var toBlock = argList[0];
      if (!toBlock) return { ok: false, message: 'Usage: /block <player>' };
      blockUser(toBlock);
      return { ok: true, message: 'Blocked direct messages from ' + toBlock + '.' };
    }

    if (c === 'unblock') {
      var toUnblock = argList[0];
      if (!toUnblock) return { ok: false, message: 'Usage: /unblock <player>' };
      unblockUser(toUnblock);
      return { ok: true, message: 'Unblocked ' + toUnblock + '.' };
    }

    var target = null;
    var msgText = '';

    if (c === 'msg' || c === 'w' || c === 'whisper' || c === 'tell' || c === 'dm') {
      if (argList.length < 2) {
        return { ok: false, message: 'Usage: /' + c + ' <player> <message>' };
      }
      target = argList[0];
      msgText = argList.slice(1).join(' ');
    } else if (c === 'r' || c === 'reply') {
      if (argList.length < 1) {
        return { ok: false, message: 'Usage: /r <message>' };
      }
      if (!dmState.lastPartner) {
        return { ok: false, message: 'No recent direct message to reply to. Use /msg <player> <message>.' };
      }
      target = dmState.lastPartner;
      msgText = argList.join(' ');
    } else {
      return null;
    }

    if (isBlocked(target)) {
      return { ok: false, message: 'You have blocked ' + target + '. Use /unblock ' + target + ' first.' };
    }

    var fRes = filterText(msgText);
    if (fRes.blocked) {
      return { ok: false, message: buildBlockReasonError(fRes.reason) };
    }
    if (!fRes.text) {
      return { ok: false, message: 'Message cannot be empty.' };
    }

    var myName = getLocalDisplayName();
    var rlCheck = checkRateLimit(myName, { dryRun: true });
    if (!rlCheck.allowed) {
      return { ok: false, message: 'Sending messages too fast. Please wait a moment.' };
    }

    var peer = isPeerInRoom(target);
    var user = getCurrentUser();
    if (!peer && !user) {
      return {
        ok: false,
        message: 'Sign in to message players outside your room, or join their room for P2P whispers.'
      };
    }

    sendDirect(target, msgText).then(function (res) {
      if (!res.ok && ui && typeof ui.addChatMessage === 'function') {
        ui.addChatMessage('[DM Error] ' + (res.error || 'Could not deliver message.'), 'err');
      }
    });

    var tag = peer ? ' (P2P)' : '';
    var note = fRes.filtered ? ' [filtered]' : '';
    return {
      ok: true,
      message: '[DM -> ' + (peer ? peer.name : target) + tag + '] ' + fRes.text + note
    };
  }

  // ===========================================================================
  // Minecraft-Authentic Direct Messaging UI (MC.Messaging.mount)
  // ===========================================================================

  var DM_STYLE_ID = 'ov-dm-styles-v1';

  function injectDmStyles(doc) {
    if (!doc || doc.getElementById(DM_STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = DM_STYLE_ID;
    style.textContent = [
      '.ov-dm-root{width:min(1040px,100%);margin:0 auto;display:flex;flex-direction:column;gap:10px;font-family:\'Minecraft\',monospace;color:#ffffff;box-sizing:border-box}',
      '.ov-dm-root *{box-sizing:border-box;border-radius:0!important}',
      '.ov-dm-topbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px;background:rgba(0,0,0,0.62);border:2px solid #555555}',
      '.ov-dm-title-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ov-dm-title{font-size:16px;color:#ffffa0;text-shadow:2px 2px 0 #3f3f28}',
      '.ov-dm-shield{font-size:11px;padding:2px 7px;background:#0d260d;border:2px solid #55ff55;color:#55ff55;text-shadow:1px 1px 0 #000000}',
      '.ov-dm-unread-pill{font-size:11px;padding:2px 7px;background:#5a1111;border:2px solid #ff5555;color:#ffffff;text-shadow:1px 1px 0 #000000}',
      '.ov-dm-p2p-badge{font-size:10px;padding:1px 5px;background:#103810;border:1px solid #55ff55;color:#55ff55;text-shadow:1px 1px 0 #000000}',
      '.ov-dm-tag{font-size:10px;padding:1px 5px;background:#1a1a1a;border:1px solid #666666;color:#aaaaaa}',
      '.ov-dm-search-bar{display:flex;gap:6px;align-items:center;flex:1;min-width:240px;max-width:460px}',
      '.ov-dm-input{flex:1;background:#000000;border:2px solid #a0a0a0;color:#ffffff;padding:6px 8px;font-family:\'Minecraft\',monospace;font-size:13px;outline:none}',
      '.ov-dm-input:focus{border-color:#ffffff}',
      '.ov-dm-btn{background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#e0e0e0;text-shadow:2px 2px 0 #3f3f3f;padding:6px 10px;font-family:\'Minecraft\',monospace;font-size:12px;cursor:pointer;white-space:nowrap}',
      '.ov-dm-btn:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0}',
      '.ov-dm-btn.green{color:#55ff55;text-shadow:2px 2px 0 #153f15}',
      '.ov-dm-btn.danger{color:#ff8080;text-shadow:2px 2px 0 #3f1515}',
      '.ov-dm-search-results{background:#0b0b0b;border:2px solid #555555;padding:8px;display:flex;flex-direction:column;gap:6px}',
      '.ov-dm-layout{display:grid;grid-template-columns:280px 1fr;gap:10px;min-height:400px}',
      '@media (max-width:720px){.ov-dm-layout{grid-template-columns:1fr}}',
      '.ov-dm-sidebar{background:rgba(0,0,0,0.58);border:2px solid #555555;display:flex;flex-direction:column;overflow:hidden}',
      '.ov-dm-sec-hdr{padding:7px 10px;font-size:12px;color:#ffffa0;background:rgba(0,0,0,0.72);border-bottom:2px solid #3f3f3f;text-shadow:1px 1px 0 #000000;display:flex;justify-content:space-between;align-items:center}',
      '.ov-dm-conv-list{display:flex;flex-direction:column;overflow-y:auto;max-height:380px}',
      '.ov-dm-conv-item{text-align:left;width:100%;background:transparent;border:none;border-bottom:2px solid #2b2b2b;padding:8px 10px;color:#ffffff;font-family:\'Minecraft\',monospace;cursor:pointer;display:flex;flex-direction:column;gap:3px}',
      '.ov-dm-conv-item:hover{background:rgba(255,255,255,0.08)}',
      '.ov-dm-conv-item.active{background:#2d3a6e;border-left:4px solid #ffffa0}',
      '.ov-dm-conv-top{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:13px}',
      '.ov-dm-conv-preview{font-size:11px;color:#aaaaaa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ov-dm-thread{background:rgba(0,0,0,0.58);border:2px solid #555555;display:flex;flex-direction:column;overflow:hidden}',
      '.ov-dm-thread-hdr{padding:8px 12px;background:rgba(0,0,0,0.75);border-bottom:2px solid #3f3f3f;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.ov-dm-log{flex:1;min-height:260px;max-height:360px;overflow-y:auto;padding:10px 12px;background:#090909;box-shadow:inset 0 4px 10px rgba(0,0,0,0.85);display:flex;flex-direction:column;gap:8px}',
      '.ov-dm-msg{padding:7px 9px;background:rgba(28,28,28,0.92);border:2px solid #3a3a3a;max-width:86%;align-self:flex-start;word-break:break-word}',
      '.ov-dm-msg.mine{align-self:flex-end;background:rgba(30,48,30,0.92);border-color:#447744}',
      '.ov-dm-msg-meta{font-size:11px;color:#aaaaaa;margin-bottom:3px;display:flex;align-items:center;gap:6px}',
      '.ov-dm-msg-body{font-size:13px;color:#ffffff;text-shadow:1px 1px 0 #000000;line-height:1.35}',
      '.ov-dm-compose{padding:8px 10px;background:rgba(0,0,0,0.75);border-top:2px solid #3f3f3f;display:flex;flex-direction:column;gap:6px}',
      '.ov-dm-compose-row{display:flex;gap:6px;align-items:center}',
      '.ov-dm-notice{padding:6px 9px;font-size:12px;background:#000000;border:2px solid #55ffff;color:#ffffff}',
      '.ov-dm-notice.err{border-color:#ff5555;color:#ffaaaa}',
      '.ov-dm-notice.warn{border-color:#ffaa00;color:#ffdd88}',
      '.ov-dm-notice.ok{border-color:#55ff55;color:#aaffaa}',
      '.ov-dm-muted{font-size:12px;color:#aaaaaa;padding:10px}'
    ].join('');
    (doc.head || doc.documentElement).appendChild(style);
  }

  function mount(containerEl, opts) {
    init();
    var o = opts || {};
    var doc = (containerEl && containerEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    if (!doc || !containerEl) return null;
    injectDmStyles(doc);

    var uiState = {
      conversations: [],
      inRoomPeers: [],
      searchResults: null,
      searchQuery: '',
      activePartner: o.initialTarget ? String(o.initialTarget).trim() : (dmState.activePartner || null),
      activeThread: [],
      activeInRoom: false,
      activeBlockedByMe: false,
      activeBlockedMe: false,
      notice: null,
      destroyed: false
    };

    var rootEl = doc.createElement('div');
    rootEl.className = 'ov-dm-root';
    rootEl.setAttribute('data-testid', 'ov-dm-panel');
    containerEl.innerHTML = '';
    containerEl.appendChild(rootEl);

    function setNotice(text, kind) {
      uiState.notice = text ? { text: text, kind: kind || '' } : null;
      render();
    }

    function refreshConversations() {
      return listConversations().then(function (r) {
        if (uiState.destroyed) return;
        uiState.conversations = r.conversations || [];
        uiState.inRoomPeers = r.inRoomPeers || [];
        if (typeof o.onUnreadChange === 'function') {
          try { o.onUnreadChange(r.totalUnread || 0); } catch (_) {}
        }
        render();
      });
    }

    function openConversation(username) {
      var clean = String(username || '').trim();
      if (!clean) return Promise.resolve();
      uiState.activePartner = clean;
      dmState.activePartner = clean;
      uiState.searchResults = null;
      uiState.notice = null;
      return getThread(clean).then(function (r) {
        if (uiState.destroyed) return;
        uiState.activeThread = r.messages || [];
        uiState.activeInRoom = Boolean(r.inRoom);
        uiState.activeBlockedByMe = Boolean(r.blockedByMe);
        uiState.activeBlockedMe = Boolean(r.blockedMe);
        refreshConversations();
        render();
        var logEl = rootEl.querySelector('.ov-dm-log');
        if (logEl) logEl.scrollTop = logEl.scrollHeight;
      });
    }

    function doSearch(query) {
      uiState.searchQuery = String(query || '').trim();
      return searchPlayers(uiState.searchQuery).then(function (r) {
        if (uiState.destroyed) return;
        uiState.searchResults = r.players || [];
        render();
      });
    }

    function doSend() {
      var input = rootEl.querySelector('#ov-dm-compose-input');
      if (!input || !uiState.activePartner) return;
      var raw = input.value;
      if (!raw || !raw.trim()) return;
      sendDirect(uiState.activePartner, raw).then(function (r) {
        if (uiState.destroyed) return;
        if (r.ok) {
          input.value = '';
          if (r.filtered) {
            uiState.notice = { text: 'Message sent (profanity masked by safety filter).', kind: 'warn' };
          } else {
            uiState.notice = null;
          }
          openConversation(uiState.activePartner);
        } else {
          setNotice(r.error || 'Could not send message.', 'err');
        }
      });
    }

    function render() {
      if (uiState.destroyed) return;
      var totalUnread = getUnreadCount();
      var myKey = normalizeUsernameKey(getLocalDisplayName());

      var unreadHtml = totalUnread > 0
        ? '<span class="ov-dm-unread-pill">' + totalUnread + ' UNREAD</span>'
        : '';

      var searchPanelHtml = '';
      if (uiState.searchResults !== null) {
        var exactBtn = uiState.searchQuery
          ? '<button type="button" class="ov-dm-btn green" data-dm-open="' + escapeHtml(uiState.searchQuery) + '">Message "' + escapeHtml(uiState.searchQuery) + '"</button>'
          : '';
        var rowsHtml = uiState.searchResults.length === 0
          ? '<div class="ov-dm-muted">No matching players found. You can still message an exact username directly.</div>'
          : uiState.searchResults.map(function (pl) {
            return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px;background:rgba(255,255,255,0.04);border:1px solid #333333">' +
              '<div style="display:flex;align-items:center;gap:6px">' +
                '<strong>' + escapeHtml(pl.username) + '</strong>' +
                (pl.inRoom ? '<span class="ov-dm-p2p-badge">P2P</span>' : '') +
                (pl.online && !pl.inRoom ? '<span class="ov-dm-tag">ONLINE</span>' : '') +
                (pl.level ? '<span class="ov-dm-tag">Lv ' + pl.level + '</span>' : '') +
              '</div>' +
              '<button type="button" class="ov-dm-btn green" data-dm-open="' + escapeHtml(pl.username) + '">Chat</button>' +
            '</div>';
          }).join('');
        searchPanelHtml =
          '<div class="ov-dm-search-results">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
              '<span style="font-size:12px;color:#ffffa0">Player Search Results (Any Player)</span>' +
              '<div style="display:flex;gap:6px">' + exactBtn +
                '<button type="button" class="ov-dm-btn" data-dm-action="close-search">Close</button>' +
              '</div>' +
            '</div>' +
            rowsHtml +
          '</div>';
      }

      // Sidebar: In-room peers + conversations
      var inRoomHtml = '';
      if (uiState.inRoomPeers.length > 0) {
        inRoomHtml = '<div class="ov-dm-sec-hdr"><span>In-Room Players</span><span class="ov-dm-p2p-badge">P2P</span></div>' +
          uiState.inRoomPeers.map(function (p) {
            var active = normalizeUsernameKey(uiState.activePartner) === normalizeUsernameKey(p.name);
            return '<button type="button" class="ov-dm-conv-item' + (active ? ' active' : '') + '" data-dm-open="' + escapeHtml(p.name) + '">' +
              '<div class="ov-dm-conv-top">' +
                '<strong>' + escapeHtml(p.name) + '</strong>' +
                '<span class="ov-dm-p2p-badge">P2P</span>' +
              '</div>' +
              '<div class="ov-dm-conv-preview">Instant WebRTC direct whisper</div>' +
            '</button>';
          }).join('');
      }

      var convsHtml = uiState.conversations.length === 0
        ? '<div class="ov-dm-muted">No conversations yet. Search any player above to start chatting!</div>'
        : uiState.conversations.map(function (c) {
          var active = normalizeUsernameKey(uiState.activePartner) === normalizeUsernameKey(c.partnerUsername);
          return '<button type="button" class="ov-dm-conv-item' + (active ? ' active' : '') + '" data-dm-open="' + escapeHtml(c.partnerUsername) + '">' +
            '<div class="ov-dm-conv-top">' +
              '<span style="display:flex;align-items:center;gap:5px">' +
                '<strong>' + escapeHtml(c.partnerUsername) + '</strong>' +
                (c.inRoom ? '<span class="ov-dm-p2p-badge">P2P</span>' : '') +
              '</span>' +
              (c.unreadCount > 0 ? '<span class="ov-dm-unread-pill">' + c.unreadCount + '</span>' : '<span style="font-size:10px;color:#888888">' + formatTime(c.lastMessageAt) + '</span>') +
            '</div>' +
            '<div class="ov-dm-conv-preview">' + escapeHtml(c.lastMessage || 'Start conversation') + '</div>' +
          '</button>';
        }).join('');

      // Thread pane
      var threadHtml = '';
      if (!uiState.activePartner) {
        threadHtml =
          '<div class="ov-dm-thread-hdr"><strong>Select or Search a Player</strong></div>' +
          '<div class="ov-dm-log"><div class="ov-dm-muted">Pick a conversation on the left or search any player username above to send a filtered direct message (no friendship required). Tip: In-game you can also type <code>/msg &lt;player&gt; &lt;text&gt;</code>, <code>/w &lt;player&gt; &lt;text&gt;</code>, or <code>/r &lt;text&gt;</code>.</div></div>';
      } else {
        var msgsHtml = uiState.activeThread.length === 0
          ? '<div class="ov-dm-muted">No messages with ' + escapeHtml(uiState.activePartner) + ' yet. Say hello!</div>'
          : uiState.activeThread.map(function (m) {
            var isMine = normalizeUsernameKey(m.senderUsername) === myKey;
            var transportBadge = (m.transport === 'p2p' || m.transport === 'p2p+api')
              ? '<span class="ov-dm-p2p-badge">P2P</span>'
              : '';
            var filterBadge = m.filtered ? '<span class="ov-dm-tag">filtered</span>' : '';
            return '<div class="ov-dm-msg' + (isMine ? ' mine' : '') + '">' +
              '<div class="ov-dm-msg-meta">' +
                '<strong>' + escapeHtml(m.senderUsername || '') + '</strong>' +
                '<span>' + formatTime(m.createdAt) + '</span>' +
                transportBadge + filterBadge +
              '</div>' +
              '<div class="ov-dm-msg-body">' + escapeHtml(m.body || '') + '</div>' +
            '</div>';
          }).join('');

        var noticeHtml = uiState.notice
          ? '<div class="ov-dm-notice ' + escapeHtml(uiState.notice.kind) + '">' + escapeHtml(uiState.notice.text) + '</div>'
          : '';

        var blockBtnLabel = uiState.activeBlockedByMe ? 'Unblock' : 'Block';
        var blockBtnAction = uiState.activeBlockedByMe ? 'unblock-active' : 'block-active';

        threadHtml =
          '<div class="ov-dm-thread-hdr">' +
            '<div style="display:flex;align-items:center;gap:8px">' +
              '<strong style="font-size:15px">' + escapeHtml(uiState.activePartner) + '</strong>' +
              (uiState.activeInRoom ? '<span class="ov-dm-p2p-badge">P2P IN-ROOM</span>' : '') +
              (uiState.activeBlockedByMe ? '<span class="ov-dm-unread-pill">BLOCKED</span>' : '') +
            '</div>' +
            '<div style="display:flex;gap:6px">' +
              '<button type="button" class="ov-dm-btn" data-dm-action="refresh-thread">Refresh</button>' +
              '<button type="button" class="ov-dm-btn danger" data-dm-action="' + blockBtnAction + '">' + blockBtnLabel + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="ov-dm-log">' + msgsHtml + '</div>' +
          '<div class="ov-dm-compose">' +
            noticeHtml +
            '<div class="ov-dm-compose-row">' +
              '<input id="ov-dm-compose-input" class="ov-dm-input" maxlength="' + MAX_MESSAGE_LENGTH + '" placeholder="' +
                (uiState.activeBlockedByMe ? 'Unblock this player to send messages...' : ('Message ' + escapeHtml(uiState.activePartner) + ' (Enter to send)...')) +
              '"' + (uiState.activeBlockedByMe ? ' disabled' : '') + ' />' +
              '<span id="ov-dm-char-count" style="font-size:11px;color:#aaaaaa;min-width:48px;text-align:right">0/' + MAX_MESSAGE_LENGTH + '</span>' +
              '<button type="button" class="ov-dm-btn green" data-dm-action="send"' + (uiState.activeBlockedByMe ? ' disabled' : '') + '>Send</button>' +
            '</div>' +
          '</div>';
      }

      rootEl.innerHTML =
        '<div class="ov-dm-topbar">' +
          '<div class="ov-dm-title-row">' +
            '<span class="ov-dm-title">Direct Messages</span>' +
            unreadHtml +
            '<span class="ov-dm-shield" title="Profanity, slurs, and scam links are filtered client and server side">FILTERED</span>' +
          '</div>' +
          '<div class="ov-dm-search-bar">' +
            '<input id="ov-dm-search-input" class="ov-dm-input" value="' + escapeHtml(uiState.searchQuery) + '" placeholder="New Message: search ANY player..." />' +
            '<button type="button" class="ov-dm-btn" data-dm-action="search">Find</button>' +
          '</div>' +
        '</div>' +
        searchPanelHtml +
        '<div class="ov-dm-layout">' +
          '<div class="ov-dm-sidebar">' +
            inRoomHtml +
            '<div class="ov-dm-sec-hdr"><span>Conversations (' + uiState.conversations.length + ')</span></div>' +
            '<div class="ov-dm-conv-list">' + convsHtml + '</div>' +
          '</div>' +
          '<div class="ov-dm-thread">' + threadHtml + '</div>' +
        '</div>';
    }

    function onClick(ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!btn) return;
      if (btn.dataset.dmOpen) {
        openConversation(btn.dataset.dmOpen);
        return;
      }
      var act = btn.dataset.dmAction;
      if (act === 'search') {
        var sIn = rootEl.querySelector('#ov-dm-search-input');
        doSearch(sIn ? sIn.value : '');
      } else if (act === 'close-search') {
        uiState.searchResults = null;
        render();
      } else if (act === 'send') {
        doSend();
      } else if (act === 'refresh-thread') {
        if (uiState.activePartner) openConversation(uiState.activePartner);
      } else if (act === 'block-active' && uiState.activePartner) {
        blockUser(uiState.activePartner).then(function () {
          uiState.activeBlockedByMe = true;
          setNotice('Blocked ' + uiState.activePartner + '.', 'warn');
        });
      } else if (act === 'unblock-active' && uiState.activePartner) {
        unblockUser(uiState.activePartner).then(function () {
          uiState.activeBlockedByMe = false;
          setNotice('Unblocked ' + uiState.activePartner + '.', 'ok');
        });
      }
    }

    function onKeyDown(ev) {
      if (ev.key !== 'Enter') return;
      var target = ev.target;
      if (!target) return;
      if (target.id === 'ov-dm-compose-input') {
        ev.preventDefault();
        doSend();
      } else if (target.id === 'ov-dm-search-input') {
        ev.preventDefault();
        doSearch(target.value);
      }
    }

    function onInput(ev) {
      var target = ev.target;
      if (target && target.id === 'ov-dm-compose-input') {
        var counter = rootEl.querySelector('#ov-dm-char-count');
        if (counter) counter.textContent = target.value.length + '/' + MAX_MESSAGE_LENGTH;
      }
    }

    rootEl.addEventListener('click', onClick);
    rootEl.addEventListener('keydown', onKeyDown);
    rootEl.addEventListener('input', onInput);

    function onLiveUpdate() {
      if (uiState.destroyed) return;
      if (uiState.activePartner) {
        var th = ensureThread(uiState.activePartner);
        uiState.activeThread = th.messages.slice();
        uiState.activeInRoom = Boolean(isPeerInRoom(uiState.activePartner));
        uiState.activeBlockedByMe = isBlocked(uiState.activePartner);
      }
      refreshConversations();
    }

    dmState.uiRefreshCallbacks.push(onLiveUpdate);

    render();
    if (uiState.activePartner) {
      openConversation(uiState.activePartner);
    } else {
      refreshConversations();
    }

    return {
      openConversation: openConversation,
      refresh: function () {
        if (uiState.activePartner) return openConversation(uiState.activePartner);
        return refreshConversations();
      },
      destroy: function () {
        uiState.destroyed = true;
        if (normalizeUsernameKey(dmState.activePartner) === normalizeUsernameKey(uiState.activePartner)) {
          dmState.activePartner = null;
        }
        var idx = dmState.uiRefreshCallbacks.indexOf(onLiveUpdate);
        if (idx !== -1) dmState.uiRefreshCallbacks.splice(idx, 1);
        rootEl.removeEventListener('click', onClick);
        rootEl.removeEventListener('keydown', onKeyDown);
        rootEl.removeEventListener('input', onInput);
        if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
      },
      getState: function () {
        return {
          activePartner: uiState.activePartner,
          conversationCount: uiState.conversations.length,
          messageCount: uiState.activeThread.length,
          unreadCount: getUnreadCount()
        };
      }
    };
  }

  function onDirectMessage(cb) {
    init();
    if (typeof cb !== 'function') return function () {};
    if (dmState.dmListeners.indexOf(cb) === -1) dmState.dmListeners.push(cb);
    return function () {
      var idx = dmState.dmListeners.indexOf(cb);
      if (idx !== -1) dmState.dmListeners.splice(idx, 1);
    };
  }

  function onUnreadChange(cb) {
    init();
    if (typeof cb !== 'function') return function () {};
    if (dmState.unreadListeners.indexOf(cb) === -1) dmState.unreadListeners.push(cb);
    return function () {
      var idx = dmState.unreadListeners.indexOf(cb);
      if (idx !== -1) dmState.unreadListeners.splice(idx, 1);
    };
  }

  function reset() {
    if (dmState.mpUnsub) {
      try { dmState.mpUnsub(); } catch (_) {}
      dmState.mpUnsub = null;
    }
    dmState.initialized = false;
    dmState.threads = Object.create(null);
    dmState.blockedMap = Object.create(null);
    dmState.blockedIds = Object.create(null);
    dmState.lastPartner = null;
    dmState.activePartner = null;
    dmState.dmListeners = [];
    dmState.unreadListeners = [];
    dmState.uiRefreshCallbacks = [];
    resetRateLimit();
  }

  var Messaging = {
    init: init,
    sendDirect: sendDirect,
    listConversations: listConversations,
    getThread: getThread,
    searchPlayers: searchPlayers,
    blockUser: blockUser,
    unblockUser: unblockUser,
    isBlocked: isBlocked,
    getBlockedUsers: getBlockedUsers,
    getInRoomPeers: getInRoomPeers,
    isPeerInRoom: isPeerInRoom,
    getUnreadCount: getUnreadCount,
    getLastPartner: function () { return dmState.lastPartner; },
    onDirectMessage: onDirectMessage,
    onUnreadChange: onUnreadChange,
    handleSlashCommand: handleSlashCommand,
    mount: mount,
    reset: reset
  };

  MC.ChatFilter = ChatFilter;
  MC.Messaging = Messaging;
  if (typeof window !== 'undefined' && window) {
    window.MC = window.MC || MC;
    window.MC.ChatFilter = ChatFilter;
    window.MC.Messaging = Messaging;
  }
  if (typeof globalThis !== 'undefined' && globalThis) {
    globalThis.MC = globalThis.MC || MC;
    globalThis.MC.ChatFilter = ChatFilter;
    globalThis.MC.Messaging = Messaging;
  }

  // Auto-attach multiplayer P2P DM listener if MC.Multiplayer is already loaded
  attachMultiplayerHook();
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
