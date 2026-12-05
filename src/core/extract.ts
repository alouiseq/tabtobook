import { Readability, isProbablyReaderable } from '@mozilla/readability';
import { sanitizeArticle, type SanitizedImage } from './sanitize';

export interface ExtractedArticle {
  url: string;
  title: string;
  author: string;
  siteName: string;
  published: string;
  lang: string;
  excerpt: string;
  /** Sanitized HTML; images carry data-t2b-img="n" and their absolute source URL. */
  html: string;
  images: SanitizedImage[];
  /** Usable images in the article before the per-book cap (>= images.length). Absent in 0.1.0 jobs. */
  imagesFound?: number;
  words: number;
  readerable: boolean;
  /** Suggested cover: og:image if it is also one of the article images, else first image. */
  leadImage?: number;
}

function meta(doc: Document, sel: string): string {
  return doc.querySelector(sel)?.getAttribute('content')?.trim() || '';
}

/**
 * Many news sites split one story into several identical "body" containers with ads in between
 * (e.g. Ars Technica's repeated .post-content blocks). Readability keeps only one of them.
 * On the clone only: merge same-class body containers that share an <article>/<main> ancestor.
 */
export function mergeSplitBodies(doc: Document): number {
  const BODYISH = /(content|body|text|story|entry|paywall|article)/i;
  const groups = new Map<string, Element[]>();
  for (const el of Array.from(doc.querySelectorAll('div[class], section[class]'))) {
    const cls = (el.getAttribute('class') || '').trim();
    if (!cls || !BODYISH.test(cls)) continue;
    // Real body chunks: at least 2 direct paragraphs with 60+ words (filters out teaser/related cards).
    const ps = Array.from(el.children).filter((c) => c.localName === 'p');
    const words = ps.reduce((n, p) => n + (p.textContent || '').trim().split(/\s+/).filter(Boolean).length, 0);
    if (ps.length < 2 || words < 60) continue;
    const scope = el.closest('article, main');
    if (!scope) continue;
    const key = `${el.localName}|${cls}`;
    const list = groups.get(key) || [];
    list.push(el);
    groups.set(key, list);
  }
  let merged = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const scope = list[0].closest('article, main');
    // No nesting, all in one scope.
    if (!list.every((e) => e.closest('article, main') === scope)) continue;
    if (list.some((a) => list.some((b) => a !== b && a.contains(b)))) continue;
    // If real headings sit between the containers, they are separate sections (e.g. MDN docs): leave alone.
    const first0 = list[0];
    const last0 = list[list.length - 1];
    const between = Array.from(scope!.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(
      (h) =>
        !list.some((e) => e.contains(h)) &&
        first0.compareDocumentPosition(h) & 4 /* FOLLOWING */ &&
        h.compareDocumentPosition(last0) & 4,
    );
    if (between.length) continue;
    const [first, ...rest] = list;
    for (const r of rest) {
      while (r.firstChild) first.appendChild(r.firstChild);
      r.remove();
      merged += 1;
    }
  }
  return merged;
}

/**
 * Clone-only fixes for markup Readability is known to mangle.
 * - MediaWiki wraps section headings as <div class="mw-heading"><h2>…</h2><span class="mw-editsection">…</span></div>;
 *   Readability sometimes discards the whole wrapper, losing every heading and the TOC. Unwrap it.
 */
export function preCleanForReadability(doc: Document): void {
  for (const e of Array.from(doc.querySelectorAll('.mw-editsection'))) e.remove();
  for (const w of Array.from(doc.querySelectorAll('div.mw-heading'))) {
    w.replaceWith(...Array.from(w.childNodes));
  }
  exposeMathML(doc);
}

const isHidden = (el: Element) =>
  el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || /display\s*:\s*none/i.test(el.getAttribute('style') || '');

/**
 * Client-side math renderers (MathJax 3, used by Wikipedia in Chrome; KaTeX) hide the MathML
 * (display:none / aria-hidden) and show an SVG or span soup instead. Readability drops hidden
 * nodes and our sanitizer drops SVG, which left blank holes. Keep the MathML visible and remove
 * the visual duplicate.
 */
export function exposeMathML(doc: Document): void {
  // MathJax 3 assistive MathML lives inside the container: keep only the <math>.
  for (const c of Array.from(doc.querySelectorAll('mjx-container'))) {
    const m = c.querySelector('math');
    if (m) c.replaceWith(m);
  }
  // KaTeX: .katex = .katex-mathml (MathML) + .katex-html (visual, aria-hidden).
  for (const k of Array.from(doc.querySelectorAll('.katex'))) {
    const m = k.querySelector('.katex-mathml math');
    if (m) k.replaceWith(m);
  }
  for (const m of Array.from(doc.querySelectorAll('math'))) {
    const text = (m.textContent || '').trim();
    // Unhide wrappers that exist only for this formula (same text), up to the nearest block.
    let el: Element | null = m.parentElement;
    let wrapper: Element | null = null;
    while (el && el !== doc.body && (el.textContent || '').trim() === text) {
      if (isHidden(el)) wrapper = el;
      el = el.parentElement;
    }
    if (wrapper) wrapper.replaceWith(m);
    m.removeAttribute('aria-hidden');
    m.removeAttribute('hidden');
    // The rendered copy right after it (MathJax SVG output, Wikipedia fallback image) duplicates it.
    let sib = m.nextElementSibling;
    while (sib && (sib.localName === 'mjx-container' || sib.matches('img.mwe-math-fallback-image-inline, img.mwe-math-fallback-image-display, .MathJax, .MathJax_SVG, .MathJax_Display'))) {
      const next = sib.nextElementSibling;
      sib.remove();
      sib = next;
    }
  }
}

const AO3_HOST = /(^|\.)(archiveofourown\.(org|com|net)|ao3\.org)$/i;

/**
 * Per-site title/author where the page's own metadata is known to be wrong.
 * - AO3 (Archive of Our Own, a fan-fiction archive): <meta name="author"> is always "Organization for
 *   Transformative Works" (the nonprofit that runs the site) and the tab title is "Work - Author - Fandom
 *   [Archive of Our Own]". The work's real title and author(s) are in the work preface.
 */
export function siteMetadata(doc: Document, url: string): { title?: string; author?: string } {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return {};
  }
  if (!AO3_HOST.test(host)) return {};
  const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const preface = doc.querySelector('#workskin .preface') || doc;
  const title = clean(preface.querySelector('h2.title')?.textContent);
  const byline = preface.querySelector('h3.byline');
  const names = byline
    ? Array.from(byline.querySelectorAll('a[rel="author"]')).map((a) => clean(a.textContent)).filter(Boolean)
    : [];
  // Anonymous / orphaned works have a byline without author links.
  const author = names.length ? [...new Set(names)].join(', ') : clean(byline?.textContent);
  return { title: title || undefined, author: author || undefined };
}

/** Run Readability on a clone of `doc` (never mutates the live page) and sanitize the result. */
export function extractArticle(doc: Document, url: string): ExtractedArticle | null {
  const readerable = isProbablyReaderable(doc);
  const opts = { charThreshold: 300, keepClasses: false };
  const clone = doc.cloneNode(true) as Document;
  preCleanForReadability(clone);
  let art = new Readability(clone, opts).parse();
  // Second pass with split bodies merged; keep it only if it recovers more text.
  const clone2 = doc.cloneNode(true) as Document;
  preCleanForReadability(clone2);
  if (mergeSplitBodies(clone2) > 0) {
    const art2 = new Readability(clone2, opts).parse();
    if (art2 && (art2.length ?? 0) > (art?.length ?? 0)) art = art2;
  }
  if (!art || !art.content) return null;
  let content = art.content;
  const og = meta(doc, 'meta[property="og:image"]');
  // Readability often drops the hero image that sits above the article body; add it back.
  if (og && !/<img[\s>]/i.test(content)) {
    const alt = meta(doc, 'meta[property="og:image:alt"]');
    const fig = doc.createElement('figure');
    const img = doc.createElement('img');
    img.setAttribute('src', og);
    img.setAttribute('alt', alt);
    fig.appendChild(img);
    content = fig.outerHTML + content;
  }
  const { root, images, imagesFound, words } = sanitizeArticle(content, doc, doc.baseURI || url);
  if (words < 30 && images.length === 0) return null;
  let leadImage: number | undefined;
  if (og) {
    try {
      const abs = new URL(og, url).href;
      leadImage = images.find((i) => i.url === abs)?.n;
    } catch {
      /* ignore */
    }
  }
  if (!leadImage && images.length) leadImage = images[0].n;
  const site = siteMetadata(doc, url);
  const title = (site.title || art.title || doc.title || '').replace(/\s+/g, ' ').trim();
  const author = (site.author || art.byline || meta(doc, 'meta[name="author"]') || '').replace(/\s+/g, ' ').trim().replace(/^by\s+/i, '');
  return {
    url,
    title: title || 'Untitled article',
    author: author.slice(0, 200),
    siteName: (art.siteName || meta(doc, 'meta[property="og:site_name"]') || '').trim(),
    published: (art.publishedTime || meta(doc, 'meta[property="article:published_time"]') || '').slice(0, 10),
    lang: art.lang || doc.documentElement.getAttribute('lang') || 'en',
    excerpt: (art.excerpt || '').slice(0, 300),
    html: root.innerHTML,
    images,
    imagesFound,
    words,
    readerable,
    leadImage,
  };
}
