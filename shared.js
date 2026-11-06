// Helpers shared by the popup and the background service worker.
(function (g) {
  const FALLBACK_STACKS = {
    'Serif': 'serif',
    'Sans Serif': 'sans-serif',
    'Display': 'sans-serif',
    'Handwriting': 'cursive',
    'Monospace': 'monospace',
  };

  function fallbackStack(category) {
    return FALLBACK_STACKS[category] || 'sans-serif';
  }

  /**
   * spec = { family, ital?: boolean, weights?: number[], range?: [min, max] }
   * Returns the `family=...` query part of a Google Fonts css2 URL.
   */
  function familyQuery(spec) {
    const fam = encodeURIComponent(spec.family).replace(/%20/g, '+');
    const ital = spec.ital ? 1 : 0;
    let values = null;
    if (spec.range && spec.range[0] !== spec.range[1]) {
      values = [`${spec.range[0]}..${spec.range[1]}`];
    } else if (spec.weights && spec.weights.length) {
      values = [...new Set(spec.weights)].sort((a, b) => a - b).map(String);
    }
    if (!values) return `family=${fam}`;
    if (!ital) return `family=${fam}:wght@${values.join(';')}`;
    return `family=${fam}:ital,wght@${values.map((v) => `1,${v}`).join(';')}`;
  }

  function css2Url(specs, extra = '') {
    const list = Array.isArray(specs) ? specs : [specs];
    return `https://fonts.googleapis.com/css2?${list.map(familyQuery).join('&')}&display=swap${extra}`;
  }

  // Stylesheet links in pasted <link>/@import code or bare URLs. Skips the
  // preconnect hosts (no path) and decodes &amp; from copied HTML.
  function extractCssUrls(text) {
    const found = text.replace(/&amp;/g, '&').match(/https?:\/\/[^\s"'<>()`]+/g) || [];
    const out = [];
    for (const raw of found) {
      let u;
      try {
        u = new URL(raw);
      } catch {
        continue;
      }
      if (u.pathname === '/' && !u.search) continue; // preconnect
      if (u.host === 'fonts.gstatic.com') continue; // font files, not stylesheets
      if (u.protocol === 'http:') u.protocol = 'https:';
      if (!out.includes(u.href)) out.push(u.href);
    }
    return out;
  }

  g.FT = { fallbackStack, familyQuery, css2Url, extractCssUrls };
})(globalThis);
