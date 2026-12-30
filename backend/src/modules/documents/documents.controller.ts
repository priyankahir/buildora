import type { Request, RequestHandler } from 'express';
import * as yup from 'yup';
import {
  documentListQuerySchema,
  downloadUrlQuerySchema,
  ErrorCode,
  uploadRequestSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { validated } from '../../middlewares/validate.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { DocumentsService } from './documents.service.js';

export const documentParams = yup.object({ documentId: uuidString().required() });
export const fileTokenParams = yup.object({
  token: yup
    .string()
    .matches(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    .max(1024)
    .required(),
});
export const fileQuery = yup.object({ inline: yup.boolean().default(false) });

const tooLarge = () =>
  new AppError(ErrorCode.PAYLOAD_TOO_LARGE, 'The file is larger than the declared size.');

/**
 * Read a raw body of at most `limit` bytes (the declared size) into a Buffer; stops as
 * soon as more arrives. A body the JSON parser already consumed reads as empty (the size
 * check in the service then refuses it).
 */
async function readRawBody(req: Request, limit: number): Promise<Buffer> {
  const declared = Number(req.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw tooLarge();
  if (req.readableEnded) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export function createDocumentsController(service: DocumentsService) {
  const requestUpload: RequestHandler = async (req, res) => {
    const input = validated(req, 'body', uploadRequestSchema);
    res.status(201).json({ data: await service.requestUpload(getTenant(req), input) });
  };

  /**
   * Local driver only. The global JSON parser ignores these bodies (they are never
   * application/json); the raw parser runs only AFTER the upload was checked, with the
   * declared size as its limit, so nothing larger is ever buffered.
   */
  const putContent: RequestHandler = async (req, res) => {
    const ctx = getTenant(req);
    const { documentId } = validated(req, 'params', documentParams);
    const { sizeBytes } = await service.beginContent(ctx, documentId, req.get('content-type'));
    const body = await readRawBody(req, sizeBytes);
    await service.storeContent(ctx, documentId, body);
    res.status(204).end();
  };

  const complete: RequestHandler = async (req, res) => {
    const { documentId } = validated(req, 'params', documentParams);
    res.json({ data: await service.complete(getTenant(req), documentId) });
  };

  const list: RequestHandler = async (req, res) => {
    const query = validated(req, 'query', documentListQuerySchema);
    res.json({ data: await service.list(getTenant(req), query) });
  };

  const downloadUrl: RequestHandler = async (req, res) => {
    const { documentId } = validated(req, 'params', documentParams);
    const { inline } = validated(req, 'query', downloadUrlQuerySchema);
    res.json({ data: await service.downloadUrl(getTenant(req), documentId, inline) });
  };

  const remove: RequestHandler = async (req, res) => {
    const { documentId } = validated(req, 'params', documentParams);
    await service.remove(getTenant(req), documentId);
    res.status(204).end();
  };

  /** Public, token-authorised file download (local driver). */
  const serveFile: RequestHandler = async (req, res) => {
    const { token } = validated(req, 'params', fileTokenParams);
    const { inline } = validated(req, 'query', fileQuery);
    const file = await service.serveFile(token, inline);
    if (!file) throw new NotFoundError('This link is invalid or has expired.');
    res
      .status(200)
      .set({
        'Content-Type': file.contentType,
        'Content-Length': String(file.body.length),
        'Content-Disposition': file.disposition,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'private, no-store',
      })
      .end(file.body);
  };

  return { requestUpload, putContent, complete, list, downloadUrl, remove, serveFile };
}

export function badToken(): AppError {
  return new AppError(ErrorCode.NOT_FOUND, 'This link is invalid or has expired.');
}
