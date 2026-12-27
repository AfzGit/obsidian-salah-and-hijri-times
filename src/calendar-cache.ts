import type { CalendarEntry } from "./calendar-data";
import { normalizeCalendarDateKey } from "./calendar-data";
import { shiftGregorianDate } from "./hijri-date";

export class LruCache<K, V> {
  private readonly entries = new Map<K, V>();

  constructor(private readonly maxEntries: number) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new Error("LruCache needs a positive capacity.");
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: K): V | undefined {
    const value = this.entries.get(key);
    if (value === undefined && !this.entries.has(key)) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value as V);
    return value;
  }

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

export class RequestCache<K, V> {
  private readonly cache: LruCache<K, V>;
  private readonly pending = new Map<K, Promise<V>>();
  private readonly generations = new Map<K, number>();
  private generationCounter = 0;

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

  load(key: K, loader: () => Promise<V>): Promise<V> {
    const cached = this.cache.get(key);
    if (cached !== undefined || this.cache.has(key)) return Promise.resolve(cached as V);
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    return this.start(key, loader);
  }

  loadFresh(key: K, loader: () => Promise<V>): Promise<V> {
    return this.start(key, loader);
  }

  private start(key: K, loader: () => Promise<V>): Promise<V> {
    const generation = ++this.generationCounter;
    this.generations.set(key, generation);
    let resolveRequest!: (value: V) => void;
    let rejectRequest!: (error: unknown) => void;
    const request = new Promise<V>((resolve, reject) => {
      resolveRequest = resolve;
      rejectRequest = reject;
    });
    const cleanup = (): void => {
      if (this.generations.get(key) === generation) {
        this.pending.delete(key);
        this.generations.delete(key);
      }
    };
    this.pending.set(key, request);
    let loaded: Promise<V>;
    try {
      loaded = loader();
    } catch (error) {
      cleanup();
      rejectRequest(error);
      return request;
    }
    Promise.resolve(loaded).then(
      value => {
        if (this.generations.get(key) === generation) this.cache.set(key, value);
        cleanup();
        resolveRequest(value);
      },
      error => {
        cleanup();
        rejectRequest(error);
      },
    );
    return request;
  }
}

export interface HijriLabel {
  day: number;
  month: number;
  year: number;
}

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
    return { ...entry, hijriDay: label.day, hijriMonth: label.month, hijriYear: label.year };
  });
}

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
    return { ...shiftedEntry, hijriDay: target.hijriDay, hijriMonth: target.hijriMonth, hijriYear: target.hijriYear };
  });
}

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

export function monthKeyFromDateKey(dateKey: string): string {
  const [year, month] = dateKey.split("-").map(Number);
  return `${year}-${month}`;
}
