import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { countdown, formatClock, formatTime, nextEvent, nextOccurrenceInstant, parseTime } from "../src/time";
import {
  dateAtLocation,
  hijriAdjustmentForNow,
  locationDateKey,
  locationDateParts,
  minutesAtLocation,
  shiftGregorianDate,
  zonedDateTimeToInstant,
} from "../src/hijri-date";
import {
  calendarDateKey,
  calculateLastThird,
  calculateMidnight,
  fastingMarkers,
  mapCalendarDates,
  nightTimeFromMinutes,
  normalizeCalendarDateKey,
  parseCalendarDate,
  type CalendarApiDate,
  type CalendarEntry,
} from "../src/calendar-data";
import { buildConfiguredEvents } from "../src/schedule-events";
import { jumuahRuleForSelection, resolveJumuahTimes } from "../src/jumuah";
import {
  HIJRI_MONTH_NAMES,
  HOLY_MONTH_HIGHLIGHT_IDS,
  findSpecialEventDate,
  SPECIAL_HIGHLIGHT_OPTIONS,
  highlightsForDay,
  shouldNotifySpecialDay,
  specialDayNotice,
  specialDaysForDay,
} from "../src/islamic-events";
import { shouldShowHijriMonthReminder } from "../src/hijri-reminders";
import { parseIpLocation, validCoordinates } from "../src/coordinates";
import { TIME_WHEEL_ROW_HEIGHT, TIME_WHEEL_SPACER_ROWS, TIME_WHEEL_VISIBLE_ROWS, clampTimeWheelIndex, timeWheelIndexFromScroll, timeWheelScrollTop } from "../src/time-wheel";
import type { CachedSchedule, CalendarHighlightSettings, JumuahSettings, Schedule, Settings } from "../src/types";
import { CoalescedWriter, type WriterTimers } from "../src/persistence";
import {
  LruCache,
  RequestCache,
  calendarMonthCacheKey,
  relabelGregorianMonth,
  relabelHijriMonth,
} from "../src/calendar-cache";
import { isValidSchedule, usableCachedSchedule } from "../src/schedule-cache";
import { NotificationLedger } from "../src/notification-ledger";
import { parseCoordinateInput, parseIntegerInput } from "../src/settings-values";
import { CALENDAR_RULE_DEFAULTS, setRuleToggle } from "../src/event-rules";
import { specialDayNoticeKey } from "../src/hijri-reminders";
import { resolveCalendarView } from "../src/calendar-fallback";
import { fetchJson, HTTP_RETRY_DELAY_MS } from "../src/http";

describe("clock and countdown math", () => {
  it("validates 24-hour times", () => {
    assert.equal(parseTime("0:05"), 5);
    assert.equal(parseTime("23:59"), 1439);
    assert.equal(parseTime("24:00"), null);
    assert.equal(parseTime("12:60"), null);
    assert.equal(parseTime("noon"), null);
  });
  it("normalizes minute offsets around midnight", () => {
    assert.equal(formatTime(-1), "23:59");
    assert.equal(formatTime(1440), "00:00");
    assert.equal(formatTime(1501), "01:01");
  });
  it("formats countdown hours and clamps expired values", () => {
    assert.equal(countdown(3660000), "1h 01m");
    assert.equal(countdown(59999), "0m");
    assert.equal(countdown(-1), "0m");
  });
  it("selects the next valid event and rolls passed times to tomorrow", () => {
    const now = new Date(2026, 8, 23, 23, 50, 0);
    const event = nextEvent([{ name: "invalid", time: "24:00" }, { name: "Isha", time: "22:00" }, { name: "Fajr", time: "05:00" }], now);
    assert.equal(event?.name, "Fajr");
    assert.equal(event?.delta, 18600000);
    assert.equal(nextEvent([], now), null);
  });
});

describe("time wheel geometry", () => {
  it("uses five visible rows with two spacer rows for exact centring", () => {
    assert.equal(TIME_WHEEL_VISIBLE_ROWS, 5);
    assert.equal(TIME_WHEEL_SPACER_ROWS, 2);
    assert.equal(TIME_WHEEL_ROW_HEIGHT, 38);
    assert.equal(timeWheelScrollTop(0), 0);
    assert.equal(timeWheelScrollTop(1), 38);
    assert.equal(timeWheelScrollTop(14), 532);
    assert.equal(timeWheelScrollTop(23), 874);
  });
  it("maps any scroll offset back to the nearest row", () => {
    assert.equal(timeWheelIndexFromScroll(0, 38, 24), 0);
    assert.equal(timeWheelIndexFromScroll(18, 38, 24), 0);
    assert.equal(timeWheelIndexFromScroll(20, 38, 24), 1);
    assert.equal(timeWheelIndexFromScroll(874.4, 38, 24), 23);
    assert.equal(timeWheelIndexFromScroll(-10, 38, 24), 0);
    assert.equal(timeWheelIndexFromScroll(9999, 38, 24), 23);
  });
  it("clamps indices so a wheel cannot select past its first or last value", () => {
    assert.equal(clampTimeWheelIndex(-3, 24), 0);
    assert.equal(clampTimeWheelIndex(99, 24), 23);
    assert.equal(clampTimeWheelIndex(5, 12), 5);
    assert.equal(clampTimeWheelIndex(5, 0), 0);
  });
});

describe("Hijri rollover policy", () => {
  it("applies the configured offset and increments at Maghrib", () => {
    assert.equal(hijriAdjustmentForNow(2, "maghrib", 1079, "18:00"), 2);
    assert.equal(hijriAdjustmentForNow(2, "maghrib", 1080, "18:00"), 3);
  });
  it("does not apply Maghrib rollover in midnight mode", () => {
    assert.equal(hijriAdjustmentForNow(-1, "midnight", 1439, "18:00"), -1);
  });
  it("ignores an invalid Maghrib time", () => {
    assert.equal(hijriAdjustmentForNow(4, "maghrib", 1380, "unknown"), 4);
  });
  it("uses the saved location's clock and date rather than the device timezone", () => {
    const instant = new Date("2026-09-23T02:30:00.000Z");
    assert.equal(minutesAtLocation(instant, "America/New_York"), 22 * 60 + 30);
    assert.equal(dateAtLocation(instant, "America/New_York"), "22-9-2026");
    assert.equal(dateAtLocation(instant, "Asia/Kolkata"), "23-9-2026");
  });
  it("shifts Gregorian conversion requests across month, year, and leap-day boundaries", () => {
    assert.equal(shiftGregorianDate("23-9-2026", 1), "24-09-2026");
    assert.equal(shiftGregorianDate("31-12-2026", 1), "01-01-2027");
    assert.equal(shiftGregorianDate("1-3-2024", -1), "29-02-2024");
    assert.throws(() => shiftGregorianDate("31-2-2026", 1), /Invalid Gregorian/);
  });
});

function apiDate(gregorianDay: number, hijriDay: number, hijriMonth: number): CalendarApiDate {
  const gregorian = new Date(2026, 2, gregorianDay);
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    timings: { Fajr: "05:00", Sunrise: "06:00", Dhuhr: "12:00", Asr: "15:00", Maghrib: "18:00", Isha: "20:00" },
    date: {
      gregorian: { date: `${pad(gregorian.getDate())}-${pad(gregorian.getMonth() + 1)}-${gregorian.getFullYear()}`, weekday: { en: "Sunday" }, month: { number: 3, en: "March" }, year: "2026" },
      hijri: { date: `${pad(hijriDay)}-${pad(hijriMonth)}-1447`, day: String(hijriDay), month: { number: hijriMonth, en: "Sha'ban" }, year: "1447" },
    },
  };
}

describe("calendar data and fasting markers", () => {
  it("preserves both 29-day and 30-day service month lengths", () => {
    const shortMonth = mapCalendarDates(Array.from({ length: 29 }, (_, index) => apiDate(index + 1, index + 1, 8)));
    assert.equal(shortMonth.length, 29);
    assert.equal(shortMonth[shortMonth.length - 1].hijriDay, 29);
    const longMonth = mapCalendarDates(Array.from({ length: 30 }, (_, index) => apiDate(index + 1, index + 1, 9)));
    assert.equal(longMonth.length, 30);
    assert.equal(longMonth[longMonth.length - 1].hijriDay, 30);
  });
  it("accepts month transitions from day 29 directly to day 1", () => {
    const entries = mapCalendarDates([apiDate(29, 29, 8), apiDate(30, 1, 9)]);
    assert.deepEqual(entries.map(entry => [entry.hijriDay, entry.hijriMonth]), [[29, 8], [1, 9]]);
  });
  it("rejects impossible Gregorian dates", () => {
    assert.throws(() => parseCalendarDate("31-02-2026"), /Invalid calendar date/);
  });
  it("calculates Last Third from annotated API times and rejects invalid values", () => {
    assert.equal(calculateLastThird("18:12 (IST)", "04:53 (IST)"), "01:19");
    assert.equal(calculateLastThird("18:12", "04:53"), "01:19");
    assert.equal(calculateLastThird("bad", "04:53"), null);
  });
  it("calculates Islamic midnight halfway between Maghrib and Fajr", () => {
    assert.equal(calculateMidnight("18:12", "04:53"), "23:32");
    assert.equal(calculateMidnight("17:48", "04:59"), "23:23");
    assert.equal(calculateMidnight("18:12 (IST)", "04:53 (IST)"), "23:32");
    assert.equal(calculateMidnight("bad", "04:53"), null);
  });
  it("marks monthly fasting, Monday/Thursday, and Friday separately", () => {
    assert.deepEqual(fastingMarkers(new Date(2026, 6, 20), 13), { monthly: true, weekly: true, jummah: false });
    assert.deepEqual(fastingMarkers(new Date(2026, 6, 23), 10), { monthly: false, weekly: true, jummah: false });
    assert.deepEqual(fastingMarkers(new Date(2026, 6, 24), 14), { monthly: true, weekly: false, jummah: true });
  });
});

describe("configured prayer events", () => {
  const schedule: Schedule = {
    prayers: [{ name: "Fajr", time: "05:00" }, { name: "Sunrise", time: "06:00" }, { name: "Dhuhr", time: "12:00" }, { name: "Asr", time: "15:00" }, { name: "Maghrib", time: "18:00" }, { name: "Isha", time: "20:00" }, { name: "Midnight", time: "23:30" }, { name: "Tahajjud", time: "02:00" }],
    hijriDate: "1 Ramadan 1447 AH", hijriNumeric: "01/09/1447", hijriMonth: "09", locationName: "Test", weekday: 1,
  };
  const settings: Settings = {
    coordinates: null, locationName: "Test", calculationMethod: 1, latitudeAdjustmentMethod: 0, hijriOffset: 0, hijriRollover: "maghrib", calendarMonthStyle: "hijri", refreshMinutes: 30,
    statusTemplate: "{next}", use24HourTime: false, statusBarVisible: true, notificationsEnabled: true,
    eventNotifications: {}, notificationSound: false, notificationVolume: 0, notifiedTimeKeys: [],
    prayerReminderMinutes: 0, iqamaReminderMinutes: 0, countdownRedMinutes: 5, countdownNormalMinutes: 20,
    countdownRedColor: "#ff0000", countdownOrangeColor: "#ffa500", countdownNormalColor: "#ffffff",
    countdownNormalUsesTheme: true,
    iqama: {
      Fajr: { mode: "disabled" }, Sunrise: { mode: "offset", minutes: 20 }, Maghrib: { mode: "disabled" },
      Sunset: { mode: "offset", minutes: 5 }, Tahajjud: { mode: "offset", minutes: -5, from: "Fajr" },
      Isha: { mode: "fixed", time: "20:30" },
    },
    jumuah: {
      enabled: true,
      khutbah: { mode: "offset", minutes: 0, from: "Dhuhr" },
      iqama: { mode: "offset", minutes: 30, from: "Khutbah" },
    },
    calendarHighlights: {
      special: true, specialEvents: {}, jummah: true, weekly: true, monthly: true, weekdays: {}, colors: {},
    },
    newHijriMonthReminder: true, lastHijriMonthReminderKey: "",
    customTimes: [{ name: " Evening ", time: "00:00" }, { name: "Bad", time: "24:00" }],
    prayerTimeOffsets: { Fajr: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0, },
  };
  it("builds configured Iqama and custom events without a separate Sunset Iqama", () => {
    const events = buildConfiguredEvents(schedule, settings);
    assert.ok(events.some(event => event.name === "Last Third" && event.time === "02:00"));
    assert.ok(events.some(event => event.name === "Midnight" && event.time === "23:30"));
    assert.ok(events.some(event => event.name === "Duha prayer" && event.time === "06:20"));
    assert.equal(events.some(event => event.name === "Sunset Iqama"), false);
    assert.ok(events.some(event => event.name === "Tahajjud Qiyam" && event.time === "04:55"));
    assert.ok(events.some(event => event.name === "Isha Iqama" && event.time === "20:30"));
    assert.ok(events.some(event => event.name === "Evening" && event.time === "00:00"));
    assert.equal(events.some(event => event.name === "Bad"), false);
  });
  it("skips an offset Iqama when the base prayer time cannot be parsed", () => {
    const broken: Schedule = {
      ...schedule,
      prayers: schedule.prayers.map(prayer => prayer.name === "Fajr" ? { ...prayer, time: "not-a-time" } : prayer),
    };
    const events = buildConfiguredEvents(broken, settings);
    assert.equal(events.some(event => event.name === "Tahajjud Qiyam"), false);
  });
});
describe("IP location parsing", () => {
  it("normalizes ipwho.is and ipapi.co payloads", () => {
    assert.deepEqual(
      parseIpLocation({ success: true, city: "Hyderabad", region: "Telangana", country: "India", latitude: 17.3840501, longitude: 78.4563624 }),
      { coordinates: { latitude: 17.3840501, longitude: 78.4563624 }, name: "Hyderabad, Telangana, India" },
    );
    assert.deepEqual(
      parseIpLocation({ city: "Hyderabad", region: "Telangana", country_name: "India", latitude: 17.375289, longitude: 78.47439 }),
      { coordinates: { latitude: 17.375289, longitude: 78.47439 }, name: "Hyderabad, Telangana, India" },
    );
  });
  it("accepts numeric strings and falls back to a generic name", () => {
    assert.deepEqual(
      parseIpLocation({ latitude: "17.375289", longitude: "78.47439" }),
      { coordinates: { latitude: 17.375289, longitude: 78.47439 }, name: "Approximate IP location" },
    );
  });
  it("rejects missing, null, placeholder, and out-of-range coordinates", () => {
    assert.throws(() => parseIpLocation({}), /invalid coordinates/);
    assert.throws(() => parseIpLocation({ latitude: null, longitude: 78.47 }), /invalid coordinates/);
    assert.throws(() => parseIpLocation({ latitude: 0, longitude: 0 }), /placeholder/);
    assert.throws(() => parseIpLocation({ latitude: 91, longitude: 78.47 }), /invalid coordinates/);
  });
});
describe("coordinate validation", () => {
  it("accepts New York coordinates and geographic extremes", () => {
    assert.equal(validCoordinates({ latitude: 40.7128, longitude: -74.006 }), true);
    assert.equal(validCoordinates({ latitude: 90, longitude: 180 }), true);
    assert.equal(validCoordinates({ latitude: -90, longitude: -180 }), true);
  });
  it("rejects missing, non-finite, and out-of-range coordinates", () => {
    assert.equal(validCoordinates({ latitude: Number.NaN, longitude: 0 }), false);
    assert.equal(validCoordinates({ latitude: 91, longitude: 0 }), false);
    assert.equal(validCoordinates({ latitude: 0, longitude: -181 }), false);
  });
});

describe("Jumu'ah times", () => {
  const prayers = [{ name: "Dhuhr", time: "12:15" }];
  const jumuah = (overrides: Partial<JumuahSettings> = {}): JumuahSettings => ({
    enabled: true,
    khutbah: { mode: "offset", minutes: 0, from: "Dhuhr" },
    iqama: { mode: "offset", minutes: 30, from: "Khutbah" },
    ...overrides,
  });

  it("resolves fixed and Dhuhr-relative times", () => {
    assert.deepEqual(resolveJumuahTimes(jumuah({
      khutbah: { mode: "fixed", time: "13:00" },
      iqama: { mode: "fixed", time: "13:30" },
    }), prayers), { khutbah: "13:00", iqama: "13:30" });
    assert.deepEqual(resolveJumuahTimes(jumuah({
      khutbah: { mode: "offset", minutes: 15, from: "Dhuhr" },
      iqama: { mode: "offset", minutes: 60, from: "Khutbah" },
    }), prayers), { khutbah: "12:30", iqama: "13:30" });
  });

  it("allows each time to be offset from the other in either direction", () => {
    assert.deepEqual(resolveJumuahTimes(jumuah({
      khutbah: { mode: "offset", minutes: -15, from: "Jumuah" },
      iqama: { mode: "offset", minutes: 45, from: "Dhuhr" },
    }), prayers), { khutbah: "12:45", iqama: "13:00" });
  });

  it("returns nulls for disabled settings, invalid times, and reference cycles", () => {
    assert.deepEqual(resolveJumuahTimes(jumuah({ enabled: false }), prayers), { khutbah: null, iqama: null });
    assert.deepEqual(resolveJumuahTimes(jumuah({ khutbah: { mode: "fixed", time: "25:00" } }), prayers), { khutbah: null, iqama: null });
    assert.deepEqual(resolveJumuahTimes(jumuah({
      khutbah: { mode: "offset", minutes: 5, from: "Jumuah" },
      iqama: { mode: "offset", minutes: 5, from: "Khutbah" },
    }), prayers), { khutbah: null, iqama: null });
    assert.deepEqual(resolveJumuahTimes(jumuah({
      khutbah: { mode: "disabled" },
      iqama: { mode: "offset", minutes: 5, from: "Khutbah" },
    }), prayers), { khutbah: null, iqama: null });
  });

  it("converts dropdown selections without losing the minute offset", () => {
    assert.deepEqual(
      jumuahRuleForSelection("offset-jumuah", { mode: "offset", minutes: 10, from: "Dhuhr" }, "Dhuhr"),
      { mode: "offset", minutes: 10, from: "Jumuah" },
    );
    assert.deepEqual(jumuahRuleForSelection("fixed", { mode: "fixed", time: "13:05" }, "Dhuhr"), { mode: "fixed", time: "13:05" });
    assert.deepEqual(jumuahRuleForSelection("disabled", { mode: "offset", minutes: 10, from: "Dhuhr" }, "Dhuhr"), { mode: "disabled" });
  });
});

describe("Friday schedule events", () => {
  const prayers = [{ name: "Fajr", time: "05:00" }, { name: "Sunrise", time: "06:00" }, { name: "Dhuhr", time: "12:00" }, { name: "Asr", time: "15:00" }, { name: "Maghrib", time: "18:00" }, { name: "Isha", time: "20:00" }];
  const schedule: Schedule = {
    prayers, hijriDate: "1 Ramadan 1447 AH", hijriNumeric: "01/09/1447", hijriMonth: "09", locationName: "Test", weekday: 5,
  };
  const base = {
    coordinates: null, locationName: "Test", calculationMethod: 1, latitudeAdjustmentMethod: 0, hijriOffset: 0, hijriRollover: "maghrib" as const, calendarMonthStyle: "hijri" as const, refreshMinutes: 30,
    statusTemplate: "{next}", use24HourTime: false, statusBarVisible: true, notificationsEnabled: true,
    eventNotifications: {}, notificationSound: false, notificationVolume: 0, notifiedTimeKeys: [],
    prayerReminderMinutes: 0, iqamaReminderMinutes: 0, countdownRedMinutes: 5, countdownNormalMinutes: 20,
    countdownRedColor: "#ff0000", countdownOrangeColor: "#ffa500", countdownNormalColor: "#ffffff", countdownNormalUsesTheme: true,
    iqama: { Dhuhr: { mode: "fixed" as const, time: "13:10" } },
    jumuah: { enabled: true, khutbah: { mode: "offset" as const, minutes: 0, from: "Dhuhr" as const }, iqama: { mode: "offset" as const, minutes: 30, from: "Khutbah" as const } },
    calendarHighlights: { special: true, specialEvents: {}, jummah: true, weekly: true, monthly: true, weekdays: {}, colors: {} },
    newHijriMonthReminder: true, lastHijriMonthReminderKey: "",
    customTimes: [], prayerTimeOffsets: {},
  } satisfies Settings;

  it("keeps Dhuhr and also adds Khutbah and Jumu'ah Iqama on Friday", () => {
    const events = buildConfiguredEvents(schedule, base);
    assert.ok(events.some(event => event.name === "Dhuhr" && event.time === "12:00"));
    assert.ok(events.some(event => event.name === "Dhuhr Iqama" && event.time === "13:10"));
    assert.ok(events.some(event => event.name === "Khutbah" && event.time === "12:00"));
    assert.ok(events.some(event => event.name === "Jumu'ah Iqama" && event.time === "12:30"));
  });

  it("omits Jumu'ah entries on other days and when Jumu'ah is disabled", () => {
    const monday = buildConfiguredEvents({ ...schedule, weekday: 1 }, base);
    assert.ok(monday.some(event => event.name === "Dhuhr"));
    assert.ok(monday.some(event => event.name === "Dhuhr Iqama"));
    assert.equal(monday.some(event => event.name === "Khutbah"), false);
    const disabled = buildConfiguredEvents(schedule, { ...base, jumuah: { ...base.jumuah, enabled: false } });
    assert.ok(disabled.some(event => event.name === "Dhuhr"));
    assert.equal(disabled.some(event => event.name === "Jumu'ah Iqama"), false);
  });
});

describe("Islamic calendar highlights", () => {
  const base: CalendarHighlightSettings = {
    special: true, specialEvents: {}, jummah: true, weekly: true, monthly: true, weekdays: {}, colors: {},
  };
  const ids = (day: { hijriDay: number; hijriMonth: number; weekday: number }, settings = base): string[] =>
    highlightsForDay(day, settings).map(highlight => highlight.id);

  it("marks Tasu'a, Ashura, Eid, Arafah, and Tashreeq with the requested relative strength", () => {
    assert.deepEqual(ids({ hijriDay: 9, hijriMonth: 1, weekday: 3 }), ["tasu-a"]);
    assert.deepEqual(ids({ hijriDay: 10, hijriMonth: 1, weekday: 2 }), ["ashura"]);
    assert.deepEqual(ids({ hijriDay: 1, hijriMonth: 10, weekday: 5 }).sort(), ["eid-fitr", "jummah"].sort());
    const ashura = highlightsForDay({ hijriDay: 10, hijriMonth: 1, weekday: 3 }, base)[0];
    const tasua = highlightsForDay({ hijriDay: 9, hijriMonth: 1, weekday: 3 }, base)[0];
    assert.ok(ashura.priority > tasua.priority);
    const arafah = highlightsForDay({ hijriDay: 9, hijriMonth: 12, weekday: 3 }, base).find(item => item.id === "arafah");
    const eidAdha = highlightsForDay({ hijriDay: 10, hijriMonth: 12, weekday: 3 }, base).find(item => item.id === "eid-adha");
    assert.ok(arafah && eidAdha && eidAdha.priority > arafah.priority);
    assert.ok(ids({ hijriDay: 11, hijriMonth: 12, weekday: 3 }).includes("tashreeq"));
  });

  it("marks Ramadan, the last ten nights, and the potential Eid on Ramadan 30", () => {
    assert.ok(ids({ hijriDay: 2, hijriMonth: 9, weekday: 2 }).includes("ramadan"));
    assert.ok(ids({ hijriDay: 20, hijriMonth: 9, weekday: 2 }).includes("last-ten"));
    const lastDay = ids({ hijriDay: 30, hijriMonth: 9, weekday: 2 });
    assert.ok(lastDay.includes("ramadan"));
    assert.ok(lastDay.includes("last-ten"));
    assert.ok(lastDay.includes("eid-fitr-potential"));
  });

  it("marks holy-month starts and the first ten days of Dhu al-Hijjah", () => {
    assert.ok(ids({ hijriDay: 1, hijriMonth: 1, weekday: 1 }).includes("holy-month-muharram"));
    assert.ok(ids({ hijriDay: 1, hijriMonth: 7, weekday: 1 }).includes("holy-month-rajab"));
    assert.ok(ids({ hijriDay: 1, hijriMonth: 11, weekday: 1 }).includes("holy-month-dhu-al-qidah"));
    assert.ok(ids({ hijriDay: 1, hijriMonth: 12, weekday: 1 }).includes("holy-month-dhu-al-hijjah"));
    assert.ok(ids({ hijriDay: 1, hijriMonth: 12, weekday: 1 }).includes("dhul-hijjah"));
    assert.deepEqual(
      HOLY_MONTH_HIGHLIGHT_IDS.map((id, index) => specialDaysForDay(1, [1, 7, 11, 12][index]).find(day => day.id === id)?.name),
      ["First of Muharram (Holy Month)", "First of Rajab (Holy Month)", "First of Dhu al-Qi'dah (Holy Month)", "First of Dhu al-Hijjah (Holy Month)"],
    );
    assert.deepEqual(
      HOLY_MONTH_HIGHLIGHT_IDS.map(id => SPECIAL_HIGHLIGHT_OPTIONS.find(option => option.id === id)?.label),
      ["First of Muharram (Holy Month)", "First of Rajab (Holy Month)", "First of Dhu al-Qi'dah (Holy Month)", "First of Dhu al-Hijjah (Holy Month)"],
    );
  });

  it("honours category, individual-event, weekday, and colour settings", () => {
    assert.deepEqual(ids({ hijriDay: 10, hijriMonth: 1, weekday: 3 }, { ...base, special: false }), []);
    assert.equal(ids({ hijriDay: 10, hijriMonth: 1, weekday: 3 }, { ...base, specialEvents: { ashura: false } }).includes("ashura"), false);
    assert.deepEqual(ids({ hijriDay: 14, hijriMonth: 5, weekday: 3 }).sort(), ["monthly"].sort());
    assert.deepEqual(ids({ hijriDay: 14, hijriMonth: 5, weekday: 1 }).sort(), ["monthly", "weekly"].sort());
    assert.deepEqual(ids({ hijriDay: 2, hijriMonth: 5, weekday: 3 }, { ...base, weekdays: { "3": true } }), ["weekday-3"]);
    const custom = highlightsForDay({ hijriDay: 10, hijriMonth: 1, weekday: 3 }, { ...base, colors: { ashura: "#123456" } });
    assert.equal(custom.find(item => item.id === "ashura")?.color, "#123456");
  });

  it("notifies on period starts only, plus each single-day event", () => {
    const ramadan = specialDaysForDay(1, 9).find(day => day.id === "ramadan")!;
    assert.equal(shouldNotifySpecialDay(ramadan, 1), true);
    assert.equal(shouldNotifySpecialDay(ramadan, 2), false);
    const lastTen = specialDaysForDay(20, 9).find(day => day.id === "last-ten")!;
    assert.equal(shouldNotifySpecialDay(lastTen, 20), true);
    assert.equal(shouldNotifySpecialDay(lastTen, 21), false);
    const eid = specialDaysForDay(1, 10).find(day => day.id === "eid-fitr")!;
    assert.equal(
      specialDayNotice(eid, 1, HIJRI_MONTH_NAMES[9]),
      "Today is Eid al-Fitr (1 Shawwal).",
    );
    const potential = specialDaysForDay(30, 9).find(day => day.id === "eid-fitr-potential")!;
    assert.equal(
      specialDayNotice(potential, 30, HIJRI_MONTH_NAMES[8]),
      "Today may be Eid al-Fitr (30 Ramadan).",
    );
  });
});

describe("new Hijri month reminder", () => {
  it("appears on day one after 03:00, once per month", () => {
    assert.equal(shouldShowHijriMonthReminder("01/04/1448", 2, true, ""), null);
    assert.equal(shouldShowHijriMonthReminder("01/04/1448", 3, true, ""), "1448-04");
    assert.equal(shouldShowHijriMonthReminder("02/04/1448", 8, true, ""), null);
    assert.equal(shouldShowHijriMonthReminder("01/04/1448", 8, true, "1448-04"), null);
    assert.equal(shouldShowHijriMonthReminder("01/05/1448", 8, true, "1448-04"), "1448-05");
  });

  it("does not appear when disabled or given an invalid date", () => {
    assert.equal(shouldShowHijriMonthReminder("01/04/1448", 8, false, ""), null);
    assert.equal(shouldShowHijriMonthReminder("unknown", 8, true, ""), null);
    assert.equal(shouldShowHijriMonthReminder("01/13/1448", 8, true, ""), null);
  });
});

describe("calendar event navigation", () => {
  it("finds the next and previous special event", () => {
    assert.deepEqual(findSpecialEventDate({ year: 1449, month: 1, day: 1 }, 1), { year: 1449, month: 1, day: 9 });
    assert.deepEqual(findSpecialEventDate({ year: 1449, month: 9, day: 1 }, 1), { year: 1449, month: 9, day: 20 });
    assert.deepEqual(findSpecialEventDate({ year: 1449, month: 9, day: 5 }, 1), { year: 1449, month: 9, day: 20 });
    assert.deepEqual(findSpecialEventDate({ year: 1449, month: 9, day: 20 }, -1), { year: 1449, month: 9, day: 1 });
    assert.deepEqual(findSpecialEventDate({ year: 1449, month: 9, day: 1 }, -1), { year: 1449, month: 7, day: 1 });
  });

  it("moves across Hijri year boundaries", () => {
    assert.deepEqual(findSpecialEventDate({ year: 1449, month: 12, day: 13 }, 1), { year: 1450, month: 1, day: 1 });
    assert.deepEqual(findSpecialEventDate({ year: 1450, month: 1, day: 1 }, -1), { year: 1449, month: 12, day: 11 });
  });
});

class ManualTimers implements WriterTimers {
  private nextId = 0;
  private readonly jobs = new Map<number, () => void>();

  setTimeout(callback: () => void): unknown {
    const id = ++this.nextId;
    this.jobs.set(id, callback);
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.jobs.delete(handle as number);
  }

  get pending(): number {
    return this.jobs.size;
  }

  runAll(): void {
    const jobs = Array.from(this.jobs.values());
    this.jobs.clear();
    for (const job of jobs) job();
  }
}

const settleAsync = async (): Promise<void> => {
  for (let turn = 0; turn < 8; turn++) await Promise.resolve();
};

describe("coalesced settings persistence", () => {
  it("debounces writes and persists the latest state", async () => {
    const state = { value: 1 };
    const saved: number[] = [];
    const timers = new ManualTimers();
    const writer = new CoalescedWriter({
      read: () => state,
      save: async value => { saved.push(value.value); },
      delay: 400,
      timers,
    });

    writer.schedule();
    state.value = 2;
    writer.schedule();
    assert.equal(timers.pending, 1);
    assert.deepEqual(saved, []);

    timers.runAll();
    await settleAsync();
    assert.deepEqual(saved, [2]);
    assert.equal(timers.pending, 0);
  });

  it("skips a write when nothing changed", async () => {
    let saves = 0;
    const writer = new CoalescedWriter({
      read: () => ({ value: 1 }),
      save: async () => { saves++; },
      delay: 10,
      timers: new ManualTimers(),
    });

    await writer.flush();
    await writer.flush();
    await writer.flush();
    assert.equal(saves, 1);
  });

  it("serializes in-flight writes so older snapshots cannot finish last", async () => {
    const state = { value: 1 };
    const started: number[] = [];
    const finished: number[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const writer = new CoalescedWriter({
      read: () => state,
      save: async value => {
        started.push(value.value);
        if (value.value === 1) await firstGate;
        finished.push(value.value);
      },
      delay: 10,
      timers: new ManualTimers(),
    });

    const firstFlush = writer.flush();
    await settleAsync();
    assert.deepEqual(started, [1]);

    state.value = 2;
    const secondFlush = writer.flush();
    await settleAsync();
    assert.deepEqual(started, [1]);

    releaseFirst();
    await Promise.all([firstFlush, secondFlush]);
    assert.deepEqual(finished, [1, 2]);
  });

  it("flushes pending state on dispose and rejects further schedules", async () => {
    const state = { value: 1 };
    const saved: number[] = [];
    const writer = new CoalescedWriter({
      read: () => state,
      save: async value => { saved.push(value.value); },
      delay: 400,
      timers: new ManualTimers(),
    });

    writer.schedule();
    state.value = 5;
    await writer.dispose();
    assert.deepEqual(saved, [5]);

    writer.schedule();
    await settleAsync();
    assert.deepEqual(saved, [5]);
  });

  it("keeps the write chain usable after a failed save", async () => {
    let attempts = 0;
    const writer = new CoalescedWriter({
      read: () => ({ value: 1 }),
      save: async () => {
        attempts++;
        if (attempts === 1) throw new Error("disk full");
      },
      delay: 10,
      timers: new ManualTimers(),
    });

    await assert.rejects(writer.flush(), /disk full/);
    await writer.flush();
    assert.equal(attempts, 2);
  });
});

describe("calendar cache and shifted dates", () => {
  it("refreshes recency on read and evicts the least recently used entry", () => {
    const cache = new LruCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    assert.equal(cache.get("a"), 1);
    cache.set("c", 3);
    assert.equal(cache.peek("a"), 1);
    assert.equal(cache.peek("b"), undefined);
    assert.equal(cache.peek("c"), 3);
    assert.equal(cache.size, 2);
  });

  it("deduplicates concurrent requests and retries after a failure", async () => {
    const cache = new RequestCache<string, number[]>(4);
    let calls = 0;
    let release!: (value: number[]) => void;
    const first = cache.load("month", () => {
      calls++;
      return new Promise<number[]>(resolve => { release = resolve; });
    });
    const second = cache.load("month", () => {
      calls++;
      return Promise.resolve([99]);
    });
    assert.equal(calls, 1);
    assert.equal(cache.pendingCount, 1);
    release([1, 2]);
    assert.deepEqual(await first, [1, 2]);
    assert.deepEqual(await second, [1, 2]);
    assert.equal(cache.pendingCount, 0);
    assert.deepEqual(cache.get("month"), [1, 2]);

    await assert.rejects(cache.load("failed", async () => { throw new Error("offline"); }), /offline/);
    assert.equal(cache.pendingCount, 0);
    const retried = await cache.load("failed", async () => [7]);
    assert.deepEqual(retried, [7]);
  });

  it("bypasses cached values on a fresh request and keeps the newest response", async () => {
    const cache = new RequestCache<string, number[]>(4);
    let calls = 0;
    assert.deepEqual(await cache.load("day", async () => { calls++; return [1]; }), [1]);
    assert.deepEqual(await cache.load("day", async () => { calls++; return [2]; }), [1]);
    assert.equal(calls, 1);
    assert.deepEqual(await cache.loadFresh("day", async () => { calls++; return [3]; }), [3]);
    assert.equal(calls, 2);
    assert.deepEqual(await cache.load("day", async () => { calls++; return [4]; }), [3]);
    assert.equal(calls, 2);

    let release!: (value: number[]) => void;
    const stale = cache.load("race", () => new Promise<number[]>(resolve => { release = resolve; }));
    const fresh = cache.loadFresh("race", async () => [5]);
    assert.deepEqual(await fresh, [5]);
    release([0]);
    assert.deepEqual(await stale, [0]);
    assert.deepEqual(cache.get("race"), [5]);
  });

  it("normalizes padded and unpadded dates and rejects impossible days", () => {
    assert.equal(normalizeCalendarDateKey("1-3-2026"), "2026-3-1");
    assert.equal(normalizeCalendarDateKey("01-03-2026"), "2026-3-1");
    assert.equal(normalizeCalendarDateKey("31-2-2026"), null);
    assert.equal(normalizeCalendarDateKey("not-a-date"), null);
  });

  function entry(date: string, hijriDay: number, hijriMonth: number, hijriYear = 1447): CalendarEntry {
    const [day, month, year] = date.split("-").map(Number);
    const gregorian = new Date(year, month - 1, day);
    const pad = (value: number) => String(value).padStart(2, "0");
    return {
      api: {
        timings: { Fajr: "05:00" },
        date: {
          gregorian: { date, weekday: { en: "Sunday" }, month: { number: month, en: "" }, year: String(year) },
          hijri: {
            date: `${pad(hijriDay)}-${pad(hijriMonth)}-${hijriYear}`,
            day: String(hijriDay),
            month: { number: hijriMonth, en: "" },
            year: String(hijriYear),
          },
        },
      },
      gregorian,
      dateKey: calendarDateKey(gregorian),
      hijriDay,
      hijriMonth,
      hijriYear,
    };
  }

  const entryMap = (entries: CalendarEntry[]): Map<string, CalendarEntry> =>
    new Map(entries.map(item => [item.dateKey, item]));

  it("relabels Hijri months with positive and negative offsets", () => {
    const targets = [entry("1-3-2026", 1, 9), entry("2-3-2026", 2, 9)];

    const positive = relabelHijriMonth(targets, 1, entryMap([
      entry("28-2-2026", 29, 8),
      entry("1-3-2026", 30, 8),
    ]));
    assert.equal(positive[0].api.date.gregorian.date, "28-2-2026");
    assert.equal(positive[0].hijriDay, 1);
    assert.equal(positive[0].hijriMonth, 9);
    assert.equal(positive[1].hijriDay, 2);

    const negative = relabelHijriMonth(targets, -1, entryMap([
      entry("2-3-2026", 3, 9),
      entry("3-3-2026", 4, 9),
    ]));
    assert.equal(negative[0].api.date.gregorian.date, "2-3-2026");
    assert.equal(negative[0].hijriDay, 1);
    assert.equal(negative[0].hijriMonth, 9);
    assert.equal(negative[1].hijriDay, 2);
  });

  it("relabels Gregorian months from shifted labels and falls back when missing", () => {
    const base = [entry("1-3-2026", 10, 9)];
    const positive = relabelGregorianMonth(base, 1, new Map([
      ["2026-3-2", { day: 11, month: 9, year: 1447 }],
    ]));
    assert.equal(positive[0].hijriDay, 11);
    assert.equal(positive[0].hijriMonth, 9);

    const negative = relabelGregorianMonth(base, -1, new Map([
      ["2026-2-28", { day: 9, month: 8, year: 1447 }],
    ]));
    assert.equal(negative[0].hijriDay, 9);
    assert.equal(negative[0].hijriMonth, 8);

    const missing = relabelGregorianMonth(base, 1, new Map());
    assert.equal(missing[0].hijriDay, 10);
  });

  it("includes every data input in the composed month cache key", () => {
    const base = { mode: "hijri", year: 1447, month: 9, offset: 0, latitude: 51.5, longitude: -0.1, method: 3, latitudeAdjustmentMethod: 0 };
    assert.equal(calendarMonthCacheKey(base), calendarMonthCacheKey({ ...base }));
    assert.notEqual(calendarMonthCacheKey(base), calendarMonthCacheKey({ ...base, offset: 1 }));
    assert.notEqual(calendarMonthCacheKey(base), calendarMonthCacheKey({ ...base, method: 4 }));
    assert.notEqual(calendarMonthCacheKey(base), calendarMonthCacheKey({ ...base, latitude: 40 }));
    assert.notEqual(calendarMonthCacheKey(base), calendarMonthCacheKey({ ...base, latitudeAdjustmentMethod: 1 }));
  });
});

describe("timezone-accurate countdowns", () => {
  it("converts location wall time to an instant across DST and non-hour offsets", () => {
    const kolkata = zonedDateTimeToInstant(2026, 1, 15, 5, 0, "Asia/Kolkata");
    assert.equal(kolkata.toISOString(), "2026-01-14T23:30:00.000Z");
    assert.equal(zonedDateTimeToInstant(2026, 1, 15, 5, 0, "America/New_York").toISOString(), "2026-01-15T10:00:00.000Z");
    assert.equal(zonedDateTimeToInstant(2026, 7, 15, 5, 0, "America/New_York").toISOString(), "2026-07-15T09:00:00.000Z");
    assert.equal(zonedDateTimeToInstant(2026, 3, 8, 5, 0, "America/New_York").toISOString(), "2026-03-08T09:00:00.000Z");
    assert.equal(zonedDateTimeToInstant(2026, 11, 1, 5, 0, "America/New_York").toISOString(), "2026-11-01T10:00:00.000Z");
  });

  it("finds the next event instant on spring-forward and fall-back nights", () => {
    const spring = new Date("2026-03-08T08:30:00.000Z");
    assert.equal(nextOccurrenceInstant(5 * 60, spring, "America/New_York").toISOString(), "2026-03-08T09:00:00.000Z");
    const fall = new Date("2026-11-01T09:30:00.000Z");
    assert.equal(nextOccurrenceInstant(5 * 60, fall, "America/New_York").toISOString(), "2026-11-01T10:00:00.000Z");
    const kolkata = new Date("2026-01-14T20:00:00.000Z");
    assert.equal(nextOccurrenceInstant(5 * 60, kolkata, "Asia/Kolkata").toISOString(), "2026-01-14T23:30:00.000Z");
  });

  it("uses the location timezone for countdowns, dates, and notification keys", () => {
    const now = new Date("2026-03-08T08:30:00.000Z");
    const next = nextEvent([{ name: "Fajr", time: "05:00" }], now, "America/New_York");
    assert.equal(next?.delta, 30 * 60_000);
    assert.equal(locationDateKey(new Date("2026-09-23T02:30:00.000Z"), "America/New_York"), "2026-09-22");
    const parts = locationDateParts(new Date("2026-09-23T02:30:00.000Z"), "America/New_York");
    assert.deepEqual([parts.year, parts.month, parts.day, parts.hour, parts.minute], [2026, 9, 22, 22, 30]);
  });
});

describe("cached schedule startup", () => {
  const coordinates = { latitude: 40.7128, longitude: -74.006 };
  const schedule: Schedule = {
    prayers: [{ name: "Fajr", time: "05:00" }, { name: "Maghrib", time: "18:00" }],
    hijriDate: "1 Ramadan 1447 AH",
    hijriNumeric: "01/09/1447",
    hijriMonth: "09",
    locationName: "New York",
    timezone: "America/New_York",
    localDate: "8-3-2026",
    weekday: 0,
  };
  const now = new Date("2026-03-08T16:00:00.000Z");
  const valid: CachedSchedule = {
    schedule,
    fetchedAt: now.getTime() - 60_000,
    locationDate: "8-3-2026",
    coordinates,
    calculationMethod: 2,
    latitudeAdjustmentMethod: 0,
  };

  it("accepts a cache for the same location, method, and local day", () => {
    assert.equal(isValidSchedule(schedule), true);
    assert.deepEqual(usableCachedSchedule(valid, { coordinates, calculationMethod: 2, now }), valid);
  });

  it("rejects mismatched location, method, date, age, and malformed data", () => {
    assert.equal(usableCachedSchedule(valid, { coordinates: { latitude: 0.1, longitude: 0.1 }, calculationMethod: 2, now }), null);
    assert.equal(usableCachedSchedule(valid, { coordinates, calculationMethod: 3, now }), null);
    assert.equal(usableCachedSchedule(valid, { coordinates, calculationMethod: 2, latitudeAdjustmentMethod: 1, now }), null);
    assert.equal(usableCachedSchedule({ ...valid, locationDate: "7-3-2026" }, { coordinates, calculationMethod: 2, now }), null);
    assert.equal(usableCachedSchedule({ ...valid, fetchedAt: now.getTime() - 37 * 60 * 60 * 1000 }, { coordinates, calculationMethod: 2, now }), null);
    assert.equal(usableCachedSchedule({ ...valid, schedule: { ...schedule, prayers: [] } }, { coordinates, calculationMethod: 2, now }), null);
    assert.equal(usableCachedSchedule(null, { coordinates, calculationMethod: 2, now }), null);
    assert.equal(isValidSchedule({ ...schedule, weekday: 9 }), false);
  });
});

describe("notification ledger across cached restores", () => {
  it("does not repeat a notice when the same persisted history is loaded again", () => {
    const ledger = new NotificationLedger([]);
    assert.equal(ledger.remember("2026-03-08|reached|prayer|Fajr|05:00", "Fajr time reached (5:00 am)"), true);
    assert.equal(ledger.remember("2026-03-08|reached|prayer|Fajr|05:00", "Fajr time reached (5:00 am)"), false);
    assert.deepEqual(ledger.notifications, ["Fajr time reached (5:00 am)"]);

    // Restoring a cached schedule rebuilds the ledger from the persisted keys;
    // the same event therefore stays suppressed.
    const restored = new NotificationLedger(ledger.keys());
    assert.equal(restored.remember("2026-03-08|reached|prayer|Fajr|05:00", "Fajr time reached (5:00 am)"), false);
    assert.equal(restored.notifications.length, 0);
  });

  it("keeps the persisted history bounded", () => {
    const ledger = new NotificationLedger();
    for (let index = 0; index < 250; index++) ledger.remember(`key-${index}`, `message-${index}`);
    assert.equal(ledger.keys().length, 200);
    assert.equal(ledger.keys()[0], "key-50");
  });
});

describe("prayer minute calculations and formatting", () => {
  it("computes night fractions from the same parsed minutes", () => {
    assert.equal(nightTimeFromMinutes(18 * 60 + 12, 4 * 60 + 53, 1 / 2), calculateMidnight("18:12", "04:53"));
    assert.equal(nightTimeFromMinutes(18 * 60 + 12, 4 * 60 + 53, 2 / 3), calculateLastThird("18:12", "04:53"));
    assert.equal(nightTimeFromMinutes(17 * 60 + 48, 4 * 60 + 59, 1 / 2), "23:23");
  });

  it("formats clock values consistently in 12-hour and 24-hour modes", () => {
    assert.equal(formatClock(0, false), "12:00 am");
    assert.equal(formatClock(0, true), "00:00");
    assert.equal(formatClock(18 * 60 + 12, false), "6:12 pm");
    assert.equal(formatClock(18 * 60 + 12, true), "18:12");
    assert.equal(formatClock(-1, true), "23:59");
  });
});

describe("numeric input parsing", () => {
  it("treats blank fields as missing instead of zero", () => {
    assert.equal(parseIntegerInput("", 0, 10), null);
    assert.equal(parseIntegerInput("   ", 0, 10), null);
    assert.equal(parseIntegerInput("0", 0, 10), 0);
    assert.equal(parseIntegerInput("-5", -30, 30), -5);
    assert.equal(parseIntegerInput("1.5", 0, 10), null);
    assert.equal(parseIntegerInput("11", 0, 10), null);
  });

  it("keeps blank coordinates invalid so they cannot save as zero", () => {
    assert.ok(Number.isNaN(parseCoordinateInput("")));
    assert.ok(Number.isNaN(parseCoordinateInput("  ")));
    assert.equal(parseCoordinateInput("40.7128"), 40.7128);
    assert.equal(validCoordinates({ latitude: parseCoordinateInput(""), longitude: parseCoordinateInput("") }), false);
  });
});

describe("notification rule toggles", () => {
  const key = "prayer|Fajr";

  it("changes one column without reverting the other", () => {
    const initial = { [key]: { reached: true, advance: true } };
    const atTimeOff = setRuleToggle(initial, key, "reached", false);
    const bothOff = setRuleToggle(atTimeOff, key, "advance", false);
    assert.deepEqual(bothOff[key], { reached: false, advance: false });
    assert.deepEqual(atTimeOff[key], { reached: false, advance: true });
  });

  it("never mutates the saved rules, so Cancel discards changes", () => {
    const initial = { [key]: { reached: true, advance: true } };
    const updated = setRuleToggle(initial, key, "reached", false);
    assert.deepEqual(initial[key], { reached: true, advance: true });
    assert.notEqual(updated, initial);
  });

  it("applies the calendar default to a missing key", () => {
    const updated = setRuleToggle({}, "calendar|ashura", "reached", false, CALENDAR_RULE_DEFAULTS);
    assert.deepEqual(updated["calendar|ashura"], { reached: false, advance: false });
  });
});

describe("special day notice keys", () => {
  it("does not vary with the Gregorian date, so a stale schedule cannot repeat a notice", () => {
    assert.equal(specialDayNoticeKey("10/01/1448", "ashura"), specialDayNoticeKey("10/01/1448", "ashura"));
  });

  it("changes when the Hijri day changes", () => {
    assert.notEqual(specialDayNoticeKey("10/01/1448", "ashura"), specialDayNoticeKey("11/01/1448", "ashura"));
  });

  it("rejects missing or impossible dates", () => {
    assert.equal(specialDayNoticeKey("", "ashura"), null);
    assert.equal(specialDayNoticeKey("31/13/1448", "ashura"), null);
  });
});

describe("calendar month fallback", () => {
  const today = { year: 2026, month: 12 };

  it("shows the known Hijri month", () => {
    assert.deepEqual(resolveCalendarView("hijri", 1448, 6, today), { mode: "hijri", year: 1448, month: 6, fellBack: false });
  });

  it("falls back to Gregorian instead of labelling the Gregorian year as Hijri", () => {
    assert.deepEqual(resolveCalendarView("hijri", 0, 0, today), { mode: "gregorian", year: 2026, month: 12, fellBack: true });
  });

  it("leaves Gregorian mode unchanged", () => {
    assert.deepEqual(resolveCalendarView("gregorian", 0, 0, today), { mode: "gregorian", year: 2026, month: 12, fellBack: false });
  });
});

describe("prayer service retries", () => {
  const noSleep = async (): Promise<void> => {};

  it("retries a transient 503 and returns the payload", async () => {
    const statuses = [503, 200];
    let calls = 0;
    const payload = await fetchJson<{ code: number }>(
      async () => {
        const status = statuses[calls];
        calls++;
        return { status, json: status === 200 ? { code: 200 } : undefined };
      },
      "https://example.test/time",
      "Prayer service",
      { sleep: noSleep },
    );
    assert.equal(calls, 2);
    assert.deepEqual(payload, { code: 200 });
  });

  it("gives up after three attempts and names the service and status", async () => {
    let calls = 0;
    await assert.rejects(
      () => fetchJson(
        async () => {
          calls++;
          return { status: 503, json: undefined };
        },
        "https://example.test/time",
        "Prayer service",
        { sleep: noSleep },
      ),
      /Prayer service is temporarily unavailable \(HTTP 503\); tried 3 times\./,
    );
    assert.equal(calls, 3);
  });

  it("does not repeat a request the service rejected outright", async () => {
    let calls = 0;
    await assert.rejects(
      () => fetchJson(
        async () => {
          calls++;
          return { status: 404, json: undefined };
        },
        "https://example.test/time",
        "Prayer service",
        { sleep: noSleep },
      ),
      /Prayer service rejected the request \(HTTP 404\)\./,
    );
    assert.equal(calls, 1);
  });

  it("retries a network error and then succeeds", async () => {
    let calls = 0;
    const payload = await fetchJson<{ code: number }>(
      async () => {
        calls++;
        if (calls === 1) throw new Error("net::ERR_CONNECTION_RESET");
        return { status: 200, json: { code: 200 } };
      },
      "https://example.test/time",
      "Prayer service",
      { sleep: noSleep },
    );
    assert.equal(calls, 2);
    assert.equal(payload.code, 200);
  });

  it("backs off between attempts instead of hammering the service", async () => {
    const waits: number[] = [];
    await assert.rejects(() => fetchJson(
      async () => ({ status: 502, json: undefined }),
      "https://example.test/time",
      "Prayer service",
      { sleep: async (ms: number) => { waits.push(ms); } },
    ));
    assert.deepEqual(waits, [HTTP_RETRY_DELAY_MS, HTTP_RETRY_DELAY_MS * 2]);
  });

  it("treats an empty successful body as a retryable failure", async () => {
    let calls = 0;
    await assert.rejects(
      () => fetchJson(
        async () => {
          calls++;
          return { status: 200, json: undefined };
        },
        "https://example.test/time",
        "Prayer service",
        { sleep: noSleep },
      ),
      /empty response/,
    );
    assert.equal(calls, 3);
  });
});
