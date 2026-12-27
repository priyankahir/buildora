import type { TenantTx } from '../../database/tenant.js';

/**
 * Calendar days in the ORGANIZATION's time zone (organization_settings.time_zone), for
 * "overdue / today / upcoming" follow-ups and site visits. A salesperson in Ahmedabad
 * expects "today" to end at midnight IST, whatever the server's own zone is.
 *
 * Pure Intl arithmetic (no date library): the zone's UTC offset at an instant is read
 * from `Intl.DateTimeFormat`, which knows every zone's daylight-saving history.
 */

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

const wallFormatters = new Map<string, Intl.DateTimeFormat>();
const displayFormatters = new Map<string, Intl.DateTimeFormat>();

function wallFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = wallFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    wallFormatters.set(timeZone, f);
  }
  return f;
}

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallTime(instant: number, timeZone: string): WallTime {
  const parts = wallFormatter(timeZone).formatToParts(new Date(instant));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? Number.NaN);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** The wall-clock reading at `instant` in `timeZone`, written as if it were UTC (ms). */
function wallAsUtc(instant: number, timeZone: string): number {
  const w = wallTime(Math.floor(instant / 1000) * 1000, timeZone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
}

/** A valid IANA zone, or the default when the stored value is missing or unknown. */
export function resolveTimeZone(value: string | null | undefined): string {
  if (!value) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/**
 * First instant of the calendar day `year-month-day` in `timeZone`. Handles daylight
 * saving, including zones whose clocks jump over midnight (the day then starts when
 * the clock lands on it, e.g. 01:00).
 */
export function startOfZonedDay(year: number, month: number, day: number, timeZone: string): Date {
  const target = Date.UTC(year, month - 1, day);
  // offset = wall clock − UTC. Two passes settle on the offset in force at local midnight.
  let t = target - (wallAsUtc(target, timeZone) - target);
  t = target - (wallAsUtc(t, timeZone) - t);
  const wall = wallAsUtc(t, timeZone);
  if (wall < target) t += target - wall; // midnight skipped by a DST jump
  return new Date(t);
}

export interface DayBounds {
  /** Midnight at the start of today, organization time. */
  startOfToday: Date;
  /** Midnight at the end of today (= start of tomorrow), organization time. */
  startOfTomorrow: Date;
}

export function zonedDayBounds(now: Date, timeZone: string): DayBounds {
  const w = wallTime(now.getTime(), timeZone);
  const next = new Date(Date.UTC(w.year, w.month - 1, w.day + 1));
  return {
    startOfToday: startOfZonedDay(w.year, w.month, w.day, timeZone),
    startOfTomorrow: startOfZonedDay(
      next.getUTCFullYear(),
      next.getUTCMonth() + 1,
      next.getUTCDate(),
      timeZone,
    ),
  };
}

export type DueBucket = 'overdue' | 'today' | 'upcoming';

/**
 * Date-range filter for a due bucket. Calendar-day semantics (organization time zone):
 * overdue = due before today, today = due at any time today, upcoming = due after today.
 * The three buckets never overlap.
 */
export function dueRange(bucket: DueBucket, bounds: DayBounds): { lt?: Date; gte?: Date } {
  switch (bucket) {
    case 'overdue':
      return { lt: bounds.startOfToday };
    case 'today':
      return { gte: bounds.startOfToday, lt: bounds.startOfTomorrow };
    case 'upcoming':
      return { gte: bounds.startOfTomorrow };
  }
}

/** "27 Dec 2026, 11:00 am" in the organization's zone (for timeline texts). */
export function formatInZone(date: Date, timeZone: string): string {
  let f = displayFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' });
    displayFormatters.set(timeZone, f);
  }
  return f.format(date);
}

/** The tenant's configured time zone (organization settings). */
export async function loadOrgTimeZone(tx: TenantTx, organizationId: string): Promise<string> {
  const settings = await tx.organizationSettings.findFirst({
    where: { organizationId },
    select: { timeZone: true },
  });
  return resolveTimeZone(settings?.timeZone);
}
