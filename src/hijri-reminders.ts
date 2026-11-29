/**
 * New-Hijri-month reminder policy.
 *
 * The reminder appears on day 1 only, never before 03:00, and at most once per
 * Hijri month. Keeping this logic pure makes the boundary conditions testable
 * without timers or network access.
 */
export function shouldShowHijriMonthReminder(
  hijriNumeric: string,
  hour: number,
  enabled: boolean,
  lastShownKey: string,
): string | null {
  if (!enabled || hour < 3) return null;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(hijriNumeric);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (day !== 1 || month < 1 || month > 12 || year < 1) return null;
  const key = `${year}-${String(month).padStart(2, "0")}`;
  return key === lastShownKey ? null : key;
}
