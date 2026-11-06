importScripts('shared.js');

const META_URL = 'https://fonts.google.com/metadata/fonts';
const CACHE_KEY = 'fontList.v1';
const CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // one week

// Subsets downloaded up front as binary data (works even when the page's CSP
// blocks fonts.gstatic.com). Other subsets are registered by URL and load lazily.
const EAGER_SUBSETS = new Set(['latin', 'latin-ext']);

// Used when the Google Fonts catalog can't be reached.
// [family, category, weights or {min,max} axis, hasItalic]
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
].map(([family, category, w, italic], i) => {
  const axis = Array.isArray(w) ? null : w;
  const weights = axis ? stepWeights(axis) : w;
  return { family, category, popularity: i + 1, weights, italics: italic ? weights : [], axis };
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
    console.warn('[Font Tryout] catalog fetch failed:', err);
    if (cached) return { fonts: cached.fonts, source: 'stale-cache' };
    return { fonts: FALLBACK, source: 'fallback' };
  }
}

// ---- Font file download -------------------------------------------------

const faceCache = new Map();
const FACE_CACHE_MAX = 40;

function parseFontFaces(css) {
  const re = /(?:\/\*\s*([^*]*?)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g;
  const out = [];
  let m;
  while ((m = re.exec(css))) {
    const body = m[2];
    const prop = (name) => {
      const hit = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(body);
      return hit ? hit[1].trim() : undefined;
    };
    const src = /url\(([^)]+)\)/.exec(body);
    if (!src) continue;
    out.push({
      subset: (m[1] || '').trim(),
      style: prop('font-style') || 'normal',
      weight: prop('font-weight') || '400',
      unicodeRange: prop('unicode-range'),
      url: src[1].replace(/['"]/g, ''),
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

async function fetchCss(spec) {
  const urls = [FT.css2Url(spec), FT.css2Url({ family: spec.family })];
  let lastStatus = 0;
  for (const url of urls) {
    const res = await fetch(url);
    if (res.ok) return res.text();
    lastStatus = res.status;
  }
  throw new Error(`Google Fonts returned HTTP ${lastStatus} for "${spec.family}"`);
}

async function getFontFaces(spec) {
  const key = JSON.stringify(spec);
  if (faceCache.has(key)) return faceCache.get(key);

  const blocks = parseFontFaces(await fetchCss(spec));
  if (!blocks.length) throw new Error(`No font files found for "${spec.family}"`);

  let eager = blocks.filter((b) => EAGER_SUBSETS.has(b.subset));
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
    case 'ft:getFontFaces':
      return respond(getFontFaces(msg.spec), sendResponse);
    case 'ft:picked':
      // Re-open the popup once the user has picked an element (Chrome 127+).
      chrome.action?.openPopup?.().catch(() => {});
      return false;
    default:
      return false;
  }
});
