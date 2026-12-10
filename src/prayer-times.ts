import { requestUrl } from "obsidian";
import { fetchJson } from "./http";
import type { Settings, Schedule } from "./types";
import { formatTime, parseTime } from "./time";
import { nightTimeFromMinutes } from "./calendar-data";
import { dateAtLocation, hijriAdjustmentForNow, minutesAtLocation, shiftGregorianDate } from "./hijri-date";
import { HIJRI_MONTH_NAMES } from "./islamic-events";

interface HijriDate {
  day: string;
  year: string;
  month: { number: number };
}

type PrayerResponse = {
  code: number;
  data: {
    timings: Record<string, string>;
    date: { hijri: HijriDate };
    meta?: { timezone?: string; timezonestring?: string };
  };
};

type HijriResponse = {
  code: number;
  data: { hijri: HijriDate };
};

const PRAYER_NAMES = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;

/** Reject a malformed service timezone before it reaches Intl-based countdowns. */
function validTimeZone(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return value;
  } catch {
    return undefined;
  }
}

/** Build a timings request for one location-local Gregorian date. */
function scheduleUrl(date: string, settings: Settings): URL {
  const { latitude, longitude } = settings.coordinates!;
  const url = new URL(`https://api.aladhan.com/v1/timings/${date}`);
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("method", String(settings.calculationMethod));
  if (settings.latitudeAdjustmentMethod) {
    url.searchParams.set("latitudeAdjustmentMethod", String(settings.latitudeAdjustmentMethod));
  }
  return url;
}

/**
 * Fetch one URL through Obsidian's native HTTP bridge, which also works on mobile.
 *
 * `throw: false` keeps a 503 inspectable so `fetchJson` can retry it instead of
 * surfacing Obsidian's raw "Request failed, status 503" error. The `.json`
 * getter is read only on success because it throws on an HTML error page.
 */
async function requestJson<T>(url: URL, label: string): Promise<T> {
  return fetchJson<T>(
    async target => {
      const response = await requestUrl({
        url: target,
        method: "GET",
        headers: { Accept: "application/json" },
        throw: false,
      });
      return {
        status: response.status,
        json: response.status >= 200 && response.status < 300 ? response.json : undefined,
      };
    },
    url.toString(),
    label,
  );
}

/** Fetch a date, retrying the service's intermittent 503 responses. */
async function requestSchedule(url: URL): Promise<PrayerResponse> {
  const payload = await requestJson<PrayerResponse>(url, "Prayer service");
  if (payload.code !== 200) throw new Error("No prayer timings returned.");
  return payload;
}

/**
 * Convert one Gregorian date to Hijri without downloading prayer timings.
 *
 * Live parity was verified against the timings endpoint across multiple months,
 * dates, and calculation methods. If the lighter endpoint is unavailable, the
 * original timings request is used so the schedule never loses its Hijri date.
 */
async function requestHijriConversion(date: string, settings: Settings): Promise<HijriDate> {
  const url = new URL(`https://api.aladhan.com/v1/gToH/${date}`);
  try {
    const payload = await requestJson<HijriResponse>(url, "Hijri service");
    if (payload.code !== 200 || !payload.data?.hijri) throw new Error("No Hijri date returned.");
    return payload.data.hijri;
  } catch (error) {
    console.warn("Salah & Hijri Times: lightweight Hijri conversion failed; retrying with prayer timings.", error);
    return (await requestSchedule(scheduleUrl(date, settings))).data.date.hijri;
  }
}

/** Fetch one day's Fajr in location minutes, applying the user's offset. */
export async function loadFajrMinutes(settings: Settings, date: string): Promise<number | null> {
  const payload = await requestSchedule(scheduleUrl(date, settings));
  const base = parseTime(payload.data.timings.Fajr);
  if (base === null) return null;
  const offset = settings.prayerTimeOffsets?.Fajr || 0;
  return ((base + offset) % 1440 + 1440) % 1440;
}

/** Load one local day's prayer schedule and service-adjusted Hijri date. */
export async function loadSchedule(settings: Settings, now = new Date()): Promise<Schedule> {
  if (!settings.coordinates) throw new Error("Set location in plugin settings.");
  const date = `${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`;
  let payload = await requestSchedule(scheduleUrl(date, settings));
  // The API determines timezone from coordinates. If device and location are on
  // different calendar days, refetch using the location's date before using timings.
  const timeZone = validTimeZone(payload.data.meta?.timezone || payload.data.meta?.timezonestring);
  const locationDate = dateAtLocation(now, timeZone);
  if (locationDate !== date) {
    payload = await requestSchedule(scheduleUrl(locationDate, settings));
  }

  const timings = payload.data.timings;
  const adjusted = new Map<string, { time: string; minutes: number | null }>();
  for (const name of PRAYER_NAMES) {
    const base = parseTime(timings[name]);
    const offset = settings.prayerTimeOffsets?.[name] || 0;
    const minutes = base === null ? null : ((base + offset) % 1440 + 1440) % 1440;
    adjusted.set(name, { time: minutes === null ? timings[name] : formatTime(minutes), minutes });
  }
  const adjustedTime = (name: string): string => adjusted.get(name)?.time ?? timings[name];

  // Compare the location's current wall clock to that location's Maghrib.
  const nowMinutes = minutesAtLocation(now, timeZone);
  const hijriDayOffset = hijriAdjustmentForNow(settings.hijriOffset, settings.hijriRollover, nowMinutes, adjustedTime("Maghrib"));
  let hijri = payload.data.date.hijri;
  if (hijriDayOffset !== 0) {
    // Some API deployments ignore the documented adjustment query parameter. Requesting
    // the converted Hijri date for a shifted Gregorian day works consistently while the
    // prayer rows continue to use timings from the actual location-local date.
    hijri = await requestHijriConversion(shiftGregorianDate(locationDate, hijriDayOffset), settings);
  }

  // Maghrib is the sunset prayer and is the only evening prayer row.
  const prayers: Record<string, string> = {
    Fajr: adjustedTime("Fajr"),
    Sunrise: adjustedTime("Sunrise"),
    Dhuhr: adjustedTime("Dhuhr"),
    Asr: adjustedTime("Asr"),
    Maghrib: adjustedTime("Maghrib"),
    Isha: adjustedTime("Isha"),
  };
  const maghrib = adjusted.get("Maghrib")?.minutes ?? null;
  const fajr = adjusted.get("Fajr")?.minutes ?? null;
  if (maghrib !== null && fajr !== null) {
    // Islamic midnight and Last Third belong to the night that starts at this
    // Maghrib and ends at tomorrow's Fajr. Requesting tomorrow's Fajr keeps the
    // night length from using the Fajr that already passed this morning; fall
    // back to today's if the extra request fails.
    let nextFajr = fajr;
    try {
      nextFajr = (await loadFajrMinutes(settings, shiftGregorianDate(locationDate, 1))) ?? fajr;
    } catch (error) {
      console.warn("Salah & Hijri Times: couldn't fetch tomorrow's Fajr; using today's for midnight.", error);
    }
    // Islamic midnight is halfway through the night; Last Third begins two-thirds
    // of the way. Both are calculated from the same parsed minutes, never fetched,
    // and have no Iqama.
    prayers.Midnight = nightTimeFromMinutes(maghrib, nextFajr, 1 / 2);
    prayers.Tahajjud = nightTimeFromMinutes(maghrib, nextFajr, 2 / 3);
  }

  const day = Number(hijri.day);
  const month = hijri.month.number;
  const year = Number(hijri.year);
  const [localDay, localMonth, localYear] = locationDate.split("-").map(Number);
  const weekday = new Date(localYear, localMonth - 1, localDay).getDay();
  return {
    prayers: Object.entries(prayers).map(([name, time]) => ({ name, time })),
    hijriDate: `${day} ${HIJRI_MONTH_NAMES[month - 1]} ${year} AH`,
    hijriNumeric: `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`,
    hijriMonth: String(month).padStart(2, "0"),
    locationName: settings.locationName,
    timezone: timeZone,
    localDate: locationDate,
    weekday,
  };
}
