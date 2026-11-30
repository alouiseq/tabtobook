import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { extractArticle } from '../src/core/extract';

const para = (n: number) => `<p>${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(6)} (${n})</p>`;

describe('extractArticle', () => {
  it('extracts title, byline and body without touching the live page', () => {
    const html = `<html lang="en"><head><title>Test Post | Site</title><meta property="og:site_name" content="Site"></head>
      <body><nav>Home About</nav><article><h1>Test Post</h1><p class="byline">By Jane Doe</p>${[1, 2, 3, 4, 5].map(para).join('')}</article>
      <footer>Copyright</footer><script>window.x=1</script></body></html>`;
    const dom = new JSDOM(html, { url: 'https://site.example/post' });
    const before = dom.window.document.body.innerHTML;
    const a = extractArticle(dom.window.document, 'https://site.example/post')!;
    expect(a).not.toBeNull();
    expect(a.title).toContain('Test Post');
    expect(a.siteName).toBe('Site');
    expect(a.html).not.toContain('<script');
    expect(a.html).not.toContain('Copyright');
    expect(a.words).toBeGreaterThan(150);
    expect(dom.window.document.body.innerHTML).toBe(before);
  });

  it('restores the og:image hero when Readability drops it, and uses it as the lead image', () => {
    const html = `<html><head><title>Hero</title><meta property="og:image" content="/hero.jpg"><meta property="og:image:alt" content="A hero"></head>
      <body><header><img src="/hero.jpg"></header><article>${[1, 2, 3, 4, 5].map(para).join('')}</article></body></html>`;
    const dom = new JSDOM(html, { url: 'https://site.example/p' });
    const a = extractArticle(dom.window.document, 'https://site.example/p')!;
    expect(a.images[0]).toEqual({ n: 1, url: 'https://site.example/hero.jpg' });
    expect(a.leadImage).toBe(1);
    expect(a.html).toContain('alt="A hero"');
  });

  it('returns null for pages without an article', () => {
    const dom = new JSDOM('<html><body><p>hi</p></body></html>', { url: 'https://x.example/' });
    expect(extractArticle(dom.window.document, 'https://x.example/')).toBeNull();
  });
});

describe('mergeSplitBodies', () => {
  it('re-joins a story split across same-class containers with ads between them', () => {
    const html = `<html><head><title>Split</title></head><body><article>
      <div class="wrap"><div class="post-content"><p>FIRST part. ${'word '.repeat(80)}</p><p>${'more '.repeat(60)}</p></div></div>
      <div class="ad">Advertisement</div>
      <div class="wrap2"><div class="post-content"><p>SECOND part. ${'text '.repeat(80)}</p><p>${'tail '.repeat(60)}</p></div></div>
      </article></body></html>`;
    const dom = new JSDOM(html, { url: 'https://s.example/a' });
    const a = extractArticle(dom.window.document, 'https://s.example/a')!;
    expect(a.html).toContain('FIRST part');
    expect(a.html).toContain('SECOND part');
    expect(a.html.indexOf('FIRST')).toBeLessThan(a.html.indexOf('SECOND'));
  });
});

describe('mergeSplitBodies safety', () => {
  it('does not merge containers separated by section headings', () => {
    const html = `<html><head><title>Docs</title></head><body><main>
      <section><h2>One</h2><div class="section-content"><p>${'alpha '.repeat(80)}</p></div></section>
      <section><h2>Two</h2><div class="section-content"><p>${'beta '.repeat(80)}</p></div></section>
      </main></body></html>`;
    const dom = new JSDOM(html, { url: 'https://d.example/' });
    const a = extractArticle(dom.window.document, 'https://d.example/')!;
    expect(a.html.indexOf('One')).toBeLessThan(a.html.indexOf('alpha'));
    expect(a.html.indexOf('Two')).toBeLessThan(a.html.indexOf('beta'));
    expect(a.html.indexOf('alpha')).toBeLessThan(a.html.indexOf('Two'));
  });
});

describe('mergeSplitBodies teaser cards', () => {
  it('ignores short same-class teaser cards (related stories)', () => {
    const card = (t: string) => `<div class="TextWrapper"><p>${t} headline here</p><p>short teaser text for the card.</p></div>`;
    const html = `<html><head><title>Story</title></head><body><main><article>
      <div class="body"><p>REAL story. ${'lorem '.repeat(120)}</p><p>${'ipsum '.repeat(120)}</p></div>
      <section>${card('A')}${card('B')}${card('C')}</section></article></main></body></html>`;
    const dom = new JSDOM(html, { url: 'https://n.example/' });
    const a = extractArticle(dom.window.document, 'https://n.example/')!;
    expect(a.html).toContain('REAL story');
  });
});
