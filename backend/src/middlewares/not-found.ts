import type { RequestHandler } from 'express';
import { NotFoundError } from '../shared/errors/app-error.js';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new NotFoundError('No endpoint matches this request.'));
};
