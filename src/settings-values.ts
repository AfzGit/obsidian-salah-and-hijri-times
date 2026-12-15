export function parseIntegerInput(raw: string, min: number, max: number): number | null {
  if (!raw.trim()) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

export function parseCoordinateInput(raw: string): number {
  return raw.trim() ? Number(raw) : Number.NaN;
}
