'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate } from '@/lib/format';

/*
 * Dates and times on the CRM screens are shown — and typed — in the ORGANIZATION's time
 * zone (organization settings), the same zone the API uses for "today" and "overdue".
 * For an Indian team this is Asia/Kolkata, so nothing changes for people whose browser
 * is also on IST; someone travelling still sees the office's schedule.
 */

const MINUTE = 60_000;
const DAY = 86_400_000;
const FALLBACK_TIME_ZONE = 'Asia/Kolkata';

export function useOrgTimeZone(): string {
  const { context } = useWorkspace();
  return context.settings.timeZone || FALLBACK_TIME_ZONE;
}

function subscribeToClock(onTick: () => void): () => void {
  const id = window.setInterval(onTick, 20_000);
  return () => {
    window.clearInterval(id);
  };
}

/** Current time rounded down to the minute: stable between renders within a minute. */
function clockSnapshot(): number {
  return Math.floor(Date.now() / MINUTE) * MINUTE;
}

/**
 * "Now", refreshed every minute, so "overdue" / "today" badges stay correct on a screen
 * left open all day. Reading the clock this way keeps render pure (React Compiler rule).
 */
export function useNow(): number {
  return useSyncExternalStore(subscribeToClock, clockSnapshot, clockSnapshot);
}

/** The value, once it has stopped changing for `delayMs` (for as-you-type lookups). */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return debounced;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const partFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock reading of an instant in a time zone. */
function wallClock(instant: number, timeZone: string): WallClock {
  let formatter = partFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** Offset of the time zone from UTC at that instant, in milliseconds. */
function zoneOffset(instant: number, timeZone: string): number {
  const w = wallClock(instant, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - (instant - (((instant % 1000) + 1000) % 1000));
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * "2026-12-27T10:30" (a datetime-local value, read in `timeZone`) → ISO instant in UTC,
 * e.g. "2026-12-27T05:00:00.000Z" for Asia/Kolkata. Null when the text is not a date-time.
 */
export function zonedLocalToIso(local: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  if (Number.isNaN(guess)) return null;
  let instant = guess - zoneOffset(guess, timeZone);
  // Second pass: the offset at the real instant can differ around DST changes.
  const corrected = guess - zoneOffset(instant, timeZone);
  if (corrected !== instant) instant = corrected;
  return new Date(instant).toISOString();
}

/** ISO instant → "YYYY-MM-DDTHH:mm" wall-clock time in `timeZone` (datetime-local value). */
export function isoToZonedLocal(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '';
  const instant = Date.parse(iso);
  if (Number.isNaN(instant)) return '';
  const w = wallClock(instant, timeZone);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`;
}

/** Calendar day ("YYYY-MM-DD") of an instant in a time zone. */
export function zonedDay(instant: number, timeZone: string): string {
  const w = wallClock(instant, timeZone);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
}

function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00.000Z`) / DAY);
}

/** "YYYY-MM-DD" plus n days. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY).toISOString().slice(0, 10);
}

export type DueState = 'overdue' | 'today' | 'upcoming';

/** Past = overdue; later today (org time zone) = today; anything after = upcoming. */
export function dueState(iso: string, now: number, timeZone: string): DueState {
  const instant = Date.parse(iso);
  if (instant < now) return 'overdue';
  return zonedDay(instant, timeZone) === zonedDay(now, timeZone) ? 'today' : 'upcoming';
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

function formatTime(instant: number, timeZone: string): string {
  let formatter = timeFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone });
    timeFormatters.set(timeZone, formatter);
  }
  return formatter.format(instant);
}

/** "Today, 4:30 pm" · "Tomorrow, 10:00 am" · "Yesterday, …" · otherwise "27 Dec 2026, 10:00 am". */
export function formatWhen(iso: string | null | undefined, now: number, timeZone: string): string {
  if (!iso) return '—';
  const instant = Date.parse(iso);
  if (Number.isNaN(instant)) return '—';
  const diff = dayNumber(zonedDay(instant, timeZone)) - dayNumber(zonedDay(now, timeZone));
  const time = formatTime(instant, timeZone);
  if (diff === 0) return `Today, ${time}`;
  if (diff === 1) return `Tomorrow, ${time}`;
  if (diff === -1) return `Yesterday, ${time}`;
  return formatDate(iso, { withTime: true, timeZone });
}

/** Full date and time in the organization's zone, e.g. "27 Dec 2026, 10:00 am". */
export function formatDateTime(iso: string | null | undefined, timeZone: string): string {
  return formatDate(iso, { withTime: true, timeZone });
}

export interface QuickPick {
  label: string;
  /** Computed when clicked (never during render). */
  resolve: (timeZone: string) => string;
}

function atTime(daysAhead: number, time: string, timeZone: string): string {
  const day = addDays(zonedDay(Date.now(), timeZone), daysAhead);
  return zonedLocalToIso(`${day}T${time}`, timeZone) ?? new Date().toISOString();
}

/** One-click times for scheduling follow-ups and visits. */
export const QUICK_PICKS: QuickPick[] = [
  {
    label: 'In 1 hour',
    resolve: () => {
      // Rounded up to the next quarter hour: 10:07 → 11:15.
      const quarter = 15 * MINUTE;
      return new Date(Math.ceil((Date.now() + 60 * MINUTE) / quarter) * quarter).toISOString();
    },
  },
  { label: 'Tomorrow 10 am', resolve: (tz) => atTime(1, '10:00', tz) },
  { label: 'In 3 days', resolve: (tz) => atTime(3, '10:00', tz) },
  { label: 'Next week', resolve: (tz) => atTime(7, '10:00', tz) },
];
