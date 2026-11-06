# Font Tryout

Chrome extension (Manifest V3) that lets you try any Google Font on any website, inspector-style.

Free and open source (MIT). It is not on the Chrome Web Store, so you install it from GitHub.

## Install

1. Download the latest `font-tryout-vX.Y.Z.zip` from the [Releases](../../releases) page and unzip it somewhere permanent. Chrome loads the extension from that folder, so don't delete it.
   You can also clone the repo: `git clone <repo-url>`.
2. Open `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped `font-tryout` folder (the one containing `manifest.json`).
5. Pin the extension from the puzzle-piece menu. Open it with the toolbar icon or `Alt+Shift+F`.

**Update:** download the new zip and replace the folder contents, then click ↻ on the extension card in `chrome://extensions`.

## Develop

Edit files, then reload:

- `popup.*`: close and reopen the popup.
- `background.js` or `manifest.json`: click ↻ on the extension card.
- `content.js`: click ↻ on the card, then reload the web page.

To debug the popup, right-click the popup and choose **Inspect**. For the background script, click **service worker** on the extension card. Content-script logs appear in the page's DevTools console.

To release, bump `version` in `manifest.json`, commit, then run `git tag v1.0.1 && git push --tags`. GitHub Actions builds the zip and attaches it to a new Release.

## Use

- **Pick element**: hover the page, click an element (`↑` selects the parent, `Esc` cancels). The popup reopens on its own in Chrome 127+. Otherwise click the icon again.
- **Whole page**: restyles all text. Icon fonts, SVG and code blocks are left alone.
- **Selector**: any CSS selector, for example `h1, h2` or `.card p`.
- Search or filter the font list, then click a font. With the list focused, `↑`/`↓` steps through fonts and applies each one live.
- **Weight / Size / Italic / Children** change the active rule as you edit them. "Keep page weights" loads the font's full weight range, so bold text stays bold.
- **Copy CSS** copies an `@import` line plus the rules. **Reset** removes every change.

Changes last only for the current page view. Reloading the page clears them.

## How it works

| File | Role |
| --- | --- |
| `popup.*` | UI: target, controls, font list (each font previewed in itself) |
| `content.js` | Injected on demand: picker overlay, applies rules through a constructed stylesheet |
| `background.js` | Gets the Google Fonts catalog (cached for 7 days, with an offline fallback list) and downloads font files |
| `shared.js` | css2 URL builder and fallback stacks |

Latin and Latin-ext font files are downloaded by the extension and added to the page as binary `FontFace` objects. Because of this, sites with a strict Content Security Policy (for example GitHub) still render the fonts. Other scripts such as Cyrillic or CJK load lazily by URL, but only where the page's CSP allows `fonts.gstatic.com`.

Permissions: `activeTab` and `scripting` (the extension runs only on the tab where you open it), `storage` (catalog cache), and the three Google Fonts hosts.
