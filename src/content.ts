/**
 * Injected on demand (activeTab + scripting) into the tab the user clicked on.
 * Reads the page, never modifies it, and returns the article plus any images it could fetch.
 */
import { extractArticle, type ExtractedArticle } from './core/extract';
import { bytesToBase64, sniffImageType } from './core/util';

export interface FetchedImage {
  n: number;
  url: string;
  mime: string | null;
  b64: string | null;
}

export interface ExtractResult {
  ok: true;
  article: ExtractedArticle;
  images: FetchedImage[];
}
export interface ExtractError {
  ok: false;
  error: string;
}

const MAX_BYTES = 8 * 1024 * 1024;

async function fetchImage(url: string): Promise<{ mime: string | null; b64: string | null }> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctl.signal, mode: 'cors', credentials: 'same-origin' });
    if (!r.ok) return { mime: null, b64: null };
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_BYTES) return { mime: null, b64: null };
    return { mime: sniffImageType(buf), b64: bytesToBase64(buf) };
  } catch {
    return { mime: null, b64: null };
  } finally {
    clearTimeout(t);
  }
}

async function run(): Promise<ExtractResult | ExtractError> {
  try {
    const article = extractArticle(document, location.href);
    if (!article) return { ok: false, error: "Couldn't find an article on this page." };
    const images: FetchedImage[] = [];
    const queue = [...article.images];
    const workers = Array.from({ length: 6 }, async () => {
      for (let im = queue.shift(); im; im = queue.shift()) {
        const r = await fetchImage(im.url);
        images.push({ n: im.n, url: im.url, ...r });
      }
    });
    await Promise.all(workers);
    images.sort((a, b) => a.n - b.n);
    return { ok: true, article, images };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

(globalThis as unknown as { __t2bExtract: typeof run }).__t2bExtract = run;
