import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { allowAndRetry, allowButtonLabel, hostList, originPattern, originPatternsFor } from '../src/core/hostAccess';
import { imageStatusText } from '../src/core/status';

const bytes = (n: number) => new Uint8Array([n]);

describe('optional per-site image access (0.1.2)', () => {
  it('builds one match pattern per image site, http(s) only, no ports or paths', () => {
    expect(originPattern('https://static.simonwillison.net/static/2024/a.jpg?x=1')).toBe('https://static.simonwillison.net/*');
    expect(originPattern('http://img.example.org:8080/a.png')).toBe('http://img.example.org/*');
    expect(originPattern('data:image/png;base64,AAAA')).toBeNull();
    expect(originPattern('blob:https://x.com/123')).toBeNull();
    expect(originPattern('chrome-extension://abc/x.png')).toBeNull();
    expect(originPattern('not a url')).toBeNull();
    expect(
      originPatternsFor([
        'https://b.example/1.png',
        'https://a.example/1.png',
        'https://b.example/2.png',
        'ftp://c.example/x.png',
      ]),
    ).toEqual(['https://a.example/*', 'https://b.example/*']);
  });

  it('never produces a broad pattern', () => {
    for (const p of originPatternsFor(['https://a.example/x', 'http://b.example/y'])) {
      expect(p).not.toMatch(/\*:\/\/|\/\/\*|<all_urls>/);
    }
  });

  it('labels the button with the blocked hosts', () => {
    expect(allowButtonLabel(['static.simonwillison.net'])).toBe('Allow images from static.simonwillison.net');
    expect(allowButtonLabel(['a.com', 'b.com'])).toBe('Allow images from a.com and b.com');
    expect(allowButtonLabel(['a.com', 'b.com', 'c.com'])).toBe('Allow images from these 3 sites');
    expect(hostList(['a', 'b', 'c', 'd'])).toBe('a, b and 2 more');
  });

  it('requests permission synchronously (inside the click gesture), for only the blocked sites', async () => {
    const request = vi.fn(async () => true);
    const p = allowAndRetry(
      [
        { n: 2, url: 'https://static.simonwillison.net/a.jpg', mime: null },
        { n: 5, url: 'https://static.simonwillison.net/b.jpg', mime: null },
      ],
      { request, fetchBytes: async () => bytes(1), process: async (b) => b },
    );
    // Called before the returned promise had any chance to await.
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(['https://static.simonwillison.net/*']);
    const r = await p;
    expect(r.granted).toBe(true);
    expect(r.recovered.map((x) => x.n)).toEqual([2, 5]);
    expect(r.stillFailed).toEqual([]);
  });

  it('denied: fetches nothing and leaves the images out', async () => {
    const fetchBytes = vi.fn(async () => bytes(1));
    const r = await allowAndRetry([{ n: 1, url: 'https://x.example/a.png', mime: 'image/png' }], {
      request: async () => false,
      fetchBytes,
      process: async (b) => b,
    });
    expect(r).toEqual({ granted: false, recovered: [], stillFailed: [1] });
    expect(fetchBytes).not.toHaveBeenCalled();
  });

  it('a prompt error (sync throw or rejection) counts as denied', async () => {
    const fetchBytes = vi.fn(async () => bytes(1));
    const blocked = [{ n: 1, url: 'https://x.example/a.png', mime: null }];
    const r1 = await allowAndRetry(blocked, {
      request: () => {
        throw new Error('This function must be called during a user gesture');
      },
      fetchBytes,
      process: async (b) => b,
    });
    const r2 = await allowAndRetry(blocked, { request: () => Promise.reject(new Error('x')), fetchBytes, process: async (b) => b });
    expect(r1.granted).toBe(false);
    expect(r2.granted).toBe(false);
    expect(fetchBytes).not.toHaveBeenCalled();
  });

  it('granted: keeps what downloads and reports the rest', async () => {
    const r = await allowAndRetry(
      [
        { n: 3, url: 'https://a.example/ok.png', mime: null },
        { n: 1, url: 'https://a.example/404.png', mime: null },
        { n: 2, url: 'https://b.example/bad.bin', mime: null },
      ],
      {
        request: async () => true,
        fetchBytes: async (u) => (u.includes('404') ? null : bytes(u.length)),
        process: async (b, _m) => (b[0] === 'https://b.example/bad.bin'.length ? null : b),
      },
    );
    expect(r.recovered.map((x) => x.n)).toEqual([3]);
    expect(r.stillFailed).toEqual([1, 2]);
  });

  it('does nothing when no blocked image has an http(s) URL', async () => {
    const request = vi.fn(async () => true);
    const r = await allowAndRetry([{ n: 1, url: 'data:image/png;base64,AA', mime: null }], {
      request,
      fetchBytes: async () => null,
      process: async () => null,
    });
    expect(request).not.toHaveBeenCalled();
    expect(r.granted).toBe(false);
  });

  it('status text points at the allow button only when it is offered', () => {
    const base = { total: 4, found: 4, ready: 0, done: 4, failed: 4, failedHosts: ['static.simonwillison.net'] };
    expect(imageStatusText(base)).toContain('so they are shown faded and will be left out.');
    expect(imageStatusText({ ...base, allowOffered: true })).toContain('will be left out unless you allow them below.');
    expect(imageStatusText({ ...base, failed: 1, allowOffered: true })).toContain('unless you allow it below.');
  });

  it('manifest: host access is optional only; required permissions unchanged from 0.1.1', () => {
    const m = JSON.parse(readFileSync('public/manifest.json', 'utf8'));
    expect(m.permissions).toEqual(['activeTab', 'scripting', 'storage', 'contextMenus', 'downloads']);
    expect(m.host_permissions).toBeUndefined();
    expect(m.optional_permissions).toBeUndefined();
    expect(m.optional_host_permissions).toEqual(['https://*/*', 'http://*/*']);
    expect(m.content_scripts).toBeUndefined();
  });
});
