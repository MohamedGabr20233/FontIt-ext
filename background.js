importScripts('shared.js', 'fontdb.js');

const META_URL = 'https://fonts.google.com/metadata/fonts';
const CACHE_KEY = 'fontList.v2';
const CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // one week

// Subsets downloaded up front as binary data (works even when the page's CSP
// blocks fonts.gstatic.com). The popup adds the scripts it detects on the page
// (e.g. arabic) via spec.subsets. Everything else is registered by URL and loads lazily.
const EAGER_SUBSETS = ['latin', 'latin-ext'];

// Used when the Google Fonts catalog can't be reached.
// [family, category, weights or {min,max} axis, hasItalic, extra subsets]
const FALLBACK = [
  ['Inter', 'Sans Serif', { min: 100, max: 900 }, true],
  ['Roboto', 'Sans Serif', { min: 100, max: 900 }, true],
  ['Open Sans', 'Sans Serif', { min: 300, max: 800 }, true],
  ['Lato', 'Sans Serif', [100, 300, 400, 700, 900], true],
  ['Montserrat', 'Sans Serif', { min: 100, max: 900 }, true],
  ['Poppins', 'Sans Serif', [100, 200, 300, 400, 500, 600, 700, 800, 900], true],
  ['Raleway', 'Sans Serif', { min: 100, max: 900 }, true],
  ['Nunito', 'Sans Serif', { min: 200, max: 1000 }, true],
  ['DM Sans', 'Sans Serif', { min: 100, max: 1000 }, true],
  ['Work Sans', 'Sans Serif', { min: 100, max: 900 }, true],
  ['Rubik', 'Sans Serif', { min: 300, max: 900 }, true],
  ['Manrope', 'Sans Serif', { min: 200, max: 800 }, false],
  ['Space Grotesk', 'Sans Serif', { min: 300, max: 700 }, false],
  ['IBM Plex Sans', 'Sans Serif', [100, 200, 300, 400, 500, 600, 700], true],
  ['Noto Sans', 'Sans Serif', { min: 100, max: 900 }, true],
  ['Oswald', 'Sans Serif', { min: 200, max: 700 }, false],
  ['Playfair Display', 'Serif', { min: 400, max: 900 }, true],
  ['Merriweather', 'Serif', [300, 400, 700, 900], true],
  ['Lora', 'Serif', { min: 400, max: 700 }, true],
  ['Source Serif 4', 'Serif', { min: 200, max: 900 }, true],
  ['EB Garamond', 'Serif', { min: 400, max: 800 }, true],
  ['Crimson Pro', 'Serif', { min: 200, max: 900 }, true],
  ['Libre Baskerville', 'Serif', [400, 700], true],
  ['Bebas Neue', 'Display', [400], false],
  ['Abril Fatface', 'Display', [400], false],
  ['Lobster', 'Display', [400], false],
  ['Pacifico', 'Handwriting', [400], false],
  ['Dancing Script', 'Handwriting', { min: 400, max: 700 }, false],
  ['Caveat', 'Handwriting', { min: 400, max: 700 }, false],
  ['JetBrains Mono', 'Monospace', { min: 100, max: 800 }, true],
  ['Fira Code', 'Monospace', { min: 300, max: 700 }, false],
  ['Source Code Pro', 'Monospace', { min: 200, max: 900 }, true],
  ['IBM Plex Mono', 'Monospace', [100, 200, 300, 400, 500, 600, 700], true],
  ['Cairo', 'Sans Serif', { min: 200, max: 1000 }, false, ['arabic']],
  ['Tajawal', 'Sans Serif', [200, 300, 400, 500, 700, 800, 900], false, ['arabic']],
  ['Almarai', 'Sans Serif', [300, 400, 700, 800], false, ['arabic']],
  ['IBM Plex Sans Arabic', 'Sans Serif', [100, 200, 300, 400, 500, 600, 700], false, ['arabic']],
  ['Noto Kufi Arabic', 'Sans Serif', { min: 100, max: 900 }, false, ['arabic']],
  ['Readex Pro', 'Sans Serif', { min: 160, max: 700 }, false, ['arabic']],
  ['Amiri', 'Serif', [400, 700], true, ['arabic']],
  ['Noto Naskh Arabic', 'Serif', { min: 400, max: 700 }, false, ['arabic']],
  ['Changa', 'Sans Serif', { min: 200, max: 800 }, false, ['arabic']],
].map(([family, category, w, italic, extra = []], i) => {
  const axis = Array.isArray(w) ? null : w;
  const weights = axis ? stepWeights(axis) : w;
  const subsets = ['latin', 'latin-ext', ...extra];
  return { family, category, popularity: i + 1, weights, italics: italic ? weights : [], axis, subsets };
});

function stepWeights(axis) {
  const out = [];
  for (let w = 100; w <= 900; w += 100) if (w >= axis.min && w <= axis.max) out.push(w);
  return out.length ? out : [axis.min];
}

function normalizeFamily(f) {
  const weights = [];
  const italics = [];
  for (const key of Object.keys(f.fonts || {})) {
    const m = /^(\d+)(i?)$/.exec(key);
    if (m) (m[2] ? italics : weights).push(Number(m[1]));
  }
  const wght = (f.axes || []).find((a) => a.tag === 'wght');
  const byNum = (a, b) => a - b;
  return {
    family: f.family,
    category: f.category || 'Sans Serif',
    popularity: typeof f.popularity === 'number' ? f.popularity : 1e6,
    weights: weights.sort(byNum),
    italics: italics.sort(byNum),
    axis: wght ? { min: wght.min, max: wght.max } : null,
    subsets: (f.subsets || []).filter((s) => s !== 'menu'),
  };
}

async function getFontList(force = false) {
  const { [CACHE_KEY]: cached } = await chrome.storage.local.get(CACHE_KEY);
  if (!force && cached && Date.now() - cached.time < CACHE_TTL) {
    return { fonts: cached.fonts, source: 'cache' };
  }
  try {
    const res = await fetch(META_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = (await res.text()).replace(/^\)\]\}'\s*/, '');
    const data = JSON.parse(text);
    const fonts = (data.familyMetadataList || [])
      .map(normalizeFamily)
      .filter((f) => f.weights.length || f.italics.length || f.axis)
      .sort((a, b) => a.popularity - b.popularity);
    if (!fonts.length) throw new Error('Empty catalog');
    await chrome.storage.local.set({ [CACHE_KEY]: { time: Date.now(), fonts } });
    return { fonts, source: 'live' };
  } catch (err) {
    console.warn('[FontIt] catalog fetch failed:', err);
    if (cached) return { fonts: cached.fonts, source: 'stale-cache' };
    return { fonts: FALLBACK, source: 'fallback' };
  }
}

// ---- Font file download -------------------------------------------------

const faceCache = new Map();
const FACE_CACHE_MAX = 40;

// Best usable file from a src: list (woff2 > woff > ttf/otf), resolved against the CSS URL.
function pickSrc(body, baseUrl) {
  const srcDecl = /src\s*:\s*([^;]+);/.exec(body);
  if (!srcDecl) return null;
  const re = /url\(\s*(['"]?)([^'")]+)\1\s*\)\s*(?:format\(\s*['"]?([\w-]+)['"]?\s*\))?/g;
  const candidates = [...srcDecl[1].matchAll(re)].map((m) => ({
    url: m[2],
    format: (m[3] || m[2].split('?')[0].split('.').pop() || '').toLowerCase(),
  }));
  const rank = (f) =>
    f.startsWith('woff2') ? 0 : f.startsWith('woff') ? 1 : /truetype|opentype|ttf|otf/.test(f) ? 2 : 9;
  const best = candidates
    .filter((c) => rank(c.format) < 9)
    .sort((a, b) => rank(a.format) - rank(b.format))[0];
  if (!best) return null;
  try {
    return new URL(best.url, baseUrl || undefined).href;
  } catch {
    return null;
  }
}

function parseFontFaces(css, baseUrl) {
  const re = /(?:\/\*\s*([^*]*?)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g;
  const out = [];
  let m;
  while ((m = re.exec(css))) {
    const body = m[2];
    const prop = (name) => {
      const hit = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(body);
      return hit ? hit[1].trim() : undefined;
    };
    const url = pickSrc(body, baseUrl);
    if (!url) continue;
    out.push({
      family: (prop('font-family') || '').replace(/['"]/g, '').trim(),
      subset: (m[1] || '').trim(),
      style: prop('font-style') || 'normal',
      weight: prop('font-weight') || '400',
      unicodeRange: prop('unicode-range'),
      url,
    });
  }
  return out;
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// ---- Embedded stylesheets (any font CSS link the user pastes) -----------

const cssCache = new Map();

async function fetchStylesheet(url) {
  if (cssCache.has(url)) return cssCache.get(url);
  if (!/^https:\/\//i.test(url)) throw new Error('Only https:// stylesheet links are supported');
  const host = new URL(url).host;
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(`Couldn't load ${host} (offline, or the server blocks extensions)`);
  }
  if (!res.ok) throw new Error(`${host} returned HTTP ${res.status}`);
  const css = await res.text();
  if (!/@font-face/i.test(css)) throw new Error(`${host}: no @font-face rules. Is it a font stylesheet?`);
  cssCache.set(url, css);
  return css;
}

// Families a stylesheet defines, with the weights and styles it provides.
async function inspectStylesheet(url) {
  const blocks = parseFontFaces(await fetchStylesheet(url), url);
  const map = new Map();
  for (const b of blocks) {
    if (!b.family) continue;
    const f = map.get(b.family) || {
      family: b.family, weights: new Set(), italics: new Set(), min: Infinity, max: -Infinity,
    };
    const italic = /italic|oblique/.test(b.style);
    const nums = b.weight.split(/\s+/).map(Number).filter((n) => n > 0);
    if (nums.length === 2 && nums[0] !== nums[1]) {
      f.min = Math.min(f.min, nums[0]);
      f.max = Math.max(f.max, nums[1]);
      if (italic) f.italics.add(nums[0]);
    } else {
      (italic ? f.italics : f.weights).add(nums[0] || (b.weight === 'bold' ? 700 : 400));
    }
    map.set(b.family, f);
  }
  if (!map.size) throw new Error('No usable font files (woff2, woff, ttf) in that stylesheet');
  const byNum = (a, b) => a - b;
  return {
    families: [...map.values()].map((f) => {
      const axis = f.max > f.min ? { min: f.min, max: f.max } : null;
      const weights = axis ? stepWeights(axis) : [...f.weights].sort(byNum);
      const italics = axis && f.italics.size ? weights : [...f.italics].sort(byNum);
      return { family: f.family, weights: weights.length ? weights : [400], italics, axis };
    }),
  };
}

// Real font files to save to the user's folder for an embed link.
// Google: the complete .ttf files from the family's download (variable when
// available). Other hosts: one file per weight/style, the Latin slice when the
// stylesheet splits fonts by alphabet.
async function downloadPlan(url) {
  const files = [];
  if (new URL(url).host === 'fonts.googleapis.com') {
    const { families } = await inspectStylesheet(url);
    for (const { family } of families) {
      const res = await fetch(`https://fonts.google.com/download/list?family=${encodeURIComponent(family)}`);
      if (!res.ok) throw new Error(`Google Fonts download list failed for ${family} (HTTP ${res.status})`);
      const data = JSON.parse((await res.text()).replace(/^\)\]\}'\s*/, ''));
      const refs = (data.manifest?.fileRefs || []).filter((r) => /\.(ttf|otf)$/i.test(r.filename));
      const variable = refs.filter((r) => !r.filename.startsWith('static/'));
      for (const r of variable.length ? variable : refs) {
        files.push({ family, name: r.filename.split('/').pop(), url: r.url, partial: false });
      }
    }
    return { files };
  }

  const blocks = parseFontFaces(await fetchStylesheet(url), url);
  const groups = new Map();
  for (const b of blocks) {
    const key = `${b.family}|${b.weight}|${b.style}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  for (const list of groups.values()) {
    const pick =
      list.find((b) => b.subset === 'latin') ||
      list.find((b) => !b.unicodeRange || /^U\+0{1,4}-/i.test(b.unicodeRange)) ||
      list[0];
    const ext = (new URL(pick.url).pathname.split('.').pop() || 'woff2').toLowerCase();
    const weight = pick.weight.replace(/\s+/g, '-');
    const name = `${pick.family.replace(/\s+/g, '')}-${weight}${pick.style !== 'normal' ? '-italic' : ''}.${ext}`;
    files.push({ family: pick.family, name, url: pick.url, partial: list.length > 1 });
  }
  return { files };
}

async function fetchCss(spec) {
  if (spec.url) return fetchStylesheet(spec.url);
  const urls = [FT.css2Url(spec), FT.css2Url({ family: spec.family })];
  let lastStatus = 0;
  for (const url of urls) {
    const res = await fetch(url);
    if (res.ok) return res.text();
    lastStatus = res.status;
  }
  throw new Error(`Google Fonts returned HTTP ${lastStatus} for "${spec.family}"`);
}

// Font files from the user's "My fonts" library (not cached: the library can change).
async function getLibraryFaces(spec) {
  const records = await FontDB.forFamily(spec.family);
  if (!records.length) throw new Error(`"${spec.family}" is no longer in My fonts`);
  return {
    faces: records.map((r) => ({ style: r.style, weight: String(r.weight), data: toBase64(r.data) })),
    lazy: [],
  };
}

async function getFontFaces(spec) {
  if (spec.local) return getLibraryFaces(spec);
  const key = JSON.stringify(spec);
  if (faceCache.has(key)) return faceCache.get(key);

  let blocks = parseFontFaces(await fetchCss(spec), spec.url);
  // An embedded stylesheet can define several families; keep only this one.
  if (spec.url) blocks = blocks.filter((b) => b.family === spec.family);
  if (!blocks.length) throw new Error(`No font files found for "${spec.family}"`);

  const wanted = new Set([...EAGER_SUBSETS, ...(spec.subsets || [])]);
  let eager = blocks.filter((b) => wanted.has(b.subset));
  if (!eager.length) eager = blocks.slice(0, 24); // e.g. CJK fonts sliced into numbered subsets
  const lazy = blocks.filter((b) => !eager.includes(b));

  const faces = await Promise.all(
    eager.map(async (b) => {
      const res = await fetch(b.url);
      if (!res.ok) throw new Error(`Font file download failed (HTTP ${res.status})`);
      return {
        style: b.style,
        weight: b.weight,
        unicodeRange: b.unicodeRange,
        data: toBase64(await res.arrayBuffer()),
      };
    })
  );
  const result = {
    faces,
    lazy: lazy.map(({ style, weight, unicodeRange, url }) => ({ style, weight, unicodeRange, url })),
  };

  faceCache.set(key, result);
  if (faceCache.size > FACE_CACHE_MAX) faceCache.delete(faceCache.keys().next().value);
  return result;
}

// ---- Messaging ----------------------------------------------------------

function respond(promise, sendResponse) {
  promise.then(
    (data) => sendResponse({ ok: true, ...data }),
    (err) => sendResponse({ ok: false, error: err?.message || String(err) })
  );
  return true; // keep the channel open for the async response
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  switch (msg?.type) {
    case 'ft:getFontList':
      return respond(getFontList(!!msg.force), sendResponse);
    case 'ft:downloadPlan':
      return respond(downloadPlan(msg.url), sendResponse);
    case 'ft:inspectCss':
      return respond(inspectStylesheet(msg.url), sendResponse);
    case 'ft:getFontFaces':
      return respond(getFontFaces(msg.spec), sendResponse);
    case 'ft:picked':
      // Re-open the popup once the user has picked an element (Chrome 127+),
      // unless the floating panel is open on the page.
      if (!msg.floating) chrome.action?.openPopup?.().catch(() => {});
      return false;
    default:
      return false;
  }
});
