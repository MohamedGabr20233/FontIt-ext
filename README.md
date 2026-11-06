<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="FontIt logo">
</p>

<h1 align="center">FontIt</h1>

<p align="center">
  <b>Try any font on any website, live.</b><br>
  Pick an element, choose from 1,900+ Google Fonts or your own files, and see it on the real page right away.
</p>

<p align="center">
  Free and open source (MIT) · Chrome, Edge and Brave · Nothing to sign up for
</p>

<p align="center">
  <img src="docs/screenshots/floating-panel.png" alt="FontIt floating panel next to a web page, with Playfair Display on the headline and Inter on the body" width="900">
</p>

---

## Contents

- [What it can do](#what-it-can-do)
- [Install (step by step)](#install-step-by-step)
- [Quick start](#quick-start)
- [Using FontIt](#using-fontit)
- [Your own fonts](#your-own-fonts)
- [Limitations](#limitations)
- [Troubleshooting](#troubleshooting)
- [Privacy and permissions](#privacy-and-permissions)
- [Updating](#updating)
- [For developers](#for-developers)
- [License](#license)

---

## What it can do

| | |
|---|---|
| 🎯 **Pick any element** | Hover to highlight, like the browser inspector, and click to select. A label shows the element's current font, size and weight. |
| 🔤 **All of Google Fonts** | The full, current catalog of 1,900+ families. Search, filter by category, and preview each font in its own style. |
| ⚡ **Live switching** | Click a font, or hold <kbd>↑</kbd>/<kbd>↓</kbd> to step through fonts and see each one on the page instantly. |
| 🌍 **Many languages** | Arabic, Hebrew, Cyrillic, Greek, Devanagari, Thai, Japanese, Korean, Chinese and more. FontIt detects the page language and shows matching fonts. |
| 🎚️ **Fine control** | Weight (including variable fonts), italic and size, applied to the element alone or to everything inside it. |
| 🪟 **Floating panel** | Pop the controls out into a panel you can drag anywhere on the page, so you see the whole design while you work. |
| 📁 **Your font folder** | Link a folder on your computer. Every font in it shows up in FontIt, on every website. |
| 🔗 **Embed code** | Paste a Google Fonts `<link>` (or Bunny Fonts, Fontshare…) to try those fonts, or save the real font files into your folder. |
| 📋 **Copy CSS** | Get ready-to-use CSS for everything you changed: `@import` lines, `@font-face` rules and selectors. |
| 🛡️ **Works on strict sites** | Fonts are added in a way that a site's security settings can't block (GitHub, for example). |

<p align="center">
  <img src="docs/screenshots/picker.png" alt="Picking a paragraph: a purple outline and a label showing p.lede · Inter 20px 400" width="800">
</p>

---

## Install (step by step)

FontIt isn't on the Chrome Web Store, so you install it straight from GitHub. It takes about a minute.

### 1. Download

1. Go to the [**Releases**](../../releases) page of this repository.
2. Under the latest version, click **`fontit-vX.Y.Z.zip`** to download it.
3. **Unzip** it somewhere you'll keep it, for example `Documents\FontIt`.

> ⚠️ Chrome loads the extension from that folder every time it starts. **Don't delete or move the folder** after installing.

<details>
<summary>Prefer git? Clone instead</summary>

```bash
git clone https://github.com/MohamedGabr20233/FontIt-ext.git
```
Then use the cloned folder in step 2.
</details>

### 2. Load it into your browser

1. Open the extensions page by typing this in the address bar:
   - **Chrome:** `chrome://extensions`
   - **Edge:** `edge://extensions`
   - **Brave:** `brave://extensions`
2. Turn on **Developer mode** (top-right in Chrome; left sidebar in Edge).
3. Click **Load unpacked**.
4. Select the unzipped **`fontit`** folder, the one that contains `manifest.json`.

FontIt now appears in your list of extensions.

### 3. Pin it to the toolbar

1. Click the **puzzle-piece icon** 🧩 next to the address bar.
2. Click the **pin** 📌 next to **FontIt**.

### 4. Try it

Open any website and click the FontIt icon, or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>.

> ℹ️ Chrome might occasionally show a notice about extensions running in developer mode. That's normal for extensions installed outside the Web Store. You can dismiss it.

---

## Quick start

1. Open a website and click the **FontIt** icon.
2. Click **Pick element**, then click a heading on the page.
3. Click any font in the list. The heading changes immediately.
4. Press <kbd>↓</kbd> a few times to flip through fonts.
5. Happy with it? Click **Copy CSS** and paste the result into your stylesheet.

<p align="center">
  <img src="docs/screenshots/popup.png" alt="The FontIt popup: target tabs, weight and size controls, font list with your own fonts on top, applied changes" width="380">
</p>

---

## Using FontIt

### Choose what to change

| Tab | Changes |
|---|---|
| **Picked element** | The element you clicked with **Pick element**. **Children** also restyles everything inside it. |
| **Whole page** | All text on the page. Icon fonts, SVGs and code blocks are left alone. |
| **Selector** | Anything matching a CSS selector you type, for example `h1, h2` or `.card p`. |

When rules overlap, the more specific one wins: **picked element > selector > whole page**. So you can set a body font for the whole page and still give one headline its own font.

### Picking an element

- **Hover** to highlight, then **click** to select.
- <kbd>↑</kbd> selects the **parent** of the highlighted element. This is useful when the highlight is too small.
- <kbd>Enter</kbd> selects the highlighted element. <kbd>Esc</kbd> or a right-click cancels.

### Finding fonts

- **Search** by name. Start typing anywhere in the list to jump to the search box.
- **Category** chips: Sans, Serif, Display, Hand(writing), Mono.
- **Language** menu: shows only fonts that support that script, previewed in it (for example `أبجد هوز` for Arabic). It switches on its own when the page is mostly in one language.
- **Keyboard:** <kbd>↑</kbd>/<kbd>↓</kbd> moves through the list and applies each font; <kbd>Enter</kbd> applies the highlighted one.

### Adjusting

- **Weight:** *Keep page weights* leaves bold text bold. Pick a number to force one weight. Variable fonts accept any weight in their range.
- **Size:** in px. Leave it empty to keep the page's sizes.
- **I (italic):** uses the real italic when the font has one, otherwise the browser slants the regular style.

Edits apply right away to the change you're working on. The **Applied** list at the bottom shows every change: click one to edit it, or × to remove it. **Reset** removes all of them.

### Floating panel

The toolbar popup closes whenever you click the page. For longer sessions, click the **pop-out button** ⧉ at the top of the popup:

- **Drag** the purple title bar to move the panel anywhere. It remembers the position.
- **–** minimizes it to a small bar (or double-click the bar). **×** closes it, and your font changes stay on the page.
- **Pick element** works while the panel is open, and the panel switches to the element you click.

### Reload

The **↻** button reloads your fonts and rescans your font folder, so you never have to close and reopen FontIt. Open popups also refresh by themselves when you change fonts on the **My fonts** page.

### Copy CSS

**Copy CSS** puts this on your clipboard:

```css
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@100..900&family=Playfair+Display:wght@700&display=swap');

body {
  font-family: 'Inter', sans-serif;
}

#headline {
  font-family: 'Playfair Display', serif;
  font-weight: 700;
}
```

For your own font files it adds `@font-face` rules that point to a `fonts/` folder. Copy those files next to your CSS.

---

## Your own fonts

Open the **`</>`** button in the popup, then click **Manage ↗**. This opens the **My fonts** page.

<p align="center">
  <img src="docs/screenshots/library.png" alt="My fonts page: linked font folder, upload area, Save from embed code, and font previews" width="800">
</p>

### Option A: Link a font folder (recommended)

1. Click **Choose font folder** and pick a folder, for example `Documents\Fonts`.
2. Chrome asks whether FontIt may view and edit files in it. Click **Allow**, or **Allow on every visit** if offered.
3. Put `.ttf`, `.otf`, `.woff` or `.woff2` files in the folder. Subfolders are fine.
4. In the popup, click **↻**. Your fonts appear at the top of the list as **My font**, on every website.

FontIt reads each file to get its real name, weight, italic and variable range. To remove a font, delete its file from the folder.

### Option B: Drop files

Drag font files onto **Drop font files** (or click it). With a folder linked, they're **copied into the folder** in a `<Family>/` subfolder. Without one, they're kept inside the extension. You can move them into a folder later with **Move uploaded files into the folder**.

### Option C: Embed code

- **Just try it:** in the popup's **`</>`** panel, paste embed code like this and click **Add fonts**:
  ```html
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@100..900&display=swap" rel="stylesheet">
  ```
  The fonts appear at the top of the list until you close the browser.
- **Keep it:** click **Save** next to the embed (or use **Save from embed code** on My fonts). FontIt downloads the font files into your folder:
  - **Google Fonts:** the complete `.ttf` files, the same ones Google's "Download family" button gives you, using variable versions when available.
  - **Other sites (Bunny Fonts, Fontshare…):** only the files for Latin characters, because those sites split fonts into pieces by alphabet.

Saved files are normal font files: you can also install them on your computer or use them in design apps.

---

## Limitations

**What Chrome doesn't allow**

- **Browser pages are off-limits.** FontIt can't run on `chrome://` pages, the new tab page, the Chrome Web Store or other extensions' pages. It shows *"Can't run on this page"*, which is expected.
- **The toolbar popup can't be moved.** Chrome always attaches it under the icon. Use the floating panel instead.
- **Folder access needs your OK.** After a browser restart Chrome may ask again. Choose **Allow on every visit** to stop that.
- **No system folders.** Chrome won't let you link `C:\Windows\Fonts` or similar. Use your own folder.

**How FontIt works today**

- **Changes are temporary.** They last until you reload or leave the page, and nothing is saved per website. Use **Copy CSS** to keep your result.
- **Only the main page.** Content inside iframes (embedded videos, ads, some widgets) isn't changed.
- **Icon detection is a guess.** *Whole page* skips elements whose class contains `icon` or starts with `fa`. A few normal elements with such names keep their font, and an unusually named icon font may get replaced. Use **Selector** or **Picked element** for those.
- **Strict sites and other alphabets.** On sites with strict security settings, other alphabets are only guaranteed for the page's main language. Fonts split into very many pieces, such as Chinese and Japanese fonts, may show only part of their characters there.
- **`.woff2` names come from the file name.** FontIt can't read the name stored inside `.woff2` files, so it uses the file name. You can rename a family on the My fonts page.
- **Embed fonts disappear when the browser closes** unless you **Save** them.
- **The floating panel is a fixed size** (380 px wide). Minimize it if it's in the way.
- **Copy CSS can be blocked in the floating panel** on a few sites. If that happens, use **Copy CSS** from the toolbar popup.

**Distribution**

- **No automatic updates.** Because FontIt is installed from GitHub instead of the Web Store, you update by downloading the new release (see [Updating](#updating)).
- **Developer mode** must stay on for unpacked extensions.

**Font licenses**

- Google Fonts are open source (mostly SIL Open Font License), so you can use and share them freely. Check the license of any other font before using it on a website.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| *"Can't run on this page"* | You're on a browser page (new tab, `chrome://…`, Web Store). Open a regular website. |
| Nothing happens after picking | Open FontIt again. In Chrome 127+ it reopens by itself. Or use the floating panel so it stays open. |
| *"Folder needs access again"* | Open **Manage**, click **Allow access**, and choose **Allow on every visit**. |
| A new font file doesn't show up | Click **↻** in the popup. Check the file is `.ttf`, `.otf`, `.woff` or `.woff2`. |
| A font name looks wrong | Rename the family on the **My fonts** page. This happens mostly with `.woff2` files. |
| Some text didn't change | It may be inside an iframe, be an icon, or have a more specific rule. Try **Pick element** on it directly. |
| The site's own JavaScript resets things | Some sites rebuild parts of the page. Pick the element again after it reloads. |
| Fonts list says "Offline" | FontIt couldn't reach Google Fonts and is showing a short built-in list. Check your connection and reopen. |
| It stopped working after an update | Go to `chrome://extensions` and click ↻ on FontIt, then reload the web page. |

---

## Privacy and permissions

FontIt has **no servers, no accounts, no analytics and no tracking.**

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | Lets FontIt run on the tab where **you** open it, and only that tab. |
| `storage`, `unlimitedStorage` | Remembers your settings and the font list, and stores uploaded font files on your computer. |
| `fonts.google.com`, `fonts.googleapis.com`, `fonts.gstatic.com` | Downloads the Google Fonts catalog and font files. |
| Folder access (asked when you link one) | Reads and saves font files in the folder **you** choose. Nothing else on your computer is touched. |

The only network requests go to Google Fonts, plus any font link you paste yourself.

---

## Updating

1. Download the newest `fontit-vX.Y.Z.zip` from [Releases](../../releases).
2. Replace the contents of your FontIt folder with the new files. Use the same folder.
3. Open `chrome://extensions` and click **↻** on the FontIt card.

Your settings, linked folder and fonts are kept.

---

## For developers

No build step: it's plain HTML, CSS and JavaScript (Manifest V3).

### Project layout

| File | What it does |
|---|---|
| `manifest.json` | Extension setup and permissions |
| `popup.html/css/js` | The main UI, used both as the toolbar popup and inside the floating panel |
| `content.js` | Injected into the page on demand: element picker, floating panel, applies the font rules |
| `background.js` | Fetches the Google Fonts catalog, downloads font files, reads embed stylesheets |
| `library.html/css/js` | The **My fonts** page: folder link, uploads, saving from embed code |
| `fontdb.js` | Font storage (IndexedDB), folder sync, reads font names and weights from inside the files |
| `shared.js` | Helpers shared by the scripts above (Google Fonts URLs, embed-code parsing) |
| `icons/` | `icon.svg` (master), `icon-small.svg` (16 px version), exported PNGs |

### Working on it

1. Load the folder with **Load unpacked** (see [Install](#2-load-it-into-your-browser)).
2. After editing:
   - `popup.*` or `library.*`: reopen the popup or reload the page.
   - `background.js` or `manifest.json`: click **↻** on the extension card.
   - `content.js`: click **↻** on the card, **then reload the web page**.
3. To debug: right-click the popup and choose **Inspect**; for the background script, click **service worker** on the extension card; content-script logs appear in the page's DevTools console.

### Making a release

1. Bump `"version"` in `manifest.json`, for example to `1.2.1`.
2. Commit, then tag and push:
   ```bash
   git tag v1.2.1
   git push && git push --tags
   ```
3. GitHub Actions builds `fontit-v1.2.1.zip` and attaches it to a new Release. The build fails if the tag and manifest version don't match.

---

## License

[MIT](LICENSE): free to use, change and share.

Fonts are not part of this project. Google Fonts are served by Google under their own open licenses; other fonts belong to their authors.
