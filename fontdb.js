// "My fonts" library: font files the user uploaded, kept in the extension's
// IndexedDB (shared by the popup, library page and background worker).
(function (g) {
  const DB_NAME = 'font-tryout';
  const STORE = 'files';
  const META = 'meta'; // { key: 'folder', handle: FileSystemDirectoryHandle }

  function req(r) {
    return new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  let dbPromise = null;
  function openDb() {
    if (!dbPromise) {
      const r = indexedDB.open(DB_NAME, 2);
      r.onupgradeneeded = () => {
        const names = r.result.objectStoreNames;
        if (!names.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
        if (!names.contains(META)) r.result.createObjectStore(META, { keyPath: 'key' });
      };
      dbPromise = req(r);
    }
    return dbPromise;
  }

  async function store(mode, name = STORE) {
    return (await openDb()).transaction(name, mode).objectStore(name);
  }

  // record: { id, family, fileName, format, weight ('400' | '100 900'), style, size, added, data: ArrayBuffer,
  //           source: 'upload' | 'folder', path?, lastModified? }
  const all = async () => req((await store('readonly')).getAll());
  const put = async (rec) => req((await store('readwrite')).put(rec));
  const remove = async (id) => req((await store('readwrite')).delete(id));
  const forFamily = async (family) => (await all()).filter((r) => r.family === family);

  async function renameFamily(from, to) {
    for (const rec of await forFamily(from)) await put({ ...rec, family: to });
  }

  /** Library grouped by family, shaped like catalog entries for the font list. */
  function groupFamilies(records) {
    const map = new Map();
    for (const r of records) {
      const f = map.get(r.family) || { family: r.family, weights: new Set(), italics: new Set(), min: Infinity, max: -Infinity, files: [] };
      const [a, b] = String(r.weight).split(/\s+/).map(Number);
      const italic = r.style !== 'normal';
      if (b && b !== a) {
        f.min = Math.min(f.min, a);
        f.max = Math.max(f.max, b);
        if (italic) f.italics.add(a);
      } else {
        (italic ? f.italics : f.weights).add(a || 400);
      }
      f.files.push(r);
      map.set(r.family, f);
    }
    const byNum = (x, y) => x - y;
    return [...map.values()].map((f) => {
      const axis = f.max > f.min ? { min: f.min, max: f.max } : null;
      let weights = [...f.weights].sort(byNum);
      if (axis) {
        weights = [];
        for (let w = 100; w <= 900; w += 100) if (w >= axis.min && w <= axis.max) weights.push(w);
      }
      const italics = axis && f.italics.size ? weights : [...f.italics].sort(byNum);
      return { family: f.family, weights: weights.length ? weights : [400], italics, axis, files: f.files };
    });
  }

  // ---- Reading font metadata ------------------------------------------

  const WEIGHT_WORDS = [
    ['extralight', 200], ['ultralight', 200], ['extrabold', 800], ['ultrabold', 800],
    ['semibold', 600], ['demibold', 600], ['hairline', 100], ['thin', 100], ['light', 300],
    ['regular', 400], ['normal', 400], ['book', 400], ['medium', 500], ['bold', 700],
    ['black', 900], ['heavy', 900],
  ];

  /** Fallback guess from a name like "Satoshi-BoldItalic.woff2" or "Inter-VariableFont_opsz,wght.ttf". */
  function guessFromFileName(fileName) {
    let base = fileName.replace(/\.(woff2?|ttf|otf)$/i, '');
    const variable = /variable|\[[^\]]*wght[^\]]*\]|[-_]VF$/i.test(base);
    base = base.replace(/[-_ ]?VariableFont.*$/i, '').replace(/\[[^\]]*\]/g, '').replace(/[-_ ]?VF$/i, '');
    const parts = base.split(/[-_]/).filter(Boolean);
    const family = (parts.shift() || base || 'My Font').trim();
    const rest = parts.join('').toLowerCase();
    const italic = /italic|oblique/.test(rest) || /italic/i.test(fileName);
    let weight = 400;
    const num = /(\d{3})/.exec(rest);
    if (num) weight = Number(num[1]);
    else for (const [word, w] of WEIGHT_WORDS) if (rest.includes(word)) { weight = w; break; }
    return { family, weight: variable ? '100 900' : String(weight), style: italic ? 'italic' : 'normal' };
  }

  async function inflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function tag(dv, o) {
    return String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  }

  // Table directory for TTF/OTF and WOFF 1.0 (WOFF2 needs Brotli, so it uses the file name).
  async function tableReader(buf) {
    const dv = new DataView(buf);
    const sig = dv.getUint32(0);
    const tables = {};
    if (sig === 0x774f4646) { // 'wOFF'
      const n = dv.getUint16(12);
      for (let i = 0; i < n; i++) {
        const o = 44 + i * 20;
        tables[tag(dv, o)] = { offset: dv.getUint32(o + 4), comp: dv.getUint32(o + 8), orig: dv.getUint32(o + 12) };
      }
      return async (t) => {
        const e = tables[t];
        if (!e) return null;
        let bytes = new Uint8Array(buf, e.offset, e.comp);
        if (e.comp < e.orig) bytes = await inflate(bytes);
        return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      };
    }
    if (sig === 0x00010000 || sig === 0x4f54544f || sig === 0x74727565) { // TrueType, 'OTTO', 'true'
      const n = dv.getUint16(4);
      for (let i = 0; i < n; i++) {
        const o = 12 + i * 16;
        tables[tag(dv, o)] = { offset: dv.getUint32(o + 8), length: dv.getUint32(o + 12) };
      }
      return async (t) => (tables[t] ? new DataView(buf, tables[t].offset, tables[t].length) : null);
    }
    return null;
  }

  function readName(dv, wantedIds) {
    const count = dv.getUint16(2);
    const strOffset = dv.getUint16(4);
    for (const id of wantedIds) {
      let mac = null;
      for (let i = 0; i < count; i++) {
        const o = 6 + i * 12;
        const platform = dv.getUint16(o);
        const lang = dv.getUint16(o + 4);
        if (dv.getUint16(o + 6) !== id) continue;
        const len = dv.getUint16(o + 8);
        const off = strOffset + dv.getUint16(o + 10);
        if (platform === 3 || platform === 0) {
          let s = '';
          for (let j = 0; j + 1 < len; j += 2) s += String.fromCharCode(dv.getUint16(off + j));
          if (s && (platform === 0 || lang === 0x409)) return s;
          if (s && !mac) mac = s;
        } else if (platform === 1 && !mac) {
          let s = '';
          for (let j = 0; j < len; j++) s += String.fromCharCode(dv.getUint8(off + j));
          mac = s;
        }
      }
      if (mac) return mac;
    }
    return null;
  }

  /** { family, weight, style, format } read from the file, falling back to the file name. */
  async function readFontInfo(buf, fileName) {
    const guess = guessFromFileName(fileName);
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    const format = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' }[ext] || 'woff2';
    try {
      const get = await tableReader(buf);
      if (!get) return { ...guess, format };
      const info = { ...guess, format };
      const name = await get('name');
      if (name) info.family = readName(name, [16, 1]) || info.family; // typographic family, then family
      const os2 = await get('OS/2');
      if (os2) {
        info.weight = String(os2.getUint16(4) || 400);
        const sel = os2.getUint16(62);
        info.style = sel & 0x201 ? 'italic' : 'normal'; // ITALIC or OBLIQUE bit
      }
      const fvar = await get('fvar');
      if (fvar) {
        const axesAt = fvar.getUint16(4);
        const axisCount = fvar.getUint16(8);
        const axisSize = fvar.getUint16(10);
        for (let i = 0; i < axisCount; i++) {
          const o = axesAt + i * axisSize;
          if (tag(fvar, o) === 'wght') {
            const min = Math.round(fvar.getInt32(o + 4) / 65536);
            const max = Math.round(fvar.getInt32(o + 12) / 65536);
            if (max > min) info.weight = `${min} ${max}`;
          }
        }
      }
      return info;
    } catch {
      return { ...guess, format };
    }
  }

  async function addFile(file, extra = {}) {
    const data = await file.arrayBuffer();
    const info = await readFontInfo(data, file.name);
    // Make sure the browser can actually use it before saving.
    const test = new FontFace('ft-validate', data);
    await test.load();
    const rec = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      family: info.family.trim() || 'My Font',
      fileName: file.name,
      format: info.format,
      weight: info.weight,
      style: info.style,
      size: data.byteLength,
      added: Date.now(),
      source: 'upload',
      data,
      ...extra,
    };
    await put(rec);
    return rec;
  }

  // ---- Linked font folder (File System Access API) ----------------------

  const FONT_FILE = /\.(woff2?|ttf|otf)$/i;
  const MAX_FILES = 1000;

  async function getFolder() {
    const row = await req((await store('readonly', META)).get('folder'));
    return row?.handle || null;
  }

  async function setFolder(handle) {
    await req((await store('readwrite', META)).put({ key: 'folder', handle }));
  }

  async function walk(dir, prefix, out, depth) {
    for await (const [name, handle] of dir.entries()) {
      if (out.length >= MAX_FILES) return;
      if (handle.kind === 'file' && FONT_FILE.test(name)) out.push({ path: prefix + name, handle });
      else if (handle.kind === 'directory' && depth < 4 && !name.startsWith('.')) {
        await walk(handle, `${prefix}${name}/`, out, depth + 1);
      }
    }
  }

  /**
   * Mirror the linked folder into the library: new/changed files are read,
   * files deleted from disk are removed. `interactive` may show Chrome's
   * permission prompt, so only pass it from a click handler.
   * Returns { status: 'none' | 'needs-permission' | 'ok' | 'error', name, count, added, removed, failed }.
   */
  let syncing = null;
  function syncFolder(opts) {
    // One scan at a time per page, so quick re-renders don't double-import.
    if (!syncing) syncing = doSync(opts).finally(() => (syncing = null));
    return syncing;
  }

  async function doSync({ interactive = false } = {}) {
    const handle = await getFolder();
    if (!handle) return { status: 'none' };
    try {
      let perm = await handle.queryPermission({ mode: 'read' });
      if (perm !== 'granted' && interactive) perm = await handle.requestPermission({ mode: 'read' });
      if (perm !== 'granted') return { status: 'needs-permission', name: handle.name };

      const found = [];
      await walk(handle, '', found, 0);
      const previous = new Map((await all()).filter((r) => r.source === 'folder').map((r) => [r.path, r]));
      let added = 0;
      const failed = [];
      for (const { path, handle: fh } of found) {
        const file = await fh.getFile();
        const prev = previous.get(path);
        previous.delete(path);
        if (prev && prev.size === file.size && prev.lastModified === file.lastModified) continue;
        if (prev) await remove(prev.id);
        try {
          await addFile(file, {
            source: 'folder',
            path,
            lastModified: file.lastModified,
            ...(prev ? { id: prev.id, family: prev.family } : {}), // keep a rename
          });
          added++;
        } catch {
          failed.push(path);
        }
      }
      for (const stale of previous.values()) await remove(stale.id);
      return { status: 'ok', name: handle.name, count: found.length, added, removed: previous.size, failed };
    } catch (err) {
      return { status: 'error', name: handle.name, error: err?.message || String(err) };
    }
  }

  // ---- Writing into the folder ----------------------------------------

  const safeName = (s) =>
    String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim() || 'font';

  /**
   * The linked folder if we may write to it, else null. `interactive` may show
   * Chrome's permission prompt, so only pass it from a click handler.
   */
  async function writableFolder({ interactive = false } = {}) {
    const handle = await getFolder();
    if (!handle) return null;
    let perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted' && interactive) {
      try {
        perm = await handle.requestPermission({ mode: 'readwrite' });
      } catch {
        perm = 'denied';
      }
    }
    return perm === 'granted' ? handle : null;
  }

  /** Write a font file to <folder>/<family>/<name>. Returns the relative path. */
  async function writeToFolder(handle, family, name, data) {
    const dir = await handle.getDirectoryHandle(safeName(family), { create: true });
    const fileHandle = await dir.getFileHandle(safeName(name), { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(data);
    await writable.close();
    return `${safeName(family)}/${safeName(name)}`;
  }

  /** Forget the folder and the fonts that came from it (files on disk are untouched). */
  async function unlinkFolder() {
    await req((await store('readwrite', META)).delete('folder'));
    for (const r of await all()) if (r.source === 'folder') await remove(r.id);
  }

  g.FontDB = {
    all, put, remove, forFamily, renameFamily, groupFamilies, addFile,
    getFolder, setFolder, syncFolder, unlinkFolder,
    readFontInfo, writableFolder, writeToFolder,
  };
})(globalThis);
