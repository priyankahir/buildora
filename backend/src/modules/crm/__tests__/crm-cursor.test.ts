import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/errors/app-error.js';
import { uuidv7 } from '../../../shared/ids.js';
import { decodeCursor, encodeCursor, toKeysetPage } from '../crm-cursor.js';

describe('opaque keyset cursors', () => {
  it('round-trips the timestamp and id', () => {
    const id = uuidv7();
    const at = new Date('2026-12-26T10:30:00.123Z');
    const cursor = encodeCursor(at, id);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor)).toEqual({ at, id });
  });

  it.each([
    '',
    'not a cursor!',
    Buffer.from('2026-12-26T10:30:00.000Z').toString('base64url'),
    Buffer.from('yesterday|0195f0c4-0000-7000-8000-000000000000').toString('base64url'),
    Buffer.from('2026-12-26T10:30:00.000Z|not-a-uuid').toString('base64url'),
    Buffer.from('2026-12-26T10:30:00.000Z|0195f0c4-0000-7000-8000-000000000000|x').toString(
      'base64url',
    ),
  ])('rejects %j with a 422 on the cursor field', (value) => {
    let error: unknown;
    try {
      decodeCursor(value);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).status).toBe(422);
    expect((error as AppError).details).toEqual([{ field: 'cursor', message: 'Invalid cursor' }]);
  });

  it('pages: the extra row signals more, the cursor points at the last returned row', () => {
    const rows = [1, 2, 3].map((n) => ({ id: uuidv7(), at: new Date(Date.UTC(2026, 0, n)) }));
    const page = toKeysetPage(rows, 2, (r) => r.at);
    expect(page.items).toHaveLength(2);
    expect(page.meta.hasMore).toBe(true);
    expect(decodeCursor(page.meta.nextCursor!)).toEqual({ at: rows[1]!.at, id: rows[1]!.id });

    const last = toKeysetPage(rows.slice(0, 2), 2, (r) => r.at);
    expect(last.meta).toEqual({ pageSize: 2, hasMore: false, nextCursor: null });
  });
});
