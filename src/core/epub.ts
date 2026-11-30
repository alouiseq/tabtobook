/**
 * Minimal, standards-conforming EPUB 3 writer (with EPUB 2 NCX fallback for older readers).
 * Pure: no DOM or browser APIs needed except in prepareChapter().
 */
import { zipSync, strToU8, type Zippable } from 'fflate';
import { escapeXml, normalizeLang, isRtlLang, stripInvalidXmlChars, uuidv4, extForMime } from './util';

export interface TocEntry {
  id: string;
  title: string;
  level: number; // 2 or 3
}

export interface EpubImage {
  n: number;
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif';
  data: Uint8Array;
}

export interface EpubInput {
  title: string;
  author?: string;
  language?: string;
  sourceUrl?: string;
  siteName?: string;
  published?: string; // free-form date string from the page
  /** XHTML fragment (well-formed) for the article body. */
  bodyXhtml: string;
  toc: TocEntry[];
  images: EpubImage[];
  /** n of the image to mark as cover-image, if any. */
  coverImage?: number;
  identifier?: string;
  modified?: Date;
}

export const CSS = `body{margin:0 4%;line-height:1.5;font-family:serif}
h1{font-size:1.6em;line-height:1.2;margin:0.6em 0 0.2em}
h2{font-size:1.3em;margin:1.2em 0 0.4em}h3{font-size:1.1em;margin:1em 0 0.3em}
.t2b-meta{color:#555;font-size:0.85em;margin:0 0 1.4em}
.t2b-meta a{color:#555}
p{margin:0 0 0.8em}img{max-width:100%;height:auto}
figure{margin:1em 0}math[display=block]{display:block;margin:0.6em 0}figcaption{font-size:0.85em;color:#555}
blockquote{margin:1em 1.5em;font-style:italic}
pre{white-space:pre-wrap;font-size:0.85em}code{font-family:monospace}
table{border-collapse:collapse}td,th{border:1px solid #999;padding:0.2em 0.4em}
.t2b-footer{margin-top:2em;font-size:0.8em;color:#555;overflow-wrap:break-word;word-wrap:break-word}`;

export function imageHref(img: { n: number; mediaType: string }): string {
  return `images/img${img.n}.${extForMime(img.mediaType)}`;
}

/**
 * Finalize the edited article DOM: give headings ids for the TOC, point <img> at packaged files
 * (or drop images that could not be embedded), strip helper attributes, serialize to XHTML.
 */
export function prepareChapter(
  root: Element,
  embedded: Map<number, { mediaType: string }>,
  title?: string,
): { bodyXhtml: string; toc: TocEntry[] } {
  const work = root.cloneNode(true) as Element;
  // Drop a leading heading that just repeats the title (we render the title ourselves).
  const norm = (x: string) => x.replace(/\s+/g, ' ').trim().toLowerCase();
  const first = work.firstElementChild;
  if (title && first && /^h[1-3]$/.test(first.localName) && norm(first.textContent || '') === norm(title)) first.remove();
  for (const el of Array.from(work.querySelectorAll('[data-t2b-removed]'))) {
    const fig = el.closest('figure');
    if (fig && fig.querySelectorAll('img').length === 1) fig.remove();
    else el.remove();
  }
  const toc: TocEntry[] = [];
  let h = 0;
  for (const el of Array.from(work.querySelectorAll('[id]'))) el.removeAttribute('id');
  // A leading h1 duplicates the title we render ourselves; demote others to h2.
  for (const h1 of Array.from(work.querySelectorAll('h1'))) {
    const h2 = work.ownerDocument.createElement('h2');
    while (h1.firstChild) h2.appendChild(h1.firstChild);
    h1.replaceWith(h2);
  }
  for (const el of Array.from(work.querySelectorAll('h2, h3'))) {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    h += 1;
    const id = `t2b-h${h}`;
    el.setAttribute('id', id);
    toc.push({ id, title: text.slice(0, 200), level: el.localName === 'h2' ? 2 : 3 });
  }
  for (const img of Array.from(work.querySelectorAll('img'))) {
    const n = Number(img.getAttribute('data-t2b-img'));
    const e = embedded.get(n);
    if (!e) {
      const fig = img.closest('figure');
      if (fig && fig.querySelectorAll('img').length === 1) fig.remove();
      else img.remove();
      continue;
    }
    img.setAttribute('src', imageHref({ n, mediaType: e.mediaType }));
    img.removeAttribute('data-t2b-img');
    if (!img.hasAttribute('alt')) img.setAttribute('alt', '');
  }
  for (const el of Array.from(work.querySelectorAll('*'))) {
    for (const a of Array.from(el.attributes)) if (a.name.startsWith('data-') || a.name === 'contenteditable') el.removeAttribute(a.name);
  }
  // Remove empty figures left after image removal.
  for (const f of Array.from(work.querySelectorAll('figure'))) if (!f.querySelector('img') && !f.textContent?.trim()) f.remove();

  const ser = new XMLSerializer();
  let out = '';
  for (const n of Array.from(work.childNodes)) out += ser.serializeToString(n);
  // XMLSerializer adds xmlns on top-level HTML elements; the document already declares it.
  out = out.replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
  return { bodyXhtml: stripInvalidXmlChars(out), toc };
}

function chapterDoc(i: EpubInput, lang: string): string {
  const meta: string[] = [];
  if (i.author) meta.push(escapeXml(i.author));
  if (i.siteName) meta.push(escapeXml(i.siteName));
  if (i.published) meta.push(escapeXml(i.published));
  const src = i.sourceUrl
    ? `<p class="t2b-footer"${isRtlLang(lang) ? ' dir="ltr"' : ''}>Source: <a href="${escapeXml(i.sourceUrl)}">${escapeXml(i.sourceUrl)}</a></p>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}"${isRtlLang(lang) ? ' dir="rtl"' : ''}>
<head><meta charset="UTF-8"/><title>${escapeXml(i.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
<section epub:type="chapter">
<h1>${escapeXml(i.title)}</h1>
${meta.length ? `<p class="t2b-meta">${meta.join(' · ')}</p>` : ''}
${i.bodyXhtml}
${src}
</section>
</body>
</html>`;
}

function navDoc(i: EpubInput, lang: string): string {
  const items: string[] = [];
  let open3 = false;
  for (const e of i.toc) {
    const li = `<li><a href="article.xhtml#${e.id}">${escapeXml(e.title)}</a>`;
    if (e.level === 3 && items.length) {
      if (!open3) {
        // attach nested list to previous item
        items[items.length - 1] = items[items.length - 1].replace(/<\/li>$/, '') + '<ol>';
        open3 = true;
      }
      items.push(li + '</li>');
    } else {
      if (open3) {
        items.push('</ol></li>');
        open3 = false;
      }
      items.push(li + '</li>');
    }
  }
  if (open3) items.push('</ol></li>');
  const sub = items.length ? `<ol>${items.join('')}</ol>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}"${isRtlLang(lang) ? ' dir="rtl"' : ''}>
<head><meta charset="UTF-8"/><title>${escapeXml(i.title)}</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>Contents</h1>
<ol><li><a href="article.xhtml">${escapeXml(i.title)}</a>${sub}</li></ol>
</nav>
</body>
</html>`;
}

function ncxDoc(i: EpubInput, uid: string): string {
  let order = 1;
  const pts = [`<navPoint id="np${order}" playOrder="${order}"><navLabel><text>${escapeXml(i.title)}</text></navLabel><content src="article.xhtml"/></navPoint>`];
  for (const e of i.toc) {
    order += 1;
    pts.push(`<navPoint id="np${order}" playOrder="${order}"><navLabel><text>${escapeXml(e.title)}</text></navLabel><content src="article.xhtml#${e.id}"/></navPoint>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${escapeXml(uid)}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>
<docTitle><text>${escapeXml(i.title)}</text></docTitle>
<navMap>${pts.join('')}</navMap>
</ncx>`;
}

function opfDoc(i: EpubInput, uid: string, lang: string, modified: string): string {
  const imgs = i.images
    .map((im) => {
      const props = i.coverImage === im.n ? ' properties="cover-image"' : '';
      return `<item id="img${im.n}" href="${imageHref(im)}" media-type="${im.mediaType}"${props}/>`;
    })
    .join('\n    ');
  const cover = i.coverImage && i.images.some((im) => im.n === i.coverImage) ? `\n    <meta name="cover" content="img${i.coverImage}"/>` : '';
  const creator = i.author ? `\n    <dc:creator>${escapeXml(i.author)}</dc:creator>` : '';
  const publisher = i.siteName ? `\n    <dc:publisher>${escapeXml(i.siteName)}</dc:publisher>` : '';
  const source = i.sourceUrl ? `\n    <dc:source>${escapeXml(i.sourceUrl)}</dc:source>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${escapeXml(uid)}</dc:identifier>
    <dc:title>${escapeXml(i.title)}</dc:title>
    <dc:language>${lang}</dc:language>${creator}${publisher}${source}
    <meta property="dcterms:modified">${modified}</meta>${cover}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="article" href="article.xhtml" media-type="application/xhtml+xml"${/<math[\s>]/.test(i.bodyXhtml) ? ' properties="mathml"' : ''}/>
    ${imgs}
  </manifest>
  <spine toc="ncx"${isRtlLang(lang) ? ' page-progression-direction="rtl"' : ''}>
    <itemref idref="article"/>
  </spine>
</package>`;
}

export const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

export function buildEpub(input: EpubInput): Uint8Array {
  const lang = normalizeLang(input.language);
  const uid = input.identifier || `urn:uuid:${uuidv4()}`;
  const modified = (input.modified || new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const title = stripInvalidXmlChars(input.title.trim() || 'Untitled article');
  const i: EpubInput = {
    ...input,
    title,
    author: input.author ? stripInvalidXmlChars(input.author.trim()) : undefined,
    siteName: input.siteName ? stripInvalidXmlChars(input.siteName.trim()) : undefined,
    published: input.published ? stripInvalidXmlChars(input.published.trim()) : undefined,
  };

  const files: Zippable = {
    // The mimetype entry must be first and stored uncompressed (OCF spec).
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(CONTAINER_XML),
    'OEBPS/content.opf': strToU8(opfDoc(i, uid, lang, modified)),
    'OEBPS/nav.xhtml': strToU8(navDoc(i, lang)),
    'OEBPS/toc.ncx': strToU8(ncxDoc(i, uid)),
    'OEBPS/style.css': strToU8(CSS),
    'OEBPS/article.xhtml': strToU8(chapterDoc(i, lang)),
  };
  for (const im of input.images) files[`OEBPS/${imageHref(im)}`] = [im.data, { level: 0 }];
  return zipSync(files, { level: 6, mtime: new Date('2020-01-01T00:00:00Z') });
}
