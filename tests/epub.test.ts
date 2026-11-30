import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { buildEpub, prepareChapter } from '../src/core/epub';
import { sanitizeArticle } from '../src/core/sanitize';

const PNG_1PX = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

function sample() {
  const { root } = sanitizeArticle(
    '<h1>My &amp; Title</h1><p>Intro &nbsp;text</p><h2>Part one</h2><p>A<br>B</p><figure><img src="/i.png" alt="x"><figcaption>cap</figcaption></figure><h3>Sub</h3><p>c</p><img src="/gone.png"><h2>Part two</h2><p>d</p>',
    document,
    'https://example.com/a',
  );
  return root;
}

function parseXml(s: string) {
  const d = new DOMParser().parseFromString(s, 'application/xml');
  expect(d.getElementsByTagName('parsererror').length).toBe(0);
  return d;
}

describe('prepareChapter', () => {
  it('builds a TOC from h2/h3, drops a title-duplicating h1, maps embedded images, drops the rest', () => {
    const { bodyXhtml, toc } = prepareChapter(sample(), new Map([[1, { mediaType: 'image/png' }]]), 'My & Title');
    expect(toc.map((t) => [t.title, t.level])).toEqual([['Part one', 2], ['Sub', 3], ['Part two', 2]]);
    expect(bodyXhtml).toContain('src="images/img1.png"');
    expect(bodyXhtml).not.toContain('gone.png');
    expect(bodyXhtml).not.toContain('My &amp; Title');
    expect(bodyXhtml).toMatch(/<br ?\/>/);
    expect(bodyXhtml).not.toContain('data-t2b');
    parseXml(`<div xmlns="http://www.w3.org/1999/xhtml">${bodyXhtml}</div>`);
  });

  it('respects images the user removed', () => {
    const root = sample();
    root.querySelector('img')!.setAttribute('data-t2b-removed', '1');
    const { bodyXhtml } = prepareChapter(root, new Map([[1, { mediaType: 'image/png' }]]));
    expect(bodyXhtml).not.toContain('<img');
    expect(bodyXhtml).not.toContain('figcaption');
  });
});

describe('buildEpub', () => {
  const { bodyXhtml, toc } = prepareChapter(sample(), new Map([[1, { mediaType: 'image/png' }]]), 'My & Title');
  const bytes = buildEpub({
    title: 'My & <Title>',
    author: 'Ada "Lovelace"',
    language: 'en_US',
    sourceUrl: 'https://example.com/a?x=1&y=2',
    siteName: 'Example',
    bodyXhtml,
    toc,
    images: [{ n: 1, mediaType: 'image/png', data: PNG_1PX }],
    coverImage: 1,
    identifier: 'urn:uuid:00000000-0000-4000-8000-000000000000',
    modified: new Date('2026-10-24T12:00:00Z'),
  });

  it('starts with an uncompressed mimetype entry (OCF requirement)', () => {
    // Local file header: signature, then compression method at offset 8 must be 0 (stored).
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(bytes[8] | (bytes[9] << 8)).toBe(0);
    const nameLen = bytes[26] | (bytes[27] << 8);
    expect(new TextDecoder().decode(bytes.subarray(30, 30 + nameLen))).toBe('mimetype');
    const extra = bytes[28] | (bytes[29] << 8);
    expect(new TextDecoder().decode(bytes.subarray(30 + nameLen + extra, 30 + nameLen + extra + 20))).toBe('application/epub+zip');
  });

  const files = unzipSync(bytes);
  it('contains the expected files', () => {
    expect(Object.keys(files).sort()).toEqual(
      ['META-INF/container.xml', 'OEBPS/article.xhtml', 'OEBPS/content.opf', 'OEBPS/images/img1.png', 'OEBPS/nav.xhtml', 'OEBPS/style.css', 'OEBPS/toc.ncx', 'mimetype'].sort(),
    );
  });

  it('writes well-formed, escaped XML everywhere', () => {
    for (const f of ['META-INF/container.xml', 'OEBPS/article.xhtml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/toc.ncx']) {
      parseXml(strFromU8(files[f]));
    }
    const opf = parseXml(strFromU8(files['OEBPS/content.opf']));
    expect(opf.getElementsByTagName('dc:title')[0].textContent).toBe('My & <Title>');
    expect(opf.getElementsByTagName('dc:creator')[0].textContent).toBe('Ada "Lovelace"');
    expect(opf.getElementsByTagName('dc:language')[0].textContent).toBe('en-US');
    expect(strFromU8(files['OEBPS/content.opf'])).toContain('properties="cover-image"');
    expect(strFromU8(files['OEBPS/content.opf'])).toContain('<meta property="dcterms:modified">2026-10-24T12:00:00Z</meta>');
  });

  it('nav lists nested headings', () => {
    const nav = strFromU8(files['OEBPS/nav.xhtml']);
    expect(nav).toMatch(/Part one<\/a><ol><li><a href="article.xhtml#t2b-h2">Sub<\/a><\/li><\/ol><\/li>/);
  });

  it('defaults unknown languages to en and handles empty titles', () => {
    const b = buildEpub({ title: '  ', language: 'not a lang!', bodyXhtml: '<p>x</p>', toc: [], images: [] });
    const opf = strFromU8(unzipSync(b)['OEBPS/content.opf']);
    expect(opf).toContain('<dc:language>en</dc:language>');
    expect(opf).toContain('<dc:title>Untitled article</dc:title>');
  });
});
