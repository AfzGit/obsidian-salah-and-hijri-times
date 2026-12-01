type FormatterKind = "date" | "minutes" | "full";

const FORMATTER_LIMIT = 8;
const formatters = new Map<string, Intl.DateTimeFormat>();

/**
 * Cache `Intl.DateTimeFormat` instances by timezone and shape.
 *
 * Countdowns and notifications format the location clock every minute. Building
 * a formatter for each event was measurable on mobile; the plugin only ever
 * deals with a handful of timezones, so a tiny bounded cache is enough.
 */
function formatterFor(kind: FormatterKind, timeZone: string): Intl.DateTimeFormat {
  const key = `${kind}|${timeZone}`;
  const cached = formatters.get(key);
  if (cached) return cached;
  const options: Intl.DateTimeFormatOptions = kind === "date"
    ? { timeZone, day: "2-digit", month: "2-digit", year: "numeric" }
    : kind === "minutes"
      ? { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
      : {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      };
  const formatter = new Intl.DateTimeFormat("en-GB", options);
  formatters.set(key, formatter);
  if (formatters.size > FORMATTER_LIMIT) {
    const oldest = formatters.keys().next();
    if (!oldest.done) formatters.delete(oldest.value);
  }
  return formatter;
}

/** Pick the service adjustment for a Hijri date without assuming month lengths locally. */
export function hijriAdjustmentForNow(
  configuredOffset: number,
  rollover: "maghrib" | "midnight",
  currentMinutes: number,
  maghribTime: string,
): number {
  if (rollover !== "maghrib") return configuredOffset;
  const match = /^(\d{1,2}):(\d{2})/.exec(maghribTime);
  if (!match) return configuredOffset;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return configuredOffset;
  const maghribMinutes = hour * 60 + minute;
  return currentMinutes >= maghribMinutes ? configuredOffset + 1 : configuredOffset;
}

/** Read the current wall-clock minute in a target location, falling back to the device zone. */
export function minutesAtLocation(date: Date, timeZone?: string): number {
  if (timeZone) {
    try {
      const parts = formatterFor("minutes", timeZone).formatToParts(date);
      const hour = Number(parts.find(part => part.type === "hour")?.value);
      const minute = Number(parts.find(part => part.type === "minute")?.value);
      if (Number.isInteger(hour) && hour >= 0 && hour < 24 && Number.isInteger(minute) && minute >= 0 && minute < 60) return hour * 60 + minute;
    } catch { /* An unavailable or invalid timezone falls back to the device clock. */ }
  }
  return date.getHours() * 60 + date.getMinutes();
}

/** Format a Gregorian request date using the target location's calendar day. */
export function dateAtLocation(date: Date, timeZone?: string): string {
  if (timeZone) {
    try {
      const parts = formatterFor("date", timeZone).formatToParts(date);
      const get = (type: string) => parts.find(part => part.type === type)?.value;
      const day = get("day");
      const month = get("month");
      const year = get("year");
      if (day && month && year) return `${Number(day)}-${Number(month)}-${year}`;
    } catch { /* An unavailable or invalid timezone falls back to the device calendar. */ }
  }
  return `${date.getDate()}-${date.getMonth() + 1}-${date.getFullYear()}`;
}

/** Location wall-clock components, including seconds, for exact instant conversion. */
export interface LocationDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Read the wall-clock components at a location, falling back to the device clock. */
export function locationDateParts(date: Date, timeZone?: string): LocationDateParts {
  if (timeZone) {
    try {
      const parts = formatterFor("full", timeZone).formatToParts(date);
      const get = (type: string): number => Number(parts.find(part => part.type === type)?.value);
      const year = get("year");
      const month = get("month");
      const day = get("day");
      const hour = get("hour");
      const minute = get("minute");
      const second = get("second");
      if ([year, month, day, hour, minute, second].every(Number.isInteger)) {
        return { year, month, day, hour, minute, second };
      }
    } catch { /* An unavailable or invalid timezone falls back to the device clock. */ }
  }
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
    second: date.getSeconds(),
  };
}

/** Current UTC offset (milliseconds) for an instant in a location's timezone. */
function timeZoneOffsetMs(date: Date, timeZone: string): number | null {
  try {
    const parts = locationDateParts(date, timeZone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - Math.floor(date.getTime() / 1000) * 1000;
  } catch {
    return null;
  }
}

/**
 * Convert location wall-clock components into the matching absolute instant.
 *
 * Iterating the offset handles DST transitions without assuming a fixed UTC
 * offset. A wall time that does not exist during a spring-forward gap resolves
 * to one of the adjacent instants, which is the best available without a full
 * timezone database; prayer times in such gaps cannot be represented exactly.
 */
export function zonedDateTimeToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const wallUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let instant = new Date(wallUtc);
  for (let attempt = 0; attempt < 3; attempt++) {
    const offset = timeZoneOffsetMs(instant, timeZone);
    if (offset === null) return new Date(year, month - 1, day, hour, minute, 0, 0);
    const next = new Date(wallUtc - offset);
    if (next.getTime() === instant.getTime()) break;
    instant = next;
  }
  return instant;
}

/** `Y-MM-DD` date key in a location's timezone, for notification deduplication. */
export function locationDateKey(date: Date, timeZone?: string): string {
  const parts = locationDateParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

/**
 * Shift a location-local Gregorian API date by whole days without month-length assumptions.
 *
 * Output is always `DD-MM-YYYY` with zero padding, which is what the AlAdhan
 * paths accept. Inputs may be padded or unpadded; calendar comparisons must use
 * numeric components (`sameCalendarDate()` in `calendar.ts`) rather than strings.
 */
export function shiftGregorianDate(value: string, offset: number): string {
  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(value);
  if (!match || !Number.isInteger(offset)) throw new Error("Invalid Gregorian date adjustment.");
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const source = new Date(Date.UTC(year, month - 1, day));
  if (source.getUTCFullYear() !== year || source.getUTCMonth() !== month - 1 || source.getUTCDate() !== day) {
    throw new Error("Invalid Gregorian date adjustment.");
  }
  const date = new Date(Date.UTC(year, month - 1, day + offset));
  return `${String(date.getUTCDate()).padStart(2, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${date.getUTCFullYear()}`;
}
