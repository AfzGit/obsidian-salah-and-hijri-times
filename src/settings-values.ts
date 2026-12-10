/**
 * Parse text-field input without letting blank values pass as zero.
 *
 * `Number("")` is `0`, so numeric settings would silently reset when a field is
 * cleared. These helpers treat blank input as missing instead.
 */

/** Parse a whole-number field; blank, whitespace, fractions, and out-of-range values return null. */
export function parseIntegerInput(raw: string, min: number, max: number): number | null {
  if (!raw.trim()) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

/** Parse a coordinate field; blank input is NaN so `validCoordinates` rejects it. */
export function parseCoordinateInput(raw: string): number {
  return raw.trim() ? Number(raw) : Number.NaN;
}
