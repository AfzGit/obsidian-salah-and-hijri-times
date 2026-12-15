export type CalendarMode = "hijri" | "gregorian";

export interface CalendarView {
  mode: CalendarMode;
  year: number;
  month: number;
  fellBack: boolean;
}

const validMonth = (month: number): boolean => Number.isInteger(month) && month >= 1 && month <= 12;

export function resolveCalendarView(
  requestedMode: CalendarMode,
  hijriYear: number,
  hijriMonth: number,
  today: { year: number; month: number },
): CalendarView {
  if (requestedMode === "hijri" && Number.isInteger(hijriYear) && hijriYear > 0 && validMonth(hijriMonth)) {
    return { mode: "hijri", year: hijriYear, month: hijriMonth, fellBack: false };
  }
  return { mode: "gregorian", year: today.year, month: today.month, fellBack: requestedMode === "hijri" };
}
