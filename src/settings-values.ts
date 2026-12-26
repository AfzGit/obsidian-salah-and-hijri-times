export function parseIntegerInput(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^[+-]?\d+$/.test(trimmed) || !Number.isFinite(min) || !Number.isFinite(max) || min > max) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

export function parseCoordinateInput(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed || !/^[+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|Infinity)$/.test(trimmed)) return Number.NaN;
  return Number(trimmed);
}
