import { locationDateParts, locationOffsetMs, wallUtcMillis, zonedDateTimeCandidates } from "./hijri-date";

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

function normalizeMinutes(totalMinutes: number): number {
  const safe = Number.isFinite(totalMinutes) ? Math.floor(totalMinutes) : 0;
  return ((safe % 1440) + 1440) % 1440;
}

export function formatTime(totalMinutes: number): string {
  const wrapped = normalizeMinutes(totalMinutes);
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Render minutes after midnight in either 24-hour or compact 12-hour form. */
export function formatClock(totalMinutes: number, use24Hour = false): string {
  const wrapped = normalizeMinutes(totalMinutes);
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

/** Stable minute index for a location's wall clock, used for minute-accurate reminders. */
export function localMinuteIndex(date: Date, timeZone?: string): number {
  const parts = locationDateParts(date, timeZone);
  const dayNumber = Math.floor(wallUtcMillis(parts.year, parts.month, parts.day) / 86_400_000);
  return dayNumber * 1440 + parts.hour * 60 + parts.minute;
}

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
  const hour = Math.floor(eventMinutes / 60);
  const minute = eventMinutes % 60;
  const nowMs = now.getTime();
  for (let dayOffset = 0; dayOffset < 8; dayOffset++) {
    let best: number | null = null;
    for (const candidate of zonedDateTimeCandidates(wall.year, wall.month, wall.day + dayOffset, hour, minute, timeZone)) {
      const candidateMs = candidate.getTime();
      if (candidateMs > nowMs && (best === null || candidateMs < best)) best = candidateMs;
    }
    if (best !== null) return new Date(best);
  }
  return new Date(nowMs + 86_400_000);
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
  const baseOffset = wallUtcMillis(wall.year, wall.month, wall.day, wall.hour, wall.minute, wall.second) - Math.floor(nowMs / 1000) * 1000;
  const stableOffset = locationOffsetMs(new Date(nowMs + 26 * 3_600_000), timeZone) === baseOffset;
  if (!stableOffset) return eventMinutes => nextOccurrenceInstant(eventMinutes, now, timeZone).getTime();
  const baseDayMs = wallUtcMillis(wall.year, wall.month, wall.day) - baseOffset;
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

interface CompiledTimedEvent {
  event: TimedEvent;
  minutes: number;
  order: number;
}

/**
 * Minute-tick wrapper around nextEvent.
 *
 * The next event stays the same until its scheduled instant passes, so after
 * one calculation the tracker only recomputes when the target is reached, time
 * moves backwards, or the caller supplies a different events array/timezone.
 * Cannot detect in-place mutation of the events array: treat it as immutable.
 * The returned object is reused between calls; copy it if you need to keep it.
 */
export class NextEventTracker {
  private events: TimedEvent[] | null = null;
  private compiledEvents: TimedEvent[] | null = null;
  private compiled: CompiledTimedEvent[] = [];
  private ordered: CompiledTimedEvent[] = [];
  private timeZone: string | undefined;
  private anchorMs = 0;
  private targetMs = 0;
  private readonly result: UpcomingEvent = { name: "", time: "", delta: 0 };

  private compile(events: TimedEvent[]): CompiledTimedEvent[] {
    if (this.compiledEvents === events) return this.compiled;
    const compiled: CompiledTimedEvent[] = [];
    for (let order = 0; order < events.length; order++) {
      const minutes = parseTime(events[order].time);
      if (minutes !== null) compiled.push({ event: events[order], minutes, order });
    }
    compiled.sort((left, right) => left.minutes - right.minutes || left.order - right.order);
    this.compiledEvents = events;
    this.compiled = compiled;
    this.ordered = [...compiled].sort((left, right) => left.order - right.order);
    return compiled;
  }

  private compute(events: TimedEvent[], now: Date, timeZone: string | undefined, nowMs: number): { event: TimedEvent | null; targetMs: number } {
    const compiled = this.compile(events);
    if (compiled.length === 0) return { event: null, targetMs: 0 };

    if (timeZone) {
      const wall = locationDateParts(now, timeZone);
      const nowMinutes = wall.hour * 60 + wall.minute;
      const baseOffset = wallUtcMillis(wall.year, wall.month, wall.day, wall.hour, wall.minute, wall.second) - Math.floor(nowMs / 1000) * 1000;
      if (locationOffsetMs(new Date(nowMs + 26 * 3_600_000), timeZone) === baseOffset) {
        let chosen = compiled[0];
        for (const entry of compiled) {
          if (entry.minutes > nowMinutes) {
            chosen = entry;
            break;
          }
        }
        const baseDayMs = wallUtcMillis(wall.year, wall.month, wall.day) - baseOffset;
        const dayMs = chosen.minutes > nowMinutes ? 0 : 86_400_000;
        return { event: chosen.event, targetMs: baseDayMs + dayMs + chosen.minutes * 60_000 };
      }
    }

    const resolveNext = createNextOccurrenceMsResolver(now, timeZone);
    let nearestEvent: TimedEvent | null = null;
    let nearestTargetMs = 0;
    for (const entry of this.ordered) {
      const targetMs = resolveNext(entry.minutes);
      if (nearestEvent === null || targetMs < nearestTargetMs) {
        nearestEvent = entry.event;
        nearestTargetMs = targetMs;
      }
    }
    return { event: nearestEvent, targetMs: nearestTargetMs };
  }

  next(events: TimedEvent[], now: Date, timeZone?: string): UpcomingEvent | null {
    const nowMs = now.getTime();
    if (
      this.events === events
      && this.timeZone === timeZone
      && nowMs >= this.anchorMs
      && nowMs < this.targetMs
    ) {
      this.result.delta = this.targetMs - nowMs;
      return this.result;
    }

    const { event, targetMs } = this.compute(events, now, timeZone, nowMs);
    if (event === null) {
      this.events = null;
      return null;
    }
    this.events = events;
    this.timeZone = timeZone;
    this.anchorMs = nowMs;
    this.targetMs = targetMs;
    this.result.name = event.name;
    this.result.time = event.time;
    this.result.delta = targetMs - nowMs;
    return this.result;
  }
}

/** Format a millisecond duration as whole minutes, optionally grouped into hours. */
export function countdown(milliseconds: number): string {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  return hours
    ? `${hours}h ${String(totalMinutes % 60).padStart(2, "0")}m`
    : `${totalMinutes}m`;
}
