import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AnyObjectSchema, Schema } from 'yup';

type RequestPart = 'params' | 'query' | 'body';

export type RequestSchemas = Partial<Record<RequestPart, AnyObjectSchema>>;

/**
 * Validate and sanitise request input with Yup.
 *
 * - `stripUnknown` removes fields the schema does not declare. This is the first line
 *   of defence against mass assignment (e.g. a client sending `organizationId`).
 * - Validated values are stored on `req.valid`; handlers read from there, never from
 *   the raw `req.body` / `req.query`.
 * - Failures throw a Yup ValidationError, which the error handler turns into 422.
 */
export function validate(schemas: RequestSchemas): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const valid: NonNullable<Request['valid']> = {};
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      valid[part] = await schema.validate(req[part] ?? {}, {
        abortEarly: false,
        stripUnknown: true,
      });
    }
    req.valid = valid;
    next();
  };
}

/**
 * Typed accessor for validated input inside a controller. The schema argument is
 * only used to infer the output type, so it must be the same schema the route used.
 */
export function validated<T>(req: Request, part: RequestPart, _schema: Schema<T>): T {
  const value = req.valid?.[part];
  if (value === undefined) {
    throw new Error(
      `Request ${part} was not validated. Add validate({ ${part}: schema }) to the route.`,
    );
  }
  return value as T;
}
