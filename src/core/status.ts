/** Preview status line for images. Pure so it can be unit-tested. */
export interface ImageStatus {
  /** Images offered to the book (after the cap). */
  total: number;
  /** Usable images the article had before the cap. */
  found: number;
  /** Images fetched and ready to embed. */
  ready: number;
  /** Images processed so far (ready or failed). */
  done: number;
  /** Images that could not be downloaded. */
  failed: number;
  failedHosts: string[];
  /** An "Allow images from …" button is shown for the failed images (0.1.2). */
  allowOffered?: boolean;
}

export function imageStatusText(s: ImageStatus): string {
  if (!s.found) return 'No images in this article.';
  const parts: string[] = [];
  const of = s.found > s.total ? `${s.ready} of ${s.found} images included` : `${s.ready} of ${s.total} images ready`;
  parts.push(`${of}${s.done < s.total ? ' (loading…)' : ''}.`);
  if (s.found > s.total) {
    parts.push(`To keep the book a manageable size, only the first ${s.total} are used; the other ${s.found - s.total} are left out.`);
  }
  if (s.done >= s.total && s.failed > 0) {
    const hosts = s.failedHosts.slice(0, 3).join(', ') + (s.failedHosts.length > 3 ? ` and ${s.failedHosts.length - 3} more` : '');
    parts.push(
      s.allowOffered
        ? `${s.failed} couldn't be copied because ${hosts ? hosts : 'the image host'} doesn't let other sites download ${s.failed === 1 ? 'it' : 'them'}. ${s.failed === 1 ? 'It is' : 'They are'} shown faded and will be left out unless you allow ${s.failed === 1 ? 'it' : 'them'} below.`
        : `${s.failed} couldn't be copied because ${hosts ? hosts : 'the image host'} doesn't let other sites download ${s.failed === 1 ? 'it' : 'them'}, so ${s.failed === 1 ? 'it is' : 'they are'} shown faded and will be left out.`,
    );
  }
  if (s.ready) parts.push('Click an image to leave it out.');
  return parts.join(' ');
}
