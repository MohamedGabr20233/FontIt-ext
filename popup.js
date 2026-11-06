const $ = (sel) => document.querySelector(sel);

const CATEGORIES = ['All', 'Sans Serif', 'Serif', 'Display', 'Handwriting', 'Monospace'];
const CATEGORY_SHORT = { 'Sans Serif': 'Sans', Serif: 'Serif', Display: 'Display', Handwriting: 'Hand', Monospace: 'Mono' };
const WEIGHT_NAMES = {
  100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium',
  600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black', 1000: 'ExtraBlack',
};
const UI_KEY = 'popupUi.v1';

const ui = {
  target: 'page',
  selector: '',
  weight: 'keep',
  italic: false,
  size: '',
  children: true,
  search: '',
  category: 'All',
};

let tabId = null;
let fonts = [];
const byFamily = new Map();
const rows = new Map(); // family -> <li>
let pageState = { picked: null, rules: [], pageFont: null };
let selectedFamily = null;

// ---- Messaging --------------------------------------------------------

function sendToTab(msg) {
  return chrome.tabs.sendMessage(tabId, msg);
}

// ---- Init -------------------------------------------------------------

init();

async function init() {
  try {
    const saved = (await chrome.storage.local.get(UI_KEY))[UI_KEY];
    if (saved) Object.assign(ui, { search: saved.search || '', category: saved.category || 'All', children: saved.children !== false });
  } catch { /* ignore */ }

  buildChips();
  bindEvents();
  $('#search').value = ui.search;
  $('#children').checked = ui.children;

  const fontsReady = loadFontList();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    pageState = await sendToTab({ type: 'ft:getState' });
  } catch (err) {
    console.warn('[Font Tryout]', err);
    $('#app').hidden = true;
    $('#pickBtn').disabled = true;
    $('#blocked').hidden = false;
    return;
  }

  ui.target = pageState.picked && !pageState.picked.missing ? 'picked' : 'page';
  await fontsReady;
  syncFromRule();
  renderAll();
}

async function loadFontList() {
  let res;
  try {
    res = await chrome.runtime.sendMessage({ type: 'ft:getFontList' });
  } catch (err) {
    res = { ok: false, error: err.message };
  }
  if (!res?.ok) {
    $('#listStatus').textContent = `Couldn't load fonts: ${res?.error || 'unknown error'}`;
    return;
  }
  fonts = res.fonts;
  fonts.forEach((f) => byFamily.set(f.family, f));
  buildList();
  filterList();
  if (res.source === 'fallback') {
    $('#listStatus').textContent = 'Offline — showing a short list of popular fonts.';
  }
}

function saveUi() {
  chrome.storage.local
    .set({ [UI_KEY]: { search: ui.search, category: ui.category, children: ui.children } })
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

function makeSpec(f, weight, italic) {
  const ital = italic && f.italics.length > 0;
  if (f.axis) {
    return weight === 'keep'
      ? { family: f.family, ital, range: [f.axis.min, f.axis.max] }
      : { family: f.family, ital, weights: [Number(weight)] };
  }
  const avail = ital ? f.italics : f.weights.length ? f.weights : f.italics;
  return { family: f.family, ital, weights: weight === 'keep' ? avail : [Number(weight)] };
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
  const blocks = [];
  for (const r of pageState.rules) {
    const key = r.family;
    const prev = specs.get(key);
    // Merge weights for the same family into one import.
    if (prev && !prev.range && r.spec.weights && !r.spec.range) {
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
  const url = FT.css2Url([...specs.values()]);
  return `@import url('${url}');\n\n${blocks.join('\n\n')}\n`;
}

// ---- Rendering --------------------------------------------------------

function renderAll() {
  renderTarget();
  renderControls();
  markSelected();
  renderRules();
}

function renderTarget() {
  document.querySelectorAll('.seg button').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.target === ui.target));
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

function renderTargetInfo() {
  const info = $('#targetInfo');
  info.textContent = '';
  const add = (tag, text, cls) => {
    const n = document.createElement(tag);
    n.textContent = text;
    if (cls) n.className = cls;
    info.append(n);
  };
  if (ui.target === 'picked') {
    const p = pageState.picked;
    if (!p) {
      add('span', 'Nothing picked yet — use ');
      add('b', 'Pick element');
      add('span', ' and click something on the page.');
    } else if (p.missing) {
      add('span', 'The picked element is gone (page changed). Pick again.', 'warn');
    } else {
      add('code', p.label);
      info.title = p.selector;
      if (p.font) add('span', `  now ${fontText(p.font)}`);
    }
  } else if (ui.target === 'page') {
    add('span', `All text, icons and code excluded${pageState.pageFont ? ` · now ${fontText(pageState.pageFont)}` : ''}`);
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

function loadPreview(f) {
  if (!f) return;
  let spec = { family: f.family };
  if (!f.axis && !f.weights.includes(400)) {
    spec = f.weights.length
      ? { family: f.family, weights: [nearest(f.weights, 400)] }
      : { family: f.family, ital: true, weights: [nearest(f.italics, 400)] };
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FT.css2Url(spec, `&text=${encodeURIComponent(f.family)}`);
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
    const styles = f.axis ? 'variable' : `${f.weights.length + f.italics.length} styles`;
    meta.textContent = `${CATEGORY_SHORT[f.category] || f.category} · ${styles}`;
    li.append(name, meta);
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
    const visible =
      (ui.category === 'All' || f.category === ui.category) && (!q || f.family.toLowerCase().includes(q));
    rows.get(f.family).hidden = !visible;
    if (visible) shown++;
  }
  const status = $('#listStatus');
  if (!fonts.length) return;
  status.textContent = shown
    ? `${shown.toLocaleString()} font${shown === 1 ? '' : 's'} · ↑↓ to try them quickly`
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
      window.close();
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

  $('#copyBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(buildCss());
      toast('CSS copied to clipboard');
    } catch (err) {
      toast(`Copy failed: ${err.message}`, true);
    }
  });

  $('#resetBtn').addEventListener('click', async () => {
    const res = await sendToTab({ type: 'ft:clear' });
    pageState = res.state;
    syncFromRule();
    renderAll();
    toast('All fonts reset');
  });
}

let toastTimer = 0;
function toast(text, isError = false) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('error', isError);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
