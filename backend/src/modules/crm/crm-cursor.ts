import { ErrorCode, type CursorPageMeta } from '@buildora/shared';
import { AppError } from '../../shared/errors/app-error.js';
import { isUuid } from '../../shared/ids.js';

/**
 * Opaque keyset cursors for lists ordered by a timestamp (follow-ups by due time, site
 * visits by visit time, the timeline by occurrence time). The cursor carries the last
 * row's (timestamp, id), so the next page starts strictly after it — stable under
 * inserts and deletes, and fast at any depth (no OFFSET). Clients treat it as opaque.
 */
export interface KeysetCursor {
  at: Date;
  id: string;
}

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`, 'utf8').toString('base64url');
}

function invalidCursor(): never {
  throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
    details: [{ field: 'cursor', message: 'Invalid cursor' }],
  });
}

export function decodeCursor(value: string): KeysetCursor {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) invalidCursor();
  const parts = Buffer.from(value, 'base64url').toString('utf8').split('|');
  const [iso, id] = parts;
  if (parts.length !== 2 || !iso || !isUuid(id)) invalidCursor();
  const at = new Date(iso);
  if (Number.isNaN(at.getTime()) || at.toISOString() !== iso) invalidCursor();
  return { at, id };
}

/** Slice the extra row fetched to detect another page and build the next cursor. */
export function toKeysetPage<T extends { id: string }>(
  rows: T[],
  pageSize: number,
  at: (row: T) => Date,
): { items: T[]; meta: CursorPageMeta } {
  const hasMore = rows.length > pageSize;
  const items = hasMore ? rows.slice(0, pageSize) : rows;
  const last = items.at(-1);
  return {
    items,
    meta: {
      pageSize,
      hasMore,
      nextCursor: hasMore && last ? encodeCursor(at(last), last.id) : null,
    },
  };
}
