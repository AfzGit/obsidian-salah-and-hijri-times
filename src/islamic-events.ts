import type { CalendarHighlightSettings } from "./types";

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
  { id: "holy-month", name: "Muharram begins", month: 1, days: [1], priority: 2, notify: "each", notice: { kind: "start", name: "The holy month of Muharram" } },
  { id: "holy-month", name: "Rajab begins", month: 7, days: [1], priority: 2, notify: "each", notice: { kind: "start", name: "The holy month of Rajab" } },
  { id: "ramadan", name: "Ramadan", month: 9, days: daysIn(1, 30), priority: 2, notify: "first", notice: { kind: "start", name: "The month of Ramadan" } },
  { id: "last-ten", name: "Last 10 nights of Ramadan", month: 9, days: daysIn(20, 30), priority: 3, notify: "first", notice: { kind: "start", name: "The last 10 nights of Ramadan" } },
  { id: "eid-fitr-potential", name: "Potential Eid al-Fitr", month: 9, days: [30], priority: 3, notify: "each", notice: { kind: "day", name: "Eid al-Fitr" } },
  { id: "eid-fitr", name: "Eid al-Fitr", month: 10, days: [1], priority: 4, notify: "each", notice: { kind: "day", name: "Eid al-Fitr" } },
  { id: "holy-month", name: "Dhu al-Qi'dah begins", month: 11, days: [1], priority: 2, notify: "each", notice: { kind: "start", name: "The holy month of Dhu al-Qi'dah" } },
  { id: "holy-month", name: "Dhu al-Hijjah begins", month: 12, days: [1], priority: 2, notify: "each", notice: { kind: "start", name: "The holy month of Dhu al-Hijjah" } },
  { id: "dhul-hijjah", name: "First 10 days of Dhu al-Hijjah", month: 12, days: daysIn(1, 10), priority: 2, notify: "first", notice: { kind: "start", name: "The first 10 days of Dhu al-Hijjah" } },
  { id: "arafah", name: "Arafah", month: 12, days: [9], priority: 3, notify: "each", notice: { kind: "day", name: "Arafah" } },
  { id: "eid-adha", name: "Eid al-Adha", month: 12, days: [10], priority: 4, notify: "each", notice: { kind: "day", name: "Eid al-Adha" } },
  { id: "tashreeq", name: "Days of Tashreeq", month: 12, days: daysIn(11, 13), priority: 2, notify: "first", notice: { kind: "start", name: "The days of Tashreeq" } },
];

/** Unique highlight toggles shown in settings, notifications, and the colour editor. */
export const SPECIAL_HIGHLIGHT_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "tasu-a", label: "Tasu'a (9 Muharram)" },
  { id: "ashura", label: "Ashura (10 Muharram)" },
  { id: "ramadan", label: "Ramadan (whole month)" },
  { id: "last-ten", label: "Last 10 nights of Ramadan" },
  { id: "eid-fitr-potential", label: "Potential Eid al-Fitr (30 Ramadan)" },
  { id: "eid-fitr", label: "Eid al-Fitr (1 Shawwal)" },
  { id: "holy-month", label: "Start of a holy month" },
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
  "holy-month": "#f5c2e7",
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

export interface ColorPreset {
  label: string;
  colors: Record<string, string>;
}

/** Optional starting palettes; applying one replaces only the highlight colours. */
export const COLOR_PRESETS: Record<string, ColorPreset> = {
  catppuccin: { label: "Catppuccin", colors: { ...DEFAULT_HIGHLIGHT_COLORS } },
  dracula: {
    label: "Dracula",
    colors: {
      "tasu-a": "#8be9fd",
      ashura: "#bd93f9",
      ramadan: "#8be9fd",
      "last-ten": "#6272a4",
      "eid-fitr-potential": "#f1fa8c",
      "eid-fitr": "#50fa7b",
      "holy-month": "#ff79c6",
      "dhul-hijjah": "#ffb86c",
      arafah: "#ff5555",
      "eid-adha": "#50fa7b",
      tashreeq: "#f8f8f2",
      jummah: "#ffb86c",
      weekly: "#50fa7b",
      monthly: "#bd93f9",
      "weekday-0": "#f1fa8c",
      "weekday-1": "#50fa7b",
      "weekday-2": "#8be9fd",
      "weekday-3": "#bd93f9",
      "weekday-4": "#8be9fd",
      "weekday-5": "#ffb86c",
      "weekday-6": "#ff79c6",
    },
  },
  nord: {
    label: "Nord",
    colors: {
      "tasu-a": "#88c0d0",
      ashura: "#b48ead",
      ramadan: "#81a1c1",
      "last-ten": "#5e81ac",
      "eid-fitr-potential": "#ebcb8b",
      "eid-fitr": "#a3be8c",
      "holy-month": "#b48ead",
      "dhul-hijjah": "#d08770",
      arafah: "#bf616a",
      "eid-adha": "#a3be8c",
      tashreeq: "#d8dee9",
      jummah: "#d08770",
      weekly: "#a3be8c",
      monthly: "#b48ead",
      "weekday-0": "#ebcb8b",
      "weekday-1": "#a3be8c",
      "weekday-2": "#88c0d0",
      "weekday-3": "#81a1c1",
      "weekday-4": "#88c0d0",
      "weekday-5": "#d08770",
      "weekday-6": "#b48ead",
    },
  },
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

/** All special-day definitions for one Hijri day. */
export function specialDaysForDay(hijriDay: number, hijriMonth: number): SpecialDayDefinition[] {
  return SPECIAL_DAYS.filter(day => day.month === hijriMonth && day.days.includes(hijriDay));
}

/** Whether a special-day notification should appear on this day. */
export function shouldNotifySpecialDay(definition: SpecialDayDefinition, hijriDay: number): boolean {
  return definition.notify === "each" || hijriDay === Math.min(...definition.days);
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
  if (settings.monthly && day.hijriDay >= 13 && day.hijriDay <= 15) {
    highlights.push({ id: "monthly", label: "Ayyam al-Bid fast", color: highlightColor(settings, "monthly"), priority: 1 });
  }
  if (settings.weekly && (day.weekday === 1 || day.weekday === 4)) {
    highlights.push({ id: "weekly", label: "Weekly fast", color: highlightColor(settings, "weekly"), priority: 1 });
  }
  if (settings.jummah && day.weekday === 5) {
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
