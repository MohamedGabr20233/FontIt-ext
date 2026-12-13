const $ = (sel) => document.querySelector(sel);

// Same UI runs as the toolbar popup or inside the draggable panel on the page.
const params = new URLSearchParams(location.search);
const FLOATING = params.get('floating') === '1';
if (FLOATING) document.documentElement.classList.add('floating');

const CATEGORIES = ['All', 'Sans Serif', 'Serif', 'Display', 'Handwriting', 'Monospace'];
const CATEGORY_SHORT = { 'Sans Serif': 'Sans', Serif: 'Serif', Display: 'Display', Handwriting: 'Hand', Monospace: 'Mono' };
const WEIGHT_NAMES = {
  100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium',
  600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black', 1000: 'ExtraBlack',
};
const UI_KEY = 'popupUi.v1';

// Language filter: Google Fonts subset name -> label + preview sample.
const LANGS = {
  all: { label: 'All languages' },
  arabic: { label: 'Arabic', sample: 'أبجد هوز', rtl: true },
  hebrew: { label: 'Hebrew', sample: 'אבגד הוז', rtl: true },
  cyrillic: { label: 'Cyrillic', sample: 'Шрифт' },
  greek: { label: 'Greek', sample: 'Γραμματοσειρά' },
  devanagari: { label: 'Devanagari', sample: 'देवनागरी' },
  bengali: { label: 'Bengali', sample: 'বাংলা' },
  tamil: { label: 'Tamil', sample: 'தமிழ்' },
  thai: { label: 'Thai', sample: 'ภาษาไทย' },
  japanese: { label: 'Japanese', sample: '日本語' },
  korean: { label: 'Korean', sample: '한국어' },
  'chinese-simplified': { label: 'Chinese', sample: '中文字体' },
  vietnamese: { label: 'Vietnamese', sample: 'Tiếng Việt' },
};
// Extra Google Fonts subsets that belong with a detected script.
const SUBSET_COMPANIONS = { cyrillic: ['cyrillic-ext'], greek: ['greek-ext'] };

const ui = {
  target: 'page',
  selector: '',
  weight: 'keep',
  italic: false,
  size: '',
  children: true,
  search: '',
  category: 'All',
  lang: 'all',
};

const EMBED_KEY = 'embeds.v1'; // chrome.storage.session: cleared when the browser closes

let tabId = null;
let fonts = []; // what the list shows: embedded fonts first, then Google's catalog
let googleFonts = [];
let embeds = []; // [{ url, families: [{ family, weights, italics, axis }] }]
let library = []; // "My fonts": folder + uploaded files grouped by family (FontDB.groupFamilies)
let folderState = { status: 'none' };
const byFamily = new Map();
const rows = new Map(); // family -> <li>
let pageState = { picked: null, rules: [], pageFont: null };
let selectedFamily = null;

// ---- Messaging --------------------------------------------------------

// Rejects instead of waiting forever when the page never answers (a stuck tab would freeze the popup).
const MESSAGE_TIMEOUT_MS = 8000;

function withTimeout(promise, label, ms = MESSAGE_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function sendToTab(msg) {
  return withTimeout(chrome.tabs.sendMessage(tabId, msg), 'The page');
}

// ---- Init -------------------------------------------------------------

init();

async function init() {
  try {
    const saved = (await chrome.storage.local.get(UI_KEY))[UI_KEY];
    if (saved) {
      Object.assign(ui, {
        search: saved.search || '',
        category: saved.category || 'All',
        children: saved.children !== false,
        lang: LANGS[saved.lang] ? saved.lang : 'all',
      });
    }
  } catch { /* ignore */ }

  buildChips();
  buildLangSelect();
  bindEvents();
  $('#search').value = ui.search;
  $('#children').checked = ui.children;

  if (FLOATING) {
    tabId = Number(params.get('tabId'));
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id;
  }
  try {
    // In the floating panel the content script is already there (it created the panel).
    if (!FLOATING) await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    pageState = await sendToTab({ type: 'ft:getState' });
  } catch {
    // Browser pages (chrome://, new tab, Web Store) can't be scripted. Expected, not an error.
    $('#app').hidden = true;
    $('#pickBtn').disabled = true;
    $('#blocked').hidden = false;
    return;
  }

  // Page written mostly in e.g. Arabic -> show Arabic fonts.
  const mainScript = (pageState.scripts || []).find((s) => LANGS[s]);
  if (mainScript) ui.lang = mainScript;
  $('#lang').value = ui.lang;

  ui.target = pageState.picked && !pageState.picked.missing ? 'picked' : 'page';
  try {
    await loadFontList();
  } catch (err) {
    $('#listStatus').textContent = `Couldn't load fonts: ${err.message}`;
  }
  // Always wire up the controls, even when the font list failed to load.
  syncFromRule();
  renderAll();
}

async function loadFontList() {
  let res;
  try {
    res = await withTimeout(chrome.runtime.sendMessage({ type: 'ft:getFontList' }), 'Font list', 30000);
  } catch (err) {
    res = { ok: false, error: err.message };
  }
  if (!res?.ok) {
    $('#listStatus').textContent = `Couldn't load fonts: ${res?.error || 'unknown error'}`;
    return;
  }
  googleFonts = res.fonts;
  await loadUserFonts();
  composeFonts();
  if (res.source === 'fallback') {
    $('#listStatus').textContent = 'Offline — showing a short list of popular fonts.';
  }
}

// Embeds (this browser session) + My fonts (folder and uploads).
async function loadUserFonts({ sync = true } = {}) {
  try {
    embeds = (await chrome.storage.session.get(EMBED_KEY))[EMBED_KEY] || [];
  } catch {
    embeds = [];
  }
  try {
    if (sync) folderState = await withTimeout(FontDB.syncFolder(), 'Font folder scan', 15000); // pick up files added to the linked folder
    library = FontDB.groupFamilies(await withTimeout(FontDB.all(), 'Font library', 15000));
  } catch {
    library = [];
  }
}

const userFontsSignature = () =>
  JSON.stringify([library.map((f) => [f.family, f.files.map((r) => r.id)]), embeds.map((e) => e.url)]);

/** Reload fonts without closing the popup. Keeps search, filters and scroll position. */
async function refreshFonts({ sync = true, announce = false } = {}) {
  if (!googleFonts.length) return;
  const btn = $('#refreshBtn');
  btn.classList.add('spinning');
  btn.disabled = true;
  const before = userFontsSignature();
  await loadUserFonts({ sync });
  const changed = userFontsSignature() !== before;
  if (changed) {
    const scroll = $('#list').scrollTop;
    composeFonts();
    $('#list').scrollTop = scroll;
  } else {
    renderEmbeds(); // folder status may have changed
  }
  btn.classList.remove('spinning');
  btn.disabled = false;
  if (announce) {
    const n = library.length;
    toast(changed ? `Fonts reloaded · ${n} of your own famil${n === 1 ? 'y' : 'ies'}` : 'Already up to date');
  }
  if (folderState.status === 'needs-permission' && announce) {
    toast('Your font folder needs access again. Open Manage to allow it', true);
  }
}

// My fonts, then embedded fonts, go on top and replace catalog entries of the same name.
function composeFonts() {
  const catalog = new Map(googleFonts.map((f) => [f.family, f]));
  const embedded = library.map((f) => ({
    ...f,
    category: catalog.get(f.family)?.category || 'Sans Serif',
    subsets: [],
    popularity: 0,
    local: true,
    pinned: true,
  }));
  for (const e of embeds) {
    for (const f of e.families) {
      if (embedded.some((x) => x.family === f.family)) continue;
      const known = catalog.get(f.family);
      embedded.push({
        ...f,
        category: known?.category || 'Sans Serif',
        subsets: known?.subsets || [],
        popularity: 0,
        embed: e.url,
        pinned: true,
      });
    }
  }
  const names = new Set(embedded.map((f) => f.family));
  fonts = [...embedded, ...googleFonts.filter((f) => !names.has(f.family))];
  byFamily.clear();
  fonts.forEach((f) => byFamily.set(f.family, f));
  buildList();
  filterList();
  markSelected();
  renderEmbeds();
}

function saveUi() {
  chrome.storage.local
    .set({ [UI_KEY]: { search: ui.search, category: ui.category, children: ui.children, lang: ui.lang } })
    .catch(() => {});
}

// ---- Rules ------------------------------------------------------------

function ruleId() {
  if (ui.target === 'page') return 'page';
  if (ui.target === 'picked') return pageState.picked ? `picked:${pageState.picked.uid}` : null;
  const sel = ui.selector.trim();
  return sel ? `sel:${sel}` : null;
}

function currentRule() {
  const id = ruleId();
  return id ? pageState.rules.find((r) => r.id === id) : undefined;
}

function syncFromRule() {
  const rule = currentRule();
  if (rule) {
    selectedFamily = rule.family;
    ui.weight = String(rule.weight);
    ui.italic = rule.italic;
    ui.size = rule.size ? String(rule.size) : '';
    ui.children = rule.children;
  } else {
    selectedFamily = null;
  }
}

function availableWeights(f, italic) {
  if (!f) return [100, 200, 300, 400, 500, 600, 700, 800, 900];
  if (f.axis) {
    const out = [];
    for (let w = 100; w <= 1000; w += 100) if (w >= f.axis.min && w <= f.axis.max) out.push(w);
    return out.length ? out : [f.axis.min];
  }
  const list = italic && f.italics.length ? f.italics : f.weights;
  return list.length ? list : f.italics;
}

function nearest(list, value) {
  return list.reduce((best, w) => (Math.abs(w - value) < Math.abs(best - value) ? w : best), list[0]);
}

// Non-Latin parts of the font to download up front: scripts used on the page
// (plus the language filter), limited to what this font supports.
function wantedSubsets(f) {
  const want = new Set([...(pageState.scripts || []), ui.lang]);
  const out = [];
  for (const s of want) {
    if (!f.subsets?.includes(s)) continue;
    out.push(s, ...(SUBSET_COMPANIONS[s] || []).filter((x) => f.subsets.includes(x)));
  }
  return out.sort();
}

function makeSpec(f, weight, italic) {
  const ital = italic && f.italics.length > 0;
  const subsets = wantedSubsets(f);
  // My fonts: every file of this family (rev changes when files are added or removed,
  // so the page loads them again). Embedded: what the stylesheet defines.
  if (f.local) return { family: f.family, local: true, rev: f.files.map((r) => r.id).sort().join(',') };
  if (f.embed) return { family: f.family, url: f.embed, subsets };
  if (f.axis) {
    return weight === 'keep'
      ? { family: f.family, ital, range: [f.axis.min, f.axis.max], subsets }
      : { family: f.family, ital, weights: [Number(weight)], subsets };
  }
  const avail = ital ? f.italics : f.weights.length ? f.weights : f.italics;
  return { family: f.family, ital, weights: weight === 'keep' ? avail : [Number(weight)], subsets };
}

function targetLabel() {
  if (ui.target === 'page') return { label: 'Whole page', css: 'body' };
  if (ui.target === 'picked') return { label: pageState.picked.label, css: pageState.picked.selector };
  return { label: ui.selector.trim(), css: ui.selector.trim() };
}

let applyToken = 0;

async function apply(family) {
  const id = ruleId();
  if (!id) {
    toast(ui.target === 'picked' ? 'Pick an element on the page first' : 'Type a CSS selector first', true);
    return;
  }
  const f = byFamily.get(family);
  if (!f) return;

  let weight = ui.weight;
  if (weight !== 'keep') {
    const avail = availableWeights(f, ui.italic);
    if (!avail.includes(Number(weight))) weight = String(nearest(avail, Number(weight)));
  }
  const { label, css } = targetLabel();
  const rule = {
    id,
    target: ui.target,
    uid: ui.target === 'picked' ? pageState.picked.uid : null,
    selector: ui.target === 'selector' ? ui.selector.trim() : null,
    label,
    cssSelector: css,
    family,
    category: f.category,
    fallback: FT.fallbackStack(f.category),
    weight,
    italic: ui.italic,
    size: ui.size ? Number(ui.size) : null,
    children: ui.children,
    spec: makeSpec(f, weight, ui.italic),
  };

  selectedFamily = family;
  ui.weight = weight;
  renderControls();
  markSelected();

  const token = ++applyToken;
  const row = rows.get(family);
  row?.classList.add('loading');
  try {
    const res = await sendToTab({ type: 'ft:apply', rule });
    if (!res?.ok) throw new Error(res?.error || 'Could not apply font');
    if (token === applyToken) {
      pageState = res.state;
      renderTargetInfo();
      renderRules();
    }
  } catch (err) {
    toast(err.message || String(err), true);
  } finally {
    row?.classList.remove('loading');
  }
}

function reapply() {
  const rule = currentRule();
  if (rule) apply(rule.family);
}

async function removeRule(id) {
  const res = await sendToTab({ type: 'ft:remove', id });
  pageState = res.state;
  syncFromRule();
  renderAll();
}

// ---- CSS export -------------------------------------------------------

function buildCss() {
  const specs = new Map();
  const embedUrls = new Set();
  const localFamilies = new Set();
  const blocks = [];
  for (const r of pageState.rules) {
    const key = r.family;
    if (r.spec.url) embedUrls.add(r.spec.url);
    if (r.spec.local) localFamilies.add(r.family);
    const prev = specs.get(key);
    // Merge weights for the same family into one import.
    if (r.spec.url || r.spec.local) {
      // embedded stylesheet imported as-is / own files get @font-face rules below
    } else if (prev && !prev.range && r.spec.weights && !r.spec.range) {
      prev.weights = [...new Set([...(prev.weights || []), ...r.spec.weights])];
      prev.ital = prev.ital || r.spec.ital;
    } else if (!prev) {
      specs.set(key, { ...r.spec, weights: r.spec.weights ? [...r.spec.weights] : undefined });
    }

    const decls = [`  font-family: '${r.family}', ${r.fallback};`];
    if (r.weight !== 'keep') decls.push(`  font-weight: ${r.weight};`);
    if (r.italic) decls.push('  font-style: italic;');
    if (r.size) decls.push(`  font-size: ${r.size}px;`);
    blocks.push(`${r.cssSelector} {\n${decls.join('\n')}\n}`);
  }
  const imports = [...embedUrls];
  if (specs.size) imports.unshift(FT.css2Url([...specs.values()]));
  const fontFaces = [];
  for (const fam of library.filter((f) => localFamilies.has(f.family))) {
    for (const file of fam.files) {
      fontFaces.push(
        `@font-face {\n  font-family: '${fam.family}';\n  src: url('fonts/${file.fileName}') format('${file.format}');\n` +
          `  font-weight: ${file.weight};\n  font-style: ${file.style};\n  font-display: swap;\n}`
      );
    }
  }
  const head = [
    imports.map((u) => `@import url('${u}');`).join('\n'),
    fontFaces.length ? `/* Your own files: upload them next to this CSS in a fonts/ folder */\n${fontFaces.join('\n\n')}` : '',
  ].filter(Boolean);
  return `${head.join('\n\n')}\n\n${blocks.join('\n\n')}\n`;
}

// ---- Rendering --------------------------------------------------------

function renderAll() {
  renderTarget();
  renderControls();
  markSelected();
  renderRules();
}

function renderTarget() {
  document.querySelectorAll('.seg button').forEach((b, i) => {
    const on = b.dataset.target === ui.target;
    b.setAttribute('aria-selected', String(on));
    if (on) b.parentElement.style.setProperty('--seg-i', i);
  });
  const sel = $('#selectorInput');
  sel.hidden = ui.target !== 'selector';
  if (sel.value !== ui.selector) sel.value = ui.selector;
  $('#childrenWrap').style.visibility = ui.target === 'page' ? 'hidden' : 'visible';
  renderTargetInfo();
}

function fontText(font) {
  return font ? `${font.family} · ${font.size}px · ${font.weight}` : '';
}

function make(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

// The "current font" card: what the target looks like now, and what it was before FontIt.
function fontCard(label, title, font) {
  const card = make('div', 'tcard');
  const aa = make('span', 'tc-aa', 'Aa');
  aa.style.fontFamily = `"${font.family}", ${font.original?.stack || 'sans-serif'}`;
  aa.style.fontWeight = font.weight;
  aa.style.fontStyle = font.style;
  aa.title = font.stack;
  loadPreview(byFamily.get(font.family), 'Aa');

  const text = make('div', 'tc-text');
  const nameRow = make('div', 'tc-name-row');
  const name = make('b', 'tc-name', font.family);
  name.title = `font-family: ${font.stack}`;
  nameRow.append(name);
  const orig = font.original;
  if (orig && orig.family !== font.family) {
    nameRow.append(make('span', 'tc-was', `was ${orig.family}`));
    nameRow.lastChild.title = `Original: ${orig.stack}`;
  } else {
    nameRow.append(make('span', 'tc-was', 'page font'));
  }
  const where = make('code', 'tc-label', label);
  where.title = title;
  text.append(nameRow, where);
  card.append(aa, text);

  const chips = make('div', 'tc-chips');
  const chip = (key, value, css, swatch) => {
    const b = make('button', 'tc-chip');
    b.type = 'button';
    b.title = `Copy ${css}`;
    if (swatch) {
      const sw = make('i', 'tc-swatch');
      sw.style.background = swatch;
      b.append(sw);
    }
    b.append(make('span', 'k', key), make('span', 'v', value));
    b.addEventListener('click', () => copyText(css, `Copied ${css}`));
    chips.append(b);
  };
  chip('Size', `${font.size}px`, `font-size: ${font.size}px;`);
  chip('Weight', font.weight, `font-weight: ${font.weight};`);
  chip('Line', font.lineHeight, `line-height: ${font.lineHeight};`);
  const hex = font.color.split(' ')[0];
  chip('', font.color, `color: ${hex};`, hex);
  if (font.style !== 'normal') chip('Style', font.style, `font-style: ${font.style};`);
  if (font.letterSpacing !== 'normal') chip('Spacing', font.letterSpacing, `letter-spacing: ${font.letterSpacing};`);
  card.append(chips);
  return card;
}

let lastInfoKey = '';

function renderTargetInfo() {
  const info = $('#targetInfo');
  // Fade only when the target itself changes, not on every refresh.
  const key = `${ui.target}|${pageState.picked?.uid || ''}`;
  const changed = key !== lastInfoKey && lastInfoKey !== '';
  lastInfoKey = key;
  info.classList.remove('enter');
  if (changed) {
    void info.offsetWidth;
    info.classList.add('enter');
  }
  info.textContent = '';
  info.title = '';
  const add = (tag, text, cls) => info.append(make(tag, cls, text));
  if (ui.target === 'picked') {
    const p = pageState.picked;
    if (!p) {
      add('span', 'Nothing picked yet — use ');
      add('b', 'Pick element');
      add('span', ' and click something on the page.');
    } else if (p.missing) {
      add('span', 'The picked element is gone (page changed). Pick again.', 'warn');
    } else if (p.font?.original) {
      info.append(fontCard(p.label, p.selector, p.font));
    } else {
      add('code', p.label);
      info.title = p.selector;
      if (p.font) add('span', `  now ${fontText(p.font)}`);
    }
  } else if (ui.target === 'page') {
    const f = pageState.pageFont;
    if (f?.original) info.append(fontCard('Whole page · body', 'All text — icons and code are excluded', f));
    else add('span', `All text, icons and code excluded${f ? ` · now ${fontText(f)}` : ''}`);
  } else {
    add('span', 'Any CSS selector — matches every element on the page.');
  }
}

function renderControls() {
  const f = byFamily.get(selectedFamily);
  const select = $('#weight');
  const weights = availableWeights(f, ui.italic);
  select.textContent = '';
  const keep = new Option('Keep page weights', 'keep');
  select.add(keep);
  for (const w of weights) select.add(new Option(`${w} ${WEIGHT_NAMES[w] || ''}`.trim(), String(w)));
  if (ui.weight !== 'keep' && !weights.includes(Number(ui.weight))) {
    ui.weight = String(nearest(weights, Number(ui.weight)));
  }
  select.value = ui.weight;

  const italicBtn = $('#italic');
  italicBtn.setAttribute('aria-pressed', String(ui.italic));
  italicBtn.title = f && !f.italics.length ? 'Italic (simulated — this font has no italic)' : 'Italic';

  $('#size').value = ui.size;
  $('#children').checked = ui.children;
}

function renderRules() {
  const list = $('#rules');
  list.textContent = '';
  for (const r of pageState.rules) {
    const li = document.createElement('li');
    li.className = 'rule';
    const go = document.createElement('button');
    go.className = 'go';
    go.title = 'Edit this rule';
    const code = document.createElement('code');
    code.textContent = r.label;
    const what = document.createElement('span');
    what.className = 'what';
    const bits = [r.family];
    if (r.weight !== 'keep') bits.push(r.weight);
    if (r.italic) bits.push('italic');
    if (r.size) bits.push(`${r.size}px`);
    what.textContent = bits.join(' · ');
    go.append(code, what);
    go.addEventListener('click', () => focusRule(r));

    const x = document.createElement('button');
    x.className = 'x';
    x.title = 'Remove';
    x.setAttribute('aria-label', `Remove ${r.label}`);
    x.textContent = '×';
    x.addEventListener('click', () => removeRule(r.id));
    li.append(go, x);
    list.append(li);
  }
  $('#ruleCount').textContent = pageState.rules.length;
  $('#copyBtn').disabled = $('#resetBtn').disabled = pageState.rules.length === 0;
}

function focusRule(r) {
  if (r.target === 'picked' && pageState.picked?.uid !== r.uid) {
    toast('That element is no longer the picked one — remove or re-pick it');
    return;
  }
  ui.target = r.target;
  if (r.target === 'selector') ui.selector = r.selector;
  syncFromRule();
  renderAll();
  rows.get(r.family)?.scrollIntoView({ block: 'center' });
}

// ---- Font list --------------------------------------------------------

const previewObserver = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      previewObserver.unobserve(e.target);
      loadPreview(byFamily.get(e.target.dataset.family));
    }
  },
  { root: $('#list'), rootMargin: '200px 0px' }
);

const previewedSheets = new Set();

function loadPreview(f, extraText = '') {
  if (!f) return;
  if (f.local) {
    for (const file of f.files) {
      if (previewedSheets.has(file.id)) continue;
      previewedSheets.add(file.id);
      new FontFace(f.family, file.data, { weight: String(file.weight), style: file.style })
        .load()
        .then((face) => document.fonts.add(face))
        .catch(() => {});
    }
    return;
  }
  if (f.embed) {
    if (previewedSheets.has(f.embed)) return;
    previewedSheets.add(f.embed);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = f.embed;
    document.head.append(link);
    return;
  }
  let spec = { family: f.family };
  if (!f.axis && !f.weights.includes(400)) {
    spec = f.weights.length
      ? { family: f.family, weights: [nearest(f.weights, 400)] }
      : { family: f.family, ital: true, weights: [nearest(f.italics, 400)] };
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  const sample = f.subsets?.includes(ui.lang) ? LANGS[ui.lang].sample || '' : '';
  const key = `${f.family}|${extraText}`;
  if (extraText && previewedSheets.has(key)) return;
  previewedSheets.add(key);
  link.href = FT.css2Url(spec, `&text=${encodeURIComponent(f.family + sample + extraText)}`);
  document.head.append(link);
}

function buildList() {
  const list = $('#list');
  list.textContent = '';
  rows.clear();
  const frag = document.createDocumentFragment();
  for (const f of fonts) {
    const li = document.createElement('li');
    li.className = 'font';
    li.tabIndex = -1;
    li.setAttribute('role', 'option');
    li.dataset.family = f.family;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = f.family;
    name.style.fontFamily = `"${f.family}", ${FT.fallbackStack(f.category)}`;
    const meta = document.createElement('span');
    meta.className = 'meta';
    const n = f.weights.length + f.italics.length;
    const styles = f.axis ? 'variable' : `${n} style${n === 1 ? '' : 's'}`;
    meta.textContent = f.local
      ? `My font · ${styles}`
      : f.embed
        ? `Embedded · ${styles}`
        : `${CATEGORY_SHORT[f.category] || f.category} · ${styles}`;
    if (f.pinned) li.classList.add('embedded');
    li.append(name);
    const lang = LANGS[ui.lang];
    if (lang.sample && f.subsets?.includes(ui.lang)) {
      const sample = document.createElement('span');
      sample.className = 'sample';
      sample.textContent = lang.sample;
      sample.dir = lang.rtl ? 'rtl' : 'ltr';
      sample.style.fontFamily = name.style.fontFamily;
      li.append(sample);
    }
    li.append(meta);
    rows.set(f.family, li);
    frag.append(li);
    previewObserver.observe(li);
  }
  list.append(frag);
}

function filterList() {
  const q = ui.search.trim().toLowerCase();
  let shown = 0;
  for (const f of fonts) {
    // Your own and embedded fonts ignore the category/language filters: you added them on purpose.
    const visible =
      (f.pinned || ui.category === 'All' || f.category === ui.category) &&
      (f.pinned || ui.lang === 'all' || f.subsets?.includes(ui.lang)) &&
      (!q || f.family.toLowerCase().includes(q));
    rows.get(f.family).hidden = !visible;
    if (visible) shown++;
  }
  const status = $('#listStatus');
  if (!fonts.length) return;
  status.textContent = shown
    ? `${shown.toLocaleString()} ${ui.lang === 'all' ? '' : LANGS[ui.lang].label + ' '}font${shown === 1 ? '' : 's'} · ↑↓ to try them quickly`
    : 'No fonts match.';
}

function markSelected() {
  rows.forEach((li, family) => li.setAttribute('aria-selected', String(family === selectedFamily)));
}

function visibleRows() {
  return [...rows.values()].filter((li) => !li.hidden);
}

let arrowTimer = 0;

function moveFocus(from, dir) {
  const items = visibleRows();
  if (!items.length) return;
  const i = from ? items.indexOf(from) : -1;
  const next = items[Math.max(0, Math.min(items.length - 1, i + dir))];
  if (!next || next === from) return;
  next.focus();
  next.scrollIntoView({ block: 'nearest' });
  clearTimeout(arrowTimer);
  arrowTimer = setTimeout(() => apply(next.dataset.family), 140);
}

// ---- Events -----------------------------------------------------------

function buildChips() {
  const wrap = $('#chips');
  for (const c of CATEGORIES) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = CATEGORY_SHORT[c] || c;
    b.title = c;
    b.dataset.category = c;
    b.setAttribute('aria-pressed', String(c === ui.category));
    b.addEventListener('click', () => {
      ui.category = c;
      wrap.querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      filterList();
      saveUi();
    });
    wrap.append(b);
  }
}

function buildLangSelect() {
  const select = $('#lang');
  for (const [key, { label }] of Object.entries(LANGS)) select.add(new Option(label, key));
  select.value = ui.lang;
  select.addEventListener('change', () => {
    ui.lang = select.value;
    saveUi();
    if (!fonts.length) return;
    buildList(); // rows show a sample in the chosen script
    filterList();
    markSelected();
  });
}

// ---- Embed code -------------------------------------------------------

const extractCssUrls = FT.extractCssUrls;

function setEmbedOpen(open) {
  $('#embedPanel').hidden = !open;
  $('#list').hidden = open;
  $('#chips').hidden = open;
  $('#embedBtn').setAttribute('aria-pressed', String(open));
  if (open) $('#embedInput').focus();
}

async function saveEmbeds() {
  try {
    await chrome.storage.session.set({ [EMBED_KEY]: embeds });
  } catch { /* ignore */ }
}

async function addEmbed() {
  const input = $('#embedInput');
  const urls = extractCssUrls(input.value);
  if (!urls.length) {
    toast('No stylesheet link found. Paste the <link> or @import code.', true);
    return;
  }
  const btn = $('#embedAdd');
  btn.disabled = true;
  btn.textContent = 'Loading…';
  const added = [];
  for (const url of urls) {
    if (embeds.some((e) => e.url === url)) continue;
    const res = await chrome.runtime.sendMessage({ type: 'ft:inspectCss', url }).catch((err) => ({
      ok: false,
      error: err.message,
    }));
    if (!res?.ok) {
      toast(res?.error || 'Could not read that stylesheet', true);
      continue;
    }
    embeds.push({ url, families: res.families });
    added.push(...res.families.map((f) => f.family));
  }
  btn.disabled = false;
  btn.textContent = 'Add fonts';
  if (!added.length) return;

  await saveEmbeds();
  input.value = '';
  ui.search = '';
  $('#search').value = '';
  composeFonts();
  setEmbedOpen(false);
  $('#list').scrollTop = 0;
  toast(`Added ${added.join(', ')}. Click one to try it`);
}

async function removeEmbed(url) {
  embeds = embeds.filter((e) => e.url !== url);
  await saveEmbeds();
  composeFonts();
}

function renderEmbeds() {
  const list = $('#embedList');
  list.textContent = '';
  for (const e of embeds) {
    const li = document.createElement('li');
    const text = document.createElement('div');
    text.className = 'embed-text';
    const fams = document.createElement('b');
    fams.textContent = e.families.map((f) => f.family).join(', ');
    const host = document.createElement('span');
    host.textContent = new URL(e.url).host;
    host.title = e.url;
    text.append(fams, host);
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '×';
    x.title = 'Remove from this session';
    x.setAttribute('aria-label', `Remove ${fams.textContent}`);
    x.addEventListener('click', () => removeEmbed(e.url));
    const save = document.createElement('button');
    save.className = 'btn btn-ghost-strong save';
    save.textContent = 'Save';
    save.title = 'Download these font files into your font folder';
    save.addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL(`library.html?embed=${encodeURIComponent(e.url)}`) });
      window.close();
    });
    li.append(text, save, x);
    list.append(li);
  }
  const count = embeds.reduce((n, e) => n + e.families.length, 0) + library.length;
  $('#embedCount').textContent = count ? String(count) : '';
  const info = $('#libraryInfo');
  info.classList.toggle('warn', folderState.status === 'needs-permission' || folderState.status === 'error');
  if (folderState.status === 'needs-permission') {
    info.textContent = `Folder "${folderState.name}" needs access again. Click Manage to allow it.`;
  } else if (folderState.status === 'error') {
    info.textContent = `Folder "${folderState.name}" couldn't be read. Click Manage to choose it again.`;
  } else if (library.length) {
    const where = folderState.status === 'ok' ? `📁 ${folderState.name} · ` : '';
    info.textContent = `${where}${library.length} ${library.length === 1 ? 'family' : 'families'}: ${library.map((f) => f.family).join(', ')}`;
  } else {
    info.textContent = 'Link a folder of font files (or upload some) and use them on any site.';
  }
}

function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function bindEvents() {
  $('#pickBtn').addEventListener('click', async () => {
    try {
      await sendToTab({ type: 'ft:startPick' });
      if (!FLOATING) window.close(); // the floating panel stays open while you pick
    } catch (err) {
      toast(err.message || String(err), true);
    }
  });

  document.querySelectorAll('.seg button').forEach((b) => {
    b.addEventListener('click', () => {
      ui.target = b.dataset.target;
      syncFromRule();
      renderAll();
      if (ui.target === 'selector') $('#selectorInput').focus();
    });
  });

  $('#selectorInput').addEventListener(
    'input',
    debounce((e) => {
      ui.selector = e.target.value;
      syncFromRule();
      renderControls();
      markSelected();
    }, 200)
  );

  $('#weight').addEventListener('change', (e) => {
    ui.weight = e.target.value;
    reapply();
  });
  $('#italic').addEventListener('click', () => {
    ui.italic = !ui.italic;
    renderControls();
    reapply();
  });
  $('#size').addEventListener(
    'input',
    debounce((e) => {
      const v = e.target.value.trim();
      ui.size = v && Number(v) > 0 ? v : '';
      reapply();
    }, 250)
  );
  $('#children').addEventListener('change', (e) => {
    ui.children = e.target.checked;
    saveUi();
    reapply();
  });

  $('#search').addEventListener('input', (e) => {
    ui.search = e.target.value;
    filterList();
    saveUi();
  });
  $('#search').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveFocus(null, 1);
    } else if (e.key === 'Enter') {
      const first = visibleRows()[0];
      if (first) apply(first.dataset.family);
    }
  });

  const list = $('#list');
  list.addEventListener('click', (e) => {
    const li = e.target.closest('.font');
    if (li) {
      li.focus();
      apply(li.dataset.family);
    }
  });
  list.addEventListener('keydown', (e) => {
    const li = e.target.closest('.font');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveFocus(li, e.key === 'ArrowDown' ? 1 : -1);
    } else if ((e.key === 'Enter' || e.key === ' ') && li) {
      e.preventDefault();
      apply(li.dataset.family);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      $('#search').focus(); // type-to-search
    }
  });

  $('#floatBtn').addEventListener('click', async () => {
    try {
      await sendToTab({ type: 'ft:float', tabId });
      window.close();
    } catch (err) {
      toast(err.message || String(err), true);
    }
  });

  // Floating panel: refresh when an element gets picked on the page.
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.type !== 'ft:picked' || sender.tab?.id !== tabId) return;
    sendToTab({ type: 'ft:getState' }).then((state) => {
      pageState = state;
      ui.target = 'picked';
      syncFromRule();
      renderAll();
    });
  });

  // Reload fonts in place: manual button, library page changes, coming back to the tab.
  $('#refreshBtn').addEventListener('click', () => refreshFonts({ announce: true }));
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'ft:libraryChanged') refreshFonts({ sync: false });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshFonts();
  });

  $('#embedBtn').addEventListener('click', () => setEmbedOpen($('#embedPanel').hidden));
  const openLibrary = () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('library.html') });
    window.close();
  };
  $('#libraryBtn').addEventListener('click', openLibrary);
  $('#blockedLibraryBtn').addEventListener('click', openLibrary);
  $('#supportBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('support.html') });
    window.close();
  });
  $('#embedAdd').addEventListener('click', addEmbed);
  $('#embedInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) addEmbed();
    if (e.key === 'Escape' && !$('#embedPanel').hidden) {
      e.preventDefault();
      setEmbedOpen(false);
    }
  });

  $('#copyBtn').addEventListener('click', () => copyText(buildCss(), 'CSS copied to clipboard'));

  $('#resetBtn').addEventListener('click', async () => {
    const res = await sendToTab({ type: 'ft:clear' });
    pageState = res.state;
    syncFromRule();
    renderAll();
    toast('All fonts reset');
  });
}

let toastTimer = 0;
async function copyText(text, okMessage) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMessage);
  } catch {
    // Some sites block the clipboard API inside frames; fall back to execCommand.
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    toast(ok ? okMessage : 'Copy failed. Try from the toolbar popup', !ok);
  }
}

function toast(text, isError = false) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('error', isError);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
