export interface Coordinates { latitude: number; longitude: number }

export type IqamaRule = { mode: "disabled" } | { mode: "fixed"; time: string } | { mode: "offset"; minutes: number; from?: "Fajr" | "Tahajjud" };

export type JumuahBase = "Dhuhr" | "Khutbah" | "Jumuah";

export type JumuahRule = { mode: "disabled" } | { mode: "fixed"; time: string } | { mode: "offset"; minutes: number; from: JumuahBase };
export interface JumuahSettings {

  enabled: boolean;
  khutbah: JumuahRule;
  iqama: JumuahRule;
}

export interface CalendarHighlightSettings {
  special: boolean;
  specialEvents: Record<string, boolean>;
  jummah: boolean;
  weekly: boolean;
  monthly: boolean;

  weekdays: Record<string, boolean>;

  colors: Record<string, string>;
}
export interface CustomTime { name: string; time: string }

export interface CachedSchedule {
  schedule: Schedule;
  fetchedAt: number;

  locationDate: string;
  coordinates: Coordinates;
  calculationMethod: number;

  latitudeAdjustmentMethod?: number;

  prayerTimeOffsets?: Record<string, number>;

  hijriOffset?: number;

  hijriRollover?: "maghrib" | "midnight";
}

export interface EventNotificationRule { reached: boolean; advance: boolean }

export interface Settings {
  coordinates: Coordinates | null;
  locationName: string;
  calculationMethod: number;

  latitudeAdjustmentMethod: number;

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

  newHijriMonthReminder: boolean;

  lastHijriMonthReminderKey: string;

  cachedSchedule?: CachedSchedule | null;
}

export type TimelineEvent = { name: string; time: string; kind: "prayer" | "iqama" | "custom" };

export interface Schedule {
  prayers: Array<{ name: string; time: string }>;
  hijriDate: string;
  hijriNumeric: string;
  hijriMonth: string;
  locationName: string;

  timezone?: string;

  localDate?: string;

  weekday: number;
}
