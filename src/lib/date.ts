/**
 * Shared Asia/Dubai (UTC+4) date utilities so dates never shift backward
 * between 00:00 and 04:00 Dubai time due to UTC conversion.
 */

const dubaiDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dubai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Return `YYYY-MM-DD` in `Asia/Dubai` timezone.
 * If passed a plain `YYYY-MM-DD` string, returns it directly.
 */
export function getDubaiDateString(input: Date | string | number = new Date()): string {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return dubaiDateFormatter.format(new Date());
  return dubaiDateFormatter.format(d);
}

/**
 * Return a Date object anchored at UTC noon of the `Asia/Dubai` calendar date
 * (safe for Prisma `@db.Date` columns without UTC-midnight rollback).
 */
export function getDubaiDbDate(input: Date | string | number = new Date()): Date {
  const ymd = getDubaiDateString(input);
  return new Date(`${ymd}T12:00:00.000Z`);
}

/**
 * Whole calendar-day difference `(to - from)` in `Asia/Dubai`.
 */
export function getDubaiDaysDiff(from: Date | string, to: Date | string | number = new Date()): number {
  const fromYmd = getDubaiDateString(from);
  const toYmd = getDubaiDateString(to);
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86400000);
}

/**
 * Format a date in human-readable `Asia/Dubai` format (e.g. "18 Dec 2026").
 */
export function formatDubaiDate(input: Date | string | number): string {
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    timeZone: 'Asia/Dubai',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
