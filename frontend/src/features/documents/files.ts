/** Browser helpers for files: save a downloaded Blob, open a signed link, sizes. */

/** Saves a Blob as a download (object URL + temporary link, revoked afterwards). */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Some browsers start the download asynchronously; give them time before revoking.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

/**
 * A signed download link from the API: same-origin `/api/v1/files/…` (local storage) or an
 * https storage URL (production). Anything else is refused.
 */
export function isSafeFileUrl(url: string): boolean {
  if (url.startsWith('/')) return !url.startsWith('//');
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Opens a signed download link (the server already forces "download"). No auth headers. */
export function openDownloadUrl(url: string): void {
  if (!isSafeFileUrl(url)) throw new Error('Unsafe download link');
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * The preview form of a signed link (`inline=1`), for <img>. Only for the API's own
 * relative links: a presigned storage URL must not be changed (its query is signed), and an
 * <img> shows an image even when the response says "attachment".
 */
export function inlineUrl(url: string): string {
  if (!url.startsWith('/') || url.startsWith('//')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}inline=1`;
}

const KB = 1024;
const MB = 1024 * 1024;

/** 532 → "532 B", 48_000 → "47 KB", 3_500_000 → "3.3 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < KB) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}
