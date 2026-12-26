/**
 * Tiny deterministic property-testing helpers with no third-party dependencies.
 *
 * Each case receives its own PRNG seeded from the property seed and case index,
 * so a failure can be reproduced by rerunning the exact same seed (or by
 * using the reported `caseSeed`). `forAll()`/`forAllAsync()` report the seed,
 * case number, case seed, generated input, and original assertion message.
 */

export interface PropertyOptions {
  /** Master seed for the run. Defaults to a fixed constant, never Math.random(). */
  seed?: number;
  /** Number of generated cases. Defaults to 100. */
  cases?: number;
  /** Short label included in failure messages. */
  label?: string;
}

export interface Rng {
  readonly seed: number;
  /** Float in [0, 1). */
  next(): number;
  /** Float in [min, max), default [0, 1). */
  float(min?: number, max?: number): number;
  /** Integer in [min, max], inclusive. */
  int(min: number, max: number): number;
  bool(probability?: number): boolean;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: readonly T[]): T[];
  string(length: number, alphabet?: string): string;
  array<T>(length: number, generate: (rng: Rng, index: number) => T): T[];
}

export const DEFAULT_SEED = 0x5eed1234;

export const DEFAULT_CASES = 100;

const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -_./:()[]{}!@#$%^&*+=,;?'\"\\|~`<>";

/** Small fast deterministic PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministically mix a master seed with a case index. */
export function caseSeedFor(seed: number, index: number): number {
  let hash = (seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return hash >>> 0;
}

export function createRng(seed: number): Rng {
  const random = mulberry32(seed);
  const rng: Rng = {
    seed: seed >>> 0,
    next: () => random(),
    float(min = 0, max = 1): number {
      return min + random() * (max - min);
    },
    int(min: number, max: number): number {
      if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
        throw new RangeError(`Invalid integer range: ${min}..${max}`);
      }
      return min + Math.floor(random() * (max - min + 1));
    },
    bool(probability = 0.5): boolean {
      return random() < probability;
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new RangeError("Cannot pick from an empty list.");
      return items[Math.floor(random() * items.length)];
    },
    shuffle<T>(items: readonly T[]): T[] {
      const copy = [...items];
      for (let index = copy.length - 1; index > 0; index--) {
        const swap = Math.floor(random() * (index + 1));
        [copy[index], copy[swap]] = [copy[swap], copy[index]];
      }
      return copy;
    },
    string(length: number, alphabet = ALPHABET): string {
      if (length <= 0) return "";
      let result = "";
      for (let index = 0; index < length; index++) {
        result += alphabet[Math.floor(random() * alphabet.length)];
      }
      return result;
    },
    array<T>(length: number, generate: (innerRng: Rng, index: number) => T): T[] {
      return Array.from({ length }, (_, index) => generate(rng, index));
    },
  };
  return rng;
}

function truncate(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength)}… (${text.length} chars)`;
}

/** Best-effort readable input description for failure reports. */
export function formatInput(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    const serialized = JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === "bigint") return `${item.toString()}n`;
      if (typeof item === "number" && !Number.isFinite(item)) return String(item);
      if (item === undefined) return "<undefined>";
      if (typeof item === "function") return "<function>";
      if (typeof item === "symbol") return item.toString();
      if (item !== null && typeof item === "object") {
        if (seen.has(item)) return "<circular>";
        seen.add(item);
      }
      return item;
    });
    if (serialized !== undefined) return truncate(serialized, 4000);
  } catch {
    // Fall through to String(value).
  }
  try {
    return truncate(String(value), 4000);
  } catch {
    return "<unprintable>";
  }
}

function describeFailure(label: string | undefined, seed: number, index: number, caseSeed: number, input: unknown, error: unknown): string {
  const errorText = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const prefix = label ? `${label} — ` : "";
  return [
    `${prefix}property failed (seed=${seed}, case=${index}, caseSeed=${caseSeed})`,
    `input: ${formatInput(input)}`,
    `error: ${errorText}`,
  ].join("\n");
}

function fail(label: string | undefined, seed: number, index: number, caseSeed: number, input: unknown, error: unknown): never {
  const message = describeFailure(label, seed, index, caseSeed, input, error);
  const wrapped = new Error(message);
  (wrapped as Error & { cause?: unknown }).cause = error;
  throw wrapped;
}

/** Run a synchronous property over many deterministic generated inputs. */
export function forAll<T>(
  options: PropertyOptions,
  generate: (rng: Rng, index: number) => T,
  check: (value: T, index: number) => void,
): void {
  const seed = (options.seed ?? DEFAULT_SEED) >>> 0;
  const cases = Math.max(1, Math.floor(options.cases ?? DEFAULT_CASES));
  for (let index = 0; index < cases; index++) {
    const caseSeed = caseSeedFor(seed, index);
    const rng = createRng(caseSeed);
    let value: T;
    try {
      value = generate(rng, index);
    } catch (error) {
      fail(options.label, seed, index, caseSeed, "<generator threw>", error);
    }
    try {
      check(value, index);
    } catch (error) {
      fail(options.label, seed, index, caseSeed, value, error);
    }
  }
}

/** Run an asynchronous property over many deterministic generated inputs. */
export async function forAllAsync<T>(
  options: PropertyOptions,
  generate: (rng: Rng, index: number) => T,
  check: (value: T, index: number) => Promise<void> | void,
): Promise<void> {
  const seed = (options.seed ?? DEFAULT_SEED) >>> 0;
  const cases = Math.max(1, Math.floor(options.cases ?? DEFAULT_CASES));
  for (let index = 0; index < cases; index++) {
    const caseSeed = caseSeedFor(seed, index);
    const rng = createRng(caseSeed);
    let value: T;
    try {
      value = generate(rng, index);
    } catch (error) {
      fail(options.label, seed, index, caseSeed, "<generator threw>", error);
    }
    try {
      await check(value, index);
    } catch (error) {
      fail(options.label, seed, index, caseSeed, value, error);
    }
  }
}
