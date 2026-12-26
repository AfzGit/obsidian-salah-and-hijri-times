import { DEFAULT_HIGHLIGHT_COLORS, HOLY_MONTH_HIGHLIGHT_IDS, SPECIAL_HIGHLIGHT_OPTIONS } from "./islamic-events";
import { validCoordinates } from "./coordinates";
import { parseTime } from "./time";
import type {
  CalendarHighlightSettings,
  Coordinates,
  EventNotificationRule,
  IqamaRule,
  JumuahBase,
  JumuahRule,
  JumuahSettings,
  Settings,
} from "./types";

export const DEFAULT_SPECIAL_EVENTS: Record<string, boolean> = {};
for (const option of SPECIAL_HIGHLIGHT_OPTIONS) {
  DEFAULT_SPECIAL_EVENTS[option.id] = true;
}

export const DEFAULTS: Settings = {
  coordinates: null,
  locationName: "",
  calculationMethod: 1,
  latitudeAdjustmentMethod: 0,
  prayerTimeOffsets: { Fajr: 0, Sunrise: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
  hijriOffset: 0,
  hijriRollover: "maghrib",
  calendarMonthStyle: "hijri",
  refreshMinutes: 30,
  statusTemplate: "{next}: {time} ({countdown}) · {hijri}",
  use24HourTime: false,
  statusBarVisible: true,
  notificationsEnabled: true,
  eventNotifications: {},
  notificationSound: false,
  notificationVolume: 35,
  notifiedTimeKeys: [],
  prayerReminderMinutes: 0,
  iqamaReminderMinutes: 0,
  countdownRedMinutes: 5,
  countdownNormalMinutes: 20,
  countdownRedColor: "#dc5082",
  countdownOrangeColor: "#ffa500",
  countdownNormalColor: "#cdd6f4",
  countdownNormalUsesTheme: true,
  customTimes: [],
  iqama: {
    Fajr: { mode: "disabled" },
    Sunrise: { mode: "offset", minutes: 20 },
    Dhuhr: { mode: "disabled" },
    Asr: { mode: "disabled" },
    Maghrib: { mode: "offset", minutes: 5 },
    Isha: { mode: "disabled" },
    Tahajjud: { mode: "disabled" },
  },
  jumuah: {
    enabled: true,
    khutbah: { mode: "offset", minutes: 0, from: "Dhuhr" },
    iqama: { mode: "offset", minutes: 30, from: "Khutbah" },
  },
  calendarHighlights: {
    special: true,
    specialEvents: { ...DEFAULT_SPECIAL_EVENTS },
    jummah: true,
    weekly: true,
    monthly: true,
    weekdays: {},
    colors: { ...DEFAULT_HIGHLIGHT_COLORS },
  },
  newHijriMonthReminder: true,
  lastHijriMonthReminderKey: "",
  cachedSchedule: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneRule<T extends IqamaRule | JumuahRule>(rule: T): T {
  return { ...rule };
}

function mergeJumuahRule(value: unknown, fallback: JumuahRule, allowedFrom: readonly JumuahBase[]): JumuahRule {
  if (!isRecord(value)) return cloneRule(fallback);
  if (value.mode === "disabled") return { mode: "disabled" };
  if (value.mode === "fixed") return typeof value.time === "string" ? { mode: "fixed", time: value.time } : { mode: "disabled" };
  if (value.mode === "offset") {
    const minutes = typeof value.minutes === "number" && Number.isFinite(value.minutes) ? value.minutes : 0;
    const fallbackFrom: JumuahBase = fallback.mode === "offset" ? fallback.from : "Dhuhr";
    const from = typeof value.from === "string" && allowedFrom.includes(value.from as JumuahBase) ? value.from as JumuahBase : fallbackFrom;
    return { mode: "offset", minutes, from };
  }
  return { mode: "disabled" };
}

function mergeIqamaRule(value: unknown, fallback: IqamaRule): IqamaRule {
  if (!isRecord(value)) return cloneRule(fallback);
  if (value.mode === "disabled") return { mode: "disabled" };
  if (value.mode === "fixed") {
    return typeof value.time === "string" && parseTime(value.time) !== null ? { mode: "fixed", time: value.time } : { mode: "disabled" };
  }
  if (value.mode === "offset" && typeof value.minutes === "number" && Number.isFinite(value.minutes)) {
    return value.from === "Fajr" || value.from === "Tahajjud"
      ? { mode: "offset", minutes: value.minutes, from: value.from }
      : { mode: "offset", minutes: value.minutes };
  }
  return { mode: "disabled" };
}

function mergeCoordinates(value: unknown): Coordinates | null {
  if (!isRecord(value)) return null;
  const number = (item: unknown): number => typeof item === "number" ? item : typeof item === "string" && item.trim() ? Number(item) : Number.NaN;
  const coordinates = { latitude: number(value.latitude), longitude: number(value.longitude) };
  return validCoordinates(coordinates) ? coordinates : null;
}

function mergeEventRules(value: unknown): Record<string, EventNotificationRule> {
  if (!isRecord(value)) return {};
  const merged: Record<string, EventNotificationRule> = {};
  for (const [key, rule] of Object.entries(value)) {
    if (!isRecord(rule)) continue;
    merged[key] = {
      reached: rule.reached === true,
      advance: rule.advance === true,
    };
  }
  return merged;
}

function mergeHighlights(value: unknown): CalendarHighlightSettings {
  const saved = isRecord(value) ? value : {};
  const highlights: CalendarHighlightSettings = {
    ...DEFAULTS.calendarHighlights,
    ...(saved as Partial<CalendarHighlightSettings>),
    specialEvents: {
      ...DEFAULTS.calendarHighlights.specialEvents,
      ...(isRecord(saved.specialEvents) ? saved.specialEvents : {}),
    } as Record<string, boolean>,
    weekdays: {
      ...DEFAULTS.calendarHighlights.weekdays,
      ...(isRecord(saved.weekdays) ? saved.weekdays : {}),
    } as Record<string, boolean>,
    colors: {
      ...DEFAULTS.calendarHighlights.colors,
      ...(isRecord(saved.colors) ? saved.colors : {}),
    } as Record<string, string>,
  };

  const legacySpecialEvents = isRecord(saved.specialEvents) ? saved.specialEvents : undefined;
  const legacyColors = isRecord(saved.colors) ? saved.colors : undefined;
  const legacyHolyMonthEnabled = legacySpecialEvents?.["holy-month"];
  const legacyHolyMonthColor = legacyColors?.["holy-month"];
  for (const id of HOLY_MONTH_HIGHLIGHT_IDS) {
    if (legacyHolyMonthEnabled === false && legacySpecialEvents?.[id] === undefined) {
      highlights.specialEvents[id] = false;
    }
    if (typeof legacyHolyMonthColor === "string" && legacyColors?.[id] === undefined) {
      highlights.colors[id] = legacyHolyMonthColor;
    }
  }
  delete highlights.specialEvents["holy-month"];
  delete highlights.colors["holy-month"];
  return highlights;
}

function mergeJumuah(value: unknown): JumuahSettings {
  const saved = isRecord(value) ? value : {};
  return {
    enabled: typeof saved.enabled === "boolean" ? saved.enabled : DEFAULTS.jumuah.enabled,
    khutbah: mergeJumuahRule(saved.khutbah, DEFAULTS.jumuah.khutbah, ["Dhuhr", "Jumuah"]),
    iqama: mergeJumuahRule(saved.iqama, DEFAULTS.jumuah.iqama, ["Dhuhr", "Khutbah"]),
  };
}

function mergeIqama(value: unknown): Record<string, IqamaRule> {
  const merged: Record<string, IqamaRule> = {};
  for (const [name, rule] of Object.entries(DEFAULTS.iqama)) merged[name] = cloneRule(rule);
  if (isRecord(value)) {
    for (const [name, rule] of Object.entries(value)) {
      if (name === "Sunset") continue;
      merged[name] = mergeIqamaRule(rule, merged[name] ?? { mode: "disabled" });
    }
  }
  delete merged.Sunset;
  return merged;
}

function mergePrayerOffsets(value: unknown): Record<string, number> {
  const merged: Record<string, number> = { ...DEFAULTS.prayerTimeOffsets };
  if (isRecord(value)) {
    for (const [name, offset] of Object.entries(value)) {
      if (typeof offset === "number" && Number.isFinite(offset) && Number.isInteger(offset)) merged[name] = offset;
    }
  }
  return merged;
}

/** Merge saved plugin data into DEFAULTS without sharing nested mutable defaults. */
export function mergeSettings(savedValue: unknown): Settings {
  const saved = isRecord(savedValue) ? savedValue as Partial<Settings> : {};
  const { coordinates, ...rest } = { ...DEFAULTS, ...saved };
  const settings: Settings = {
    ...rest,
    coordinates: mergeCoordinates(coordinates),
    prayerTimeOffsets: mergePrayerOffsets(saved.prayerTimeOffsets),
    iqama: mergeIqama(saved.iqama),
    jumuah: mergeJumuah(saved.jumuah),
    calendarHighlights: mergeHighlights(saved.calendarHighlights),
    customTimes: Array.isArray(saved.customTimes)
      ? saved.customTimes.filter(isRecord).map(item => ({ name: String(item.name ?? ""), time: String(item.time ?? "") }))
      : [],
    notifiedTimeKeys: Array.isArray(saved.notifiedTimeKeys)
      ? saved.notifiedTimeKeys.filter((key): key is string => typeof key === "string")
      : [],
    eventNotifications: mergeEventRules(saved.eventNotifications),
    newHijriMonthReminder: saved.newHijriMonthReminder !== false,
    lastHijriMonthReminderKey: typeof saved.lastHijriMonthReminderKey === "string" ? saved.lastHijriMonthReminderKey : "",
  };
  return settings;
}
