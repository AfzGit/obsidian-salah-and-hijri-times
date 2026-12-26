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
  dateKey: string;
  hijriDay: number;
  hijriMonth: number;
  hijriYear: number;
}

export interface FastingMarkers { monthly: boolean; weekly: boolean; jummah: boolean }

function localDate(day: number, month: number, year: number): Date | null {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

export function calendarDateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function normalizeCalendarDateKey(value: string): string | null {
  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(value);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  return localDate(day, month, year) ? `${year}-${month}-${day}` : null;
}

export function parseCalendarDate(value: string): Date {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  if (!match) throw new Error(`Invalid calendar date: ${value}`);
  const date = localDate(Number(match[1]), Number(match[2]), Number(match[3]));
  if (!date) throw new Error(`Invalid calendar date: ${value}`);
  return date;
}

function decimalInteger(value: string | number): number | null {
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  return /^\d+$/.test(value) ? Number(value) : null;
}

export function mapCalendarDates(dates: CalendarApiDate[]): CalendarEntry[] {
  return dates.map(api => {
    const hijriDay = decimalInteger(api.date.hijri.day);
    const hijriMonth = decimalInteger(api.date.hijri.month.number);
    const hijriYear = decimalInteger(api.date.hijri.year);
    if (hijriDay === null || hijriDay < 1 || hijriDay > 30 || hijriMonth === null || hijriMonth < 1 || hijriMonth > 12 || hijriYear === null || hijriYear < 1) {
      throw new Error("Calendar service returned an invalid Hijri date.");
    }
    const gregorian = parseCalendarDate(api.date.gregorian.date);
    return { api, gregorian, dateKey: calendarDateKey(gregorian), hijriDay, hijriMonth, hijriYear };
  }).sort((left, right) => left.gregorian.getTime() - right.gregorian.getTime());
}

export function fastingMarkers(date: Date, hijriDay: number): FastingMarkers {
  return fastingMarkersForWeekday(hijriDay, date.getDay());
}

export function fastingMarkersForWeekday(hijriDay: number, weekday: number): FastingMarkers {
  return {
    monthly: hijriDay >= 13 && hijriDay <= 15,
    weekly: weekday === 1 || weekday === 4,
    jummah: weekday === 5,
  };
}

export function calculateMidnight(maghrib: string, fajr: string): string | null {
  return calculateNightTime(maghrib, fajr, 1 / 2);
}

export function calculateLastThird(maghrib: string, fajr: string): string | null {
  return calculateNightTime(maghrib, fajr, 2 / 3);
}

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

export function nightTimeFromMinutes(evening: number, morning: number, fraction: number): string {
  const nextMorning = morning + (morning <= evening ? 1440 : 0);
  return formatTime(Math.floor(evening + (nextMorning - evening) * fraction));
}
