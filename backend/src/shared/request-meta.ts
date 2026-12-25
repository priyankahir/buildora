import type { Request } from 'express';

/** The bits of an HTTP request that services may record (audit, sessions, security log). */
export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  method: string;
  path: string;
}

export function requestMeta(req: Request): RequestMeta {
  return {
    ip: req.ip?.slice(0, 45) ?? null,
    userAgent: req.get('user-agent')?.slice(0, 500) ?? null,
    requestId: typeof req.id === 'string' ? req.id.slice(0, 64) : null,
    method: req.method,
    path: req.originalUrl.split('?')[0]?.slice(0, 200) ?? '',
  };
}
