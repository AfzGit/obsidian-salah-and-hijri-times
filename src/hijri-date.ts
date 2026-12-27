const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) {
    formatters.delete(timeZone);
    formatters.set(timeZone, cached);
    return cached;
  }
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  formatters.set(timeZone, formatter);
  if (formatters.size > 8) {
    const oldest = formatters.keys().next();
    if (!oldest.done) formatters.delete(oldest.value);
  }
  return formatter;
}

export interface LocationDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

type OffsetEntry = { offsetMs: number; stable: boolean };
const offsetCache = new Map<string, OffsetEntry>();
let lastOffsetTimeZone = "";
let lastOffsetDay = Number.NaN;
let lastOffsetEntry: OffsetEntry | null = null;

/** Gregorian civil date from days since 1970-01-01, without allocating a Date. */
function civilDateFromDays(days: number): { year: number; month: number; day: number } {
  const shifted = days + 719468;
  const era = Math.floor(shifted / 146097);
  const dayOfEra = shifted - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365,
  );
  const year = yearOfEra + era * 400;
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPart = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPart + 2) / 5) + 1;
  const month = monthPart < 10 ? monthPart + 3 : monthPart - 9;
  return { year: year + (month <= 2 ? 1 : 0), month, day };
}

function partsFromIntl(date: Date, timeZone: string): LocationDateParts | null {
  try {
    const parts = formatterFor(timeZone).formatToParts(date);
    let year = 0;
    let month = 0;
    let day = 0;
    let hour = 0;
    let minute = 0;
    let second = 0;
    let found = 0;
    for (const part of parts) {
      switch (part.type) {
        case "year": year = Number(part.value); found |= 1; break;
        case "month": month = Number(part.value); found |= 2; break;
        case "day": day = Number(part.value); found |= 4; break;
        case "hour": hour = Number(part.value); found |= 8; break;
        case "minute": minute = Number(part.value); found |= 16; break;
        case "second": second = Number(part.value); found |= 32; break;
      }
    }
    if (found === 63 && [year, month, day, hour, minute, second].every(Number.isInteger)) {
      return { year, month, day, hour, minute, second };
    }
  } catch { /* An unavailable or invalid timezone falls back to the device clock. */ }
  return null;
}

/** UTC timestamp from calendar fields without JavaScript's 0–99 year remapping. */
export function wallUtcMillis(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  if (year >= 100 && year <= 9999) return Date.UTC(year, month - 1, day, hour, minute, second, 0);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

function offsetAt(date: Date, timeZone: string): number | null {
  const parts = partsFromIntl(date, timeZone);
  if (!parts) return null;
  const asUtc = wallUtcMillis(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function offsetEntryFor(date: Date, timeZone: string): OffsetEntry | null {
  const dayNumber = Math.floor(date.getTime() / 86_400_000);
  if (timeZone === lastOffsetTimeZone && dayNumber === lastOffsetDay) return lastOffsetEntry;
  const dayStart = dayNumber * 86_400_000;
  const key = `${timeZone}|${dayStart}`;
  const cached = offsetCache.get(key);
  if (cached) {
    offsetCache.delete(key);
    offsetCache.set(key, cached);
    lastOffsetTimeZone = timeZone;
    lastOffsetDay = dayNumber;
    lastOffsetEntry = cached;
    return cached;
  }
  const startOffset = offsetAt(new Date(dayStart), timeZone);
  const endOffset = startOffset === null ? null : offsetAt(new Date(dayStart + 50 * 3_600_000), timeZone);
  if (startOffset === null || endOffset === null) {
    lastOffsetTimeZone = timeZone;
    lastOffsetDay = dayNumber;
    lastOffsetEntry = null;
    return null;
  }
  const entry = { offsetMs: startOffset, stable: startOffset === endOffset };
  offsetCache.set(key, entry);
  if (offsetCache.size > 16) {
    const oldest = offsetCache.keys().next();
    if (!oldest.done) offsetCache.delete(oldest.value);
  }
  lastOffsetTimeZone = timeZone;
  lastOffsetDay = dayNumber;
  lastOffsetEntry = entry;
  return entry;
}

/** Pick the service adjustment for a Hijri date without assuming month lengths locally. */
export function hijriAdjustmentForNow(
  configuredOffset: number,
  rollover: "maghrib" | "midnight",
  currentMinutes: number,
  maghribTime: string,
): number {
  if (rollover !== "maghrib") return configuredOffset;
  const match = /^(\d{1,2}):(\d{2})(?:\s|$)/.exec(maghribTime);
  if (!match) return configuredOffset;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return configuredOffset;
  const maghribMinutes = hour * 60 + minute;
  return currentMinutes >= maghribMinutes ? configuredOffset + 1 : configuredOffset;
}

/** Location wall-clock components, including seconds, for exact instant conversion. */
export function locationDateParts(date: Date, timeZone?: string): LocationDateParts {
  if (timeZone) {
    const entry = offsetEntryFor(date, timeZone);
    if (entry?.stable) {
      const localMs = date.getTime() + entry.offsetMs;
      const days = Math.floor(localMs / 86_400_000);
      const msOfDay = localMs - days * 86_400_000;
      const secondsOfDay = Math.floor(msOfDay / 1000);
      const civil = civilDateFromDays(days);
      return {
        year: civil.year,
        month: civil.month,
        day: civil.day,
        hour: Math.floor(secondsOfDay / 3600),
        minute: Math.floor(secondsOfDay / 60) % 60,
        second: secondsOfDay % 60,
      };
    }
    if (entry) {
      const exact = partsFromIntl(date, timeZone);
      if (exact) return exact;
    }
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

/** Read the current wall-clock minute in a target location, falling back to the device zone. */
export function minutesAtLocation(date: Date, timeZone?: string): number {
  const parts = locationDateParts(date, timeZone);
  return parts.hour * 60 + parts.minute;
}

/** Format a Gregorian request date using the target location's calendar day. */
export function dateAtLocation(date: Date, timeZone?: string): string {
  const parts = locationDateParts(date, timeZone);
  return `${parts.day}-${parts.month}-${parts.year}`;
}

/** Current UTC offset (milliseconds) for an instant in a location's timezone. */
function timeZoneOffsetMs(date: Date, timeZone: string): number | null {
  const entry = offsetEntryFor(date, timeZone);
  if (entry?.stable) return entry.offsetMs;
  return offsetAt(date, timeZone);
}

function exactOffsetAt(date: Date, timeZone: string): number | null {
  const entry = offsetEntryFor(date, timeZone);
  if (!entry) return null;
  return entry.stable ? entry.offsetMs : offsetAt(date, timeZone);
}

function probeWallOffsets(wallUtc: number, timeZone: string): number[] | null {
  const offsets = new Set<number>();
  for (const hours of [-26, -15, 0, 15, 26]) {
    const offset = exactOffsetAt(new Date(wallUtc + hours * 3_600_000), timeZone);
    if (offset === null) return null;
    offsets.add(offset);
  }
  let guessMs = wallUtc;
  for (let attempt = 0; attempt < 3; attempt++) {
    const offset = exactOffsetAt(new Date(guessMs), timeZone);
    if (offset === null) return null;
    offsets.add(offset);
    const next = wallUtc - offset;
    if (next === guessMs) break;
    guessMs = next;
  }
  return [...offsets];
}

/** All absolute instants whose local wall clock matches the given UTC-shaped wall time. */
function matchingWallInstants(wallUtc: number, offsets: number[], timeZone: string): number[] {
  const matches: number[] = [];
  for (const offset of offsets) {
    const candidate = wallUtc - offset;
    if (exactOffsetAt(new Date(candidate), timeZone) === offset && !matches.includes(candidate)) {
      matches.push(candidate);
    }
  }
  matches.sort((left, right) => left - right);
  return matches;
}

function fallbackWallInstant(year: number, month: number, day: number, hour: number, minute: number, wallUtc: number, timeZone: string): Date {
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

function resolveGapWallInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  wallUtc: number,
  offsets: number[],
  timeZone: string,
): Date {
  let best: { instantMs: number; wallMs: number } | null = null;
  for (const offset of offsets) {
    const instantMs = wallUtc - offset;
    const parts = locationDateParts(new Date(instantMs), timeZone);
    const actualWall = wallUtcMillis(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second);
    if (actualWall <= wallUtc) continue;
    if (best === null || actualWall < best.wallMs || (actualWall === best.wallMs && instantMs < best.instantMs)) {
      best = { instantMs, wallMs: actualWall };
    }
  }
  if (best !== null) return new Date(best.instantMs);
  return fallbackWallInstant(year, month, day, hour, minute, wallUtc, timeZone);
}

/** Matching instants for a wall time, earliest first; gap times resolve to the first post-gap instant. */
export function zonedDateTimeCandidates(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date[] {
  const wallUtc = wallUtcMillis(year, month, day, hour, minute);
  const offsets = probeWallOffsets(wallUtc, timeZone);
  if (!offsets) return [fallbackWallInstant(year, month, day, hour, minute, wallUtc, timeZone)];
  const matches = matchingWallInstants(wallUtc, offsets, timeZone);
  if (matches.length) return matches.map(ms => new Date(ms));
  return [resolveGapWallInstant(year, month, day, hour, minute, wallUtc, offsets, timeZone)];
}

/**
 * Convert location wall-clock components into the matching absolute instant.
 *
 * Ambiguous fall-back wall times resolve to the earliest matching instant.
 * A wall time that does not exist during a spring-forward gap resolves to an
 * adjacent instant, which is the best available without a full timezone
 * database; prayer times in such gaps cannot be represented exactly.
 */
export function zonedDateTimeToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  return zonedDateTimeCandidates(year, month, day, hour, minute, timeZone)[0];
}

/** UTC offset in milliseconds at a location, or null when the timezone is invalid. */
export function locationOffsetMs(date: Date, timeZone: string): number | null {
  return timeZoneOffsetMs(date, timeZone);
}

/** `Y-MM-DD` date key in a location's timezone, for notification deduplication. */
export function locationDateKey(date: Date, timeZone?: string): string {
  const parts = locationDateParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

/**
 * Shift a location-local Gregorian API date by whole days without month-length assumptions.
 */
export function shiftGregorianDate(value: string, offset: number): string {
  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(value);
  if (!match || !Number.isInteger(offset)) throw new Error("Invalid Gregorian date adjustment.");
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (year < 1 || year > 9999) throw new Error("Invalid Gregorian date adjustment.");
  const source = new Date(0);
  source.setUTCFullYear(year, month - 1, day);
  if (source.getUTCFullYear() !== year || source.getUTCMonth() !== month - 1 || source.getUTCDate() !== day) {
    throw new Error("Invalid Gregorian date adjustment.");
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day + offset);
  const shiftedYear = date.getUTCFullYear();
  if (!Number.isFinite(shiftedYear) || shiftedYear < 1 || shiftedYear > 9999) {
    throw new Error("Invalid Gregorian date adjustment.");
  }
  return `${String(date.getUTCDate()).padStart(2, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(shiftedYear).padStart(4, "0")}`;
}
