// Injected on demand into the active tab by the popup. Safe to inject many times.
(() => {
  if (window.__fontTryout) return;
  window.__fontTryout = true;

  const ATTR = 'data-font-tryout';
  const ACCENT = '#6d5efc';
  // Keep icon fonts, SVG text and code intact when restyling everything.
  const EXCLUDE =
    ':not([class*="icon"]):not([class*="Icon"]):not([class^="fa"]):not([class*=" fa"])' +
    ':not(.material-icons):not([class*="material-symbols"]):not(svg):not(svg *)' +
    ':not(code):not(pre):not(kbd):not(samp)';
  // Every rule = :where(target)BOOST. :where() zeroes the target's own
  // specificity and BOOST gives all rules the same high one (2 ids), so they
  // beat normal page styles and, among themselves, the LAST rule wins.
  const BOOST = ':not(#ft-boost):not(#ft-boost)';
  // Narrower targets are written later so they override broader ones.
  const PRIORITY = { page: 0, selector: 1, picked: 2 };

  const state = { picked: null, rules: [] };
  let nextUid = 1;
  const pickedEls = new Map(); // uid -> Element

  // ---- Styles -----------------------------------------------------------

  let sheet = null;
  let styleEl = null;

  function writeCss(css) {
    // Constructed stylesheets are not blocked by a page's style-src CSP.
    try {
      if (!sheet) sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      if (!document.adoptedStyleSheets.includes(sheet)) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      return;
    } catch {
      sheet = null;
    }
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.createElement('style');
      styleEl.id = 'font-tryout-style';
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = css;
  }

  function baseSelector(rule) {
    if (rule.target === 'page') return 'body';
    if (rule.target === 'picked') return `[${ATTR}="${rule.uid}"]`;
    return `:is(${rule.selector})`;
  }

  function ruleCss(rule) {
    const base = baseSelector(rule);
    const family = `"${rule.family.replace(/["\\]/g, '')}", ${rule.fallback}`;
    const decls = [`font-family: ${family} !important;`];
    if (rule.weight !== 'keep') decls.push(`font-weight: ${rule.weight} !important;`);
    if (rule.italic) decls.push('font-style: italic !important;');

    const targets =
      rule.target === 'page' || rule.children ? `${base}, ${base} *${EXCLUDE}` : base;
    let css = `:where(${targets})${BOOST} { ${decls.join(' ')} }\n`;
    if (rule.size) {
      const sizeTarget = rule.target === 'page' ? 'html' : base;
      css += `:where(${sizeTarget})${BOOST} { font-size: ${rule.size}px !important; }\n`;
    }
    return css;
  }

  function render() {
    const ordered = state.rules
      .map((rule, i) => ({ rule, i }))
      .sort((a, b) => PRIORITY[a.rule.target] - PRIORITY[b.rule.target] || a.i - b.i)
      .map(({ rule }) => rule);
    writeCss(ordered.map(ruleCss).join(''));
  }

  // ---- Font loading -----------------------------------------------------

  const loadedSpecs = new Map(); // spec JSON -> Promise

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function descriptors(face) {
    const d = { style: face.style || 'normal', weight: face.weight || '400' };
    if (face.unicodeRange) d.unicodeRange = face.unicodeRange;
    return d;
  }

  function loadSpec(spec) {
    const key = JSON.stringify(spec);
    if (!loadedSpecs.has(key)) {
      const promise = chrome.runtime.sendMessage({ type: 'ft:getFontFaces', spec }).then(async (res) => {
        if (!res?.ok) throw new Error(res?.error || 'Font download failed');
        await Promise.all(
          res.faces.map(async (face) => {
            const ff = new FontFace(spec.family, base64ToBytes(face.data), descriptors(face));
            await ff.load();
            document.fonts.add(ff);
          })
        );
        // Extra scripts (Cyrillic, Greek…) load lazily by URL if the page's CSP allows it.
        for (const face of res.lazy || []) {
          try {
            document.fonts.add(new FontFace(spec.family, `url(${face.url})`, descriptors(face)));
          } catch { /* ignore */ }
        }
      });
      promise.catch(() => loadedSpecs.delete(key));
      loadedSpecs.set(key, promise);
    }
    return loadedSpecs.get(key);
  }

  // ---- Rules ------------------------------------------------------------

  const applySeq = new Map(); // rule id -> latest request number

  async function applyRule(rule) {
    if (rule.target === 'selector') {
      try {
        document.querySelector(rule.selector);
      } catch {
        throw new Error(`Invalid CSS selector: ${rule.selector}`);
      }
    }
    const seq = (applySeq.get(rule.id) || 0) + 1;
    applySeq.set(rule.id, seq);

    await loadSpec(rule.spec);
    if (applySeq.get(rule.id) !== seq) return; // a newer font was chosen meanwhile

    const i = state.rules.findIndex((r) => r.id === rule.id);
    if (i >= 0) state.rules[i] = rule;
    else state.rules.push(rule);
    render();
  }

  function removeRule(id) {
    state.rules = state.rules.filter((r) => r.id !== id);
    applySeq.delete(id);
    render();
  }

  function clearAll() {
    state.rules = [];
    applySeq.clear();
    render();
  }

  // ---- Element info -----------------------------------------------------

  const SAFE_IDENT = /^[A-Za-z_-][\w-]*$/;

  function shortLabel(el) {
    let s = el.localName;
    if (el.id && SAFE_IDENT.test(el.id)) s += `#${el.id}`;
    const cls = [...el.classList].filter((c) => SAFE_IDENT.test(c)).slice(0, 2);
    if (cls.length) s += `.${cls.join('.')}`;
    return s.length > 48 ? `${s.slice(0, 47)}…` : s; // generated class names get very long
  }

  function cssPath(el) {
    const parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement && parts.length < 5) {
      if (el.id && SAFE_IDENT.test(el.id)) {
        parts.unshift(`#${el.id}`);
        break;
      }
      let part = el.localName;
      const cls = [...el.classList].filter((c) => SAFE_IDENT.test(c)).slice(0, 2);
      if (cls.length) part += `.${cls.join('.')}`;
      const parent = el.parentElement;
      if (parent && el !== document.body) {
        const same = [...parent.children].filter((c) => c.localName === el.localName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(el) + 1})`;
      }
      parts.unshift(part);
      if (el === document.body) break;
      el = parent;
    }
    return parts.join(' > ');
  }

  function fontInfo(el) {
    if (!el || !el.isConnected) return null;
    const cs = getComputedStyle(el);
    return {
      family: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
      size: Math.round(parseFloat(cs.fontSize) * 10) / 10,
      weight: cs.fontWeight,
    };
  }

  // Which non-Latin scripts the page uses, so the popup can download the right
  // part of each font and suggest a language filter. Most used first.
  const SCRIPT_TESTS = [
    ['arabic', /\p{Script=Arabic}/gu],
    ['hebrew', /\p{Script=Hebrew}/gu],
    ['cyrillic', /\p{Script=Cyrillic}/gu],
    ['greek', /\p{Script=Greek}/gu],
    ['devanagari', /\p{Script=Devanagari}/gu],
    ['bengali', /\p{Script=Bengali}/gu],
    ['tamil', /\p{Script=Tamil}/gu],
    ['thai', /\p{Script=Thai}/gu],
    ['japanese', /[\p{Script=Hiragana}\p{Script=Katakana}]/gu],
    ['korean', /\p{Script=Hangul}/gu],
    ['chinese-simplified', /\p{Script=Han}/gu],
  ];

  function detectScripts() {
    const text = (document.body?.innerText || '').slice(0, 30000);
    const found = [];
    for (const [name, re] of SCRIPT_TESTS) {
      const n = (text.match(re) || []).length;
      if (n >= 10) found.push([name, n]);
    }
    // Kanji also appears in Japanese text; don't call a Japanese page Chinese.
    if (found.some(([n]) => n === 'japanese')) {
      const i = found.findIndex(([n]) => n === 'chinese-simplified');
      if (i >= 0) found.splice(i, 1);
    }
    return found.sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }

  function publicState() {
    let picked = null;
    if (state.picked) {
      const el = pickedEls.get(state.picked.uid);
      picked = { ...state.picked, missing: !el || !el.isConnected, font: fontInfo(el) };
    }
    return {
      picked,
      rules: state.rules,
      pageFont: fontInfo(document.body),
      scripts: detectScripts(),
      dir: getComputedStyle(document.documentElement).direction,
      url: location.href,
    };
  }

  function selectElement(el) {
    let uid = el.getAttribute(ATTR);
    if (!uid) {
      uid = String(nextUid++);
      el.setAttribute(ATTR, uid);
    }
    pickedEls.set(uid, el);
    state.picked = { uid, label: shortLabel(el), selector: cssPath(el) };
  }

  // ---- Picker overlay ---------------------------------------------------

  let picker = null;

  function el(tag, css, text) {
    const node = document.createElement(tag);
    node.style.cssText = css;
    if (text) node.textContent = text;
    return node;
  }

  function makeHost() {
    const host = document.createElement('font-tryout-ui');
    host.style.cssText =
      'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    document.documentElement.appendChild(host);
    return { host, root };
  }

  const FONT_UI = '500 12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif';

  function startPick() {
    if (picker) return;
    const { host, root } = makeHost();
    const box = el(
      'div',
      `position:fixed;display:none;pointer-events:none;box-sizing:border-box;border:2px solid ${ACCENT};` +
        'background:rgba(109,94,252,.10);border-radius:3px;transition:all 50ms ease-out;'
    );
    const tag = el(
      'div',
      `position:fixed;display:none;pointer-events:none;font:${FONT_UI};color:#fff;background:${ACCENT};` +
        'padding:3px 8px;border-radius:5px;white-space:nowrap;max-width:70vw;overflow:hidden;text-overflow:ellipsis;'
    );
    const hint = el(
      'div',
      `position:fixed;left:50%;bottom:16px;transform:translateX(-50%);font:${FONT_UI};color:#f4f4f8;` +
        'background:rgba(22,22,30,.94);padding:9px 14px;border-radius:10px;white-space:nowrap;' +
        'box-shadow:0 6px 24px rgba(0,0,0,.28);',
      'Click an element to try fonts on it  ·  ↑ parent  ·  Esc cancel'
    );
    root.append(box, tag, hint);

    let current = null;

    const draw = () => {
      if (!current || !current.isConnected) {
        box.style.display = tag.style.display = 'none';
        return;
      }
      const r = current.getBoundingClientRect();
      Object.assign(box.style, {
        display: 'block',
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
      const f = fontInfo(current);
      tag.textContent = `${shortLabel(current)}  ·  ${f.family} ${f.size}px ${f.weight}`;
      tag.style.display = 'block';
      const above = r.top > 30;
      tag.style.left = `${Math.max(4, Math.min(r.left, innerWidth - tag.offsetWidth - 4))}px`;
      tag.style.top = above ? `${r.top - 26}px` : `${Math.min(r.bottom + 6, innerHeight - 26)}px`;
    };

    const onMove = (e) => {
      const t = e.target;
      if (t instanceof Element && t !== host && t !== float?.host && t !== current) {
        current = t;
        draw();
      }
    };
    const block = (e) => {
      if (float && e.target === float.host) return; // let the floating panel work while picking
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onClick = (e) => {
      if (float && e.target === float.host) return;
      block(e);
      if (current) finish(current);
    };
    const onContext = (e) => {
      block(e);
      stopPick();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        block(e);
        stopPick();
      } else if (e.key === 'ArrowUp' && current?.parentElement && current.parentElement !== document.documentElement) {
        block(e);
        current = current.parentElement;
        draw();
      } else if (e.key === 'Enter' && current) {
        block(e);
        finish(current);
      }
    };

    const listeners = [
      ['mousemove', onMove],
      ['mouseover', onMove],
      ['click', onClick],
      ['mousedown', block],
      ['mouseup', block],
      ['pointerdown', block],
      ['pointerup', block],
      ['dblclick', block],
      ['auxclick', block],
      ['contextmenu', onContext],
      ['keydown', onKey],
      ['scroll', draw],
      ['resize', draw],
    ];
    for (const [type, fn] of listeners) window.addEventListener(type, fn, true);
    const prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';

    picker = {
      stop() {
        for (const [type, fn] of listeners) window.removeEventListener(type, fn, true);
        document.documentElement.style.cursor = prevCursor;
        host.remove();
      },
    };
  }

  function stopPick() {
    picker?.stop();
    picker = null;
  }

  function finish(target) {
    stopPick();
    selectElement(target);
    toast(float ? `Picked ${state.picked.label}` : `Picked ${state.picked.label} — open FontIt to choose a font`);
    // The floating panel listens for this and refreshes; otherwise the background reopens the popup.
    chrome.runtime.sendMessage({ type: 'ft:picked', floating: !!float }).catch(() => {});
  }

  // ---- Floating panel ---------------------------------------------------
  // The popup UI in an iframe the user can drag anywhere. It stays open while
  // they click around the page.

  let float = null;
  const FLOAT_KEY = 'floatPos.v1';
  const BAR_H = 28;

  function clampPos(x, y, w, h) {
    return {
      x: Math.max(0, Math.min(x, innerWidth - Math.min(w, innerWidth))),
      y: Math.max(0, Math.min(y, innerHeight - BAR_H)),
      h,
    };
  }

  async function openFloat(tabId) {
    if (float) {
      float.flash();
      return;
    }
    const W = 380;
    const H = Math.min(640, innerHeight - 24);
    let saved = null;
    try {
      saved = (await chrome.storage.local.get(FLOAT_KEY))[FLOAT_KEY];
    } catch { /* ignore */ }
    let pos = clampPos(saved?.x ?? innerWidth - W - 16, saved?.y ?? 12, W, H);
    let minimized = false;

    const host = document.createElement('font-tryout-panel');
    host.style.cssText = 'all:initial;position:fixed;inset:auto;z-index:2147483646;';
    const root = host.attachShadow({ mode: 'closed' });

    const box = el(
      'div',
      `position:fixed;width:${W}px;height:${H}px;border-radius:12px;overflow:hidden;background:#fff;` +
        'box-shadow:0 12px 40px rgba(0,0,0,.28),0 0 0 1px rgba(0,0,0,.08);display:flex;flex-direction:column;'
    );
    const bar = el(
      'div',
      `flex:none;height:${BAR_H}px;display:flex;align-items:center;gap:8px;padding:0 6px 0 10px;` +
        `background:${ACCENT};color:#fff;font:${FONT_UI};cursor:grab;user-select:none;touch-action:none;`
    );
    const grip = el('span', 'letter-spacing:-2px;opacity:.75;font-size:14px;line-height:1;', '⋮⋮');
    const title = el('span', 'flex:1;font-weight:600;display:flex;align-items:center;gap:6px;', 'FontIt');
    const logo = document.createElement('img');
    logo.src = chrome.runtime.getURL('icons/icon.svg');
    logo.style.cssText = 'width:16px;height:16px;display:block;pointer-events:none;';
    title.prepend(logo);
    const btnCss =
      'all:unset;cursor:pointer;width:22px;height:22px;display:grid;place-items:center;border-radius:6px;' +
      'font:600 14px/1 system-ui,sans-serif;color:#fff;';
    const minBtn = el('button', btnCss, '–');
    minBtn.title = 'Minimize';
    const closeBtn = el('button', btnCss, '×');
    closeBtn.title = 'Close panel (your font changes stay)';
    for (const b of [minBtn, closeBtn]) {
      b.addEventListener('mouseenter', () => (b.style.background = 'rgba(255,255,255,.2)'));
      b.addEventListener('mouseleave', () => (b.style.background = 'none'));
    }
    bar.append(grip, title, minBtn, closeBtn);

    const frame = document.createElement('iframe');
    frame.src = chrome.runtime.getURL(`popup.html?floating=1&tabId=${tabId}`);
    frame.allow = 'clipboard-write';
    frame.style.cssText = 'flex:1;width:100%;border:0;display:block;background:#fff;color-scheme:normal;';
    box.append(bar, frame);
    root.append(box);
    document.documentElement.appendChild(host);

    const place = () => {
      box.style.left = `${pos.x}px`;
      box.style.top = `${pos.y}px`;
      box.style.height = minimized ? `${BAR_H}px` : `${pos.h}px`;
      box.style.width = minimized ? '200px' : `${W}px`;
    };
    place();

    const save = () => chrome.storage.local.set({ [FLOAT_KEY]: { x: pos.x, y: pos.y } }).catch(() => {});

    // Drag by the title bar. The iframe would swallow pointer events, so disable it while dragging.
    let drag = null;
    bar.addEventListener('pointerdown', (e) => {
      if (e.target !== bar && e.target !== title && e.target !== grip) return;
      drag = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
      bar.setPointerCapture(e.pointerId);
      bar.style.cursor = 'grabbing';
      frame.style.pointerEvents = 'none';
      e.preventDefault();
    });
    // Without this, dragging starts a text selection across the page.
    bar.addEventListener('mousedown', (e) => e.preventDefault());
    bar.addEventListener('pointermove', (e) => {
      if (!drag) return;
      pos = clampPos(e.clientX - drag.dx, e.clientY - drag.dy, minimized ? 200 : W, pos.h);
      place();
    });
    const endDrag = () => {
      if (!drag) return;
      drag = null;
      bar.style.cursor = 'grab';
      frame.style.pointerEvents = '';
      save();
    };
    bar.addEventListener('pointerup', endDrag);
    bar.addEventListener('pointercancel', endDrag);
    bar.addEventListener('dblclick', (e) => {
      if (e.target === bar || e.target === title) toggleMin();
    });

    const toggleMin = () => {
      minimized = !minimized;
      minBtn.textContent = minimized ? '□' : '–';
      minBtn.title = minimized ? 'Restore' : 'Minimize';
      frame.style.display = minimized ? 'none' : 'block';
      pos = clampPos(pos.x, pos.y, minimized ? 200 : W, pos.h);
      place();
    };
    minBtn.addEventListener('click', toggleMin);
    closeBtn.addEventListener('click', () => closeFloat());

    const onResize = () => {
      pos = clampPos(pos.x, pos.y, W, Math.min(640, innerHeight - 24));
      place();
    };
    addEventListener('resize', onResize);

    float = {
      host,
      flash() {
        if (minimized) toggleMin();
        box.animate?.(
          [{ boxShadow: `0 0 0 4px ${ACCENT}` }, { boxShadow: '0 12px 40px rgba(0,0,0,.28)' }],
          { duration: 600 }
        );
      },
      remove() {
        removeEventListener('resize', onResize);
        host.remove();
      },
    };
  }

  function closeFloat() {
    float?.remove();
    float = null;
  }

  function toast(text) {
    const { host, root } = makeHost();
    const t = el(
      'div',
      `position:fixed;left:50%;bottom:16px;transform:translateX(-50%);font:${FONT_UI};color:#fff;` +
        `background:${ACCENT};padding:9px 14px;border-radius:10px;white-space:nowrap;` +
        'box-shadow:0 6px 24px rgba(0,0,0,.28);transition:opacity .3s;',
      text
    );
    root.append(t);
    setTimeout(() => (t.style.opacity = '0'), 2600);
    setTimeout(() => host.remove(), 3000);
  }

  // ---- Messages from the popup ------------------------------------------

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg?.type) {
      case 'ft:getState':
        sendResponse(publicState());
        return false;
      case 'ft:startPick':
        startPick();
        sendResponse({ ok: true });
        return false;
      case 'ft:apply':
        applyRule(msg.rule).then(
          () => sendResponse({ ok: true, state: publicState() }),
          (err) => sendResponse({ ok: false, error: err?.message || String(err) })
        );
        return true;
      case 'ft:remove':
        removeRule(msg.id);
        sendResponse({ ok: true, state: publicState() });
        return false;
      case 'ft:clear':
        clearAll();
        sendResponse({ ok: true, state: publicState() });
        return false;
      case 'ft:float':
        openFloat(msg.tabId).then(() => sendResponse({ ok: true }));
        return true;
      case 'ft:unfloat':
        closeFloat();
        sendResponse({ ok: true });
        return false;
      default:
        return false;
    }
  });
})();
