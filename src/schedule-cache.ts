/** Validation for the persisted startup schedule. */
import { dateAtLocation } from "./hijri-date";
import type { CachedSchedule, Coordinates, Schedule } from "./types";

/** Maximum age of a cached schedule. The local-date check is the primary guard. */
export const MAX_CACHED_SCHEDULE_AGE_MS = 36 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Structural check for a persisted schedule, tolerant of extra legacy fields. */
export function isValidSchedule(value: unknown): value is Schedule {
  if (!isRecord(value)) return false;
  if (!Array.isArray(value.prayers) || value.prayers.length === 0) return false;
  for (const prayer of value.prayers) {
    if (!isRecord(prayer) || typeof prayer.name !== "string" || typeof prayer.time !== "string") return false;
  }
  if (typeof value.hijriDate !== "string" || typeof value.hijriNumeric !== "string" || typeof value.hijriMonth !== "string") return false;
  if (typeof value.locationName !== "string") return false;
  const weekday = value.weekday;
  if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return false;
  if (value.timezone !== undefined && typeof value.timezone !== "string") return false;
  if (value.localDate !== undefined && typeof value.localDate !== "string") return false;
  return true;
}

export interface CachedScheduleContext {
  coordinates: Coordinates | null;
  calculationMethod: number;
  /** Missing/0 means no high-latitude adjustment. */
  latitudeAdjustmentMethod?: number;
  now?: Date;
}

function sameCoordinates(left: Coordinates, right: Coordinates): boolean {
  return Math.abs(left.latitude - right.latitude) < 1e-6 && Math.abs(left.longitude - right.longitude) < 1e-6;
}

/**
 * Return the cached schedule when it belongs to the current location, method,
 * and location-local day. Anything missing, malformed, or expired is rejected.
 */
export function usableCachedSchedule(value: unknown, context: CachedScheduleContext): CachedSchedule | null {
  if (!isRecord(value)) return null;
  if (!context.coordinates) return null;
  if (!isValidSchedule(value.schedule)) return null;
  if (!isRecord(value.coordinates)) return null;
  const latitude = value.coordinates.latitude;
  const longitude = value.coordinates.longitude;
  if (typeof latitude !== "number" || typeof longitude !== "number") return null;
  const fetchedAt = value.fetchedAt;
  if (typeof fetchedAt !== "number" || !Number.isFinite(fetchedAt)) return null;
  if (typeof value.locationDate !== "string") return null;
  if (typeof value.calculationMethod !== "number" || value.calculationMethod !== context.calculationMethod) return null;
  const latitudeAdjustmentMethod = typeof value.latitudeAdjustmentMethod === "number" ? value.latitudeAdjustmentMethod : 0;
  if (latitudeAdjustmentMethod !== (context.latitudeAdjustmentMethod ?? 0)) return null;
  if (!sameCoordinates({ latitude, longitude }, context.coordinates)) return null;

  const now = context.now ?? new Date();
  const age = now.getTime() - fetchedAt;
  if (age < -CLOCK_SKEW_MS || age > MAX_CACHED_SCHEDULE_AGE_MS) return null;

  const timezone = value.schedule.timezone;
  const expectedDate = dateAtLocation(now, timezone);
  if (value.locationDate !== expectedDate) return null;
  if (value.schedule.localDate && value.schedule.localDate !== value.locationDate) return null;

  return {
    schedule: value.schedule,
    fetchedAt,
    locationDate: value.locationDate,
    coordinates: { latitude, longitude },
    calculationMethod: value.calculationMethod,
    latitudeAdjustmentMethod,
  };
}
