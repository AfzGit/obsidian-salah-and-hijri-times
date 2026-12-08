/**
 * Bounded caches and shifted-calendar helpers for the calendar modal.
 *
 * Kept free of Obsidian imports so the eviction/request-deduplication rules and
 * the offset relabelling can be unit-tested in Node.
 */
import type { CalendarEntry } from "./calendar-data";
import { normalizeCalendarDateKey } from "./calendar-data";
import { shiftGregorianDate } from "./hijri-date";

/** Least-recently-used map with a fixed capacity. */
export class LruCache<K, V> {
  private readonly entries = new Map<K, V>();

  constructor(private readonly maxEntries: number) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new Error("LruCache needs a positive capacity.");
  }

  get size(): number {
    return this.entries.size;
  }

  /** Read a value and mark it as the most recently used entry. */
  get(key: K): V | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  /** Read a value without changing its recency. */
  peek(key: K): V | undefined {
    return this.entries.get(key);
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  set(key: K, value: V): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  delete(key: K): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  keys(): K[] {
    return Array.from(this.entries.keys());
  }
}

/**
 * Cache that also shares one pending promise per key.
 *
 * While a request is in flight, concurrent callers receive the same promise.
 * A rejected request is removed from the pending map so a later attempt can
 * retry instead of reusing the failure forever.
 */
export class RequestCache<K, V> {
  private readonly cache: LruCache<K, V>;
  private readonly pending = new Map<K, Promise<V>>();

  constructor(capacity: number) {
    this.cache = new LruCache<K, V>(capacity);
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  get cachedCount(): number {
    return this.cache.size;
  }

  get(key: K): V | undefined {
    return this.cache.get(key);
  }

  async load(key: K, loader: () => Promise<V>): Promise<V> {
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;

    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;

    const request = (async (): Promise<V> => {
      try {
        const value = await loader();
        this.cache.set(key, value);
        return value;
      } finally {
        this.pending.delete(key);
      }
    })();
    this.pending.set(key, request);
    return request;
  }
}

export interface HijriLabel {
  day: number;
  month: number;
  year: number;
}

/**
 * Gregorian view with a Hijri offset: keep each displayed day's prayer times,
 * but take its Hijri label from the shifted Gregorian day.
 */
export function relabelGregorianMonth(
  baseEntries: CalendarEntry[],
  offset: number,
  labels: Map<string, HijriLabel>,
): CalendarEntry[] {
  if (!offset) return baseEntries;
  return baseEntries.map(entry => {
    const shiftedDate = shiftGregorianDate(entry.api.date.gregorian.date, offset);
    const label = labels.get(normalizeCalendarDateKey(shiftedDate) ?? "");
    if (!label) return entry;
    return {
      ...entry,
      hijriDay: label.day,
      hijriMonth: label.month,
      hijriYear: label.year,
    };
  });
}

/**
 * Hijri view with an offset: the displayed Gregorian day supplies prayer times
 * and its own Gregorian date, while the selected Hijri month/day supplies the
 * label.
 */
export function relabelHijriMonth(
  targetEntries: CalendarEntry[],
  offset: number,
  entriesByDate: Map<string, CalendarEntry>,
): CalendarEntry[] {
  if (!offset) return targetEntries;
  return targetEntries.map(target => {
    const shiftedDate = shiftGregorianDate(target.api.date.gregorian.date, -offset);
    const shiftedEntry = entriesByDate.get(normalizeCalendarDateKey(shiftedDate) ?? "");
    if (!shiftedEntry) return target;
    return {
      ...shiftedEntry,
      hijriDay: target.hijriDay,
      hijriMonth: target.hijriMonth,
      hijriYear: target.hijriYear,
    };
  });
}

/** Cache key for one displayed calendar month, including every input that changes its data. */
export function calendarMonthCacheKey(input: {
  mode: string;
  year: number;
  month: number;
  offset: number;
  latitude: number;
  longitude: number;
  method: number;
  latitudeAdjustmentMethod?: number;
}): string {
  return [
    input.mode,
    input.year,
    input.month,
    input.offset,
    input.latitude,
    input.longitude,
    input.method,
    input.latitudeAdjustmentMethod ?? 0,
  ].join("|");
}

/** Gregorian month key (`Y-M`) for a normalized date key. */
export function monthKeyFromDateKey(dateKey: string): string {
  const [year, month] = dateKey.split("-").map(Number);
  return `${year}-${month}`;
}
