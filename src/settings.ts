import { DEFAULT_HIGHLIGHT_COLORS, HOLY_MONTH_HIGHLIGHT_IDS, SPECIAL_HIGHLIGHT_OPTIONS } from "./islamic-events";
import { validCoordinates } from "./coordinates";
import { parseTime } from "./time";
import type {
  CalendarHighlightSettings,
  Coordinates,
  CustomTime,
  EventNotificationRule,
  IqamaRule,
  JumuahBase,
  JumuahRule,
  JumuahSettings,
  Settings,
} from "./types";

export const MIN_REFRESH_MINUTES = 5;
export const MAX_REFRESH_MINUTES = Math.floor(2_147_483_647 / 60_000);
export const MIN_IQAMA_OFFSET_MINUTES = -1440;
export const MAX_IQAMA_OFFSET_MINUTES = 1440;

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

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function integerOr(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function colorOr(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function cloneRule<T extends IqamaRule | JumuahRule>(rule: T): T {
  return { ...rule };
}

function mergeJumuahRule(value: unknown, fallback: JumuahRule, allowedFrom: readonly JumuahBase[]): JumuahRule {
  if (!isRecord(value)) return cloneRule(fallback);
  if (value.mode === "disabled") return { mode: "disabled" };
  if (value.mode === "fixed") {
    return typeof value.time === "string" && parseTime(value.time) !== null ? { mode: "fixed", time: value.time } : { mode: "disabled" };
  }
  if (value.mode === "offset") {
    const fallbackFrom: JumuahBase = fallback.mode === "offset" ? fallback.from : "Dhuhr";
    if (typeof value.minutes !== "number" || !Number.isInteger(value.minutes) || value.minutes < MIN_IQAMA_OFFSET_MINUTES || value.minutes > MAX_IQAMA_OFFSET_MINUTES) {
      return { mode: "disabled" };
    }
    const from = typeof value.from === "string" && allowedFrom.includes(value.from as JumuahBase) ? value.from as JumuahBase : fallbackFrom;
    return { mode: "offset", minutes: value.minutes, from };
  }
  return { mode: "disabled" };
}

function mergeIqamaRule(value: unknown, fallback: IqamaRule): IqamaRule {
  if (!isRecord(value)) return cloneRule(fallback);
  if (value.mode === "disabled") return { mode: "disabled" };
  if (value.mode === "fixed") {
    return typeof value.time === "string" && parseTime(value.time) !== null ? { mode: "fixed", time: value.time } : { mode: "disabled" };
  }
  if (value.mode === "offset" && typeof value.minutes === "number" && Number.isInteger(value.minutes) &&
    value.minutes >= MIN_IQAMA_OFFSET_MINUTES && value.minutes <= MAX_IQAMA_OFFSET_MINUTES) {
    return value.from === "Fajr" || value.from === "Tahajjud"
      ? { mode: "offset", minutes: value.minutes, from: value.from }
      : { mode: "offset", minutes: value.minutes };
  }
  return { mode: "disabled" };
}

function parseCoordinateNumber(item: unknown): number {
  if (typeof item === "number") return item;
  if (typeof item === "string" && item.trim()) return Number(item);
  return Number.NaN;
}

function mergeCoordinates(value: unknown): Coordinates | null {
  if (!isRecord(value)) return null;
  const coordinates = { latitude: parseCoordinateNumber(value.latitude), longitude: parseCoordinateNumber(value.longitude) };
  return validCoordinates(coordinates) ? coordinates : null;
}

function mergeEventRules(value: unknown): Record<string, EventNotificationRule> {
  const merged: Record<string, EventNotificationRule> = { ...DEFAULTS.eventNotifications };
  if (!isRecord(value)) return merged;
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
  const specialEvents: Record<string, boolean> = { ...DEFAULTS.calendarHighlights.specialEvents };
  const weekdays: Record<string, boolean> = { ...DEFAULTS.calendarHighlights.weekdays };
  const colors: Record<string, string> = { ...DEFAULTS.calendarHighlights.colors };
  const legacySpecialEvents = isRecord(saved.specialEvents) ? saved.specialEvents : undefined;
  const legacyColors = isRecord(saved.colors) ? saved.colors : undefined;
  if (legacySpecialEvents) {
    for (const [id, enabled] of Object.entries(legacySpecialEvents)) {
      if (typeof enabled === "boolean") specialEvents[id] = enabled;
    }
  }
  if (isRecord(saved.weekdays)) {
    for (const [day, enabled] of Object.entries(saved.weekdays)) {
      if (typeof enabled === "boolean") weekdays[day] = enabled;
    }
  }
  if (legacyColors) {
    for (const [id, color] of Object.entries(legacyColors)) {
      if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) colors[id] = color;
    }
  }

  const legacyHolyMonthEnabled = legacySpecialEvents?.["holy-month"];
  const legacyHolyMonthColor = legacyColors?.["holy-month"];
  for (const id of HOLY_MONTH_HIGHLIGHT_IDS) {
    if (legacyHolyMonthEnabled === false && legacySpecialEvents?.[id] === undefined) {
      specialEvents[id] = false;
    }
    if (typeof legacyHolyMonthColor === "string" && /^#[0-9a-f]{6}$/i.test(legacyHolyMonthColor) && legacyColors?.[id] === undefined) {
      colors[id] = legacyHolyMonthColor;
    }
  }
  delete specialEvents["holy-month"];
  delete colors["holy-month"];
  return {
    special: booleanOr(saved.special, DEFAULTS.calendarHighlights.special),
    specialEvents,
    jummah: booleanOr(saved.jummah, DEFAULTS.calendarHighlights.jummah),
    weekly: booleanOr(saved.weekly, DEFAULTS.calendarHighlights.weekly),
    monthly: booleanOr(saved.monthly, DEFAULTS.calendarHighlights.monthly),
    weekdays,
    colors,
  };
}

function mergeJumuah(value: unknown): JumuahSettings {
  const saved = isRecord(value) ? value : {};
  return {
    enabled: booleanOr(saved.enabled, DEFAULTS.jumuah.enabled),
    khutbah: mergeJumuahRule(saved.khutbah, DEFAULTS.jumuah.khutbah, ["Dhuhr", "Jumuah"]),
    iqama: mergeJumuahRule(saved.iqama, DEFAULTS.jumuah.iqama, ["Dhuhr", "Khutbah"]),
  };
}

function mergeIqama(value: unknown): Record<string, IqamaRule> {
  const merged: Record<string, IqamaRule> = {};
  for (const [name, rule] of Object.entries(DEFAULTS.iqama)) merged[name] = cloneRule(rule);
  if (isRecord(value)) {
    for (const [name, rule] of Object.entries(value)) {
      if (name === "Sunset" || !(name in DEFAULTS.iqama)) continue;
      merged[name] = mergeIqamaRule(rule, merged[name] ?? { mode: "disabled" });
    }
  }
  delete merged.Sunset;
  return merged;
}

function mergePrayerOffsets(value: unknown): Record<string, number> {
  const merged: Record<string, number> = { ...DEFAULTS.prayerTimeOffsets };
  if (isRecord(value)) {
    for (const name of Object.keys(merged)) {
      const offset = value[name];
      if (typeof offset === "number" && Number.isInteger(offset) && offset >= -180 && offset <= 180) merged[name] = offset;
    }
  }
  return merged;
}

function mergeCustomTimes(value: unknown): CustomTime[] {
  const merged: CustomTime[] = [...DEFAULTS.customTimes];
  if (!Array.isArray(value)) return merged;
  for (const item of value) {
    if (!isRecord(item) || typeof item.name !== "string" || typeof item.time !== "string") continue;
    merged.push({ name: item.name, time: item.time });
  }
  return merged;
}

function mergeNotifiedTimeKeys(value: unknown): string[] {
  const merged: string[] = [...DEFAULTS.notifiedTimeKeys];
  if (!Array.isArray(value)) return merged;
  for (const key of value) {
    if (typeof key === "string") merged.push(key);
  }
  return merged.slice(-200);
}

/** Merge saved plugin data into DEFAULTS without sharing nested mutable defaults. */
export function mergeSettings(savedValue: unknown): Settings {
  const saved = isRecord(savedValue) ? savedValue as Partial<Settings> : {};
  const settings: Settings = { ...DEFAULTS, ...saved };
  settings.coordinates = mergeCoordinates(saved.coordinates);
  settings.locationName = stringOr(saved.locationName, DEFAULTS.locationName);
  settings.calculationMethod = integerOr(saved.calculationMethod, 0, 23, DEFAULTS.calculationMethod);
  settings.latitudeAdjustmentMethod = integerOr(saved.latitudeAdjustmentMethod, 0, 3, DEFAULTS.latitudeAdjustmentMethod);
  settings.prayerTimeOffsets = mergePrayerOffsets(saved.prayerTimeOffsets);
  settings.hijriOffset = integerOr(saved.hijriOffset, -30, 30, DEFAULTS.hijriOffset);
  settings.hijriRollover = saved.hijriRollover === "maghrib" || saved.hijriRollover === "midnight" ? saved.hijriRollover : DEFAULTS.hijriRollover;
  settings.calendarMonthStyle = saved.calendarMonthStyle === "hijri" || saved.calendarMonthStyle === "gregorian" ? saved.calendarMonthStyle : DEFAULTS.calendarMonthStyle;
  settings.refreshMinutes = typeof saved.refreshMinutes === "number" && Number.isFinite(saved.refreshMinutes)
    ? Math.min(MAX_REFRESH_MINUTES, Math.max(MIN_REFRESH_MINUTES, Math.trunc(saved.refreshMinutes)))
    : DEFAULTS.refreshMinutes;
  settings.statusTemplate = stringOr(saved.statusTemplate, DEFAULTS.statusTemplate);
  settings.use24HourTime = booleanOr(saved.use24HourTime, DEFAULTS.use24HourTime);
  settings.statusBarVisible = booleanOr(saved.statusBarVisible, DEFAULTS.statusBarVisible);
  settings.notificationsEnabled = booleanOr(saved.notificationsEnabled, DEFAULTS.notificationsEnabled);
  settings.eventNotifications = mergeEventRules(saved.eventNotifications);
  settings.notificationSound = booleanOr(saved.notificationSound, DEFAULTS.notificationSound);
  settings.notificationVolume = integerOr(saved.notificationVolume, 0, 100, DEFAULTS.notificationVolume);
  settings.notifiedTimeKeys = mergeNotifiedTimeKeys(saved.notifiedTimeKeys);
  settings.prayerReminderMinutes = integerOr(saved.prayerReminderMinutes, 0, 1439, DEFAULTS.prayerReminderMinutes);
  settings.iqamaReminderMinutes = integerOr(saved.iqamaReminderMinutes, 0, 1439, DEFAULTS.iqamaReminderMinutes);
  settings.countdownRedMinutes = integerOr(saved.countdownRedMinutes, 1, 1440, DEFAULTS.countdownRedMinutes);
  settings.countdownNormalMinutes = integerOr(saved.countdownNormalMinutes, 1, 1440, DEFAULTS.countdownNormalMinutes);
  settings.countdownRedColor = colorOr(saved.countdownRedColor, DEFAULTS.countdownRedColor);
  settings.countdownOrangeColor = colorOr(saved.countdownOrangeColor, DEFAULTS.countdownOrangeColor);
  settings.countdownNormalColor = colorOr(saved.countdownNormalColor, DEFAULTS.countdownNormalColor);
  settings.countdownNormalUsesTheme = booleanOr(saved.countdownNormalUsesTheme, DEFAULTS.countdownNormalUsesTheme);
  settings.customTimes = mergeCustomTimes(saved.customTimes);
  settings.iqama = mergeIqama(saved.iqama);
  settings.jumuah = mergeJumuah(saved.jumuah);
  settings.calendarHighlights = mergeHighlights(saved.calendarHighlights);
  settings.newHijriMonthReminder = booleanOr(saved.newHijriMonthReminder, DEFAULTS.newHijriMonthReminder);
  settings.lastHijriMonthReminderKey = stringOr(saved.lastHijriMonthReminderKey, DEFAULTS.lastHijriMonthReminderKey);
  settings.cachedSchedule = isRecord(saved.cachedSchedule) ? saved.cachedSchedule : null;
  return settings;
}
