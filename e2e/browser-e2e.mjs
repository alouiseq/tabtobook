// Browser E2E: load the built extension in Chromium, inject dist/content.js into real pages
// (same code the extension injects via chrome.scripting), hand the result to the real preview page,
// click "Download EPUB only", and collect the downloaded files for epubcheck.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'e2e/browser-out');
const urls = fs.readFileSync(path.join(ROOT, 'e2e/urls.txt'), 'utf8').split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
const contentJs = fs.readFileSync(path.join(DIST, 'content.js'), 'utf8');
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });

const UDD = '/tmp/t2b-e2e-profile';
fs.rmSync(UDD, { recursive: true, force: true }); fs.mkdirSync(path.join(UDD, 'Default'), { recursive: true });
fs.writeFileSync(path.join(UDD, 'Default/Preferences'), JSON.stringify({ download: { default_directory: OUT, prompt_for_download: false } }));
const browser = await puppeteer.launch({ userDataDir: UDD,
  executablePath: '/opt/ungoogled-chromium/chrome', headless: true,
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--no-sandbox', '--window-size=1280,800'],
  defaultViewport: { width: 1280, height: 800 },
});
const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'), { timeout: 15000 });
const extId = new URL(sw.url()).host;
console.log(JSON.stringify({ extensionLoaded: true, extId }));

// Welcome page opened on install?
await new Promise((r) => setTimeout(r, 1500));
const pages0 = await browser.pages();
const welcome = pages0.find((p) => p.url().includes('preview.html#welcome'));
if (welcome) { await welcome.screenshot({ path: path.join(OUT, 'shot-welcome.png') }); }
console.log(JSON.stringify({ welcomeOpened: !!welcome }));

for (const [i, url] of urls.entries()) {
  const r = { url };
  const page = await browser.newPage();
  try {
    await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0 Safari/537.36');
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
    await page.evaluate(contentJs);
    const res = await page.evaluate(() => globalThis.__t2bExtract());
    if (!res?.ok) throw new Error('extract failed: ' + JSON.stringify(res).slice(0, 200));
    r.title = res.article.title; r.words = res.article.words;
    r.imagesFound = res.images.length; r.imagesFetchedInPage = res.images.filter((x) => x.b64).length; r.imgUrls = res.images.filter((x) => !x.b64).map((x) => x.url);
    const prev = await browser.newPage();
    await prev.goto(`chrome-extension://${extId}/preview.html#welcome`);
    const id = `e2e-${i}`;
    await prev.evaluate((id, job) => new Promise((ok, bad) => {
      const q = indexedDB.open('tabtobook', 1);
      q.onupgradeneeded = () => q.result.createObjectStore('jobs');
      q.onsuccess = () => { const t = q.result.transaction('jobs', 'readwrite'); t.objectStore('jobs').put({ ...job, createdAt: Date.now() }, id); t.oncomplete = ok; t.onerror = () => bad(t.error); };
    }), id, res);
    await prev.goto(`chrome-extension://${extId}/preview.html#${id}`);
    await prev.reload();
    await prev.waitForSelector('#download:not([disabled])', { timeout: 30000 });
    await prev.waitForFunction(() => !/fetching|loading|converting/i.test(document.getElementById('img-status')?.textContent || ''), { timeout: 45000 }).catch(() => {});
    r.imgStatus = await prev.$eval('#img-status', (e) => e.textContent.trim()).catch(() => '');
    if (i < 3) await prev.screenshot({ path: path.join(OUT, `shot-preview-${i}.png`) });
    const before = new Set(fs.readdirSync(OUT));
    await prev.click('#download');
    const t0 = Date.now(); let file;
    while (Date.now() - t0 < 20000) {
      file = fs.readdirSync(OUT).find((f) => !before.has(f) && f.endsWith('.epub') && !f.endsWith('.crdownload'));
      if (file) break; await new Promise((x) => setTimeout(x, 300));
    }
    if (!file) throw new Error('no download');
    await new Promise((x) => setTimeout(x, 500));
    r.file = file; r.kb = Math.round(fs.statSync(path.join(OUT, file)).size / 1024);
    const swc = await sw.worker();
    r.chromeFilename = await swc.evaluate(async () => { const [d] = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }); return d?.filename; });
    r.doneShown = await prev.$eval('#done', (e) => !e.hidden);
    await prev.close();
  } catch (e) { r.error = String(e.message || e); }
  await page.close();
  console.log(JSON.stringify(r));
}
// Popup render screenshot (as a tab)
const pop = await browser.newPage(); await pop.setViewport({ width: 380, height: 260 });
await pop.goto(`chrome-extension://${extId}/popup.html`); await new Promise((x) => setTimeout(x, 500));
await pop.screenshot({ path: path.join(OUT, 'shot-popup.png') });
const pv = await browser.newPage(); await pv.goto(`chrome-extension://${extId}/privacy.html`); await pv.screenshot({ path: path.join(OUT, 'shot-privacy.png') });
await browser.close();
