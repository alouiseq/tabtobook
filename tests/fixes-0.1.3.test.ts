import { describe, it, expect } from 'vitest';
import { sanitizeArticle, countWords } from '../src/core/sanitize';
import { extractArticle, siteMetadata } from '../src/core/extract';

const base = 'https://example.com/blog/post.html';
const run = (html: string) => sanitizeArticle(html, document, base);

describe('0.1.3: attribute values that fail EPUBCheck', () => {
  it('normalizes th scope ("column" -> "col", case) and drops unknown values', () => {
    const { root } = run('<table><tr><th scope="column">A</th><th scope="Row">B</th><th scope="foo">C</th><th scope="colgroup">D</th></tr></table>');
    const th = root.querySelectorAll('th');
    expect(th[0].getAttribute('scope')).toBe('col');
    expect(th[1].getAttribute('scope')).toBe('row');
    expect(th[2].hasAttribute('scope')).toBe(false);
    expect(th[3].getAttribute('scope')).toBe('colgroup');
  });

  it('drops colspan="0" but keeps rowspan="0" and normal spans', () => {
    const { root } = run('<table><tr><td colspan="0" rowspan="0">A</td><td colspan="2">B</td></tr></table>');
    const td = root.querySelectorAll('td');
    expect(td[0].hasAttribute('colspan')).toBe(false);
    expect(td[0].getAttribute('rowspan')).toBe('0');
    expect(td[1].getAttribute('colspan')).toBe('2');
  });

  it('keeps valid <time datetime> forms and drops free text', () => {
    const { root } = run(
      '<p><time datetime="2024-12-31T10:00:00Z">a</time><time datetime="2024-12-31">b</time><time datetime="2024-12-31 10:00">c</time>' +
        '<time datetime="2024">d</time><time datetime="last Tuesday">e</time><time datetime="2024-13-45">f</time></p>',
    );
    const t = Array.from(root.querySelectorAll('time')).map((x) => x.getAttribute('datetime'));
    expect(t).toEqual(['2024-12-31T10:00:00Z', '2024-12-31', '2024-12-31 10:00', '2024', null, null]);
    expect(root.textContent).toBe('abcdef');
  });

  it('resolves cite to an absolute http(s) URL or drops it', () => {
    const { root } = run('<blockquote cite="/src"><p>x</p></blockquote><blockquote cite="not a url"><p>y</p></blockquote><p><q cite="javascript:alert(1)">z</q></p>');
    const b = root.querySelectorAll('blockquote');
    expect(b[0].getAttribute('cite')).toBe('https://example.com/src');
    expect(b[1].hasAttribute('cite')).toBe(false);
    expect(root.querySelector('q')!.hasAttribute('cite')).toBe(false);
  });
});

describe('0.1.3: word count across block boundaries', () => {
  it('does not glue words from adjacent blocks', () => {
    const d = document.createElement('div');
    d.innerHTML = '<p>One two.</p><p>Three</p><ul><li>four</li><li>five</li></ul><p>si<em>x</em> seven<br>eight</p>';
    expect(countWords(d)).toBe(8);
  });

  it('sanitizeArticle reports the block-aware count', () => {
    const { words } = run('<p>alpha beta.</p><p>gamma</p><p>delta</p>');
    expect(words).toBe(4);
  });
});

const ao3 = (byline: string) => `<html lang="en"><head><title>System error - NeutralMime - Fandom [Archive of Our Own]</title>
<meta name="author" content="Organization for Transformative Works"></head><body><div id="main" role="main">
<div id="workskin"><div class="preface group"><h2 class="title heading">
  System error
</h2><h3 class="byline heading">${byline}</h3></div>
<div id="chapters" role="article"><div class="userstuff">${'<p>Saiki Kusuo was not a curious person, and he planned to keep it that way all day.</p>'.repeat(12)}</div></div></div>
<div id="feedback"><ul><li>Kudos</li></ul></div></div></body></html>`;

describe('0.1.3: AO3 title and author', () => {
  const url = 'https://archiveofourown.org/works/97115711';
  const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

  it('uses the work title and rel=author byline instead of the OTW meta tag', () => {
    const a = extractArticle(parse(ao3('<a rel="author" href="/users/NeutralMime/pseuds/NeutralMime">NeutralMime</a>')), url)!;
    expect(a.title).toBe('System error');
    expect(a.author).toBe('NeutralMime');
    expect(a.words).toBe(12 * 17);
  });

  it('joins co-authors and handles anonymous works', () => {
    const doc = parse(ao3('<a rel="author" href="/u/a">Alpha</a>, <a rel="author" href="/u/b">Beta</a>'));
    expect(siteMetadata(doc, url)).toEqual({ title: 'System error', author: 'Alpha, Beta' });
    expect(siteMetadata(parse(ao3('Anonymous')), url).author).toBe('Anonymous');
  });

  it('does nothing on other sites', () => {
    const doc = parse(ao3('<a rel="author" href="/u/a">Alpha</a>'));
    expect(siteMetadata(doc, 'https://example.com/works/1')).toEqual({});
    expect(siteMetadata(doc, 'https://notarchiveofourown.org/works/1')).toEqual({});
  });
});
