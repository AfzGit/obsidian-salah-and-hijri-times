import { locationDateParts, locationOffsetMs, zonedDateTimeToInstant } from "./hijri-date";

export function parseTime(value: string): number | null {
  const length = value.length;
  if (length !== 4 && length !== 5) return null;
  const colon = length - 3;
  if (value.charCodeAt(colon) !== 58) return null;
  const hourStart = length === 4 ? 0 : 1;
  for (let index = 0; index < length; index++) {
    if (index === colon) continue;
    const code = value.charCodeAt(index);
    if (code < 48 || code > 57) return null;
  }
  const hour = hourStart === 0
    ? value.charCodeAt(0) - 48
    : (value.charCodeAt(0) - 48) * 10 + value.charCodeAt(1) - 48;
  const minute = (value.charCodeAt(length - 2) - 48) * 10 + value.charCodeAt(length - 1) - 48;
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

export function formatTime(totalMinutes: number): string {
  const wrapped = (totalMinutes % 1440 + 1440) % 1440;
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Render minutes after midnight in either 24-hour or compact 12-hour form. */
export function formatClock(totalMinutes: number, use24Hour = false): string {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  if (use24Hour) return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")}${hour >= 12 ? " pm" : " am"}`;
}

/** Render a 24-hour clock value using a compact 12-hour label. */
export function clock(value: string): string {
  return formatClockText(value, false);
}

export function formatClockText(value: string, use24Hour: boolean): string {
  const totalMinutes = parseTime(value);
  return totalMinutes === null ? value : formatClock(totalMinutes, use24Hour);
}

export interface TimedEvent { name: string; time: string }
export interface UpcomingEvent extends TimedEvent { delta: number }

/**
 * Instant of the next occurrence of a wall-clock time.
 *
 * With a timezone, the target wall time is converted to an absolute instant so
 * daylight-saving transitions and device/location timezone differences are
 * respected. Without one, the previous device-local behaviour is preserved.
 */
export function nextOccurrenceInstant(eventMinutes: number, now: Date, timeZone?: string): Date {
  if (!timeZone) {
    const eventDate = new Date(now);
    eventDate.setHours(Math.floor(eventMinutes / 60), eventMinutes % 60, 0, 0);
    if (eventDate <= now) eventDate.setDate(eventDate.getDate() + 1);
    return eventDate;
  }

  const wall = locationDateParts(now, timeZone);
  const nowMinutes = wall.hour * 60 + wall.minute;
  const dayOffset = eventMinutes <= nowMinutes ? 1 : 0;
  const target = zonedDateTimeToInstant(
    wall.year,
    wall.month,
    wall.day + dayOffset,
    Math.floor(eventMinutes / 60),
    eventMinutes % 60,
    timeZone,
  );
  if (target.getTime() > now.getTime()) return target;
  // An ambiguous DST fall-back wall time can resolve behind `now`; the next
  // occurrence is still one day later.
  return zonedDateTimeToInstant(
    wall.year,
    wall.month,
    wall.day + dayOffset + 1,
    Math.floor(eventMinutes / 60),
    eventMinutes % 60,
    timeZone,
  );
}

function createNextOccurrenceMsResolver(now: Date, timeZone?: string): (eventMinutes: number) => number {
  const nowMs = now.getTime();
  if (!timeZone) {
    return eventMinutes => {
      const eventDate = new Date(now);
      eventDate.setHours(Math.floor(eventMinutes / 60), eventMinutes % 60, 0, 0);
      if (eventDate.getTime() <= nowMs) eventDate.setDate(eventDate.getDate() + 1);
      return eventDate.getTime();
    };
  }
  const wall = locationDateParts(now, timeZone);
  const nowMinutes = wall.hour * 60 + wall.minute;
  const baseOffset = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - Math.floor(nowMs / 1000) * 1000;
  const stableOffset = locationOffsetMs(new Date(nowMs + 26 * 3_600_000), timeZone) === baseOffset;
  if (!stableOffset) return eventMinutes => nextOccurrenceInstant(eventMinutes, now, timeZone).getTime();
  const baseDayMs = Date.UTC(wall.year, wall.month - 1, wall.day) - baseOffset;
  return eventMinutes => {
    const dayOffset = eventMinutes <= nowMinutes ? 1 : 0;
    return baseDayMs + dayOffset * 86_400_000 + eventMinutes * 60_000;
  };
}

/** Build a reusable resolver for event wall times against one `now` snapshot. */
export function createNextOccurrenceResolver(now: Date, timeZone?: string): (eventMinutes: number) => Date {
  const resolveMs = createNextOccurrenceMsResolver(now, timeZone);
  return eventMinutes => new Date(resolveMs(eventMinutes));
}

/** Find the closest future event using the location's wall clock; invalid events are skipped. */
export function nextEvent(events: TimedEvent[], now: Date, timeZone?: string): UpcomingEvent | null {
  const nowMs = now.getTime();
  const resolveNext = createNextOccurrenceMsResolver(now, timeZone);
  let nearest: UpcomingEvent | null = null;
  for (const event of events) {
    const minutes = parseTime(event.time);
    if (minutes === null) continue;
    const delta = resolveNext(minutes) - nowMs;
    if (!nearest || delta < nearest.delta) nearest = { ...event, delta };
  }
  return nearest;
}

/** Format a millisecond duration as whole minutes, optionally grouped into hours. */
export function countdown(milliseconds: number): string {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  return hours
    ? `${hours}h ${String(totalMinutes % 60).padStart(2, "0")}m`
    : `${totalMinutes}m`;
}
