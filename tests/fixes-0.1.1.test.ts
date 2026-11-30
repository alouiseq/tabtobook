/** Regression tests for the v0.1.1 QA fixes (see /workspace/bootstrap/qa/qa-fixes-0.1.1.md). */
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { unzipSync, strFromU8 } from 'fflate';
import { sanitizeArticle } from '../src/core/sanitize';
import { extractArticle, preCleanForReadability } from '../src/core/extract';
import { buildEpub, prepareChapter } from '../src/core/epub';
import { imageStatusText } from '../src/core/status';

const base = 'https://example.com/a';
const run = (html: string, max?: number) => sanitizeArticle(html, document, base, max);
const MATH_NS = 'http://www.w3.org/1998/Math/MathML';

// Shape of Wikipedia (Parsoid) inline math, trimmed.
const WIKI_MATH = `<p>Given <span class="nowrap"><span>\u2060</span><math xmlns="${MATH_NS}" class="mwe-math-element" data-mw='{"name":"math","body":{"extsrc":"\\\\textstyle ax^2 + bx + c = 0"}}' onclick="x()"><mrow data-mjx-texclass="ORD"><mstyle displaystyle="false"><mi>a</mi><msup><mi>x</mi><mn>2</mn></msup><mo stretchy="false">+</mo><mi>c</mi><mo>=</mo><mn>0</mn></mstyle></mrow></math><span>\u2060</span></span>, solve it.</p>`;

describe('MathML (bug 1)', () => {
  it('keeps formulas as whitelisted MathML with a TeX alttext instead of deleting them', () => {
    const { root } = run(WIKI_MATH);
    const m = root.querySelector('math')!;
    expect(m).not.toBeNull();
    expect(m.namespaceURI).toBe(MATH_NS);
    expect(m.textContent).toBe('ax2+c=0');
    expect(m.getAttribute('alttext')).toBe('ax^2 + bx + c = 0');
    expect(m.hasAttribute('class')).toBe(false);
    expect(m.hasAttribute('onclick')).toBe(false);
    expect(m.hasAttribute('data-mw')).toBe(false);
    expect(root.querySelector('mrow')!.hasAttribute('data-mjx-texclass')).toBe(false);
    expect(root.querySelector('mo')!.getAttribute('stretchy')).toBe('false');
  });

  it('drops TeX annotations from the rendered tree but keeps them as alttext', () => {
    const { root } = run(`<p>x <math><semantics><mrow><mi>y</mi></mrow><annotation encoding="application/x-tex">y</annotation></semantics></math></p>`);
    const m = root.querySelector('math')!;
    expect(m.textContent).toBe('y');
    expect(m.getAttribute('alttext')).toBe('y');
    expect(root.querySelector('annotation, semantics')).toBeNull();
  });

  it('turns unknown or dangerous elements inside math into inert <mrow>s', () => {
    const { root } = run(`<p><math><mi href="javascript:alert(1)">a</mi><maction actiontype="toggle"><mi>b</mi></maction><mi style="color:red">c</mi></math> text</p>`);
    const html = root.innerHTML;
    expect(html).not.toContain('javascript');
    expect(html).not.toContain('maction');
    expect(html).not.toContain('style');
    expect(root.querySelector('math')!.textContent).toBe('abc');
  });

  it('falls back to TeX text when the MathML has no visible content, and drops truly empty math', () => {
    const { root } = run(`<p>a <math alttext="\\pi r^2"></math> b <math></math> c</p>`);
    expect(root.querySelector('math')).toBeNull();
    expect(root.querySelector('code')!.textContent).toBe('\\pi r^2');
  });

  it('serializes to well-formed XHTML and marks the OPF item with properties="mathml"', () => {
    const { root } = run(`<h2>Formula</h2>${WIKI_MATH}<p><math display="block"><mfrac><mi>a</mi><mi>b</mi></mfrac></math></p>`);
    const { bodyXhtml, toc } = prepareChapter(root, new Map());
    expect(bodyXhtml).toContain(`<math xmlns="${MATH_NS}"`);
    expect(bodyXhtml).toContain('display="block"');
    const d = new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml">${bodyXhtml}</div>`, 'application/xml');
    expect(d.getElementsByTagName('parsererror').length).toBe(0);
    const files = unzipSync(buildEpub({ title: 'Math', bodyXhtml, toc, images: [] }));
    expect(strFromU8(files['OEBPS/content.opf'])).toMatch(/id="article"[^>]*properties="mathml"/);
  });

  it('does not add properties="mathml" when there is no math', () => {
    const files = unzipSync(buildEpub({ title: 'Plain', bodyXhtml: '<p>hi</p>', toc: [], images: [] }));
    expect(strFromU8(files['OEBPS/content.opf'])).not.toContain('mathml');
  });
});

describe('MediaWiki heading wrappers (bug 2)', () => {
  it('unwraps div.mw-heading and removes edit links on the clone', () => {
    const dom = new JSDOM('<div class="mw-heading mw-heading2"><h2 id="D">Derivation</h2><span class="mw-editsection">[edit]</span></div><p>x</p>');
    preCleanForReadability(dom.window.document);
    expect(dom.window.document.body.innerHTML).toBe('<h2 id="D">Derivation</h2><p>x</p>');
  });

  it('keeps Wikipedia section headings through extraction', () => {
    const para = (n: number) => `<p>${'The quadratic formula gives the roots of a quadratic equation. '.repeat(6)} (${n})</p>`;
    const sec = (t: string, i: number) =>
      `<div class="mw-heading mw-heading2"><h2 id="s${i}">${t}</h2><span class="mw-editsection"><span>[</span><a href="/edit">edit</a><span>]</span></span></div>${para(i)}${para(i + 10)}`;
    const html = `<html lang="en"><head><title>Quadratic formula - Wikipedia</title></head><body><main><div id="mw-content-text"><div class="mw-parser-output">${para(0)}${['Derivation', 'Equivalent formulations', 'History'].map(sec).join('')}</div></div></main></body></html>`;
    const dom = new JSDOM(html, { url: 'https://en.wikipedia.org/wiki/Quadratic_formula' });
    const before = dom.window.document.body.innerHTML;
    const a = extractArticle(dom.window.document, 'https://en.wikipedia.org/wiki/Quadratic_formula')!;
    const heads = Array.from(new JSDOM(a.html).window.document.querySelectorAll('h2')).map((h) => (h as Element).textContent);
    expect(heads).toEqual(['Derivation', 'Equivalent formulations', 'History']);
    expect(a.html).not.toContain('edit');
    expect(dom.window.document.body.innerHTML).toBe(before); // live page untouched
  });
});

describe('definition lists ending in <dt> (bug 4)', () => {
  it('moves a trailing bare <dt> out of the list as a bold paragraph', () => {
    const { root } = run('<dl><dt>国旗・国歌</dt></dl><p>本文</p>');
    expect(root.querySelector('dl')).toBeNull();
    expect(root.innerHTML).toBe('<p><strong>国旗・国歌</strong></p><p>本文</p>');
  });

  it('keeps complete groups and only moves the dangling term', () => {
    const { root } = run('<dl><dt>A</dt><dd>a</dd><dt>B</dt><dt>C</dt><dd>c</dd><dt>Z</dt></dl>');
    const dl = root.querySelector('dl')!;
    expect(Array.from(dl.children).map((c) => c.localName + ':' + c.textContent)).toEqual(['dt:A', 'dd:a', 'dt:B', 'dt:C', 'dd:c']);
    expect(dl.nextElementSibling?.outerHTML).toBe('<p><strong>Z</strong></p>');
  });

  it('every remaining <dl> satisfies the dt+/dd+ content model', () => {
    const { root } = run('<dl><dt>x</dt></dl><dl><dd>q</dd></dl><dl><dt>a</dt><dd>b</dd><dt>c</dt></dl>');
    for (const dl of Array.from(root.querySelectorAll('dl'))) {
      expect(dl.lastElementChild?.localName).toBe('dd');
      expect(dl.firstElementChild?.localName).toBe('dt');
    }
  });
});

describe('image cap is visible (bug 5)', () => {
  it('reports how many usable images the article had beyond the cap', () => {
    const imgs = Array.from({ length: 7 }, (_, i) => `<img src="/i${i}.png">`).join('');
    const r = run(`<p>text ${imgs}</p>`, 5);
    expect(r.images.length).toBe(5);
    expect(r.imagesFound).toBe(7);
  });

  it('says "N of M included" and why when images were capped', () => {
    const t = imageStatusText({ total: 60, found: 291, ready: 60, done: 60, failed: 0, failedHosts: [] });
    expect(t).toContain('60 of 291 images included');
    expect(t).toContain('the other 231 are left out');
    expect(t).not.toContain('60 of 60');
  });

  it('keeps the old wording when nothing was capped', () => {
    expect(imageStatusText({ total: 3, found: 3, ready: 3, done: 3, failed: 0, failedHosts: [] })).toBe('3 of 3 images ready. Click an image to leave it out.');
    expect(imageStatusText({ total: 0, found: 0, ready: 0, done: 0, failed: 0, failedHosts: [] })).toBe('No images in this article.');
  });
});

describe('blocked image hosts are named (bug 3 messaging)', () => {
  it('names the host that refused and says the images will be left out', () => {
    const t = imageStatusText({ total: 4, found: 4, ready: 0, done: 4, failed: 4, failedHosts: ['static.simonwillison.net'] });
    expect(t).toBe("0 of 4 images ready. 4 couldn't be copied because static.simonwillison.net doesn't let other sites download them, so they are shown faded and will be left out.");
  });
  it('does not report failures while still loading', () => {
    expect(imageStatusText({ total: 4, found: 4, ready: 1, done: 2, failed: 1, failedHosts: ['a.example'] })).toBe('1 of 4 images ready (loading…). Click an image to leave it out.');
  });
});

describe('client-rendered math in a real browser (bug 1, Chrome path)', () => {
  // What Wikipedia's DOM looks like in Chrome after MathJax runs (trimmed from a live capture).
  const live = (inner: string) =>
    `<p>Given a general quadratic equation of the form <span class="nowrap"><span>\u2060</span>${inner}<span>\u2060</span></span>, with more words.</p>`;
  const WIKI_LIVE = live(
    `<span class="mwe-math-mathml-a11y" style="display: none;"><math xmlns="${MATH_NS}" class="mwe-math-element mathjax_ignore" data-mw='{"body":{"extsrc":"ax^2+c=0"}}'><mi>a</mi><msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><mi>c</mi><mo>=</mo><mn>0</mn></math></span><mjx-container class="MathJax" jax="SVG"><svg><path d="M0"></path></svg></mjx-container>`,
  );
  const page = (body: string) => {
    const para = (n: number) => `<p>${'The quadratic formula gives the roots of a quadratic equation. '.repeat(6)} (${n})</p>`;
    return new JSDOM(`<html><head><title>Q</title></head><body><main><div class="mw-parser-output">${para(1)}${body}${para(2)}${para(3)}</div></main></body></html>`, { url: 'https://en.wikipedia.org/wiki/Q' });
  };

  it('unhides MathJax-hidden MathML and drops the SVG duplicate (Wikipedia)', () => {
    const a = extractArticle(page(WIKI_LIVE).window.document, 'https://en.wikipedia.org/wiki/Q')!;
    expect((a.html.match(/<math/g) || []).length).toBe(1);
    expect(a.html).toContain('alttext="ax^2+c=0"');
    expect(a.html).not.toContain('<svg');
  });

  it('keeps MathJax assistive MathML and KaTeX MathML once', () => {
    const mj = live(`<mjx-container class="MathJax"><svg aria-hidden="true"></svg><mjx-assistive-mml><math><mi>y</mi></math></mjx-assistive-mml></mjx-container>`);
    const kx = live(`<span class="katex"><span class="katex-mathml"><math><semantics><mi>z</mi><annotation encoding="application/x-tex">z</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span>z</span></span></span>`);
    const a = extractArticle(page(mj + kx).window.document, 'https://en.wikipedia.org/wiki/Q')!;
    const maths = a.html.match(/<math[\s\S]*?<\/math>/g) || [];
    expect(maths.length).toBe(2);
    expect(a.html).not.toMatch(/form <span>[^<]*<span>z<\/span>/);
  });

  it('never touches the live page', () => {
    const dom = page(WIKI_LIVE);
    const before = dom.window.document.body.innerHTML;
    extractArticle(dom.window.document, 'https://en.wikipedia.org/wiki/Q');
    expect(dom.window.document.body.innerHTML).toBe(before);
  });
});
