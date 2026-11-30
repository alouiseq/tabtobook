import { describe, it, expect } from 'vitest';
import { sanitizeArticle, pickFromSrcset, chooseImageSrc } from '../src/core/sanitize';

const base = 'https://example.com/blog/post.html';
const run = (html: string) => sanitizeArticle(html, document, base);

describe('sanitizeArticle', () => {
  it('drops scripts, iframes, forms and event handlers', () => {
    const { root } = run('<p onclick="x()">Hi <script>alert(1)</script><iframe src="//evil"></iframe></p><form><input></form><style>p{}</style>');
    expect(root.innerHTML).toBe('<p>Hi </p>');
  });

  it('unwraps unknown tags but keeps their text', () => {
    const { root } = run('<center><font color="red">Old <b>markup</b></font></center>');
    expect(root.innerHTML).toBe('Old <b>markup</b>');
  });

  it('resolves relative links and removes javascript: and in-page links', () => {
    const { root } = run('<p><a href="../x">a</a> <a href="javascript:alert(1)">b</a> <a href="#fn1">c</a></p>');
    const as = root.querySelectorAll('a');
    expect(as[0].getAttribute('href')).toBe('https://example.com/x');
    expect(as[1].hasAttribute('href')).toBe(false);
    expect(as[2].hasAttribute('href')).toBe(false);
  });

  it('numbers images, resolves lazy/srcset sources, drops data: placeholders', () => {
    const { root, images } = run(
      '<p>text</p><img src="data:image/gif;base64,R0lGOD" data-src="/a.jpg" alt="A">' +
        '<img srcset="/s.jpg 400w, /m.jpg 1200w, /l.jpg 2400w"><img src="data:image/png;base64,AAAA">',
    );
    expect(images).toEqual([
      { n: 1, url: 'https://example.com/a.jpg' },
      { n: 2, url: 'https://example.com/m.jpg' },
    ]);
    expect(root.querySelectorAll('img').length).toBe(2);
    expect(root.querySelector('img')!.getAttribute('data-t2b-img')).toBe('1');
    expect(root.querySelector('img')!.getAttribute('alt')).toBe('A');
  });

  it('flattens <picture> to its <img>', () => {
    const { images, root } = run('<picture><source srcset="/w.webp 1600w"><img alt="p"></picture><p>x</p>');
    expect(images[0].url).toBe('https://example.com/w.webp');
    expect(root.querySelector('picture')).toBeNull();
  });

  it('wraps stray list children in <li> and fixes orphan <li>', () => {
    const { root } = run('<ul>loose<li>ok</li><p>para</p></ul><li>orphan</li>');
    const ul = root.querySelector('ul')!;
    expect([...ul.children].every((c) => c.localName === 'li')).toBe(true);
    expect(root.querySelector(':scope > p')?.textContent).toBe('orphan');
  });

  it('strips non-whitelisted attributes and invalid colspans', () => {
    const { root } = run('<table><tr><td colspan="2" style="x" class="c">a</td><td colspan="x">b</td></tr></table>');
    const tds = root.querySelectorAll('td');
    expect(tds[0].getAttributeNames()).toEqual(['colspan']);
    expect(tds[1].getAttributeNames()).toEqual([]);
  });

  it('removes empty wrappers and counts words', () => {
    const { root, words } = run('<div><span></span></div><p>one two three</p>');
    expect(root.innerHTML).toBe('<p>one two three</p>');
    expect(words).toBe(3);
  });
});

describe('srcset/src selection', () => {
  it('prefers the smallest candidate >= 1200w', () => {
    expect(pickFromSrcset('a.jpg 300w, b.jpg 1300w, c.jpg 2000w')).toBe('b.jpg');
  });
  it('falls back to the largest candidate', () => {
    expect(pickFromSrcset('a.jpg 300w, b.jpg 600w')).toBe('b.jpg');
  });
  it('handles density descriptors', () => {
    expect(pickFromSrcset('a.jpg 1x, b.jpg 2x')).toBe('b.jpg');
  });
  it('uses plain src when nothing better exists', () => {
    const img = document.createElement('img');
    img.setAttribute('src', 'https://x/y.png');
    expect(chooseImageSrc(img)).toBe('https://x/y.png');
  });
});

describe('definition lists', () => {
  it('turns indentation-only <dl><dd> into a blockquote', () => {
    const { root } = run('<dl><dd>indented quote</dd></dl><dl><dt>T</dt><dd>D</dd></dl>');
    expect(root.querySelector('blockquote')?.textContent).toBe('indented quote');
    expect(root.querySelector('dl dt')?.textContent).toBe('T');
  });
});

describe('pickFromSrcset no-space commas', () => {
  it('handles srcsets without spaces after commas (BBC style)', () => {
    const s = 'https://x/240/a.webp 240w,https://x/1024/a.webp 1024w,https://x/1536/a.webp 1536w';
    expect(pickFromSrcset(s)).toBe('https://x/1536/a.webp');
  });
  it('keeps commas inside URLs (Cloudinary style)', () => {
    const s = 'https://c/w_400,h_300/a.jpg 400w, https://c/w_1300,h_900/a.jpg 1300w';
    expect(pickFromSrcset(s)).toBe('https://c/w_1300,h_900/a.jpg');
  });
});
