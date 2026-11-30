import type { ExtractError, ExtractResult } from '../content';
import { putJob, pruneJobs } from './store';
import { uuidv4 } from '../core/util';

const BLOCKED = /^(chrome|chrome-extension|edge|about|devtools|view-source):|^https:\/\/chromewebstore\.google\.com|^https:\/\/chrome\.google\.com\/webstore/;

/** Extract the article in `tabId` (requires an activeTab grant) and open the preview. */
export async function extractTabAndPreview(tabId: number, tabUrl?: string): Promise<{ ok: boolean; error?: string }> {
  if (tabUrl && BLOCKED.test(tabUrl)) return { ok: false, error: "Chrome doesn't allow extensions to read this page." };
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => (globalThis as unknown as { __t2bExtract: () => Promise<unknown> }).__t2bExtract(),
    });
    const out = res?.result as ExtractResult | ExtractError | undefined;
    if (!out) return { ok: false, error: 'The page did not respond. Try reloading it.' };
    if (!out.ok) return { ok: false, error: out.error };
    const id = uuidv4();
    await pruneJobs().catch(() => undefined);
    await putJob(id, out);
    const tab = await chrome.tabs.get(tabId).catch(() => undefined);
    await chrome.tabs.create({ url: chrome.runtime.getURL(`preview.html#${id}`), index: tab ? tab.index + 1 : undefined });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/Cannot access|cannot be scripted|permission/i.test(msg)) {
      return { ok: false, error: "This page can't be read by extensions (browser or store page, or a PDF)." };
    }
    return { ok: false, error: msg };
  }
}
