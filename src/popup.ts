import { extractTabAndPreview } from './lib/extractTab';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('page-title').textContent = tab?.title || 'This page';
  const btn = $<HTMLButtonElement>('make');
  const status = $('status');
  btn.addEventListener('click', async () => {
    if (!tab?.id) return;
    btn.disabled = true;
    btn.textContent = 'Reading article…';
    status.textContent = '';
    const r = await extractTabAndPreview(tab.id, tab.url);
    if (r.ok) {
      window.close();
    } else {
      btn.disabled = false;
      btn.textContent = 'Try again';
      status.textContent = r.error || 'Something went wrong.';
      status.classList.add('error');
    }
  });
  await chrome.action.setBadgeText({ text: '', tabId: tab?.id }).catch(() => undefined);
  if (tab?.id !== undefined) await chrome.action.setTitle({ title: 'Make an EPUB of this article', tabId: tab.id }).catch(() => undefined);
}

init();
