/** WGS84 coordinates in decimal degrees (north/east positive). */
export interface Coordinates { latitude: number; longitude: number }
/** Saved Iqama mode: disabled, a fixed 24-hour time, or minute offset from a base event. */
export type IqamaRule = { mode: "disabled" } | { mode: "fixed"; time: string } | { mode: "offset"; minutes: number; from?: "Fajr" | "Tahajjud" };
/** Base event for a Jumu'ah time. Khutbah and Iqama may refer to each other. */
export type JumuahBase = "Dhuhr" | "Khutbah" | "Jumuah";
/** Saved Friday time: disabled, fixed, or minute offset from Dhuhr or the other Jumu'ah time. */
export type JumuahRule = { mode: "disabled" } | { mode: "fixed"; time: string } | { mode: "offset"; minutes: number; from: JumuahBase };
export interface JumuahSettings {
  /** Show Friday Khutbah/Jumu'ah times instead of Dhuhr; users who do not attend can disable it. */
  enabled: boolean;
  khutbah: JumuahRule;
  iqama: JumuahRule;
}
/** Calendar highlight configuration: categories, individual events, weekdays, and colours. */
export interface CalendarHighlightSettings {
  special: boolean;
  specialEvents: Record<string, boolean>;
  jummah: boolean;
  weekly: boolean;
  monthly: boolean;
  /** Additional weekday highlights keyed by JavaScript weekday index, `"0"` (Sunday) through `"6"`. */
  weekdays: Record<string, boolean>;
  /** Colour per highlight ID; missing IDs fall back to the built-in palette. */
  colors: Record<string, string>;
}
export interface CustomTime { name: string; time: string }
/** Last successful schedule, restored immediately on startup then refreshed in the background. */
export interface CachedSchedule {
  schedule: Schedule;
  fetchedAt: number;
  /** Location-local Gregorian date (`D-M-YYYY`) the schedule belongs to. */
  locationDate: string;
  coordinates: Coordinates;
  calculationMethod: number;
  /** High-latitude rule used when the cache was fetched; missing means none. */
  latitudeAdjustmentMethod?: number;
}
/** Per-event notification preferences; reached-time and advance messages are independent. */
export interface EventNotificationRule { reached: boolean; advance: boolean }
/** Persisted user configuration. New persisted fields must also be added to DEFAULTS. */
export interface Settings {
  coordinates: Coordinates | null;
  locationName: string;
  calculationMethod: number;
  /** AlAdhan high-latitude rule: 0 = none, 1 = middle of the night, 2 = one-seventh, 3 = angle-based. */
  latitudeAdjustmentMethod: number;
  /** Per-prayer offsets in minutes; optional for backwards-compatible saved/test settings. */
  prayerTimeOffsets?: Record<string, number>;
  hijriOffset: number;
  hijriRollover: "maghrib" | "midnight";
  calendarMonthStyle: "hijri" | "gregorian";
  refreshMinutes: number;
  statusTemplate: string;
  use24HourTime: boolean;
  statusBarVisible: boolean;
  notificationsEnabled: boolean;
  eventNotifications: Record<string, EventNotificationRule>;
  notificationSound: boolean;
  notificationVolume: number;
  notifiedTimeKeys: string[];
  prayerReminderMinutes: number;
  iqamaReminderMinutes: number;
  countdownRedMinutes: number;
  countdownNormalMinutes: number;
  countdownRedColor: string;
  countdownOrangeColor: string;
  countdownNormalColor: string;
  countdownNormalUsesTheme: boolean;
  customTimes: CustomTime[];
  iqama: Record<string, IqamaRule>;
  jumuah: JumuahSettings;
  calendarHighlights: CalendarHighlightSettings;
  /** Ask on the first day of a new Hijri month whether to update the offset. */
  newHijriMonthReminder: boolean;
  /** Hijri month key (`YYYY-MM`) of the last reminder, so it appears once per month. */
  lastHijriMonthReminderKey: string;
  /** Optional startup cache; missing in older saved data. */
  cachedSchedule?: CachedSchedule | null;
}
/** One row in the daily timeline: a prayer, an Iqama, or a user custom time. */
export type TimelineEvent = { name: string; time: string; kind: "prayer" | "iqama" | "custom" };
/** One location/date calculation returned to the status bar, modals, and notifications. */
export interface Schedule {
  prayers: Array<{ name: string; time: string }>;
  hijriDate: string;
  hijriNumeric: string;
  hijriMonth: string;
  locationName: string;
  /** IANA timezone reported by the prayer service, used for countdowns and notifications. */
  timezone?: string;
  /** Location-local Gregorian date in `D-M-YYYY` form, used to validate the startup cache. */
  localDate?: string;
  /** JavaScript weekday of the location-local day, `0` (Sunday) through `6` (Saturday). */
  weekday: number;
}
