/**
 * Opt-in, per-site image access (0.1.2).
 *
 * Some image hosts send no CORS header, so neither the page's content script nor the extension page
 * can read their bytes. With the user's explicit OK (Chrome's own permission prompt), an
 * `optional_host_permissions` grant for just those image hosts lets the extension page download them.
 * Pure logic lives here so it can be unit-tested; the chrome.* calls are injected.
 */

/** Match pattern for one image URL's site, e.g. "https://static.example.com/*". http(s) only. */
export function originPattern(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!u.hostname) return null;
  // Match patterns don't carry ports; "https://host/*" covers any port on that host.
  return `${u.protocol}//${u.hostname}/*`;
}

/** Unique, sorted match patterns for the given image URLs (non-http(s) URLs are skipped). */
export function originPatternsFor(urls: Iterable<string>): string[] {
  const set = new Set<string>();
  for (const url of urls) {
    const p = originPattern(url);
    if (p) set.add(p);
  }
  return [...set].sort();
}

/** "a.com", "a.com and b.com", "a.com, b.com and 2 more". */
export function hostList(hosts: string[], max = 2): string {
  if (hosts.length <= 1) return hosts[0] ?? '';
  if (hosts.length <= max) return `${hosts.slice(0, -1).join(', ')} and ${hosts[hosts.length - 1]}`;
  return `${hosts.slice(0, max).join(', ')} and ${hosts.length - max} more`;
}

export function allowButtonLabel(hosts: string[]): string {
  return hosts.length > 2 ? `Allow images from these ${hosts.length} sites` : `Allow images from ${hostList(hosts)}`;
}

export interface BlockedImage {
  n: number;
  url: string;
  mime: string | null;
}

export interface HostAccessDeps<T> {
  /** chrome.permissions.request({ origins }). Must run inside the click handler's user gesture. */
  request: (origins: string[]) => Promise<boolean>;
  /** Download bytes from the extension page (works once the host is granted). */
  fetchBytes: (url: string) => Promise<Uint8Array | null>;
  /** Turn bytes into an embeddable image, or null. */
  process: (bytes: Uint8Array, mime: string | null) => Promise<T | null>;
}

export interface AllowResult<T> {
  granted: boolean;
  recovered: { n: number; value: T }[];
  stillFailed: number[];
}

/**
 * Ask for access to only the blocked images' sites, then retry just those images.
 * The permission request is the first thing this function does (synchronously, before any await),
 * so calling it straight from a click handler keeps Chrome's user-gesture requirement satisfied.
 * A refusal, or any error from the prompt, leaves the images out and changes nothing else.
 */
export async function allowAndRetry<T>(blocked: BlockedImage[], deps: HostAccessDeps<T>): Promise<AllowResult<T>> {
  const origins = originPatternsFor(blocked.map((b) => b.url));
  const none: AllowResult<T> = { granted: false, recovered: [], stillFailed: blocked.map((b) => b.n) };
  if (!origins.length) return none;
  let pending: Promise<boolean>;
  try {
    pending = deps.request(origins);
  } catch {
    return none;
  }
  const granted = await pending.catch(() => false);
  if (!granted) return none;
  const recovered: AllowResult<T>['recovered'] = [];
  const stillFailed: number[] = [];
  await Promise.all(
    blocked.map(async (b) => {
      const bytes = await deps.fetchBytes(b.url).catch(() => null);
      const value = bytes ? await deps.process(bytes, b.mime).catch(() => null) : null;
      if (value) recovered.push({ n: b.n, value });
      else stillFailed.push(b.n);
    }),
  );
  recovered.sort((a, b) => a.n - b.n);
  stillFailed.sort((a, b) => a - b);
  return { granted: true, recovered, stillFailed };
}
