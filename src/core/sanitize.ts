/**
 * Turns Readability output into a small, safe, EPUB-friendly HTML subset.
 * Works on any DOM implementation (browser or jsdom): pass the Document to use.
 */

const KEEP = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'em', 'strong', 'b', 'i', 'u', 's', 'sub', 'sup',
  'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody',
  'tfoot', 'tr', 'th', 'td', 'caption', 'img', 'figure', 'figcaption', 'br', 'hr', 'span', 'div',
  'section', 'article', 'aside', 'cite', 'q', 'abbr', 'small', 'mark', 'del', 'ins', 'kbd',
  'samp', 'var', 'time',
]);

/** Removed together with their content. */
const DROP = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea',
  'noscript', 'svg', 'video', 'audio', 'canvas', 'template', 'link', 'meta', 'source',
  'track', 'map', 'area', 'dialog', 'frame', 'frameset', 'head', 'title', 'base', 'portal',
]);

const ATTRS: Record<string, string[]> = {
  a: ['href', 'title'],
  img: ['src', 'alt', 'title'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan', 'scope'],
  abbr: ['title'],
  time: ['datetime'],
  ol: ['start'],
  q: ['cite'],
  blockquote: ['cite'],
};

export interface SanitizedImage {
  /** 1-based index; the <img> carries data-t2b-img="n". */
  n: number;
  url: string;
}

export interface SanitizeResult {
  root: HTMLElement;
  images: SanitizedImage[];
  /** Usable images found in the article, including any beyond the cap that were left out. */
  imagesFound: number;
  /** Plain-text word count, for the preview. */
  words: number;
}

const LAZY_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-url', 'data-hi-res-src', 'data-full-src'];

/** Pick the srcset candidate closest to (but preferably >=) 1200px wide. */
export function pickFromSrcset(srcset: string): string | null {
  const cands = srcset
    .split(/(?<=\s\d+(?:\.\d+)?[wx])\s*,\s*|,\s+(?=\S)/)
    .map((c) => c.trim().split(/\s+/))
    .filter((p) => p[0])
    .map(([url, d]) => {
      let w = 0;
      if (d && /^\d+w$/.test(d)) w = parseInt(d, 10);
      else if (d && /^[\d.]+x$/.test(d)) w = parseFloat(d) * 800;
      else w = 800;
      return { url, w };
    });
  if (!cands.length) return null;
  const big = cands.filter((c) => c.w >= 1200).sort((a, b) => a.w - b.w);
  if (big.length) return big[0].url;
  return cands.sort((a, b) => b.w - a.w)[0].url;
}

function isPlaceholder(src: string): boolean {
  return !src || src.startsWith('data:') || /\b(blank|spacer|placeholder|pixel)\.(gif|png)\b/i.test(src);
}

const TH_SCOPES = new Set(['col', 'colgroup', 'row', 'rowgroup']);
// Valid HTML <time datetime> forms we keep: YYYY, YYYY-MM, YYYY-MM-DD, optional [T ]hh:mm[:ss[.sss]] and zone, or hh:mm[:ss].
const DATETIME_RE =
  /^(\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])([T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?)?)?)?|([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?)$/;

/**
 * Attribute values that are allowed by name but invalid by value fail EPUBCheck (RSC-005) and can make
 * stricter readers or Send to Kindle reject the book. Seen live: Wikipedia's Maxwell's equations uses
 * <th scope="column">. Normalize or drop such values; the element and its text always stay.
 */
export function fixAttrValues(el: Element, baseUrl: string): void {
  const scope = el.getAttribute('scope');
  if (scope !== null) {
    const v = scope.trim().toLowerCase();
    const norm = v === 'column' ? 'col' : v;
    if (TH_SCOPES.has(norm)) el.setAttribute('scope', norm);
    else el.removeAttribute('scope');
  }
  const colspan = el.getAttribute('colspan');
  if (colspan !== null && !/^[1-9]\d{0,3}$/.test(colspan)) el.removeAttribute('colspan');
  const dt = el.getAttribute('datetime');
  if (dt !== null && !DATETIME_RE.test(dt.trim())) el.removeAttribute('datetime');
  else if (dt !== null) el.setAttribute('datetime', dt.trim());
  const cite = el.getAttribute('cite');
  if (cite !== null) {
    const abs = /\s/.test(cite.trim()) ? null : resolveUrl(cite.trim(), baseUrl);
    if (abs && /^https?:/.test(abs)) el.setAttribute('cite', abs);
    else el.removeAttribute('cite');
  }
}

const BLOCKISH = new Set([
  'p', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'blockquote', 'pre', 'figure',
  'figcaption', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'br', 'details', 'summary', 'address',
]);

/**
 * Whitespace-separated word count that treats block boundaries as spaces. Plain textContent glues
 * "<p>end.</p><p>Start</p>" into one word when a page has no newlines between blocks (AO3 does this:
 * 909 counted vs 1,008 real words on a Dec 1 test work).
 */
export function countWords(root: Node): number {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      parts.push(n.nodeValue || '');
      return;
    }
    if (n.nodeType !== 1 && n.nodeType !== 11) return;
    const block = n.nodeType === 1 && BLOCKISH.has((n as Element).localName);
    if (block) parts.push(' ');
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
    if (block) parts.push(' ');
  };
  walk(root);
  return parts.join('').trim().split(/\s+/).filter(Boolean).length;
}

function resolveUrl(u: string, base: string): string | null {
  try {
    return new URL(u, base).href;
  } catch {
    return null;
  }
}

export function chooseImageSrc(img: Element): string | null {
  const src = img.getAttribute('src') || '';
  for (const a of LAZY_ATTRS) {
    const v = img.getAttribute(a);
    if (v && !isPlaceholder(v)) return v;
  }
  const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
  if (srcset) {
    const pick = pickFromSrcset(srcset);
    if (pick && !isPlaceholder(pick)) return pick;
  }
  if (!isPlaceholder(src)) return src;
  return null;
}

/** Sanitize an HTML string (or element) into a fresh <div> owned by `doc`. */
export function sanitizeArticle(input: string | Element, doc: Document, baseUrl: string, maxImages = 60): SanitizeResult {
  const root = doc.createElement('div');
  if (typeof input === 'string') {
    // Parse in an inert template so nothing loads or executes.
    const tpl = doc.createElement('template');
    tpl.innerHTML = input;
    root.appendChild(tpl.content.cloneNode(true));
  } else {
    root.appendChild(input.cloneNode(true));
  }

  // <picture>: keep its <img>, pull best <source srcset> into it if the img has none.
  for (const pic of Array.from(root.querySelectorAll('picture'))) {
    const img = pic.querySelector('img');
    if (img) {
      if (!img.getAttribute('srcset')) {
        const s = pic.querySelector('source[srcset]');
        if (s) img.setAttribute('srcset', s.getAttribute('srcset') || '');
      }
      pic.replaceWith(img);
    } else pic.remove();
  }

  const images: SanitizedImage[] = [];
  let imagesFound = 0;
  walk(root);

  function walk(el: Element) {
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 8 /* comment */) {
        child.remove();
        continue;
      }
      if (child.nodeType !== 1) continue;
      const c = child as Element;
      const tag = c.localName.toLowerCase();
      if (DROP.has(tag)) {
        c.remove();
        continue;
      }
      if (tag === 'math') {
        const m = cleanMath(c, doc);
        if (m) c.replaceWith(m);
        else c.remove();
        continue;
      }
      if (!KEEP.has(tag)) {
        // Unwrap unknown/presentational elements (font, center, header, main, nav-less wrappers...).
        walk(c);
        c.replaceWith(...Array.from(c.childNodes));
        continue;
      }
      if (tag === 'img') {
        const chosen = chooseImageSrc(c);
        const abs = chosen ? resolveUrl(chosen, baseUrl) : null;
        if (!abs || !/^https?:/.test(abs)) {
          c.remove();
          continue;
        }
        imagesFound += 1;
        if (images.length >= maxImages) {
          c.remove();
          continue;
        }
        const alt = c.getAttribute('alt') || '';
        for (const a of Array.from(c.attributes)) c.removeAttribute(a.name);
        const n = images.length + 1;
        images.push({ n, url: abs });
        c.setAttribute('src', abs);
        c.setAttribute('alt', alt);
        c.setAttribute('data-t2b-img', String(n));
        continue;
      }
      const allowed = ATTRS[tag] || [];
      for (const a of Array.from(c.attributes)) {
        if (!allowed.includes(a.name)) c.removeAttribute(a.name);
      }
      if (tag === 'a') {
        const href = c.getAttribute('href');
        const abs = href ? resolveUrl(href, baseUrl) : null;
        if (href && href.startsWith('#')) {
          // In-page anchors break once ids are stripped; drop the link, keep text.
          c.removeAttribute('href');
        } else if (abs && /^(https?|mailto):/.test(abs)) c.setAttribute('href', abs);
        else c.removeAttribute('href');
      }
      for (const n of ['colspan', 'rowspan', 'start']) {
        const v = c.getAttribute(n);
        if (v !== null && !/^\d{1,4}$/.test(v)) c.removeAttribute(n);
      }
      fixAttrValues(c, baseUrl);
      walk(c);
    }
  }

  fixStructure(root, doc);

  // Remove now-empty wrappers (but not void elements or table cells).
  for (const el of Array.from(root.querySelectorAll('p, div, span, section, article, aside, figure, figcaption, blockquote, li, ul, ol, a, em, strong, b, i')).reverse()) {
    if (!el.textContent?.trim() && !el.querySelector('img, br, hr, table')) el.remove();
  }

  const words = countWords(root);
  return { root, images, imagesFound, words };
}

// ---------------------------------------------------------------------------------------------
// MathML. EPUB 3 content documents may contain MathML (the OPF item then needs
// properties="mathml"). We keep a whitelisted presentation-MathML subset so formulas render in
// MathML-capable readers, and readers without MathML still show the formula's text instead of a hole.

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const MATH_KEEP = new Set([
  'math', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'msup', 'msub', 'msubsup', 'mfrac',
  'msqrt', 'mroot', 'mstyle', 'merror', 'mpadded', 'mphantom', 'menclose', 'munder', 'mover',
  'munderover', 'mmultiscripts', 'mprescripts', 'none', 'mtable', 'mtr', 'mtd', 'mlabeledtr',
]);
const MATH_ATTRS = new Set([
  'display', 'alttext', 'mathvariant', 'stretchy', 'fence', 'separator', 'lspace', 'rspace',
  'linethickness', 'accent', 'accentunder', 'columnalign', 'rowalign', 'columnspan', 'rowspan',
  'displaystyle', 'scriptlevel', 'form', 'largeop', 'movablelimits', 'symmetric', 'minsize',
  'maxsize', 'width', 'height', 'depth', 'notation', 'columnlines', 'rowlines', 'frame',
  'columnspacing', 'rowspacing', 'equalrows', 'equalcolumns', 'bevelled', 'numalign', 'denomalign',
]);

/** TeX source for a formula, if the page provided one (MathML annotation, alttext, or Wikipedia data-mw). */
function mathTex(m: Element): string {
  const ann = Array.from(m.getElementsByTagName('annotation')).find((a) => /tex/i.test(a.getAttribute('encoding') || ''));
  if (ann?.textContent?.trim()) return ann.textContent.trim();
  const alt = m.getAttribute('alttext');
  if (alt?.trim()) return alt.trim();
  const mw = m.getAttribute('data-mw');
  if (mw) {
    try {
      const src = JSON.parse(mw)?.body?.extsrc;
      if (typeof src === 'string' && src.trim()) return src.trim();
    } catch {
      /* ignore */
    }
  }
  return '';
}

/** Copy a <math> tree into a fresh MathML element holding only whitelisted elements/attributes. */
export function cleanMath(src: Element, doc: Document): Element | null {
  const tex = mathTex(src).replace(/^\\(textstyle|displaystyle)\s*/, '');
  const copy = (el: Element): Node[] => {
    const tag = el.localName.toLowerCase();
    if (tag === 'annotation' || tag === 'annotation-xml') return [];
    if (tag === 'semantics') {
      const first = Array.from(el.children).find((c) => !/^annotation/.test(c.localName));
      return first ? copy(first) : [];
    }
    // Unknown wrappers become <mrow> so child counts of msup/mfrac etc. stay intact.
    const out = doc.createElementNS(MATHML_NS, MATH_KEEP.has(tag) ? tag : 'mrow');
    if (MATH_KEEP.has(tag)) {
      for (const a of Array.from(el.attributes)) {
        const v = a.value;
        if (MATH_ATTRS.has(a.name) && v.length < 200 && !/[<>"]|javascript:|url\(/i.test(v)) out.setAttribute(a.name, v);
      }
    }
    for (const ch of Array.from(el.childNodes)) {
      if (ch.nodeType === 3) out.appendChild(doc.createTextNode(ch.textContent || ''));
      else if (ch.nodeType === 1) for (const n of copy(ch as Element)) out.appendChild(n);
    }
    return [out];
  };
  const [m] = copy(src) as Element[];
  if (!m) return null;
  if (!m.textContent?.trim()) {
    if (!tex) return null;
    // Nothing renderable inside: keep the TeX as text rather than an empty formula.
    const code = doc.createElement('code');
    code.textContent = tex;
    return code;
  }
  for (const a of Array.from(m.attributes)) if (a.name !== 'display' && a.name !== 'alttext') m.removeAttribute(a.name);
  if (m.getAttribute('display') !== 'block') m.removeAttribute('display');
  if (tex && !m.getAttribute('alttext')) m.setAttribute('alttext', tex.slice(0, 1000));
  return m;
}

/** Make the tree satisfy the XHTML content model checks that epubcheck enforces most often. */
function fixStructure(root: HTMLElement, doc: Document) {
  // Lists may only contain <li>.
  for (const list of Array.from(root.querySelectorAll('ul, ol'))) {
    for (const ch of Array.from(list.childNodes)) {
      if (ch.nodeType === 3 && !ch.textContent?.trim()) continue;
      if (ch.nodeType === 1 && (ch as Element).localName === 'li') continue;
      const li = doc.createElement('li');
      list.insertBefore(li, ch);
      li.appendChild(ch);
    }
  }
  // <li> outside a list -> <p>.
  for (const li of Array.from(root.querySelectorAll('li'))) {
    const p = li.parentElement?.localName;
    if (p !== 'ul' && p !== 'ol') rename(li, 'p', doc);
  }
  // <dl> must start with <dt> groups (Wikipedia uses bare <dl><dd> for indentation): turn those into divs.
  for (const dl of Array.from(root.querySelectorAll('dl'))) {
    let seenDt = false;
    let ok = true;
    for (const ch of Array.from(dl.children)) {
      if (ch.localName === 'dt') seenDt = true;
      else if (ch.localName === 'dd') { if (!seenDt) { ok = false; break; } }
      else if (ch.localName !== 'div') { ok = false; break; }
    }
    if (!ok) {
      for (const ch of Array.from(dl.children)) if (ch.localName === 'dd' || ch.localName === 'dt') rename(ch, 'div', doc);
      for (const t of Array.from(dl.childNodes)) if (t.nodeType === 3 && !t.textContent?.trim()) t.remove();
      rename(dl, 'blockquote', doc);
    }
  }
  // A <dt> group must be followed by a <dd>. Wikipedia's ";term" pseudo-headings often leave a
  // <dl> ending in bare <dt>s (epubcheck RSC-005). Move trailing <dt>s after the list as bold paragraphs.
  for (const dl of Array.from(root.querySelectorAll('dl'))) {
    const kids = Array.from(dl.children);
    let lastDd = -1;
    kids.forEach((k, i) => { if (k.localName === 'dd') lastDd = i; });
    const trailing = kids.slice(lastDd + 1).filter((k) => k.localName === 'dt');
    if (!trailing.length) continue;
    let after: Node = dl;
    for (const dt of trailing) {
      const p = doc.createElement('p');
      const strong = doc.createElement('strong');
      while (dt.firstChild) strong.appendChild(dt.firstChild);
      p.appendChild(strong);
      dt.remove();
      after.parentNode?.insertBefore(p, after.nextSibling);
      after = p;
    }
    if (!dl.querySelector('dt, dd')) dl.remove();
  }
  // dt/dd outside dl -> div.
  for (const d of Array.from(root.querySelectorAll('dt, dd'))) {
    if (d.parentElement?.localName !== 'dl') rename(d, 'div', doc);
  }
  // Table cells/rows outside a table: unwrap.
  for (const el of Array.from(root.querySelectorAll('tr, td, th, thead, tbody, tfoot, caption'))) {
    if (!el.closest('table')) el.replaceWith(...Array.from(el.childNodes));
  }
  // figcaption only directly inside figure.
  for (const fc of Array.from(root.querySelectorAll('figcaption'))) {
    if (fc.parentElement?.localName !== 'figure') rename(fc, 'p', doc);
  }
  // Nested anchors are invalid: unwrap inner ones.
  for (const a of Array.from(root.querySelectorAll('a a'))) a.replaceWith(...Array.from(a.childNodes));
  // Block elements inside <p> (parsers usually split these, but DOM input may not be).
  for (const p of Array.from(root.querySelectorAll('p'))) {
    if (p.querySelector('div, p, ul, ol, table, blockquote, pre, figure, h1, h2, h3, h4, h5, h6, hr, dl, section, article, aside')) {
      rename(p, 'div', doc);
    }
  }
  // Headings may not contain block content either.
  for (const h of Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6'))) {
    for (const b of Array.from(h.querySelectorAll('div, p, ul, ol, table, blockquote, pre, figure, section'))) {
      b.replaceWith(...Array.from(b.childNodes));
    }
  }
  // <pre>/<code> etc. are phrasing; inline elements wrapping blocks get converted to spans/divs.
  for (const el of Array.from(root.querySelectorAll('span, a, em, strong, b, i, u, s, small, mark, cite, q, abbr, sub, sup, code, del, ins, time, kbd, samp, var'))) {
    if (el.querySelector('div, p, ul, ol, table, blockquote, pre, figure, h1, h2, h3, h4, h5, h6, hr, dl, section, article, aside')) {
      if (el.localName === 'a' || el.localName === 'del' || el.localName === 'ins') continue; // transparent content model
      rename(el, 'div', doc);
    }
  }
  // <a> with block content is only valid where its parent allows flow content; wrap-safe fallback.
  for (const a of Array.from(root.querySelectorAll('a'))) {
    if (a.querySelector('div, p, ul, ol, table, blockquote, pre, figure, h1, h2, h3, h4, h5, h6, hr, dl, section, article, aside')) {
      const parent = a.parentElement;
      if (parent && /^(p|span|em|strong|b|i|h[1-6]|a|code|small|li)$/.test(parent.localName) && parent.localName !== 'li') {
        a.replaceWith(...Array.from(a.childNodes));
      }
    }
  }
}

function rename(el: Element, tag: string, doc: Document): Element {
  const n = doc.createElement(tag);
  for (const a of Array.from(el.attributes)) {
    if (tag === 'p' || tag === 'div') continue;
    n.setAttribute(a.name, a.value);
  }
  while (el.firstChild) n.appendChild(el.firstChild);
  el.replaceWith(n);
  return n;
}
