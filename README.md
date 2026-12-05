# TabToBook

A free Chrome extension that turns the article in your current tab into a clean EPUB for your e-reader. Edit the title and author, drop images you don't want, then download the file. It works with Kindle (through Amazon's own Send to Kindle page), Kobo, Boox, PocketBook, and other EPUB readers.

Everything runs in your browser. No account, no servers, no analytics.

- Website: [tabtobook.app](https://tabtobook.app)
- Chrome Web Store: [Add TabToBook](https://chromewebstore.google.com/detail/tabtobook-save-articles-a/bknppdmpbnakclfjimaldnmamncmmhhn)
- Privacy policy: [tabtobook.app/privacy](https://tabtobook.app/privacy)

## Install

[Add TabToBook from the Chrome Web Store](https://chromewebstore.google.com/detail/tabtobook-save-articles-a/bknppdmpbnakclfjimaldnmamncmmhhn). It's free.

To load a local build instead: run `npm install` and `npm run build`, then in Chrome open `chrome://extensions`, turn on Developer mode, and choose "Load unpacked" on the `dist/` folder.

## Build

```bash
npm install
npm test
npm run build
```

- `npm test` runs the unit tests (Vitest).
- `npm run build` typechecks, bundles the extension, and writes `release/tabtobook-<version>.zip`.
- Load unpacked from `dist/`.

Optional browser end-to-end tests: `node e2e/browser-e2e.mjs` (needs a Chromium build that allows `--load-extension`; the script looks for `/opt/ungoogled-chromium/chrome`). There is also a node-only path in `e2e/node-e2e.ts`.

## Privacy

TabToBook does not collect, sell, share, or transmit personal data. It has no servers, accounts, analytics, or ads. It reads a page only when you click it, using Chrome's `activeTab` permission. EPUBs are built on your device.

Required permissions: `activeTab`, `scripting`, `storage`, `contextMenus`, and `downloads`. Version 0.1.2 also has optional per-site image access, requested only if you click "Allow images from &lt;site&gt;" in the preview so blocked images can be included. Nothing is granted at install.

Questions: [privacy@tabtobook.app](mailto:privacy@tabtobook.app). Full policy: [tabtobook.app/privacy](https://tabtobook.app/privacy).

## Changes

- **0.1.3:** Books from pages with unusual table or date markup now stay EPUB-valid (for example Wikipedia's `<th scope="column">`, plus invalid `colspan`, free-text `<time datetime>`, and non-URL `cite` values). Word counts treat paragraph boundaries as spaces, so pages such as AO3 works are counted more accurately. AO3 (Archive of Our Own, a fan-fiction archive) works use the work title and author byline instead of the tab title and the site-wide "Organization for Transformative Works" meta author. No permission changes.

## License

MIT © 2026 Alouise Quiatchon

Third-party libraries: [@mozilla/readability](https://github.com/mozilla/readability) (Apache-2.0) and [fflate](https://github.com/101arrowz/fflate) (MIT). Their license texts are copied into `dist/licenses/` at build time.
