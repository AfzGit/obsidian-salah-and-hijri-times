import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  NextEventTracker,
  countdown,
  createNextOccurrenceResolver,
  formatClock,
  formatClockText,
  formatTime,
  localMinuteIndex,
  nextEvent,
  nextOccurrenceInstant,
  parseTime,
} from "../src/time";
import {
  dateAtLocation,
  hijriAdjustmentForNow,
  locationDateKey,
  locationDateParts,
  locationOffsetMs,
  minutesAtLocation,
  shiftGregorianDate,
  zonedDateTimeToInstant,
} from "../src/hijri-date";
import {
  calculateLastThird,
  calculateMidnight,
  fastingMarkersForWeekday,
  mapCalendarDates,
  nightTimeFromMinutes,
  normalizeCalendarDateKey,
  parseCalendarDate,
  type CalendarApiDate,
} from "../src/calendar-data";
import {
  HOLY_MONTH_HIGHLIGHT_IDS,
  SPECIAL_DAYS,
  SPECIAL_HIGHLIGHT_OPTIONS,
  DEFAULT_HIGHLIGHT_COLORS,
  compareHijriDates,
  findSpecialEventDate,
  highlightsForDay,
  shouldNotifySpecialDay,
  specialDaysForDay,
} from "../src/islamic-events";
import { jumuahRuleForSelection, resolveJumuahTimes } from "../src/jumuah";
import { buildConfiguredEvents, buildFallbackEvents } from "../src/schedule-events";
import { CoalescedWriter } from "../src/persistence";
import { LruCache, RequestCache, calendarMonthCacheKey, monthKeyFromDateKey } from "../src/calendar-cache";
import { usableCachedSchedule } from "../src/schedule-cache";
import { NotificationLedger } from "../src/notification-ledger";
import { specialDayNoticeKey, shouldShowHijriMonthReminder } from "../src/hijri-reminders";
import { fetchJson, HTTP_ATTEMPTS, HTTP_RETRY_DELAY_MS, isRetryableStatus } from "../src/http";
import { mergeSettings, DEFAULTS, MAX_REFRESH_MINUTES, MIN_REFRESH_MINUTES } from "../src/settings";
import { CALENDAR_RULE_DEFAULTS, EVENT_RULE_DEFAULTS, setRuleToggle } from "../src/event-rules";
import { renderStatusTemplate, resetStatusTemplate } from "../src/status-template";
import { resolveCalendarView } from "../src/calendar-fallback";
import { parseIpLocation, validCoordinates } from "../src/coordinates";
import { parseCoordinateInput, parseIntegerInput } from "../src/settings-values";
import { clampTimeWheelIndex, timeWheelIndexFromScroll, timeWheelScrollTop, TIME_WHEEL_ROW_HEIGHT } from "../src/time-wheel";
import type { CalendarHighlightSettings, EventNotificationRule, Schedule, Settings } from "../src/types";

let seedState = 0x5eed1234;
function random(): number {
  seedState = (seedState * 1664525 + 1013904223) >>> 0;
  return seedState / 2 ** 32;
}
function randomInt(min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}
function randomPick<T>(items: readonly T[]): T {
  return items[randomInt(0, items.length - 1)];
}
function range(start: number, end: number): number[] {
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 8; turn++) await Promise.resolve();
};

describe("invariant: clock parsing and formatting", () => {
  it("round-trips every valid minute through formatTime and parseTime", () => {
    for (let minute = 0; minute < 1440; minute++) {
      const text = formatTime(minute);
      assert.equal(parseTime(text), minute, text);
      assert.match(text, /^\d{2}:\d{2}$/);
      assert.equal(formatClock(minute, true), text);
      const twelve = formatClock(minute, false);
      const match = /^(\d{1,2}):(\d{2}) (am|pm)$/.exec(twelve);
      assert.ok(match, twelve);
      const hour = Number(match[1]);
      assert.ok(hour >= 1 && hour <= 12);
      assert.equal((hour % 12 + (match[3] === "pm" ? 12 : 0)) * 60 + Number(match[2]), minute);
    }
  });

  it("handles fractional and non-finite minute inputs safely", () => {
    assert.equal(formatTime(750.5), "12:30");
    assert.equal(formatTime(Number.NaN), "00:00");
    assert.equal(formatTime(Number.POSITIVE_INFINITY), "00:00");
    assert.equal(formatClock(750.5, true), "12:30");
    assert.equal(formatClock(Number.NaN, false), "12:00 am");
  });

  it("normalizes every offset modulo a day", () => {
    for (const offset of range(-4000, 4000)) {
      const wrapped = ((offset % 1440) + 1440) % 1440;
      assert.equal(formatTime(offset), formatTime(wrapped));
      assert.equal(parseTime(formatTime(offset)), wrapped);
    }
  });

  it("rejects malformed times and never accepts out-of-range values", () => {
    for (const value of ["", "24:00", "23:60", "5:0", "05:0a", " 05:00", "05:00 ", "+5:00", "5:00:00", "123:45"]) {
      assert.equal(parseTime(value), null, value);
    }
    for (let index = 0; index < 2000; index++) {
      const length = randomInt(0, 8);
      const chars = Array.from({ length }, () => randomPick("0123456789: abc".split("")));
      const parsed = parseTime(chars.join(""));
      if (parsed !== null) {
        assert.ok(Number.isInteger(parsed) && parsed >= 0 && parsed < 1440);
        assert.equal(formatTime(parsed), chars.length === 4 ? "0" + chars.join("") : chars.join(""));
      }
    }
  });

  it("keeps formatClockText identity for invalid times and equivalence otherwise", () => {
    assert.equal(formatClockText("not-a-time", false), "not-a-time");
    assert.equal(formatClockText("00:00", false), "12:00 am");
    assert.equal(formatClockText("12:00", false), "12:00 pm");
    assert.equal(formatClockText("12:00", true), "12:00");
  });

  it("makes countdown monotonic, non-negative, and exact to whole minutes", () => {
    let previousMinutes = -1;
    for (let milliseconds = -120_000; milliseconds <= 12 * 3_600_000; milliseconds += 7 * 60_000 + 13_000) {
      const text = countdown(milliseconds);
      assert.match(text, /^(?:\d+h \d{2}m|\d+m)$/);
      const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
      assert.equal(text, totalMinutes >= 60 ? `${Math.floor(totalMinutes / 60)}h ${String(totalMinutes % 60).padStart(2, "0")}m` : `${totalMinutes}m`);
      assert.ok(totalMinutes >= previousMinutes);
      previousMinutes = totalMinutes;
    }
  });
});

const ZONES = ["UTC", "Asia/Kolkata", "Asia/Kathmandu", "Australia/Lord_Howe", "America/New_York", "Europe/London", "Pacific/Chatham", "Pacific/Kiritimati", "Pacific/Pago_Pago", "America/St_Johns"];

describe("invariant: timezone date and instant conversion", () => {
  it("locationDateParts matches Intl for random instants including DST windows", () => {
    const formatters = new Map<string, Intl.DateTimeFormat>();
    const reference = (ms: number, zone: string) => {
      let formatter = formatters.get(zone);
      if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
        formatters.set(zone, formatter);
      }
      const parts: Record<string, number> = {};
      for (const part of formatter.formatToParts(new Date(ms))) {
        if (part.type !== "literal") parts[part.type] = Number(part.value);
      }
      return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second };
    };
    const samples: number[] = [];
    for (let index = 0; index < 160; index++) samples.push(Date.UTC(2020, 0, 1) + Math.floor(random() * 8 * 365 * 86_400) * 1000 + Math.floor(random() * 1000));
    for (const year of [2024, 2025, 2026]) for (const month of [3, 10, 11]) for (const day of [1, 7, 15, 28]) for (const hour of [0, 1, 2, 3, 23]) samples.push(Date.UTC(year, month - 1, day, hour, 30, 45));
    for (const zone of ZONES) {
      for (const ms of samples) {
        assert.deepEqual(locationDateParts(new Date(ms), zone), reference(ms, zone), `${zone} ${new Date(ms).toISOString()}`);
        const offset = locationOffsetMs(new Date(ms), zone);
        assert.ok(offset !== null && Number.isInteger(offset) && ((offset % 60_000 + 60_000) % 60_000 === 0));
      }
    }
  });

  it("date and minute helpers agree with locationDateParts", () => {
    const instant = new Date("2026-09-23T02:30:15.000Z");
    for (const zone of ZONES) {
      const parts = locationDateParts(instant, zone);
      assert.equal(dateAtLocation(instant, zone), `${parts.day}-${parts.month}-${parts.year}`);
      assert.equal(minutesAtLocation(instant, zone), parts.hour * 60 + parts.minute);
      assert.equal(locationDateKey(instant, zone), `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`);
    }
    assert.equal(dateAtLocation(instant, "Not/A_Zone"), dateAtLocation(instant));
    assert.equal(locationDateParts(new Date("0050-01-01T00:00:00Z"), "UTC").year, 50);
    assert.equal(normalizeCalendarDateKey("1-1-0099"), "99-1-1");
    assert.equal(parseCalendarDate("01-01-0099").getFullYear(), 99);
    assert.equal(localMinuteIndex(new Date("2026-01-01T00:05:00Z"), "UTC") - localMinuteIndex(new Date("2026-01-01T00:00:00Z"), "UTC"), 5);
  });

  it("zonedDateTimeToInstant round-trips existent local wall times", () => {
    for (const zone of ZONES) {
      for (let index = 0; index < 40; index++) {
        const ms = Date.UTC(2025, randomInt(0, 11), randomInt(1, 28), randomInt(0, 23), randomInt(0, 59), 0);
        const parts = locationDateParts(new Date(ms), zone);
        if (parts.second !== 0) continue;
        const instant = zonedDateTimeToInstant(parts.year, parts.month, parts.day, parts.hour, parts.minute, zone);
        const roundTrip = locationDateParts(instant, zone);
        if (roundTrip.year === parts.year && roundTrip.month === parts.month && roundTrip.day === parts.day && roundTrip.hour === parts.hour) {
          assert.equal(roundTrip.minute, parts.minute);
        } else {
          // Only an ambiguous DST overlap may legitimately choose the other occurrence.
          const matchesOtherOffset = [instant.getTime() - 3_600_000, instant.getTime() + 3_600_000].some(candidate => {
            const other = locationDateParts(new Date(candidate), zone);
            return other.year === parts.year && other.month === parts.month && other.day === parts.day && other.hour === parts.hour && other.minute === parts.minute;
          });
          assert.ok(matchesOtherOffset, `${zone} ${ms} -> ${instant.toISOString()} -> ${JSON.stringify(roundTrip)}`);
        }
      }
    }
  });

  it("shiftGregorianDate is an involution and matches UTC calendar arithmetic", () => {
    for (let index = 0; index < 3000; index++) {
      const year = randomInt(1990, 2040);
      const month = randomInt(1, 12);
      const day = randomInt(1, new Date(Date.UTC(year, month, 0)).getUTCDate());
      const text = `${day}-${month}-${year}`;
      const offset = randomInt(-500, 500);
      const shifted = shiftGregorianDate(text, offset);
      assert.equal(shiftGregorianDate(shifted, -offset), `${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}-${year}`);
      const expected = new Date(Date.UTC(year, month - 1, day + offset));
      const [shiftedDay, shiftedMonth, shiftedYear] = shifted.split("-").map(Number);
      assert.deepEqual([shiftedYear, shiftedMonth, shiftedDay], [expected.getUTCFullYear(), expected.getUTCMonth() + 1, expected.getUTCDate()]);
    }
    for (const bad of ["31-2-2026", "0-1-2026", "1-13-2026", "01/02/2026", ""]) {
      assert.throws(() => shiftGregorianDate(bad, 1), /Invalid Gregorian/);
    }
    assert.throws(() => shiftGregorianDate("1-1-2026", 1.5), /Invalid Gregorian/);
    assert.throws(() => shiftGregorianDate("31-12-9999", 1), /Invalid Gregorian/);
    assert.throws(() => shiftGregorianDate("01-01-0000", 1), /Invalid Gregorian/);
    assert.throws(() => shiftGregorianDate("31-12-2024", 1e12), /Invalid Gregorian/);
    assert.equal(shiftGregorianDate("01-01-1000", -1), "31-12-0999");
    assert.equal(shiftGregorianDate("01-01-0001", 0), "01-01-0001");
  });
});

describe("invariant: next event calculation", () => {
  const events = [
    { name: "Fajr", time: "05:12" },
    { name: "Sunrise", time: "06:30" },
    { name: "Dhuhr", time: "12:14" },
    { name: "Asr", time: "15:32" },
    { name: "Maghrib", time: "18:12" },
    { name: "Isha", time: "20:14" },
    { name: "Midnight", time: "23:30" },
    { name: "Last Third", time: "02:00" },
    { name: "Evening", time: "21:00" },
  ];

  it("returns a strictly future event and the minimum delta", () => {
    for (const zone of ["UTC", ...ZONES]) {
      for (let index = 0; index < 60; index++) {
        const now = new Date(Date.UTC(2026, randomInt(0, 11), randomInt(1, 28), randomInt(0, 23), randomInt(0, 59), randomInt(0, 59)));
        const result = nextEvent(events, now, zone);
        assert.ok(result);
        assert.ok(result.delta > 0, `${zone} ${now.toISOString()} ${JSON.stringify(result)}`);
        const minutes = parseTime(result.time);
        assert.ok(minutes !== null);
        assert.equal(nextOccurrenceInstant(minutes, now, zone).getTime() - now.getTime(), result.delta);
        for (const event of events) {
          const eventMinutes = parseTime(event.time);
          if (eventMinutes === null) continue;
          assert.ok(nextOccurrenceInstant(eventMinutes, now, zone).getTime() - now.getTime() >= result.delta);
        }
      }
    }
  });

  it("keeps nextOccurrenceInstant, the resolver, nextEvent, and the tracker in agreement", () => {
    for (const zone of [...ZONES, undefined]) {
      for (let index = 0; index < 80; index++) {
        const now = new Date(Date.UTC(2026, randomInt(0, 11), randomInt(1, 28), randomInt(0, 23), randomInt(0, 59), randomInt(0, 59)));
        const resolver = createNextOccurrenceResolver(now, zone);
        for (const event of events) {
          const minutes = parseTime(event.time)!;
          assert.equal(resolver(minutes).getTime(), nextOccurrenceInstant(minutes, now, zone).getTime());
        }
      }
    }

    for (const zone of ["America/New_York", "Europe/London", "Australia/Lord_Howe"]) {
      for (const start of [Date.UTC(2026, 2, 7, 0, 0, 0), Date.UTC(2026, 9, 31, 0, 0, 0)]) {
        const tracker = new NextEventTracker();
        for (let minute = 0; minute < 3 * 24 * 60; minute++) {
          const now = new Date(start + minute * 60_000 + 12_000);
          const expected = nextEvent(events, now, zone);
          const actual = tracker.next(events, now, zone);
          assert.deepEqual(actual, expected, `${zone} ${now.toISOString()}`);
        }
      }
    }

    for (const zone of ["UTC", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"]) {
      const tracker = new NextEventTracker();
      const start = Date.UTC(2026, 2, 7, 22, 0, 0);
      let lastNowMs = start;
      for (let step = 0; step < 3 * 24 * 60; step += 7) {
        const nowMs = start + step * 60_000 + 17_000;
        const now = new Date(nowMs);
        const expected = nextEvent(events, now, zone);
        const actual = tracker.next(events, now, zone);
        assert.deepEqual(actual, expected, `${zone} step=${step}`);
        if (step === 300) {
          const backward = new Date(lastNowMs - 3_600_000);
          assert.deepEqual(tracker.next(events, backward, zone), nextEvent(events, backward, zone));
        }
        lastNowMs = nowMs;
      }
      const changed = [...events, { name: "Extra", time: "00:00" }];
      const now = new Date(start + 5000);
      assert.deepEqual(tracker.next(changed, now, zone), nextEvent(changed, now, zone));
      assert.deepEqual(tracker.next([], now, zone), null);
      assert.deepEqual(tracker.next(events, now, "UTC"), nextEvent(events, now, "UTC"));
    }
  });

  it("skips malformed event times and reports null for empty or invalid event lists", () => {
    const now = new Date("2026-03-08T08:30:00Z");
    assert.equal(nextEvent([{ name: "bad", time: "25:00" }, { name: "bad2", time: "" }], now, "UTC"), null);
    assert.equal(nextEvent([], now, "UTC"), null);
    const result = nextEvent([{ name: "bad", time: "bad" }, { name: "good", time: "09:00" }], now, "UTC");
    assert.equal(result?.name, "good");
  });

  it("never returns a past occurrence around a midnight-crossing DST gap", () => {
    const now = new Date("2025-04-24T21:50:00Z");
    const target = nextOccurrenceInstant(0, now, "Africa/Cairo");
    assert.equal(target.toISOString(), "2025-04-24T22:00:00.000Z");
    assert.ok(target.getTime() > now.getTime());
    const next = nextEvent([{ name: "Midnight", time: "00:00" }], now, "Africa/Cairo");
    assert.ok(next && next.delta > 0);
    assert.deepEqual(new NextEventTracker().next([{ name: "Midnight", time: "00:00" }], now, "Africa/Cairo"), next);
    assert.equal(createNextOccurrenceResolver(now, "Africa/Cairo")(0).getTime(), target.getTime());
  });

  it("resolves fall-back overlaps to the earliest future occurrence and keeps the tracker in sync", () => {
    const ny = "America/New_York";
    const late = new Date("2025-11-02T06:20:00Z");
    assert.equal(nextOccurrenceInstant(90, late, ny).toISOString(), "2025-11-02T06:30:00.000Z");
    assert.equal(createNextOccurrenceResolver(late, ny)(90).toISOString(), "2025-11-02T06:30:00.000Z");
    const beforeSecond = new Date("2025-11-02T05:45:00Z");
    assert.equal(nextOccurrenceInstant(90, beforeSecond, ny).toISOString(), "2025-11-02T06:30:00.000Z");
    assert.equal(nextOccurrenceInstant(63, new Date("2025-11-02T06:00:00Z"), ny).toISOString(), "2025-11-02T06:03:00.000Z");
    const london = "Europe/London";
    assert.equal(nextOccurrenceInstant(119, new Date("2025-10-26T00:55:00Z"), london).toISOString(), "2025-10-26T00:59:00.000Z");
    assert.equal(nextOccurrenceInstant(90, new Date("2025-10-26T00:30:00Z"), london).toISOString(), "2025-10-26T01:30:00.000Z");

    const gapEvents = [{ name: "later", time: "03:30" }, { name: "gap", time: "02:30" }];
    const springNow = new Date("2025-03-09T06:30:00Z");
    const fresh = nextEvent(gapEvents, springNow, ny);
    assert.equal(fresh?.name, "later");
    assert.deepEqual(new NextEventTracker().next(gapEvents, springNow, ny), fresh);

    const overlapEvents = [{ name: "a", time: "01:30" }, { name: "b", time: "01:45" }, { name: "c", time: "02:00" }, { name: "d", time: "00:30" }];
    const tracker = new NextEventTracker();
    const start = Date.UTC(2025, 9, 26, 0, 0, 23);
    for (let step = 0; step < 6 * 60; step += 7) {
      const now = new Date(start + step * 60_000);
      const expected = nextEvent(overlapEvents, now, london);
      assert.deepEqual(tracker.next(overlapEvents, now, london), expected, now.toISOString());
    }
  });
});

describe("invariant: Hijri rollover and calendar data", () => {
  it("rollover matches expected offset for all minutes", () => {
    for (let minute = 0; minute < 1440; minute++) {
      const before = hijriAdjustmentForNow(3, "maghrib", minute, "18:00");
      assert.equal(before, minute < 1080 ? 3 : 4);
      assert.equal(hijriAdjustmentForNow(3, "midnight", minute, "18:00"), 3);
      assert.equal(hijriAdjustmentForNow(3, "maghrib", minute, "bad"), 3);
      assert.equal(hijriAdjustmentForNow(3, "maghrib", minute, "24:00"), 3);
    }
    assert.equal(hijriAdjustmentForNow(2, "maghrib", 1080, "18:00 (IST)"), 3);
    assert.equal(hijriAdjustmentForNow(2, "maghrib", 1080, "18:305"), 2);
  });

  it("night time bounds stay within the night and match mirrored fractions", () => {
    for (let evening = 0; evening < 1440; evening += 13) {
      for (const distance of range(1, 720).filter((_, index) => index % 17 === 0)) {
        const morning = (evening + distance) % 1440;
        const midnight = nightTimeFromMinutes(evening, morning, 0.5);
        const lastThird = nightTimeFromMinutes(evening, morning, 2 / 3);
        assert.match(midnight, /^\d{2}:\d{2}$/);
        assert.match(lastThird, /^\d{2}:\d{2}$/);
        assert.equal(calculateMidnight(formatTime(evening), formatTime(morning)), midnight);
        assert.equal(calculateLastThird(formatTime(evening), formatTime(morning)), lastThird);
      }
    }
    assert.equal(calculateMidnight("bad", "05:00"), null);
    assert.equal(calculateMidnight("18:00", "bad"), null);
  });

  it("normalizes dates canonically and rejects impossible dates", () => {
    for (let year = 1999; year <= 2028; year++) {
      for (let month = 1; month <= 12; month++) {
        const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
        for (let day = 1; day <= days; day++) {
          const key = normalizeCalendarDateKey(`${day}-${month}-${year}`)!;
          assert.equal(key, `${year}-${month}-${day}`);
          assert.equal(normalizeCalendarDateKey(`${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}-${year}`), key);
          assert.equal(parseCalendarDate(`${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}-${year}`).getDate(), day);
        }
        assert.equal(normalizeCalendarDateKey(`31-${month}-${year}`), days >= 31 ? `${year}-${month}-31` : null);
      }
    }
  });

  it("maps API dates sorted and rejects malformed Hijri records", () => {
    const make = (day: number, gregorianDay: number, hijriDay: number | string = day, month: number | string = 9, year: string | number = "1447"): CalendarApiDate => ({
      timings: { Fajr: "05:00" },
      date: {
        gregorian: { date: `${String(gregorianDay).padStart(2, "0")}-03-2026`, weekday: { en: "Sunday" }, month: { number: 3, en: "March" }, year: "2026" },
        hijri: { date: `${hijriDay}-${month}-${year}`, day: String(hijriDay), month: { number: month as number, en: "" }, year: String(year) },
      },
    });
    const entries = mapCalendarDates([make(1, 10), make(2, 2), make(3, 5)]);
    assert.deepEqual(entries.map(entry => entry.dateKey), ["2026-3-2", "2026-3-5", "2026-3-10"]);
    for (const badDay of [0, 31, -1, NaN]) assert.throws(() => mapCalendarDates([make(1, 1, badDay)]));
    for (const badMonth of [0, 13, NaN]) assert.throws(() => mapCalendarDates([make(1, 1, 1, badMonth)]));
    for (const badText of ["0", "-5", "1e1", "0x10", " 1 ", "99999999999999999999", "9".repeat(400)]) {
      assert.throws(() => mapCalendarDates([make(1, 1, badText)]));
      assert.throws(() => mapCalendarDates([make(1, 1, 1, 9, badText)]));
      assert.throws(() => mapCalendarDates([make(1, 1, 1, badText)]));
    }
  });

  it("fasting markers depend only on Hijri day and weekday", () => {
    for (let day = 0; day <= 32; day++) {
      for (let weekday = 0; weekday < 7; weekday++) {
        const markers = fastingMarkersForWeekday(day, weekday);
        assert.equal(markers.monthly, day >= 13 && day <= 15);
        assert.equal(markers.weekly, weekday === 1 || weekday === 4);
        assert.equal(markers.jummah, weekday === 5);
      }
    }
  });
});

describe("invariant: Jumu'ah and configured events", () => {
  it("prevents self-referential Jumu'ah dropdown selections", () => {
    assert.deepEqual(
      jumuahRuleForSelection("offset-jumuah", { mode: "offset", minutes: 10, from: "Khutbah" }, "Khutbah"),
      { mode: "offset", minutes: 10, from: "Khutbah" },
    );
    assert.deepEqual(
      jumuahRuleForSelection("offset-khutbah", { mode: "offset", minutes: 10, from: "Dhuhr" }, "Dhuhr"),
      { mode: "offset", minutes: 10, from: "Dhuhr" },
    );
  });

  it("rejects malformed Jumu'ah clock strings and non-integer offsets", () => {
    const times = [{ name: "Dhuhr", time: "12:10" }];
    const base = { enabled: true, iqama: { mode: "disabled" as const } };
    assert.deepEqual(resolveJumuahTimes({ ...base, khutbah: { mode: "fixed", time: "12:345" } }, times), { khutbah: null, iqama: null });
    assert.deepEqual(resolveJumuahTimes({ ...base, khutbah: { mode: "offset", minutes: 30.5, from: "Dhuhr" } }, times), { khutbah: null, iqama: null });
    assert.deepEqual(resolveJumuahTimes({ ...base, khutbah: { mode: "offset", minutes: Number.NaN, from: "Dhuhr" } }, times), { khutbah: null, iqama: null });
    assert.deepEqual(resolveJumuahTimes({ ...base, khutbah: { mode: "offset", minutes: 5, from: "Dhuhr" } }, times), { khutbah: "12:15", iqama: null });
  });

  it("resolves arbitrary Jumu'ah rules without recursion failure and never mutates input", () => {
    const times = [{ name: "Dhuhr", time: "12:10" }];
    const bases = ["Dhuhr", "Khutbah", "Jumuah"] as const;
    for (let index = 0; index < 500; index++) {
      const rule = () => randomPick([{ mode: "disabled" } as const, { mode: "fixed" as const, time: randomPick(["13:00", "bad", "24:00"]) }, { mode: "offset" as const, minutes: randomInt(-100, 100), from: randomPick(bases) }]);
      const settings = { enabled: random() > 0.2, khutbah: rule(), iqama: rule() };
      const snapshot = JSON.stringify(settings);
      const result = resolveJumuahTimes(settings, times);
      assert.equal(JSON.stringify(settings), snapshot);
      for (const value of [result.khutbah, result.iqama]) {
        if (value !== null) assert.ok(parseTime(value) !== null, value);
      }
      if (!settings.enabled) assert.deepEqual(result, { khutbah: null, iqama: null });
    }
  });

  it("configured events omit Sunset, keep invalid entries out, and respect Friday gating", () => {
    const schedule: Schedule = {
      prayers: [{ name: "Fajr", time: "05:00" }, { name: "Sunrise", time: "06:00" }, { name: "Dhuhr", time: "12:00" }, { name: "Asr", time: "15:00" }, { name: "Maghrib", time: "18:00" }, { name: "Isha", time: "20:00" }, { name: "Midnight", time: "23:30" }, { name: "Tahajjud", time: "02:00" }],
      hijriDate: "1 Ramadan 1447 AH", hijriNumeric: "01/09/1447", hijriMonth: "09", locationName: "Test", weekday: randomInt(0, 6),
    };
    const settings: Settings = mergeSettings({ coordinates: { latitude: 10, longitude: 20 } });
    settings.iqama.Sunset = { mode: "offset", minutes: 5 };
    settings.customTimes = [{ name: " ", time: "10:00" }, { name: "Tea", time: "17:00" }, { name: "Bad", time: "99:00" }];
    const before = JSON.stringify({ schedule, settings });
    const events = buildConfiguredEvents(schedule, settings);
    assert.equal(JSON.stringify({ schedule, settings }), before);
    assert.equal(events.some(event => /Sunset/i.test(event.name)), false);
    assert.ok(events.some(event => event.name === "Tea" && event.time === "17:00"));
    assert.equal(events.some(event => event.name === "Bad"), false);
    const hasJumuah = events.some(event => event.name === "Khutbah" || event.name === "Jumu'ah Iqama");
    assert.equal(hasJumuah, schedule.weekday === 5 && settings.jumuah.enabled);

    settings.iqama.Fajr = { mode: "fixed", time: "not-a-time" };
    settings.jumuah = { enabled: true, khutbah: { mode: "fixed", time: "bad" }, iqama: { mode: "disabled" } };
    const configured = buildConfiguredEvents(schedule, settings);
    assert.equal(configured.some(event => event.name === "Fajr Iqama"), false);
    assert.equal(configured.some(event => event.name === "Khutbah" && event.time === "bad"), false);
    const fallback = buildFallbackEvents(settings);
    assert.equal(fallback.some(event => /Sunset/i.test(event.name)), false);
    assert.equal(fallback.some(event => event.name === "Fajr Iqama"), false);
    assert.equal(fallback.some(event => event.time === "bad"), false);
    assert.equal(fallback.some(event => event.name === "Tea" && event.time === "17:00"), true);
  });

  it("keeps special-day lookups isolated and ignores invalid weekdays", () => {
    const day = specialDaysForDay(10, 1);
    day.push({ id: "mutated", name: "Mutated", month: 1, days: [10], priority: 9, notify: "each", notice: { kind: "day", name: "Mutated" } });
    assert.equal(specialDaysForDay(10, 1).some(definition => definition.id === "mutated"), false);
    const ashura = specialDaysForDay(10, 1).find(definition => definition.id === "ashura")!;
    assert.notStrictEqual(specialDaysForDay(10, 1), specialDaysForDay(10, 1));
    assert.equal(shouldNotifySpecialDay(ashura, 11), false);
    assert.equal(highlightsForDay({ hijriDay: 10, hijriMonth: 1, weekday: 7 }, { special: true, specialEvents: {}, jummah: true, weekly: true, monthly: true, weekdays: { "7": true }, colors: {} }).some(item => item.id.startsWith("weekday-")), false);
  });
});

describe("invariant: Islamic event tables and highlights", () => {
  const baseHighlights: CalendarHighlightSettings = { special: true, specialEvents: {}, jummah: true, weekly: true, monthly: true, weekdays: {}, colors: {} };

  it("special definitions have unique ids, valid months/days, and matching options and colors", () => {
    const ids = new Set<string>();
    for (const definition of SPECIAL_DAYS) {
      assert.equal(ids.has(definition.id), false, definition.id);
      ids.add(definition.id);
      assert.ok(definition.month >= 1 && definition.month <= 12);
      assert.ok(definition.days.length > 0);
      assert.equal(new Set(definition.days).size, definition.days.length);
      for (const day of definition.days) assert.ok(Number.isInteger(day) && day >= 1 && day <= 30);
      assert.ok(definition.notice.name.length > 0);
      assert.ok(typeof definition.priority === "number");
    }
    assert.equal(SPECIAL_HIGHLIGHT_OPTIONS.length, SPECIAL_DAYS.length);
    for (const option of SPECIAL_HIGHLIGHT_OPTIONS) {
      assert.ok(ids.has(option.id), option.id);
      assert.ok(DEFAULT_HIGHLIGHT_COLORS[option.id], option.id);
    }
    for (const id of HOLY_MONTH_HIGHLIGHT_IDS) assert.ok(ids.has(id));
    for (const id of [...ids, "jummah", "weekly", "monthly", ...Array.from({ length: 7 }, (_, day) => `weekday-${day}`)]) {
      assert.match(DEFAULT_HIGHLIGHT_COLORS[id], /^#[0-9a-f]{6}$/i, id);
    }
  });

  it("highlights are ordered by priority with stable ties and independent sources", () => {
    for (let index = 0; index < 1500; index++) {
      const day = { hijriDay: randomInt(1, 30), hijriMonth: randomInt(1, 12), weekday: randomInt(0, 6) };
      const highlights = highlightsForDay(day, baseHighlights);
      for (let position = 1; position < highlights.length; position++) {
        assert.ok(highlights[position - 1].priority >= highlights[position].priority);
      }
      assert.equal(new Set(highlights.map(item => item.id)).size, highlights.length);
      const specials = specialDaysForDay(day.hijriDay, day.hijriMonth).map(item => item.id);
      for (const id of specials) assert.ok(highlights.some(item => item.id === id), `${day.hijriDay}-${day.hijriMonth} missing ${id}`);
      assert.equal(highlights.some(item => item.id === "jummah"), day.weekday === 5);
      assert.equal(highlights.some(item => item.id === "monthly"), day.hijriDay >= 13 && day.hijriDay <= 15);
      assert.equal(highlights.some(item => item.id === "weekly"), day.weekday === 1 || day.weekday === 4);
      const disabled = highlightsForDay(day, { ...baseHighlights, special: false });
      assert.equal(disabled.some(item => specials.includes(item.id)), false);
      assert.deepEqual(highlightsForDay(day, { ...baseHighlights, specialEvents: Object.fromEntries(specials.map(id => [id, false])) }).some(item => specials.includes(item.id)), false);
    }
  });

  it("special event navigation is strictly directional and nearest within a year", () => {
    assert.equal(findSpecialEventDate({ year: 1, month: 1, day: 1 }, -1), null);
    assert.deepEqual(findSpecialEventDate({ year: 1, month: 1, day: 1 }, 1), { year: 1, month: 1, day: 9 });
    assert.deepEqual(findSpecialEventDate({ year: 2, month: 1, day: 1 }, -1), { year: 1, month: 12, day: 11 });
    for (let index = 0; index < 1000; index++) {
      const reference = { year: randomInt(1, 1500), month: randomInt(1, 12), day: randomInt(1, 30) };
      for (const direction of [1, -1] as const) {
        const next = findSpecialEventDate(reference, direction);
        if (reference.year === 1 && direction === -1 && reference.month === 1 && reference.day === 1) {
          assert.equal(next, null);
          continue;
        }
        assert.ok(next);
        const comparison = compareHijriDates(next, reference);
        assert.equal(direction > 0 ? comparison > 0 : comparison < 0, true);
        assert.ok(next.year >= 1);
        // No listed event anchor lies strictly between reference and the result.
        const resultYear: number = next.year;
        for (const definition of SPECIAL_DAYS) {
          const days = definition.notify === "first" ? [definition.days[0]] : definition.days;
          for (const year of [resultYear - 1, resultYear, resultYear + 1]) {
            for (const day of days) {
              const candidate = { year, month: definition.month, day };
              const againstReference = compareHijriDates(candidate, reference);
              if (direction > 0 ? againstReference <= 0 : againstReference >= 0) continue;
              const againstResult = compareHijriDates(candidate, next);
              assert.equal(direction > 0 ? againstResult >= 0 : againstResult <= 0, true, `${JSON.stringify(reference)} -> ${JSON.stringify(next)} candidate ${JSON.stringify(candidate)}`);
            }
          }
        }
      }
    }
  });
});

describe("invariant: caches, persistence, notifications, and settings", () => {
  it("LruCache keeps capacity and refreshes recency on reads", () => {
    for (let capacity = 1; capacity <= 6; capacity++) {
      const cache = new LruCache<number, number>(capacity);
      for (let index = 0; index < 100; index++) {
        cache.set(index, index * 2);
        assert.ok(cache.size <= capacity);
        if (random() > 0.5 && cache.size) {
          const key = cache.keys()[randomInt(0, cache.size - 1)];
          assert.equal(cache.get(key), key * 2);
          cache.set(key, key * 2);
        }
      }
      assert.equal(cache.size, capacity);
    }
    const undefinedCache = new LruCache<string, number | undefined>(2);
    undefinedCache.set("a", undefined);
    undefinedCache.set("b", 2);
    assert.equal(undefinedCache.get("a"), undefined);
    undefinedCache.set("c", 3);
    assert.deepEqual(undefinedCache.keys(), ["a", "c"]);
  });

  it("RequestCache deduplicates concurrent requests and keeps cache state valid across failures and fresh loads", async () => {
    for (let round = 0; round < 30; round++) {
      const cache = new RequestCache<number, number>(3);
      let calls = 0;
      let release!: (value: number) => void;
      const first = cache.load(1, () => new Promise<number>(resolve => { calls++; release = resolve; }));
      const duplicate = cache.load(1, async () => { calls++; return -1; });
      assert.equal(calls, 1);
      const fresh = cache.loadFresh(1, async () => { calls++; return 20 + round; });
      release(10 + round);
      assert.equal(await first, 10 + round);
      assert.equal(await duplicate, 10 + round);
      assert.equal(await fresh, 20 + round);
      assert.equal(cache.get(1), 20 + round);
      await assert.rejects(cache.load(2, async () => { throw new Error("fail"); }), /fail/);
      assert.equal(cache.get(2), undefined);
      assert.equal(await cache.load(2, async () => 42), 42);
      assert.equal(cache.pendingCount, 0);
    }
    const cache = new RequestCache<string, number>(4);
    const syncThrow = (() => { throw new Error("sync failure"); }) as () => Promise<number>;
    await assert.rejects(cache.load("sync", syncThrow), /sync failure/);
    assert.equal(cache.pendingCount, 0);
    assert.equal(await cache.load("sync", async () => 7), 7);
    await assert.rejects(cache.loadFresh("sync-fresh", syncThrow), /sync failure/);
    assert.equal(cache.pendingCount, 0);
    assert.equal(await cache.loadFresh("sync-fresh", async () => 8), 8);
  });

  it("calendar cache keys change when any input changes", () => {
    const base = { mode: "hijri", year: 1448, month: 3, offset: 0, latitude: 10, longitude: 20, method: 1, latitudeAdjustmentMethod: 0 };
    const variants = [
      { ...base, mode: "gregorian" },
      { ...base, year: 1449 },
      { ...base, month: 4 },
      { ...base, offset: 1 },
      { ...base, latitude: 11 },
      { ...base, longitude: 21 },
      { ...base, method: 2 },
      { ...base, latitudeAdjustmentMethod: 1 },
    ];
    const keys = new Set([calendarMonthCacheKey(base), ...variants.map(calendarMonthCacheKey)]);
    assert.equal(keys.size, variants.length + 1);
    assert.equal(monthKeyFromDateKey("2026-3-1"), "2026-3");
  });

  it("persists snapshots even when a custom serializer is not JSON", async () => {
    const saved: Array<{ value: number }> = [];
    const writer = new CoalescedWriter<{ value: number }>({
      read: () => ({ value: 1 }),
      save: async value => { saved.push(value); },
      serialize: value => `id=${value.value}`,
      timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    });
    await writer.flush();
    await writer.flush();
    assert.deepEqual(saved, [{ value: 1 }]);
  });

  it("renders status tokens safely and reuses DOM nodes between updates", () => {
    class FakeText {
      textContent: string;
      constructor(text = "") { this.textContent = text; }
    }
    class FakeElement {
      className = "";
      textContent = "";
      readonly style = {
        values: new Map<string, string>(),
        setProperty(name: string, value: string) { this.values.set(name, value); },
      };
    }
    const document = {
      createTextNode: (text: string) => new FakeText(text),
    };
    const container = {
      ownerDocument: document,
      childNodes: [] as unknown[],
      replaceChildren(fragment: { children: unknown[] }) { this.childNodes = [...fragment.children]; },
    };
    const globals = globalThis as Record<string, unknown>;
    const previousFragment = globals.createFragment;
    const previousSpan = globals.createSpan;
    globals.createFragment = () => {
      const children: unknown[] = [];
      return { children, append(...items: unknown[]) { children.push(...items); } };
    };
    globals.createSpan = (options: { cls?: string; text?: string } = {}) => {
      const element = new FakeElement();
      element.className = options.cls ?? "";
      element.textContent = options.text ?? "";
      return element;
    };
    try {
      const schedule: Schedule = {
        prayers: [{ name: "Fajr", time: "05:00" }],
        hijriDate: "1 Rajab 1448 AH",
        hijriNumeric: "01/07/1448",
        hijriMonth: "07",
        locationName: "Home",
        weekday: 1,
      };
      const element = container as unknown as HTMLElement;
      const first = { name: "Fajr", time: "05:00", delta: 60_000 };
      renderStatusTemplate(element, "{constructor} {unknown} {next} {countdown}", first, schedule, "#ff0000", false);
      const firstNodes = [...container.childNodes];
      const text = () => container.childNodes.map(node => (node as { textContent?: string }).textContent ?? "").join("");
      assert.ok(text().includes("{constructor}"));
      assert.ok(text().includes("{unknown}"));
      assert.ok(text().includes("Fajr"));
      assert.ok(text().includes("1m"));
      const countdownNode = container.childNodes.find((node): node is FakeElement => node instanceof FakeElement);
      assert.equal(countdownNode?.style.values.get("--salah-countdown-color"), "#ff0000");

      const second = { name: "Dhuhr", time: "12:00", delta: 120_000 };
      renderStatusTemplate(element, "{constructor} {unknown} {next} {countdown}", second, schedule, "#00ff00", false);
      assert.equal(container.childNodes.length, firstNodes.length);
      container.childNodes.forEach((node, index) => assert.equal(node, firstNodes[index]));
      assert.ok(text().includes("Dhuhr"));
      assert.ok(text().includes("2m"));
      assert.equal(countdownNode?.style.values.get("--salah-countdown-color"), "#00ff00");
      resetStatusTemplate(element);
    } finally {
      if (previousFragment === undefined) delete globals.createFragment;
      else globals.createFragment = previousFragment;
      if (previousSpan === undefined) delete globals.createSpan;
      else globals.createSpan = previousSpan;
    }
  });

  it("CoalescedWriter always persists the latest state in order after arbitrary schedules", async () => {
    for (let round = 0; round < 25; round++) {
      const state = { value: 0 };
      const saved: number[] = [];
      let pending: Array<() => void> = [];
      const timers = {
        setTimeout(callback: () => void) { pending.push(callback); return pending.length; },
        clearTimeout(handle: unknown) { pending[Number(handle) - 1] = () => {}; },
      };
      const writer = new CoalescedWriter({
        read: () => state,
        save: async value => { saved.push(value.value); },
        delay: 1,
        timers,
      });
      for (let step = 0; step < 25; step++) {
        const action = random();
        if (action < 0.55) {
          state.value++;
          writer.schedule();
        } else if (action < 0.8) {
          const jobs = pending;
          pending = [];
          for (const job of jobs) job();
          await settle();
        } else {
          try { await writer.flush(); } catch { /* expected transient failure */ }
        }
      }
      try { await writer.flush(); } catch { /* ignore */ }
      assert.ok(saved.length === 0 || saved[saved.length - 1] === state.value);
    }
  });

  it("cached schedule acceptance always satisfies every context condition", () => {
    const now = new Date("2026-03-08T16:00:00Z");
    const coordinates = { latitude: 40.7128, longitude: -74.006 };
    const schedule: Schedule = {
      prayers: [{ name: "Fajr", time: "05:00" }], hijriDate: "1 Ramadan 1447 AH", hijriNumeric: "01/09/1447", hijriMonth: "09",
      locationName: "NY", timezone: "America/New_York", localDate: "8-3-2026", weekday: 0,
    };
    for (let index = 0; index < 500; index++) {
      const fetchedAt = now.getTime() - randomInt(-10 * 60_000, 50 * 3_600_000);
      const cached = { schedule: { ...schedule, weekday: randomInt(0, 6) }, fetchedAt, locationDate: dateAtLocation(now, schedule.timezone), coordinates, calculationMethod: 2, latitudeAdjustmentMethod: 0 };
      const context = { coordinates: random() > 0.9 ? { latitude: 1, longitude: 2 } : coordinates, calculationMethod: random() > 0.9 ? 3 : 2, latitudeAdjustmentMethod: 0, now };
      const result = usableCachedSchedule(cached, context);
      if (result) {
        assert.ok(context.coordinates);
        assert.ok(Math.abs(result.coordinates.latitude - context.coordinates.latitude) < 1e-6);
        assert.equal(result.calculationMethod, context.calculationMethod);
        const age = now.getTime() - result.fetchedAt;
        assert.ok(age >= -5 * 60_000 && age <= 36 * 3_600_000);
        assert.equal(result.locationDate, dateAtLocation(now, result.schedule.timezone));
      }
    }
    const baseCached = {
      schedule: { ...schedule, timezone: "UTC", localDate: "8-3-2026" },
      fetchedAt: now.getTime() - 60_000,
      locationDate: "8-3-2026",
      coordinates,
      calculationMethod: 2,
      latitudeAdjustmentMethod: 0,
    };
    const validContext = { coordinates, calculationMethod: 2, now: new Date("2026-03-08T16:00:00Z") };
    assert.ok(usableCachedSchedule(baseCached, validContext));
    assert.equal(usableCachedSchedule({ ...baseCached, schedule: { ...baseCached.schedule, timezone: "Not/AZone" } }, validContext), null);
    assert.equal(usableCachedSchedule({ ...baseCached, schedule: { ...baseCached.schedule, prayers: [{ name: "", time: "05:00" }] } }, validContext), null);
    assert.equal(usableCachedSchedule({ ...baseCached, schedule: { ...baseCached.schedule, prayers: [{ name: "Fajr", time: "bad" }] } }, validContext), null);
    assert.equal(usableCachedSchedule({ ...baseCached, latitudeAdjustmentMethod: "0" }, validContext), null);
    assert.equal(usableCachedSchedule({ ...baseCached, fetchedAt: Number.NaN }, { ...validContext, now: new Date(Number.NaN) }), null);
    assert.equal(usableCachedSchedule(baseCached, { ...validContext, now: new Date(Number.NaN) }), null);
    assert.equal(usableCachedSchedule({ ...baseCached, schedule: { ...baseCached.schedule, hijriNumeric: "99/99/0000" } }, validContext), null);
    assert.equal(usableCachedSchedule({ ...baseCached, schedule: { ...baseCached.schedule, hijriDate: " " } }, validContext), null);
    const signatureContext = {
      ...validContext,
      prayerTimeOffsets: { Fajr: 5 },
      hijriOffset: 1,
      hijriRollover: "midnight" as const,
      locationName: "Home",
    };
    assert.equal(usableCachedSchedule({ ...baseCached, schedule: { ...baseCached.schedule, locationName: "Home" } }, signatureContext), null);
    const signed = {
      ...baseCached,
      schedule: { ...baseCached.schedule, locationName: "Home" },
      prayerTimeOffsets: { Fajr: 5 },
      hijriOffset: 1,
      hijriRollover: "midnight" as const,
    };
    assert.ok(usableCachedSchedule(signed, signatureContext));
    assert.equal(usableCachedSchedule({ ...signed, prayerTimeOffsets: { Fajr: 6 } }, signatureContext), null);
    assert.equal(usableCachedSchedule({ ...signed, hijriOffset: 0 }, signatureContext), null);
    assert.equal(usableCachedSchedule({ ...signed, hijriRollover: "maghrib" }, signatureContext), null);
    assert.equal(usableCachedSchedule({ ...signed, schedule: { ...signed.schedule, locationName: "Other" } }, signatureContext), null);
  });

  it("notification ledger remembers keys idempotently and bounds persisted keys", () => {
    const ledger = new NotificationLedger();
    for (let index = 0; index < 300; index++) {
      assert.equal(ledger.remember(`k-${index}`, `m-${index}`), true);
      assert.equal(ledger.remember(`k-${index}`, `m-${index}`), false);
    }
    const keys = ledger.keys();
    assert.equal(keys.length, 200);
    assert.deepEqual(keys, Array.from({ length: 200 }, (_, index) => `k-${100 + index}`));
    assert.deepEqual(ledger.keys(0), []);
    assert.deepEqual(ledger.keys(-5), []);
    assert.deepEqual(ledger.keys(2), ["k-298", "k-299"]);
    const notifications = ledger.notifications as string[];
    notifications.push("external");
    assert.equal(ledger.notifications.includes("external"), false);
    assert.equal(new NotificationLedger(keys).remember("k-100", "again"), false);
  });

  it("Hijri reminder fires once per Hijri month only on day one after 03:00", () => {
    for (let day = 1; day <= 30; day++) {
      for (let hour = 0; hour < 24; hour++) {
        const result = shouldShowHijriMonthReminder(`0${day}`.slice(-2) + "/04/1448", hour, true, "");
        assert.equal(result, day === 1 && hour >= 3 ? "1448-04" : null);
        if (result) assert.equal(shouldShowHijriMonthReminder(`${String(day).padStart(2, "0")}/04/1448`, hour, true, result), null);
      }
    }
    assert.equal(shouldShowHijriMonthReminder("10/01/1448", 8, true, ""), null);
    assert.equal(shouldShowHijriMonthReminder("01/13/1448", 8, true, ""), null);
    assert.equal(shouldShowHijriMonthReminder("01/04/1448", Number.NaN, true, ""), null);
    assert.equal(shouldShowHijriMonthReminder("01/04/1448", 24, true, ""), null);
    for (let day = 1; day <= 30; day++) {
      const key = specialDayNoticeKey(`${String(day).padStart(2, "0")}/01/1448`, "ashura");
      assert.equal(key, `hijri|1448-01-${String(day).padStart(2, "0")}|calendar|ashura`);
    }
    assert.equal(specialDayNoticeKey("31/01/1448", "ashura"), null);
  });

  it("HTTP retry handles every status class with bounded attempts and backoff", async () => {
    const sleepLog: number[] = [];
    const sleep = async (ms: number): Promise<void> => { sleepLog.push(ms); };
    for (const status of [408, 425, 429, 500, 502, 503, 504]) {
      let calls = 0;
      const sleepLogLocal: number[] = [];
      await assert.rejects(fetchJson(async () => { calls++; return { status }; }, "url", "Service", { sleep: async ms => { sleepLogLocal.push(ms); } }));
      assert.equal(calls, HTTP_ATTEMPTS);
      assert.deepEqual(sleepLogLocal, Array.from({ length: HTTP_ATTEMPTS - 1 }, (_, index) => HTTP_RETRY_DELAY_MS * (index + 1)));
      assert.equal(isRetryableStatus(status), true);
    }
    assert.equal(sleepLog.length, 0);
    for (const status of [400, 401, 403, 404, 418, 422]) {
      let calls = 0;
      await assert.rejects(fetchJson(async () => { calls++; return { status }; }, "url", "Service", { sleep }));
      assert.equal(calls, 1);
      assert.equal(isRetryableStatus(status), false);
    }
    for (let attempts = 1; attempts <= 5; attempts++) {
      let calls = 0;
      await assert.rejects(fetchJson(async () => { calls++; return { status: 503 }; }, "url", "Service", { attempts, sleep }));
      assert.equal(calls, attempts);
    }
    for (const attempts of [Number.NaN, 2.9, Number.POSITIVE_INFINITY]) {
      let calls = 0;
      await assert.rejects(fetchJson(async () => { calls++; return { status: 503 }; }, "url", "Service", { attempts, sleep }));
      assert.equal(calls, Number.isFinite(attempts) ? Math.max(1, Math.floor(attempts)) : HTTP_ATTEMPTS);
    }
    assert.deepEqual(await fetchJson(async () => ({ status: 200, json: { ok: true } }), "url", "Service", { sleep }), { ok: true });
    let calls = 0;
    await assert.rejects(fetchJson(async () => { calls++; return { status: 200 }; }, "url", "Service", { sleep }));
    assert.equal(calls, HTTP_ATTEMPTS);
  });

  it("mergeSettings fills every nested default without sharing mutable references", () => {
    const fresh = mergeSettings(null);
    assert.deepEqual(fresh, DEFAULTS);
    assert.notEqual(fresh.iqama, DEFAULTS.iqama);
    assert.notEqual(fresh.jumuah, DEFAULTS.jumuah);
    assert.notEqual(fresh.calendarHighlights, DEFAULTS.calendarHighlights);
    assert.notEqual(fresh.calendarHighlights.colors, DEFAULTS.calendarHighlights.colors);
    assert.notEqual(fresh.customTimes, DEFAULTS.customTimes);
    assert.notEqual(fresh.notifiedTimeKeys, DEFAULTS.notifiedTimeKeys);

    const partial = mergeSettings({
      locationName: "Home",
      iqama: { Fajr: { mode: "fixed", time: "05:30" }, Sunset: { mode: "offset", minutes: 5 } },
      jumuah: { enabled: true, khutbah: { mode: "offset", minutes: 5, from: "Khutbah" }, iqama: { mode: "offset", minutes: 10, from: "Dhuhr" } },
      calendarHighlights: { colors: { ashura: "#000000" }, specialEvents: { ashura: false } },
      customTimes: [{ name: "Tea", time: "17:00" }],
      eventNotifications: { "prayer|Fajr": { reached: false, advance: true } },
    });
    assert.equal(partial.locationName, "Home");
    assert.equal(partial.calculationMethod, DEFAULTS.calculationMethod);
    assert.equal(partial.iqama.Sunset, undefined);
    assert.deepEqual(partial.iqama.Fajr, { mode: "fixed", time: "05:30" });
    assert.equal(partial.jumuah.khutbah.mode === "offset" ? partial.jumuah.khutbah.from : null, "Dhuhr");
    assert.equal(partial.jumuah.iqama.mode === "offset" ? partial.jumuah.iqama.from : null, "Dhuhr");
    assert.ok(Object.keys(partial.calendarHighlights.colors).length > Object.keys(DEFAULTS.calendarHighlights.colors).length - 1);
    assert.equal(partial.calendarHighlights.colors.ashura, "#000000");
    assert.equal(partial.calendarHighlights.colors.ramadan, DEFAULTS.calendarHighlights.colors.ramadan);
    assert.equal(partial.calendarHighlights.specialEvents.ashura, false);
    assert.equal(partial.calendarHighlights.specialEvents.ramadan, true);
    assert.notEqual(partial.calendarHighlights.colors, DEFAULTS.calendarHighlights.colors);
    assert.deepEqual(partial.customTimes, [{ name: "Tea", time: "17:00" }]);
    assert.deepEqual(partial.eventNotifications["prayer|Fajr"], { reached: false, advance: true });
    assert.equal(partial.jumuah.enabled, true);

    const legacy = mergeSettings({ calendarHighlights: { specialEvents: { "holy-month": false }, colors: { "holy-month": "#abcdef" } } });
    for (const id of HOLY_MONTH_HIGHLIGHT_IDS) {
      assert.equal(legacy.calendarHighlights.specialEvents[id], false);
      assert.equal(legacy.calendarHighlights.colors[id], "#abcdef");
    }
    assert.equal(legacy.calendarHighlights.specialEvents["holy-month"], undefined);
    assert.equal(legacy.calendarHighlights.colors["holy-month"], undefined);

    const corrupt = mergeSettings({
      coordinates: { latitude: "", longitude: "" },
      prayerTimeOffsets: { Fajr: "5", Dhuhr: null, Asr: 7 },
      iqama: { Fajr: { mode: "weird" }, Dhuhr: { mode: "fixed", time: "bad" }, Asr: { mode: "offset", minutes: 10 } },
      jumuah: { enabled: true, khutbah: { mode: "fixed", time: "13:00" }, iqama: { mode: "offset", minutes: 15, from: "Bogus" } },
    });
    assert.equal(corrupt.coordinates, null);
    assert.equal(corrupt.prayerTimeOffsets?.Fajr, 0);
    assert.equal(corrupt.prayerTimeOffsets?.Dhuhr, 0);
    assert.equal(corrupt.prayerTimeOffsets?.Asr, 7);
    assert.deepEqual(corrupt.iqama.Fajr, { mode: "disabled" });
    assert.deepEqual(corrupt.iqama.Dhuhr, { mode: "disabled" });
    assert.deepEqual(corrupt.iqama.Asr, { mode: "offset", minutes: 10 });
    assert.deepEqual(corrupt.jumuah.khutbah, { mode: "fixed", time: "13:00" });
    assert.deepEqual(corrupt.jumuah.iqama, { mode: "offset", minutes: 15, from: "Khutbah" });

    const scalars = mergeSettings({
      hijriOffset: 0.5,
      refreshMinutes: "abc",
      statusTemplate: {},
      calculationMethod: "1",
      countdownRedColor: "not-a-color",
      notificationVolume: 101,
      iqama: { Fajr: { mode: "offset", minutes: 10.5 }, Unknown: { mode: "fixed", time: "05:00" } },
      jumuah: { enabled: "yes", khutbah: { mode: "offset", minutes: 5.5, from: "Dhuhr" }, iqama: { mode: "fixed", time: "bad" } },
      calendarHighlights: { special: "false", specialEvents: { ashura: "false" }, weekdays: { "5": "false" }, colors: { ashura: 42 } },
    });
    assert.equal(scalars.hijriOffset, 0);
    assert.equal(scalars.refreshMinutes, 30);
    assert.equal(typeof scalars.statusTemplate, "string");
    assert.equal(scalars.calculationMethod, 1);
    assert.equal(scalars.countdownRedColor, DEFAULTS.countdownRedColor);
    assert.equal(scalars.notificationVolume, 35);
    assert.deepEqual(scalars.iqama.Fajr, { mode: "disabled" });
    assert.equal(scalars.iqama.Unknown, undefined);
    assert.equal(scalars.jumuah.enabled, true);
    assert.deepEqual(scalars.jumuah.khutbah, { mode: "disabled" });
    assert.deepEqual(scalars.jumuah.iqama, { mode: "disabled" });
    assert.equal(scalars.calendarHighlights.special, true);
    assert.equal(scalars.calendarHighlights.specialEvents.ashura, true);
    assert.equal(scalars.calendarHighlights.weekdays["5"], undefined);
    assert.equal(scalars.calendarHighlights.colors.ashura, DEFAULTS.calendarHighlights.colors.ashura);
    assert.equal(mergeSettings({ refreshMinutes: 40000 }).refreshMinutes, MAX_REFRESH_MINUTES);
    assert.equal(mergeSettings({ refreshMinutes: 1 }).refreshMinutes, MIN_REFRESH_MINUTES);
  });

  it("partial notification rules inherit missing defaults on toggle", () => {
    const partial = { k: { reached: true } } as unknown as Record<string, EventNotificationRule>;
    assert.deepEqual(setRuleToggle(partial, "k", "reached", false)["k"], { reached: false, advance: true });
    assert.deepEqual(setRuleToggle({}, "k", "reached", false)["k"], { reached: false, advance: true });
    assert.deepEqual(setRuleToggle({}, "calendar|ashura", "reached", false, CALENDAR_RULE_DEFAULTS)["calendar|ashura"], { reached: false, advance: false });
  });

  it("rule toggles preserve all unrelated fields and never mutate the input", () => {
    let rules: Record<string, { reached: boolean; advance: boolean }> = {};
    const history: Array<typeof rules> = [];
    for (let index = 0; index < 60; index++) {
      const key = randomPick(["prayer|Fajr", "prayer|Dhuhr", "calendar|ashura"]);
      const field = randomPick(["reached", "advance"] as const);
      const enabled = random() > 0.5;
      const snapshot = JSON.stringify(rules);
      rules = setRuleToggle(rules, key, field, enabled, key.startsWith("calendar|") ? { reached: true, advance: false } : EVENT_RULE_DEFAULTS);
      assert.equal(JSON.stringify(history[history.length - 1] ?? {}) === snapshot, true);
      history.push(rules);
      for (const other of Object.entries(history[history.length - 2] ?? {})) {
        if (other[0] === key) continue;
        assert.deepEqual(rules[other[0]], other[1]);
      }
      assert.equal(rules[key][field], enabled);
    }
  });

  it("coordinate and numeric parsing enforce finite ranges and reject blanks", () => {
    for (const value of ["", " ", "\t", "0x10", "1e1", "1.5", "NaN"]) {
      assert.equal(parseIntegerInput(value, -10, 10), null);
    }
    assert.equal(parseIntegerInput("5", Number.NaN, Number.NaN), null);
    assert.equal(parseIntegerInput("5", 0, Number.POSITIVE_INFINITY), null);
    assert.equal(parseIntegerInput("9007199254740993", 0, Number.MAX_SAFE_INTEGER), null);
    assert.equal(Object.is(parseIntegerInput("-0", 0, 10), -0), false);
    assert.ok(Number.isNaN(parseCoordinateInput("")));
    assert.ok(Number.isNaN(parseCoordinateInput("0x10")));
    assert.equal(parseCoordinateInput(" -74.0060 "), -74.006);
    assert.deepEqual(parseIpLocation({ latitude: 1, longitude: 2, city: "   " }), { coordinates: { latitude: 1, longitude: 2 }, name: "Approximate IP location" });
    for (let index = 0; index < 1000; index++) {
      const coordinate = { latitude: random() * 180 - 90, longitude: random() * 360 - 180 };
      assert.equal(validCoordinates(coordinate), Number.isFinite(coordinate.latitude) && Number.isFinite(coordinate.longitude) && Math.abs(coordinate.latitude) <= 90 && Math.abs(coordinate.longitude) <= 180);
    }
    assert.deepEqual(parseIpLocation({ latitude: " 12.5 ", longitude: "-33.25", city: "X" }), { coordinates: { latitude: 12.5, longitude: -33.25 }, name: "X" });
    assert.throws(() => parseIpLocation({ latitude: 0, longitude: 0 }), /placeholder/);
    assert.throws(() => parseIpLocation({ latitude: "NaN", longitude: 2 }), /invalid coordinates/);
  });

  it("calendar view fallback only labels valid Hijri months as Hijri", () => {
    const today = { year: 2026, month: 12 };
    for (let year = -2; year <= 5; year++) {
      for (let month = 0; month <= 13; month++) {
        const result = resolveCalendarView("hijri", year, month, today);
        if (year > 0 && month >= 1 && month <= 12) {
          assert.deepEqual(result, { mode: "hijri", year, month, fellBack: false });
        } else {
          assert.deepEqual(result, { mode: "gregorian", year: 2026, month: 12, fellBack: true });
        }
      }
    }
    assert.deepEqual(resolveCalendarView("gregorian", 1448, 6, today), { mode: "gregorian", year: 2026, month: 12, fellBack: false });
    assert.deepEqual(resolveCalendarView("hijri", Number.NaN, 6, today), { mode: "gregorian", year: 2026, month: 12, fellBack: true });
  });

  it("time wheel scroll mapping is exact and inverse for every row", () => {
    for (let count = 1; count <= 60; count++) {
      for (let index = 0; index < count; index++) {
        const scrollTop = timeWheelScrollTop(index);
        assert.equal(timeWheelIndexFromScroll(scrollTop, TIME_WHEEL_ROW_HEIGHT, count), index);
        assert.equal(clampTimeWheelIndex(index, count), index);
      }
      assert.equal(clampTimeWheelIndex(-1, count), 0);
      assert.equal(clampTimeWheelIndex(count, count), count - 1);
    }
    assert.equal(clampTimeWheelIndex(Number.NaN, 24), 0);
    assert.equal(clampTimeWheelIndex(99, 2.5), 1);
    assert.equal(timeWheelIndexFromScroll(Number.NaN, 38, 24), 0);
    assert.equal(timeWheelIndexFromScroll(9999, 38, 2.5), 1);
    assert.equal(timeWheelIndexFromScroll(0, 0, 24), 0);
    assert.equal(timeWheelIndexFromScroll(100, 38, 0), 0);
    assert.equal(timeWheelIndexFromScroll(100, 38, Number.NaN), 0);
  });
});
