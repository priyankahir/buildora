import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { uuidv7 } from '../../../shared/ids.js';
import { STORAGE_KEY_PATTERN, type FileStorage } from './file-storage.js';
import type { FileUrlSigner } from './signed-file-url.js';

const isMissing = (err: unknown) => (err as { code?: string }).code === 'ENOENT';

/**
 * Development driver: objects are files under `root` (gitignored `backend/tmp/storage`).
 * Bytes arrive through `PUT /organization/documents/{id}/content`; downloads use signed
 * `/api/v1/files/{token}` links. Production refuses this driver (config validation).
 */
export function createLocalStorage(root: string, signer: FileUrlSigner): FileStorage {
  const base = resolve(root);
  const pathOf = (key: string) => {
    // Keys are server-generated, but never let anything else reach the file system.
    if (!STORAGE_KEY_PATTERN.test(key)) throw new Error('Invalid storage key');
    return join(base, ...key.split('/'));
  };

  return {
    driver: 'local',

    uploadTarget(input) {
      return Promise.resolve({
        method: 'api-put',
        url: `/api/v1/organization/documents/${input.documentId}/content`,
      });
    },

    async put(key, body) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      // Write then rename: a half-written file is never visible under the final name.
      const partial = `${path}.${uuidv7()}.part`;
      await writeFile(partial, body);
      await rename(partial, path);
    },

    async stat(key) {
      try {
        const s = await stat(pathOf(key));
        return s.isFile() ? { size: s.size } : null;
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },

    async read(key) {
      try {
        return await readFile(pathOf(key));
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },

    async remove(key) {
      await rm(pathOf(key), { force: true });
    },

    downloadUrl(input) {
      const token = signer.sign({
        o: input.organizationId,
        u: input.userId,
        d: input.documentId,
        k: input.key,
        e: Math.floor(input.expiresAt.getTime() / 1000),
      });
      return Promise.resolve(`/api/v1/files/${token}${input.inline ? '?inline=1' : ''}`);
    },
  };
}
