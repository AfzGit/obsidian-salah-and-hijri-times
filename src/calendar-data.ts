import { formatTime } from "./time";

export interface CalendarApiDate {
  timings: Record<string, string>;
  date: {
    gregorian: { date: string; weekday: { en: string }; month: { number: number; en: string }; year: string };
    hijri: { date: string; day: string; month: { number: number; en: string }; year: string };
  };
}
export interface CalendarEntry {
  api: CalendarApiDate;
  gregorian: Date;
  /** Normalized `Y-M-D` key used for map lookups without reparsing API strings. */
  dateKey: string;
  hijriDay: number;
  hijriMonth: number;
  hijriYear: number;
}

/** Normalized `Y-M-D` key for a local date, matching `normalizeCalendarDateKey()`. */
export function calendarDateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** Normalize padded or unpadded `DD-MM-YYYY` API dates to `Y-M-D`, validating the calendar day. */
export function normalizeCalendarDateKey(value: string): string | null {
  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(value);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${year}-${month}-${day}`;
}

/** Parse the API's DD-MM-YYYY date into a local date, avoiding UTC day shifts. */
export function parseCalendarDate(value: string): Date {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  if (!match) throw new Error(`Invalid calendar date: ${value}`);
  const [, dayText, monthText, yearText] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  const year = Number(yearText);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new Error(`Invalid calendar date: ${value}`);
  }
  return date;
}

/** Preserve precisely the API's returned month length; never synthesize day 30. */
export function mapCalendarDates(dates: CalendarApiDate[]): CalendarEntry[] {
  return dates.map(api => {
    const hijriDay = Number(api.date.hijri.day);
    const hijriMonth = api.date.hijri.month.number;
    const hijriYear = Number(api.date.hijri.year);
    if (!Number.isInteger(hijriDay) || hijriDay < 1 || hijriDay > 30 || !Number.isInteger(hijriMonth) || hijriMonth < 1 || hijriMonth > 12 || !Number.isInteger(hijriYear)) {
      throw new Error("Calendar service returned an invalid Hijri date.");
    }
    const gregorian = parseCalendarDate(api.date.gregorian.date);
    return { api, gregorian, dateKey: calendarDateKey(gregorian), hijriDay, hijriMonth, hijriYear };
  }).sort((left, right) => left.gregorian.getTime() - right.gregorian.getTime());
}

export interface FastingMarkers { monthly: boolean; weekly: boolean; jummah: boolean }

/** Return overlapping fasting/Jummah markers for one Gregorian and Hijri calendar cell. */
export function fastingMarkers(date: Date, hijriDay: number): FastingMarkers {
  return fastingMarkersForWeekday(hijriDay, date.getDay());
}

/** Weekday-only form used by calendar highlighting, which already knows the weekday. */
export function fastingMarkersForWeekday(hijriDay: number, weekday: number): FastingMarkers {
  return {
    monthly: hijriDay >= 13 && hijriDay <= 15,
    weekly: weekday === 1 || weekday === 4,
    jummah: weekday === 5,
  };
}

/** Compute Islamic midnight: halfway from Maghrib to the next Fajr. */
export function calculateMidnight(maghrib: string, fajr: string): string | null {
  return calculateNightTime(maghrib, fajr, 1 / 2);
}

/** Compute Last Third from API clock values, allowing timezone annotations after HH:mm. */
export function calculateLastThird(maghrib: string, fajr: string): string | null {
  return calculateNightTime(maghrib, fajr, 2 / 3);
}

/**
 * Return a point a given fraction of the way through the night.
 * The night crosses midnight, so Fajr is moved to the next day when needed.
 */
function calculateNightTime(maghrib: string, fajr: string, fraction: number): string | null {
  const minutes = (value: string): number | null => {
    const match = /^(\d{1,2}):(\d{2})(?:\s|$)/.exec(value);
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour < 24 && minute < 60 ? hour * 60 + minute : null;
  };
  const evening = minutes(maghrib);
  const morning = minutes(fajr);
  if (evening === null || morning === null) return null;
  return nightTimeFromMinutes(evening, morning, fraction);
}

/**
 * Night fraction from already-parsed minute values.
 *
 * The schedule parses and offsets Fajr/Maghrib once, so it can reuse the same
 * arithmetic without converting back to strings and parsing again.
 */
export function nightTimeFromMinutes(evening: number, morning: number, fraction: number): string {
  const nextMorning = morning + (morning <= evening ? 1440 : 0);
  return formatTime(Math.floor(evening + (nextMorning - evening) * fraction));
}
