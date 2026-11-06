const $ = (s) => document.querySelector(s);

const WEIGHT_NAMES = {
  100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium',
  600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black',
};
const loadedFaces = new Set(); // record ids already registered for previews

function faceLabel(rec) {
  const [a, b] = String(rec.weight).split(/\s+/);
  const weight = b && b !== a ? `Variable ${a}–${b}` : `${WEIGHT_NAMES[a] || ''} ${a}`.trim();
  return rec.style !== 'normal' ? `${weight} Italic` : weight;
}

function formatBytes(n) {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
}

function registerPreview(rec) {
  if (loadedFaces.has(rec.id)) return;
  loadedFaces.add(rec.id);
  const face = new FontFace(rec.family, rec.data, { weight: String(rec.weight), style: rec.style });
  face.load().then((f) => document.fonts.add(f)).catch(() => {});
}

let lastSignature = null;

async function render() {
  const records = await FontDB.all();
  // Tell open popups / floating panels to reload when the library changed.
  const signature = records.map((r) => `${r.id}:${r.family}`).sort().join('|');
  if (lastSignature !== null && signature !== lastSignature) {
    chrome.runtime.sendMessage({ type: 'ft:libraryChanged' }).catch(() => {});
  }
  lastSignature = signature;
  const families = FontDB.groupFamilies(records).sort((a, b) => a.family.localeCompare(b.family));
  const list = $('#families');
  list.textContent = '';
  $('#empty').hidden = families.length > 0;
  const total = records.reduce((n, r) => n + r.size, 0);
  const summary = $('#summary');
  summary.textContent = families.length
    ? `${families.length} ${families.length === 1 ? 'family' : 'families'} · ${records.length} file${records.length === 1 ? '' : 's'} · ${formatBytes(total)}`
    : '';
  const uploads = records.filter((r) => r.source !== 'folder').length;
  if (uploads && (await FontDB.getFolder())) {
    const move = document.createElement('button');
    move.className = 'btn-link';
    move.textContent = `Move ${uploads} uploaded file${uploads === 1 ? '' : 's'} into the folder`;
    move.addEventListener('click', moveUploadsToFolder);
    summary.append(' · ', move);
  }

  const sample = $('#sample').value || 'The quick brown fox';
  const size = $('#sampleSize').value;

  for (const fam of families) {
    fam.files.forEach(registerPreview);
    const li = document.createElement('li');
    li.className = 'family';

    const head = document.createElement('div');
    head.className = 'family-head';
    const name = document.createElement('input');
    name.className = 'family-name';
    name.value = fam.family;
    name.title = 'Rename: this is the name used in CSS';
    name.setAttribute('aria-label', 'Family name');
    name.addEventListener('change', async () => {
      const to = name.value.trim();
      if (!to || to === fam.family) {
        name.value = fam.family;
        return;
      }
      await FontDB.renameFamily(fam.family, to);
      loadedFaces.clear(); // re-register under the new name
      toast(`Renamed to ${to}`);
      render();
    });
    name.addEventListener('keydown', (e) => e.key === 'Enter' && name.blur());

    head.append(name);
    const fromFolder = fam.files.filter((r) => r.source === 'folder');
    const uploads = fam.files.filter((r) => r.source !== 'folder');
    if (fromFolder.length) {
      const badge = document.createElement('span');
      badge.className = 'source';
      badge.textContent = 'from folder';
      badge.title = 'To remove these, delete the files from your font folder';
      head.append(badge);
    }
    if (uploads.length) {
      const del = document.createElement('button');
      del.className = 'btn-text';
      del.textContent = fromFolder.length ? 'Delete uploads' : 'Delete family';
      del.addEventListener('click', async () => {
        if (!confirm(`Delete ${uploads.length} uploaded file${uploads.length === 1 ? '' : 's'} of ${fam.family}?`)) return;
        for (const r of uploads) await FontDB.remove(r.id);
        toast(`Deleted ${fam.family}`);
        render();
      });
      head.append(del);
    }

    const preview = document.createElement('div');
    preview.className = 'preview';
    preview.textContent = sample;
    preview.style.fontFamily = `"${fam.family}", sans-serif`;
    preview.style.fontSize = `${size}px`;
    preview.dataset.preview = '';

    const faces = document.createElement('div');
    faces.className = 'faces';
    for (const rec of fam.files.sort((a, b) => parseInt(a.weight) - parseInt(b.weight))) {
      const chip = document.createElement('span');
      chip.className = 'face';
      chip.title = `${rec.path || rec.fileName} · ${formatBytes(rec.size)}`;
      const label = document.createElement('b');
      label.textContent = faceLabel(rec);
      label.style.fontFamily = `"${rec.family}", sans-serif`;
      label.style.fontWeight = String(rec.weight).split(/\s+/)[0];
      label.style.fontStyle = rec.style;
      const file = document.createElement('span');
      file.textContent = rec.fileName;
      chip.append(label, file);
      if (rec.source !== 'folder') {
        const x = document.createElement('button');
        x.className = 'x';
        x.textContent = '×';
        x.setAttribute('aria-label', `Remove ${rec.fileName}`);
        x.addEventListener('click', async () => {
          await FontDB.remove(rec.id);
          render();
        });
        chip.append(x);
      } else {
        chip.style.paddingRight = '10px';
      }
      faces.append(chip);
    }

    li.append(head, preview, faces);
    list.append(li);
  }
}

/**
 * Save font files: into <folder>/<Family>/ when a folder is linked (and Chrome
 * lets us write), otherwise inside the extension. items: [{ name, data }]
 * Returns { families, failed, where: 'folder' | 'extension' }.
 */
async function saveFonts(items, { interactive = true } = {}) {
  const folder = await FontDB.writableFolder({ interactive });
  const families = new Set();
  const failed = [];
  for (const { name, data, family: hint } of items) {
    try {
      // Validate before writing anything to disk.
      await new FontFace('ft-validate', data).load();
      const info = await FontDB.readFontInfo(data, name);
      const family = info.family || hint || 'My Font';
      if (folder) await FontDB.writeToFolder(folder, hint || family, name, data);
      else await FontDB.addFile(new File([data], name));
      families.add(family);
    } catch {
      failed.push(name);
    }
  }
  if (folder) await syncAndRender(false);
  else await render();
  return { families: [...families], failed, where: folder ? 'folder' : 'extension' };
}

function reportSave({ families, failed, where }, extra = '') {
  if (failed.length) toast(`Couldn't read: ${failed.join(', ')}`, true);
  else if (families.length) {
    const place = where === 'folder' ? 'your font folder' : 'the extension (link a folder to save files there)';
    toast(`Saved ${families.join(', ')} to ${place}${extra}`);
  }
}

async function addFiles(fileList) {
  const files = [...fileList].filter((f) => /\.(woff2?|ttf|otf)$/i.test(f.name));
  if (!files.length) {
    toast('Only .woff2, .woff, .ttf and .otf files', true);
    return;
  }
  const drop = $('#drop');
  drop.classList.add('busy');
  const items = await Promise.all(files.map(async (f) => ({ name: f.name, data: await f.arrayBuffer() })));
  const result = await saveFonts(items);
  drop.classList.remove('busy');
  reportSave(result);
}

// Uploads kept inside the extension -> real files in the folder.
async function moveUploadsToFolder() {
  const folder = await FontDB.writableFolder({ interactive: true });
  if (!folder) {
    toast('Chrome did not allow writing to the folder', true);
    return;
  }
  const uploads = (await FontDB.all()).filter((r) => r.source !== 'folder');
  for (const r of uploads) {
    await FontDB.writeToFolder(folder, r.family, r.fileName, r.data);
    await FontDB.remove(r.id);
  }
  await syncAndRender(false);
  toast(`Moved ${uploads.length} file${uploads.length === 1 ? '' : 's'} into your font folder`);
}

// ---- Save from embed code ----------------------------------------------

async function saveEmbed() {
  const urls = FT.extractCssUrls($('#embedInput').value);
  if (!urls.length) {
    toast('No stylesheet link found. Paste the <link> or @import code.', true);
    return;
  }
  // Ask for write access first, while we still have the click's user activation.
  const folder = await FontDB.writableFolder({ interactive: true });
  if (!folder && (await FontDB.getFolder())) {
    toast('Chrome did not allow writing to the folder', true);
    return;
  }
  const btn = $('#embedSave');
  btn.disabled = true;
  const items = [];
  let partial = false;
  try {
    for (const url of urls) {
      btn.textContent = 'Finding files…';
      const plan = await chrome.runtime.sendMessage({ type: 'ft:downloadPlan', url });
      if (!plan?.ok) throw new Error(plan?.error || 'Could not read that link');
      let i = 0;
      for (const f of plan.files) {
        btn.textContent = `Downloading ${++i}/${plan.files.length}…`;
        const res = await fetch(f.url);
        if (!res.ok) throw new Error(`Download failed for ${f.name} (HTTP ${res.status})`);
        items.push({ name: f.name, family: f.family, data: await res.arrayBuffer() });
        partial ||= f.partial;
      }
    }
    btn.textContent = 'Saving…';
    const result = await saveFonts(items, { interactive: false });
    $('#embedInput').value = '';
    reportSave(result, partial ? ' (Latin characters only)' : '');
  } catch (err) {
    toast(err.message || String(err), true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save to folder';
  }
}

// ---- Font folder --------------------------------------------------------

function showFolder(state) {
  const box = $('.folder');
  const status = $('#folderStatus');
  box.classList.toggle('linked', state.status === 'ok');
  box.classList.toggle('warn', state.status === 'needs-permission' || state.status === 'error');
  $('#folderAllow').hidden = state.status !== 'needs-permission';
  $('#folderRescan').hidden = state.status !== 'ok';
  $('#folderUnlink').hidden = state.status === 'none';
  $('#folderChoose').textContent = state.status === 'none' ? 'Choose font folder' : 'Change';
  $('#folderChoose').classList.toggle('btn-primary', state.status === 'none');

  status.textContent = '';
  const code = document.createElement('code');
  code.textContent = state.name || '';
  if (state.status === 'none') {
    status.textContent = 'Link a folder on your computer. Put font files in it and they show up here and in the popup automatically.';
  } else if (state.status === 'needs-permission') {
    status.append(code, ' is linked. Chrome needs your OK to read it again. Click Allow access and choose "Allow on every visit".');
  } else if (state.status === 'error') {
    status.append(code, ` couldn't be read: ${state.error}. It may have been moved or renamed. Choose it again.`);
  } else {
    status.append(code, ` · ${state.count} font file${state.count === 1 ? '' : 's'} · rescanned on every visit and whenever you come back to this tab`);
  }
}

async function syncAndRender(interactive = false) {
  const result = await FontDB.syncFolder({ interactive });
  showFolder(result);
  if (result.status === 'ok' && (result.added || result.removed)) {
    const bits = [];
    if (result.added) bits.push(`${result.added} added`);
    if (result.removed) bits.push(`${result.removed} removed`);
    toast(`Folder synced: ${bits.join(', ')}`);
  }
  if (result.failed?.length) toast(`Couldn't read: ${result.failed.join(', ')}`, true);
  await render();
  return result;
}

$('#folderChoose').addEventListener('click', async () => {
  let handle;
  try {
    // readwrite so uploads and embed fonts can be saved into it
    handle = await window.showDirectoryPicker({ id: 'font-tryout-fonts', mode: 'readwrite' });
  } catch (err) {
    if (err?.name !== 'AbortError') toast(err.message || String(err), true);
    return;
  }
  const old = await FontDB.getFolder();
  if (old && !(await old.isSameEntry(handle))) await FontDB.unlinkFolder();
  await FontDB.setFolder(handle);
  $('#folderChoose').disabled = true;
  await syncAndRender(true);
  $('#folderChoose').disabled = false;
});
$('#folderAllow').addEventListener('click', async () => {
  await FontDB.writableFolder({ interactive: true }); // read + write in one prompt
  syncAndRender(true);
});
$('#embedSave').addEventListener('click', saveEmbed);
$('#folderRescan').addEventListener('click', () => syncAndRender(false));
$('#folderUnlink').addEventListener('click', async () => {
  if (!confirm('Unlink the font folder? Its fonts leave your library. The files on disk are not touched.')) return;
  await FontDB.unlinkFolder();
  showFolder({ status: 'none' });
  render();
});
// Added files in Explorer/Finder? Coming back to the tab picks them up.
window.addEventListener('focus', () => syncAndRender(false));

// ---- Events -----------------------------------------------------------

const drop = $('#drop');
$('#fileInput').addEventListener('change', (e) => {
  addFiles(e.target.files);
  e.target.value = '';
});
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    $('#fileInput').click();
  }
});
['dragenter', 'dragover'].forEach((t) =>
  document.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  })
);
['dragleave', 'drop'].forEach((t) =>
  document.addEventListener(t, (e) => {
    e.preventDefault();
    if (t === 'drop' || e.target === document.documentElement) drop.classList.remove('over');
  })
);
document.addEventListener('drop', (e) => {
  if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
});

const updatePreviews = () => {
  document.querySelectorAll('[data-preview]').forEach((el) => {
    el.textContent = $('#sample').value || 'The quick brown fox';
    el.style.fontSize = `${$('#sampleSize').value}px`;
  });
};
$('#sample').addEventListener('input', updatePreviews);
$('#sampleSize').addEventListener('input', updatePreviews);

let toastTimer = 0;
function toast(text, isError = false) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('error', isError);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

// Opened from the popup's "Save" button: prefill the embed link.
const embedParam = new URLSearchParams(location.search).get('embed');
if (embedParam) {
  $('#embedInput').value = embedParam;
  $('#embedSection').scrollIntoView({ block: 'center' });
  $('#embedSave').focus();
}

syncAndRender(false);
