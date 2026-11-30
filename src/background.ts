import { extractTabAndPreview } from './lib/extractTab';

const MENU_ID = 'tabtobook-make-epub';
const DEFAULT_TITLE = 'Make an EPUB of this article'; // matches manifest action.default_title

chrome.runtime.onInstalled.addListener((details) => {
  // onInstalled also fires on updates; recreate the menu instead of adding a duplicate id.
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_ID, title: 'Save this article as EPUB', contexts: ['page', 'selection', 'link', 'image'] }, () => {
      void chrome.runtime.lastError; // already exists / shutting down: nothing to do
    });
  });
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('preview.html#welcome') });
  }
});

async function flagError(tabId: number | undefined, error?: string) {
  if (tabId === undefined) return;
  await chrome.action.setBadgeBackgroundColor({ color: '#b3261e', tabId });
  await chrome.action.setBadgeText({ text: '!', tabId });
  await chrome.action.setTitle({ title: `TabToBook: ${error || 'Something went wrong'}`, tabId });
}

async function clearError(tabId: number | undefined) {
  if (tabId === undefined) return;
  await chrome.action.setBadgeText({ text: '', tabId }).catch(() => undefined);
  await chrome.action.setTitle({ title: DEFAULT_TITLE, tabId }).catch(() => undefined);
}

async function report(tabId: number, r: { ok: boolean; error?: string }) {
  if (r.ok) await clearError(tabId);
  else await flagError(tabId, r.error);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  await report(tab.id, await extractTabAndPreview(tab.id, tab.url));
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'make-epub' || !tab?.id) return;
  await report(tab.id, await extractTabAndPreview(tab.id, tab.url));
});
