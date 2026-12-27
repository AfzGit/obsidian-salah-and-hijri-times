import { dateAtLocation } from "./hijri-date";
import { validCoordinates } from "./coordinates";
import { parseTime } from "./time";
import type { CachedSchedule, Coordinates, Schedule } from "./types";

export const MAX_CACHED_SCHEDULE_AGE_MS = 36 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isValidHijriNumeric(value: string): boolean {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (!match) return false;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  return day >= 1 && day <= 30 && month >= 1 && month <= 12 && year >= 1 && year <= 9999;
}

function isValidLocalDate(value: string): boolean {
  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(value);
  if (!match) return false;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  return day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 1 && year <= 9999;
}

export function isValidSchedule(value: unknown): value is Schedule {
  if (!isRecord(value)) return false;
  if (!Array.isArray(value.prayers) || value.prayers.length === 0) return false;
  for (const prayer of value.prayers) {
    if (!isRecord(prayer) || typeof prayer.name !== "string" || !prayer.name.trim() || typeof prayer.time !== "string" || parseTime(prayer.time) === null) return false;
  }
  if (typeof value.hijriDate !== "string" || !value.hijriDate.trim()) return false;
  if (typeof value.hijriNumeric !== "string" || !isValidHijriNumeric(value.hijriNumeric)) return false;
  if (typeof value.hijriMonth !== "string" || !/^(0?[1-9]|1[0-2])$/.test(value.hijriMonth)) return false;
  if (typeof value.locationName !== "string") return false;
  const weekday = value.weekday;
  if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return false;
  if (value.timezone !== undefined && (typeof value.timezone !== "string" || !isValidTimeZone(value.timezone))) return false;
  if (value.localDate !== undefined && (typeof value.localDate !== "string" || !isValidLocalDate(value.localDate))) return false;
  return true;
}

export interface CachedScheduleContext {
  coordinates: Coordinates | null;
  calculationMethod: number;

  latitudeAdjustmentMethod?: number;
  now?: Date;
  prayerTimeOffsets?: Record<string, number>;
  hijriOffset?: number;
  hijriRollover?: "maghrib" | "midnight";
  locationName?: string;
}

function sameCoordinates(left: Coordinates, right: Coordinates): boolean {
  return Math.abs(left.latitude - right.latitude) < 1e-6 && Math.abs(left.longitude - right.longitude) < 1e-6;
}

export function usableCachedSchedule(value: unknown, context: CachedScheduleContext): CachedSchedule | null {
  if (!isRecord(value)) return null;
  if (!context.coordinates || !validCoordinates(context.coordinates)) return null;
  if (!isValidSchedule(value.schedule)) return null;
  if (!isRecord(value.coordinates)) return null;
  const latitude = value.coordinates.latitude;
  const longitude = value.coordinates.longitude;
  if (typeof latitude !== "number" || typeof longitude !== "number" || !validCoordinates({ latitude, longitude })) return null;
  const fetchedAt = value.fetchedAt;
  if (typeof fetchedAt !== "number" || !Number.isFinite(fetchedAt)) return null;
  if (typeof value.locationDate !== "string" || !/^\d{1,2}-\d{1,2}-\d{4}$/.test(value.locationDate)) return null;
  if (typeof value.calculationMethod !== "number" || !Number.isFinite(value.calculationMethod) || value.calculationMethod !== context.calculationMethod) return null;
  if (value.latitudeAdjustmentMethod !== undefined &&
    (typeof value.latitudeAdjustmentMethod !== "number" || !Number.isFinite(value.latitudeAdjustmentMethod))) return null;
  const latitudeAdjustmentMethod = value.latitudeAdjustmentMethod ?? 0;
  if (latitudeAdjustmentMethod !== (context.latitudeAdjustmentMethod ?? 0)) return null;
  if (!sameCoordinates({ latitude, longitude }, context.coordinates)) return null;
  if (context.locationName !== undefined && value.schedule.locationName !== context.locationName) return null;
  if (context.prayerTimeOffsets !== undefined) {
    if (!isRecord(value.prayerTimeOffsets)) return null;
    const keys = new Set([...Object.keys(context.prayerTimeOffsets), ...Object.keys(value.prayerTimeOffsets)]);
    for (const key of keys) {
      if (value.prayerTimeOffsets[key] !== context.prayerTimeOffsets[key]) return null;
    }
  }
  if (context.hijriOffset !== undefined && value.hijriOffset !== context.hijriOffset) return null;
  if (context.hijriRollover !== undefined && value.hijriRollover !== context.hijriRollover) return null;

  const now = context.now ?? new Date();
  if (!Number.isFinite(now.getTime())) return null;
  const age = now.getTime() - fetchedAt;
  if (age < -CLOCK_SKEW_MS || age > MAX_CACHED_SCHEDULE_AGE_MS) return null;

  const timezone = value.schedule.timezone;
  const expectedDate = dateAtLocation(now, timezone);
  if (value.locationDate !== expectedDate) return null;
  if (value.schedule.localDate && value.schedule.localDate !== value.locationDate) return null;

  const storedOffsets = value.prayerTimeOffsets;
  const storedHijriOffset = value.hijriOffset;
  const storedRollover = value.hijriRollover;
  return {
    schedule: value.schedule,
    fetchedAt,
    locationDate: value.locationDate,
    coordinates: { latitude, longitude },
    calculationMethod: value.calculationMethod,
    latitudeAdjustmentMethod,
    ...(storedOffsets !== undefined ? { prayerTimeOffsets: { ...storedOffsets as Record<string, number> } } : {}),
    ...(typeof storedHijriOffset === "number" ? { hijriOffset: storedHijriOffset } : {}),
    ...(storedRollover === "maghrib" || storedRollover === "midnight" ? { hijriRollover: storedRollover } : {}),
  };
}
