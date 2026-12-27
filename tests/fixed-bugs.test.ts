import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { forAll, forAllAsync, type Rng } from "./property-harness";
import {
  calculateLastThird,
  calculateMidnight,
  calendarDateKey,
  fastingMarkers,
  fastingMarkersForWeekday,
  mapCalendarDates,
  nightTimeFromMinutes,
  normalizeCalendarDateKey,
  parseCalendarDate,
  type CalendarApiDate,
  type CalendarEntry,
} from "../src/calendar-data";
import { parseIpLocation, validCoordinates, type IpLocationPayload } from "../src/coordinates";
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
  buildConfiguredEvents,
  iqamaEventName,
  prayerDisplayName,
} from "../src/schedule-events";
import {
  jumuahRuleForSelection,
  jumuahRuleSelection,
  resolveJumuahTimes,
} from "../src/jumuah";
import type {
  CachedSchedule,
  CalendarHighlightSettings,
  Coordinates,
  EventNotificationRule,
  IqamaRule,
  JumuahRule,
  JumuahSettings,
  Schedule,
  Settings,
} from "../src/types";
import { CoalescedWriter, type WriterTimers } from "../src/persistence";
import {
  LruCache,
  RequestCache,
  calendarMonthCacheKey,
  monthKeyFromDateKey,
  relabelGregorianMonth,
  relabelHijriMonth,
  type HijriLabel,
} from "../src/calendar-cache";
import {
  MAX_CACHED_SCHEDULE_AGE_MS,
  isValidSchedule,
  usableCachedSchedule,
} from "../src/schedule-cache";
import { NotificationLedger } from "../src/notification-ledger";
import { parseCoordinateInput, parseIntegerInput } from "../src/settings-values";
import {
  CALENDAR_RULE_DEFAULTS,
  EVENT_RULE_DEFAULTS,
  setRuleToggle,
  type EventRuleField,
} from "../src/event-rules";
import { shouldShowHijriMonthReminder, specialDayNoticeKey } from "../src/hijri-reminders";
import { resolveCalendarView } from "../src/calendar-fallback";
import {
  HTTP_ATTEMPTS,
  HTTP_RETRY_DELAY_MS,
  fetchJson,
  isRetryableStatus,
  type HttpResult,
  type Sleep,
} from "../src/http";
import {
  HIJRI_MONTH_NAMES,
  HOLY_MONTH_HIGHLIGHT_IDS,
  SPECIAL_DAYS,
  SPECIAL_HIGHLIGHT_OPTIONS,
  findSpecialEventDate,
  firstSpecialDay,
  highlightColor,
  highlightsForDay,
  isSpecialHighlightEnabled,
  shouldNotifySpecialDay,
  specialDayNotice,
  specialDaysForDay,
  type HijriDateRef,
} from "../src/islamic-events";
import {
  TIME_WHEEL_ROW_HEIGHT,
  TIME_WHEEL_SPACER_ROWS,
  TIME_WHEEL_VISIBLE_ROWS,
  clampTimeWheelIndex,
  timeWheelIndexFromScroll,
  timeWheelScrollTop,
} from "../src/time-wheel";
import {
  countdown,
  createNextOccurrenceResolver,
  formatClock,
  formatClockText,
  formatTime,
  nextEvent,
  nextOccurrenceInstant,
  parseTime,
} from "../src/time";

// ---------------------------------------------------------------------------
// Repository and static-source helpers
// ---------------------------------------------------------------------------

function findRepoRoot(): string {
  const starts = [process.cwd(), dirname(fileURLToPath(import.meta.url))];
  for (const start of starts) {
    let current = resolve(start);
    for (let depth = 0; depth < 10; depth++) {
      if (existsSync(join(current, "manifest.json")) && existsSync(join(current, "src"))) return current;
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  throw new Error("Could not locate the repository root from tests.");
}

const repoRoot = findRepoRoot();
const fileCache = new Map<string, string>();

function readRepoFile(relativePath: string): string {
  const cached = fileCache.get(relativePath);
  if (cached !== undefined) return cached;
  const contents = readFileSync(join(repoRoot, relativePath), "utf8");
  fileCache.set(relativePath, contents);
  return contents;
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function extractBalanced(source: string, openIndex: number): string {
  if (source[openIndex] !== "{") throw new Error("Expected an opening brace.");
  let depth = 0;
  let index = openIndex;
  let body = "";
  while (index < source.length) {
    const char = source[index];
    if (char === "\"" || char === "'" || char === "`") {
      const quote = char;
      let cursor = index + 1;
      while (cursor < source.length) {
        const inner = source[cursor];
        if (inner === "\\") {
          cursor += 2;
          continue;
        }
        if (inner === quote) {
          cursor++;
          break;
        }
        cursor++;
      }
      body += source.slice(index, cursor);
      index = cursor;
      continue;
    }
    if (char === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index);
      const stop = end < 0 ? source.length : end;
      body += source.slice(index, stop);
      index = stop;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      const stop = end < 0 ? source.length : end + 2;
      body += source.slice(index, stop);
      index = stop;
      continue;
    }
    if (char === "{") {
      depth++;
      if (depth > 1) body += char;
    } else if (char === "}") {
      depth--;
      if (depth === 0) return body;
      body += char;
    } else {
      body += char;
    }
    index++;
  }
  throw new Error("Unbalanced braces in source.");
}

function braceEnd(source: string, openIndex: number): number {
  // Reuse the same lexical rules as extractBalanced without building a string.
  let depth = 0;
  let index = openIndex;
  while (index < source.length) {
    const char = source[index];
    if (char === "\"" || char === "'" || char === "`") {
      const quote = char;
      index++;
      while (index < source.length) {
        if (source[index] === "\\") { index += 2; continue; }
        if (source[index] === quote) { index++; break; }
        index++;
      }
      continue;
    }
    if (char === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index);
      index = end < 0 ? source.length : end;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end < 0 ? source.length : end + 2;
      continue;
    }
    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) return index;
    }
    index++;
  }
  return -1;
}

function mustFindMethodBody(source: string, name: string): string {
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9_$])${name}\\s*\\(`, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const openParen = source.indexOf("(", match.index);
    let depth = 0;
    let cursor = openParen;
    let closeParen = -1;
    while (cursor < source.length) {
      const char = source[cursor];
      if (char === "\"" || char === "'" || char === "`") {
        const quote = char;
        cursor++;
        while (cursor < source.length) {
          if (source[cursor] === "\\") { cursor += 2; continue; }
          if (source[cursor] === quote) { cursor++; break; }
          cursor++;
        }
        continue;
      }
      if (char === "(") depth++;
      if (char === ")") {
        depth--;
        if (depth === 0) { closeParen = cursor; break; }
      }
      cursor++;
    }
    if (closeParen < 0) continue;
    let after = closeParen + 1;
    while (after < source.length && /\s/.test(source[after])) after++;
    if (source[after] === ":") {
      after++;
      while (after < source.length) {
        const char = source[after];
        if (char === "{") {
          const end = braceEnd(source, after);
          if (end < 0) break;
          const content = source.slice(after + 1, end);
          if (/^\s*(?:readonly\s+)?[A-Za-z_$][\w$]*\??\s*:/.test(content)) {
            after = end + 1;
            while (after < source.length && /\s/.test(source[after])) after++;
            continue;
          }
          return content;
        }
        if (char === ";") break;
        if (char === "\"" || char === "'" || char === "`") {
          const quote = char;
          after++;
          while (after < source.length) {
            if (source[after] === "\\") { after += 2; continue; }
            if (source[after] === quote) { after++; break; }
            after++;
          }
          continue;
        }
        after++;
      }
      while (after < source.length && /\s/.test(source[after])) after++;
    }
    if (source[after] === "{") return extractBalanced(source, after);
  }
  throw new Error(`Could not find method definition ${name}.`);
}

function methodBody(source: string, name: string): string {
  return mustFindMethodBody(source, name);
}

function classBody(source: string, className: string): string {
  const index = source.indexOf(`class ${className}`);
  if (index < 0) throw new Error(`Could not find class ${className}.`);
  const brace = source.indexOf("{", index);
  if (brace < 0) throw new Error(`Could not find body for class ${className}.`);
  return extractBalanced(source, brace);
}

function callbackBody(source: string, needle: string): string {
  const index = source.indexOf(needle);
  if (index < 0) throw new Error(`Could not find ${needle}.`);
  const brace = source.indexOf("{", index + needle.length);
  if (brace < 0) throw new Error(`Could not find callback body for ${needle}.`);
  return extractBalanced(source, brace);
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

interface CssRule {
  selector: string;
  declarations: Record<string, string>;
  atRules: string[];
}

function parseCssDeclarations(body: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const part of body.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (property) declarations[property] = value;
  }
  return declarations;
}

function parseCss(source: string): CssRule[] {
  const css = stripCssComments(source);
  const rules: CssRule[] = [];
  const atRules: string[] = [];
  let buffer = "";
  let index = 0;
  while (index < css.length) {
    const char = css[index];
    if (char === "{") {
      const prelude = buffer.trim();
      buffer = "";
      if (prelude.startsWith("@")) {
        atRules.push(prelude);
        index++;
        continue;
      }
      const end = css.indexOf("}", index + 1);
      if (end < 0) break;
      rules.push({
        selector: prelude,
        declarations: parseCssDeclarations(css.slice(index + 1, end)),
        atRules: [...atRules],
      });
      index = end + 1;
      continue;
    }
    if (char === "}") {
      atRules.pop();
      buffer = "";
      index++;
      continue;
    }
    buffer += char;
    index++;
  }
  return rules;
}

const stylesCss = readRepoFile("styles.css");
const cssRules = parseCss(stylesCss);

function splitCssSelectors(selectorList: string): string[] {
  const selectors: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of selectorList) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) {
      if (current.trim()) selectors.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) selectors.push(current.trim());
  return selectors;
}

function cssRulesFor(selector: string, includeMedia = false): CssRule[] {
  return cssRules.filter(rule =>
    (includeMedia || rule.atRules.length === 0) &&
    splitCssSelectors(rule.selector).includes(selector),
  );
}

function cssDeclarations(selector: string, includeMedia = false): Record<string, string> {
  const rules = cssRulesFor(selector, includeMedia);
  if (rules.length === 0) throw new Error(`Missing CSS rule for ${selector}.`);
  return Object.assign({}, ...rules.map(rule => rule.declarations)) as Record<string, string>;
}

function splitCssTracks(value: string): string[] {
  const tracks: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (/\s/.test(char) && depth === 0) {
      if (current.trim()) tracks.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) tracks.push(current.trim());
  return tracks;
}

const mainTs = readRepoFile("main.ts");
const prayerTimesTs = readRepoFile("src/prayer-times.ts");
const calendarTs = readRepoFile("src/calendar.ts");
const locationTs = readRepoFile("src/location.ts");
const calendarCacheTs = readRepoFile("src/calendar-cache.ts");
const persistenceTs = readRepoFile("src/persistence.ts");
const httpTs = readRepoFile("src/http.ts");
const eslintConfig = readRepoFile("eslint.config.mjs");
const releaseWorkflow = readRepoFile(".github/workflows/release.yml");
// Fail loudly if a static fix repository file was moved.
assert.ok(mainTs.includes("class SalahPlugin"));
assert.ok(calendarCacheTs.includes("export class RequestCache"));
assert.ok(persistenceTs.includes("export class CoalescedWriter"));
assert.ok(httpTs.includes("export async function fetchJson"));

// ---------------------------------------------------------------------------
// Shared generators and test fixtures
// ---------------------------------------------------------------------------

const TIMEZONES = [
  "UTC",
  "Asia/Kolkata",
  "America/New_York",
  "Europe/London",
  "Australia/Lord_Howe",
  "Pacific/Chatham",
  "America/St_Johns",
  "Asia/Kathmandu",
  "America/Los_Angeles",
  "Africa/Cairo",
];

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function clockText(minutes: number): string {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`;
}

function makeSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    prayers: [
      { name: "Fajr", time: "05:00" },
      { name: "Sunrise", time: "06:00" },
      { name: "Dhuhr", time: "12:00" },
      { name: "Asr", time: "15:00" },
      { name: "Maghrib", time: "18:00" },
      { name: "Isha", time: "20:00" },
      { name: "Midnight", time: "23:30" },
      { name: "Tahajjud", time: "02:00" },
    ],
    hijriDate: "1 Ramadan 1447 AH",
    hijriNumeric: "01/09/1447",
    hijriMonth: "09",
    locationName: "Test",
    weekday: 1,
    ...overrides,
  };
}

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    coordinates: null,
    locationName: "Test",
    calculationMethod: 1,
    latitudeAdjustmentMethod: 0,
    hijriOffset: 0,
    hijriRollover: "maghrib",
    calendarMonthStyle: "hijri",
    refreshMinutes: 30,
    statusTemplate: "{next}",
    use24HourTime: false,
    statusBarVisible: true,
    notificationsEnabled: true,
    eventNotifications: {},
    notificationSound: false,
    notificationVolume: 0,
    notifiedTimeKeys: [],
    prayerReminderMinutes: 0,
    iqamaReminderMinutes: 0,
    countdownRedMinutes: 5,
    countdownNormalMinutes: 20,
    countdownRedColor: "#ff0000",
    countdownOrangeColor: "#ffa500",
    countdownNormalColor: "#ffffff",
    countdownNormalUsesTheme: true,
    iqama: {
      Fajr: { mode: "disabled" },
      Sunrise: { mode: "offset", minutes: 20 },
      Maghrib: { mode: "disabled" },
      Tahajjud: { mode: "offset", minutes: -5, from: "Fajr" },
      Isha: { mode: "fixed", time: "20:30" },
    },
    jumuah: {
      enabled: true,
      khutbah: { mode: "offset", minutes: 0, from: "Dhuhr" },
      iqama: { mode: "offset", minutes: 30, from: "Khutbah" },
    },
    calendarHighlights: {
      special: true,
      specialEvents: {},
      jummah: true,
      weekly: true,
      monthly: true,
      weekdays: {},
      colors: {},
    },
    newHijriMonthReminder: true,
    lastHijriMonthReminderKey: "",
    customTimes: [],
    prayerTimeOffsets: { Fajr: 0, Sunrise: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
    ...overrides,
  };
}

function makeApiDate(gregorian: { year: number; month: number; day: number }, hijriDay: number, hijriMonth: number, hijriYear = 1447, timings?: Record<string, string>): CalendarApiDate {
  const date = `${pad2(gregorian.day)}-${pad2(gregorian.month)}-${gregorian.year}`;
  return {
    timings: timings ?? { Fajr: "05:00", Sunrise: "06:00", Dhuhr: "12:00", Asr: "15:00", Maghrib: "18:00", Isha: "20:00" },
    date: {
      gregorian: {
        date,
        weekday: { en: "Sunday" },
        month: { number: gregorian.month, en: String(gregorian.month) },
        year: String(gregorian.year),
      },
      hijri: {
        date: `${pad2(hijriDay)}-${pad2(hijriMonth)}-${hijriYear}`,
        day: String(hijriDay),
        month: { number: hijriMonth, en: "Month" },
        year: String(hijriYear),
      },
    },
  };
}

function makeCalendarEntry(day: number, month: number, year: number, hijriDay: number, hijriMonth: number, hijriYear = 1447): CalendarEntry {
  const gregorian = new Date(year, month - 1, day);
  const api = makeApiDate({ year, month, day }, hijriDay, hijriMonth, hijriYear);
  return {
    api,
    gregorian,
    dateKey: `${year}-${month}-${day}`,
    hijriDay,
    hijriMonth,
    hijriYear,
  };
}

// ---------------------------------------------------------------------------
// Property harness self-check
// ---------------------------------------------------------------------------

describe("property harness", () => {
  it("is deterministic and reports the seed, case, and input on failure", () => {
    const first: number[] = [];
    const second: number[] = [];
    forAll({ seed: 1234, cases: 25 }, rng => rng.int(-1000, 1000), value => { first.push(value); });
    forAll({ seed: 1234, cases: 25 }, rng => rng.int(-1000, 1000), value => { second.push(value); });
    assert.deepEqual(first, second);

    assert.throws(
      () => forAll({ seed: 99, cases: 10, label: "self-check" }, rng => ({ token: rng.int(0, 100) }), value => {
        assert.notEqual(value.token, value.token);
      }),
      /self-check — property failed \(seed=99, case=0, caseSeed=\d+\)[\s\S]*input: \{"token":\d+\}/,
    );
  });

  it("generates repeatable values from a given case seed", () => {
    forAll({ seed: 2026, cases: 20 }, rng => rng.string(12), value => {
      assert.equal(value.length, 12);
      assert.match(value, /^[\x20-\x7e]+$/);
    });
  });
});

// ---------------------------------------------------------------------------
// 1.0.1 time-picker geometry + CSS mirror
// ---------------------------------------------------------------------------

describe("1.0.1 time picker five-row geometry and padded Gregorian dates", () => {
  it("keeps five visible rows, two spacers, and 38px mirrored in CSS", () => {
    assert.equal(TIME_WHEEL_VISIBLE_ROWS, 5);
    assert.equal(TIME_WHEEL_SPACER_ROWS, 2);
    assert.equal(TIME_WHEEL_ROW_HEIGHT, 38);
    assert.equal(TIME_WHEEL_SPACER_ROWS, (TIME_WHEEL_VISIBLE_ROWS - 1) / 2);

    const picker = cssDeclarations(".salah-wheel-picker");
    assert.equal(picker["--salah-time-row-height"], `${TIME_WHEEL_ROW_HEIGHT}px`);
    assert.equal(picker["--salah-time-visible-rows"], String(TIME_WHEEL_VISIBLE_ROWS));
    assert.equal(picker["--salah-time-spacer-rows"], String(TIME_WHEEL_SPACER_ROWS));
    const wheel = cssDeclarations(".salah-time-wheel");
    assert.match(wheel.height ?? "", /calc\(var\(--salah-time-row-height\) \* var\(--salah-time-visible-rows\)\)/);
    const spacer = cssDeclarations(".salah-time-wheel-spacer");
    assert.match(spacer.height ?? "", /calc\(var\(--salah-time-row-height\) \* var\(--salah-time-spacer-rows\)\)/);
    const snap = cssDeclarations(".salah-time-wheel");
    assert.equal(snap["scroll-snap-type"], "y mandatory");
    assert.equal(cssDeclarations(".salah-time-wheel-item")["scroll-snap-align"], "center");
  });

  it("rests every generated index exactly on a row for arbitrary row heights and item counts", () => {
    forAll({ seed: 0x101, cases: 300, label: "time wheel geometry" }, rng => ({
      rowHeight: rng.int(20, 80),
      itemCount: rng.int(1, 60),
      rawIndex: rng.int(-5, 70),
      jitterFraction: rng.float(-0.49, 0.49),
    }), ({ rowHeight, itemCount, rawIndex, jitterFraction }) => {
      const index = Math.max(0, Math.min(itemCount - 1, Math.trunc(rawIndex)));
      assert.equal(clampTimeWheelIndex(rawIndex, itemCount), index);
      assert.equal(clampTimeWheelIndex(index, itemCount), index);
      const top = timeWheelScrollTop(index, rowHeight);
      assert.equal(top, index * rowHeight);
      assert.equal(timeWheelIndexFromScroll(top, rowHeight, itemCount), index);
      const jittered = top + jitterFraction * rowHeight;
      assert.equal(timeWheelIndexFromScroll(jittered, rowHeight, itemCount), index);
    });
  });

  it("clamps out-of-range scroll positions and degenerate item counts", () => {
    forAll({ seed: 0x102, cases: 200, label: "time wheel clamping" }, rng => ({
      rowHeight: rng.int(18, 90),
      itemCount: rng.int(1, 60),
      overshootRows: rng.int(1, 100),
      deficitRows: rng.int(1, 100),
    }), ({ rowHeight, itemCount, overshootRows, deficitRows }) => {
      assert.equal(timeWheelIndexFromScroll(-overshootRows * rowHeight, rowHeight, itemCount), 0);
      assert.equal(timeWheelIndexFromScroll((itemCount - 1 + overshootRows) * rowHeight, rowHeight, itemCount), itemCount - 1);
      assert.equal(timeWheelIndexFromScroll(-deficitRows * rowHeight, rowHeight, 0), 0);
      assert.equal(clampTimeWheelIndex(5, 0), 0);
      assert.equal(clampTimeWheelIndex(5, Number.NaN), 0);
      assert.equal(clampTimeWheelIndex(5, Number.POSITIVE_INFINITY), 0);
    });
  });

  it("formats shifted Gregorian dates with zero padding and round-trips arbitrary offsets", () => {
    forAll({ seed: 0x103, cases: 300, label: "padded Gregorian shift" }, rng => {
      const year = rng.int(1901, 2200);
      const month = rng.int(1, 12);
      const day = rng.int(1, daysInMonth(year, month));
      return {
        year,
        month,
        day,
        offset: rng.int(-5000, 5000),
        padded: rng.bool(),
      };
    }, ({ year, month, day, offset, padded }) => {
      const input = padded ? `${pad2(day)}-${pad2(month)}-${year}` : `${day}-${month}-${year}`;
      const expected = new Date(Date.UTC(year, month - 1, day + offset));
      const expectedText = `${pad2(expected.getUTCDate())}-${pad2(expected.getUTCMonth() + 1)}-${expected.getUTCFullYear()}`;
      const shifted = shiftGregorianDate(input, offset);
      assert.equal(shifted, expectedText);
      assert.match(shifted, /^\d{2}-\d{2}-\d{4}$/);
      const parsed = parseCalendarDate(shifted);
      assert.equal(parsed.getFullYear(), expected.getUTCFullYear());
      assert.equal(parsed.getMonth() + 1, expected.getUTCMonth() + 1);
      assert.equal(parsed.getDate(), expected.getUTCDate());
      const canonicalInput = `${pad2(day)}-${pad2(month)}-${year}`;
      assert.equal(shiftGregorianDate(shifted, -offset), canonicalInput);
    });
  });

  it("rejects impossible Gregorian dates and non-integer offsets", () => {
    forAll({ seed: 0x104, cases: 100, label: "invalid Gregorian shift" }, rng => ({
      year: rng.int(2000, 2030),
      month: rng.pick([0, 13, -1, 2]),
      day: rng.pick([0, 30, 31, 32] as number[]),
      offset: rng.bool() ? 1 : 1.5,
    }), ({ year, month, day, offset }) => {
      if (!Number.isInteger(offset)) {
        assert.throws(() => shiftGregorianDate(`01-01-${year}`, offset), /Invalid Gregorian/);
        return;
      }
      const impossible = month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month === 2 ? 2 : 1);
      if (impossible) {
        const text = `${pad2(day)}-${pad2(month)}-${year}`;
        assert.throws(() => shiftGregorianDate(text, offset), /Invalid Gregorian/);
      }
    });
  });
});

// ---------------------------------------------------------------------------
// 1.0.2 / 1.0.3 status bar click handling and command delegation
// ---------------------------------------------------------------------------

describe("1.0.2 and 1.0.3 status bar click, menu, and modal delegation", () => {
  it("ignores non-primary status-bar clicks before opening the schedule", () => {
    const clickBody = callbackBody(mainTs, "this.statusBar.onClickEvent");
    assert.match(clickBody, /\bevent\.button\s*!==\s*0\b/);
    const buttonGuard = clickBody.indexOf("event.button");
    const openSchedule = clickBody.indexOf("openSchedule");
    assert.ok(buttonGuard >= 0 && openSchedule > buttonGuard, "button guard must run before openSchedule");
    assert.ok(clickBody.slice(0, buttonGuard).includes("return") || clickBody.slice(buttonGuard, openSchedule).includes("return"));
    assert.match(normalizeWhitespace(mainTs), /registerDomEvent\(this\.statusBar, "contextmenu", \(event\) => \{ event\.preventDefault\(\); this\.openStatusBarMenu\(event\); \}\)/);
  });

  it("routes every quick action and modal button through registered command IDs", () => {
    const onloadBody = methodBody(mainTs, "onload");
    for (const id of ["edit-iqama-times", "set-hijri-offset", "open-prayer-calendar", "display-prayer-times"]) {
      assert.ok(onloadBody.includes(`id: "${id}"`), `missing command ${id}`);
    }
    const calendarCommand = onloadBody.slice(onloadBody.indexOf('id: "open-prayer-calendar"'), onloadBody.indexOf('id: "toggle-status-bar-visibility"'));
    assert.match(calendarCommand, /name: "Open Calendar"/);
    assert.equal(calendarCommand.includes("Open prayer calendar"), false);

    const menuBody = methodBody(mainTs, "openStatusBarMenu");
    for (const id of ["edit-iqama-times", "set-hijri-offset", "open-prayer-calendar", "display-prayer-times"]) {
      assert.ok(menuBody.includes(`executeCommand("${id}")`), `menu missing executeCommand(${id})`);
    }
    const modalBody = classBody(mainTs, "ScheduleModal");
    for (const id of ["edit-iqama-times", "set-hijri-offset", "open-prayer-calendar"]) {
      assert.ok(modalBody.includes(`executeCommand("${id}")`), `modal missing executeCommand(${id})`);
    }
  });
});

// ---------------------------------------------------------------------------
// 1.0.4 / 1.0.6 CSS compatibility and 1.0.7 / 1.0.3 / 1.1.0 / 1.3.2 layout fixes
// ---------------------------------------------------------------------------

describe("1.0.4 and 1.0.6 CSS compatibility fixes", () => {
  it("removes !important and partially supported CSS features from styles.css", () => {
    const css = stripCssComments(stylesCss);
    assert.equal(/!important\b/.test(css), false);
    assert.equal(/(?:^|[;{])\s*(?:-webkit-)?mask-image\s*:/i.test(css), false);
    assert.equal(/(?:^|[;{])\s*scrollbar-width\s*:/i.test(css), false);
    assert.equal(/display\s*:\s*contents\b/i.test(css), false);
    // Status-bar hiding and time-period hiding use scoped two-class selectors.
    assert.equal(cssDeclarations(".status-bar .salah-hijri-status.salah-status-hidden").display, "none");
    assert.equal(cssDeclarations(".salah-wheel-picker .salah-time-period.salah-time-period-hidden").display, "none");
  });

  it("keeps gradient wheel fades and flex calendar rows without forbidden features", () => {
    const before = cssDeclarations(".salah-time-wheels::before");
    const after = cssDeclarations(".salah-time-wheels::after");
    assert.equal(before["pointer-events"], "none");
    assert.equal(after["pointer-events"], "none");
    assert.match(before.background ?? "", /linear-gradient\(to bottom/);
    assert.match(after.background ?? "", /linear-gradient\(to top/);
    const row = cssDeclarations(".salah-calendar-time-row");
    assert.equal(row.display, "flex");
    assert.equal(row["justify-content"], "space-between");
    assert.match(cssDeclarations(".salah-calendar-time-row span:last-child")["text-align"] ?? "", /right/);
  });
});

describe("1.0.3, 1.0.7, 1.1.0, and 1.3.2 layout and visual regressions", () => {
  it("right-aligns the single schedule table's prayer-time column", () => {
    const table = cssDeclarations(".salah-schedule-table");
    assert.equal(table["border-collapse"], "collapse");
    assert.equal(table["font-variant-numeric"], "tabular-nums");
    const prayerTime = cssDeclarations(".salah-schedule-prayer-time");
    assert.equal(prayerTime["text-align"], "right");
    assert.equal(prayerTime["white-space"], "nowrap");
    const iqamaTime = cssDeclarations(".salah-schedule-iqama-time");
    assert.equal(iqamaTime["text-align"], "left");
    assert.match(iqamaTime["padding-left"] ?? "", /var\(--size-4-2\)/);
    const modal = classBody(mainTs, "ScheduleModal");
    assert.equal((modal.match(/createEl\("table", \{ cls: "salah-schedule-table" \}\)/g) ?? []).length, 1);
  });

  it("uses a fixed-layout Iqama table and labels the Tahajjud base as Offset from Fajr", () => {
    const iqamaTable = cssDeclarations(".salah-iqama-table");
    assert.equal(iqamaTable["table-layout"], "fixed");
    assert.equal(iqamaTable.width, "100%");
    assert.equal(cssDeclarations(".salah-iqama-table td.salah-iqama-rule")["width"], "12.5rem");
    assert.equal(cssDeclarations(".salah-iqama-buttons")["flex"], "0 0 4.2rem");
    assert.ok(mainTs.includes("Offset from Fajr"));
    assert.equal(mainTs.includes("Offset from dawn"), false);
    assert.ok(mainTs.includes("function renderIqamaTable("));
    assert.ok(classBody(mainTs, "IqamaEditorModal").includes("renderIqamaTable(this.app, this.contentEl, this.workingIqama, this.workingJumuah"));
    const settingsTab = classBody(mainTs, "SalahSettingsTab");
    assert.match(normalizeWhitespace(settingsTab), /renderIqamaTable\(this\.app, container, this\.plugin\.settings\.iqama, this\.plugin\.settings\.jumuah/);
  });

  it("keeps the event-notification grid scrollable and shrinking on narrow screens", () => {
    const modalContent = cssDeclarations(".salah-notification-modal .modal-content");
    assert.equal(modalContent["flex-direction"], "column");
    assert.equal(modalContent.overflow, "hidden");
    assert.match(modalContent["max-height"] ?? "", /100vh/);
    const grid = cssDeclarations(".salah-notification-grid");
    assert.equal(grid.overflow, "auto");
    assert.equal(grid["min-height"], "0");
    const rowTemplates = cssRules
      .filter(rule => rule.selector === ".salah-notification-row" && rule.declarations["grid-template-columns"])
      .map(rule => rule.declarations["grid-template-columns"]);
    assert.ok(rowTemplates.length >= 3, "expected base plus narrow-screen row rules");
    for (const template of rowTemplates) {
      const tracks = splitCssTracks(template);
      assert.equal(tracks.length, 3);
      assert.match(tracks[0], /^minmax\(/);
      assert.match(tracks[0], /1fr\)$/);
      for (const fixed of tracks.slice(1)) {
        assert.match(fixed, /^\d+(?:\.\d+)?rem$/);
        const rem = Number(fixed.replace("rem", ""));
        assert.ok(rem <= 9, `fixed notification column too wide: ${fixed}`);
      }
    }
    assert.ok(cssRules.some(rule => rule.selector === ".salah-notification-row" && rule.atRules.some(at => at.includes("@media"))));
  });

  it("keeps the calendar grid footprint stable and highlights today accessibly", () => {
    const calendar = readRepoFile("src/calendar.ts");
    assert.ok(calendar.includes("index < 42"));
    assert.ok(calendar.includes("cells < 42"));
    const day = cssDeclarations(".salah-calendar-day");
    const empty = cssDeclarations(".salah-calendar-empty");
    const placeholder = cssDeclarations(".salah-calendar-placeholder");
    assert.equal(day["min-height"], empty["min-height"]);
    assert.equal(day["min-height"], placeholder["min-height"]);
    assert.equal(day["box-shadow"], "none");
    assert.equal(cssDeclarations(".salah-calendar-grid button.salah-calendar-day")["box-shadow"], "none");
    assert.ok(cssRules.some(rule => rule.selector.includes(".salah-calendar-today") && rule.atRules.some(at => at.includes("@media")) === false && /border-color\s*:\s*var\(--interactive-accent\)/.test(stylesCss)));
    assert.match(normalizeWhitespace(calendar), /cell\.setAttr\("aria-current", "date"\)/);
  });

  it("records project branding and lint checks in configuration and release workflow", () => {
    for (const brand of ["Hijri", "Iqama", "Salah", "Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha", "Tahajjud", "Jumu'ah", "Khutbah"]) {
      assert.ok(eslintConfig.includes(`"${brand}"`), `eslint brands missing ${brand}`);
    }
    assert.equal(mainTs.includes("Object.fromEntries"), false);
    assert.match(eslintConfig, /\.agents\/\*\*/);
    assert.ok(releaseWorkflow.includes("npm run lint:obsidian"));
    assert.ok(releaseWorkflow.indexOf("npm run lint:obsidian") < releaseWorkflow.indexOf("npm run build"));
  });
});

// ---------------------------------------------------------------------------
// 1.0.4 IP location hardening + 1.3.2 pending lookup guards
// ---------------------------------------------------------------------------

describe("1.0.4 IP location validation, timeouts, placeholders, and failure hint", () => {
  it("accepts exactly finite in-range coordinates", () => {
    const extremes = [-Infinity, -181, -180, -90, -1, -0, 0, 1, 90, 91, 180, 181, Number.NaN, Number.POSITIVE_INFINITY];
    forAll({ seed: 0x140, cases: 300, label: "coordinate validation" }, rng => ({
      latitude: rng.bool(0.35) ? rng.pick(extremes) : rng.float(-200, 200),
      longitude: rng.bool(0.35) ? rng.pick(extremes) : rng.float(-250, 250),
    }), ({ latitude, longitude }) => {
      const expected = Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
        Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
      assert.equal(validCoordinates({ latitude, longitude }), expected);
    });
    assert.equal(validCoordinates({ latitude: 0, longitude: 0 }), true);
    assert.equal(validCoordinates({ latitude: -90, longitude: 180 }), true);
  });

  it("coerces numeric strings, builds names, and rejects missing, null, out-of-range, and 0,0 payloads", () => {
    const nameParts = [undefined, "", "Hyderabad", "Telangana", "India"] as const;
    forAll({ seed: 0x141, cases: 250, label: "IP payload parsing" }, rng => {
      const latitude = rng.float(-90, 90);
      const longitude = rng.float(-180, 180);
      const asString = rng.bool();
      const city = rng.pick(nameParts);
      const region = rng.pick(nameParts);
      const country = rng.pick(nameParts);
      const countryName = rng.pick(nameParts);
      return { latitude: Math.abs(latitude) < 0.001 ? 12.34 : latitude, longitude: Math.abs(longitude) < 0.001 ? 56.78 : longitude, asString, city, region, country, countryName };
    }, ({ latitude, longitude, asString, city, region, country, countryName }) => {
      const payload: IpLocationPayload = {
        latitude: asString ? ` ${String(latitude)} ` : latitude,
        longitude: asString ? String(longitude) : longitude,
        city,
        region,
        country,
        country_name: countryName,
      };
      const parsed = parseIpLocation(payload);
      assert.equal(parsed.coordinates.latitude, latitude);
      assert.equal(parsed.coordinates.longitude, longitude);
      const pieces = [city, region, country || countryName].filter(Boolean);
      assert.equal(parsed.name, pieces.length ? pieces.join(", ") : "Approximate IP location");
    });

    const invalidPayloads: unknown[] = [
      {},
      { latitude: null, longitude: 78.47 },
      { latitude: 17.38, longitude: null },
      { latitude: undefined, longitude: undefined },
      { latitude: "", longitude: "78.47" },
      { latitude: "   ", longitude: "78.47" },
      { latitude: "not-a-number", longitude: 78.47 },
      { latitude: 91, longitude: 78.47 },
      { latitude: -91, longitude: 78.47 },
      { latitude: 17.38, longitude: 181 },
      { latitude: 17.38, longitude: Number.NaN },
      { latitude: Number.POSITIVE_INFINITY, longitude: 78.47 },
    ];
    for (const payload of invalidPayloads) {
      assert.throws(() => parseIpLocation(payload as IpLocationPayload), /invalid coordinates/);
    }
    for (const payload of [
      { latitude: 0, longitude: 0 },
      { latitude: "0", longitude: "0" },
      { latitude: -0, longitude: 0 },
      { latitude: " 0 ", longitude: " -0 " },
    ]) {
      assert.throws(() => parseIpLocation(payload), /placeholder/);
    }
  });

  it("has per-provider 10-second timeouts, HTTP status checks, raced providers, and explicit failure notice", () => {
    const normalized = normalizeWhitespace(locationTs);
    assert.match(locationTs, /const PROVIDER_TIMEOUT_MS\s*=\s*10_000\s*;/);
    assert.ok(normalized.includes("timed out after ${PROVIDER_TIMEOUT_MS / 1000} seconds."));
    assert.ok(normalized.includes("PROVIDER_TIMEOUT_MS, )") || normalized.includes("PROVIDER_TIMEOUT_MS)"));
    assert.match(normalized, /window\.clearTimeout\(timer\); resolve\(value\)/);
    assert.match(normalized, /window\.clearTimeout\(timer\); reject\(error instanceof Error/);
    assert.match(normalized, /if \(response\.status < 200 \|\| response\.status >= 300\) throw new Error\(`HTTP \$\{response\.status\}\.`\)/);
    assert.match(normalized, /providers\.map\(provider => withTimeout\(provider\.load\(\), provider\.name\)/);
    assert.match(normalized, /await firstSuccessful\(attempts\)/);
    assert.ok(normalized.includes("throw new Error(\"No IP location provider returned valid coordinates.\")"));
    const detectAgain = normalizeWhitespace(methodBody(mainTs, "detectAgain"));
    assert.ok(detectAgain.includes("Automatic location detection failed. Enter latitude and longitude in plugin settings."));
    assert.ok(detectAgain.includes("this.renderStatus();"));
    const renderStatus = normalizeWhitespace(methodBody(mainTs, "renderStatus"));
    assert.ok(renderStatus.includes("this.showStatusMessage(\"Salah: set location\");"));
  });

  it("prevents late IP lookups from overwriting manual locations or writing after unload", () => {
    const detectBody = normalizeWhitespace(methodBody(mainTs, "detectAgain"));
    assert.match(detectBody, /const requestId = \+\+this\.locationRequestId;/);
    assert.match(detectBody, /if \(this\.unloaded \|\| requestId !== this\.locationRequestId\) return;/);
    const guard = detectBody.indexOf("if (this.unloaded || requestId !== this.locationRequestId) return;");
    const write = detectBody.indexOf("this.settings.coordinates = result.coordinates;");
    assert.ok(guard > 0 && write > guard);
    const cancel = detectBody.indexOf("this.cancelQueuedRefresh();");
    assert.ok(cancel > guard && cancel < write);
    assert.ok(detectBody.includes("this.settings.cachedSchedule = null;"));
    assert.ok(detectBody.includes("this.scheduleCoordinates = null;"));

    const setLocation = normalizeWhitespace(methodBody(mainTs, "setLocation"));
    assert.match(setLocation, /if \(!validCoordinates\(coordinates\)\) \{ new Notice\("[^"]*Coordinates must be latitude/);
    assert.ok(setLocation.includes("return;"));
    const supersede = setLocation.indexOf("this.locationRequestId++;");
    const cancelManual = setLocation.indexOf("this.cancelQueuedRefresh();");
    const writeManual = setLocation.indexOf("this.settings.coordinates = coordinates;");
    assert.ok(supersede > 0 && cancelManual > supersede && writeManual > cancelManual);
    assert.ok(setLocation.includes("this.settings.locationName = name || \"Manual location\";"));
    assert.ok(setLocation.includes("this.scheduleCoordinates = null;"));
    assert.ok(setLocation.includes("this.settings.cachedSchedule = null;"));
  });

  it("debounces location search and discards stale responses on newer input or close", () => {
    const picker = readRepoFile("src/location-picker.ts");
    const normalized = normalizeWhitespace(picker);
    assert.match(picker, /private searchVersion = 0;/);
    assert.match(normalized, /const version = \+\+this\.searchVersion;/);
    assert.ok((normalized.match(/if \(version !== this\.searchVersion\) return \[\];/g) ?? []).length >= 2);
    assert.ok(normalized.includes("this.resolveDebounce?.();"));
    const closeBody = normalizeWhitespace(methodBody(picker, "onClose"));
    assert.ok(closeBody.includes("this.searchVersion++;"));
    assert.ok(closeBody.includes("window.clearTimeout(this.debounceTimer);"));
    assert.ok(closeBody.includes("this.resolveDebounce?.();"));
    assert.ok(normalized.includes("Number.isFinite(place.latitude) && Number.isFinite(place.longitude)"));
  });
});

// ---------------------------------------------------------------------------
// 1.0.4 / 1.3.1 midnight and Last Third from next Fajr + trailing annotations
// ---------------------------------------------------------------------------

describe("1.0.4 and 1.3.1 Islamic midnight and Last Third from next Fajr", () => {
  it("computes night fractions from Maghrib to the following Fajr for every minute pair", () => {
    forAll({ seed: 0x131, cases: 400, label: "night fractions" }, rng => ({
      evening: rng.int(0, 1439),
      morning: rng.int(0, 1439),
    }), ({ evening, morning }) => {
      const eveningText = clockText(evening);
      const morningText = clockText(morning);
      const nightLength = morning > evening ? morning - evening : morning + 1440 - evening;
      const midpoint = formatTime(evening + Math.floor(nightLength * (1 / 2)));
      const lastThird = formatTime(evening + Math.floor(nightLength * (2 / 3)));
      assert.equal(calculateMidnight(eveningText, morningText), midpoint);
      assert.equal(calculateLastThird(eveningText, morningText), lastThird);
      assert.equal(nightTimeFromMinutes(evening, morning, 1 / 2), midpoint);
      assert.equal(nightTimeFromMinutes(evening, morning, 2 / 3), lastThird);
      assert.match(midpoint, /^\d{2}:\d{2}$/);
      assert.match(lastThird, /^\d{2}:\d{2}$/);
      const midOffset = (parseTime(midpoint) as number - evening + 1440) % 1440;
      const thirdOffset = (parseTime(lastThird) as number - evening + 1440) % 1440;
      assert.ok(midOffset <= nightLength);
      assert.ok(thirdOffset >= midOffset);
      assert.ok(thirdOffset < nightLength || nightLength <= 1);
    });
    // A passed Fajr (04:53) after Maghrib uses the next day's night rather than morning-to-morning.
    assert.equal(calculateMidnight("18:12", "04:53"), "23:32");
    assert.equal(calculateLastThird("18:12", "04:53"), "01:19");
    assert.notEqual(calculateMidnight("18:12", "04:53"), formatTime(Math.floor(18 * 60 + 12 + (4 * 60 + 53 - 18 * 60 - 12) / 2)));
    const events = buildConfiguredEvents(makeSchedule(), makeSettings());
    assert.ok(events.some(event => event.name === "Midnight" && event.time === "23:30"));
    assert.ok(events.some(event => event.name === "Last Third" && event.time === "02:00"));
    assert.equal(events.some(event => event.name === "Midnight Iqama" || event.name === "Last Third Iqama"), false);
  });

  it("ignores trailing timezone annotations in API times for night math, rollover, and Jumu'ah", () => {
    const annotations = [" (IST)", " (EET)", " (UTC+5:30)", " (GMT-04:00)", " (PKT)", " "];
    forAll({ seed: 0x132, cases: 200, label: "trailing timezone annotations" }, rng => ({
      evening: rng.int(0, 1439),
      morning: rng.int(0, 1439),
      annotation: rng.pick(annotations),
      offset: rng.int(-120, 120),
      currentMinutes: rng.int(0, 1439),
    }), ({ evening, morning, annotation, offset, currentMinutes }) => {
      const eveningText = clockText(evening);
      const morningText = clockText(morning);
      const eveningAnnotated = `${eveningText}${annotation}`;
      const morningAnnotated = `${morningText}${annotation}`;
      assert.equal(calculateMidnight(eveningAnnotated, morningAnnotated), calculateMidnight(eveningText, morningText));
      assert.equal(calculateLastThird(eveningAnnotated, morningAnnotated), calculateLastThird(eveningText, morningText));
      assert.equal(
        hijriAdjustmentForNow(offset, "maghrib", currentMinutes, eveningAnnotated),
        hijriAdjustmentForNow(offset, "maghrib", currentMinutes, eveningText),
      );
      const base: JumuahSettings = {
        enabled: true,
        khutbah: { mode: "offset", minutes: 0, from: "Dhuhr" },
        iqama: { mode: "offset", minutes: 30, from: "Khutbah" },
      };
      assert.deepEqual(
        resolveJumuahTimes(base, [{ name: "Dhuhr", time: `12:15${annotation}` }]),
        resolveJumuahTimes(base, [{ name: "Dhuhr", time: "12:15" }]),
      );
    });
    for (const invalid of ["24:00 (IST)", "18:60 (IST)", "bad (IST)", "6:5 (IST)"]) {
      assert.equal(calculateMidnight(invalid, "04:53"), null);
      assert.equal(calculateLastThird("18:12", invalid), null);
    }
  });

  it("requests tomorrow's Fajr in both the daily schedule and calendar details", () => {
    const normalizedPrayerTimes = normalizeWhitespace(prayerTimesTs);
    assert.match(normalizedPrayerTimes, /loadFajrMinutes\(settings, shiftGregorianDate\(locationDate, 1\), forceRefresh\)/);
    assert.match(normalizedPrayerTimes, /prayers\.Midnight = nightTimeFromMinutes\(maghrib, nextFajr, 1 \/ 2\)/);
    assert.match(normalizedPrayerTimes, /prayers\.Tahajjud = nightTimeFromMinutes\(maghrib, nextFajr, 2 \/ 3\)/);
    assert.match(normalizedPrayerTimes, /value \?\? fajr/);
    assert.match(normalizedPrayerTimes, /return fajr;/);

    const normalizedCalendar = normalizeWhitespace(calendarTs);
    assert.ok(normalizedCalendar.includes("const nextDate = shiftGregorianDate(entry.api.date.gregorian.date, 1);"));
    assert.ok(normalizedCalendar.includes("const nextFajr = (await this.nextDayFajr(entry)) ?? fajr;"));
    assert.ok(normalizedCalendar.includes("const midnight = calculateMidnight(maghrib, nextFajr);"));
    assert.ok(normalizedCalendar.includes("const lastThird = calculateLastThird(maghrib, nextFajr);"));
    assert.equal(normalizedCalendar.includes("calculateMidnight(maghrib, fajr)"), false);
    assert.equal(normalizedCalendar.includes("calculateLastThird(maghrib, fajr)"), false);
    const nextDayFajr = normalizeWhitespace(methodBody(calendarTs, "nextDayFajr"));
    assert.ok(nextDayFajr.includes("this.entries.find(item => item.dateKey === nextKey)"));
    assert.ok(nextDayFajr.includes("this.fetchCalendarMonth(\"calendar\", year, month)"));
    assert.ok(nextDayFajr.includes("return null;"));
  });
});

// ---------------------------------------------------------------------------
// 1.1.0 / 1.3.1 / 1.3.2 civil-midnight calendar labels and location dates
// ---------------------------------------------------------------------------

describe("1.1.0 and 1.3.1 calendar civil-midnight labels and location-local today", () => {
  it("keeps the calendar independent of the schedule's Maghrib rollover", () => {
    const constructorBody = normalizeWhitespace(methodBody(calendarTs, "constructor"));
    assert.ok(constructorBody.includes("this.seedHijriMonth(settings.hijriRollover === \"midnight\" ? currentHijriDate : undefined);"));
    assert.equal(constructorBody.includes("this.seedHijriMonth(currentHijriDate)"), false);
    assert.equal((calendarTs.match(/\bhijriRollover\b/g) ?? []).length, 1);
    assert.equal(calendarTs.includes("hijriAdjustmentForNow"), false);
    assert.equal(calendarTs.includes("\"maghrib\""), false);

    const loadMonth = normalizeWhitespace(methodBody(calendarTs, "loadMonth"));
    assert.ok(loadMonth.includes("const offset = this.settings.hijriOffset || 0;"));
    assert.ok(loadMonth.includes("relabelHijriMonth(targetEntries, offset, entriesByDate)"));
    assert.ok(loadMonth.includes("relabelGregorianMonth(baseEntries, offset, labels)"));
    assert.equal(loadMonth.includes("hijriRollover"), false);
    assert.equal(loadMonth.includes("rollover"), false);
  });

  it("resolves calendar today and month boundaries from the saved location timezone", () => {
    const todayParts = normalizeWhitespace(methodBody(calendarTs, "todayParts"));
    assert.ok(todayParts.includes("locationDateParts(new Date(), this.timeZone)"));
    for (const name of ["constructor", "findCurrentHijriMonth", "selectMode", "goToToday"]) {
      const body = normalizeWhitespace(methodBody(calendarTs, name));
      assert.ok(body.includes("todayParts()"), `${name} should use location-local todayParts()`);
      assert.equal(body.includes(".getFullYear()"), false, `${name} should not use device year`);
      assert.equal(body.includes(".getMonth()"), false, `${name} should not use device month`);
    }
    assert.match(normalizeWhitespace(mainTs), /new PrayerCalendarModal\(\s*this\.app, this\.settings, this\.schedule\?\.hijriNumeric, \(\) => void this\.persistSettings\(\), this\.schedule\?\.timezone,?\s*\)\.open\(\)/);
  });

  it("strips trailing provider timezone annotations when formatting calendar rows", () => {
    const parseClockMinutes = normalizeWhitespace(methodBody(calendarTs, "parseClockMinutes"));
    assert.ok(parseClockMinutes.includes("const match = /^(\\d{1,2}):(\\d{2})/.exec(value);"));
    assert.equal(parseClockMinutes.includes("$"), false);
    const displayTime = normalizeWhitespace(methodBody(calendarTs, "displayTime"));
    assert.ok(displayTime.includes("return minutes === null ? value : formatClock(minutes, use24Hour);"));
    const renderDetails = normalizeWhitespace(methodBody(calendarTs, "renderDetails"));
    assert.ok(renderDetails.includes("displayTime(value, this.settings.use24HourTime)"));
    assert.ok(renderDetails.includes("displayTime(jumuah.khutbah, this.settings.use24HourTime)"));
    assert.equal(calendarTs.includes("parseTime"), false);
    assert.equal(normalizeWhitespace(mainTs).includes("const khutbah = khutbahEvent ? displayClock(khutbahEvent.time, use24Hour) : \"—\";"), true);
  });

  it("maps 29/30-day API months, sorts entries, forecasts fasting markers, and rejects impossible values", () => {
    forAll({ seed: 0x1103, cases: 120, label: "calendar API month mapping" }, rng => {
      const year = rng.int(2020, 2030);
      const month = rng.pick([1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      const length = rng.pick([29, 30] as const);
      const hijriMonth = rng.int(1, 12);
      const hijriYear = rng.int(1400, 1500);
      const dates = Array.from({ length }, (_, index) => makeApiDate({ year, month, day: index + 1 }, index + 1, hijriMonth, hijriYear));
      return { dates, shuffled: rng.shuffle(dates), length, hijriMonth, hijriYear };
    }, ({ shuffled, length, hijriMonth, hijriYear }) => {
      const entries = mapCalendarDates(shuffled);
      assert.equal(entries.length, length);
      assert.equal(entries[0].hijriDay, 1);
      assert.equal(entries[entries.length - 1].hijriDay, length);
      for (const entry of entries) {
        assert.equal(entry.hijriMonth, hijriMonth);
        assert.equal(entry.hijriYear, hijriYear);
        assert.equal(entry.dateKey, calendarDateKey(entry.gregorian));
        assert.equal(normalizeCalendarDateKey(entry.api.date.gregorian.date), entry.dateKey);
      }
      for (let index = 1; index < entries.length; index++) {
        assert.ok(entries[index - 1].gregorian.getTime() < entries[index].gregorian.getTime());
      }
      assert.deepEqual(entries.map(entry => entry.hijriDay), Array.from({ length }, (_, index) => index + 1));
    });
    const badApiDates: CalendarApiDate[] = [
      makeApiDate({ year: 2026, month: 3, day: 1 }, 0, 9),
      makeApiDate({ year: 2026, month: 3, day: 1 }, 31, 9),
      makeApiDate({ year: 2026, month: 3, day: 1 }, 1, 0),
      makeApiDate({ year: 2026, month: 3, day: 1 }, 1, 13),
      { ...makeApiDate({ year: 2026, month: 3, day: 1 }, 1, 9), date: { ...makeApiDate({ year: 2026, month: 3, day: 1 }, 1, 9).date, gregorian: { ...makeApiDate({ year: 2026, month: 3, day: 1 }, 1, 9).date.gregorian, date: "31-02-2026" } } },
    ];
    for (const bad of badApiDates) assert.throws(() => mapCalendarDates([bad]));
    forAll({ seed: 0x1104, cases: 200, label: "fasting markers" }, rng => ({
      hijriDay: rng.int(0, 32),
      weekday: rng.int(0, 6),
      year: rng.int(2020, 2030),
      month: rng.int(1, 12),
      day: rng.int(1, 28),
    }), ({ hijriDay, weekday, year, month, day }) => {
      const expected = {
        monthly: hijriDay >= 13 && hijriDay <= 15,
        weekly: weekday === 1 || weekday === 4,
        jummah: weekday === 5,
      };
      assert.deepEqual(fastingMarkersForWeekday(hijriDay, weekday), expected);
      const date = new Date(year, month - 1, day);
      assert.deepEqual(fastingMarkers(date, hijriDay), fastingMarkersForWeekday(hijriDay, date.getDay()));
    });
  });

  it("relabels Hijri and Gregorian months by explicit offset without mutating inputs", () => {
    const addDays = (year: number, month: number, day: number, amount: number): { year: number; month: number; day: number } => {
      const date = new Date(Date.UTC(year, month - 1, day + amount));
      return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
    };
    const entryFromDate = (parts: { year: number; month: number; day: number }, hijriDay: number, hijriMonth: number): CalendarEntry =>
      makeCalendarEntry(parts.day, parts.month, parts.year, hijriDay, hijriMonth);

    forAll({ seed: 0x1101, cases: 120, label: "calendar month relabel" }, rng => {
      const offset = rng.pick([-4, -3, -2, -1, 0, 1, 2, 3, 4]);
      const start = { year: rng.int(2022, 2028), month: rng.int(1, 12), day: rng.int(1, 27) };
      const targets = Array.from({ length: rng.int(1, 6) }, (_, index) => {
        const parts = addDays(start.year, start.month, start.day, index);
        return entryFromDate(parts, rng.int(1, 30), rng.int(1, 12));
      });
      const includeShifted = targets.map(() => rng.bool(0.7));
      const shiftedLabels = targets.map(() => ({ day: rng.int(1, 30), month: rng.int(1, 12), year: rng.int(1440, 1450) }));
      const hijriMode = rng.bool();
      return { offset, targets, includeShifted, shiftedLabels, hijriMode };
    }, ({ offset, targets, includeShifted, shiftedLabels, hijriMode }) => {
      const originalSnapshot = JSON.stringify(targets);
      if (offset === 0) {
        assert.equal(relabelHijriMonth(targets, 0, new Map()), targets);
        assert.equal(relabelGregorianMonth(targets, 0, new Map()), targets);
        assert.equal(JSON.stringify(targets), originalSnapshot);
        return;
      }
      if (hijriMode) {
        const entriesByDate = new Map<string, CalendarEntry>();
        const expected = targets.map((target, index) => {
          if (!includeShifted[index]) return target;
          const shiftedText = shiftGregorianDate(target.api.date.gregorian.date, -offset);
          const shiftedParts = normalizeCalendarDateKey(shiftedText);
          if (!shiftedParts) throw new Error("bad shifted date");
          const [year, monthText, dayText] = shiftedParts.split("-");
          const shiftedDateParts = { year: Number(year), month: Number(monthText), day: Number(dayText) };
          const label = shiftedLabels[index];
          const shiftedEntry = entryFromDate(shiftedDateParts, label.day, label.month);
          shiftedEntry.hijriYear = label.year;
          entriesByDate.set(shiftedParts, shiftedEntry);
          return {
            ...shiftedEntry,
            hijriDay: target.hijriDay,
            hijriMonth: target.hijriMonth,
            hijriYear: target.hijriYear,
          };
        });
        const result = relabelHijriMonth(targets, offset, entriesByDate);
        assert.deepEqual(result, expected);
        for (const [index, item] of result.entries()) {
          assert.equal(item.hijriDay, targets[index].hijriDay);
          assert.equal(item.hijriMonth, targets[index].hijriMonth);
          assert.equal(item.hijriYear, targets[index].hijriYear);
        }
        assert.equal(JSON.stringify(targets), originalSnapshot);
      } else {
        const labels = new Map<string, HijriLabel>();
        const expected = targets.map((entry, index) => {
          if (!includeShifted[index]) return entry;
          const shiftedText = shiftGregorianDate(entry.api.date.gregorian.date, offset);
          const key = normalizeCalendarDateKey(shiftedText);
          if (!key) throw new Error("bad shifted date");
          const label = shiftedLabels[index];
          labels.set(key, label);
          return { ...entry, hijriDay: label.day, hijriMonth: label.month, hijriYear: label.year };
        });
        const result = relabelGregorianMonth(targets, offset, labels);
        assert.deepEqual(result, expected);
        assert.equal(JSON.stringify(targets), originalSnapshot);
      }
    });
  });

  it("falls back from an unknown Hijri month to the current Gregorian month", () => {
    const invalidYears = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY];
    const invalidMonths = [0, 13, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY];
    forAll({ seed: 0x1102, cases: 250, label: "calendar view fallback" }, rng => {
      const mode = rng.pick(["hijri", "gregorian"] as const);
      const validHijri = rng.bool(0.45);
      const hijriYear = validHijri ? rng.int(1000, 1600) : rng.pick(invalidYears);
      const hijriMonth = validHijri ? rng.int(1, 12) : rng.pick(invalidMonths);
      const today = { year: rng.int(2000, 2100), month: rng.int(1, 12) };
      return { mode, hijriYear, hijriMonth, today };
    }, ({ mode, hijriYear, hijriMonth, today }) => {
      const snapshot = { ...today };
      const expected = mode === "hijri" && Number.isInteger(hijriYear) && hijriYear > 0 && Number.isInteger(hijriMonth) && hijriMonth >= 1 && hijriMonth <= 12
        ? { mode: "hijri", year: hijriYear, month: hijriMonth, fellBack: false }
        : { mode: "gregorian", year: today.year, month: today.month, fellBack: mode === "hijri" };
      assert.deepEqual(resolveCalendarView(mode, hijriYear, hijriMonth, today), expected);
      assert.deepEqual(today, snapshot);
    });
    const findCurrent = normalizeWhitespace(methodBody(calendarTs, "findCurrentHijriMonth"));
    assert.ok(findCurrent.includes("const view = resolveCalendarView(requestedMode, this.currentHijriYear, this.currentHijriMonth, today);"));
    assert.ok(findCurrent.includes("if (view.fellBack) new Notice(\"Couldn't determine the Hijri month; showing Gregorian months.\", 10_000);"));
  });
});

// ---------------------------------------------------------------------------
// 1.1.0 / 1.3.2 Jumu'ah resolution, cycles, Friday events, disabled Khutbah dash
// ---------------------------------------------------------------------------

function parseJumuahClock(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

function expectedJumuahTimes(settings: JumuahSettings, prayers: Array<{ name: string; time: string }>): { khutbah: string | null; iqama: string | null } {
  const resolveRule = (key: "khutbah" | "iqama", visited: Set<"khutbah" | "iqama">): string | null => {
    if (!settings.enabled || visited.has(key)) return null;
    const rule = key === "khutbah" ? settings.khutbah : settings.iqama;
    if (rule.mode === "disabled") return null;
    if (rule.mode === "fixed") {
      const minutes = parseJumuahClock(rule.time);
      return minutes === null ? null : formatTime(minutes);
    }
    const nextVisited = new Set(visited);
    nextVisited.add(key);
    let baseText: string | null;
    if (rule.from === "Dhuhr") {
      const dhuhr = prayers.find(prayer => prayer.name === "Dhuhr");
      const minutes = parseJumuahClock(dhuhr?.time);
      baseText = minutes === null ? null : formatTime(minutes);
    } else {
      baseText = resolveRule(rule.from === "Khutbah" ? "khutbah" : "iqama", nextVisited);
    }
    const baseMinutes = parseJumuahClock(baseText);
    return baseMinutes === null ? null : formatTime(baseMinutes + rule.minutes);
  };
  return {
    khutbah: resolveRule("khutbah", new Set()),
    iqama: resolveRule("iqama", new Set()),
  };
}

function randomJumuahRule(rng: Rng, kind: "khutbah" | "iqama"): JumuahRule {
  const mode = rng.pick(["disabled", "fixed", "offset"] as const);
  if (mode === "disabled") return { mode: "disabled" };
  if (mode === "fixed") {
    const times = kind === "khutbah"
      ? ["13:00", "9:05", "25:00", "12:60", "bad", "00:00", "23:59"]
      : ["13:30", "8:15", "24:00", "12:60", "", "23:59"];
    return { mode: "fixed", time: rng.pick(times) };
  }
  const from = rng.pick(["Dhuhr", "Khutbah", "Jumuah"] as const);
  return { mode: "offset", minutes: rng.int(-1500, 1500), from };
}

function expectedJumuahSelection(selection: string, current: JumuahRule, defaultFrom: "Dhuhr" | "Khutbah" | "Jumuah"): JumuahRule {
  const minutes = current.mode === "offset" ? current.minutes : 0;
  if (selection === "fixed") return current.mode === "fixed" ? current : { mode: "fixed", time: "13:00" };
  if (selection.startsWith("offset-")) {
    const target = selection.slice("offset-".length);
    let from: "Dhuhr" | "Khutbah" | "Jumuah";
    if (target === "dhuhr") from = "Dhuhr";
    else if (target === "khutbah") from = defaultFrom === "Dhuhr" ? "Dhuhr" : "Khutbah";
    else if (target === "jumuah") from = defaultFrom === "Khutbah" ? "Khutbah" : "Jumuah";
    else from = defaultFrom;
    return { mode: "offset", minutes, from };
  }
  return { mode: "disabled" };
}

describe("1.1.0 and 1.3.2 Jumu'ah cycles, disabled dash, and Friday schedule rows", () => {
  it("resolves arbitrary Jumu'ah rules with cycle detection matching the reference semantics", () => {
    forAll({ seed: 0x1201, cases: 300, label: "Jumu'ah resolution" }, rng => {
      const settings: JumuahSettings = {
        enabled: rng.bool(0.85),
        khutbah: randomJumuahRule(rng, "khutbah"),
        iqama: randomJumuahRule(rng, "iqama"),
      };
      const prayers: Array<{ name: string; time: string }> = [];
      if (rng.bool(0.85)) {
        const times = ["12:15", "12:15 (IST)", "9:05", "25:00", "bad", "00:00", "23:45"];
        prayers.push({ name: "Dhuhr", time: rng.pick(times) });
      }
      if (rng.bool(0.3)) prayers.push({ name: "Fajr", time: "05:00" });
      return { settings, prayers };
    }, ({ settings, prayers }) => {
      const actual = resolveJumuahTimes(settings, prayers);
      assert.deepEqual(actual, expectedJumuahTimes(settings, prayers));
      assert.equal(actual.khutbah === null || /^\d{2}:\d{2}$/.test(actual.khutbah), true);
      assert.equal(actual.iqama === null || /^\d{2}:\d{2}$/.test(actual.iqama), true);
      if (!settings.enabled) assert.deepEqual(actual, { khutbah: null, iqama: null });
      if (settings.khutbah.mode === "disabled") assert.equal(actual.khutbah, null);
      if (settings.iqama.mode === "disabled") assert.equal(actual.iqama, null);
      if (settings.khutbah.mode === "fixed") {
        const minutes = parseJumuahClock(settings.khutbah.time);
        assert.equal(actual.khutbah, settings.enabled && minutes !== null ? formatTime(minutes) : null);
      }
    });
    const dhuhr = [{ name: "Dhuhr", time: "12:15" }];
    assert.deepEqual(resolveJumuahTimes({
      enabled: true,
      khutbah: { mode: "offset", minutes: 5, from: "Jumuah" },
      iqama: { mode: "offset", minutes: 5, from: "Khutbah" },
    }, dhuhr), { khutbah: null, iqama: null });
    assert.deepEqual(resolveJumuahTimes({
      enabled: true,
      khutbah: { mode: "offset", minutes: 5, from: "Khutbah" },
      iqama: { mode: "offset", minutes: 10, from: "Dhuhr" },
    }, dhuhr), { khutbah: null, iqama: "12:25" });
  });

  it("round-trips dropdown selections without losing minute offsets", () => {
    const selections = ["fixed", "disabled", "offset-dhuhr", "offset-khutbah", "offset-jumuah", "offset-unknown", "bogus", ""];
    forAll({ seed: 0x1202, cases: 300, label: "Jumu'ah rule selection" }, rng => ({
      selection: rng.pick(selections),
      current: randomJumuahRule(rng, rng.bool() ? "khutbah" : "iqama"),
      defaultFrom: rng.pick(["Dhuhr", "Khutbah", "Jumuah"] as const),
    }), ({ selection, current, defaultFrom }) => {
      assert.deepEqual(jumuahRuleForSelection(selection, current, defaultFrom), expectedJumuahSelection(selection, current, defaultFrom));
      const roundTrip = jumuahRuleForSelection(jumuahRuleSelection(current), current, defaultFrom);
      assert.deepEqual(roundTrip, expectedJumuahSelection(jumuahRuleSelection(current), current, defaultFrom));
    });
    assert.deepEqual(
      jumuahRuleForSelection("offset-jumuah", { mode: "offset", minutes: 10, from: "Khutbah" }, "Khutbah"),
      { mode: "offset", minutes: 10, from: "Khutbah" },
    );
    assert.deepEqual(
      jumuahRuleForSelection("offset-khutbah", { mode: "offset", minutes: 10, from: "Dhuhr" }, "Dhuhr"),
      { mode: "offset", minutes: 10, from: "Dhuhr" },
    );
  });

  it("builds configured events for arbitrary settings, including Friday Dhuhr plus Jumu'ah", () => {
    const prayerNames = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha", "Midnight", "Tahajjud"];
    const invalidTimes = ["24:00", "bad", "", "12:60", "9:5", "1234"];
    forAll({ seed: 0x1203, cases: 150, label: "configured events" }, rng => {
      const weekday = rng.int(0, 6);
      const prayers = prayerNames.map(name => ({
        name,
        time: rng.bool(0.08) ? rng.pick(invalidTimes) : clockText(rng.int(0, 1439)),
      }));
      const iqama: Record<string, IqamaRule> = {};
      for (const name of [...prayerNames, "Sunset"]) {
        if (!rng.bool(0.55)) continue;
        const mode = rng.pick(["disabled", "fixed", "offset"] as const);
        if (mode === "disabled") iqama[name] = { mode: "disabled" };
        else if (mode === "fixed") iqama[name] = { mode: "fixed", time: clockText(rng.int(0, 1439)) };
        else iqama[name] = { mode: "offset", minutes: rng.int(-300, 300), ...(name === "Tahajjud" ? { from: rng.pick(["Fajr", "Tahajjud"] as const) } : {}) };
      }
      const customTimes = Array.from({ length: rng.int(0, 3) }, () => ({
        name: rng.pick([" Evening ", "   ", "Fajr", "Bad", "Custom"]),
        time: rng.bool(0.75) ? clockText(rng.int(0, 1439)) : rng.pick(invalidTimes),
      }));
      const jumuah: JumuahSettings = {
        enabled: rng.bool(),
        khutbah: randomJumuahRule(rng, "khutbah"),
        iqama: randomJumuahRule(rng, "iqama"),
      };
      const settings = makeSettings({ iqama, jumuah, customTimes });
      return { schedule: makeSchedule({ weekday, prayers }), settings };
    }, ({ schedule, settings }) => {
      const events = buildConfiguredEvents(schedule, settings);
      const expected: Array<{ name: string; time: string; kind: "prayer" | "iqama" | "custom" }> = schedule.prayers.map(prayer => ({
        name: prayerDisplayName(prayer.name),
        time: prayer.time,
        kind: "prayer",
      }));
      if (schedule.weekday === 5 && settings.jumuah.enabled) {
        const jumuah = resolveJumuahTimes(settings.jumuah, schedule.prayers);
        if (jumuah.khutbah) expected.push({ name: "Khutbah", time: jumuah.khutbah, kind: "prayer" });
        if (jumuah.iqama) expected.push({ name: "Jumu'ah Iqama", time: jumuah.iqama, kind: "iqama" });
      }
      for (const [name, rule] of Object.entries(settings.iqama)) {
        if (name === "Sunset" || rule.mode === "disabled") continue;
        const baseName = rule.mode === "offset" && name === "Tahajjud" && rule.from === "Fajr" ? "Fajr" : name;
        const base = schedule.prayers.find(prayer => prayer.name === baseName);
        let time = "";
        if (rule.mode === "fixed") time = rule.time;
        else if (rule.mode === "offset" && base) {
          const baseMinutes = parseTime(base.time);
          if (baseMinutes !== null) time = formatTime(baseMinutes + rule.minutes);
        }
        if (time) expected.push({ name: iqamaEventName(name), time, kind: "iqama" });
      }
      for (const custom of settings.customTimes) {
        if (custom.name.trim() && parseTime(custom.time) !== null) {
          expected.push({ name: custom.name.trim(), time: custom.time, kind: "custom" });
        }
      }
      assert.deepEqual(events, expected);
      assert.equal(events.some(event => event.name === "Sunset Iqama"), false);
      const baseNames = events.filter(event => event.kind === "prayer" && schedule.prayers.some(prayer => prayerDisplayName(prayer.name) === event.name));
      assert.ok(baseNames.length >= schedule.prayers.length);
      if (schedule.weekday === 5) {
        const hasDhuhr = events.some(event => event.kind === "prayer" && event.name === "Dhuhr");
        if (schedule.prayers.some(prayer => prayer.name === "Dhuhr")) assert.equal(hasDhuhr, true);
      } else {
        assert.equal(events.some(event => event.kind !== "custom" && (event.name === "Khutbah" || event.name === "Jumu'ah Iqama")), false);
      }
      for (const event of events.filter(item => item.kind === "custom")) {
        assert.equal(event.name, event.name.trim());
        assert.notEqual(parseTime(event.time), null);
      }
      // A disabled Khutbah is omitted (the UI renders a dash), never substituted with Dhuhr.
      const khutbahDisabled = makeSettings({
        ...settings,
        jumuah: { enabled: true, khutbah: { mode: "disabled" }, iqama: { mode: "offset", minutes: 30, from: "Dhuhr" } },
      });
      const friday = buildConfiguredEvents(makeSchedule({ weekday: 5 }), khutbahDisabled);
      assert.equal(friday.some(event => event.name === "Khutbah"), false);
      assert.ok(friday.some(event => event.name === "Dhuhr"));
      assert.ok(friday.some(event => event.name === "Jumu'ah Iqama" && event.time === "12:30"));
    });
  });

  it("renders an em dash, never Dhuhr's time, when Khutbah is disabled", () => {
    const lines = normalizeWhitespace(methodBody(mainTs, "scheduleLines"));
    assert.ok(lines.includes("const khutbah = khutbahEvent ? displayClock(khutbahEvent.time, use24Hour) : \"—\";"));
    assert.equal(lines.includes("khutbahEvent?.time ?? prayer.time"), false);
    const scheduleModal = normalizeWhitespace(methodBody(classBody(mainTs, "ScheduleModal"), "onOpen"));
    assert.ok(scheduleModal.includes("khutbahEvent ? displayClock(khutbahEvent.time, use24Hour) : \"—\""));
    assert.equal(scheduleModal.includes("khutbahEvent?.time ?? prayer.time"), false);
    const details = normalizeWhitespace(methodBody(calendarTs, "renderDetails"));
    assert.ok(details.includes("jumuah.khutbah ? displayTime(jumuah.khutbah, this.settings.use24HourTime) : \"—\""));
    assert.ok(details.includes("jumuah.iqama ? displayTime(jumuah.iqama, this.settings.use24HourTime) : \"—\""));
    assert.equal(details.includes("khutbah ?? prayer.time"), false);
  });
});

// ---------------------------------------------------------------------------
// 1.1.0 / 1.3.2 Islamic calendar highlights, reminders, and notice keys
// ---------------------------------------------------------------------------

describe("1.1.0 and 1.3.2 Islamic calendar events, notices, and month reminders", () => {
  it("keeps special-day definitions and first-day notification rules consistent", () => {
    const ids = new Set<string>();
    for (const definition of SPECIAL_DAYS) {
      assert.equal(ids.has(definition.id), false, `duplicate special id ${definition.id}`);
      ids.add(definition.id);
      assert.ok(definition.month >= 1 && definition.month <= 12);
      assert.ok(definition.days.length > 0);
      assert.equal(Number.isInteger(definition.priority) && definition.priority >= 1, true);
      assert.ok(definition.notice.name.length > 0);
      for (let index = 0; index < definition.days.length; index++) {
        const day = definition.days[index];
        assert.ok(day >= 1 && day <= 30);
        if (index > 0) assert.ok(day > definition.days[index - 1]);
      }
      assert.equal(firstSpecialDay(definition), definition.days[0]);
      assert.equal(firstSpecialDay(definition), Math.min(...definition.days));
      for (const day of definition.days) {
        assert.equal(shouldNotifySpecialDay(definition, day), definition.notify === "each" || day === definition.days[0]);
      }
    }
    forAll({ seed: 0x1302, cases: 360, label: "special days lookup" }, rng => ({
      month: rng.int(0, 13),
      day: rng.int(0, 32),
    }), ({ month, day }) => {
      const actual = specialDaysForDay(day, month).map(item => item.id);
      const expected = SPECIAL_DAYS.filter(definition => definition.month === month && definition.days.includes(day)).map(definition => definition.id);
      assert.deepEqual(actual, expected);
    });
    assert.equal(HIJRI_MONTH_NAMES.length, 12);
    for (const option of SPECIAL_HIGHLIGHT_OPTIONS) {
      assert.ok(option.label.length > 0);
      assert.ok(SPECIAL_DAYS.some(definition => definition.id === option.id));
    }
  });

  it("formats special-day notices for single days and period starts", () => {
    forAll({ seed: 0x1303, cases: 150, label: "special day notice" }, rng => {
      const definition = rng.pick(SPECIAL_DAYS);
      const day = rng.pick(definition.days);
      const monthIndex = definition.month - 1;
      return { definition, day, monthName: HIJRI_MONTH_NAMES[monthIndex] };
    }, ({ definition, day, monthName }) => {
      const notice = specialDayNotice(definition, day, monthName);
      const date = `${day} ${monthName}`;
      if (definition.id === "eid-fitr-potential") {
        assert.equal(notice, `Today may be Eid al-Fitr (${date}).`);
      } else if (definition.notice.kind === "start") {
        assert.equal(notice, `${definition.notice.name} begins today (${date}).`);
      } else {
        assert.equal(notice, `Today is ${definition.notice.name} (${date}).`);
      }
    });
  });

  it("highlights days by category, event toggles, weekdays, and custom colours in priority order", () => {
    forAll({ seed: 0x1304, cases: 250, label: "calendar highlights" }, rng => {
      const specialEvents: Record<string, boolean> = {};
      for (const option of SPECIAL_HIGHLIGHT_OPTIONS) {
        if (rng.bool(0.7)) specialEvents[option.id] = rng.bool(0.8);
      }
      const weekdays: Record<string, boolean> = {};
      for (let weekday = 0; weekday < 7; weekday++) {
        if (rng.bool(0.35)) weekdays[String(weekday)] = true;
      }
      const colors: Record<string, string> = {};
      if (rng.bool(0.5)) colors[rng.pick(SPECIAL_HIGHLIGHT_OPTIONS).id] = rng.pick(["#123456", "#abcdef", "#000000"]);
      const settings: CalendarHighlightSettings = {
        special: rng.bool(0.8),
        specialEvents,
        jummah: rng.bool(0.8),
        weekly: rng.bool(0.8),
        monthly: rng.bool(0.8),
        weekdays,
        colors,
      };
      return {
        settings,
        day: { hijriDay: rng.int(1, 30), hijriMonth: rng.int(1, 12), weekday: rng.int(0, 6) },
      };
    }, ({ settings, day }) => {
      const expected: Array<{ id: string; label: string; color: string; priority: number }> = [];
      if (settings.special) {
        for (const definition of specialDaysForDay(day.hijriDay, day.hijriMonth)) {
          if (!isSpecialHighlightEnabled(settings, definition.id)) continue;
          expected.push({ id: definition.id, label: definition.name, color: highlightColor(settings, definition.id), priority: definition.priority });
        }
      }
      const markers = fastingMarkersForWeekday(day.hijriDay, day.weekday);
      if (settings.monthly && markers.monthly) {
        expected.push({ id: "monthly", label: "Ayyam al-Bid fast", color: highlightColor(settings, "monthly"), priority: 1 });
      }
      if (settings.weekly && markers.weekly) {
        expected.push({ id: "weekly", label: "Weekly fast", color: highlightColor(settings, "weekly"), priority: 1 });
      }
      if (settings.jummah && markers.jummah) {
        expected.push({ id: "jummah", label: "Jumu'ah", color: highlightColor(settings, "jummah"), priority: 2 });
      }
      if (settings.weekdays[String(day.weekday)]) {
        const id = "weekday-" + day.weekday;
        expected.push({ id, label: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][day.weekday], color: highlightColor(settings, id), priority: 1 });
      }
      const sorted = expected
        .map((highlight, index) => ({ highlight, index }))
        .sort((left, right) => right.highlight.priority - left.highlight.priority || left.index - right.index)
        .map(item => item.highlight);
      const actual = highlightsForDay(day, settings);
      assert.deepEqual(actual, sorted);
      for (let index = 1; index < actual.length; index++) {
        assert.ok(actual[index - 1].priority >= actual[index].priority);
      }
      assert.equal(new Set(actual.map(item => item.id)).size, actual.length);
      for (const highlight of actual) assert.ok(highlight.color.length > 0);
      assert.equal(highlightColor(settings, "unknown-highlight"), "var(--interactive-accent)");
    });
  });

  it("finds the closest next and previous special-event notification day", () => {
    const compare = (left: HijriDateRef, right: HijriDateRef): number =>
      left.year - right.year || left.month - right.month || left.day - right.day;
    const notifyDays = (definition: (typeof SPECIAL_DAYS)[number]): number[] =>
      definition.notify === "first" ? [firstSpecialDay(definition)] : definition.days;
    forAll({ seed: 0x1305, cases: 400, label: "special event navigation" }, rng => ({
      reference: { year: rng.int(1, 1500), month: rng.int(1, 12), day: rng.int(1, 30) },
      direction: rng.pick([1, -1] as const),
    }), ({ reference, direction }) => {
      const actual = findSpecialEventDate(reference, direction);
      let expected: HijriDateRef | null = null;
      for (const definition of SPECIAL_DAYS) {
        for (let year = Math.max(1, reference.year - 2); year <= reference.year + 2; year++) {
          for (const day of notifyDays(definition)) {
            const candidate = { year, month: definition.month, day };
            const comparison = compare(candidate, reference);
            if (direction > 0 ? comparison <= 0 : comparison >= 0) continue;
            if (!expected) {
              expected = candidate;
              continue;
            }
            const distance = compare(candidate, expected);
            if (direction > 0 ? distance < 0 : distance > 0) expected = candidate;
          }
        }
      }
      assert.deepEqual(actual, expected);
      if (actual) {
        assert.equal(direction > 0 ? compare(actual, reference) > 0 : compare(actual, reference) < 0, true);
        assert.equal(
          SPECIAL_DAYS.some(definition => definition.month === actual.month && notifyDays(definition).includes(actual.day)),
          true,
        );
      }
    });
    assert.deepEqual(findSpecialEventDate({ year: 1, month: 1, day: 1 }, -1), null);
  });

  it("keys calendar notices by Hijri day and new-month reminders once per Hijri month", () => {
    const formatHijri = (day: number, month: number, year: number, padded: boolean): string =>
      `${padded ? pad2(day) : day}/${padded ? pad2(month) : month}/${String(year).padStart(4, "0")}`;
    forAll({ seed: 0x1306, cases: 300, label: "special notice keys" }, rng => {
      const day = rng.int(1, 30);
      const month = rng.int(1, 12);
      const year = rng.int(1, 1500);
      const id = rng.pick([...SPECIAL_DAYS.map(item => item.id), "custom"]);
      return { day, month, year, id, padded: rng.bool() };
    }, ({ day, month, year, id, padded }) => {
      const hijri = formatHijri(day, month, year, padded);
      const expected = `hijri|${year}-${pad2(month)}-${pad2(day)}|calendar|${id}`;
      assert.equal(specialDayNoticeKey(hijri, id), expected);
      assert.equal(specialDayNoticeKey(formatHijri(day, month, year, !padded), id), expected);
      assert.notEqual(specialDayNoticeKey(formatHijri(day === 30 ? 29 : day + 1, month, year, padded), id), expected);
      assert.notEqual(specialDayNoticeKey(formatHijri(day, month === 12 ? 1 : month + 1, year, padded), id), expected);
      assert.notEqual(specialDayNoticeKey(hijri, id + "-other"), expected);
    });
    for (const invalid of ["", "0/1/1448", "31/1/1448", "1/0/1448", "1/13/1448", "1/1/0000", "01-01-1448", "1/1/14480", " 01/01/1448", "01/01/1448 "]) {
      assert.equal(specialDayNoticeKey(invalid, "ashura"), null, `special key ${JSON.stringify(invalid)}`);
    }
    for (const invalid of ["", "0/1/1448", "31/1/1448", "1/0/1448", "1/13/1448", "1/1/0000", "01-01-1448", " 01/01/1448"]) {
      assert.equal(shouldShowHijriMonthReminder(invalid, 8, true, ""), null, `month reminder ${JSON.stringify(invalid)}`);
    }

    forAll({ seed: 0x1307, cases: 300, label: "new month reminder policy" }, rng => {
      const day = rng.bool(0.6) ? 1 : rng.int(1, 30);
      const month = rng.int(1, 12);
      const year = rng.int(1, 1500);
      const hour = rng.int(0, 23);
      const enabled = rng.bool(0.8);
      const key = `${year}-${pad2(month)}`;
      const lastShownKey = rng.pick(["", key, `${year - 1}-${pad2(month)}`, "2020-01"]);
      return { hijri: formatHijri(day, month, year, rng.bool()), day, month, year, hour, enabled, key, lastShownKey };
    }, ({ hijri, day, month, year, hour, enabled, key, lastShownKey }) => {
      const expected = enabled && hour >= 3 && day === 1 && month >= 1 && month <= 12 && year >= 1 && key !== lastShownKey ? key : null;
      assert.equal(shouldShowHijriMonthReminder(hijri, hour, enabled, lastShownKey), expected);
      if (expected) {
        assert.equal(shouldShowHijriMonthReminder(hijri, hour, enabled, expected), null);
        assert.equal(shouldShowHijriMonthReminder(hijri, hour, enabled, ""), expected);
      }
    });
    const key = shouldShowHijriMonthReminder("01/04/1448", 3, true, "");
    assert.equal(key, "1448-04");
    assert.equal(shouldShowHijriMonthReminder("1/4/1448", 2, true, ""), null);
    assert.equal(shouldShowHijriMonthReminder("1/4/1448", 3, false, ""), null);
    assert.equal(shouldShowHijriMonthReminder("1/4/1448", 3, true, "1448-04"), null);
  });

  it("migrates legacy holy-month highlight settings and renders all four starts", () => {
    assert.deepEqual(HOLY_MONTH_HIGHLIGHT_IDS, [
      "holy-month-muharram",
      "holy-month-rajab",
      "holy-month-dhu-al-qidah",
      "holy-month-dhu-al-hijjah",
    ]);
    const settingsSource = readRepoFile("src/settings.ts");
    for (const id of HOLY_MONTH_HIGHLIGHT_IDS) {
      const definition = SPECIAL_DAYS.find(item => item.id === id);
      assert.ok(definition);
      assert.equal(definition.days[0], 1);
      assert.ok(definition.name.includes("Holy Month"));
      const option = SPECIAL_HIGHLIGHT_OPTIONS.find(item => item.id === id);
      assert.ok(option);
      assert.equal(option.label, definition.name);
    }
    const normalized = normalizeWhitespace(settingsSource);
    assert.ok(normalized.includes("for (const id of HOLY_MONTH_HIGHLIGHT_IDS)"));
    assert.ok(normalized.includes("legacySpecialEvents?.[\"holy-month\"]"));
    assert.ok(normalized.includes("delete specialEvents[\"holy-month\"]") || normalized.includes("delete highlights.specialEvents[\"holy-month\"]") || normalized.includes("delete this.settings.calendarHighlights.specialEvents[\"holy-month\"]"));
  });
});

// ---------------------------------------------------------------------------
// 1.3.2 notification rule toggles, ledger, blank inputs, and 24-hour formats
// ---------------------------------------------------------------------------

describe("1.3.2 notification toggles, ledger, blank inputs, and 24-hour formatting", () => {
  it("updates one notification column without mutating saved rules or resetting the other column", () => {
    forAll({ seed: 0x1320, cases: 250, label: "notification rule toggles" }, rng => {
      const rules: Record<string, EventNotificationRule> = {};
      const keyCount = rng.int(0, 5);
      for (let index = 0; index < keyCount; index++) {
        rules[`event-${index}`] = { reached: rng.bool(), advance: rng.bool() };
      }
      const key = rng.pick([...Object.keys(rules), "new|event", "calendar|ashura"]);
      const field: EventRuleField = rng.pick(["reached", "advance"]);
      const enabled = rng.bool();
      const useCalendarDefaults = rng.bool();
      const defaults = useCalendarDefaults ? CALENDAR_RULE_DEFAULTS : EVENT_RULE_DEFAULTS;
      return { rules, key, field, enabled, defaults };
    }, ({ rules, key, field, enabled, defaults }) => {
      const original = JSON.parse(JSON.stringify(rules)) as Record<string, EventNotificationRule>;
      const defaultsSnapshot = { ...defaults };
      const current = rules[key] ?? defaults;
      const updated = setRuleToggle(rules, key, field, enabled, defaults);
      assert.notEqual(updated, rules);
      assert.deepEqual(rules, original);
      assert.deepEqual(defaults, defaultsSnapshot);
      assert.deepEqual(updated[key], { ...current, [field]: enabled });
      for (const otherKey of Object.keys(rules)) {
        if (otherKey === key) continue;
        assert.deepEqual(updated[otherKey], original[otherKey]);
      }
      // Toggling the other column on the returned copy keeps both edits, while the saved copy stays untouched.
      const otherField: EventRuleField = field === "reached" ? "advance" : "reached";
      const both = setRuleToggle(updated, key, otherField, !enabled, defaults);
      assert.deepEqual(both[key], { ...updated[key], [otherField]: !enabled });
      assert.deepEqual(updated[key], { ...current, [field]: enabled });
      assert.deepEqual(rules, original);
    });
    assert.deepEqual(EVENT_RULE_DEFAULTS, { reached: true, advance: true });
    assert.deepEqual(CALENDAR_RULE_DEFAULTS, { reached: true, advance: false });
    assert.deepEqual(setRuleToggle({}, "calendar|ashura", "reached", false, CALENDAR_RULE_DEFAULTS), {
      "calendar|ashura": { reached: false, advance: false },
    });
  });

  it("deduplicates notification keys across ticks and reloads and bounds persisted history", () => {
    forAll({ seed: 0x1321, cases: 120, label: "notification ledger" }, rng => {
      const initial = Array.from({ length: rng.int(0, 6) }, () => `init-${rng.int(0, 4)}`);
      const attempts = Array.from({ length: rng.int(1, 30) }, () => ({
        key: `key-${rng.int(0, 12)}`,
        message: `message-${rng.int(0, 1000)}`,
      }));
      return { initial, attempts };
    }, ({ initial, attempts }) => {
      const ledger = new NotificationLedger(initial);
      const seen = new Set(initial);
      const messages: string[] = [];
      for (const attempt of attempts) {
        const expected = !seen.has(attempt.key);
        assert.equal(ledger.remember(attempt.key, attempt.message), expected);
        if (expected) {
          seen.add(attempt.key);
          messages.push(attempt.message);
        }
      }
      assert.deepEqual(ledger.notifications, messages);
      const allKeys = Array.from(seen);
      for (const limit of [1, 2, 5, 200, 500]) {
        assert.deepEqual(ledger.keys(limit), allKeys.slice(-limit));
      }
      const restored = new NotificationLedger(ledger.keys());
      for (const key of seen) {
        assert.equal(restored.remember(key, "duplicate"), false);
      }
      assert.deepEqual(restored.notifications, []);
      assert.equal(restored.remember("brand-new-key", "new"), true);
      assert.deepEqual(restored.notifications, ["new"]);
    });
    const bounded = new NotificationLedger();
    for (let index = 0; index < 250; index++) bounded.remember(`key-${index}`, `message-${index}`);
    assert.equal(bounded.keys().length, 200);
    assert.equal(bounded.keys()[0], "key-50");
    assert.equal(bounded.keys()[199], "key-249");
  });

  it("treats blank numeric and coordinate fields as missing instead of zero", () => {
    const blanks = ["", " ", "   ", "\t", "\n", " \t\n "];
    for (const blank of blanks) {
      assert.equal(parseIntegerInput(blank, -30, 30), null);
      assert.equal(parseIntegerInput(blank, 0, 100), null);
      assert.equal(parseIntegerInput(blank, 0, 0), null);
      assert.equal(Number.isNaN(parseCoordinateInput(blank)), true);
    }
    forAll({ seed: 0x1322, cases: 300, label: "numeric input parsing" }, rng => {
      const min = rng.int(-100, 50);
      const max = min + rng.int(0, 150);
      const rawKind = rng.pick(["blank", "valid", "decimal", "out-of-range", "garbage", "whitespace-wrap"] as const);
      const value = rng.int(min - 20, max + 20);
      return { min, max, rawKind, value };
    }, ({ min, max, rawKind, value }) => {
      const raw = rawKind === "blank" ? "  " : rawKind === "valid" ? String(value) : rawKind === "whitespace-wrap" ? `  ${value} \t` : rawKind === "decimal" ? `${value}.5` : rawKind === "out-of-range" ? String(value < min ? min - 1 : max + 1) : "not a number";
      const parsed = parseIntegerInput(raw, min, max);
      if (rawKind === "blank" || rawKind === "decimal" || rawKind === "garbage") {
        assert.equal(parsed, null);
      } else if (rawKind === "out-of-range") {
        assert.equal(parsed, null);
      } else {
        assert.equal(parsed, value >= min && value <= max ? value : null);
      }
      if (rawKind === "valid" && value >= min && value <= max) assert.equal(parsed, value);
      if (rawKind === "whitespace-wrap" && value >= min && value <= max) assert.equal(parsed, value);
    });
    forAll({ seed: 0x1323, cases: 200, label: "coordinate input parsing" }, rng => {
      const raw = rng.pick(["", "  ", "40.7128", " -74.006 ", "0", "0.0", "abc", "Infinity", "NaN", "91", "-181"]);
      return { raw };
    }, ({ raw }) => {
      const parsed = parseCoordinateInput(raw);
      if (!raw.trim()) {
        assert.equal(Number.isNaN(parsed), true);
      } else {
        assert.equal(parsed, Number(raw));
        if (raw === "0" || raw === "0.0") assert.equal(parsed, 0);
      }
    });
    const hijriModal = normalizeWhitespace(classBody(mainTs, "HijriOffsetModal"));
    assert.ok(hijriModal.includes("const offset = parseIntegerInput(state.input?.value ?? \"\", -30, 30);"));
    const locationSettings = normalizeWhitespace(classBody(mainTs, "SalahSettingsTab"));
    assert.ok(locationSettings.includes("let latitude = settings.coordinates?.latitude ?? Number.NaN;"));
    assert.ok(locationSettings.includes("latitude = parseCoordinateInput(value)"));
    assert.ok(locationSettings.includes("longitude = parseCoordinateInput(value)"));
    assert.ok(locationSettings.includes("this.plugin.setLocation({ latitude, longitude }, locationName || \"Manual location\").then(() =>"));
    assert.ok(locationSettings.includes("parseIntegerInput(value, -30, 30)"));
    assert.ok(locationSettings.includes("parseIntegerInput(value, -180, 180)"));
    assert.ok(locationSettings.includes("parseIntegerInput(value, MIN_REFRESH_MINUTES, MAX_REFRESH_MINUTES)"));
    assert.ok(locationSettings.includes("parseIntegerInput(value, min, max)"));
    assert.equal(locationSettings.includes("Number(hijriState.input?.value)"), false);
  });

  it("formats 24-hour and 12-hour clocks, countdowns, and notifications consistently", () => {
    forAll({ seed: 0x1324, cases: 400, label: "clock formatting" }, rng => ({
      minutes: rng.int(-5000, 5000),
      use24Hour: rng.bool(),
    }), ({ minutes, use24Hour }) => {
      const wrapped = ((minutes % 1440) + 1440) % 1440;
      const hour = Math.floor(wrapped / 60);
      const minute = wrapped % 60;
      const expected24 = `${pad2(hour)}:${pad2(minute)}`;
      const expected12 = `${hour % 12 || 12}:${pad2(minute)}${hour >= 12 ? " pm" : " am"}`;
      assert.equal(formatTime(minutes), expected24);
      assert.equal(formatClock(minutes, true), expected24);
      assert.equal(formatClock(minutes, false), expected12);
      assert.equal(formatClockText(expected24, use24Hour), use24Hour ? expected24 : expected12);
      assert.equal(parseTime(expected24), wrapped);
      assert.equal(parseTime(formatTime(minutes)), wrapped);
      if (hour < 10) assert.equal(parseTime(`${hour}:${pad2(minute)}`), wrapped);
    });
    assert.equal(parseTime("24:00"), null);
    assert.equal(parseTime("12:60"), null);
    assert.equal(parseTime("9:5"), null);
    assert.equal(parseTime("noon"), null);
    assert.equal(parseTime("12345"), null);
    assert.equal(formatClockText("bad", true), "bad");
    assert.equal(formatClockText("18:12 (IST)", true), "18:12 (IST)");
    assert.equal(formatClockText("9:05", false), "9:05 am");
    assert.equal(formatClockText("18:05", false), "6:05 pm");
    assert.equal(formatClockText("00:05", true), "00:05");

    forAll({ seed: 0x1325, cases: 300, label: "countdown formatting" }, rng => ({
      milliseconds: rng.int(-5_000_000, 2_000_000_000),
    }), ({ milliseconds }) => {
      const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
      const expected = totalMinutes >= 60
        ? `${Math.floor(totalMinutes / 60)}h ${pad2(totalMinutes % 60)}m`
        : `${totalMinutes}m`;
      assert.equal(countdown(milliseconds), expected);
    });
    assert.equal(countdown(59_999), "0m");
    assert.equal(countdown(60_000), "1m");
    assert.equal(countdown(3_600_000), "1h 00m");
    assert.equal(countdown(-1), "0m");

    const notifications = normalizeWhitespace(methodBody(mainTs, "checkNotifications"));
    assert.ok(notifications.includes("displayClock(event.time, this.settings.use24HourTime)"));
    assert.equal((notifications.match(/displayClock\(event\.time, this\.settings\.use24HourTime\)/g) ?? []).length >= 2, true);
    const customTimes = normalizeWhitespace(methodBody(classBody(mainTs, "SalahSettingsTab"), "addCustomTimes"));
    assert.ok(customTimes.includes("displayClock(event.time, this.plugin.settings.use24HourTime)"));
    assert.equal(/(?<![A-Za-z])clock\(/.test(mainTs), false);
  });
});

// ---------------------------------------------------------------------------
// 1.3.0 debounced, serialized, failure-safe settings persistence
// ---------------------------------------------------------------------------

class FakeTimers implements WriterTimers {
  private nextId = 0;
  private readonly jobs = new Map<number, { callback: () => void; delay: number }>();
  readonly scheduledDelays: number[] = [];
  clearCount = 0;

  setTimeout(callback: () => void, delay: number): unknown {
    const id = ++this.nextId;
    this.jobs.set(id, { callback, delay });
    this.scheduledDelays.push(delay);
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.clearCount++;
    this.jobs.delete(handle as number);
  }

  get pending(): number {
    return this.jobs.size;
  }

  runAll(): void {
    const entries = Array.from(this.jobs.entries());
    this.jobs.clear();
    for (const [, job] of entries) job.callback();
  }
}

async function settleMicrotasks(turns = 20): Promise<void> {
  for (let turn = 0; turn < turns; turn++) await Promise.resolve();
}

describe("1.3.0 coalesced settings persistence", () => {
  it("debounces rapid edits into one write of the latest state", async () => {
    await forAllAsync({ seed: 0x1401, cases: 35, label: "persistence debounce" }, rng => ({
      edits: Array.from({ length: rng.int(1, 8) }, () => rng.int(0, 1000)),
      delay: rng.bool(0.5) ? undefined : rng.int(1, 1000),
    }), async ({ edits, delay }) => {
      const state = { value: -1 };
      const saved: number[] = [];
      const timers = new FakeTimers();
      const writer = new CoalescedWriter<{ value: number }>({
        read: () => state,
        save: async value => { saved.push(value.value); },
        timers,
        ...(delay === undefined ? {} : { delay }),
      });
      for (const edit of edits) {
        state.value = edit;
        writer.schedule();
      }
      assert.equal(timers.pending, 1);
      assert.equal(timers.scheduledDelays.length, edits.length);
      assert.equal(timers.scheduledDelays.every(ms => ms === (delay ?? 400)), true);
      assert.equal(timers.clearCount, edits.length - 1);
      assert.deepEqual(saved, []);
      timers.runAll();
      await settleMicrotasks();
      assert.deepEqual(saved, [edits[edits.length - 1]]);
      assert.equal(timers.pending, 0);
    });
  });

  it("flushes immediately and clears any pending debounce timer", async () => {
    await forAllAsync({ seed: 0x1402, cases: 30, label: "persistence immediate flush" }, rng => ({
      first: rng.int(0, 500),
      last: rng.int(0, 500),
    }), async ({ first, last }) => {
      const state = { value: first };
      const saved: number[] = [];
      const timers = new FakeTimers();
      const writer = new CoalescedWriter<{ value: number }>({
        read: () => state,
        save: async value => { saved.push(value.value); },
        timers,
      });
      writer.schedule();
      state.value = last;
      await writer.flush();
      assert.equal(timers.pending, 0);
      assert.deepEqual(saved, [last]);
      await writer.flush();
      assert.deepEqual(saved, [last]);
    });
  });

  it("skips unchanged serialized payloads and persists immutable snapshots", async () => {
    await forAllAsync({ seed: 0x1403, cases: 50, label: "persistence serialization" }, rng => ({
      steps: Array.from({ length: rng.int(1, 10) }, () => ({ value: rng.int(0, 4), nested: rng.int(0, 3) })),
      customSerializer: rng.bool(),
    }), async ({ steps, customSerializer }) => {
      const state = { value: -1, nested: { value: -1 } };
      const saved: Array<{ value: number; nested: { value: number } }> = [];
      const timers = new FakeTimers();
      const writer = new CoalescedWriter<{ value: number; nested: { value: number } }>({
        read: () => state,
        save: async value => {
          assert.notEqual(value, state);
          saved.push(value);
          assert.equal(JSON.stringify(value), JSON.stringify(state));
        },
        timers,
        ...(customSerializer ? { serialize: (value: { value: number; nested: { value: number } }) => JSON.stringify({ value: value.value, nested: value.nested }) } : {}),
      });
      const expected: Array<{ value: number; nested: { value: number } }> = [];
      let lastSignature: string | null = null;
      for (const step of steps) {
        state.value = step.value;
        state.nested = { value: step.nested };
        const signature = JSON.stringify(state);
        await writer.flush();
        if (signature !== lastSignature) {
          expected.push(JSON.parse(signature) as { value: number; nested: { value: number } });
          lastSignature = signature;
        }
      }
      assert.deepEqual(saved, expected);
      // Re-flushing an equal but newly allocated state object is still skipped.
      const before = saved.length;
      const previous = JSON.parse(JSON.stringify(state)) as { value: number; nested: { value: number } };
      state.value = previous.value;
      state.nested = { value: previous.nested.value };
      await writer.flush();
      assert.equal(saved.length, before);
    });
  });

  it("serializes in-flight writes so older snapshots never finish last", async () => {
    await forAllAsync({ seed: 0x1404, cases: 35, label: "persistence write serialization" }, rng => ({
      values: Array.from({ length: rng.int(2, 6) }, () => rng.int(0, 1000)),
      delayTurns: rng.int(0, 4),
    }), async ({ values, delayTurns }) => {
      const state = { value: values[0] };
      const timers = new FakeTimers();
      const saved: number[] = [];
      const snapshots: Array<{ start: number; end: number }> = [];
      let active = 0;
      let maxActive = 0;
      const writer = new CoalescedWriter<{ value: number }>({
        read: () => state,
        save: async value => {
          active++;
          maxActive = Math.max(maxActive, active);
          const start = value.value;
          for (let turn = 0; turn < delayTurns; turn++) await Promise.resolve();
          snapshots.push({ start, end: value.value });
          saved.push(value.value);
          active--;
        },
        timers,
      });
      const pending: Array<Promise<void>> = [];
      pending.push(writer.flush());
      await settleMicrotasks(2);
      for (const nextValue of values.slice(1)) {
        state.value = nextValue;
        pending.push(writer.flush());
        await settleMicrotasks(1);
      }
      await Promise.all(pending);
      state.value = values[values.length - 1];
      await writer.flush();
      assert.ok(maxActive <= 1, `writes overlapped: ${maxActive}`);
      for (const snapshot of snapshots) assert.equal(snapshot.start, snapshot.end);
      assert.equal(saved[saved.length - 1], values[values.length - 1]);
      for (let index = 1; index < saved.length; index++) {
        assert.notEqual(saved[index], saved[index - 1]);
      }
      assert.equal(saved.every(value => values.includes(value)), true);
    });
  });

  it("recovers after direct and scheduled save failures without losing the chain", async () => {
    await forAllAsync({ seed: 0x1405, cases: 35, label: "persistence failure recovery" }, rng => ({
      failures: rng.int(1, 3),
      value: rng.int(0, 500),
    }), async ({ failures, value }) => {
      let directAttempts = 0;
      const directSaved: number[] = [];
      const directTimers = new FakeTimers();
      const direct = new CoalescedWriter<{ value: number }>({
        read: () => ({ value }),
        save: async snapshot => {
          directAttempts++;
          if (directAttempts <= failures) throw new Error("disk full");
          directSaved.push(snapshot.value);
        },
        timers: directTimers,
      });
      for (let attempt = 0; attempt < failures; attempt++) {
        await assert.rejects(direct.flush(), /disk full/);
      }
      assert.equal(directAttempts, failures);
      assert.deepEqual(directSaved, []);
      await direct.flush();
      assert.equal(directAttempts, failures + 1);
      assert.deepEqual(directSaved, [value]);
      await direct.flush();
      assert.equal(directAttempts, failures + 1);
      assert.deepEqual(directSaved, [value]);

      let scheduledAttempts = 0;
      const errors: unknown[] = [];
      const scheduledSaved: number[] = [];
      const scheduledTimers = new FakeTimers();
      const scheduled = new CoalescedWriter<{ value: number }>({
        read: () => ({ value }),
        save: async snapshot => {
          scheduledAttempts++;
          if (scheduledAttempts <= failures) throw new Error("disk full");
          scheduledSaved.push(snapshot.value);
        },
        timers: scheduledTimers,
        onError: error => { errors.push(error); },
      });
      for (let attempt = 0; attempt < failures; attempt++) {
        scheduled.schedule();
        scheduledTimers.runAll();
        await settleMicrotasks();
        assert.equal(errors.length, attempt + 1);
        assert.match(String(errors[attempt]), /disk full/);
        assert.equal(scheduled.hasPendingTimer, false);
      }
      scheduled.schedule();
      scheduledTimers.runAll();
      await settleMicrotasks();
      assert.equal(errors.length, failures);
      assert.deepEqual(scheduledSaved, [value]);
      assert.equal(scheduledAttempts, failures + 1);
    });
  });

  it("flushes pending state on dispose and rejects later schedules and flushes", async () => {
    await forAllAsync({ seed: 0x1406, cases: 30, label: "persistence dispose" }, rng => ({
      initial: rng.int(0, 100),
      finalValue: rng.int(0, 100),
      fail: rng.bool(0.25),
    }), async ({ initial, finalValue, fail }) => {
      const state = { value: initial };
      const saved: number[] = [];
      const timers = new FakeTimers();
      let attempts = 0;
      const writer = new CoalescedWriter<{ value: number }>({
        read: () => state,
        save: async snapshot => {
          attempts++;
          if (fail) throw new Error("disk full");
          saved.push(snapshot.value);
        },
        timers,
        onError: () => undefined,
      });
      writer.schedule();
      state.value = finalValue;
      const disposed = writer.dispose();
      assert.equal(timers.pending, 0);
      if (fail) {
        await assert.rejects(disposed, /disk full/);
        assert.deepEqual(saved, []);
      } else {
        await disposed;
        assert.deepEqual(saved, [finalValue]);
      }
      const delayCount = timers.scheduledDelays.length;
      writer.schedule();
      await writer.flush();
      assert.equal(timers.pending, 0);
      assert.equal(timers.scheduledDelays.length, delayCount);
      assert.equal(attempts, 1);
      assert.equal(saved.length, fail ? 0 : 1);
    });
  });
});

// ---------------------------------------------------------------------------
// 1.3.0 / 1.3.1 / 1.4.0 cached schedule acceptance and rejection
// ---------------------------------------------------------------------------

function makeCachedSchedule(overrides: Partial<CachedSchedule> = {}): CachedSchedule {
  const coordinates = { latitude: 40.7128, longitude: -74.006 };
  const now = new Date("2026-03-08T16:00:00.000Z");
  return {
    schedule: makeSchedule({ timezone: "America/New_York", localDate: "8-3-2026" }),
    fetchedAt: now.getTime() - 60_000,
    locationDate: "8-3-2026",
    coordinates,
    calculationMethod: 2,
    latitudeAdjustmentMethod: 0,
    ...overrides,
  };
}

describe("1.3.0, 1.3.1, and 1.4.0 cached schedule validation", () => {
  const CLOCK_SKEW_MS = 5 * 60 * 1000;
  const shiftedDate = (date: string, amount: number): string => shiftGregorianDate(date, amount);

  it("accepts only matching location, method, adjustment, local date, and age", () => {
    forAll({ seed: 0x1501, cases: 250, label: "schedule cache validation" }, rng => {
      const timeZone = rng.bool(0.75) ? rng.pick(TIMEZONES) : undefined;
      const now = new Date(Date.UTC(2021, 0, 1) + rng.int(0, 5 * 365 * 24 * 60 - 1) * 60_000 + rng.int(0, 59) * 1000);
      const baseCoordinates = { latitude: rng.float(-90, 90), longitude: rng.float(-180, 180) };
      const contextCoordinates = rng.bool(0.95) ? baseCoordinates : null;
      const coordinateMode = rng.pick(["same", "epsilon", "different"] as const);
      const cachedCoordinates: Coordinates = coordinateMode === "same"
        ? { latitude: baseCoordinates.latitude, longitude: baseCoordinates.longitude }
        : coordinateMode === "epsilon"
          ? { latitude: baseCoordinates.latitude + 4e-7, longitude: baseCoordinates.longitude - 4e-7 }
          : { latitude: baseCoordinates.latitude + 1e-4, longitude: baseCoordinates.longitude + 1e-4 };
      const baseMethod = rng.int(0, 23);
      const methodMode = rng.pick(["same", "different"] as const);
      const cachedMethod = methodMode === "same" ? baseMethod : baseMethod + 1;
      const contextLatAdj: number | undefined = rng.pick([undefined, 0, 1, 2]);
      const cachedLatAdj: number | undefined = rng.pick([undefined, 0, 1, 2]);
      const expectedDate = dateAtLocation(now, timeZone);
      const dateMode = rng.pick(["same", "different"] as const);
      const locationDate = dateMode === "same" ? expectedDate : shiftedDate(expectedDate, rng.bool() ? 1 : -1);
      const localDateMode = rng.pick(["undefined", "matching", "mismatch"] as const);
      const localDate = localDateMode === "undefined" ? undefined : localDateMode === "matching" ? expectedDate : shiftedDate(expectedDate, 2);
      const ageMode = rng.pick(["inside", "max", "max-plus-one", "skew", "skew-minus-one", "nan"] as const);
      const age = ageMode === "inside"
        ? rng.int(-CLOCK_SKEW_MS + 1, MAX_CACHED_SCHEDULE_AGE_MS - 1)
        : ageMode === "max" ? MAX_CACHED_SCHEDULE_AGE_MS
          : ageMode === "max-plus-one" ? MAX_CACHED_SCHEDULE_AGE_MS + 1
            : ageMode === "skew" ? -CLOCK_SKEW_MS
              : ageMode === "skew-minus-one" ? -CLOCK_SKEW_MS - 1
                : Number.NaN;
      const fetchedAt = Number.isNaN(age) ? Number.NaN : now.getTime() - age;
      const schedule = makeSchedule({
        timezone: timeZone,
        ...(localDate === undefined ? {} : { localDate }),
      });
      const value: CachedSchedule = {
        schedule,
        fetchedAt,
        locationDate,
        coordinates: cachedCoordinates,
        calculationMethod: cachedMethod,
        ...(cachedLatAdj === undefined ? {} : { latitudeAdjustmentMethod: cachedLatAdj }),
      };
      const contextLatAdjToUse = contextLatAdj;
      return { value, contextCoordinates, baseMethod, contextLatAdjToUse, now, expectedDate, localDateMode, coordinateMode, methodMode, dateMode, ageMode, cachedLatAdj, cachedCoordinates, timeZone };
    }, data => {
      const result = usableCachedSchedule(data.value, {
        coordinates: data.contextCoordinates,
        calculationMethod: data.baseMethod,
        ...(data.contextLatAdjToUse === undefined ? {} : { latitudeAdjustmentMethod: data.contextLatAdjToUse }),
        now: data.now,
      });
      const sameCoordinates = data.coordinateMode !== "different";
      const sameAdjustment = (data.cachedLatAdj ?? 0) === (data.contextLatAdjToUse ?? 0);
      const ageOk = data.ageMode !== "nan" && data.ageMode !== "max-plus-one" && data.ageMode !== "skew-minus-one";
      const expectedValid = data.contextCoordinates !== null &&
        sameCoordinates &&
        data.methodMode === "same" &&
        sameAdjustment &&
        data.dateMode === "same" &&
        data.localDateMode !== "mismatch" &&
        ageOk;
      assert.equal(result !== null, expectedValid, JSON.stringify({ coordinateMode: data.coordinateMode, methodMode: data.methodMode, dateMode: data.dateMode, localDateMode: data.localDateMode, ageMode: data.ageMode, sameAdjustment }));
      if (expectedValid && result) {
        assert.equal(result.schedule, data.value.schedule);
        assert.equal(result.fetchedAt, data.value.fetchedAt);
        assert.equal(result.locationDate, data.value.locationDate);
        assert.equal(result.calculationMethod, data.value.calculationMethod);
        assert.equal(result.latitudeAdjustmentMethod, data.value.latitudeAdjustmentMethod ?? 0);
        assert.deepEqual(result.coordinates, data.cachedCoordinates);
        assert.notEqual(result.coordinates, data.value.coordinates);
      }
    });
  });

  it("rejects malformed schedules and cached records", () => {
    const validSchedule = makeSchedule();
    const corruptions: Array<{ label: string; value: unknown }> = [
      { label: "null schedule", value: null },
      { label: "undefined schedule", value: undefined },
      { label: "number schedule", value: 42 },
      { label: "string schedule", value: "schedule" },
      { label: "array schedule", value: [] },
      { label: "no prayers", value: { ...validSchedule, prayers: [] } },
      { label: "prayers not array", value: { ...validSchedule, prayers: {} } },
      { label: "prayer null", value: { ...validSchedule, prayers: [null] } },
      { label: "prayer missing name", value: { ...validSchedule, prayers: [{ time: "05:00" }] } },
      { label: "prayer time not string", value: { ...validSchedule, prayers: [{ name: "Fajr", time: 500 }] } },
      { label: "hijriDate not string", value: { ...validSchedule, hijriDate: 1 } },
      { label: "hijriNumeric not string", value: { ...validSchedule, hijriNumeric: null } },
      { label: "hijriMonth not string", value: { ...validSchedule, hijriMonth: 9 } },
      { label: "locationName not string", value: { ...validSchedule, locationName: [] } },
      { label: "weekday negative", value: { ...validSchedule, weekday: -1 } },
      { label: "weekday seven", value: { ...validSchedule, weekday: 7 } },
      { label: "weekday fractional", value: { ...validSchedule, weekday: 1.5 } },
      { label: "weekday string", value: { ...validSchedule, weekday: "1" } },
      { label: "timezone not string", value: { ...validSchedule, timezone: 5 } },
      { label: "localDate not string", value: { ...validSchedule, localDate: 5 } },
    ];
    for (const corruption of corruptions) {
      assert.equal(isValidSchedule(corruption.value), false, corruption.label);
    }
    assert.equal(isValidSchedule(validSchedule), true);
    assert.equal(isValidSchedule({ ...validSchedule, timezone: "UTC", localDate: "1-1-2026" }), true);

    const base = makeCachedSchedule();
    assert.ok(usableCachedSchedule(base, { coordinates: base.coordinates, calculationMethod: base.calculationMethod, latitudeAdjustmentMethod: 0, now: new Date("2026-03-08T16:00:00.000Z") }));
    const badRecords: unknown[] = [
      null,
      undefined,
      "cached",
      5,
      { ...base, schedule: { ...base.schedule, weekday: 9 } },
      { ...base, coordinates: null },
      { ...base, coordinates: { latitude: "40", longitude: -74 } },
      { ...base, coordinates: { latitude: Number.NaN, longitude: -74 } },
      { ...base, fetchedAt: Number.NaN },
      { ...base, fetchedAt: Number.POSITIVE_INFINITY },
      { ...base, locationDate: 5 },
      { ...base, calculationMethod: "2" },
    ];
    for (const record of badRecords) {
      assert.equal(usableCachedSchedule(record, { coordinates: base.coordinates, calculationMethod: base.calculationMethod, now: new Date("2026-03-08T16:00:00.000Z") }), null);
    }
    assert.equal(usableCachedSchedule(base, { coordinates: null, calculationMethod: base.calculationMethod, now: new Date("2026-03-08T16:00:00.000Z") }), null);
  });

  it("validates persisted startup caches in both timezone-aware and malformed cases", () => {
    const base = makeCachedSchedule();
    const now = new Date("2026-03-08T16:00:00.000Z");
    const context = { coordinates: base.coordinates, calculationMethod: base.calculationMethod, latitudeAdjustmentMethod: 0, now };
    assert.deepEqual(usableCachedSchedule(base, context), base);
    assert.equal(usableCachedSchedule({ ...base, locationDate: "7-3-2026" }, context), null);
    assert.equal(usableCachedSchedule({ ...base, fetchedAt: now.getTime() - MAX_CACHED_SCHEDULE_AGE_MS - 1 }, context), null);
    assert.equal(usableCachedSchedule({ ...base, fetchedAt: now.getTime() + CLOCK_SKEW_MS + 1 }, context), null);
    assert.equal(usableCachedSchedule({ ...base, fetchedAt: now.getTime() + CLOCK_SKEW_MS }, context) !== null, true);
    assert.equal(usableCachedSchedule({ ...base, latitudeAdjustmentMethod: 1 }, context), null);
    assert.equal(usableCachedSchedule({ ...base, latitudeAdjustmentMethod: undefined }, context) !== null, true);
    const farTimezone = makeCachedSchedule({
      schedule: makeSchedule({ timezone: "Pacific/Kiritimati", localDate: "9-3-2026" }),
      locationDate: "9-3-2026",
      fetchedAt: new Date("2026-03-08T16:00:00.000Z").getTime(),
    });
    assert.ok(usableCachedSchedule(farTimezone, { ...context, now: new Date("2026-03-08T16:00:00.000Z") }));
    assert.equal(usableCachedSchedule({ ...farTimezone, locationDate: "8-3-2026" }, { ...context, now: new Date("2026-03-08T16:00:00.000Z") }), null);
  });
});

// ---------------------------------------------------------------------------
// 1.3.0 / 1.3.1 timezone-accurate dates, countdowns, DST, and notification keys
// ---------------------------------------------------------------------------

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const intlFormatters = new Map<string, Intl.DateTimeFormat>();

function directIntlParts(date: Date, timeZone: string): WallParts {
  let formatter = intlFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    intlFormatters.set(timeZone, formatter);
  }
  const values: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type === "year" || part.type === "month" || part.type === "day" || part.type === "hour" || part.type === "minute" || part.type === "second") {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function shiftYmd(parts: { year: number; month: number; day: number }, amount: number): { year: number; month: number; day: number } {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + amount));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function ymdDayNumber(parts: { year: number; month: number; day: number }): number {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000);
}

function wallTimeExists(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): boolean {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  for (let offsetMinutes = -18 * 60; offsetMinutes <= 18 * 60; offsetMinutes++) {
    const instant = new Date(naive + offsetMinutes * 60_000);
    const parts = directIntlParts(instant, timeZone);
    if (parts.year === year && parts.month === month && parts.day === day && parts.hour === hour && parts.minute === minute) return true;
  }
  return false;
}

describe("1.3.0 timezone helpers, DST conversion, and next-event resolution", () => {
  it("matches direct Intl wall-clock parts and offsets for every sampled instant and timezone", () => {
    forAll({ seed: 0x1601, cases: 300, label: "location date parts" }, rng => ({
      timestamp: Date.UTC(2019, 0, 1) + rng.int(0, 10 * 365 * 24 * 60 - 1) * 60_000 + rng.int(0, 59) * 1000,
      timeZone: rng.pick(TIMEZONES),
    }), ({ timestamp, timeZone }) => {
      const date = new Date(timestamp);
      const expected = directIntlParts(date, timeZone);
      assert.deepEqual(locationDateParts(date, timeZone), expected);
      assert.equal(dateAtLocation(date, timeZone), `${expected.day}-${expected.month}-${expected.year}`);
      assert.equal(minutesAtLocation(date, timeZone), expected.hour * 60 + expected.minute);
      assert.equal(locationDateKey(date, timeZone), `${expected.year}-${pad2(expected.month)}-${pad2(expected.day)}`);
      const expectedOffset = Date.UTC(expected.year, expected.month - 1, expected.day, expected.hour, expected.minute, expected.second) - Math.floor(timestamp / 1000) * 1000;
      assert.equal(locationOffsetMs(date, timeZone), expectedOffset);
    });
    forAll({ seed: 0x1602, cases: 80, label: "invalid timezone fallback" }, rng => ({
      timestamp: Date.UTC(2020, 0, 1) + rng.int(0, 8 * 365 * 24 * 60 - 1) * 60_000,
      invalidZone: rng.pick(["Mars/Olympus", "Not/AZone", "", "Etc/Invalid", "America/New York"]),
    }), ({ timestamp, invalidZone }) => {
      const date = new Date(timestamp);
      assert.deepEqual(locationDateParts(date, invalidZone), {
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
        hour: date.getHours(),
        minute: date.getMinutes(),
        second: date.getSeconds(),
      });
      assert.equal(locationOffsetMs(date, invalidZone), null);
    });
  });

  it("converts wall times to instants across DST and fixed-offset zones", () => {
    forAll({ seed: 0x1603, cases: 250, label: "zoned instant conversion" }, rng => {
      const year = rng.int(2019, 2030);
      const month = rng.int(1, 12);
      const day = rng.int(1, daysInMonth(year, month));
      return {
        year,
        month,
        day,
        hour: rng.int(0, 23),
        minute: rng.int(0, 59),
        timeZone: rng.pick(TIMEZONES),
      };
    }, ({ year, month, day, hour, minute, timeZone }) => {
      const instant = zonedDateTimeToInstant(year, month, day, hour, minute, timeZone);
      assert.ok(Number.isFinite(instant.getTime()));
      const actual = directIntlParts(instant, timeZone);
      const matches = actual.year === year && actual.month === month && actual.day === day && actual.hour === hour && actual.minute === minute;
      if (!matches) {
        assert.equal(wallTimeExists(year, month, day, hour, minute, timeZone), false, `representable wall time ${year}-${month}-${day} ${hour}:${minute} in ${timeZone} resolved to ${JSON.stringify(actual)}`);
      }
      const naiveMs = Date.UTC(year, month - 1, day, hour, minute);
      assert.ok(Math.abs(instant.getTime() - naiveMs) <= 30 * 3_600_000);
    });
    forAll({ seed: 0x1604, cases: 100, label: "fixed-offset zone conversion" }, rng => ({
      year: rng.int(2019, 2030),
      month: rng.int(1, 12),
      day: rng.int(1, 28),
      hour: rng.int(0, 23),
      minute: rng.int(0, 59),
    }), ({ year, month, day, hour, minute }) => {
      assert.equal(
        zonedDateTimeToInstant(year, month, day, hour, minute, "UTC").getTime(),
        Date.UTC(year, month - 1, day, hour, minute),
      );
      assert.equal(
        zonedDateTimeToInstant(year, month, day, hour, minute, "Asia/Kolkata").getTime(),
        Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000,
      );
    });
    assert.equal(zonedDateTimeToInstant(2026, 1, 15, 5, 0, "Asia/Kolkata").toISOString(), "2026-01-14T23:30:00.000Z");
    assert.equal(zonedDateTimeToInstant(2026, 3, 8, 5, 0, "America/New_York").toISOString(), "2026-03-08T09:00:00.000Z");
    assert.equal(zonedDateTimeToInstant(2026, 11, 1, 5, 0, "America/New_York").toISOString(), "2026-11-01T10:00:00.000Z");
    forAll({ seed: 0x1605, cases: 50, label: "invalid zone instant fallback" }, rng => ({
      year: rng.int(2020, 2030),
      month: rng.int(1, 12),
      day: rng.int(1, 28),
      hour: rng.int(0, 23),
      minute: rng.int(0, 59),
    }), ({ year, month, day, hour, minute }) => {
      assert.equal(
        zonedDateTimeToInstant(year, month, day, hour, minute, "Invalid/Zone").getTime(),
        new Date(year, month - 1, day, hour, minute, 0, 0).getTime(),
      );
    });
  });

  it("finds strictly future occurrences and matches the reusable resolver for all event times", () => {
    forAll({ seed: 0x1606, cases: 200, label: "next occurrence instant" }, rng => ({
      timestamp: Date.UTC(2022, 0, 1) + rng.int(0, 4 * 365 * 24 * 60 - 1) * 60_000,
      timeZone: rng.pick(TIMEZONES),
      eventMinutes: rng.int(0, 1439),
    }), ({ timestamp, timeZone, eventMinutes }) => {
      const now = new Date(timestamp);
      const result = nextOccurrenceInstant(eventMinutes, now, timeZone);
      assert.ok(result.getTime() > now.getTime());
      const resolver = createNextOccurrenceResolver(now, timeZone);
      assert.equal(resolver(eventMinutes).getTime(), result.getTime());
      assert.equal(resolver((eventMinutes + 611) % 1440).getTime(), nextOccurrenceInstant((eventMinutes + 611) % 1440, now, timeZone).getTime());
      const wallNow = directIntlParts(now, timeZone);
      const nowMinutes = wallNow.hour * 60 + wallNow.minute;
      const dayOffset = eventMinutes <= nowMinutes ? 1 : 0;
      const targetDate = shiftYmd(wallNow, dayOffset);
      const resultParts = directIntlParts(result, timeZone);
      const resultDay = ymdDayNumber(resultParts);
      const targetDay = ymdDayNumber(targetDate);
      assert.ok(resultDay === targetDay || resultDay === targetDay + 1, `result date jumped too far: ${JSON.stringify({ wallNow, targetDate, resultParts, eventMinutes, timeZone })}`);
      const resultMinutes = resultParts.hour * 60 + resultParts.minute;
      if (resultMinutes !== eventMinutes) {
        const eventHour = Math.floor(eventMinutes / 60);
        const eventMinute = eventMinutes % 60;
        assert.equal(
          wallTimeExists(targetDate.year, targetDate.month, targetDate.day, eventHour, eventMinute, timeZone),
          false,
          `representable event time ${eventMinutes} on ${targetDate.year}-${targetDate.month}-${targetDate.day} in ${timeZone} became ${resultMinutes}`,
        );
      }
      const delta = result.getTime() - now.getTime();
      assert.ok(delta > 0 && delta <= 50 * 3_600_000);
    });
    const spring = new Date("2026-03-08T08:30:00.000Z");
    assert.equal(nextOccurrenceInstant(5 * 60, spring, "America/New_York").toISOString(), "2026-03-08T09:00:00.000Z");
    const fall = new Date("2026-11-01T09:30:00.000Z");
    assert.equal(nextOccurrenceInstant(5 * 60, fall, "America/New_York").toISOString(), "2026-11-01T10:00:00.000Z");
    const kolkata = new Date("2026-01-14T20:00:00.000Z");
    assert.equal(nextOccurrenceInstant(5 * 60, kolkata, "Asia/Kolkata").toISOString(), "2026-01-14T23:30:00.000Z");
  });

  it("selects the nearest event across randomized valid and invalid times and timezones", () => {
    const invalidTimes = ["24:00", "12:60", "bad", "", "9:5", "12345"];
    forAll({ seed: 0x1607, cases: 160, label: "next event selection" }, rng => {
      const events = Array.from({ length: rng.int(0, 6) }, (_, index) => ({
        name: `Event ${index}`,
        time: rng.bool(0.2) ? rng.pick(invalidTimes) : clockText(rng.int(0, 1439)),
      }));
      return {
        events,
        now: new Date(Date.UTC(2022, 0, 1) + rng.int(0, 4 * 365 * 24 * 60 - 1) * 60_000),
        timeZone: rng.bool(0.8) ? rng.pick(TIMEZONES) : undefined,
      };
    }, ({ events, now, timeZone }) => {
      const actual = nextEvent(events, now, timeZone);
      let expected: { name: string; time: string; delta: number } | null = null;
      for (const event of events) {
        const minutes = parseTime(event.time);
        if (minutes === null) continue;
        const delta = nextOccurrenceInstant(minutes, now, timeZone).getTime() - now.getTime();
        if (!expected || delta < expected.delta) expected = { ...event, delta };
      }
      assert.deepEqual(actual, expected);
      if (actual) assert.ok(actual.delta > 0);
    });
  });

  it("matches notification keys and countdowns to the location date and wall clock", () => {
    forAll({ seed: 0x1608, cases: 200, label: "hijri rollover policy" }, rng => {
      const configuredOffset = rng.int(-30, 30);
      const rollover = rng.pick(["maghrib", "midnight"] as const);
      const currentMinutes = rng.int(0, 1439);
      const hour = rng.int(0, 24);
      const minute = rng.int(0, 60);
      const style = rng.pick(["plain", "unpadded", "annotated", "invalid-hour", "invalid-minute", "garbage"] as const);
      const maghrib = style === "plain" ? `${pad2(hour)}:${pad2(minute)}`
        : style === "unpadded" ? `${hour}:${pad2(minute)}`
          : style === "annotated" ? `${pad2(hour)}:${pad2(minute)} (IST)`
            : style === "invalid-hour" ? `24:${pad2(minute)}`
              : style === "invalid-minute" ? `${pad2(hour)}:60`
                : "unknown";
      return { configuredOffset, rollover, currentMinutes, maghrib };
    }, ({ configuredOffset, rollover, currentMinutes, maghrib }) => {
      const match = /^(\d{1,2}):(\d{2})/.exec(maghrib);
      const parsedHour = match ? Number(match[1]) : Number.NaN;
      const parsedMinute = match ? Number(match[2]) : Number.NaN;
      const valid = Boolean(match) && parsedHour <= 23 && parsedMinute <= 59;
      const expected = rollover !== "maghrib" || !valid
        ? configuredOffset
        : currentMinutes >= parsedHour * 60 + parsedMinute ? configuredOffset + 1 : configuredOffset;
      assert.equal(hijriAdjustmentForNow(configuredOffset, rollover, currentMinutes, maghrib), expected);
    });
    const instant = new Date("2026-09-23T02:30:00.000Z");
    assert.equal(minutesAtLocation(instant, "America/New_York"), 22 * 60 + 30);
    assert.equal(dateAtLocation(instant, "America/New_York"), "22-9-2026");
    assert.equal(dateAtLocation(instant, "Asia/Kolkata"), "23-9-2026");
    assert.equal(locationDateKey(instant, "America/New_York"), "2026-09-22");
    assert.equal(locationDateKey(instant, "Asia/Kolkata"), "2026-09-23");
    const parts = locationDateParts(instant, "America/New_York");
    assert.deepEqual([parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second], [2026, 9, 22, 22, 30, 0]);
    const springNow = new Date("2026-03-08T08:30:00.000Z");
    const next = nextEvent([{ name: "Fajr", time: "05:00" }], springNow, "America/New_York");
    assert.equal(next?.delta, 30 * 60_000);
  });
});

// ---------------------------------------------------------------------------
// 1.3.0 / 1.4.0 bounded LRU/request calendar cache
// ---------------------------------------------------------------------------

describe("1.3.0 and 1.4.0 calendar LRU, request dedup, failure retry, fresh races, and keys", () => {
  it("evicts the least recently used entry and keeps recency ordering correct", () => {
    assert.throws(() => new LruCache<string, number>(0), /positive capacity/);
    assert.throws(() => new LruCache<string, number>(-1), /positive capacity/);
    assert.throws(() => new LruCache<string, number>(1.5), /positive capacity/);
    forAll({ seed: 0x1701, cases: 80, label: "LRU cache model" }, rng => ({
      capacity: rng.int(1, 6),
      operations: Array.from({ length: rng.int(8, 30) }, () => ({
        kind: rng.pick(["get", "set", "peek", "has", "delete", "clear", "keys"] as const),
        key: `k${rng.int(0, 8)}`,
        value: rng.int(0, 1000),
      })),
    }), ({ capacity, operations }) => {
      const cache = new LruCache<string, number>(capacity);
      const model = new Map<string, number>();
      const modelGet = (key: string): number | undefined => {
        if (!model.has(key)) return undefined;
        const value = model.get(key) as number;
        model.delete(key);
        model.set(key, value);
        return value;
      };
      for (const operation of operations) {
        if (operation.kind === "get") {
          assert.equal(cache.get(operation.key), modelGet(operation.key));
        } else if (operation.kind === "set") {
          cache.set(operation.key, operation.value);
          if (model.has(operation.key)) model.delete(operation.key);
          model.set(operation.key, operation.value);
          while (model.size > capacity) {
            const oldest = model.keys().next();
            if (oldest.done) break;
            model.delete(oldest.value);
          }
        } else if (operation.kind === "peek") {
          assert.equal(cache.peek(operation.key), model.get(operation.key));
        } else if (operation.kind === "has") {
          assert.equal(cache.has(operation.key), model.has(operation.key));
        } else if (operation.kind === "delete") {
          assert.equal(cache.delete(operation.key), model.delete(operation.key));
        } else if (operation.kind === "clear") {
          cache.clear();
          model.clear();
        } else {
          assert.deepEqual(cache.keys(), Array.from(model.keys()));
        }
        assert.equal(cache.size, model.size);
        assert.ok(cache.size <= capacity);
        assert.deepEqual(cache.keys(), Array.from(model.keys()));
        for (const key of model.keys()) assert.equal(cache.peek(key), model.get(key));
      }
    });
  });

  it("deduplicates concurrent requests and retries failed loads", async () => {
    await forAllAsync({ seed: 0x1702, cases: 30, label: "request cache dedup" }, rng => ({
      capacity: rng.int(1, 6),
      key: `month-${rng.int(0, 5)}`,
      value: rng.int(0, 10000),
      callers: rng.int(2, 6),
      failures: rng.int(0, 2),
    }), async ({ capacity, key, value, callers, failures }) => {
      const cache = new RequestCache<string, number>(capacity);
      let calls = 0;
      let release!: (value: number) => void;
      const first = cache.load(key, () => {
        calls++;
        return new Promise<number>(resolve => { release = resolve; });
      });
      const concurrent = Array.from({ length: callers - 1 }, () => cache.load(key, async () => {
        calls++;
        return value + 1;
      }));
      assert.equal(calls, 1);
      assert.equal(cache.pendingCount, 1);
      release(value);
      assert.deepEqual(await Promise.all([first, ...concurrent]), Array.from({ length: callers }, () => value));
      assert.equal(calls, 1);
      assert.equal(cache.pendingCount, 0);
      assert.equal(cache.get(key), value);
      assert.equal(cache.cachedCount, 1);
      assert.equal(await cache.load(key, async () => { calls++; return value + 2; }), value);
      assert.equal(calls, 1);

      for (let attempt = 0; attempt < failures; attempt++) {
        await assert.rejects(cache.load("failing", async () => { throw new Error("offline"); }), /offline/);
        assert.equal(cache.pendingCount, 0);
      }
      assert.equal(cache.get("failing"), undefined);
      const result = await cache.load("failing", async () => value + 10);
      assert.equal(result, value + 10);
      assert.equal(cache.get("failing"), value + 10);
      assert.equal(cache.pendingCount, 0);
    });
  });

  it("keeps the newest fresh response when older requests finish later", async () => {
    await forAllAsync({ seed: 0x1703, cases: 25, label: "request cache fresh generations" }, rng => ({
      capacity: rng.int(1, 4),
      initial: rng.bool() ? rng.int(0, 100) : undefined,
      generations: rng.int(2, 4),
      resolveOrder: rng.shuffle(Array.from({ length: rng.int(2, 4) }, (_, index) => index)),
      values: Array.from({ length: 4 }, () => rng.int(0, 1000)),
      failGeneration: rng.bool(0.35) ? rng.int(-1, 3) : -1,
    }), async ({ capacity, initial, generations, values, failGeneration }) => {
      const cache = new RequestCache<string, number>(capacity);
      if (initial !== undefined) await cache.load("k", async () => initial);
      const pending: Array<{ promise: Promise<number>; resolve: (value: number) => void; reject: (error: unknown) => void; index: number }> = [];
      for (let index = 0; index < generations; index++) {
        let resolve!: (value: number) => void;
        let reject!: (error: unknown) => void;
        const promise = new Promise<number>((res, rej) => { resolve = res; reject = rej; });
        const loader = () => promise;
        pending.push({ promise: cache.loadFresh("k", loader), resolve, reject, index });
      }
      assert.equal(cache.pendingCount, 1);
      for (let step = 0; step < generations; step++) {
        const item = pending[step];
        if (item.index === failGeneration) item.reject(new Error("fresh failed"));
        else item.resolve(values[item.index % values.length]);
        if (step % 2 === 0) await Promise.resolve();
      }
      await Promise.allSettled(pending.map(item => item.promise));
      assert.equal(cache.pendingCount, 0);
      const highest = pending[pending.length - 1];
      if (failGeneration === highest.index) {
        assert.equal(cache.get("k"), initial);
      } else {
        assert.equal(cache.get("k"), values[highest.index % values.length]);
      }
    });
  });

  it("includes every data input in calendar month cache keys", () => {
    forAll({ seed: 0x1704, cases: 200, label: "calendar cache keys" }, rng => {
      const makeInput = (): { mode: string; year: number; month: number; offset: number; latitude: number; longitude: number; method: number; latitudeAdjustmentMethod?: number } => ({
        mode: rng.pick(["hijri", "gregorian"]),
        year: rng.int(1400, 1500),
        month: rng.int(1, 12),
        offset: rng.int(-5, 5),
        latitude: Math.round(rng.float(-90, 90) * 1000) / 1000 || 0,
        longitude: Math.round(rng.float(-180, 180) * 1000) / 1000 || 0,
        method: rng.int(0, 23),
        ...(rng.bool(0.5) ? { latitudeAdjustmentMethod: rng.int(0, 3) } : {}),
      });
      const left = makeInput();
      const same = JSON.parse(JSON.stringify(left)) as typeof left;
      const different = makeInput();
      const keys: Array<"mode" | "year" | "month" | "offset" | "latitude" | "longitude" | "method" | "latitudeAdjustmentMethod"> = [
        "mode", "year", "month", "offset", "latitude", "longitude", "method", "latitudeAdjustmentMethod",
      ];
      return { left, same, different, mutateField: rng.pick(keys) };
    }, ({ left, same, different, mutateField }) => {
      const leftKey = calendarMonthCacheKey(left);
      assert.equal(calendarMonthCacheKey(same), leftKey);
      assert.equal(leftKey.split("|").length, 8);
      const mutated = { ...left };
      if (mutateField === "mode") mutated.mode = left.mode === "hijri" ? "gregorian" : "hijri";
      else if (mutateField === "year") mutated.year = left.year + 1;
      else if (mutateField === "month") mutated.month = left.month === 12 ? 1 : left.month + 1;
      else if (mutateField === "offset") mutated.offset = left.offset + 1;
      else if (mutateField === "latitude") mutated.latitude = left.latitude + 0.5;
      else if (mutateField === "longitude") mutated.longitude = left.longitude + 0.5;
      else if (mutateField === "method") mutated.method = left.method + 1;
      else mutated.latitudeAdjustmentMethod = (left.latitudeAdjustmentMethod ?? 0) + 1;
      assert.notEqual(calendarMonthCacheKey(mutated), leftKey);
      const rightKey = calendarMonthCacheKey(different);
      const sameAll = (["mode", "year", "month", "offset", "latitude", "longitude", "method"] as const).every(field => left[field] === different[field]) &&
        (left.latitudeAdjustmentMethod ?? 0) === (different.latitudeAdjustmentMethod ?? 0);
      assert.equal(rightKey === leftKey, sameAll);
      assert.equal(calendarMonthCacheKey({ ...left, latitudeAdjustmentMethod: undefined }), calendarMonthCacheKey({ ...left, latitudeAdjustmentMethod: 0 }));
    });
    forAll({ seed: 0x1705, cases: 100, label: "month key from date key" }, rng => {
      const year = rng.int(1900, 2200);
      const month = rng.int(1, 12);
      const day = rng.int(1, daysInMonth(year, month));
      return { year, month, day };
    }, ({ year, month, day }) => {
      assert.equal(monthKeyFromDateKey(`${year}-${month}-${day}`), `${year}-${month}`);
    });
  });
});

// ---------------------------------------------------------------------------
// 1.3.3 HTTP 503 retry, backoff, non-retryable statuses, empty body, error text
// ---------------------------------------------------------------------------

const RETRYABLE_STATUSES = [408, 425, 429, 500, 502, 503, 504];
const NON_RETRYABLE_STATUSES = [400, 401, 403, 404, 409, 418, 422, 451, 501, 505];

describe("1.3.3 service request retries and error messages", () => {
  it("classifies retryable statuses exactly and keeps the documented attempt and delay constants", () => {
    assert.equal(HTTP_ATTEMPTS, 3);
    assert.equal(HTTP_RETRY_DELAY_MS, 400);
    forAll({ seed: 0x1801, cases: 300, label: "retry status classification" }, rng => ({
      status: rng.pick([...Array.from({ length: 100 }, (_, index) => index + 200), ...Array.from({ length: 100 }, (_, index) => index + 400), ...Array.from({ length: 100 }, (_, index) => index + 500), rng.int(-5, 700)]),
    }), ({ status }) => {
      assert.equal(isRetryableStatus(status), RETRYABLE_STATUSES.includes(status));
    });
    for (const status of RETRYABLE_STATUSES) assert.equal(isRetryableStatus(status), true);
    for (const status of [200, 204, 301, 400, 401, 403, 404, 501, 505]) assert.equal(isRetryableStatus(status), false);
  });

  it("retries transient failures with linear backoff and reports service-named errors", async () => {
    await forAllAsync({ seed: 0x1802, cases: 120, label: "HTTP retry behavior" }, rng => {
      const attempts = rng.int(1, 4);
      const kind = rng.pick(["eventual-success", "all-retryable", "nonretryable", "empty-body", "network-then-success", "network-all"] as const);
      return {
        attempts,
        kind,
        label: rng.pick(["Prayer service", "Calendar service", "Hijri service", "Hijri calendar service"]),
        successAt: rng.int(1, attempts),
        retryableStatus: rng.pick(RETRYABLE_STATUSES),
        nonretryableStatus: rng.pick(NON_RETRYABLE_STATUSES),
        failAt: rng.int(1, attempts),
        payload: { code: rng.int(0, 999), name: rng.string(4) },
        successStatus: rng.int(200, 299),
      };
    }, async ({ attempts, kind, label, successAt, retryableStatus, nonretryableStatus, failAt, payload, successStatus }) => {
      let calls = 0;
      const waits: number[] = [];
      const sleep: Sleep = async ms => { waits.push(ms); };
      const fetchOnce = async (url: string): Promise<HttpResult> => {
        assert.equal(url, "https://example.test/time");
        calls++;
        if (kind === "eventual-success" || kind === "network-then-success") {
          if (calls < successAt) {
            if (kind === "network-then-success") throw new Error("net::ERR_CONNECTION_RESET");
            return { status: retryableStatus };
          }
          return { status: successStatus, json: payload };
        }
        if (kind === "all-retryable") return { status: retryableStatus };
        if (kind === "nonretryable") {
          return calls < failAt ? { status: retryableStatus } : { status: nonretryableStatus };
        }
        if (kind === "empty-body") return { status: rng_pick_success_status(calls), json: undefined };
        throw new Error("net::ERR_CONNECTION_RESET");
      };
      function rng_pick_success_status(index: number): number {
        return index % 2 === 0 ? 200 : 204;
      }
      let resolved: unknown;
      let error: unknown;
      try {
        resolved = await fetchJson<{ code: number; name: string }>(fetchOnce, "https://example.test/time", label, { attempts, sleep });
      } catch (caught) {
        error = caught;
      }
      if (kind === "eventual-success" || kind === "network-then-success") {
        assert.deepEqual(resolved, payload);
        assert.equal(error, undefined);
        assert.equal(calls, successAt);
        assert.deepEqual(waits, Array.from({ length: successAt - 1 }, (_, index) => HTTP_RETRY_DELAY_MS * (index + 1)));
        return;
      }
      if (kind === "all-retryable") {
        assert.equal(calls, attempts);
        assert.deepEqual(waits, Array.from({ length: attempts - 1 }, (_, index) => HTTP_RETRY_DELAY_MS * (index + 1)));
        const suffix = attempts > 1 ? `; tried ${attempts} times` : "";
        assert.equal(error instanceof Error ? error.message : String(error), `${label} is temporarily unavailable (HTTP ${retryableStatus})${suffix}.`);
        return;
      }
      if (kind === "nonretryable") {
        assert.equal(calls, failAt);
        assert.deepEqual(waits, Array.from({ length: failAt - 1 }, (_, index) => HTTP_RETRY_DELAY_MS * (index + 1)));
        assert.equal(error instanceof Error ? error.message : String(error), `${label} rejected the request (HTTP ${nonretryableStatus}).`);
        return;
      }
      if (kind === "empty-body") {
        assert.equal(calls, attempts);
        assert.deepEqual(waits, Array.from({ length: attempts - 1 }, (_, index) => HTTP_RETRY_DELAY_MS * (index + 1)));
        assert.equal(error instanceof Error ? error.message : String(error), `${label} returned an empty response.`);
        return;
      }
      assert.equal(calls, attempts);
      assert.deepEqual(waits, Array.from({ length: attempts - 1 }, (_, index) => HTTP_RETRY_DELAY_MS * (index + 1)));
      assert.equal(error instanceof Error ? error.message : String(error), "net::ERR_CONNECTION_RESET");
    });
  });

  it("uses the default attempt count and handles empty successful bodies and rejected statuses", async () => {
    let calls = 0;
    const waits: number[] = [];
    await assert.rejects(
      () => fetchJson(
        async () => { calls++; return { status: 503 }; },
        "https://example.test/time",
        "Prayer service",
        { sleep: async ms => { waits.push(ms); } },
      ),
      /Prayer service is temporarily unavailable \(HTTP 503\); tried 3 times\./,
    );
    assert.equal(calls, HTTP_ATTEMPTS);
    assert.deepEqual(waits, [HTTP_RETRY_DELAY_MS, HTTP_RETRY_DELAY_MS * 2]);

    calls = 0;
    await assert.rejects(
      () => fetchJson(
        async () => { calls++; return { status: 200, json: undefined }; },
        "https://example.test/time",
        "Prayer service",
        { sleep: async () => undefined },
      ),
      /Prayer service returned an empty response\./,
    );
    assert.equal(calls, HTTP_ATTEMPTS);

    calls = 0;
    await assert.rejects(
      () => fetchJson(
        async () => { calls++; return { status: 404 }; },
        "https://example.test/time",
        "Prayer service",
        { sleep: async () => undefined },
      ),
      /Prayer service rejected the request \(HTTP 404\)\./,
    );
    assert.equal(calls, 1);
  });
});

// ---------------------------------------------------------------------------
// 1.3.0–1.4.0 wiring: caching, coalesced refresh, outage notices, fallbacks
// ---------------------------------------------------------------------------

describe("1.3.0 to 1.4.0 runtime caching, refresh recovery, and service fallbacks", () => {
  it("wires debounced settings writes and queued refreshes in main.ts", () => {
    const onload = normalizeWhitespace(methodBody(mainTs, "onload"));
    assert.ok(onload.includes("this.settingsWriter = new CoalescedWriter<Settings>({"));
    assert.ok(onload.includes("save: value => this.saveData(value)"));
    assert.ok(onload.includes("read: () => this.settings"));
    assert.ok(onload.includes("onError: error => console.error(\"Salah & Hijri Times: couldn't save settings.\", error)"));

    const queue = normalizeWhitespace(methodBody(mainTs, "queueSettingsChange"));
    assert.ok(queue.includes("this.invalidateEventCaches();"));
    assert.ok(queue.includes("this.settingsWriter.schedule();"));
    assert.ok(queue.includes("window.clearTimeout(this.refreshDebounceTimer);"));
    assert.ok(queue.includes("}, 450);"));
    assert.ok(queue.includes("this.scheduleSettingsRevision++;"));
    assert.ok(queue.includes("this.settings.cachedSchedule = null;"));
    const debounceSet = queue.indexOf("window.setTimeout");
    const refreshCall = queue.indexOf("void this.refreshSchedule();");
    assert.ok(debounceSet >= 0 && refreshCall > debounceSet);

    const cancel = normalizeWhitespace(methodBody(mainTs, "cancelQueuedRefresh"));
    assert.ok(cancel.includes("window.clearTimeout(this.refreshDebounceTimer)"));
    assert.ok(cancel.includes("this.refreshDebounceTimer = 0;"));
    for (const method of ["detectAgain", "setLocation", "refreshNow", "saveAndRefresh"]) {
      const body = normalizeWhitespace(methodBody(mainTs, method));
      assert.ok(body.includes("this.cancelQueuedRefresh();"), `${method} must cancel a queued refresh`);
    }

    const unload = normalizeWhitespace(methodBody(mainTs, "onunload"));
    assert.ok(unload.indexOf("this.unloaded = true;") >= 0);
    assert.ok(unload.includes("window.clearTimeout(this.minuteTimer)"));
    assert.ok(unload.includes("window.clearInterval(this.refreshTimer)"));
    assert.ok(unload.includes("window.clearTimeout(this.refreshRetryTimer)"));
    assert.ok(unload.includes("window.clearTimeout(this.refreshDebounceTimer)"));
    assert.ok(unload.includes("this.settingsWriter?.dispose()"));
    assert.ok(unload.indexOf("this.unloaded = true;") < unload.indexOf("this.settingsWriter?.dispose()"));
  });

  it("coalesces and sequences refreshes, retries failures, and limits outage notices", () => {
    const refresh = normalizeWhitespace(methodBody(mainTs, "refreshSchedule"));
    assert.ok(refresh.includes("window.clearTimeout(this.refreshRetryTimer); this.refreshRetryTimer = 0;"));
    assert.ok(refresh.includes("const sequence = ++this.scheduleRefreshSequence;"));
    assert.ok(refresh.includes("{ forceRefresh, timeZoneHint }"));
    assert.equal((refresh.match(/if \(this\.unloaded \|\| sequence !== this\.scheduleRefreshSequence\) return false;/g) ?? []).length, 2);
    const firstStaleCheck = refresh.indexOf("if (this.unloaded || sequence !== this.scheduleRefreshSequence) return false;");
    const applySchedule = refresh.indexOf("this.schedule = schedule;");
    assert.ok(firstStaleCheck >= 0 && applySchedule > firstStaleCheck);
    assert.ok(refresh.includes("this.scheduleCoordinates = { ...coordinates };"));
    assert.ok(refresh.includes("this.settings.cachedSchedule = { schedule, fetchedAt: Date.now(), locationDate: schedule.localDate ?? dateAtLocation(new Date(), schedule.timezone)"));
    assert.ok(refresh.includes("this.eventsCache = null; this.tooltipCache = null;"));
    assert.ok(refresh.includes("this.settingsWriter.schedule();"));
    assert.ok(refresh.includes("this.tick();"));
    assert.ok(refresh.includes("this.armRefreshTimer();"));
    assert.ok(refresh.includes("this.armMaghribTimer();"));
    assert.ok(refresh.includes("if (this.refreshFailureNotified) { this.refreshFailureNotified = false; if (announceRecovery) new Notice(\"Prayer and Hijri times refreshed after a connection problem.\", 10_000); }"));
    assert.ok(refresh.includes("this.scheduleRetryAfterFailure();"));
    assert.ok(refresh.includes("if (!this.refreshFailureNotified || forceRefresh) { this.refreshFailureNotified = true; const kept = this.schedule || this.settings.cachedSchedule?.schedule;"));
    assert.ok(refresh.includes("\"Couldn't refresh prayer times: \" + (error instanceof Error ? error.message : \"unknown error\") + (kept ? \" Showing the last saved times and retrying shortly.\" : \" Retrying shortly.\")"));
    assert.ok(refresh.includes("if (scheduleRevision !== this.scheduleSettingsRevision) return false;"));

    const retry = normalizeWhitespace(methodBody(mainTs, "scheduleRetryAfterFailure"));
    assert.ok(retry.includes("if (this.unloaded || this.refreshRetryTimer) return;"));
    assert.ok(retry.includes("window.setTimeout(() => { this.refreshRetryTimer = 0; void this.refreshSchedule(); }, 30_000);"));

    const arm = normalizeWhitespace(methodBody(mainTs, "armRefreshTimer"));
    assert.ok(arm.includes("Math.min(MAX_REFRESH_MINUTES, Math.max(MIN_REFRESH_MINUTES, this.settings.refreshMinutes))"));
    assert.ok(arm.includes("minutes * 60_000"));
    const refreshNow = normalizeWhitespace(methodBody(mainTs, "refreshNow"));
    assert.ok(refreshNow.includes("if (await this.refreshSchedule(false, true))"));
    assert.equal(mainTs.includes("Request failed"), false);
  });

  it("refreshes when the location-local date changes and uses a shared timestamp snapshot", () => {
    const dayRefresh = normalizeWhitespace(methodBody(mainTs, "refreshIfDayChanged"));
    assert.ok(dayRefresh.includes("const schedule = this.schedule;"));
    assert.ok(dayRefresh.includes("if (!schedule || this.unloaded) return;"));
    assert.ok(dayRefresh.includes("const loadedDate = schedule.localDate ?? this.settings.cachedSchedule?.locationDate;"));
    assert.ok(dayRefresh.includes("const today = dateAtLocation(now, schedule.timezone);"));
    assert.ok(dayRefresh.includes("if (today === loadedDate || this.dayRefreshKey === today) return;"));
    assert.ok(dayRefresh.includes("this.dayRefreshKey = today;"));
    const markIndex = dayRefresh.indexOf("this.dayRefreshKey = today;");
    const refreshIndex = dayRefresh.indexOf("void this.refreshSchedule(false);");
    assert.ok(markIndex >= 0 && refreshIndex > markIndex, "mark the day before refreshing so failures do not loop every minute");

    const tick = normalizeWhitespace(methodBody(mainTs, "tick"));
    assert.ok(tick.includes("if (this.unloaded) return;"));
    assert.ok(tick.includes("const now = new Date();"));
    assert.ok(tick.includes("this.refreshIfDayChanged(now)"));
    assert.ok(tick.includes("this.renderStatus(now)"));
    assert.ok(tick.includes("this.checkNotifications(now)"));
    assert.ok(tick.includes("this.checkHijriMonthReminder(now)"));
    assert.ok(tick.includes("finally {"));
    assert.ok(tick.includes("this.minuteTimer = window.setTimeout(() => this.tick()"));
    for (const method of ["renderStatus", "checkNotifications", "checkHijriMonthReminder"]) {
      const signatureStart = mainTs.indexOf(`${method}(now = new Date())`);
      assert.ok(signatureStart >= 0, `${method} should accept a shared now snapshot`);
    }
  });

  it("passes the timezone hint only for the same location and remembers place timezones", () => {
    const refresh = normalizeWhitespace(methodBody(mainTs, "refreshSchedule"));
    assert.ok(refresh.includes("const timeZoneHint = this.scheduleCoordinates && sameCoordinates(this.scheduleCoordinates, coordinates) ? this.schedule?.timezone : undefined;"));
    assert.ok(refresh.includes("const schedule = await loadSchedule(settings, new Date(), { forceRefresh, timeZoneHint });"));
    const restore = normalizeWhitespace(methodBody(mainTs, "restoreCachedSchedule"));
    assert.ok(restore.includes("usableCachedSchedule(this.settings.cachedSchedule, {"));
    assert.ok(restore.includes("coordinates: this.settings.coordinates"));
    assert.ok(restore.includes("calculationMethod: this.settings.calculationMethod"));
    assert.ok(restore.includes("latitudeAdjustmentMethod: this.settings.latitudeAdjustmentMethod"));
    assert.ok(restore.includes("if (!cached) { if (this.settings.cachedSchedule) { this.settings.cachedSchedule = null; this.settingsWriter.schedule(); } return false; }"));
    assert.ok(restore.includes("this.scheduleCoordinates = { ...cached.coordinates };"));
    assert.ok(restore.includes("this.tick();"));
    const init = normalizeWhitespace(methodBody(mainTs, "initialize"));
    assert.ok(init.indexOf("this.restoreCachedSchedule();") < init.indexOf("await this.refreshSchedule();"));
    for (const method of ["detectAgain", "setLocation"]) {
      const body = normalizeWhitespace(methodBody(mainTs, method));
      assert.ok(body.includes("this.scheduleCoordinates = null;"), `${method} must clear the remembered schedule location`);
      assert.ok(body.includes("this.settings.cachedSchedule = null;"), `${method} must invalidate the cached schedule`);
    }

    const prayerTimes = normalizeWhitespace(prayerTimesTs);
    assert.ok(prayerTimes.includes("const responseCache = new RequestCache<string, unknown>(48);"));
    assert.ok(prayerTimes.includes("const timeZoneValidation = new Map<string, string | null>();"));
    assert.ok(prayerTimes.includes("const timeZoneByPlace = new Map<string, string>();"));
    assert.ok(prayerTimes.includes("const timeZoneHint = validTimeZone(options.timeZoneHint) ?? timeZoneByPlace.get(placeKey(settings));"));
    assert.ok(prayerTimes.includes("const requestedDate = timeZoneHint ? dateAtLocation(now, timeZoneHint) : deviceDate;"));
    assert.ok(prayerTimes.includes("if (locationDate !== requestedDate) { payload = await requestSchedule(scheduleUrl(locationDate, settings), forceRefresh);"));
    assert.ok(prayerTimes.includes("if (timeZone) rememberTimeZone(settings, timeZone);"));
    assert.ok(prayerTimes.includes("if (timeZoneValidation.size > 16)"));
    assert.ok(prayerTimes.includes("if (timeZoneByPlace.size > 16)"));
    assert.ok(prayerTimes.includes("valid = value;"));
    assert.ok(prayerTimes.includes("new Intl.DateTimeFormat(\"en-GB\", { timeZone: value });"));
    assert.ok(prayerTimes.includes("return `${coordinates.latitude}|${coordinates.longitude}`;"));
  });

  it("uses request caches for daily prayer, Hijri, and next-day Fajr calls with fresh bypass", () => {
    const normalized = normalizeWhitespace(prayerTimesTs);
    assert.ok(normalized.includes("return (forceRefresh ? responseCache.loadFresh(key, loader) : responseCache.load(key, loader)) as Promise<PrayerResponse>;"));
    assert.ok(normalized.includes("const request = forceRefresh ? responseCache.loadFresh(key, loader) : responseCache.load(key, loader);"));
    assert.ok(normalized.includes("const payload = await requestSchedule(scheduleUrl(date, settings), forceRefresh);"));
    assert.ok(normalized.includes("requestHijriConversion(shiftGregorianDate(locationDate, hijriDayOffset), settings, forceRefresh)"));
    assert.ok(normalized.includes("loadFajrMinutes(settings, shiftGregorianDate(locationDate, 1), forceRefresh)"));
    assert.ok(normalized.includes("if (payload.code !== 200) throw new Error(\"No prayer timings returned.\");"));
  });

  it("falls back from gToH to full timings and from gToHCalendar to full calendar data", () => {
    const prayerTimes = normalizeWhitespace(prayerTimesTs);
    assert.ok(prayerTimes.includes("const url = new URL(`https://api.aladhan.com/v1/gToH/${date}`);"));
    assert.ok(prayerTimes.includes("if (payload.code !== 200 || !payload.data?.hijri) throw new Error(\"No Hijri date returned.\");"));
    assert.ok(prayerTimes.includes("console.warn(\"Salah & Hijri Times: lightweight Hijri conversion failed; retrying with prayer timings.\", error);"));
    assert.ok(prayerTimes.includes("const fallback = await requestSchedule(scheduleUrl(date, settings), forceRefresh);"));
    assert.ok(prayerTimes.includes("const hijri = fallback.data?.date?.hijri;"));
    assert.ok(prayerTimes.includes("if (!hijri) throw new Error(\"The prayer service returned incomplete data.\");"));
    assert.ok(prayerTimes.includes("if (settings.latitudeAdjustmentMethod) { url.searchParams.set(\"latitudeAdjustmentMethod\", String(settings.latitudeAdjustmentMethod)); }"));
    assert.ok(prayerTimes.includes("const hijriPromise = hijriDayOffset !== 0 ? requestHijriConversion(shiftGregorianDate(locationDate, hijriDayOffset), settings, forceRefresh) : Promise.resolve(payload.data.date.hijri);"));
    assert.ok(prayerTimes.includes("const [hijri, nextFajr] = await Promise.all([hijriPromise, nextFajrPromise]);"));
    const convertedIndex = prayerTimes.indexOf("const fallback = await requestSchedule(scheduleUrl(date, settings), forceRefresh);");
    assert.ok(convertedIndex > prayerTimes.indexOf("try {"), "fallback must be inside catch");

    const calendar = normalizeWhitespace(calendarTs);
    assert.ok(calendar.includes("const payload = await requestJson<HijriCalendarResponse>("));
    assert.ok(calendar.includes("`https://api.aladhan.com/v1/gToHCalendar/${month}/${year}`, \"Hijri calendar service\""));
    assert.ok(calendar.includes("if (payload.code !== 200 || !Array.isArray(payload.data)) throw new Error(\"The Hijri calendar service returned invalid data.\");"));
    assert.ok(calendar.includes("if (!labels.size || labels.size !== payload.data.length) { throw new Error(\"The Hijri calendar service returned invalid data.\"); }"));
    assert.ok(calendar.includes("console.warn(\"Salah calendar: Hijri label endpoint failed; using the full calendar response.\", error);"));
    assert.ok(calendar.includes("const entries = await this.fetchCalendarMonth(\"calendar\", year, month);"));
    assert.ok(calendar.includes("if (!labels.size) throw new Error(\"The calendar service returned no Hijri labels.\");"));
    assert.ok(calendar.includes("const entries = mapCalendarDates(payload.data); if (!entries.length) throw new Error(\"The calendar service returned no calendar dates.\");"));
    assert.ok(calendar.includes("if (!complete) throw new Error(\"Unable to load all dates for this calendar month. Try again.\");"));
    assert.ok(calendar.includes("if (!complete) throw new Error(\"Unable to load all Hijri labels for this calendar month. Try again.\");"));
    assert.ok(calendar.includes("if (this.settings.latitudeAdjustmentMethod) { query.set(\"latitudeAdjustmentMethod\", String(this.settings.latitudeAdjustmentMethod)); }"));

    const bridge = normalizeWhitespace(readRepoFile("src/obsidian-http.ts"));
    assert.ok(bridge.includes("return fetchJson<T>("));
    assert.ok(bridge.includes("method: \"GET\", headers: { Accept: \"application/json\" }, throw: false,"));
    assert.ok(bridge.includes("json: response.status >= 200 && response.status < 300 ? response.json : undefined,"));
    assert.ok(bridge.includes("url.toString(),"));
  });

  it("bounds calendar caches, deduplicates requests, retries failed shifted months, and prefetches neighbours", () => {
    const calendar = normalizeWhitespace(calendarTs);
    assert.ok(calendar.includes("const CALENDAR_CACHE_MONTHS = 48;"));
    assert.ok(calendar.includes("const PREFETCH_DELAY_MS = 250;"));
    assert.ok(calendar.includes("const responseCache = new RequestCache<string, CalendarEntry[]>(CALENDAR_CACHE_MONTHS);"));
    assert.ok(calendar.includes("const hijriLabelCache = new RequestCache<string, Map<string, HijriLabel>>(CALENDAR_CACHE_MONTHS);"));
    assert.ok(calendar.includes("const composedMonthCache = new LruCache<string, CalendarEntry[]>(CALENDAR_CACHE_MONTHS);"));
    assert.ok(calendar.includes("const cached = composedMonthCache.get(cacheKey); if (cached && cached.length) return cached;"));
    assert.ok(calendar.includes("if (complete) composedMonthCache.set(cacheKey, result);"));
    assert.equal((calendar.match(/complete = false;/g) ?? []).length, 2);
    assert.ok(calendar.includes("return [] as CalendarEntry[];"));
    assert.ok(calendar.includes("return new Map<string, HijriLabel>();"));
    assert.ok(calendar.includes("return responseCache.load(key, async () => {"));
    assert.ok(calendar.includes("return hijriLabelCache.load(key, async () => {"));

    const prefetch = normalizeWhitespace(methodBody(calendarTs, "prefetchMonth"));
    assert.ok(prefetch.includes("if (composedMonthCache.peek(key) !== undefined || this.prefetching.has(key)) return;"));
    assert.ok(prefetch.includes("this.prefetching.add(key);"));
    assert.ok(prefetch.includes("try { await this.loadMonth(target); } catch (error) { console.debug(\"Salah calendar could not prefetch an adjacent month.\", error); } finally { this.prefetching.delete(key); }"));
    const neighbours = normalizeWhitespace(methodBody(calendarTs, "prefetchNeighbors"));
    assert.ok(neighbours.includes("const targets = [-1, 1].map(amount => {"));
    assert.ok(neighbours.includes("if (!this.modalEl.isConnected) return;"));
    assert.ok(neighbours.includes("await Promise.all(targets.map(target => this.prefetchMonth(target)));"));
    const schedulePrefetch = normalizeWhitespace(methodBody(calendarTs, "schedulePrefetch"));
    assert.ok(schedulePrefetch.includes("window.clearTimeout(this.prefetchTimer);"));
    assert.ok(schedulePrefetch.includes("if (this.modalEl.isConnected) void this.prefetchNeighbors();"));
    assert.ok(schedulePrefetch.includes("}, PREFETCH_DELAY_MS);"));
    const render = normalizeWhitespace(methodBody(calendarTs, "render"));
    assert.ok(render.includes("window.clearTimeout(this.prefetchTimer); this.prefetchTimer = 0;"));
    assert.ok(render.includes("this.renderDays(grid, entries, detail); this.schedulePrefetch();"));
    const onClose = normalizeWhitespace(methodBody(calendarTs, "onClose"));
    assert.ok(onClose.includes("window.clearTimeout(this.prefetchTimer); this.prefetchTimer = 0; this.prefetching.clear();"));
  });

  it("cancels time-picker frames/timers on close and caches unchanged events and tooltips", () => {
    const picker = classBody(mainTs, "TimePickerModal");
    assert.ok(picker.includes("private animationFrames = new Set<number>();"));
    assert.ok(picker.includes("private timers = new Set<number>();"));
    const onClose = normalizeWhitespace(methodBody(picker, "onClose"));
    assert.ok(onClose.includes("for (const id of this.animationFrames) window.cancelAnimationFrame(id);"));
    assert.ok(onClose.includes("for (const id of this.timers) window.clearTimeout(id);"));
    assert.ok(onClose.includes("this.animationFrames.clear(); this.timers.clear();"));
    assert.ok(onClose.includes("super.onClose();"));
    const scheduleFrame = normalizeWhitespace(methodBody(picker, "scheduleFrame"));
    assert.ok(scheduleFrame.includes("this.animationFrames.delete(id);"));
    const scheduleTimer = normalizeWhitespace(methodBody(picker, "scheduleTimer"));
    assert.ok(scheduleTimer.includes("this.timers.delete(id);"));

    const getEvents = normalizeWhitespace(methodBody(mainTs, "getConfiguredEvents"));
    assert.ok(getEvents.includes("if (cached && cached.schedule === this.schedule && cached.revision === this.settingsRevision) return cached.events;"));
    assert.ok(getEvents.includes("this.eventsCache = { schedule: this.schedule, revision: this.settingsRevision, events };"));
    const renderStatus = normalizeWhitespace(methodBody(mainTs, "renderStatus"));
    assert.ok(renderStatus.includes("if (cachedTooltip && cachedTooltip.schedule === this.schedule && cachedTooltip.revision === this.settingsRevision) { tooltip = cachedTooltip.text; } else {"));
    assert.ok(renderStatus.includes("this.tooltipCache = { schedule: this.schedule, revision: this.settingsRevision, text: tooltip };"));
    assert.ok(renderStatus.includes("if (tooltip !== this.lastStatusTooltip) { this.statusBar.title = tooltip; this.lastStatusTooltip = tooltip; }"));
    assert.ok(renderStatus.includes("this.nextEventTracker.next(events, now, this.schedule.timezone)"));
    const refresh = normalizeWhitespace(methodBody(mainTs, "refreshSchedule"));
    assert.ok(refresh.includes("this.eventsCache = null; this.tooltipCache = null;"));
    const unload = normalizeWhitespace(methodBody(mainTs, "onunload"));
    assert.ok(unload.includes("this.eventsCache = null; this.tooltipCache = null;"));
  });

  it("keys notification history by location date and special notices by Hijri day", () => {
    const notifications = normalizeWhitespace(methodBody(mainTs, "checkNotifications"));
    assert.ok(notifications.includes("const timeZone = this.schedule.timezone;"));
    assert.ok(notifications.includes("const nowDateKey = locationDateKey(now, timeZone);"));
    assert.ok(notifications.includes("const nowMinute = minutesAtLocation(now, timeZone);"));
    assert.ok(notifications.includes("if (resolveNext === null) resolveNext = createNextOccurrenceResolver(now, timeZone);"));
    assert.ok(notifications.includes("localMinuteIndex(target, timeZone) - nowMinuteIndex === lead"));
    assert.ok(notifications.includes("nowDateKey + \"|reached|\" + event.kind + \"|\" + event.name + \"|\" + event.time"));
    assert.ok(notifications.includes("locationDateKey(target, timeZone) + \"|before-\" + lead + \"|\" + event.kind + \"|\" + event.name + \"|\" + event.time"));
    assert.ok(notifications.includes("this.collectSpecialDayMessages(remember);"));

    const special = normalizeWhitespace(methodBody(mainTs, "collectSpecialDayMessages"));
    assert.ok(special.includes("const key = specialDayNoticeKey(this.schedule.hijriNumeric, definition.id);"));
    assert.ok(special.includes("const key = specialDayNoticeKey"));
    assert.ok(special.includes("remember( key, specialDayNotice(definition, day, HIJRI_MONTH_NAMES[month - 1]), )") || (special.includes("remember(") && special.includes("specialDayNotice(definition, day, HIJRI_MONTH_NAMES[month - 1])")));
    assert.equal(special.includes("nowDateKey"), false);
    assert.ok(special.includes("this.settings.eventNotifications[\"calendar|\" + definition.id] ?? { reached: true, advance: false }"));

    const monthReminder = normalizeWhitespace(methodBody(mainTs, "checkHijriMonthReminder"));
    assert.ok(monthReminder.includes("const key = shouldShowHijriMonthReminder("));
    assert.ok(monthReminder.includes("this.schedule.hijriNumeric"));
    assert.ok(monthReminder.includes("Math.floor(minutesAtLocation(now, this.schedule.timezone) / 60)"));
    assert.ok(monthReminder.includes("this.settings.newHijriMonthReminder"));
    assert.ok(monthReminder.includes("this.settings.lastHijriMonthReminderKey"));
    const assign = monthReminder.indexOf("this.settings.lastHijriMonthReminderKey = key;");
    const persist = monthReminder.indexOf("void this.persistSettings();");
    const show = monthReminder.indexOf("this.showHijriMonthReminder();");
    assert.ok(assign > 0 && persist > assign && show > persist, "persist the month key before showing the reminder");
    const reminderUi = normalizeWhitespace(methodBody(mainTs, "showHijriMonthReminder"));
    assert.ok(reminderUi.includes("\"Yes\""));
    assert.ok(reminderUi.includes("\"No, update now\""));
    assert.ok(reminderUi.includes("\"Don't remind me\""));
    assert.ok(reminderUi.includes("this.settings.newHijriMonthReminder = false;"));
    assert.ok(reminderUi.includes("this.openHijriOffsetEditor();"));
    assert.ok(reminderUi.includes("\"New Hijri \" + \"Month has started. Did you update the Hijri \" + \"Offset according to the local moon sighting?\""));
  });

  it("refreshes the location panel after saving coordinates and keeps active-tab state", () => {
    const tab = normalizeWhitespace(classBody(mainTs, "SalahSettingsTab"));
    assert.ok(tab.includes("const rerenderIfActive = (tab: SettingsTabId): void => { if (this.activeTab === tab) this.refreshAtCurrentScroll(); };"));
    assert.ok(tab.includes("void this.plugin.setLocation({ latitude, longitude }, locationName || \"Manual location\").then(() => rerenderIfActive(tab));"));
    assert.ok(tab.includes("void this.plugin.detectAgain(false).then(() => rerenderIfActive(tab));"));
    assert.ok(tab.includes("this.plugin.openLocationPicker(() => rerenderIfActive(tab));"));
  });
});
