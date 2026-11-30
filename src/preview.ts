import type { ExtractResult } from './content';
import { buildEpub, prepareChapter, type EpubImage } from './core/epub';
import { base64ToBytes, isRtlLang, normalizeLang, slugify } from './core/util';
import { getJob, deleteJob } from './lib/store';
import { normalizeImage, refetch } from './lib/images';
import { imageStatusText } from './core/status';
import { allowAndRetry, allowButtonLabel, originPatternsFor, type BlockedImage } from './core/hostAccess';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const REGIONS: Record<string, string> = {
  'amazon.com': 'United States (amazon.com)',
  'amazon.co.uk': 'United Kingdom (amazon.co.uk)',
  'amazon.ca': 'Canada (amazon.ca)',
  'amazon.com.au': 'Australia (amazon.com.au)',
  'amazon.de': 'Germany (amazon.de)',
  'amazon.fr': 'France (amazon.fr)',
  'amazon.es': 'Spain (amazon.es)',
  'amazon.it': 'Italy (amazon.it)',
  'amazon.in': 'India (amazon.in)',
  'amazon.co.jp': 'Japan (amazon.co.jp)',
  'amazon.com.br': 'Brazil (amazon.com.br)',
  'amazon.com.mx': 'Mexico (amazon.com.mx)',
  'amazon.nl': 'Netherlands (amazon.nl)',
};

interface Settings {
  region: string;
  includeImages: boolean;
  useCover: boolean;
}
const DEFAULTS: Settings = { region: 'amazon.com', includeImages: true, useCover: true };

async function loadSettings(): Promise<Settings> {
  const s = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...(s.settings as Partial<Settings> | undefined) };
}
const saveSettings = (s: Settings) => chrome.storage.local.set({ settings: s });

function amazonUrl(region: string) {
  return `https://www.${REGIONS[region] ? region : 'amazon.com'}/sendtokindle`;
}

function setupRegion(settings: Settings) {
  const sel = $<HTMLSelectElement>('region');
  for (const [k, v] of Object.entries(REGIONS)) sel.add(new Option(v, k, false, k === settings.region));
  sel.addEventListener('change', () => {
    settings.region = sel.value;
    saveSettings(settings);
  });
  $('open-amazon').addEventListener('click', () => chrome.tabs.create({ url: amazonUrl(settings.region) }));
}

async function main() {
  const id = location.hash.slice(1);
  const settings = await loadSettings();
  setupRegion(settings);
  if (!id || id === 'welcome') {
    document.body.classList.add('welcome');
    return;
  }
  const job = await getJob<ExtractResult>(id).catch(() => undefined);
  if (!job || !job.ok) {
    document.body.classList.add('missing');
    return;
  }
  document.body.classList.add('ready');
  const a = job.article;
  document.title = `${a.title} – TabToBook`;
  const title = $<HTMLInputElement>('title');
  const author = $<HTMLInputElement>('author');
  title.value = a.title;
  author.value = a.author;
  $('source').textContent = a.url;
  $<HTMLAnchorElement>('source').href = a.url;

  const article = $('article');
  // Content comes from our own sanitizer (no scripts/handlers/iframes), and extension-page CSP
  // blocks inline script regardless.
  article.innerHTML = a.html;
  // Right-to-left articles (Arabic, Hebrew, Persian, Urdu…) need a matching base direction.
  article.lang = normalizeLang(a.lang);
  if (isRtlLang(article.lang)) article.dir = 'rtl';
  title.dir = 'auto';
  author.dir = 'auto';

  // Resolve images: page-context bytes first, then retry from the extension, then give up.
  const status = $('img-status');
  const embedded = new Map<number, EpubImage>();
  const total = a.images.length;
  // 0.1.0 jobs have no imagesFound; treat them as uncapped.
  const found = Math.max(total, a.imagesFound ?? total);
  // Images whose bytes couldn't be read (usually: the host sends no CORS header). n -> image.
  const blocked = new Map<number, BlockedImage>();
  const hostOf = (url: string) => {
    try {
      return new URL(url).hostname;
    } catch {
      return '';
    }
  };
  let done = 0;
  let allowOffered = false;
  const updateStatus = () => {
    const failedHosts = [...new Set([...blocked.values()].map((b) => hostOf(b.url)).filter(Boolean))];
    status.textContent = imageStatusText({ total, found, ready: embedded.size, done, failed: blocked.size, failedHosts, allowOffered });
  };
  const imgEl = (n: number) => article.querySelector<HTMLImageElement>(`img[data-t2b-img="${n}"]`);
  const show = (n: number, norm: EpubImage) => {
    embedded.set(n, norm);
    const el = imgEl(n);
    if (el) {
      el.classList.remove('unavailable');
      el.removeAttribute('title');
      el.src = URL.createObjectURL(new Blob([norm.data as BlobPart], { type: norm.mediaType }));
    }
  };
  updateStatus();
  await Promise.all(
    job.images.map(async (im) => {
      let bytes = im.b64 ? base64ToBytes(im.b64) : null;
      if (!bytes) bytes = await refetch(im.url);
      const norm = bytes ? await normalizeImage(bytes, im.mime) : null;
      if (norm) {
        show(im.n, { n: im.n, mediaType: norm.mediaType, data: norm.data });
      } else {
        blocked.set(im.n, { n: im.n, url: im.url, mime: im.mime });
        const el = imgEl(im.n);
        if (el) {
          el.classList.add('unavailable');
          el.title = "This image can't be included: its server doesn't let other sites copy it.";
        }
      }
      done += 1;
      updateStatus();
    }),
  );
  await setupImageAccess();

  /**
   * Offer an opt-in, per-site permission for the blocked images' hosts only. Nothing is requested
   * until the user clicks; Chrome shows its own prompt; a refusal just leaves those images out.
   */
  async function setupImageAccess() {
    const box = $('img-allow');
    const btn = $<HTMLButtonElement>('img-allow-btn');
    const note = $('img-allow-note');
    // Skip sites already granted (their images failed for another reason, e.g. a 404).
    const offered: string[] = [];
    for (const p of originPatternsFor([...blocked.values()].map((b) => b.url))) {
      const has = await chrome.permissions.contains({ origins: [p] }).catch(() => false);
      if (!has) offered.push(p);
    }
    const offeredSet = new Set(offered);
    const targets = () => [...blocked.values()].filter((b) => originPatternsFor([b.url]).some((p) => offeredSet.has(p)));
    if (!targets().length) return;
    const hosts = [...new Set(targets().map((b) => hostOf(b.url)))];
    btn.textContent = allowButtonLabel(hosts);
    note.textContent = `Chrome will ask you to confirm. TabToBook will only download images from ${hosts.length === 1 ? 'that site' : 'those sites'}, and nothing is sent anywhere. You can remove access any time in Chrome's extension settings.`;
    box.hidden = false;
    allowOffered = true;
    updateStatus();
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      // allowAndRetry calls chrome.permissions.request synchronously, inside this click's user gesture.
      const r = await allowAndRetry(targets(), {
        request: (origins) => chrome.permissions.request({ origins }),
        fetchBytes: refetch,
        process: normalizeImage,
      });
      btn.disabled = false;
      if (!r.granted) {
        note.textContent = 'No problem: those images will be left out, and the rest of the book is unchanged. You can still allow them with the button above.';
        return;
      }
      for (const { n, value } of r.recovered) {
        blocked.delete(n);
        show(n, { n, mediaType: value.mediaType, data: value.data });
      }
      allowOffered = false;
      box.hidden = true;
      updateStatus();
    });
  }

  article.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t instanceof HTMLImageElement && t.dataset.t2bImg) {
      e.preventDefault();
      if (t.dataset.t2bRemoved) delete t.dataset.t2bRemoved;
      else t.dataset.t2bRemoved = '1';
    } else if (t.closest('a')) {
      e.preventDefault(); // keep the preview a preview
    }
  });

  const inc = $<HTMLInputElement>('include-images');
  const cover = $<HTMLInputElement>('use-cover');
  inc.checked = settings.includeImages;
  cover.checked = settings.useCover;
  const syncImgs = () => article.classList.toggle('no-images', !inc.checked);
  syncImgs();
  inc.addEventListener('change', () => {
    settings.includeImages = inc.checked;
    saveSettings(settings);
    syncImgs();
  });
  cover.addEventListener('change', () => {
    settings.useCover = cover.checked;
    saveSettings(settings);
  });
  $('words').textContent = `${a.words.toLocaleString()} words · about ${Math.max(1, Math.round(a.words / 230))} min read`;

  const build = () => {
    const keep = new Map<number, EpubImage>();
    if (inc.checked) {
      for (const [n, im] of embedded) {
        const el = article.querySelector<HTMLImageElement>(`img[data-t2b-img="${n}"]`);
        if (el && !el.dataset.t2bRemoved) keep.set(n, im);
      }
    }
    const { bodyXhtml, toc } = prepareChapter(article, keep, title.value);
    const coverN = cover.checked && a.leadImage && keep.has(a.leadImage) ? a.leadImage : undefined;
    const bytes = buildEpub({
      title: title.value.trim() || a.title,
      author: author.value.trim() || undefined,
      language: a.lang,
      sourceUrl: a.url,
      siteName: a.siteName || undefined,
      published: a.published || undefined,
      bodyXhtml,
      toc,
      images: [...keep.values()],
      coverImage: coverN,
    });
    return new Blob([bytes as BlobPart], { type: 'application/epub+zip' });
  };

  const download = async () => {
    const blob = build();
    const url = URL.createObjectURL(blob);
    const filename = `${slugify(title.value || a.title)}.epub`;
    await chrome.downloads.download({ url, filename, saveAs: false });
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    $('done').hidden = false;
    $('done-name').textContent = filename;
  };
  $('download').addEventListener('click', download);
  $('download-open').addEventListener('click', async () => {
    await download();
    chrome.tabs.create({ url: amazonUrl(settings.region) });
  });
  $('discard').addEventListener('click', async () => {
    await deleteJob(id).catch(() => undefined);
    const t = await chrome.tabs.getCurrent();
    if (t?.id) chrome.tabs.remove(t.id);
  });
}

main();
