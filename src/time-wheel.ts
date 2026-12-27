export const TIME_WHEEL_VISIBLE_ROWS = 5;

export const TIME_WHEEL_SPACER_ROWS = 2;

export const TIME_WHEEL_ROW_HEIGHT = 38;

export function timeWheelScrollTop(index: number, rowHeight = TIME_WHEEL_ROW_HEIGHT): number {
  if (!Number.isFinite(index) || !Number.isFinite(rowHeight) || rowHeight <= 0) return 0;
  const spacerHeight = TIME_WHEEL_SPACER_ROWS * rowHeight;
  const viewportHeight = TIME_WHEEL_VISIBLE_ROWS * rowHeight;
  const centreOffset = spacerHeight + index * rowHeight + rowHeight / 2 - viewportHeight / 2;
  return Math.round(centreOffset);
}

export function timeWheelIndexFromScroll(scrollTop: number, rowHeight = TIME_WHEEL_ROW_HEIGHT, itemCount = Number.POSITIVE_INFINITY): number {
  if (!Number.isFinite(scrollTop) || !Number.isFinite(rowHeight) || rowHeight <= 0) return 0;
  const raw = Math.round(scrollTop / rowHeight);
  if (Number.isNaN(itemCount)) return 0;
  if (!Number.isFinite(itemCount)) return Math.max(0, raw);
  const count = Math.floor(itemCount);
  if (count < 1) return 0;
  return Math.max(0, Math.min(count - 1, raw));
}

export function clampTimeWheelIndex(index: number, itemCount: number): number {
  if (!Number.isFinite(index) || !Number.isFinite(itemCount)) return 0;
  const count = Math.floor(itemCount);
  if (count < 1) return 0;
  return Math.max(0, Math.min(count - 1, Math.trunc(index)));
}
