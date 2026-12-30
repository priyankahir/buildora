import type { UploadContentType } from '@buildora/shared';
import type { Logger } from '../../shared/logger.js';

/**
 * Content checks run when an upload is completed (docs/SECURITY.md §6, "Verify").
 * The declared type is only trusted when the first bytes carry that format's signature
 * ("magic bytes"): a renamed .exe or HTML page never becomes a "PDF".
 */
const SIGNATURES: Record<UploadContentType, (b: Uint8Array) => boolean> = {
  // "%PDF-"
  'application/pdf': (b) =>
    b.length >= 5 &&
    b[0] === 0x25 &&
    b[1] === 0x50 &&
    b[2] === 0x44 &&
    b[3] === 0x46 &&
    b[4] === 0x2d,
  // FF D8 FF
  'image/jpeg': (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  // 89 50 4E 47 0D 0A 1A 0A
  'image/png': (b) =>
    b.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => b[i] === byte),
  // "RIFF" ???? "WEBP"
  'image/webp': (b) =>
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50,
};

export function matchesSignature(contentType: string, bytes: Uint8Array): boolean {
  const check = SIGNATURES[contentType as UploadContentType] as
    ((b: Uint8Array) => boolean) | undefined;
  return check ? check(bytes) : false;
}

export type ScanVerdict = { clean: true } | { clean: false; reason: string };

/** Malware scanning seam (GuardDuty Malware Protection / ClamAV plug in here later). */
export interface FileScanner {
  readonly name: string;
  scan(file: { bytes: Buffer; contentType: string }): Promise<ScanVerdict>;
}

/**
 * No scanning (development and tests). Says so once in the log so nobody mistakes it for
 * protection; the signature and size checks still run for every file.
 */
export function createNoopScanner(logger: Logger, isProduction: boolean): FileScanner {
  let warned = false;
  return {
    name: 'none',
    scan() {
      if (!warned) {
        warned = true;
        const message = 'Malware scanning is disabled (scanner "none"); signature checks still run';
        if (isProduction) logger.warn(message);
        else logger.info(message);
      }
      return Promise.resolve({ clean: true });
    },
  };
}
