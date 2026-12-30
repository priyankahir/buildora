import type { AppConfig } from '../../../config/env.js';
import type { FileStorage } from './file-storage.js';
import { createLocalStorage } from './local-storage.js';
import { createS3Storage } from './s3-storage.js';
import type { FileUrlSigner } from './signed-file-url.js';

export * from './file-storage.js';
export { createFileUrlSigner, type FileToken, type FileUrlSigner } from './signed-file-url.js';

/** The configured driver (config validation guarantees bucket + region for s3). */
export function createFileStorage(
  config: Pick<AppConfig, 'storage'>,
  signer: FileUrlSigner,
): FileStorage {
  const { storage } = config;
  if (storage.driver === 's3') {
    if (!storage.s3Bucket || !storage.s3Region) throw new Error('S3 storage is not configured');
    return createS3Storage({ bucket: storage.s3Bucket, region: storage.s3Region });
  }
  return createLocalStorage(storage.localDir, signer);
}
