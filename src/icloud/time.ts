/**
 * Time zone helpers built on Intl, so no time zone database is bundled.
 *
 * Input without an offset ("2026-12-18T10:00") is wall-clock time in the
 * configured zone. Output is always ISO 8601 with the offset of that zone.
 */

export interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

/** Wall-clock components of an instant in a zone. */
export function wallTime(date: Date, tz: string): WallTime {
  const parts: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 0,
    month: parts.month ?? 0,
    day: parts.day ?? 0,
    hour: (parts.hour ?? 0) % 24,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

/** Offset of the zone from UTC at an instant, in minutes (east positive). */
export function offsetMinutes(date: Date, tz: string): number {
  const w = wallTime(date, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** The instant at which the zone shows this wall-clock time. */
export function zonedToDate(w: WallTime, tz: string): Date {
  const guess = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  // Two passes settle the offset, also right after a DST change.
  let instant = guess - offsetMinutes(new Date(guess), tz) * 60000;
  instant = guess - offsetMinutes(new Date(instant), tz) * 60000;
  return new Date(instant);
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0');

/** ISO 8601 with the zone's offset, e.g. 2026-12-18T10:00:00+01:00. */
export function formatInZone(date: Date, tz: string): string {
  const w = wallTime(date, tz);
  const offset = offsetMinutes(date, tz);
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return (
    `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

export function formatDate(w: Pick<WallTime, 'year' | 'month' | 'day'>): string {
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const WITH_OFFSET = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

export function isDateOnly(value: string): boolean {
  return DATE_ONLY.test(value.trim());
}

export function parseDateOnly(value: string): { year: number; month: number; day: number } {
  const match = DATE_ONLY.exec(value.trim());
  if (!match) throw new Error(`Ongeldige datum "${value}". Gebruik JJJJ-MM-DD.`);
  const result = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const check = new Date(Date.UTC(result.year, result.month - 1, result.day));
  if (check.getUTCMonth() !== result.month - 1 || check.getUTCDate() !== result.day) {
    throw new Error(`Ongeldige datum "${value}".`);
  }
  return result;
}

/**
 * Parses a date or date-time from a tool argument. A date alone means the
 * start of that day in the zone.
 */
export function parseInstant(value: string, tz: string): Date {
  const trimmed = value.trim();
  if (DATE_ONLY.test(trimmed)) {
    const d = parseDateOnly(trimmed);
    return zonedToDate({ ...d, hour: 0, minute: 0, second: 0 }, tz);
  }
  const local = LOCAL.exec(trimmed);
  if (local) {
    return zonedToDate(
      {
        year: Number(local[1]),
        month: Number(local[2]),
        day: Number(local[3]),
        hour: Number(local[4]),
        minute: Number(local[5]),
        second: Number(local[6] ?? 0),
      },
      tz,
    );
  }
  if (WITH_OFFSET.test(trimmed)) {
    const date = new Date(trimmed.replace(' ', 'T'));
    if (!Number.isNaN(date.getTime())) return date;
  }
  throw new Error(
    `Ongeldige datum/tijd "${value}". Gebruik bijvoorbeeld 2026-12-18T10:00 (lokale tijd) of 2026-12-18.`,
  );
}

/** Adds whole days to a calendar date. */
export function addDays(d: { year: number; month: number; day: number }, days: number) {
  const date = new Date(Date.UTC(d.year, d.month - 1, d.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}
