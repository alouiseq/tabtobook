import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { buildEpub, prepareChapter } from '../src/core/epub';
import { sanitizeArticle } from '../src/core/sanitize';

function book(language: string) {
  const { root } = sanitizeArticle('<h2>أصل التسمية</h2><p>اشتق اسم بايثون من الفرقة الكوميدية البريطانية مونتي بايثون.</p>', document, 'https://ar.wikipedia.org/wiki/x');
  const { bodyXhtml, toc } = prepareChapter(root, new Map(), 'بايثون');
  const files = unzipSync(
    buildEpub({ title: 'بايثون', language, sourceUrl: 'https://ar.wikipedia.org/wiki/%D8%A8%D8%A7%D9%8A%D8%AB%D9%88%D9%86', bodyXhtml, toc, images: [], identifier: 'urn:uuid:00000000-0000-4000-8000-000000000000', modified: new Date('2026-11-27T00:00:00Z') }),
  );
  const parse = (f: string) => new DOMParser().parseFromString(strFromU8(files[f]), 'application/xml');
  return { opf: parse('OEBPS/content.opf'), article: parse('OEBPS/article.xhtml'), nav: parse('OEBPS/nav.xhtml') };
}

describe('right-to-left books (0.1.2)', () => {
  for (const lang of ['ar', 'he', 'fa-IR', 'ur']) {
    it(`${lang}: sets dir="rtl" on content documents and rtl page progression`, () => {
      const b = book(lang);
      for (const d of [b.opf, b.article, b.nav]) expect(d.getElementsByTagName('parsererror').length).toBe(0);
      expect(b.article.documentElement.getAttribute('dir')).toBe('rtl');
      expect(b.nav.documentElement.getAttribute('dir')).toBe('rtl');
      expect(b.opf.getElementsByTagName('spine')[0].getAttribute('page-progression-direction')).toBe('rtl');
      expect(b.opf.getElementsByTagName('dc:language')[0].textContent).toBe(lang);
      // The English "Source: <url>" footer stays left-to-right inside an RTL book.
      const footer = [...b.article.getElementsByTagName('p')].find((p) => p.getAttribute('class') === 't2b-footer');
      expect(footer?.getAttribute('dir')).toBe('ltr');
    });
  }
  for (const lang of ['en', 'ja', 'en_US', '']) {
    it(`${lang || '(none)'}: left-to-right books are unchanged`, () => {
      const b = book(lang);
      expect(b.article.documentElement.hasAttribute('dir')).toBe(false);
      expect(b.nav.documentElement.hasAttribute('dir')).toBe(false);
      expect(b.opf.getElementsByTagName('spine')[0].hasAttribute('page-progression-direction')).toBe(false);
      const footer = [...b.article.getElementsByTagName('p')].find((p) => p.getAttribute('class') === 't2b-footer');
      expect(footer?.hasAttribute('dir')).toBe(false);
    });
  }
});
