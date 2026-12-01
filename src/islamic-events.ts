import type { CalendarHighlightSettings } from "./types";
import { fastingMarkersForWeekday } from "./calendar-data";

/** Full Hijri month names used in reminders and calendar legends. */
export const HIJRI_MONTH_NAMES = [
  "Muharram",
  "Safar",
  "Rabi al-Awwal",
  "Rabi al-Thani",
  "Jumada al-Awwal",
  "Jumada al-Thani",
  "Rajab",
  "Sha'ban",
  "Ramadan",
  "Shawwal",
  "Dhu al-Qi'dah",
  "Dhu al-Hijjah",
];

/** JavaScript weekday names, indexed from Sunday. */
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface SpecialDayDefinition {
  /** Stable highlight/colour/notification ID shared by related month starts. */
  id: string;
  name: string;
  month: number;
  days: number[];
  /** Higher values produce a stronger tint and win when highlights overlap. */
  priority: number;
  /** `first` notifies on the first day of a period; `each` notifies on every listed day. */
  notify: "first" | "each";
  notice: { kind: "day" | "start"; name: string };
}

const daysIn = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

/**
 * Important Hijri dates and periods.
 *
 * Definitions are data, not hard-coded branches in the calendar, so the same
 * rules drive highlighting, the legend, and notifications. Days are inclusive.
 */
export const SPECIAL_DAYS: SpecialDayDefinition[] = [
  { id: "tasu-a", name: "Tasu'a", month: 1, days: [9], priority: 1, notify: "each", notice: { kind: "day", name: "Tasu'a" } },
  { id: "ashura", name: "Ashura", month: 1, days: [10], priority: 3, notify: "each", notice: { kind: "day", name: "Ashura" } },
  { id: "holy-month-muharram", name: "First of Muharram (Holy Month)", month: 1, days: [1], priority: 2, notify: "each", notice: { kind: "start", name: "The holy month of Muharram" } },
  { id: "holy-month-rajab", name: "First of Rajab (Holy Month)", month: 7, days: [1], priority: 2, notify: "each", notice: { kind: "start", name: "The holy month of Rajab" } },
  { id: "ramadan", name: "Ramadan", month: 9, days: daysIn(1, 30), priority: 2, notify: "first", notice: { kind: "start", name: "The month of Ramadan" } },
  { id: "last-ten", name: "Last 10 nights of Ramadan", month: 9, days: daysIn(20, 30), priority: 3, notify: "first", notice: { kind: "start", name: "The last 10 nights of Ramadan" } },
  { id: "eid-fitr-potential", name: "Potential Eid al-Fitr", month: 9, days: [30], priority: 3, notify: "each", notice: { kind: "day", name: "Eid al-Fitr" } },
  { id: "eid-fitr", name: "Eid al-Fitr", month: 10, days: [1], priority: 4, notify: "each", notice: { kind: "day", name: "Eid al-Fitr" } },
  { id: "holy-month-dhu-al-qidah", name: "First of Dhu al-Qi'dah (Holy Month)", month: 11, days: [1], priority: 2, notify: "each", notice: { kind: "start", name: "The holy month of Dhu al-Qi'dah" } },
  { id: "holy-month-dhu-al-hijjah", name: "First of Dhu al-Hijjah (Holy Month)", month: 12, days: [1], priority: 2, notify: "each", notice: { kind: "start", name: "The holy month of Dhu al-Hijjah" } },
  { id: "dhul-hijjah", name: "First 10 days of Dhu al-Hijjah", month: 12, days: daysIn(1, 10), priority: 2, notify: "first", notice: { kind: "start", name: "The first 10 days of Dhu al-Hijjah" } },
  { id: "arafah", name: "Arafah", month: 12, days: [9], priority: 3, notify: "each", notice: { kind: "day", name: "Arafah" } },
  { id: "eid-adha", name: "Eid al-Adha", month: 12, days: [10], priority: 4, notify: "each", notice: { kind: "day", name: "Eid al-Adha" } },
  { id: "tashreeq", name: "Days of Tashreeq", month: 12, days: daysIn(11, 13), priority: 2, notify: "first", notice: { kind: "start", name: "The days of Tashreeq" } },
];

/** Holy-month IDs share one migration path for the older single toggle. */
export const HOLY_MONTH_HIGHLIGHT_IDS = [
  "holy-month-muharram",
  "holy-month-rajab",
  "holy-month-dhu-al-qidah",
  "holy-month-dhu-al-hijjah",
];

/** Unique highlight toggles shown in settings, notifications, and the colour editor. */
export const SPECIAL_HIGHLIGHT_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "tasu-a", label: "Tasu'a (9 Muharram)" },
  { id: "ashura", label: "Ashura (10 Muharram)" },
  { id: "ramadan", label: "Ramadan (whole month)" },
  { id: "last-ten", label: "Last 10 nights of Ramadan" },
  { id: "eid-fitr-potential", label: "Potential Eid al-Fitr (30 Ramadan)" },
  { id: "eid-fitr", label: "Eid al-Fitr (1 Shawwal)" },
  { id: "holy-month-muharram", label: "First of Muharram (Holy Month)" },
  { id: "holy-month-rajab", label: "First of Rajab (Holy Month)" },
  { id: "holy-month-dhu-al-qidah", label: "First of Dhu al-Qi'dah (Holy Month)" },
  { id: "holy-month-dhu-al-hijjah", label: "First of Dhu al-Hijjah (Holy Month)" },
  { id: "dhul-hijjah", label: "First 10 days of Dhu al-Hijjah" },
  { id: "arafah", label: "Arafah (9 Dhu al-Hijjah)" },
  { id: "eid-adha", label: "Eid al-Adha (10 Dhu al-Hijjah)" },
  { id: "tashreeq", label: "Days of Tashreeq (11–13 Dhu al-Hijjah)" },
];

/** Built-in colours; a saved value for the same ID always takes precedence. */
export const DEFAULT_HIGHLIGHT_COLORS: Record<string, string> = {
  "tasu-a": "#94e2d5",
  ashura: "#cba6f7",
  ramadan: "#89b4fa",
  "last-ten": "#74c7ec",
  "eid-fitr-potential": "#f9e2af",
  "eid-fitr": "#a6e3a1",
  "holy-month-muharram": "#f5c2e7",
  "holy-month-rajab": "#f5c2e7",
  "holy-month-dhu-al-qidah": "#f5c2e7",
  "holy-month-dhu-al-hijjah": "#f5c2e7",
  "dhul-hijjah": "#fab387",
  arafah: "#f38ba8",
  "eid-adha": "#7dcfb6",
  tashreeq: "#f2cdcd",
  jummah: "#fab387",
  weekly: "#a6e3a1",
  monthly: "#cba6f7",
  "weekday-0": "#f9e2af",
  "weekday-1": "#a6e3a1",
  "weekday-2": "#94e2d5",
  "weekday-3": "#89b4fa",
  "weekday-4": "#74c7ec",
  "weekday-5": "#fab387",
  "weekday-6": "#cba6f7",
};

export interface CalendarHighlight {
  id: string;
  label: string;
  color: string;
  priority: number;
}

/** Read a saved colour, falling back to the built-in palette. */
export function highlightColor(settings: CalendarHighlightSettings, id: string): string {
  return settings.colors[id] || DEFAULT_HIGHLIGHT_COLORS[id] || "var(--interactive-accent)";
}

/** Whether an individual special-day highlight is enabled (missing means on). */
export function isSpecialHighlightEnabled(settings: CalendarHighlightSettings, id: string): boolean {
  return settings.specialEvents[id] !== false;
}

/**
 * Precomputed `month-day` lookup.
 *
 * The calendar asks for special days once per cell and the legend asks again
 * per entry; filtering the full definition list on every call added up. Day
 * lists are declared in ascending order, so the first entry is the period start.
 */
const SPECIAL_DAYS_BY_MONTH_DAY = new Map<string, SpecialDayDefinition[]>();
for (const definition of SPECIAL_DAYS) {
  for (const day of definition.days) {
    const key = `${definition.month}-${day}`;
    const existing = SPECIAL_DAYS_BY_MONTH_DAY.get(key);
    if (existing) existing.push(definition);
    else SPECIAL_DAYS_BY_MONTH_DAY.set(key, [definition]);
  }
}
const EMPTY_SPECIAL_DAYS: SpecialDayDefinition[] = [];

/** All special-day definitions for one Hijri day. */
export function specialDaysForDay(hijriDay: number, hijriMonth: number): SpecialDayDefinition[] {
  return SPECIAL_DAYS_BY_MONTH_DAY.get(`${hijriMonth}-${hijriDay}`) ?? EMPTY_SPECIAL_DAYS;
}

/** First day of a definition's range; lists are stored in ascending order. */
export function firstSpecialDay(definition: SpecialDayDefinition): number {
  return definition.days[0];
}

/** Whether a special-day notification should appear on this day. */
export function shouldNotifySpecialDay(definition: SpecialDayDefinition, hijriDay: number): boolean {
  return definition.notify === "each" || hijriDay === firstSpecialDay(definition);
}

export interface HijriDateRef { year: number; month: number; day: number }

/** Order Hijri dates without converting to a Gregorian epoch. */
export function compareHijriDates(left: HijriDateRef, right: HijriDateRef): number {
  return left.year - right.year || left.month - right.month || left.day - right.day;
}

/**
 * Find the nearest special-event day strictly after or before a reference date.
 *
 * Period events navigate to their first day only (the same day the notification
 * fires), while single-day events keep their actual date.
 */
export function findSpecialEventDate(reference: HijriDateRef, direction: 1 | -1): HijriDateRef | null {
  let nearest: HijriDateRef | null = null;
  for (const definition of SPECIAL_DAYS) {
    const days = definition.notify === "first" ? [firstSpecialDay(definition)] : definition.days;
    for (const year of [reference.year - 1, reference.year, reference.year + 1]) {
      for (const day of days) {
        const candidate = { year, month: definition.month, day };
        const comparison = compareHijriDates(candidate, reference);
        if (direction > 0 ? comparison <= 0 : comparison >= 0) continue;
        if (!nearest) {
          nearest = candidate;
          continue;
        }
        const distance = compareHijriDates(candidate, nearest);
        if (direction > 0 ? distance < 0 : distance > 0) nearest = candidate;
      }
    }
  }
  return nearest;
}

/** Sentence used by the daily calendar-event notice. */
export function specialDayNotice(definition: SpecialDayDefinition, hijriDay: number, monthName: string): string {
  const date = `${hijriDay} ${monthName}`;
  if (definition.id === "eid-fitr-potential") return `Today may be Eid al-Fitr (${date}).`;
  if (definition.notice.kind === "start") return `${definition.notice.name} begins today (${date}).`;
  return `Today is ${definition.notice.name} (${date}).`;
}

/**
 * Highlights for one calendar cell.
 *
 * Fasting categories, Jumu'ah, custom weekdays, and special days are independent
 * so any combination can be enabled. The result is sorted by priority so the
 * strongest highlight supplies the main tint.
 */
export function highlightsForDay(
  day: { hijriDay: number; hijriMonth: number; weekday: number },
  settings: CalendarHighlightSettings,
): CalendarHighlight[] {
  const highlights: CalendarHighlight[] = [];
  if (settings.special) {
    for (const definition of specialDaysForDay(day.hijriDay, day.hijriMonth)) {
      if (!isSpecialHighlightEnabled(settings, definition.id)) continue;
      highlights.push({
        id: definition.id,
        label: definition.name,
        color: highlightColor(settings, definition.id),
        priority: definition.priority,
      });
    }
  }
  const markers = fastingMarkersForWeekday(day.hijriDay, day.weekday);
  if (settings.monthly && markers.monthly) {
    highlights.push({ id: "monthly", label: "Ayyam al-Bid fast", color: highlightColor(settings, "monthly"), priority: 1 });
  }
  if (settings.weekly && markers.weekly) {
    highlights.push({ id: "weekly", label: "Weekly fast", color: highlightColor(settings, "weekly"), priority: 1 });
  }
  if (settings.jummah && markers.jummah) {
    highlights.push({ id: "jummah", label: "Jumu'ah", color: highlightColor(settings, "jummah"), priority: 2 });
  }
  const weekdayId = "weekday-" + day.weekday;
  if (settings.weekdays[String(day.weekday)]) {
    highlights.push({ id: weekdayId, label: WEEKDAY_NAMES[day.weekday], color: highlightColor(settings, weekdayId), priority: 1 });
  }
  return highlights
    .map((highlight, index) => ({ highlight, index }))
    .sort((left, right) => right.highlight.priority - left.highlight.priority || left.index - right.index)
    .map(item => item.highlight);
}
