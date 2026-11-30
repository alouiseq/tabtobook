/**
 * Node pipeline test: real public URL -> jsdom -> Readability+sanitizer (same code as the extension)
 * -> EPUB -> epubcheck. Images: only JPEG/PNG/GIF are embedded here (the browser build also converts
 * WebP/AVIF/SVG via canvas, which Node can't do; that path is covered by browser-e2e).
 */
import { JSDOM } from 'jsdom';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { extractArticle } from '../src/core/extract';
import { prepareChapter, buildEpub, type EpubImage } from '../src/core/epub';
import { sniffImageType, slugify, EPUB_SAFE_IMAGE_TYPES } from '../src/core/util';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const urls = readFileSync('e2e/urls.txt', 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
mkdirSync('e2e/out', { recursive: true });
const results: unknown[] = [];

for (const url of urls) {
  const row: Record<string, unknown> = { url };
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US' } });
    row.http = res.status;
    const html = await res.text();
    const dom = new JSDOM(html, { url: res.url });
    (globalThis as any).XMLSerializer = dom.window.XMLSerializer;
    const art = extractArticle(dom.window.document, res.url);
    if (!art) throw new Error('no article');
    row.title = art.title;
    row.author = art.author;
    row.words = art.words;
    row.imagesFound = art.images.length;
    const embedded = new Map<number, EpubImage>();
    let skippedType = 0;
    await Promise.all(
      art.images.map(async (im) => {
        try {
          const r = await fetch(im.url, { headers: { 'User-Agent': UA } });
          if (!r.ok) return;
          const b = new Uint8Array(await r.arrayBuffer());
          const t = sniffImageType(b);
          if (t && EPUB_SAFE_IMAGE_TYPES.has(t)) embedded.set(im.n, { n: im.n, mediaType: t as EpubImage['mediaType'], data: b });
          else skippedType++;
        } catch {
          /* network error: image dropped */
        }
      }),
    );
    row.imagesEmbedded = embedded.size;
    row.imagesNeedConversion = skippedType;
    const root = dom.window.document.createElement('div');
    root.innerHTML = art.html;
    const { bodyXhtml, toc } = prepareChapter(root, embedded, art.title);
    row.tocEntries = toc.length;
    const bytes = buildEpub({
      title: art.title, author: art.author || undefined, language: art.lang, sourceUrl: art.url,
      siteName: art.siteName || undefined, published: art.published || undefined, bodyXhtml, toc,
      images: [...embedded.values()].sort((a, b) => a.n - b.n),
      coverImage: art.leadImage && embedded.has(art.leadImage) ? art.leadImage : undefined,
    });
    const file = `e2e/out/${slugify(art.title, 50)}.epub`;
    writeFileSync(file, bytes);
    row.file = file;
    row.kb = Math.round(bytes.length / 1024);
    let out = '';
    try {
      out = execFileSync('java', ['-jar', '/opt/epubcheck-5.2.1/epubcheck.jar', file, '--json', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e: any) {
      out = e.stdout || '';
    }
    const j = JSON.parse(out.slice(out.indexOf('{')));
    const msgs = j.messages as { severity: string; ID: string; message: string; locations: { path: string; line: number }[] }[];
    row.epubcheck = {
      fatal: msgs.filter((m) => m.severity === 'FATAL').length,
      errors: msgs.filter((m) => m.severity === 'ERROR').length,
      warnings: msgs.filter((m) => m.severity === 'WARNING').length,
      sample: msgs.filter((m) => m.severity !== 'USAGE' && m.severity !== 'INFO').slice(0, 5).map((m) => `${m.severity} ${m.ID}: ${m.message} @${m.locations?.[0]?.path}:${m.locations?.[0]?.line}`),
    };
  } catch (e) {
    row.error = e instanceof Error ? e.message : String(e);
  }
  results.push(row);
  console.log(JSON.stringify(row));
}
writeFileSync('e2e/node-results.json', JSON.stringify(results, null, 2));
