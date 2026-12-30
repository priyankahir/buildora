import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { contentDisposition, secondsUntil, type FileStorage } from './file-storage.js';

function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404;
}

/**
 * Production driver: a PRIVATE bucket (Block Public Access on, SSE by bucket default).
 * Uploads are presigned POSTs that only accept exactly the declared size and type;
 * downloads are 5-minute presigned GETs with a forced Content-Disposition.
 * Credentials come from the default AWS chain (IAM role on the server).
 */
export function createS3Storage(
  config: { bucket: string; region: string },
  client: S3Client = new S3Client({ region: config.region }),
): FileStorage {
  const Bucket = config.bucket;
  return {
    driver: 's3',

    async uploadTarget(input) {
      const post = await createPresignedPost(client, {
        Bucket,
        Key: input.key,
        Conditions: [
          ['content-length-range', input.sizeBytes, input.sizeBytes],
          ['eq', '$Content-Type', input.contentType],
        ],
        Fields: { 'Content-Type': input.contentType },
        Expires: secondsUntil(input.expiresAt),
      });
      return { method: 's3-post', url: post.url, fields: post.fields };
    },

    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },

    async stat(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: head.ContentLength ?? 0 };
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },

    async read(key) {
      try {
        const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        if (!object.Body) return null;
        return Buffer.from(await object.Body.transformToByteArray());
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },

    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },

    async downloadUrl(input) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: input.key,
          ResponseContentType: input.contentType,
          ResponseContentDisposition: contentDisposition(input.fileName, input.inline),
          ResponseCacheControl: 'private, no-store',
        }),
        { expiresIn: secondsUntil(input.expiresAt) },
      );
    },
  };
}
