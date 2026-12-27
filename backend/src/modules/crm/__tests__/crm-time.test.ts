import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIME_ZONE,
  dueRange,
  formatInZone,
  resolveTimeZone,
  startOfZonedDay,
  zonedDayBounds,
} from '../crm-time.js';

const at = (iso: string) => new Date(iso);
const bounds = (now: string, zone: string) => {
  const b = zonedDayBounds(at(now), zone);
  return [b.startOfToday.toISOString(), b.startOfTomorrow.toISOString()];
};

describe('calendar days in the organization time zone', () => {
  it('Asia/Kolkata (UTC+05:30): "today" starts at 18:30 UTC the evening before', () => {
    // 01:30 IST on 27 Dec is still 26 Dec in UTC.
    expect(bounds('2026-12-26T20:00:00Z', 'Asia/Kolkata')).toEqual([
      '2026-12-26T18:30:00.000Z',
      '2026-12-27T18:30:00.000Z',
    ]);
    // The same instant is a different day in UTC.
    expect(bounds('2026-12-26T20:00:00Z', 'UTC')).toEqual([
      '2026-12-26T00:00:00.000Z',
      '2026-12-27T00:00:00.000Z',
    ]);
  });

  it('midnight belongs to the new day; one millisecond before does not', () => {
    expect(bounds('2026-12-26T18:30:00.000Z', 'Asia/Kolkata')[0]).toBe('2026-12-26T18:30:00.000Z');
    expect(bounds('2026-12-26T18:29:59.999Z', 'Asia/Kolkata')[0]).toBe('2026-12-25T18:30:00.000Z');
  });

  it('America/New_York: the spring-forward day has 23 hours', () => {
    expect(bounds('2026-03-08T15:00:00Z', 'America/New_York')).toEqual([
      '2026-03-08T05:00:00.000Z',
      '2026-03-09T04:00:00.000Z',
    ]);
  });

  it('America/New_York: the fall-back day has 25 hours', () => {
    expect(bounds('2026-11-01T15:00:00Z', 'America/New_York')).toEqual([
      '2026-11-01T04:00:00.000Z',
      '2026-11-02T05:00:00.000Z',
    ]);
  });

  it('Europe/London: summer time starts during the day', () => {
    expect(bounds('2026-03-29T12:00:00Z', 'Europe/London')).toEqual([
      '2026-03-29T00:00:00.000Z',
      '2026-03-29T23:00:00.000Z',
    ]);
  });

  it('a day whose midnight was skipped (São Paulo, 4 Nov 2018) starts at 01:00 local', () => {
    expect(startOfZonedDay(2018, 11, 4, 'America/Sao_Paulo').toISOString()).toBe(
      '2018-11-04T03:00:00.000Z',
    );
    expect(bounds('2018-11-04T12:00:00Z', 'America/Sao_Paulo')).toEqual([
      '2018-11-04T03:00:00.000Z',
      '2018-11-05T02:00:00.000Z',
    ]);
  });

  it('a midnight that happened twice (São Paulo, 17 Feb 2019) uses the real start of the day', () => {
    expect(bounds('2019-02-17T12:00:00Z', 'America/Sao_Paulo')).toEqual([
      '2019-02-17T03:00:00.000Z',
      '2019-02-18T03:00:00.000Z',
    ]);
    // 16 Feb had 25 hours (23:00–00:00 happened twice).
    expect(bounds('2019-02-16T12:00:00Z', 'America/Sao_Paulo')).toEqual([
      '2019-02-16T02:00:00.000Z',
      '2019-02-17T03:00:00.000Z',
    ]);
  });

  it('month and year ends roll over', () => {
    expect(bounds('2026-12-31T19:00:00Z', 'Asia/Kolkata')).toEqual([
      '2026-12-31T18:30:00.000Z',
      '2027-01-01T18:30:00.000Z',
    ]);
  });
});

describe('due buckets', () => {
  const b = zonedDayBounds(at('2026-12-26T06:00:00Z'), 'Asia/Kolkata');

  it('overdue = before today, today = any time today, upcoming = after today', () => {
    expect(dueRange('overdue', b)).toEqual({ lt: b.startOfToday });
    expect(dueRange('today', b)).toEqual({ gte: b.startOfToday, lt: b.startOfTomorrow });
    expect(dueRange('upcoming', b)).toEqual({ gte: b.startOfTomorrow });
  });
});

describe('time zone helpers', () => {
  it('falls back to the default zone for missing or unknown values', () => {
    expect(resolveTimeZone('Europe/London')).toBe('Europe/London');
    expect(resolveTimeZone(null)).toBe(DEFAULT_TIME_ZONE);
    expect(resolveTimeZone('Mars/Olympus_Mons')).toBe(DEFAULT_TIME_ZONE);
  });

  it('formats timeline times in the organization zone', () => {
    expect(formatInZone(at('2026-12-27T05:30:00Z'), 'Asia/Kolkata')).toBe('27 Dec 2026, 11:00 am');
  });
});
