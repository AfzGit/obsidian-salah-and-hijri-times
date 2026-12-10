/**
 * Decide which month style the calendar can show.
 *
 * The calendar may open before the schedule has loaded. In Hijri mode the
 * current Hijri year is unknown then, and using the Gregorian year would label
 * it "AH" and request a Hijri month for 2026. Fall back to Gregorian months
 * instead, and tell the caller so it can explain the fallback.
 */

export type CalendarMode = "hijri" | "gregorian";

export interface CalendarView {
  mode: CalendarMode;
  year: number;
  month: number;
  /** True when Hijri was requested but no Hijri year was known. */
  fellBack: boolean;
}

function validMonth(month: number): boolean {
  return Number.isInteger(month) && month >= 1 && month <= 12;
}

export function resolveCalendarView(
  requestedMode: CalendarMode,
  hijriYear: number,
  hijriMonth: number,
  today: { year: number; month: number },
): CalendarView {
  if (requestedMode === "hijri" && Number.isInteger(hijriYear) && hijriYear > 0 && validMonth(hijriMonth)) {
    return { mode: "hijri", year: hijriYear, month: hijriMonth, fellBack: false };
  }
  return {
    mode: "gregorian",
    year: today.year,
    month: today.month,
    fellBack: requestedMode === "hijri",
  };
}
